"use client";

import React, { memo } from "react";
import { Check, Flame, RotateCcw } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  MapSide,
  MatchFormat,
} from "@/lib/types";

export interface CompletedSeriesGameSnapshot {
  gameNumber: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  actions: string[];
  winner: "us" | "opp" | null;
}

interface LiveDraftTimelineProps {
  seriesFormat: MatchFormat;
  activeGameNumber: number;
  inspectedGameNumber: number | null;
  completedGames: Record<number, CompletedSeriesGameSnapshot>;
  onSelectGameTab: (gameNum: number | null) => void;
  ourTeamId: string;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  schedule: DraftTurnSlot[];
  actions: string[];
  activeIdx: number;
  isDraftComplete: boolean;
  onSelectSlot: (idx: number) => void;
  burnedCount: number;
  model: DraftModelBundle;
}

const PHASE_GROUPS = [
  { id: "b1", label: "Bans 1–6", start: 0, end: 6 },
  { id: "p1", label: "Picks 7–12", start: 6, end: 12 },
  { id: "b2", label: "Bans 13–16", start: 12, end: 16 },
  { id: "p2", label: "Picks 17–20", start: 16, end: 20 },
] as const;

/**
 * Clickable Per-Game Series Tabs (Bo1 / Bo3 G1–3 / Bo5 G1–5) +
 * 20-Slot Visual Horizontal Draft Timeline dynamically reflecting 2026 First Selection
 * (including Red Side = First Pick).
 */
export const LiveDraftTimeline = memo(function LiveDraftTimeline({
  seriesFormat,
  activeGameNumber,
  inspectedGameNumber,
  completedGames,
  onSelectGameTab,
  ourTeamId,
  ourMapSide,
  ourIsFirstPick,
  schedule,
  actions,
  activeIdx,
  isDraftComplete,
  onSelectSlot,
  burnedCount,
  model,
}: LiveDraftTimelineProps) {
  const maxGames = seriesFormat === "bo1" ? 1 : seriesFormat === "bo3" ? 3 : 5;
  const gameNumbers = Array.from({ length: maxGames }, (_, i) => i + 1);
  const viewingGame = inspectedGameNumber ?? activeGameNumber;
  const isInspectingPast =
    inspectedGameNumber !== null && inspectedGameNumber !== activeGameNumber;

  const teamSide = (teamId: string): MapSide => {
    if (teamId === ourTeamId) return ourMapSide;
    return ourMapSide === "blue" ? "red" : "blue";
  };
  const nextEmptyIdx = (() => {
    const idx = actions.findIndex((a) => !a);
    return idx === -1 ? 20 : idx;
  })();

  return (
    <div
      data-testid="live-draft-timeline"
      className="bento-card rounded-2xl px-2.5 sm:px-3 py-1 space-y-1"
    >
      {/* Row 1: Clickable Per-Game Series Tabs + 2026 First Selection Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {seriesFormat === "bo1" ? (
            <span
              data-testid="draft-game-tab-1"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#0284C7] bg-[#F0F9FF] px-2.5 py-1 font-mono text-[11px] font-bold text-[#0369A1]"
            >
              <span>Game 1 · Single Game</span>
            </span>
          ) : (
            <div
              role="tablist"
              aria-label="Series game tabs"
              data-testid="draft-series-game-tabs"
              className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#E4E7EC] bg-[#F3F5F8] p-0.5 font-mono text-[11px]"
            >
              {gameNumbers.map((gn) => {
                const doneSnap = completedGames[gn];
                const isLive = gn === activeGameNumber;
                const isSelected = viewingGame === gn;
                const isUpcoming = gn > activeGameNumber && !doneSnap;
                return (
                  <button
                    key={`dg-tab-${gn}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    disabled={isUpcoming}
                    data-testid={`draft-game-tab-${gn}`}
                    onClick={() => {
                      if (isLive) onSelectGameTab(null);
                      else if (doneSnap) onSelectGameTab(gn);
                    }}
                    title={
                      doneSnap
                        ? `Inspect completed Game ${gn} (${doneSnap.winner === "us" ? "Won" : doneSnap.winner === "opp" ? "Lost" : "Completed"})`
                        : isLive
                          ? `Active Game ${gn}`
                          : `Upcoming Game ${gn} (completes after Game ${activeGameNumber})`
                    }
                    className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-bold transition-colors ${
                      isSelected
                        ? "bg-[#0B0F17] text-white shadow-xs cursor-pointer"
                        : doneSnap
                          ? "bg-white text-[#047857] border border-[#A7F3D0] hover:bg-[#ECFDF5] cursor-pointer"
                          : isLive
                            ? "bg-[#F0F9FF] text-[#0369A1] border border-[#BAE6FD] cursor-pointer"
                            : "text-[#94A3B8] opacity-60 cursor-not-allowed"
                    }`}
                  >
                    {doneSnap && (
                      <Check
                        className={`h-3 w-3 shrink-0 ${
                          isSelected
                            ? "text-[#34D399]"
                            : doneSnap.winner === "opp"
                              ? "text-[#DC2626]"
                              : "text-[#059669]"
                        }`}
                      />
                    )}
                    <span>Game {gn}</span>
                    {doneSnap && (
                      <span
                        className={`text-[9.5px] uppercase ${
                          isSelected
                            ? "text-[#CBD5E1]"
                            : doneSnap.winner === "us"
                              ? "text-[#059669]"
                              : "text-[#DC2626]"
                        }`}
                      >
                        {doneSnap.winner === "us" ? "W" : doneSnap.winner === "opp" ? "L" : "Done"}
                      </span>
                    )}
                    {isLive && !isSelected && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#0284C7]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {isInspectingPast && (
            <button
              type="button"
              data-testid="draft-return-active-game-btn"
              onClick={() => onSelectGameTab(null)}
              className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#0284C7] bg-[#0284C7] px-2.5 py-1 font-mono text-[10.5px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Return to Live Game {activeGameNumber}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[#475467] tabular-nums">
          <span
            data-testid="timeline-order-readout"
            className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F8F9FA] px-2 py-0.5 font-semibold"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                (ourIsFirstPick ? ourMapSide : ourMapSide === "blue" ? "red" : "blue") === "blue"
                  ? "bg-[#0284C7]"
                  : "bg-[#DC2626]"
              }`}
            />
            <span>
              1st Pick:{" "}
              <strong className="text-[#0B0F17]">
                {(ourIsFirstPick ? ourMapSide : ourMapSide === "blue" ? "red" : "blue") === "blue"
                  ? "Blue"
                  : "Red"}
              </strong>
            </span>
          </span>
          {seriesFormat !== "bo1" && (
            <span className="inline-flex items-center gap-1 text-[#B45309] font-semibold">
              <Flame className="h-3 w-3 text-[#D97706]" />
              <span>{burnedCount} Fearless burned</span>
            </span>
          )}
        </div>
      </div>

      {/* Row 2: 20-Slot Visual Horizontal Dual-Track Draft Timeline (1–6 | 7–12 | 13–16 | 17–20) */}
      <div
        data-testid="draft-20-slot-timeline"
        className="overflow-x-auto pb-0.5"
      >
        <div className="flex items-stretch gap-1.5 min-w-[680px]">
          {PHASE_GROUPS.map((group) => (
            <div key={group.id} className="flex-1 space-y-0.5">
              <div className="flex items-center justify-between px-0.5 font-mono text-[8px] font-bold uppercase tracking-wider text-[#667085] leading-none">
                <span>{group.label}</span>
              </div>
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${group.end - group.start}, minmax(0, 1fr))` }}>
                {schedule.slice(group.start, group.end).map((slot, offset) => {
                  const idx = group.start + offset;
                  const ch = actions[idx];
                  const side = teamSide(slot.teamId);
                  const isBlue = side === "blue";
                  const isAct = idx === activeIdx && !isDraftComplete && !isInspectingPast;
                  const isBan = slot.type === "ban";
                  const shortCode = slot.label.split(" ")[1] ?? `${slot.seq}`;
                  const canJump = !isInspectingPast && (Boolean(ch) || idx === nextEmptyIdx);
                  return (
                    <button
                      key={slot.seq}
                      type="button"
                      disabled={!canJump}
                      data-testid={`timeline-slot-${slot.seq}`}
                      onClick={() => canJump && onSelectSlot(idx)}
                      title={`Turn ${slot.seq}: ${slot.label} (${isBlue ? "Blue" : "Red"}${ch ? ` — ${ch}` : canJump ? " — active turn" : " — sequential turn"})`}
                      className={`group relative flex flex-col items-center justify-center rounded-md border py-0.5 px-0.5 transition-all ${
                        canJump ? "cursor-pointer" : "cursor-default opacity-65"
                      } ${
                        isAct
                          ? isBlue
                            ? "border-[#0284C7] bg-[#F0F9FF] ring-2 ring-[#0284C7]/45 shadow-xs"
                            : "border-[#DC2626] bg-[#FEF2F2] ring-2 ring-[#DC2626]/45 shadow-xs"
                          : ch
                            ? isBlue
                              ? "border-[#BAE6FD] bg-white hover:border-[#0284C7]"
                              : "border-[#FECACA] bg-white hover:border-[#DC2626]"
                            : "border-[#E4E7EC] bg-[#F8F9FA] hover:border-[#CBD5E1]"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`absolute inset-x-1 top-0 h-[2px] rounded-full ${
                          isBlue ? "bg-[#0284C7]" : "bg-[#DC2626]"
                        }`}
                      />
                      {ch ? (
                        <ChampAvatar
                          name={ch}
                          ddKey={model.champions[ch]?.dd_key}
                          size="xs"
                          banned={isBan}
                          className="!h-4 !w-4 mt-0.5"
                        />
                      ) : (
                        <span
                          className={`mt-0.5 inline-flex h-4 items-center justify-center font-mono text-[8.5px] font-bold leading-none ${
                            isAct
                              ? isBlue
                                ? "text-[#0284C7]"
                                : "text-[#DC2626]"
                              : "text-[#64748B]"
                          }`}
                        >
                          {shortCode}
                        </span>
                      )}
                      <span className="font-mono text-[7.5px] font-semibold text-[#667085] leading-none tabular-nums">
                        {slot.seq}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});
