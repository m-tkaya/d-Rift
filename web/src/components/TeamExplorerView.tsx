"use client";

import React, { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowRight,
  Compass,
  Crosshair,
  Flame,
  GitBranch,
  Layers,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Swords,
  Trophy,
  Users,
} from "lucide-react";
import { ROLES } from "@/lib/draft-engine";
import { t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  FearlessBurnRecord,
  Locale,
  PlayerProfile,
  Role,
  ScenarioKey,
  TeamDossier,
} from "@/lib/types";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { RiftMacroMap } from "./RiftMacroMap";
import { EvidenceMeter, MapSideBadge, PickOrderBadge, RoleGlyph, TeamCrest } from "./TacticalPrimitives";

type ExplorerSubTab = "overview" | "flow" | "picks" | "bans" | "comps" | "macro";

const ARCHETYPE_SHORT: Record<string, string> = {
  dive: "Dive",
  front_to_back: "Front2Back",
  skirmish: "Skirmish",
  poke_siege: "Poke/Siege",
  pick_catch: "Pick/Catch",
  split_131: "1-3-1 Split",
};

const ARCHETYPE_LABELS: Record<string, string> = {
  dive: "Hard Dive & Engage",
  front_to_back: "Front-to-Back Teamfight",
  skirmish: "Early Skirmish & Tempo",
  poke_siege: "Poke & Range Siege",
  pick_catch: "Pick & Fog Catch",
  split_131: "1-3-1 Side-Lane Split",
};

interface TeamExplorerViewProps {
  locale: Locale;
  selectedTeam: TeamDossier;
  allTeams: TeamDossier[];
  onSelectTeam: (teamId: string) => void;
  lineup: Record<Role, PlayerProfile>;
  onSwapSub: (role: Role, playerId: string) => void;
  leagueBaselines: Record<string, number>;
  burnedFearless: FearlessBurnRecord[];
  model: DraftModelBundle;
  onGoMatchupPrep: () => void;
  onGoDraftSimulator: () => void;
}

export function TeamExplorerView({
  locale,
  selectedTeam,
  allTeams,
  onSelectTeam,
  lineup,
  onSwapSub,
  leagueBaselines,
  burnedFearless,
  model,
  onGoMatchupPrep,
  onGoDraftSimulator,
}: TeamExplorerViewProps) {
  const [regionFilter, setRegionFilter] = useState<string>("ALL");
  const [teamQuery, setTeamQuery] = useState<string>("");
  const [directoryExpanded, setDirectoryExpanded] = useState<boolean>(false);
  const [scenario, setScenario] = useState<ScenarioKey>("all");
  const [subTab, setSubTab] = useState<ExplorerSubTab>("overview");
  const [pickRoleFilter, setPickRoleFilter] = useState<Role | "all">("all");
  const [pickSortBy, setPickSortBy] = useState<"picks" | "wr" | "blind" | "counter">("picks");
  const [selectedJungler, setSelectedJungler] = useState<string>("ALL");

  const exp = selectedTeam.explorer;
  const activeSlice = exp?.scenarios[scenario] ?? exp?.scenarios.all;

  // Region list
  const regions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tm of allTeams) {
      const reg = tm.explorer?.region ?? "International";
      counts.set(reg, (counts.get(reg) ?? 0) + 1);
    }
    return ["ALL", ...Array.from(counts.keys())];
  }, [allTeams]);

  const filteredDirectoryTeams = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    return allTeams.filter((tm) => {
      const reg = tm.explorer?.region ?? "International";
      if (regionFilter !== "ALL" && reg !== regionFilter) return false;
      if (
        q &&
        !tm.team_name.toLowerCase().includes(q) &&
        !tm.coach_dna.active_regime.head_coach.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allTeams, regionFilter, teamQuery]);

  // Signature hero splash champion for subtle team banner art
  const heroChamp = useMemo(() => {
    const topPick =
      exp?.scenarios.all.champion_picks[0]?.champion ??
      selectedTeam.first_pick_favorites[0]?.champion ??
      "Azir";
    return topPick;
  }, [exp, selectedTeam]);

  const scenarioOptions: Array<{ key: ScenarioKey; label: string; count: number }> = [
    { key: "all", label: t(locale, "scen_all"), count: exp?.scenarios.all.summary.games ?? selectedTeam.macro.games },
    { key: "blue", label: t(locale, "scen_blue"), count: exp?.scenarios.blue.summary.games ?? selectedTeam.macro.blue_side.games },
    { key: "red", label: t(locale, "scen_red"), count: exp?.scenarios.red.summary.games ?? selectedTeam.macro.red_side.games },
    { key: "first_pick", label: t(locale, "scen_fp"), count: exp?.scenarios.first_pick.summary.games ?? selectedTeam.macro.first_pick_order.games },
    { key: "second_pick", label: t(locale, "scen_sp"), count: exp?.scenarios.second_pick.summary.games ?? selectedTeam.macro.second_pick_order.games },
    { key: "red_fp", label: t(locale, "scen_red_fp"), count: exp?.scenarios.red_fp.summary.games ?? 0 },
    { key: "fearless_g3_plus", label: t(locale, "scen_fearless"), count: exp?.scenarios.fearless_g3_plus.summary.games ?? 0 },
  ];

  const subTabs: Array<{ id: ExplorerSubTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: "overview", label: t(locale, "exp_tab_overview"), Icon: Compass },
    { id: "flow", label: t(locale, "exp_tab_flow"), Icon: GitBranch },
    { id: "picks", label: t(locale, "exp_tab_picks"), Icon: Users },
    { id: "bans", label: t(locale, "exp_tab_bans"), Icon: ShieldAlert },
    { id: "comps", label: t(locale, "exp_tab_comps"), Icon: Layers },
    { id: "macro", label: t(locale, "exp_tab_macro"), Icon: Activity },
  ];

  // Coach DNA Radar Data (Recharts)
  const dna = selectedTeam.coach_dna;
  const radarData = useMemo(
    () => [
      {
        metric: "Target Ban",
        team: Math.round(dna.phase1_target_ban_rate * 100),
        league: Math.round((leagueBaselines.phase1_target_ban_rate ?? 0.48) * 100),
      },
      {
        metric: "Patch OP Ban",
        team: Math.round(dna.phase1_meta_ban_rate * 100),
        league: Math.round((leagueBaselines.phase1_meta_ban_rate ?? 0.42) * 100),
      },
      {
        metric: "P2 Role Pinch",
        team: Math.round(dna.phase2_role_pinch_rate * 100),
        league: 68,
      },
      {
        metric: "Retain 1st Pick",
        team: Math.round(dna.first_selection_2026.retained_first_pick_rate * 100),
        league: 56,
      },
      {
        metric: "Player Comfort",
        team: Math.round(dna.player_comfort_pick_rate * 100),
        league: 52,
      },
      {
        metric: "G3–5 Pivot",
        team: Math.round(dna.fearless_g3_plus.archetype_pivot_rate * 100),
        league: 58,
      },
    ],
    [dna, leagueBaselines]
  );

  // Filtered & Sorted Champion Picks Table
  const sortedChampPicks = useMemo(() => {
    const rows = [...(activeSlice?.champion_picks ?? [])].filter((r) =>
      pickRoleFilter === "all" ? true : r.role === pickRoleFilter
    );
    rows.sort((a, b) => {
      if (pickSortBy === "wr") return b.wr - a.wr || b.picks - a.picks;
      if (pickSortBy === "blind") return b.blind_p1 - a.blind_p1 || b.picks - a.picks;
      if (pickSortBy === "counter") return b.counter_p2 - a.counter_p2 || b.picks - a.picks;
      return b.picks - a.picks || b.wr - a.wr;
    });
    return rows;
  }, [activeSlice, pickRoleFilter, pickSortBy]);

  // Composition chart data
  const compChartData = useMemo(
    () =>
      (activeSlice?.compositions.archetypes ?? []).map((a) => ({
        name: ARCHETYPE_SHORT[a.archetype] ?? a.archetype,
        fullLabel: ARCHETYPE_LABELS[a.archetype] ?? a.archetype,
        sharePct: Math.round(a.share * 100),
        wrPct: Math.round(a.wr * 100),
        games: a.games,
      })),
    [activeSlice]
  );

  const burnedMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of burnedFearless) m.set(b.champion, b.gameNumber);
    return m;
  }, [burnedFearless]);

  const sum = activeSlice?.summary;
  const durMin = Math.floor((sum?.avg_duration_sec ?? selectedTeam.macro.avg_duration_sec) / 60);
  const durSec = String((sum?.avg_duration_sec ?? selectedTeam.macro.avg_duration_sec) % 60).padStart(2, "0");

  // Jungler Plan Read selection
  const junglerEntries = Object.entries(selectedTeam.macro.jungler_plan_reads).sort(
    (a, b) => b[1].games - a[1].games
  );
  const activeJglRead =
    selectedJungler !== "ALL" ? selectedTeam.macro.jungler_plan_reads[selectedJungler] : undefined;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Pro League & Team Quick-Directory Strip (Zero Hardcoded Opponent!) */}
      <section className="tactical-panel rounded-[10px] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Region Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {regions.map((reg) => {
              const active = regionFilter === reg;
              return (
                <button
                  key={reg}
                  type="button"
                  onClick={() => setRegionFilter(reg)}
                  className={`tactical-btn rounded-[6px] border px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer ${
                    active
                      ? "border-[#D4A853]/60 bg-[#D4A853]/16 text-[#F3D58D]"
                      : "border-white/10 bg-[#14141A] text-[#A1A1AA] hover:text-[#F5F4F0]"
                  }`}
                >
                  {reg === "ALL"
                    ? locale === "tr"
                      ? `Tüm Takımlar (${allTeams.length})`
                      : `All Pro Teams (${allTeams.length})`
                    : reg}
                </button>
              );
            })}
          </div>

          {/* Search + Expand Directory */}
          <div className="flex items-center gap-2">
            <div className="relative w-[210px] sm:w-[250px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
              <input
                type="text"
                value={teamQuery}
                onChange={(e) => {
                  setTeamQuery(e.target.value);
                  if (e.target.value.trim()) setDirectoryExpanded(true);
                }}
                placeholder={t(locale, "search_teams")}
                className="w-full rounded-[6px] border border-white/10 bg-[#0C0C10] py-1.5 pl-8 pr-2.5 text-[12px] text-[#F5F4F0] placeholder-[#71717A] focus:border-[#D4A853] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setDirectoryExpanded((v) => !v)}
              className="tactical-btn rounded-[6px] border border-white/10 bg-[#15151C] px-2.5 py-1.5 font-mono text-[11px] text-[#D4D4D8] hover:border-[#D4A853]/50 cursor-pointer"
            >
              {directoryExpanded
                ? locale === "tr"
                  ? "Daralt"
                  : "Compact Strip"
                : locale === "tr"
                ? `Tümünü Gör (${filteredDirectoryTeams.length})`
                : `View All (${filteredDirectoryTeams.length})`}
            </button>
          </div>
        </div>

        {/* Team Cards Strip / Grid */}
        <div
          className={`mt-3 ${
            directoryExpanded
              ? "grid max-h-[260px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
              : "flex gap-2 overflow-x-auto pb-1"
          }`}
        >
          {(directoryExpanded ? filteredDirectoryTeams : filteredDirectoryTeams.slice(0, 12)).map(
            (tm) => {
              const isSel = tm.team_id === selectedTeam.team_id;
              return (
                <button
                  key={tm.team_id}
                  type="button"
                  onClick={() => {
                    onSelectTeam(tm.team_id);
                    setSelectedJungler("ALL");
                  }}
                  className={`tactical-btn flex shrink-0 items-center gap-2.5 rounded-[7px] border px-3 py-2 text-left cursor-pointer ${
                    directoryExpanded ? "w-full" : "min-w-[185px]"
                  } ${
                    isSel
                      ? "border-[#D4A853]/70 bg-[#1D1912] shadow-[inset_0_1px_0_rgba(240,203,120,0.2)]"
                      : "border-white/8 bg-[#131318] hover:border-white/20 hover:bg-[#191920]"
                  }`}
                >
                  <TeamCrest teamName={tm.team_name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate font-display text-[15px] font-bold tracking-wide ${
                        isSel ? "text-[#F3D58D]" : "text-[#F5F4F0]"
                      }`}
                    >
                      {tm.team_name}
                    </div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-[#8E8E99] tabular-nums">
                      <span className="truncate">{tm.explorer?.region ?? "Pro"}</span>
                      <span>{Math.round(tm.base_win_rate * 100)}% WR</span>
                    </div>
                  </div>
                </button>
              );
            }
          )}
        </div>
      </section>

      {/* 2. Selected Team Prestige Hero Banner */}
      <section className="tactical-panel relative overflow-hidden rounded-[12px] p-5">
        <ChampSplashBackdrop
          name={heroChamp}
          ddKey={model.champions[heroChamp]?.dd_key}
          align="right"
        />

        <div className="relative z-10 flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="flex items-start gap-4 sm:items-center">
            <TeamCrest teamName={selectedTeam.team_name} size="xl" />
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-[32px] font-bold uppercase leading-none tracking-wide text-white">
                  {selectedTeam.team_name}
                </h1>
                <span className="rounded-[4px] border border-[#D4A853]/45 bg-[#D4A853]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F3D58D]">
                  {exp?.region ?? "Pro League"}
                </span>
                <span className="rounded-[4px] border border-white/15 bg-black/40 px-2 py-0.5 font-mono text-[11px] text-[#E4E4E7] tabular-nums">
                  Elo {Math.round(selectedTeam.elo)} · {selectedTeam.macro.wins}W–
                  {selectedTeam.macro.games - selectedTeam.macro.wins}L (
                  {Math.round(
                    (selectedTeam.macro.wins / Math.max(1, selectedTeam.macro.games)) * 100
                  )}
                  %)
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-[#D4D4D8]">
                <span>
                  {locale === "tr" ? "Koç Ekibi:" : "Coaching Staff:"}{" "}
                  <strong className="text-[#F3D58D]">{dna.active_regime.head_coach}</strong>
                  {dna.active_regime.assistants.length > 0 && (
                    <span className="text-[#A1A1AA]">
                      {" "}
                      · {dna.active_regime.assistants.join(", ")}
                    </span>
                  )}
                </span>
                <span className="text-white/20">|</span>
                <span className="font-mono text-[11.5px] text-[#A1A1AA]">
                  {dna.active_regime.era_label}
                </span>
              </div>

              {/* Active 5-Player Roster Chips */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {ROLES.map((r) => {
                  const pl = lineup[r];
                  const sigChamp = pl?.pool[0]?.champion;
                  return (
                    <div
                      key={r}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/12 bg-black/55 px-2.5 py-1 backdrop-blur-xs"
                    >
                      <RoleGlyph role={r} className="h-3.5 w-3.5 text-[#D4A853]" />
                      <span className="text-[12.5px] font-semibold text-white">
                        {pl?.player_name}
                      </span>
                      {sigChamp && (
                        <ChampAvatar
                          name={sigChamp}
                          ddKey={model.champions[sigChamp]?.dd_key}
                          size="xs"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Quick Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onGoMatchupPrep}
              className="tactical-btn inline-flex items-center gap-2 rounded-[7px] border border-white/18 bg-[#181820]/90 px-4 py-2.5 text-[13px] font-semibold text-[#F5F4F0] hover:border-[#D4A853]/60 cursor-pointer"
            >
              <Swords className="h-4 w-4 text-[#D4A853]" />
              <span>{t(locale, "prep_vs_team")}</span>
            </button>
            <button
              type="button"
              onClick={onGoDraftSimulator}
              className="tactical-btn inline-flex items-center gap-2 rounded-[7px] border border-[#D4A853]/70 bg-gradient-to-b from-[#E0B55E] to-[#B98B32] px-4 py-2.5 text-[13px] font-bold text-[#110E08] shadow-[0_6px_20px_rgba(212,168,83,0.28)] hover:brightness-105 cursor-pointer"
            >
              <span>{t(locale, "simulate_in_cockpit")}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 3. Global 7-Scenario Filter Bar (Blue / Red / 1st Pick / 2nd Pick / Red+FP 2026 / Fearless G3-5) */}
      <div className="flex flex-col gap-3 rounded-[10px] border border-white/10 bg-[#111116] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#D4A853]">
            Scenario &amp; Side / Pick-Order Filter:
          </span>
          <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
            Showing {sum?.games ?? 0} pro stage games · {sum?.wins ?? 0}W–
            {(sum?.games ?? 0) - (sum?.wins ?? 0)}L ({Math.round((sum?.wr ?? 0) * 100)}% WR)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {scenarioOptions.map((sc) => {
            const active = scenario === sc.key;
            return (
              <button
                key={sc.key}
                type="button"
                disabled={sc.count === 0}
                onClick={() => setScenario(sc.key)}
                className={`relative rounded-[6px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                  active ? "text-[#120F09]" : "text-[#D4D4D8] hover:text-white bg-[#181820]"
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="active-scenario-pill"
                    transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
                    className="absolute inset-0 rounded-[6px] bg-gradient-to-r from-[#E5BC68] to-[#C89B3C]"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <span>{sc.label}</span>
                  <span
                    className={`rounded-[4px] px-1.5 py-[0.5px] font-mono text-[10.5px] tabular-nums ${
                      active ? "bg-black/20 text-[#120F09] font-bold" : "bg-black/35 text-[#A1A1AA]"
                    }`}
                  >
                    {sc.count}g
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* 6 Focused Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-1 border-t border-white/8 pt-2.5">
          {subTabs.map(({ id, label, Icon }) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`relative inline-flex items-center gap-1.5 rounded-[6px] px-3.5 py-2 text-[13px] font-semibold transition-colors cursor-pointer ${
                  active ? "text-[#F3D58D]" : "text-[#A1A1AA] hover:text-[#F5F4F0]"
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="explorer-subtab-indicator"
                    transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
                    className="absolute inset-0 rounded-[6px] border border-[#D4A853]/45 bg-[#1E1A12]"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* =====================================================================
          SUB-TAB 1: OVERVIEW & GAME STATS
         ===================================================================== */}
      {subTab === "overview" && sum && (
        <motion.div
          key={`overview-${scenario}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="flex flex-col gap-5"
        >
          {/* 6 KPI Stat Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              [
                "Win Rate",
                `${Math.round(sum.wr * 100)}%`,
                `${sum.wins}W – ${sum.games - sum.wins}L`,
                sum.wr >= 0.55 ? "text-[#34D399]" : "text-[#F5F4F0]",
              ],
              ["Avg Duration", `${durMin}:${durSec}`, `${sum.games} stage games`, "text-[#F5F4F0]"],
              [
                "First Blood",
                `${Math.round(sum.first_blood_rate * 100)}%`,
                `League ${Math.round((leagueBaselines.first_blood ?? 0.5) * 100)}%`,
                "text-[#FDA4AF]",
              ],
              [
                "First Voidgrubs",
                `${Math.round(sum.first_grubs_rate * 100)}%`,
                "5:00–8:00 river control",
                "text-[#F3D58D]",
              ],
              [
                "First Dragon",
                `${Math.round(sum.first_dragon_rate * 100)}%`,
                "Early bot-river prio",
                "text-[#34D399]",
              ],
              [
                "Herald / Baron",
                `${Math.round(sum.herald_rate * 100)}% / ${Math.round(sum.baron_rate * 100)}%`,
                `Lane-Swap ${Math.round(sum.lane_swap_rate * 100)}%`,
                "text-[#E4E4E7]",
              ],
            ].map(([title, big, sub, color]) => (
              <div key={String(title)} className="tactical-panel rounded-[9px] p-3.5">
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#A1A1AA]">
                  {title}
                </div>
                <div
                  className={`mt-1 font-display text-[28px] font-bold leading-none tabular-nums ${color}`}
                >
                  {big}
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-[#71717A] tabular-nums">{sub}</div>
              </div>
            ))}
          </div>

          {/* Middle Split: Recharts 6-Axis Coach DNA Radar + 2026 Side x Order Matrix & Series Progression */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Recharts Coach DNA Radar (5 cols) */}
            <section className="tactical-panel flex flex-col rounded-[10px] p-4 xl:col-span-5">
              <div className="flex items-center justify-between gap-2 border-b border-white/8 pb-3">
                <div>
                  <h2 className="font-display text-[20px] font-bold uppercase tracking-wide text-white">
                    {t(locale, "coach_dna_heading")}
                  </h2>
                  <div className="text-[12px] text-[#A1A1AA]">
                    <strong className="text-[#F3D58D]">{dna.active_regime.head_coach}</strong> vs Pro
                    League Baseline ({dna.sample_games}g)
                  </div>
                </div>
                <span className="rounded-[4px] border border-[#10B981]/40 bg-[#10B981]/12 px-2 py-0.5 font-mono text-[10.5px] text-[#6EE7B7]">
                  {dna.active_regime.verified ? "Verified Staff" : "Split Profile"}
                </span>
              </div>

              <div className="mt-2 h-[265px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart cx="50%" cy="50%" outerRadius="73%" data={radarData}>
                    <PolarGrid stroke="rgba(255,255,255,0.12)" />
                    <PolarAngleAxis
                      dataKey="metric"
                      tick={{ fill: "#D4D4D8", fontSize: 11, fontFamily: "var(--font-mono)" }}
                    />
                    <Radar
                      name="Pro League Avg"
                      dataKey="league"
                      stroke="#71717A"
                      fill="#71717A"
                      fillOpacity={0.18}
                    />
                    <Radar
                      name={selectedTeam.team_name}
                      dataKey="team"
                      stroke="#E5BC68"
                      strokeWidth={2}
                      fill="#D4A853"
                      fillOpacity={0.35}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#121217",
                        borderColor: "rgba(212,168,83,0.4)",
                        borderRadius: "6px",
                        fontSize: "12px",
                      }}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-auto grid grid-cols-2 gap-3 border-t border-white/8 pt-3 text-[12px]">
                <div>
                  <div className="text-[#A1A1AA]">{t(locale, "early_blind_sword")}</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#F5F4F0]">
                    {[...ROLES]
                      .sort(
                        (a, b) =>
                          (dna.early_blind_role_shares[b] ?? 0) -
                          (dna.early_blind_role_shares[a] ?? 0)
                      )
                      .slice(0, 2)
                      .map(
                        (r) =>
                          `${r.toUpperCase()} ${Math.round(
                            (dna.early_blind_role_shares[r] ?? 0) * 100
                          )}%`
                      )
                      .join(" · ")}
                  </div>
                </div>
                <div>
                  <div className="text-[#A1A1AA]">{t(locale, "final_counter_slot")}</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#F3D58D]">
                    {[...ROLES]
                      .sort(
                        (a, b) =>
                          (dna.counter_pick_role_shares[b] ?? 0) -
                          (dna.counter_pick_role_shares[a] ?? 0)
                      )
                      .slice(0, 2)
                      .map(
                        (r) =>
                          `${r.toUpperCase()} ${Math.round(
                            (dna.counter_pick_role_shares[r] ?? 0) * 100
                          )}%`
                      )
                      .join(" · ")}
                  </div>
                </div>
              </div>
            </section>

            {/* Right 7 Cols: 2026 Side x Pick-Order 2x2 Matrix + Series Game 1->2->3+ & Recent Series */}
            <section className="flex flex-col gap-4 xl:col-span-7">
              {/* 2x2 Side x Order Matrix */}
              <div className="tactical-panel rounded-[10px] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-[19px] font-bold uppercase tracking-wide text-white">
                    2026 Side × Draft Priority Win-Rate Matrix
                  </h3>
                  <span className="font-mono text-[11px] text-[#A1A1AA]">
                    Click any scenario filter above to inspect its full draft tree
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      ["blue_fp", "Blue Side + 1st Pick (FP)", "blue", true],
                      ["blue_sp", "Blue Side + 2nd Pick (SP Counter)", "blue", false],
                      ["red_fp", "Red Side + 1st Pick (2026 First Selection)", "red", true],
                      ["red_sp", "Red Side + 2nd Pick (SP5 Counter)", "red", false],
                    ] as const
                  ).map(([mKey, title, side, isFp]) => {
                    const cell = exp?.side_order_matrix[mKey] ?? { games: 0, wins: 0, wr: 0 };
                    const wrPct = Math.round(cell.wr * 100);
                    return (
                      <div
                        key={mKey}
                        className="rounded-[8px] border border-white/8 bg-[#15151B] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <MapSideBadge side={side} locale={locale} />
                            <PickOrderBadge isFirstPick={isFp} locale={locale} />
                          </div>
                          <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                            {cell.wins}W–{cell.games - cell.wins}L ({cell.games}g)
                          </span>
                        </div>
                        <div className="mt-2 flex items-baseline justify-between">
                          <span className="text-[12px] text-[#D4D4D8]">{title}</span>
                          <span
                            className={`font-mono text-[18px] font-bold tabular-nums ${
                              wrPct >= 55
                                ? "text-[#34D399]"
                                : wrPct <= 44 && cell.games > 0
                                ? "text-[#FDA4AF]"
                                : "text-[#F3D58D]"
                            }`}
                          >
                            {cell.games > 0 ? `${wrPct}%` : "—"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#24242E]">
                          <div
                            className="h-full rounded-full bg-[#D4A853]"
                            style={{ width: `${cell.games > 0 ? wrPct : 0}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Series Game 1 -> 2 -> 3-5 Progression + Recent Series Results */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="tactical-panel rounded-[10px] p-4 md:col-span-5">
                  <h3 className="mb-2.5 font-display text-[17px] font-bold uppercase tracking-wide text-white">
                    Bo3/Bo5 Series Adaptation
                  </h3>
                  <div className="space-y-2.5">
                    {(exp?.game_number_splits ?? []).map((gs) => (
                      <div
                        key={gs.label}
                        className="rounded-[7px] border border-white/8 bg-[#15151B] px-3 py-2"
                      >
                        <div className="flex items-center justify-between font-mono text-[12px] tabular-nums">
                          <span className="font-sans font-semibold text-[#F5F4F0]">{gs.label}</span>
                          <span className="font-bold text-[#F3D58D]">
                            {Math.round(gs.wr * 100)}% WR ({gs.wins}/{gs.games})
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-[#8E8E99]">
                          Primary Style: {ARCHETYPE_LABELS[gs.top_archetype] ?? gs.top_archetype}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="tactical-panel rounded-[10px] p-4 md:col-span-7">
                  <h3 className="mb-2.5 flex items-center gap-1.5 font-display text-[17px] font-bold uppercase tracking-wide text-white">
                    <Trophy className="h-4 w-4 text-[#D4A853]" />
                    <span>Recent Official Series Ledger</span>
                  </h3>
                  <div className="divide-y divide-white/8">
                    {(exp?.recent_series ?? []).slice(0, 5).map((sr, i) => (
                      <div
                        key={`${sr.date}-${sr.opponent}-${i}`}
                        className="flex items-center justify-between gap-2 py-1.5 text-[12px]"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-[#F5F4F0]">vs {sr.opponent}</span>
                          <span className="ml-2 font-mono text-[10.5px] text-[#8E8E99]">
                            {sr.event} · P{sr.patch}
                          </span>
                        </div>
                        <span
                          className={`shrink-0 rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                            sr.won_series
                              ? "border-[#10B981]/40 bg-[#10B981]/12 text-[#6EE7B7]"
                              : "border-[#F43F5E]/40 bg-[#F43F5E]/12 text-[#FDA4AF]"
                          }`}
                        >
                          {sr.our_wins}–{sr.opp_wins} {sr.won_series ? "W" : "L"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          </div>
        </motion.div>
      )}

      {/* =====================================================================
          SUB-TAB 2: DRAFT FLOW (HOW THEY PROGRESS ON FP/SP & BLUE/RED)
         ===================================================================== */}
      {subTab === "flow" && activeSlice && (
        <motion.div
          key={`flow-${scenario}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
        >
          {/* Stage 1: Ban Phase 1 (B1-B3) */}
          <section className="tactical-panel flex flex-col rounded-[10px] p-4">
            <div className="border-b border-white/8 pb-2.5">
              <div className="font-mono text-[10.5px] font-semibold uppercase text-[#F43F5E]">
                Phase 1 · Turns 1–6
              </div>
              <h3 className="font-display text-[20px] font-bold uppercase text-white">
                Opening Bans (B1–B3)
              </h3>
            </div>

            <div className="mt-3">
              <div className="mb-2 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Most Banned By {selectedTeam.team_name}
              </div>
              <div className="space-y-2">
                {activeSlice.draft_flow.ban_phase_1.bans_by.slice(0, 5).map((b) => (
                  <div
                    key={b.champion}
                    className="flex items-center justify-between gap-2 rounded-[6px] border border-white/8 bg-[#15151C] px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={b.champion}
                        ddKey={model.champions[b.champion]?.dd_key}
                        size="xs"
                        banned
                      />
                      <span className="truncate text-[12.5px] font-semibold text-[#F5F4F0]">
                        {b.champion}
                      </span>
                    </div>
                    <span className="font-mono text-[11.5px] font-bold text-[#FDA4AF] tabular-nums">
                      {Math.round(b.rate * 100)}% ({b.count})
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 border-t border-white/8 pt-3">
              <div className="mb-2 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Opponents Respect-Ban vs Them
              </div>
              <div className="space-y-1.5">
                {activeSlice.draft_flow.ban_phase_1.bans_against.slice(0, 4).map((b) => (
                  <div key={b.champion} className="flex items-center justify-between text-[12px]">
                    <span className="text-[#D4D4D8]">
                      {b.champion}{" "}
                      {b.target_player && (
                        <span className="text-[11px] text-[#8E8E99]">({b.target_player})</span>
                      )}
                    </span>
                    <span className="font-mono text-[11px] text-[#F3D58D] tabular-nums">
                      {Math.round(b.rate * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Stage 2: Pick Phase 1 (Opening Blind & Early Duos) */}
          <section className="tactical-panel flex flex-col rounded-[10px] p-4">
            <div className="border-b border-white/8 pb-2.5">
              <div className="font-mono text-[10.5px] font-semibold uppercase text-[#D4A853]">
                Phase 1 · Turns 7–12
              </div>
              <h3 className="font-display text-[20px] font-bold uppercase text-white">
                Early Pick Rotation (R1–R3)
              </h3>
            </div>

            {/* Role Priority Distribution */}
            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Early Rotation Role Priority
              </div>
              <div className="grid grid-cols-5 gap-1 text-center font-mono text-[10.5px]">
                {ROLES.map((r) => {
                  const pct = Math.round(
                    (activeSlice.draft_flow.pick_phase_1.opening_role_shares[r] ?? 0) * 100
                  );
                  return (
                    <div
                      key={r}
                      className="rounded-[5px] border border-white/8 bg-[#15151C] py-1.5"
                    >
                      <div className="uppercase text-[#8E8E99]">{r.slice(0, 3)}</div>
                      <div className="mt-0.5 font-bold text-[#F3D58D]">{pct}%</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Opening Turn Locks (FP1 / SP1–2)
              </div>
              <div className="space-y-1.5">
                {activeSlice.draft_flow.pick_phase_1.first_turn_picks.map((p) => (
                  <div
                    key={p.champion}
                    className="flex items-center justify-between gap-2 rounded-[6px] border border-white/8 bg-[#15151C] px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={p.champion}
                        ddKey={model.champions[p.champion]?.dd_key}
                        size="xs"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-white">
                          {p.champion}
                        </div>
                        <div className="font-mono text-[10px] text-[#8E8E99]">
                          {p.slot_label} · {p.player}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-[#34D399] tabular-nums">
                      {p.games}g · {Math.round(p.wr * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Stage 3: Ban Phase 2 (B4-B5 Pinch) */}
          <section className="tactical-panel flex flex-col rounded-[10px] p-4">
            <div className="border-b border-white/8 pb-2.5">
              <div className="font-mono text-[10.5px] font-semibold uppercase text-[#F59E0B]">
                Phase 2 · Turns 13–16
              </div>
              <h3 className="font-display text-[20px] font-bold uppercase text-white">
                Open-Role Pinch Bans (B4–B5)
              </h3>
            </div>

            <div className="mt-3">
              <div className="mb-2 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Phase-2 Pinch Bans By {selectedTeam.team_name}
              </div>
              <div className="space-y-2">
                {activeSlice.draft_flow.ban_phase_2.bans_by.slice(0, 5).map((b) => (
                  <div
                    key={b.champion}
                    className="flex items-center justify-between gap-2 rounded-[6px] border border-white/8 bg-[#15151C] px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={b.champion}
                        ddKey={model.champions[b.champion]?.dd_key}
                        size="xs"
                        banned
                      />
                      <span className="truncate text-[12.5px] font-semibold text-[#F5F4F0]">
                        {b.champion}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#FCD34D] tabular-nums">
                      {b.role.toUpperCase()} · {b.count}x
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 border-t border-white/8 pt-3">
              <div className="mb-2 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Phase-2 Bans Thrown Against Them
              </div>
              <div className="space-y-1.5">
                {activeSlice.draft_flow.ban_phase_2.bans_against.slice(0, 4).map((b) => (
                  <div key={b.champion} className="flex items-center justify-between text-[12px]">
                    <span className="text-[#D4D4D8]">
                      {b.champion}{" "}
                      {b.target_player && (
                        <span className="text-[11px] text-[#8E8E99]">({b.target_player})</span>
                      )}
                    </span>
                    <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                      {b.count}x ({Math.round(b.rate * 100)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Stage 4: Closing & Final Counter Rotation (P4-P5 / SP5) */}
          <section className="tactical-panel flex flex-col rounded-[10px] p-4">
            <div className="border-b border-white/8 pb-2.5">
              <div className="font-mono text-[10.5px] font-semibold uppercase text-[#10B981]">
                Phase 2 · Turns 17–20
              </div>
              <h3 className="font-display text-[20px] font-bold uppercase text-white">
                Counter &amp; Closing Picks (R4–R5)
              </h3>
            </div>

            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Saved Counter-Pick Role Share
              </div>
              <div className="grid grid-cols-5 gap-1 text-center font-mono text-[10.5px]">
                {ROLES.map((r) => {
                  const pct = Math.round(
                    (activeSlice.draft_flow.pick_phase_2.closing_role_shares[r] ?? 0) * 100
                  );
                  return (
                    <div
                      key={r}
                      className="rounded-[5px] border border-white/8 bg-[#15151C] py-1.5"
                    >
                      <div className="uppercase text-[#8E8E99]">{r.slice(0, 3)}</div>
                      <div className="mt-0.5 font-bold text-[#6EE7B7]">{pct}%</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                Most Locked Phase-2 / SP5 Champions
              </div>
              <div className="space-y-1.5">
                {activeSlice.draft_flow.pick_phase_2.closing_picks.map((p) => (
                  <div
                    key={p.champion}
                    className="flex items-center justify-between gap-2 rounded-[6px] border border-white/8 bg-[#15151C] px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar
                        name={p.champion}
                        ddKey={model.champions[p.champion]?.dd_key}
                        size="xs"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-white">
                          {p.champion}
                        </div>
                        <div className="font-mono text-[10px] text-[#8E8E99]">
                          {p.player} · {p.role.toUpperCase()}
                          {(p.sp5_count ?? 0) > 0 ? ` · ${p.sp5_count}x SP5` : ""}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-[#34D399] tabular-nums">
                      {p.games}g · {Math.round(p.wr * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </motion.div>
      )}

      {/* =====================================================================
          SUB-TAB 3: CHAMPION PICKS TABLE & 5-PLAYER POOLS
         ===================================================================== */}
      {subTab === "picks" && (
        <motion.div
          key={`picks-${scenario}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="flex flex-col gap-5"
        >
          {/* Interactive Team Champion Picks Table */}
          <section className="tactical-panel overflow-hidden rounded-[10px]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-[20px] font-bold uppercase tracking-wide text-white">
                  {selectedTeam.team_name} — Champion Picks Breakdown
                </h2>
                <div className="inline-flex rounded-[6px] border border-white/10 bg-[#0D0D11] p-0.5">
                  {(["all", ...ROLES] as const).map((rf) => (
                    <button
                      key={rf}
                      type="button"
                      onClick={() => setPickRoleFilter(rf)}
                      className={`rounded-[4px] px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase cursor-pointer ${
                        pickRoleFilter === rf
                          ? "bg-[#D4A853] text-[#110E08]"
                          : "text-[#A1A1AA] hover:text-white"
                      }`}
                    >
                      {rf === "all" ? "ALL" : rf.slice(0, 3)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="inline-flex rounded-[6px] border border-white/10 bg-[#0D0D11] p-0.5 font-mono text-[11px]">
                {(
                  [
                    ["picks", "Most Picked"],
                    ["wr", "Win Rate"],
                    ["blind", "Phase-1 Blind"],
                    ["counter", "Phase-2 Counter"],
                  ] as const
                ).map(([sId, lbl]) => (
                  <button
                    key={sId}
                    type="button"
                    onClick={() => setPickSortBy(sId)}
                    className={`rounded-[4px] px-2.5 py-1 cursor-pointer ${
                      pickSortBy === sId ? "bg-[#221E15] text-[#F3D58D]" : "text-[#8E8E99]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-[740px] w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-white/8 bg-[#0D0D11] font-mono text-[10.5px] uppercase text-[#A1A1AA]">
                    <th className="px-4 py-2.5">Champion</th>
                    <th className="px-3 py-2.5">Player &amp; Lane</th>
                    <th className="px-3 py-2.5">Picks</th>
                    <th className="px-3 py-2.5">Win Rate</th>
                    <th className="px-3 py-2.5">Draft Phase Split</th>
                    <th className="px-3 py-2.5">Bans (By / Vs)</th>
                    <th className="px-4 py-2.5 text-right">Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6 font-mono tabular-nums">
                  {sortedChampPicks.map((row) => (
                    <tr key={row.champion} className="hover:bg-white/[0.03]">
                      <td className="px-4 py-2.5 font-sans">
                        <div className="flex items-center gap-2.5">
                          <ChampAvatar
                            name={row.champion}
                            ddKey={model.champions[row.champion]?.dd_key}
                            size="sm"
                            burnedGame={burnedMap.get(row.champion)}
                          />
                          <span className="font-semibold text-white">{row.champion}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-sans text-[#D4D4D8]">
                        <span className="inline-flex items-center gap-1.5">
                          <RoleGlyph role={row.role} className="h-3.5 w-3.5 text-[#D4A853]" />
                          <span>{row.player}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-bold text-white">
                        {row.picks}g ({row.wins}W)
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-10 font-bold ${
                              row.wr >= 0.6 ? "text-[#34D399]" : "text-[#F3D58D]"
                            }`}
                          >
                            {Math.round(row.wr * 100)}%
                          </span>
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[#24242E]">
                            <div
                              className="h-full rounded-full bg-[#D4A853]"
                              style={{ width: `${Math.round(row.wr * 100)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-[11.5px] text-[#A1A1AA]">
                        R1 Blind <strong className="text-[#F3D58D]">{row.blind_p1}</strong> · R2
                        Counter <strong className="text-[#6EE7B7]">{row.counter_p2}</strong>
                      </td>
                      <td className="px-3 py-2.5 text-[11.5px] text-[#A1A1AA]">
                        {row.bans_by} by / <span className="text-[#FDA4AF]">{row.bans_against} vs</span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-[11px] text-[#A1A1AA]">
                        {row.damage} · {row.archetype.replace("_", " ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 5-Lane Roster & Sub Swapper */}
          <section className="tactical-panel overflow-hidden rounded-[10px]">
            <div className="border-b border-white/8 px-4 py-3">
              <h3 className="font-display text-[19px] font-bold uppercase tracking-wide text-white">
                Active 5-Player Roster, Substitute Swapper &amp; Comfort Pools
              </h3>
            </div>
            <div className="divide-y divide-white/6">
              {ROLES.map((role) => {
                const pl = lineup[role];
                const candidates = [
                  selectedTeam.active_lineup[role],
                  ...selectedTeam.substitutes.filter((s) => s.role === role),
                ].filter(Boolean);

                return (
                  <div
                    key={role}
                    className="grid grid-cols-1 gap-3 px-4 py-3.5 lg:grid-cols-12 lg:items-center"
                  >
                    <div className="flex items-center justify-between gap-2 lg:col-span-4">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#D4A853]/35 bg-[#1B1710] text-[#F3D58D]">
                          <RoleGlyph role={role} className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="font-mono text-[10px] uppercase text-[#8E8E99]">
                            {role}
                          </div>
                          {candidates.length <= 1 ? (
                            <div className="font-display text-[19px] font-bold text-white">
                              {pl.player_name}{" "}
                              <span className="font-mono text-[11px] font-normal text-[#A1A1AA]">
                                ({pl.games}g · {Math.round(pl.win_rate * 100)}%)
                              </span>
                            </div>
                          ) : (
                            <div className="mt-0.5 inline-flex rounded-[5px] border border-white/12 bg-[#0C0C10] p-0.5">
                              {candidates.map((c) => (
                                <button
                                  key={c.player_id}
                                  type="button"
                                  onClick={() => onSwapSub(role, c.player_id)}
                                  className={`rounded-[4px] px-2 py-0.5 text-[12px] font-semibold cursor-pointer ${
                                    c.player_id === pl.player_id
                                      ? "bg-[#D4A853] text-[#110E08]"
                                      : "text-[#A1A1AA] hover:text-white"
                                  }`}
                                >
                                  {c.player_name} ({c.games}g)
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="rounded-[4px] border border-white/10 bg-[#16161D] px-2 py-0.5 font-mono text-[11px] text-[#F3D58D]">
                        {pl.comfort_count_ge3} Comfort (3+g)
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2 lg:col-span-8">
                      {pl.pool.slice(0, 7).map((pe) => (
                        <div
                          key={pe.champion}
                          className="flex items-center gap-2 rounded-[6px] border border-white/8 bg-[#15151C] px-2.5 py-1.5"
                        >
                          <ChampAvatar
                            name={pe.champion}
                            ddKey={model.champions[pe.champion]?.dd_key}
                            size="sm"
                            burnedGame={burnedMap.get(pe.champion)}
                          />
                          <div className="leading-tight">
                            <div className="flex items-center gap-1 text-[12px] font-semibold text-white">
                              <span>{pe.champion}</span>
                              {pe.hot_streak && <Flame className="h-3 w-3 text-[#F59E0B]" />}
                              {pe.pocket_flex && <Sparkles className="h-3 w-3 text-[#F3D58D]" />}
                            </div>
                            <div className="font-mono text-[10.5px] text-[#A1A1AA] tabular-nums">
                              {pe.games}g · {Math.round(pe.raw_wr * 100)}%
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </motion.div>
      )}

      {/* =====================================================================
          SUB-TAB 4: BAN INTELLIGENCE (BANS BY TEAM vs BANS AGAINST TEAM)
         ===================================================================== */}
      {subTab === "bans" && activeSlice && (
        <motion.div
          key={`bans-${scenario}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="grid grid-cols-1 gap-5 lg:grid-cols-2"
        >
          {/* Left: What This Team Bans */}
          <section className="tactical-panel rounded-[10px] p-4">
            <h2 className="flex items-center gap-2 border-b border-white/8 pb-3 font-display text-[21px] font-bold uppercase text-white">
              <Crosshair className="h-4 w-4 text-[#F43F5E]" />
              <span>Bans Thrown By {selectedTeam.team_name}</span>
            </h2>

            <div className="mt-3">
              <div className="mb-2 font-mono text-[11px] uppercase text-[#F3D58D]">
                Phase 1 Opening Bans (Turns 1–6)
              </div>
              <div className="space-y-2">
                {activeSlice.draft_flow.ban_phase_1.bans_by.map((b) => (
                  <div
                    key={b.champion}
                    className="flex items-center justify-between gap-3 rounded-[7px] border border-white/8 bg-[#15151C] p-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <ChampAvatar
                        name={b.champion}
                        ddKey={model.champions[b.champion]?.dd_key}
                        size="sm"
                        banned
                      />
                      <div>
                        <div className="font-semibold text-white">{b.champion}</div>
                        <div className="font-mono text-[10.5px] uppercase text-[#8E8E99]">
                          {b.role}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-[#24242E]">
                        <div
                          className="h-full rounded-full bg-[#F43F5E]"
                          style={{ width: `${Math.min(100, Math.round(b.rate * 100))}%` }}
                        />
                      </div>
                      <span className="w-16 text-right font-mono text-[12px] font-bold text-[#FDA4AF] tabular-nums">
                        {Math.round(b.rate * 100)}% ({b.count})
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-5 border-t border-white/8 pt-4">
              <div className="mb-2 font-mono text-[11px] uppercase text-[#F3D58D]">
                Phase 2 Open-Role Pinch Bans (Turns 13–16)
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {activeSlice.draft_flow.ban_phase_2.bans_by.map((b) => (
                  <div
                    key={b.champion}
                    className="flex items-center justify-between rounded-[6px] border border-white/8 bg-[#15151C] px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <ChampAvatar
                        name={b.champion}
                        ddKey={model.champions[b.champion]?.dd_key}
                        size="xs"
                        banned
                      />
                      <span className="text-[12.5px] font-semibold text-white">{b.champion}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#F3D58D] tabular-nums">
                      {b.count}x ({Math.round(b.rate * 100)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Right: What Opponents Target-Ban Against This Team */}
          <section className="tactical-panel rounded-[10px] p-4">
            <h2 className="flex items-center gap-2 border-b border-white/8 pb-3 font-display text-[21px] font-bold uppercase text-white">
              <Shield className="h-4 w-4 text-[#D4A853]" />
              <span>Opponents&apos; Target Bans vs {selectedTeam.team_name}</span>
            </h2>

            <div className="mt-3">
              <div className="mb-2 font-mono text-[11px] uppercase text-[#F3D58D]">
                Phase 1 Respect &amp; Player-Target Bans Against Team
              </div>
              <div className="space-y-2">
                {activeSlice.draft_flow.ban_phase_1.bans_against.map((b) => (
                  <div
                    key={b.champion}
                    className="flex items-center justify-between gap-3 rounded-[7px] border border-white/8 bg-[#15151C] p-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <ChampAvatar
                        name={b.champion}
                        ddKey={model.champions[b.champion]?.dd_key}
                        size="sm"
                      />
                      <div>
                        <div className="font-semibold text-white">{b.champion}</div>
                        <div className="font-mono text-[10.5px] text-[#A1A1AA]">
                          {b.target_player ? `Targets ${b.target_player}` : b.role.toUpperCase()}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-[#24242E]">
                        <div
                          className="h-full rounded-full bg-[#D4A853]"
                          style={{ width: `${Math.min(100, Math.round(b.rate * 100))}%` }}
                        />
                      </div>
                      <span className="w-16 text-right font-mono text-[12px] font-bold text-[#F3D58D] tabular-nums">
                        {Math.round(b.rate * 100)}% ({b.count})
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-5 border-t border-white/8 pt-4">
              <div className="mb-2 font-mono text-[11px] uppercase text-[#F3D58D]">
                Phase 2 Pinch Bans Thrown Against {selectedTeam.team_name}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {activeSlice.draft_flow.ban_phase_2.bans_against.map((b) => (
                  <div
                    key={b.champion}
                    className="flex items-center justify-between rounded-[6px] border border-white/8 bg-[#15151C] px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <ChampAvatar
                        name={b.champion}
                        ddKey={model.champions[b.champion]?.dd_key}
                        size="xs"
                      />
                      <span className="text-[12.5px] font-semibold text-white">{b.champion}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                      {b.count}x ({Math.round(b.rate * 100)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </motion.div>
      )}

      {/* =====================================================================
          SUB-TAB 5: TEAM COMPOSITIONS, ARCHETYPES & 2v2 SYNERGY DUOS
         ===================================================================== */}
      {subTab === "comps" && activeSlice && (
        <motion.div
          key={`comps-${scenario}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="flex flex-col gap-5"
        >
          {/* Top Split: Recharts Comp Archetype Chart + Archetype Detail Cards */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <section className="tactical-panel rounded-[10px] p-4 xl:col-span-5">
              <h2 className="font-display text-[20px] font-bold uppercase text-white">
                Composition Identity (Share % vs Win Rate %)
              </h2>
              <p className="mt-0.5 text-[12px] text-[#A1A1AA]">
                Gold bar = Pick Share % · Emerald bar = Win Rate % under current scenario
              </p>
              <div className="mt-3 h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={compChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: "#D4D4D8", fontSize: 11, fontFamily: "var(--font-mono)" }}
                    />
                    <YAxis
                      tick={{ fill: "#8E8E99", fontSize: 10, fontFamily: "var(--font-mono)" }}
                      unit="%"
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#121217",
                        borderColor: "rgba(212,168,83,0.4)",
                        borderRadius: "6px",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="sharePct" name="Pick Share %" fill="#D4A853" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="wrPct" name="Win Rate %" fill="#10B981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* 2v2 Synergy Pairs (Mid+Jungle & Bot+Support) */}
            <section className="tactical-panel rounded-[10px] p-4 xl:col-span-7">
              <h2 className="font-display text-[20px] font-bold uppercase text-white">
                Signature 2v2 Synergy Duos (Mid–Jungle &amp; Bot–Support)
              </h2>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-2 font-mono text-[11px] uppercase text-[#F3D58D]">
                    Mid + Jungle 2v2 Cores
                  </div>
                  <div className="space-y-2">
                    {activeSlice.compositions.duos_mid_jungle.length === 0 ? (
                      <div className="text-[12px] text-[#71717A]">
                        Low sample in selected filter — switch to All Games.
                      </div>
                    ) : (
                      activeSlice.compositions.duos_mid_jungle.map((d) => (
                        <div
                          key={`${d.champ_a}-${d.champ_b}`}
                          className="flex items-center justify-between gap-2 rounded-[7px] border border-white/8 bg-[#15151C] p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <div className="flex -space-x-1.5">
                              <ChampAvatar
                                name={d.champ_a}
                                ddKey={model.champions[d.champ_a]?.dd_key}
                                size="sm"
                              />
                              <ChampAvatar
                                name={d.champ_b}
                                ddKey={model.champions[d.champ_b]?.dd_key}
                                size="sm"
                              />
                            </div>
                            <div>
                              <div className="text-[12.5px] font-semibold text-white">
                                {d.champ_a} + {d.champ_b}
                              </div>
                              <div className="font-mono text-[10px] text-[#8E8E99]">
                                {d.player_a} &amp; {d.player_b}
                              </div>
                            </div>
                          </div>
                          <span className="font-mono text-[11.5px] font-bold text-[#34D399] tabular-nums">
                            {d.games}g · {Math.round(d.wr * 100)}%
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div className="mb-2 font-mono text-[11px] uppercase text-[#F3D58D]">
                    Bot + Support 2v2 Lanes
                  </div>
                  <div className="space-y-2">
                    {activeSlice.compositions.duos_bot_support.length === 0 ? (
                      <div className="text-[12px] text-[#71717A]">
                        Low sample in selected filter — switch to All Games.
                      </div>
                    ) : (
                      activeSlice.compositions.duos_bot_support.map((d) => (
                        <div
                          key={`${d.champ_a}-${d.champ_b}`}
                          className="flex items-center justify-between gap-2 rounded-[7px] border border-white/8 bg-[#15151C] p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <div className="flex -space-x-1.5">
                              <ChampAvatar
                                name={d.champ_a}
                                ddKey={model.champions[d.champ_a]?.dd_key}
                                size="sm"
                              />
                              <ChampAvatar
                                name={d.champ_b}
                                ddKey={model.champions[d.champ_b]?.dd_key}
                                size="sm"
                              />
                            </div>
                            <div>
                              <div className="text-[12.5px] font-semibold text-white">
                                {d.champ_a} + {d.champ_b}
                              </div>
                              <div className="font-mono text-[10px] text-[#8E8E99]">
                                {d.player_a} &amp; {d.player_b}
                              </div>
                            </div>
                          </div>
                          <span className="font-mono text-[11.5px] font-bold text-[#34D399] tabular-nums">
                            {d.games}g · {Math.round(d.wr * 100)}%
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Signature 5-Champion Stage Lineups */}
          <section className="tactical-panel rounded-[10px] p-4">
            <h3 className="mb-3 font-display text-[19px] font-bold uppercase tracking-wide text-white">
              Recent 5-Champion Stage Compositions Played By {selectedTeam.team_name}
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {(exp?.signature_comps ?? []).map((sc, i) => (
                <div
                  key={`${sc.date}-${sc.game_number}-${i}`}
                  className="rounded-[8px] border border-white/8 bg-[#15151C] p-3"
                >
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          sc.won
                            ? "bg-[#10B981]/18 text-[#6EE7B7]"
                            : "bg-[#F43F5E]/18 text-[#FDA4AF]"
                        }`}
                      >
                        {sc.won ? "WIN" : "LOSS"}
                      </span>
                      <MapSideBadge side={sc.side} locale={locale} />
                      <PickOrderBadge isFirstPick={sc.is_fp} locale={locale} />
                    </div>
                    <span className="font-mono text-[10.5px] text-[#8E8E99]">
                      G{sc.game_number} vs {sc.opponent}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-5 gap-1.5">
                    {ROLES.map((r) => {
                      const cn = sc.lineup[r];
                      return (
                        <div key={r} className="flex flex-col items-center gap-1 text-center">
                          <ChampAvatar
                            name={cn}
                            ddKey={model.champions[cn]?.dd_key}
                            size="md"
                          />
                          <span className="w-full truncate font-mono text-[9.5px] text-[#D4D4D8]">
                            {cn}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-white/6 pt-2 font-mono text-[10.5px] text-[#A1A1AA]">
                    <span>{ARCHETYPE_LABELS[sc.archetype] ?? sc.archetype}</span>
                    <span>Patch {sc.patch}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </motion.div>
      )}

      {/* =====================================================================
          SUB-TAB 6: EARLY MACRO & SUMMONER'S RIFT STRATEGY (0-14M)
         ===================================================================== */}
      {subTab === "macro" && sum && (
        <motion.div
          key={`macro-${scenario}-${selectedJungler}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="grid grid-cols-1 gap-5 xl:grid-cols-12"
        >
          {/* Left 6 Cols: Interactive Rift Telestrator + Jungler Champion Filter */}
          <section className="tactical-panel rounded-[10px] p-4 xl:col-span-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[20px] font-bold uppercase text-white">
                {t(locale, "rift_macro_heading")}
              </h2>
              <span className="font-mono text-[11px] text-[#A1A1AA]">
                Filter pathing by Jungler champion
              </span>
            </div>

            {/* Jungler Champion Selector Pills */}
            <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedJungler("ALL")}
                className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer ${
                  selectedJungler === "ALL"
                    ? "border-[#D4A853] bg-[#D4A853] text-[#110E08]"
                    : "border-white/10 bg-[#15151C] text-[#A1A1AA] hover:text-white"
                }`}
              >
                All Junglers ({sum.games}g)
              </button>
              {junglerEntries.slice(0, 7).map(([jName, jInfo]) => (
                <button
                  key={jName}
                  type="button"
                  onClick={() => setSelectedJungler(jName)}
                  className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[11.5px] font-semibold cursor-pointer ${
                    selectedJungler === jName
                      ? "border-[#D4A853] bg-[#221D13] text-[#F3D58D]"
                      : "border-white/10 bg-[#15151C] text-[#D4D4D8] hover:border-white/25"
                  }`}
                >
                  <ChampAvatar
                    name={jName}
                    ddKey={model.champions[jName]?.dd_key}
                    size="xs"
                  />
                  <span>{jName}</span>
                  <span className="font-mono text-[10px] text-[#8E8E99]">({jInfo.games})</span>
                </button>
              ))}
            </div>

            <RiftMacroMap
              teamName={selectedTeam.team_name}
              macro={selectedTeam.macro}
              conditionedJungler={selectedJungler !== "ALL" ? selectedJungler : null}
              overrideStartTopProb={activeJglRead?.start_top_prob ?? sum.jungle_start_top_rate}
              overridePrimaryGank={activeJglRead?.primary_gank_lane}
            />
          </section>

          {/* Right 6 Cols: Early Lane Strong-Side, First Gank Targets, Tells & Event Drift */}
          <section className="flex flex-col gap-4 xl:col-span-6">
            <div className="tactical-panel rounded-[10px] p-4">
              <h3 className="font-display text-[19px] font-bold uppercase text-white">
                0–14m Lane Priority, Gank Windows &amp; Objective Trade Profile
              </h3>

              <div className="mt-3 space-y-4">
                {/* Turret Plate Strong-Side */}
                <div>
                  <div className="mb-1.5 flex justify-between text-[12px]">
                    <span className="font-medium text-[#D4D4D8]">
                      {t(locale, "plate_distribution")}
                    </span>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      n={selectedTeam.macro.plates_total_n} plates
                    </span>
                  </div>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#1C1C24]">
                    <div
                      className="bg-[#D4A853]"
                      style={{ width: `${sum.plate_shares.top * 100}%` }}
                    />
                    <div
                      className="bg-[#71717A]"
                      style={{ width: `${sum.plate_shares.mid * 100}%` }}
                    />
                    <div
                      className="bg-[#10B981]"
                      style={{ width: `${sum.plate_shares.bot * 100}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex justify-between font-mono text-[11px] text-[#D4D4D8] tabular-nums">
                    <span>TOP {Math.round(sum.plate_shares.top * 100)}%</span>
                    <span>MID {Math.round(sum.plate_shares.mid * 100)}%</span>
                    <span>BOT {Math.round(sum.plate_shares.bot * 100)}%</span>
                  </div>
                </div>

                {/* First Gank Target Distribution */}
                <div>
                  <div className="mb-1.5 flex justify-between text-[12px]">
                    <span className="font-medium text-[#D4D4D8]">
                      {t(locale, "first_gank_distribution")}
                    </span>
                    <span className="font-mono text-[11px] text-[#A1A1AA]">
                      Top-Quadrant Start: {Math.round(sum.jungle_start_top_rate * 100)}%
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-mono text-[12px] tabular-nums">
                    {(["top", "mid", "bot"] as const).map((ln) => (
                      <div
                        key={ln}
                        className="rounded-[6px] border border-white/8 bg-[#15151C] px-3 py-2 text-center"
                      >
                        <div className="text-[10.5px] uppercase text-[#8E8E99]">{ln} Gank</div>
                        <div className="mt-0.5 text-[16px] font-bold text-[#F3D58D]">
                          {Math.round(sum.first_gank_shares[ln] * 100)}%
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Ranked Macro & Draft Tells */}
            <div className="tactical-panel flex-1 rounded-[10px] p-4">
              <h3 className="mb-2.5 font-display text-[18px] font-bold uppercase text-white">
                {t(locale, "tells_heading")}
              </h3>
              <div className="space-y-2">
                {selectedTeam.tells.slice(0, 5).map((tell, idx) => {
                  const diff = Math.round((tell.rate - tell.league_rate) * 100);
                  return (
                    <div
                      key={`${tell.label}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-[7px] border border-white/8 bg-[#15151C] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-white">
                          {tell.label}
                        </div>
                        <div className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                          Observed {Math.round(tell.rate * 100)}% vs League{" "}
                          {Math.round(tell.league_rate * 100)}% (
                          <span className={diff >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"}>
                            {diff >= 0 ? `+${diff}` : diff} pts
                          </span>
                          )
                        </div>
                      </div>
                      <EvidenceMeter
                        grade={tell.grade}
                        k={tell.k}
                        n={tell.n}
                        wilson={tell.wilson_90}
                        locale={locale}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </motion.div>
      )}
    </div>
  );
}
