"use client";

import React from "react";
import { motion } from "motion/react";
import { Clock, FileSearch } from "lucide-react";
import { archetypeLabel, t } from "@/lib/i18n";
import type { Locale, MapSide, Role } from "@/lib/types";

/**
 * Broadcast-grade geometric esports organization shield crest (all 44 pro teams mapped to
 * authentic org colorways — zero third-party logo copyright risk, zero broken external hotlinks).
 */
interface TeamBrandSpec {
  tag: string;
  primary: string;
  accent: string;
  fg: string;
}

const TEAM_BRAND_MAP: Array<[string, TeamBrandSpec]> = [
  ["cloud9", { tag: "C9", primary: "#1D4ED8", accent: "#3B82F6", fg: "#FFFFFF" }],
  ["flyquest", { tag: "FLY", primary: "#059669", accent: "#10B981", fg: "#FFFFFF" }],
  ["lyon", { tag: "LYON", primary: "#B45309", accent: "#F59E0B", fg: "#FFFFFF" }],
  ["liquid", { tag: "TL", primary: "#1E40AF", accent: "#3B82F6", fg: "#FFFFFF" }],
  ["100 thieves", { tag: "100T", primary: "#DC2626", accent: "#EF4444", fg: "#FFFFFF" }],
  ["shopify", { tag: "SR", primary: "#15803D", accent: "#22C55E", fg: "#FFFFFF" }],
  ["dignitas", { tag: "DIG", primary: "#A16207", accent: "#EAB308", fg: "#FFFFFF" }],
  ["disguised", { tag: "DSG", primary: "#3F3F46", accent: "#71717A", fg: "#FFFFFF" }],
  ["sentinels", { tag: "SEN", primary: "#BE123C", accent: "#F43F5E", fg: "#FFFFFF" }],
  ["g2", { tag: "G2", primary: "#111827", accent: "#E11D48", fg: "#FFFFFF" }],
  ["karmine corp blue", { tag: "KCB", primary: "#0369A1", accent: "#38BDF8", fg: "#FFFFFF" }],
  ["karmine", { tag: "KC", primary: "#1D4ED8", accent: "#60A5FA", fg: "#FFFFFF" }],
  ["fnatic", { tag: "FNC", primary: "#C2410C", accent: "#F97316", fg: "#FFFFFF" }],
  ["koi", { tag: "MKOI", primary: "#6D28D9", accent: "#8B5CF6", fg: "#FFFFFF" }],
  ["giantx", { tag: "GX", primary: "#0E7490", accent: "#06B6D4", fg: "#FFFFFF" }],
  ["bds", { tag: "BDS", primary: "#BE185D", accent: "#EC4899", fg: "#FFFFFF" }],
  ["heretics", { tag: "TH", primary: "#334155", accent: "#94A3B8", fg: "#FFFFFF" }],
  ["vitality", { tag: "VIT", primary: "#A16207", accent: "#FACC15", fg: "#FFFFFF" }],
  ["sk gaming", { tag: "SK", primary: "#334155", accent: "#64748B", fg: "#FFFFFF" }],
  ["rogue", { tag: "RGE", primary: "#0369A1", accent: "#38BDF8", fg: "#FFFFFF" }],
  ["los ratones", { tag: "LR", primary: "#0E7490", accent: "#FACC15", fg: "#FFFFFF" }],
  ["natus vincere", { tag: "NAVI", primary: "#A16207", accent: "#FACC15", fg: "#FFFFFF" }],
  ["shifters", { tag: "SHFT", primary: "#6D28D9", accent: "#A78BFA", fg: "#FFFFFF" }],
  ["t1", { tag: "T1", primary: "#BE123C", accent: "#F43F5E", fg: "#FFFFFF" }],
  ["gen.g", { tag: "GEN", primary: "#A16207", accent: "#EAB308", fg: "#FFFFFF" }],
  ["hanwha", { tag: "HLE", primary: "#C2410C", accent: "#FB923C", fg: "#FFFFFF" }],
  ["dplus", { tag: "DK", primary: "#0F766E", accent: "#14B8A6", fg: "#FFFFFF" }],
  ["kt rolster", { tag: "KT", primary: "#B91C1C", accent: "#EF4444", fg: "#FFFFFF" }],
  ["nongshim", { tag: "NS", primary: "#991B1B", accent: "#EF4444", fg: "#FFFFFF" }],
  ["bnk", { tag: "BFX", primary: "#B45309", accent: "#F59E0B", fg: "#FFFFFF" }],
  ["drx", { tag: "DRX", primary: "#1D4ED8", accent: "#3B82F6", fg: "#FFFFFF" }],
  ["freecs", { tag: "DNF", primary: "#C2410C", accent: "#F97316", fg: "#FFFFFF" }],
  ["brion", { tag: "BRO", primary: "#047857", accent: "#10B981", fg: "#FFFFFF" }],
  ["vivo keyd", { tag: "VKS", primary: "#6D28D9", accent: "#8B5CF6", fg: "#FFFFFF" }],
  ["loud", { tag: "LLL", primary: "#15803D", accent: "#22C55E", fg: "#FFFFFF" }],
  ["red kalunga", { tag: "RED", primary: "#B91C1C", accent: "#EF4444", fg: "#FFFFFF" }],
  ["furia", { tag: "FUR", primary: "#18181B", accent: "#71717A", fg: "#FFFFFF" }],
  ["pain gaming", { tag: "PNG", primary: "#BE123C", accent: "#F43F5E", fg: "#FFFFFF" }],
  ["isurus", { tag: "ISG", primary: "#0369A1", accent: "#0EA5E9", fg: "#FFFFFF" }],
  ["leviat", { tag: "LEV", primary: "#0284C7", accent: "#38BDF8", fg: "#FFFFFF" }],
  ["fluxo", { tag: "FXW", primary: "#5B21B6", accent: "#8B5CF6", fg: "#FFFFFF" }],
  ["maryville", { tag: "MU", primary: "#B91C1C", accent: "#EF4444", fg: "#FFFFFF" }],
  ["cupid", { tag: "CUP", primary: "#BE185D", accent: "#EC4899", fg: "#FFFFFF" }],
  ["fuego", { tag: "FG", primary: "#C2410C", accent: "#F59E0B", fg: "#FFFFFF" }],
  ["zeu5", { tag: "Z5", primary: "#0369A1", accent: "#F59E0B", fg: "#FFFFFF" }],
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

export function isTeamTagRedundant(name: string): boolean {
  return getTeamTag(name).toLowerCase() === name.trim().toLowerCase();
}

/**
 * Crisp geometric League of Legends lane / role icons (TOP, JGL, MID, BOT, SUP).
 */
export function RoleIcon({
  role,
  className = "h-4 w-4",
}: {
  role: Role;
  className?: string;
}) {
  switch (role) {
    case "top":
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
          <path d="M3 16V3H16L13 6H6V13L3 16Z" fill="currentColor" />
          <path d="M17 4V17H4L7 14H14V7L17 4Z" fill="currentColor" fillOpacity="0.28" />
          <rect x="8.5" y="8.5" width="3" height="3" fill="currentColor" fillOpacity="0.45" />
        </svg>
      );
    case "jungle":
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
          <path
            d="M10 2.5C11.4 5.5 11.8 8.7 10 13.5C8.2 8.7 8.6 5.5 10 2.5Z"
            fill="currentColor"
          />
          <path
            d="M4.2 6.5C6.8 8 8.3 10.6 8.8 14.8C6 12.6 4.4 9.8 4.2 6.5Z"
            fill="currentColor"
          />
          <path
            d="M15.8 6.5C13.2 8 11.7 10.6 11.2 14.8C14 12.6 15.6 9.8 15.8 6.5Z"
            fill="currentColor"
          />
          <path d="M7.5 16.5L10 14.2L12.5 16.5H7.5Z" fill="currentColor" fillOpacity="0.6" />
        </svg>
      );
    case "mid":
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
          <path d="M14.5 3H17V5.5L5.5 17H3V14.5L14.5 3Z" fill="currentColor" />
          <path d="M3 3H10.5L8 5.5H5.5V8L3 10.5V3Z" fill="currentColor" fillOpacity="0.28" />
          <path d="M17 17H9.5L12 14.5H14.5V12L17 9.5V17Z" fill="currentColor" fillOpacity="0.28" />
        </svg>
      );
    case "bot":
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
          <path d="M17 4V17H4L7 14H14V7L17 4Z" fill="currentColor" />
          <path d="M3 16V3H16L13 6H6V13L3 16Z" fill="currentColor" fillOpacity="0.28" />
          <rect x="8.5" y="8.5" width="3" height="3" fill="currentColor" fillOpacity="0.45" />
        </svg>
      );
    case "support":
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
          <path d="M10 3L12.2 7.5L10 17L7.8 7.5L10 3Z" fill="currentColor" />
          <path d="M2.5 6.5H7L8.2 10.5L5.4 9.5L2.5 6.5Z" fill="currentColor" fillOpacity="0.85" />
          <path d="M17.5 6.5H13L11.8 10.5L14.6 9.5L17.5 6.5Z" fill="currentColor" fillOpacity="0.85" />
        </svg>
      );
  }
}

export function TeamCrest({
  name,
  region,
  size = "sm",
}: {
  name: string;
  region?: string;
  size?: "xs" | "sm" | "md" | "lg";
  bare?: boolean;
}) {
  const low = name.toLowerCase();
  const matched = TEAM_BRAND_MAP.find(([needle]) => low.includes(needle))?.[1];
  const fallbackStyle: TeamBrandSpec = region?.includes("LCK")
    ? { tag: getTeamTag(name), primary: "#BE123C", accent: "#F43F5E", fg: "#FFFFFF" }
    : region?.includes("LEC")
      ? { tag: getTeamTag(name), primary: "#059669", accent: "#10B981", fg: "#FFFFFF" }
      : { tag: getTeamTag(name), primary: "#1D4ED8", accent: "#3B82F6", fg: "#FFFFFF" };

  const spec = matched ?? fallbackStyle;
  const tag = spec.tag;

  const dims = {
    xs: { box: "h-6 w-6", font: tag.length >= 4 ? "text-[7px]" : "text-[8.5px]" },
    sm: { box: "h-7 w-7", font: tag.length >= 4 ? "text-[8px]" : "text-[9.5px]" },
    md: { box: "h-9 w-9", font: tag.length >= 4 ? "text-[9.5px]" : "text-[11px]" },
    lg: { box: "h-11 w-11", font: tag.length >= 4 ? "text-[11px]" : "text-[13px]" },
  }[size];

  return (
    <span
      data-team-crest="1"
      aria-hidden="true"
      title={name}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-md font-broadcast font-extrabold tracking-tight leading-none select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] ${dims.box} ${dims.font}`}
      style={{
        backgroundColor: spec.primary,
        color: spec.fg,
        border: `1px solid ${spec.accent}66`,
      }}
    >
      {tag}
    </span>
  );
}

export function SectionHeading({
  title,
  subtitle,
  right,
  as = "h2",
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  as?: "h2" | "h3";
}) {
  const HeadingTag = as;
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <HeadingTag className="font-display text-[19px] font-extrabold tracking-[-0.025em] text-[var(--ink-primary)]">
          {title}
        </HeadingTag>
        {subtitle && <p className="mt-0.5 text-[13px] text-[var(--ink-secondary)]">{subtitle}</p>}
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
    neutral: "text-[var(--ink-primary)]",
    gold: "text-[var(--accent-amber)]",
    emerald: "text-[var(--accent-emerald)]",
    ruby: "text-[var(--accent-red)]",
    blue: "text-[var(--accent-blue)]",
  };
  return (
    <div key={value} className="tile-changed bento-card rounded-2xl px-4 py-3.5">
      <div className="text-[11.5px] font-semibold text-[var(--ink-muted)]">{label}</div>
      <div
        className={`value-flash mt-1 font-broadcast text-[30px] font-extrabold leading-none tracking-tight tabular-nums ${colorMap[tone]}`}
      >
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[11.5px] text-[var(--ink-muted)] tabular-nums truncate">{sub}</div>}
    </div>
  );
}

/**
 * Crisp Studio-Contrast Segmented Control powered by Motion `layoutId`.
 */
export function SegmentedTabs<T extends string>({
  layoutId,
  value,
  onChange,
  options,
  size = "sm",
  variant = "pill",
  surface = "light",
  className = "",
}: {
  layoutId: string;
  value: T;
  onChange: (next: T) => void;
  options: Array<{ id: T; label: string; badge?: string | number; disabled?: boolean }>;
  size?: "xs" | "sm" | "md";
  variant?: "pill" | "underline";
  surface?: "light" | "dark";
  className?: string;
}) {
  if (variant === "underline") {
    const isDark = surface === "dark";
    return (
      <div
        className={`flex items-center gap-1 overflow-x-auto border-b ${
          isDark ? "border-white/[0.1]" : "border-[#E2E5EC]"
        } ${className}`}
      >
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={opt.disabled}
              onClick={() => onChange(opt.id)}
              className={`relative shrink-0 px-3.5 py-2.5 text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                isDark
                  ? active
                    ? "text-white font-bold"
                    : "text-[#94A3B8] hover:text-white"
                  : active
                    ? "text-[#0F172A] font-bold"
                    : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {opt.label}
                {opt.badge !== undefined && (
                  <span
                    className={`font-mono text-[10.5px] ${
                      isDark
                        ? active
                          ? "text-[#7DD3FC] font-semibold"
                          : "text-[#94A3B8]"
                        : active
                          ? "text-[#1D4ED8] font-semibold"
                          : "text-[#64748B]"
                    }`}
                  >
                    {opt.badge}
                  </span>
                )}
              </span>
              {active && (
                <motion.span
                  layoutId={layoutId}
                  transition={{ type: "spring", duration: 0.24, bounce: 0.08 }}
                  className={`absolute inset-x-1 -bottom-[1px] h-[2px] ${
                    isDark ? "bg-[#38BDF8]" : "bg-[#0E1014]"
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  const pad =
    size === "xs"
      ? "px-2.5 py-1 text-[11.5px]"
      : size === "md"
        ? "px-4 py-1.5 text-[13px]"
        : "px-3 py-1.5 text-[12px]";
  return (
    <div
      className={`inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[var(--bg-hover)] p-1 border border-[var(--border-subtle)] ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={opt.disabled}
            onClick={() => onChange(opt.id)}
            className={`relative rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${pad} ${
              active
                ? "text-[var(--ink-primary)] font-bold"
                : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: "spring", duration: 0.24, bounce: 0.08 }}
                className="absolute inset-0 rounded-lg bg-[var(--bg-surface)] shadow-[0_1px_3px_rgba(14,16,20,0.12)] border border-[var(--border-subtle)]"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              <span>{opt.label}</span>
              {opt.badge !== undefined && (
                <span
                  className={`font-mono text-[10.5px] ${
                    active ? "text-[var(--accent-blue)] font-semibold" : "text-[var(--ink-muted)]"
                  }`}
                >
                  {opt.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function StageReveal({
  transitionKey,
  children,
  className = "",
}: {
  transitionKey: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      key={transitionKey}
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.17, ease: [0.23, 1, 0.32, 1] }}
      className={className}
    >
      {children}
    </motion.div>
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
      <span className="inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] border border-[#E2E5EC] px-2 py-0.5 text-[11px] font-medium text-[#475569] tabular-nums">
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
      className="tactical-btn inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] px-2 py-0.5 text-[11px] font-semibold text-[#0F172A] hover:bg-[#E2E8F0] cursor-pointer tabular-nums"
    >
      <FileSearch className="h-3 w-3 text-[#1D4ED8]" />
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
    strong: "bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]",
    moderate: "bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]",
    low_sample: "bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0]",
  };
  const key =
    grade === "strong" ? "grade_strong" : grade === "moderate" ? "grade_moderate" : "grade_low_sample";
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${styles[grade]}`}>
      {t(locale, key)}
    </span>
  );
}

export function SideBadge({ side }: { side: MapSide; locale?: Locale }) {
  const isBlue = side === "blue";
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white ${
        isBlue ? "bg-[#1D4ED8]" : "bg-[#DC2626]"
      }`}
    >
      {isBlue ? "Blue" : "Red"}
    </span>
  );
}

export function OrderBadge({ isFp }: { isFp: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
        isFp
          ? "bg-[#0E1014] text-white"
          : "bg-[#EEF0F4] text-[#475569] border border-[#D8DCE6]"
      }`}
    >
      {isFp ? "FP" : "SP"}
    </span>
  );
}

export function ArchetypeBadge({ arch, locale }: { arch: string; locale: Locale }) {
  return (
    <span className="inline-flex items-center rounded-md bg-[#F1F5F9] border border-[#E2E5EC] px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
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
        <span className="text-[#334155] font-medium">{label}</span>
        <div className="flex items-center gap-2 text-[11.5px] tabular-nums">
          {pct !== null ? (
            <span className="font-bold text-[#0F172A]">{pct}%</span>
          ) : (
            <span className="text-[#94A3B8]">{emptyLabel ?? "—"}</span>
          )}
          {cmpPct !== null && (
            <span className="text-[#1D4ED8] font-semibold">
              {compareLabel ? `${compareLabel}: ` : "vs "}
              {cmpPct}%
            </span>
          )}
          {basePct !== null && (
            <span className="text-[#64748B]">
              {t(locale, "vs_league")} {basePct}%
            </span>
          )}
        </div>
      </div>
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#E2E5EC]">
        {pct !== null && (
          <div
            className="h-full rounded-full bg-[#DC2626] transition-[width] duration-200"
            style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
          />
        )}
        {cmpPct !== null && (
          <div
            className="absolute top-0 bottom-0 z-10 w-1.5 rounded-full bg-[#1D4ED8] ring-1 ring-white"
            style={{ left: `calc(${Math.max(1, Math.min(99, cmpPct))}% - 3px)` }}
          />
        )}
        {basePct !== null && (
          <div
            className="absolute top-0 bottom-0 w-[1.5px] bg-[#0F172A]/50"
            style={{ left: `calc(${Math.max(1, Math.min(99, basePct))}%` }}
            title={`${t(locale, "vs_league")}: ${basePct}%`}
          />
        )}
      </div>
    </div>
  );
}

export function Season16TimerStrip({ locale }: { locale: Locale }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#38BDF8]/[0.08] border border-[#38BDF8]/25 px-3.5 py-2 text-[12px] text-[#BAE6FD]">
      <Clock className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
      <span>{t(locale, "season16_timer_strip")}</span>
    </div>
  );
}
