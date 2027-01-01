"use client";

import React, { memo } from "react";
import { isWinPctSupported, NO_WIN_PCT_LABEL, NO_WIN_PCT_NOTE } from "@/lib/draft/comp-audit";
import { Play, ShieldAlert } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import {
  formatBo5SelectionShort,
  getSideOrderMatrixCell,
  resolveBo5GameSelection,
  type Bo5GameCompRead,
  type SeriesFullBlueprintReport,
} from "@/lib/pro-coach";
import { comfortCountLabel, countCoachAdded, hasPlayerData, poolRecordLabel, stageRecord } from "@/lib/player-data";
import {
  ROLES,
  type Bo5CellAllocationTag,
  type Bo5LintIssue,
  type Bo5PoolErosionReport,
} from "@/lib/draft-engine";
import { roleLabel } from "@/lib/i18n";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Locale,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

interface SeriesGameColumnProps {
  isBo1: boolean;
  isBo3: boolean;
  numGames: number;
  visiblePlans: Bo5GamePlan[];
  gameComps: Bo5GameCompRead[];
  seriesBlueprint: SeriesFullBlueprintReport;
  monteCarloErosion: Bo5PoolErosionReport;
  safeInspectedIdx: number;
  onInspectGame: (idx: number) => void;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourTag: string;
  activeOurLineup: Record<Role, PlayerProfile>;
  activeOppLineup: Record<Role, PlayerProfile>;
  issues: Bo5LintIssue[];
  cellAllocationTags: Record<number, Partial<Record<Role, Bo5CellAllocationTag>>>;
  editingCell: { gameIdx: number; side: "our" | "opp"; role: Role } | null;
  onEditCell: (cell: { gameIdx: number; side: "our" | "opp"; role: Role }) => void;
  showOppRows: boolean;
  onToggleGameSelection: (gameIdx: number, field: "side" | "order") => void;
  onLaunchGame: (gameNumber: number) => void;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Modular Series Game Columns & 5-Lane Matrix Grid (Workstream 3.2 & Workstream 4).
 * Explicit Game 1..N headers with Side + Pick Order, cumulative Fearless burn count,
 * per-game Win% & Off-Comfort%, 1-click Launch Live Draft, and clickable starter names opening PlayerPoolDrawer.
 */
export const SeriesGameColumn = memo(function SeriesGameColumn({
  isBo1,
  isBo3,
  numGames,
  visiblePlans,
  gameComps,
  seriesBlueprint,
  monteCarloErosion,
  safeInspectedIdx,
  onInspectGame,
  ourTeam,
  oppTeam,
  ourTag,
  activeOurLineup,
  activeOppLineup,
  issues,
  cellAllocationTags,
  editingCell,
  onEditCell,
  showOppRows,
  onToggleGameSelection,
  onLaunchGame,
  onOpenPlayerPool,
  model,
  locale,
}: SeriesGameColumnProps) {
  return (
    <div
      className={
        isBo1
          ? "min-w-0"
          : isBo3
            ? "min-w-[540px] lg:min-w-[480px]"
            : "min-w-[740px] lg:min-w-[660px]"
      }
    >
      {/* Explicit Game 1..N Column Headers with Side/Order, Cumulative Burns, Win% & Off-Comfort% */}
      <div
        className={`grid mb-1.5 ${
          isBo1
            ? "gap-2 grid-cols-[136px_minmax(0,1fr)]"
            : isBo3
              ? "gap-1.5 grid-cols-[118px_repeat(3,minmax(0,1fr))]"
              : "gap-1 grid-cols-[96px_repeat(5,minmax(0,1fr))]"
        }`}
      >
        <div className="font-mono text-[12px] uppercase tracking-wider text-[#64748B] self-end pb-1">
          Lane / Starter
        </div>
        {visiblePlans.map((gp, gi) => {
          const gc = gameComps[gi];
          const gbp = seriesBlueprint.games[gi];
          const isInspected = safeInspectedIdx === gi;
          const reachPct = Math.round((seriesBlueprint.outcomeProbs.reachProbs[gi] ?? 1) * 100);
          const winPct = gbp ? Math.round(gbp.winProb * 100) : null;
          const mcGame = monteCarloErosion.games[gi];
          const avgOffComfortPct = mcGame
            ? Math.round(
                ROLES.reduce((s, r) => s + (mcGame.byRole[r]?.thinPickRiskPct ?? 0), 0) / 5
              )
            : 0;
          const burnedPriorCount = isBo1 ? 0 : gi * 10;
          const sel = resolveBo5GameSelection(gp);
          const ourCell = getSideOrderMatrixCell(ourTeam, sel.ourMapSide, sel.ourIsFirstPick);
          const oppCell = getSideOrderMatrixCell(
            oppTeam,
            sel.ourMapSide === "blue" ? "red" : "blue",
            !sel.ourIsFirstPick
          );
          const ourWrNote =
            ourCell.wrPct !== null ? stageRecord(ourCell.wins, ourCell.wins + ourCell.losses) : "0 games";
          const oppWrNote =
            oppCell.wrPct !== null ? stageRecord(oppCell.wins, oppCell.wins + oppCell.losses) : "0 games";
          const selTooltip = `Game ${gp.gameNumber} First Selection: ${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)} · ${ourTeam.team_name} ${ourWrNote} vs ${oppTeam.team_name} ${formatBo5SelectionShort(sel.ourMapSide === "blue" ? "red" : "blue", !sel.ourIsFirstPick)} ${oppWrNote}. Click Side/Pick independently.`;
          const isDecider = gi === numGames - 1;
          const stageEdgeCls = isDecider
            ? "border-t-2 border-t-[#FB7185] shadow-[0_-4px_18px_-8px_rgba(244,63,94,0.45)]"
            : gi === 3
              ? "border-t-2 border-t-[#F59E0B]"
              : gi === 2
                ? "border-t-2 border-t-[#A78BFA]"
                : "border-t-2 border-t-[#38BDF8]/70";
          return (
            <div
              key={gp.gameNumber}
              data-testid={`series-game-col-${gp.gameNumber}`}
              onClick={() => onInspectGame(gi)}
              className={`studio-tile min-w-0 overflow-hidden flex flex-col gap-1 rounded-xl px-1.5 py-1.5 cursor-pointer transition-all ${stageEdgeCls} ${
                isInspected ? "ring-1 ring-[#38BDF8]/70 bg-[#38BDF8]/[0.06]" : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <span className="inline-flex items-center gap-1 font-broadcast text-[12.5px] font-bold uppercase tracking-wide text-white leading-none shrink-0">
                  <span title={`Game ${gp.gameNumber}`}>{isBo1 || isBo3 ? "Game " : "G"}{gp.gameNumber}</span>
                  {gbp && !isWinPctSupported(gbp.structuralRisk) ? (
                    <span
                      title={NO_WIN_PCT_NOTE}
                      className="rounded bg-[#F43F5E]/20 px-1 py-px font-mono text-[12px] font-bold text-[#FDA4AF]"
                    >
                      {NO_WIN_PCT_LABEL}
                    </span>
                  ) : winPct !== null && (
                    <span
                      title={`Projected ${ourTeam.team_name} Game ${gp.gameNumber} Win% (${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)} · ${reachPct}% chance series reaches Game ${gp.gameNumber})`}
                      className={`rounded px-1 py-px font-mono text-[12px] font-bold tabular-nums ${
                        winPct >= 52
                          ? "bg-[#10B981]/20 text-[#6EE7B7]"
                          : winPct <= 48
                            ? "bg-[#F43F5E]/20 text-[#FDA4AF]"
                            : "bg-white/[0.1] text-[#E2E8F0]"
                      }`}
                    >
                      {winPct}%
                    </span>
                  )}
                </span>
                {gp.played ? (
                  <span
                    data-testid={`plan-played-g${gp.gameNumber}`}
                    title={`Game ${gp.gameNumber} is finished. These are the picks that were really locked.`}
                    className="inline-flex items-center whitespace-nowrap shrink-0 rounded-full border border-[#CBD5E1] bg-[#EEF0F4] px-1.5 py-0.5 text-[12px] font-bold text-[#334155]"
                  >
                    Played
                  </span>
                ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onLaunchGame(gp.gameNumber);
                  }}
                  title={`Launch Live Draft for Game ${gp.gameNumber} (${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)}) with ${burnedPriorCount} prior picks Fearless-locked`}
                  className="tactical-btn inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 rounded-full border border-[#38BDF8]/55 bg-[#38BDF8]/22 px-1.5 py-0.5 text-[12px] font-bold text-white hover:bg-[#38BDF8] hover:text-[#05070B] cursor-pointer"
                >
                  <Play className="h-2.5 w-2.5 fill-current shrink-0" />
                  <span>Draft</span>
                </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <div
                  className="inline-flex items-center gap-0.5 shrink-0"
                  title={selTooltip}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    data-testid={`bo5-g${gp.gameNumber}-side-btn`}
                    aria-label={`Game ${gp.gameNumber} map side: ${sel.ourMapSide === "blue" ? "Blue" : "Red"} (click to switch)`}
                    disabled={gp.played}
                    onClick={() => onToggleGameSelection(gi, "side")}
                    className={`rounded font-mono font-extrabold uppercase cursor-pointer disabled:cursor-default transition-colors ${
                      isBo3 ? "px-1.5 py-px text-[12px]" : "px-1 py-px text-[12px]"
                    } ${
                      sel.ourMapSide === "blue"
                        ? "bg-[#1D4ED8] text-white border border-[#1D4ED8] hover:bg-[#1E40AF]"
                        : "bg-[#B91C1C] text-white border border-[#B91C1C] hover:bg-[#991B1B]"
                    }`}
                  >
                    {sel.ourMapSide === "blue" ? "Blue" : "Red"}
                  </button>
                  <button
                    type="button"
                    data-testid={`bo5-g${gp.gameNumber}-order-btn`}
                    aria-label={`Game ${gp.gameNumber} pick order: ${sel.ourIsFirstPick ? "1st Pick" : "2nd Pick"} (click to switch)`}
                    disabled={gp.played}
                    onClick={() => onToggleGameSelection(gi, "order")}
                    className={`rounded font-mono font-extrabold uppercase cursor-pointer disabled:cursor-default transition-colors ${
                      isBo3 ? "px-1.5 py-px text-[12px]" : "px-1 py-px text-[12px]"
                    } ${
                      sel.ourIsFirstPick
                        ? "bg-[#0E1014] text-white border border-[#0E1014] hover:opacity-90"
                        : "bg-[#EEF0F4] text-[#334155] border border-[#CBD5E1] hover:bg-[#E2E8F0]"
                    }`}
                  >
                    {isBo3
                      ? sel.ourIsFirstPick
                        ? "1st Pick"
                        : "2nd Pick"
                      : sel.ourIsFirstPick
                        ? "1st"
                        : "2nd"}
                  </button>
                </div>

                <div className="flex items-center gap-1 min-w-0 font-mono text-[12px] tabular-nums">
                  {!isBo1 && (
                    <span
                      title={`Cumulative Hard Fearless picks burned before Game ${gp.gameNumber}: ${burnedPriorCount} burned`}
                      className="whitespace-nowrap text-[#475467]"
                    >
                      {isBo3 ? `${burnedPriorCount} burned` : `${burnedPriorCount} out`}
                    </span>
                  )}
                  {!isBo1 && (
                    <span
                      title={`Average team off-comfort risk entering Game ${gp.gameNumber}: ${avgOffComfortPct}%`}
                      className={`shrink-0 whitespace-nowrap font-bold ${
                        avgOffComfortPct >= 50
                          ? "text-[#E11D48]"
                          : avgOffComfortPct >= 30
                            ? "text-[#B45309]"
                            : "text-[#047857]"
                      }`}
                    >
                      {avgOffComfortPct}% risk
                    </span>
                  )}
                  {isBo1 && gc && gc.ready && (
                    gc.warnings.length > 0 ? (
                      <span
                        title={gc.warnings.map((w) => w.label).join(" · ")}
                        className="inline-flex items-center gap-0.5 shrink-0 rounded border border-amber-400/40 bg-amber-500/15 px-1 py-px font-bold text-amber-200"
                      >
                        <ShieldAlert className="h-2.5 w-2.5 shrink-0" />
                        <span>{gc.warnings.length}</span>
                      </span>
                    ) : (
                      <span className="shrink-0 rounded border border-[#10B981]/35 bg-[#10B981]/14 px-1 py-px font-bold text-[#6EE7B7]">
                        OK
                      </span>
                    )
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 5 Compact Lane Rows (ALL 5 Lanes fit above the fold on 1440×900!) */}
      <div className="space-y-1">
        {ROLES.map((r) => {
          const ourPl = activeOurLineup[r];
          const oppPl = activeOppLineup[r];
          return (
            <div
              key={r}
              data-testid="bo5-lane-row"
              className={`grid items-stretch ${
                isBo1
                  ? "gap-2 grid-cols-[136px_minmax(0,1fr)]"
                  : isBo3
                    ? "gap-1.5 grid-cols-[118px_repeat(3,minmax(0,1fr))]"
                    : "gap-1 grid-cols-[96px_repeat(5,minmax(0,1fr))]"
              }`}
            >
              {/* Lane Label with Clickable Player Name -> PlayerPoolDrawer */}
              <div
                className={`studio-tile rounded-xl py-1 flex flex-col justify-center ${
                  isBo1 || isBo3 ? "px-2.5" : "px-2"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#38BDF8]">
                    {roleLabel(r, locale)}
                  </span>
                  <span
                    title={
                      hasPlayerData(ourPl)
                        ? `${comfortCountLabel(ourPl)} (3+ stage games)`
                        : "No GRID games for this player in this role"
                    }
                    className="font-mono text-[12px] text-[#94A3B8]"
                  >
                    {hasPlayerData(ourPl) ? `${(ourPl?.comfort_count_ge3 ?? 0) + countCoachAdded(ourPl)} pool` : "no data"}
                  </span>
                </div>
                {onOpenPlayerPool && ourPl ? (
                  <a
                    href="#player-pool"
                    data-testid={`plan-player-btn-our-${r}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onOpenPlayerPool("our", r);
                    }}
                    title={`Open ${ourPl.player_name} Player Pool & Overrides drawer`}
                    className="truncate text-left text-[12.5px] font-bold text-white hover:text-[#0284C7] hover:underline leading-tight cursor-pointer"
                  >
                    {ourPl.player_name}
                  </a>
                ) : (
                  <span className="truncate text-[12.5px] font-bold text-white leading-tight">
                    {ourPl?.player_name ?? "—"}
                  </span>
                )}
              </div>

              {/* Game 1..N Cells */}
              {visiblePlans.map((gp, gi) => {
                const chOur = gp.ourPicks[r];
                const chOpp = gp.oppExpected[r];
                const cellIssue = issues.find(
                  (is) =>
                    is.gameNumber === gp.gameNumber &&
                    (is.side ?? "our") === "our" &&
                    is.role === r &&
                    is.champion === chOur
                );
                const oppCellIssue = issues.find(
                  (is) =>
                    is.gameNumber === gp.gameNumber &&
                    is.side === "opp" &&
                    is.role === r &&
                    is.champion === chOpp
                );
                const allocTag = cellAllocationTags[gp.gameNumber]?.[r];
                const isEditingOur =
                  editingCell?.gameIdx === gi &&
                  editingCell.side === "our" &&
                  editingCell.role === r;
                const isEditingOpp =
                  editingCell?.gameIdx === gi &&
                  editingCell.side === "opp" &&
                  editingCell.role === r;

                const ourCellPoolHit = chOur
                  ? ourPl?.pool.find((p) => p.champion === chOur)
                  : undefined;
                const ourCellPresPct = chOur
                  ? Math.round((model.champions[chOur]?.patch_presence ?? 0) * 100)
                  : 0;
                const isSpecialTag = Boolean(allocTag && allocTag.tag !== "spend");
                const cellWrPct = ourCellPoolHit ? Math.round(ourCellPoolHit.raw_wr * 100) : null;

                return (
                  <div key={gp.gameNumber} className="flex flex-col gap-0.5">
                    {/* Our Pick Slot */}
                    <button
                      type="button"
                      data-testid={`plan-our-pick-g${gp.gameNumber}-${r}`}
                      title={allocTag?.rationale}
                      disabled={gp.played}
                      onClick={() => onEditCell({ gameIdx: gi, side: "our", role: r })}
                      className={`tactical-btn flex items-center gap-1.5 rounded-xl border px-2 py-1 text-left cursor-pointer disabled:cursor-default ${
                        isEditingOur
                          ? "border-[#38BDF8] bg-[#38BDF8]/18 shadow-[0_0_20px_-6px_rgba(56,189,248,0.6)]"
                          : cellIssue?.severity === "error"
                            ? "border-[#F43F5E]/70 bg-[#F43F5E]/14"
                            : cellIssue?.severity === "warning"
                              ? "border-amber-400/55 bg-amber-500/[0.1]"
                              : "border-white/[0.09] bg-white/[0.04] hover:border-[#38BDF8]/45 hover:bg-white/[0.08]"
                      }`}
                    >
                      {chOur ? (
                        <>
                          <ChampAvatar
                            name={chOur}
                            ddKey={model.champions[chOur]?.dd_key}
                            size="xs"
                            className="!h-6 !w-6 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <div className="truncate text-[12px] font-semibold text-white leading-tight">
                                {chOur}
                              </div>
                              {cellIssue?.severity === "warning" ? (
                                <span
                                  title={cellIssue.detail}
                                  className="shrink-0 rounded px-1 py-px font-mono text-[12px] font-bold uppercase tracking-tight bg-amber-500/25 text-amber-200"
                                >
                                  BAN?
                                </span>
                              ) : !cellIssue && isSpecialTag && allocTag ? (
                                <span
                                  className={`shrink-0 rounded px-1 py-px font-mono text-[12px] font-bold uppercase tracking-tight ${
                                    allocTag.tag === "deny"
                                      ? "bg-amber-500/22 text-amber-200"
                                      : "bg-[#A78BFA]/25 text-[#DDD6FE]"
                                  }`}
                                >
                                  {allocTag.tag === "deny" ? "DENY" : "SAVE"}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1 mt-0.5 font-mono text-[12px] tabular-nums">
                              {cellIssue?.severity === "error" ? (
                                <span className="truncate font-bold text-[#FB7185]">
                                  Conflict!
                                </span>
                              ) : ourCellPoolHit && cellWrPct !== null ? (
                                <span
                                  className={`truncate ${
                                    cellWrPct >= 55
                                      ? "text-[#6EE7B7]"
                                      : cellWrPct < 45 && ourCellPoolHit.games >= 3
                                        ? "text-amber-300"
                                        : "text-[#94A3B8]"
                                  }`}
                                >
                                  {ourCellPoolHit.coachReady
                                    ? poolRecordLabel(ourCellPoolHit)
                                    : `${stageRecord(ourCellPoolHit.wins, ourCellPoolHit.games)}`}
                                </span>
                              ) : (
                                <span className="truncate text-[#94A3B8]">
                                  {ourCellPresPct}% P+B
                                </span>
                              )}
                            </div>
                          </div>
                        </>
                      ) : (
                        <span className="w-full text-center font-mono text-[12px] text-[#64748B]">
                          + {roleLabel(r, locale)}
                        </span>
                      )}
                    </button>

                    {/* Optional Opponent Expected Pick Slot */}
                    {showOppRows && (
                      <button
                        type="button"
                        disabled={gp.played}
                        data-testid={`plan-opp-pick-g${gp.gameNumber}-${r}`}
                        onClick={() => onEditCell({ gameIdx: gi, side: "opp", role: r })}
                        className={`tactical-btn flex items-center gap-1.5 rounded-xl border px-2 py-0.5 text-left cursor-pointer disabled:cursor-default ${
                          isEditingOpp
                            ? "border-[#F43F5E] bg-[#F43F5E]/15"
                            : oppCellIssue?.severity === "error"
                              ? "border-[#F43F5E]/75 bg-[#F43F5E]/14"
                              : "border-white/[0.06] bg-white/[0.02] hover:border-white/20"
                        }`}
                      >
                        {chOpp ? (
                          <>
                            <ChampAvatar
                              name={chOpp}
                              ddKey={model.champions[chOpp]?.dd_key}
                              size="xs"
                              className="!w-4 !h-4"
                            />
                            <span
                              title={chOpp}
                              className={`truncate font-mono text-[12px] ${
                                oppCellIssue?.severity === "error"
                                  ? "font-bold text-[#FB7185]"
                                  : "text-[#94A3B8]"
                              }`}
                            >
                              {oppCellIssue?.severity === "error" ? `! ${chOpp}` : `vs ${chOpp}`}
                            </span>
                          </>
                        ) : (
                          <span className="truncate font-mono text-[12px] text-[#64748B]">
                            vs {oppPl?.player_name ?? "Opp"}
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
});
