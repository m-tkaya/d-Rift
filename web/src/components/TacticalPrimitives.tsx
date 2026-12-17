"use client";

import React from "react";
import { Clock, FileSearch } from "lucide-react";
import { archetypeLabel, t } from "@/lib/i18n";
import type { Locale, MapSide } from "@/lib/types";

export function SectionHeading({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-3.5 flex flex-wrap items-end justify-between gap-2 border-b border-white/[0.06] pb-2.5">
      <div>
        <h3 className="font-display text-[17px] font-semibold uppercase tracking-[0.06em] text-[#F6F5F1]">
          {title}
        </h3>
        {subtitle && <p className="mt-0.5 text-[12px] text-[#8E8E99]">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export function KpiMetricTile({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "neutral" | "gold" | "emerald" | "ruby" | "blue";
}) {
  const colorMap = {
    neutral: "text-[#F6F5F1]",
    gold: "text-[#F0D59B]",
    emerald: "text-[#34D399]",
    ruby: "text-[#FB7185]",
    blue: "text-[#7DD3FC]",
  };
  return (
    <div className="luxury-card rounded-lg px-3.5 py-2.5">
      <div className="font-mono text-[10px] uppercase tracking-[0.11em] text-[#8E8E99]">{label}</div>
      <div className={`mt-1 font-mono text-[20px] font-semibold leading-none tabular-nums ${colorMap[tone]}`}>
        {value}
      </div>
      {sub && <div className="mt-1 font-mono text-[10.5px] text-[#71717A] tabular-nums">{sub}</div>}
    </div>
  );
}

export function EvidenceReceiptPill({
  label,
  count,
  onClick,
  locale,
}: {
  label: string;
  count: number;
  onClick?: () => void;
  locale: Locale;
}) {
  if (!onClick || count <= 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10.5px] text-[#A1A1AA] tabular-nums">
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={t(locale, "click_for_receipts")}
      className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#D9B36C]/30 bg-[#D9B36C]/[0.08] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#F0D59B] hover:border-[#D9B36C]/65 hover:bg-[#D9B36C]/18 cursor-pointer tabular-nums"
    >
      <FileSearch className="h-3 w-3 opacity-80" />
      {label}
    </button>
  );
}

export function EvidenceGradeBadge({
  grade,
  locale,
}: {
  grade: "strong" | "moderate" | "low_sample";
  locale: Locale;
}) {
  const styles = {
    strong: "border-[#10B981]/35 bg-[#10B981]/10 text-[#6EE7B7]",
    moderate: "border-[#D9B36C]/35 bg-[#D9B36C]/10 text-[#F0D59B]",
    low_sample: "border-white/12 bg-white/[0.04] text-[#9A9AA6]",
  };
  const key =
    grade === "strong" ? "grade_strong" : grade === "moderate" ? "grade_moderate" : "grade_low_sample";
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider ${styles[grade]}`}>
      {t(locale, key)}
    </span>
  );
}

export function SideBadge({ side, locale }: { side: MapSide; locale: Locale }) {
  const isBlue = side === "blue";
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
        isBlue
          ? "border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#7DD3FC]"
          : "border-[#E5485E]/35 bg-[#E5485E]/10 text-[#FDA4AF]"
      }`}
    >
      {isBlue ? (locale === "tr" ? "MAVİ" : "BLUE") : locale === "tr" ? "KIRMIZI" : "RED"}
    </span>
  );
}

export function OrderBadge({ isFp }: { isFp: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
        isFp
          ? "border-[#D9B36C]/40 bg-[#D9B36C]/12 text-[#F0D59B]"
          : "border-white/15 bg-white/[0.04] text-[#D4D4D8]"
      }`}
    >
      {isFp ? "FP" : "SP"}
    </span>
  );
}

export function ArchetypeBadge({ arch, locale }: { arch: string; locale: Locale }) {
  return (
    <span className="inline-flex items-center rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[#E4E4E7]">
      {archetypeLabel(arch, locale)}
    </span>
  );
}

export function CoachDnaBar({
  label,
  value,
  baseline,
  compareValue,
  compareLabel,
  emptyLabel,
  locale,
}: {
  label: string;
  value: number | null | undefined;
  baseline?: number;
  compareValue?: number | null;
  compareLabel?: string;
  emptyLabel?: string;
  locale: Locale;
}) {
  const pct = value !== null && value !== undefined ? Math.round(value * 100) : null;
  const basePct = baseline !== undefined ? Math.round(baseline * 100) : null;
  const cmpPct = compareValue !== null && compareValue !== undefined ? Math.round(compareValue * 100) : null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="text-[#D4D4D8]">{label}</span>
        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          {pct !== null ? (
            <span className="font-semibold text-[#F0D59B]">{pct}%</span>
          ) : (
            <span className="text-[#71717A]">{emptyLabel ?? "—"}</span>
          )}
          {cmpPct !== null && (
            <span className="text-[#7DD3FC]">
              {compareLabel ? `${compareLabel}: ` : "vs "}
              {cmpPct}%
            </span>
          )}
          {basePct !== null && (
            <span className="text-[#71717A]">
              {t(locale, "vs_league")} {basePct}%
            </span>
          )}
        </div>
      </div>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
        {pct !== null && (
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#B89049] to-[#E8C884] transition-all duration-300"
            style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
          />
        )}
        {cmpPct !== null && (
          <div
            className="absolute top-0 bottom-0 w-1 rounded-full bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.9)]"
            style={{ left: `calc(${Math.max(1, Math.min(99, cmpPct))}% - 2px)` }}
          />
        )}
        {basePct !== null && (
          <div
            className="absolute top-0 bottom-0 w-[1.5px] bg-white/55"
            style={{ left: `${Math.max(1, Math.min(99, basePct))}%` }}
            title={`${t(locale, "vs_league")}: ${basePct}%`}
          />
        )}
      </div>
    </div>
  );
}

export function Season16TimerStrip({ locale }: { locale: Locale }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#D9B36C]/20 bg-[#D9B36C]/[0.05] px-3 py-1.5 font-mono text-[10.5px] text-[#E9D19B]">
      <Clock className="h-3.5 w-3.5 shrink-0 text-[#D9B36C]" />
      <span>{t(locale, "season16_timer_strip")}</span>
    </div>
  );
}
