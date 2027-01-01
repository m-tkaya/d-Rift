"use client";

import dynamic from "next/dynamic";
import { CockpitHeader } from "./draft-cockpit/CockpitHeader";
import { CockpitPanels } from "./draft-cockpit/CockpitPanels";
import { CockpitStage } from "./draft-cockpit/CockpitStage";
import { CockpitDock } from "./draft-cockpit/CockpitDock";
import { useDraftCockpit, type DraftCockpitViewProps } from "./draft-cockpit/useDraftCockpit";

export { type DraftCockpitViewProps } from "./draft-cockpit/useDraftCockpit";

const BetweenGameModal = dynamic(
  () => import("./cockpit/BetweenGameModal").then((m) => m.BetweenGameModal),
  { ssr: false }
);

export function DraftCockpitView(props: DraftCockpitViewProps) {
  const vm = useDraftCockpit(props);
  const {
    ourTeam,
    oppTeam,
    inspectedGameNumber,
    gameNumber,
    seriesFormat,
    transitionModal,
    seriesScore,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    burnedSet,
    burnedFearless,
    seriesPlans,
    seriesFillStrategy,
    ourRoleOverrides,
    oppRoleOverrides,
    empirical2026,
    model,
    locale,
    setTransitionModal,
    onCompleteGame,
  } = vm;
  return (
    <div className="space-y-1.5">
      <h1 className="sr-only">
        Live Draft Cockpit · {ourTeam.team_name} vs {oppTeam.team_name} · Game {inspectedGameNumber ?? gameNumber}
      </h1>
      <h2 className="sr-only">
        {seriesFormat === "bo1"
          ? "Draft Scoreboard, Shot Clock & Pool Depth"
          : "Draft Scoreboard, Shot Clock & Fearless Pressure"}
      </h2>

      {/* ================= 1. DECISION-FIRST SCOREBOARD (ENEMY NEXT MOVE + FEARLESS PRESSURE) ================= */}
      <CockpitHeader vm={vm} />

      {/* Hidden, not unmounted, in Stage Focus: open panels and half-typed notes come back on exit. */}
      <CockpitPanels vm={vm} />

      {/* ================= 2. 3-COLUMN DECISION-FIRST STAGE (PICKS + AI CALL + GRID + OPP PICKS) ================= */}
      <CockpitStage vm={vm} />

      {/* ================= 3. COMPACT TABBED TACTICAL DOCK (REPLACES STACKED PANEL WALL) ================= */}
      <CockpitDock vm={vm} />

      {/* 60-Second Between-Game Transition Modal (FR-12.6 / P1-3) */}
      {transitionModal.open && (
        <BetweenGameModal
          open={transitionModal.open}
          initialOurWon={transitionModal.ourWon}
          gameNumber={gameNumber}
          seriesFormat={seriesFormat}
          seriesScore={seriesScore}
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          ourLineup={ourLineup}
          oppLineup={oppLineup}
          ourPicksThisGame={ourPicks}
          oppPicksThisGame={oppPicks}
          priorBurnedSet={burnedSet}
          priorBurns={burnedFearless}
          seriesPlans={seriesPlans}
          example={transitionModal.example}
          fillStrategy={seriesFillStrategy}
          ourRoleOverrides={ourRoleOverrides}
          oppRoleOverrides={oppRoleOverrides}
          empirical2026={empirical2026}
          model={model}
          locale={locale}
          onClose={() => setTransitionModal((prev) => ({ ...prev, open: false }))}
          onConfirm={({ ourWon, nextMapSide, nextIsFirstPick, nextPlans }) => {
            setTransitionModal({ open: false, ourWon });
            onCompleteGame(ourWon, { nextMapSide, nextIsFirstPick, nextPlans });
          }}
        />
      )}
    </div>
  );
}
