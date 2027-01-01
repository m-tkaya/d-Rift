"use client";

import React, { memo } from "react";
import { Activity, Flame } from "lucide-react";
import { Pp } from "./Term";
import {
  ROLES,
  type Bo5PoolErosionReport,
} from "@/lib/draft-engine";
import { formatWinPct } from "@/lib/pro-coach";
import type {
  MatchupDeepSeriesComparison,
  SeriesFullBlueprintReport,
} from "@/lib/pro-coach";
import { hasPlayerData, MIN_GAMES_FOR_WR_PCT } from "@/lib/player-data";
import { possessive, roleLabel } from "@/lib/i18n";
import type { Locale, PlayerProfile, Role, TeamDossier } from "@/lib/types";

interface PoolErosionViewProps {
  isBo3: boolean;
  numGames: number;
  formatTag: string;
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  monteCarloErosion: Bo5PoolErosionReport;
  mcWorkerActive: boolean;
  seriesBlueprint: SeriesFullBlueprintReport;
  deepSeriesComparison: MatchupDeepSeriesComparison;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  locale: Locale;
}

/**
 * Modular 2,000-Series Monte Carlo Pool Erosion & Deep-Series Reality Check (Workstream 4).
 * Clickable starter names open PlayerPoolDrawer for instant what-if testing.
 */
export const PoolErosionView = memo(function PoolErosionView({
  isBo3,
  numGames,
  formatTag,
  ourTeam,
  ourLineup,
  monteCarloErosion,
  mcWorkerActive,
  seriesBlueprint,
  deepSeriesComparison,
  onOpenPlayerPool,
  locale,
}: PoolErosionViewProps) {
  const visibleGames = isBo3
    ? monteCarloErosion.games.slice(0, 3)
    : monteCarloErosion.games;
  const W = 620;
  const H = 172;
  const padL = 38;
  const padR = 26;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxVal = Math.max(10, ...visibleGames.map((g) => g.totalComfortP90));
  const xDenom = Math.max(1, visibleGames.length - 1);
  const xFor = (i: number) => padL + (i / xDenom) * plotW;
  const yFor = (v: number) => padT + plotH - (v / maxVal) * plotH;

  const medPts = visibleGames.map((g, i) => `${xFor(i).toFixed(1)},${yFor(g.totalComfortMedian).toFixed(1)}`);
  const upperPts = visibleGames.map((g, i) => `${xFor(i).toFixed(1)},${yFor(g.totalComfortP90).toFixed(1)}`);
  const lowerPts = [...visibleGames]
    .reverse()
    .map((g, revIdx) => {
      const i = xDenom - revIdx;
      return `${xFor(i).toFixed(1)},${yFor(g.totalComfortP10).toFixed(1)}`;
    });
  const bandPolygon = [...upperPts, ...lowerPts].join(" ");
  const yTicks = [0, Math.round(maxVal / 2), maxVal];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#38BDF8]" />
            <h2 className="font-display text-[17px] font-bold text-white">
              Series Pool Erosion (G1 → G{numGames})
            </h2>
            <span
              title="Deterministic Mulberry32 Monte Carlo Web Worker engine"
              className="rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#7DD3FC] tabular-nums"
            >
              {monteCarloErosion.simulations.toLocaleString("en-US")} Series ·{" "}
              {mcWorkerActive ? "Live Worker" : "Seeded"}
            </span>
          </div>
          <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
            Simulates {monteCarloErosion.simulations.toLocaleString("en-US")} Hard Fearless {formatTag} series to forecast {possessive(ourTeam.team_name)} surviving comfort pool (median + 10th–90th percentile band) and Off-Comfort Risk.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums">
          {isBo3 ? (
            <>
              <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                Reach G3 <strong className="text-[#7DD3FC]">{((seriesBlueprint.outcomeProbs.reachProbs[2] ?? 0.5) * 100).toFixed(1)}%</strong>
              </span>
              <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                Bo3 Win <strong className="text-[#6EE7B7]">{formatWinPct(seriesBlueprint.outcomeProbs.seriesWinProb).our}</strong>
              </span>
              <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#94A3B8]">
                Avg <strong className="text-white">{seriesBlueprint.outcomeProbs.expectedGames.toFixed(1)} games</strong>
              </span>
            </>
          ) : (
            <>
              <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                Reach G4 <strong className="text-white">{((seriesBlueprint.outcomeProbs.reachProbs[3] ?? monteCarloErosion.reach.reachProbs[3]) * 100).toFixed(1)}%</strong>
              </span>
              <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                Reach G5 <strong className="text-[#7DD3FC]">{((seriesBlueprint.outcomeProbs.reachProbs[4] ?? monteCarloErosion.reach.reachProbs[4]) * 100).toFixed(1)}%</strong>
              </span>
              <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#94A3B8]">
                Expected games <strong className="text-white">{seriesBlueprint.outcomeProbs.expectedGames.toFixed(2)}</strong>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Theme-Adaptive SVG Erosion Curve (WCAG >= 7:1 in BOTH Studio Light & Obsidian Dark) */}
      <div className="rounded-2xl border border-[#E4E7EC] bg-[#F8F9FA] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 font-mono text-[12px]">
          <span className="text-[#475467]">
            {ourTeam.team_name} Total Surviving Comfort Pool (5 Roles Combined)
          </span>
          <div className="flex items-center gap-3 text-[12px] text-[#475467]">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2 w-4 rounded-sm bg-[#0284C7]/20 border border-[#0284C7]/50" />
              <span>Likely range (80% of simulations)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-[#0284C7]" />
              <span className="font-semibold text-[#0B0F17]">Median</span>
            </span>
          </div>
        </div>

        {/* On a phone the chart scrolls sideways, so its labels keep their size. */}
        <div tabIndex={0} role="group" aria-label="Pool erosion chart" className="overflow-x-auto pt-2">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${ourTeam.team_name} Monte Carlo Pool Erosion G1 to G${numGames} curve`}
          className="w-full min-w-[620px] h-auto max-h-[190px] overflow-visible"
          data-testid="bo5-erosion-svg"
        >
          {yTicks.map((tv) => {
            const y = yFor(tv);
            return (
              <g key={`yt-${tv}`}>
                <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--erosion-grid)" strokeDasharray="3 3" />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fill="var(--erosion-sub-text)" fontSize="12" fontFamily="monospace">
                  {tv}
                </text>
              </g>
            );
          })}
          <polygon points={bandPolygon} fill="var(--erosion-band-fill)" stroke="var(--erosion-band-stroke)" strokeWidth="1" />
          <polyline fill="none" stroke="var(--erosion-line)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" points={medPts.join(" ")} />
          {visibleGames.map((g, i) => {
            const cx = xFor(i);
            const cy = yFor(g.totalComfortMedian);
            const reachVal = seriesBlueprint.outcomeProbs.reachProbs[i] ?? g.reachProb;
            const reachPct = Math.round(reachVal * 100);
            return (
              <g key={`pt-${g.gameNumber}`}>
                <circle cx={cx} cy={cy} r="4.5" fill="var(--erosion-dot-fill)" stroke="var(--erosion-line)" strokeWidth="2.2" />
                <text x={cx} y={cy - 10} textAnchor="middle" fill="var(--erosion-val-text)" fontSize="12" fontWeight="700" fontFamily="monospace">
                  {g.totalComfortMedian}
                </text>
                <text x={cx} y={H - 16} textAnchor="middle" fill="var(--erosion-axis-text)" fontSize="12" fontWeight="700" fontFamily="monospace">
                  G{g.gameNumber}
                </text>
                <text x={cx} y={H - 4} textAnchor="middle" fill="var(--erosion-sub-text)" fontSize="12" fontFamily="monospace">
                  {reachPct}% reach
                </text>
              </g>
            );
          })}
        </svg>
        </div>
      </div>

      {/* Per-Role Late-Series Off-Comfort Risk Strip (with clickable player names + baseline stress bars) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums">
        {ROLES.map((r) => {
          const g1 = monteCarloErosion.games[0].byRole[r];
          const endGameIdx = isBo3 ? 2 : 4;
          const gEnd = monteCarloErosion.games[endGameIdx].byRole[r];
          const lateRisk = isBo3
            ? gEnd.thinPickRiskPct
            : monteCarloErosion.g45ByRoleThinPickRiskPct[r];
          // No GRID games means the risk is unknown, not 100%.
          const known = hasPlayerData(ourLineup[r]);
          const highRisk = known && lateRisk >= 55;
          const medRisk = known && lateRisk >= 30 && lateRisk < 55;
          return (
            <div
              key={`mc-role-${r}`}
              className={`rounded-xl border p-2.5 space-y-1.5 ${
                highRisk
                  ? "border-[#F43F5E]/40 bg-[#F43F5E]/[0.08]"
                  : medRisk
                    ? "border-amber-400/35 bg-amber-500/[0.06]"
                    : "border-white/[0.08] bg-white/[0.03]"
              }`}
            >
              <div className="flex items-center justify-between text-[12px]">
                <span className="uppercase font-bold text-[#38BDF8]">{roleLabel(r, locale)}</span>
                <span className={`font-bold ${!known ? "text-[#94A3B8]" : highRisk ? "text-[#FB7185]" : medRisk ? "text-amber-300" : "text-[#34D399]"}`}>
                  {known ? `${lateRisk.toFixed(0)}% risk` : "no data"}
                </span>
              </div>
              {onOpenPlayerPool ? (
                <button
                  type="button"
                  onClick={() => onOpenPlayerPool("our", r)}
                  className="truncate block max-w-full text-left font-sans text-[12px] font-bold text-white hover:text-[#38BDF8] hover:underline cursor-pointer"
                >
                  {g1.playerName}
                </button>
              ) : (
                <div className="truncate font-sans text-[12px] font-bold text-white">{g1.playerName}</div>
              )}
              <div className="relative h-1.5 w-full rounded-full bg-white/[0.1] overflow-hidden">
                <span aria-hidden="true" className="absolute left-1/2 top-0 bottom-0 w-px bg-white/30" />
                <div
                  style={{ width: `${known ? Math.min(100, lateRisk) : 0}%` }}
                  className={`h-full rounded-full ${highRisk ? "bg-[#F43F5E]" : medRisk ? "bg-[#F59E0B]" : "bg-[#10B981]"}`}
                />
              </div>
              <div className="text-[12px] text-[#94A3B8]">
                {known ? (
                  <>
                    G1 {g1.median} → G{numGames} {gEnd.median}{" "}
                    <span className="text-[#64748B]">({gEnd.p10}–{gEnd.p90})</span>
                  </>
                ) : (
                  "No GRID games to rate"
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Deep-Series Reality Check */}
      <div
        data-testid="bo5-deep-series-decay"
        className="rounded-2xl border border-white/[0.08] bg-black/25 p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" />
            <h3 className="font-display text-[13.5px] font-bold text-white">
              {isBo3
                ? "Late-Series Reality Check (G1–2 → Fearless G3+)"
                : "Deep-Series Reality Check (G1–2 → Fearless G3–5)"}
            </h3>
          </div>
          <span className="font-mono text-[12px] text-[#94A3B8]">Verified GRID Game-Number Splits</span>
        </div>
        <p className="text-[12px] text-[#CBD5E1] leading-snug">{deepSeriesComparison.summaryLine}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 font-mono tabular-nums">
          {(
            [
              { side: "ours" as const, data: deepSeriesComparison.ours, accent: "text-[#7DD3FC]" },
              { side: "opp" as const, data: deepSeriesComparison.opp, accent: "text-[#FDA4AF]" },
            ] as const
          ).map(({ side, data, accent }) => {
            const fmtGd = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v}g`);
            const verdictBadgeCls =
              data.verdict === "surges"
                ? "border-[#10B981]/40 bg-[#10B981]/16 text-[#6EE7B7]"
                : data.verdict === "decays"
                  ? "border-[#F43F5E]/40 bg-[#F43F5E]/16 text-[#FDA4AF]"
                  : data.verdict === "steady"
                    ? "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#7DD3FC]"
                    : "border-white/15 bg-white/[0.05] text-[#94A3B8]";
            return (
              <div key={`decay-${side}`} className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-sans text-[12px] font-bold ${accent}`}>{data.teamName}</span>
                  <span className={`shrink-0 rounded-full border px-2 py-px text-[12px] font-bold ${verdictBadgeCls}`}>
                    {data.verdictLabel}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#E2E8F0]">
                  <span>
                    <span className="text-[#94A3B8]">G1–2:</span>{" "}
                    <strong>{data.g12WrPct !== null && data.g12Games >= MIN_GAMES_FOR_WR_PCT ? `${data.g12WrPct}%` : "—"}</strong>{" "}
                    <span className="text-[#94A3B8]">({data.g12Wins}–{data.g12Games - data.g12Wins}) · {fmtGd(data.g12AvgGd14)}</span>
                  </span>
                  <span className="text-[#64748B]">→</span>
                  <span>
                    <span className="text-[#94A3B8]">{isBo3 ? "G3:" : "G3–5:"}</span>{" "}
                    <strong>{data.g35WrPct !== null && data.g35Games >= MIN_GAMES_FOR_WR_PCT ? `${data.g35WrPct}%` : "—"}</strong>{" "}
                    <span className="text-[#94A3B8]">({data.g35Wins}–{data.g35Games - data.g35Wins}) · {fmtGd(data.g35AvgGd14)}</span>
                  </span>
                </div>
                {(data.wrDeltaPp !== null || data.gd14Delta !== null) && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                    {data.wrDeltaPp !== null && (
                      <span
                        className={`rounded px-1.5 py-px font-bold ${
                          data.wrDeltaPp >= 5
                            ? "bg-[#10B981]/18 text-[#6EE7B7]"
                            : data.wrDeltaPp <= -5
                              ? "bg-[#F43F5E]/18 text-[#FDA4AF]"
                              : "bg-white/[0.06] text-[#CBD5E1]"
                        }`}
                      >
                        {data.wrDeltaPp >= 0 ? "+" : ""}
                        {data.wrDeltaPp}
                        <Pp /> WR
                      </span>
                    )}
                    {data.gd14Delta !== null && (
                      <span className="rounded bg-white/[0.06] px-1.5 py-px font-bold text-[#CBD5E1]">
                        {data.gd14Delta >= 0 ? "+" : ""}
                        {data.gd14Delta}g @14m
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
