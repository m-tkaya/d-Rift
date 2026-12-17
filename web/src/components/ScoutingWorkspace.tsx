"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Flame,
  Layers,
  Play,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Swords,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChampAvatar } from "./ChampAvatar";
import { RiftMacroMap } from "./RiftMacroMap";
import {
  ArchetypeBadge,
  CoachDnaBar,
  EvidenceGradeBadge,
  EvidenceReceiptPill,
  KpiMetricTile,
  OrderBadge,
  Season16TimerStrip,
  SectionHeading,
  SideBadge,
} from "./TacticalPrimitives";
import { ROLES } from "@/lib/draft-engine";
import { archetypeLabel, localizeTellLabel, roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  EraScope,
  EvidenceSelection,
  Locale,
  PlayerProfile,
  Role,
  ScenarioKey,
  TeamDossier,
  TeamIndexCard,
  TeamsIndexBundle,
} from "@/lib/types";

type SubTab = "overview" | "flow" | "roster" | "comps" | "macro";

interface ScoutingWorkspaceProps {
  teamsIndex: TeamsIndexBundle;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  onSelectOurTeam: (teamId: string) => void;
  onSelectOppTeam: (teamId: string) => void;
  onSwapTeams: () => void;
  onSwapSub: (side: "our" | "opp", role: Role, player: PlayerProfile) => void;
  model: DraftModelBundle;
  locale: Locale;
  onInspectEvidence: (sel: EvidenceSelection) => void;
  onNavigateCockpit: () => void;
  onNavigatePlanner: () => void;
  loadingTeamId: string | null;
}

const REGIONS = ["ALL", "LCS / Americas", "LEC / EMEA", "LCK", "LPL", "International"] as const;

const SCENARIO_KEYS: ScenarioKey[] = [
  "all",
  "blue",
  "red",
  "first_pick",
  "second_pick",
  "red_fp",
  "fearless_g3_plus",
];

function scenarioLabel(k: ScenarioKey, locale: Locale): string {
  const map: Record<ScenarioKey, Parameters<typeof t>[1]> = {
    all: "scen_all",
    blue: "scen_blue",
    red: "scen_red",
    first_pick: "scen_fp",
    second_pick: "scen_sp",
    red_fp: "scen_red_fp",
    fearless_g3_plus: "scen_fearless",
  };
  return t(locale, map[k]);
}

function fmtMinSec(sec: number): string {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export function ScoutingWorkspace({
  teamsIndex,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  onSelectOurTeam,
  onSelectOppTeam,
  onSwapTeams,
  onSwapSub,
  model,
  locale,
  onInspectEvidence,
  onNavigateCockpit,
  onNavigatePlanner,
  loadingTeamId,
}: ScoutingWorkspaceProps) {
  const [regionFilter, setRegionFilter] = useState<string>("ALL");
  const [teamQuery, setTeamQuery] = useState("");
  const [compareMode, setCompareMode] = useState<boolean>(true);
  const [eraScope, setEraScope] = useState<EraScope>("active");
  const [scenario, setScenario] = useState<ScenarioKey>("all");
  const [subTab, setSubTab] = useState<SubTab>("overview");
  const [selectedRegimeId, setSelectedRegimeId] = useState<string>("");
  const [showFormerRoster, setShowFormerRoster] = useState(false);

  // Viewed team is `oppTeam` in Head-to-Head Matchup mode (so you're scouting your upcoming Rival while comparing against Our Team!)
  // or `ourTeam` when Single Team mode is chosen.
  const focusedTeam = compareMode ? oppTeam : ourTeam;
  const focusedLineup = compareMode ? oppLineup : ourLineup;
  const focusedSide: "our" | "opp" = compareMode ? "opp" : "our";

  useEffect(() => {
    setSelectedRegimeId(focusedTeam.coach_dna.active_regime.regime_id);
    if (!focusedTeam.has_dual_era) {
      setEraScope("active");
    }
  }, [focusedTeam.team_id, focusedTeam.coach_dna.active_regime.regime_id, focusedTeam.has_dual_era]);

  const filteredTeams: TeamIndexCard[] = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    return teamsIndex.teams.filter((tm) => {
      if (regionFilter !== "ALL" && tm.region !== regionFilter) return false;
      if (!q) return true;
      return (
        tm.team_name.toLowerCase().includes(q) ||
        tm.head_coach.toLowerCase().includes(q) ||
        tm.region.toLowerCase().includes(q) ||
        Object.values(tm.starters).some((st) => st?.toLowerCase().includes(q))
      );
    });
  }, [teamsIndex.teams, regionFilter, teamQuery]);

  const activeExplorer =
    eraScope === "all_time" && focusedTeam.explorer_all_time
      ? focusedTeam.explorer_all_time
      : focusedTeam.explorer;

  const scenSlice = activeExplorer.scenarios[scenario] ?? activeExplorer.scenarios.all;
  const summ = scenSlice.summary;
  const flow = scenSlice.draft_flow;

  // Real per-regime Coach DNA slice (updates genuinely when clicking historical coaching regimes!)
  const activeRegimeInfo =
    focusedTeam.coach_dna.all_regimes.find((r) => r.regime_id === selectedRegimeId) ??
    focusedTeam.coach_dna.active_regime;
  const activeDnaSlice =
    focusedTeam.coach_dna.regimes_dna?.[activeRegimeInfo.regime_id] ?? focusedTeam.coach_dna;

  const baselines =
    eraScope === "all_time"
      ? teamsIndex.league_baselines_by_era.all
      : focusedTeam.has_2026
        ? teamsIndex.league_baselines_by_era["2026"]
        : teamsIndex.league_baselines_by_era.all;

  const openReceipts = (title: string, subtitle: string, ids?: number[], champ?: string) => {
    if (!ids || ids.length === 0) return;
    onInspectEvidence({
      title,
      subtitle,
      teamName: focusedTeam.team_name,
      champion: champ,
      receiptIds: ids,
      gameLog: focusedTeam.game_log,
    });
  };

  const archetypeChartData = scenSlice.compositions.archetypes.map((a) => ({
    name: archetypeLabel(a.archetype, locale),
    wr: Math.round(a.wr * 100),
    games: a.games,
    share: Math.round(a.share * 100),
  }));

  return (
    <div className="space-y-6">
      {/* 1. Sleek League & Team Command Ribbon */}
      <div className="luxury-panel rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Mode Switcher: vs Opponent vs Single Team */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-white/10 bg-[#0A0A0E] p-0.5">
              <button
                type="button"
                onClick={() => setCompareMode(true)}
                className={`tactical-btn rounded-md px-3 py-1 text-[12px] font-medium cursor-pointer ${
                  compareMode
                    ? "bg-[#D9B36C]/18 text-[#F0D59B] border border-[#D9B36C]/35"
                    : "text-[#8E8E99] hover:text-white border border-transparent"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Swords className="h-3.5 w-3.5" />
                  {t(locale, "mode_head_to_head")}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setCompareMode(false)}
                className={`tactical-btn rounded-md px-3 py-1 text-[12px] font-medium cursor-pointer ${
                  !compareMode
                    ? "bg-[#D9B36C]/18 text-[#F0D59B] border border-[#D9B36C]/35"
                    : "text-[#8E8E99] hover:text-white border border-transparent"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" />
                  {t(locale, "mode_single_team")}
                </span>
              </button>
            </div>

            {/* Active Matchup Selectors */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t(locale, "our_team")}
                value={ourTeam.team_id}
                onChange={(e) => onSelectOurTeam(e.target.value)}
                className="rounded-lg border border-[#D9B36C]/35 bg-[#121218] px-3 py-1.5 text-[12.5px] font-medium text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
              >
                {teamsIndex.teams.map((tm) => (
                  <option key={tm.team_id} value={tm.team_id}>
                    {t(locale, "our_team")}: {tm.team_name} ({tm.active_era_label})
                  </option>
                ))}
              </select>

              {compareMode && (
                <>
                  <button
                    type="button"
                    onClick={onSwapTeams}
                    title={t(locale, "swap_teams")}
                    className="tactical-btn rounded-lg border border-white/10 bg-white/[0.03] p-1.5 text-[#A1A1AA] hover:border-[#D9B36C]/45 hover:text-[#F0D59B] cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                  <select
                    aria-label={t(locale, "opponent")}
                    value={oppTeam.team_id}
                    onChange={(e) => onSelectOppTeam(e.target.value)}
                    className="rounded-lg border border-[#38BDF8]/35 bg-[#121218] px-3 py-1.5 text-[12.5px] font-medium text-[#F6F5F1] focus:border-[#38BDF8] focus:outline-none"
                  >
                    {teamsIndex.teams.map((tm) => (
                      <option key={tm.team_id} value={tm.team_id}>
                        {t(locale, "opponent")}: {tm.team_name} ({tm.active_era_label})
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          </div>

          {/* Quick Workspace Jumps */}
          <div className="flex flex-wrap items-center gap-2">
            {focusedTeam.has_dual_era && (
              <div className="inline-flex rounded-lg border border-white/10 bg-[#0A0A0E] p-0.5 font-mono text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setEraScope("active")}
                  className={`rounded-md px-2.5 py-1 cursor-pointer ${
                    eraScope === "active"
                      ? "bg-white/[0.10] font-semibold text-[#F6F5F1]"
                      : "text-[#8E8E99] hover:text-white"
                  }`}
                >
                  {t(locale, "era_2026_active")} ({focusedTeam.games_2026}g)
                </button>
                <button
                  type="button"
                  onClick={() => setEraScope("all_time")}
                  className={`rounded-md px-2.5 py-1 cursor-pointer ${
                    eraScope === "all_time"
                      ? "bg-white/[0.10] font-semibold text-[#F6F5F1]"
                      : "text-[#8E8E99] hover:text-white"
                  }`}
                >
                  {t(locale, "era_all_time")} ({focusedTeam.macro.all_time_games}g)
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onNavigatePlanner}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#E4E4E7] hover:border-white/25 hover:bg-white/[0.08] cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5 text-[#D9B36C]" />
              {t(locale, "open_bo5_planner")}
            </button>
            <button
              type="button"
              onClick={onNavigateCockpit}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D9B36C]/45 bg-[#D9B36C]/15 px-3 py-1.5 text-[12px] font-semibold text-[#F0D59B] hover:bg-[#D9B36C]/25 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {t(locale, "simulate_in_cockpit")}
            </button>
          </div>
        </div>

        {/* Sleek Regional Directory Filter Strip (Compact, Zero Wall-of-Cards Clutter) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {REGIONS.map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setRegionFilter(reg)}
                className={`tactical-btn rounded-md px-2.5 py-1 font-mono text-[10.5px] cursor-pointer ${
                  regionFilter === reg
                    ? "border border-[#D9B36C]/40 bg-[#D9B36C]/14 text-[#F0D59B]"
                    : "border border-white/[0.06] bg-white/[0.02] text-[#8E8E99] hover:text-white"
                }`}
              >
                {reg === "ALL" ? (locale === "tr" ? `Tümü (${teamsIndex.teams.length})` : `All (${teamsIndex.teams.length})`) : reg}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
            <input
              type="text"
              value={teamQuery}
              onChange={(e) => setTeamQuery(e.target.value)}
              placeholder={t(locale, "search_teams")}
              className="w-full rounded-lg border border-white/10 bg-[#0A0A0E] pl-8 pr-3 py-1 text-[12px] text-[#F6F5F1] placeholder:text-[#71717A] focus:border-[#D9B36C] focus:outline-none"
            />
          </div>
        </div>

        {/* Horizontal Scrollable Pro Team Pills (1-click instant lazy-load!) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {filteredTeams.map((tm) => {
            const isSelected = tm.team_id === focusedTeam.team_id;
            const isOtherSide = compareMode && tm.team_id === ourTeam.team_id;
            return (
              <button
                key={tm.team_id}
                type="button"
                onClick={() =>
                  compareMode ? onSelectOppTeam(tm.team_id) : onSelectOurTeam(tm.team_id)
                }
                className={`tactical-btn shrink-0 inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left cursor-pointer ${
                  isSelected
                    ? "border-[#D9B36C]/60 bg-[#D9B36C]/14 text-[#F6F5F1]"
                    : isOtherSide
                      ? "border-[#38BDF8]/35 bg-[#38BDF8]/[0.06] text-[#BAE6FD]"
                      : "border-white/[0.06] bg-[#111117] text-[#A1A1AA] hover:border-white/20 hover:text-white"
                }`}
              >
                <span className="text-[12px] font-medium">{tm.team_name}</span>
                <span className="font-mono text-[10px] text-[#8E8E99] tabular-nums">
                  {Math.round(tm.active_wr * 100)}%
                </span>
                {tm.has_2026 && (
                  <span className="rounded bg-[#10B981]/15 px-1 py-[1px] font-mono text-[8.5px] font-semibold text-[#6EE7B7]">
                    26
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading Indicator for Lazy Team Fetch */}
      {loadingTeamId && (
        <div className="rounded-lg border border-[#D9B36C]/30 bg-[#D9B36C]/[0.06] px-4 py-2 font-mono text-[11.5px] text-[#F0D59B]">
          {t(locale, "loading_team")}
        </div>
      )}

      {/* 2. Quiet-Luxury Editorial Team Hero + Scenario-Synchronized KPI Strip */}
      <div className="luxury-panel rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em]">
              <span className="text-[#D9B36C]">{activeExplorer.region}</span>
              <span className="text-white/20">·</span>
              <span className="text-[#A1A1AA]">
                {eraScope === "active"
                  ? `${focusedTeam.active_era_label} ${locale === "tr" ? "Aktif Sezon" : "Active Season"}`
                  : t(locale, "era_all_time")}
              </span>
              <span className="text-white/20">·</span>
              <span className="text-[#8E8E99]">
                {locale === "tr" ? "Baş Koç" : "Head Coach"}:{" "}
                <strong className="text-[#E4E4E7]">{focusedTeam.coach_dna.active_regime.head_coach}</strong>
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <h1 className="font-display text-[34px] font-semibold uppercase tracking-wide text-[#F6F5F1] leading-none">
                {focusedTeam.team_name}
              </h1>
              {compareMode && (
                <span className="rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 font-mono text-[11px] text-[#7DD3FC]">
                  {locale === "tr" ? `Bizim Takım: ${ourTeam.team_name}` : `Scouting vs ${ourTeam.team_name}`}
                </span>
              )}
              <span className="font-mono text-[12px] text-[#D9B36C]">Elo {Math.round(focusedTeam.elo)}</span>
            </div>
          </div>

          {/* 7-Scenario Filter Pills (Bound to ALL KPIs, Tables & RiftMacroMap!) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {SCENARIO_KEYS.map((sk) => {
              const cnt = activeExplorer.scenarios[sk]?.summary.games ?? 0;
              const isAct = scenario === sk;
              return (
                <button
                  key={sk}
                  type="button"
                  disabled={cnt === 0 && sk !== "all"}
                  onClick={() => setScenario(sk)}
                  className={`tactical-btn rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isAct
                      ? "border-[#D9B36C]/55 bg-[#D9B36C]/15 font-semibold text-[#F0D59B]"
                      : "border-white/[0.08] bg-[#111117] text-[#A1A1AA] hover:border-white/20 hover:text-white"
                  }`}
                >
                  {scenarioLabel(sk, locale)} <span className="opacity-65">({cnt})</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 6 Synchronized Telemetry KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <KpiMetricTile
            label={t(locale, "win_rate")}
            value={`${Math.round(summ.wr * 100)}%`}
            sub={`${summ.wins}W–${summ.games - summ.wins}L · ${fmtMinSec(summ.avg_duration_sec)}`}
            tone={summ.wr >= 0.55 ? "emerald" : summ.wr < 0.45 ? "ruby" : "gold"}
          />
          <KpiMetricTile
            label={t(locale, "avg_gd14")}
            value={
              summ.avg_gd14 !== null
                ? `${summ.avg_gd14 >= 0 ? "+" : ""}${summ.avg_gd14}g`
                : "—"
            }
            sub={
              summ.avg_gd10 !== null
                ? `GD@10: ${summ.avg_gd10 >= 0 ? "+" : ""}${summ.avg_gd10}g`
                : "14m Gold Diff"
            }
            tone={
              summ.avg_gd14 === null
                ? "neutral"
                : summ.avg_gd14 >= 250
                  ? "emerald"
                  : summ.avg_gd14 <= -250
                    ? "ruby"
                    : "neutral"
            }
          />
          <KpiMetricTile
            label={t(locale, "vision_per_min")}
            value={summ.avg_vision_per_min !== null ? summ.avg_vision_per_min.toFixed(2) : "—"}
            sub={
              summ.avg_forward_pct !== null
                ? `${t(locale, "forward_pct")}: ${summ.avg_forward_pct.toFixed(1)}%`
                : `${t(locale, "vs_league")} ${baselines.vision_per_min ?? 9.6}`
            }
            tone="blue"
          />
          <KpiMetricTile
            label={t(locale, "first_turret")}
            value={`${Math.round(summ.first_turret_rate * 100)}%`}
            sub={`${t(locale, "first_blood")}: ${Math.round(summ.first_blood_rate * 100)}%`}
            tone={summ.first_turret_rate >= 0.55 ? "gold" : "neutral"}
          />
          <KpiMetricTile
            label={t(locale, "first_grubs")}
            value={`${Math.round(summ.first_grubs_rate * 100)}%`}
            sub={`Herald: ${Math.round(summ.herald_rate * 100)}%`}
            tone="neutral"
          />
          <KpiMetricTile
            label={t(locale, "first_dragon")}
            value={`${Math.round(summ.first_dragon_rate * 100)}%`}
            sub={`${t(locale, "dragon_soul")}: ${Math.round(summ.dragon_soul_rate * 100)}%`}
            tone={summ.dragon_soul_rate >= 0.3 ? "emerald" : "neutral"}
          />
        </div>

        {/* 5 Clean Sub-Tab Navigation */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-3.5">
          {(
            [
              ["overview", t(locale, "tab_overview")],
              ["flow", t(locale, "tab_draft_flow")],
              ["roster", t(locale, "tab_picks_roster")],
              ["comps", t(locale, "tab_comps_duos")],
              ["macro", t(locale, "tab_rift_macro")],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`tactical-btn rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                subTab === id
                  ? "bg-[#F6F5F1] text-[#09090D] font-semibold"
                  : "text-[#A1A1AA] hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* ================= SUB-TAB 1: OVERVIEW & MATCHUP ================= */}
      {subTab === "overview" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left 7 Cols: Priority Denials ("How to Win" + When Burned Fallback) & Tells */}
          <div className="xl:col-span-7 space-y-6">
            {/* Priority Denials & Fearless Pinches */}
            <div className="luxury-panel rounded-xl p-5">
              <SectionHeading
                title={`${t(locale, "how_to_win_heading")} · ${focusedTeam.team_name}`}
                subtitle={
                  locale === "tr"
                    ? "Aktif ilk 5 oyuncu bazlı koşullu kazanma farkı (%90 Wilson GA) + kapatıldığında yedek seçimleri."
                    : "Active starter conditional win-rate impact (exact 90% Wilson CI) with empirical 'When Burned' fallbacks."
                }
              />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {focusedTeam.how_to_win.map((card, idx) => (
                  <div key={idx} className="luxury-card rounded-xl p-3.5 space-y-2.5">
                    {card.type === "priority_denial" && card.champion ? (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ChampAvatar
                              name={card.champion}
                              ddKey={model.champions[card.champion]?.dd_key}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-display text-[17px] font-semibold uppercase text-[#F6F5F1]">
                                  {card.champion}
                                </span>
                                {card.hot_streak && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-300">
                                    <Flame className="h-2.5 w-2.5" />
                                    {t(locale, "hot_form")}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[10.5px] text-[#8E8E99]">
                                {card.player_name} · {roleLabel(card.role, locale)}
                              </div>
                            </div>
                          </div>
                          <EvidenceReceiptPill
                            label={`${card.with_k}/${card.with_n}`}
                            count={card.receipt_ids?.length ?? 0}
                            locale={locale}
                            onClick={() =>
                              openReceipts(
                                `${card.player_name} — ${card.champion}`,
                                `${Math.round((card.with_wr ?? 0) * 100)}% WR (${card.with_k}/${card.with_n}g)`,
                                card.receipt_ids,
                                card.champion
                              )
                            }
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.025] px-2.5 py-1.5 font-mono text-[11px] tabular-nums">
                          <span>
                            WR <strong className="text-[#34D399]">{Math.round((card.with_wr ?? 0) * 100)}%</strong>{" "}
                            <span className="text-[#71717A]">
                              [{Math.round((card.wilson_90?.[0] ?? 0) * 100)}–{Math.round((card.wilson_90?.[1] ?? 1) * 100)}%]
                            </span>
                          </span>
                          <span className="text-[#FB7185]">
                            −{Math.round((card.wr_drop_when_denied ?? 0) * 100)}pp {locale === "tr" ? "düşüş" : "denied"}
                          </span>
                        </div>

                        {/* When Burned / Banned Fallback */}
                        {card.when_burned_fallbacks && card.when_burned_fallbacks.length > 0 && (
                          <div className="space-y-1">
                            <div className="font-mono text-[9.5px] uppercase tracking-wider text-[#8E8E99]">
                              {t(locale, "when_burned_fallback")}:
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {card.when_burned_fallbacks.map((fb) => (
                                <span
                                  key={fb.champion}
                                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#16161F] px-2 py-0.5 font-mono text-[10px] text-[#D4D4D8]"
                                >
                                  <ChampAvatar
                                    name={fb.champion}
                                    ddKey={model.champions[fb.champion]?.dd_key}
                                    size="xs"
                                    className="!w-4 !h-4"
                                  />
                                  {fb.champion}{" "}
                                  <span className="text-[#8E8E99]">
                                    ({fb.wins}–{fb.games - fb.wins})
                                  </span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#FB7185]">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Fearless Role Pinch
                          </span>
                          <EvidenceGradeBadge grade={card.grade} locale={locale} />
                        </div>
                        <div className="font-display text-[18px] font-semibold uppercase text-[#F6F5F1]">
                          {card.player_name} ({roleLabel(card.role, locale)})
                        </div>
                        <p className="text-[12px] text-[#A1A1AA]">
                          {locale === "tr"
                            ? `Aktif sezonda sadece ${card.comfort_count_ge3} adet 3+ maçlık konfor şampiyonu (${card.played_distinct} toplam).`
                            : `Only ${card.comfort_count_ge3} comfort champions (3+g) in active era (${card.played_distinct} distinct played).`}
                        </p>
                        {card.key_champions && card.key_champions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {card.key_champions.map((kc) => (
                              <span
                                key={kc}
                                className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-[#E4E4E7]"
                              >
                                <ChampAvatar
                                  name={kc}
                                  ddKey={model.champions[kc]?.dd_key}
                                  size="xs"
                                  className="!w-4 !h-4"
                                />
                                {kc}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Evidence-Graded Draft & Macro Tells (Positive-Z Verified + Clickable Receipts!) */}
            <div className="luxury-panel rounded-xl p-5">
              <SectionHeading
                title={t(locale, "tells_heading")}
                subtitle={
                  locale === "tr"
                    ? "Lig tabanına göre z-skoru yüksek sinyaller · her k/n etiketine tıklayıp maç kanıtlarını açın."
                    : "Ranked by |z| · log(1+n) vs era league baseline · click any k/n badge to inspect official match receipts."
                }
              />
              <div className="divide-y divide-white/[0.05]">
                {focusedTeam.tells.slice(0, 8).map((tl, idx) => (
                  <div key={idx} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {tl.champion && (
                        <ChampAvatar
                          name={tl.champion}
                          ddKey={model.champions[tl.champion]?.dd_key}
                          size="xs"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#F6F5F1]">
                          {localizeTellLabel(tl.label, locale)}
                        </div>
                        <div className="font-mono text-[10.5px] text-[#8E8E99] tabular-nums">
                          {Math.round(tl.rate * 100)}% vs {t(locale, "vs_league")}{" "}
                          {Math.round(tl.league_rate * 100)}% · z={tl.z_score >= 0 ? `+${tl.z_score}` : tl.z_score} ·{" "}
                          {locale === "tr" ? "GA" : "CI"} [
                          {Math.round(tl.wilson_90[0] * 100)}–{Math.round(tl.wilson_90[1] * 100)}%]
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <EvidenceGradeBadge grade={tl.grade} locale={locale} />
                      <EvidenceReceiptPill
                        label={`${tl.k}/${tl.n}`}
                        count={tl.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            tl.label,
                            `${Math.round(tl.rate * 100)}% (${tl.k}/${tl.n}g · z=${tl.z_score >= 0 ? "+" : ""}${tl.z_score})`,
                            tl.receipt_ids,
                            tl.champion
                          )
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right 5 Cols: Real Per-Regime Coach DNA + Target-Ban Protection + 2026 2x2 Matrix + Recent Series */}
          <div className="xl:col-span-5 space-y-6">
            {/* Coaching Staff & Draft DNA */}
            <div className="luxury-panel rounded-xl p-5 space-y-4">
              <SectionHeading
                title={t(locale, "coach_dna_heading")}
                right={
                  <span className="rounded-md border border-[#D9B36C]/30 bg-[#D9B36C]/10 px-2 py-0.5 font-mono text-[10px] text-[#F0D59B]">
                    {activeRegimeInfo.verified ? t(locale, "verified_regime") : t(locale, "stage_derived_regime")}
                  </span>
                }
              />

              {/* Real Working Regime Switcher */}
              {focusedTeam.coach_dna.all_regimes.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {focusedTeam.coach_dna.all_regimes.map((rg) => (
                    <button
                      key={rg.regime_id}
                      type="button"
                      onClick={() => setSelectedRegimeId(rg.regime_id)}
                      className={`tactical-btn rounded-md border px-2.5 py-1 font-mono text-[10px] cursor-pointer ${
                        activeRegimeInfo.regime_id === rg.regime_id
                          ? "border-[#D9B36C]/55 bg-[#D9B36C]/14 text-[#F0D59B]"
                          : "border-white/[0.08] bg-[#121218] text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {rg.head_coach} · {rg.era_label} ({rg.games}g)
                    </button>
                  ))}
                </div>
              )}

              <div className="luxury-card rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#F6F5F1]">{activeRegimeInfo.head_coach}</div>
                  <div className="font-mono text-[10.5px] text-[#8E8E99]">
                    {activeRegimeInfo.era_label} · {activeRegimeInfo.wins}W–{activeRegimeInfo.games - activeRegimeInfo.wins}L ({Math.round((activeRegimeInfo.wins / Math.max(1, activeRegimeInfo.games)) * 100)}%)
                  </div>
                </div>
                {compareMode && (
                  <span className="font-mono text-[10px] text-[#7DD3FC]">
                    {locale === "tr" ? `Mavi çizgi = ${ourTeam.team_name}` : `Blue marker = ${ourTeam.team_name}`}
                  </span>
                )}
              </div>

              <div className="space-y-3">
                <CoachDnaBar
                  label={t(locale, "p1_target_ban")}
                  value={activeDnaSlice.phase1_target_ban_rate}
                  baseline={baselines.phase1_target_ban_rate}
                  compareValue={compareMode ? ourTeam.coach_dna.phase1_target_ban_rate : null}
                  locale={locale}
                />
                <CoachDnaBar
                  label={t(locale, "p1_meta_ban")}
                  value={activeDnaSlice.phase1_meta_ban_rate}
                  baseline={baselines.phase1_meta_ban_rate}
                  compareValue={compareMode ? ourTeam.coach_dna.phase1_meta_ban_rate : null}
                  locale={locale}
                />
                <CoachDnaBar
                  label={t(locale, "p2_role_pinch")}
                  value={activeDnaSlice.phase2_role_pinch_rate}
                  baseline={baselines.phase2_role_pinch_rate}
                  compareValue={compareMode ? ourTeam.coach_dna.phase2_role_pinch_rate : null}
                  locale={locale}
                />
                <CoachDnaBar
                  label={t(locale, "first_selection_pref")}
                  value={activeDnaSlice.first_selection_2026.retained_first_pick_rate}
                  compareValue={compareMode ? ourTeam.coach_dna.first_selection_2026.retained_first_pick_rate : null}
                  emptyLabel={t(locale, "no_post_loss_2026")}
                  locale={locale}
                />
                <CoachDnaBar
                  label={t(locale, "comfort_pick_share")}
                  value={activeDnaSlice.player_comfort_pick_rate}
                  baseline={baselines.player_comfort_pick_rate}
                  compareValue={compareMode ? ourTeam.coach_dna.player_comfort_pick_rate : null}
                  locale={locale}
                />
                <CoachDnaBar
                  label={t(locale, "g3_pivot_rate")}
                  value={activeDnaSlice.fearless_g3_plus.archetype_pivot_rate}
                  baseline={baselines.archetype_pivot_rate}
                  compareValue={compareMode ? ourTeam.coach_dna.fearless_g3_plus.archetype_pivot_rate : null}
                  locale={locale}
                />
              </div>
            </div>

            {/* Target-Ban Protection (True Excess vs Global OP!) */}
            <div className="luxury-panel rounded-xl p-5">
              <SectionHeading
                title={`${t(locale, "self_scout_heading")} · ${compareMode ? ourTeam.team_name : focusedTeam.team_name}`}
                subtitle={
                  locale === "tr"
                    ? "Küresel yama OP ban oranı düşülerek yalnızca gerçek oyuncu hedef banları gösterilir."
                    : "Global OP ban rate discounted — surfaces genuine target bans against active starters."
                }
              />
              <div className="space-y-2">
                {(compareMode ? ourTeam : focusedTeam).protect_our_picks.slice(0, 5).map((p) => (
                  <div
                    key={p.champion}
                    className="luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChampAvatar
                        name={p.champion}
                        ddKey={model.champions[p.champion]?.dd_key}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#F6F5F1]">
                          {p.champion}{" "}
                          <span className="font-mono text-[10.5px] text-[#8E8E99]">
                            · {p.player_name} ({roleLabel(p.role, locale)})
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-[#34D399]">
                          +{Math.round(p.excess_ban_rate * 100)}% {t(locale, "excess_vs_meta")} ·{" "}
                          {Math.round(p.player_wr * 100)}% WR ({p.player_games}g)
                        </div>
                      </div>
                    </div>
                    <EvidenceReceiptPill
                      label={`${p.banned_against_k}/${p.games_n}`}
                      count={p.receipt_ids?.length ?? 0}
                      locale={locale}
                      onClick={() => {
                        const targetTm = compareMode ? ourTeam : focusedTeam;
                        onInspectEvidence({
                          title: `${p.champion} — ${t(locale, "banned_against_rate")}`,
                          subtitle: `${p.player_name} · ${Math.round(p.ban_against_rate * 100)}% vs ${Math.round(p.global_ban_rate * 100)}% global`,
                          teamName: targetTm.team_name,
                          champion: p.champion,
                          receiptIds: p.receipt_ids ?? [],
                          gameLog: targetTm.game_log,
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* 2x2 Side x Order Matrix & Recent Series */}
            <div className="luxury-panel rounded-xl p-5 space-y-4">
              <SectionHeading title={t(locale, "side_order_matrix_heading")} />
              <div className="grid grid-cols-2 gap-2.5 font-mono">
                {(
                  [
                    ["blue_fp", locale === "tr" ? "Mavi + FP" : "Blue + FP", "text-[#7DD3FC]"],
                    ["blue_sp", locale === "tr" ? "Mavi + SP" : "Blue + SP", "text-[#7DD3FC]"],
                    ["red_fp", locale === "tr" ? "Kırmızı + FP" : "Red + FP", "text-[#FDA4AF]"],
                    ["red_sp", locale === "tr" ? "Kırmızı + SP" : "Red + SP", "text-[#FDA4AF]"],
                  ] as const
                ).map(([k, lbl, cls]) => {
                  const cell = activeExplorer.side_order_matrix[k];
                  return (
                    <div key={k} className="luxury-card rounded-lg p-3">
                      <div className="text-[10px] uppercase text-[#8E8E99]">{lbl}</div>
                      <div className={`mt-0.5 text-[18px] font-semibold ${cls}`}>
                        {cell.games > 0 ? `${Math.round(cell.wr * 100)}%` : "—"}
                      </div>
                      <div className="text-[10px] text-[#71717A]">
                        {cell.wins}W–{cell.games - cell.wins}L (n={cell.games})
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-white/[0.06]">
                <div className="mb-2 font-mono text-[10.5px] uppercase tracking-wider text-[#8E8E99]">
                  {t(locale, "recent_series_heading")}
                </div>
                <div className="space-y-1.5">
                  {activeExplorer.recent_series.slice(0, 5).map((sr, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.02] px-3 py-1.5 text-[12px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono text-[10px] text-[#71717A] mr-2">{sr.date}</span>
                        <span className="text-[#F6F5F1]">vs {sr.opponent}</span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[11px] font-semibold ${
                          sr.won_series ? "text-[#34D399]" : "text-[#FB7185]"
                        }`}
                      >
                        {sr.our_wins}–{sr.opp_wins}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 2: DRAFT FLOW & BANS ================= */}
      {subTab === "flow" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Phase 1 Bans */}
          <div className="luxury-panel rounded-xl p-5 space-y-4">
            <SectionHeading
              title={t(locale, "phase1_bans_heading")}
              subtitle={`${scenarioLabel(scenario, locale)} · n=${flow.draft_20_n} clean 20-action drafts`}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#FB7185]">
                  {t(locale, "bans_by_team")}
                </div>
                <div className="space-y-1.5">
                  {flow.ban_phase_1.bans_by.map((b) => (
                    <div
                      key={b.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" banned />
                        <span className="truncate text-[12.5px] text-[#F6F5F1]">{b.champion}</span>
                      </div>
                      <EvidenceReceiptPill
                        label={`${Math.round(b.rate * 100)}% (${b.count})`}
                        count={b.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            `${t(locale, "phase1_bans_heading")} — ${b.champion}`,
                            `${t(locale, "bans_by_team")} · ${b.count}/${flow.draft_20_n}`,
                            b.receipt_ids,
                            b.champion
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#F0D59B]">
                  {t(locale, "bans_against_team")}
                </div>
                <div className="space-y-1.5">
                  {flow.ban_phase_1.bans_against.map((b) => (
                    <div
                      key={b.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" />
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] text-[#F6F5F1]">{b.champion}</div>
                          {b.target_player && (
                            <div className="font-mono text-[9.5px] text-[#8E8E99]">{b.target_player}</div>
                          )}
                        </div>
                      </div>
                      <EvidenceReceiptPill
                        label={`${Math.round(b.rate * 100)}% (${b.count})`}
                        count={b.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            `${b.champion} — ${t(locale, "bans_against_team")}`,
                            `${b.target_player || b.role} · ${b.count}/${flow.draft_20_n}`,
                            b.receipt_ids,
                            b.champion
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Phase 1 Picks */}
          <div className="luxury-panel rounded-xl p-5 space-y-4">
            <SectionHeading title={t(locale, "phase1_picks_heading")} />
            {/* Role Share Ribbon */}
            <div className="grid grid-cols-5 gap-1.5 font-mono text-[10px]">
              {ROLES.map((r) => (
                <div key={r} className="luxury-card rounded-md px-2 py-1.5 text-center">
                  <div className="text-[#8E8E99]">{roleLabel(r, locale)}</div>
                  <div className="mt-0.5 text-[13px] font-semibold text-[#F0D59B]">
                    {Math.round((flow.pick_phase_1.opening_role_shares[r] ?? 0) * 100)}%
                  </div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
                  {t(locale, "opening_turn")}
                </div>
                <div className="space-y-1.5">
                  {flow.pick_phase_1.first_turn_picks.map((p) => (
                    <div
                      key={p.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={p.champion} ddKey={model.champions[p.champion]?.dd_key} size="xs" />
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] text-[#F6F5F1]">{p.champion}</div>
                          <div className="font-mono text-[9.5px] text-[#8E8E99]">
                            {p.player} · {p.slot_label}
                          </div>
                        </div>
                      </div>
                      <EvidenceReceiptPill
                        label={`${p.wins}–${p.games - p.wins}`}
                        count={p.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            `${p.champion} (${p.slot_label})`,
                            `${p.player} · ${Math.round(p.wr * 100)}% WR`,
                            p.receipt_ids,
                            p.champion
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                  {t(locale, "followup_turn")}
                </div>
                <div className="space-y-1.5">
                  {flow.pick_phase_1.followup_turn_picks.map((p) => (
                    <div
                      key={p.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={p.champion} ddKey={model.champions[p.champion]?.dd_key} size="xs" />
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] text-[#F6F5F1]">{p.champion}</div>
                          <div className="font-mono text-[9.5px] text-[#8E8E99]">
                            {p.player} · {p.slot_label}
                          </div>
                        </div>
                      </div>
                      <EvidenceReceiptPill
                        label={`${p.wins}–${p.games - p.wins}`}
                        count={p.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            `${p.champion} (${p.slot_label})`,
                            `${p.player} · ${Math.round(p.wr * 100)}% WR`,
                            p.receipt_ids,
                            p.champion
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Phase 2 Pinch Bans */}
          <div className="luxury-panel rounded-xl p-5 space-y-4">
            <SectionHeading title={t(locale, "phase2_bans_heading")} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#FB7185]">
                  {t(locale, "bans_by_team")}
                </div>
                <div className="space-y-1.5">
                  {flow.ban_phase_2.bans_by.map((b) => (
                    <div
                      key={b.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" banned />
                        <span className="truncate text-[12.5px] text-[#F6F5F1]">{b.champion}</span>
                      </div>
                      <EvidenceReceiptPill
                        label={`${Math.round(b.rate * 100)}% (${b.count})`}
                        count={b.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            `${t(locale, "phase2_bans_heading")} — ${b.champion}`,
                            `${b.count}/${flow.draft_20_n}`,
                            b.receipt_ids,
                            b.champion
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#F0D59B]">
                  {t(locale, "bans_against_team")}
                </div>
                <div className="space-y-1.5">
                  {flow.ban_phase_2.bans_against.map((b) => (
                    <div
                      key={b.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" />
                        <span className="truncate text-[12.5px] text-[#F6F5F1]">{b.champion}</span>
                      </div>
                      <EvidenceReceiptPill
                        label={`${Math.round(b.rate * 100)}% (${b.count})`}
                        count={b.receipt_ids?.length ?? 0}
                        locale={locale}
                        onClick={() =>
                          openReceipts(
                            `${b.champion} — P2 ${t(locale, "bans_against_team")}`,
                            `${b.count}/${flow.draft_20_n}`,
                            b.receipt_ids,
                            b.champion
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Phase 2 Closing & SP5 Counter */}
          <div className="luxury-panel rounded-xl p-5 space-y-4">
            <SectionHeading title={t(locale, "phase2_picks_heading")} />
            <div className="grid grid-cols-5 gap-1.5 font-mono text-[10px]">
              {ROLES.map((r) => (
                <div key={r} className="luxury-card rounded-md px-2 py-1.5 text-center">
                  <div className="text-[#8E8E99]">{roleLabel(r, locale)}</div>
                  <div className="mt-0.5 text-[13px] font-semibold text-[#7DD3FC]">
                    {Math.round((flow.pick_phase_2.closing_role_shares[r] ?? 0) * 100)}%
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-1.5">
              {flow.pick_phase_2.closing_picks.map((p) => (
                <div
                  key={p.champion}
                  className="luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChampAvatar name={p.champion} ddKey={model.champions[p.champion]?.dd_key} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-[#F6F5F1]">
                        {p.champion}{" "}
                        <span className="font-mono text-[10.5px] text-[#8E8E99]">
                          · {p.player} ({roleLabel(p.role, locale)})
                        </span>
                      </div>
                      {(p.sp5_count ?? 0) > 0 && (
                        <div className="font-mono text-[10px] text-[#7DD3FC]">
                          SP5 Final Counter: {p.sp5_count}×
                        </div>
                      )}
                    </div>
                  </div>
                  <EvidenceReceiptPill
                    label={`${p.wins}–${p.games - p.wins} (${Math.round(p.wr * 100)}%)`}
                    count={p.receipt_ids?.length ?? 0}
                    locale={locale}
                    onClick={() =>
                      openReceipts(
                        `${p.champion} — ${t(locale, "closing_turn")}`,
                        `${p.player} · ${p.wins}W–${p.games - p.wins}L`,
                        p.receipt_ids,
                        p.champion
                      )
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 3: PICKS & ROSTER ================= */}
      {subTab === "roster" && (
        <div className="space-y-6">
          {/* Active 5-Lane Starting Lineup */}
          <div className="luxury-panel rounded-xl p-5">
            <SectionHeading
              title={`${t(locale, "active_roster_heading")} · ${focusedTeam.team_name}`}
              subtitle={
                locale === "tr"
                  ? "Aktif sezon kadrosu · oyuncu bazlı ort. GD@14, Görüş/Dk ve aktif sezon yedek değiştiricisi."
                  : "Active-era starting 5 with per-lane GD@14, Vision/m, comfort runway, and active-split substitute swapper."
              }
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
              {ROLES.map((r) => {
                const pl = focusedLineup[r];
                const roleSubs = focusedTeam.substitutes.filter((s) => s.role === r);
                const starterOrig = focusedTeam.active_lineup[r];
                return (
                  <div key={r} className="luxury-card rounded-xl p-3.5 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
                          {roleLabel(r, locale)}
                        </div>
                        <div className="font-display text-[20px] font-semibold text-[#F6F5F1] leading-tight">
                          {pl.player_name}
                        </div>
                        <div className="font-mono text-[10.5px] text-[#8E8E99] tabular-nums">
                          {pl.wins}–{pl.games - pl.wins} ({Math.round(pl.win_rate * 100)}%)
                        </div>
                      </div>
                      <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] text-[#A1A1AA]">
                        {pl.comfort_count_ge3} {locale === "tr" ? "konfor" : "comf"}
                      </span>
                    </div>

                    {/* Player Telemetry Micro-Strip */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-white/[0.025] px-2.5 py-1.5 font-mono text-[10px] tabular-nums">
                      <div>
                        <span className="text-[#71717A]">GD@14 </span>
                        <span
                          className={
                            (pl.avg_gd14 ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                          }
                        >
                          {pl.avg_gd14 !== null
                            ? `${pl.avg_gd14 >= 0 ? "+" : ""}${pl.avg_gd14}`
                            : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A]">V/m </span>
                        <span className="text-[#7DD3FC]">
                          {pl.avg_vision_per_min !== null ? pl.avg_vision_per_min.toFixed(2) : "—"}
                        </span>
                      </div>
                    </div>

                    {/* Active Sub Swapper (Active Split Subs ONLY!) */}
                    {roleSubs.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {[starterOrig, ...roleSubs].map((cand) => (
                          <button
                            key={cand.player_id}
                            type="button"
                            onClick={() => onSwapSub(focusedSide, r, cand)}
                            className={`tactical-btn rounded px-2 py-0.5 font-mono text-[9.5px] cursor-pointer ${
                              pl.player_id === cand.player_id
                                ? "bg-[#D9B36C]/20 text-[#F0D59B] border border-[#D9B36C]/45"
                                : "bg-white/[0.03] text-[#8E8E99] border border-white/10 hover:text-white"
                            }`}
                          >
                            {cand.player_name} ({cand.games}g)
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Top Comfort Pool */}
                    <div className="space-y-1.5">
                      {pl.pool.slice(0, 6).map((pe) => (
                        <div
                          key={pe.champion}
                          className="flex items-center justify-between gap-1.5 rounded-md bg-white/[0.02] px-2 py-1"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ChampAvatar
                              name={pe.champion}
                              ddKey={model.champions[pe.champion]?.dd_key}
                              size="xs"
                            />
                            <span className="truncate text-[11.5px] text-[#E4E4E7]">{pe.champion}</span>
                            {pe.hot_streak && <Flame className="h-3 w-3 shrink-0 text-amber-300" />}
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                            {pe.games}g ·{" "}
                            <strong className={pe.raw_wr >= 0.55 ? "text-[#34D399]" : "text-[#D4D4D8]"}>
                              {Math.round(pe.raw_wr * 100)}%
                            </strong>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Strictly Separated Departed Prior-Season Roster Archive */}
            {focusedTeam.former_players.length > 0 && (
              <div className="mt-4 border-t border-white/[0.06] pt-3">
                <button
                  type="button"
                  onClick={() => setShowFormerRoster((v) => !v)}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#8E8E99] hover:text-[#F6F5F1] cursor-pointer"
                >
                  {showFormerRoster ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  {t(locale, "former_roster_heading")} ({focusedTeam.former_players.length})
                </button>
                {showFormerRoster && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {focusedTeam.former_players.map((fp) => (
                      <div
                        key={`${fp.player_id}-${fp.role}`}
                        className="rounded-lg border border-white/[0.05] bg-white/[0.015] px-3 py-2 text-[12px] opacity-80"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#D4D4D8]">{fp.player_name}</span>
                          <span className="font-mono text-[9.5px] text-[#71717A]">
                            {roleLabel(fp.role, locale)} · {fp.last_seen}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-[#8E8E99]">
                          {fp.wins}–{fp.games - fp.wins} ·{" "}
                          {fp.pool
                            .slice(0, 3)
                            .map((p) => p.champion)
                            .join(", ")}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Flex Verification Matrix + Scenario Champion Table */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <div className="xl:col-span-5 luxury-panel rounded-xl p-5">
              <SectionHeading title={t(locale, "flex_matrix_heading")} />
              <div className="space-y-2">
                {focusedTeam.flex_matrix.slice(0, 8).map((fx) => {
                  const isFake = fx.flex_type === "fake_flex";
                  return (
                    <div
                      key={fx.champion}
                      className="luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ChampAvatar name={fx.champion} ddKey={model.champions[fx.champion]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-[#F6F5F1]">{fx.champion}</div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {Object.entries(fx.role_counts)
                              .map(([rl, cnt]) => `${roleLabel(rl, locale)} ${cnt}`)
                              .join(" / ")}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[9.5px] uppercase ${
                          isFake
                            ? "border-[#E5485E]/35 bg-[#E5485E]/10 text-[#FDA4AF]"
                            : "border-[#10B981]/35 bg-[#10B981]/10 text-[#6EE7B7]"
                        }`}
                      >
                        {isFake
                          ? t(locale, "fake_flex_label")
                          : fx.flex_type === "verified_roster_flex"
                            ? t(locale, "verified_flex_label")
                            : t(locale, "surprise_flex_label")}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="xl:col-span-7 luxury-panel rounded-xl p-5 overflow-x-auto">
              <SectionHeading
                title={`${locale === "tr" ? "Şampiyon Seçim Tablosu" : "Champion Pick & GD@14 Table"} (${scenarioLabel(scenario, locale)})`}
              />
              <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                  <tr>
                    <th className="py-2 pr-2">{locale === "tr" ? "Şampiyon" : "Champion"}</th>
                    <th className="py-2 px-2">{locale === "tr" ? "Oyuncu" : "Player"}</th>
                    <th className="py-2 px-2">W–L</th>
                    <th className="py-2 px-2">GD@14</th>
                    <th className="py-2 px-2">P1 / P2</th>
                    <th className="py-2 pl-2 text-right">{locale === "tr" ? "Kanıt" : "Proof"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {scenSlice.champion_picks.map((row) => (
                    <tr key={row.champion} className="hover:bg-white/[0.02]">
                      <td className="py-2 pr-2">
                        <div className="flex items-center gap-2">
                          <ChampAvatar name={row.champion} ddKey={model.champions[row.champion]?.dd_key} size="xs" />
                          <span className="font-sans text-[12.5px] font-medium text-[#F6F5F1]">{row.champion}</span>
                        </div>
                      </td>
                      <td className="py-2 px-2 text-[#A1A1AA]">
                        {row.player} <span className="text-[#71717A]">({roleLabel(row.role, locale)})</span>
                      </td>
                      <td className="py-2 px-2">
                        <span className={row.wr >= 0.55 ? "text-[#34D399]" : row.wr < 0.45 ? "text-[#FB7185]" : "text-[#F6F5F1]"}>
                          {row.wins}–{row.picks - row.wins} ({Math.round(row.wr * 100)}%)
                        </span>
                      </td>
                      <td className="py-2 px-2">
                        {row.avg_gd14 !== null ? (
                          <span className={row.avg_gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                            {row.avg_gd14 >= 0 ? "+" : ""}
                            {row.avg_gd14}g
                          </span>
                        ) : (
                          <span className="text-[#71717A]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-[#A1A1AA]">
                        {row.blind_p1} / {row.counter_p2}
                      </td>
                      <td className="py-2 pl-2 text-right">
                        <EvidenceReceiptPill
                          label={`${row.picks}g`}
                          count={row.receipt_ids?.length ?? 0}
                          locale={locale}
                          onClick={() =>
                            openReceipts(
                              `${row.champion} · ${row.player}`,
                              `${row.wins}W–${row.picks - row.wins}L · ${scenarioLabel(scenario, locale)}`,
                              row.receipt_ids,
                              row.champion
                            )
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 4: COMPS & 2V2 DUOS ================= */}
      {subTab === "comps" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Archetype Win Rate Recharts Visual */}
            <div className="lg:col-span-5 luxury-panel rounded-xl p-5">
              <SectionHeading title={t(locale, "archetype_dist_heading")} />
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={archetypeChartData} layout="vertical" margin={{ left: 8, right: 20, top: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} tick={{ fill: "#8E8E99", fontSize: 10.5 }} tickFormatter={(v) => `${v}%`} />
                    <YAxis type="category" dataKey="name" width={115} tick={{ fill: "#E4E4E7", fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#121218",
                        border: "1px solid rgba(255,255,255,0.12)",
                        borderRadius: "8px",
                        fontSize: "12px",
                      }}
                      formatter={(val, _nm, props) => [`${val}% (${props?.payload?.games ?? 0}g)`, "WR"]}
                    />
                    <Bar dataKey="wr" radius={[0, 5, 5, 0]} barSize={20}>
                      {archetypeChartData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.wr >= 55 ? "#D9B36C" : entry.wr < 45 ? "#E5485E" : "#38BDF8"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 2v2 Mid+Jungle & Bot+Support Cores */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(
                [
                  [t(locale, "mid_jungle_duos"), scenSlice.compositions.duos_mid_jungle],
                  [t(locale, "bot_support_duos"), scenSlice.compositions.duos_bot_support],
                ] as const
              ).map(([heading, rows]) => (
                <div key={heading} className="luxury-panel rounded-xl p-5">
                  <SectionHeading title={heading} />
                  {rows.length === 0 ? (
                    <p className="text-[12px] text-[#71717A]">
                      {locale === "tr" ? "Bu senaryoda 2+ maçlık ikili yok." : "No 2+ game duos in this scenario."}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {rows.map((d, i) => (
                        <div key={i} className="luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="flex -space-x-1.5">
                              <ChampAvatar name={d.champ_a} ddKey={model.champions[d.champ_a]?.dd_key} size="xs" />
                              <ChampAvatar name={d.champ_b} ddKey={model.champions[d.champ_b]?.dd_key} size="xs" />
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-[12.5px] font-medium text-[#F6F5F1]">
                                {d.champ_a} + {d.champ_b}
                              </div>
                              <div className="font-mono text-[9.5px] text-[#8E8E99]">
                                {d.player_a} / {d.player_b}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-[#F0D59B]">
                            {d.wins}–{d.games - d.wins} ({Math.round(d.wr * 100)}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Signature 5-Champion Stage Drafts */}
          <div className="luxury-panel rounded-xl p-5">
            <SectionHeading title={t(locale, "signature_comps_heading")} />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {activeExplorer.signature_comps.map((sc, idx) => (
                <div key={idx} className="luxury-card rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          sc.won ? "bg-[#10B981]/18 text-[#34D399]" : "bg-[#E5485E]/15 text-[#FB7185]"
                        }`}
                      >
                        {sc.won ? "W" : "L"}
                      </span>
                      <span className="text-[12.5px] font-medium text-[#F6F5F1]">vs {sc.opponent}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <SideBadge side={sc.side} locale={locale} />
                      <OrderBadge isFp={sc.is_fp} />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    {ROLES.map((r) => {
                      const cn = sc.lineup[r];
                      return (
                        <div key={r} className="flex flex-col items-center gap-1 min-w-0">
                          <ChampAvatar name={cn} ddKey={model.champions[cn]?.dd_key} size="sm" />
                          <span className="max-w-[54px] truncate font-mono text-[9px] text-[#A1A1AA]">{cn}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-[10px] text-[#8E8E99]">
                    <ArchetypeBadge arch={sc.archetype} locale={locale} />
                    <span>
                      {sc.gd14 !== null ? `GD@14 ${sc.gd14 >= 0 ? "+" : ""}${sc.gd14}g · ` : ""}v{sc.patch}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 5: RIFT MACRO (0-14M) ================= */}
      {subTab === "macro" && (
        <div className="space-y-4">
          <Season16TimerStrip locale={locale} />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Synchronized RiftMacroMap */}
            <div className="lg:col-span-5 luxury-panel rounded-xl p-5">
              <SectionHeading
                title={t(locale, "rift_macro_heading")}
                subtitle={`${focusedTeam.team_name} · ${scenarioLabel(scenario, locale)} (n=${summ.games})`}
              />
              <RiftMacroMap
                teamName={focusedTeam.team_name}
                macro={focusedTeam.macro}
                scenarioSummary={summ}
                scenarioLabel={scenarioLabel(scenario, locale)}
                locale={locale}
              />
            </div>

            {/* Right 7 Cols: Plate Shares, First Gank, Tournament Drift & Jungler Plan Reads */}
            <div className="lg:col-span-7 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="luxury-panel rounded-xl p-5 space-y-3">
                  <SectionHeading
                    title={t(locale, "plate_distribution")}
                    subtitle={`n=${summ.plates_total_n} outer plates (<=14m)`}
                  />
                  {(["top", "mid", "bot"] as const).map((ln) => (
                    <CoachDnaBar
                      key={ln}
                      label={roleLabel(ln, locale)}
                      value={summ.plate_shares[ln]}
                      locale={locale}
                    />
                  ))}
                </div>

                <div className="luxury-panel rounded-xl p-5 space-y-3">
                  <SectionHeading
                    title={t(locale, "first_gank_distribution")}
                    subtitle={
                      summ.first_gank_n >= 2
                        ? `n=${summ.first_gank_n} assist/spatial ganks`
                        : t(locale, "insufficient_gank_data")
                    }
                  />
                  {(["top", "mid", "bot"] as const).map((ln) => (
                    <CoachDnaBar
                      key={ln}
                      label={roleLabel(ln, locale)}
                      value={summ.first_gank_n >= 2 ? summ.first_gank_shares[ln] : null}
                      baseline={baselines[`gank_${ln}`]}
                      emptyLabel="—"
                      locale={locale}
                    />
                  ))}
                </div>
              </div>

              {/* Jungler-Conditioned Plan Reads */}
              <div className="luxury-panel rounded-xl p-5">
                <SectionHeading
                  title={locale === "tr" ? "Ormancı Şampiyonuna Göre Erken Oyun Planı" : "Jungler-Conditioned Early Plan Reads"}
                  subtitle={
                    locale === "tr"
                      ? "En az 2 gank verisi olmayan ormancılarda sahte koridor tahmini gösterilmez."
                      : "Empirical Bayes conditioned on jungler lock; displays honest 'insufficient sample' when ganks < 2."
                  }
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {Object.entries(focusedTeam.macro.jungler_plan_reads)
                    .sort((a, b) => b[1].games - a[1].games)
                    .slice(0, 6)
                    .map(([jChamp, jInfo]) => (
                      <div key={jChamp} className="luxury-card flex items-center justify-between gap-2 rounded-lg p-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ChampAvatar name={jChamp} ddKey={model.champions[jChamp]?.dd_key} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold text-[#F6F5F1]">
                              {jChamp} <span className="font-mono text-[10px] text-[#8E8E99]">({jInfo.games}g)</span>
                            </div>
                            <div className="font-mono text-[10px] text-[#A1A1AA]">
                              Top Start {Math.round(jInfo.start_top_prob * 100)}% · Grubs {Math.round(jInfo.first_grubs_prob * 100)}%
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[#F0D59B]">
                          {jInfo.primary_gank_lane
                            ? `1st: ${roleLabel(jInfo.primary_gank_lane, locale)}`
                            : t(locale, "insufficient_gank_data")}
                        </span>
                      </div>
                    ))}
                </div>
              </div>

              {/* Active Tournament Drift */}
              <div className="luxury-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
                    <Sparkles className="h-3.5 w-3.5" />
                    {t(locale, "tournament_calib_heading")}
                  </div>
                  <div className="mt-0.5 text-[14px] font-semibold text-[#F6F5F1]">
                    {focusedTeam.macro.tournament_calibration.active_event || "Active Split"} (
                    {focusedTeam.macro.tournament_calibration.event_games}g)
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
                  <span className="luxury-card rounded-lg px-3 py-1.5">
                    WR{" "}
                    <strong className="text-[#F0D59B]">
                      {Math.round(focusedTeam.macro.tournament_calibration.event_win_rate * 100)}%
                    </strong>
                  </span>
                  <span className="luxury-card rounded-lg px-3 py-1.5">
                    Grubs Δ{" "}
                    <strong
                      className={
                        focusedTeam.macro.tournament_calibration.grubs_drift >= 0
                          ? "text-[#34D399]"
                          : "text-[#FB7185]"
                      }
                    >
                      {focusedTeam.macro.tournament_calibration.grubs_drift >= 0 ? "+" : ""}
                      {Math.round(focusedTeam.macro.tournament_calibration.grubs_drift * 100)}pp
                    </strong>
                  </span>
                  <span className="luxury-card rounded-lg px-3 py-1.5">
                    Dragon Δ{" "}
                    <strong
                      className={
                        focusedTeam.macro.tournament_calibration.dragon_drift >= 0
                          ? "text-[#34D399]"
                          : "text-[#FB7185]"
                      }
                    >
                      {focusedTeam.macro.tournament_calibration.dragon_drift >= 0 ? "+" : ""}
                      {Math.round(focusedTeam.macro.tournament_calibration.dragon_drift * 100)}pp
                    </strong>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
