"use client";

import React, { useEffect } from "react";
import { X, Calendar, Film, ShieldCheck } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { OrderBadge, SideBadge } from "./TacticalPrimitives";
import { t } from "@/lib/i18n";
import type { DraftModelBundle, EvidenceSelection, FilmRoomQuery, Locale } from "@/lib/types";

interface EvidenceDrawerProps {
  selection: EvidenceSelection | null;
  model: DraftModelBundle;
  locale: Locale;
  onClose: () => void;
  onOpenFilmRoom?: (q: FilmRoomQuery) => void;
}

/**
 * Slide-Over Match Evidence Receipts Drawer.
 * Opens whenever a coach clicks any `k/n` evidence pill, and connects straight into the Full Match & Draft Screen.
 */
export function EvidenceDrawer({
  selection,
  model,
  locale,
  onClose,
  onOpenFilmRoom,
}: EvidenceDrawerProps) {
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, onClose]);

  if (!selection) return null;

  const entries = selection.receiptIds
    .map((idx) => selection.gameLog[idx])
    .filter((row): row is NonNullable<typeof row> => Array.isArray(row));

  const wins = entries.filter((e) => e[5] === 1).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[3px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "evidence_drawer_title")}
    >
      <div
        className="flex h-full w-full max-w-[460px] flex-col border-l border-white/10 bg-[#0B0B0F] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            {selection.champion && (
              <ChampAvatar
                name={selection.champion}
                ddKey={model.champions[selection.champion]?.dd_key}
                size="md"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#D9B36C]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {t(locale, "evidence_drawer_title")}
              </div>
              <h3 className="truncate font-display text-[20px] font-semibold uppercase tracking-wide text-[#F6F5F1]">
                {selection.title}
              </h3>
              <p className="text-[12px] text-[#8E8E99]">{selection.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="tactical-btn rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:border-white/25 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Ribbon */}
        <div className="flex items-center justify-between border-b border-white/[0.06] bg-white/[0.02] px-5 py-2.5 font-mono text-[11px] text-[#A1A1AA]">
          <span>
            {selection.teamName} · {entries.length} {locale === "tr" ? "kayıtlı maç" : "verified matches"}
          </span>
          {entries.length > 0 && (
            <span className="text-[#F0D59B]">
              {wins}W–{entries.length - wins}L ({Math.round((wins / entries.length) * 100)}%)
            </span>
          )}
        </div>

        {/* Receipt List */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {entries.length === 0 ? (
            <div className="rounded-lg border border-white/10 bg-white/[0.02] p-4 text-center text-[12.5px] text-[#8E8E99]">
              {t(locale, "evidence_empty")}
            </div>
          ) : (
            entries.map((row, idx) => {
              const [date, patch, opp, sideChar, fpBit, wonBit, gnum, gd14] = row;
              const won = wonBit === 1;
              return (
                <button
                  key={`${date}-${opp}-${gnum}-${idx}`}
                  type="button"
                  onClick={() =>
                    onOpenFilmRoom?.({
                      champion: selection.champion,
                      teamName: selection.teamName,
                      initialMatchHint: { date, oppName: opp, gameNumber: gnum },
                    })
                  }
                  className="tactical-btn luxury-card flex w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left hover:border-[#D9B36C]/50 cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[10.5px] font-bold ${
                          won
                            ? "bg-[#10B981]/18 text-[#34D399] border border-[#10B981]/35"
                            : "bg-[#E5485E]/15 text-[#FB7185] border border-[#E5485E]/30"
                        }`}
                      >
                        {won ? "W" : "L"}
                      </span>
                      <span className="truncate text-[13px] font-medium text-[#F6F5F1]">
                        vs {opp}
                      </span>
                      <span className="font-mono text-[10.5px] text-[#8E8E99]">
                        {locale === "tr" ? `M${gnum}` : `G${gnum}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[#8E8E99]">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3 opacity-65" />
                        {date}
                      </span>
                      <span>v{patch}</span>
                      {gd14 !== null && (
                        <span className={gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                          GD@14 {gd14 >= 0 ? "+" : ""}
                          {gd14}g
                        </span>
                      )}
                      {onOpenFilmRoom && (
                        <span className="inline-flex items-center gap-0.5 text-[#D9B36C]">
                          <Film className="h-3 w-3" />
                          {t(locale, "film_open_match_screen")} →
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <SideBadge side={sideChar === "B" ? "blue" : "red"} locale={locale} />
                    <OrderBadge isFp={fpBit === 1} />
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.06] px-5 py-3 font-mono text-[10px] text-[#71717A]">
          {locale === "tr"
            ? "Resmi GRID turnuva özet kayıtları · ham event feed içermez."
            : "Official GRID aggregate match headers · zero raw telemetry feeds embedded."}
        </div>
      </div>
    </div>
  );
}
