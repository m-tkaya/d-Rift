import { presenceLabel } from "../meta-window";
import {
  evaluateIncrementalPickSynergy
} from "../comp-synergy";
import type {
  ResolvedPickRole
} from "../draft-engine";
import {
  ROLES
} from "../draft-engine";
import { possessive, roleLabel } from "../i18n";
import {
  isComfortPoolEntry,
  isLowWrComfort,
  isPlanPick,
  isPlanReadyEntry,
  isVetoedBy
} from "../player-data";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale, PlayerProfile,
  Role, TeamDossier
} from "../types";
import { type CoachFocusAwareSuggestion, applyCoachPickCompGuard } from "./coach-focus";
import { type PickStealRisk } from "./opponent-lockin";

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
  /** Live remaining proven comfort picks (3+ stage games) for this starter after live bans/burns. */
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
      hasCoachAdded: boolean;
    }
  >();
  let anyRolePinched = false;
  for (const r of openRoles) {
    const st = actingLineup[r];
    const pool = st?.pool ?? [];
    const provenAll = pool.filter(isPlanReadyEntry);
    const totalComfort = provenAll.length;
    const openComfort = provenAll.filter((p) => !unavailable.has(p.champion));
    const remainingComfort = openComfort.length;
    // A losing pick counts as comfort, but it does not relieve a pinch.
    const openWinning = openComfort.filter((p) => !isLowWrComfort(p)).length;
    const starterChampSet = new Set(pool.filter((p) => p.games >= 2).map((p) => p.champion));
    const enemyBansInRole = enemyBans.filter((b) => {
      const bCm = model.champions[b];
      if (!bCm) return false;
      return (bCm.active_role_probs[r] ?? 0) >= 0.35 || starterChampSet.has(b);
    }).length;
    const isPinchUrgent =
      totalComfort >= 3 &&
      openWinning <= 2 &&
      (enemyBansInRole >= 2 ||
        (openWinning <= 1 && enemyBansInRole >= 1) ||
        (openWinning <= 1 && totalComfort >= 4));
    const isDeepPool = remainingComfort >= 8 && !isPinchUrgent;
    if (isPinchUrgent) anyRolePinched = true;
    roleDepthInfo.set(r, {
      totalComfort,
      remainingComfort,
      enemyBansInRole,
      isPinchUrgent,
      isDeepPool,
      hasCoachAdded: openComfort.some((p) => p.coachReady && !isComfortPoolEntry(p)),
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
        if (unavailable.has(s.champion) || usedChamps.has(s.champion) || isVetoedBy(starter, s.champion)) return false;
        return s.role === role;
      }) ??
      guardedPool.find((s) => {
        if (unavailable.has(s.champion) || usedChamps.has(s.champion) || isVetoedBy(starter, s.champion)) return false;
        const cm = model.champions[s.champion];
        if (!cm) return false;
        const rp = cm.active_role_probs[role] ?? 0;
        const pe = starterPoolMap.get(s.champion);
        return rp >= 0.28 || Boolean(pe && isPlanPick(pe, 3, 0.48));
      });

    if (!picked) {
      // Fallback: strongest available legal starter/meta champion for this open role (never duplicate or 0-pro-game)
      const bestCm = Object.values(model.champions)
        .filter((cm) => {
          if (unavailable.has(cm.name) || usedChamps.has(cm.name) || isVetoedBy(starter, cm.name)) return false;
          const pe = starterPoolMap.get(cm.name);
          if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && (pe?.games ?? 0) === 0) return false;
          const rp = cm.active_role_probs[role] ?? 0;
          return rp >= 0.28 || Boolean(pe && isPlanPick(pe, 3, 0.48));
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
    const playerWrPct = pe && pe.games > 0 ? Math.round(pe.raw_wr * 100) : null;
    const blindSafetyPct = Math.round((cm.blind_safety ?? 0.55) * 100);
    const isFlex = ROLES.filter((r) => (cm.active_role_probs[r] ?? 0) >= 0.2).length >= 2;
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
    const depthWord = depth?.hasCoachAdded ? "ready" : "comfort";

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
        `Pinch alert: ${remainingComfort} ${depthWord} ${remainingComfort === 1 ? "pick" : "picks"} left${banClause} — lock before Phase-2 bans`
      );
    } else if (isDeepPool && anyRolePinched) {
      priorityScore -= 1.25;
      whyParts.push(`Deep pool (${remainingComfort} ${depthWord}) — safe to hold later`);
    } else if (remainingComfort >= 9 && slot.phase === 1 && !enemyLaneChamp && !highStealContest && !isTopCoachCall) {
      priorityScore -= 0.25;
      whyParts.push(`Deep pool (${remainingComfort} ${depthWord})`);
    }

    if (enemyLaneChamp && (directCounterEdge >= 0.015 || (directCounterGd14 ?? 0) >= 150)) {
      priorityScore += 1.45;
      whyParts.push(
        `${enemyLaneChamp} shown → counter window (+${(directCounterEdge * 100).toFixed(1)}% matchup edge)`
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
          : `High patch contest (${presenceLabel(cm.patch_presence, [actingTeam, waitingTeam], "presence")}) — likely taken`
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
      whyParts.push(`Top coach call (${presenceLabel(cm.patch_presence, [actingTeam, waitingTeam], "patch presence")})`);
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
          detail: `Lane counter (+${(directReply.lc.elo_edge * 100).toFixed(1)}% matchup edge${gdStr}${directReply.eHit ? ` · ${directReply.eHit.games} ${directReply.eHit.games === 1 ? "game" : "games"}` : ""})`,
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
          if (unavailable.has(wCm.name) || wCm.name === champ || isVetoedBy(wPl, wCm.name)) continue;
          const wHit = wPool.get(wCm.name);
          if (wCm.pro_picks < 5 && wCm.patch_presence < 0.01 && !wHit) continue;
          if ((wCm.active_role_probs[wr] ?? 0) < 0.32 && !(wHit && wHit.games >= 3)) continue;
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
                  : `${wPl?.player_name ?? wr.toUpperCase()} priority pick (${presenceLabel(wCm.patch_presence, [actingTeam, waitingTeam], "meta")})`;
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
          if (unavailable.has(oCm.name) || oCm.name === champ || isVetoedBy(oPl, oCm.name)) continue;
          const oHit = oPool.get(oCm.name);
          if ((oCm.active_role_probs[or] ?? 0) < 0.3 && !(oHit && oHit.games >= 3)) continue;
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
        `${role.toUpperCase()} open — ${presenceLabel(cm.patch_presence, [actingTeam, waitingTeam], "patch presence")}`,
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
