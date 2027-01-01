import type {
  ResolvedPickRole
} from "../draft-engine";
import {
  applyCoachBanDisplayGuard,
  buildBanPlan,
  enrichSuggestionsWithTwoPlyExpectimax, openPlanBans, recommendSlotActions,
  ROLES,
  type ActionSuggestion
} from "../draft-engine";
import {
  isVetoedBy, vetoBlockedChampions
} from "../player-data";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier
} from "../types";
import {
  applyScrimIntelOverlay
} from "./pool-overrides";
import { type ScrimIntelEntry } from "./shared";
import { type CoachDraftFocus, type CoachFocusAwareSuggestion, applyCoachFocusOverlay, applyCoachPickCompGuard } from "./coach-focus";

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

  // A coach veto removes the champion from that side's own pick calls. The other side can still pick it, and bans are unaffected.
  const vetoBlocked = slot.type === "pick" ? vetoBlockedChampions(actingLineup) : new Set<string>();
  const pickable = vetoBlocked.size > 0 ? new Set([...unavailable, ...vetoBlocked]) : unavailable;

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
    unavailable: pickable,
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
          unavailable: pickable,
          model,
          locale,
          limit: 24,
        })
      : applyScrimIntelOverlay({
          suggestions: slotSuggestions,
          targetTeamScrimIntel: oppScrimIntel,
          mode: "opp_pick",
          unavailable: pickable,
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
      unavailable: pickable,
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
      unavailable: pickable,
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

  if (slot.type === "pick") {
    // A champion another starter plays stays available, but never for the player who vetoed it.
    displayedSuggestions = displayedSuggestions.filter((s) => !isVetoedBy(actingLineup[s.role], s.champion));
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
            s.twoPly.expectedDeltaPp >= 0)
      );
      const negEvBans = isPhase2
        ? baseList.filter(
            (s) =>
              s.safeToBan !== false &&
              !isProtectedTacticalBan(s) &&
              s.twoPly !== undefined &&
              s.twoPly.expectedDeltaPp < 0
          ).sort((a, b) => (b.twoPly?.expectedDeltaPp ?? 0) - (a.twoPly?.expectedDeltaPp ?? 0))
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

  // Phase 1: our call follows the shared ban plan. Only the coach's own input (scrim intel, a chosen focus) goes first.
  if (isOurTurn && slot.type === "ban" && slot.phase === 1) {
    const plan = buildBanPlan({ ourTeam, oppTeam, ourLineup, oppLineup, burned: burnedSet, gameNumber, model });
    const coachInput = activeHeroSuggestions.filter(
      (s) => s.safeToBan !== false && (s.scrimAlert?.threat === "must_ban" || (coachFocus !== "balanced" && s.focusNote))
    );
    const plannedBans = openPlanBans(plan, unavailable, plannedOwnChamps).map((b): CoachFocusAwareSuggestion => {
      const live = activeHeroSuggestions.find((s) => s.champion === b.champion);
      const twoPly = b.suggestion.twoPly && {
        ...b.suggestion.twoPly,
        worstReplySlotLabel: nextOppPickSlot?.label ?? "",
        worstReplyChamp: unavailable.has(b.suggestion.twoPly.worstReplyChamp)
          ? ""
          : b.suggestion.twoPly.worstReplyChamp,
      };
      return {
        ...b.suggestion,
        banPlanReason: b.why,
        ...(live ? { probability: live.probability, scrimAlert: live.scrimAlert, focusNote: live.focusNote } : {}),
        ...(plannedOwnChamps.has(b.champion)
          ? { safeToBan: false, ownComfortWarning: live?.ownComfortWarning ?? "Planned blueprint pick — do not self-ban" }
          : {}),
        twoPly,
      };
    });
    const seen = new Set<string>();
    activeHeroSuggestions = [...coachInput, ...plannedBans, ...activeHeroSuggestions]
      .filter((s) => !seen.has(s.champion) && Boolean(seen.add(s.champion)))
      .slice(0, displayLimit);
  }

  return {
    slotSuggestions,
    pickBaseSuggestions,
    displayedSuggestions,
    enrichedDisplayedSuggestions,
    activeHeroSuggestions,
  };
}
