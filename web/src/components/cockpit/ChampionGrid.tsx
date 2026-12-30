"use client";

import React, { memo, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Lock, Search, Shield, Sparkles, Swords, X } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { ROLES } from "@/lib/draft-engine";
import { fmtWL, roleLabel, t } from "@/lib/i18n";
import { computeFearlessVaultEconomy, type CoachGridFilter } from "@/lib/pro-coach";
import type {
  ChampionModelEntry,
  DraftModelBundle,
  FearlessBurnRecord,
  Locale,
  PlayerProfile,
  Role,
} from "@/lib/types";

export type GridSortMode = "patch" | "alpha" | "smart";

export interface HoverWinPreview {
  deltaPct: number;
  label: string;
  tag?: string;
  tone: "pos" | "neg" | "neutral";
}

interface ChampionGridProps {
  roleFilter: Role | "all";
  onRoleFilterChange: (rf: Role | "all") => void;
  gridSortMode?: GridSortMode;
  onGridSortModeChange?: (mode: GridSortMode) => void;
  coachFilter?: CoachGridFilter;
  onCoachFilterChange?: (cf: CoachGridFilter) => void;
  coachFilterCounts?: Record<CoachGridFilter, number>;
  searchText: string;
  onSearchTextChange: (q: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  comfortSlider: number;
  onComfortSliderChange: (v: number) => void;
  filteredChampions: ChampionModelEntry[];
  unavailable: Set<string>;
  burnedGameByChamp: Map<string, number>;
  burnedFearless: FearlessBurnRecord[];
  activeRoster: Record<Role, PlayerProfile>;
  openRoleProbs?: Record<Role, number>;
  isBanTurn?: boolean;
  isDraftComplete: boolean;
  onLockChampion: (champ: string) => void;
  getHoverWinPreview?: (champ: string) => HoverWinPreview | null;
  top5Pct?: string;
  model: DraftModelBundle;
  locale: Locale;
}

export const ChampionGrid = memo(function ChampionGrid({
  roleFilter,
  onRoleFilterChange,
  gridSortMode = "patch",
  onGridSortModeChange,
  coachFilter = "all",
  onCoachFilterChange,
  coachFilterCounts,
  searchText,
  onSearchTextChange,
  searchInputRef,
  comfortSlider,
  onComfortSliderChange,
  filteredChampions,
  unavailable,
  burnedGameByChamp,
  burnedFearless,
  activeRoster,
  openRoleProbs,
  isBanTurn = false,
  isDraftComplete,
  onLockChampion,
  getHoverWinPreview,
  top5Pct = "57.92",
  model,
  locale,
}: ChampionGridProps) {
  const [hoveredChamp, setHoveredChamp] = useState<string | null>(null);
  const [vaultRoleFilter, setVaultRoleFilter] = useState<Role | "all">("all");

  useEffect(() => {
    if (burnedFearless.length === 0 && vaultRoleFilter !== "all") {
      setVaultRoleFilter("all");
    }
  }, [burnedFearless.length, vaultRoleFilter]);

  const vaultEconomy = useMemo(
    () =>
      computeFearlessVaultEconomy({
        burnedFearless,
        unavailable,
        model,
        locale,
      }),
    [burnedFearless, unavailable, model, locale]
  );

  const visibleBurned = useMemo(
    () =>
      vaultRoleFilter === "all"
        ? vaultEconomy.uniqueBurned
        : vaultEconomy.burnedByRole[vaultRoleFilter],
    [vaultRoleFilter, vaultEconomy.uniqueBurned, vaultEconomy.burnedByRole]
  );

  const hoveredIntel = useMemo(() => {
    if (!hoveredChamp) return null;
    const cm = model.champions[hoveredChamp];
    if (!cm) return null;
    const burnedG = burnedGameByChamp.get(cm.name);
    const starterHits = ROLES.map((r) => {
      const pl = activeRoster[r];
      const hit = pl?.pool?.find((p) => p.champion === cm.name);
      const isOpen = openRoleProbs ? (openRoleProbs[r] ?? 0) >= 0.35 : true;
      return hit
        ? {
            player: pl.player_name,
            role: r,
            games: hit.games,
            wins: hit.wins,
            wr: hit.raw_wr,
            gd14: hit.avg_gd14,
            isOpen,
          }
        : null;
    })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || b.games - a.games);
    const winPreview =
      !isDraftComplete && !unavailable.has(cm.name) && getHoverWinPreview
        ? getHoverWinPreview(cm.name)
        : null;
    return {
      cm,
      burnedG,
      bestStarter: starterHits[0] ?? null,
      winPreview,
    };
  }, [hoveredChamp, model.champions, burnedGameByChamp, activeRoster, openRoleProbs, isDraftComplete, unavailable, getHoverWinPreview]);

  return (
    <div className="bento-card rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          role="group"
          aria-label="Champion role filter"
          className="inline-flex items-center gap-0.5 rounded-lg bg-[#EEF0F4] p-0.5 border border-[#E2E5EC]"
        >
          {(["all", ...ROLES] as const).map((rf) => {
            const active = roleFilter === rf;
            return (
              <button
                key={rf}
                type="button"
                aria-pressed={active}
                onClick={() => onRoleFilterChange(rf)}
                className={`tactical-btn rounded-md px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer ${
                  active
                    ? "bg-[#0E1014] text-white shadow-xs"
                    : "text-[#475569] hover:text-[#0F172A]"
                }`}
              >
                {rf === "all" ? "All" : roleLabel(rf, locale)}
              </button>
            );
          })}
        </div>

        <div className="relative flex-1 min-w-[140px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
          <input
            ref={searchInputRef}
            id="champion-grid-search"
            name="champion-grid-search"
            type="text"
            aria-label="Search champions (press / to focus)"
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (isDraftComplete) return;
                const firstOpen = filteredChampions.find((c) => !unavailable.has(c.name));
                if (firstOpen) onLockChampion(firstOpen.name);
              } else if (e.key === "Escape") {
                onSearchTextChange("");
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            placeholder={t(locale, "search_placeholder")}
            className="w-full rounded-lg border border-[#D8DCE6] bg-[#F8F9FB] pl-8 pr-8 py-1.5 text-[12px] text-[#0F172A] placeholder:text-[#64748B] focus:border-[#1D4ED8] focus:bg-[var(--bg-surface)] focus:outline-none"
          />
          {searchText ? (
            <button
              type="button"
              data-compact-touch="true"
              onClick={() => {
                onSearchTextChange("");
                window.requestAnimationFrame(() => {
                  const el = searchInputRef?.current;
                  if (el) {
                    el.focus();
                    try {
                      el.setSelectionRange(0, 0);
                    } catch {
                      // ignore unsupported input selection ranges
                    }
                  }
                });
              }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded bg-[#EEF0F4] px-1.5 py-px font-mono text-[10px] font-semibold text-[#64748B]"
            >
              /
            </kbd>
          )}
        </div>

        {onGridSortModeChange && (
          <div
            role="group"
            aria-label="Champion grid sort order"
            title="Fixed Patch or A–Z keeps champion positions locked under your cursor across every turn; Turn Smart live-sorts by active player comfort."
            className="inline-flex items-center gap-0.5 rounded-lg bg-[#EEF0F4] p-0.5 border border-[#E2E5EC]"
          >
            {(
              [
                ["patch", "Patch"],
                ["alpha", "A–Z"],
                ["smart", "Smart"],
              ] as const
            ).map(([mode, lbl]) => {
              const active = gridSortMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onGridSortModeChange(mode)}
                  className={`tactical-btn rounded-md px-2 py-1 text-[10.5px] font-semibold cursor-pointer ${
                    active
                      ? "bg-[#0E1014] text-white shadow-xs"
                      : "text-[#475569] hover:text-[#0F172A]"
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>
        )}

        <div
          className="flex items-center gap-1.5 text-[11px] text-[#475569]"
          title={`0 = Pure Patch Meta, 50 = Balanced (${top5Pct}% verified Top-5), 100 = Proven Player Comfort. Tunes AI recommendations (and grid order in Smart mode).`}
        >
          <button
            type="button"
            onClick={() => onComfortSliderChange(10)}
            className={`cursor-pointer transition-colors ${
              comfortSlider < 35 ? "text-[#1D4ED8] font-bold" : "hover:text-[#0F172A]"
            }`}
          >
            Meta
          </button>
          <input
            id="meta-comfort-slider"
            name="meta-comfort-slider"
            type="range"
            min={0}
            max={100}
            value={comfortSlider}
            onChange={(e) => onComfortSliderChange(Number(e.target.value))}
            aria-label={t(locale, "meta_comfort_slider")}
            className="w-16 sm:w-20 accent-[#1D4ED8]"
          />
          <button
            type="button"
            onClick={() => onComfortSliderChange(90)}
            className={`cursor-pointer transition-colors ${
              comfortSlider > 65 ? "text-[#059669] font-bold" : "hover:text-[#0F172A]"
            }`}
          >
            Comfort
          </button>
          <button
            type="button"
            onClick={() => onComfortSliderChange(50)}
            className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums cursor-pointer ${
              comfortSlider === 50
                ? "bg-[#EEF0F4] text-[#0F172A]"
                : comfortSlider < 50
                  ? "bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]"
                  : "bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]"
            }`}
          >
            {comfortSlider === 50
              ? "50%"
              : comfortSlider < 50
                ? `M ${100 - comfortSlider}%`
                : `C ${comfortSlider}%`}
          </button>
        </div>
      </div>

      {/* Smart Pro-Coach Filter Strip */}
      {onCoachFilterChange && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", t(locale, "grid_filter_all"), null],
              ["our_comfort", t(locale, "grid_filter_our_comfort"), Sparkles],
              ["opp_threats", t(locale, "grid_filter_opp_threats"), Swords],
              ["flex", t(locale, "grid_filter_flex"), null],
              ["blind_safe", t(locale, "grid_filter_blind"), Shield],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = coachFilter === id;
            const count = coachFilterCounts?.[id];
            const activeCls =
              id === "opp_threats"
                ? "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] font-bold"
                : id === "our_comfort"
                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] font-bold"
                  : id === "flex"
                    ? "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9] font-bold"
                    : id === "blind_safe"
                      ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] font-bold"
                      : "border-[#0E1014] bg-[#0E1014] text-white font-bold";
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onCoachFilterChange(id)}
                className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                  active
                    ? activeCls
                    : "border-[#E2E5EC] bg-[#F8F9FB] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
                }`}
              >
                {Icon && <Icon className="h-3 w-3 shrink-0" />}
                <span>{label}</span>
                {count !== undefined && (
                  <span className="font-mono text-[9.5px] opacity-80 tabular-nums">
                    ({count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Compact Single-Line Status Dot Legend (explains every card corner indicator in both Light & Dark themes) */}
      <div
        data-testid="champion-grid-dot-legend"
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-0.5 text-[10.5px] font-medium text-[#334155]"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/15 ${
                isBanTurn ? "bg-[#E11D48]" : "bg-[#059669]"
              }`}
            />
            <span>
              {isBanTurn
                ? "Opp Threat (≥3 games · ≥50% WR)"
                : "Our Comfort (≥3 games · ≥50% WR)"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400 ring-1 ring-amber-600/40"
            />
            <span>
              {isBanTurn ? "Opp Low-WR (≥3 games · <45%)" : "Low-WR Trap (≥3 games · <45%)"}
            </span>
          </span>
          {burnedFearless.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="rounded bg-[#F59E0B] px-1 py-px font-mono text-[8.5px] font-bold leading-none text-[#0E1014]"
              >
                G#
              </span>
              <span>Fearless Burned</span>
            </span>
          )}
        </div>
        <span className="hidden sm:inline font-mono text-[10px] text-[#64748B] tabular-nums">
          {filteredChampions.length} shown
        </span>
      </div>

      {filteredChampions.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] py-8 px-4 text-center">
          <span className="text-[12.5px] text-[#475569]">
            No champions match this filter & search combination.
          </span>
          <button
            type="button"
            onClick={() => {
              onRoleFilterChange("all");
              onCoachFilterChange?.("all");
              onSearchTextChange("");
            }}
            className="tactical-btn rounded-lg bg-[#0E1014] px-3 py-1 text-[11.5px] font-bold text-white hover:opacity-90 cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
      <div className="drawer-scroll grid grid-cols-4 sm:grid-cols-7 md:grid-cols-8 gap-1.5 max-h-[282px] overflow-y-auto pr-1">
        {filteredChampions.map((cm) => {
          const isUnavail = unavailable.has(cm.name);
          const burnedG = burnedGameByChamp.get(cm.name);
          const candidateRoles: readonly Role[] =
            roleFilter !== "all"
              ? [roleFilter]
              : openRoleProbs
                ? ROLES.filter((r) => (openRoleProbs[r] ?? 0) >= 0.35)
                : ROLES;
          const comfortMatch = candidateRoles
            .map((r) => {
              const pl = activeRoster[r];
              const hit = pl?.pool?.find((p) => p.champion === cm.name && p.games >= 3);
              return hit ? { player: pl.player_name, role: r, games: hit.games, wr: hit.raw_wr } : null;
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .sort((a, b) => b.games - a.games)[0];
          const isProvenComfort = !isUnavail && Boolean(comfortMatch && comfortMatch.wr >= 0.5);
          const isLowWrTrap = !isUnavail && Boolean(comfortMatch && comfortMatch.wr < 0.45);
          const presencePct = Math.round((cm.patch_presence ?? 0) * 100);
          const tipText = [
            `${cm.name} (${presencePct}% presence)`,
            comfortMatch
              ? `${comfortMatch.player} (${roleLabel(comfortMatch.role, locale)}${isBanTurn ? " · Opp" : ""}): ${comfortMatch.games} ${comfortMatch.games === 1 ? "game" : "games"} · ${Math.round(comfortMatch.wr * 100)}% WR${isLowWrTrap ? " (Low WR)" : ""}`
              : null,
            burnedG ? `Hard Fearless Burned (Game ${burnedG})` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={cm.name}
              type="button"
              disabled={isUnavail || isDraftComplete}
              onClick={() => onLockChampion(cm.name)}
              onMouseEnter={() => setHoveredChamp(cm.name)}
              onMouseLeave={() => setHoveredChamp((cur) => (cur === cm.name ? null : cur))}
              onFocus={() => setHoveredChamp(cm.name)}
              onBlur={() => setHoveredChamp((cur) => (cur === cm.name ? null : cur))}
              title={tipText}
              className={`tactical-btn group relative flex flex-col items-center gap-1 rounded-xl border px-0.5 py-1.5 cursor-pointer disabled:cursor-not-allowed ${
                isUnavail
                  ? "border-transparent opacity-45 grayscale-[55%]"
                  : "border-transparent hover:border-[#1D4ED8]/40 hover:bg-[#EFF6FF] hover:-translate-y-0.5"
              }`}
            >
              <div className="relative">
                <ChampAvatar
                  name={cm.name}
                  ddKey={cm.dd_key}
                  size="md"
                  burnedGame={burnedG}
                  locale={locale}
                />
                {isProvenComfort && (
                  <span
                    aria-hidden="true"
                    className={`avatar-status-dot absolute -top-0.5 -right-0.5 z-10 h-2.5 w-2.5 rounded-full ${
                      isBanTurn ? "bg-[#E11D48]" : "bg-[#059669]"
                    }`}
                  />
                )}
                {isLowWrTrap && (
                  <span
                    aria-hidden="true"
                    className="avatar-status-dot absolute -top-0.5 -right-0.5 z-10 h-2.5 w-2.5 rounded-full bg-amber-400"
                  />
                )}
              </div>
              <span className="w-full line-clamp-2 break-words text-center leading-tight text-[9.5px] tracking-[-0.015em] font-semibold text-[#334155] group-hover:text-[#0F172A]">
                {cm.name}
              </span>
            </button>
          );
        })}
      </div>
      )}

      {/* Fixed-Height 1-Line Live Hover Intel Bar */}
      <div className="min-h-[30px] flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] px-3 py-1.5 text-[11.5px] tabular-nums">
        {hoveredIntel ? (
          <>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <strong className="text-[#0F172A]">{hoveredIntel.cm.name}</strong>
              <span className="rounded bg-[#EFF6FF] border border-[#BFDBFE] px-1.5 py-px font-mono text-[10px] font-semibold text-[#1D4ED8]">
                {Math.round((hoveredIntel.cm.patch_presence ?? 0) * 100)}% patch presence
              </span>
              {hoveredIntel.bestStarter ? (
                <span className="text-[#334155] truncate">
                  <strong className="text-[#0F172A]">{hoveredIntel.bestStarter.player}</strong> (
                  {roleLabel(hoveredIntel.bestStarter.role, locale)}
                  {!hoveredIntel.bestStarter.isOpen ? " · Locked" : ""}):{" "}
                  <span
                    className={`font-mono font-bold ${
                      hoveredIntel.bestStarter.wr >= 0.52
                        ? "text-[#047857]"
                        : hoveredIntel.bestStarter.wr < 0.45
                          ? "text-[#B45309]"
                          : "text-[#334155]"
                    }`}
                  >
                    {fmtWL(
                      hoveredIntel.bestStarter.wins,
                      hoveredIntel.bestStarter.games - hoveredIntel.bestStarter.wins,
                      locale
                    )}{" "}
                    ({Math.round(hoveredIntel.bestStarter.wr * 100)}%)
                  </span>
                  {hoveredIntel.bestStarter.gd14 !== null && (
                    <span className="ml-1.5 font-mono text-[#64748B]">
                      · GD@14m {hoveredIntel.bestStarter.gd14 >= 0 ? "+" : ""}
                      {Math.round(hoveredIntel.bestStarter.gd14)}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-[#64748B]">0 logged games on active starters</span>
              )}
            </div>
              {hoveredIntel.winPreview && (
                <span
                  data-testid="hover-win-delta"
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-px font-mono text-[10px] font-bold border ${
                    hoveredIntel.winPreview.tone === "pos"
                      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                      : hoveredIntel.winPreview.tone === "neg"
                        ? "bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]"
                        : "bg-[#F1F5F9] border-[#CBD5E1] text-[#334155]"
                  }`}
                >
                  <span>{hoveredIntel.winPreview.label}</span>
                  {hoveredIntel.winPreview.tag && (
                    <span className="opacity-85">· {hoveredIntel.winPreview.tag}</span>
                  )}
                </span>
              )}
              {hoveredIntel.burnedG && (
                <span className="rounded bg-[#FEF3C7] border border-[#FCD34D] px-1.5 py-px font-mono text-[10px] font-bold text-[#B45309]">
                  Burned Game {hoveredIntel.burnedG}
                </span>
              )}
          </>
        ) : (
          <div className="flex w-full items-center justify-between gap-2 text-[#64748B]">
            <span className="truncate">{t(locale, "hover_intel_hint")}</span>
            <span className="hidden sm:inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-[#64748B]">
              <kbd className="rounded bg-white border border-[#D8DCE6] px-1 py-px">/</kbd>
              <span>Search</span>
            </span>
          </div>
        )}
      </div>

      {/* Hard Fearless Vault + Live Comfort Legend */}
      <div className="border-t border-[#EEF0F4] pt-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div
              title="Champions already played in prior games of this Hard Fearless series — locked out for both teams"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-0.5 text-[11px] font-bold text-[#B45309]"
            >
              <Lock className="h-3 w-3" />
              <span>
                {t(locale, "fearless_vault")} ({vaultEconomy.uniqueBurned.length})
              </span>
            </div>

            {vaultEconomy.uniqueBurned.length === 0 ? (
              <span className="text-[11.5px] text-[#64748B] leading-snug">
                {t(locale, "no_burned_yet")}
              </span>
            ) : (
              <div
                role="group"
                aria-label="Fearless vault role filter"
                className="flex flex-wrap items-center gap-1"
              >
                {(["all", ...ROLES] as const).map((rf) => {
                  const active = vaultRoleFilter === rf;
                  const cnt =
                    rf === "all" ? vaultEconomy.uniqueBurned.length : vaultEconomy.burnedCounts[rf];
                  return (
                    <button
                      key={`vault-${rf}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setVaultRoleFilter(rf)}
                      className={`tactical-btn rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold cursor-pointer tabular-nums ${
                        active
                          ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309]"
                          : cnt > 0
                            ? "border-[#E2E5EC] bg-white text-[#334155] hover:border-[#CBD5E1]"
                            : "border-transparent bg-transparent text-[#94A3B8]"
                      }`}
                    >
                      {rf === "all" ? "All" : roleLabel(rf, locale)} {cnt}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {(vaultEconomy.uniqueBurned.length > 0 || unavailable.size >= 4) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] tabular-nums">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#64748B]">
              {t(locale, "vault_class_open_label")}:
            </span>
            {vaultEconomy.classes.map((cls) => (
              <span
                key={cls.key}
                title={`${cls.label}: ${cls.remaining}/${cls.total} open (${cls.unavailableCount} burned/used)`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono font-semibold ${
                  cls.isLow
                    ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]"
                    : "border-[#E2E5EC] bg-[#F8F9FB] text-[#334155]"
                }`}
              >
                {cls.isLow && (
                  <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-[#D97706]" aria-hidden="true" />
                )}
                <span>{cls.label}</span>
                <strong className={cls.isLow ? "text-[#92400E]" : "text-[#0F172A]"}>
                  {cls.remaining}/{cls.total}
                </strong>
                {cls.isLow && <span className="sr-only">(low pool)</span>}
              </span>
            ))}
          </div>
        )}

        {/* Filtered Burned Avatars Row */}
        {vaultEconomy.uniqueBurned.length > 0 && (
          visibleBurned.length > 0 ? (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {visibleBurned.map((b) => (
                <ChampAvatar
                  key={b.champion}
                  name={b.champion}
                  ddKey={model.champions[b.champion]?.dd_key}
                  size="sm"
                  burnedGame={b.gameNumber}
                  locale={locale}
                />
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-[#64748B]">
              No burned champions in this role yet.
            </div>
          )
        )}
      </div>
    </div>
  );
});
