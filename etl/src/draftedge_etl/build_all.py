"""
End-to-End DraftEdge ETL Orchestrator (`python -m draftedge_etl.build_all`).

Reads external `STL_DATA_DIR`, builds all aggregate coaching dossiers, Coach
Draft DNA profiles, Elo-deconfounded Draft Edge models, 2026 walk-forward
backtest metrics, and 4 small Cloud9 Kia showcase series draft excerpts, and
writes lean, license-compliant JSON bundles to `web/public/data/`.
"""

from __future__ import annotations

import argparse
import json
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

from .ingest import ingest_grid_corpus
from .models_and_backtest import run_models_and_walkforward_backtest
from .roles_and_dna import (
    build_team_dossiers_and_dna,
    extract_per_game_macro_facts,
    infer_roles_across_corpus,
)


SHOWCASE_SERIES_IDS = (
    "3000378",  # LCS Split 3 2026 Playoffs: LYON vs Cloud9 Kia (1-3 Bo5 — Red-Side FP1 First Selection showcase!)
    "3000372",  # LCS Split 3 2026 Playoffs: Cloud9 Kia vs LYON (3-1 Bo5 win!)
    "2953533",  # LCS Split 2 2026: Cloud9 Kia vs FlyQuest (3-2 full 5-game Silver Scrapes Fearless showcase!)
    "3000374",  # LCS Split 3 2026 Playoffs: Cloud9 Kia vs Team Liquid Alienware (1-3 Bo5)
)


def _extract_showcase_series_excerpts(games: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Build small judge-demo excerpts (4 flagship Cloud9 Kia Bo5 series, draft
    actions + inferred roles + map side / first-pick order only — zero raw feeds).
    """
    by_sid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in games:
        if g["series_id"] in SHOWCASE_SERIES_IDS:
            by_sid[g["series_id"]].append(g)

    out: list[dict[str, Any]] = []
    for sid in SHOWCASE_SERIES_IDS:
        sgames = sorted(by_sid.get(sid, []), key=lambda x: x["game_number"])
        if not sgames:
            continue
        g0 = sgames[0]
        t1_id, t2_id = g0["team1_id"], g0["team2_id"]
        t1_w = sum(1 for g in sgames if g["winner_team_id"] == t1_id)
        t2_w = len(sgames) - t1_w
        out.append(
            {
                "series_id": sid,
                "event": g0.get("event", ""),
                "stage": g0.get("stage", ""),
                "date": g0["started_at"][:10],
                "patch": g0["patch"],
                "team1_id": t1_id,
                "team1_name": g0["team1_name"],
                "team2_id": t2_id,
                "team2_name": g0["team2_name"],
                "score_summary": f"{g0['team1_name']} {t1_w}–{t2_w} {g0['team2_name']}",
                "games": [
                    {
                        "game_number": g["game_number"],
                        "patch": g["patch"],
                        "duration_sec": g["duration_sec"],
                        "winner_team_id": g["winner_team_id"],
                        "first_pick_team_id": g["first_pick_team_id"],
                        "team1_side": g["team1_side"],
                        "team2_side": g["team2_side"],
                        "draft_actions": [
                            {
                                "seq": da["seq"],
                                "type": da["type"],
                                "team_id": da["team_id"],
                                "champion": da["character_name"],
                            }
                            for da in g["draft_actions"]
                        ],
                        "lineups": [
                            {
                                "team_id": r["team_id"],
                                "player_name": r["player_name"],
                                "role": r.get("role", ""),
                                "champion": r["character_name"],
                            }
                            for r in g["roster"]
                        ],
                    }
                    for g in sgames
                ],
            }
        )
    return out


def build_all_bundles(
    data_dir: str | Path | None = None,
    out_dir: str | Path | None = None,
    max_workers: int | None = None,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    repo_root = Path(__file__).resolve().parents[3]
    public_data_dir = Path(out_dir).resolve() if out_dir else (repo_root / "web" / "public" / "data")
    public_data_dir.mkdir(parents=True, exist_ok=True)

    print("[1/4] Streaming 745 GRID LoL series feeds & applying hygiene/rollback filters...")
    corpus = ingest_grid_corpus(data_dir=data_dir, max_workers=max_workers)
    print(
        f"      Valid finished games: {corpus.hygiene['valid_finished_games']} "
        f"(20-action clean: {corpus.hygiene['clean_20_action_draft_games']}, "
        f"2026 Red-Side FP rate: {corpus.hygiene['red_side_first_pick_rate_2026']*100:.1f}%)"
    )

    print("[2/4] Running 2-pass lane-swap-resistant role inference & early-game {x, y} macro extraction...")
    role_summary = infer_roles_across_corpus(corpus)
    extract_per_game_macro_facts(corpus)

    print("[3/4] Computing Coach Draft DNA, active lineups/subs, Wilson CIs & scouting dossiers...")
    dossiers_bundle = build_team_dossiers_and_dna(corpus)

    print("[4/4] Running chronological Elo-deconfounded Draft Edge model & leak-free 2026 holdout backtest...")
    all_champs = sorted(corpus.characters.keys())
    model_bundle = run_models_and_walkforward_backtest(corpus.games, all_champs)

    # Attach final Team Elos into team dossiers
    for tid, td in dossiers_bundle["teams"].items():
        td["elo"] = model_bundle["team_elos"].get(tid, 1500.0)

    showcase_excerpts = _extract_showcase_series_excerpts(corpus.games)

    elapsed = round(time.perf_counter() - t0, 2)

    # Write clean, modular, strictly aggregate JSON files to web/public/data/
    files_to_write = {
        "dossiers.json": dossiers_bundle,
        "draft_model.json": {
            "logistic_weights": model_bundle["logistic_weights"],
            "champions": model_bundle["champions"],
            "synergy_pairs": model_bundle["synergy_pairs"],
            "lane_counters": model_bundle["lane_counters"],
            "setup_ban_tells": model_bundle["setup_ban_tells"],
        },
        "showcase_series.json": {"series": showcase_excerpts},
        "validation_report.json": {
            "build_seconds": elapsed,
            "hygiene": corpus.hygiene,
            "role_inference": {
                "players_inferred": role_summary["players_with_inferred_roles"],
            },
            "backtest_2026": model_bundle["backtest_2026"],
        },
    }

    written_sizes: dict[str, int] = {}
    for fname, payload in files_to_write.items():
        fpath = public_data_dir / fname
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        fpath.write_text(text, encoding="utf-8")
        written_sizes[fname] = fpath.stat().st_size

    tot_kb = sum(written_sizes.values()) / 1024.0
    bt_full = model_bundle["backtest_2026"]["next_action_prediction"].get("draftedge_full", {})
    bt_meta = model_bundle["backtest_2026"]["next_action_prediction"].get("patch_meta_only", {})
    print(f"\n=== ETL COMPLETE in {elapsed}s | Total public aggregate bundle: {tot_kb:.1f} KB ===")
    print(
        f"2026 Holdout Top-5 Next-Action Hit Rate: DraftEdge Full = {bt_full.get('top5', 0)*100:.1f}% "
        f"(95% CI {bt_full.get('top5_ci95')}) vs Patch-Meta Baseline = {bt_meta.get('top5', 0)*100:.1f}%"
    )
    return {
        "elapsed_sec": elapsed,
        "sizes_bytes": written_sizes,
        "hygiene": corpus.hygiene,
        "backtest_2026": model_bundle["backtest_2026"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build DraftEdge aggregate bundles from official GRID dataset.")
    parser.add_argument("--data-dir", default=None, help="Path to stl-hackathon-2026-grid-starter")
    parser.add_argument("--out-dir", default=None, help="Output directory for aggregate JSON bundles")
    parser.add_argument("--workers", type=int, default=None, help="Max worker processes")
    args = parser.parse_args()
    build_all_bundles(data_dir=args.data_dir, out_dir=args.out_dir, max_workers=args.workers)


if __name__ == "__main__":
    main()
