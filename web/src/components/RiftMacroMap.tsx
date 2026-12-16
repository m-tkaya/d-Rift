"use client";

import React from "react";
import type { TeamMacroProfile } from "@/lib/types";

interface RiftMacroMapProps {
  teamName: string;
  macro: TeamMacroProfile;
  conditionedJungler?: string | null;
  overrideStartTopProb?: number;
  overridePrimaryGank?: "top" | "mid" | "bot";
}

/**
 * Architectural 2D Summoner's Rift Tactical Schematic.
 * Renders mirrored team-perspective 24x24 early-kill pressure cells (0-14m),
 * Top vs Bot Jungle Start probability split (1:30-2:15), First Gank vector (2:30-7:00),
 * Baron/Voidgrub & Dragon pit control badges, and 0-14m lane plate strong-side callouts.
 */
export function RiftMacroMap({
  teamName,
  macro,
  conditionedJungler,
  overrideStartTopProb,
  overridePrimaryGank,
}: RiftMacroMapProps) {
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
  const cellSize = 240 / 24; // 10px per cell inside 240x240 inner plot (offset 20,20)

  // Gank target coordinates in SVG space (own base bottom-left 28,252; enemy base top-right 252,28)
  const gankTargetCoord: Record<"top" | "mid" | "bot", [number, number]> = {
    top: [44, 56],
    mid: [140, 140],
    bot: [224, 236],
  };
  const jungleOrigin: [number, number] = startTop >= 0.5 ? [78, 132] : [148, 202];
  const targetXY = gankTargetCoord[primaryGank];

  return (
    <div className="flex flex-col gap-2.5">
      <div className="relative mx-auto w-full max-w-[292px] aspect-square rounded-[4px] border border-[#222B3B] bg-[#0B0F17] p-1.5">
        <svg viewBox="0 0 280 280" className="h-full w-full" role="img" aria-label={`${teamName} Summoner's Rift Early Macro Map`}>
          <defs>
            <marker id="gank-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0.5 L5.5,3 L0,5.5 Z" fill="#F5A524" />
            </marker>
          </defs>

          {/* Outer Rift boundary */}
          <rect x="20" y="20" width="240" height="240" rx="4" fill="#0E1420" stroke="#232E42" strokeWidth="1" />

          {/* River diagonal band (Top-Left to Bottom-Right) */}
          <path
            d="M 46 20 L 82 20 L 260 198 L 260 234 L 234 260 L 198 260 L 20 82 L 20 46 Z"
            fill="#0F2133"
            fillOpacity="0.55"
          />

          {/* Top, Mid, Bot architectural lane corridors */}
          <path d="M 32 248 L 32 32 L 248 32" fill="none" stroke="#1E293B" strokeWidth="12" strokeLinecap="square" />
          <path d="M 32 248 L 248 248 L 248 32" fill="none" stroke="#1E293B" strokeWidth="12" strokeLinecap="square" />
          <line x1="34" y1="246" x2="246" y2="34" stroke="#1E293B" strokeWidth="11" />

          {/* Subtle center lane hairlines */}
          <path d="M 32 248 L 32 32 L 248 32" fill="none" stroke="#2D3B52" strokeWidth="1" strokeDasharray="3 3" />
          <path d="M 32 248 L 248 248 L 248 32" fill="none" stroke="#2D3B52" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="34" y1="246" x2="246" y2="34" stroke="#2D3B52" strokeWidth="1" strokeDasharray="3 3" />

          {/* 24x24 Early-Kill / Skirmish Density Overlay (y=0 bottom -> SVG y=250) */}
          {grid.map((row, gy) =>
            row.map((val, gx) => {
              if (val <= 0) return null;
              const intensity = Math.min(1, val / maxCell);
              const svgX = 20 + gx * cellSize;
              const svgY = 260 - (gy + 1) * cellSize;
              return (
                <rect
                  key={`${gx}-${gy}`}
                  x={svgX + 0.5}
                  y={svgY + 0.5}
                  width={cellSize - 1}
                  height={cellSize - 1}
                  rx="1.5"
                  fill="#00AEEF"
                  fillOpacity={0.16 + intensity * 0.58}
                />
              );
            })
          )}

          {/* Own Base (Bottom-Left mirrored) & Opponent Base (Top-Right) */}
          <rect x="22" y="236" width="22" height="22" rx="2" fill="#00AEEF" fillOpacity="0.22" stroke="#00AEEF" strokeWidth="1.2" />
          <text x="33" y="250" textAnchor="middle" fill="#8CE6FF" fontSize="7.5" fontFamily="monospace" fontWeight="700">
            OWN
          </text>
          <rect x="236" y="22" width="22" height="22" rx="2" fill="#E5484D" fillOpacity="0.18" stroke="#E5484D" strokeWidth="1.2" />
          <text x="247" y="36" textAnchor="middle" fill="#FF9CA0" fontSize="7.5" fontFamily="monospace" fontWeight="700">
            OPP
          </text>

          {/* Voidgrub / Baron Pit (u=0.33, v=0.68 -> x=100, y=96) */}
          <g transform="translate(96, 96)">
            <circle r="13" fill="#111826" stroke="#A78BFA" strokeWidth="1.25" />
            <text y="-1" textAnchor="middle" fill="#DDD6FE" fontSize="6.5" fontFamily="monospace" fontWeight="600">
              GRUB
            </text>
            <text y="7" textAnchor="middle" fill="#F8FAFC" fontSize="7.5" fontFamily="monospace" fontWeight="700">
              {Math.round(macro.first_grubs.rate * 100)}%
            </text>
          </g>

          {/* Dragon Pit (u=0.67, v=0.32 -> x=184, y=184) */}
          <g transform="translate(184, 184)">
            <circle r="13" fill="#111826" stroke="#10B981" strokeWidth="1.25" />
            <text y="-1" textAnchor="middle" fill="#A7F3D0" fontSize="6.5" fontFamily="monospace" fontWeight="600">
              DRK
            </text>
            <text y="7" textAnchor="middle" fill="#F8FAFC" fontSize="7.5" fontFamily="monospace" fontWeight="700">
              {Math.round(macro.first_dragon.rate * 100)}%
            </text>
          </g>

          {/* Top Jungle Start Node (1:30) */}
          <g transform="translate(76, 134)">
            <rect
              x="-20"
              y="-9"
              width="40"
              height="18"
              rx="3"
              fill={startTop >= 0.5 ? "#17253B" : "#111722"}
              stroke={startTop >= 0.5 ? "#00AEEF" : "#334155"}
              strokeWidth="1.2"
            />
            <text y="3" textAnchor="middle" fill="#E2E8F0" fontSize="7.5" fontFamily="monospace" fontWeight="700">
              TOP {Math.round(startTop * 100)}%
            </text>
          </g>

          {/* Bot Jungle Start Node (1:30) */}
          <g transform="translate(148, 204)">
            <rect
              x="-20"
              y="-9"
              width="40"
              height="18"
              rx="3"
              fill={startBot > 0.5 ? "#17253B" : "#111722"}
              stroke={startBot > 0.5 ? "#00AEEF" : "#334155"}
              strokeWidth="1.2"
            />
            <text y="3" textAnchor="middle" fill="#E2E8F0" fontSize="7.5" fontFamily="monospace" fontWeight="700">
              BOT {Math.round(startBot * 100)}%
            </text>
          </g>

          {/* Primary First-Gank Vector (2:30-7:00) */}
          <line
            x1={jungleOrigin[0]}
            y1={jungleOrigin[1]}
            x2={targetXY[0]}
            y2={targetXY[1]}
            stroke="#F5A524"
            strokeWidth="1.75"
            strokeDasharray="4 2.5"
            markerEnd="url(#gank-arrow)"
          />

          {/* Strong-Side 0-14m Plate Callout Pills on Top, Mid, Bot */}
          <g transform="translate(46, 32)">
            <rect x="-20" y="-7" width="40" height="13" rx="2" fill="#0B0E14" stroke="#334155" strokeWidth="0.9" />
            <text y="2.5" textAnchor="middle" fill="#CBD5E1" fontSize="7" fontFamily="monospace">
              P:{Math.round(plates.top * 100)}%
            </text>
          </g>
          <g transform="translate(140, 118)">
            <rect x="-20" y="-7" width="40" height="13" rx="2" fill="#0B0E14" stroke="#334155" strokeWidth="0.9" />
            <text y="2.5" textAnchor="middle" fill="#CBD5E1" fontSize="7" fontFamily="monospace">
              P:{Math.round(plates.mid * 100)}%
            </text>
          </g>
          <g transform="translate(234, 248)">
            <rect x="-20" y="-7" width="40" height="13" rx="2" fill="#0B0E14" stroke="#334155" strokeWidth="0.9" />
            <text y="2.5" textAnchor="middle" fill="#CBD5E1" fontSize="7" fontFamily="monospace">
              P:{Math.round(plates.bot * 100)}%
            </text>
          </g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2736] pt-2 font-mono text-[11px] text-[#9BA8BE] tabular-nums">
        <span>
          {conditionedJungler ? `Locked: ${conditionedJungler}` : `${teamName} Mirrored Perspective`}
        </span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-[1px] bg-[#00AEEF]" /> 0–14m Kills
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-[2px] w-3 bg-[#F5A524]" /> 1st Gank ({primaryGank.toUpperCase()})
          </span>
        </span>
      </div>
    </div>
  );
}
