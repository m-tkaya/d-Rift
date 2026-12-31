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
  Focus,
  GitBranch,
  Info,
  Pause,
  Play,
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
import { getTeamTag, TeamCrest } from "../TacticalPrimitives";
import { SignedPp, Term } from "../Term";
import type { LiveRolePressure } from "@/lib/brief-engine";
import type { DraftEdgeBreakdown } from "@/lib/draft-engine";
import { resolveMatchupEra } from "@/lib/draft-engine";
import type { ScrimAwareSuggestion, TurnCalibrationReceipt } from "@/lib/pro-coach";
import { possessive, roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  FearlessBurnRecord,
  Locale,
  MapSide,
  ShowcaseSeries,
  TeamDossier,
} from "@/lib/types";

interface ScoreboardProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourMapSide: MapSide;
  setOurMapSide: (side: MapSide) => void;
  ourIsFirstPick: boolean;
  setOurIsFirstPick: (fp: boolean) => void;
  gameNumber: number;
  seriesFormat?: "bo1" | "bo3" | "bo5";
  onChangeSeriesFormat?: (fmt: "bo1" | "bo3" | "bo5") => void;
  seriesScore?: { our: number; opp: number };
  filledCount: number;
  burnedFearless?: FearlessBurnRecord[];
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
  clockResetKey: string;
  clockResetNonce: number;
  isDraftComplete: boolean;
  selectedSlotChamp: string | null;
  onClearSelectedSlot: () => void;
  canUndo?: boolean;
  onUndo: () => void;
  canRedo?: boolean;
  onRedo?: () => void;
  onResetGame: () => void;
  onResetSeries?: () => void;
  onTryGame3Fearless?: () => void;
  savedBranchCount: number;
  branchDrawerOpen: boolean;
  onToggleBranchDrawer: () => void;
  top5Pct?: string;
  oppNextCalibration?: TurnCalibrationReceipt | null;
  winLogLoss?: string;
  eloSideLogLoss?: string;
  model: DraftModelBundle;
  locale: Locale;
}

function DraftShotClock({
  resetKey,
  resetNonce,
  isDraftComplete,
}: {
  resetKey: string;
  resetNonce: number;
  isDraftComplete: boolean;
}) {
  const [timerOn, setTimerOn] = useState(false);
  const [clockDuration, setClockDuration] = useState<30 | 60>(30);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const durationRef = useRef<30 | 60>(30);
  durationRef.current = clockDuration;

  useEffect(() => {
    setSecondsLeft(durationRef.current);
  }, [resetKey]);

  useEffect(() => {
    if (resetNonce === 0) return;
    setTimerOn(false);
    setSecondsLeft(durationRef.current);
  }, [resetNonce]);

  useEffect(() => {
    if (!timerOn || isDraftComplete) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerOn, isDraftComplete]);

  useEffect(() => {
    if (timerOn && secondsLeft <= 0) {
      setTimerOn(false);
    }
  }, [timerOn, secondsLeft]);

  const handleToggleTimer = () => {
    if (secondsLeft <= 0) {
      setSecondsLeft(clockDuration);
      setTimerOn(true);
      toast.info(`${clockDuration}s ${clockDuration === 30 ? "stage" : "scrim"} shot clock restarted`, {
        id: "draft-clock",
        duration: 1400,
      });
      return;
    }
    const next = !timerOn;
    setTimerOn(next);
    toast.info(
      next
        ? `${clockDuration}s ${clockDuration === 30 ? "stage" : "scrim"} shot clock running`
        : "Shot clock paused (time preserved)",
      { id: "draft-clock", duration: 1400 }
    );
  };

  const handleResetTimer = () => {
    setSecondsLeft(clockDuration);
    toast.info(`Shot clock reset to ${clockDuration}s`, {
      id: "draft-clock",
      duration: 1300,
    });
  };

  const handleToggleDuration = () => {
    const next: 30 | 60 = clockDuration === 30 ? 60 : 30;
    setClockDuration(next);
    setSecondsLeft(next);
    toast.info(
      next === 30 ? "Shot clock: 30s Stage mode" : "Shot clock: 60s Scrim mode",
      { id: "draft-clock", duration: 1500 }
    );
  };

  return (
    <div
      role="group"
      aria-label="Pauseable Stage Shot Clock"
      className="inline-flex items-center rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-0.5 gap-0.5"
    >
      <button
        type="button"
        onClick={handleToggleTimer}
        aria-label={
          secondsLeft === 0
            ? "Shot clock time up — click to restart"
            : timerOn
              ? `Pause shot clock (${secondsLeft}s remaining)`
              : secondsLeft < clockDuration
                ? `Resume shot clock (${secondsLeft}s remaining)`
                : `Start ${clockDuration}s shot clock`
        }
        title={
          secondsLeft === 0
            ? "Time up — click to restart shot clock"
            : timerOn
              ? `Pause shot clock (preserves ${secondsLeft}s)`
              : secondsLeft < clockDuration
                ? `Resume shot clock from ${secondsLeft}s`
                : `Start ${clockDuration}s ${clockDuration === 30 ? "Stage" : "Scrim"} shot clock`
        }
        className={`tactical-btn inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums cursor-pointer ${
          secondsLeft === 0
            ? "border-[#DC2626] bg-[#DC2626] text-white font-bold"
            : timerOn && secondsLeft <= 5
              ? "border-[#DC2626] bg-[#FEF2F2] text-[#DC2626] font-bold animate-pulse"
              : timerOn && secondsLeft <= 10
                ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309] font-bold"
                : timerOn
                  ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] font-bold"
                  : secondsLeft < clockDuration
                    ? "border-[#D97706]/50 bg-[#FFFBEB] text-[#92400E] font-bold"
                    : "border-transparent bg-transparent text-[#475569] hover:text-[#0F172A]"
        }`}
      >
        {secondsLeft === 0 ? (
          <>
            <Clock className="h-3 w-3 shrink-0" />
            <span>TIME UP</span>
          </>
        ) : timerOn ? (
          <>
            <Pause className="h-3 w-3 shrink-0" />
            <span>{secondsLeft}s</span>
          </>
        ) : (
          <>
            <Play className="h-3 w-3 shrink-0" />
            <span>{secondsLeft}s</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={handleResetTimer}
        disabled={secondsLeft === clockDuration && !timerOn}
        aria-label={`Reset shot clock to ${clockDuration}s`}
        title={`Reset shot clock to ${clockDuration}s`}
        className="tactical-btn inline-flex items-center justify-center rounded-md p-1.5 sm:p-1 text-[#64748B] hover:bg-white hover:text-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
      >
        <RotateCcw className="h-3 w-3" />
      </button>

      <button
        type="button"
        onClick={handleToggleDuration}
        aria-label={`Shot clock mode: ${clockDuration === 30 ? "30s Stage" : "60s Scrim"} — click to toggle`}
        title="Switch between 30s Stage and 60s Scrim shot clock"
        className={`tactical-btn rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-tight cursor-pointer ${
          clockDuration === 60
            ? "bg-[#0E1014] text-white"
            : "bg-white border border-[#E2E5EC] text-[#475569] hover:text-[#0F172A]"
        }`}
      >
        {clockDuration === 30 ? "30s Stage" : "60s Scrim"}
      </button>
    </div>
  );
}

export const Scoreboard = memo(function Scoreboard({
  ourTeam,
  oppTeam,
  ourMapSide,
  setOurMapSide,
  ourIsFirstPick,
  setOurIsFirstPick,
  gameNumber,
  seriesFormat = "bo5",
  onChangeSeriesFormat,
  seriesScore = { our: 0, opp: 0 },
  filledCount,
  burnedFearless = [],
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
  clockResetKey,
  clockResetNonce,
  isDraftComplete,
  selectedSlotChamp,
  onClearSelectedSlot,
  canUndo = filledCount > 0,
  onUndo,
  canRedo = false,
  onRedo,
  onResetGame,
  onResetSeries,
  onTryGame3Fearless,
  savedBranchCount,
  branchDrawerOpen,
  onToggleBranchDrawer,
  top5Pct = "57.92",
  oppNextCalibration,
  winLogLoss = "0.6382",
  eloSideLogLoss = "0.6516",
  model,
  locale,
}: ScoreboardProps) {
  const [replayMenuOpen, setReplayMenuOpen] = useState(false);
  const [fearlessPopoverOpen, setFearlessPopoverOpen] = useState(false);
  const [winPopoverOpen, setWinPopoverOpen] = useState(false);
  const [winPopoverPinned, setWinPopoverPinned] = useState(false);
  const [stageFocus, setStageFocus] = useState(false);
  const replayMenuRef = useRef<HTMLDivElement>(null);
  const fearlessPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (replayMenuRef.current && !replayMenuRef.current.contains(e.target as Node)) {
        setReplayMenuOpen(false);
      }
      if (fearlessPopoverRef.current && !fearlessPopoverRef.current.contains(e.target as Node)) {
        setFearlessPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    if (scenarioBarOpen || notesPanelOpen || scrimPanelOpen || branchDrawerOpen) {
      setWinPopoverPinned(false);
      setWinPopoverOpen(false);
    }
  }, [scenarioBarOpen, notesPanelOpen, scrimPanelOpen, branchDrawerOpen]);

  useEffect(() => {
    if (!winPopoverOpen && !fearlessPopoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWinPopoverPinned(false);
        setWinPopoverOpen(false);
        setFearlessPopoverOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [winPopoverOpen, fearlessPopoverOpen]);

  const ourWinPct = Number((draftEdge.projectedProb * 100).toFixed(1));
  const oppWinPct = Number((100 - ourWinPct).toFixed(1));
  const pregameOurPct = Number((draftEdge.pregameBaseProb * 100).toFixed(1));
  const pregameOppPct = Number((100 - pregameOurPct).toFixed(1));
  const is2026Era = resolveMatchupEra(ourTeam, oppTeam).hasFirstSelection2026;

  return (
    <div className="relative bento-card rounded-2xl px-3 sm:px-3.5 py-2 space-y-1.5">
      {/* Row 1: Teams + Side/Order + Pre-Game Estimate + Utility Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left Team Cluster */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => onOpenTeamPicker?.("our")}
            title={ourTeam.team_name}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] px-2 2xl:px-2.5 py-1 hover:bg-[#EEF0F4] hover:border-[#CBD5E1] cursor-pointer"
          >
            <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
            <span className="font-broadcast text-[15px] 2xl:text-[17.5px] font-extrabold uppercase tracking-tight text-[#0F172A] leading-none max-w-[180px] xl:max-w-[210px] 2xl:max-w-none truncate">
              {ourTeam.team_name}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
          </button>

          <div className="inline-flex items-center gap-1 rounded-lg bg-[#EEF0F4] p-0.5 border border-[#E2E5EC]">
            <button
              type="button"
              title={
                is2026Era
                  ? "Toggle Blue / Red map side (2026 First Selection decouples Side from Pick Order)"
                  : "2025 Era Ruleset: Blue Side always receives 1st Pick (toggling switches Side + Pick Order together)"
              }
              onClick={() => {
                const nextSide = ourMapSide === "blue" ? "red" : "blue";
                setOurMapSide(nextSide);
                if (!is2026Era) {
                  const coupledFp = nextSide === "blue";
                  setOurIsFirstPick(coupledFp);
                  toast.info(
                    `${ourTeam.team_name}: ${nextSide === "blue" ? "Blue Side · 1st Pick (FP)" : "Red Side · 2nd Pick (SP)"} (2025 Era)`,
                    { id: "draft-side-order", duration: 1600 }
                  );
                  return;
                }
                toast.info(
                  `${ourTeam.team_name}: ${nextSide === "blue" ? "Blue Side" : "Red Side"} · ${ourIsFirstPick ? "1st Pick" : "2nd Pick"}`,
                  { id: "draft-side-order", duration: 1600 }
                );
              }}
              className={`tactical-btn min-h-[34px] sm:min-h-0 rounded-md px-2.5 sm:px-2 py-1 sm:py-0.5 text-[11px] font-bold cursor-pointer ${
                ourMapSide === "blue"
                  ? "bg-[#1D4ED8] text-white"
                  : "bg-[#DC2626] text-white"
              }`}
            >
              {ourMapSide === "blue" ? "Blue" : "Red"}
            </button>
            <button
              type="button"
              aria-label={ourIsFirstPick ? "1st Pick (FP)" : "2nd Pick (SP)"}
              title={
                is2026Era
                  ? "Toggle 1st Pick (FP) / 2nd Pick (SP) independently from Blue/Red map side"
                  : "2025 Era Ruleset: 1st Pick is locked to Blue Side (toggling switches Pick Order + Side together)"
              }
              onClick={() => {
                const nextFp = !ourIsFirstPick;
                setOurIsFirstPick(nextFp);
                if (!is2026Era) {
                  const coupledSide = nextFp ? "blue" : "red";
                  setOurMapSide(coupledSide);
                  toast.info(
                    `${ourTeam.team_name}: ${coupledSide === "blue" ? "Blue Side · 1st Pick (FP)" : "Red Side · 2nd Pick (SP)"} (2025 Era)`,
                    { id: "draft-side-order", duration: 1600 }
                  );
                  return;
                }
                toast.info(
                  `${ourTeam.team_name}: ${ourMapSide === "blue" ? "Blue Side" : "Red Side"} · ${nextFp ? "1st Pick (FP)" : "2nd Pick (SP)"}`,
                  { id: "draft-side-order", duration: 1600 }
                );
              }}
              className={`tactical-btn min-h-[34px] sm:min-h-0 rounded-md px-2.5 sm:px-2 py-1 sm:py-0.5 text-[10.5px] font-bold cursor-pointer ${
                ourIsFirstPick ? "bg-[#0E1014] text-white" : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              {ourIsFirstPick ? (
                <>
                  1st Pick<span className="hidden 2xl:inline"> (FP)</span>
                </>
              ) : (
                <>
                  2nd Pick<span className="hidden 2xl:inline"> (SP)</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Center: Series Format (Bo3/Bo5) + Live Score + Game Progress + Live Win Projection */}
        <div className="flex flex-wrap items-center gap-1.5">
          {onChangeSeriesFormat && (
            <div
              role="group"
              aria-label="Live series format"
              data-testid="live-series-format-toggle"
              className="inline-flex items-center rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-0.5 font-mono text-[10px] font-bold"
            >
              {(["bo1", "bo3", "bo5"] as const).map((fmt) => {
                const active = seriesFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeSeriesFormat(fmt)}
                    className={`tactical-btn rounded-md px-1.5 py-0.5 uppercase cursor-pointer ${
                      active
                        ? "bg-[#0B0F17] text-white"
                        : "text-[#64748B] hover:text-[#0B0F17]"
                    }`}
                  >
                    {fmt === "bo1" ? "Bo1" : fmt === "bo3" ? "Bo3" : "Bo5"}
                  </button>
                );
              })}
            </div>
          )}

          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold tabular-nums ${
              isDraftComplete
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                : "border-[#CBD5E1] bg-[#F1F5F9] text-[#0F172A]"
            }`}
          >
            {isDraftComplete && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" aria-hidden="true" />
            )}
            <span>
              Game {gameNumber} · {filledCount}/20
            </span>
            {(seriesScore.our > 0 || seriesScore.opp > 0) && (
              <span
                data-testid="live-series-score"
                title={`${seriesFormat.toUpperCase()} series score: ${ourTeam.team_name} ${seriesScore.our} – ${seriesScore.opp} ${oppTeam.team_name}`}
                className="rounded bg-[#0E1014]/10 px-1.5 py-px text-[10px] font-extrabold"
              >
                {seriesScore.our}–{seriesScore.opp}
              </span>
            )}
          </span>

          {/* Above-the-fold Hard Fearless Vault Pill (or crisp Bo1 Single-Game badge) */}
          {seriesFormat === "bo1" ? (
            <span
              data-testid="scoreboard-bo1-badge"
              title="Best-of-1 Single Game: no Fearless carryover between games."
              className="inline-flex items-center gap-1 rounded-lg border border-[#E4E7EC] bg-[#F3F5F8] px-2 py-1 font-mono text-[10.5px] font-bold text-[#344054] tabular-nums"
            >
              Bo1 · Single Game
            </span>
          ) : (
          <div className="relative" ref={fearlessPopoverRef}>
            <button
              type="button"
              data-testid="scoreboard-fearless-pill"
              onClick={() => setFearlessPopoverOpen((o) => !o)}
              aria-expanded={fearlessPopoverOpen}
              title="Hard Fearless rules: prior games' picked champions are locked for both teams; bans reset each game."
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10.5px] font-bold cursor-pointer tabular-nums ${
                burnedFearless.length > 0
                  ? "border-amber-400/70 bg-amber-50 text-amber-800 hover:bg-amber-100"
                  : "border-[#E4E7EC] bg-[#F3F5F8] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0B0F17]"
              }`}
            >
              <Flame
                className={`h-3 w-3 shrink-0 ${
                  burnedFearless.length > 0 ? "text-amber-600" : "text-[#64748B]"
                }`}
              />
              <span>
                <span className="hidden 2xl:inline">Hard </span>Fearless · {burnedFearless.length} burned
              </span>
            </button>

            {fearlessPopoverOpen && (
              <div className="absolute left-1/2 -translate-x-1/2 top-full z-40 mt-1.5 w-[310px] sm:w-[340px] rounded-2xl border border-[#CBD5E1] bg-white p-3.5 shadow-2xl space-y-2.5 text-left">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Flame className="h-3.5 w-3.5 text-amber-600" />
                    <span className="text-[12px] font-bold text-[#0F172A]">
                      Hard Fearless Vault ({burnedFearless.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFearlessPopoverOpen(false)}
                    aria-label="Close Hard Fearless popover"
                    className="rounded p-0.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-[11px] leading-snug text-[#475569]">
                  Every champion picked in prior games is permanently locked for both teams; bans reset each game.
                </p>

                {burnedFearless.length > 0 ? (
                  <div className="max-h-[240px] overflow-y-auto space-y-2.5 pr-0.5">
                    {Array.from(new Set(burnedFearless.map((b) => b.gameNumber)))
                      .sort((a, b) => a - b)
                      .map((gn) => {
                        const items = burnedFearless.filter((b) => b.gameNumber === gn);
                        const ourItems = items.filter((b) => b.teamId === ourTeam.team_id);
                        const oppItems = items.filter((b) => b.teamId === oppTeam.team_id);
                        const otherItems = items.filter(
                          (b) => b.teamId !== ourTeam.team_id && b.teamId !== oppTeam.team_id
                        );
                        const hasTeamSplit = ourItems.length > 0 || oppItems.length > 0;
                        const renderChip = (item: FearlessBurnRecord) => (
                          <span
                            key={`fv-${gn}-${item.champion}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2E5EC] bg-[#F8F9FB] px-1.5 py-0.5 text-[10.5px] font-medium text-[#334155]"
                          >
                            <ChampAvatar
                              name={item.champion}
                              ddKey={model.champions[item.champion]?.dd_key}
                              size="xs"
                              className="!h-3.5 !w-3.5 opacity-80"
                            />
                            <span>{item.champion}</span>
                            {item.role && (
                              <span className="font-mono text-[8.5px] uppercase text-[#64748B]">
                                {roleLabel(item.role, locale)}
                              </span>
                            )}
                          </span>
                        );
                        return (
                          <div key={`fv-g-${gn}`} className="space-y-1.5">
                            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-amber-700">
                              Game {gn} Locks ({items.length} · Both Teams Locked)
                            </div>
                            {hasTeamSplit ? (
                              <div className="space-y-1">
                                {ourItems.length > 0 && (
                                  <div className="space-y-0.5">
                                    <div className="font-mono text-[9px] font-bold uppercase text-[#1D4ED8]">
                                      {ourTeam.team_name} ({ourItems.length})
                                    </div>
                                    <div className="flex flex-wrap gap-1">{ourItems.map(renderChip)}</div>
                                  </div>
                                )}
                                {oppItems.length > 0 && (
                                  <div className="space-y-0.5">
                                    <div className="font-mono text-[9px] font-bold uppercase text-[#DC2626]">
                                      {oppTeam.team_name} ({oppItems.length})
                                    </div>
                                    <div className="flex flex-wrap gap-1">{oppItems.map(renderChip)}</div>
                                  </div>
                                )}
                                {otherItems.length > 0 && (
                                  <div className="flex flex-wrap gap-1">{otherItems.map(renderChip)}</div>
                                )}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1">{items.map(renderChip)}</div>
                            )}
                          </div>
                        );
                      })}
                    {onResetSeries && (
                      <div className="pt-2 border-t border-[#E2E5EC]">
                        <button
                          type="button"
                          onClick={() => {
                            onResetSeries();
                            setFearlessPopoverOpen(false);
                          }}
                          className="tactical-btn w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Reset Series → Game 1 (Clear Vault)</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  (() => {
                    const quickJumps: Array<{ series: ShowcaseSeries; gameIdx: number; label: string; burned: number }> = [];
                    for (const s of showcaseSeries) {
                      if (s.games.length >= 3 && quickJumps.length < 2) {
                        const gIdx = s.games.length >= 4 && quickJumps.length === 1 ? 3 : 2;
                        quickJumps.push({
                          series: s,
                          gameIdx: gIdx,
                          label: `${s.team1_name} vs ${s.team2_name} · Game ${gIdx + 1}`,
                          burned: gIdx * 10,
                        });
                      }
                    }
                    return (
                      <div className="space-y-1.5 border-t border-[#E2E5EC] pt-2">
                        <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                          Jump Into Deep Hard Fearless (Real 2026 Pro Bo5)
                        </div>
                        {quickJumps.map((qj) => (
                          <button
                            key={`${qj.series.series_id}-g${qj.gameIdx}`}
                            type="button"
                            onClick={() => {
                              onLoadShowcaseGame(qj.series, qj.gameIdx);
                              setFearlessPopoverOpen(false);
                            }}
                            className="tactical-btn w-full flex items-center justify-between gap-2 rounded-lg border border-amber-300/70 bg-amber-50/70 px-2.5 py-1.5 text-left text-[11px] font-semibold text-[#0F172A] hover:bg-amber-100 cursor-pointer"
                          >
                            <span className="truncate">{qj.label}</span>
                            <span className="shrink-0 font-mono text-[10px] text-amber-800">
                              {qj.burned} burned →
                            </span>
                          </button>
                        ))}
                      </div>
                    );
                  })()
                )}
              </div>
            )}
          </div>
          )}

          <div
            className="relative"
            onMouseEnter={() => setWinPopoverOpen(true)}
            onMouseLeave={() => {
              if (!winPopoverPinned) setWinPopoverOpen(false);
            }}
          >
            {(() => {
              const hasLiveDelta = Math.abs(draftEdge.netDraftEdgePct) >= 0.2;
              const hasLockedPicks =
                draftEdge.compDiagnostics.ourProfile.earlyPower > 0 ||
                draftEdge.compDiagnostics.oppProfile.earlyPower > 0;
              const showLiveLabel = hasLiveDelta || hasLockedPicks;
              const shownOur = showLiveLabel ? ourWinPct : pregameOurPct;
              const shownOpp = showLiveLabel ? oppWinPct : pregameOppPct;
              const shownOurInt = Math.round(shownOur);
              const shownOppInt = 100 - shownOurInt;
              const topDriverLabel = (() => {
                if (!hasLiveDelta) return null;
                const drivers: Array<[string, number]> = [
                  ["Comp Guard", Math.abs(draftEdge.factorsPct.structuralGuard)],
                  ["Comfort", Math.abs(draftEdge.factorsPct.comfortForm)],
                  ["Lane", Math.abs(draftEdge.factorsPct.laneGd14)],
                  ["Tempo", Math.abs(draftEdge.factorsPct.compStructure)],
                ];
                drivers.sort((a, b) => b[1] - a[1]);
                return drivers[0] && drivers[0][1] >= 0.15 ? drivers[0][0] : "Draft";
              })();
              return (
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
                  className="tactical-btn relative overflow-hidden inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] px-2 2xl:px-2.5 py-1 text-[11px] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] cursor-pointer tabular-nums"
                >
                  <span className="font-medium text-[#64748B]">
                    {showLiveLabel ? "Live Win%:" : "Pre-game:"}
                  </span>
                  <span className="font-mono font-bold text-[#0F172A]">
                    <span className={ourMapSide === "blue" ? "text-[#1D4ED8]" : "text-[#DC2626]"}>
                      {getTeamTag(ourTeam.team_name)} {shownOurInt}%
                    </span>
                    <span className="mx-1 font-sans text-[10px] font-normal text-[#64748B]">vs</span>
                    <span className={ourMapSide === "blue" ? "text-[#DC2626]" : "text-[#1D4ED8]"}>
                      {getTeamTag(oppTeam.team_name)} {shownOppInt}%
                    </span>
                  </span>
                  {hasLiveDelta && (
                    <span
                      className={`rounded px-1.5 py-px font-mono text-[10px] font-bold ${
                        draftEdge.netDraftEdgePct >= 0
                          ? "bg-[#ECFDF5] text-[#047857]"
                          : "bg-[#FEF2F2] text-[#DC2626]"
                      }`}
                    >
                      {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
                      {draftEdge.netDraftEdgePct.toFixed(1)}%
                      {topDriverLabel && (
                        <span className="hidden 2xl:inline">{` · ${topDriverLabel}`}</span>
                      )}
                    </span>
                  )}
                  <Info className="h-3 w-3 text-[#64748B]" />
                  {hasLiveDelta && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[2px] w-full opacity-75"
                    >
                      <span
                        className="h-full bg-[#38BDF8] transition-all duration-300"
                        style={{ width: `${Math.max(5, Math.min(95, shownOur))}%` }}
                      />
                      <span
                        className="h-full bg-[#FB7185] transition-all duration-300"
                        style={{ width: `${Math.max(5, Math.min(95, shownOpp))}%` }}
                      />
                    </span>
                  )}
                </button>
              );
            })()}

            {winPopoverOpen && (
              <div
                role="dialog"
                aria-label="Win Projection Breakdown"
                className="popover-enter origin-top absolute left-1/2 top-full z-50 mt-2 w-[340px] sm:w-[390px] -translate-x-1/2 rounded-2xl border border-[#CBD5E1] bg-white p-4 shadow-[0_24px_60px_-16px_rgba(14,16,20,0.28)] space-y-3 text-left text-[#0F172A]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display text-[14.5px] font-bold text-[#0F172A]">
                      Pre-Game & Draft Impact Formula
                    </div>
                    <div className="text-[11px] text-[#64748B] tabular-nums">
                      {ourTeam.team_name} ({ourWinPct.toFixed(1)}%) vs {oppTeam.team_name} (
                      {oppWinPct.toFixed(1)}%) · P(A)+P(B)=100%
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close"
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
                  <div className="flex items-center justify-between gap-3 font-bold text-[#0F172A]">
                    <span>1. Pre-Game Baseline (Elo + Side + Order)</span>
                    <span className="shrink-0 font-mono text-[#0F172A]">
                      {(draftEdge.pregameBaseProb * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[#475569]">
                    <span
                      className="min-w-0"
                      title={`Model uses 5-Starter Elo (${draftEdge.pregameBreakdown.ourPlayerElo ?? draftEdge.pregameBreakdown.ourElo} vs ${draftEdge.pregameBreakdown.oppPlayerElo ?? draftEdge.pregameBreakdown.oppElo}) + WHR + SRS; raw Team Elo is ${draftEdge.pregameBreakdown.ourElo} vs ${draftEdge.pregameBreakdown.oppElo}`}
                    >
                      Strength Rating — 5-Starter Elo + WHR + SRS (
                      {draftEdge.pregameBreakdown.ourStrengthRating ?? draftEdge.pregameBreakdown.ourElo} vs{" "}
                      {draftEdge.pregameBreakdown.oppStrengthRating ?? draftEdge.pregameBreakdown.oppElo})
                    </span>
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        draftEdge.pregameBreakdown.eloDeltaPct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      <SignedPp value={draftEdge.pregameBreakdown.eloDeltaPct} />
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[#475569]">
                    <span>Map Side ({ourMapSide === "blue" ? "Blue" : "Red"})</span>
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        draftEdge.pregameBreakdown.sideDeltaPct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      <SignedPp value={draftEdge.pregameBreakdown.sideDeltaPct} />
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[#475569]">
                    <span className="min-w-0">
                      Selection Order (
                      {ourIsFirstPick ? (
                        <Term id="fp" locale={locale}>1st Pick</Term>
                      ) : (
                        <Term id="sp" locale={locale}>2nd Pick</Term>
                      )}
                      {Math.abs(draftEdge.pregameBreakdown.orderDeltaPct) >= 0.05 &&
                      draftEdge.pregameBreakdown.fpDecayApplied
                        ? " · Games 3–5 0.65×"
                        : Math.abs(draftEdge.pregameBreakdown.orderDeltaPct) < 0.05
                          ? " · regularized to 0 in win model"
                          : ""}
                      )
                    </span>
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        draftEdge.pregameBreakdown.orderDeltaPct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      <SignedPp value={draftEdge.pregameBreakdown.orderDeltaPct} />
                    </span>
                  </div>
                  {Math.abs(draftEdge.pregameBreakdown.formDeltaPct ?? 0) >= 0.05 && (
                    <div className="flex items-center justify-between gap-3 text-[#475569]">
                      <span>Recent Form (Last 10 Games)</span>
                      <span
                        className={`shrink-0 font-mono font-semibold ${
                          (draftEdge.pregameBreakdown.formDeltaPct ?? 0) >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                        }`}
                      >
                        <SignedPp value={draftEdge.pregameBreakdown.formDeltaPct ?? 0} />
                      </span>
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] p-2.5 space-y-1.5 text-[11.5px] tabular-nums">
                  <div className="flex items-center justify-between gap-3 font-bold text-[#0F172A]">
                    <span>2. Live Draft Impact (Picks Only)</span>
                    <span
                      className={`shrink-0 font-mono font-bold ${
                        draftEdge.netDraftEdgePct >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                      }`}
                    >
                      <SignedPp value={draftEdge.netDraftEdgePct} />
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[#475569]">
                    <span>{t(locale, "factor_comfort")}</span>
                    <span className="shrink-0 font-mono"><SignedPp value={draftEdge.factorsPct.comfortForm} /></span>
                  </div>
                  {Math.abs(draftEdge.factorsPct.compStructure) >= 0.05 && (
                    <div className="flex items-center justify-between gap-3 text-[#475569]">
                      <span>Comp Tempo Harmony</span>
                      <span className="shrink-0 font-mono"><SignedPp value={draftEdge.factorsPct.compStructure} /></span>
                    </div>
                  )}
                  {Math.abs(draftEdge.factorsPct.laneGd14) >= 0.05 && (
                    <div className="flex items-center justify-between gap-3 text-[#475569]">
                      <span>{t(locale, "factor_gd14")}</span>
                      <span className="shrink-0 font-mono"><SignedPp value={draftEdge.factorsPct.laneGd14} /></span>
                    </div>
                  )}
                  {Math.abs(draftEdge.factorsPct.structuralGuard) >= 0.05 && (
                    <div className="flex items-center justify-between gap-3 border-t border-[#E2E5EC] pt-1.5 font-medium">
                      <span className="text-[#B91C1C]">{t(locale, "factor_structural_guard")}</span>
                      <span
                        className={`shrink-0 font-mono font-semibold ${
                          draftEdge.factorsPct.structuralGuard > 0 ? "text-[#059669]" : "text-[#DC2626]"
                        }`}
                      >
                        <SignedPp value={draftEdge.factorsPct.structuralGuard} />
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 border-t border-[#E2E5EC] pt-1.5 text-[#334155] font-medium">
                    <span>Expected Win% Range (90% CI)</span>
                    <span className="shrink-0 font-mono font-semibold text-[#0F172A]">
                      {(draftEdge.probBand[0] * 100).toFixed(1)}%–
                      {(draftEdge.probBand[1] * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>

                <div className="rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-2 text-[11px] leading-relaxed text-[#1E3A8A] space-y-1">
                  <div>
                    <strong>Coach Note:</strong> Pre-game odds combine active-roster Elo, map side, and 2026 pick order; live draft shifts track comfort, lane gold lead, and structural off-role/comp penalties.
                  </div>
                  <div className="border-t border-[#BFDBFE]/70 pt-1 font-mono text-[10px] text-[#1E40AF]">
                    Verified 2026 holdout: LogLoss {winLogLoss} vs {eloSideLogLoss} baseline · B=24 Block-Bootstrap 90% CI · Proof tab.
                  </div>
                </div>
              </div>
            )}
          </div>

        </div>

        {/* Right Team Cluster (Symmetric Broadcast Header) */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="hidden sm:inline-flex items-center gap-1 rounded-lg bg-[#EEF0F4] p-0.5 border border-[#E2E5EC]">
            <span
              className={`rounded-md px-2 py-0.5 text-[10.5px] font-bold ${
                ourMapSide === "blue"
                  ? "bg-[#DC2626] text-white"
                  : "bg-[#1D4ED8] text-white"
              }`}
            >
              {ourMapSide === "blue" ? "Red" : "Blue"}
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                !ourIsFirstPick ? "bg-[#0E1014] text-white" : "text-[#475569]"
              }`}
            >
              {!ourIsFirstPick ? (
                <>
                  1st Pick<span className="hidden 2xl:inline"> (FP)</span>
                </>
              ) : (
                <>
                  2nd Pick<span className="hidden 2xl:inline"> (SP)</span>
                </>
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onOpenTeamPicker?.("opp")}
            title={oppTeam.team_name}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#F8F9FB] border border-[#E2E5EC] px-2 2xl:px-2.5 py-1 hover:bg-[#EEF0F4] hover:border-[#CBD5E1] cursor-pointer"
          >
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
            <span className="font-broadcast text-[15px] 2xl:text-[17.5px] font-extrabold uppercase tracking-tight text-[#0F172A] leading-none max-w-[180px] xl:max-w-[210px] 2xl:max-w-none truncate">
              {oppTeam.team_name}
            </span>
            <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
          </button>
        </div>
      </div>

      {/* Row 1b: Quiet Ghost Tactical Utility Toolbar (keeps visual focus on Active Slot, #1 Call & Grid) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#EEF0F4] pt-1.5">
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => {
              const nextAi = !autoOpponent;
              onToggleAutoOpponent?.(nextAi);
              toast.success(
                nextAi
                  ? `Live AI Opponent active for ${oppTeam.team_name}`
                  : "AI Opponent paused",
                { id: "draft-ai-toggle", duration: 1800 }
              );
            }}
            disabled={activeReplayActive}
            aria-label={
              autoOpponent && !activeReplayActive
                ? `AI Opponent: ON (${oppTeam.team_name})`
                : `AI Opponent: OFF (${oppTeam.team_name})`
            }
            aria-pressed={autoOpponent && !activeReplayActive}
            title={
              autoOpponent && !activeReplayActive
                ? `AI Opponent active for ${oppTeam.team_name} — click to turn OFF`
                : `AI Opponent is OFF — click to activate live 2-ply AI Opponent for ${possessive(oppTeam.team_name)} turns`
            }
            className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              autoOpponent && !activeReplayActive
                ? "border-[#059669] bg-[#ECFDF5] text-[#047857] shadow-xs"
                : "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:border-[#DC2626] hover:bg-[#FEE2E2]"
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            <span>{autoOpponent && !activeReplayActive ? "AI Opp: ON" : "AI Opp: OFF"}</span>
          </button>

          {onToggleScenarioBar && (
            <button
              type="button"
              onClick={onToggleScenarioBar}
              aria-expanded={scenarioBarOpen}
              title="Tactical Draft Focus & AI Opponent Sparring Scenario"
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                scenarioBarOpen || activeScenarioCount > 0
                  ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309] font-semibold"
                  : "border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A]"
              }`}
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>Draft Strategy</span>
              {activeScenarioCount > 0 && (
                <span className="font-mono text-[10px] font-bold">{activeScenarioCount}</span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleNotesPanel}
            aria-label="Coach Prep Notes"
            title="Coach Prep Notes"
            className={`tactical-btn inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              notesPanelOpen || relevantNotesCount > 0
                ? "border-[#D97706]/50 bg-[#FFFBEB] text-[#B45309]"
                : "border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A]"
            }`}
          >
            <StickyNote className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden xl:inline">Notes</span>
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
              className={`tactical-btn inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                scrimPanelOpen || scrimIntelCount > 0
                  ? "border-[#7C3AED]/50 bg-[#F5F3FF] text-[#6D28D9]"
                  : "border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A]"
              }`}
            >
              <Radar className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden xl:inline">Scrim</span>
              {scrimIntelCount > 0 && (
                <span className="font-mono text-[10px] font-bold">{scrimIntelCount}</span>
              )}
            </button>
          )}

          <div className="relative" ref={replayMenuRef}>
            <button
              type="button"
              onClick={() => setReplayMenuOpen((v) => !v)}
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                replayMenuOpen
                  ? "border-[#CBD5E1] bg-[#EEF0F4] text-[#0F172A] font-semibold"
                  : "border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A]"
              }`}
            >
              <Film className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>Replays</span>
              <ChevronDown className="h-3 w-3 text-[#64748B]" />
            </button>

            {replayMenuOpen && (
              <div className="popover-enter origin-top-left absolute left-0 top-full z-50 mt-2 w-[300px] rounded-xl border border-[#CBD5E1] bg-white p-2.5 shadow-[0_20px_50px_-14px_rgba(14,16,20,0.28)] space-y-2">
                <div className="px-1.5 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Load Official 2026 Bo5 Series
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
                          className="tactical-btn rounded-md bg-white border border-[#CBD5E1] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#0F172A] hover:bg-[#1D4ED8] hover:text-white hover:border-[#1D4ED8] cursor-pointer"
                        >
                          Game {gm.game_number}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {onTryGame3Fearless &&
            seriesFormat !== "bo1" &&
            burnedFearless.length === 0 &&
            filledCount === 0 &&
            !activeReplayActive && (
              <button
                type="button"
                data-testid="try-g3-fearless-btn"
                onClick={onTryGame3Fearless}
                title="Jump straight to Game 3 (1–1 tied) with 20 real champions burned from Games 1–2 under Hard Fearless rules"
                className="tactical-btn inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/60 bg-amber-50 px-2 py-1 font-mono text-[10.5px] font-bold text-amber-800 hover:bg-amber-100 cursor-pointer"
              >
                <Flame className="h-3 w-3 shrink-0 text-amber-600" />
                <span>Try G3 Fearless (20 burned)</span>
              </button>
            )}
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            data-testid="stage-focus-toggle"
            aria-pressed={stageFocus}
            onClick={() => setStageFocus((v) => !v)}
            title="Toggle Stage Focus — collapses secondary scoreboard row into 1 compact line for zero-distraction stage drafting"
            className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              stageFocus
                ? "border-[#0E1014] bg-[#0E1014] text-white font-semibold"
                : "border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A]"
            }`}
          >
            <Focus className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{stageFocus ? "Stage Focus" : "Stage Mode"}</span>
          </button>

          <button
            type="button"
            onClick={onSwapTeams}
            aria-label={t(locale, "swap_teams")}
            title={t(locale, "swap_teams")}
            className="tactical-btn rounded-lg border border-transparent bg-transparent p-1.5 text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A] cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          <DraftShotClock
            resetKey={clockResetKey}
            resetNonce={clockResetNonce}
            isDraftComplete={isDraftComplete}
          />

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
            className="tactical-btn rounded-lg border border-transparent bg-transparent p-1.5 text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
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
              className="tactical-btn rounded-lg border border-transparent bg-transparent p-1.5 text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onResetGame}
            aria-label={t(locale, "reset_game_btn")}
            title={t(locale, "reset_game_btn")}
            className="tactical-btn rounded-lg border border-transparent bg-transparent p-1.5 text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleBranchDrawer}
            aria-expanded={branchDrawerOpen}
            title={t(locale, "branches_title")}
            className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
              branchDrawerOpen || savedBranchCount > 0
                ? "border-[#1D4ED8]/50 bg-[#EFF6FF] text-[#1D4ED8] font-semibold"
                : "border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-[#F8F9FB] hover:text-[#0F172A]"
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
        </div>
      </div>

      {/* Row 2: TWO PRIMARY DECISION-FIRST SIGNALS (collapses cleanly to 1-line summary in Stage Focus!) */}
      {stageFocus ? (
        <div
          data-testid="stage-focus-summary"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF0F4] pt-1.5 text-[11.5px] text-[#475569] tabular-nums"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A]">
              <Sparkles className="h-3 w-3 text-[#1D4ED8]" />
              <span>Opp Next:</span>
            </span>
            {oppNextMoves.slice(0, 2).map((rec) => (
              <span key={rec.champion} className="font-mono text-[11px] font-bold text-[#0F172A]">
                {rec.champion}{" "}
                <span className="text-[#1D4ED8]">{Math.round(rec.probability * 100)}%</span>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px]">
            <Flame className="h-3 w-3 text-[#D97706]" />
            {ourPressure.map((ours, idx) => (
              <span key={ours.role}>
                {roleLabel(ours.role, locale)} {ours.remainingComfort}/{oppPressure[idx].remainingComfort}
              </span>
            ))}
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 border-t border-[#EEF0F4] pt-1.5">
        {/* Signal 1: Enemy Next Move */}
        <div
          data-tour="draft-opp-next"
          className="lg:col-span-6 flex flex-col justify-between gap-1.5 rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] px-3 py-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0F172A]">
              <Sparkles className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>{t(locale, "draft_enemy_next_title")}</span>
              {!isDraftComplete && oppNextSlot && (
                <span className="rounded bg-white border border-[#E2E5EC] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8]">
                  {oppTeam.team_name} · {oppNextSlot.label}
                </span>
              )}
            </div>
            <span
              className="text-[10.5px] text-[#047857] font-semibold"
              title={
                !isDraftComplete && oppNextCalibration
                  ? oppNextCalibration.tooltip
                  : `Calibrated full-pool Fearless FISTA+GBDT pro forecast (${top5Pct}% Top-5 on 2026 causal holdout).`
              }
            >
              {isDraftComplete
                ? `FISTA+GBDT · ${top5Pct}% Top-5 (2026)`
                : oppNextCalibration
                  ? `FISTA+GBDT · ${oppNextCalibration.compactBadge}`
                  : `FISTA+GBDT Pro Forecast · ${top5Pct}% Top-5 (2026)`}
            </span>
          </div>

          {oppNextMoves.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {oppNextMoves.slice(0, 3).map((rec, idx) => {
                const pct = Math.round(rec.probability * 100);
                return (
                  <div
                    key={rec.champion}
                    title={
                      rec.scrimAlert
                        ? `${t(locale, "scrim_intel_badge")}: ${rec.scrimAlert.playerName} (${roleLabel(rec.scrimAlert.role, locale)})`
                        : undefined
                    }
                    className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] bg-white ${
                      rec.scrimAlert
                        ? "border-[#7C3AED]/45 bg-[#F5F3FF]"
                        : "border-[#E2E5EC]"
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
                      <span className="rounded bg-[#7C3AED] px-1 py-px font-mono text-[9.5px] font-bold text-white">
                        SCRIM
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] font-bold text-[#1D4ED8] tabular-nums">
                        {pct}%
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-[11.5px] text-[#64748B]">
              Draft complete — no remaining opponent turns.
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
            <span
              className="text-[10.5px] text-[#64748B] font-medium"
              title="Remaining champions with 3+ pro games per lane not yet picked, banned, or Fearless-burned"
            >
              Comfort champs left (
              <span className="font-bold text-[#1D4ED8]">{getTeamTag(ourTeam.team_name)}</span>
              <span className="mx-1 text-[#94A3B8]">vs</span>
              <span className="font-bold text-[#DC2626]">{getTeamTag(oppTeam.team_name)}</span>)
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1 sm:gap-1.5 tabular-nums">
            {ourPressure.map((ours, idx) => {
              const opps = oppPressure[idx];
              const oppTight = opps.status === "critical";
              const ourTight = ours.status === "critical";
              return (
                <div
                  key={ours.role}
                  title={`${roleLabel(ours.role, locale)} — ${ours.playerName}: ${ours.remainingComfort}/${ours.totalComfort} · ${opps.playerName}: ${opps.remainingComfort}/${opps.totalComfort}`}
                  className={`rounded-lg border px-1 sm:px-2 py-1 text-center ${
                    oppTight
                      ? "border-[#A7F3D0] bg-[#ECFDF5]"
                      : ourTight
                        ? "border-[#FECACA] bg-[#FEF2F2]"
                        : "border-[#E2E5EC] bg-white"
                  }`}
                >
                  <div className="text-[9px] sm:text-[9.5px] font-bold uppercase text-[#64748B]">
                    {roleLabel(ours.role, locale)}
                  </div>
                  <div className="font-mono text-[10.5px] sm:text-[12px] font-extrabold leading-tight whitespace-nowrap">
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
                    <span className="mx-0.5 sm:mx-1 font-sans text-[8.5px] sm:text-[9.5px] font-semibold text-[#94A3B8]">
                      vs
                    </span>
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
      )}
    </div>
  );
});
