"use client";

import React, { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeftRight,
  BarChart3,
  ChevronDown,
  Code2,
  FileText,
  Keyboard,
  Layers,
  LayoutGrid,
  Moon,
  Play,
  Printer,
  Search,
  Share2,
  ShieldCheck,
  Sun,
  Swords,
  Target,
} from "lucide-react";
import { DRiftLogo } from "./DRiftLogo";
import { getTeamTag, TeamCrest } from "./TacticalPrimitives";
import { t } from "@/lib/i18n";
import type {
  ActiveWorkspace,
  Locale,
  MatchFormat,
  TeamDossier,
} from "@/lib/types";

interface TopCommandBarProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  workspace: ActiveWorkspace;
  isPrepHub: boolean;
  liveSeriesFormat: MatchFormat;
  latestPatch: string;
  top5Pct: string;
  theme: "light" | "dark";
  toolsMenuOpen: boolean;
  showTourInvite: boolean;
  locale: Locale;
  onNavigateWorkspace: (ws: ActiveWorkspace) => void;
  onOpenTeamPicker: (side: "our" | "opp") => void;
  onSwapTeams: () => void;
  onChangeFormat: (fmt: MatchFormat) => void;
  onOpenCommandSearch: () => void;
  onJumpJetBrainsIde: () => void;
  onToggleTheme: () => void;
  onSetToolsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onStartTour: () => void;
  onOpenWhiteboard: () => void;
  onPrintA4: () => void;
  onShareLink: () => void;
  onOpenMethodology: () => void;
  onOpenShortcuts: () => void;
}

const STEP_NAV_ITEMS = [
  ["prep", "Prep", FileText],
  ["plan", "Plan", Layers],
  ["practice", "Practice", Target],
  ["draft", "Draft", Swords],
] as const;

/**
 * Unified Global Command Bar (Workstream 1.4 & Workstream 4).
 * Houses the single global Bo1/Bo3/Bo5 switcher, 5-tab workflow nav, matchup switcher,
 * and mobile-friendly labeled action controls (zero unlabeled icon-only buttons at 390px).
 */
export function TopCommandBar({
  ourTeam,
  oppTeam,
  workspace,
  isPrepHub,
  liveSeriesFormat,
  latestPatch,
  top5Pct,
  theme,
  toolsMenuOpen,
  showTourInvite,
  locale,
  onNavigateWorkspace,
  onOpenTeamPicker,
  onSwapTeams,
  onChangeFormat,
  onOpenCommandSearch,
  onJumpJetBrainsIde,
  onToggleTheme,
  onSetToolsMenuOpen,
  onStartTour,
  onOpenWhiteboard,
  onPrintA4,
  onShareLink,
  onOpenMethodology,
  onOpenShortcuts,
}: TopCommandBarProps) {
  const isDark = theme === "dark";
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!toolsMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        onSetToolsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSetToolsMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [toolsMenuOpen, onSetToolsMenuOpen]);

  return (
    <header className="editorial-header sticky top-0 z-50 backdrop-blur-md">
      <div className="mx-auto max-w-[1560px] px-2.5 sm:px-5 lg:px-6">
        <div className="flex h-14 items-center justify-between gap-1.5 sm:gap-3">
          {/* Left: Brand + Matchup Switcher + Single Global Bo1/Bo3/Bo5 Format Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 min-w-0">
            <button
              type="button"
              onClick={() => onNavigateWorkspace("prep")}
              className="tactical-btn flex items-center gap-1.5 shrink-0 text-left cursor-pointer group min-h-[36px]"
            >
              <DRiftLogo
                size={24}
                className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:scale-105"
              />
              <div className="flex items-center gap-1.5">
                <span
                  className={`font-display text-[14.5px] sm:text-[17px] font-extrabold tracking-[-0.03em] leading-none ${
                    isDark ? "text-white" : "text-[#0B0F17]"
                  }`}
                >
                  d-Rift
                </span>
                <span
                  title={`Latest official GRID pro match patch (${latestPatch})`}
                  className={`hidden 2xl:inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                    isDark
                      ? "bg-[#171D2C] border-white/[0.08] text-[#94A3B8]"
                      : "bg-[#F3F5F8] border-[#E4E7EC] text-[#667085]"
                  }`}
                >
                  v{latestPatch}
                </span>
              </div>
            </button>

            {/* Compact Mobile/Tablet Matchup Switcher Pill (zero clipping at 390px) */}
            <div
              className={`flex lg:hidden items-center gap-0.5 rounded-lg border p-0.5 shrink-0 ${
                isDark
                  ? "bg-[#111622] border-white/[0.12]"
                  : "bg-[#F3F5F8] border-[#E4E7EC]"
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenTeamPicker("our")}
                aria-label={`${getTeamTag(ourTeam.team_name)} — ${ourTeam.team_name} (Switch our team)`}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-1.5 py-1 border text-[10.5px] font-extrabold cursor-pointer ${
                  isDark
                    ? "bg-[#0284C7]/25 border-[#38BDF8]/40 text-white"
                    : "bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]"
                }`}
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#0284C7] shrink-0" />
                <span>{getTeamTag(ourTeam.team_name)}</span>
              </button>
              <button
                type="button"
                onClick={onSwapTeams}
                aria-label={`Swap — ${t(locale, "swap_teams")}`}
                title={t(locale, "swap_teams")}
                className={`tactical-btn inline-flex min-h-[36px] min-w-[30px] items-center justify-center rounded-md border px-1 py-1 cursor-pointer ${
                  isDark
                    ? "border-white/[0.12] bg-white/[0.06] text-[#CBD5E1]"
                    : "border-[#E4E7EC] bg-white text-[#475467]"
                }`}
              >
                <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onOpenTeamPicker("opp")}
                aria-label={`${getTeamTag(oppTeam.team_name)} — ${oppTeam.team_name} (Switch opponent)`}
                className={`inline-flex min-h-[36px] items-center rounded-md px-1.5 py-1 border text-[10.5px] font-extrabold cursor-pointer ${
                  isDark
                    ? "bg-[#E11D48]/25 border-[#FB7185]/35 text-white"
                    : "bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]"
                }`}
              >
                <span>{getTeamTag(oppTeam.team_name)}</span>
              </button>
            </div>

            {/* Desktop Matchup Switcher Pill */}
            <div
              className={`hidden lg:flex items-center gap-1 rounded-xl border p-0.5 ${
                isDark
                  ? "bg-[#111622] border-white/[0.1]"
                  : "bg-[#F3F5F8] border-[#E4E7EC]"
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenTeamPicker("our")}
                aria-label={`${getTeamTag(ourTeam.team_name)} — ${ourTeam.team_name} (Switch our team)`}
                title={`Coaching (You): ${ourTeam.team_name} — Click to switch our team`}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 border text-[11px] font-extrabold tracking-tight cursor-pointer ${
                  isDark
                    ? "bg-[#0284C7]/24 border-[#38BDF8]/40 text-white hover:bg-[#0284C7]/40"
                    : "bg-white border-[#BAE6FD] text-[#0B0F17] hover:border-[#0284C7] shadow-[0_1px_2px_rgba(11,15,23,0.04)]"
                }`}
              >
                <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" bare />
                <span
                  className={`rounded px-1 py-px font-mono text-[8.5px] font-extrabold uppercase tracking-wider leading-none ${
                    isDark
                      ? "bg-[#38BDF8]/25 text-[#BAE6FD]"
                      : "bg-[#E0F2FE] text-[#0369A1]"
                  }`}
                >
                  YOU
                </span>
              </button>
              <button
                type="button"
                onClick={onSwapTeams}
                aria-label={`VS — ${t(locale, "swap_teams")}`}
                title={`${t(locale, "swap_teams")} (${ourTeam.team_name} ⇄ ${oppTeam.team_name})`}
                className={`tactical-btn group inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10px] font-bold cursor-pointer ${
                  isDark
                    ? "text-[#CBD5E1] hover:bg-white/[0.08] hover:text-[#38BDF8]"
                    : "text-[#475467] hover:bg-white hover:text-[#0284C7]"
                }`}
              >
                <ArrowLeftRight
                  className={`h-3 w-3 transition-transform duration-200 group-hover:rotate-180 ${
                    isDark ? "text-[#38BDF8]" : "text-[#0284C7]"
                  }`}
                  aria-hidden="true"
                />
                <span className="tracking-wider">VS</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenTeamPicker("opp")}
                aria-label={`${getTeamTag(oppTeam.team_name)} — ${oppTeam.team_name} (Switch opponent)`}
                title={`Opponent: ${oppTeam.team_name} — Click to switch opponent`}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 border text-[11px] font-extrabold tracking-tight cursor-pointer ${
                  isDark
                    ? "bg-[#E11D48]/22 border-[#FB7185]/35 text-white hover:bg-[#E11D48]/38"
                    : "bg-white border-[#FECDD3] text-[#0B0F17] hover:border-[#E11D48] shadow-[0_1px_2px_rgba(11,15,23,0.04)]"
                }`}
              >
                <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" bare />
              </button>
            </div>

            {/* Single Global Series Format Switcher (Bo1 | Bo3 | Bo5) */}
            <div
              role="group"
              aria-label="Global match format"
              data-testid="global-format-toggle"
              className={`hidden lg:inline-flex items-center rounded-xl border p-0.5 font-mono text-[11px] font-bold ${
                isDark
                  ? "bg-[#111622] border-white/[0.1]"
                  : "bg-[#F3F5F8] border-[#E4E7EC]"
              }`}
            >
              {(["bo1", "bo3", "bo5"] as const).map((fmt) => {
                const active = liveSeriesFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={active}
                    data-testid={`global-fmt-${fmt}`}
                    onClick={() => onChangeFormat(fmt)}
                    className={`tactical-btn rounded-lg px-2 py-1 leading-none cursor-pointer ${
                      active
                        ? isDark
                          ? "bg-[#F4F6FB] text-[#05070B] shadow-xs"
                          : "bg-[#0B0F17] text-white shadow-xs"
                        : isDark
                          ? "text-[#94A3B8] hover:text-white"
                          : "text-[#475467] hover:text-[#0B0F17]"
                    }`}
                  >
                    {fmt === "bo1" ? "Bo1" : fmt === "bo3" ? "Bo3" : "Bo5"}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center: 5 Crisp Single-Word Workflow Tabs */}
          <nav
            aria-label="Primary workflow"
            className="hidden lg:flex h-14 shrink-0 items-stretch gap-1 xl:gap-2"
          >
            {STEP_NAV_ITEMS.map(([id, label]) => {
              const active =
                id === "prep"
                  ? isPrepHub
                  : id === "plan"
                    ? workspace === "plan" || workspace === "bo3"
                    : workspace === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`nav-tab-${id}`}
                  onClick={() => onNavigateWorkspace(id)}
                  className={`relative inline-flex items-center px-2.5 xl:px-3 text-[13px] transition-colors cursor-pointer ${
                    active
                      ? isDark
                        ? "text-white font-bold"
                        : "text-[#0B0F17] font-bold"
                      : isDark
                        ? "text-[#94A3B8] font-medium hover:text-[#E2E8F0]"
                        : "text-[#475467] font-medium hover:text-[#0B0F17]"
                  }`}
                >
                  <span className="whitespace-nowrap">{label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="editorial-nav-beam absolute inset-x-1.5 bottom-0 h-[2.5px] rounded-t-full"
                    />
                  )}
                </button>
              );
            })}

            <button
              type="button"
              data-testid="nav-tab-proof"
              onClick={() => onNavigateWorkspace("proof")}
              className={`relative inline-flex items-center gap-1.5 px-2.5 xl:px-3 text-[13px] transition-colors cursor-pointer ${
                workspace === "proof"
                  ? isDark
                    ? "text-white font-bold"
                    : "text-[#0B0F17] font-bold"
                  : isDark
                    ? "text-[#94A3B8] font-medium hover:text-[#E2E8F0]"
                    : "text-[#475467] font-medium hover:text-[#0B0F17]"
              }`}
            >
              <ShieldCheck className={`h-3.5 w-3.5 ${isDark ? "text-[#34D399]" : "text-[#059669]"}`} />
              <span className="whitespace-nowrap">{t(locale, "nav_proof")}</span>
              {workspace === "proof" && (
                <span
                  aria-hidden="true"
                  className="editorial-nav-beam-proof absolute inset-x-1.5 bottom-0 h-[2.5px] rounded-t-full"
                />
              )}
            </button>
          </nav>

          {/* Right: Labeled Utility Controls (never unlabeled icon-only buttons on 390px!) */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenCommandSearch}
              aria-label="Global Search (Ctrl+K)"
              title="Global Search (Ctrl+K)"
              className={`tactical-btn inline-flex min-h-[36px] sm:h-8 justify-center items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border px-2 sm:px-2.5 text-[11px] sm:text-[12px] font-medium cursor-pointer ${
                isDark
                  ? "border-white/[0.1] bg-[#111622] text-[#CBD5E1] hover:border-white/25 hover:text-white"
                  : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17]"
              }`}
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Search</span>
              <kbd
                aria-hidden="true"
                className={`hidden sm:inline rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  isDark
                    ? "bg-white/[0.08] text-[#CBD5E1]"
                    : "bg-white border border-[#E4E7EC] text-[#475467]"
                }`}
              >
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              data-testid="header-jetbrains-ide-btn"
              onClick={onJumpJetBrainsIde}
              title="Native Kotlin IntelliJ/PyCharm IDE Plugin (.drift DSL) + 10-Tool MCP Server"
              className={`hidden xl:inline-flex tactical-btn h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 font-mono text-[11px] font-semibold cursor-pointer ${
                isDark
                  ? "border-[#38BDF8]/35 bg-[#0284C7]/15 text-[#BAE6FD] hover:border-[#38BDF8]/60 hover:bg-[#0284C7]/25 hover:text-white"
                  : "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1] hover:border-[#0284C7] hover:bg-[#E0F2FE]"
              }`}
            >
              <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>IDE + MCP</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                theme === "light"
                  ? "Switch to Obsidian Dark mode"
                  : "Switch to Studio Light mode"
              }
              title={
                theme === "light"
                  ? "Switch to Obsidian Dark Mode"
                  : "Switch to Studio Light Mode"
              }
              className={`hidden sm:inline-flex tactical-btn h-8 w-8 items-center justify-center shrink-0 rounded-lg border cursor-pointer ${
                isDark
                  ? "border-white/[0.1] bg-[#111622] text-[#CBD5E1] hover:border-white/25 hover:text-white"
                  : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17]"
              }`}
            >
              {theme === "light" ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5 text-[#FBBF24]" />
              )}
            </button>

            <div ref={toolsMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={toolsMenuOpen}
                aria-label={t(locale, "nav_tools_menu")}
                onClick={() => onSetToolsMenuOpen((o) => !o)}
                className={`tactical-btn inline-flex min-h-[36px] sm:h-8 justify-center items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border px-2 sm:px-2.5 text-[11px] sm:text-[12px] font-medium cursor-pointer ${
                  toolsMenuOpen
                    ? isDark
                      ? "border-white/30 bg-white/12 text-white"
                      : "border-[#0B0F17] bg-[#0B0F17] text-white"
                    : isDark
                      ? "border-white/[0.1] bg-[#111622] text-[#E2E8F0] hover:border-white/25 hover:text-white"
                      : "border-[#E4E7EC] bg-[#F8F9FA] text-[#0B0F17] hover:border-[#CBD5E1]"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">{t(locale, "nav_tools_menu")}</span>
                <ChevronDown
                  className={`hidden sm:inline-block h-3 w-3 shrink-0 transition-transform duration-150 ${
                    toolsMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              <AnimatePresence>
                {toolsMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 4, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 2, scale: 0.96 }}
                    transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
                    className={`origin-top-right absolute right-0 mt-2 w-64 rounded-xl border p-1.5 z-50 ${
                      isDark
                        ? "border-[#232B3B] bg-[#111622] text-[#F4F6FB] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)]"
                        : "border-[#E4E7EC] bg-white text-[#0B0F17] shadow-[0_20px_50px_-14px_rgba(11,15,23,0.18)]"
                    }`}
                  >
                    <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#667085]">
                      {t(locale, "nav_tools_menu")}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onSetToolsMenuOpen(false);
                        onToggleTheme();
                      }}
                      className={`sm:hidden tactical-btn flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      {theme === "light" ? (
                        <Moon className="h-4 w-4 text-[#0284C7]" />
                      ) : (
                        <Sun className="h-4 w-4 text-[#FBBF24]" />
                      )}
                      <span>{theme === "light" ? "Obsidian Dark Mode" : "Studio Light Mode"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onStartTour}
                      className={`tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Play className={`h-3.5 w-3.5 fill-current ${isDark ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                        <span>60-Second Guided Demo</span>
                      </span>
                      {showTourInvite && (
                        <span className="rounded bg-[#0284C7]/15 px-1.5 py-px font-mono text-[9.5px] font-bold text-[#0284C7]">
                          Tour
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSetToolsMenuOpen(false);
                        onOpenWhiteboard();
                      }}
                      className={`tactical-btn flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      <Printer className={`h-4 w-4 ${isDark ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                      <span>{t(locale, "whiteboard_btn")}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSetToolsMenuOpen(false);
                        onPrintA4();
                      }}
                      className={`tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <FileText className={`h-4 w-4 ${isDark ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                        <span>Print Stage Sheet</span>
                      </span>
                      <span className="font-mono text-[10px] text-[#667085]">1-Page A4</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSetToolsMenuOpen(false);
                        onShareLink();
                      }}
                      className={`tactical-btn flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      <Share2 className="h-4 w-4 text-[#667085]" />
                      <span>{t(locale, "copy_scenario_link")}</span>
                    </button>

                    <div className={`my-1 border-t ${isDark ? "border-white/[0.08]" : "border-[#E4E7EC]"}`} />

                    <button
                      type="button"
                      onClick={() => {
                        onSetToolsMenuOpen(false);
                        onOpenMethodology();
                      }}
                      className={`tactical-btn flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <BarChart3 className={`h-4 w-4 ${isDark ? "text-[#34D399]" : "text-[#059669]"}`} />
                        <span>{t(locale, "nav_methodology")}</span>
                      </span>
                      <span className={`font-mono text-[11px] font-bold ${isDark ? "text-[#34D399]" : "text-[#059669]"}`}>
                        {top5Pct}%
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSetToolsMenuOpen(false);
                        onOpenShortcuts();
                      }}
                      className={`tactical-btn flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                        isDark
                          ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                          : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Keyboard className="h-4 w-4 text-[#667085]" />
                        <span>{t(locale, "shortcuts_btn")}</span>
                      </span>
                      <kbd
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          isDark
                            ? "bg-white/[0.1] text-[#CBD5E1]"
                            : "bg-[#F3F5F8] text-[#344054]"
                        }`}
                      >
                        ?
                      </kbd>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Mobile & Tablet Navigation + Global Bo1/Bo3/Bo5 Switcher (>=36px touch targets, 0px overflow) */}
        <nav
          aria-label="Mobile workflow"
          className={`flex lg:hidden flex-wrap items-center justify-between gap-1.5 border-t py-1.5 ${
            isDark ? "border-white/[0.08]" : "border-[#E4E7EC]"
          }`}
        >
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {STEP_NAV_ITEMS.map(([id, label]) => {
              const active =
                id === "prep"
                  ? isPrepHub
                  : id === "plan"
                    ? workspace === "plan" || workspace === "bo3"
                    : workspace === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onNavigateWorkspace(id)}
                  className={`shrink-0 inline-flex items-center rounded-lg px-2 sm:px-2.5 py-1.5 min-h-[36px] text-[11.5px] sm:text-[12px] cursor-pointer ${
                    active
                      ? isDark
                        ? "bg-[#F4F6FB] text-[#05070B] font-bold"
                        : "bg-[#0B0F17] text-white font-bold"
                      : isDark
                        ? "text-[#94A3B8] font-medium hover:text-white"
                        : "text-[#475467] font-medium hover:text-[#0B0F17]"
                  }`}
                >
                  <span>{label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onNavigateWorkspace("proof")}
              className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1.5 min-h-[36px] text-[11.5px] sm:text-[12px] cursor-pointer ${
                workspace === "proof"
                  ? "bg-[#059669] text-white font-bold"
                  : isDark
                    ? "text-[#34D399] font-medium hover:text-white"
                    : "text-[#059669] font-semibold hover:bg-[#ECFDF5]"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{t(locale, "nav_proof")}</span>
            </button>
          </div>

          <div
            role="group"
            aria-label="Mobile match format"
            className={`inline-flex shrink-0 items-center rounded-lg border p-0.5 font-mono text-[10.5px] font-bold ${
              isDark ? "bg-[#111622] border-white/[0.1]" : "bg-[#F3F5F8] border-[#E4E7EC]"
            }`}
          >
            {(["bo1", "bo3", "bo5"] as const).map((fmt) => {
              const active = liveSeriesFormat === fmt;
              return (
                <button
                  key={fmt}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeFormat(fmt)}
                  className={`rounded-md px-2 min-h-[36px] inline-flex items-center leading-none cursor-pointer ${
                    active
                      ? isDark
                        ? "bg-[#F4F6FB] text-[#05070B]"
                        : "bg-[#0B0F17] text-white"
                      : isDark
                        ? "text-[#94A3B8]"
                        : "text-[#475467]"
                  }`}
                >
                  {fmt === "bo1" ? "Bo1" : fmt === "bo3" ? "Bo3" : "Bo5"}
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </header>
  );
}
