"use client";

import React, { useState } from "react";
import { getSummonersRiftMapUrl } from "@/lib/draft-engine";
import type { TeamMacroProfile } from "@/lib/types";

type InspectZone = "overview" | "grubs" | "dragon" | "top" | "mid" | "bot";

interface RiftMacroMapProps {
  teamName: string;
  macro: TeamMacroProfile;
  conditionedJungler?: string | null;
  overrideStartTopProb?: number;
  overridePrimaryGank?: "top" | "mid" | "bot";
  compact?: boolean;
}

/**
 * Broadcast Analyst Desk Summoner's Rift Telestrator.
 * Layers official Summoner's Rift terrain artwork (with architectural SVG contour fallback),
 * smooth Gaussian early-kill pressure clouds (0-14m), curved Bezier jungle clear-to-gank trajectory,
 * Voidgrubs/Dragon objective control progress rings, and interactive zone telemetry inspection.
 */
export function RiftMacroMap({
  teamName,
  macro,
  conditionedJungler,
  overrideStartTopProb,
  overridePrimaryGank,
  compact = false,
}: RiftMacroMapProps) {
  const [mapImgFailed, setMapImgFailed] = useState(false);
  const [activeZone, setActiveZone] = useState<InspectZone>("overview");

  const grid = macro.early_kill_grid_24;
  let maxCell = 1;
  for (const row of grid) {
    for (const v of row) {
      if (v > maxCell) maxCell = v;
    }
  }

  const startTop = overrideStartTopProb ?? macro.jungle_start_top.rate;
  const startBot = Math.max(0, 1 - startTop);
  const gankShares = macro.first_gank_shares;
  const primaryGank =
    overridePrimaryGank ??
    ([...(["top", "mid", "bot"] as const)]).sort((a, b) => gankShares[b] - gankShares[a])[0];

  const plates = macro.plate_shares_0_14m;
  const mapUrl = getSummonersRiftMapUrl();

  // Map inner coordinate frame: [12..288] -> 276x276 inside 300x300 viewBox
  const innerOffset = 12;
  const innerSize = 276;
  const cellSize = innerSize / 24;

  const jungleStartXY: [number, number] = startTop >= 0.5 ? [82, 134] : [164, 214];
  const riverPivotXY: [number, number] =
    primaryGank === "top"
      ? [88, 92]
      : primaryGank === "mid"
      ? [136, 152]
      : [198, 198];
  const gankTargetXY: Record<"top" | "mid" | "bot", [number, number]> = {
    top: [44, 52],
    mid: [150, 150],
    bot: [246, 248],
  };
  const target = gankTargetXY[primaryGank];
  const bezierPath = `M ${jungleStartXY[0]} ${jungleStartXY[1]} Q ${riverPivotXY[0]} ${riverPivotXY[1]} ${target[0]} ${target[1]}`;

  const grubRate = macro.first_grubs.rate;
  const drakeRate = macro.first_dragon.rate;
  const ringCircumference = 2 * Math.PI * 16;

  const renderZoneDetail = () => {
    switch (activeZone) {
      case "grubs":
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#E2E8F0]">
              First Voidgrubs Pit (5:00–8:00):{" "}
              <strong className="font-mono text-[#C4B5FD]">
                {Math.round(grubRate * 100)}%
              </strong>
            </span>
            <span className="font-mono text-[11px] text-[#9AA8BF] tabular-nums">
              {macro.first_grubs.k}/{macro.first_grubs.n}g · 90% CI [
              {Math.round(macro.first_grubs.wilson_90[0] * 100)}–
              {Math.round(macro.first_grubs.wilson_90[1] * 100)}%]
            </span>
          </div>
        );
      case "dragon":
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#E2E8F0]">
              First Dragon Pit:{" "}
              <strong className="font-mono text-[#6EE7B7]">
                {Math.round(drakeRate * 100)}%
              </strong>
            </span>
            <span className="font-mono text-[11px] text-[#9AA8BF] tabular-nums">
              {macro.first_dragon.k}/{macro.first_dragon.n}g · 90% CI [
              {Math.round(macro.first_dragon.wilson_90[0] * 100)}–
              {Math.round(macro.first_dragon.wilson_90[1] * 100)}%]
            </span>
          </div>
        );
      case "top":
      case "mid":
      case "bot": {
        const laneLabel = activeZone.toUpperCase();
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#E2E8F0]">
              {laneLabel} Corridor:{" "}
              <strong className="font-mono text-[#7CE7FF]">
                {Math.round(plates[activeZone] * 100)}%
              </strong>{" "}
              of 0–14m Plates
            </span>
            <span className="font-mono text-[11px] text-[#9AA8BF] tabular-nums">
              1st Gank Target: {Math.round(gankShares[activeZone] * 100)}% (n={macro.first_gank_n})
            </span>
          </div>
        );
      }
      default:
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[#C8D4E8]">
              {conditionedJungler ? (
                <>
                  Conditioned on <strong className="text-[#7CE7FF]">{conditionedJungler}</strong>
                </>
              ) : (
                <>
                  <strong className="text-[#F1F5FB]">{teamName}</strong> mirrored early map (click pit/lane)
                </>
              )}
            </span>
            <span className="font-mono text-[11px] text-[#9AA8BF] tabular-nums">
              1st Blood {Math.round(macro.first_blood.rate * 100)}% ({macro.first_blood.k}/
              {macro.first_blood.n}g)
            </span>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div
        className={`relative mx-auto w-full ${
          compact ? "max-w-[272px]" : "max-w-[360px]"
        } aspect-square overflow-hidden rounded-[8px] border border-[#253247] bg-[#080D15] shadow-[inset_0_0_24px_rgba(0,0,0,0.75)]`}
      >
        {/* Authentic High-Res Riot Summoner's Rift Artwork Layer */}
        {!mapImgFailed && (
          <img
            src={mapUrl}
            alt=""
            loading="lazy"
            onError={() => setMapImgFailed(true)}
            className="pointer-events-none absolute inset-[12px] h-[calc(100%-24px)] w-[calc(100%-24px)] rounded-[4px] object-cover brightness-[0.62] contrast-[1.16] saturate-[0.76] select-none"
          />
        )}

        {/* Dark Tactical Vignette Framing */}
        <div
          className="pointer-events-none absolute inset-[12px] rounded-[4px]"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, rgba(8,13,21,0.08) 45%, rgba(8,13,21,0.62) 100%)",
          }}
        />

        <svg
          viewBox="0 0 300 300"
          className="relative z-10 h-full w-full"
          role="img"
          aria-label={`${teamName} Summoner's Rift Early Macro Telestrator`}
        >
          <defs>
            <filter id="heat-blur" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="5.2" />
            </filter>
            <marker
              id="telestrator-arrow"
              markerWidth="7"
              markerHeight="7"
              refX="5.5"
              refY="3.5"
              orient="auto"
            >
              <path d="M0,0.6 L6.2,3.5 L0,6.4 Z" fill="#FBBF24" />
            </marker>
          </defs>

          {/* Architectural Fallback Contour (if offline / image fails) */}
          {mapImgFailed && (
            <g>
              <rect
                x="12"
                y="12"
                width="276"
                height="276"
                rx="4"
                fill="#0D1522"
                stroke="#243247"
              />
              <path
                d="M 44 12 L 88 12 L 288 212 L 288 256 L 256 288 L 212 288 L 12 88 L 12 44 Z"
                fill="#10253A"
                fillOpacity="0.6"
              />
              <path
                d="M 28 272 L 28 28 L 272 28 M 28 272 L 272 272 L 272 28 M 30 270 L 270 30"
                stroke="#1E2C42"
                strokeWidth="12"
                fill="none"
              />
            </g>
          )}

          {/* Outer Precision Coordinate Border */}
          <rect
            x="12"
            y="12"
            width="276"
            height="276"
            rx="4"
            fill="none"
            stroke="rgba(148,169,201,0.24)"
            strokeWidth="1"
          />

          {/* Smooth Gaussian Early-Kill / Skirmish Heatmap Clouds (0-14m) */}
          <g filter="url(#heat-blur)" className="pointer-events-none">
            {grid.map((row, gy) =>
              row.map((val, gx) => {
                if (val <= 0) return null;
                const intensity = Math.min(1, val / maxCell);
                const cx = innerOffset + (gx + 0.5) * cellSize;
                const cy = innerOffset + innerSize - (gy + 0.5) * cellSize;
                const isPeak = intensity >= 0.68;
                return (
                  <circle
                    key={`${gx}-${gy}`}
                    cx={cx}
                    cy={cy}
                    r={cellSize * (0.65 + intensity * 0.65)}
                    fill={isPeak ? "#F59E0B" : "#00AEEF"}
                    fillOpacity={0.18 + intensity * 0.48}
                  />
                );
              })
            )}
          </g>

          {/* Subtle Lane Guide Hairlines */}
          <path
            d="M 28 268 L 28 28 L 268 28"
            fill="none"
            stroke="rgba(226,232,240,0.16)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
          <path
            d="M 32 272 L 272 272 L 272 32"
            fill="none"
            stroke="rgba(226,232,240,0.16)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
          <line
            x1="34"
            y1="266"
            x2="266"
            y2="34"
            stroke="rgba(226,232,240,0.16)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />

          {/* Curved Bezier Jungle Pathing & First-Gank Telestrator Arc */}
          <path
            d={bezierPath}
            fill="none"
            stroke="rgba(251, 191, 36, 0.28)"
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <path
            d={bezierPath}
            fill="none"
            stroke="#FBBF24"
            strokeWidth="2.1"
            strokeDasharray="5 3"
            strokeLinecap="round"
            markerEnd="url(#telestrator-arrow)"
          />

          {/* Mirrored Fountain Anchors */}
          <g transform="translate(27, 273)">
            <circle r="10" fill="#081320" stroke="#00AEEF" strokeWidth="1.5" />
            <circle r="3.5" fill="#00AEEF" />
          </g>
          <g transform="translate(273, 27)">
            <circle r="10" fill="#1C0B0E" stroke="#E5484D" strokeWidth="1.5" />
            <circle r="3.5" fill="#E5484D" />
          </g>

          {/* 1:30 Top Quadrant Jungle Start Callout */}
          <g transform="translate(82, 134)">
            <rect
              x="-26"
              y="-10"
              width="52"
              height="20"
              rx="4"
              fill={startTop >= 0.5 ? "#0C1C2E" : "#0D131D"}
              fillOpacity="0.92"
              stroke={startTop >= 0.5 ? "#38BDF8" : "#334155"}
              strokeWidth="1.2"
            />
            <text
              y="3"
              textAnchor="middle"
              fill={startTop >= 0.5 ? "#7CE7FF" : "#94A3B8"}
              fontSize="8.5"
              fontFamily="var(--font-mono), monospace"
              fontWeight="700"
            >
              TOP {Math.round(startTop * 100)}%
            </text>
          </g>

          {/* 1:30 Bot Quadrant Jungle Start Callout */}
          <g transform="translate(164, 214)">
            <rect
              x="-26"
              y="-10"
              width="52"
              height="20"
              rx="4"
              fill={startBot > 0.5 ? "#0C1C2E" : "#0D131D"}
              fillOpacity="0.92"
              stroke={startBot > 0.5 ? "#38BDF8" : "#334155"}
              strokeWidth="1.2"
            />
            <text
              y="3"
              textAnchor="middle"
              fill={startBot > 0.5 ? "#7CE7FF" : "#94A3B8"}
              fontSize="8.5"
              fontFamily="var(--font-mono), monospace"
              fontWeight="700"
            >
              BOT {Math.round(startBot * 100)}%
            </text>
          </g>

          {/* Voidgrubs / Baron River Pit Progress Ring */}
          <g
            transform="translate(105, 102)"
            onClick={() => setActiveZone(activeZone === "grubs" ? "overview" : "grubs")}
            onMouseEnter={() => setActiveZone("grubs")}
            className="cursor-pointer"
          >
            <circle r="18" fill="#0B101B" fillOpacity="0.9" stroke="#263349" strokeWidth="2.5" />
            <circle
              r="16"
              fill="none"
              stroke="#A78BFA"
              strokeWidth="2.5"
              strokeDasharray={`${grubRate * ringCircumference} ${ringCircumference}`}
              transform="rotate(-90)"
              strokeLinecap="round"
            />
            <text
              y="-1.5"
              textAnchor="middle"
              fill="#C4B5FD"
              fontSize="6.5"
              fontFamily="var(--font-mono), monospace"
              fontWeight="700"
            >
              GRUBS
            </text>
            <text
              y="7.5"
              textAnchor="middle"
              fill="#F8FAFC"
              fontSize="8.5"
              fontFamily="var(--font-mono), monospace"
              fontWeight="700"
            >
              {Math.round(grubRate * 100)}%
            </text>
          </g>

          {/* Dragon River Pit Progress Ring */}
          <g
            transform="translate(196, 198)"
            onClick={() => setActiveZone(activeZone === "dragon" ? "overview" : "dragon")}
            onMouseEnter={() => setActiveZone("dragon")}
            className="cursor-pointer"
          >
            <circle r="18" fill="#0B101B" fillOpacity="0.9" stroke="#263349" strokeWidth="2.5" />
            <circle
              r="16"
              fill="none"
              stroke="#10B981"
              strokeWidth="2.5"
              strokeDasharray={`${drakeRate * ringCircumference} ${ringCircumference}`}
              transform="rotate(-90)"
              strokeLinecap="round"
            />
            <text
              y="-1.5"
              textAnchor="middle"
              fill="#6EE7B7"
              fontSize="6.5"
              fontFamily="var(--font-mono), monospace"
              fontWeight="700"
            >
              DRAKE
            </text>
            <text
              y="7.5"
              textAnchor="middle"
              fill="#F8FAFC"
              fontSize="8.5"
              fontFamily="var(--font-mono), monospace"
              fontWeight="700"
            >
              {Math.round(drakeRate * 100)}%
            </text>
          </g>

          {/* Interactive 0-14m Strong-Side Plate Pills (Top / Mid / Bot) */}
          {(
            [
              ["top", 46, 32],
              ["mid", 150, 126],
              ["bot", 248, 268],
            ] as const
          ).map(([lane, lx, ly]) => {
            const isStrongest =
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
                  x="-25"
                  y="-8.5"
                  width="50"
                  height="17"
                  rx="3.5"
                  fill="#090E17"
                  fillOpacity="0.92"
                  stroke={isStrongest ? "#FBBF24" : "#384963"}
                  strokeWidth="1.1"
                />
                <text
                  y="3"
                  textAnchor="middle"
                  fill={isStrongest ? "#FDE68A" : "#DCE5F2"}
                  fontSize="7.5"
                  fontFamily="var(--font-mono), monospace"
                  fontWeight="700"
                >
                  {lane.toUpperCase()} {Math.round(plates[lane] * 100)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive Zone Selector Pills + Telemetry Readout (Progressive Disclosure) */}
      <div className="rounded-[6px] border border-[#1E2A3C] bg-[#0B1018] px-3 py-2 text-[12px]">
        <div className="mb-1.5 flex flex-wrap items-center gap-1 border-b border-[#172233] pb-1.5 font-mono text-[10px]">
          {(
            [
              ["overview", "All Map"],
              ["grubs", "Grubs Pit"],
              ["dragon", "Dragon Pit"],
              ["top", "Top"],
              ["mid", "Mid"],
              ["bot", "Bot"],
            ] as const
          ).map(([zId, zLabel]) => (
            <button
              key={zId}
              type="button"
              onClick={() => setActiveZone(zId)}
              className={`rounded-[3px] px-1.5 py-0.5 uppercase transition-colors cursor-pointer ${
                activeZone === zId
                  ? "bg-[#19283D] font-bold text-[#7CE7FF]"
                  : "text-[#7D8EA8] hover:text-[#F1F5FB]"
              }`}
            >
              {zLabel}
            </button>
          ))}
        </div>
        {renderZoneDetail()}
      </div>

      {/* Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 font-mono text-[10.5px] text-[#8898B3] tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#00AEEF]" />
          <span className="h-2 w-2 -ml-1 rounded-full bg-[#F59E0B]" />
          0–14m Skirmish Density
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[2px] w-3.5 bg-[#FBBF24]" />
          1:30 → 1st Gank ({primaryGank.toUpperCase()} {Math.round(gankShares[primaryGank] * 100)}%)
        </span>
      </div>
    </div>
  );
}
