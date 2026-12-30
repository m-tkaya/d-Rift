"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { TeamCrest } from "./TacticalPrimitives";
import { t } from "@/lib/i18n";
import { getTeamAliases, scoreEntityMatch } from "@/lib/search-engine";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type { Locale, TeamIndexCard } from "@/lib/types";

const REGIONS = ["ALL", "LCS / Americas", "LEC / EMEA", "LCK"] as const;

interface TeamSwitcherModalProps {
  open: boolean;
  title: string;
  teams: TeamIndexCard[];
  selectedTeamId: string;
  oppositeTeamId?: string;
  onSelect: (teamId: string) => void;
  onClose: () => void;
  locale: Locale;
}

/**
 * Searchable global team picker for all 44 pro teams — replaces ugly native `<select>` dropdowns everywhere.
 */
export function TeamSwitcherModal({
  open,
  title,
  teams,
  selectedTeamId,
  oppositeTeamId,
  onSelect,
  onClose,
  locale,
}: TeamSwitcherModalProps) {
  const [region, setRegion] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  // Always start with clean search & region filter on fresh modal open
  useEffect(() => {
    if (open) {
      setQuery("");
      setRegion("ALL");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const regionFiltered = teams.filter((tm) => region === "ALL" || tm.region === region);
    if (!q) return regionFiltered;
    return regionFiltered
      .map((tm) => ({
        tm,
        score: scoreEntityMatch(q, tm.team_name, getTeamAliases(tm.team_name), [
          tm.head_coach,
          tm.region,
          ...Object.values(tm.starters).filter((s): s is string => Boolean(s)),
        ]).score,
      }))
      .filter((x) => x.score >= 44)
      .sort((a, b) => b.score - a.score || b.tm.elo - a.tm.elo)
      .map((x) => x.tm);
  }, [teams, region, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-14 pb-8 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[80vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0B101C]/90 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <h3 className="font-display text-[18px] font-semibold tracking-tight text-[#FAFAFA]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 border-b border-white/[0.07] px-5 py-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]" />
            <input
              id="team-switcher-search"
              name="team-switcher-search"
              aria-label={t(locale, "search_teams")}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(locale, "search_teams")}
              autoFocus
              className="w-full rounded-xl border border-white/10 bg-black/45 pl-10 pr-3.5 py-2.5 text-[13.5px] text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REGIONS.map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setRegion(reg)}
                className={`rounded-lg px-3 py-1 text-[12px] font-medium cursor-pointer transition-colors ${
                  region === reg
                    ? "bg-white text-[#09090B] font-semibold"
                    : "bg-white/[0.04] text-[#A1A1AA] hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                {reg === "ALL" ? `All (${teams.length})` : reg}
              </button>
            ))}
          </div>
        </div>

        <div className="drawer-scroll grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-y-auto p-4">
          {filtered.map((tm) => {
            const isSel = tm.team_id === selectedTeamId;
            const isOpposite = Boolean(oppositeTeamId && tm.team_id === oppositeTeamId && !isSel);
            return (
              <button
                key={tm.team_id}
                type="button"
                onClick={() => {
                  onSelect(tm.team_id);
                  onClose();
                }}
                className={`tactical-btn flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-left cursor-pointer ${
                  isSel
                    ? "bg-[#3B82F6]/16 ring-1 ring-inset ring-[#3B82F6]/50"
                    : isOpposite
                      ? "bg-[#F59E0B]/[0.08] ring-1 ring-inset ring-[#F59E0B]/30 hover:bg-[#F59E0B]/[0.14]"
                      : "bg-white/[0.028] hover:bg-white/[0.06]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <TeamCrest name={tm.team_name} region={tm.region} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold text-[#FAFAFA]">
                        {tm.team_name}
                      </span>
                      {tm.has_2026 === false && (
                        <span
                          title="2025 Season roster (0 games in 2026 GRID corpus)"
                          className="shrink-0 rounded bg-amber-500/18 border border-amber-400/35 px-1.5 py-[1px] font-mono text-[9px] font-bold text-amber-200"
                        >
                          2025
                        </span>
                      )}
                      {tm.tier === "tier2" && (
                        <span className="rounded bg-white/10 px-1 py-[1px] text-[9.5px] font-medium text-[#A1A1AA]">
                          T2
                        </span>
                      )}
                      {isOpposite && (
                        <span className="shrink-0 rounded bg-[#F59E0B]/20 px-1.5 py-[1px] text-[9.5px] font-semibold text-[#FDE68A]">
                          Swaps sides
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11.5px] text-[#71717A]">
                      {tm.region} · {tm.head_coach}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <div className="text-[13px] font-semibold text-[#FAFAFA]">
                    {Math.round(tm.active_wr * 100)}%
                  </div>
                  <div className="text-[11px] text-[#71717A]">Elo {Math.round(tm.elo)}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
