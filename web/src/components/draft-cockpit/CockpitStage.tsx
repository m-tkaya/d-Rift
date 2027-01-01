"use client";

import { isPre2026Matchup } from "@/lib/meta-window";
import {
  RotateCcw
} from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { LiveDraftCallPanel } from "../LiveDraftCallPanel";
import { LiveDraftRosterColumn } from "../LiveDraftRosterColumn";
import {
  LiveDraftTimeline
} from "../LiveDraftTimeline";
import {
  ChampionGrid
} from "../cockpit/ChampionGrid";
import {
  build20TurnSchedule
} from "@/lib/draft-engine";
import { roleLabel } from "@/lib/i18n";
import type {
  MapSide
} from "@/lib/types";
import { type DraftCockpitVm } from "./useDraftCockpit";

export function CockpitStage({ vm }: { vm: DraftCockpitVm }) {
  const {
    inspectedGameNumber,
    gameNumber,
    completedGames,
    actions,
    ourMapSide,
    ourIsFirstPick,
    ourTeam,
    oppTeam,
    schedule,
    ourSlotsBans,
    ourSlotsPicks,
    oppSlotsBans,
    oppSlotsPicks,
    ourBans,
    oppBans,
    onSelectGameTab,
    isDraftComplete,
    isOurTurn,
    activeIdx,
    activeSlot,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    activeHeroSuggestions,
    deniedFallbacks,
    topPickStealRisk,
    twoPlyReply,
    turnCalibration,
    comfortSlider,
    setComfortSlider,
    lockChampion,
    onCompleteGame,
    setTransitionModal,
    onResetSeries,
    seriesFormat,
    seriesScore,
    fiveAxis,
    draftVerdict,
    bot2v2Read,
    handleCopyDraftReview,
    ourRoleRes,
    unavailable,
    rolePriorityReport,
    metaWindow,
    aiRankMode,
    setAiRankMode,
    model,
    locale,
    roleFilter,
    setVaultSurvivalFilter,
    setRoleFilter,
    gridSortMode,
    setGridSortMode,
    coachFilter,
    setCoachFilter,
    coachFilterCounts,
    searchText,
    setSearchText,
    searchInputRef,
    filteredChampions,
    burnedGameByChamp,
    burnedFearless,
    gridTargetLineup,
    gridTargetOpenRoles,
    isBanTurnNow,
    vaultFilterLabel,
    setDockTab,
    handleGridLockChampion,
    getHoverWinPreview,
    stageFocus,
    oppLockInIntel,
    setSelectedSlotIdx,
    ourLineup,
    oppLineup,
    laneMatchups,
    onOpenFilmRoom,
    onOpenPlayerPool,
    burnedSet,
    handleClearSlot,
    handleCycleFlexRole,
    handleSetFlexRole,
    slotOrderMode,
    setSlotOrderMode,
    oppRoleRes,
  } = vm;
  return (
    <>
      {(() => {
        const inspectingPastSnap =
          inspectedGameNumber !== null &&
          inspectedGameNumber !== gameNumber &&
          completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber]
            : null;
        const displayActions = inspectingPastSnap ? inspectingPastSnap.actions : actions;
        const displayMapSide = inspectingPastSnap ? inspectingPastSnap.ourMapSide : ourMapSide;
        const displayOppMapSide: MapSide = displayMapSide === "blue" ? "red" : "blue";
        const displayIsFp = inspectingPastSnap ? inspectingPastSnap.ourIsFirstPick : ourIsFirstPick;
        const displaySchedule = inspectingPastSnap
          ? build20TurnSchedule(
              displayIsFp ? ourTeam.team_id : oppTeam.team_id,
              displayIsFp ? oppTeam.team_id : ourTeam.team_id
            )
          : schedule;
        const displayIndexed = displaySchedule.map((s, i) => ({ s, i }));
        const dispOurBans = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "ban")
          : ourSlotsBans;
        const dispOurPicks = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "pick")
          : ourSlotsPicks;
        const dispOppBans = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "ban")
          : oppSlotsBans;
        const dispOppPicks = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "pick")
          : oppSlotsPicks;
        const currentBannedSet = new Set<string>([...ourBans, ...oppBans]);

        return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 xl:gap-4 items-start">
        {/* DOM order is the mobile order: call, grid, our roster, their roster. Desktop places columns with lg:order-*. */}
        {/* CENTER 6 COLS: Plain-Language #1 AI Call + Candidate Bars + Champion Grid (Above the Fold) */}
        <div className="lg:order-3 lg:col-span-6 min-w-0 space-y-2.5">
          {inspectingPastSnap ? (
            <div
              data-testid="inspecting-past-game-banner"
              className="bento-card rounded-2xl border-[#0284C7]/45 bg-[#F0F9FF] p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#0284C7]">
                    Completed Game Inspection · Read-Only
                  </div>
                  <h2 className="font-broadcast text-[20px] font-extrabold uppercase text-[#0B0F17]">
                    Game {inspectingPastSnap.gameNumber} —{" "}
                    {inspectingPastSnap.winner === "us"
                      ? `${ourTeam.team_name} Won`
                      : inspectingPastSnap.winner === "opp"
                        ? `${oppTeam.team_name} Won`
                        : "Completed"}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectGameTab?.(null)}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-2 text-[12px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Return to Live Game {gameNumber}</span>
                </button>
              </div>
              <p className="text-[12.5px] text-[#344054]">
                Reviewing {ourTeam.team_name} ({displayMapSide === "blue" ? "Blue" : "Red"} ·{" "}
                {displayIsFp ? "1st Pick" : "2nd Pick"}) vs {oppTeam.team_name}. All 10 picked
                champions from this game are permanently locked in the Hard Fearless Vault.
              </p>
            </div>
          ) : (
          <>
          <LiveDraftCallPanel
            isDraftComplete={isDraftComplete}
            isOurTurn={isOurTurn}
            gameNumber={gameNumber}
            activeIdx={activeIdx}
            activeSlot={activeSlot}
            actingTeam={actingTeam}
            waitingTeam={waitingTeam}
            actingLineup={actingLineup}
            waitingLineup={waitingLineup}
            actingPicks={actingPicks}
            waitingPicks={waitingPicks}
            slotSuggestions={activeHeroSuggestions}
            deniedFallbacks={deniedFallbacks}
            stealRisk={topPickStealRisk}
            twoPlyReply={twoPlyReply}
            turnCalibration={turnCalibration}
            comfortSlider={comfortSlider}
            onComfortSliderChange={setComfortSlider}
            onLockChampion={lockChampion}
            onCompleteGame={onCompleteGame}
            onOpenTransitionModal={(won) => setTransitionModal({ open: true, ourWon: won })}
            onResetSeries={onResetSeries}
            seriesFormat={seriesFormat}
            seriesScore={seriesScore}
            fiveAxis={fiveAxis}
            verdict={draftVerdict}
            bot2v2Read={bot2v2Read}
            onCopyDraftReview={handleCopyDraftReview}
            ourTeam={ourTeam}
            oppTeam={oppTeam}
            ourMapSide={ourMapSide}
            ourOpenRoleProbs={ourRoleRes.openRoleProbs}
            unavailable={unavailable}
            rolePriorityReport={rolePriorityReport}
            metaWindow={metaWindow}
            rankMode={aiRankMode}
            onRankModeChange={setAiRankMode}
            model={model}
            locale={locale}
          />

          <ChampionGrid
            pre2026={isPre2026Matchup(ourTeam, oppTeam)}
            roleFilter={roleFilter}
            onRoleFilterChange={(rf) => {
              setVaultSurvivalFilter(null);
              setRoleFilter(rf);
            }}
            gridSortMode={gridSortMode}
            onGridSortModeChange={setGridSortMode}
            coachFilter={coachFilter}
            onCoachFilterChange={(cf) => {
              setVaultSurvivalFilter(null);
              setCoachFilter(cf);
            }}
            coachFilterCounts={coachFilterCounts}
            searchText={searchText}
            onSearchTextChange={setSearchText}
            searchInputRef={searchInputRef}
            filteredChampions={filteredChampions}
            unavailable={unavailable}
            burnedGameByChamp={burnedGameByChamp}
            burnedFearless={burnedFearless}
            activeRoster={gridTargetLineup}
            openRoleProbs={gridTargetOpenRoles}
            isBanTurn={isBanTurnNow}
            isDraftComplete={isDraftComplete}
            seriesFormat={seriesFormat}
            activeVaultFilterLabel={vaultFilterLabel}
            onClearVaultFilter={() => setVaultSurvivalFilter(null)}
            onOpenFearlessVault={() => {
              setDockTab("fearless");
              window.requestAnimationFrame(() =>
                document
                  .getElementById("live-fearless-vault-matrix")
                  ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
              );
            }}
            onLockChampion={handleGridLockChampion}
            getHoverWinPreview={getHoverWinPreview}
            model={model}
            locale={locale}
          />

          {/* Compact 1-line Quick-Peek Jump Strip placed BELOW ChampionGrid */}
          {!stageFocus && (oppLockInIntel || rolePriorityReport) && (
            <div className="flex flex-wrap items-center gap-1.5 px-0.5 text-[12px]" data-quick-peek-strip="true">
              {oppLockInIntel && (
                <button
                  type="button"
                  onClick={() => {
                    setDockTab("comp");
                    window.requestAnimationFrame(() =>
                      document
                        .getElementById("live-opp-lockin-card")
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                    );
                  }}
                  className="quick-peek-pill-opp tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#F43F5E]/35 bg-[#FFF1F2] px-2.5 py-1 font-semibold text-[#BE123C] hover:bg-[#FFE4E6] cursor-pointer"
                >
                  <ChampAvatar
                    name={oppLockInIntel.champion}
                    ddKey={model.champions[oppLockInIntel.champion]?.dd_key}
                    size="xs"
                    className="!h-4 !w-4"
                  />
                  <span>
                    {oppTeam.team_name} Read: <strong>{oppLockInIntel.champion}</strong> · {oppLockInIntel.verdictBadge} ↓
                  </span>
                </button>
              )}
              {rolePriorityReport && (
                <button
                  type="button"
                  onClick={() => {
                    setDockTab("comp");
                    window.requestAnimationFrame(() =>
                      document
                        .getElementById("live-role-priority-card")
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                    );
                  }}
                  className="quick-peek-pill-role tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#1D4ED8]/30 bg-[#EFF6FF] px-2.5 py-1 font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer"
                >
                  <span>
                    Role Priority: <strong>{roleLabel(rolePriorityReport.recommendedRole, locale)}</strong> (
                    {rolePriorityReport.options[0]?.champion}) ↓
                  </span>
                </button>
              )}
            </div>
          )}
          </>
          )}
        </div>

        {/* Per-game tabs + 20-slot timeline: full width above the stage on desktop, below the grid on mobile */}
        <div className={stageFocus ? "hidden" : "lg:order-1 lg:col-span-12 lg:-mb-2 min-w-0"}>
      <LiveDraftTimeline
        seriesFormat={seriesFormat}
        activeGameNumber={gameNumber}
        inspectedGameNumber={inspectedGameNumber}
        completedGames={completedGames}
        onSelectGameTab={(gn) => onSelectGameTab?.(gn)}
        ourTeamId={ourTeam.team_id}
        ourMapSide={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].ourMapSide
            : ourMapSide
        }
        schedule={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? build20TurnSchedule(
                completedGames[inspectedGameNumber].ourIsFirstPick
                  ? ourTeam.team_id
                  : oppTeam.team_id,
                completedGames[inspectedGameNumber].ourIsFirstPick
                  ? oppTeam.team_id
                  : ourTeam.team_id
              )
            : schedule
        }
        actions={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].actions
            : actions
        }
        activeIdx={activeIdx}
        isDraftComplete={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? true
            : isDraftComplete
        }
        onSelectSlot={setSelectedSlotIdx}
        model={model}
      />
        </div>

        {/* LEFT 3 COLS: Our Picks + Bans */}
        <div className="lg:order-2 lg:col-span-3 min-w-0">
        <LiveDraftRosterColumn
          side="our"
          team={ourTeam}
          lineup={ourLineup}
          oppTeam={oppTeam}
          oppLineup={oppLineup}
          laneMatchups={laneMatchups}
          onOpenFilmRoom={onOpenFilmRoom}
          onOpenPlayerPool={onOpenPlayerPool}
          burnedSet={burnedSet}
          bannedSet={currentBannedSet}
          mapSide={displayMapSide}
          isFirstPick={displayIsFp}
          pickSlots={dispOurPicks}
          banSlots={dispOurBans}
          actions={displayActions}
          activeIdx={activeIdx}
          isDraftComplete={Boolean(inspectingPastSnap) || isDraftComplete}
          onSelectSlot={(idx) => !inspectingPastSnap && setSelectedSlotIdx(idx)}
          onClearSlot={inspectingPastSnap ? undefined : handleClearSlot}
          onCycleFlexRole={inspectingPastSnap ? undefined : (ch) => handleCycleFlexRole("our", ch)}
          onSetFlexRole={inspectingPastSnap ? undefined : (ch, role) => handleSetFlexRole("our", ch, role)}
          resolvedPicks={ourRoleRes.resolvedPicks}
          openRoleProbs={ourRoleRes.openRoleProbs}
          slotOrderMode={slotOrderMode}
          onToggleSlotOrderMode={() =>
            setSlotOrderMode((m) => (m === "pick" ? "lane" : "pick"))
          }
          model={model}
          locale={locale}
        />
        </div>

        {/* RIGHT 3 COLS: Opponent Picks + Bans */}
        <div className="lg:order-4 lg:col-span-3 min-w-0">
        <LiveDraftRosterColumn
          side="opp"
          team={oppTeam}
          lineup={oppLineup}
          oppTeam={ourTeam}
          oppLineup={ourLineup}
          laneMatchups={laneMatchups}
          onOpenFilmRoom={onOpenFilmRoom}
          onOpenPlayerPool={onOpenPlayerPool}
          burnedSet={burnedSet}
          bannedSet={currentBannedSet}
          mapSide={displayOppMapSide}
          isFirstPick={!displayIsFp}
          pickSlots={dispOppPicks}
          banSlots={dispOppBans}
          actions={displayActions}
          activeIdx={activeIdx}
          isDraftComplete={Boolean(inspectingPastSnap) || isDraftComplete}
          onSelectSlot={(idx) => !inspectingPastSnap && setSelectedSlotIdx(idx)}
          onClearSlot={inspectingPastSnap ? undefined : handleClearSlot}
          onCycleFlexRole={inspectingPastSnap ? undefined : (ch) => handleCycleFlexRole("opp", ch)}
          onSetFlexRole={inspectingPastSnap ? undefined : (ch, role) => handleSetFlexRole("opp", ch, role)}
          resolvedPicks={oppRoleRes.resolvedPicks}
          openRoleProbs={oppRoleRes.openRoleProbs}
          slotOrderMode={slotOrderMode}
          onToggleSlotOrderMode={() =>
            setSlotOrderMode((m) => (m === "pick" ? "lane" : "pick"))
          }
          model={model}
          locale={locale}
        />
        </div>
      </div>
        );
      })()}
    </>
  );
}
