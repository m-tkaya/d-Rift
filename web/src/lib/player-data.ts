import type { PlayerProfile, PoolEntry, ProtectPickItem, Role, TeamDossier } from "./types";

/**
 * False for a player with no GRID games and no coach-entered champions. "No data" is not "no champions":
 * such a player must never be ranked as the weakest pool or given a risk figure.
 */
export function hasPlayerData(pl: PlayerProfile | undefined | null): boolean {
  return Boolean(pl) && (pl!.games > 0 || pl!.pool.length > 0);
}

/** Drops lanes without player data, unless that would leave nothing to compare. */
export function withPlayerData<T extends { role: Role }>(
  rows: T[],
  lineup: Partial<Record<Role, PlayerProfile>>
): T[] {
  const known = rows.filter((row) => hasPlayerData(lineup[row.role]));
  return known.length > 0 ? known : rows;
}

export const COMFORT_MIN_STAGE_GAMES = 3;
export const LOW_WR = 0.45;

/**
 * The one definition of a comfort pick on every screen: 3+ stage games.
 * Win rate does not change the count; a losing pick stays in it and is flagged with `isLowWrComfort`.
 */
export function isComfortPoolEntry(entry: { games: number }): boolean {
  return entry.games >= COMFORT_MIN_STAGE_GAMES;
}

export function isLowWrComfort(entry: { games: number; raw_wr: number }): boolean {
  return isComfortPoolEntry(entry) && entry.raw_wr < LOW_WR;
}

export function countPlayerComfortPicks(pl: PlayerProfile | undefined): number {
  return (pl?.pool ?? []).filter(isComfortPoolEntry).length;
}

/** Ready for planning: a stage comfort pick, or one the coach marked Core/Scrim. Never shown as stage comfort. */
export function isPlanReadyEntry(entry: Pick<PoolEntry, "games" | "coachReady">): boolean {
  return Boolean(entry.coachReady) || isComfortPoolEntry(entry);
}

/** A plan-ready pick that is also worth planning around: enough winning games, or the coach's own mark. */
export function isPlanPick(
  entry: Pick<PoolEntry, "games" | "raw_wr" | "coachReady">,
  minGames = COMFORT_MIN_STAGE_GAMES,
  minWr = 0.5
): boolean {
  return Boolean(entry.coachReady) || (entry.games >= minGames && entry.raw_wr >= minWr);
}

/** Coach-marked picks without 3+ stage games. */
export function countCoachAdded(pl: PlayerProfile | undefined): number {
  return (pl?.pool ?? []).filter((p) => p.coachReady && !isComfortPoolEntry(p)).length;
}

/** "4 comfort" or "4 comfort + 1 coach-added". */
export function comfortCountLabel(pl: PlayerProfile | undefined): string {
  const added = countCoachAdded(pl);
  return `${countPlayerComfortPicks(pl)} comfort${added > 0 ? ` + ${added} coach-added` : ""}`;
}

/** Under 10 games a percentage says almost nothing (4 of 5 could be anything from 44% to 95%), so screens print only W–L. */
export const MIN_GAMES_FOR_WR_PCT = 10;
/** 5+ stage games: 72% of players pick the champion again within their next 20 games (62% at 3–4). d-Rift rule, not a coaching standard. */
export const REGULAR_MIN_STAGE_GAMES = 5;
export const POOL_RULE_NOTE =
  "Comfort = 3+ stage games, Regular = 5+. Percentages start at 10 games. These are d-Rift rules based on GRID data, not a coaching standard; scrims are not in the data.";

/** "4W–1L", and from 10 games on "8W–4L · 67%". */
export function stageRecord(wins: number, games: number): string {
  const record = `${wins}W–${games - wins}L`;
  return games >= MIN_GAMES_FOR_WR_PCT ? `${record} · ${Math.round((wins / games) * 100)}%` : record;
}

/** Same text for callers that only hold games and a win rate (0–1). */
export function stageRecordFromWr(games: number, wr: number): string {
  return stageRecord(Math.round(games * wr), games);
}

/** Win rate (0–100) read back from a suggestion text that quotes a player's record; null when it quotes none. */
export function reasonWinPct(reason: string): number | null {
  if (reason.startsWith("Fearless Pinch")) return null;
  const rec = reason.match(/(\d+)W–(\d+)L/);
  if (!rec) return null;
  const games = Number(rec[1]) + Number(rec[2]);
  return games > 0 ? Math.round((Number(rec[1]) / games) * 100) : null;
}

export function poolTierLabel(games: number): "Regular" | "Comfort" | "Tried" | "No stage games" {
  if (games >= REGULAR_MIN_STAGE_GAMES) return "Regular";
  if (games >= COMFORT_MIN_STAGE_GAMES) return "Comfort";
  return games > 0 ? "Tried" : "No stage games";
}

/** The one way a pool record is written: the real W–L, or a plain statement that there are no stage games. */
export function poolRecordLabel(
  entry: Pick<PoolEntry, "games" | "wins" | "coachReady">
): string {
  const mark = entry.coachReady === "core" ? "Coach Core" : entry.coachReady ? "Coach-added" : "";
  if (entry.games === 0) return mark ? `${mark} · no stage games` : "No stage games";
  const record = stageRecord(entry.wins, entry.games);
  return mark ? `${record} · ${mark}` : record;
}

const PLAN_WEIGHT = { core: { games: 6, wr: 0.6 }, scrim: { games: 5, wr: 0.56 } } as const;

/**
 * Ranking weight for the series planner and pool simulation: a coach-marked pick is treated like a regular one.
 * Internal only. Never print these numbers and never pass them to the Win% model.
 */
export function toPlanWeight<T extends PoolEntry | undefined>(entry: T): T {
  if (!entry?.coachReady) return entry;
  const plan = PLAN_WEIGHT[entry.coachReady];
  const games = Math.max(entry.games, plan.games);
  const raw_wr = Math.max(entry.raw_wr, plan.wr);
  return {
    ...entry,
    games,
    raw_wr,
    wins: Math.round(games * raw_wr),
    eb_wr: Math.max(entry.eb_wr, 0.56),
  };
}

/** A player's pool with planning weights applied. Returns the pool itself when the coach marked nothing. */
export function planPool(pl: PlayerProfile | undefined | null): PoolEntry[] {
  const pool = pl?.pool ?? [];
  if (!pool.some((p) => p.coachReady)) return pool;
  return pool.map(toPlanWeight).sort((a, b) => b.games - a.games || b.eb_wr - a.eb_wr);
}

/** The coach marked this champion Veto for this player. */
export function isVetoedBy(pl: PlayerProfile | undefined | null, champion: string): boolean {
  return Boolean(pl?.vetoed_champions?.includes(champion));
}

/** Champions this lineup will not pick: vetoed by one starter and not a ready pick of another. */
export function vetoBlockedChampions(lineup: Partial<Record<Role, PlayerProfile>>): Set<string> {
  const starters = Object.values(lineup).filter((pl): pl is PlayerProfile => Boolean(pl));
  const blocked = new Set(starters.flatMap((pl) => pl.vetoed_champions ?? []));
  for (const pl of starters) {
    for (const p of pl.pool) if (isPlanReadyEntry(p)) blocked.delete(p.champion);
  }
  return blocked;
}

/**
 * The only way to read `protect_our_picks`: picks of players who start in this lineup, minus the coach's vetoes.
 * Every screen uses this list, so a vetoed champion cannot stay "protected" on one of them.
 */
export function getActiveProtects(
  team: TeamDossier | undefined,
  lineup: Partial<Record<Role, PlayerProfile>> | undefined
): ProtectPickItem[] {
  const starters = Object.values(lineup ?? team?.active_lineup ?? {}).filter((pl): pl is PlayerProfile => Boolean(pl));
  return (team?.protect_our_picks ?? []).filter((p) =>
    starters.some((pl) => pl.player_name === p.player_name && !isVetoedBy(pl, p.champion))
  );
}
