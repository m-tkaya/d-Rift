"use client";

import React, { useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { getSummonersRiftMapUrl, MIN_LANE_CALL_GAMES } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type { Locale, MapSide, ScenarioSlice, TeamMacroProfile } from "@/lib/types";

type InspectZone = "overview" | "grubs" | "dragon" | "top" | "mid" | "bot";

interface RiftMacroMapProps {
  teamName: string;
  macro: TeamMacroProfile;
  scenarioSummary?: ScenarioSlice["summary"];
  scenarioLabel?: string;
  perspectiveSide?: MapSide;
  conditionedJungler?: string | null;
  overrideStartTopProb?: number;
  overrideGrubRate?: number;
  overrideDrakeRate?: number;
  overrideSampleN?: number;
  overridePrimaryGank?: "top" | "mid" | "bot" | null;
  draftShiftNote?: string;
  compact?: boolean;
  /** Hides the verbose inline zone-detail box when the parent panel already renders its own objective telemetry strip (e.g. PrepBrief above-the-fold). */
  hideZoneCard?: boolean;
  season?: 15 | 16;
  locale: Locale;
}

/**
 * Quiet-Luxury Broadcast Analyst Desk Summoner's Rift Telestrator (V2).
 * 100% synchronized with the active scenario slice (`kill_cells`, `first_grubs_rate`,
 * `first_dragon_rate`, `plate_shares`, `first_gank_shares`, `jungle_start_top_rate`)
 * and calibrated to Season 16 (`0:55 camps / 2:55 Scuttle / 8:00 Voidgrubs`) or Season 15 (`1:30 camps / 6:00 Voidgrubs`).
 */
export function RiftMacroMap({
  teamName,
  macro,
  scenarioSummary,
  scenarioLabel,
  perspectiveSide,
  conditionedJungler,
  overrideStartTopProb,
  overrideGrubRate,
  overrideDrakeRate,
  overrideSampleN,
  overridePrimaryGank,
  draftShiftNote,
  compact = false,
  hideZoneCard = false,
  season = 16,
  locale,
}: RiftMacroMapProps) {
  const seasonLabel = season === 15 ? "Season 15 · 2025 data" : "Season 16";
  const campStartLabel = season === 15 ? "1:30" : "0:55";
  const scuttleTimerLabel = season === 15 ? "3:30" : "2:55";
  const grubsTimerLabel = season === 15 ? "6:00" : "8:00";
  const [mapImgFailed, setMapImgFailed] = useState(false);
  const [activeZone, setActiveZone] = useState<InspectZone>("overview");
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showGanks, setShowGanks] = useState(true);
  const [showPlates, setShowPlates] = useState(true);
  const [showObjectives, setShowObjectives] = useState(true);
  const [isExpandedModal, setIsExpandedModal] = useState(false);
  const expandedDialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(isExpandedModal, expandedDialogRef);

  useEffect(() => {
    if (!isExpandedModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsExpandedModal(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isExpandedModal]);

  // Pull from scenarioSummary when active so EVERY layer matches the selected scenario 100%!
  const scenarioHasKillCells = Boolean(scenarioSummary && scenarioSummary.kill_cells && scenarioSummary.kill_cells.length > 0);
  const killCells = scenarioSummary
    ? scenarioHasKillCells
      ? scenarioSummary.kill_cells
      : macro.kill_cells
    : macro.kill_cells;
  const usingFallbackHeatmap = Boolean(scenarioSummary && !scenarioHasKillCells && macro.kill_cells.length > 0);
  const maxCell = Math.max(1, ...killCells.map((c) => c[2]));

  const startTop =
    overrideStartTopProb ??
    (scenarioSummary ? scenarioSummary.jungle_start_top_rate : macro.jungle_start_top.rate) ??
    0.5;
  const startBot = Math.max(0, 1 - startTop);
  const startTopPct = Math.round(startTop * 100);
  const startBotPct = Math.max(0, 100 - startTopPct);

  const gankShares = scenarioSummary ? scenarioSummary.first_gank_shares : macro.first_gank_shares;
  const gankN = scenarioSummary ? scenarioSummary.first_gank_n : macro.first_gank_n;
  const computedPrimaryGank: "top" | "mid" | "bot" | null =
    overridePrimaryGank !== undefined
      ? overridePrimaryGank
      : gankN >= MIN_LANE_CALL_GAMES
        ? ([...(["top", "mid", "bot"] as const)]).sort((a, b) => gankShares[b] - gankShares[a])[0]
        : null;

  const plates = scenarioSummary ? scenarioSummary.plate_shares : macro.plate_shares_0_14m;
  const platesN = scenarioSummary ? scenarioSummary.plates_total_n : macro.plates_total_n;
  // Largest-remainder rounding guarantees Top% + Mid% + Bot% === 100% whenever platesN > 0
  const platePcts: Record<"top" | "mid" | "bot", number> = (() => {
    const rawSum = plates.top + plates.mid + plates.bot;
    if (platesN <= 0 || rawSum <= 0) return { top: 0, mid: 0, bot: 0 };
    const lanes = ["top", "mid", "bot"] as const;
    const exact = lanes.map((ln) => (plates[ln] / rawSum) * 100);
    const floors = exact.map((v) => Math.floor(v));
    let rem = 100 - floors.reduce((a, b) => a + b, 0);
    const order = [0, 1, 2].sort((i, j) => exact[j] - floors[j] - (exact[i] - floors[i]));
    for (let k = 0; k < order.length && rem > 0; k++, rem--) {
      floors[order[k]] += 1;
    }
    return { top: floors[0], mid: floors[1], bot: floors[2] };
  })();
  const isRedPerspectiveSlice =
    perspectiveSide === "red" || Boolean(scenarioLabel && /\bred\b/i.test(scenarioLabel));
  const grubRate =
    overrideGrubRate ?? (scenarioSummary ? scenarioSummary.first_grubs_rate : macro.first_grubs.rate);
  const drakeRate =
    overrideDrakeRate ?? (scenarioSummary ? scenarioSummary.first_dragon_rate : macro.first_dragon.rate);
  const fbRate = scenarioSummary ? scenarioSummary.first_blood_rate : macro.first_blood.rate;
  const gamesN = scenarioSummary ? scenarioSummary.games : macro.games;
  const objSampleN = overrideSampleN ?? gamesN;

  const mapUrl = getSummonersRiftMapUrl();
  const innerOffset = 12;
  const innerSize = 276;
  const cellSize = innerSize / 24;

  // Real data-driven 5-waypoint 2D jungle pathing polylines (0:55 -> 3:30).
  // `ingest.py` normalizes Red-side coords across the anti-diagonal `(u, v) -> (1 - v, 1 - u)` so team base
  // is (0, 0). When displaying an explicit Red-Side view (Red Base top-right), apply the exact involution
  // `(u, v) -> (1 - v, 1 - u)` so Red-side jungle paths & skirmishes map cleanly into Red's real top-right jungle!
  const rawPathTop = scenarioSummary?.jungle_path_top ?? macro.jungle_path_top ?? [];
  const rawPathBot = scenarioSummary?.jungle_path_bot ?? macro.jungle_path_bot ?? [];
  const uvToSvg = ([uRaw, vRaw]: [number, number]): [number, number] => {
    const u = isRedPerspectiveSlice ? 1 - vRaw : uRaw;
    const v = isRedPerspectiveSlice ? 1 - uRaw : vRaw;
    return [innerOffset + u * innerSize, innerOffset + innerSize - v * innerSize];
  };
  const topPolylinePts = rawPathTop.map(uvToSvg);
  const botPolylinePts = rawPathBot.map(uvToSvg);
  const hasRealPath = topPolylinePts.length >= 2 || botPolylinePts.length >= 2;
  const primaryPts = startTop >= 0.5 ? topPolylinePts : botPolylinePts;
  const secondaryPts = startTop >= 0.5 ? botPolylinePts : topPolylinePts;
  const buildSmoothPath = (pts: Array<[number, number]>) =>
    pts.length < 2
      ? null
      : pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");

  const primaryPathD = buildSmoothPath(primaryPts);
  const secondaryPathD = buildSmoothPath(secondaryPts);

  const jglTopPillXY: [number, number] = isRedPerspectiveSlice ? [168, 66] : [82, 134];
  const jglBotPillXY: [number, number] = isRedPerspectiveSlice ? [218, 166] : [132, 234];
  const jungleStartXY: [number, number] = startTop >= 0.5 ? jglTopPillXY : jglBotPillXY;
  const gankTargetXY: Record<"top" | "mid" | "bot", [number, number]> = {
    top: [44, 52],
    mid: [150, 150],
    bot: [246, 248],
  };
  const riverPivotXY: [number, number] =
    computedPrimaryGank === "top"
      ? [102, 82]
      : computedPrimaryGank === "mid"
        ? [150, 150]
        : [198, 198];
  const fallbackBezierPath =
    !hasRealPath && computedPrimaryGank
      ? `M ${jungleStartXY[0]} ${jungleStartXY[1]} Q ${riverPivotXY[0]} ${riverPivotXY[1]} ${gankTargetXY[computedPrimaryGank][0]} ${gankTargetXY[computedPrimaryGank][1]}`
      : null;

  const ringCircumference = 2 * Math.PI * 16;

  const renderZoneDetail = () => {
    switch (activeZone) {
      case "grubs":
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#E4E4E7]">
              Voidgrubs Control ({grubsTimerLabel} spawn · majority):{" "}
              <strong className="font-mono text-[#C4B5FD]">{Math.round(grubRate * 100)}%</strong>
            </span>
            <span className="font-mono text-[12px] text-[#8E8E99] tabular-nums">
              {conditionedJungler && overrideGrubRate !== undefined
                ? `${conditionedJungler} · ${objSampleN} games`
                : scenarioLabel
                  ? `${scenarioLabel} · ${gamesN} games`
                  : `${macro.first_grubs.k}/${macro.first_grubs.n} games`}
            </span>
          </div>
        );
      case "dragon":
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#E4E4E7]">
              First Dragon Pit:{" "}
              <strong className="font-mono text-[#34D399]">{Math.round(drakeRate * 100)}%</strong>
            </span>
            <span className="font-mono text-[12px] text-[#8E8E99] tabular-nums">
              {conditionedJungler && overrideDrakeRate !== undefined
                ? `${conditionedJungler} · ${objSampleN} games`
                : scenarioLabel
                  ? `${scenarioLabel} · ${gamesN} games`
                  : `${macro.first_dragon.k}/${macro.first_dragon.n} games`}
            </span>
          </div>
        );
      case "top":
      case "mid":
      case "bot": {
        const laneLbl = roleLabel(activeZone, locale);
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#E4E4E7]">
              {laneLbl}:{" "}
              <strong className="font-mono text-[#F0D59B]">{platePcts[activeZone]}%</strong>{" "}
              outer plates ({platesN} plates)
            </span>
            <span className="font-mono text-[12px] text-[#8E8E99] tabular-nums">
              1st Gank:{" "}
              {gankN >= 2 ? `${Math.round(gankShares[activeZone] * 100)}% (${gankN} games)` : t(locale, "insufficient_gank_data")}
            </span>
          </div>
        );
      }
      default:
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[#C4C4CC]">
              {conditionedJungler ? (
                <>
                  Conditioned on{" "}
                  <strong className="text-[#F0D59B]">{conditionedJungler}</strong>
                  {overrideSampleN ? ` (${overrideSampleN} games)` : ""}
                </>
              ) : (
                <>
                  <strong className="text-[#F6F5F1]">{teamName}</strong>{" "}
                  {scenarioLabel ? `(${scenarioLabel})` : ""} · inspect pit or lane
                </>
              )}
            </span>
            <span className="font-mono text-[12px] text-[#8E8E99] tabular-nums">
              {t(locale, "first_blood")} {Math.round(fbRate * 100)}% ({gamesN} games)
            </span>
          </div>
        );
    }
  };

  const renderLayerTogglePills = (darkSurface = false) => (
    <div className="flex flex-wrap items-center gap-1.5">
      {(
        [
          [showHeatmap, () => setShowHeatmap((v) => !v), t(locale, "layer_heatmap"), "#E5485E"],
          [
            showGanks,
            () => setShowGanks((v) => !v),
            `2D Jungle Path (${campStartLabel}–${scuttleTimerLabel})`,
            "#D9B36C",
          ],
          [showPlates, () => setShowPlates((v) => !v), t(locale, "layer_plates"), "#F0D59B"],
          [
            showObjectives,
            () => setShowObjectives((v) => !v),
            `${grubsTimerLabel} Grubs / Drake`,
            "#10B981",
          ],
        ] as const
      ).map(([active, toggle, label, dot]) => (
        <button
          key={label}
          type="button"
          aria-pressed={active}
          onClick={toggle}
          className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] uppercase tracking-wider cursor-pointer ${
            darkSurface
              ? active
                ? "border-white/25 bg-white/12 text-white font-semibold shadow-sm"
                : "border-white/10 bg-white/[0.03] text-[#94A3B8] hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
              : active
                ? "border-[#38BDF8]/40 bg-[#38BDF8]/15 text-white font-semibold shadow-sm"
                : "border-white/12 bg-white/[0.04] text-[#94A3B8] hover:border-white/25 hover:bg-white/[0.08] hover:text-white"
          }`}
        >
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{
              backgroundColor: active ? dot : "transparent",
              border: active ? "none" : `1.5px solid #94A3B8`,
              boxShadow: active ? `0 0 6px ${dot}99` : "none",
            }}
          />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );

  const renderMapCanvas = (sizeCls: string, idSuffix: string) => (
    <div
      className={`obsidian-stage relative mx-auto w-full ${sizeCls} aspect-square overflow-hidden rounded-xl border border-white/[0.09] bg-[#080B10] shadow-[inset_0_0_28px_rgba(0,0,0,0.8)]`}
    >
      {!mapImgFailed && mapUrl && (
        <img
          src={mapUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setMapImgFailed(true)}
          className="pointer-events-none absolute inset-[4%] h-[92%] w-[92%] rounded-md object-cover brightness-[0.58] contrast-[1.16] saturate-[0.72] select-none"
        />
      )}

      <div
        className="pointer-events-none absolute inset-[4%] rounded-md"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgba(8,11,16,0.06) 44%, rgba(8,11,16,0.68) 100%)",
        }}
      />

      <svg
        viewBox="0 0 300 300"
        className="relative z-10 h-full w-full"
        role="img"
        aria-label={`${teamName} Summoner's Rift Telestrator`}
      >
        <defs>
          <filter id={`heat-blur-${idSuffix}`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5.0" />
          </filter>
          <marker
            id={`telestrator-arrow-${idSuffix}`}
            markerWidth="7"
            markerHeight="7"
            refX="5.5"
            refY="3.5"
            orient="auto"
          >
            <path d="M0,0.6 L6.2,3.5 L0,6.4 Z" fill="#F0D59B" />
          </marker>
        </defs>

        {mapImgFailed && (
          <g>
            <rect x="12" y="12" width="276" height="276" rx="4" fill="#0D121B" stroke="#243042" />
            <path
              d="M 44 12 L 88 12 L 288 212 L 288 256 L 256 288 L 212 288 L 12 88 L 12 44 Z"
              fill="#102235"
              fillOpacity="0.6"
            />
          </g>
        )}

        <rect
          x="12"
          y="12"
          width="276"
          height="276"
          rx="4"
          fill="none"
          stroke="rgba(255,250,240,0.16)"
          strokeWidth="1"
        />

        {/* 1. Scenario-Synchronized Early-Kill Heatmap (exact un-mirror on Red-side view!) */}
        {showHeatmap && (
          <g filter={`url(#heat-blur-${idSuffix})`} className="pointer-events-none">
            {killCells.map(([gxRaw, gyRaw, val]) => {
              const gx = isRedPerspectiveSlice ? 23 - gyRaw : gxRaw;
              const gy = isRedPerspectiveSlice ? 23 - gxRaw : gyRaw;
              const intensity = Math.min(1, val / maxCell);
              const cx = innerOffset + (gx + 0.5) * cellSize;
              const cy = innerOffset + innerSize - (gy + 0.5) * cellSize;
              const isPeak = intensity >= 0.65;
              return (
                <circle
                  key={`${gxRaw}-${gyRaw}`}
                  cx={cx}
                  cy={cy}
                  r={cellSize * (0.62 + intensity * 0.68)}
                  fill={isPeak ? "#E5485E" : "#D9B36C"}
                  fillOpacity={0.18 + intensity * 0.5}
                />
              );
            })}
          </g>
        )}

        {/* Subtle Lane Guides */}
        <path d="M 28 268 L 28 28 L 268 28" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1" strokeDasharray="3 4" />
        <path d="M 32 272 L 272 272 L 272 32" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1" strokeDasharray="3 4" />
        <line x1="34" y1="266" x2="266" y2="34" stroke="rgba(255,255,255,0.14)" strokeWidth="1" strokeDasharray="3 4" />
        {showHeatmap && usingFallbackHeatmap && (
          <g>
            <rect x="44" y="273" width="212" height="16" rx="4" fill="rgba(8,11,16,0.78)" stroke="rgba(255,255,255,0.14)" strokeWidth="0.6" />
            <text x="150" y="284.8" textAnchor="middle" fill="#94A3B8" fontSize="12.25" fontFamily="monospace">
              Heatmap: team baseline
            </text>
          </g>
        )}

        {/* 2. Real 5-Waypoint 2D Jungle Pathing (0:55-3:30) or Fallback Vector */}
        {showGanks && hasRealPath && (
          <g>
            {secondaryPathD && (
              <path
                d={secondaryPathD}
                fill="none"
                stroke="rgba(125, 211, 252, 0.45)"
                strokeWidth="1.6"
                strokeDasharray="3 4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {primaryPathD && (
              <>
                <path
                  d={primaryPathD}
                  fill="none"
                  stroke="rgba(240, 213, 155, 0.25)"
                  strokeWidth="5.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={primaryPathD}
                  fill="none"
                  stroke="#F0D59B"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  markerEnd={`url(#telestrator-arrow-${idSuffix})`}
                />
                {primaryPts.slice(0, -1).map(([px, py], i) => (
                  <circle
                    key={i}
                    cx={px}
                    cy={py}
                    r={i === 0 ? 3.5 : 2.3}
                    fill={i === 0 ? (isRedPerspectiveSlice ? "#FB7185" : "#38BDF8") : "#F0D59B"}
                    stroke="#09090D"
                    strokeWidth="0.9"
                  />
                ))}
              </>
            )}
          </g>
        )}
        {showGanks && fallbackBezierPath && (
          <g>
            <path
              d={fallbackBezierPath}
              fill="none"
              stroke="rgba(240, 213, 155, 0.24)"
              strokeWidth="5.2"
              strokeLinecap="round"
            />
            <path
              d={fallbackBezierPath}
              fill="none"
              stroke="#F0D59B"
              strokeWidth="2.0"
              strokeDasharray="5 3"
              strokeLinecap="round"
              markerEnd={`url(#telestrator-arrow-${idSuffix})`}
            />
          </g>
        )}

        {/* Live Draft-Shift Lane Override Pill anchored cleanly in the top-center margin so it NEVER overlaps jungle path arrows */}
        {showGanks && draftShiftNote && computedPrimaryGank && (
          <g transform="translate(150, 21)" pointerEvents="none">
            <rect
              x="-74"
              y="-9"
              width="148"
              height="18"
              rx="4"
              fill="#1C1406"
              fillOpacity="0.95"
              stroke="#F59E0B"
              strokeWidth="1.3"
            />
            <text
              y="3.7"
              textAnchor="middle"
              fill="#FDE68A"
              fontSize="12.25"
              fontFamily="var(--font-mono), monospace"
              fontWeight="800"
            >
              {draftShiftNote.toUpperCase()}
            </text>
          </g>
        )}

        {/* Mirrored Base Anchors with explicit BLUE / RED labels & active-side glow */}
        <g transform="translate(27, 273)">
          {!isRedPerspectiveSlice && (
            <circle r="15.5" fill="none" stroke="#38BDF8" strokeWidth="1" strokeOpacity="0.45" />
          )}
          <circle r="12.5" fill="#09131F" stroke="#38BDF8" strokeWidth={isRedPerspectiveSlice ? "1.3" : "2.1"} />
          <text y="3.7" textAnchor="middle" fill="#7DD3FC" fontSize="12.25" fontFamily="monospace" fontWeight="800">
            BLU
          </text>
        </g>
        <g transform="translate(273, 27)">
          {isRedPerspectiveSlice && (
            <circle r="15.5" fill="none" stroke="#FB7185" strokeWidth="1" strokeOpacity="0.55" />
          )}
          <circle r="12.5" fill="#1C0A0F" stroke="#E5485E" strokeWidth={isRedPerspectiveSlice ? "2.1" : "1.3"} />
          <text y="3.7" textAnchor="middle" fill="#FDA4AF" fontSize="12.25" fontFamily="monospace" fontWeight="800">
            RED
          </text>
        </g>

        {/* 0:55 Jungle Quadrant Starts (anchored in the ACTUAL active team's top/bot jungle!) */}
        {showGanks && (
          <>
            <g transform={`translate(${jglTopPillXY[0] - (isRedPerspectiveSlice ? -14 : 22)}, ${jglTopPillXY[1] + (isRedPerspectiveSlice ? 0 : 6)})`}>
              <rect
                x="-49"
                y="-10"
                width="98"
                height="20"
                rx="4"
                fill={startTop >= 0.5 ? "#131720" : "#0C0D12"}
                fillOpacity="0.93"
                stroke={
                  startTop >= 0.5
                    ? isRedPerspectiveSlice
                      ? "#FB7185"
                      : "#38BDF8"
                    : "#334155"
                }
                strokeWidth="1.2"
              />
              <text
                y="3.7"
                textAnchor="middle"
                fill={
                  startTop >= 0.5
                    ? isRedPerspectiveSlice
                      ? "#FDA4AF"
                      : "#7DD3FC"
                    : "#94A3B8"
                }
                letterSpacing="-0.35"
                fontSize="12.25"
                fontFamily="var(--font-mono), monospace"
                fontWeight="700"
              >
                TOP START {startTopPct}%
              </text>
            </g>
            <g transform={`translate(${jglBotPillXY[0]}, ${jglBotPillXY[1]})`}>
              <rect
                x="-49"
                y="-10"
                width="98"
                height="20"
                rx="4"
                fill={startBot > 0.5 ? "#131720" : "#0C0D12"}
                fillOpacity="0.93"
                stroke={
                  startBot > 0.5
                    ? isRedPerspectiveSlice
                      ? "#FB7185"
                      : "#38BDF8"
                    : "#334155"
                }
                strokeWidth="1.2"
              />
              <text
                y="3.7"
                textAnchor="middle"
                fill={
                  startBot > 0.5
                    ? isRedPerspectiveSlice
                      ? "#FDA4AF"
                      : "#7DD3FC"
                    : "#94A3B8"
                }
                letterSpacing="-0.35"
                fontSize="12.25"
                fontFamily="var(--font-mono), monospace"
                fontWeight="700"
              >
                BOT START {startBotPct}%
              </text>
            </g>
          </>
        )}

        {/* 3. Objective Rings (8:00 Voidgrubs + Dragon) */}
        {showObjectives && (
          <>
            <g
              transform="translate(105, 102)"
              role="button"
              tabIndex={0}
              aria-label="Inspect Voidgrubs zone"
              onClick={(e) => {
                e.stopPropagation();
                setActiveZone("grubs");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveZone("grubs");
                }
              }}
              onMouseEnter={() => {
                if (idSuffix !== "modal") setActiveZone("grubs");
              }}
              pointerEvents="all"
              className="cursor-pointer pointer-events-auto outline-none focus:outline-none"
            >
              {activeZone === "grubs" && (
                <circle r="21" fill="none" stroke="#C4B5FD" strokeWidth="1.6" strokeOpacity="0.9" />
              )}
              <circle r="18" fill="#0B0D14" fillOpacity="0.92" stroke="#272A3A" strokeWidth="2.4" />
              <circle
                r="16"
                fill="none"
                stroke="#A78BFA"
                strokeWidth="2.4"
                strokeDasharray={`${grubRate * ringCircumference} ${ringCircumference}`}
                transform="rotate(-90)"
                strokeLinecap="round"
              />
              <rect x="-21" y="-32" width="42" height="13" rx="3" fill="#0B0D14" fillOpacity="0.92" />
              <text y="-21.8" textAnchor="middle" fill="#C4B5FD" fontSize="12.25" fontFamily="var(--font-mono), monospace" fontWeight="700">
                GRUBS
              </text>
              <text y="3.7" textAnchor="middle" fill="#F6F5F1" fontSize="12.25" fontFamily="var(--font-mono), monospace" fontWeight="700">
                {Math.round(grubRate * 100)}%
              </text>
            </g>

            <g
              transform="translate(196, 198)"
              role="button"
              tabIndex={0}
              aria-label="Inspect Dragon zone"
              onClick={(e) => {
                e.stopPropagation();
                setActiveZone("dragon");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveZone("dragon");
                }
              }}
              onMouseEnter={() => {
                if (idSuffix !== "modal") setActiveZone("dragon");
              }}
              pointerEvents="all"
              className="cursor-pointer pointer-events-auto outline-none focus:outline-none"
            >
              {activeZone === "dragon" && (
                <circle r="21" fill="none" stroke="#6EE7B7" strokeWidth="1.6" strokeOpacity="0.9" />
              )}
              <circle r="18" fill="#0B0D14" fillOpacity="0.92" stroke="#272A3A" strokeWidth="2.4" />
              <circle
                r="16"
                fill="none"
                stroke="#10B981"
                strokeWidth="2.4"
                strokeDasharray={`${drakeRate * ringCircumference} ${ringCircumference}`}
                transform="rotate(-90)"
                strokeLinecap="round"
              />
              <rect x="-21" y="18.5" width="42" height="13" rx="3" fill="#0B0D14" fillOpacity="0.92" />
              <text y="28.7" textAnchor="middle" fill="#6EE7B7" fontSize="12.25" fontFamily="var(--font-mono), monospace" fontWeight="700">
                DRAKE
              </text>
              <text y="3.7" textAnchor="middle" fill="#F6F5F1" fontSize="12.25" fontFamily="var(--font-mono), monospace" fontWeight="700">
                {Math.round(drakeRate * 100)}%
              </text>
            </g>
          </>
        )}

        {/* 4. 0-14m Outer Plate Pills (padded comfortably inside the 12..288 inner frame) */}
        {showPlates &&
          (
            [
              ["top", 54, 34],
              ["mid", 150, 126],
              ["bot", 240, 260],
            ] as const
          ).map(([lane, lx, ly]) => {
            const isStrongest =
              platesN > 0 &&
              plates[lane] >= plates.top &&
              plates[lane] >= plates.mid &&
              plates[lane] >= plates.bot;
            return (
              <g
                key={lane}
                transform={`translate(${lx}, ${ly})`}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${roleLabel(lane, locale)} lane plates`}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveZone(lane);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveZone(lane);
                  }
                }}
                onMouseEnter={() => {
                  if (idSuffix !== "modal") setActiveZone(lane);
                }}
                pointerEvents="all"
                className="cursor-pointer pointer-events-auto outline-none focus:outline-none"
              >
                <rect
                  x="-41"
                  y="-8.5"
                  width="82"
                  height="17"
                  rx="3.5"
                  fill="#0A0B10"
                  fillOpacity="0.93"
                  stroke={activeZone === lane ? "#38BDF8" : isStrongest ? "#D9B36C" : "#343746"}
                  strokeWidth={activeZone === lane ? "1.6" : "1.1"}
                />
                <text
                  y="3.7"
                  textAnchor="middle"
                  fill={isStrongest ? "#F0D59B" : "#D4D4D8"}
                  fontSize="12.25"
                  fontFamily="var(--font-mono), monospace"
                  fontWeight="700"
                >
                  {roleLabel(lane, locale)} PLT {platePcts[lane]}%
                </text>
              </g>
            );
          })}
      </svg>
    </div>
  );

  return (
    <div className="flex flex-col gap-2.5">
      {/* Layer Toggle Pills + Unobstructed Expand Map Button */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!compact ? (
          renderLayerTogglePills()
        ) : (
          <span className="font-mono text-[12px] text-[#94A3B8]">
            {isRedPerspectiveSlice ? "Red Base (top-right)" : "Blue Base (bottom-left)"} · {seasonLabel}
          </span>
        )}
        <button
          type="button"
          onClick={() => setIsExpandedModal(true)}
          aria-label="Expand 2D Rift Map"
          title="Expand full-size interactive 2D Rift Telestrator with all layer toggles"
          className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2.5 py-1 font-mono text-[12px] font-semibold text-[#1D4ED8] hover:bg-[#38BDF8]/20 cursor-pointer shrink-0"
        >
          <Maximize2 className="h-3 w-3" />
          <span>Expand Map</span>
        </button>
      </div>

      {/* Map Viewport (larger 332px compact + zero corner overlap!) */}
      {renderMapCanvas(compact ? "max-w-[332px]" : "max-w-[400px]", "inline")}

      <div className="text-center font-mono text-[12px] text-[#64748B]">
        {isRedPerspectiveSlice
          ? `${teamName} on Red Side (RED Base top-right · BLU Base bottom-left · true Red-jungle pathing)`
          : perspectiveSide === "blue" || Boolean(scenarioLabel && /\bblue\b/i.test(scenarioLabel))
            ? `${teamName} on Blue Side (BLU Base bottom-left · RED Base top-right · true Blue-jungle pathing)`
            : "Normalized all-sides view (Team Base bottom-left · Top/Bot lanes preserved)"}
      </div>

      {/* Zone Telemetry Readout */}
      {!hideZoneCard && (
        <div className="luxury-card rounded-lg px-3.5 py-2.5 text-[12px]">
          <div className="mb-2 flex flex-wrap items-center gap-1 border-b border-white/[0.06] pb-1.5 font-mono text-[12px]">
            {(
              [
                ["overview", "All Map"],
                ["grubs", `${grubsTimerLabel} Grubs`],
                ["dragon", "Dragon"],
                ["top", roleLabel("top", locale)],
                ["mid", roleLabel("mid", locale)],
                ["bot", roleLabel("bot", locale)],
              ] as const
            ).map(([zId, zLabel]) => (
              <button
                key={zId}
                type="button"
                onClick={() => setActiveZone(zId)}
                className={`rounded px-1.5 py-0.5 uppercase transition-colors cursor-pointer ${
                  activeZone === zId
                    ? "bg-[#D9B36C]/18 font-semibold text-[#F0D59B]"
                    : "text-[#8E8E99] hover:text-[#F6F5F1]"
                }`}
              >
                {zLabel}
              </button>
            ))}
          </div>
          {renderZoneDetail()}
        </div>
      )}

      {/* Season Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 font-mono text-[12px] text-[#8E8E99] tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#D9B36C]" />
          <span className="h-2 w-2 -ml-1 rounded-full bg-[#E5485E]" />
          0–14m Skirmish Density
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[2px] w-3.5 bg-[#F0D59B]" />
          {draftShiftNote ? (
            <span className="text-amber-300 font-semibold">
              {draftShiftNote} (overrides hist. path)
            </span>
          ) : hasRealPath
            ? `Real 2D Jungle Path (${campStartLabel}→${scuttleTimerLabel})${computedPrimaryGank ? ` · 1st Gank ${roleLabel(computedPrimaryGank, locale)}` : ""}`
            : computedPrimaryGank
              ? `${campStartLabel} → 1st Gank (${roleLabel(computedPrimaryGank, locale)} ${Math.round(gankShares[computedPrimaryGank] * 100)}%)`
              : t(locale, "insufficient_gank_data")}
        </span>
      </div>

      {/* Full-Size Interactive 2D Rift Telestrator Modal (Theme-aware for Studio Light & Obsidian Dark!) */}
      {isExpandedModal && (() => {
        const isBluePerspectiveSlice =
          perspectiveSide === "blue" || Boolean(scenarioLabel && /\bblue\b/i.test(scenarioLabel));
        const modalSideLabel = isRedPerspectiveSlice
          ? "Red Side"
          : isBluePerspectiveSlice
            ? "Blue Side"
            : "All Sides";
        return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${teamName} Expanded 2D Rift Macro Map`}
          onClick={() => setIsExpandedModal(false)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
        >
          <div
            ref={expandedDialogRef}
            onClick={(e) => e.stopPropagation()}
            className="bento-card w-full max-w-[660px] max-h-[92vh] overflow-y-auto rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-2xl space-y-3 text-[#0F172A]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E5EC] pb-3">
              <div>
                <h3 className="font-display text-[16px] font-bold text-[#0F172A]">
                  {teamName} — Summoner&apos;s Rift 2D Telestrator{" "}
                  <span
                    className={`ml-1.5 inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[12px] font-semibold border ${
                      isRedPerspectiveSlice
                        ? "bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]"
                        : isBluePerspectiveSlice
                          ? "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
                          : "bg-[#F8F9FB] text-[#475569] border-[#CBD5E1]"
                    }`}
                  >
                    {modalSideLabel}
                    {conditionedJungler ? ` · ${conditionedJungler}` : ""}
                  </span>
                  {draftShiftNote && (
                    <span className="ml-1.5 inline-flex items-center rounded-full border border-[#FCD34D] bg-[#FFFBEB] px-2 py-0.5 font-mono text-[12px] font-bold text-[#B45309]">
                      {draftShiftNote}
                    </span>
                  )}
                </h3>
                <p className="font-mono text-[12px] text-[#64748B] mt-0.5">
                  {seasonLabel} ({campStartLabel} camps · {scuttleTimerLabel} Scuttle · {grubsTimerLabel} Grubs) · Click any objective pit, lane pill, or zone tab below
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsExpandedModal(false)}
                aria-label="Close expanded map"
                className="tactical-btn rounded-lg border border-[#CBD5E1] bg-[#F8F9FB] p-1.5 text-[#475569] hover:bg-[#EEF0F4] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {draftShiftNote && (
              <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[12px] text-[#92400E]">
                <strong className="font-mono text-[#B45309]">{draftShiftNote}:</strong> Live lane matchups override the yellow historical pathing curve — track opposite-quad clear &amp; early dive setup on{" "}
                <strong className="text-[#0F172A]">{computedPrimaryGank ? roleLabel(computedPrimaryGank, locale) : "target lane"}</strong>.
              </div>
            )}

            {renderLayerTogglePills(false)}

            {/* Live Click-to-Inspect Readout + explicit zone buttons pinned above the map */}
            <div
              data-testid="telestrator-modal-inspector"
              className="luxury-card rounded-xl px-3.5 py-2.5 text-[12px] space-y-2"
            >
              <div className="flex flex-wrap items-center gap-1 border-b border-[#E2E5EC] pb-1.5 font-mono text-[12px]">
                {(
                  [
                    ["overview", "All Map"],
                    ["grubs", `${grubsTimerLabel} Grubs`],
                    ["dragon", "Dragon"],
                    ["top", roleLabel("top", locale)],
                    ["mid", roleLabel("mid", locale)],
                    ["bot", roleLabel("bot", locale)],
                  ] as const
                ).map(([zId, zLabel]) => (
                  <button
                    key={`modal-z-${zId}`}
                    type="button"
                    onClick={() => setActiveZone(zId)}
                    className={`rounded px-2 py-0.5 uppercase transition-colors cursor-pointer ${
                      activeZone === zId
                        ? "bg-[#0E1014] font-semibold text-white"
                        : "text-[#64748B] hover:text-[#0F172A]"
                    }`}
                  >
                    {zLabel}
                  </button>
                ))}
              </div>
              {renderZoneDetail()}
            </div>

            <div className="obsidian-stage rounded-xl p-2 bg-[#090C12]">
              {renderMapCanvas("max-w-[440px]", "modal")}
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
