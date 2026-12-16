"""
Automated verification tests for DraftEdge ETL, 2026 First Selection,
Lane-Swap-Resistant Role Inference, Coach Draft DNA, and Zero-Leakage Backtest.
"""

from __future__ import annotations

import copy
import json
from compression import zstd
from pathlib import Path

import pytest

from draftedge_etl.coaching_registry import resolve_coaching_regime
from draftedge_etl.ingest import (
    _parse_single_series_file,
    normalize_xy,
    resolve_data_dir,
)
from draftedge_etl.models_and_backtest import (
    infer_open_roles_distribution,
    predict_single_game_for_leakage_test,
)
from draftedge_etl.ontology import CHAMP_TRAITS, ROLES
from draftedge_etl.roles_and_dna import _assign_team_roles_pass1
from draftedge_etl.stats_utils import (
    eb_shrink,
    parse_patch_tuple,
    wilson_interval_90,
)


def test_wilson_and_eb_bounds() -> None:
    lo, hi = wilson_interval_90(8, 10)
    assert 0.45 < lo < 0.80 < hi <= 1.0
    assert wilson_interval_90(0, 0) == (0.0, 1.0)
    # 1/1 raw 100% must shrink strongly toward 50% prior
    shrunk = eb_shrink(1, 1, 0.50, kappa=6.0)
    assert 0.50 < shrunk < 0.65


def test_patch_tuple_numeric_ordering() -> None:
    patches = ["15.2", "15.10", "16.1", "16.17", "16.3"]
    ordered = sorted(patches, key=parse_patch_tuple)
    assert ordered == ["15.2", "15.10", "16.1", "16.3", "16.17"]


def test_antidiagonal_mirror_preserves_top_and_bot_lanes() -> None:
    # Top-left corner of Summoner's Rift (x=1200, y=13500) is Top lane for BOTH Blue and Red!
    u_blue, v_blue = normalize_xy(1200.0, 13500.0, "blue")
    u_red, v_red = normalize_xy(1200.0, 13500.0, "red")
    assert v_blue > u_blue  # Top lane has v > u
    assert v_red > u_red  # Mirrored Red side ALSO keeps Top lane at v > u!

    # Red fountain (14300, 14300) maps near (0, 0) own-base in Red perspective
    ur_base, vr_base = normalize_xy(14300.0, 14300.0, "red")
    assert ur_base < 0.10 and vr_base < 0.10


def test_all_155_ontology_champions_valid() -> None:
    assert len(CHAMP_TRAITS) >= 155
    for name, tr in CHAMP_TRAITS.items():
        assert tr.damage in ("AD", "AP", "MIX", "TANK"), name
        assert all(r in ROLES for r in tr.prior_roles), name


def test_coaching_regime_splits_cloud9_mid_2026() -> None:
    r_spring = resolve_coaching_regime("Cloud9 Kia", "2026-04-10T20:00:00Z", "LCS - Split 2 2026")
    r_summer = resolve_coaching_regime("Cloud9 Kia", "2026-09-19T20:00:00Z", "LCS - Split 3 2026")
    assert r_spring.regime_id != r_summer.regime_id
    assert r_summer.head_coach == "IWillDominate"
    assert r_summer.verified is True


def test_constraint_propagated_flex_role_resolution() -> None:
    role_probs = {
        "Aurora": {"top": 0.45, "jungle": 0.01, "mid": 0.52, "bot": 0.01, "support": 0.01},
        "Orianna": {"top": 0.01, "jungle": 0.01, "mid": 0.96, "bot": 0.01, "support": 0.01},
    }
    # With only Aurora picked, both Top and Mid remain substantially open (~0.54 and ~0.47)
    open_after_aurora = infer_open_roles_distribution(["Aurora"], role_probs)
    assert 0.35 < open_after_aurora["top"] < 0.70
    assert 0.30 < open_after_aurora["mid"] < 0.65

    # Once Orianna (96% Mid) is ALSO picked, Aurora is forced Top -> BOTH Top and Mid close (< 0.06)!
    open_after_both = infer_open_roles_distribution(["Aurora", "Orianna"], role_probs)
    assert open_after_both["mid"] < 0.05
    assert open_after_both["top"] < 0.08
    assert open_after_both["jungle"] > 0.94


def test_explicit_bang_rollback_undoes_draft_and_abandoned_game(tmp_path: Path) -> None:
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


def test_real_c9_vs_lyon_3000378_first_selection_and_roles() -> None:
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
    # Verify 2026 First Selection: Cloud9 Kia (47351) was on RED map side AND had FIRST PICK!
    c9_side = g1["team1_side"] if g1["team1_id"] == "47351" else g1["team2_side"]
    assert c9_side == "red"
    assert g1["first_pick_team_id"] == "47351"

    # Load Game 1 roster & verify role inference for C9 Kia and LYON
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

    # Corrupt EVERY future game after index 3
    mutated_games = copy.deepcopy(synthetic_games)
    for fg in mutated_games[4:]:
        fg["winner_team_id"] = "T2"
        fg["draft_actions"][0]["character_name"] = "Aatrox"
        for r in fg["roster"]:
            r["character_name"] = "Ahri"

    after_mutation_preds = predict_single_game_for_leakage_test(mutated_games, champs, target_index=3)
    for ch in champs:
        assert abs(baseline_preds[ch] - after_mutation_preds[ch]) < 1e-12
