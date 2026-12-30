import { build20TurnSchedule, ROLES } from "./draft-engine";
import { matchFilmGameQuery } from "./search-engine";
import type {
  HydratedFilmDraftAction,
  HydratedFilmMatch,
  HydratedFilmPlayer,
  MatchFilmBundle,
  Role,
  ShowcaseSeries,
} from "./types";

export interface FilmPerspectiveRow {
  match: HydratedFilmMatch;
  sideIdx: 1 | 2;
  ourTeamId: string;
  ourTeamName: string;
  ourCoach: string;
  oppTeamId: string;
  oppTeamName: string;
  oppCoach: string;
  ourSide: "blue" | "red";
  ourIsFp: boolean;
  won: boolean;
  teamGd14: number | null;
  ourRoster: HydratedFilmPlayer[];
  oppRoster: HydratedFilmPlayer[];
  focalPlayer?: HydratedFilmPlayer;
  laneOpponent?: HydratedFilmPlayer;
  ourBans: string[];
  oppBans: string[];
}

export interface FilmMatchupRow {
  oppChampion: string;
  games: number;
  wins: number;
  wr: number;
  avgGd14: number | null;
  avgKda: number;
}

export interface FilmAllyRow {
  allyChampion: string;
  role: Role;
  games: number;
  wins: number;
  wr: number;
}

export interface FilmSliceSummary {
  games: number;
  wins: number;
  wr: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  kda: number;
  avgGd14: number | null;
  avgCsm: number;
  avgControlWards: number;
  avgVisionPerMin: number;
  fp1Games: number;
  p1BlindGames: number;
  p2CounterGames: number;
  blueGames: number;
  blueWins: number;
  redGames: number;
  redWins: number;
  laneMatchups: FilmMatchupRow[];
  allyPartners: FilmAllyRow[];
}

export function pickSeqToBadge(seq: number): string {
  const map: Record<number, string> = {
    7: "FP P1",
    8: "SP P1",
    9: "SP P2",
    10: "FP P2",
    11: "FP P3",
    12: "SP P3",
    17: "SP P4",
    18: "FP P4",
    19: "FP P5",
    20: "SP P5",
  };
  return map[seq] ?? (seq > 0 ? `#${seq}` : "—");
}

/**
 * Hydrate compact integer-indexed `web/.local-data/match_film.json` into rich objects.
 */
export function hydrateMatchFilmBundle(bundle: MatchFilmBundle): HydratedFilmMatch[] {
  if (
    bundle.mode !== "full_corpus" ||
    !bundle.matches ||
    !bundle.champions ||
    !bundle.events ||
    !bundle.teams ||
    !bundle.players ||
    !bundle.coaches
  ) {
    return [];
  }

  const champs = bundle.champions;
  const events = bundle.events;
  const teams = bundle.teams;
  const players = bundle.players;
  const coaches = bundle.coaches;
  const itemsDict = bundle.items ?? [];

  return bundle.matches.map((m) => {
    const [t1Id, t1Name] = teams[m.t1] ?? ["", "Team 1"];
    const [t2Id, t2Name] = teams[m.t2] ?? ["", "Team 2"];
    const fpTeamId = m.fpt === 0 ? t1Id : t2Id;
    const spTeamId = m.fpt === 0 ? t2Id : t1Id;
    const sched = build20TurnSchedule(fpTeamId, spTeamId);

    let banOrd = 0;
    let pickOrd = 0;
    const draftActions: HydratedFilmDraftAction[] = m.da.map((entry, i) => {
      const slot = sched[i];
      if (Array.isArray(entry)) {
        const [cIdx, typeFlag, teamFlag] = entry;
        const actType: "ban" | "pick" = typeFlag === 0 ? "ban" : "pick";
        const actTid = teamFlag === 0 ? t1Id : t2Id;
        const orderSlot: "FP" | "SP" = actTid === fpTeamId ? "FP" : "SP";
        if (actType === "ban") banOrd++;
        else pickOrd++;
        const phase: 1 | 2 = actType === "ban" ? (banOrd <= 6 ? 1 : 2) : pickOrd <= 6 ? 1 : 2;
        const useSchedLabel =
          slot && slot.type === actType && slot.teamId === actTid && m.da.length === 20;
        const label = useSchedLabel
          ? slot.label
          : `${orderSlot} ${actType === "ban" ? "B" : "P"}${actType === "ban" ? Math.ceil(banOrd / 2) : Math.ceil(pickOrd / 2)}`;
        return {
          seq: i + 1,
          phase,
          type: actType,
          orderSlot,
          label,
          teamId: actTid,
          teamName: actTid === t1Id ? t1Name : t2Name,
          champion: cIdx >= 0 ? champs[cIdx] ?? "" : "",
        };
      }
      const cIdx = entry;
      const actTid = slot ? slot.teamId : i % 2 === 0 ? fpTeamId : spTeamId;
      return {
        seq: i + 1,
        phase: slot ? slot.phase : i < 12 ? 1 : 2,
        type: slot ? slot.type : i < 6 || (i >= 12 && i < 16) ? "ban" : "pick",
        orderSlot: slot ? slot.orderSlot : "FP",
        label: slot ? slot.label : `#${i + 1}`,
        teamId: actTid,
        teamName: actTid === t1Id ? t1Name : t2Name,
        champion: cIdx >= 0 ? champs[cIdx] ?? "" : "",
      };
    });

    const unpackRoster = (rows: typeof m.r1): HydratedFilmPlayer[] =>
      ROLES.map((rl, idx) => {
        const row = rows[idx];
        if (!row || row[0] < 0) {
          return {
            playerId: "",
            playerName: "—",
            role: rl,
            champion: "",
            kills: 0,
            deaths: 0,
            assists: 0,
            cs: 0,
            gd14: null,
            controlWards: 0,
            visionScore: 0,
            soloKills: 0,
            pickSeq: 0,
            items: [],
          };
        }
        const [pIdx, cIdx, kills, deaths, assists, cs, gd14, cw, vis, sk, pseq, itemIdxs] = row;
        const [pid, pname] = players[pIdx] ?? ["", "Unknown"];
        const resolvedItems = Array.isArray(itemIdxs)
          ? itemIdxs.map((ii) => itemsDict[ii]).filter((s): s is string => Boolean(s))
          : [];
        return {
          playerId: pid,
          playerName: pname,
          role: rl,
          champion: cIdx >= 0 ? champs[cIdx] ?? "" : "",
          kills,
          deaths,
          assists,
          cs,
          gd14,
          controlWards: cw,
          visionScore: vis,
          soloKills: sk,
          pickSeq: pseq,
          items: resolvedItems,
        };
      });

    return {
      gameId: m.id,
      seriesId: m.sid,
      date: m.d,
      patch: m.p,
      event: events[m.ev] ?? "Official Match",
      gameNumber: m.gn,
      durationSec: m.dur,
      team1Id: t1Id,
      team1Name: t1Name,
      team1Coach: coaches[m.c1] ?? "Coaching Staff",
      team1Side: m.t1s === 1 ? "blue" : "red",
      team2Id: t2Id,
      team2Name: t2Name,
      team2Coach: coaches[m.c2] ?? "Coaching Staff",
      team2Side: m.t1s === 1 ? "red" : "blue",
      firstPickTeamId: fpTeamId,
      winnerTeamId: m.w === 0 ? t1Id : t2Id,
      team1Gd14: m.gd14,
      goldCurve: m.gc ?? [],
      objTimeline: m.obj ?? [],
      draftActions,
      team1Roster: unpackRoster(m.r1),
      team2Roster: unpackRoster(m.r2),
    };
  });
}

/**
 * Fallback hydration from permitted public `showcase_series.json` (used on public deploy without `.local-data`).
 */
export function hydrateShowcaseSeriesToFilm(seriesList: ShowcaseSeries[]): HydratedFilmMatch[] {
  const out: HydratedFilmMatch[] = [];
  for (const sr of seriesList) {
    for (const gm of sr.games) {
      const fpTid = gm.first_pick_team_id || sr.team1_id;
      const spTid = fpTid === sr.team1_id ? sr.team2_id : sr.team1_id;
      const sched = build20TurnSchedule(fpTid, spTid);

      const draftActions: HydratedFilmDraftAction[] = gm.draft_actions.map((da, idx) => {
        const slot = sched[idx];
        return {
          seq: da.seq,
          phase: slot ? slot.phase : idx < 12 ? 1 : 2,
          type: da.type,
          orderSlot: slot ? slot.orderSlot : "FP",
          label: slot ? slot.label : `#${da.seq}`,
          teamId: da.team_id,
          teamName: da.team_id === sr.team1_id ? sr.team1_name : sr.team2_name,
          champion: da.champion,
        };
      });

      const packSide = (tid: string): HydratedFilmPlayer[] => {
        const sideEntries = gm.lineups.filter((l) => l.team_id === tid);
        return ROLES.map((rl) => {
          const hit = sideEntries.find((l) => l.role === rl);
          return {
            playerId: hit?.player_id ?? "",
            playerName: hit?.player_name ?? "—",
            role: rl,
            champion: hit?.champion ?? "",
            kills: hit?.kills ?? 0,
            deaths: hit?.deaths ?? 0,
            assists: hit?.assists ?? 0,
            cs: hit?.cs ?? 0,
            gd14: hit?.gd14 ?? null,
            controlWards: hit?.control_wards ?? 0,
            visionScore: hit?.vision_score ?? 0,
            soloKills: hit?.solo_kills ?? 0,
            pickSeq: hit?.pick_seq ?? 0,
            items: hit?.items ?? [],
          };
        });
      };

      out.push({
        gameId: gm.game_id ?? `${sr.series_id}-g${gm.game_number}`,
        seriesId: sr.series_id,
        date: sr.date,
        patch: gm.patch || sr.patch,
        event: sr.event || "LCS 2026 Playoffs",
        gameNumber: gm.game_number,
        durationSec: gm.duration_sec,
        team1Id: sr.team1_id,
        team1Name: sr.team1_name,
        team1Coach: sr.team1_coach ?? "Coaching Staff",
        team1Side: gm.team1_side,
        team2Id: sr.team2_id,
        team2Name: sr.team2_name,
        team2Coach: sr.team2_coach ?? "Coaching Staff",
        team2Side: gm.team2_side,
        firstPickTeamId: fpTid,
        winnerTeamId: gm.winner_team_id,
        team1Gd14: gm.team1_gd14 ?? null,
        goldCurve: gm.gold_curve ?? [],
        objTimeline: gm.obj_timeline ?? [],
        draftActions,
        team1Roster: packSide(sr.team1_id),
        team2Roster: packSide(sr.team2_id),
      });
    }
  }
  return out;
}

export interface FilmFilterParams {
  champion?: string;
  teamId?: string;
  teamName?: string;
  playerId?: string;
  playerName?: string;
  coachName?: string;
  role?: Role | "all";
  season?: "all" | "2026" | "2025";
  event?: string;
  patch?: string;
  side?: "all" | "blue" | "red";
  order?: "all" | "fp" | "sp";
  outcome?: "all" | "win" | "loss";
  pickContext?: "all" | "blind" | "counter";
  vsChampion?: string;
  searchQuery?: string;
}

/**
 * Extract all matching perspective rows (from newest to oldest) for the Film Room query & filters.
 */
export function filterFilmPerspectiveRows(
  matches: HydratedFilmMatch[],
  params: FilmFilterParams
): FilmPerspectiveRow[] {
  const out: FilmPerspectiveRow[] = [];
  const qRaw = (params.searchQuery ?? "").trim();
  const teamNameNeedle = params.teamName?.trim().toLowerCase() ?? "";

  for (const m of matches) {
    if (params.season && params.season !== "all" && !m.date.startsWith(params.season)) continue;
    if (params.event && params.event !== "ALL" && m.event !== params.event) continue;
    if (params.patch && params.patch !== "ALL" && m.patch !== params.patch) continue;
    if (qRaw && matchFilmGameQuery(m, qRaw) === 0) continue;

    for (const sideIdx of [1, 2] as const) {
      const ourTeamId = sideIdx === 1 ? m.team1Id : m.team2Id;
      const ourTeamName = sideIdx === 1 ? m.team1Name : m.team2Name;
      const ourCoach = sideIdx === 1 ? m.team1Coach : m.team2Coach;
      const oppTeamId = sideIdx === 1 ? m.team2Id : m.team1Id;
      const oppTeamName = sideIdx === 1 ? m.team2Name : m.team1Name;
      const oppCoach = sideIdx === 1 ? m.team2Coach : m.team1Coach;
      const ourSide = sideIdx === 1 ? m.team1Side : m.team2Side;
      const ourIsFp = m.firstPickTeamId === ourTeamId;
      const won = m.winnerTeamId === ourTeamId;
      const ourRoster = sideIdx === 1 ? m.team1Roster : m.team2Roster;
      const oppRoster = sideIdx === 1 ? m.team2Roster : m.team1Roster;
      const teamGd14 =
        m.team1Gd14 === null ? null : sideIdx === 1 ? m.team1Gd14 : -m.team1Gd14;

      if (params.teamId) {
        if (ourTeamId !== params.teamId) continue;
      } else if (teamNameNeedle) {
        if (ourTeamName.trim().toLowerCase() !== teamNameNeedle) continue;
      }
      if (params.coachName && ourCoach !== params.coachName) continue;
      if (params.side && params.side !== "all" && ourSide !== params.side) continue;
      if (params.order === "fp" && !ourIsFp) continue;
      if (params.order === "sp" && ourIsFp) continue;
      if (params.outcome === "win" && !won) continue;
      if (params.outcome === "loss" && won) continue;

      let focal: HydratedFilmPlayer | undefined;
      if (params.champion) {
        focal = ourRoster.find(
          (p) =>
            p.champion === params.champion &&
            (!params.role || params.role === "all" || p.role === params.role) &&
            (!params.playerId || p.playerId === params.playerId) &&
            (!params.playerName || p.playerName.toLowerCase() === params.playerName.toLowerCase())
        );
        if (!focal) continue;
      } else if (params.playerId || params.playerName) {
        focal = ourRoster.find(
          (p) =>
            (params.playerId ? p.playerId === params.playerId : true) &&
            (params.playerName ? p.playerName.toLowerCase() === params.playerName.toLowerCase() : true) &&
            (!params.role || params.role === "all" || p.role === params.role)
        );
        if (!focal) continue;
      } else if (params.role && params.role !== "all") {
        focal = ourRoster.find((p) => p.role === params.role);
      }

      const laneOpp = focal ? oppRoster.find((p) => p.role === focal!.role) : undefined;
      if (params.vsChampion && params.vsChampion !== "ALL") {
        if (!laneOpp || laneOpp.champion !== params.vsChampion) continue;
      }

      if (params.pickContext && params.pickContext !== "all") {
        if (!focal || !laneOpp || focal.pickSeq <= 0 || laneOpp.pickSeq <= 0) continue;
        if (params.pickContext === "blind" && !(focal.pickSeq < laneOpp.pickSeq)) continue;
        if (params.pickContext === "counter" && !(focal.pickSeq > laneOpp.pickSeq)) continue;
      }

      // Avoid emitting both sides of the same game when browsing global archive with no team/player/champ scope
      if (
        sideIdx === 2 &&
        !params.teamId &&
        !teamNameNeedle &&
        !params.playerId &&
        !params.playerName &&
        !params.champion &&
        !params.coachName &&
        (!params.role || params.role === "all") &&
        (!params.side || params.side === "all") &&
        (!params.order || params.order === "all") &&
        (!params.outcome || params.outcome === "all")
      ) {
        continue;
      }

      const ourBans = m.draftActions
        .filter((d) => d.type === "ban" && d.teamId === ourTeamId && d.champion)
        .map((d) => d.champion);
      const oppBans = m.draftActions
        .filter((d) => d.type === "ban" && d.teamId === oppTeamId && d.champion)
        .map((d) => d.champion);

      out.push({
        match: m,
        sideIdx,
        ourTeamId,
        ourTeamName,
        ourCoach,
        oppTeamId,
        oppTeamName,
        oppCoach,
        ourSide,
        ourIsFp,
        won,
        teamGd14,
        ourRoster,
        oppRoster,
        focalPlayer: focal,
        laneOpponent: laneOpp,
        ourBans,
        oppBans,
      });
    }
  }

  return out.sort((a, b) => {
    if (a.match.date !== b.match.date) return b.match.date.localeCompare(a.match.date);
    return b.match.gameNumber - a.match.gameNumber;
  });
}

/**
 * Aggregate KPIs, lane matchup records, and ally co-pick synergies over a filtered set of Film Room matches.
 */
export function summarizeFilmRows(rows: FilmPerspectiveRow[]): FilmSliceSummary {
  const games = rows.length;
  if (games === 0) {
    return {
      games: 0,
      wins: 0,
      wr: 0,
      avgKills: 0,
      avgDeaths: 0,
      avgAssists: 0,
      kda: 0,
      avgGd14: null,
      avgCsm: 0,
      avgControlWards: 0,
      avgVisionPerMin: 0,
      fp1Games: 0,
      p1BlindGames: 0,
      p2CounterGames: 0,
      blueGames: 0,
      blueWins: 0,
      redGames: 0,
      redWins: 0,
      laneMatchups: [],
      allyPartners: [],
    };
  }

  let wins = 0;
  let totK = 0;
  let totD = 0;
  let totA = 0;
  let totCsm = 0;
  let totCw = 0;
  let totVm = 0;
  let fp1Games = 0;
  let p1BlindGames = 0;
  let p2CounterGames = 0;
  let blueGames = 0;
  let blueWins = 0;
  let redGames = 0;
  let redWins = 0;
  let statN = 0;
  const gdVals: number[] = [];

  const matchupMap = new Map<
    string,
    { games: number; wins: number; gds: number[]; k: number; d: number; a: number }
  >();
  const allyMap = new Map<string, { role: Role; games: number; wins: number }>();

  for (const r of rows) {
    if (r.won) wins++;
    if (r.ourSide === "blue") {
      blueGames++;
      if (r.won) blueWins++;
    } else {
      redGames++;
      if (r.won) redWins++;
    }

    const durMin = Math.max(10, r.match.durationSec / 60);
    const fp = r.focalPlayer;
    if (fp) {
      statN++;
      totK += fp.kills;
      totD += fp.deaths;
      totA += fp.assists;
      totCsm += fp.cs / durMin;
      totCw += fp.controlWards;
      totVm += fp.visionScore / durMin;
      if (fp.gd14 !== null) gdVals.push(fp.gd14);
      if (fp.pickSeq === 7) fp1Games++;
      if (r.laneOpponent && fp.pickSeq > 0 && r.laneOpponent.pickSeq > 0) {
        if (fp.pickSeq < r.laneOpponent.pickSeq) p1BlindGames++;
        else if (fp.pickSeq > r.laneOpponent.pickSeq) p2CounterGames++;
      }

      if (r.laneOpponent && r.laneOpponent.champion) {
        const oppC = r.laneOpponent.champion;
        const cur = matchupMap.get(oppC) ?? { games: 0, wins: 0, gds: [], k: 0, d: 0, a: 0 };
        cur.games++;
        if (r.won) cur.wins++;
        if (fp.gd14 !== null) cur.gds.push(fp.gd14);
        cur.k += fp.kills;
        cur.d += fp.deaths;
        cur.a += fp.assists;
        matchupMap.set(oppC, cur);
      }

      for (const ally of r.ourRoster) {
        if (!ally.champion || ally.champion === fp.champion) continue;
        const cur = allyMap.get(ally.champion) ?? { role: ally.role, games: 0, wins: 0 };
        cur.games++;
        if (r.won) cur.wins++;
        allyMap.set(ally.champion, cur);
      }
    } else if (r.teamGd14 !== null) {
      gdVals.push(r.teamGd14);
    }
  }

  const denom = Math.max(1, statN);
  const laneMatchups: FilmMatchupRow[] = Array.from(matchupMap.entries())
    .map(([oppChampion, v]) => ({
      oppChampion,
      games: v.games,
      wins: v.wins,
      wr: v.wins / v.games,
      avgGd14: v.gds.length > 0 ? Math.round(v.gds.reduce((s, x) => s + x, 0) / v.gds.length) : null,
      avgKda: Number(((v.k + v.a) / Math.max(1, v.d)).toFixed(2)),
    }))
    .sort((a, b) => b.games - a.games || b.wr - a.wr)
    .slice(0, 10);

  const allyPartners: FilmAllyRow[] = Array.from(allyMap.entries())
    .map(([allyChampion, v]) => ({
      allyChampion,
      role: v.role,
      games: v.games,
      wins: v.wins,
      wr: v.wins / v.games,
    }))
    .sort((a, b) => b.games - a.games || b.wr - a.wr)
    .slice(0, 8);

  return {
    games,
    wins,
    wr: wins / games,
    avgKills: Number((totK / denom).toFixed(1)),
    avgDeaths: Number((totD / denom).toFixed(1)),
    avgAssists: Number((totA / denom).toFixed(1)),
    kda: Number(((totK + totA) / Math.max(1, totD)).toFixed(2)),
    avgGd14: gdVals.length > 0 ? Math.round(gdVals.reduce((s, x) => s + x, 0) / gdVals.length) : null,
    avgCsm: Number((totCsm / denom).toFixed(1)),
    avgControlWards: Number((totCw / denom).toFixed(1)),
    avgVisionPerMin: Number((totVm / denom).toFixed(2)),
    fp1Games,
    p1BlindGames,
    p2CounterGames,
    blueGames,
    blueWins,
    redGames,
    redWins,
    laneMatchups,
    allyPartners,
  };
}
