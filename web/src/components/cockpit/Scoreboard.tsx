"use client";

import React, { memo, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Bot,
  ChevronDown,
  Clock,
  Crosshair,
  Eraser,
  Film,
  Flame,
  GitBranch,
  Info,
  Radar,
  Redo2,
  RotateCcw,
  Sparkles,
  StickyNote,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "../ChampAvatar";
import { TeamCrest } from "../TacticalPrimitives";
import { Term } from "../Term";
import type { LiveRolePressure } from "@/lib/brief-engine";
import type { DraftEdgeBreakdown } from "@/lib/draft-engine";
import type { ScrimAwareSuggestion } from "@/lib/pro-coach";
import { roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
  MapSide,
  ShowcaseSeries,
  TeamDossier,
} from "@/lib/types";

function fmtSignedPp(v: number): string {
  if (Math.abs(v) < 0.005) return "0.0pp";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}pp`;
}

interface ScoreboardProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourMapSide: MapSide;
  setOurMapSide: (side: MapSide) => void;
  ourIsFirstPick: boolean;
  setOurIsFirstPick: (fp: boolean) => void;
  gameNumber: number;
  filledCount: number;
  draftEdge: DraftEdgeBreakdown;
  oppNextSlot: DraftTurnSlot | undefined;
  oppNextMoves: ScrimAwareSuggestion[];
  ourPressure: LiveRolePressure[];
  oppPressure: LiveRolePressure[];
  showcaseSeries: ShowcaseSeries[];
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number) => void;
  onOpenTeamPicker?: (side: "our" | "opp") => void;
  onSwapTeams: () => void;
  autoOpponent: boolean;
  onToggleAutoOpponent?: (next: boolean) => void;
  scenarioBarOpen?: boolean;
  onToggleScenarioBar?: () => void;
  activeScenarioCount?: number;
  activeReplayActive: boolean;
  notesPanelOpen: boolean;
  onToggleNotesPanel: () => void;
  relevantNotesCount: number;
  scrimPanelOpen?: boolean;
  onToggleScrimPanel?: () => void;
  scrimIntelCount?: number;
  timerOn: boolean;
  secondsLeft: number;
  onToggleTimer: () => void;
  selectedSlotChamp: string | null;
  onClearSelectedSlot: () => void;
  canUndo?: boolean;
  onUndo: () => void;
  canRedo?: boolean;
  onRedo?: () => void;
  onResetGame: () => void;
  savedBranchCount: number;
  branchDrawerOpen: boolean;
  onToggleBranchDrawer: () => void;
  model: DraftModelBundle;
  locale: Locale;
}

export const Scoreboard = memo(function Scoreboard({
  ourTeam,
  oppTeam,
  ourMapSide,
  setOurMapSide,
  ourIsFirstPick,
  setOurIsFirstPick,
  gameNumber,
  filledCount,
  draftEdge,
  oppNextSlot,
  oppNextMoves,
  ourPressure,
  oppPressure,
  showcaseSeries,
  onLoadShowcaseGame,
  onOpenTeamPicker,
  onSwapTeams,
  autoOpponent,
  onToggleAutoOpponent,
  scenarioBarOpen = false,
  onToggleScenarioBar,
  activeScenarioCount = 0,
  activeReplayActive,
  notesPanelOpen,
  onToggleNotesPanel,
  relevantNotesCount,
  scrimPanelOpen = false,
  onToggleScrimPanel,
  scrimIntelCount = 0,
  timerOn,
  secondsLeft,
  onToggleTimer,
  selectedSlotChamp,
  onClearSelectedSlot,
  canUndo = filledCount > 0,
  onUndo,
  canRedo = false,
  onRedo,
  onResetGame,
  savedBranchCount,
  branchDrawerOpen,
  onToggleBranchDrawer,
  model,
  locale,
}: ScoreboardProps) {
  const isTr = locale === "tr";
  const [replayMenuOpen, setReplayMenuOpen] = useState(false);
  const [winPopoverOpen, setWinPopoverOpen] = useState(false);
  const [winPopoverPinned, setWinPopoverPinned] = useState(false);
  const replayMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (replayMenuRef.current && !replayMenuRef.current.contains(e.target as Node)) {
        setReplayMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const ourWinPct = Number((draftEdge.projectedProb * 100).toFixed(1));
  const oppWinPct = Number((100 - ourWinPct).toFixed(1));
  const pregameOurPct = Number((draftEdge.pregameBaseProb * 100).toFixed(1));
  const pregameOppPct = Number((100 - pregameOurPct).toFixed(1));

  return (
    <div className="relative bento-card rounded-2xl px-3.5 sm:px-4 py-2.5 space-y-2.5">
      {/* Row 1: Teams + Side/Order + Pre-Game Estimate + Utility Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left Team Cluster */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => onOpenTeamPicker?.("our")}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] px-2.5 py-1 hover:bg-[#EEF0F4] hover:border-[#CBD5E1] cursor-pointer"
          >
            <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
            <span className="font-broadcast text-[17px] sm:text-[18px] font-extrabold uppercase tracking-tight text-[#0F172A] leading-none">
              {ourTeam.team_name}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
          </button>

          <div className="inline-flex items-center gap-1 rounded-lg bg-[#EEF0F4] p-0.5 border border-[#E2E5EC]">
            <button
              type="button"
              onClick={() => {
                const nextSide = ourMapSide === "blue" ? "red" : "blue";
                setOurMapSide(nextSide);
                toast.info(
                  isTr
                    ? `${ourTeam.team_name}: ${nextSide === "blue" ? "Mavi Taraf" : "Kırmızı Taraf"} · ${ourIsFirstPick ? "1. Seçim" : "2. Seçim"}`
                    : `${ourTeam.team_name}: ${nextSide === "blue" ? "Blue Side" : "Red Side"} · ${ourIsFirstPick ? "1st Pick" : "2nd Pick"}`,
                  { id: "draft-side-order", duration: 1600 }
                );
              }}
              className={`tactical-btn rounded-md px-2 py-0.5 text-[11px] font-bold cursor-pointer ${
                ourMapSide === "blue"
                  ? "bg-[#1D4ED8] text-white"
                  : "bg-[#DC2626] text-white"
              }`}
            >
              {ourMapSide === "blue" ? (isTr ? "Mavi" : "Blue") : isTr ? "Kırmızı" : "Red"}
            </button>
            <button
              type="button"
              onClick={() => {
                const nextFp = !ourIsFirstPick;
                setOurIsFirstPick(nextFp);
                toast.info(
                  isTr
                    ? `${ourTeam.team_name}: ${ourMapSide === "blue" ? "Mavi Taraf" : "Kırmızı Taraf"} · ${nextFp ? "1. Seçim (FP)" : "2. Seçim (SP)"}`
                    : `${ourTeam.team_name}: ${ourMapSide === "blue" ? "Blue Side" : "Red Side"} · ${nextFp ? "1st Pick (FP)" : "2nd Pick (SP)"}`,
                  { id: "draft-side-order", duration: 1600 }
                );
              }}
              className={`tactical-btn rounded-md px-2 py-0.5 text-[10.5px] font-bold cursor-pointer ${
                ourIsFirstPick ? "bg-[#0E1014] text-white" : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              {ourIsFirstPick
                ? isTr
                  ? "1. Seçim (FP)"
                  : "1st Pick (FP)"
                : isTr
                  ? "2. Seçim (SP)"
                  : "2nd Pick (SP)"}
            </button>
          </div>
        </div>

        {/* Center: Game Progress + Pre-Game Estimate + Replays */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-lg bg-[#0E1014] px-2.5 py-1 font-mono text-[11px] font-bold text-white tabular-nums">
            {isTr ? `Maç ${gameNumber}` : `Game ${gameNumber}`} · {filledCount}/20
          </span>

          <div
            className="relative"
            onMouseEnter={() => setWinPopoverOpen(true)}
            onMouseLeave={() => {
              if (!winPopoverPinned) setWinPopoverOpen(false);
            }}
          >
            <button
              type="button"
              onClick={() => {
                setWinPopoverPinned((p) => {
                  const next = !p;
                  setWinPopoverOpen(next);
                  return next;
                });
              }}
              aria-expanded={winPopoverOpen}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] px-2.5 py-1 text-[11px] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] cursor-pointer tabular-nums"
            >
              <span>{t(locale, "draft_pregame_est_label")}:</span>
              <span className="font-mono font-bold text-[#0F172A]">
                {pregameOurPct.toFixed(0)}%–{pregameOppPct.toFixed(0)}%
              </span>
              {Math.abs(draftEdge.netDraftEdgePct) >= 0.2 && (
                <span
                  className={`font-mono font-bold ${
                    draftEdge.netDraftEdgePct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                  }`}
                >
                  ({fmtSignedPp(draftEdge.netDraftEdgePct)})
                </span>
              )}
              <Info className="h-3 w-3 text-[#64748B]" />
            </button>

            {winPopoverOpen && (
              <div
                role="dialog"
                aria-label={isTr ? "Kazanma Olasılığı Hesaplaması" : "Win Projection Breakdown"}
                className="popover-enter origin-top absolute left-1/2 top-full z-50 mt-2 w-[340px] sm:w-[390px] -translate-x-1/2 rounded-2xl border border-[#CBD5E1] bg-white p-4 shadow-[0_24px_60px_-16px_rgba(14,16,20,0.28)] space-y-3 text-left text-[#0F172A]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display text-[14.5px] font-bold text-[#0F172A]">
                      {isTr ? "Maç Öncesi & Draft Etkisi Formülü" : "Pre-Game & Draft Impact Formula"}
                    </div>
                    <div className="text-[11px] text-[#64748B] tabular-nums">
                      {ourTeam.team_name} ({ourWinPct.toFixed(1)}%) vs {oppTeam.team_name} (
                      {oppWinPct.toFixed(1)}%) · P(A)+P(B)=100%
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={isTr ? "Kapat" : "Close"}
                    onClick={() => {
                      setWinPopoverPinned(false);
                      setWinPopoverOpen(false);
                    }}
                    className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] p-2.5 space-y-1.5 text-[11.5px] tabular-nums">
                  <div className="flex items-center justify-between font-bold text-[#0F172A]">
                    <span>
                      {isTr ? "1. Maç Öncesi Taban (Elo + Taraf + Sıra)" : "1. Pre-Game Baseline (Elo + Side + Order)"}
                    </span>
                    <span className="font-mono text-[#0F172A]">
                      {(draftEdge.pregameBaseProb * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#475569]">
                    <span>
                      {isTr ? "Takım Elo Farkı" : "Team Elo Gap"} ({draftEdge.pregameBreakdown.ourElo} vs{" "}
                      {draftEdge.pregameBreakdown.oppElo})
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        draftEdge.pregameBreakdown.eloDeltaPct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      {fmtSignedPp(draftEdge.pregameBreakdown.eloDeltaPct)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#475569]">
                    <span>
                      {isTr ? "Harita Tarafı" : "Map Side"} (
                      {ourMapSide === "blue" ? (isTr ? "Mavi" : "Blue") : isTr ? "Kırmızı" : "Red"})
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        draftEdge.pregameBreakdown.sideDeltaPct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      {fmtSignedPp(draftEdge.pregameBreakdown.sideDeltaPct)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#475569]">
                    <span>
                      {isTr ? "Seçim Sırası" : "Selection Order"} (
                      {ourIsFirstPick ? (isTr ? "1. Seçim" : "1st Pick") : isTr ? "2. Seçim" : "2nd Pick"}
                      {Math.abs(draftEdge.pregameBreakdown.orderDeltaPct) >= 0.05 &&
                      draftEdge.pregameBreakdown.fpDecayApplied
                        ? " · G3–5 0.65×"
                        : Math.abs(draftEdge.pregameBreakdown.orderDeltaPct) < 0.05
                          ? isTr
                            ? " · 2026 nötr"
                            : " · 2026 neutral"
                          : ""}
                      )
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        draftEdge.pregameBreakdown.orderDeltaPct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      {fmtSignedPp(draftEdge.pregameBreakdown.orderDeltaPct)}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] p-2.5 space-y-1.5 text-[11.5px] tabular-nums">
                  <div className="flex items-center justify-between font-bold text-[#0F172A]">
                    <span>{isTr ? "2. Canlı Draft Etkisi (Seçimler)" : "2. Live Draft Impact (Picks Only)"}</span>
                    <span
                      className={`font-mono font-bold ${
                        draftEdge.netDraftEdgePct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      {fmtSignedPp(draftEdge.netDraftEdgePct)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#475569]">
                    <span>{t(locale, "factor_comfort")}</span>
                    <span className="font-mono">{fmtSignedPp(draftEdge.factorsPct.comfortForm)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[#475569]">
                    <span>{t(locale, "factor_gd14")}</span>
                    <span className="font-mono">{fmtSignedPp(draftEdge.factorsPct.laneGd14)}</span>
                  </div>
                  {Math.abs(draftEdge.factorsPct.structuralGuard) >= 0.05 && (
                    <div className="flex items-center justify-between border-t border-[#E2E5EC] pt-1.5 font-medium">
                      <span className="text-[#B91C1C]">{t(locale, "factor_structural_guard")}</span>
                      <span
                        className={`font-mono font-semibold ${
                          draftEdge.factorsPct.structuralGuard > 0 ? "text-[#059669]" : "text-[#DC2626]"
                        }`}
                      >
                        {fmtSignedPp(draftEdge.factorsPct.structuralGuard)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-2 text-[11px] leading-relaxed text-[#1E3A8A]">
                  {isTr ? (
                    <>
                      <strong>Dürüstlük Notu:</strong> Kazanma olasılığı modeli Elo+Taraf tabanını çok az geçer
                      (LogLoss <span className="font-mono">0.6491</span> vs <span className="font-mono">0.6516</span>).
                      Bu yüzden vitrinde karar aracı değil, arka plan bağlamı olarak tutulur.
                    </>
                  ) : (
                    <>
                      <strong>Honest Model Note:</strong> Win probability beats the decoupled Elo+Side baseline only marginally
                      (LogLoss <span className="font-mono">0.6491</span> vs <span className="font-mono">0.6516</span>),
                      so we surface it as context rather than a headline call.
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="relative" ref={replayMenuRef}>
            <button
              type="button"
              onClick={() => setReplayMenuOpen((v) => !v)}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-[#F8F9FB] border border-[#E2E5EC] px-2.5 py-1 text-[11.5px] font-semibold text-[#0F172A] hover:bg-[#EEF0F4] hover:border-[#CBD5E1] cursor-pointer"
            >
              <Film className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>{isTr ? "Pro Tekrar" : "Replays"}</span>
              <ChevronDown className="h-3 w-3 text-[#64748B]" />
            </button>

            {replayMenuOpen && (
              <div className="popover-enter origin-top-right absolute right-0 top-full z-50 mt-2 w-[300px] rounded-xl border border-[#CBD5E1] bg-white p-2.5 shadow-[0_20px_50px_-14px_rgba(14,16,20,0.28)] space-y-2">
                <div className="px-1.5 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  {isTr ? "Resmi 2026 Bo5 Serisi Yükle" : "Load Official 2026 Bo5 Series"}
                </div>
                {showcaseSeries.map((sr) => (
                  <div key={sr.series_id} className="rounded-lg bg-[#F8F9FB] border border-[#E2E5EC] px-2.5 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="font-bold text-[#0F172A] truncate">{sr.score_summary}</span>
                      <span className="font-mono text-[10px] text-[#64748B]">v{sr.patch}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {sr.games.map((gm, gIdx) => (
                        <button
                          key={gm.game_number}
                          type="button"
                          onClick={() => {
                            onLoadShowcaseGame(sr, gIdx);
                            setReplayMenuOpen(false);
                          }}
                          className="tactical-btn rounded-md bg-white border border-[#CBD5E1] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#0F172A] hover:bg-[#0E1014] hover:text-white hover:border-[#0E1014] cursor-pointer"
                        >
                          G{gm.game_number}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Utility Controls + Opponent Team */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              const nextAi = !autoOpponent;
              onToggleAutoOpponent?.(nextAi);
              toast.success(
                nextAi
                  ? isTr
                    ? `Canlı AI Rakip aktif: ${oppTeam.team_name}`
                    : `Live AI Opponent active for ${oppTeam.team_name}`
                  : isTr
                    ? "AI Rakip duraklatıldı"
                    : "AI Opponent paused",
                { id: "draft-ai-toggle", duration: 1800 }
              );
            }}
            disabled={activeReplayActive}
            className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              autoOpponent && !activeReplayActive
                ? "border-[#059669] bg-[#ECFDF5] text-[#047857]"
                : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            <span>{isTr ? "AI Rakip" : "AI Opponent"}</span>
          </button>

          {onToggleScenarioBar && (
            <button
              type="button"
              onClick={onToggleScenarioBar}
              aria-expanded={scenarioBarOpen}
              title={
                isTr
                  ? "Taktik Odak & AI Senaryo Ayarları"
                  : "Tactical Draft Focus & AI Opponent Sparring Scenario"
              }
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                scenarioBarOpen || activeScenarioCount > 0
                  ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309]"
                  : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
              }`}
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>{isTr ? "Odak / Senaryo" : "Focus / Scenario"}</span>
              {activeScenarioCount > 0 && (
                <span className="font-mono text-[10px] font-bold">{activeScenarioCount}</span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleNotesPanel}
            aria-label={isTr ? "Koç Notları" : "Coach Prep Notes"}
            title={isTr ? "Koç Notları" : "Coach Prep Notes"}
            className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              notesPanelOpen || relevantNotesCount > 0
                ? "border-[#D97706]/50 bg-[#FFFBEB] text-[#B45309]"
                : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
            }`}
          >
            <StickyNote className="h-3.5 w-3.5" />
            {relevantNotesCount > 0 && (
              <span className="font-mono text-[10px] font-bold">{relevantNotesCount}</span>
            )}
          </button>

          {onToggleScrimPanel && (
            <button
              type="button"
              onClick={onToggleScrimPanel}
              aria-label={t(locale, "scrim_intel_badge")}
              title={t(locale, "scrim_add_btn")}
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                scrimPanelOpen || scrimIntelCount > 0
                  ? "border-[#7C3AED]/50 bg-[#F5F3FF] text-[#6D28D9]"
                  : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
              }`}
            >
              <Radar className="h-3.5 w-3.5" />
              {scrimIntelCount > 0 && (
                <span className="font-mono text-[10px] font-bold">{scrimIntelCount}</span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onSwapTeams}
            aria-label={t(locale, "swap_teams")}
            title={t(locale, "swap_teams")}
            className="tactical-btn rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-1.5 text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleTimer}
            aria-label={isTr ? "30sn Draft Sayacı" : "30s Shot Clock"}
            title="30s Shot Clock"
            className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[11px] cursor-pointer ${
              timerOn && secondsLeft === 0
                ? "border-[#DC2626] bg-[#FEF2F2] text-[#DC2626] font-bold"
                : timerOn
                  ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] font-bold"
                  : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:text-[#0F172A]"
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            {timerOn ? `${secondsLeft}s` : "30s"}
          </button>

          {selectedSlotChamp && (
            <button
              type="button"
              onClick={onClearSelectedSlot}
              className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[11px] font-semibold text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer"
            >
              <Eraser className="h-3 w-3" />
              {selectedSlotChamp}
            </button>
          )}

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label={`${t(locale, "undo_btn")} (Ctrl+Z)`}
            title={`${t(locale, "undo_btn")} (Ctrl+Z)`}
            className="tactical-btn rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-1.5 text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>

          {onRedo && (
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              aria-label={`${t(locale, "redo_btn")} (Ctrl+Y)`}
              title={`${t(locale, "redo_btn")} (Ctrl+Y)`}
              className="tactical-btn rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-1.5 text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onResetGame}
            aria-label={t(locale, "reset_game_btn")}
            title={t(locale, "reset_game_btn")}
            className="tactical-btn rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-1.5 text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleBranchDrawer}
            aria-expanded={branchDrawerOpen}
            title={t(locale, "branches_title")}
            className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
              branchDrawerOpen || savedBranchCount > 0
                ? "border-[#1D4ED8]/50 bg-[#EFF6FF] text-[#1D4ED8]"
                : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>{t(locale, "branches_btn")}</span>
            {savedBranchCount > 0 && (
              <span className="font-mono text-[10px] font-bold tabular-nums">
                {savedBranchCount}/3
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenTeamPicker?.("opp")}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] px-2.5 py-1 hover:bg-[#EEF0F4] hover:border-[#CBD5E1] cursor-pointer"
          >
            <span className="font-broadcast text-[17px] sm:text-[18px] font-extrabold uppercase tracking-tight text-[#0F172A] leading-none">
              {oppTeam.team_name}
            </span>
            <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
          </button>
        </div>
      </div>

      {/* Row 2: TWO PRIMARY DECISION-FIRST SIGNALS (Enemy Next Move + Fearless Pressure) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 border-t border-[#EEF0F4] pt-2.5">
        {/* Signal 1: Enemy Next Move */}
        <div
          data-tour="draft-opp-next"
          className="lg:col-span-6 flex flex-col justify-between gap-1.5 rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] px-3 py-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0F172A]">
              <Sparkles className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>{t(locale, "draft_enemy_next_title")}</span>
              {oppNextSlot && (
                <span className="rounded bg-white border border-[#E2E5EC] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8]">
                  {oppTeam.team_name} · {oppNextSlot.label}
                </span>
              )}
            </div>
            <span className="text-[10.5px] text-[#059669] font-semibold">
              {t(locale, "draft_enemy_next_proof_note")}
            </span>
          </div>

          {oppNextMoves.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {oppNextMoves.slice(0, 3).map((rec, idx) => (
                <div
                  key={rec.champion}
                  title={
                    rec.scrimAlert
                      ? `${t(locale, "scrim_intel_badge")}: ${rec.scrimAlert.playerName} (${roleLabel(rec.scrimAlert.role, locale)})`
                      : undefined
                  }
                  className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] bg-white ${
                    rec.scrimAlert ? "border-[#7C3AED]/45 bg-[#F5F3FF]" : "border-[#E2E5EC]"
                  }`}
                >
                  <span className="font-mono text-[10px] font-semibold text-[#64748B]">#{idx + 1}</span>
                  <ChampAvatar
                    name={rec.champion}
                    ddKey={model.champions[rec.champion]?.dd_key}
                    size="xs"
                    banned={oppNextSlot?.type === "ban"}
                    className="!w-5 !h-5"
                  />
                  <span className="font-bold text-[#0F172A]">{rec.champion}</span>
                  {rec.scrimAlert ? (
                    <span className="rounded bg-[#7C3AED] px-1 py-0.2 font-mono text-[9.5px] font-bold text-white">
                      SCRIM
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] font-bold text-[#1D4ED8] tabular-nums">
                      {Math.round(rec.probability * 100)}%
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11.5px] text-[#64748B]">
              {isTr ? "Draft tamamlandı — sıradaki rakip hamlesi yok." : "Draft complete — no remaining opponent turns."}
            </div>
          )}
        </div>

        {/* Signal 2: Live Fearless Pressure */}
        <div className="lg:col-span-6 flex flex-col justify-between gap-1.5 rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0F172A]">
              <Flame className="h-3.5 w-3.5 text-[#D97706]" />
              <Term id="fearless" locale={locale}>
                <span>{t(locale, "draft_fearless_pressure_title")}</span>
              </Term>
            </div>
            <span className="text-[10.5px] text-[#64748B] font-medium">
              {isTr ? "Kalan 3+ maç konfor havuzu (Biz / Rakip)" : "Remaining 3+g comfort picks (Us / Opp)"}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5 tabular-nums">
            {ourPressure.map((ours, idx) => {
              const opps = oppPressure[idx];
              const oppTight = opps.status === "critical";
              const ourTight = ours.status === "critical";
              return (
                <div
                  key={ours.role}
                  title={`${roleLabel(ours.role, locale)} — ${ours.playerName}: ${ours.remainingComfort}/${ours.totalComfort} · ${opps.playerName}: ${opps.remainingComfort}/${opps.totalComfort}`}
                  className={`rounded-lg border px-2 py-1 text-center ${
                    oppTight
                      ? "border-[#A7F3D0] bg-[#ECFDF5]"
                      : ourTight
                        ? "border-[#FECACA] bg-[#FEF2F2]"
                        : "border-[#E2E5EC] bg-white"
                  }`}
                >
                  <div className="text-[9.5px] font-bold uppercase text-[#64748B]">
                    {roleLabel(ours.role, locale)}
                  </div>
                  <div className="font-mono text-[12px] font-extrabold leading-tight">
                    <span
                      className={
                        ourTight
                          ? "text-[#DC2626]"
                          : ours.status === "tight"
                            ? "text-[#B45309]"
                            : "text-[#1D4ED8]"
                      }
                    >
                      {ours.remainingComfort}
                    </span>
                    <span className="text-[#CBD5E1] mx-0.5">/</span>
                    <span
                      className={
                        oppTight
                          ? "text-[#059669]"
                          : opps.status === "tight"
                            ? "text-[#B45309]"
                            : "text-[#DC2626]"
                      }
                    >
                      {opps.remainingComfort}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});
