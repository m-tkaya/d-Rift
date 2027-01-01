import type {
  DraftModelBundle,
  DraftTurnSlot, Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseGame, TeamDossier
} from "../types";
import { computeEloDeconfoundedDraftEdge } from "./comp-audit";
import {
  build20TurnSchedule, ROLES
} from "./turn-rules";
import { recommendSlotActions } from "./slot-recommender";

export interface DraftAuditTurn {
  seq: number;
  label: string;
  type: "ban" | "pick";
  actingTeamId: string;
  actingTeamName: string;
  isOurTurn: boolean;
  actualChampion: string;
  aiTop1: string;
  aiTop3: string[];
  aiTop5: Array<{ champion: string; probability: number }>;
  aiRank: number | null;
  verdict: "exact" | "top3" | "top5" | "pivot";
  ourDraftEdgeAfterPct: number;
  ourWinProbAfterPct: number;
  edgeDeltaPct: number;
}

export interface ProDraftAuditResult {
  totalTurns: number;
  top1Hits: number;
  top3Hits: number;
  top5Hits: number;
  banTop5Hits: number;
  banTurns: number;
  pickTop5Hits: number;
  pickTurns: number;
  hitRateTop5Pct: number;
  finalDraftEdgePct: number;
  finalWinProbPct: number;
  isCausalTrace: boolean;
  historicalRosterLabel: string;
  turns: DraftAuditTurn[];
  turningPoints: DraftAuditTurn[];
}

function resolveHistoricalLineupForTeam(
  game: ShowcaseGame,
  team: TeamDossier,
  fallbackLineup: Record<Role, PlayerProfile>
): Record<Role, PlayerProfile> {
  const candidates: PlayerProfile[] = [
    ...Object.values(team.active_lineup ?? {}),
    ...(team.substitutes ?? []),
    ...(team.former_players ?? []),
  ];
  const out: Record<Role, PlayerProfile> = { ...fallbackLineup };
  for (const entry of game.lineups ?? []) {
    if (entry.team_id !== team.team_id) continue;
    const rl = entry.role as Role;
    if (!ROLES.includes(rl)) continue;
    const matched = candidates.find(
      (p) =>
        (entry.player_id && p.player_id === entry.player_id) ||
        p.player_name.toLowerCase() === entry.player_name.toLowerCase()
    );
    if (matched) {
      out[rl] = matched;
    } else if (out[rl]) {
      out[rl] = {
        ...out[rl],
        player_id: entry.player_id ?? out[rl].player_id,
        player_name: entry.player_name,
      };
    }
  }
  return out;
}

/**
 * Pure causal 20-turn audit of an official pro game against d-Rift's walk-forward engine.
 * When precomputed strictly causal ETL traces (`game.causal_replay`) are present, uses the exact
 * zero-leakage predictions from `OnlineDraftHistory` (strictly `t_train < t_game` with the match's
 * historical 5-player rosters); otherwise falls back to live model replay with historical rosters.
 */
export function auditProDraftReplay(params: {
  game: ShowcaseGame;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  burnedFearless: Set<string>;
  priorSeriesBans: Record<string, string[]>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale: Locale;
}): ProDraftAuditResult {
  const {
    game,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    burnedFearless,
    priorSeriesBans,
    comfortSlider,
    model,
    locale,
  } = params;

  const histOurLineup = resolveHistoricalLineupForTeam(game, ourTeam, ourLineup);
  const histOppLineup = resolveHistoricalLineupForTeam(game, oppTeam, oppLineup);
  const causalBySeq = new Map<number, { rank: number; prob: number; top5: Array<[string, number]> }>();
  for (const row of game.causal_replay ?? []) {
    if (Array.isArray(row) && row.length >= 4) {
      causalBySeq.set(row[0], { rank: row[1], prob: row[2], top5: row[3] });
    }
  }
  const isCausalTrace = causalBySeq.size >= Math.min(20, game.draft_actions.length) && causalBySeq.size > 0;
  const historicalRosterLabel = ROLES.map((r) => histOurLineup[r]?.player_name).filter(Boolean).join(" · ");

  const fpTeamId = ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id;
  const spTeamId = ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id;
  const schedule = build20TurnSchedule(fpTeamId, spTeamId);

  const ourPicks: string[] = [];
  const oppPicks: string[] = [];
  const ourBans: string[] = [];
  const oppBans: string[] = [];
  const unavailable = new Set<string>(burnedFearless);

  const baselineEdge = computeEloDeconfoundedDraftEdge({
    ourTeam,
    oppTeam,
    ourLineup: histOurLineup,
    oppLineup: histOppLineup,
    ourMapSide,
    ourIsFirstPick,
    ourPicks: [],
    oppPicks: [],
    burnedFearless,
    comfortSlider,
    model,
    locale,
    gameNumber: game.game_number,
  });

  let prevEdgePct = baselineEdge.netDraftEdgePct;
  let prevWinProbPct = Number((baselineEdge.projectedProb * 100).toFixed(1));

  const turns: DraftAuditTurn[] = [];
  let top1Hits = 0;
  let top3Hits = 0;
  let top5Hits = 0;
  let banTop5Hits = 0;
  let banTurns = 0;
  let pickTop5Hits = 0;
  let pickTurns = 0;

  const totalActions = Math.min(20, game.draft_actions.length);
  for (let i = 0; i < totalActions; i++) {
    const da = game.draft_actions[i];
    const schedSlot = schedule[i];
    const isOurTurn = da.team_id === ourTeam.team_id;
    const slot: DraftTurnSlot = {
      ...schedSlot,
      type: da.type,
      teamId: da.team_id,
    };

    const actingTeam = isOurTurn ? ourTeam : oppTeam;
    const waitingTeam = isOurTurn ? oppTeam : ourTeam;
    const actingLineup = isOurTurn ? histOurLineup : histOppLineup;
    const waitingLineup = isOurTurn ? histOppLineup : histOurLineup;
    const actingPicks = isOurTurn ? ourPicks : oppPicks;
    const waitingPicks = isOurTurn ? oppPicks : ourPicks;
    const actingBans = isOurTurn ? ourBans : oppBans;
    const priorBansSet = new Set<string>(priorSeriesBans[actingTeam.team_id] ?? []);

    const causalTurn = causalBySeq.get(da.seq);
    let aiTop1 = "—";
    let aiTop3: string[] = [];
    let aiTop5: Array<{ champion: string; probability: number }> = [];
    let aiRank: number | null = null;

    if (causalTurn && causalTurn.top5.length > 0) {
      aiTop5 = causalTurn.top5.slice(0, 5).map(([champion, probability]) => ({ champion, probability }));
      aiTop1 = aiTop5[0]?.champion ?? "—";
      aiTop3 = aiTop5.slice(0, 3).map((x) => x.champion);
      aiRank = causalTurn.rank > 0 ? causalTurn.rank : null;
    } else {
      const recs = recommendSlotActions({
        slot,
        actingTeam,
        oppTeam: waitingTeam,
        actingLineup,
        oppLineup: waitingLineup,
        actingPicks,
        oppPicks: waitingPicks,
        actingBans,
        priorSeriesBansByActing: priorBansSet,
        priorSeriesBansByOpp: new Set<string>(priorSeriesBans[waitingTeam.team_id] ?? []),
        unavailable,
        comfortSlider,
        model,
        limit: 10,
        locale,
      });
      const matchIdx = recs.findIndex((r) => r.champion === da.champion);
      aiRank = matchIdx >= 0 ? matchIdx + 1 : null;
      aiTop1 = recs[0]?.champion ?? "—";
      aiTop3 = recs.slice(0, 3).map((r) => r.champion);
      aiTop5 = recs.slice(0, 5).map((r) => ({ champion: r.champion, probability: r.probability }));
    }

    const verdict: DraftAuditTurn["verdict"] =
      aiRank === 1
        ? "exact"
        : aiRank !== null && aiRank <= 3
          ? "top3"
          : aiRank !== null && aiRank <= 5
            ? "top5"
            : "pivot";

    if (aiRank === 1) top1Hits++;
    if (aiRank !== null && aiRank <= 3) top3Hits++;
    if (aiRank !== null && aiRank <= 5) top5Hits++;

    if (da.type === "ban") {
      banTurns++;
      if (aiRank !== null && aiRank <= 5) banTop5Hits++;
      if (isOurTurn) ourBans.push(da.champion);
      else oppBans.push(da.champion);
    } else {
      pickTurns++;
      if (aiRank !== null && aiRank <= 5) pickTop5Hits++;
      if (isOurTurn) ourPicks.push(da.champion);
      else oppPicks.push(da.champion);
    }
    unavailable.add(da.champion);

    let nextEdgePct = prevEdgePct;
    let nextWinProbPct = prevWinProbPct;
    let edgeDeltaPct = 0;

    if (da.type === "pick") {
      const edgeAfter = computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup: histOurLineup,
        oppLineup: histOppLineup,
        ourMapSide,
        ourIsFirstPick,
        ourPicks,
        oppPicks,
        burnedFearless,
        comfortSlider,
        model,
        locale,
        gameNumber: game.game_number,
      });
      nextEdgePct = edgeAfter.netDraftEdgePct;
      nextWinProbPct = Number((edgeAfter.projectedProb * 100).toFixed(1));
      edgeDeltaPct = Number((nextEdgePct - prevEdgePct).toFixed(2));
      prevEdgePct = nextEdgePct;
      prevWinProbPct = nextWinProbPct;
    }

    turns.push({
      seq: i + 1,
      label: slot.label,
      type: da.type,
      actingTeamId: da.team_id,
      actingTeamName: actingTeam.team_name,
      isOurTurn,
      actualChampion: da.champion,
      aiTop1,
      aiTop3,
      aiTop5,
      aiRank,
      verdict,
      ourDraftEdgeAfterPct: nextEdgePct,
      ourWinProbAfterPct: nextWinProbPct,
      edgeDeltaPct,
    });
  }

  // Pick top 3 highest-impact pick turns (ordered chronologically so the draft story reads cleanly)
  const turningPoints = [...turns]
    .filter((tr) => tr.type === "pick")
    .sort((a, b) => {
      const diff = Math.abs(b.edgeDeltaPct) - Math.abs(a.edgeDeltaPct);
      if (Math.abs(diff) > 0.05) return diff;
      const aPivot = a.verdict === "pivot" ? 1 : 0;
      const bPivot = b.verdict === "pivot" ? 1 : 0;
      return bPivot - aPivot || a.seq - b.seq;
    })
    .slice(0, 3)
    .sort((a, b) => a.seq - b.seq);

  return {
    totalTurns: turns.length,
    top1Hits,
    top3Hits,
    top5Hits,
    banTop5Hits,
    banTurns,
    pickTop5Hits,
    pickTurns,
    hitRateTop5Pct: turns.length > 0 ? Number(((top5Hits / turns.length) * 100).toFixed(1)) : 0,
    finalDraftEdgePct: prevEdgePct,
    finalWinProbPct: prevWinProbPct,
    isCausalTrace,
    historicalRosterLabel,
    turns,
    turningPoints,
  };
}
