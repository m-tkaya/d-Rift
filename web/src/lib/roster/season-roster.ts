import { createCustomAcademyPlayer } from "@/lib/coach/pool-overrides";
import type { PlayerProfile, Role, TeamDossier, TeamsIndexBundle } from "@/lib/types";
import raw from "./rosters-2027.json";

/** "2027" = reported 2027 line-ups on top of the GRID history; "data" = the line-ups the match data ends with. */
export type RosterSeason = "2027" | "data";

export interface SeasonRosterPlayer {
  name: string;
  player_id?: string;
  /** Team whose GRID dossier holds this player's most recent games. */
  data_team_id?: string;
  basis?: "no_data" | "role_change";
}

export interface SeasonRosterTeam {
  /** null when the organisation has no games in the GRID package. */
  team_id: string | null;
  team_name: string;
  status: "reported" | "provisional";
  sources: string[];
  lineup: Record<Role, SeasonRosterPlayer>;
}

export interface SeasonRosterFile {
  season: string;
  checked: string;
  match_data_through: string;
  about: string;
  teams: SeasonRosterTeam[];
}

export type SeasonLineups = Record<string, Partial<Record<Role, PlayerProfile>>>;

export const ROSTERS_2027 = raw as SeasonRosterFile;

const ROLES: Role[] = ["top", "jungle", "mid", "bot", "support"];
const ROSTER_SEASON_STORAGE_KEY = "drift_roster_season_v1";

export function getSeasonTeam(teamId: string): SeasonRosterTeam | undefined {
  return ROSTERS_2027.teams.find((tm) => tm.team_id === teamId);
}

function findProfile(dossier: TeamDossier | null, playerId: string, role: Role): PlayerProfile | null {
  if (!dossier) return null;
  return (
    [
      ...Object.values(dossier.active_lineup),
      ...(dossier.substitutes ?? []),
      ...(dossier.former_players ?? []),
    ].find((p) => p.player_id === playerId && p.role === role) ?? null
  );
}

/**
 * Resolves every 2027 starter who differs from the GRID line-up to a real profile.
 * Players without games in that role get an empty pool: no statistic is invented for them.
 */
export function buildSeasonLineups(loadTeam: (teamId: string) => TeamDossier | null): SeasonLineups {
  const out: SeasonLineups = {};
  for (const team of ROSTERS_2027.teams) {
    if (!team.team_id) continue;
    const own = loadTeam(team.team_id);
    if (!own) continue;
    const lineup: Partial<Record<Role, PlayerProfile>> = {};
    for (const role of ROLES) {
      const entry = team.lineup[role];
      if (entry.player_id && entry.player_id === own.active_lineup[role]?.player_id) continue;
      if (entry.basis || !entry.player_id || !entry.data_team_id) {
        lineup[role] = createCustomAcademyPlayer(entry.name, role);
        continue;
      }
      const source = loadTeam(entry.data_team_id);
      const profile = findProfile(source, entry.player_id, role);
      if (!profile) {
        throw new Error(`2027 roster: ${entry.name} (${role}) not found in team ${entry.data_team_id}`);
      }
      lineup[role] = {
        ...profile,
        is_starter: true,
        evidence_patches: source?.evidence_window.recent_patches,
      };
    }
    out[team.team_id] = lineup;
  }
  return out;
}

export function resolveSeasonLineup(
  team: TeamDossier,
  season: RosterSeason,
  lineups: SeasonLineups
): Record<Role, PlayerProfile> {
  return season === "2027"
    ? { ...team.active_lineup, ...lineups[team.team_id] }
    : { ...team.active_lineup };
}

/** Which line-up a team is shown with: "2027", "2026" or "2025". */
export function rosterEraLabel(team: TeamDossier, season: RosterSeason): string {
  if (season === "2027" && getSeasonTeam(team.team_id)) return "2027";
  return team.has_2026 ? "2026" : "2025";
}

/**
 * Coach-facing caveats for one team: starters without usable data, starters whose data is from 2025,
 * and starters who have since joined another team (so nobody silently starts for two teams).
 */
export function rosterNotes(
  team: TeamDossier,
  season: RosterSeason,
  lineup: Record<Role, PlayerProfile>,
  directory: TeamsIndexBundle["players_directory"]
): string[] {
  const seasonTeam = season === "2027" ? getSeasonTeam(team.team_id) : undefined;
  const notes: string[] = [];
  for (const role of ROLES) {
    const player = lineup[role];
    if (!player) continue;
    const entry = seasonTeam?.lineup[role];
    if (entry && entry.name === player.player_name) {
      if (entry.basis === "no_data") notes.push(`${entry.name}: no GRID games`);
      else if (entry.basis === "role_change") notes.push(`${entry.name}: new role, no ${role} games`);
      else if (player.last_seen < "2026") notes.push(`${entry.name}: 2025 games only`);
      continue;
    }
    if (seasonTeam) continue;
    const next =
      season === "2027"
        ? ROSTERS_2027.teams.find((tm) =>
            ROLES.some((r) => tm.lineup[r].player_id === player.player_id)
          )
        : undefined;
    const newer = team.has_2026
      ? undefined
      : directory.find(
          (p) =>
            p.player_id === player.player_id && p.team_id !== team.team_id && p.era_label === "2026"
        );
    const nextName = next?.team_name ?? newer?.team_name;
    if (nextName && nextName !== team.team_name) notes.push(`${player.player_name}: now ${nextName}`);
  }
  return notes;
}

/** Team picker and search show the same starters as the rest of the app. */
export function withSeasonStarters(index: TeamsIndexBundle, season: RosterSeason): TeamsIndexBundle {
  if (season !== "2027") return index;
  return {
    ...index,
    teams: index.teams.map((tm) => {
      const seasonTeam = getSeasonTeam(tm.team_id);
      if (!seasonTeam) return tm;
      const starters: Partial<Record<Role, string>> = {};
      for (const role of ROLES) starters[role] = seasonTeam.lineup[role].name;
      return { ...tm, starters };
    }),
  };
}

export function loadRosterSeason(): RosterSeason {
  if (typeof window === "undefined") return "2027";
  try {
    return window.localStorage.getItem(ROSTER_SEASON_STORAGE_KEY) === "data" ? "data" : "2027";
  } catch {
    return "2027";
  }
}

export function saveRosterSeason(season: RosterSeason): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ROSTER_SEASON_STORAGE_KEY, season);
  } catch {
    // ignore storage restrictions
  }
}
