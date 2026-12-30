"use client";

import React, { memo, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Crosshair,
  Radar,
  Shield,
  ShieldAlert,
  Sparkles,
  Trophy,
} from "lucide-react";
import { ChampAvatar, ChampSplashBackdrop } from "../ChampAvatar";
import {
  shortTeamLabel,
  type CoachFocusAwareSuggestion,
  type CompWinConditionRead,
  type DeniedFallbackAlert,
  type FiveAxisCompAudit,
  type PickStealRisk,
  type RolePriorityAdvisorReport,
  type TurnCalibrationReceipt,
  type TwoPlyReplyRead,
} from "@/lib/pro-coach";
import { possessive, roleLabel, t } from "@/lib/i18n";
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
  seriesFormat?: "bo3" | "bo5";
  seriesScore?: { our: number; opp: number };
  fiveAxis?: FiveAxisCompAudit;
  winCondition?: CompWinConditionRead;
  onCopyDraftReview?: () => void;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourMapSide?: MapSide;
  ourOpenRoleProbs?: Record<Role, number>;
  unavailable?: Set<string>;
  rolePriorityReport?: RolePriorityAdvisorReport | null;
  latestPatch?: string;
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
  latestPatch?: string;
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
    latestPatch = "16.17",
    model,
    locale,
  } = params;
  const sentences: string[] = [];
  const champEntry = model.champions[rec.champion];
  const presencePct = Math.round((champEntry?.patch_presence ?? 0) * 100);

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
  if (rec.tags.includes("Comp Deny") && rec.reason) {
    const trimmed = rec.reason.trim();
    sentences.push(/[.!?]$/.test(trimmed) ? `Comp Deny: ${trimmed}` : `Comp Deny: ${trimmed}.`);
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
    } else if (denialCard && (denialCard.with_n ?? 0) >= 3 && (denialCard.with_wr ?? 0) >= 0.5) {
      const k = denialCard.with_k ?? 0;
      const n = denialCard.with_n ?? 0;
      const wr = Math.round((denialCard.with_wr ?? 0) * 100);
      const drop = Math.round((denialCard.wr_drop_when_denied ?? 0) * 100);
      const qClause = formatQualityClause(targetPoolHit);
      sentences.push(
        `${possessive(waitingTeam.team_name)} ${denialCard.player_name} has won ${wr}% on ${rec.champion} across ${n} games (${k}/${n})${qClause}${drop >= 5 ? `, and denying it drops ${possessive(waitingTeam.team_name)} win rate by ${drop}pp` : ""}.`
      );
    } else if (targetPoolHit && targetPoolHit.games >= 2 && targetPoolHit.raw_wr >= 0.45) {
      const wr = Math.round(targetPoolHit.raw_wr * 100);
      const qClause = formatQualityClause(targetPoolHit);
      const hotClause =
        targetPoolHit.hot_streak && targetPoolHit.games >= 3
          ? " and enters on a hot streak"
          : "";
      sentences.push(
        `${possessive(waitingTeam.team_name)} ${targetPlayer.player_name} plays ${rec.champion} at ${wr}% win rate across ${targetPoolHit.games} games${qClause}${hotClause}.`
      );
    } else if (targetPoolHit && targetPoolHit.games >= 3) {
      const qClause = formatQualityClause(targetPoolHit);
      sentences.push(
        `${possessive(waitingTeam.team_name)} ${targetPlayer.player_name} has ${targetPoolHit.games} pro games of comfort volume on ${rec.champion}${qClause}.`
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
        ? (Object.entries(partnerCm.role_probs) as Array<[Role, number]>).sort((a, b) => b[1] - a[1])[0]?.[0]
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
      const patchClause =
        actingTeam.has_2026 === false || waitingTeam.has_2026 === false
          ? `on Patch ${latestPatch}`
          : "on the current patch";
      if (trulySafe && actingHasOwnVolume && actingOwnHit && actingRoleStarter) {
        const ownWrPct = Math.round(actingOwnHit.raw_wr * 100);
        sentences.push(
          `Sits at ${presencePct}% presence ${patchClause} — ${possessive(waitingTeam.team_name)} threat outweighs ${possessive(actingRoleStarter.player_name)} ${actingOwnHit.wins}W–${actingOwnHit.games - actingOwnHit.wins}L (${ownWrPct}%) sample.`
        );
      } else {
        const safeClause = trulySafe
          ? isOurTurn
            ? ` without touching ${possessive(actingTeam.team_name)} comfort pool`
            : ` without hurting ${possessive(actingTeam.team_name)} own lineup`
          : "";
        sentences.push(
          `Sits at ${presencePct}% presence ${patchClause}${safeClause}.`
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
          `${ourPlayer.player_name} has a small 2-game sample (0–2) on ${rec.champion}${gd14Note}.`
        );
      } else {
        sentences.push(
          `${ourPlayer.player_name} has won ${wr}% on ${rec.champion} across ${poolHit.games} games${gd14Note}.`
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
          ? `Promoted to #1 by Comp Guard (${presencePct}% patch presence)`
          : `Ranked #1 on active patch priority (${presencePct}% presence)`;
        sentences.push(
          comfortAlt && altWr !== null
            ? `${rankLead} despite ${wr}% player WR — pivot to proven comfort (${comfortAlt.champion}, ${altWr}% WR) below if you prefer comfort.`
            : `${rankLead} and role pressure despite ${wr}% historical WR.`
        );
      }
    } else if (ourPlayer) {
      const metaTierLabel =
        presencePct >= 25
          ? `High-priority patch pick (${presencePct}% presence)`
          : presencePct >= 10
            ? `Active meta option (${presencePct}% presence)`
            : `Situational / pocket option (${presencePct}% presence)`;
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
  winCondition,
  onCopyDraftReview,
  ourTeam,
  oppTeam,
  ourMapSide = "blue",
  ourOpenRoleProbs,
  unavailable,
  rolePriorityReport,
  latestPatch = "16.17",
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
  const orderedSuggestions = useMemo(() => {
    if (!hasTwoPlyEv || rankMode !== "ev") return slotSuggestions;
    const evComposite = (s: CoachFocusAwareSuggestion): number => {
      const ev = s.twoPly?.expectedDeltaPp ?? -999;
      // Stronger probability anchor on ban turns + guard against low-probability (<5%) bans with <2 opponent games
      // so noisy +1.5% EV on a 3% Seraphine (0 games on opp starter) never hijacks #1 Ban over real threats!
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
      const safeBanPen = s.safeToBan === false ? 12.0 : 0;
      return ev + probTerm - lowProbUnprovenBanPen - guardPen - blindPen - safeBanPen;
    };
    return [...slotSuggestions].sort((a, b) => evComposite(b) - evComposite(a) || b.probability - a.probability);
  }, [hasTwoPlyEv, rankMode, slotSuggestions, isBanTurn, waitingLineup]);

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
      latestPatch,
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
    latestPatch,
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
    const ourLabel = shortTeamLabel(ourTeam, oppTeam, "Us");
    const oppLabel = shortTeamLabel(oppTeam, ourTeam, "Opp");
    const verdictToneCls =
      fiveAxis?.verdictTone === "our"
        ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#6EE7B7]"
        : fiveAxis?.verdictTone === "opp"
          ? "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FDA4AF]"
          : "border-[#38BDF8]/30 bg-[#38BDF8]/12 text-[#7DD3FC]";

    return (
      <div
        data-tour="draft-ai-call"
        className="scroll-mt-24 bento-card rounded-[24px] p-5 space-y-4 border-[#38BDF8]/30"
      >
        {/* Top Verdict & Action Row */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-2 font-broadcast text-[24px] font-bold uppercase text-white leading-none">
              <Trophy className="h-5 w-5 text-[#38BDF8]" />
              <span>Game {gameNumber} Post-Draft Verdict</span>
            </div>
            {fiveAxis && (
              <div
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${verdictToneCls}`}
              >
                <span>{fiveAxis.verdictHeadline}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onCopyDraftReview && (
              <button
                type="button"
                onClick={onCopyDraftReview}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] font-semibold text-white whitespace-nowrap hover:bg-white/[0.14] cursor-pointer"
              >
                <ClipboardCopy className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>{t(locale, "draft_review_copy_btn")}</span>
              </button>
            )}
            {(() => {
              const winsToClinch = seriesFormat === "bo3" ? 2 : 3;
              const isSeriesOver =
                seriesScore.our >= winsToClinch || seriesScore.opp >= winsToClinch;
              if (isSeriesOver) {
                const weWonSeries = seriesScore.our >= winsToClinch;
                return (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="series-complete-badge"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11.5px] font-bold ${
                        weWonSeries
                          ? "border-[#10B981]/40 bg-[#10B981]/18 text-[#6EE7B7]"
                          : "border-[#F43F5E]/40 bg-[#F43F5E]/18 text-[#FDA4AF]"
                      }`}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {seriesFormat.toUpperCase()} Series Complete ({seriesScore.our}–{seriesScore.opp})
                      </span>
                    </span>
                    {onResetSeries && (
                      <button
                        type="button"
                        onClick={onResetSeries}
                        className="tactical-btn rounded-xl border border-white/[0.16] bg-white/[0.08] px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-white/[0.16] cursor-pointer"
                      >
                        New Series
                      </button>
                    )}
                  </div>
                );
              }
              return (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenTransitionModal ? onOpenTransitionModal(true) : onCompleteGame(true)
                    }
                    className="tactical-btn rounded-xl bg-[#10B981]/20 border border-[#10B981]/35 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#34D399] whitespace-nowrap hover:bg-[#10B981]/30 cursor-pointer"
                  >
                    {t(locale, "next_game_our_win")}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenTransitionModal ? onOpenTransitionModal(false) : onCompleteGame(false)
                    }
                    className="tactical-btn rounded-xl bg-[#F43F5E]/18 border border-[#F43F5E]/35 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#FDA4AF] whitespace-nowrap hover:bg-[#F43F5E]/28 cursor-pointer"
                  >
                    {t(locale, "next_game_opp_win")}
                  </button>
                </>
              );
            })()}
          </div>
        </div>

        {/* 5-Axis Pro Comp Scorecard */}
        {fiveAxis && fiveAxis.ready && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums">
            {fiveAxis.axes.map((ax) => {
              const ourIsBlue = ourMapSide !== "red";
              const ourBorder = ourIsBlue
                ? "border-[#38BDF8]/35 bg-[#38BDF8]/[0.07]"
                : "border-[#F43F5E]/35 bg-[#F43F5E]/[0.07]";
              const oppBorder = ourIsBlue
                ? "border-[#F43F5E]/35 bg-[#F43F5E]/[0.07]"
                : "border-[#38BDF8]/35 bg-[#38BDF8]/[0.07]";
              const ourNumText = ourIsBlue ? "text-[#7DD3FC]" : "text-[#FDA4AF]";
              const oppNumText = ourIsBlue ? "text-[#FDA4AF]" : "text-[#7DD3FC]";
              const ourBarBg = ourIsBlue ? "bg-[#38BDF8]" : "bg-[#FB7185]";
              const oppBarBg = ourIsBlue ? "bg-[#FB7185]" : "bg-[#38BDF8]";
              return (
              <div
                key={ax.key}
                className={`rounded-xl border px-2.5 py-2 space-y-1.5 ${
                  ax.winner === "ours"
                    ? ourBorder
                    : ax.winner === "opp"
                      ? oppBorder
                      : "border-white/[0.08] bg-white/[0.025]"
                }`}
              >
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                  {ax.label}
                </div>
                <div className="flex items-center justify-between gap-1 font-mono text-[12.5px] font-bold">
                  <span className={ax.winner === "ours" ? ourNumText : "text-white"}>
                    {ax.ourScore.toFixed(1)}
                  </span>
                  <span className="text-[9.5px] font-normal text-[#64748B] shrink-0">vs</span>
                  <span className={ax.winner === "opp" ? oppNumText : "text-[#CBD5E1]"}>
                    {ax.oppScore.toFixed(1)}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${ourBarBg}`}
                      style={{ width: `${Math.min(100, ax.ourScore * 10)}%` }}
                    />
                  </div>
                  <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${oppBarBg}`}
                      style={{ width: `${Math.min(100, ax.oppScore * 10)}%` }}
                    />
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}

        {/* Execution Difficulty + Win Condition + Structural Red Flags */}
        {fiveAxis && fiveAxis.ready && (
          <div className="space-y-2 border-t border-white/[0.07] pt-3 text-[11.5px]">
            {winCondition && winCondition.ready && (
              <p className="text-[12px] text-[#E2E8F0]">
                <strong className="text-white">{winCondition.headline}</strong>
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[#CBD5E1]">
                <span className="rounded-lg bg-white/[0.05] border border-white/[0.08] px-2 py-0.5">
                  <strong className="text-[#7DD3FC]">{ourLabel}:</strong>{" "}
                  {fiveAxis.executionDifficulty.oursLabel}
                </span>
                <span className="rounded-lg bg-white/[0.05] border border-white/[0.08] px-2 py-0.5">
                  <strong className="text-[#FDA4AF]">{oppLabel}:</strong>{" "}
                  {fiveAxis.executionDifficulty.oppLabel}
                </span>
                {fiveAxis.synergyAudit?.ready && (() => {
                  const synDiff =
                    fiveAxis.synergyAudit.ours.score - fiveAxis.synergyAudit.opp.score;
                  const synCls =
                    synDiff >= 0.5
                      ? "bg-[#10B981]/12 border-[#10B981]/30 text-[#6EE7B7]"
                      : synDiff <= -0.5
                        ? "bg-[#F43F5E]/14 border-[#F43F5E]/35 text-[#FDA4AF]"
                        : "bg-white/[0.06] border-white/15 text-[#CBD5E1]";
                  return (
                    <span className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] tabular-nums ${synCls}`}>
                      5v5 Synergy: {fiveAxis.synergyAudit.ours.score.toFixed(1)} vs{" "}
                      {fiveAxis.synergyAudit.opp.score.toFixed(1)}
                    </span>
                  );
                })()}
              </div>
              {fiveAxis.redFlags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {fiveAxis.redFlags.slice(0, 3).map((rf) => (
                    <span
                      key={`${rf.side}-${rf.label}`}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-semibold text-amber-200"
                    >
                      <ShieldAlert className="h-3 w-3 shrink-0" />
                      <span>{rf.label}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-tour="draft-ai-call"
      key={`${activeIdx}-${topRec.champion}-${comfortSlider}`}
      className="obsidian-stage scroll-mt-24 value-flash relative overflow-hidden rounded-2xl p-3.5 sm:p-4 space-y-2.5"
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

      <div className="relative z-10 flex flex-col sm:flex-row sm:items-start justify-between gap-3.5">
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <ChampAvatar
            name={topRec.champion}
            ddKey={model.champions[topRec.champion]?.dd_key}
            size="lg"
            banned={isBanTurn}
            className="shadow-lg mt-0.5 ring-white/20"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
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
              <span className="text-[12px] font-medium text-[#CBD5E1]">
                {roleLabel(topRec.role, locale)} · {actingTeam.team_name} ({activeSlot.label})
              </span>
              {topRec.ownComfortWarning ? (
                <span className="rounded-full bg-amber-500/20 border border-amber-400/35 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-200">
                  {topRec.ownComfortWarning}
                </span>
              ) : (
                !isBanTurn &&
                topRec.rosterFit && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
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

            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="m-0 font-broadcast text-[30px] sm:text-[34px] font-black uppercase tracking-tight text-white leading-none">
                {topRec.champion}
              </h2>
              <span className="font-mono text-[16px] font-bold text-[#CBD5E1] tabular-nums">
                {Math.round(topRec.probability * 100)}%
              </span>
              {isOurTurn && isBanTurn && topRec.safeToBan && !topRec.ownComfortWarning && (() => {
                const ownRoleHit = actingLineup[topRec.role]?.pool?.find(
                  (p) => p.champion === topRec.champion && p.games >= 3 && p.raw_wr >= 0.4
                );
                if (ownRoleHit) {
                  return (
                    <span
                      title={`Opponent dominates this champion far more than ${actingLineup[topRec.role]?.player_name ?? "our starter"} (${ownRoleHit.wins}W–${ownRoleHit.games - ownRoleHit.wins}L, ${Math.round(ownRoleHit.raw_wr * 100)}%)`}
                      className="inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/18 border border-[#38BDF8]/35 px-2 py-0.5 text-[10px] font-semibold text-[#7DD3FC]"
                    >
                      <Shield className="h-3 w-3" />
                      Opp Threat &gt; Own Pool
                    </span>
                  );
                }
                return (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#059669]/22 border border-[#10B981]/30 px-2 py-0.5 text-[10px] font-semibold text-[#6EE7B7]">
                    <Shield className="h-3 w-3" />
                    {t(locale, "safe_to_ban_badge")}
                  </span>
                );
              })()}
              {!isBanTurn && topRec.compGuardApplied && (
                <span
                  title={
                    topRec.compGuardNote ??
                    "Structural Comp Guard adjusted this pick on top of V4.4 ML to protect team composition balance."
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/18 border border-[#38BDF8]/35 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#7DD3FC]"
                >
                  <Shield className="h-3 w-3" />
                  Comp Guard
                </span>
              )}
              {!isBanTurn && isOurTurn && stealRisk && (
                <span
                  title={stealRisk.detail}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-tight ${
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
              )}
              {topRec.scrimAlert && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/45 bg-[#A78BFA]/22 px-2 py-0.5 text-[10px] font-bold text-[#EDE9FE]">
                  <Radar className="h-3 w-3 text-[#C4B5FD]" />
                  {topRec.scrimAlert.threat === "must_ban"
                    ? `${t(locale, "scrim_intel_badge")} · ${t(locale, "scrim_must_ban")}`
                    : t(locale, "scrim_intel_badge")}
                </span>
              )}
              {topRec.focusNote && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                  <Crosshair className="h-3 w-3 text-amber-300" />
                  <span>Coach Focus</span>
                </span>
              )}
              {!isBanTurn &&
                topRec.synergyBadges &&
                topRec.synergyBadges.slice(0, 2).map((badge) => (
                  <span
                    key={badge}
                    className="inline-flex items-center gap-1 rounded-full border border-[#10B981]/40 bg-[#059669]/22 px-2 py-0.5 text-[10px] font-bold text-[#6EE7B7]"
                  >
                    <Sparkles className="h-3 w-3 text-[#34D399]" />
                    <span>{badge}</span>
                  </span>
                ))}
              {topRec.compGuardWarning && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FB7185]/45 bg-[#E11D48]/22 px-2 py-0.5 text-[10px] font-bold text-[#FECDD3]">
                  <ShieldAlert className="h-3 w-3 text-[#FB7185]" />
                  <span>{topRec.compGuardWarning}</span>
                </span>
              )}
              {isBanTurn && topRec.tags.includes("Fearless Pinch") && (
                <span
                  data-testid="fearless-pinch-ban-badge"
                  title={topRec.fearlessBanNote ?? topRec.reason}
                  className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/50 bg-[#D97706]/25 px-2 py-0.5 text-[10px] font-bold text-[#FDE68A]"
                >
                  <Sparkles className="h-3 w-3 text-[#FBBF24]" />
                  <span>Fearless Pinch</span>
                </span>
              )}
              {isBanTurn && topRec.tags.includes("Class Choke") && (
                <span
                  data-testid="class-choke-ban-badge"
                  title={topRec.fearlessBanNote ?? topRec.reason}
                  className="inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/50 bg-[#7C3AED]/25 px-2 py-0.5 text-[10px] font-bold text-[#EDE9FE]"
                >
                  <Crosshair className="h-3 w-3 text-[#C4B5FD]" />
                  <span>Class Choke</span>
                </span>
              )}
              {isBanTurn && topRec.lowWrTrapWarning && (
                <span
                  title={topRec.lowWrTrapWarning}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/18 px-2 py-0.5 text-[10px] font-bold text-amber-200"
                >
                  <AlertTriangle className="h-3 w-3 text-amber-300" />
                  <span>Trap — Leave Open</span>
                </span>
              )}
              {isBanTurn && topRec.tags.includes("Comp Deny") && (
                <span
                  title={topRec.reason}
                  className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/45 bg-[#0284C7]/25 px-2 py-0.5 text-[10px] font-bold text-[#BAE6FD]"
                >
                  <Crosshair className="h-3 w-3 text-[#7DD3FC]" />
                  <span>Comp Deny</span>
                </span>
              )}
              {isBanTurn && topRec.tags.includes("Combo Breaker") && (
                <span
                  title={topRec.reason}
                  className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/45 bg-[#D97706]/25 px-2 py-0.5 text-[10px] font-bold text-[#FDE68A]"
                >
                  <Sparkles className="h-3 w-3 text-[#FBBF24]" />
                  <span>Combo Breaker</span>
                </span>
              )}
              {isBanTurn &&
                topRec.tags.includes("Protect Pick") &&
                /protects\s+/i.test(topRec.reason) && (
                <span
                  title={topRec.reason}
                  className="inline-flex items-center gap-1 rounded-full border border-[#10B981]/45 bg-[#059669]/25 px-2 py-0.5 text-[10px] font-bold text-[#A7F3D0]"
                >
                  <Shield className="h-3 w-3 text-[#34D399]" />
                  <span>{isOurTurn ? "Protect Pick" : "Protects Their Pick"}</span>
                </span>
              )}
              {showFpOpenOpBadge && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-[#E2E8F0]">
                  FP1 Open-OP Preserved
                </span>
              )}
            </div>

            {/* Plain-Language 2-3 Coach Sentences */}
            <div className="space-y-1 text-[13px] leading-relaxed text-[#D1D5DB] max-w-[60ch]">
              {plainSentences.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>

            {/* Concrete Next-Turn Impact (2-Ply Expectimax) + Counter-Reply & Bo5 Save Read */}
            {isOurTurn && (topRec.twoPly || twoPlyReply) && (() => {
              const evPeers = orderedSuggestions
                .slice(0, 5)
                .map((s) => s.twoPly?.expectedDeltaPp)
                .filter((v): v is number => v !== undefined);
              const peerAvgEv =
                evPeers.length > 0 ? evPeers.reduce((a, b) => a + b, 0) / evPeers.length : 0;
              const rawEv = topRec.twoPly?.expectedDeltaPp ?? 0;
              const relVsAlt = rawEv - peerAvgEv;
              const allPeersNeg = evPeers.length > 0 && evPeers.every((v) => v <= -0.1);
              const isNegativeAbsolute = rawEv <= -0.1 && relVsAlt >= 0;
              const bestPositiveBanPeer =
                isBanTurn && rawEv < -0.2
                  ? orderedSuggestions
                      .slice(1, 5)
                      .filter((s) => s.safeToBan !== false && (s.twoPly?.expectedDeltaPp ?? -99) >= 0.4)
                      .sort((a, b) => (b.twoPly?.expectedDeltaPp ?? -99) - (a.twoPly?.expectedDeltaPp ?? -99))[0]
                  : undefined;
              return (
              <div className="flex flex-wrap items-center gap-1.5">
                {topRec.twoPly && (
                  <div
                    data-testid="two-ply-ev-chip"
                    title={
                      isBanTurn
                        ? `Counterfactual 2-Ply shift if opponent pivots after banning ${topRec.champion}: ${rawEv >= 0 ? "+" : ""}${rawEv.toFixed(1)}% (${relVsAlt >= 0 ? "+" : ""}${relVsAlt.toFixed(1)}% vs Top-5 peers).`
                        : `2-Ply Expectimax expected win% shift after enemy response: ${rawEv >= 0 ? "+" : ""}${rawEv.toFixed(1)}% (${relVsAlt >= 0 ? "+" : ""}${relVsAlt.toFixed(1)}% vs average Top-5 alternative).`
                    }
                    className={`inline-flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[10.5px] tabular-nums ${
                      rawEv >= 0.4 || (isNegativeAbsolute && relVsAlt >= 0.4)
                        ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#A7F3D0]"
                        : rawEv <= -0.4 && !isNegativeAbsolute && !isBanTurn
                          ? "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FECDD3]"
                          : "border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#E0F2FE]"
                    }`}
                  >
                    <span className="font-bold uppercase tracking-wide text-[9.5px] opacity-85">
                      {isBanTurn
                        ? allPeersNeg && relVsAlt >= 0
                          ? "Best vs Deep Pool"
                          : rawEv <= -0.1
                            ? "Pivot Shift"
                            : "Ban Impact"
                        : isNegativeAbsolute
                          ? "Best vs Reply"
                          : "Next-Turn Impact"}
                    </span>
                    <strong className="text-white">
                      {(allPeersNeg && relVsAlt >= 0) || (!isBanTurn && isNegativeAbsolute)
                        ? `+${relVsAlt.toFixed(1)}% vs alt`
                        : `${rawEv >= 0 ? "+" : ""}${rawEv.toFixed(1)}%`}
                    </strong>
                    {topRec.twoPly.worstReplyChamp && (
                      <span className="text-[#CBD5E1]">
                        · {isBanTurn ? "Enemy Pivot" : "Watch Reply"}:{" "}
                        <strong className="text-white">
                          {topRec.twoPly.worstReplySlotLabel} {topRec.twoPly.worstReplyChamp}
                        </strong>{" "}
                        ({topRec.twoPly.worstReplyDeltaPp >= 0 ? "+" : ""}
                        {topRec.twoPly.worstReplyDeltaPp.toFixed(1)}%)
                      </span>
                    )}
                  </div>
                )}
                {bestPositiveBanPeer && bestPositiveBanPeer.twoPly && (
                  <button
                    type="button"
                    onClick={() => onLockChampion(bestPositiveBanPeer.champion)}
                    title={`Stage priority #1 is ${topRec.champion}, but banning ${bestPositiveBanPeer.champion} yields the highest counterfactual Win% impact (+${bestPositiveBanPeer.twoPly.expectedDeltaPp.toFixed(1)}%). Click to ban.`}
                    className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#10B981]/40 bg-[#10B981]/14 px-2 py-1 font-mono text-[10px] font-bold text-[#6EE7B7] hover:bg-[#10B981]/25 cursor-pointer tabular-nums"
                  >
                    <span>
                      Highest Win% Ban: {bestPositiveBanPeer.champion} (+
                      {bestPositiveBanPeer.twoPly.expectedDeltaPp.toFixed(1)}%)
                    </span>
                  </button>
                )}
                {topRec.twoPly?.fearlessBurnRisk === "save_alert" && topRec.twoPly.fearlessBurnNote && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-1 font-mono text-[10px] font-semibold text-amber-200">
                    Bo5 Save: {topRec.twoPly.fearlessBurnNote}
                  </span>
                )}
              </div>
              );
            })()}
            {isOurTurn && twoPlyReply && (
              <div
                className={`inline-flex items-start gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] leading-snug max-w-[64ch] ${
                  twoPlyReply.severity === "pinch_alert"
                    ? "border-amber-400/35 bg-amber-500/14 text-amber-100"
                    : twoPlyReply.severity === "watch"
                      ? "border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#E0F2FE]"
                      : "border-white/[0.1] bg-white/[0.04] text-[#CBD5E1]"
                }`}
              >
                <span
                  className={`mt-0.5 shrink-0 rounded px-1 py-px font-mono text-[9.5px] font-bold uppercase tracking-wide ${
                    twoPlyReply.severity === "pinch_alert"
                      ? "bg-amber-400/25 text-amber-200"
                      : twoPlyReply.severity === "watch"
                        ? "bg-[#38BDF8]/25 text-[#7DD3FC]"
                        : "bg-white/10 text-[#94A3B8]"
                  }`}
                >
                  2-Ply
                </span>
                <span>{twoPlyReply.headline}</span>
              </div>
            )}
            {canAnswerOpenRead && (
              <div
                data-testid="ban-can-answer-open"
                className="inline-flex items-start gap-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/[0.1] px-2.5 py-1 text-[11.5px] leading-snug text-[#D1FAE5] max-w-[64ch]"
              >
                <span className="mt-0.5 shrink-0 rounded bg-[#10B981]/25 px-1.5 py-px font-mono text-[9.5px] font-bold uppercase tracking-wide text-[#6EE7B7]">
                  Can Answer
                </span>
                <span>{canAnswerOpenRead.text}</span>
              </div>
            )}
            {pinchRescueOpt && (
              <div
                data-testid="pick-pinch-rescue-strip"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-500/14 px-2.5 py-1 text-[11.5px] leading-snug text-amber-100 max-w-[64ch]"
              >
                <div className="inline-flex items-start gap-1.5 min-w-0">
                  <span className="mt-0.5 shrink-0 rounded bg-amber-400/25 px-1.5 py-px font-mono text-[9.5px] font-bold uppercase tracking-wide text-amber-200">
                    Pinch Rescue · {roleLabel(pinchRescueOpt.role, locale)}
                  </span>
                  <span>
                    {pinchRescueOpt.playerName} down to {pinchRescueOpt.remainingComfort ?? 0} comfort{" "}
                    {(pinchRescueOpt.enemyBansInRole ?? 0) >= 1
                      ? `(${pinchRescueOpt.enemyBansInRole} enemy ${roleLabel(pinchRescueOpt.role, locale)} ${(pinchRescueOpt.enemyBansInRole ?? 0) === 1 ? "ban" : "bans"})`
                      : "(Fearless cliff)"}
                    {" — "}lock <strong>{pinchRescueOpt.champion}</strong> before Phase-2 bans.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onLockChampion(pinchRescueOpt.champion)}
                  className="tactical-btn shrink-0 rounded-md bg-amber-300 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0E1014] hover:bg-amber-200 cursor-pointer"
                >
                  Pick {pinchRescueOpt.champion}
                </button>
              </div>
            )}

            {/* Collapsible Model Factor Details + Empirical Turn Calibration Receipt + Synced Mode */}
            <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {topRec.factors && topRec.factors.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDetailsOpen((o) => !o)}
                    aria-expanded={detailsOpen}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#94A3B8] hover:text-white cursor-pointer"
                  >
                    <span>{t(locale, "draft_model_details_toggle")}</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform duration-150 ${
                        detailsOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                )}
                {turnCalibration && (
                  <span
                    title={turnCalibration.tooltip}
                    className="rounded-md border border-white/[0.1] bg-black/40 px-2 py-0.5 font-mono text-[10px] font-medium text-[#CBD5E1] tabular-nums"
                  >
                    {turnCalibration.fullReceipt}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {hasTwoPlyEv && (
                  <div
                    role="group"
                    aria-label="Ranking mode"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.12] bg-black/40 p-0.5 text-[10px] font-semibold"
                  >
                    {(
                      [
                        ["policy", "Model"],
                        ["ev", "Best vs Reply"],
                      ] as const
                    ).map(([mode, lbl]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={rankMode === mode}
                        onClick={() => setRankMode(mode)}
                        className={`tactical-btn rounded-md px-2 py-0.5 cursor-pointer ${
                          rankMode === mode
                            ? mode === "ev"
                              ? "bg-[#0284C7] text-white"
                              : "bg-white/18 text-white"
                            : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}
                {onComfortSliderChange && (
                  <div
                    role="group"
                    aria-label="Recommendation bias"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.12] bg-black/40 p-0.5 text-[10px] font-semibold"
                  >
                    {(
                      [
                        [10, "Meta", comfortSlider < 35],
                        [50, "Balanced", comfortSlider >= 35 && comfortSlider <= 65],
                        [90, "Comfort", comfortSlider > 65],
                      ] as const
                    ).map(([val, lbl, active]) => (
                      <button
                        key={lbl}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onComfortSliderChange(val)}
                        className={`tactical-btn rounded-md px-2 py-0.5 cursor-pointer ${
                          active
                            ? val === 10
                              ? "bg-[#2563EB] text-white"
                              : val === 90
                                ? "bg-[#059669] text-white"
                                : "bg-white/18 text-white"
                            : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {topRec.factors && topRec.factors.length > 0 && detailsOpen && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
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
          className={`tactical-btn w-full sm:w-auto shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-bold tracking-tight cursor-pointer ${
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

      {topRec.volatileBlindWarning && (
        <div className="relative z-10 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/18 border border-amber-400/25 px-3 py-1 text-[11.5px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>{topRec.volatileBlindWarning}</span>
        </div>
      )}

      {/* Runner-Up Strip (#2..#5) */}
      <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 border-t border-white/[0.1]">
        {orderedSuggestions.slice(1, 5).map((rec, idx) => (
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
            className={`bento-glass tactical-btn flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-left hover:-translate-y-px hover:border-white/30 hover:bg-white/[0.14] cursor-pointer ${
              rec.ownComfortWarning
                ? "border-amber-400/40"
                : rec.scrimAlert
                  ? "border-[#A78BFA]/45"
                  : ""
            }`}
          >
            <ChampAvatar
              name={rec.champion}
              ddKey={model.champions[rec.champion]?.dd_key}
              size="xs"
              banned={isBanTurn}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <div className="truncate text-[11.5px] font-semibold text-white">
                  #{idx + 2} {rec.champion}
                </div>
                {!isBanTurn && rec.rosterFit && !rec.ownComfortWarning && !rec.scrimAlert && !rec.focusNote && (
                  <span
                    className={`shrink-0 font-mono text-[9px] font-semibold ${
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
                )}
              </div>
              <div className="flex items-center gap-1 font-mono text-[9.5px] text-[#94A3B8] tabular-nums">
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
                      {roleLabel(rec.role, locale)} · {Math.round(rec.probability * 100)}%
                    </span>
                    {isOurTurn && rec.twoPly && (() => {
                      const peerVals = orderedSuggestions
                        .slice(0, 5)
                        .map((s) => s.twoPly?.expectedDeltaPp)
                        .filter((v): v is number => v !== undefined);
                      const allNeg = peerVals.length > 0 && peerVals.every((v) => v <= -0.1);
                      const avgV =
                        peerVals.length > 0
                          ? peerVals.reduce((a, b) => a + b, 0) / peerVals.length
                          : 0;
                      const displayVal = allNeg
                        ? rec.twoPly.expectedDeltaPp - avgV
                        : rec.twoPly.expectedDeltaPp;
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
                          · {displayVal >= 0 ? "+" : ""}
                          {displayVal.toFixed(1)}%
                        </span>
                      );
                    })()}
                    {rec.focusNote && (
                      <span className="truncate font-semibold text-amber-300">
                        · Focus
                      </span>
                    )}
                    {isBanTurn && rec.tags.includes("Comp Deny") && (
                      <span className="truncate font-semibold text-[#7DD3FC]">
                        · Comp Deny
                      </span>
                    )}
                    {isBanTurn && !rec.tags.includes("Comp Deny") && rec.tags.includes("Combo Breaker") && (
                      <span className="truncate font-semibold text-[#FDE68A]">
                        · Combo
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </button>
        ))}
      </div>

      {/* Enemy Pivot Watch: Denied Priority Pick Fallbacks (Goldmine #2) */}
      {deniedFallbacks && deniedFallbacks.length > 0 && (
        <div className="relative z-10 space-y-1.5 pt-2.5 border-t border-white/[0.1]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-300">
              <Radar className="h-3 w-3 shrink-0" />
              <span>Enemy Pivot Watch</span>
            </span>
            <span className="font-mono text-[9.5px] text-[#94A3B8]">
              {isBanTurn
                ? "Click pivot to follow-up ban"
                : isOurTurn
                  ? "Click to steal / deny pivot"
                  : "Click to lock enemy pivot"}
            </span>
          </div>
          <div className="space-y-1.5">
            {deniedFallbacks.map((alert) => (
              <div
                key={`${alert.role}-${alert.deniedChampion}`}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-400/25 bg-amber-500/[0.08] px-2.5 py-1.5 text-[11.5px]"
              >
                <span className="inline-flex items-center gap-1.5 text-[#FDE68A] shrink-0">
                  <ChampAvatar
                    name={alert.deniedChampion}
                    ddKey={model.champions[alert.deniedChampion]?.dd_key}
                    size="xs"
                    banned
                    className="!h-4 !w-4"
                  />
                  <strong className="text-white">{alert.deniedChampion}</strong>
                  <span className="text-[#CBD5E1]">denied →</span>
                  <strong className="text-amber-200">{alert.playerName}</strong>
                  <span className="font-mono text-[9.5px] uppercase text-[#94A3B8]">
                    ({roleLabel(alert.role, locale)})
                  </span>
                  <span className="text-[#CBD5E1]">pivots to</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {alert.pivots.map((pv) => {
                    const losses = Math.max(0, pv.games - pv.wins);
                    const wrPct = Math.round(pv.wr * 100);
                    return (
                      <button
                        key={`${alert.deniedChampion}-${pv.champion}`}
                        type="button"
                        onClick={() => onLockChampion(pv.champion)}
                        title={
                          isBanTurn
                            ? `Ban ${possessive(alert.playerName)} fallback ${pv.champion} (${pv.wins}–${losses}, ${wrPct}%)`
                            : isOurTurn
                              ? `Steal / pick ${pv.champion} (${alert.playerName} fallback: ${pv.wins}–${losses}, ${wrPct}%)`
                              : `Lock enemy pivot ${pv.champion} (${alert.playerName}: ${pv.wins}–${losses}, ${wrPct}%)`
                        }
                        className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/[0.14] bg-black/40 px-2 py-0.5 text-[11px] text-white hover:border-amber-400/60 hover:bg-amber-500/20 cursor-pointer tabular-nums"
                      >
                        <ChampAvatar
                          name={pv.champion}
                          ddKey={model.champions[pv.champion]?.dd_key}
                          size="xs"
                          className="!h-4 !w-4"
                        />
                        <span className="font-semibold">{pv.champion}</span>
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            wrPct >= 60 ? "text-[#6EE7B7]" : "text-[#CBD5E1]"
                          }`}
                        >
                          ({pv.wins}–{losses}, {wrPct}%)
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
