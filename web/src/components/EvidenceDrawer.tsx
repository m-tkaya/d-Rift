"use client";

import React, { useEffect, useRef } from "react";
import { X, Calendar, ExternalLink, Film, ShieldCheck } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { OrderBadge, SideBadge } from "./TacticalPrimitives";
import { t } from "@/lib/i18n";
import { buildOfficialVodUrl } from "@/lib/pro-coach";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type {
  DraftModelBundle,
  EvidenceSelection,
  FilmRoomQuery,
  HydratedFilmMatch,
  Locale,
} from "@/lib/types";

interface EvidenceDrawerProps {
  selection: EvidenceSelection | null;
  model: DraftModelBundle;
  locale: Locale;
  onClose: () => void;
  onOpenFilmRoom?: (q: FilmRoomQuery) => void;
  availableMatchKeys?: Set<string>;
  filmMode?: "full_corpus" | "showcase_only" | "loading";
  filmMatches?: HydratedFilmMatch[];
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
  availableMatchKeys,
  filmMode,
  filmMatches,
}: EvidenceDrawerProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(selection), dialogRef);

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

  const secondaryGroup = selection.secondaryGroup;
  const secondaryEntries = secondaryGroup
    ? secondaryGroup.receiptIds
        .map((idx) => selection.gameLog[idx])
        .filter((row): row is NonNullable<typeof row> => Array.isArray(row))
    : [];
  const secondaryWins = secondaryEntries.filter((e) => e[5] === 1).length;

  const hasLiveReplayForRow = (date: string, opp: string, gnum: number): boolean => {
    if (filmMode === "full_corpus") return true;
    const oppLow = opp.toLowerCase();
    if (availableMatchKeys) {
      const k1 = `${date}|${oppLow}|${gnum}`;
      const k2 = `${selection.teamId ?? ""}|${date}|${oppLow}|${gnum}`;
      if (availableMatchKeys.has(k1) || availableMatchKeys.has(k2)) return true;
    }
    if (filmMatches && filmMatches.length > 0) {
      const selTid = selection.teamId;
      const selNameLow = selection.teamName.toLowerCase();
      return filmMatches.some((m) => {
        if (m.date !== date || m.gameNumber !== gnum) return false;
        const oppMatch =
          m.team1Name.toLowerCase() === oppLow || m.team2Name.toLowerCase() === oppLow;
        if (!oppMatch) return false;
        if (selTid) return m.team1Id === selTid || m.team2Id === selTid;
        return (
          m.team1Name.toLowerCase() === selNameLow || m.team2Name.toLowerCase() === selNameLow
        );
      });
    }
    return filmMode !== "showcase_only";
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex justify-end bg-black/65 backdrop-blur-[3px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "evidence_drawer_title")}
    >
      <div
        ref={dialogRef}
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
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#38BDF8]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {t(locale, "evidence_drawer_title")}
              </div>
              <h3 className="font-display text-[19px] font-semibold uppercase tracking-wide text-[#F6F5F1] leading-snug break-words">
                {selection.title}
              </h3>
              <p className="text-[12px] text-[#8E8E99]">{selection.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="tactical-btn shrink-0 rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:border-white/25 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Ribbon (Explicitly reconciles latest receipts subset vs full aggregate sample!) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.02] px-5 py-2.5 font-mono text-[11px] text-[#A1A1AA]">
          <span>
            {selection.totalN && selection.totalN > entries.length
              ? `Latest ${entries.length} receipts (${wins}W–${entries.length - wins}L) · Full sample: ${selection.totalLabel ?? `${selection.totalK}/${selection.totalN}`}`
              : `${selection.teamName} · ${entries.length} verified matches`}
          </span>
          {entries.length > 0 && !(selection.totalN && selection.totalN > entries.length) && (
            <span className="text-[#7DD3FC]">
              {wins}W–{entries.length - wins}L ({Math.round((wins / entries.length) * 100)}%)
            </span>
          )}
        </div>

        {/* Receipt List */}
        <div className="drawer-scroll flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {secondaryGroup && selection.champion && (
            <div className="flex items-center justify-between gap-2 pb-1 text-[11px] font-mono uppercase tracking-wider text-[#7DD3FC]">
              <span>
                Primary Target · {selection.champion}
              </span>
              <span className="text-[#94A3B8]">
                {selection.totalLabel ?? `${wins}W–${entries.length - wins}L`}
              </span>
            </div>
          )}
          {entries.length === 0 ? (
            <div className="rounded-lg border border-white/10 bg-white/[0.02] p-4 text-center text-[12.5px] text-[#8E8E99]">
              {t(locale, "evidence_empty")}
            </div>
          ) : (
            entries.map((row, idx) => {
              const [date, patch, opp, sideChar, fpBit, wonBit, gnum, gd14] = row;
              const won = wonBit === 1;
              const liveReplayAvailable = hasLiveReplayForRow(date, opp, gnum);
              const vodUrl = buildOfficialVodUrl({
                team1: selection.teamName,
                team2: opp,
                gameNumber: gnum,
                date,
              });
              return (
                <div
                  key={`${date}-${opp}-${gnum}-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    onOpenFilmRoom?.({
                      champion: selection.champion,
                      teamId: selection.teamId,
                      teamName: selection.teamName,
                      initialMatchHint: { date, oppName: opp, gameNumber: gnum },
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenFilmRoom?.({
                        champion: selection.champion,
                        teamId: selection.teamId,
                        teamName: selection.teamName,
                        initialMatchHint: { date, oppName: opp, gameNumber: gnum },
                      });
                    }
                  }}
                  className="tactical-btn luxury-card flex w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left hover:border-[#38BDF8]/50 cursor-pointer"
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
                        Game {gnum}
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
                          GD@14m {gd14 >= 0 ? "+" : ""}
                          {gd14}g
                        </span>
                      )}
                      {onOpenFilmRoom && (
                        <span className="inline-flex items-center gap-0.5 text-[#38BDF8]">
                          <Film className="h-3 w-3" />
                          {liveReplayAvailable
                            ? t(locale, "film_open_match_screen")
                            : "View Aggregate Stats"}{" "}
                          →
                        </span>
                      )}
                      <a
                        href={vodUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title="Search official YouTube match VOD"
                        className="inline-flex items-center gap-0.5 rounded bg-[#F43F5E]/14 px-1.5 py-px text-[#FDA4AF] hover:bg-[#F43F5E]/28 hover:text-white transition-colors"
                      >
                        <span>{t(locale, "watch_official_vod")}</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <SideBadge side={sideChar === "B" ? "blue" : "red"} locale={locale} />
                    <OrderBadge isFp={fpBit === 1} />
                  </div>
                </div>
              );
            })
          )}

          {secondaryGroup && secondaryEntries.length > 0 && (
            <div className="pt-3 mt-2 border-t border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <div className="flex items-center gap-2 min-w-0">
                  {secondaryGroup.champion && (
                    <ChampAvatar
                      name={secondaryGroup.champion}
                      ddKey={model.champions[secondaryGroup.champion]?.dd_key}
                      size="xs"
                    />
                  )}
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#C4B5FD] break-words">
                    Secondary Target · {secondaryGroup.title}
                  </span>
                </div>
                <span className="font-mono text-[10.5px] text-[#94A3B8] shrink-0">
                  {secondaryGroup.totalN && secondaryGroup.totalN > secondaryEntries.length
                    ? `Latest ${secondaryEntries.length} (${secondaryWins}W–${secondaryEntries.length - secondaryWins}L) · Full ${secondaryGroup.totalLabel ?? `${secondaryGroup.totalK}/${secondaryGroup.totalN}`}`
                    : secondaryGroup.totalLabel ?? `${secondaryWins}W–${secondaryEntries.length - secondaryWins}L`}
                </span>
              </div>

              {secondaryEntries.map((row, idx) => {
                const [date, patch, opp, sideChar, fpBit, wonBit, gnum, gd14] = row;
                const won = wonBit === 1;
                const liveReplayAvailable = hasLiveReplayForRow(date, opp, gnum);
                const vodUrl = buildOfficialVodUrl({
                  team1: selection.teamName,
                  team2: opp,
                  gameNumber: gnum,
                  date,
                });
                return (
                  <div
                    key={`sec-${date}-${opp}-${gnum}-${idx}`}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      onOpenFilmRoom?.({
                        champion: secondaryGroup.champion,
                        teamId: selection.teamId,
                        teamName: selection.teamName,
                        initialMatchHint: { date, oppName: opp, gameNumber: gnum },
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenFilmRoom?.({
                          champion: secondaryGroup.champion,
                          teamId: selection.teamId,
                          teamName: selection.teamName,
                          initialMatchHint: { date, oppName: opp, gameNumber: gnum },
                        });
                      }
                    }}
                    className="tactical-btn luxury-card flex w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left hover:border-[#A78BFA]/50 cursor-pointer"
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
                          Game {gnum}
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
                            GD@14m {gd14 >= 0 ? "+" : ""}
                            {gd14}g
                          </span>
                        )}
                        {onOpenFilmRoom && (
                          <span className="inline-flex items-center gap-0.5 text-[#38BDF8]">
                            <Film className="h-3 w-3" />
                            {liveReplayAvailable
                              ? t(locale, "film_open_match_screen")
                              : "View Aggregate Stats"}{" "}
                            →
                          </span>
                        )}
                        <a
                          href={vodUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-0.5 rounded bg-[#F43F5E]/14 px-1.5 py-px text-[#FDA4AF] hover:bg-[#F43F5E]/28 hover:text-white transition-colors"
                        >
                          <span>{t(locale, "watch_official_vod")}</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <SideBadge side={sideChar === "B" ? "blue" : "red"} locale={locale} />
                      <OrderBadge isFp={fpBit === 1} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.06] px-5 py-3 font-mono text-[10px] text-[#71717A]">
          Official GRID aggregate match headers · zero raw telemetry feeds embedded.
        </div>
      </div>
    </div>
  );
}
