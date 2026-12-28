"use client";

import React, { useState } from "react";
import { getSummonersRiftMapUrl } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import type { Locale, ScenarioSlice, TeamMacroProfile } from "@/lib/types";

type InspectZone = "overview" | "grubs" | "dragon" | "top" | "mid" | "bot";

interface RiftMacroMapProps {
  teamName: string;
  macro: TeamMacroProfile;
  scenarioSummary?: ScenarioSlice["summary"];
  scenarioLabel?: string;
  conditionedJungler?: string | null;
  overrideStartTopProb?: number;
  overridePrimaryGank?: "top" | "mid" | "bot" | null;
  compact?: boolean;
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
  conditionedJungler,
  overrideStartTopProb,
  overridePrimaryGank,
  compact = false,
  season = 16,
  locale,
}: RiftMacroMapProps) {
  const campStartLabel = season === 15 ? "1:30" : "0:55";
  const grubsTimerLabel = season === 15 ? "6:00/8:00" : "8:00";
  const [mapImgFailed, setMapImgFailed] = useState(false);
  const [activeZone, setActiveZone] = useState<InspectZone>("overview");
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showGanks, setShowGanks] = useState(true);
  const [showPlates, setShowPlates] = useState(true);
  const [showObjectives, setShowObjectives] = useState(true);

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
      : gankN >= 2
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
  const isRedPerspectiveSlice = Boolean(scenarioLabel && /\bred\b/i.test(scenarioLabel));
  const grubRate = scenarioSummary ? scenarioSummary.first_grubs_rate : macro.first_grubs.rate;
  const drakeRate = scenarioSummary ? scenarioSummary.first_dragon_rate : macro.first_dragon.rate;
  const fbRate = scenarioSummary ? scenarioSummary.first_blood_rate : macro.first_blood.rate;
  const gamesN = scenarioSummary ? scenarioSummary.games : macro.games;

  const mapUrl = getSummonersRiftMapUrl();
  const innerOffset = 12;
  const innerSize = 276;
  const cellSize = innerSize / 24;

  // Real data-driven 5-waypoint 2D jungle pathing polylines (0:55 -> 3:30)
  const rawPathTop = scenarioSummary?.jungle_path_top ?? macro.jungle_path_top ?? [];
  const rawPathBot = scenarioSummary?.jungle_path_bot ?? macro.jungle_path_bot ?? [];
  const uvToSvg = ([u, v]: [number, number]): [number, number] => [
    innerOffset + u * innerSize,
    innerOffset + innerSize - v * innerSize,
  ];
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

  const jungleStartXY: [number, number] = startTop >= 0.5 ? [82, 134] : [164, 214];
  const gankTargetXY: Record<"top" | "mid" | "bot", [number, number]> = {
    top: [44, 52],
    mid: [150, 150],
    bot: [246, 248],
  };
  const riverPivotXY: [number, number] =
    computedPrimaryGank === "top"
      ? [88, 92]
      : computedPrimaryGank === "mid"
        ? [136, 152]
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
            <span className="font-mono text-[11px] text-[#8E8E99] tabular-nums">
              {scenarioLabel ? `${scenarioLabel} · n=${gamesN}` : `${macro.first_grubs.k}/${macro.first_grubs.n}g`}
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
            <span className="font-mono text-[11px] text-[#8E8E99] tabular-nums">
              {scenarioLabel ? `${scenarioLabel} · n=${gamesN}` : `${macro.first_dragon.k}/${macro.first_dragon.n}g`}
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
              outer plates (n={platesN})
            </span>
            <span className="font-mono text-[11px] text-[#8E8E99] tabular-nums">
              1st Gank:{" "}
              {gankN >= 2 ? `${Math.round(gankShares[activeZone] * 100)}% (n=${gankN})` : t(locale, "insufficient_gank_data")}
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
                </>
              ) : (
                <>
                  <strong className="text-[#F6F5F1]">{teamName}</strong>{" "}
                  {scenarioLabel ? `(${scenarioLabel})` : ""} · inspect pit or lane
                </>
              )}
            </span>
            <span className="font-mono text-[11px] text-[#8E8E99] tabular-nums">
              {t(locale, "first_blood")} {Math.round(fbRate * 100)}% (n={gamesN})
            </span>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Layer Toggle Pills */}
      {!compact && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              [showHeatmap, () => setShowHeatmap((v) => !v), t(locale, "layer_heatmap"), "#E5485E"],
              [
                showGanks,
                () => setShowGanks((v) => !v),
                `2D Jungle Path (${campStartLabel}–3:30)`,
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
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-wider cursor-pointer ${
                active
                  ? "border-[#0E1014] bg-[#0E1014] text-white font-semibold shadow-sm"
                  : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:bg-[#EEF0F4] hover:text-[#0F172A]"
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
      )}

      {/* Map Viewport */}
      <div
        className={`obsidian-stage relative mx-auto w-full ${
          compact ? "max-w-[276px]" : "max-w-[368px]"
        } aspect-square overflow-hidden rounded-xl border border-white/[0.09] bg-[#080B10] shadow-[inset_0_0_28px_rgba(0,0,0,0.8)]`}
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
            <filter id="heat-blur-v2" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="5.0" />
            </filter>
            <marker
              id="telestrator-arrow-v2"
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

          {/* 1. Scenario-Synchronized Early-Kill Heatmap */}
          {showHeatmap && (
            <g filter="url(#heat-blur-v2)" className="pointer-events-none">
              {killCells.map(([gx, gy, val]) => {
                const intensity = Math.min(1, val / maxCell);
                const cx = innerOffset + (gx + 0.5) * cellSize;
                const cy = innerOffset + innerSize - (gy + 0.5) * cellSize;
                const isPeak = intensity >= 0.65;
                return (
                  <circle
                    key={`${gx}-${gy}`}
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
              <rect x="64" y="274" width="172" height="14" rx="4" fill="rgba(8,11,16,0.78)" stroke="rgba(255,255,255,0.14)" strokeWidth="0.6" />
              <text x="150" y="283.5" textAnchor="middle" fill="#94A3B8" fontSize="6.8" fontFamily="monospace">
                Heatmap: team baseline (compact slice)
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
                    markerEnd="url(#telestrator-arrow-v2)"
                  />
                  {primaryPts.slice(0, -1).map(([px, py], i) => (
                    <circle
                      key={i}
                      cx={px}
                      cy={py}
                      r={i === 0 ? 3.5 : 2.3}
                      fill={i === 0 ? "#38BDF8" : "#F0D59B"}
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
                markerEnd="url(#telestrator-arrow-v2)"
              />
            </g>
          )}

          {/* Mirrored Base Anchors */}
          <g transform="translate(27, 273)">
            <circle r="9.5" fill="#09131F" stroke="#38BDF8" strokeWidth="1.5" />
            <circle r="3.2" fill="#38BDF8" />
          </g>
          <g transform="translate(273, 27)">
            <circle r="9.5" fill="#1C0A0F" stroke="#E5485E" strokeWidth="1.5" />
            <circle r="3.2" fill="#E5485E" />
          </g>

          {/* 0:55 Jungle Quadrant Starts */}
          {showGanks && (
            <>
              <g transform="translate(82, 134)">
                <rect
                  x="-36"
                  y="-10"
                  width="72"
                  height="20"
                  rx="4"
                  fill={startTop >= 0.5 ? "#131720" : "#0C0D12"}
                  fillOpacity="0.93"
                  stroke={startTop >= 0.5 ? "#38BDF8" : "#334155"}
                  strokeWidth="1.15"
                />
                <text
                  y="3"
                  textAnchor="middle"
                  fill={startTop >= 0.5 ? "#7DD3FC" : "#94A3B8"}
                  fontSize="7.4"
                  fontFamily="var(--font-mono), monospace"
                  fontWeight="700"
                >
                  JGL TOP {startTopPct}%
                </text>
              </g>
              <g transform="translate(164, 214)">
                <rect
                  x="-36"
                  y="-10"
                  width="72"
                  height="20"
                  rx="4"
                  fill={startBot > 0.5 ? "#131720" : "#0C0D12"}
                  fillOpacity="0.93"
                  stroke={startBot > 0.5 ? "#38BDF8" : "#334155"}
                  strokeWidth="1.15"
                />
                <text
                  y="3"
                  textAnchor="middle"
                  fill={startBot > 0.5 ? "#7DD3FC" : "#94A3B8"}
                  fontSize="7.4"
                  fontFamily="var(--font-mono), monospace"
                  fontWeight="700"
                >
                  JGL BOT {startBotPct}%
                </text>
              </g>
            </>
          )}

          {/* 3. Objective Rings (8:00 Voidgrubs + Dragon) */}
          {showObjectives && (
            <>
              <g
                transform="translate(105, 102)"
                onClick={() => setActiveZone(activeZone === "grubs" ? "overview" : "grubs")}
                onMouseEnter={() => setActiveZone("grubs")}
                className="cursor-pointer"
              >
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
                <text y="-1.5" textAnchor="middle" fill="#C4B5FD" fontSize="6.3" fontFamily="var(--font-mono), monospace" fontWeight="700">
                  GRUBS
                </text>
                <text y="7.5" textAnchor="middle" fill="#F6F5F1" fontSize="8.3" fontFamily="var(--font-mono), monospace" fontWeight="700">
                  {Math.round(grubRate * 100)}%
                </text>
              </g>

              <g
                transform="translate(196, 198)"
                onClick={() => setActiveZone(activeZone === "dragon" ? "overview" : "dragon")}
                onMouseEnter={() => setActiveZone("dragon")}
                className="cursor-pointer"
              >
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
                <text y="-1.5" textAnchor="middle" fill="#6EE7B7" fontSize="6.3" fontFamily="var(--font-mono), monospace" fontWeight="700">
                  DRAKE
                </text>
                <text y="7.5" textAnchor="middle" fill="#F6F5F1" fontSize="8.3" fontFamily="var(--font-mono), monospace" fontWeight="700">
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
                  onClick={() => setActiveZone(activeZone === lane ? "overview" : lane)}
                  onMouseEnter={() => setActiveZone(lane)}
                  className="cursor-pointer"
                >
                  <rect
                    x="-37"
                    y="-8.5"
                    width="74"
                    height="17"
                    rx="3.5"
                    fill="#0A0B10"
                    fillOpacity="0.93"
                    stroke={isStrongest ? "#D9B36C" : "#343746"}
                    strokeWidth="1.1"
                  />
                  <text
                    y="3"
                    textAnchor="middle"
                    fill={isStrongest ? "#F0D59B" : "#D4D4D8"}
                    fontSize="6.9"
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

      <div className="text-center font-mono text-[9.5px] text-[#64748B]">
        {isRedPerspectiveSlice
          ? "Team-perspective normalized (Red Nexus mirrored to bottom-left; Top/Bot lanes preserved)"
          : "Team-perspective normalized (Own Base bottom-left)"}
      </div>

      {/* Zone Telemetry Readout */}
      <div className="luxury-card rounded-lg px-3.5 py-2.5 text-[12px]">
        <div className="mb-2 flex flex-wrap items-center gap-1 border-b border-white/[0.06] pb-1.5 font-mono text-[10px]">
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

      {/* Season Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 font-mono text-[10px] text-[#8E8E99] tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#D9B36C]" />
          <span className="h-2 w-2 -ml-1 rounded-full bg-[#E5485E]" />
          0–14m Skirmish Density
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[2px] w-3.5 bg-[#F0D59B]" />
          {hasRealPath
            ? `Real 2D Jungle Path (${campStartLabel}→3:30)${computedPrimaryGank ? ` · 1st Gank ${roleLabel(computedPrimaryGank, locale)}` : ""}`
            : computedPrimaryGank
              ? `${campStartLabel} → 1st Gank (${roleLabel(computedPrimaryGank, locale)} ${Math.round(gankShares[computedPrimaryGank] * 100)}%)`
              : t(locale, "insufficient_gank_data")}
        </span>
      </div>
    </div>
  );
}
