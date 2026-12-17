"""
Role Inference (Lane-Swap Resistant), Active Lineup & Sub Rotation Tracker,
Meta-vs-Roster Flex Matrix, 6-Dimension Coach Draft DNA, Early-Game Macro
Telemetry, and Evidence-Graded Scouting Dossiers.
"""

from __future__ import annotations

import itertools
import math
from collections import Counter, defaultdict
from typing import Any

from .coaching_registry import CoachingRegime, resolve_coaching_regime
from .ingest import IngestedCorpus, normalize_xy, raw_uv
from .ontology import ROLES, get_champ_trait
from .scouting_slices import build_team_scouting_explorer
from .stats_utils import (
    eb_shrink,
    evidence_grade,
    parse_iso_utc,
    parse_patch_tuple,
    wilson_interval_90,
    z_score_vs_baseline,
)

ROLE_PERMS = list(itertools.permutations(ROLES))


def _spatial_role_features(
    pts: list[tuple[int, float, float]],
    map_side: str,
) -> dict[str, float]:
    """Summarize a player's 1:30-8:00 mirrored coordinates into lane occupancy."""
    early = [(clk, *normalize_xy(x, y, map_side)) for clk, x, y in pts if 90 <= clk <= 480]
    if not early:
        return {"top": 0.0, "mid": 0.0, "bot": 0.0, "jungle": 0.0, "count": 0.0}

    top_c = mid_c = bot_c = jgl_c = 0
    for _clk, u, v in early:
        # Exclude deep base fountain area
        if (u + v) < 0.22 or (u + v) > 1.78:
            continue
        if abs(u - v) <= 0.13 and 0.25 <= u <= 0.75:
            mid_c += 1
        elif u < 0.26 and v > 0.45 or (v > 0.74 and u < 0.55):
            top_c += 1
        elif v < 0.26 and u > 0.45 or (u > 0.74 and v < 0.55):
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
    career_priors: dict[str, dict[str, float]] | None = None,
) -> dict[str, str]:
    """
    Assign exact 5 distinct roles (top, jungle, mid, bot, support) to a 5-player
    lineup using camp kills, 8m gold rank, duo co-occupancy (lane-swap safe!),
    lane geometry, champion ontology priors, and optional career-role priors.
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

    pids = [p["player_id"] for p in team_roster]
    pos_map = game.get("player_positions", {})
    camps = game.get("camp_kills", {})
    gold8 = game.get("gold_at_8m", {})
    pbox = game.get("player_box", {})

    # Gold proxy: 8m gold if captured, else final box net_worth
    g_vals = []
    for p in team_roster:
        pid = p["player_id"]
        gv = gold8.get(pid) or (pbox.get(pid) or {}).get("net_worth") or 5000
        g_vals.append((gv, pid))
    g_vals_sorted = sorted(g_vals, key=lambda x: x[0])
    lowest_gold_pid = g_vals_sorted[0][1]
    second_lowest_pid = g_vals_sorted[1][1]

    # Camp leader
    max_camps = max((camps.get(pid, 0) for pid in pids), default=0)

    # Spatial features + duo proximity (who shares a lane with the lowest-gold support?)
    spat = {pid: _spatial_role_features(pos_map.get(pid, []), map_side) for pid in pids}

    # Compute average pairwise distance during 90..360s to detect the ADC+Support duo even in a Top lane swap
    early_uv: dict[str, list[tuple[int, float, float]]] = {}
    for pid in pids:
        early_uv[pid] = [
            (clk, *normalize_xy(x, y, map_side))
            for clk, x, y in pos_map.get(pid, [])
            if 90 <= clk <= 360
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
                # Find nearest timestamp within 12s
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

    # Precompute per-player role affinity table [5 x 5]
    score_matrix: list[dict[str, float]] = []
    for p in team_roster:
        pid = p["player_id"]
        cname = p["character_name"]
        trait = get_champ_trait(cname)
        sp = spat[pid]
        ck = camps.get(pid, 0)

        r_scores: dict[str, float] = {}
        for idx_r, r in enumerate(ROLES):
            s = 0.0
            # 1. Champion prior
            if r in trait.prior_roles:
                rank_idx = trait.prior_roles.index(r)
                s += 3.4 if rank_idx == 0 else (2.1 if rank_idx == 1 else 1.2)
            else:
                s -= 1.6

            # 2. Telemetry signals
            if r == "jungle":
                if max_camps >= 2 and ck == max_camps:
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
                # In lane swaps, top laner may temporarily play bot; reward solo-sidelane (non-duo)
                s += 2.0 * sp["top"] + 0.6 * sp["bot"] - 1.8 * duo_partner_score.get(pid, 0.0)

            # 3. Pass-2 Career role consensus prior (dominant disambiguator for pocket flexes!)
            if career_priors and pid in career_priors:
                c_share = career_priors[pid].get(r, 0.0)
                s += 5.2 * c_share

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
    """Run two-pass role inference over all ingested games and attach `role` to each roster entry."""
    # Pass 1
    p1_counts: dict[str, Counter[str]] = defaultdict(Counter)
    for g in corpus.games:
        by_team: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in g["roster"]:
            by_team[r["team_id"]].append(r)
        for tid, plist in by_team.items():
            mside = g["team1_side"] if tid == g["team1_id"] else g["team2_side"]
            assigned = _assign_team_roles_pass1(plist, g, mside, career_priors=None)
            for pid, role in assigned.items():
                p1_counts[pid][role] += 1

    career_priors: dict[str, dict[str, float]] = {}
    for pid, cnt in p1_counts.items():
        tot = sum(cnt.values())
        if tot >= 3:
            career_priors[pid] = {r: cnt[r] / tot for r in ROLES}

    # Pass 2 with career priors
    career_final: dict[str, Counter[str]] = defaultdict(Counter)
    for g in corpus.games:
        by_team = defaultdict(list)
        for r in g["roster"]:
            by_team[r["team_id"]].append(r)
        role_map_for_game: dict[str, str] = {}
        for tid, plist in by_team.items():
            mside = g["team1_side"] if tid == g["team1_id"] else g["team2_side"]
            assigned = _assign_team_roles_pass1(plist, g, mside, career_priors=career_priors)
            for p in plist:
                p["role"] = assigned[p["player_id"]]
                role_map_for_game[p["player_id"]] = p["role"]
                career_final[p["player_id"]][p["role"]] += 1
        g["player_roles"] = role_map_for_game

    return {
        "players_with_inferred_roles": len(career_final),
        "career_primary_roles": {
            pid: cnt.most_common(1)[0][0] for pid, cnt in career_final.items() if cnt
        },
    }


def extract_per_game_macro_facts(corpus: IngestedCorpus) -> None:
    """
    Attach structured early-game macro facts to each game dict (`g["macro"]`),
    keyed by `team_id`:
      - jungle_start: "top" | "bot" | "unknown" (jungler 90..135s mirrored pos)
      - first_gank_lane: "top" | "mid" | "bot" | "none" (jungler 150..420s lane visit)
      - first_gank_sec: int | None
      - lane_swap: bool (bot+support occupying top quadrant 90..240s)
      - first_blood: bool
      - first_scuttle: "top" | "bot" | "none"
      - first_grubs: bool, grubs_count: int
      - first_dragon: bool, dragons_count: int, first_dragon_sec: int | None
      - herald: bool
      - atakhan: bool | None (None when 2026+ patch without Atakhan)
      - baron: bool
      - plates: {"top": int, "mid": int, "bot": int}
      - early_kill_uvs: list of (u, v) mirrored team-perspective kill coords <= 14m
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

        patch_major = parse_patch_tuple(g["patch"])[0]
        has_atakhan_era = patch_major == 15

        tids = [g["team1_id"], g["team2_id"]]
        tsides = {g["team1_id"]: g["team1_side"], g["team2_id"]: g["team2_side"]}
        m_out: dict[str, dict[str, Any]] = {}
        for tid in tids:
            mside = tsides[tid]
            jgl_pid = team_role_pid.get((tid, "jungle"), "")
            bot_pid = team_role_pid.get((tid, "bot"), "")
            sup_pid = team_role_pid.get((tid, "support"), "")

            # 1. Jungle start (90..145s) & First gank (150..420s)
            j_start = "unknown"
            f_gank = "none"
            f_gank_sec: int | None = None
            j_pts = g.get("player_positions", {}).get(jgl_pid, [])
            start_votes = Counter()
            for clk, x, y in j_pts:
                u, v = normalize_xy(x, y, mside)
                if 85 <= clk <= 145 and (u + v) > 0.28:
                    if v > u + 0.05:
                        start_votes["top"] += 1
                    elif u > v + 0.05:
                        start_votes["bot"] += 1
                elif 150 <= clk <= 420 and f_gank == "none":
                    if (u + v) < 0.25 or (u + v) > 1.75:
                        continue
                    if u < 0.20 and v > 0.58 or (v > 0.80 and u < 0.45):
                        f_gank, f_gank_sec = "top", clk
                    elif v < 0.20 and u > 0.58 or (u > 0.80 and v < 0.45):
                        f_gank, f_gank_sec = "bot", clk
                    elif abs(u - v) <= 0.08 and 0.36 <= u <= 0.64:
                        f_gank, f_gank_sec = "mid", clk
            if start_votes:
                j_start = start_votes.most_common(1)[0][0]

            # 2. Early lane swap detection (90..240s: ADC or Support spending >=2 samples in Top lane)
            top_duo_hits = 0
            duo_samples = 0
            for dpid in (bot_pid, sup_pid):
                for clk, x, y in g.get("player_positions", {}).get(dpid, []):
                    if 90 <= clk <= 240:
                        u, v = normalize_xy(x, y, mside)
                        if (u + v) > 0.30:
                            duo_samples += 1
                            if (u < 0.25 and v > 0.55) or (v > 0.75 and u < 0.50):
                                top_duo_hits += 1
            lane_swap = duo_samples >= 3 and (top_duo_hits / duo_samples) >= 0.45

            m_out[tid] = {
                "map_side": mside,
                "is_first_pick": g["first_pick_team_id"] == tid,
                "won": g["winner_team_id"] == tid,
                "jungle_start": j_start,
                "first_gank_lane": f_gank,
                "first_gank_sec": f_gank_sec,
                "lane_swap": lane_swap,
                "first_blood": False,
                "first_scuttle": "none",
                "first_grubs": False,
                "grubs_count": 0,
                "first_dragon": False,
                "dragons_count": 0,
                "first_dragon_sec": None,
                "herald": False,
                "atakhan": False if has_atakhan_era else None,
                "baron": False,
                "plates": {"top": 0, "mid": 0, "bot": 0},
                "early_kill_uvs": [],
                "raw_kill_uvs": [],
            }

        # Kills & First Blood
        fb_assigned = False
        for kl in g.get("early_kills", []):
            ktid = pid_to_team.get(kl["killer_id"], "")
            if ktid in m_out:
                if (kl.get("first_blood") or not fb_assigned) and not fb_assigned:
                    m_out[ktid]["first_blood"] = True
                    fb_assigned = True
                if kl["clock"] <= 840 and kl.get("x") is not None and kl.get("y") is not None:
                    m_out[ktid]["early_kill_uvs"].append(normalize_xy(kl["x"], kl["y"], tsides[ktid]))
                    m_out[ktid]["raw_kill_uvs"].append(raw_uv(kl["x"], kl["y"]))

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
                raw_sc = "top" if "Top" in oname else "bot"
                # Note: Summoner's Rift Top river scuttle is always upper-left (Top), Bot river is lower-right (Bot)!
                m_out[otid]["first_scuttle"] = raw_sc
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
            elif "Atakhan" in oname and has_atakhan_era:
                m_out[otid]["atakhan"] = True
            elif "Baron" in oname:
                m_out[otid]["baron"] = True

        # Turret Plates (0..14m)
        for pl in g.get("plates", []):
            ptid = pid_to_team.get(pl["player_id"], "")
            if ptid in m_out and pl["clock"] <= 900:
                m_out[ptid]["plates"][pl["lane"]] += 1

        g["macro"] = m_out


def build_team_dossiers_and_dna(corpus: IngestedCorpus) -> dict[str, Any]:
    """
    Build comprehensive aggregate team dossiers:
      - Active 5-player starting lineup + substitute rotation history
      - Coaching staff regimes + 6-Dimension Coach Draft DNA
      - Meta Flex vs. Roster-Verified Flex & Fake/Pocket Flex flags
      - Evidence-graded Draft & Early-Macro Tells (z * log(1+n), 90% Wilson CI)
      - Data-backed "How to Win" conditional drop-off insights
      - Self-Scout ("Protect Our Picks" respect-ban targets)
      - 24x24 Rift early-pressure grid + Jungler-conditioned Plan Read table
    """
    all_games = corpus.games
    if not all_games:
        return {}

    ref_dt = max(parse_iso_utc(g["started_at"]) for g in all_games)

    # Determine active patch window (latest 3 patches in corpus)
    all_patches_sorted = sorted({g["patch"] for g in all_games if g["patch"]}, key=parse_patch_tuple)
    recent_patches = set(all_patches_sorted[-4:]) if len(all_patches_sorted) >= 4 else set(all_patches_sorted)

    # 1. Global champion role distribution & patch-isolated meta presence
    global_champ_roles: dict[str, Counter[str]] = defaultdict(Counter)
    patch_pick_counts: Counter[str] = Counter()
    patch_ban_counts: Counter[str] = Counter()
    patch_fp1_counts: Counter[str] = Counter()
    patch_window_games = 0

    all_pick_counts: Counter[str] = Counter()
    all_win_counts: Counter[str] = Counter()
    all_ban_counts: Counter[str] = Counter()

    for g in all_games:
        in_patch_win = g["patch"] in recent_patches
        if in_patch_win:
            patch_window_games += 1
        seen_bans_in_g: set[str] = set()
        first_pick_done = False
        for da in g["draft_actions"]:
            cn = da["character_name"]
            if not cn:
                continue
            if da["type"] == "ban":
                all_ban_counts[cn] += 1
                if in_patch_win and cn not in seen_bans_in_g:
                    patch_ban_counts[cn] += 1
                    seen_bans_in_g.add(cn)
            elif da["type"] == "pick":
                if not first_pick_done:
                    first_pick_done = True
                    if in_patch_win:
                        patch_fp1_counts[cn] += 1
        for r in g["roster"]:
            cn = r["character_name"]
            rl = r.get("role", "")
            if cn and rl:
                global_champ_roles[cn][rl] += 1
                all_pick_counts[cn] += 1
                if r["team_id"] == g["winner_team_id"]:
                    all_win_counts[cn] += 1
                if in_patch_win:
                    patch_pick_counts[cn] += 1

    # Top patch meta champions (top 14 by presence in recent patch window)
    patch_presence: dict[str, float] = {}
    for cn in corpus.characters:
        pres = (patch_pick_counts[cn] + patch_ban_counts[cn]) / max(1, patch_window_games)
        patch_presence[cn] = round(min(1.0, pres), 4)
    top_patch_ops = {
        cn for cn, _ in sorted(patch_presence.items(), key=lambda x: x[1], reverse=True)[:15]
    }

    # Global flex classification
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

    # 2. League-wide baseline rates (for Coach DNA & Statistical Tells)
    lg_totals = Counter()
    lg_hits = Counter()
    # Pre-index player cumulative comfort before each game for accurate target-ban detection!
    running_player_champ_games: dict[tuple[str, str], int] = Counter()
    running_player_total_games: Counter[str] = Counter()

    # Also track per-game dynamic annotations for each team
    team_games_map: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for g in all_games:
        t1, t2 = g["team1_id"], g["team2_id"]
        roster_by_team: dict[str, list[dict[str, Any]]] = {t1: [], t2: []}
        for r in g["roster"]:
            if r["team_id"] in roster_by_team:
                roster_by_team[r["team_id"]].append(r)

        # Snapshot pre-game comfort pools of the two participating lineups
        opp_comfort_champs: dict[str, set[str]] = {t1: set(), t2: set()}
        for tid_self, tid_opp in ((t1, t2), (t2, t1)):
            for r in roster_by_team[tid_opp]:
                pid = r["player_id"]
                p_tot = running_player_total_games[pid]
                # Find champs this enemy player played >= 3 times (or >=20% of games) prior to today
                for cn_cand in corpus.characters:
                    cg = running_player_champ_games[(pid, cn_cand)]
                    if cg >= 3 or (p_tot >= 4 and cg / max(1, p_tot) >= 0.22):
                        opp_comfort_champs[tid_self].add(cn_cand)

        g["pregame_target_sets"] = opp_comfort_champs
        team_games_map[t1].append(g)
        team_games_map[t2].append(g)

        # League baseline counters
        for tid in (t1, t2):
            m = g["macro"][tid]
            lg_totals["games"] += 1
            if m["first_blood"]:
                lg_hits["first_blood"] += 1
            if m["first_grubs"]:
                lg_hits["first_grubs"] += 1
            if m["first_dragon"]:
                lg_hits["first_dragon"] += 1
            if m["herald"]:
                lg_hits["herald"] += 1
            if m["lane_swap"]:
                lg_hits["lane_swap"] += 1
            if m["jungle_start"] in ("top", "bot"):
                lg_totals["j_start"] += 1
                if m["jungle_start"] == "top":
                    lg_hits["j_start_top"] += 1
            if m["first_gank_lane"] != "none":
                lg_totals["f_gank"] += 1
                lg_hits[f"gank_{m['first_gank_lane']}"] += 1
            if g["started_at"] >= "2026-01-01":
                lg_totals["g2026"] += 1
                if m["map_side"] == "red" and m["is_first_pick"]:
                    lg_hits["red_fp_2026"] += 1

        # Update running player histories AFTER recording pregame state
        for r in g["roster"]:
            running_player_champ_games[(r["player_id"], r["character_name"])] += 1
            running_player_total_games[r["player_id"]] += 1

    league_baselines = {
        "first_blood": round(lg_hits["first_blood"] / max(1, lg_totals["games"]), 4),
        "first_grubs": round(lg_hits["first_grubs"] / max(1, lg_totals["games"]), 4),
        "first_dragon": round(lg_hits["first_dragon"] / max(1, lg_totals["games"]), 4),
        "herald": round(lg_hits["herald"] / max(1, lg_totals["games"]), 4),
        "lane_swap": round(lg_hits["lane_swap"] / max(1, lg_totals["games"]), 4),
        "jungle_start_top": round(lg_hits["j_start_top"] / max(1, lg_totals["j_start"]), 4),
        "gank_top": round(lg_hits["gank_top"] / max(1, lg_totals["f_gank"]), 4),
        "gank_mid": round(lg_hits["gank_mid"] / max(1, lg_totals["f_gank"]), 4),
        "gank_bot": round(lg_hits["gank_bot"] / max(1, lg_totals["f_gank"]), 4),
        "red_fp_2026": round(lg_hits["red_fp_2026"] / max(1, lg_totals["g2026"]), 4),
    }

    # 3. Build Per-Team Dossiers (focusing on all teams with >= 6 games)
    team_dossiers: dict[str, dict[str, Any]] = {}

    for tid, tgames in team_games_map.items():
        if len(tgames) < 4:
            continue
        tmeta = corpus.teams.get(tid, {})
        tname = tmeta.get("name") or (
            tgames[-1]["team1_name"] if tgames[-1]["team1_id"] == tid else tgames[-1]["team2_name"]
        )

        # Group games by Coaching Regime + identify active latest regime
        regimes_seen: dict[str, dict[str, Any]] = {}
        game_regime_ids: list[str] = []
        for g in tgames:
            reg: CoachingRegime = resolve_coaching_regime(tname, g["started_at"], g.get("event", ""))
            game_regime_ids.append(reg.regime_id)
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

        # Active 5-player starting lineup + substitute rotation per role
        role_players_hist: dict[str, dict[str, dict[str, Any]]] = {r: {} for r in ROLES}
        # Recent window for Hot-Streak detection (last 10 team games)
        recent_10_gids = {g["game_id"] for g in tgames[-10:]}

        team_champ_roles: dict[str, Counter[str]] = defaultdict(Counter)

        for g in tgames:
            won_g = g["winner_team_id"] == tid
            in_rec10 = g["game_id"] in recent_10_gids
            for r in g["roster"]:
                if r["team_id"] != tid:
                    continue
                rl = r.get("role", "")
                if rl not in ROLES:
                    continue
                pid = r["player_id"]
                pname = r["player_name"]
                cn = r["character_name"]
                team_champ_roles[cn][rl] += 1

                ph = role_players_hist[rl].get(pid)
                if ph is None:
                    ph = {
                        "player_id": pid,
                        "player_name": pname,
                        "role": rl,
                        "games": 0,
                        "wins": 0,
                        "first_seen": g["started_at"][:10],
                        "last_seen": g["started_at"][:10],
                        "champ_counts": Counter(),
                        "champ_wins": Counter(),
                        "recent_counts": Counter(),
                        "recent_wins": Counter(),
                        "last_patch_by_champ": {},
                    }
                    role_players_hist[rl][pid] = ph
                ph["games"] += 1
                if won_g:
                    ph["wins"] += 1
                ph["last_seen"] = max(ph["last_seen"], g["started_at"][:10])
                ph["champ_counts"][cn] += 1
                if won_g:
                    ph["champ_wins"][cn] += 1
                ph["last_patch_by_champ"][cn] = g["patch"]
                if in_rec10:
                    ph["recent_counts"][cn] += 1
                    if won_g:
                        ph["recent_wins"][cn] += 1

        active_lineup: dict[str, dict[str, Any]] = {}
        substitutes: list[dict[str, Any]] = []

        for rl in ROLES:
            candidates = sorted(
                role_players_hist[rl].values(),
                key=lambda x: (x["last_seen"], x["games"]),
                reverse=True,
            )
            for idx_c, cand in enumerate(candidates):
                pool_entries = []
                for cn, cg in cand["champ_counts"].most_common():
                    cw = cand["champ_wins"][cn]
                    rc_g = cand["recent_counts"][cn]
                    rc_w = cand["recent_wins"][cn]
                    hot_streak = (rc_g >= 3 and rc_w / rc_g >= 0.66) or (rc_g >= 2 and rc_w == rc_g and cg <= 4)
                    g_prob = global_role_probs.get(cn, {}).get(rl, 0.0)
                    pocket_flex = cg >= 2 and g_prob < 0.12
                    pool_entries.append(
                        {
                            "champion": cn,
                            "games": cg,
                            "wins": cw,
                            "raw_wr": round(cw / cg, 3),
                            "eb_wr": eb_shrink(cw, cg, 0.50, kappa=5.0),
                            "wilson_90": list(wilson_interval_90(cw, cg)),
                            "recent_games": rc_g,
                            "recent_wins": rc_w,
                            "hot_streak": hot_streak,
                            "pocket_flex": pocket_flex,
                            "patch_meta_presence": patch_presence.get(cn, 0.0),
                            "tier": "comfort" if cg >= 3 else ("familiar" if cg == 2 else "pocket"),
                        }
                    )
                formatted_player = {
                    "player_id": cand["player_id"],
                    "player_name": cand["player_name"],
                    "role": rl,
                    "is_starter": idx_c == 0,
                    "games": cand["games"],
                    "wins": cand["wins"],
                    "win_rate": round(cand["wins"] / max(1, cand["games"]), 3),
                    "first_seen": cand["first_seen"],
                    "last_seen": cand["last_seen"],
                    "comfort_count_ge3": sum(1 for e in pool_entries if e["games"] >= 3),
                    "played_distinct": len(pool_entries),
                    "pool": pool_entries,
                }
                if idx_c == 0:
                    active_lineup[rl] = formatted_player
                else:
                    substitutes.append(formatted_player)

        # Team Flex Matrix (Fake Flex vs Verified Roster Flex)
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
                    "global_roles": {r: p for r, p in global_role_probs.get(cn, {}).items() if p >= 0.08},
                }
            )
        flex_report.sort(key=lambda x: x["total_games"], reverse=True)

        # Compute 6-Dimension Coach Draft DNA (for active coaching regime, falling back to full team if <8 regime games)
        regime_games = [
            g for g, rid in zip(tgames, game_regime_ids) if rid == latest_regime_id
        ]
        dna_games = regime_games if len(regime_games) >= 8 else tgames

        p1_bans_total = p1_target_bans = p1_meta_bans = 0
        p2_bans_total = p2_role_pinch_bans = p2_self_protect_bans = 0
        early_blind_roles: Counter[str] = Counter()
        late_counter_roles: Counter[str] = Counter()
        comfort_picks = meta_picks = total_dna_picks = 0
        archetype_counts: Counter[str] = Counter()
        g12_archetypes: list[str] = []
        g3p_pivots = g3p_total = 0
        g3p_comfort = g3p_picks_total = 0

        # 2026 First Selection choices after a loss in multi-game series (when team holds First Selection!)
        fs_opportunities = fs_chose_blue = fs_chose_fp = 0
        red_fp_2026_k = red_2026_n = 0

        # Group dna_games by series for post-loss First Selection & G3+ pivot measurement
        by_ser: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for g in dna_games:
            by_ser[g["series_id"]].append(g)

        active_comfort_lookup: set[tuple[str, str]] = set()
        for rl, pl_obj in active_lineup.items():
            for pe in pl_obj["pool"][:4]:
                if pe["games"] >= 2:
                    active_comfort_lookup.add((pl_obj["player_id"], pe["champion"]))

        for g in dna_games:
            da = g["draft_actions"]
            m = g["macro"][tid]
            if g["started_at"] >= "2026-01-01" and m["map_side"] == "red":
                red_2026_n += 1
                if m["is_first_pick"]:
                    red_fp_2026_k += 1

            # Map picked champion -> role for this team & opponent in this game
            our_char_role: dict[str, str] = {}
            opp_char_role: dict[str, str] = {}
            our_archetypes_in_g: Counter[str] = Counter()
            for r in g["roster"]:
                cn = r["character_name"]
                rl = r.get("role", "")
                if r["team_id"] == tid:
                    our_char_role[cn] = rl
                    total_dna_picks += 1
                    if (r["player_id"], cn) in active_comfort_lookup:
                        comfort_picks += 1
                    if cn in top_patch_ops:
                        meta_picks += 1
                    tr = get_champ_trait(cn)
                    our_archetypes_in_g[tr.archetype] += 1
                    if g["game_number"] >= 3:
                        g3p_picks_total += 1
                        if (r["player_id"], cn) in active_comfort_lookup:
                            g3p_comfort += 1
                else:
                    opp_char_role[cn] = rl

            if our_archetypes_in_g:
                dom_arch = our_archetypes_in_g.most_common(1)[0][0]
                archetype_counts[dom_arch] += 1

            if len(da) == 20:
                t_targets = g.get("pregame_target_sets", {}).get(tid, set())
                # Phase 1 bans (seq 1..6)
                for step in da[:6]:
                    if step["team_id"] == tid and step["type"] == "ban":
                        p1_bans_total += 1
                        b_ch = step["character_name"]
                        if b_ch in t_targets:
                            p1_target_bans += 1
                        if b_ch in top_patch_ops:
                            p1_meta_bans += 1

                # Phase 1 picks (seq 7..12): first 2 picks of our team = early blind anchors
                our_p1_picks = [s for s in da[6:12] if s["team_id"] == tid and s["type"] == "pick"]
                for s in our_p1_picks[:2]:
                    rl = our_char_role.get(s["character_name"], "")
                    if rl:
                        early_blind_roles[rl] += 1

                # Opp already-locked roles after Phase 1 picks
                opp_locked_p1_roles = {
                    opp_char_role.get(s["character_name"], "")
                    for s in da[6:12]
                    if s["team_id"] != tid and s["type"] == "pick"
                } - {""}
                opp_open_p2_roles = set(ROLES) - opp_locked_p1_roles

                # Phase 2 bans (seq 13..16)
                for step in da[12:16]:
                    if step["team_id"] == tid and step["type"] == "ban":
                        p2_bans_total += 1
                        b_ch = step["character_name"]
                        b_pri_roles = set(get_champ_trait(b_ch).prior_roles[:2])
                        if b_pri_roles & opp_open_p2_roles:
                            p2_role_pinch_bans += 1
                        else:
                            p2_self_protect_bans += 1

                # Final counter-pick slot (our last pick in Phase 2, seq 17..20)
                our_p2_picks = [s for s in da[16:20] if s["team_id"] == tid and s["type"] == "pick"]
                if our_p2_picks:
                    last_rl = our_char_role.get(our_p2_picks[-1]["character_name"], "")
                    if last_rl:
                        late_counter_roles[last_rl] += 1

        # Series-level First Selection after losing previous game & G3+ pivot rate
        for _sid, sgames in by_ser.items():
            sgames_sorted = sorted(sgames, key=lambda x: x["game_number"])
            g1_arch = None
            for idx_sg, sg in enumerate(sgames_sorted):
                # G1 archetype vs G3+ pivot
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

                # Post-loss First Selection choice in 2026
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

        coach_dna = {
            "active_regime": regimes_seen[latest_regime_id],
            "all_regimes": list(regimes_seen.values()),
            "sample_games": len(dna_games),
            "phase1_target_ban_rate": round(p1_target_bans / max(1, p1_bans_total), 3),
            "phase1_meta_ban_rate": round(p1_meta_bans / max(1, p1_bans_total), 3),
            "phase1_bans_n": p1_bans_total,
            "phase2_role_pinch_rate": round(p2_role_pinch_bans / max(1, p2_bans_total), 3),
            "phase2_self_protect_rate": round(p2_self_protect_bans / max(1, p2_bans_total), 3),
            "phase2_bans_n": p2_bans_total,
            "first_selection_2026": {
                "post_loss_opportunities": fs_opportunities,
                "chose_blue_side_rate": round(fs_chose_blue / max(1, fs_opportunities), 3),
                "retained_first_pick_rate": round(fs_chose_fp / max(1, fs_opportunities), 3),
                "red_side_first_pick_rate": round(red_fp_2026_k / max(1, red_2026_n), 3),
                "red_side_2026_n": red_2026_n,
            },
            "early_blind_role_shares": {r: round(early_blind_roles[r] / eb_tot, 3) for r in ROLES},
            "counter_pick_role_shares": {r: round(late_counter_roles[r] / lc_tot, 3) for r in ROLES},
            "player_comfort_pick_rate": round(comfort_picks / max(1, total_dna_picks), 3),
            "patch_meta_pick_rate": round(meta_picks / max(1, total_dna_picks), 3),
            "preferred_archetypes": [
                {"archetype": a, "share": round(c / arch_tot, 3), "games": c}
                for a, c in archetype_counts.most_common(4)
            ],
            "fearless_g3_plus": {
                "games": g3p_total,
                "archetype_pivot_rate": round(g3p_pivots / max(1, g3p_total), 3),
                "comfort_retention_rate": round(g3p_comfort / max(1, g3p_picks_total), 3),
            },
        }

        # Macro Profile + 24x24 Early-Kill Spatial Grid + Jungler-Conditioned Plan Read
        grid_24 = [[0 for _ in range(24)] for _ in range(24)]
        m_counts = Counter()
        plate_totals = Counter()
        durations = []
        blue_g = blue_w = red_g = red_w = fp_g = fp_w = sp_g = sp_w = 0
        atakhan_n = atakhan_k = 0
        jungler_macro: dict[str, Counter[str]] = defaultdict(Counter)

        # Tournament split calibration (latest event vs historical prior)
        latest_event = tgames[-1].get("event", "")
        recent_ev_games = [g for g in tgames if g.get("event") == latest_event]

        for g in tgames:
            m = g["macro"][tid]
            won_g = m["won"]
            if g["duration_sec"] > 300:
                durations.append(g["duration_sec"])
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

            for flag in ("first_blood", "first_grubs", "first_dragon", "herald", "baron", "lane_swap"):
                if m[flag]:
                    m_counts[flag] += 1
            if m["atakhan"] is not None:
                atakhan_n += 1
                if m["atakhan"]:
                    atakhan_k += 1
            if m["jungle_start"] in ("top", "bot"):
                m_counts["j_known"] += 1
                m_counts[f"j_start_{m['jungle_start']}"] += 1
            if m["first_gank_lane"] != "none":
                m_counts["gank_known"] += 1
                m_counts[f"gank_{m['first_gank_lane']}"] += 1
            if m["first_scuttle"] in ("top", "bot"):
                m_counts["scuttle_known"] += 1
                m_counts[f"scuttle_{m['first_scuttle']}"] += 1

            for ln in ("top", "mid", "bot"):
                plate_totals[ln] += m["plates"][ln]

            for u, v in m["early_kill_uvs"]:
                gx = min(23, max(0, int(u * 24)))
                gy = min(23, max(0, int(v * 24)))
                grid_24[gy][gx] += 1

            # Jungler-specific early-game behavior for live draft Plan Read
            j_champ = next(
                (r["character_name"] for r in g["roster"] if r["team_id"] == tid and r.get("role") == "jungle"),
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

        ng = len(tgames)
        tot_plates = max(1, plate_totals["top"] + plate_totals["mid"] + plate_totals["bot"])
        team_js_top = eb_shrink(m_counts["j_start_top"], m_counts["j_known"], league_baselines["jungle_start_top"], 6.0)
        team_grubs = eb_shrink(m_counts["first_grubs"], ng, league_baselines["first_grubs"], 6.0)
        team_drake = eb_shrink(m_counts["first_dragon"], ng, league_baselines["first_dragon"], 6.0)

        jungler_plan_reads: dict[str, dict[str, Any]] = {}
        for jc, jm in jungler_macro.items():
            if jm["n"] < 2:
                continue
            top_gank_lane = max(("top", "mid", "bot"), key=lambda ln: jm[f"gank_{ln}"])
            jungler_plan_reads[jc] = {
                "games": jm["n"],
                "start_top_prob": eb_shrink(jm["js_top"], jm["js_n"], team_js_top, kappa=4.0),
                "first_grubs_prob": eb_shrink(jm["grubs"], jm["n"], team_grubs, kappa=4.0),
                "first_dragon_prob": eb_shrink(jm["dragon"], jm["n"], team_drake, kappa=4.0),
                "primary_gank_lane": top_gank_lane,
                "gank_counts": {ln: jm[f"gank_{ln}"] for ln in ("top", "mid", "bot")},
            }

        # Tournament Drift Detection (Latest tournament vs full historical baseline)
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
            "grubs_drift": round((ev_grubs_k / max(1, ev_ng)) - (m_counts["first_grubs"] / ng), 3) if ev_ng >= 5 else 0.0,
            "historical_dragon_rate": round(m_counts["first_dragon"] / ng, 3),
            "event_dragon_rate": round(ev_drake_k / max(1, ev_ng), 3),
            "dragon_drift": round((ev_drake_k / max(1, ev_ng)) - (m_counts["first_dragon"] / ng), 3) if ev_ng >= 5 else 0.0,
        }

        macro_profile = {
            "games": ng,
            "wins": sum(1 for g in tgames if g["winner_team_id"] == tid),
            "avg_duration_sec": int(sum(durations) / max(1, len(durations))),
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
            "atakhan_2025_only": (
                {
                    "k": atakhan_k,
                    "n": atakhan_n,
                    "rate": round(atakhan_k / atakhan_n, 3),
                }
                if atakhan_n > 0
                else None
            ),
            "jungle_start_top": {
                "k": m_counts["j_start_top"],
                "n": m_counts["j_known"],
                "rate": round(m_counts["j_start_top"] / max(1, m_counts["j_known"]), 3),
                "wilson_90": list(wilson_interval_90(m_counts["j_start_top"], m_counts["j_known"])),
            },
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
            "early_kill_grid_24": grid_24,
            "jungler_plan_reads": jungler_plan_reads,
            "tournament_calibration": tournament_calibration,
        }

        # Draft Priority, Respect Bans ("Protect Picks"), Statistical Tells & "How to Win" Cards
        fp1_picks: Counter[str] = Counter()
        first_rot_picks: Counter[str] = Counter()
        bans_by_team_p1: Counter[str] = Counter()
        bans_against_team: Counter[str] = Counter()
        champ_team_games: Counter[str] = Counter()
        champ_team_wins: Counter[str] = Counter()
        team_wins_total = macro_profile["wins"]

        for g in dna_games:
            da = g["draft_actions"]
            won_g = g["winner_team_id"] == tid
            for r in g["roster"]:
                if r["team_id"] == tid:
                    champ_team_games[r["character_name"]] += 1
                    if won_g:
                        champ_team_wins[r["character_name"]] += 1
            if len(da) == 20:
                for s in da[:6]:
                    if s["type"] == "ban":
                        if s["team_id"] == tid:
                            bans_by_team_p1[s["character_name"]] += 1
                        else:
                            bans_against_team[s["character_name"]] += 1
                if da[6]["team_id"] == tid and da[6]["type"] == "pick":
                    fp1_picks[da[6]["character_name"]] += 1
                for s in da[6:12]:
                    if s["team_id"] == tid and s["type"] == "pick":
                        first_rot_picks[s["character_name"]] += 1

        # Self-Scout / Protect Our Picks (champions opponents target-ban against this team AND our active players play!)
        active_champ_owner: dict[str, tuple[str, str, int, float]] = {}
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
                        )

        protect_our_picks = []
        dna_ng = max(1, len(dna_games))
        for cn, b_cnt in bans_against_team.most_common(15):
            owner = active_champ_owner.get(cn)
            if not owner and b_cnt < 4:
                continue
            protect_our_picks.append(
                {
                    "champion": cn,
                    "banned_against_k": b_cnt,
                    "games_n": dna_ng,
                    "ban_against_rate": round(b_cnt / dna_ng, 3),
                    "wilson_90": list(wilson_interval_90(b_cnt, dna_ng)),
                    "player_name": owner[0] if owner else "Team Priority",
                    "role": owner[1] if owner else get_champ_trait(cn).prior_roles[0],
                    "player_games": owner[2] if owner else champ_team_games[cn],
                    "player_wr": owner[3] if owner else round(champ_team_wins[cn] / max(1, champ_team_games[cn]), 3),
                }
            )

        # Statistical Tells ranked by |z| * log(1 + n)
        candidate_tells: list[dict[str, Any]] = []
        macro_checks = [
            ("Early Voidgrub Priority", m_counts["first_grubs"], ng, league_baselines["first_grubs"], "macro"),
            ("First Dragon Control", m_counts["first_dragon"], ng, league_baselines["first_dragon"], "macro"),
            ("Top-Quadrant Jungle Start", m_counts["j_start_top"], m_counts["j_known"], league_baselines["jungle_start_top"], "macro"),
            ("Early Lane-Swap Frequency", m_counts["lane_swap"], ng, league_baselines["lane_swap"], "macro"),
            ("First Blood Aggression", m_counts["first_blood"], ng, league_baselines["first_blood"], "macro"),
        ]
        for label, k_v, n_v, base_p, fam in macro_checks:
            if n_v < 6:
                continue
            z_v = z_score_vs_baseline(k_v, n_v, base_p)
            if abs(z_v) >= 1.15:
                rank_score = abs(z_v) * math.log1p(n_v)
                candidate_tells.append(
                    {
                        "family": fam,
                        "label": label,
                        "k": k_v,
                        "n": n_v,
                        "rate": round(k_v / n_v, 3),
                        "league_rate": round(base_p, 3),
                        "z_score": round(z_v, 2),
                        "rank_score": round(rank_score, 3),
                        "wilson_90": list(wilson_interval_90(k_v, n_v)),
                        "grade": evidence_grade(n_v, abs(z_v)),
                    }
                )

        for cn, r1_k in first_rot_picks.most_common(6):
            if r1_k < 4:
                continue
            lg_r1_p = max(0.03, all_pick_counts[cn] / max(1, len(all_games)))
            z_v = z_score_vs_baseline(r1_k, dna_ng, lg_r1_p)
            rank_score = abs(z_v) * math.log1p(dna_ng)
            candidate_tells.append(
                {
                    "family": "draft",
                    "label": f"First-Rotation Priority: {cn}",
                    "champion": cn,
                    "k": r1_k,
                    "n": dna_ng,
                    "rate": round(r1_k / dna_ng, 3),
                    "league_rate": round(lg_r1_p, 3),
                    "z_score": round(z_v, 2),
                    "rank_score": round(rank_score, 3),
                    "wilson_90": list(wilson_interval_90(r1_k, dna_ng)),
                    "grade": evidence_grade(dna_ng, abs(z_v)),
                }
            )

        candidate_tells.sort(key=lambda x: x["rank_score"], reverse=True)

        # Data-Backed "How to Win" Insights (Conditional Win-Rate Drop when denied / Priority comfort anchors + Pinch targets!)
        how_to_win_cards: list[dict[str, Any]] = []
        base_team_wr = sum(1 for g in dna_games if g["winner_team_id"] == tid) / dna_ng

        for rl, pl_obj in active_lineup.items():
            for pe in pl_obj["pool"][:3]:
                cn = pe["champion"]
                cg = champ_team_games[cn]
                cw = champ_team_wins[cn]
                if cg < 4:
                    continue
                with_wr = cw / cg
                without_n = dna_ng - cg
                if without_n < 4:
                    continue
                without_w = sum(1 for g in dna_games if g["winner_team_id"] == tid) - cw
                without_wr = without_w / without_n
                delta_drop = round(with_wr - without_wr, 3)
                if delta_drop >= 0.08 or (cg >= 6 and with_wr >= 0.62):
                    how_to_win_cards.append(
                        {
                            "type": "priority_denial",
                            "champion": cn,
                            "player_name": pl_obj["player_name"],
                            "role": rl,
                            "with_k": cw,
                            "with_n": cg,
                            "with_wr": round(with_wr, 3),
                            "without_wr": round(without_wr, 3),
                            "wr_drop_when_denied": max(0.0, delta_drop),
                            "hot_streak": pe["hot_streak"],
                            "wilson_90": pe["wilson_90"],
                            "grade": evidence_grade(cg, abs(delta_drop) * 4.0),
                            "impact_score": round((delta_drop + 0.12) * math.log1p(cg) + (0.25 if pe["hot_streak"] else 0.0), 3),
                        }
                    )

        # Add Fearless Pool-Pinch Vulnerability card for the shallowest active starter
        shallowest = min(
            active_lineup.values(),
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
                "grade": "strong" if shallowest["games"] >= 15 else "moderate",
                "impact_score": round(1.1 / max(1, shallowest["comfort_count_ge3"]), 3),
            }
        )
        how_to_win_cards.sort(key=lambda x: x["impact_score"], reverse=True)

        team_events_list = [e.strip() for e in (tmeta.get("events") or "").split(";") if e.strip()]
        explorer_slices = build_team_scouting_explorer(
            tid=tid,
            team_name=tname,
            events=team_events_list,
            tgames=tgames,
            active_champ_owner=active_champ_owner,
        )

        team_dossiers[tid] = {
            "team_id": tid,
            "team_name": tname,
            "events": team_events_list,
            "last_seen": tgames[-1]["started_at"][:10],
            "active_lineup": active_lineup,
            "substitutes": substitutes[:6],
            "coach_dna": coach_dna,
            "flex_matrix": flex_report[:14],
            "macro": macro_profile,
            "tells": candidate_tells[:10],
            "how_to_win": how_to_win_cards[:6],
            "protect_our_picks": protect_our_picks[:8],
            "frequent_bans_phase1": [
                {"champion": cn, "k": cnt, "n": dna_ng, "rate": round(cnt / dna_ng, 3)}
                for cn, cnt in bans_by_team_p1.most_common(8)
            ],
            "first_pick_favorites": [
                {"champion": cn, "k": cnt, "n": fp_g, "rate": round(cnt / max(1, fp_g), 3)}
                for cn, cnt in fp1_picks.most_common(6)
                if fp_g > 0
            ],
            "base_win_rate": round(base_team_wr, 3),
            "explorer": explorer_slices,
        }

    return {
        "ref_date": ref_dt.strftime("%Y-%m-%d"),
        "active_patch_window": sorted(recent_patches, key=parse_patch_tuple),
        "all_patches": all_patches_sorted,
        "global_role_probs": global_role_probs,
        "global_flex_champions": sorted(global_flex_champs),
        "patch_presence": patch_presence,
        "league_baselines": league_baselines,
        "teams": team_dossiers,
    }
