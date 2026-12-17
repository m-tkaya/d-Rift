"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Locale, TeamIndexCard } from "@/lib/types";

const REGIONS = ["ALL", "LCS / Americas", "LEC / EMEA", "LCK"] as const;

interface TeamSwitcherModalProps {
  open: boolean;
  title: string;
  teams: TeamIndexCard[];
  selectedTeamId: string;
  onSelect: (teamId: string) => void;
  onClose: () => void;
  locale: Locale;
}

/**
 * Clean, calm searchable modal for picking any of the 44 pro teams without
 * cluttering the top of the workspace with a permanent 3-row pill wall.
 */
export function TeamSwitcherModal({
  open,
  title,
  teams,
  selectedTeamId,
  onSelect,
  onClose,
  locale,
}: TeamSwitcherModalProps) {
  const [region, setRegion] = useState<string>("ALL");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return teams.filter((tm) => {
      if (region !== "ALL" && tm.region !== region) return false;
      if (!q) return true;
      return (
        tm.team_name.toLowerCase().includes(q) ||
        tm.head_coach.toLowerCase().includes(q) ||
        tm.region.toLowerCase().includes(q) ||
        Object.values(tm.starters).some((s) => s?.toLowerCase().includes(q))
      );
    });
  }, [teams, region, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/72 px-4 pt-16 pb-8 backdrop-blur-[4px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="flex max-h-[78vh] w-full max-w-[720px] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0B0B10] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <h3 className="font-display text-[20px] font-semibold uppercase tracking-wide text-[#F6F5F1]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 border-b border-white/[0.06] px-5 py-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(locale, "search_teams")}
              autoFocus
              className="w-full rounded-xl border border-white/12 bg-[#07070A] pl-9 pr-3 py-2 text-[13px] text-[#F6F5F1] placeholder:text-[#71717A] focus:border-[#D9B36C] focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REGIONS.map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setRegion(reg)}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] cursor-pointer ${
                  region === reg
                    ? "border-[#D9B36C]/50 bg-[#D9B36C]/15 text-[#F0D59B]"
                    : "border-white/[0.07] bg-white/[0.02] text-[#8E8E99] hover:text-white"
                }`}
              >
                {reg === "ALL"
                  ? locale === "tr"
                    ? `Tümü (${teams.length})`
                    : `All (${teams.length})`
                  : reg}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-y-auto p-5">
          {filtered.map((tm) => {
            const isSel = tm.team_id === selectedTeamId;
            return (
              <button
                key={tm.team_id}
                type="button"
                onClick={() => {
                  onSelect(tm.team_id);
                  onClose();
                }}
                className={`tactical-btn flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left cursor-pointer ${
                  isSel
                    ? "border-[#D9B36C]/65 bg-[#D9B36C]/14"
                    : "border-white/[0.07] bg-[#121218] hover:border-white/20"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold text-[#F6F5F1]">
                      {tm.team_name}
                    </span>
                    {tm.tier === "tier2" && (
                      <span className="rounded bg-white/10 px-1 py-[1px] font-mono text-[8.5px] font-semibold text-[#A1A1AA]">
                        T2
                      </span>
                    )}
                    {tm.has_2026 && (
                      <span className="rounded bg-[#10B981]/15 px-1 py-[1px] font-mono text-[8.5px] font-semibold text-[#6EE7B7]">
                        2026
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[#8E8E99]">
                    {tm.region} · {tm.head_coach}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-[12.5px] font-semibold text-[#F0D59B]">
                    {Math.round(tm.active_wr * 100)}%
                  </div>
                  <div className="text-[9.5px] text-[#71717A]">Elo {Math.round(tm.elo)}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
