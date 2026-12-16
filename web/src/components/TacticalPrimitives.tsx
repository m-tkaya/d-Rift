"use client";

import React from "react";
import type { Locale, Role } from "@/lib/types";
import { t } from "@/lib/i18n";

export function RoleGlyph({ role, className = "w-3.5 h-3.5" }: { role: Role; className?: string }) {
  // Bespoke 1.5px geometric lane icons (Top, Jungle, Mid, Bot, Support)
  switch (role) {
    case "top":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-label="Top">
          <path d="M2.5 13.5V2.5H13.5" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          <path d="M6 13.5H13.5V6" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.25" />
        </svg>
      );
    case "jungle":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-label="Jungle">
          <path d="M8 2.5L12.5 9.5H9.5L11 13.5H5L6.5 9.5H3.5L8 2.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      );
    case "mid":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-label="Mid">
          <path d="M2.5 13.5L13.5 2.5" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          <path d="M2.5 8V2.5H8M13.5 8V13.5H8" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.25" />
        </svg>
      );
    case "bot":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-label="Bot">
          <path d="M2.5 13.5H13.5V2.5" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          <path d="M2.5 10V2.5H10" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.25" />
        </svg>
      );
    case "support":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-label="Support">
          <path d="M8 2.5L13 5V8.5C13 11.2 10.8 13.1 8 13.8C5.2 13.1 3 11.2 3 8.5V5L8 2.5Z" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 5.5V10.5M5.5 8H10.5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
  }
}

export function EvidenceMeter({
  grade,
  k,
  n,
  wilson,
  locale = "en",
}: {
  grade: "strong" | "moderate" | "low_sample";
  k?: number;
  n?: number;
  wilson?: [number, number];
  locale?: Locale;
}) {
  const activeBars = grade === "strong" ? 3 : grade === "moderate" ? 2 : 1;
  const barColor =
    grade === "strong"
      ? "bg-[#10B981]"
      : grade === "moderate"
      ? "bg-[#00AEEF]"
      : "bg-[#F59E0B]";
  const gradeLabel =
    grade === "strong"
      ? t(locale, "grade_strong")
      : grade === "moderate"
      ? t(locale, "grade_moderate")
      : t(locale, "grade_low_sample");

  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#9BA8BE] tabular-nums"
      title={
        wilson
          ? `${gradeLabel} · 90% Wilson CI [${Math.round(wilson[0] * 100)}%–${Math.round(wilson[1] * 100)}%]`
          : gradeLabel
      }
    >
      <span className="inline-flex items-center gap-[2px]" aria-label={gradeLabel}>
        {[1, 2, 3].map((idx) => (
          <span
            key={idx}
            className={`h-2.5 w-[3px] rounded-[1px] ${
              idx <= activeBars ? barColor : "bg-[#263042]"
            }`}
          />
        ))}
      </span>
      {k !== undefined && n !== undefined && (
        <span className="text-[#C7D2E4]">
          {k}/{n}
        </span>
      )}
      {wilson && (
        <span className="text-[#6E7D96]">
          [{Math.round(wilson[0] * 100)}–{Math.round(wilson[1] * 100)}%]
        </span>
      )}
    </span>
  );
}

export function MapSideBadge({ side, locale = "en" }: { side: "blue" | "red"; locale?: Locale }) {
  const isBlue = side === "blue";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-tight ${
        isBlue
          ? "border-[#00AEEF]/45 bg-[#00AEEF]/12 text-[#5CE1FF]"
          : "border-[#E5484D]/45 bg-[#E5484D]/12 text-[#FF8589]"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${isBlue ? "bg-[#00AEEF]" : "bg-[#E5484D]"}`} />
      {isBlue ? t(locale, "blue_side") : t(locale, "red_side")}
    </span>
  );
}

export function PickOrderBadge({
  isFirstPick,
  locale = "en",
}: {
  isFirstPick: boolean;
  locale?: Locale;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-tight ${
        isFirstPick
          ? "border-[#F5A524]/45 bg-[#F5A524]/12 text-[#FCD34D]"
          : "border-[#34425A] bg-[#182030] text-[#B8C4D9]"
      }`}
    >
      {isFirstPick ? t(locale, "first_pick") : t(locale, "second_pick")}
    </span>
  );
}
