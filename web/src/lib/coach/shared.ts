/**
 * Shared leaf types, constants, and pure helpers for `web/src/lib/coach/*`.
 * Zero dependencies on sibling `./coach/*` modules — guarantees a strict 0-cycle DAG.
 */
import { PRO_KNOWN_FLEX_ROLES,ROLES } from "../draft-engine";
import type {
Bo5GamePlan,
ChampionModelEntry,
MapSide,
PlayerProfile,
Role,
TeamDossier,
} from "../types";

export const MAX_SCRIM_CSV_ROWS = 200;

export type ScrimThreatLevel = "must_ban" | "watch";

export interface ScrimIntelEntry {
  id: string;
  teamId: string;
  teamName: string;
  playerName: string;
  role: Role;
  champion: string;
  threat: ScrimThreatLevel;
  note: string;
  createdAt: string;
}

export type CoachTierOverride = "S" | "A" | "pocket" | "ban";
export type PoolTierOverrideMap = Record<string, CoachTierOverride>; // key: `${teamId}:${role}:${champion}`

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizePoolOverrides(raw: unknown): PoolTierOverrideMap | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: PoolTierOverrideMap = Object.create(null);
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
    if (v !== "S" && v !== "A" && v !== "pocket" && v !== "ban") continue;
    const parts = k.split(":");
    if (
      parts.length >= 3 &&
      parts[0].length > 0 &&
      !FORBIDDEN_OBJECT_KEYS.has(parts[0]) &&
      ROLES.includes(parts[1] as Role) &&
      parts.slice(2).join(":").length > 0 &&
      !FORBIDDEN_OBJECT_KEYS.has(parts.slice(2).join(":"))
    ) {
      out[k] = v;
    }
  }
  return { ...out };
}

export function emptyPlayerFallback(role: Role): PlayerProfile {
  return {
    player_id: `empty-${role}`,
    player_name: "—",
    role,
    is_starter: false,
    games: 0,
    wins: 0,
    win_rate: 0,
    avg_gd14: null,
    avg_vision_per_min: null,
    avg_kp: null,
    first_seen: "",
    last_seen: "",
    comfort_count_ge3: 0,
    played_distinct: 0,
    pool: [],
  };
}

export function primaryRoleOfChampion(champ: ChampionModelEntry | undefined): Role {
  if (!champ) return "mid";
  let best: Role = "mid";
  let bestProb = -1;
  for (const r of ROLES) {
    const p = champ.active_role_probs[r] ?? 0;
    if (p > bestProb) {
      bestProb = p;
      best = r;
    }
  }
  return best;
}

const CANONICAL_SHORT_TEAM_LABELS: Record<string, string> = {
  "cloud9 kia": "Cloud9",
  "team liquid alienware": "Liquid",
  "team vitality": "Vitality",
  "team heretics": "Heretics",
  "100 thieves": "100T",
  "natus vincere": "NAVI",
  "oksavingsbank brion": "BRION",
  "bnk fearx": "FearX",
  "dn freecs": "FREECS",
  "movistar koi": "KOI",
  "vivo keyd stars": "Keyd",
  "los ratones": "Los Ratones",
  "red kalunga": "RED Kalunga",
  "nongshim red force": "Nongshim",
  "hanwha life esports": "HLE",
  "gen.g esports": "Gen.G",
  "dplus kia": "Dplus KIA",
  "kt rolster": "KT",
  "g2 esports": "G2",
  "sk gaming": "SK",
  "shopify rebellion": "Shopify",
  "pain gaming": "paiN",
  "fluxo w7m": "Fluxo",
  "maryville university": "Maryville",
  "cupid esports": "Cupid",
  "zeu5 esports": "Zeu5",
};

/**
 * Produces a concise, collision-free pro esports team label (e.g., "Cloud9", "LYON", "Liquid",
 * "NAVI", "BRION", "FearX", "KOI", "Keyd", "Los Ratones", or full name if sibling orgs like
 * "Karmine Corp" vs "Karmine Corp Blue" collide).
 */
export function shortTeamLabel(
  team: Pick<TeamDossier, "team_name"> | undefined,
  otherTeam: Pick<TeamDossier, "team_name"> | undefined,
  fallback: string
): string {
  const raw = team?.team_name?.trim();
  if (!raw) return fallback;
  const compact = (name: string): string => {
    const canon = CANONICAL_SHORT_TEAM_LABELS[name.trim().toLowerCase()];
    if (canon) return canon;
    const tokens = name.trim().split(/\s+/);
    if (tokens.length === 1) return tokens[0];
    if (tokens[0].toLowerCase() === "team" && tokens.length >= 2) {
      return tokens[1];
    }
    if (/^\d+$/.test(tokens[0]) && tokens.length >= 2) {
      return `${tokens[0]}${tokens[1][0].toUpperCase()}`;
    }
    return tokens[0];
  };
  const mine = compact(raw);
  const otherRaw = otherTeam?.team_name?.trim();
  if (otherRaw) {
    const theirs = compact(otherRaw);
    if (
      mine.toLowerCase() === theirs.toLowerCase() &&
      raw.toLowerCase() !== otherRaw.toLowerCase()
    ) {
      return raw;
    }
  }
  return mine;
}

export function resolveBo5GameSelection(
  plan: Pick<Bo5GamePlan, "gameNumber" | "ourMapSide" | "ourIsFirstPick">
): {
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
} {
  const defaultBlue = plan.gameNumber % 2 === 1;
  return {
    ourMapSide: plan.ourMapSide ?? (defaultBlue ? "blue" : "red"),
    ourIsFirstPick: plan.ourIsFirstPick ?? defaultBlue,
  };
}

export function isChampionFlex(champ: ChampionModelEntry): boolean {
  if (PRO_KNOWN_FLEX_ROLES[champ.name]) return true;
  let count = 0;
  for (const r of ROLES) {
    if ((champ.active_role_probs[r] ?? 0) >= 0.1) count++;
  }
  return count >= 2 && champ.pro_picks >= 8;
}

/** True if champion is empirically safe to blind in Phase 1 (B1 / R1-R2). */
export function isChampionBlindSafe(champ: ChampionModelEntry): boolean {
  if (champ.blind_safety >= 0.58) return true;
  if ((champ.blind_games ?? 0) >= 5 && (champ.blind_wr ?? 0) >= 0.5) return true;
  return false;
}
