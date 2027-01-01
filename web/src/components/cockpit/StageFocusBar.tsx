"use client";

import React, { memo } from "react";
import { isWinPctSupported, NO_WIN_PCT_LABEL, NO_WIN_PCT_NOTE } from "@/lib/draft/comp-audit";
import { Undo2, X } from "lucide-react";
import { DraftShotClock, type ShotClockState } from "./DraftShotClock";
import { hasSevereCompRisk, StructuralRiskBadge } from "./StructuralRisk";
import { formatWinPct } from "@/lib/pro-coach";
import { plainTurnLabel } from "@/lib/i18n";
import type { DraftEdgeBreakdown } from "@/lib/draft-engine";
import type { DraftTurnSlot, MapSide, TeamDossier } from "@/lib/types";

interface StageFocusBarProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourMapSide: MapSide;
  gameNumber: number;
  filledCount: number;
  activeSlot: DraftTurnSlot | undefined;
  isOurTurn: boolean;
  isDraftComplete: boolean;
  draftEdge: DraftEdgeBreakdown;
  clockResetKey: string;
  clockResetNonce: number;
  clockStateRef: React.RefObject<ShotClockState>;
  canUndo: boolean;
  onUndo: () => void;
  onExit: () => void;
}

/** The whole header in Stage Focus: who, which turn, the clock, Win%, Undo and the way out. */
export const StageFocusBar = memo(function StageFocusBar({
  ourTeam,
  oppTeam,
  ourMapSide,
  gameNumber,
  filledCount,
  activeSlot,
  isOurTurn,
  isDraftComplete,
  draftEdge,
  clockResetKey,
  clockResetNonce,
  clockStateRef,
  canUndo,
  onUndo,
  onExit,
}: StageFocusBarProps) {
  const severe = hasSevereCompRisk(draftEdge);
  const win = formatWinPct(draftEdge.projectedProb, draftEdge.probBand);
  const actingName = isOurTurn ? ourTeam.team_name : oppTeam.team_name;
  const sideDot = (blue: boolean) => (blue ? "bg-[#1D4ED8]" : "bg-[#DC2626]");
  return (
    <div
      data-testid="stage-focus-bar"
      className="bento-card rounded-2xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[12px] text-[#344054]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-broadcast text-[16px] font-extrabold uppercase leading-none text-[#0F172A]">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${sideDot(ourMapSide === "blue")}`} />
          {ourTeam.team_name}
          <span className="font-sans text-[12px] font-normal normal-case text-[#475467]">vs</span>
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${sideDot(ourMapSide !== "blue")}`} />
          {oppTeam.team_name}
        </span>
        <span className="font-mono font-bold tabular-nums">
          Game {gameNumber} · {filledCount}/20
        </span>
        <strong data-testid="stage-focus-turn" className="text-[#0F172A]">
          {isDraftComplete || !activeSlot ? "Draft complete" : `${actingName}: ${plainTurnLabel(activeSlot.label)}`}
        </strong>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="stage-focus-win"
          data-muted={severe}
          className={`font-mono tabular-nums ${severe ? "order-1 font-normal text-[#475569]" : "font-bold text-[#0F172A]"}`}
        >
          {isWinPctSupported(draftEdge.structuralRisk) ? (
            <>
              Win% {win.our} <span className="font-normal text-[#475467]">({win.band})</span>
            </>
          ) : (
            <span title={NO_WIN_PCT_NOTE}>Win% {NO_WIN_PCT_LABEL}</span>
          )}
        </span>
        <StructuralRiskBadge compact draftEdge={draftEdge} ourTeam={ourTeam} oppTeam={oppTeam} />
        <DraftShotClock
          resetKey={clockResetKey}
          resetNonce={clockResetNonce}
          isDraftComplete={isDraftComplete}
          stateRef={clockStateRef}
        />
        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label="Undo (Ctrl+Z)"
          title="Undo (Ctrl+Z)"
          className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-semibold text-[#0F172A] hover:bg-[#F8F9FB] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
        >
          <Undo2 className="h-3.5 w-3.5" />
          Undo
        </button>
        <button
          type="button"
          data-testid="stage-focus-exit"
          onClick={onExit}
          className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#0E1014] px-2.5 py-1.5 font-semibold text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          Exit Focus
        </button>
      </div>
    </div>
  );
});
