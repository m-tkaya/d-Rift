import type { CoachNote } from "./coach-notes";
import {
  AA_BUFF_ENCHANTERS,
  AOE_WOMBO_PAYOFFS,
  BALL_DELIVERY_PARTNERS,
  evaluateBotSupDuo,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  HARD_CC_ENGAGE_SUPS,
  HYPER_CARRY_BOTS,
  KNOCKUP_ENABLERS,
  MELEE_CHAMPS,
  OBJECTIVE_ZONE_CONTROLLERS,
  PEEL_WARDEN_SUPS,
  POKE_PUSH_SUPS,
  PRIMARY_INITIATORS,
  type CompSynergyComparison,
  type CompSynergySideSummary,
} from "./comp-synergy";
import type { CoachGuardedSuggestion, ResolvedPickRole } from "./draft-engine";
import { evalRoleScopedRosterFit, recommendSlotActions, ROLES } from "./draft-engine";
import { roleLabel } from "./i18n";
import { trAccusative, trGenitive } from "./tr-grammar";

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
  TeamDossier,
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
    window.localStorage.setItem(SCRIM_STORAGE_KEY, JSON.stringify(entries.slice(0, 40)));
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
    locale,
    limit = 6,
  } = params;

  if (targetTeamScrimIntel.length === 0) {
    return suggestions.slice(0, limit);
  }

  const isTr = locale === "tr";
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
    entry.threat === "must_ban"
      ? isTr
        ? "Scrim Tehdit · Banla"
        : "Scrim Intel · Must-Ban"
      : isTr
        ? "Scrim / SoloQ Radarı"
        : "Scrim / SoloQ Watch";

  const reasonFor = (entry: ScrimIntelEntry) => {
    const notePart = entry.note ? ` — "${entry.note}"` : "";
    if (mode === "our_ban") {
      return isTr
        ? `Koç Scrim Uyarısı: ${entry.playerName} (${roleLabel(entry.role, locale)}) ${entry.champion} çalıştı${notePart}`
        : `Coach Scrim Intel: ${entry.playerName} (${entry.role.toUpperCase()}) flagged on ${entry.champion}${notePart}`;
    }
    return isTr
      ? `Scrim cebi: ${entry.playerName} (${roleLabel(entry.role, locale)}) bunu açabilir${notePart}`
      : `Scrim pocket read: ${entry.playerName} (${entry.role.toUpperCase()}) may pull out ${entry.champion}${notePart}`;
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
          label: isTr ? "Scrim İstihbaratı" : "Scrim Intel",
          value: isMust ? 1.85 : 0.75,
        },
      ],
      safeToBan: mode === "our_ban" ? true : undefined,
      scrimAlert: alert,
    });
  }

  // Keep clean priority order:
  // 1) Non-own-comfort must_ban scrim threats first,
  // 2) Then non-own-comfort recommendations sorted by boosted score,
  // 3) Demoted own-comfort bans always stay at the bottom.
  merged.sort((a, b) => {
    const aOwn = a.ownComfortWarning ? 1 : 0;
    const bOwn = b.ownComfortWarning ? 1 : 0;
    if (aOwn !== bOwn) return aOwn - bOwn;

    const aMust = a.scrimAlert?.threat === "must_ban" ? 1 : 0;
    const bMust = b.scrimAlert?.threat === "must_ban" ? 1 : 0;
    if (aMust !== bMust) return bMust - aMust;

    return b.score - a.score;
  });

  return merged.slice(0, limit);
}

// ============================================================================
// 2. 1-CLICK 1v1 LANE MATCHUP & EARLY PRIO READ (Live Draft Board)
// ============================================================================

export interface LanePlayerPoolSnap {
  playerName: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number | null;
  hotStreak: boolean;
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
    playerName: player.player_name,
    games: hit?.games ?? 0,
    wins: hit?.wins ?? 0,
    wrPct: hit ? Math.round(hit.raw_wr * 100) : 0,
    avgGd14: hit?.avg_gd14 ?? null,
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
  model: DraftModelBundle;
  locale: Locale;
}): LaneMatchupRead[] {
  const { ourResolved, oppResolved, ourLineup, oppLineup, model, locale } = params;
  const isTr = locale === "tr";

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

  return ROLES.map((role) => {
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
    let verdictBadge = isTr ? "Dengeli" : "Skill / Even";
    const weOutscale =
      Boolean(
        directPro &&
          directPro.games >= 3 &&
          directPro.avgGd14 !== null &&
          directPro.avgGd14 <= -120 &&
          directPro.eloEdgePp >= 3.5
      );
    const oppOutscales =
      Boolean(
        directPro &&
          directPro.games >= 3 &&
          directPro.avgGd14 !== null &&
          directPro.avgGd14 >= 120 &&
          directPro.eloEdgePp <= -3.5
      );

    if (ourChamp && oppChamp) {
      const gd = directPro?.avgGd14 ?? null;
      if (weOutscale && directPro && gd !== null) {
        verdictTone = "even";
        verdictBadge = isTr
          ? `Ölçeklenir (${gd}g · +${directPro.eloEdgePp}p)`
          : `Outscales (${gd}g · +${directPro.eloEdgePp}pp)`;
      } else if (oppOutscales && directPro && gd !== null) {
        verdictTone = "even";
        verdictBadge = isTr
          ? `Erken +${gd}g · Rakip Ölç.`
          : `Early +${gd}g · Opp Scales`;
      } else if (directPro && directPro.games >= 3 && gd !== null && Math.abs(gd) >= 160) {
        verdictTone = gd > 0 ? "our" : "opp";
        verdictBadge = `${gd > 0 ? "+" : ""}${gd}g @14`;
      } else if (directPro && directPro.games >= 3 && Math.abs(directPro.eloEdgePp) >= 3.5) {
        verdictTone = directPro.eloEdgePp > 0 ? "our" : "opp";
        verdictBadge = `${directPro.eloEdgePp > 0 ? "+" : ""}${directPro.eloEdgePp}pp`;
      } else if (earlyPrioAdvantage === "ours") {
        verdictTone = "our";
        verdictBadge = isTr ? "Erken Prio ↑" : "Early Prio ↑";
      } else if (earlyPrioAdvantage === "opp") {
        verdictTone = "opp";
        verdictBadge = isTr ? "Rakip Prio ↓" : "Opp Prio ↓";
      }
    } else if (ourChamp || oppChamp) {
      verdictBadge = isTr ? "Bekleniyor" : "Pending";
    }

    let summaryLine = "";
    let objectiveNote = "";

    if (ourChamp && oppChamp) {
      if (directPro && directPro.games >= 3) {
        const gdStr =
          directPro.avgGd14 !== null
            ? `${directPro.avgGd14 >= 0 ? "+" : ""}${directPro.avgGd14}g`
            : "n/a";
        const edgeStr = `${directPro.eloEdgePp >= 0 ? "+" : ""}${directPro.eloEdgePp}pp`;
        const lowNNote =
          directPro.games < 8
            ? isTr
              ? " · Düşük örneklem"
              : " · Low sample"
            : "";
        if (weOutscale) {
          summaryLine = isTr
            ? `Pro H2H (${directPro.games} maç${lowNNote}): ${ourChamp}, ${oppChamp} karşısında erken koridoru geride geçer (${gdStr} @14) ancak geç oyunda ölçeklenip kazanır (${edgeStr} Elo-düzeltmeli fark).`
            : `Pro H2H (${directPro.games} games${lowNNote}): ${ourChamp} concedes early lane vs ${oppChamp} (${gdStr} @14) but outscales to win (${edgeStr} Elo-adjusted edge).`;
        } else if (oppOutscales) {
          summaryLine = isTr
            ? `Pro H2H (${directPro.games} maç${lowNNote}): ${ourChamp} erken koridorda öne geçer (${gdStr} @14) ama ${oppChamp} geç oyunda ölçeklenir (${edgeStr} Elo-düzeltmeli fark).`
            : `Pro H2H (${directPro.games} games${lowNNote}): ${ourChamp} wins early lane (${gdStr} @14) but ${oppChamp} outscales in game outcome (${edgeStr} Elo-adjusted edge).`;
        } else {
          summaryLine = isTr
            ? `Pro H2H (${directPro.games} maç${lowNNote}): ${ourChamp}, ${oppChamp} karşısında 14. dk'da ortalama ${gdStr} (${edgeStr} Elo-düzeltmeli fark).`
            : `Pro H2H (${directPro.games} games${lowNNote}): ${ourChamp} averages ${gdStr} at 14m vs ${oppChamp} (${edgeStr} Elo-adjusted edge).`;
        }
      } else {
        summaryLine = isTr
          ? `${ourChamp} vs ${oppChamp} için 3+ pro maç verisi yok — şampiyon erken itme (${ourEarlyPrio}/3 vs ${oppEarlyPrio}/3) ve ölçeklenme (${ourScaling}/3 vs ${oppScaling}/3) profiline göre değerlendiriliyor.`
          : `No 3+ game direct pro sample for ${ourChamp} vs ${oppChamp} — reading lane from early prio (${ourEarlyPrio}/3 vs ${oppEarlyPrio}/3) and scaling (${ourScaling}/3 vs ${oppScaling}/3).`;
      }

      const timingTargetEn =
        role === "top" || role === "mid" || role === "jungle"
          ? "2:55 Scuttle & 8:00 Voidgrubs"
          : "2:55 Bot Scuttle & First Dragon";
      const timingTargetTr =
        role === "top" || role === "mid" || role === "jungle"
          ? "2:55 Yengeç ve 8:00 Voidgrubs"
          : "2:55 Alt Yengeç ve İlk Ejder";

      if (earlyPrioAdvantage === "ours") {
        objectiveNote = isTr
          ? `İlk dalga üstünlüğü sende — ${timingTargetTr} için nehire ilk hareket hakkı ${ourChamp} tarafında.`
          : `Wave-shove priority favors you — ${ourChamp} gets first move to ${timingTargetEn}.`;
      } else if (earlyPrioAdvantage === "opp") {
        objectiveNote = isTr
          ? `Erken koridor itmesi rakipte (${oppChamp}) — ${timingTargetTr} öncesi ormancı koruması veya çapraz takas planla${ourScaling > oppScaling ? "; geç oyunda sen daha güçlü ölçekleniyorsun" : ""}.`
          : `${oppChamp} holds early lane push — plan jungle cover or cross-map trade around ${timingTargetEn}${ourScaling > oppScaling ? "; you outscale after 25m" : ""}.`;
      } else if (ourScaling > oppScaling) {
        objectiveNote = isTr
          ? `Erken koridor dengeli; ${ourChamp} geç oyunda daha iyi ölçeklendiği için risksiz farm takası senin lehine.`
          : `Early lane is even — trading farm cleanly favors ${ourChamp}'s stronger late-game scaling.`;
      } else if (oppScaling > ourScaling) {
        objectiveNote = isTr
          ? `Erken koridor dengeli ama ${oppChamp} geç oyunda büyüyor — ilk 14 dakikada plaka ve tempo baskısı kur.`
          : `Early lane is even, but ${oppChamp} outscales — press plates and skirmish tempo before 14m.`;
      } else {
        objectiveNote = isTr
          ? `${timingTargetTr} önceliği 2v2 ormancı desteğine ve yetenek eşleşmesine bağlı.`
          : `Priority for ${timingTargetEn} hinges on jungle proximity and skill execution.`;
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
      summaryLine,
      objectiveNote,
    };
  });
}

// ============================================================================
// 3. COMPOSITION WIN-CONDITION ("KAZANMA ŞARTI") CLASH ENGINE ($0 deterministic)
// ============================================================================

export type CompIdentityKey =
  | "early_snowball"
  | "hard_dive"
  | "front_to_back_scale"
  | "poke_siege"
  | "split_131"
  | "pick_tempo"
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

function classifySideIdentity(
  picks: string[],
  model: DraftModelBundle,
  locale: Locale
): TeamCompIdentity {
  const isTr = locale === "tr";
  const entries = picks
    .map((ch) => model.champions[ch])
    .filter((x): x is ChampionModelEntry => Boolean(x));

  const n = Math.max(1, entries.length);
  const avgEarly = entries.reduce((a, c) => a + c.early_prio, 0) / n;
  const avgScaling = entries.reduce((a, c) => a + c.scaling, 0) / n;
  const avgEngage = entries.reduce((a, c) => a + c.engage, 0) / n;
  const avgFrontline = entries.reduce((a, c) => a + c.frontline, 0) / n;
  const avgPoke = entries.reduce((a, c) => a + c.range_poke, 0) / n;

  const archCounts: Record<string, number> = {};
  for (const c of entries) {
    archCounts[c.archetype] = (archCounts[c.archetype] ?? 0) + 1;
  }

  let key: CompIdentityKey = "balanced_skirmish";
  if (entries.length === 0) {
    key = "balanced_skirmish";
  } else if ((archCounts.poke_siege ?? 0) >= 2 || avgPoke >= 2.2) {
    key = "poke_siege";
  } else if ((archCounts.split_131 ?? 0) >= 2 && avgFrontline < 1.5) {
    key = "split_131";
  } else if (avgEarly >= 2.25 && avgEarly - avgScaling >= 0.45) {
    key = "early_snowball";
  } else if ((archCounts.dive ?? 0) >= 2 || (avgEngage >= 1.9 && avgEarly >= 1.9)) {
    key = "hard_dive";
  } else if (
    (archCounts.front_to_back ?? 0) >= 2 ||
    (avgScaling >= 2.15 && avgFrontline >= 1.35)
  ) {
    key = "front_to_back_scale";
  } else if ((archCounts.pick_catch ?? 0) >= 2) {
    key = "pick_tempo";
  } else if (avgScaling - avgEarly >= 0.45) {
    key = "front_to_back_scale";
  }

  const labelMap: Record<CompIdentityKey, { en: string; tr: string; spikeEn: string; spikeTr: string }> = {
    early_snowball: {
      en: "Early Snowball & Tempo",
      tr: "Erken Kartopu & Tempo",
      spikeEn: "0–20m Spike",
      spikeTr: "0–20dk Zirve",
    },
    hard_dive: {
      en: "Hard Dive & Engage",
      tr: "Sert Dalış & Savaş Başlatma",
      spikeEn: "14–26m Spike",
      spikeTr: "14–26dk Zirve",
    },
    front_to_back_scale: {
      en: "5v5 Front-to-Back Scaling",
      tr: "5v5 Geç Oyun Takım Savaşı",
      spikeEn: "25m+ Scaling",
      spikeTr: "25dk+ Ölçeklenme",
    },
    poke_siege: {
      en: "Poke & Objective Siege",
      tr: "Dürtme & Hedef Kuşatması",
      spikeEn: "2-Item Siege",
      spikeTr: "2 Eşya Kuşatma",
    },
    split_131: {
      en: "1-3-1 Side-Lane Pressure",
      tr: "1-3-1 Yan Koridor Baskısı",
      spikeEn: "20m+ Side-Lane",
      spikeTr: "20dk+ Yan Koridor",
    },
    pick_tempo: {
      en: "Vision Pick & Catch",
      tr: "Görüş Tuzağı & Yakalama",
      spikeEn: "14–25m Picks",
      spikeTr: "14–25dk Yakalama",
    },
    balanced_skirmish: {
      en: "Balanced 2v2 Skirmish",
      tr: "Dengeli 2v2 Çatışma",
      spikeEn: "All-Phase",
      spikeTr: "Dengeli Tempo",
    },
  };

  const info = labelMap[key];
  return {
    key,
    label: isTr ? info.tr : info.en,
    spikeWindow: isTr ? info.spikeTr : info.spikeEn,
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
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale: Locale;
}): CompWinConditionRead {
  const { ourPicks, oppPicks, ourTeam, oppTeam, model, locale } = params;
  const isTr = locale === "tr";
  const ourIdentity = classifySideIdentity(ourPicks, model, locale);
  const oppIdentity = classifySideIdentity(oppPicks, model, locale);

  const ready = ourPicks.length >= 2 && oppPicks.length >= 2;
  const ourLateScore = ourIdentity.avgScaling - ourIdentity.avgEarly * 0.35;
  const oppLateScore = oppIdentity.avgScaling - oppIdentity.avgEarly * 0.35;
  const lateDiff = ourLateScore - oppLateScore;

  const clockOwner: "ours" | "opp" | "even" =
    !ready ? "even" : lateDiff >= 0.3 ? "ours" : lateDiff <= -0.3 ? "opp" : "even";

  const callouts: CompWinConditionRead["callouts"] = [];

  if (ready) {
    const engageGap = ourIdentity.avgEngage - oppIdentity.avgEngage;
    if (engageGap >= 0.55) {
      callouts.push({
        label: isTr ? "Savaş Başlatma Üstünlüğü" : "Engage Advantage",
        tone: "positive",
      });
    } else if (engageGap <= -0.55) {
      callouts.push({
        label: isTr ? "Rakip Sert Başlatır — Konum Koru" : "Opp Engage Threat",
        tone: "warning",
      });
    }

    const frontGap = ourIdentity.avgFrontline - oppIdentity.avgFrontline;
    if (ourPicks.length >= 3 && ourIdentity.avgFrontline < 0.85) {
      callouts.push({
        label: isTr ? "Zayıf Ön Hat Riski" : "Thin Frontline Risk",
        tone: "warning",
      });
    } else if (frontGap >= 0.55) {
      callouts.push({
        label: isTr ? "Daha Sağlam Ön Hat" : "Stronger Frontline",
        tone: "positive",
      });
    }

    if (ourPicks.length >= 4) {
      const adCount = ourPicks.filter((c) => model.champions[c]?.damage === "AD").length;
      const apCount = ourPicks.filter((c) => model.champions[c]?.damage === "AP").length;
      if (adCount >= 4) {
        callouts.push({
          label: isTr ? "4+ AD — Zırh Yığma Riski" : "4+ AD — Armor Stack Risk",
          tone: "warning",
        });
      } else if (apCount >= 4 && adCount === 0) {
        callouts.push({
          label: isTr ? "Ağır AP — MR Yığma Riski" : "Heavy AP — MR Stack Risk",
          tone: "warning",
        });
      }
    }

    if (ourIdentity.avgPoke - oppIdentity.avgPoke >= 0.65) {
      callouts.push({
        label: isTr ? "Menzil / Dürtme Üstünlüğü" : "Range / Siege Edge",
        tone: "positive",
      });
    }
  }

  let headline = "";
  let clashPlan = "";
  const oppName = oppTeam?.team_name ?? (isTr ? "Rakip" : "Opponent");
  const ourName = ourTeam?.team_name ?? (isTr ? "Biz" : "We");

  if (!ready) {
    headline = isTr
      ? "Kazanma Şartı: İki takım 2+ şampiyon kilitlediğinde aktif olur"
      : "Win Condition: Activates once both sides lock 2+ champions";
    clashPlan = isTr
      ? "Seçimler kilitlendikçe erken kartopu mu yoksa 5v5 geç oyun ölçeklenmesi mi kazanır otomatik hesaplanır."
      : "As picks lock in, d-Rift classifies both comps' win conditions and identifies who owns the late-game clock.";
  } else if (clockOwner === "opp") {
    headline = isTr
      ? `Zaman ${trGenitive(oppName)} lehine — 25. dakikadan önce haritayı açmalısın`
      : `Clock favors ${oppName} — build a lead before 25 minutes`;
    clashPlan = isTr
      ? `${ourIdentity.label} ile ilk 20 dakikada 8:00 Voidgrubs, kule plakaları ve nehir çatışmalarından kartopu üret; ${oppName} (${oppIdentity.label}) 3 eşyaya ulaşırsa düz 5v5'te avantajı alır.`
      : `Press early tempo with ${ourIdentity.label} through 8:00 Voidgrubs, plates, and river skirmishes; letting ${oppName} (${oppIdentity.label}) reach 3 items hands them 5v5 fights.`;
  } else if (clockOwner === "ours") {
    headline = isTr
      ? `Geç oyun saati ${trGenitive(ourName)} lehine — erken kanamayı durdur, 5v5'e taşı`
      : `Late-game clock is yours — stabilize early and win 25m+ fights`;
    clashPlan = isTr
      ? `${oppName} (${oppIdentity.label}) erken baskıyla oyunu kırmak zorunda. 0–14 dk gereksiz nehir kavgalarından kaçın; ${ourIdentity.label} 2–3. ejder sonrası tüm objektif savaşlarını domine eder.`
      : `${oppName} (${oppIdentity.label}) must snowball early. Avoid coin-flip 0–14m skirmishes and trade cross-map; your ${ourIdentity.label} takes over Baron and 3rd+ Dragon fights.`;
  } else if (ourIdentity.key === "poke_siege" && oppIdentity.key === "hard_dive") {
    headline = isTr
      ? "Menzil vs Sert Dalış — objektiflere 45 sn erken yerleş"
      : "Siege vs Hard Dive — claim river vision 45s before objectives";
    clashPlan = isTr
      ? "Objektif alanına rakip dalış açmadan önce yerleşip canlarını düşür; kanat görüşü (flank ward) kurulmadan geç girersen rakip dalış kazanır."
      : "Set up first and chunk enemy health bars before they can flank; face-checking late lets their hard dive collapse your backline.";
  } else if (ourIdentity.key === "hard_dive" && oppIdentity.key === "poke_siege") {
    headline = isTr
      ? "Dalış vs Kuşatma — yan kanat açısıyla savaşı zorla"
      : "Hard Dive vs Poke — force decisive flank engages before being poked out";
    clashPlan = isTr
      ? "Kule veya ejder önünde bekleyip dürtülme; Teleport / yan kanat açısıyla tek seferde rakip taşıyıcıların üstüne kapat."
      : "Do not stall in choke points and eat poke; commit immediately off flank wards or TP angles onto their immobile carries.";
  } else {
    headline = isTr
      ? `Eşit zaman eğrisi — 2v2 sinerji ve 3. Ejder / Baron kurulumu belirler`
      : `Even scaling clock — execution around 2v2 skirmishes & Baron setup decides`;
    clashPlan = isTr
      ? `${ourIdentity.label} vs ${oppIdentity.label}: İki taraf da benzer zaman penceresinde güçlü; koridor itme önceliği (prio) ve ilk görüş kurulumu objektifleri kazandırır.`
      : `${ourIdentity.label} vs ${oppIdentity.label}: Both comps spike on a similar timeline — lane push priority and first river setup will swing objectives.`;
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
 * Formats a concise Turkish/English brief bullet for PrepBrief when Scrim Intel entries exist.
 */
export function summarizeScrimIntelLine(
  entries: ScrimIntelEntry[],
  oppTeamName: string,
  locale: Locale
): { headline: string; detail: string } | null {
  if (entries.length === 0) return null;
  const isTr = locale === "tr";
  const sorted = [...entries].sort((a, b) =>
    a.threat === b.threat ? 0 : a.threat === "must_ban" ? -1 : 1
  );
  const top = sorted[0];
  const rest = sorted.slice(1, 3);

  const headline = isTr
    ? `Scrim İstihbaratı: ${trGenitive(top.playerName)} ${trAccusative(top.champion)} ${top.threat === "must_ban" ? "mutlaka banla" : "radarda tut"}${rest.length > 0 ? ` (+${rest.length} uyarı)` : ""}`
    : `Scrim Intel: ${top.threat === "must_ban" ? "Must-ban" : "Watch"} ${top.playerName}'s ${top.champion}${rest.length > 0 ? ` (+${rest.length} more)` : ""}`;

  const parts = sorted.slice(0, 3).map((e) => {
    const badge =
      e.threat === "must_ban"
        ? isTr
          ? "MUTLAK BAN"
          : "MUST-BAN"
        : isTr
          ? "RADAR"
          : "WATCH";
    return `${e.playerName} (${roleLabel(e.role, locale)}) — ${e.champion} [${badge}]${e.note ? `: ${e.note}` : ""}`;
  });

  const detail = isTr
    ? `${oppTeamName} için koçun eklediği özel scrim/SoloQ okumaları canlı draft ban önerilerine ve Sahne Kâğıdına otomatik işlenir: ${parts.join(" · ")}.`
    : `Coach-entered scrim/SoloQ reads for ${oppTeamName} automatically boost Live Draft ban calls and sync to the Stage Sheet: ${parts.join(" · ")}.`;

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
 * Uses strictly symmetric Elo + 2026 Side/Order logistic priors blended via Empirical Bayes
 * (prior strength m = 12 games) with both teams' real GRID `side_order_matrix` splits.
 * Guarantees mathematical symmetry: P_us(side, fp) + P_opp(!side, !fp) === 1.0000.
 */
export function solve2026RoFsMinimax(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  gameNumber: number;
  selector: "us" | "opp";
  model: DraftModelBundle;
  locale: Locale;
}): RoFsMinimaxSolution {
  const { ourTeam, oppTeam, gameNumber, selector, model, locale } = params;
  const isTr = locale === "tr";
  const w = model.logistic_weights;
  const eloDiff400 = (ourTeam.elo - oppTeam.elo) / 400.0;
  const fpGameFactor = gameNumber >= 3 ? 0.65 : 1.0;

  type CellKey = "blue_fp" | "blue_sp" | "red_fp" | "red_sp";
  const oppositeCell = (k: CellKey): CellKey => {
    if (k === "blue_fp") return "red_sp";
    if (k === "blue_sp") return "red_fp";
    if (k === "red_fp") return "blue_sp";
    return "blue_fp";
  };

  const cellConfig: Record<CellKey, { side: MapSide; fp: boolean }> = {
    blue_fp: { side: "blue", fp: true },
    blue_sp: { side: "blue", fp: false },
    red_fp: { side: "red", fp: true },
    red_sp: { side: "red", fp: false },
  };

  const fmtRec = (wins: number, games: number) => {
    if (games <= 0) return isTr ? "0m" : "0g";
    const pct = Math.round((wins / games) * 100);
    return isTr
      ? `${wins}G–${games - wins}M (%${pct})`
      : `${wins}W–${games - wins}L (${pct}%)`;
  };

  const priorStrength = 6;
  const maxTeamAdjLogit = 0.44;

  const terminalMatrix = {} as RoFsMinimaxSolution["terminalMatrix"];

  (["blue_fp", "blue_sp", "red_fp", "red_sp"] as const).forEach((key) => {
    const { side, fp } = cellConfig[key];
    const oppKey = oppositeCell(key);

    const baseLogit =
      w.elo_diff_400 * eloDiff400 +
      (side === "blue" ? 1 : -1) * w.map_side_blue +
      (fp ? 1 : -1) * w.first_pick_order * fpGameFactor;

    const ourCell = ourTeam.explorer.side_order_matrix[key] ?? { games: 0, wins: 0, wr: 0.5 };
    const oppCell = oppTeam.explorer.side_order_matrix[oppKey] ?? { games: 0, wins: 0, wr: 0.5 };

    // Team-specific empirical-Bayes excess vs their own overall win rate (strictly symmetric!)
    const ourOverallWr =
      ourTeam.macro.games > 0 ? ourTeam.macro.wins / ourTeam.macro.games : 0.5;
    const oppOverallWr =
      oppTeam.macro.games > 0 ? oppTeam.macro.wins / oppTeam.macro.games : 0.5;

    const ourShrunkDelta =
      ourCell.games > 0
        ? (ourCell.wins - ourCell.games * ourOverallWr) / (ourCell.games + priorStrength)
        : 0;
    const oppShrunkDelta =
      oppCell.games > 0
        ? (oppCell.wins - oppCell.games * oppOverallWr) / (oppCell.games + priorStrength)
        : 0;

    // Combine symmetrically: our cell outperformance minus opponent's corresponding cell outperformance
    const rawAdj = (ourShrunkDelta - oppShrunkDelta) * 2.6;
    const adjLogit = Math.max(-maxTeamAdjLogit, Math.min(maxTeamAdjLogit, rawAdj));
    const prob = 1 / (1 + Math.exp(-(baseLogit + adjLogit)));

    terminalMatrix[key] = {
      ourWinProb: Number(prob.toFixed(4)),
      ourRecord: fmtRec(ourCell.wins, ourCell.games),
      oppRecord: fmtRec(oppCell.wins, oppCell.games),
      ourGames: ourCell.games,
      oppGames: oppCell.games,
    };
  });

  const cellLabel = (side: MapSide, fp: boolean) => {
    if (isTr) {
      return `${side === "blue" ? "Mavi" : "Kırmızı"} + ${fp ? "1. Seçim" : "2. Seçim"}`;
    }
    return `${side === "blue" ? "Blue" : "Red"} + ${fp ? "1st Pick" : "2nd Pick"}`;
  };

  // Evaluate the 4 Stage-1 actions for the active selector
  // Each Stage-1 choice leaves the responder with 2 Stage-2 options; responder chooses worst-case for selector!
  const specs: Array<{
    choiceId: RoFsChoiceId;
    stage1Axis: "map_side" | "pick_order";
    choiceLabelEn: string;
    choiceLabelTr: string;
    optA: { ourCell: CellKey; respLabelEn: string; respLabelTr: string };
    optB: { ourCell: CellKey; respLabelEn: string; respLabelTr: string };
  }> =
    selector === "us"
      ? [
          {
            choiceId: "blue_map",
            stage1Axis: "map_side",
            choiceLabelEn: "Claim Blue Map Side",
            choiceLabelTr: "Mavi Tarafı Seç",
            optA: { ourCell: "blue_sp", respLabelEn: "Opp takes 1st Pick (Red+FP)", respLabelTr: "Rakip 1. Seçimi alır (Kırmızı+FP)" },
            optB: { ourCell: "blue_fp", respLabelEn: "Opp takes 2nd Pick (Red+SP)", respLabelTr: "Rakip 2. Seçimi alır (Kırmızı+SP)" },
          },
          {
            choiceId: "first_pick",
            stage1Axis: "pick_order",
            choiceLabelEn: "Claim 1st Pick (FP1)",
            choiceLabelTr: "1. Seçim Sırasını Al (FP1)",
            optA: { ourCell: "red_fp", respLabelEn: "Opp takes Blue Side (Blue+SP)", respLabelTr: "Rakip Mavi Tarafı alır (Mavi+SP)" },
            optB: { ourCell: "blue_fp", respLabelEn: "Opp takes Red Side (Red+SP)", respLabelTr: "Rakip Kırmızı Tarafı alır (Kırmızı+SP)" },
          },
          {
            choiceId: "second_pick",
            stage1Axis: "pick_order",
            choiceLabelEn: "Claim 2nd Pick (SP5 Counter)",
            choiceLabelTr: "2. Seçimi Al (SP5 Counter)",
            optA: { ourCell: "red_sp", respLabelEn: "Opp takes Blue Side (Blue+FP)", respLabelTr: "Rakip Mavi Tarafı alır (Mavi+FP)" },
            optB: { ourCell: "blue_sp", respLabelEn: "Opp takes Red Side (Red+FP)", respLabelTr: "Rakip Kırmızı Tarafı alır (Kırmızı+FP)" },
          },
          {
            choiceId: "red_map",
            stage1Axis: "map_side",
            choiceLabelEn: "Claim Red Map Side",
            choiceLabelTr: "Kırmızı Tarafı Seç",
            optA: { ourCell: "red_sp", respLabelEn: "Opp takes 1st Pick (Blue+FP)", respLabelTr: "Rakip 1. Seçimi alır (Mavi+FP)" },
            optB: { ourCell: "red_fp", respLabelEn: "Opp takes 2nd Pick (Blue+SP)", respLabelTr: "Rakip 2. Seçimi alır (Mavi+SP)" },
          },
        ]
      : [
          // Opponent holds Stage-1 selection; we get Stage-2 response!
          // Here "choiceId" represents Opponent's Stage-1 pick, and we maximize OUR win prob in Stage-2!
          {
            choiceId: "blue_map",
            stage1Axis: "map_side",
            choiceLabelEn: `${oppTeam.team_name} claims Blue Side`,
            choiceLabelTr: `${oppTeam.team_name} Mavi Tarafı Alırsa`,
            optA: { ourCell: "red_fp", respLabelEn: "You counter with 1st Pick (Red+FP)", respLabelTr: "Sen 1. Seçimi al (Kırmızı+FP)" },
            optB: { ourCell: "red_sp", respLabelEn: "You counter with 2nd Pick (Red+SP)", respLabelTr: "Sen 2. Seçimi al (Kırmızı+SP)" },
          },
          {
            choiceId: "first_pick",
            stage1Axis: "pick_order",
            choiceLabelEn: `${oppTeam.team_name} claims 1st Pick (FP1)`,
            choiceLabelTr: `${oppTeam.team_name} 1. Seçimi Alırsa (FP1)`,
            optA: { ourCell: "blue_sp", respLabelEn: "You counter with Blue Side (Blue+SP)", respLabelTr: "Sen Mavi Tarafı al (Mavi+SP)" },
            optB: { ourCell: "red_sp", respLabelEn: "You counter with Red Side (Red+SP)", respLabelTr: "Sen Kırmızı Tarafı al (Kırmızı+SP)" },
          },
          {
            choiceId: "second_pick",
            stage1Axis: "pick_order",
            choiceLabelEn: `${oppTeam.team_name} claims 2nd Pick (SP5)`,
            choiceLabelTr: `${oppTeam.team_name} 2. Seçimi Alırsa (SP5)`,
            optA: { ourCell: "blue_fp", respLabelEn: "You counter with Blue Side (Blue+FP)", respLabelTr: "Sen Mavi Tarafı al (Mavi+FP)" },
            optB: { ourCell: "red_fp", respLabelEn: "You counter with Red Side (Red+FP)", respLabelTr: "Sen Kırmızı Tarafı al (Kırmızı+FP)" },
          },
          {
            choiceId: "red_map",
            stage1Axis: "map_side",
            choiceLabelEn: `${oppTeam.team_name} claims Red Side`,
            choiceLabelTr: `${oppTeam.team_name} Kırmızı Tarafı Alırsa`,
            optA: { ourCell: "blue_fp", respLabelEn: "You counter with 1st Pick (Blue+FP)", respLabelTr: "Sen 1. Seçimi al (Mavi+FP)" },
            optB: { ourCell: "blue_sp", respLabelEn: "You counter with 2nd Pick (Blue+SP)", respLabelTr: "Sen 2. Seçimi al (Mavi+SP)" },
          },
        ];

  const branches: RoFsMinimaxBranch[] = specs.map((sp) => {
    const pA = terminalMatrix[sp.optA.ourCell].ourWinProb;
    const pB = terminalMatrix[sp.optB.ourCell].ourWinProb;

    // When WE select Stage-1, opponent rationally picks whichever option MINIMIZES ourWinProb.
    // When OPP selects Stage-1, WE rationally pick whichever option MAXIMIZES ourWinProb!
    const chosen =
      selector === "us" ? (pA <= pB ? sp.optA : sp.optB) : pA >= pB ? sp.optA : sp.optB;
    const alt = chosen === sp.optA ? sp.optB : sp.optA;
    const chosenTerm = terminalMatrix[chosen.ourCell];
    const altTerm = terminalMatrix[alt.ourCell];
    const cfg = cellConfig[chosen.ourCell];

    return {
      choiceId: sp.choiceId,
      choiceLabel: isTr ? sp.choiceLabelTr : sp.choiceLabelEn,
      stage1Axis: sp.stage1Axis,
      oppCounterLabel: isTr ? chosen.respLabelTr : chosen.respLabelEn,
      resultingOurSide: cfg.side,
      resultingOurIsFp: cfg.fp,
      resultingCellLabel: cellLabel(cfg.side, cfg.fp),
      ourMinimaxProb: chosenTerm.ourWinProb,
      ourBestCaseProb:
        selector === "us"
          ? Math.max(chosenTerm.ourWinProb, altTerm.ourWinProb)
          : chosenTerm.ourWinProb,
      ourEmpiricalRecord: chosenTerm.ourRecord,
      oppEmpiricalRecord: chosenTerm.oppRecord,
      isOptimal: false,
    };
  });

  // Sort:
  // If WE are Stage-1 selector: highest ourMinimaxProb is best for us!
  // If OPP is Stage-1 selector: opponent rationally chooses the branch with LOWEST ourMinimaxProb (highest for opp)!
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
      ? isTr
        ? `Minimax En İyi Hamle: ${recommended.choiceLabel} (Taban %${recPct})`
        : `Minimax Optimal Call: ${recommended.choiceLabel} (${recPct}% floor)`
      : isTr
        ? `Beklenen Rakip Seçimi: ${recommended.choiceLabel} → ${recommended.oppCounterLabel}`
        : `Expected Opp Call: ${recommended.choiceLabel} → ${recommended.oppCounterLabel}`;

  const summaryRationale =
    selector === "us"
      ? isTr
        ? `"${recommended.choiceLabel}" dediğinde ${recommended.oppCounterLabel} ile sonuç ${recommended.resultingCellLabel} olur (senin kaydın: ${recommended.ourEmpiricalRecord}, rakip: ${recommended.oppEmpiricalRecord}) — ikinci en iyi seçenekten +${gapPp} puan daha yüksek garanti taban.`
        : `"${recommended.choiceLabel}" yields ${recommended.resultingCellLabel} after rational response (${recommended.oppCounterLabel}; your split ${recommended.ourEmpiricalRecord}, opp ${recommended.oppEmpiricalRecord}) — +${gapPp}pp higher worst-case floor than #2.`
      : isTr
        ? `Rasyonel olarak ${oppTeam.team_name} senin tavanını %${recPct} seviyesinde tutan seçeneği alır; 2. aşamada "${recommended.oppCounterLabel}" yanıtı en güçlü savunmadır (${recommended.resultingCellLabel}).`
        : `Rationally ${oppTeam.team_name} minimizes your ceiling to ${recPct}%; responding with "${recommended.oppCounterLabel}" locks in your strongest Stage-2 defense (${recommended.resultingCellLabel}).`;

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
  locale: Locale = "en"
): DraftToMacroCausalReport {
  const isTr = locale === "tr";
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
          text: isTr
            ? `Voidgrubs ${grubsDeltaPp >= 0 ? "+" : ""}${grubsDeltaPp}p (%${grubsPct})`
            : `Grubs ${grubsDeltaPp >= 0 ? "+" : ""}${grubsDeltaPp}pp (${grubsPct}%)`,
        },
        {
          abs: Math.abs(dragonDeltaPp),
          text: isTr
            ? `İlk Ejder ${dragonDeltaPp >= 0 ? "+" : ""}${dragonDeltaPp}p (%${dragonPct})`
            : `Drake ${dragonDeltaPp >= 0 ? "+" : ""}${dragonDeltaPp}pp (${dragonPct}%)`,
        },
        {
          abs: Math.abs(startTopDeltaPp),
          text: isTr
            ? `Üst Başl. ${startTopDeltaPp >= 0 ? "+" : ""}${startTopDeltaPp}p (%${startTopPct})`
            : `Top Start ${startTopDeltaPp >= 0 ? "+" : ""}${startTopDeltaPp}pp (${startTopPct}%)`,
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
 * Builds the 4-card Season 16 Timestamped Early-Game Coach Whiteboard (0:55 -> 2:55 -> 3:30 -> 8:00).
 */
export function buildSeason16Whiteboard(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  locale: Locale;
}): WhiteboardTimestampCard[] {
  const { oppTeam, oppLineup, locale } = params;
  const isTr = locale === "tr";
  const m = oppTeam.macro;
  const jgName = oppLineup.jungle?.player_name ?? (isTr ? "Ormancı" : "Jungler");

  const startTop = m.jungle_start_top;
  const prefersTop = startTop.rate >= 0.5;
  const startPct = Math.round((prefersTop ? startTop.rate : 1 - startTop.rate) * 100);
  const startK = prefersTop ? startTop.k : startTop.n - startTop.k;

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

  return [
    {
      timeLabel: "0:55",
      title: isTr ? "İlk Kamp Başlangıcı" : "Opening Camp Start",
      headline: isTr
        ? `%${startPct} ${prefersTop ? "Üst" : "Alt"} Orman`
        : `${startPct}% ${prefersTop ? "Top" : "Bot"} Quadrant`,
      detail: isTr
        ? `${jgName} (${startK}/${startTop.n}m) genellikle ${prefersTop ? "üstten aşağı" : "alttan yukarı"} temizliyor.`
        : `${jgName} (${startK}/${startTop.n}g) clears ${prefersTop ? "top-to-bot" : "bot-to-top"} at camp spawn.`,
      tone: "blue",
    },
    {
      timeLabel: "2:55",
      title: isTr ? "Yengeç & İlk Kan" : "Scuttle & First Blood",
      headline: isTr ? `%${fbPct} İlk Kan Agresifliği` : `${fbPct}% First Blood Rate`,
      detail: isTr
        ? `Yengeç öncesi ${prefersTop ? "alt" : "üst"} nehirde görüş hazır tut; karşı orman pozisyonunu ping'le.`
        : `Prep ${prefersTop ? "bot" : "top"} river ward before 2:55 Scuttle spawn; track clear finish.`,
      tone: "amber",
    },
    {
      timeLabel: "3:30",
      title: isTr ? "Birincil İlk Gank" : "Primary First Gank",
      headline:
        m.first_gank_n >= 4
          ? isTr
            ? `${roleLabel(topGankLane, locale)} (%${Math.round(topGankShare * 100)})`
            : `${roleLabel(topGankLane, locale)} (${Math.round(topGankShare * 100)}%)`
          : isTr
            ? "Dengeli / Düşük n"
            : "Mixed / Low n",
      detail:
        m.first_gank_n >= 4
          ? isTr
            ? `İlk ganklerin %${Math.round(topGankShare * 100)}'i ${roleLabel(topGankLane, locale)} koridoruna (n=${m.first_gank_n}).`
            : `${Math.round(topGankShare * 100)}% of tracked first ganks target ${topGankLane.toUpperCase()} (n=${m.first_gank_n}).`
          : isTr
            ? "İlk gank dağılımı için daha fazla örneklem bekleniyor."
            : "Insufficient tracked first-gank sample for a single-lane call.",
      tone: "rose",
    },
    {
      timeLabel: "8:00",
      title: isTr ? "Voidgrubs vs Ejder" : "Voidgrubs vs Dragon",
      headline: isTr
        ? `Grubs %${grubsPct} · Ejder %${drakePct}`
        : `Grubs ${grubsPct}% · Drake ${drakePct}%`,
      detail: isTr
        ? `0–14 dk kule plakalarının %${Math.round(strongPlateShare * 100)}'i ${roleLabel(strongPlateLane, locale)} koridorunda toplanıyor.`
        : `${Math.round(strongPlateShare * 100)}% of 0–14m outer plates funnel into ${strongPlateLane.toUpperCase()}.`,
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
  ourLineup: Record<Role, PlayerProfile>;
  rofsMinimax: RoFsMinimaxSolution;
  locale: Locale;
}): StageRule[] {
  const { ourTeam, oppTeam, ourLineup, rofsMinimax, locale } = params;
  const isTr = locale === "tr";
  const rules: StageRule[] = [];

  const denial = oppTeam.how_to_win.find(
    (c) => c.type === "priority_denial" && c.champion && (c.when_burned_fallbacks?.length ?? 0) > 0
  );
  if (denial && denial.champion && denial.when_burned_fallbacks) {
    const fb = denial.when_burned_fallbacks
      .slice(0, 2)
      .map((f) => `${f.champion} (${f.games}g, ${Math.round(f.wr * 100)}%)`)
      .join(" / ");
    rules.push({
      id: `auto-denial-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: isTr
        ? `${oppTeam.team_name} için ${denial.champion} banlanır / yanarsa`
        : `${denial.champion} is banned or burned vs ${oppTeam.team_name}`,
      thenAction: isTr
        ? `${denial.player_name} yedek havuzuna hazır ol: ${fb}`
        : `Prep for ${denial.player_name}'s proven fallback: ${fb}`,
      createdAt: "GRID",
      auto: true,
    });
  }

  const protect = ourTeam.protect_our_picks[0];
  if (protect) {
    const ourPl = Object.values(ourLineup).find((p) => p.player_name === protect.player_name);
    const backup = ourPl?.pool.find((p) => p.champion !== protect.champion && p.games >= 2);
    rules.push({
      id: `auto-protect-${ourTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: isTr
        ? `${oppTeam.team_name} 1. fazda ${protect.champion} banlarsa (%${Math.round(protect.ban_against_rate * 100)} hedef ban)`
        : `${oppTeam.team_name} Phase-1 bans ${protect.champion} (${Math.round(protect.ban_against_rate * 100)}% target-ban)`,
      thenAction: backup
        ? isTr
          ? `${protect.player_name} için ${backup.champion} (${backup.wins}/${backup.games}m) rotasyonuna dön`
          : `Pivot ${protect.player_name} cleanly to ${backup.champion} (${backup.wins}/${backup.games}g)`
        : isTr
          ? `1. turda açık kalan S-tier yama önceliğini kap`
          : `Claim the highest open S-tier patch priority on Rotation 1`,
      createdAt: "GRID",
      auto: true,
    });
  }

  rules.push({
    id: `auto-rofs-${oppTeam.team_id}`,
    teamId: oppTeam.team_id,
    ifCondition: isTr
      ? `Mağlubiyet sonrası 2026 İlk Seçim hakkı bize geçerse`
      : `We hold 2026 First Selection after a loss`,
    thenAction: isTr
      ? `${rofsMinimax.recommended.choiceLabel} → ${rofsMinimax.recommended.resultingCellLabel} (%${(rofsMinimax.recommended.ourMinimaxProb * 100).toFixed(1)} Minimax tabanı)`
      : `${rofsMinimax.recommended.choiceLabel} → ${rofsMinimax.recommended.resultingCellLabel} (${(rofsMinimax.recommended.ourMinimaxProb * 100).toFixed(1)}% Minimax floor)`,
    createdAt: "GRID",
    auto: true,
  });

  return rules;
}

export interface CoachPackExport {
  schema: "d_rift_coach_pack_v1" | "draftedge_coach_pack_v1";
  exportedAt: string;
  ourTeamId: string;
  ourTeamName: string;
  oppTeamId: string;
  oppTeamName: string;
  bo5Plans: Bo5GamePlan[];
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
    if (!Array.isArray(parsed.bo5Plans) || parsed.bo5Plans.length !== 5) return null;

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

    const cleanPlans: Bo5GamePlan[] = [];
    for (let i = 0; i < 5; i++) {
      const gp = parsed.bo5Plans[i];
      if (!gp || typeof gp !== "object" || Array.isArray(gp)) return null;
      const gn = typeof gp.gameNumber === "number" && gp.gameNumber >= 1 && gp.gameNumber <= 5 ? gp.gameNumber : i + 1;
      cleanPlans.push({
        gameNumber: gn,
        ourPicks: sanitizeRolePickMap(gp.ourPicks),
        oppExpected: sanitizeRolePickMap(gp.oppExpected),
        notes: typeof gp.notes === "string" ? gp.notes.slice(0, 500) : "",
      });
    }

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
      bo5Plans: cleanPlans,
      scrimIntel: cleanScrim,
      coachNotes: cleanNotes,
      stageRules: cleanRules,
      poolOverrides: cleanPool,
    };
  } catch {
    return null;
  }
}

/**
 * Produces a concise, collision-free team label (e.g., "Cloud9", "LYON", "Liquid", "Vitality",
 * or full name if sibling orgs like "Karmine Corp" vs "Karmine Corp Blue" collide).
 */
export function shortTeamLabel(
  team: Pick<TeamDossier, "team_name"> | undefined,
  otherTeam: Pick<TeamDossier, "team_name"> | undefined,
  fallback: string
): string {
  const raw = team?.team_name?.trim();
  if (!raw) return fallback;
  const compact = (name: string): string => {
    const tokens = name.trim().split(/\s+/);
    if (tokens.length === 1) return tokens[0];
    if (tokens[0].toLowerCase() === "team" && tokens.length >= 2) {
      return tokens[1];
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
  redFlags: Array<{ side: "our" | "opp"; label: string }>;
  synergyAudit?: CompSynergyComparison;
  executionDifficulty: {
    ours: "low" | "medium" | "high";
    opp: "low" | "medium" | "high";
    oursLabel: string;
    oppLabel: string;
  };
  verdictTone: "our" | "opp" | "even";
  verdictHeadline: string;
}

function summarizeCompMetrics(picks: string[], model: DraftModelBundle) {
  const entries = picks
    .map((ch) => model.champions[ch])
    .filter((x): x is ChampionModelEntry => Boolean(x));
  const n = entries.length;
  const dmg: CompDamageCounts = { ad: 0, ap: 0, mix: 0, tank: 0 };
  let trueTanks = 0;
  let earlyOnly = 0;
  let lateOnly = 0;
  for (const c of entries) {
    if (c.damage === "AD") dmg.ad++;
    else if (c.damage === "AP") dmg.ap++;
    else if (c.damage === "MIX") dmg.mix++;
    else if (c.damage === "TANK") dmg.tank++;
    if (c.is_tank || c.damage === "TANK" || c.frontline >= 3) trueTanks++;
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
  const carryCount = dmg.ad + dmg.ap + dmg.mix;
  // A 0-carry 5-tank/support comp cannot scale into late-game teamfights like real hyper-carries!
  const rawScaling10 = scale10(sumScale, 15.0);
  const scaling10 = n >= 4 && carryCount === 0 ? Math.min(4.5, rawScaling10) : rawScaling10;

  return {
    n,
    dmg,
    trueTanks,
    carryCount,
    sumFront,
    sumWaveclear,
    sumTankShred,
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

function assessExecutionDifficulty(
  m: ReturnType<typeof summarizeCompMetrics>,
  locale: Locale
): { level: "low" | "medium" | "high"; label: string } {
  const isTr = locale === "tr";
  if (m.n < 3) {
    return { level: "medium", label: isTr ? "Değerlendiriliyor" : "Developing" };
  }
  const thinFront =
    m.n >= 4 ? (m.trueTanks === 0 && m.sumFront <= 3) || m.sumFront <= 2 : m.avgs.frontline < 0.7;
  const lowEngage = m.avgs.engage < 0.95;
  const mustSnowball = m.avgs.prio - m.avgs.scaling >= 0.65;
  const glassPoke = m.avgs.range >= 2.1 && m.avgs.peel < 1.1 && thinFront;

  const hardFlags = [thinFront, lowEngage, mustSnowball, glassPoke].filter(Boolean).length;
  if (hardFlags >= 2 || glassPoke) {
    return { level: "high", label: isTr ? "Yüksek Uygulama Zorluğu" : "High Execution" };
  }
  if (
    m.trueTanks >= 1 &&
    m.sumFront >= 5 &&
    m.avgs.engage >= 1.45 &&
    m.dmg.ad < 4 &&
    !(m.dmg.ap >= 4 && m.dmg.ad === 0)
  ) {
    return { level: "low", label: isTr ? "Güvenilir / Affedici" : "Forgiving / Reliable" };
  }
  return { level: "medium", label: isTr ? "Orta Zorluk" : "Standard Execution" };
}

/**
 * Deterministic 5-Axis Pro Comp Audit (Lane Prio, Frontline, Engage, Range/Poke, Scaling).
 * Strictly symmetric: `audit(A, B).axes[i].ourScore === audit(B, A).axes[i].oppScore`.
 */
export function computeFiveAxisCompAudit(params: {
  ourPicks: string[];
  oppPicks: string[];
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale: Locale;
}): FiveAxisCompAudit {
  const { ourPicks, oppPicks, ourTeam, oppTeam, model, locale } = params;
  const isTr = locale === "tr";
  const ours = summarizeCompMetrics(ourPicks, model);
  const opps = summarizeCompMetrics(oppPicks, model);
  const ready = ours.n >= 2 && opps.n >= 2;

  const axisDefs: Array<{ key: CompAxisKey; en: string; tr: string }> = [
    { key: "prio", en: "Lane Prio", tr: "Koridor Prio" },
    { key: "frontline", en: "Frontline", tr: "Ön Saf" },
    { key: "engage", en: "Engage", tr: "Başlatma" },
    { key: "range", en: "Range / Poke", tr: "Menzil" },
    { key: "scaling", en: "Scaling", tr: "Geç Oyun" },
  ];

  const axes: CompAxisScore[] = axisDefs.map(({ key, en, tr }) => {
    const ourScore = ours.scores[key];
    const oppScore = opps.scores[key];
    const delta = Number((ourScore - oppScore).toFixed(1));
    const winner: CompAxisScore["winner"] =
      !ready || Math.abs(delta) < 0.8 ? "even" : delta > 0 ? "ours" : "opp";
    return {
      key,
      label: isTr ? tr : en,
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
  const checkSideFlags = (
    side: "our" | "opp",
    self: ReturnType<typeof summarizeCompMetrics>,
    other: ReturnType<typeof summarizeCompMetrics>,
    teamLabel: string
  ) => {
    if (self.n >= 4 && self.carryCount === 0) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Taşıyıcı hasar yok (0 AD/AP) — savaşları bitirecek DPS eksik`
          : `${teamLabel}: Zero primary carries (0 AD/AP) — no sustained DPS`,
      });
    }
    if (self.n >= 4 && (self.sumFront <= 2 || (self.trueTanks === 0 && self.sumFront <= 3))) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Ön saf yok (facecheck riski)`
          : `${teamLabel}: Thin/zero frontline (facecheck risk)`,
      });
    }
    if (self.n >= 4 && self.avgs.engage < 0.9) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Düşük başlatma (objektif zorlamak zor)`
          : `${teamLabel}: Low hard engage (hard to force objectives)`,
      });
    }
    if (self.n >= 4 && self.sumWaveclear <= 4) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Düşük dalga temizliği (kuşatma / Baron savunması zor)`
          : `${teamLabel}: Weak waveclear (vulnerable to siege & Baron stalls)`,
      });
    }
    if (self.n >= 4 && other.trueTanks >= 2 && self.sumTankShred <= 4) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: ${other.trueTanks} tanka karşı tank eritme (DPS) eksik`
          : `${teamLabel}: Low tank-shred DPS into ${other.trueTanks} enemy tanks`,
      });
    }
    if (self.n >= 4 && self.earlyOnly >= 2 && self.lateOnly >= 2) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Tempo kimlik çatışması (erken düşen + geç stack)`
          : `${teamLabel}: Tempo identity clash (early cliff + late stackers)`,
      });
    }
    const rangeGap = Number((other.scores.range - self.scores.range).toFixed(1));
    if (self.n >= 3 && other.n >= 3 && rangeGap >= 2.2) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Menzil dezavantajı — yan kanattan girmeli`
          : `${teamLabel}: Out-ranged vs poke — must flank`,
      });
    }
    const isFullAd =
      self.carryCount > 0 &&
      ((self.n >= 4 && self.dmg.ad >= 4) ||
        (self.n >= 5 && self.dmg.ad >= 1 && self.dmg.ap === 0 && self.dmg.mix === 0) ||
        (self.n === 4 && self.dmg.ad >= 3 && self.dmg.ap === 0 && self.dmg.mix === 0));
    const isFullAp =
      self.carryCount > 0 &&
      ((self.n >= 4 && self.dmg.ap >= 4) ||
        (self.n >= 5 && self.dmg.ap >= 1 && self.dmg.ad === 0 && self.dmg.mix === 0) ||
        (self.n === 4 && self.dmg.ap >= 3 && self.dmg.ad === 0 && self.dmg.mix === 0));
    if (isFullAd) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Full AD (0 AP) — rakip zırh yığar`
          : `${teamLabel}: Full AD (0 AP) — enemy stacks armor`,
      });
    } else if (isFullAp) {
      redFlags.push({
        side,
        label: isTr
          ? `${teamLabel}: Ağır AP (0 AD) — rakip MR yığar`
          : `${teamLabel}: Heavy AP (0 AD) — enemy stacks MR`,
      });
    }
  };

  const ourName = shortTeamLabel(ourTeam, oppTeam, isTr ? "Biz" : "Us");
  const oppName = shortTeamLabel(oppTeam, ourTeam, isTr ? "Rakip" : "Opp");
  checkSideFlags("our", ours, opps, ourName);
  checkSideFlags("opp", opps, ours, oppName);

  // Symmetric Bot-Sup 2v2 + Team-Sup + Core Mechanics Synergy Comparison
  const ourSyn = evaluateCompSynergySide(ourPicks, oppPicks, model, locale);
  const oppSyn = evaluateCompSynergySide(oppPicks, ourPicks, model, locale);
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

  const ourExec = assessExecutionDifficulty(ours, locale);
  const oppExec = assessExecutionDifficulty(opps, locale);

  const ourRedCount = redFlags.filter((f) => f.side === "our").length;
  const oppRedCount = redFlags.filter((f) => f.side === "opp").length;
  const netEdge = ourAxesWon - oppAxesWon + (oppRedCount - ourRedCount) * 0.6;

  let verdictTone: FiveAxisCompAudit["verdictTone"] = "even";
  let verdictHeadline = isTr
    ? "İki taraf 2+ seçim kilitlediğinde 5 eksenli denetim aktif olur."
    : "5-axis comp audit activates once both sides lock 2+ picks.";

  if (ready) {
    const ourWonNames = axes
      .filter((a) => a.winner === "ours")
      .map((a) => a.label)
      .slice(0, 2)
      .join(" & ");
    const oppWonNames = axes
      .filter((a) => a.winner === "opp")
      .map((a) => a.label)
      .slice(0, 2)
      .join(" & ");

    if (netEdge >= 0.8) {
      verdictTone = "our";
      verdictHeadline =
        ourAxesWon > oppAxesWon
          ? isTr
            ? `${ourTeam?.team_name ?? "Biz"} yapısal üstünlükte (${ourAxesWon}–${oppAxesWon} eksen${ourWonNames ? `: ${ourWonNames}` : ""})`
            : `${ourTeam?.team_name ?? "Our side"} holds cleaner draft structure (${ourAxesWon}–${oppAxesWon} axes${ourWonNames ? `: ${ourWonNames}` : ""})`
          : isTr
            ? `${ourTeam?.team_name ?? "Biz"} daha güvenli kurgu kurdu (${ourAxesWon}–${oppAxesWon} eksen, rakibin ${oppRedCount} yapısal riski var)`
            : `${ourTeam?.team_name ?? "Our side"} holds safer draft structure (${ourAxesWon}–${oppAxesWon} axes, opponent has ${oppRedCount} structural red flag${oppRedCount === 1 ? "" : "s"})`;
    } else if (netEdge <= -0.8) {
      verdictTone = "opp";
      verdictHeadline =
        oppAxesWon > ourAxesWon
          ? isTr
            ? `${oppTeam?.team_name ?? "Rakip"} daha dengeli kurgu kurdu (${oppAxesWon}–${ourAxesWon} eksen${oppWonNames ? `: ${oppWonNames}` : ""})`
            : `${oppTeam?.team_name ?? "Opponent"} holds cleaner draft structure (${oppAxesWon}–${ourAxesWon} axes${oppWonNames ? `: ${oppWonNames}` : ""})`
          : isTr
            ? `${oppTeam?.team_name ?? "Rakip"} daha güvenli kurgu kurdu (${oppAxesWon}–${ourAxesWon} eksen, bizim ${ourRedCount} yapısal riskimiz var)`
            : `${oppTeam?.team_name ?? "Opponent"} holds safer draft structure (${oppAxesWon}–${ourAxesWon} axes, we carry ${ourRedCount} structural red flag${ourRedCount === 1 ? "" : "s"})`;
    } else {
      verdictTone = "even";
      verdictHeadline = isTr
        ? `Dengeli 5 eksen (${ourAxesWon}–${oppAxesWon}) — sahada uygulama ve 2v2 sinerji belirler`
        : `Even 5-axis draft (${ourAxesWon}–${oppAxesWon}) — execution & objective setup decide`;
    }
  }

  return {
    ready,
    axes,
    ourAxesWon,
    oppAxesWon,
    evenAxes,
    ourDamage: ours.dmg,
    oppDamage: opps.dmg,
    redFlags,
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
  locale: Locale;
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
    locale,
  } = params;
  const isTr = locale === "tr";
  const ourSideStr =
    ourMapSide === "blue" ? (isTr ? "Mavi" : "Blue") : isTr ? "Kırmızı" : "Red";
  const oppSideStr =
    ourMapSide === "blue" ? (isTr ? "Kırmızı" : "Red") : isTr ? "Mavi" : "Blue";
  const ourOrderStr = ourIsFirstPick ? "FP" : "SP";
  const oppOrderStr = ourIsFirstPick ? "SP" : "FP";
  const ourShort = shortTeamLabel(ourTeam, oppTeam, isTr ? "Biz" : "Us");
  const oppShort = shortTeamLabel(oppTeam, ourTeam, isTr ? "Rakip" : "Opp");
  const picksLbl = isTr ? "Seçimler" : "Picks";
  const bansLbl = isTr ? "Yasaklar" : "Bans";

  const lines: string[] = [
    isTr
      ? `## d-Rift Maç ${gameNumber} Draft Karnesi — ${ourTeam.team_name} (${ourSideStr}/${ourOrderStr}) vs ${oppTeam.team_name} (${oppSideStr}/${oppOrderStr})`
      : `## d-Rift Game ${gameNumber} Post-Draft Review — ${ourTeam.team_name} (${ourSideStr}/${ourOrderStr}) vs ${oppTeam.team_name} (${oppSideStr}/${oppOrderStr})`,
    "",
    `- **${ourTeam.team_name} ${picksLbl}:** ${ourPicks.join(", ") || "—"} | **${bansLbl}:** ${ourBans.join(", ") || "—"}`,
    `- **${oppTeam.team_name} ${picksLbl}:** ${oppPicks.join(", ") || "—"} | **${bansLbl}:** ${oppBans.join(", ") || "—"}`,
    "",
    isTr ? "### 5 Eksenli Kompozisyon Denetimi" : "### 5-Axis Comp Audit",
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
    `- **${isTr ? "Uygulama Zorluğu" : "Execution"}:** ${ourShort} (${fiveAxis.executionDifficulty.oursLabel}) vs ${oppShort} (${fiveAxis.executionDifficulty.oppLabel})`,
    "",
    isTr ? "### Kazanma Şartı & Plan" : "### Win Condition & Game Plan",
    `- **${winCondition.ourIdentity.label}** (${winCondition.ourIdentity.spikeWindow}) vs **${winCondition.oppIdentity.label}** (${winCondition.oppIdentity.spikeWindow})`,
    `- ${winCondition.headline} — ${winCondition.clashPlan}`,
  ];

  if (fiveAxis.redFlags.length > 0) {
    lines.push("", isTr ? "### Yapısal Uyarılar" : "### Structural Red Flags");
    for (const rf of fiveAxis.redFlags) {
      lines.push(`- ⚠️ ${rf.label}`);
    }
  }

  const filledLanes = laneMatchups.filter((l) => l.ourChamp && l.oppChamp);
  if (filledLanes.length > 0) {
    lines.push("", isTr ? "### 1v1 Koridor Eşleşmeleri" : "### 1v1 Lane Matchups");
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

/** True if champion has >= 2 viable pro roles (prob >= 18%). */
export function isChampionFlex(champ: ChampionModelEntry): boolean {
  let count = 0;
  for (const r of ROLES) {
    if ((champ.role_probs[r] ?? 0) >= 0.18) count++;
  }
  return count >= 2;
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
      (roleFilter === "all" || c.role === roleFilter)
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

export type PoolTacticalBadge = "ban" | "priority" | "blind" | "flex" | "pocket" | "comfort";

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

  // Strictly role-scoped so a Bot Varus or Jungle Aatrox never bleeds onto Top lane!
  const oppDenialRoleChamps = new Set(
    oppTeam.how_to_win
      .filter((c) => c.type === "priority_denial" && c.champion)
      .map((c) => `${c.role}:${c.champion!}`)
  );
  const ourProtectRoleChamps = new Set(
    ourTeam.protect_our_picks.map((p) => `${p.role}:${p.champion}`)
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

      let autoBadge: PoolTacticalBadge = "comfort";
      if (
        side === "opp" &&
        (scrim?.threat === "must_ban" ||
          oppDenialRoleChamps.has(roleChampKey) ||
          (entry.games >= 4 && entry.raw_wr >= 0.72))
      ) {
        autoBadge = "ban";
      } else if (
        (side === "our" && ourProtectRoleChamps.has(roleChampKey)) ||
        (presence >= 0.3 && entry.games >= 3)
      ) {
        autoBadge = "priority";
      } else if (flex && entry.games >= 2) {
        autoBadge = "flex";
      } else if (entry.pocket_flex || (presence < 0.14 && entry.games >= 2 && entry.raw_wr >= 0.55)) {
        autoBadge = "pocket";
      } else if (blind && entry.games >= 2) {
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
  locale: Locale;
}): string {
  const { ourTeam, oppTeam, rows, locale } = params;
  const isTr = locale === "tr";
  const comfortWord = isTr ? "konfor" : "comfort";
  const lines = [
    isTr
      ? `# d-Rift 5 Koridor Havuz & Tier Panosu: ${ourTeam.team_name} vs ${oppTeam.team_name}`
      : `# d-Rift 5-Lane Champion Pool & Tier Sheet: ${ourTeam.team_name} vs ${oppTeam.team_name}`,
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
    const pctStr = isTr ? `%${c.wrPct}` : `${c.wrPct}%`;
    const rec = c.games > 0 ? `${c.wins}/${c.games} (${pctStr})` : "Scrim";
    return `${tag ? `${tag} ` : ""}${c.champion} ${rec}`.trim();
  };
  for (const r of rows) {
    lines.push(
      `### ${roleLabel(r.role, locale)} — ${r.ourPlayer.player_name} (${r.ourComfortCount} ${comfortWord}) vs ${r.oppPlayer.player_name} (${r.oppComfortCount} ${comfortWord})`
    );
    lines.push(`- **${ourTeam.team_name}:** ${r.ourChamps.slice(0, 6).map(fmtChip).join(" · ") || "—"}`);
    lines.push(`- **${oppTeam.team_name}:** ${r.oppChamps.slice(0, 6).map(fmtChip).join(" · ") || "—"}`);
    if (r.contestedChamps.length > 0) {
      lines.push(`- **${isTr ? "Ortak Çekişmeli" : "Contested"}:** ${r.contestedChamps.join(", ")}`);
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
  locale: Locale;
}): FearlessVaultEconomy {
  const { burnedFearless, unavailable, model, locale } = params;
  const isTr = locale === "tr";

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
    const role = primaryRoleOfChampion(model.champions[b.champion]);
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
    tr: string,
    predicate: (c: ChampionModelEntry) => boolean
  ): FearlessClassCounter => {
    const pool = allMeta.filter(predicate);
    const total = pool.length;
    const remaining = pool.filter((c) => !unavailable.has(c.name)).length;
    const unavailableCount = total - remaining;
    const lowThreshold = Math.max(2, Math.floor(total * 0.35));
    return {
      key,
      label: isTr ? tr : en,
      total,
      unavailableCount,
      remaining,
      isLow: total > 0 && remaining <= lowThreshold,
    };
  };

  const classes: FearlessClassCounter[] = [
    buildClass("frontline", "T1 Frontline", "T1 Ön Saf", (c) => c.frontline >= 2),
    buildClass("engage", "T1 Hard Engage", "T1 Sert Başlatma", (c) => c.engage >= 3),
    buildClass("marksman", "T1 Bot / ADC", "T1 Nişancı", (c) => (c.role_probs.bot ?? 0) >= 0.35),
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

const COMP_SHORT_LABELS: Record<CompIdentityKey, { en: string; tr: string }> = {
  early_snowball: { en: "Snowball", tr: "Erken Tempo" },
  hard_dive: { en: "Hard Dive", tr: "Sert Dalış" },
  front_to_back_scale: { en: "5v5 Scale", tr: "5v5 Ölçek" },
  poke_siege: { en: "Poke Siege", tr: "Dürtme" },
  split_131: { en: "1-3-1 Split", tr: "1-3-1" },
  pick_tempo: { en: "Pick Tempo", tr: "Yakalama" },
  balanced_skirmish: { en: "2v2 Skirmish", tr: "2v2 Çatışma" },
};

/**
 * Classifies each planned Bo5 game's Comp Identity (Dive / 5v5 Scale / Poke / Snowball)
 * and surfaces structural red flags (Thin Frontline, Low Engage, 4+ AD, Heavy AP).
 */
export function summarizeBo5GameComps(params: {
  plans: Bo5GamePlan[];
  model: DraftModelBundle;
  locale: Locale;
}): Bo5GameCompRead[] {
  const { plans, model, locale } = params;
  const isTr = locale === "tr";

  return plans.map((gp) => {
    const picks = ROLES.map((r) => gp.ourPicks[r]).filter((x): x is string => Boolean(x));
    const pickCount = picks.length;
    const identity = classifySideIdentity(picks, model, locale);
    const metrics = summarizeCompMetrics(picks, model);
    const ready = metrics.n >= 3;
    const warnings: Bo5GameCompRead["warnings"] = [];

    if (ready) {
      if (metrics.n >= 4 && metrics.carryCount === 0) {
        warnings.push({
          code: "zero_carry",
          label: isTr ? "0 Taşıyıcı" : "0 Carries",
        });
      }
      if (
        (metrics.n >= 4 && (metrics.sumFront <= 2 || (metrics.trueTanks === 0 && metrics.sumFront <= 3))) ||
        (metrics.n === 3 && metrics.sumFront <= 1)
      ) {
        warnings.push({
          code: "thin_front",
          label: isTr ? "Zayıf Ön Saf" : "Thin Front",
        });
      }
      if (metrics.avgs.engage < 0.9) {
        warnings.push({
          code: "low_engage",
          label: isTr ? "Düşük Başlatma" : "Low Engage",
        });
      }
      if (metrics.n >= 4 && metrics.sumWaveclear <= 4) {
        warnings.push({
          code: "low_waveclear",
          label: isTr ? "Zayıf Dalga" : "Low Clear",
        });
      }
      if (
        metrics.carryCount > 0 &&
        ((metrics.n >= 4 && metrics.dmg.ad >= 4 && metrics.dmg.ap === 0) ||
          (metrics.n >= 5 && metrics.dmg.ad >= 1 && metrics.dmg.ap === 0 && metrics.dmg.mix === 0))
      ) {
        warnings.push({
          code: "all_ad",
          label: "Full AD",
        });
      } else if (
        metrics.carryCount > 0 &&
        ((metrics.n >= 4 && metrics.dmg.ap >= 4 && metrics.dmg.ad === 0) ||
          (metrics.n >= 5 && metrics.dmg.ap >= 1 && metrics.dmg.ad === 0 && metrics.dmg.mix === 0))
      ) {
        warnings.push({
          code: "heavy_ap",
          label: isTr ? "Ağır AP" : "Heavy AP",
        });
      }
    }

    return {
      gameNumber: gp.gameNumber,
      ready,
      pickCount,
      identityKey: identity.key,
      shortLabel: isTr ? COMP_SHORT_LABELS[identity.key].tr : COMP_SHORT_LABELS[identity.key].en,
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
  locale: Locale;
}): RolePinchStressResult {
  const { team, lineup, plans, gameNumber, role, banCount = 3, model, locale } = params;
  const isTr = locale === "tr";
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

  const burnedPrior = pool.filter((p) => priorBurnSet.has(p.champion)).map((p) => p.champion);

  // Rank remaining unburned pool picks by real coaching ban threat:
  // Proven winning comfort picks first, then volume comfort, deprioritizing 0%-WR traps unless no threats remain.
  const banThreatScore = (p: (typeof pool)[number]): number => {
    const pres = model.champions[p.champion]?.patch_presence ?? 0;
    const isZeroWrTrap = p.games >= 2 && p.wins === 0;
    const winBonus = p.wins > 0 ? p.raw_wr * 3.0 + Math.min(3, p.wins) * 0.6 : 0;
    const volBonus = Math.min(8, p.games) * 0.45;
    return (isZeroWrTrap ? -5.0 : 0) + winBonus + volBonus + pres * 1.5;
  };
  const openPool = pool
    .filter((p) => !priorBurnSet.has(p.champion))
    .sort((a, b) => {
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

  const survivingComfort = remainingAfterPinch.filter((p) => p.games >= 3).map(toSnap);
  const survivingFallback = remainingAfterPinch.filter((p) => p.games < 3).map(toSnap);

  const severity: RolePinchStressResult["severity"] =
    survivingComfort.length === 0
      ? "broken"
      : survivingComfort.length === 1
        ? "strained"
        : "safe";

  const roleStr = roleLabel(role, locale);
  const trGameLoc = safeGame <= 2 ? `Maç ${safeGame}'de` : `Maç ${safeGame}'te`;
  let verdictLine = "";
  if (severity === "broken") {
    const fallbackClauseTr =
      survivingFallback.length > 0
        ? "1–2 maçlık yedeklere veya havuz dışı seçime zorlanıyor."
        : "elde kayıtlı yedek bile kalmıyor — tamamen havuz dışı seçime zorlanıyor.";
    const fallbackClauseEn =
      survivingFallback.length > 0
        ? "forced onto 1–2g fallbacks or off-pool."
        : "zero logged fallbacks remain — forced completely off-pool.";
    verdictLine = isTr
      ? `${trGameLoc} ${safeBans} ${roleStr} banı ${trGenitive(player.player_name)} tüm 3+ maç konfor havuzunu kurutuyor — ${fallbackClauseTr}`
      : `${safeBans} ${roleStr} bans in Game ${safeGame} exhaust all of ${player.player_name}'s 3+g comfort picks — ${fallbackClauseEn}`;
  } else if (severity === "strained") {
    verdictLine = isTr
      ? `${trGameLoc} ${safeBans} ${roleStr} banı sonrası ${player.player_name} için yalnızca 1 konfor seçim kalıyor (${survivingComfort[0].champion}) — 1. turda baskı/çalma hedefi.`
      : `${safeBans} ${roleStr} bans in Game ${safeGame} squeeze ${player.player_name} down to 1 comfort pick (${survivingComfort[0].champion}) — prime Rotation 1 deny/steal target.`;
  } else {
    verdictLine = isTr
      ? `${player.player_name} ${trGameLoc} ${safeBans} ${roleStr} banına dayanıklı: hâlâ ${survivingComfort.length} kanıtlı konfor şampiyonu açık.`
      : `${player.player_name} survives a ${safeBans}-ban ${roleStr} pinch in Game ${safeGame} with ${survivingComfort.length} proven comfort picks still open.`;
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
  locale: Locale;
}): Record<Role, RolePinchStressResult> {
  const out = {} as Record<Role, RolePinchStressResult>;
  for (const role of ROLES) {
    out[role] = simulateRolePinchStressTest({ ...params, role });
  }
  return out;
}

export function formatRolePinchDirective(result: RolePinchStressResult, locale: Locale): string {
  const targetedComfortBans = result.simulatedBans.filter((ban) => ban.games >= 3).length;
  const provenPicksLeft = result.survivingComfort.length;
  const role = roleLabel(result.role, locale);

  if (provenPicksLeft === 0 && targetedComfortBans === 0) {
    return locale === "tr"
      ? `${result.playerName} (${role}), Maç ${result.gameNumber}'e 3+ maçlık kanıtlı seçim kalmadan giriyor — hedef ban gerekmiyor.`
      : `${result.playerName} (${role}) enters Game ${result.gameNumber} with no proven 3+g picks left — no targeted bans needed.`;
  }

  if (provenPicksLeft === 0) {
    return locale === "tr"
      ? `${targetedComfortBans} hedef ban, ${result.playerName} (${role}) oyuncusunun Maç ${result.gameNumber}'e kadar 3+ maçlık kanıtlı havuzunu kapatıyor — 0 kanıtlı seçim kaldı.`
      : `${targetedComfortBans} targeted ${targetedComfortBans === 1 ? "ban closes" : "bans close"} ${result.playerName} (${role})'s proven 3+g pool by Game ${result.gameNumber} — 0 proven picks left.`;
  }

  return locale === "tr"
    ? `${targetedComfortBans} hedef ban sonrasında Maç ${result.gameNumber}'te ${result.playerName} (${role}) için ${provenPicksLeft} kanıtlı seçim kalıyor.`
    : `${targetedComfortBans} targeted ${targetedComfortBans === 1 ? "ban leaves" : "bans leave"} ${result.playerName} (${role}) with ${provenPicksLeft} proven ${provenPicksLeft === 1 ? "pick" : "picks"} by Game ${result.gameNumber}.`;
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
  locale: Locale;
}): DraftBranchComparison {
  const { branchA, branchB, schedule, locale } = params;
  const isTr = locale === "tr";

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
        champA: a || (isTr ? "Boş" : "Empty"),
        champB: b || (isTr ? "Boş" : "Empty"),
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
    const unit = isTr ? "p" : "pp";
    if (Math.abs(v) < 0.05) return `0.0${unit}`;
    return `${v > 0 ? "+" : ""}${v.toFixed(1)}${unit}`;
  };

  let summaryLine = "";
  if (identical) {
    summaryLine = isTr
      ? `${branchA.name} ve ${branchB.name} birebir aynı tahta durumunda.`
      : `${branchA.name} and ${branchB.name} are identical right now.`;
  } else if (orderFlipped) {
    const aOrder = branchA.ourIsFirstPick ? "FP" : "SP";
    const bOrder = branchB.ourIsFirstPick ? "FP" : "SP";
    summaryLine = isTr
      ? `Seçim sırası değişti (${aOrder} → ${bOrder})${firstDivergence ? ` · Tur ${firstDivergence.seq} ayrışması: ${firstDivergence.champA} → ${firstDivergence.champB}` : ""} (${fmtPp(probDeltaPp)}).`
      : `Pick order flipped (${aOrder} → ${bOrder})${firstDivergence ? ` · Turn ${firstDivergence.seq} differs: ${firstDivergence.champA} → ${firstDivergence.champB}` : ""} (${fmtPp(probDeltaPp)}).`;
  } else if (firstDivergence) {
    summaryLine = isTr
      ? `Tur ${firstDivergence.seq} (${firstDivergence.label}) ayrışması: ${firstDivergence.champA} → ${firstDivergence.champB} (${fmtPp(probDeltaPp)}).`
      : `Diverges at Turn ${firstDivergence.seq} (${firstDivergence.label}): ${firstDivergence.champA} → ${firstDivergence.champB} (${fmtPp(probDeltaPp)}).`;
  } else if (sideOrderChanged) {
    summaryLine = isTr
      ? `Aynı şampiyonlar, farklı harita tarafı (${fmtPp(probDeltaPp)}).`
      : `Same champions under different map side (${fmtPp(probDeltaPp)}).`;
  } else {
    summaryLine = isTr
      ? `Aynı seçimler, farklı Flex rolü veya model ayarı (${fmtPp(probDeltaPp)}).`
      : `Same moves, different Flex assignment or model weighting (${fmtPp(probDeltaPp)}).`;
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
 * (prefixes leading `=`, `+`, `-`, `@`, tab, or CR on non-numeric strings with `'`).
 */
export function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  let s = String(val);
  const isPureSignedNumber = /^-?\d+(\.\d+)?$/.test(s.trim());
  if (!isPureSignedNumber && /^[\t\r]*[=+\-@]/.test(s)) {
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
  const isTr = locale === "tr";
  const headers = isTr
    ? [
        "Oyuncu",
        "Takım",
        "Rol",
        "Lig",
        "Seviye",
        "Dönem",
        "Maç",
        "Galibiyet",
        "Kazanma %",
        "GD@14",
        "GPM",
        "Altın %",
        "CS/dk",
        "Kontrol Totemi/m",
        "Temizlenen Totem/dk",
        "Solo Öldürme/m",
        "Erken Ölüm (0-14dk)",
        "KP %",
        "KDA",
        "Görüş/dk",
        "İleri Pozisyon %",
        "Konfor (3+m)",
        "Farklı Şampiyon",
        "Ana Şampiyonlar",
      ]
    : [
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
        "Comfort (3+g)",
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
  const isTr = locale === "tr";
  const compReads = summarizeBo5GameComps({ plans, model, locale });
  const activeOur = ourLineup ?? ourTeam.active_lineup ?? {};
  const activeOpp = oppLineup ?? oppTeam.active_lineup ?? {};

  const headers = isTr
    ? [
        "Maç",
        "Koridor",
        `${ourTeam.team_name} Oyuncu`,
        `${ourTeam.team_name} Seçim`,
        `${oppTeam.team_name} Oyuncu`,
        `${oppTeam.team_name} Beklenen`,
        "Kompozisyon Kimliği",
        "Yapısal Kontrol",
      ]
    : [
        "Game",
        "Lane",
        `${ourTeam.team_name} Starter`,
        `${ourTeam.team_name} Pick`,
        `${oppTeam.team_name} Starter`,
        `${oppTeam.team_name} Expected`,
        "Comp Identity",
        "Structure Status",
      ];

  const rows: Array<Array<string | number>> = [];
  plans.forEach((gp, gi) => {
    const gc = compReads[gi];
    const compLabel = gc?.ready ? gc.fullLabel : isTr ? "Eksik (<3 seçim)" : "Incomplete (<3 picks)";
    const statusLabel = !gc?.ready
      ? "—"
      : gc.isBalanced
        ? isTr
          ? "Dengeli"
          : "Balanced"
        : gc.warnings.map((w) => w.label).join(" · ");

    for (const r of ROLES) {
      rows.push([
        isTr ? `Maç ${gp.gameNumber}` : `Game ${gp.gameNumber}`,
        roleLabel(r, locale),
        activeOur[r]?.player_name ?? "—",
        gp.ourPicks[r] ?? "",
        activeOpp[r]?.player_name ?? "—",
        gp.oppExpected[r] ?? "",
        compLabel,
        statusLabel,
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
  | "late_scaling";

export interface CoachFocusAwareSuggestion extends ScrimAwareSuggestion {
  focusNote?: string;
  compGuardNote?: string;
  compGuardWarning?: string;
  synergyBadges?: string[];
}

export function getCoachFocusLabel(focus: CoachDraftFocus, locale: Locale): string {
  const isTr = locale === "tr";
  switch (focus) {
    case "balanced":
      return isTr ? "Dengeli (Team DNA)" : "Balanced";
    case "pinch_top":
      return isTr ? "Üst Sıkıştır" : "Pinch TOP";
    case "pinch_jungle":
      return isTr ? "Orman Sıkıştır" : "Pinch JGL";
    case "pinch_mid":
      return isTr ? "Orta Sıkıştır" : "Pinch MID";
    case "pinch_bot":
      return isTr ? "ADC Sıkıştır" : "Pinch ADC";
    case "pinch_support":
      return isTr ? "Destek Sıkıştır" : "Pinch SUP";
    case "early_tempo":
      return isTr ? "Erken Tempo" : "Early Tempo";
    case "late_scaling":
      return isTr ? "Geç Oyun (Scale)" : "Late Scaling";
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
  locale: Locale;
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
    locale,
    limit = 6,
  } = params;

  if (focus === "balanced") {
    return suggestions.slice(0, limit);
  }

  const isTr = locale === "tr";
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

  // Build candidate map from existing suggestions + focused role/archetype candidates from real pools & meta
  const byChamp = new Map<string, CoachFocusAwareSuggestion>();
  for (const s of suggestions) {
    byChamp.set(s.champion, { ...s });
  }

  const topBaseScore = suggestions[0]?.score ?? 0;
  const topBaseProb = suggestions[0]?.probability ?? 0.22;

  if (pinchRole) {
    const oppStarter = oppLineup[pinchRole];
    const oppRoleOpen = (oppOpenRoleProbs[pinchRole] ?? 0) >= 0.25;
    const ourRoleOpen = (ourOpenRoleProbs[pinchRole] ?? 0) >= 0.25;

    if (mode === "our_ban" && oppRoleOpen) {
      // Score every legal champion playable by `oppStarter` in `pinchRole` (real pool + active meta)
      const focusCands: Array<{ champ: string; boost: number; note: string }> = [];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name)) continue;
        if (isOurProtected(cm.name)) continue;
        const poolHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        const roleProb = cm.role_probs[pinchRole] ?? 0;
        if (!poolHit && roleProb < 0.35) continue;
        if (!poolHit && cm.patch_presence < 0.22) continue;

        const games = poolHit?.games ?? 0;
        const wrPct = poolHit ? Math.round(poolHit.raw_wr * 100) : null;
        const poolStrength = poolHit
          ? Math.min(2.6, 0.85 + poolHit.games * 0.2 + (poolHit.raw_wr >= 0.55 ? 0.55 : 0) + (poolHit.hot_streak ? 0.35 : 0))
          : Math.min(1.55, 0.55 + cm.patch_presence * 1.1 + cm.patch_ban_rate * 0.6);
        const note =
          poolHit && games >= 1
            ? isTr
              ? `Fokus (${roleLabel(pinchRole, locale)}): ${oppStarter.player_name} ${games}m %${wrPct} WR`
              : `Focus (${pinchRole.toUpperCase()}): ${oppStarter.player_name} ${games}g ${wrPct}% WR`
            : isTr
              ? `Fokus (${roleLabel(pinchRole, locale)}): %${Math.round(cm.patch_presence * 100)} yama önceliği`
              : `Focus (${pinchRole.toUpperCase()}): ${Math.round(cm.patch_presence * 100)}% patch threat`;
        focusCands.push({ champ: cm.name, boost: poolStrength, note });
      }
      focusCands.sort((a, b) => b.boost - a.boost);

      for (const fc of focusCands.slice(0, 8)) {
        const existing = byChamp.get(fc.champ);
        const focusTag = getCoachFocusLabel(focus, locale);
        if (existing) {
          existing.score = Number((existing.score + fc.boost * 1.15).toFixed(5));
          existing.focusNote = fc.note;
          existing.tags = [focusTag, ...existing.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
          existing.reason = `${fc.note} · ${existing.reason}`;
        } else {
          byChamp.set(fc.champ, {
            champion: fc.champ,
            role: pinchRole,
            score: Number((topBaseScore + fc.boost * 0.55 - 0.35).toFixed(5)),
            probability: Number(Math.min(0.55, Math.max(0.08, topBaseProb * (0.75 + fc.boost * 0.14))).toFixed(5)),
            tags: [focusTag, oppStarter?.player_name ?? pinchRole.toUpperCase()],
            reason: fc.note,
            factors: [{ label: focusTag, value: Number(fc.boost.toFixed(2)) }],
            safeToBan: true,
            focusNote: fc.note,
          });
        }
      }
    } else if (mode === "our_pick" && oppRoleOpen && ourRoleOpen) {
      // Contested steal/burn picks: champions BOTH our starter & opp starter play in `pinchRole`!
      const ourStarter = ourLineup[pinchRole];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name)) continue;
        const oppHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        if (!oppHit || oppHit.games < 2) continue;
        const ourHit = ourStarter?.pool?.find((p) => p.champion === cm.name);
        if ((cm.role_probs[pinchRole] ?? 0) < 0.25 && !ourHit) continue;
        if (!ourHit && cm.patch_presence < 0.2) continue;

        const stealBoost =
          0.95 +
          Math.min(1.1, oppHit.games * 0.15) +
          (ourHit && ourHit.games >= 2 && ourHit.raw_wr >= 0.45 ? 0.7 : 0);
        const focusTag = getCoachFocusLabel(focus, locale);
        const note = isTr
          ? `Fokus Çalma: ${oppStarter.player_name} (${oppHit.games}m) havuzundan yakar${ourHit ? ` · ${ourStarter.player_name} ${ourHit.games}m` : ""}`
          : `Focus Steal: burns ${oppStarter.player_name}'s ${oppHit.games}g pick${ourHit ? ` · ${ourStarter.player_name} ${ourHit.games}g` : ""}`;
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
            score: Number((topBaseScore + stealBoost * 0.45 - 0.4).toFixed(5)),
            probability: Number(Math.min(0.45, Math.max(0.07, topBaseProb * 0.85)).toFixed(5)),
            tags: [focusTag, `${oppTeam.team_name} ${pinchRole.toUpperCase()}`],
            reason: note,
            factors: [{ label: focusTag, value: Number(stealBoost.toFixed(2)) }],
            focusNote: note,
          });
        }
      }
    }
  } else {
    // Tempo / Scaling focus (`early_tempo` | `late_scaling`)
    const isTempo = focus === "early_tempo";
    const focusTag = getCoachFocusLabel(focus, locale);
    for (const s of byChamp.values()) {
      const cm = model.champions[s.champion];
      if (!cm) continue;
      if (mode === "our_pick") {
        let delta = 0;
        if (isTempo) {
          if (cm.early_prio >= 3) delta += 1.05;
          else if (cm.early_prio === 2) delta += 0.35;
          else delta -= 0.45;
          if (cm.archetype === "skirmish" || cm.archetype === "dive") delta += 0.4;
        } else {
          if (cm.scaling >= 3) delta += 1.1;
          else if (cm.scaling === 2) delta += 0.4;
          else delta -= 0.45;
          if (cm.archetype === "front_to_back" || cm.frontline >= 2 || cm.peel >= 2) delta += 0.35;
        }
        if (delta > 0.3) {
          const note = isTempo
            ? isTr
              ? `Erken Tempo Uyumu (Prio ${cm.early_prio}/3 · ${cm.archetype})`
              : `Early Tempo Fit (Prio ${cm.early_prio}/3 · ${cm.archetype})`
            : isTr
              ? `Geç Oyun Uyumu (Scale ${cm.scaling}/3 · ${cm.archetype})`
              : `Late Scaling Fit (Scale ${cm.scaling}/3 · ${cm.archetype})`;
          s.score = Number((s.score + delta).toFixed(5));
          s.focusNote = note;
          s.tags = [focusTag, ...s.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
        } else if (delta < 0) {
          s.score = Number((s.score + delta).toFixed(5));
        }
      } else {
        // OUR BAN under Tempo vs Scaling: deny picks that punish our chosen gameplan!
        if (s.ownComfortWarning) continue;
        let delta = 0;
        if (isTempo && (cm.peel >= 2 || cm.scaling >= 3)) delta = 0.85;
        if (!isTempo && (cm.early_prio >= 3 || cm.archetype === "dive" || cm.archetype === "skirmish")) {
          delta = 0.9;
        }
        if (delta > 0) {
          const note = isTempo
            ? isTr
              ? `Erken Tempo koruması: anti-tempo / geç oyun tehdidini kapatır`
              : `Protects Early Tempo: removes anti-tempo / scaling answer`
            : isTr
              ? `Geç Oyun koruması: erken baskı / dive tehdidini kapatır`
              : `Protects Late Scaling: removes early-tempo / dive punisher`;
          s.score = Number((s.score + delta).toFixed(5));
          s.focusNote = note;
          s.tags = [focusTag, ...s.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
        }
      }
    }
  }

  const ranked = Array.from(byChamp.values()).sort((a, b) => {
    const aOwn = a.ownComfortWarning ? 1 : 0;
    const bOwn = b.ownComfortWarning ? 1 : 0;
    if (aOwn !== bOwn) return aOwn - bOwn;
    const aScrim = a.scrimAlert?.threat === "must_ban" ? 1 : 0;
    const bScrim = b.scrimAlert?.threat === "must_ban" ? 1 : 0;
    if (aScrim !== bScrim) return bScrim - aScrim;
    return b.score - a.score;
  });

  return ranked.slice(0, limit);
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
  locale: Locale;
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
    locale,
    limit = 6,
  } = params;

  if (suggestions.length === 0) return [];
  const isTr = locale === "tr";

  // Analyze already-locked ally comp & enemy comp
  let allyAd = 0;
  let allyAp = 0;
  let allyMix = 0;
  let allyFront = 0;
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

    if (cm.damage === "AD") allyAd++;
    else if (cm.damage === "AP") allyAp++;
    else if (cm.damage === "MIX") allyMix++;
    if (cm.is_tank || cm.damage === "TANK" || cm.frontline >= 3) allyTrueTanks++;
    allyFront += cm.frontline;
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
  for (const ch of oppPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    if (cm.is_tank || cm.damage === "TANK" || cm.frontline >= 2) enemyTanks++;
    enemyEngage += cm.engage;
    if (HIGH_MOBILITY_POOL.has(ch)) enemyMobility++;
  }

  const openRoles = ROLES.filter((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.35);
  const openFrontRoles = openRoles.filter((r) => r === "top" || r === "jungle" || r === "support");
  const openCarryRoles = openRoles.filter((r) => r !== "support");

  // Proactive Cross-Role Pairing Flags (fire early on Picks 1..3 before comp breaks!)
  const lockedMidCm = lockedMidChamp ? model.champions[lockedMidChamp] : undefined;
  const lockedBotCm = lockedBotChamp ? model.champions[lockedBotChamp] : undefined;
  const lockedJglCm = lockedJglChamp ? model.champions[lockedJglChamp] : undefined;
  const hasAdMidNeedsApPair = Boolean(lockedMidCm && lockedMidCm.damage === "AD" && allyAp === 0);
  const hasApBotNeedsAdPair = Boolean(lockedBotCm && lockedBotCm.damage === "AP" && allyAd === 0);
  const hasCarryJglNeedsTankPair = Boolean(
    lockedJglCm &&
      !lockedJglCm.is_tank &&
      lockedJglCm.damage !== "TANK" &&
      lockedJglCm.frontline <= 1 &&
      allyTrueTanks === 0
  );
  const hasLowShredBotVsTanks = Boolean(
    lockedBotCm &&
      (lockedBotCm.tank_shred ?? 2) <= 1 &&
      enemyTanks >= 2 &&
      allyShred <= 3
  );

  const nPicked = actingPicks.length;
  const criticalTankless =
    nPicked >= 3 &&
    allyTrueTanks === 0 &&
    allyFront <= 2 &&
    openFrontRoles.length > 0 &&
    (nPicked >= 4 || openFrontRoles.length === 1);
  const softNeedsFront = nPicked >= 3 && allyFront <= 2 && openFrontRoles.length > 0;
  const criticalZeroCarry =
    nPicked >= 3 && allyAd === 0 && allyAp === 0 && allyMix === 0 && openCarryRoles.length > 0;
  const needsAp =
    nPicked >= 3 &&
    !criticalZeroCarry &&
    allyAp === 0 &&
    allyMix === 0 &&
    allyAd >= (nPicked >= 4 ? 1 : 2) &&
    openCarryRoles.length > 0;
  const needsAd =
    nPicked >= 3 &&
    !criticalZeroCarry &&
    allyAd === 0 &&
    allyMix === 0 &&
    allyAp >= (nPicked >= 4 ? 1 : 2) &&
    openCarryRoles.length > 0;
  const needsWaveclear =
    nPicked >= 3 && allyWave <= 3 && (openRoles.includes("mid") || openRoles.includes("bot"));
  const needsTankShred = nPicked >= 2 && enemyTanks >= 2 && allyShred <= 3 && openCarryRoles.length > 0;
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

  // If critical structural hole exists (e.g. 4 squishies and tanks weren't in Top-N raw FISTA),
  // inject the top legal open-role structural repairs directly from `model.champions`!
  const baseAnchor = suggestions[0]?.score ?? 0;
  const injectStructuralCandidates = (predicate: (cm: ChampionModelEntry, role: Role) => boolean) => {
    const extras: Array<{ cm: ChampionModelEntry; role: Role; rankVal: number }> = [];
    for (const cm of Object.values(model.champions)) {
      if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
      if (cm.patch_presence < 0.02 && cm.pro_picks < 10) continue;
      const bestRole = [...ROLES].sort(
        (a, b) =>
          (cm.role_probs[b] ?? 0) * (actingOpenRoleProbs[b] ?? 0) -
          (cm.role_probs[a] ?? 0) * (actingOpenRoleProbs[a] ?? 0)
      )[0];
      const fit = (cm.role_probs[bestRole] ?? 0) * (actingOpenRoleProbs[bestRole] ?? 0);
      const pe = actingLineup?.[bestRole]?.pool.find((p) => p.champion === cm.name);
      const isProvenStarterPocket = Boolean(pe && pe.games >= 2 && (actingOpenRoleProbs[bestRole] ?? 0) >= 0.35);
      if (fit < 0.25 && !isProvenStarterPocket) continue;
      if (!predicate(cm, bestRole)) continue;
      const rankVal = cm.patch_presence * 2.2 + cm.patch_pick_rate * 1.4 + (pe ? Math.log1p(pe.games) * 0.55 : 0);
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
        locale,
        isBanContext: false,
      });
      byChamp.set(ex.cm.name, {
        champion: ex.cm.name,
        role: ex.role,
        score: Number((baseAnchor - 0.85 + ex.rankVal * 0.4).toFixed(5)),
        probability: 0.08,
        tags: [isTr ? "Komp Koruma" : "Comp Guard"],
        reason: isTr
          ? `Yapısal kompozisyon dengesi için açık ${roleLabel(ex.role, locale)} seçimi`
          : `Structural comp repair for open ${ex.role.toUpperCase()}`,
        factors: [],
        rosterFit: roleEval.badge,
      });
    }
  };

  if (criticalTankless) {
    injectStructuralCandidates((cm, r) => (r === "top" || r === "jungle" || r === "support") && (Boolean(cm.is_tank) || cm.damage === "TANK" || cm.frontline >= 3));
  }
  if (needsAp) {
    injectStructuralCandidates((cm, r) => r !== "support" && cm.damage === "AP");
  } else if (needsAd) {
    injectStructuralCandidates((cm, r) => r !== "support" && cm.damage === "AD");
  } else if (criticalZeroCarry) {
    injectStructuralCandidates((cm, r) => r !== "support" && (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX"));
  }

  const guarded: CoachFocusAwareSuggestion[] = [];
  for (const item of byChamp.values()) {
    const cm = model.champions[item.champion];
    if (!cm) {
      guarded.push(item);
      continue;
    }

    const roleEval = evalRoleScopedRosterFit({
      champion: item.champion,
      targetRole: item.role,
      roleProbs: cm.role_probs,
      openRoleProbs: actingOpenRoleProbs,
      lineup: actingLineup,
      patchPresence: cm.patch_presence,
      comfortSlider,
      locale,
      isBanContext: false,
    });

    let hardDelta = 0;
    let softDelta = 0;
    const notes: string[] = [];
    let warn: string | undefined;

    // 1. Eliminate cross-role flex comfort leakage on 0g Meta Reach picks at default slider=50
    if (roleEval.isMetaReach && comfortSlider >= 35) {
      hardDelta -= 0.42;
      if (item.factors) {
        item.factors = item.factors.filter((f) => f.label !== "Comfort" && f.label !== "Konfor");
      }
    }

    const isFrontRole = item.role === "top" || item.role === "jungle" || item.role === "support";
    const isCarryRole = item.role !== "support";
    const isTank = Boolean(cm.is_tank || cm.damage === "TANK" || cm.frontline >= 3);
    const wc = cm.waveclear ?? cm.range_poke;
    const shred = cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    const cc = cm.lockdown_cc ?? cm.engage;

    // 2. Hard Tank / Frontline Floor
    if (criticalTankless && isFrontRole) {
      if (isTank) {
        hardDelta += nPicked >= 4 ? 3.2 : 2.1;
        notes.push(isTr ? "Eksik tank ön cepheyi kapatır" : "Fixes missing tank frontline");
        item.tags = [isTr ? "Tank / Ön Cephe" : "Adds Tank", ...item.tags.filter((x) => x !== "Adds Tank" && x !== "Tank / Ön Cephe")].slice(0, 3);
      } else if (cm.frontline === 2) {
        hardDelta += 1.2;
        notes.push(isTr ? "Ön cephe ekler" : "Adds frontline");
      } else if (cm.frontline === 1) {
        hardDelta -= nPicked >= 4 ? 1.85 : 1.05;
        warn = isTr
          ? "Uyarı: Gerçek tank yok — bu seçim takımı kırılgan bırakır"
          : "Warning: Leaves team without a true tank frontline";
      } else {
        hardDelta -= nPicked >= 4 ? 3.5 : 2.1;
        warn = isTr
          ? "Uyarı: 0 ön cephe — bu seçim takımı tamamen tanksız bırakır"
          : "Warning: 0 frontline — leaves team completely tankless";
      }
    } else if (softNeedsFront && isFrontRole && isTank) {
      softDelta += 0.95;
      notes.push(isTr ? "5v5 ön cephe ekler" : "Adds 5v5 tank frontline");
    }

    // 3. Hard Damage Split (including 3-tank + 1-AD!) & 0-Carry Protection
    if (criticalZeroCarry && isCarryRole) {
      if (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX") {
        hardDelta += 2.6;
        notes.push(isTr ? "Eksik taşıyıcı hasarı sağlar" : "Supplies missing carry DPS");
      } else {
        hardDelta -= 3.2;
        warn = warn ?? (isTr ? "Uyarı: Taşıyıcı hasar yok (0 AD/AP)" : "Warning: Leaves team with 0 primary carries");
      }
    } else if (needsAp && isCarryRole) {
      if (cm.damage === "AP") {
        hardDelta += 2.3 + (enemyTanks >= 2 ? 0.7 : 0);
        notes.push(isTr ? "Full-AD tuzağını AP ile kapatır" : "Prevents Full-AD comp");
        item.tags = [isTr ? "AP Dengesi" : "Fixes AP Gap", ...item.tags.filter((x) => x !== "Fixes AP Gap" && x !== "AP Dengesi")].slice(0, 3);
      } else if (cm.damage === "MIX") {
        hardDelta += 1.0;
      } else if (cm.damage === "AD") {
        hardDelta -= 2.8 + (enemyTanks >= 2 ? 0.9 : 0);
        warn = warn ?? (isTr ? "Uyarı: Full-AD (0 AP) riski — rakip zırh yığar" : "Warning: Leaves comp Full-AD (0 AP) into armor stacking");
      }
    } else if (needsAd && isCarryRole) {
      if (cm.damage === "AD") {
        hardDelta += 2.3 + (enemyTanks >= 2 ? 0.7 : 0);
        notes.push(isTr ? "Fiziksel AD hasar açığını kapatır" : "Fixes AD damage gap");
      } else if (cm.damage === "MIX") {
        hardDelta += 1.0;
      } else if (cm.damage === "AP") {
        hardDelta -= 2.6;
        warn = warn ?? (isTr ? "Uyarı: Full-AP (0 AD) riski" : "Warning: Leaves comp Full-AP (0 AD)");
      }
    }

    // 4. Secondary Tactical Signals (damped for low-presence niche picks & non-starters so team DNA stays authentic!)
    const isLowPresenceNiche = cm.patch_presence < 0.08 && cm.pro_picks < 60 && roleEval.games < 2;
    const nichePosScale = isLowPresenceNiche ? 0.52 : roleEval.games < 2 ? 0.78 : 1.0;

    // Preserve proven team starter comfort signatures when comfortSlider is balanced/high
    if (comfortSlider >= 35 && roleEval.games >= 3 && roleEval.rawWr >= 0.45) {
      softDelta += Math.min(0.58, 0.25 + (roleEval.rawWr - 0.42) * 0.95);
    }

    if ((needsTankShred || hasLowShredBotVsTanks) && isCarryRole) {
      if (shred >= 3) {
        softDelta += (hasLowShredBotVsTanks ? 1.05 : 0.85) * nichePosScale;
        notes.push(isTr ? `${enemyTanks} tanka karşı yüksek DPS` : `High tank-shred vs ${enemyTanks} tanks`);
      } else if (shred === 2) {
        softDelta += 0.45 * nichePosScale;
      } else if (enemyTanks >= 2 && shred <= 1) {
        softDelta -= 0.4;
      }
    }
    if (needsWaveclear && (item.role === "mid" || item.role === "bot")) {
      if (wc >= 2) {
        softDelta += 0.65 * nichePosScale;
        if (wc === 3) notes.push(isTr ? "Güçlü dalga temizliği" : "Strong waveclear");
      } else {
        softDelta -= 0.75;
      }
    }
    if (needsLockdown && cc >= 3) {
      softDelta += 0.55 * nichePosScale;
      notes.push(isTr ? "Yüksek mobiliteye karşı sert CC" : "Point-and-click lockdown vs mobility");
    }
    if (needsAntiDivePeel && cm.peel >= 2) {
      softDelta += 0.48 * nichePosScale;
    }
    if (allyEarlyOnly >= 2 && cm.scaling >= 3 && cm.early_prio <= 1) {
      softDelta -= 0.65;
    } else if (allyLateOnly >= 2 && cm.early_prio >= 3 && cm.scaling <= 1) {
      softDelta -= 0.65;
    }
    if (slotPhase === 1) {
      const flexRoles = ROLES.filter((r) => (cm.role_probs[r] ?? 0) >= 0.22).length;
      if (flexRoles >= 2) softDelta += 0.22;
    }

    // 4b. Unified 5v5 Teamfight Combos, Bot-Sup 2v2, Team-Sup, Sejuani/Yone/Nidalee, Cross-Role & Map-Economy
    const synInc = evaluateIncrementalPickSynergy({
      candidate: item.champion,
      role: item.role,
      lockedByRole,
      allyPicks: actingPicks,
      oppPicks,
      starterGames: roleEval.games,
      model,
      locale,
    });
    softDelta += synInc.delta > 0 ? synInc.delta * (roleEval.games < 2 ? 0.78 : 0.95) : synInc.delta;
    if (synInc.warning) warn = warn ?? synInc.warning;
    for (const b of synInc.badges) notes.push(b);

    const clampedSoft = Math.max(-1.6, Math.min(1.65, softDelta));
    const delta = hardDelta + clampedSoft;

    const nextScore = Number((item.score + delta).toFixed(5));
    if (Math.abs(delta) >= 0.35 && item.factors) {
      item.factors = [
        ...item.factors.filter((f) => f.label !== "Comp Guard" && f.label !== "Komp Koruma"),
        { label: isTr ? "Komp Koruma" : "Comp Guard", value: Number(delta.toFixed(2)) },
      ]
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .slice(0, 4);
    }

    guarded.push({
      ...item,
      score: nextScore,
      compGuardNote: notes.length > 0 ? Array.from(new Set(notes)).slice(0, 2).join(" · ") : item.compGuardNote,
      compGuardWarning: warn ?? item.compGuardWarning,
      synergyBadges: synInc.badges.length > 0 ? synInc.badges : item.synergyBadges,
    });
  }

  guarded.sort((a, b) => b.score - a.score);
  const top = guarded.slice(0, limit);

  // Softmax re-normalize displayed probabilities smoothly over the guarded shortlist
  const maxS = Math.max(...top.map((x) => x.score));
  const exps = top.map((x) => Math.exp(Math.max(-12, x.score - maxS)));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
  return top.map((x, idx) => ({
    ...x,
    probability: Number(Math.min(0.88, Math.max(0.02, exps[idx] / sumExp)).toFixed(5)),
  }));
}

// ============================================================================
// 11B. 5-RULE PRO CROSS-ROLE COMP PAIRING BLUEPRINT ENGINE ($0 deterministic)
// ============================================================================

export type CrossRoleRuleId =
  | "ad_mid_ap_pair"
  | "ap_bot_ad_pair"
  | "carry_jungle_tank_pair"
  | "low_shred_bot_dps_pair"
  | "power_window_sync";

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
  locale: Locale;
}): CrossRoleCompBlueprint[] {
  const { ourResolved, ourOpenRoleProbs, oppPicks, ourLineup, unavailable, model, locale } = params;
  if (ourResolved.length === 0) return [];
  const isTr = locale === "tr";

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
    if (cm.is_tank || cm.damage === "TANK" || cm.frontline >= 3) allyTrueTanks++;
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
    if (cm.is_tank || cm.damage === "TANK" || cm.frontline >= 2) enemyTanks++;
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
      const rp = cm.role_probs[role] ?? 0;
      const legalRole = rp >= 0.16 || (pe !== undefined && pe.games >= 2);
      if (!legalRole) continue;
      if (cm.patch_presence < 0.015 && cm.pro_picks < 12 && (!pe || pe.games < 2)) continue;
      if (!predicate(cm, pe)) continue;

      // EB-calibrated starter affinity (NO flat +1.9 handout so 0% WR / 30% WR volume traps never outrank proven meta!)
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
          () => (isTr ? "AP Orman (Ops.)" : "AP Jgl (Opt.)"),
          1
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "ad_mid_ap_pair",
        tone: "info",
        triggerLabel: isTr
          ? `AD Mid (${midPick.champ})`
          : `AD Mid (${midPick.champ})`,
        headline: isTr
          ? `${midPick.champ} Mid açıkken Full-AD tuzağından kaçmak için Bot/Top (veya opsiyonel AP Orman) ile büyü hasarı eşleştir:`
          : `With ${midPick.champ} AD Mid locked, balance magic damage via AP Bot, AP Top, or optional AP Jungle:`,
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
        triggerLabel: isTr ? `AP Bot (${botPick.champ})` : `AP Bot (${botPick.champ})`,
        headline: isTr
          ? `${botPick.champ} AP Bot kilitlendi — kule/Baron ve fiziksel DPS dengesi için AD Mid veya AD Top açıldı:`
          : `${botPick.champ} AP Bot unlocks AD Mid or physical-DPS Top for tower/Baron balance:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 3: Fragile / Carry Jungle -> Proactive Tank Frontline Lock in Top or Support
  const jglPick = byRole.get("jungle");
  if (
    jglPick &&
    !jglPick.cm.is_tank &&
    jglPick.cm.damage !== "TANK" &&
    jglPick.cm.frontline <= 1 &&
    allyTrueTanks === 0
  ) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => Boolean(cm.is_tank || cm.damage === "TANK" || cm.frontline >= 3),
          () => (isTr ? "Tank Top" : "Tank Top"),
          2
        )
      );
    }
    if (isRoleOpen("support")) {
      options.push(
        ...pickBestForRole(
          "support",
          (cm) => Boolean(cm.is_tank || cm.damage === "TANK" || cm.frontline >= 3),
          () => (isTr ? "Tank Destek" : "Tank Sup"),
          2
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "carry_jungle_tank_pair",
        tone: "warning",
        triggerLabel: isTr
          ? `Carry Orman (${jglPick.champ})`
          : `Carry Jungle (${jglPick.champ})`,
        headline: isTr
          ? `${jglPick.champ} kırılgan/carry ormancı — takımın tanksız kalmaması için Top veya Destek'te gerçek Tank kilitle:`
          : `${jglPick.champ} is a fragile/carry jungler — lock a primary Tank in Top or Support early:`,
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
          (cm) => ((cm.tank_shred ?? 1) >= 3 ? (isTr ? "Tank Eritici" : "Tank Shred") : "DPS Mid"),
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => (cm.tank_shred ?? 1) >= 2 && cm.damage !== "TANK",
          (cm) => ((cm.tank_shred ?? 1) >= 3 ? (isTr ? "Tank Eritici" : "Tank Shred") : "DPS Top"),
          2
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "low_shred_bot_dps_pair",
        tone: "warning",
        triggerLabel: isTr
          ? `${botPick.champ} vs ${enemyTanks} Tank`
          : `${botPick.champ} vs ${enemyTanks} Tanks`,
        headline: isTr
          ? `${botPick.champ} tek başına ${enemyTanks} tankı eritemez — Mid veya Top'a sürekli DPS / %can hasarı ekle:`
          : `${botPick.champ} lacks tank-shred vs ${enemyTanks} enemy tanks — add sustained DPS in Mid or Top:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 5: Double-Carry Power-Window Sync (Late Hyper-Carry + Heavy Enemy Engage -> Peel; Early Snowball -> Tempo)
  if (allyLateHyper && enemyEngage >= 7 && allyPeel <= 3 && isRoleOpen("support")) {
    const peelOpts = pickBestForRole(
      "support",
      (cm) => cm.peel >= 3,
      () => (isTr ? "Koruma / Peel" : "Anti-Dive Peel"),
      3
    );
    if (peelOpts.length > 0) {
      out.push({
        ruleId: "power_window_sync",
        tone: "info",
        triggerLabel: isTr
          ? `Geç Taşıyıcı (${allyLateHyper})`
          : `Hyper-Carry (${allyLateHyper})`,
        headline: isTr
          ? `${allyLateHyper} geç oyunda kazanıyor ama rakibin başlatması yüksek (${enemyEngage}) — Destek'te koruma (Peel) eşleştir:`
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
          () => (isTr ? "Orta-Oyun Tempo" : "Mid-Game Tempo"),
          2
        )
      );
    }
    if (isRoleOpen("bot")) {
      tempoOpts.push(
        ...pickBestForRole(
          "bot",
          (cm) => cm.early_prio >= 2 && cm.damage !== "TANK",
          () => (isTr ? "Erken Prio" : "Lane Prio"),
          2
        )
      );
    }
    if (tempoOpts.length > 0) {
      out.push({
        ruleId: "power_window_sync",
        tone: "info",
        triggerLabel: isTr ? "Erken Tempo Penceresi" : "Early Tempo Window",
        headline: isTr
          ? `Komp erken kartopuna kurulu (${allyEarlyOnly} erken şampiyon) — pasif geç-oyun seçimi yerine harita prio'lu eşleşme seç:`
          : `Comp spikes early (${allyEarlyOnly} early picks) — avoid passive late scalers; pair with prio/mid-game tempo:`,
        options: tempoOpts.slice(0, 3),
      });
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
  locale: Locale;
}): CoordinatedCompPackage[] {
  const { currentPicks, oppPicks, ourLineup, unavailable, model, locale } = params;
  const isTr = locale === "tr";

  const enemyTanks = oppPicks.filter((ch) => {
    const cm = model.champions[ch];
    return Boolean(cm && (cm.is_tank || cm.damage === "TANK" || cm.frontline >= 2));
  }).length;
  const enemyEngage = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);
  const enemyPoke = oppPicks.filter((ch) => (model.champions[ch]?.range_poke ?? 0) >= 3).length;

  const starterScoreOf = (role: Role, champ: string): number => {
    const pe = ourLineup[role]?.pool?.find((p) => p.champion === champ);
    if (!pe || pe.games <= 0) return 0;
    const ebWr = pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0);
    return Math.log1p(pe.games) * (0.45 + 1.85 * Math.max(0, ebWr - 0.36)) + (ebWr - 0.5) * 4.2 + (pe.hot_streak ? 0.35 : 0);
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
      const rp = cm.role_probs[role] ?? 0;
      const minRp = role === "bot" && cm.damage === "AP" ? 0.16 : role === "jungle" ? 0.35 : 0.2;
      if (rp < minRp && (!pe || pe.games < 2)) continue;
      if (cm.patch_presence < 0.015 && cm.pro_picks < 12 && (!pe || pe.games < 2)) continue;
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

  interface ScoredCandidatePkg {
    pkg: CoordinatedCompPackage;
    archetypeBonus: number;
    comfortAvg: number;
  }
  const rawCandidates: ScoredCandidatePkg[] = [];

  const registerPkg = (pkg: CoordinatedCompPackage, archetypeBonus: number) => {
    const entries = Object.entries(pkg.changes) as Array<[Role, string]>;
    const comfortAvg =
      entries.length > 0
        ? entries.reduce((acc, [r, ch]) => acc + starterScoreOf(r, ch), 0) / entries.length
        : 0;
    rawCandidates.push({ pkg, archetypeBonus, comfortAvg });
  };

  // Archetype 1 (2-Slot): Front-to-Back AP Control/Shred Mid + Sustained DPS Bot (preserves Support synergy)
  {
    const ex = new Set(unavailable);
    const curSup = currentPicks.support;
    const apMid = pickBest(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && (cm.waveclear ?? cm.range_poke) >= 2 && (enemyTanks >= 2 ? (cm.tank_shred ?? 1) >= 2 : true),
      (cm) => (cm.tank_shred ?? 1) * 0.4 + cm.peel * 0.25 + (OBJECTIVE_ZONE_CONTROLLERS.has(cm.name) ? 0.35 : 0)
    );
    if (apMid) ex.add(apMid);
    const dpsBot = pickBest(
      "bot",
      ex,
      (cm) => cm.damage !== "AP" && cm.damage !== "TANK" && (cm.tank_shred ?? 2) >= (enemyTanks >= 2 ? 2 : 1),
      (cm) =>
        (cm.tank_shred ?? 2) * 0.45 +
        (curSup ? evaluateBotSupDuo(cm.name, curSup, enemyEngage, Object.values(currentPicks).filter(Boolean) as string[], model, locale).delta * 0.65 : 0)
    );
    if (apMid && dpsBot && (apMid !== currentPicks.mid || dpsBot !== currentPicks.bot)) {
      const changes: Partial<Record<Role, string>> = {};
      if (apMid !== currentPicks.mid) changes.mid = apMid;
      if (dpsBot !== currentPicks.bot) changes.bot = dpsBot;
      const cnt = Object.keys(changes).length;
      if (cnt >= 2) {
        const synNote = curSup
          ? evaluateBotSupDuo(dpsBot, curSup, enemyEngage, Object.values(currentPicks).filter(Boolean) as string[], model, locale).label
          : `${apMid} + ${dpsBot}`;
        registerPkg(
          {
            id: "pkg_2slot_ap_mid_shred_bot",
            slotCount: cnt,
            title: isTr ? `2-Slot Ön-Arka Çekirdek (${apMid} + ${dpsBot})` : `2-Slot Front-to-Back Core (${apMid} + ${dpsBot})`,
            changes,
            rationale: isTr
              ? `${enemyTanks >= 2 ? `${enemyTanks} tanka karşı ` : ""}AP alan kontrolü + yüksek tank-eritme ADC dengesini ${curSup ? `${curSup} uyumuyla` : ""} birlikte çözer.`
              : `Solves AP control + sustained tank-shred ADC${enemyTanks >= 2 ? ` into ${enemyTanks} tanks` : ""}${curSup ? ` while preserving ${curSup} synergy` : ""}.`,
            synergyTag: synNote,
          },
          enemyTanks >= 2 ? 1.1 : 0.45
        );
      }
    }
  }

  // Archetype 2 (3-Slot): Cross-Lane AD Mid + AP Bot + Matching CC/Poke Support (starter-driven, zero Yone hardcode!)
  {
    const ex = new Set(unavailable);
    const adMid = pickBest("mid", ex, (cm) => cm.damage === "AD" && (cm.role_probs.mid ?? 0) >= 0.2);
    if (adMid) ex.add(adMid);
    const apBot = pickBest("bot", ex, (cm) => cm.damage === "AP", (cm) => (cm.waveclear ?? 2) * 0.25);
    if (apBot) ex.add(apBot);
    const fitSup = pickBest(
      "support",
      ex,
      (cm) =>
        (HARD_CC_ENGAGE_SUPS.has(cm.name) || POKE_PUSH_SUPS.has(cm.name)) &&
        !AA_BUFF_ENCHANTERS.has(cm.name) &&
        cm.name !== "Braum",
      (cm) =>
        (cm.is_tank || cm.frontline >= 3 ? 0.65 : 0) +
        (adMid && (adMid === "Yone" || adMid === "Yasuo") && KNOCKUP_ENABLERS.has(cm.name) ? 0.65 : 0) +
        (enemyEngage >= 8 && cm.peel >= 2 ? 0.4 : 0)
    );
    if (adMid && apBot && fitSup) {
      const changes: Partial<Record<Role, string>> = {};
      if (adMid !== currentPicks.mid) changes.mid = adMid;
      if (apBot !== currentPicks.bot) changes.bot = apBot;
      if (fitSup !== currentPicks.support) changes.support = fitSup;
      const cnt = Object.keys(changes).length;
      if (cnt >= 2) {
        registerPkg(
          {
            id: "pkg_3slot_ad_mid_ap_bot_sup",
            slotCount: cnt,
            title: isTr
              ? `${cnt}-Slot Çapraz Hasar Paketi (${adMid} Mid + ${apBot} Bot + ${fitSup} Destek)`
              : `${cnt}-Slot Cross-Lane Package (${adMid} Mid + ${apBot} Bot + ${fitSup} Sup)`,
            changes,
            rationale: isTr
              ? `${adMid} AD Mid + ${apBot} AP Bot ile hasarı dengeler; ${fitSup} hem ${apBot} ile 2v2 uyumlu hem de ${adMid} için CC/başlatma kurar.`
              : `Balances ${adMid} AD Mid with ${apBot} AP Bot, aligning ${fitSup} for AP-Bot CC/push synergy and ${adMid} setup.`,
            synergyTag: `${apBot} + ${fitSup} · ${adMid} ${isTr ? "kurulum" : "setup"}`,
          },
          0.55
        );
      }
    }
  }

  // Archetype 3 (3-4 Slot): Protect-the-Carry / Anti-Dive Scaling (Team's Hyper-Carry Bot + Warden/Peel Sup + Frontline Tank Top + Zone Mid)
  {
    const ex = new Set(unavailable);
    const curJgl = currentPicks.jungle;
    const isSejJgl = curJgl === "Sejuani";
    const tankTop = pickBest(
      "top",
      ex,
      (cm) => Boolean(cm.is_tank || cm.damage === "TANK" || cm.frontline >= 3),
      (cm) => (isSejJgl && MELEE_CHAMPS.has(cm.name) ? 0.65 : 0) + cm.peel * 0.25
    );
    if (tankTop) ex.add(tankTop);
    const zoneMid = pickBest(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && (OBJECTIVE_ZONE_CONTROLLERS.has(cm.name) || cm.peel >= 2),
      (cm) => cm.scaling * 0.35 + cm.peel * 0.35
    );
    if (zoneMid) ex.add(zoneMid);
    const hyperBot = pickBest(
      "bot",
      ex,
      (cm) => HYPER_CARRY_BOTS.has(cm.name) || (cm.damage === "AD" && cm.scaling >= 3),
      (cm) => (cm.tank_shred ?? 2) * 0.4
    );
    if (hyperBot) ex.add(hyperBot);
    const preMelees = [tankTop, zoneMid, hyperBot].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejJgl && preMelees < 2;
    const peelSup = pickBest(
      "support",
      ex,
      (cm) => PEEL_WARDEN_SUPS.has(cm.name) && (!needMeleeSup || MELEE_CHAMPS.has(cm.name)),
      (cm) =>
        cm.peel * 0.4 +
        (hyperBot ? evaluateBotSupDuo(hyperBot, cm.name, enemyEngage, [tankTop ?? "", zoneMid ?? "", hyperBot], model, locale).delta * 0.65 : 0)
    );
    const resolvedSup =
      peelSup ?? (needMeleeSup && currentPicks.support && MELEE_CHAMPS.has(currentPicks.support) ? currentPicks.support : null);
    if (tankTop && zoneMid && hyperBot && resolvedSup) {
      const changes: Partial<Record<Role, string>> = {};
      if (tankTop !== currentPicks.top) changes.top = tankTop;
      if (zoneMid !== currentPicks.mid) changes.mid = zoneMid;
      if (hyperBot !== currentPicks.bot) changes.bot = hyperBot;
      if (resolvedSup !== currentPicks.support) changes.support = resolvedSup;
      const cnt = Object.keys(changes).length;
      if (cnt >= 3) {
        registerPkg(
          {
            id: "pkg_antidive_protect_carry",
            slotCount: cnt,
            title: isTr
              ? `${cnt}-Slot Taşıyıcı Koru / Anti-Dive (${hyperBot} + ${resolvedSup} + ${tankTop})`
              : `${cnt}-Slot Protect-the-Carry (${hyperBot} + ${resolvedSup} + ${tankTop})`,
            changes,
            rationale: isTr
              ? `${tankTop} ön safı ve ${resolvedSup} koruması ile ${hyperBot} geç oyun taşıyıcısını güvene alır; ${zoneMid} objektif çukuru kapatır.`
              : `Anchors ${hyperBot} late carry behind ${tankTop} frontline and ${resolvedSup} anti-dive peel, with ${zoneMid} controlling objective chokes.`,
            synergyTag: `${hyperBot} + ${resolvedSup} · ${isTr ? "Anti-Dive" : "Anti-Dive"}`,
          },
          enemyEngage >= 8 ? 1.25 : 0.65
        );
      }
    }
  }

  // Archetype 4 (3-4 Slot): 5v5 Engage / Wombo Dive (Initiator Top/Sup + AoE Wombo Mid + Follow-Up Bot)
  {
    const ex = new Set(unavailable);
    const curJgl = currentPicks.jungle;
    const womboMid = pickBest(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && AOE_WOMBO_PAYOFFS.has(cm.name),
      (cm) => (curJgl && BALL_DELIVERY_PARTNERS.has(curJgl) && cm.name === "Orianna" ? 0.95 : 0) + (cm.waveclear ?? 2) * 0.25
    );
    if (womboMid) ex.add(womboMid);
    const initTop = pickBest(
      "top",
      ex,
      (cm) => PRIMARY_INITIATORS.has(cm.name) || cm.engage >= 2,
      (cm) =>
        (womboMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.65 : 0) +
        (cm.is_tank || cm.frontline >= 2 ? 0.45 : 0)
    );
    if (initTop) ex.add(initTop);
    const engageSup = pickBest(
      "support",
      ex,
      (cm) => HARD_CC_ENGAGE_SUPS.has(cm.name) && (cm.engage >= 2 || Boolean(cm.is_tank)),
      (cm) =>
        (womboMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.6 : 0) + cm.engage * 0.25
    );
    if (engageSup) ex.add(engageSup);
    const followBot = pickBest(
      "bot",
      ex,
      (cm) => cm.damage !== "AP" && cm.damage !== "TANK",
      (cm) =>
        (engageSup ? evaluateBotSupDuo(cm.name, engageSup, enemyEngage, [initTop ?? "", womboMid ?? "", engageSup], model, locale).delta * 0.75 : 0) +
        (cm.tank_shred ?? 2) * 0.35
    );
    if (initTop && womboMid && followBot && engageSup) {
      const changes: Partial<Record<Role, string>> = {};
      if (initTop !== currentPicks.top) changes.top = initTop;
      if (womboMid !== currentPicks.mid) changes.mid = womboMid;
      if (followBot !== currentPicks.bot) changes.bot = followBot;
      if (engageSup !== currentPicks.support) changes.support = engageSup;
      const cnt = Object.keys(changes).length;
      if (cnt >= 3) {
        const comboTitle =
          womboMid === "Orianna" && (BALL_DELIVERY_PARTNERS.has(initTop) || BALL_DELIVERY_PARTNERS.has(engageSup))
            ? "Ball Delivery"
            : "5v5 Wombo";
        registerPkg(
          {
            id: "pkg_5v5_wombo_engage",
            slotCount: cnt,
            title: isTr
              ? `${cnt}-Slot ${comboTitle} (${initTop} + ${womboMid} + ${engageSup})`
              : `${cnt}-Slot ${comboTitle} (${initTop} + ${womboMid} + ${engageSup})`,
            changes,
            rationale: isTr
              ? `${initTop} + ${engageSup} çoklu başlatmasıyla ${womboMid} alan ultisini birleştirir; ${followBot} savaş temizliği ve objektif DPS'i sağlar.`
              : `Layers ${initTop} + ${engageSup} hard engage directly into ${womboMid} AoE payoff while ${followBot} cleans up fights & objectives.`,
            synergyTag: `${comboTitle}: ${initTop} → ${womboMid}`,
          },
          enemyPoke >= 2 ? 1.3 : 0.75
        );
      }
    }
  }

  // Archetype 5 (4-Slot): AP Top + AD Mid Flex Identity (only rises when team pools genuinely back it!)
  {
    const ex = new Set(unavailable);
    const curJgl = currentPicks.jungle;
    const isSejuaniJgl = curJgl === "Sejuani";
    const apTop = pickBest(
      "top",
      ex,
      (cm) => cm.damage === "AP",
      (cm) =>
        (cm.tank_shred ?? 1) * 0.35 +
        (isSejuaniJgl && MELEE_CHAMPS.has(cm.name) ? 0.8 : 0) +
        (AOE_WOMBO_PAYOFFS.has(cm.name) ? 0.25 : 0)
    );
    if (apTop) ex.add(apTop);
    const adMid = pickBest(
      "mid",
      ex,
      (cm) => cm.damage === "AD" && (cm.role_probs.mid ?? 0) >= 0.2,
      (cm) => (isSejuaniJgl && MELEE_CHAMPS.has(cm.name) ? 0.45 : 0)
    );
    if (adMid) ex.add(adMid);
    const shredBot = pickBest(
      "bot",
      ex,
      (cm) => cm.damage !== "AP" && cm.damage !== "TANK" && (cm.tank_shred ?? 2) >= 2,
      (cm) => (cm.tank_shred ?? 2) * 0.4
    );
    if (shredBot) ex.add(shredBot);
    const preMeleeCount = [apTop, adMid, shredBot].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejuaniJgl && preMeleeCount < 2;
    const peelTankSup = pickBest(
      "support",
      ex,
      (cm) =>
        (Boolean(cm.is_tank || cm.frontline >= 3) || PEEL_WARDEN_SUPS.has(cm.name)) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)),
      (cm) =>
        (Boolean(cm.is_tank || cm.frontline >= 3) ? 0.55 : 0) +
        (shredBot ? evaluateBotSupDuo(shredBot, cm.name, enemyEngage, [apTop ?? "", adMid ?? "", shredBot], model, locale).delta * 0.65 : 0) +
        ((adMid === "Yone" || adMid === "Yasuo") && KNOCKUP_ENABLERS.has(cm.name) ? 0.5 : 0)
    );
    const resolvedSup =
      peelTankSup ?? (needMeleeSup && currentPicks.support && MELEE_CHAMPS.has(currentPicks.support) ? currentPicks.support : null);
    if (apTop && adMid && shredBot && resolvedSup) {
      const changes: Partial<Record<Role, string>> = {};
      if (apTop !== currentPicks.top) changes.top = apTop;
      if (adMid !== currentPicks.mid) changes.mid = adMid;
      if (shredBot !== currentPicks.bot) changes.bot = shredBot;
      if (resolvedSup !== currentPicks.support) changes.support = resolvedSup;
      const cnt = Object.keys(changes).length;
      if (cnt >= 3) {
        registerPkg(
          {
            id: "pkg_4slot_ap_top_ad_mid_duo",
            slotCount: cnt,
            title: isTr
              ? `${cnt}-Slot Çapraz AP Üst + AD Orta (${apTop} + ${adMid} + ${shredBot})`
              : `${cnt}-Slot AP Top + AD Mid Pivot (${apTop} + ${adMid} + ${shredBot})`,
            changes,
            rationale: isTr
              ? `${apTop} AP Top ile ${adMid} AD Mid'i açar; ${shredBot} + ${resolvedSup} alt koridor uyumu, 5v5 kombo ve ön cephe dengesini birlikte kurar.`
              : `${apTop} AP Top unlocks ${adMid} AD Mid while pairing ${shredBot} + ${resolvedSup} for cohesive Bot–Sup, 5v5 teamfight & frontline.`,
            synergyTag: `${shredBot} + ${resolvedSup} · AP Top + AD Mid`,
          },
          0.55
        );
      }
    }
  }

  // Self-Validation Gate + Team-Authenticity Ranking + Anti-Clone Diversity Filter!
  const basePicksList = Object.values(currentPicks).filter((x): x is string => Boolean(x));
  const baseWarnCount =
    basePicksList.length >= 4
      ? evaluateCompSynergySide(basePicksList, oppPicks, model, locale, currentPicks).warnings.length
      : 99;

  const validated = rawCandidates
    .map(({ pkg, archetypeBonus, comfortAvg }) => {
      const merged: Partial<Record<Role, string>> = { ...currentPicks, ...pkg.changes };
      const mergedList = Object.values(merged).filter((x): x is string => Boolean(x));
      if (mergedList.length < 4) {
        return { pkg, totalRank: comfortAvg * 1.4 + archetypeBonus + 5.5, warns: 0 };
      }
      const audit = evaluateCompSynergySide(mergedList, oppPicks, model, locale, merged);
      const comboNote = audit.highlights[0] ? ` · ${audit.highlights[0]}` : "";
      const totalRank = audit.score * 0.85 + comfortAvg * 1.45 + archetypeBonus;
      return {
        pkg: {
          ...pkg,
          synergyTag: `${audit.score.toFixed(1)}/10${comboNote}`,
        },
        totalRank,
        warns: audit.warnings.length,
      };
    })
    .filter((x) => x.warns === 0 || x.warns <= baseWarnCount)
    .sort((a, b) => a.warns - b.warns || b.totalRank - a.totalRank);

  // Pick up to 3 genuinely distinct packages: 1 surgical 2-slot fix (when available) + 2 distinct 3-4 slot identity pivots!
  const chosen: CoordinatedCompPackage[] = [];
  const isDistinctFromChosen = (pkg: CoordinatedCompPackage): boolean => {
    const candVals = new Set(Object.values(pkg.changes));
    return !chosen.some((prev) => {
      const prevVals = new Set(Object.values(prev.changes));
      let shared = 0;
      for (const c of candVals) if (prevVals.has(c)) shared++;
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
  locale: Locale;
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
    locale,
  } = params;

  if (oppPicks.length === 0) return null;
  const isTr = locale === "tr";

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
    verdictBadge = isTr ? "GERÇEK KADRO FLEX" : "TRUE ROSTER FLEX";
    verdictSummary = isTr
      ? `Rol hâlâ gizli: ${oppTeam.team_name} içinde hem ${a.playerName} (${roleLabel(a.role, locale)} ${a.games}m, %${a.wrPct}) hem ${b.playerName} (${roleLabel(b.role, locale)} ${b.games}m, %${b.wrPct}) bu şampiyonu oynuyor.`
      : `Lane still disguised: both ${a.playerName} (${a.role.toUpperCase()} ${a.games}g, ${a.wrPct}% WR) and ${b.playerName} (${b.role.toUpperCase()} ${b.games}g, ${b.wrPct}% WR) play ${targetChamp} on ${oppTeam.team_name}.`;
  } else if (offMetaMatch && offMetaMatch.liveRoleProbPct >= 15) {
    verdict = "pocket_offrole";
    verdictBadge = isTr ? "OYUNCUYA ÖZEL CEP ROL" : "PLAYER POCKET OFF-ROLE";
    verdictSummary = isTr
      ? `Sürpriz rol uyarısı: ${targetChamp} pro metada ağırlıkla ${metaRoles[0] ? roleLabel(metaRoles[0].role, locale) : "farklı rol"} (%${metaRoles[0]?.pct ?? 0}), ancak ${offMetaMatch.playerName} bunu ${roleLabel(offMetaMatch.role, locale)} rolünde ${offMetaMatch.games} maç (%${offMetaMatch.wrPct} WR) oynadı.`
      : `Off-role pocket watch: pro meta mostly plays ${targetChamp} ${metaRoles[0]?.role.toUpperCase() ?? "elsewhere"} (${metaRoles[0]?.pct ?? 0}%), but ${offMetaMatch.playerName} has ${offMetaMatch.games} pro games on it in ${offMetaMatch.role.toUpperCase()} (${offMetaMatch.wrPct}% WR).`;
  } else if (isGlobalMetaFlex && rosterMatches.length === 1) {
    verdict = "fake_flex";
    const only = rosterMatches[0];
    const unusedRole = metaRoles.find((mr) => mr.role !== only.role)?.role;
    const unusedPlayer = unusedRole ? oppLineup[unusedRole]?.player_name : null;
    verdictBadge = isTr ? "SAHTE FLEX (TEK OYUNCU)" : "FAKE FLEX (1 PLAYER)";
    verdictSummary = isTr
      ? `Metada ${metaRoles.slice(0, 2).map((m) => roleLabel(m.role, locale)).join("/")} esnek görünse de ${unusedPlayer ? `${unusedPlayer} (${roleLabel(unusedRole!, locale)}) 0 maç oynadı — ` : ""}${only.playerName} (${roleLabel(only.role, locale)}, ${only.games}m %${only.wrPct}) için %${Math.max(only.liveRoleProbPct, primaryConfidencePct)} net.`
      : `Pro meta flexes ${targetChamp} across ${metaRoles.slice(0, 2).map((m) => m.role.toUpperCase()).join("/")}, but ${unusedPlayer ? `${unusedPlayer} (${unusedRole!.toUpperCase()}) has 0 pro games — ` : ""}reads as ${only.playerName} (${only.role.toUpperCase()}, ${only.games}g ${only.wrPct}% WR).`;
  } else if (rosterMatches.length === 0) {
    verdict = "meta_unproven";
    verdictBadge = isTr ? "0 MAÇ · META DENEMESİ" : "0g ROSTER · META REACH";
    verdictSummary = isTr
      ? `${oppTeam.team_name} ilk 5'inde ${targetChamp} ile kayıtlı resmi maç yok (${primaryStarter?.player_name ?? roleLabel(primaryRole, locale)} için %${Math.round((cm?.patch_presence ?? 0) * 100)} yama varlığıyla meta/hazırlık seçimi).`
      : `No ${oppTeam.team_name} starter has official pro games on ${targetChamp} — reads as a patch-meta or scrim pocket pull for ${primaryStarter?.player_name ?? primaryRole.toUpperCase()} (${Math.round((cm?.patch_presence ?? 0) * 100)}% patch presence).`;
  } else {
    verdict = "single_role_lock";
    const main = rosterMatches[0];
    verdictBadge = isTr
      ? `NET ${roleLabel(main.role, locale).toUpperCase()} (%${primaryConfidencePct})`
      : `LOCKED ${main.role.toUpperCase()} (${primaryConfidencePct}%)`;
    verdictSummary = isTr
      ? `${main.playerName} (${roleLabel(main.role, locale)}): ${main.games} maç, %${main.wrPct} WR${main.avgGd14 !== null ? `, ort. ${main.avgGd14 >= 0 ? "+" : ""}${main.avgGd14} GD@14` : ""}${main.hotStreak ? " · Sıcak form" : ""}.`
      : `${main.playerName} (${main.role.toUpperCase()}): ${main.games} games, ${main.wrPct}% WR${main.avgGd14 !== null ? `, avg ${main.avgGd14 >= 0 ? "+" : ""}${main.avgGd14} GD@14` : ""}${main.hotStreak ? " · Hot form" : ""}.`;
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
          ? ourHit.games >= 3 && ourHit.raw_wr < 0.4
            ? -0.65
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
    const sc = (sp.lift - 1) * 1.8 + Math.max(0, sp.elo_edge * 14) + (oppHit ? Math.min(1.8, 0.4 + oppHit.games * 0.18) : 0);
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
  locale: Locale;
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
    locale,
  } = params;
  const isTr = locale === "tr";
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
  let maxThreatSlotLabel = interveningOppSlots[0].label;
  let maxSingleProb = 0;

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
      limit: 25,
      locale,
    });
    const hit = oppRecs.find((r) => r.champion === champion);
    const pSlot = hit ? Math.min(0.85, Math.max(0, hit.probability)) : 0;
    survivalProb *= 1 - pSlot;
    if (pSlot > maxSingleProb) {
      maxSingleProb = pSlot;
      maxThreatSlotLabel = oppSlot.label;
    }
  }

  const stealProbPct = Math.round((1 - survivalProb) * 100);
  const level: PickStealRisk["level"] =
    stealProbPct >= 22 ? "lock_now" : stealProbPct >= 10 ? "contested" : "delayable";

  const label =
    level === "lock_now"
      ? isTr
        ? `ŞİMDİ KİLİTLE · %${stealProbPct} çalınma`
        : `LOCK NOW · ${stealProbPct}% steal risk`
      : level === "contested"
        ? isTr
          ? `ÇEKİŞMELİ · %${stealProbPct} risk`
          : `CONTESTED · ${stealProbPct}% risk`
        : isTr
          ? `ERTELENEBİLİR · %${100 - stealProbPct} açık kalır`
          : `DELAYABLE · ${100 - stealProbPct}% survives`;

  const detail =
    level === "lock_now"
      ? isTr
        ? `${oppTeam.team_name} bir sonraki ${interveningOppSlots.length} turda (${maxThreatSlotLabel}) ${champion} alma/yasaklama ihtimali yüksek (%${stealProbPct}).`
        : `${oppTeam.team_name} has a ${stealProbPct}% chance to steal or ban ${champion} across their next ${interveningOppSlots.length} turn(s) (peak at ${maxThreatSlotLabel}).`
      : level === "contested"
        ? isTr
          ? `${oppTeam.team_name} aradaki ${interveningOppSlots.length} turda ${champion} için orta düzey tehdit (%${stealProbPct}).`
          : `Moderate ${stealProbPct}% chance ${oppTeam.team_name} contests ${champion} across ${interveningOppSlots.length} intervening turn(s).`
        : isTr
          ? `${champion} büyük olasılıkla bir sonraki seçimimize kadar açık kalır (%${100 - stealProbPct} hayatta kalma).`
          : `High survival (${100 - stealProbPct}%) until our next pick — safe to delay if prioritizing a higher-contest lane.`;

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
}

export interface RolePriorityAdvisorReport {
  perspective: "our" | "opp";
  slotLabel: string;
  headline: string;
  recommendedRole: Role;
  options: RolePriorityOption[];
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
  baseSuggestions: CoachFocusAwareSuggestion[];
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale: Locale;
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
    baseSuggestions,
    unavailable,
    comfortSlider,
    model,
    locale,
  } = params;

  if (slot.type !== "pick") return null;
  const isTr = locale === "tr";
  const openRoles = ROLES.filter((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.35);
  if (openRoles.length === 0) return null;

  // Ensure we have comp-guarded scoring over all 24 base candidates + any missing open-role backups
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
    locale,
    limit: Math.max(24, baseSuggestions.length),
  });

  const actingLockedByRole: Partial<Record<Role, string>> = {};
  for (const r of actingResolved) actingLockedByRole[r.primaryRole] = r.champion;

  const waitingByRole = new Map<Role, string>();
  for (const r of waitingResolved) {
    if (r.confidence >= 0.55) waitingByRole.set(r.primaryRole, r.champion);
  }

  const options: RolePriorityOption[] = [];

  for (const role of openRoles) {
    const starter = actingLineup[role];
    const starterPoolMap = new Map((starter?.pool ?? []).map((p) => [p.champion, p]));

    // Pick best legal comp-guarded candidate for THIS specific open role
    let picked = guardedPool.find((s) => {
      if (unavailable.has(s.champion)) return false;
      const cm = model.champions[s.champion];
      if (!cm) return false;
      const rp = cm.role_probs[role] ?? 0;
      const pe = starterPoolMap.get(s.champion);
      return s.role === role || rp >= 0.28 || Boolean(pe && pe.games >= 3 && pe.raw_wr >= 0.48);
    });

    if (!picked) {
      // Fallback: pick strongest available starter/meta champion for this open role
      const bestCm = Object.values(model.champions)
        .filter((cm) => {
          if (unavailable.has(cm.name)) return false;
          const rp = cm.role_probs[role] ?? 0;
          const pe = starterPoolMap.get(cm.name);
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
            locale,
          });
          return { cm, sc: cm.patch_presence * 2.4 + stSc + inc.delta, inc };
        })
        .sort((a, b) => b.sc - a.sc)[0];
      if (!bestCm) continue;
      picked = {
        champion: bestCm.cm.name,
        role,
        score: bestCm.sc,
        probability: 0.1,
        tags: [],
        reason: "",
        synergyBadges: bestCm.inc.badges,
        compGuardWarning: bestCm.inc.warning,
      };
    }

    const champ = picked.champion;
    const cm = model.champions[champ];
    if (!cm) continue;

    const pe = starterPoolMap.get(champ);
    const playerGames = pe?.games ?? 0;
    const playerWrPct = pe ? Math.round(pe.raw_wr * 100) : null;
    const blindSafetyPct = Math.round((cm.blind_safety ?? 0.55) * 100);
    const isFlex = ROLES.filter((r) => (cm.role_probs[r] ?? 0) >= 0.2).length >= 2;
    const enemyLaneChamp = waitingByRole.get(role) ?? null;
    const enemyRoleStillOpen = (waitingOpenRoleProbs[role] ?? 0) >= 0.35;

    // 1. Check direct lane counter advantage if enemy already showed this lane!
    let directCounterEdge = 0;
    let directCounterGd14: number | null = null;
    if (enemyLaneChamp) {
      const lc = model.lane_counters.find(
        (x) => x.role === role && x.champ === champ && x.vs === enemyLaneChamp && x.games >= 4
      );
      if (lc) {
        directCounterEdge = lc.elo_edge;
        directCounterGd14 = lc.avg_gd14;
      }
    }

    // 2. Check steal / contest pressure (enemy also has this role open AND plays or high-meta contests it)
    const enemyStarterSameRole = waitingLineup[role];
    const enemyStarterHit = enemyStarterSameRole?.pool?.find((p) => p.champion === champ);
    const highStealContest =
      enemyRoleStillOpen &&
      ((enemyStarterHit && enemyStarterHit.games >= 3 && enemyStarterHit.raw_wr >= 0.45) ||
        cm.patch_presence >= 0.38);

    // 3. Compute Role-Order Advantage Score (`priorityScore`)
    let priorityScore = picked.score * 0.42;
    const whyParts: string[] = [];

    if (enemyLaneChamp && (directCounterEdge >= 0.015 || (directCounterGd14 ?? 0) >= 150)) {
      priorityScore += 1.45;
      whyParts.push(
        isTr
          ? `${enemyLaneChamp} göründü → counter fırsatı (+${(directCounterEdge * 100).toFixed(1)}% Δ₂)`
          : `${enemyLaneChamp} shown → counter window (+${(directCounterEdge * 100).toFixed(1)}% Δ₂)`
      );
    } else if (enemyLaneChamp) {
      priorityScore += 0.45;
      whyParts.push(
        isTr ? `Rakip ${enemyLaneChamp} gösterdi — eşleşme net` : `Enemy showed ${enemyLaneChamp} — known matchup`
      );
    }

    if (highStealContest) {
      priorityScore += 0.9;
      whyParts.push(
        enemyStarterHit && enemyStarterHit.games >= 3
          ? isTr
            ? `${enemyStarterSameRole?.player_name} havuzunda (${enemyStarterHit.games}m) — çalınma riski`
            : `Contested by ${enemyStarterSameRole?.player_name} (${enemyStarterHit.games}g)`
          : isTr
            ? `Yüksek yama önceliği (%${Math.round(cm.patch_presence * 100)}) — açık kalmayabilir`
            : `High patch contest (${Math.round(cm.patch_presence * 100)}%) — likely taken`
      );
    }

    if (slot.phase === 1 && !enemyLaneChamp) {
      if (isFlex) {
        priorityScore += 0.72;
        whyParts.push(isTr ? "Çoklu rol Flex — koridoru gizler" : "Multi-role Flex — disguises draft");
      }
      if (blindSafetyPct >= 66) {
        priorityScore += 0.55;
        whyParts.push(isTr ? `Güvenli kör seçim (%${blindSafetyPct})` : `Safe blind (${blindSafetyPct}%)`);
      } else if ((role === "top" || role === "mid") && blindSafetyPct < 56) {
        priorityScore -= 0.95;
        whyParts.push(
          isTr
            ? `Kör riski (%${blindSafetyPct}) — R4/R5 counter için ertelemek daha güvenli`
            : `Counterable blind (${blindSafetyPct}%) — better saved for R4/R5 counter`
        );
      }
      // Classic pro pick-order tempo: JGL/SUP/BOT are safer Phase-1 anchors than pure melee Top
      if (role === "jungle" || role === "support") priorityScore += 0.35;
      else if (role === "bot") priorityScore += 0.2;
      else if (role === "top" && !isFlex && blindSafetyPct < 64) priorityScore -= 0.3;
    }

    if (picked.synergyBadges && picked.synergyBadges.length > 0) {
      priorityScore += 0.55;
    }
    if (picked.compGuardWarning) {
      priorityScore -= 0.9;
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
            ? `, ${directReply.lc.avg_gd14 >= 0 ? "+" : ""}${Math.round(directReply.lc.avg_gd14)} GD@14`
            : "";
        enemyReply = {
          champion: directReply.lc.champ,
          role,
          playerName: enemyStarterSameRole?.player_name ?? roleLabel(role, locale),
          playerGames: directReply.eHit?.games ?? 0,
          detail: isTr
            ? `Koridor counter'ı (+${(directReply.lc.elo_edge * 100).toFixed(1)}% Δ₂${gdStr}${directReply.eHit ? ` · ${directReply.eHit.games}m` : ""})`
            : `Lane counter (+${(directReply.lc.elo_edge * 100).toFixed(1)}% Δ₂${gdStr}${directReply.eHit ? ` · ${directReply.eHit.games}g` : ""})`,
        };
      }
    }
    if (!enemyReply) {
      // Otherwise predict opponent's strongest available open-role response (counter-lift or synergy with waitingPicks)
      const waitingOpenRoles = ROLES.filter((r) => (waitingOpenRoleProbs[r] ?? 0) >= 0.35);
      let bestResp: { champ: string; r: Role; plName: string; games: number; sc: number; reason: string } | null = null;
      for (const wr of waitingOpenRoles) {
        const wPl = waitingLineup[wr];
        const wPool = new Map((wPl?.pool ?? []).map((p) => [p.champion, p]));
        for (const wCm of Object.values(model.champions)) {
          if (unavailable.has(wCm.name) || wCm.name === champ) continue;
          if ((wCm.role_probs[wr] ?? 0) < 0.32 && !(wPool.get(wCm.name)?.games ?? 0 >= 3)) continue;
          if (wCm.patch_presence < 0.06 && !(wPool.get(wCm.name)?.games ?? 0 >= 2)) continue;
          const wHit = wPool.get(wCm.name);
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
                ? isTr
                  ? `${synAlly} ile 2v2 sinerji kurar`
                  : `Pairs with ${synAlly} (2v2 synergy)`
                : ctrLift >= 0.25
                  ? isTr
                    ? `${champ} karşısında 5v5 yanıt`
                    : `5v5 answer into ${champ}`
                  : isTr
                    ? `${wPl?.player_name ?? roleLabel(wr, locale)} öncelikli hamle (%${Math.round(wCm.patch_presence * 100)} yama)`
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
          if ((oCm.role_probs[or] ?? 0) < 0.3 && !(oPool.get(oCm.name)?.games ?? 0 >= 3)) continue;
          if (oCm.patch_presence < 0.05 && !(oPool.get(oCm.name)?.games ?? 0 >= 2)) continue;
          const oHit = oPool.get(oCm.name);
          const inc = evaluateIncrementalPickSynergy({
            candidate: oCm.name,
            role: or,
            lockedByRole: nextLocked,
            allyPicks: nextPicks,
            oppPicks: waitingPicks,
            starterGames: oHit?.games ?? 0,
            model,
            locale,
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
        comboPlan = isTr
          ? `Sonraki tur açar: ${bestNext.partner} (${roleLabel(bestNext.pRole, locale)}) — ${bestNext.label}`
          : `Unlocks next turn: ${bestNext.partner} (${bestNext.pRole.toUpperCase()}) — ${bestNext.label}`;
      }
    }

    const isDelayRecommended =
      slot.phase === 1 &&
      !enemyLaneChamp &&
      !highStealContest &&
      !isFlex &&
      (role === "top" || role === "mid") &&
      blindSafetyPct < 56;

    const verdict: RolePriorityOption["verdict"] = isDelayRecommended
      ? "delay_counter"
      : highStealContest || (enemyLaneChamp && directCounterEdge >= 0.015) || immediateBadges.length > 0
        ? "lock_now"
        : "strong";

    const verdictLabel =
      verdict === "lock_now"
        ? isTr
          ? "ŞİMDİ AVANTAJLI"
          : "LOCK NOW"
        : verdict === "delay_counter"
          ? isTr
            ? "ERTELE (R4/R5)"
            : "DELAY (R4/R5)"
          : isTr
            ? "GÜÇLÜ OPSİYON"
            : "SOLID LOCK";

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
        (isTr
          ? `${roleLabel(role, locale)} açık — %${Math.round(cm.patch_presence * 100)} yama varlığı`
          : `${role.toUpperCase()} open — ${Math.round(cm.patch_presence * 100)}% patch presence`),
      enemyReply,
      comboPlan,
      comboPartnerChamp,
      synergyBadges: immediateBadges,
      warning: picked.compGuardWarning,
    });
  }

  if (options.length === 0) return null;
  options.sort((a, b) => b.priorityScore - a.priorityScore);
  const top = options[0];

  const headline = isOurTurn
    ? isTr
      ? `Şimdi en avantajlı rol: ${roleLabel(top.role, locale)} (${top.champion}) — ${top.whyNow}`
      : `Best role to lock now: ${top.role.toUpperCase()} (${top.champion}) — ${top.whyNow}`
    : isTr
      ? `${actingTeam.team_name} önceliği: ${roleLabel(top.role, locale)} (${top.champion}) — ${top.whyNow}`
      : `${actingTeam.team_name} likely prioritizes: ${top.role.toUpperCase()} (${top.champion}) — ${top.whyNow}`;

  return {
    perspective: isOurTurn ? "our" : "opp",
    slotLabel: slot.label,
    headline,
    recommendedRole: top.role,
    options,
  };
}







