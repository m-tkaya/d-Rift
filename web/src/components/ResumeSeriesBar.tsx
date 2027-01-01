"use client";

import type { SavedSeries } from "@/lib/session-store";

interface ResumeSeriesBarProps {
  saved: SavedSeries;
  ourName: string;
  oppName: string;
  onContinue: () => void;
  onDismiss: () => void;
}

/** Offered in a new tab when another tab left a started series. Nothing is loaded until the coach says so. */
export function ResumeSeriesBar({ saved, ourName, oppName, onContinue, onDismiss }: ResumeSeriesBarProps) {
  const { live } = saved;
  return (
    <div
      role="region"
      aria-label="Saved series"
      data-testid="resume-series-bar"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-2 text-[12.5px] text-[#0F172A]"
    >
      <span>
        <strong>
          {ourName} vs {oppName}
        </strong>{" "}
        is saved at Game {live.g} ·{" "}
        <span className="font-mono tabular-nums">
          {live.sc.our}–{live.sc.opp} · {live.acts.filter(Boolean).length}/20
        </span>
      </span>
      <span className="flex items-center gap-2">
        <button
          type="button"
          data-testid="resume-series-btn"
          onClick={onContinue}
          className="tactical-btn min-h-[28px] rounded-lg bg-[#0369A1] px-3 text-[12px] font-bold text-white hover:bg-[#075985] cursor-pointer"
        >
          Continue series
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="tactical-btn min-h-[28px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-[12px] font-semibold text-[#344054] hover:text-[#0B0F17] cursor-pointer"
        >
          Delete
        </button>
      </span>
    </div>
  );
}
