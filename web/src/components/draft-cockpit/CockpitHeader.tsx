"use client";

import { Scoreboard } from "../cockpit/Scoreboard";
import { StageFocusBar } from "../cockpit/StageFocusBar";
import { pickOrderEvidence } from "@/lib/coach/side-advice";
import { type DraftCockpitVm } from "./useDraftCockpit";

export function CockpitHeader({ vm }: { vm: DraftCockpitVm }) {
  const {
    stageFocus,
    ourTeam,
    oppTeam,
    ourMapSide,
    gameNumber,
    filledCount,
    activeSlot,
    isOurTurn,
    isDraftComplete,
    draftEdge,
    activeIdx,
    clockResetNonce,
    clockStateRef,
    undoStack,
    handleUndo,
    setStageFocus,
    inspectedGameNumber,
    completedGames,
    setOurMapSide,
    ourIsFirstPick,
    handleToggleFirstPickSafe,
    seriesFormat,
    onChangeSeriesFormat,
    seriesScore,
    burnedFearless,
    model,
    empirical2026,
    nextOppSlot,
    oppNextPreview,
    ourPressure,
    oppPressure,
    showcaseSeries,
    onLoadShowcaseGame,
    onOpenTeamPicker,
    onSwapTeams,
    autoOpponent,
    onToggleAutoOpponent,
    scenarioBarOpen,
    setScenarioBarOpen,
    setNotesPanelOpen,
    setScrimPanelOpen,
    setBranchDrawerOpen,
    activeScenarioCount,
    activeReplayGame,
    notesPanelOpen,
    noteTarget,
    setNoteTarget,
    relevantCoachNotes,
    scrimPanelOpen,
    onAddScrimIntel,
    oppScrimIntel,
    onSelectGameTab,
    selectedSlotIdx,
    actions,
    handleClearSelectedSlot,
    redoStack,
    handleRedo,
    handleResetGameWithClock,
    onResetSeries,
    onTryGame3Fearless,
    savedBranchCount,
    branchDrawerOpen,
    top5Pct,
    oppNextCalibration,
    winLogLoss,
    eloSideLogLoss,
    locale,
  } = vm;
  return (
    <>
      {stageFocus ? (
        <StageFocusBar
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          ourMapSide={ourMapSide}
          gameNumber={gameNumber}
          filledCount={filledCount}
          activeSlot={activeSlot}
          isOurTurn={isOurTurn}
          isDraftComplete={isDraftComplete}
          draftEdge={draftEdge}
          clockResetKey={`${activeIdx}:${gameNumber}:${ourTeam.team_id}:${oppTeam.team_id}`}
          clockResetNonce={clockResetNonce}
          clockStateRef={clockStateRef}
          canUndo={filledCount > 0 || undoStack.length > 0}
          onUndo={handleUndo}
          onExit={() => setStageFocus(false)}
        />
      ) : (
      <Scoreboard
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        ourMapSide={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].ourMapSide
            : ourMapSide
        }
        setOurMapSide={setOurMapSide}
        ourIsFirstPick={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].ourIsFirstPick
            : ourIsFirstPick
        }
        setOurIsFirstPick={handleToggleFirstPickSafe}
        gameNumber={inspectedGameNumber ?? gameNumber}
        seriesFormat={seriesFormat}
        onChangeSeriesFormat={onChangeSeriesFormat}
        seriesScore={seriesScore}
        filledCount={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].actions.filter(Boolean).length
            : filledCount
        }
        burnedFearless={burnedFearless}
        draftEdge={draftEdge}
        pickOrderNote={pickOrderEvidence(model, empirical2026)}
        oppNextSlot={nextOppSlot}
        oppNextMoves={oppNextPreview}
        ourPressure={ourPressure}
        oppPressure={oppPressure}
        showcaseSeries={showcaseSeries}
        onLoadShowcaseGame={onLoadShowcaseGame}
        onOpenTeamPicker={onOpenTeamPicker}
        onSwapTeams={onSwapTeams}
        autoOpponent={autoOpponent}
        onToggleAutoOpponent={onToggleAutoOpponent}
        scenarioBarOpen={scenarioBarOpen}
        onToggleScenarioBar={() => {
          setScenarioBarOpen((v) => {
            const next = !v;
            if (next) {
              setNotesPanelOpen(false);
              setScrimPanelOpen(false);
              setBranchDrawerOpen(false);
            }
            return next;
          });
        }}
        activeScenarioCount={activeScenarioCount}
        activeReplayActive={Boolean(activeReplayGame)}
        notesPanelOpen={notesPanelOpen}
        onToggleNotesPanel={() => {
          setNotesPanelOpen((v) => {
            const next = !v;
            if (next) {
              setScenarioBarOpen(false);
              setScrimPanelOpen(false);
              setBranchDrawerOpen(false);
            }
            return next;
          });
          if (!noteTarget) setNoteTarget(oppTeam.team_name);
        }}
        relevantNotesCount={relevantCoachNotes.length}
        scrimPanelOpen={scrimPanelOpen}
        onToggleScrimPanel={
          onAddScrimIntel
            ? () => {
                setScrimPanelOpen((v) => {
                  const next = !v;
                  if (next) {
                    setScenarioBarOpen(false);
                    setNotesPanelOpen(false);
                    setBranchDrawerOpen(false);
                  }
                  return next;
                });
              }
            : undefined
        }
        scrimIntelCount={oppScrimIntel.length}
        clockResetKey={`${activeIdx}:${gameNumber}:${ourTeam.team_id}:${oppTeam.team_id}`}
        clockResetNonce={clockResetNonce}
        clockStateRef={clockStateRef}
        onEnterStageFocus={() => {
          // Focus is for the live game, so leave any past-game inspection first.
          onSelectGameTab?.(null);
          setStageFocus(true);
          window.scrollTo({ top: 0 });
        }}
        isDraftComplete={isDraftComplete}
        selectedSlotChamp={selectedSlotIdx !== null && actions[selectedSlotIdx] ? actions[selectedSlotIdx] : null}
        onClearSelectedSlot={handleClearSelectedSlot}
        canUndo={filledCount > 0 || undoStack.length > 0}
        onUndo={handleUndo}
        canRedo={redoStack.length > 0}
        onRedo={handleRedo}
        onResetGame={handleResetGameWithClock}
        onResetSeries={onResetSeries}
        onTryGame3Fearless={onTryGame3Fearless}
        savedBranchCount={savedBranchCount}
        branchDrawerOpen={branchDrawerOpen}
        onToggleBranchDrawer={() => {
          setBranchDrawerOpen((v) => {
            const next = !v;
            if (next) {
              setScenarioBarOpen(false);
              setNotesPanelOpen(false);
              setScrimPanelOpen(false);
            }
            return next;
          });
        }}
        top5Pct={top5Pct}
        oppNextCalibration={oppNextCalibration}
        winLogLoss={winLogLoss}
        eloSideLogLoss={eloSideLogLoss}
        model={model}
        locale={locale}
      />
      )}
    </>
  );
}
