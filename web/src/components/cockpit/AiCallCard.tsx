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
  type FiveAxisCompAudit,
  type PickStealRisk,
} from "@/lib/pro-coach";
import { roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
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
  stealRisk?: PickStealRisk | null;
  comfortSlider: number;
  onComfortSliderChange?: (v: number) => void;
  onLockChampion: (champ: string) => void;
  onCompleteGame: (ourWon: boolean) => void;
  onOpenTransitionModal?: (ourWon: boolean) => void;
  fiveAxis?: FiveAxisCompAudit;
  winCondition?: CompWinConditionRead;
  onCopyDraftReview?: () => void;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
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
    model,
    locale,
  } = params;
  const isTr = locale === "tr";
  const sentences: string[] = [];
  const champEntry = model.champions[rec.champion];
  const presencePct = Math.round((champEntry?.patch_presence ?? 0) * 100);

  if (rec.scrimAlert) {
    const a = rec.scrimAlert;
    const noteSuffix = a.note ? ` — "${a.note}"` : "";
    sentences.push(
      isTr
        ? `Özel Scrim İstihbaratı: ${a.playerName} (${roleLabel(a.role, locale)}) için ${a.champion} ${a.threat === "must_ban" ? "Mutlak Ban" : "Radar"} olarak işaretlendi${noteSuffix}.`
        : `Private Scrim Intel: ${a.playerName} (${a.role.toUpperCase()}) is flagged on ${a.champion} as ${a.threat === "must_ban" ? "Must-Ban" : "Watch"}${noteSuffix}.`
    );
  }
  if (rec.focusNote) {
    sentences.push(rec.focusNote);
  }
  if (rec.compGuardNote) {
    sentences.push(rec.compGuardNote);
  }

  if (isBan) {
    // 1. Check ONLY the target team (`waitingTeam` / `waitingLineup`) player pool & priority denial drop-off
    const targetPlayer = waitingLineup[rec.role];
    const targetPoolHit = targetPlayer?.pool?.find((p) => p.champion === rec.champion);
    const denialCard =
      waitingTeam.how_to_win.find(
        (c) => c.type === "priority_denial" && c.champion === rec.champion && c.role === rec.role
      ) ??
      waitingTeam.how_to_win.find(
        (c) => c.type === "priority_denial" && c.champion === rec.champion
      );

    if (denialCard && (denialCard.with_n ?? 0) >= 3) {
      const k = denialCard.with_k ?? 0;
      const n = denialCard.with_n ?? 0;
      const wr = Math.round((denialCard.with_wr ?? 0) * 100);
      const drop = Math.round((denialCard.wr_drop_when_denied ?? 0) * 100);
      sentences.push(
        isTr
          ? `${waitingTeam.team_name} oyuncusu ${denialCard.player_name} ${rec.champion} ile ${n} maçta %${wr} kazandı (${k}/${n})${drop >= 5 ? `; kapatılınca ${waitingTeam.team_name} kazanma oranı ${drop} puan düşüyor` : ""}.`
          : `${waitingTeam.team_name}'s ${denialCard.player_name} has won ${wr}% on ${rec.champion} across ${n} games (${k}/${n})${drop >= 5 ? `, and denying it drops ${waitingTeam.team_name}'s win rate by ${drop}pp` : ""}.`
      );
    } else if (targetPoolHit && targetPoolHit.games >= 2) {
      const wr = Math.round(targetPoolHit.raw_wr * 100);
      sentences.push(
        isTr
          ? `${waitingTeam.team_name} oyuncusu ${targetPlayer.player_name} bu şampiyonu ${targetPoolHit.games} maçta %${wr} kazanma oranıyla oynuyor${targetPoolHit.hot_streak ? " ve son serilerde sıcak formda" : ""}.`
          : `${waitingTeam.team_name}'s ${targetPlayer.player_name} plays ${rec.champion} at ${wr}% win rate across ${targetPoolHit.games} games${targetPoolHit.hot_streak ? " and enters on a hot streak" : ""}.`
      );
    }

    // 2. Check active 2v2 synergy threat with already-locked target-team picks
    const synergyThreat = model.synergy_pairs.find(
      (sp) =>
        (sp.a === rec.champion && waitingPicks.includes(sp.b)) ||
        (sp.b === rec.champion && waitingPicks.includes(sp.a))
    );
    if (synergyThreat) {
      const partner = synergyThreat.a === rec.champion ? synergyThreat.b : synergyThreat.a;
      sentences.push(
        isTr
          ? `${waitingTeam.team_name} tarafının kilitlediği ${partner} ile güçlü 2v2 ikilisi kurmasını engeller (${synergyThreat.games} pro maç).`
          : `Breaks a high-synergy 2v2 pairing with ${waitingTeam.team_name}'s locked ${partner} (${synergyThreat.games} pro games).`
      );
    }

    // 3. Patch priority / safety context (ONLY say safe-to-ban if truly safe & NOT in acting team's own comfort pool!)
    const trulySafe = Boolean(rec.safeToBan) && !rec.ownComfortWarning;
    if (presencePct >= 25) {
      const safeClauseEn = trulySafe
        ? isOurTurn
          ? ` without touching ${actingTeam.team_name}'s comfort pool`
          : ` without hurting ${actingTeam.team_name}'s own lineup`
        : "";
      const safeClauseTr = trulySafe
        ? ` ve ${actingTeam.team_name} konfor havuzunu zedelemeden kapatılabilir`
        : "";
      sentences.push(
        isTr
          ? `Aktif yamada %${presencePct} varlık oranıyla yüksek öncelikli tehdit${safeClauseTr}.`
          : `Sits at ${presencePct}% presence on the current patch${safeClauseEn}.`
      );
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
          ? isTr
            ? ` (14. dakikada ${gdRounded >= 0 ? "+" : ""}${gdRounded} altın farkı)`
            : ` (${gdRounded >= 0 ? `+${gdRounded} gold lead` : `${gdRounded} gold deficit`} at 14 min)`
          : "";
      sentences.push(
        isTr
          ? `${ourPlayer.player_name} bunu ${poolHit.games} maçta %${wr} kazandı${gd14Note}.`
          : `${ourPlayer.player_name} has won ${wr}% on ${rec.champion} across ${poolHit.games} games${gd14Note}.`
      );

      // Transparent coaching trade-off when active patch priority outweighs a low historical WR
      if (rec.rosterFit?.status === "low_wr_comfort") {
        const comfortAlt = alternatives.find(
          (alt) => alt.rosterFit?.status === "proven_comfort"
        );
        const altPlayer = comfortAlt ? actingLineup[comfortAlt.role] : undefined;
        const altPool = comfortAlt
          ? altPlayer?.pool?.find((p) => p.champion === comfortAlt.champion)
          : undefined;
        const altWr = altPool ? Math.round(altPool.raw_wr * 100) : null;
        sentences.push(
          comfortAlt && altWr !== null
            ? isTr
              ? `Aktif yama önceliği (%${presencePct} varlık) düşük geçmiş WR'nin önüne geçiyor — yüksek konfor istersen aşağıda ${comfortAlt.champion} (%${altWr} WR) hazır.`
              : `Ranked #1 on active patch priority (${presencePct}% presence) despite ${wr}% player WR — pivot to proven comfort (${comfortAlt.champion}, ${altWr}% WR) below if you prefer comfort.`
            : isTr
              ? `Aktif yama önceliği (%${presencePct} varlık) ve rol baskısı nedeniyle düşük geçmiş WR'ye rağmen #1 sırada.`
              : `Ranked #1 on active patch priority (${presencePct}% presence) and role pressure despite ${wr}% historical WR.`
        );
      }
    } else if (ourPlayer) {
      sentences.push(
        isTr
          ? `${ourPlayer.player_name} için güçlü yama önceliği (%${presencePct} varlık) — açık ${roleLabel(rec.role, locale)} slotunu doldurur.`
          : `High-priority patch pick (${presencePct}% presence) filling ${ourPlayer.player_name}'s open ${roleLabel(rec.role, locale)} slot.`
      );
    }

    const laneCounter = model.lane_counters.find(
      (lc) =>
        lc.role === rec.role &&
        lc.champ === rec.champion &&
        waitingPicks.includes(lc.vs) &&
        lc.games >= 3
    );
    if (laneCounter && laneCounter.avg_gd14 !== null && laneCounter.avg_gd14 > 0) {
      sentences.push(
        isTr
          ? `${laneCounter.vs} karşısında koridorda 14. dakikada ortalama +${Math.round(laneCounter.avg_gd14)} altın önde bitiriyor (${laneCounter.games} maç).`
          : `Averages +${Math.round(laneCounter.avg_gd14)} gold ahead at 14 min in lane against ${laneCounter.vs} (${laneCounter.games} pro games).`
      );
    }

    const allySynergy = model.synergy_pairs.find(
      (sp) =>
        (sp.a === rec.champion && actingPicks.includes(sp.b)) ||
        (sp.b === rec.champion && actingPicks.includes(sp.a))
    );
    if (allySynergy) {
      const ally = allySynergy.a === rec.champion ? allySynergy.b : allySynergy.a;
      sentences.push(
        isTr
          ? isOurTurn
            ? `Kilitlediğin ${ally} ile kanıtlanmış 2v2 sinerjisi oluşturur (${allySynergy.games} pro maç).`
            : `${actingTeam.team_name} tarafının kilitlediği ${ally} ile kanıtlanmış 2v2 sinerjisi oluşturur (${allySynergy.games} pro maç).`
          : isOurTurn
            ? `Pairs cleanly with your locked ${ally} in 2v2 skirmishes (${allySynergy.games} pro games).`
            : `Pairs cleanly with ${actingTeam.team_name}'s locked ${ally} in 2v2 skirmishes (${allySynergy.games} pro games).`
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
  stealRisk,
  comfortSlider,
  onComfortSliderChange,
  onLockChampion,
  onCompleteGame,
  onOpenTransitionModal,
  fiveAxis,
  winCondition,
  onCopyDraftReview,
  ourTeam,
  oppTeam,
  model,
  locale,
}: AiCallCardProps) {
  const isTr = locale === "tr";
  const [detailsOpen, setDetailsOpen] = useState(false);

  const topRec = slotSuggestions[0];
  const isBanTurn = activeSlot?.type === "ban";
  const actingIsFpBan =
    isBanTurn && (activeSlot.seq === 1 || activeSlot.seq === 3 || activeSlot.seq === 5);

  const plainSentences = useMemo(() => {
    if (!topRec || !activeSlot) return [];
    return buildPlainCoachSentences({
      rec: topRec,
      alternatives: slotSuggestions.slice(1, 5),
      isBan: isBanTurn,
      isOurTurn,
      actingTeam,
      waitingTeam,
      actingLineup,
      waitingLineup,
      actingPicks,
      waitingPicks,
      model,
      locale,
    });
  }, [
    topRec,
    slotSuggestions,
    activeSlot,
    isBanTurn,
    isOurTurn,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    model,
    locale,
  ]);

  if (!isDraftComplete && (!activeSlot || !topRec)) {
    return (
      <div className="bento-card rounded-[24px] p-5 border-white/[0.1] text-center space-y-1.5">
        <div className="font-display text-[15px] font-bold text-white">
          {isTr ? "Bu slot için açık şampiyon önerisi yok" : "No open champion suggestions for this slot"}
        </div>
        <p className="text-[12px] text-[#94A3B8]">
          {isTr
            ? "Aşağıdaki şampiyon ızgarasından manuel seçim yapabilir veya bir önceki adımı geri alabilirsin."
            : "Pick manually from the champion grid below or undo the last action."}
        </p>
      </div>
    );
  }

  if (isDraftComplete || !activeSlot || !topRec) {
    const ourLabel = shortTeamLabel(ourTeam, oppTeam, isTr ? "Biz" : "Us");
    const oppLabel = shortTeamLabel(oppTeam, ourTeam, isTr ? "Rakip" : "Opp");
    const verdictToneCls =
      fiveAxis?.verdictTone === "our"
        ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#6EE7B7]"
        : fiveAxis?.verdictTone === "opp"
          ? "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FDA4AF]"
          : "border-[#38BDF8]/30 bg-[#38BDF8]/12 text-[#7DD3FC]";

    return (
      <div className="bento-card rounded-[24px] p-5 space-y-4 border-[#38BDF8]/30">
        {/* Top Verdict & Action Row */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-2 font-broadcast text-[24px] font-bold uppercase text-white leading-none">
              <Trophy className="h-5 w-5 text-[#38BDF8]" />
              <span>
                {isTr ? `Maç ${gameNumber} Draft Karnesi` : `Game ${gameNumber} Post-Draft Verdict`}
              </span>
            </div>
            {fiveAxis && (
              <div
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${verdictToneCls}`}
              >
                <span>{fiveAxis.verdictHeadline}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onCopyDraftReview && (
              <button
                type="button"
                onClick={onCopyDraftReview}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-white/[0.06] px-3 py-2 text-[12px] font-semibold text-white hover:bg-white/[0.14] cursor-pointer"
              >
                <ClipboardCopy className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>{t(locale, "draft_review_copy_btn")}</span>
              </button>
            )}
            {gameNumber >= 5 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-medium text-white">
                <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                {t(locale, "series_complete_badge")}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onOpenTransitionModal ? onOpenTransitionModal(true) : onCompleteGame(true)
                  }
                  className="tactical-btn rounded-xl bg-[#10B981]/20 border border-[#10B981]/35 px-3.5 py-2 text-[12px] font-semibold text-[#34D399] hover:bg-[#10B981]/30 cursor-pointer"
                >
                  {t(locale, "next_game_our_win")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenTransitionModal ? onOpenTransitionModal(false) : onCompleteGame(false)
                  }
                  className="tactical-btn rounded-xl bg-[#F43F5E]/18 border border-[#F43F5E]/35 px-3.5 py-2 text-[12px] font-semibold text-[#FDA4AF] hover:bg-[#F43F5E]/28 cursor-pointer"
                >
                  {t(locale, "next_game_opp_win")}
                </button>
              </>
            )}
          </div>
        </div>

        {/* 5-Axis Pro Comp Scorecard */}
        {fiveAxis && fiveAxis.ready && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums">
            {fiveAxis.axes.map((ax) => (
              <div
                key={ax.key}
                className={`rounded-xl border px-2.5 py-2 space-y-1.5 ${
                  ax.winner === "ours"
                    ? "border-[#38BDF8]/35 bg-[#38BDF8]/[0.07]"
                    : ax.winner === "opp"
                      ? "border-[#F43F5E]/35 bg-[#F43F5E]/[0.07]"
                      : "border-white/[0.08] bg-white/[0.025]"
                }`}
              >
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                  {ax.label}
                </div>
                <div className="flex items-baseline justify-between font-mono text-[13px] font-bold">
                  <span className={ax.winner === "ours" ? "text-[#7DD3FC]" : "text-white"}>
                    {ax.ourScore.toFixed(1)}
                  </span>
                  <span className="text-[9.5px] font-normal text-[#64748B]">vs</span>
                  <span className={ax.winner === "opp" ? "text-[#FDA4AF]" : "text-[#CBD5E1]"}>
                    {ax.oppScore.toFixed(1)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#38BDF8]"
                      style={{ width: `${Math.min(100, ax.ourScore * 10)}%` }}
                    />
                  </div>
                  <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#FB7185]"
                      style={{ width: `${Math.min(100, ax.oppScore * 10)}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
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
                {fiveAxis.synergyAudit?.ready && (
                  <span className="rounded-lg bg-[#10B981]/12 border border-[#10B981]/30 px-2 py-0.5 font-mono text-[11px] text-[#6EE7B7] tabular-nums">
                    {isTr ? "5v5 Sinerji" : "5v5 Synergy"}: {fiveAxis.synergyAudit.ours.score.toFixed(1)} vs{" "}
                    {fiveAxis.synergyAudit.opp.score.toFixed(1)}
                  </span>
                )}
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
      className="obsidian-stage scroll-mt-24 value-flash relative overflow-hidden rounded-2xl p-4 sm:p-5 space-y-3"
    >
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
                    : isTr
                      ? "RAKİP BAN TAHMİNİ"
                      : "OPPONENT LIKELY BAN"
                  : isOurTurn
                    ? t(locale, "top_pick_call")
                    : isTr
                      ? "RAKİP SEÇİM TAHMİNİ"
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
              <span className="font-broadcast text-[30px] sm:text-[34px] font-black uppercase tracking-tight text-white leading-none">
                {topRec.champion}
              </span>
              <span className="font-mono text-[16px] font-bold text-[#CBD5E1] tabular-nums">
                {isTr ? `%${Math.round(topRec.probability * 100)}` : `${Math.round(topRec.probability * 100)}%`}
              </span>
              {isBanTurn && topRec.safeToBan && !topRec.ownComfortWarning && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#059669]/22 border border-[#10B981]/30 px-2 py-0.5 text-[10px] font-semibold text-[#6EE7B7]">
                  <Shield className="h-3 w-3" />
                  {t(locale, "safe_to_ban_badge")}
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
                  <span>{isTr ? "Koç Odağı" : "Coach Focus"}</span>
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
              {actingIsFpBan && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-[#E2E8F0]">
                  {isTr ? "1. Seçim Koruması" : "1st Pick Protected"}
                </span>
              )}
            </div>

            {/* Plain-Language 2-3 Coach Sentences */}
            <div className="space-y-1 text-[13px] leading-relaxed text-[#D1D5DB] max-w-[60ch]">
              {plainSentences.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>

            {/* Collapsible Model Factor Details + Synced Meta/Balanced/Comfort Quick Mode */}
            <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2">
              {topRec.factors && topRec.factors.length > 0 ? (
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
              ) : (
                <span />
              )}
              {onComfortSliderChange && (
                <div
                  role="group"
                  aria-label={isTr ? "Öneri ağırlığı" : "Recommendation bias"}
                  className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.12] bg-black/40 p-0.5 text-[10px] font-semibold"
                >
                  {(
                    [
                      [10, "Meta", comfortSlider < 35],
                      [50, isTr ? "Dengeli" : "Balanced", comfortSlider >= 35 && comfortSlider <= 65],
                      [90, isTr ? "Konfor" : "Comfort", comfortSlider > 65],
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
          className={`tactical-btn w-full sm:w-auto shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-bold shadow-lg cursor-pointer ${
            isBanTurn
              ? "bg-[#DC2626] text-white hover:bg-[#B91C1C]"
              : "bg-white text-[#0E1014] hover:bg-[#F1F5F9]"
          }`}
        >
          {isBanTurn ? t(locale, "click_to_ban") : t(locale, "click_to_pick")}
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
        {slotSuggestions.slice(1, 5).map((rec, idx) => (
          <button
            key={rec.champion}
            type="button"
            onClick={() => onLockChampion(rec.champion)}
            title={
              rec.ownComfortWarning ??
              (rec.scrimAlert
                ? `${t(locale, "scrim_intel_badge")}: ${rec.scrimAlert.playerName} · ${rec.scrimAlert.champion}`
                : undefined)
            }
            className={`bento-glass tactical-btn flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-left hover:bg-white/[0.12] cursor-pointer ${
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
              <div className="truncate text-[11.5px] font-semibold text-white">
                #{idx + 2} {rec.champion}
              </div>
              <div className="flex items-center gap-1 font-mono text-[10px] text-[#94A3B8] truncate">
                {rec.ownComfortWarning ? (
                  <span className="truncate text-amber-300 font-semibold">
                    {isTr ? "Kendi havuzun, koru" : "Own pool — protect"}
                  </span>
                ) : rec.scrimAlert ? (
                  <span className="truncate text-[#C4B5FD] font-semibold">
                    {t(locale, "scrim_intel_badge")} · {rec.scrimAlert.playerName}
                  </span>
                ) : rec.focusNote ? (
                  <span className="truncate text-amber-300 font-semibold">
                    {roleLabel(rec.role, locale)} · {isTr ? "Odak" : "Focus"}
                  </span>
                ) : (
                  <>
                    <span>
                      {roleLabel(rec.role, locale)} ·{" "}
                      {isTr ? `%${Math.round(rec.probability * 100)}` : `${Math.round(rec.probability * 100)}%`}
                    </span>
                    {!isBanTurn && rec.rosterFit && (
                      <span
                        className={`truncate ${
                          rec.rosterFit.status === "proven_comfort"
                            ? "text-[#6EE7B7]"
                            : rec.rosterFit.status === "low_wr_comfort" ||
                                rec.rosterFit.status === "off_meta_comfort"
                              ? "text-amber-300"
                              : "text-[#A5B4FC]"
                        }`}
                      >
                        ·{" "}
                        {rec.rosterFit.status === "meta_reach"
                          ? "0g"
                          : rec.rosterFit.status === "low_wr_comfort"
                            ? isTr
                              ? "Düş"
                              : "LoWR"
                            : rec.rosterFit.status === "off_meta_comfort"
                              ? isTr
                                ? "Eski"
                                : "Off"
                              : isTr
                                ? "Konfor"
                                : "Fit"}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
});
