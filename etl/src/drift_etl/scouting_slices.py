"""
Multi-Scenario Team Scouting Explorer Slices (`All`, `Blue`, `Red`, `1st Pick`,
`2nd Pick`, `2026 Red + 1st Pick`, `Fearless G3-5`) with Dual-Era support
(`active_era` [2026 default] vs lean `all_time` summary keeping total data < 4 MB `NFR-02`).

V3 Upgrades:
- Every scenario slice carries real data-driven 2D jungle pathing polylines
  (`jungle_path_top`, `jungle_path_bot`), Warding & Vision discipline (`avg_control_wards`,
  `avg_wards_cleared_per_min`, `avg_oracle_lens_sec`), Baron Power Play gold delta,
  Closeout% / Comeback% (`majorMoneyLead`/`Deficit`), and sparse 24x24 kill grid.
- Compact mode for `explorer_all_time` trims impossible/redundant slices (`red_fp` 2025)
  to keep total `web/public/data/` cleanly under `< 4.0 MB` (`NFR-02`).
"""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Set

from .ontology import ROLES, get_champ_trait


def classify_team_region(events: list[str], team_name: str) -> str:
    joined = " ".join(events).upper() + " " + team_name.upper()
    if any(k in joined for k in ("LCK", "KESPA")):
        return "LCK"
    if any(k in joined for k in ("LEC", "EMEA", "LFL", "NLC", "PRM", "LVP")):
        return "LEC / EMEA"
    if any(k in joined for k in ("LCS", "LTA", "NACL", "CBLOL")):
        return "LCS / Americas"
    return "LCS / Americas"


def _avg_path_buckets(
    path_samples: List[List[Optional[List[float]]]],
) -> list[list[float]]:
    """Average 5-bucket (0:55..3:30) normalized (u, v) jungler waypoints into a clean polyline."""
    if len(path_samples) < 2:
        return []
    out: list[list[float]] = []
    for b_idx in range(5):
        us: list[float] = []
        vs: list[float] = []
        for sample in path_samples:
            if b_idx < len(sample) and sample[b_idx] is not None:
                pt = sample[b_idx]
                assert pt is not None
                us.append(pt[0])
                vs.append(pt[1])
        if len(us) >= 2:
            out.append([round(sum(us) / len(us), 3), round(sum(vs) / len(vs), 3)])
    return out


def _build_single_scenario_slice(
    tid: str,
    sgames: list[dict[str, Any]],
    active_champ_owner: dict[str, tuple[str, str, int, float]],
    game_idx_map: dict[str, int],
    compact: bool = False,
    is_primary_all: bool = True,
    scenario_key: str = "all",
    active_starter_pids: Optional[Set[str]] = None,
) -> dict[str, Any]:
    ng = len(sgames)
    if ng == 0:
        return {
            "summary": {
                "games": 0,
                "wins": 0,
                "wr": 0.0,
                "avg_duration_sec": 0,
                "first_blood_rate": 0.0,
                "first_scuttle_rate": 0.0,
                "first_grubs_rate": 0.0,
                "first_dragon_rate": 0.0,
                "first_turret_rate": 0.0,
                "dragon_soul_rate": 0.0,
                "herald_rate": 0.0,
                "baron_rate": 0.0,
                "lane_swap_rate": 0.0,
                "avg_gd14": None,
                "avg_gd10": None,
                "avg_vision_per_min": None,
                "avg_control_wards": None,
                "avg_wards_cleared_per_min": None,
                "avg_oracle_lens_sec": None,
                "avg_baron_power_play": None,
                "baron_power_plays_n": 0,
                "closeout_k": 0,
                "closeout_n": 0,
                "closeout_rate": None,
                "comeback_k": 0,
                "comeback_n": 0,
                "comeback_rate": None,
                "avg_forward_pct": None,
                "jungle_start_top_rate": None,
                "jungle_start_n": 0,
                "jungle_path_top": [],
                "jungle_path_bot": [],
                "first_gank_shares": {"top": 0.0, "mid": 0.0, "bot": 0.0},
                "first_gank_n": 0,
                "plate_shares": {"top": 0.0, "mid": 0.0, "bot": 0.0},
                "plates_total_n": 0,
                "kill_cells": [],
            },
            "draft_flow": {
                "draft_20_n": 0,
                "ban_phase_1": {"bans_by": [], "bans_against": []},
                "pick_phase_1": {
                    "opening_role_shares": {r: 0.2 for r in ROLES},
                    "first_turn_picks": [],
                    "followup_turn_picks": [],
                },
                "ban_phase_2": {"bans_by": [], "bans_against": []},
                "pick_phase_2": {
                    "closing_role_shares": {r: 0.2 for r in ROLES},
                    "closing_picks": [],
                },
            },
            "champion_picks": [],
            "compositions": {
                "archetypes": [],
                "duos_mid_jungle": [],
                "duos_bot_support": [],
            },
        }

    wins = 0
    durations: list[int] = []
    gd14_vals: list[float] = []
    gd10_vals: list[float] = []
    vis_vals: list[float] = []
    cw_vals: list[float] = []
    wc_m_vals: list[float] = []
    ol_vals: list[float] = []
    bpp_vals: list[float] = []
    bpp_count = 0
    closeout_k = closeout_n = 0
    comeback_k = comeback_n = 0
    fwd_vals: list[float] = []
    jpath_top_samples: List[List[Optional[List[float]]]] = []
    jpath_bot_samples: List[List[Optional[List[float]]]] = []

    m_hits: Counter[str] = Counter()
    plate_tot: Counter[str] = Counter()
    kill_grid_counts: Counter[tuple[int, int]] = Counter()

    # Draft rotation counters & compact game_log receipt indices
    b1_by: Counter[str] = Counter()
    b1_against: Counter[str] = Counter()
    b2_by: Counter[str] = Counter()
    b2_against: Counter[str] = Counter()
    b1_by_rec: dict[str, list[int]] = defaultdict(list)
    b1_ag_rec: dict[str, list[int]] = defaultdict(list)
    b2_by_rec: dict[str, list[int]] = defaultdict(list)
    b2_ag_rec: dict[str, list[int]] = defaultdict(list)
    draft_20_n = 0

    p1_roles: Counter[str] = Counter()
    p2_roles: Counter[str] = Counter()
    role_pick_order_sum: Counter[str] = Counter()
    role_pick_order_n: Counter[str] = Counter()

    gc_marks = (0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30)
    gc_all: dict[int, list[int]] = {mk: [] for mk in gc_marks}
    gc_wins: dict[int, list[int]] = {mk: [] for mk in gc_marks}
    gc_losses: dict[int, list[int]] = {mk: [] for mk in gc_marks}

    first_turn_stats: dict[tuple[str, str], list[Any]] = {}
    followup_turn_stats: dict[tuple[str, str], list[Any]] = {}
    closing_turn_stats: dict[tuple[str, str], list[Any]] = {}

    # Key champion picks and 2v2 duos by exact `(champ, player_id)` so departed players' games
    # (e.g. C9 Zven / APA) NEVER get merged into or misattributed to current starters (Tactical / Loki)!
    c_picks: Counter[tuple[str, str]] = Counter()
    c_wins: Counter[tuple[str, str]] = Counter()
    c_p1_blind: Counter[tuple[str, str]] = Counter()
    c_p2_counter: Counter[tuple[str, str]] = Counter()
    c_role_votes: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    c_player_name: dict[tuple[str, str], str] = {}
    c_gd14_vals: dict[tuple[str, str], list[float]] = defaultdict(list)
    c_receipts: dict[tuple[str, str], list[int]] = defaultdict(list)

    arch_games: Counter[str] = Counter()
    arch_wins: Counter[str] = Counter()
    arch_champs: dict[str, Counter[str]] = defaultdict(Counter)

    mj_games: Counter[tuple[str, str, str, str]] = Counter()
    mj_wins: Counter[tuple[str, str, str, str]] = Counter()
    mj_players: dict[tuple[str, str, str, str], tuple[str, str]] = {}

    bs_games: Counter[tuple[str, str, str, str]] = Counter()
    bs_wins: Counter[tuple[str, str, str, str]] = Counter()
    bs_players: dict[tuple[str, str, str, str], tuple[str, str]] = {}

    rec_cap = 0 if compact else (1 if is_primary_all else 0)
    ban_cap = 2 if compact else (4 if is_primary_all else 3)
    champ_cap = 2 if compact else (7 if is_primary_all else 3)
    turn_cap = 2 if compact else (3 if is_primary_all else 2)
    duo_cap = 2 if compact else (3 if is_primary_all else 2)
    kill_cap = 0 if compact else (20 if is_primary_all else (12 if scenario_key in ("blue", "red") else 0))

    for g in sgames:
        gidx = game_idx_map[g["game_id"]]
        m = g["macro"][tid]
        won = bool(m["won"])
        if won:
            wins += 1
        if g["duration_sec"] > 300:
            durations.append(g["duration_sec"])
        if m.get("gd14") is not None:
            gd14_vals.append(float(m["gd14"]))
        if m.get("gd10") is not None:
            gd10_vals.append(float(m["gd10"]))
        if m.get("vision_per_min") is not None and m["vision_per_min"] > 0:
            vis_vals.append(float(m["vision_per_min"]))
        if m.get("control_wards") is not None and m["control_wards"] > 0:
            cw_vals.append(float(m["control_wards"]))
        if m.get("wards_cleared_per_min") is not None and m["wards_cleared_per_min"] > 0:
            wc_m_vals.append(float(m["wards_cleared_per_min"]))
        if m.get("oracle_lens_sec") is not None:
            ol_vals.append(float(m["oracle_lens_sec"]))
        raw_bpps = m.get("baron_power_plays_raw") or ()
        if raw_bpps:
            bpp_vals.extend(float(v) for v in raw_bpps)
            bpp_count += len(raw_bpps)
        elif m.get("baron_power_play_avg") is not None:
            bpp_vals.append(float(m["baron_power_play_avg"]))
            bpp_count += int(m.get("baron_power_plays_n") or 1)
        if m.get("had_major_lead"):
            closeout_n += 1
            if won:
                closeout_k += 1
        if m.get("had_major_deficit"):
            comeback_n += 1
            if won:
                comeback_k += 1
        if m.get("forward_pct") is not None and m["forward_pct"] > 0:
            fwd_vals.append(float(m["forward_pct"]))

        if is_primary_all and not compact:
            raw_gc = g.get("gold_curve") or ()
            if raw_gc:
                sign_t = 1 if g["team1_id"] == tid else -1
                gc_by_min = {int(pt[0]): int(pt[1]) * sign_t for pt in raw_gc if len(pt) >= 2}
                for mk in gc_marks:
                    val_g = gc_by_min.get(mk)
                    if val_g is None and mk > 0:
                        if (mk - 1) in gc_by_min:
                            val_g = gc_by_min[mk - 1]
                        elif (mk + 1) in gc_by_min:
                            val_g = gc_by_min[mk + 1]
                    if val_g is not None:
                        gc_all[mk].append(val_g)
                        if won:
                            gc_wins[mk].append(val_g)
                        else:
                            gc_losses[mk].append(val_g)

        for k in (
            "first_blood",
            "first_grubs",
            "first_dragon",
            "first_turret",
            "dragon_soul",
            "herald",
            "baron",
            "lane_swap",
        ):
            if m.get(k):
                m_hits[k] += 1
        if m.get("first_scuttle") in ("top", "bot"):
            m_hits["first_scuttle"] += 1
            if m["first_scuttle"] == "top":
                m_hits["first_scuttle_top"] += 1
        if m["jungle_start"] in ("top", "bot"):
            m_hits["js_n"] += 1
            if m["jungle_start"] == "top":
                m_hits["js_top"] += 1
                if m.get("jungle_path_buckets"):
                    jpath_top_samples.append(m["jungle_path_buckets"])
            else:
                if m.get("jungle_path_buckets"):
                    jpath_bot_samples.append(m["jungle_path_buckets"])
        if m["first_gank_lane"] != "none":
            m_hits["fg_n"] += 1
            m_hits[f"fg_{m['first_gank_lane']}"] += 1
        for ln in ("top", "mid", "bot"):
            plate_tot[ln] += m["plates"][ln]

        if not compact:
            for u, v in m["early_kill_uvs"]:
                gx = min(23, max(0, int(u * 24)))
                gy = min(23, max(0, int(v * 24)))
                kill_grid_counts[(gx, gy)] += 1

        char_to_role: dict[str, str] = {}
        char_to_player: dict[str, str] = {}
        char_to_pid: dict[str, str] = {}
        role_to_entry: dict[str, tuple[str, str, str]] = {}
        opp_role_to_char: dict[str, str] = {}
        archs_in_game: Counter[str] = Counter()
        gd14_by_role = m.get("gd14_by_role") or {}

        for r in g["roster"]:
            cn_r = r["character_name"]
            rl_r = r.get("role", "") or get_champ_trait(cn_r).prior_roles[0]
            if r["team_id"] != tid:
                opp_role_to_char[rl_r] = cn_r
                continue
            cn = cn_r
            rl = rl_r
            pname = r["player_name"]
            pid_r = str(r.get("player_id") or pname)
            char_to_role[cn] = rl
            char_to_player[cn] = pname
            char_to_pid[cn] = pid_r
            role_to_entry[rl] = (cn, pname, pid_r)

            ckey = (cn, pid_r)
            c_picks[ckey] += 1
            if won:
                c_wins[ckey] += 1
            c_role_votes[ckey][rl] += 1
            c_player_name[ckey] = pname
            if rl in gd14_by_role:
                c_gd14_vals[ckey].append(float(gd14_by_role[rl]))
            c_receipts[ckey].append(gidx)

            tr = get_champ_trait(cn)
            archs_in_game[tr.archetype] += 1

        if archs_in_game:
            dom_a = archs_in_game.most_common(1)[0][0]
            arch_games[dom_a] += 1
            if won:
                arch_wins[dom_a] += 1
            for cn_used in char_to_role:
                arch_champs[dom_a][cn_used] += 1

        if "mid" in role_to_entry and "jungle" in role_to_entry:
            mc, mp, mpid = role_to_entry["mid"]
            jc, jp, jpid = role_to_entry["jungle"]
            mj_key = (mc, mpid, jc, jpid)
            mj_games[mj_key] += 1
            if won:
                mj_wins[mj_key] += 1
            mj_players[mj_key] = (mp, jp)

        if "bot" in role_to_entry and "support" in role_to_entry:
            bc, bp, bpid = role_to_entry["bot"]
            sc, sp, spid = role_to_entry["support"]
            bs_key = (bc, bpid, sc, spid)
            bs_games[bs_key] += 1
            if won:
                bs_wins[bs_key] += 1
            bs_players[bs_key] = (bp, sp)

        da = g["draft_actions"]
        if len(da) == 20:
            draft_20_n += 1
            is_fp = bool(m["is_first_pick"])

            # True same-role Blind (`my_seq < opp_lane_seq`) vs Counter (`my_seq > opp_lane_seq`)
            pick_seq_by_team_champ: dict[tuple[str, str], int] = {}
            for s_idx, s_all in enumerate(da):
                if s_all["type"] == "pick" and s_all["character_name"]:
                    pick_seq_by_team_champ[(s_all["team_id"], s_all["character_name"])] = s_idx
            opp_tid_g = g["team2_id"] if g["team1_id"] == tid else g["team1_id"]
            for rl_k, (my_cn, _my_pn, my_pid) in role_to_entry.items():
                my_seq = pick_seq_by_team_champ.get((tid, my_cn))
                opp_cn = opp_role_to_char.get(rl_k)
                opp_seq = pick_seq_by_team_champ.get((opp_tid_g, opp_cn)) if opp_cn else None
                if my_seq is not None and opp_seq is not None:
                    if my_seq < opp_seq:
                        c_p1_blind[(my_cn, my_pid)] += 1
                    else:
                        c_p2_counter[(my_cn, my_pid)] += 1

            # GOL.gg Role Pick Priority: 1.0..5.0 average team-relative pick slot per role
            team_pick_idx = 0
            for s_all in da:
                if s_all["team_id"] == tid and s_all["type"] == "pick" and s_all["character_name"]:
                    team_pick_idx += 1
                    rl_p = char_to_role.get(s_all["character_name"], get_champ_trait(s_all["character_name"]).prior_roles[0])
                    if rl_p in ROLES and team_pick_idx <= 5:
                        role_pick_order_sum[rl_p] += team_pick_idx
                        role_pick_order_n[rl_p] += 1

            # Split 20-action draft by action type (handles raw GRID seq-12/13 anomaly in 2754353 G2!)
            bans_seq = [s for s in da if s["type"] == "ban"]
            picks_seq = [s for s in da if s["type"] == "pick"]
            p1_bans = bans_seq[:6]
            p2_bans = bans_seq[6:10]
            p1_picks = picks_seq[:6]
            p2_picks = picks_seq[6:10]

            for s in p1_bans:
                cn = s["character_name"]
                if not cn:
                    continue
                if s["team_id"] == tid:
                    b1_by[cn] += 1
                    b1_by_rec[cn].append(gidx)
                else:
                    b1_against[cn] += 1
                    b1_ag_rec[cn].append(gidx)

            for p_idx, s in enumerate(p1_picks):
                if s["team_id"] != tid or s["type"] != "pick":
                    continue
                cn = s["character_name"]
                rl = char_to_role.get(cn, get_champ_trait(cn).prior_roles[0])
                pl = char_to_player.get(cn, "")
                pid_s = char_to_pid.get(cn, pl)
                p1_roles[rl] += 1

                is_opening_turn = (is_fp and p_idx == 0) or ((not is_fp) and p_idx in (1, 2))
                slot_lbl = (
                    "FP1"
                    if p_idx == 0
                    else ("SP1–2" if p_idx in (1, 2) else ("FP2–3" if p_idx in (3, 4) else "SP3"))
                )
                bucket = first_turn_stats if is_opening_turn else followup_turn_stats
                rec = bucket.setdefault((cn, pid_s), [0, 0, rl, pl, slot_lbl, []])
                rec[0] += 1
                if won:
                    rec[1] += 1
                rec[5].append(gidx)

            for s in p2_bans:
                cn = s["character_name"]
                if not cn:
                    continue
                if s["team_id"] == tid:
                    b2_by[cn] += 1
                    b2_by_rec[cn].append(gidx)
                else:
                    b2_against[cn] += 1
                    b2_ag_rec[cn].append(gidx)

            for p2_idx, s in enumerate(p2_picks):
                if s["team_id"] != tid or s["type"] != "pick":
                    continue
                cn = s["character_name"]
                rl = char_to_role.get(cn, get_champ_trait(cn).prior_roles[0])
                pl = char_to_player.get(cn, "")
                pid_s = char_to_pid.get(cn, pl)
                p2_roles[rl] += 1

                rec = closing_turn_stats.setdefault((cn, pid_s), [0, 0, rl, pl, 0, []])
                rec[0] += 1
                if won:
                    rec[1] += 1
                if p2_idx == len(p2_picks) - 1:
                    rec[4] += 1
                rec[5].append(gidx)

    d_denom = max(1, draft_20_n)
    p1_tot = max(1, sum(p1_roles.values()))
    p2_tot = max(1, sum(p2_roles.values()))
    pl_tot_n = sum(plate_tot.values())
    pl_sum = max(1, pl_tot_n)
    fg_n = m_hits["fg_n"]
    fg_sum = max(1, fg_n)

    def _fmt_bans_by(cnt: Counter[str], rec_map: dict[str, list[int]], limit: int) -> list[dict[str, Any]]:
        out = []
        for ch_nm, c in cnt.most_common(limit):
            row_b: dict[str, Any] = {
                "champion": ch_nm,
                "count": c,
                "rate": round(c / d_denom, 3),
                "role": get_champ_trait(ch_nm).prior_roles[0],
            }
            if rec_cap > 0 and rec_map[ch_nm]:
                row_b["receipt_ids"] = rec_map[ch_nm][-rec_cap:][::-1]
            out.append(row_b)
        return out

    def _fmt_bans_against(cnt: Counter[str], rec_map: dict[str, list[int]], limit: int) -> list[dict[str, Any]]:
        out = []
        for ch_nm, c in cnt.most_common(limit):
            owner = active_champ_owner.get(ch_nm)
            row_a: dict[str, Any] = {
                "champion": ch_nm,
                "count": c,
                "rate": round(c / d_denom, 3),
                "target_player": owner[0] if owner else "",
                "role": owner[1] if owner else get_champ_trait(ch_nm).prior_roles[0],
            }
            if rec_cap > 0 and rec_map[ch_nm]:
                row_a["receipt_ids"] = rec_map[ch_nm][-rec_cap:][::-1]
            out.append(row_a)
        return out

    def _fmt_turn_picks(
        turn_bucket: dict[tuple[str, str], list[Any]], is_closing: bool = False
    ) -> list[dict[str, Any]]:
        raw_items = list(turn_bucket.items())
        if active_starter_pids and not compact:
            raw_items = [kv for kv in raw_items if kv[0][1] in active_starter_pids]
        items = sorted(raw_items, key=lambda kv: (kv[1][0], kv[1][1]), reverse=True)[:turn_cap]
        out = []
        for (ch_nm, _pid_k), vals in items:
            g_c, w_c, rl, pl, extra, recs = vals
            item: dict[str, Any] = {
                "champion": ch_nm,
                "games": g_c,
                "wins": w_c,
                "wr": round(w_c / max(1, g_c), 3),
                "role": rl,
                "player": pl,
            }
            if rec_cap > 0 and recs:
                item["receipt_ids"] = recs[-rec_cap:][::-1]
            if is_closing:
                item["sp5_count"] = extra
            else:
                item["slot_label"] = extra
            out.append(item)
        return out

    # Prefer active starters on non-compact active-era slices so departed former_players
    # (e.g. C9 Zven / APA) never displace active starters or inflate starter counts.
    champ_items = list(c_picks.items())
    if active_starter_pids and not compact:
        active_champ_items = [kv for kv in champ_items if kv[0][1] in active_starter_pids]
        if len(active_champ_items) >= min(3, len(champ_items)):
            champ_items = active_champ_items
    champ_items.sort(key=lambda kv: (kv[1], c_wins[kv[0]]), reverse=True)

    champ_rows = []
    for ckey, pk in champ_items[:champ_cap]:
        cn, _pid_k = ckey
        w_c = c_wins[ckey]
        tr = get_champ_trait(cn)
        gd_list = c_gd14_vals.get(ckey, [])
        c_row: dict[str, Any] = {
            "champion": cn,
            "role": c_role_votes[ckey].most_common(1)[0][0],
            "player": c_player_name[ckey],
            "picks": pk,
            "wins": w_c,
            "wr": round(w_c / pk, 3),
            "avg_gd14": int(round(sum(gd_list) / len(gd_list))) if gd_list else None,
            "bans_by": b1_by[cn] + b2_by[cn],
            "bans_against": b1_against[cn] + b2_against[cn],
            "blind_p1": c_p1_blind[ckey],
            "counter_p2": c_p2_counter[ckey],
            "archetype": tr.archetype,
            "damage": tr.damage,
        }
        if rec_cap > 0 and c_receipts[ckey]:
            c_row["receipt_ids"] = c_receipts[ckey][-rec_cap:][::-1]
        champ_rows.append(c_row)

    arch_tot = max(1, sum(arch_games.values()))
    arch_rows = []
    for a_key in ("dive", "front_to_back", "skirmish", "poke_siege", "pick_catch", "split_131"):
        ag = arch_games[a_key]
        if ag == 0:
            continue
        aw = arch_wins[a_key]
        arch_rows.append(
            {
                "archetype": a_key,
                "games": ag,
                "wins": aw,
                "share": round(ag / arch_tot, 3),
                "wr": round(aw / ag, 3),
                "top_champs": [c for c, _ in arch_champs[a_key].most_common(4)],
            }
        )
    arch_rows.sort(key=lambda x: x["games"], reverse=True)

    mj_items = [(k, cnt) for k, cnt in mj_games.items() if cnt >= 2]
    if active_starter_pids and not compact:
        mj_items = [
            kv for kv in mj_items if kv[0][1] in active_starter_pids and kv[0][3] in active_starter_pids
        ]
    mj_items.sort(key=lambda kv: (kv[1], mj_wins[kv[0]]), reverse=True)

    duos_mj = [
        {
            "champ_a": mc,
            "champ_b": jc,
            "player_a": mj_players[mj_key][0],
            "player_b": mj_players[mj_key][1],
            "games": cnt,
            "wins": mj_wins[mj_key],
            "wr": round(mj_wins[mj_key] / cnt, 3),
        }
        for mj_key, cnt in mj_items[:duo_cap]
        for mc, _mpid, jc, _jpid in (mj_key,)
    ]

    bs_items = [(k, cnt) for k, cnt in bs_games.items() if cnt >= 2]
    if active_starter_pids and not compact:
        bs_items = [
            kv for kv in bs_items if kv[0][1] in active_starter_pids and kv[0][3] in active_starter_pids
        ]
    bs_items.sort(key=lambda kv: (kv[1], bs_wins[kv[0]]), reverse=True)

    duos_bs = [
        {
            "champ_a": bc,
            "champ_b": sc,
            "player_a": bs_players[bs_key][0],
            "player_b": bs_players[bs_key][1],
            "games": cnt,
            "wins": bs_wins[bs_key],
            "wr": round(bs_wins[bs_key] / cnt, 3),
        }
        for bs_key, cnt in bs_items[:duo_cap]
        for bc, _bpid, sc, _spid in (bs_key,)
    ]

    sparse_kill_cells = (
        [[gx, gy, cnt] for (gx, gy), cnt in kill_grid_counts.most_common(kill_cap)]
        if kill_cap > 0
        else []
    )

    avg_gold_curve = None
    if is_primary_all and not compact and len(gc_all[3]) >= 2:
        def _avg_gc_row(bucket: dict[int, list[int]]) -> List[Optional[int]]:
            return [
                int(round(sum(bucket[mk]) / len(bucket[mk]) / 10.0) * 10)
                if len(bucket[mk]) >= 2 or (mk == 0 and len(bucket[mk]) >= 1)
                else None
                for mk in gc_marks
            ]
        avg_gold_curve = {
            "mins": list(gc_marks),
            "all": _avg_gc_row(gc_all),
            "wins": _avg_gc_row(gc_wins),
            "losses": _avg_gc_row(gc_losses),
        }

    role_avg_pick_slot = {
        r: round(role_pick_order_sum[r] / role_pick_order_n[r], 2) if role_pick_order_n[r] >= 2 else None
        for r in ROLES
    }

    summary_obj: dict[str, Any] = {
        "games": ng,
        "wins": wins,
        "wr": round(wins / ng, 3),
        "avg_duration_sec": int(sum(durations) / max(1, len(durations))),
        "first_blood_rate": round(m_hits["first_blood"] / ng, 3),
        "first_scuttle_rate": round(m_hits["first_scuttle"] / ng, 3),
        "first_scuttle_top_rate": round(m_hits["first_scuttle_top"] / m_hits["first_scuttle"], 3)
        if m_hits["first_scuttle"] > 0
        else None,
        "first_grubs_rate": round(m_hits["first_grubs"] / ng, 3),
        "first_dragon_rate": round(m_hits["first_dragon"] / ng, 3),
        "first_turret_rate": round(m_hits["first_turret"] / ng, 3),
        "dragon_soul_rate": round(m_hits["dragon_soul"] / ng, 3),
        "herald_rate": round(m_hits["herald"] / ng, 3),
        "baron_rate": round(m_hits["baron"] / ng, 3),
        "lane_swap_rate": round(m_hits["lane_swap"] / ng, 3),
        "avg_gd14": int(round(sum(gd14_vals) / len(gd14_vals))) if gd14_vals else None,
        "avg_gd10": int(round(sum(gd10_vals) / len(gd10_vals))) if gd10_vals else None,
        "avg_vision_per_min": round(sum(vis_vals) / len(vis_vals), 2) if vis_vals else None,
        "avg_control_wards": round(sum(cw_vals) / len(cw_vals), 1) if cw_vals else None,
        "avg_wards_cleared_per_min": round(sum(wc_m_vals) / len(wc_m_vals), 2) if wc_m_vals else None,
        "avg_oracle_lens_sec": int(round(sum(ol_vals) / len(ol_vals))) if ol_vals else None,
        "avg_baron_power_play": int(round(sum(bpp_vals) / len(bpp_vals))) if bpp_vals else None,
        "baron_power_plays_n": bpp_count,
        "closeout_k": closeout_k,
        "closeout_n": closeout_n,
        "closeout_rate": round(closeout_k / closeout_n, 3) if closeout_n >= 3 else None,
        "comeback_k": comeback_k,
        "comeback_n": comeback_n,
        "comeback_rate": round(comeback_k / comeback_n, 3) if comeback_n >= 3 else None,
        "avg_forward_pct": round(sum(fwd_vals) / len(fwd_vals), 1) if fwd_vals else None,
        "jungle_start_top_rate": round(m_hits["js_top"] / m_hits["js_n"], 3)
        if m_hits["js_n"] > 0
        else None,
        "jungle_start_n": m_hits["js_n"],
        "jungle_path_top": _avg_path_buckets(jpath_top_samples),
        "jungle_path_bot": _avg_path_buckets(jpath_bot_samples),
        "first_gank_shares": {
            ln: round(m_hits[f"fg_{ln}"] / fg_sum, 3) if fg_n > 0 else 0.0
            for ln in ("top", "mid", "bot")
        },
        "first_gank_n": fg_n,
        "plate_shares": {
            ln: round(plate_tot[ln] / pl_sum, 3) if pl_tot_n > 0 else 0.0
            for ln in ("top", "mid", "bot")
        },
        "plates_total_n": pl_tot_n,
        "kill_cells": sparse_kill_cells,
    }
    if avg_gold_curve is not None:
        summary_obj["avg_gold_curve"] = avg_gold_curve

    draft_flow_obj: dict[str, Any] = {
        "draft_20_n": draft_20_n,
        "ban_phase_1": {
            "bans_by": _fmt_bans_by(b1_by, b1_by_rec, ban_cap),
            "bans_against": _fmt_bans_against(b1_against, b1_ag_rec, ban_cap),
        },
        "pick_phase_1": {
            "opening_role_shares": {r: round(p1_roles[r] / p1_tot, 3) for r in ROLES},
            "first_turn_picks": _fmt_turn_picks(first_turn_stats, False),
            "followup_turn_picks": _fmt_turn_picks(followup_turn_stats, False),
        },
        "ban_phase_2": {
            "bans_by": _fmt_bans_by(b2_by, b2_by_rec, min(4, ban_cap)),
            "bans_against": _fmt_bans_against(b2_against, b2_ag_rec, min(4, ban_cap)),
        },
        "pick_phase_2": {
            "closing_role_shares": {r: round(p2_roles[r] / p2_tot, 3) for r in ROLES},
            "closing_picks": _fmt_turn_picks(closing_turn_stats, True),
        },
    }
    if not compact and any(v is not None for v in role_avg_pick_slot.values()):
        draft_flow_obj["role_avg_pick_slot"] = role_avg_pick_slot

    return {
        "summary": summary_obj,
        "draft_flow": draft_flow_obj,
        "champion_picks": champ_rows,
        "compositions": {
            "archetypes": arch_rows,
            "duos_mid_jungle": duos_mj,
            "duos_bot_support": duos_bs,
        },
    }


def build_team_scouting_explorer(
    tid: str,
    team_name: str,
    events: list[str],
    tgames: list[dict[str, Any]],
    active_champ_owner: dict[str, tuple[str, str, int, float]],
    game_idx_map: dict[str, int],
    compact: bool = False,
    active_starter_pids: Optional[Set[str]] = None,
    team_name_by_id: Optional[Dict[str, str]] = None,
) -> dict[str, Any]:
    region = classify_team_region(events, team_name)
    canon_names = team_name_by_id or {}

    if compact:
        # Lean historical all-time scenario (`all` + full 2x2 side matrix & game_number_splits!)
        scenario_buckets: dict[str, list[dict[str, Any]]] = {
            "all": tgames,
        }
    else:
        blue_g = [g for g in tgames if g["macro"][tid]["map_side"] == "blue"]
        red_g = [g for g in tgames if g["macro"][tid]["map_side"] == "red"]
        fp_g = [g for g in tgames if g["macro"][tid]["is_first_pick"]]
        sp_g = [g for g in tgames if not g["macro"][tid]["is_first_pick"]]
        blue_ids = [g["game_id"] for g in blue_g]
        red_ids = [g["game_id"] for g in red_g]
        scenario_buckets = {
            "all": tgames,
            "blue": blue_g,
            "red": red_g,
            # Season 15 (2025-only teams) has Blue === First Pick & Red === Second Pick identically;
            # omit byte-identical duplicates (UI resolves first_pick ?? blue and second_pick ?? red).
            **(
                {"first_pick": fp_g}
                if [g["game_id"] for g in fp_g] != blue_ids
                else {}
            ),
            **(
                {"second_pick": sp_g}
                if [g["game_id"] for g in sp_g] != red_ids
                else {}
            ),
            "red_fp": [
                g
                for g in tgames
                if g["macro"][tid]["map_side"] == "red" and g["macro"][tid]["is_first_pick"]
            ],
            "fearless_g3_plus": [g for g in tgames if g["game_number"] >= 3],
        }

    scenarios = {
        key: _build_single_scenario_slice(
            tid,
            glist,
            active_champ_owner,
            game_idx_map,
            compact=compact,
            is_primary_all=(key == "all"),
            scenario_key=key,
            active_starter_pids=active_starter_pids,
        )
        for key, glist in scenario_buckets.items()
        if key == "all" or len(glist) > 0
    }

    # 2x2 Side x Pick Order Matrix
    matrix_2x2: dict[str, dict[str, Any]] = {}
    for s_side in ("blue", "red"):
        for s_fp, fp_lbl in ((True, "fp"), (False, "sp")):
            sub = [
                g
                for g in tgames
                if g["macro"][tid]["map_side"] == s_side
                and bool(g["macro"][tid]["is_first_pick"]) == s_fp
            ]
            sw = sum(1 for g in sub if g["macro"][tid]["won"])
            matrix_2x2[f"{s_side}_{fp_lbl}"] = {
                "games": len(sub),
                "wins": sw,
                "wr": round(sw / max(1, len(sub)), 3),
            }

    # Series Game Number Progression (Game 1 vs Game 2 vs Fearless G3-5)
    game_num_splits = []
    for lbl, pred in (
        ("Game 1", lambda gn: gn == 1),
        ("Game 2", lambda gn: gn == 2),
        ("Fearless G3–5", lambda gn: gn >= 3),
    ):
        sub = [g for g in tgames if pred(g["game_number"])]
        if not sub:
            continue
        sw = sum(1 for g in sub if g["macro"][tid]["won"])
        archs = Counter()
        gd_sub = [float(g["macro"][tid]["gd14"]) for g in sub if g["macro"][tid].get("gd14") is not None]
        for g in sub:
            ac = Counter(
                get_champ_trait(r["character_name"]).archetype
                for r in g["roster"]
                if r["team_id"] == tid
            )
            if ac:
                archs[ac.most_common(1)[0][0]] += 1
        game_num_splits.append(
            {
                "label": lbl,
                "games": len(sub),
                "wins": sw,
                "wr": round(sw / len(sub), 3),
                "avg_gd14": int(round(sum(gd_sub) / len(gd_sub))) if gd_sub else None,
                "top_archetype": archs.most_common(1)[0][0] if archs else "skirmish",
            }
        )

    if compact:
        return {
            "region": region,
            "side_order_matrix": matrix_2x2,
            "game_number_splits": game_num_splits,
            "signature_comps": [],
            "recent_series": [],
            "scenarios": scenarios,
        }

    # 6 Recent Signature 5-Champion Lineup Examples
    signature_comps = []
    for g in reversed(tgames[-14:]):
        m = g["macro"][tid]
        role_map: dict[str, str] = {}
        ac = Counter()
        for r in g["roster"]:
            if r["team_id"] == tid:
                rl = r.get("role", "") or get_champ_trait(r["character_name"]).prior_roles[0]
                role_map[rl] = r["character_name"]
                ac[get_champ_trait(r["character_name"]).archetype] += 1
        if len(role_map) == 5:
            opp_id = g["team2_id"] if g["team1_id"] == tid else g["team1_id"]
            raw_opp_name = g["team2_name"] if g["team1_id"] == tid else g["team1_name"]
            opp_name = canon_names.get(opp_id) or raw_opp_name
            signature_comps.append(
                {
                    "patch": g["patch"],
                    "date": g["started_at"][:10],
                    "side": m["map_side"],
                    "is_fp": bool(m["is_first_pick"]),
                    "won": bool(m["won"]),
                    "game_number": g["game_number"],
                    "opponent": opp_name,
                    "gd14": m.get("gd14"),
                    "archetype": ac.most_common(1)[0][0] if ac else "skirmish",
                    "lineup": {r: role_map.get(r, "") for r in ROLES},
                }
            )
        if len(signature_comps) >= 3:
            break

    # Recent 5 Series Scoreboard Summary
    by_sid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    sid_order: list[str] = []
    for g in tgames:
        sid = g["series_id"]
        if sid not in by_sid:
            sid_order.append(sid)
        by_sid[sid].append(g)

    recent_series = []
    for sid in reversed(sid_order[-5:]):
        sg = sorted(by_sid[sid], key=lambda x: x["game_number"])
        g0 = sg[0]
        opp_id = g0["team2_id"] if g0["team1_id"] == tid else g0["team1_id"]
        raw_opp_name = g0["team2_name"] if g0["team1_id"] == tid else g0["team1_name"]
        opp_name = canon_names.get(opp_id) or raw_opp_name
        ow = sum(1 for x in sg if x["winner_team_id"] == tid)
        ew = len(sg) - ow
        recent_series.append(
            {
                "date": g0["started_at"][:10],
                "event": g0.get("event", ""),
                "patch": g0["patch"],
                "opponent": opp_name,
                "our_wins": ow,
                "opp_wins": ew,
                "won_series": ow > ew,
            }
        )

    return {
        "region": region,
        "side_order_matrix": matrix_2x2,
        "game_number_splits": game_num_splits,
        "signature_comps": signature_comps,
        "recent_series": recent_series,
        "scenarios": scenarios,
    }
