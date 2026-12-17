"""
GRID LoL Feed Ingestion, Rollback Processing & 2025/2026 Rich Telemetry Extraction.

Enforces:
- COMP-01 / COMP-02: Reads strictly from external STL_DATA_DIR.
- FR-01: Filters `session_valid == True` and `finished == True`, deduplicates
  dual-session series (e.g. `2885343` session 1), undoes `!` rollback events,
  counts raw >5-player sides accurately before filtering to active 5 players,
  and tracks `<20`-action truncated drafts in hygiene stats.
- FR-02: Decouples `map_side` (`blue`/`red`) from `first_pick_team_id`
  (`2026 First Selection` rule).
- FR-03/06 (V2 Upgrade): Extracts 2026 Role Quest rewards & starter items for
  deterministic role ground-truth, `GD@10`/`GD@14`/`XPD@14` lane snapshots,
  assist-attributed early kills (`0-14m`), team-level outer turret plates
  (`<= 840s`), First Turret, deduplicated elemental Dragons + Dragon Soul,
  real `visionScorePerMinute`, `damagePerMinute`, `forwardPercentage`,
  `killParticipation`, `baronPowerPlays`, and `killAssistsReceivedFromPlayer`.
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

ELEMENTAL_DRAKE_TAGS = {
    "InfernalDrake",
    "MountainDrake",
    "OceanDrake",
    "CloudDrake",
    "HextechDrake",
    "ChemtechDrake",
}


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


def _parse_single_series_file(
    args: tuple[str, str, set[str], dict[str, dict[str, Any]]]
) -> list[dict[str, Any]]:
    """
    Worker function: stream one `lol/events_<series_id>_grid.jsonl.zst` file
    and extract rich, clean per-game dictionaries for all valid games.
    """
    series_id, zst_path_str, valid_game_ids, meta_games_for_series = args
    zst_path = Path(zst_path_str)
    if not zst_path.is_file():
        return []

    session_idx = 0
    rolled_back_games: set[str] = set()
    cur_game_id: str | None = None
    cur_clock: int = 0
    last_full_games: dict[tuple[int, str], dict[str, Any]] = {}

    stream_draft: dict[tuple[int, str], list[dict[str, str]]] = defaultdict(list)

    # Per (session_idx, game_id) telemetry accumulators
    player_positions: dict[tuple[int, str], dict[str, list[tuple[int, float, float]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    gold_at_8m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    gold_at_10m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    gold_at_14m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    xp_at_14m: dict[tuple[int, str], dict[str, int]] = defaultdict(dict)
    camp_kills: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
    early_items: dict[tuple[int, str], dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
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
                        for tm in g_last.get("teams") or ():
                            tid_s = str(tm.get("id", ""))
                            for pl in tm.get("players") or ():
                                pid_s = str(pl.get("id", ""))
                                if not pid_s:
                                    continue
                                if tid_s:
                                    player_team_hint[key_s][pid_s] = tid_s
                                kag = pl.get("killAssistsGiven")
                                if isinstance(kag, (int, float)):
                                    cur_assists_snapshot[pid_s] = int(kag)
                                nw = pl.get("netWorth") or pl.get("totalMoneyEarned") or pl.get("money")
                                xp = pl.get("experiencePoints")
                                if isinstance(nw, (int, float)) and nw > 0:
                                    if 420 <= cur_clock <= 540:
                                        gold_at_8m[key_s][pid_s] = int(nw)
                                    elif 550 <= cur_clock <= 650:
                                        gold_at_10m[key_s][pid_s] = int(nw)
                                    elif 790 <= cur_clock <= 890:
                                        gold_at_14m[key_s][pid_s] = int(nw)
                                if isinstance(xp, (int, float)) and xp > 0 and 790 <= cur_clock <= 890:
                                    xp_at_14m[key_s][pid_s] = int(xp)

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
                    cname = str(ch_state.get("name", ""))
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

                # Team-level outer turret plates (0..14m = <=840s; zero multi-player overcount!)
                if etype.startswith("team-completed-destroyTurretPlate") and cur_clock <= 840:
                    plate_tag = etype.replace("team-completed-destroyTurretPlate", "")
                    # Include 2025 unsuffixed (`Top`/`Mid`/`Bot`) and 2026 Tier-1 outer (`Top1`/`Mid1`/`Bot1`) only
                    if plate_tag in ("Top", "Mid", "Bot", "Top1", "Mid1", "Bot1"):
                        tid = str((ev.get("actor") or {}).get("id", ""))
                        lane = "top" if "Top" in plate_tag else ("mid" if "Mid" in plate_tag else "bot")
                        if tid:
                            plates[key].append({"clock": cur_clock, "team_id": tid, "lane": lane})

                # First Turret (either team- or player-destroyed tower — 100% coverage across 2025/2026!)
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
                        first_turret[key] = {
                            "clock": cur_clock,
                            "team_id": player_team_hint[key].get(act_id_t, ""),
                            "player_id": act_id_t,
                        }

                # Player events
                actor = ev.get("actor") or {}
                if actor.get("type") == "player":
                    pid = str(actor.get("id", ""))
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

                    # Early starter items (0..90s) for Jungle Pet / Support World Atlas role ground truth
                    if etype == "player-purchased-item" and pid and cur_clock <= 90:
                        iname = str(
                            ((ev.get("target") or {}).get("state") or {}).get("name") or ""
                        )
                        if iname:
                            early_items[key][pid].add(iname)

                    # Gold & XP snapshots from actor state when seriesState not embedded
                    if pid:
                        nw = ag.get("netWorth") or ag.get("totalMoneyEarned") or ag.get("money")
                        xp = ag.get("experiencePoints")
                        if isinstance(nw, (int, float)) and nw > 0:
                            if 410 <= cur_clock <= 540:
                                gold_at_8m[key][pid] = int(nw)
                            elif 550 <= cur_clock <= 650:
                                gold_at_10m[key][pid] = int(nw)
                            elif 790 <= cur_clock <= 890:
                                gold_at_14m[key][pid] = int(nw)
                        if isinstance(xp, (int, float)) and xp > 0 and 790 <= cur_clock <= 890:
                            xp_at_14m[key][pid] = int(xp)

                    # Jungle camp kills
                    if etype in ("player-killed-BTierNPC", "player-killed-ATierNPC") and cur_clock <= 600:
                        camp_kills[key][pid] += 1

                    # Kills (0..14m + First Blood) WITH exact assist participants via assist-delta diff!
                    if etype == "player-killed-player":
                        tg = (((ev.get("target") or {}).get("state") or {}).get("game")) or {}
                        tpos = tg.get("position") or pos
                        is_fb = bool(ag.get("firstKill")) or len(early_kills[key]) == 0

                        # Identify assisting teammates from killAssistsGiven increase on this event
                        assisters: list[str] = []
                        prev_a = prev_assists_given[key]
                        if cur_assists_snapshot:
                            for apid, aval in cur_assists_snapshot.items():
                                if apid != pid and aval > prev_a.get(apid, 0):
                                    assisters.append(apid)
                        else:
                            # Fallback: inspect stateDelta teams for assist increment
                            sd_games = ((ev.get("seriesStateDelta") or {}).get("games") or ())
                            for sdg in sd_games:
                                for tm in sdg.get("teams") or ():
                                    for pl in tm.get("players") or ():
                                        apid = str(pl.get("id", ""))
                                        if apid and apid != pid and pl.get("killAssistsGiven"):
                                            assisters.append(apid)

                        if cur_clock <= 840 or is_fb:
                            early_kills[key].append(
                                {
                                    "clock": cur_clock,
                                    "killer_id": pid,
                                    "assisters": assisters,
                                    "victim_id": str((ev.get("target") or {}).get("id", "")),
                                    "first_blood": is_fb,
                                    "x": float(tpos["x"])
                                    if isinstance(tpos, dict) and tpos.get("x") is not None
                                    else None,
                                    "y": float(tpos["y"])
                                    if isinstance(tpos, dict) and tpos.get("y") is not None
                                    else None,
                                }
                            )

                    # Major Objectives (deduplicated Elemental Drakes vs generic slayDragon!)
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
            for tm in fg.get("teams") or ():
                tid_s = str(tm.get("id", ""))
                if tm.get("side"):
                    teams_side_map[tid_s] = str(tm["side"]).lower()
                team_box[tid_s] = {
                    "vision_per_min": round(float(tm.get("visionScorePerMinute") or 0.0), 3),
                    "vision_score": round(float(tm.get("visionScore") or 0.0), 1),
                    "dpm": round(float(tm.get("damagePerMinute") or 0.0), 1),
                    "forward_pct": round(float(tm.get("forwardPercentage") or 0.0), 2),
                    "baron_power_plays": len(tm.get("baronPowerPlays") or ()),
                }
                for pl in tm.get("players") or ():
                    pid_s = str(pl.get("id", ""))
                    ch = pl.get("character") or {}
                    inv_items = [
                        str(it.get("name", ""))
                        for it in ((pl.get("inventory") or {}).get("items") or ())
                        if isinstance(it, dict) and it.get("name")
                    ]
                    assists_from = {
                        str(af.get("playerId", "")): int(af.get("killAssistsReceived") or 0)
                        for af in (pl.get("killAssistsReceivedFromPlayer") or ())
                        if isinstance(af, dict) and af.get("playerId")
                    }
                    unit_kills = pl.get("unitKills") or ()
                    cs_count = sum(
                        int(uk.get("count") or 0)
                        for uk in unit_kills
                        if isinstance(uk, dict)
                        and str(uk.get("unitName", "")).lower() in ("minion", "neutralminion", "monster")
                    )
                    player_box[pid_s] = {
                        "player_id": pid_s,
                        "player_name": str(pl.get("name", "")).strip(),
                        "team_id": tid_s,
                        "character_id": str(ch.get("id", "")),
                        "character_name": str(ch.get("name", "")).strip(),
                        "kills": int(pl.get("kills") or 0),
                        "deaths": int(pl.get("deaths") or 0),
                        "assists": int(pl.get("killAssistsGiven") or 0),
                        "first_kill": bool(pl.get("firstKill")),
                        "cs": cs_count,
                        "net_worth": int(pl.get("netWorth") or pl.get("totalMoneyEarned") or 0),
                        "gpm": round(float(pl.get("moneyPerMinute") or 0.0), 1),
                        "gold_pct": round(float(pl.get("moneyPercentage") or 0.0), 2),
                        "vision_score": round(float(pl.get("visionScore") or 0.0), 1),
                        "vision_per_min": round(float(pl.get("visionScorePerMinute") or 0.0), 3),
                        "dpm": round(float(pl.get("damagePerMinute") or 0.0), 1),
                        "damage_pct": round(float(pl.get("damagePercentage") or 0.0), 2),
                        "kp": round(float(pl.get("killParticipation") or 0.0), 2),
                        "kda": round(float(pl.get("kdaRatio") or 0.0), 2),
                        "forward_pct": round(float(pl.get("forwardPercentage") or 0.0), 2),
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

        # Deduplicate generic `Dragon` event when elemental `*Drake` fired within +/- 2s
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
                "team1_side": teams_side_map.get(
                    str(mrow["team1_id"]).strip(), str(mrow["team1_side"]).lower()
                ),
                "team2_id": str(mrow["team2_id"]).strip(),
                "team2_name": str(mrow["team2_name"]).strip(),
                "team2_side": teams_side_map.get(
                    str(mrow["team2_id"]).strip(), str(mrow["team2_side"]).lower()
                ),
                "first_pick_team_id": first_pick_tid,
                "duration_sec": duration_sec,
                "draft_actions": draft_actions,
                "player_box": player_box,
                "team_box": team_box,
                "player_positions": dict(player_positions.get(key, {})),
                "early_items": {k_p: sorted(v_s) for k_p, v_s in early_items.get(key, {}).items()},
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
    data_dir: str | Path | None = None, max_workers: int | None = None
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

    # Load rosters for valid games, accurately counting raw >5-player sides BEFORE filtering bench subs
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
            rc["player_name"] = rc["player_name"].strip()
            rc["character_name"] = rc["character_name"].strip()
            raw_all_roster_counts[(gid, rc["team_id"])] += 1
            if rc["participation_status"] != "active" or not rc["character_name"]:
                inactive_subs_by_team[rc["team_id"]].add(rc["player_id"])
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

    workers = max_workers if max_workers is not None else min(8, os.cpu_count() or 4)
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
