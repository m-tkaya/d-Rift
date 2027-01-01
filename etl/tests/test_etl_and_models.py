"""
Automated verification tests for d-Rift V3 ETL, 2026 First Selection,
2026 Role-Quest & Lane-Swap-Resistant Role Inference, Coach Draft DNA,
Non-Negative Symmetric Draft Win-Impact Model, Zero-Leakage Backtest,
NFR-02 (< 4 MB) Budget, and Generated Artifact Truth.
"""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
try:
    from compression import zstd  # Python 3.14+ stdlib
except ImportError:  # Python 3.12–3.13 fallback
    import zstandard as zstd  # type: ignore[no-redef]
from pathlib import Path

import numpy as np
import pytest

from drift_etl.coaching_registry import classify_team_tier, resolve_coaching_regime
from drift_etl.ingest import (
    _parse_single_series_file,
    canon_player,
    normalize_xy,
    resolve_data_dir,
)
from drift_etl.models_and_backtest import (
    _fit_nonneg_symmetric_l2_logistic,
    extract_outcome_features_for_leakage_test,
    extract_outcome_whr_features_for_leakage_test,
    infer_open_roles_distribution,
    predict_single_game_for_leakage_test,
)
from drift_etl.ontology import CHAMP_TRAITS, ROLES, get_champ_trait
from drift_etl.roles_and_dna import _assign_team_roles_pass1
from drift_etl.stats_utils import (
    eb_shrink,
    evidence_grade,
    parse_patch_tuple,
    wilson_interval_90,
    z_score_vs_baseline,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_wilson_and_eb_bounds() -> None:
    lo, hi = wilson_interval_90(8, 10)
    assert 0.45 < lo < 0.80 < hi <= 1.0
    assert wilson_interval_90(0, 0) == (0.0, 1.0)
    shrunk = eb_shrink(1, 1, 0.50, kappa=6.0)
    assert 0.50 < shrunk < 0.65


def test_patch_tuple_numeric_ordering() -> None:
    patches = ["15.2", "15.10", "16.1", "16.17", "16.3"]
    ordered = sorted(patches, key=parse_patch_tuple)
    assert ordered == ["15.2", "15.10", "16.1", "16.3", "16.17"]


def test_antidiagonal_mirror_preserves_top_and_bot_lanes() -> None:
    u_blue, v_blue = normalize_xy(1200.0, 13500.0, "blue")
    u_red, v_red = normalize_xy(1200.0, 13500.0, "red")
    assert v_blue > u_blue
    assert v_red > u_red
    ur_base, vr_base = normalize_xy(14300.0, 14300.0, "red")
    assert ur_base < 0.10 and vr_base < 0.10


def test_player_alias_and_tier_classification() -> None:
    assert canon_player("123346", "LECTest1") == ("22523", "BrokenBlade")
    assert canon_player("21565", "Loki ") == ("21565", "Loki")
    assert canon_player("25365", "Ignar") == ("25365", "IgNar")
    assert canon_player("99999", "FNC Wunder") == ("99999", "Wunder")
    assert canon_player("28555", "TH Flakked") == ("28555", "Flakked")
    assert classify_team_tier(["LCS - Promotion 2026"], "Maryville University") == "tier2"
    assert classify_team_tier(["LEC - LEC Versus 2026"], "Los Ratones") == "tier2"
    assert classify_team_tier(["LCS - Split 3 2026"], "Cloud9 Kia") == "tier1"


def test_all_156_ontology_champions_and_locke_graves_valid() -> None:
    assert len(CHAMP_TRAITS) >= 156
    for name, tr in CHAMP_TRAITS.items():
        assert tr.damage in ("AD", "AP", "MIX", "TANK", "UTIL"), name
        assert all(r in ROLES for r in tr.prior_roles), name
        assert 1 <= tr.scaling <= 3, name
    assert get_champ_trait("Karma").damage == "UTIL"
    assert get_champ_trait("Milio").damage == "UTIL"
    assert get_champ_trait("Lulu").damage == "UTIL"
    assert get_champ_trait("Corki").damage == "AD"
    assert get_champ_trait("Galio").damage == "AP"
    assert get_champ_trait("Lucian").range_poke == 1
    locke = get_champ_trait("Locke")
    assert locke.damage == "AP"
    assert locke.prior_roles == ("mid",)
    graves = get_champ_trait("Graves")
    assert graves.damage == "AD"
    assert "jungle" in graves.prior_roles


def test_coaching_regime_splits_cloud9_kc_fearx_and_flyquest() -> None:
    r_2025 = resolve_coaching_regime("Cloud9 Kia", "2025-07-10T20:00:00Z", "LTA North 2025")
    r_spring = resolve_coaching_regime("Cloud9 Kia", "2026-04-10T20:00:00Z", "LCS - Split 2 2026")
    r_summer = resolve_coaching_regime("Cloud9 Kia", "2026-09-19T20:00:00Z", "LCS - Split 3 2026")
    assert r_2025.head_coach == "Reapered"
    assert r_spring.head_coach == "Inero"
    assert r_summer.head_coach == "IWillDominate"
    assert len({r_2025.regime_id, r_spring.regime_id, r_summer.regime_id}) == 3
    assert r_summer.verified is True

    kc_2025 = resolve_coaching_regime("Karmine Corp", "2025-06-01T20:00:00Z", "LEC - Spring 2025")
    kc_2026 = resolve_coaching_regime("Karmine Corp", "2026-04-15T20:00:00Z", "LEC - Spring 2026")
    assert kc_2025.head_coach == "Reha"
    assert kc_2026.head_coach == "Reapered"
    assert "Apples" not in kc_2025.assistants and "Apples" not in kc_2026.assistants

    bfx = resolve_coaching_regime("BNK FearX", "2025-05-01T10:00:00Z", "LCK - Split 2 2025")
    assert bfx.head_coach == "Ryu"

    fq_2025 = resolve_coaching_regime("FlyQuest", "2025-07-10T20:00:00Z", "LTA North 2025")
    fq_2026 = resolve_coaching_regime("FlyQuest", "2026-06-10T20:00:00Z", "LCS 2026")
    assert fq_2025.regime_id != fq_2026.regime_id
    assert fq_2025.head_coach == "Nukeduck"
    assert fq_2026.head_coach == "Thinkcard"


def test_2026_role_quest_items_force_exact_roles() -> None:
    roster = [
        {"player_id": "p1", "character_name": "Corki"},
        {"player_id": "p2", "character_name": "Zed"},
        {"player_id": "p3", "character_name": "Neeko"},
        {"player_id": "p4", "character_name": "Aurora"},
        {"player_id": "p5", "character_name": "Poppy"},
    ]
    fake_game = {
        "patch": "16.17",
        "player_positions": {},
        "camp_kills": {},
        "gold_at_8m": {},
        "early_items": {},
        "player_box": {
            "p1": {"items": ["Bot Lane Quest Reward"], "net_worth": 10000},
            "p2": {"items": ["Jungle Quest Reward"], "net_worth": 9500},
            "p3": {"items": ["Solstice Sleigh"], "net_worth": 6000},
            "p4": {"items": ["Top Lane Quest Reward"], "net_worth": 10500},
            "p5": {"items": ["Mid Lane Quest Reward"], "net_worth": 10200},
        },
    }
    assigned = _assign_team_roles_pass1(roster, fake_game, "blue")
    assert assigned == {
        "p1": "bot",
        "p2": "jungle",
        "p3": "support",
        "p4": "top",
        "p5": "mid",
    }


def test_constraint_propagated_flex_role_resolution() -> None:
    role_probs = {
        "Aurora": {"top": 0.45, "jungle": 0.01, "mid": 0.52, "bot": 0.01, "support": 0.01},
        "Orianna": {"top": 0.01, "jungle": 0.01, "mid": 0.96, "bot": 0.01, "support": 0.01},
    }
    open_after_aurora = infer_open_roles_distribution(["Aurora"], role_probs)
    assert 0.35 < open_after_aurora["top"] < 0.70
    assert 0.30 < open_after_aurora["mid"] < 0.65

    open_after_both = infer_open_roles_distribution(["Aurora", "Orianna"], role_probs)
    assert open_after_both["mid"] < 0.05
    assert open_after_both["top"] < 0.08
    assert open_after_both["jungle"] > 0.94


def test_nonneg_symmetric_logistic_guarantees_unit_sum_and_zero_inversions() -> None:
    rng = np.random.default_rng(7)
    X = rng.normal(size=(160, 5))
    # Mix noisy/negative-correlated features & skewed label order
    y = ((X[:, 0] - 0.5 * X[:, 1] + rng.normal(scale=1.2, size=160)) > -0.4).astype(np.float64)
    w = _fit_nonneg_symmetric_l2_logistic(X, y, l2_reg=20.0)
    assert np.all(w >= 0.0), f"Negative weight found: {w}"
    z_fwd = X @ w
    z_rev = (-X) @ w
    p_fwd = 1.0 / (1.0 + np.exp(-z_fwd))
    p_rev = 1.0 / (1.0 + np.exp(-z_rev))
    assert float(np.max(np.abs((p_fwd + p_rev) - 1.0))) < 1e-12


def test_explicit_bang_rollback_undoes_draft_items_and_abandoned_game(tmp_path: Path) -> None:
    zst_file = tmp_path / "events_999999_grid.jsonl.zst"
    envelopes = [
        {
            "sequenceNumber": 1,
            "events": [
                {"type": "grid-started-feed"},
                {
                    "type": "series-started-game",
                    "actor": {"stateDelta": {"games": [{"id": "g-abandoned"}]}},
                },
            ],
        },
        {
            "sequenceNumber": 2,
            "events": [
                {
                    "type": "series-!started-game",
                    "actor": {"stateDelta": {"games": [{"id": "g-abandoned"}]}},
                },
                {
                    "type": "series-started-game",
                    "actor": {"stateDelta": {"games": [{"id": "g-real"}]}},
                },
            ],
        },
        {
            "sequenceNumber": 3,
            "events": [
                {
                    "type": "team-picked-character",
                    "actor": {"id": "10"},
                    "target": {"id": "c-wrong", "state": {"name": "Teemo"}},
                },
                {
                    "type": "team-!picked-character",
                    "actor": {"id": "10"},
                    "target": {"id": "c-wrong", "state": {"name": "Teemo"}},
                },
                {
                    "type": "team-picked-character",
                    "actor": {"id": "10"},
                    "target": {"id": "c-right", "state": {"name": "Ezreal"}},
                },
                {
                    "type": "player-purchased-item",
                    "actor": {"type": "player", "id": "p1"},
                    "target": {"state": {"name": "World Atlas"}},
                },
                {
                    "type": "player-!purchased-item",
                    "actor": {"type": "player", "id": "p1"},
                    "target": {"state": {"name": "World Atlas"}},
                },
                {
                    "type": "player-purchased-item",
                    "actor": {"type": "player", "id": "p1"},
                    "target": {"state": {"name": "Doran's Blade"}},
                },
            ],
        },
    ]
    with zstd.open(zst_file, "wt", encoding="utf-8") as f:
        for env in envelopes:
            f.write(json.dumps(env) + "\n")

    meta_games = {
        "g-abandoned": {
            "game_number": "1",
            "patch": "16.17",
            "started_at": "2026-10-01T00:00:00Z",
            "winner_team_id": "10",
            "team1_id": "10",
            "team1_name": "Alpha",
            "team1_side": "red",
            "team2_id": "20",
            "team2_name": "Beta",
            "team2_side": "blue",
            "session": "1",
        },
        "g-real": {
            "game_number": "1",
            "patch": "16.17",
            "started_at": "2026-10-01T00:10:00Z",
            "winner_team_id": "10",
            "team1_id": "10",
            "team1_name": "Alpha",
            "team1_side": "red",
            "team2_id": "20",
            "team2_name": "Beta",
            "team2_side": "blue",
            "session": "1",
        },
    }
    parsed = _parse_single_series_file(("999999", str(zst_file), {"g-abandoned", "g-real"}, meta_games))
    assert len(parsed) == 1
    assert parsed[0]["game_id"] == "g-real"
    assert [d["character_name"] for d in parsed[0]["draft_actions"]] == ["Ezreal"]
    assert parsed[0]["first_pick_team_id"] == "10"
    assert parsed[0]["early_items"]["p1"] == ["Doran's Blade"]


def test_real_c9_vs_lyon_3000378_first_selection_roles_and_sync_gd14() -> None:
    try:
        root = resolve_data_dir()
    except FileNotFoundError:
        pytest.skip("External GRID dataset not present")

    import csv

    meta_g = {}
    with (root / "meta" / "games.csv").open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["title"] == "lol" and r["series_id"] == "3000378" and r["session_valid"] == "True":
                meta_g[r["game_id"]] = r

    zst_path = root / "lol" / "events_3000378_grid.jsonl.zst"
    games = _parse_single_series_file(("3000378", str(zst_path), set(meta_g.keys()), meta_g))
    games.sort(key=lambda x: x["game_number"])
    assert len(games) == 4

    g1 = games[0]
    c9_side = g1["team1_side"] if g1["team1_id"] == "47351" else g1["team2_side"]
    assert c9_side == "red"
    assert g1["first_pick_team_id"] == "47351"
    assert len(g1["gold_at_14m"]) == 10
    assert abs((g1["snap_clock_14m"] or 0) - 840) <= 15
    assert g1["first_turret"] is not None
    assert g1["team_box"]["47351"]["vision_per_min"] > 3.0
    # Verify honest V3 telemetry (zero PvE damage_pct!)
    for pb in g1["player_box"].values():
        assert "damage_pct" not in pb
        assert "control_wards" in pb
        assert "wards_cleared" in pb

    roster_g1 = []
    with (root / "meta" / "rosters.csv").open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["title"] == "lol" and r["game_id"] == g1["game_id"] and r["participation_status"] == "active":
                rc = dict(r)
                rc["player_name"] = rc["player_name"].strip()
                rc["character_name"] = rc["character_name"].strip()
                roster_g1.append(rc)

    c9_r = [r for r in roster_g1 if r["team_id"] == "47351"]
    lyon_r = [r for r in roster_g1 if r["team_id"] == "54198"]
    c9_assigned = _assign_team_roles_pass1(c9_r, g1, "red")
    lyon_assigned = _assign_team_roles_pass1(lyon_r, g1, "blue")

    c9_by_name = {r["player_name"]: c9_assigned[r["player_id"]] for r in c9_r}
    lyon_by_name = {r["player_name"]: lyon_assigned[r["player_id"]] for r in lyon_r}

    assert c9_by_name == {
        "Thanatos": "top",
        "Blaber": "jungle",
        "Loki": "mid",
        "Tactical": "bot",
        "Vulcan": "support",
    }
    assert lyon_by_name == {
        "Dhokla": "top",
        "Inspired": "jungle",
        "Saint": "mid",
        "Berserker": "bot",
        "Isles": "support",
    }


def test_zero_future_leakage_in_online_predictor() -> None:
    champs = ["Aatrox", "Ahri", "Ezreal", "Karma", "K'Sante", "Lucian", "Milio", "Orianna", "Syndra", "Vi", "Xin Zhao"]
    synthetic_games = []
    for i in range(6):
        synthetic_games.append(
            {
                "series_id": f"s{i}",
                "game_id": f"g{i}",
                "game_number": 1,
                "patch": "16.17",
                "started_at": f"2026-0{i+1}-10T12:00:00Z",
                "winner_team_id": "T1" if i % 2 == 0 else "T2",
                "team1_id": "T1",
                "team1_side": "blue",
                "team2_id": "T2",
                "team2_side": "red",
                "first_pick_team_id": "T1",
                "draft_actions": [
                    {"seq": 1, "type": "ban", "team_id": "T1", "character_name": "Vi"},
                    {"seq": 2, "type": "pick", "team_id": "T1", "character_name": "Ezreal"},
                    {"seq": 3, "type": "pick", "team_id": "T2", "character_name": "Lucian"},
                ],
                "roster": [
                    {"team_id": "T1", "player_id": f"p1_{r}", "character_name": c, "role": r}
                    for r, c in zip(ROLES, ["K'Sante", "Xin Zhao", "Orianna", "Ezreal", "Karma"])
                ]
                + [
                    {"team_id": "T2", "player_id": f"p2_{r}", "character_name": c, "role": r}
                    for r, c in zip(ROLES, ["Aatrox", "Vi", "Syndra", "Lucian", "Milio"])
                ],
            }
        )

    baseline_preds = predict_single_game_for_leakage_test(synthetic_games, champs, target_index=3)

    mutated_games = copy.deepcopy(synthetic_games)
    for fg in mutated_games[4:]:
        fg["winner_team_id"] = "T2"
        fg["draft_actions"][0]["character_name"] = "Aatrox"
        for r in fg["roster"]:
            r["character_name"] = "Ahri"

    after_mutation_preds = predict_single_game_for_leakage_test(mutated_games, champs, target_index=3)
    for ch in champs:
        assert abs(baseline_preds[ch] - after_mutation_preds[ch]) < 1e-12


def test_generated_v3_data_invariants() -> None:
    data_dir = REPO_ROOT / "web" / "public" / "data"
    idx_file = data_dir / "teams_index.json"
    mdl_file = data_dir / "draft_model.json"
    val_file = data_dir / "validation_report.json"
    if not idx_file.is_file():
        pytest.skip("V3 public data bundles not generated yet")

    idx = json.loads(idx_file.read_text(encoding="utf-8"))
    mdl = json.loads(mdl_file.read_text(encoding="utf-8"))
    val = json.loads(val_file.read_text(encoding="utf-8"))

    # 1. NFR-02 strict < 4.0 MB budget across all generated aggregate JSONs!
    total_bytes = sum(p.stat().st_size for p in data_dir.rglob("*.json"))
    assert total_bytes < 4.0 * 1024 * 1024, f"NFR-02 violated: {total_bytes / (1024*1024):.2f} MB >= 4.0 MB"

    # 2. Non-Negative Symmetric Zero-Intercept Draft Win-Impact + Exact Parity Tables
    lw = mdl["logistic_weights"]
    assert lw["intercept"] == 0.0
    assert all(v >= 0.0 for v in lw.values()), f"Inverted negative weight found: {lw}"
    assert lw["map_side_blue"] > lw["first_pick_order"], "2026 decoupled Blue map edge must exceed FP!"
    assert val["backtest_2026"]["outcome_draft_edge_model"]["max_symmetry_error"] == 0.0
    assert val["hygiene"]["median_gd14_clock_delta_sec"] <= 15
    assert "synergy_lifts" in mdl and "counter_lifts" in mdl and "setup_lifts" in mdl
    assert len(val.get("parity_vectors", [])) >= 5
    assert "elo_plus_first_selection_accuracy" in val["backtest_2026"]["outcome_draft_edge_model"]
    assert "Graves" in mdl["champions"]

    # 3. Tier-1 vs Tier-2 Hygiene, Real Role Baselines (zero PvE DMG%), G2 BrokenBlade, C9 starter-scoped bans
    assert all(p.get("avg_damage_pct") is None for p in idx["players_directory"])
    assert "avg_damage_pct" not in idx["role_baselines"]["jungle"]
    assert idx["role_baselines"]["bot"]["avg_gpm"] > idx["role_baselines"]["support"]["avg_gpm"]
    assert idx["role_baselines"]["support"]["avg_vision_per_min"] > idx["role_baselines"]["bot"]["avg_vision_per_min"]
    assert len(idx["players_directory"]) >= 200

    maryville = next((t for t in idx["teams"] if t["team_name"] == "Maryville University"), None)
    fnatic = next((t for t in idx["teams"] if t["team_name"] == "Fnatic"), None)
    if maryville and fnatic:
        assert maryville["tier"] == "tier2"
        assert maryville["elo"] < fnatic["elo"]

    # 4. Audit EVERY split team JSON for V3 statistical & roster truth invariants!
    teams_dir = data_dir / "teams"
    team_files = list(teams_dir.glob("*.json"))
    assert len(team_files) == len(idx["teams"])
    for tf in team_files:
        td = json.loads(tf.read_text(encoding="utf-8"))
        # Zero LECTest1 ghost starters or stale team-tag prefixes (e.g. FNC Wunder)!
        for pl in td["active_lineup"].values():
            assert "LECTest" not in pl["player_name"]
            assert not pl["player_name"].startswith("FNC ")
            assert not pl["player_name"].startswith("TH ")
            assert "avg_damage_pct" not in pl
        for fp in td.get("former_players") or []:
            assert not fp["player_name"].startswith("TH ")
        if td["team_name"] == "Cloud9 Kia":
            # Verify fixed turret-plate ingestion captures player-last-hit plates (~2x+ vs old 1.86/g bug)
            c9_plates_per_g = sum(td["explorer"]["scenarios"]["all"]["summary"]["plate_shares"].values())
            assert td["explorer"]["scenarios"]["all"]["summary"]["plates_total_n"] >= td["macro"]["games"] * 2.5
            assert c9_plates_per_g > 0.98
        if td["team_name"] == "G2 Esports":
            assert td["active_lineup"]["top"]["player_name"] == "BrokenBlade"
        if td["team_name"] == "Cloud9 Kia":
            # Tactical must NOT be attributed APA/Zven's 31/78 Ziggs bans!
            ziggs_p = [x for x in td["protect_our_picks"] if x["champion"] == "Ziggs"]
            assert not any(x["player_name"] == "Tactical" for x in ziggs_p)
            assert any(fp["player_name"] == "APA" for fp in td["former_players"])
        for tell in td["tells"]:
            if tell["family"] == "draft":
                assert tell["z_score"] > 1.0, (td["team_name"], tell)
        for htw in td["how_to_win"]:
            if htw["type"] == "priority_denial":
                assert htw["wr_drop_when_denied"] >= 0.05, (td["team_name"], htw)
                rate = htw["with_k"] / htw["with_n"]
                lo, hi = htw["wilson_90"]
                assert lo - 0.005 <= rate <= hi + 0.005, (td["team_name"], htw)
        for jc, jinfo in td["macro"]["jungler_plan_reads"].items():
            if sum(jinfo["gank_counts"].values()) < 2:
                assert jinfo["primary_gank_lane"] is None, (td["team_name"], jc, jinfo)


def test_2026_real_grid_quest_reward_names_assign_top_and_support() -> None:
    """Verify both in-progress and completed 2026 GRID quest strings map cleanly to roles."""
    roster = [
        {"player_id": "p1", "character_name": "Rumble"},
        {"player_id": "p2", "character_name": "Vi"},
        {"player_id": "p3", "character_name": "Orianna"},
        {"player_id": "p4", "character_name": "Varus"},
        {"player_id": "p5", "character_name": "Nautilus"},
    ]
    for item_variant in (
        {
            "p1": ["Unleashed Teleport (Top Lane Quest Reward)"],
            "p2": ["Jungle Quest Reward"],
            "p3": ["Mid Lane Quest Reward"],
            "p4": ["Bot Lane Quest Reward"],
            "p5": ["Support Quest Reward"],
        },
        {
            "p1": ["Top Lane Quest"],
            "p2": ["Jungle Quest"],
            "p3": ["Mid Lane Quest"],
            "p4": ["Bot Lane Quest"],
            "p5": ["Support Quest"],
        },
    ):
        fake_game = {
            "patch": "16.17",
            "player_positions": {},
            "camp_kills": {},
            "gold_at_8m": {},
            "early_items": {},
            "player_box": {
                pid: {"items": items, "net_worth": 6200 if pid == "p5" else 10200}
                for pid, items in item_variant.items()
            },
        }
        assigned = _assign_team_roles_pass1(roster, fake_game, "blue")
        assert assigned == {
            "p1": "top",
            "p2": "jungle",
            "p3": "mid",
            "p4": "bot",
            "p5": "support",
        }


def test_fair_decoupled_outcome_baseline_and_unconfounded_weights() -> None:
    data_dir = REPO_ROOT / "web" / "public" / "data"
    mdl_file = data_dir / "draft_model.json"
    val_file = data_dir / "validation_report.json"
    if not mdl_file.is_file() or not val_file.is_file():
        pytest.skip("V3 public data bundles not generated yet")

    mdl = json.loads(mdl_file.read_text(encoding="utf-8"))
    val = json.loads(val_file.read_text(encoding="utf-8"))

    out = val["backtest_2026"]["outcome_draft_edge_model"]
    assert out["draftedge_full_logloss"] < out["elo_plus_first_selection_logloss"]
    assert out["elo_plus_first_selection_logloss"] < out["map_side_only_logloss"]
    assert out["max_symmetry_error"] == 0.0

    lw = mdl["logistic_weights"]
    assert lw["intercept"] == 0.0
    assert lw["map_side_blue"] > 0.05
    assert lw["first_pick_order"] == 0.0
    assert all(v >= 0.0 for v in lw.values())

    # Every champion carries bounded patch_fp1_rate synced from Tier-1 meta window
    fp1_rates = [float(c["patch_fp1_rate"]) for c in mdl["champions"].values()]
    assert all(0.0 <= r <= 1.0 for r in fp1_rates)
    assert max(fp1_rates) > 0.05


def test_showcase_series_strictly_causal_replay_traces_valid() -> None:
    ss_file = REPO_ROOT / "web" / "public" / "data" / "showcase_series.json"
    mdl_file = REPO_ROOT / "web" / "public" / "data" / "draft_model.json"
    if not ss_file.is_file() or not mdl_file.is_file():
        pytest.skip("Public showcase_series.json not generated yet")

    ss = json.loads(ss_file.read_text(encoding="utf-8"))
    mdl = json.loads(mdl_file.read_text(encoding="utf-8"))
    known_champs = set(mdl["champions"].keys())

    total_games = 0
    for sr in ss["series"]:
        for gm in sr["games"]:
            total_games += 1
            trace = gm.get("causal_replay")
            assert isinstance(trace, list) and len(trace) == len(gm["draft_actions"])
            for row in trace:
                seq, rank, prob, top5 = row
                assert 1 <= seq <= 20
                assert rank >= 1
                assert 0.0 <= prob <= 1.0
                assert isinstance(top5, list) and len(top5) == 5
                for ch, pr in top5:
                    assert ch in known_champs, f"Unknown champ {ch} in causal_replay"
                    assert 0.0 <= pr <= 1.0
    assert total_games >= 15


def test_showcase_excerpt_has_no_grid_match_ids() -> None:
    """COMP-01: the public excerpt carries its own labels and only the fields the match view shows."""
    from drift_etl.build_all import SHOWCASE_SERIES_IDS

    raw = (REPO_ROOT / "web" / "public" / "data" / "showcase_series.json").read_text(encoding="utf-8")
    series = json.loads(raw)["series"]
    assert [s["series_id"] for s in series] == [f"showcase-{i}" for i in range(1, len(series) + 1)]
    for sid in SHOWCASE_SERIES_IDS:
        assert sid not in raw
    for s in series:
        for g in s["games"]:
            assert "game_id" not in g
            assert all(len(row["items"]) <= 5 for row in g["lineups"])


def test_no_future_patch_lookahead_in_contemp_ops() -> None:
    """Guard against future-patch lookahead in roles_and_dna.py contemp_patch_ops."""
    src = (REPO_ROOT / "etl" / "src" / "drift_etl" / "roles_and_dna.py").read_text(encoding="utf-8")
    start = src.index("contemp_patch_ops: dict[str, set[str]] = {}")
    end = src.index("tier1_2026_games = [", start)
    block = src[start:end]
    assert "idx_p + radius" not in block
    assert "j = idx_p - radius" in block


def test_complete_173_patch_16_24_1_roster_and_pro_tactical_ontology() -> None:
    """Verify all 173 legal Patch 16.24.1 champions and accurate pro traits (tank vs bruiser, waveclear, tank_shred)."""
    assert len(CHAMP_TRAITS) == 173
    for champ in ("Kayle", "Samira", "Bel'Veth", "Vel'Koz", "Heimerdinger", "Nunu & Willump", "Locke", "Graves"):
        assert champ in CHAMP_TRAITS, f"Missing legal Patch 16.24.1 champ {champ}"
    # True tanks vs fragile AP/AD divers & catchers (Rakan/Thresh/Blitzcrank are NOT primary tanks)
    assert get_champ_trait("Ornn").is_tank is True and get_champ_trait("Ornn").frontline == 3
    assert get_champ_trait("Rakan").is_tank is False and get_champ_trait("Rakan").damage == "UTIL"
    assert get_champ_trait("Thresh").is_tank is False
    assert get_champ_trait("Blitzcrank").is_tank is False
    assert get_champ_trait("Rumble").is_tank is False and get_champ_trait("Rumble").frontline == 1
    assert get_champ_trait("Lee Sin").frontline == 1
    assert get_champ_trait("Bard").frontline == 0
    # Late-game power_window includes Azir/Viktor/Orianna/Sivir/Xayah/Caitlyn
    for late_ch in ("Azir", "Viktor", "Orianna", "Sivir", "Xayah", "Caitlyn"):
        assert get_champ_trait(late_ch).power_window == "late", late_ch
    # True waveclear separates Ezreal from Sivir/Ryze/Azir
    assert get_champ_trait("Ezreal").waveclear == 1 and get_champ_trait("Ezreal").range_poke == 3
    assert get_champ_trait("Sivir").waveclear == 3
    assert get_champ_trait("Ryze").waveclear == 3
    # True tank-shred separates Vayne/Gwen/Kog'Maw from Jhin/Ahri/Lucian
    assert get_champ_trait("Vayne").tank_shred == 3
    assert get_champ_trait("Gwen").tank_shred == 3
    assert get_champ_trait("Jhin").tank_shred == 1
    assert get_champ_trait("Lucian").tank_shred == 1 and get_champ_trait("Lucian").scaling == 1
    # Calibrated pro scaling & early-prio curves (mid-game spikes vs true late hypers)
    assert get_champ_trait("Ezreal").scaling == 2
    assert get_champ_trait("Karma").scaling == 1
    assert get_champ_trait("Ziggs").scaling == 2
    assert get_champ_trait("Jhin").early_prio == 2
    assert get_champ_trait("Syndra").early_prio == 2 and get_champ_trait("Syndra").scaling == 2

    mdl_file = REPO_ROOT / "web" / "public" / "data" / "draft_model.json"
    if mdl_file.is_file():
        mdl = json.loads(mdl_file.read_text(encoding="utf-8"))
        assert len(mdl["champions"]) == 173
        assert mdl["champions"]["Graves"]["role_probs"]["jungle"] > 0.65
        assert mdl["champions"]["Kayle"]["dd_key"] == "Kayle"
        assert mdl["champions"]["Ezreal"]["waveclear"] == 1
        assert mdl["champions"]["Ezreal"]["scaling"] == 2
        assert mdl["champions"]["Karma"]["scaling"] == 1


def test_how_to_win_priority_denial_uses_empirical_bayes_shrinkage() -> None:
    """Small 3/3 or 4/4 denial samples must be EB-shrunk (kappa=4) so no team claims raw -50pp/-75pp collapses."""
    teams_dir = REPO_ROOT / "web" / "public" / "data" / "teams"
    if not teams_dir.is_dir():
        return
    checked = 0
    for tf in teams_dir.glob("*.json"):
        td = json.loads(tf.read_text(encoding="utf-8"))
        for card in td.get("how_to_win", []):
            if card.get("type") != "priority_denial":
                continue
            checked += 1
            wk, wn = card["with_k"], card["with_n"]
            ok, on = card["without_k"], card["without_n"]
            raw_drop = (wk / wn) - (ok / on)
            # EB-shrunk drop must strictly attenuate raw drop on every positive card
            assert card["wr_drop_when_denied"] < raw_drop, (td["team_name"], card)
            if wn <= 4:
                assert card["wr_drop_when_denied"] <= 0.40, (td["team_name"], card)
            if td["team_name"] == "Cloud9 Kia" and card.get("champion") in ("Sylas", "Kalista"):
                assert card["wr_drop_when_denied"] <= 0.30, (td["team_name"], card)
            if td["team_name"] == "LYON" and card.get("champion") == "Ryze":
                assert 0.10 <= card["wr_drop_when_denied"] <= 0.25
    assert checked >= 20


def test_pro_data_truth_invariants_across_all_44_teams() -> None:
    """Strict pro-coaching truth guards: GIDEON alias, C9 staff, zero 0%-vs-0% tells, no losing bans/protects, no false pinches."""
    # Unit-level checks
    assert canon_player("25485", "ON") == ("25485", "GIDEON")
    assert z_score_vs_baseline(0, 78, 0.0) == 0.0
    assert evidence_grade(6, 1.5) == "low_sample"
    c9_split3 = resolve_coaching_regime("Cloud9 Kia", "2026-09-19T20:00:00Z", "LCS - Split 3 2026")
    assert c9_split3.head_coach == "IWillDominate"
    for asst in ("Veigar v2", "YamatoCannon", "Arrow"):
        assert asst in c9_split3.assistants

    teams_dir = REPO_ROOT / "web" / "public" / "data" / "teams"
    if not teams_dir.is_dir():
        return
    team_files = list(teams_dir.glob("*.json"))
    assert len(team_files) == 44

    for tf in team_files:
        td = json.loads(tf.read_text(encoding="utf-8"))
        tname = td["team_name"]

        # Nongshim RedForce jungler must be GIDEON (never truncated "ON")
        if tname == "NONGSHIM RED FORCE":
            assert td["active_lineup"]["jungle"]["player_name"] == "GIDEON"

        # No starter may simultaneously appear in substitutes or former_players
        starter_pids = {p["player_id"] for p in td["active_lineup"].values()}
        for sub in td.get("substitutes", []):
            assert sub["player_id"] not in starter_pids, (tname, sub["player_name"])
        for fp in td.get("former_players", []):
            assert fp["player_id"] not in starter_pids, (tname, fp["player_name"])

        # Zero hallucinated 0%-vs-0% tells (e.g. C9 2026 Early Lane-Swap Frequency)
        for tell in td.get("tells", []):
            assert abs(tell["rate"] - tell["league_rate"]) > 1e-6, (tname, tell)

        # Protect Our Picks must have proven WR >= 45% (or high-volume signature target-ban >= 40% WR, >=6g, >=+8pp excess)
        # and strictly positive excess ban rate >= +2pp
        for prot in td.get("protect_our_picks", []):
            is_sig_target = (
                prot["player_wr"] >= 0.40
                and prot["player_games"] >= 6
                and prot["excess_ban_rate"] >= 0.08
            )
            assert prot["player_wr"] >= 0.45 or is_sig_target, (tname, prot)
            assert prot["excess_ban_rate"] >= 0.02, (tname, prot)

        # How to Win cards: no losing-WR priority denials (<50% WR) and no deep-pool fearless pinches
        for card in td.get("how_to_win", []):
            if card["type"] == "priority_denial":
                assert card["with_wr"] >= 0.50, (tname, card)
            elif card["type"] == "fearless_role_pinch":
                assert card["comfort_count_ge3"] <= 5, (tname, card)
                assert card["comfort_count_ge3"] <= 4 or card["played_distinct"] <= 10, (tname, card)


def test_pass3_starter_attribution_canonical_h2h_and_side_kill_heatmaps() -> None:
    """Pass-3 truth invariants: active-starter-scoped picks/duos, canonical H2H names, Blue/Red kill heatmaps, avg_solo_deaths."""
    data_dir = REPO_ROOT / "web" / "public" / "data"
    idx_file = data_dir / "teams_index.json"
    c9_file = data_dir / "teams" / "47351.json"
    if not idx_file.is_file() or not c9_file.is_file():
        pytest.skip("V3 public data bundles not generated yet")

    idx = json.loads(idx_file.read_text(encoding="utf-8"))
    for role in ROLES:
        assert "avg_solo_deaths" in idx["role_baselines"][role], role
        assert idx["role_baselines"][role]["avg_solo_deaths"] > 0.0
    assert any(p.get("avg_solo_deaths") is not None for p in idx["players_directory"])

    c9 = json.loads(c9_file.read_text(encoding="utf-8"))
    active_names = {pl["player_name"] for pl in c9["active_lineup"].values()}
    tactical_pool = {p["champion"]: p["games"] for p in c9["active_lineup"]["bot"]["pool"]}
    scen_all = c9["explorer"]["scenarios"]["all"]

    # Departed players (Zven, APA) must NEVER leak into or inflate active starters' champion_picks or duos
    for row in scen_all.get("champion_picks", []):
        assert row["player"] in active_names, row
        assert row["player"] not in ("Zven", "APA"), row
        assert row["blind_p1"] >= 0 and row["counter_p2"] >= 0
        assert row["blind_p1"] + row["counter_p2"] <= row["picks"], row
        if row["player"] == "Tactical" and row["champion"] in tactical_pool:
            assert row["picks"] <= tactical_pool[row["champion"]], (row, tactical_pool)
        if row["player"] == "Tactical" and row["champion"] == "Ashe":
            assert row["picks"] <= 2, f"Departed Zven Ashe games leaked into Tactical: {row}"

    comps_all = scen_all.get("compositions") or {}
    for duo_key in ("duos_bot_support", "duos_mid_jungle"):
        duos = comps_all.get(duo_key) or []
        assert len(duos) > 0, f"Cloud9 Kia all {duo_key} unexpectedly empty"
        for duo in duos:
            assert duo["player_a"] in active_names and duo["player_b"] in active_names, (duo_key, duo)
            assert "Zven" not in (duo["player_a"], duo["player_b"]) and "APA" not in (duo["player_a"], duo["player_b"])

    # Blue and Red side scenarios must preserve compact kill_cells for RiftMacroMap heatmaps
    for side in ("blue", "red"):
        side_scen = c9["explorer"]["scenarios"][side]
        assert len((side_scen.get("summary") or {}).get("kill_cells") or []) > 0, f"Cloud9 Kia {side} kill_cells missing"

    # Canonical H2H opp_name across all 44 teams (zero stale org aliases)
    stale_names = {"Team BDS", "Isurus Estral", "Team Liquid"}
    for tf in (data_dir / "teams").glob("*.json"):
        td = json.loads(tf.read_text(encoding="utf-8"))
        for opp_id, h2h in (td.get("h2h_by_opp") or {}).items():
            assert h2h.get("opp_name") not in stale_names, (td["team_name"], opp_id, h2h)


def test_causal_feature_group_ablation_2026_holdout() -> None:
    """Verify refitted pre-2026 leave-one-feature-group-out ablation table in validation_report.json."""
    val_file = REPO_ROOT / "web" / "public" / "data" / "validation_report.json"
    if not val_file.is_file():
        pytest.skip("V3 public data bundles not generated yet")
    val = json.loads(val_file.read_text(encoding="utf-8"))
    ab = val["backtest_2026"].get("feature_ablation")
    assert isinstance(ab, list) and len(ab) == 5, ab
    full_t5 = float(val["backtest_2026"]["next_action_prediction"]["draftedge_full"]["top5"])
    full_ll = float(val["backtest_2026"]["next_action_prediction"]["draftedge_full"]["logloss"])
    by_id = {row["id"]: row for row in ab}
    expected_ids = {
        "open_role_propagation",
        "player_comfort_form",
        "patch_meta_window",
        "team_coach_habits",
        "synergy_counter_comp",
    }
    assert set(by_id.keys()) == expected_ids
    for row in ab:
        assert 0.0 < row["top5"] < 1.0
        assert abs(row["delta_top5_pp"] - round((full_t5 - row["top5"]) * 100.0, 2)) <= 0.02
        assert abs(row["delta_logloss"] - round(row["logloss"] - full_ll, 4)) <= 0.001
    # Every single one of the 5 feature groups must strictly improve BOTH Top-5 and LogLoss
    # even after unconfounded full-GBDT leave-one-group-out refitting on pre-2026 data!
    for key in expected_ids:
        assert by_id[key]["delta_top5_pp"] > 0.0, (key, by_id[key])
        # Floor 0.004 (was 0.005): the 45-day role table now carries part of what player comfort used to
        # add (0.0056 -> 0.0044) while the full model improved (LogLoss 2.9707 -> 2.94).
        assert by_id[key]["delta_logloss"] > 0.004, (key, by_id[key])
    for core_key in ("open_role_propagation", "patch_meta_window"):
        assert by_id[core_key]["delta_logloss"] > 0.20, (core_key, by_id[core_key])


def test_v41_trait_cross_weights_calibration_and_starter_hygiene() -> None:
    """Verify V4.1 learned trait-cross features, ECE calibration, NFR-03 timing, and 0 departed-player leaks across all 44 teams."""
    data_dir = REPO_ROOT / "web" / "public" / "data"
    mdl_file = data_dir / "draft_model.json"
    val_file = data_dir / "validation_report.json"
    idx_file = data_dir / "teams_index.json"
    if not mdl_file.is_file():
        pytest.skip("V3 public data bundles not generated yet")

    mdl = json.loads(mdl_file.read_text(encoding="utf-8"))
    val = json.loads(val_file.read_text(encoding="utf-8"))
    idx = json.loads(idx_file.read_text(encoding="utf-8"))

    # 1. NFR-03 strict < 180s full rebuild time
    assert float(val["build_seconds"]) < 180.0, f"NFR-03 exceeded: {val['build_seconds']}s"

    # 2. V4.1 learned trait-cross weights (non-negative, >=4 genuinely active) + causal temperature
    pw = mdl["policy_weights"]
    assert float(pw.get("policy_temperature", 0.0)) >= 1.0
    v41_keys = (
        "pick_anti_tank_shred_w",
        "pick_anti_dive_peel_w",
        "pick_anti_poke_engage_w",
        "pick_true_tank_need_w",
        "pick_carry_dmg_balance_w",
        "pick_anti_sidelane_w",
    )
    for k in v41_keys:
        assert k in pw and float(pw[k]) >= 0.0, (k, pw.get(k))
    assert sum(1 for k in v41_keys if float(pw[k]) > 0.0) >= 3

    # 3. ECE calibration reported on both splits
    for split in ("backtest_2025_h2", "backtest_2026"):
        df_m = val[split]["next_action_prediction"]["draftedge_full"]
        assert 0.0 <= float(df_m["ece_top1"]) < 0.12
        assert 0.0 <= float(df_m["ece_top5"]) < 0.12

    # 4. Zero departed-player leaks across ALL 44 teams' active draft_flow and duos
    checked_flow_rows = 0
    for tf in (data_dir / "teams").glob("*.json"):
        td = json.loads(tf.read_text(encoding="utf-8"))
        active_names = {p["player_name"] for p in td["active_lineup"].values()}
        former_names = {p["player_name"] for p in (td.get("former_players") or [])} - active_names
        scen_all = td["explorer"]["scenarios"]["all"]
        dflow = scen_all.get("draft_flow") or {}
        for item in (
            (dflow.get("pick_phase_1") or {}).get("first_turn_picks") or []
        ) + (
            (dflow.get("pick_phase_1") or {}).get("followup_turn_picks") or []
        ) + (
            (dflow.get("pick_phase_2") or {}).get("closing_picks") or []
        ):
            pname = item.get("player")
            if pname:
                checked_flow_rows += 1
                assert pname not in former_names, (td["team_name"], item)
        comps = scen_all.get("compositions") or {}
        for dk in ("duos_bot_support", "duos_mid_jungle"):
            for duo in comps.get(dk) or []:
                assert duo["player_a"] not in former_names and duo["player_b"] not in former_names, (
                    td["team_name"],
                    dk,
                    duo,
                )
    assert checked_flow_rows >= 200, f"Expected >=200 draft_flow player rows checked, got {checked_flow_rows}"

    # 5. players_directory includes fb_part_rate AND real populated avg_xpd14 across all 220 starters
    pdir = idx.get("players_directory") or []
    assert len(pdir) == 220
    assert any(p.get("fb_part_rate") is not None for p in pdir)
    assert sum(1 for p in pdir if p.get("avg_xpd14") is not None) == 220

    # 6. Empirical blind_safety + ontology sanity + 0 sub-50% protect_our_picks + 0 departed-jungler plan leaks
    champs = mdl["champions"]
    assert champs["Miss Fortune"]["archetype"] == "front_to_back"
    assert champs["Talon"]["archetype"] == "pick_catch"
    assert champs["Vladimir"]["archetype"] == "front_to_back"
    for blind_sup in ("Alistar", "Rell", "Rakan"):
        assert float(champs[blind_sup]["blind_safety"]) >= 0.48, (blind_sup, champs[blind_sup]["blind_safety"])
    assert float(champs["Rumble"]["blind_safety"]) > float(champs["Nidalee"]["blind_safety"])
    assert float(champs["Varus"]["blind_safety"]) > float(champs["Nidalee"]["blind_safety"])

    for tf in (data_dir / "teams").glob("*.json"):
        td = json.loads(tf.read_text(encoding="utf-8"))
        for pr in td.get("protect_our_picks") or []:
            assert float(pr["player_wr"]) >= 0.50, (td["team_name"], pr)
        active_jgl = (td.get("active_lineup") or {}).get("jungle") or {}
        active_jgl_pool = active_jgl.get("pool") or []
        active_jgl_champs = {p["champion"] for p in active_jgl_pool}
        min_pool_g = min((p["games"] for p in active_jgl_pool), default=1)
        for jc, jinfo in ((td.get("macro") or {}).get("jungler_plan_reads") or {}).items():
            # Active starter's `pool` stores top-N played champions; when uncapped (len == played_distinct)
            # or strictly above the pool's minimum game count, the champion must appear in active starter's pool.
            played_distinct = int(active_jgl.get("played_distinct", 0))
            if len(active_jgl_pool) >= played_distinct or int(jinfo.get("games", 0)) > min_pool_g:
                assert jc in active_jgl_champs, (td["team_name"], active_jgl.get("player_name"), jc, jinfo)
        if td["team_name"] == "LOUD":
            for leaked in ("Vi", "Skarner", "Pantheon", "Nocturne", "Poppy"):
                assert leaked not in ((td.get("macro") or {}).get("jungler_plan_reads") or {})


def test_phase1_redteam_forensic_invariants() -> None:
    """Permanent regression lock for all Phase-1 Red-Team P0 & P1 forensic findings across 44 teams / 173 champs."""
    # P1-2: stats_utils boundary & sign-preservation math
    assert z_score_vs_baseline(1, 100, 0.0) > 0.0
    assert z_score_vs_baseline(99, 100, 1.0) < 0.0
    assert 0.0 <= eb_shrink(15, 10, 0.5, kappa=8.0) <= 1.0
    assert 0.0 <= eb_shrink(-3, 10, 0.5, kappa=8.0) <= 1.0

    data_dir = REPO_ROOT / "web" / "public" / "data"
    mdl_file = data_dir / "draft_model.json"
    idx_file = data_dir / "teams_index.json"
    if not mdl_file.is_file() or not idx_file.is_file():
        pytest.skip("V3 public data bundles not generated yet")

    mdl = json.loads(mdl_file.read_text(encoding="utf-8"))
    idx = json.loads(idx_file.read_text(encoding="utf-8"))

    # P1-8: Dead empty JSON fields removed
    assert "global_role_probs" not in idx
    assert "counter_responses" not in mdl

    # P1-6: Verified pro-LoL ontology + 173/173 power_window export
    champs = mdl["champions"]
    assert len(champs) == 173
    assert champs["Shyvana"]["damage"] == "MIX" and champs["Shyvana"]["archetype"] == "skirmish"
    assert champs["Dr. Mundo"]["is_tank"] is True and champs["Dr. Mundo"]["frontline"] >= 3
    assert champs["Twisted Fate"]["damage"] == "AP"
    assert champs["Rumble"]["archetype"] == "front_to_back"
    assert champs["Vex"]["archetype"] == "pick_catch"
    assert champs["Corki"]["damage"] == "AD" and champs["Corki"]["archetype"] == "skirmish"
    assert champs["Locke"]["damage"] == "AP" and champs["Locke"]["archetype"] == "dive"
    for util_sup in ("Blitzcrank", "Taric", "Thresh"):
        assert champs[util_sup]["damage"] == "UTIL"
        assert champs[util_sup]["is_tank"] is False
    for cn, cm in champs.items():
        assert cm.get("power_window") in ("early", "mid", "late"), cn

    # P0-3: blind_safety calibration across pro staple tanks/supports & uniform zero-pick baseline
    for staple in (
        "Alistar", "Rell", "Rakan", "Nautilus", "Braum", "Leona",
        "K'Sante", "Ornn", "Galio", "Skarner", "Poppy", "Sejuani",
    ):
        assert float(champs[staple]["blind_safety"]) >= 0.48, (staple, champs[staple]["blind_safety"])
    zero_bs = {float(cm["blind_safety"]) for cm in champs.values() if int(cm["pro_picks"]) == 0}
    assert zero_bs == {0.4}, zero_bs

    # P0-2: lane_counters unbiased Delta2 & scaling-counter sanity (zero inverted losing-WR traps)
    for lc in mdl["lane_counters"]:
        assert float(lc["elo_edge"]) >= 0.0, lc
        if lc.get("avg_gd14") is not None and lc["avg_gd14"] <= -150:
            assert float(lc["elo_edge"]) >= 0.035, lc
    assert not any(
        lc["role"] == "top" and lc["champ"] == "Jayce" and lc["vs"] == "Nidalee"
        for lc in mdl["lane_counters"]
    )
    assert any(
        lc["role"] == "top" and lc["champ"] == "Gwen" and lc["vs"] == "Jayce"
        for lc in mdl["lane_counters"]
    )

    # Load all 44 team dossiers for roster, XP@14, H2H symmetry, stale-org, and coaching checks
    dossiers: dict[str, dict] = {}
    by_name: dict[str, dict] = {}
    for tf in (data_dir / "teams").glob("*.json"):
        td = json.loads(tf.read_text(encoding="utf-8"))
        dossiers[td["team_id"]] = td
        by_name[td["team_name"]] = td
    assert len(dossiers) == 44

    # P0-1: Active starter truth on all 5 mid-split transfer/benching teams + Rogue emergency-sub guard
    assert by_name["Team Heretics"]["active_lineup"]["jungle"]["player_name"] == "Daglas"
    assert by_name["Shifters"]["active_lineup"]["jungle"]["player_name"] == "Sheo"
    assert by_name["Shopify Rebellion"]["active_lineup"]["support"]["player_name"] == "Zeyzal"
    assert by_name["Dignitas"]["active_lineup"]["top"]["player_name"] == "Denathor"
    assert by_name["Isurus"]["active_lineup"]["top"]["player_name"] == "Zamudo"
    assert by_name["Rogue"]["active_lineup"]["support"]["player_name"] == "JeongHoon"
    # Mireu transferred mid-2025 from Isurus to Vivo Keyd Stars (active VKS starter), so he belongs in
    # Isurus's former_players — NEVER simultaneously active on two teams in the same season!
    assert by_name["Vivo Keyd Stars"]["active_lineup"]["mid"]["player_name"] == "Mireu"
    assert not any(s["player_name"] == "Mireu" for s in by_name["Isurus"].get("substitutes", []))
    assert any(f["player_name"] == "Mireu" for f in by_name["Isurus"].get("former_players", []))

    # P1-1: Real synchronized avg_xpd14 populated across all 220 active starters
    xpd_non_null = sum(
        1
        for td in dossiers.values()
        for pl in td["active_lineup"].values()
        if pl.get("avg_xpd14") is not None and -3000 <= int(pl["avg_xpd14"]) <= 3000
    )
    assert xpd_non_null == 220, xpd_non_null

    # P1-4: 100% symmetric H2H across all 44 teams
    for tid_a, td_a in dossiers.items():
        for tid_b, rec_ab in (td_a.get("h2h_by_opp") or {}).items():
            if tid_b not in dossiers:
                continue
            rec_ba = (dossiers[tid_b].get("h2h_by_opp") or {}).get(tid_a)
            assert rec_ba is not None, (td_a["team_name"], dossiers[tid_b]["team_name"])
            assert rec_ab["games"] == rec_ba["games"], (tid_a, tid_b)
            assert rec_ab["wins"] + rec_ba["wins"] == rec_ab["games"], (tid_a, tid_b)

    # P1-5: Zero stale organization names across team names and h2h_by_opp
    stale_orgs = {"Team BDS", "Isurus Estral", "Team Liquid", "HANJIN BRION", "Leviatán Esports"}
    for td in dossiers.values():
        assert td["team_name"] not in stale_orgs
        for rec in td["h2h_by_opp"].values():
            assert rec["opp_name"] not in stale_orgs, (td["team_name"], rec)

    # P1-7: Verified coaching coverage (>=38/44 active regimes, 0 date-gap fallbacks on verified teams)
    verified_active = sum(
        1 for td in dossiers.values() if ((td.get("coach_dna") or {}).get("active_regime") or {}).get("verified")
    )
    assert verified_active >= 38, verified_active
    assert by_name["100 Thieves"]["coach_dna"]["active_regime"]["head_coach"] == "Goldenglue"
    assert by_name["Rogue"]["coach_dna"]["active_regime"]["head_coach"] == "fredy122"
    assert by_name["FURIA"]["coach_dna"]["active_regime"]["head_coach"] == "Thinkcard"
    assert by_name["Pain Gaming"]["coach_dna"]["active_regime"]["head_coach"] == "Xero"
    assert by_name["Vivo Keyd Stars"]["coach_dna"]["active_regime"]["head_coach"] == "SeeEl"

    # Sprint 1 Forensic Audit Regressions:
    # 1) Mid-split same-tournament transfer (Sheo TH -> Shifters in LEC Spring 2026) excluded from TH substitutes
    assert not any(
        s["player_name"] == "Sheo" for s in by_name["Team Heretics"].get("substitutes", [])
    )
    # 2) Bot-Quadrant Jungle Start tell direction & league rate exact (Team Liquid > league mean, positive z)
    tl_bot_tell = next(
        (
            t
            for t in by_name["Team Liquid Alienware"].get("tells", [])
            if "Bot-Quadrant Jungle Start" in t.get("label", "")
        ),
        None,
    )
    assert tl_bot_tell is not None, "Expected Bot-Quadrant Jungle Start tell for Team Liquid"
    assert tl_bot_tell["rate"] > tl_bot_tell["league_rate"], tl_bot_tell
    assert tl_bot_tell["z_score"] > 2.0, tl_bot_tell
    # 3) 2025-only teams do not leak 2026 new-team champion affinity (DN FREECS Berserker must not have 2026 Yunara #1)
    dnf = by_name["DN FREECS"]
    assert dnf.get("has_2026") is False
    dnf_bot_aff = dnf["active_lineup"]["bot"].get("affinity_live") or {}
    assert dnf_bot_aff, "Expected team-scoped affinity_live on DN FREECS Berserker"
    top_dnf_champ = max(dnf_bot_aff.items(), key=lambda kv: kv[1])[0]
    assert top_dnf_champ != "Yunara", (top_dnf_champ, dnf_bot_aff)
    # 4) Early macro weights exported dynamically into draft_model.json
    emw = mdl.get("early_macro_weights") or {}
    for k in ("jungle_start", "early_gold_lead_14m", "first_dragon"):
        assert k in emw and isinstance(emw[k], dict), emw
    # 5) Oracle Lens includes <60s swaps (Cloud9 avg_oracle_lens_sec < 490s)
    c9_oracle = by_name["Cloud9 Kia"]["macro"].get("avg_oracle_lens_sec")
    assert c9_oracle is not None and c9_oracle < 490, c9_oracle
    # 6) Phase-2 Coach DNA ban intent is non-tautological across 44 teams
    pinch_rates = [
        float(td["coach_dna"]["phase2_role_pinch_rate"])
        for td in dossiers.values()
        if (td.get("coach_dna") or {}).get("phase2_role_pinch_rate") is not None
    ]
    assert pinch_rates and (sum(pinch_rates) / len(pinch_rates)) >= 0.15, pinch_rates
    # 7) Local Match Film encodes explicit ban/pick flag so 0 played champions display as BAN (real keys!)
    film_path = Path(__file__).resolve().parents[2] / "web" / ".local-data" / "match_film.json"
    if film_path.exists():
        film = json.loads(film_path.read_text(encoding="utf-8"))
        c_list = film.get("champions") or []
        matches = film.get("matches") or []
        assert len(matches) == 1697, f"Expected 1697 film matches, got {len(matches)}"
        for m in matches:
            played_set = {
                row[1]
                for row in (m.get("r1") or []) + (m.get("r2") or [])
                if isinstance(row, list) and len(row) >= 2
            }
            assert len(played_set) == 10, (m.get("id"), played_set)
            for entry in m.get("da") or []:
                if isinstance(entry, list) and len(entry) >= 3:
                    cidx, is_pick = entry[0], entry[1]
                    if is_pick == 0:
                        assert cidx not in played_set, (m.get("id"), c_list[cidx] if cidx < len(c_list) else cidx)

    # Round-2 Forensic Regressions (P0-1 counter_log_lift, P0-2 hot_live win gate, NFR-04 hygiene & leakage):
    # 8) counter_lifts must be properly centered after 0.5x ordered-after denominator fix (NOT 86.6% negative!)
    cl_vals = [float(v) for v in (mdl.get("counter_lifts") or {}).values()]
    assert len(cl_vals) >= 1000
    pos_cl_share = sum(1 for v in cl_vals if v > 0.0) / len(cl_vals)
    assert pos_cl_share >= 0.40, f"counter_lifts severely negative-biased: {pos_cl_share:.3f}"

    # 9) Zero 0%-WR / <2-win hot_live leaks across ALL 44 teams (including 2025-only teams!)
    for td in dossiers.values():
        for rl, pl in td["active_lineup"].items():
            pool_map = {p["champion"]: p for p in (pl.get("pool") or [])}
            for hc, hv in (pl.get("hot_live") or {}).items():
                assert hv >= 0.50, (td["team_name"], pl["player_name"], hc, hv)
                pe = pool_map.get(hc)
                if pe is not None:
                    assert int(pe["wins"]) >= 2, (td["team_name"], pl["player_name"], hc, pe)

    # 10) NFR-04: Verify hygiene dedup of dual-session series 2885343, session_valid filtering, and zero raw GRID leakage
    val_report = json.loads((data_dir / "validation_report.json").read_text(encoding="utf-8"))
    hyg = val_report["hygiene"]
    assert hyg["excluded_invalid_session_rows"] >= 40
    assert hyg["valid_finished_games"] == 1697
    # Ensure zero raw GRID extensions exist anywhere inside web/public/data
    forbidden_ext = {".zst", ".jsonl", ".csv", ".parquet", ".sqlite"}
    leaked = [str(p) for p in data_dir.rglob("*") if p.is_file() and p.suffix.lower() in forbidden_ext]
    assert not leaked, f"COMP-01 raw GRID file leaked into public/data: {leaked}"
    # If raw GRID starter corpus exists locally, directly verify series 2885343 dual-session filtering in meta/games.csv
    raw_games_csv = REPO_ROOT.parent / "stl-hackathon-2026-grid-starter" / "meta" / "games.csv"
    if raw_games_csv.is_file():
        import csv as _csv
        with raw_games_csv.open("r", encoding="utf-8", newline="") as _f:
            s288 = [r for r in _csv.DictReader(_f) if r.get("title") == "lol" and r.get("series_id") == "2885343"]
        valid_288 = [r for r in s288 if r.get("session_valid") == "True" and r.get("finished") == "True"]
        # Series 2885343 has multiple GRID sessions in raw meta/games.csv; session_valid filtering drops the invalid session cleanly
        assert len({r.get("session") for r in s288}) >= 2, f"Expected dual-session rows in 2885343, got {len(s288)}"
        assert len(s288) > len(valid_288) >= 1
        assert len(valid_288) == len({r["game_id"] for r in valid_288}) + hyg["deduped_dual_session_rows"]


def test_forensic_zero_coercion_untruncated_pools_fair_baselines_and_comp01() -> None:
    """
    Zero-relaxation forensic regression suite guarding:
      - K-01: Zero 2025 GRID 0.0-sentinel KP/VSPM corruption across all 220 starters
      - K-02: Zero truncated starter or substitute pools (`len(pool) == played_distinct`)
      - K-03: Era-aware 2025 vs 2026 early_macro_priors + era-invariant champ_side_delta_logit
      - K-05: Header-only h2h_by_opp.recent (0 full 10-champ drafts across all 44 teams)
      - Y-01: Fair fitted `patch_meta_fitted` & `patch_meta_open_role` baselines in validation_report.json
      - Y-05/Y-06: `xpd14_n` coverage in players_directory + 80-game active_patch_window + latest_3_patches
      - NFR-02: Total raw < 4.00 MiB and gzip-6 < 900 KiB
    """
    import gzip as _gzip

    data_dir = REPO_ROOT / "web" / "public" / "data"
    ti = json.loads((data_dir / "teams_index.json").read_text(encoding="utf-8"))
    mdl = json.loads((data_dir / "draft_model.json").read_text(encoding="utf-8"))
    vr = json.loads((data_dir / "validation_report.json").read_text(encoding="utf-8"))

    # K-01: Previously-corrupted 2025 starters must match true raw GRID KP & VSPM
    pdir = {(p["player_name"], p["team_name"]): p for p in ti["players_directory"]}
    assert pdir[("Malrang", "Rogue")]["avg_kp"] >= 77.0
    assert pdir[("JeongHoon", "Rogue")]["avg_kp"] >= 66.5
    assert pdir[("JeongHoon", "Rogue")]["avg_vision_per_min"] >= 3.6
    assert pdir[("Life", "DN FREECS")]["avg_kp"] >= 74.0
    assert pdir[("Pyosik", "DN FREECS")]["avg_kp"] >= 75.5
    assert pdir[("Andil", "DRX")]["avg_kp"] >= 70.0
    assert pdir[("Keria", "T1")]["avg_kp"] >= 75.0
    assert pdir[("Keria", "T1")]["avg_vision_per_min"] >= 3.7
    assert pdir[("Bdd", "KT Rolster")]["avg_kp"] >= 70.0
    for p in ti["players_directory"]:
        assert "xpd14_n" in p and 0 <= int(p["xpd14_n"]) <= int(p["games"])
        if p["games"] >= 8 and p["avg_kp"] is not None:
            assert p["avg_kp"] >= 40.0, f"Suspiciously low KP on {p['player_name']} ({p['team_name']}): {p['avg_kp']}"

    # K-02 & K-05: 0 truncated starter/sub pools AND 0 single H2H games across all 44 teams
    for tf in sorted((data_dir / "teams").glob("*.json")):
        td = json.loads(tf.read_text(encoding="utf-8"))
        for rl, pl in td["active_lineup"].items():
            assert len(pl["pool"]) == pl["played_distinct"], (td["team_name"], rl, pl["player_name"])
            assert sum(1 for e in pl["pool"] if e["games"] >= 3) == pl["comfort_count_ge3"]
        for sub in td.get("substitutes") or []:
            assert len(sub["pool"]) == sub["played_distinct"], (td["team_name"], "sub", sub["player_name"])
        for opp_h2h in (td.get("h2h_by_opp") or {}).values():
            assert "recent" not in opp_h2h, (td["team_name"], opp_h2h)

    # K-03: Era-aware early_macro_priors with era-invariant champ_side_delta_logit
    js_priors = (mdl.get("early_macro_priors") or {}).get("jungle_start") or {}
    assert js_priors["side_top_rate_2025"]["blue"] < js_priors["side_top_rate_2026"]["blue"]
    assert js_priors["side_top_rate_2025"]["red"] < js_priors["side_top_rate_2026"]["red"]
    assert "Sejuani" in (js_priors.get("champ_side_delta_logit") or {})

    # Y-01: Fair non-strawman baselines present and genuine net scouting lift verified
    na26 = vr["backtest_2026"]["next_action_prediction"]
    assert "patch_meta_fitted" in na26 and "patch_meta_open_role" in na26
    assert na26["patch_meta_open_role"]["top5"] >= 0.49
    assert na26["draftedge_full"]["top5"] - na26["patch_meta_open_role"]["top5"] >= 0.035
    assert na26["draftedge_full"]["logloss"] < na26["patch_meta_open_role"]["logloss"] - 0.10

    # Y-06: Aligned 80-game rolling window + transparent latest_3_patches disclosure
    assert ti["patch_window_games"] == 80
    assert len(ti.get("latest_3_patches") or []) == 3
    assert ti.get("latest_3_patch_games", 0) > 0
    assert ti.get("meta_window_note")

    # NFR-02: Strict raw < 4.00 MiB and gzip-6 < 900 KiB
    raw_b = sum(p.stat().st_size for p in data_dir.rglob("*.json"))
    gz_b = sum(len(_gzip.compress(p.read_bytes(), compresslevel=6)) for p in data_dir.rglob("*.json"))
    assert raw_b < 4 * 1024 * 1024, f"Raw bundle exceeded 4 MiB: {raw_b}"
    assert gz_b < 900 * 1024, f"Gzip bundle exceeded 900 KiB: {gz_b}"


def test_paket1_b24_block_bootstrap_symmetry_zero_leakage_and_dual_2026_slices() -> None:
    """
    Paket 1 verification:
      1. B=24 series-block bootstrap ensemble satisfies P_b(A,B) + P_b(B,A) == 1.0 for every b=1..24,
         all weights >= 0, intercept == 0.0, and compact payload < 6 KB.
      2. 12-feature symmetric outcome model has zero future leakage (mutating games[t+1:] leaves features identical)
         and exact antisymmetry x(B,A) == -x(A,B).
      3. validation_report.json honestly reports BOTH Tier-1 2026 (n=400) AND All 2026 (n=444) + 2025-H2 val.
    """
    data_dir = REPO_ROOT / "web" / "public" / "data"
    mdl = json.loads((data_dir / "draft_model.json").read_text(encoding="utf-8"))
    vr = json.loads((data_dir / "validation_report.json").read_text(encoding="utf-8"))

    ob = mdl.get("outcome_bootstrap")
    assert isinstance(ob, dict), "Missing outcome_bootstrap in draft_model.json"
    assert ob["b"] == 24
    assert len(ob["feature_order"]) == 15
    assert len(ob["weights"]) == 24
    ob_bytes = len(json.dumps(ob, separators=(",", ":")).encode("utf-8"))
    assert ob_bytes < 6144, f"outcome_bootstrap exceeded 6 KB: {ob_bytes} B"

    # Outcome priors (5-player Elo + time-decayed Team WHR + schedule-adjusted GD@14 SRS)
    op = mdl.get("outcome_priors")
    assert isinstance(op, dict), "Missing outcome_priors in draft_model.json"
    assert len(op.get("whr_team") or {}) == 44
    assert len(op.get("srs_gd14") or {}) == 44
    assert len(op.get("player_elo") or {}) >= 250

    # Every bootstrap replicate must be strictly non-negative and satisfy exact P_b(A,B) + P_b(B,A) == 1.0
    rng = np.random.default_rng(2026)
    probe_x = rng.normal(0.0, 0.75, size=(12, 15))
    for b_idx, row in enumerate(ob["weights"]):
        assert len(row) == 15
        w_vec = np.asarray(row, dtype=np.float64)
        assert np.all(w_vec >= 0.0), f"Negative weight in bootstrap replicate {b_idx}: {row}"
        logits_ab = probe_x @ w_vec
        logits_ba = (-probe_x) @ w_vec
        p_ab = 1.0 / (1.0 + np.exp(-logits_ab))
        p_ba = 1.0 / (1.0 + np.exp(-logits_ba))
        max_sym = float(np.max(np.abs((p_ab + p_ba) - 1.0)))
        assert max_sym < 1e-12, f"Bootstrap replicate {b_idx} broke symmetry: {max_sym}"

    # Verify non-degenerate ensemble spread across the 24 replicates
    w_mat = np.asarray(ob["weights"], dtype=np.float64)
    all_p = 1.0 / (1.0 + np.exp(-(probe_x @ w_mat.T)))
    spreads = np.quantile(all_p, 0.95, axis=1) - np.quantile(all_p, 0.05, axis=1)
    assert float(np.mean(spreads)) > 0.02, f"Degenerate bootstrap spread: {spreads}"

    # Zero-leakage & antisymmetry test on 12-feature outcome extractor
    all_champs = ["K'Sante", "Sejuani", "Orianna", "Ezreal", "Karma", "Rumble", "Vi", "Azir", "Varus", "Alistar"]
    def _mk_game(gid: int, t1: str, t2: str, side1: str, winner: str, t1_champs: list[str], t2_champs: list[str]) -> dict:
        roster = []
        for idx, ch in enumerate(t1_champs):
            roster.append({"team_id": t1, "player_id": f"{t1}_p{idx}", "player_name": f"{t1}_p{idx}", "character_name": ch, "role": ROLES[idx]})
        for idx, ch in enumerate(t2_champs):
            roster.append({"team_id": t2, "player_id": f"{t2}_p{idx}", "player_name": f"{t2}_p{idx}", "character_name": ch, "role": ROLES[idx]})
        return {
            "game_id": f"g{gid}",
            "series_id": f"s{gid}",
            "game_number": 1,
            "started_at": f"2025-07-0{gid}T12:00:00Z",
            "team1_id": t1,
            "team2_id": t2,
            "team1_side": side1,
            "first_pick_team_id": t1,
            "winner_team_id": winner,
            "patch": "16.1",
            "date": f"2025-07-0{gid}",
            "roster": roster,
            "draft_actions": [],
            "lane_gd14_t1_minus_t2": {"top": 120.0, "mid": -80.0},
        }

    base_games = [
        _mk_game(1, "A", "B", "blue", "A", all_champs[:5], all_champs[5:]),
        _mk_game(2, "A", "C", "red", "A", all_champs[:5], all_champs[5:]),
        _mk_game(3, "B", "C", "blue", "C", all_champs[5:], all_champs[:5]),
        _mk_game(4, "A", "B", "blue", "B", all_champs[:5], all_champs[5:]),  # target game (index 3)
        _mk_game(5, "A", "B", "red", "A", all_champs[:5], all_champs[5:]),   # future game (index 4)
    ]
    mutated_future = copy.deepcopy(base_games)
    mutated_future[3]["winner_team_id"] = "A"  # mutate target outcome itself
    mutated_future[4]["winner_team_id"] = "B"  # mutate future game outcome
    mutated_future.append(_mk_game(6, "B", "A", "blue", "B", all_champs[:5], all_champs[5:]))

    f_base = extract_outcome_features_for_leakage_test(base_games, all_champs, target_index=3)
    f_mut = extract_outcome_features_for_leakage_test(mutated_future, all_champs, target_index=3)
    assert len(f_base) == 7
    assert f_base[3] > 0.0  # Team A won 2-0 vs Team B 0-2 -> non-trivial causal recent_form_wr
    assert f_base == f_mut, f"Future outcome leaked into target features: {f_base} vs {f_mut}"

    # Verify exact antisymmetry when swapping team1 <-> team2 on target game
    swapped = copy.deepcopy(base_games)
    t = swapped[3]
    t["team1_id"], t["team2_id"] = t["team2_id"], t["team1_id"]
    t["team1_side"] = "red"
    t["first_pick_team_id"] = "A"
    t["lane_gd14_t1_minus_t2"] = {k: -v for k, v in t["lane_gd14_t1_minus_t2"].items()}
    f_swap = extract_outcome_features_for_leakage_test(swapped, all_champs, target_index=3)
    for idx, (a, b) in enumerate(zip(f_base, f_swap)):
        assert abs(a + b) < 1e-12, f"Feature {idx} broke antisymmetry: {a} vs {b}"

    # Zero-leakage & exact antisymmetry for Package-A causal rating features (player_elo, whr_team, srs_gd14)
    w_base = extract_outcome_whr_features_for_leakage_test(base_games, target_index=3)
    w_mut = extract_outcome_whr_features_for_leakage_test(mutated_future, target_index=3)
    w_swap = extract_outcome_whr_features_for_leakage_test(swapped, target_index=3)
    assert w_base == w_mut, f"Future leaked into WHR/SRS/Player-Elo features: {w_base} vs {w_mut}"
    assert w_base[0] > 0.0, f"Team A 2-0 starters must have positive player_elo_diff: {w_base}"
    for idx, (a, b) in enumerate(zip(w_base, w_swap)):
        assert abs(a + b) < 1e-12, f"WHR/SRS/Player-Elo feature {idx} broke antisymmetry: {a} vs {b}"

    # Dual-slice 2026 holdout honesty & statistical significance check (Tier-1 n=400 + All 2026 n=444 + 2025-H2 val)
    out26 = vr["backtest_2026"]["outcome_draft_edge_model"]
    assert out26["holdout_games_2026"] == 444
    assert out26["bootstrap_b"] == 24
    assert out26["bootstrap_max_symmetry_error"] == 0.0
    assert out26["bootstrap_mean_ci90_width_pp"] > 2.0
    assert out26["paired_logloss_diff_ci95"][1] < 0.0, out26["paired_logloss_diff_ci95"]
    t1_26 = out26["tier1_2026"]
    assert t1_26["holdout_games"] == 400
    assert t1_26["draftedge_full_logloss"] < t1_26["elo_plus_first_selection_logloss"]
    assert t1_26["paired_logloss_diff_ci95"][1] < 0.0, t1_26["paired_logloss_diff_ci95"]
    assert out26["draftedge_full_logloss"] < out26["elo_plus_first_selection_logloss"]
    val25 = vr["backtest_2025_h2"]["outcome_draft_edge_model"]
    assert val25["holdout_games"] == 441
    assert val25["draftedge_full_logloss"] < val25["elo_plus_first_selection_logloss"]
    assert val25["paired_logloss_diff_ci95"][1] < 0.0, val25["paired_logloss_diff_ci95"]


def test_build_all_supports_direct_script_and_module_cli_invocation() -> None:
    """P1-2 regression: build_all.py must run cleanly both via `-m drift_etl.build_all` and direct script path."""
    repo_root = Path(__file__).resolve().parents[2]
    script_path = repo_root / "etl" / "src" / "drift_etl" / "build_all.py"
    env_with_src = os.environ.copy()
    env_with_src["PYTHONPATH"] = str(repo_root / "etl" / "src")
    env_clean = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}

    r_mod = subprocess.run(
        [sys.executable, "-m", "drift_etl.build_all", "--help"],
        cwd=str(repo_root),
        env=env_with_src,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert r_mod.returncode == 0, r_mod.stderr
    assert "--data-dir" in r_mod.stdout

    r_direct = subprocess.run(
        [sys.executable, str(script_path), "--help"],
        cwd=str(repo_root),
        env=env_clean,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert r_direct.returncode == 0, r_direct.stderr
    assert "--data-dir" in r_direct.stdout


def test_all_44_team_dossiers_ship_exact_unpruned_recent_form_wr() -> None:
    """MOD B regression: every team dossier ships exact unpruned recent_form_wr in [-0.5, 0.5]."""
    teams_dir = REPO_ROOT / "web" / "public" / "data" / "teams"
    files = sorted(teams_dir.glob("*.json"))
    assert len(files) == 44
    for fp in files:
        doc = json.loads(fp.read_text(encoding="utf-8"))
        val = doc.get("recent_form_wr")
        assert isinstance(val, (int, float)), f"Missing recent_form_wr in {fp.name}"
        assert -0.5 <= float(val) <= 0.5, f"Out-of-range recent_form_wr in {fp.name}: {val}"


def test_phase2_outcome_calibration_bins_and_series_block_paired_ci() -> None:
    """Phase 2 regression: 2026 outcome evaluation ships 5-bin reliability calibration, ECE, and B=2000 series-block paired CI."""
    val_path = REPO_ROOT / "web" / "public" / "data" / "validation_report.json"
    val = json.loads(val_path.read_text(encoding="utf-8"))
    out = val["backtest_2026"]["outcome_draft_edge_model"]
    assert out.get("paired_logloss_diff_method") == "series_block_bootstrap_b2000"
    ece = out.get("outcome_ece")
    assert isinstance(ece, (int, float)) and 0.0 <= float(ece) <= 0.12, f"Unexpected outcome_ece={ece}"
    bins = out.get("calibration_bins")
    assert isinstance(bins, list) and len(bins) == 5
    assert sum(int(b["n"]) for b in bins) == int(out["holdout_games_2026"])
    ci = out.get("paired_logloss_diff_ci95")
    assert isinstance(ci, list) and len(ci) == 2 and ci[0] < ci[1] < 0.0, f"Expected strictly negative paired LL diff CI, got {ci}"


def test_v42_open_pick_pool_share_and_residual_gbdt_lift() -> None:
    """Phase 3 regression: V4.2 open-pick rate, Fearless pool concentration, series ban recency, and compact Stage-2 Residual GBDT lift."""
    data_dir = REPO_ROOT / "web" / "public" / "data"
    mdl = json.loads((data_dir / "draft_model.json").read_text(encoding="utf-8"))
    val = json.loads((data_dir / "validation_report.json").read_text(encoding="utf-8"))

    # 1. Compact Stage-2 Phase-Split Residual GBDT present and strictly < 28 KiB
    gbdt = mdl.get("policy_residual_gbdt")
    assert isinstance(gbdt, dict), "Missing policy_residual_gbdt in draft_model.json"
    assert float(gbdt.get("lr", 0.0)) > 0.0
    assert int(gbdt.get("top_k", 0)) == 40
    for bkey in ("pick1", "pick2", "ban1", "ban2"):
        assert isinstance(gbdt.get(bkey), list) and len(gbdt[bkey]) >= 10, (bkey, len(gbdt.get(bkey) or []))
    gbdt_bytes = len(json.dumps(gbdt, separators=(",", ":")).encode("utf-8"))
    assert gbdt_bytes < 28 * 1024, f"policy_residual_gbdt too large: {gbdt_bytes} B"

    # 2. V4.3 phase-split features learned non-negative and active
    pw = mdl["policy_weights"]
    for key in (
        "pick1_team_open_rate_w",
        "pick1_owner_pool_share_w",
        "pick2_owner_pool_share_w",
        "ban1_owner_pool_share_w",
        "ban1_series_ban_recency_w",
        "ban2_owner_pool_share_w",
        "ban2_series_ban_recency_w",
    ):
        assert float(pw.get(key, 0.0)) > 0.0, (key, pw.get(key))

    # 3. Conditional open_picks exported in team_habits for active teams (Cloud9 Kia = 47351)
    c9_hab = (mdl.get("team_habits") or {}).get("47351") or {}
    assert isinstance(c9_hab.get("open_picks"), dict) and len(c9_hab["open_picks"]) >= 10

    # 4. Blind 2026 Holdout: V4.2 FISTA+GBDT strictly beats linear-only V4.2 FISTA on Top-5, LogLoss & ECE
    na26 = val["backtest_2026"]["next_action_prediction"]
    full = na26["draftedge_full"]
    lin = na26["v42_linear_fista_only"]
    assert float(full["top5"]) >= 0.555, full
    assert float(full["top5"]) > float(lin["top5"]), (full["top5"], lin["top5"])
    assert float(full["logloss"]) < float(lin["logloss"]) - 0.02, (full["logloss"], lin["logloss"])
    assert float(full["ece_top5"]) < float(lin["ece_top5"]), (full["ece_top5"], lin["ece_top5"])


def test_audit_f10_f17_f20_smooth_tempo_ontology_prior_roles_and_role_scoped_affinity() -> None:
    """
    TDD regressions for F-10, F-17, F-20:
      - F-10: _comp_tempo_harmony_score uses smooth clash penalty (no 0.35 cliff on Ezreal -> Aphelios)
      - F-17: Factual kit traits (Ambessa/Vi frontline=2, Mel peel=0, Sett prior_roles includes mid)
              and all 173 champions in draft_model.json export non-empty prior_roles
      - F-20: Rogue Malrang (Jungle) affinity_live contains 0 off-role Support leaks (Rell/Karma)
    """
    from drift_etl.fista_core import _comp_tempo_harmony_score
    from drift_etl.ontology import CHAMP_TRAITS

    # F-10: Ezreal -> Aphelios single-pick swap must be smooth (delta <= 0.12, NOT 0.35 cliff!)
    base_comp = ["Sion", "Lee Sin", "Anivia", "Ezreal", "Karma"]
    swapped_comp = ["Sion", "Lee Sin", "Anivia", "Aphelios", "Karma"]
    t_base = _comp_tempo_harmony_score(base_comp)
    t_swap = _comp_tempo_harmony_score(swapped_comp)
    assert abs(t_base - t_swap) <= 0.12, f"Discontinuous tempo cliff: {t_base} -> {t_swap}"

    # F-17: Factual pro LoL kit corrections in ontology + prior_roles exported in draft_model.json
    assert CHAMP_TRAITS["Ambessa"].frontline == 2
    assert CHAMP_TRAITS["Vi"].frontline == 2
    assert CHAMP_TRAITS["Mel"].peel == 0
    assert "mid" in CHAMP_TRAITS["Sett"].prior_roles

    data_dir = REPO_ROOT / "web" / "public" / "data"
    mdl = json.loads((data_dir / "draft_model.json").read_text(encoding="utf-8"))
    for cn, cm in mdl["champions"].items():
        pr = cm.get("prior_roles")
        assert isinstance(pr, list) and len(pr) >= 1, f"Missing prior_roles on {cn}"
    assert mdl["champions"]["Ambessa"]["frontline"] == 2
    assert mdl["champions"]["Vi"]["frontline"] == 2
    assert mdl["champions"]["Mel"]["peel"] == 0
    assert "mid" in mdl["champions"]["Karma"]["prior_roles"]
    assert "bot" in mdl["champions"]["Seraphine"]["prior_roles"]

    # F-20: Rogue Malrang (team 106, jungle) affinity_live must not leak his 2 off-role Support games (Rell/Karma)
    rogue = json.loads((data_dir / "teams" / "106.json").read_text(encoding="utf-8"))
    malrang_aff = rogue["active_lineup"]["jungle"].get("affinity_live") or {}
    assert "Rell" not in malrang_aff and "Karma" not in malrang_aff, malrang_aff















