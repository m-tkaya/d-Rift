"""
Regressions for the aggregate-only public bundle (COMP-01), current-season role
gates, false-discovery control on tells, and real former-player intervals.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any, Iterator

import pytest

from drift_etl.stats_utils import (
    benjamini_hochberg,
    binomial_p_value,
    tell_grade,
    wilson_interval_90,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "web" / "public" / "data"
FORBIDDEN_KEYS = {"game_log", "signature_comps", "recent_series", "receipt_ids"}


def _dossiers() -> list[dict[str, Any]]:
    docs = [json.loads(p.read_text(encoding="utf-8")) for p in sorted((DATA_DIR / "teams").glob("*.json"))]
    assert len(docs) == 44
    return docs


def _walk(node: Any) -> Iterator[dict[str, Any]]:
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from _walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk(v)


def _gate() -> Any:
    spec = importlib.util.spec_from_file_location("verify_compliance", REPO_ROOT / "scripts" / "verify_compliance.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---------------------------------------------------------------- COMP-01


def test_dossiers_ship_zero_per_game_rows() -> None:
    for td in _dossiers():
        for node in _walk(td):
            assert not (FORBIDDEN_KEYS & set(node)), (td["team_name"], FORBIDDEN_KEYS & set(node))
        for h2h in td["h2h_by_opp"].values():
            assert "recent" not in h2h, td["team_name"]


def test_aggregates_that_replace_the_rows() -> None:
    for td in _dossiers():
        ex = td["explorer"]
        arch = ex["archetype_profile"]
        assert arch, td["team_name"]
        for row in arch:
            assert set(row) == {"archetype", "games", "wins", "wr", "avg_gd14", "wilson_90"}
            assert row["wilson_90"] == list(wilson_interval_90(row["wins"], row["games"]))
            if row["games"] < 3:
                assert row["avg_gd14"] is None
        assert sum(r["games"] for r in arch) == td["macro"]["games"]

        events = ex["event_record"]
        assert events, td["team_name"]
        for row in events:
            assert set(row) == {"event", "series", "series_wins", "series_losses", "games", "wins"}
            assert row["series_wins"] + row["series_losses"] <= row["series"]
        assert sum(r["games"] for r in events) == td["macro"]["games"]
        assert sum(r["wins"] for r in events) == td["macro"]["wins"]


def test_evidence_splits_reconcile_and_hide_small_cells() -> None:
    seen = 0
    for td in _dossiers():
        assert td["evidence_window"]["recent_patches"]
        for node in _walk(td):
            sp = node.get("splits")
            if sp is None:
                continue
            seen += 1
            assert sp and set(sp) <= {"side", "period"}
            for k1, n1, k2, n2 in sp.values():
                assert 0 <= k1 <= n1 and 0 <= k2 <= n2
                assert n1 == 0 or n1 >= 3, node
                assert n2 == 0 or n2 >= 3, node
        for pl in td["active_lineup"].values():
            for pe in pl["pool"]:
                for k1, n1, k2, n2 in (pe.get("splits") or {}).values():
                    assert (k1 + k2, n1 + n2) == (pe["wins"], pe["games"]), pe
    assert seen > 1000


def test_compliance_gate_fails_on_any_per_game_row(tmp_path: Path) -> None:
    gate = _gate()
    good = {"team_id": "1", "h2h_by_opp": {"2": {"games": 3, "wins": 1}}, "explorer": {"event_record": []}}
    bad_docs = {
        "game_log": {**good, "game_log": []},
        "signature_comps": {**good, "explorer": {"signature_comps": []}},
        "recent_series": {**good, "explorer": {"recent_series": []}},
        "h2h_recent": {**good, "h2h_by_opp": {"2": {"games": 3, "recent": []}}},
        "receipt_ids": {**good, "tells": [{"receipt_ids": [1]}]},
        "renamed_row": {**good, "matches": [{"date": "2026-10-03", "opponent": "LYON", "won": 1}]},
        "renamed_tuple": {**good, "rows": [["2026-10-03", "16.17", "LYON", "R", 1, 1, 2, -485]]},
    }
    for name, doc in {"good": good, **bad_docs}.items():
        root = tmp_path / name
        (root / "teams").mkdir(parents=True)
        (root / "teams" / "1.json").write_text(json.dumps(doc), encoding="utf-8")
        errors: list[str] = []
        gate.check_zero_per_game_rows(errors, [root])
        assert bool(errors) == (name != "good"), (name, errors)


def test_compliance_gate_covers_web_and_plugin_bundles() -> None:
    gate = _gate()
    roots = {p.relative_to(REPO_ROOT).as_posix() for p in gate.PUBLIC_BUNDLE_ROOTS}
    assert "web/public/data" in roots
    assert "jetbrains-plugin/src/main/resources/drift-data" in roots
    assert "jetbrains-plugin/build/resources/main/drift-data" in roots
    errors: list[str] = []
    gate.check_zero_per_game_rows(errors)
    assert errors == []


# ------------------------------------------------------------ OPUS-08 roles


def test_active_role_probs_follow_the_2026_season() -> None:
    champs = json.loads((DATA_DIR / "draft_model.json").read_text(encoding="utf-8"))["champions"]
    for cn, cm in champs.items():
        assert sum(cm["active_role_probs"].values()) == pytest.approx(1.0, abs=0.002), cn
    active = {cn: cm["active_role_probs"] for cn, cm in champs.items()}
    # Raw 2026 counts: Aatrox 27/41 JGL, Jayce 16/58 JGL, Ziggs 5/13 MID, Corki 0/101 MID, Poppy 4/22 SUP.
    assert active["Aatrox"]["jungle"] >= 0.5
    assert active["Jayce"]["jungle"] >= 0.25
    assert active["Ziggs"]["mid"] >= 0.35
    assert active["Corki"]["mid"] < 0.05
    assert active["Poppy"]["support"] < 0.25


def test_role_state_is_causal_and_shrinks_small_samples() -> None:
    from drift_etl.online_draft_history import OnlineDraftHistory

    def game(day: str, role: str) -> dict[str, Any]:
        return {
            "started_at": f"{day}T12:00:00Z",
            "team1_id": "a",
            "team2_id": "b",
            "winner_team_id": "a",
            "patch": "16.1",
            "game_number": 1,
            "draft_actions": [],
            "macro": {"a": {}, "b": {}},
            "roster": [{"character_name": "Aatrox", "role": role, "team_id": "a", "player_id": "p", "player_name": "p"}],
        }

    hist = OnlineDraftHistory(["Aatrox"])
    for i in range(20):
        hist.update_with_finished_game(game(f"2025-03-{i + 1:02d}", "top"))
    before = hist.current_role_probs()["Aatrox"]
    assert before["top"] > 0.95
    hist.update_with_finished_game(game("2026-02-01", "jungle"))
    one = hist.active_role_probs()["Aatrox"]["jungle"]
    assert 0.05 < one < 0.35, "one game must not flip a career role"
    for i in range(20):
        hist.update_with_finished_game(game(f"2026-02-{i + 2:02d}", "jungle"))
    assert hist.active_role_probs()["Aatrox"]["jungle"] > 0.8
    assert hist.current_role_probs()["Aatrox"]["jungle"] > 0.6
    assert before["top"] > 0.95


# ------------------------------------------------------------ OPUS-19 tells


def test_binomial_and_bh_primitives() -> None:
    assert binomial_p_value(5, 10, 0.5) == pytest.approx(1.0)
    assert binomial_p_value(10, 10, 0.5) == pytest.approx(2 / 1024)
    assert binomial_p_value(6, 78, 0.034, upper_only=True) == pytest.approx(0.05, abs=0.02)
    assert benjamini_hochberg([0.01, 0.04, 0.03, 0.5]) == pytest.approx([0.04, 0.16 / 3, 0.16 / 3, 0.5])
    assert benjamini_hochberg([]) == []


def test_noisy_single_tell_is_never_strong() -> None:
    assert tell_grade(n=78, q_value=0.4, effect=0.043) == "suggestive"
    assert tell_grade(n=78, q_value=0.001, effect=0.03) != "strong"
    assert tell_grade(n=78, q_value=0.001, effect=0.2) == "strong"
    assert tell_grade(n=6, q_value=0.001, effect=0.5) == "low_sample"
    strong = total = 0
    for td in _dossiers():
        for t in td["tells"]:
            total += 1
            assert t["grade"] == tell_grade(t["n"], t["q_value"], t["rate"] - t["league_rate"]), t
            if t["grade"] == "strong":
                strong += 1
                assert t["q_value"] <= 0.05 and abs(t["rate"] - t["league_rate"]) >= 0.079, t
            if t["k"] == 6 and t["n"] == 78:
                assert t["grade"] != "strong", t
    assert total > 100 and strong < total / 2


# ------------------------------------------------- OPUS-20 former players


def test_pool_rows_never_ship_placeholder_intervals() -> None:
    rows = 0
    for td in _dossiers():
        for pl in [*td["active_lineup"].values(), *td["substitutes"], *td["former_players"]]:
            for pe in pl["pool"]:
                rows += 1
                if pe["games"] == 0:
                    assert "wilson_90" not in pe
                    continue
                assert pe["wilson_90"] != [0.0, 1.0], (td["team_name"], pl["player_name"], pe)
                expect = [round(x, 3) for x in wilson_interval_90(pe["wins"], pe["games"])]
                assert pe["wilson_90"] == pytest.approx(expect, abs=0.0011)
    assert rows > 1000
