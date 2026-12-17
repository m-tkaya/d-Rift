"use client";

import React from "react";
import { Clock, FileSearch } from "lucide-react";
import { archetypeLabel, t } from "@/lib/i18n";
import type { Locale, MapSide } from "@/lib/types";

/**
 * Clean geometric organization monogram crest (authentic org colors, zero raw broken images).
 */
const TEAM_BRAND_MAP: Array<[string, { tag: string; bg: string; fg: string; ring: string }]> = [
  ["cloud9", { tag: "C9", bg: "bg-[#0EA5E9]/15", fg: "text-[#38BDF8]", ring: "ring-[#38BDF8]/30" }],
  ["flyquest", { tag: "FLY", bg: "bg-[#10B981]/15", fg: "text-[#34D399]", ring: "ring-[#34D399]/30" }],
  ["lyon", { tag: "LYON", bg: "bg-[#F59E0B]/15", fg: "text-[#FBBF24]", ring: "ring-[#FBBF24]/30" }],
  ["liquid", { tag: "TL", bg: "bg-[#3B82F6]/16", fg: "text-[#60A5FA]", ring: "ring-[#60A5FA]/30" }],
  ["100 thieves", { tag: "100T", bg: "bg-[#EF4444]/16", fg: "text-[#F87171]", ring: "ring-[#F87171]/30" }],
  ["shopify", { tag: "SR", bg: "bg-[#22C55E]/15", fg: "text-[#4ADE80]", ring: "ring-[#4ADE80]/30" }],
  ["dignitas", { tag: "DIG", bg: "bg-[#EAB308]/15", fg: "text-[#FACC15]", ring: "ring-[#FACC15]/30" }],
  ["disguised", { tag: "DSG", bg: "bg-[#A1A1AA]/15", fg: "text-[#E4E4E7]", ring: "ring-white/20" }],
  ["g2", { tag: "G2", bg: "bg-white/10", fg: "text-white", ring: "ring-white/25" }],
  ["karmine", { tag: "KC", bg: "bg-[#3B82F6]/18", fg: "text-[#60A5FA]", ring: "ring-[#60A5FA]/35" }],
  ["fnatic", { tag: "FNC", bg: "bg-[#F97316]/16", fg: "text-[#FB923C]", ring: "ring-[#FB923C]/30" }],
  ["koi", { tag: "MKOI", bg: "bg-[#8B5CF6]/16", fg: "text-[#A78BFA]", ring: "ring-[#A78BFA]/30" }],
  ["giantx", { tag: "GX", bg: "bg-[#06B6D4]/15", fg: "text-[#22D3EE]", ring: "ring-[#22D3EE]/30" }],
  ["bds", { tag: "BDS", bg: "bg-[#EC4899]/15", fg: "text-[#F472B6]", ring: "ring-[#F472B6]/30" }],
  ["heretics", { tag: "TH", bg: "bg-[#E4E4E7]/12", fg: "text-[#F4F4F5]", ring: "ring-white/20" }],
  ["vitality", { tag: "VIT", bg: "bg-[#FACC15]/16", fg: "text-[#FDE047]", ring: "ring-[#FDE047]/30" }],
  ["sk gaming", { tag: "SK", bg: "bg-white/10", fg: "text-[#E4E4E7]", ring: "ring-white/20" }],
  ["rogue", { tag: "RGE", bg: "bg-[#38BDF8]/15", fg: "text-[#7DD3FC]", ring: "ring-[#7DD3FC]/30" }],
  ["t1", { tag: "T1", bg: "bg-[#EF4444]/18", fg: "text-[#F87171]", ring: "ring-[#F87171]/35" }],
  ["gen.g", { tag: "GEN", bg: "bg-[#EAB308]/16", fg: "text-[#FACC15]", ring: "ring-[#FACC15]/35" }],
  ["hanwha", { tag: "HLE", bg: "bg-[#F97316]/16", fg: "text-[#FB923C]", ring: "ring-[#FB923C]/30" }],
  ["dplus", { tag: "DK", bg: "bg-[#14B8A6]/16", fg: "text-[#2DD4BF]", ring: "ring-[#2DD4BF]/30" }],
  ["kt rolster", { tag: "KT", bg: "bg-[#EF4444]/15", fg: "text-[#FCA5A5]", ring: "ring-[#EF4444]/30" }],
  ["nongshim", { tag: "NS", bg: "bg-[#DC2626]/15", fg: "text-[#F87171]", ring: "ring-[#DC2626]/30" }],
  ["bnk", { tag: "BFX", bg: "bg-[#F59E0B]/15", fg: "text-[#FCD34D]", ring: "ring-[#F59E0B]/30" }],
  ["drx", { tag: "DRX", bg: "bg-[#2563EB]/18", fg: "text-[#60A5FA]", ring: "ring-[#3B82F6]/30" }],
  ["freecs", { tag: "DNF", bg: "bg-[#F97316]/15", fg: "text-[#FDBA74]", ring: "ring-[#F97316]/30" }],
  ["brion", { tag: "BRO", bg: "bg-[#10B981]/15", fg: "text-[#34D399]", ring: "ring-[#10B981]/30" }],
];

export function getTeamTag(name: string): string {
  const low = name.toLowerCase();
  for (const [needle, spec] of TEAM_BRAND_MAP) {
    if (low.includes(needle)) return spec.tag;
  }
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
  }
  return (words[0] ?? "TM").slice(0, 3).toUpperCase();
}

export function TeamCrest({
  name,
  region,
  size = "sm",
}: {
  name: string;
  region?: string;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const low = name.toLowerCase();
  const matched = TEAM_BRAND_MAP.find(([needle]) => low.includes(needle))?.[1];
  const fallbackStyle =
    region?.includes("LCK")
      ? { bg: "bg-[#F43F5E]/12", fg: "text-[#FDA4AF]", ring: "ring-[#F43F5E]/25" }
      : region?.includes("LEC")
        ? { bg: "bg-[#10B981]/12", fg: "text-[#6EE7B7]", ring: "ring-[#10B981]/25" }
        : { bg: "bg-[#3B82F6]/12", fg: "text-[#93C5FD]", ring: "ring-[#3B82F6]/25" };

  const style = matched ?? fallbackStyle;
  const tag = matched?.tag ?? getTeamTag(name);

  const dims = {
    xs: "h-5 min-w-[24px] px-1 text-[9px] rounded-[5px]",
    sm: "h-7 min-w-[30px] px-1.5 text-[10px] rounded-md",
    md: "h-9 min-w-[38px] px-2 text-[11px] rounded-lg",
    lg: "h-11 min-w-[46px] px-2.5 text-[12.5px] rounded-xl",
  }[size];

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-display font-bold tracking-tight ring-1 ring-inset select-none ${dims} ${style.bg} ${style.fg} ${style.ring}`}
    >
      {tag}
    </span>
  );
}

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
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#FAFAFA]">
          {title}
        </h3>
        {subtitle && <p className="mt-0.5 text-[12.5px] text-[#8E8E99]">{subtitle}</p>}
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
    neutral: "text-[#FAFAFA]",
    gold: "text-[#F4F4F5]",
    emerald: "text-[#34D399]",
    ruby: "text-[#F87171]",
    blue: "text-[#60A5FA]",
  };
  return (
    <div className="rounded-xl bg-white/[0.03] px-4 py-3">
      <div className="text-[11.5px] font-medium text-[#8E8E99]">{label}</div>
      <div
        className={`mt-1 font-display text-[22px] font-semibold leading-none tracking-tight tabular-nums ${colorMap[tone]}`}
      >
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[11px] text-[#71717A] tabular-nums">{sub}</div>}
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
      <span className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#A1A1AA] tabular-nums">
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
      className="tactical-btn inline-flex items-center gap-1 rounded-md bg-white/[0.07] px-2 py-0.5 text-[11px] font-medium text-[#E4E4E7] hover:bg-white/[0.13] hover:text-white cursor-pointer tabular-nums"
    >
      <FileSearch className="h-3 w-3 opacity-75" />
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
    strong: "bg-[#10B981]/14 text-[#34D399]",
    moderate: "bg-[#3B82F6]/14 text-[#60A5FA]",
    low_sample: "bg-white/[0.06] text-[#A1A1AA]",
  };
  const key =
    grade === "strong" ? "grade_strong" : grade === "moderate" ? "grade_moderate" : "grade_low_sample";
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-medium ${styles[grade]}`}>
      {t(locale, key)}
    </span>
  );
}

export function SideBadge({ side, locale }: { side: MapSide; locale: Locale }) {
  const isBlue = side === "blue";
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tracking-wide ${
        isBlue
          ? "bg-[#3B82F6]/16 text-[#60A5FA]"
          : "bg-[#EF4444]/16 text-[#F87171]"
      }`}
    >
      {isBlue ? (locale === "tr" ? "Mavi" : "Blue") : locale === "tr" ? "Kırmızı" : "Red"}
    </span>
  );
}

export function OrderBadge({ isFp }: { isFp: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
        isFp
          ? "bg-white/12 text-[#FAFAFA]"
          : "bg-white/[0.05] text-[#A1A1AA]"
      }`}
    >
      {isFp ? "FP" : "SP"}
    </span>
  );
}

export function ArchetypeBadge({ arch, locale }: { arch: string; locale: Locale }) {
  return (
    <span className="inline-flex items-center rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#D4D4D8]">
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
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <span className="text-[#D4D4D8]">{label}</span>
        <div className="flex items-center gap-2 text-[11.5px] tabular-nums">
          {pct !== null ? (
            <span className="font-semibold text-[#FAFAFA]">{pct}%</span>
          ) : (
            <span className="text-[#71717A]">{emptyLabel ?? "—"}</span>
          )}
          {cmpPct !== null && (
            <span className="text-[#60A5FA]">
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
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
        {pct !== null && (
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#3B82F6] to-[#60A5FA] transition-all duration-300"
            style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
          />
        )}
        {cmpPct !== null && (
          <div
            className="absolute top-0 bottom-0 w-1 rounded-full bg-[#F87171]"
            style={{ left: `calc(${Math.max(1, Math.min(99, cmpPct))}% - 2px)` }}
          />
        )}
        {basePct !== null && (
          <div
            className="absolute top-0 bottom-0 w-[1.5px] bg-white/50"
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
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-white/[0.03] px-3.5 py-2 text-[12px] text-[#A1A1AA]">
      <Clock className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
      <span>{t(locale, "season16_timer_strip")}</span>
    </div>
  );
}
