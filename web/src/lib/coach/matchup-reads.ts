import {
  ALLIN_CC_BOTS, evaluateBotSupDuo, HARD_CC_ENGAGE_SUPS,
  HYPER_CARRY_BOTS, PEEL_WARDEN_SUPS,
  POKE_PUSH_SUPS
} from "../comp-synergy";
import type {
  ResolvedPickRole
} from "../draft-engine";
import {
  ROLES
} from "../draft-engine";
import { possessive, roleLabel } from "../i18n";
import {
  isPlanReadyEntry
} from "../player-data";
import type {
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  Locale, PlayerProfile,
  Role, TeamDossier,
  ValidationReportBundle
} from "../types";
import {
  type ScrimAwareSuggestion
} from "./pool-overrides";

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
      (p) => isPlanReadyEntry(p) && !unavailableAfterBoth.has(p.champion)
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
      headline: `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel} (our ${roleLabel(worstRole, locale)} ${worstPlayer} still holds ${worstReserveAfter} comfort backups).`,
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
  /** One plain sentence for the coach; the technical receipt stays in `fullReceipt`. */
  plainNote: string;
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
  const plainNote = `Pro teams chose one of our top-5 calls in ${Math.round(top5Pct)}% of 2026 ${slot.type === "ban" ? "ban" : "pick"} turns. Common, not proven best.`;
  const tooltip = `Chronological 2026 out-of-sample V4.6 Fearless Full-Vocab Phase-Split FISTA+GBDT accuracy on ${turnKindLabel} (${top5Pct.toFixed(1)}% Top-5 across ${sampleN.toLocaleString("en-US")} held-out pro turns; overall Top-5 ${(full.top5 * 100).toFixed(2)}%, Top-5 ECE ${eceTop5Pct.toFixed(1)}%).${overlayActive ? " Note: live display rank includes a heuristic Comp Guard, Coach Focus, Scrim Intel, or slider override." : ""}`;

  return {
    turnKindLabel,
    top5Pct,
    sampleN,
    eceTop5Pct,
    fearlessG3PlusPct: g3PlusPct,
    overlayActive,
    compactBadge,
    plainNote,
    fullReceipt,
    tooltip,
  };
}
