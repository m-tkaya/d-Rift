"""
End-to-End DraftEdge V3 ETL Orchestrator (`python -m draftedge_etl.build_all`).

Reads external `STL_DATA_DIR`, builds split-JSON lean aggregate bundles strictly `< 4.0 MB` (`NFR-02`):
  - `web/public/data/teams_index.json` (~145 KB global metadata + 44 team summary cards + 220 pro starters)
  - `web/public/data/teams/<team_id>.json` (lazy-loaded per-team aggregate dossiers + exact `affinity_live`)
  - `web/public/data/draft_model.json` (bit-for-bit backtest=live parity tables & non-negative symmetric weights)
  - `web/public/data/showcase_series.json` (4 pro Bo5 series excerpts with full 20-turn sequences)
  - `web/public/data/validation_report.json` (hygiene + 2025-H2 val + 2026 holdout + parity vectors)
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
from .ontology import ROLES
from .roles_and_dna import (
    build_team_dossiers_and_dna,
    extract_per_game_macro_facts,
    infer_roles_across_corpus,
)


SHOWCASE_SERIES_IDS = (
    "3000378",  # LCS Split 3 2026 Playoffs: LYON vs Cloud9 Kia (1-3 Bo5 — Red-Side FP1 First Selection!)
    "3000372",  # LCS Split 3 2026 Playoffs: Cloud9 Kia vs LYON (3-1 Bo5 win!)
    "2953533",  # LCS Split 2 2026: Cloud9 Kia vs FlyQuest (3-2 full 5-game Silver Scrapes Fearless!)
    "3000374",  # LCS Split 3 2026 Playoffs: Cloud9 Kia vs Team Liquid Alienware (1-3 Bo5)
)


def _extract_showcase_series_excerpts(games: list[dict[str, Any]]) -> list[dict[str, Any]]:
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
    teams_dir = public_data_dir / "teams"
    teams_dir.mkdir(parents=True, exist_ok=True)

    legacy_dossiers = public_data_dir / "dossiers.json"
    if legacy_dossiers.is_file():
        legacy_dossiers.unlink()

    print("[1/4] Streaming 745 GRID LoL series feeds & extracting V3 synchronized telemetry...")
    corpus = ingest_grid_corpus(data_dir=data_dir, max_workers=max_workers)
    print(
        f"      Valid finished games: {corpus.hygiene['valid_finished_games']} "
        f"(20-action clean: {corpus.hygiene['clean_20_action_draft_games']}, "
        f"median GD@14 clock delta: ±{corpus.hygiene['median_gd14_clock_delta_sec']}s, "
        f"2026 Red-Side FP rate: {corpus.hygiene['red_side_first_pick_rate_2026']*100:.1f}%)"
    )

    print("[2/4] Running causal Role-Quest role inference + 2D jungle pathing, warding & macro extraction...")
    role_summary = infer_roles_across_corpus(corpus)
    extract_per_game_macro_facts(corpus)

    print("[3/4] Computing Tier-1 scoped dossiers, H2H history, duo synergy networks & receipts...")
    dossiers_bundle = build_team_dossiers_and_dna(corpus)
    team_tiers = {tid: td.get("tier", "tier1") for tid, td in dossiers_bundle["teams"].items()}

    print("[4/4] Running V3 exact-parity backtest (2025-H2 + 2026 holdout) & non-negative symmetric model...")
    all_champs = sorted(corpus.characters.keys())
    model_bundle = run_models_and_walkforward_backtest(
        corpus.games,
        all_champs,
        team_tiers=team_tiers,
        tier1_meta_override={
            "pick": dossiers_bundle["patch_pick_rate_tier1"],
            "ban": dossiers_bundle["patch_ban_rate_tier1"],
            "pres": dossiers_bundle["patch_presence"],
        },
    )

    # Inject exact pre-decayed `affinity_live` & `hot_live` onto every active starter & sub!
    pl_aff_all = model_bundle["player_live_affinity"]
    pl_hot_all = model_bundle["player_live_hot"]

    team_index_cards: list[dict[str, Any]] = []
    players_directory: list[dict[str, Any]] = []
    written_sizes: dict[str, int] = {}

    for tid, td in dossiers_bundle["teams"].items():
        elo_val = model_bundle["team_elos"].get(tid, 1380.0 if td.get("tier") == "tier2" else 1500.0)
        td["elo"] = elo_val

        for rl in ROLES:
            pl = td["active_lineup"].get(rl)
            if pl:
                pid = pl["player_id"]
                pl["affinity_live"] = pl_aff_all.get(pid, {})
                pl["hot_live"] = pl_hot_all.get(pid, {})
        for sub in td.get("substitutes", []):
            pid = sub["player_id"]
            sub["affinity_live"] = pl_aff_all.get(pid, {})
            sub["hot_live"] = pl_hot_all.get(pid, {})

        arch_list = td["coach_dna"].get("preferred_archetypes") or []
        top_arch = arch_list[0]["archetype"] if arch_list else "skirmish"
        team_index_cards.append(
            {
                "team_id": tid,
                "team_name": td["team_name"],
                "tier": td.get("tier", "tier1"),
                "region": td["explorer"]["region"],
                "events": td["events"],
                "last_seen": td["last_seen"],
                "elo": elo_val,
                "has_2026": td["has_2026"],
                "games_2026": td["games_2026"],
                "active_era_label": td["active_era_label"],
                "active_games": td["macro"]["games"],
                "active_wins": td["macro"]["wins"],
                "active_wr": td["base_win_rate"],
                "all_games": td["macro"]["all_time_games"],
                "all_wins": td["macro"]["all_time_wins"],
                "all_wr": td["all_time_win_rate"],
                "avg_gd14": td["macro"]["avg_gd14"],
                "head_coach": td["coach_dna"]["active_regime"]["head_coach"],
                "coach_verified": td["coach_dna"]["active_regime"]["verified"],
                "top_archetype": top_arch,
                "starters": {
                    rl: td["active_lineup"][rl]["player_name"]
                    for rl in ROLES
                    if rl in td["active_lineup"]
                },
            }
        )

        for rl in ROLES:
            pl = td["active_lineup"].get(rl)
            if not pl:
                continue
            players_directory.append(
                {
                    "player_id": pl["player_id"],
                    "player_name": pl["player_name"],
                    "role": rl,
                    "team_id": tid,
                    "team_name": td["team_name"],
                    "tier": td.get("tier", "tier1"),
                    "region": td["explorer"]["region"],
                    "era_label": td["active_era_label"],
                    "games": pl["games"],
                    "wins": pl["wins"],
                    "win_rate": pl["win_rate"],
                    "avg_gd14": pl.get("avg_gd14"),
                    "avg_xpd14": pl.get("avg_xpd14"),
                    "avg_gpm": pl.get("avg_gpm"),
                    "avg_gold_pct": pl.get("avg_gold_pct"),
                    "avg_cs_per_min": pl.get("avg_cs_per_min"),
                    "avg_control_wards": pl.get("avg_control_wards"),
                    "avg_wards_cleared_per_min": pl.get("avg_wards_cleared_per_min"),
                    "avg_solo_kills": pl.get("avg_solo_kills"),
                    "avg_kp": pl.get("avg_kp"),
                    "avg_kda": pl.get("avg_kda"),
                    "avg_vision_per_min": pl.get("avg_vision_per_min"),
                    "avg_forward_pct": pl.get("avg_forward_pct"),
                    "comfort_count_ge3": pl["comfort_count_ge3"],
                    "played_distinct": pl["played_distinct"],
                    "top_champs": [p["champion"] for p in pl["pool"][:4]],
                }
            )

        t_path = teams_dir / f"{tid}.json"
        t_text = json.dumps(td, ensure_ascii=False, separators=(",", ":"))
        t_path.write_text(t_text, encoding="utf-8")
        written_sizes[f"teams/{tid}.json"] = t_path.stat().st_size

    team_index_cards.sort(
        key=lambda x: (x["tier"] == "tier1", x["has_2026"], x["elo"], x["active_games"]),
        reverse=True,
    )
    players_directory.sort(
        key=lambda x: (x["tier"] == "tier1", x["era_label"] == "2026", x["games"], x["win_rate"]),
        reverse=True,
    )

    showcase_excerpts = _extract_showcase_series_excerpts(corpus.games)
    elapsed = round(time.perf_counter() - t0, 2)

    teams_index_payload = {
        "ref_date": dossiers_bundle["ref_date"],
        "active_patch_window": dossiers_bundle["active_patch_window"],
        "patch_window_games": dossiers_bundle["patch_window_games"],
        "all_patches": dossiers_bundle["all_patches"],
        "global_role_probs": dossiers_bundle["global_role_probs"],
        "global_flex_champions": dossiers_bundle["global_flex_champions"],
        "patch_presence": dossiers_bundle["patch_presence"],
        "league_baselines": dossiers_bundle["league_baselines"],
        "league_baselines_by_era": dossiers_bundle["league_baselines_by_era"],
        "role_baselines": dossiers_bundle["role_baselines"],
        "empirical_2026_first_selection": dossiers_bundle["empirical_2026_first_selection"],
        "teams": team_index_cards,
        "players_directory": players_directory,
    }

    root_files = {
        "teams_index.json": teams_index_payload,
        "draft_model.json": {
            "model_version": model_bundle["model_version"],
            "policy_weights": model_bundle["policy_weights"],
            "logistic_weights": model_bundle["logistic_weights"],
            "champions": model_bundle["champions"],
            "team_habits": model_bundle["team_habits"],
            "synergy_lifts": model_bundle["synergy_lifts"],
            "counter_lifts": model_bundle["counter_lifts"],
            "setup_lifts": model_bundle["setup_lifts"],
            "synergy_pairs": model_bundle["synergy_pairs"],
            "counter_responses": model_bundle["counter_responses"],
            "lane_counters": model_bundle["lane_counters"],
            "setup_ban_tells": model_bundle["setup_ban_tells"],
            "empirical_setup_ban_tells": model_bundle["empirical_setup_ban_tells"],
        },
        "showcase_series.json": {"series": showcase_excerpts},
        "validation_report.json": {
            "build_seconds": elapsed,
            "hygiene": corpus.hygiene,
            "role_inference": {
                "players_inferred": role_summary["players_with_inferred_roles"],
            },
            "backtest_2025_h2": model_bundle["backtest_2025_h2"],
            "backtest_2026": model_bundle["backtest_2026"],
            "parity_vectors": model_bundle["parity_vectors"],
        },
    }

    for fname, payload in root_files.items():
        fpath = public_data_dir / fname
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        fpath.write_text(text, encoding="utf-8")
        written_sizes[fname] = fpath.stat().st_size

    tot_mb = sum(written_sizes.values()) / (1024.0 * 1024.0)
    idx_kb = written_sizes["teams_index.json"] / 1024.0
    mdl_kb = written_sizes["draft_model.json"] / 1024.0
    bt_full = model_bundle["backtest_2026"]["next_action_prediction"].get("draftedge_full", {})
    bt_meta = model_bundle["backtest_2026"]["next_action_prediction"].get("patch_meta_only", {})
    bt_25 = model_bundle["backtest_2025_h2"]["next_action_prediction"].get("draftedge_full", {})
    out_ev = model_bundle["backtest_2026"]["outcome_draft_edge_model"]
    print(
        f"\n=== ETL V3 COMPLETE in {elapsed}s | Total: {tot_mb:.2f} MB "
        f"(index={idx_kb:.1f} KB, model={mdl_kb:.1f} KB, {len(team_index_cards)} split team JSONs) ==="
    )
    print(
        f"2025-H2 Validation Top-5: {bt_25.get('top5', 0)*100:.2f}% | "
        f"2026 Holdout Top-5: DraftEdge Full = {bt_full.get('top5', 0)*100:.2f}% "
        f"(Top-1={bt_full.get('top1', 0)*100:.2f}%, Top-3={bt_full.get('top3', 0)*100:.2f}%, "
        f"95% CI {bt_full.get('top5_ci95')}) vs Patch-Meta Baseline = {bt_meta.get('top5', 0)*100:.2f}%"
    )
    print(
        f"Non-Negative Symmetric Draft Win-Impact (2026 Holdout n={out_ev.get('holdout_games_2026')}): "
        f"LogLoss={out_ev.get('draftedge_full_logloss')}, "
        f"NonNeg={out_ev.get('non_negative_monotonic')}, "
        f"MaxSymErr={out_ev.get('max_symmetry_error')}, "
        f"Weights={model_bundle['logistic_weights']}"
    )
    return {
        "elapsed_sec": elapsed,
        "sizes_bytes": written_sizes,
        "hygiene": corpus.hygiene,
        "backtest_2025_h2": model_bundle["backtest_2025_h2"],
        "backtest_2026": model_bundle["backtest_2026"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build DraftEdge V3 aggregate bundles from official GRID dataset.")
    parser.add_argument("--data-dir", default=None, help="Path to stl-hackathon-2026-grid-starter")
    parser.add_argument("--out-dir", default=None, help="Output directory for aggregate JSON bundles")
    parser.add_argument("--workers", type=int, default=None, help="Max worker processes")
    args = parser.parse_args()
    build_all_bundles(data_dir=args.data_dir, out_dir=args.out_dir, max_workers=args.workers)


if __name__ == "__main__":
    main()
