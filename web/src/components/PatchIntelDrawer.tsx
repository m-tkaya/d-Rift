"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Clock,
  Film,
  Layers,
  ListOrdered,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { Pp } from "./Term";
import { ROLES } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type {
  DraftModelBundle,
  FilmRoomQuery,
  Locale,
  PatchIntelBundle,
  Role,
} from "@/lib/types";

interface PatchIntelDrawerProps {
  open: boolean;
  initialMode?: "patch" | "tournament" | "draft_order";
  initialPatch?: string;
  initialTournament?: string;
  patchIntel: PatchIntelBundle;
  model: DraftModelBundle;
  locale: Locale;
  onClose: () => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
}

function fmtDur(sec: number): string {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

/**
 * Empirical Patch-to-Patch Meta Shift & Tournament Patch Progression Drawer (V3.2).
 * Built to rescue coaches from spreadsheet overload: pick any Patch or Tournament and see
 * exact patches played, surging (+pp) vs falling (-pp) champions, and Season 16 rule shifts in 5 seconds.
 */
export function PatchIntelDrawer({
  open,
  initialMode = "patch",
  initialPatch,
  initialTournament,
  patchIntel,
  model,
  locale,
  onClose,
  onOpenFilmRoom,
}: PatchIntelDrawerProps) {
  const [mode, setMode] = useState<"patch" | "tournament" | "draft_order">(initialMode);
  const [orderRoleFilter, setOrderRoleFilter] = useState<Role | "all">("all");
  const [selectedPatch, setSelectedPatch] = useState<string>(
    initialPatch || patchIntel.latest_patch || patchIntel.patches[0]?.patch || "16.17"
  );
  const [selectedEvent, setSelectedEvent] = useState<string>(
    initialTournament || patchIntel.tournaments[0]?.event || ""
  );
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    if (initialPatch && patchIntel.patches.some((p) => p.patch === initialPatch)) {
      setSelectedPatch(initialPatch);
    }
    if (initialTournament && patchIntel.tournaments.some((ev) => ev.event === initialTournament)) {
      setSelectedEvent(initialTournament);
    }
  }, [open, initialMode, initialPatch, initialTournament, patchIntel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const activePatchRec = useMemo(
    () => patchIntel.patches.find((p) => p.patch === selectedPatch) ?? patchIntel.patches[0],
    [patchIntel.patches, selectedPatch]
  );

  const activeTournamentRec = useMemo(
    () => patchIntel.tournaments.find((ev) => ev.event === selectedEvent) ?? patchIntel.tournaments[0],
    [patchIntel.tournaments, selectedEvent]
  );

  // Drafter.lol (Priority vs Saved-for-Last 1..10) + Prolytics (True Blind Picks % & WR)
  const draftOrderStats = useMemo(() => {
    const eligible = Object.values(model.champions).filter((c) => {
      if (c.avg_pick_slot == null || c.pro_picks < 12) return false;
      if (orderRoleFilter !== "all" && (c.active_role_probs[orderRoleFilter] ?? 0) < 0.28) return false;
      return true;
    });
    const priorityPicks = [...eligible]
      .sort((a, b) => (a.avg_pick_slot ?? 10) - (b.avg_pick_slot ?? 10))
      .slice(0, 10);
    const savedForLast = [...eligible]
      .sort((a, b) => (b.avg_pick_slot ?? 0) - (a.avg_pick_slot ?? 0))
      .slice(0, 10);
    const blindMasters = [...eligible]
      .filter((c) => (c.blind_games ?? 0) >= 8 && c.blind_rate != null && c.blind_wr != null)
      .sort((a, b) => (b.blind_rate ?? 0) * (b.blind_wr ?? 0) - (a.blind_rate ?? 0) * (a.blind_wr ?? 0))
      .slice(0, 12);
    return { priorityPicks, savedForLast, blindMasters };
  }, [model.champions, orderRoleFilter]);

  if (!open) return null;

  return (
    <div
      data-testid="patch-intel-drawer"
      className="fixed inset-0 z-[70] flex justify-end bg-black/72 backdrop-blur-[3px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "patch_intel_title")}
    >
      <div
        ref={dialogRef}
        className="flex h-full w-full max-w-[820px] flex-col border-l border-white/[0.08] bg-[#0D0D10] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.07] px-6 py-4">
          <div>
            <h2 className="font-display text-[21px] font-bold tracking-[-0.025em] text-white leading-tight">
              {t(locale, "patch_intel_title")}
            </h2>
            <p className="mt-1 text-[12.5px] text-[#8E8E99]">
              {patchIntel.patches.length} patches · {patchIntel.tournaments.length} official tournaments ·{" "}
              {t(locale, "patch_intel_subtitle")} (Read-only explorer — Live Draft uses active 80-game Tier-1 window v16.10–v16.17; portraits from DataDragon 16.24.1.)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="tactical-btn rounded-lg bg-white/[0.05] p-2 text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0B101C]/90 px-6 py-3">
          <div className="inline-flex rounded-lg bg-black/45 p-0.5">
            <button
              type="button"
              onClick={() => setMode("patch")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                mode === "patch"
                  ? "bg-white text-[#09090B] font-semibold"
                  : "text-[#A1A1AA] hover:text-white"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              {t(locale, "patch_mode_by_patch")} ({patchIntel.patches.length})
            </button>
            <button
              type="button"
              onClick={() => setMode("tournament")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                mode === "tournament"
                  ? "bg-white text-[#09090B] font-semibold"
                  : "text-[#A1A1AA] hover:text-white"
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              {t(locale, "patch_mode_by_tournament")} ({patchIntel.tournaments.length})
            </button>
            <button
              type="button"
              onClick={() => setMode("draft_order")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                mode === "draft_order"
                  ? "bg-white text-[#09090B] font-semibold"
                  : "text-[#A1A1AA] hover:text-white"
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              {t(locale, "patch_mode_draft_order")}
            </button>
          </div>

          {mode === "patch" && activePatchRec && (
            <select
              id="patch-intel-select-patch"
              name="patch-intel-select-patch"
              aria-label="Select Patch"
              value={activePatchRec.patch}
              onChange={(e) => setSelectedPatch(e.target.value)}
              className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono text-[12px] font-semibold text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            >
              {patchIntel.patches.map((p) => (
                <option key={p.patch} value={p.patch}>
                  v{p.patch} (S{p.season} · {p.games} {p.games === 1 ? "game" : "games"} · {p.date_min})
                </option>
              ))}
            </select>
          )}

          {mode === "tournament" && activeTournamentRec && (
            <select
              id="patch-intel-select-tournament"
              name="patch-intel-select-tournament"
              aria-label="Select Tournament"
              value={activeTournamentRec.event}
              onChange={(e) => setSelectedEvent(e.target.value)}
              className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono text-[12px] font-semibold text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            >
              {patchIntel.tournaments.map((ev) => (
                <option key={ev.event} value={ev.event}>
                  {ev.event} ({ev.games} {ev.games === 1 ? "game" : "games"} · {ev.patches.length}p)
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="drawer-scroll flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* ================= MODE 1: BY PATCH ================= */}
          {mode === "patch" && activePatchRec && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono text-[#8E8E99]">
                <span>
                  {activePatchRec.season >= 16
                    ? `Season 16 Tier-1 Meta · Patch ${activePatchRec.patch} (${activePatchRec.games} ${activePatchRec.games === 1 ? "game" : "games"})`
                    : `Season 15 Tier-1 Meta · Patch ${activePatchRec.patch} (${activePatchRec.games} ${activePatchRec.games === 1 ? "game" : "games"})`}
                </span>
                {activePatchRec.games < 8 && (
                  <span
                    title="Fewer than 8 pro games on this patch — win rates and presence figures have wide confidence intervals."
                    className="inline-flex items-center rounded-full border border-amber-400/45 bg-amber-500/18 px-2 py-0.5 font-mono text-[12px] font-semibold text-amber-200"
                  >
                    Low sample ({activePatchRec.games} {activePatchRec.games === 1 ? "game" : "games"})
                  </span>
                )}
              </div>

              {/* Quick Recent Patch Pills */}
              <div className="flex flex-wrap gap-1.5">
                {patchIntel.patches.slice(0, 12).map((p) => (
                  <button
                    key={p.patch}
                    type="button"
                    onClick={() => setSelectedPatch(p.patch)}
                    title={p.games < 8 ? `Patch ${p.patch} — Low sample (${p.games} ${p.games === 1 ? "game" : "games"})` : `Patch ${p.patch} (${p.games} ${p.games === 1 ? "game" : "games"})`}
                    className={`rounded-md border px-2 py-1 font-mono text-[12px] cursor-pointer ${
                      activePatchRec.patch === p.patch
                        ? "border-[#38BDF8]/60 bg-[#38BDF8]/15 font-semibold text-[#7DD3FC]"
                        : "border-white/[0.07] bg-white/[0.02] text-[#A1A1AA] hover:text-white"
                    }`}
                  >
                    Patch {p.patch} <span>({p.games})</span>
                    {p.games < 8 && (
                      <span className="ml-1 text-[12px] font-semibold text-amber-300">Low</span>
                    )}
                  </button>
                ))}
              </div>

              {/* Season Rules Strip (Verified GRID Season 16 vs Season 15 Rule Context!) */}
              <div className="rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/[0.06] px-4 py-3 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#7DD3FC]">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      v{activePatchRec.patch} ·{" "}
                      {activePatchRec.season >= 16
                        ? "Season 16 (2026) Ruleset: First Selection Decoupled · 0:55 Camps · 2:55 Scuttle · 8:00 Grubs · Permanent Plates (11–15m Softening) · 15:00 Herald · 20:00 Baron · Faelights · Role Quests"
                        : Number(activePatchRec.patch.split(".")[1] ?? 0) >= 9
                          ? "Season 15 (Patch 15.9+) Ruleset: Classic Blue=FP1 · 1:30 Camps · 3:30 Scuttle · 8:00 Voidgrubs · 20:00 Atakhan · 25:00 Baron · Hard Fearless"
                          : "Season 15 (2025) Ruleset: Classic Blue=FP1 · 1:30 Camps · 3:30 Scuttle · 6:00 Voidgrubs · 20:00 Atakhan · 25:00 Baron · Hard Fearless"}
                    </span>
                  </div>
                  <span className="font-mono text-[12px] text-[#A1A1AA]">
                    {activePatchRec.date_min} → {activePatchRec.date_max}
                  </span>
                </div>
                {activePatchRec.tournaments.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
                    <span className="text-[#8E8E99]">
                      Tournaments on v{activePatchRec.patch}:
                    </span>
                    {activePatchRec.tournaments.map((evName) => (
                      <button
                        key={evName}
                        type="button"
                        onClick={() => {
                          setSelectedEvent(evName);
                          setMode("tournament");
                        }}
                        className="rounded border border-white/12 bg-black/35 px-2 py-0.5 text-[#E4E4E7] hover:border-[#38BDF8]/50 hover:text-[#7DD3FC] cursor-pointer"
                      >
                        {evName}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 4 Patch Tempo KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                <div className="luxury-card rounded-xl p-3">
                  <div className="flex items-center justify-between gap-1 text-[12px] uppercase text-[#8E8E99]">
                    <span>Pro Games</span>
                    {activePatchRec.games < 8 && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-px text-[12px] font-bold text-amber-300">
                        Low sample
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[19px] font-bold text-[#F6F5F1]">{activePatchRec.games}</div>
                  <div className="text-[12px] text-[#71717A]">
                    <Clock className="inline h-3 w-3 mr-0.5" />
                    {fmtDur(activePatchRec.avg_dur_sec)}
                  </div>
                </div>
                <div className="luxury-card rounded-xl p-3">
                  <div className="flex items-center justify-between gap-1 text-[12px] uppercase text-[#8E8E99]">
                    <span>Blue Side WR</span>
                    {activePatchRec.games < 8 && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-px text-[12px] font-bold text-amber-300">
                        Low sample
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[19px] font-bold text-[#7DD3FC]">
                    {Math.round(activePatchRec.blue_wr * 100)}%
                  </div>
                  <div className="text-[12px] text-[#71717A]">
                    Red {Math.round((1 - activePatchRec.blue_wr) * 100)}%
                  </div>
                </div>
                <div className="luxury-card rounded-xl p-3">
                  <div className="text-[12px] uppercase text-[#8E8E99]">
                    1st Pick (FP) WR
                  </div>
                  <div className="mt-0.5 text-[19px] font-bold text-[#7DD3FC]">
                    {Math.round(activePatchRec.fp_wr * 100)}%
                  </div>
                  <div className="text-[12px] text-[#71717A]">
                    SP {Math.round((1 - activePatchRec.fp_wr) * 100)}%
                  </div>
                </div>
                <div className="luxury-card rounded-xl p-3">
                  <div className="text-[12px] uppercase text-[#8E8E99]">Red + FP %</div>
                  <div className="mt-0.5 text-[19px] font-bold text-[#34D399]">
                    {Math.round(activePatchRec.red_fp_share * 100)}%
                  </div>
                  <div className="text-[12px] text-[#71717A]">
                    {activePatchRec.season >= 16 ? "First Selection" : "Pre-2026"}
                  </div>
                </div>
              </div>

              {/* Empirical Meta Risers vs Fallers (vs Prior 3 Patches!) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bento-card rounded-[26px] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-wider text-[#34D399]">
                      <ArrowUpRight className="h-4 w-4" />
                      {t(locale, "patch_risers_heading")}
                    </span>
                  </div>
                  {activePatchRec.prev_baseline_patches.length > 0 && (
                    <div className="font-mono text-[12px] text-[#71717A]">
                      Compared vs: {activePatchRec.prev_baseline_patches.map((p) => `v${p}`).join(", ")}
                    </div>
                  )}
                  {activePatchRec.rising.length === 0 ? (
                    <p className="text-[12px] text-[#71717A]">
                      No ≥+8pp surge or too few games on this patch.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {activePatchRec.rising.map((r) => (
                        <button
                          key={r.champion}
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenFilmRoom({ champion: r.champion, initialPatch: activePatchRec.patch });
                          }}
                          className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#10B981]/50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <ChampAvatar
                              name={r.champion}
                              ddKey={model.champions[r.champion]?.dd_key}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[12.5px] font-semibold text-[#F6F5F1]">
                                {r.champion}
                              </div>
                              <div className="font-mono text-[12px] text-[#8E8E99]">
                                {Math.round(r.prev * 100)}% → {Math.round(r.curr * 100)}%
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded bg-[#10B981]/18 px-2 py-0.5 font-mono text-[12px] font-bold text-[#34D399]">
                            +{Math.round(r.delta * 100)}
                            <Pp insideButton />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bento-card rounded-[26px] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-wider text-[#FB7185]">
                      <ArrowDownRight className="h-4 w-4" />
                      {t(locale, "patch_fallers_heading")}
                    </span>
                  </div>
                  {activePatchRec.prev_baseline_patches.length > 0 && (
                    <div className="font-mono text-[12px] text-[#71717A]">
                      Compared vs: {activePatchRec.prev_baseline_patches.map((p) => `v${p}`).join(", ")}
                    </div>
                  )}
                  {activePatchRec.falling.length === 0 ? (
                    <p className="text-[12px] text-[#71717A]">
                      No ≥-8pp drop or too few games on this patch.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {activePatchRec.falling.map((f) => (
                        <button
                          key={f.champion}
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenFilmRoom({ champion: f.champion, initialPatch: activePatchRec.patch });
                          }}
                          className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#E5485E]/50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <ChampAvatar
                              name={f.champion}
                              ddKey={model.champions[f.champion]?.dd_key}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[12.5px] font-semibold text-[#F6F5F1]">
                                {f.champion}
                              </div>
                              <div className="font-mono text-[12px] text-[#8E8E99]">
                                {Math.round(f.prev * 100)}% → {Math.round(f.curr * 100)}%
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded bg-[#E5485E]/15 px-2 py-0.5 font-mono text-[12px] font-bold text-[#FB7185]">
                            {Math.round(f.delta * 100)}
                            <Pp insideButton />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Top Priority Champions on This Patch */}
              <div className="bento-card rounded-[26px] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] font-semibold uppercase tracking-wider text-[#7DD3FC]">
                    {t(locale, "patch_top_priority_heading")} (v{activePatchRec.patch})
                  </span>
                  <span className="font-mono text-[12px] text-[#8E8E99]">
                    Click champion to inspect patch matches
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {activePatchRec.top_meta.map((cm) => (
                    <button
                      key={cm.champion}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenFilmRoom({ champion: cm.champion, initialPatch: activePatchRec.patch });
                      }}
                      className="tactical-btn luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#38BDF8]/50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar
                          name={cm.champion}
                          ddKey={model.champions[cm.champion]?.dd_key}
                          size="xs"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-semibold text-[#F6F5F1]">
                            {cm.champion}
                          </div>
                          <div className="font-mono text-[12px] text-[#8E8E99]">
                            P {Math.round(cm.pick_rate * 100)}% · B {Math.round(cm.ban_rate * 100)}%
                            {cm.wr !== null && cm.picks_n >= 10 ? ` · WR ${Math.round(cm.wr * 100)}%` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[12px] font-bold text-[#7DD3FC]">
                        {Math.round(cm.presence * 100)}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* ================= MODE 2: BY TOURNAMENT ================= */}
          {mode === "tournament" && activeTournamentRec && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono text-[#8E8E99]">
                <span>
                  {activeTournamentRec.season >= 16
                    ? `Season 16 Corpus · ${activeTournamentRec.games} ${activeTournamentRec.games === 1 ? "game" : "games"} in ${activeTournamentRec.event}`
                    : `Season 15 Corpus · ${activeTournamentRec.games} ${activeTournamentRec.games === 1 ? "game" : "games"} in ${activeTournamentRec.event}`}
                </span>
              </div>
              <div className="bento-card rounded-[26px] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-mono text-[12px] uppercase tracking-wider text-[#38BDF8]">
                      {activeTournamentRec.region} · S{activeTournamentRec.season}
                    </div>
                    <h3 className="mt-0.5 font-display text-[26px] font-semibold uppercase text-[#F6F5F1] leading-none">
                      {activeTournamentRec.event}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[12px] text-[#8E8E99]">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {activeTournamentRec.date_min} → {activeTournamentRec.date_max}
                      </span>
                      <span>· {activeTournamentRec.games} {activeTournamentRec.games === 1 ? "game" : "games"}</span>
                      <span>· {activeTournamentRec.teams_n} teams</span>
                      <span>· {fmtDur(activeTournamentRec.avg_dur_sec)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenFilmRoom({ initialEvent: activeTournamentRec.event });
                    }}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-[#38BDF8] px-3.5 py-2 text-[12px] font-semibold text-[#09090D] hover:bg-[#7DD3FC] cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5" />
                    Open Tournament Film
                  </button>
                </div>

                {/* Exact Patches Played Timeline Inside This Tournament! */}
                <div className="space-y-2 border-t border-white/[0.06] pt-3.5">
                  <div className="font-mono text-[12px] uppercase tracking-wider text-[#7DD3FC]">
                    {t(locale, "patch_tournament_timeline")} ({activeTournamentRec.patches.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {activeTournamentRec.patches.map((ps) => {
                      const hasPatchCard = patchIntel.patches.some((p) => p.patch === ps.patch);
                      return (
                      <button
                        key={ps.patch}
                        type="button"
                        onClick={() => {
                          if (hasPatchCard) {
                            setSelectedPatch(ps.patch);
                            setMode("patch");
                          } else {
                            onClose();
                            onOpenFilmRoom({ initialEvent: activeTournamentRec.event, initialPatch: ps.patch });
                          }
                        }}
                        className="tactical-btn luxury-card rounded-xl p-3 text-left hover:border-[#38BDF8]/55 cursor-pointer"
                      >
                        <div className="flex items-center justify-between font-mono">
                          <span className="text-[15px] font-bold text-[#7DD3FC]">v{ps.patch}</span>
                          <div className="flex items-center gap-1">
                            {ps.games < 8 && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[12px] font-bold text-amber-300">
                                Low sample
                              </span>
                            )}
                            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[12px] text-[#E4E4E7]">
                              {ps.games} {ps.games === 1 ? "game" : "games"}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between font-mono text-[12px] text-[#8E8E99]">
                          <span>Blue {Math.round(ps.blue_wr * 100)}%</span>
                          <span>Red+FP {Math.round(ps.red_fp_share * 100)}%</span>
                        </div>
                        <div className="mt-1 font-mono text-[12px] text-[#38BDF8]">
                          {hasPatchCard ? "Inspect Tier-1 patch shift →" : "Open patch matches →"}
                        </div>
                      </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Tournament Top Picks & Top Bans */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bento-card rounded-[26px] p-4 space-y-2.5">
                  <div className="font-mono text-[12px] font-semibold uppercase tracking-wider text-[#7DD3FC]">
                    Most Picked in Tournament
                  </div>
                  <div className="space-y-1.5">
                    {activeTournamentRec.top_picks.map((tp) => (
                      <button
                        key={tp.champion}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenFilmRoom({
                            champion: tp.champion,
                            initialEvent: activeTournamentRec.event,
                          });
                        }}
                        className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#38BDF8]/45 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <ChampAvatar
                            name={tp.champion}
                            ddKey={model.champions[tp.champion]?.dd_key}
                            size="xs"
                          />
                          <span className="text-[12.5px] font-medium text-[#F6F5F1]">{tp.champion}</span>
                        </div>
                        <span className="font-mono text-[12px] text-[#7DD3FC]">
                          {Math.round(tp.rate * 100)}% ({tp.count} {tp.count === 1 ? "game" : "games"})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bento-card rounded-[26px] p-4 space-y-2.5">
                  <div className="font-mono text-[12px] font-semibold uppercase tracking-wider text-[#FB7185]">
                    Most Banned in Tournament
                  </div>
                  <div className="space-y-1.5">
                    {activeTournamentRec.top_bans.map((tb) => (
                      <button
                        key={tb.champion}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenFilmRoom({
                            champion: tb.champion,
                            initialEvent: activeTournamentRec.event,
                          });
                        }}
                        className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#E5485E]/45 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <ChampAvatar
                            name={tb.champion}
                            ddKey={model.champions[tb.champion]?.dd_key}
                            size="xs"
                            banned
                          />
                          <span className="text-[12.5px] font-medium text-[#F6F5F1]">{tb.champion}</span>
                        </div>
                        <span className="font-mono text-[12px] text-[#FB7185]">
                          {Math.round(tb.rate * 100)}% ({tb.count} {tb.count === 1 ? "game" : "games"})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {/* ================= MODE 3: DRAFT ORDER (1->10) & PROLYTICS BLIND PICKS ================= */}
            </>
          )}

          {mode === "draft_order" && (
            <div className="space-y-5">
              {/* Role Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex flex-wrap gap-1 rounded-lg bg-[#0B101C]/90 p-1">
                  {(["all", ...ROLES] as const).map((rf) => (
                    <button
                      key={rf}
                      type="button"
                      onClick={() => setOrderRoleFilter(rf)}
                      className={`rounded-md px-3 py-1 text-[12px] font-medium cursor-pointer ${
                        orderRoleFilter === rf
                          ? "bg-white text-[#09090B] font-semibold"
                          : "text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {rf === "all" ? "All Roles" : roleLabel(rf, locale)}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[12px] text-[#8E8E99]">
                  2025–2026 All-Corpus (1,684 games) · 20-turn pro drafts · ≥12 picks
                </span>
              </div>

              {/* Drafter.lol Signature Dual-Column Dot-on-1..10-Track: Priority Picks vs Saved for Last */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  {
                    title: "Priority Picks (Picked Earliest)",
                    sub: "Locked earliest in Phase 1 (Avg Slot 1 → 10)",
                    rows: draftOrderStats.priorityPicks,
                    dotColor: "bg-[#3B82F6]",
                    textColor: "text-[#60A5FA]",
                  },
                  {
                    title: "Saved for Last (Counters & Pockets)",
                    sub: "Held back for Phase 2 & P5 last-pick counter slots",
                    rows: draftOrderStats.savedForLast,
                    dotColor: "bg-[#10B981]",
                    textColor: "text-[#34D399]",
                  },
                ].map((col) => (
                  <div key={col.title} className="studio-surface rounded-2xl p-4 space-y-3">
                    <div>
                      <div className="text-[13.5px] font-semibold text-white">{col.title}</div>
                      <div className="text-[12px] text-[#8E8E99]">{col.sub}</div>
                    </div>
                    <div className="space-y-2">
                      {col.rows.map((cm) => {
                        const slot = cm.avg_pick_slot ?? 5.5;
                        const pct = Math.max(0, Math.min(100, ((slot - 1) / 9) * 100));
                        return (
                          <button
                            key={cm.name}
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenFilmRoom({ champion: cm.name });
                            }}
                            className="tactical-btn flex w-full items-center gap-3 rounded-xl bg-white/[0.03] px-3 py-2 text-left hover:bg-white/[0.07] cursor-pointer"
                          >
                            <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-[12.5px] font-semibold text-white">
                                  {cm.name}
                                </span>
                                <span className={`font-mono text-[12px] font-bold tabular-nums ${col.textColor}`}>
                                  #{slot.toFixed(1)}
                                  <span className="ml-1 font-normal text-[#71717A]">({cm.pro_picks} {cm.pro_picks === 1 ? "game" : "games"})</span>
                                </span>
                              </div>
                              <div className="relative h-1.5 rounded-full bg-white/[0.08]">
                                <div
                                  className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${col.dotColor} ring-2 ring-[#121215]`}
                                  style={{ left: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Prolytics-Grade True Same-Role Blind Picks (Blind % & Blind WR) */}
              <div className="studio-surface rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">
                      True Same-Role Blind Pick Reliability (Prolytics Standard)
                    </div>
                    <div className="text-[12px] text-[#8E8E99]">
                      Measured strictly when locked BEFORE the opponent reveals the same lane (≥8 blind games)
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {draftOrderStats.blindMasters.map((cm) => {
                    const br = Math.round((cm.blind_rate ?? 0) * 100);
                    const bwr = Math.round((cm.blind_wr ?? 0.5) * 100);
                    return (
                      <button
                        key={cm.name}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenFilmRoom({ champion: cm.name });
                        }}
                        className="tactical-btn flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2 text-left hover:bg-white/[0.07] cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" />
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-semibold text-white">{cm.name}</div>
                            <div className="font-mono text-[12px] text-[#8E8E99]">
                              Blind {br}% · {cm.blind_games} {cm.blind_games === 1 ? "game" : "games"}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[12px] font-bold tabular-nums ${
                            bwr >= 53
                              ? "bg-[#10B981]/18 text-[#34D399]"
                              : bwr <= 45
                                ? "bg-[#EF4444]/16 text-[#F87171]"
                                : "bg-white/[0.06] text-[#E4E4E7]"
                          }`}
                        >
                          {(cm.blind_games ?? 0) >= 10 ? `${bwr}% WR` : "few games"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
