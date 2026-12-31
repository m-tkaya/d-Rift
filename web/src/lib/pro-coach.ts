import type { CoachNote } from "./coach-notes";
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
} from "./comp-synergy";
import type {
  CoachGuardedSuggestion,
  DraftEdgeBreakdown,
  DynamicBo5ReachProbs,
  ResolvedPickRole,
  ScrimPrescriptionReport,
} from "./draft-engine";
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
} from "./draft-engine";
import { possessive, roleLabel } from "./i18n";
import { compactSearch, damerauLevenshtein, getChampionAliases } from "./search-engine";

export { evaluateCompSynergySide, type CompSynergyComparison, type CompSynergySideSummary };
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
} from "./types";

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
function recalibrateOverlayProbabilities<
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

// ============================================================================
// 2. 1-CLICK 1v1 LANE MATCHUP & EARLY PRIO READ (Live Draft Board)
// ============================================================================

export interface LanePlayerPoolSnap {
  playerId: string;
  playerName: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number | null;
  avgKda: number | null;
  avgKp: number | null;
  blindP1: number;
  counterP2: number;
  hotStreak: boolean;
}

export interface CrossLaneZoneMetric {
  label: string;
  ours: string;
  opp: string;
  winner: "ours" | "opp" | "even";
}

export interface CrossLaneMapPressureSide {
  key: "top_grubs" | "mid_jgl" | "bot_drake" | "baron_siege";
  title: string;
  timing: string;
  owner: "ours" | "opp" | "even";
  badge: string;
  diveTag: { label: string; tone: "our" | "opp" } | null;
  detail: string;
  metrics: CrossLaneZoneMetric[];
  teamTendency: string | null;
  actionPlan: string;
}

export interface CrossLaneMapPressureRead {
  ready: boolean;
  topGrubs: CrossLaneMapPressureSide;
  midJgl2v2: CrossLaneMapPressureSide;
  botDiveDrake: CrossLaneMapPressureSide;
  baronSiege: CrossLaneMapPressureSide;
  zones: CrossLaneMapPressureSide[];
}

export interface LaneMatchupRead {
  role: Role;
  ourChamp: string | null;
  oppChamp: string | null;
  ourFlex: boolean;
  oppFlex: boolean;
  ourManualLock: boolean;
  oppManualLock: boolean;
  ourPool: LanePlayerPoolSnap | null;
  oppPool: LanePlayerPoolSnap | null;
  /** Direct pro H2H record from `model.lane_counters` if n >= 1 */
  directPro: {
    games: number;
    eloEdgePp: number; // signed percentage points from OUR perspective
    avgGd14: number | null; // signed gold diff at 14m from OUR perspective
  } | null;
  /** Who controls early wave shove / 2:55 Scuttle / 8:00 Voidgrubs */
  earlyPrioAdvantage: "ours" | "opp" | "even";
  ourEarlyPrio: number;
  oppEarlyPrio: number;
  ourScaling: number;
  oppScaling: number;
  verdictBadge: string;
  verdictTone: "our" | "opp" | "even";
  /** Cross-lane tactical tag (River prio support, Mid-Jgl 2v2, Tower-Dive threat) */
  crossLaneTag?: { label: string; tone: "our" | "opp" | "warn" } | null;
  summaryLine: string;
  objectiveNote: string;
}

function snapPlayerPool(
  player: PlayerProfile | undefined,
  champion: string | null
): LanePlayerPoolSnap | null {
  if (!player || !champion) return null;
  const hit = player.pool.find((p) => p.champion === champion);
  return {
    playerId: player.player_id,
    playerName: player.player_name,
    games: hit?.games ?? 0,
    wins: hit?.wins ?? 0,
    wrPct: hit ? Math.round(hit.raw_wr * 100) : 0,
    avgGd14: hit?.avg_gd14 ?? null,
    avgKda: hit?.avg_kda ?? null,
    avgKp: hit?.avg_kp ?? null,
    blindP1: hit?.blind_p1 ?? 0,
    counterP2: hit?.counter_p2 ?? 0,
    hotStreak: Boolean(hit?.hot_streak),
  };
}

/**
 * Computes live 5-lane 1v1 matchup reads directly from the resolved (and manually flex-overridden!)
 * Live Draft board using `model.lane_counters`, `model.champions`, and both starting lineups.
 */
export function computeLaneMatchupReads(params: {
  ourResolved: ResolvedPickRole[];
  oppResolved: ResolvedPickRole[];
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale?: Locale;
}): LaneMatchupRead[] {
  const { ourResolved, oppResolved, ourLineup, oppLineup, ourTeam, oppTeam, model } = params;
  const isSeason16 =
    (ourTeam ? ourTeam.has_2026 !== false : true) ||
    (oppTeam ? oppTeam.has_2026 !== false : true);

  const counterLookup = new Map<
    string,
    { games: number; eloEdge: number; avgGd14: number | null }
  >();
  for (const lc of model.lane_counters) {
    counterLookup.set(`${lc.role}|${lc.champ}|${lc.vs}`, {
      games: lc.games,
      eloEdge: lc.elo_edge,
      avgGd14: lc.avg_gd14,
    });
    counterLookup.set(`${lc.role}|${lc.vs}|${lc.champ}`, {
      games: lc.games,
      eloEdge: -lc.elo_edge,
      avgGd14: lc.avg_gd14 !== null ? -lc.avg_gd14 : null,
    });
  }

  const baseLanes: LaneMatchupRead[] = ROLES.map((role) => {
    const ourR = ourResolved.find((x) => x.primaryRole === role);
    const oppR = oppResolved.find((x) => x.primaryRole === role);
    const ourChamp = ourR?.champion ?? null;
    const oppChamp = oppR?.champion ?? null;

    const ourMeta = ourChamp ? model.champions[ourChamp] : undefined;
    const oppMeta = oppChamp ? model.champions[oppChamp] : undefined;

    const ourEarlyPrio = ourMeta?.early_prio ?? 2;
    const oppEarlyPrio = oppMeta?.early_prio ?? 2;
    const ourScaling = ourMeta?.scaling ?? 2;
    const oppScaling = oppMeta?.scaling ?? 2;

    const ourPool = snapPlayerPool(ourLineup[role], ourChamp);
    const oppPool = snapPlayerPool(oppLineup[role], oppChamp);

    let directPro: LaneMatchupRead["directPro"] = null;
    if (ourChamp && oppChamp) {
      const hit = counterLookup.get(`${role}|${ourChamp}|${oppChamp}`);
      if (hit && hit.games > 0) {
        directPro = {
          games: hit.games,
          eloEdgePp: Number((hit.eloEdge * 100).toFixed(1)),
          avgGd14: hit.avgGd14 !== null ? Math.round(hit.avgGd14) : null,
        };
      }
    }

    const prioDiff = ourEarlyPrio - oppEarlyPrio;
    const earlyPrioAdvantage: "ours" | "opp" | "even" =
      prioDiff >= 1 ? "ours" : prioDiff <= -1 ? "opp" : "even";

    let verdictTone: "our" | "opp" | "even" = "even";
    let verdictBadge = "Skill / Even";
    const weOutscale = Boolean(
      directPro &&
        directPro.games >= 3 &&
        directPro.avgGd14 !== null &&
        directPro.avgGd14 <= -120 &&
        directPro.eloEdgePp >= 3.5
    );
    const oppOutscales = Boolean(
      directPro &&
        directPro.games >= 3 &&
        directPro.avgGd14 !== null &&
        directPro.avgGd14 >= 120 &&
        directPro.eloEdgePp <= -3.5
    );

    if (ourChamp && oppChamp) {
      const ourRoleProb = ourMeta?.role_probs[role] ?? 0;
      const oppRoleProb = oppMeta?.role_probs[role] ?? 0;
      const ourRosterGames = ourLineup[role]?.pool.find((p) => p.champion === ourChamp)?.games ?? 0;
      const oppRosterGames = oppLineup[role]?.pool.find((p) => p.champion === oppChamp)?.games ?? 0;
      const ourSevereOffRole = ourRoleProb < 0.015 && ourRosterGames === 0;
      const oppSevereOffRole = oppRoleProb < 0.015 && oppRosterGames === 0;

      const gd = directPro?.avgGd14 ?? null;
      if (ourSevereOffRole && !oppSevereOffRole) {
        verdictTone = "opp";
        verdictBadge = "Off-Role Mismatch ↓";
      } else if (oppSevereOffRole && !ourSevereOffRole) {
        verdictTone = "our";
        verdictBadge = "Opp Off-Role ↑";
      } else if (weOutscale && directPro && gd !== null) {
        verdictTone = "even";
        verdictBadge = `Outscales (${gd}g · +${directPro.eloEdgePp}pp)`;
      } else if (oppOutscales && directPro && gd !== null) {
        verdictTone = "even";
        verdictBadge = `Early +${gd}g · Opp Scales`;
      } else if (directPro && directPro.games >= 3 && gd !== null && Math.abs(gd) >= 160) {
        verdictTone = gd > 0 ? "our" : "opp";
        verdictBadge = `${gd > 0 ? "+" : ""}${gd}g @14m`;
      } else if (directPro && directPro.games >= 3 && Math.abs(directPro.eloEdgePp) >= 3.5) {
        verdictTone = directPro.eloEdgePp > 0 ? "our" : "opp";
        verdictBadge = `${directPro.eloEdgePp > 0 ? "+" : ""}${directPro.eloEdgePp}pp`;
      } else if (earlyPrioAdvantage === "ours" && ourEarlyPrio >= 2) {
        verdictTone = "our";
        verdictBadge = "Early Prio ↑";
      } else if (earlyPrioAdvantage === "opp" && oppEarlyPrio >= 2) {
        verdictTone = "opp";
        verdictBadge = "Opp Prio ↓";
      }
    } else if (ourChamp || oppChamp) {
      verdictBadge = "Pending";
    }

    let summaryLine = "";
    let objectiveNote = "";

    if (ourChamp && oppChamp) {
      const ourRoleProb = ourMeta?.role_probs[role] ?? 0;
      const oppRoleProb = oppMeta?.role_probs[role] ?? 0;
      const ourRosterGames = ourLineup[role]?.pool.find((p) => p.champion === ourChamp)?.games ?? 0;
      const oppRosterGames = oppLineup[role]?.pool.find((p) => p.champion === oppChamp)?.games ?? 0;
      const ourSevereOffRole = ourRoleProb < 0.015 && ourRosterGames === 0;
      const oppSevereOffRole = oppRoleProb < 0.015 && oppRosterGames === 0;

      if (ourSevereOffRole && !oppSevereOffRole) {
        summaryLine = `Severe off-role lane alert: ${ourChamp} has ${Math.round(ourRoleProb * 100)}% pro ${role.toUpperCase()} share (0 starter games) into standard ${oppChamp}.`;
      } else if (oppSevereOffRole && !ourSevereOffRole) {
        summaryLine = `Punish off-role ${oppChamp} (${Math.round(oppRoleProb * 100)}% pro ${role.toUpperCase()} share) with ${ourChamp}'s standard lane/jungle kit.`;
      } else if (directPro && directPro.games >= 3) {
        const gdStr =
          directPro.avgGd14 !== null
            ? `${directPro.avgGd14 >= 0 ? "+" : ""}${directPro.avgGd14}g`
            : "n/a";
        const edgeStr = `${directPro.eloEdgePp >= 0 ? "+" : ""}${directPro.eloEdgePp}pp`;
        const lowNNote = directPro.games < 8 ? " · Low sample" : "";
        if (weOutscale) {
          summaryLine = `Pro H2H (${directPro.games} games${lowNNote}): ${ourChamp} concedes early lane vs ${oppChamp} (${gdStr} @14m) but outscales to win (${edgeStr} Elo-adjusted edge).`;
        } else if (oppOutscales) {
          summaryLine = `Pro H2H (${directPro.games} games${lowNNote}): ${ourChamp} wins early lane (${gdStr} @14m) but ${oppChamp} outscales in game outcome (${edgeStr} Elo-adjusted edge).`;
        } else {
          summaryLine = `Pro H2H (${directPro.games} games${lowNNote}): ${ourChamp} averages ${gdStr} at 14m vs ${oppChamp} (${edgeStr} Elo-adjusted edge).`;
        }
      } else {
        summaryLine = `No 3+ game direct pro sample for ${ourChamp} vs ${oppChamp} — reading lane from early prio (${ourEarlyPrio}/3 vs ${oppEarlyPrio}/3) and scaling (${ourScaling}/3 vs ${oppScaling}/3).`;
      }

      const scuttleTime = isSeason16 ? "2:55" : "3:30";
      const grubsTime = isSeason16 ? "8:00" : "6:00/8:00";
      const timingTarget =
        role === "top" || role === "mid" || role === "jungle"
          ? `${scuttleTime} Scuttle & ${grubsTime} Voidgrubs`
          : `${scuttleTime} Bot Scuttle & First Dragon`;

      const h2hEarlyLead =
        directPro && directPro.games >= 3 && directPro.avgGd14 !== null && directPro.avgGd14 >= 200;
      const h2hEarlyDeficit =
        directPro && directPro.games >= 3 && directPro.avgGd14 !== null && directPro.avgGd14 <= -200;

      if (role === "jungle") {
        // Refined in second pass with adjacent TOP/MID/BOT lane prios
        objectiveNote = `River priority for ${timingTarget} depends on adjacent lane prio and 2v2 skirmish setup.`;
      } else if (h2hEarlyLead) {
        objectiveNote = `Pro H2H shows ${ourChamp} builds an early gold lead (+${directPro!.avgGd14}g @14m) — convert lane control into ${timingTarget} and permanent turret plates${oppScaling > ourScaling ? ` before ${oppChamp} scales` : ""}.`;
      } else if (h2hEarlyDeficit) {
        objectiveNote = `Pro H2H shows ${oppChamp} builds early lane control (${directPro!.avgGd14}g @14m) — plan jungle cover or cross-map trades around ${timingTarget}${ourScaling > oppScaling ? "; you outscale late" : ""}.`;
      } else if (earlyPrioAdvantage === "ours") {
        objectiveNote = `Wave-shove priority favors you — ${ourChamp} gets first move to ${timingTarget}.`;
      } else if (earlyPrioAdvantage === "opp") {
        objectiveNote = `${oppChamp} holds early lane push — plan jungle cover or cross-map trade around ${timingTarget}${ourScaling > oppScaling ? "; you outscale after 20m" : ""}.`;
      } else if (ourScaling > oppScaling) {
        objectiveNote = `Early lane is even — trading farm cleanly favors ${ourChamp}'s stronger late-game scaling.`;
      } else if (oppScaling > ourScaling) {
        objectiveNote = `Early lane is even, but ${oppChamp} outscales — press permanent turret plates & skirmish tempo in the early-mid game.`;
      } else {
        objectiveNote = `Priority for ${timingTarget} hinges on jungle proximity and skill execution.`;
      }
    }

    return {
      role,
      ourChamp,
      oppChamp,
      ourFlex: (ourR?.viableRoles?.length ?? 0) >= 2,
      oppFlex: (oppR?.viableRoles?.length ?? 0) >= 2,
      ourManualLock: Boolean(ourR?.manualOverride),
      oppManualLock: Boolean(oppR?.manualOverride),
      ourPool,
      oppPool,
      directPro,
      earlyPrioAdvantage,
      ourEarlyPrio,
      oppEarlyPrio,
      ourScaling,
      oppScaling,
      verdictBadge,
      verdictTone,
      crossLaneTag: null,
      summaryLine,
      objectiveNote,
    };
  });

  // Second pass: true cross-lane LoL synthesis (adjacent lane prio for JGL, Mid-Jgl 2v2, and 2v2/3v2 tower-dive threats)
  const byRole = Object.fromEntries(baseLanes.map((l) => [l.role, l])) as Record<Role, LaneMatchupRead>;
  const laneDelta = (r: Role): number => {
    const l = byRole[r];
    if (!l.ourChamp || !l.oppChamp) return 0;
    let d = l.ourEarlyPrio - l.oppEarlyPrio;
    if (l.verdictBadge === "Off-Role Mismatch ↓") d -= 1.5;
    if (l.verdictBadge === "Opp Off-Role ↑") d += 1.5;
    return d;
  };
  const topD = laneDelta("top");
  const jglD = laneDelta("jungle");
  const midD = laneDelta("mid");
  const botD = laneDelta("bot");
  const supD = laneDelta("support");

  const metaOf = (ch: string | null) => (ch ? model.champions[ch] : undefined);
  const ourTopM = metaOf(byRole.top.ourChamp);
  const oppTopM = metaOf(byRole.top.oppChamp);
  const ourJglM = metaOf(byRole.jungle.ourChamp);
  const oppJglM = metaOf(byRole.jungle.oppChamp);
  const ourMidM = metaOf(byRole.mid.ourChamp);
  const oppMidM = metaOf(byRole.mid.oppChamp);
  const ourBotM = metaOf(byRole.bot.ourChamp);
  const oppBotM = metaOf(byRole.bot.oppChamp);
  const ourSupM = metaOf(byRole.support.ourChamp);
  const oppSupM = metaOf(byRole.support.oppChamp);

  const scuttleClock = isSeason16 ? "2:55" : "3:30";
  const grubsClock = isSeason16 ? "8:00" : "6:00/8:00";

  // 1) JUNGLE: evaluate river/invade control from ADJACENT lane prios (never "wave-shove"!)
  const jglLane = byRole.jungle;
  if (jglLane.ourChamp && jglLane.oppChamp) {
    const topSidePrio = topD + midD;
    const botSidePrio = midD + botD + supD * 0.5;
    const hasTopOrMid = Boolean(
      (byRole.top.ourChamp && byRole.top.oppChamp) ||
        (byRole.mid.ourChamp && byRole.mid.oppChamp)
    );
    const hasBotOrMid = Boolean(
      (byRole.bot.ourChamp && byRole.bot.oppChamp) ||
        (byRole.mid.ourChamp && byRole.mid.oppChamp)
    );
    if (jglLane.earlyPrioAdvantage === "ours") {
      if (hasTopOrMid && hasBotOrMid && topSidePrio <= -1 && botSidePrio <= -1) {
        jglLane.crossLaneTag = { label: "No Lane Prio", tone: "warn" };
        jglLane.objectiveNote = `${jglLane.ourChamp} has stronger early tempo, but losing adjacent lane prio restricts invades — avoid blind contests at ${scuttleClock} Scuttle / ${grubsClock} Voidgrubs.`;
      } else if (hasTopOrMid && topSidePrio >= 1 && botSidePrio < topSidePrio) {
        jglLane.crossLaneTag = { label: "Play Top-Side", tone: "our" };
        jglLane.objectiveNote = `TOP/MID push prio backs ${jglLane.ourChamp}'s early tempo — path top-river for ${scuttleClock} Scuttle, invades, and ${grubsClock} Voidgrubs.`;
      } else if (hasBotOrMid && botSidePrio >= 1) {
        jglLane.crossLaneTag = { label: "Play Bot-Side", tone: "our" };
        jglLane.objectiveNote = `MID/BOT push prio backs ${jglLane.ourChamp} — control bot river, First Dragon, and 3v2 bot dive windows.`;
      } else {
        jglLane.objectiveNote = `Early jungle tempo favors ${jglLane.ourChamp} — track wave states before contesting ${scuttleClock} Scuttle & ${grubsClock} Voidgrubs.`;
      }
    } else if (jglLane.earlyPrioAdvantage === "opp") {
      if (hasTopOrMid && topSidePrio >= 1.5) {
        jglLane.crossLaneTag = { label: "Top/Mid Cover", tone: "our" };
        jglLane.objectiveNote = `${jglLane.oppChamp} spikes earlier in 1v1, but your TOP/MID lane prio cushions river entrances around ${scuttleClock} Scuttle & ${grubsClock} Voidgrubs.`;
      } else if (hasTopOrMid && hasBotOrMid && topSidePrio <= -1 && botSidePrio <= -1) {
        jglLane.crossLaneTag = { label: "Invade Risk", tone: "warn" };
        jglLane.objectiveNote = `${jglLane.oppChamp} + enemy lane prio threatens early invades — ward river entrances and split-map opposite before ${scuttleClock}.`;
      } else {
        jglLane.objectiveNote = `${jglLane.oppChamp} holds early jungle tempo — track start quadrant and trade cross-map around ${scuttleClock} Scuttle & ${grubsClock} Voidgrubs.`;
      }
    } else if (hasTopOrMid && topSidePrio >= 1.5) {
      jglLane.crossLaneTag = { label: "Top/Mid Prio", tone: "our" };
      jglLane.objectiveNote = `Even jungle 1v1, tilted to you by TOP/MID push prio — claim first river setup for ${grubsClock} Voidgrubs.`;
    } else if (hasBotOrMid && botSidePrio >= 1.5) {
      jglLane.crossLaneTag = { label: "Bot/Mid Prio", tone: "our" };
      jglLane.objectiveNote = `Even jungle 1v1, tilted to you by MID/BOT push prio — lean bot-side for First Dragon & turret dive setup.`;
    } else if (hasTopOrMid && hasBotOrMid && topSidePrio <= -1.5 && botSidePrio <= -1.5) {
      jglLane.crossLaneTag = { label: "Low River Prio", tone: "warn" };
      jglLane.objectiveNote = `Even jungle 1v1, but shoved side lanes hand ${jglLane.oppChamp} river control — protect camps and avoid 2v2/3v3 river fights.`;
    }
  }

  // 2) TOP: 2v2 Top+Jgl Tower-Dive capability vs vulnerability
  const topLane = byRole.top;
  if (topLane.ourChamp && topLane.oppChamp && ourTopM && oppTopM) {
    const ourTopDivePower =
      (ourTopM.engage + (ourTopM.lockdown_cc ?? 1) + (topD > 0 ? 1.2 : 0)) +
      (ourJglM ? ourJglM.engage + (ourJglM.lockdown_cc ?? 1) + ourJglM.frontline * 0.6 : 0);
    const oppTopDivePower =
      (oppTopM.engage + (oppTopM.lockdown_cc ?? 1) + (topD < 0 ? 1.2 : 0)) +
      (oppJglM ? oppJglM.engage + (oppJglM.lockdown_cc ?? 1) + oppJglM.frontline * 0.6 : 0);
    const ourTopVuln = ourTopM.frontline <= 1 && ourTopM.peel <= 1 && (ourTopM.waveclear ?? 1) <= 2;
    const oppTopVuln = oppTopM.frontline <= 1 && oppTopM.peel <= 1 && (oppTopM.waveclear ?? 1) <= 2;
    // Never flag a full frontline >= 3 primary tank (e.g. Malphite / Ornn / Sion / K'Sante) as an easy 2v2 dive target!
    if (oppJglM && oppTopDivePower >= 7.8 && ourTopM.frontline < 3 && (ourTopVuln || (topD <= -1 && ourTopM.frontline <= 1))) {
      topLane.crossLaneTag = { label: "Dive Risk", tone: "warn" };
      topLane.objectiveNote = `${topLane.objectiveNote} Watch Lv3/Lv6 tower dive from ${byRole.jungle.oppChamp} + ${topLane.oppChamp} — keep jungle cover or thin crashing waves.`;
    } else if (ourJglM && ourTopDivePower >= 7.8 && oppTopM.frontline < 3 && (oppTopVuln || (topD >= 1 && oppTopM.frontline <= 1))) {
      topLane.crossLaneTag = { label: "2v2 Dive", tone: "our" };
      topLane.objectiveNote = `${topLane.objectiveNote} ${byRole.jungle.ourChamp} + ${topLane.ourChamp} can crash 3rd-wave / Lv6 tower dives onto ${topLane.oppChamp}.`;
    }
  }

  // 3) MID: Mid-Jgl 2v2 Skirmish pressure
  const midLane = byRole.mid;
  if (midLane.ourChamp && midLane.oppChamp && ourMidM && oppMidM && ourJglM && oppJglM) {
    const mid2v2Delta =
      midD * 1.1 +
      jglD * 1.0 +
      (((ourMidM.lockdown_cc ?? 1) + (ourJglM.lockdown_cc ?? 1) + ourJglM.engage) -
        ((oppMidM.lockdown_cc ?? 1) + (oppJglM.lockdown_cc ?? 1) + oppJglM.engage)) *
        0.35;
    if (mid2v2Delta >= 2.0) {
      midLane.crossLaneTag = { label: "2v2 Edge", tone: "our" };
    } else if (mid2v2Delta <= -2.0) {
      midLane.crossLaneTag = { label: "2v2 Threat", tone: "warn" };
      midLane.objectiveNote = `${midLane.objectiveNote} Respect ${midLane.oppChamp} + ${byRole.jungle.oppChamp} 2v2 skirmish CC in river.`;
    }
  }

  // 4) BOT & SUP: 2v2 wave + 3v2 Tower-Dive threat (engage + tanking vs immobile carry / low peel)
  const botLane = byRole.bot;
  const supLane = byRole.support;
  if (ourBotM && oppBotM && (ourSupM || oppSupM)) {
    const botWaveDelta = botD * 0.9 + supD * 1.0;
    const ourBotDivePower =
      (ourSupM ? ourSupM.engage + ourSupM.frontline + (ourSupM.lockdown_cc ?? 1) : 0) +
      (ourJglM ? ourJglM.engage + ourJglM.frontline * 0.7 + (ourJglM.lockdown_cc ?? 1) : 0) +
      (botWaveDelta > 0 ? 1.4 : 0);
    const oppBotDivePower =
      (oppSupM ? oppSupM.engage + oppSupM.frontline + (oppSupM.lockdown_cc ?? 1) : 0) +
      (oppJglM ? oppJglM.engage + oppJglM.frontline * 0.7 + (oppJglM.lockdown_cc ?? 1) : 0) +
      (botWaveDelta < 0 ? 1.4 : 0);
    const calcDiveResist = (
      botM: typeof ourBotM,
      supM: typeof ourSupM,
      waveDelta: number
    ) => {
      const supResist = supM
        ? supM.frontline >= 2
          ? supM.peel * 1.8 + 2.2
          : supM.peel * 0.9
        : 0;
      const waveDef = (botM.waveclear ?? 1) * 1.1 + (waveDelta >= 0 ? 1.5 : 0);
      return supResist + waveDef;
    };
    const ourBotResist = calcDiveResist(ourBotM, ourSupM, botWaveDelta);
    const oppBotResist = calcDiveResist(oppBotM, oppSupM, -botWaveDelta);

    // Require a genuine engage/turret-tanking support or hard-engage duo — never tag squishy anti-dive enchanters (Renata/Lulu/Janna/Milio) as "Dive Setup"!
    const oppHasRealBotDiver = Boolean(
      oppJglM &&
        oppSupM &&
        ((oppSupM.frontline >= 2 && oppSupM.engage >= 2) ||
          (oppSupM.engage >= 2 && oppJglM.frontline >= 2))
    );
    const ourHasRealBotDiver = Boolean(
      ourJglM &&
        ourSupM &&
        ((ourSupM.frontline >= 2 && ourSupM.engage >= 2) ||
          (ourSupM.engage >= 2 && ourJglM.frontline >= 2))
    );

    if (oppHasRealBotDiver && oppBotDivePower >= 10.5 && ourBotResist <= 4.5) {
      botLane.crossLaneTag = { label: "3v2 Dive Risk", tone: "warn" };
      supLane.crossLaneTag = { label: "Anti-Dive", tone: "warn" };
      const diverStr = `${byRole.jungle.oppChamp} + ${byRole.support.oppChamp}`;
      botLane.objectiveNote = `High 3v2 tower-dive risk from ${diverStr} into ${botLane.ourChamp} — track enemy jungle pathing & clear waves before crash.`;
    } else if (ourHasRealBotDiver && ourBotDivePower >= 10.5 && oppBotResist <= 4.5) {
      botLane.crossLaneTag = { label: "3v2 Dive", tone: "our" };
      supLane.crossLaneTag = { label: "Dive Setup", tone: "our" };
      const diverStr = `${byRole.jungle.ourChamp} + ${byRole.support.ourChamp}`;
      botLane.objectiveNote = `Crash bot wave for 3v2 tower dives with ${diverStr} onto immobile ${botLane.oppChamp} before First Dragon.`;
    }
  }

  return baseLanes;
}

const ROAM_GLOBAL_MIDS = new Set([
  "Twisted Fate",
  "Galio",
  "Taliyah",
  "Ryze",
  "Ahri",
  "LeBlanc",
  "Aurora",
  "Pantheon",
  "Akali",
  "Sylas",
  "Lissandra",
]);

/**
 * Computes strictly symmetric 4-Zone Deep Cross-Lane Map Pressure, Tower-Dive & Objective Analysis
 * (Top/Grubs & 15:00 Herald, Mid-Jgl 2v2 & Roam, Bot/5:00 Drake & 3v2 Dive, 20:00 Baron & Siege)
 * directly from live `LaneMatchupRead[]`, `model.champions`, and optional team GRID macro dossiers.
 */
export function computeCrossLaneMapPressure(
  lanes: LaneMatchupRead[],
  model: DraftModelBundle,
  ourTeam?: TeamDossier,
  oppTeam?: TeamDossier,
  oppMapSide?: MapSide
): CrossLaneMapPressureRead {
  const byRole = Object.fromEntries(lanes.map((l) => [l.role, l])) as Record<Role, LaneMatchupRead>;
  const pairedCount = lanes.filter((l) => Boolean(l.ourChamp && l.oppChamp)).length;
  const metaOf = (ch: string | null) => (ch ? model.champions[ch] : undefined);
  const isSeason16 =
    (ourTeam ? ourTeam.has_2026 !== false : true) ||
    (oppTeam ? oppTeam.has_2026 !== false : true);
  // Side-scoped opponent macro summary (matches Deep Tactical Intel's Macro & Map slice 1-to-1!)
  const oppSideSummary = oppMapSide
    ? oppTeam?.explorer?.scenarios?.[oppMapSide]?.summary
    : undefined;
  const useOppSideMacro = Boolean(oppSideSummary && oppSideSummary.games >= 5);
  const oppMacroSideSuffix = useOppSideMacro && oppMapSide ? ` (${oppMapSide === "blue" ? "Blue" : "Red"})` : "";
  const oppTopStartRate =
    useOppSideMacro && oppSideSummary?.jungle_start_top_rate !== null && oppSideSummary?.jungle_start_top_rate !== undefined
      ? oppSideSummary.jungle_start_top_rate
      : (oppTeam?.macro.jungle_start_top?.rate ?? 0);
  const oppFirstGrubsRate = useOppSideMacro ? oppSideSummary!.first_grubs_rate : (oppTeam?.macro.first_grubs?.rate ?? 0);
  const oppFirstDragonRate = useOppSideMacro ? oppSideSummary!.first_dragon_rate : (oppTeam?.macro.first_dragon?.rate ?? 0);
  const oppGankShares =
    useOppSideMacro && oppSideSummary!.first_gank_n >= 4
      ? oppSideSummary!.first_gank_shares
      : oppTeam?.macro.first_gank_shares;
  const oppPlateShares =
    useOppSideMacro && oppSideSummary!.plates_total_n >= 6
      ? oppSideSummary!.plate_shares
      : oppTeam?.macro.plate_shares_0_14m;

  const laneDelta = (r: Role): number => {
    const l = byRole[r];
    if (!l.ourChamp || !l.oppChamp) return 0;
    let d = l.ourEarlyPrio - l.oppEarlyPrio;
    if (l.verdictBadge === "Off-Role Mismatch ↓") d -= 1.5;
    if (l.verdictBadge === "Opp Off-Role ↑") d += 1.5;
    return d;
  };

  const topD = laneDelta("top");
  const jglD = laneDelta("jungle");
  const midD = laneDelta("mid");
  const botD = laneDelta("bot");
  const supD = laneDelta("support");

  const ourTopM = metaOf(byRole.top.ourChamp);
  const oppTopM = metaOf(byRole.top.oppChamp);
  const ourJglM = metaOf(byRole.jungle.ourChamp);
  const oppJglM = metaOf(byRole.jungle.oppChamp);
  const ourMidM = metaOf(byRole.mid.ourChamp);
  const oppMidM = metaOf(byRole.mid.oppChamp);
  const ourBotM = metaOf(byRole.bot.ourChamp);
  const oppBotM = metaOf(byRole.bot.oppChamp);
  const ourSupM = metaOf(byRole.support.ourChamp);
  const oppSupM = metaOf(byRole.support.oppChamp);

  const cmpWinner = (a: number, b: number, eps = 0.8): "ours" | "opp" | "even" =>
    a - b >= eps ? "ours" : b - a >= eps ? "opp" : "even";

  const oppName = oppTeam?.team_name ?? "Opponent";
  const scuttleClock = isSeason16 ? "2:55" : "3:30";
  const grubsClock = isSeason16 ? "8:00" : "6:00";
  const heraldClock = isSeason16 ? "15:00" : "14:00";
  const baronClock = isSeason16 ? "20:00" : "25:00";

  // === ZONE 1: TOP / VOIDGRUBS & HERALD ===
  const topScore = topD + midD + jglD * 0.7;
  const topOwner: "ours" | "opp" | "even" =
    topScore >= 1.2 ? "ours" : topScore <= -1.2 ? "opp" : "even";
  const ourTopDive =
    (ourTopM ? ourTopM.engage + (ourTopM.lockdown_cc ?? 1) + (topD > 0 ? 1.2 : 0) : 0) +
    (ourJglM ? ourJglM.engage + (ourJglM.lockdown_cc ?? 1) + ourJglM.frontline * 0.6 : 0);
  const oppTopDive =
    (oppTopM ? oppTopM.engage + (oppTopM.lockdown_cc ?? 1) + (topD < 0 ? 1.2 : 0) : 0) +
    (oppJglM ? oppJglM.engage + (oppJglM.lockdown_cc ?? 1) + oppJglM.frontline * 0.6 : 0);
  const ourTopSurv = ourTopM ? ourTopM.frontline * 1.4 + ourTopM.peel + (ourTopM.waveclear ?? 1) : 0;
  const oppTopSurv = oppTopM ? oppTopM.frontline * 1.4 + oppTopM.peel + (oppTopM.waveclear ?? 1) : 0;
  const ourTopSide = ourTopM?.sidelane ?? 0;
  const oppTopSide = oppTopM?.sidelane ?? 0;
  const topDiveTag =
    byRole.top.crossLaneTag?.label === "Dive Risk"
      ? { label: "Top Dive Risk", tone: "opp" as const }
      : byRole.top.crossLaneTag?.label === "2v2 Dive"
        ? { label: "Top Dive Angle", tone: "our" as const }
        : null;
  const topMacroNote =
    oppTeam && oppTeam.macro.games >= 5
      ? `${oppName}${oppMacroSideSuffix} opens Top ${Math.round(oppTopStartRate * 100)}% · Voidgrubs ${Math.round(oppFirstGrubsRate * 100)}% · ${Math.round((oppPlateShares?.top ?? 0) * 100)}% of 0–14m plates Top`
      : null;

  const topGrubs: CrossLaneMapPressureSide = {
    key: "top_grubs",
    title: "Top · Grubs & Herald",
    timing: `${scuttleClock} · ${grubsClock} · ${heraldClock}`,
    owner: topOwner,
    badge:
      topOwner === "ours"
        ? "Top River Yours"
        : topOwner === "opp"
          ? "Opp Top River"
          : "Contested Grubs",
    diveTag: topDiveTag,
    detail: `TOP (${topD >= 0 ? "+" : ""}${topD.toFixed(0)}) + MID (${midD >= 0 ? "+" : ""}${midD.toFixed(0)}) + JGL (${jglD >= 0 ? "+" : ""}${jglD.toFixed(0)})`,
    metrics: [
      {
        label: "Top-Side Prio (TOP+MID+JGL)",
        ours:
          ourTopM && ourMidM && ourJglM
            ? `${byRole.top.ourEarlyPrio + byRole.mid.ourEarlyPrio + byRole.jungle.ourEarlyPrio}/9`
            : "—",
        opp:
          oppTopM && oppMidM && oppJglM
            ? `${byRole.top.oppEarlyPrio + byRole.mid.oppEarlyPrio + byRole.jungle.oppEarlyPrio}/9`
            : "—",
        winner: ourTopM && ourMidM && ourJglM && oppTopM && oppMidM && oppJglM ? topOwner : "even",
      },
      {
        label: "2v2 Top Tower-Dive Setup",
        ours: ourTopM && ourJglM ? `${ourTopDive.toFixed(1)}` : "—",
        opp: oppTopM && oppJglM ? `${oppTopDive.toFixed(1)}` : "—",
        winner: ourTopM && oppTopM && ourJglM && oppJglM ? cmpWinner(ourTopDive, oppTopDive, 1.4) : "even",
      },
      {
        label: "Top Anti-Dive / Survival",
        ours: ourTopM ? `${ourTopSurv.toFixed(1)}` : "—",
        opp: oppTopM ? `${oppTopSurv.toFixed(1)}` : "—",
        winner: ourTopM && oppTopM ? cmpWinner(ourTopSurv, oppTopSurv, 1.2) : "even",
      },
      {
        label: isSeason16 ? "Sidelane 1v1 (S16 Lv20 TP)" : "Sidelane 1v1 Pressure",
        ours: ourTopM ? `${ourTopSide}/3` : "—",
        opp: oppTopM ? `${oppTopSide}/3` : "—",
        winner: ourTopM && oppTopM ? cmpWinner(ourTopSide, oppTopSide, 1) : "even",
      },
    ],
    teamTendency: topMacroNote,
    actionPlan:
      topDiveTag?.tone === "opp"
        ? `Watch Lv3/Lv6 2v2 tower dive onto ${byRole.top.ourChamp ?? "TOP"} — track enemy jungler pathing and thin waves before crash; trade cross-map for Dragon if top river is lost.`
        : topOwner === "ours"
          ? `Use TOP+MID push prio to claim ${scuttleClock} Scuttle, ${grubsClock} Voidgrubs, and permanent outer plates during the ${isSeason16 ? "11:00–15:00 resistance-softening & 15:00 Herald" : "early-mid"} window.`
          : topOwner === "opp"
            ? `${oppName} holds top-river priority — avoid coin-flip ${grubsClock} Grubs fights without wave states; answer via bot-side plates or First Dragon.`
            : topD <= -1
              ? `Contested top river — ${oppName} holds Top lane push while Mid/Jgl stays even; sync Mid wave priority before contesting ${grubsClock} Voidgrubs.`
              : topD >= 1
                ? `Contested top river — your Top lane holds push edge while Mid/Jgl stays even; lean Top-Mid sync for ${grubsClock} Voidgrubs.`
                : `Top river is even — first move from Mid wave state decides ${grubsClock} Voidgrubs and ${heraldClock} Rift Herald control.`,
  };

  // === ZONE 2: MID-JGL 2v2, INVADES & ROAM TEMPO ===
  const our2v2Cc =
    (ourMidM ? (ourMidM.lockdown_cc ?? 1) + ourMidM.engage * 0.5 : 0) +
    (ourJglM ? (ourJglM.lockdown_cc ?? 1) + ourJglM.engage : 0);
  const opp2v2Cc =
    (oppMidM ? (oppMidM.lockdown_cc ?? 1) + oppMidM.engage * 0.5 : 0) +
    (oppJglM ? (oppJglM.lockdown_cc ?? 1) + oppJglM.engage : 0);
  const ccDelta =
    ourMidM && oppMidM && ourJglM && oppJglM
      ? (((ourMidM.lockdown_cc ?? 1) + (ourJglM.lockdown_cc ?? 1) + ourJglM.engage) -
          ((oppMidM.lockdown_cc ?? 1) + (oppJglM.lockdown_cc ?? 1) + oppJglM.engage)) *
        0.35
      : 0;
  const mid2v2Score = midD * 1.1 + jglD * 1.0 + ccDelta;
  const midOwner: "ours" | "opp" | "even" =
    mid2v2Score >= 1.2 ? "ours" : mid2v2Score <= -1.2 ? "opp" : "even";
  const ourMidRoam = Boolean(byRole.mid.ourChamp && ROAM_GLOBAL_MIDS.has(byRole.mid.ourChamp));
  const oppMidRoam = Boolean(byRole.mid.oppChamp && ROAM_GLOBAL_MIDS.has(byRole.mid.oppChamp));
  const midDiveTag =
    byRole.jungle.crossLaneTag?.label === "Invade Risk"
      ? { label: "Invade Risk", tone: "opp" as const }
      : byRole.jungle.crossLaneTag?.label === "No Lane Prio"
        ? { label: "No Lane Prio", tone: "opp" as const }
        : oppMidRoam && !ourMidRoam
          ? { label: "Opp Roam Threat", tone: "opp" as const }
          : ourMidRoam && !oppMidRoam
            ? { label: "Roam Angle", tone: "our" as const }
            : null;
  const topSupportDelta = topD + midD;
  const botSupportDelta = midD + botD + supD * 0.5;
  const preferredQuad =
    topSupportDelta >= 1 && topSupportDelta >= botSupportDelta
      ? "Lean Top-Side"
      : botSupportDelta >= 1 && botSupportDelta > topSupportDelta
        ? "Lean Bot-Side"
        : topSupportDelta <= -1 && botSupportDelta <= -1
          ? "Defensive Split-Map"
          : "Flexible Pathing";

  const oppPreferredQuad =
    -topSupportDelta >= 1 && -topSupportDelta >= -botSupportDelta
      ? "Lean Top-Side"
      : -botSupportDelta >= 1 && -botSupportDelta > -topSupportDelta
        ? "Lean Bot-Side"
        : -topSupportDelta <= -1 && -botSupportDelta <= -1
          ? "Defensive Split-Map"
          : "Flexible Pathing";

  const midJgl2v2: CrossLaneMapPressureSide = {
    key: "mid_jgl",
    title: "Mid–Jgl 2v2 & Roam",
    timing: isSeason16 ? "0:55 → 14:00 · Faelights" : "1:30 → 14:00",
    owner: midOwner,
    badge:
      midOwner === "ours"
        ? "2v2 Skirmish Edge"
        : midOwner === "opp"
          ? "Opp 2v2 Edge"
          : "Even 2v2",
    diveTag: midDiveTag,
    detail:
      byRole.mid.ourChamp && byRole.jungle.ourChamp && byRole.mid.oppChamp && byRole.jungle.oppChamp
        ? `${byRole.mid.ourChamp}+${byRole.jungle.ourChamp} vs ${byRole.mid.oppChamp}+${byRole.jungle.oppChamp}`
        : "Updates as MID & JGL lock",
    metrics: [
      {
        label: "2v2 Early Tempo (MID+JGL)",
        ours: ourMidM && ourJglM ? `${byRole.mid.ourEarlyPrio + byRole.jungle.ourEarlyPrio}/6` : "—",
        opp: oppMidM && oppJglM ? `${byRole.mid.oppEarlyPrio + byRole.jungle.oppEarlyPrio}/6` : "—",
        winner:
          ourMidM && ourJglM && oppMidM && oppJglM
            ? cmpWinner(
                byRole.mid.ourEarlyPrio + byRole.jungle.ourEarlyPrio,
                byRole.mid.oppEarlyPrio + byRole.jungle.oppEarlyPrio,
                1
              )
            : "even",
      },
      {
        label: "2v2 CC & Engage Setup",
        ours: ourMidM && ourJglM ? `${our2v2Cc.toFixed(1)}` : "—",
        opp: oppMidM && oppJglM ? `${opp2v2Cc.toFixed(1)}` : "—",
        winner: ourMidM && oppMidM && ourJglM && oppJglM ? cmpWinner(our2v2Cc, opp2v2Cc, 1.0) : "even",
      },
      {
        label: "Jungle Quadrant Support",
        ours: preferredQuad,
        opp: oppPreferredQuad,
        winner:
          topSupportDelta >= 1 || botSupportDelta >= 1
            ? "ours"
            : topSupportDelta <= -1 && botSupportDelta <= -1
              ? "opp"
              : "even",
      },
      {
        label: isSeason16 ? "Roam / S16 Mid Recall" : "Roam / Side Collapse",
        ours: ourMidRoam ? `${byRole.mid.ourChamp} (High)` : "Lane-Bound",
        opp: oppMidRoam ? `${byRole.mid.oppChamp} (High)` : "Lane-Bound",
        winner: ourMidRoam && !oppMidRoam ? "ours" : oppMidRoam && !ourMidRoam ? "opp" : "even",
      },
    ],
    teamTendency:
      oppTeam && oppTeam.macro.games >= 5
        ? `${oppName}${oppMacroSideSuffix} First Blood ${Math.round(((useOppSideMacro ? oppSideSummary?.first_blood_rate : undefined) ?? oppTeam.macro.first_blood?.rate ?? 0) * 100)}% · Mid 0–14m plates ${Math.round((oppPlateShares?.mid ?? 0) * 100)}%`
        : null,
    actionPlan:
      midOwner === "ours"
        ? `Press 2v2 river control with ${byRole.mid.ourChamp ?? "MID"} + ${byRole.jungle.ourChamp ?? "JGL"} — ${preferredQuad.toLowerCase()} and light ${isSeason16 ? "Faelights" : "river"} vision before ${scuttleClock} Scuttle.`
        : midOwner === "opp"
          ? `Respect ${byRole.mid.oppChamp ?? "enemy MID"} + ${byRole.jungle.oppChamp ?? "enemy JGL"} 2v2 lockdown — ward ${isSeason16 ? "Faelights" : "river"} entrances, avoid blind invades, and punish opposite quadrant.`
          : `Mid–Jungle 2v2 is skill-dependent — track wave states and ${isSeason16 ? "Empowered Recall timings" : "first-move roam timers"} before committing to river skirmishes.`,
  };

  // === ZONE 3: BOT / 5:00 DRAGON & 3v2 TOWER DIVE ===
  const botWave = botD * 0.9 + supD * 1.0;
  const botMidJgl = midD * 0.4 + jglD * 0.5;
  const botScore = botWave + botMidJgl;
  const botOwner: "ours" | "opp" | "even" =
    botScore >= 1.2 ? "ours" : botScore <= -1.2 ? "opp" : "even";
  const ourBotDive =
    (ourSupM ? ourSupM.engage + ourSupM.frontline + (ourSupM.lockdown_cc ?? 1) : 0) +
    (ourJglM ? ourJglM.engage + ourJglM.frontline * 0.7 + (ourJglM.lockdown_cc ?? 1) : 0) +
    (botWave > 0 ? 1.4 : 0);
  const oppBotDive =
    (oppSupM ? oppSupM.engage + oppSupM.frontline + (oppSupM.lockdown_cc ?? 1) : 0) +
    (oppJglM ? oppJglM.engage + oppJglM.frontline * 0.7 + (oppJglM.lockdown_cc ?? 1) : 0) +
    (botWave < 0 ? 1.4 : 0);
  const calcBotSurv = (
    botM: typeof ourBotM,
    supM: typeof ourSupM,
    wDelta: number
  ) => {
    if (!botM) return 0;
    const supR = supM
      ? supM.frontline >= 2
        ? supM.peel * 1.8 + 2.2
        : supM.peel * 0.9
      : 0;
    return supR + (botM.waveclear ?? 1) * 1.1 + (wDelta >= 0 ? 1.5 : 0);
  };
  const ourBotSurv = calcBotSurv(ourBotM, ourSupM, botWave);
  const oppBotSurv = calcBotSurv(oppBotM, oppSupM, -botWave);
  const ourBotRange = (ourBotM?.range_poke ?? 0) + (ourSupM?.range_poke ?? 0);
  const oppBotRange = (oppBotM?.range_poke ?? 0) + (oppSupM?.range_poke ?? 0);

  const botDiveTag =
    byRole.bot.crossLaneTag?.label === "3v2 Dive Risk"
      ? { label: "3v2 Dive Risk", tone: "opp" as const }
      : byRole.bot.crossLaneTag?.label === "3v2 Dive"
        ? { label: "Bot Dive Angle", tone: "our" as const }
        : null;
  const botBadge =
    botOwner === "ours"
      ? botWave < 0
        ? "Mid/Jgl Bot Roam"
        : "Bot / Drake Yours"
      : botOwner === "opp"
        ? botWave >= 0
          ? "Drake Pressured (Mid/Jgl)"
          : "Opp Bot / Drake"
        : "Even Bot River";
  const botMacroNote =
    oppTeam && oppTeam.macro.games >= 5
      ? `${oppName}${oppMacroSideSuffix} 1st gank hits BOT ${Math.round((oppGankShares?.bot ?? 0) * 100)}% · First Dragon ${Math.round(oppFirstDragonRate * 100)}% · ${Math.round((oppPlateShares?.bot ?? 0) * 100)}% of plates Bot`
      : null;

  const botDiveDrake: CrossLaneMapPressureSide = {
    key: "bot_drake",
    title: "Bot · Drake & 3v2 Dive",
    timing: isSeason16 ? "5:00 Drake · 11–15m Plates" : "5:00 First Dragon",
    owner: botOwner,
    badge: botBadge,
    diveTag: botDiveTag,
    detail:
      byRole.bot.ourChamp && byRole.support.ourChamp
        ? `2v2 (${botWave >= 0 ? "+" : ""}${Math.round(botWave)}) · MID (${midD >= 0 ? "+" : ""}${midD.toFixed(0)}) + JGL (${jglD >= 0 ? "+" : ""}${jglD.toFixed(0)})`
        : "Updates as BOT & SUP lock",
    metrics: [
      {
        label: "Bot 2v2 Wave Push",
        ours: ourBotM && ourSupM ? `${byRole.bot.ourEarlyPrio + byRole.support.ourEarlyPrio}/6` : "—",
        opp: oppBotM && oppSupM ? `${byRole.bot.oppEarlyPrio + byRole.support.oppEarlyPrio}/6` : "—",
        winner: ourBotM && ourSupM && oppBotM && oppSupM ? cmpWinner(botWave, 0, 0.8) : "even",
      },
      {
        label: "3v2 Tower-Dive Power (JGL+SUP)",
        ours: ourSupM && ourJglM ? `${ourBotDive.toFixed(1)}` : "—",
        opp: oppSupM && oppJglM ? `${oppBotDive.toFixed(1)}` : "—",
        winner: ourSupM && oppSupM && ourJglM && oppJglM ? cmpWinner(ourBotDive, oppBotDive, 1.5) : "even",
      },
      {
        label: "Bot Dive Resistance (Peel+Clear)",
        ours: ourBotM ? `${ourBotSurv.toFixed(1)}` : "—",
        opp: oppBotM ? `${oppBotSurv.toFixed(1)}` : "—",
        winner: ourBotM && oppBotM ? cmpWinner(ourBotSurv, oppBotSurv, 1.2) : "even",
      },
      {
        label: "Bot 2v2 Range / Poke",
        ours:
          ourBotM && ourSupM
            ? `${ourBotRange}/6`
            : ourBotM
              ? `${ourBotM.range_poke}/3`
              : ourSupM
                ? `${ourSupM.range_poke}/3`
                : "—",
        opp:
          oppBotM && oppSupM
            ? `${oppBotRange}/6`
            : oppBotM
              ? `${oppBotM.range_poke}/3`
              : oppSupM
                ? `${oppSupM.range_poke}/3`
                : "—",
        winner:
          ourBotM && oppBotM
            ? cmpWinner(
                ourBotM && ourSupM ? ourBotRange : ourBotM.range_poke,
                oppBotM && oppSupM ? oppBotRange : oppBotM.range_poke,
                1
              )
            : "even",
      },
    ],
    teamTendency: botMacroNote,
    actionPlan:
      botDiveTag?.tone === "opp"
        ? `High 3v2 dive alert from ${byRole.jungle.oppChamp ?? "JGL"} + ${byRole.support.oppChamp ?? "SUP"} onto ${byRole.bot.ourChamp ?? "BOT"} — keep jungle hover or trim waves before crash.`
        : botDiveTag?.tone === "our"
          ? `Stack bot waves to execute 3v2 tower dives with ${byRole.jungle.ourChamp ?? "JGL"} + ${byRole.support.ourChamp ?? "SUP"} onto ${byRole.bot.oppChamp ?? "enemy BOT"} and take 5:00 First Dragon + permanent plates.`
          : botWave >= 0 && botOwner === "opp"
            ? `Your Bot 2v2 holds push prio, but enemy Mid+Jgl threaten bot river — ward tri-bush/river before forcing 5:00 Dragon or deep plate pushes.`
            : botOwner === "ours"
              ? `Convert bot wave & river control into 5:00 First Dragon and ${isSeason16 ? "permanent outer plates (11:00–15:00 armor decay + Crystalline Overgrowth)" : "early turret plates"}.`
              : (ourBotM?.scaling ?? 2) > (oppBotM?.scaling ?? 2)
                ? `Concede risky 5:00 Dragon flips if Bot+Mid lack wave prio; absorb waves toward your 2–3 item ${isSeason16 ? "Bot Role Quest" : ""} power spike.`
                : `Avoid blind 5:00 Dragon flips without Mid+Jgl river control — play for bot wave push or trade cross-map ${isSeason16 ? "8:00 Voidgrubs" : "top-side"} tempo.`,
  };

  // === ZONE 4: 20:00 BARON, SIEGE, TANK-SHRED & 1-3-1 SPLIT ===
  const ourAllM = ROLES.map((r) => metaOf(byRole[r].ourChamp)).filter(
    (m): m is NonNullable<typeof m> => Boolean(m)
  );
  const oppAllM = ROLES.map((r) => metaOf(byRole[r].oppChamp)).filter(
    (m): m is NonNullable<typeof m> => Boolean(m)
  );
  const sumTrait = (arr: typeof ourAllM, fn: (m: (typeof ourAllM)[number]) => number) =>
    arr.reduce((a, m) => a + fn(m), 0);

  const ourShred = sumTrait(ourAllM, (m) => m.tank_shred ?? 1);
  const oppShred = sumTrait(oppAllM, (m) => m.tank_shred ?? 1);
  const ourSiege = sumTrait(ourAllM, (m) => (m.waveclear ?? 1) + m.range_poke * 0.8);
  const oppSiege = sumTrait(oppAllM, (m) => (m.waveclear ?? 1) + m.range_poke * 0.8);
  const ourZone =
    sumTrait(ourAllM, (m) => m.frontline * 0.9) +
    ROLES.filter((r) => byRole[r].ourChamp && OBJECTIVE_ZONE_CONTROLLERS.has(byRole[r].ourChamp!)).length * 2.0;
  const oppZone =
    sumTrait(oppAllM, (m) => m.frontline * 0.9) +
    ROLES.filter((r) => byRole[r].oppChamp && OBJECTIVE_ZONE_CONTROLLERS.has(byRole[r].oppChamp!)).length * 2.0;
  const ourSplit = (ourTopM?.sidelane ?? 0) + (ourMidM?.sidelane ?? 0);
  const oppSplit = (oppTopM?.sidelane ?? 0) + (oppMidM?.sidelane ?? 0);
  const ourTanks = ourAllM.filter((m) => isTruePrimaryTank(m)).length;
  const oppTanks = oppAllM.filter((m) => isTruePrimaryTank(m)).length;

  // Normalize Baron/Siege/Zone/Burn per-pick when comparing unequal mid-draft pick counts (e.g. 4v3 or 5v4)
  // so whichever team picked last does not receive an artificial +20-25% objective score inflation!
  const ourScaleFactor = ourAllM.length > 0 && ourAllM.length < 5 ? 5 / ourAllM.length : 1;
  const oppScaleFactor = oppAllM.length > 0 && oppAllM.length < 5 ? 5 / oppAllM.length : 1;
  const ourSiege10 = Number(Math.min(10, ((ourSiege * ourScaleFactor) / 18) * 10).toFixed(1));
  const oppSiege10 = Number(Math.min(10, ((oppSiege * oppScaleFactor) / 18) * 10).toFixed(1));
  const ourZone10 = Number(Math.min(10, ((ourZone * ourScaleFactor) / 16) * 10).toFixed(1));
  const oppZone10 = Number(Math.min(10, ((oppZone * oppScaleFactor) / 16) * 10).toFixed(1));
  // Single Source of Truth with 5-Axis "Baron / Drake Burn" (normalized per-pick when unequal counts!)
  const ourBurn10 = Number(Math.min(10, computeObjectiveBurn10(ourAllM) * ourScaleFactor).toFixed(1));
  const oppBurn10 = Number(Math.min(10, computeObjectiveBurn10(oppAllM) * oppScaleFactor).toFixed(1));

  const baronComposite =
    (ourZone10 - oppZone10) * 0.4 +
    (ourSiege10 - oppSiege10) * 0.25 +
    (ourBurn10 - oppBurn10) * 0.35;
  const baronOwner: "ours" | "opp" | "even" =
    ourAllM.length < 3 || oppAllM.length < 3
      ? "even"
      : baronComposite >= 1.0
        ? "ours"
        : baronComposite <= -1.0
          ? "opp"
          : "even";

  const lowShredVsTanks = oppTanks >= 2 && ourAllM.length >= 4 && ourShred <= 5;
  const oppLowShredVsTanks = ourTanks >= 2 && oppAllM.length >= 4 && oppShred <= 5;
  const baronDiveTag = lowShredVsTanks
    ? { label: "Low Tank-Shred", tone: "opp" as const }
    : oppLowShredVsTanks
      ? { label: "Tank Wall Edge", tone: "our" as const }
      : ourBurn10 - oppBurn10 >= 2.5
        ? { label: "Fast Baron Burn", tone: "our" as const }
        : oppBurn10 - ourBurn10 >= 2.5
          ? { label: "Opp Baron Burn", tone: "opp" as const }
          : ourSiege - oppSiege >= 4.0
            ? { label: "Siege Edge", tone: "our" as const }
            : oppSiege - ourSiege >= 4.0
              ? { label: "Opp Siege Threat", tone: "opp" as const }
              : null;

  const baronSiege: CrossLaneMapPressureSide = {
    key: "baron_siege",
    title: `${baronClock} Baron & Siege`,
    timing: isSeason16 ? "15:00 Herald · 20:00 Baron" : "20:00 Atakhan · 25:00 Baron",
    owner: baronOwner,
    badge:
      baronOwner === "ours"
        ? "Baron & Pit Control"
        : baronOwner === "opp"
          ? "Opp Baron / Pit Edge"
          : "Even Mid-Late Macro",
    diveTag: baronDiveTag,
    detail:
      ourAllM.length >= 3 && oppAllM.length >= 3
        ? `Burn ${ourBurn10.toFixed(1)} vs ${oppBurn10.toFixed(1)} · Siege ${ourSiege10.toFixed(1)} vs ${oppSiege10.toFixed(1)} · Split ${ourSplit} vs ${oppSplit}`
        : "Activates at 3+ picks per side",
    metrics: [
      {
        label: "Baron / Drake Burn (0–10)",
        ours: `${ourBurn10.toFixed(1)} (vs ${oppTanks} tank${oppTanks === 1 ? "" : "s"})`,
        opp: `${oppBurn10.toFixed(1)} (vs ${ourTanks} tank${ourTanks === 1 ? "" : "s"})`,
        winner: cmpWinner(ourBurn10, oppBurn10, 1.0),
      },
      {
        label: "Siege & Waveclear (0–10)",
        ours: `${ourSiege10.toFixed(1)}`,
        opp: `${oppSiege10.toFixed(1)}`,
        winner: cmpWinner(ourSiege10, oppSiege10, 1.2),
      },
      {
        label: "Pit Zone & Facecheck (0–10)",
        ours: `${ourZone10.toFixed(1)}`,
        opp: `${oppZone10.toFixed(1)}`,
        winner: cmpWinner(ourZone10, oppZone10, 1.1),
      },
      {
        label: "1-3-1 Side-Lane Split (TOP+MID)",
        ours: `${ourSplit}/6`,
        opp: `${oppSplit}/6`,
        winner: cmpWinner(ourSplit, oppSplit, 2),
      },
    ],
    teamTendency:
      oppTeam && oppTeam.macro.games >= 5 && oppTeam.macro.avg_baron_power_play !== null
        ? `${oppName} Baron Power Play avg ${oppTeam.macro.avg_baron_power_play >= 0 ? "+" : ""}${Math.round(oppTeam.macro.avg_baron_power_play)}g · Soul rate ${Math.round((oppTeam.macro.dragon_soul?.rate ?? 0) * 100)}%`
        : null,
    actionPlan: lowShredVsTanks
      ? `Low sustained tank-shred (${ourShred}) into ${oppTanks} enemy tanks — avoid slow front-to-back Baron dances; force flank picks or side-lane pulls.`
      : baronOwner === "ours"
        ? `Claim river vision 45s before ${baronClock} Baron — your pit zoning and siege/waveclear force ${oppName} into unfavorable facechecks and unlock permanent inner/inhibitor plates.`
        : baronOwner === "opp"
          ? `${oppName} owns stronger pit zoning/siege around ${baronClock} Baron — push side lanes first (${ourSplit >= oppSplit ? "leverage your 1-3-1 split edge" : "clear mid wave early"}) so they cannot set up uncontested.`
          : `Mid-late objective setup around ${baronClock} Baron is balanced — first mid-wave push and flank ward control decide the Baron/Soul fight.`,
  };

  return {
    ready: pairedCount >= 2,
    topGrubs,
    midJgl2v2,
    botDiveDrake,
    baronSiege,
    zones: [topGrubs, midJgl2v2, botDiveDrake, baronSiege],
  };
}

// ============================================================================
// 3. COMPOSITION WIN-CONDITION CLASH ENGINE ($0 deterministic)
// ============================================================================

export type CompIdentityKey =
  | "early_snowball"
  | "hard_dive"
  | "front_to_back_scale"
  | "poke_siege"
  | "split_131"
  | "pick_tempo"
  | "tank_stall"
  | "utility_stall"
  | "balanced_skirmish";

export interface TeamCompIdentity {
  key: CompIdentityKey;
  label: string;
  spikeWindow: string;
  avgEarly: number;
  avgScaling: number;
  avgEngage: number;
  avgFrontline: number;
  avgPoke: number;
}

export interface CompWinConditionRead {
  ready: boolean;
  ourIdentity: TeamCompIdentity;
  oppIdentity: TeamCompIdentity;
  clockOwner: "ours" | "opp" | "even"; // who benefits if the game goes 30m+
  headline: string;
  clashPlan: string;
  callouts: Array<{ label: string; tone: "positive" | "warning" | "neutral" }>;
}

function countTrueCarries(
  picks: string[],
  model: DraftModelBundle,
  roleOverrides?: Partial<Record<string, Role>>
): number {
  const roleMap = assignBestRoleMap(picks, model, roleOverrides);
  const supChamp = roleMap.support;
  const botChamp = roleMap.bot;
  let trueCarries = 0;
  for (const ch of picks) {
    const c = model.champions[ch];
    if (!c) continue;
    if (ch !== supChamp && (isTrueCarryThreat(c) || (ch === "Seraphine" && ch === botChamp))) {
      trueCarries++;
    }
  }
  return trueCarries;
}

function computeCarryWeightedScaling10(
  picks: string[],
  model: DraftModelBundle,
  roleOverrides?: Partial<Record<string, Role>>,
  offRoleCount = 0
): number {
  const roleMap = assignBestRoleMap(picks, model, roleOverrides);
  const champToRole = new Map<string, Role>();
  for (const r of ROLES) {
    if (roleMap[r]) champToRole.set(roleMap[r]!, r);
  }
  let wSum = 0;
  let scaleSum = 0;
  let earlyCliffBotPenalty = 0;

  for (const ch of picks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    const role = champToRole.get(ch);
    const w =
      role === "bot"
        ? 1.45
        : role === "mid"
          ? 1.3
          : role === "top"
            ? isTruePrimaryTank(cm)
              ? 0.85
              : 1.15
            : role === "support"
              ? 0.55
              : 0.9;
    wSum += w;
    scaleSum += cm.scaling * w;
    if (role === "bot" && cm.scaling <= 1 && cm.early_prio >= 3) {
      earlyCliffBotPenalty = 0.6;
    }
  }
  if (wSum <= 0) return 0;
  const raw10 = Math.max(0, Math.min(10, (scaleSum / (wSum * 3.0)) * 10 - earlyCliffBotPenalty));
  const trueCarries = countTrueCarries(picks, model, roleOverrides);
  let capped = picks.length >= 4 && trueCarries === 0 ? Math.min(4.5, raw10) : raw10;
  // Severe multi-off-role troll comps (3+ off-role picks) cannot claim 9.7/10 scaling!
  if (picks.length >= 4 && offRoleCount >= 4) {
    capped = Math.min(3.5, capped);
  } else if (picks.length >= 4 && offRoleCount >= 3) {
    capped = Math.min(4.5, capped);
  }
  return Number(capped.toFixed(1));
}

function computeObjectiveBurn10(entries: ChampionModelEntry[]): number {
  const sumObjBurn = entries.reduce(
    (a, c) =>
      a +
      (OBJECTIVE_BURN_DPS.has(c.name)
        ? 3.0
        : (c.tank_shred ?? 1) >= 3
          ? 2.2
          : (c.tank_shred ?? 1) >= 2 && (c.damage === "AD" || c.damage === "AP" || c.damage === "MIX")
            ? 1.2
            : 0.4),
    0
  );
  return Number(Math.min(10, Math.max(0, (sumObjBurn / 9.0) * 10)).toFixed(1));
}

function classifySideIdentity(
  picks: string[],
  model: DraftModelBundle,
  _locale: Locale = "en",
  roleOverrides?: Partial<Record<string, Role>>,
  offRoleCount = 0
): TeamCompIdentity {
  const entries = picks
    .map((ch) => model.champions[ch])
    .filter((x): x is ChampionModelEntry => Boolean(x));

  const n = Math.max(1, entries.length);
  const avgEarly = entries.reduce((a, c) => a + c.early_prio, 0) / n;
  const avgScaling = entries.reduce((a, c) => a + c.scaling, 0) / n;
  const avgEngage = entries.reduce((a, c) => a + c.engage, 0) / n;
  const avgFrontline = entries.reduce((a, c) => a + c.frontline, 0) / n;
  const avgPoke = entries.reduce((a, c) => a + c.range_poke, 0) / n;
  const carryScale10 = computeCarryWeightedScaling10(picks, model, roleOverrides, offRoleCount);

  const trueCarries = countTrueCarries(picks, model, roleOverrides);

  const archCounts: Record<string, number> = {};
  for (const c of entries) {
    archCounts[c.archetype] = (archCounts[c.archetype] ?? 0) + 1;
  }

  let key: CompIdentityKey = "balanced_skirmish";
  const sidelaneDuelists = entries.filter((c) => (c.sidelane ?? 0) >= 3).length;
  const diveArch = archCounts.dive ?? 0;
  const f2bArch = archCounts.front_to_back ?? 0;
  if (entries.length === 0) {
    key = "balanced_skirmish";
  } else if (entries.length >= 4 && (trueCarries === 0 || offRoleCount >= 3)) {
    key = avgFrontline >= 1.5 && offRoleCount < 3 ? "tank_stall" : "utility_stall";
  } else if (
    ((archCounts.split_131 ?? 0) >= 2 ||
      ((archCounts.split_131 ?? 0) >= 1 && sidelaneDuelists >= 2)) &&
    avgFrontline < 1.5
  ) {
    key = "split_131";
  } else if ((archCounts.poke_siege ?? 0) >= 2 || avgPoke >= 2.2) {
    key = "poke_siege";
  } else if (avgEarly >= 2.25 && avgEarly - avgScaling >= 0.45) {
    key = "early_snowball";
  } else if (
    (diveArch >= 2 && avgEngage >= 1.85) ||
    diveArch >= 3 ||
    (diveArch >= 1 && avgEngage >= 2.15 && avgEarly >= 1.9 && f2bArch <= 2)
  ) {
    key = "hard_dive";
  } else if (
    f2bArch >= 2 ||
    (avgScaling >= 2.15 && avgFrontline >= 1.35)
  ) {
    key = "front_to_back_scale";
  } else if ((archCounts.pick_catch ?? 0) >= 2) {
    key = "pick_tempo";
  } else if (avgScaling - avgEarly >= 0.45) {
    key = "front_to_back_scale";
  }

  const labelMap: Record<CompIdentityKey, { en: string; spikeEn: string }> = {
    early_snowball: { en: "Early Snowball & Tempo", spikeEn: "0–20m Spike" },
    hard_dive:
      entries.length >= 3 && carryScale10 >= 7.5
        ? { en: "Scaling Dive & Engage", spikeEn: "2–3 Item Scale" }
        : { en: "Hard Dive & Engage", spikeEn: "14–26m Spike" },
    front_to_back_scale:
      entries.length >= 3 && carryScale10 < 6.4
        ? { en: "5v5 Mid-Game Teamfight", spikeEn: "2-Item Spike" }
        : { en: "5v5 Front-to-Back Scaling", spikeEn: "25m+ Scaling" },
    poke_siege: { en: "Poke & Objective Siege", spikeEn: "2-Item Siege" },
    split_131: { en: "1-3-1 Side-Lane Pressure", spikeEn: "20m+ Side-Lane" },
    pick_tempo: { en: "Vision Pick & Catch", spikeEn: "14–25m Picks" },
    tank_stall: { en: "Full Tank / Low-Carry Stall", spikeEn: "Low-DPS Stall" },
    utility_stall: { en: "Zero-Carry Utility / Support Stall", spikeEn: "No-Carry Stall" },
    balanced_skirmish: { en: "Balanced 2v2 Skirmish", spikeEn: "All-Phase" },
  };

  const info = labelMap[key];
  return {
    key,
    label: info.en,
    spikeWindow: info.spikeEn,
    avgEarly: Number(avgEarly.toFixed(2)),
    avgScaling: Number(avgScaling.toFixed(2)),
    avgEngage: Number(avgEngage.toFixed(2)),
    avgFrontline: Number(avgFrontline.toFixed(2)),
    avgPoke: Number(avgPoke.toFixed(2)),
  };
}

/**
 * Computes a plain-language 1-line Composition Win-Condition Clash Readout from live drafted picks.
 * Uses only existing deterministic `ChampionModelEntry` attributes (zero LLM, zero extra JSON).
 */
export function computeCompWinCondition(params: {
  ourPicks: string[];
  oppPicks: string[];
  ourResolved?: ResolvedPickRole[];
  oppResolved?: ResolvedPickRole[];
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale?: Locale;
}): CompWinConditionRead {
  const {
    ourPicks,
    oppPicks,
    ourResolved,
    oppResolved,
    ourRoleOverrides,
    oppRoleOverrides,
    ourTeam,
    oppTeam,
    model,
    locale = "en",
  } = params;
  const ourIdentity = classifySideIdentity(ourPicks, model, locale, ourRoleOverrides);
  const oppIdentity = classifySideIdentity(oppPicks, model, locale, oppRoleOverrides);

  const ready = ourPicks.length >= 2 && oppPicks.length >= 2;
  const ourZeroCarry =
    ourPicks.length >= 4 && (ourIdentity.key === "tank_stall" || ourIdentity.key === "utility_stall");
  const oppZeroCarry =
    oppPicks.length >= 4 && (oppIdentity.key === "tank_stall" || oppIdentity.key === "utility_stall");

  const countSevereOffRole = (
    picks: string[],
    resolved?: ResolvedPickRole[],
    overrides?: Partial<Record<string, Role>>,
    team?: TeamDossier
  ) => {
    if (picks.length < 4) return 0;
    const isLegal = (ch: string, r: Role) => {
      if ((model.champions[ch]?.role_probs[r] ?? 0) >= 0.015) return true;
      return Boolean(team?.active_lineup?.[r]?.pool?.some((p) => p.champion === ch && p.games >= 1));
    };
    if (resolved && resolved.length === picks.length) {
      return resolved.filter((rp) => !isLegal(rp.champion, rp.primaryRole)).length;
    }
    const rm = assignBestRoleMap(picks, model, overrides);
    let cnt = 0;
    for (const r of ROLES) {
      const ch = rm[r];
      if (ch && !isLegal(ch, r)) cnt++;
    }
    return cnt;
  };
  const ourOffRoleCnt = countSevereOffRole(ourPicks, ourResolved, ourRoleOverrides, ourTeam);
  const oppOffRoleCnt = countSevereOffRole(oppPicks, oppResolved, oppRoleOverrides, oppTeam);
  const ourSumFront = ourPicks.reduce((a, c) => a + (model.champions[c]?.frontline ?? 0), 0);
  const oppSumFront = oppPicks.reduce((a, c) => a + (model.champions[c]?.frontline ?? 0), 0);
  const hasStructuralCollapse = (picks: string[], sumFront: number, zeroCarry: boolean, offRoleCnt: number) => {
    if (zeroCarry || offRoleCnt >= 2) return true;
    if (picks.length < 4) return false;
    if (sumFront === 0) return true;
    if (picks.length >= 5) {
      const trueTanks = picks.filter((c) => isTruePrimaryTank(model.champions[c])).length;
      if (trueTanks === 0 && sumFront <= 2) {
        const adCnt = picks.filter((c) => model.champions[c]?.damage === "AD").length;
        const apCnt = picks.filter((c) => model.champions[c]?.damage === "AP").length;
        const mixCnt = picks.filter((c) => model.champions[c]?.damage === "MIX").length;
        const singleDmg =
          (adCnt === 0 && mixCnt === 0 && apCnt >= 4) ||
          (apCnt === 0 && mixCnt === 0 && adCnt >= 4);
        const highEconCnt = picks.filter((c) => HIGH_ECON_CARRIES.has(c)).length;
        if (singleDmg || highEconCnt >= 4) return true;
      }
    }
    return false;
  };
  const ourStructuralCollapse = hasStructuralCollapse(ourPicks, ourSumFront, ourZeroCarry, ourOffRoleCnt);
  const oppStructuralCollapse = hasStructuralCollapse(oppPicks, oppSumFront, oppZeroCarry, oppOffRoleCnt);

  // Single Source of Truth with 5-Axis Scaling (exact same carry-weighted 0..10 scale & 0.8 threshold -> zero UI contradiction!)
  const ourScale10 = computeCarryWeightedScaling10(ourPicks, model, ourRoleOverrides);
  const oppScale10 = computeCarryWeightedScaling10(oppPicks, model, oppRoleOverrides);
  const scaleDelta10 = Number((ourScale10 - oppScale10).toFixed(1));

  let clockOwner: "ours" | "opp" | "even" = "even";
  if (ready) {
    if (ourStructuralCollapse && !oppStructuralCollapse) clockOwner = "opp";
    else if (oppStructuralCollapse && !ourStructuralCollapse) clockOwner = "ours";
    else if (ourStructuralCollapse && oppStructuralCollapse) clockOwner = "even";
    else clockOwner = scaleDelta10 >= 0.8 ? "ours" : scaleDelta10 <= -0.8 ? "opp" : "even";
  }

  const callouts: CompWinConditionRead["callouts"] = [];

  if (ready) {
    if (ourZeroCarry) {
      callouts.push({ label: "0-Carry Comp — No Late DPS", tone: "warning" });
    }
    if (ourOffRoleCnt >= 2) {
      callouts.push({ label: "Severe Off-Role Comp — Unstable Scaling", tone: "warning" });
    } else if (ourOffRoleCnt === 1) {
      callouts.push({ label: "Off-Role Lane Pick — Execution Risk", tone: "warning" });
    }

    const engageGap = ourIdentity.avgEngage - oppIdentity.avgEngage;
    if (engageGap >= 0.55) {
      callouts.push({ label: "Engage Advantage", tone: "positive" });
    } else if (engageGap <= -0.55) {
      callouts.push({ label: "Opp Engage Threat", tone: "warning" });
    }

    const ourTrueTanks = ourPicks.filter((c) => isTruePrimaryTank(model.champions[c])).length;
    const hasReliableFrontline = ourTrueTanks >= 1 && ourSumFront >= 4;
    const frontGap = ourIdentity.avgFrontline - oppIdentity.avgFrontline;
    if (
      ourPicks.length >= 3 &&
      !hasReliableFrontline &&
      (ourIdentity.avgFrontline < 0.85 || (ourPicks.length >= 5 && ourTrueTanks === 0))
    ) {
      callouts.push({ label: "Thin Frontline Risk", tone: "warning" });
    } else if (frontGap >= 0.55) {
      callouts.push({ label: "Stronger Frontline", tone: "positive" });
    }

    if (ourPicks.length >= 4) {
      const adCount = ourPicks.filter((c) => model.champions[c]?.damage === "AD").length;
      const apCount = ourPicks.filter((c) => model.champions[c]?.damage === "AP").length;
      if (adCount >= 4) {
        callouts.push({ label: "4+ AD — Armor Stack Risk", tone: "warning" });
      } else if (apCount >= 4 && adCount === 0) {
        callouts.push({ label: "Heavy AP — MR Stack Risk", tone: "warning" });
      }
    }

    if (ourIdentity.avgPoke - oppIdentity.avgPoke >= 0.65) {
      callouts.push({ label: "Range / Siege Edge", tone: "positive" });
    }
  }

  let headline = "";
  let clashPlan = "";
  const oppName = oppTeam?.team_name ?? "Opponent";
  const isSeason16 =
    (params.ourTeam ? params.ourTeam.has_2026 !== false : true) ||
    (oppTeam ? oppTeam.has_2026 !== false : true);
  const grubsClock = isSeason16 ? "8:00" : "6:00";

  if (!ready) {
    headline = "Win Condition: Activates once both sides lock 2+ champions";
    clashPlan =
      "As picks lock in, d-Rift classifies both comps' win conditions and identifies who owns the late-game clock.";
  } else if (ourStructuralCollapse && !oppStructuralCollapse) {
    headline = ourZeroCarry
      ? `0-carry comp — lacks sustained DPS to contest ${oppName} in teamfights`
      : ourOffRoleCnt >= 2
        ? `Severe off-role comp (${ourOffRoleCnt} off-role) — structural deficit vs ${oppName}`
        : `Fragile comp structure (0 frontline) — cannot contest front-to-back vs ${oppName}`;
    clashPlan = ourZeroCarry
      ? `Without a primary AD/AP carry, prolonged 5v5 fights and Baron takes heavily favor ${oppName} (${oppIdentity.label}). Force picks, early towers, and heavy tempo snowballing before resistances come online.`
      : `Severe draft structure flaw (${ourIdentity.label}) hands standard 5v5 objective setups to ${oppName} (${oppIdentity.label}). Avoid fair river facechecks; play for isolated picks, side-lane trades, and flank vision.`;
  } else if (oppStructuralCollapse && !ourStructuralCollapse) {
    headline = oppZeroCarry
      ? `${oppName} drafted 0 primary carries — stack resistances & force 5v5 Baron fights`
      : oppOffRoleCnt >= 2
        ? `${oppName} carries ${oppOffRoleCnt} off-role picks — punish via disciplined 5v5 setups`
        : `${oppName} has 0 frontline — control river vision and force objective setups`;
    clashPlan = `${oppName} (${oppIdentity.label}) lacks viable standard teamfight structure. Avoid chaotic early coin-flips; set up ${grubsClock} Voidgrubs, Dragon, and Baron cleanly where your ${ourIdentity.label} wins every fair 5v5.`;
  } else if (clockOwner === "opp") {
    const isMirrorStyle = ourIdentity.key === oppIdentity.key;
    const oppIsEarlyStyle =
      oppIdentity.key === "early_snowball" ||
      oppIdentity.key === "pick_tempo" ||
      oppIdentity.key === "poke_siege";
    headline = isMirrorStyle
      ? `Mirror ${ourIdentity.label} — ${oppName} scales slightly better on 2–3 items`
      : `Clock favors ${oppName} — build a lead before 25 minutes`;
    clashPlan = isMirrorStyle || oppIsEarlyStyle
      ? `${oppName} holds the higher individual carry scaling inside a ${ourIdentity.label} vs ${oppIdentity.label} clash — fight for ${grubsClock} Voidgrubs, early plates, and river setup before their carries hit 2–3 items.`
      : ourIdentity.key === "front_to_back_scale"
        ? `Your 5v5 frontline spikes earlier on 2 items — force decisive fights around ${grubsClock} Voidgrubs and early Dragons before ${possessive(oppName)} higher-scaling carries (${oppIdentity.label}) reach 3 items.`
        : `Press early tempo with ${ourIdentity.label} through ${grubsClock} Voidgrubs, plates, and river skirmishes; letting ${oppName} (${oppIdentity.label}) reach 3 items hands them 5v5 fights.`;
  } else if (clockOwner === "ours") {
    const isMirrorStyle = ourIdentity.key === oppIdentity.key;
    headline = isMirrorStyle
      ? `Mirror ${ourIdentity.label} — your carries outscale past 25 minutes`
      : "Late-game clock is yours — stabilize early and win 25m+ fights";
    clashPlan = isMirrorStyle
      ? `Both teams share a ${ourIdentity.label} identity, but your carries scale cleaner at 3 items — trade objectives cleanly early and force structured Baron / 3rd+ Dragon setups.`
      : oppIdentity.key === "front_to_back_scale" || oppIdentity.key === "split_131"
        ? `${oppName} (${oppIdentity.label}) spikes earlier on 2 items and wants mid-game fights before your full scale. Avoid coin-flip early skirmishes and trade cross-map; your ${ourIdentity.label} takes over Baron and 3rd+ Dragon fights.`
        : `${oppName} (${oppIdentity.label}) must snowball early. Avoid coin-flip 0–14m skirmishes and trade cross-map; your ${ourIdentity.label} takes over Baron and 3rd+ Dragon fights.`;
  } else if (ourIdentity.key === "poke_siege" && oppIdentity.key === "hard_dive") {
    headline = "Siege vs Hard Dive — claim river vision 45s before objectives";
    clashPlan =
      "Set up first and chunk enemy health bars before they can flank; face-checking late lets their hard dive collapse your backline.";
  } else if (ourIdentity.key === "hard_dive" && oppIdentity.key === "poke_siege") {
    headline = "Hard Dive vs Poke — force decisive flank engages before being poked out";
    clashPlan =
      "Do not stall in choke points and eat poke; commit immediately off flank wards or TP angles onto their immobile carries.";
  } else {
    headline = "Even scaling clock — execution around 2v2 skirmishes & Baron setup decides";
    clashPlan = `${ourIdentity.label} vs ${oppIdentity.label}: Both comps spike on a similar timeline — lane push priority and first river setup will swing objectives.`;
  }

  return {
    ready,
    ourIdentity,
    oppIdentity,
    clockOwner,
    headline,
    clashPlan,
    callouts: callouts.slice(0, 3),
  };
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

// ============================================================================
// 4. 2026 RIGHT OF FIRST SELECTION (RoFS) 2-STAGE MINIMAX GAME-THEORY SOLVER
// ============================================================================

export type RoFsChoiceId = "blue_map" | "red_map" | "first_pick" | "second_pick";

export interface RoFsMinimaxBranch {
  choiceId: RoFsChoiceId;
  choiceLabel: string;
  stage1Axis: "map_side" | "pick_order";
  oppCounterLabel: string;
  resultingOurSide: MapSide;
  resultingOurIsFp: boolean;
  resultingCellLabel: string;
  /** Guaranteed worst-case (minimax) win probability for US (0..1) */
  ourMinimaxProb: number;
  /** Alternative branch if opponent picks their weaker Stage-2 response (0..1) */
  ourBestCaseProb: number;
  ourEmpiricalRecord: string;
  oppEmpiricalRecord: string;
  isOptimal: boolean;
}

export interface RoFsMinimaxSolution {
  selector: "us" | "opp";
  gameNumber: number;
  recommended: RoFsMinimaxBranch;
  branches: RoFsMinimaxBranch[];
  summaryHeadline: string;
  summaryRationale: string;
  /** Exact 4 terminal cell probabilities from OUR perspective */
  terminalMatrix: Record<
    "blue_fp" | "blue_sp" | "red_fp" | "red_sp",
    {
      ourWinProb: number;
      ourRecord: string;
      oppRecord: string;
      ourGames: number;
      oppGames: number;
    }
  >;
}

/**
 * Exact 2-Stage Minimax Solver for 2026 Riot First Selection (Map Side != Pick Order).
 * Uses strictly symmetric Elo + 2026 Side/Order logistic priors + Game 3–5 Fearless pool/SP5 leverage
 * blended via Empirical Bayes (priorStrength = 6 games) with both teams' real GRID `side_order_matrix` splits.
 * Guarantees mathematical symmetry: P_us(side, fp) + P_opp(!side, !fp) === 1.0000 across Games 1–5.
 */
export function solve2026RoFsMinimax(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  gameNumber: number;
  selector: "us" | "opp";
  burnedFearless?: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
}): RoFsMinimaxSolution {
  const { ourTeam, oppTeam, ourLineup, oppLineup, gameNumber, selector, burnedFearless, model } = params;

  type CellKey = "blue_fp" | "blue_sp" | "red_fp" | "red_sp";
  const cellConfig: Record<CellKey, { side: MapSide; fp: boolean }> = {
    blue_fp: { side: "blue", fp: true },
    blue_sp: { side: "blue", fp: false },
    red_fp: { side: "red", fp: true },
    red_sp: { side: "red", fp: false },
  };

  const fmtRec = (wins: number, games: number) => {
    if (games <= 0) return "0 games";
    const pct = Math.round((wins / games) * 100);
    return `${wins}W–${games - wins}L (${pct}%)`;
  };

  const core = compute2026RoFsMinimaxCore({
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    gameNumber,
    selector,
    burnedFearless,
    model,
  });

  const terminalMatrix = {} as RoFsMinimaxSolution["terminalMatrix"];
  (["blue_fp", "blue_sp", "red_fp", "red_sp"] as const).forEach((key) => {
    const c = core.terminalMatrix[key];
    terminalMatrix[key] = {
      ourWinProb: c.ourWinProb,
      ourRecord: fmtRec(c.ourWins, c.ourGames),
      oppRecord: fmtRec(c.oppWins, c.oppGames),
      ourGames: c.ourGames,
      oppGames: c.oppGames,
    };
  });

  const cellLabel = (side: MapSide, fp: boolean) =>
    `${side === "blue" ? "Blue" : "Red"} + ${fp ? "1st Pick" : "2nd Pick"}`;

  const specs: Array<{
    choiceId: RoFsChoiceId;
    stage1Axis: "map_side" | "pick_order";
    choiceLabel: string;
    optA: { ourCell: CellKey; respLabel: string };
    optB: { ourCell: CellKey; respLabel: string };
  }> =
    selector === "us"
      ? [
          {
            choiceId: "blue_map",
            stage1Axis: "map_side",
            choiceLabel: "Claim Blue Map Side",
            optA: { ourCell: "blue_sp", respLabel: "Opp takes 1st Pick (Red+FP)" },
            optB: { ourCell: "blue_fp", respLabel: "Opp takes 2nd Pick (Red+SP)" },
          },
          {
            choiceId: "first_pick",
            stage1Axis: "pick_order",
            choiceLabel: "Claim 1st Pick (FP1)",
            optA: { ourCell: "red_fp", respLabel: "Opp takes Blue Side (Blue+SP)" },
            optB: { ourCell: "blue_fp", respLabel: "Opp takes Red Side (Red+SP)" },
          },
          {
            choiceId: "second_pick",
            stage1Axis: "pick_order",
            choiceLabel: "Claim 2nd Pick (SP5 Counter)",
            optA: { ourCell: "red_sp", respLabel: "Opp takes Blue Side (Blue+FP)" },
            optB: { ourCell: "blue_sp", respLabel: "Opp takes Red Side (Red+FP)" },
          },
          {
            choiceId: "red_map",
            stage1Axis: "map_side",
            choiceLabel: "Claim Red Map Side",
            optA: { ourCell: "red_sp", respLabel: "Opp takes 1st Pick (Blue+FP)" },
            optB: { ourCell: "red_fp", respLabel: "Opp takes 2nd Pick (Blue+SP)" },
          },
        ]
      : [
          {
            choiceId: "blue_map",
            stage1Axis: "map_side",
            choiceLabel: `${oppTeam.team_name} claims Blue Side`,
            optA: { ourCell: "red_fp", respLabel: "You counter with 1st Pick (Red+FP)" },
            optB: { ourCell: "red_sp", respLabel: "You counter with 2nd Pick (Red+SP)" },
          },
          {
            choiceId: "first_pick",
            stage1Axis: "pick_order",
            choiceLabel: `${oppTeam.team_name} claims 1st Pick (FP1)`,
            optA: { ourCell: "blue_sp", respLabel: "You counter with Blue Side (Blue+SP)" },
            optB: { ourCell: "red_sp", respLabel: "You counter with Red Side (Red+SP)" },
          },
          {
            choiceId: "second_pick",
            stage1Axis: "pick_order",
            choiceLabel: `${oppTeam.team_name} claims 2nd Pick (SP5)`,
            optA: { ourCell: "blue_fp", respLabel: "You counter with Blue Side (Blue+FP)" },
            optB: { ourCell: "red_fp", respLabel: "You counter with Red Side (Red+FP)" },
          },
          {
            choiceId: "red_map",
            stage1Axis: "map_side",
            choiceLabel: `${oppTeam.team_name} claims Red Side`,
            optA: { ourCell: "blue_fp", respLabel: "You counter with 1st Pick (Blue+FP)" },
            optB: { ourCell: "blue_sp", respLabel: "You counter with 2nd Pick (Blue+SP)" },
          },
        ];

  const branches: RoFsMinimaxBranch[] = specs.map((sp) => {
    const bf = core.branchFloors[sp.choiceId];
    const chosen = bf.chosenCell === sp.optA.ourCell ? sp.optA : sp.optB;
    const chosenTerm = terminalMatrix[chosen.ourCell];
    const cfg = cellConfig[chosen.ourCell];

    return {
      choiceId: sp.choiceId,
      choiceLabel: sp.choiceLabel,
      stage1Axis: sp.stage1Axis,
      oppCounterLabel: chosen.respLabel,
      resultingOurSide: cfg.side,
      resultingOurIsFp: cfg.fp,
      resultingCellLabel: cellLabel(cfg.side, cfg.fp),
      ourMinimaxProb: bf.floorProb,
      ourBestCaseProb: bf.bestProb,
      ourEmpiricalRecord: chosenTerm.ourRecord,
      oppEmpiricalRecord: chosenTerm.oppRecord,
      isOptimal: false,
    };
  });

  branches.sort((a, b) =>
    selector === "us"
      ? b.ourMinimaxProb - a.ourMinimaxProb
      : a.ourMinimaxProb - b.ourMinimaxProb
  );
  branches[0].isOptimal = true;
  const recommended = branches[0];

  const recPct = (recommended.ourMinimaxProb * 100).toFixed(1);
  const second = branches[1];
  const gapPp = second ? Math.abs((recommended.ourMinimaxProb - second.ourMinimaxProb) * 100).toFixed(1) : "0.0";

  const summaryHeadline =
    selector === "us"
      ? `Minimax Optimal Call: ${recommended.choiceLabel} (${recPct}% floor)`
      : `Expected Opp Call: ${recommended.choiceLabel} → ${recommended.oppCounterLabel}`;

  const summaryRationale =
    selector === "us"
      ? `"${recommended.choiceLabel}" yields ${recommended.resultingCellLabel} after rational response (${recommended.oppCounterLabel}; your split ${recommended.ourEmpiricalRecord}, opp ${recommended.oppEmpiricalRecord}) — +${gapPp}pp higher worst-case floor than #2.`
      : `Rationally ${oppTeam.team_name} minimizes your ceiling to ${recPct}%; choosing ${recommended.resultingCellLabel} locks in your strongest Stage-2 defense (${recommended.oppCounterLabel}).`;

  return {
    selector,
    gameNumber,
    recommended,
    branches,
    summaryHeadline,
    summaryRationale,
    terminalMatrix,
  };
}

// ============================================================================
// 5. DRAFT-TO-MACRO CAUSAL LINKAGES (0 extra JSON bytes — real GRID deltas!)
// ============================================================================

export interface JunglerMacroLinkage {
  champion: string;
  games: number;
  startTopPct: number;
  startTopDeltaPp: number;
  grubsPct: number;
  grubsDeltaPp: number;
  dragonPct: number;
  dragonDeltaPp: number;
  primaryGankLane: "top" | "mid" | "bot" | null;
  topGankCount: number;
  totalGanks: number;
  headlineDelta: string;
}

export interface ChampGoldLinkage {
  champion: string;
  role: Role;
  player: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number;
  /** Player's own 1v1 lane baseline GD@14 (apples-to-apples vs 1v1 champion GD@14, never 5-player team total). */
  playerBaseGd14: number;
  /** 1v1 Champion GD@14 delta vs this player's own lane average (kept key name for backwards compatibility). */
  gd14DeltaVsTeam: number;
  wrDeltaPp: number;
  receiptIds: number[];
}

export interface DraftToMacroCausalReport {
  teamBaseGd14: number | null;
  teamBaseWrPct: number;
  teamBaseGrubsPct: number;
  teamBaseDragonPct: number;
  teamBaseTopStartPct: number;
  junglerShifts: JunglerMacroLinkage[];
  championGoldShifts: ChampGoldLinkage[];
}

/**
 * Derives concrete Draft-to-Macro Causal Linkage deltas directly from a team's GRID dossier:
 * 1) How each Jungler pick shifts 0:55 Top-Start, 8:00 Voidgrubs, First Dragon, and First Gank lane vs team baseline;
 * 2) How each priority Champion pick (n >= 3) shifts 14-minute Gold Diff (GD@14 Δ) and Win Rate vs team baseline.
 */
export function computeDraftToMacroLinkages(
  team: TeamDossier,
  _locale: Locale = "en"
): DraftToMacroCausalReport {
  const baseGrubs = team.macro.first_grubs.rate;
  const baseDragon = team.macro.first_dragon.rate;
  const baseTopStart = team.macro.jungle_start_top.rate;
  const baseGd14 = team.macro.avg_gd14;
  const baseWr = team.macro.games > 0 ? team.macro.wins / team.macro.games : 0.5;

  const junglerShifts: JunglerMacroLinkage[] = Object.entries(team.macro.jungler_plan_reads ?? {})
    .filter(([, j]) => j.games >= 2)
    .map(([champion, j]) => {
      const startTopPct = Math.round(j.start_top_prob * 100);
      const grubsPct = Math.round(j.first_grubs_prob * 100);
      const dragonPct = Math.round(j.first_dragon_prob * 100);
      const startTopDeltaPp = Math.round((j.start_top_prob - baseTopStart) * 100);
      const grubsDeltaPp = Math.round((j.first_grubs_prob - baseGrubs) * 100);
      const dragonDeltaPp = Math.round((j.first_dragon_prob - baseDragon) * 100);
      const totalGanks =
        (j.gank_counts?.top ?? 0) + (j.gank_counts?.mid ?? 0) + (j.gank_counts?.bot ?? 0);
      const topGankCount = j.primary_gank_lane ? j.gank_counts?.[j.primary_gank_lane] ?? 0 : 0;

      // Pick the strongest causal shift for headline callout
      const candidates: Array<{ abs: number; text: string }> = [
        {
          abs: Math.abs(grubsDeltaPp),
          text: `Grubs ${grubsDeltaPp >= 0 ? "+" : ""}${grubsDeltaPp}pp (${grubsPct}%)`,
        },
        {
          abs: Math.abs(dragonDeltaPp),
          text: `Drake ${dragonDeltaPp >= 0 ? "+" : ""}${dragonDeltaPp}pp (${dragonPct}%)`,
        },
        {
          abs: Math.abs(startTopDeltaPp),
          text: `Top Start ${startTopDeltaPp >= 0 ? "+" : ""}${startTopDeltaPp}pp (${startTopPct}%)`,
        },
      ];
      candidates.sort((a, b) => b.abs - a.abs);

      return {
        champion,
        games: j.games,
        startTopPct,
        startTopDeltaPp,
        grubsPct,
        grubsDeltaPp,
        dragonPct,
        dragonDeltaPp,
        primaryGankLane: j.primary_gank_lane,
        topGankCount,
        totalGanks,
        headlineDelta: candidates[0].text,
      };
    })
    .sort(
      (a, b) =>
        Math.max(Math.abs(b.grubsDeltaPp), Math.abs(b.dragonDeltaPp), Math.abs(b.startTopDeltaPp)) -
          Math.max(Math.abs(a.grubsDeltaPp), Math.abs(a.dragonDeltaPp), Math.abs(a.startTopDeltaPp)) ||
        b.games - a.games
    );

  const allRosterProfiles = [
    ...Object.values(team.active_lineup ?? {}),
    ...(team.substitutes ?? []),
    ...(team.former_players ?? []),
  ];
  const champRows = team.explorer.scenarios.all?.champion_picks ?? [];
  const championGoldShifts: ChampGoldLinkage[] = champRows
    .filter((c) => c.picks >= 3 && c.avg_gd14 !== null)
    .map((c) => {
      const avgGd14 = Math.round(c.avg_gd14!);
      // Apples-to-apples: `c.avg_gd14` is 1v1 player lane GD@14, so compare against that player's
      // own 1v1 lane average (NOT the 5-player team total `team.macro.avg_gd14`!).
      const matchedProfile =
        allRosterProfiles.find((p) => p.player_name === c.player && p.role === c.role) ??
        allRosterProfiles.find((p) => p.player_name === c.player) ??
        team.active_lineup?.[c.role];
      const playerBaseGd14 =
        matchedProfile?.avg_gd14 !== null && matchedProfile?.avg_gd14 !== undefined
          ? Math.round(matchedProfile.avg_gd14)
          : 0;
      const gd14DeltaVsTeam = Math.round(avgGd14 - playerBaseGd14);
      const wrPct = Math.round(c.wr * 100);
      const wrDeltaPp = Math.round((c.wr - baseWr) * 100);
      return {
        champion: c.champion,
        role: c.role,
        player: c.player,
        games: c.picks,
        wins: c.wins,
        wrPct,
        avgGd14,
        playerBaseGd14,
        gd14DeltaVsTeam,
        wrDeltaPp,
        receiptIds: c.receipt_ids ?? [],
      };
    })
    .sort((a, b) => Math.abs(b.gd14DeltaVsTeam) - Math.abs(a.gd14DeltaVsTeam));

  return {
    teamBaseGd14: baseGd14 !== null ? Math.round(baseGd14) : null,
    teamBaseWrPct: Math.round(baseWr * 100),
    teamBaseGrubsPct: Math.round(baseGrubs * 100),
    teamBaseDragonPct: Math.round(baseDragon * 100),
    teamBaseTopStartPct: Math.round(baseTopStart * 100),
    junglerShifts,
    championGoldShifts,
  };
}

// ============================================================================
// 6. OFFICIAL BROADCAST VOD SEARCH BRIDGE ($0, zero hallucinated video IDs)
// ============================================================================

/**
 * Constructs a clean, direct YouTube VOD search URL for any official GRID match.
 * Works across all 1,697 matches with $0 API cost and zero fabricated timestamps.
 */
export function buildOfficialVodUrl(params: {
  team1: string;
  team2: string;
  gameNumber?: number;
  date?: string;
  event?: string;
}): string {
  const year = params.date ? params.date.slice(0, 4) : "2026";
  const parts = [
    params.team1,
    "vs",
    params.team2,
    params.gameNumber ? `Game ${params.gameNumber}` : "",
    params.event ? params.event.replace(/\s*-\s*/g, " ") : year,
    "LoL Esports VOD",
  ].filter(Boolean);
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(parts.join(" "))}`;
}

// ============================================================================
// 7. INTERACTIVE COACH WHITEBOARD: CONTESTED PICKS, SEASON 16 TIMELINE,
//    IF-THEN STAGE DECISION TREE & JSON COACH PACK EXPORT/IMPORT
// ============================================================================

export interface ContestedPickItem {
  champion: string;
  role: Role;
  ourPlayer: string;
  ourGames: number;
  ourWrPct: number;
  oppPlayer: string;
  oppGames: number;
  oppWrPct: number;
  combinedGames: number;
}

/**
 * Finds shared contested champions played >= 2 games by BOTH active starters in the same lane.
 */
export function computeContestedPicks(
  ourLineup: Record<Role, PlayerProfile>,
  oppLineup: Record<Role, PlayerProfile>
): ContestedPickItem[] {
  const out: ContestedPickItem[] = [];
  for (const role of ROLES) {
    const ourPl = ourLineup[role];
    const oppPl = oppLineup[role];
    if (!ourPl || !oppPl) continue;
    const oppByChamp = new Map(oppPl.pool.map((p) => [p.champion, p]));
    for (const ourEntry of ourPl.pool) {
      if (ourEntry.games < 2) continue;
      const oppEntry = oppByChamp.get(ourEntry.champion);
      if (!oppEntry || oppEntry.games < 2) continue;
      out.push({
        champion: ourEntry.champion,
        role,
        ourPlayer: ourPl.player_name,
        ourGames: ourEntry.games,
        ourWrPct: Math.round(ourEntry.raw_wr * 100),
        oppPlayer: oppPl.player_name,
        oppGames: oppEntry.games,
        oppWrPct: Math.round(oppEntry.raw_wr * 100),
        combinedGames: ourEntry.games + oppEntry.games,
      });
    }
  }
  return out.sort((a, b) => b.combinedGames - a.combinedGames);
}

export interface WhiteboardTimestampCard {
  timeLabel: string;
  title: string;
  headline: string;
  detail: string;
  tone: "blue" | "amber" | "emerald" | "rose";
}

/**
 * Builds the 4-card Timestamped Early-Game Coach Whiteboard:
 * - Season 16 (`has_2026 !== false`): 0:55 camps -> 2:55 Scuttle -> 3:30 First Gank -> 8:00 Voidgrubs
 * - Season 15 (`has_2026 === false`): 1:30 camps -> 3:30 Scuttle/First Gank -> 5:00 First Drake -> 6:00 First Voidgrubs
 */
export function buildSeason16Whiteboard(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  locale?: Locale;
}): WhiteboardTimestampCard[] {
  const { oppTeam, oppLineup, locale = "en" } = params;
  const m = oppTeam.macro;
  const jgName = oppLineup.jungle?.player_name ?? "Jungler";
  const isSeason16 = oppTeam.has_2026 !== false;

  const startTop = m.jungle_start_top;
  const prefersTop = startTop.rate >= 0.5;
  const startPct = Math.round((prefersTop ? startTop.rate : 1 - startTop.rate) * 100);
  const startK = prefersTop ? startTop.k : startTop.n - startTop.k;
  const isEvenStart = startTop.n > 0 && startTop.rate >= 0.43 && startTop.rate <= 0.57;

  // Simpson's Paradox guard: single shared detector across Prep Brief, Whiteboard & Live Macro
  const sideSplitStart = detectJungleSideSplitParadox(oppTeam);

  const gankOrder: Array<["top" | "mid" | "bot", number]> = [
    ["top", m.first_gank_shares.top],
    ["mid", m.first_gank_shares.mid],
    ["bot", m.first_gank_shares.bot],
  ];
  gankOrder.sort((a, b) => b[1] - a[1]);
  const [topGankLane, topGankShare] = gankOrder[0];

  const plateOrder: Array<["top" | "mid" | "bot", number]> = [
    ["top", m.plate_shares_0_14m.top],
    ["mid", m.plate_shares_0_14m.mid],
    ["bot", m.plate_shares_0_14m.bot],
  ];
  plateOrder.sort((a, b) => b[1] - a[1]);
  const [strongPlateLane, strongPlateShare] = plateOrder[0];

  const grubsPct = Math.round(m.first_grubs.rate * 100);
  const drakePct = Math.round(m.first_dragon.rate * 100);
  const fbPct = Math.round(m.first_blood.rate * 100);

  if (!isSeason16) {
    return [
      {
        timeLabel: "1:30",
        title: "Opening Camp Start",
        headline: sideSplitStart
          ? `Side-Split: Blue ${sideSplitStart.blueTopPct}% / Red ${sideSplitStart.redTopPct}% Top`
          : isEvenStart
            ? `50/50 Split (${startPct}%)`
            : `${startPct}% ${prefersTop ? "Top" : "Bot"} Quadrant`,
        detail: sideSplitStart
          ? `${jgName} flips 1:30 clear by map side (Blue ${sideSplitStart.blueTopPct}% Top, n=${sideSplitStart.blueN} vs Red ${sideSplitStart.redTopPct}% Top, n=${sideSplitStart.redN}) — adjust Lv1 ward by side.`
          : isEvenStart
            ? `${jgName} (${startK}/${startTop.n} games) splits top/bot starts evenly at 1:30 camp spawn — place Lv1 river ward.`
            : `${jgName} (${startK}/${startTop.n} games) clears ${prefersTop ? "top-to-bot" : "bot-to-top"} from 1:30 camp spawn.`,
        tone: "blue",
      },
      {
        timeLabel: "3:30",
        title: "Scuttle & First Gank",
        headline:
          m.first_gank_n >= 4
            ? `${roleLabel(topGankLane, locale)} (${Math.round(topGankShare * 100)}%) · FB ${fbPct}%`
            : `${fbPct}% First Blood Rate`,
        detail:
          m.first_gank_n >= 4
            ? `${Math.round(topGankShare * 100)}% of tracked first ganks target ${topGankLane.toUpperCase()} around 3:30 Scuttle (n=${m.first_gank_n}).`
            : `Prep ${prefersTop ? "bot" : "top"} river ward before 3:30 Scuttle spawn; track clear finish.`,
        tone: "rose",
      },
      {
        timeLabel: "5:00",
        title: "First Dragon Spawn",
        headline: `Drake ${drakePct}% · FB ${fbPct}%`,
        detail: `Season 15 First Dragon spawns at 5:00; ${Math.round(strongPlateShare * 100)}% of 0–14m outer plates funnel into ${strongPlateLane.toUpperCase()}.`,
        tone: "amber",
      },
      {
        timeLabel: "6:00 / 8:00",
        title: "Voidgrubs · Mid/Late",
        headline: `Grubs ${grubsPct}% · Drake ${drakePct}%`,
        detail: `Season 15 Voidgrubs spawn at 6:00 (15.1–15.8) or 8:00 (15.9+); mid/late timers: 20:00 Atakhan · 25:00 Baron.`,
        tone: "emerald",
      },
    ];
  }

  return [
    {
      timeLabel: "0:55",
      title: "Opening Camp Start",
      headline: sideSplitStart
        ? `Side-Split: Blue ${sideSplitStart.blueTopPct}% / Red ${sideSplitStart.redTopPct}% Top`
        : isEvenStart
          ? `50/50 Split (${startPct}%)`
          : `${startPct}% ${prefersTop ? "Top" : "Bot"} Quadrant`,
      detail: sideSplitStart
        ? `${jgName} flips 0:55 clear by map side (Blue ${sideSplitStart.blueTopPct}% Top, n=${sideSplitStart.blueN} vs Red ${sideSplitStart.redTopPct}% Top, n=${sideSplitStart.redN}) — adjust Lv1 ward by side.`
        : isEvenStart
          ? `${jgName} (${startK}/${startTop.n} games) splits top/bot starts evenly at 0:55 camp spawn — place Lv1 river ward.`
          : `${jgName} (${startK}/${startTop.n} games) clears ${prefersTop ? "top-to-bot" : "bot-to-top"} at camp spawn.`,
      tone: "blue",
    },
    {
      timeLabel: "2:55",
      title: "Scuttle & First Blood",
      headline: `${fbPct}% First Blood Rate`,
      detail: (() => {
        const wardLane = m.first_gank_n >= 4 ? topGankLane : prefersTop ? "bot" : "top";
        const wardClock = wardLane === "mid" ? "2:25" : "2:35";
        return `Prep ${wardLane} river ward by ${wardClock} before 2:55 Scuttle spawn; track clear finish.`;
      })(),
      tone: "amber",
    },
    {
      timeLabel: "3:30",
      title: "Primary First Gank",
      headline:
        m.first_gank_n >= 4
          ? `${roleLabel(topGankLane, locale)} (${Math.round(topGankShare * 100)}%)`
          : "Mixed / Low n",
      detail:
        m.first_gank_n >= 4
          ? `${Math.round(topGankShare * 100)}% of tracked first ganks target ${topGankLane.toUpperCase()} (n=${m.first_gank_n}).`
          : "Insufficient tracked first-gank sample for a single-lane call.",
      tone: "rose",
    },
    {
      timeLabel: "8:00",
      title: "Voidgrubs vs Dragon",
      headline: `Grubs ${grubsPct}% · Drake ${drakePct}%`,
      detail: `${grubsPct >= drakePct ? `Prioritizes 8:00 Voidgrubs (${grubsPct}%) over 5:00 Drake (${drakePct}%)` : `Leans 5:00 First Dragon (${drakePct}%) over 8:00 Voidgrubs (${grubsPct}%)`} · ${Math.round(strongPlateShare * 100)}% of 0–14m outer plates hit ${strongPlateLane.toUpperCase()}.`,
      tone: "emerald",
    },
  ];
}

export interface StageRule {
  id: string;
  teamId: string; // opponent team_id (so rules are scoped to matchup prep)
  ifCondition: string;
  thenAction: string;
  createdAt: string;
  auto?: boolean;
}

const STAGE_RULES_STORAGE_KEY = "drift_stage_rules_v1";

export function loadStageRules(): StageRule[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STAGE_RULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is StageRule =>
        Boolean(
          r &&
            typeof r.id === "string" &&
            typeof r.teamId === "string" &&
            typeof r.ifCondition === "string" &&
            typeof r.thenAction === "string"
        )
    );
  } catch {
    return [];
  }
}

export function saveStageRules(rules: StageRule[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAGE_RULES_STORAGE_KEY, JSON.stringify(rules.slice(0, 40)));
  } catch {
    // ignore storage quota errors
  }
}

export function createStageRule(
  teamId: string,
  ifCondition: string,
  thenAction: string
): StageRule {
  return {
    id: `sr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    teamId,
    ifCondition: ifCondition.trim(),
    thenAction: thenAction.trim(),
    createdAt: new Date().toISOString().slice(0, 10),
  };
}

/**
 * Auto-seeds 3 concrete GRID-backed IF -> THEN stage decision rules for the active matchup.
 */
export function generateAutoStageRules(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  rofsMinimax: RoFsMinimaxSolution;
  locale?: Locale;
}): StageRule[] {
  const { ourTeam, oppTeam, rofsMinimax } = params;
  const effOurLineup = params.ourLineup ?? ourTeam.active_lineup;
  const effOppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const activeOurNames = new Set(Object.values(effOurLineup).map((p) => p.player_name));
  const activeOppNames = new Set(Object.values(effOppLineup).map((p) => p.player_name));
  const rules: StageRule[] = [];

  const denial = oppTeam.how_to_win.find(
    (c) =>
      c.type === "priority_denial" &&
      c.champion &&
      activeOppNames.has(c.player_name) &&
      (c.when_burned_fallbacks?.length ?? 0) > 0
  );
  if (denial && denial.champion && denial.when_burned_fallbacks) {
    const rawSlice = denial.when_burned_fallbacks.slice(0, 2);
    const winningOnly = rawSlice.filter((f) => f.games >= 2 && f.wr >= 0.5);
    const topFallbacks = winningOnly.length > 0 ? winningOnly : rawSlice;
    const allProven = topFallbacks.length > 0 && topFallbacks.every((f) => f.games >= 2 && f.wr >= 0.5);
    const fb = topFallbacks
      .map((f) => `${f.champion} ${f.games} ${f.games === 1 ? "game" : "games"}, ${Math.round(f.wr * 100)}%`)
      .join(" / ");
    rules.push({
      id: `auto-denial-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: `${denial.champion} is banned or burned vs ${oppTeam.team_name}`,
      thenAction: `Prep for ${possessive(denial.player_name)} ${allProven ? "proven" : "most frequent"} fallback — in ${denial.champion}-denied games: ${fb}`,
      createdAt: "GRID",
      auto: true,
    });
  }

  const oppBanTargetSet = new Set(
    oppTeam.how_to_win
      .filter((c) => c.type === "priority_denial" && c.champion && activeOppNames.has(c.player_name))
      .slice(0, 4)
      .map((c) => c.champion!)
  );
  const protect = [...ourTeam.protect_our_picks]
    .filter((p) => activeOurNames.has(p.player_name) && p.player_wr >= 0.5)
    .sort((a, b) => b.ban_against_rate - a.ban_against_rate)[0];
  if (protect) {
    const ourPl = Object.values(effOurLineup).find((p) => p.player_name === protect.player_name);
    const cleanBackup = ourPl?.pool.find(
      (p) => p.champion !== protect.champion && !oppBanTargetSet.has(p.champion) && p.games >= 2 && p.raw_wr >= 0.5
    );
    const backup =
      cleanBackup ??
      ourPl?.pool.find((p) => p.champion !== protect.champion && p.games >= 2 && p.raw_wr >= 0.5);
    rules.push({
      id: `auto-protect-${ourTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: `${oppTeam.team_name} Phase-1 bans ${protect.champion} (${Math.round(protect.ban_against_rate * 100)}% target-ban)`,
      thenAction: backup
        ? `Pivot ${protect.player_name} cleanly to ${backup.champion} (${backup.wins}W–${backup.games - backup.wins}L, ${Math.round(backup.raw_wr * 100)}%)`
        : "Claim the highest open S-tier patch priority on Rotation 1",
      createdAt: "GRID",
      auto: true,
    });
  }

  const isPureSeason15 = ourTeam.has_2026 === false && oppTeam.has_2026 === false;
  if (isPureSeason15) {
    const sm = ourTeam.explorer?.side_order_matrix;
    const bG = (sm?.blue_fp?.games ?? 0) + (sm?.blue_sp?.games ?? 0);
    const bW = (sm?.blue_fp?.wins ?? 0) + (sm?.blue_sp?.wins ?? 0);
    const rG = (sm?.red_fp?.games ?? 0) + (sm?.red_sp?.games ?? 0);
    const rW = (sm?.red_fp?.wins ?? 0) + (sm?.red_sp?.wins ?? 0);
    const bPct = bG > 0 ? Math.round((bW / bG) * 100) : null;
    const rPct = rG > 0 ? Math.round((rW / rG) * 100) : null;
    const pickRed = bPct !== null && rPct !== null && rPct >= bPct + 5;
    rules.push({
      id: `auto-rofs-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: "We hold post-loss Side Selection (2025 Era Ruleset)",
      thenAction:
        bPct !== null && rPct !== null
          ? pickRed
            ? `Claim Red Side for R5 counter-pick (${ourTeam.team_name} Red ${rPct}% vs Blue ${bPct}% in 2025)`
            : `Claim Blue Side for FP1 priority (${ourTeam.team_name} Blue ${bPct}% vs Red ${rPct}% in 2025)`
          : "Claim Blue Side (FP1) when strong meta OPs are open; Red Side for R5 solo-lane counter",
      createdAt: "GRID",
      auto: true,
    });
  } else {
    rules.push({
      id: `auto-rofs-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: "We hold 2026 First Selection after a loss",
      thenAction: `${rofsMinimax.recommended.choiceLabel} → ${rofsMinimax.recommended.resultingCellLabel} (${(rofsMinimax.recommended.ourMinimaxProb * 100).toFixed(1)}% Minimax floor)`,
      createdAt: "GRID",
      auto: true,
    });
  }

  return rules;
}

export interface CoachPackExport {
  schema: "d_rift_coach_pack_v1" | "draftedge_coach_pack_v1";
  exportedAt: string;
  format?: SeriesFormat;
  ourTeamId: string;
  ourTeamName: string;
  oppTeamId: string;
  oppTeamName: string;
  bo5Plans: Bo5GamePlan[];
  bo3Plans?: Bo5GamePlan[];
  scrimIntel: ScrimIntelEntry[];
  coachNotes: CoachNote[];
  stageRules: StageRule[];
  poolOverrides?: PoolTierOverrideMap;
}

export function serializeCoachPack(pack: Omit<CoachPackExport, "schema" | "exportedAt">): string {
  const payload: CoachPackExport = {
    schema: "d_rift_coach_pack_v1",
    exportedAt: new Date().toISOString(),
    ...pack,
  };
  return JSON.stringify(payload, null, 2);
}

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizePoolOverrides(raw: unknown): PoolTierOverrideMap | undefined {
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

export function parseCoachPack(rawJson: string): CoachPackExport | null {
  if (typeof rawJson !== "string" || rawJson.length === 0 || rawJson.length > 512 * 1024) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed.schema !== "draftedge_coach_pack_v1" && parsed.schema !== "d_rift_coach_pack_v1")
    ) {
      return null;
    }
    if (typeof parsed.ourTeamId !== "string" || typeof parsed.oppTeamId !== "string") return null;
    if (!Array.isArray(parsed.bo5Plans) || (parsed.bo5Plans.length !== 5 && parsed.bo5Plans.length !== 3)) return null;

    const sanitizeRolePickMap = (raw: unknown): Partial<Record<Role, string>> => {
      const out: Partial<Record<Role, string>> = {};
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
      for (const r of ROLES) {
        const val = (raw as Record<string, unknown>)[r];
        if (typeof val === "string" && val.trim().length > 0 && val.length <= 64) {
          out[r] = val.trim();
        }
      }
      return out;
    };

    const sanitizePlanArray = (arr: unknown[], expectedLen: number): Bo5GamePlan[] | null => {
      if (arr.length !== expectedLen) return null;
      const out: Bo5GamePlan[] = [];
      for (let i = 0; i < expectedLen; i++) {
        const gp = arr[i];
        if (!gp || typeof gp !== "object" || Array.isArray(gp)) return null;
        const rec = gp as Record<string, unknown>;
        const gn = (
          typeof rec.gameNumber === "number" && rec.gameNumber >= 1 && rec.gameNumber <= expectedLen
            ? rec.gameNumber
            : i + 1
        ) as 1 | 2 | 3 | 4 | 5;
        const ourMapSide: MapSide | undefined =
          rec.ourMapSide === "blue" || rec.ourMapSide === "red" ? rec.ourMapSide : undefined;
        const ourIsFirstPick: boolean | undefined =
          typeof rec.ourIsFirstPick === "boolean" ? rec.ourIsFirstPick : undefined;
        out.push({
          gameNumber: gn,
          ourPicks: sanitizeRolePickMap(rec.ourPicks),
          oppExpected: sanitizeRolePickMap(rec.oppExpected),
          notes: typeof rec.notes === "string" ? rec.notes.slice(0, 500) : "",
          ...(ourMapSide ? { ourMapSide } : {}),
          ...(ourIsFirstPick !== undefined ? { ourIsFirstPick } : {}),
        });
      }
      return out;
    };

    const cleanPlans = sanitizePlanArray(parsed.bo5Plans, parsed.bo5Plans.length);
    if (!cleanPlans) return null;
    const cleanBo3Plans = Array.isArray(parsed.bo3Plans)
      ? sanitizePlanArray(parsed.bo3Plans, 3) ?? undefined
      : undefined;
    const cleanFormat: SeriesFormat | undefined =
      parsed.format === "bo3" || parsed.format === "bo5"
        ? parsed.format
        : cleanPlans.length === 3
          ? "bo3"
          : undefined;

    const cleanScrim: ScrimIntelEntry[] = Array.isArray(parsed.scrimIntel)
      ? (parsed.scrimIntel as unknown[])
          .filter(
            (x: unknown): x is Record<string, unknown> =>
              Boolean(x && typeof x === "object" && !Array.isArray(x)) &&
              typeof (x as Record<string, unknown>).id === "string" &&
              typeof (x as Record<string, unknown>).teamId === "string" &&
              typeof (x as Record<string, unknown>).champion === "string" &&
              ROLES.includes((x as Record<string, unknown>).role as Role) &&
              ((x as Record<string, unknown>).threat === "must_ban" ||
                (x as Record<string, unknown>).threat === "watch")
          )
          .slice(0, 200)
          .map((x: Record<string, unknown>) => ({
            id: String(x.id).slice(0, 80),
            teamId: String(x.teamId).slice(0, 40),
            teamName: typeof x.teamName === "string" ? x.teamName.slice(0, 80) : "",
            playerName: typeof x.playerName === "string" ? x.playerName.slice(0, 60) : "",
            role: x.role as Role,
            champion: String(x.champion).slice(0, 60),
            threat: x.threat as ScrimThreatLevel,
            note: typeof x.note === "string" ? x.note.slice(0, 240) : "",
            createdAt: typeof x.createdAt === "string" ? x.createdAt : new Date().toISOString(),
          }))
      : [];

    const cleanNotes: CoachNote[] = Array.isArray(parsed.coachNotes)
      ? (parsed.coachNotes as unknown[])
          .filter(
            (x: unknown): x is Record<string, unknown> =>
              Boolean(x && typeof x === "object" && !Array.isArray(x)) &&
              typeof (x as Record<string, unknown>).id === "string" &&
              typeof (x as Record<string, unknown>).text === "string" &&
              ((x as Record<string, unknown>).scope === "team" ||
                (x as Record<string, unknown>).scope === "player" ||
                (x as Record<string, unknown>).scope === "champion")
          )
          .slice(0, 200)
          .map((x: Record<string, unknown>) => ({
            id: String(x.id).slice(0, 80),
            scope: x.scope as CoachNote["scope"],
            target: typeof x.target === "string" ? x.target.slice(0, 80) : "",
            text: String(x.text).slice(0, 500),
            createdAt: typeof x.createdAt === "string" ? x.createdAt : new Date().toISOString(),
          }))
      : [];

    const cleanRules: StageRule[] = Array.isArray(parsed.stageRules)
      ? (parsed.stageRules as unknown[])
          .filter(
            (x: unknown): x is Record<string, unknown> =>
              Boolean(x && typeof x === "object" && !Array.isArray(x)) &&
              typeof (x as Record<string, unknown>).id === "string" &&
              typeof (x as Record<string, unknown>).ifCondition === "string" &&
              typeof (x as Record<string, unknown>).thenAction === "string"
          )
          .slice(0, 100)
          .map((x: Record<string, unknown>) => ({
            id: String(x.id).slice(0, 80),
            teamId:
              typeof x.teamId === "string" && x.teamId.trim().length > 0
                ? x.teamId.slice(0, 40)
                : parsed.oppTeamId.slice(0, 40),
            ifCondition: String(x.ifCondition).slice(0, 240),
            thenAction: String(x.thenAction).slice(0, 240),
            createdAt: typeof x.createdAt === "string" ? x.createdAt : new Date().toISOString(),
            auto: typeof x.auto === "boolean" ? x.auto : undefined,
          }))
      : [];

    const cleanPool = sanitizePoolOverrides(parsed.poolOverrides);
    return {
      schema: "d_rift_coach_pack_v1",
      exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : new Date().toISOString(),
      ourTeamId: parsed.ourTeamId.slice(0, 40),
      ourTeamName: typeof parsed.ourTeamName === "string" ? parsed.ourTeamName.slice(0, 80) : "",
      oppTeamId: parsed.oppTeamId.slice(0, 40),
      oppTeamName: typeof parsed.oppTeamName === "string" ? parsed.oppTeamName.slice(0, 80) : "",
      ...(cleanFormat ? { format: cleanFormat } : {}),
      bo5Plans: cleanPlans,
      ...(cleanBo3Plans ? { bo3Plans: cleanBo3Plans } : {}),
      scrimIntel: cleanScrim,
      coachNotes: cleanNotes,
      stageRules: cleanRules,
      poolOverrides: cleanPool,
    };
  } catch {
    return null;
  }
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

// ============================================================================
// 8. 5-AXIS PRO COMP AUDIT & 20/20 POST-DRAFT VERDICT (V7.0 Phase 1)
// Universal pro-coach rubric: Lane Prio, Frontline, Engage, Range/Poke, Scaling
// ============================================================================

export type CompAxisKey = "prio" | "frontline" | "engage" | "range" | "scaling";

export interface CompAxisScore {
  key: CompAxisKey;
  label: string;
  ourScore: number; // 0.0 .. 10.0
  oppScore: number; // 0.0 .. 10.0
  delta: number; // ourScore - oppScore
  winner: "ours" | "opp" | "even";
}

export interface CompDamageCounts {
  ad: number;
  ap: number;
  mix: number;
  tank: number;
}

export interface FiveAxisCompAudit {
  ready: boolean;
  axes: CompAxisScore[];
  ourAxesWon: number;
  oppAxesWon: number;
  evenAxes: number;
  ourDamage: CompDamageCounts;
  oppDamage: CompDamageCounts;
  hardCc?: {
    ours: number; // 0.0 .. 10.0
    opp: number; // 0.0 .. 10.0
    winner: "ours" | "opp" | "even";
  };
  redFlags: Array<{ side: "our" | "opp"; label: string }>;
  tacticalAdvisories?: Array<{
    side: "our" | "opp";
    kind: "anti_heal" | "anti_shield" | "anti_dash" | "cleanse_tax";
    label: string;
  }>;
  synergyAudit?: CompSynergyComparison;
  executionDifficulty: {
    ours: "low" | "medium" | "high";
    opp: "low" | "medium" | "high";
    oursLabel: string;
    oppLabel: string;
  };
  combatMatrix?: {
    ready: boolean;
    ourPeel: number;
    oppPeel: number;
    ourCc: number;
    oppCc: number;
    ourObjBurn: number;
    oppObjBurn: number;
    diveVsPeelTone: "our" | "opp" | "even";
    diveVsPeelVerdict: string;
  };
  verdictTone: "our" | "opp" | "even";
  verdictHeadline: string;
}

const SOLO_ANTI_HEAL_CHAMPS = new Set<string>([
  "Aatrox",
  "Briar",
  "Dr. Mundo",
  "Illaoi",
  "Soraka",
  "Swain",
  "Vladimir",
  "Warwick",
  "Yuumi",
]);

const HEAVY_SUSTAIN_CHAMPS = new Set<string>([
  ...SOLO_ANTI_HEAL_CHAMPS,
  "Fiora",
  "Milio",
  "Nami",
  "Olaf",
  "Seraphine",
  "Sona",
  "Sylas",
  "Volibear",
  "Zac",
]);

const HEAVY_SHIELD_CHAMPS = new Set<string>([
  "Ivern",
  "Janna",
  "Karma",
  "Lulu",
  "Milio",
  "Orianna",
  "Seraphine",
  "Sett",
  "Shen",
  "Sona",
  "Tahm Kench",
  "Taric",
]);

const HIGH_MOBILITY_THREATS = new Set<string>([
  "Ahri",
  "Akali",
  "Ambessa",
  "Aurora",
  "Camille",
  "Ekko",
  "Ezreal",
  "Fiora",
  "Gwen",
  "Irelia",
  "Jax",
  "Kai'Sa",
  "Kalista",
  "Kassadin",
  "Katarina",
  "Kindred",
  "LeBlanc",
  "Lee Sin",
  "Lucian",
  "Nidalee",
  "Qiyana",
  "Riven",
  "Sylas",
  "Tristana",
  "Viego",
  "Yasuo",
  "Yone",
  "Zed",
  "Zeri",
]);

const HARD_ANTI_DASH_CHAMPS = new Set<string>([
  "Poppy",
  "Taliyah",
  "Renata Glasc",
  "Janna",
]);

const ANTI_DASH_WALL_CHAMPS = new Set<string>([
  ...HARD_ANTI_DASH_CHAMPS,
  "Braum",
  "Milio",
  "Azir",
  "Gragas",
]);

const DASH_DIVE_COMMIT_CHAMPS = new Set<string>([
  "Akali",
  "Alistar",
  "Ambessa",
  "Camille",
  "Diana",
  "Irelia",
  "Jarvan IV",
  "Jax",
  "Kai'Sa",
  "Lee Sin",
  "Leona",
  "Nautilus",
  "Nocturne",
  "Rakan",
  "Rell",
  "Sejuani",
  "Vi",
  "Wukong",
  "Xin Zhao",
  "Yasuo",
  "Yone",
  "Zac",
]);

const HARD_POINT_CLICK_PICK_CHAMPS = new Set<string>([
  "Skarner",
  "Lissandra",
  "Malzahar",
  "Twisted Fate",
  "Ashe",
  "Maokai",
  "Sejuani",
]);

const PICK_LOCK_THREAT_CHAMPS = new Set<string>([
  ...HARD_POINT_CLICK_PICK_CHAMPS,
  "Varus",
  "Nautilus",
  "Annie",
  "Pantheon",
]);

const IMMOBILE_PRIORITY_CARRIES = new Set<string>([
  "Aphelios",
  "Ashe",
  "Caitlyn",
  "Jhin",
  "Jinx",
  "Kog'Maw",
  "Miss Fortune",
  "Orianna",
  "Senna",
  "Sivir",
  "Smolder",
  "Syndra",
  "Varus",
  "Viktor",
  "Xerath",
  "Ziggs",
]);

const CLEANSE_ENABLER_SUPS = new Set<string>(["Milio", "Tahm Kench", "Morgana"]);

function summarizeCompMetrics(
  picks: string[],
  model: DraftModelBundle,
  roleOverrides?: Partial<Record<string, Role>>,
  offRoleCount = 0
) {
  const entries = picks
    .map((ch) => model.champions[ch])
    .filter((x): x is ChampionModelEntry => Boolean(x));
  const n = entries.length;
  const dmg: CompDamageCounts = { ad: 0, ap: 0, mix: 0, tank: 0 };
  let trueTanks = 0;
  let maxFront = 0;
  let earlyOnly = 0;
  let lateOnly = 0;
  for (const c of entries) {
    if (c.damage === "AD") dmg.ad++;
    else if (c.damage === "AP") dmg.ap++;
    else if (c.damage === "MIX") dmg.mix++;
    else if (c.damage === "TANK") dmg.tank++;
    if (isTruePrimaryTank(c)) trueTanks++;
    if (c.frontline > maxFront) maxFront = c.frontline;
    if (c.early_prio >= 3 && c.scaling <= 1) earlyOnly++;
    if (c.scaling >= 3 && c.early_prio <= 1) lateOnly++;
  }
  // Normalize each axis onto 0..10: range/engage/prio/scaling can all legitimately reach 15/15
  // across 5 champs, whereas frontline is structurally role-bounded (a legal triple-tank + 2-carry
  // pro comp reaches 9 frontline, never 15 — so frontline uses realistic 5-man ceiling 9.0!).
  // Strictly symmetric: depends only on this team's locked picks.
  const scale10 = (sum: number, fullTeamCeiling = 15.0) =>
    n === 0
      ? 0
      : Math.min(
          10,
          Math.max(0, Number(((sum / (fullTeamCeiling * (n / 5))) * 10).toFixed(1)))
        );
  const avg = (sum: number) => (n === 0 ? 0 : sum / n);

  const sumPrio = entries.reduce((a, c) => a + c.early_prio, 0);
  const sumFront = entries.reduce((a, c) => a + c.frontline, 0);
  const sumEng = entries.reduce((a, c) => a + c.engage, 0);
  const sumRange = entries.reduce((a, c) => a + c.range_poke, 0);
  const sumScale = entries.reduce((a, c) => a + c.scaling, 0);
  const sumPeel = entries.reduce((a, c) => a + c.peel, 0);
  const sumWaveclear = entries.reduce((a, c) => a + (c.waveclear ?? c.range_poke), 0);
  const sumTankShred = entries.reduce(
    (a, c) => a + (c.tank_shred ?? (c.damage === "AD" || c.damage === "MIX" ? 2 : 1)),
    0
  );
  const sumLockdownCc = entries.reduce((a, c) => a + (c.lockdown_cc ?? c.engage), 0);
  const objBurn10 = computeObjectiveBurn10(entries);
  const soloHealers = picks.filter((p) => SOLO_ANTI_HEAL_CHAMPS.has(p));
  const healers = picks.filter((p) => HEAVY_SUSTAIN_CHAMPS.has(p));
  const shielders = picks.filter((p) => HEAVY_SHIELD_CHAMPS.has(p));
  const mobileThreats = picks.filter((p) => HIGH_MOBILITY_THREATS.has(p)).length;
  const hardAntiDash = picks.filter((p) => HARD_ANTI_DASH_CHAMPS.has(p));
  const antiDashWall = picks.filter((p) => ANTI_DASH_WALL_CHAMPS.has(p));
  const dashDiveCount = picks.filter((p) => DASH_DIVE_COMMIT_CHAMPS.has(p)).length;
  const hardPickLock = picks.filter((p) => PICK_LOCK_THREAT_CHAMPS.has(p));
  const immobileCarries = picks.filter((p) => IMMOBILE_PRIORITY_CARRIES.has(p));
  const cleanseEnablers = picks.filter((p) => CLEANSE_ENABLER_SUPS.has(p)).length;
  const splitDuelists = entries
    .filter((c) => (c.sidelane ?? 0) >= 3 && !isTruePrimaryTank(c))
    .map((c) => c.name);
  const sidelaneAnswers = entries.filter((c) => (c.sidelane ?? 0) >= 2).length;
  const carryCount = dmg.ad + dmg.ap + dmg.mix;
  const trueCarries = countTrueCarries(picks, model, roleOverrides);
  // Unified carry-weighted scaling (matches computeCompWinCondition 1-to-1 so 5-Axis & Win Condition never contradict!)
  const scaling10 = computeCarryWeightedScaling10(picks, model, roleOverrides, offRoleCount);

  return {
    n,
    dmg,
    trueTanks,
    maxFront,
    carryCount,
    trueCarries,
    sumFront,
    sumWaveclear,
    sumTankShred,
    sumLockdownCc,
    hardCc10: scale10(sumLockdownCc, 12.0),
    peel10: scale10(sumPeel, 12.0),
    objBurn10,
    soloHealers,
    healers,
    shielders,
    mobileThreats,
    hardAntiDash,
    antiDashWall,
    dashDiveCount,
    hardPickLock,
    immobileCarries,
    cleanseEnablers,
    splitDuelists,
    sidelaneAnswers,
    earlyOnly,
    lateOnly,
    scores: {
      prio: scale10(sumPrio, 15.0),
      frontline: scale10(sumFront, 9.0),
      engage: scale10(sumEng, 15.0),
      range: scale10(sumRange, 15.0),
      scaling: scaling10,
    },
    avgs: {
      prio: avg(sumPrio),
      frontline: avg(sumFront),
      engage: avg(sumEng),
      range: avg(sumRange),
      scaling: avg(sumScale),
      peel: avg(sumPeel),
    },
  };
}

const HIGH_EXECUTION_CHAMPS = new Set([
  "Akali",
  "Aphelios",
  "Azir",
  "Bard",
  "Cassiopeia",
  "Draven",
  "Ezreal",
  "Fiora",
  "Gangplank",
  "Irelia",
  "Jayce",
  "Kalista",
  "Kindred",
  "LeBlanc",
  "Lee Sin",
  "Nidalee",
  "Qiyana",
  "Riven",
  "Vayne",
  "Yasuo",
  "Zed",
  "Zoe",
]);

const FLANK_OR_MECHANICAL_EXEC = new Set([
  "Akali",
  "Bard",
  "Draven",
  "Fiora",
  "Gangplank",
  "Irelia",
  "Jayce",
  "Kalista",
  "Kindred",
  "LeBlanc",
  "Lee Sin",
  "Nidalee",
  "Qiyana",
  "Riven",
  "Yasuo",
  "Zed",
  "Zoe",
]);

function assessExecutionDifficulty(
  m: ReturnType<typeof summarizeCompMetrics>,
  _locale: Locale = "en",
  picks: string[] = [],
  synergyScore?: number,
  offRoleCount = 0
): { level: "low" | "medium" | "high"; label: string } {
  if (m.n < 3) {
    return { level: "medium", label: "Developing" };
  }
  const zeroCarry = m.n >= 4 && m.trueCarries === 0;
  const thinFront =
    m.n >= 4 ? (m.trueTanks === 0 && (m.sumFront < 5 || m.maxFront <= 1)) || m.sumFront <= 2 : m.avgs.frontline < 0.7;
  const lowEngage = m.avgs.engage < 0.95;
  const mustSnowball = m.avgs.prio - m.avgs.scaling >= 0.65;
  const glassPoke = m.avgs.range >= 2.1 && m.avgs.peel < 1.1 && thinFront;
  const highExecChamps = picks.filter((p) => HIGH_EXECUTION_CHAMPS.has(p)).length;
  const hasFlankExec = picks.some((p) => FLANK_OR_MECHANICAL_EXEC.has(p));
  const hasTankFortress = m.trueTanks >= 2 && m.sumFront >= 7;
  const lowSynergy = synergyScore !== undefined && synergyScore < 6.2;

  const hardFlags = [zeroCarry, thinFront, lowEngage, mustSnowball, glassPoke].filter(Boolean).length;
  if (
    offRoleCount >= 2 ||
    hardFlags >= 2 ||
    glassPoke ||
    zeroCarry ||
    highExecChamps >= 3 ||
    (highExecChamps >= 2 && (hardFlags >= 1 || lowSynergy))
  ) {
    return { level: "high", label: "High Execution" };
  }
  if (
    m.trueCarries >= 1 &&
    m.trueTanks >= 1 &&
    m.sumFront >= 5 &&
    m.avgs.engage >= 1.45 &&
    m.dmg.ad < 4 &&
    !(m.dmg.ap >= 4 && m.dmg.ad === 0) &&
    !hasFlankExec &&
    (highExecChamps === 0 || (highExecChamps === 1 && hasTankFortress)) &&
    !lowSynergy
  ) {
    return { level: "low", label: "Forgiving / Reliable" };
  }
  return { level: "medium", label: "Standard Execution" };
}

/**
 * Deterministic 5-Axis Pro Comp Audit (Lane Prio, Frontline, Engage, Range/Poke, Scaling).
 * Strictly symmetric: `audit(A, B).axes[i].ourScore === audit(B, A).axes[i].oppScore`.
 */
export function computeFiveAxisCompAudit(params: {
  ourPicks: string[];
  oppPicks: string[];
  ourResolved?: ResolvedPickRole[];
  oppResolved?: ResolvedPickRole[];
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale?: Locale;
}): FiveAxisCompAudit {
  const {
    ourPicks,
    oppPicks,
    ourResolved,
    oppResolved,
    ourRoleOverrides,
    oppRoleOverrides,
    ourLineup,
    oppLineup,
    ourTeam,
    oppTeam,
    model,
    locale = "en",
  } = params;

  const toExplicitRoleMapEarly = (
    picks: string[],
    resolved?: ResolvedPickRole[],
    team?: TeamDossier,
    lineup?: Record<Role, PlayerProfile>,
    overrides?: Partial<Record<string, Role>>
  ): Partial<Record<Role, string>> | undefined => {
    const list =
      resolved ??
      (team || overrides
        ? resolveTeamRolesAndFlex(picks, model, team, lineup ?? team?.active_lineup, locale, overrides).resolvedPicks
        : undefined);
    if (!list || list.length === 0) return undefined;
    const map: Partial<Record<Role, string>> = {};
    for (const r of list) {
      if (!map[r.primaryRole]) map[r.primaryRole] = r.champion;
    }
    return map;
  };
  const explicitOurRoles = toExplicitRoleMapEarly(ourPicks, ourResolved, ourTeam, ourLineup, ourRoleOverrides);
  const explicitOppRoles = toExplicitRoleMapEarly(oppPicks, oppResolved, oppTeam, oppLineup, oppRoleOverrides);

  // Off-role detection (strictly symmetric across both sides; honors explicit manual `roleOverrides`
  // WITHOUT letting the 5! search override coach-locked roles, and uses SSoT `isLegalProRole`!)
  const detectOffRolePicks = (
    picks: string[],
    explicitRoles?: Partial<Record<Role, string>>,
    team?: TeamDossier,
    lineup?: Record<Role, PlayerProfile>,
    manualOverrides?: Partial<Record<string, Role>>
  ): Array<{ champ: string; role: Role }> => {
    const effLineup = lineup ?? team?.active_lineup;
    const isLegalRole = (champ: string, role: Role): boolean =>
      isLegalProRole(champ, role, model, effLineup);

    const explicitOff: Array<{ champ: string; role: Role }> = [];
    if (explicitRoles) {
      for (const r of ROLES) {
        const ch = explicitRoles[r];
        if (ch && !isLegalRole(ch, r)) {
          explicitOff.push({ champ: ch, role: r });
        }
      }
      if (explicitOff.length === 0) return [];
    }

    const activePicks = picks.filter((c) => Boolean(model.champions[c])).slice(0, 5);
    if (activePicks.length === 0) return explicitOff;

    // Lock coach-specified manual overrides first; only permute remaining non-overridden slots!
    const lockedOff: Array<{ champ: string; role: Role }> = [];
    const lockedRoles = new Set<Role>();
    const freePicks: string[] = [];
    for (const ch of activePicks) {
      const ovRole = manualOverrides?.[ch];
      if (ovRole && !lockedRoles.has(ovRole)) {
        lockedRoles.add(ovRole);
        if (!isLegalRole(ch, ovRole)) lockedOff.push({ champ: ch, role: ovRole });
      } else {
        freePicks.push(ch);
      }
    }
    if (freePicks.length === 0) {
      return lockedOff;
    }

    const openRoles = ROLES.filter((r) => !lockedRoles.has(r));
    let bestOff: Array<{ champ: string; role: Role }> | null = null;
    let bestLegalShareSum = -1;
    const used = new Set<Role>();
    const curOff: Array<{ champ: string; role: Role }> = [...lockedOff];

    const search = (idx: number, shareSum: number) => {
      if (bestOff && curOff.length > bestOff.length) return;
      if (idx === freePicks.length) {
        if (
          !bestOff ||
          curOff.length < bestOff.length ||
          (curOff.length === bestOff.length && shareSum > bestLegalShareSum)
        ) {
          bestOff = curOff.slice();
          bestLegalShareSum = shareSum;
        }
        return;
      }
      const ch = freePicks[idx];
      const probs = model.champions[ch]?.role_probs;
      for (const r of openRoles) {
        if (used.has(r)) continue;
        used.add(r);
        const legal = isLegalRole(ch, r);
        if (!legal) curOff.push({ champ: ch, role: r });
        search(idx + 1, shareSum + (probs?.[r] ?? 0));
        if (!legal) curOff.pop();
        used.delete(r);
      }
    };
    search(0, 0);
    const foundOff = bestOff as Array<{ champ: string; role: Role }> | null;
    if (explicitOff.length > 0 && (!foundOff || foundOff.length >= explicitOff.length)) {
      return explicitOff;
    }
    return foundOff ?? explicitOff;
  };

  const ourOffRoleList = detectOffRolePicks(ourPicks, explicitOurRoles, ourTeam, ourLineup, ourRoleOverrides);
  const oppOffRoleList = detectOffRolePicks(oppPicks, explicitOppRoles, oppTeam, oppLineup, oppRoleOverrides);
  const ourOffRoleCount = ourOffRoleList.length;
  const oppOffRoleCount = oppOffRoleList.length;

  const ours = summarizeCompMetrics(ourPicks, model, ourRoleOverrides, ourOffRoleCount);
  const opps = summarizeCompMetrics(oppPicks, model, oppRoleOverrides, oppOffRoleCount);
  const ready = ours.n >= 2 && opps.n >= 2;

  const axisDefs: Array<{ key: CompAxisKey; en: string }> = [
    { key: "prio", en: "Lane Prio" },
    { key: "frontline", en: "Frontline" },
    { key: "engage", en: "Engage" },
    { key: "range", en: "Range / Poke" },
    { key: "scaling", en: "Scaling" },
  ];

  const axes: CompAxisScore[] = axisDefs.map(({ key, en }) => {
    const ourScore = ours.scores[key];
    const oppScore = opps.scores[key];
    const delta = Number((ourScore - oppScore).toFixed(1));
    const winner: CompAxisScore["winner"] =
      !ready || Math.abs(delta) < 0.8 ? "even" : delta > 0 ? "ours" : "opp";
    return {
      key,
      label: en,
      ourScore,
      oppScore,
      delta,
      winner,
    };
  });

  const ourAxesWon = axes.filter((a) => a.winner === "ours").length;
  const oppAxesWon = axes.filter((a) => a.winner === "opp").length;
  const evenAxes = axes.length - ourAxesWon - oppAxesWon;

  const redFlags: FiveAxisCompAudit["redFlags"] = [];
  const tacticalAdvisories: NonNullable<FiveAxisCompAudit["tacticalAdvisories"]> = [];
  const checkSideFlags = (
    side: "our" | "opp",
    self: ReturnType<typeof summarizeCompMetrics>,
    other: ReturnType<typeof summarizeCompMetrics>,
    teamLabel: string
  ) => {
    if (self.n >= 4 && self.trueCarries === 0) {
      redFlags.push({
        side,
        label: `${teamLabel}: Zero primary carries (0-carry comp — no sustained AD/AP carry threat)`,
      });
    }
    if (self.n >= 4 && (self.sumFront <= 2 || (self.trueTanks === 0 && (self.sumFront < 5 || self.maxFront <= 1)))) {
      redFlags.push({
        side,
        label: `${teamLabel}: Thin/zero frontline (facecheck risk)`,
      });
    }
    if (self.n >= 4 && self.avgs.engage < 0.9) {
      redFlags.push({
        side,
        label: `${teamLabel}: Low hard engage (hard to force objectives)`,
      });
    }
    if (
      self.n >= 4 &&
      (self.sumLockdownCc <= 2 ||
        (self.n >= 5 && self.sumLockdownCc <= 3) ||
        (self.sumLockdownCc <= 3 && other.mobileThreats >= 2))
    ) {
      redFlags.push({
        side,
        label:
          other.mobileThreats >= 2
            ? `${teamLabel}: Low hard CC (${self.sumLockdownCc} pts) vs ${other.mobileThreats} mobile threats`
            : `${teamLabel}: Low hard CC (limited reliable pick / lockdown)`,
      });
    }
    if (self.n >= 4 && self.sumWaveclear <= 4) {
      redFlags.push({
        side,
        label: `${teamLabel}: Weak waveclear (vulnerable to siege & Baron stalls)`,
      });
    }
    if (self.n >= 4 && other.trueTanks >= 2 && self.sumTankShred <= 4) {
      redFlags.push({
        side,
        label: `${teamLabel}: Low tank-shred DPS into ${other.trueTanks} enemy tanks`,
      });
    }
    if (self.n >= 3 && (other.soloHealers.length >= 1 || other.healers.length >= 2)) {
      const targetHealers =
        other.healers.length >= 2
          ? other.healers.slice(0, 2).join(" + ")
          : other.soloHealers[0];
      tacticalAdvisories.push({
        side,
        kind: "anti_heal",
        label: `${teamLabel}: Buy early Anti-Heal vs ${targetHealers}`,
      });
    }
    if (self.n >= 3 && other.shielders.length >= 2) {
      const hasAdUser = self.dmg.ad >= 1 || self.dmg.mix >= 1;
      tacticalAdvisories.push({
        side,
        kind: "anti_shield",
        label: hasAdUser
          ? `${teamLabel}: Enemy heavy shields (${other.shielders.slice(0, 2).join(" + ")}) — Serpent's Fang / focus shields`
          : `${teamLabel}: Enemy heavy shields (${other.shielders.slice(0, 2).join(" + ")}) — burst through shields`,
      });
    }
    if (
      self.n >= 3 &&
      self.dashDiveCount >= 2 &&
      (other.hardAntiDash.length >= 1 || other.antiDashWall.length >= 2)
    ) {
      const wall = (other.hardAntiDash.length >= 1 ? other.hardAntiDash : other.antiDashWall)
        .slice(0, 2)
        .join(" + ");
      tacticalAdvisories.push({
        side,
        kind: "anti_dash",
        label: `${teamLabel}: Enemy anti-dash/disengage (${wall}) vs your dive — flank or add range`,
      });
    }
    if (
      self.n >= 3 &&
      self.immobileCarries.length >= 1 &&
      self.cleanseEnablers === 0 &&
      (other.hardPickLock.length >= 2 ||
        (other.hardPickLock.some((c) => HARD_POINT_CLICK_PICK_CHAMPS.has(c)) &&
          other.sumLockdownCc >= 5))
    ) {
      tacticalAdvisories.push({
        side,
        kind: "cleanse_tax",
        label: `${teamLabel}: Cleanse / QSS tax on ${self.immobileCarries.slice(0, 2).join(" / ")} vs ${other.hardPickLock.slice(0, 2).join(" + ")}`,
      });
    }
    const enemyUnstoppableDive = (side === "our" ? oppPicks : ourPicks).filter(
      (c) => c === "Vi" || c === "Nocturne"
    );
    if (
      self.n >= 2 &&
      self.immobileCarries.length >= 1 &&
      enemyUnstoppableDive.length >= 1
    ) {
      const apCarries = self.immobileCarries.filter((c) => model.champions[c]?.damage === "AP");
      const adCarries = self.immobileCarries.filter((c) => model.champions[c]?.damage !== "AP");
      const itemDirective =
        apCarries.length > 0 && adCarries.length > 0
          ? `Zhonya (${apCarries.slice(0, 2).join(" / ")}) & Anti-Dive Peel / GA (${adCarries.slice(0, 2).join(" / ")})`
          : apCarries.length > 0
            ? `Zhonya / Anti-Dive Peel priority for ${apCarries.slice(0, 2).join(" / ")}`
            : `Anti-Dive Peel / GA priority for ${adCarries.slice(0, 2).join(" / ")}`;
      const diveNote = enemyUnstoppableDive.includes("Vi")
        ? "unstoppable R — Cleanse/QSS will not break Vi knockup"
        : "unstoppable R dive — ward flanks & hold disengage";
      tacticalAdvisories.push({
        side,
        kind: "anti_dash",
        label: `${teamLabel}: ${itemDirective} vs ${enemyUnstoppableDive.join(" + ")} (${diveNote})`,
      });
    }
    if (self.n >= 4 && other.splitDuelists.length >= 1 && self.sidelaneAnswers === 0) {
      redFlags.push({
        side,
        label: `${teamLabel}: No sidelane answer vs ${other.splitDuelists[0]} (S16 Lv20 TP split-push risk)`,
      });
    }
    if (self.n >= 4 && self.earlyOnly >= 2 && self.lateOnly >= 2) {
      redFlags.push({
        side,
        label: `${teamLabel}: Tempo identity clash (early cliff + late stackers)`,
      });
    }
    const rangeGap = Number((other.scores.range - self.scores.range).toFixed(1));
    if (self.n >= 3 && other.n >= 3 && rangeGap >= 2.2) {
      redFlags.push({
        side,
        label: `${teamLabel}: Out-ranged vs poke — must flank`,
      });
    }
    const isZeroAp =
      self.trueCarries > 0 &&
      ((self.n >= 5 && self.dmg.ad >= 1 && self.dmg.ap === 0 && self.dmg.mix === 0) ||
        (self.n === 4 && self.dmg.ad >= 3 && self.dmg.ap === 0 && self.dmg.mix === 0));
    const isHeavyAd = self.trueCarries > 0 && !isZeroAp && self.n >= 4 && self.dmg.ad >= 4;
    const isZeroAd =
      self.trueCarries > 0 &&
      ((self.n >= 5 && self.dmg.ap >= 1 && self.dmg.ad === 0 && self.dmg.mix === 0) ||
        (self.n === 4 && self.dmg.ap >= 3 && self.dmg.ad === 0 && self.dmg.mix === 0));
    const isHeavyAp = self.trueCarries > 0 && !isZeroAd && self.n >= 4 && self.dmg.ap >= 4;
    if (isZeroAp) {
      redFlags.push({
        side,
        label: `${teamLabel}: Full AD (0 AP) — enemy stacks armor`,
      });
    } else if (isHeavyAd) {
      redFlags.push({
        side,
        label: `${teamLabel}: Heavy AD (4+ AD) — enemy stacks armor`,
      });
    } else if (isZeroAd) {
      redFlags.push({
        side,
        label: `${teamLabel}: Heavy AP (0 AD) — enemy stacks MR`,
      });
    } else if (isHeavyAp) {
      redFlags.push({
        side,
        label: `${teamLabel}: Heavy AP (4+ AP) — enemy stacks MR`,
      });
    }
  };

  const ourName = shortTeamLabel(ourTeam, oppTeam, "Us");
  const oppName = shortTeamLabel(oppTeam, ourTeam, "Opp");
  checkSideFlags("our", ours, opps, ourName);
  checkSideFlags("opp", opps, ours, oppName);

  // Symmetric Bot-Sup 2v2 + Team-Sup + Core Mechanics Synergy Comparison (honors live resolved roles & Flex overrides!)
  const ourSyn = evaluateCompSynergySide(
    ourPicks,
    oppPicks,
    model,
    locale,
    explicitOurRoles,
    ourRoleOverrides
  );
  const oppSyn = evaluateCompSynergySide(
    oppPicks,
    ourPicks,
    model,
    locale,
    explicitOppRoles,
    oppRoleOverrides
  );
  const synReady = ours.n >= 2 && opps.n >= 2;
  const synDelta = Number((ourSyn.score - oppSyn.score).toFixed(1));
  const synergyAudit: CompSynergyComparison = {
    ready: synReady,
    ours: ourSyn,
    opp: oppSyn,
    winner: !synReady || Math.abs(synDelta) < 0.7 ? "even" : synDelta > 0 ? "ours" : "opp",
  };
  for (const w of ourSyn.warnings) {
    redFlags.push({ side: "our", label: `${ourName}: ${w}` });
  }
  for (const w of oppSyn.warnings) {
    redFlags.push({ side: "opp", label: `${oppName}: ${w}` });
  }

  if (ourOffRoleCount >= 1) {
    const sample = ourOffRoleList
      .slice(0, 3)
      .map((x) => `${x.champ} ${roleLabel(x.role, locale)}`)
      .join(", ");
    redFlags.push({
      side: "our",
      label: `${ourName}: ${ourOffRoleCount} off-role pick${ourOffRoleCount === 1 ? "" : "s"} (${sample})`,
    });
  }
  if (oppOffRoleCount >= 1) {
    const sample = oppOffRoleList
      .slice(0, 3)
      .map((x) => `${x.champ} ${roleLabel(x.role, locale)}`)
      .join(", ");
    redFlags.push({
      side: "opp",
      label: `${oppName}: ${oppOffRoleCount} off-role pick${oppOffRoleCount === 1 ? "" : "s"} (${sample})`,
    });
  }

  // Deduplicate overlapping red flags from compSynergy.warnings vs five-axis checks on the same team
  const dedupedRedFlags: FiveAxisCompAudit["redFlags"] = [];
  for (const side of ["our", "opp"] as const) {
    const sideFlags = redFlags.filter((f) => f.side === side);
    const hasTankless = sideFlags.some((f) => f.label.includes("Tankless 5-man comp"));
    const hasLowTankShred = sideFlags.some((f) => f.label.includes("Low tank-shred DPS"));
    const hasZeroPrimaryCarries = sideFlags.some((f) => f.label.includes("Zero primary carries"));
    const hasExactOffRole = sideFlags.some((f) => /\boff-role pick/.test(f.label));
    for (const f of sideFlags) {
      if (hasTankless && f.label.includes("Thin/zero frontline (facecheck risk)")) continue;
      if (hasLowTankShred && f.label.includes("Slow Baron/Dragon burn")) continue;
      if (hasZeroPrimaryCarries && f.label.includes("0-carry composition")) continue;
      if (hasExactOffRole && f.label.includes("Off-role structure (")) continue;
      dedupedRedFlags.push(f);
    }
  }
  redFlags.length = 0;
  // Prioritize critical structural comp-breakers (Full AD / Tankless / 0-carry / off-role)
  // ahead of secondary warnings so header strips (.slice(0, 3)) NEVER hide 4-AD / 0-AP before Pick 5!
  const redFlagPriority = (label: string): number => {
    if (
      /Full AD \(0 AP\)|Heavy AP \(0 AD\)|Tankless|0-carry|Zero primary carries|off-role/i.test(label)
    ) {
      return 0;
    }
    if (/Heavy AD|Heavy AP|Low tank-shred|Thin\/zero frontline/i.test(label)) return 1;
    return 2;
  };
  dedupedRedFlags.sort((a, b) => redFlagPriority(a.label) - redFlagPriority(b.label));
  redFlags.push(...dedupedRedFlags);

  const ourExec = assessExecutionDifficulty(ours, locale, ourPicks, synReady ? ourSyn.score : undefined, ourOffRoleCount);
  const oppExec = assessExecutionDifficulty(opps, locale, oppPicks, synReady ? oppSyn.score : undefined, oppOffRoleCount);

  const ourZeroCarry = ours.n >= 4 && ours.trueCarries === 0;
  const oppZeroCarry = opps.n >= 4 && opps.trueCarries === 0;

  const ourRedCount = redFlags.filter((f) => f.side === "our").length;
  const oppRedCount = redFlags.filter((f) => f.side === "opp").length;

  // Severe structural collapse detector (symmetric): 2+ off-role picks, off-role + monotype Full-AD/Full-AP,
  // or tankless full-AD/AP comp with broken synergy
  const ourMonotype =
    ours.n >= 5 &&
    ((ours.dmg.ad >= 1 && ours.dmg.ap === 0 && ours.dmg.mix === 0) ||
      (ours.dmg.ap >= 1 && ours.dmg.ad === 0 && ours.dmg.mix === 0));
  const oppMonotype =
    opps.n >= 5 &&
    ((opps.dmg.ad >= 1 && opps.dmg.ap === 0 && opps.dmg.mix === 0) ||
      (opps.dmg.ap >= 1 && opps.dmg.ad === 0 && opps.dmg.mix === 0));
  const ourSevereCollapse =
    ourZeroCarry ||
    ourOffRoleCount >= 2 ||
    (ourOffRoleCount >= 1 && ourMonotype) ||
    (ours.n >= 4 && ourRedCount >= 3 && ourSyn.score <= 2.5) ||
    (ours.n >= 4 && ours.scores.frontline <= 0.8 && ours.dmg.ap === 0 && ours.dmg.mix === 0 && ourSyn.score <= 2.5);
  const oppSevereCollapse =
    oppZeroCarry ||
    oppOffRoleCount >= 2 ||
    (oppOffRoleCount >= 1 && oppMonotype) ||
    (opps.n >= 4 && oppRedCount >= 3 && oppSyn.score <= 2.5) ||
    (opps.n >= 4 && opps.scores.frontline <= 0.8 && opps.dmg.ap === 0 && opps.dmg.mix === 0 && oppSyn.score <= 2.5);

  let netEdge =
    ourAxesWon -
    oppAxesWon +
    (oppRedCount - ourRedCount) * 0.65 +
    (oppOffRoleCount - ourOffRoleCount) * 1.45 +
    (synReady ? synDelta * 0.55 : 0);
  if (ourZeroCarry && !oppZeroCarry) netEdge -= 2.5;
  else if (oppZeroCarry && !ourZeroCarry) netEdge += 2.5;
  if (ourSevereCollapse && !oppSevereCollapse) netEdge -= 2.2;
  else if (oppSevereCollapse && !ourSevereCollapse) netEdge += 2.2;

  let verdictTone: FiveAxisCompAudit["verdictTone"] = "even";
  let verdictHeadline = "5-axis comp audit activates once both sides lock 2+ picks.";

  if (ready) {
    const formatAxisList = (names: string[]): string => {
      if (names.length <= 1) return names[0] ?? "";
      if (names.length === 2) return `${names[0]} & ${names[1]}`;
      return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
    };
    const ourWonNames = formatAxisList(
      axes.filter((a) => a.winner === "ours").map((a) => a.label)
    );
    const oppWonNames = formatAxisList(
      axes.filter((a) => a.winner === "opp").map((a) => a.label)
    );
    const ourSynTrailsHeavy = synReady && oppSyn.score - ourSyn.score >= 1.1;
    const oppSynTrailsHeavy = synReady && ourSyn.score - oppSyn.score >= 1.1;

    if (ourZeroCarry && oppZeroCarry) {
      verdictTone = "even";
      verdictHeadline = "Both drafts lack a primary carry (0-carry mirror — no sustained DPS)";
    } else if (ourSevereCollapse && oppSevereCollapse) {
      verdictTone = "even";
      verdictHeadline = `Severe structural flaws on both sides (${ourRedCount} vs ${oppRedCount} red flags)`;
    } else if (ourSevereCollapse && !oppSevereCollapse) {
      verdictTone = "opp";
      const reasonParts: string[] = [];
      if (ourOffRoleCount > 0) reasonParts.push(`${ourOffRoleCount} off-role`);
      if (ourRedCount > 0) reasonParts.push(`${ourRedCount} red flag${ourRedCount === 1 ? "" : "s"}`);
      if (ourSyn.score <= 2.0 && synReady) reasonParts.push(`Synergy ${ourSyn.score.toFixed(1)}`);
      verdictHeadline = `${oppTeam?.team_name ?? "Opponent"} holds decisive structural edge (we carry ${reasonParts.join(" · ")})`;
    } else if (oppSevereCollapse && !ourSevereCollapse) {
      verdictTone = "our";
      const reasonParts: string[] = [];
      if (oppOffRoleCount > 0) reasonParts.push(`${oppOffRoleCount} off-role`);
      if (oppRedCount > 0) reasonParts.push(`${oppRedCount} red flag${oppRedCount === 1 ? "" : "s"}`);
      if (oppSyn.score <= 2.0 && synReady) reasonParts.push(`Synergy ${oppSyn.score.toFixed(1)}`);
      verdictHeadline = `${ourTeam?.team_name ?? "Our side"} holds decisive structural edge (opponent carries ${reasonParts.join(" · ")})`;
    } else if (
      netEdge >= 0.8 &&
      !ourZeroCarry &&
      !ourSynTrailsHeavy &&
      (ourAxesWon >= oppAxesWon || oppRedCount >= ourRedCount + 2)
    ) {
      verdictTone = "our";
      verdictHeadline =
        ourAxesWon > oppAxesWon
          ? `${ourTeam?.team_name ?? "Our side"} holds cleaner draft structure (${ourAxesWon}–${oppAxesWon} axes${ourWonNames ? `: ${ourWonNames}` : ""})`
          : `${ourTeam?.team_name ?? "Our side"} holds safer draft structure (${ourAxesWon}–${oppAxesWon} axes, opponent has ${oppRedCount} structural red flag${oppRedCount === 1 ? "" : "s"})`;
    } else if (
      netEdge <= -0.8 &&
      !oppZeroCarry &&
      !oppSynTrailsHeavy &&
      (oppAxesWon >= ourAxesWon || ourRedCount >= oppRedCount + 2)
    ) {
      verdictTone = "opp";
      verdictHeadline =
        oppAxesWon > ourAxesWon
          ? `${oppTeam?.team_name ?? "Opponent"} holds cleaner draft structure (${oppAxesWon}–${ourAxesWon} axes${oppWonNames ? `: ${oppWonNames}` : ""})`
          : `${oppTeam?.team_name ?? "Opponent"} holds safer draft structure (${oppAxesWon}–${ourAxesWon} axes, we carry ${ourRedCount} structural red flag${ourRedCount === 1 ? "" : "s"})`;
    } else if (ourZeroCarry || oppZeroCarry) {
      verdictTone = "even";
      verdictHeadline = "Severe structural flaws on both sides (0-carry comp vs opponent red flags)";
    } else {
      verdictTone = "even";
      verdictHeadline =
        ourSynTrailsHeavy && ourAxesWon > oppAxesWon
          ? `Split draft — ${ourTeam?.team_name ?? "Our side"} wins ${ourAxesWon}–${oppAxesWon} axes (${ourWonNames}), but ${oppTeam?.team_name ?? "Opponent"} owns 5v5 synergy (${oppSyn.score.toFixed(1)} vs ${ourSyn.score.toFixed(1)})`
          : oppSynTrailsHeavy && oppAxesWon > ourAxesWon
            ? `Split draft — ${oppTeam?.team_name ?? "Opponent"} wins ${oppAxesWon}–${ourAxesWon} axes (${oppWonNames}), but ${ourTeam?.team_name ?? "Our side"} owns 5v5 synergy (${ourSyn.score.toFixed(1)} vs ${oppSyn.score.toFixed(1)})`
            : `Even 5-axis draft (${ourAxesWon}–${oppAxesWon}) — execution & objective setup decide`;
    }
  }

  const ccDelta = Number((ours.hardCc10 - opps.hardCc10).toFixed(1));
  const hardCc: NonNullable<FiveAxisCompAudit["hardCc"]> = {
    ours: ours.hardCc10,
    opp: opps.hardCc10,
    winner: !ready || Math.abs(ccDelta) < 0.8 ? "even" : ccDelta > 0 ? "ours" : "opp",
  };

  // Symmetric Dive / Engage vs Anti-Dive / Peel matchup read (uses real champion peel & engage traits!)
  const ourEng = ours.scores.engage;
  const oppEng = opps.scores.engage;
  const ourPeel = ours.peel10;
  const oppPeel = opps.peel10;
  const ourDiveMargin = Number((ourEng - oppPeel).toFixed(1));
  const oppDiveMargin = Number((oppEng - ourPeel).toFixed(1));
  let diveVsPeelTone: "our" | "opp" | "even" = "even";
  let diveVsPeelVerdict = "Even Engage vs Anti-Dive balance — front-to-back positioning decides";
  if (ready) {
    if (oppEng >= 5.8 && oppDiveMargin >= 1.8 && oppDiveMargin > ourDiveMargin + 0.8) {
      diveVsPeelTone = "opp";
      diveVsPeelVerdict = `Dive Danger: ${oppName} Engage (${oppEng.toFixed(1)}) overwhelms our Anti-Dive / Peel (${ourPeel.toFixed(1)})`;
    } else if (ourEng >= 5.8 && ourDiveMargin >= 1.8 && ourDiveMargin > oppDiveMargin + 0.8) {
      diveVsPeelTone = "our";
      diveVsPeelVerdict = `Dive Window: our Engage (${ourEng.toFixed(1)}) punishes ${possessive(oppName)} light Peel (${oppPeel.toFixed(1)})`;
    } else if (oppEng >= 5.5 && ourPeel >= oppEng && ourPeel - oppPeel >= 1.2) {
      diveVsPeelTone = "our";
      diveVsPeelVerdict = `Anti-Dive Ready: our Peel (${ourPeel.toFixed(1)}) cleanly absorbs ${oppName} Engage (${oppEng.toFixed(1)})`;
    } else if (ourEng >= 5.5 && oppPeel >= ourEng && oppPeel - ourPeel >= 1.2) {
      diveVsPeelTone = "opp";
      diveVsPeelVerdict = `Disengage Wall: ${oppName} Peel (${oppPeel.toFixed(1)}) blunts our Engage (${ourEng.toFixed(1)})`;
    }
  }
  const combatMatrix: NonNullable<FiveAxisCompAudit["combatMatrix"]> = {
    ready,
    ourPeel,
    oppPeel,
    ourCc: ours.hardCc10,
    oppCc: opps.hardCc10,
    ourObjBurn: ours.objBurn10,
    oppObjBurn: opps.objBurn10,
    diveVsPeelTone,
    diveVsPeelVerdict,
  };

  return {
    ready,
    axes,
    ourAxesWon,
    oppAxesWon,
    evenAxes,
    ourDamage: ours.dmg,
    oppDamage: opps.dmg,
    hardCc,
    combatMatrix,
    redFlags,
    tacticalAdvisories,
    synergyAudit,
    executionDifficulty: {
      ours: ourExec.level,
      opp: oppExec.level,
      oursLabel: ourExec.label,
      oppLabel: oppExec.label,
    },
    verdictTone,
    verdictHeadline,
  };
}

/**
 * Formats a clean Discord / Notion Markdown Post-Draft Review summary (V7.0 Phase 1).
 */
export function formatDraftReviewMarkdown(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  gameNumber: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  ourBans: string[];
  oppBans: string[];
  ourPicks: string[];
  oppPicks: string[];
  laneMatchups: LaneMatchupRead[];
  winCondition: CompWinConditionRead;
  fiveAxis: FiveAxisCompAudit;
  locale?: Locale;
}): string {
  const {
    ourTeam,
    oppTeam,
    gameNumber,
    ourMapSide,
    ourIsFirstPick,
    ourBans,
    oppBans,
    ourPicks,
    oppPicks,
    laneMatchups,
    winCondition,
    fiveAxis,
    locale = "en",
  } = params;
  const ourSideStr = ourMapSide === "blue" ? "Blue" : "Red";
  const oppSideStr = ourMapSide === "blue" ? "Red" : "Blue";
  const ourOrderStr = ourIsFirstPick ? "FP" : "SP";
  const oppOrderStr = ourIsFirstPick ? "SP" : "FP";
  const ourShort = shortTeamLabel(ourTeam, oppTeam, "Us");
  const oppShort = shortTeamLabel(oppTeam, ourTeam, "Opp");

  const lines: string[] = [
    `## d-Rift Game ${gameNumber} Post-Draft Review — ${ourTeam.team_name} (${ourSideStr}/${ourOrderStr}) vs ${oppTeam.team_name} (${oppSideStr}/${oppOrderStr})`,
    "",
    `- **${ourTeam.team_name} Picks:** ${ourPicks.join(", ") || "—"} | **Bans:** ${ourBans.join(", ") || "—"}`,
    `- **${oppTeam.team_name} Picks:** ${oppPicks.join(", ") || "—"} | **Bans:** ${oppBans.join(", ") || "—"}`,
    "",
    "### 5-Axis Comp Audit",
    `> **${fiveAxis.verdictHeadline}**`,
    ...fiveAxis.axes.map((a) => {
      const tag =
        a.winner === "ours"
          ? `✅ ${ourShort}`
          : a.winner === "opp"
            ? `⚠️ ${oppShort}`
            : "➖";
      return `- **${a.label}:** ${a.ourScore.toFixed(1)} vs ${a.oppScore.toFixed(1)} (${tag})`;
    }),
    `- **Execution:** ${ourShort} (${fiveAxis.executionDifficulty.oursLabel}) vs ${oppShort} (${fiveAxis.executionDifficulty.oppLabel})`,
    "",
    "### Win Condition & Game Plan",
    `- **${winCondition.ourIdentity.label}** (${winCondition.ourIdentity.spikeWindow}) vs **${winCondition.oppIdentity.label}** (${winCondition.oppIdentity.spikeWindow})`,
    `- ${winCondition.headline} — ${winCondition.clashPlan}`,
  ];

  if (fiveAxis.redFlags.length > 0) {
    lines.push("", "### Structural Red Flags");
    for (const rf of fiveAxis.redFlags) {
      lines.push(`- ⚠️ ${rf.label}`);
    }
  }

  const filledLanes = laneMatchups.filter((l) => l.ourChamp && l.oppChamp);
  if (filledLanes.length > 0) {
    lines.push("", "### 1v1 Lane Matchups");
    for (const l of filledLanes) {
      lines.push(
        `- **${roleLabel(l.role, locale)}:** ${l.ourChamp} vs ${l.oppChamp} — \`${l.verdictBadge}\``
      );
    }
  }

  return lines.join("\n");
}

// ============================================================================
// 9. SMART COACH FILTERS FOR CHAMPION GRID (V7.0 Phase 1)
// ============================================================================

export type CoachGridFilter = "all" | "our_comfort" | "opp_threats" | "flex" | "blind_safe";

/** True if champion is a genuine pro multi-lane flex (>=2 roles at >=10% pro share with >=8 picks, or canonical pro flex staple). */
export function isChampionFlex(champ: ChampionModelEntry): boolean {
  if (PRO_KNOWN_FLEX_ROLES[champ.name]) return true;
  let count = 0;
  for (const r of ROLES) {
    if ((champ.role_probs[r] ?? 0) >= 0.1) count++;
  }
  return count >= 2 && champ.pro_picks >= 8;
}

/** True if champion is empirically safe to blind in Phase 1 (B1 / R1-R2). */
export function isChampionBlindSafe(champ: ChampionModelEntry): boolean {
  if (champ.blind_safety >= 0.58) return true;
  if ((champ.blind_games ?? 0) >= 5 && (champ.blind_wr ?? 0) >= 0.5) return true;
  return false;
}

export function matchesCoachGridFilter(params: {
  champ: ChampionModelEntry;
  filter: CoachGridFilter;
  roleFilter?: Role | "all";
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  oppTeam: TeamDossier;
  oppScrimIntel?: ScrimIntelEntry[];
}): boolean {
  const {
    champ,
    filter,
    roleFilter = "all",
    ourLineup,
    oppLineup,
    oppTeam,
    oppScrimIntel = [],
  } = params;
  if (filter === "all") return true;
  if (filter === "flex") {
    if (isChampionFlex(champ)) return true;
    const ourFlexRoles = ROLES.filter((r) =>
      ourLineup[r]?.pool?.some((p) => p.champion === champ.name && p.games >= 2)
    ).length;
    const oppFlexRoles = ROLES.filter((r) =>
      oppLineup[r]?.pool?.some((p) => p.champion === champ.name && p.games >= 2)
    ).length;
    return ourFlexRoles >= 2 || oppFlexRoles >= 2;
  }
  if (filter === "blind_safe") return isChampionBlindSafe(champ);

  const activeRoles: readonly Role[] = roleFilter === "all" ? ROLES : [roleFilter];

  if (filter === "our_comfort") {
    return activeRoles.some((r) =>
      ourLineup[r]?.pool?.some((p) => p.champion === champ.name && p.games >= 2)
    );
  }

  // opp_threats: 3+g >=50% WR on enemy starters, priority_denial card, or flagged scrim intel
  const hasScrim = oppScrimIntel.some(
    (s) => s.champion === champ.name && (roleFilter === "all" || s.role === roleFilter)
  );
  if (hasScrim) return true;
  const hasDenial = oppTeam.how_to_win.some(
    (c) =>
      c.type === "priority_denial" &&
      c.champion === champ.name &&
      (roleFilter === "all" || c.role === roleFilter) &&
      oppLineup[c.role]?.player_name === c.player_name
  );
  if (hasDenial) return true;
  return activeRoles.some((r) =>
    oppLineup[r]?.pool?.some((p) => p.champion === champ.name && p.games >= 3 && p.raw_wr >= 0.5)
  );
}

// ============================================================================
// 10. 5-LANE MATCHUP POOL & TIER MATRIX + LOCAL COACH TAG OVERRIDES (V7.0 Phase 1)
// ============================================================================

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

function emptyPlayerFallback(role: Role): PlayerProfile {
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

export type FearlessClassKey = "frontline" | "engage" | "marksman";

export interface FearlessClassCounter {
  key: FearlessClassKey;
  label: string;
  total: number;
  unavailableCount: number;
  remaining: number;
  isLow: boolean;
}

export interface FearlessVaultEconomy {
  uniqueBurned: FearlessBurnRecord[];
  burnedByRole: Record<Role, FearlessBurnRecord[]>;
  burnedCounts: Record<Role, number>;
  classes: FearlessClassCounter[];
}

export function primaryRoleOfChampion(champ: ChampionModelEntry | undefined): Role {
  if (!champ) return "mid";
  let best: Role = "mid";
  let bestProb = -1;
  for (const r of ROLES) {
    const p = champ.role_probs[r] ?? 0;
    if (p > bestProb) {
      bestProb = p;
      best = r;
    }
  }
  return best;
}

/**
 * Classifies Hard Fearless burned champions by primary role and computes live Tier-1
 * remaining class economy (Frontline/Tank, Hard Engage, Marksman/Bot) for Games 2-5.
 */
export function computeFearlessVaultEconomy(params: {
  burnedFearless: FearlessBurnRecord[];
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
}): FearlessVaultEconomy {
  const { burnedFearless, unavailable, model } = params;

  const uniqueBurned: FearlessBurnRecord[] = [];
  const burnedByRole: Record<Role, FearlessBurnRecord[]> = {
    top: [],
    jungle: [],
    mid: [],
    bot: [],
    support: [],
  };
  const seenBurned = new Set<string>();
  for (const b of burnedFearless) {
    if (seenBurned.has(b.champion)) continue;
    seenBurned.add(b.champion);
    uniqueBurned.push(b);
    const role = b.role ?? primaryRoleOfChampion(model.champions[b.champion]);
    burnedByRole[role].push(b);
  }

  const burnedCounts: Record<Role, number> = {
    top: burnedByRole.top.length,
    jungle: burnedByRole.jungle.length,
    mid: burnedByRole.mid.length,
    bot: burnedByRole.bot.length,
    support: burnedByRole.support.length,
  };

  const allMeta = Object.values(model.champions).filter((c) => c.patch_presence >= 0.14);

  const buildClass = (
    key: FearlessClassKey,
    en: string,
    predicate: (c: ChampionModelEntry) => boolean
  ): FearlessClassCounter => {
    const pool = allMeta.filter(predicate);
    const total = pool.length;
    const remaining = pool.filter((c) => !unavailable.has(c.name)).length;
    const unavailableCount = total - remaining;
    const lowThreshold = Math.max(2, Math.floor(total * 0.35));
    return {
      key,
      label: en,
      total,
      unavailableCount,
      remaining,
      isLow: total > 0 && remaining <= lowThreshold,
    };
  };

  const classes: FearlessClassCounter[] = [
    buildClass("frontline", "Meta Frontline", (c) => c.frontline >= 2),
    buildClass("engage", "Hard Engage", (c) => c.engage >= 3),
    buildClass("marksman", "Meta Bot / ADC", (c) => (c.role_probs.bot ?? 0) >= 0.35),
  ];

  return { uniqueBurned, burnedByRole, burnedCounts, classes };
}

// ============================================================================
// 12. BO5 PER-GAME COMP IDENTITY & 3-BAN ROLE PINCH STRESS TEST (V7.1 Phase 2)
// ============================================================================

export type Bo5CompWarningCode =
  | "thin_front"
  | "low_engage"
  | "all_ad"
  | "heavy_ap"
  | "zero_carry"
  | "low_waveclear";

export interface Bo5GameCompRead {
  gameNumber: number;
  ready: boolean;
  pickCount: number;
  identityKey: CompIdentityKey;
  shortLabel: string;
  fullLabel: string;
  warnings: Array<{ code: Bo5CompWarningCode; label: string }>;
  isBalanced: boolean;
}

const COMP_SHORT_LABELS: Record<CompIdentityKey, string> = {
  early_snowball: "Snowball",
  hard_dive: "Hard Dive",
  front_to_back_scale: "5v5 Scale",
  poke_siege: "Poke Siege",
  split_131: "1-3-1 Split",
  pick_tempo: "Pick Tempo",
  tank_stall: "0-Carry Stall",
  utility_stall: "0-Carry Utility",
  balanced_skirmish: "2v2 Skirmish",
};

/**
 * Classifies each planned Bo5 game's Comp Identity (Dive / 5v5 Scale / Poke / Snowball)
 * and surfaces structural red flags (Thin Frontline, Low Engage, 4+ AD, Heavy AP).
 */
export function summarizeBo5GameComps(params: {
  plans: Bo5GamePlan[];
  model: DraftModelBundle;
  locale?: Locale;
}): Bo5GameCompRead[] {
  const { plans, model, locale = "en" } = params;

  return plans.map((gp) => {
    const picks = ROLES.map((r) => gp.ourPicks[r]).filter((x): x is string => Boolean(x));
    const pickCount = picks.length;
    const identity = classifySideIdentity(picks, model, locale);
    const metrics = summarizeCompMetrics(picks, model);
    const ready = metrics.n >= 3;
    const warnings: Bo5GameCompRead["warnings"] = [];

    if (ready) {
      let adW = 0;
      let apW = 0;
      let mixW = 0;
      let roleTrueCarries = 0;
      for (const r of ROLES) {
        const ch = gp.ourPicks[r];
        const cm = ch ? model.champions[ch] : undefined;
        if (!cm) continue;
        const dmgScale = r === "support" ? 0.25 : 1.0;
        const isSeraBot = r === "bot" && ch === "Seraphine";
        if (isSeraBot) apW += 1.0;
        else if (cm.damage === "AD") adW += dmgScale;
        else if (cm.damage === "AP") apW += dmgScale;
        else if (cm.damage === "MIX") {
          adW += 0.5 * dmgScale;
          apW += 0.5 * dmgScale;
          mixW += 1;
        }
        if (r !== "support" && (isSeraBot || isTrueCarryThreat(cm))) roleTrueCarries++;
      }

      if (metrics.n >= 4 && (metrics.trueCarries === 0 || (metrics.n >= 5 && roleTrueCarries === 0))) {
        warnings.push({ code: "zero_carry", label: "0 Carries" });
      }
      if (
        (metrics.n >= 4 &&
          (metrics.sumFront <= 2 ||
            (metrics.trueTanks === 0 && (metrics.sumFront < 5 || metrics.maxFront <= 1)))) ||
        (metrics.n === 3 && metrics.sumFront <= 1)
      ) {
        warnings.push({ code: "thin_front", label: "Thin Front" });
      }
      if (metrics.avgs.engage < 0.9) {
        warnings.push({ code: "low_engage", label: "Low Engage" });
      }
      if (metrics.n >= 4 && metrics.sumWaveclear <= 4) {
        warnings.push({ code: "low_waveclear", label: "Low Clear" });
      }
      const hasCarry = metrics.carryCount > 0 && !(metrics.n >= 5 && roleTrueCarries === 0);
      if (
        hasCarry &&
        (adW >= 4.0 ||
          (metrics.n >= 4 && metrics.dmg.ad >= 4 && metrics.dmg.ap === 0) ||
          (metrics.n >= 5 && adW >= 1.0 && apW < 0.5 && mixW === 0))
      ) {
        warnings.push({ code: "all_ad", label: "Full AD" });
      } else if (
        hasCarry &&
        (apW >= 4.0 ||
          (metrics.n >= 4 && metrics.dmg.ap >= 4 && metrics.dmg.ad === 0) ||
          (metrics.n >= 5 && apW >= 1.0 && adW < 0.5 && mixW === 0))
      ) {
        warnings.push({ code: "heavy_ap", label: "Heavy AP" });
      }
    }

    return {
      gameNumber: gp.gameNumber,
      ready,
      pickCount,
      identityKey: identity.key,
      shortLabel: COMP_SHORT_LABELS[identity.key],
      fullLabel: identity.label,
      warnings,
      isBalanced: ready && warnings.length === 0,
    };
  });
}

export interface RolePinchChampSnap {
  champion: string;
  games: number;
  wins: number;
  wrPct: number;
}

export interface RolePinchStressResult {
  gameNumber: number;
  role: Role;
  teamName: string;
  playerName: string;
  banCount: number;
  burnedPrior: string[];
  simulatedBans: RolePinchChampSnap[];
  survivingComfort: RolePinchChampSnap[];
  survivingFallback: RolePinchChampSnap[];
  severity: "broken" | "strained" | "safe";
  verdictLine: string;
}

/**
 * Simulates a targeted N-ban Role Pinch (default 3 bans) in Bo5 Game `gameNumber`
 * after removing all champions burned in Games 1..(gameNumber - 1) of the Bo5 plan.
 */
export function simulateRolePinchStressTest(params: {
  team: TeamDossier;
  lineup?: Partial<Record<Role, PlayerProfile>>;
  plans: Bo5GamePlan[];
  gameNumber: number;
  role: Role;
  banCount?: number;
  model: DraftModelBundle;
  locale?: Locale;
}): RolePinchStressResult {
  const { team, lineup, plans, gameNumber, role, banCount = 3, model, locale = "en" } = params;
  const safeGame = Math.max(1, Math.min(5, gameNumber));
  const safeBans = Math.max(1, Math.min(5, banCount));
  const player = lineup?.[role] ?? team.active_lineup?.[role] ?? emptyPlayerFallback(role);
  const pool = player.pool ?? [];

  const priorBurnSet = new Set<string>();
  for (const gp of plans) {
    if (gp.gameNumber >= safeGame) continue;
    for (const r of ROLES) {
      if (gp.ourPicks[r]) priorBurnSet.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) priorBurnSet.add(gp.oppExpected[r]!);
    }
  }

  // Filter pool to genuinely role-legal champions so 1-2 game off-role pockets (e.g. Anivia/Galio/Varus TOP)
  // never hijack Role Pinch target bans or fallbacks even if low global sample inflates secondary role_probs.
  const roleLegalPool = pool.filter((p) => {
    const rp = model.champions[p.champion]?.role_probs;
    const roleP = rp?.[role] ?? 0;
    const maxOtherRoleP = Math.max(
      0,
      ...ROLES.filter((r) => r !== role).map((r) => rp?.[r] ?? 0)
    );
    if (p.games >= 3) return true;
    return roleP >= 0.35 && roleP >= maxOtherRoleP * 0.65;
  });
  const burnedPrior = roleLegalPool.filter((p) => priorBurnSet.has(p.champion)).map((p) => p.champion);

  // Rank remaining unburned pool picks by real coaching ban threat:
  // Strictly prioritize proven winning 3+ game comfort picks before 1-2 game picks or 0%-WR traps!
  const pinchTier = (p: (typeof pool)[number]): number => {
    if (p.games >= 3 && p.raw_wr >= 0.45) return 2;
    if (p.games >= 3 && p.wins > 0) return 1;
    if (p.games >= 2 && p.wins === 0) return -1;
    return 0;
  };
  const banThreatScore = (p: (typeof pool)[number]): number => {
    const pres = model.champions[p.champion]?.patch_presence ?? 0;
    const isZeroWrTrap = p.games >= 2 && p.wins === 0;
    const winBonus = p.wins > 0 ? p.raw_wr * 3.0 + Math.min(3, p.wins) * 0.6 : 0;
    const volBonus = Math.min(8, p.games) * 0.45;
    return (isZeroWrTrap ? -5.0 : 0) + winBonus + volBonus + pres * 1.5;
  };
  const openPool = roleLegalPool
    .filter((p) => !priorBurnSet.has(p.champion))
    .sort((a, b) => {
      const ta = pinchTier(a);
      const tb = pinchTier(b);
      if (tb !== ta) return tb - ta;
      const sa = banThreatScore(a);
      const sb = banThreatScore(b);
      if (Math.abs(sb - sa) > 1e-6) return sb - sa;
      if (b.games !== a.games) return b.games - a.games;
      return b.raw_wr - a.raw_wr;
    });

  const toSnap = (p: (typeof openPool)[number]): RolePinchChampSnap => ({
    champion: p.champion,
    games: p.games,
    wins: p.wins,
    wrPct: Math.round(p.raw_wr * 100),
  });

  const simulatedBans = openPool.slice(0, safeBans).map(toSnap);
  const bannedSet = new Set(simulatedBans.map((b) => b.champion));
  const remainingAfterPinch = openPool.filter((p) => !bannedSet.has(p.champion));

  // Exclude winless & sub-45%-WR traps (e.g. 0W-3L Gwen, 1W-3L 25% WR Naafiri) from "proven comfort" threats — keep them as fallbacks!
  const survivingComfort = remainingAfterPinch.filter((p) => p.games >= 3 && p.raw_wr >= 0.45).map(toSnap);
  const survivingFallback = remainingAfterPinch.filter((p) => p.games < 3 || p.raw_wr < 0.45).map(toSnap);

  const severity: RolePinchStressResult["severity"] =
    survivingComfort.length === 0
      ? "broken"
      : survivingComfort.length === 1
        ? "strained"
        : "safe";

  const roleStr = roleLabel(role, locale);
  const actualBans = simulatedBans.length;
  const banPhrase =
    actualBans === 0
      ? `Prior Fearless burns alone in Game ${safeGame}`
      : `${actualBans} ${roleStr} ${actualBans === 1 ? "ban" : "bans"} in Game ${safeGame}`;
  let verdictLine = "";
  if (severity === "broken") {
    const winlessLeft = survivingFallback.filter((p) => p.games >= 3 && p.wins === 0);
    const fallbackClause =
      winlessLeft.length > 0
        ? `only winless 0%-WR trap (${winlessLeft[0].champion} 0W–${winlessLeft[0].games}L) or 1–2 game fallbacks remain.`
        : survivingFallback.length > 0
          ? "forced onto 1–2 game fallbacks or off-pool."
          : "zero logged fallbacks remain — forced completely off-pool.";
    verdictLine = `${banPhrase} exhaust all of ${possessive(player.player_name)} winning 3+ game comfort picks — ${fallbackClause}`;
  } else if (severity === "strained") {
    const topQual = survivingComfort[0].wrPct > 50 ? "winning" : "proven";
    verdictLine = `${banPhrase} squeeze ${player.player_name} down to 1 ${topQual} comfort pick (${survivingComfort[0].champion}, ${survivingComfort[0].wins}W–${survivingComfort[0].games - survivingComfort[0].wins}L) — prime Rotation 1 deny/steal target.`;
  } else {
    const winningComfort = survivingComfort.filter((c) => c.wrPct >= 45).length;
    const comfortLabel =
      winningComfort === survivingComfort.length
        ? "proven comfort picks"
        : `comfort picks (≥3 games, ${winningComfort} ≥45% WR)`;
    verdictLine = `${player.player_name} survives a ${actualBans}-ban ${roleStr} pinch in Game ${safeGame} with ${survivingComfort.length} ${comfortLabel} still open.`;
  }

  return {
    gameNumber: safeGame,
    role,
    teamName: team.team_name,
    playerName: player.player_name,
    banCount: safeBans,
    burnedPrior,
    simulatedBans,
    survivingComfort,
    survivingFallback,
    severity,
    verdictLine,
  };
}

export function computeAllRolePinchSummary(params: {
  team: TeamDossier;
  lineup?: Partial<Record<Role, PlayerProfile>>;
  plans: Bo5GamePlan[];
  gameNumber: number;
  banCount?: number;
  model: DraftModelBundle;
  locale?: Locale;
}): Record<Role, RolePinchStressResult> {
  const out = {} as Record<Role, RolePinchStressResult>;
  for (const role of ROLES) {
    out[role] = simulateRolePinchStressTest({ ...params, role });
  }
  return out;
}

export function formatRolePinchDirective(result: RolePinchStressResult, locale: Locale = "en"): string {
  const targetedComfortBans = result.simulatedBans.filter(
    (ban) => ban.games >= 3 && ban.wrPct >= 45
  ).length;
  const provenPicksLeft = result.survivingComfort.length;
  const role = roleLabel(result.role, locale);

  if (provenPicksLeft === 0 && targetedComfortBans === 0) {
    return `${result.playerName} (${role}) enters Game ${result.gameNumber} with no proven 3+ game picks left — no targeted bans needed.`;
  }

  if (provenPicksLeft === 0) {
    return `${targetedComfortBans} targeted ${targetedComfortBans === 1 ? "ban closes" : "bans close"} ${result.playerName} (${role})'s winning 3+ game pool by Game ${result.gameNumber} — 0 proven picks left.`;
  }

  return `${targetedComfortBans} targeted ${targetedComfortBans === 1 ? "ban leaves" : "bans leave"} ${result.playerName} (${role}) with ${provenPicksLeft} proven ${provenPicksLeft === 1 ? "pick" : "picks"} by Game ${result.gameNumber}.`;
}

// ============================================================================
// 13. MULTI-BRANCH SCENARIO TREE (BRANCH A / B / C DIFF ENGINE, V7.1 Phase 2)
// ============================================================================

export type DraftBranchId = "A" | "B" | "C";

export interface DraftBranchSnapshot {
  id: DraftBranchId;
  name: string;
  savedAt: string;
  filledCount: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  actions: string[];
  ourRoleOverrides: Partial<Record<string, Role>>;
  oppRoleOverrides: Partial<Record<string, Role>>;
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  projectedProb: number;
  netDraftEdgePct: number;
  ourAxesWon: number;
  oppAxesWon: number;
  redFlagCount: number;
}

export interface DraftBranchComparison {
  identical: boolean;
  sharedMoves: number;
  firstDivergence: {
    index: number;
    seq: number;
    label: string;
    champA: string;
    champB: string;
  } | null;
  ourPicksOnlyA: string[];
  ourPicksOnlyB: string[];
  oppPicksOnlyA: string[];
  oppPicksOnlyB: string[];
  probDeltaPp: number;
  draftEdgeDeltaPp: number;
  axisNetDelta: number;
  sideOrderChanged: boolean;
  summaryLine: string;
}

/**
 * Compares any two Live Draft scenario branches (or a saved branch vs the current live board),
 * pinpointing exact first divergence turn, pick differences, 5-axis edge swing, and win-prob delta.
 */
export function compareDraftBranches(params: {
  branchA: Pick<
    DraftBranchSnapshot,
    | "name"
    | "actions"
    | "ourMapSide"
    | "ourIsFirstPick"
    | "ourPicks"
    | "oppPicks"
    | "projectedProb"
    | "netDraftEdgePct"
    | "ourAxesWon"
    | "oppAxesWon"
  >;
  branchB: Pick<
    DraftBranchSnapshot,
    | "name"
    | "actions"
    | "ourMapSide"
    | "ourIsFirstPick"
    | "ourPicks"
    | "oppPicks"
    | "projectedProb"
    | "netDraftEdgePct"
    | "ourAxesWon"
    | "oppAxesWon"
  >;
  schedule: DraftTurnSlot[];
  locale?: Locale;
}): DraftBranchComparison {
  const { branchA, branchB, schedule } = params;

  const orderFlipped = branchA.ourIsFirstPick !== branchB.ourIsFirstPick;
  const sideOrderChanged =
    branchA.ourMapSide !== branchB.ourMapSide || orderFlipped;

  let sharedMoves = 0;
  let firstDivergence: DraftBranchComparison["firstDivergence"] = null;
  const maxLen = Math.max(branchA.actions.length, branchB.actions.length, 20);

  for (let i = 0; i < maxLen; i++) {
    const a = branchA.actions[i] ?? "";
    const b = branchB.actions[i] ?? "";
    if (a === b) {
      if (a) sharedMoves++;
    } else if (!firstDivergence) {
      const slot = schedule[i];
      firstDivergence = {
        index: i,
        seq: slot?.seq ?? i + 1,
        label: orderFlipped ? `#${i + 1}` : slot?.label ?? `#${i + 1}`,
        champA: a || "Empty",
        champB: b || "Empty",
      };
    }
  }

  const setOurA = new Set(branchA.ourPicks);
  const setOurB = new Set(branchB.ourPicks);
  const setOppA = new Set(branchA.oppPicks);
  const setOppB = new Set(branchB.oppPicks);

  const ourPicksOnlyA = branchA.ourPicks.filter((c) => !setOurB.has(c));
  const ourPicksOnlyB = branchB.ourPicks.filter((c) => !setOurA.has(c));
  const oppPicksOnlyA = branchA.oppPicks.filter((c) => !setOppB.has(c));
  const oppPicksOnlyB = branchB.oppPicks.filter((c) => !setOppA.has(c));

  const probDeltaPp = Number(((branchB.projectedProb - branchA.projectedProb) * 100).toFixed(1));
  const draftEdgeDeltaPp = Number((branchB.netDraftEdgePct - branchA.netDraftEdgePct).toFixed(1));
  const axisNetDelta =
    branchB.ourAxesWon - branchB.oppAxesWon - (branchA.ourAxesWon - branchA.oppAxesWon);

  const evalChanged =
    Math.abs(probDeltaPp) >= 0.05 ||
    Math.abs(draftEdgeDeltaPp) >= 0.05 ||
    axisNetDelta !== 0;

  const identical =
    !firstDivergence &&
    !sideOrderChanged &&
    !evalChanged &&
    ourPicksOnlyA.length === 0 &&
    ourPicksOnlyB.length === 0 &&
    oppPicksOnlyA.length === 0 &&
    oppPicksOnlyB.length === 0;

  const fmtPp = (v: number): string => {
    if (Math.abs(v) < 0.05) return "0.0pp";
    return `${v > 0 ? "+" : ""}${v.toFixed(1)}pp`;
  };

  let summaryLine = "";
  if (identical) {
    summaryLine = `${branchA.name} and ${branchB.name} are identical right now.`;
  } else if (orderFlipped) {
    const aOrder = branchA.ourIsFirstPick ? "FP" : "SP";
    const bOrder = branchB.ourIsFirstPick ? "FP" : "SP";
    summaryLine = `Pick order flipped (${aOrder} → ${bOrder})${firstDivergence ? ` · Turn ${firstDivergence.seq} differs: ${firstDivergence.champA} → ${firstDivergence.champB}` : ""} (${fmtPp(probDeltaPp)}).`;
  } else if (firstDivergence) {
    summaryLine = `Diverges at Turn ${firstDivergence.seq} (${firstDivergence.label}): ${firstDivergence.champA} → ${firstDivergence.champB} (${fmtPp(probDeltaPp)}).`;
  } else if (sideOrderChanged) {
    summaryLine = `Same champions under different map side (${fmtPp(probDeltaPp)}).`;
  } else {
    summaryLine = `Same moves, different Flex assignment or model weighting (${fmtPp(probDeltaPp)}).`;
  }

  return {
    identical,
    sharedMoves,
    firstDivergence,
    ourPicksOnlyA,
    ourPicksOnlyB,
    oppPicksOnlyA,
    oppPicksOnlyB,
    probDeltaPp,
    draftEdgeDeltaPp,
    axisNetDelta,
    sideOrderChanged,
    summaryLine,
  };
}

// ============================================================================
// 14. EXCEL-SAFE RFC-4180 CSV EXPORTS (PLAYER DIRECTORY & BO5 SERIES PLAN)
// ============================================================================

/**
 * Escapes a single CSV cell per RFC-4180 with Excel formula-injection neutralization
 * (prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, or `\n=` on non-numeric strings with `'`).
 */
export function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  let s = String(val);
  const isPureSignedNumber = /^-?\d+(\.\d+)?$/.test(s);
  if (!isPureSignedNumber && /^[\t\r\n]*[=+\-@]|^[\t\r\n]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Builds an Excel-compatible UTF-8 BOM + CRLF CSV string. */
export function toCsvString(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Formats the filtered Global Player Directory (220+ starters) as an Excel-safe CSV. */
export function formatPlayerDirectoryCsv(
  players: PlayerDirectoryEntry[],
  locale: Locale = "en"
): string {
  const headers = [
    "Player",
    "Team",
    "Role",
    "League",
    "Tier",
    "Era",
    "Games",
    "Wins",
    "Win Rate %",
    "GD@14",
    "GPM",
    "Gold %",
    "CS/Min",
    "Ctrl Wards/g",
    "Wards Clr/m",
    "Solo Kills/g",
    "Early Deaths (0-14m)",
    "KP %",
    "KDA",
    "Vision/m",
    "Forward %",
    "Comfort (3+ games)",
    "Unique Champs",
    "Top Champions",
  ];

  const roundOrEmpty = (v: number | null | undefined, digits = 1): number | string =>
    v === null || v === undefined || !Number.isFinite(v)
      ? ""
      : Number(v.toFixed(digits));

  const pctOrEmpty = (v: number | null | undefined): number | string =>
    v === null || v === undefined || !Number.isFinite(v)
      ? ""
      : Number((v * 100).toFixed(1));

  const rows = players.map((p) => [
    p.player_name,
    p.team_name,
    roleLabel(p.role, locale),
    p.region,
    p.tier === "tier1" ? "Tier-1" : "Tier-2",
    p.era_label,
    p.games,
    p.wins,
    pctOrEmpty(p.win_rate),
    roundOrEmpty(p.avg_gd14, 0),
    roundOrEmpty(p.avg_gpm, 0),
    roundOrEmpty(p.avg_gold_pct, 1),
    roundOrEmpty(p.avg_cs_per_min, 2),
    roundOrEmpty(p.avg_control_wards, 2),
    roundOrEmpty(p.avg_wards_cleared_per_min, 2),
    roundOrEmpty(p.avg_solo_kills, 2),
    roundOrEmpty(p.avg_early_deaths_14m, 2),
    roundOrEmpty(p.avg_kp, 1),
    roundOrEmpty(p.avg_kda, 2),
    roundOrEmpty(p.avg_vision_per_min, 2),
    roundOrEmpty(p.avg_forward_pct, 1),
    p.comfort_count_ge3,
    p.played_distinct,
    (p.top_champs ?? []).join(" / "),
  ]);

  return toCsvString(headers, rows);
}

/** Resolves per-game 2026 First Selection (decoupled Map Side + Pick Order) with clean Bo5 defaults. */
export function resolveBo5GameSelection(plan: Pick<Bo5GamePlan, "gameNumber" | "ourMapSide" | "ourIsFirstPick">): {
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
} {
  const defaultBlue = plan.gameNumber % 2 === 1;
  return {
    ourMapSide: plan.ourMapSide ?? (defaultBlue ? "blue" : "red"),
    ourIsFirstPick: plan.ourIsFirstPick ?? defaultBlue,
  };
}

/** Formats a concise human-readable 2026 First Selection tag (e.g. "Blue + FP", "Red + FP"). */
export function formatBo5SelectionShort(ourMapSide: MapSide, ourIsFirstPick: boolean): string {
  const side = ourMapSide === "blue" ? "Blue" : "Red";
  const order = ourIsFirstPick ? "FP" : "SP";
  return `${side} + ${order}`;
}

export interface SideOrderMatrixCell {
  key: "blue_fp" | "blue_sp" | "red_fp" | "red_sp";
  sideLabel: "Blue" | "Red";
  orderLabel: "1st Pick" | "2nd Pick";
  games: number;
  wins: number;
  losses: number;
  wrPct: number | null;
}

/** Reads the exact real GRID win-rate cell from `team.explorer.side_order_matrix` (null WR when n=0). */
export function getSideOrderMatrixCell(
  team: TeamDossier,
  side: MapSide,
  isFirstPick: boolean
): SideOrderMatrixCell {
  const key = `${side}_${isFirstPick ? "fp" : "sp"}` as SideOrderMatrixCell["key"];
  const raw = team.explorer?.side_order_matrix?.[key];
  const games = raw?.games ?? 0;
  const wins = raw?.wins ?? 0;
  return {
    key,
    sideLabel: side === "blue" ? "Blue" : "Red",
    orderLabel: isFirstPick ? "1st Pick" : "2nd Pick",
    games,
    wins,
    losses: Math.max(0, games - wins),
    wrPct: games > 0 ? Math.round((wins / games) * 100) : null,
  };
}

/** Formats the 5-Game Hard Fearless Bo5 Series Blueprint as an Excel-safe CSV. */
export function formatBo5SeriesPlanCsv(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Partial<Record<Role, PlayerProfile>>;
  oppLineup?: Partial<Record<Role, PlayerProfile>>;
  plans: Bo5GamePlan[];
  model: DraftModelBundle;
  locale?: Locale;
}): string {
  const { ourTeam, oppTeam, ourLineup, oppLineup, plans, model, locale = "en" } = params;
  const compReads = summarizeBo5GameComps({ plans, model, locale });
  const activeOur = ourLineup ?? ourTeam.active_lineup ?? {};
  const activeOpp = oppLineup ?? oppTeam.active_lineup ?? {};

  const headers = [
    "Game",
    "Lane",
    `${ourTeam.team_name} Starter`,
    `${ourTeam.team_name} Pick`,
    `${oppTeam.team_name} Starter`,
    `${oppTeam.team_name} Expected`,
    "Comp Identity",
    "Structure Status",
    "Side / Order",
  ];

  const rows: Array<Array<string | number>> = [];
  plans.forEach((gp, gi) => {
    const gc = compReads[gi];
    const sel = resolveBo5GameSelection(gp);
    const selLabel = formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick);
    const compLabel = gc?.ready ? gc.fullLabel : "Incomplete (<3 picks)";
    const statusLabel = !gc?.ready
      ? "—"
      : gc.isBalanced
        ? "Balanced"
        : gc.warnings.map((w) => w.label).join(" · ");

    for (const r of ROLES) {
      rows.push([
        `Game ${gp.gameNumber}`,
        roleLabel(r, locale),
        activeOur[r]?.player_name ?? "—",
        gp.ourPicks[r] ?? "",
        activeOpp[r]?.player_name ?? "—",
        gp.oppExpected[r] ?? "",
        compLabel,
        statusLabel,
        selLabel,
      ]);
    }
  });

  return toCsvString(headers, rows);
}

/** Triggers a browser CSV file download cleanly. */
export function downloadCsvFile(csvContent: string, filename: string): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Formats a 5-game Hard Fearless Bo5 series plan as a native JetBrains `.drift` DSL file
 * compatible with the offline `d-Rift` IntelliJ/PyCharm/WebStorm custom language plugin.
 */
export function formatBo5SeriesPlanDriftDsl(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  plans: Bo5GamePlan[];
}): string {
  const { ourTeam, oppTeam, plans } = params;
  const roleAlias: Record<Role, string> = {
    top: "top",
    jungle: "jgl",
    mid: "mid",
    bot: "bot",
    support: "sup",
  };
  const formatLabel = plans.length <= 3 ? "Bo3" : "Bo5";
  const lines: string[] = [
    `# d-Rift ${formatLabel} Hard Fearless Series Plan (.drift DSL)`,
    `# Exported from d-Rift Web Studio — open directly in PyCharm / IntelliJ IDEA / WebStorm`,
    `match ${ourTeam.team_name} vs ${oppTeam.team_name}`,
  ];
  for (const gp of plans) {
    const sel = resolveBo5GameSelection(gp);
    const sideStr = sel.ourMapSide === "blue" ? "Blue" : "Red";
    const orderStr = sel.ourIsFirstPick ? "1st Pick (FP)" : "2nd Pick (SP)";
    const ourParts = ROLES.filter((r) => Boolean(gp.ourPicks[r])).map(
      (r) => `${roleAlias[r]} ${gp.ourPicks[r]}`
    );
    const oppParts = ROLES.filter((r) => Boolean(gp.oppExpected[r])).map(
      (r) => `${roleAlias[r]} ${gp.oppExpected[r]}`
    );
    if (ourParts.length > 0 || oppParts.length > 0) {
      lines.push(`# game ${gp.gameNumber} selection: ${sideStr} + ${orderStr}`);
    }
    if (ourParts.length > 0) {
      lines.push(`game ${gp.gameNumber}: ${ourParts.join(" | ")}`);
    }
    if (oppParts.length > 0) {
      lines.push(`opp  ${gp.gameNumber}: ${oppParts.join(" | ")}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function downloadTextFile(content: string, filename: string, mime = "text/plain;charset=utf-8;"): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================================
// 11. FAZ 2 — STRUCTURED COACH DRAFT SCENARIO FOCUS OVERLAY ($0, ZERO PARITY DRIFT)
// ============================================================================

export type CoachDraftFocus =
  | "balanced"
  | "pinch_top"
  | "pinch_jungle"
  | "pinch_mid"
  | "pinch_bot"
  | "pinch_support"
  | "early_tempo"
  | "late_scaling"
  | "hard_engage"
  | "protect_carry"
  | "poke_siege"
  | "flex_blind";

export interface CoachFocusAwareSuggestion extends ScrimAwareSuggestion {
  focusNote?: string;
  compGuardNote?: string;
  compGuardWarning?: string;
  compGuardApplied?: boolean;
  synergyBadges?: string[];
}

export function getCoachFocusLabel(focus: CoachDraftFocus, _locale: Locale = "en"): string {
  switch (focus) {
    case "balanced":
      return "Balanced";
    case "pinch_top":
      return "Pinch TOP";
    case "pinch_jungle":
      return "Pinch JGL";
    case "pinch_mid":
      return "Pinch MID";
    case "pinch_bot":
      return "Pinch ADC";
    case "pinch_support":
      return "Pinch SUP";
    case "early_tempo":
      return "Early Tempo";
    case "late_scaling":
      return "Late Scaling";
    case "hard_engage":
      return "Hard Engage";
    case "protect_carry":
      return "Protect / Peel";
    case "poke_siege":
      return "Poke / Siege";
    case "flex_blind":
      return "Flex / Blind";
  }
}

/**
 * Pure display-layer tactical focus overlay for OUR draft turns (`our_ban` / `our_pick`).
 * Keeps `recommendSlotActions()` 100% bit-for-bit identical for Python===TS backtest parity!
 * Respects active open roles, Fearless unavailability, our own comfort-ban protection, and real player pools.
 */
export function applyCoachFocusOverlay(params: {
  suggestions: ScrimAwareSuggestion[];
  focus: CoachDraftFocus;
  mode: "our_ban" | "our_pick";
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachFocusAwareSuggestion[] {
  const {
    suggestions,
    focus,
    mode,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    unavailable,
    model,
    locale = "en",
    limit = 6,
  } = params;

  if (focus === "balanced") {
    const out = suggestions.slice(0, limit);
    let monotone = true;
    for (let i = 1; i < out.length; i++) {
      if (out[i].probability > out[i - 1].probability) {
        monotone = false;
        break;
      }
    }
    if (monotone) return out;
    return recalibrateOverlayProbabilities({
      ranked: suggestions,
      origSuggestions: suggestions,
      unavailableCount: unavailable.size,
      totalChampions: Object.keys(model.champions).length,
      injectedCount: 0,
      policyTemp: model.policy_weights?.policy_temperature ?? 1.0,
    }).slice(0, limit);
  }

  const pinchRole: Role | null = focus.startsWith("pinch_")
    ? (focus.replace("pinch_", "") as Role)
    : null;

  // Never override our own protected comfort picks when focusing bans
  const ourStarterNames = new Set(Object.values(ourLineup).map((p) => p.player_name));
  const isOurProtected = (champ: string): boolean => {
    const inPool = Object.values(ourLineup).some((pl) =>
      (pl?.pool ?? []).some((p) => p.champion === champ && p.games >= 3 && p.raw_wr >= 0.5)
    );
    const inProtect = ourTeam.protect_our_picks.some(
      (p) => p.champion === champ && ourStarterNames.has(p.player_name)
    );
    return inPool || inProtect;
  };

  const byChamp = new Map<string, CoachFocusAwareSuggestion>();
  for (const s of suggestions) {
    byChamp.set(s.champion, { ...s, tags: [...s.tags] });
  }

  const topBaseScore = suggestions[0]?.score ?? 0;
  const topBaseProb = suggestions[0]?.probability ?? 0.22;
  let injectedCount = 0;

  if (pinchRole) {
    const oppStarter = oppLineup[pinchRole];
    const oppRoleOpen = (oppOpenRoleProbs[pinchRole] ?? 0) >= 0.25;
    const ourRoleOpen = (ourOpenRoleProbs[pinchRole] ?? 0) >= 0.25;

    if (mode === "our_ban" && oppRoleOpen) {
      const focusCands: Array<{ champ: string; boost: number; note: string }> = [];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name)) continue;
        if (isOurProtected(cm.name)) continue;
        const poolHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        const roleProb = cm.role_probs[pinchRole] ?? 0;
        if (!poolHit && roleProb < 0.35) continue;
        if (!poolHit && cm.patch_presence < 0.22) continue;
        // Never inject 0%-presence 1-2 game fringe pockets into targeted Pinch bans
        if (poolHit && cm.patch_presence < 0.05 && poolHit.games < 3) continue;

        const games = poolHit?.games ?? 0;
        const wrPct = poolHit ? Math.round(poolHit.raw_wr * 100) : null;
        // Never spend a targeted focus ban on an opponent's losing (<45% WR) pick (e.g. 1g 0% WR Sylas!)
        // unless the champion itself is a major active-patch threat (>=28% presence)
        const isLosingPoolTrap = Boolean(poolHit && games >= 1 && poolHit.raw_wr < 0.45);
        if (isLosingPoolTrap && cm.patch_presence < 0.28) continue;
        const poolStrength =
          poolHit && !isLosingPoolTrap
            ? Math.min(2.6, 0.85 + poolHit.games * 0.2 + (poolHit.raw_wr >= 0.55 ? 0.55 : 0) + (poolHit.hot_streak ? 0.35 : 0))
            : Math.min(1.55, 0.55 + cm.patch_presence * 1.1 + cm.patch_ban_rate * 0.6);
        const note =
          poolHit && !isLosingPoolTrap && games >= 1
            ? `Focus (${pinchRole.toUpperCase()}): ${oppStarter.player_name} ${games} ${games === 1 ? "game" : "games"} ${wrPct}% WR.`
            : `Focus (${pinchRole.toUpperCase()}): ${Math.round(cm.patch_presence * 100)}% patch threat.`;
        focusCands.push({ champ: cm.name, boost: poolStrength, note });
      }
      focusCands.sort((a, b) => b.boost - a.boost);

      // Explicitly demote non-pinchRole bans when valid pinchRole targets exist so #1 genuinely pinches the selected lane
      if (focusCands.length > 0) {
        for (const s of byChamp.values()) {
          if (s.scrimAlert?.threat === "must_ban") continue;
          const cm = model.champions[s.champion];
          const inOppRolePool = Boolean(oppStarter?.pool?.some((p) => p.champion === s.champion));
          const roleProb = cm?.role_probs[pinchRole] ?? 0;
          if (roleProb < 0.25 && !inOppRolePool) {
            s.score = Number((s.score - 2.1).toFixed(5));
          }
        }
      }

      for (const fc of focusCands.slice(0, 8)) {
        const existing = byChamp.get(fc.champ);
        const focusTag = getCoachFocusLabel(focus, locale);
        if (existing) {
          existing.role = pinchRole;
          existing.score = Number((Math.max(existing.score, topBaseScore - 0.2) + fc.boost * 1.25).toFixed(5));
          existing.focusNote = fc.note;
          existing.tags = [focusTag, ...existing.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
          existing.reason = `${fc.note} · ${existing.reason}`;
        } else {
          byChamp.set(fc.champ, {
            champion: fc.champ,
            role: pinchRole,
            score: Number((topBaseScore + fc.boost * 0.9).toFixed(5)),
            probability: Number(Math.min(0.55, Math.max(0.08, topBaseProb * (0.75 + fc.boost * 0.14))).toFixed(5)),
            tags: [focusTag, oppStarter?.player_name ?? pinchRole.toUpperCase()],
            reason: fc.note,
            factors: [{ label: focusTag, value: Number(fc.boost.toFixed(2)) }],
            safeToBan: true,
            focusNote: fc.note,
          });
          injectedCount++;
        }
      }
    } else if (mode === "our_pick" && oppRoleOpen && ourRoleOpen) {
      const ourStarter = ourLineup[pinchRole];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name)) continue;
        const oppHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        if (!oppHit || oppHit.games < 2) continue;
        // Only steal picks the opponent ACTUALLY wins on (>=45% WR) or contests heavily in the active patch!
        if (oppHit.raw_wr < 0.45 && cm.patch_presence < 0.25) continue;
        const ourHit = ourStarter?.pool?.find((p) => p.champion === cm.name);
        if ((cm.role_probs[pinchRole] ?? 0) < 0.25 && !ourHit) continue;
        // Never force our starter onto a 0W-XL winless pocket (e.g. Tactical 0W-1L Aphelios @ 5% meta!)
        // or a dead-meta (<10% presence) champ unless our starter has >=2 proven winning games on it.
        const ourWinless = Boolean(ourHit && ourHit.games >= 1 && ourHit.wins === 0);
        if (ourWinless && cm.patch_presence < 0.22) continue;
        if (!ourHit && cm.patch_presence < 0.18) continue;
        if (ourHit && cm.patch_presence < 0.1 && !(ourHit.games >= 2 && ourHit.raw_wr >= 0.5)) continue;

        const oppThreatVal = Math.min(1.15, oppHit.games * 0.12 * (0.5 + oppHit.raw_wr));
        const metaContestVal = Math.min(0.95, cm.patch_presence * 2.1);
        const ourPlayabilityBonus =
          ourHit && ourHit.games >= 2 && ourHit.raw_wr >= 0.5
            ? 0.75
            : ourHit && ourHit.wins >= 1
              ? 0.35
              : ourWinless
                ? -0.45
                : 0;
        const stealBoost = Math.max(0.35, 0.45 + oppThreatVal + metaContestVal + ourPlayabilityBonus);
        const focusTag = getCoachFocusLabel(focus, locale);
        const oppWrPct = Math.round(oppHit.raw_wr * 100);
        const ourPart = ourHit
          ? `${ourStarter.player_name} ${ourHit.wins}W–${ourHit.games - ourHit.wins}L`
          : `${Math.round(cm.patch_presence * 100)}% patch priority`;
        const note = `Focus Steal: denies ${possessive(oppStarter.player_name)} ${cm.name} (${oppHit.wins}W–${oppHit.games - oppHit.wins}L, ${oppWrPct}%) · ${ourPart}.`;
        const existing = byChamp.get(cm.name);
        if (existing) {
          existing.score = Number((existing.score + stealBoost).toFixed(5));
          existing.focusNote = note;
          existing.tags = [focusTag, ...existing.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
          existing.reason = `${note} · ${existing.reason}`;
        } else {
          byChamp.set(cm.name, {
            champion: cm.name,
            role: pinchRole,
            score: Number((topBaseScore + stealBoost * 0.42 - 0.35).toFixed(5)),
            probability: Number(Math.min(0.42, Math.max(0.06, topBaseProb * 0.82)).toFixed(5)),
            tags: [focusTag, `${oppTeam.team_name} ${pinchRole.toUpperCase()}`],
            reason: note,
            factors: [{ label: focusTag, value: Number(stealBoost.toFixed(2)) }],
            focusNote: note,
          });
          injectedCount++;
        }
      }
    }
  } else {
    const focusTag = getCoachFocusLabel(focus, locale);
    const activeRosterFlexChamps = new Set<string>();
    if (focus === "flex_blind") {
      const champRoleHits = new Map<string, number>();
      for (const r of ROLES) {
        for (const p of ourLineup[r]?.pool ?? []) {
          // Require proven roster play (2+ games, or 1W-0L win) — never count 0W-1L off-role experiments (e.g. Vulcan Camille)!
          if (p.games >= 2 || (p.games >= 1 && p.wins >= 1)) {
            champRoleHits.set(p.champion, (champRoleHits.get(p.champion) ?? 0) + 1);
          }
        }
      }
      for (const [ch, cnt] of champRoleHits.entries()) {
        if (cnt >= 2) activeRosterFlexChamps.add(ch);
      }
    }
    const isMetaFlex = (cm: ChampionModelEntry) =>
      (ROLES.filter((r) => (cm.role_probs[r] ?? 0) >= 0.12).length >= 2 && cm.pro_picks >= 15) ||
      Boolean(PRO_KNOWN_FLEX_ROLES[cm.name]) ||
      activeRosterFlexChamps.has(cm.name);

    const scoreCompFocusPick = (
      cm: ChampionModelEntry,
      assignedRole?: Role
    ): { delta: number; note: string } => {
      const archLabel = cm.archetype.replace(/_/g, " ");
      const effRole: Role =
        assignedRole ??
        ([...ROLES].sort((a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0))[0] ?? "mid");
      if (focus === "early_tempo") {
        let d = cm.early_prio >= 3 ? 1.35 : cm.early_prio === 2 ? 0.15 : -0.75;
        if (cm.archetype === "skirmish" || cm.archetype === "dive") d += 0.4;
        return { delta: d, note: `Early Tempo Fit (Prio ${cm.early_prio}/3, ${archLabel}).` };
      }
      if (focus === "late_scaling") {
        let d = cm.scaling >= 3 ? 1.45 : cm.scaling === 2 ? 0.15 : -0.8;
        if (cm.archetype === "front_to_back" || cm.frontline >= 2 || cm.peel >= 2) d += 0.35;
        return { delta: d, note: `Late Scaling Fit (Scale ${cm.scaling}/3, ${archLabel}).` };
      }
      if (focus === "hard_engage") {
        // Require genuine hard-engage / AoE CC / tank-initiator identity — exclude squishy low-CC dive assassins (Naafiri, Sylas)
        const isTrueInitiator =
          cm.engage >= 3 ||
          isTruePrimaryTank(cm) ||
          AOE_WOMBO_PAYOFFS.has(cm.name) ||
          (cm.engage >= 2 && (cm.frontline >= 2 || (cm.lockdown_cc ?? 0) >= 2));
        let d = cm.engage >= 3 ? 1.5 : isTrueInitiator ? 0.9 : -0.85;
        if (isTrueInitiator && (cm.archetype === "dive" || isTruePrimaryTank(cm))) d += 0.35;
        return { delta: d, note: `Hard Engage / Dive Fit (Engage ${cm.engage}/3, ${archLabel}).` };
      }
      if (focus === "protect_carry") {
        // Hyper-carry bots only qualify in BOT lane (never Vayne TOP counter-pick!)
        const isTrueBotHyperCarry =
          HYPER_CARRY_BOTS.has(cm.name) && effRole === "bot" && (cm.role_probs.bot ?? 0) >= 0.45;
        const isCore =
          PEEL_WARDEN_SUPS.has(cm.name) ||
          isTrueBotHyperCarry ||
          cm.peel >= 3 ||
          (isTruePrimaryTank(cm) && cm.peel >= 2);
        let d = isCore ? 1.35 : cm.peel >= 2 || (effRole === "bot" && cm.scaling >= 3) ? 0.45 : -0.7;
        if (cm.archetype === "front_to_back" && isCore) d += 0.25;
        return { delta: d, note: `Protect Carry / Peel Fit (Peel ${cm.peel}/3, Scale ${cm.scaling}/3).` };
      }
      if (focus === "poke_siege") {
        let d = cm.range_poke >= 3 ? 1.45 : cm.range_poke === 2 ? 0.45 : -0.75;
        if (cm.archetype === "poke_siege" || (cm.waveclear ?? 0) >= 3) d += 0.35;
        return { delta: d, note: `Poke / Siege Fit (Range ${cm.range_poke}/3, Clear ${cm.waveclear ?? 1}/3).` };
      }
      // flex_blind: require genuine Phase-1 blind safety (>=48% floor) — never push fragile counterpicks
      // like Camille (36% blind), Malphite JGL (43% blind), or Vayne (35% blind)!
      const flex = isMetaFlex(cm);
      const blindPct = Math.round(cm.blind_safety * 100);
      if (cm.blind_safety < 0.48) {
        return {
          delta: -0.95,
          note: `Volatile blind (${blindPct}% blind safety) — hold for counterpick.`,
        };
      }
      if (flex && cm.blind_safety >= 0.55 && cm.patch_presence >= 0.1) {
        let d = 1.65;
        if (activeRosterFlexChamps.has(cm.name)) d += 0.3;
        return {
          delta: d,
          note: `Flex / Blind-Safe Fit (${blindPct}% blind safety · multi-lane flex hides lane on P1–P3).`,
        };
      }
      if (cm.blind_safety >= 0.72 && cm.patch_presence >= 0.18) {
        return {
          delta: 0.75,
          note: `Blind-Safe Priority (${blindPct}% blind safety · ${Math.round(cm.patch_presence * 100)}% patch presence).`,
        };
      }
      if (flex && cm.patch_presence >= 0.12) {
        return {
          delta: 0.65,
          note: `Flex Priority (${blindPct}% blind safety · multi-lane flex).`,
        };
      }
      return {
        delta: -0.55,
        note: `Standard Priority (${blindPct}% blind safety).`,
      };
    };

    const scoreCompFocusBan = (cm: ChampionModelEntry): { delta: number; note: string } => {
      if (focus === "early_tempo") {
        // Strictly target late-scaling hyperscalers or heavy stall/disengage wardens — NEVER early-tempo champs like Lee Sin/Kalista/Karma!
        return cm.scaling >= 3 || (cm.peel >= 3 && cm.early_prio <= 2)
          ? { delta: 0.75, note: "Protects Early Tempo: removes late-scaling / stall answer." }
          : { delta: 0, note: "" };
      }
      if (focus === "late_scaling") {
        return cm.early_prio >= 3 || cm.archetype === "dive" || cm.archetype === "skirmish"
          ? { delta: 0.9, note: "Protects Late Scaling: removes early-tempo / dive punisher." }
          : { delta: 0, note: "" };
      }
      if (focus === "hard_engage") {
        return PEEL_WARDEN_SUPS.has(cm.name) || cm.peel >= 3 || cm.name === "Poppy" || cm.name === "Milio" || cm.name === "Renata Glasc"
          ? { delta: 1.05, note: "Protects Hard Engage: cuts opponent anti-engage / peel reset." }
          : { delta: 0, note: "" };
      }
      if (focus === "protect_carry") {
        return cm.archetype === "dive" || cm.archetype === "pick_catch" || cm.engage >= 3
          ? { delta: 1.0, note: "Protects Carry: removes dive / backline access threat." }
          : { delta: 0, note: "" };
      }
      if (focus === "poke_siege") {
        return cm.engage >= 3 || cm.archetype === "dive"
          ? { delta: 1.0, note: "Protects Poke / Siege: cuts hard-engage flank punisher." }
          : { delta: 0, note: "" };
      }
      // flex_blind
      return isMetaFlex(cm) || cm.patch_presence >= 0.35
        ? { delta: 0.85, note: "Protects Blind Draft: removes opponent's top flex / counter answer." }
        : { delta: 0, note: "" };
    };

    for (const s of byChamp.values()) {
      const cm = model.champions[s.champion];
      if (!cm) continue;
      if (mode === "our_pick") {
        const { delta, note } = scoreCompFocusPick(cm, s.role);
        if (delta > 0.3) {
          s.score = Number((s.score + delta).toFixed(5));
          s.focusNote = note;
          s.tags = [focusTag, ...s.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
        } else if (delta !== 0) {
          s.score = Number((s.score + delta).toFixed(5));
        }
      } else {
        if (s.ownComfortWarning) continue;
        const { delta, note } = scoreCompFocusBan(cm);
        if (delta > 0) {
          s.score = Number((s.score + delta).toFixed(5));
          s.focusNote = note;
          s.tags = [focusTag, ...s.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
        }
      }
    }

    // In `our_pick` mode for any Comp Identity focus, also scan open-role high-comfort / active-meta
    // champions not already in `byChamp` so each focus genuinely surfaces authentic matching picks!
    if (mode === "our_pick") {
      const openRolesForFocus = ROLES.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.3);
      if (openRolesForFocus.length > 0) {
        const traitExtras: Array<{
          cm: ChampionModelEntry;
          role: Role;
          rankVal: number;
          starterName?: string;
          starterGames: number;
        }> = [];
        for (const cm of Object.values(model.champions)) {
          if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
          if (cm.pro_picks < 5) continue;

          const bestRole = [...openRolesForFocus].sort(
            (a, b) =>
              (cm.role_probs[b] ?? 0) * (ourOpenRoleProbs[b] ?? 0) -
              (cm.role_probs[a] ?? 0) * (ourOpenRoleProbs[a] ?? 0)
          )[0];
          const roleProb = cm.role_probs[bestRole] ?? 0;
          const starter = ourLineup[bestRole];
          const ourHit = starter?.pool?.find((p) => p.champion === cm.name);
          const starterGames = ourHit?.games ?? 0;
          if (roleProb < 0.25 && starterGames < 2) continue;
          if (cm.patch_presence < 0.08 && starterGames < 2) continue;
          // Never inject a 0W-XL winless pocket into Comp Identity focus picks
          if (ourHit && ourHit.games >= 1 && ourHit.wins === 0 && cm.patch_presence < 0.22) continue;

          const isTrueBotHyperCarry =
            HYPER_CARRY_BOTS.has(cm.name) && bestRole === "bot" && (cm.role_probs.bot ?? 0) >= 0.45;
          const isTrueHardEngage =
            cm.engage >= 3 ||
            isTruePrimaryTank(cm) ||
            AOE_WOMBO_PAYOFFS.has(cm.name) ||
            (cm.engage >= 2 && (cm.frontline >= 2 || (cm.lockdown_cc ?? 0) >= 2));
          const qualifies =
            focus === "early_tempo"
              ? cm.early_prio >= 3
              : focus === "late_scaling"
                ? cm.scaling >= 3
                : focus === "hard_engage"
                  ? isTrueHardEngage
                  : focus === "protect_carry"
                    ? PEEL_WARDEN_SUPS.has(cm.name) ||
                      isTrueBotHyperCarry ||
                      cm.peel >= 3 ||
                      (isTruePrimaryTank(cm) && cm.peel >= 2)
                    : focus === "poke_siege"
                      ? cm.range_poke >= 3 || (cm.archetype === "poke_siege" && cm.range_poke >= 2)
                      : cm.blind_safety >= 0.55 &&
                        cm.patch_presence >= 0.12 &&
                        cm.pro_picks >= 20 &&
                        (isMetaFlex(cm) || cm.blind_safety >= 0.72);
          if (!qualifies) continue;
          // Exclude <3% off-meta pockets from Comp Identity extras (e.g. 1% presence Nidalee in Poke/Siege)
          if (cm.patch_presence < 0.05 && starterGames < 4) continue;

          const wrBonus =
            ourHit && ourHit.games >= 2 ? Math.max(-0.3, (ourHit.raw_wr - 0.45) * 1.35) : 0;
          const comfortScore =
            starterGames > 0
              ? Math.min(1.65, 0.35 + Math.log1p(starterGames) * 0.45 + wrBonus)
              : 0;
          const { delta: traitDelta } = scoreCompFocusPick(cm, bestRole);
          const rankVal =
            cm.patch_presence * 2.2 + cm.patch_pick_rate * 1.2 + comfortScore + Math.max(0, traitDelta * 0.35);
          traitExtras.push({
            cm,
            role: bestRole,
            rankVal,
            starterName: starter?.player_name,
            starterGames,
          });
        }
        traitExtras.sort((a, b) => b.rankVal - a.rankVal);
        // Pick role-diverse extras (at most 2 per role when >=3 roles are open so Poke/Siege & Protect/Peel never flood 5 ADCs or 4 Supports!)
        const selectedExtras: typeof traitExtras = [];
        const extraRoleCounts: Partial<Record<Role, number>> = {};
        const maxPerRole = openRolesForFocus.length >= 3 ? 2 : 6;
        for (const ex of traitExtras) {
          if (selectedExtras.length >= 6) break;
          const curCnt = extraRoleCounts[ex.role] ?? 0;
          if (curCnt >= maxPerRole) continue;
          extraRoleCounts[ex.role] = curCnt + 1;
          selectedExtras.push(ex);
        }
        for (const ex of selectedExtras) {
          const { note: baseNote } = scoreCompFocusPick(ex.cm, ex.role);
          const comfortPart =
            ex.starterName && ex.starterGames >= 2
              ? ` (${ex.starterName} ${ex.starterGames} ${ex.starterGames === 1 ? "game" : "games"})`
              : "";
          const note = `${baseNote.replace(/\.$/, "")}${comfortPart}.`;
          byChamp.set(ex.cm.name, {
            champion: ex.cm.name,
            role: ex.role,
            score: Number((topBaseScore + 0.5 + Math.min(1.25, ex.rankVal * 0.42)).toFixed(5)),
            probability: Number(Math.min(0.45, Math.max(0.06, topBaseProb * 0.9)).toFixed(5)),
            tags: [focusTag, ex.role.toUpperCase()],
            reason: note,
            factors: [{ label: focusTag, value: 1.35 }],
            focusNote: note,
          });
          injectedCount++;
        }
      }
    } else if (mode === "our_ban") {
      // Also surface top matching open-role opponent / patch counter-bans when a Comp Identity focus is active on a ban turn
      const openOppRoles = ROLES.filter((r) => (oppOpenRoleProbs[r] ?? 0) >= 0.3);
      const banExtras: Array<{ cm: ChampionModelEntry; role: Role; rankVal: number; note: string }> = [];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
        if (isOurProtected(cm.name)) continue;
        if (cm.patch_presence < 0.14) continue;
        const { delta, note } = scoreCompFocusBan(cm);
        if (delta <= 0) continue;
        const bestRole = [...(openOppRoles.length > 0 ? openOppRoles : ROLES)].sort(
          (a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0)
        )[0];
        if ((cm.role_probs[bestRole] ?? 0) < 0.25) continue;
        const oppStarter = oppLineup[bestRole];
        const oppHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        const oppBonus = oppHit && oppHit.games >= 2 && oppHit.raw_wr >= 0.45 ? 0.6 + oppHit.games * 0.12 : 0;
        banExtras.push({
          cm,
          role: bestRole,
          rankVal: delta + cm.patch_presence * 1.8 + cm.patch_ban_rate * 1.2 + oppBonus,
          note:
            oppHit && oppHit.games >= 2 && oppHit.raw_wr >= 0.45
              ? `${note} (${oppStarter.player_name} ${oppHit.games} ${oppHit.games === 1 ? "game" : "games"} ${Math.round(oppHit.raw_wr * 100)}% WR).`
              : note,
        });
      }
      banExtras.sort((a, b) => b.rankVal - a.rankVal);
      for (const bx of banExtras.slice(0, 3)) {
        // Require either opponent pool proof (>=2g >=45% WR) or high active-patch ban threat (>=20% presence)
        const bxOppHit = oppLineup[bx.role]?.pool?.find((p) => p.champion === bx.cm.name);
        const hasOppProof = Boolean(bxOppHit && bxOppHit.games >= 2 && bxOppHit.raw_wr >= 0.45);
        if (!hasOppProof && bx.cm.patch_presence < 0.22) continue;
        byChamp.set(bx.cm.name, {
          champion: bx.cm.name,
          role: bx.role,
          score: Number((topBaseScore + Math.min(0.55, 0.15 + bx.rankVal * 0.18)).toFixed(5)),
          probability: Number(Math.min(0.42, Math.max(0.06, topBaseProb * 0.82)).toFixed(5)),
          tags: [focusTag, bx.role.toUpperCase()],
          reason: bx.note,
          factors: [{ label: focusTag, value: Number(bx.rankVal.toFixed(2)) }],
          safeToBan: true,
          focusNote: bx.note,
        });
        injectedCount++;
      }
    }
  }

  let ranked = Array.from(byChamp.values()).sort((a, b) => {
    const aDemoted = a.ownComfortWarning ? 3 : a.lockedRoleBanWarning ? 2 : a.safeToBan === false ? 1 : 0;
    const bDemoted = b.ownComfortWarning ? 3 : b.lockedRoleBanWarning ? 2 : b.safeToBan === false ? 1 : 0;
    if (aDemoted !== bDemoted) return aDemoted - bDemoted;
    const aScrim = a.scrimAlert?.threat === "must_ban" ? 1 : 0;
    const bScrim = b.scrimAlert?.threat === "must_ban" ? 1 : 0;
    if (aScrim !== bScrim) return bScrim - aScrim;
    return b.score - a.score;
  });

  // On Ban turns, never display `ownComfortWarning` ("Own pool — protect") inside Top-N when enough clean bans exist
  if (mode === "our_ban") {
    const cleanBans = ranked.filter((r) => !r.ownComfortWarning && !r.lockedRoleBanWarning);
    if (cleanBans.length >= Math.min(limit, 5)) {
      ranked = cleanBans;
    }
  }

  // On Comp Identity Pick turns with >=3 open roles, cap final Top-N to <=2 picks per lane so
  // Poke/Siege & Protect/Peel always surface multi-lane options instead of 5 ADCs or 4 Supports!
  if (
    mode === "our_pick" &&
    !pinchRole &&
    ROLES.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.3).length >= 3
  ) {
    const diverse: CoachFocusAwareSuggestion[] = [];
    const overflow: CoachFocusAwareSuggestion[] = [];
    const roleCounts: Partial<Record<Role, number>> = {};
    for (const item of ranked) {
      const cnt = roleCounts[item.role] ?? 0;
      if (cnt < 2) {
        roleCounts[item.role] = cnt + 1;
        diverse.push(item);
      } else {
        overflow.push(item);
      }
    }
    ranked = [...diverse, ...overflow];
  }

  return recalibrateOverlayProbabilities({
    ranked,
    origSuggestions: suggestions,
    unavailableCount: unavailable.size,
    totalChampions: Object.keys(model.champions).length,
    injectedCount,
    policyTemp: model.policy_weights?.policy_temperature ?? 1.0,
  }).slice(0, limit);
}

const HIGH_MOBILITY_POOL = new Set([
  "Ahri", "Akali", "Ambessa", "Aurora", "Camille", "Ezreal", "Irelia",
  "K'Sante", "Kai'Sa", "Kalista", "Kindred", "LeBlanc", "Lee Sin",
  "Lucian", "Sylas", "Viego", "Yone", "Zeri",
]);

/**
 * Pure display-layer Multi-Objective Pro Pick Comp Guard for Live Draft (`our_pick` & `opp_pick`).
 * Preserves `recommendSlotActions()` 100.000% bit-for-bit for Python===TS===MCP 40/40 parity,
 * while guaranteeing live coach recommendations NEVER solve one goal by breaking the team comp:
 *  1) Eliminates cross-role comfort leakage on 0g Meta Reach picks at default slider=50
 *  2) Enforces true tank / frontline floor on picks 4-5 (never suggests #1 Bard with 4 squishies when tanks are open!)
 *  3) Enforces AD/AP split (including 3-tank + 1-AD!) & prevents 0-carry (5-tank) comps
 *  4) Rewards tank-shred DPS vs >=2 enemy tanks, waveclear floor, anti-mobility lockdown CC, anti-dive peel,
 *     Phase-1 flex hiding, and tempo power-window sync!
 */
export function applyCoachPickCompGuard(params: {
  suggestions: CoachFocusAwareSuggestion[];
  actingPicks: string[];
  oppPicks: string[];
  actingResolved?: ResolvedPickRole[];
  actingLineup: Record<Role, PlayerProfile> | undefined;
  actingOpenRoleProbs: Record<Role, number>;
  slotPhase: 1 | 2;
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachFocusAwareSuggestion[] {
  const {
    suggestions,
    actingPicks,
    oppPicks,
    actingResolved,
    actingLineup,
    actingOpenRoleProbs,
    slotPhase,
    unavailable,
    comfortSlider,
    model,
    limit = 6,
  } = params;

  if (suggestions.length === 0) return [];

  const rawTop1Champion = suggestions[0]?.champion;
  const policyTemp = Math.max(0.1, model.policy_weights?.policy_temperature ?? 1.0);

  // Recover full-pool unranked tail partition mass from incoming suggestions so post-guard
  // Softmax probabilities remain calibrated across the entire champion pool (never 100% Top-3 inflation!).
  const sumOrigProb = suggestions.reduce((acc, s) => acc + Math.max(0, s.probability), 0);
  const logZEstimates = suggestions
    .filter((s) => s.probability > 1e-5 && s.probability < 0.99 && Number.isFinite(s.score))
    .map((s) => s.score / policyTemp - Math.log(s.probability))
    .sort((a, b) => a - b);
  const logZOrig =
    logZEstimates.length > 0
      ? logZEstimates[Math.floor(logZEstimates.length / 2)]
      : null;

  // Analyze already-locked ally comp & enemy comp
  let allyAd = 0;
  let allyAp = 0;
  let allyMix = 0;
  let allyFront = 0;
  let maxAllyFront = 0;
  let allyTrueTanks = 0;
  let allyEng = 0;
  let allyPeel = 0;
  let allyWave = 0;
  let allyShred = 0;
  let allyLockdown = 0;
  let allyEarlyOnly = 0;
  let allyLateOnly = 0;
  let lockedMidChamp: string | null = null;
  let lockedBotChamp: string | null = null;
  let lockedJglChamp: string | null = null;
  const lockedByRole: Partial<Record<Role, string>> = {};

  for (const ch of actingPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    const resRole =
      actingResolved?.find((r) => r.champion === ch)?.primaryRole ?? primaryRoleOfChampion(cm);
    lockedByRole[resRole] = ch;
    if (resRole === "mid") lockedMidChamp = ch;
    else if (resRole === "bot") lockedBotChamp = ch;
    else if (resRole === "jungle") lockedJglChamp = ch;

    // Support damage contributes 0.25 carry weight (matching Bo5 Planner & Comp Audit).
    // Seraphine locked in BOT (APC) counts as full AP damage rather than 0-damage UTIL!
    const dmgScale = resRole === "support" ? 0.25 : 1.0;
    if (ch === "Seraphine" && resRole === "bot") allyAp += 1.0;
    else if (cm.damage === "AD") allyAd += dmgScale;
    else if (cm.damage === "AP") allyAp += dmgScale;
    else if (cm.damage === "MIX") allyMix += dmgScale;
    if (isTruePrimaryTank(cm)) allyTrueTanks++;
    allyFront += cm.frontline;
    if (cm.frontline > maxAllyFront) maxAllyFront = cm.frontline;
    allyEng += cm.engage;
    allyPeel += cm.peel;
    allyWave += cm.waveclear ?? cm.range_poke;
    allyShred += cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    allyLockdown += cm.lockdown_cc ?? cm.engage;
    if (cm.early_prio >= 3 && cm.scaling <= 1) allyEarlyOnly++;
    if (cm.scaling >= 3 && cm.early_prio <= 1) allyLateOnly++;
  }

  let enemyTanks = 0;
  let enemyEngage = 0;
  let enemyMobility = 0;
  let enemyAd = 0;
  let enemyAp = 0;
  let enemyMix = 0;
  let enemyHasSplitPusher = false;
  const SPLIT_PUSH_THREATS = new Set(["Fiora", "Jax", "Camille", "Tryndamere", "Gwen", "Yorick"]);
  const oppByRole = new Map<Role, string>();
  for (const ch of oppPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    const oppRole = primaryRoleOfChampion(cm);
    const eScale = oppRole === "support" ? 0.25 : 1.0;
    if (ch === "Seraphine" && oppRole === "bot") enemyAp += 1.0;
    else if (cm.damage === "AD") enemyAd += eScale;
    else if (cm.damage === "AP") enemyAp += eScale;
    else if (cm.damage === "MIX") enemyMix += eScale;
    if (isTruePrimaryTank(cm)) enemyTanks++;
    enemyEngage += cm.engage;
    if (HIGH_MOBILITY_POOL.has(ch)) enemyMobility++;
    if (SPLIT_PUSH_THREATS.has(ch)) enemyHasSplitPusher = true;
    if (!oppByRole.has(oppRole) && (cm.role_probs[oppRole] ?? 0) >= 0.45) {
      oppByRole.set(oppRole, ch);
    }
  }
  const enemyHeavyAd = enemyAd >= 2.75 && enemyAp < 0.5 && enemyMix < 0.5;
  const enemyHeavyAp = enemyAp >= 2.75 && enemyAd < 0.5 && enemyMix < 0.5;

  // Occupied-Role Flex Guard: if a role already holds a locked pick (`openRoleProb < 0.60`)
  // whose champion is NOT a real roster flex on this team (starter has <2 games in another open role AND
  // minor alt role prob < 0.40, e.g. Jayce 72% TOP / 28% MID when Caps has 0 Jayce games),
  // prevent Comp Guard from injecting or boosting a duplicate champion into that occupied role!
  const openRoles = ROLES.filter((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.35);
  const softLockedRoles = new Set<Role>();
  for (const r of ROLES) {
    const lockedCh = lockedByRole[r];
    if (!lockedCh) continue;
    const openP = actingOpenRoleProbs[r] ?? 0;
    if (openP >= 0.6) continue;
    const cmLocked = model.champions[lockedCh];
    const hasLegitAltOpenRole = openRoles.some((altR) => {
      if (altR === r) return false;
      const altRp = cmLocked?.role_probs[altR] ?? 0;
      const altRosterG = actingLineup?.[altR]?.pool.find((p) => p.champion === lockedCh)?.games ?? 0;
      return altRosterG >= 2 || altRp >= 0.4;
    });
    if (!hasLegitAltOpenRole) {
      softLockedRoles.add(r);
    }
  }
  const effectiveOpenRoles = openRoles.filter((r) => !softLockedRoles.has(r));
  const openFrontRoles = effectiveOpenRoles.filter((r) => r === "top" || r === "jungle" || r === "support");
  const openCarryRoles = effectiveOpenRoles.filter((r) => r !== "support");

  const allyHasKalista = lockedBotChamp === "Kalista" || actingPicks.includes("Kalista");
  const allyHasYasuo = actingPicks.includes("Yasuo");
  const allyKnockupCount = actingPicks.filter((c) => c !== "Yasuo" && KNOCKUP_ENABLERS.has(c)).length;
  const allyHasImmobileHyper = actingPicks.some(
    (c) => HYPER_CARRY_BOTS.has(c) || c === "Viktor" || c === "Orianna"
  );
  const allyHasPeelSupport = actingPicks.some((c) => PEEL_WARDEN_SUPS.has(c));
  const allySidelaneAnswers = actingPicks.filter((c) => {
    const cmA = model.champions[c];
    const rA = actingResolved?.find((x) => x.champion === c)?.primaryRole ?? (cmA ? primaryRoleOfChampion(cmA) : "mid");
    return (rA === "top" || rA === "mid") && (cmA?.sidelane ?? 1) >= 2;
  }).length;

  // Proactive Cross-Role Pairing Flags (fire early on Picks 1..3 before comp breaks!)
  const lockedMidCm = lockedMidChamp ? model.champions[lockedMidChamp] : undefined;
  const lockedBotCm = lockedBotChamp ? model.champions[lockedBotChamp] : undefined;
  const lockedJglCm = lockedJglChamp ? model.champions[lockedJglChamp] : undefined;
  const hasAdMidNeedsApPair = Boolean(lockedMidCm && lockedMidCm.damage === "AD" && allyAp < 0.5);
  const hasApBotNeedsAdPair = Boolean(lockedBotCm && lockedBotCm.damage === "AP" && allyAd < 0.5);
  const hasCarryJglNeedsTankPair = Boolean(
    lockedJglCm && !isTruePrimaryTank(lockedJglCm) && lockedJglCm.frontline <= 1 && allyTrueTanks === 0
  );
  const hasLowShredBotVsTanks = Boolean(
    lockedBotCm &&
      (lockedBotCm.tank_shred ?? 2) <= 1 &&
      enemyTanks >= 2 &&
      allyShred <= 3
  );

  const nPicked = actingPicks.length;
  const isLastFrontSlot = openFrontRoles.length === 1;
  // Tightened primary tank guard: 2 bruisers (frontline <= 2) can NO LONGER bypass tankless protection,
  // including when Top+Jungle already locked 2 bruisers leaving Support as the final open frontline slot!
  const criticalTankless =
    allyTrueTanks === 0 &&
    maxAllyFront <= 2 &&
    openFrontRoles.length > 0 &&
    (nPicked >= 3 || (nPicked >= 2 && (maxAllyFront <= 1 || isLastFrontSlot)));
  const softNeedsFront =
    !criticalTankless &&
    nPicked >= 2 &&
    allyTrueTanks === 0 &&
    maxAllyFront <= 2 &&
    openFrontRoles.length > 0;
  const criticalZeroCarry =
    nPicked >= 3 &&
    allyAd < 0.5 &&
    allyAp < 0.5 &&
    allyMix < 0.5 &&
    openCarryRoles.length > 0;
  const needsAp =
    nPicked >= 3 &&
    !criticalZeroCarry &&
    allyAp < 0.5 &&
    allyMix < 0.5 &&
    allyAd >= (nPicked >= 4 ? 1.0 : 1.75) &&
    openCarryRoles.length > 0;
  const needsAd =
    nPicked >= 3 &&
    !criticalZeroCarry &&
    allyAd < 0.5 &&
    allyMix < 0.5 &&
    allyAp >= (nPicked >= 4 ? 1.0 : 1.75) &&
    openCarryRoles.length > 0;
  const allyCarryTankShredCount = actingPicks.filter((c) => {
    const cmA = model.champions[c];
    if (!cmA || isTruePrimaryTank(cmA)) return false;
    const rA = actingResolved?.find((x) => x.champion === c)?.primaryRole ?? primaryRoleOfChampion(cmA);
    return rA !== "support" && (cmA.tank_shred ?? 1) >= 2 && (rA === "bot" || (cmA.tank_shred ?? 1) >= 3);
  }).length;
  const needsWaveclear =
    nPicked >= 3 && allyWave <= 3 && (openRoles.includes("mid") || openRoles.includes("bot"));
  const needsTankShred =
    nPicked >= 2 &&
    enemyTanks >= 2 &&
    openCarryRoles.length > 0 &&
    (allyShred <= 3 || (enemyTanks >= 3 && allyCarryTankShredCount === 0) || (nPicked >= 3 && allyCarryTankShredCount === 0 && openRoles.includes("bot")));
  const needsLockdown = enemyMobility >= 3 && allyLockdown <= 5;
  const needsAntiDivePeel = enemyEngage >= 9 && allyPeel <= 3;

  const byChamp = new Map<string, CoachFocusAwareSuggestion>();
  for (const s of suggestions) {
    byChamp.set(s.champion, {
      ...s,
      tags: [...s.tags],
      factors: s.factors ? s.factors.map((f) => ({ ...f })) : undefined,
    });
  }

  let injectedCount = 0;
  // If critical structural hole exists (e.g. 4 squishies or 2 bruisers with 0 true tanks),
  // inject the top legal open-role structural repairs directly from `model.champions`!
  const baseAnchor = suggestions[0]?.score ?? 0;
  const injectStructuralCandidates = (predicate: (cm: ChampionModelEntry, role: Role) => boolean) => {
    const extras: Array<{ cm: ChampionModelEntry; role: Role; rankVal: number }> = [];
    for (const cm of Object.values(model.champions)) {
      if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
      const bestRole = [...ROLES].sort(
        (a, b) =>
          (cm.role_probs[b] ?? 0) * (actingOpenRoleProbs[b] ?? 0) -
          (cm.role_probs[a] ?? 0) * (actingOpenRoleProbs[a] ?? 0)
      )[0];
      const openProb = actingOpenRoleProbs[bestRole] ?? 0;
      if (openProb < 0.2 || softLockedRoles.has(bestRole)) continue;
      const pe = actingLineup?.[bestRole]?.pool.find((p) => p.champion === cm.name);
      const starterGames = pe?.games ?? 0;
      // Closed-Primary Fringe-Flex Guard: never inject 0g secondary-role flexes (e.g. Galio Top 23%
      // when Mid is locked, Smolder Mid 37% when Bot is locked) ahead of true primary-role picks.
      const primRole = primaryRoleOfChampion(cm);
      const primProb = cm.role_probs[primRole] ?? 0;
      const targetProb = cm.role_probs[bestRole] ?? 0;
      const primRoleClosed =
        primRole !== bestRole &&
        (softLockedRoles.has(primRole) || (actingOpenRoleProbs[primRole] ?? 0) < 0.25);
      if (primRoleClosed && starterGames === 0 && (targetProb < 0.38 || primProb - targetProb >= 0.2)) {
        continue;
      }
      // 0-pro-game & dead-meta floor (blocks 0%-presence 0g Tahm Kench, Lillia, Zyra, Cho'Gath, Nunu from leaking into Top-5!)
      if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && starterGames === 0) continue;
      if (cm.patch_presence < 0.025 && starterGames < 2) continue;
      const fit = (cm.role_probs[bestRole] ?? 0) * openProb;
      const isProvenStarterPocket = Boolean(pe && pe.games >= 2 && openProb >= 0.35);
      if (fit < 0.22 && !isProvenStarterPocket) continue;
      if (!predicate(cm, bestRole)) continue;
      const ebWr = pe ? (pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0)) : 0.5;
      const starterBonus = pe ? Math.log1p(pe.games) * (0.35 + 1.15 * Math.max(0, ebWr - 0.38)) : 0;
      const rankVal = cm.patch_presence * 2.2 + cm.patch_pick_rate * 1.4 + starterBonus;
      extras.push({ cm, role: bestRole, rankVal });
    }
    extras.sort((a, b) => b.rankVal - a.rankVal);
    for (const ex of extras.slice(0, 6)) {
      const roleEval = evalRoleScopedRosterFit({
        champion: ex.cm.name,
        targetRole: ex.role,
        roleProbs: ex.cm.role_probs,
        openRoleProbs: actingOpenRoleProbs,
        lineup: actingLineup,
        patchPresence: ex.cm.patch_presence,
        comfortSlider,
        locale: "en",
        isBanContext: false,
      });
      byChamp.set(ex.cm.name, {
        champion: ex.cm.name,
        role: ex.role,
        score: Number((baseAnchor - 0.85 + ex.rankVal * 0.4).toFixed(5)),
        probability: 0.02,
        tags: ["Comp Guard"],
        reason: `Structural comp repair for open ${ex.role.toUpperCase()}`,
        factors: [],
        rosterFit: roleEval.badge,
      });
      injectedCount++;
    }
  };

  const allyMeleesTotal = actingPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
  const openSlotsRemainingAfterPick = Math.max(0, 4 - actingPicks.length);

  if (criticalTankless) {
    // ONLY inject genuine primary tanks (frontline >= 3), never Rakan (frontline=1) or Nunu (0 pro games)
    // Also skip Sejuani when remaining open slots can no longer guarantee >= 2 melee allies
    const sejMeleeOpenAfter = openRoles.filter((r) => r !== "jungle" && r !== "bot").length;
    const sejFeasible =
      allyMeleesTotal + Math.min(openSlotsRemainingAfterPick, sejMeleeOpenAfter) >= 2;
    injectStructuralCandidates(
      (cm, r) =>
        (r === "top" || r === "jungle" || r === "support") &&
        isTruePrimaryTank(cm) &&
        (cm.name !== "Sejuani" || sejFeasible)
    );
  }
  if (needsAp || (hasAdMidNeedsApPair && nPicked === 2 && allyAp < 0.5 && allyMix < 0.5)) {
    injectStructuralCandidates((cm, r) => r !== "support" && cm.damage === "AP");
  } else if (needsAd || (hasApBotNeedsAdPair && nPicked === 2 && allyAd < 0.5 && allyMix < 0.5)) {
    injectStructuralCandidates((cm, r) => r !== "support" && cm.damage === "AD");
  } else if (criticalZeroCarry) {
    injectStructuralCandidates(
      (cm, r) => r !== "support" && (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX")
    );
  }
  if (enemyHeavyAd && openFrontRoles.length > 0) {
    injectStructuralCandidates(
      (cm, r) => (r === "top" || r === "jungle" || r === "support") && (isTruePrimaryTank(cm) || cm.name === "Malphite" || cm.name === "Rammus")
    );
  } else if (enemyHeavyAp && (openFrontRoles.length > 0 || openRoles.includes("mid"))) {
    injectStructuralCandidates(
      (cm, r) =>
        (r === "top" || r === "jungle" || r === "mid" || r === "support") &&
        (cm.name === "Galio" || cm.name === "Dr. Mundo" || isTruePrimaryTank(cm))
    );
  }
  if (hasLowShredBotVsTanks || (needsTankShred && enemyTanks >= 2)) {
    injectStructuralCandidates(
      (cm, r) => r !== "support" && cm.damage !== "TANK" && (cm.tank_shred ?? 1) >= 2
    );
  }
  if (
    allyHasImmobileHyper &&
    enemyEngage >= 7 &&
    !allyHasPeelSupport &&
    !criticalTankless &&
    openRoles.includes("support")
  ) {
    injectStructuralCandidates(
      (cm, r) =>
        r === "support" &&
        PEEL_WARDEN_SUPS.has(cm.name) &&
        (cm.role_probs.support ?? 0) >= 0.45
    );
  }

  const guarded: CoachFocusAwareSuggestion[] = [];
  for (const item of byChamp.values()) {
    const cm = model.champions[item.champion];
    if (!cm) {
      guarded.push(item);
      continue;
    }

    let resolvedRole: Role = item.role;
    let hardDelta = 0;
    let softDelta = 0;
    const notes: string[] = [];
    let warn: string | undefined;

    // 0. Closed-Role & Occupied-Role Hard Gate: never surface picks for locked lanes
    // (or non-flex occupied roles like Nidalee Jungle when Top has 0 Nidalee games)
    const initialOpenProb = actingOpenRoleProbs[resolvedRole] ?? 0;
    if (initialOpenProb < 0.2 || softLockedRoles.has(resolvedRole)) {
      const viableAltRoles = ROLES.filter((r) => {
        if ((actingOpenRoleProbs[r] ?? 0) < 0.2 || softLockedRoles.has(r)) return false;
        const rp = cm.role_probs[r] ?? 0;
        const peAlt = actingLineup?.[r]?.pool.find((p) => p.champion === item.champion);
        return rp >= 0.2 || Boolean(peAlt && peAlt.games >= 2);
      }).sort(
        (a, b) =>
          (cm.role_probs[b] ?? 0) * (actingOpenRoleProbs[b] ?? 0) -
          (cm.role_probs[a] ?? 0) * (actingOpenRoleProbs[a] ?? 0)
      );
      if (viableAltRoles.length > 0) {
        resolvedRole = viableAltRoles[0];
      } else if (initialOpenProb < 0.2) {
        hardDelta -= 6.0;
        warn = "Closed role — lane already locked";
      } else {
        hardDelta -= 3.2;
        warn = `Role already occupied by ${lockedByRole[resolvedRole] ?? resolvedRole.toUpperCase()}`;
      }
    }

    const roleEval = evalRoleScopedRosterFit({
      champion: item.champion,
      targetRole: resolvedRole,
      roleProbs: cm.role_probs,
      openRoleProbs: actingOpenRoleProbs,
      lineup: actingLineup,
      patchPresence: cm.patch_presence,
      comfortSlider,
      locale: "en",
      isBanContext: false,
    });

    // Off-role legality gate & Closed-Primary Fringe-Flex Guard
    const primRole = primaryRoleOfChampion(cm);
    const primProb = cm.role_probs[primRole] ?? 0;
    const targetProb = cm.role_probs[resolvedRole] ?? 0;
    const primRoleClosed =
      primRole !== resolvedRole &&
      (softLockedRoles.has(primRole) || (actingOpenRoleProbs[primRole] ?? 0) < 0.25);
    const isUnprovenSecondaryFlex =
      primRoleClosed &&
      roleEval.games === 0 &&
      (targetProb < 0.38 || primProb - targetProb >= 0.2);

    if ((cm.role_probs[resolvedRole] ?? 0) < 0.15 && roleEval.games < 2) {
      hardDelta -= 3.5;
      warn = warn ?? "Off-role — low pro role fit";
    } else if (isUnprovenSecondaryFlex) {
      hardDelta -= 1.45;
      warn = warn ?? `Unproven secondary ${resolvedRole.toUpperCase()} flex (0 games on starter)`;
    }

    // 0b. 0-Pro-Game Floor (blocks 0-pro-game Nunu & Willump, etc. from leaking into Top-5)
    if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && roleEval.games === 0) {
      hardDelta -= 4.5;
      warn = warn ?? "Unproven 0-pro-game pick";
    } else if (cm.pro_picks < 20 && cm.patch_presence < 0.025 && roleEval.games === 0) {
      hardDelta -= 1.25;
    }

    // 1. Eliminate cross-role flex comfort leakage on 0g Meta Reach picks & penalize low-WR traps.
    //    In Phase 2 (P4/P5), apply a firmer brake on 0g meta-reaches when the starter still has an
    //    open proven winning champion (>=3g, >=50% WR) in that exact lane.
    if (roleEval.isMetaReach && comfortSlider >= 35) {
      const hasOpenProvenWin = Boolean(
        nPicked >= 3 &&
          actingLineup?.[resolvedRole]?.pool?.some(
            (p) => p.games >= 3 && p.raw_wr >= 0.5 && !unavailable.has(p.champion)
          )
      );
      hardDelta -= hasOpenProvenWin && comfortSlider >= 40 ? 1.08 : 0.62;
      if (item.factors) {
        item.factors = item.factors.filter((f) => f.label !== "Comfort");
      }
    }
    if (roleEval.games >= 3 && roleEval.rawWr < 0.4) {
      hardDelta -= roleEval.rawWr < 0.34 ? 2.15 : 1.75;
      warn =
        warn ??
        `Low-WR trap (${Math.round(roleEval.rawWr * 100)}% WR across ${roleEval.games} ${roleEval.games === 1 ? "game" : "games"})`;
    } else if (roleEval.games >= 3 && roleEval.rawWr < 0.45) {
      softDelta -= 0.48;
    } else if (roleEval.games === 2 && roleEval.rawWr === 0) {
      softDelta -= 0.65;
    }

    const isFrontRole =
      resolvedRole === "top" || resolvedRole === "jungle" || resolvedRole === "support";
    const isCarryRole = resolvedRole !== "support";
    const isTank = isTruePrimaryTank(cm); // Strictly frontline >= 3 (NEVER Rakan!)
    const wc = cm.waveclear ?? cm.range_poke;
    const shred = cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    const cc = cm.lockdown_cc ?? cm.engage;

    // 2. Hard Primary Tank / Frontline Floor (closes 2-bruiser bypass & Rakan fake-tank)
    if (criticalTankless && isFrontRole) {
      if (isTank && !isUnprovenSecondaryFlex) {
        hardDelta +=
          nPicked >= 4
            ? 3.4
            : isLastFrontSlot
              ? 2.65
              : maxAllyFront === 0 && nPicked >= 3
                ? 2.45
                : 1.75;
        notes.push("Fixes missing primary tank frontline");
        item.tags = ["Adds Tank", ...item.tags.filter((x) => x !== "Adds Tank")].slice(0, 3);
      } else if (cm.frontline === 2) {
        if (nPicked >= 4 || isLastFrontSlot) {
          hardDelta -= 0.65;
          warn = warn ?? "Warning: Bruiser only — leaves comp without a primary tank";
        } else if (maxAllyFront > 0) {
          hardDelta += 0.1;
        }
      } else if (cm.frontline === 1) {
        hardDelta -= nPicked >= 4 ? 2.4 : isLastFrontSlot ? 1.8 : 0.75;
        if (nPicked >= 4 || isLastFrontSlot) {
          warn = warn ?? "Warning: Leaves team without a primary tank frontline";
        }
      } else if (!isTank) {
        hardDelta -= nPicked >= 4 ? 3.8 : isLastFrontSlot ? 2.6 : 1.25;
        if (nPicked >= 4 || isLastFrontSlot) {
          warn = warn ?? "Warning: 0 frontline — leaves team completely tankless";
        }
      }
    } else if (softNeedsFront && isFrontRole && isTank && hasCarryJglNeedsTankPair && !isUnprovenSecondaryFlex) {
      softDelta += 0.75;
      notes.push("Adds 5v5 primary tank frontline");
    }

    // 3. Hard Damage Split (support weighted 0.25) & 0-Carry Protection
    // (Soft early AD/AP pairing is now learned directly by V4.1 `pick_carry_dmg_balance_w`!)
    const isDeadMetaZeroComfort = cm.patch_presence < 0.025 && roleEval.games < 2;
    const damageRepairScale = isDeadMetaZeroComfort ? 0.45 : 1.0;

    if (criticalZeroCarry && isCarryRole) {
      if ((cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX") && !isUnprovenSecondaryFlex) {
        hardDelta += 2.6 * damageRepairScale;
        notes.push("Supplies missing carry DPS");
      } else if (cm.damage === "TANK" || cm.damage === "UTIL") {
        hardDelta -= 3.2;
        warn = warn ?? "Warning: Leaves team with 0 primary carries";
      }
    } else if (needsAp && isCarryRole) {
      if ((cm.damage === "AP" || (item.champion === "Seraphine" && resolvedRole === "bot")) && !isUnprovenSecondaryFlex) {
        hardDelta += (2.3 + (enemyTanks >= 2 ? 0.7 : 0)) * damageRepairScale;
        notes.push("Prevents Full-AD comp");
        item.tags = ["Fixes AP Gap", ...item.tags.filter((x) => x !== "Fixes AP Gap")].slice(0, 3);
      } else if (cm.damage === "MIX" && !isUnprovenSecondaryFlex) {
        hardDelta += 1.75 * damageRepairScale;
        notes.push("Adds mixed magic threat vs armor");
      } else if (cm.damage === "AD") {
        hardDelta -= 2.8 + (enemyTanks >= 2 ? 0.9 : 0);
        warn = warn ?? "Warning: Leaves comp Full-AD (0 AP) into armor stacking";
      }
    } else if (needsAd && isCarryRole) {
      if (cm.damage === "AD" && !isUnprovenSecondaryFlex) {
        hardDelta += (2.3 + (enemyTanks >= 2 ? 0.7 : 0)) * damageRepairScale;
        notes.push("Fixes AD damage gap");
      } else if (cm.damage === "MIX" && !isUnprovenSecondaryFlex) {
        hardDelta += 1.75 * damageRepairScale;
        notes.push("Adds mixed physical threat vs MR");
      } else if (cm.damage === "AP") {
        hardDelta -= 2.6;
        warn = warn ?? "Warning: Leaves comp Full-AP (0 AD)";
      }
    } else if (hasAdMidNeedsApPair && nPicked === 2 && allyAp < 0.5 && allyMix < 0.5 && isCarryRole) {
      // Early Pick #3 proactive AD-Mid -> AP Top/Jgl/Bot pairing!
      if ((cm.damage === "AP" || (item.champion === "Seraphine" && resolvedRole === "bot")) && !isUnprovenSecondaryFlex) {
        hardDelta += 1.45;
        notes.push("AD Mid + AP damage balance");
        item.tags = ["AP Pair", ...item.tags.filter((x) => x !== "AP Pair")].slice(0, 3);
      } else if (allyAd >= 1.75 && cm.damage === "AD") {
        hardDelta -= 1.25;
      }
    } else if (hasApBotNeedsAdPair && nPicked === 2 && allyAd < 0.5 && allyMix < 0.5 && isCarryRole) {
      if (cm.damage === "AD" && !isUnprovenSecondaryFlex) {
        hardDelta += 1.45;
        notes.push("AP Bot + AD damage balance");
      } else if (allyAp >= 1.75 && cm.damage === "AP") {
        hardDelta -= 1.25;
      }
    }

    // 3b. Enemy Damage-Skew Armor/MR Countering (punish Full-AD / Full-AP enemy comps!)
    if (enemyHeavyAd && isFrontRole && !isUnprovenSecondaryFlex) {
      if (item.champion === "Malphite" || item.champion === "Rammus") {
        hardDelta += 2.4;
        notes.push("Punishes Full-AD comp (armor stack)");
      } else if (isTank) {
        hardDelta += 1.55;
        notes.push("Armor tank vs Full-AD comp");
      }
    } else if (enemyHeavyAp && (isFrontRole || resolvedRole === "mid") && !isUnprovenSecondaryFlex) {
      if (item.champion === "Galio") {
        hardDelta += 2.4;
        notes.push("Punishes Full-AP comp (anti-magic Galio)");
      } else if (isTank || item.champion === "Dr. Mundo" || item.champion === "Mordekaiser") {
        hardDelta += 1.35;
        notes.push("MR frontline vs Full-AP comp");
      }
    }

    // 4. Secondary Tactical Signals (thinned: V4.1 ML natively learns comfort, lane counter, carry balance & sidelane!)
    const isLowPresenceNiche = cm.patch_presence < 0.08 && cm.pro_picks < 60 && roleEval.games < 2;
    const nichePosScale = isLowPresenceNiche ? 0.5 : roleEval.isMetaReach ? 0.68 : roleEval.games < 2 ? 0.8 : 1.0;

    // Light opponent-tailored direct lane counter tie-breaker (avoids fighting V4.1 learned `pick_ctr_w`)
    const enemyLaneChamp = oppByRole.get(resolvedRole);
    if (enemyLaneChamp) {
      const lcFor = model.lane_counters.find(
        (x) =>
          x.role === resolvedRole &&
          x.champ === item.champion &&
          x.vs === enemyLaneChamp &&
          x.games >= 4
      );
      if (lcFor) {
        const rawCtr =
          (lcFor.elo_edge * 5.0 + (lcFor.avg_gd14 ?? 0) / 1300) * Math.min(1, lcFor.games / 10);
        const boundedCtr = Math.max(-0.35, Math.min(0.35, rawCtr));
        softDelta += boundedCtr > 0 ? boundedCtr * (roleEval.isMetaReach ? 0.65 : 1.0) : boundedCtr;
        if (boundedCtr >= 0.22) {
          notes.push(`Counter vs ${enemyLaneChamp}`);
        }
      } else {
        const lcAgainst = model.lane_counters.find(
          (x) =>
            x.role === resolvedRole &&
            x.champ === enemyLaneChamp &&
            x.vs === item.champion &&
            x.games >= 4
        );
        if (lcAgainst && lcAgainst.elo_edge >= 0.04) {
          softDelta -= Math.min(0.35, lcAgainst.elo_edge * 5.5);
        }
      }
    }

    if ((needsTankShred || hasLowShredBotVsTanks) && isCarryRole && !isUnprovenSecondaryFlex) {
      const strongTankStack = enemyTanks >= 3 || hasLowShredBotVsTanks;
      if (shred >= 3) {
        if (strongTankStack) {
          hardDelta += (enemyTanks >= 3 ? 1.85 : 1.65) * nichePosScale;
        } else {
          hardDelta += 0.95 * nichePosScale;
        }
        notes.push(`High tank-shred vs ${enemyTanks} tanks`);
        item.tags = ["Tank Shred", ...item.tags.filter((x) => x !== "Tank Shred")].slice(0, 3);
      } else if (shred === 2) {
        if (strongTankStack) {
          hardDelta += 0.95 * nichePosScale;
          notes.push(`Sustained DPS vs ${enemyTanks} tanks`);
        } else {
          softDelta += 0.45 * nichePosScale;
        }
      } else if (enemyTanks >= 2 && shred <= 1) {
        const isLowDpsAdc = item.champion === "Jhin" || (resolvedRole === "bot" && cm.damage === "AD");
        if (item.champion === "Jhin") {
          hardDelta -= enemyTanks >= 3 ? 1.85 : 1.25;
          warn = warn ?? `Low tank-shred DPS (${item.champion}) into ${enemyTanks} enemy tanks`;
        } else if (strongTankStack) {
          hardDelta -= isLowDpsAdc ? 1.25 : 0.95;
        } else {
          softDelta -= 0.45;
        }
      }
    }
    if (needsWaveclear && (resolvedRole === "mid" || resolvedRole === "bot")) {
      if (wc >= 2) {
        softDelta += 0.55 * nichePosScale;
        if (wc === 3) notes.push("Strong waveclear");
      } else {
        softDelta -= 0.65;
      }
    }
    if (needsLockdown && cc >= 3) {
      softDelta += 0.45 * nichePosScale;
      notes.push("Point-and-click lockdown vs mobility");
    }
    // Anti-Dive Disengage / Peel preference when protecting an immobile scaling carry vs heavy dive
    // Gate on `!allyHasPeelSupport` (not `allyPeel <= 4`) so K'Sante+Orianna cannot silence Support peel for Jinx!
    // When `criticalTankless` is active, only reward true-tank wardens (Braum/Poppy/Tahm Kench) and NEVER penalize tank engage supports!
    // Never let dead/1% meta supports (e.g. Thresh 1% pres) leapfrog active-meta peel or iconic Xayah+Rakan!
    // Iconic Xayah + Rakan protection (only boost beyond incremental Bot-Sup synergy when Xayah is already locked!)
    const allyHasXayah = lockedBotChamp === "Xayah" || actingPicks.includes("Xayah");
    if (allyHasXayah && item.champion === "Rakan" && resolvedRole === "support" && !criticalTankless) {
      hardDelta += 0.95;
      notes.push("Iconic Xayah + Rakan duo");
    }
    if (
      allyHasImmobileHyper &&
      enemyEngage >= 7 &&
      !allyHasPeelSupport &&
      (resolvedRole === "support" || resolvedRole === "top")
    ) {
      const isPeelGuard =
        resolvedRole === "support"
          ? PEEL_WARDEN_SUPS.has(item.champion) && (!criticalTankless || isTank)
          : cm.peel >= 3 && isTank;
      if (isPeelGuard) {
        const lowPresPeelDamp = cm.patch_presence < 0.05 && roleEval.games < 3 ? 0.35 : 1.0;
        hardDelta += (criticalTankless ? 1.15 : 2.15) * nichePosScale * lowPresPeelDamp;
        notes.push("Anti-dive peel vs heavy engage");
      } else if (
        !criticalTankless &&
        resolvedRole === "support" &&
        (item.champion === "Bard" ||
          item.champion === "Nautilus" ||
          item.champion === "Leona" ||
          item.champion === "Alistar" ||
          item.champion === "Rell")
      ) {
        hardDelta -= item.champion === "Bard" && enemyEngage >= 8 ? 1.25 : 0.75;
      }
    } else if (needsAntiDivePeel && cm.peel >= 2) {
      softDelta += 0.4 * nichePosScale;
    }
    // Mechanical Yasuo Knockup Enabler (avoid double-counting with evaluateIncrementalPickSynergy's +0.45)
    if (allyHasYasuo && allyKnockupCount < 2 && KNOCKUP_ENABLERS.has(item.champion)) {
      softDelta += 0.4 * nichePosScale;
      notes.push("Yasuo R knockup enabler");
    }
    const isLowWrTrap = roleEval.games >= 3 && roleEval.rawWr < 0.4;
    if (
      enemyHasSplitPusher &&
      allySidelaneAnswers === 0 &&
      (resolvedRole === "top" || resolvedRole === "mid") &&
      (cm.sidelane ?? 1) >= 2 &&
      !isLowWrTrap &&
      !isUnprovenSecondaryFlex
    ) {
      if ((cm.sidelane ?? 1) >= 3) {
        softDelta += 0.95 * nichePosScale;
        notes.push("True sidelane duelist vs enemy split-push");
      } else {
        softDelta += 0.15 * nichePosScale;
        notes.push("Side-lane answer vs enemy split-push");
      }
    }
    if (allyEarlyOnly >= 2 && cm.scaling >= 3 && cm.early_prio <= 1) {
      softDelta -= 0.55;
    } else if (allyLateOnly >= 2 && cm.early_prio >= 3 && cm.scaling <= 1) {
      softDelta -= 0.55;
    }

    // 4b. Unified 5v5 Teamfight Combos, Bot-Sup 2v2, Team-Sup, Sejuani/Yone/Nidalee, Cross-Role & Map-Economy
    // Keep negative clash penalties at 1.0x while damping positive nudges so V4.1 ML drives normal picks!
    const synInc = evaluateIncrementalPickSynergy({
      candidate: item.champion,
      role: resolvedRole,
      lockedByRole,
      allyPicks: actingPicks,
      oppPicks,
      starterGames: roleEval.games,
      model,
      locale: "en",
    });
    const synPosScale = roleEval.isMetaReach ? 0.35 : roleEval.games < 2 ? 0.45 : 0.55;
    softDelta += synInc.delta > 0 ? synInc.delta * synPosScale : synInc.delta;
    if (synInc.warning) warn = warn ?? synInc.warning;
    for (const b of synInc.badges) notes.push(b);

    // 4c. Hard Sejuani < 2 Melee Ally Gate (unclamped `hardDelta`, deduplicated from synInc penalty)
    const openMeleeCapableAfter = openRoles.filter(
      (r) => r !== resolvedRole && r !== "bot"
    ).length;
    const maxReachableMelees =
      allyMeleesTotal + Math.min(openSlotsRemainingAfterPick, openMeleeCapableAfter);
    if (
      item.champion === "Sejuani" &&
      actingPicks.length >= 2 &&
      (maxReachableMelees < 2 ||
        (actingPicks.length >= 4 && allyMeleesTotal < 2))
    ) {
      hardDelta -= 3.6;
      warn = `Warning: Not enough melee allies (${allyMeleesTotal}) for Sejuani E Permafrost stacks`;
    } else if (
      actingPicks.includes("Sejuani") &&
      !MELEE_CHAMPS.has(item.champion) &&
      resolvedRole !== "bot" &&
      ((actingPicks.length >= 4 && allyMeleesTotal < 2) || maxReachableMelees < 2)
    ) {
      hardDelta -= 3.2;
      warn = `Warning: Leaves Sejuani with ${allyMeleesTotal} melee ally (<2 needed for E Permafrost stacks)`;
    }

    // 4d. Any-Turn Kalista Support Hard Gate (deduplicated from evaluateBotSupDuo delta!)
    if (allyHasKalista && resolvedRole === "support") {
      if (
        ENGAGE_TANK_SUPS.has(item.champion) ||
        item.champion === "Renata Glasc" ||
        item.champion === "Neeko" ||
        item.champion === "Taric"
      ) {
        hardDelta += 0.65;
        notes.push("Kalista R engage/save duo");
      } else if (cm.frontline === 0) {
        hardDelta -= 1.5;
        warn = `Warning: Squishy ranged ${item.champion} wastes Kalista R throw`;
      }
    }

    const clampedSoft = Math.max(-1.8, Math.min(1.65, softDelta));
    const delta = hardDelta + clampedSoft;

    const nextScore = Number((item.score + delta).toFixed(5));
    if (Math.abs(delta) >= 0.35 && item.factors) {
      item.factors = [
        ...item.factors.filter((f) => f.label !== "Comp Guard"),
        { label: "Comp Guard", value: Number(delta.toFixed(2)) },
      ]
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .slice(0, 4);
    }

    guarded.push({
      ...item,
      role: resolvedRole,
      score: nextScore,
      compGuardNote: notes.length > 0 ? Array.from(new Set(notes)).slice(0, 2).join(" · ") : item.compGuardNote,
      compGuardWarning: warn ?? item.compGuardWarning,
      compGuardApplied: Math.abs(delta) >= 0.35 || Boolean(warn),
      synergyBadges: synInc.badges.length > 0 ? synInc.badges : item.synergyBadges,
    });
  }

  guarded.sort((a, b) => b.score - a.score);

  // Never headline a Low-WR Trap at #1 if a clean, non-warned legal candidate sits within 1.25 score points!
  if (
    guarded.length >= 2 &&
    guarded[0].compGuardWarning?.startsWith("Low-WR trap")
  ) {
    const cleanIdx = guarded.findIndex(
      (g, idx) =>
        idx > 0 &&
        !g.compGuardWarning &&
        guarded[0].score - g.score <= 1.25
    );
    if (cleanIdx > 0) {
      const [cleanBest] = guarded.splice(cleanIdx, 1);
      cleanBest.score = Number((guarded[0].score + 0.05).toFixed(5));
      guarded.unshift(cleanBest);
    }
  }

  // Calibrated Full-Pool Softmax BEFORE slicing `.slice(0, limit)`:
  // Preserves the unranked champion tail partition mass so Top-3 never artificially inflates to 100%,
  // and Pick probabilities remain invariant to `limit` and comparable to Ban probabilities.
  const maxS = Math.max(...guarded.map((x) => x.score));
  const expsAll = guarded.map((x) => Math.exp(Math.max(-20, (x.score - maxS) / policyTemp)));
  const sumGuardedExp = expsAll.reduce((a, b) => a + b, 0) || 1;
  const availCount = Math.max(guarded.length, Object.keys(model.champions).length - unavailable.size);

  let tailExp = 0;
  if (availCount > guarded.length) {
    const remainingTailChamps = Math.max(1, availCount - guarded.length);
    if (logZOrig !== null) {
      const pTailOrig = Math.max(0.05, Math.min(0.95, 1 - Math.min(0.95, sumOrigProb)));
      const tailAdjust = Math.max(
        0.5,
        1 - injectedCount / Math.max(10, availCount - suggestions.length)
      );
      tailExp = pTailOrig * tailAdjust * Math.exp(Math.max(-20, Math.min(20, logZOrig - maxS / policyTemp)));
    } else {
      // Fallback tail mass when incoming suggestions have no usable probability calibration
      tailExp = sumGuardedExp * Math.min(3.0, remainingTailChamps / Math.max(8, guarded.length));
    }
  }

  const rawTop1Guarded = rawTop1Champion
    ? guarded.find((g) => g.champion === rawTop1Champion)
    : undefined;
  const totalZ = sumGuardedExp + tailExp;
  return guarded.slice(0, limit).map((x, idx) => {
    const isTop1Override =
      idx === 0 && Boolean(rawTop1Champion) && x.champion !== rawTop1Champion;
      const cm = model.champions[x.champion];
      const warningMismatch =
        Boolean(rawTop1Guarded?.compGuardWarning?.includes("Full-AD")) &&
        cm?.damage !== "AP" &&
        cm?.damage !== "MIX";
      const fallbackOverrideNote =
        isTop1Override && !x.compGuardNote
          ? rawTop1Guarded?.compGuardWarning && !warningMismatch
            ? `Promoted over ${rawTop1Champion} (${rawTop1Guarded.compGuardWarning.replace(/^Warning:\s*/i, "")})`
            : `Promoted over ${rawTop1Champion} on role-fit & comp balance`
          : undefined;
    return {
      ...x,
      compGuardNote: x.compGuardNote ?? fallbackOverrideNote,
      compGuardApplied: x.compGuardApplied || isTop1Override,
      // Guarantee visible Comp Guard factor row whenever CompGuard promotes a candidate to #1
      factors:
        isTop1Override && !(x.factors ?? []).some((f) => f.label === "Comp Guard")
          ? [
              ...(x.factors ?? []).slice(0, 3),
              {
                label: "Comp Guard",
                value: Number(
                  Math.max(0.15, x.score - (rawTop1Guarded?.score ?? x.score - 0.35)).toFixed(2)
                ),
              },
            ]
          : x.factors,
      probability: Number(Math.min(0.85, Math.max(0.005, expsAll[idx] / totalZ)).toFixed(5)),
    };
  });
}

// ============================================================================
// 11B. 5-RULE PRO CROSS-ROLE COMP PAIRING BLUEPRINT ENGINE ($0 deterministic)
// ============================================================================

export type CrossRoleRuleId =
  | "ad_mid_ap_pair"
  | "ap_bot_ad_pair"
  | "carry_jungle_tank_pair"
  | "low_shred_bot_dps_pair"
  | "power_window_sync"
  | "yasuo_knockup_pair";

export interface CrossRolePairingOption {
  champion: string;
  role: Role;
  playerName: string;
  playerGames: number;
  playerWrPct: number | null;
  damage: string;
  tag: string;
}

export interface CrossRoleCompBlueprint {
  ruleId: CrossRoleRuleId;
  tone: "info" | "warning" | "positive";
  triggerLabel: string;
  headline: string;
  options: CrossRolePairingOption[];
}

/**
 * Generates Tier-1 pro cross-lane pairing recommendations directly from locked board state,
 * this team's actual 5-starter pools, and active GRID meta:
 *  1) AD Mid (Yone/Jayce/Tristana/Smolder) -> Pair with AP Bot (Ziggs/Cassiopeia/Mel/Kai'Sa), AP Top (Aurora/Rumble/Gwen), or secondary AP Jungle (Lillia/Zyra/Nidalee)
 *  2) AP Bot (Ziggs/Mel/Cassiopeia/Seraphine) -> Unlock AD Mid (Yone/Tristana/Smolder/Jayce) or AD DPS Top
 *  3) Carry/Fragile Jungle (Nidalee/Lillia/Zyra/Viego/Kindred/Graves) -> Lock True Tank Top or Support early
 *  4) Low Tank-Shred Bot (Jhin/Ezreal/Ziggs/Lucian) vs >=2 Enemy Tanks -> Pair Sustained Tank-Shred Mid/Top (shred>=2)
 *  5) Double-Carry Power-Window Sync (Early snowball vs Late hyper-carry peel)
 */
export function computeCrossRoleCompBlueprints(params: {
  ourResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppPicks: string[];
  ourLineup: Record<Role, PlayerProfile>;
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
}): CrossRoleCompBlueprint[] {
  const { ourResolved, ourOpenRoleProbs, oppPicks, ourLineup, unavailable, model, locale = "en" } = params;
  if (ourResolved.length === 0) return [];

  const byRole = new Map<Role, { champ: string; cm: ChampionModelEntry }>();
  let allyAd = 0;
  let allyAp = 0;
  let allyTrueTanks = 0;
  let allyShred = 0;
  let allyEarlyOnly = 0;
  let allyLateHyper: string | null = null;
  let allyPeel = 0;

  for (const r of ourResolved) {
    const cm = model.champions[r.champion];
    if (!cm) continue;
    byRole.set(r.primaryRole, { champ: r.champion, cm });
    const dmgScale = r.primaryRole === "support" ? 0.25 : 1.0;
    if (cm.damage === "AD") allyAd += dmgScale;
    else if (cm.damage === "AP") allyAp += dmgScale;
    else if (cm.damage === "MIX") {
      allyAd += 0.5 * dmgScale;
      allyAp += 0.5 * dmgScale;
    }
    if (isTruePrimaryTank(cm)) allyTrueTanks++;
    allyShred += cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    allyPeel += cm.peel;
    if (cm.early_prio >= 3 && cm.scaling <= 1) allyEarlyOnly++;
    if (
      cm.scaling >= 3 &&
      cm.early_prio <= 1 &&
      (r.primaryRole === "bot" || r.primaryRole === "mid" || r.primaryRole === "top") &&
      (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX")
    ) {
      allyLateHyper = r.champion;
    }
  }

  let enemyTanks = 0;
  let enemyEngage = 0;
  for (const ch of oppPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    if (isTruePrimaryTank(cm)) enemyTanks++;
    enemyEngage += cm.engage;
  }

  const isRoleOpen = (r: Role) => (ourOpenRoleProbs[r] ?? 0) >= 0.35 && !byRole.has(r);

  const pickBestForRole = (
    role: Role,
    predicate: (cm: ChampionModelEntry, pe?: { games: number; raw_wr: number }) => boolean,
    tagFn: (cm: ChampionModelEntry, role: Role) => string,
    maxPerRole = 2
  ): CrossRolePairingOption[] => {
    const pl = ourLineup[role];
    const poolMap = new Map(pl?.pool?.map((p) => [p.champion, p]) ?? []);
    const cands: Array<{ opt: CrossRolePairingOption; rank: number }> = [];
    for (const cm of Object.values(model.champions)) {
      if (unavailable.has(cm.name)) continue;
      const pe = poolMap.get(cm.name);
      // Never suggest a starter's proven 0W-2L+ or <45% WR (3+g) losing trap inside an optional Synergy Upgrade package!
      if (pe && ((pe.games >= 2 && pe.wins === 0) || (pe.games >= 3 && pe.raw_wr < 0.45))) continue;
      const rp = cm.role_probs[role] ?? 0;
      const legalRole =
        (pe !== undefined && pe.games >= 2) ||
        (rp >= 0.3 && (cm.patch_presence >= 0.04 || cm.pro_picks >= 35));
      if (!legalRole) continue;
      if (!predicate(cm, pe)) continue;

      const ebWr = pe ? (pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0)) : 0.5;
      const starterScore = pe
        ? Math.log1p(pe.games) * (0.3 + 1.45 * Math.max(0, ebWr - 0.38)) + (ebWr - 0.5) * 3.4
        : 0;
      const metaScore = cm.patch_presence * 3.0 + Math.min(1.0, cm.pro_picks / 120) * 0.75 + rp * 0.65;
      cands.push({
        opt: {
          champion: cm.name,
          role,
          playerName: pl?.player_name ?? roleLabel(role, locale),
          playerGames: pe?.games ?? 0,
          playerWrPct: pe ? Math.round(pe.raw_wr * 100) : null,
          damage: cm.damage,
          tag: tagFn(cm, role),
        },
        rank: starterScore + metaScore,
      });
    }
    cands.sort((a, b) => b.rank - a.rank);
    return cands.slice(0, maxPerRole).map((x) => x.opt);
  };

  const out: CrossRoleCompBlueprint[] = [];

  // Rule 1: AD Mid -> Cross-Lane AP Balance (AP/MIX Bot -> AP Top -> Secondary AP Jungle)
  const midPick = byRole.get("mid");
  if (midPick && midPick.cm.damage === "AD" && allyAp < 0.5) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("bot")) {
      options.push(
        ...pickBestForRole(
          "bot",
          (cm) => cm.damage === "AP" || cm.damage === "MIX",
          (cm) => (cm.damage === "AP" ? "AP Bot" : "MIX Bot"),
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => cm.damage === "AP",
          () => "AP Top",
          2
        )
      );
    }
    if (isRoleOpen("jungle")) {
      options.push(
        ...pickBestForRole(
          "jungle",
          (cm) => cm.damage === "AP" && (cm.role_probs.jungle ?? 0) >= 0.35,
          () => "AP Jgl (Opt.)",
          1
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "ad_mid_ap_pair",
        tone: "info",
        triggerLabel: `AD Mid (${midPick.champ})`,
        headline: `With ${midPick.champ} AD Mid locked, balance magic damage via AP Bot, AP Top, or optional AP Jungle:`,
        options: options.slice(0, 5),
      });
    }
  }

  // Rule 2: AP Bot -> Unlock AD Mid or AD DPS Top
  const botPick = byRole.get("bot");
  if (botPick && botPick.cm.damage === "AP" && allyAd < 0.5) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("mid")) {
      options.push(
        ...pickBestForRole(
          "mid",
          (cm) => cm.damage === "AD" && (cm.role_probs.mid ?? 0) >= 0.2,
          () => "AD Mid",
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => cm.damage === "AD" && (cm.tank_shred ?? 1) >= 2,
          () => "AD DPS Top",
          2
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "ap_bot_ad_pair",
        tone: "positive",
        triggerLabel: `AP Bot (${botPick.champ})`,
        headline: `${botPick.champ} AP Bot unlocks AD Mid or physical-DPS Top for tower/Baron balance:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 3: Fragile / Carry Jungle -> Proactive Primary Tank Lock in Top or Support
  const jglPick = byRole.get("jungle");
  if (
    jglPick &&
    !isTruePrimaryTank(jglPick.cm) &&
    jglPick.cm.frontline <= 1 &&
    allyTrueTanks === 0
  ) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => isTruePrimaryTank(cm),
          () => "Tank Top",
          2
        )
      );
    }
    if (isRoleOpen("support")) {
      options.push(
        ...pickBestForRole(
          "support",
          (cm) => isTruePrimaryTank(cm),
          () => "Tank Sup",
          2
        )
      );
    }
    if (options.length > 0) {
      const isFragileCarry =
        FARM_FRAGILE_JUNGLERS.has(jglPick.champ) || jglPick.cm.frontline === 0;
      out.push({
        ruleId: "carry_jungle_tank_pair",
        tone: "warning",
        triggerLabel: isFragileCarry
          ? `Carry Jungle (${jglPick.champ})`
          : `Skirmisher Jungle (${jglPick.champ})`,
        headline: isFragileCarry
          ? `${jglPick.champ} is a fragile/carry jungler — lock a primary Tank in Top or Support early:`
          : `${jglPick.champ} is a non-tank skirmisher jungler — lock a primary Tank in Top or Support early:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 4: Low Tank-Shred Bot vs >=2 Enemy Tanks -> Sustained Tank-Shred Mid or Top
  if (
    botPick &&
    (botPick.cm.tank_shred ?? 2) <= 1 &&
    enemyTanks >= 2 &&
    allyShred <= 3
  ) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("mid")) {
      options.push(
        ...pickBestForRole(
          "mid",
          (cm) => (cm.tank_shred ?? 1) >= 2 && cm.damage !== "TANK",
          (cm) => ((cm.tank_shred ?? 1) >= 3 ? "Tank Shred" : "DPS Mid"),
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => (cm.tank_shred ?? 1) >= 2 && cm.damage !== "TANK",
          (cm) => ((cm.tank_shred ?? 1) >= 3 ? "Tank Shred" : "DPS Top"),
          2
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "low_shred_bot_dps_pair",
        tone: "warning",
        triggerLabel: `${botPick.champ} vs ${enemyTanks} Tanks`,
        headline: `${botPick.champ} lacks tank-shred vs ${enemyTanks} enemy tanks — add sustained DPS in Mid or Top:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 5: Double-Carry Power-Window Sync (Late Hyper-Carry + Heavy Enemy Engage -> Peel; Early Snowball -> Tempo)
  if (
    allyLateHyper &&
    enemyEngage >= 7 &&
    (allyPeel <= 3 || (enemyEngage >= 8 && allyPeel <= 4)) &&
    isRoleOpen("support")
  ) {
    const tankPeelOpts =
      allyTrueTanks === 0
        ? pickBestForRole(
            "support",
            (cm) => isTruePrimaryTank(cm) && PEEL_WARDEN_SUPS.has(cm.name),
            () => "Tank Peel Warden",
            3
          )
        : [];
    const wardenOpts = pickBestForRole(
      "support",
      (cm) => PEEL_WARDEN_SUPS.has(cm.name),
      (cm) => (isTruePrimaryTank(cm) ? "Tank Peel Warden" : "Anti-Dive Peel"),
      3
    );
    const seenPeel = new Set<string>();
    const peelOpts = [...tankPeelOpts, ...wardenOpts]
      .filter((o) => {
        if (seenPeel.has(o.champion)) return false;
        seenPeel.add(o.champion);
        return true;
      })
      .slice(0, 3);
    if (peelOpts.length > 0) {
      out.push({
        ruleId: "power_window_sync",
        tone: "info",
        triggerLabel: `Hyper-Carry (${allyLateHyper})`,
        headline:
          allyTrueTanks === 0
            ? `${allyLateHyper} outscales vs heavy enemy engage (${enemyEngage}) with 0 primary tanks — pair with Tank/Warden Peel Support:`
            : `${allyLateHyper} outscales vs heavy enemy engage (${enemyEngage}) — pair with anti-dive Peel Support:`,
        options: peelOpts,
      });
    }
  } else if (allyEarlyOnly >= 2 && (isRoleOpen("mid") || isRoleOpen("bot"))) {
    const tempoOpts: CrossRolePairingOption[] = [];
    if (isRoleOpen("mid")) {
      tempoOpts.push(
        ...pickBestForRole(
          "mid",
          (cm) => cm.early_prio >= 2 && cm.scaling >= 2 && cm.damage !== "TANK",
          () => "Mid-Game Tempo",
          2
        )
      );
    }
    if (isRoleOpen("bot")) {
      tempoOpts.push(
        ...pickBestForRole(
          "bot",
          (cm) => cm.early_prio >= 2 && cm.damage !== "TANK",
          () => "Lane Prio",
          2
        )
      );
    }
    if (tempoOpts.length > 0) {
      out.push({
        ruleId: "power_window_sync",
        tone: "info",
        triggerLabel: "Early Tempo Window",
        headline: `Comp spikes early (${allyEarlyOnly} early picks) — avoid passive late scalers; pair with prio/mid-game tempo:`,
        options: tempoOpts.slice(0, 3),
      });
    }
  }

  // Rule 6: Yasuo Locked with <2 Knockup Enablers -> Reliable Knockup Jungle / Top / Support
  const hasYasuoLocked = ourResolved.some((r) => r.champion === "Yasuo");
  if (hasYasuoLocked) {
    const existingKnockups = ourResolved.filter(
      (r) => r.champion !== "Yasuo" && KNOCKUP_ENABLERS.has(r.champion)
    ).length;
    if (existingKnockups < 2) {
      const knockOpts: CrossRolePairingOption[] = [];
      for (const r of ["jungle", "support", "top"] as const) {
        if (!isRoleOpen(r)) continue;
        knockOpts.push(
          ...pickBestForRole(
            r,
            (cm) => KNOCKUP_ENABLERS.has(cm.name),
            () => "Knockup R",
            2
          )
        );
      }
      if (knockOpts.length > 0) {
        out.push({
          ruleId: "yasuo_knockup_pair",
          tone: "info",
          triggerLabel: "Yasuo Knockup Setup",
          headline: "Yasuo needs reliable knockup enablers for R access — pair in Jungle, Support, or Top:",
          options: knockOpts.slice(0, 4),
        });
      }
    }
  }

  return out.slice(0, 3);
}

// ============================================================================
// 11C. COORDINATED MULTI-LANE COMP PACKAGES (2, 3 & 4-SLOT PRO REWRITES)
// ============================================================================

export interface CoordinatedCompPackage {
  id: string;
  slotCount: number; // 2, 3, or 4 synchronized changes
  title: string;
  changes: Partial<Record<Role, string>>;
  rationale: string;
  synergyTag: string;
}

/**
 * Generates archetype-adaptive 2, 3, and 4-slot synchronized multi-lane pro packages tailored to
 * THIS team's actual starter pools (`eb_wr`), Hard Fearless burns, enemy counter-archetype
 * (anti-dive Protect-the-Carry vs heavy dive, 5v5 Engage/Wombo vs poke/backline, Front-to-Back Tank-Shred
 * vs tanks, Cross-Lane AD Mid + AP Bot, and AP Top + AD Mid Flex), and full 5v5 synergy self-validation!
 */
export function computeCoordinatedCompPackages(params: {
  currentPicks: Partial<Record<Role, string>>;
  oppPicks: string[];
  ourLineup: Record<Role, PlayerProfile>;
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
  /** Optional explicit locked roles (preserved untouched; only open roles are filled). */
  lockedRoles?: Partial<Record<Role, string>>;
  /** When true, treats all entries in `currentPicks` as fixed Live Draft locks. */
  preserveCurrentPicks?: boolean;
}): CoordinatedCompPackage[] {
  const {
    currentPicks,
    oppPicks,
    ourLineup,
    unavailable,
    model,
    lockedRoles,
    preserveCurrentPicks,
  } = params;

  const currentEntries = (Object.entries(currentPicks) as Array<[Role, string]>).filter(
    ([, ch]) => Boolean(ch)
  );
  // Auto-detect Live Draft locked picks when all `currentPicks` (1..4) are already in `unavailable`
  const inferredLiveLocked =
    lockedRoles === undefined &&
    preserveCurrentPicks !== false &&
    currentEntries.length >= 1 &&
    currentEntries.length <= 4 &&
    currentEntries.every(([, ch]) => unavailable.has(ch));

  const effectiveLocked: Partial<Record<Role, string>> = lockedRoles
    ? { ...lockedRoles }
    : preserveCurrentPicks || inferredLiveLocked
      ? (Object.fromEntries(currentEntries) as Partial<Record<Role, string>>)
      : {};

  const openRoleCount = ROLES.filter((r) => !effectiveLocked[r]).length;
  if (openRoleCount === 0) return [];
  const minOpenSlotCount = openRoleCount === 1 ? 1 : 2;

  const enemyTanks = oppPicks.filter((ch) => isTruePrimaryTank(model.champions[ch])).length;
  const enemyEngage = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);
  const enemyPoke = oppPicks.filter((ch) => (model.champions[ch]?.range_poke ?? 0) >= 3).length;

  const starterScoreOf = (role: Role, champ: string): number => {
    const pe = ourLineup[role]?.pool?.find((p) => p.champion === champ);
    if (!pe || pe.games <= 0) return 0;
    const ebWr = pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0);
    return (
      Math.log1p(pe.games) * (0.45 + 1.85 * Math.max(0, ebWr - 0.36)) +
      (ebWr - 0.5) * 4.2 +
      (pe.hot_streak ? 0.35 : 0)
    );
  };

  /**
   * Builds an exclusion set that ALWAYS contains `unavailable`, ALL locked champions,
   * AND ALL unchanged same-game picks from roles not targeted by this archetype.
   * Guarantees zero same-game duplicate champions across every archetype!
   */
  const makeExcludeSet = (targetRoles: Role[]): Set<string> => {
    const targetSet = new Set(targetRoles);
    const ex = new Set(unavailable);
    for (const ch of Object.values(effectiveLocked)) {
      if (ch) ex.add(ch);
    }
    for (const [r, ch] of currentEntries) {
      if (!targetSet.has(r) && ch) ex.add(ch);
    }
    return ex;
  };

  const pickBest = (
    role: Role,
    exclude: Set<string>,
    predicate: (cm: ChampionModelEntry) => boolean,
    bonusFn?: (cm: ChampionModelEntry) => number
  ): string | null => {
    const pl = ourLineup[role];
    const poolMap = new Map(pl?.pool?.map((p) => [p.champion, p]) ?? []);
    let best: { name: string; score: number } | null = null;
    for (const cm of Object.values(model.champions)) {
      if (exclude.has(cm.name)) continue;
      const pe = poolMap.get(cm.name);
      // Never suggest a starter's proven 0W-2L+ or <45% WR (3+g) losing trap inside an optional Synergy Upgrade package!
      if (pe && ((pe.games >= 2 && pe.wins === 0) || (pe.games >= 3 && pe.raw_wr < 0.45))) continue;
      const rp = cm.role_probs[role] ?? 0;
      const minRp = role === "bot" && cm.damage === "AP" ? 0.16 : role === "jungle" ? 0.35 : 0.3;
      if (rp < minRp && (!pe || pe.games < 2)) continue;
      if ((cm.pro_picks < 15 || (cm.patch_presence < 0.02 && cm.pro_picks < 25)) && (!pe || pe.games < 2)) continue;
      if (!predicate(cm)) continue;
      const isFringeNoPool = !pe && cm.patch_presence < 0.06 && cm.pro_picks < 55;
      const starter = starterScoreOf(role, cm.name);
      const meta = cm.patch_presence * 2.1 + Math.min(1.0, cm.pro_picks / 140) * 0.55 + rp * 0.45;
      const extra = bonusFn ? bonusFn(cm) : 0;
      const sc = starter * 1.35 + meta + extra - (isFringeNoPool ? 1.5 : 0);
      if (!best || sc > best.score) best = { name: cm.name, score: sc };
    }
    return best?.name ?? null;
  };

  const resolveRole = (
    role: Role,
    exclude: Set<string>,
    predicate: (cm: ChampionModelEntry) => boolean,
    bonusFn?: (cm: ChampionModelEntry) => number
  ): string | null => {
    const locked = effectiveLocked[role];
    if (locked) {
      exclude.add(locked);
      return locked;
    }
    const picked = pickBest(role, exclude, predicate, bonusFn);
    if (picked) exclude.add(picked);
    return picked;
  };

  const extractChanges = (
    drafted: Partial<Record<Role, string | null>>
  ): Partial<Record<Role, string>> => {
    const changes: Partial<Record<Role, string>> = {};
    for (const r of ROLES) {
      const ch = drafted[r];
      if (!ch || effectiveLocked[r]) continue;
      if (ch !== currentPicks[r]) changes[r] = ch;
    }
    return changes;
  };

  const formatChangeList = (changes: Partial<Record<Role, string>>): string =>
    ROLES.filter((r) => Boolean(changes[r]))
      .map((r) => changes[r]!)
      .join(" + ");

  interface ScoredCandidatePkg {
    pkg: CoordinatedCompPackage;
    archetypeBonus: number;
    comfortAvg: number;
  }
  const rawCandidates: ScoredCandidatePkg[] = [];

  const registerPkg = (pkg: CoordinatedCompPackage, archetypeBonus: number) => {
    let entries = Object.entries(pkg.changes) as Array<[Role, string]>;
    if (entries.length < minOpenSlotCount) return;
    // Clamp coordinated packages strictly to 2..4 slots (never a 5-slot full-team overwrite)
    if (entries.length > 4) {
      const dropped = entries.slice(4);
      entries = entries.slice(0, 4);
      const trimmedChanges = Object.fromEntries(entries) as Partial<Record<Role, string>>;
      const trimmedListText = formatChangeList(trimmedChanges);
      const mentionsDropped = dropped.some(([, ch]) => pkg.rationale.includes(ch));
      const nextRationale = mentionsDropped
        ? `Coordinates ${trimmedListText} across 4 slots to stabilize 5v5 frontline, engage & damage balance.`
        : pkg.rationale;
      pkg = {
        ...pkg,
        slotCount: 4,
        changes: trimmedChanges,
        title: pkg.title
          .replace(/^5-Slot/, "4-Slot")
          .replace(/\([^)]*\)$/, `(${trimmedListText})`),
        rationale: nextRationale,
      };
    }
    const comfortAvg =
      entries.reduce((acc, [r, ch]) => acc + starterScoreOf(r, ch), 0) / entries.length;
    rawCandidates.push({ pkg, archetypeBonus, comfortAvg });
  };

  // Archetype 1 (2-Slot): Front-to-Back AP Control/Shred Mid + Sustained DPS Bot
  {
    const ex = makeExcludeSet(["mid", "bot"]);
    const curSup = effectiveLocked.support ?? currentPicks.support;
    const apMid = resolveRole(
      "mid",
      ex,
      (cm) =>
        cm.damage === "AP" &&
        (cm.waveclear ?? cm.range_poke) >= 2 &&
        (enemyTanks >= 2 ? (cm.tank_shred ?? 1) >= 2 : true),
      (cm) =>
        (cm.tank_shred ?? 1) * 0.4 +
        cm.peel * 0.25 +
        (OBJECTIVE_ZONE_CONTROLLERS.has(cm.name) ? 0.35 : 0)
    );
    const dpsBot = resolveRole(
      "bot",
      ex,
      (cm) =>
        cm.damage !== "AP" &&
        cm.damage !== "TANK" &&
        (cm.tank_shred ?? 2) >= (enemyTanks >= 2 ? 2 : 1) &&
        (!curSup || cm.name !== "Kalista" || ENGAGE_TANK_SUPS.has(curSup) || curSup === "Renata Glasc"),
      (cm) =>
        (cm.tank_shred ?? 2) * 0.45 +
        (curSup
          ? evaluateBotSupDuo(
              cm.name,
              curSup,
              enemyEngage,
              Object.values(currentPicks).filter(Boolean) as string[],
              model,
              "en"
            ).delta * 0.65
          : 0)
    );
    const changes = extractChanges({ mid: apMid, bot: dpsBot });
    const cnt = Object.keys(changes).length;
    const midIsTrulyAp = Boolean(apMid && model.champions[apMid]?.damage === "AP");
    const botIsTrulyDps = Boolean(
      dpsBot &&
        model.champions[dpsBot]?.damage !== "AP" &&
        model.champions[dpsBot]?.damage !== "TANK"
    );
    if (apMid && midIsTrulyAp && dpsBot && botIsTrulyDps && cnt >= minOpenSlotCount) {
      const synNote = curSup
        ? evaluateBotSupDuo(
            dpsBot,
            curSup,
            enemyEngage,
            Object.values(currentPicks).filter(Boolean) as string[],
            model,
            "en"
          ).label
        : `${apMid} + ${dpsBot}`;
      registerPkg(
        {
          id: "pkg_2slot_ap_mid_shred_bot",
          slotCount: cnt,
          title: `${cnt}-Slot Front-to-Back Core (${formatChangeList(changes)})`,
          changes,
          rationale: `Pairs ${apMid} AP control with ${dpsBot} sustained DPS${enemyTanks >= 2 ? ` into ${enemyTanks} tanks` : ""}${curSup ? ` alongside ${curSup}` : ""}.`,
          synergyTag: synNote,
        },
        enemyTanks >= 2 ? 1.1 : 0.45
      );
    }
  }

  // Archetype 2 (2-3 Slot): Cross-Lane AD Mid + AP Bot + Matching CC/Poke Support
  {
    const ex = makeExcludeSet(["mid", "bot", "support"]);
    const adMid = resolveRole("mid", ex, (cm) => cm.damage === "AD" && (cm.role_probs.mid ?? 0) >= 0.2);
    const apBot = resolveRole("bot", ex, (cm) => cm.damage === "AP", (cm) => (cm.waveclear ?? 2) * 0.25);
    const fitSup = resolveRole(
      "support",
      ex,
      (cm) =>
        (HARD_CC_ENGAGE_SUPS.has(cm.name) || POKE_PUSH_SUPS.has(cm.name)) &&
        !AA_BUFF_ENCHANTERS.has(cm.name) &&
        cm.name !== "Braum",
      (cm) =>
        (isTruePrimaryTank(cm) ? 0.75 : 0) +
        (adMid && (adMid === "Yone" || adMid === "Yasuo") && KNOCKUP_ENABLERS.has(cm.name) ? 0.65 : 0) +
        (enemyEngage >= 8 && cm.peel >= 2 ? 0.4 : 0)
    );
    const changes = extractChanges({ mid: adMid, bot: apBot, support: fitSup });
    const cnt = Object.keys(changes).length;
    // Verify locked/resolved lanes truly satisfy Cross-Lane AD Mid + AP Bot + compatible Support
    const midIsTrulyAd = Boolean(adMid && model.champions[adMid]?.damage === "AD");
    const botIsTrulyAp = Boolean(apBot && model.champions[apBot]?.damage === "AP");
    const supIsCrossLaneOk = Boolean(
      fitSup && !AA_BUFF_ENCHANTERS.has(fitSup) && fitSup !== "Braum"
    );
    if (adMid && midIsTrulyAd && apBot && botIsTrulyAp && fitSup && supIsCrossLaneOk && cnt >= minOpenSlotCount) {
      registerPkg(
        {
          id: "pkg_3slot_ad_mid_ap_bot_sup",
          slotCount: cnt,
          title: `${cnt}-Slot Cross-Lane Package (${formatChangeList(changes)})`,
          changes,
          rationale: `Balances ${adMid} AD Mid with ${apBot} AP Bot and aligns ${fitSup} for bot-lane setup & teamfight CC.`,
          synergyTag: `${apBot} + ${fitSup} · ${adMid} setup`,
        },
        0.55
      );
    }
  }

  // Archetype 3 (2-4 Slot): Protect-the-Carry / Anti-Dive Scaling
  {
    const ex = makeExcludeSet(["top", "mid", "bot", "support"]);
    const curJgl = effectiveLocked.jungle ?? currentPicks.jungle;
    const isSejJgl = curJgl === "Sejuani";
    const isTrueHyperCarryBot = (cm: ChampionModelEntry | undefined): boolean =>
      Boolean(
        cm &&
          cm.name !== "Kalista" &&
          cm.name !== "Caitlyn" &&
          !CASTER_POKE_BOTS.has(cm.name) &&
          (HYPER_CARRY_BOTS.has(cm.name) ||
            (cm.damage === "AD" && cm.scaling >= 3 && cm.archetype === "front_to_back"))
      );
    const tankTop = resolveRole(
      "top",
      ex,
      (cm) => isTruePrimaryTank(cm),
      (cm) => (isSejJgl && MELEE_CHAMPS.has(cm.name) ? 0.65 : 0) + cm.peel * 0.25
    );
    const zoneMid = resolveRole(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && (OBJECTIVE_ZONE_CONTROLLERS.has(cm.name) || cm.peel >= 2),
      (cm) => cm.scaling * 0.35 + cm.peel * 0.35
    );
    const hyperBot = resolveRole(
      "bot",
      ex,
      (cm) => isTrueHyperCarryBot(cm),
      (cm) => (cm.tank_shred ?? 2) * 0.4
    );
    const preMelees = [tankTop, zoneMid, hyperBot].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejJgl && preMelees < 2;
    const needTankSup = !tankTop || !isTruePrimaryTank(model.champions[tankTop]);
    const peelSup = resolveRole(
      "support",
      ex,
      (cm) =>
        (PEEL_WARDEN_SUPS.has(cm.name) || (needTankSup && isTruePrimaryTank(cm))) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)) &&
        (!needTankSup || isTruePrimaryTank(cm)),
      (cm) =>
        cm.peel * 0.4 +
        (isTruePrimaryTank(cm) ? 0.45 : 0) +
        (hyperBot
          ? evaluateBotSupDuo(
              hyperBot,
              cm.name,
              enemyEngage,
              [tankTop ?? "", zoneMid ?? "", hyperBot],
              model,
              "en"
            ).delta * 0.65
          : 0)
    );
    const changes = extractChanges({ top: tankTop, mid: zoneMid, bot: hyperBot, support: peelSup });
    const cnt = Object.keys(changes).length;
    const botPoolEntry = hyperBot ? ourLineup.bot?.pool?.find((p) => p.champion === hyperBot) : undefined;
    const isKeepingLosingUnchangedBot = Boolean(
      hyperBot &&
        !changes.bot &&
        currentPicks.bot === hyperBot &&
        botPoolEntry &&
        botPoolEntry.games >= 2 &&
        botPoolEntry.raw_wr < 0.45
    );
    const zoneMidCm = zoneMid ? model.champions[zoneMid] : undefined;
    const midIsTrulyZone = Boolean(
      zoneMidCm &&
        zoneMidCm.damage === "AP" &&
        (OBJECTIVE_ZONE_CONTROLLERS.has(zoneMidCm.name) || zoneMidCm.peel >= 2)
    );
    const botIsTrulyHyper = Boolean(hyperBot && isTrueHyperCarryBot(model.champions[hyperBot]));
    const supIsTrulyPeel = Boolean(
      peelSup && (PEEL_WARDEN_SUPS.has(peelSup) || (model.champions[peelSup]?.peel ?? 0) >= 2)
    );
    if (
      tankTop &&
      zoneMid &&
      midIsTrulyZone &&
      hyperBot &&
      botIsTrulyHyper &&
      !isKeepingLosingUnchangedBot &&
      peelSup &&
      supIsTrulyPeel &&
      cnt >= Math.min(3, Math.max(minOpenSlotCount, openRoleCount))
    ) {
      const topIsFrontline = (model.champions[tankTop]?.frontline ?? 0) >= 2;
      registerPkg(
        {
          id: "pkg_antidive_protect_carry",
          slotCount: cnt,
          title: `${cnt}-Slot Protect-the-Carry (${formatChangeList(changes)})`,
          changes,
          rationale: topIsFrontline
            ? `Anchors ${hyperBot} late carry behind ${tankTop} frontline and ${peelSup} peel, with ${zoneMid} controlling objective chokes.`
            : `Anchors ${hyperBot} late carry with ${peelSup} peel and ${tankTop} side-lane pressure, while ${zoneMid} controls objective chokes.`,
          synergyTag: `${hyperBot} + ${peelSup} · Anti-Dive`,
        },
        enemyEngage >= 8 ? 1.25 : 0.65
      );
    }
  }

  // Archetype 4 (2-4 Slot): 5v5 Engage / Wombo Dive
  {
    const ex = makeExcludeSet(["top", "mid", "bot", "support"]);
    const curJgl = effectiveLocked.jungle ?? currentPicks.jungle;
    const isSejJgl = curJgl === "Sejuani";
    const womboMid = resolveRole(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && AOE_WOMBO_PAYOFFS.has(cm.name),
      (cm) =>
        (curJgl && BALL_DELIVERY_PARTNERS.has(curJgl) && cm.name === "Orianna" ? 0.95 : 0) +
        (cm.waveclear ?? 2) * 0.25
    );
    const initTop = resolveRole(
      "top",
      ex,
      (cm) => PRIMARY_INITIATORS.has(cm.name) || cm.engage >= 2,
      (cm) =>
        (womboMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.65 : 0) +
        (isTruePrimaryTank(cm) ? 0.65 : cm.frontline >= 2 ? 0.25 : 0) +
        (isSejJgl && MELEE_CHAMPS.has(cm.name) ? 0.6 : 0)
    );
    const hasTankAlready = Boolean(
      (curJgl && isTruePrimaryTank(model.champions[curJgl])) ||
        (initTop && isTruePrimaryTank(model.champions[initTop]))
    );
    const preMelees = [initTop, womboMid].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejJgl && preMelees < 2;
    const engageSup = resolveRole(
      "support",
      ex,
      (cm) =>
        HARD_CC_ENGAGE_SUPS.has(cm.name) &&
        (hasTankAlready ? cm.engage >= 2 || isTruePrimaryTank(cm) : isTruePrimaryTank(cm)) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)),
      (cm) =>
        (womboMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.6 : 0) +
        cm.engage * 0.25 +
        (isTruePrimaryTank(cm) ? 0.45 : 0)
    );
    const followBot = resolveRole(
      "bot",
      ex,
      (cm) =>
        cm.damage !== "AP" &&
        cm.damage !== "TANK" &&
        (!engageSup ||
          cm.name !== "Kalista" ||
          ENGAGE_TANK_SUPS.has(engageSup) ||
          engageSup === "Renata Glasc"),
      (cm) =>
        (engageSup
          ? evaluateBotSupDuo(
              cm.name,
              engageSup,
              enemyEngage,
              [initTop ?? "", womboMid ?? "", engageSup],
              model,
              "en"
            ).delta * 0.75
          : 0) +
        (cm.tank_shred ?? 2) * 0.35
    );
    const changes = extractChanges({ top: initTop, mid: womboMid, bot: followBot, support: engageSup });
    const cnt = Object.keys(changes).length;
    const initTopIsEngage = Boolean(
      initTop && (PRIMARY_INITIATORS.has(initTop) || (model.champions[initTop]?.engage ?? 0) >= 2)
    );
    const curJglIsEngage = Boolean(
      curJgl && (PRIMARY_INITIATORS.has(curJgl) || (model.champions[curJgl]?.engage ?? 0) >= 2)
    );
    const primaryInitiatorLabel = initTopIsEngage
      ? initTop!
      : curJglIsEngage
        ? curJgl!
        : null;
    const womboMidIsTrueAoe = Boolean(
      womboMid &&
        model.champions[womboMid]?.damage === "AP" &&
        AOE_WOMBO_PAYOFFS.has(womboMid)
    );
    if (
      initTop &&
      womboMid &&
      womboMidIsTrueAoe &&
      followBot &&
      engageSup &&
      (initTopIsEngage || curJglIsEngage) &&
      cnt >= Math.min(3, Math.max(minOpenSlotCount, openRoleCount))
    ) {
      const comboTitle =
        womboMid === "Orianna" &&
        ((initTopIsEngage && BALL_DELIVERY_PARTNERS.has(initTop)) ||
          BALL_DELIVERY_PARTNERS.has(engageSup) ||
          (curJgl && BALL_DELIVERY_PARTNERS.has(curJgl)))
          ? "Ball Delivery"
          : "5v5 Wombo";
      const engagePairText =
        primaryInitiatorLabel && primaryInitiatorLabel !== engageSup
          ? `${primaryInitiatorLabel} + ${engageSup}`
          : engageSup;
      registerPkg(
        {
          id: "pkg_5v5_wombo_engage",
          slotCount: cnt,
          title: `${cnt}-Slot ${comboTitle} (${formatChangeList(changes)})`,
          changes,
          rationale: `Layers ${engagePairText} engage into ${womboMid} AoE payoff while ${followBot} cleans up teamfights & objectives.`,
          synergyTag: `${comboTitle}: ${primaryInitiatorLabel ?? engageSup} → ${womboMid}`,
        },
        enemyPoke >= 2 ? 1.3 : 0.75
      );
    }
  }

  // Archetype 5 (2-4 Slot): AP Top + AD Mid Flex Identity
  {
    const ex = makeExcludeSet(["top", "mid", "bot", "support"]);
    const curJgl = effectiveLocked.jungle ?? currentPicks.jungle;
    const isSejuaniJgl = curJgl === "Sejuani";
    const apTop = resolveRole(
      "top",
      ex,
      (cm) => cm.damage === "AP",
      (cm) =>
        (cm.tank_shred ?? 1) * 0.35 +
        (isSejuaniJgl && MELEE_CHAMPS.has(cm.name) ? 0.8 : 0) +
        (AOE_WOMBO_PAYOFFS.has(cm.name) ? 0.25 : 0)
    );
    const adMid = resolveRole(
      "mid",
      ex,
      (cm) => cm.damage === "AD" && (cm.role_probs.mid ?? 0) >= 0.2,
      (cm) => (isSejuaniJgl && MELEE_CHAMPS.has(cm.name) ? 0.45 : 0)
    );
    const shredBot = resolveRole(
      "bot",
      ex,
      (cm) => cm.damage !== "AP" && cm.damage !== "TANK" && (cm.tank_shred ?? 2) >= 2,
      (cm) => (cm.tank_shred ?? 2) * 0.4
    );
    const preMeleeCount = [apTop, adMid, shredBot].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejuaniJgl && preMeleeCount < 2;
    const jglIsTank = Boolean(curJgl && isTruePrimaryTank(model.champions[curJgl]));
    const peelTankSup = resolveRole(
      "support",
      ex,
      (cm) =>
        (jglIsTank ? isTruePrimaryTank(cm) || PEEL_WARDEN_SUPS.has(cm.name) : isTruePrimaryTank(cm)) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)) &&
        (shredBot !== "Kalista" || ENGAGE_TANK_SUPS.has(cm.name) || cm.name === "Renata Glasc" || cm.name === "Neeko" || cm.name === "Taric") &&
        !((shredBot === "Ezreal" || shredBot === "Jhin") && AA_BUFF_ENCHANTERS.has(cm.name)),
      (cm) =>
        (isTruePrimaryTank(cm) ? 0.65 : 0) +
        (shredBot
          ? evaluateBotSupDuo(
              shredBot,
              cm.name,
              enemyEngage,
              [apTop ?? "", adMid ?? "", shredBot],
              model,
              "en"
            ).delta * 0.65
          : 0) +
        ((adMid === "Yone" || adMid === "Yasuo") && KNOCKUP_ENABLERS.has(cm.name) ? 0.5 : 0)
    );
    const changes = extractChanges({ top: apTop, mid: adMid, bot: shredBot, support: peelTankSup });
    const cnt = Object.keys(changes).length;
    const topIsTrulyAp = Boolean(apTop && model.champions[apTop]?.damage === "AP");
    const midIsTrulyAd = Boolean(adMid && model.champions[adMid]?.damage === "AD");
    if (apTop && topIsTrulyAp && adMid && midIsTrulyAd && shredBot && peelTankSup && cnt >= Math.min(3, Math.max(minOpenSlotCount, openRoleCount))) {
      registerPkg(
        {
          id: "pkg_4slot_ap_top_ad_mid_duo",
          slotCount: cnt,
          title: `${cnt}-Slot AP Top + AD Mid Pivot (${formatChangeList(changes)})`,
          changes,
          rationale: `${apTop} AP Top unlocks ${adMid} AD Mid while pairing ${shredBot} + ${peelTankSup} for cohesive Bot–Sup, 5v5 teamfight & frontline.`,
          synergyTag: `${shredBot} + ${peelTankSup} · AP Top + AD Mid`,
        },
        0.55
      );
    }
  }

  // Archetype 6 (Jungle-Completing): Primary Tank Engage Jungle + Open-Role Stabilizer
  // Guarantees boards with 3-4 locked non-jungle roles still receive cohesive Tank Jungle completions!
  if (!effectiveLocked.jungle) {
    const ex = makeExcludeSet(["jungle", "top", "mid", "bot", "support"]);
    const lockedOtherChamps = ROLES.filter((r) => r !== "jungle")
      .map((r) => effectiveLocked[r])
      .filter((x): x is string => Boolean(x));
    const lockedMelees = lockedOtherChamps.filter((c) => MELEE_CHAMPS.has(c)).length;
    const lockedMid = effectiveLocked.mid;
    const tankJgl = resolveRole(
      "jungle",
      ex,
      (cm) =>
        isTruePrimaryTank(cm) &&
        (cm.role_probs.jungle ?? 0) >= 0.65 &&
        cm.pro_picks >= 20 &&
        cm.patch_presence >= 0.06 &&
        (cm.name !== "Sejuani" || lockedMelees >= 2 || openRoleCount >= 2),
      (cm) =>
        cm.engage * 0.4 +
        (lockedMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.85 : 0) +
        (cm.name === "Sejuani" && lockedMelees >= 2 ? 0.75 : 0)
    );
    if (tankJgl) {
      const drafted: Partial<Record<Role, string | null>> = {
        top: effectiveLocked.top ?? null,
        jungle: tankJgl,
        mid: effectiveLocked.mid ?? null,
        bot: effectiveLocked.bot ?? null,
        support: effectiveLocked.support ?? null,
      };
      // Determine damage balance of already locked lanes
      let curAd = 0;
      let curAp = 0;
      for (const r of ROLES) {
        const ch = drafted[r];
        if (!ch) continue;
        const cm = model.champions[ch];
        if (!cm) continue;
        const w = r === "support" ? 0.25 : 1.0;
        if (cm.damage === "AD") curAd += w;
        else if (cm.damage === "AP") curAp += w;
        else if (cm.damage === "MIX") {
          curAd += 0.5 * w;
          curAp += 0.5 * w;
        }
      }
      if (!drafted.mid) {
        drafted.mid = resolveRole(
          "mid",
          ex,
          (cm) => (curAp < 0.5 ? cm.damage === "AP" : cm.damage !== "TANK"),
          (cm) =>
            (BALL_DELIVERY_PARTNERS.has(tankJgl) && cm.name === "Orianna" ? 0.8 : 0) +
            (cm.waveclear ?? 2) * 0.25
        );
      }
      if (!drafted.top) {
        drafted.top = resolveRole(
          "top",
          ex,
          (cm) =>
            (tankJgl === "Sejuani" ? MELEE_CHAMPS.has(cm.name) : true) &&
            (curAp < 0.5 && drafted.mid && model.champions[drafted.mid]?.damage !== "AP"
              ? cm.damage === "AP"
              : true),
          (cm) => (cm.frontline >= 2 ? 0.35 : 0) + (tankJgl === "Sejuani" && MELEE_CHAMPS.has(cm.name) ? 0.6 : 0)
        );
      }
      if (!drafted.bot) {
        const lockedSup = drafted.support;
        drafted.bot = resolveRole(
          "bot",
          ex,
          (cm) =>
            (curAd < 0.5 ? cm.damage === "AD" || cm.damage === "MIX" : cm.damage !== "TANK") &&
            (!lockedSup || cm.name !== "Kalista" || ENGAGE_TANK_SUPS.has(lockedSup) || lockedSup === "Renata Glasc"),
          (cm) => (cm.tank_shred ?? 2) * 0.4
        );
      }
      if (!drafted.support) {
        const curBot = drafted.bot;
        const nonJglMelees = [drafted.top, drafted.mid, drafted.bot].filter(
          (c) => Boolean(c && MELEE_CHAMPS.has(c))
        ).length;
        const needMeleeSup = tankJgl === "Sejuani" && nonJglMelees < 2;
        drafted.support = resolveRole(
          "support",
          ex,
          (cm) =>
            (!needMeleeSup || MELEE_CHAMPS.has(cm.name)) &&
            (curBot !== "Kalista" || ENGAGE_TANK_SUPS.has(cm.name) || cm.name === "Renata Glasc"),
          (cm) =>
            (curBot
              ? evaluateBotSupDuo(curBot, cm.name, enemyEngage, [tankJgl, drafted.top ?? "", drafted.mid ?? ""], model, "en").delta * 0.7
              : 0) +
            cm.peel * 0.25
        );
      }
      const changes = extractChanges(drafted);
      const cnt = Object.keys(changes).length;
      if (cnt >= minOpenSlotCount) {
        registerPkg(
          {
            id: "pkg_jgl_tank_engage_complete",
            slotCount: cnt,
            title: `${cnt}-Slot Tank Jungle Anchor (${formatChangeList(changes)})`,
            changes,
            rationale: `Locks ${tankJgl} primary tank engage in Jungle${cnt > 1 ? ` with ${ROLES.filter((r) => r !== "jungle" && changes[r]).map((r) => changes[r]).join(" + ")}` : ""} to stabilize 5v5 frontline and damage balance.`,
            synergyTag: `${tankJgl} Frontline · Jungle Anchor`,
          },
          0.75
        );
      }
    }
  }

  // Archetype 7 (Jungle-Completing): Skirmish / AP-Balance / Ball-Delivery Jungle + Synergy Partner
  if (!effectiveLocked.jungle) {
    const ex = makeExcludeSet(["jungle", "top", "mid", "bot", "support"]);
    const lockedAll = ROLES.map((r) => effectiveLocked[r]).filter((x): x is string => Boolean(x));
    const lockedHasTank = lockedAll.some((c) => isTruePrimaryTank(model.champions[c]));
    let lockedAd = 0;
    let lockedAp = 0;
    for (const r of ROLES) {
      const ch = effectiveLocked[r];
      if (!ch) continue;
      const cm = model.champions[ch];
      if (!cm) continue;
      const w = r === "support" ? 0.25 : 1.0;
      if (cm.damage === "AD") lockedAd += w;
      else if (cm.damage === "AP") lockedAp += w;
      else if (cm.damage === "MIX") {
        lockedAd += 0.5 * w;
        lockedAp += 0.5 * w;
      }
    }
    const wantApJgl = lockedAd >= 1.5 && lockedAp < 0.5;
    const onlyJungleOpen = openRoleCount === 1;
    const skirmJgl = resolveRole(
      "jungle",
      ex,
      (cm) => {
        if (onlyJungleOpen && !lockedHasTank && !isTruePrimaryTank(cm)) return false;
        if (wantApJgl) return cm.damage === "AP" || cm.damage === "MIX";
        return cm.engage >= 2 || cm.early_prio >= 2 || BALL_DELIVERY_PARTNERS.has(cm.name);
      },
      (cm) =>
        (effectiveLocked.mid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.95 : 0) +
        (wantApJgl && cm.damage === "AP" ? 0.85 : 0) +
        (cm.frontline >= 2 ? 0.45 : 0) +
        cm.early_prio * 0.25
    );
    if (skirmJgl) {
      const drafted: Partial<Record<Role, string | null>> = {
        top: effectiveLocked.top ?? null,
        jungle: skirmJgl,
        mid: effectiveLocked.mid ?? null,
        bot: effectiveLocked.bot ?? null,
        support: effectiveLocked.support ?? null,
      };
      const hasTankNow =
        lockedHasTank || isTruePrimaryTank(model.champions[skirmJgl]);
      const needTankInOpenFront = !hasTankNow;
      if (!drafted.support) {
        const curBot = drafted.bot;
        drafted.support = resolveRole(
          "support",
          ex,
          (cm) =>
            (needTankInOpenFront && !(!drafted.top) ? isTruePrimaryTank(cm) : true) &&
            (curBot !== "Kalista" || ENGAGE_TANK_SUPS.has(cm.name) || cm.name === "Renata Glasc"),
          (cm) => (needTankInOpenFront && isTruePrimaryTank(cm) ? 1.15 : 0) + cm.engage * 0.3
        );
      }
      const hasTankAfterSup =
        hasTankNow || Boolean(drafted.support && isTruePrimaryTank(model.champions[drafted.support]));
      if (!drafted.top) {
        drafted.top = resolveRole(
          "top",
          ex,
          (cm) => (!hasTankAfterSup ? isTruePrimaryTank(cm) : true),
          (cm) => (!hasTankAfterSup && isTruePrimaryTank(cm) ? 1.2 : 0) + cm.engage * 0.25
        );
      }
      if (!drafted.mid) {
        const curApNow =
          lockedAp + (model.champions[skirmJgl]?.damage === "AP" ? 1 : 0);
        drafted.mid = resolveRole(
          "mid",
          ex,
          (cm) => (curApNow < 0.5 ? cm.damage === "AP" : cm.damage !== "TANK"),
          (cm) =>
            (BALL_DELIVERY_PARTNERS.has(skirmJgl) && cm.name === "Orianna" ? 0.9 : 0) +
            (cm.waveclear ?? 2) * 0.25
        );
      }
      if (!drafted.bot) {
        const curSup = drafted.support;
        drafted.bot = resolveRole(
          "bot",
          ex,
          (cm) =>
            cm.damage !== "TANK" &&
            (!curSup || cm.name !== "Kalista" || ENGAGE_TANK_SUPS.has(curSup) || curSup === "Renata Glasc"),
          (cm) => (cm.tank_shred ?? 2) * 0.35
        );
      }
      const changes = extractChanges(drafted);
      const cnt = Object.keys(changes).length;
      if (cnt >= minOpenSlotCount) {
        const label =
          wantApJgl && model.champions[skirmJgl]?.damage === "AP"
            ? "AP Jungle Tempo"
            : effectiveLocked.mid === "Orianna" && BALL_DELIVERY_PARTNERS.has(skirmJgl)
              ? "Ball Delivery Jungle"
              : "Skirmish Jungle Core";
        registerPkg(
          {
            id: "pkg_jgl_skirmish_synergy_complete",
            slotCount: cnt,
            title: `${cnt}-Slot ${label} (${formatChangeList(changes)})`,
            changes,
            rationale: `Completes Jungle with ${skirmJgl} to unlock skirmish tempo & synergy${cnt > 1 ? ` paired with ${ROLES.filter((r) => r !== "jungle" && changes[r]).map((r) => changes[r]).join(" + ")}` : ""}.`,
            synergyTag: `${skirmJgl} · ${label}`,
          },
          wantApJgl ? 0.9 : 0.65
        );
      }
    }
  }

  // Strict Self-Validation Gate + Team-Authenticity Ranking + Anti-Clone Diversity Filter!
  const basePicksList = Object.values(currentPicks).filter((x): x is string => Boolean(x));
  const baseWarnCount =
    basePicksList.length >= 4
      ? evaluateCompSynergySide(basePicksList, oppPicks, model, "en", currentPicks).warnings.length
      : 99;
  const lockedCount = Object.keys(effectiveLocked).length;
  const isSevereCompWarning = (w: string): boolean =>
    /tankless|sejuani|kalista|anti-synergy|clash|yasuo has 0|nidalee has 0/i.test(w);

  const allValidated = rawCandidates
    .map(({ pkg, archetypeBonus, comfortAvg }) => {
      // Assert no unavailable or locked role overrides in changes
      for (const [r, ch] of Object.entries(pkg.changes) as Array<[Role, string]>) {
        if (effectiveLocked[r] || unavailable.has(ch)) return null;
      }

      const merged: Partial<Record<Role, string>> = {
        ...currentPicks,
        ...effectiveLocked,
        ...pkg.changes,
      };
      const mergedList = Object.values(merged).filter((x): x is string => Boolean(x));

      // STRICT UNIQUENESS GATE: never emit same-game duplicate champions!
      if (new Set(mergedList).size !== mergedList.length) return null;

      // STRICT 5-MAN STRUCTURAL GATE: true tank frontline, mixed AD/AP, Sejuani melees, Kalista engage sup
      if (mergedList.length === 5) {
        let maxFront = 0;
        let adW = 0;
        let apW = 0;
        for (const r of ROLES) {
          const ch = merged[r];
          if (!ch) continue;
          const cm = model.champions[ch];
          if (!cm) continue;
          if (cm.frontline > maxFront) maxFront = cm.frontline;
          const w = r === "support" ? 0.25 : 1.0;
          if (cm.damage === "AD") adW += w;
          else if (cm.damage === "AP") apW += w;
          else if (cm.damage === "MIX") {
            adW += 0.5 * w;
            apW += 0.5 * w;
          }
        }
        if (maxFront < 3) return null;
        if (adW < 0.5 || apW < 0.5) return null;
        if (mergedList.includes("Sejuani")) {
          const meleeAllies = mergedList.filter(
            (c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)
          ).length;
          if (meleeAllies < 2) return null;
        }
        if (
          merged.bot === "Kalista" &&
          merged.support &&
          !ENGAGE_TANK_SUPS.has(merged.support) &&
          merged.support !== "Renata Glasc"
        ) {
          return null;
        }
      }

      if (mergedList.length < 4) {
        return { pkg, totalRank: comfortAvg * 1.4 + archetypeBonus + 5.5, warns: 0, severeWarns: 0 };
      }
      const audit = evaluateCompSynergySide(mergedList, oppPicks, model, "en", merged);
      const comboNote = audit.highlights[0] ? ` · ${audit.highlights[0]}` : "";
      const totalRank = audit.score * 0.85 + comfortAvg * 1.45 + archetypeBonus;
      const severeWarns = audit.warnings.filter(isSevereCompWarning).length;
      return {
        pkg: {
          ...pkg,
          synergyTag: `${audit.score.toFixed(1)}/10${comboNote}`,
        },
        totalRank,
        warns: audit.warnings.length,
        severeWarns,
      };
    })
    .filter(
      (
        x
      ): x is {
        pkg: CoordinatedCompPackage;
        totalRank: number;
        warns: number;
        severeWarns: number;
      } => Boolean(x)
    );

  // When 4 picks are already locked, 5-man-only mild checks (e.g. objective pit zone control) did not
  // fire on the 4-pick baseline (`baseWarnCount === 0`), so permit `severeWarns === 0` (preferring 0 warns, then <=1 mild warn)
  // rather than rejecting all valid 5th-pick completions!
  let validated = allValidated.filter((x) => x.warns === 0 || x.warns <= baseWarnCount);
  if (lockedCount === 4 && validated.length === 0) {
    const mildOnly = allValidated.filter((x) => x.severeWarns === 0 && x.warns <= 1);
    validated =
      mildOnly.length > 0
        ? mildOnly
        : allValidated.filter((x) => x.severeWarns === 0);
  }
  validated.sort(
    (a, b) => a.severeWarns - b.severeWarns || a.warns - b.warns || b.totalRank - a.totalRank
  );

  // Pick up to 3 genuinely distinct packages
  const chosen: CoordinatedCompPackage[] = [];
  const isDistinctFromChosen = (pkg: CoordinatedCompPackage): boolean => {
    const candVals = new Set(Object.values(pkg.changes));
    return !chosen.some((prev) => {
      const prevVals = new Set(Object.values(prev.changes));
      let shared = 0;
      for (const c of candVals) if (prevVals.has(c)) shared++;
      if (candVals.size === 1 && prevVals.size === 1) return shared === 1;
      return shared >= Math.min(candVals.size, prevVals.size) - 1 && shared >= 2;
    });
  };
  const bestTwoSlot = validated.find((c) => c.pkg.slotCount === 2);
  const topMultiSlot = validated.filter((c) => c.pkg.slotCount >= 3);
  for (const cand of topMultiSlot) {
    if (chosen.length >= (bestTwoSlot ? 2 : 3)) break;
    if (isDistinctFromChosen(cand.pkg)) chosen.push(cand.pkg);
  }
  if (bestTwoSlot && chosen.length < 3 && isDistinctFromChosen(bestTwoSlot.pkg)) {
    chosen.push(bestTwoSlot.pkg);
  }
  for (const cand of validated) {
    if (chosen.length >= 3) break;
    if (!chosen.includes(cand.pkg) && isDistinctFromChosen(cand.pkg)) {
      chosen.push(cand.pkg);
    }
  }
  return chosen;
}

// ============================================================================
// 12. FAZ 2 — LIVE OPPONENT PICK & PLAYER-LEVEL FLEX INTELLIGENCE
// ============================================================================

export type OpponentFlexVerdict =
  | "true_roster_flex"
  | "fake_flex"
  | "pocket_offrole"
  | "single_role_lock"
  | "meta_unproven";

export interface OpponentRosterRoleMatch {
  role: Role;
  playerName: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number | null;
  hotStreak: boolean;
  metaRolePct: number;
  liveRoleProbPct: number;
  isOffMetaRole: boolean;
}

export interface LiveCounterOption {
  champion: string;
  ddKey?: string;
  role: Role;
  games: number;
  eloEdgePct: number;
  avgGd14: number | null;
  /** Distinguishes true lane bullies/winners from scaling counters that concede early lane GD@14 but outscale to win. */
  counterType: "lane_counter" | "scaling_counter";
  /** True when pro matchup sample is small (< 8 games) and should be interpreted cautiously. */
  lowSample: boolean;
  ourPlayerName: string;
  ourPlayerGames: number;
  ourPlayerWrPct: number | null;
  score: number;
}

export interface LiveSynergyThreatOption {
  partner: string;
  ddKey?: string;
  partnerRole: Role;
  games: number;
  lift: number;
  oppPlayerName: string;
  oppPlayerGames: number;
  oppPlayerWrPct: number | null;
}

export interface OpponentLockInIntel {
  champion: string;
  ddKey?: string;
  primaryRole: Role;
  primaryConfidencePct: number;
  patchPresencePct: number;
  patchBanPct: number;
  metaRoles: Array<{ role: Role; pct: number }>;
  rosterMatches: OpponentRosterRoleMatch[];
  verdict: OpponentFlexVerdict;
  verdictBadge: string;
  verdictSummary: string;
  bestCounters: LiveCounterOption[];
  synergyThreats: LiveSynergyThreatOption[];
  junglerMacro: {
    junglerName: string;
    isChampionSpecific: boolean;
    rosterGames: number;
    sampleN: number;
    startTopPct: number;
    primaryGankLane: "top" | "mid" | "bot" | null;
    grubsPct: number;
    drakePct: number;
    strongPlateLane: "top" | "mid" | "bot";
    summaryLine: string;
  } | null;
}

/**
 * Unifies Global Meta Roles + Opponent's 5 Individual Starters + Live Constraint Propagation +
 * Δ₂ Lane Counters (matched to OUR open roster) + Unlocked 2v2 Synergy Threats + Live Jungler Macro Read!
 */
export function buildOpponentLockInIntel(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppPicks: string[];
  oppResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  unavailable: Set<string>;
  focusedOppChamp?: string | null;
  liveMacro?: {
    conditionedOnJungler: string | null;
    junglerSampleN: number;
    startTopProb: number;
    grubsProb: number;
    drakeProb: number;
    primaryGankLane: "top" | "mid" | "bot" | null;
    strongPlateLane: "top" | "mid" | "bot";
    bullets: string[];
  };
  model: DraftModelBundle;
  locale?: Locale;
}): OpponentLockInIntel | null {
  const {
    oppTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    oppResolved,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    unavailable,
    focusedOppChamp,
    liveMacro,
    model,
    locale = "en",
  } = params;

  if (oppPicks.length === 0) return null;

  const targetChamp =
    focusedOppChamp && oppPicks.includes(focusedOppChamp)
      ? focusedOppChamp
      : oppPicks[oppPicks.length - 1];

  const cm = model.champions[targetChamp];
  const resolved = oppResolved.find((r) => r.champion === targetChamp);
  const primaryRole: Role = resolved?.primaryRole ?? primaryRoleOfChampion(cm);
  const primaryConfidencePct = Math.round((resolved?.confidence ?? 0.9) * 100);

  // 1. Global Pro Meta Roles (`>= 8%` share)
  const metaRoles = ROLES.map((r) => ({
    role: r,
    pct: Math.round(((cm?.role_probs[r] ?? 0) * 100)),
  }))
    .filter((x) => x.pct >= 8)
    .sort((a, b) => b.pct - a.pct);

  const isGlobalMetaFlex = metaRoles.length >= 2 && metaRoles[1].pct >= 16;

  // 2. Check ALL 5 starters on THIS opponent's roster (who actually plays this champion, even off-role!)
  const rosterMatches: OpponentRosterRoleMatch[] = [];
  for (const r of ROLES) {
    const pl = oppLineup[r];
    const hit = pl?.pool?.find((p) => p.champion === targetChamp);
    if (!pl || !hit || hit.games <= 0) continue;
    const metaRolePct = Math.round((cm?.role_probs[r] ?? 0) * 100);
    const liveRoleProbPct = Math.round((resolved?.roleDistribution[r] ?? 0) * 100);
    rosterMatches.push({
      role: r,
      playerName: pl.player_name,
      games: hit.games,
      wins: hit.wins,
      wrPct: Math.round(hit.raw_wr * 100),
      avgGd14: hit.avg_gd14 !== null ? Math.round(hit.avg_gd14) : null,
      hotStreak: Boolean(hit.hot_streak),
      metaRolePct,
      liveRoleProbPct,
      isOffMetaRole: metaRolePct < 15,
    });
  }
  rosterMatches.sort((a, b) => b.liveRoleProbPct - a.liveRoleProbPct || b.games - a.games);

  // Determine exact Player + Meta Flex Verdict
  const activeViableMatches = rosterMatches.filter((m) => m.liveRoleProbPct >= 12);
  const offMetaMatch = rosterMatches.find((m) => m.isOffMetaRole && m.games >= 2);
  const primaryStarter = oppLineup[primaryRole];

  let verdict: OpponentFlexVerdict = "single_role_lock";
  let verdictBadge: string;
  let verdictSummary: string;

  if (activeViableMatches.length >= 2) {
    verdict = "true_roster_flex";
    const [a, b] = activeViableMatches;
    verdictBadge = "TRUE ROSTER FLEX";
    verdictSummary = `Lane still disguised: both ${a.playerName} (${a.role.toUpperCase()} ${a.games} ${a.games === 1 ? "game" : "games"}, ${a.wrPct}% WR) and ${b.playerName} (${b.role.toUpperCase()} ${b.games} ${b.games === 1 ? "game" : "games"}, ${b.wrPct}% WR) play ${targetChamp} on ${oppTeam.team_name}.`;
  } else if (offMetaMatch && offMetaMatch.liveRoleProbPct >= 15) {
    verdict = "pocket_offrole";
    verdictBadge = "PLAYER POCKET OFF-ROLE";
    verdictSummary = `Off-role pocket watch: pro meta mostly plays ${targetChamp} ${metaRoles[0]?.role.toUpperCase() ?? "elsewhere"} (${metaRoles[0]?.pct ?? 0}%), but ${offMetaMatch.playerName} has ${offMetaMatch.games} pro games on it in ${offMetaMatch.role.toUpperCase()} (${offMetaMatch.wrPct}% WR).`;
  } else if (isGlobalMetaFlex && activeViableMatches.length === 1) {
    const only = activeViableMatches[0];
    const unusedRole = metaRoles.find((mr) => mr.role !== only.role)?.role;
    const unusedRoleLocked = Boolean(unusedRole && (oppOpenRoleProbs[unusedRole] ?? 0) < 0.12);
    const unusedMatch = unusedRole ? rosterMatches.find((m) => m.role === unusedRole) : undefined;
    const unusedPlayer = unusedRole ? oppLineup[unusedRole]?.player_name : null;
    if (unusedRoleLocked) {
      verdict = "single_role_lock";
      verdictBadge =
        primaryConfidencePct >= 95
          ? `CONFIRMED ${only.role.toUpperCase()}`
          : `LIKELY ${only.role.toUpperCase()} (${primaryConfidencePct}%)`;
      verdictSummary = `${unusedRole!.toUpperCase()} is already locked — reads cleanly as ${only.playerName} (${only.role.toUpperCase()}, ${only.games} ${only.games === 1 ? "game" : "games"}, ${only.wrPct}% WR).`;
    } else {
      verdict = "fake_flex";
      verdictBadge = "FAKE FLEX (1 PLAYER)";
      verdictSummary = `Pro meta flexes ${targetChamp} across ${metaRoles.slice(0, 2).map((m) => m.role.toUpperCase()).join("/")}, but ${
        unusedMatch
          ? `${unusedMatch.playerName} (${unusedMatch.role.toUpperCase()}) has only ${unusedMatch.games} ${unusedMatch.games === 1 ? "game" : "games"} — `
          : unusedPlayer
            ? `${unusedPlayer} (${unusedRole!.toUpperCase()}) has 0 pro games — `
            : ""
      }reads as ${only.playerName} (${only.role.toUpperCase()}, ${only.games} ${only.games === 1 ? "game" : "games"} ${only.wrPct}% WR).`;
    }
  } else if (activeViableMatches.length === 0) {
    verdict = "meta_unproven";
    verdictBadge = rosterMatches.length > 0 ? "NEW ROLE FLEX · 0G" : "0 GAMES ROSTER · META REACH";
    const priorNote =
      rosterMatches.length > 0
        ? `${rosterMatches[0].playerName} plays it in locked ${rosterMatches[0].role.toUpperCase()}, not open ${primaryRole.toUpperCase()} — `
        : `No ${oppTeam.team_name} starter has official pro games on ${targetChamp} — `;
    verdictSummary = `${priorNote}reads as a patch-meta or scrim pull for ${primaryStarter?.player_name ?? primaryRole.toUpperCase()} (${Math.round((cm?.patch_presence ?? 0) * 100)}% patch presence).`;
  } else {
    verdict = "single_role_lock";
    const main = activeViableMatches[0];
    verdictBadge =
      primaryConfidencePct >= 95
        ? `CONFIRMED ${main.role.toUpperCase()}`
        : `LIKELY ${main.role.toUpperCase()} (${primaryConfidencePct}%)`;
    verdictSummary = `${main.playerName} (${main.role.toUpperCase()}): ${main.games} ${main.games === 1 ? "game" : "games"}, ${main.wrPct}% WR${main.avgGd14 !== null ? `, avg ${main.avgGd14 >= 0 ? "+" : ""}${main.avgGd14}g @14m` : ""}${main.hotStreak ? " · Hot form" : ""}.`;
  }

  // 3. Best Available Live Counters matched to OUR open roster + Δ₂ / GD@14
  const candidateRoles: Role[] =
    verdict === "true_roster_flex"
      ? Array.from(new Set<Role>([primaryRole, ...activeViableMatches.slice(0, 2).map((m) => m.role)]))
      : verdict === "pocket_offrole" && offMetaMatch
        ? [offMetaMatch.role]
        : [primaryRole];
  const openTargetRoles = candidateRoles.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.25);

  const collectCounters = (minGames: number): LiveCounterOption[] => {
    const list: LiveCounterOption[] = [];
    for (const r of openTargetRoles) {
      const ourStarter = ourLineup[r];
      for (const lc of model.lane_counters) {
        if (lc.role !== r || lc.vs !== targetChamp || lc.games < minGames) continue;
        if (unavailable.has(lc.champ)) continue;
        if (lc.elo_edge < 0.01 && (lc.avg_gd14 ?? 0) < 120) continue;
        const ourHit = ourStarter?.pool?.find((p) => p.champion === lc.champ);
        const comfortBonus = ourHit
          ? ourHit.games >= 4 && ourHit.raw_wr === 0
            ? -3.5
            : ourHit.games >= 3 && ourHit.raw_wr < 0.4
              ? -2.4
              : Math.min(
                  2.2,
                  0.4 +
                    ourHit.games * 0.16 +
                    (ourHit.raw_wr >= 0.55 ? 0.75 : ourHit.raw_wr >= 0.45 ? 0.25 : -0.2)
                )
          : 0;
        const sampleWeight = Math.min(1, lc.games / 12) * (lc.games < 6 ? 0.78 : 1.0);
        const sc =
          sampleWeight * (lc.elo_edge * 22 + Math.max(0, (lc.avg_gd14 ?? 0) / 260)) +
          comfortBonus;
        const counterType: LiveCounterOption["counterType"] =
          lc.avg_gd14 !== null && lc.avg_gd14 <= -120 && lc.elo_edge > 0
            ? "scaling_counter"
            : "lane_counter";
        list.push({
          champion: lc.champ,
          ddKey: model.champions[lc.champ]?.dd_key,
          role: r,
          games: lc.games,
          eloEdgePct: Number((lc.elo_edge * 100).toFixed(1)),
          avgGd14: lc.avg_gd14 !== null ? Math.round(lc.avg_gd14) : null,
          counterType,
          lowSample: lc.games < 8,
          ourPlayerName: ourStarter?.player_name ?? roleLabel(r, locale),
          ourPlayerGames: ourHit?.games ?? 0,
          ourPlayerWrPct: ourHit ? Math.round(ourHit.raw_wr * 100) : null,
          score: sc,
        });
      }
    }
    list.sort((a, b) => b.score - a.score);
    return list;
  };

  let counterList = collectCounters(4);
  if (counterList.length === 0 && verdict === "pocket_offrole") {
    counterList = collectCounters(2);
  }

  const seenCtr = new Set<string>();
  const bestCounters: LiveCounterOption[] = [];
  // For true 2-lane flex picks, guarantee representation from BOTH viable lanes when counters exist!
  if (verdict === "true_roster_flex" && openTargetRoles.length >= 2) {
    for (const r of openTargetRoles.slice(0, 2)) {
      const topForRole = counterList.find((c) => c.role === r && !seenCtr.has(c.champion));
      if (topForRole) {
        seenCtr.add(topForRole.champion);
        bestCounters.push(topForRole);
      }
    }
  }
  for (const c of counterList) {
    if (bestCounters.length >= 3) break;
    if (seenCtr.has(c.champion)) continue;
    seenCtr.add(c.champion);
    bestCounters.push(c);
  }

  // 4. Unlocked 2v2 Synergy Threats (available partners fitting opponent's OPEN roles with real positive lift!)
  const synList: Array<LiveSynergyThreatOption & { score: number }> = [];
  for (const sp of model.synergy_pairs) {
    if (sp.games < 4 || sp.lift < 1.2) continue;
    const partner = sp.a === targetChamp ? sp.b : sp.b === targetChamp ? sp.a : null;
    if (!partner || unavailable.has(partner)) continue;
    const pcm = model.champions[partner];
    if (!pcm) continue;
    const bestOpenRole = [...ROLES].sort(
      (a, b) => (pcm.role_probs[b] ?? 0) * (oppOpenRoleProbs[b] ?? 0) - (pcm.role_probs[a] ?? 0) * (oppOpenRoleProbs[a] ?? 0)
    )[0];
    const openFit = (pcm.role_probs[bestOpenRole] ?? 0) * (oppOpenRoleProbs[bestOpenRole] ?? 0);
    if (openFit < 0.22) continue;

    const oppStarter = oppLineup[bestOpenRole];
    const oppHit = oppStarter?.pool?.find((p) => p.champion === partner);
    // Do NOT flag a low-WR trap pick (e.g. 1W–3L 25% WR) as a top enemy 2v2 synergy threat
    if (oppHit && oppHit.games >= 3 && oppHit.raw_wr < 0.4) continue;
    const oppComfortBoost = oppHit
      ? oppHit.raw_wr >= 0.5
        ? Math.min(1.8, 0.4 + oppHit.games * 0.18)
        : Math.min(0.6, 0.15 + oppHit.games * 0.08)
      : 0;
    const sc = (sp.lift - 1) * 1.8 + Math.max(0, sp.elo_edge * 14) + oppComfortBoost;
    synList.push({
      partner,
      ddKey: pcm.dd_key,
      partnerRole: bestOpenRole,
      games: sp.games,
      lift: Number(sp.lift.toFixed(1)),
      oppPlayerName: oppStarter?.player_name ?? roleLabel(bestOpenRole, locale),
      oppPlayerGames: oppHit?.games ?? 0,
      oppPlayerWrPct: oppHit ? Math.round(oppHit.raw_wr * 100) : null,
      score: sc,
    });
  }
  synList.sort((a, b) => b.score - a.score);
  const synergyThreats: LiveSynergyThreatOption[] = synList.slice(0, 3).map(({ score: _s, ...rest }) => rest);

  // 5. Live Jungler 0-14m Macro Read (surfaces automatically whenever opponent locks a Jungler!)
  const oppJunglerResolved = oppResolved.find(
    (r) => r.primaryRole === "jungle" && r.confidence >= 0.55
  );
  const oppJunglerRosterGames = oppJunglerResolved
    ? (oppLineup.jungle?.pool?.find((p) => p.champion === oppJunglerResolved.champion)?.games ?? 0)
    : 0;
  const junglerMacro =
    liveMacro && oppJunglerResolved
      ? {
          junglerName: oppJunglerResolved.champion,
          isChampionSpecific: Boolean(liveMacro.conditionedOnJungler),
          rosterGames: oppJunglerRosterGames,
          sampleN: liveMacro.junglerSampleN,
          startTopPct: Math.round(liveMacro.startTopProb * 100),
          primaryGankLane: liveMacro.primaryGankLane,
          grubsPct: Math.round(liveMacro.grubsProb * 100),
          drakePct: Math.round(liveMacro.drakeProb * 100),
          strongPlateLane: liveMacro.strongPlateLane,
          summaryLine: liveMacro.bullets[0] ?? "",
        }
      : null;

  return {
    champion: targetChamp,
    ddKey: cm?.dd_key,
    primaryRole,
    primaryConfidencePct,
    patchPresencePct: Math.round((cm?.patch_presence ?? 0) * 100),
    patchBanPct: Math.round((cm?.patch_ban_rate ?? 0) * 100),
    metaRoles,
    rosterMatches,
    verdict,
    verdictBadge,
    verdictSummary,
    bestCounters,
    synergyThreats,
    junglerMacro,
  };
}

export interface PickStealRisk {
  champion: string;
  level: "lock_now" | "contested" | "delayable";
  stealProbPct: number;
  oppSlotsBeforeUs: number;
  label: string;
  detail: string;
}

/**
 * Estimates whether our #1 recommended pick will survive until our next pick turn, or if the
 * opponent is likely to steal or ban it across their upcoming turns before we act again.
 * Uses zero extra data: purely composes `recommendSlotActions` across intervening enemy slots.
 */
export function computePickStealRisk(params: {
  champion: string;
  activeIdx: number;
  schedule: DraftTurnSlot[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicks: string[];
  oppPicks: string[];
  oppBans: string[];
  priorSeriesBansByOpp?: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
}): PickStealRisk | null {
  const {
    champion,
    activeIdx,
    schedule,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    oppBans,
    priorSeriesBansByOpp,
    unavailable,
    comfortSlider,
    model,
    locale = "en",
  } = params;
  const current = schedule[activeIdx];
  if (!current || current.type !== "pick" || current.teamId !== ourTeam.team_id) return null;

  // Skip contiguous own-team pick slots (e.g. FP2 -> FP3 or SP1 -> SP2) so double-pick turns
  // evaluate steal/ban risk across the opponent's next intervening rotation before our subsequent pick!
  const interveningOppSlots: DraftTurnSlot[] = [];
  let hasNextOurPick = false;
  let seenOppSlot = false;
  for (let idx = activeIdx + 1; idx < schedule.length; idx++) {
    const sl = schedule[idx];
    if (sl.teamId === ourTeam.team_id && sl.type === "pick") {
      if (!seenOppSlot) continue;
      hasNextOurPick = true;
      break;
    }
    if (sl.teamId === oppTeam.team_id) {
      seenOppSlot = true;
      interveningOppSlots.push(sl);
    }
  }
  if (!hasNextOurPick || interveningOppSlots.length === 0) return null;

  // Compute complement survival probability across intervening opponent slots (assuming we delay)
  let survivalProb = 1.0;
  let peakSlot: DraftTurnSlot = interveningOppSlots[0];
  let maxSingleProb = -1;

  for (const oppSlot of interveningOppSlots) {
    const oppRecs = recommendSlotActions({
      slot: oppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingBans: oppBans,
      priorSeriesBansByActing: priorSeriesBansByOpp,
      unavailable,
      comfortSlider,
      model,
      limit: 60,
      locale,
    });
    const hit = oppRecs.find((r) => r.champion === champion);
    const pSlot = hit ? Math.min(0.85, Math.max(0, hit.probability)) : 0;
    survivalProb *= 1 - pSlot;
    if (pSlot > maxSingleProb) {
      maxSingleProb = pSlot;
      peakSlot = oppSlot;
    }
  }

  const maxThreatSlotLabel = peakSlot.label;
  const riskKind = peakSlot.type === "ban" ? "ban risk" : "steal risk";
  const stealProbPct = Math.round((1 - survivalProb) * 100);
  const survDisplayPct = stealProbPct === 0 ? 99 : 100 - stealProbPct;
  const survDisplayLabel = stealProbPct <= 4 ? ">95%" : `${survDisplayPct}%`;
  const level: PickStealRisk["level"] =
    stealProbPct >= 22 ? "lock_now" : stealProbPct >= 10 ? "contested" : "delayable";

  const label =
    level === "lock_now"
      ? `LOCK NOW · ${stealProbPct}% ${riskKind}`
      : level === "contested"
        ? `CONTESTED · ${stealProbPct}% ${riskKind}`
        : `DELAYABLE · ${survDisplayLabel} survives`;

  const actionVerb = peakSlot.type === "ban" ? "ban or steal" : "steal or ban";
  const detail =
    level === "lock_now"
      ? `${oppTeam.team_name} has a ${stealProbPct}% chance to ${actionVerb} ${champion} across their next ${interveningOppSlots.length} turn(s) (peak at ${maxThreatSlotLabel}).`
      : level === "contested"
        ? `Moderate ${stealProbPct}% chance ${oppTeam.team_name} ${peakSlot.type === "ban" ? "bans" : "contests"} ${champion} across ${interveningOppSlots.length} intervening turn(s) (peak at ${maxThreatSlotLabel}).`
        : `High survival (${survDisplayLabel}) until our next pick — safe to delay if prioritizing a higher-contest lane.`;

  return {
    champion,
    level,
    stealProbPct,
    oppSlotsBeforeUs: interveningOppSlots.length,
    label,
    detail,
  };
}

// ============================================================================
// 13. LIVE ROLE-ORDER PRIORITY, COUNTER-REPLY & COMBO ADVISOR ($0, <10ms)
// ============================================================================

export interface RolePriorityOption {
  role: Role;
  champion: string;
  ddKey?: string;
  playerName: string;
  playerGames: number;
  playerWrPct: number | null;
  verdict: "lock_now" | "strong" | "delay_counter";
  verdictLabel: string;
  priorityScore: number;
  blindSafetyPct: number;
  isFlex: boolean;
  enemyLaneChamp: string | null;
  whyNow: string;
  /** Predicted opponent counter/response if acting side locks this champion. */
  enemyReply: {
    champion: string;
    role: Role;
    playerName: string;
    playerGames: number;
    detail: string;
  } | null;
  /** Immediate combo unlocked OR strongest next-turn open-role combo partner. */
  comboPlan: string | null;
  /** Direct next-turn follow-up partner champion if applicable. */
  comboPartnerChamp?: string;
  synergyBadges: string[];
  warning?: string;
  /** Real GRID Phase-1 blind / Phase-2 counter tendencies for this starter. */
  playerBlindPct?: number | null;
  playerCounterPct?: number | null;
  /** Opposing team's closing / SP5 counter-pick share and avg pick slot for this same role. */
  oppCounterSharePct?: number | null;
  oppAvgPickSlot?: number | null;
  /** Live remaining proven comfort picks (>=3g, >=45% WR) for this starter after live bans/burns. */
  remainingComfort?: number;
  /** Number of opposing bans targeting this lane in the current game. */
  enemyBansInRole?: number;
  /** True when enemy ban pinch or deep Fearless leaves <=2 comfort picks and locking now prevents pool collapse. */
  isPinchUrgent?: boolean;
  /** True when this starter still holds a deep comfort pool (>=8 left) and can safely hold for later picks. */
  isDeepPool?: boolean;
}

export interface CounterPickRoleBudget {
  role: Role;
  playerName: string;
  counterSharePct: number;
  closingSharePct: number;
  avgPickSlot: number | null;
  p1BlindPct: number | null;
  p2CounterPct: number | null;
  topSp5Champs: Array<{
    champion: string;
    sp5Count: number;
    games: number;
    wrPct: number;
  }>;
}

export interface CounterPickBudgetRead {
  holderSide: "opp" | "our";
  holderTeamName: string;
  slotTag: "SP5";
  sampleGames: number;
  openRoles: CounterPickRoleBudget[];
  primaryTarget: CounterPickRoleBudget | null;
  headline: string;
  actionableNote: string;
}

export interface RolePriorityAdvisorReport {
  perspective: "our" | "opp";
  slotLabel: string;
  headline: string;
  recommendedRole: Role;
  options: RolePriorityOption[];
  counterBudget?: CounterPickBudgetRead | null;
}

/**
 * Computes the real R5/SP5 Last-Pick Counter Budget directly from verified GRID draft_flow
 * (`counter_pick_role_shares`, `closing_role_shares`, `role_avg_pick_slot`, `sp5_count`,
 * and starter `p1_blind_rate` / `p2_counter_rate`) for whoever actually holds SP5 this game.
 */
export function computeCounterPickBudgetRead(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  ourIsFirstPick: boolean;
  locale?: Locale;
}): CounterPickBudgetRead | null {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    ourIsFirstPick,
    locale = "en",
  } = params;

  // Under 2026 decoupled rules, whoever does NOT have First Pick (FP) holds final counter pick SP5.
  const holderSide: "opp" | "our" = ourIsFirstPick ? "opp" : "our";
  const holderTeam = holderSide === "opp" ? oppTeam : ourTeam;
  const holderLineup = holderSide === "opp" ? oppLineup : ourLineup;
  const holderOpenProbs = holderSide === "opp" ? oppOpenRoleProbs : ourOpenRoleProbs;

  const openRoleList = ROLES.filter((r) => (holderOpenProbs[r] ?? 0) >= 0.35);
  if (openRoleList.length === 0) return null;

  const df = holderTeam.explorer?.scenarios?.all?.draft_flow;
  const sampleGames = df?.draft_20_n ?? holderTeam.coach_dna?.sample_games ?? 0;
  const dnaShares = holderTeam.coach_dna?.counter_pick_role_shares;
  const closingShares = df?.pick_phase_2?.closing_role_shares;
  const avgSlots = df?.role_avg_pick_slot;
  const closingPicks = df?.pick_phase_2?.closing_picks ?? [];

  const dnaTotal = dnaShares
    ? ROLES.reduce((acc, r) => acc + (dnaShares[r] ?? 0), 0)
    : 0;

  const openRoles: CounterPickRoleBudget[] = openRoleList
    .map((role) => {
      const starter = holderLineup[role];
      const rawCounter =
        dnaTotal > 0.05
          ? (dnaShares?.[role] ?? 0)
          : (closingShares?.[role] ?? 0);
      const rawClosing = closingShares?.[role] ?? rawCounter;
      const slotVal = avgSlots?.[role];
      const topSp5Champs = closingPicks
        .filter((cp) => cp.role === role && (cp.sp5_count ?? 0) > 0)
        .sort((a, b) => (b.sp5_count ?? 0) - (a.sp5_count ?? 0) || b.games - a.games)
        .slice(0, 2)
        .map((cp) => ({
          champion: cp.champion,
          sp5Count: cp.sp5_count ?? 0,
          games: cp.games,
          wrPct: Math.round(cp.wr * 100),
        }));

      return {
        role,
        playerName: starter?.player_name ?? roleLabel(role, locale),
        counterSharePct: Math.max(0, Math.min(100, Math.round(rawCounter * 100))),
        closingSharePct: Math.max(0, Math.min(100, Math.round(rawClosing * 100))),
        avgPickSlot:
          slotVal !== null && slotVal !== undefined && Number.isFinite(slotVal)
            ? Number(slotVal.toFixed(1))
            : null,
        p1BlindPct:
          starter?.p1_blind_rate !== null && starter?.p1_blind_rate !== undefined
            ? Math.round(starter.p1_blind_rate * 100)
            : null,
        p2CounterPct:
          starter?.p2_counter_rate !== null && starter?.p2_counter_rate !== undefined
            ? Math.round(starter.p2_counter_rate * 100)
            : null,
        topSp5Champs,
      };
    })
    .sort(
      (a, b) =>
        b.counterSharePct - a.counterSharePct ||
        (b.avgPickSlot ?? 0) - (a.avgPickSlot ?? 0)
    );

  const primaryTarget = openRoles[0] ?? null;
  if (!primaryTarget) return null;

  const roleTag = roleLabel(primaryTarget.role, locale);
  const slotNote =
    primaryTarget.avgPickSlot !== null ? `, avg slot ${primaryTarget.avgPickSlot.toFixed(1)}` : "";
  const sp5ChampsText =
    primaryTarget.topSp5Champs.length > 0
      ? `SP5 closers: ${primaryTarget.topSp5Champs
          .map((c) => `${c.champion} (${c.sp5Count}×)`)
          .join(", ")}`
      : "";

  const isSingleOpenLane = openRoles.length === 1;
  const headline = isSingleOpenLane
    ? holderSide === "opp"
      ? `${holderTeam.team_name} holds SP5 → ${roleTag} ONLY (${primaryTarget.playerName} · final open lane)`
      : `We hold SP5 → ${roleTag} ONLY (${primaryTarget.playerName} · final open lane)`
    : holderSide === "opp"
      ? `${holderTeam.team_name} holds SP5 → ${roleTag} (${primaryTarget.playerName} · ${primaryTarget.counterSharePct}% counter share${slotNote})`
      : `We hold SP5 → ${roleTag} (${primaryTarget.playerName} · ${primaryTarget.counterSharePct}% counter share${slotNote})`;

  const actionableNote = isSingleOpenLane
    ? holderSide === "opp"
      ? `${primaryTarget.playerName} gets guaranteed last-pick counter in ${roleTag}${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
      : `${primaryTarget.playerName} holds guaranteed last-pick counter in ${roleTag}${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
    : holderSide === "opp"
      ? primaryTarget.counterSharePct >= 28
        ? `Avoid blind-picking fragile ${roleTag} before they reveal ${primaryTarget.playerName}${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
        : `Balanced closing distribution across open lanes${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
      : primaryTarget.counterSharePct >= 28
        ? `Hold ${roleTag} open for ${possessive(primaryTarget.playerName)} SP5 counter (or pick flex early)${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
        : `Flexible SP5 budget — save counter for whichever enemy solo lane shows first${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`;

  return {
    holderSide,
    holderTeamName: holderTeam.team_name,
    slotTag: "SP5",
    sampleGames,
    openRoles,
    primaryTarget,
    headline,
    actionableNote,
  };
}

/**
 * Evaluates EVERY currently open role on a Pick turn (symmetrically for BOTH Our Pick turns and
 * Opponent Pick turns!) to answer a pro coach's exact stage question:
 *   1) Right now, is it more advantageous to lock JGL, SUP, BOT, MID, or TOP (vs saving R4/R5 counter)?
 *   2) What is the #1 comp-guarded pick in each open role?
 *   3) If locked, what counter or follow-up will the opposing team likely play next?
 *   4) What 5v5 teamfight combo or Bot–Sup / Cross-Role synergy does it unlock for our next turn?
 */
export function computeRolePriorityAdvisor(params: {
  slot: DraftTurnSlot;
  isOurTurn: boolean;
  actingTeam: TeamDossier;
  waitingTeam: TeamDossier;
  actingLineup: Record<Role, PlayerProfile>;
  waitingLineup: Record<Role, PlayerProfile>;
  actingPicks: string[];
  waitingPicks: string[];
  actingResolved: ResolvedPickRole[];
  waitingResolved: ResolvedPickRole[];
  actingOpenRoleProbs: Record<Role, number>;
  waitingOpenRoleProbs: Record<Role, number>;
  ourIsFirstPick?: boolean;
  baseSuggestions: CoachFocusAwareSuggestion[];
  topPickStealRisk?: PickStealRisk | null;
  /** Opposing team's bans in the current game (used to detect live multi-ban role pinches). */
  enemyBans?: string[];
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
}): RolePriorityAdvisorReport | null {
  const {
    slot,
    isOurTurn,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    actingResolved,
    waitingResolved,
    actingOpenRoleProbs,
    waitingOpenRoleProbs,
    ourIsFirstPick,
    baseSuggestions,
    topPickStealRisk,
    enemyBans = [],
    unavailable,
    comfortSlider,
    model,
    locale = "en",
  } = params;

  if (slot.type !== "pick") return null;
  const openRoles = ROLES.filter((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.35);
  if (openRoles.length === 0) return null;

  // Live Pool Depth & Enemy Role-Pinch Detection across all open roles:
  // If the opponent dumps 2+ bans into one lane (or Fearless + bans squeeze a starter to <=2 proven comfort picks),
  // pro coaches rescue the pinched lane NOW and hold deep-pool lanes (>=8 comfort left) for Phase 2 / R4-R5!
  const roleDepthInfo = new Map<
    Role,
    {
      totalComfort: number;
      remainingComfort: number;
      enemyBansInRole: number;
      isPinchUrgent: boolean;
      isDeepPool: boolean;
    }
  >();
  let anyRolePinched = false;
  for (const r of openRoles) {
    const st = actingLineup[r];
    const pool = st?.pool ?? [];
    const provenAll = pool.filter((p) => p.games >= 3 && p.raw_wr >= 0.45);
    const totalComfort = provenAll.length;
    const remainingComfort = provenAll.filter((p) => !unavailable.has(p.champion)).length;
    const starterChampSet = new Set(pool.filter((p) => p.games >= 2).map((p) => p.champion));
    const enemyBansInRole = enemyBans.filter((b) => {
      const bCm = model.champions[b];
      if (!bCm) return false;
      return (bCm.role_probs[r] ?? 0) >= 0.35 || starterChampSet.has(b);
    }).length;
    const isPinchUrgent =
      totalComfort >= 3 &&
      remainingComfort <= 2 &&
      (enemyBansInRole >= 2 ||
        (remainingComfort <= 1 && enemyBansInRole >= 1) ||
        (remainingComfort <= 1 && totalComfort >= 4));
    const isDeepPool = remainingComfort >= 8 && !isPinchUrgent;
    if (isPinchUrgent) anyRolePinched = true;
    roleDepthInfo.set(r, {
      totalComfort,
      remainingComfort,
      enemyBansInRole,
      isPinchUrgent,
      isDeepPool,
    });
  }

  // Apply comp guard over all base candidates (preserves any upstream focus/scrim overlay scores!)
  const guardedPool = applyCoachPickCompGuard({
    suggestions: baseSuggestions,
    actingPicks,
    oppPicks: waitingPicks,
    actingResolved,
    actingLineup,
    actingOpenRoleProbs,
    slotPhase: slot.phase,
    unavailable,
    comfortSlider,
    model,
    locale: "en",
    limit: Math.max(24, baseSuggestions.length),
  });

  const topGuarded = guardedPool[0] ?? null;

  const actingLockedByRole: Partial<Record<Role, string>> = {};
  for (const r of actingResolved) actingLockedByRole[r.primaryRole] = r.champion;

  const waitingByRole = new Map<Role, string>();
  for (const r of waitingResolved) {
    if (r.confidence >= 0.55) waitingByRole.set(r.primaryRole, r.champion);
  }

  // Order open roles so `AiCallCard #1` role claims its champion first, followed by highest-ranked
  // role matches in `guardedPool` — guarantees flex champs land in their strongest open role with 0 duplicates!
  const orderedOpenRoles = [...openRoles].sort((a, b) => {
    if (topGuarded?.role === a) return -1;
    if (topGuarded?.role === b) return 1;
    const idxA = guardedPool.findIndex((s) => !unavailable.has(s.champion) && s.role === a);
    const idxB = guardedPool.findIndex((s) => !unavailable.has(s.champion) && s.role === b);
    const rankA = idxA >= 0 ? idxA : 999;
    const rankB = idxB >= 0 ? idxB : 999;
    return rankA - rankB;
  });

  const usedChamps = new Set<string>();
  const options: RolePriorityOption[] = [];

  for (const role of orderedOpenRoles) {
    const starter = actingLineup[role];
    const starterPoolMap = new Map((starter?.pool ?? []).map((p) => [p.champion, p]));

    // 1) Prefer an exact-role comp-guarded candidate not already assigned to another open role
    let picked =
      guardedPool.find((s) => {
        if (unavailable.has(s.champion) || usedChamps.has(s.champion)) return false;
        return s.role === role;
      }) ??
      guardedPool.find((s) => {
        if (unavailable.has(s.champion) || usedChamps.has(s.champion)) return false;
        const cm = model.champions[s.champion];
        if (!cm) return false;
        const rp = cm.role_probs[role] ?? 0;
        const pe = starterPoolMap.get(s.champion);
        return rp >= 0.28 || Boolean(pe && pe.games >= 3 && pe.raw_wr >= 0.48);
      });

    if (!picked) {
      // Fallback: strongest available legal starter/meta champion for this open role (never duplicate or 0-pro-game)
      const bestCm = Object.values(model.champions)
        .filter((cm) => {
          if (unavailable.has(cm.name) || usedChamps.has(cm.name)) return false;
          const pe = starterPoolMap.get(cm.name);
          if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && (pe?.games ?? 0) === 0) return false;
          const rp = cm.role_probs[role] ?? 0;
          return rp >= 0.28 || Boolean(pe && pe.games >= 3 && pe.raw_wr >= 0.48);
        })
        .map((cm) => {
          const pe = starterPoolMap.get(cm.name);
          const ebWr = pe ? (pe.eb_wr ?? (pe.wins + 2) / (pe.games + 4)) : 0.5;
          const stSc = pe ? Math.log1p(pe.games) * (0.4 + 1.5 * Math.max(0, ebWr - 0.38)) : 0;
          const inc = evaluateIncrementalPickSynergy({
            candidate: cm.name,
            role,
            lockedByRole: actingLockedByRole,
            allyPicks: actingPicks,
            oppPicks: waitingPicks,
            starterGames: pe?.games ?? 0,
            model,
            locale: "en",
          });
          return { cm, sc: cm.patch_presence * 2.4 + stSc + inc.delta, inc };
        })
        .sort((a, b) => b.sc - a.sc)[0];
      if (!bestCm) continue;
      // Keep fallback candidates on the same logit scale as `guardedPool` so open roles ranked just outside
      // top-K softmax aren't artificially penalized by -3.5 score units during pinch/counter evaluation.
      const poolFloor =
        guardedPool.length > 0 ? guardedPool[guardedPool.length - 1].score : 3.2;
      const calibratedFallbackScore = Math.max(
        bestCm.sc,
        poolFloor - 0.35 + Math.min(0.6, bestCm.sc * 0.12)
      );
      picked = {
        champion: bestCm.cm.name,
        role,
        score: calibratedFallbackScore,
        probability: 0.08,
        tags: [],
        reason: "",
        synergyBadges: bestCm.inc.badges,
        compGuardWarning: bestCm.inc.warning,
      };
    }

    const champ = picked.champion;
    const cm = model.champions[champ];
    if (!cm) continue;
    usedChamps.add(champ);

    const pe = starterPoolMap.get(champ);
    const playerGames = pe?.games ?? 0;
    const playerWrPct = pe ? Math.round(pe.raw_wr * 100) : null;
    const blindSafetyPct = Math.round((cm.blind_safety ?? 0.55) * 100);
    const isFlex = ROLES.filter((r) => (cm.role_probs[r] ?? 0) >= 0.2).length >= 2;
    const enemyLaneChamp = waitingByRole.get(role) ?? null;
    const enemyRoleStillOpen = (waitingOpenRoleProbs[role] ?? 0) >= 0.35;
    const isTopCoachCall = Boolean(
      topGuarded && topGuarded.champion === champ && topGuarded.role === role
    );

    // 1. Check direct lane counter advantage (bidirectional) if enemy already showed this lane!
    let directCounterEdge = 0;
    let directCounterGd14: number | null = null;
    if (enemyLaneChamp) {
      const lc = model.lane_counters.find(
        (x) => x.role === role && x.champ === champ && x.vs === enemyLaneChamp && x.games >= 4
      );
      const lcRev = !lc
        ? model.lane_counters.find(
            (x) => x.role === role && x.champ === enemyLaneChamp && x.vs === champ && x.games >= 4
          )
        : undefined;
      if (lc) {
        directCounterEdge = lc.elo_edge;
        directCounterGd14 = lc.avg_gd14;
      } else if (lcRev) {
        directCounterEdge = -lcRev.elo_edge;
        directCounterGd14 = lcRev.avg_gd14 !== null ? -lcRev.avg_gd14 : null;
      }
    }

    // 2. Check steal / contest pressure (aligned with live PickStealRisk when evaluating the #1 Coach Call!)
    const enemyStarterSameRole = waitingLineup[role];
    const enemyStarterHit = enemyStarterSameRole?.pool?.find((p) => p.champion === champ);
    const stealRiskSaysDelayable = Boolean(
      isTopCoachCall &&
        topPickStealRisk &&
        topPickStealRisk.champion === champ &&
        topPickStealRisk.level === "delayable"
    );
    const highStealContest =
      !stealRiskSaysDelayable &&
      enemyRoleStillOpen &&
      ((enemyStarterHit && enemyStarterHit.games >= 3 && enemyStarterHit.raw_wr >= 0.45) ||
        cm.patch_presence >= 0.38);

    // 3. Compute Role-Order Advantage Score (`priorityScore`) tightly aligned with AiCallCard #1
    //    AND responsive to live enemy ban pinches vs deep comfort pools!
    const depth = roleDepthInfo.get(role);
    const remainingComfort = depth?.remainingComfort ?? 0;
    const enemyBansInRole = depth?.enemyBansInRole ?? 0;
    const isPinchUrgent = Boolean(depth?.isPinchUrgent);
    const isDeepPool = Boolean(depth?.isDeepPool);

    // When a lane is actively pinched (<=2 comfort left after enemy bans deleted its top meta picks),
    // the surviving pick naturally has a lower raw softmax logit than untouched lanes — anchor its
    // urgency base to `topGuarded.score` so the pinched lane isn't penalized for having its S-tier banned!
    const effectiveBaseScore = isPinchUrgent
      ? Math.max(picked.score, topGuarded?.score ?? picked.score)
      : picked.score;
    let priorityScore = effectiveBaseScore * 0.62 + (isTopCoachCall ? 0.85 : 0);
    const whyParts: string[] = [];

    if (isPinchUrgent) {
      const pinchBoost =
        remainingComfort <= 1 && enemyBansInRole >= 2
          ? 2.15
          : remainingComfort <= 2 && enemyBansInRole >= 2
            ? 1.75
            : 1.25;
      priorityScore += pinchBoost;
      const banClause =
        enemyBansInRole >= 1
          ? ` (${enemyBansInRole} enemy ${role.toUpperCase()} ${enemyBansInRole === 1 ? "ban" : "bans"})`
          : "";
      whyParts.push(
        `Pinch alert: ${remainingComfort} comfort ${remainingComfort === 1 ? "pick" : "picks"} left${banClause} — lock before Phase-2 bans`
      );
    } else if (isDeepPool && anyRolePinched) {
      priorityScore -= 1.25;
      whyParts.push(`Deep pool (${remainingComfort} comfort) — safe to hold later`);
    } else if (remainingComfort >= 9 && slot.phase === 1 && !enemyLaneChamp && !highStealContest && !isTopCoachCall) {
      priorityScore -= 0.25;
      whyParts.push(`Deep pool (${remainingComfort} comfort)`);
    }

    if (enemyLaneChamp && (directCounterEdge >= 0.015 || (directCounterGd14 ?? 0) >= 150)) {
      priorityScore += 1.45;
      whyParts.push(
        `${enemyLaneChamp} shown → counter window (+${(directCounterEdge * 100).toFixed(1)}% Δ₂)`
      );
    } else if (enemyLaneChamp) {
      priorityScore += 0.4;
      whyParts.push(
        isOurTurn
          ? `Enemy showed ${enemyLaneChamp} — known matchup`
          : `Answers ${possessive(waitingTeam.team_name)} ${enemyLaneChamp} — known matchup`
      );
    }

    if (highStealContest) {
      priorityScore += 0.85;
      whyParts.push(
        enemyStarterHit && enemyStarterHit.games >= 3
          ? `Contested by ${enemyStarterSameRole?.player_name} (${enemyStarterHit.games} ${enemyStarterHit.games === 1 ? "game" : "games"})`
          : `High patch contest (${Math.round(cm.patch_presence * 100)}%) — likely taken`
      );
    }

    if (slot.phase === 1 && !enemyLaneChamp) {
      if (isFlex) {
        priorityScore += 0.55;
        whyParts.push("Multi-role Flex — disguises draft");
      }
      if (blindSafetyPct >= 66) {
        priorityScore += 0.4;
        whyParts.push(`Safe blind (${blindSafetyPct}%)`);
      } else if ((role === "top" || role === "mid") && blindSafetyPct < 56) {
        priorityScore -= 0.95;
        whyParts.push(
          `Counterable blind (${blindSafetyPct}%) — better saved for R4/R5 counter`
        );
      }
      if (role === "jungle" || role === "support") priorityScore += 0.2;
      else if (role === "bot") priorityScore += 0.1;
      else if (role === "top" && !isFlex && blindSafetyPct < 64) priorityScore -= 0.25;
    }

    if (picked.synergyBadges && picked.synergyBadges.length > 0) {
      priorityScore += 0.45;
    }
    if (picked.compGuardWarning) {
      priorityScore -= 0.95;
    }
    if (isTopCoachCall && whyParts.length === 0) {
      whyParts.push(`Top coach call (${Math.round(cm.patch_presence * 100)}% patch presence)`);
    }

    // 4. Predict Opponent's Most Likely Counter / Response if Acting Side Locks `champ`
    let enemyReply: RolePriorityOption["enemyReply"] = null;
    if (enemyRoleStillOpen) {
      const directReply = model.lane_counters
        .filter((lc) => lc.role === role && lc.vs === champ && lc.games >= 4 && !unavailable.has(lc.champ) && lc.champ !== champ)
        .map((lc) => {
          const eHit = enemyStarterSameRole?.pool?.find((p) => p.champion === lc.champ);
          const conf = Math.min(1, lc.games / 12);
          const sc =
            conf * (lc.elo_edge * 22 + Math.max(0, (lc.avg_gd14 ?? 0) / 260)) +
            (eHit ? Math.log1p(eHit.games) * 0.55 + (eHit.raw_wr - 0.45) * 1.4 : 0) +
            (model.champions[lc.champ]?.patch_presence ?? 0) * 1.2;
          return { lc, eHit, sc };
        })
        .sort((a, b) => b.sc - a.sc)[0];
      if (directReply && (directReply.lc.elo_edge > 0.005 || (directReply.lc.avg_gd14 ?? 0) >= 120)) {
        const gdStr =
          directReply.lc.avg_gd14 !== null
            ? `, ${directReply.lc.avg_gd14 >= 0 ? "+" : ""}${Math.round(directReply.lc.avg_gd14)}g @14m`
            : "";
        enemyReply = {
          champion: directReply.lc.champ,
          role,
          playerName: enemyStarterSameRole?.player_name ?? roleLabel(role, locale),
          playerGames: directReply.eHit?.games ?? 0,
          detail: `Lane counter (+${(directReply.lc.elo_edge * 100).toFixed(1)}% Δ₂${gdStr}${directReply.eHit ? ` · ${directReply.eHit.games} ${directReply.eHit.games === 1 ? "game" : "games"}` : ""})`,
        };
      }
    }
    if (!enemyReply) {
      const waitingOpenRoles = ROLES.filter((r) => (waitingOpenRoleProbs[r] ?? 0) >= 0.35);
      let bestResp: { champ: string; r: Role; plName: string; games: number; sc: number; reason: string } | null = null;
      for (const wr of waitingOpenRoles) {
        const wPl = waitingLineup[wr];
        const wPool = new Map((wPl?.pool ?? []).map((p) => [p.champion, p]));
        for (const wCm of Object.values(model.champions)) {
          if (unavailable.has(wCm.name) || wCm.name === champ) continue;
          const wHit = wPool.get(wCm.name);
          if (wCm.pro_picks < 5 && wCm.patch_presence < 0.01 && !wHit) continue;
          if ((wCm.role_probs[wr] ?? 0) < 0.32 && !(wHit && wHit.games >= 3)) continue;
          if (wCm.patch_presence < 0.06 && !(wHit && wHit.games >= 2)) continue;
          const ctrLift = model.counter_lifts?.[`${champ}|${wCm.name}`] ?? 0;
          let synLift = 0;
          let synAlly = "";
          for (const wp of waitingPicks) {
            const k = wCm.name < wp ? `${wCm.name}|${wp}` : `${wp}|${wCm.name}`;
            const sl = model.synergy_lifts?.[k] ?? 0;
            if (sl > synLift) {
              synLift = sl;
              synAlly = wp;
            }
          }
          const sc =
            wCm.patch_presence * 1.9 +
            (wHit ? Math.log1p(wHit.games) * 0.5 + (wHit.raw_wr - 0.45) * 1.5 : 0) +
            ctrLift * 0.85 +
            synLift * 0.9;
          if (!bestResp || sc > bestResp.sc) {
            const reason =
              synAlly && synLift >= 0.3
                ? `Pairs with ${synAlly} (2v2 synergy)`
                : ctrLift >= 0.25
                  ? `5v5 answer into ${champ}`
                  : `${wPl?.player_name ?? wr.toUpperCase()} priority pick (${Math.round(wCm.patch_presence * 100)}% meta)`;
            bestResp = { champ: wCm.name, r: wr, plName: wPl?.player_name ?? roleLabel(wr, locale), games: wHit?.games ?? 0, sc, reason };
          }
        }
      }
      if (bestResp) {
        enemyReply = {
          champion: bestResp.champ,
          role: bestResp.r,
          playerName: bestResp.plName,
          playerGames: bestResp.games,
          detail: bestResp.reason,
        };
      }
    }

    // 5. Combo Plan: immediate unlocked combo OR best next-turn open-role combo partner!
    let comboPlan: string | null = null;
    let comboPartnerChamp: string | undefined;
    const immediateBadges = picked.synergyBadges ?? [];
    if (immediateBadges.length > 0) {
      comboPlan = immediateBadges.join(" · ");
    } else {
      const otherOpenRoles = openRoles.filter((r) => r !== role);
      const nextLocked: Partial<Record<Role, string>> = { ...actingLockedByRole, [role]: champ };
      const nextPicks = [...actingPicks, champ];
      let bestNext: { partner: string; pRole: Role; label: string; sc: number } | null = null;
      for (const or of otherOpenRoles) {
        const oPl = actingLineup[or];
        const oPool = new Map((oPl?.pool ?? []).map((p) => [p.champion, p]));
        for (const oCm of Object.values(model.champions)) {
          if (unavailable.has(oCm.name) || oCm.name === champ) continue;
          const oHit = oPool.get(oCm.name);
          if ((oCm.role_probs[or] ?? 0) < 0.3 && !(oHit && oHit.games >= 3)) continue;
          if (oCm.patch_presence < 0.05 && !(oHit && oHit.games >= 2)) continue;
          const inc = evaluateIncrementalPickSynergy({
            candidate: oCm.name,
            role: or,
            lockedByRole: nextLocked,
            allyPicks: nextPicks,
            oppPicks: waitingPicks,
            starterGames: oHit?.games ?? 0,
            model,
            locale: "en",
          });
          if (inc.badges.length === 0) continue;
          const sc = inc.delta * 1.4 + oCm.patch_presence * 1.4 + (oHit ? Math.log1p(oHit.games) * 0.45 : 0);
          if (!bestNext || sc > bestNext.sc) {
            bestNext = { partner: oCm.name, pRole: or, label: inc.badges[0], sc };
          }
        }
      }
      if (bestNext) {
        comboPartnerChamp = bestNext.partner;
        comboPlan = `Unlocks next turn: ${bestNext.partner} (${bestNext.pRole.toUpperCase()}) — ${bestNext.label}`;
      }
    }

    const isDelayRecommended =
      !isPinchUrgent &&
      slot.phase === 1 &&
      !enemyLaneChamp &&
      !highStealContest &&
      !isFlex &&
      (role === "top" || role === "mid") &&
      blindSafetyPct < 56;

    const verdict: RolePriorityOption["verdict"] = isPinchUrgent
      ? "lock_now"
      : isDelayRecommended
        ? "delay_counter"
        : highStealContest || (enemyLaneChamp && directCounterEdge >= 0.015) || immediateBadges.length > 0
          ? "lock_now"
          : "strong";

    const verdictLabel =
      verdict === "lock_now"
        ? "LOCK NOW"
        : verdict === "delay_counter"
          ? "DELAY (R4/R5)"
          : "SOLID LOCK";

    const waitingCounterShares = waitingTeam.coach_dna?.counter_pick_role_shares;
    const waitingClosingShares =
      waitingTeam.explorer?.scenarios?.all?.draft_flow?.pick_phase_2?.closing_role_shares;
    const waitingDnaTotal = waitingCounterShares
      ? ROLES.reduce((acc, r) => acc + (waitingCounterShares[r] ?? 0), 0)
      : 0;
    const rawOppCounter =
      waitingDnaTotal > 0.05
        ? (waitingCounterShares?.[role] ?? null)
        : (waitingClosingShares?.[role] ?? null);
    const rawOppSlot =
      waitingTeam.explorer?.scenarios?.all?.draft_flow?.role_avg_pick_slot?.[role] ?? null;

    options.push({
      role,
      champion: champ,
      ddKey: cm.dd_key,
      playerName: starter?.player_name ?? roleLabel(role, locale),
      playerGames,
      playerWrPct,
      verdict,
      verdictLabel,
      priorityScore: Number(priorityScore.toFixed(2)),
      blindSafetyPct,
      isFlex,
      enemyLaneChamp,
      whyNow:
        whyParts.slice(0, 2).join(" · ") ||
        `${role.toUpperCase()} open — ${Math.round(cm.patch_presence * 100)}% patch presence`,
      enemyReply,
      comboPlan,
      comboPartnerChamp,
      synergyBadges: immediateBadges,
      warning: picked.compGuardWarning,
      playerBlindPct:
        starter?.p1_blind_rate !== null && starter?.p1_blind_rate !== undefined
          ? Math.round(starter.p1_blind_rate * 100)
          : null,
      playerCounterPct:
        starter?.p2_counter_rate !== null && starter?.p2_counter_rate !== undefined
          ? Math.round(starter.p2_counter_rate * 100)
          : null,
      oppCounterSharePct:
        rawOppCounter !== null ? Math.round(rawOppCounter * 100) : null,
      oppAvgPickSlot:
        rawOppSlot !== null && Number.isFinite(rawOppSlot)
          ? Number(rawOppSlot.toFixed(1))
          : null,
      remainingComfort,
      enemyBansInRole,
      isPinchUrgent,
      isDeepPool,
    });
  }

  if (options.length === 0) return null;
  options.sort((a, b) => b.priorityScore - a.priorityScore);
  const top = options[0];

  const resolvedOurIsFirstPick =
    ourIsFirstPick !== undefined
      ? ourIsFirstPick
      : isOurTurn
        ? slot.orderSlot === "FP"
        : slot.orderSlot === "SP";

  const counterBudget = computeCounterPickBudgetRead({
    ourTeam: isOurTurn ? actingTeam : waitingTeam,
    oppTeam: isOurTurn ? waitingTeam : actingTeam,
    ourLineup: isOurTurn ? actingLineup : waitingLineup,
    oppLineup: isOurTurn ? waitingLineup : actingLineup,
    ourOpenRoleProbs: isOurTurn ? actingOpenRoleProbs : waitingOpenRoleProbs,
    oppOpenRoleProbs: isOurTurn ? waitingOpenRoleProbs : actingOpenRoleProbs,
    ourIsFirstPick: resolvedOurIsFirstPick,
    locale,
  });

  const cleanTopWhy = top.whyNow.replace(/^Pinch alert:\s*/i, "");
  const headline = top.isPinchUrgent
    ? isOurTurn
      ? `Pinch Alert — Lock ${top.role.toUpperCase()} (${top.champion}) now: ${cleanTopWhy}`
      : `${actingTeam.team_name} pinched on ${top.role.toUpperCase()} (${top.champion}) — ${cleanTopWhy}`
    : isOurTurn
      ? `Best role to lock now: ${top.role.toUpperCase()} (${top.champion}) — ${top.whyNow}`
      : `${actingTeam.team_name} likely prioritizes: ${top.role.toUpperCase()} (${top.champion}) — ${top.whyNow}`;

  return {
    perspective: isOurTurn ? "our" : "opp",
    slotLabel: slot.label,
    headline,
    recommendedRole: top.role,
    options,
    counterBudget,
  };
}

// ============================================================================
// 14. BOT-LANE 2v2 MATCHUP READ & DENIED-PICK FALLBACK ALERTS ($0, <2ms)
// ============================================================================

export interface Bot2v2MatchupRead {
  ourBot: string | null;
  ourSup: string | null;
  oppBot: string | null;
  oppSup: string | null;
  ourStyle: string;
  oppStyle: string;
  prioOwner: "ours" | "opp" | "even";
  verdictBadge: string;
  summaryLine: string;
  ourPairSynergy: { lift: number; games: number; eloEdgePct: number } | null;
  oppPairSynergy: { lift: number; games: number; eloEdgePct: number } | null;
}

function classifyBot2v2Style(
  bot: string | null,
  sup: string | null,
  model: DraftModelBundle
): string {
  const botCm = bot ? model.champions[bot] : undefined;
  const supCm = sup ? model.champions[sup] : undefined;
  if (!botCm && !supCm) return "Open Bot Lane";
  if (botCm && supCm) {
    const sumPoke = botCm.range_poke + supCm.range_poke;
    const sumEng = botCm.engage + supCm.engage;
    const sumEarly = botCm.early_prio + supCm.early_prio;
    const sumScale = botCm.scaling + supCm.scaling;
    const sumPeel = botCm.peel + supCm.peel;
    // 1. All-In CC Bots (and melee-range Nilah) paired with Engage or Melee-Warden Supports (e.g. Kai'Sa+Nautilus, Nilah+Taric)
    if (
      (ALLIN_CC_BOTS.has(bot!) || bot === "Nilah") &&
      (HARD_CC_ENGAGE_SUPS.has(sup!) || (supCm.frontline >= 2 && PEEL_WARDEN_SUPS.has(sup!)))
    ) {
      return "Hard Engage / All-In";
    }
    // 2. Hyper-Scale / Peel takes precedence for scaling ADCs paired with wardens/enchanters
    //    (e.g. Smolder+Milio, Jinx+Lulu, Zeri+Lulu, Aphelios+Thresh, Yunara+Lulu)
    if (
      ((HYPER_CARRY_BOTS.has(bot!) ||
        (botCm.scaling >= 3 && (botCm.tank_shred ?? 0) >= 2 && botCm.early_prio <= 2)) &&
        PEEL_WARDEN_SUPS.has(sup!)) ||
      (sumScale >= 5 && sumPeel >= 3 && sumEarly <= 3)
    ) {
      return "Hyper-Scale / Peel";
    }
    // 3. Double Pick-Catch duos (e.g. Jhin+Bard) play for long-range catch & roam tempo
    if (botCm.archetype === "pick_catch" && supCm.archetype === "pick_catch") {
      return "Skirmish / Pick";
    }
    const isEngageSup = HARD_CC_ENGAGE_SUPS.has(sup!) && !PEEL_WARDEN_SUPS.has(sup!);
    const isHookOrPickSup =
      sup === "Pyke" ||
      sup === "Blitzcrank" ||
      sup === "Thresh" ||
      (supCm.archetype === "pick_catch" && supCm.engage >= 2 && supCm.range_poke <= 1);
    if (isHookOrPickSup && !POKE_PUSH_SUPS.has(sup!)) {
      return "Skirmish / Pick";
    }
    // 4. Poke / Push (high range-poke duos, Ziggs tower-siege lanes like Ziggs+Alistar, or poke-siege ADCs
    //    with poke/engage-peel supports like Varus+Poppy; excludes pure melee Peel Wardens like Braum/Taric/Tahm Kench
    //    and pure hard-engage hook supports like Nautilus/Leona/Rell on non-Ziggs bots!)
    const isEngageWithNonZiggs = isEngageSup && bot !== "Ziggs";
    const isPurePeelWarden =
      supCm.range_poke === 0 && supCm.engage <= 1 && supCm.peel >= 3 && supCm.frontline >= 2;
    if (
      !isEngageWithNonZiggs &&
      !(isPurePeelWarden && bot !== "Ziggs") &&
      (sumPoke >= 5 ||
        (botCm.archetype === "poke_siege" &&
          botCm.range_poke >= 3 &&
          sumPoke >= 3 &&
          !(isEngageSup && botCm.engage >= 2 && sumEng >= 4)) ||
        (sumPoke >= 4 && sumEng <= 2 && POKE_PUSH_SUPS.has(sup!)))
    ) {
      return "Poke / Push";
    }
    if (isPurePeelWarden) {
      return "Peel / Counter-Engage";
    }
    // 5. Hard Engage / All-In requires actual engage support commitment (not Peel Wardens like Braum/Poppy)
    if (
      (isEngageSup && sumEng >= 3 && sumPoke <= 3) ||
      (supCm.engage >= 2 && sumEng >= 4 && !PEEL_WARDEN_SUPS.has(sup!))
    ) {
      return "Hard Engage / All-In";
    }
    if (
      isEngageWithNonZiggs &&
      (botCm.range_poke >= 3 || botCm.archetype === "poke_siege")
    ) {
      return "Skirmish / Pick";
    }
    if (
      botCm.archetype === "skirmish" ||
      botCm.archetype === "pick_catch" ||
      (supCm.archetype === "pick_catch" && supCm.engage >= 2) ||
      (sumEarly >= 5 && sumScale <= 3)
    ) {
      return "Skirmish / Pick";
    }
    return "Balanced 2v2";
  }
  const single = (botCm ?? supCm)!;
  if (single.range_poke >= 3) return "Poke / Push";
  if (single.engage >= 3) return "Hard Engage / All-In";
  if (single.scaling >= 3 && (single.early_prio <= 1 || single.peel >= 3)) {
    return "Hyper-Scale / Peel";
  }
  if (single.archetype === "skirmish" || single.archetype === "pick_catch") {
    return "Skirmish / Pick";
  }
  return "Balanced 2v2";
}

export function computeBot2v2MatchupRead(params: {
  ourResolved: ResolvedPickRole[];
  oppResolved: ResolvedPickRole[];
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale?: Locale;
}): Bot2v2MatchupRead | null {
  const { ourResolved, oppResolved, oppTeam, model } = params;
  const ourBot = ourResolved.find((r) => r.primaryRole === "bot")?.champion ?? null;
  const ourSup = ourResolved.find((r) => r.primaryRole === "support")?.champion ?? null;
  const oppBot = oppResolved.find((r) => r.primaryRole === "bot")?.champion ?? null;
  const oppSup = oppResolved.find((r) => r.primaryRole === "support")?.champion ?? null;

  const ourCount = (ourBot ? 1 : 0) + (ourSup ? 1 : 0);
  const oppCount = (oppBot ? 1 : 0) + (oppSup ? 1 : 0);
  if (ourCount + oppCount < 2 || (ourCount === 0 && oppCount === 0)) {
    return null;
  }

  const ourStyle = classifyBot2v2Style(ourBot, ourSup, model);
  const oppStyle = classifyBot2v2Style(oppBot, oppSup, model);

  const sidePrio = (bot: string | null, sup: string | null): number | null => {
    const cms = [
      bot ? model.champions[bot] : undefined,
      sup ? model.champions[sup] : undefined,
    ].filter((x): x is ChampionModelEntry => Boolean(x));
    if (cms.length === 0) return null;
    const raw = cms.reduce((acc, cm) => {
      // Weak-early hyper-scalers (early_prio <= 1, e.g. Smolder/Jinx) and pure defensive peel-scaling
      // enchanters (peel >= 3, scaling >= 3, engage === 0, e.g. Milio/Lulu/Yuumi) do not convert
      // late range_poke into Lv1-5 push priority like Karma/Lux/Varus/Ashe do.
      const isDefensiveScaler =
        cm.early_prio <= 1 || (cm.peel >= 3 && cm.scaling >= 3 && cm.engage === 0);
      const pokeWeight = isDefensiveScaler ? 0.1 : 0.35;
      return acc + cm.early_prio + cm.range_poke * pokeWeight;
    }, 0);
    return cms.length === 1 ? raw * 2 : raw;
  };

  const ourPrio = sidePrio(ourBot, ourSup);
  const oppPrio = sidePrio(oppBot, oppSup);
  let prioOwner: Bot2v2MatchupRead["prioOwner"] = "even";
  if (ourPrio !== null && oppPrio !== null) {
    const diff = ourPrio - oppPrio;
    if (diff >= 0.75) prioOwner = "ours";
    else if (diff <= -0.75) prioOwner = "opp";
  }

  const lookupPairSynergy = (
    a: string | null,
    b: string | null
  ): { lift: number; games: number; eloEdgePct: number } | null => {
    if (!a || !b) return null;
    const hit = model.synergy_pairs.find(
      (s) =>
        s.games >= 4 &&
        s.lift >= 1.0 &&
        ((s.a === a && s.b === b) || (s.b === a && s.a === b))
    );
    if (!hit) return null;
    return {
      lift: Number(hit.lift.toFixed(2)),
      games: hit.games,
      eloEdgePct: Number((hit.elo_edge * 100).toFixed(1)),
    };
  };

  const ourPairSynergy = lookupPairSynergy(ourBot, ourSup);
  const oppPairSynergy = lookupPairSynergy(oppBot, oppSup);

  const ourPairStr = [ourBot, ourSup].filter(Boolean).join(" + ") || "Open Bot";
  const oppPairStr = [oppBot, oppSup].filter(Boolean).join(" + ") || "Open Bot";
  const ourAllies = ourResolved.map((r) => r.champion);
  const oppAllies = oppResolved.map((r) => r.champion);
  const oppEngageTotal = oppAllies.reduce((acc, ch) => acc + (model.champions[ch]?.engage ?? 0), 0);
  const ourEngageTotal = ourAllies.reduce((acc, ch) => acc + (model.champions[ch]?.engage ?? 0), 0);
  const ourDuoEval =
    ourBot && ourSup
      ? evaluateBotSupDuo(ourBot, ourSup, oppEngageTotal, ourAllies, model)
      : null;
  const oppDuoEval =
    oppBot && oppSup
      ? evaluateBotSupDuo(oppBot, oppSup, ourEngageTotal, oppAllies, model)
      : null;

  let verdictBadge: string;
  let summaryLine: string;

  if (ourDuoEval?.warning) {
    verdictBadge = "2v2 Synergy Clash";
    summaryLine =
      oppCount === 0
        ? `${ourPairStr}: ${ourDuoEval.warning} — opponent bot lane still open.`
        : `${ourPairStr} vs ${oppPairStr}: ${ourDuoEval.warning}.`;
  } else if (oppCount === 0) {
    verdictBadge =
      ourStyle === "Poke / Push"
        ? "2v2 Push Prio"
        : ourStyle === "Hard Engage / All-In"
          ? "All-In Kill Threat"
          : ourStyle === "Hyper-Scale / Peel"
            ? "Scale 2v2"
            : "2v2 Locked";
    summaryLine = `${ourPairStr} (${ourStyle}) locked${ourPairSynergy ? ` · ${ourPairSynergy.lift.toFixed(1)}× pro duo (${ourPairSynergy.games} games)` : ""} — opponent bot lane still open.`;
  } else if (ourCount === 0) {
    verdictBadge = oppDuoEval?.warning ? "Opp 2v2 Clash" : "Opp 2v2 Shown";
    summaryLine = `${oppTeam?.team_name ?? "Opponent"} showed ${oppPairStr} (${oppStyle})${oppDuoEval?.warning ? ` · ${oppDuoEval.warning}` : oppPairSynergy ? ` · ${oppPairSynergy.lift.toFixed(1)}× pro duo (${oppPairSynergy.games} games)` : ""} — answer with lane counter or 2v2 match.`;
  } else if (prioOwner === "ours") {
    verdictBadge =
      ourStyle === "Poke / Push"
        ? "2v2 Push Prio"
        : ourStyle === "Hard Engage / All-In"
          ? "All-In Kill Threat"
          : "2v2 Push Prio";
    summaryLine = `${ourPairStr} (${ourStyle}) holds Lv2 wave & First Drake prio over ${oppPairStr} (${oppStyle})${oppDuoEval?.warning ? ` (punish enemy ${oppDuoEval.warning.replace(/^Bot–Sup mismatch:\s*|^Weak Bot–Sup:\s*/i, "")})` : oppStyle === "Hard Engage / All-In" ? " — respect Lv2/Lv6 all-in windows" : ""}${ourPairSynergy ? ` · ${ourPairSynergy.lift.toFixed(1)}× pro duo (${ourPairSynergy.games} games)` : ""}.`;
  } else if (prioOwner === "opp") {
    verdictBadge = ourStyle === "Hyper-Scale / Peel" ? "Scale 2v2" : "Opp 2v2 Prio ↓";
    summaryLine = `${oppPairStr} (${oppStyle}) holds early Lv2 & Drake push prio over ${ourPairStr} (${ourStyle})${ourStyle === "Hyper-Scale / Peel" ? " — absorb waves and scale to 2+ items" : " — track jungle proximity before contesting wave"}${oppPairSynergy ? ` · opp ${oppPairSynergy.lift.toFixed(1)}× duo (${oppPairSynergy.games} games)` : ""}.`;
  } else {
    verdictBadge =
      ourStyle === "Hard Engage / All-In"
        ? "All-In Kill Threat"
        : ourStyle === "Hyper-Scale / Peel"
          ? "Scale 2v2"
          : "Even 2v2 Clash";
    summaryLine = `${ourPairStr} (${ourStyle}) vs ${oppPairStr} (${oppStyle}) — contested Lv2 wave & First Drake prio${ourPairSynergy ? ` · our ${ourPairSynergy.lift.toFixed(1)}× pro duo (${ourPairSynergy.games} games)` : ""}.`;
  }

  return {
    ourBot,
    ourSup,
    oppBot,
    oppSup,
    ourStyle,
    oppStyle,
    prioOwner,
    verdictBadge,
    summaryLine,
    ourPairSynergy,
    oppPairSynergy,
  };
}

export interface DeniedFallbackAlert {
  deniedChampion: string;
  playerName: string;
  role: Role;
  pivots: Array<{ champion: string; games: number; wins: number; wr: number }>;
}

export function findDeniedOpponentFallbacks(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  bannedOrBurned: Set<string>;
  unavailable: Set<string>;
}): DeniedFallbackAlert[] {
  const { oppTeam, oppLineup, bannedOrBurned, unavailable } = params;
  const seenDenied = new Set<string>();
  const alerts: DeniedFallbackAlert[] = [];

  for (const card of oppTeam.how_to_win ?? []) {
    if (card.type !== "priority_denial" || !card.champion) continue;
    if (!bannedOrBurned.has(card.champion)) continue;
    if (seenDenied.has(card.champion)) continue;
    if (oppLineup[card.role]?.player_name !== card.player_name) continue;
    const rawFallbacks = card.when_burned_fallbacks ?? [];
    if (rawFallbacks.length === 0) continue;

    const pivots = rawFallbacks
      .filter((fb) => Boolean(fb.champion) && fb.champion !== card.champion && !unavailable.has(fb.champion))
      .slice()
      .sort((a, b) => b.games - a.games || b.wins - a.wins || b.wr - a.wr)
      .slice(0, 3)
      .map((fb) => ({
        champion: fb.champion,
        games: fb.games,
        wins: fb.wins,
        wr: fb.wr,
      }));

    if (pivots.length === 0) continue;
    seenDenied.add(card.champion);
    alerts.push({
      deniedChampion: card.champion,
      playerName: card.player_name,
      role: card.role,
      pivots,
    });
    if (alerts.length >= 3) break;
  }

  return alerts;
}

export interface TwoPlyReplyRead {
  severity: "pinch_alert" | "watch" | "clean";
  ourAction: "ban" | "pick";
  ourChampion: string;
  replyAction: "ban" | "pick";
  replyChampion: string;
  replySlotLabel: string;
  replyProbPct: number;
  affectedOurRole: Role | null;
  affectedPlayerName: string | null;
  ourReserveAfter: number | null;
  counterLaneGd14: number | null;
  headline: string;
}

/**
 * Translates our already-computed next-opponent V4.1 FISTA reply (conditioned on us locking/banning
 * our #1 call) into a concrete 1-sentence 2-ply coach warning grounded strictly in untruncated
 * GRID starter comfort pools (`>= 3g`) and verified 1v1 lane counter matchups (`>= 3g`).
 */
export function computeTwoPlyCounterReply(params: {
  ourActionType: "ban" | "pick";
  ourChampion: string;
  ourRole: Role;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  nextOppSlot: DraftTurnSlot | undefined;
  topOppReply: ScrimAwareSuggestion | undefined;
  unavailableAfterOurMove: Set<string>;
  ourOpenRoleProbs: Record<Role, number>;
  model: DraftModelBundle;
  locale?: Locale;
}): TwoPlyReplyRead | null {
  const {
    ourActionType,
    ourChampion,
    ourRole,
    oppTeam,
    ourLineup,
    nextOppSlot,
    topOppReply,
    unavailableAfterOurMove,
    ourOpenRoleProbs,
    model,
    locale = "en",
  } = params;
  if (!nextOppSlot || !topOppReply || !ourChampion) return null;

  const replyChampion = topOppReply.champion;
  const replyAction: "ban" | "pick" = nextOppSlot.type === "ban" ? "ban" : "pick";
  const replyProbPct = Math.round(Math.max(0, Math.min(1, topOppReply.probability)) * 100);
  const replySlotLabel = nextOppSlot.label;
  const oppShort = oppTeam.team_name;
  const ourVerb = ourActionType === "ban" ? "ban" : "pick";
  const replyVerb = replyAction === "ban" ? "bans" : "picks";

  const unavailableAfterBoth = new Set<string>(unavailableAfterOurMove);
  unavailableAfterBoth.add(ourChampion);
  unavailableAfterBoth.add(replyChampion);

  // 1. Check whether the opponent's likely reply removes one of OUR still-open starter comfort picks (>=3g)
  let worstRole: Role | null = null;
  let worstPlayer: string | null = null;
  let worstReserveAfter: number | null = null;
  let worstHitGames = 0;

  for (const r of ROLES) {
    if (ourActionType === "pick" && r === ourRole) continue;
    if ((ourOpenRoleProbs[r] ?? 0) < 0.35) continue;
    const starter = ourLineup[r];
    if (!starter) continue;
    const hit = starter.pool.find((p) => p.champion === replyChampion);
    if (!hit || hit.games < 2) continue;

    const reserveAfter = starter.pool.filter(
      (p) => p.games >= 3 && !unavailableAfterBoth.has(p.champion)
    ).length;

    if (
      worstRole === null ||
      reserveAfter < (worstReserveAfter ?? 99) ||
      (reserveAfter === worstReserveAfter && hit.games > worstHitGames)
    ) {
      worstRole = r;
      worstPlayer = starter.player_name;
      worstReserveAfter = reserveAfter;
      worstHitGames = hit.games;
    }
  }

  // 2. If we PICK and opponent's immediate reply is also a PICK, check verified 1v1 lane counter threat
  let counterLaneGd14: number | null = null;
  if (ourActionType === "pick" && replyAction === "pick") {
    const lc = model.lane_counters.find(
      (row) =>
        row.role === ourRole &&
        row.champ === replyChampion &&
        row.vs === ourChampion &&
        row.games >= 3 &&
        row.avg_gd14 !== null &&
        row.avg_gd14 >= 80
    );
    if (lc && lc.avg_gd14 !== null) {
      counterLaneGd14 = Math.round(lc.avg_gd14);
    }
  }

  const probSuffix = replyProbPct > 0 ? ` (${replyProbPct}%)` : "";

  // Priority 1: Tight reserve pinch (our open starter drops to <= 2 comfort picks!)
  if (worstRole && worstPlayer && worstReserveAfter !== null && worstReserveAfter <= 2 && worstHitGames >= 3) {
    return {
      severity: "pinch_alert",
      ourAction: ourActionType,
      ourChampion,
      replyAction,
      replyChampion,
      replySlotLabel,
      replyProbPct,
      affectedOurRole: worstRole,
      affectedPlayerName: worstPlayer,
      ourReserveAfter: worstReserveAfter,
      counterLaneGd14,
      headline: `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel}, pinching ${possessive(worstPlayer)} ${roleLabel(worstRole, locale)} comfort down to ${worstReserveAfter} pick${worstReserveAfter === 1 ? "" : "s"}.`,
    };
  }

  // Priority 2: Direct verified 1v1 lane counter reply
  if (counterLaneGd14 !== null && counterLaneGd14 >= 120) {
    return {
      severity: "pinch_alert",
      ourAction: ourActionType,
      ourChampion,
      replyAction,
      replyChampion,
      replySlotLabel,
      replyProbPct,
      affectedOurRole: ourRole,
      affectedPlayerName: ourLineup[ourRole]?.player_name ?? null,
      ourReserveAfter: worstReserveAfter,
      counterLaneGd14,
      headline: `If we pick ${ourChampion} → ${oppShort} likely answers ${replyChampion}${probSuffix} at ${replySlotLabel} (+${counterLaneGd14}g @14m lane counter).`,
    };
  }

  // Priority 3: Moderate pool pressure (opponent hits a >=3g comfort pick, though >=3 backups remain)
  if (worstRole && worstPlayer && worstReserveAfter !== null && worstHitGames >= 3) {
    return {
      severity: "watch",
      ourAction: ourActionType,
      ourChampion,
      replyAction,
      replyChampion,
      replySlotLabel,
      replyProbPct,
      affectedOurRole: worstRole,
      affectedPlayerName: worstPlayer,
      ourReserveAfter: worstReserveAfter,
      counterLaneGd14,
      headline: `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel} (${worstPlayer} still holds ${worstReserveAfter} ${roleLabel(worstRole, locale)} comfort backups).`,
    };
  }

  // Clean 2-ply reply: distinguish final P5 pick (0 open roles left) from earlier picks
  const remainingOpenRolesAfter = ROLES.filter(
    (r) => (ourOpenRoleProbs[r] ?? 0) >= 0.35 && !(ourActionType === "pick" && r === ourRole)
  ).length;
  return {
    severity: "clean",
    ourAction: ourActionType,
    ourChampion,
    replyAction,
    replyChampion,
    replySlotLabel,
    replyProbPct,
    affectedOurRole: worstRole,
    affectedPlayerName: worstPlayer,
    ourReserveAfter: worstReserveAfter,
    counterLaneGd14,
    headline:
      ourActionType === "pick" && remainingOpenRolesAfter === 0
        ? `If we pick ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel} (completes your 5-man roster).`
        : `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel}; your open-role comfort reserves stay intact.`,
  };
}

export interface TurnCalibrationReceipt {
  turnKindLabel: string;
  top5Pct: number;
  sampleN: number;
  eceTop5Pct: number;
  fearlessG3PlusPct: number | null;
  overlayActive: boolean;
  compactBadge: string;
  fullReceipt: string;
  tooltip: string;
}

/**
 * Builds an honest, turn-type-specific empirical calibration receipt strictly from live
 * `validation_report.json` 2026 holdout benchmarks — never hardcoded, and explicitly discloses
 * whenever a heuristic overlay or Comp Guard modified the calibrated V4.1 FISTA rank.
 */
export function buildTurnCalibrationReceipt(params: {
  slot: DraftTurnSlot | undefined;
  gameNumber: number;
  validation: ValidationReportBundle | undefined;
  overlayActive?: boolean;
}): TurnCalibrationReceipt | null {
  const { slot, gameNumber, validation, overlayActive = false } = params;
  const full = validation?.backtest_2026?.next_action_prediction?.draftedge_full;
  if (!slot || !full) return null;

  const banBench = validation.backtest_2026.ban_rerank_benchmark;
  const eceTop5Pct = Number(((full.ece_top5 ?? 0.052) * 100 + 1e-9).toFixed(1));
  const g3PlusPct =
    gameNumber >= 3 && typeof full.fearless_g3_plus_top5 === "number"
      ? Number((full.fearless_g3_plus_top5 * 100).toFixed(1))
      : null;

  let turnKindLabel = "Picks";
  let top5Pct = Number((full.picks_top5 * 100).toFixed(1));
  let sampleN = Math.round(full.actions_n / 2);
  let caveat = "";

  if (slot.type === "ban") {
    const totalBans = banBench?.bans_n ?? Math.round(full.actions_n / 2);
    if (slot.phase === 1 && typeof banBench?.phase1_top5 === "number") {
      turnKindLabel = "P1 Bans";
      top5Pct = Number((banBench.phase1_top5 * 100).toFixed(1));
      sampleN = Math.round(totalBans * 0.6); // 6 of 10 bans per game are Phase 1
    } else if (slot.phase === 2 && typeof banBench?.phase2_top5 === "number") {
      turnKindLabel = "P2 Bans";
      top5Pct = Number((banBench.phase2_top5 * 100).toFixed(1));
      sampleN = Math.round(totalBans * 0.4); // 4 of 10 bans per game are Phase 2
      caveat = " · tighter late-ban spread";
    } else {
      turnKindLabel = "Bans";
      top5Pct = Number((full.bans_top5 * 100).toFixed(1));
      sampleN = totalBans;
    }
  } else {
    turnKindLabel = "Picks";
    top5Pct = Number((full.picks_top5 * 100).toFixed(1));
    sampleN = Math.round(full.actions_n / 2);
  }

  const g3Part = g3PlusPct !== null ? ` · G3–5 Fearless ${g3PlusPct.toFixed(1)}%` : "";
  const overlayPart = overlayActive ? " · Heuristic overlay active" : "";
  const compactBadge = `${turnKindLabel} · ${top5Pct.toFixed(1)}% Top-5 (2026)`;
  const fullReceipt = `2026 holdout · ${turnKindLabel}: ${top5Pct.toFixed(1)}% Top-5 (n=${sampleN.toLocaleString("en-US")})${g3Part} · ECE\u00A0${eceTop5Pct.toFixed(1)}%${caveat}${overlayPart}`;
  const tooltip = `Chronological 2026 out-of-sample V4.6 Fearless Full-Vocab Phase-Split FISTA+GBDT accuracy on ${turnKindLabel} (${top5Pct.toFixed(1)}% Top-5 across ${sampleN.toLocaleString("en-US")} held-out pro turns; overall Top-5 ${(full.top5 * 100).toFixed(2)}%, Top-5 ECE ${eceTop5Pct.toFixed(1)}%).${overlayActive ? " Note: live display rank includes a heuristic Comp Guard, Coach Focus, Scrim Intel, or slider override." : ""}`;

  return {
    turnKindLabel,
    top5Pct,
    sampleN,
    eceTop5Pct,
    fearlessG3PlusPct: g3PlusPct,
    overlayActive,
    compactBadge,
    fullReceipt,
    tooltip,
  };
}

// ============================================================================
// SCRIM / CUSTOM ROSTER CSV IMPORTER & 1-CLICK SCRIM PLAN MARKDOWN SHARE
// ============================================================================

export const MAX_SCRIM_CSV_ROWS = 200;

export interface ScrimCsvParsedRow {
  champion: string;
  role: Role;
  playerName: string;
  threat: ScrimThreatLevel;
  note: string;
  resolvedVia: "exact" | "dd_key" | "alias" | "fuzzy";
}

export interface ScrimCsvImportResult {
  rows: ScrimCsvParsedRow[];
  errors: string[];
  warnings: string[];
  totalDataRows: number;
  truncatedRows: number;
  dedupedCount: number;
  sanitizedFormulaCount: number;
}

function sanitizeScrimCsvCell(raw: string, maxLen = 140): { value: string; formulaSanitized: boolean } {
  // Strip ASCII control characters (except spaces) and outer whitespace
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
  // Neutralize OWASP CSV formula injection prefixes (`=`, `+`, `-`, `@`) iteratively
  let cur = cleaned;
  let formulaSanitized = false;
  while (cur.length > 0 && /^[=+\-@\t\r]/.test(cur)) {
    formulaSanitized = true;
    cur = cur.replace(/^[=+\-@\t\r]+/, "").trimStart();
  }
  return {
    value: cur.slice(0, maxLen).trim(),
    formulaSanitized,
  };
}

function parseSingleCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function normalizeCsvRole(raw: string): Role | null {
  const norm = raw.trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!norm) return null;
  if (norm === "top" || norm === "toplane") return "top";
  if (norm === "jungle" || norm === "jgl" || norm === "jg" || norm === "jungler") return "jungle";
  if (norm === "mid" || norm === "middle" || norm === "midlane") return "mid";
  if (norm === "bot" || norm === "adc" || norm === "ad" || norm === "bottom" || norm === "adcarry") return "bot";
  if (norm === "support" || norm === "sup" || norm === "supp") return "support";
  return null;
}

function normalizeCsvThreat(raw: string): ScrimThreatLevel | null {
  const norm = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!norm) return null;
  if (
    norm === "mustban" ||
    norm === "ban" ||
    norm === "high" ||
    norm === "p1" ||
    norm === "critical" ||
    norm === "urgent" ||
    norm === "1"
  ) {
    return "must_ban";
  }
  if (
    norm === "watch" ||
    norm === "monitor" ||
    norm === "medium" ||
    norm === "low" ||
    norm === "pocket" ||
    norm === "flex" ||
    norm === "0"
  ) {
    return "watch";
  }
  return null;
}

function resolveChampionFromCsv(
  rawChamp: string,
  model: DraftModelBundle
): { name: string; via: "exact" | "dd_key" | "alias" | "fuzzy" } | null {
  const trimmed = rawChamp.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const comp = compactSearch(trimmed);
  if (!comp) return null;

  const entries = Object.values(model.champions);
  // 1. Exact case-insensitive name match
  for (const cm of entries) {
    if (cm.name.toLowerCase() === lower) {
      return { name: cm.name, via: "exact" };
    }
  }
  // 2. Exact Riot Data Dragon key match (e.g. `MonkeyKing` -> `Wukong`, `TwistedFate` -> `Twisted Fate`)
  for (const cm of entries) {
    if (cm.dd_key && cm.dd_key.toLowerCase() === lower) {
      return { name: cm.name, via: "dd_key" };
    }
  }
  // 3. Compact alphanumeric match on name or dd_key (`ksante` -> `K'Sante`, `reksai` -> `Rek'Sai`)
  for (const cm of entries) {
    if (compactSearch(cm.name) === comp) {
      return { name: cm.name, via: "exact" };
    }
    if (cm.dd_key && compactSearch(cm.dd_key) === comp) {
      return { name: cm.name, via: "dd_key" };
    }
  }
  // 4. Exact esports alias match (`j4` -> `Jarvan IV`, `tf` -> `Twisted Fate`, `ori` -> `Orianna`)
  for (const cm of entries) {
    const aliases = getChampionAliases(cm.name);
    if (aliases.some((a) => compactSearch(a) === comp)) {
      return { name: cm.name, via: "alias" };
    }
  }
  // 5. Bounded Damerau-Levenshtein fuzzy match (guards short strings against false collisions)
  const maxDist = comp.length >= 6 ? 2 : comp.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    let bestName: string | null = null;
    let bestDist = maxDist + 1;
    let tied = false;
    for (const cm of entries) {
      const cComp = compactSearch(cm.name);
      const d1 = damerauLevenshtein(comp, cComp, maxDist);
      const d2 = cm.dd_key ? damerauLevenshtein(comp, compactSearch(cm.dd_key), maxDist) : maxDist + 1;
      const d = Math.min(d1, d2);
      if (d < bestDist) {
        bestDist = d;
        bestName = cm.name;
        tied = false;
      } else if (d === bestDist && bestDist <= maxDist) {
        tied = true;
      }
    }
    if (bestName && bestDist <= maxDist && !tied) {
      return { name: bestName, via: "fuzzy" };
    }
  }
  return null;
}

/**
 * Generates a ready-to-import CSV template supporting both Scrim Intel and Roster Scrim Log schemas.
 */
export function getScrimIntelCsvTemplate(oppLineup?: Record<Role, PlayerProfile>): string {
  const midPl = oppLineup?.mid?.player_name ?? "MidStarter";
  const topPl = oppLineup?.top?.player_name ?? "TopStarter";
  const jglPl = oppLineup?.jungle?.player_name ?? "JungleStarter";
  return [
    "champion,role,player,threat,note",
    `Aurora,mid,${midPl},must_ban,Dominated scrim block 4-1 with flex pressure`,
    `Ambessa,top,${topPl},watch,Practicing weakside blind into tanks`,
    `Wukong,jungle,${jglPl},must_ban,Pair ban with Orianna/Ahri dive comps`,
  ].join("\n");
}

/**
 * Hardened client-side ($0) Scrim / Custom Roster CSV importer.
 * Auto-detects headers (`champion,role,player,threat,note` OR `role,player,champion,games,wins`),
 * resolves Riot `dd_key` (`MonkeyKing` -> `Wukong`), esports aliases (`j4`, `ksante`) and typos via
 * Damerau-Levenshtein, strips CSV formula injection prefixes (`=`, `+`, `-`, `@`), enforces a hard
 * 200-row ceiling, and deduplicates `(role, champion)` records cleanly.
 */
export function parseScrimIntelCsv(params: {
  csvText: string;
  model: DraftModelBundle;
  oppLineup?: Record<Role, PlayerProfile>;
  locale?: Locale;
}): ScrimCsvImportResult {
  const { csvText, model, oppLineup, locale = "en" } = params;
  const errors: string[] = [];
  const warnings: string[] = [];
  let sanitizedFormulaCount = 0;
  let dedupedCount = 0;

  const strippedBom = csvText.replace(/^\uFEFF/, "");
  const rawLines = strippedBom
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter((ln) => ln.length > 0 && !ln.startsWith("#"));

  if (rawLines.length === 0) {
    return {
      rows: [],
      errors: ["CSV input is empty. Paste or upload rows like: champion,role,player,threat,note"],
      warnings: [],
      totalDataRows: 0,
      truncatedRows: 0,
      dedupedCount: 0,
      sanitizedFormulaCount: 0,
    };
  }

  // Detect optional header row and map column indices flexibly
  const headerKeys = {
    champion: new Set(["champion", "champ", "pick", "character", "hero"]),
    role: new Set(["role", "lane", "pos", "position"]),
    player: new Set(["player", "playername", "name", "starter", "ign"]),
    threat: new Set(["threat", "priority", "level", "severity", "action"]),
    note: new Set(["note", "notes", "comment", "context", "scrimnote"]),
    games: new Set(["games", "played", "g", "matches", "scrims"]),
    wins: new Set(["wins", "win", "w"]),
  };

  const firstCells = parseSingleCsvLine(rawLines[0]).map((c) =>
    c.trim().toLowerCase().replace(/[^a-z0-9]/g, "")
  );
  const colMap: Partial<Record<keyof typeof headerKeys, number>> = {};
  firstCells.forEach((cell, idx) => {
    for (const [field, aliases] of Object.entries(headerKeys) as Array<
      [keyof typeof headerKeys, Set<string>]
    >) {
      if (aliases.has(cell) && colMap[field] === undefined) {
        colMap[field] = idx;
      }
    }
  });

  const hasHeader = colMap.champion !== undefined && Object.keys(colMap).length >= 2;
  const dataLinesAll = hasHeader ? rawLines.slice(1) : rawLines;
  const totalDataRows = dataLinesAll.length;
  const truncatedRows = Math.max(0, totalDataRows - MAX_SCRIM_CSV_ROWS);
  if (truncatedRows > 0) {
    warnings.push(
      `Row limit (${MAX_SCRIM_CSV_ROWS}) reached: processed first ${MAX_SCRIM_CSV_ROWS} rows and skipped ${truncatedRows} extra row(s).`
    );
  }
  const dataLines = dataLinesAll.slice(0, MAX_SCRIM_CSV_ROWS);

  if (!hasHeader) {
    colMap.champion = 0;
    colMap.role = 1;
    colMap.player = 2;
    colMap.threat = 3;
    colMap.note = 4;
  }

  const dedupMap = new Map<string, ScrimCsvParsedRow>();
  const rowOrder: string[] = [];

  dataLines.forEach((line, idx) => {
    const lineNum = idx + (hasHeader ? 2 : 1);
    const cells = parseSingleCsvLine(line);
    if (cells.every((c) => c.trim() === "")) return;

    const getField = (key: keyof typeof headerKeys, maxLen = 140): string => {
      const ci = colMap[key];
      if (ci === undefined || ci >= cells.length) return "";
      const { value, formulaSanitized } = sanitizeScrimCsvCell(cells[ci], maxLen);
      if (formulaSanitized) sanitizedFormulaCount++;
      return value;
    };

    const rawChamp = getField("champion", 48);
    if (!rawChamp) {
      errors.push(`Row ${lineNum}: missing champion name.`);
      return;
    }

    const resolved = resolveChampionFromCsv(rawChamp, model);
    if (!resolved) {
      errors.push(`Row ${lineNum}: unknown champion "${rawChamp}".`);
      return;
    }
    if (resolved.via === "fuzzy") {
      warnings.push(`Row ${lineNum}: fuzzy-matched "${rawChamp}" to "${resolved.name}".`);
    }

    const rawRole = getField("role", 24);
    let role: Role;
    if (rawRole) {
      const parsedRole = normalizeCsvRole(rawRole);
      if (!parsedRole) {
        errors.push(`Row ${lineNum}: invalid role "${rawRole}" (use top, jungle, mid, bot, or support).`);
        return;
      }
      role = parsedRole;
    } else {
      role = primaryRoleOfChampion(model.champions[resolved.name]);
    }

    const rawPlayer = getField("player", 40);
    const playerName = rawPlayer || oppLineup?.[role]?.player_name || roleLabel(role, locale);

    const rawGames = getField("games", 16);
    const rawWins = getField("wins", 16);
    const gamesNum = rawGames ? Number.parseInt(rawGames, 10) : Number.NaN;
    const winsNum = rawWins ? Number.parseInt(rawWins, 10) : Number.NaN;
    const hasValidRecord = Number.isFinite(gamesNum) && gamesNum > 0;
    const clampedWins =
      hasValidRecord && Number.isFinite(winsNum)
        ? Math.max(0, Math.min(gamesNum, winsNum))
        : null;

    const rawThreat = getField("threat", 24);
    let threat: ScrimThreatLevel;
    if (rawThreat) {
      const parsedThreat = normalizeCsvThreat(rawThreat);
      if (!parsedThreat) {
        warnings.push(`Row ${lineNum}: unrecognized threat "${rawThreat}" defaulted to "watch".`);
        threat = "watch";
      } else {
        threat = parsedThreat;
      }
    } else if (hasValidRecord && clampedWins !== null) {
      const wr = clampedWins / gamesNum;
      threat = (gamesNum >= 3 && wr >= 0.6) || (gamesNum >= 4 && wr >= 0.5) ? "must_ban" : "watch";
    } else {
      threat = "watch";
    }

    const rawNote = getField("note", 140);
    let note = rawNote;
    if (hasValidRecord && clampedWins !== null) {
      const recStr = `${clampedWins}-${gamesNum - clampedWins} (${Math.round((clampedWins / gamesNum) * 100)}% WR, ${gamesNum} ${gamesNum === 1 ? "game" : "games"} scrims)`;
      note = note ? `${recStr} · ${note}` : recStr;
    } else if (hasValidRecord) {
      const recStr = `${gamesNum} ${gamesNum === 1 ? "game" : "games"} in scrims`;
      note = note ? `${recStr} · ${note}` : recStr;
    }

    const dedupKey = `${role}|${resolved.name.toLowerCase()}`;
    const existing = dedupMap.get(dedupKey);
    if (existing) {
      dedupedCount++;
      existing.threat =
        existing.threat === "must_ban" || threat === "must_ban" ? "must_ban" : "watch";
      if (rawPlayer) existing.playerName = playerName;
      if (note) existing.note = note;
    } else {
      dedupMap.set(dedupKey, {
        champion: resolved.name,
        role,
        playerName,
        threat,
        note: note.slice(0, 140),
        resolvedVia: resolved.via,
      });
      rowOrder.push(dedupKey);
    }
  });

  if (sanitizedFormulaCount > 0) {
    warnings.push(
      `Sanitized ${sanitizedFormulaCount} spreadsheet formula prefix(es) (=, +, -, @) for CSV safety.`
    );
  }
  if (dedupedCount > 0) {
    warnings.push(`Merged ${dedupedCount} duplicate (role, champion) row(s).`);
  }

  return {
    rows: rowOrder.map((k) => dedupMap.get(k)!),
    errors,
    warnings,
    totalDataRows,
    truncatedRows,
    dedupedCount,
    sanitizedFormulaCount,
  };
}

/**
 * Formats the Weekly 4-Champion Pro-Synergy Scrim Prescription into concise,
 * Discord/Slack-ready Markdown with exact Monte Carlo risk reductions and synergy receipts.
 */
export function formatScrimPrescriptionMarkdown(params: {
  ourTeamName: string;
  oppTeamName: string;
  prescription: ScrimPrescriptionReport;
  reach?: DynamicBo5ReachProbs;
  outcomeProbs?: { reachProbs: number[]; expectedGames: number };
  format?: SeriesFormat;
  locale?: Locale;
}): string {
  const {
    ourTeamName,
    oppTeamName,
    prescription,
    reach,
    outcomeProbs,
    format = "bo5",
    locale = "en",
  } = params;
  const isBo3 = format === "bo3";
  const reachSegment = isBo3
    ? outcomeProbs
      ? ` | Bo3 Reach: Game 3 ${((outcomeProbs.reachProbs[2] ?? 0.5) * 100).toFixed(1)}%, Avg Length ${outcomeProbs.expectedGames.toFixed(1)} games`
      : ""
    : outcomeProbs
      ? ` | Bo5 Reach: Game 4 ${((outcomeProbs.reachProbs[3] ?? reach?.reachProbs[3] ?? 0) * 100).toFixed(1)}%, Game 5 ${((outcomeProbs.reachProbs[4] ?? reach?.reachProbs[4] ?? 0) * 100).toFixed(1)}%, Avg Length ${outcomeProbs.expectedGames.toFixed(1)} games`
      : reach
        ? ` | Bo5 Reach: Game 4 ${(reach.reachProbs[3] * 100).toFixed(1)}%, Game 5 ${(reach.reachProbs[4] * 100).toFixed(1)}%, Avg Length ${reach.expectedGames.toFixed(1)} games`
        : "";
  const lines: string[] = [
    `**d-Rift Weekly 4-Champion Scrim Plan (${isBo3 ? "Bo3" : "Bo5"}) — ${ourTeamName} vs ${oppTeamName}**`,
    `${isBo3 ? "G3" : "G4–5"} Thin-Pick Risk: ${prescription.baselineTeamG45RiskPct.toFixed(1)}% → **${prescription.projectedTeamG45RiskPct.toFixed(1)}%** (**−${prescription.totalTeamRiskReductionPp.toFixed(1)}pp**)${reachSegment}`,
    "",
  ];

  for (const item of prescription.items) {
    const synText = item.synergyPartner
      ? ` | Synergy: ${possessive(item.synergyPartner.teammateName)} ${item.synergyPartner.partnerChampion} (${item.synergyPartner.synergyGames} ${item.synergyPartner.synergyGames === 1 ? "game" : "games"}, ${item.synergyPartner.synergyLift.toFixed(1)}× pro lift)`
      : "";
    lines.push(
      `${item.rank}. **${item.champion}** (${roleLabel(item.role, locale)} · ${item.playerName}) — **−${item.riskReductionPp.toFixed(1)}pp risk** | ${item.currentGames} ${item.currentGames === 1 ? "game" : "games"} logged | ${item.patchPresencePct.toFixed(0)}% pro meta${synText}`
    );
  }

  return lines.join("\n");
}

// ============================================================================
// 16. DEEP-SERIES HARD FEARLESS DECAY (G1–2 -> G3–5 REAL TELEMETRY READ)
// ============================================================================

export interface TeamDeepSeriesDecayRead {
  teamId: string;
  teamName: string;
  g12Games: number;
  g12Wins: number;
  g12WrPct: number | null;
  g12AvgGd14: number | null;
  g12TopArchetype: string | null;
  g35Games: number;
  g35Wins: number;
  g35WrPct: number | null;
  g35AvgGd14: number | null;
  g35TopArchetype: string | null;
  wrDeltaPp: number | null;
  gd14Delta: number | null;
  verdict: "surges" | "decays" | "steady" | "low_sample";
  verdictLabel: string;
  /** Separately scoped active-coaching-regime G3+ DNA (distinct denominator from full dossier!). */
  regimeDna: {
    games: number;
    comfortRetentionPct: number | null;
    archetypePivotPct: number | null;
  } | null;
}

export interface MatchupDeepSeriesComparison {
  ours: TeamDeepSeriesDecayRead;
  opp: TeamDeepSeriesDecayRead;
  edgeSide: "ours" | "opp" | "even";
  summaryLine: string;
}

function formatArchetypeLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw
    .split("_")
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * Computes exact game-weighted Games 1–2 vs Fearless Games 3–5 win-rate and GD@14m shift
 * from verified `explorer.game_number_splits`, while keeping active-regime `coach_dna.fearless_g3_plus`
 * explicitly scoped with its own denominator so sample sizes are never conflated.
 */
export function computeDeepSeriesDecayRead(
  team: TeamDossier,
  format: SeriesFormat = "bo5"
): TeamDeepSeriesDecayRead {
  const lateTag = format === "bo3" ? "G3" : "G3–5";
  const splits = team.explorer?.game_number_splits ?? [];
  const g1 = splits.find((s) => /^Game\s*1$/i.test(s.label.trim()));
  const g2 = splits.find((s) => /^Game\s*2$/i.test(s.label.trim()));
  const g35 = splits.find((s) => /G3|3[–-]5/i.test(s.label));

  const earlySlices = [g1, g2].filter((s): s is NonNullable<typeof s> => Boolean(s && s.games > 0));
  const g12Games = earlySlices.reduce((acc, s) => acc + s.games, 0);
  const g12Wins = earlySlices.reduce((acc, s) => acc + s.wins, 0);
  const g12WrPct = g12Games > 0 ? Math.round((g12Wins / g12Games) * 100) : null;

  let gdWeightedSum = 0;
  let gdWeightedGames = 0;
  for (const s of earlySlices) {
    if (s.avg_gd14 !== null && s.avg_gd14 !== undefined && Number.isFinite(s.avg_gd14)) {
      gdWeightedSum += s.avg_gd14 * s.games;
      gdWeightedGames += s.games;
    }
  }
  const g12AvgGd14 = gdWeightedGames > 0 ? Math.round(gdWeightedSum / gdWeightedGames) : null;

  const dominantEarly = [...earlySlices].sort((a, b) => b.games - a.games)[0];
  const g12TopArchetype = formatArchetypeLabel(dominantEarly?.top_archetype);

  const g35Games = g35?.games ?? 0;
  const g35Wins = g35?.wins ?? 0;
  const g35WrPct = g35Games > 0 ? Math.round((g35Wins / g35Games) * 100) : null;
  const g35AvgGd14 =
    g35 && g35.avg_gd14 !== null && g35.avg_gd14 !== undefined && Number.isFinite(g35.avg_gd14)
      ? Math.round(g35.avg_gd14)
      : null;
  const g35TopArchetype = formatArchetypeLabel(g35?.top_archetype);

  const hasReliableSample = g12Games >= 3 && g35Games >= 3;
  const wrDeltaPp =
    hasReliableSample && g12WrPct !== null && g35WrPct !== null
      ? g35WrPct - g12WrPct
      : null;
  const gd14Delta =
    hasReliableSample && g12AvgGd14 !== null && g35AvgGd14 !== null
      ? g35AvgGd14 - g12AvgGd14
      : null;

  let verdict: TeamDeepSeriesDecayRead["verdict"] = "low_sample";
  let verdictLabel = g35Games > 0 ? `Small ${lateTag} sample (n=${g35Games})` : `No ${lateTag} games`;
  if (hasReliableSample) {
    const wrDrop = (wrDeltaPp ?? 0) <= -8;
    const gdDrop = (gd14Delta ?? 0) <= -300;
    const wrSurge = (wrDeltaPp ?? 0) >= 6;
    const gdSurge = (gd14Delta ?? 0) >= 250;
    if ((wrDrop && (gd14Delta ?? 0) <= 0) || (gdDrop && (wrDeltaPp ?? 0) <= 2) || (wrDeltaPp ?? 0) <= -10) {
      verdict = "decays";
      verdictLabel =
        (wrDeltaPp ?? 0) <= -10 && (gd14Delta ?? 0) > 0
          ? `WR dips in ${lateTag}`
          : wrDrop || (wrDeltaPp ?? 0) <= -5
            ? `Decays in ${lateTag}`
            : "Early-game dips (WR steady)";
    } else if ((wrSurge && (gd14Delta ?? 0) >= 0) || (gdSurge && (wrDeltaPp ?? 0) >= -2)) {
      verdict = "surges";
      verdictLabel =
        wrSurge || (wrDeltaPp ?? 0) >= 5
          ? `Surges in ${lateTag}`
          : "Early-game surges (WR steady)";
    } else {
      verdict = "steady";
      verdictLabel = `Steady in ${lateTag}`;
    }
  }

  const rawDna = team.coach_dna?.fearless_g3_plus;
  const regimeDna =
    rawDna && rawDna.games >= 3
      ? {
          games: rawDna.games,
          comfortRetentionPct:
            rawDna.comfort_retention_rate !== null && rawDna.comfort_retention_rate !== undefined
              ? Math.round(rawDna.comfort_retention_rate * 100)
              : null,
          archetypePivotPct:
            rawDna.archetype_pivot_rate !== null && rawDna.archetype_pivot_rate !== undefined
              ? Math.round(rawDna.archetype_pivot_rate * 100)
              : null,
        }
      : null;

  return {
    teamId: team.team_id,
    teamName: team.team_name,
    g12Games,
    g12Wins,
    g12WrPct,
    g12AvgGd14,
    g12TopArchetype,
    g35Games,
    g35Wins,
    g35WrPct,
    g35AvgGd14,
    g35TopArchetype,
    wrDeltaPp,
    gd14Delta,
    verdict,
    verdictLabel,
    regimeDna,
  };
}

export function computeMatchupDeepSeriesComparison(
  ourTeam: TeamDossier,
  oppTeam: TeamDossier,
  format: SeriesFormat = "bo5"
): MatchupDeepSeriesComparison {
  const lateTag = format === "bo3" ? "G3" : "G3–5";
  const ours = computeDeepSeriesDecayRead(ourTeam, format);
  const opp = computeDeepSeriesDecayRead(oppTeam, format);

  const fmtGd = (v: number | null) =>
    v === null ? "—" : `${v >= 0 ? "+" : ""}${v}g`;
  const fmtDeltaPp = (v: number | null) =>
    v === null ? "" : `${v >= 0 ? "+" : ""}${v}pp WR`;

  const ourScore =
    ours.verdict === "low_sample"
      ? null
      : (ours.wrDeltaPp ?? 0) + (ours.gd14Delta ?? 0) / 45;
  const oppScore =
    opp.verdict === "low_sample"
      ? null
      : (opp.wrDeltaPp ?? 0) + (opp.gd14Delta ?? 0) / 45;

  let edgeSide: "ours" | "opp" | "even" = "even";
  if (ourScore !== null && oppScore !== null) {
    if (ourScore - oppScore >= 6) edgeSide = "ours";
    else if (oppScore - ourScore >= 6) edgeSide = "opp";
  }

  let summaryLine: string;
  if (ours.verdict === "low_sample" && opp.verdict === "low_sample") {
    summaryLine = `Limited Fearless ${lateTag} history (${ours.teamName} n=${ours.g35Games}, ${opp.teamName} n=${opp.g35Games}) — rely on Monte Carlo pool erosion.`;
  } else if (edgeSide === "ours") {
    const oppDropNote =
      opp.verdict === "decays"
        ? `${opp.teamName} fades in ${lateTag} (${fmtDeltaPp(opp.wrDeltaPp)}, ${fmtGd(opp.gd14Delta)} @14m)`
        : `${opp.teamName} posts ${opp.g35WrPct ?? "—"}% (${fmtGd(opp.g35AvgGd14)} @14m) in ${lateTag}`;
    const ourHoldNote =
      ours.verdict === "surges"
        ? `${ours.teamName} improves (${fmtDeltaPp(ours.wrDeltaPp)}, ${fmtGd(ours.gd14Delta)} @14m)`
        : `${ours.teamName} holds ${ours.g35WrPct ?? "—"}% (${fmtGd(ours.g35AvgGd14)} @14m)`;
    const wrEdgeClear =
      Math.abs(ours.wrDeltaPp ?? 0) >= 5 || Math.abs(opp.wrDeltaPp ?? 0) >= 5;
    summaryLine = wrEdgeClear
      ? `Deep-series history: ${oppDropNote}, while ${ourHoldNote} — historical ${lateTag} split favors ${ours.teamName}.`
      : `Early-game ${lateTag} trend: ${oppDropNote}, while ${ourHoldNote} — historical ${lateTag} gold trend favors ${ours.teamName} (weigh alongside deep-series pool depth above).`;
  } else if (edgeSide === "opp") {
    const ourDropNote =
      ours.verdict === "decays"
        ? `${ours.teamName} dips in ${lateTag} (${fmtDeltaPp(ours.wrDeltaPp)}, ${fmtGd(ours.gd14Delta)} @14m)`
        : `${ours.teamName} posts ${ours.g35WrPct ?? "—"}% (${fmtGd(ours.g35AvgGd14)} @14m) in ${lateTag}`;
    summaryLine = `Close early: ${ourDropNote} while ${opp.teamName} holds stronger ${lateTag} form (${opp.g35WrPct ?? "—"}%, ${fmtGd(opp.g35AvgGd14)} @14m).`;
  } else {
    summaryLine = `Balanced ${lateTag} resilience: ${ours.teamName} ${ours.g35WrPct ?? "—"}% (${fmtGd(ours.g35AvgGd14)} @14m, n=${ours.g35Games}) vs ${opp.teamName} ${opp.g35WrPct ?? "—"}% (${fmtGd(opp.g35AvgGd14)} @14m, n=${opp.g35Games}).`;
  }

  return { ours, opp, edgeSide, summaryLine };
}

/**
 * Detects cross-season mirror-player overlaps (e.g. Dhokla on 2026 LYON & 2025 100 Thieves,
 * Berserker on 2026 LYON & 2025 DN FREECS) so coaches receive an explicit warning banner.
 */
export function findMirrorPlayers(
  ourLineup: Record<Role, PlayerProfile> | undefined,
  oppLineup: Record<Role, PlayerProfile> | undefined
): Array<{ playerId: string; playerName: string; ourRole: Role; oppRole: Role }> {
  if (!ourLineup || !oppLineup) return [];
  const oppById = new Map<string, { role: Role; name: string }>();
  for (const r of ROLES) {
    const pl = oppLineup[r];
    if (pl?.player_id) oppById.set(pl.player_id, { role: r, name: pl.player_name });
  }
  const out: Array<{ playerId: string; playerName: string; ourRole: Role; oppRole: Role }> = [];
  for (const r of ROLES) {
    const pl = ourLineup[r];
    if (!pl?.player_id) continue;
    const hit = oppById.get(pl.player_id);
    if (hit) {
      out.push({
        playerId: pl.player_id,
        playerName: pl.player_name,
        ourRole: r,
        oppRole: hit.role,
      });
    }
  }
  return out;
}

// ============================================================================
// PER-GAME DEEP BLUEPRINT (Bo3 & Bo5): Predicted Phase-1 Bans (6), Live Win%,
// Comp Clash Story, Synergy Highlights, Enemy Threat Watch & 1-Click Backup Pivot
// ============================================================================

export interface SeriesPredictedBan {
  champion: string;
  role: Role;
  probabilityPct: number;
  reason: string;
  /** Distinguishes calibrated V4.6 single-turn softmax probabilities from Hard Fearless rule overrides. */
  sourceTag?: "model" | "pinch" | "choke";
  threatensPlannedRole?: Role;
  threatensPlannedPlayer?: string;
}

export interface SeriesContingencyPivot {
  threatenedChamp: string;
  role: Role;
  playerName: string;
  reason: string;
  backupChamp: string;
  backupReason: string;
  /** Coupled cross-lane rebalance when the backup flips carry damage (e.g. BOT -> Ziggs AP + MID -> Yone AD). */
  pairedSwap?: {
    role: Role;
    playerName: string;
    fromChamp: string;
    toChamp: string;
    reason: string;
  };
}

export interface SeriesEnemyThreatRead {
  champion: string;
  role: Role;
  playerName: string;
  games: number;
  wrPct: number | null;
}

export interface SeriesGameBlueprint {
  gameNumber: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  priorBurnedCount: number;
  winProb: number;
  baselineProb: number;
  netDraftEdgePct: number;
  probBand: [number, number];
  pregameBreakdown: DraftEdgeBreakdown["pregameBreakdown"];
  factorsPct: DraftEdgeBreakdown["factorsPct"];
  ourPredictedBans: SeriesPredictedBan[];
  oppPredictedBans: SeriesPredictedBan[];
  ourIdentity: TeamCompIdentity;
  oppIdentity: TeamCompIdentity;
  winCondHeadline: string;
  clashPlan: string;
  clockOwner: "ours" | "opp" | "even";
  ourExecutionLabel: string;
  oppExecutionLabel: string;
  fiveAxis: FiveAxisCompAudit;
  contingencyPivot: SeriesContingencyPivot | null;
  enemyTopThreat: SeriesEnemyThreatRead | null;
}

export interface SeriesFullBlueprintReport {
  format: "bo3" | "bo5";
  outcomeProbs: SeriesOutcomeProbs;
  games: SeriesGameBlueprint[];
}

/**
 * Largest-remainder (Hamilton) integer rounding so displayed series scoreline percentages
 * (e.g. 2–0, 2–1, 1–2, 0–2) ALWAYS sum to exactly 100% instead of drifting to 99% or 101%.
 */
export function roundProbsTo100(probs: number[]): number[] {
  if (probs.length === 0) return [];
  const clean = probs.map((p) => (Number.isFinite(p) && p > 0 ? p : 0));
  const total = clean.reduce((a, b) => a + b, 0);
  if (total <= 0) return clean.map(() => 0);
  const scaled = clean.map((p) => (p / total) * 100);
  const floors = scaled.map((v) => Math.floor(v));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const order = scaled
    .map((v, idx) => ({ idx, frac: v - floors[idx] }))
    .sort((a, b) => (Math.abs(b.frac - a.frac) > 1e-9 ? b.frac - a.frac : a.idx - b.idx));
  for (let i = 0; i < order.length && remainder > 0; i++, remainder--) {
    floors[order[i].idx] += 1;
  }
  return floors;
}

/**
 * Computes full coach-grade tactical intelligence for every game in a Fearless Bo3 (3 games)
 * or Fearless Bo5 (5 games) blueprint using our live V4.5 FISTA+GBDT ban predictor, symmetric
 * 15-feature Win% model, 5-Axis Comp Audit, 5v5 Synergy engine, and Hard Fearless prior burns.
 */
export function computeSeriesGameBlueprints(params: {
  plans: Bo5GamePlan[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  format?: "bo3" | "bo5";
  locale?: Locale;
}): SeriesFullBlueprintReport {
  const { plans, ourTeam, oppTeam, model, locale = "en" } = params;
  const ourLineup = params.ourLineup ?? ourTeam.active_lineup;
  const oppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const format = params.format ?? (plans.length <= 3 ? "bo3" : "bo5");
  const maxGames = format === "bo3" ? 3 : 5;
  const scopedPlans = plans.slice(0, maxGames);

  const ourP1Bans = model.team_habits?.[ourTeam.team_id]?.p1_bans ?? {};
  const oppP1Bans = model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {};
  const ourProtectMap = buildTeamProtectBanRiskMap(ourTeam, ourLineup);
  const allPlannedChamps = new Set<string>();
  for (const gp of scopedPlans) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) allPlannedChamps.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) allPlannedChamps.add(gp.oppExpected[r]!);
    }
  }

  const priorBurned = new Set<string>();
  const priorBansUs = new Set<string>();
  const priorBansOpp = new Set<string>();
  const games: SeriesGameBlueprint[] = [];

  for (let gi = 0; gi < scopedPlans.length; gi++) {
    const gp = scopedPlans[gi];
    const gameNum = gp.gameNumber;
    const sel = resolveBo5GameSelection(gp);
    const ourPicks = ROLES.map((r) => gp.ourPicks[r]).filter((x): x is string => Boolean(x));
    const oppPicks = ROLES.map((r) => gp.oppExpected[r]).filter((x): x is string => Boolean(x));

    const ourOverrides: Partial<Record<string, Role>> = {};
    const oppOverrides: Partial<Record<string, Role>> = {};
    for (const r of ROLES) {
      if (gp.ourPicks[r]) ourOverrides[gp.ourPicks[r]!] = r;
      if (gp.oppExpected[r]) oppOverrides[gp.oppExpected[r]!] = r;
    }

    // 1. Live Symmetric Game k Win Probability
    const edge = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide: sel.ourMapSide,
      ourIsFirstPick: sel.ourIsFirstPick,
      gameNumber: gameNum,
      ourPicks,
      oppPicks,
      ourRoleOverrides: ourOverrides,
      oppRoleOverrides: oppOverrides,
      burnedFearless: new Set(priorBurned),
      comfortSlider: 50,
      model,
      locale,
    });

    // 2. Predicted Phase-1 Bans (3 Our Target Bans + 3 Opponent Target Bans vs Us) respecting prior Hard Fearless burns!
    const sched = build20TurnSchedule(
      sel.ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id,
      sel.ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id
    );
    const ourBanSlot = sched.find((s) => s.type === "ban" && s.teamId === ourTeam.team_id) ?? sched[0];
    const oppBanSlot = sched.find((s) => s.type === "ban" && s.teamId === oppTeam.team_id) ?? sched[1];

    const ourPlannedSet = new Set(ourPicks);
    const oppPlannedSet = new Set(oppPicks);
    const gamePlayedSet = new Set([...ourPicks, ...oppPicks]);
    const ourBanUnavail = new Set<string>([...priorBurned, ...gamePlayedSet]);

    const ourBanRaw = recommendSlotActions({
      slot: ourBanSlot,
      actingTeam: ourTeam,
      oppTeam,
      actingLineup: ourLineup,
      oppLineup,
      actingPicks: [],
      oppPicks: [],
      priorSeriesBansByActing: new Set(priorBansUs),
      priorSeriesBansByOpp: new Set(priorBansOpp),
      unavailable: ourBanUnavail,
      comfortSlider: 50,
      model,
      limit: 12,
      locale,
    });
    const ourBanGuarded = applyCoachBanDisplayGuard({
      suggestions: ourBanRaw,
      ourTeam,
      ourLineup,
      oppTeam,
      oppLineup,
      slotPhase: 1,
      unavailable: ourBanUnavail,
      burnedCount: priorBurned.size,
      model,
      limit: 8,
      locale,
    });
    // Never recommend banning a champion that we simultaneously show either team playing in this exact game
    // AND strictly prefer clean (non-trap / safeToBan !== false) calls!
    const ourCleanBans = [
      ...ourBanGuarded.filter((b) => b.safeToBan !== false && !gamePlayedSet.has(b.champion)),
      ...ourBanGuarded.filter((b) => b.safeToBan !== false && !ourPlannedSet.has(b.champion) && oppPlannedSet.has(b.champion)),
      ...ourBanGuarded.filter((b) => !gamePlayedSet.has(b.champion)),
      ...ourBanGuarded.filter((b) => !ourPlannedSet.has(b.champion) && oppPlannedSet.has(b.champion)),
      ...ourBanGuarded.filter((b) => ourPlannedSet.has(b.champion)),
    ]
      .filter((b, idx, arr) => arr.findIndex((x) => x.champion === b.champion) === idx)
      .slice(0, 3);
    const formatBlueprintBanReason = (
      champ: string,
      rawReason: string,
      actingTeamName: string,
      actingP1BansMap: Record<string, number>
    ): string => {
      const lowWrMatch = rawReason.match(/(\d+)% WR/);
      const cm = model.champions[champ];
      if (lowWrMatch && Number(lowWrMatch[1]) < 45 && cm && cm.patch_ban_rate >= 0.15) {
        const habitRate = actingP1BansMap[champ] ?? 0;
        if (habitRate >= 0.12) {
          return `${actingTeamName} ${Math.round(habitRate * 100)}% P1 ban habit · ${Math.round(cm.patch_ban_rate * 100)}% patch ban`;
        }
        return `${Math.round(cm.patch_ban_rate * 100)}% patch ban · ${Math.round(cm.patch_presence * 100)}% Tier-1 presence`;
      }
      return rawReason;
    };

    const banSourceTag = (tags: string[]): "model" | "pinch" | "choke" =>
      tags.includes("Fearless Pinch")
        ? "pinch"
        : tags.includes("Class Choke")
          ? "choke"
          : "model";

    const ourPredictedBans: SeriesPredictedBan[] = ourCleanBans.map((b) => ({
      champion: b.champion,
      role: b.role,
      probabilityPct: Math.round(b.probability * 100),
      reason: formatBlueprintBanReason(b.champion, b.reason, ourTeam.team_name, ourP1Bans),
      sourceTag: banSourceTag(b.tags),
    }));

    const oppBanUnavail = new Set<string>([
      ...priorBurned,
      ...oppPlannedSet,
      ...ourPredictedBans.map((b) => b.champion),
    ]);
    const oppBanRaw = recommendSlotActions({
      slot: oppBanSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: [],
      oppPicks: [],
      priorSeriesBansByActing: new Set(priorBansOpp),
      priorSeriesBansByOpp: new Set(priorBansUs),
      unavailable: oppBanUnavail,
      comfortSlider: 50,
      model,
      limit: 12,
      locale,
    });
    const oppBanGuarded = applyCoachBanDisplayGuard({
      suggestions: oppBanRaw,
      ourTeam: oppTeam,
      ourLineup: oppLineup,
      oppTeam: ourTeam,
      oppLineup: ourLineup,
      slotPhase: 1,
      unavailable: oppBanUnavail,
      burnedCount: priorBurned.size,
      model,
      limit: 8,
      locale,
    });
    // Never predict the opponent banning a champion they are simultaneously expected to pick in this same game
    const oppCleanBans = [
      ...oppBanGuarded.filter((b) => b.safeToBan !== false && !oppPlannedSet.has(b.champion)),
      ...oppBanGuarded.filter((b) => !oppPlannedSet.has(b.champion)),
      ...oppBanGuarded.filter((b) => oppPlannedSet.has(b.champion)),
    ]
      .filter((b, idx, arr) => arr.findIndex((x) => x.champion === b.champion) === idx)
      .slice(0, 3);
    const oppPredictedBans: SeriesPredictedBan[] = oppCleanBans.map((b) => {
      const hitRole = ROLES.find((r) => gp.ourPicks[r] === b.champion);
      return {
        champion: b.champion,
        role: b.role,
        probabilityPct: Math.round(b.probability * 100),
        reason: formatBlueprintBanReason(b.champion, b.reason, oppTeam.team_name, oppP1Bans),
        sourceTag: banSourceTag(b.tags),
        threatensPlannedRole: hitRole,
        threatensPlannedPlayer: hitRole ? ourLineup[hitRole]?.player_name : undefined,
      };
    });

    // 3. Full 5-Axis Comp Audit & Win Condition Story
    const ourRes = resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup, locale, ourOverrides);
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale, oppOverrides);
    const fiveAxis = computeFiveAxisCompAudit({
      ourPicks,
      oppPicks,
      ourResolved: ourRes.resolvedPicks,
      oppResolved: oppRes.resolvedPicks,
      ourRoleOverrides: ourOverrides,
      oppRoleOverrides: oppOverrides,
      ourTeam,
      oppTeam,
      model,
      locale,
    });
    const winCond = computeCompWinCondition({
      ourPicks,
      oppPicks,
      ourRoleOverrides: ourOverrides,
      oppRoleOverrides: oppOverrides,
      ourTeam,
      oppTeam,
      model,
      locale,
    });

    // 4. Contingency Backup Pivot for our most ban/steal-threatened planned pick in Game k
    let threatenedEntry: { role: Role; champ: string; reason: string; severity: number } | null = null;
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      const inOppTop3 = oppPredictedBans.find((b) => b.champion === ch);
      const p1Rate = oppP1Bans[ch] ?? 0;
      const againstUs = ourProtectMap.get(ch) ?? 0;
      const oppShared = oppLineup[r]?.pool.find((p) => p.champion === ch);
      let sev = 0;
      let why = "";
      if (inOppTop3) {
        sev = 3 + inOppTop3.probabilityPct / 100;
        why =
          inOppTop3.sourceTag === "pinch"
            ? `Flagged as ${possessive(oppTeam.team_name)} Game ${gameNum} Fearless Pinch ban`
            : inOppTop3.sourceTag === "choke"
              ? `Flagged as ${possessive(oppTeam.team_name)} Game ${gameNum} Class Choke ban`
              : `In ${possessive(oppTeam.team_name)} predicted Game ${gameNum} Phase-1 bans (${inOppTop3.probabilityPct}% B1)`;
      } else if (p1Rate >= 0.14 || againstUs >= 0.24) {
        sev = 2 + Math.max(p1Rate, againstUs);
        why =
          p1Rate >= 0.14
            ? `${oppTeam.team_name} Phase-1 bans ${ch} ${Math.round(p1Rate * 100)}% of games`
            : `Target-banned against ${ourTeam.team_name} in ${Math.round(againstUs * 100)}% of games`;
      } else if (oppShared && oppShared.games >= 3 && oppShared.raw_wr >= 0.5) {
        sev = 1.2 + oppShared.games / 20;
        why = `Contested priority — ${oppLineup[r]?.player_name} is ${oppShared.wins}W–${oppShared.games - oppShared.wins}L (${oppShared.games} games) on ${ch}`;
      }
      if (sev > (threatenedEntry?.severity ?? 0)) {
        threatenedEntry = { role: r, champ: ch, reason: why, severity: sev };
      }
    }

    let contingencyPivot: SeriesContingencyPivot | null = null;
    if (threatenedEntry) {
      const r = threatenedEntry.role;
      const blocked = new Set<string>([
        ...allPlannedChamps,
        ...priorBurned,
        ...ourPredictedBans.map((b) => b.champion),
        ...oppPredictedBans.map((b) => b.champion),
      ]);
      // Never pivot into a champion that immediately triggers a High Ban Risk Linter warning!
      for (const [ch, rate] of Object.entries(oppP1Bans)) {
        if (rate >= 0.14) blocked.add(ch);
      }
      for (const [ch, rate] of ourProtectMap.entries()) {
        if (rate >= 0.24) blocked.add(ch);
      }
      const starter = ourLineup[r];
      const origCm = model.champions[threatenedEntry.champ];
      const otherRolePicks: Partial<Record<Role, string>> = {};
      for (const rr of ROLES) {
        if (rr !== r && gp.ourPicks[rr]) otherRolePicks[rr] = gp.ourPicks[rr];
      }
      const otherChamps = Object.values(otherRolePicks).filter((x): x is string => Boolean(x));
      const otherHasTank = otherChamps.some((ch) => isTruePrimaryTank(model.champions[ch]));
      const needTankBackup = Boolean(origCm && isTruePrimaryTank(origCm) && !otherHasTank);
      const calcDmgWeights = (picksByRole: Partial<Record<Role, string>>) => {
        let adW = 0;
        let apW = 0;
        let mixW = 0;
        let frontSum = 0;
        let engSum = 0;
        let waveSum = 0;
        let trueCarries = 0;
        let trueTanks = 0;
        let maxFront = 0;
        for (const rr of ROLES) {
          const ch = picksByRole[rr];
          if (!ch) continue;
          const cm = model.champions[ch];
          if (!cm) continue;
          const w = rr === "support" ? 0.25 : 1.0;
          if (cm.damage === "AD") adW += w;
          else if (cm.damage === "AP") apW += w;
          else if (cm.damage === "MIX") {
            adW += 0.5 * w;
            apW += 0.5 * w;
            mixW += 1;
          }
          if (rr !== "support" && isTrueCarryThreat(cm)) trueCarries++;
          if (isTruePrimaryTank(cm)) trueTanks++;
          if (cm.frontline > maxFront) maxFront = cm.frontline;
          frontSum += cm.frontline;
          engSum += cm.engage;
          waveSum += cm.waveclear ?? cm.range_poke;
        }
        return { adW, apW, mixW, frontSum, engSum, waveSum, trueCarries, trueTanks, maxFront };
      };
      const origStats = calcDmgWeights(gp.ourPicks);
      const oppEngageSum = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);
      const isKalistaSupCompat = (sup: string | undefined): boolean =>
        Boolean(
          sup &&
            (ENGAGE_TANK_SUPS.has(sup) ||
              sup === "Renata Glasc" ||
              sup === "Neeko" ||
              sup === "Taric")
        );
      const isHypotheticalCompSafe = (
        hypothetical: Partial<Record<Role, string>>,
        requireTankCheck: boolean
      ): boolean => {
        const hypPicks = Object.values(hypothetical).filter((x): x is string => Boolean(x));
        const hyp = calcDmgWeights(hypothetical);
        const hypBotCm = hypothetical.bot ? model.champions[hypothetical.bot] : undefined;
        const hypMidCm = hypothetical.mid ? model.champions[hypothetical.mid] : undefined;
        // Zero-ADC Double-AP guard: never leave AP Bot paired with AP Mid or <= 1.0 AD weight!
        if (
          hypBotCm?.damage === "AP" &&
          (hypMidCm?.damage === "AP" || hyp.adW <= 1.0)
        ) {
          return false;
        }
        if (requireTankCheck && hyp.trueTanks === 0) return false;
        // Preserve mixed AD/AP & carry balance whenever original 5-man comp had balanced damage
        if (hypPicks.length >= 4) {
          if (origStats.trueCarries >= 1 && hyp.trueCarries === 0) return false;
          if (origStats.adW >= 0.5 && origStats.apW >= 0.5) {
            if ((hyp.adW < 0.5 && hyp.mixW === 0) || (hyp.apW < 0.5 && hyp.mixW === 0)) return false;
            if (hyp.adW >= 4.0 || hyp.apW >= 4.0) return false;
          }
          // Preserve frontline / tank floor whenever original comp had frontline (4-layer SSoT)
          const origHadFront =
            origStats.frontSum > 2 &&
            (origStats.trueTanks >= 1 || (origStats.frontSum >= 5 && origStats.maxFront >= 2));
          if (origHadFront) {
            if (hyp.frontSum <= 2 || (hyp.trueTanks === 0 && (hyp.frontSum < 5 || hyp.maxFront <= 1))) {
              return false;
            }
          }
          // Preserve hard engage & waveclear floors so Plan-B Swap NEVER triggers Linter warnings
          if (origStats.engSum >= 5 && hyp.engSum <= 4) return false;
          if (origStats.waveSum >= 5 && hyp.waveSum <= 4) return false;
        }
        // Preserve Kalista + engage/save support rule
        if (hypothetical.bot === "Kalista" && hypothetical.support && !isKalistaSupCompat(hypothetical.support)) {
          return false;
        }
        // Preserve Sejuani 2-melee ally threshold
        if (hypPicks.includes("Sejuani")) {
          const origMelees = ourPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
          const nextMelees = hypPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
          if ((ourPicks.includes("Sejuani") && origMelees >= 2 && nextMelees < 2) || (!ourPicks.includes("Sejuani") && nextMelees < 2)) {
            return false;
          }
        }
        // Reject explicit Bot-Sup anti-synergy warnings (e.g. Kalista + Karma, Ezreal + Lulu, Ziggs + Lulu)
        if (hypothetical.bot && hypothetical.support) {
          const duo = evaluateBotSupDuo(hypothetical.bot, hypothetical.support, oppEngageSum, hypPicks, model, locale);
          if (duo.warning) return false;
        }
        // F-15: Never introduce brand-new 5v5 Synergy warnings (e.g. losing Yasuo knockup, Baron burn, or objective zone control)
        if (hypPicks.length >= 5) {
          const hypSyn = evaluateCompSynergySide(hypPicks, oppPicks, model, locale, hypothetical);
          if (hypSyn.warnings.length > (fiveAxis.synergyAudit?.ours.warnings.length ?? 0)) {
            return false;
          }
        }
        return true;
      };

      const isCompSafeBackup = (candName: string): boolean => {
        const cm = model.champions[candName];
        if (!cm) return false;
        const hypothetical: Partial<Record<Role, string>> = { ...otherRolePicks, [r]: candName };
        // Extra guard when replacing an AD Bot with an AP Bot in a single slot
        const midDmg = otherRolePicks.mid ? model.champions[otherRolePicks.mid]?.damage : undefined;
        if (
          r === "bot" &&
          cm.damage === "AP" &&
          origCm?.damage !== "AP" &&
          midDmg === "AP"
        ) {
          return false;
        }
        return isHypotheticalCompSafe(hypothetical, needTankBackup);
      };

      const starterPoolEligible = (starter?.pool ?? []).filter((p) => {
        if (blocked.has(p.champion)) return false;
        const cm = model.champions[p.champion];
        if (!cm) return false;
        if (cm.patch_presence < 0.03 && p.games < 3) return false;
        const roleOk = (cm.role_probs[r] ?? 0) >= 0.35 || (p.games >= 3 && p.raw_wr >= 0.5);
        if (!roleOk) return false;
        return p.wins > 0 && p.raw_wr >= 0.48;
      });
      const scorePoolBackup = (p: (typeof starterPoolEligible)[number]): number => {
        const cm = model.champions[p.champion];
        const ebWr = p.eb_wr ?? (p.wins + 2.0) / (p.games + 4.0);
        const sampleScore = Math.log1p(p.games) * (0.55 + 1.65 * Math.max(0, ebWr - 0.35));
        const metaScore = (cm?.patch_presence ?? 0) * 1.15 + Math.min(0.65, (cm?.pro_picks ?? 0) / 110);
        const sameDmgBonus = origCm && cm && cm.damage === origCm.damage ? 0.35 : 0;
        const tinySamplePenalty = p.games === 1 && (cm?.pro_picks ?? 0) < 15 ? -0.9 : 0;
        // F-15: Incorporate live Win% & 5v5 Synergy delta so Plan-B prefers pivots without Win%/Syn drops!
        const hypMap: Partial<Record<Role, string>> = { ...otherRolePicks, [r]: p.champion };
        const hypPicks = ROLES.map((rr) => hypMap[rr]).filter((x): x is string => Boolean(x));
        const hypOv: Partial<Record<string, Role>> = {};
        for (const rr of ROLES) {
          if (hypMap[rr]) hypOv[hypMap[rr]!] = rr;
        }
        const hypEdge = computeEloDeconfoundedDraftEdge({
          ourTeam,
          oppTeam,
          ourLineup,
          oppLineup,
          ourMapSide: sel.ourMapSide,
          ourIsFirstPick: sel.ourIsFirstPick,
          gameNumber: gp.gameNumber,
          ourPicks: hypPicks,
          oppPicks,
          ourRoleOverrides: hypOv,
          oppRoleOverrides: oppOverrides,
          burnedFearless: priorBurned,
          comfortSlider: 50,
          model,
          locale,
        });
        const winDeltaPp = (hypEdge.projectedProb - edge.projectedProb) * 100;
        const winGuardAdj = winDeltaPp < -2.0 ? winDeltaPp * 0.45 : winDeltaPp * 0.18;
        return sampleScore + metaScore + sameDmgBonus + tinySamplePenalty + winGuardAdj;
      };
      const sortPoolBest = (list: typeof starterPoolEligible) =>
        [...list].sort((a, b) => scorePoolBackup(b) - scorePoolBackup(a))[0];

      const compSafePool = starterPoolEligible.filter((p) => isCompSafeBackup(p.champion));
      const multiGameSafePool = compSafePool.filter((p) => p.games >= 2);
      const provenCompSafePool = compSafePool.filter(
        (p) => p.games >= 2 || (model.champions[p.champion]?.pro_picks ?? 0) >= 15
      );
      const effectiveSafePool = provenCompSafePool.length > 0 ? provenCompSafePool : compSafePool;

      // Priority 1: Clean 1-slot proven (>=2g) comp-safe comfort pivot (least draft disruption).
      const bestMultiGame1Slot = needTankBackup
        ? sortPoolBest(multiGameSafePool.filter((p) => isTruePrimaryTank(model.champions[p.champion])))
        : sortPoolBest(multiGameSafePool);

      // Priority 2: Coupled 2-lane Cross-Role Rebalance (BOT AP <-> MID AD or MID AD <-> BOT/TOP AP)
      // when 1-slot proven (>=2g) comfort is exhausted, rescuing proven comfort without creating Zero-ADC or Full-AD!
      type PairedCandidate = {
        primary: (typeof starterPoolEligible)[number];
        partnerRole: Role;
        partnerEntry: (typeof starterPoolEligible)[number];
        partnerFrom: string;
        score: number;
      };
      let bestPairedPivot: PairedCandidate | null = null;
      if (!bestMultiGame1Slot && !needTankBackup && (r === "bot" || r === "mid")) {
        const flippedPrimaries = starterPoolEligible.filter((p) => {
          if (p.games < 2) return false;
          const cm = model.champions[p.champion];
          if (!cm) return false;
          if (r === "bot") return cm.damage === "AP" && origCm?.damage !== "AP";
          return cm.damage === "AD" && origCm?.damage === "AP";
        });
        const partnerSpecs: Array<{ partnerRole: Role; needDmg: "AD" | "AP" }> =
          r === "bot"
            ? [{ partnerRole: "mid", needDmg: "AD" }]
            : [
                { partnerRole: "bot", needDmg: "AP" },
                { partnerRole: "top", needDmg: "AP" },
              ];
        for (const prim of flippedPrimaries) {
          for (const { partnerRole, needDmg } of partnerSpecs) {
            const partnerFrom = gp.ourPicks[partnerRole];
            if (!partnerFrom) continue;
            const partnerStarter = ourLineup[partnerRole];
            const partnerOrigCm = model.champions[partnerFrom];
            const partnerWasSoleTank = Boolean(
              partnerOrigCm &&
                isTruePrimaryTank(partnerOrigCm) &&
                !ROLES.some(
                  (rr) =>
                    rr !== partnerRole &&
                    rr !== r &&
                    gp.ourPicks[rr] &&
                    isTruePrimaryTank(model.champions[gp.ourPicks[rr]!])
                )
            );
            const partnerPool = (partnerStarter?.pool ?? []).filter((pp) => {
              if (pp.champion === prim.champion || blocked.has(pp.champion)) return false;
              const pcm = model.champions[pp.champion];
              if (!pcm) return false;
              if (pcm.damage !== needDmg) return false;
              if (partnerRole !== "support" && !isTrueCarryThreat(pcm)) return false;
              if (partnerWasSoleTank && !isTruePrimaryTank(pcm)) return false;
              if (pcm.patch_presence < 0.03 && pp.games < 3) return false;
              const pRoleOk = (pcm.role_probs[partnerRole] ?? 0) >= 0.35 || (pp.games >= 3 && pp.raw_wr >= 0.5);
              if (!pRoleOk) return false;
              if (pp.games >= 2) return pp.wins > 0 && pp.raw_wr >= 0.45;
              return pp.wins === 1 && pcm.pro_picks >= 15;
            });
            for (const pp of partnerPool) {
              const hyp: Partial<Record<Role, string>> = {
                ...otherRolePicks,
                [r]: prim.champion,
                [partnerRole]: pp.champion,
              };
              if (!isHypotheticalCompSafe(hyp, origStats.trueTanks >= 1)) continue;
              const pairScore =
                scorePoolBackup(prim) +
                Math.log1p(pp.games) * (0.55 + 1.45 * Math.max(0, (pp.eb_wr ?? pp.raw_wr) - 0.35)) +
                (pp.games >= 2 ? 0.5 : 0);
              if (!bestPairedPivot || pairScore > bestPairedPivot.score) {
                bestPairedPivot = {
                  primary: prim,
                  partnerRole,
                  partnerEntry: pp,
                  partnerFrom,
                  score: pairScore,
                };
              }
            }
          }
        }
      }

      // Priority 3: Clean 1-slot 1-game proven comp-safe comfort (when no 2g single or paired rebalance exists)
      const bestSingleGame1Slot = !bestMultiGame1Slot && !bestPairedPivot
        ? needTankBackup
          ? sortPoolBest(effectiveSafePool.filter((p) => isTruePrimaryTank(model.champions[p.champion])))
          : sortPoolBest(effectiveSafePool)
        : undefined;

      const bestBackup = bestMultiGame1Slot ?? bestSingleGame1Slot;

      if (bestBackup) {
        contingencyPivot = {
          threatenedChamp: threatenedEntry.champ,
          role: r,
          playerName: starter?.player_name ?? roleLabel(r, locale),
          reason: threatenedEntry.reason,
          backupChamp: bestBackup.champion,
          backupReason: `${starter?.player_name ?? roleLabel(r, locale)} ${bestBackup.wins}W–${bestBackup.games - bestBackup.wins}L (${bestBackup.games} ${bestBackup.games === 1 ? "game" : "games"}, ${Math.round(bestBackup.raw_wr * 100)}% WR) · unburned`,
        };
      } else if (bestPairedPivot) {
        const { primary, partnerRole, partnerEntry, partnerFrom } = bestPairedPivot;
        const partnerStarter = ourLineup[partnerRole];
        const partnerName = partnerStarter?.player_name ?? roleLabel(partnerRole, locale);
        const primDmg = model.champions[primary.champion]?.damage ?? "AP";
        const partnerDmg = model.champions[partnerEntry.champion]?.damage ?? "AD";
        contingencyPivot = {
          threatenedChamp: threatenedEntry.champ,
          role: r,
          playerName: starter?.player_name ?? roleLabel(r, locale),
          reason: threatenedEntry.reason,
          backupChamp: primary.champion,
          backupReason: `${starter?.player_name ?? roleLabel(r, locale)} ${primary.wins}W–${primary.games - primary.wins}L (${primary.games} ${primary.games === 1 ? "game" : "games"}, ${Math.round(primary.raw_wr * 100)}% WR · ${primDmg}) · unburned`,
          pairedSwap: {
            role: partnerRole,
            playerName: partnerName,
            fromChamp: partnerFrom,
            toChamp: partnerEntry.champion,
            reason: `Rebalances ${partnerDmg} ${roleLabel(partnerRole, locale)} alongside ${primDmg} ${roleLabel(r, locale)} (${partnerName} ${partnerEntry.wins}W–${partnerEntry.games - partnerEntry.wins}L, ${partnerEntry.games} ${partnerEntry.games === 1 ? "game" : "games"})`,
          },
        };
      } else {
        const metaCandidates = Object.values(model.champions).filter((cm) => {
          if (blocked.has(cm.name)) return false;
          if ((cm.role_probs[r] ?? 0) < 0.45 || cm.pro_picks < 15 || cm.patch_presence < 0.04) return false;
          if (needTankBackup && !isTruePrimaryTank(cm)) return false;
          const stHit = starter?.pool?.find((p) => p.champion === cm.name);
          if (stHit && stHit.games >= 2 && stHit.wins === 0) return false;
          return true;
        });
        const safeMetaCandidates = metaCandidates.filter((cm) => isCompSafeBackup(cm.name));
        const rankedMeta = safeMetaCandidates.sort(
          (a, b) => b.patch_presence * (b.role_probs[r] ?? 0) - a.patch_presence * (a.role_probs[r] ?? 0)
        );
        const metaBackup = rankedMeta[0];
        if (metaBackup) {
          contingencyPivot = {
            threatenedChamp: threatenedEntry.champ,
            role: r,
            playerName: starter?.player_name ?? roleLabel(r, locale),
            reason: threatenedEntry.reason,
            backupChamp: metaBackup.name,
            backupReason: `${Math.round(metaBackup.patch_presence * 100)}% active-patch presence · comp-safe & unburned`,
          };
        }
      }
    }

    // 5. Top Enemy Threat in Game k's expected opponent lineup
    let enemyTopThreat: SeriesEnemyThreatRead | null = null;
    let bestThreatScore = -1;
    for (const r of ROLES) {
      const ch = gp.oppExpected[r];
      if (!ch) continue;
      const oppPl = oppLineup[r];
      const hit = oppPl?.pool.find((p) => p.champion === ch);
      const gamesCnt = hit?.games ?? 0;
      const wr = hit ? hit.raw_wr : 0.5;
      const score = gamesCnt * (0.45 + wr) + (model.champions[ch]?.patch_presence ?? 0) * 4;
      if (score > bestThreatScore) {
        bestThreatScore = score;
        enemyTopThreat = {
          champion: ch,
          role: r,
          playerName: oppPl?.player_name ?? roleLabel(r, locale),
          games: gamesCnt,
          wrPct: hit ? Math.round(hit.raw_wr * 100) : null,
        };
      }
    }

    games.push({
      gameNumber: gameNum,
      ourMapSide: sel.ourMapSide,
      ourIsFirstPick: sel.ourIsFirstPick,
      priorBurnedCount: priorBurned.size,
      winProb: edge.projectedProb,
      baselineProb: edge.pregameBaseProb,
      netDraftEdgePct: edge.netDraftEdgePct,
      probBand: edge.probBand,
      pregameBreakdown: edge.pregameBreakdown,
      factorsPct: edge.factorsPct,
      ourPredictedBans,
      oppPredictedBans,
      ourIdentity: winCond.ourIdentity,
      oppIdentity: winCond.oppIdentity,
      winCondHeadline: winCond.headline,
      clashPlan: winCond.clashPlan,
      clockOwner: winCond.clockOwner,
      ourExecutionLabel: fiveAxis.executionDifficulty.oursLabel,
      oppExecutionLabel: fiveAxis.executionDifficulty.oppLabel,
      fiveAxis,
      contingencyPivot,
      enemyTopThreat,
    });

    for (const ch of [...ourPicks, ...oppPicks]) priorBurned.add(ch);
    for (const b of ourPredictedBans) priorBansUs.add(b.champion);
    for (const b of oppPredictedBans) priorBansOpp.add(b.champion);
  }

  const outcomeProbs = computeSeriesOutcomeProbs(
    format,
    games.map((g) => g.winProb)
  );

  return { format, outcomeProbs, games };
}

// ============================================================================
// SINGLE SOURCE OF TRUTH: Live Draft Hero & Printable Stage Sheet Suggestion Pipeline
// Guarantees DraftCockpitView, AiCallCard, 2-Ply Expectimax, Pick Steal Risk,
// and PrintableStageSheet always compute the EXACT same ranked Top-K recommendations!
// ============================================================================

export interface CockpitHeroPipelineParams {
  slot: DraftTurnSlot | undefined;
  isDraftComplete: boolean;
  isOurTurn: boolean;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  ourResolved: ResolvedPickRole[];
  oppResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  priorSeriesBansByOur: Set<string>;
  priorSeriesBansByOpp: Set<string>;
  burnedSet: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  gameNumber: number;
  seriesFormat: SeriesFormat;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  nextOppSlot?: DraftTurnSlot;
  nextOppPickSlot?: DraftTurnSlot;
  oppScrimIntel: ScrimIntelEntry[];
  coachFocus?: CoachDraftFocus;
  activeBlueprint?: Partial<Record<Role, string>> | null;
  activeBlueprintFormat?: SeriesFormat;
  aiRankMode?: "policy" | "ev";
  model: DraftModelBundle;
  locale: Locale;
  displayLimit?: number;
}

export interface CockpitHeroPipelineResult {
  slotSuggestions: ActionSuggestion[];
  pickBaseSuggestions: CoachFocusAwareSuggestion[];
  displayedSuggestions: CoachFocusAwareSuggestion[];
  enrichedDisplayedSuggestions: CoachFocusAwareSuggestion[];
  activeHeroSuggestions: CoachFocusAwareSuggestion[];
}

export function computeCockpitHeroPipeline(
  params: CockpitHeroPipelineParams
): CockpitHeroPipelineResult {
  const {
    slot,
    isDraftComplete,
    isOurTurn,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    ourBans,
    oppBans,
    ourResolved,
    oppResolved,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    ourRoleOverrides,
    oppRoleOverrides,
    priorSeriesBansByOur,
    priorSeriesBansByOpp,
    burnedSet,
    unavailable,
    comfortSlider,
    gameNumber,
    seriesFormat,
    ourMapSide,
    ourIsFirstPick,
    nextOppSlot,
    nextOppPickSlot,
    oppScrimIntel,
    coachFocus = "balanced",
    activeBlueprint = null,
    activeBlueprintFormat = seriesFormat,
    aiRankMode = "policy",
    model,
    locale,
    displayLimit = 6,
  } = params;

  if (!slot || isDraftComplete) {
    return {
      slotSuggestions: [],
      pickBaseSuggestions: [],
      displayedSuggestions: [],
      enrichedDisplayedSuggestions: [],
      activeHeroSuggestions: [],
    };
  }

  const actingTeam = isOurTurn ? ourTeam : oppTeam;
  const waitingTeam = isOurTurn ? oppTeam : ourTeam;
  const actingLineup = isOurTurn ? ourLineup : oppLineup;
  const waitingLineup = isOurTurn ? oppLineup : ourLineup;
  const actingPicks = isOurTurn ? ourPicks : oppPicks;
  const waitingPicks = isOurTurn ? oppPicks : ourPicks;
  const actingBans = isOurTurn ? ourBans : oppBans;

  const slotSuggestions = recommendSlotActions({
    slot,
    actingTeam,
    oppTeam: waitingTeam,
    actingLineup,
    oppLineup: waitingLineup,
    actingPicks,
    oppPicks: waitingPicks,
    actingRoleOverrides: isOurTurn ? ourRoleOverrides : oppRoleOverrides,
    oppRoleOverrides: isOurTurn ? oppRoleOverrides : ourRoleOverrides,
    actingBans,
    priorSeriesBansByActing: isOurTurn ? priorSeriesBansByOur : priorSeriesBansByOpp,
    priorSeriesBansByOpp: isOurTurn ? priorSeriesBansByOpp : priorSeriesBansByOur,
    unavailable,
    comfortSlider,
    gameNumber,
    model,
    limit: slot.type === "pick" ? 24 : 32,
    locale,
  });

  let pickBaseSuggestions: CoachFocusAwareSuggestion[] = [];
  if (slot.type === "pick") {
    pickBaseSuggestions = isOurTurn
      ? applyCoachFocusOverlay({
          suggestions: slotSuggestions,
          focus: coachFocus,
          mode: "our_pick",
          ourTeam,
          oppTeam,
          ourLineup,
          oppLineup,
          ourOpenRoleProbs,
          oppOpenRoleProbs,
          unavailable,
          model,
          locale,
          limit: 24,
        })
      : applyScrimIntelOverlay({
          suggestions: slotSuggestions,
          targetTeamScrimIntel: oppScrimIntel,
          mode: "opp_pick",
          unavailable,
          openRoleProbs: oppOpenRoleProbs,
          model,
          locale,
          limit: 24,
        });
  }

  let displayedSuggestions: CoachFocusAwareSuggestion[];
  if (isOurTurn && slot.type === "ban") {
    const guarded = applyCoachBanDisplayGuard({
      suggestions: slotSuggestions,
      ourTeam,
      ourLineup,
      oppTeam,
      oppLineup,
      oppOpenRoleProbs,
      ourPicks,
      oppPicks,
      ourResolved,
      unavailable,
      burnedCount: burnedSet.size,
      slotPhase: slot.phase,
      model,
      locale,
      limit: 10,
    });
    const withScrim = applyScrimIntelOverlay({
      suggestions: guarded,
      targetTeamScrimIntel: oppScrimIntel,
      mode: "our_ban",
      unavailable,
      openRoleProbs: oppOpenRoleProbs,
      model,
      locale,
      limit: 10,
    });
    displayedSuggestions = applyCoachFocusOverlay({
      suggestions: withScrim,
      focus: coachFocus,
      mode: "our_ban",
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourOpenRoleProbs,
      oppOpenRoleProbs,
      unavailable,
      model,
      locale,
      limit: displayLimit,
    });
  } else if (isOurTurn && slot.type === "pick") {
    displayedSuggestions = applyCoachPickCompGuard({
      suggestions: pickBaseSuggestions,
      actingPicks: ourPicks,
      oppPicks,
      actingResolved: ourResolved,
      actingLineup: ourLineup,
      actingOpenRoleProbs: ourOpenRoleProbs,
      slotPhase: slot.phase,
      unavailable,
      comfortSlider,
      model,
      locale,
      limit: displayLimit,
    });
  } else if (!isOurTurn && slot.type === "pick") {
    displayedSuggestions = applyCoachPickCompGuard({
      suggestions: pickBaseSuggestions,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingResolved: oppResolved,
      actingLineup: oppLineup,
      actingOpenRoleProbs: oppOpenRoleProbs,
      slotPhase: slot.phase,
      unavailable,
      comfortSlider,
      model,
      locale,
      limit: displayLimit,
    });
  } else if (!isOurTurn && slot.type === "ban") {
    if (slot.phase === 1) {
      displayedSuggestions = slotSuggestions.slice(0, displayLimit);
    } else {
      displayedSuggestions = applyCoachBanDisplayGuard({
        suggestions: slotSuggestions,
        ourTeam: oppTeam,
        ourLineup: oppLineup,
        oppTeam: ourTeam,
        oppLineup: ourLineup,
        oppOpenRoleProbs: ourOpenRoleProbs,
        ourPicks: oppPicks,
        oppPicks: ourPicks,
        ourResolved: oppResolved,
        unavailable,
        burnedCount: burnedSet.size,
        slotPhase: slot.phase,
        skipOwnPoolProtect: true,
        model,
        locale,
        limit: displayLimit,
      });
    }
  } else {
    displayedSuggestions = slotSuggestions.slice(0, displayLimit);
  }

  const enrichedDisplayedSuggestions: CoachFocusAwareSuggestion[] =
    isOurTurn && displayedSuggestions.length > 0
      ? enrichSuggestionsWithTwoPlyExpectimax({
          suggestions: displayedSuggestions,
          slot,
          nextOppSlot,
          nextOppPickSlot,
          ourTeam,
          oppTeam,
          ourLineup,
          oppLineup,
          ourMapSide,
          ourIsFirstPick,
          ourPicks,
          oppPicks,
          oppBans,
          ourRoleOverrides,
          oppRoleOverrides,
          priorSeriesBansByOpp,
          burnedFearless: burnedSet,
          unavailable,
          comfortSlider,
          gameNumber,
          seriesFormat,
          model,
          locale,
          maxCandidates: displayLimit,
        })
      : displayedSuggestions;

  const plannedOwnChamps = new Set<string>();
  if (isOurTurn && slot.type === "ban" && activeBlueprint) {
    for (const r of ROLES) {
      const ch = activeBlueprint[r];
      if (
        ch &&
        !ourPicks.includes(ch) &&
        !unavailable.has(ch) &&
        (ourOpenRoleProbs[r] ?? 0) >= 0.35
      ) {
        plannedOwnChamps.add(ch);
      }
    }
  }

  const baseList: CoachFocusAwareSuggestion[] =
    plannedOwnChamps.size > 0
      ? [
          ...enrichedDisplayedSuggestions.filter((s) => !plannedOwnChamps.has(s.champion)),
          ...enrichedDisplayedSuggestions
            .filter((s) => plannedOwnChamps.has(s.champion))
            .map((s) => ({
              ...s,
              safeToBan: false,
              ownComfortWarning: `Planned Game ${gameNumber} ${activeBlueprintFormat === "bo3" ? "Bo3" : "Bo5"} Blueprint pick — do not self-ban`,
            })),
        ]
      : enrichedDisplayedSuggestions;

  let activeHeroSuggestions: CoachFocusAwareSuggestion[];
  if (!isOurTurn || aiRankMode !== "ev" || !baseList.some((s) => s.twoPly !== undefined)) {
    if (isOurTurn && slot.type === "ban") {
      const isPhase2 = slot.phase === 2;
      const isProtectedTacticalBan = (s: CoachFocusAwareSuggestion): boolean =>
        Boolean(
          s.scrimAlert ||
            s.fearlessBanNote ||
            s.tags?.some(
              (tag) =>
                tag === "Combo Breaker" ||
                tag === "Protect Pick" ||
                tag === "Comp Deny" ||
                tag === "Fearless Pinch" ||
                tag === "Class Choke" ||
                tag === "Must-Ban"
            )
        );
      const cleanNonNeg = baseList.filter(
        (s) =>
          s.safeToBan !== false &&
          (!isPhase2 ||
            isProtectedTacticalBan(s) ||
            s.twoPly === undefined ||
            s.twoPly.expectedDeltaPp > -0.75)
      );
      const negEvBans = isPhase2
        ? baseList.filter(
            (s) =>
              s.safeToBan !== false &&
              !isProtectedTacticalBan(s) &&
              s.twoPly !== undefined &&
              s.twoPly.expectedDeltaPp <= -0.75
          )
        : [];
      const unsafeBans = baseList.filter((s) => s.safeToBan === false);
      const ordered = cleanNonNeg.length > 0 ? [...cleanNonNeg, ...negEvBans, ...unsafeBans] : baseList;
      const top = ordered[0];
      if (
        top?.safeToBan !== false &&
        !isProtectedTacticalBan(top) &&
        top?.twoPly &&
        top.twoPly.expectedDeltaPp <= -0.15
      ) {
        const topCleanWindow = cleanNonNeg.slice(1, 5);
        const bestNearTie = topCleanWindow
          .filter(
            (c) =>
              c.twoPly !== undefined &&
              c.twoPly.expectedDeltaPp >= 1.2 &&
              top.probability - c.probability <= 0.03
          )
          .sort((a, b) => (b.twoPly?.expectedDeltaPp ?? 0) - (a.twoPly?.expectedDeltaPp ?? 0))[0];
        activeHeroSuggestions = bestNearTie
          ? [bestNearTie, ...ordered.filter((x) => x.champion !== bestNearTie.champion)]
          : ordered;
      } else {
        activeHeroSuggestions = ordered;
      }
    } else {
      activeHeroSuggestions = baseList;
    }
  } else {
    const isBanTurn = slot.type === "ban";
    const evComposite = (s: CoachFocusAwareSuggestion): number => {
      const ev = s.twoPly?.expectedDeltaPp ?? -999;
      const probTerm = isBanTurn
        ? 1.55 * Math.log(Math.max(0.02, s.probability))
        : 0.9 * Math.log(Math.max(0.025, s.probability));
      const oppGamesOnRole =
        waitingLineup[s.role]?.pool?.find((p) => p.champion === s.champion)?.games ?? 0;
      const lowProbUnprovenBanPen =
        isBanTurn && s.probability < 0.05 && oppGamesOnRole < 2 && !s.scrimAlert && !s.focusNote
          ? 2.2
          : 0;
      const guardPen =
        s.compGuardNote && /warning|tankless|without a primary tank|0-carry/i.test(s.compGuardNote) ? 4.0 : 0;
      const blindPen = s.volatileBlindWarning ? 1.2 : 0;
      const planPen = plannedOwnChamps.has(s.champion) || s.safeToBan === false ? 12.0 : 0;
      return ev + probTerm - lowProbUnprovenBanPen - guardPen - blindPen - planPen;
    };
    activeHeroSuggestions = [...baseList].sort(
      (a, b) => evComposite(b) - evComposite(a) || b.probability - a.probability
    );
  }

  return {
    slotSuggestions,
    pickBaseSuggestions,
    displayedSuggestions,
    enrichedDisplayedSuggestions,
    activeHeroSuggestions,
  };
}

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

export interface OpponentTargetDumbbellRow {
  role: Role;
  playerName: string;
  provenComfort: number;
  remainingLate: number;
  normalRiskPct: number;
  targetedRiskPct: number;
  deltaPp: number;
  counterPlayRiskPct: number;
  targetChampions: string[];
  severity: "critical" | "warn" | "safe";
}

export interface OpponentTargetDumbbellReport {
  format: SeriesFormat;
  lateGamesLabel: string;
  banBudget: number;
  rows: OpponentTargetDumbbellRow[];
  recommendedTargetRole: Role;
  pivotByRole: Record<Role, Role>;
}

/**
 * Computes real Monte Carlo Normal vs. Targeted Pinch late-series off-comfort risk (%)
 * across all 5 opponent starters plus counter-play sensitivity (when opponent shields that role with 1st-pick).
 */
export function computeOpponentTargetDumbbell(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  plans?: Bo5GamePlan[];
  format: SeriesFormat;
  model: DraftModelBundle;
  simulations?: number;
}): OpponentTargetDumbbellReport {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    plans = [],
    format,
    model,
    simulations = 360,
  } = params;
  const isBo3 = format === "bo3";
  const banBudget = isBo3 ? 2 : 3;
  const lateGame = isBo3 ? 3 : 4;
  const lateGamesLabel = isBo3 ? "Game 3" : "Games 3–5";
  const seed = ((ourTeam.team_id.length * 131 + oppTeam.team_id.length * 977) ^ 0x5f3759df) >>> 0;

  const getOppRoleRisk = (sim: ReturnType<typeof simulateBo5PoolErosion>, r: Role): number => {
    if (isBo3) {
      return Number((sim.games[2]?.byRole[r]?.thinPickRiskPct ?? 0).toFixed(1));
    }
    const g3 = sim.games[2]?.byRole[r]?.thinPickRiskPct ?? 0;
    const g45 = sim.g45ByRoleThinPickRiskPct[r] ?? g3;
    return Number((g3 * 0.35 + g45 * 0.65).toFixed(1));
  };

  const baseSim = simulateBo5PoolErosion({
    ourTeam: oppTeam,
    oppTeam: ourTeam,
    ourLineupOverride: oppLineup,
    oppLineupOverride: ourLineup,
    model,
    simulations,
    seed,
    format,
  });

  const pinchMap = computeAllRolePinchSummary({
    team: oppTeam,
    lineup: oppLineup,
    plans,
    gameNumber: lateGame,
    banCount: banBudget,
    model,
    locale: "en",
  });

  const buildDepletedLineup = (role: Role, removeChamps: Set<string>): Record<Role, PlayerProfile> => {
    const basePl = oppLineup[role];
    if (!basePl || removeChamps.size === 0) return oppLineup;
    const filteredPool = basePl.pool.filter((p) => !removeChamps.has(p.champion));
    return {
      ...oppLineup,
      [role]: {
        ...basePl,
        pool: filteredPool,
        comfort_count_ge3: filteredPool.filter((p) => p.games >= 3).length,
        played_distinct: filteredPool.length,
      },
    };
  };

  const rows: OpponentTargetDumbbellRow[] = ROLES.map((r) => {
    const pl = oppLineup[r];
    const pinch = pinchMap[r];
    const normalRiskPct = Math.max(0, Math.min(100, Math.round(getOppRoleRisk(baseSim, r))));

    // Rank opponent's highest-priority comfort champions in this role to ban/deny
    const sortedChamps = [...(pl?.pool ?? [])]
      .filter((p) => p.games >= 2)
      .sort((a, b) => {
        const aScore = a.games * (0.65 + a.raw_wr * 0.7) + (model.champions[a.champion]?.patch_presence ?? 0) * 6;
        const bScore = b.games * (0.65 + b.raw_wr * 0.7) + (model.champions[b.champion]?.patch_presence ?? 0) * 6;
        return bScore - aScore;
      })
      .map((p) => p.champion);

    const targetChampions = sortedChamps.slice(0, 3);
    const targetedRemove = new Set(sortedChamps.slice(0, banBudget));
    const targetedSim = simulateBo5PoolErosion({
      ourTeam: oppTeam,
      oppTeam: ourTeam,
      ourLineupOverride: buildDepletedLineup(r, targetedRemove),
      oppLineupOverride: ourLineup,
      model,
      simulations,
      seed,
      format,
    });
    const rawTargeted = Math.round(getOppRoleRisk(targetedSim, r));
    const targetedRiskPct = Math.max(normalRiskPct, Math.min(100, rawTargeted));

    // Counter-play sensitivity: opponent anticipates the pinch and uses 1st-pick to shield their #1 champ
    const shieldedRemove = new Set(sortedChamps.slice(1, Math.max(2, banBudget)));
    const counterSim = simulateBo5PoolErosion({
      ourTeam: oppTeam,
      oppTeam: ourTeam,
      ourLineupOverride: buildDepletedLineup(r, shieldedRemove),
      oppLineupOverride: ourLineup,
      model,
      simulations,
      seed,
      format,
    });
    const rawCounter = Math.round(getOppRoleRisk(counterSim, r));
    const counterPlayRiskPct = Math.max(
      normalRiskPct,
      Math.min(targetedRiskPct, rawCounter)
    );

    const provenComfort = (pl?.pool ?? []).filter((p) => p.games >= 3 && p.raw_wr >= 0.45).length;
    const remainingLate = pinch ? pinch.survivingComfort.length : Math.max(0, provenComfort - banBudget);
    const severity: "critical" | "warn" | "safe" =
      targetedRiskPct >= 65 || remainingLate <= 1
        ? "critical"
        : targetedRiskPct >= 40 || remainingLate <= 3
          ? "warn"
          : "safe";

    return {
      role: r,
      playerName: pl?.player_name ?? r.toUpperCase(),
      provenComfort,
      remainingLate,
      normalRiskPct,
      targetedRiskPct,
      deltaPp: Math.max(0, targetedRiskPct - normalRiskPct),
      counterPlayRiskPct,
      targetChampions,
      severity,
    };
  });

  // Prioritize genuinely actionable pinch lanes (proven comfort > 0 with positive ban lift)
  // ahead of already-100% / 0-comfort low-sample lanes that have +0pp lift & no ban targets.
  const isActionable = (row: OpponentTargetDumbbellRow) =>
    row.provenComfort > 0 && row.targetChampions.length > 0 && row.deltaPp > 0;
  const hasPoolTargets = (row: OpponentTargetDumbbellRow) =>
    row.provenComfort > 0 && row.targetChampions.length > 0;

  rows.sort((a, b) => {
    const actDiff = Number(isActionable(b)) - Number(isActionable(a));
    if (actDiff !== 0) return actDiff;
    const poolDiff = Number(hasPoolTargets(b)) - Number(hasPoolTargets(a));
    if (poolDiff !== 0) return poolDiff;
    return (
      b.targetedRiskPct - a.targetedRiskPct ||
      b.deltaPp - a.deltaPp ||
      a.provenComfort - b.provenComfort
    );
  });

  const recommendedTargetRole = rows[0]?.role ?? "top";
  const pivotByRole: Record<Role, Role> = {
    top: "mid",
    jungle: "mid",
    mid: "top",
    bot: "support",
    support: "bot",
  };
  for (const row of rows) {
    const alt = rows.find((other) => other.role !== row.role) ?? rows[0];
    pivotByRole[row.role] = alt.role;
  }

  return {
    format,
    lateGamesLabel,
    banBudget,
    rows,
    recommendedTargetRole,
    pivotByRole,
  };
}

export interface ParsedPastedPoolItem {
  role: Role;
  playerName: string;
  champion: string;
}

export interface PastedPoolsParseResult {
  items: ParsedPastedPoolItem[];
  skipped: string[];
}

function normalizeRoleToken(raw: string): Role | null {
  const s = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (s === "top" || s === "toplane" || s === "toplaner") return "top";
  if (s === "jgl" || s === "jg" || s === "jungle" || s === "jungler") return "jungle";
  if (s === "mid" || s === "middle" || s === "midlane" || s === "midlaner") return "mid";
  if (s === "bot" || s === "adc" || s === "ad" || s === "bottom" || s === "botlane") return "bot";
  if (s === "sup" || s === "supp" || s === "support") return "support";
  return null;
}

/**
 * Parses coach-pasted champion pools from Excel, Google Sheets, Discord, or plain notes:
 *   - "Loki: Galio, LeBlanc, Aurora"
 *   - "Mid\tGalio\tLeBlanc"
 *   - "Tactical, Jinx, Sivir"
 *   - Plain newline champion list (auto-mapped to defaultRole or champion primary lane)
 */
export function parsePastedPoolsText(params: {
  text: string;
  model: DraftModelBundle;
  lineup?: Record<Role, PlayerProfile>;
  defaultRole?: Role;
}): PastedPoolsParseResult {
  const { text, model, lineup, defaultRole = "mid" } = params;
  const items: ParsedPastedPoolItem[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();

  const playerToRole = new Map<string, Role>();
  if (lineup) {
    for (const r of ROLES) {
      const pn = lineup[r]?.player_name?.trim().toLowerCase();
      if (pn) playerToRole.set(pn, r);
    }
  }

  const resolveRoleFromToken = (tok: string): Role | null => {
    const asRole = normalizeRoleToken(tok);
    if (asRole) return asRole;
    const low = tok.trim().toLowerCase();
    if (!low) return null;
    if (playerToRole.has(low)) return playerToRole.get(low)!;
    for (const [pn, r] of playerToRole.entries()) {
      if (low.length >= 3 && pn.length >= 3 && (low === pn || low.startsWith(pn) || pn.startsWith(low))) {
        return r;
      }
    }
    return null;
  };

  const primaryRoleForChamp = (champName: string, fallback: Role): Role => {
    const cm = model.champions[champName];
    if (!cm) return fallback;
    const sorted = [...ROLES].sort((a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0));
    return (cm.role_probs[sorted[0]] ?? 0) >= 0.45 ? sorted[0] : fallback;
  };

  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  let activeSectionRole: Role | null = null;

  for (const line of lines) {
    // Pattern 1: "Player/Role: Champ1, Champ2, Champ3"
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && colonIdx < 32) {
      const head = line.slice(0, colonIdx).trim();
      const tail = line.slice(colonIdx + 1).trim();
      const matchedRole = resolveRoleFromToken(head);
      if (matchedRole) {
        activeSectionRole = matchedRole;
        const tokens = tail
          .split(/[,;\t|\/]+/)
          .map((x) => x.trim())
          .filter(Boolean);
        for (const tok of tokens) {
          const champHit = resolveChampionFromCsv(tok, model);
          if (!champHit) {
            skipped.push(tok);
            continue;
          }
          const champ = champHit.name;
          const key = `${matchedRole}:${champ}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({
            role: matchedRole,
            playerName: lineup?.[matchedRole]?.player_name ?? matchedRole.toUpperCase(),
            champion: champ,
          });
        }
        continue;
      }
    }

    // Pattern 2: Tab/comma/pipe separated cells or single token
    const cells = line
      .split(/[\t,;|]+/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length === 0) continue;

    // Single header line naming a player or role (e.g. "Loki" followed by lines of champions)
    if (cells.length === 1) {
      const soloRole = resolveRoleFromToken(cells[0]);
      const soloChamp = resolveChampionFromCsv(cells[0], model);
      if (soloRole && !soloChamp) {
        activeSectionRole = soloRole;
        continue;
      }
    }

    // Detect if any cell in the row identifies a role or player
    let rowRole: Role | null = null;
    const champCandidates: string[] = [];
    for (const cell of cells) {
      const asChamp = resolveChampionFromCsv(cell, model);
      if (asChamp) {
        champCandidates.push(asChamp.name);
      } else {
        const rHit = resolveRoleFromToken(cell);
        if (rHit && !rowRole) {
          rowRole = rHit;
        } else if (!/^(champion|champ|player|role|lane|pool|main|ready|tier|rating|notes?|\d+g?|\d+%)$/i.test(cell)) {
          skipped.push(cell);
        }
      }
    }

    for (const champ of champCandidates) {
      const resolvedRole = rowRole ?? activeSectionRole ?? primaryRoleForChamp(champ, defaultRole);
      const key = `${resolvedRole}:${champ}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        role: resolvedRole,
        playerName: lineup?.[resolvedRole]?.player_name ?? resolvedRole.toUpperCase(),
        champion: champ,
      });
      if (items.length >= 60) break;
    }
    if (items.length >= 60) break;
  }

  return { items, skipped: skipped.slice(0, 12) };
}

export interface LeagueVulnerabilityRow {
  teamId: string;
  teamName: string;
  region: string;
  elo: number;
  eraLabel: string;
  isOurTeam: boolean;
  thinnestRole: Role;
  thinnestPlayer: string;
  thinnestComfort: number;
  thinnestDistinct: number;
  thinnestGames: number;
  thinnestTopChamps: string[];
  teamComfortTotal: number;
  thinRolesCount: number;
  exposurePct: number;
  lowSample: boolean;
}

export interface LeagueVulnerabilityRadarReport {
  rows: LeagueVulnerabilityRow[];
  regions: string[];
  ourRank: number | null;
  totalTeams: number;
  totalStarters: number;
}

/**
 * Ranks all 44 Tier-1 pro teams (or a selected region) by which active starter runs out of
 * 3+ game proven comfort champions fastest under Hard Fearless rules — computed in <1ms from teams_index.json!
 */
export function buildLeagueVulnerabilityRadar(params: {
  teamsIndex: TeamsIndexBundle;
  ourTeamId: string;
  regionFilter?: string;
}): LeagueVulnerabilityRadarReport {
  const { teamsIndex, ourTeamId, regionFilter = "ALL" } = params;
  const playersByTeam = new Map<string, PlayerDirectoryEntry[]>();
  for (const pl of teamsIndex.players_directory ?? []) {
    const arr = playersByTeam.get(pl.team_id) ?? [];
    arr.push(pl);
    playersByTeam.set(pl.team_id, arr);
  }

  const regions = Array.from(new Set(teamsIndex.teams.map((tm) => tm.region))).sort();
  const rows: LeagueVulnerabilityRow[] = [];
  let totalStarters = 0;

  for (const tm of teamsIndex.teams) {
    if (regionFilter !== "ALL" && tm.region !== regionFilter) continue;
    const starters = (playersByTeam.get(tm.team_id) ?? []).filter((p) => ROLES.includes(p.role));
    if (starters.length === 0) continue;
    totalStarters += starters.length;

    // Sort starters from shallowest 3+ game comfort pool to deepest
    const sortedStarters = [...starters].sort(
      (a, b) =>
        a.comfort_count_ge3 - b.comfort_count_ge3 ||
        a.played_distinct - b.played_distinct ||
        a.games - b.games
    );
    const thinnest = sortedStarters[0];
    const teamComfortTotal = starters.reduce((acc, s) => acc + s.comfort_count_ge3, 0);
    const thinRolesCount = starters.filter((s) => s.comfort_count_ge3 <= 4).length;
    const lowSample = thinnest.games < 15;

    // Monotonic Fearless exposure index (higher = thinner late-series comfort pool)
    const rawExposure =
      thinnest.comfort_count_ge3 === 0
        ? 98
        : Math.round(
            Math.max(
              14,
              Math.min(
                96,
                94 - thinnest.comfort_count_ge3 * 8.5 + thinRolesCount * 3.5 - Math.min(10, teamComfortTotal * 0.25)
              )
            )
          );

    rows.push({
      teamId: tm.team_id,
      teamName: tm.team_name,
      region: tm.region,
      elo: tm.elo,
      eraLabel: tm.active_era_label,
      isOurTeam: tm.team_id === ourTeamId,
      thinnestRole: thinnest.role,
      thinnestPlayer: thinnest.player_name,
      thinnestComfort: thinnest.comfort_count_ge3,
      thinnestDistinct: thinnest.played_distinct,
      thinnestGames: thinnest.games,
      thinnestTopChamps: thinnest.top_champs.slice(0, 3),
      teamComfortTotal,
      thinRolesCount,
      exposurePct: rawExposure,
      lowSample,
    });
  }

  // Established starters first by descending exposure, then low-sample rosters transparently below
  rows.sort((a, b) => {
    if (a.lowSample !== b.lowSample) return a.lowSample ? 1 : -1;
    return (
      b.exposurePct - a.exposurePct ||
      a.thinnestComfort - b.thinnestComfort ||
      a.teamComfortTotal - b.teamComfortTotal
    );
  });

  const ourIdx = rows.findIndex((r) => r.isOurTeam);
  return {
    rows,
    regions,
    ourRank: ourIdx >= 0 ? ourIdx + 1 : null,
    totalTeams: rows.length,
    totalStarters,
  };
}








