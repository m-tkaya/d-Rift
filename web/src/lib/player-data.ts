import type { PlayerProfile, Role } from "./types";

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
