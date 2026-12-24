"""
Automated verification tests for the Strictly Causal Early-Game Macro
Walk-Forward Backtest Engine (`jungle_start`, `early_gold_lead_14m`, `first_dragon`).
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from drift_etl.early_macro_backtest import (
    predict_early_macro_for_leakage_test,
    run_early_macro_walkforward_backtest,
)
from drift_etl.ontology import ROLES

REPO_ROOT = Path(__file__).resolve().parents[2]


def _make_synthetic_macro_games(count: int = 8) -> list[dict]:
    games = []
    for idx in range(count):
        t1_blue = idx % 2 == 0
        t1_won = idx % 3 != 0
        t1_gd14 = 1200 if t1_won else -950
        t1_js = "bot" if idx % 2 == 0 else "top"
        t2_js = "top" if idx % 3 == 0 else "bot"
        games.append(
            {
                "game_id": f"mg-{idx}",
                "series_id": f"ms-{idx}",
                "started_at": f"2026-01-{idx + 1:02d}T18:00:00Z",
                "team1_id": "T1",
                "team2_id": "T2",
                "team1_side": "blue" if t1_blue else "red",
                "team2_side": "red" if t1_blue else "blue",
                "winner_team_id": "T1" if t1_won else "T2",
                "roster": [
                    {"team_id": "T1", "player_id": f"p1_{rl}", "character_name": cn, "role": rl}
                    for rl, cn in zip(ROLES, ["K'Sante", "Vi", "Orianna", "Varus", "Nautilus"])
                ]
                + [
                    {"team_id": "T2", "player_id": f"p2_{rl}", "character_name": cn, "role": rl}
                    for rl, cn in zip(ROLES, ["Renekton", "Xin Zhao", "Azir", "Ezreal", "Rell"])
                ],
                "macro": {
                    "T1": {
                        "map_side": "blue" if t1_blue else "red",
                        "jungle_start": t1_js,
                        "gd14": t1_gd14,
                        "gd14_by_role": {rl: t1_gd14 // 5 for rl in ROLES},
                        "first_dragon": t1_won,
                    },
                    "T2": {
                        "map_side": "red" if t1_blue else "blue",
                        "jungle_start": t2_js,
                        "gd14": -t1_gd14,
                        "gd14_by_role": {rl: -t1_gd14 // 5 for rl in ROLES},
                        "first_dragon": not t1_won,
                    },
                },
            }
        )
    return games


def test_zero_future_leakage_in_early_macro_state() -> None:
    games = _make_synthetic_macro_games(8)
    base_feats = predict_early_macro_for_leakage_test(games, target_index=4)

    mutated = copy.deepcopy(games)
    for fg in mutated[5:]:
        fg["winner_team_id"] = "T2" if fg["winner_team_id"] == "T1" else "T1"
        for tid in ("T1", "T2"):
            m = fg["macro"][tid]
            m["jungle_start"] = "top" if m["jungle_start"] == "bot" else "bot"
            m["gd14"] = -m["gd14"]
            m["gd14_by_role"] = {rl: -v for rl, v in m["gd14_by_role"].items()}
            m["first_dragon"] = not m["first_dragon"]

    after_feats = predict_early_macro_for_leakage_test(mutated, target_index=4)

    assert len(base_feats["jungle_start"]) == len(after_feats["jungle_start"]) == 2
    for b_row, a_row in zip(base_feats["jungle_start"], after_feats["jungle_start"]):
        assert abs(b_row["p_side"] - a_row["p_side"]) < 1e-12
        for bx, ax in zip(b_row["x"], a_row["x"]):
            assert abs(bx - ax) < 1e-12

    for key in ("early_gold_lead_14m", "first_dragon"):
        b_item = base_feats[key]
        a_item = after_feats[key]
        assert b_item is not None and a_item is not None
        assert abs(b_item["p_side"] - a_item["p_side"]) < 1e-12
        for bx, ax in zip(b_item["x"], a_item["x"]):
            assert abs(bx - ax) < 1e-12


def test_early_macro_walkforward_symmetry_and_non_negativity() -> None:
    games = []
    for idx in range(150):
        # 50 in 2025-H1, 50 in 2025-H2, 50 in 2026
        if idx < 50:
            yr, mo, dy = 2025, 2 + (idx // 20), 1 + (idx % 20)
        elif idx < 100:
            j = idx - 50
            yr, mo, dy = 2025, 8 + (j // 20), 1 + (j % 20)
        else:
            j = idx - 100
            yr, mo, dy = 2026, 2 + (j // 20), 1 + (j % 20)

        t1_blue = idx % 2 == 0
        t1_strong = (idx % 5) != 0
        t1_gd14 = 900 if t1_strong else -750
        games.append(
            {
                "game_id": f"syn-{idx}",
                "series_id": f"ss-{idx}",
                "started_at": f"{yr}-{mo:02d}-{dy:02d}T18:00:00Z",
                "team1_id": "STRONG",
                "team2_id": "WEAK",
                "team1_side": "blue" if t1_blue else "red",
                "team2_side": "red" if t1_blue else "blue",
                "winner_team_id": "STRONG" if t1_strong else "WEAK",
                "roster": [
                    {"team_id": "STRONG", "player_id": f"s_{rl}", "character_name": cn, "role": rl}
                    for rl, cn in zip(ROLES, ["Gnar", "Vi", "Orianna", "Varus", "Rell"])
                ]
                + [
                    {"team_id": "WEAK", "player_id": f"w_{rl}", "character_name": cn, "role": rl}
                    for rl, cn in zip(ROLES, ["Aatrox", "Sejuani", "Azir", "Ezreal", "Nautilus"])
                ],
                "macro": {
                    "STRONG": {
                        "map_side": "blue" if t1_blue else "red",
                        "jungle_start": "top" if (idx % 4 != 0) else "bot",
                        "gd14": t1_gd14,
                        "gd14_by_role": {rl: t1_gd14 // 5 for rl in ROLES},
                        "first_dragon": t1_strong,
                    },
                    "WEAK": {
                        "map_side": "red" if t1_blue else "blue",
                        "jungle_start": "bot" if (idx % 4 != 0) else "top",
                        "gd14": -t1_gd14,
                        "gd14_by_role": {rl: -t1_gd14 // 5 for rl in ROLES},
                        "first_dragon": not t1_strong,
                    },
                },
            }
        )

    out = run_early_macro_walkforward_backtest(games)
    for split in ("val_2025_h2", "holdout_2026"):
        for task in ("jungle_start", "early_gold_lead_14m", "first_dragon"):
            rec = out[split][task]
            assert rec["non_negative_monotonic"] is True
            assert all(w >= 0.0 for w in rec["weights"].values())
            lo, hi = rec["accuracy_ci95"]
            assert 0.0 <= lo <= rec["accuracy"] <= hi <= 1.0
            if task != "jungle_start":
                assert rec["max_symmetry_error"] == 0.0


def test_generated_early_macro_holdout_invariants() -> None:
    val_file = REPO_ROOT / "web" / "public" / "data" / "validation_report.json"
    if not val_file.is_file():
        pytest.skip("validation_report.json not generated yet")

    val = json.loads(val_file.read_text(encoding="utf-8"))
    em26 = val["backtest_2026"].get("early_macro_backtest")
    em25 = val["backtest_2025_h2"].get("early_macro_backtest")
    assert isinstance(em26, dict) and isinstance(em25, dict)

    for task in ("jungle_start", "early_gold_lead_14m", "first_dragon"):
        rec26 = em26[task]
        rec25 = em25[task]
        assert rec26["non_negative_monotonic"] is True
        assert rec25["non_negative_monotonic"] is True
        assert all(w >= 0.0 for w in rec26["weights"].values())
        assert rec26["logloss"] < rec26["coinflip_logloss"]
        lo, hi = rec26["accuracy_ci95"]
        assert lo <= rec26["accuracy"] <= hi

    # Strict holdout sample sizes & calibration lifts over fair recency-weighted map-side baselines
    js26 = em26["jungle_start"]
    gd26 = em26["early_gold_lead_14m"]
    fd26 = em26["first_dragon"]

    assert js26["n"] >= 800
    assert js26["logloss"] < js26["baseline_side_logloss"]
    assert js26["brier"] < js26["baseline_side_brier"]
    assert js26["high_conf_n"] >= 200
    assert js26["high_conf_accuracy"] >= js26["accuracy"]

    assert gd26["n"] >= 400
    assert gd26["scope"] == "post_draft"
    assert gd26["max_symmetry_error"] == 0.0
    assert gd26["logloss"] < gd26["baseline_side_logloss"]
    assert gd26["logloss"] < gd26["baseline_elo_side_logloss"]
    assert gd26["brier"] < gd26["baseline_side_brier"]
    assert gd26["accuracy"] > gd26["baseline_side_accuracy"]
    assert gd26["accuracy"] >= gd26["baseline_elo_side_accuracy"]

    assert fd26["n"] >= 400
    assert fd26["scope"] == "post_draft"
    assert fd26["max_symmetry_error"] == 0.0
    assert fd26["logloss"] <= fd26["baseline_side_logloss"]
    assert "baseline_elo_side_logloss" in fd26
