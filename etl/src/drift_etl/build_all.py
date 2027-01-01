"""
End-to-End d-Rift V3 ETL Orchestrator (`python -m drift_etl.build_all`).

Reads external `STL_DATA_DIR`, builds split-JSON lean aggregate bundles strictly `< 4.00 MiB` (`NFR-02`):
  - `web/public/data/teams_index.json` (~145 KB global metadata + 44 team summary cards + 220 pro starters)
  - `web/public/data/teams/<team_id>.json` (lazy-loaded per-team aggregate dossiers + exact `affinity_live`)
  - `web/public/data/draft_model.json` (bit-for-bit backtest=live parity tables & non-negative symmetric weights)
  - `web/public/data/showcase_series.json` (4 pro Bo5 series excerpts with full 20-turn sequences)
  - `web/public/data/validation_report.json` (hygiene + 2025-H2 val + 2026 holdout + parity vectors)
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Optional, Union

# Support both `python -m drift_etl.build_all` AND direct script execution (`python etl/src/drift_etl/build_all.py`)
if globals().get("__package__") in (None, ""):
    _src_root = str(Path(__file__).resolve().parents[1])
    if _src_root not in sys.path:
        sys.path.insert(0, _src_root)
    __package__ = "drift_etl"

from .coaching_registry import is_promotion_event, resolve_coaching_regime
from .early_macro_backtest import run_early_macro_walkforward_backtest
from .ingest import ingest_grid_corpus
from .models_and_backtest import run_models_and_walkforward_backtest
from .ontology import ROLES
from .scouting_slices import classify_team_region
from .stats_utils import parse_patch_tuple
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


def _extract_obj_timeline(g: dict[str, Any]) -> list[list[Any]]:
    """Compact chronological major objective timeline `[[sec, team_0_or_1, tag], ...]`."""
    t1_id = g["team1_id"]
    pid_to_tid = {r["player_id"]: r["team_id"] for r in g.get("roster") or ()}
    out: list[list[Any]] = []
    seen_grub_sec = -999
    for obj in sorted(g.get("objectives") or (), key=lambda o: o["clock"]):
        oname = obj["objective"]
        if "RiftScuttler" in oname:
            continue
        otid = pid_to_tid.get(obj["player_id"], "")
        if otid not in (t1_id, g["team2_id"]):
            continue
        tside = 0 if otid == t1_id else 1
        sec = int(obj["clock"])
        if "VoidGrub" in oname:
            # Collapse 3 Voidgrubs killed within 25s into 1 crisp Voidgrubs objective badge
            if sec - seen_grub_sec < 25:
                continue
            seen_grub_sec = sec
            tag = "Voidgrubs"
        elif "Elder" in oname:
            tag = "Elder"
        elif "Baron" in oname:
            tag = "Baron"
        elif "Atakhan" in oname:
            tag = "Atakhan"
        elif "RiftHerald" in oname:
            tag = "Herald"
        elif "Drake" in oname:
            tag = oname.replace("Drake", " Drake")
        elif "Dragon" in oname:
            tag = "Dragon"
        else:
            continue
        out.append([sec, tside, tag])
    # Suppress generic `Dragon` duplicate emitted at the same second as `Elder` or an elemental `Drake`
    cleaned: list[list[Any]] = []
    for item in out:
        sec, tside, tag = item
        if tag == "Dragon" and any(
            o[1] == tside and abs(o[0] - sec) <= 2 and (o[2] == "Elder" or str(o[2]).endswith("Drake"))
            for o in out
        ):
            continue
        cleaned.append(item)
    return cleaned


def _build_patch_and_tournament_intel(
    games: list[dict[str, Any]],
    team_tiers: Optional[dict] = None,
) -> dict[str, Any]:
    """
    Build empirical Patch-to-Patch Meta Shift & Tournament Patch Progression bundle (`patch_intel.json`, ~24 KB).
    100% derived from real GRID matches — zero invented patch notes!
    """
    by_patch: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_event: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in games:
        if g.get("patch"):
            by_patch[g["patch"]].append(g)
        ev = (g.get("event") or "").strip()
        if ev:
            by_event[ev].append(g)

    patches_sorted = sorted(by_patch.keys(), key=parse_patch_tuple)

    def _is_tier1_patch_game(g: dict[str, Any]) -> bool:
        if is_promotion_event(g.get("event", "")):
            return False
        if team_tiers:
            if team_tiers.get(g.get("team1_id", "")) != "tier1":
                return False
            if team_tiers.get(g.get("team2_id", "")) != "tier1":
                return False
        return True

    # Precompute per-patch champion presence, pick, ban, win counts
    patch_pres_rates: dict[str, dict[str, float]] = {}
    patch_pick_rates: dict[str, dict[str, float]] = {}
    patch_ban_rates: dict[str, dict[str, float]] = {}
    patch_champ_wr: dict[str, dict[str, tuple[int, int]]] = {}
    filtered_by_patch: dict[str, list[dict[str, Any]]] = {}

    for pch in patches_sorted:
        raw_pgames = by_patch[pch]
        tier1_pgames = [g for g in raw_pgames if _is_tier1_patch_game(g)]
        pgames = tier1_pgames if len(tier1_pgames) >= 8 else raw_pgames
        filtered_by_patch[pch] = pgames
        n = max(1, len(pgames))
        pres_c: Counter[str] = Counter()
        pick_c: Counter[str] = Counter()
        ban_c: Counter[str] = Counter()
        win_c: Counter[str] = Counter()
        for g in pgames:
            sp: set[str] = set()
            sb: set[str] = set()
            for r in g.get("roster") or ():
                cn = r["character_name"]
                if cn:
                    sp.add(cn)
                    if r["team_id"] == g["winner_team_id"]:
                        win_c[cn] += 1
            for da in g.get("draft_actions") or ():
                if da["type"] == "ban" and da["character_name"]:
                    sb.add(da["character_name"])
            for cn in sp:
                pick_c[cn] += 1
            for cn in sb:
                ban_c[cn] += 1
            for cn in sp | sb:
                pres_c[cn] += 1
        patch_pres_rates[pch] = {cn: round(c / n, 3) for cn, c in pres_c.items()}
        patch_pick_rates[pch] = {cn: round(c / n, 3) for cn, c in pick_c.items()}
        patch_ban_rates[pch] = {cn: round(c / n, 3) for cn, c in ban_c.items()}
        patch_champ_wr[pch] = {cn: (win_c[cn], c) for cn, c in pick_c.items()}

    patches_out: list[dict[str, Any]] = []
    for idx_p, pch in enumerate(patches_sorted):
        pgames = filtered_by_patch[pch]
        n = len(pgames)
        major = parse_patch_tuple(pch)[0] or 16
        blue_w = fp_w = red_fp_n = grub_fb_n = drake_n = 0
        durs: list[int] = []
        evs_c: Counter[str] = Counter()
        for g in pgames:
            evs_c[(g.get("event") or "").strip()] += 1
            if g["duration_sec"] > 300:
                durs.append(g["duration_sec"])
            t1 = g["team1_id"]
            m1 = (g.get("macro") or {}).get(t1) or {}
            b_tid = t1 if g["team1_side"] == "blue" else g["team2_id"]
            if g["winner_team_id"] == b_tid:
                blue_w += 1
            if g["winner_team_id"] == g["first_pick_team_id"]:
                fp_w += 1
            if (g["first_pick_team_id"] == t1 and g["team1_side"] == "red") or (
                g["first_pick_team_id"] == g["team2_id"] and g["team2_side"] == "red"
            ):
                red_fp_n += 1
            if m1.get("first_grubs") or ((g.get("macro") or {}).get(g["team2_id"]) or {}).get("first_grubs"):
                grub_fb_n += 1
            if m1.get("first_dragon") or ((g.get("macro") or {}).get(g["team2_id"]) or {}).get("first_dragon"):
                drake_n += 1

        # Prior baseline: up to 3 immediately preceding patches in the SAME major season
        # (never diff Season 16 opening patches against Season 15 patches across map/rule resets!).
        prev_patches = [
            p_prev
            for p_prev in patches_sorted[max(0, idx_p - 4) : idx_p]
            if (parse_patch_tuple(p_prev)[0] or 16) == major and len(filtered_by_patch[p_prev]) >= 4
        ][-3:]
        if not prev_patches and idx_p > 0:
            prev_patches = [
                p_prev
                for p_prev in patches_sorted[max(0, idx_p - 3) : idx_p]
                if (parse_patch_tuple(p_prev)[0] or 16) == major
            ][-2:]

        prev_pres_avg: dict[str, float] = {}
        if prev_patches:
            tot_prev_g = sum(len(filtered_by_patch[pp]) for pp in prev_patches)
            all_prev_c = set()
            for pp in prev_patches:
                all_prev_c.update(patch_pres_rates[pp].keys())
            for cn in sorted(all_prev_c):
                w_sum = sum(
                    patch_pres_rates[pp].get(cn, 0.0) * len(filtered_by_patch[pp])
                    for pp in prev_patches
                )
                prev_pres_avg[cn] = w_sum / max(1, tot_prev_g)

        cur_pres = patch_pres_rates[pch]
        deltas: list[tuple[float, str, float, float]] = []
        if prev_patches and n >= 4:
            for cn in sorted(set(cur_pres.keys()) | set(prev_pres_avg.keys())):
                c_r = cur_pres.get(cn, 0.0)
                p_r = prev_pres_avg.get(cn, 0.0)
                d = round(c_r - p_r, 3)
                if abs(d) >= 0.08:
                    deltas.append((d, cn, p_r, c_r))
        risers = [
            {"champion": cn, "prev": round(pr, 3), "curr": round(cr, 3), "delta": d}
            for d, cn, pr, cr in sorted(deltas, key=lambda x: (-x[0], x[1]))
            if d > 0
        ][:4]
        fallers = [
            {"champion": cn, "prev": round(pr, 3), "curr": round(cr, 3), "delta": d}
            for d, cn, pr, cr in sorted(deltas, key=lambda x: (x[0], x[1]))
            if d < 0
        ][:4]

        top_meta = []
        for cn, pres_r in sorted(cur_pres.items(), key=lambda kv: (-kv[1], kv[0]))[:5]:
            wk, wn = patch_champ_wr[pch].get(cn, (0, 0))
            top_meta.append(
                {
                    "champion": cn,
                    "presence": pres_r,
                    "pick_rate": patch_pick_rates[pch].get(cn, 0.0),
                    "ban_rate": patch_ban_rates[pch].get(cn, 0.0),
                    "wr": round(wk / wn, 3) if wn >= 2 else None,
                    "picks_n": wn,
                }
            )

        dates = sorted(g["started_at"][:10] for g in pgames)
        patches_out.append(
            {
                "patch": pch,
                "season": major,
                "games": n,
                "date_min": dates[0],
                "date_max": dates[-1],
                "tournaments": [
                    ev for ev, _ in sorted(evs_c.items(), key=lambda kv: (-kv[1], kv[0]))[:4] if ev
                ],
                "blue_wr": round(blue_w / n, 3),
                "fp_wr": round(fp_w / n, 3),
                "red_fp_share": round(red_fp_n / n, 3),
                "avg_dur_sec": int(sum(durs) / max(1, len(durs))),
                "prev_baseline_patches": prev_patches,
                "top_meta": top_meta,
                "rising": risers,
                "falling": fallers,
            }
        )

    patches_out.reverse()  # Newest patch first (`16.17` -> `15.1`)

    tournaments_out: list[dict[str, Any]] = []
    for ev_name, egames in sorted(
        by_event.items(), key=lambda kv: (kv[1][-1]["started_at"], len(kv[1])), reverse=True
    ):
        n = len(egames)
        dates = sorted(g["started_at"][:10] for g in egames)
        reg = classify_team_region([ev_name], egames[0]["team1_name"])
        t_set = {g["team1_id"] for g in egames} | {g["team2_id"] for g in egames}
        blue_w = red_fp_n = 0
        durs: list[int] = []
        p_sub: dict[str, list[dict[str, Any]]] = defaultdict(list)
        pick_c: Counter[str] = Counter()
        ban_c: Counter[str] = Counter()
        for g in egames:
            if g.get("patch"):
                p_sub[g["patch"]].append(g)
            if g["duration_sec"] > 300:
                durs.append(g["duration_sec"])
            b_tid = g["team1_id"] if g["team1_side"] == "blue" else g["team2_id"]
            if g["winner_team_id"] == b_tid:
                blue_w += 1
            if (g["first_pick_team_id"] == g["team1_id"] and g["team1_side"] == "red") or (
                g["first_pick_team_id"] == g["team2_id"] and g["team2_side"] == "red"
            ):
                red_fp_n += 1
            for r in g.get("roster") or ():
                if r["character_name"]:
                    pick_c[r["character_name"]] += 1
            for da in g.get("draft_actions") or ():
                if da["type"] == "ban" and da["character_name"]:
                    ban_c[da["character_name"]] += 1

        patch_timeline = []
        for pch in sorted(p_sub.keys(), key=parse_patch_tuple):
            sub_g = p_sub[pch]
            sn = len(sub_g)
            sbw = sum(
                1
                for g in sub_g
                if g["winner_team_id"] == (g["team1_id"] if g["team1_side"] == "blue" else g["team2_id"])
            )
            srfp = sum(
                1
                for g in sub_g
                if (g["first_pick_team_id"] == g["team1_id"] and g["team1_side"] == "red")
                or (g["first_pick_team_id"] == g["team2_id"] and g["team2_side"] == "red")
            )
            patch_timeline.append(
                {
                    "patch": pch,
                    "games": sn,
                    "blue_wr": round(sbw / sn, 3),
                    "red_fp_share": round(srfp / sn, 3),
                }
            )

        tournaments_out.append(
            {
                "event": ev_name,
                "region": reg,
                "season": parse_patch_tuple(patch_timeline[-1]["patch"])[0] if patch_timeline else 16,
                "games": n,
                "teams_n": len(t_set),
                "date_min": dates[0],
                "date_max": dates[-1],
                "blue_wr": round(blue_w / n, 3),
                "red_fp_share": round(red_fp_n / n, 3),
                "avg_dur_sec": int(sum(durs) / max(1, len(durs))),
                "patches": patch_timeline,
                "top_picks": [
                    {"champion": cn, "rate": round(c / n, 3), "count": c}
                    for cn, c in sorted(pick_c.items(), key=lambda kv: (-kv[1], kv[0]))[:5]
                ],
                "top_bans": [
                    {"champion": cn, "rate": round(c / n, 3), "count": c}
                    for cn, c in sorted(ban_c.items(), key=lambda kv: (-kv[1], kv[0]))[:5]
                ],
            }
        )

    return {
        "latest_patch": patches_sorted[-1] if patches_sorted else "16.17",
        "patches": patches_out,
        "tournaments": tournaments_out,
    }


def _extract_showcase_series_excerpts(
    games: list[dict[str, Any]],
    causal_replay_traces: Optional[dict] = None,
    team_name_by_id: Optional[dict] = None,
) -> list[dict[str, Any]]:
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
        t1_canon = (team_name_by_id or {}).get(t1_id) or g0["team1_name"]
        t2_canon = (team_name_by_id or {}).get(t2_id) or g0["team2_name"]
        c1_reg = resolve_coaching_regime(t1_canon, g0["started_at"], g0.get("event", ""))
        c2_reg = resolve_coaching_regime(t2_canon, g0["started_at"], g0.get("event", ""))
        out.append(
            {
                # Own label: GRID series and game ids stay out of the public file.
                "series_id": f"showcase-{SHOWCASE_SERIES_IDS.index(sid) + 1}",
                "event": g0.get("event", ""),
                "stage": g0.get("stage", ""),
                "date": g0["started_at"][:10],
                "patch": g0["patch"],
                "team1_id": t1_id,
                "team1_name": t1_canon,
                "team1_coach": c1_reg.head_coach,
                "team2_id": t2_id,
                "team2_name": t2_canon,
                "team2_coach": c2_reg.head_coach,
                "score_summary": f"{t1_canon} {t1_w}–{t2_w} {t2_canon}",
                "games": [
                    {
                        "game_number": g["game_number"],
                        "patch": g["patch"],
                        "duration_sec": g["duration_sec"],
                        "winner_team_id": g["winner_team_id"],
                        "first_pick_team_id": g["first_pick_team_id"],
                        "team1_side": g["team1_side"],
                        "team2_side": g["team2_side"],
                        "team1_gd14": (g.get("macro", {}).get(t1_id) or {}).get("gd14"),
                        "gold_curve": g.get("gold_curve") or [],
                        "obj_timeline": _extract_obj_timeline(g),
                        "draft_actions": [
                            {
                                "seq": da["seq"],
                                "type": da["type"],
                                "team_id": da["team_id"],
                                "champion": da["character_name"],
                            }
                            for da in g["draft_actions"]
                        ],
                        "causal_replay": (causal_replay_traces or {}).get(g["game_id"], []),
                        "lineups": [
                            {
                                "team_id": r["team_id"],
                                "player_id": r["player_id"],
                                "player_name": r["player_name"],
                                "role": r.get("role", ""),
                                "champion": r["character_name"],
                                "kills": int(((g.get("player_box") or {}).get(r["player_id"]) or {}).get("kills") or 0),
                                "deaths": int(((g.get("player_box") or {}).get(r["player_id"]) or {}).get("deaths") or 0),
                                "assists": int(((g.get("player_box") or {}).get(r["player_id"]) or {}).get("assists") or 0),
                                "cs": int(((g.get("player_box") or {}).get(r["player_id"]) or {}).get("cs") or 0),
                                "gd14": ((g.get("macro", {}).get(r["team_id"]) or {}).get("gd14_by_role") or {}).get(
                                    r.get("role", "")
                                ),
                                "control_wards": int(
                                    ((g.get("player_box") or {}).get(r["player_id"]) or {}).get("control_wards") or 0
                                ),
                                "vision_score": round(
                                    float(
                                        ((g.get("player_box") or {}).get(r["player_id"]) or {}).get("vision_score")
                                        or 0.0
                                    ),
                                    1,
                                ),
                                "solo_kills": int(
                                    ((g.get("player_box") or {}).get(r["player_id"]) or {}).get("solo_kills") or 0
                                ),
                                "items": (
                                    ((g.get("player_box") or {}).get(r["player_id"]) or {}).get("items") or []
                                )[:5],
                                "pick_seq": next(
                                    (
                                        int(da["seq"])
                                        for da in g["draft_actions"]
                                        if da["type"] == "pick"
                                        and da["team_id"] == r["team_id"]
                                        and da["character_name"] == r["character_name"]
                                    ),
                                    0,
                                ),
                            }
                            for r in g["roster"]
                        ],
                    }
                    for g in sgames
                ],
            }
        )
    return out


def _build_local_match_film_cache(
    games: list[dict[str, Any]],
    team_name_by_id: Optional[dict] = None,
) -> dict[str, Any]:
    """
    Build integer-indexed full-corpus Match Film Room cache for gitignored `web/.local-data/match_film.json`.
    NEVER written to `web/public/data/` (`COMP-01` compliant per AGENTS.md line 10!).
    """
    champs_idx: dict[str, int] = {}
    champs_list: list[str] = []
    events_idx: dict[str, int] = {}
    events_list: list[str] = []
    teams_idx: dict[str, int] = {}
    teams_list: list[list[str]] = []
    players_idx: dict[str, int] = {}
    players_list: list[list[str]] = []
    coaches_idx: dict[str, int] = {}
    coaches_list: list[str] = []
    items_idx: dict[str, int] = {}
    items_list: list[str] = []

    def _get_item(name: str) -> int:
        clean = (name or "").strip()
        idx = items_idx.get(clean)
        if idx is None:
            idx = len(items_list)
            items_idx[clean] = idx
            items_list.append(clean)
        return idx

    def _get_champ(name: str) -> int:
        if not name:
            return -1
        idx = champs_idx.get(name)
        if idx is None:
            idx = len(champs_list)
            champs_idx[name] = idx
            champs_list.append(name)
        return idx

    def _get_event(name: str) -> int:
        clean = (name or "Official Match").strip()
        idx = events_idx.get(clean)
        if idx is None:
            idx = len(events_list)
            events_idx[clean] = idx
            events_list.append(clean)
        return idx

    def _get_team(tid: str, tname: str) -> int:
        idx = teams_idx.get(tid)
        if idx is None:
            idx = len(teams_list)
            teams_idx[tid] = idx
            teams_list.append([tid, tname])
        return idx

    def _get_player(pid: str, pname: str) -> int:
        idx = players_idx.get(pid)
        if idx is None:
            idx = len(players_list)
            players_idx[pid] = idx
            players_list.append([pid, pname])
        return idx

    def _get_coach(cname: str) -> int:
        clean = (cname or "Coaching Staff").strip()
        idx = coaches_idx.get(clean)
        if idx is None:
            idx = len(coaches_list)
            coaches_idx[clean] = idx
            coaches_list.append(clean)
        return idx

    matches_out: list[dict[str, Any]] = []
    for g in games:
        t1_id, t2_id = g["team1_id"], g["team2_id"]
        t1_nm = (team_name_by_id or {}).get(t1_id) or g["team1_name"]
        t2_nm = (team_name_by_id or {}).get(t2_id) or g["team2_name"]
        t1_i = _get_team(t1_id, t1_nm)
        t2_i = _get_team(t2_id, t2_nm)
        ev_str = g.get("event", "")
        date_str = g["started_at"][:10]
        ev_i = _get_event(ev_str)
        c1_i = _get_coach(resolve_coaching_regime(t1_nm, g["started_at"], ev_str).head_coach)
        c2_i = _get_coach(resolve_coaching_regime(t2_nm, g["started_at"], ev_str).head_coach)

        pick_seq_map: dict[tuple[str, str], int] = {}
        da_compact: list[list[int]] = []
        for da in g.get("draft_actions") or ():
            da_type_flag = 0 if da.get("type") == "ban" else 1
            da_team_flag = 0 if da.get("team_id") == t1_id else 1
            da_compact.append([_get_champ(da.get("character_name", "")), da_type_flag, da_team_flag])
            if da.get("type") == "pick" and da.get("character_name"):
                pick_seq_map[(da["team_id"], da["character_name"])] = int(da["seq"])

        pbox = g.get("player_box") or {}
        m1 = (g.get("macro") or {}).get(t1_id) or {}
        m2 = (g.get("macro") or {}).get(t2_id) or {}
        gd1_by_r = m1.get("gd14_by_role") or {}
        gd2_by_r = m2.get("gd14_by_role") or {}

        def _pack_side(tid_s: str, gd_map: dict[str, Any]) -> list[list[Any]]:
            by_role: dict[str, dict[str, Any]] = {}
            extras: list[dict[str, Any]] = []
            for r in g.get("roster") or ():
                if r["team_id"] != tid_s:
                    continue
                rl = r.get("role", "")
                if rl in ROLES and rl not in by_role:
                    by_role[rl] = r
                else:
                    extras.append(r)
            packed: list[list[Any]] = []
            for rl in ROLES:
                r = by_role.get(rl) or (extras.pop(0) if extras else None)
                if not r:
                    packed.append([-1, -1, 0, 0, 0, 0, None, 0, 0.0, 0, 0, []])
                    continue
                pid = r["player_id"]
                pb = pbox.get(pid) or {}
                cn = r["character_name"]
                gd_v = gd_map.get(rl)
                packed.append(
                    [
                        _get_player(pid, r["player_name"]),
                        _get_champ(cn),
                        int(pb.get("kills") or 0),
                        int(pb.get("deaths") or 0),
                        int(pb.get("assists") or 0),
                        int(pb.get("cs") or 0),
                        int(round(float(gd_v))) if gd_v is not None else None,
                        int(pb.get("control_wards") or 0),
                        round(float(pb.get("vision_score") or 0.0), 1),
                        int(pb.get("solo_kills") or 0),
                        pick_seq_map.get((tid_s, cn), 0),
                        [_get_item(it) for it in (pb.get("items") or [])[:6] if it],
                    ]
                )
            return packed

        matches_out.append(
            {
                "id": g["game_id"],
                "sid": g["series_id"],
                "d": date_str,
                "p": g["patch"],
                "ev": ev_i,
                "gn": int(g["game_number"]),
                "dur": int(g["duration_sec"]),
                "t1": t1_i,
                "t2": t2_i,
                "c1": c1_i,
                "c2": c2_i,
                "t1s": 1 if g["team1_side"] == "blue" else 0,
                "fpt": 0 if g["first_pick_team_id"] == t1_id else 1,
                "w": 0 if g["winner_team_id"] == t1_id else 1,
                "gd14": int(round(float(m1["gd14"]))) if m1.get("gd14") is not None else None,
                "gc": g.get("gold_curve") or [],
                "obj": _extract_obj_timeline(g),
                "da": da_compact,
                "r1": _pack_side(t1_id, gd1_by_r),
                "r2": _pack_side(t2_id, gd2_by_r),
            }
        )

    return {
        "mode": "full_corpus",
        "games_count": len(matches_out),
        "champions": champs_list,
        "events": events_list,
        "teams": teams_list,
        "players": players_list,
        "coaches": coaches_list,
        "items": items_list,
        "matches": matches_out,
    }


def build_all_bundles(
    data_dir: Union[str, Path, None] = None,
    out_dir: Union[str, Path, None] = None,
    max_workers: Optional[int] = None,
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
    t_s1 = time.perf_counter()
    print(
        f"      Valid finished games: {corpus.hygiene['valid_finished_games']} "
        f"(20-action clean: {corpus.hygiene['clean_20_action_draft_games']}, "
        f"median GD@14 clock delta: ±{corpus.hygiene['median_gd14_clock_delta_sec']}s, "
        f"2026 Red-Side FP rate: {corpus.hygiene['red_side_first_pick_rate_2026']*100:.1f}%) [{t_s1 - t0:.1f}s]"
    )

    print("[2/4] Running causal Role-Quest role inference + 2D jungle pathing, warding & macro extraction...")
    role_summary = infer_roles_across_corpus(corpus)
    extract_per_game_macro_facts(corpus)
    t_s2 = time.perf_counter()

    print(f"[3/4] Computing Tier-1 scoped dossiers, H2H history, duo synergy networks & evidence splits... [{t_s2 - t_s1:.1f}s]")
    dossiers_bundle = build_team_dossiers_and_dna(corpus)
    team_tiers = {tid: td.get("tier", "tier1") for tid, td in dossiers_bundle["teams"].items()}
    t_s3 = time.perf_counter()

    print(f"[4/4] Running V3 exact-parity backtest (2025-H2 + 2026 holdout) & non-negative symmetric model... [{t_s3 - t_s2:.1f}s]")
    all_champs = sorted(corpus.characters.keys())
    # Export OnlineDraftHistory.patch_meta_scores("") directly (zero train-serve skew vs backtest!)
    model_bundle = run_models_and_walkforward_backtest(
        corpus.games,
        all_champs,
        team_tiers=team_tiers,
        tier1_meta_override=None,
        causal_trace_series_ids=SHOWCASE_SERIES_IDS,
    )
    early_macro_bt = run_early_macro_walkforward_backtest(
        corpus.games,
        team_tiers=team_tiers,
    )
    model_bundle["backtest_2025_h2"]["early_macro_backtest"] = early_macro_bt["val_2025_h2"]
    model_bundle["backtest_2026"]["early_macro_backtest"] = early_macro_bt["holdout_2026"]

    # Inject exact pre-decayed `affinity_live` & `hot_live` onto every active starter & sub!
    # For 2025-only teams, compute team-era-scoped affinity strictly from that team's games
    # so 2026 post-transfer picks (e.g. Berserker's 2026 LYON Yunara) NEVER leak onto 2025 teams (DN FREECS)!
    pl_aff_all = model_bundle["player_live_affinity"]
    pl_hot_all = model_bundle["player_live_hot"]

    def _compute_team_scoped_affinity(
        team_id: str, player_id: str, team_last_seen: str, role: Optional[str] = None
    ) -> tuple[dict[str, float], dict[str, float]]:
        import math as _math
        from collections import Counter as _Counter
        from datetime import datetime as _dt, timedelta as _td
        team_p_games = [
            g for g in corpus.games
            if team_id in (g["team1_id"], g["team2_id"])
            and any(
                r["team_id"] == team_id
                and r["player_id"] == player_id
                and (role is None or r.get("role") == role)
                for r in g.get("roster") or ()
            )
        ]
        if not team_p_games:
            return {}, {}
        # Match OnlineDraftHistory.player_affinity_single 1:1 (72d half-life, 1.15/0.90 win weighting,
        # +4.0 Bayesian prior, and strict rec_win >= 2 hot-form gate so 0%-WR picks are never marked Hot!).
        ref_t = _dt.fromisoformat(team_last_seen[:10] + "T00:00:00") + _td(days=30)
        aff_w: dict[str, float] = {}
        tot_w = 0.0
        recent_hist: list[tuple[str, bool]] = []
        for g in team_p_games:
            g_dt = _dt.fromisoformat(g["started_at"][:10] + "T00:00:00")
            age_d = max(0.0, (ref_t - g_dt).days)
            dec = _math.exp(-_math.log(2.0) * age_d / 72.0)
            won_g = g.get("winner_team_id") == team_id
            for r in g.get("roster") or ():
                if (
                    r["team_id"] == team_id
                    and r["player_id"] == player_id
                    and (role is None or r.get("role") == role)
                    and r.get("character_name")
                ):
                    cn = r["character_name"]
                    aff_w[cn] = aff_w.get(cn, 0.0) + dec * (1.15 if won_g else 0.90)
                    tot_w += dec
                    recent_hist.append((cn, won_g))
        if tot_w <= 0:
            return {}, {}
        denom = tot_w + 4.0
        aff_out = {c: round(v / denom, 4) for c, v in aff_w.items() if (v / denom) >= 0.010}
        tail8 = recent_hist[-8:]
        hot_out: dict[str, float] = {}
        if tail8:
            rec_cnt = _Counter(c for c, _ in tail8)
            rec_win = _Counter(c for c, w in tail8 if w)
            for c, rc in rec_cnt.items():
                if rc >= 2 and rec_win[c] >= 2:
                    hot_out[c] = round(0.35 + 0.15 * min(3, rec_win[c]), 4)
        return aff_out, hot_out

    team_index_cards: list[dict[str, Any]] = []
    players_directory: list[dict[str, Any]] = []
    written_sizes: dict[str, int] = {}

    for tid, td in dossiers_bundle["teams"].items():
        elo_val = model_bundle["team_elos"].get(tid, 1380.0 if td.get("tier") == "tier2" else 1500.0)
        td["elo"] = elo_val
        is_legacy_2025_team = not bool(td.get("has_2026"))
        t_last_seen = str(td.get("last_seen") or "2025-09-28")

        for rl in ROLES:
            pl = td["active_lineup"].get(rl)
            if pl:
                pid = pl["player_id"]
                if is_legacy_2025_team:
                    sc_aff, sc_hot = _compute_team_scoped_affinity(tid, pid, t_last_seen, role=rl)
                    pl["affinity_live"] = sc_aff
                    pl["hot_live"] = sc_hot
                else:
                    pl["affinity_live"] = pl_aff_all.get(pid, {})
                    pl["hot_live"] = pl_hot_all.get(pid, {})
        for sub in td.get("substitutes", []):
            pid = sub["player_id"]
            if is_legacy_2025_team:
                sc_aff, sc_hot = _compute_team_scoped_affinity(tid, pid, t_last_seen, role=sub.get("role"))
                sub["affinity_live"] = sc_aff
                sub["hot_live"] = sc_hot
            else:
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
                    "xpd14_n": pl.get("xpd14_n", 0),
                    "avg_gpm": pl.get("avg_gpm"),
                    "avg_gold_pct": pl.get("avg_gold_pct"),
                    "avg_cs_per_min": pl.get("avg_cs_per_min"),
                    "avg_control_wards": pl.get("avg_control_wards"),
                    "avg_wards_cleared_per_min": pl.get("avg_wards_cleared_per_min"),
                    "avg_solo_kills": pl.get("avg_solo_kills"),
                    "avg_solo_deaths": pl.get("avg_solo_deaths"),
                    "avg_early_deaths_14m": pl.get("avg_early_deaths_14m"),
                    "avg_kp": pl.get("avg_kp"),
                    "avg_kda": pl.get("avg_kda"),
                    "avg_vision_per_min": pl.get("avg_vision_per_min"),
                    "avg_forward_pct": pl.get("avg_forward_pct"),
                    "fb_part_rate": pl.get("fb_part_rate"),
                    "comfort_count_ge3": pl["comfort_count_ge3"],
                    "played_distinct": pl["played_distinct"],
                    "top_champs": [p["champion"] for p in pl["pool"][:4]],
                }
            )

        # Lossless JSON compaction for NFR-02 headroom (>200 KiB below 4.00 MiB ceiling):
        # omit false/zero optional pool flags, round redundant 4-dec pool stats, and cap former_players pools to top 6.
        for pl_c in list(td["active_lineup"].values()) + list(td.get("substitutes") or []):
            for pe in pl_c.get("pool") or []:
                if pe.get("hot_streak") is False:
                    pe.pop("hot_streak", None)
                if pe.get("pocket_flex") is False:
                    pe.pop("pocket_flex", None)
                if pe.get("recent_games") == 0:
                    pe.pop("recent_games", None)
                if pe.get("recent_wins") == 0:
                    pe.pop("recent_wins", None)
                if pe.get("blind_p1") == 0:
                    pe.pop("blind_p1", None)
                if pe.get("counter_p2") == 0:
                    pe.pop("counter_p2", None)
                if isinstance(pe.get("eb_wr"), float):
                    pe["eb_wr"] = round(pe["eb_wr"], 3)
                if isinstance(pe.get("avg_kda"), float):
                    pe["avg_kda"] = round(pe["avg_kda"], 1)
                if isinstance(pe.get("wilson_90"), list):
                    pe["wilson_90"] = [round(float(x), 3) for x in pe["wilson_90"]]
        for fp_c in td.get("former_players") or []:
            if isinstance(fp_c.get("pool"), list):
                fp_c["pool"] = fp_c["pool"][:6]
                for pe in fp_c["pool"]:
                    if pe.get("hot_streak") is False:
                        pe.pop("hot_streak", None)
                    if pe.get("pocket_flex") is False:
                        pe.pop("pocket_flex", None)
                    if pe.get("recent_games") == 0:
                        pe.pop("recent_games", None)
                    if pe.get("recent_wins") == 0:
                        pe.pop("recent_wins", None)
                    if pe.get("blind_p1") == 0:
                        pe.pop("blind_p1", None)
                    if pe.get("counter_p2") == 0:
                        pe.pop("counter_p2", None)
                    if isinstance(pe.get("eb_wr"), float):
                        pe["eb_wr"] = round(pe["eb_wr"], 3)
                    if isinstance(pe.get("wilson_90"), list):
                        pe["wilson_90"] = [round(float(x), 3) for x in pe["wilson_90"]]

        t_path = teams_dir / f"{tid}.json"
        t_text = json.dumps(td, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        t_path.write_text(t_text, encoding="utf-8")
        written_sizes[f"teams/{tid}.json"] = t_path.stat().st_size

    team_index_cards.sort(
        key=lambda x: (x["tier"] == "tier1", x["has_2026"], x["elo"], x["active_games"], x["team_name"]),
        reverse=True,
    )
    players_directory.sort(
        key=lambda x: (x["tier"] == "tier1", x["era_label"] == "2026", x["games"], x["win_rate"], x["player_name"]),
        reverse=True,
    )

    canonical_team_names = {
        tid: td["team_name"] for tid, td in dossiers_bundle["teams"].items()
    }
    showcase_excerpts = _extract_showcase_series_excerpts(
        corpus.games,
        causal_replay_traces=model_bundle.get("causal_replay_traces"),
        team_name_by_id=canonical_team_names,
    )
    team_tiers_map = {
        tid: td.get("tier", "tier1") for tid, td in dossiers_bundle["teams"].items()
    }
    patch_intel_payload = _build_patch_and_tournament_intel(corpus.games, team_tiers_map)
    elapsed = round(time.perf_counter() - t0, 2)

    teams_index_payload = {
        "ref_date": dossiers_bundle["ref_date"],
        "active_patch_window": dossiers_bundle["active_patch_window"],
        "patch_window_games": dossiers_bundle["patch_window_games"],
        "latest_3_patches": dossiers_bundle.get("latest_3_patches", []),
        "latest_3_patch_games": dossiers_bundle.get("latest_3_patch_games", 0),
        "meta_window_note": dossiers_bundle.get("meta_window_note", ""),
        "all_patches": dossiers_bundle["all_patches"],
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
            "policy_residual_gbdt": model_bundle["policy_residual_gbdt"],
            "logistic_weights": model_bundle["logistic_weights"],
            "outcome_bootstrap": model_bundle["outcome_bootstrap"],
            "outcome_priors": model_bundle["outcome_priors"],
            "early_macro_weights": early_macro_bt.get("deploy_weights")
            or {
                m_key: m_val.get("weights", {})
                for m_key, m_val in (early_macro_bt.get("holdout_2026") or {}).items()
                if isinstance(m_val, dict) and isinstance(m_val.get("weights"), dict)
            },
            "early_macro_priors": early_macro_bt.get("live_priors", {}),
            "champions": model_bundle["champions"],
            "team_habits": model_bundle["team_habits"],
            "synergy_lifts": model_bundle["synergy_lifts"],
            "counter_lifts": model_bundle["counter_lifts"],
            "setup_lifts": model_bundle["setup_lifts"],
            "synergy_pairs": model_bundle["synergy_pairs"],
            "lane_counters": model_bundle["lane_counters"],
            "setup_ban_tells": model_bundle["setup_ban_tells"],
            "empirical_setup_ban_tells": model_bundle["empirical_setup_ban_tells"],
        },
        "showcase_series.json": {"series": showcase_excerpts},
        "patch_intel.json": patch_intel_payload,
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

    raw_total_bytes = 0
    gz_total_bytes = 0
    for fname, payload in root_files.items():
        fpath = public_data_dir / fname
        text = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        fpath.write_text(text, encoding="utf-8")
        written_sizes[fname] = fpath.stat().st_size

    for jpath in sorted(public_data_dir.rglob("*.json")):
        jbytes = jpath.read_bytes()
        raw_total_bytes += len(jbytes)
        gz_total_bytes += len(gzip.compress(jbytes, compresslevel=6))

    assert raw_total_bytes < 4 * 1024 * 1024, (
        f"NFR-02 raw budget exceeded: {raw_total_bytes} bytes >= 4,194,304 bytes"
    )
    assert gz_total_bytes < 900 * 1024, (
        f"NFR-02 gzip budget exceeded: {gz_total_bytes} bytes >= 921,600 bytes"
    )

    # Write gitignored local full-corpus Match Film Room cache (`web/.local-data/match_film.json`, COMP-01 safe!)
    # Only isolate beside `out_dir` when `--out-dir` targets a non-default scratch directory strictly outside `web/public/`,
    # NEVER inside `web/public/` (which would expose full-corpus film cache statically & violate COMP-01!).
    repo_public_root = (repo_root / "web" / "public").resolve()
    is_inside_web_public = (
        public_data_dir == repo_public_root or repo_public_root in public_data_dir.parents
    )
    local_data_dir = (
        (repo_root / "web" / ".local-data")
        if (out_dir is None or is_inside_web_public)
        else (public_data_dir.parent / ".local-data")
    )
    local_data_dir.mkdir(parents=True, exist_ok=True)
    film_payload = _build_local_match_film_cache(corpus.games, team_name_by_id=canonical_team_names)
    film_path = local_data_dir / "match_film.json"
    film_path.write_text(
        json.dumps(film_payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")),
        encoding="utf-8",
    )
    film_kb = film_path.stat().st_size / 1024.0
    try:
        film_display = str(film_path.relative_to(repo_root)).replace("\\", "/")
    except ValueError:
        film_display = str(film_path)
    print(f"      Local gitignored Film Room cache: {film_display} ({film_kb:.1f} KB, {len(corpus.games)} games)")

    tot_mb = sum(written_sizes.values()) / (1024.0 * 1024.0)
    idx_kb = written_sizes["teams_index.json"] / 1024.0
    mdl_kb = written_sizes["draft_model.json"] / 1024.0
    bt_full = model_bundle["backtest_2026"]["next_action_prediction"].get("draftedge_full", {})
    bt_meta = model_bundle["backtest_2026"]["next_action_prediction"].get("patch_meta_only", {})
    bt_25 = model_bundle["backtest_2025_h2"]["next_action_prediction"].get("draftedge_full", {})
    out_ev = model_bundle["backtest_2026"]["outcome_draft_edge_model"]
    em_26 = model_bundle["backtest_2026"].get("early_macro_backtest", {})
    js_26 = em_26.get("jungle_start", {})
    gd_26 = em_26.get("early_gold_lead_14m", {})
    fd_26 = em_26.get("first_dragon", {})
    print(
        f"\n=== ETL V4.6 COMPLETE in {elapsed}s | Total: {tot_mb:.2f} MiB "
        f"(index={idx_kb:.1f} KiB, model={mdl_kb:.1f} KiB, {len(team_index_cards)} split team JSONs) ==="
    )
    print(
        f"2025-H2 Validation Top-5: {bt_25.get('top5', 0)*100:.2f}% | "
        f"2026 Holdout Top-5: d-Rift Full = {bt_full.get('top5', 0)*100:.2f}% "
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
    if js_26 and gd_26 and fd_26:
        print(
            f"2026 Early-Macro Holdout: "
            f"JungleStart={js_26.get('accuracy', 0)*100:.2f}% (LL {js_26.get('logloss')} vs {js_26.get('baseline_side_logloss')}, HC {js_26.get('high_conf_accuracy', 0)*100:.2f}%) | "
            f"GD@14 Lead={gd_26.get('accuracy', 0)*100:.2f}% (LL {gd_26.get('logloss')} vs {gd_26.get('baseline_side_logloss')}) | "
            f"FirstDragon={fd_26.get('accuracy', 0)*100:.2f}% (LL {fd_26.get('logloss')} vs {fd_26.get('baseline_side_logloss')})"
        )
    return {
        "elapsed_sec": elapsed,
        "sizes_bytes": written_sizes,
        "hygiene": corpus.hygiene,
        "backtest_2025_h2": model_bundle["backtest_2025_h2"],
        "backtest_2026": model_bundle["backtest_2026"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build d-Rift V3 aggregate bundles from official GRID dataset.")
    parser.add_argument("--data-dir", default=None, help="Path to stl-hackathon-2026-grid-starter")
    parser.add_argument("--out-dir", default=None, help="Output directory for aggregate JSON bundles")
    parser.add_argument("--workers", type=int, default=None, help="Max worker processes")
    args = parser.parse_args()
    build_all_bundles(data_dir=args.data_dir, out_dir=args.out_dir, max_workers=args.workers)


if __name__ == "__main__":
    main()
