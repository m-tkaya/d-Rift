"use client";

import dynamic from "next/dynamic";
import {
  Bot,
  ChevronLeft,
  ChevronRight, Crosshair,
  Flame,
  Layers,
  Plus, RotateCcw,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Trash2,
  X
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "../ChampAvatar";
import { ScrimIntelBar } from "../ScrimIntelBar";
import {
  findMirrorPlayers, getCoachFocusLabel
} from "@/lib/pro-coach";
import {
  ROLES
} from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import { type DraftCockpitVm } from "./useDraftCockpit";

const ScenarioBranchDrawer = dynamic(
  () => import("../cockpit/ScenarioBranchDrawer").then((m) => m.ScenarioBranchDrawer),
  { ssr: false }
);

export function CockpitPanels({ vm }: { vm: DraftCockpitVm }) {
  const {
    stageFocus,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    locale,
    autoOpponent,
    activeReplayGame,
    relevantCoachNotes,
    notesPanelOpen,
    scenarioBarOpen,
    activeScenarioCount,
    aiThinking,
    lastAiMove,
    coachFocus,
    setScenarioBarOpen,
    aiStrategy,
    aiStrategyLabel,
    setCoachFocus,
    setAiStrategy,
    setNotesPanelOpen,
    aiVarietySeed,
    setAiVarietySeed,
    onOpenTeamPicker,
    onToggleAutoOpponent,
    onAddScrimIntel,
    onDeleteScrimIntel,
    oppScrimIntel,
    scrimPanelOpen,
    onAddScrimIntelBatch,
    model,
    onDeleteCoachNote,
    onAddCoachNote,
    handleSubmitCoachNote,
    setNoteScope,
    setNoteTarget,
    slotSuggestions,
    ourPicks,
    noteScope,
    noteTarget,
    noteDraftText,
    setNoteDraftText,
    replayGameObj,
    replayTurnCount,
    replayActualNext,
    replayTop5Rank,
    replayNextRankInfo,
    setAuditOpen,
    auditOpen,
    applyReplayTurn,
    onCloseReplay,
    proAudit,
    activeBlueprint,
    isOurTurn,
    activeSlot,
    isDraftComplete,
    activeBlueprintFormat,
    gameNumber,
    unavailable,
    lockChampion,
    onClearBlueprint,
    deepSeriesComparison,
    branchDrawerOpen,
    branches,
    branchNames,
    handleChangeBranchName,
    handleSaveBranch,
    handleLoadBranch,
    handleDeleteBranch,
    compareLeft,
    compareRight,
    handleChangeCompareLeft,
    handleChangeCompareRight,
    liveBoardSummary,
    schedule,
    handleCloseBranchDrawer,
  } = vm;
  return (
      <div className={stageFocus ? "hidden" : "space-y-1.5 empty:hidden"}>
      {ourTeam.has_2026 !== oppTeam.has_2026 && (
        <div
          role="note"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-1.5 text-[12px] text-amber-200"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>
            Cross-Season Matchup: {ourTeam.team_name} ({ourTeam.active_era_label}) vs {oppTeam.team_name} ({oppTeam.active_era_label}) — 2025-era team has 0 games under 2026 First Selection (Red+FP/Blue+SP).
          </span>
        </div>
      )}

      {(() => {
        const mirrorList = findMirrorPlayers(ourLineup, oppLineup);
        if (mirrorList.length === 0) return null;
        return (
          <div
            role="note"
            data-testid="mirror-player-warning"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-1.5 text-[12px] text-amber-200"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>
              <strong>Cross-Era Roster Overlap:</strong>{" "}
              {mirrorList.map((m) => `${m.playerName} (${roleLabel(m.ourRole, locale)})`).join(", ")}{" "}
              appears on both active rosters across different splits — interpret lane matchups accordingly.
            </span>
          </div>
        );
      })()}

      {/* Compact Unified Status Ribbon: AI Opponent (2-Ply) + Active Tactical Focus/Scenario + Collapsed Pinned Coach Notes */}
      {((autoOpponent && !activeReplayGame) ||
        (relevantCoachNotes.length > 0 && !notesPanelOpen) ||
        (!scenarioBarOpen && activeScenarioCount > 0)) && (
        <div
          data-testid="cockpit-status-ribbon"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.09] bg-[#0B101C]/90 px-3 py-2 sm:py-1.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 basis-full sm:basis-auto">
            {autoOpponent && !activeReplayGame && (
              <>
                <span
                  title="Live 2-ply lookahead opponent simulator reacting to open roles, synergies & team DNA"
                  className="inline-flex items-center gap-1 rounded-md bg-[#10B981]/20 border border-[#10B981]/30 px-2 py-0.5 text-[12px] font-bold text-[#34D399] shrink-0"
                >
                  <Bot className="h-3 w-3" />
                  {aiThinking
                    ? `AI · ${oppTeam.team_name} reading board...`
                    : `AI · ${oppTeam.team_name} (Live Sim)`}
                </span>
                {lastAiMove ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-[#D4D4D8] min-w-0">
                    <strong className="text-white shrink-0">
                      {lastAiMove.label} {lastAiMove.champion}
                    </strong>
                    <span className="rounded bg-white/10 px-1.5 py-px text-[12px] font-semibold text-[#6EE7B7] shrink-0">
                      {lastAiMove.categoryLabel}
                    </span>
                    <span className="text-[#A1A1AA] truncate hidden md:inline"> — {lastAiMove.reason}</span>
                  </span>
                ) : (
                  <span className="text-[#A1A1AA] break-words sm:truncate">
                    You: {ourTeam.team_name} · AI: {oppTeam.team_name} (reacts to live board)
                  </span>
                )}
              </>
            )}

            {!scenarioBarOpen && activeScenarioCount > 0 && (
              <div className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                {autoOpponent && !activeReplayGame && (
                  <span className="text-white/20 hidden sm:inline">·</span>
                )}
                {coachFocus !== "balanced" && (
                  <button
                    type="button"
                    onClick={() => setScenarioBarOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/18 border border-amber-400/35 px-2 py-0.5 text-[12px] font-semibold text-amber-200 hover:bg-amber-500/28 cursor-pointer"
                  >
                    <Crosshair className="h-3 w-3" />
                    <span>Focus: {getCoachFocusLabel(coachFocus, locale)}</span>
                  </button>
                )}
                {aiStrategy !== "team_dna" && (
                  <button
                    type="button"
                    onClick={() => setScenarioBarOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#38BDF8]/16 border border-[#38BDF8]/35 px-2 py-0.5 text-[12px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/25 cursor-pointer"
                  >
                    <Bot className="h-3 w-3" />
                    <span>AI Scenario: {aiStrategyLabel(aiStrategy)}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCoachFocus("balanced");
                    setAiStrategy("team_dna");
                  }}
                  className="text-[12px] font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
                >
                  Reset
                </button>
              </div>
            )}

            {relevantCoachNotes.length > 0 && !notesPanelOpen && (
              <div className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                {((autoOpponent && !activeReplayGame) || (!scenarioBarOpen && activeScenarioCount > 0)) && (
                  <span className="text-white/20 hidden sm:inline">·</span>
                )}
                <button
                  type="button"
                  onClick={() => setNotesPanelOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-[#FBBF24]/12 border border-[#FBBF24]/25 px-2 py-0.5 text-[12px] font-semibold text-[#FDE68A] hover:bg-[#FBBF24]/22 cursor-pointer shrink-0"
                >
                  <StickyNote className="h-3 w-3" />
                  <span>Notes ({relevantCoachNotes.length})</span>
                </button>
                {relevantCoachNotes.slice(0, 2).map((n) => (
                  <span
                    key={n.id}
                    className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 text-[12px] text-[#E4E4E7]"
                  >
                    <strong className="text-[#FDE68A]">{n.target}:</strong>
                    <span className="truncate max-w-[190px]">{n.text}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
            {autoOpponent && !activeReplayGame && (
              <button
                type="button"
                aria-pressed={aiVarietySeed > 0}
                onClick={() =>
                  setAiVarietySeed((prev) => (prev > 0 ? 0 : ((Date.now() % 997) + 1)))
                }
                title="Switch between deterministic sparring (exact repeatable opponent) and realistic near-tie draft variety across games."
                className={`rounded-md border px-2 py-1 sm:py-0.5 font-mono text-[12px] font-semibold cursor-pointer ${
                  aiVarietySeed > 0
                    ? "border-emerald-400/50 bg-emerald-500/18 text-emerald-200"
                    : "border-white/[0.1] bg-white/[0.05] text-[#CBD5E1] hover:bg-white/12"
                }`}
              >
                {aiVarietySeed > 0 ? "Variety: Realistic" : "Variety: Fixed"}
              </button>
            )}
            {autoOpponent && !activeReplayGame && onOpenTeamPicker && (
              <button
                type="button"
                onClick={() => onOpenTeamPicker("opp")}
                className="rounded-md bg-white/[0.06] px-2 py-1 sm:py-0.5 text-[12px] font-medium text-[#E4E4E7] hover:bg-white/12 cursor-pointer"
              >
                Change Opp Team
              </button>
            )}
            {autoOpponent && !activeReplayGame && (
              <button
                type="button"
                onClick={() => onToggleAutoOpponent?.(false)}
                className="rounded-md px-2 py-1 sm:px-1 sm:py-0.5 text-[12px] font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Pause AI
              </button>
            )}
            {relevantCoachNotes.length > 0 && !notesPanelOpen && (
              <button
                type="button"
                onClick={() => setNotesPanelOpen(true)}
                className="rounded-md bg-white/[0.06] px-2 py-1 sm:py-0.5 text-[12px] font-medium text-[#D4D4D8] hover:bg-white/12 cursor-pointer"
              >
                Manage Notes
              </button>
            )}
          </div>
        </div>
      )}

      {/* Structured Tactical Focus & AI Opponent Sparring Scenario Bar (Collapsible — Zero 0/20 Clutter!) */}
      {scenarioBarOpen && (
        <div
          data-testid="scenario-focus-bar"
          className="rounded-xl border border-amber-400/28 bg-[#0B101C]/95 px-3.5 py-2.5 space-y-2 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-amber-200">
              <Crosshair className="h-3.5 w-3.5 text-amber-300" />
              <span>Tactical Draft Focus & AI Sparring Scenario</span>
              <span className="hidden sm:inline text-[12px] font-normal text-[#94A3B8]">
                · Deterministic live overlay over real player pools & active patch ($0, instant)
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {activeScenarioCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCoachFocus("balanced");
                    setAiStrategy("team_dna");
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.12] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setScenarioBarOpen(false)}
                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#D4D4D8] hover:bg-white/[0.12] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {/* Row 1a: Role Pinch Focus */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[116px] shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              Role Pinch:
            </span>
            {(
              [
                "balanced",
                "pinch_top",
                "pinch_jungle",
                "pinch_mid",
                "pinch_bot",
                "pinch_support",
              ] as const
            ).map((f) => {
              const active = coachFocus === f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCoachFocus(f)}
                  className={`tactical-btn rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                    active
                      ? "border-amber-400/60 bg-amber-500/22 text-amber-100"
                      : "border-white/[0.08] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {getCoachFocusLabel(f, locale)}
                </button>
              );
            })}
          </div>

          {/* Row 1b: Comp Identity Focus */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[116px] shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              Comp Identity:
            </span>
            {(
              [
                "early_tempo",
                "late_scaling",
                "hard_engage",
                "protect_carry",
                "poke_siege",
                "flex_blind",
              ] as const
            ).map((f) => {
              const active = coachFocus === f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCoachFocus(f)}
                  className={`tactical-btn rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                    active
                      ? "border-[#38BDF8]/65 bg-[#0284C7]/25 text-[#E0F2FE]"
                      : "border-white/[0.08] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {getCoachFocusLabel(f, locale)}
                </button>
              );
            })}
          </div>

          {/* Row 2: AI Opponent Sparring Scenario */}
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
            <span className="w-[116px] shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              AI Opp Scenario:
            </span>
            {(
              [
                "team_dna",
                "pinch_weakest",
                "heavy_meta",
                "target_top",
                "target_jungle",
                "target_mid",
                "target_bot",
                "target_support",
              ] as const
            ).map((st) => {
              const active = aiStrategy === st;
              return (
                <button
                  key={st}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setAiStrategy(st);
                    if (st !== "team_dna" && !autoOpponent && !activeReplayGame && onToggleAutoOpponent) {
                      onToggleAutoOpponent(true);
                      toast.success(
                        `AI Opponent enabled: ${oppTeam.team_name} · ${aiStrategyLabel(st)}`,
                        { id: "ai-scenario-auto", duration: 2200 }
                      );
                    }
                  }}
                  className={`tactical-btn rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                    active
                      ? "border-[#38BDF8]/60 bg-[#38BDF8]/22 text-[#E0F2FE]"
                      : "border-white/[0.08] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {aiStrategyLabel(st)}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={aiVarietySeed > 0}
              onClick={() => {
                setAiVarietySeed((prev) => (prev > 0 ? 0 : ((Date.now() % 997) + 1)));
              }}
              title="Switch between deterministic sparring (exact repeatable opponent) and realistic near-tie draft variety across games."
              className={`ml-auto tactical-btn rounded-lg border px-2 py-1 font-mono text-[12px] font-semibold cursor-pointer ${
                aiVarietySeed > 0
                  ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200"
                  : "border-white/[0.08] bg-white/[0.03] text-[#94A3B8] hover:bg-white/[0.09] hover:text-white"
              }`}
            >
              {aiVarietySeed > 0 ? "AI Variety: Realistic" : "AI Variety: Fixed"}
            </button>
          </div>
        </div>
      )}

      {/* Private Scrim / Pocket-Pick Intel Bar (Visible when active or toggled) */}
      {onAddScrimIntel && onDeleteScrimIntel && (oppScrimIntel.length > 0 || scrimPanelOpen) && (
        <ScrimIntelBar
          oppTeam={oppTeam}
          oppLineup={oppLineup}
          entries={oppScrimIntel}
          onAdd={onAddScrimIntel}
          onAddBatch={onAddScrimIntelBatch}
          onDelete={onDeleteScrimIntel}
          model={model}
          locale={locale}
          compact
        />
      )}

      {/* Expanded Pinned Coach Prep Notes Drawer (Only takes vertical space when opened!) */}
      {notesPanelOpen && (
        <div className="rounded-xl border border-[#FBBF24]/25 bg-[#0B101C]/90 px-3.5 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#FDE68A]">
              <StickyNote className="h-3.5 w-3.5" />
              Pinned Coach Notes ({relevantCoachNotes.length})
            </span>
            <button
              type="button"
              onClick={() => setNotesPanelOpen(false)}
              className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#D4D4D8] hover:bg-white/12 cursor-pointer"
            >
              Collapse
            </button>
          </div>

          {notesPanelOpen && (
            <div className="space-y-2.5 border-t border-white/[0.06] pt-2.5">
              {relevantCoachNotes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {relevantCoachNotes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-2 rounded-lg bg-white/[0.035] px-2.5 py-1.5 text-[12px]"
                    >
                      <div className="min-w-0">
                        <span className="mr-1.5 rounded bg-[#FBBF24]/15 px-1.5 py-0.5 text-[12px] font-semibold uppercase text-[#FDE68A]">
                          {n.scope}
                        </span>
                        <strong className="text-white">{n.target}:</strong>{" "}
                        <span className="text-[#D4D4D8]">{n.text}</span>
                      </div>
                      {onDeleteCoachNote && (
                        <button
                          type="button"
                          onClick={() => onDeleteCoachNote(n.id)}
                          aria-label="Delete note"
                          className="shrink-0 rounded p-1 text-[#71717A] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {onAddCoachNote && (
                <form onSubmit={handleSubmitCoachNote} className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[12px]">
                    {(
                      [
                        ["team", "Team"],
                        ["player", "Player"],
                        ["champion", "Champion"],
                      ] as const
                    ).map(([sc, lbl]) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => {
                          setNoteScope(sc);
                          if (sc === "team") setNoteTarget(oppTeam.team_name);
                          else if (sc === "player") setNoteTarget(oppLineup.mid?.player_name ?? "");
                          else setNoteTarget(slotSuggestions[0]?.champion ?? ourPicks[0] ?? "");
                        }}
                        className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                          noteScope === sc
                            ? "bg-white/14 text-white font-semibold"
                            : "text-[#8E8E99] hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    id="draft-coach-note-target"
                    name="draft-coach-note-target"
                    type="text"
                    aria-label="Coach note target"
                    value={noteTarget}
                    onChange={(e) => setNoteTarget(e.target.value)}
                    placeholder={
                      noteScope === "team"
                        ? oppTeam.team_name
                        : noteScope === "player"
                          ? oppLineup.mid?.player_name ?? "Player"
                          : slotSuggestions[0]?.champion ?? "Champion"
                    }
                    className="w-36 rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[12px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                  />
                  <input
                    id="draft-coach-note-text"
                    name="draft-coach-note-text"
                    type="text"
                    aria-label="Coach note text"
                    value={noteDraftText}
                    onChange={(e) => setNoteDraftText(e.target.value)}
                    placeholder="e.g., Ban Ryze if they take Red + 1st Pick..."
                    className="min-w-[200px] flex-1 rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[12px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Pin Note</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pro Replay Scrubber & 20-Turn AI Audit */}
      {replayGameObj && activeReplayGame && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0B101C]/90 border border-white/[0.07] px-3.5 py-1.5 text-[12px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded bg-[#3B82F6]/16 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#93C5FD]">
                REPLAY
              </span>
              <span className="font-semibold text-white">
                {activeReplayGame.series.score_summary} · Game {replayGameObj.game_number}
              </span>
              <span className="font-mono text-[12px] text-[#8E8E99]">
                Turn {replayTurnCount}/20
              </span>
              {replayActualNext && (
                <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
                  <span className="text-[#71717A]">Next (T{replayTurnCount + 1}):</span>
                  <ChampAvatar
                    name={replayActualNext.champion}
                    ddKey={model.champions[replayActualNext.champion]?.dd_key}
                    size="xs"
                    banned={replayActualNext.type === "ban"}
                    className="!w-5 !h-5"
                  />
                  <strong className="text-white">
                    {replayActualNext.type === "ban" ? "BAN" : "PICK"} {replayActualNext.champion}
                  </strong>
                  {replayTop5Rank >= 0 ? (
                    <span className="rounded bg-[#10B981]/16 px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[#34D399]">
                      {replayNextRankInfo?.isCausal ? "Causal " : ""}Top-5 HIT (#{replayTop5Rank + 1})
                    </span>
                  ) : replayNextRankInfo?.isCausal ? (
                    <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[#94A3B8]">
                      Causal #{replayNextRankInfo.rank}
                    </span>
                  ) : null}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAuditOpen((v) => !v)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                  auditOpen
                    ? "bg-[#3B82F6] text-white"
                    : "bg-[#3B82F6]/16 text-[#93C5FD] hover:bg-[#3B82F6]/28"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>20-Turn AI Audit</span>
              </button>
              <button
                type="button"
                disabled={replayTurnCount <= 0}
                onClick={() => applyReplayTurn(replayTurnCount - 1)}
                aria-label="Previous turn"
                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] text-white disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                id="pro-replay-turn-scrubber"
                name="pro-replay-turn-scrubber"
                type="range"
                min={0}
                max={replayGameObj.draft_actions.length}
                value={replayTurnCount}
                onChange={(e) => applyReplayTurn(Number(e.target.value))}
                aria-label={t(locale, "replay_scrubber_title")}
                className="w-28 sm:w-36 accent-[#3B82F6]"
              />
              <button
                type="button"
                disabled={replayTurnCount >= replayGameObj.draft_actions.length}
                onClick={() => applyReplayTurn(replayTurnCount + 1)}
                aria-label="Next turn"
                className="rounded-md bg-white px-2 py-0.5 text-[12px] font-semibold text-[#09090B] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {onCloseReplay && (
                <button
                  type="button"
                  aria-label="Close replay"
                  onClick={() => {
                    setAuditOpen(false);
                    onCloseReplay();
                  }}
                  className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {auditOpen && proAudit && (
            <div className="studio-surface rounded-2xl border border-[#3B82F6]/30 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[#60A5FA]" />
                    <h3 className="font-display text-[15px] font-bold text-white">
                      20-Turn Draft Audit — d-Rift AI vs. Pro Stage Reality
                    </h3>
                  </div>
                  <p className="text-[12px] text-[#8E8E99]">
                    {proAudit.isCausalTrace
                      ? "Every turn is scored causally with zero future leakage (t_train < t_game). Click any turn or turning point to jump the board directly."
                      : "Archive replay scored with the end-of-season model snapshot (non-causal archive view). Click any turn or turning point to jump the board directly."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[12px] tabular-nums">
                  <div className="rounded-lg bg-[#10B981]/14 px-2.5 py-1 text-[#34D399] font-semibold">
                    Top-5: {proAudit.top5Hits}/{proAudit.totalTurns} ({proAudit.hitRateTop5Pct}%)
                  </div>
                  <div className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-white">
                    #1 Exact: <strong>{proAudit.top1Hits}</strong> · Top-3:{" "}
                    <strong>{proAudit.top3Hits}</strong>
                  </div>
                  <div className="rounded-lg bg-white/[0.05] px-2.5 py-1 text-[#D4D4D8]">
                    Bans {proAudit.banTop5Hits}/{proAudit.banTurns} · Picks {proAudit.pickTop5Hits}/
                    {proAudit.pickTurns}
                  </div>
                </div>
              </div>

              {proAudit.turningPoints.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-semibold text-[#8E8E99]">
                    Key Turning Points:
                  </span>
                  {proAudit.turningPoints.map((tp) => (
                    <button
                      key={tp.seq}
                      type="button"
                      onClick={() => applyReplayTurn(tp.seq)}
                      className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] cursor-pointer ${
                        replayTurnCount === tp.seq
                          ? "border-[#3B82F6] bg-[#3B82F6]/18 text-white"
                          : "border-white/[0.08] bg-white/[0.03] text-[#E4E4E7] hover:bg-white/[0.08]"
                      }`}
                    >
                      <span className="font-mono text-[12px] text-[#8E8E99]">
                        T{tp.seq} · {tp.label}
                      </span>
                      <ChampAvatar
                        name={tp.actualChampion}
                        ddKey={model.champions[tp.actualChampion]?.dd_key}
                        size="xs"
                        className="!w-4 !h-4"
                      />
                      <strong className="text-white">{tp.actualChampion}</strong>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5 max-h-[240px] overflow-y-auto pr-1">
                {proAudit.turns.map((tr) => {
                  const isCurrent = replayTurnCount === tr.seq;
                  const badgeStyle =
                    tr.verdict === "exact"
                      ? "bg-[#10B981]/20 text-[#34D399]"
                      : tr.verdict === "top3"
                        ? "bg-[#3B82F6]/20 text-[#93C5FD]"
                        : tr.verdict === "top5"
                          ? "bg-white/12 text-[#E4E4E7]"
                          : "bg-amber-500/15 text-amber-300";
                  const badgeText =
                    tr.verdict === "exact"
                      ? "AI #1"
                      : tr.aiRank !== null && tr.aiRank <= 5
                        ? `Top-5 (#${tr.aiRank})`
                        : tr.aiRank !== null
                          ? `#${tr.aiRank}`
                          : "Pivot";
                  return (
                    <button
                      key={tr.seq}
                      type="button"
                      onClick={() => applyReplayTurn(tr.seq)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? "border-[#3B82F6] bg-[#3B82F6]/14"
                          : "border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar
                          name={tr.actualChampion}
                          ddKey={model.champions[tr.actualChampion]?.dd_key}
                          size="xs"
                          banned={tr.type === "ban"}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-[12px]">
                            <span className="font-mono text-[#71717A]">
                              {tr.seq}. {tr.label}
                            </span>
                            <span className="truncate font-semibold text-white">
                              {tr.actualChampion}
                            </span>
                          </div>
                          <div className="truncate text-[12px] text-[#8E8E99]">
                            AI #1: {tr.aiTop1}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[12px] font-semibold ${badgeStyle}`}
                      >
                        {badgeText}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional Bo5 Blueprint Bar */}
      {activeBlueprint && Object.keys(activeBlueprint).length > 0 && (() => {
        const isOurPickTurn = isOurTurn && activeSlot?.type === "pick" && !isDraftComplete;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0B101C]/90 border border-[#3B82F6]/35 px-3.5 py-2 text-[12px] shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-3.5 w-3.5 text-[#60A5FA]" />
              <span className="font-semibold text-[#93C5FD]">
                {activeBlueprintFormat === "bo3" ? "Bo3" : "Bo5"} Blueprint (Game {gameNumber})
              </span>
              {!isDraftComplete && (
                <span
                  className={`rounded-md border px-2 py-0.5 font-mono text-[12px] font-semibold ${
                    isOurPickTurn
                      ? "border-[#10B981]/50 bg-[#10B981]/18 text-[#6EE7B7]"
                      : "border-white/[0.18] bg-white/[0.06] text-[#CBD5E1]"
                  }`}
                >
                  {isOurPickTurn
                    ? `Your Pick Turn (${activeSlot?.label}) · Click to lock`
                    : "Available on your Pick turns"}
                </span>
              )}
              {ROLES.map((r) => {
                const ch = activeBlueprint[r];
                if (!ch) return null;
                const locked = ourPicks.includes(ch);
                const blocked = unavailable.has(ch) && !locked;
                const canPickPlanned =
                  isOurTurn && activeSlot?.type === "pick" && !blocked && !locked && !isDraftComplete;
                const pillTitle = locked
                  ? `${ch} already locked for ${ourTeam.team_name}`
                  : blocked
                    ? `${ch} unavailable (banned, burned, or taken)`
                    : canPickPlanned
                      ? `Lock planned ${roleLabel(r, locale)} pick: ${ch} (${activeSlot?.label})`
                      : "Available on your Pick turns";
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={!canPickPlanned}
                    title={pillTitle}
                    onClick={() => {
                      if (!canPickPlanned) return;
                      lockChampion(ch);
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] transition-colors ${
                      locked
                        ? "border-[#10B981]/45 bg-[#10B981]/18 text-[#34D399] cursor-default"
                        : blocked
                          ? "border-[#EF4444]/35 bg-[#EF4444]/14 text-[#FCA5A5] line-through opacity-75 cursor-not-allowed"
                          : canPickPlanned
                            ? "border-[#10B981]/55 bg-[#10B981]/18 text-[#D1FAE5] hover:bg-[#10B981]/30 hover:border-[#34D399] cursor-pointer"
                            : "border-white/[0.16] bg-white/[0.06] text-[#E2E8F0] cursor-not-allowed"
                    }`}
                  >
                    <span
                      className={`font-semibold ${
                        canPickPlanned ? "text-[#A7F3D0]" : locked ? "text-[#34D399]" : "text-[#94A3B8]"
                      }`}
                    >
                      {roleLabel(r, locale)}
                    </span>
                    <span className="font-semibold">{ch}</span>
                  </button>
                );
              })}
            </div>
            {onClearBlueprint && (
              <button
                type="button"
                onClick={onClearBlueprint}
                aria-label={`Clear ${activeBlueprintFormat === "bo3" ? "Bo3" : "Bo5"} Blueprint`}
                className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })()}

      {/* Deep-Series Hard Fearless Decay 1-Line Badge (activates ONLY on Game 3+ — 0px Game 1 bloat!) */}
      {gameNumber >= 3 && (
        <div
          data-testid="live-deep-series-badge"
          className="bento-card flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 px-3.5 py-1.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F59E0B]/18 border border-[#F59E0B]/35 px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wide text-[#FCD34D] shrink-0">
              <Flame className="h-3 w-3" />
              <span>G{gameNumber} Fearless Split</span>
            </span>
            <span className="text-[#E2E8F0] font-medium leading-snug">
              {deepSeriesComparison.summaryLine}
            </span>
          </div>
          <span className="font-mono text-[12px] text-[#94A3B8] tabular-nums shrink-0">
            G3–5: {ourTeam.team_name} {deepSeriesComparison.ours.g35WrPct ?? "—"}% (n={deepSeriesComparison.ours.g35Games}) vs{" "}
            {oppTeam.team_name} {deepSeriesComparison.opp.g35WrPct ?? "—"}% (n={deepSeriesComparison.opp.g35Games})
          </span>
        </div>
      )}

      {/* Multi-Branch Scenario Tree Drawer (A / B / C) — Hidden at 0/20 until toggled */}
      {branchDrawerOpen && (
        <ScenarioBranchDrawer
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          branches={branches}
          branchNames={branchNames}
          onChangeBranchName={handleChangeBranchName}
          onSaveBranch={handleSaveBranch}
          onLoadBranch={handleLoadBranch}
          onDeleteBranch={handleDeleteBranch}
          compareLeft={compareLeft}
          compareRight={compareRight}
          onChangeCompareLeft={handleChangeCompareLeft}
          onChangeCompareRight={handleChangeCompareRight}
          liveBoard={liveBoardSummary}
          schedule={schedule}
          onClose={handleCloseBranchDrawer}
          model={model}
          locale={locale}
        />
      )}
      </div>
  );
}
