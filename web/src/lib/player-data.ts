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
