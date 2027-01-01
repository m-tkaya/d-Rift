"use client";

import { presenceLabel } from "@/lib/meta-window";
import React, { memo, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Crosshair,
  Radar,
  Shield,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { ChampAvatar, ChampSplashBackdrop } from "../ChampAvatar";
import type {
  Bot2v2MatchupRead,
  CoachFocusAwareSuggestion,
  DeniedFallbackAlert,
  DraftVerdict,
  FiveAxisCompAudit,
  PickStealRisk,
  RolePriorityAdvisorReport,
  TurnCalibrationReceipt,
  TwoPlyReplyRead,
} from "@/lib/pro-coach";
import { DraftVerdictCard } from "./DraftVerdictCard";
import { plainTag, plainTurnLabel, possessive, roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

interface AiCallCardProps {
  isDraftComplete: boolean;
  isOurTurn: boolean;
  gameNumber: number;
  activeIdx: number;
  activeSlot: DraftTurnSlot | undefined;
  actingTeam: TeamDossier;
  waitingTeam: TeamDossier;
  actingLineup: Record<Role, PlayerProfile>;
  waitingLineup: Record<Role, PlayerProfile>;
  actingPicks: string[];
  waitingPicks: string[];
  slotSuggestions: CoachFocusAwareSuggestion[];
  deniedFallbacks?: DeniedFallbackAlert[];
  stealRisk?: PickStealRisk | null;
  twoPlyReply?: TwoPlyReplyRead | null;
  turnCalibration?: TurnCalibrationReceipt | null;
  comfortSlider: number;
  onComfortSliderChange?: (v: number) => void;
  onLockChampion: (champ: string) => void;
  onCompleteGame: (ourWon: boolean) => void;
  onOpenTransitionModal?: (ourWon: boolean) => void;
  onResetSeries?: () => void;
  seriesFormat?: "bo1" | "bo3" | "bo5";
  seriesScore?: { our: number; opp: number };
  fiveAxis?: FiveAxisCompAudit;
  verdict?: DraftVerdict;
  bot2v2Read?: Bot2v2MatchupRead | null;
  onCopyDraftReview?: () => void;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourMapSide?: MapSide;
  ourOpenRoleProbs?: Record<Role, number>;
  unavailable?: Set<string>;
  rolePriorityReport?: RolePriorityAdvisorReport | null;
  metaWindow: string;
  rankMode?: "policy" | "ev";
  onRankModeChange?: (mode: "policy" | "ev") => void;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Generates 2–3 plain coach-language sentences explaining WHY the #1 AI recommendation wins here,
 * grounded strictly in real player pool stats, lane counters, 2v2 synergies, and patch meta presence.
 * On BAN turns, strictly references `waitingTeam` / `waitingLineup` (never confuses acting team's own player!).
 */
function buildPlainCoachSentences(params: {
  rec: CoachFocusAwareSuggestion;
  alternatives: CoachFocusAwareSuggestion[];
  isBan: boolean;
  isOurTurn: boolean;
  actingTeam: TeamDossier;
  waitingTeam: TeamDossier;
  actingLineup: Record<Role, PlayerProfile>;
  waitingLineup: Record<Role, PlayerProfile>;
  actingPicks: string[];
  waitingPicks: string[];
  metaWindow: string;
  model: DraftModelBundle;
  locale: Locale;
}): string[] {
  const {
    rec,
    alternatives,
    isBan,
    isOurTurn,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    metaWindow,
    model,
    locale,
  } = params;
  const sentences: string[] = [];
  const champEntry = model.champions[rec.champion];
  const presencePct = Math.round((champEntry?.patch_presence ?? 0) * 100);
  const presence = presenceLabel(champEntry?.patch_presence ?? 0, [actingTeam, waitingTeam]);

  if (rec.scrimAlert) {
    const a = rec.scrimAlert;
    const noteSuffix = a.note ? ` — "${a.note}"` : "";
    sentences.push(
      `Private Scrim Intel: ${a.playerName} (${roleLabel(a.role, locale)}) is flagged on ${a.champion} as ${a.threat === "must_ban" ? "Must-Ban" : "Watch"}${noteSuffix}.`
    );
  }
  if (rec.focusNote) {
    const trimmed = rec.focusNote.trim();
    sentences.push(/[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`);
  }
  if (rec.compGuardNote) {
    const trimmed = rec.compGuardNote.trim();
    sentences.push(/[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`);
  }
  if (rec.banPlanReason) sentences.push(`Ban plan: ${rec.banPlanReason}.`);
  if (!rec.banPlanReason && rec.tags.includes("Comp Deny") && rec.reason) {
    const trimmed = rec.reason.trim();
    sentences.push(/[.!?]$/.test(trimmed) ? `Breaks their comp: ${trimmed}` : `Breaks their comp: ${trimmed}.`);
  }

  const isPositiveSynergy = (sp: DraftModelBundle["synergy_pairs"][number]) =>
    (sp.lift >= 1.2 && sp.elo_edge >= 0.0) ||
    (sp.duo_lock_threat === true && sp.lift >= 1.15 && sp.elo_edge >= -0.01);

  if (isBan) {
    // 1. Check ONLY the target team (`waitingTeam` / `waitingLineup`) player pool & priority denial drop-off
    const targetPlayer = waitingLineup[rec.role];
    const targetPoolHit = targetPlayer?.pool?.find((p) => p.champion === rec.champion);
    const activeWaitingNames = new Set(
      Object.values(waitingLineup)
        .filter(Boolean)
        .map((p) => p.player_name)
    );
    const denialCard =
      waitingTeam.how_to_win.find(
        (c) =>
          c.type === "priority_denial" &&
          c.champion === rec.champion &&
          c.role === rec.role &&
          targetPlayer !== undefined &&
          c.player_name === targetPlayer.player_name
      ) ??
      waitingTeam.how_to_win.find(
        (c) =>
          c.type === "priority_denial" &&
          c.champion === rec.champion &&
          c.role === rec.role &&
          activeWaitingNames.has(c.player_name)
      );

    // Role-aware KDA / GD@14m / KP% threat quality helper:
    // - Carry roles (MID/BOT/non-tank TOP/JGL): high KDA + positive GD@14m confirms solo carry dominance;
    //   high WR paired with BOTH low KDA (<2.5) AND negative GD@14m (<-250g) across >=3 games signals
    //   lower ban urgency than win rate alone suggests.
    // - Tank / Engage / Support roles: NEVER penalize KDA (dying to start fights wins games); surface KP% instead!
    const isTankOrSupport =
      rec.role === "support" ||
      Boolean(champEntry?.is_tank) ||
      (champEntry?.frontline ?? 0) >= 2.5;
    const formatQualityClause = (hit: PlayerProfile["pool"][number] | undefined): string => {
      if (!hit || hit.games < 2) return "";
      const kda = hit.avg_kda;
      const gd = hit.avg_gd14;
      const kp = hit.avg_kp;
      if (!isTankOrSupport) {
        if (
          hit.games >= 3 &&
          hit.raw_wr >= 0.55 &&
          kda !== null &&
          kda !== undefined &&
          kda < 2.5 &&
          gd !== null &&
          gd !== undefined &&
          gd < -250
        ) {
          return ` — though modest lane/KDA metrics (${kda.toFixed(1)} KDA, ${Math.round(gd)}g @14m) suggest lower ban urgency than record alone`;
        }
        if (
          kda !== null &&
          kda !== undefined &&
          kda >= 4.5 &&
          gd !== null &&
          gd !== undefined &&
          gd >= 200
        ) {
          return ` (${kda.toFixed(1)} KDA, +${Math.round(gd)}g @14m)`;
        }
      } else if (kp !== null && kp !== undefined && kp >= 68) {
        return ` (${Math.round(kp)}% KP)`;
      }
      return "";
    };

    if (rec.fearlessBanNote) {
      sentences.push(rec.fearlessBanNote);
    } else if (rec.banPlanReason) {
      // The plan sentence already carries the player's record.
    } else if (denialCard && (denialCard.with_n ?? 0) >= 3 && (denialCard.with_wr ?? 0) >= 0.5) {
      const k = denialCard.with_k ?? 0;
      const n = denialCard.with_n ?? 0;
      const wr = Math.round((denialCard.with_wr ?? 0) * 100);
      const drop = Math.round((denialCard.wr_drop_when_denied ?? 0) * 100);
      const qClause = formatQualityClause(targetPoolHit);
      sentences.push(
        `${denialCard.player_name} (${waitingTeam.team_name}) is ${k}W–${n - k}L (${wr}%) on ${rec.champion}${qClause}${drop >= 5 ? ` — denying it cuts team WR by ${drop}pp` : ""}.`
      );
    } else if (targetPoolHit && targetPoolHit.games >= 2 && targetPoolHit.raw_wr >= 0.45) {
      const wr = Math.round(targetPoolHit.raw_wr * 100);
      const qClause = formatQualityClause(targetPoolHit);
      const hotClause =
        targetPoolHit.hot_streak && targetPoolHit.games >= 3
          ? " · hot streak"
          : "";
      sentences.push(
        `${targetPlayer.player_name} (${waitingTeam.team_name}) is ${targetPoolHit.wins}W–${targetPoolHit.games - targetPoolHit.wins}L (${wr}%) on ${rec.champion}${qClause}${hotClause}.`
      );
    } else if (targetPoolHit && targetPoolHit.games >= 3) {
      const wrPct = Math.round(targetPoolHit.raw_wr * 100);
      const qClause = formatQualityClause(targetPoolHit);
      sentences.push(
        targetPoolHit.raw_wr < 0.45
          ? `${targetPlayer.player_name} (${waitingTeam.team_name}) has ${targetPoolHit.games} stage games on ${rec.champion} — frequent pick despite ${wrPct}% WR${qClause}.`
          : `${targetPlayer.player_name} (${waitingTeam.team_name}) holds ${targetPoolHit.games} stage games (${wrPct}% WR) on ${rec.champion}${qClause}.`
      );
    }

    // 2. Check active positive 2v2 synergy threat with already-locked target-team picks
    const synergyThreat = model.synergy_pairs
      .filter(
        (sp) =>
          isPositiveSynergy(sp) &&
          ((sp.a === rec.champion && waitingPicks.includes(sp.b)) ||
            (sp.b === rec.champion && waitingPicks.includes(sp.a)))
      )
      .sort((a, b) => b.lift - a.lift)[0];
    if (synergyThreat) {
      const partner = synergyThreat.a === rec.champion ? synergyThreat.b : synergyThreat.a;
      const partnerCm = model.champions[partner];
      const partnerRole = partnerCm
        ? (Object.entries(partnerCm.active_role_probs) as Array<[Role, number]>).sort((a, b) => b[1] - a[1])[0]?.[0]
        : undefined;
      const isBotDuo =
        (rec.role === "bot" && partnerRole === "support") ||
        (rec.role === "support" && partnerRole === "bot");
      const isMidJglDuo =
        (rec.role === "mid" && partnerRole === "jungle") ||
        (rec.role === "jungle" && partnerRole === "mid");
      const pairKind = isBotDuo
        ? "bot 2v2 pairing"
        : isMidJglDuo
          ? "mid–jungle 2v2 pairing"
          : "combo pairing";
      sentences.push(
        `Breaks a high-synergy ${pairKind} with ${possessive(waitingTeam.team_name)} locked ${partner} (${synergyThreat.games} pro games).`
      );
    }

    // 3. Patch priority / safety context (ONLY say "without touching comfort pool" if acting starter truly lacks >=3g volume!)
    // On asymmetric overrides (e.g. Canyon 13W-2L 87% Vi vs Oner 3W-3L 50% Vi), honestly disclose the trade-off!
    const trulySafe = Boolean(rec.safeToBan) && !rec.ownComfortWarning;
    const actingRoleStarter = actingLineup[rec.role];
    const actingOwnHit = actingRoleStarter?.pool?.find((p) => p.champion === rec.champion);
    const actingHasOwnVolume = Boolean(
      actingOwnHit && actingOwnHit.games >= 3 && actingOwnHit.raw_wr >= 0.4
    );
    if (presencePct >= 25) {
      const patchClause = `(${metaWindow})`;
      if (trulySafe && actingHasOwnVolume && actingOwnHit && actingRoleStarter) {
        const ownWrPct = Math.round(actingOwnHit.raw_wr * 100);
        sentences.push(
          `${presence} ${patchClause} — ${possessive(waitingTeam.team_name)} threat outweighs ${possessive(actingRoleStarter.player_name)} ${actingOwnHit.wins}W–${actingOwnHit.games - actingOwnHit.wins}L (${ownWrPct}%) sample.`
        );
      } else {
        const safeClause = trulySafe
          ? isOurTurn
            ? ` without touching ${possessive(actingTeam.team_name)} comfort pool`
            : ` without hurting ${possessive(actingTeam.team_name)} own lineup`
          : "";
        sentences.push(
          `${presence} ${patchClause}${safeClause}.`
        );
      }
    }
  } else {
    // PICK explanation
    const ourPlayer = actingLineup[rec.role];
    const poolHit = ourPlayer?.pool?.find((p) => p.champion === rec.champion);
    if (poolHit && poolHit.games >= 2) {
      const wr = Math.round(poolHit.raw_wr * 100);
      const gdRounded = poolHit.avg_gd14 !== null ? Math.round(poolHit.avg_gd14) : null;
      const gd14Note =
        gdRounded !== null && Math.abs(gdRounded) >= 120
          ? ` (${gdRounded >= 0 ? `+${gdRounded} gold lead` : `${gdRounded} gold deficit`} at 14 min)`
          : "";
      if (poolHit.games === 2 && poolHit.raw_wr === 0) {
        sentences.push(
          `${ourPlayer.player_name} is 0W–2L in a small 2-game sample on ${rec.champion}${gd14Note}.`
        );
      } else {
        sentences.push(
          `${ourPlayer.player_name} is ${poolHit.wins}W–${poolHit.games - poolHit.wins}L (${wr}%) on ${rec.champion}${gd14Note}.`
        );
      }

      // Transparent coaching trade-off when active patch priority or Comp Guard outweighs a low historical WR
      if (rec.rosterFit?.status === "low_wr_comfort") {
        const comfortAlt = alternatives.find(
          (alt) => alt.rosterFit?.status === "proven_comfort"
        );
        const altPlayer = comfortAlt ? actingLineup[comfortAlt.role] : undefined;
        const altPool = comfortAlt
          ? altPlayer?.pool?.find((p) => p.champion === comfortAlt.champion)
          : undefined;
        const altWr = altPool ? Math.round(altPool.raw_wr * 100) : null;
        const rankLead = rec.compGuardApplied
          ? `Promoted to #1 by Comp Guard (${presence})`
          : `Ranked #1 on active patch priority (${presence})`;
        sentences.push(
          comfortAlt && altWr !== null
            ? `${rankLead} despite ${wr}% player WR — pivot to proven comfort (${comfortAlt.champion}, ${altWr}% WR) below if you prefer comfort.`
            : `${rankLead} and role pressure despite ${wr}% historical WR.`
        );
      }
    } else if (ourPlayer) {
      const metaTierLabel =
        presencePct >= 25
          ? `High-priority patch pick (${presence})`
          : presencePct >= 10
            ? `Active meta option (${presence})`
            : `Situational / pocket option (${presence})`;
      sentences.push(
        `${metaTierLabel} filling ${possessive(ourPlayer.player_name)} open ${roleLabel(rec.role, locale)} slot.`
      );
    }

    const laneCounter = model.lane_counters.find(
      (lc) =>
        lc.role === rec.role &&
        lc.champ === rec.champion &&
        waitingPicks.includes(lc.vs) &&
        lc.games >= 3
    );
    if (laneCounter && laneCounter.avg_gd14 !== null && laneCounter.avg_gd14 >= 100) {
      sentences.push(
        `Averages +${Math.round(laneCounter.avg_gd14)} gold ahead at 14 min in lane against ${laneCounter.vs} (${laneCounter.games} pro games).`
      );
    }

    const allySynergy = model.synergy_pairs
      .filter(
        (sp) =>
          isPositiveSynergy(sp) &&
          ((sp.a === rec.champion && actingPicks.includes(sp.b)) ||
            (sp.b === rec.champion && actingPicks.includes(sp.a)))
      )
      .sort((a, b) => b.lift - a.lift)[0];
    if (allySynergy) {
      const ally = allySynergy.a === rec.champion ? allySynergy.b : allySynergy.a;
      sentences.push(
        isOurTurn
          ? `Pairs cleanly with your locked ${ally} in 2v2 skirmishes (${allySynergy.games} pro games).`
          : `Pairs cleanly with ${possessive(actingTeam.team_name)} locked ${ally} in 2v2 skirmishes (${allySynergy.games} pro games).`
      );
    }
  }

  if (sentences.length === 0) {
    sentences.push(rec.reason);
  }
  return sentences.slice(0, 3);
}

export const AiCallCard = memo(function AiCallCard({
  isDraftComplete,
  isOurTurn,
  gameNumber,
  activeIdx,
  activeSlot,
  actingTeam,
  waitingTeam,
  actingLineup,
  waitingLineup,
  actingPicks,
  waitingPicks,
  slotSuggestions,
  deniedFallbacks,
  stealRisk,
  twoPlyReply,
  turnCalibration,
  comfortSlider,
  onComfortSliderChange,
  onLockChampion,
  onCompleteGame,
  onOpenTransitionModal,
  onResetSeries,
  seriesFormat = "bo5",
  seriesScore = { our: 0, opp: 0 },
  fiveAxis,
  verdict,
  bot2v2Read,
  onCopyDraftReview,
  ourTeam,
  oppTeam,
  ourMapSide = "blue",
  ourOpenRoleProbs,
  unavailable,
  rolePriorityReport,
  metaWindow,
  rankMode: controlledRankMode,
  onRankModeChange,
  model,
  locale,
}: AiCallCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [internalRankMode, setInternalRankMode] = useState<"policy" | "ev">("policy");
  const rankMode = controlledRankMode ?? internalRankMode;
  const setRankMode = onRankModeChange ?? setInternalRankMode;

  const isBanTurn = activeSlot?.type === "ban";
  const hasTwoPlyEv = isOurTurn && slotSuggestions.some((s) => s.twoPly !== undefined);
  const rankedByReply = rankMode === "ev" && hasTwoPlyEv;
  const rankOptions = [
    ...(
      [
        ["Meta", 10, comfortSlider < 35, "Rank toward current patch priority"],
        ["Balanced", 50, comfortSlider >= 35 && comfortSlider <= 65, "Verified default mix"],
        ["Comfort", 90, comfortSlider > 65, "Rank toward each player's proven pool"],
      ] as const
    ).map(([label, value, inRange, title]) => ({
      label: label as string,
      title: title as string,
      active: !rankedByReply && inRange,
      disabled: false,
      onSelect: () => {
        setRankMode("policy");
        onComfortSliderChange?.(value);
      },
    })),
    {
      label: "Best vs reply",
      title: hasTwoPlyEv
        ? "Rank by our Win% after their best reply"
        : "Available on our turns, once replies can be simulated",
      active: rankedByReply,
      disabled: !hasTwoPlyEv,
      onSelect: () => setRankMode("ev"),
    },
  ];
  // Single Source of Truth: DraftCockpitView already ranks `slotSuggestions` via
  // `computeCockpitHeroPipeline`, keeping #1 synced with 2-Ply, Steal Risk, Calibration & Print!
  const orderedSuggestions = slotSuggestions;

  const topRec = orderedSuggestions[0];
  const actingIsFpBan =
    isBanTurn && (activeSlot.seq === 1 || activeSlot.seq === 3 || activeSlot.seq === 5);
  const topRecPresence = topRec ? (model.champions[topRec.champion]?.patch_presence ?? 0) : 0;
  const showFpOpenOpBadge =
    actingIsFpBan &&
    Boolean(topRec) &&
    !topRec?.scrimAlert &&
    !topRec?.focusNote &&
    topRecPresence <= 0.55;

  // "Can Answer Open" (Leave Open & Counter) coaching read on OUR BAN turns:
  // If our still-open starter holds a proven comfort pick (>=3g, >=50% WR, available) with a verified
  // multi-game pro lane counter edge (>=4 pro games, >=+4pp Elo edge) into the #1 Ban target, surface it!
  const canAnswerOpenRead = useMemo(() => {
    if (!isOurTurn || !isBanTurn || !topRec) return null;
    const r = topRec.role;
    if (ourOpenRoleProbs && (ourOpenRoleProbs[r] ?? 1) < 0.35) return null;
    const ourStarter = actingLineup[r];
    if (!ourStarter) return null;
    const oppStarter = waitingLineup[r];
    const oppHit = oppStarter?.pool?.find((p) => p.champion === topRec.champion);
    const bestAnswer = model.lane_counters
      .filter(
        (lc) =>
          lc.role === r &&
          lc.vs === topRec.champion &&
          lc.games >= 4 &&
          lc.elo_edge >= 0.04 &&
          (lc.avg_gd14 === null || lc.avg_gd14 >= -100) &&
          (!unavailable || !unavailable.has(lc.champ))
      )
      .map((lc) => {
        const ourHit = ourStarter.pool.find(
          (p) => p.champion === lc.champ && p.games >= 3 && p.raw_wr >= 0.5
        );
        return ourHit ? { lc, ourHit } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort(
        (a, b) =>
          b.lc.elo_edge * 10 + Math.log1p(b.ourHit.games) - (a.lc.elo_edge * 10 + Math.log1p(a.ourHit.games))
      )[0];
    if (!bestAnswer) return null;
    const { lc, ourHit } = bestAnswer;
    const oppCounterOnlyNote =
      oppHit && (oppHit.blind_p1 ?? 0) === 0 && (oppHit.counter_p2 ?? 0) >= 2
        ? ` (${oppStarter.player_name} 0 blind · ${oppHit.counter_p2}/${oppHit.games} Phase-2 counter)`
        : "";
    const gdPart =
      lc.avg_gd14 !== null
        ? ` / ${lc.avg_gd14 >= 0 ? "+" : ""}${Math.round(lc.avg_gd14)}g @14m`
        : "";
    return {
      champion: lc.champ,
      playerName: ourStarter.player_name,
      text: `${possessive(ourStarter.player_name)} ${lc.champ} (${ourHit.wins}W–${ourHit.games - ourHit.wins}L, ${Math.round(ourHit.raw_wr * 100)}%) holds +${(lc.elo_edge * 100).toFixed(1)}pp${gdPart} in ${lc.games} pro games vs ${topRec.champion}${oppCounterOnlyNote}.`,
    };
  }, [isOurTurn, isBanTurn, topRec, ourOpenRoleProbs, actingLineup, waitingLineup, model.lane_counters, unavailable]);

  // "Pinch Rescue" callout on OUR PICK turns when an enemy ban pinch squeezes an open lane to <=2 comfort picks
  const pinchRescueOpt = useMemo(() => {
    if (!isOurTurn || isBanTurn || !topRec || !rolePriorityReport) return null;
    return (
      rolePriorityReport.options.find(
        (o) =>
          o.isPinchUrgent &&
          o.champion !== topRec.champion &&
          (!unavailable || !unavailable.has(o.champion))
      ) ?? null
    );
  }, [isOurTurn, isBanTurn, topRec, rolePriorityReport, unavailable]);

  const plainSentences = useMemo(() => {
    if (!topRec || !activeSlot) return [];
    return buildPlainCoachSentences({
      rec: topRec,
      alternatives: orderedSuggestions.slice(1, 5),
      isBan: isBanTurn,
      isOurTurn,
      actingTeam,
      waitingTeam,
      actingLineup,
      waitingLineup,
      actingPicks,
      waitingPicks,
      metaWindow,
      model,
      locale,
    });
  }, [
    topRec,
    orderedSuggestions,
    activeSlot,
    isBanTurn,
    isOurTurn,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    metaWindow,
    model,
    locale,
  ]);

  if (!isDraftComplete && (!activeSlot || !topRec)) {
    return (
      <div
        data-tour="draft-ai-call"
        className="scroll-mt-24 bento-card rounded-[24px] p-5 border-white/[0.1] text-center space-y-1.5"
      >
        <div className="font-display text-[15px] font-bold text-white">
          No open champion suggestions for this slot
        </div>
        <p className="text-[12px] text-[#94A3B8]">
          Pick manually from the champion grid below or undo the last action.
        </p>
      </div>
    );
  }

  if (isDraftComplete || !activeSlot || !topRec) {
    return (
      <DraftVerdictCard
        gameNumber={gameNumber}
        verdict={verdict}
        fiveAxis={fiveAxis}
        bot2v2Read={bot2v2Read}
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        seriesFormat={seriesFormat}
        seriesScore={seriesScore}
        onCopyDraftReview={onCopyDraftReview}
        onResetSeries={onResetSeries}
        onRecordResult={onOpenTransitionModal ?? onCompleteGame}
        locale={locale}
      />
    );
  }

  return (
    <div
      data-tour="draft-ai-call"
      className={`obsidian-stage scroll-mt-24 relative overflow-hidden rounded-2xl p-3 sm:p-3.5 flex flex-col justify-between gap-2 ${
        detailsOpen ? "" : "sm:min-h-[272px] min-[1440px]:h-[272px]"
      }`}
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] ${
          isBanTurn ? "broadcast-spotlight-ban" : "broadcast-spotlight-pick"
        }`}
      />
      <ChampSplashBackdrop
        name={topRec.champion}
        ddKey={model.champions[topRec.champion]?.dd_key}
        variant="spotlight"
        tone={isBanTurn ? "ruby" : "blue"}
      />

      <div className="relative z-10 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {/* Keep hero portrait crisp & bright even on BAN turns (use red frame + BAN tag instead of darkening slash) */}
          <div className="relative shrink-0 mt-0.5">
            <ChampAvatar
              name={topRec.champion}
              ddKey={model.champions[topRec.champion]?.dd_key}
              size="lg"
              banned={false}
              className={`shadow-lg ${
                isBanTurn ? "ring-2 ring-[#EF4444]" : "ring-2 ring-[#38BDF8]/70"
              }`}
            />
            {isBanTurn && (
              <span className="pointer-events-none absolute -bottom-1 -right-1 rounded bg-[#DC2626] px-1 py-px font-mono text-[12px] font-black uppercase tracking-wider text-white shadow">
                BAN
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            {/* Fixed 1-line Meta Row (22px) — Zero vertical shift across turns */}
            <div className="flex h-[22px] items-center gap-2 flex-nowrap overflow-hidden">
              <span
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-bold uppercase border whitespace-nowrap ${
                  isBanTurn
                    ? isOurTurn
                      ? "border-[#EF4444]/40 bg-[#DC2626]/20 text-[#FCA5A5]"
                      : "border-amber-400/40 bg-amber-500/20 text-amber-200"
                    : "border-[#3B82F6]/40 bg-[#1D4ED8]/25 text-[#93C5FD]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isBanTurn ? (isOurTurn ? "bg-[#EF4444]" : "bg-amber-400") : "bg-[#60A5FA]"
                  }`}
                />
                {isBanTurn
                  ? isOurTurn
                    ? t(locale, "top_ban_call")
                    : "OPPONENT LIKELY BAN"
                  : isOurTurn
                    ? t(locale, "top_pick_call")
                    : "OPPONENT LIKELY PICK"}
              </span>
              <span
                title={`${actingTeam.team_name}, ${plainTurnLabel(activeSlot.label)}, ${roleLabel(topRec.role, locale)}`}
                className="truncate text-[12px] font-medium text-[#CBD5E1] min-w-0"
              >
                {actingTeam.team_name} · {plainTurnLabel(activeSlot.label)}
              </span>
              {topRec.ownComfortWarning ? (
                <span className="shrink-0 truncate max-w-[180px] rounded-full bg-amber-500/20 border border-amber-400/35 px-2 py-0.5 text-[12px] font-semibold text-amber-200">
                  {topRec.ownComfortWarning}
                </span>
              ) : (
                !isBanTurn &&
                topRec.rosterFit && (
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold ${
                      topRec.rosterFit.status === "proven_comfort"
                        ? "bg-[#059669]/25 text-[#6EE7B7]"
                        : topRec.rosterFit.status === "low_wr_comfort" ||
                            topRec.rosterFit.status === "off_meta_comfort"
                          ? "bg-amber-500/25 text-amber-200"
                          : "bg-indigo-500/25 text-indigo-200"
                    }`}
                  >
                    {topRec.rosterFit.label}
                  </span>
                )
              )}
            </div>

            {/* Fixed 1-line Champion Headline + Priority Tags (36px) — Zero wrapping, zero height jumping */}
            <div className="flex h-[66px] flex-wrap content-start sm:h-[36px] items-center gap-x-2 gap-y-1.5 sm:flex-nowrap overflow-hidden">
              <h2 className="m-0 shrink-0 font-broadcast text-[28px] sm:text-[32px] font-black uppercase tracking-tight text-white leading-none">
                {topRec.champion}
              </h2>
              <span
                title={`Single-turn softmax probability across all open champions (${(topRec.probability * 100).toFixed(1)}%) — recalculates live after every ban and pick.`}
                data-testid="imitation-probability"
                className={`shrink-0 font-mono text-[#CBD5E1] tabular-nums cursor-help ${
                  isBanTurn && isOurTurn ? "text-[12px] font-medium" : "text-[15px] font-bold"
                }`}
              >
                {isBanTurn && isOurTurn ? "Teams like us usually ban · " : ""}
                {Math.round(topRec.probability * 100)}%
              </span>
              <div className="flex items-center gap-1.5 flex-nowrap overflow-hidden min-w-0">
              {(() => {
                const badges: React.ReactNode[] = [];
                if (topRec.scrimAlert) {
                  badges.push(
                    <span
                      key="scrim"
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/45 bg-[#A78BFA]/22 px-2 py-0.5 text-[12px] font-bold text-[#EDE9FE]"
                    >
                      <Radar className="h-3 w-3 text-[#C4B5FD]" />
                      {topRec.scrimAlert.threat === "must_ban"
                        ? `${t(locale, "scrim_intel_badge")} · ${t(locale, "scrim_must_ban")}`
                        : t(locale, "scrim_intel_badge")}
                    </span>
                  );
                }
                if (isBanTurn && topRec.tags.includes("Fearless Pinch")) {
                  badges.push(
                    <span
                      key="pinch"
                      data-testid="fearless-pinch-ban-badge"
                      title={topRec.fearlessBanNote ?? topRec.reason}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/50 bg-[#D97706]/25 px-2 py-0.5 text-[12px] font-bold text-[#FDE68A]"
                    >
                      <Sparkles className="h-3 w-3 text-[#FBBF24]" />
                      <span>Fearless Pinch</span>
                    </span>
                  );
                }
                if (isBanTurn && topRec.tags.includes("Class Choke")) {
                  badges.push(
                    <span
                      key="choke"
                      data-testid="class-choke-ban-badge"
                      title={topRec.fearlessBanNote ?? topRec.reason}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/50 bg-[#7C3AED]/25 px-2 py-0.5 text-[12px] font-bold text-[#EDE9FE]"
                    >
                      <Crosshair className="h-3 w-3 text-[#C4B5FD]" />
                      <span>Class Choke</span>
                    </span>
                  );
                }
                if (isBanTurn && topRec.tags.includes("Comp Deny")) {
                  badges.push(
                    <span
                      key="compdeny"
                      title={topRec.reason}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/45 bg-[#0284C7]/25 px-2 py-0.5 text-[12px] font-bold text-[#BAE6FD]"
                    >
                      <Crosshair className="h-3 w-3 text-[#7DD3FC]" />
                      <span>{plainTag("Comp Deny")}</span>
                    </span>
                  );
                }
                if (isBanTurn && topRec.tags.includes("Combo Breaker")) {
                  badges.push(
                    <span
                      key="combo"
                      title={topRec.reason}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/45 bg-[#D97706]/25 px-2 py-0.5 text-[12px] font-bold text-[#FDE68A]"
                    >
                      <Sparkles className="h-3 w-3 text-[#FBBF24]" />
                      <span>Combo Breaker</span>
                    </span>
                  );
                }
                if (
                  isBanTurn &&
                  topRec.tags.includes("Protect Pick") &&
                  /protects\s+/i.test(topRec.reason)
                ) {
                  badges.push(
                    <span
                      key="protect"
                      title={topRec.reason}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#10B981]/45 bg-[#059669]/25 px-2 py-0.5 text-[12px] font-bold text-[#A7F3D0]"
                    >
                      <Shield className="h-3 w-3 text-[#34D399]" />
                      <span>{isOurTurn ? "Protect Pick" : "Protects Their Pick"}</span>
                    </span>
                  );
                }
                if (!isBanTurn && isOurTurn && stealRisk) {
                  badges.push(
                    <span
                      key="steal"
                      title={stealRisk.detail}
                      className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[12px] font-bold tracking-tight ${
                        stealRisk.level === "lock_now"
                          ? "border-[#FB7185]/45 bg-[#E11D48]/25 text-[#FECDD3]"
                          : stealRisk.level === "contested"
                            ? "border-amber-400/45 bg-amber-500/20 text-amber-200"
                            : "border-[#10B981]/40 bg-[#059669]/22 text-[#6EE7B7]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          stealRisk.level === "lock_now"
                            ? "bg-[#FB7185]"
                            : stealRisk.level === "contested"
                              ? "bg-amber-400"
                              : "bg-[#34D399]"
                        }`}
                      />
                      {stealRisk.label}
                    </span>
                  );
                }
                if (!isBanTurn && topRec.compGuardApplied) {
                  badges.push(
                    <span
                      key="compguard"
                      title={
                        topRec.compGuardNote ??
                        "Structural Comp Guard adjusted this pick on top of the Fearless FISTA+GBDT model to protect team composition balance."
                      }
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/18 border border-[#38BDF8]/35 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#7DD3FC]"
                    >
                      <Shield className="h-3 w-3" />
                      Comp Guard
                    </span>
                  );
                }
                if (topRec.compGuardWarning) {
                  badges.push(
                    <span
                      key="cgwarn"
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#FB7185]/45 bg-[#E11D48]/22 px-2 py-0.5 text-[12px] font-bold text-[#FECDD3]"
                    >
                      <ShieldAlert className="h-3 w-3 text-[#FB7185]" />
                      <span>{topRec.compGuardWarning}</span>
                    </span>
                  );
                }
                if (topRec.focusNote) {
                  badges.push(
                    <span
                      key="focus"
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/20 px-2 py-0.5 text-[12px] font-bold text-amber-200"
                    >
                      <Crosshair className="h-3 w-3 text-amber-300" />
                      <span>Coach Focus</span>
                    </span>
                  );
                }
                if (isBanTurn && topRec.lowWrTrapWarning) {
                  badges.push(
                    <span
                      key="trap"
                      title={topRec.lowWrTrapWarning}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/18 px-2 py-0.5 text-[12px] font-bold text-amber-200"
                    >
                      <AlertTriangle className="h-3 w-3 text-amber-300" />
                      <span>Trap — Leave Open</span>
                    </span>
                  );
                }
                if (topRec.volatileBlindWarning) {
                  badges.push(
                    <span
                      key="volatile"
                      title={topRec.volatileBlindWarning}
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-400/35 px-2 py-0.5 text-[12px] font-bold text-amber-200"
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
                      <span>Volatile Blind</span>
                    </span>
                  );
                }
                if (!isBanTurn && topRec.synergyBadges && topRec.synergyBadges.length > 0) {
                  badges.push(
                    <span
                      key="syn"
                      className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-[#10B981]/40 bg-[#059669]/22 px-2 py-0.5 text-[12px] font-bold text-[#6EE7B7]"
                    >
                      <Sparkles className="h-3 w-3 text-[#34D399]" />
                      <span>{topRec.synergyBadges[0]}</span>
                    </span>
                  );
                }
                if (isOurTurn && isBanTurn && topRec.safeToBan && !topRec.ownComfortWarning) {
                  const ownRoleHit = actingLineup[topRec.role]?.pool?.find(
                    (p) => p.champion === topRec.champion && p.games >= 3 && p.raw_wr >= 0.4
                  );
                  badges.push(
                    ownRoleHit ? (
                      <span
                        key="safe"
                        title={`Opponent dominates this champion far more than ${actingLineup[topRec.role]?.player_name ?? "our starter"} (${ownRoleHit.wins}W–${ownRoleHit.games - ownRoleHit.wins}L, ${Math.round(ownRoleHit.raw_wr * 100)}%)`}
                        className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/18 border border-[#38BDF8]/35 px-2 py-0.5 text-[12px] font-semibold text-[#7DD3FC]"
                      >
                        <Shield className="h-3 w-3" />
                        Opp Threat &gt; Own Pool
                      </span>
                    ) : (
                      <span
                        key="safe"
                        className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full bg-[#059669]/22 border border-[#10B981]/30 px-2 py-0.5 text-[12px] font-semibold text-[#6EE7B7]"
                      >
                        <Shield className="h-3 w-3" />
                        {t(locale, "safe_to_ban_badge")}
                      </span>
                    )
                  );
                }
                if (showFpOpenOpBadge) {
                  badges.push(
                    <span
                      key="fpop"
                      className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-2 py-0.5 text-[12px] text-[#E2E8F0]"
                    >
                      FP1 Open-OP Preserved
                    </span>
                  );
                }
                return badges.slice(0, 1);
              })()}
              </div>
            </div>

            {/* Exact-Height 2-Line Coach Read (38px) — Zero vertical jumping across champion clicks! */}
            <div className="h-[38px] overflow-hidden text-[12.5px] leading-[19px] text-[#D1D5DB] max-w-[64ch] line-clamp-2">
              {plainSentences.slice(0, 2).join(" ")}
            </div>

            {/* Exact-Height two-line best-reply slot (38px) — Zero vertical jumping! */}
            <div data-testid="best-reply-slot" className="h-[38px] overflow-hidden text-[12px] leading-[18px]">
              {isOurTurn && topRec.twoPly ? (() => {
                const evPeers = orderedSuggestions
                  .slice(0, 5)
                  .map((s) => s.twoPly?.expectedDeltaPp)
                  .filter((v): v is number => v !== undefined);
                const rawEv = topRec.twoPly.expectedDeltaPp;
                const isNegative = rawEv <= -0.05;
                const negativeReason = !isNegative
                  ? ""
                  : rawEv >= Math.max(...evPeers)
                    ? "No option gains here; this one costs least"
                    : isBanTurn
                      ? `Called for ${topRec.tags[0] ? plainTag(topRec.tags[0]) : "the reason above"}, not for Win%`
                      : "Called for fit and comp, not for Win%";
                return (
                  <p
                    data-testid="two-ply-ev-chip"
                    title={twoPlyReply?.headline ?? `Win% change after their best reply: ${rawEv >= 0 ? "+" : ""}${rawEv.toFixed(1)}%`}
                    className="m-0 line-clamp-2 text-[#CBD5E1]"
                  >
                    <span className="font-semibold text-[#7DD3FC]">After their best reply</span>{" "}
                    <strong
                      className={`tabular-nums ${
                        rawEv >= 0.4 ? "text-[#6EE7B7]" : rawEv <= -0.4 ? "text-[#FDA4AF]" : "text-white"
                      }`}
                    >
                      {`${rawEv >= 0 ? "+" : ""}${rawEv.toFixed(1)}%`}
                    </strong>
                    {isNegative ? ` · ${negativeReason}.` : ""}
                    {topRec.twoPly.worstReplyChamp
                      ? ` · Expect ${topRec.twoPly.worstReplyChamp} (${plainTurnLabel(topRec.twoPly.worstReplySlotLabel)}).`
                      : ""}
                  </p>
                );
              })() : isOurTurn && twoPlyReply ? (
                <p title={twoPlyReply.headline} className="m-0 line-clamp-2 text-[#CBD5E1]">
                  <span className="font-semibold text-[#7DD3FC]">After their best reply</span> · {twoPlyReply.headline}
                </p>
              ) : pinchRescueOpt ? (
                <p data-testid="pick-pinch-rescue-strip" className="m-0 line-clamp-2 text-amber-100">
                  <span className="font-semibold text-amber-200">Pinch Rescue</span> · {pinchRescueOpt.playerName} down to{" "}
                  {pinchRescueOpt.remainingComfort ?? 0} comfort — lock <strong>{pinchRescueOpt.champion}</strong>
                </p>
              ) : (
                <p className="m-0 line-clamp-2 text-[#94A3B8]">
                  {turnCalibration?.fullReceipt ?? "Calibrated 2026 FISTA+GBDT live draft engine"}
                </p>
              )}
            </div>

            {/* Controls row: one line; wraps only when the card is too narrow */}
            <div className="min-h-[74px] sm:min-h-[26px] flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-0.5 sm:gap-x-2 sm:gap-y-1">
              <div className="flex items-center gap-2 shrink-0">
                {topRec.factors && topRec.factors.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDetailsOpen((o) => !o)}
                    aria-expanded={detailsOpen}
                    aria-label={t(locale, "draft_model_details_toggle")}
                    title={t(locale, "draft_model_details_toggle")}
                    className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 text-[12px] font-medium text-[#94A3B8] hover:text-white cursor-pointer"
                  >
                    <span>Factors</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform duration-150 ${
                        detailsOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                )}
                {deniedFallbacks && deniedFallbacks.length > 0 && (
                  <span
                    title="Opponent priority picks denied — check Enemy Pivot Watch in the Comp Audit dock below"
                    className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-px font-mono text-[12px] font-bold text-amber-200"
                  >
                    <Radar className="h-2.5 w-2.5" />
                    <span>{deniedFallbacks.length} Pivot{deniedFallbacks.length > 1 ? "s" : ""} ↓</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0 flex-nowrap">
                {/* The pivot badge needs this space; the group keeps its "Rank by" name for screen readers. */}
                {!(deniedFallbacks && deniedFallbacks.length > 0) && (
                  <span className="hidden sm:inline text-[12px] text-[#94A3B8]">Rank by</span>
                )}
                <div
                  role="group"
                  aria-label="Rank by"
                  className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.12] bg-black/40 p-0.5 text-[12px] font-semibold whitespace-nowrap"
                >
                  {rankOptions.map(({ label, active, disabled, title, onSelect }) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={active}
                      disabled={disabled}
                      title={title}
                      onClick={onSelect}
                      className={`tactical-btn min-h-[36px] sm:min-h-0 rounded-md px-1.5 sm:px-2 py-0.5 leading-[18px] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                        active ? "bg-white text-[#05070B]" : "text-[#CBD5E1] hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {topRec.factors && topRec.factors.length > 0 && detailsOpen && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums">
                {onComfortSliderChange && (
                  <label className="mr-2 inline-flex items-center gap-2 text-[12px] text-[#CBD5E1]">
                    Meta
                    <input
                      id="meta-comfort-slider"
                      name="meta-comfort-slider"
                      type="range"
                      min={0}
                      max={100}
                      value={comfortSlider}
                      onChange={(e) => {
                        setRankMode("policy");
                        onComfortSliderChange(Number(e.target.value));
                      }}
                      aria-label={t(locale, "meta_comfort_slider")}
                      className="w-24 accent-[#38BDF8]"
                    />
                    Comfort {comfortSlider}%
                  </label>
                )}
                {turnCalibration && (
                  <span
                    title={turnCalibration.tooltip}
                    className="rounded bg-white/10 px-1.5 py-0.5 text-[#CBD5E1]"
                  >
                    {turnCalibration.compactBadge}
                  </span>
                )}
                {topRec.factors.map((f) => (
                  <span
                    key={f.label}
                    className={`rounded px-1.5 py-0.5 ${
                      f.value >= 0
                        ? "bg-[#059669]/25 text-[#6EE7B7]"
                        : "bg-[#DC2626]/25 text-[#FCA5A5]"
                    }`}
                  >
                    {f.label} {f.value >= 0 ? "+" : ""}
                    {f.value.toFixed(2)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onLockChampion(topRec.champion)}
          className={`tactical-btn w-full sm:w-auto shrink-0 whitespace-nowrap rounded-xl px-4 py-2.5 text-[13px] font-bold tracking-tight cursor-pointer ${
            isBanTurn ? "broadcast-cta-ban" : "broadcast-cta-pick"
          }`}
        >
          {isBanTurn
            ? isOurTurn
              ? t(locale, "click_to_ban")
              : `${t(locale, "click_to_ban")} (Opp)`
            : isOurTurn
              ? t(locale, "click_to_pick")
              : `${t(locale, "click_to_pick")} (Opp)`}
        </button>
      </div>

      {/* Runner-Up Strip (#2..#5) with subtle inline probability bars (Enemy Pivot Watch moved to Comp Audit dock for zero height jumping!) */}
      <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-white/[0.1]">
        {orderedSuggestions.slice(1, 5).map((rec, idx) => {
          const probPct = Math.round(rec.probability * 100);
          const relWidth = Math.max(8, Math.min(100, (rec.probability / Math.max(0.08, topRec.probability)) * 100));
          return (
          <button
            key={rec.champion}
            type="button"
            onClick={() => onLockChampion(rec.champion)}
            title={
              rec.ownComfortWarning ??
              (rec.scrimAlert
                ? `${t(locale, "scrim_intel_badge")}: ${rec.scrimAlert.playerName} · ${rec.scrimAlert.champion}`
                : rec.tags.includes("Comp Deny") || rec.tags.includes("Combo Breaker") || rec.tags.includes("Protect Pick")
                  ? rec.reason
                  : undefined)
            }
            className={`bento-glass tactical-btn flex flex-col gap-1 rounded-xl px-2 py-1.5 text-left hover:-translate-y-px hover:border-white/30 hover:bg-white/[0.14] cursor-pointer ${
              rec.ownComfortWarning
                ? "border-amber-400/40"
                : rec.scrimAlert
                  ? "border-[#A78BFA]/45"
                  : ""
            }`}
          >
            <div className="flex items-center gap-1.5 w-full min-w-0">
            <ChampAvatar
              name={rec.champion}
              ddKey={model.champions[rec.champion]?.dd_key}
              size="xs"
              banned={false}
              className={isBanTurn ? "ring-1 ring-[#EF4444]/60" : ""}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <div className="truncate text-[12px] font-semibold text-white">
                  #{idx + 2} {rec.champion}
                </div>
                {isBanTurn && rec.tags.includes("Comp Deny") ? (
                  <span className="shrink-0 font-mono text-[12px] font-bold text-[#7DD3FC]">
                    Deny
                  </span>
                ) : isBanTurn && rec.tags.includes("Combo Breaker") ? (
                  <span className="shrink-0 font-mono text-[12px] font-bold text-[#FDE68A]">
                    Combo
                  </span>
                ) : isBanTurn && rec.focusNote ? (
                  <span className="shrink-0 font-mono text-[12px] font-bold text-amber-300">
                    Focus
                  </span>
                ) : !isBanTurn && rec.rosterFit && !rec.ownComfortWarning && !rec.scrimAlert && !rec.focusNote ? (
                  <span
                    className={`shrink-0 font-mono text-[12px] font-semibold ${
                      rec.rosterFit.status === "proven_comfort"
                        ? "text-[#6EE7B7]"
                        : rec.rosterFit.status === "low_wr_comfort" ||
                            rec.rosterFit.status === "off_meta_comfort"
                          ? "text-amber-300"
                          : "text-[#A5B4FC]"
                    }`}
                  >
                    {rec.rosterFit.status === "meta_reach"
                      ? "Meta"
                      : rec.rosterFit.status === "low_wr_comfort"
                        ? "LoWR"
                        : rec.rosterFit.status === "off_meta_comfort"
                          ? "Off"
                          : "Fit"}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5 whitespace-nowrap overflow-hidden font-mono text-[12px] text-[#94A3B8] tabular-nums">
                {rec.ownComfortWarning ? (
                  <span className="truncate text-amber-300 font-semibold">
                    Own pool — protect
                  </span>
                ) : rec.scrimAlert ? (
                  <span className="truncate text-[#C4B5FD] font-semibold">
                    {t(locale, "scrim_intel_badge")} · {rec.scrimAlert.playerName}
                  </span>
                ) : (
                  <>
                    <span className="shrink-0">
                      {roleLabel(rec.role, locale)} {probPct}%
                    </span>
                    {isOurTurn && rec.twoPly && (() => {
                      const displayVal = rec.twoPly.expectedDeltaPp;
                      return (
                        <span
                          className={`shrink-0 font-semibold ${
                            displayVal >= 0.3
                              ? "text-[#6EE7B7]"
                              : displayVal <= -0.3
                                ? "text-[#FDA4AF]"
                                : "text-[#7DD3FC]"
                          }`}
                        >
                          {displayVal >= 0 ? "+" : ""}
                          {displayVal.toFixed(1)}%
                        </span>
                      );
                    })()}
                  </>
                )}
              </div>
            </div>
            </div>
            <div className="h-[2.5px] w-full rounded-full bg-white/10 overflow-hidden">
              <div
                style={{ width: `${relWidth}%` }}
                className={`h-full rounded-full ${isBanTurn ? "bg-[#F43F5E]/80" : "bg-[#38BDF8]/80"}`}
              />
            </div>
          </button>
          );
        })}
      </div>
    </div>
  );
});
