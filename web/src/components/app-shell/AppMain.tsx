"use client";

import {
  adoptSavedSeries, forgetSavedSeries,
  hasStarted
} from "@/lib/session-store";
import { metaWindowLabel } from "@/lib/meta-window";
import dynamic from "next/dynamic";
import {
  Compass,
  FileText,
  Film, Layers, TrendingUp,
  UserCheck
} from "lucide-react";
import { toast } from "sonner";
import { DraftCockpitView } from "../DraftCockpitView";
import { PanelErrorBoundary } from "../PanelErrorBoundary";
import { PrepBrief } from "../PrepBrief";
import { ResumeSeriesBar } from "../ResumeSeriesBar";
import { RosterBasisBar } from "../RosterBasisBar";
import { StageReveal } from "../TacticalPrimitives";
import {
  getRelevantCoachNotes
} from "@/lib/coach-notes";
import {
  downloadTextFile, getTeamScrimIntel, serializeCoachPack, type PoolTierOverrideMap
} from "@/lib/pro-coach";
import {
  rosterNotes
} from "@/lib/roster/season-roster";
import { t } from "@/lib/i18n";
import { type DriftAppVm } from "./useDriftApp";

function WorkspaceSkeleton() {
  return (
    <div className="space-y-4 py-2" aria-busy="true" aria-label="Loading workspace">
      <div className="bento-card rounded-2xl p-6 space-y-3">
        <div className="h-4 w-40 rounded bg-[#E2E5EC]/75 animate-pulse" />
        <div className="h-8 w-80 max-w-full rounded bg-[#E2E5EC]/75 animate-pulse" />
        <div className="h-3 w-64 max-w-full rounded bg-[#E2E5EC]/60 animate-pulse" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bento-card h-36 rounded-2xl animate-pulse" />
        <div className="bento-card h-36 rounded-2xl animate-pulse" />
        <div className="bento-card h-36 rounded-2xl animate-pulse" />
      </div>
    </div>
  );
}

const Bo5SeriesPlanner = dynamic(
  () => import("../Bo5SeriesPlanner").then((m) => m.Bo5SeriesPlanner),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);

const MatchupPoolMatrixView = dynamic(
  () => import("../MatchupPoolMatrixView").then((m) => m.MatchupPoolMatrixView),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);

const PlayerIntelligenceView = dynamic(
  () => import("../PlayerIntelligenceView").then((m) => m.PlayerIntelligenceView),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);

const ProofLab = dynamic(
  () => import("../ProofLab").then((m) => m.ProofLab),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);

const ScoutingWorkspace = dynamic(
  () => import("../ScoutingWorkspace").then((m) => m.ScoutingWorkspace),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);

export function AppMain({ vm }: { vm: DriftAppVm }) {
  const {
    isFullStage,
    ourTeam,
    oppTeam,
    effectiveRosterSeason,
    activeReplayGame,
    ourLineup,
    teamsIndex,
    oppLineupBase,
    handleChangeRosterSeason,
    resumable,
    actions,
    burnedFearless,
    teamNameOf,
    liveSessionHydratedRef,
    setResumable,
    isPrepHub,
    locale,
    workspace,
    navigateWorkspace,
    handleOpenPatchIntel,
    patchIntel,
    handleOpenFilmRoom,
    effectiveOurLineup,
    oppLineup,
    shownBo5Plans,
    shownBo3Plans,
    playerChampOverrides,
    setPlayerDrawerTarget,
    setGlobalSwitcherSide,
    handleSelectOurTeam,
    handleSelectOppTeam,
    handleSelectMatchupPair,
    handleSwapTeams,
    handleLostGameOneExample,
    liveSeriesFormat,
    handleChangeLiveSeriesFormat,
    setScoutingSliceFocus,
    handleInspectEvidence,
    handleLoadShowcaseGame,
    setActiveReplayGame,
    setReplayAuditOpen,
    setActions,
    setAutoOpponent,
    setWhiteboardOpen,
    coachNotes,
    handleAddCoachNote,
    handleDeleteCoachNote,
    scrimIntel,
    handleAddScrimIntel,
    handleAddScrimIntelBatch,
    handleDeleteScrimIntel,
    showcaseSeries,
    model,
    poolOverrides,
    handleSetPoolOverride,
    handleClearMatchupPoolOverrides,
    validationReport,
    teamCache,
    fetchTeamIfNeeded,
    setMethodologyOpen,
    seasonTeamsIndex,
    ourSeasonLineup,
    oppSeasonLineup,
    handleSwapSub,
    loadingTeamId,
    scoutingSliceFocus,
    filmMatches,
    filmMode,
    ensureFilmLoaded,
    playerLabFocus,
    activeOurPracticeAdditions,
    handleAddPracticeChamps,
    handleRemovePracticeChamp,
    handleClearPracticeChamps,
    activeOurVetoedPracticeKeys,
    handleVetoPracticeChamp,
    handleClearVetoedPractice,
    handleChangeBo3Plans,
    handleChangeBo5Plans,
    stageRules,
    bo3FillStrategy,
    bo5FillStrategy,
    setBo3FillStrategy,
    setBo5FillStrategy,
    coachSeries,
    seriesProgress,
    handleLaunchFromPlanner,
    completedSeriesGames,
    inspectedDraftGame,
    setInspectedDraftGame,
    gameNumber,
    seriesScore,
    ourMapSide,
    chooseOurMapSide,
    ourIsFirstPick,
    chooseOurFirstPick,
    schedule,
    draftUndoStack,
    setDraftUndoStack,
    draftRedoStack,
    setDraftRedoStack,
    draftCoachFocus,
    setDraftCoachFocus,
    draftAiRankMode,
    setDraftAiRankMode,
    ourRoleOverrides,
    setOurRoleOverrides,
    oppRoleOverrides,
    setOppRoleOverrides,
    priorSeriesBans,
    handleCompleteGame,
    handleResetGame,
    handleResetSeries,
    handleTryGame3Fearless,
    openTransition,
    handleTransitionOpened,
    handleCloseReplay,
    replayAuditOpen,
    autoOpponent,
    activeBlueprint,
    activeBlueprintFormat,
    setActiveBlueprint,
    draftBranches,
    setDraftBranches,
    draftBranchNames,
    setDraftBranchNames,
    comfortSlider,
    setComfortSlider,
    top5Pct,
    winLogLoss,
    eloSideLogLoss,
  } = vm;
  return (
      <main
            className={`mx-auto w-full flex-1 ${
              isFullStage
                ? "max-w-[1560px] px-3.5 sm:px-5 lg:px-6 py-2"
                : "max-w-[1400px] px-4 sm:px-6 lg:px-8 py-3"
            }`}
          >
            <RosterBasisBar
              ourTeam={ourTeam}
              oppTeam={oppTeam}
              season={effectiveRosterSeason}
              replayActive={activeReplayGame !== null}
              ourNotes={rosterNotes(ourTeam, effectiveRosterSeason, ourLineup, teamsIndex.players_directory)}
              oppNotes={rosterNotes(oppTeam, effectiveRosterSeason, oppLineupBase, teamsIndex.players_directory)}
              onChangeSeason={handleChangeRosterSeason}
            />

            {resumable && !hasStarted({ acts: actions, burn: burnedFearless }) && !activeReplayGame && (
              <div className="mb-2">
                <ResumeSeriesBar
                  saved={resumable}
                  ourName={teamNameOf(resumable.live.key.split(":")[0])}
                  oppName={teamNameOf(resumable.live.key.split(":")[1])}
                  onContinue={() => {
                    const [our, opp] = resumable.live.key.split(":");
                    liveSessionHydratedRef.current = false;
                    adoptSavedSeries(resumable);
                    window.location.assign(`/?ws=draft&our=${our}&opp=${opp}`);
                  }}
                  onDismiss={() => {
                    forgetSavedSeries(resumable);
                    setResumable(null);
                  }}
                />
              </div>
            )}

            {/* Quiet Hairline Prep & Research Sub-Navigation (zero heavy box chrome so eye hits Hero + 5 Cards first) */}
            {isPrepHub && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E5EC] pb-2 max-w-full">
                <div
                  role="tablist"
                  aria-label={t(locale, "nav_prep")}
                  className="flex max-w-full flex-wrap items-center gap-1"
                >
                  {(
                    [
                      ["prep", t(locale, "prep_tab_brief"), FileText],
                      ["pool", t(locale, "prep_tab_pool"), Layers],
                      ["scouting", t(locale, "prep_tab_scouting"), Compass],
                      ["players", t(locale, "prep_tab_players"), UserCheck],
                    ] as const
                  ).map(([tabId, label, Icon]) => {
                    const active = workspace === tabId;
                    return (
                      <button
                        key={tabId}
                        id={`prep-tab-${tabId}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-controls={`prep-panel-${tabId}`}
                        onClick={() => navigateWorkspace(tabId)}
                        className={`tactical-btn shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                          active
                            ? "bg-[#0E1014] text-white font-semibold"
                            : "text-[#64748B] hover:bg-[#E2E5EC]/60 hover:text-[#0F172A]"
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active ? "text-white" : "text-[#94A3B8]"
                          }`}
                        />
                        <span className="whitespace-nowrap">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                    }
                    title={`Browse all 28 LoL patches & tournaments (latest GRID match patch: ${patchIntel.latest_patch})`}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-[#475569] hover:bg-[#E2E5EC]/60 hover:text-[#0F172A] cursor-pointer"
                  >
                    <TrendingUp className="h-3.5 w-3.5 text-[#1D4ED8]" />
                    <span>{t(locale, "prep_tab_patch")}</span>
                    <span className="font-mono text-[12px] text-[#1D4ED8]">
                      {patchIntel.latest_patch}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenFilmRoom({})}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-[#475569] hover:bg-[#E2E5EC]/60 hover:text-[#0F172A] cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5 text-[#6D28D9]" />
                    <span>{t(locale, "prep_tab_film")}</span>
                  </button>
                </div>
              </div>
            )}

            <StageReveal transitionKey={workspace}>
            <PanelErrorBoundary
              panelName={workspace.toUpperCase()}
              resetKey={`${workspace}:${ourTeam.team_id}:${oppTeam.team_id}`}
            >
            <div
              id={isPrepHub ? `prep-panel-${workspace}` : undefined}
              role={isPrepHub ? "tabpanel" : undefined}
              aria-labelledby={isPrepHub ? `prep-tab-${workspace}` : undefined}
            >
            {workspace === "prep" && (
              <PrepBrief
                teamsIndex={teamsIndex}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                bo5Plans={shownBo5Plans}
                bo3Plans={shownBo3Plans}
                playerOverrides={playerChampOverrides}
                onOpenPlayerPool={(side, role) => setPlayerDrawerTarget({ side, role })}
                onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSelectMatchupPair={handleSelectMatchupPair}
                onSwapTeams={handleSwapTeams}
                onLostGameOneExample={handleLostGameOneExample}
                matchFormat={liveSeriesFormat}
                onChangeMatchFormat={handleChangeLiveSeriesFormat}
                onNavigate={navigateWorkspace}
                onDrillDown={({ workspace: targetWs, subTab, scenario, focusSide }) => {
                  if (targetWs === "scouting" && (subTab || scenario || focusSide)) {
                    setScoutingSliceFocus({ subTab, scenario, focusSide, nonce: Date.now() });
                  }
                  navigateWorkspace(targetWs);
                }}
                onInspectEvidence={handleInspectEvidence}
                onOpenPatchIntel={handleOpenPatchIntel}
                onOpenFilmRoom={handleOpenFilmRoom}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                onStartAiSparring={() => {
                  setActiveReplayGame(null);
                  setReplayAuditOpen(false);
                  setActions(Array(20).fill(""));
                  setAutoOpponent(true);
                  navigateWorkspace("draft");
                }}
                onPrintStageSheet={() => setWhiteboardOpen(true)}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
                scrimIntel={scrimIntel}
                onAddScrimIntel={handleAddScrimIntel}
                onAddScrimIntelBatch={handleAddScrimIntelBatch}
                onDeleteScrimIntel={handleDeleteScrimIntel}
                showcaseSeries={showcaseSeries}
                patchIntel={patchIntel}
                model={model}
                locale={locale}
              />
            )}

            {workspace === "pool" && (
              <MatchupPoolMatrixView
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                scrimIntel={scrimIntel}
                poolOverrides={poolOverrides}
                onSetPoolOverride={handleSetPoolOverride}
                onClearMatchupOverrides={handleClearMatchupPoolOverrides}
                onOpenFilmRoom={handleOpenFilmRoom}
                onNavigateDraft={() => navigateWorkspace("draft")}
                model={model}
                locale={locale}
              />
            )}

            {workspace === "proof" && (
              <ProofLab
                validationReport={validationReport}
                empirical2026={teamsIndex.empirical_2026_first_selection}
                model={model}
                showcaseSeries={showcaseSeries}
                teamCache={teamCache}
                onFetchTeam={fetchTeamIfNeeded}
                onOpenMethodologyDrawer={() => setMethodologyOpen(true)}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                locale={locale}
              />
            )}

            {workspace === "scouting" && (
              <ScoutingWorkspace
                gameOneSelection={shownBo5Plans[0]}
                rosterSeason={effectiveRosterSeason}
                teamsIndex={seasonTeamsIndex}
                ourSeasonLineup={ourSeasonLineup}
                oppSeasonLineup={oppSeasonLineup}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                onSwapSub={handleSwapSub}
                model={model}
                locale={locale}
                onInspectEvidence={handleInspectEvidence}
                onOpenFilmRoom={handleOpenFilmRoom}
                onNavigatePlayers={() => navigateWorkspace("players")}
                onNavigateCockpit={() => navigateWorkspace("draft")}
                onNavigatePlanner={() => navigateWorkspace("plan")}
                onSelectOpponentAndPlan={async (targetOppId) => {
                  await handleSelectOppTeam(targetOppId);
                  if (liveSeriesFormat === "bo1") handleChangeLiveSeriesFormat("bo5");
                  navigateWorkspace("plan", { opp: targetOppId });
                }}
                loadingTeamId={loadingTeamId}
                externalSlice={scoutingSliceFocus}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
              />
            )}

            {workspace === "players" && (
              <PlayerIntelligenceView
                teamsIndex={teamsIndex}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                onFetchTeam={fetchTeamIfNeeded}
                model={model}
                locale={locale}
                onInspectEvidence={handleInspectEvidence}
                onOpenFilmRoom={handleOpenFilmRoom}
                onOpenPatchIntel={handleOpenPatchIntel}
                filmMatches={filmMatches}
                filmMode={filmMode}
                onEnsureFilmLoaded={ensureFilmLoaded}
                externalFocus={playerLabFocus}
              />
            )}

            {(workspace === "bo3" || workspace === "plan" || workspace === "practice") && (
              <Bo5SeriesPlanner
                rosterSeason={effectiveRosterSeason}
                format={liveSeriesFormat === "bo3" ? "bo3" : "bo5"}
                matchFormat={liveSeriesFormat}
                onSwitchFormat={(nextFmt) => handleChangeLiveSeriesFormat(nextFmt)}
                onSwitchMatchFormat={handleChangeLiveSeriesFormat}
                initialView={workspace === "practice" ? "sim" : "budget"}
                practiceMode={workspace === "practice"}
                teamsList={teamsIndex.teams}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                practiceAdditions={activeOurPracticeAdditions}
                onAddPracticeChamps={(items) => handleAddPracticeChamps(ourTeam.team_id, items)}
                onRemovePracticeChamp={(r, ch) => handleRemovePracticeChamp(ourTeam.team_id, r, ch)}
                onClearPracticeChamps={() => handleClearPracticeChamps(ourTeam.team_id)}
                vetoedPracticeKeys={activeOurVetoedPracticeKeys}
                onVetoPracticeChamp={handleVetoPracticeChamp}
                onClearVetoedPractice={handleClearVetoedPractice}
                onOpenPlayerPool={(side, role) => setPlayerDrawerTarget({ side, role })}
                teamsIndex={teamsIndex}
                onSelectOpponentAndPlan={async (targetOppId) => {
                  await handleSelectOppTeam(targetOppId);
                  if (liveSeriesFormat === "bo1") handleChangeLiveSeriesFormat("bo5");
                  navigateWorkspace("plan", { opp: targetOppId });
                }}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                plans={liveSeriesFormat === "bo3" ? shownBo3Plans : shownBo5Plans}
                onChangePlans={liveSeriesFormat === "bo3" ? handleChangeBo3Plans : handleChangeBo5Plans}
                onExportCoachPack={() => {
                  const exportFormat = liveSeriesFormat === "bo3" ? "bo3" : "bo5";
                  const matchupPrefixes = [`${ourTeam.team_id}:`, `${oppTeam.team_id}:`];
                  const scopedPoolEntries = Object.entries(poolOverrides).filter(([k]) =>
                    matchupPrefixes.some((p) => k.startsWith(p))
                  );
                  const scopedPoolOverrides =
                    scopedPoolEntries.length > 0
                      ? (Object.fromEntries(scopedPoolEntries) as PoolTierOverrideMap)
                      : undefined;
                  const relevantNotes = getRelevantCoachNotes(coachNotes, {
                    ourTeamName: ourTeam.team_name,
                    oppTeamName: oppTeam.team_name,
                    playerNames: [
                      ...Object.values(effectiveOurLineup).map((p) => p.player_name),
                      ...Object.values(oppLineup).map((p) => p.player_name),
                    ],
                    champions: actions.filter(Boolean),
                    includeAllChampions: true,
                  });
                  const matchupRules = stageRules.filter(
                    (r) => r.teamId === oppTeam.team_id
                  );
                  const json = serializeCoachPack({
                    ourTeamId: ourTeam.team_id,
                    ourTeamName: ourTeam.team_name,
                    oppTeamId: oppTeam.team_id,
                    oppTeamName: oppTeam.team_name,
                    format: exportFormat,
                    bo5Plans: shownBo5Plans,
                    ...(shownBo3Plans.length === 3 ? { bo3Plans: shownBo3Plans } : {}),
                    scrimIntel: getTeamScrimIntel(scrimIntel, oppTeam.team_id),
                    coachNotes: relevantNotes,
                    stageRules: matchupRules,
                    poolOverrides: scopedPoolOverrides,
                  });
                  const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-")
                    .replace(/^-|-$/g, "");
                  downloadTextFile(
                    json,
                    `d-rift-coach-pack-${slug}.drift.json`,
                    "application/json;charset=utf-8;"
                  );
                  toast.success(
                    `Exported ${exportFormat === "bo3" ? "Bo3" : "Bo5"} Coach Pack (.drift.json) with notes, scrims & overrides.`,
                    { id: "bo5-drift-json", duration: 2400 }
                  );
                }}
                activeFillStrategy={liveSeriesFormat === "bo3" ? bo3FillStrategy : bo5FillStrategy}
                onChangeFillStrategy={liveSeriesFormat === "bo3" ? setBo3FillStrategy : setBo5FillStrategy}
                liveGameNumber={coachSeries.gameNumber}
                liveSeriesFormat={liveSeriesFormat === "bo1" ? "bo3" : liveSeriesFormat}
                liveBurnedCount={coachSeries.burnedFearless.length}
                seriesProgress={seriesProgress}
                model={model}
                locale={locale}
                onLaunchGameInCockpit={handleLaunchFromPlanner}
              />
            )}

            {workspace === "draft" && (
              <DraftCockpitView
                teamsList={teamsIndex.teams}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
                onOpenFilmRoom={handleOpenFilmRoom}
                onOpenPlayerPool={(side, role) => setPlayerDrawerTarget({ side, role })}
                onPrintStageSheet={() => setWhiteboardOpen(true)}
                completedGames={completedSeriesGames}
                inspectedGameNumber={inspectedDraftGame}
                onSelectGameTab={setInspectedDraftGame}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                gameNumber={gameNumber}
                seriesFormat={liveSeriesFormat}
                onChangeSeriesFormat={handleChangeLiveSeriesFormat}
                seriesScore={seriesScore}
                ourMapSide={ourMapSide}
                setOurMapSide={chooseOurMapSide}
                ourIsFirstPick={ourIsFirstPick}
                setOurIsFirstPick={chooseOurFirstPick}
                schedule={schedule}
                actions={actions}
                setActions={setActions}
                undoStack={draftUndoStack}
                setUndoStack={setDraftUndoStack}
                redoStack={draftRedoStack}
                setRedoStack={setDraftRedoStack}
                coachFocus={draftCoachFocus}
                setCoachFocus={setDraftCoachFocus}
                aiRankMode={draftAiRankMode}
                setAiRankMode={setDraftAiRankMode}
                ourRoleOverrides={ourRoleOverrides}
                setOurRoleOverrides={setOurRoleOverrides}
                oppRoleOverrides={oppRoleOverrides}
                setOppRoleOverrides={setOppRoleOverrides}
                burnedFearless={burnedFearless}
                priorSeriesBans={priorSeriesBans}
                onCompleteGame={handleCompleteGame}
                onResetGame={handleResetGame}
                onResetSeries={handleResetSeries}
                onTryGame3Fearless={handleTryGame3Fearless}
                openTransition={openTransition}
                onTransitionOpened={handleTransitionOpened}
                seriesPlans={liveSeriesFormat === "bo3" ? shownBo3Plans : shownBo5Plans}
                seriesFillStrategy={liveSeriesFormat === "bo3" ? bo3FillStrategy : bo5FillStrategy}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                activeReplayGame={activeReplayGame}
                onCloseReplay={handleCloseReplay}
                initialAuditOpen={replayAuditOpen}
                autoOpponent={autoOpponent}
                onToggleAutoOpponent={setAutoOpponent}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
                scrimIntel={scrimIntel}
                onAddScrimIntel={handleAddScrimIntel}
                onAddScrimIntelBatch={handleAddScrimIntelBatch}
                onDeleteScrimIntel={handleDeleteScrimIntel}
                activeBlueprint={activeBlueprint}
                activeBlueprintFormat={activeBlueprintFormat}
                onPinBlueprint={(bp) => setActiveBlueprint(bp)}
                onClearBlueprint={() => setActiveBlueprint(null)}
                branches={draftBranches}
                onChangeBranches={setDraftBranches}
                branchNames={draftBranchNames}
                onChangeBranchNames={setDraftBranchNames}
                showcaseSeries={showcaseSeries}
                comfortSlider={comfortSlider}
                setComfortSlider={setComfortSlider}
                model={model}
                validation={validationReport}
                empirical2026={teamsIndex.empirical_2026_first_selection}
                top5Pct={top5Pct}
                winLogLoss={winLogLoss}
                eloSideLogLoss={eloSideLogLoss}
                metaWindow={metaWindowLabel(teamsIndex)}
                locale={locale}
              />
            )}
            </div>
            </PanelErrorBoundary>
            </StageReveal>
          </main>
  );
}
