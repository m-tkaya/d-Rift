"""
Role Inference (2026 Role-Quest & Lane-Swap Resistant), Active vs. Former Roster
Tracker, Dual-Era (2026 Active vs. Compact All-Time) Scouting Dossiers, Causal
Per-Regime Coach Draft DNA, Real 2D Jungle Pathing, Warding/Baron/Closeout
Telemetry, 2-Player Kill-Assist Synergy Network, H2H Matchup History & Clickable
Evidence Receipts (V3).
"""

from __future__ import annotations

import itertools
import math
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional

from .coaching_registry import (
    CoachingRegime,
    classify_team_tier,
    is_promotion_event,
    resolve_coaching_regime,
)
from .ingest import IngestedCorpus, normalize_xy
from .ontology import ROLES, SETUP_BAN_TELLS, get_champ_trait
from .scouting_slices import _avg_path_buckets, build_team_scouting_explorer
from .stats_utils import (
    eb_shrink,
    evidence_grade,
    parse_iso_utc,
    parse_patch_tuple,
    wilson_interval_90,
    z_score_vs_baseline,
)

ROLE_PERMS = list(itertools.permutations(ROLES))

# Deterministic Role Quest & Starter Item Ground-Truth Signals (2025 + 2026 Season 16)
ROLE_QUEST_ITEMS: dict[str, set[str]] = {
    "top": {
        "Top Lane Quest",
        "Top Lane Quest Reward",
        "Unleashed Teleport",
        "Unleashed Teleport (Top Lane Quest Reward)",
    },
    "jungle": {
        "Jungle Quest",
        "Jungle Quest Reward",
        "Scorchclaw Pup",
        "Gustwalker Hatchling",
        "Mosstomper Seedling",
    },
    "mid": {"Mid Lane Quest", "Mid Lane Quest Reward"},
    "bot": {"Bot Lane Quest", "Bot Lane Quest Reward"},
    "support": {
        "Support Quest",
        "Support Quest Reward",
        "World Atlas",
        "Runic Compass",
        "Bounty of Worlds",
        "Dream Maker",
        "Solstice Sleigh",
        "Celestial Opposition",
        "Bloodsong",
        "Zaz'Zak's Realmspike",
    },
}


def _classify_lane_from_uv(u: float, v: float) -> str:
    """Classify mirrored (u, v) coordinates into top/mid/bot lane or none."""
    if (u + v) < 0.22 or (u + v) > 1.78:
        return "none"
    if (u < 0.24 and v > 0.50) or (v > 0.76 and u < 0.52):
        return "top"
    if (v < 0.24 and u > 0.50) or (u > 0.76 and v < 0.52):
        return "bot"
    if abs(u - v) <= 0.12 and 0.28 <= u <= 0.72:
        return "mid"
    return "none"


def _spatial_role_features(
    pts: list[tuple[int, float, float]],
    map_side: str,
    is_2026: bool,
) -> dict[str, float]:
    """Summarize a player's early mirrored coordinates into lane occupancy (era-aware)."""
    t_lo = 55 if is_2026 else 90
    t_hi = 450 if is_2026 else 480
    early = [(clk, *normalize_xy(x, y, map_side)) for clk, x, y in pts if t_lo <= clk <= t_hi]
    if not early:
        return {"top": 0.0, "mid": 0.0, "bot": 0.0, "jungle": 0.0, "count": 0.0}

    top_c = mid_c = bot_c = jgl_c = 0
    for _clk, u, v in early:
        if (u + v) < 0.22 or (u + v) > 1.78:
            continue
        if abs(u - v) <= 0.13 and 0.25 <= u <= 0.75:
            mid_c += 1
        elif (u < 0.26 and v > 0.45) or (v > 0.74 and u < 0.55):
            top_c += 1
        elif (v < 0.26 and u > 0.45) or (u > 0.74 and v < 0.55):
            bot_c += 1
        else:
            jgl_c += 1

    denom = max(1, top_c + mid_c + bot_c + jgl_c)
    return {
        "top": top_c / denom,
        "mid": mid_c / denom,
        "bot": bot_c / denom,
        "jungle": jgl_c / denom,
        "count": float(denom),
    }


def _assign_team_roles_pass1(
    team_roster: list[dict[str, Any]],
    game: dict[str, Any],
    map_side: str,
    career_priors: Optional[dict] = None,
) -> dict[str, str]:
    """
    Assign exact 5 distinct roles (top, jungle, mid, bot, support) using:
      1. 2026 Season 16 Role Quest rewards & Jungle Pet / Support World Atlas items (+15 ground truth!)
      2. Camp kills, 8m gold rank, duo co-occupancy (lane-swap resistant), lane geometry
      3. Champion ontology priors & Pass-2 causal career role consensus
    """
    if len(team_roster) != 5:
        fallback: dict[str, str] = {}
        used: set[str] = set()
        for idx, p in enumerate(team_roster):
            tr = get_champ_trait(p["character_name"])
            chosen = next((r for r in tr.prior_roles if r not in used), ROLES[idx % 5])
            used.add(chosen)
            fallback[p["player_id"]] = chosen
        return fallback

    is_2026 = parse_patch_tuple(game.get("patch", ""))[0] >= 16
    pids = [p["player_id"] for p in team_roster]
    pos_map = game.get("player_positions", {})
    camps = game.get("camp_kills", {})
    gold8 = game.get("gold_at_8m", {})
    pbox = game.get("player_box", {})
    early_items = game.get("early_items", {})

    g_vals = []
    for p in team_roster:
        pid = p["player_id"]
        gv = gold8.get(pid) or (pbox.get(pid) or {}).get("net_worth") or 5000
        g_vals.append((gv, pid))
    g_vals_sorted = sorted(g_vals, key=lambda x: x[0])
    lowest_gold_pid = g_vals_sorted[0][1]
    second_lowest_pid = g_vals_sorted[1][1]

    max_camps = max((camps.get(pid, 0) for pid in pids), default=0)
    spat = {pid: _spatial_role_features(pos_map.get(pid, []), map_side, is_2026) for pid in pids}

    t_duo_lo = 55 if is_2026 else 90
    t_duo_hi = 330 if is_2026 else 360
    early_uv: dict[str, list[tuple[int, float, float]]] = {}
    for pid in pids:
        early_uv[pid] = [
            (clk, *normalize_xy(x, y, map_side))
            for clk, x, y in pos_map.get(pid, [])
            if t_duo_lo <= clk <= t_duo_hi
        ]

    duo_partner_score: dict[str, float] = defaultdict(float)
    sup_pts = early_uv.get(lowest_gold_pid, [])
    if sup_pts:
        for pid in pids:
            if pid == lowest_gold_pid:
                continue
            other_pts = early_uv.get(pid, [])
            if not other_pts:
                continue
            close_hits = 0
            comparisons = 0
            for c1, u1, v1 in sup_pts:
                best_d = None
                for c2, u2, v2 in other_pts:
                    if abs(c1 - c2) <= 12:
                        d = math.hypot(u1 - u2, v1 - v2)
                        if best_d is None or d < best_d:
                            best_d = d
                if best_d is not None:
                    comparisons += 1
                    if best_d <= 0.16:
                        close_hits += 1
            if comparisons >= 2:
                duo_partner_score[pid] = close_hits / comparisons

    score_matrix: list[dict[str, float]] = []
    for p in team_roster:
        pid = p["player_id"]
        cname = p["character_name"]
        trait = get_champ_trait(cname)
        sp = spat[pid]
        ck = camps.get(pid, 0)
        item_set = set((pbox.get(pid) or {}).get("items", ())) | set(early_items.get(pid, ()))

        r_scores: dict[str, float] = {}
        for r in ROLES:
            s = 0.0
            if item_set & ROLE_QUEST_ITEMS[r]:
                s += 15.0

            if r in trait.prior_roles:
                rank_idx = trait.prior_roles.index(r)
                s += 3.4 if rank_idx == 0 else (2.1 if rank_idx == 1 else 1.2)
            else:
                s -= 1.6

            if r == "jungle":
                if ck == max_camps >= 2:
                    s += 4.5
                elif ck >= 3:
                    s += 2.2
                s += 2.0 * sp["jungle"]
            elif r == "support":
                if pid == lowest_gold_pid:
                    s += 3.6
                elif pid == second_lowest_pid:
                    s += 1.0
                else:
                    s -= 1.8
            elif r == "bot":
                s += 2.6 * duo_partner_score.get(pid, 0.0)
                s += 1.2 * sp["bot"]
                if pid == lowest_gold_pid:
                    s -= 2.2
            elif r == "mid":
                s += 3.0 * sp["mid"]
            elif r == "top":
                s += 2.0 * sp["top"] + 0.6 * sp["bot"] - 1.8 * duo_partner_score.get(pid, 0.0)

            if career_priors and pid in career_priors:
                s += 5.2 * career_priors[pid].get(r, 0.0)

            r_scores[r] = s
        score_matrix.append(r_scores)

    best_perm = ROLES
    best_total = -1e9
    for perm in ROLE_PERMS:
        tot = sum(score_matrix[i][perm[i]] for i in range(5))
        if tot > best_total:
            best_total = tot
            best_perm = perm

    return {team_roster[i]["player_id"]: best_perm[i] for i in range(5)}


def infer_roles_across_corpus(corpus: IngestedCorpus) -> dict[str, Any]:
    """
    Run strictly causal online role inference across chronological games so Pass-2
    career priors for game `t` ONLY depend on games `< t` (zero 2026 look-ahead leakage!).
    """
    running_counts: dict[str, Counter[str]] = defaultdict(Counter)
    career_final: dict[str, Counter[str]] = defaultdict(Counter)

    for g in corpus.games:
        by_team: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in g["roster"]:
            by_team[r["team_id"]].append(r)

        # Build causal prior snapshot strictly from prior games
        causal_priors: dict[str, dict[str, float]] = {}
        for r in g["roster"]:
            pid = r["player_id"]
            cnt = running_counts.get(pid)
            if cnt:
                tot = sum(cnt.values())
                if tot >= 3:
                    causal_priors[pid] = {rl: cnt[rl] / tot for rl in ROLES}

        role_map_for_game: dict[str, str] = {}
        for tid, plist in by_team.items():
            mside = g["team1_side"] if tid == g["team1_id"] else g["team2_side"]
            assigned = _assign_team_roles_pass1(plist, g, mside, career_priors=causal_priors)
            for p in plist:
                rl = assigned[p["player_id"]]
                p["role"] = rl
                role_map_for_game[p["player_id"]] = rl
                running_counts[p["player_id"]][rl] += 1
                career_final[p["player_id"]][rl] += 1
        g["player_roles"] = role_map_for_game

    return {
        "players_with_inferred_roles": len(career_final),
        "career_primary_roles": {
            pid: cnt.most_common(1)[0][0] for pid, cnt in career_final.items() if cnt
        },
    }


def _extract_jungle_path_buckets(
    j_pts: list[tuple[int, float, float]], map_side: str, is_2026: bool
) -> List[Optional[list]]:
    """Extract 5 chronological averaged (u, v) waypoints for 0:55..3:30 (2026) or 1:30..4:00 (2025)."""
    shift = 0 if is_2026 else 35
    buckets = [
        (50 + shift, 80 + shift),
        (85 + shift, 115 + shift),
        (120 + shift, 155 + shift),
        (160 + shift, 195 + shift),
        (200 + shift, 240 + shift),
    ]
    out: List[Optional[list]] = []
    for lo, hi in buckets:
        pts_b = [
            normalize_xy(x, y, map_side)
            for clk, x, y in j_pts
            if lo <= clk <= hi
        ]
        # Ignore fountain coordinates
        pts_b = [(u, v) for u, v in pts_b if (u + v) > 0.24]
        if pts_b:
            out.append(
                [
                    round(sum(u for u, _ in pts_b) / len(pts_b), 3),
                    round(sum(v for _, v in pts_b) / len(pts_b), 3),
                ]
            )
        else:
            out.append(None)
    return out


def extract_per_game_macro_facts(corpus: IngestedCorpus) -> None:
    """
    Attach era-aware structured early-game macro facts (`g["macro"]`) per team_id:
      - Era-aware windows: 2026 Season 16 (`0:55` camps / `2:55` scuttle / `8:00` grubs)
        vs 2025 (`1:30` camps / `3:30` scuttle / `6:00` grubs).
      - Real 5-waypoint 2D jungler pathing trajectories (`jungle_path_buckets`).
      - Warding & Vision (`control_wards`, `wards_cleared_per_min`, `oracle_lens_sec`),
        Baron Power Play gold delta, Closeout/Comeback (`major_money_lead`/`deficit`),
        synchronized `GD@10`/`GD@14`/`XPD@14`.
    """
    for g in corpus.games:
        pid_to_team: dict[str, str] = {}
        pid_to_role: dict[str, str] = {}
        team_role_pid: dict[tuple[str, str], str] = {}
        for r in g["roster"]:
            pid = r["player_id"]
            tid = r["team_id"]
            role = r.get("role", "")
            pid_to_team[pid] = tid
            pid_to_role[pid] = role
            if role:
                team_role_pid[(tid, role)] = pid
        for pid, tid in g.get("player_team_hint", {}).items():
            pid_to_team.setdefault(pid, tid)

        patch_major = parse_patch_tuple(g.get("patch", ""))[0]
        is_2026 = patch_major >= 16

        js_lo, js_hi = (45, 105) if is_2026 else (85, 145)
        gank_kill_lo, gank_kill_hi = (65, 420) if is_2026 else (110, 480)
        gank_pos_lo, gank_pos_hi = (105, 390) if is_2026 else (150, 420)
        swap_lo, swap_hi = (55, 210) if is_2026 else (90, 240)

        t1, t2 = g["team1_id"], g["team2_id"]
        tids = [t1, t2]
        tsides = {t1: g["team1_side"], t2: g["team2_side"]}

        gold10 = g.get("gold_at_10m", {})
        gold14 = g.get("gold_at_14m", {})
        xp14 = g.get("xp_at_14m", {})
        tbox = g.get("team_box", {})
        pbox = g.get("player_box", {})
        dur_min = max(1.0, (g.get("duration_sec") or 0) / 60.0) if (g.get("duration_sec") or 0) > 300 else None

        team_g10_sum: Dict[str, Optional[int]] = {}
        team_g14_sum: Dict[str, Optional[int]] = {}
        for tid in tids:
            rpids = [team_role_pid.get((tid, r), "") for r in ROLES]
            if all(pid and pid in gold10 for pid in rpids):
                team_g10_sum[tid] = sum(gold10[pid] for pid in rpids)
            else:
                team_g10_sum[tid] = None
            if all(pid and pid in gold14 for pid in rpids):
                team_g14_sum[tid] = sum(gold14[pid] for pid in rpids)
            else:
                team_g14_sum[tid] = None

        early_kills_sorted = sorted(g.get("early_kills", []), key=lambda k: k["clock"])

        m_out: dict[str, dict[str, Any]] = {}
        for tid in tids:
            opp_tid = t2 if tid == t1 else t1
            mside = tsides[tid]
            jgl_pid = team_role_pid.get((tid, "jungle"), "")
            bot_pid = team_role_pid.get((tid, "bot"), "")
            sup_pid = team_role_pid.get((tid, "support"), "")

            # 1. Jungle start & real 5-waypoint 2D pathing
            j_start = "unknown"
            j_pts = g.get("player_positions", {}).get(jgl_pid, [])
            start_votes: Counter[str] = Counter()
            for clk, x, y in j_pts:
                if js_lo <= clk <= js_hi:
                    u, v = normalize_xy(x, y, mside)
                    if (u + v) > 0.28:
                        if v > u + 0.05:
                            start_votes["top"] += 1
                        elif u > v + 0.05:
                            start_votes["bot"] += 1
            if start_votes:
                j_start = start_votes.most_common(1)[0][0]
            j_path_buckets = _extract_jungle_path_buckets(j_pts, mside, is_2026)

            # 2. First Gank Lane: Assist/Kill participation FIRST, spatial lane visit SECOND
            f_gank = "none"
            f_gank_sec: Optional[int] = None
            if jgl_pid:
                for kl in early_kills_sorted:
                    clk = kl["clock"]
                    if not (gank_kill_lo <= clk <= gank_kill_hi):
                        continue
                    involved = (kl["killer_id"] == jgl_pid) or (jgl_pid in (kl.get("assisters") or ()))
                    if not involved:
                        continue
                    if kl.get("x") is not None and kl.get("y") is not None:
                        ku, kv = normalize_xy(kl["x"], kl["y"], mside)
                        lane_hit = _classify_lane_from_uv(ku, kv)
                        if lane_hit != "none":
                            f_gank, f_gank_sec = lane_hit, clk
                            break
                        v_role = pid_to_role.get(kl.get("victim_id", ""), "")
                        if v_role == "top":
                            f_gank, f_gank_sec = "top", clk
                            break
                        if v_role == "mid":
                            f_gank, f_gank_sec = "mid", clk
                            break
                        if v_role in ("bot", "support"):
                            f_gank, f_gank_sec = "bot", clk
                            break

            if f_gank == "none":
                for clk, x, y in j_pts:
                    if gank_pos_lo <= clk <= gank_pos_hi:
                        u, v = normalize_xy(x, y, mside)
                        if (u + v) < 0.25 or (u + v) > 1.75:
                            continue
                        if (u < 0.21 and v > 0.56) or (v > 0.79 and u < 0.46):
                            f_gank, f_gank_sec = "top", clk
                            break
                        elif (v < 0.21 and u > 0.56) or (u > 0.79 and v < 0.46):
                            f_gank, f_gank_sec = "bot", clk
                            break
                        elif abs(u - v) <= 0.08 and 0.35 <= u <= 0.65:
                            f_gank, f_gank_sec = "mid", clk
                            break

            # 3. Early lane swap detection
            top_duo_hits = 0
            duo_samples = 0
            for dpid in (bot_pid, sup_pid):
                for clk, x, y in g.get("player_positions", {}).get(dpid, []):
                    if swap_lo <= clk <= swap_hi:
                        u, v = normalize_xy(x, y, mside)
                        if (u + v) > 0.30:
                            duo_samples += 1
                            if (u < 0.25 and v > 0.55) or (v > 0.75 and u < 0.50):
                                top_duo_hits += 1
            lane_swap = duo_samples >= 3 and (top_duo_hits / duo_samples) >= 0.45

            # 4. Synchronized GD@10 / GD@14 & per-role lane diffs
            gd10 = (
                team_g10_sum[tid] - team_g10_sum[opp_tid]
                if team_g10_sum[tid] is not None and team_g10_sum[opp_tid] is not None
                else None
            )
            gd14 = (
                team_g14_sum[tid] - team_g14_sum[opp_tid]
                if team_g14_sum[tid] is not None and team_g14_sum[opp_tid] is not None
                else None
            )
            gd14_by_role: dict[str, int] = {}
            xpd14_by_role: dict[str, int] = {}
            for rl in ROLES:
                p_self = team_role_pid.get((tid, rl), "")
                p_opp = team_role_pid.get((opp_tid, rl), "")
                if p_self in gold14 and p_opp in gold14:
                    gd14_by_role[rl] = gold14[p_self] - gold14[p_opp]
                if p_self in xp14 and p_opp in xp14:
                    xpd14_by_role[rl] = xp14[p_self] - xp14[p_opp]

            # 5. Team Warding, Baron Power Play & Closeout/Comeback telemetry
            team_pids = [team_role_pid.get((tid, r), "") for r in ROLES]
            cw_total = sum(int((pbox.get(p) or {}).get("control_wards") or 0) for p in team_pids if p)
            wc_total = sum(int((pbox.get(p) or {}).get("wards_cleared") or 0) for p in team_pids if p)
            ol_times = [
                int((pbox.get(p) or {}).get("oracle_lens_sec"))
                for p in (jgl_pid, sup_pid)
                if p and (pbox.get(p) or {}).get("oracle_lens_sec") is not None
            ]
            tb = tbox.get(tid) or {}
            mml = float(tb.get("major_money_lead") or 0.0)
            mmd = float(tb.get("major_money_deficit") or 0.0)
            raw_gc = g.get("gold_curve") or ()
            # Exclude the final post-Nexus explosion endpoint (`raw_gc[-1]`) so close games that only
            # cross ±3000g during the Nexus push are NOT falsely inflated into mid-game closeout/comebacks.
            mid_gc = raw_gc[:-1] if len(raw_gc) >= 3 else ()
            if mid_gc:
                gc_sign = 1 if tid == t1 else -1
                gc_diffs = [int(pt[1]) * gc_sign for pt in mid_gc if len(pt) >= 2]
                had_major_lead = max(gc_diffs) >= 3000 if gc_diffs else (mml >= 60.0 if tb.get("major_money_lead") is not None else False)
                had_major_deficit = min(gc_diffs) <= -3000 if gc_diffs else (mmd >= 60.0 if tb.get("major_money_deficit") is not None else False)
            else:
                had_major_lead = (mml >= 60.0) if tb.get("major_money_lead") is not None else False
                had_major_deficit = (mmd >= 60.0) if tb.get("major_money_deficit") is not None else False

            m_out[tid] = {
                "map_side": mside,
                "is_first_pick": g["first_pick_team_id"] == tid,
                "won": g["winner_team_id"] == tid,
                "jungle_start": j_start,
                "jungle_path_buckets": j_path_buckets,
                "first_gank_lane": f_gank,
                "first_gank_sec": f_gank_sec,
                "lane_swap": lane_swap,
                "first_blood": False,
                "first_scuttle": "none",
                "first_grubs": False,
                "grubs_count": 0,
                "first_dragon": False,
                "dragons_count": 0,
                "dragon_soul": False,
                "first_dragon_sec": None,
                "first_turret": False,
                "first_turret_sec": None,
                "herald": False,
                "baron": False,
                "plates": {"top": 0, "mid": 0, "bot": 0},
                "gd10": gd10,
                "gd14": gd14,
                "gd14_by_role": gd14_by_role,
                "xpd14_by_role": xpd14_by_role,
                "vision_per_min": tb.get("vision_per_min"),
                "control_wards": cw_total if cw_total > 0 else None,
                "wards_cleared_per_min": round(wc_total / dur_min, 2) if (wc_total > 0 and dur_min) else None,
                "oracle_lens_sec": int(round(sum(ol_times) / len(ol_times))) if ol_times else None,
                "baron_power_play_avg": tb.get("baron_power_play_avg"),
                "baron_power_plays_n": int(tb.get("baron_power_plays_n") or 0),
                "baron_power_plays_raw": list(tb.get("baron_power_plays_raw") or ()),
                "had_major_lead": had_major_lead,
                "had_major_deficit": had_major_deficit,
                "forward_pct": tb.get("forward_pct"),
                "early_kill_uvs": [],
            }

        # Kills & First Blood
        fb_assigned = False
        for kl in early_kills_sorted:
            ktid = pid_to_team.get(kl["killer_id"], "")
            if ktid in m_out:
                if (kl.get("first_blood") or not fb_assigned) and not fb_assigned:
                    m_out[ktid]["first_blood"] = True
                    fb_assigned = True
                if kl["clock"] <= 840 and kl.get("x") is not None and kl.get("y") is not None:
                    m_out[ktid]["early_kill_uvs"].append(normalize_xy(kl["x"], kl["y"], tsides[ktid]))

        # First Turret
        ft = g.get("first_turret")
        if ft:
            ft_tid = ft.get("team_id") or pid_to_team.get(ft.get("player_id", ""), "")
            if ft_tid in m_out:
                m_out[ft_tid]["first_turret"] = True
                m_out[ft_tid]["first_turret_sec"] = ft.get("clock")

        # Objectives
        first_scuttle_done = False
        first_grub_done = False
        first_drake_done = False
        for obj in sorted(g.get("objectives", []), key=lambda o: o["clock"]):
            otid = pid_to_team.get(obj["player_id"], "")
            if otid not in m_out:
                continue
            oname = obj["objective"]
            if "RiftScuttler" in oname and not first_scuttle_done:
                m_out[otid]["first_scuttle"] = "top" if "Top" in oname else "bot"
                first_scuttle_done = True
            elif "VoidGrub" in oname:
                m_out[otid]["grubs_count"] += 1
                if not first_grub_done:
                    m_out[otid]["first_grubs"] = True
                    first_grub_done = True
            elif "Dragon" in oname or "Drake" in oname:
                if "Elder" not in oname:
                    m_out[otid]["dragons_count"] += 1
                    if not first_drake_done:
                        m_out[otid]["first_dragon"] = True
                        m_out[otid]["first_dragon_sec"] = obj["clock"]
                        first_drake_done = True
            elif "RiftHerald" in oname:
                m_out[otid]["herald"] = True
            elif "Baron" in oname:
                m_out[otid]["baron"] = True

        for tid in tids:
            if m_out[tid]["dragons_count"] >= 4:
                m_out[tid]["dragon_soul"] = True

        # Voidgrubs control (`first_grubs`): award to the team that won the majority of grubs
        # (`grubs_count > opp_grubs_count`), using first-grub tie-breaker only on exact ties (>0).
        if len(tids) == 2:
            gc1 = m_out[tids[0]]["grubs_count"]
            gc2 = m_out[tids[1]]["grubs_count"]
            if gc1 > gc2:
                m_out[tids[0]]["first_grubs"] = True
                m_out[tids[1]]["first_grubs"] = False
            elif gc2 > gc1:
                m_out[tids[1]]["first_grubs"] = True
                m_out[tids[0]]["first_grubs"] = False

        for pl in g.get("plates", []):
            ptid = pl.get("team_id") or pid_to_team.get(pl.get("player_id", ""), "")
            if ptid in m_out and pl["clock"] <= 840:
                m_out[ptid]["plates"][pl["lane"]] += 1

        g["macro"] = m_out


def _compute_dna_metrics_for_slice(
    tid: str,
    slice_games: list[dict[str, Any]],
    contemp_patch_ops: dict[str, set[str]],
) -> dict[str, Any]:
    """Compute strictly causal 6-Dimension Coach Draft DNA on an exact list of games."""
    p1_bans_total = p1_target_bans = p1_meta_bans = 0
    p2_bans_total = p2_role_pinch_bans = p2_self_protect_bans = 0
    early_blind_roles: Counter[str] = Counter()
    late_counter_roles: Counter[str] = Counter()
    comfort_picks = meta_picks = total_dna_picks = 0
    archetype_counts: Counter[str] = Counter()
    g3p_pivots = g3p_total = 0
    g3p_comfort = g3p_picks_total = 0
    fs_opportunities = fs_chose_blue = fs_chose_fp = 0
    red_fp_2026_k = red_2026_n = 0

    by_ser: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in slice_games:
        by_ser[g["series_id"]].append(g)

    for g in slice_games:
        da = g["draft_actions"]
        m = g["macro"][tid]
        patch_ops = contemp_patch_ops.get(g["patch"], set())
        causal_comfort = g.get("pregame_player_comfort", set())

        if g["started_at"] >= "2026-01-01" and m["map_side"] == "red":
            red_2026_n += 1
            if m["is_first_pick"]:
                red_fp_2026_k += 1

        our_char_role: dict[str, str] = {}
        opp_char_role: dict[str, str] = {}
        our_archetypes_in_g: Counter[str] = Counter()
        for r in g["roster"]:
            cn = r["character_name"]
            rl = r.get("role", "")
            if r["team_id"] == tid:
                our_char_role[cn] = rl
                total_dna_picks += 1
                if (r["player_id"], cn) in causal_comfort:
                    comfort_picks += 1
                if cn in patch_ops:
                    meta_picks += 1
                tr = get_champ_trait(cn)
                our_archetypes_in_g[tr.archetype] += 1
                if g["game_number"] >= 3:
                    g3p_picks_total += 1
                    if (r["player_id"], cn) in causal_comfort:
                        g3p_comfort += 1
            else:
                opp_char_role[cn] = rl

        if our_archetypes_in_g:
            archetype_counts[our_archetypes_in_g.most_common(1)[0][0]] += 1

        if len(da) == 20:
            t_targets = g.get("pregame_target_sets", {}).get(tid, set())
            bans_da = [s for s in da if s["type"] == "ban"]
            picks_da = [s for s in da if s["type"] == "pick"]
            for step in bans_da[:6]:
                if step["team_id"] == tid:
                    p1_bans_total += 1
                    b_ch = step["character_name"]
                    if b_ch in t_targets:
                        p1_target_bans += 1
                    if b_ch in patch_ops:
                        p1_meta_bans += 1

            our_p1_picks = [s for s in picks_da[:6] if s["team_id"] == tid]
            for s in our_p1_picks[:2]:
                rl = our_char_role.get(s["character_name"], "")
                if rl:
                    early_blind_roles[rl] += 1

            our_p1_champs = [s["character_name"] for s in our_p1_picks]
            our_p1_roles = {our_char_role.get(c, "") for c in our_p1_champs} - {""}
            our_p1_dive = sum(1 for c in our_p1_champs if get_champ_trait(c).engage >= 2 or get_champ_trait(c).archetype == "dive")
            our_p1_poke_immobile = sum(
                1 for c in our_p1_champs if get_champ_trait(c).range_poke >= 2 and get_champ_trait(c).frontline == 0
            )
            opp_locked_p1_roles = {
                opp_char_role.get(s["character_name"], "")
                for s in picks_da[:6]
                if s["team_id"] != tid
            } - {""}
            opp_open_p2_roles = set(ROLES) - opp_locked_p1_roles

            for step in bans_da[6:10]:
                if step["team_id"] == tid:
                    p2_bans_total += 1
                    b_ch = step["character_name"]
                    b_tr = get_champ_trait(b_ch)
                    b_pri_roles = set(b_tr.prior_roles[:2])
                    # True Self-Protect ban: removes a counter-threat to our ALREADY-LOCKED Phase-1
                    # champions (via setup-ban tell, direct open-lane counter to our locked P1 role,
                    # anti-dive peel check vs our dive P1, or hard-engage threat vs our poke/immobile P1).
                    tell = SETUP_BAN_TELLS.get(b_ch)
                    protects_via_tell = bool(
                        tell and any(c in (tell.get("watch_picks") or ()) for c in our_p1_champs)
                    )
                    mirrors_locked_p1_role = bool(b_pri_roles & opp_open_p2_roles & our_p1_roles)
                    protects_comp_shape = (
                        (our_p1_dive >= 2 and b_tr.peel >= 2)
                        or (our_p1_poke_immobile >= 2 and b_tr.engage >= 3)
                    )
                    if protects_via_tell or protects_comp_shape or (mirrors_locked_p1_role and not (b_pri_roles & (opp_open_p2_roles - our_p1_roles))):
                        p2_self_protect_bans += 1
                    elif b_pri_roles & opp_open_p2_roles:
                        p2_role_pinch_bans += 1
                    else:
                        p2_self_protect_bans += 1

            our_p2_picks = [s for s in picks_da[6:10] if s["team_id"] == tid]
            if our_p2_picks:
                last_rl = our_char_role.get(our_p2_picks[-1]["character_name"], "")
                if last_rl:
                    late_counter_roles[last_rl] += 1

    for _sid, sgames in by_ser.items():
        sgames_sorted = sorted(sgames, key=lambda x: x["game_number"])
        g1_arch = None
        for idx_sg, sg in enumerate(sgames_sorted):
            archs = Counter(
                get_champ_trait(r["character_name"]).archetype
                for r in sg["roster"]
                if r["team_id"] == tid
            )
            cur_arch = archs.most_common(1)[0][0] if archs else "skirmish"
            if sg["game_number"] <= 2 and g1_arch is None:
                g1_arch = cur_arch
            elif sg["game_number"] >= 3 and g1_arch is not None:
                g3p_total += 1
                if cur_arch != g1_arch:
                    g3p_pivots += 1

            if idx_sg > 0 and sg["started_at"] >= "2026-01-01":
                prev_g = sgames_sorted[idx_sg - 1]
                if prev_g["winner_team_id"] and prev_g["winner_team_id"] != tid:
                    fs_opportunities += 1
                    m_sg = sg["macro"][tid]
                    if m_sg["map_side"] == "blue":
                        fs_chose_blue += 1
                    if m_sg["is_first_pick"]:
                        fs_chose_fp += 1

    eb_tot = max(1, sum(early_blind_roles.values()))
    lc_tot = max(1, sum(late_counter_roles.values()))
    arch_tot = max(1, sum(archetype_counts.values()))

    return {
        "sample_games": len(slice_games),
        "phase1_target_ban_rate": round(p1_target_bans / max(1, p1_bans_total), 3) if p1_bans_total else None,
        "phase1_meta_ban_rate": round(p1_meta_bans / max(1, p1_bans_total), 3) if p1_bans_total else None,
        "phase1_bans_n": p1_bans_total,
        "phase2_role_pinch_rate": round(p2_role_pinch_bans / max(1, p2_bans_total), 3) if p2_bans_total else None,
        "phase2_self_protect_rate": round(p2_self_protect_bans / max(1, p2_bans_total), 3) if p2_bans_total else None,
        "phase2_bans_n": p2_bans_total,
        "first_selection_2026": {
            "post_loss_opportunities": fs_opportunities,
            "chose_blue_side_rate": round(fs_chose_blue / fs_opportunities, 3) if fs_opportunities > 0 else None,
            "retained_first_pick_rate": round(fs_chose_fp / fs_opportunities, 3) if fs_opportunities > 0 else None,
            "red_side_first_pick_rate": round(red_fp_2026_k / red_2026_n, 3) if red_2026_n > 0 else None,
            "red_side_2026_n": red_2026_n,
        },
        "early_blind_role_shares": {r: round(early_blind_roles[r] / eb_tot, 3) for r in ROLES},
        "counter_pick_role_shares": {r: round(late_counter_roles[r] / lc_tot, 3) for r in ROLES},
        "player_comfort_pick_rate": round(comfort_picks / max(1, total_dna_picks), 3) if total_dna_picks else None,
        "patch_meta_pick_rate": round(meta_picks / max(1, total_dna_picks), 3) if total_dna_picks else None,
        "preferred_archetypes": [
            {"archetype": a, "share": round(c / arch_tot, 3), "games": c}
            for a, c in archetype_counts.most_common(4)
        ],
        "fearless_g3_plus": {
            "games": g3p_total,
            "archetype_pivot_rate": round(g3p_pivots / g3p_total, 3) if g3p_total > 0 else None,
            "comfort_retention_rate": round(g3p_comfort / g3p_picks_total, 3) if g3p_picks_total > 0 else None,
        },
    }


def build_team_dossiers_and_dna(corpus: IngestedCorpus) -> dict[str, Any]:
    """
    Build Championship V3 aggregate team dossiers:
      - Tier-1 vs Tier-2 (Promotion/Academy) separation for global meta & baselines
      - Team-capped (<=15% per team) Tier-1 2026 Active Patch Meta (no C9/Promotion hijack!)
      - Smart starter detection + split-departed former_players + starter-scoped protect_our_picks
      - Honest pro player telemetry (Control Wards, Wards Cleared/m, Solo Kills/Deaths — ZERO PvE DMG%!)
      - Real 2D Jungle Pathing, Baron Power Play, Closeout/Comeback, 2-Player Kill-Assist Synergy Network
      - Head-to-Head Matchup History (`h2h_by_opp`) & Fearless G1-2 vs G3-5 Shift
      - Compact `explorer_all_time` keeping total `web/public/data/` strictly `< 4.0 MB` (`NFR-02`)!
    """
    all_games = corpus.games
    if not all_games:
        return {}

    ref_dt = max(parse_iso_utc(g["started_at"]) for g in all_games)
    all_patches_sorted = sorted({g["patch"] for g in all_games if g["patch"]}, key=parse_patch_tuple)

    # Pre-classify team tier ("tier1" vs "tier2")
    team_tier_map: dict[str, str] = {}
    for tid, tm in corpus.teams.items():
        evs = [e.strip() for e in (tm.get("events") or "").split(";") if e.strip()]
        team_tier_map[tid] = classify_team_tier(evs, tm.get("name", ""))

    # 1. Contemporaneous patch-window top 15 OPs (Tier-1 games only — excludes Promotion & Tier-2 guest teams!)
    games_by_patch: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in all_games:
        if (
            not is_promotion_event(g.get("event", ""))
            and team_tier_map.get(g["team1_id"]) == "tier1"
            and team_tier_map.get(g["team2_id"]) == "tier1"
        ):
            games_by_patch[g["patch"]].append(g)

    contemp_patch_ops: dict[str, set[str]] = {}
    for idx_p, pch in enumerate(all_patches_sorted):
        win_games = list(games_by_patch[pch])
        major = parse_patch_tuple(pch)[0]
        # Strictly causal window: only current & earlier patches in the same season (zero future-patch lookahead)
        radius = 1
        while len(win_games) < 40 and radius <= 6:
            j = idx_p - radius
            if j >= 0:
                cand_p = all_patches_sorted[j]
                if parse_patch_tuple(cand_p)[0] == major:
                    win_games.extend(games_by_patch[cand_p])
            radius += 1
        pres_c: Counter[str] = Counter()
        for wg in win_games:
            seen_g: set[str] = set()
            for da in wg["draft_actions"]:
                cn = da["character_name"]
                if cn and cn not in seen_g:
                    pres_c[cn] += 1
                    seen_g.add(cn)
        contemp_patch_ops[pch] = {cn for cn, _ in pres_c.most_common(15)}

    # 2. Team-Capped Tier-1 2026 Active Patch Meta Window (80 latest Tier-1 2026 games — matching
    # OnlineDraftHistory.meta_window_games = 80 — max 15% per team! Also expose exact latest 3 patches
    # honestly so UI never misrepresents a rolling multi-patch window as single-patch v16.17.)
    tier1_2026_games = [
        g
        for g in all_games
        if g["started_at"] >= "2026-01-01"
        and not is_promotion_event(g.get("event", ""))
        and team_tier_map.get(g["team1_id"], "tier1") == "tier1"
        and team_tier_map.get(g["team2_id"], "tier1") == "tier1"
    ]
    meta_pool = tier1_2026_games[-80:] if len(tier1_2026_games) >= 40 else all_games[-80:]
    active_patch_window = sorted({g["patch"] for g in meta_pool if g["patch"]}, key=parse_patch_tuple)
    tier1_2026_patches = sorted(
        {g["patch"] for g in tier1_2026_games if g["patch"]}, key=parse_patch_tuple
    )
    latest_3_patches = tier1_2026_patches[-3:] if tier1_2026_patches else active_patch_window[-3:]
    latest_3_patch_games = sum(1 for g in tier1_2026_games if g.get("patch") in latest_3_patches)
    meta_window_note = (
        f"Rolling {len(meta_pool)}-game Tier-1 window (v{active_patch_window[0]}–v{active_patch_window[-1]}); "
        f"latest 3 patches (v{latest_3_patches[0]}–v{latest_3_patches[-1]}) contain {latest_3_patch_games} Tier-1 games."
        if active_patch_window and latest_3_patches
        else ""
    )

    team_app_in_pool: Counter[str] = Counter()
    for g in meta_pool:
        team_app_in_pool[g["team1_id"]] += 1
        team_app_in_pool[g["team2_id"]] += 1

    # Cap any single team's influence at <= 15% of total games so C9's Split 3 playoffs can't hijack global meta,
    # and apply the exact V4.4 2025-H2 selected exponential recency half-life (20 Tier-1 games) for zero train-serve skew.
    max_team_cap = max(8.0, len(meta_pool) * 0.15)
    meta_pool_len = len(meta_pool)
    patch_pick_w: dict[str, float] = defaultdict(float)
    patch_ban_w: dict[str, float] = defaultdict(float)
    patch_pres_w: dict[str, float] = defaultdict(float)
    patch_fp1_w: dict[str, float] = defaultdict(float)
    patch_total_w = 0.0
    for idx_m, g in enumerate(meta_pool):
        w1 = min(1.0, max_team_cap / max(1, team_app_in_pool[g["team1_id"]]))
        w2 = min(1.0, max_team_cap / max(1, team_app_in_pool[g["team2_id"]]))
        rec_w = 0.5 ** (((meta_pool_len - 1) - idx_m) / 20.0)
        gw = rec_w * 0.5 * (w1 + w2)
        patch_total_w += gw
        seen_p: set[str] = set()
        seen_b: set[str] = set()
        for r in g["roster"]:
            if r["character_name"]:
                seen_p.add(r["character_name"])
        for da in g["draft_actions"]:
            if da["type"] == "ban" and da["character_name"]:
                seen_b.add(da["character_name"])
            elif da["type"] == "pick" and da["seq"] == 7 and da["character_name"]:
                patch_fp1_w[da["character_name"]] += gw
        for cn in seen_p:
            patch_pick_w[cn] += gw
        for cn in seen_b:
            patch_ban_w[cn] += gw
        for cn in seen_p | seen_b:
            patch_pres_w[cn] += gw

    patch_presence: dict[str, float] = {}
    patch_pick_rate_tier1: dict[str, float] = {}
    patch_ban_rate_tier1: dict[str, float] = {}
    patch_fp1_rate_tier1: dict[str, float] = {}
    for cn in corpus.characters:
        patch_presence[cn] = round(min(1.0, patch_pres_w[cn] / max(1e-6, patch_total_w)), 4)
        patch_pick_rate_tier1[cn] = round(min(1.0, patch_pick_w[cn] / max(1e-6, patch_total_w)), 4)
        patch_ban_rate_tier1[cn] = round(min(1.0, patch_ban_w[cn] / max(1e-6, patch_total_w)), 4)
        patch_fp1_rate_tier1[cn] = round(min(1.0, patch_fp1_w[cn] / max(1e-6, patch_total_w)), 4)

    # 3. Global champion roles, running causal comfort, & per-era macro baselines (Tier-1!)
    global_champ_roles: dict[str, Counter[str]] = defaultdict(Counter)
    era_p1_pick_counts: dict[str, Counter[str]] = defaultdict(Counter)
    era_ban_against_counts: dict[str, Counter[str]] = defaultdict(Counter)
    era_clean20_team_sides: Counter[str] = Counter()

    running_player_champ_games: dict[tuple[str, str], int] = Counter()
    running_player_total_games: Counter[str] = Counter()
    team_games_map: dict[str, list[dict[str, Any]]] = defaultdict(list)

    lg_totals_era: dict[str, Counter[str]] = defaultdict(Counter)
    lg_hits_era: dict[str, Counter[str]] = defaultdict(Counter)
    lg_vis_era: dict[str, list[float]] = defaultdict(list)
    lg_fwd_era: dict[str, list[float]] = defaultdict(list)
    fs_2026_counts: Counter[str] = Counter()

    for g in all_games:
        is_26 = g["started_at"] >= "2026-01-01"
        is_t1_game = (
            not is_promotion_event(g.get("event", ""))
            and team_tier_map.get(g["team1_id"], "tier1") == "tier1"
            and team_tier_map.get(g["team2_id"], "tier1") == "tier1"
        )
        t1, t2 = g["team1_id"], g["team2_id"]
        roster_by_team: dict[str, list[dict[str, Any]]] = {t1: [], t2: []}
        for r in g["roster"]:
            cn = r["character_name"]
            rl = r.get("role", "")
            if cn and rl:
                global_champ_roles[cn][rl] += 1
            if r["team_id"] in roster_by_team:
                roster_by_team[r["team_id"]].append(r)

        if len(g["draft_actions"]) == 20 and is_t1_game:
            era_keys = ("all", "2026") if is_26 else ("all", "2025")
            for ek in era_keys:
                era_clean20_team_sides[ek] += 2
            bans_g = [s for s in g["draft_actions"] if s["type"] == "ban"]
            picks_g = [s for s in g["draft_actions"] if s["type"] == "pick"]
            for s in picks_g[:6]:
                if s["character_name"]:
                    for ek in era_keys:
                        era_p1_pick_counts[ek][s["character_name"]] += 1
            for s in bans_g[:6]:
                if s["character_name"]:
                    for ek in era_keys:
                        era_ban_against_counts[ek][s["character_name"]] += 1

        # Strictly causal pregame comfort & opponent target sets (ZERO look-ahead!)
        pregame_player_comfort: set[tuple[str, str]] = set()
        opp_comfort_champs: dict[str, set[str]] = {t1: set(), t2: set()}
        for tid_self, tid_opp in ((t1, t2), (t2, t1)):
            for r in roster_by_team[tid_self]:
                pid = r["player_id"]
                cn = r["character_name"]
                if running_player_champ_games[(pid, cn)] >= 2:
                    pregame_player_comfort.add((pid, cn))
            for r in roster_by_team[tid_opp]:
                pid = r["player_id"]
                p_tot = running_player_total_games[pid]
                for cn_cand in corpus.characters:
                    cg = running_player_champ_games[(pid, cn_cand)]
                    if cg >= 3 or (p_tot >= 4 and cg / max(1, p_tot) >= 0.22):
                        opp_comfort_champs[tid_self].add(cn_cand)
        g["pregame_player_comfort"] = pregame_player_comfort
        g["pregame_target_sets"] = opp_comfort_champs

        team_games_map[t1].append(g)
        team_games_map[t2].append(g)

        if is_t1_game:
            for tid in (t1, t2):
                m = g["macro"][tid]
                era_keys = ("all", "2026") if is_26 else ("all", "2025")
                for ek in era_keys:
                    lt = lg_totals_era[ek]
                    lh = lg_hits_era[ek]
                    lt["games"] += 1
                    for flg in (
                        "first_blood",
                        "first_grubs",
                        "first_dragon",
                        "first_turret",
                        "dragon_soul",
                        "herald",
                        "lane_swap",
                    ):
                        if m.get(flg):
                            lh[flg] += 1
                    if m["jungle_start"] in ("top", "bot"):
                        lt["j_start"] += 1
                        if m["jungle_start"] == "top":
                            lh["j_start_top"] += 1
                    if m["first_gank_lane"] != "none":
                        lt["f_gank"] += 1
                        lh[f"gank_{m['first_gank_lane']}"] += 1
                    if m.get("vision_per_min") and m["vision_per_min"] > 0:
                        lg_vis_era[ek].append(float(m["vision_per_min"]))
                    if m.get("forward_pct") and m["forward_pct"] > 0:
                        lg_fwd_era[ek].append(float(m["forward_pct"]))

                if is_26:
                    cell_k = f"{m['map_side']}_{'fp' if m['is_first_pick'] else 'sp'}"
                    fs_2026_counts[f"{cell_k}_n"] += 1
                    if m["won"]:
                        fs_2026_counts[f"{cell_k}_w"] += 1
                    fs_2026_counts[f"{m['map_side']}_n"] += 1
                    if m["won"]:
                        fs_2026_counts[f"{m['map_side']}_w"] += 1
                    fp_tag = "fp" if m["is_first_pick"] else "sp"
                    fs_2026_counts[f"{fp_tag}_n"] += 1
                    if m["won"]:
                        fs_2026_counts[f"{fp_tag}_w"] += 1

        for r in g["roster"]:
            running_player_champ_games[(r["player_id"], r["character_name"])] += 1
            running_player_total_games[r["player_id"]] += 1

    global_flex_champs: set[str] = set()
    global_role_probs: dict[str, dict[str, float]] = {}
    for cn in corpus.characters:
        cnt = global_champ_roles[cn]
        tot = sum(cnt.values())
        trait = get_champ_trait(cn)
        if tot >= 5:
            probs = {r: round(cnt[r] / tot, 3) for r in ROLES}
            viable_roles = [r for r, sh in probs.items() if sh >= 0.12 and cnt[r] >= 3]
            if len(viable_roles) >= 2:
                global_flex_champs.add(cn)
        else:
            pri = trait.prior_roles
            probs = {r: (round(1.0 / len(pri), 3) if r in pri else 0.0) for r in ROLES}
            if len(pri) >= 2:
                global_flex_champs.add(cn)
        global_role_probs[cn] = probs

    def _build_macro_baselines(era_key: str) -> dict[str, float]:
        tot_map = lg_totals_era[era_key]
        hit_map = lg_hits_era[era_key]
        vis = lg_vis_era[era_key]
        fwd = lg_fwd_era[era_key]
        return {
            "first_blood": round(hit_map["first_blood"] / max(1, tot_map["games"]), 4),
            "first_grubs": round(hit_map["first_grubs"] / max(1, tot_map["games"]), 4),
            "first_dragon": round(hit_map["first_dragon"] / max(1, tot_map["games"]), 4),
            "first_turret": round(hit_map["first_turret"] / max(1, tot_map["games"]), 4),
            "dragon_soul": round(hit_map["dragon_soul"] / max(1, tot_map["games"]), 4),
            "herald": round(hit_map["herald"] / max(1, tot_map["games"]), 4),
            "lane_swap": round(hit_map["lane_swap"] / max(1, tot_map["games"]), 4),
            "jungle_start_top": round(hit_map["j_start_top"] / max(1, tot_map["j_start"]), 4),
            "gank_top": round(hit_map["gank_top"] / max(1, tot_map["f_gank"]), 4),
            "gank_mid": round(hit_map["gank_mid"] / max(1, tot_map["f_gank"]), 4),
            "gank_bot": round(hit_map["gank_bot"] / max(1, tot_map["f_gank"]), 4),
            "vision_per_min": round(sum(vis) / max(1, len(vis)), 2),
            "forward_pct": round(sum(fwd) / max(1, len(fwd)), 1),
            "red_fp_2026": round(
                fs_2026_counts["red_fp_n"] / max(1, fs_2026_counts["red_n"]), 4
            ),
        }

    league_baselines_by_era: dict[str, dict[str, float]] = {
        "2026": _build_macro_baselines("2026"),
        "2025": _build_macro_baselines("2025"),
        "all": _build_macro_baselines("all"),
    }

    def _fs_cell(prefix: str) -> dict[str, Any]:
        cell_n = fs_2026_counts[f"{prefix}_n"]
        cell_w = fs_2026_counts[f"{prefix}_w"]
        return {
            "wins": cell_w,
            "games": cell_n,
            "wr": round(cell_w / max(1, cell_n), 4),
            "wilson_90": list(wilson_interval_90(cell_w, cell_n)),
        }

    empirical_2026_first_selection = {
        "total_2026_games": fs_2026_counts["blue_n"],
        "blue": _fs_cell("blue"),
        "red": _fs_cell("red"),
        "fp": _fs_cell("fp"),
        "sp": _fs_cell("sp"),
        "blue_fp": _fs_cell("blue_fp"),
        "blue_sp": _fs_cell("blue_sp"),
        "red_fp": _fs_cell("red_fp"),
        "red_sp": _fs_cell("red_sp"),
        "red_fp_share": round(fs_2026_counts["red_fp_n"] / max(1, fs_2026_counts["red_n"]), 4),
    }

    series_games_all: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in all_games:
        series_games_all[g["series_id"]].append(g)
    burned_before_game: dict[str, set[str]] = {}
    for _sid, sg_list in series_games_all.items():
        sg_sorted = sorted(sg_list, key=lambda x: x["game_number"])
        acc_b: set[str] = set()
        for sg in sg_sorted:
            burned_before_game[sg["game_id"]] = set(acc_b)
            for r in sg["roster"]:
                if r["character_name"]:
                    acc_b.add(r["character_name"])

    # 4. Build Per-Team Dossiers
    team_dossiers: dict[str, dict[str, Any]] = {}
    dna_baseline_accum: dict[str, dict[str, list[float]]] = {
        "2026": defaultdict(list),
        "2025": defaultdict(list),
        "all": defaultdict(list),
    }
    # Track per-player (date, team_id, event) appearances so intra-event transfers
    # (e.g. Sheo moving from Team Heretics to Shifters in LEC 2026) never linger as active subs on old teams.
    player_team_appearances: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for g in all_games:
        g_day = g["started_at"][:10]
        g_ev = (g.get("event") or "").strip()
        for r in g["roster"]:
            if r.get("player_id") and r.get("team_id"):
                player_team_appearances[r["player_id"]].append((g_day, r["team_id"], g_ev))
    # Canonical latest organization name map across all teams (eliminates stale aliases like
    # "Team BDS", "Isurus Estral", "Team Liquid", "HANJIN BRION", "Leviatán Esports")
    team_name_by_id: dict[str, str] = {}
    for tid_k, tg_k in team_games_map.items():
        meta_nm = (corpus.teams.get(tid_k) or {}).get("name")
        if meta_nm:
            team_name_by_id[tid_k] = meta_nm
        elif tg_k:
            last_g = tg_k[-1]
            team_name_by_id[tid_k] = (
                last_g["team1_name"] if last_g["team1_id"] == tid_k else last_g["team2_name"]
            )
    for tid_m, meta_m in corpus.teams.items():
        if tid_m not in team_name_by_id and meta_m.get("name"):
            team_name_by_id[tid_m] = meta_m["name"]

    for tid, tgames in team_games_map.items():
        if len(tgames) < 4:
            continue
        tmeta = corpus.teams.get(tid, {})
        tname = tmeta.get("name") or (
            tgames[-1]["team1_name"] if tgames[-1]["team1_id"] == tid else tgames[-1]["team2_name"]
        )
        team_events_list = [e.strip() for e in (tmeta.get("events") or "").split(";") if e.strip()]
        tier = classify_team_tier(team_events_list, tname)

        games_2026 = [g for g in tgames if g["started_at"] >= "2026-01-01"]
        has_2026 = len(games_2026) >= 6 or (
            len(games_2026) > 0 and len(games_2026) == len(tgames)
        )
        active_era_games = games_2026 if has_2026 else tgames
        active_era_key = "2026" if has_2026 else "2025"
        active_era_label = "2026" if has_2026 else "2025"
        era_baselines = league_baselines_by_era[active_era_key]

        # Coaching Regimes
        regimes_seen: dict[str, dict[str, Any]] = {}
        regime_games_map: dict[str, list[dict[str, Any]]] = defaultdict(list)
        game_regime_ids: list[str] = []
        for g in tgames:
            reg: CoachingRegime = resolve_coaching_regime(tname, g["started_at"], g.get("event", ""))
            game_regime_ids.append(reg.regime_id)
            regime_games_map[reg.regime_id].append(g)
            if reg.regime_id not in regimes_seen:
                regimes_seen[reg.regime_id] = {
                    "regime_id": reg.regime_id,
                    "head_coach": reg.head_coach,
                    "assistants": list(reg.assistants),
                    "era_label": reg.era_label,
                    "verified": reg.verified,
                    "notes": reg.notes,
                    "games": 0,
                    "wins": 0,
                    "first_date": g["started_at"][:10],
                    "last_date": g["started_at"][:10],
                }
            rs = regimes_seen[reg.regime_id]
            rs["games"] += 1
            if g["winner_team_id"] == tid:
                rs["wins"] += 1
            rs["last_date"] = max(rs["last_date"], g["started_at"][:10])

        latest_regime_id = game_regime_ids[-1]

        # Compact deduplicated game_log (always canonical latest org names)
        game_idx_map: dict[str, int] = {}
        game_log: list[list[Any]] = []
        for idx_gl, g in enumerate(tgames):
            game_idx_map[g["game_id"]] = idx_gl
            m_gl = g["macro"][tid]
            oid_gl = g["team2_id"] if g["team1_id"] == tid else g["team1_id"]
            raw_opp_nm = g["team2_name"] if g["team1_id"] == tid else g["team1_name"]
            opp_nm = team_name_by_id.get(oid_gl) or raw_opp_nm
            game_log.append(
                [
                    g["started_at"][:10],
                    g["patch"],
                    opp_nm,
                    "B" if m_gl["map_side"] == "blue" else "R",
                    1 if m_gl["is_first_pick"] else 0,
                    1 if m_gl["won"] else 0,
                    int(g["game_number"]),
                    m_gl.get("gd14"),
                ]
            )

        # Smart Roster Tracking (last-5 + last-15 recency + inactivity gap catches real mid-split transfers
        # like TH Daglas, Shifters Sheo, SR Zeyzal, DIG Denathor, ISG Zamudo while protecting against
        # 2-3 game emergency subs like Rogue Trick vs JeongHoon AND separating departed APA/Zven!)
        role_players_active: dict[str, dict[str, dict[str, Any]]] = {r: {} for r in ROLES}
        role_players_all: dict[str, dict[str, dict[str, Any]]] = {r: {} for r in ROLES}
        recent_5_gids = {g["game_id"] for g in active_era_games[-5:]}
        recent_10_gids = {g["game_id"] for g in active_era_games[-10:]}
        recent_15_gids = {g["game_id"] for g in active_era_games[-15:]}
        era_last_dt = parse_iso_utc(active_era_games[-1]["started_at"]) if active_era_games else parse_iso_utc("2025-01-01T00:00:00Z")
        team_champ_roles: dict[str, Counter[str]] = defaultdict(Counter)

        def _accum_roster(
            target_map: dict[str, dict[str, dict[str, Any]]],
            glist: list[dict[str, Any]],
            record_team_roles: bool,
        ) -> None:
            for rg in glist:
                rg_idx = game_idx_map[rg["game_id"]]
                rg_won = rg["winner_team_id"] == tid
                in_rec5 = rg["game_id"] in recent_5_gids
                in_rec10 = rg["game_id"] in recent_10_gids
                in_rec15 = rg["game_id"] in recent_15_gids
                rg_macro = rg["macro"][tid]
                gd14_r = rg_macro.get("gd14_by_role") or {}
                xpd14_r = rg_macro.get("xpd14_by_role") or {}
                rg_pbox = rg.get("player_box") or {}
                dur_min = (
                    max(1.0, (rg.get("duration_sec") or 0) / 60.0)
                    if (rg.get("duration_sec") or 0) > 300
                    else None
                )

                # True same-role Blind (`my_pick_seq < opp_lane_pick_seq`) vs Counter (`my_pick_seq > opp_lane_pick_seq`)
                blind_roles_g: set[str] = set()
                counter_roles_g: set[str] = set()
                rg_da = rg.get("draft_actions") or ()
                if len(rg_da) == 20:
                    seq_by_tc: dict[tuple[str, str], int] = {}
                    for da_idx, act in enumerate(rg_da):
                        if act["type"] == "pick" and act.get("character_name"):
                            seq_by_tc[(act["team_id"], act["character_name"])] = da_idx
                    my_role_seq: dict[str, int] = {}
                    opp_role_seq: dict[str, int] = {}
                    for r_entry in rg["roster"]:
                        rl_e = r_entry.get("role", "")
                        if rl_e not in ROLES:
                            continue
                        sq = seq_by_tc.get((r_entry["team_id"], r_entry["character_name"]))
                        if sq is None:
                            continue
                        if r_entry["team_id"] == tid:
                            my_role_seq[rl_e] = sq
                        else:
                            opp_role_seq[rl_e] = sq
                    for rl_e, my_sq in my_role_seq.items():
                        opp_sq = opp_role_seq.get(rl_e)
                        if opp_sq is not None:
                            if my_sq < opp_sq:
                                blind_roles_g.add(rl_e)
                            else:
                                counter_roles_g.add(rl_e)

                fb_pids: set[str] = set()
                ek_list = rg.get("early_kills") or ()
                if ek_list:
                    fb_ev = next((ev_k for ev_k in ek_list if ev_k.get("first_blood")), ek_list[0])
                    if fb_ev.get("killer_id"):
                        fb_pids.add(fb_ev["killer_id"])
                    for ap in fb_ev.get("assisters") or ():
                        fb_pids.add(ap)

                for rr in rg["roster"]:
                    if rr["team_id"] != tid:
                        continue
                    r_role = rr.get("role", "")
                    if r_role not in ROLES:
                        continue
                    r_pid = rr["player_id"]
                    pname = rr["player_name"]
                    r_cn = rr["character_name"]
                    if record_team_roles:
                        team_champ_roles[r_cn][r_role] += 1
                    ph = target_map[r_role].get(r_pid)
                    if ph is None:
                        ph = {
                            "player_id": r_pid,
                            "player_name": pname,
                            "role": r_role,
                            "games": 0,
                            "rec5_games": 0,
                            "rec15_games": 0,
                            "wins": 0,
                            "kills": 0,
                            "deaths": 0,
                            "assists": 0,
                            "solo_kills": 0,
                            "solo_deaths": 0,
                            "early_deaths_14m": 0,
                            "fb_parts": 0,
                            "p1_blind_g": 0,
                            "p2_counter_g": 0,
                            "draft20_g": 0,
                            "first_seen": rg["started_at"][:10],
                            "last_seen": rg["started_at"][:10],
                            "events": set(),
                            "champ_counts": Counter(),
                            "champ_wins": Counter(),
                            "champ_kills": Counter(),
                            "champ_deaths": Counter(),
                            "champ_assists": Counter(),
                            "champ_p1": Counter(),
                            "champ_p2": Counter(),
                            "champ_gd14": defaultdict(list),
                            "champ_kp": defaultdict(list),
                            "champ_receipts": defaultdict(list),
                            "recent_counts": Counter(),
                            "recent_wins": Counter(),
                            "gd14_list": [],
                            "xpd14_list": [],
                            "gpm_list": [],
                            "gold_pct_list": [],
                            "cs_m_list": [],
                            "cw_list": [],
                            "wc_m_list": [],
                            "vis_list": [],
                            "kp_list": [],
                            "fwd_list": [],
                        }
                        target_map[r_role][r_pid] = ph
                    ph["games"] += 1
                    if in_rec5:
                        ph["rec5_games"] += 1
                    if in_rec15:
                        ph["rec15_games"] += 1
                    if rg_won:
                        ph["wins"] += 1
                    ph["last_seen"] = max(ph["last_seen"], rg["started_at"][:10])
                    if rg.get("event"):
                        ph["events"].add(rg["event"])
                    ph["champ_counts"][r_cn] += 1
                    if rg_won:
                        ph["champ_wins"][r_cn] += 1
                    ph["champ_receipts"][r_cn].append(rg_idx)
                    if r_pid in fb_pids:
                        ph["fb_parts"] += 1
                    if len(rg_da) == 20:
                        ph["draft20_g"] += 1
                        if r_role in blind_roles_g:
                            ph["p1_blind_g"] += 1
                            ph["champ_p1"][r_cn] += 1
                        elif r_role in counter_roles_g:
                            ph["p2_counter_g"] += 1
                            ph["champ_p2"][r_cn] += 1
                    if r_role in gd14_r:
                        ph["gd14_list"].append(float(gd14_r[r_role]))
                        ph["champ_gd14"][r_cn].append(float(gd14_r[r_role]))
                    if r_role in xpd14_r:
                        ph["xpd14_list"].append(float(xpd14_r[r_role]))
                    pb = rg_pbox.get(r_pid) or {}
                    if pb:
                        ph["kills"] += int(pb.get("kills") or 0)
                        ph["deaths"] += int(pb.get("deaths") or 0)
                        ph["assists"] += int(pb.get("assists") or 0)
                        ph["solo_kills"] += int(pb.get("solo_kills") or 0)
                        ph["solo_deaths"] += int(pb.get("solo_deaths") or 0)
                        ph["early_deaths_14m"] += int(pb.get("early_deaths_14m") or 0)
                        ph["champ_kills"][r_cn] += int(pb.get("kills") or 0)
                        ph["champ_deaths"][r_cn] += int(pb.get("deaths") or 0)
                        ph["champ_assists"][r_cn] += int(pb.get("assists") or 0)
                    if pb:
                        has_box_stats = (pb.get("gpm") is not None and pb["gpm"] > 0) or (pb.get("net_worth") or 0) > 0
                        if pb.get("gpm") is not None and pb["gpm"] > 0:
                            ph["gpm_list"].append(float(pb["gpm"]))
                        if pb.get("gold_pct") is not None and pb["gold_pct"] > 0:
                            ph["gold_pct_list"].append(float(pb["gold_pct"]))
                        if has_box_stats and pb.get("cs") is not None and dur_min:
                            ph["cs_m_list"].append(float(pb["cs"]) / dur_min)
                        if has_box_stats and pb.get("control_wards") is not None:
                            ph["cw_list"].append(float(pb["control_wards"]))
                        if has_box_stats and pb.get("wards_cleared") is not None and dur_min:
                            ph["wc_m_list"].append(float(pb["wards_cleared"]) / dur_min)
                        if has_box_stats and pb.get("vision_per_min") is not None:
                            ph["vis_list"].append(float(pb["vision_per_min"]))
                        if has_box_stats and pb.get("kp") is not None:
                            ph["kp_list"].append(float(pb["kp"]))
                            ph["champ_kp"][r_cn].append(float(pb["kp"]))
                        if has_box_stats and pb.get("forward_pct") is not None and pb["forward_pct"] > 0:
                            ph["fwd_list"].append(float(pb["forward_pct"]))
                    if in_rec10:
                        ph["recent_counts"][r_cn] += 1
                        if rg_won:
                            ph["recent_wins"][r_cn] += 1

        _accum_roster(role_players_active, active_era_games, record_team_roles=True)
        _accum_roster(role_players_all, tgames, record_team_roles=False)

        def _format_player(p_cand: dict[str, Any], p_rl: str, is_starter: bool) -> dict[str, Any]:
            pool_entries = []
            # Export 100% of every starter's and substitute's played champions (games >= 1)
            # with zero silent truncation so Live Draft, MCP, and Fearless Cliff never mislabel
            # real 2-0 stage picks as "0g · Meta Reach" or undercount comfort pools!
            for p_idx, (p_cn, p_cg) in enumerate(p_cand["champ_counts"].most_common()):
                rec_limit = 2 if (is_starter and p_idx < 5) else 0
                cw = p_cand["champ_wins"][p_cn]
                rc_g = p_cand["recent_counts"][p_cn]
                rc_w = p_cand["recent_wins"][p_cn]
                hot_streak = (rc_g >= 3 and rc_w / rc_g >= 0.66) or (
                    rc_g >= 2 and rc_g == rc_w and p_cg <= 4
                )
                g_prob = global_role_probs.get(p_cn, {}).get(p_rl, 0.0)
                pocket_flex = p_cg >= 2 and g_prob < 0.12
                cgd = p_cand["champ_gd14"].get(p_cn, [])
                ckp = p_cand["champ_kp"].get(p_cn, [])
                ck_tot = p_cand["champ_kills"][p_cn]
                cd_tot = p_cand["champ_deaths"][p_cn]
                ca_tot = p_cand["champ_assists"][p_cn]
                c_kda = round((ck_tot + ca_tot) / max(1, cd_tot), 2) if (ck_tot + cd_tot + ca_tot) > 0 else None
                entry_obj: dict[str, Any] = {
                    "champion": p_cn,
                    "games": p_cg,
                    "wins": cw,
                    "raw_wr": round(cw / p_cg, 3),
                    "eb_wr": eb_shrink(cw, p_cg, 0.50, kappa=5.0),
                    "wilson_90": list(wilson_interval_90(cw, p_cg)),
                    "avg_gd14": int(round(sum(cgd) / len(cgd))) if cgd else None,
                    "recent_games": rc_g,
                    "recent_wins": rc_w,
                    "hot_streak": hot_streak,
                    "pocket_flex": pocket_flex,
                    "tier": "comfort" if p_cg >= 3 else ("familiar" if p_cg == 2 else "pocket"),
                }
                if c_kda is not None:
                    entry_obj["avg_kda"] = c_kda
                if ckp:
                    entry_obj["avg_kp"] = round(sum(ckp) / len(ckp), 1)
                if p_cand["champ_p1"][p_cn] > 0:
                    entry_obj["blind_p1"] = p_cand["champ_p1"][p_cn]
                if p_cand["champ_p2"][p_cn] > 0:
                    entry_obj["counter_p2"] = p_cand["champ_p2"][p_cn]
                if rec_limit > 0 and p_cand["champ_receipts"][p_cn]:
                    entry_obj["receipt_ids"] = p_cand["champ_receipts"][p_cn][-rec_limit:][::-1]
                pool_entries.append(entry_obj)
            gn = max(1, p_cand["games"])
            d20 = p_cand["draft20_g"]
            kda_career = (
                round((p_cand["kills"] + p_cand["assists"]) / max(1, p_cand["deaths"]), 2)
                if (p_cand["kills"] + p_cand["deaths"] + p_cand["assists"]) > 0
                else None
            )
            all_comfort_ge3 = sum(1 for _cn, _cg in p_cand["champ_counts"].items() if _cg >= 3)
            all_distinct = len(p_cand["champ_counts"])
            return {
                "player_id": p_cand["player_id"],
                "player_name": p_cand["player_name"],
                "role": p_rl,
                "is_starter": is_starter,
                "games": p_cand["games"],
                "wins": p_cand["wins"],
                "win_rate": round(p_cand["wins"] / gn, 3),
                "avg_gd14": int(round(sum(p_cand["gd14_list"]) / len(p_cand["gd14_list"])))
                if p_cand["gd14_list"]
                else None,
                "avg_xpd14": int(round(sum(p_cand["xpd14_list"]) / len(p_cand["xpd14_list"])))
                if p_cand["xpd14_list"]
                else None,
                "xpd14_n": len(p_cand["xpd14_list"]),
                "avg_gpm": int(round(sum(p_cand["gpm_list"]) / len(p_cand["gpm_list"])))
                if p_cand["gpm_list"]
                else None,
                "avg_gold_pct": round(sum(p_cand["gold_pct_list"]) / len(p_cand["gold_pct_list"]), 1)
                if p_cand["gold_pct_list"]
                else None,
                "avg_cs_per_min": round(sum(p_cand["cs_m_list"]) / len(p_cand["cs_m_list"]), 2)
                if p_cand["cs_m_list"]
                else None,
                "avg_control_wards": round(sum(p_cand["cw_list"]) / len(p_cand["cw_list"]), 1)
                if p_cand["cw_list"]
                else None,
                "avg_wards_cleared_per_min": round(sum(p_cand["wc_m_list"]) / len(p_cand["wc_m_list"]), 2)
                if p_cand["wc_m_list"]
                else None,
                "avg_solo_kills": round(p_cand["solo_kills"] / gn, 2),
                "avg_solo_deaths": round(p_cand["solo_deaths"] / gn, 2),
                "avg_early_deaths_14m": round(p_cand["early_deaths_14m"] / gn, 2),
                "avg_vision_per_min": round(sum(p_cand["vis_list"]) / len(p_cand["vis_list"]), 2)
                if p_cand["vis_list"]
                else None,
                "avg_kp": round(sum(p_cand["kp_list"]) / len(p_cand["kp_list"]), 1)
                if p_cand["kp_list"]
                else None,
                "avg_kda": kda_career,
                "avg_kills": round(p_cand["kills"] / gn, 2),
                "avg_deaths": round(p_cand["deaths"] / gn, 2),
                "avg_assists": round(p_cand["assists"] / gn, 2),
                "avg_forward_pct": round(sum(p_cand["fwd_list"]) / len(p_cand["fwd_list"]), 1)
                if p_cand["fwd_list"]
                else None,
                "fb_part_rate": round(p_cand["fb_parts"] / gn, 3),
                "p1_blind_rate": round(p_cand["p1_blind_g"] / d20, 3) if d20 >= 3 else None,
                "p2_counter_rate": round(p_cand["p2_counter_g"] / d20, 3) if d20 >= 3 else None,
                "first_seen": p_cand["first_seen"],
                "last_seen": p_cand["last_seen"],
                "comfort_count_ge3": all_comfort_ge3,
                "played_distinct": all_distinct,
                "pool": pool_entries,
            }

        active_lineup: dict[str, dict[str, Any]] = {}
        active_substitutes: list[dict[str, Any]] = []
        former_players: list[dict[str, Any]] = []
        active_pids: set[str] = set()

        def _format_former_player(f_cand: dict[str, Any], f_rl: str) -> dict[str, Any]:
            gn = max(1, f_cand["games"])
            return {
                "player_id": f_cand["player_id"],
                "player_name": f_cand["player_name"],
                "role": f_rl,
                "is_starter": False,
                "games": f_cand["games"],
                "wins": f_cand["wins"],
                "win_rate": round(f_cand["wins"] / gn, 3),
                "avg_gd14": None,
                "avg_vision_per_min": None,
                "avg_kp": None,
                "first_seen": f_cand["first_seen"],
                "last_seen": f_cand["last_seen"],
                "comfort_count_ge3": sum(1 for _cn, _cg in f_cand["champ_counts"].items() if _cg >= 3),
                "played_distinct": len(f_cand["champ_counts"]),
                "pool": [
                    {
                        "champion": f_cn,
                        "games": f_cg,
                        "wins": f_cand["champ_wins"][f_cn],
                        "raw_wr": round(f_cand["champ_wins"][f_cn] / f_cg, 3),
                        "eb_wr": eb_shrink(f_cand["champ_wins"][f_cn], f_cg, 0.50, kappa=5.0),
                        "wilson_90": [0.0, 1.0],
                        "avg_gd14": None,
                        "recent_games": 0,
                        "recent_wins": 0,
                        "hot_streak": False,
                        "pocket_flex": False,
                        "tier": "comfort" if f_cg >= 3 else "pocket",
                    }
                    for f_cn, f_cg in f_cand["champ_counts"].most_common(3)
                ],
            }

        # Pass 1: lock the 5 active starters first so a starter with 1–2 off-role games
        # (e.g. Rogue Malrang 27g JGL + 2g SUP, DRX Andil 84g SUP + 1g BOT) never duplicates
        # into `substitutes` or `former_players` on their own team.
        def _days_stale(cand_item: dict[str, Any]) -> int:
            ls = cand_item.get("last_seen") or "2025-01-01"
            return max(0, (era_last_dt - parse_iso_utc(ls + "T00:00:00Z")).days)

        role_sorted_cands: dict[str, list[dict[str, Any]]] = {}
        for rl in ROLES:
            cands = sorted(
                role_players_active[rl].values(),
                key=lambda x: (
                    x["rec5_games"] >= 4,
                    _days_stale(x) <= 21 and x["rec15_games"] >= 6,
                    _days_stale(x) <= 21 and x["rec5_games"] >= 3,
                    x["rec15_games"] >= 4,
                    x["rec5_games"],
                    x["rec15_games"],
                    x["games"],
                    x["last_seen"],
                ),
                reverse=True,
            )
            role_sorted_cands[rl] = cands
            if cands:
                active_lineup[rl] = _format_player(cands[0], rl, is_starter=True)
                active_pids.add(cands[0]["player_id"])

        starter_pids: set[str] = {pl["player_id"] for pl in active_lineup.values()}
        team_event_set = set(team_events_list)
        era_last_day = active_era_games[-1]["started_at"][:10] if active_era_games else "2025-01-01"

        for rl in ROLES:
            for cand in role_sorted_cands[rl][1:]:
                if cand["player_id"] in starter_pids:
                    continue
                cand_pid = cand["player_id"]
                cand_last = cand.get("last_seen") or "2025-01-01"
                cand_events = cand.get("events") or set()
                # Mid-split transfer: played for another team in the EXACT same tournament/split
                # after leaving this team (e.g. Sheo TH -> Shifters in LEC Spring 2026) — always former!
                transferred_same_split = any(
                    app_tid != tid
                    and cand_last < app_day <= era_last_day
                    and app_ev
                    and app_ev in cand_events
                    for app_day, app_tid, app_ev in player_team_appearances.get(cand_pid, ())
                )
                transferred_in_split = any(
                    app_tid != tid
                    and cand_last < app_day <= era_last_day
                    and (not team_event_set or app_ev in team_event_set)
                    for app_day, app_tid, app_ev in player_team_appearances.get(cand_pid, ())
                )
                is_franchise_majority = (
                    len(active_era_games) >= 12
                    and cand["games"] >= 0.70 * len(active_era_games)
                    and _days_stale(cand) <= 75
                )
                if cand["rec15_games"] >= 1 and not transferred_same_split and not transferred_in_split and (
                    _days_stale(cand) <= 45 or is_franchise_majority
                ):
                    active_substitutes.append(_format_player(cand, rl, is_starter=False))
                    active_pids.add(cand_pid)
                else:
                    # Departed earlier-split / transferred starters (e.g., C9 APA/Zven, TH Sheo, Isurus Mireu -> VKS) belong in former_players!
                    former_players.append(_format_former_player(cand, rl))

            for pid_all, cand_all in role_players_all[rl].items():
                if pid_all not in active_pids and pid_all not in starter_pids and not any(
                    fp["player_id"] == pid_all and fp["role"] == rl for fp in former_players
                ):
                    former_players.append(_format_former_player(cand_all, rl))

        former_players.sort(key=lambda x: (x["last_seen"], x["games"]), reverse=True)

        # Team Flex Matrix strictly scoped to active starters (`starter_pids`) so departed players never leak!
        team_champ_roles.clear()
        for rg_fx in active_era_games:
            for rr_fx in rg_fx["roster"]:
                if (
                    rr_fx["team_id"] == tid
                    and rr_fx["player_id"] in starter_pids
                    and rr_fx.get("role") in ROLES
                    and rr_fx.get("character_name")
                ):
                    team_champ_roles[rr_fx["character_name"]][rr_fx["role"]] += 1
        flex_report: list[dict[str, Any]] = []
        for cn, rcnt in team_champ_roles.items():
            tot_c = sum(rcnt.values())
            if tot_c < 3 and cn not in global_flex_champs:
                continue
            top_role, top_n = rcnt.most_common(1)[0]
            dom_share = top_n / tot_c
            is_g_flex = cn in global_flex_champs
            used_roles = {r: rcnt[r] for r in ROLES if rcnt[r] > 0}
            if is_g_flex and tot_c >= 4 and dom_share >= 0.88:
                flex_type = "fake_flex"
            elif len(used_roles) >= 2 and tot_c >= 3:
                flex_type = "verified_roster_flex"
            elif not is_g_flex and len(used_roles) >= 2:
                flex_type = "surprise_flex"
            else:
                continue
            flex_report.append(
                {
                    "champion": cn,
                    "flex_type": flex_type,
                    "dominant_role": top_role,
                    "dominant_share": round(dom_share, 3),
                    "total_games": tot_c,
                    "role_counts": used_roles,
                    "global_roles": {
                        r: p for r, p in global_role_probs.get(cn, {}).items() if p >= 0.08
                    },
                }
            )
        flex_report.sort(key=lambda x: x["total_games"], reverse=True)

        # Strictly Causal Per-Regime Coach DNA (ZERO silent mixing of old coach's games!)
        regimes_dna: dict[str, dict[str, Any]] = {}
        for rid, rg_list in regime_games_map.items():
            regimes_dna[rid] = _compute_dna_metrics_for_slice(tid, rg_list, contemp_patch_ops)

        dna_primary = regimes_dna[latest_regime_id]
        coach_dna = {
            "active_regime": regimes_seen[latest_regime_id],
            "all_regimes": list(regimes_seen.values()),
            "regimes_dna": regimes_dna,
            **dna_primary,
        }

        if len(active_era_games) >= 6 and tier == "tier1":
            dna_era = _compute_dna_metrics_for_slice(tid, active_era_games, contemp_patch_ops)
            for mk in (
                "phase1_target_ban_rate",
                "phase1_meta_ban_rate",
                "phase2_role_pinch_rate",
                "player_comfort_pick_rate",
                "patch_meta_pick_rate",
            ):
                if dna_era.get(mk) is not None:
                    dna_baseline_accum[active_era_key][mk].append(float(dna_era[mk]))
                    dna_baseline_accum["all"][mk].append(float(dna_era[mk]))
            piv = (dna_era.get("fearless_g3_plus") or {}).get("archetype_pivot_rate")
            if piv is not None:
                dna_baseline_accum[active_era_key]["archetype_pivot_rate"].append(float(piv))
                dna_baseline_accum["all"]["archetype_pivot_rate"].append(float(piv))

        # Active-Era Macro Profile + Warding + Baron Power Play + Closeout/Comeback + 2-Player Kill-Assist Synergy Network
        m_counts: Counter[str] = Counter()
        plate_totals: Counter[str] = Counter()
        durations: list[int] = []
        gd14_list: list[float] = []
        vis_list: list[float] = []
        cw_list: list[float] = []
        wc_m_list: list[float] = []
        ol_list: list[float] = []
        bpp_list: list[float] = []
        bpp_n_tot = 0
        closeout_k = closeout_n = 0
        comeback_k = comeback_n = 0
        fwd_list: list[float] = []
        jpath_top_all: List[List[Optional[list]]] = []
        jpath_bot_all: List[List[Optional[list]]] = []

        blue_g = blue_w = red_g = red_w = fp_g = fp_w = sp_g = sp_w = 0
        jungler_macro: dict[str, Counter[str]] = defaultdict(Counter)
        kill_cells_counter: Counter[tuple[int, int]] = Counter()
        macro_receipts: dict[str, list[int]] = defaultdict(list)
        macro_neg_receipts: dict[str, list[int]] = defaultdict(list)

        # 2-Player Kill-Assist Synergy Network (from `killAssistsReceivedFromPlayer`!)
        starter_pid_to_role = {pl["player_id"]: rl for rl, pl in active_lineup.items()}
        duo_assists_sum: Counter[tuple[str, str]] = Counter()
        duo_games_together: Counter[tuple[str, str]] = Counter()

        latest_event = active_era_games[-1].get("event", "")
        recent_ev_games = [g for g in active_era_games if g.get("event") == latest_event]

        for g in active_era_games:
            gidx = game_idx_map[g["game_id"]]
            m = g["macro"][tid]
            won_g = m["won"]
            if g["duration_sec"] > 300:
                durations.append(g["duration_sec"])
            if m.get("gd14") is not None:
                gd14_list.append(float(m["gd14"]))
            if m.get("vision_per_min") and m["vision_per_min"] > 0:
                vis_list.append(float(m["vision_per_min"]))
            if m.get("control_wards") and m["control_wards"] > 0:
                cw_list.append(float(m["control_wards"]))
            if m.get("wards_cleared_per_min") and m["wards_cleared_per_min"] > 0:
                wc_m_list.append(float(m["wards_cleared_per_min"]))
            if m.get("oracle_lens_sec") is not None:
                ol_list.append(float(m["oracle_lens_sec"]))
            raw_bpps = m.get("baron_power_plays_raw") or ()
            if raw_bpps:
                bpp_list.extend(float(v) for v in raw_bpps)
                bpp_n_tot += len(raw_bpps)
            elif m.get("baron_power_play_avg") is not None:
                bpp_list.append(float(m["baron_power_play_avg"]))
                bpp_n_tot += int(m.get("baron_power_plays_n") or 1)
            if m.get("had_major_lead"):
                closeout_n += 1
                if won_g:
                    closeout_k += 1
            if m.get("had_major_deficit"):
                comeback_n += 1
                if won_g:
                    comeback_k += 1
            if m.get("forward_pct") and m["forward_pct"] > 0:
                fwd_list.append(float(m["forward_pct"]))

            # Accumulate mutual kill-assist pairs among active starters in this game
            pbox = g.get("player_box") or {}
            present_starters = [
                r["player_id"]
                for r in g["roster"]
                if r["team_id"] == tid and r["player_id"] in starter_pid_to_role
            ]
            ps_sorted = sorted(set(present_starters))
            for i_s in range(len(ps_sorted)):
                for j_s in range(i_s + 1, len(ps_sorted)):
                    pa, pb_id = ps_sorted[i_s], ps_sorted[j_s]
                    pair_k = (pa, pb_id)
                    duo_games_together[pair_k] += 1
                    af_a = (pbox.get(pa) or {}).get("assists_from") or {}
                    af_b = (pbox.get(pb_id) or {}).get("assists_from") or {}
                    duo_assists_sum[pair_k] += int(af_a.get(pb_id, 0)) + int(af_b.get(pa, 0))

            if m["map_side"] == "blue":
                blue_g += 1
                blue_w += int(won_g)
            else:
                red_g += 1
                red_w += int(won_g)
            if m["is_first_pick"]:
                fp_g += 1
                fp_w += int(won_g)
            else:
                sp_g += 1
                sp_w += int(won_g)

            for flag in (
                "first_blood",
                "first_grubs",
                "first_dragon",
                "first_turret",
                "dragon_soul",
                "herald",
                "baron",
                "lane_swap",
            ):
                if m.get(flag):
                    m_counts[flag] += 1
                    macro_receipts[flag].append(gidx)
                else:
                    macro_neg_receipts[flag].append(gidx)

            if m.get("first_scuttle") in ("top", "bot"):
                m_counts["scuttle_known"] += 1
                if m["first_scuttle"] == "top":
                    m_counts["scuttle_top"] += 1
            if m["jungle_start"] in ("top", "bot"):
                m_counts["j_known"] += 1
                m_counts[f"j_start_{m['jungle_start']}"] += 1
                if m["jungle_start"] == "top":
                    macro_receipts["j_start_top"].append(gidx)
                    if m.get("jungle_path_buckets"):
                        jpath_top_all.append(m["jungle_path_buckets"])
                else:
                    macro_neg_receipts["j_start_top"].append(gidx)
                    if m.get("jungle_path_buckets"):
                        jpath_bot_all.append(m["jungle_path_buckets"])
            if m["first_gank_lane"] != "none":
                m_counts["gank_known"] += 1
                m_counts[f"gank_{m['first_gank_lane']}"] += 1

            for ln in ("top", "mid", "bot"):
                plate_totals[ln] += m["plates"][ln]

            for u, v in m["early_kill_uvs"]:
                gx = min(23, max(0, int(u * 24)))
                gy = min(23, max(0, int(v * 24)))
                kill_cells_counter[(gx, gy)] += 1

            active_jgl_pid = (active_lineup.get("jungle") or {}).get("player_id")
            j_champ = next(
                (
                    r["character_name"]
                    for r in g["roster"]
                    if r["team_id"] == tid
                    and r.get("role") == "jungle"
                    and (not active_jgl_pid or r["player_id"] == active_jgl_pid)
                ),
                "",
            )
            if j_champ:
                jm = jungler_macro[j_champ]
                jm["n"] += 1
                if m["jungle_start"] in ("top", "bot"):
                    jm["js_n"] += 1
                    if m["jungle_start"] == "top":
                        jm["js_top"] += 1
                if m["first_grubs"]:
                    jm["grubs"] += 1
                if m["first_dragon"]:
                    jm["dragon"] += 1
                if m["first_gank_lane"] != "none":
                    jm[f"gank_{m['first_gank_lane']}"] += 1

        duo_synergy_network = []
        for (pa, pb_id), g_tog in duo_games_together.items():
            if g_tog < 4:
                continue
            tot_a = duo_assists_sum[(pa, pb_id)]
            ra, rb = starter_pid_to_role[pa], starter_pid_to_role[pb_id]
            duo_synergy_network.append(
                {
                    "role_a": ra,
                    "player_a": active_lineup[ra]["player_name"],
                    "role_b": rb,
                    "player_b": active_lineup[rb]["player_name"],
                    "games": g_tog,
                    "total_assists": tot_a,
                    "assists_per_game": round(tot_a / g_tog, 2),
                }
            )
        duo_synergy_network.sort(key=lambda x: x["assists_per_game"], reverse=True)

        ng = len(active_era_games)
        tot_plates = max(1, plate_totals["top"] + plate_totals["mid"] + plate_totals["bot"])
        team_js_top = eb_shrink(
            m_counts["j_start_top"], m_counts["j_known"], era_baselines["jungle_start_top"], 6.0
        )
        team_grubs = eb_shrink(m_counts["first_grubs"], ng, era_baselines["first_grubs"], 6.0)
        team_drake = eb_shrink(m_counts["first_dragon"], ng, era_baselines["first_dragon"], 6.0)

        jungler_plan_reads: dict[str, dict[str, Any]] = {}
        for jc, jm in jungler_macro.items():
            if jm["n"] < 2:
                continue
            gank_counts = {lane_k: jm[f"gank_{lane_k}"] for lane_k in ("top", "mid", "bot")}
            gank_total = sum(gank_counts.values())
            ranked_ganks = sorted(
                ("top", "mid", "bot"), key=lambda lane_k: gank_counts[lane_k], reverse=True
            )
            primary_gank = (
                ranked_ganks[0]
                if gank_total >= 2 and gank_counts[ranked_ganks[0]] > gank_counts[ranked_ganks[1]]
                else None
            )
            jungler_plan_reads[jc] = {
                "games": jm["n"],
                "start_top_prob": eb_shrink(jm["js_top"], jm["js_n"], team_js_top, kappa=4.0),
                "first_grubs_prob": eb_shrink(jm["grubs"], jm["n"], team_grubs, kappa=4.0),
                "first_dragon_prob": eb_shrink(jm["dragon"], jm["n"], team_drake, kappa=4.0),
                "primary_gank_lane": primary_gank,
                "gank_counts": gank_counts,
            }

        ev_ng = len(recent_ev_games)
        ev_grubs_k = sum(1 for g in recent_ev_games if g["macro"][tid]["first_grubs"])
        ev_drake_k = sum(1 for g in recent_ev_games if g["macro"][tid]["first_dragon"])
        ev_w_k = sum(1 for g in recent_ev_games if g["macro"][tid]["won"])
        tournament_calibration = {
            "active_event": latest_event,
            "event_games": ev_ng,
            "event_win_rate": round(ev_w_k / max(1, ev_ng), 3),
            "historical_grubs_rate": round(m_counts["first_grubs"] / ng, 3),
            "event_grubs_rate": round(ev_grubs_k / max(1, ev_ng), 3),
            "grubs_drift": round((ev_grubs_k / max(1, ev_ng)) - (m_counts["first_grubs"] / ng), 3)
            if ev_ng >= 5
            else 0.0,
            "historical_dragon_rate": round(m_counts["first_dragon"] / ng, 3),
            "event_dragon_rate": round(ev_drake_k / max(1, ev_ng), 3),
            "dragon_drift": round((ev_drake_k / max(1, ev_ng)) - (m_counts["first_dragon"] / ng), 3)
            if ev_ng >= 5
            else 0.0,
        }

        active_wins = sum(1 for g in active_era_games if g["winner_team_id"] == tid)
        all_wins = sum(1 for g in tgames if g["winner_team_id"] == tid)

        macro_profile = {
            "era_label": active_era_label,
            "games": ng,
            "wins": active_wins,
            "all_time_games": len(tgames),
            "all_time_wins": all_wins,
            "avg_duration_sec": int(sum(durations) / max(1, len(durations))),
            "avg_gd14": int(round(sum(gd14_list) / len(gd14_list))) if gd14_list else None,
            "avg_vision_per_min": round(sum(vis_list) / len(vis_list), 2) if vis_list else None,
            "avg_control_wards": round(sum(cw_list) / len(cw_list), 1) if cw_list else None,
            "avg_wards_cleared_per_min": round(sum(wc_m_list) / len(wc_m_list), 2) if wc_m_list else None,
            "avg_oracle_lens_sec": int(round(sum(ol_list) / len(ol_list))) if ol_list else None,
            "avg_baron_power_play": int(round(sum(bpp_list) / len(bpp_list))) if bpp_list else None,
            "baron_power_plays_n": bpp_n_tot,
            "closeout_k": closeout_k,
            "closeout_n": closeout_n,
            "closeout_rate": round(closeout_k / closeout_n, 3) if closeout_n >= 3 else None,
            "comeback_k": comeback_k,
            "comeback_n": comeback_n,
            "comeback_rate": round(comeback_k / comeback_n, 3) if comeback_n >= 3 else None,
            "avg_forward_pct": round(sum(fwd_list) / len(fwd_list), 1) if fwd_list else None,
            "blue_side": {"games": blue_g, "wins": blue_w, "wr": round(blue_w / max(1, blue_g), 3)},
            "red_side": {"games": red_g, "wins": red_w, "wr": round(red_w / max(1, red_g), 3)},
            "first_pick_order": {"games": fp_g, "wins": fp_w, "wr": round(fp_w / max(1, fp_g), 3)},
            "second_pick_order": {"games": sp_g, "wins": sp_w, "wr": round(sp_w / max(1, sp_g), 3)},
            "first_blood": {
                "k": m_counts["first_blood"],
                "n": ng,
                "rate": round(m_counts["first_blood"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["first_blood"], ng)),
            },
            "first_grubs": {
                "k": m_counts["first_grubs"],
                "n": ng,
                "rate": round(m_counts["first_grubs"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["first_grubs"], ng)),
            },
            "first_dragon": {
                "k": m_counts["first_dragon"],
                "n": ng,
                "rate": round(m_counts["first_dragon"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["first_dragon"], ng)),
            },
            "first_turret": {
                "k": m_counts["first_turret"],
                "n": ng,
                "rate": round(m_counts["first_turret"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["first_turret"], ng)),
            },
            "dragon_soul": {
                "k": m_counts["dragon_soul"],
                "n": ng,
                "rate": round(m_counts["dragon_soul"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["dragon_soul"], ng)),
            },
            "herald": {
                "k": m_counts["herald"],
                "n": ng,
                "rate": round(m_counts["herald"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["herald"], ng)),
            },
            "baron": {
                "k": m_counts["baron"],
                "n": ng,
                "rate": round(m_counts["baron"] / ng, 3),
                "wilson_90": list(wilson_interval_90(m_counts["baron"], ng)),
            },
            "jungle_start_top": {
                "k": m_counts["j_start_top"],
                "n": m_counts["j_known"],
                "rate": round(m_counts["j_start_top"] / max(1, m_counts["j_known"]), 3),
                "wilson_90": list(wilson_interval_90(m_counts["j_start_top"], m_counts["j_known"])),
            },
            "first_scuttle_top": {
                "k": m_counts["scuttle_top"],
                "n": m_counts["scuttle_known"],
                "rate": round(m_counts["scuttle_top"] / max(1, m_counts["scuttle_known"]), 3)
                if m_counts["scuttle_known"] > 0
                else None,
            },
            "jungle_path_top": _avg_path_buckets(jpath_top_all),
            "jungle_path_bot": _avg_path_buckets(jpath_bot_all),
            "first_gank_shares": {
                ln: round(m_counts[f"gank_{ln}"] / max(1, m_counts["gank_known"]), 3)
                for ln in ("top", "mid", "bot")
            },
            "first_gank_n": m_counts["gank_known"],
            "lane_swap_rate": round(m_counts["lane_swap"] / ng, 3),
            "plate_shares_0_14m": {
                ln: round(plate_totals[ln] / tot_plates, 3) for ln in ("top", "mid", "bot")
            },
            "plates_total_n": sum(plate_totals.values()),
            "kill_cells": [[gx, gy, cnt] for (gx, gy), cnt in kill_cells_counter.most_common(40)],
            "jungler_plan_reads": jungler_plan_reads,
            "duo_synergy_network": duo_synergy_network[:6],
            "tournament_calibration": tournament_calibration,
        }

        # Starter-Scoped `protect_our_picks` (P0-5 FIX! Counts opponent bans ONLY in games where that starter played!)
        fp1_picks: Counter[str] = Counter()
        first_rot_picks: Counter[str] = Counter()
        first_rot_receipts: dict[str, list[int]] = defaultdict(list)
        bans_by_team_p1: Counter[str] = Counter()
        clean20_era_n = 0
        fp1_eligible_g = 0

        # Track per-player clean20 games & opponent Phase-1 bans while that starter was in the lineup
        starter_clean20_n: Counter[str] = Counter()
        starter_bans_against: dict[tuple[str, str], int] = Counter()
        starter_bans_rec: dict[tuple[str, str], list[int]] = defaultdict(list)

        for g in active_era_games:
            gidx = game_idx_map[g["game_id"]]
            da = g["draft_actions"]
            if len(da) == 20:
                clean20_era_n += 1
                g_pids = {r["player_id"] for r in g["roster"] if r["team_id"] == tid}
                g_champ_to_pid = {
                    r["character_name"]: r["player_id"]
                    for r in g["roster"]
                    if r["team_id"] == tid and r.get("character_name")
                }
                for rl_s, pl_s in active_lineup.items():
                    if pl_s["player_id"] in g_pids:
                        starter_clean20_n[pl_s["player_id"]] += 1

                bans_era = [s for s in da if s["type"] == "ban"]
                picks_era = [s for s in da if s["type"] == "pick"]
                for s in bans_era[:6]:
                    if s["character_name"]:
                        bch = s["character_name"]
                        if s["team_id"] == tid:
                            bans_by_team_p1[bch] += 1
                        else:
                            for pl_s in active_lineup.values():
                                pid_s = pl_s["player_id"]
                                if pid_s in g_pids:
                                    starter_bans_against[(pid_s, bch)] += 1
                                    starter_bans_rec[(pid_s, bch)].append(gidx)
                if picks_era and picks_era[0]["team_id"] == tid:
                    fp_ch = picks_era[0]["character_name"]
                    if fp_ch and g_champ_to_pid.get(fp_ch) in starter_pids:
                        fp1_picks[fp_ch] += 1
                        fp1_eligible_g += 1
                for s in picks_era[:6]:
                    if s["team_id"] == tid and s["character_name"]:
                        r1_ch = s["character_name"]
                        if g_champ_to_pid.get(r1_ch) in starter_pids:
                            first_rot_picks[r1_ch] += 1
                            first_rot_receipts[r1_ch].append(gidx)

        active_champ_owner: dict[str, tuple[str, str, int, float, str]] = {}
        for rl, pl_obj in active_lineup.items():
            for pe in pl_obj["pool"]:
                if pe["games"] >= 2:
                    prev = active_champ_owner.get(pe["champion"])
                    if prev is None or pe["games"] > prev[2]:
                        active_champ_owner[pe["champion"]] = (
                            pl_obj["player_name"],
                            rl,
                            pe["games"],
                            pe["raw_wr"],
                            pl_obj["player_id"],
                        )

        protect_our_picks = []
        era_c20_denom = max(1, clean20_era_n)
        global_c20_sides = max(1, era_clean20_team_sides[active_era_key])
        min_owner_g = 3 if ng >= 16 else 2

        for cn, owner in active_champ_owner.items():
            pname_o, rl_o, pg_o, pwr_o, pid_o = owner
            if pg_o < min_owner_g:
                continue
            p_c20_n = starter_clean20_n[pid_o]
            if p_c20_n < 4:
                continue
            b_cnt = starter_bans_against[(pid_o, cn)]
            if b_cnt < 2:
                continue
            team_ban_rate = b_cnt / p_c20_n
            global_ban_rate = era_ban_against_counts[active_era_key][cn] / global_c20_sides
            excess_rate = team_ban_rate - global_ban_rate
            if excess_rate < 0.02 or (excess_rate < 0.04 and team_ban_rate < 0.28):
                continue
            # Never advise protecting a sub-50% WR pick — target bans against losing champions
            # are opponent misreads, not picks our coach should spend priority to protect.
            if pwr_o < 0.50:
                continue
            protect_our_picks.append(
                {
                    "champion": cn,
                    "banned_against_k": b_cnt,
                    "games_n": p_c20_n,
                    "ban_against_rate": round(team_ban_rate, 3),
                    "global_ban_rate": round(global_ban_rate, 3),
                    "excess_ban_rate": round(excess_rate, 3),
                    "wilson_90": list(wilson_interval_90(b_cnt, p_c20_n)),
                    "player_name": pname_o,
                    "role": rl_o,
                    "player_games": pg_o,
                    "player_wr": pwr_o,
                    "receipt_ids": starter_bans_rec[(pid_o, cn)][-3:][::-1],
                }
            )
        protect_our_picks.sort(
            key=lambda x: (max(0.0, x["excess_ban_rate"]) + 0.05) * math.log1p(x["banned_against_k"]),
            reverse=True,
        )

        # Statistical Tells ranked by |z| * log(1 + n) with polarity-matched titles & non-empty receipts
        candidate_tells: list[dict[str, Any]] = []
        macro_checks = [
            (
                "Early Voidgrub Priority",
                "Low Early Voidgrub Priority",
                m_counts["first_grubs"],
                ng,
                era_baselines["first_grubs"],
                "first_grubs",
            ),
            (
                "First Dragon Control",
                "Low First-Dragon Control",
                m_counts["first_dragon"],
                ng,
                era_baselines["first_dragon"],
                "first_dragon",
            ),
            (
                "First Turret Tempo",
                "Slow First-Turret Tempo",
                m_counts["first_turret"],
                ng,
                era_baselines["first_turret"],
                "first_turret",
            ),
            (
                "Dragon Soul Closing",
                "Low Dragon-Soul Conversion",
                m_counts["dragon_soul"],
                ng,
                era_baselines["dragon_soul"],
                "dragon_soul",
            ),
            (
                "Top-Quadrant Jungle Start",
                "Bot-Quadrant Jungle Start",
                m_counts["j_start_top"],
                m_counts["j_known"],
                era_baselines["jungle_start_top"],
                "j_start_top",
            ),
            (
                "Early Lane-Swap Frequency",
                "Standard Lanes (Low Lane-Swap)",
                m_counts["lane_swap"],
                ng,
                era_baselines["lane_swap"],
                "lane_swap",
            ),
            (
                "First Blood Aggression",
                "Passive Early Lanes (Low First-Blood)",
                m_counts["first_blood"],
                ng,
                era_baselines["first_blood"],
                "first_blood",
            ),
        ]
        for pos_label, neg_label, k_v, n_v, base_p, rec_key in macro_checks:
            if n_v < 6:
                continue
            z_v = z_score_vs_baseline(k_v, n_v, base_p)
            if abs(z_v) >= 1.25:
                rank_score = abs(z_v) * math.log1p(n_v)
                tell_label = pos_label if z_v >= 0 else neg_label
                rec_source = macro_receipts[rec_key] if z_v >= 0 else macro_neg_receipts[rec_key]
                # For bidirectional polarity tells (`j_start_top` -> `Bot-Quadrant Jungle Start`),
                # invert k, rate, league_rate, z_score & Wilson CI when reporting the Bot quadrant
                # so numbers match the label and the attached Bot-start receipts!
                if rec_key == "j_start_top" and z_v < 0:
                    eff_k = n_v - k_v
                    eff_base = 1.0 - base_p
                    eff_z = -z_v
                else:
                    eff_k = k_v
                    eff_base = base_p
                    eff_z = z_v
                candidate_tells.append(
                    {
                        "family": "macro",
                        "label": tell_label,
                        "k": eff_k,
                        "n": n_v,
                        "rate": round(eff_k / n_v, 3),
                        "league_rate": round(eff_base, 3),
                        "z_score": round(eff_z, 2),
                        "rank_score": round(rank_score, 3),
                        "wilson_90": list(wilson_interval_90(eff_k, n_v)),
                        "grade": evidence_grade(n_v, abs(eff_z)),
                        "receipt_ids": rec_source[-3:][::-1],
                    }
                )

        for cn, r1_k in first_rot_picks.most_common(12):
            if r1_k < 3 or era_c20_denom < 5:
                continue
            lg_r1_p = max(0.015, era_p1_pick_counts[active_era_key][cn] / global_c20_sides)
            z_v = z_score_vs_baseline(r1_k, era_c20_denom, lg_r1_p)
            if z_v < 1.25:
                continue
            rank_score = z_v * math.log1p(era_c20_denom)
            candidate_tells.append(
                {
                    "family": "draft",
                    "label": f"First-Rotation Priority: {cn}",
                    "champion": cn,
                    "k": r1_k,
                    "n": era_c20_denom,
                    "rate": round(r1_k / era_c20_denom, 3),
                    "league_rate": round(lg_r1_p, 3),
                    "z_score": round(z_v, 2),
                    "rank_score": round(rank_score, 3),
                    "wilson_90": list(wilson_interval_90(r1_k, era_c20_denom)),
                    "grade": evidence_grade(era_c20_denom, abs(z_v)),
                    "receipt_ids": first_rot_receipts[cn][-3:][::-1],
                }
            )
        candidate_tells.sort(key=lambda x: x["rank_score"], reverse=True)

        # Data-Backed "How to Win" Cards: strictly positive WR drop (>= +5pp) & games >= 8 for pinch!
        how_to_win_cards: list[dict[str, Any]] = []
        base_team_wr = active_wins / max(1, ng)

        for rl, pl_obj in active_lineup.items():
            pid = pl_obj["player_id"]
            player_games = [
                g for g in active_era_games if any(r["player_id"] == pid and r["team_id"] == tid for r in g["roster"])
            ]
            if len(player_games) < 6:
                continue

            for pe in pl_obj["pool"][:4]:
                cn = pe["champion"]
                with_games = [
                    g
                    for g in player_games
                    if any(r["player_id"] == pid and r["character_name"] == cn for r in g["roster"])
                ]
                without_games = [g for g in player_games if g not in with_games]
                with_n = len(with_games)
                without_n = len(without_games)
                if with_n < 3 or without_n < 3:
                    continue
                with_k = sum(1 for g in with_games if g["winner_team_id"] == tid)
                without_k = sum(1 for g in without_games if g["winner_team_id"] == tid)
                with_wr = with_k / with_n
                without_wr = without_k / without_n
                # Never emit a Priority Denial ban card for a champion the opponent loses more than half on
                if with_wr < 0.50:
                    continue
                # Empirical Bayes shrinkage (kappa=4 pseudo-games centered on the player's own
                # active-era baseline) prevents small 3/3 or 4/4 samples from claiming unrealistic
                # -50pp team win-rate collapses while preserving true high-sample denial gaps.
                player_base_wr = (with_k + without_k) / max(1, with_n + without_n)
                eb_kappa = 4.0
                eb_with_wr = (with_k + eb_kappa * player_base_wr) / (with_n + eb_kappa)
                eb_without_wr = (without_k + eb_kappa * player_base_wr) / (without_n + eb_kappa)
                delta_drop = round(eb_with_wr - eb_without_wr, 3)

                if delta_drop < 0.05:
                    continue

                fb_counts: Counter[str] = Counter()
                fb_wins: Counter[str] = Counter()
                for wg in without_games:
                    burned_prior_set = burned_before_game.get(wg["game_id"], set())
                    banned_or_stolen = any(
                        (s["type"] == "ban" and s["character_name"] == cn and s["team_id"] != tid)
                        or (s["type"] == "pick" and s["character_name"] == cn and s["team_id"] != tid)
                        for s in wg["draft_actions"]
                    )
                    if cn in burned_prior_set or banned_or_stolen:
                        picked_instead = next(
                            (r["character_name"] for r in wg["roster"] if r["player_id"] == pid), ""
                        )
                        if picked_instead and picked_instead != cn:
                            fb_counts[picked_instead] += 1
                            if wg["winner_team_id"] == tid:
                                fb_wins[picked_instead] += 1

                when_burned_fallbacks = [
                    {
                        "champion": fb_ch,
                        "games": fb_n,
                        "wins": fb_wins[fb_ch],
                        "wr": round(fb_wins[fb_ch] / fb_n, 3),
                    }
                    for fb_ch, fb_n in fb_counts.most_common(3)
                ]

                if delta_drop >= 0.08 or (with_n >= 5 and with_wr >= 0.62 and delta_drop >= 0.05):
                    how_to_win_cards.append(
                        {
                            "type": "priority_denial",
                            "champion": cn,
                            "player_name": pl_obj["player_name"],
                            "role": rl,
                            "with_k": with_k,
                            "with_n": with_n,
                            "with_wr": round(with_wr, 3),
                            "without_k": without_k,
                            "without_n": without_n,
                            "without_wr": round(without_wr, 3),
                            "wr_drop_when_denied": delta_drop,
                            "hot_streak": pe["hot_streak"],
                            "wilson_90": list(wilson_interval_90(with_k, with_n)),
                            "grade": evidence_grade(with_n, abs(delta_drop) * 4.0),
                            "impact_score": round(
                                (delta_drop + 0.03) * math.log1p(with_n) + (0.25 if pe["hot_streak"] else 0.0),
                                3,
                            ),
                            "when_burned_fallbacks": when_burned_fallbacks,
                            "receipt_ids": [game_idx_map[wg["game_id"]] for wg in with_games[-3:][::-1]],
                        }
                    )

        eligible_pinch = [
            p
            for p in active_lineup.values()
            if p["games"] >= 8
            and (
                p["comfort_count_ge3"] <= 4
                or (p["comfort_count_ge3"] <= 5 and p["played_distinct"] <= 10)
            )
        ]
        if eligible_pinch:
            shallowest = min(
                eligible_pinch,
                key=lambda p: (p["comfort_count_ge3"], p["played_distinct"]),
            )
            top_comfort_names = [e["champion"] for e in shallowest["pool"] if e["games"] >= 3][:4]
            how_to_win_cards.append(
                {
                    "type": "fearless_role_pinch",
                    "player_name": shallowest["player_name"],
                    "role": shallowest["role"],
                    "comfort_count_ge3": shallowest["comfort_count_ge3"],
                    "played_distinct": shallowest["played_distinct"],
                    "key_champions": top_comfort_names or [e["champion"] for e in shallowest["pool"][:3]],
                    "grade": (
                        "strong"
                        if shallowest["games"] >= 15 and shallowest["comfort_count_ge3"] <= 3
                        else "moderate"
                    ),
                    "impact_score": round(0.95 / max(1, shallowest["comfort_count_ge3"]), 3),
                }
            )
        how_to_win_cards.sort(key=lambda x: x["impact_score"], reverse=True)

        # Explicit Fearless Game 1-2 vs Game 3-5 Strategy Shift (`Kim / kkOma` Coaching Lens!)
        g12_list = [g for g in active_era_games if g["game_number"] <= 2]
        g35_list = [g for g in active_era_games if g["game_number"] >= 3]
        g12_w = sum(1 for g in g12_list if g["macro"][tid]["won"])
        g35_w = sum(1 for g in g35_list if g["macro"][tid]["won"])
        g12_gd = [float(g["macro"][tid]["gd14"]) for g in g12_list if g["macro"][tid].get("gd14") is not None]
        g35_gd = [float(g["macro"][tid]["gd14"]) for g in g35_list if g["macro"][tid].get("gd14") is not None]
        g12_ch = Counter(r["character_name"] for g in g12_list for r in g["roster"] if r["team_id"] == tid)
        g35_ch = Counter(r["character_name"] for g in g35_list for r in g["roster"] if r["team_id"] == tid)
        g35_only = [
            {"champion": cn, "games": cnt}
            for cn, cnt in g35_ch.most_common(6)
            if cnt >= 1
        ]
        fearless_shift = {
            "g12_games": len(g12_list),
            "g12_wins": g12_w,
            "g12_wr": round(g12_w / max(1, len(g12_list)), 3) if g12_list else None,
            "g12_avg_gd14": int(round(sum(g12_gd) / len(g12_gd))) if g12_gd else None,
            "g35_games": len(g35_list),
            "g35_wins": g35_w,
            "g35_wr": round(g35_w / max(1, len(g35_list)), 3) if g35_list else None,
            "g35_avg_gd14": int(round(sum(g35_gd) / len(g35_gd))) if g35_gd else None,
            "wr_delta": round((g35_w / len(g35_list)) - (g12_w / len(g12_list)), 3)
            if g12_list and g35_list
            else None,
            "g12_top_champs": [{"champion": cn, "games": cnt} for cn, cnt in g12_ch.most_common(5)],
            "g35_top_champs": g35_only[:5],
            "distinct_g12": len(g12_ch),
            "distinct_g35": len(g35_ch),
        }

        # Head-to-Head Matchup History (`h2h_by_opp`) across full corpus!
        h2h_games_by_opp: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for g in tgames:
            oid = g["team2_id"] if g["team1_id"] == tid else g["team1_id"]
            h2h_games_by_opp[oid].append(g)

        h2h_by_opp: dict[str, dict[str, Any]] = {}
        # Export ALL >=2-game opponents (100% symmetric H2H across all 44 teams!); keep 2 recent games
        # for top-5 frequent rivals and 1 latest game for secondary rivals to stay comfortably under NFR-02.
        sorted_opps = sorted(h2h_games_by_opp.items(), key=lambda kv: len(kv[1]), reverse=True)
        for opp_rank, (oid, ogames) in enumerate(sorted_opps):
            if len(ogames) < 2:
                continue
            oname = team_name_by_id.get(oid) or (
                ogames[-1]["team2_name"] if ogames[-1]["team1_id"] == tid else ogames[-1]["team1_name"]
            )
            ow_g = sum(1 for g in ogames if g["winner_team_id"] == tid)
            by_s: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for g in ogames:
                by_s[g["series_id"]].append(g)
            ser_w = ser_l = 0
            for sg_list in by_s.values():
                sw_cnt = sum(1 for g in sg_list if g["winner_team_id"] == tid)
                if sw_cnt > len(sg_list) - sw_cnt:
                    ser_w += 1
                elif sw_cnt < len(sg_list) - sw_cnt:
                    ser_l += 1
            b_us: Counter[str] = Counter()
            b_them: Counter[str] = Counter()
            for g in ogames:
                for da in g["draft_actions"]:
                    if da["type"] == "ban" and da["character_name"]:
                        if da["team_id"] == tid:
                            b_us[da["character_name"]] += 1
                        else:
                            b_them[da["character_name"]] += 1
            recent_cap = 2 if opp_rank < 5 else 1
            recent_h2h = []
            # COMP-01 hygiene: compact header-only match receipts (NO 10-champion full drafts!)
            for g in reversed(ogames[-recent_cap:]):
                m_h = g["macro"][tid]
                recent_h2h.append(
                    {
                        "date": g["started_at"][:10],
                        "patch": g["patch"],
                        "gnum": int(g["game_number"]),
                        "side": "B" if m_h["map_side"] == "blue" else "R",
                        "fp": 1 if m_h["is_first_pick"] else 0,
                        "won": 1 if m_h["won"] else 0,
                        "gd14": m_h.get("gd14"),
                    }
                )
            h2h_by_opp[oid] = {
                "opp_id": oid,
                "opp_name": oname,
                "games": len(ogames),
                "wins": ow_g,
                "series_wins": ser_w,
                "series_losses": ser_l,
                "bans_by_us": [c for c, _ in b_us.most_common(4)],
                "bans_by_opp": [c for c, _ in b_them.most_common(4)],
                "recent": recent_h2h,
            }

        # Strip `pid_o` tuple element for scouting_slices compatibility
        owner_4 = {cn: (o[0], o[1], o[2], o[3]) for cn, o in active_champ_owner.items()}

        explorer_active = build_team_scouting_explorer(
            tid=tid,
            team_name=tname,
            events=team_events_list,
            tgames=active_era_games,
            active_champ_owner=owner_4,
            game_idx_map=game_idx_map,
            compact=False,
            active_starter_pids=starter_pids,
            team_name_by_id=team_name_by_id,
        )
        has_dual_era = len(active_era_games) < len(tgames)
        explorer_all = (
            build_team_scouting_explorer(
                tid=tid,
                team_name=tname,
                events=team_events_list,
                tgames=tgames,
                active_champ_owner=owner_4,
                game_idx_map=game_idx_map,
                compact=True,
                team_name_by_id=team_name_by_id,
            )
            if has_dual_era
            else None
        )

        team_dossiers[tid] = {
            "team_id": tid,
            "team_name": tname,
            "tier": tier,
            "events": team_events_list,
            "last_seen": tgames[-1]["started_at"][:10],
            "has_2026": has_2026,
            "games_2026": len(games_2026),
            "active_era_label": active_era_label,
            "has_dual_era": has_dual_era,
            "game_log": game_log,
            "active_lineup": active_lineup,
            "substitutes": active_substitutes[:3],
            "former_players": former_players[:4],
            "coach_dna": coach_dna,
            "flex_matrix": flex_report[:14],
            "macro": macro_profile,
            "tells": candidate_tells[:10],
            "how_to_win": how_to_win_cards[:6],
            "protect_our_picks": protect_our_picks[:8],
            "fearless_shift": fearless_shift,
            "h2h_by_opp": h2h_by_opp,
            "frequent_bans_phase1": [
                {"champion": cn, "k": cnt, "n": era_c20_denom, "rate": round(cnt / era_c20_denom, 3)}
                for cn, cnt in bans_by_team_p1.most_common(8)
            ],
            "first_pick_favorites": [
                {"champion": cn, "k": cnt, "n": fp1_eligible_g, "rate": round(cnt / max(1, fp1_eligible_g), 3)}
                for cn, cnt in fp1_picks.most_common(6)
                if fp1_eligible_g > 0
            ],
            "base_win_rate": round(base_team_wr, 3),
            "all_time_win_rate": round(all_wins / max(1, len(tgames)), 3),
            "recent_form_wr": (
                round(
                    (sum(1 for _row in game_log[-10:] if _row[5] == 1) + 3.0)
                    / (len(game_log[-10:]) + 6.0)
                    - 0.5,
                    5,
                )
                if game_log
                else 0.0
            ),
            "explorer": explorer_active,
            "explorer_all_time": explorer_all,
        }

        # COMP-01 hygiene + NFR-02 budget: retain strictly the compact game_log rows
        # actively referenced by clickable k/n Evidence Receipts (not a full corpus dump).
        referenced_ids: set[int] = set()

        def _collect_refs(node: Any) -> None:
            if isinstance(node, dict):
                rids = node.get("receipt_ids")
                if isinstance(rids, list):
                    for ref_id in rids:
                        if isinstance(ref_id, int) and 0 <= ref_id < len(game_log):
                            referenced_ids.add(ref_id)
                for val_node in node.values():
                    _collect_refs(val_node)
            elif isinstance(node, list):
                for item in node:
                    _collect_refs(item)

        _collect_refs(team_dossiers[tid])
        ordered_refs = sorted(referenced_ids)
        remap = {old_i: new_i for new_i, old_i in enumerate(ordered_refs)}

        def _remap_refs(node: Any) -> None:
            if isinstance(node, dict):
                rids = node.get("receipt_ids")
                if isinstance(rids, list):
                    node["receipt_ids"] = [remap[ref_id] for ref_id in rids if isinstance(ref_id, int) and ref_id in remap]
                for val_node in node.values():
                    _remap_refs(val_node)
            elif isinstance(node, list):
                for item in node:
                    _remap_refs(item)

        _remap_refs(team_dossiers[tid])
        team_dossiers[tid]["game_log"] = [game_log[i] for i in ordered_refs]

    for ek in ("2026", "2025", "all"):
        for mk, vals in dna_baseline_accum[ek].items():
            if vals:
                league_baselines_by_era[ek][mk] = round(sum(vals) / len(vals), 4)

    # Real Role-Specific League Baselines STRICTLY over Tier-1 starters (games >= 8), ZERO PvE DMG%!
    role_metric_keys = (
        "avg_gpm",
        "avg_gold_pct",
        "avg_cs_per_min",
        "avg_control_wards",
        "avg_wards_cleared_per_min",
        "avg_solo_kills",
        "avg_solo_deaths",
        "avg_early_deaths_14m",
        "avg_kp",
        "avg_kda",
        "avg_vision_per_min",
        "avg_forward_pct",
    )
    role_baselines: dict[str, dict[str, float]] = {}
    for rl in ROLES:
        rb: dict[str, float] = {}
        for mk in role_metric_keys:
            vals = [
                float(td["active_lineup"][rl][mk])
                for td in team_dossiers.values()
                if td.get("tier") == "tier1"
                and rl in td["active_lineup"]
                and td["active_lineup"][rl].get("games", 0) >= 8
                and td["active_lineup"][rl].get(mk) is not None
            ]
            if vals:
                rb[mk] = round(sum(vals) / len(vals), 2)
        role_baselines[rl] = rb

    return {
        "ref_date": ref_dt.strftime("%Y-%m-%d"),
        "active_patch_window": active_patch_window,
        "patch_window_games": len(meta_pool),
        "latest_3_patches": latest_3_patches,
        "latest_3_patch_games": latest_3_patch_games,
        "meta_window_note": meta_window_note,
        "all_patches": all_patches_sorted,
        "global_role_probs": global_role_probs,
        "global_flex_champions": sorted(global_flex_champs),
        "patch_presence": patch_presence,
        "patch_pick_rate_tier1": patch_pick_rate_tier1,
        "patch_ban_rate_tier1": patch_ban_rate_tier1,
        "patch_fp1_rate_tier1": patch_fp1_rate_tier1,
        "league_baselines": league_baselines_by_era["2026"],
        "league_baselines_by_era": league_baselines_by_era,
        "role_baselines": role_baselines,
        "empirical_2026_first_selection": empirical_2026_first_selection,
        "teams": team_dossiers,
    }
