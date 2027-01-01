"use client";

import React, { memo } from "react";
import { stageRecordFromWr } from "@/lib/player-data";
import { isWinPctSupported, NO_WIN_PCT_LABEL } from "@/lib/draft/comp-audit";
import { evSizeLabel } from "@/lib/draft/ev-size";
import { Ban, Play, ShieldAlert, Sparkles, Target } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { Pp } from "./Term";
import { StructuralRiskNote } from "./cockpit/StructuralRisk";
import { POOL_DEPTH_NOTE } from "@/lib/coach/side-advice";
import { formatWinPct } from "@/lib/pro-coach";
import type {
  SeriesFullBlueprintReport,
  SeriesGameBlueprint,
} from "@/lib/pro-coach";
import { possessive, roleLabel } from "@/lib/i18n";
import type { DraftModelBundle, Locale, Role, TeamDossier } from "@/lib/types";

interface SeriesDeepDiveCardProps {
  isBo1: boolean;
  isBo3: boolean;
  formatTag: string;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourTag: string;
  oppTag: string;
  seriesBlueprint: SeriesFullBlueprintReport;
  inspectedGameBp: SeriesGameBlueprint;
  safeInspectedIdx: number;
  scorelinePcts: number[];
  onSelectGameIdx: (idx: number) => void;
  onApplyPackageToGame: (
    gameIdx: number,
    changes: Partial<Record<Role, string>>,
    summary: string
  ) => void;
  onSetCellChamp: (
    gameIdx: number,
    side: "our" | "opp",
    role: Role,
    champ: string | undefined
  ) => void;
  onLaunchGame: (gameNumber: number) => void;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Modular Per-Game Series Deep-Dive Card (Workstream 4 extraction from Bo5SeriesPlanner).
 * Shows Series Win%, Exact Markov Scorelines, Win% Drivers, Predicted Phase-1 Bans (6),
 * 5v5 Comp Story & 5-Axis Metrics, Enemy Threat Watch, and 1-Click Plan-B Pivot.
 */
export const SeriesDeepDiveCard = memo(function SeriesDeepDiveCard({
  isBo1,
  isBo3,
  formatTag,
  ourTeam,
  oppTeam,
  ourTag,
  oppTag,
  seriesBlueprint,
  inspectedGameBp,
  safeInspectedIdx,
  scorelinePcts,
  onSelectGameIdx,
  onApplyPackageToGame,
  onSetCellChamp,
  onLaunchGame,
  model,
  locale,
}: SeriesDeepDiveCardProps) {
  return (
    <section
      data-testid="series-game-blueprint-panel"
      className="bento-card rounded-2xl p-4 space-y-3.5"
    >
      {/* Top Bar: Series Win% + Exact Scoreline Odds */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] pb-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="inline-flex items-center gap-1.5">
            <Target className="h-4 w-4 text-[#38BDF8] shrink-0" />
            <h3 className="font-display text-[14.5px] font-bold text-white">
              {isBo1
                ? "Bo1 Game 1 Deep-Dive — Bans, 5-Axis Comp & Plan-B"
                : `${formatTag} Series Odds & Game ${inspectedGameBp.gameNumber} Deep-Dive`}
            </h3>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 font-mono text-[12px] font-bold tabular-nums ${
              (isBo1 ? inspectedGameBp.winProb : seriesBlueprint.outcomeProbs.seriesWinProb) >= 0.5
                ? "border border-[#10B981]/40 bg-[#10B981]/15 text-[#6EE7B7]"
                : "border border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FDA4AF]"
            }`}
          >
            {ourTag} {formatTag} Win:{" "}
            {(isBo1 ? [inspectedGameBp] : seriesBlueprint.games).every((g) => isWinPctSupported(g.structuralRisk))
              ? formatWinPct(isBo1 ? inspectedGameBp.winProb : seriesBlueprint.outcomeProbs.seriesWinProb).our
              : NO_WIN_PCT_LABEL}
          </span>
          {!isBo1 && (
            <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[12px] text-[#CBD5E1] tabular-nums">
              Avg Length: {seriesBlueprint.outcomeProbs.expectedGames.toFixed(1)} games
            </span>
          )}
        </div>

        {!isBo1 && (
          <div className="flex flex-wrap items-center gap-1 font-mono text-[12px] tabular-nums">
            {seriesBlueprint.outcomeProbs.scoreLines.map((sl, slIdx) => (
              <span
                key={sl.score}
                className={`rounded-md border px-1.5 py-0.5 ${
                  sl.side === "ours"
                    ? "border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]"
                    : "border-[#F43F5E]/25 bg-[#F43F5E]/10 text-[#FDA4AF]"
                }`}
              >
                {sl.score}: <strong>{scorelinePcts[slIdx] ?? Math.round(sl.prob * 100)}%</strong>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Game Selector Strip + Win% Driver Strip */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Inspect planned game" className="inline-flex flex-wrap items-center gap-1">
            {(isBo1 ? seriesBlueprint.games.slice(0, 1) : seriesBlueprint.games).map((gb, idx) => {
              const active = idx === safeInspectedIdx;
              const hasBanThreat = gb.oppPredictedBans.some((b) => Boolean(b.threatensPlannedRole));
              const reachPct = Math.round((seriesBlueprint.outcomeProbs.reachProbs[idx] ?? 1) * 100);
              return (
                <button
                  key={`inspect-g-${gb.gameNumber}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`series-blueprint-tab-g${gb.gameNumber}`}
                  onClick={() => onSelectGameIdx(idx)}
                  className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] font-semibold cursor-pointer tabular-nums ${
                    active
                      ? "border-[#38BDF8] bg-[#38BDF8]/18 text-white"
                      : "border-white/10 bg-white/[0.03] text-[#94A3B8] hover:border-white/25 hover:text-white"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      gb.ourMapSide === "blue" ? "bg-[#3B82F6]" : "bg-[#EF4444]"
                    }`}
                  />
                  <span>Game {gb.gameNumber}</span>
                  <span
                    className={`rounded px-1 py-px text-[12px] font-bold ${
                      gb.winProb >= 0.52
                        ? "bg-[#10B981]/20 text-[#6EE7B7]"
                        : gb.winProb <= 0.48
                          ? "bg-[#F43F5E]/20 text-[#FDA4AF]"
                          : "bg-white/10 text-[#CBD5E1]"
                    }`}
                  >
                    {ourTag} {isWinPctSupported(gb.structuralRisk) ? `${Math.round(gb.winProb * 100)}%` : NO_WIN_PCT_LABEL}
                  </span>
                  {idx >= (isBo3 ? 2 : 3) && (
                    <span className="text-[12px] text-[#94A3B8]">{reachPct}% reach</span>
                  )}
                  {hasBanThreat && (
                    <span aria-label="Ban risk warning" className="h-2 w-2 rounded-full bg-amber-400" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] text-[#94A3B8] tabular-nums">
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-bold ${
                inspectedGameBp.ourMapSide === "blue"
                  ? "border-[#3B82F6]/40 bg-[#2563EB]/15 text-[#93C5FD]"
                  : "border-[#EF4444]/40 bg-[#DC2626]/15 text-[#FCA5A5]"
              }`}
            >
              <span>
                {ourTag}: {inspectedGameBp.ourMapSide === "blue" ? "Blue" : "Red"} ·{" "}
                {inspectedGameBp.ourIsFirstPick ? "1st Pick" : "2nd Pick"}
              </span>
            </span>
            <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5">
              {inspectedGameBp.priorBurnedCount} picks burned (bans reset)
            </span>
            <span
              className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                inspectedGameBp.netDraftEdgePct >= 0
                  ? "border-[#10B981]/30 bg-[#10B981]/12 text-[#6EE7B7]"
                  : "border-[#F43F5E]/30 bg-[#F43F5E]/12 text-[#FDA4AF]"
              }`}
            >
              Draft Δ {inspectedGameBp.netDraftEdgePct >= 0 ? "+" : ""}
              {inspectedGameBp.netDraftEdgePct.toFixed(1)}
              <Pp />
            </span>
          </div>
        </div>

        {/* Win% Driver Strip */}
        {(() => {
          const pg = inspectedGameBp.pregameBreakdown;
          const fp = inspectedGameBp.factorsPct;
          const fmtSigned = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}pp`;
          const preDrivers = [
            { label: "Elo", val: pg.eloDeltaPct ?? 0 },
            { label: inspectedGameBp.ourMapSide === "blue" ? "Blue Side" : "Red Side", val: pg.sideDeltaPct ?? 0 },
            { label: "Form", val: pg.formDeltaPct ?? 0 },
            ...(Math.abs(pg.orderDeltaPct ?? 0) >= 0.1
              ? [{ label: inspectedGameBp.ourIsFirstPick ? "1st Pick" : "2nd Pick", val: pg.orderDeltaPct ?? 0 }]
              : []),
          ].filter((d) => Math.abs(d.val) >= 0.1);
          const draftDrivers = [
            { label: "Comp & Tempo", val: fp.compStructure ?? 0 },
            { label: "Comfort", val: fp.comfortForm ?? 0 },
            { label: "Duo Synergy", val: fp.duoSynergy ?? 0 },
            { label: "Lane Matchup", val: (fp.laneCounter ?? 0) + (fp.laneGd14 ?? 0) },
            { label: "Fearless Pool", val: fp.fearlessPoolHealth ?? 0 },
          ]
            .filter((d) => Math.abs(d.val) >= 0.2)
            .sort((a, b) => Math.abs(b.val) - Math.abs(a.val))
            .slice(0, 3);
          return (
            <div
              data-testid="series-win-driver-strip"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 font-mono text-[12px] tabular-nums text-[#CBD5E1]"
            >
              <span className="inline-flex flex-wrap items-center gap-1">
                <span className="text-[#94A3B8]">
                  Pregame Base <strong className="text-white">{(inspectedGameBp.baselineProb * 100).toFixed(1)}%</strong>:
                </span>
                {preDrivers.map((d) => (
                  <span
                    key={`pre-${d.label}`}
                    className={`rounded px-1 py-px font-semibold ${
                      d.val >= 0 ? "bg-[#10B981]/14 text-[#6EE7B7]" : "bg-[#F43F5E]/14 text-[#FDA4AF]"
                    }`}
                  >
                    {d.label} {fmtSigned(d.val)}
                  </span>
                ))}
              </span>
              <span className="text-[#64748B] hidden sm:inline">→</span>
              <span className="inline-flex flex-wrap items-center gap-1">
                <span className="text-[#94A3B8]">
                  Draft Impact{" "}
                  <strong className={inspectedGameBp.netDraftEdgePct >= 0 ? "text-[#6EE7B7]" : "text-[#FDA4AF]"}>
                    {fmtSigned(inspectedGameBp.netDraftEdgePct)}
                  </strong>
                  :
                </span>
                {draftDrivers.length > 0 ? (
                  draftDrivers.map((d) => (
                    <span
                      key={`drf-${d.label}`}
                      className={`rounded px-1 py-px font-semibold ${
                        d.val >= 0 ? "bg-[#10B981]/14 text-[#6EE7B7]" : "bg-[#F43F5E]/14 text-[#FDA4AF]"
                      }`}
                    >
                      {d.label} {fmtSigned(d.val)}
                    </span>
                  ))
                ) : (
                  <span className="text-[#94A3B8]">Even draft</span>
                )}
              </span>
            </div>
          );
        })()}
        <StructuralRiskNote draftEdge={inspectedGameBp} ourTeam={ourTeam} oppTeam={oppTeam} tone="dark" />
        {inspectedGameBp.gameNumber >= 3 && (
          <p className="text-[12px] text-[#94A3B8]">{POOL_DEPTH_NOTE}.</p>
        )}
      </div>

      {/* 3-Column Tactical Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Col 1: Predicted Phase-1 Bans */}
        <div className="lg:col-span-4 rounded-xl border border-white/[0.08] bg-black/30 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#94A3B8]">
              <Ban className="h-3 w-3 text-[#FB7185]" />
              <span>Phase-1 Bans (G{inspectedGameBp.gameNumber})</span>
            </span>
          </div>

          <div className="space-y-1">
            <div className="font-mono text-[12px] font-semibold uppercase tracking-wide text-[#7DD3FC]">
              Our Ban Plan vs {oppTeam.team_name}
            </div>
            <div className="space-y-1">
              {inspectedGameBp.ourPredictedBans.map((b) => (
                <div
                  key={`our-ban-${b.champion}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-1"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" banned className="!h-5 !w-5" />
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-bold text-white leading-tight">{b.champion}</div>
                      <div className="text-[12px] text-[#94A3B8] leading-snug">{b.reason}</div>
                    </div>
                  </div>
                  {b.sourceTag === "pinch" || b.sourceTag === "choke" ? (
                    <span className="shrink-0 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/30 px-1.5 py-px font-mono text-[12px] font-bold uppercase tracking-wide text-[#7DD3FC]">
                      {b.sourceTag === "pinch" ? "Pinch" : "Choke"}
                    </span>
                  ) : (
                    <span
                      title={`Teams like us usually ban it ${b.probabilityPct}% of the time`}
                      className="shrink-0 font-mono text-[12px] font-semibold text-[#7DD3FC] tabular-nums cursor-help"
                    >
                      {evSizeLabel(b.evPp ?? 0)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1 pt-1 border-t border-white/[0.07]">
            <div className="font-mono text-[12px] font-semibold uppercase tracking-wide text-[#FDA4AF]">
              {possessive(oppTeam.team_name)} 3 Likely Bans vs Us
            </div>
            <div className="space-y-1">
              {inspectedGameBp.oppPredictedBans.map((b) => (
                <div
                  key={`opp-ban-${b.champion}`}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 ${
                    b.threatensPlannedRole
                      ? "border-amber-400/45 bg-amber-500/[0.1]"
                      : "border-white/[0.07] bg-white/[0.03]"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" banned className="!h-5 !w-5" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-[12px] font-bold text-white leading-tight">{b.champion}</span>
                        {b.threatensPlannedRole && (
                          <span className="shrink-0 rounded bg-amber-400/25 px-1 py-px font-mono text-[12px] font-bold text-amber-200">
                            Hits our {roleLabel(b.threatensPlannedRole, locale)}!
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[#94A3B8] leading-snug">{b.reason}</div>
                    </div>
                  </div>
                  {b.sourceTag === "pinch" || b.sourceTag === "choke" ? (
                    <span className="shrink-0 rounded bg-[#F43F5E]/18 border border-[#F43F5E]/35 px-1.5 py-px font-mono text-[12px] font-bold uppercase tracking-wide text-[#FDA4AF]">
                      {b.sourceTag === "pinch" ? "Pinch" : "Choke"}
                    </span>
                  ) : (
                    <span className="shrink-0 font-mono text-[12px] font-semibold text-[#FDA4AF] tabular-nums">
                      {b.probabilityPct}% B1
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Col 2: Comp Story & 5-Axis */}
        <div className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-black/30 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#94A3B8]">
              <Sparkles className="h-3 w-3 text-[#A78BFA]" />
              <span>Comp Story &amp; Win Condition</span>
            </span>
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[12px] font-bold ${
                inspectedGameBp.clockOwner === "ours"
                  ? "bg-[#10B981]/18 text-[#6EE7B7]"
                  : inspectedGameBp.clockOwner === "opp"
                    ? "bg-[#F43F5E]/18 text-[#FDA4AF]"
                    : "bg-white/10 text-[#CBD5E1]"
              }`}
            >
              {inspectedGameBp.clockOwner === "ours"
                ? "Late Clock: Ours"
                : inspectedGameBp.clockOwner === "opp"
                  ? "Late Clock: Opp"
                  : "Even Scaling Clock"}
            </span>
          </div>

          {(() => {
            const ourIsBlue = inspectedGameBp.ourMapSide === "blue";
            const ourSideWord = ourIsBlue ? "Blue" : "Red";
            const oppSideWord = ourIsBlue ? "Red" : "Blue";
            return (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${
                    ourIsBlue
                      ? "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#E0F2FE]"
                      : "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FECDD3]"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full shrink-0 ${ourIsBlue ? "bg-[#3B82F6]" : "bg-[#EF4444]"}`} />
                  <span>
                    <strong className="font-mono text-[12px] mr-1">{ourTag} ({ourSideWord}):</strong>
                    {inspectedGameBp.ourIdentity.label} ({inspectedGameBp.ourIdentity.spikeWindow})
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-[#64748B] font-mono text-[12px]">vs</span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${
                      ourIsBlue
                        ? "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FECDD3]"
                        : "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#E0F2FE]"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full shrink-0 ${ourIsBlue ? "bg-[#EF4444]" : "bg-[#3B82F6]"}`} />
                    <span>
                      <strong className="font-mono text-[12px] mr-1">{oppTag} ({oppSideWord}):</strong>
                      {inspectedGameBp.oppIdentity.label}
                    </span>
                  </span>
                </span>
              </div>
            );
          })()}

          <div className="space-y-1">
            <p className="text-[12px] font-semibold text-white leading-snug">{inspectedGameBp.winCondHeadline}</p>
            <p className="text-[12px] text-[#CBD5E1] leading-snug">{inspectedGameBp.clashPlan}</p>
          </div>

          {inspectedGameBp.fiveAxis.ready && (
            <div className="space-y-1.5 pt-1 border-t border-white/[0.07]">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 font-mono text-[12px] tabular-nums">
                {inspectedGameBp.fiveAxis.axes.map((ax) => (
                  <div
                    key={ax.key}
                    className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-1.5 py-1 text-center"
                  >
                    <div className="text-[12px] text-[#94A3B8]">
                      {ax.key === "prio" ? "Prio" : ax.key === "frontline" ? "Front" : ax.key === "engage" ? "Engage" : ax.key === "range" ? "Range" : "Scale"}
                    </div>
                    <div className="mt-0.5 font-bold">
                      <span className={ax.winner === "ours" ? "text-[#6EE7B7]" : ax.winner === "opp" ? "text-[#94A3B8]" : "text-white"}>
                        {ax.ourScore.toFixed(1)}
                      </span>
                      <span className="text-[#64748B] mx-0.5 text-[12px]">vs</span>
                      <span className={ax.winner === "opp" ? "text-[#FDA4AF]" : "text-[#94A3B8]"}>
                        {ax.oppScore.toFixed(1)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Col 3: Enemy Threat Watch & Plan B */}
        <div className="lg:col-span-3 rounded-xl border border-white/[0.08] bg-black/30 p-3 flex flex-col justify-between gap-2.5">
          <div className="space-y-2.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#94A3B8]">
              <ShieldAlert className="h-3 w-3 text-amber-300" />
              <span>Enemy Watch &amp; Plan B</span>
            </span>

            {inspectedGameBp.enemyTopThreat && (
              <div className="rounded-lg border border-[#F43F5E]/25 bg-[#F43F5E]/[0.06] p-2 space-y-1">
                <div className="font-mono text-[12px] font-bold uppercase text-[#FDA4AF]">
                  Key {oppTeam.team_name} Threat
                </div>
                <div className="flex items-center gap-2">
                  <ChampAvatar name={inspectedGameBp.enemyTopThreat.champion} ddKey={model.champions[inspectedGameBp.enemyTopThreat.champion]?.dd_key} size="xs" className="!h-6 !w-6" />
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-bold text-white leading-tight">{inspectedGameBp.enemyTopThreat.champion}</div>
                    <div className="font-mono text-[12px] text-[#CBD5E1] leading-snug">
                      {inspectedGameBp.enemyTopThreat.playerName} ({roleLabel(inspectedGameBp.enemyTopThreat.role, locale)})
                      {inspectedGameBp.enemyTopThreat.games > 0
                        ? ` · ${stageRecordFromWr(inspectedGameBp.enemyTopThreat.games, (inspectedGameBp.enemyTopThreat.wrPct ?? 0) / 100)}`
                        : " · Meta"}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {inspectedGameBp.contingencyPivot ? (
              <div className="rounded-lg border border-amber-400/35 bg-amber-500/[0.08] p-2 space-y-1.5">
                <div className="font-mono text-[12px] font-bold uppercase text-amber-300">
                  If {inspectedGameBp.contingencyPivot.threatenedChamp} Banned / Stolen
                </div>
                <p className="text-[12px] text-[#E2E8F0] leading-snug">{inspectedGameBp.contingencyPivot.reason}</p>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <ChampAvatar name={inspectedGameBp.contingencyPivot.backupChamp} ddKey={model.champions[inspectedGameBp.contingencyPivot.backupChamp]?.dd_key} size="xs" className="!h-5 !w-5" />
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-bold text-[#6EE7B7] leading-tight">
                      Pivot → {inspectedGameBp.contingencyPivot.backupChamp}
                    </div>
                    <div className="text-[12px] text-[#CBD5E1] leading-snug">{inspectedGameBp.contingencyPivot.backupReason}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const pv = inspectedGameBp.contingencyPivot!;
                    if (pv.pairedSwap) {
                      onApplyPackageToGame(
                        safeInspectedIdx,
                        {
                          [pv.role]: pv.backupChamp,
                          [pv.pairedSwap.role]: pv.pairedSwap.toChamp,
                        },
                        `${roleLabel(pv.role, locale)} → ${pv.backupChamp} + ${roleLabel(pv.pairedSwap.role, locale)} → ${pv.pairedSwap.toChamp}`
                      );
                    } else {
                      onSetCellChamp(safeInspectedIdx, "our", pv.role, pv.backupChamp);
                    }
                  }}
                  className="tactical-btn w-full inline-flex items-center justify-center gap-1 rounded-lg bg-amber-400/20 border border-amber-300/45 px-2 py-1 font-mono text-[12px] font-bold text-amber-100 hover:bg-amber-400/35 cursor-pointer"
                >
                  <span>
                    Swap {roleLabel(inspectedGameBp.contingencyPivot.role, locale)} →{" "}
                    {inspectedGameBp.contingencyPivot.backupChamp}
                  </span>
                </button>
              </div>
            ) : (
              <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/[0.07] p-2 text-[12px] text-[#6EE7B7]">
                Low ban-conflict risk — none of our planned Game {inspectedGameBp.gameNumber} picks sit in{" "}
                {possessive(oppTeam.team_name)} top Phase-1 ban sheet.
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onLaunchGame(inspectedGameBp.gameNumber)}
            className="tactical-btn w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#38BDF8]/45 bg-[#38BDF8]/16 px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#38BDF8] hover:text-[#05070B] cursor-pointer"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Launch Game {inspectedGameBp.gameNumber} Live</span>
          </button>
        </div>
      </div>
    </section>
  );
});
