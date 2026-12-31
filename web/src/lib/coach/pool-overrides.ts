import type { CoachNote } from "../coach-notes";
import {
  AA_BUFF_ENCHANTERS,
  ALLIN_CC_BOTS,
  AOE_WOMBO_PAYOFFS,
  assignBestRoleMap,
  BALL_DELIVERY_PARTNERS,
  CASTER_POKE_BOTS,
  ENGAGE_TANK_SUPS,
  evaluateBotSupDuo,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  FARM_FRAGILE_JUNGLERS,
  HARD_CC_ENGAGE_SUPS,
  HIGH_ECON_CARRIES,
  HYPER_CARRY_BOTS,
  isLegalProRole,
  isTrueCarryThreat,
  isTruePrimaryTank,
  KNOCKUP_ENABLERS,
  MELEE_CHAMPS,
  OBJECTIVE_BURN_DPS,
  OBJECTIVE_ZONE_CONTROLLERS,
  PASSIVE_ENCHANTERS,
  PEEL_WARDEN_SUPS,
  POKE_PUSH_SUPS,
  PRIMARY_INITIATORS,
  type CompSynergyComparison,
  type CompSynergySideSummary,
} from "../comp-synergy";
import type {
  CoachGuardedSuggestion,
  DraftEdgeBreakdown,
  DynamicBo5ReachProbs,
  ResolvedPickRole,
  ScrimPrescriptionReport,
} from "../draft-engine";
import {
  applyCoachBanDisplayGuard,
  build20TurnSchedule,
  buildTeamProtectBanRiskMap,
  compute2026RoFsMinimaxCore,
  computeEloDeconfoundedDraftEdge,
  computeSeriesOutcomeProbs,
  detectJungleSideSplitParadox,
  enrichSuggestionsWithTwoPlyExpectimax,
  evalRoleScopedRosterFit,
  PRO_KNOWN_FLEX_ROLES,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
  simulateBo5PoolErosion,
  type ActionSuggestion,
  type SeriesOutcomeProbs,
} from "../draft-engine";
import { possessive, roleLabel } from "../i18n";
import { compactSearch, damerauLevenshtein, getChampionAliases } from "../search-engine";
import type {
  Bo5GamePlan,
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerDirectoryEntry,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "../types";

import { isChampionBlindSafe, isChampionFlex } from "./scrim-optimizer";
import { MAX_SCRIM_CSV_ROWS } from "./paste-parser";
import { sanitizePoolOverrides } from "./stage-export";

// ============================================================================
// 1. LOCAL SCRIM / POCKET-PICK INTEL OVERRIDE ($0 runtime, localStorage-backed)
// ============================================================================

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

const SCRIM_STORAGE_KEY = "drift_scrim_intel_v1";

export function loadScrimIntel(): ScrimIntelEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SCRIM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is ScrimIntelEntry =>
        Boolean(
          e &&
            typeof e.id === "string" &&
            typeof e.teamId === "string" &&
            typeof e.champion === "string" &&
            typeof e.playerName === "string" &&
            ROLES.includes(e.role) &&
            (e.threat === "must_ban" || e.threat === "watch")
        )
    );
  } catch {
    return [];
  }
}

export function saveScrimIntel(entries: ScrimIntelEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SCRIM_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_SCRIM_CSV_ROWS)));
  } catch {
    // ignore storage quota restrictions
  }
}

export function createScrimIntelEntry(params: {
  teamId: string;
  teamName: string;
  playerName: string;
  role: Role;
  champion: string;
  threat: ScrimThreatLevel;
  note?: string;
}): ScrimIntelEntry {
  return {
    id: `si-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    teamId: params.teamId,
    teamName: params.teamName.trim(),
    playerName: params.playerName.trim(),
    role: params.role,
    champion: params.champion.trim(),
    threat: params.threat,
    note: (params.note ?? "").trim(),
    createdAt: new Date().toISOString().slice(0, 10),
  };
}

export function getTeamScrimIntel(
  entries: ScrimIntelEntry[],
  teamId: string
): ScrimIntelEntry[] {
  if (!entries.length) return [];
  return entries.filter((e) => e.teamId === teamId);
}

export interface ScrimAwareSuggestion extends CoachGuardedSuggestion {
  scrimAlert?: ScrimIntelEntry;
}

/**
 * Calibrated monotone full-pool softmax re-normalizer for display-layer overlays
 * (`applyScrimIntelOverlay` & `applyCoachFocusOverlay`). Preserves unranked champion tail mass
 * so Top-3 never inflates to 100%, and guarantees rank-monotone probabilities (`p[0] >= p[1] >= ...`).
 */
export function recalibrateOverlayProbabilities<
  T extends {
    score: number;
    probability: number;
    ownComfortWarning?: string;
    lockedRoleBanWarning?: boolean;
    scrimAlert?: ScrimIntelEntry;
  }
>(params: {
  ranked: T[];
  origSuggestions: Array<{ score: number; probability: number }>;
  unavailableCount: number;
  totalChampions: number;
  injectedCount: number;
  policyTemp?: number;
}): T[] {
  const {
    ranked,
    origSuggestions,
    unavailableCount,
    totalChampions,
    injectedCount,
    policyTemp = 1.0,
  } = params;
  if (ranked.length === 0) return [];
  const temp = Math.max(0.5, policyTemp);

  const sumOrigProb = origSuggestions.reduce((acc, s) => acc + Math.max(0, s.probability), 0);
  const logZEstimates = origSuggestions
    .filter((s) => s.probability > 1e-5 && s.probability < 0.99 && Number.isFinite(s.score))
    .map((s) => s.score / temp - Math.log(s.probability))
    .sort((a, b) => a - b);
  const logZOrig =
    logZEstimates.length > 0
      ? logZEstimates[Math.floor(logZEstimates.length / 2)]
      : null;

  const cleanNonMustScores = ranked
    .filter(
      (r) =>
        !r.ownComfortWarning &&
        !r.lockedRoleBanWarning &&
        r.scrimAlert?.threat !== "must_ban"
    )
    .map((r) => r.score);
  const maxClean =
    cleanNonMustScores.length > 0 ? Math.max(...cleanNonMustScores) : ranked[0].score;
  const minClean =
    cleanNonMustScores.length > 0
      ? Math.min(...cleanNonMustScores)
      : ranked[ranked.length - 1].score;

  const effScores = ranked.map((item) => {
    if (item.ownComfortWarning || item.lockedRoleBanWarning) {
      return Math.min(item.score, minClean - 0.35);
    }
    if (item.scrimAlert?.threat === "must_ban") {
      return Math.max(item.score, maxClean + 0.35);
    }
    return item.score;
  });

  // Guarantee non-increasing effective scores along the final display ranking
  for (let i = 1; i < effScores.length; i++) {
    if (effScores[i] > effScores[i - 1]) {
      effScores[i] = effScores[i - 1];
    }
  }

  const maxS = effScores[0] / temp;
  const exps = effScores.map((s) => Math.exp(Math.max(-20, s / temp - maxS)));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
  const availCount = Math.max(ranked.length, totalChampions - unavailableCount);

  let tailExp = 0;
  if (availCount > ranked.length) {
    const remainingTailChamps = Math.max(1, availCount - ranked.length);
    if (logZOrig !== null) {
      const pTailOrig = Math.max(0.12, Math.min(0.95, 1 - Math.min(0.95, sumOrigProb)));
      const tailAdjust = Math.max(
        0.5,
        1 - injectedCount / Math.max(10, availCount - origSuggestions.length)
      );
      tailExp = pTailOrig * tailAdjust * Math.exp(Math.max(-20, Math.min(20, logZOrig - maxS)));
      // Keep calibrated tail mass even when overlay boosts lift top scores
      const minTail = sumExp * 0.4;
      if (tailExp < minTail) tailExp = minTail;
    } else {
      tailExp = sumExp * Math.min(3.0, remainingTailChamps / Math.max(8, ranked.length));
    }
  }

  const totalZ = sumExp + tailExp;
  return ranked.map((x, idx) => ({
    ...x,
    probability: Number(Math.min(0.85, Math.max(0.005, exps[idx] / totalZ)).toFixed(5)),
  }));
}

/**
 * Pure display-layer Scrim / Pocket-Pick overlay for Live Draft suggestions.
 * Keeps `recommendSlotActions()` 100% bit-for-bit identical for Python===TS parity!
 * - On OUR BAN turns: surfaces flagged opponent scrim threats (promoting `must_ban` cleanly
 *   unless blocked/unavailable or flagged as our own protected comfort pick).
 * - On OPPONENT PICK turns (and Enemy Next Move previews): highlights flagged opponent scrim picks.
 */
export function applyScrimIntelOverlay(params: {
  suggestions: CoachGuardedSuggestion[];
  targetTeamScrimIntel: ScrimIntelEntry[];
  mode: "our_ban" | "opp_pick";
  unavailable: Set<string>;
  openRoleProbs?: Record<Role, number>;
  model: DraftModelBundle;
  locale: Locale;
  limit?: number;
}): ScrimAwareSuggestion[] {
  const {
    suggestions,
    targetTeamScrimIntel,
    mode,
    unavailable,
    openRoleProbs,
    model,
    locale = "en",
    limit = 6,
  } = params;

  if (targetTeamScrimIntel.length === 0) {
    return suggestions.slice(0, limit);
  }

  const activeIntel = targetTeamScrimIntel.filter((entry) => {
    if (unavailable.has(entry.champion)) return false;
    if (!model.champions[entry.champion]) return false;
    if (openRoleProbs && (openRoleProbs[entry.role] ?? 1) < 0.08) return false;
    return true;
  });

  if (activeIntel.length === 0) {
    return suggestions.slice(0, limit);
  }

  const intelByChamp = new Map<string, ScrimIntelEntry>();
  for (const e of activeIntel) {
    const prev = intelByChamp.get(e.champion);
    if (!prev || (prev.threat === "watch" && e.threat === "must_ban")) {
      intelByChamp.set(e.champion, e);
    }
  }

  const tagFor = (entry: ScrimIntelEntry) =>
    entry.threat === "must_ban" ? "Scrim Intel · Must-Ban" : "Scrim / SoloQ Watch";

  const reasonFor = (entry: ScrimIntelEntry) => {
    const notePart = entry.note ? ` — "${entry.note}"` : "";
    if (mode === "our_ban") {
      return `Coach Scrim Intel: ${entry.playerName} (${entry.role.toUpperCase()}) flagged on ${entry.champion}${notePart}`;
    }
    return `Scrim pocket read: ${entry.playerName} (${entry.role.toUpperCase()}) may pull out ${entry.champion}${notePart}`;
  };

  const merged: ScrimAwareSuggestion[] = suggestions.map((s) => {
    const alert = intelByChamp.get(s.champion);
    if (!alert) return s;
    const boost = alert.threat === "must_ban" ? 1.85 : 0.75;
    return {
      ...s,
      score: Number((s.score + boost).toFixed(5)),
      tags: [tagFor(alert), ...s.tags.filter((tg) => tg !== tagFor(alert))].slice(0, 3),
      reason: `${reasonFor(alert)} · ${s.reason}`,
      scrimAlert: alert,
    };
  });

  const existingSet = new Set(merged.map((m) => m.champion));
  const topBaseScore = suggestions[0]?.score ?? 0;
  const topBaseProb = suggestions[0]?.probability ?? 0.25;
  let injectedCount = 0;

  for (const alert of intelByChamp.values()) {
    if (existingSet.has(alert.champion)) continue;
    const isMust = alert.threat === "must_ban";
    const syntheticScore = topBaseScore + (isMust ? 0.65 : -0.15);
    const syntheticProb = Math.min(0.68, Math.max(0.14, topBaseProb * (isMust ? 1.12 : 0.72)));
    merged.push({
      champion: alert.champion,
      role: alert.role,
      score: Number(syntheticScore.toFixed(5)),
      probability: Number(syntheticProb.toFixed(5)),
      tags: [
        tagFor(alert),
        `${alert.playerName} (${roleLabel(alert.role, locale)})`,
      ],
      reason: reasonFor(alert),
      factors: [
        {
          label: "Scrim Intel",
          value: isMust ? 1.85 : 0.75,
        },
      ],
      safeToBan: mode === "our_ban" ? true : undefined,
      scrimAlert: alert,
    });
    injectedCount++;
  }

  // Keep clean priority order:
  // 1) Non-demoted must_ban scrim threats first,
  // 2) Then non-demoted recommendations sorted by boosted score,
  // 3) Demoted locked-role bans, then own-comfort bans always stay at the bottom.
  merged.sort((a, b) => {
    const aDemoted = a.ownComfortWarning ? 2 : a.lockedRoleBanWarning ? 1 : 0;
    const bDemoted = b.ownComfortWarning ? 2 : b.lockedRoleBanWarning ? 1 : 0;
    if (aDemoted !== bDemoted) return aDemoted - bDemoted;

    const aMust = a.scrimAlert?.threat === "must_ban" ? 1 : 0;
    const bMust = b.scrimAlert?.threat === "must_ban" ? 1 : 0;
    if (aMust !== bMust) return bMust - aMust;

    return b.score - a.score;
  });

  return recalibrateOverlayProbabilities({
    ranked: merged,
    origSuggestions: suggestions,
    unavailableCount: unavailable.size,
    totalChampions: Object.keys(model.champions).length,
    injectedCount,
    policyTemp: model.policy_weights?.policy_temperature ?? 1.0,
  }).slice(0, limit);
}


/**
 * Formats a concise English brief bullet for PrepBrief when Scrim Intel entries exist.
 */
export function summarizeScrimIntelLine(
  entries: ScrimIntelEntry[],
  oppTeamName: string,
  locale: Locale = "en"
): { headline: string; detail: string } | null {
  if (entries.length === 0) return null;
  const sorted = [...entries].sort((a, b) =>
    a.threat === b.threat ? 0 : a.threat === "must_ban" ? -1 : 1
  );
  const top = sorted[0];
  const rest = sorted.slice(1, 3);

  const headline = `Scrim Intel: ${top.threat === "must_ban" ? "Must-ban" : "Watch"} ${possessive(top.playerName)} ${top.champion}${rest.length > 0 ? ` (+${rest.length} more)` : ""}`;

  const parts = sorted.slice(0, 3).map((e) => {
    const badge = e.threat === "must_ban" ? "MUST-BAN" : "WATCH";
    return `${e.playerName} (${roleLabel(e.role, locale)}) — ${e.champion} [${badge}]${e.note ? `: ${e.note}` : ""}`;
  });

  const detail = `Coach-entered scrim/SoloQ reads for ${oppTeamName} automatically boost Live Draft ban calls and sync to the Stage Sheet: ${parts.join(" · ")}.`;

  return { headline, detail };
}


export type CoachTierOverride = "S" | "A" | "pocket" | "ban";
export type PoolTierOverrideMap = Record<string, CoachTierOverride>; // key: `${teamId}:${role}:${champion}`

const POOL_OVERRIDES_STORAGE_KEY = "drift_pool_tiers_v1";

export function poolOverrideKey(teamId: string, role: Role, champion: string): string {
  return `${teamId}:${role}:${champion}`;
}

export function loadPoolTierOverrides(): PoolTierOverrideMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(POOL_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return sanitizePoolOverrides(parsed) ?? {};
  } catch {
    return {};
  }
}

export function savePoolTierOverrides(map: PoolTierOverrideMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(POOL_OVERRIDES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota restrictions
  }
}

export type PoolTacticalBadge = "ban" | "priority" | "blind" | "flex" | "pocket" | "comfort" | "low_wr";

export interface PoolMatrixChampItem {
  champion: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number | null;
  hotStreak: boolean;
  contested: boolean;
  isFlex: boolean;
  isBlindSafe: boolean;
  patchPresencePct: number;
  autoBadge: PoolTacticalBadge;
  coachOverride?: CoachTierOverride;
  scrimAlert?: ScrimIntelEntry;
}

export interface PoolMatrixLaneRow {
  role: Role;
  ourPlayer: PlayerProfile;
  oppPlayer: PlayerProfile;
  ourChamps: PoolMatrixChampItem[];
  oppChamps: PoolMatrixChampItem[];
  contestedChamps: string[];
  ourComfortCount: number;
  oppComfortCount: number;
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

/**
 * Builds the 5-lane Coaching Sheet comparing Our Starter vs Opponent Starter side-by-side
 * with tactical GRID tags (Target Ban, S-Priority, Blind-Safe, Flex, Pocket) + local Coach overrides.
 */
export function buildMatchupPoolMatrix(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Partial<Record<Role, PlayerProfile>>;
  oppLineup: Partial<Record<Role, PlayerProfile>>;
  model: DraftModelBundle;
  overrides?: PoolTierOverrideMap;
  scrimIntel?: ScrimIntelEntry[];
  maxPerSide?: number;
}): PoolMatrixLaneRow[] {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    model,
    overrides = {},
    scrimIntel = [],
    maxPerSide = 8,
  } = params;

  // Strictly role-scoped AND active-starter-scoped so swapped-in subs never inherit benched starters' badges!
  const oppDenialRoleChamps = new Set(
    oppTeam.how_to_win
      .filter(
        (c) =>
          c.type === "priority_denial" &&
          c.champion &&
          oppLineup[c.role]?.player_name === c.player_name
      )
      .map((c) => `${c.role}:${c.champion!}`)
  );
  const ourProtectRoleChamps = new Set(
    ourTeam.protect_our_picks
      .filter((p) => ourLineup[p.role]?.player_name === p.player_name)
      .map((p) => `${p.role}:${p.champion}`)
  );
  const oppScrimByRoleChamp = new Map<string, ScrimIntelEntry>();
  for (const s of scrimIntel) {
    if (s.teamId !== oppTeam.team_id) continue;
    const k = `${s.role}:${s.champion}`;
    const prev = oppScrimByRoleChamp.get(k);
    if (!prev || (prev.threat === "watch" && s.threat === "must_ban")) {
      oppScrimByRoleChamp.set(k, s);
    }
  }

  const classifySide = (
    teamId: string,
    side: "our" | "opp",
    role: Role,
    player: PlayerProfile,
    otherChampGames: Map<string, number>
  ): PoolMatrixChampItem[] => {
    const items: PoolMatrixChampItem[] = [];
    const seen = new Set<string>();
    const pool = player.pool ?? [];

    for (const entry of pool) {
      const meta = model.champions[entry.champion];
      const flex = meta ? isChampionFlex(meta) : false;
      const blind =
        (entry.blind_p1 ?? 0) >= 2 || (meta ? isChampionBlindSafe(meta) : false);
      const presence = meta?.patch_presence ?? entry.patch_meta_presence ?? 0;
      const contested = entry.games >= 2 && (otherChampGames.get(entry.champion) ?? 0) >= 2;
      const roleChampKey = `${role}:${entry.champion}`;
      const scrim = side === "opp" ? oppScrimByRoleChamp.get(roleChampKey) : undefined;

      // Prioritize explicit LOW WR warning BEFORE flex/pocket/blind so 0W-2L (0%) or <45% WR picks never wear FLEX/POCKET!
      let autoBadge: PoolTacticalBadge = entry.games >= 3 ? "comfort" : "pocket";
      if (
        side === "opp" &&
        (scrim?.threat === "must_ban" ||
          oppDenialRoleChamps.has(roleChampKey) ||
          (entry.games >= 4 && entry.raw_wr >= 0.72))
      ) {
        autoBadge = "ban";
      } else if (
        (entry.games >= 3 && entry.raw_wr < 0.45) ||
        (entry.games >= 2 && entry.wins === 0) ||
        entry.raw_wr === 0
      ) {
        autoBadge = "low_wr";
      } else if (
        entry.raw_wr >= 0.5 &&
        ((side === "our" && ourProtectRoleChamps.has(roleChampKey)) ||
          (presence >= 0.3 && entry.games >= 3))
      ) {
        autoBadge = "priority";
      } else if (flex && entry.games >= 2 && entry.raw_wr >= 0.45) {
        autoBadge = "flex";
      } else if (entry.pocket_flex || (presence < 0.14 && entry.games >= 2 && entry.raw_wr >= 0.55)) {
        autoBadge = "pocket";
      } else if (blind && entry.games >= 2 && entry.raw_wr >= 0.45) {
        autoBadge = "blind";
      }

      const ov = overrides[poolOverrideKey(teamId, role, entry.champion)];
      items.push({
        champion: entry.champion,
        games: entry.games,
        wins: entry.wins,
        wrPct: Math.round(entry.raw_wr * 100),
        avgGd14: entry.avg_gd14 !== null ? Math.round(entry.avg_gd14) : null,
        hotStreak: Boolean(entry.hot_streak),
        contested,
        isFlex: flex,
        isBlindSafe: blind,
        patchPresencePct: Math.round(presence * 100),
        autoBadge,
        coachOverride: ov,
        scrimAlert: scrim,
      });
      seen.add(entry.champion);
    }

    // Also include deduplicated opponent scrim pocket picks even if 0 official GRID games yet!
    if (side === "opp") {
      for (const s of oppScrimByRoleChamp.values()) {
        if (s.role !== role || seen.has(s.champion)) continue;
        seen.add(s.champion);
        const meta = model.champions[s.champion];
        items.unshift({
          champion: s.champion,
          games: 0,
          wins: 0,
          wrPct: 0,
          avgGd14: null,
          hotStreak: false,
          contested: false,
          isFlex: meta ? isChampionFlex(meta) : false,
          isBlindSafe: meta ? isChampionBlindSafe(meta) : false,
          patchPresencePct: Math.round((meta?.patch_presence ?? 0) * 100),
          autoBadge: s.threat === "must_ban" ? "ban" : "pocket",
          coachOverride: overrides[poolOverrideKey(teamId, role, s.champion)],
          scrimAlert: s,
        });
      }
    }

    const rankWeight = (it: PoolMatrixChampItem): number => {
      if (it.coachOverride === "ban" || it.coachOverride === "S") return 100;
      if (it.scrimAlert?.threat === "must_ban") return 95;
      if (it.autoBadge === "ban") return 88;
      if (it.autoBadge === "priority") return 80;
      if (it.contested) return 72;
      if (it.coachOverride === "A" || it.coachOverride === "pocket") return 68;
      return 40;
    };

    items.sort(
      (a, b) =>
        rankWeight(b) - rankWeight(a) ||
        b.games - a.games ||
        b.wrPct - a.wrPct
    );

    return items.slice(0, maxPerSide);
  };

  return ROLES.map((role) => {
    const ourPlayer = ourLineup[role] ?? emptyPlayerFallback(role);
    const oppPlayer = oppLineup[role] ?? emptyPlayerFallback(role);
    const ourPool = ourPlayer.pool ?? [];
    const oppPool = oppPlayer.pool ?? [];
    const ourGamesMap = new Map(ourPool.map((p) => [p.champion, p.games]));
    const oppGamesMap = new Map(oppPool.map((p) => [p.champion, p.games]));

    const ourChamps = classifySide(ourTeam.team_id, "our", role, ourPlayer, oppGamesMap);
    const oppChamps = classifySide(oppTeam.team_id, "opp", role, oppPlayer, ourGamesMap);

    const contestedChamps = ourPool
      .filter((p) => p.games >= 2 && (oppGamesMap.get(p.champion) ?? 0) >= 2)
      .sort((a, b) => b.games + (oppGamesMap.get(b.champion) ?? 0) - (a.games + (oppGamesMap.get(a.champion) ?? 0)))
      .map((p) => p.champion);

    return {
      role,
      ourPlayer,
      oppPlayer,
      ourChamps,
      oppChamps,
      contestedChamps,
      ourComfortCount: ourPool.filter((p) => p.games >= 3).length,
      oppComfortCount: oppPool.filter((p) => p.games >= 3).length,
    };
  });
}

export function formatPoolMatrixMarkdown(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  rows: PoolMatrixLaneRow[];
  locale?: Locale;
}): string {
  const { ourTeam, oppTeam, rows, locale = "en" } = params;
  const lines = [
    `# d-Rift 5-Lane Champion Pool & Tier Sheet: ${ourTeam.team_name} vs ${oppTeam.team_name}`,
    "",
  ];
  const fmtChip = (c: PoolMatrixChampItem) => {
    const tag = c.coachOverride
      ? `[${c.coachOverride.toUpperCase()}]`
      : c.autoBadge === "ban"
        ? "[BAN]"
        : c.autoBadge === "priority"
          ? "[S]"
          : "";
    const rec = c.games > 0 ? `${c.wins}/${c.games} (${c.wrPct}%)` : "Scrim";
    return `${tag ? `${tag} ` : ""}${c.champion} ${rec}`.trim();
  };
  for (const r of rows) {
    lines.push(
      `### ${roleLabel(r.role, locale)} — ${r.ourPlayer.player_name} (${r.ourComfortCount} comfort) vs ${r.oppPlayer.player_name} (${r.oppComfortCount} comfort)`
    );
    lines.push(`- **${ourTeam.team_name}:** ${r.ourChamps.slice(0, 6).map(fmtChip).join(" · ") || "—"}`);
    lines.push(`- **${oppTeam.team_name}:** ${r.oppChamps.slice(0, 6).map(fmtChip).join(" · ") || "—"}`);
    if (r.contestedChamps.length > 0) {
      lines.push(`- **Contested:** ${r.contestedChamps.join(", ")}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

// ============================================================================
// 11. ROLE & CLASS-AWARE LIVE HARD FEARLESS VAULT ECONOMY (V7.1 Phase 2)
// ============================================================================


// ============================================================================
// PHASE 2 SSoT HELPERS: PRACTICE POOL OVERLAY, DUMBBELL TARGET PRIORITY,
// PASTE-POOLS PARSER & 44-TEAM LEAGUE FEARLESS VULNERABILITY RADAR
// ============================================================================

export interface PracticePoolAddition {
  role: Role;
  champion: string;
}

const PRACTICE_POOLS_STORAGE_KEY = "drift_practice_pools_v1";

export function loadPracticePoolAdditions(): Record<string, PracticePoolAddition[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PRACTICE_POOLS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, PracticePoolAddition[]> = {};
    for (const [tid, list] of Object.entries(parsed)) {
      if (!Array.isArray(list)) continue;
      const clean = list.filter(
        (item): item is PracticePoolAddition =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof (item as PracticePoolAddition).champion === "string" &&
              ROLES.includes((item as PracticePoolAddition).role)
          )
      );
      if (clean.length > 0) out[tid] = clean.slice(0, 40);
    }
    return out;
  } catch {
    return {};
  }
}

export function savePracticePoolAdditions(map: Record<string, PracticePoolAddition[]>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRACTICE_POOLS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

/**
 * Immutably merges coach-added scrim practice champions into a team's active lineup
 * so 2,000-series Pool Erosion, Bo3/Bo5 Planner & Live Draft immediately reflect newly practiced picks.
 */
export function mergePracticePoolIntoLineup(
  lineup: Record<Role, PlayerProfile>,
  additions: PracticePoolAddition[] | undefined,
  model?: DraftModelBundle
): Record<Role, PlayerProfile> {
  if (!additions || additions.length === 0) return lineup;
  const byRole = new Map<Role, string[]>();
  for (const add of additions) {
    if (model && !model.champions[add.champion]) continue;
    const arr = byRole.get(add.role) ?? [];
    if (!arr.includes(add.champion)) arr.push(add.champion);
    byRole.set(add.role, arr);
  }
  if (byRole.size === 0) return lineup;

  const next = { ...lineup };
  for (const [r, champs] of byRole.entries()) {
    const basePl = lineup[r];
    if (!basePl) continue;
    const nextPool = basePl.pool.map((p) => ({ ...p }));
    for (const ch of champs) {
      const idx = nextPool.findIndex((p) => p.champion === ch);
      if (idx >= 0) {
        const cur = nextPool[idx];
        const nextGames = Math.max(cur.games, 5);
        const nextWins = Math.max(cur.wins, Math.ceil(nextGames * 0.56));
        nextPool[idx] = {
          ...cur,
          games: nextGames,
          wins: nextWins,
          raw_wr: Number((nextWins / nextGames).toFixed(3)),
          eb_wr: Math.max(cur.eb_wr, 0.54),
        };
      } else {
        nextPool.push({
          champion: ch,
          games: 5,
          wins: 3,
          raw_wr: 0.6,
          eb_wr: 0.54,
          wilson_90: [0.27, 0.85],
          avg_gd14: 0,
          tier: "comfort",
        });
      }
    }
    nextPool.sort((a, b) => b.games - a.games || b.eb_wr - a.eb_wr);
    next[r] = {
      ...basePl,
      pool: nextPool,
      comfort_count_ge3: nextPool.filter((p) => p.games >= 3).length,
      played_distinct: nextPool.length,
    };
  }
  return next;
}

// ============================================================================
// WORKSTREAM 2: UNIFIED 4-STATE PLAYER POOL OVERRIDES (Data | Core | Scrim | Veto),
// PERSISTED ROSTER SWAPS (SUB / 220+ PRO TRANSFER / CUSTOM), LANE H2H & STRESS DELTA
// ============================================================================

export const COMFORT_MIN_STAGE_GAMES = 3;

/**
 * Single Source of Truth for stage-comfort pool membership across Prep, Plan, Practice,
 * Vulnerability Radar, Draft roster cards, Draft grid filters, and PlayerPoolDrawer.
 */
export function isComfortPoolEntry(entry: { games: number }): boolean {
  return entry.games >= COMFORT_MIN_STAGE_GAMES;
}

export function countPlayerComfortPicks(pl: PlayerProfile | undefined): number {
  if (!pl?.pool) return 0;
  return pl.pool.filter(isComfortPoolEntry).length;
}

export type PlayerChampOverrideState = "data" | "core" | "scrim" | "veto";
export type ActivePlayerChampOverride = Exclude<PlayerChampOverrideState, "data">;
/** Key format: `${teamId}:${playerId}:${champion}` */
export type PlayerChampOverrideMap = Record<string, ActivePlayerChampOverride>;

export type RosterSwapKind = "sub" | "transfer" | "custom";

export interface PersistedRosterSwap {
  kind: RosterSwapKind;
  sourceTeamId?: string;
  sourceTeamName?: string;
  player: PlayerProfile;
}

/** Key format: `${teamId}:${role}` */
export type PersistedRosterSwapMap = Record<string, PersistedRosterSwap>;

const PLAYER_OVERRIDES_V2_KEY = "drift_player_overrides_v2";
const ROSTER_SWAPS_STORAGE_KEY = "drift_roster_swaps_v1";

export function playerChampOverrideKey(
  teamId: string,
  playerId: string,
  champion: string
): string {
  return `${teamId}:${playerId}:${champion}`;
}

export function rosterSwapKey(teamId: string, role: Role): string {
  return `${teamId}:${role}`;
}

export function loadPlayerChampOverrides(): PlayerChampOverrideMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PLAYER_OVERRIDES_V2_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PlayerChampOverrideMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === "core" || v === "scrim" || v === "veto") {
        if (k.split(":").length >= 3) {
          out[k] = v;
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePlayerChampOverrides(map: PlayerChampOverrideMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PLAYER_OVERRIDES_V2_KEY, JSON.stringify(map));
  } catch {
    // ignore storage restrictions
  }
}

export function loadPersistedRosterSwaps(): PersistedRosterSwapMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(ROSTER_SWAPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PersistedRosterSwapMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== "object") continue;
      const item = v as Partial<PersistedRosterSwap>;
      if (
        (item.kind === "sub" || item.kind === "transfer" || item.kind === "custom") &&
        item.player &&
        typeof item.player.player_id === "string" &&
        typeof item.player.player_name === "string" &&
        ROLES.includes(item.player.role) &&
        Array.isArray(item.player.pool)
      ) {
        out[k] = item as PersistedRosterSwap;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePersistedRosterSwaps(map: PersistedRosterSwapMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ROSTER_SWAPS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage restrictions
  }
}

export function createCustomAcademyPlayer(rawName: string, role: Role): PlayerProfile {
  const cleanName = rawName.trim().slice(0, 36) || `Academy ${role.toUpperCase()}`;
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || role;
  return {
    player_id: `custom-${role}-${slug}`,
    player_name: cleanName,
    role,
    is_starter: false,
    games: 0,
    wins: 0,
    win_rate: 0.5,
    avg_gd14: null,
    avg_vision_per_min: null,
    avg_kp: null,
    avg_forward_pct: null,
    p1_blind_rate: null,
    p2_counter_rate: null,
    first_seen: "",
    last_seen: "",
    comfort_count_ge3: 0,
    played_distinct: 0,
    pool: [],
  };
}

/**
 * Extracts `${role}:${champion}` veto keys for a team's active lineup from the unified
 * PlayerChampOverrideMap so Practice prescriptions (`excludedChampions`) and Pool Erosion
 * stay 100% synced across Bo1/Bo3/Bo5 and tab switches.
 */
export function extractVetoedRoleChampionKeys(
  teamId: string,
  lineup: Record<Role, PlayerProfile>,
  overrides: PlayerChampOverrideMap
): string[] {
  const out: string[] = [];
  for (const r of ROLES) {
    const pl = lineup[r];
    if (!pl) continue;
    const prefix = `${teamId}:${pl.player_id}:`;
    for (const [k, state] of Object.entries(overrides)) {
      if (state === "veto" && k.startsWith(prefix)) {
        const champ = k.slice(prefix.length);
        if (champ) out.push(`${r}:${champ}`);
      }
    }
  }
  return out;
}

/**
 * Counts how many active player overrides (`core`, `scrim`, `veto`) exist for a given team + player.
 */
export function countPlayerOverrides(
  teamId: string,
  playerId: string,
  overrides: PlayerChampOverrideMap
): number {
  const prefix = `${teamId}:${playerId}:`;
  let n = 0;
  for (const k of Object.keys(overrides)) {
    if (k.startsWith(prefix)) n++;
  }
  return n;
}

/**
 * Immutably applies both unified 4-state Player Pool Overrides (`core` | `scrim` | `veto`)
 * and legacy `practiceAdditions` to a team's active lineup so Prep, Plan, Practice, and Live Draft
 * read one consistent effective pool.
 */
export function applyPlayerOverridesToLineup(params: {
  teamId: string;
  lineup: Record<Role, PlayerProfile>;
  overrides: PlayerChampOverrideMap;
  practiceAdditions?: PracticePoolAddition[];
  model?: DraftModelBundle;
}): Record<Role, PlayerProfile> {
  const { teamId, lineup, overrides, practiceAdditions, model } = params;
  const withPractice = mergePracticePoolIntoLineup(lineup, practiceAdditions, model);
  const teamPrefix = `${teamId}:`;
  const hasAnyForTeam = Object.keys(overrides).some((k) => k.startsWith(teamPrefix));
  if (!hasAnyForTeam) return withPractice;

  const next: Record<Role, PlayerProfile> = { ...withPractice };
  for (const r of ROLES) {
    const pl = withPractice[r];
    if (!pl) continue;
    const prefix = `${teamId}:${pl.player_id}:`;
    const playerEntries: Array<[string, ActivePlayerChampOverride]> = [];
    for (const [k, v] of Object.entries(overrides)) {
      if (k.startsWith(prefix)) {
        playerEntries.push([k.slice(prefix.length), v]);
      }
    }
    if (playerEntries.length === 0) continue;

    const vetoedSet = new Set(
      playerEntries.filter(([, v]) => v === "veto").map(([ch]) => ch)
    );
    const boostedEntries = playerEntries.filter(([, v]) => v === "core" || v === "scrim");

    let nextPool = pl.pool
      .filter((p) => !vetoedSet.has(p.champion))
      .map((p) => ({ ...p }));

    for (const [ch, state] of boostedEntries) {
      if (model && !model.champions[ch]) continue;
      const idx = nextPool.findIndex((p) => p.champion === ch);
      if (idx >= 0) {
        const cur = nextPool[idx];
        const minGames = state === "core" ? 6 : 5;
        const nextGames = Math.max(cur.games, minGames);
        const targetWr = state === "core" ? 0.6 : 0.56;
        const nextWins = Math.max(cur.wins, Math.ceil(nextGames * targetWr));
        nextPool[idx] = {
          ...cur,
          games: nextGames,
          wins: nextWins,
          raw_wr: Number((nextWins / nextGames).toFixed(3)),
          eb_wr: Math.max(cur.eb_wr, state === "core" ? 0.56 : 0.54),
          tier: "comfort",
        };
      } else {
        const games = state === "core" ? 6 : 5;
        const wins = state === "core" ? 4 : 3;
        nextPool.push({
          champion: ch,
          games,
          wins,
          raw_wr: Number((wins / games).toFixed(3)),
          eb_wr: state === "core" ? 0.56 : 0.54,
          wilson_90: [0.3, 0.86],
          avg_gd14: 0,
          tier: "comfort",
        });
      }
    }

    nextPool = nextPool.sort((a, b) => b.games - a.games || b.eb_wr - a.eb_wr);
    next[r] = {
      ...pl,
      pool: nextPool,
      comfort_count_ge3: nextPool.filter(isComfortPoolEntry).length,
      played_distinct: nextPool.length,
    };
  }
  return next;
}

export interface LaneH2HOverlapChamp {
  champion: string;
  ourGames: number;
  ourWins: number;
  ourWrPct: number;
  oppGames: number;
  oppWins: number;
  oppWrPct: number;
  patchPresencePct: number;
  isBurned: boolean;
  isBanned: boolean;
  stealAdvantage: "us" | "opp" | "even";
}

export interface LaneH2HMatchupEdge {
  ourChamp: string;
  oppChamp: string;
  games: number;
  eloEdgePp: number;
  avgGd14: number | null;
  ourHasChamp: boolean;
  oppHasChamp: boolean;
  isBurned: boolean;
  isBanned: boolean;
}

export interface LaneH2HRunwayPoint {
  gameNumber: number;
  ourRemaining: number;
  oppRemaining: number;
}

export interface LaneH2HReport {
  role: Role;
  sharedOverlap: LaneH2HOverlapChamp[];
  matchupEdges: LaneH2HMatchupEdge[];
  runway: LaneH2HRunwayPoint[];
  ourProvenTotal: number;
  oppProvenTotal: number;
}

/**
 * Computes Lane Head-to-Head Overlap ("Steal / Deny Battleground"), Pro Lane Matchup Edges
 * (`model.lane_counters`), and G1->G5 Side-by-Side Fearless Runway for PlayerPoolDrawer.
 */
export function computeLaneH2HReport(params: {
  role: Role;
  player: PlayerProfile;
  oppPlayer: PlayerProfile;
  model: DraftModelBundle;
  burnedSet?: Set<string>;
  bannedSet?: Set<string>;
  format?: SeriesFormat;
}): LaneH2HReport {
  const {
    role,
    player,
    oppPlayer,
    model,
    burnedSet = new Set<string>(),
    bannedSet = new Set<string>(),
    format = "bo5",
  } = params;

  const ourMap = new Map(player.pool.map((p) => [p.champion, p]));
  const oppMap = new Map(oppPlayer.pool.map((p) => [p.champion, p]));

  // 1. Shared Overlap ("Steal / Deny Battleground")
  const sharedOverlap: LaneH2HOverlapChamp[] = [];
  for (const [champ, ourP] of ourMap.entries()) {
    const oppP = oppMap.get(champ);
    if (!oppP || ourP.games < 1 || oppP.games < 1) continue;
    const ourWrPct = Math.round(ourP.raw_wr * 100);
    const oppWrPct = Math.round(oppP.raw_wr * 100);
    const patchPresencePct = Math.round((model.champions[champ]?.patch_presence ?? 0) * 100);
    const stealAdvantage: "us" | "opp" | "even" =
      ourWrPct >= oppWrPct + 8 ? "us" : oppWrPct >= ourWrPct + 8 ? "opp" : "even";
    sharedOverlap.push({
      champion: champ,
      ourGames: ourP.games,
      ourWins: ourP.wins,
      ourWrPct,
      oppGames: oppP.games,
      oppWins: oppP.wins,
      oppWrPct,
      patchPresencePct,
      isBurned: burnedSet.has(champ),
      isBanned: bannedSet.has(champ),
      stealAdvantage,
    });
  }
  sharedOverlap.sort(
    (a, b) =>
      Number(a.isBurned || a.isBanned) - Number(b.isBurned || b.isBanned) ||
      b.ourGames + b.oppGames - (a.ourGames + a.oppGames) ||
      b.patchPresencePct - a.patchPresencePct
  );

  // 2. Pro Lane Matchup Edges from model.lane_counters (deduplicated per unordered champion pair!)
  const edgeMap = new Map<string, LaneH2HMatchupEdge>();
  for (const lc of model.lane_counters ?? []) {
    if (lc.role !== role || lc.games < 3) continue;
    const directOur = ourMap.has(lc.champ);
    const directOpp = oppMap.has(lc.vs);
    const revOur = ourMap.has(lc.vs);
    const revOpp = oppMap.has(lc.champ);
    const pairKey = [lc.champ, lc.vs].sort().join("|");
    if (directOur && directOpp) {
      const cand: LaneH2HMatchupEdge = {
        ourChamp: lc.champ,
        oppChamp: lc.vs,
        games: lc.games,
        eloEdgePp: Number((lc.elo_edge * 100).toFixed(1)),
        avgGd14: lc.avg_gd14 !== null ? Math.round(lc.avg_gd14) : null,
        ourHasChamp: true,
        oppHasChamp: true,
        isBurned: burnedSet.has(lc.champ) || burnedSet.has(lc.vs),
        isBanned: bannedSet.has(lc.champ) || bannedSet.has(lc.vs),
      };
      const prev = edgeMap.get(pairKey);
      if (!prev || cand.eloEdgePp > prev.eloEdgePp) {
        edgeMap.set(pairKey, cand);
      }
    }
    if (revOur && revOpp) {
      const cand: LaneH2HMatchupEdge = {
        ourChamp: lc.vs,
        oppChamp: lc.champ,
        games: lc.games,
        eloEdgePp: Number((-lc.elo_edge * 100).toFixed(1)),
        avgGd14: lc.avg_gd14 !== null ? Math.round(-lc.avg_gd14) : null,
        ourHasChamp: true,
        oppHasChamp: true,
        isBurned: burnedSet.has(lc.vs) || burnedSet.has(lc.champ),
        isBanned: bannedSet.has(lc.vs) || bannedSet.has(lc.champ),
      };
      const prev = edgeMap.get(pairKey);
      if (!prev || cand.eloEdgePp > prev.eloEdgePp) {
        edgeMap.set(pairKey, cand);
      }
    }
  }
  const matchupEdges = Array.from(edgeMap.values())
    .sort(
      (a, b) =>
        Number(a.isBurned || a.isBanned) - Number(b.isBurned || b.isBanned) ||
        Math.abs(b.eloEdgePp) - Math.abs(a.eloEdgePp) ||
        b.games - a.games
    )
    .slice(0, 10);

  // 3. G1 -> G5 (or G1 -> G3) Side-by-Side Comfort Runway
  const numGames = format === "bo3" ? 3 : 5;
  const ourProvenOpen = player.pool.filter(
    (p) => p.games >= 3 && p.raw_wr >= 0.45 && !burnedSet.has(p.champion)
  ).length;
  const oppProvenOpen = oppPlayer.pool.filter(
    (p) => p.games >= 3 && p.raw_wr >= 0.45 && !burnedSet.has(p.champion)
  ).length;
  const sharedOpen = sharedOverlap.filter((s) => !s.isBurned).length;
  // Each game burns 1 own champion + share of overlap contention (~0.35 per game when shared pool >= 2)
  const drainPerGame = sharedOpen >= 2 ? 1.35 : 1.0;
  const runway: LaneH2HRunwayPoint[] = [];
  for (let g = 1; g <= numGames; g++) {
    const burnedByGame = Math.round((g - 1) * drainPerGame);
    runway.push({
      gameNumber: g,
      ourRemaining: Math.max(0, ourProvenOpen - burnedByGame),
      oppRemaining: Math.max(0, oppProvenOpen - burnedByGame),
    });
  }

  return {
    role,
    sharedOverlap: sharedOverlap.slice(0, 10),
    matchupEdges,
    runway,
    ourProvenTotal: ourProvenOpen,
    oppProvenTotal: oppProvenOpen,
  };
}

export interface PlayerPoolStressDelta {
  targetGameLabel: "G3" | "G5";
  baselineRiskPct: number;
  currentRiskPct: number;
  deltaPts: number;
  hasChanges: boolean;
}

/**
 * Deterministic 2,000-sim Pool Stress delta preview for the PlayerPoolDrawer sticky footer.
 * Uses identical CRN seed for baseline vs edited lineup so every Core / Scrim / Veto edit
 * shows an instant, monotonic off-comfort risk shift before closing the drawer.
 */
export function computePlayerPoolStressDelta(params: {
  side: "our" | "opp";
  role: Role;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  baselineOurLineup: Record<Role, PlayerProfile>;
  currentOurLineup: Record<Role, PlayerProfile>;
  baselineOppLineup: Record<Role, PlayerProfile>;
  currentOppLineup: Record<Role, PlayerProfile>;
  format: SeriesFormat;
  model: DraftModelBundle;
  simulations?: number;
}): PlayerPoolStressDelta {
  const {
    side,
    role,
    ourTeam,
    oppTeam,
    baselineOurLineup,
    currentOurLineup,
    baselineOppLineup,
    currentOppLineup,
    format,
    model,
    simulations = 2000,
  } = params;

  const isBo3 = format === "bo3";
  const targetGameLabel: "G3" | "G5" = isBo3 ? "G3" : "G5";
  const targetIdx = isBo3 ? 2 : 4;
  const seed = 20260501;

  const focusTeam = side === "our" ? ourTeam : oppTeam;
  const otherTeam = side === "our" ? oppTeam : ourTeam;
  const baseFocusLineup = side === "our" ? baselineOurLineup : baselineOppLineup;
  const currFocusLineup = side === "our" ? currentOurLineup : currentOppLineup;
  const baseOtherLineup = side === "our" ? baselineOppLineup : baselineOurLineup;
  const currOtherLineup = side === "our" ? currentOppLineup : currentOurLineup;

  const baseSig = `${baseFocusLineup[role]?.player_id}:${(baseFocusLineup[role]?.pool ?? []).map((p) => `${p.champion}:${p.games}`).join(",")}`;
  const currSig = `${currFocusLineup[role]?.player_id}:${(currFocusLineup[role]?.pool ?? []).map((p) => `${p.champion}:${p.games}`).join(",")}`;
  const hasChanges = baseSig !== currSig;

  const baseSim = simulateBo5PoolErosion({
    ourTeam: focusTeam,
    oppTeam: otherTeam,
    ourLineupOverride: baseFocusLineup,
    oppLineupOverride: baseOtherLineup,
    model,
    simulations,
    seed,
    format,
  });

  const baselineRiskPct = Math.round(
    baseSim.games[targetIdx]?.byRole[role]?.thinPickRiskPct ?? 0
  );

  if (!hasChanges) {
    return {
      targetGameLabel,
      baselineRiskPct,
      currentRiskPct: baselineRiskPct,
      deltaPts: 0,
      hasChanges: false,
    };
  }

  const currSim = simulateBo5PoolErosion({
    ourTeam: focusTeam,
    oppTeam: otherTeam,
    ourLineupOverride: currFocusLineup,
    oppLineupOverride: currOtherLineup,
    model,
    simulations,
    seed,
    format,
  });

  const currentRiskPct = Math.round(
    currSim.games[targetIdx]?.byRole[role]?.thinPickRiskPct ?? 0
  );

  return {
    targetGameLabel,
    baselineRiskPct,
    currentRiskPct,
    deltaPts: currentRiskPct - baselineRiskPct,
    hasChanges: true,
  };
}

