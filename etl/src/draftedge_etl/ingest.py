"""
GRID LoL Feed Ingestion, Rollback Processing & Early-Game Telemetry Extraction.

Enforces:
- COMP-01 / COMP-02: Reads strictly from external STL_DATA_DIR.
- FR-01: Filters `session_valid == True` and `finished == True`, deduplicates
  dual-session series (e.g. `2885343` session 1), undoes `!` rollback events,
  filters 6-player roster rows to active 5 players while recording substitutes,
  and tracks `<20`-action truncated drafts in hygiene stats.
- FR-02: Decouples `map_side` (`blue`/`red`) from `first_pick_team_id`
  (`2026 First Selection` rule).
- FR-06: Extracts early-game (`0-14m`) player `{x, y}` trajectories (`1:30-8:00`),
  `8:00` player netWorth/gold, jungle camp kills, first blood, top/bot scuttle,
  turret plates by lane (`top`/`mid`/`bot`), Voidgrubs, Dragons, Herald,
  2025-only Atakhan, and Baron.
"""

from __future__ import annotations

import csv
import json
import os
from collections import Counter, defaultdict
from compression import zstd
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


MAP_MIN_X, MAP_MAX_X = 0.0, 15000.0
MAP_MIN_Y, MAP_MAX_Y = -300.0, 14700.0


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
        return (round(1.0 - v, 4), round(1.0 - u, 4))
    return (round(u, 4), round(v, 4))


def raw_uv(x: float, y: float) -> tuple[float, float]:
    """Raw [0, 1] coordinates on Summoner's Rift without side mirroring."""
    u = max(0.0, min(1.0, (x - MAP_MIN_X) / (MAP_MAX_X - MAP_MIN_X)))
    v = max(0.0, min(1.0, (y - MAP_MIN_Y) / (MAP_MAX_Y - MAP_MIN_Y)))
    return (round(u, 4), round(v, 4))


def resolve_data_dir(explicit_dir: str | Path | None = None) -> Path:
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
            f"Official GRID dataset not found at {p}. Clone stl-hackathon-2026-grid-starter next to draftedge."
        )
    return p


def _parse_single_series_file(args: tuple[str, str, set[str], dict[str, dict[str, Any]]]) -> list[dict[str, Any]]:
    """
    Worker function: stream one `lol/events_<series_id>_grid.jsonl.zst` file
    and extract clean per-game dictionaries for all valid games in `valid_game_ids`.
    """
    series_id, zst_path_str, valid_game_ids, meta_games_for_series = args
    zst_path = Path(zst_path_str)
    if not zst_path.is_file():
        return []

    session_idx = 0
    rolled_back_games: set[str] = set()
    # Per (session_idx, game_id) accumulators
    cur_game_id: str | None = None
    cur_clock: int = 0
    last_full_games: dict[tuple[int, str], dict[str, Any]] = {}

    # Draft actions from stream fallback (with `!` rollback support)
    stream_draft: dict[tuple[int, str], list[dict[str, str]]] = defaultdict(list)

    # Telemetry per (session_idx, game_id)
    # player_positions[key][player_id] = list of (clock_sec, x, y)
    player_positions: dict[tuple[int, str], dict[str, list[tuple[int, float, float]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    gold_at_8m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    camp_kills: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    early_kills: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    objectives: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
    plates: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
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
                if ss_games:
                    g_last = ss_games[-1]
                    gid_cand = g_last.get("id")
                    if gid_cand:
                        cur_game_id = str(gid_cand)
                    clk = (g_last.get("clock") or {}).get("currentSeconds")
                    if isinstance(clk, (int, float)):
                        cur_clock = int(clk)
                    for tm in g_last.get("teams") or ():
                        tid_s = str(tm.get("id", ""))
                        for pl in tm.get("players") or ():
                            pid_s = str(pl.get("id", ""))
                            if pid_s and tid_s:
                                player_team_hint[(session_idx, cur_game_id or "")][pid_s] = tid_s
                            if cur_game_id and 420 <= cur_clock <= 540:
                                nw = pl.get("netWorth") or pl.get("totalMoneyEarned") or pl.get("money")
                                if isinstance(nw, (int, float)) and nw > 0:
                                    gold_at_8m[(session_idx, cur_game_id)][pid_s] = int(nw)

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

                # Draft actions & explicit `!` draft rollbacks
                if etype in ("team-banned-character", "team-picked-character"):
                    act_type = "ban" if "banned" in etype else "pick"
                    tid = str((ev.get("actor") or {}).get("id", ""))
                    ch_state = (ev.get("target") or {}).get("state") or (ev.get("target") or {}).get("stateDelta") or {}
                    cname = str(ch_state.get("name", ""))
                    cid = str((ev.get("target") or {}).get("id", ""))
                    if tid and cname:
                        stream_draft[key].append({"type": act_type, "team_id": tid, "character_id": cid, "character_name": cname})
                elif etype in ("team-!banned-character", "team-!picked-character"):
                    act_type = "ban" if "banned" in etype else "pick"
                    tid = str((ev.get("actor") or {}).get("id", ""))
                    cid = str((ev.get("target") or {}).get("id", ""))
                    arr = stream_draft[key]
                    for idx in range(len(arr) - 1, -1, -1):
                        if arr[idx]["type"] == act_type and arr[idx]["team_id"] == tid and (not cid or arr[idx]["character_id"] == cid):
                            arr.pop(idx)
                            break

                # Extract actor/target positions & early gold (0..14m)
                actor = ev.get("actor") or {}
                if actor.get("type") == "player":
                    pid = str(actor.get("id", ""))
                    ag = ((actor.get("state") or {}).get("game")) or {}
                    pos = ag.get("position")
                    if pid and isinstance(pos, dict) and pos.get("x") is not None and pos.get("y") is not None:
                        if 50 <= cur_clock <= 840:
                            pts = player_positions[key][pid]
                            # Downsample to >= 4s spacing per player to keep memory tiny
                            if not pts or (cur_clock - pts[-1][0]) >= 4:
                                pts.append((cur_clock, float(pos["x"]), float(pos["y"])))
                        elif cur_clock < 50 and not player_positions[key][pid]:
                            # Capture fountain purchase coordinate (t < 50s)
                            player_positions[key][pid].append((cur_clock, float(pos["x"]), float(pos["y"])))
                    if pid and 410 <= cur_clock <= 540:
                        nw = ag.get("netWorth") or ag.get("totalMoneyEarned") or ag.get("money")
                        if isinstance(nw, (int, float)) and nw > 0:
                            gold_at_8m[key][pid] = int(nw)

                    # Jungle camp kills
                    if etype in ("player-killed-BTierNPC", "player-killed-ATierNPC") and cur_clock <= 600:
                        camp_kills[key][pid] += 1

                    # Kills (early 0..14m + First Blood)
                    if etype == "player-killed-player":
                        tg = (((ev.get("target") or {}).get("state") or {}).get("game")) or {}
                        tpos = tg.get("position") or pos
                        is_fb = bool(ag.get("firstKill")) or len(early_kills[key]) == 0
                        if cur_clock <= 840 or is_fb:
                            early_kills[key].append(
                                {
                                    "clock": cur_clock,
                                    "killer_id": pid,
                                    "victim_id": str((ev.get("target") or {}).get("id", "")),
                                    "first_blood": is_fb,
                                    "x": float(tpos["x"]) if isinstance(tpos, dict) and tpos.get("x") is not None else None,
                                    "y": float(tpos["y"]) if isinstance(tpos, dict) and tpos.get("y") is not None else None,
                                }
                            )

                    # Major Objectives
                    if etype.startswith("player-completed-slay"):
                        obj_tag = etype.replace("player-completed-slay", "")
                        objectives[key].append({"clock": cur_clock, "player_id": pid, "objective": obj_tag})

                    # Turret Plates (Top / Mid / Bot)
                    if etype.startswith("player-completed-destroyTurretPlate"):
                        plate_tag = etype.replace("player-completed-destroyTurretPlate", "")
                        lane = "top" if "Top" in plate_tag else ("mid" if "Mid" in plate_tag else "bot")
                        plates[key].append({"clock": cur_clock, "player_id": pid, "lane": lane})

    # Reconcile extracted sessions against meta/games.csv valid rows
    results: list[dict[str, Any]] = []
    for gid, mrow in meta_games_for_series.items():
        if gid not in valid_game_ids or gid in rolled_back_games:
            continue
        target_sess = int(mrow.get("session", "1") or "1")
        key = (target_sess, gid)
        fg = last_full_games.get(key)
        if fg is None:
            # Fallback if feed didn't restart grid-started-feed counter identically
            for (s_i, g_i), cand_fg in last_full_games.items():
                if g_i == gid:
                    key = (s_i, g_i)
                    fg = cand_fg
                    break

        # Build draft actions list from final full state if available, else stream
        draft_actions: list[dict[str, Any]] = []
        teams_side_map: dict[str, str] = {
            str(mrow["team1_id"]): str(mrow["team1_side"]).lower(),
            str(mrow["team2_id"]): str(mrow["team2_side"]).lower(),
        }
        duration_sec = 0
        player_box: dict[str, dict[str, Any]] = {}

        if fg:
            duration_sec = int(((fg.get("clock") or {}).get("currentSeconds")) or 0)
            for tm in fg.get("teams") or ():
                tid_s = str(tm.get("id", ""))
                if tm.get("side"):
                    teams_side_map[tid_s] = str(tm["side"]).lower()
                for pl in tm.get("players") or ():
                    pid_s = str(pl.get("id", ""))
                    ch = pl.get("character") or {}
                    player_box[pid_s] = {
                        "player_id": pid_s,
                        "player_name": str(pl.get("name", "")).strip(),
                        "team_id": tid_s,
                        "character_id": str(ch.get("id", "")),
                        "character_name": str(ch.get("name", "")).strip(),
                        "kills": int(pl.get("kills") or 0),
                        "deaths": int(pl.get("deaths") or 0),
                        "net_worth": int(pl.get("netWorth") or pl.get("totalMoneyEarned") or 0),
                    }
            raw_da = sorted(fg.get("draftActions") or (), key=lambda x: int(x.get("sequenceNumber") or 0))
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

        # Determine 2026 First Selection: which team had FIRST PICK (independent of Blue/Red map side!)
        first_pick_tid = ""
        for da in draft_actions:
            if da["type"] == "pick":
                first_pick_tid = da["team_id"]
                break
        if not first_pick_tid and draft_actions:
            first_pick_tid = draft_actions[0]["team_id"]

        results.append(
            {
                "series_id": series_id,
                "game_id": gid,
                "game_number": int(mrow["game_number"]),
                "patch": str(mrow["patch"]).strip(),
                "started_at": str(mrow["started_at"]).strip(),
                "winner_team_id": str(mrow["winner_team_id"]).strip(),
                "team1_id": str(mrow["team1_id"]).strip(),
                "team1_name": str(mrow["team1_name"]).strip(),
                "team1_side": teams_side_map.get(str(mrow["team1_id"]).strip(), str(mrow["team1_side"]).lower()),
                "team2_id": str(mrow["team2_id"]).strip(),
                "team2_name": str(mrow["team2_name"]).strip(),
                "team2_side": teams_side_map.get(str(mrow["team2_id"]).strip(), str(mrow["team2_side"]).lower()),
                "first_pick_team_id": first_pick_tid,
                "duration_sec": duration_sec,
                "draft_actions": draft_actions,
                "player_box": player_box,
                "player_positions": dict(player_positions.get(key, {})),
                "gold_at_8m": dict(gold_at_8m.get(key, {})),
                "camp_kills": dict(camp_kills.get(key, {})),
                "early_kills": early_kills.get(key, []),
                "objectives": objectives.get(key, []),
                "plates": plates.get(key, []),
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


def ingest_grid_corpus(data_dir: str | Path | None = None, max_workers: int | None = None) -> IngestedCorpus:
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
                r_copy["name"] = r_copy["name"].strip()
                players[r["player_id"]] = r_copy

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

    # Load rosters for valid games, separating active 5 from inactive/bench subs
    rosters_by_game: dict[str, list[dict[str, Any]]] = defaultdict(list)
    inactive_subs_by_team: dict[str, set[str]] = defaultdict(set)
    six_player_side_games = 0

    raw_rosters_by_game_team: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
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
            rc["player_name"] = rc["player_name"].strip()
            rc["character_name"] = rc["character_name"].strip()
            if rc["participation_status"] != "active" or not rc["character_name"]:
                inactive_subs_by_team[rc["team_id"]].add(rc["player_id"])
                continue
            raw_rosters_by_game_team[(gid, rc["team_id"])].append(rc)

    for (gid, _tid), plist in raw_rosters_by_game_team.items():
        if len(plist) > 5:
            six_player_side_games += 1
            # Deduplicate or keep first 5 with valid character_id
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
        rel_file = smeta["file"] if smeta and smeta.get("file") else f"lol/events_{sid}_grid.jsonl.zst"
        zst_file = str(root / rel_file)
        tasks.append((sid, zst_file, set(gdict.keys()), gdict))

    workers = max_workers if max_workers is not None else min(8, os.cpu_count() or 4)
    extracted_games: list[dict[str, Any]] = []
    if workers <= 1 or len(tasks) <= 4:
        for t in tasks:
            extracted_games.extend(_parse_single_series_file(t))
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            for chunk in pool.map(_parse_single_series_file, tasks, chunksize=8):
                extracted_games.extend(chunk)

    # Attach event/stage metadata & sort strictly chronologically
    full_20_action_games = 0
    partial_draft_games = 0
    red_first_pick_2026 = 0
    total_2026_games = 0

    for g in extracted_games:
        smeta = series_meta.get(g["series_id"], {})
        g["event"] = smeta.get("event", "")
        g["stage"] = smeta.get("stage", "")
        g["scheduled_start"] = smeta.get("scheduled_start", g["started_at"])
        g["roster"] = rosters_by_game.get(g["game_id"], [])

        # Enrich roster with box score if available
        pbox = g.get("player_box", {})
        if len(g["roster"]) != 10 and len(pbox) == 10:
            # Reconstruct clean 10-player roster from final fullState box
            g["roster"] = [
                {
                    "series_id": g["series_id"],
                    "game_id": g["game_id"],
                    "game_number": str(g["game_number"]),
                    "team_id": pb["team_id"],
                    "team_name": teams.get(pb["team_id"], {}).get("name", ""),
                    "side": g["team1_side"] if pb["team_id"] == g["team1_id"] else g["team2_side"],
                    "player_id": pb["player_id"],
                    "player_name": pb["player_name"],
                    "character_id": pb["character_id"],
                    "character_name": pb["character_name"],
                    "participation_status": "active",
                }
                for pb in pbox.values()
                if pb["character_name"]
            ]

        da_len = len(g["draft_actions"])
        if da_len == 20:
            full_20_action_games += 1
        else:
            partial_draft_games += 1

        if g["started_at"] >= "2026-01-01":
            total_2026_games += 1
            fp_tid = g["first_pick_team_id"]
            fp_side = g["team1_side"] if fp_tid == g["team1_id"] else g["team2_side"]
            if fp_side == "red":
                red_first_pick_2026 += 1

    extracted_games.sort(key=lambda x: (x["started_at"], x["series_id"], x["game_number"]))

    hygiene = {
        "total_series_files": len(series_meta),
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
        "red_side_first_pick_rate_2026": round(red_first_pick_2026 / max(1, total_2026_games), 4),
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
