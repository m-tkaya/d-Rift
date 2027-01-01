"use client";

import dynamic from "next/dynamic";
import {
  sanitizeMatchupPair
} from "@/lib/brief-engine";
import {
  getRelevantCoachNotes
} from "@/lib/coach-notes";
import {
  rosterSwapKey
} from "@/lib/pro-coach";
import { t } from "@/lib/i18n";
import { type DriftAppVm } from "./useDriftApp";

const ChampionFilmRoomModal = dynamic(
  () => import("../ChampionFilmRoomModal").then((m) => m.ChampionFilmRoomModal),
  { ssr: false }
);

const CommandSearchModal = dynamic(
  () => import("../CommandSearchModal").then((m) => m.CommandSearchModal),
  { ssr: false }
);

const EvidenceDrawer = dynamic(
  () => import("../EvidenceDrawer").then((m) => m.EvidenceDrawer),
  { ssr: false }
);

const TeamSwitcherModal = dynamic(
  () => import("../TeamSwitcherModal").then((m) => m.TeamSwitcherModal),
  { ssr: false }
);

const GuidedTour = dynamic(
  () => import("../GuidedTour").then((m) => m.GuidedTour),
  { ssr: false }
);

const KeyboardShortcutsModal = dynamic(
  () => import("../KeyboardShortcutsModal").then((m) => m.KeyboardShortcutsModal),
  { ssr: false }
);

const MethodologyDrawer = dynamic(
  () => import("../MethodologyDrawer").then((m) => m.MethodologyDrawer),
  { ssr: false }
);

const PatchIntelDrawer = dynamic(
  () => import("../PatchIntelDrawer").then((m) => m.PatchIntelDrawer),
  { ssr: false }
);

const StageWhiteboardModal = dynamic(
  () => import("../StageWhiteboardModal").then((m) => m.StageWhiteboardModal),
  { ssr: false }
);

const PlayerPoolDrawer = dynamic(
  () => import("../PlayerPoolDrawer").then((m) => m.PlayerPoolDrawer),
  { ssr: false }
);

export function AppOverlays({ vm }: { vm: DriftAppVm }) {
  const {
    ourTeam,
    oppTeam,
    cmdSearchOpen,
    setCmdSearchOpen,
    seasonTeamsIndex,
    patchIntel,
    model,
    filmMatches,
    filmMode,
    teamCache,
    locale,
    handleSelectOppTeam,
    navigateWorkspace,
    setScoutingSliceFocus,
    handleSelectMatchupPair,
    allTeamIds,
    setPlayerLabFocus,
    handleOpenFilmRoom,
    handleOpenPatchIntel,
    handleSimulateFilmMatch,
    globalSwitcherSide,
    handleSelectOurTeam,
    setGlobalSwitcherSide,
    evidenceSelection,
    setEvidenceSelection,
    filmRoomQuery,
    setFilmRoomQuery,
    effectiveOurLineup,
    oppLineup,
    patchDrawer,
    setPatchDrawer,
    methodologyOpen,
    setMethodologyOpen,
    validationReport,
    teamsIndex,
    tourOpen,
    setTourOpen,
    workspace,
    whiteboardOpen,
    setWhiteboardOpen,
    gameNumber,
    ourMapSide,
    ourIsFirstPick,
    burnedFearless,
    stageSheetData,
    actions,
    lastGameWinner,
    liveSeriesFormat,
    shownBo5Plans,
    shownBo3Plans,
    scrimIntel,
    coachNotes,
    stageRules,
    poolOverrides,
    handleAddStageRule,
    handleDeleteStageRule,
    handleImportCoachPack,
    setPrintReady,
    playerDrawerTarget,
    setPlayerDrawerTarget,
    ourLineup,
    ourSeasonLineup,
    oppSeasonLineup,
    oppLineupBase,
    playerChampOverrides,
    handleSetPlayerChampOverride,
    handleResetPlayerOverrides,
    persistedRosterSwaps,
    handleSwapRosterPlayer,
    fetchTeamIfNeeded,
    handleToggleTargetBanPin,
    handleInspectEvidence,
    schedule,
    shortcutsOpen,
    setShortcutsOpen,
  } = vm;
  return (
    <>
      <CommandSearchModal
        ourTeamId={ourTeam.team_id}
        oppTeamId={oppTeam.team_id}
        open={cmdSearchOpen}
        onClose={() => setCmdSearchOpen(false)}
        teamsIndex={seasonTeamsIndex}
        patchIntel={patchIntel}
        model={model}
        filmMatches={filmMatches}
        filmMode={filmMode}
        teamCache={teamCache}
        locale={locale}
        onSelectTeamScouting={(tid) => {
          void handleSelectOppTeam(tid);
          navigateWorkspace("scouting", { opp: tid });
        }}
        onLaunchTeamAction={(tid, opts) => {
          void (async () => {
            await handleSelectOppTeam(tid);
            setScoutingSliceFocus({
              subTab: opts.subTab,
              scenario: opts.scenario,
              nonce: Date.now(),
            });
            navigateWorkspace("scouting", { opp: tid });
          })();
        }}
        onLaunchMatchup={(teamAId, teamBId, target) => {
          void (async () => {
            await handleSelectMatchupPair(teamAId, teamBId);
            const clean = sanitizeMatchupPair(teamAId, teamBId, allTeamIds);
            navigateWorkspace(target, { our: clean.ourId, opp: clean.oppId });
          })();
        }}
        onSelectPlayerProfile={(pl) => {
          setPlayerLabFocus({ type: "player", player: pl, nonce: Date.now() });
          navigateWorkspace("players");
        }}
        onSelectChampionMatrix={(ch) => {
          setPlayerLabFocus({ type: "matrix", champion: ch, nonce: Date.now() });
          navigateWorkspace("players");
        }}
        onOpenFilmRoom={handleOpenFilmRoom}
        onOpenPatchIntel={handleOpenPatchIntel}
        onSimulateMatch={(m) => void handleSimulateFilmMatch(m)}
      />

      {/* Global Searchable 44-Team Picker Modal (Replaces Native <select> Everywhere) */}
      <TeamSwitcherModal
        open={globalSwitcherSide !== null}
        title={
          globalSwitcherSide === "our"
            ? `${t(locale, "team_switcher_title")} — ${t(locale, "our_team")}`
            : `${t(locale, "team_switcher_title")} — ${t(locale, "opponent")}`
        }
        teams={seasonTeamsIndex.teams}
        selectedTeamId={globalSwitcherSide === "our" ? ourTeam.team_id : oppTeam.team_id}
        oppositeTeamId={globalSwitcherSide === "our" ? oppTeam.team_id : ourTeam.team_id}
        onSelect={(tid) =>
          globalSwitcherSide === "our" ? handleSelectOurTeam(tid) : handleSelectOppTeam(tid)
        }
        onClose={() => setGlobalSwitcherSide(null)}
        locale={locale}
      />

      {/* Slide-Over Drawers & Champion Film Room Studio */}
      <EvidenceDrawer
        selection={evidenceSelection}
        model={model}
        locale={locale}
        onClose={() => setEvidenceSelection(null)}
        onOpenFilmRoom={handleOpenFilmRoom}
      />

      <ChampionFilmRoomModal
        query={filmRoomQuery}
        matches={filmMatches}
        filmMode={filmMode}
        model={model}
        patchIntel={patchIntel}
        locale={locale}
        onClose={() => setFilmRoomQuery(null)}
        onUpdateQuery={setFilmRoomQuery}
        onSimulateMatchInCockpit={handleSimulateFilmMatch}
        onOpenPatchIntel={handleOpenPatchIntel}
        fallbackTeamDossier={(() => {
          const tid = filmRoomQuery?.teamId;
          const td =
            (tid ? teamCache[tid] : undefined) ??
            (filmRoomQuery?.teamName
              ? Object.values(teamCache).find(
                  (tItem) =>
                    tItem.team_name.toLowerCase() ===
                    filmRoomQuery.teamName!.toLowerCase()
                )
              : undefined);
          if (!td) return null;
          const activeTeamLineup =
            td.team_id === ourTeam.team_id
              ? effectiveOurLineup
              : td.team_id === oppTeam.team_id
                ? oppLineup
                : td.active_lineup;
          const seenIds = new Set<string>();
          const allPlayers = [
            ...Object.values(activeTeamLineup),
            ...Object.values(td.active_lineup),
            ...(td.substitutes ?? []),
            ...(td.former_players ?? []),
          ].filter((pl) => {
            if (!pl || seenIds.has(pl.player_id)) return false;
            seenIds.add(pl.player_id);
            return true;
          });
          const targetPlayers = filmRoomQuery?.playerId
            ? allPlayers.filter((pl) => pl.player_id === filmRoomQuery.playerId)
            : filmRoomQuery?.playerName
              ? allPlayers.filter(
                  (pl) =>
                    pl.player_name.toLowerCase() ===
                    filmRoomQuery.playerName!.toLowerCase()
                )
              : Object.values(activeTeamLineup);
          const resolvedPlayers =
            targetPlayers.length > 0 ? targetPlayers : Object.values(activeTeamLineup);
          const focusedPlayer =
            (filmRoomQuery?.playerId || filmRoomQuery?.playerName) &&
            targetPlayers.length === 1
              ? targetPlayers[0]
              : null;
          const poolEntries = resolvedPlayers.flatMap((pl) =>
            pl.pool.map((p) => ({
              champion: p.champion,
              playerName: pl.player_name,
              role: pl.role,
              games: p.games,
              wins: p.wins,
              raw_wr: p.raw_wr,
              avg_gd14: p.avg_gd14,
              avg_kda: p.avg_kda,
              blind_p1: p.blind_p1,
              counter_p2: p.counter_p2,
            }))
          );
          return {
            teamName: td.team_name,
            playerName: focusedPlayer?.player_name ?? filmRoomQuery?.playerName,
            teamGames: td.macro.games,
            teamWins: td.macro.wins,
            teamAvgGd14: td.macro.avg_gd14,
            teamAvgDurationSec: td.macro.avg_duration_sec,
            teamAvgControlWards: td.macro.avg_control_wards,
            teamAvgVisionPerMin: td.macro.avg_vision_per_min,
            teamBlueGames: td.macro.blue_side.games,
            teamBlueWins: td.macro.blue_side.wins,
            teamRedGames: td.macro.red_side.games,
            teamRedWins: td.macro.red_side.wins,
            playerSummary: focusedPlayer
              ? {
                  playerName: focusedPlayer.player_name,
                  role: focusedPlayer.role,
                  games: focusedPlayer.games,
                  wins: focusedPlayer.wins,
                  avgGd14: focusedPlayer.avg_gd14,
                  avgKda: focusedPlayer.avg_kda ?? null,
                  avgKills: focusedPlayer.avg_kills ?? null,
                  avgDeaths: focusedPlayer.avg_deaths ?? null,
                  avgAssists: focusedPlayer.avg_assists ?? null,
                  avgCsm: focusedPlayer.avg_cs_per_min ?? null,
                  avgControlWards: focusedPlayer.avg_control_wards ?? null,
                  avgVisionPerMin: focusedPlayer.avg_vision_per_min ?? null,
                }
              : null,
            pool: poolEntries,
          };
        })()}
      />

      <PatchIntelDrawer
        open={patchDrawer.open}
        initialMode={patchDrawer.mode}
        initialPatch={patchDrawer.patch}
        initialTournament={patchDrawer.tournament}
        patchIntel={patchIntel}
        model={model}
        locale={locale}
        onClose={() => setPatchDrawer((prev) => ({ ...prev, open: false }))}
        onOpenFilmRoom={handleOpenFilmRoom}
      />

      <MethodologyDrawer
        open={methodologyOpen}
        onClose={() => setMethodologyOpen(false)}
        validationReport={validationReport}
        empirical2026={teamsIndex.empirical_2026_first_selection}
        model={model}
        locale={locale}
      />

      {/* 6-Step Guided Demo Tour (FR-10 / P0-4) */}
      <GuidedTour
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        workspace={workspace}
        onNavigateWorkspace={navigateWorkspace}
        locale={locale}
      />

      {/* Interactive Coach Whiteboard & Stage Binder Preview (V6.4) */}
      <StageWhiteboardModal
        empirical2026={teamsIndex.empirical_2026_first_selection}
        open={whiteboardOpen}
        onClose={() => setWhiteboardOpen(false)}
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        ourLineup={effectiveOurLineup}
        oppLineup={oppLineup}
        gameNumber={gameNumber}
        ourMapSide={ourMapSide}
        ourIsFirstPick={ourIsFirstPick}
        burnedFearless={new Set(burnedFearless.map((b) => b.champion))}
        objectives={stageSheetData?.objectives}
        bannedChamps={
          stageSheetData
            ? new Set([...stageSheetData.ourB, ...stageSheetData.oppB])
            : new Set(
                [0, 1, 2, 3, 4, 5, 12, 13, 14, 15]
                  .map((idx) => actions[idx])
                  .filter(Boolean)
              )
        }
        rofsSelector={
          gameNumber === 1 || lastGameWinner === null
            ? "us"
            : lastGameWinner === "us"
              ? "opp"
              : "us"
        }
        seriesFormat={liveSeriesFormat === "bo1" ? "bo3" : liveSeriesFormat}
        bo5Plans={shownBo5Plans}
        bo3Plans={shownBo3Plans}
        scrimIntel={scrimIntel}
        coachNotes={getRelevantCoachNotes(coachNotes, {
          ourTeamName: ourTeam.team_name,
          oppTeamName: oppTeam.team_name,
          playerNames: [
            ...Object.values(effectiveOurLineup).map((p) => p.player_name),
            ...Object.values(oppLineup).map((p) => p.player_name),
          ],
          champions: stageSheetData
            ? [
                ...stageSheetData.ourP,
                ...stageSheetData.oppP,
                ...stageSheetData.ourB,
                ...stageSheetData.oppB,
              ]
            : actions.filter(Boolean),
          includeAllChampions: true,
        })}
        stageRules={stageRules}
        poolOverrides={poolOverrides}
        onAddStageRule={handleAddStageRule}
        onDeleteStageRule={handleDeleteStageRule}
        onImportCoachPack={handleImportCoachPack}
        onPrintA4={() => {
          setPrintReady(true);
          setWhiteboardOpen(false);
          window.setTimeout(() => window.print(), 140);
        }}
        model={model}
        locale={locale}
      />

      {/* GRID-Native Player Pool & Roster Control Drawer (Closed by Default — 0 Main-Screen Clutter) */}
      <PlayerPoolDrawer
        open={playerDrawerTarget !== null}
        target={playerDrawerTarget}
        onClose={() => setPlayerDrawerTarget(null)}
        onSelectRole={(role) => setPlayerDrawerTarget((prev) => prev && { ...prev, role })}
        teamsIndex={teamsIndex}
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        baselineOurLineup={ourLineup}
        ourSeasonLineup={ourSeasonLineup}
        oppSeasonLineup={oppSeasonLineup}
        baselineOppLineup={oppLineupBase}
        effectiveOurLineup={effectiveOurLineup}
        effectiveOppLineup={oppLineup}
        playerOverrides={playerChampOverrides}
        onSetPlayerChampOverride={handleSetPlayerChampOverride}
        onResetPlayerOverrides={handleResetPlayerOverrides}
        activeSwap={
          playerDrawerTarget
            ? persistedRosterSwaps[
                rosterSwapKey(
                  playerDrawerTarget.side === "our" ? ourTeam.team_id : oppTeam.team_id,
                  playerDrawerTarget.role
                )
              ] ?? null
            : null
        }
        onSwapRosterPlayer={handleSwapRosterPlayer}
        onFetchTeam={fetchTeamIfNeeded}
        scrimIntel={scrimIntel}
        onToggleTargetBanPin={handleToggleTargetBanPin}
        onInspectEvidence={handleInspectEvidence}
        gameNumber={gameNumber}
        matchFormat={liveSeriesFormat}
        burnedFearless={burnedFearless}
        bannedChamps={
          new Set(
            [0, 1, 2, 3, 4, 5, 12, 13, 14, 15]
              .map((idx) => actions[idx])
              .filter(Boolean)
          )
        }
        allyLockedPicks={
          playerDrawerTarget
            ? schedule
                .map((slot, idx) =>
                  slot.type === "pick" &&
                  slot.teamId ===
                    (playerDrawerTarget.side === "our" ? ourTeam.team_id : oppTeam.team_id)
                    ? actions[idx]
                    : ""
                )
                .filter(Boolean)
            : []
        }
        model={model}
        locale={locale}
      />

      <KeyboardShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        locale={locale}
      />
    </>
  );
}
