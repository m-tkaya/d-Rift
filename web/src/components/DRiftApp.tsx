"use client";

import { MotionConfig } from "motion/react";
import {
  Keyboard, ShieldCheck
} from "lucide-react";
import { Toaster, toast } from "sonner";
import { TopCommandBar } from "./TopCommandBar";
import { PrintableStageSheet } from "./PrintableStageSheet";
import {
  getRelevantCoachNotes
} from "@/lib/coach-notes";
import {
  getTeamScrimIntel
} from "@/lib/pro-coach";
import { fmtInt, t } from "@/lib/i18n";
import { AppMain } from "./app-shell/AppMain";
import { AppOverlays } from "./app-shell/AppOverlays";
import { useDriftApp, type DRiftAppProps } from "./app-shell/useDriftApp";

export function DRiftApp(props: DRiftAppProps) {
  const vm = useDriftApp(props);
  const {
    loadingTeamId,
    isDark,
    isFullStage,
    ourTeam,
    oppTeam,
    workspace,
    isPrepHub,
    liveSeriesFormat,
    patchIntel,
    top5Pct,
    theme,
    toolsMenuOpen,
    showTourInvite,
    locale,
    navigateWorkspace,
    setGlobalSwitcherSide,
    handleSwapTeams,
    handleChangeLiveSeriesFormat,
    handleOpenCommandSearch,
    handleToggleTheme,
    setToolsMenuOpen,
    handleStartTour,
    setWhiteboardOpen,
    setPrintReady,
    handleShareLink,
    setMethodologyOpen,
    setShortcutsOpen,
    validationReport,
    stageSheetData,
    model,
    effectiveOurLineup,
    oppLineup,
    gameNumber,
    ourMapSide,
    ourIsFirstPick,
    burnedFearless,
    scrimIntel,
    coachNotes,
    ourLineup,
  } = vm;
  return (
    <MotionConfig reducedMotion="user">
      {/* Global Cloud9 Azure Top Loading Shimmer Bar */}
      {loadingTeamId && (
        <div className="fixed inset-x-0 top-0 z-50 h-[2.5px] overflow-hidden bg-[#0284C7]/20 print:hidden">
          <div className="loading-shimmer-bar h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-[#0284C7] to-transparent" />
        </div>
      )}

      <div
        className={`${
          isDark
            ? `obsidian-dark-scope ${isFullStage ? "broadcast-arena-canvas" : "editorial-canvas"} text-[#F4F6FB]`
            : `studio-light-scope ${isFullStage ? "broadcast-arena-canvas" : "editorial-canvas"} text-[#0B0F17]`
        } min-h-screen flex flex-col overflow-x-clip print:hidden`}
      >
        {/* ================= CLOUD9 EDITORIAL STUDIO TOP NAVIGATION BAR ================= */}
        <TopCommandBar
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          workspace={workspace}
          isPrepHub={isPrepHub}
          liveSeriesFormat={liveSeriesFormat}
          latestPatch={patchIntel.latest_patch}
          top5Pct={top5Pct}
          theme={theme}
          toolsMenuOpen={toolsMenuOpen}
          showTourInvite={showTourInvite}
          locale={locale}
          onNavigateWorkspace={navigateWorkspace}
          onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
          onSwapTeams={handleSwapTeams}
          onChangeFormat={handleChangeLiveSeriesFormat}
          onOpenCommandSearch={handleOpenCommandSearch}
          onJumpJetBrainsIde={() => {
            const alreadyOnProof = workspace === "proof";
            if (!alreadyOnProof) navigateWorkspace("proof");
            const scrollToCompanion = (attemptsLeft: number) => {
              const el = document.getElementById("proof-jetbrains-companion");
              if (el && el.getBoundingClientRect().height > 40) {
                el.scrollIntoView({ behavior: alreadyOnProof ? "smooth" : "auto", block: "start" });
                el.classList.add("ring-2", "ring-[#0284C7]");
                window.setTimeout(() => el.classList.remove("ring-2", "ring-[#0284C7]"), 1400);
                if (!alreadyOnProof) {
                  window.setTimeout(() => {
                    document
                      .getElementById("proof-jetbrains-companion")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }, 260);
                } else {
                  toast.info("Jumped to 3-Way Exact Parity & JetBrains IDE Companion", {
                    id: "ide-mcp-jump",
                    duration: 1800,
                  });
                }
              } else if (attemptsLeft > 0) {
                window.setTimeout(() => scrollToCompanion(attemptsLeft - 1), 60);
              }
            };
            window.setTimeout(() => scrollToCompanion(24), alreadyOnProof ? 20 : 80);
          }}
          onToggleTheme={handleToggleTheme}
          onSetToolsMenuOpen={setToolsMenuOpen}
          onStartTour={handleStartTour}
          onOpenWhiteboard={() => setWhiteboardOpen(true)}
          onPrintA4={() => {
            setPrintReady(true);
            window.setTimeout(() => window.print(), 140);
          }}
          onShareLink={handleShareLink}
          onOpenMethodology={() => setMethodologyOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />

        {/* ================= MAIN STUDIO LIGHT WORKSPACE ================= */}
        <div className="flex-1 flex flex-col min-w-0">
          <AppMain vm={vm} />

          {/* Clean Compliance Footer */}
          <footer className="border-t border-[#E2E5EC] bg-white py-6 mt-10">
            <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-5 sm:px-8 lg:px-10 text-[12px] text-[#64748B]">
              <div className="max-w-3xl space-y-1.5">
                <p className="leading-relaxed">{t(locale, "legal_footer")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <Keyboard className="h-3.5 w-3.5 text-[#1D4ED8]" />
                  <span>{t(locale, "shortcuts_btn")}</span>
                  <kbd className="rounded bg-[#EEF0F4] border border-[#D8DCE6] px-1.5 py-0.5 font-mono text-[12px] text-[#334155]">
                    ?
                  </kbd>
                </button>
                <a
                  href="https://github.com/m-tkaya/d-Rift"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A]"
                >
                  <span>GitHub (MIT)</span>
                </a>
                <a
                  href="https://github.com/m-tkaya/d-Rift/tree/main/jetbrains-plugin"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A]"
                >
                  <span>JetBrains Plugin &amp; MCP</span>
                </a>
                <button
                  type="button"
                  onClick={() => setMethodologyOpen(true)}
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" />
                  {t(locale, "nav_methodology")} · {fmtInt(validationReport.hygiene.valid_finished_games, locale)}{" "}
                  GRID games
                </button>
              </div>
            </div>
          </footer>
        </div>

      {/* Global Omni-Search Command Palette (Teams, Players, Champions, Tournaments & 1,697 Matches — Ctrl+K) */}
      <AppOverlays vm={vm} />
      </div>

      {/* Riot-Compliant 1-Page Printable Stage Reference Sheet (mounted lazily when printing/whiteboard open) */}
      {stageSheetData && (
        <PrintableStageSheet
          model={model}
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          ourLineup={effectiveOurLineup}
          oppLineup={oppLineup}
          gameNumber={gameNumber}
          ourMapSide={ourMapSide}
          ourIsFirstPick={ourIsFirstPick}
          isOurTurn={stageSheetData.isOurAct}
          activeSlotType={stageSheetData.activeSlot.type}
          activeSlotLabel={stageSheetData.activeSlot.label}
          burnedFearless={burnedFearless}
          ourPicks={stageSheetData.ourP}
          oppPicks={stageSheetData.oppP}
          ourBans={stageSheetData.ourB}
          oppBans={stageSheetData.oppB}
          topSuggestions={stageSheetData.suggestions}
          duoThreats={stageSheetData.duoThreats}
          rofsMinimax={stageSheetData.rofsMinimax}
          fsAdvice={stageSheetData.fsAdvice}
          macroBullets={stageSheetData.macroBullets}
          draftEdge={stageSheetData.draftEdge}
          scrimIntel={getTeamScrimIntel(scrimIntel, oppTeam.team_id)}
          stageRules={stageSheetData.combinedStageRules}
          winCondition={stageSheetData.winCondition}
          coachNotes={getRelevantCoachNotes(coachNotes, {
            ourTeamName: ourTeam.team_name,
            oppTeamName: oppTeam.team_name,
            playerNames: [
              ...Object.values(ourLineup).map((p) => p.player_name),
              ...Object.values(oppLineup).map((p) => p.player_name),
            ],
            champions: [
              ...stageSheetData.ourP,
              ...stageSheetData.oppP,
              ...stageSheetData.ourB,
              ...stageSheetData.oppB,
            ],
            includeAllChampions: true,
          })}
          locale={locale}
        />
      )}

      <div className="print:hidden">
        <Toaster
          theme={theme}
          // Bottom centre covers neither the side and order controls nor the player tabs.
          position="bottom-center"
          duration={2200}
          closeButton
          visibleToasts={1}
          offset={{ bottom: 20 }}
          mobileOffset={{ bottom: 12, left: 10, right: 10 }}
          toastOptions={{ style: { padding: "8px 12px", fontSize: 12 } }}
          richColors
        />
      </div>
    </MotionConfig>
  );
}
