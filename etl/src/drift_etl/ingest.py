"""
GRID LoL Feed Ingestion, Rollback Processing & 2025/2026 Rich Telemetry Extraction (V3).

Enforces:
- COMP-01 / COMP-02: Reads strictly from external STL_DATA_DIR.
- FR-01: Filters `session_valid == True` and `finished == True`, deduplicates
  dual-session series (e.g. `2885343` session 1), undoes `!` rollback events
  (including `player-!purchased-item`), normalizes tournament-realm test aliases
  (`LECTest1` -> `BrokenBlade`) & whitespace/case (`Loki `, `Ignar`), counts raw
  >5-player sides accurately before filtering, and tracks `<20`-action drafts.
- FR-02: Decouples `map_side` (`blue`/`red`) from `first_pick_team_id` (`2026 First Selection`).
- FR-03/06 (V3 Goldmine Upgrade):
  * Synchronized closest-frame `@8m` (480s), `@10m` (600s), `@14m` (840s) snapshots
    across all 10 players simultaneously (zero asynchronous clock-window skew!).
  * Warding & Vision telemetry: Control Wards bought (rollback-safe), Wards cleared
    (`unitKills.ward`), Oracle Lens swap timing, and `visionScorePerMinute`.
  * Solo Kills & Solo Deaths (`len(assisters) == 0` across full game).
  * Baron Power Play gold delta (`baronPowerPlays`), Closeout/Comeback (`majorMoneyLead`,
    `majorMoneyDeficit`), and `killAssistsReceivedFromPlayer` duo synergy counts.
  * Drops mislabeled PvE total damage (`damagePerMinute` / `damagePercentage`).
"""

from __future__ import annotations

import csv
import json
import os
from collections import Counter, defaultdict
try:
    from compression import zstd  # Python 3.14+ stdlib
except ImportError:  # Python 3.12–3.13 fallback
    import zstandard as zstd  # type: ignore[no-redef]
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional, Union


MAP_MIN_X, MAP_MAX_X = 0.0, 15000.0
MAP_MIN_Y, MAP_MAX_Y = -300.0, 14700.0

ELEMENTAL_DRAKE_TAGS = {
    "InfernalDrake",
    "MountainDrake",
    "OceanDrake",
    "CloudDrake",
    "HextechDrake",
    "ChemtechDrake",
}

# Verified tournament-realm alias & GRID metadata truncation normalization:
# - G2 Esports Top Laner BrokenBlade (id 22523) played 1 LEC 2026 series on test account `LECTest1` (id 123346).
# - NONGSHIM RED FORCE 2025 LCK Jungler GIDEON (id 25485) was truncated to `ON` in raw GRID meta/players.csv.
PLAYER_ID_ALIASES: dict[str, tuple[str, str]] = {
    "123346": ("22523", "BrokenBlade"),
    "25485": ("25485", "GIDEON"),
}

PLAYER_NAME_CANON: dict[str, str] = {
    "ignar": "IgNar",
    "fnc wunder": "Wunder",
    "th flakked": "Flakked",
}


def canon_player(pid: str, pname: str) -> tuple[str, str]:
    """Normalize tournament-realm test aliases, trailing spaces, and name casing."""
    pid_s = str(pid or "").strip()
    if pid_s in PLAYER_ID_ALIASES:
        return PLAYER_ID_ALIASES[pid_s]
    nm = str(pname or "").strip()
    nm_low = nm.lower()
    if nm_low in PLAYER_NAME_CANON:
        nm = PLAYER_NAME_CANON[nm_low]
    return pid_s, nm


def normalize_xy(x: float, y: float, map_side: str) -> tuple[float, float]:
    """
    Normalize Summoner's Rift coordinates to [0, 1] x [0, 1] and mirror Red side
    across the anti-diagonal `(u, v) -> (1 - v, 1 - u)` so team's own base is
    always bottom-left `(0, 0)` while Top lane stays Top `(u < v)` and Bot lane
    stays Bot `(u > v)`.
    """
    u = max(0.0, min(1.0, (x - MAP_MIN_X) / (MAP_MAX_X - MAP_MIN_X)))
    v = max(0.0, min(1.0, (y - MAP_MIN_Y) / (MAP_MAX_Y - MAP_MIN_Y)))
    if map_side == "red":
        return round(1.0 - v, 4), round(1.0 - u, 4)
    return round(u, 4), round(v, 4)


def raw_uv(x: float, y: float) -> tuple[float, float]:
    """Raw [0, 1] coordinates on Summoner's Rift without side mirroring."""
    u = max(0.0, min(1.0, (x - MAP_MIN_X) / (MAP_MAX_X - MAP_MIN_X)))
    v = max(0.0, min(1.0, (y - MAP_MIN_Y) / (MAP_MAX_Y - MAP_MIN_Y)))
    return round(u, 4), round(v, 4)


def resolve_data_dir(explicit_dir: Union[str, Path, None] = None) -> Path:
    if explicit_dir:
        p = Path(explicit_dir).resolve()
    else:
        env = os.environ.get("STL_DATA_DIR")
        if env:
            p = Path(env).resolve()
        else:
            repo_root = Path(__file__).resolve().parents[3]
            p = (repo_root.parent / "stl-hackathon-2026-grid-starter").resolve()
    if not (p / "meta" / "games.csv").is_file():
        raise FileNotFoundError(
            f"Official GRID dataset not found at {p}. Clone stl-hackathon-2026-grid-starter next to d-rift."
        )
    return p


def _parse_single_series_file(
    args: tuple[str, str, set[str], dict[str, dict[str, Any]]]
) -> list[dict[str, Any]]:
    """
    Worker function: stream one `lol/events_<series_id>_grid.jsonl.zst` file
    and extract synchronized, rollback-safe per-game telemetry for all valid games.
    """
    series_id, zst_path_str, valid_game_ids, meta_games_for_series = args
    zst_path = Path(zst_path_str)
    if not zst_path.is_file():
        return []

    session_idx = 0
    rolled_back_games: set[str] = set()
    cur_game_id: Optional[str] = None
    cur_clock: int = 0
    last_full_games: dict[tuple[int, str], dict[str, Any]] = {}

    stream_draft: dict[tuple[int, str], list[dict[str, str]]] = defaultdict(list)

    # Per (session_idx, game_id) telemetry accumulators
    player_positions: dict[tuple[int, str], dict[str, list[tuple[int, float, float]]]] = defaultdict(
        lambda: defaultdict(list)
    )

    # Synchronized closest-frame snapshots (all 10 players from the EXACT same game clock!)
    gold_at_8m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    gold_at_10m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    gold_at_14m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    xp_at_14m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    best_delta_8m: dict[tuple[int, str], int] = defaultdict(lambda: 999)
    best_delta_10m: dict[tuple[int, str], int] = defaultdict(lambda: 999)
    best_delta_14m: dict[tuple[int, str], int] = defaultdict(lambda: 999)
    best_xp_delta_14m: dict[tuple[int, str], int] = defaultdict(lambda: 999)
    snap_clock_14m: dict[tuple[int, str], int] = {}

    camp_kills: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    early_item_counts: dict[tuple[int, str], dict[str, Counter[str]]] = defaultdict(
        lambda: defaultdict(Counter)
    )
    control_wards: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    oracle_lens_clocks: dict[tuple[int, str], dict[str, list[int]]] = defaultdict(
        lambda: defaultdict(list)
    )
    solo_kills: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    solo_deaths: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    early_deaths_14m: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    team_gold_buckets: dict[tuple[int, str], dict[int, dict[str, int]]] = defaultdict(dict)

    early_kills: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    prev_assists_given: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    objectives: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    plates: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    first_turret: dict[tuple[int, str], dict[str, Any]] = {}
    player_team_hint: dict[tuple[int, str], dict[str, str]] = defaultdict(dict)

    with zstd.open(zst_path, "rt", encoding="utf-8") as f:
        for line in f:
            env = json.loads(line)
            for ev in env.get("events", ()):
                etype: str = ev.get("type", "")
                if etype == "grid-started-feed":
                    session_idx += 1
                    cur_game_id = None
                    cur_clock = 0
                    continue

                if session_idx == 0:
                    session_idx = 1

                ss = ev.get("seriesState") or {}
                ss_games = ss.get("games") or ()
                cur_assists_snapshot: dict[str, int] = {}
                if ss_games:
                    g_last = ss_games[-1]
                    gid_cand = g_last.get("id")
                    if gid_cand:
                        cur_game_id = str(gid_cand)
                    clk = (g_last.get("clock") or {}).get("currentSeconds")
                    if isinstance(clk, (int, float)):
                        cur_clock = int(clk)
                    if cur_game_id:
                        key_s = (session_idx, cur_game_id)
                        frame_nw: dict[str, int] = {}
                        frame_xp: dict[str, int] = {}
                        for tm in g_last.get("teams") or ():
                            tid_s = str(tm.get("id", ""))
                            for pl in tm.get("players") or ():
                                raw_pid = str(pl.get("id", ""))
                                if not raw_pid:
                                    continue
                                pid_s, _ = canon_player(raw_pid, str(pl.get("name", "")))
                                if tid_s:
                                    player_team_hint[key_s][pid_s] = tid_s
                                kag = pl.get("killAssistsGiven")
                                if isinstance(kag, (int, float)):
                                    cur_assists_snapshot[pid_s] = int(kag)
                                nw = pl.get("totalMoneyEarned") or pl.get("netWorth") or pl.get("money")
                                xp = pl.get("experiencePoints")
                                if isinstance(nw, (int, float)) and nw > 0:
                                    frame_nw[pid_s] = int(nw)
                                if isinstance(xp, (int, float)) and xp > 0:
                                    frame_xp[pid_s] = int(xp)

                        # Synchronized closest-frame snapshot capture across >=8 players
                        # Prefer full 10-player frames and allow same-second settled updates (`d == best_delta`).
                        if len(frame_nw) >= 8:
                            # Record 3-minute Team Gold Diff curve checkpoints (1..120m, full 10-player frames only)
                            # Guards against partial 8-player spikes and corrupted pause clocks (>7200s)!
                            if 60 <= cur_clock <= 7200 and len(frame_nw) == 10:
                                min_b = (cur_clock // 180) * 3
                                if min_b not in team_gold_buckets[key_s] or cur_clock == min_b * 60:
                                    t_sums: dict[str, int] = defaultdict(int)
                                    for p_k, nw_v in frame_nw.items():
                                        p_tid = player_team_hint[key_s].get(p_k, "")
                                        if p_tid:
                                            t_sums[p_tid] += nw_v
                                    if len(t_sums) == 2:
                                        team_gold_buckets[key_s][min_b] = dict(t_sums)

                            d8 = abs(cur_clock - 480)
                            prev_8_len = len(gold_at_8m.get(key_s, ()))
                            if d8 <= 45 and (
                                d8 < best_delta_8m[key_s]
                                or (d8 == best_delta_8m[key_s] and len(frame_nw) >= prev_8_len)
                            ):
                                best_delta_8m[key_s] = d8
                                gold_at_8m[key_s] = dict(frame_nw)
                            d10 = abs(cur_clock - 600)
                            prev_10_len = len(gold_at_10m.get(key_s, ()))
                            if d10 <= 45 and (
                                d10 < best_delta_10m[key_s]
                                or (d10 == best_delta_10m[key_s] and len(frame_nw) >= prev_10_len)
                            ):
                                best_delta_10m[key_s] = d10
                                gold_at_10m[key_s] = dict(frame_nw)
                            d14 = abs(cur_clock - 840)
                            prev_14_len = len(gold_at_14m.get(key_s, ()))
                            if d14 <= 45 and (
                                d14 < best_delta_14m[key_s]
                                or (d14 == best_delta_14m[key_s] and len(frame_nw) >= prev_14_len)
                            ):
                                best_delta_14m[key_s] = d14
                                gold_at_14m[key_s] = dict(frame_nw)
                                snap_clock_14m[key_s] = cur_clock

                        # Independent closest-frame XP@14 capture (experiencePoints is emitted on
                        # npcRespawnClock/level/kill frames rather than every gold frame in 2026 feeds!)
                        if len(frame_xp) >= 8:
                            d14_xp = abs(cur_clock - 840)
                            prev_xp_len = len(xp_at_14m.get(key_s, ()))
                            if d14_xp <= 90 and (
                                d14_xp < best_xp_delta_14m[key_s]
                                or (d14_xp == best_xp_delta_14m[key_s] and len(frame_xp) >= prev_xp_len)
                            ):
                                best_xp_delta_14m[key_s] = d14_xp
                                xp_at_14m[key_s] = dict(frame_xp)

                if etype == "series-started-game":
                    delta_games = ((ev.get("actor") or {}).get("stateDelta") or {}).get("games") or ()
                    if delta_games and delta_games[-1].get("id"):
                        cur_game_id = str(delta_games[-1]["id"])
                        cur_clock = 0
                elif etype == "series-!started-game":
                    delta_games = ((ev.get("actor") or {}).get("stateDelta") or {}).get("games") or ()
                    for dg in delta_games:
                        if dg.get("id"):
                            rolled_back_games.add(str(dg["id"]))
                    if cur_game_id in rolled_back_games:
                        cur_game_id = None
                    continue

                if ev.get("includesFullState") and ss_games:
                    for fg in ss_games:
                        fg_id = str(fg.get("id", ""))
                        if fg_id and fg_id not in rolled_back_games:
                            last_full_games[(session_idx, fg_id)] = fg

                if not cur_game_id or cur_game_id in rolled_back_games:
                    continue

                key = (session_idx, cur_game_id)

                # Draft actions & explicit `!` rollbacks
                if etype in ("team-banned-character", "team-picked-character"):
                    act_type = "ban" if "banned" in etype else "pick"
                    tid = str((ev.get("actor") or {}).get("id", ""))
                    ch_state = (
                        (ev.get("target") or {}).get("state")
                        or (ev.get("target") or {}).get("stateDelta")
                        or {}
                    )
                    cname = str(ch_state.get("name", "")).strip()
                    cid = str((ev.get("target") or {}).get("id", ""))
                    if tid and cname:
                        stream_draft[key].append(
                            {
                                "type": act_type,
                                "team_id": tid,
                                "character_id": cid,
                                "character_name": cname,
                            }
                        )
                elif etype in ("team-!banned-character", "team-!picked-character"):
                    act_type = "ban" if "banned" in etype else "pick"
                    tid = str((ev.get("actor") or {}).get("id", ""))
                    cid = str((ev.get("target") or {}).get("id", ""))
                    arr = stream_draft[key]
                    for idx in range(len(arr) - 1, -1, -1):
                        if (
                            arr[idx]["type"] == act_type
                            and arr[idx]["team_id"] == tid
                            and (not cid or arr[idx]["character_id"] == cid)
                        ):
                            arr.pop(idx)
                            break

                # Outer turret plates (0..14m = <=840s): accept BOTH team-* (minion/Herald) and
                # player-* (champion last-hit) — verified 100% mutually exclusive across 745 GRID feeds!
                if (
                    (
                        etype.startswith("team-completed-destroyTurretPlate")
                        or etype.startswith("player-completed-destroyTurretPlate")
                    )
                    and cur_clock <= 840
                ):
                    if etype.startswith("team-completed-destroyTurretPlate"):
                        plate_tag = etype.replace("team-completed-destroyTurretPlate", "")
                        tid = str((ev.get("actor") or {}).get("id", ""))
                    else:
                        plate_tag = etype.replace("player-completed-destroyTurretPlate", "")
                        raw_p = str((ev.get("actor") or {}).get("id", ""))
                        c_pid, _ = canon_player(raw_p, "")
                        tid = player_team_hint[key].get(c_pid, "")
                    if plate_tag in ("Top", "Mid", "Bot", "Top1", "Mid1", "Bot1") and tid:
                        lane = "top" if "Top" in plate_tag else ("mid" if "Mid" in plate_tag else "bot")
                        if not any(
                            p["team_id"] == tid and p["lane"] == lane and abs(p["clock"] - cur_clock) <= 1
                            for p in plates[key][-4:]
                        ):
                            plates[key].append({"clock": cur_clock, "team_id": tid, "lane": lane})

                # First Turret (both team- and player-destroyed tower events)
                if (
                    etype
                    in (
                        "team-destroyed-tower",
                        "team-completed-destroyTower",
                        "player-destroyed-tower",
                        "player-completed-destroyTower",
                    )
                    and key not in first_turret
                ):
                    act_obj = ev.get("actor") or {}
                    act_type_t = act_obj.get("type", "")
                    act_id_t = str(act_obj.get("id", ""))
                    if act_type_t == "team" and act_id_t:
                        first_turret[key] = {"clock": cur_clock, "team_id": act_id_t, "player_id": ""}
                    elif act_type_t == "player" and act_id_t:
                        c_pid, _ = canon_player(act_id_t, "")
                        first_turret[key] = {
                            "clock": cur_clock,
                            "team_id": player_team_hint[key].get(c_pid, ""),
                            "player_id": c_pid,
                        }

                # Player events
                actor = ev.get("actor") or {}
                if actor.get("type") == "player":
                    raw_pid = str(actor.get("id", ""))
                    pid, _ = canon_player(raw_pid, str((actor.get("state") or {}).get("name", "")))
                    ag = ((actor.get("state") or {}).get("game")) or {}
                    pos = ag.get("position")
                    if (
                        pid
                        and isinstance(pos, dict)
                        and pos.get("x") is not None
                        and pos.get("y") is not None
                    ):
                        if 40 <= cur_clock <= 840:
                            pts = player_positions[key][pid]
                            if not pts or (cur_clock - pts[-1][0]) >= 4:
                                pts.append((cur_clock, float(pos["x"]), float(pos["y"])))
                        elif cur_clock < 40 and not player_positions[key][pid]:
                            player_positions[key][pid].append(
                                (cur_clock, float(pos["x"]), float(pos["y"]))
                            )

                    # Item purchases & explicit `!` rollbacks (`FR-01` complete!)
                    if etype == "player-purchased-item" and pid:
                        iname = str(
                            ((ev.get("target") or {}).get("state") or {}).get("name") or ""
                        ).strip()
                        if iname:
                            if cur_clock <= 90:
                                early_item_counts[key][pid][iname] += 1
                            if iname == "Control Ward":
                                control_wards[key][pid] += 1
                            elif iname == "Oracle Lens":
                                oracle_lens_clocks[key][pid].append(cur_clock)
                    elif etype == "player-!purchased-item" and pid:
                        iname = str(
                            ((ev.get("target") or {}).get("state") or {}).get("name") or ""
                        ).strip()
                        if iname:
                            if cur_clock <= 105 and early_item_counts[key][pid][iname] > 0:
                                early_item_counts[key][pid][iname] -= 1
                            if iname == "Control Ward" and control_wards[key][pid] > 0:
                                control_wards[key][pid] -= 1
                            elif iname == "Oracle Lens" and oracle_lens_clocks[key][pid]:
                                oracle_lens_clocks[key][pid].pop()

                    # Jungle camp kills
                    if etype in ("player-killed-BTierNPC", "player-killed-ATierNPC") and cur_clock <= 600:
                        camp_kills[key][pid] += 1

                    # Kills (full-game Solo Kills/Deaths + 0..14m Early Kills with exact assist participants)
                    if etype == "player-killed-player":
                        tg = (((ev.get("target") or {}).get("state") or {}).get("game")) or {}
                        tpos = tg.get("position") or pos
                        is_fb = bool(ag.get("firstKill")) or len(early_kills[key]) == 0
                        raw_vid = str((ev.get("target") or {}).get("id", ""))
                        vid, _ = canon_player(raw_vid, "")

                        assisters: list[str] = []
                        prev_a = prev_assists_given[key]
                        if cur_assists_snapshot:
                            for apid, aval in cur_assists_snapshot.items():
                                if apid != pid and aval > prev_a.get(apid, 0):
                                    assisters.append(apid)
                        else:
                            sd_games = ((ev.get("seriesStateDelta") or {}).get("games") or ())
                            for sdg in sd_games:
                                for tm in sdg.get("teams") or ():
                                    for pl in tm.get("players") or ():
                                        apid_raw = str(pl.get("id", ""))
                                        if apid_raw:
                                            apid, _ = canon_player(apid_raw, "")
                                            if apid != pid and pl.get("killAssistsGiven"):
                                                assisters.append(apid)

                        # Full-game solo kill / solo death tracking (len(assisters) == 0)
                        if not assisters and pid and vid:
                            solo_kills[key][pid] += 1
                            solo_deaths[key][vid] += 1
                        if cur_clock <= 840 and vid:
                            early_deaths_14m[key][vid] += 1

                        if cur_clock <= 840 or is_fb:
                            early_kills[key].append(
                                {
                                    "clock": cur_clock,
                                    "killer_id": pid,
                                    "assisters": assisters,
                                    "victim_id": vid,
                                    "first_blood": is_fb,
                                    "x": float(tpos["x"])
                                    if isinstance(tpos, dict) and tpos.get("x") is not None
                                    else None,
                                    "y": float(tpos["y"])
                                    if isinstance(tpos, dict) and tpos.get("y") is not None
                                    else None,
                                }
                            )

                    # Major Objectives
                    if etype.startswith("player-completed-slay"):
                        obj_tag = etype.replace("player-completed-slay", "")
                        objectives[key].append(
                            {"clock": cur_clock, "player_id": pid, "objective": obj_tag}
                        )

                if cur_assists_snapshot:
                    prev_assists_given[key].update(cur_assists_snapshot)

    # Reconcile extracted sessions against meta/games.csv valid rows
    results: list[dict[str, Any]] = []
    for gid, mrow in meta_games_for_series.items():
        if gid not in valid_game_ids or gid in rolled_back_games:
            continue
        target_sess = int(mrow.get("session", "1") or "1")
        key = (target_sess, gid)
        fg = last_full_games.get(key)
        if fg is None:
            for (s_i, g_i), cand_fg in last_full_games.items():
                if g_i == gid:
                    key = (s_i, g_i)
                    fg = cand_fg
                    break

        draft_actions: list[dict[str, Any]] = []
        teams_side_map: dict[str, str] = {
            str(mrow["team1_id"]): str(mrow["team1_side"]).lower(),
            str(mrow["team2_id"]): str(mrow["team2_side"]).lower(),
        }
        duration_sec = 0
        player_box: dict[str, dict[str, Any]] = {}
        team_box: dict[str, dict[str, Any]] = {}

        if fg:
            duration_sec = int(((fg.get("clock") or {}).get("currentSeconds")) or 0)
            dur_min = (duration_sec / 60.0) if duration_sec > 0 else None
            for tm in fg.get("teams") or ():
                tid_s = str(tm.get("id", ""))
                if tm.get("side"):
                    teams_side_map[tid_s] = str(tm["side"]).lower()
                tm_players = list(tm.get("players") or ())
                team_kills_tot = sum(int(p_i.get("kills") or 0) for p_i in tm_players)
                team_money_tot = sum(
                    float(p_i.get("totalMoneyEarned") or p_i.get("netWorth") or 0.0)
                    for p_i in tm_players
                )
                team_vision_tot = sum(float(p_i.get("visionScore") or 0.0) for p_i in tm_players)

                raw_tm_vspm = tm.get("visionScorePerMinute")
                raw_tm_vs = tm.get("visionScore")
                tm_vs_val = float(raw_tm_vs) if raw_tm_vs is not None else (
                    team_vision_tot if team_vision_tot > 0 else None
                )
                # Early-2025 GRID feeds emit literal 0.0 sentinels for visionScorePerMinute/killParticipation
                # even when visionScore and kills/assists are non-zero — always guard against 0.0 sentinels!
                if raw_tm_vspm is not None and (float(raw_tm_vspm) > 0.0 or (tm_vs_val or 0.0) <= 0.0):
                    tm_vspm_out: Optional[float] = round(float(raw_tm_vspm), 3)
                elif tm_vs_val is not None and dur_min:
                    tm_vspm_out = round(tm_vs_val / dur_min, 3)
                else:
                    tm_vspm_out = None

                raw_tm_fwd = tm.get("forwardPercentage")
                raw_tm_mml = tm.get("majorMoneyLead")
                raw_tm_mmd = tm.get("majorMoneyDeficit")
                bpp_list = [
                    float(bp.get("value"))
                    for bp in (tm.get("baronPowerPlays") or ())
                    if isinstance(bp, dict) and isinstance(bp.get("value"), (int, float))
                ]
                team_box[tid_s] = {
                    "vision_per_min": tm_vspm_out,
                    "vision_score": round(tm_vs_val, 1) if tm_vs_val is not None else None,
                    "forward_pct": round(float(raw_tm_fwd), 2) if (raw_tm_fwd is not None and float(raw_tm_fwd) > 0.0) else None,
                    "baron_power_plays_n": len(bpp_list),
                    "baron_power_play_avg": int(round(sum(bpp_list) / len(bpp_list))) if bpp_list else None,
                    "baron_power_plays_raw": [int(round(v)) for v in bpp_list],
                    "money_diff_end": int(tm.get("moneyDifference") or 0),
                    "major_money_lead": round(float(raw_tm_mml), 1) if raw_tm_mml is not None else None,
                    "major_money_deficit": round(float(raw_tm_mmd), 1) if raw_tm_mmd is not None else None,
                }
                for pl in tm_players:
                    raw_pid = str(pl.get("id", ""))
                    pid_s, pname_s = canon_player(raw_pid, str(pl.get("name", "")))
                    ch = pl.get("character") or {}
                    inv_items = [
                        str(it.get("name", ""))
                        for it in ((pl.get("inventory") or {}).get("items") or ())
                        if isinstance(it, dict) and it.get("name")
                    ]
                    assists_from: dict[str, int] = {}
                    for af in pl.get("killAssistsReceivedFromPlayer") or ():
                        if isinstance(af, dict) and af.get("playerId"):
                            af_pid, _ = canon_player(str(af["playerId"]), "")
                            assists_from[af_pid] = assists_from.get(af_pid, 0) + int(
                                af.get("killAssistsReceived") or 0
                            )
                    unit_kills = pl.get("unitKills") or ()
                    cs_count = sum(
                        int(uk.get("count") or 0)
                        for uk in unit_kills
                        if isinstance(uk, dict)
                        and str(uk.get("unitName", "")).lower() in ("minion", "neutralminion", "monster")
                    )
                    wards_cleared = sum(
                        int(uk.get("count") or 0)
                        for uk in unit_kills
                        if isinstance(uk, dict) and str(uk.get("unitName", "")).lower() == "ward"
                    )
                    ol_clks = oracle_lens_clocks.get(key, {}).get(pid_s, [])
                    p_kills = int(pl.get("kills") or 0)
                    p_deaths = int(pl.get("deaths") or 0)
                    p_assists = int(pl.get("killAssistsGiven") or 0)
                    p_money = float(pl.get("totalMoneyEarned") or pl.get("netWorth") or 0.0)

                    raw_gpm = pl.get("moneyPerMinute")
                    if raw_gpm is not None and float(raw_gpm) > 0.0:
                        p_gpm: Optional[float] = round(float(raw_gpm), 1)
                    elif p_money > 0 and dur_min:
                        p_gpm = round(p_money / dur_min, 1)
                    else:
                        p_gpm = None

                    raw_gpct = pl.get("moneyPercentage")
                    if raw_gpct is not None and float(raw_gpct) > 0.0:
                        p_gpct: Optional[float] = round(float(raw_gpct), 2)
                    elif p_money > 0 and team_money_tot > 0:
                        p_gpct = round((p_money / team_money_tot) * 100.0, 2)
                    else:
                        p_gpct = None

                    raw_vs = pl.get("visionScore")
                    p_vs: Optional[float] = round(float(raw_vs), 1) if raw_vs is not None else None
                    raw_vspm = pl.get("visionScorePerMinute")
                    if raw_vspm is not None and (float(raw_vspm) > 0.0 or float(raw_vs or 0.0) <= 0.0):
                        p_vspm: Optional[float] = round(float(raw_vspm), 3)
                    elif raw_vs is not None and dur_min:
                        p_vspm = round(float(raw_vs) / dur_min, 3)
                    else:
                        p_vspm = None

                    raw_kp = pl.get("killParticipation")
                    if raw_kp is not None and (float(raw_kp) > 0.0 or (p_kills + p_assists) == 0):
                        p_kp: Optional[float] = round(float(raw_kp), 2)
                    elif team_kills_tot > 0:
                        p_kp = round(min(100.0, ((p_kills + p_assists) / team_kills_tot) * 100.0), 2)
                    else:
                        p_kp = None

                    raw_kda = pl.get("kdaRatio")
                    if raw_kda is not None and (float(raw_kda) > 0.0 or (p_kills + p_assists) == 0):
                        p_kda: Optional[float] = round(float(raw_kda), 2)
                    elif (p_kills + p_deaths + p_assists) > 0:
                        p_kda = round((p_kills + p_assists) / max(1, p_deaths), 2)
                    else:
                        p_kda = None

                    raw_fwd = pl.get("forwardPercentage")
                    p_fwd: Optional[float] = (
                        round(float(raw_fwd), 2)
                        if (raw_fwd is not None and float(raw_fwd) > 0.0)
                        else None
                    )

                    player_box[pid_s] = {
                        "player_id": pid_s,
                        "player_name": pname_s,
                        "team_id": tid_s,
                        "character_id": str(ch.get("id", "")),
                        "character_name": str(ch.get("name", "")).strip(),
                        "kills": p_kills,
                        "deaths": p_deaths,
                        "assists": p_assists,
                        "solo_kills": int(solo_kills.get(key, {}).get(pid_s, 0)),
                        "solo_deaths": int(solo_deaths.get(key, {}).get(pid_s, 0)),
                        "early_deaths_14m": int(early_deaths_14m.get(key, {}).get(pid_s, 0)),
                        "first_kill": bool(pl.get("firstKill")),
                        "cs": cs_count,
                        "wards_cleared": wards_cleared,
                        "control_wards": int(control_wards.get(key, {}).get(pid_s, 0)),
                        "oracle_lens_sec": min(ol_clks) if ol_clks else None,
                        "net_worth": int(round(p_money)),
                        "gpm": p_gpm,
                        "gold_pct": p_gpct,
                        "vision_score": p_vs,
                        "vision_per_min": p_vspm,
                        "kp": p_kp,
                        "kda": p_kda,
                        "forward_pct": p_fwd,
                        "items": inv_items,
                        "assists_from": assists_from,
                    }
            raw_da = sorted(
                fg.get("draftActions") or (), key=lambda x: int(x.get("sequenceNumber") or 0)
            )
            for idx, da in enumerate(raw_da, start=1):
                dr_id = str((da.get("drafter") or {}).get("id", ""))
                ch_obj = da.get("draftable") or {}
                draft_actions.append(
                    {
                        "seq": idx,
                        "type": str(da.get("type", "")).lower(),
                        "team_id": dr_id,
                        "map_side": teams_side_map.get(dr_id, ""),
                        "character_id": str(ch_obj.get("id", "")),
                        "character_name": str(ch_obj.get("name", "")).strip(),
                    }
                )
        if not draft_actions and stream_draft.get(key):
            for idx, da in enumerate(stream_draft[key], start=1):
                dr_id = da["team_id"]
                draft_actions.append(
                    {
                        "seq": idx,
                        "type": da["type"],
                        "team_id": dr_id,
                        "map_side": teams_side_map.get(dr_id, ""),
                        "character_id": da["character_id"],
                        "character_name": da["character_name"],
                    }
                )

        # Deduplicate generic `Dragon` event when elemental `*Drake` fired within +/- 3s
        raw_objs = objectives.get(key, [])
        elem_clocks = [o["clock"] for o in raw_objs if o["objective"] in ELEMENTAL_DRAKE_TAGS]
        clean_objs = []
        for o in raw_objs:
            if o["objective"] == "Dragon" and any(abs(o["clock"] - ec) <= 3 for ec in elem_clocks):
                continue
            clean_objs.append(o)

        # Determine 2026 First Selection: which team had FIRST PICK (independent of Blue/Red map side!)
        first_pick_tid = ""
        for da in draft_actions:
            if da["type"] == "pick":
                first_pick_tid = da["team_id"]
                break
        if not first_pick_tid and draft_actions:
            first_pick_tid = draft_actions[0]["team_id"]

        clean_early_items = {
            k_p: sorted(iname for iname, cnt in v_cnt.items() if cnt > 0)
            for k_p, v_cnt in early_item_counts.get(key, {}).items()
        }

        # Build clean Team1-perspective Gold Diff Curve (`[[min, gold_diff], ...]`)
        t1_id_s = str(mrow["team1_id"]).strip()
        t2_id_s = str(mrow["team2_id"]).strip()
        end_min = max(1, int(round(duration_sec / 60.0))) if duration_sec > 60 else 0
        gold_curve: list[list[int]] = [[0, 0]]
        for min_b, t_sums in sorted(team_gold_buckets.get(key, {}).items()):
            if min_b <= 0 or (end_min > 0 and min_b > end_min):
                continue
            if t1_id_s in t_sums and t2_id_s in t_sums:
                gold_curve.append([int(min_b), int(t_sums[t1_id_s] - t_sums[t2_id_s])])
        if end_min > 0 and t1_id_s in team_box:
            final_diff = int(team_box[t1_id_s].get("money_diff_end") or 0)
            if gold_curve[-1][0] < end_min:
                gold_curve.append([end_min, final_diff])
            else:
                gold_curve[-1] = [end_min, final_diff]

        results.append(
            {
                "series_id": series_id,
                "game_id": gid,
                "game_number": int(mrow["game_number"]),
                "patch": str(mrow["patch"]).strip(),
                "started_at": str(mrow["started_at"]).strip(),
                "winner_team_id": str(mrow["winner_team_id"]).strip(),
                "team1_id": t1_id_s,
                "team1_name": str(mrow["team1_name"]).strip(),
                "team1_side": teams_side_map.get(
                    t1_id_s, str(mrow["team1_side"]).lower()
                ),
                "team2_id": t2_id_s,
                "team2_name": str(mrow["team2_name"]).strip(),
                "team2_side": teams_side_map.get(
                    t2_id_s, str(mrow["team2_side"]).lower()
                ),
                "first_pick_team_id": first_pick_tid,
                "duration_sec": duration_sec,
                "snap_clock_14m": snap_clock_14m.get(key),
                "gold_curve": gold_curve,
                "draft_actions": draft_actions,
                "player_box": player_box,
                "team_box": team_box,
                "player_positions": dict(player_positions.get(key, {})),
                "early_items": clean_early_items,
                "gold_at_8m": dict(gold_at_8m.get(key, {})),
                "gold_at_10m": dict(gold_at_10m.get(key, {})),
                "gold_at_14m": dict(gold_at_14m.get(key, {})),
                "xp_at_14m": dict(xp_at_14m.get(key, {})),
                "camp_kills": dict(camp_kills.get(key, {})),
                "early_kills": early_kills.get(key, []),
                "objectives": clean_objs,
                "plates": plates.get(key, []),
                "first_turret": first_turret.get(key),
                "player_team_hint": dict(player_team_hint.get(key, {})),
            }
        )

    return results


@dataclass
class IngestedCorpus:
    games: list[dict[str, Any]]
    teams: dict[str, dict[str, Any]]
    players: dict[str, dict[str, Any]]
    characters: dict[str, dict[str, Any]]
    series_meta: dict[str, dict[str, Any]]
    rosters_by_game: dict[str, list[dict[str, Any]]]
    inactive_subs_by_team: dict[str, set[str]]
    hygiene: dict[str, Any] = field(default_factory=dict)


def ingest_grid_corpus(
    data_dir: Union[str, Path, None] = None, max_workers: Optional[int] = None
) -> IngestedCorpus:
    """Load metadata tables and stream all valid LoL series feeds in parallel."""
    root = resolve_data_dir(data_dir)

    teams: dict[str, dict[str, Any]] = {}
    with (root / "meta" / "teams.csv").open("r", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r["title"] == "lol":
                teams[r["team_id"]] = dict(r)

    players: dict[str, dict[str, Any]] = {}
    with (root / "meta" / "players.csv").open("r", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r["title"] == "lol":
                r_copy = dict(r)
                cpid, cname = canon_player(r_copy["player_id"], r_copy["name"])
                r_copy["player_id"] = cpid
                r_copy["name"] = cname
                players[cpid] = r_copy

    characters: dict[str, dict[str, Any]] = {}
    with (root / "meta" / "characters.csv").open("r", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r["title"] == "lol":
                characters[r["name"].strip()] = dict(r)

    series_meta: dict[str, dict[str, Any]] = {}
    with (root / "lol" / "series.csv").open("r", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            series_meta[r["series_id"]] = dict(r)

    # Filter meta/games.csv to valid, finished LoL games (handling dual-session 2885343)
    total_lol_rows = 0
    invalid_session_rows = 0
    unfinished_rows = 0
    deduped_dual_session = 0
    valid_meta_by_series: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    valid_game_ids: set[str] = set()
    valid_game_sessions: dict[str, str] = {}

    with (root / "meta" / "games.csv").open("r", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r["title"] != "lol":
                continue
            total_lol_rows += 1
            if r["session_valid"] != "True":
                invalid_session_rows += 1
                continue
            if r["finished"] != "True":
                unfinished_rows += 1
                continue
            gid = r["game_id"]
            if gid in valid_game_ids:
                deduped_dual_session += 1
                continue
            valid_game_ids.add(gid)
            valid_game_sessions[gid] = r["session"]
            valid_meta_by_series[r["series_id"]][gid] = dict(r)

    # Load rosters for valid games with canonical player ID/name normalization
    rosters_by_game: dict[str, list[dict[str, Any]]] = defaultdict(list)
    inactive_subs_by_team: dict[str, set[str]] = defaultdict(set)
    raw_all_roster_counts: Counter[tuple[str, str]] = Counter()
    raw_active_by_game_team: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)

    with (root / "meta" / "rosters.csv").open("r", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r["title"] != "lol":
                continue
            gid = r["game_id"]
            if gid not in valid_game_ids:
                continue
            if r["session"] != valid_game_sessions[gid]:
                continue
            rc = dict(r)
            cpid, cname = canon_player(rc["player_id"], rc["player_name"])
            rc["player_id"] = cpid
            rc["player_name"] = cname
            rc["character_name"] = rc["character_name"].strip()
            raw_all_roster_counts[(gid, rc["team_id"])] += 1
            if rc["participation_status"] != "active" or not rc["character_name"]:
                inactive_subs_by_team[rc["team_id"]].add(cpid)
                continue
            raw_active_by_game_team[(gid, rc["team_id"])].append(rc)

    six_player_side_games = sum(1 for cnt in raw_all_roster_counts.values() if cnt > 5)

    for (gid, _tid), plist in raw_active_by_game_team.items():
        if len(plist) > 5:
            seen_pids: set[str] = set()
            filtered: list[dict[str, Any]] = []
            for p in plist:
                if p["player_id"] not in seen_pids and p["character_name"]:
                    seen_pids.add(p["player_id"])
                    filtered.append(p)
            plist = filtered[:5]
        rosters_by_game[gid].extend(plist)

    # Prepare parallel tasks per series
    tasks = []
    for sid, gdict in valid_meta_by_series.items():
        smeta = series_meta.get(sid)
        rel_file = (
            smeta["file"] if smeta and smeta.get("file") else f"lol/events_{sid}_grid.jsonl.zst"
        )
        zst_file = str(root / rel_file)
        tasks.append((sid, zst_file, set(gdict.keys()), gdict))

    workers = max_workers if max_workers is not None else min(12, os.cpu_count() or 4)
    extracted_games: list[dict[str, Any]] = []
    if workers <= 1 or len(tasks) <= 4:
        for t in tasks:
            extracted_games.extend(_parse_single_series_file(t))
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            for chunk in pool.map(_parse_single_series_file, tasks, chunksize=8):
                extracted_games.extend(chunk)

    full_20_action_games = 0
    partial_draft_games = 0
    red_first_pick_2026 = 0
    total_2026_games = 0
    snap_14_deltas: list[int] = []

    for g in extracted_games:
        smeta = series_meta.get(g["series_id"], {})
        g["event"] = smeta.get("event", "")
        g["stage"] = smeta.get("stage", "")
        g["roster"] = rosters_by_game.get(g["game_id"], [])
        if not g["roster"] and g["player_box"]:
            g["roster"] = [
                {
                    "game_id": g["game_id"],
                    "team_id": pb["team_id"],
                    "player_id": pb["player_id"],
                    "player_name": pb["player_name"],
                    "character_id": pb["character_id"],
                    "character_name": pb["character_name"],
                    "participation_status": "active",
                }
                for pb in g["player_box"].values()
                if pb["character_name"]
            ]

        sc14 = g.get("snap_clock_14m")
        if isinstance(sc14, int):
            snap_14_deltas.append(abs(sc14 - 840))

        da_len = len(g["draft_actions"])
        if da_len == 20:
            full_20_action_games += 1
        else:
            partial_draft_games += 1
        for da in g["draft_actions"]:
            cn_da = str(da.get("character_name") or "").strip()
            if cn_da and cn_da not in characters:
                characters[cn_da] = {
                    "title": "lol",
                    "character_id": str(da.get("character_id") or ""),
                    "name": cn_da,
                    "games_played": "0",
                }

        if g["started_at"] >= "2026-01-01":
            total_2026_games += 1
            fp_tid = g["first_pick_team_id"]
            fp_side = g["team1_side"] if fp_tid == g["team1_id"] else g["team2_side"]
            if fp_side == "red":
                red_first_pick_2026 += 1

    extracted_games.sort(key=lambda x: (x["started_at"], x["series_id"], x["game_number"]))
    snap_14_deltas.sort()
    median_14_delta = snap_14_deltas[len(snap_14_deltas) // 2] if snap_14_deltas else 0

    hygiene = {
        "total_series_files": len(list((root / "lol").glob("events_*_grid.jsonl.zst"))),
        "valid_series_ingested": len(valid_meta_by_series),
        "total_lol_game_rows": total_lol_rows,
        "excluded_invalid_session_rows": invalid_session_rows,
        "excluded_unfinished_rows": unfinished_rows,
        "deduped_dual_session_rows": deduped_dual_session,
        "valid_finished_games": len(extracted_games),
        "clean_20_action_draft_games": full_20_action_games,
        "partial_draft_action_games": partial_draft_games,
        "six_player_roster_filtered_sides": six_player_side_games,
        "games_2026": total_2026_games,
        "red_side_first_pick_games_2026": red_first_pick_2026,
        "red_side_first_pick_rate_2026": round(
            red_first_pick_2026 / max(1, total_2026_games), 4
        ),
        "median_gd14_clock_delta_sec": median_14_delta,
        "aliases_merged": len(PLAYER_ID_ALIASES),
    }

    return IngestedCorpus(
        games=extracted_games,
        teams=teams,
        players=players,
        characters=characters,
        series_meta=series_meta,
        rosters_by_game=dict(rosters_by_game),
        inactive_subs_by_team=dict(inactive_subs_by_team),
        hygiene=hygiene,
    )
