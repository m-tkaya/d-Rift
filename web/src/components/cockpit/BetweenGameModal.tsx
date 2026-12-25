"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Flame, Lock, ShieldCheck, Trophy, X } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { advise2026FirstSelection } from "@/lib/draft-engine";
import { fmtGameShort, t } from "@/lib/i18n";
import { solve2026RoFsMinimax } from "@/lib/pro-coach";
import type {
  DraftModelBundle,
  Empirical2026FirstSelection,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

interface BetweenGameModalProps {
  open: boolean;
  initialOurWon: boolean;
  gameNumber: number;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicksThisGame: string[];
  oppPicksThisGame: string[];
  priorBurnedSet: Set<string>;
  empirical2026: Empirical2026FirstSelection;
  model: DraftModelBundle;
  locale: Locale;
  onClose: () => void;
  onConfirm: (opts: {
    ourWon: boolean;
    nextMapSide: MapSide;
    nextIsFirstPick: boolean;
  }) => void;
}

/**
 * 60-Second Between-Game Transition Modal (FR-12.6 / P1-3).
 * Marks Game k winner, previews the 10 champions entering the Hard Fearless Vault,
 * runs `advise2026FirstSelection` conditioned on the updated lockouts, and sets Game k+1 side & pick order.
 */
export function BetweenGameModal({
  open,
  initialOurWon,
  gameNumber,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  ourPicksThisGame,
  oppPicksThisGame,
  priorBurnedSet,
  empirical2026,
  model,
  locale,
  onClose,
  onConfirm,
}: BetweenGameModalProps) {
  const isTr = locale === "tr";
  const [ourWon, setOurWon] = useState(initialOurWon);
  const [nextMapSide, setNextMapSide] = useState<MapSide>("blue");
  const [nextIsFirstPick, setNextIsFirstPick] = useState<boolean>(true);

  useEffect(() => {
    if (!open) return;
    setOurWon(initialOurWon);
  }, [open, initialOurWon]);

  // Updated cumulative Hard Fearless lockouts entering Game k+1
  const nextBurnedSet = useMemo(() => {
    const s = new Set<string>(priorBurnedSet);
    ourPicksThisGame.forEach((c) => s.add(c));
    oppPicksThisGame.forEach((c) => s.add(c));
    return s;
  }, [priorBurnedSet, ourPicksThisGame, oppPicksThisGame]);

  const nextGameNumber = Math.min(5, gameNumber + 1);

  const nextFsAdvice = useMemo(
    () =>
      advise2026FirstSelection({
        gameNumber: nextGameNumber,
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: nextBurnedSet,
        model,
        empirical2026,
        locale,
      }),
    [nextGameNumber, ourTeam, oppTeam, ourLineup, oppLineup, nextBurnedSet, model, empirical2026, locale]
  );

  const rofsMinimax = useMemo(
    () =>
      solve2026RoFsMinimax({
        ourTeam,
        oppTeam,
        gameNumber: nextGameNumber,
        selector: ourWon ? "opp" : "us",
        model,
        locale,
      }),
    [ourTeam, oppTeam, nextGameNumber, ourWon, model, locale]
  );

  // Sync smart default side/order from 2-Stage RoFS Minimax Solver whenever winner/modal changes
  useEffect(() => {
    if (!open) return;
    setNextMapSide(rofsMinimax.recommended.resultingOurSide);
    setNextIsFirstPick(rofsMinimax.recommended.resultingOurIsFp);
  }, [open, rofsMinimax.recommended.resultingOurSide, rofsMinimax.recommended.resultingOurIsFp]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const newBurnsCount = ourPicksThisGame.length + oppPicksThisGame.length;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isTr ? "Oyun Arası 60 Saniye Geçişi" : "60-Second Between-Game Transition"}
    >
      <div
        className="w-full max-w-[600px] rounded-[26px] border border-white/15 bg-[#090E1B] p-6 shadow-[0_32px_80px_-16px_rgba(0,0,0,0.96)] space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#7DD3FC]">
              <Flame className="h-3 w-3" />
              <span>
                {isTr
                  ? `Oyun Arası 60 sn · ${fmtGameShort(gameNumber, locale)} → ${fmtGameShort(nextGameNumber, locale)}`
                  : `60s Between-Game Transition · Game ${gameNumber} → Game ${nextGameNumber}`}
              </span>
            </div>
            <h2 className="font-display text-[20px] font-bold text-white">
              {isTr
                ? `Maç ${gameNumber} Sonucunu Kilitle & Maç ${nextGameNumber} Hazırlığı`
                : `Lock Game ${gameNumber} & Prep Game ${nextGameNumber}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-xl border border-white/10 bg-white/[0.04] p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 1. Winner Selection */}
        <div className="space-y-2">
          <div className="text-[11.5px] font-semibold text-[#94A3B8]">
            {isTr ? `1. Maç ${gameNumber} Kazananı` : `1. Game ${gameNumber} Winner`}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setOurWon(true)}
              className={`tactical-btn flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold cursor-pointer ${
                ourWon
                  ? "border-[#10B981] bg-[#10B981]/20 text-[#34D399]"
                  : "border-white/[0.09] bg-white/[0.03] text-[#94A3B8] hover:text-white"
              }`}
            >
              <Trophy className="h-4 w-4" />
              <span>{ourTeam.team_name} {isTr ? "Kazandı" : "Won"}</span>
            </button>
            <button
              type="button"
              onClick={() => setOurWon(false)}
              className={`tactical-btn flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold cursor-pointer ${
                !ourWon
                  ? "border-[#F43F5E] bg-[#F43F5E]/20 text-[#FDA4AF]"
                  : "border-white/[0.09] bg-white/[0.03] text-[#94A3B8] hover:text-white"
              }`}
            >
              <Trophy className="h-4 w-4" />
              <span>{oppTeam.team_name} {isTr ? "Kazandı" : "Won"}</span>
            </button>
          </div>
        </div>

        {/* 2. Hard Fearless Vault Preview (10 Picks Locked) */}
        <div className="rounded-2xl border border-[#F5B963]/25 bg-[#F5B963]/[0.06] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5B963]">
              <Lock className="h-3.5 w-3.5" />
              {isTr
                ? `Hard Fearless Kasasına Eklenecek (${newBurnsCount} şampiyon)`
                : `Entering Hard Fearless Vault (${newBurnsCount} picks)`}
            </span>
            <span className="font-mono text-[11px] text-[#CBD5E1]">
              {isTr ? `Toplam kilitli: ${nextBurnedSet.size}` : `Total locked: ${nextBurnedSet.size}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[...ourPicksThisGame, ...oppPicksThisGame].map((ch) => (
              <div
                key={ch}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black/40 border border-white/[0.08] px-2 py-1 text-[11px] text-[#E2E8F0]"
              >
                <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" burnedGame={gameNumber} />
                <span>{ch}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 3. 2026 RoFS 2-Stage Minimax Game-Theory Solver for Game k+1 */}
        <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#38BDF8]/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-[#7DD3FC]">
              <ShieldCheck className="h-4 w-4" />
              {t(locale, "rofs_minimax_title")} · {fmtGameShort(nextGameNumber, locale)}
            </span>
            <span className="text-[11px] text-[#CBD5E1]">
              {!ourWon
                ? isTr
                  ? "Seçim hakkı sende (mağlubiyet sonrası)"
                  : "You hold First Selection (post-loss)"
                : isTr
                  ? "Rakip seçim hakkına sahip"
                  : "Opponent holds First Selection"}
            </span>
          </div>

          <div className="text-[14px] font-bold text-white leading-snug">
            {rofsMinimax.summaryHeadline}
          </div>
          <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
            {rofsMinimax.summaryRationale}
            {nextFsAdvice.empiricalSummary.pinchedEnemyNote
              ? ` · ${nextFsAdvice.empiricalSummary.pinchedEnemyNote}.`
              : ""}
          </p>

          {/* Clickable 2-Stage Minimax Branches (Click any row to apply its resulting Side + Order!) */}
          <div className="space-y-1.5">
            {rofsMinimax.branches.slice(0, 3).map((br) => {
              const isSelectedBranch =
                nextMapSide === br.resultingOurSide && nextIsFirstPick === br.resultingOurIsFp;
              return (
                <button
                  key={br.choiceId}
                  type="button"
                  onClick={() => {
                    setNextMapSide(br.resultingOurSide);
                    setNextIsFirstPick(br.resultingOurIsFp);
                  }}
                  className={`tactical-btn flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left cursor-pointer ${
                    isSelectedBranch
                      ? "border-[#38BDF8] bg-[#38BDF8]/18"
                      : "border-white/[0.09] bg-black/35 hover:border-white/25"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold text-white">
                      {br.isOptimal && (
                        <span className="rounded bg-[#10B981]/25 px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-[#6EE7B7]">
                          OPTIMAL
                        </span>
                      )}
                      <span className="truncate">{br.choiceLabel}</span>
                    </div>
                    <div className="text-[11px] text-[#94A3B8] truncate">
                      {br.oppCounterLabel} · {br.resultingCellLabel}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <div className="text-[13px] font-bold text-[#7DD3FC]">
                      {(br.ourMinimaxProb * 100).toFixed(1)}%
                    </div>
                    <div className="text-[9.5px] text-[#94A3B8]">{t(locale, "rofs_minimax_floor")}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Configure Next Game Side & Pick Order */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.1]">
            <span className="text-[11.5px] font-medium text-[#94A3B8]">
              {isTr ? `Maç ${nextGameNumber} Başlangıç Ayarı:` : `Game ${nextGameNumber} Setup:`}
            </span>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl bg-black/45 p-0.5 border border-white/[0.09] text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setNextMapSide("blue")}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    nextMapSide === "blue" ? "bg-[#38BDF8] text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {isTr ? "Mavi Taraf" : "Blue Side"}
                </button>
                <button
                  type="button"
                  onClick={() => setNextMapSide("red")}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    nextMapSide === "red" ? "bg-[#F43F5E] text-white" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {isTr ? "Kırmızı Taraf" : "Red Side"}
                </button>
              </div>

              <div className="inline-flex rounded-xl bg-black/45 p-0.5 border border-white/[0.09] text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setNextIsFirstPick(true)}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    nextIsFirstPick ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {isTr ? "1. Seçim" : "1st Pick"}
                </button>
                <button
                  type="button"
                  onClick={() => setNextIsFirstPick(false)}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    !nextIsFirstPick ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {isTr ? "2. Seçim" : "2nd Pick"}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="tactical-btn rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-[12.5px] font-medium text-[#CBD5E1] hover:bg-white/[0.1] cursor-pointer"
          >
            {isTr ? "Vazgeç" : "Cancel"}
          </button>
          <button
            type="button"
            onClick={() => onConfirm({ ourWon, nextMapSide, nextIsFirstPick })}
            className="tactical-btn inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2 text-[13px] font-bold text-[#05070B] shadow-[0_8px_24px_-6px_rgba(56,189,248,0.5)] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4 text-[#0284C7]" />
            <span>
              {isTr
                ? `Maç ${gameNumber}'i Kilitle & Maç ${nextGameNumber}'e Geç`
                : `Lock Game ${gameNumber} & Start Game ${nextGameNumber}`}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
