import type { TeamsIndexBundle } from "./types";

type EraTeam = { has_2026?: boolean } | null | undefined;

/** True when the matchup uses 2025 match data, so 2026 patch numbers are from another season. */
export function isPre2026Matchup(...teams: EraTeam[]): boolean {
  return teams.some((t) => t?.has_2026 === false);
}

/**
 * The one way to print a champion's patch presence. Our presence numbers come only from the 2026 meta window,
 * so a 2025 matchup must say so instead of passing them off as its own patch.
 */
export function presenceLabel(presence: number, teams: EraTeam[], noun = "presence"): string {
  const pct = Math.round(presence * 100);
  return isPre2026Matchup(...teams) ? `${pct}% 2026 meta presence` : `${pct}% ${noun}`;
}

/** "last 80 pro games, v16.10–16.17", read from the shipped window. */
export function metaWindowLabel(
  index: Pick<TeamsIndexBundle, "active_patch_window" | "patch_window_games">
): string {
  const byPatch = [...index.active_patch_window].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const first = byPatch[0];
  const last = byPatch[byPatch.length - 1];
  const range = first === last ? `v${first}` : `v${first}–${last}`;
  return index.patch_window_games ? `last ${index.patch_window_games} pro games, ${range}` : `pro games, ${range}`;
}
