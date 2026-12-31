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

import type { ScrimIntelEntry } from "./pool-overrides";
import { shortTeamLabel } from "./stage-export";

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

export function classifySideIdentity(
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

export function summarizeCompMetrics(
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

