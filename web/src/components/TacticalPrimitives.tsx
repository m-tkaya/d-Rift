"use client";

import React from "react";
import type { Locale, Role } from "@/lib/types";
import { t } from "@/lib/i18n";

/**
 * Prestige Brushed-Gold & Warm Obsidian Geometric Emblem for DraftEdge.
 */
export function DraftEdgeMark({ className = "w-7 h-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
      <path
        d="M14 2L25 8.2V19.8L14 26L3 19.8V8.2L14 2Z"
        fill="#15130E"
        stroke="#D4A853"
        strokeOpacity="0.8"
        strokeWidth="1.4"
      />
      <path
        d="M14 5.5L21.5 9.8V18.2L14 22.5"
        stroke="#F0CB78"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M14 8.5L8.2 14L14 19.5L17.2 16.4"
        stroke="#F5F4F0"
        strokeWidth="1.8"
        strokeLinecap="square"
      />
      <circle cx="14" cy="14" r="1.9" fill="#D4A853" />
    </svg>
  );
}

/**
 * Bespoke esports crest generator with warm prestige palettes (no forced blue bias).
 */
export function TeamCrest({
  teamName,
  accentHint,
  size = "md",
}: {
  teamName: string;
  accentHint?: "blue" | "red" | "gold" | "neutral";
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const clean = teamName.replace(/\b(Kia|Esports|Gaming|Team|Club|Alienware)\b/gi, "").trim() || teamName;
  const parts = clean.split(/\s+/).filter(Boolean);
  const lower = teamName.toLowerCase();

  const code =
    lower.includes("cloud9")
      ? "C9"
      : lower.includes("flyquest")
      ? "FLY"
      : lower.includes("liquid")
      ? "TL"
      : lower.includes("gen.g")
      ? "GEN"
      : lower.includes("g2")
      ? "G2"
      : lower === "t1"
      ? "T1"
      : lower.includes("hanwha")
      ? "HLE"
      : lower.includes("fnatic")
      ? "FNC"
      : lower.includes("karmine")
      ? "KC"
      : lower.includes("ratones")
      ? "LR"
      : lower.includes("lyon")
      ? "LYO"
      : parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : clean.slice(0, 3).toUpperCase();

  let stroke = "#D4A853";
  let glow = "rgba(212,168,83,0.18)";
  let text = "#F3D999";

  if (accentHint === "red" || lower === "t1" || lower.includes("g2") || lower.includes("kt ")) {
    stroke = "#F43F5E";
    glow = "rgba(244,63,94,0.20)";
    text = "#FDA4AF";
  } else if (accentHint === "blue") {
    stroke = "#38BDF8";
    glow = "rgba(56,189,248,0.20)";
    text = "#BAE6FD";
  } else if (lower.includes("flyquest")) {
    stroke = "#10B981";
    glow = "rgba(16,185,129,0.20)";
    text = "#6EE7B7";
  } else if (lower.includes("hanwha") || lower.includes("fnatic")) {
    stroke = "#F59E0B";
    glow = "rgba(245,158,11,0.22)";
    text = "#FDE68A";
  } else if (lower.includes("cloud9") || lower.includes("liquid") || lower.includes("karmine")) {
    stroke = "#E2C178";
    glow = "rgba(212,168,83,0.18)";
    text = "#F7E7BE";
  }

  const dims =
    size === "sm"
      ? "w-6 h-6 text-[9.5px]"
      : size === "lg"
      ? "w-11 h-11 text-[14px]"
      : size === "xl"
      ? "w-14 h-14 text-[17px]"
      : "w-8 h-8 text-[11px]";

  return (
    <div
      className={`relative shrink-0 inline-flex items-center justify-center select-none font-display font-bold tracking-wider ${dims}`}
      style={{
        clipPath: "polygon(50% 0%, 95% 22%, 95% 78%, 50% 100%, 5% 78%, 5% 22%)",
        background: `radial-gradient(circle at 50% 28%, ${glow}, #131318 78%)`,
        boxShadow: `inset 0 0 0 1.5px ${stroke}`,
        color: text,
      }}
      aria-hidden="true"
    >
      {code}
    </div>
  );
}

export function RoleGlyph({ role, className = "w-3.5 h-3.5" }: { role: Role; className?: string }) {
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
          <path
            d="M8 2.2L12.6 9.3H9.5L11 13.6H5L6.5 9.3H3.4L8 2.2Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "mid":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-label="Mid">
          <path d="M2.5 13.5L13.5 2.5" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          <path
            d="M2.5 8V2.5H8M13.5 8V13.5H8"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1.25"
          />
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
          <path
            d="M8 2.3L13 4.9V8.5C13 11.2 10.8 13.1 8 13.8C5.2 13.1 3 11.2 3 8.5V4.9L8 2.3Z"
            stroke="currentColor"
            strokeWidth="1.5"
          />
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
  showInterval = false,
  locale = "en",
}: {
  grade: "strong" | "moderate" | "low_sample";
  k?: number;
  n?: number;
  wilson?: [number, number];
  showInterval?: boolean;
  locale?: Locale;
}) {
  const activeBars = grade === "strong" ? 3 : grade === "moderate" ? 2 : 1;
  const barColor =
    grade === "strong"
      ? "bg-[#10B981]"
      : grade === "moderate"
      ? "bg-[#D4A853]"
      : "bg-[#F59E0B]";
  const gradeLabel =
    grade === "strong"
      ? t(locale, "grade_strong")
      : grade === "moderate"
      ? t(locale, "grade_moderate")
      : t(locale, "grade_low_sample");

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/10 bg-[#0D0D11]/90 px-2 py-0.5 font-mono text-[11px] text-[#A1A1AA] tabular-nums"
      title={
        wilson
          ? `${gradeLabel} · 90% Wilson CI [${Math.round(wilson[0] * 100)}%–${Math.round(
              wilson[1] * 100
            )}%]`
          : gradeLabel
      }
    >
      <span className="inline-flex items-center gap-[2px]" aria-label={gradeLabel}>
        {[1, 2, 3].map((idx) => (
          <span
            key={idx}
            className={`h-2.5 w-[3px] rounded-[1px] ${
              idx <= activeBars ? barColor : "bg-[#272730]"
            }`}
          />
        ))}
      </span>
      {k !== undefined && n !== undefined && (
        <span className="font-medium text-[#E4E4E7]">
          {k}/{n}g
        </span>
      )}
      {showInterval && wilson && (
        <span className="text-[#8E8E99]">
          90% CI {Math.round(wilson[0] * 100)}–{Math.round(wilson[1] * 100)}%
        </span>
      )}
    </span>
  );
}

export function MapSideBadge({ side, locale = "en" }: { side: "blue" | "red"; locale?: Locale }) {
  const isBlue = side === "blue";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-tight ${
        isBlue
          ? "border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#7DD3FC]"
          : "border-[#F43F5E]/40 bg-[#F43F5E]/12 text-[#FDA4AF]"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${isBlue ? "bg-[#38BDF8]" : "bg-[#F43F5E]"}`} />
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
      className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-tight ${
        isFirstPick
          ? "border-[#D4A853]/50 bg-[#D4A853]/15 text-[#F3D58D]"
          : "border-white/15 bg-[#1C1C24] text-[#D4D4D8]"
      }`}
    >
      {isFirstPick ? t(locale, "first_pick") : t(locale, "second_pick")}
    </span>
  );
}
