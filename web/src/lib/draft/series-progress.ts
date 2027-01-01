import type { Bo5GamePlan, FearlessBurnRecord, Role } from "../types";
import { ROLES } from "./turn-rules";

/**
 * What already happened in the live series. It is the only source of truth for finished games:
 * the plan, the linter and the launch buttons read it and never write over it.
 */
export interface SeriesProgress {
  /** Finished games with the picks that were really locked. */
  playedGames: Bo5GamePlan[];
  /** Every champion those games burned for both teams. */
  burned: string[];
}

interface ReadProgressParams {
  gameNumber: number;
  burnedFearless: FearlessBurnRecord[];
  ourTeamId: string;
  oppTeamId: string;
  /** Lanes for a team's picks whose record carries no role (shared links, loaded replays). */
  resolveRoles: (champions: string[], side: "our" | "opp") => Partial<Record<Role, string>>;
}

/** Burns copied from a plan for a rehearsal are marked `planned` and do not count as played games. */
export function readSeriesProgress({
  gameNumber,
  burnedFearless,
  ourTeamId,
  oppTeamId,
  resolveRoles,
}: ReadProgressParams): SeriesProgress | null {
  const real = burnedFearless.filter((b) => !b.planned && b.gameNumber < gameNumber);
  if (real.length === 0) return null;
  const picksOf = (gn: number, teamId: string, side: "our" | "opp"): Partial<Record<Role, string>> => {
    const records = real.filter((b) => b.gameNumber === gn && b.teamId === teamId);
    const byRole: Partial<Record<Role, string>> = {};
    for (const b of records) if (b.role && !byRole[b.role]) byRole[b.role] = b.champion;
    if (Object.keys(byRole).length === records.length) return byRole;
    return resolveRoles(records.map((b) => b.champion), side);
  };
  const gameNumbers = [...new Set(real.map((b) => b.gameNumber))].sort((a, b) => a - b);
  return {
    playedGames: gameNumbers.map((gn) => ({
      gameNumber: gn as Bo5GamePlan["gameNumber"],
      ourPicks: picksOf(gn, ourTeamId, "our"),
      oppExpected: picksOf(gn, oppTeamId, "opp"),
      notes: "",
      played: true,
    })),
    burned: [...new Set(real.map((b) => b.champion))],
  };
}

/** Shows the real picks in finished games and drops burned champions from the games still to come. */
export function applySeriesProgress(plans: Bo5GamePlan[], progress: SeriesProgress | null): Bo5GamePlan[] {
  if (!progress) {
    return plans.some((gp) => gp.played) ? plans.map((gp) => ({ ...gp, played: undefined })) : plans;
  }
  const burned = new Set(progress.burned);
  const keepOpen = (picks: Partial<Record<Role, string>>): Partial<Record<Role, string>> =>
    Object.fromEntries(ROLES.filter((r) => picks[r] && !burned.has(picks[r]!)).map((r) => [r, picks[r]]));
  return plans.map((gp) => {
    const done = progress.playedGames.find((p) => p.gameNumber === gp.gameNumber);
    return done
      ? { ...gp, ourPicks: { ...done.ourPicks }, oppExpected: { ...done.oppExpected }, played: true }
      : { ...gp, ourPicks: keepOpen(gp.ourPicks), oppExpected: keepOpen(gp.oppExpected), played: undefined };
  });
}

/** Puts the finished games into a plan that is being filled, and reserves every burned champion. */
export function lockPlayedGames(
  plans: Bo5GamePlan[],
  progress: SeriesProgress | null | undefined,
  used: Set<string>
): void {
  if (!progress) return;
  for (const done of progress.playedGames) {
    const gp = plans.find((p) => p.gameNumber === done.gameNumber);
    if (!gp) continue;
    gp.ourPicks = { ...done.ourPicks };
    gp.oppExpected = { ...done.oppExpected };
    gp.played = true;
  }
  for (const ch of progress.burned) used.add(ch);
}

export type PlannerLaunch = "fresh" | "resume" | "already_played" | "not_yet";

/** What a launch button in Plan may do without losing the live series. */
export function resolvePlannerLaunch(params: {
  targetGame: number;
  liveGame: number;
  progress: SeriesProgress | null;
  boardHasPicks: boolean;
}): PlannerLaunch {
  const { targetGame, liveGame, progress, boardHasPicks } = params;
  if (targetGame === liveGame) return progress || boardHasPicks ? "resume" : "fresh";
  if (!progress) return "fresh";
  return targetGame < liveGame ? "already_played" : "not_yet";
}

