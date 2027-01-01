"use client";

import type { MapSide } from "@/lib/types";
import { getActiveProtects } from "@/lib/player-data";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Ban,
  Clock,
  Download,
  GitBranch,
  Plus,
  Printer,
  Radar,
  Scale,
  Shield,
  ShieldAlert,
  StickyNote,
  Swords,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { TeamCrest } from "./TacticalPrimitives";
import type { CoachNote } from "@/lib/coach-notes";
import { buildBanPlan, detectJungleSideSplitParadox, resolveMatchupEra } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import {
  buildSeason16Whiteboard,
  computeContestedPicks,
  generateAutoStageRules,
  getTeamScrimIntel,
  parseCoachPack,
  serializeCoachPack,
  solve2026RoFsMinimax,
  type CoachPackExport,
  type PoolTierOverrideMap,
  type ScrimIntelEntry,
  type StageRule,
  formatWinPct,
} from "@/lib/pro-coach";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Empirical2026FirstSelection,
  Locale,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier,
} from "@/lib/types";

import type { ObjectiveRead } from "@/lib/draft/macro-read";

interface StageWhiteboardModalProps {
  open: boolean;
  onClose: () => void;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  gameNumber: number;
  /** Side and order selected for this game. */
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  burnedFearless?: Set<string>;
  /** Same first-objective read as the printed sheet. */
  objectives?: ObjectiveRead;
  bannedChamps?: Set<string>;
  rofsSelector?: "us" | "opp";
  seriesFormat?: SeriesFormat;
  bo5Plans: Bo5GamePlan[];
  bo3Plans?: Bo5GamePlan[];
  scrimIntel: ScrimIntelEntry[];
  coachNotes: CoachNote[];
  stageRules: StageRule[];
  poolOverrides?: PoolTierOverrideMap;
  onAddStageRule: (teamId: string, ifCondition: string, thenAction: string) => void;
  onDeleteStageRule: (id: string) => void;
  onImportCoachPack: (pack: CoachPackExport) => void;
  onPrintA4: () => void;
  model: DraftModelBundle;
  empirical2026?: Empirical2026FirstSelection;
  locale: Locale;
}

/**
 * Interactive 1-Page Coach Whiteboard & Stage Binder Preview (V6.4).
 * Lets coaches preview their Riot-legal stage sheet on screen, inspect Contested Shared Picks
 * and the Season 16 Timestamped Early-Game Whiteboard (0:55 -> 8:00), edit custom IF -> THEN
 * decision trees (synced directly to A4 print), and Export/Import their full Bo5 Coach Pack (.json).
 */
export function StageWhiteboardModal({
  open,
  onClose,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  gameNumber,
  ourMapSide,
  ourIsFirstPick,
  burnedFearless,
  bannedChamps,
  rofsSelector = "us",
  objectives,
  seriesFormat = "bo5",
  bo5Plans,
  bo3Plans,
  scrimIntel,
  coachNotes,
  stageRules,
  poolOverrides,
  onAddStageRule,
  onDeleteStageRule,
  onImportCoachPack,
  onPrintA4,
  empirical2026,
  model,
  locale,
}: StageWhiteboardModalProps) {
  const [ifText, setIfText] = useState("");
  const [thenText, setThenText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const oppScrimIntel = useMemo(
    () => getTeamScrimIntel(scrimIntel, oppTeam.team_id),
    [scrimIntel, oppTeam.team_id]
  );

  const contestedPicks = useMemo(
    () => computeContestedPicks(ourLineup, oppLineup),
    [ourLineup, oppLineup]
  );

  const timelineCards = useMemo(
    () => buildSeason16Whiteboard({ oppTeam, oppLineup, objectives, locale }),
    [oppTeam, oppLineup, objectives, locale]
  );

  const selection = useMemo(() => ({ ourMapSide, ourIsFirstPick }), [ourMapSide, ourIsFirstPick]);
  const rofsMinimax = useMemo(
    () =>
      solve2026RoFsMinimax({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        gameNumber,
        selector: rofsSelector,
        burnedFearless,
        selection,
        model,
        empirical2026,
        locale,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, gameNumber, rofsSelector, burnedFearless, selection, model, empirical2026, locale]
  );

  const autoRules = useMemo(
    () =>
      generateAutoStageRules({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        rofsMinimax,
        locale,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, rofsMinimax, locale]
  );

  const customMatchupRules = useMemo(
    () => stageRules.filter((r) => r.teamId === oppTeam.team_id),
    [stageRules, oppTeam.team_id]
  );

  // Surface Blue-side vs Red-side jungle start divergence via single shared Simpson detector
  const sideSplitJungleAlert = useMemo(
    () => detectJungleSideSplitParadox(oppTeam),
    [oppTeam]
  );

  if (!open) return null;

  // The same three bans as Prep, Plan and Draft.
  const priorityBans = buildBanPlan({
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    burned: burnedFearless,
    gameNumber,
    model,
  }).bans;

  const filteredProtects = getActiveProtects(ourTeam, ourLineup)
    .filter((p) => p.player_wr >= 0.5)
    .sort((a, b) => b.ban_against_rate - a.ban_against_rate);
  const protectPicks = filteredProtects.slice(0, 4);

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ifText.trim() || !thenText.trim()) return;
    onAddStageRule(oppTeam.team_id, ifText.trim(), thenText.trim());
    setIfText("");
    setThenText("");
    toast.success(
      "IF → THEN stage rule saved (auto-included on A4 print).",
      { duration: 2000 }
    );
  };

  const handleExportJson = () => {
    const matchupPrefixes = [`${ourTeam.team_id}:`, `${oppTeam.team_id}:`];
    const scopedPoolEntries = poolOverrides
      ? Object.entries(poolOverrides).filter(([k]) =>
          matchupPrefixes.some((p) => k.startsWith(p))
        )
      : [];
    const scopedPoolOverrides =
      scopedPoolEntries.length > 0
        ? (Object.fromEntries(scopedPoolEntries) as PoolTierOverrideMap)
        : undefined;
    const json = serializeCoachPack({
      ourTeamId: ourTeam.team_id,
      ourTeamName: ourTeam.team_name,
      oppTeamId: oppTeam.team_id,
      oppTeamName: oppTeam.team_name,
      format: seriesFormat,
      bo5Plans,
      ...(bo3Plans && bo3Plans.length === 3 ? { bo3Plans } : {}),
      scrimIntel: oppScrimIntel,
      coachNotes,
      stageRules: customMatchupRules,
      poolOverrides: scopedPoolOverrides,
    });
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    a.href = url;
    a.download = `d-rift-coach-pack-${slug}.drift.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success("Bo5 Coach Pack (.json) downloaded.", { duration: 2000 });
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      toast.error("Coach Pack file exceeds the 512 KB safety limit.");
      e.target.value = "";
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseCoachPack(text);
      if (!parsed) {
        toast.error("Invalid Coach Pack file (schema mismatch).");
        return;
      }
      onImportCoachPack(parsed);
      const importedPoolCount = parsed.poolOverrides ? Object.keys(parsed.poolOverrides).length : 0;
      const poolSuffix = importedPoolCount > 0 ? `, ${importedPoolCount} pool tags` : "";
      toast.success(
        `Coach Pack imported: ${parsed.bo5Plans.length}-game Bo5 plan, ${parsed.scrimIntel.length} scrim reads, ${parsed.stageRules.length} rules${poolSuffix}.`
      );
    } catch {
      toast.error("Failed to read JSON file.");
    } finally {
      e.target.value = "";
    }
  };

  const toneBorder = {
    blue: "border-[#38BDF8]/30 bg-[#38BDF8]/[0.06]",
    amber: "border-amber-400/30 bg-amber-500/[0.06]",
    rose: "border-[#F43F5E]/30 bg-[#F43F5E]/[0.06]",
    emerald: "border-[#10B981]/30 bg-[#10B981]/[0.06]",
  };
  const toneTime = {
    blue: "bg-[#38BDF8]/20 text-[#7DD3FC]",
    amber: "bg-amber-500/20 text-amber-200",
    rose: "bg-[#F43F5E]/20 text-[#FDA4AF]",
    emerald: "bg-[#10B981]/20 text-[#6EE7B7]",
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/78 p-3 sm:p-5 backdrop-blur-md print:hidden"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "whiteboard_title")}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[92vh] w-full max-w-[1140px] flex-col overflow-hidden rounded-[28px] border border-white/14 bg-[#070B14] shadow-[0_32px_90px_-16px_rgba(0,0,0,0.96)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.09] bg-white/[0.02] px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="sm" />
              <span className="font-mono text-[12px] text-[#64748B]">vs</span>
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="sm" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-[18px] sm:text-[20px] font-bold text-white leading-tight truncate">
                {t(locale, "whiteboard_title")}
              </h2>
              <p className="text-[12px] text-[#94A3B8] truncate">
                {ourTeam.team_name} vs {oppTeam.team_name} · Game {gameNumber} · Opp Coach:{" "}
                {oppTeam.coach_dna.active_regime.head_coach}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              id="whiteboard-coach-pack-import"
              name="whiteboard-coach-pack-import"
              aria-label={t(locale, "whiteboard_import_json")}
              type="file"
              accept="application/json,.json"
              onChange={handleFileImport}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleExportJson}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.1] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{t(locale, "whiteboard_export_json")}</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.1] cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#A78BFA]" />
              <span>{t(locale, "whiteboard_import_json")}</span>
            </button>
            <button
              type="button"
              onClick={onPrintA4}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-1.5 text-[12px] font-bold text-[#05070B] shadow-[0_8px_24px_-6px_rgba(56,189,248,0.45)] hover:bg-[#F1F5F9] cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-[#0284C7]" />
              <span>{t(locale, "whiteboard_print_a4")}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t(locale, "close_drawer")}
              className="rounded-xl border border-white/10 bg-white/[0.04] p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Whiteboard Surface */}
        <div className="drawer-scroll flex-1 overflow-y-auto px-5 py-5 sm:px-6 space-y-5">
          {ourTeam.has_2026 !== oppTeam.has_2026 && (
            <div
              role="note"
              className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 text-[12px] text-amber-200"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span>
                Cross-Season Matchup: {ourTeam.team_name} ({ourTeam.active_era_label}) vs {oppTeam.team_name} ({oppTeam.active_era_label}) — 2025-era roster has 0 games under 2026 First Selection, so RoFS cells fall back to league priors.
              </span>
            </div>
          )}

          {/* ROW 1: 4-COLUMN PRO COACH WHITEBOARD */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {/* Col 1: Priority Bans (+ Scrim Intel) */}
            <div className="rounded-2xl border border-[#F43F5E]/25 bg-[#F43F5E]/[0.04] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px] font-bold uppercase tracking-wider text-[#FDA4AF]">
                <span className="inline-flex items-center gap-1.5">
                  <Ban className="h-3.5 w-3.5" />
                  <span>1. Ban Targets</span>
                </span>
                {oppScrimIntel.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded bg-[#A78BFA]/25 px-1.5 py-0.5 text-[12px] text-[#EDE9FE]">
                    <Radar className="h-2.5 w-2.5" />+{oppScrimIntel.length}
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                {oppScrimIntel.slice(0, 2).map((si) => {
                  const isBurnedNow = burnedFearless?.has(si.champion) ?? false;
                  const isBannedNow = bannedChamps?.has(si.champion) ?? false;
                  const isOutNow = isBurnedNow || isBannedNow;
                  return (
                  <div
                    key={si.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border border-[#A78BFA]/35 bg-[#A78BFA]/12 px-2.5 py-1.5 ${
                      isOutNow ? "opacity-65" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={si.champion}
                        ddKey={model.champions[si.champion]?.dd_key}
                        size="xs"
                        banned
                      />
                      <div className="min-w-0">
                        <div className={`truncate text-[12px] font-semibold text-white ${isOutNow ? "line-through" : ""}`}>
                          {si.champion}
                        </div>
                        <div className="truncate text-[12px] text-[#DDD6FE]">
                          {si.playerName} · SCRIM
                        </div>
                      </div>
                    </div>
                    <span className="rounded bg-[#F43F5E]/30 px-1.5 py-0.5 font-mono text-[12px] font-bold text-white shrink-0">
                      {isBurnedNow ? "BURNED" : isBannedNow ? "BANNED" : si.threat === "must_ban" ? "BAN" : "WATCH"}
                    </span>
                  </div>
                  );
                })}
                {priorityBans.length === 0 && oppScrimIntel.length === 0 && (
                  <p className="text-[12px] text-[#94A3B8] leading-relaxed">
                    No ban plan for the active opponent starters.
                  </p>
                )}
                {priorityBans.map((c) => {
                  const isBurnedNow = burnedFearless?.has(c.champion) ?? false;
                  const isBannedNow = bannedChamps?.has(c.champion) ?? false;
                  const isOutNow = isBurnedNow || isBannedNow;
                  return (
                  <div
                    key={c.champion}
                    title={c.why}
                    className={`flex items-center justify-between gap-2 rounded-xl bg-black/35 border border-white/[0.06] px-2.5 py-1.5 ${
                      isOutNow ? "opacity-65" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={c.champion}
                        ddKey={model.champions[c.champion]?.dd_key}
                        size="xs"
                        banned
                      />
                      <div className="min-w-0">
                        <div className={`truncate text-[12px] font-semibold text-white ${isOutNow ? "line-through" : ""}`}>
                          {c.champion}
                        </div>
                        <div className="truncate text-[12px] text-[#94A3B8]">
                          {c.source === "target" ? `${c.playerName} (${roleLabel(c.role, locale)})` : "Patch priority"}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isBurnedNow ? (
                        <span className="rounded border border-amber-400/45 bg-amber-500/20 px-1 py-0.5 font-mono text-[12px] font-bold text-amber-200">
                          BURNED
                        </span>
                      ) : isBannedNow ? (
                        <span className="rounded border border-[#F43F5E]/40 bg-[#F43F5E]/20 px-1 py-0.5 font-mono text-[12px] font-bold text-[#FDA4AF]">
                          BANNED
                        </span>
                      ) : null}
                      <span
                        title={c.why}
                        className="font-mono text-[12px] font-semibold text-[#FDA4AF] tabular-nums cursor-help whitespace-nowrap"
                      >
                        {c.source === "target" ? `${c.wins}W–${c.games - c.wins}L` : "Patch priority"}
                      </span>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>

            {/* Col 2: Protect Our Picks */}
            <div className="rounded-2xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.04] p-4 space-y-2.5">
              <div className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#7DD3FC]">
                <Shield className="h-3.5 w-3.5" />
                <span>2. Protect Our Picks</span>
              </div>
              <div className="space-y-1.5">
                {protectPicks.length === 0 && (
                  <p className="text-[12px] text-[#94A3B8] leading-relaxed">
                    No extreme target-ban outliers detected against our active starters.
                  </p>
                )}
                {protectPicks.map((p) => {
                  const isBurnedNow = burnedFearless?.has(p.champion) ?? false;
                  const isBannedNow = bannedChamps?.has(p.champion) ?? false;
                  const isOutNow = isBurnedNow || isBannedNow;
                  return (
                  <div
                    key={`${p.champion}-${p.player_name}`}
                    className={`flex items-center justify-between gap-2 rounded-xl bg-black/35 border border-white/[0.06] px-2.5 py-1.5 ${
                      isOutNow ? "opacity-65" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={p.champion}
                        ddKey={model.champions[p.champion]?.dd_key}
                        size="xs"
                        banned={isOutNow}
                      />
                      <div className="min-w-0">
                        <div className={`truncate text-[12px] font-semibold text-white ${isOutNow ? "line-through" : ""}`}>
                          {p.champion}
                        </div>
                        <div className="truncate text-[12px] text-[#94A3B8]">
                          {p.player_name} ({roleLabel(p.role, locale)})
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isBurnedNow ? (
                        <span className="rounded border border-amber-400/45 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[12px] font-bold text-amber-200">
                          BURNED
                        </span>
                      ) : isBannedNow ? (
                        <span className="rounded border border-[#F43F5E]/40 bg-[#F43F5E]/20 px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#FDA4AF]">
                          BANNED
                        </span>
                      ) : null}
                      <span className="font-mono text-[12px] font-semibold text-[#7DD3FC] tabular-nums">
                        {Math.round(p.ban_against_rate * 100)}% ban
                      </span>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>

            {/* Col 3: Contested Shared Picks */}
            <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-2.5">
              <div className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#B45309]">
                <Swords className="h-3.5 w-3.5" />
                <span>3. {t(locale, "whiteboard_contested")}</span>
              </div>
              {contestedPicks.length === 0 ? (
                <p className="text-[12px] text-[#667085] leading-relaxed">
                  No same-lane champion overlap with 2+ games on both starters.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {contestedPicks.slice(0, 4).map((cp) => {
                    const isBurnedNow = burnedFearless?.has(cp.champion) ?? false;
                    const isBannedNow = bannedChamps?.has(cp.champion) ?? false;
                    const isOutNow = isBurnedNow || isBannedNow;
                    return (
                    <div
                      key={`${cp.role}-${cp.champion}`}
                      className={`flex items-center justify-between gap-2 rounded-xl bg-white border border-[#FDE68A] px-2.5 py-1.5 ${
                        isOutNow ? "opacity-65" : ""
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar
                          name={cp.champion}
                          ddKey={model.champions[cp.champion]?.dd_key}
                          size="xs"
                          banned={isOutNow}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`truncate text-[12px] font-bold text-[#0B0F17] ${isBannedNow ? "line-through" : ""}`}>
                              {cp.champion}
                            </span>
                            <span className="font-mono text-[12px] text-[#667085] shrink-0">
                              {roleLabel(cp.role, locale)}
                            </span>
                            {isBannedNow && (
                              <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-1 py-0.2 font-mono text-[12px] font-bold text-[#DC2626] shrink-0">
                                BANNED
                              </span>
                            )}
                          </div>
                          <div className="flex flex-col gap-0.5 text-[12px] leading-snug text-[#344054] tabular-nums">
                            <span className="truncate">{cp.ourPlayer}: {cp.ourGames} {cp.ourGames === 1 ? "game" : "games"} ({cp.ourWrPct}%)</span>
                            <span className="truncate text-[#667085]">{cp.oppPlayer}: {cp.oppGames} {cp.oppGames === 1 ? "game" : "games"} ({cp.oppWrPct}%)</span>
                          </div>
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Col 4: 2026 First Selection (Side vs Pick Order Minimax) or 2025 Era Ruleset */}
            {(() => {
              const is2026Era = resolveMatchupEra(ourTeam, oppTeam).hasFirstSelection2026;
              const sideSplitRec = (team: TeamDossier) => {
                const sm = team.explorer?.side_order_matrix;
                const bG = (sm?.blue_fp?.games ?? 0) + (sm?.blue_sp?.games ?? 0);
                const bW = (sm?.blue_fp?.wins ?? 0) + (sm?.blue_sp?.wins ?? 0);
                const rG = (sm?.red_fp?.games ?? 0) + (sm?.red_sp?.games ?? 0);
                const rW = (sm?.red_fp?.wins ?? 0) + (sm?.red_sp?.wins ?? 0);
                const bStr = bG > 0 ? `${bW}W–${bG - bW}L (${Math.round((bW / bG) * 100)}%)` : "—";
                const rStr = rG > 0 ? `${rW}W–${rG - rW}L (${Math.round((rW / rG) * 100)}%)` : "—";
                return { bStr, rStr };
              };
              const our2025 = sideSplitRec(ourTeam);
              const opp2025 = sideSplitRec(oppTeam);
              return (
                <div className="rounded-2xl border border-[#10B981]/25 bg-[#10B981]/[0.04] p-4 space-y-2.5">
                  <div
                    title={
                      is2026Era
                        ? "2-Stage Right of First Selection (Side vs. Pick Order), worst case"
                        : "2025 Era Ruleset: Blue Side always receives 1st Pick (no separate Red+FP / Blue+SP split)"
                    }
                    className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#6EE7B7] cursor-help"
                  >
                    <Scale className="h-3.5 w-3.5" />
                    <span>
                      {is2026Era ? "4. 2026 First Selection" : "4. Side & Pick Order (2025)"}
                    </span>
                  </div>
                  {is2026Era ? (
                    <>
                      <div className="rounded-xl bg-black/35 border border-[#10B981]/30 p-3 space-y-1.5">
                        <div className="flex items-center justify-between font-mono text-[12px] text-[#6EE7B7]">
                          <span>OPTIMAL</span>
                          <span className="font-bold text-white">
                            {formatWinPct(rofsMinimax.recommended.ourMinimaxProb).our}{" "}
                            {t(locale, "rofs_minimax_floor")}
                          </span>
                        </div>
                        <div className="text-[13px] font-bold text-white leading-snug">
                          {rofsMinimax.recommended.choiceLabel}
                        </div>
                        <div className="text-[12px] text-[#CBD5E1] leading-snug">
                          {rofsMinimax.recommended.oppCounterLabel} →{" "}
                          <strong className="text-white">{rofsMinimax.recommended.resultingCellLabel}</strong>
                        </div>
                        <div className="text-[12px] text-[#E2E8F0] leading-snug">{rofsMinimax.advice.orderAction}.{rofsMinimax.advice.handover ? ` ${rofsMinimax.advice.handover}.` : ""}</div>
                        <div className="text-[12px] text-[#94A3B8] leading-snug">
                          {rofsMinimax.advice.opponentHabit}. {rofsMinimax.advice.pickOrderEvidence}.
                        </div>
                      </div>
                      <div className="space-y-1 text-[12px] font-mono text-[#94A3B8] tabular-nums">
                        <div>
                          {ourTeam.team_name} ({rofsMinimax.recommended.resultingCellLabel}):{" "}
                          <strong className="text-white">{rofsMinimax.recommended.ourEmpiricalRecord}</strong>
                        </div>
                        <div>
                          {oppTeam.team_name} (
                          {rofsMinimax.recommended.resultingCellLabel === "Blue + 1st Pick"
                            ? "Red + 2nd Pick"
                            : rofsMinimax.recommended.resultingCellLabel === "Blue + 2nd Pick"
                              ? "Red + 1st Pick"
                              : rofsMinimax.recommended.resultingCellLabel === "Red + 1st Pick"
                                ? "Blue + 2nd Pick"
                                : rofsMinimax.recommended.resultingCellLabel === "Red + 2nd Pick"
                                  ? "Blue + 1st Pick"
                                  : "opp side/order"}
                          ):{" "}
                          <strong className="text-white">{rofsMinimax.recommended.oppEmpiricalRecord}</strong>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="rounded-xl bg-black/35 border border-[#10B981]/30 p-3 space-y-1.5">
                        <div className="flex items-center justify-between font-mono text-[12px] text-[#6EE7B7]">
                          <span>2025 ERA RULESET</span>
                          <span className="font-bold text-white">Blue = 1st Pick</span>
                        </div>
                        <div className="text-[13px] font-bold text-white leading-snug">
                          Classic Side Selection (Blue FP1 · Red R5 Counter)
                        </div>
                        <div className="text-[12px] text-[#CBD5E1] leading-snug">
                          2026 First Selection (Red+FP / Blue+SP) does not apply to 2025 splits.
                        </div>
                      </div>
                      <div className="space-y-1 text-[12px] font-mono text-[#94A3B8] tabular-nums">
                        <div>
                          {ourTeam.team_name}: Blue <strong className="text-white">{our2025.bStr}</strong> · Red{" "}
                          <strong className="text-white">{our2025.rStr}</strong>
                        </div>
                        <div>
                          {oppTeam.team_name}: Blue <strong className="text-white">{opp2025.bStr}</strong> · Red{" "}
                          <strong className="text-white">{opp2025.rStr}</strong>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}
          </div>

          {/* ROW 2: TIMESTAMPED SEASON 16 EARLY-GAME WHITEBOARD (0:55 -> 2:55 -> 3:30 -> 8:00) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-display text-[14.5px] font-bold text-white">
                <Clock className="h-4 w-4 text-[#38BDF8]" />
                <span>
                  {oppTeam.has_2026 === false
                    ? "Season 15 Whiteboard (1:30 Camps · 3:30 Scuttle · 6:00 Grubs · 20:00 Atakhan · 25:00 Baron)"
                    : t(locale, "whiteboard_timeline")}{" "}
                  — {oppTeam.team_name}
                </span>
              </span>
              <span className="font-mono text-[12px] text-[#94A3B8]">
                {oppTeam.macro.games} official GRID games
              </span>
            </div>
            {sideSplitJungleAlert && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/[0.08] px-3.5 py-2 text-[12px]">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="rounded-md bg-amber-500/25 border border-amber-400/40 px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wider text-amber-200">
                    Side-Split Pathing ({sideSplitJungleAlert.diffPp}pp)
                  </span>
                  <span className="text-[#F1F5F9]">
                    <strong className="text-white">{oppTeam.team_name}</strong> flips{" "}
                    {oppTeam.has_2026 === false ? "1:30" : "0:55"} jungle start by map side:{" "}
                    <strong className="font-mono text-[#7DD3FC]">
                      {sideSplitJungleAlert.blueTopPct}% Top on Blue
                    </strong>{" "}
                    <span className="font-mono text-[12px] text-[#94A3B8]">
                      (n={sideSplitJungleAlert.blueN})
                    </span>{" "}
                    vs{" "}
                    <strong className="font-mono text-[#FDA4AF]">
                      {sideSplitJungleAlert.redTopPct}% Top on Red
                    </strong>{" "}
                    <span className="font-mono text-[12px] text-[#94A3B8]">
                      (n={sideSplitJungleAlert.redN})
                    </span>
                  </span>
                </div>
                <span className="font-mono text-[12px] text-amber-200/90 shrink-0">
                  Adjust Lv1 ward by side
                </span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {timelineCards.map((card) => (
                <div
                  key={card.timeLabel}
                  className={`rounded-2xl border p-3.5 space-y-1.5 ${toneBorder[card.tone]}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 font-mono text-[12px] font-bold ${toneTime[card.tone]}`}
                    >
                      {card.timeLabel}
                    </span>
                    <span className="text-[12px] font-semibold text-[#94A3B8]">
                      {card.title}
                    </span>
                  </div>
                  <div className="font-display text-[15px] font-bold text-white">
                    {card.headline}
                  </div>
                  <p className="text-[12px] leading-relaxed text-[#CBD5E1]">{card.detail}</p>
                </div>
              ))}
            </div>
          </div>

          {/* ROW 3: EDITABLE IF -> THEN STAGE DECISION TREE (SYNCED TO A4 PRINT) */}
          <div className="rounded-2xl border border-white/[0.1] bg-white/[0.02] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-display text-[14.5px] font-bold text-white">
                <GitBranch className="h-4 w-4 text-[#A78BFA]" />
                <span>{t(locale, "whiteboard_ifthen")}</span>
              </span>
              <span className="text-[12px] text-[#94A3B8]">
                Custom rules automatically print onto your A4 Stage Sheet and export in Coach Packs.
              </span>
            </div>

            <div className="space-y-1.5">
              {[...customMatchupRules, ...autoRules].map((rule) => (
                <div
                  key={rule.id}
                  className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2 text-[12px] ${
                    rule.auto
                      ? "border-white/[0.07] bg-black/30"
                      : "border-[#A78BFA]/35 bg-[#A78BFA]/[0.08]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0 leading-snug">
                    <span className="rounded bg-[#38BDF8]/18 px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#7DD3FC]">
                      IF
                    </span>
                    <span className="text-white font-medium">{rule.ifCondition}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#64748B] shrink-0" />
                    <span className="rounded bg-[#10B981]/18 px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#6EE7B7]">
                      THEN
                    </span>
                    <span className="text-[#E2E8F0]">{rule.thenAction}</span>
                    <span className="font-mono text-[12px] text-[#64748B]">
                      [{rule.auto ? "GRID AUTO" : "COACH"}]
                    </span>
                  </div>
                  {!rule.auto && (
                    <button
                      type="button"
                      onClick={() => onDeleteStageRule(rule.id)}
                      aria-label="Delete rule"
                      className="shrink-0 rounded p-1 text-[#94A3B8] hover:text-[#FB7185] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddRule} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 pt-1">
              <input
                id="stage-rule-if-input"
                name="stage-rule-if-input"
                aria-label="Stage rule IF condition"
                type="text"
                value={ifText}
                onChange={(e) => setIfText(e.target.value)}
                placeholder="IF: e.g., They Phase-1 ban Orianna..."
                className="rounded-xl border border-white/[0.11] bg-black/45 px-3 py-2 text-[12px] text-white placeholder:text-[#64748B] focus:border-[#A78BFA] focus:outline-none"
              />
              <input
                id="stage-rule-then-input"
                name="stage-rule-then-input"
                aria-label="Stage rule THEN action"
                type="text"
                value={thenText}
                onChange={(e) => setThenText(e.target.value)}
                placeholder="THEN: e.g., Pivot FP1 into Azir + Vi combo..."
                className="rounded-xl border border-white/[0.11] bg-black/45 px-3 py-2 text-[12px] text-white placeholder:text-[#64748B] focus:border-[#A78BFA] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!ifText.trim() || !thenText.trim()}
                className="tactical-btn inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#A78BFA] px-3.5 py-2 text-[12px] font-bold text-[#05070B] hover:bg-[#C4B5FD] disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Rule</span>
              </button>
            </form>
          </div>

          {/* ROW 4: PINNED COACH NOTES (SYNCED FROM PREP BRIEF & LIVE DRAFT TO A4 PRINT & COACH PACK) */}
          <div
            data-testid="whiteboard-coach-notes"
            className="rounded-2xl border border-white/[0.1] bg-white/[0.02] p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-display text-[14.5px] font-bold text-white">
                <StickyNote className="h-4 w-4 text-[#FBBF24]" />
                <span>Pinned Coach Notes ({coachNotes.length})</span>
              </span>
              <span className="text-[12px] text-[#94A3B8]">
                Synced from Prep Brief &amp; Live Draft — included on A4 print &amp; .drift.json export.
              </span>
            </div>
            {coachNotes.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {coachNotes.map((note) => (
                  <div
                    key={note.id}
                    className="flex items-start gap-2 rounded-xl border border-[#FBBF24]/30 bg-[#FBBF24]/[0.07] px-3 py-2 text-[12px] text-[#F1F5F9]"
                  >
                    <span className="shrink-0 rounded bg-[#FBBF24]/20 px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#FDE68A]">
                      {note.target}
                    </span>
                    <span className="leading-snug break-words">{note.text}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-[#94A3B8]">
                No pinned coach notes for this matchup yet — save a note in Prep Brief or Live Draft to include it here.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
