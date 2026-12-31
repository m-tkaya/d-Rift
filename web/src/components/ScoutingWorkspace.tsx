"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Clock,
  Eye,
  Film,
  Flame,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Trash2,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { LeagueVulnerabilityRadar } from "./LeagueVulnerabilityRadar";
import { RiftMacroMap } from "./RiftMacroMap";
import { Pp, SignedPp, Term } from "./Term";
import { TeamSwitcherModal } from "./TeamSwitcherModal";
import {
  ArchetypeBadge,
  CoachDnaBar,
  EvidenceGradeBadge,
  EvidenceReceiptPill,
  isTeamTagRedundant,
  KpiMetricTile,
  OrderBadge,
  Season16TimerStrip,
  SectionHeading,
  SegmentedTabs,
  SideBadge,
  StageReveal,
  TeamCrest,
} from "./TacticalPrimitives";
import { resolveSymmetricH2H } from "@/lib/brief-engine";
import { detectJungleSideSplitParadox, resolveMatchupEra, ROLES } from "@/lib/draft-engine";
import { archetypeLabel, fmtWL, localizeTellLabel, possessive, roleLabel, t } from "@/lib/i18n";
import {
  computeDraftToMacroLinkages,
  shortTeamLabel,
  solve2026RoFsMinimax,
} from "@/lib/pro-coach";
import { hasPlayerData } from "@/lib/player-data";
import type { CoachNote, CoachNoteScope } from "@/lib/coach-notes";
import type {
  DraftModelBundle,
  EraScope,
  EvidenceSelection,
  FilmRoomQuery,
  Locale,
  PlayerProfile,
  Role,
  ScenarioKey,
  TeamDossier,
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
  ourSeasonLineup: Record<Role, PlayerProfile>;
  oppSeasonLineup: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  locale: Locale;
  onInspectEvidence: (sel: EvidenceSelection) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  onNavigatePlayers: () => void;
  onNavigateCockpit: () => void;
  onNavigatePlanner: () => void;
  onSelectOpponentAndPlan?: (oppTeamId: string) => void;
  loadingTeamId: string | null;
  externalSlice?: {
    subTab?: SubTab;
    scenario?: ScenarioKey;
    focusSide?: "our" | "opp";
    nonce: number;
  } | null;
  coachNotes?: CoachNote[];
  onAddCoachNote?: (scope: CoachNoteScope, target: string, text: string) => void;
  onDeleteCoachNote?: (id: string) => void;
}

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
  onSwapSub,
  ourSeasonLineup,
  oppSeasonLineup,
  model,
  locale,
  onInspectEvidence,
  onOpenFilmRoom,
  onNavigatePlayers,
  onNavigateCockpit,
  onNavigatePlanner,
  onSelectOpponentAndPlan,
  loadingTeamId,
  externalSlice,
  coachNotes = [],
  onAddCoachNote,
  onDeleteCoachNote,
}: ScoutingWorkspaceProps) {
  const [switcherSide, setSwitcherSide] = useState<"our" | "opp" | null>(null);
  const [compareMode, setCompareMode] = useState<boolean>(true);
  const [eraScope, setEraScope] = useState<EraScope>("active");
  const [scenario, setScenario] = useState<ScenarioKey>("all");
  const [subTab, setSubTab] = useState<SubTab>("overview");
  const [selectedRegimeId, setSelectedRegimeId] = useState<string>("");
  const [showFormerRoster, setShowFormerRoster] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [teamNoteText, setTeamNoteText] = useState("");

  useEffect(() => {
    if (!externalSlice) return;
    setCompareMode(externalSlice.focusSide === "our" ? false : true);
    setEraScope("active");
    if (externalSlice.subTab) setSubTab(externalSlice.subTab);
    if (externalSlice.scenario) setScenario(externalSlice.scenario);
  }, [externalSlice]);

  const focusedTeam = compareMode ? oppTeam : ourTeam;
  const focusedLineup = compareMode ? oppLineup : ourLineup;
  const focusedSide: "our" | "opp" = compareMode ? "opp" : "our";

  const focusedTeamNotes = useMemo(
    () =>
      coachNotes.filter(
        (n) =>
          n.scope === "team" &&
          n.target.toLowerCase() === focusedTeam.team_name.toLowerCase()
      ),
    [coachNotes, focusedTeam.team_name]
  );

  const handleAddFocusedTeamNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddCoachNote || !teamNoteText.trim()) return;
    onAddCoachNote("team", focusedTeam.team_name, teamNoteText.trim());
    setTeamNoteText("");
    toast.success(
      `Pinned note for ${focusedTeam.team_name} (auto-surfaces in Live Draft & Stage Sheet).`
    );
  };

  useEffect(() => {
    setSelectedRegimeId(focusedTeam.coach_dna.active_regime.regime_id);
    if (!focusedTeam.has_dual_era) {
      setEraScope("active");
    }
  }, [focusedTeam.team_id, focusedTeam.coach_dna.active_regime.regime_id, focusedTeam.has_dual_era]);

  useEffect(() => {
    if (eraScope === "all_time") {
      setScenario("all");
    }
  }, [eraScope]);

  const activeExplorer =
    eraScope === "all_time" && focusedTeam.explorer_all_time
      ? focusedTeam.explorer_all_time
      : focusedTeam.explorer;

  const getScenarioSlice = (exp: typeof activeExplorer, sk: ScenarioKey) => {
    const direct = exp.scenarios[sk];
    if (direct) return direct;
    if (sk === "first_pick") return exp.scenarios.blue;
    if (sk === "second_pick") return exp.scenarios.red;
    return undefined;
  };

  const scenSlice = getScenarioSlice(activeExplorer, scenario) ?? activeExplorer.scenarios.all;
  const summ = scenSlice.summary;
  const flow = scenSlice.draft_flow;
  const ourExplorer =
    eraScope === "all_time" && ourTeam.explorer_all_time
      ? ourTeam.explorer_all_time
      : ourTeam.explorer;
  const ourScenSlice = getScenarioSlice(ourExplorer, scenario);
  const ourScenHasDirect = Boolean(ourScenSlice && ourScenSlice.summary.games > 0);
  const ourScenSumm = compareMode
    ? ourScenHasDirect
      ? ourScenSlice!.summary
      : ourExplorer.scenarios.all.summary
    : null;
  const ourShortBase = shortTeamLabel(ourTeam, oppTeam, "Us");
  const ourShort =
    compareMode && scenario !== "all" && !ourScenHasDirect
      ? `${ourShortBase} (all)`
      : ourShortBase;

  useEffect(() => {
    if (scenario === "all") return;
    const direct = getScenarioSlice(activeExplorer, scenario);
    if (!direct || direct.summary.games === 0) {
      setScenario("all");
    }
  }, [focusedTeam.team_id, activeExplorer, scenario]);
  const h2hRecord = compareMode ? resolveSymmetricH2H(ourTeam, oppTeam) : undefined;
  const fShift = focusedTeam.fearless_shift;

  const rofsMinimax = useMemo(
    () =>
      solve2026RoFsMinimax({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        gameNumber: 1,
        selector: "us",
        model,
        locale,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, model, locale]
  );

  const causalMacro = useMemo(
    () => computeDraftToMacroLinkages(focusedTeam, locale),
    [focusedTeam, locale]
  );

  const handleCopyExecBrief = () => {
    const activeOppStarterNames = new Set(
      Object.values(oppLineup)
        .filter(Boolean)
        .map((p) => p.player_name)
    );
    const activeOurStarterNames = new Set(
      Object.values(ourLineup)
        .filter(Boolean)
        .map((p) => p.player_name)
    );
    const denials = oppTeam.how_to_win
      .filter(
        (c) =>
          c.type === "priority_denial" &&
          c.champion &&
          activeOppStarterNames.has(c.player_name) &&
          (c.with_wr ?? 0) >= 0.5
      )
      .slice(0, 3)
      .map(
        (c) =>
          `- Deny ${c.champion} (${c.player_name} ${c.role.toUpperCase()}): ${Math.round((c.with_wr ?? 0) * 100)}% WR (${c.with_k}/${c.with_n} games), -${Math.round((c.wr_drop_when_denied ?? 0) * 100)}pp when denied`
      );
    const protects = ourTeam.protect_our_picks
      .filter((p) => activeOurStarterNames.has(p.player_name) && p.player_wr >= 0.5)
      .slice(0, 3)
      .map(
        (p) =>
          `- Protect ${p.champion} (${p.player_name}): ${Math.round(p.ban_against_rate * 100)}% banned (${p.banned_against_k}/${p.games_n} games, +${Math.round(p.excess_ban_rate * 100)}pp vs meta)`
      );
    const oppSideSplit = detectJungleSideSplitParadox(oppTeam);
    const rec = rofsMinimax.recommended;
    const rofsLine = `- 2026 First Selection (Minimax): ${rec.choiceLabel} → ${rec.resultingCellLabel} (${(rec.ourMinimaxProb * 100).toFixed(1)}% floor; ${rec.oppCounterLabel})`;
    const simpsonLine = oppSideSplit
      ? `- Side-Split Pathing Alert: ${oppLineup.jungle?.player_name ?? oppTeam.team_name} starts Top ${oppSideSplit.blueTopPct}% (${oppSideSplit.blueBotPct}% Bot) on Blue (n=${oppSideSplit.blueN}) vs ${oppSideSplit.redTopPct}% Top on Red (n=${oppSideSplit.redN})`
      : null;
    const md = [
      `# d-Rift Executive Scouting Brief: ${ourTeam.team_name} vs ${oppTeam.team_name}`,
      `Opponent Coach: ${oppTeam.coach_dna.active_regime.head_coach} | Elo: ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)} | Scenario: ${scenarioLabel(scenario, locale)} (n=${summ.games})`,
      h2hRecord
        ? `Head-to-Head: ${h2hRecord.series_wins}–${h2hRecord.series_losses} series (${h2hRecord.wins}W–${h2hRecord.games - h2hRecord.wins}L)`
        : `Head-to-Head: No prior 2025–2026 series`,
      "",
      "## Side & First-Selection Strategy",
      rofsLine,
      "",
      "## Priority Denials",
      ...(denials.length > 0 ? denials : ["- Focus on Fearless role pinch and open-role Phase-2 bans."]),
      "",
      "## Protect Our Picks",
      ...(protects.length > 0 ? protects : ["- No extreme outlier target bans."]),
      "",
      "## Macro & Vision Discipline",
      ...(simpsonLine ? [simpsonLine] : []),
      `- GD@14m: ${summ.avg_gd14 !== null ? `${summ.avg_gd14 >= 0 ? "+" : ""}${summ.avg_gd14}g` : "n/a"} | Voidgrubs Control (${focusedTeam.has_2026 ? "8:00" : "6:00"}): ${Math.round(summ.first_grubs_rate * 100)}% | First Dragon: ${Math.round(summ.first_dragon_rate * 100)}%`,
      `- Control Wards/game: ${summ.avg_control_wards ?? "n/a"} | Wards Cleared/m: ${summ.avg_wards_cleared_per_min ?? "n/a"} | Baron Power Play: ${summ.avg_baron_power_play !== null && summ.avg_baron_power_play !== undefined ? `${summ.avg_baron_power_play >= 0 ? "+" : ""}${summ.avg_baron_power_play}g` : "n/a"}`,
    ].join("\n");
    navigator.clipboard
      ?.writeText(md)
      .then(() => toast.success(t(locale, "coach_brief_copied")))
      .catch(() => toast.error("Clipboard unavailable."));
  };

  // Real per-regime Coach DNA slice (updates genuinely when clicking historical coaching regimes!)
  const activeRegimeInfo =
    focusedTeam.coach_dna.all_regimes.find((r) => r.regime_id === selectedRegimeId) ??
    focusedTeam.coach_dna.active_regime;
  const activeDnaSlice =
    focusedTeam.coach_dna.regimes_dna?.[activeRegimeInfo.regime_id] ?? focusedTeam.coach_dna;

  const isHistorical2025Regime =
    !activeRegimeInfo.era_label.includes("2026") &&
    (activeRegimeInfo.era_label.includes("2025") ||
      (activeRegimeInfo.last_date ?? "").startsWith("2025"));

  const eraBaselinesMap = teamsIndex.league_baselines_by_era as Record<
    string,
    Record<string, number> | undefined
  >;
  const baselines =
    eraScope === "all_time"
      ? teamsIndex.league_baselines_by_era.all
      : focusedTeam.has_2026
        ? teamsIndex.league_baselines_by_era["2026"]
        : eraBaselinesMap["2025"] ?? teamsIndex.league_baselines_by_era.all;

  const coachDnaBaselines = isHistorical2025Regime
    ? eraBaselinesMap["2025"] ?? teamsIndex.league_baselines_by_era.all
    : baselines;

  // Sub-swap propagation for Priority Denials ("How to Win") and Target-Ban Protection
  const displayedHowToWin = useMemo(() => {
    const subSwapped = ROLES.some(
      (r) => focusedLineup[r]?.player_id !== focusedTeam.active_lineup[r]?.player_id
    );
    if (!subSwapped) return focusedTeam.how_to_win;
    const activeNames = new Set(
      Object.values(focusedLineup)
        .filter(Boolean)
        .map((p) => p.player_name)
    );
    return focusedTeam.how_to_win.filter((c) => activeNames.has(c.player_name));
  }, [focusedTeam.how_to_win, focusedTeam.active_lineup, focusedLineup]);

  const protectTargetTeam = compareMode ? ourTeam : focusedTeam;
  const protectTargetLineup = compareMode ? ourLineup : focusedLineup;
  const displayedProtectPicks = useMemo(() => {
    const subSwapped = ROLES.some(
      (r) => protectTargetLineup[r]?.player_id !== protectTargetTeam.active_lineup[r]?.player_id
    );
    const baseList = protectTargetTeam.protect_our_picks.filter((p) => p.player_wr >= 0.5);
    const list = subSwapped
      ? baseList.filter((p) =>
          Object.values(protectTargetLineup).some((pl) => pl?.player_name === p.player_name)
        )
      : baseList;
    return list.slice(0, 5);
  }, [protectTargetTeam, protectTargetLineup]);

  const openReceipts = (title: string, subtitle: string, ids?: number[], champ?: string) => {
    if (!ids || ids.length === 0) {
      if (champ) {
        onOpenFilmRoom({
          teamId: focusedTeam.team_id,
          teamName: focusedTeam.team_name,
          champion: champ,
        });
      }
      return;
    }
    onInspectEvidence({
      title,
      subtitle,
      teamId: focusedTeam.team_id,
      teamName: focusedTeam.team_name,
      champion: champ,
      receiptIds: ids,
      gameLog: focusedTeam.game_log,
    });
  };

  const renderScenarioProofPill = (
    label: string,
    title: string,
    subtitle: string,
    ids: number[] | undefined,
    champ: string
  ) => {
    if (ids && ids.length > 0) {
      return (
        <EvidenceReceiptPill
          label={label}
          count={ids.length}
          locale={locale}
          onClick={() => openReceipts(title, subtitle, ids, champ)}
        />
      );
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenFilmRoom({
            teamId: focusedTeam.team_id,
            teamName: focusedTeam.team_name,
            champion: champ,
          });
        }}
        title={t(locale, "film_inspect_champ_hint")}
        className="tactical-btn inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] border border-[#CBD5E1] px-2 py-0.5 text-[11px] font-semibold text-[#0F172A] hover:bg-[#E2E8F0] cursor-pointer tabular-nums"
      >
        <Film className="h-3 w-3 text-[#1D4ED8]" />
        {label}
      </button>
    );
  };

  const archetypeChartData = scenSlice.compositions.archetypes.map((a) => {
    const wrPct = Math.round(a.wr * 100);
    const wins = Math.round(a.wr * a.games);
    const losses = Math.max(0, a.games - wins);
    return {
      name: archetypeLabel(a.archetype, locale),
      wr: wrPct,
      games: a.games,
      share: Math.round(a.share * 100),
      barLabel: `${wrPct}% (${wins}W–${losses}L)`,
    };
  });

  const heroScoutingChamp = useMemo(() => {
    const denial = focusedTeam.how_to_win.find((c) => c.type === "priority_denial" && c.champion)?.champion;
    if (denial && model.champions[denial]) return model.champions[denial];
    const midTop = focusedTeam.active_lineup.mid?.pool?.[0]?.champion;
    if (midTop && model.champions[midTop]) return model.champions[midTop];
    return null;
  }, [focusedTeam, model.champions]);

  return (
    <div className="space-y-7 min-w-0 max-w-full">
      {/* Sleek Searchable 44-Team Switcher Modal */}
      <TeamSwitcherModal
        open={switcherSide !== null}
        title={
          switcherSide === "our"
            ? `${t(locale, "team_switcher_title")} — ${t(locale, "our_team")}`
            : `${t(locale, "team_switcher_title")} — ${t(locale, "opponent")}`
        }
        teams={teamsIndex.teams}
        selectedTeamId={switcherSide === "our" ? ourTeam.team_id : oppTeam.team_id}
        onSelect={(tid) => (switcherSide === "our" ? onSelectOurTeam(tid) : onSelectOppTeam(tid))}
        onClose={() => setSwitcherSide(null)}
        locale={locale}
      />

      {/* Loading Indicator for Lazy Team Fetch */}
      {loadingTeamId && (
        <div className="rounded-2xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 px-4 py-2.5 text-[12.5px] font-medium text-[#7DD3FC]">
          {t(locale, "loading_team")}
        </div>
      )}

      {/* 1. CINEMATIC TEAM DOSSIER BENTO STAGE (Dynamic Signature Champion Splash + Frosted Controls) */}
      <div className="obsidian-stage relative rounded-[30px] overflow-hidden">
        {heroScoutingChamp && (
          <ChampSplashBackdrop
            key={heroScoutingChamp.name}
            name={heroScoutingChamp.name}
            ddKey={heroScoutingChamp.dd_key}
            variant="hero"
          />
        )}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -left-20 -top-20 h-64 w-64 rounded-full blur-[90px] ${
            compareMode ? "bg-[#F43F5E]/18" : "bg-[#38BDF8]/18"
          }`}
        />

        <div className="relative z-10 p-4 sm:p-8 space-y-5 sm:space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 min-w-0">
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              {!isTeamTagRedundant(focusedTeam.team_name) && (
                <TeamCrest name={focusedTeam.team_name} region={activeExplorer.region} size="lg" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                  <h1 className="font-broadcast text-[30px] sm:text-[48px] font-extrabold uppercase tracking-[-0.015em] text-white leading-[0.95] break-words">
                    {focusedTeam.team_name}
                  </h1>
                  <span className="bento-glass rounded-full px-3 py-1 font-mono text-[11.5px] font-semibold text-white tabular-nums">
                    Elo {Math.round(focusedTeam.elo)}
                  </span>
                  {focusedTeam.tier === "tier2" && (
                    <span
                      title="Tier-2 / Promotion teams compete primarily within Tier-2 / Promo brackets; compare Elo within league rather than directly against Tier-1 leagues."
                      className="rounded-full border border-amber-400/45 bg-amber-500/20 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-amber-200"
                    >
                      Tier-2 / Promo · Within-League Elo
                    </span>
                  )}
                  {compareMode && (
                    <button
                      type="button"
                      onClick={() => setSwitcherSide("our")}
                      className="tactical-btn inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/18 border border-[#38BDF8]/35 px-3 py-1 text-[12px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/28 cursor-pointer backdrop-blur-md"
                    >
                      <span>vs {ourTeam.team_name}</span>
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#CBD5E1]">
                  <span className="font-medium text-white">{activeExplorer.region}</span>
                  <span className="text-[#64748B]">·</span>
                  <span>
                    Head Coach:{" "}
                    <strong className="font-semibold text-white">
                      {focusedTeam.coach_dna.active_regime.head_coach}
                    </strong>
                  </span>
                  <span className="text-[#64748B]">·</span>
                  <span className="text-[#94A3B8]">
                    {eraScope === "active"
                      ? `${focusedTeam.active_era_label} Active Season`
                      : t(locale, "era_all_time")}
                  </span>
                </div>
              </div>
            </div>

            {/* Primary Controls: Mode + Era + Luminous Live Draft CTA */}
            <div className="flex flex-wrap items-center gap-2.5 max-w-full">
              <SegmentedTabs
                layoutId="scouting-compare-mode"
                value={compareMode ? "h2h" : "single"}
                onChange={(v) => setCompareMode(v === "h2h")}
                size="xs"
                options={[
                  { id: "h2h", label: t(locale, "mode_head_to_head") },
                  { id: "single", label: t(locale, "mode_single_team") },
                ]}
              />

              {focusedTeam.has_dual_era && (
                <SegmentedTabs
                  layoutId="scouting-era-scope"
                  value={eraScope}
                  onChange={(v) => setEraScope(v)}
                  size="xs"
                  options={[
                    { id: "active", label: "2026", badge: `${focusedTeam.games_2026} games` },
                    {
                      id: "all_time",
                      label: "All",
                      badge: `${focusedTeam.macro.all_time_games} games`,
                    },
                  ]}
                />
              )}

              <button
                type="button"
                onClick={onNavigateCockpit}
                className="tactical-btn inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-2.5 text-[13px] font-bold text-[#05070B] shadow-[0_8px_28px_-6px_rgba(56,189,248,0.5)] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{t(locale, "simulate_in_cockpit")}</span>
              </button>
            </div>
          </div>

          {/* Clean Frosted Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.1] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSwitcherSide(compareMode ? "opp" : "our")}
                className="bento-glass tactical-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.14] hover:text-white cursor-pointer"
              >
                <Search className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Switch Team</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onOpenFilmRoom({
                    teamId: focusedTeam.team_id,
                    teamName: focusedTeam.team_name,
                  })
                }
                className="bento-glass tactical-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.14] hover:text-white cursor-pointer"
              >
                <Film className="h-3.5 w-3.5 text-[#A78BFA]" />
                <span>Matches & Film</span>
              </button>

              <button
                type="button"
                onClick={() => setNotesOpen((v) => !v)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12px] font-medium cursor-pointer backdrop-blur-md ${
                  notesOpen || focusedTeamNotes.length > 0
                    ? "border-[#FBBF24]/45 bg-[#FBBF24]/18 text-[#FDE68A]"
                    : "border-white/[0.12] bg-black/35 text-[#E2E8F0] hover:bg-white/[0.14] hover:text-white"
                }`}
              >
                <StickyNote className="h-3.5 w-3.5" />
                <span>
                  Notes
                  {focusedTeamNotes.length > 0 ? ` (${focusedTeamNotes.length})` : ""}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopyExecBrief}
                className="bento-glass tactical-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.14] hover:text-white cursor-pointer"
              >
                <ClipboardCopy className="h-3.5 w-3.5 text-[#94A3B8]" />
                <span>{t(locale, "exec_coach_brief_btn")}</span>
              </button>
            </div>

            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={onNavigatePlayers}
                className="rounded-full px-3 py-1 text-[12px] font-medium text-[#CBD5E1] hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                {t(locale, "nav_players")} →
              </button>
              <button
                type="button"
                onClick={onNavigatePlanner}
                className="rounded-full px-3 py-1 text-[12px] font-medium text-[#CBD5E1] hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                {t(locale, "nav_planner")} →
              </button>
            </div>
          </div>

        {/* Optional Pinned Team Coach Notes Drawer */}
        {(notesOpen || focusedTeamNotes.length > 0) && (
          <div className="rounded-xl border border-[#FBBF24]/25 bg-[#0B0B0F] px-3.5 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#FDE68A]">
                <StickyNote className="h-3.5 w-3.5" />
                {focusedTeam.team_name} Coach Prep Notes ({focusedTeamNotes.length})
              </span>
              <button
                type="button"
                onClick={() => setNotesOpen((v) => !v)}
                className="text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                {notesOpen ? "Collapse" : "Add Note"}
              </button>
            </div>
            {focusedTeamNotes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {focusedTeamNotes.map((n) => (
                  <div
                    key={n.id}
                    className="inline-flex items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-[#E4E4E7]"
                  >
                    <span>{n.text}</span>
                    {onDeleteCoachNote && (
                      <button
                        type="button"
                        onClick={() => onDeleteCoachNote(n.id)}
                        aria-label="Delete note"
                        className="text-[#71717A] hover:text-[#FCA5A5] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {notesOpen && onAddCoachNote && (
              <form onSubmit={handleAddFocusedTeamNote} className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  id="scouting-team-coach-note"
                  name="scouting-team-coach-note"
                  aria-label={`Coaching cue for ${focusedTeam.team_name}`}
                  type="text"
                  value={teamNoteText}
                  onChange={(e) => setTeamNoteText(e.target.value)}
                  placeholder={`Pin a coaching cue for ${focusedTeam.team_name} (surfaces in Live Draft & Stage Sheet)...`}
                  className="min-w-0 w-full sm:w-auto sm:min-w-[220px] flex-1 rounded-lg border border-white/10 bg-[#0B101C]/90 px-2.5 py-1.5 text-[11.5px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]/40 focus:outline-none"
                />
                <button
                  type="submit"
                  className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-[11.5px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Pin</span>
                </button>
              </form>
            )}
          </div>
        )}

        {/* 7-Scenario Sliding Filter Ribbon (Immediately flashes KPIs & refreshes active tab!) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0 max-w-full">
          {eraScope === "all_time" ? (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-xl bg-[var(--bg-hover)] px-3 py-1.5 border border-[var(--border-subtle)] text-[11.5px] text-[var(--ink-secondary)]">
              <span className="font-semibold text-[var(--ink-primary)]">
                All-Time Aggregate ({summ.games} games)
              </span>
              <span className="text-[var(--ink-muted)]">·</span>
              <span>
                Side &amp; pick-order scenario filters apply to the{" "}
                <button
                  type="button"
                  onClick={() => setEraScope("active")}
                  className="font-semibold text-[var(--accent-blue)] underline underline-offset-2 cursor-pointer"
                >
                  {focusedTeam.active_era_label} Active Season
                </button>{" "}
                scope.
              </span>
            </div>
          ) : (
            <div className="max-w-full overflow-x-auto">
              <div
                role="group"
                aria-label="Scenario slices"
                className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[var(--bg-hover)] p-1 border border-[var(--border-subtle)]"
              >
                {SCENARIO_KEYS.filter((sk) => {
                  if (sk === "red_fp" && focusedTeam.has_2026 === false) {
                    const cnt = getScenarioSlice(activeExplorer, sk)?.summary.games ?? 0;
                    return cnt > 0;
                  }
                  return true;
                }).map((sk) => {
                  const cnt = getScenarioSlice(activeExplorer, sk)?.summary.games ?? 0;
                  const isDisabled = cnt === 0 && sk !== "all";
                  const active = scenario === sk;
                  const disabledTitle = isDisabled
                    ? "No games recorded in this scenario"
                    : undefined;
                  return (
                    <span key={sk} title={disabledTitle} className="inline-flex">
                      <button
                        type="button"
                        disabled={isDisabled}
                        title={disabledTitle}
                        aria-pressed={active}
                        onClick={() => setScenario(sk)}
                        className={`relative rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          active
                            ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-bold shadow-[0_1px_3px_rgba(14,16,20,0.12)] border border-[var(--border-subtle)]"
                            : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span>{scenarioLabel(sk, locale)}</span>
                          <span
                            className={`font-mono text-[10.5px] ${
                              active
                                ? "text-[var(--accent-blue)] font-semibold"
                                : "text-[var(--ink-muted)]"
                            }`}
                          >
                            ({cnt})
                          </span>
                        </span>
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
          {scenario !== "all" && (
            <button
              type="button"
              onClick={() => setScenario("all")}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-[#38BDF8]/14 border border-[#38BDF8]/30 px-2.5 py-1 text-[11px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
            >
              <span>
                Active Slice: {scenarioLabel(scenario, locale)} ({summ.games} {summ.games === 1 ? "game" : "games"}) · Reset
              </span>
            </button>
          )}
        </div>

        {/* 6 Synchronized Telemetry KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <KpiMetricTile
            label={t(locale, "win_rate")}
            value={`${Math.round(summ.wr * 100)}%`}
            sub={
              ourScenSumm
                ? `${fmtWL(summ.wins, summ.games - summ.wins, locale)} · ${ourShort} ${Math.round(ourScenSumm.wr * 100)}%`
                : `${fmtWL(summ.wins, summ.games - summ.wins, locale)} · ${fmtMinSec(summ.avg_duration_sec)}`
            }
            tone={summ.wr >= 0.55 ? "emerald" : summ.wr < 0.45 ? "ruby" : "neutral"}
          />
          <KpiMetricTile
            label={t(locale, "avg_gd14")}
            value={
              summ.avg_gd14 !== null
                ? `${summ.avg_gd14 >= 0 ? "+" : ""}${summ.avg_gd14}g`
                : "—"
            }
            sub={
              ourScenSumm && ourScenSumm.avg_gd14 !== null
                ? `${ourShort}: ${ourScenSumm.avg_gd14 >= 0 ? "+" : ""}${ourScenSumm.avg_gd14}g`
                : summ.avg_gd10 !== null
                  ? `GD@10m: ${summ.avg_gd10 >= 0 ? "+" : ""}${summ.avg_gd10}g`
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
              ourScenSumm && ourScenSumm.avg_vision_per_min !== null
                ? `${ourShort}: ${ourScenSumm.avg_vision_per_min.toFixed(2)}`
                : summ.avg_forward_pct !== null
                  ? `${t(locale, "forward_pct")}: ${summ.avg_forward_pct.toFixed(1)}%`
                  : `${t(locale, "vs_league")} ${baselines.vision_per_min ?? 9.6}`
            }
            tone="blue"
          />
          <KpiMetricTile
            label={t(locale, "first_turret")}
            value={`${Math.round(summ.first_turret_rate * 100)}%`}
            sub={
              ourScenSumm
                ? `${ourShort}: ${Math.round(ourScenSumm.first_turret_rate * 100)}% · FB ${Math.round(summ.first_blood_rate * 100)}%`
                : `${t(locale, "first_blood")}: ${Math.round(summ.first_blood_rate * 100)}%`
            }
            tone="neutral"
          />
          <KpiMetricTile
            label={
              eraScope === "all_time"
                ? "Voidgrubs Control (6:00/8:00)"
                : focusedTeam.has_2026
                  ? t(locale, "first_grubs")
                  : "Voidgrubs Control (6:00/8:00)"
            }
            value={`${Math.round(summ.first_grubs_rate * 100)}%`}
            sub={
              ourScenSumm
                ? `${ourShort}: ${Math.round(ourScenSumm.first_grubs_rate * 100)}% · Herald ${Math.round(summ.herald_rate * 100)}%`
                : `Herald: ${Math.round(summ.herald_rate * 100)}%`
            }
            tone="neutral"
          />
          <KpiMetricTile
            label={t(locale, "first_dragon")}
            value={`${Math.round(summ.first_dragon_rate * 100)}%`}
            sub={
              ourScenSumm
                ? `${ourShort}: ${Math.round(ourScenSumm.first_dragon_rate * 100)}% · Soul ${Math.round(summ.dragon_soul_rate * 100)}%`
                : `${t(locale, "dragon_soul")}: ${Math.round(summ.dragon_soul_rate * 100)}%`
            }
            tone={summ.dragon_soul_rate >= 0.3 ? "emerald" : "neutral"}
          />
        </div>

        </div>

        {/* 5 Broadcast Underline Sub-Tabs with Sliding Electric-Sky Indicator */}
        <div className="bg-[#080B12]/70 px-3 sm:px-6 overflow-x-auto max-w-full">
          <SegmentedTabs
            layoutId="scouting-subtabs"
            variant="underline"
            surface="dark"
            value={subTab}
            onChange={(id) => setSubTab(id)}
            options={[
              { id: "overview", label: t(locale, "tab_overview") },
              { id: "flow", label: t(locale, "tab_draft_flow") },
              { id: "roster", label: t(locale, "tab_picks_roster") },
              { id: "comps", label: t(locale, "tab_comps_duos") },
              { id: "macro", label: t(locale, "tab_rift_macro") },
            ]}
          />
        </div>
      </div>

      {/* Smooth Animated Sub-Tab & Scenario Body */}
      <StageReveal transitionKey={`${focusedTeam.team_id}-${eraScope}-${scenario}-${subTab}`} className="min-w-0">
      {/* ================= SUB-TAB 1: OVERVIEW & MATCHUP ================= */}
      {subTab === "overview" && (
        <div className="space-y-5 min-w-0">
          <LeagueVulnerabilityRadar
            teamsIndex={teamsIndex}
            ourTeamId={ourTeam.team_id}
            oppTeamId={oppTeam.team_id}
            model={model}
            locale={locale}
            onSelectOpponentOnly={(tid) => onSelectOppTeam(tid)}
            onSelectOpponentAndPlan={(tid) => {
              if (onSelectOpponentAndPlan) {
                onSelectOpponentAndPlan(tid);
              } else {
                onSelectOppTeam(tid);
                onNavigatePlanner();
              }
            }}
          />

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 min-w-0">
          {/* Left 7 Cols: Priority Denials ("How to Win" + When Burned Fallback) & Tells */}
          <div className="xl:col-span-7 space-y-6 min-w-0">
            {/* Priority Denials & Fearless Pinches */}
            <div className="bento-card rounded-[26px] p-5 min-w-0">
              <SectionHeading
                title={`${t(locale, "how_to_win_heading")} · ${focusedTeam.team_name}`}
                right={
                  <span className="rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9.5px] text-[#8E8E99]">
                    {t(locale, "scope_all_games")}
                  </span>
                }
                subtitle="Active starter win-rate impact with empirical 'When Burned' fallbacks."
              />
              {displayedHowToWin.length === 0 ? (
                <div className="luxury-card rounded-xl px-4 py-5 text-[12.5px] text-[#94A3B8] leading-relaxed">
                  No standout priority denial or pinch cards for {possessive(focusedTeam.team_name)} active
                  starters (low match sample or no single-champion win-rate lift outlier). Focus on
                  Phase-2 open-role pinches and live patch threats.
                </div>
              ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {displayedHowToWin.map((card, idx) => (
                  <div key={idx} className="luxury-card rounded-xl p-3.5 space-y-2.5">
                    {card.type === "priority_denial" && card.champion ? (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenFilmRoom({
                                champion: card.champion,
                                playerName: card.player_name,
                                teamId: focusedTeam.team_id,
                                teamName: focusedTeam.team_name,
                                role: card.role,
                              })
                            }
                            title={t(locale, "film_inspect_champ_hint")}
                            className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
                          >
                            <ChampAvatar
                              name={card.champion}
                              ddKey={model.champions[card.champion]?.dd_key}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-display text-[17px] font-semibold uppercase text-[#F6F5F1] group-hover:text-[#7DD3FC] transition-colors">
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
                          </button>
                          <EvidenceReceiptPill
                            label={`${card.with_k}/${card.with_n}`}
                            count={card.receipt_ids?.length ?? 0}
                            locale={locale}
                            onClick={() =>
                              openReceipts(
                                `${card.player_name} — ${card.champion}`,
                                `${Math.round((card.with_wr ?? 0) * 100)}% WR (${card.with_k}/${card.with_n} games)`,
                                card.receipt_ids,
                                card.champion
                              )
                            }
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.025] px-2.5 py-1.5 font-mono text-[11px] tabular-nums">
                          <span
                            title={`90% Wilson confidence interval: [${Math.round((card.wilson_90?.[0] ?? 0) * 100)}–${Math.round((card.wilson_90?.[1] ?? 1) * 100)}%]`}
                            className="cursor-help"
                          >
                            WR <strong className="text-[#34D399]">{Math.round((card.with_wr ?? 0) * 100)}%</strong>{" "}
                            <span className="text-[#71717A]">
                              ({card.with_k}/{card.with_n} games)
                            </span>
                          </span>
                          <span
                            title="Empirical Bayes shrunk (κ=4 toward player's baseline) win-rate drop when denied — prevents small-sample exaggeration."
                            className="text-[#FB7185] cursor-help"
                          >
                            −{Math.round((card.wr_drop_when_denied ?? 0) * 100)}
                            <Pp /> denied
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
                          {(() => {
                            const rolePool = focusedTeam.active_lineup?.[card.role as Role]?.pool ?? [];
                            const ge3 = rolePool.filter((p) => p.games >= 3);
                            const winningGe3 = ge3.filter((p) => p.wins > 0);
                            const zeroWrTraps = ge3.filter((p) => p.wins === 0);
                            if (ge3.length > 0 && winningGe3.length < ge3.length) {
                              const exclNote =
                                zeroWrTraps.length > 0
                                  ? `; excl. ${zeroWrTraps
                                      .slice(0, 2)
                                      .map((z) => `0W–${z.games}L ${z.champion}`)
                                      .join(", ")}`
                                  : "";
                              return `Only ${winningGe3.length} winning comfort ${winningGe3.length === 1 ? "champion" : "champions"} (${ge3.length} total 3+ games${exclNote}) in active era (${card.played_distinct} distinct played).`;
                            }
                            return `Only ${card.comfort_count_ge3} comfort ${card.comfort_count_ge3 === 1 ? "champion" : "champions"} (3+ games) in active era (${card.played_distinct} distinct played).`;
                          })()}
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
              )}
            </div>

            {/* Direct Head-to-Head Matchup History (explicitly oriented to the currently inspected team!) */}
            {h2hRecord && (() => {
              const viewingOpp = focusedTeam.team_id === oppTeam.team_id;
              const focusName = viewingOpp ? oppTeam.team_name : ourTeam.team_name;
              const otherName = viewingOpp ? ourTeam.team_name : oppTeam.team_name;
              const focusShort = shortTeamLabel(
                viewingOpp ? oppTeam : ourTeam,
                viewingOpp ? ourTeam : oppTeam,
                focusName
              );
              const seriesW = viewingOpp ? h2hRecord.series_losses : h2hRecord.series_wins;
              const seriesL = viewingOpp ? h2hRecord.series_wins : h2hRecord.series_losses;
              const gamesW = viewingOpp ? h2hRecord.games - h2hRecord.wins : h2hRecord.wins;
              const gamesL = viewingOpp ? h2hRecord.wins : h2hRecord.games - h2hRecord.wins;
              return (
              <div className="bento-card rounded-[26px] p-5 space-y-3.5">
                <SectionHeading
                  title={`${t(locale, "h2h_history_heading")}: ${focusName} vs ${otherName}`}
                  right={
                    <span className="rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#7DD3FC] tabular-nums">
                      {focusShort}: {seriesW}–{seriesL} Series ({gamesW}W–{gamesL}L)
                    </span>
                  }
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono text-[11px]">
                  <div className="luxury-card rounded-lg p-3">
                    <div className="text-[9.5px] uppercase text-[#38BDF8] mb-1">
                      {ourTeam.team_name} Top Bans vs {oppTeam.team_name}
                    </div>
                    <div className="text-[#F6F5F1]">{h2hRecord.bans_by_us.join(" · ") || "—"}</div>
                  </div>
                  <div className="luxury-card rounded-lg p-3">
                    <div className="text-[9.5px] uppercase text-[#7DD3FC] mb-1">
                      {oppTeam.team_name} Top Bans vs {ourTeam.team_name}
                    </div>
                    <div className="text-[#F6F5F1]">{h2hRecord.bans_by_opp.join(" · ") || "—"}</div>
                  </div>
                </div>
                {h2hRecord.recent.length > 0 && (
                  <div className="space-y-1.5">
                    {h2hRecord.recent.map((rg, idx) => {
                      const focusWon = viewingOpp ? !rg.won : rg.won;
                      const focusSide = viewingOpp
                        ? rg.side === "B"
                          ? "Red"
                          : "Blue"
                        : rg.side === "B"
                          ? "Blue"
                          : "Red";
                      const focusFp = viewingOpp ? !rg.fp : rg.fp;
                      const focusGd14 =
                        rg.gd14 !== null ? (viewingOpp ? -rg.gd14 : rg.gd14) : null;
                      return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() =>
                          onOpenFilmRoom({
                            teamId: focusedTeam.team_id,
                            teamName: focusedTeam.team_name,
                            initialMatchHint: {
                              date: rg.date,
                              oppName: otherName,
                              gameNumber: rg.gnum,
                            },
                          })
                        }
                        className="tactical-btn luxury-card w-full rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-left text-[11.5px] hover:border-[#38BDF8]/45 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 font-mono text-[10.5px]">
                          <span className={`rounded px-1.5 py-0.5 font-bold ${focusWon ? "bg-[#10B981]/18 text-[#34D399]" : "bg-[#E5485E]/15 text-[#FB7185]"}`}>
                            {focusShort} {focusWon ? "W" : "L"}
                          </span>
                          <span className="text-[#8E8E99]">{rg.date} · Game {rg.gnum} · {focusSide}/{focusFp ? "FP" : "SP"}</span>
                          {focusGd14 !== null && (
                            <span className={focusGd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                              GD@14m {focusGd14 >= 0 ? "+" : ""}{focusGd14}g
                            </span>
                          )}
                        </div>
                        {(() => {
                          const focusPicks = viewingOpp
                            ? (rg.opp_picks && rg.opp_picks.length > 0 ? rg.opp_picks : rg.our_picks)
                            : rg.our_picks;
                          const picksOwner =
                            viewingOpp && rg.opp_picks && rg.opp_picks.length > 0
                              ? focusName
                              : ourTeam.team_name;
                          return focusPicks && focusPicks.length > 0 ? (
                            <div className="flex items-center gap-1" title={`${picksOwner} draft`}>
                              {focusPicks.slice(0, 5).map((ch) => (
                                <ChampAvatar key={ch} name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" className="!w-5 !h-5" />
                              ))}
                            </div>
                          ) : null;
                        })()}
                      </button>
                      );
                    })}
                  </div>
                )}
              </div>
              );
            })()}

            {/* Fearless Draft Games 1-2 vs Games 3-5 Adaptation Card */}
            {fShift && (fShift.g12_games > 0 || fShift.g35_games > 0) && (
              <div className="bento-card rounded-[26px] p-5 space-y-3.5">
                <SectionHeading
                  title={`${t(locale, "fearless_shift_heading")} · ${focusedTeam.team_name}`}
                  right={
                    fShift.wr_delta !== null ? (
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                          fShift.wr_delta >= 0
                            ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#34D399]"
                            : "border-[#E5485E]/35 bg-[#E5485E]/12 text-[#FB7185]"
                        }`}
                      >
                        Games 3–5 Δ {fShift.wr_delta >= 0 ? "+" : ""}
                        {Math.round(fShift.wr_delta * 100)}
                        <Pp /> WR
                      </span>
                    ) : null
                  }
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[11px] tabular-nums">
                  <div className="luxury-card rounded-lg p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[#8E8E99]">
                      <span>Games 1–2 (Core Meta)</span>
                      <span>n={fShift.g12_games} games</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[17px] font-semibold text-[#F6F5F1]">
                        {fShift.g12_wr !== null ? `${Math.round(fShift.g12_wr * 100)}% WR` : "—"}
                      </span>
                      <span className={(fShift.g12_avg_gd14 ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                        GD@14m {fShift.g12_avg_gd14 !== null ? `${fShift.g12_avg_gd14 >= 0 ? "+" : ""}${fShift.g12_avg_gd14}g` : "—"}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#A1A1AA]">
                      {fShift.distinct_g12} champs ·{" "}
                      {fShift.g12_top_champs.slice(0, 4).map((c) => c.champion).join(", ")}
                    </div>
                  </div>
                  <div className="luxury-card rounded-lg border-[#38BDF8]/25 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[#38BDF8]">
                      <span>Games 3–5 (Deep Fearless)</span>
                      <span>n={fShift.g35_games} games</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[17px] font-semibold text-[#7DD3FC]">
                        {fShift.g35_wr !== null ? `${Math.round(fShift.g35_wr * 100)}% WR` : "—"}
                      </span>
                      <span className={(fShift.g35_avg_gd14 ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                        GD@14m {fShift.g35_avg_gd14 !== null ? `${fShift.g35_avg_gd14 >= 0 ? "+" : ""}${fShift.g35_avg_gd14}g` : "—"}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#A1A1AA]">
                      {fShift.distinct_g35} champs ·{" "}
                      {fShift.g35_top_champs.slice(0, 4).map((c) => c.champion).join(", ") || "—"}
                    </div>
                  </div>
                </div>
                {activeExplorer.game_number_splits &&
                  activeExplorer.game_number_splits.length > 0 && (
                    <div
                      className={`grid grid-cols-1 gap-2 pt-1 font-mono text-[10.5px] tabular-nums ${
                        activeExplorer.game_number_splits.length === 3
                          ? "sm:grid-cols-3"
                          : "sm:grid-cols-4"
                      }`}
                    >
                      {activeExplorer.game_number_splits.map((gs) => (
                        <div
                          key={gs.label}
                          className="rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 py-2 space-y-0.5"
                        >
                          <div className="flex items-center justify-between text-[#94A3B8]">
                            <span className="font-semibold text-[#E2E8F0]">{gs.label}</span>
                            <span>{gs.games} {gs.games === 1 ? "game" : "games"}</span>
                          </div>
                          <div className="flex items-baseline justify-between">
                            <span
                              className={
                                gs.wr >= 0.55
                                  ? "font-bold text-[#34D399]"
                                  : gs.wr < 0.45
                                    ? "font-bold text-[#FB7185]"
                                    : "font-bold text-white"
                              }
                            >
                              {Math.round(gs.wr * 100)}% WR
                            </span>
                            {gs.avg_gd14 !== null && gs.avg_gd14 !== undefined && (
                              <span
                                className={
                                  gs.avg_gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                                }
                              >
                                {gs.avg_gd14 >= 0 ? "+" : ""}
                                {Math.round(gs.avg_gd14)}g
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            )}

            {/* Evidence-Graded Draft & Macro Tells (Signed Positive & Negative Z + Clickable Receipts!) */}
            <div className="bento-card rounded-[26px] p-5">
              <SectionHeading
                title={t(locale, "tells_heading")}
                subtitle="Standout habits vs. league average · click any k/n badge to inspect official match receipts."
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
                        <div
                          title={`z=${tl.z_score >= 0 ? `+${tl.z_score}` : tl.z_score} · 90% Wilson CI [${Math.round(tl.wilson_90[0] * 100)}–${Math.round(tl.wilson_90[1] * 100)}%]`}
                          className="font-mono text-[10.5px] text-[#8E8E99] tabular-nums cursor-help"
                        >
                          {Math.round(tl.rate * 100)}% vs {t(locale, "vs_league")}{" "}
                          {Math.round(tl.league_rate * 100)}% ·{" "}
                          <span className={tl.z_score < 0 ? "text-[#FDA4AF]" : "text-[#6EE7B7]"}>
                            {tl.z_score >= 2.0
                              ? "Strong habit"
                              : tl.z_score >= 0
                                ? "Above league avg"
                                : tl.z_score <= -2.0
                                  ? "Strongly below avg"
                                  : "Below league avg"}
                          </span>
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
                            `${Math.round(tl.rate * 100)}% (${tl.k}/${tl.n} games · z=${tl.z_score >= 0 ? "+" : ""}${tl.z_score})`,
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
          <div className="xl:col-span-5 space-y-6 min-w-0">
            {/* Coaching Staff & Draft DNA */}
            <div className="bento-card rounded-[26px] p-5 space-y-4 min-w-0">
              <SectionHeading
                title={t(locale, "coach_dna_heading")}
                right={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeDnaSlice.sample_games < 15 && (
                      <span
                        title="Low sample size — interpret percentage bars cautiously."
                        className="rounded-md border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300 tabular-nums"
                      >
                        Low sample · n={activeDnaSlice.sample_games} games
                      </span>
                    )}
                    <span className="rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 font-mono text-[10px] text-[#7DD3FC]">
                      {activeRegimeInfo.verified ? t(locale, "verified_regime") : t(locale, "stage_derived_regime")}
                    </span>
                  </div>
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
                          ? "border-[#38BDF8]/55 bg-[#38BDF8]/14 text-[#7DD3FC]"
                          : "border-white/[0.08] bg-white/[0.035] text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {rg.head_coach} · {rg.era_label} ({rg.games} {rg.games === 1 ? "game" : "games"})
                    </button>
                  ))}
                </div>
              )}

              <div className="luxury-card rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#F6F5F1]">{activeRegimeInfo.head_coach}</div>
                  <div className="font-mono text-[10.5px] text-[#8E8E99]">
                    {activeRegimeInfo.era_label} · {activeRegimeInfo.wins}W–{activeRegimeInfo.games - activeRegimeInfo.wins}L ({Math.round((activeRegimeInfo.wins / Math.max(1, activeRegimeInfo.games)) * 100)}%) · n={activeRegimeInfo.games} games
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenFilmRoom({
                        teamId: focusedTeam.team_id,
                        teamName: focusedTeam.team_name,
                        coachName: activeRegimeInfo.head_coach,
                      })
                    }
                    className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-2 py-1 font-mono text-[10px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
                  >
                    <Film className="h-3 w-3" />
                    {t(locale, "film_inspect_coach_btn")}
                  </button>
                  {compareMode && (
                    <span className="font-mono text-[10px] text-[#7DD3FC]">
                      Blue = {ourTeam.team_name}
                    </span>
                  )}
                </div>
              </div>

              {(() => {
                const isLowDna = activeDnaSlice.sample_games < 15;
                const postLossN = activeDnaSlice.first_selection_2026.post_loss_opportunities;
                const g35N = activeDnaSlice.fearless_g3_plus.games;
                const hasFirstSelectionVal =
                  activeDnaSlice.first_selection_2026.retained_first_pick_rate !== null;
                return (
                  <div className="space-y-3">
                    <CoachDnaBar
                      label={
                        isLowDna
                          ? `${t(locale, "p1_target_ban")} (n=${activeDnaSlice.phase1_bans_n})`
                          : t(locale, "p1_target_ban")
                      }
                      value={activeDnaSlice.phase1_target_ban_rate}
                      baseline={coachDnaBaselines.phase1_target_ban_rate}
                      compareValue={compareMode ? ourTeam.coach_dna.phase1_target_ban_rate : null}
                      locale={locale}
                    />
                    <CoachDnaBar
                      label={
                        isLowDna
                          ? `${t(locale, "p1_meta_ban")} (n=${activeDnaSlice.phase1_bans_n})`
                          : t(locale, "p1_meta_ban")
                      }
                      value={activeDnaSlice.phase1_meta_ban_rate}
                      baseline={coachDnaBaselines.phase1_meta_ban_rate}
                      compareValue={compareMode ? ourTeam.coach_dna.phase1_meta_ban_rate : null}
                      locale={locale}
                    />
                    <CoachDnaBar
                      label={
                        isLowDna
                          ? `${t(locale, "p2_role_pinch")} (n=${activeDnaSlice.phase2_bans_n})`
                          : t(locale, "p2_role_pinch")
                      }
                      value={activeDnaSlice.phase2_role_pinch_rate}
                      baseline={coachDnaBaselines.phase2_role_pinch_rate}
                      compareValue={compareMode ? ourTeam.coach_dna.phase2_role_pinch_rate : null}
                      locale={locale}
                    />
                    <CoachDnaBar
                      label={
                        postLossN > 0 && (isLowDna || postLossN < 15)
                          ? `${t(locale, "first_selection_pref")} (n=${postLossN})`
                          : t(locale, "first_selection_pref")
                      }
                      value={activeDnaSlice.first_selection_2026.retained_first_pick_rate}
                      compareValue={
                        compareMode && !isHistorical2025Regime && hasFirstSelectionVal
                          ? ourTeam.coach_dna.first_selection_2026.retained_first_pick_rate
                          : null
                      }
                      emptyLabel={
                        isHistorical2025Regime
                          ? "Pre-2026 (no First Selection)"
                          : t(locale, "no_post_loss_2026")
                      }
                      locale={locale}
                    />
                    <CoachDnaBar
                      label={
                        isLowDna
                          ? `${t(locale, "comfort_pick_share")} (n=${activeDnaSlice.sample_games} games)`
                          : t(locale, "comfort_pick_share")
                      }
                      value={activeDnaSlice.player_comfort_pick_rate}
                      baseline={coachDnaBaselines.player_comfort_pick_rate}
                      compareValue={compareMode ? ourTeam.coach_dna.player_comfort_pick_rate : null}
                      locale={locale}
                    />
                    <CoachDnaBar
                      label={
                        g35N > 0 && (isLowDna || g35N < 15)
                          ? `${t(locale, "g3_pivot_rate")} (n=${g35N})`
                          : t(locale, "g3_pivot_rate")
                      }
                      value={activeDnaSlice.fearless_g3_plus.archetype_pivot_rate}
                      baseline={coachDnaBaselines.archetype_pivot_rate}
                      compareValue={compareMode ? ourTeam.coach_dna.fearless_g3_plus.archetype_pivot_rate : null}
                      locale={locale}
                    />
                  </div>
                );
              })()}
            </div>

            {/* Target-Ban Protection (True Excess vs Global OP!) */}
            <div className="bento-card rounded-[26px] p-5 min-w-0">
              <SectionHeading
                title={`${t(locale, "self_scout_heading")} · ${compareMode ? ourTeam.team_name : focusedTeam.team_name}`}
                subtitle="Global OP ban rate discounted — surfaces genuine target bans against active starters."
              />
              {displayedProtectPicks.length === 0 ? (
                <div className="luxury-card rounded-xl px-4 py-4 text-[12.5px] text-[#94A3B8] leading-relaxed">
                  No outlier target bans above global meta priority detected for{" "}
                  {possessive(protectTargetTeam.team_name)} active starters.
                </div>
              ) : (
              <div className="space-y-2">
                {displayedProtectPicks.map((p) => (
                  <div
                    key={p.champion}
                    className="luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const targetTm = compareMode ? ourTeam : focusedTeam;
                        onOpenFilmRoom({
                          champion: p.champion,
                          playerName: p.player_name,
                          teamId: targetTm.team_id,
                          teamName: targetTm.team_name,
                          role: p.role,
                        });
                      }}
                      title={t(locale, "film_inspect_champ_hint")}
                      className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
                    >
                      <ChampAvatar
                        name={p.champion}
                        ddKey={model.champions[p.champion]?.dd_key}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#F6F5F1] group-hover:text-[#7DD3FC] transition-colors">
                          {p.champion}{" "}
                          <span className="font-mono text-[10.5px] text-[#8E8E99]">
                            · {p.player_name} ({roleLabel(p.role, locale)})
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-[#34D399]">
                          +{Math.round(p.excess_ban_rate * 100)}% {t(locale, "excess_vs_meta")} ·{" "}
                          {Math.round(p.player_wr * 100)}% WR ({p.player_games} {p.player_games === 1 ? "game" : "games"})
                        </div>
                      </div>
                    </button>
                    <EvidenceReceiptPill
                      label={`${p.banned_against_k}/${p.games_n}`}
                      count={p.receipt_ids?.length ?? 0}
                      locale={locale}
                      onClick={() => {
                        const targetTm = compareMode ? ourTeam : focusedTeam;
                        onInspectEvidence({
                          title: `${p.champion} — ${t(locale, "banned_against_rate")}`,
                          subtitle: `${p.player_name} · ${Math.round(p.ban_against_rate * 100)}% vs ${Math.round(p.global_ban_rate * 100)}% global`,
                          teamId: targetTm.team_id,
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
              )}
            </div>

            {/* 2x2 Side x Order Matrix & Recent Series */}
            <div className="bento-card rounded-[26px] p-5 space-y-4">
              <SectionHeading
                title={
                  eraScope === "all_time"
                    ? "All-Time Side × Pick Order Matrix"
                    : focusedTeam.has_2026
                      ? t(locale, "side_order_matrix_heading")
                      : "2025 Side Matrix (Blue = FP · Red = SP)"
                }
              />
              {(() => {
                const show4Way = focusedTeam.has_2026 !== false;
                const cells = show4Way
                  ? ([
                      ["blue_fp", "Blue + FP", "text-[#7DD3FC]"],
                      ["blue_sp", "Blue + SP", "text-[#7DD3FC]"],
                      ["red_fp", "Red + FP", "text-[#FDA4AF]"],
                      ["red_sp", "Red + SP", "text-[#FDA4AF]"],
                    ] as const)
                  : ([
                      ["blue_fp", "Blue Side (2025 FP)", "text-[#7DD3FC]"],
                      ["red_sp", "Red Side (2025 SP)", "text-[#FDA4AF]"],
                    ] as const);
                return (
                  <div className="grid grid-cols-2 gap-2.5 font-mono">
                    {cells.map(([k, lbl, cls]) => {
                      const cell = activeExplorer.side_order_matrix[k];
                      return (
                        <div key={k} className="luxury-card rounded-lg p-3">
                          <div className="text-[10px] uppercase text-[#8E8E99]">{lbl}</div>
                          <div className={`mt-0.5 text-[18px] font-semibold ${cls}`}>
                            {cell.games > 0 ? `${Math.round(cell.wr * 100)}%` : "—"}
                          </div>
                          <div className="text-[10px] text-[#94A3B8]">
                            {cell.wins}W–{cell.games - cell.wins}L (n={cell.games})
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {compareMode && resolveMatchupEra(ourTeam, oppTeam).hasFirstSelection2026 && (
                <div className="rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.06] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono uppercase tracking-wider text-[#7DD3FC]">
                    <span>{t(locale, "rofs_minimax_title")}</span>
                    <span className="font-bold text-white">
                      {(rofsMinimax.recommended.ourMinimaxProb * 100).toFixed(1)}%{" "}
                      {t(locale, "rofs_minimax_floor")}
                    </span>
                  </div>
                  <div className="text-[12.5px] font-semibold text-white">
                    {rofsMinimax.summaryHeadline}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#CBD5E1]">
                    {rofsMinimax.recommended.oppCounterLabel} · {rofsMinimax.recommended.resultingCellLabel}
                  </p>
                </div>
              )}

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
                        <span className="font-mono text-[10px] text-[#94A3B8] mr-2">{sr.date}</span>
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
        </div>
      )}

      {/* ================= SUB-TAB 2: DRAFT FLOW & BANS ================= */}
      {subTab === "flow" && (
        <div className="space-y-6">
          {/* GOL.gg-Grade Role Pick Priority (Avg Team Pick Slot 1 -> 5) */}
          {flow.role_avg_pick_slot && Object.values(flow.role_avg_pick_slot).some((v) => v != null) && (
            <div className="studio-surface rounded-2xl p-5 space-y-4 min-w-0">
              <SectionHeading
                title={t(locale, "role_pick_priority_heading")}
                subtitle={`1.0 = blind-picked earliest in draft · 5.0 = saved for last-pick counter · ${scenarioLabel(scenario, locale)} (n=${flow.draft_20_n})`}
                right={
                  compareMode && ourScenSlice?.draft_flow.role_avg_pick_slot ? (
                    <span className="font-mono text-[10.5px] text-[#60A5FA]">
                      ● {ourTeam.team_name} vs ● {focusedTeam.team_name}
                    </span>
                  ) : undefined
                }
              />
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                {[...ROLES]
                  .sort(
                    (a, b) =>
                      (flow.role_avg_pick_slot?.[a] ?? 99) - (flow.role_avg_pick_slot?.[b] ?? 99)
                  )
                  .map((r) => {
                    const avgSlot = flow.role_avg_pick_slot?.[r] ?? null;
                    const ourSlot = compareMode
                      ? (ourScenSlice?.draft_flow.role_avg_pick_slot?.[r] ?? null)
                      : null;
                    const pct = avgSlot !== null ? Math.max(0, Math.min(100, ((avgSlot - 1) / 4) * 100)) : 50;
                    const ourPct =
                      ourSlot !== null ? Math.max(0, Math.min(100, ((ourSlot - 1) / 4) * 100)) : null;
                    const tag =
                      avgSlot === null
                        ? "—"
                        : avgSlot <= 2.55
                          ? "Early Blind"
                          : avgSlot >= 3.45
                            ? "Saved Counter"
                            : "Mid Rotation";
                    return (
                      <div key={r} className="rounded-xl bg-white/[0.03] p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[11px] font-bold text-white">
                            {roleLabel(r, locale)}
                          </span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                              avgSlot !== null && avgSlot <= 2.55
                                ? "bg-[#3B82F6]/18 text-[#93C5FD]"
                                : avgSlot !== null && avgSlot >= 3.45
                                  ? "bg-[#10B981]/16 text-[#34D399]"
                                  : "bg-white/[0.06] text-[#A1A1AA]"
                            }`}
                          >
                            {tag}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between font-mono tabular-nums">
                          <span className="text-[20px] font-bold text-white">
                            {avgSlot !== null ? avgSlot.toFixed(2) : "—"}
                          </span>
                          {ourSlot !== null && (
                            <span className="text-[11px] text-[#60A5FA]">
                              {ourShort} {ourSlot.toFixed(2)}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1">
                          <div className="relative h-2 rounded-full bg-white/[0.08]">
                            {ourPct !== null && (
                              <div
                                className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#3B82F6] ring-2 ring-[#09090B]"
                                style={{ left: `${ourPct}%` }}
                                title={`${ourTeam.team_name}: ${ourSlot?.toFixed(2)}`}
                              />
                            )}
                            {avgSlot !== null && (
                              <div
                                className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-[#09090B]"
                                style={{ left: `${pct}%` }}
                                title={`${focusedTeam.team_name}: ${avgSlot.toFixed(2)}`}
                              />
                            )}
                          </div>
                          <div className="flex justify-between font-mono text-[9px] text-[#71717A]">
                            <span><Term id="p1" locale={locale}>P1</Term></span>
                            <span><Term id="blind_counter" locale={locale}>Blind / Counter</Term></span>
                            <span><Term id="p2" locale={locale}>P5</Term></span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* GOLDMINE CARD 1 & 2: Blue B1–B3 vs Red B1–B3 Side-by-Side Bans + Phase-1 Blind vs R5 Counter Role Priority */}
          {(() => {
            const sideSourceExplorer =
              activeExplorer.scenarios.blue || activeExplorer.scenarios.red
                ? activeExplorer
                : focusedTeam.explorer;
            const blueFlow = sideSourceExplorer.scenarios.blue?.draft_flow;
            const redFlow = sideSourceExplorer.scenarios.red?.draft_flow;
            const blueBansBy = blueFlow?.ban_phase_1.bans_by ?? [];
            const redBansBy = redFlow?.ban_phase_1.bans_by ?? [];
            const blueBansAgainst = blueFlow?.ban_phase_1.bans_against ?? [];
            const redBansAgainst = redFlow?.ban_phase_1.bans_against ?? [];
            const blueN = blueFlow?.draft_20_n ?? 0;
            const redN = redFlow?.draft_20_n ?? 0;
            const blueSet = new Set(blueBansBy.slice(0, 6).map((b) => b.champion));
            const redSet = new Set(redBansBy.slice(0, 6).map((b) => b.champion));

            const blindShares = activeDnaSlice.early_blind_role_shares;
            const counterShares = activeDnaSlice.counter_pick_role_shares;
            const hasRoleShares =
              blindShares &&
              counterShares &&
              ROLES.some((r) => (blindShares[r] ?? 0) > 0 || (counterShares[r] ?? 0) > 0);

            const sortedCounterSummary = [...ROLES]
              .map((r) => ({ role: r, pct: Math.round((counterShares?.[r] ?? 0) * 100) }))
              .sort((a, b) => b.pct - a.pct);

            return (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                {/* Goldmine #3A: Blue B1–B3 vs Red B1–B3 Side-by-Side Ban Comparison */}
                {(blueBansBy.length > 0 || redBansBy.length > 0) && (
                  <div className="xl:col-span-7 bento-card rounded-[26px] p-5 space-y-4 min-w-0">
                    <SectionHeading
                      title="Blue vs Red Phase-1 Bans (B1–B3)"
                      subtitle={`Side-specific Phase-1 ban priority for ${focusedTeam.team_name}${
                        eraScope === "all_time" ? " (Active Era split)" : ""
                      }`}
                      right={
                        <span className="font-mono text-[10.5px] text-[#8E8E99] tabular-nums">
                          Blue n={blueN} · Red n={redN}
                        </span>
                      }
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* Blue Side B1-B3 */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
                          <span>Blue Side B1–B3</span>
                          <span className="text-[#8E8E99]">n={blueN} games</span>
                        </div>
                        <div className="space-y-1.5">
                          {blueBansBy.slice(0, 5).map((b) => {
                            const sideOnly = !redSet.has(b.champion);
                            return (
                              <button
                                key={`blue-b1-${b.champion}`}
                                type="button"
                                onClick={() =>
                                  onOpenFilmRoom({
                                    teamId: focusedTeam.team_id,
                                    teamName: focusedTeam.team_name,
                                    champion: b.champion,
                                  })
                                }
                                className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left hover:border-[#38BDF8]/50 cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <ChampAvatar
                                    name={b.champion}
                                    ddKey={model.champions[b.champion]?.dd_key}
                                    size="xs"
                                    banned
                                  />
                                  <span className="truncate text-[12.5px] font-medium text-[#F6F5F1]">
                                    {b.champion}
                                  </span>
                                  {sideOnly && (
                                    <span className="shrink-0 rounded bg-[#38BDF8]/15 px-1.5 py-px font-mono text-[9px] font-semibold text-[#7DD3FC]">
                                      Blue
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-mono text-[11px] font-semibold text-[#7DD3FC] tabular-nums">
                                  {Math.round(b.rate * 100)}%{" "}
                                  <span className="text-[#8E8E99] font-normal">({b.count})</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {blueBansAgainst.length > 0 && (
                          <div className="pt-1 text-[10.5px] font-mono text-[#8E8E99] truncate">
                            Opp bans vs Blue:{" "}
                            <span className="text-[#D4D4D8]">
                              {blueBansAgainst
                                .slice(0, 3)
                                .map((x) => `${x.champion} ${Math.round(x.rate * 100)}%`)
                                .join(" · ")}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Red Side B1-B3 */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#FB7185]">
                          <span>Red Side B1–B3</span>
                          <span className="text-[#8E8E99]">n={redN} games</span>
                        </div>
                        <div className="space-y-1.5">
                          {redBansBy.slice(0, 5).map((b) => {
                            const sideOnly = !blueSet.has(b.champion);
                            return (
                              <button
                                key={`red-b1-${b.champion}`}
                                type="button"
                                onClick={() =>
                                  onOpenFilmRoom({
                                    teamId: focusedTeam.team_id,
                                    teamName: focusedTeam.team_name,
                                    champion: b.champion,
                                  })
                                }
                                className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left hover:border-[#F43F5E]/50 cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <ChampAvatar
                                    name={b.champion}
                                    ddKey={model.champions[b.champion]?.dd_key}
                                    size="xs"
                                    banned
                                  />
                                  <span className="truncate text-[12.5px] font-medium text-[#F6F5F1]">
                                    {b.champion}
                                  </span>
                                  {sideOnly && (
                                    <span className="shrink-0 rounded bg-[#F43F5E]/15 px-1.5 py-px font-mono text-[9px] font-semibold text-[#FDA4AF]">
                                      Red
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-mono text-[11px] font-semibold text-[#FDA4AF] tabular-nums">
                                  {Math.round(b.rate * 100)}%{" "}
                                  <span className="text-[#8E8E99] font-normal">({b.count})</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {redBansAgainst.length > 0 && (
                          <div className="pt-1 text-[10.5px] font-mono text-[#8E8E99] truncate">
                            Opp bans vs Red:{" "}
                            <span className="text-[#D4D4D8]">
                              {redBansAgainst
                                .slice(0, 3)
                                .map((x) => `${x.champion} ${Math.round(x.rate * 100)}%`)
                                .join(" · ")}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Goldmine #3B: Phase-1 Blind vs Phase-2 Last Pick (P5) Role Priority */}
                {hasRoleShares && (
                  <div className="xl:col-span-5 bento-card rounded-[26px] p-5 space-y-4 min-w-0">
                    <SectionHeading
                      title="Phase-1 Blind vs Phase-2 Last Pick (P5) Role Priority"
                      subtitle={`${focusedTeam.team_name} Phase-2 Last Pick (P5): ${sortedCounterSummary
                        .map((x) => `${roleLabel(x.role, locale)} ${x.pct}%`)
                        .join(" · ")}`}
                    />
                    <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-[#8E8E99]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#3B82F6]" />
                        Phase-1 Early Blind
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-[#10B981]" />
                        Phase-2 Last Pick (P5 / SP5)
                      </span>
                    </div>
                    <div className="space-y-3">
                      {(() => {
                        const maxRoleSharePct = Math.max(
                          40,
                          ...ROLES.map((rl) =>
                            Math.max(
                              Math.round((blindShares[rl] ?? 0) * 100),
                              Math.round((counterShares[rl] ?? 0) * 100)
                            )
                          )
                        );
                        return ROLES.map((r) => {
                          const blindPct = Math.round((blindShares[r] ?? 0) * 100);
                          const counterPct = Math.round((counterShares[r] ?? 0) * 100);
                          const isTopCounter = sortedCounterSummary[0]?.role === r && counterPct > 0;
                          const blindBarW =
                            blindPct > 0
                              ? Math.min(100, Math.max(6, Math.round((blindPct / maxRoleSharePct) * 100)))
                              : 0;
                          const counterBarW =
                            counterPct > 0
                              ? Math.min(100, Math.max(6, Math.round((counterPct / maxRoleSharePct) * 100)))
                              : 0;
                          return (
                            <div key={`r5-role-${r}`} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-[#F6F5F1]">
                                  <span>{roleLabel(r, locale)}</span>
                                  {isTopCounter && (
                                    <span className="rounded bg-[#10B981]/16 px-1.5 py-px text-[9px] font-bold text-[#34D399]">
                                      #1 P5
                                    </span>
                                  )}
                                </span>
                                <span className="text-[10.5px]">
                                  <span className="text-[#7DD3FC]">Blind {blindPct}%</span>
                                  <span className="mx-1.5 text-[#52525B]">·</span>
                                  <span className="text-[#34D399] font-semibold">
                                    P5 {counterPct}%
                                  </span>
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div className="h-2 overflow-hidden rounded-full bg-white/[0.07]">
                                  <div
                                    className="h-full rounded-full bg-[#3B82F6]"
                                    style={{ width: `${blindBarW}%` }}
                                  />
                                </div>
                                <div className="h-2 overflow-hidden rounded-full bg-white/[0.07]">
                                  <div
                                    className="h-full rounded-full bg-[#10B981]"
                                    style={{ width: `${counterBarW}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Phase 1 Bans */}
          <div className="bento-card rounded-[26px] p-5 space-y-4">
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
                      {renderScenarioProofPill(
                        `${Math.round(b.rate * 100)}% (${b.count})`,
                        `${t(locale, "phase1_bans_heading")} — ${b.champion}`,
                        `${t(locale, "bans_by_team")} · ${b.count}/${flow.draft_20_n}`,
                        b.receipt_ids,
                        b.champion
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#7DD3FC]">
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
                      {renderScenarioProofPill(
                        `${Math.round(b.rate * 100)}% (${b.count})`,
                        `${b.champion} — ${t(locale, "bans_against_team")}`,
                        `${b.target_player || b.role} · ${b.count}/${flow.draft_20_n}`,
                        b.receipt_ids,
                        b.champion
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Phase 1 Picks */}
          <div className="bento-card rounded-[26px] p-5 space-y-4">
            <SectionHeading title={t(locale, "phase1_picks_heading")} />
            {/* Role Share Ribbon */}
            <div className="grid grid-cols-5 gap-1.5 font-mono text-[10px]">
              {ROLES.map((r) => (
                <div key={r} className="luxury-card rounded-md px-2 py-1.5 text-center">
                  <div className="text-[#8E8E99]">{roleLabel(r, locale)}</div>
                  <div className="mt-0.5 text-[13px] font-semibold text-[#7DD3FC]">
                    {Math.round((flow.pick_phase_1.opening_role_shares[r] ?? 0) * 100)}%
                  </div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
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
                      {renderScenarioProofPill(
                        `${p.wins}–${p.games - p.wins}`,
                        `${p.champion} (${p.slot_label})`,
                        `${p.player} · ${Math.round(p.wr * 100)}% WR`,
                        p.receipt_ids,
                        p.champion
                      )}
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
                      {renderScenarioProofPill(
                        `${p.wins}–${p.games - p.wins}`,
                        `${p.champion} (${p.slot_label})`,
                        `${p.player} · ${Math.round(p.wr * 100)}% WR`,
                        p.receipt_ids,
                        p.champion
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Phase 2 Pinch Bans */}
          <div className="bento-card rounded-[26px] p-5 space-y-4">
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
                      {renderScenarioProofPill(
                        `${Math.round(b.rate * 100)}% (${b.count})`,
                        `${t(locale, "phase2_bans_heading")} — ${b.champion}`,
                        `${b.count}/${flow.draft_20_n}`,
                        b.receipt_ids,
                        b.champion
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#7DD3FC]">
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
                      {renderScenarioProofPill(
                        `${Math.round(b.rate * 100)}% (${b.count})`,
                        `${b.champion} — P2 ${t(locale, "bans_against_team")}`,
                        `${b.count}/${flow.draft_20_n}`,
                        b.receipt_ids,
                        b.champion
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Phase 2 Closing & SP5 Counter */}
          <div className="bento-card rounded-[26px] p-5 space-y-4">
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
                  {renderScenarioProofPill(
                    `${p.wins}–${p.games - p.wins} (${Math.round(p.wr * 100)}%)`,
                    `${p.champion} — ${t(locale, "closing_turn")}`,
                    `${p.player} · ${p.wins}W–${p.games - p.wins}L`,
                    p.receipt_ids,
                    p.champion
                  )}
                </div>
              ))}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 3: PICKS & ROSTER ================= */}
      {subTab === "roster" && (
        <div className="space-y-6">
          {/* Active 5-Lane Starting Lineup */}
          <div className="bento-card rounded-[26px] p-5 min-w-0">
            <SectionHeading
              title={`${t(locale, "active_roster_heading")} · ${focusedTeam.team_name}`}
              subtitle="Active-era starting 5 with per-lane GD@14m, Vision/m, comfort runway, and active-split substitute swapper."
            />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
              {ROLES.map((r) => {
                const pl = focusedLineup[r];
                const roleSubs = focusedTeam.substitutes.filter((s) => s.role === r);
                const starterOrig = (compareMode ? oppSeasonLineup : ourSeasonLineup)[r];
                return (
                  <div key={r} className="luxury-card rounded-xl p-3.5 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
                          {roleLabel(r, locale)}
                        </div>
                        <div className="font-display text-[20px] font-semibold text-[#F6F5F1] leading-tight">
                          {pl.player_name}
                        </div>
                        <div className="font-mono text-[10.5px] text-[#8E8E99] tabular-nums">
                          {pl.games > 0
                            ? `${pl.wins}–${pl.games - pl.wins} (${Math.round(pl.win_rate * 100)}%)`
                            : "No GRID games in this role"}
                        </div>
                      </div>
                      <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] text-[#A1A1AA]">
                        {hasPlayerData(pl) ? `${pl.comfort_count_ge3} comf` : "no data"}
                      </span>
                    </div>

                    {/* Player Telemetry Micro-Strip */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-white/[0.025] px-2.5 py-1.5 font-mono text-[10px] tabular-nums">
                      <div>
                        <span className="text-[#71717A]">GD@14m </span>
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
                        <span className="text-[#71717A]">CW/game </span>
                        <span className="text-[#7DD3FC]">
                          {pl.avg_control_wards !== null && pl.avg_control_wards !== undefined
                            ? pl.avg_control_wards.toFixed(1)
                            : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A]">V/m </span>
                        <span className="text-[#7DD3FC]">
                          {pl.avg_vision_per_min !== null ? pl.avg_vision_per_min.toFixed(2) : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A]">SoloK </span>
                        <span className="text-[#E4E4E7]">
                          {pl.avg_solo_kills !== null && pl.avg_solo_kills !== undefined
                            ? pl.avg_solo_kills.toFixed(2)
                            : "—"}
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
                                ? "bg-[#38BDF8]/20 text-[#7DD3FC] border border-[#38BDF8]/45"
                                : "bg-white/[0.03] text-[#8E8E99] border border-white/10 hover:text-white"
                            }`}
                          >
                            {cand.player_name} ({cand.games} {cand.games === 1 ? "game" : "games"})
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Top Comfort Pool (Click any champion -> Player + Champion Film Room!) */}
                    <div className="space-y-1.5">
                      {pl.pool.slice(0, 6).map((pe) => (
                        <button
                          key={pe.champion}
                          type="button"
                          onClick={() =>
                            onOpenFilmRoom({
                              champion: pe.champion,
                              playerId: pl.player_id,
                              playerName: pl.player_name,
                              teamId: focusedTeam.team_id,
                              teamName: focusedTeam.team_name,
                              role: r,
                            })
                          }
                          title={t(locale, "film_inspect_champ_hint")}
                          className="tactical-btn flex w-full items-center justify-between gap-1.5 rounded-md border border-transparent bg-white/[0.02] px-2 py-1 text-left hover:border-[#38BDF8]/45 hover:bg-[#38BDF8]/[0.08] cursor-pointer"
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
                            {pe.games} {pe.games === 1 ? "game" : "games"} ·{" "}
                            <strong className={pe.raw_wr >= 0.55 ? "text-[#34D399]" : "text-[#D4D4D8]"}>
                              {Math.round(pe.raw_wr * 100)}%
                            </strong>
                          </span>
                        </button>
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
            <div className="xl:col-span-5 bento-card rounded-[26px] p-5">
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

            <div className="xl:col-span-7 bento-card rounded-[26px] p-5 min-w-0 overflow-hidden">
              <SectionHeading
                title={`Champion Pick & GD@14m Table (${scenarioLabel(scenario, locale)})`}
              />
              <div className="overflow-x-auto max-w-full">
                <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                  <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                    <tr>
                      <th className="py-2 pr-2">Champion</th>
                      <th className="py-2 px-2">Player</th>
                      <th className="py-2 px-2">W–L</th>
                      <th className="py-2 px-2">GD@14m</th>
                      <th className="py-2 px-2" title="Picked before (Blind) vs. after (Counter) the opposing laner in the same role">Blind / Ctr</th>
                      <th className="py-2 pl-2 text-right">Proof</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {scenSlice.champion_picks.map((row) => (
                      <tr
                        key={`${row.player}-${row.role}-${row.champion}`}
                        onClick={() =>
                          onOpenFilmRoom({
                            champion: row.champion,
                            playerName: row.player,
                            teamId: focusedTeam.team_id,
                            teamName: focusedTeam.team_name,
                            role: row.role,
                          })
                        }
                        title={t(locale, "film_inspect_champ_hint")}
                        className="hover:bg-[#38BDF8]/[0.07] cursor-pointer transition-colors"
                      >
                        <td className="py-2 pr-2">
                          <div className="flex items-center gap-2">
                            <ChampAvatar name={row.champion} ddKey={model.champions[row.champion]?.dd_key} size="xs" />
                            <span className="font-sans text-[12.5px] font-medium text-[#F6F5F1] underline decoration-white/20 underline-offset-2">
                              {row.champion}
                            </span>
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
                          {renderScenarioProofPill(
                            `${row.picks} ${row.picks === 1 ? "game" : "games"}`,
                            `${row.champion} · ${row.player}`,
                            `${row.wins}W–${row.picks - row.wins}L · ${scenarioLabel(scenario, locale)}`,
                            row.receipt_ids,
                            row.champion
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 4: COMPS & 2V2 DUOS ================= */}
      {subTab === "comps" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Archetype Win Rate Recharts Visual */}
            <div className="lg:col-span-5 bento-card rounded-[26px] p-5">
              <SectionHeading title={t(locale, "archetype_dist_heading")} />
              {archetypeChartData.length === 0 ? (
                <p className="py-8 text-center text-[12px] text-[#71717A]">
                  No 2+ game composition archetype splits logged in this filter slice.
                </p>
              ) : (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={archetypeChartData} layout="vertical" margin={{ left: 8, right: 86, top: 4, bottom: 4 }}>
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
                        labelStyle={{ color: "#F4F5F7", fontWeight: 600 }}
                        itemStyle={{ color: "#E2E8F0" }}
                        formatter={(val, _nm, props) => [`${val}% (${props?.payload?.games ?? 0} games)`, "WR"]}
                      />
                      <Bar dataKey="wr" radius={[0, 5, 5, 0]} barSize={20} isAnimationActive={false}>
                        {archetypeChartData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.wr >= 55 ? "#10B981" : entry.wr < 45 ? "#E5485E" : "#38BDF8"} />
                        ))}
                        <LabelList
                          dataKey="barLabel"
                          position="right"
                          style={{ fill: "#94A3B8", fontSize: 10.5, fontFamily: "ui-monospace, monospace" }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* 2v2 Mid+Jungle & Bot+Support Cores */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(
                [
                  [t(locale, "mid_jungle_duos"), scenSlice.compositions.duos_mid_jungle],
                  [t(locale, "bot_support_duos"), scenSlice.compositions.duos_bot_support],
                ] as const
              ).map(([heading, rows]) => (
                <div key={heading} className="bento-card rounded-[26px] p-5">
                  <SectionHeading title={heading} />
                  {rows.length === 0 ? (
                    <p className="text-[12px] text-[#71717A]">
                      No 2+ game duos in this scenario.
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
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-[#7DD3FC]">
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
          <div className="bento-card rounded-[26px] p-5">
            <SectionHeading title={t(locale, "signature_comps_heading")} />
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {activeExplorer.signature_comps.map((sc, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() =>
                    onOpenFilmRoom({
                      teamId: focusedTeam.team_id,
                      teamName: focusedTeam.team_name,
                      initialMatchHint: {
                        date: sc.date,
                        oppName: sc.opponent,
                        gameNumber: sc.game_number,
                      },
                    })
                  }
                  className="tactical-btn luxury-card rounded-xl p-3.5 space-y-2.5 text-left hover:border-[#38BDF8]/50 cursor-pointer"
                >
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
                  <div className="grid grid-cols-5 gap-1">
                    {ROLES.map((r) => {
                      const cn = sc.lineup[r];
                      return (
                        <div key={r} className="flex flex-col items-center gap-1 min-w-0">
                          <ChampAvatar name={cn} ddKey={model.champions[cn]?.dd_key} size="sm" />
                          <span className="max-w-full truncate font-mono text-[9px] text-[#A1A1AA]">{cn}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-[10px] text-[#8E8E99]">
                    <ArchetypeBadge arch={sc.archetype} locale={locale} />
                    <span>
                      {sc.gd14 !== null ? `GD@14m ${sc.gd14 >= 0 ? "+" : ""}${sc.gd14}g · ` : ""}Patch {sc.patch}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= SUB-TAB 5: RIFT MACRO (0-14M) ================= */}
      {subTab === "macro" && (
        <div className="space-y-5 min-w-0">
          {focusedTeam.has_2026 ? (
            <Season16TimerStrip locale={locale} />
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2 text-[12px] text-[#92400E]">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
              <span>
                2025 Season (Patch 15.x — 1:30 camps, 6:00/8:00 Voidgrubs [15.9+: 8:00], classic Blue = 1st Pick)
              </span>
            </div>
          )}

          {/* GOL.gg-Grade Team Average Gold Diff Trajectory (0m -> 30m: All / Wins / Losses) */}
          {(() => {
            const isGoldCurveFallback = Boolean(
              scenario !== "all" &&
                !summ.avg_gold_curve &&
                activeExplorer.scenarios.all.summary.avg_gold_curve
            );
            const gc = summ.avg_gold_curve ?? activeExplorer.scenarios.all.summary.avg_gold_curve;
            if (!gc || gc.mins.length < 3) return null;
            const chartData = gc.mins.map((m, idx) => ({
              min: `${m}m`,
              all: gc.all[idx],
              wins: gc.wins[idx],
              losses: gc.losses[idx],
            }));
            const fmtGold = (v: number | null | undefined) =>
              v == null ? "—" : `${v >= 0 ? "+" : ""}${v}g`;
            return (
              <div className="studio-surface rounded-2xl p-5 space-y-3.5 min-w-0 overflow-hidden">
                <div className="mb-1 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-[19px] font-extrabold tracking-[-0.025em] text-[var(--ink-primary)]">
                        {t(locale, "team_gold_curve_heading")}
                      </h3>
                      {isGoldCurveFallback && (
                        <span className="inline-flex items-center rounded-md border border-amber-400/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                          Showing All-Games trajectory (side-specific gold curves omitted to stay &lt;4 MB)
                        </span>
                      )}
                    </div>
                    <p className="text-[13px] text-[var(--ink-secondary)]">
                      {focusedTeam.team_name} · Average gold trajectory across All Games (blue), Wins (emerald), and Losses (dashed ruby)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                    {[
                      ["@6m", gc.all[2]],
                      ["@12m", gc.all[4]],
                      ["@15m", gc.all[5]],
                      ["@24m", gc.all[8]],
                    ].map(([lbl, val]) => (
                      <span
                        key={String(lbl)}
                        className="rounded-md bg-white/[0.04] px-2 py-0.5 text-[#D4D4D8]"
                      >
                        <span className="text-[#71717A] mr-1">{lbl}</span>
                        <span
                          className={
                            typeof val === "number" && val >= 0
                              ? "text-[#34D399] font-semibold"
                              : typeof val === "number"
                                ? "text-[#F87171] font-semibold"
                                : "text-[#71717A]"
                          }
                        >
                          {fmtGold(val as number | null)}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="h-[220px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="min"
                        stroke="#71717A"
                        tick={{ fill: "#8E8E99", fontSize: 11 }}
                        axisLine={{ stroke: "rgba(255,255,255,0.08)" }}
                      />
                      <YAxis
                        stroke="#71717A"
                        tick={{ fill: "#8E8E99", fontSize: 11 }}
                        tickFormatter={(v) => `${v > 0 ? "+" : ""}${Math.round(Number(v) / 100) / 10}k`}
                        axisLine={false}
                        width={46}
                      />
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" strokeWidth={1.2} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#111115",
                          border: "1px solid rgba(255,255,255,0.12)",
                          borderRadius: 12,
                          fontSize: 12,
                        }}
                        labelStyle={{ color: "#F4F5F7", fontWeight: 600 }}
                        itemStyle={{ color: "#E2E8F0" }}
                        formatter={(val: unknown, name: unknown) => {
                          const nVal = typeof val === "number" ? `${val >= 0 ? "+" : ""}${val}g` : "—";
                          const lbl =
                            name === "wins"
                              ? "Wins Avg"
                              : name === "losses"
                                ? "Losses Avg"
                                : "All Games";
                          return [nVal, lbl];
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="wins"
                        stroke="#34D399"
                        strokeWidth={2}
                        dot={{ r: 2.5, fill: "#34D399" }}
                        connectNulls
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="all"
                        stroke="#3B82F6"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: "#3B82F6" }}
                        connectNulls
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="losses"
                        stroke="#F87171"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        dot={{ r: 2.5, fill: "#F87171" }}
                        connectNulls
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
            {/* Synchronized RiftMacroMap */}
            <div className="lg:col-span-5 bento-card rounded-[26px] p-5 min-w-0">
              <SectionHeading
                title={
                  focusedTeam.has_2026
                    ? t(locale, "rift_macro_heading")
                    : "Summoner's Rift Telestrator (0–14m · Season 15)"
                }
                subtitle={`${focusedTeam.team_name} · ${scenarioLabel(scenario, locale)} (n=${summ.games})`}
              />
              <RiftMacroMap
                teamName={focusedTeam.team_name}
                macro={focusedTeam.macro}
                scenarioSummary={summ}
                scenarioLabel={scenarioLabel(scenario, locale)}
                perspectiveSide={scenario === "red" ? "red" : scenario === "blue" ? "blue" : undefined}
                season={focusedTeam.has_2026 ? 16 : 15}
                locale={locale}
              />
            </div>

            {/* Right 7 Cols: Warding Discipline, Baron Power Play/Closeout, 2-Player Kill-Assist Synergy & Jungler Reads */}
            <div className="lg:col-span-7 space-y-5 min-w-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Warding & Vision Control (GRID Telemetry Goldmine!) */}
                <div className="bento-card rounded-[26px] p-5 space-y-3">
                  <SectionHeading
                    title={t(locale, "warding_discipline_heading")}
                    right={<Eye className="h-4 w-4 text-[#7DD3FC]" />}
                    subtitle={`${scenarioLabel(scenario, locale)} · n=${summ.games} games`}
                  />
                  <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                    <div className="luxury-card rounded-lg p-2.5">
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "metric_ctrl_wards")}</div>
                      <div className="mt-0.5 text-[17px] font-semibold text-[#7DD3FC]">
                        {summ.avg_control_wards !== null && summ.avg_control_wards !== undefined
                          ? summ.avg_control_wards.toFixed(1)
                          : "—"}
                      </div>
                    </div>
                    <div className="luxury-card rounded-lg p-2.5">
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "metric_wards_cleared")}</div>
                      <div className="mt-0.5 text-[17px] font-semibold text-[#7DD3FC]">
                        {summ.avg_wards_cleared_per_min !== null && summ.avg_wards_cleared_per_min !== undefined
                          ? `${summ.avg_wards_cleared_per_min.toFixed(2)}/m`
                          : "—"}
                      </div>
                    </div>
                    <div className="luxury-card rounded-lg p-2.5">
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">
                        Oracle Lens Swap
                      </div>
                      <div className="mt-0.5 text-[16px] font-semibold text-[#E4E4E7]">
                        {summ.avg_oracle_lens_sec ? fmtMinSec(summ.avg_oracle_lens_sec) : "—"}
                      </div>
                    </div>
                    <div className="luxury-card rounded-lg p-2.5">
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "vision_per_min")}</div>
                      <div className="mt-0.5 text-[16px] font-semibold text-[#34D399]">
                        {summ.avg_vision_per_min !== null ? summ.avg_vision_per_min.toFixed(2) : "—"}
                      </div>
                      {summ.first_scuttle_rate !== undefined && (
                        <div className="text-[9px] text-[#7DD3FC]">
                          {focusedTeam.has_2026 ? t(locale, "metric_first_scuttle") : "3:30 Scuttle %"}: {Math.round(summ.first_scuttle_rate * 100)}%
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Baron Power Play & Lead Conversion (Closeout% / Comeback%) */}
                <div className="bento-card rounded-[26px] p-5 space-y-3">
                  <SectionHeading
                    title={t(locale, "baron_closeout_heading")}
                    right={<Trophy className="h-4 w-4 text-[#38BDF8]" />}
                    subtitle={`${scenarioLabel(scenario, locale)} · n=${summ.games} games`}
                  />
                  <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                    <div className="luxury-card rounded-lg p-2.5">
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">Baron Power Play</div>
                      <div
                        className={`mt-0.5 text-[17px] font-semibold ${
                          (summ.avg_baron_power_play ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                        }`}
                      >
                        {summ.avg_baron_power_play !== null && summ.avg_baron_power_play !== undefined
                          ? `${summ.avg_baron_power_play >= 0 ? "+" : ""}${summ.avg_baron_power_play}g`
                          : "—"}
                      </div>
                      <div className="text-[9px] text-[#71717A]">n={summ.baron_power_plays_n ?? 0} Barons</div>
                    </div>
                    <div className="luxury-card rounded-lg p-2.5">
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">Baron Control %</div>
                      <div className="mt-0.5 text-[17px] font-semibold text-[#C4B5FD]">
                        {Math.round(summ.baron_rate * 100)}%
                      </div>
                      <div className="text-[9px] text-[#71717A]">Herald {Math.round(summ.herald_rate * 100)}%</div>
                    </div>
                    <div
                      title="Win rate in games where the team reached a ≥+3,000g mid-game lead (3-min gold curve, excluding final Nexus push)."
                      className="luxury-card rounded-lg p-2.5 cursor-help"
                    >
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">Major Lead Closeout</div>
                      <div className="mt-0.5 text-[16px] font-semibold text-[#34D399]">
                        {summ.closeout_rate !== null && summ.closeout_rate !== undefined
                          ? `${Math.round(summ.closeout_rate * 100)}%`
                          : "—"}
                      </div>
                      <div className="text-[9px] text-[#71717A]">
                        {summ.closeout_k ?? 0}/{summ.closeout_n ?? 0} games · ≥+3k Lead
                      </div>
                    </div>
                    <div
                      title="Win rate in games where the team fell into a ≥3,000g mid-game deficit (3-min gold curve, excluding final Nexus push)."
                      className="luxury-card rounded-lg p-2.5 cursor-help"
                    >
                      <div className="text-[9.5px] uppercase text-[#8E8E99]">Deficit Comeback</div>
                      <div className="mt-0.5 text-[16px] font-semibold text-[#7DD3FC]">
                        {summ.comeback_rate !== null && summ.comeback_rate !== undefined
                          ? `${Math.round(summ.comeback_rate * 100)}%`
                          : "—"}
                      </div>
                      <div className="text-[9px] text-[#71717A]">
                        {summ.comeback_k ?? 0}/{summ.comeback_n ?? 0} games · ≥3k Deficit
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2-Player Kill-Assist Synergy Network */}
              {focusedTeam.macro.duo_synergy_network && focusedTeam.macro.duo_synergy_network.length > 0 && (
                <div className="bento-card rounded-[26px] p-5 space-y-3">
                  <SectionHeading
                    title={t(locale, "duo_synergy_network_heading")}
                    subtitle="Measured directly from official GRID kill-assist telemetry — strongest active-starter skirmish duos."
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {focusedTeam.macro.duo_synergy_network.slice(0, 6).map((lnk, idx) => (
                      <div
                        key={`${lnk.player_a}-${lnk.player_b}`}
                        className="luxury-card flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-semibold text-[#F6F5F1]">
                            {idx + 1}. {lnk.player_a} + {lnk.player_b}
                          </div>
                          <div className="font-mono text-[9.5px] text-[#8E8E99]">
                            {roleLabel(lnk.role_a, locale)} + {roleLabel(lnk.role_b, locale)} · {lnk.games} {lnk.games === 1 ? "game" : "games"}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="text-[13px] font-bold text-[#7DD3FC]">{lnk.assists_per_game}/game</div>
                          <div className="text-[9px] text-[#71717A]">{lnk.total_assists} ast</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Draft-to-Macro Causal Linkages (Jungler Objective/Pathing Shifts + Champion GD@14m Shifts vs Team Baseline) */}
              <div className="bento-card rounded-[26px] p-5 space-y-4">
                <SectionHeading
                  title={t(locale, "draft_macro_causal_title")}
                  subtitle={`${t(locale, "draft_macro_causal_sub")} (Base: Grubs ${causalMacro.teamBaseGrubsPct}% · Drake ${causalMacro.teamBaseDragonPct}%${causalMacro.teamBaseGd14 !== null ? ` · GD@14m ${causalMacro.teamBaseGd14 >= 0 ? "+" : ""}${causalMacro.teamBaseGd14}g` : ""})`}
                />

                {/* A. Jungler Lock -> Early Pathing & Objective Deltas */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {causalMacro.junglerShifts.slice(0, 6).map((j) => (
                    <div key={j.champion} className="luxury-card rounded-xl p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ChampAvatar name={j.champion} ddKey={model.champions[j.champion]?.dd_key} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold text-[#F6F5F1]">
                              {j.champion}{" "}
                              <span className="font-mono text-[10px] text-[#8E8E99]">({j.games} {j.games === 1 ? "game" : "games"})</span>
                            </div>
                            <div className="font-mono text-[10px] text-[#A1A1AA]">
                              Top {j.startTopPct}%{" "}
                              <span className={j.startTopDeltaPp >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"}>
                                (<SignedPp value={j.startTopDeltaPp} decimals={0} />)
                              </span>{" "}
                              · Grubs {j.grubsPct}%{" "}
                              <span className={j.grubsDeltaPp >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"}>
                                (<SignedPp value={j.grubsDeltaPp} decimals={0} />)
                              </span>
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[#7DD3FC]">
                          {j.primaryGankLane
                            ? `1st: ${roleLabel(j.primaryGankLane, locale)}${j.totalGanks > 0 ? ` (${j.topGankCount}/${j.totalGanks})` : ""}`
                            : t(locale, "insufficient_gank_data")}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06] font-mono text-[10px] text-[#94A3B8]">
                        <span>
                          Drake {j.dragonPct}%{" "}
                          <strong className={j.dragonDeltaPp >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"}>
                            (<SignedPp value={j.dragonDeltaPp} decimals={0} />)
                          </strong>
                        </span>
                        <span className="text-[#CBD5E1] font-semibold">{j.headlineDelta}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* B. Priority Champion Pick -> Early 14m Gold Shift (1v1 Lane GD@14m Δ vs Player's Own Lane Avg) */}
                {causalMacro.championGoldShifts.length > 0 && (
                  <div className="pt-2 border-t border-white/[0.07] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#CBD5E1]">
                      <span className="inline-flex items-center gap-1.5">
                        <TrendingUp className="h-3.5 w-3.5 text-[#38BDF8]" />
                        <span>
                          Priority Pick → 1v1 Lane Gold Shift (GD@14m Δ vs Player Lane Avg · 3+ games)
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-[#8E8E99]">
                        Click for receipts
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {causalMacro.championGoldShifts.slice(0, 4).map((cg) => (
                        <button
                          key={`${cg.champion}-${cg.role}`}
                          type="button"
                          onClick={() =>
                            onInspectEvidence({
                              title: `${focusedTeam.team_name} · ${cg.champion} (${cg.player})`,
                              subtitle: `1v1 Lane GD@14m ${cg.avgGd14 >= 0 ? "+" : ""}${cg.avgGd14}g (${cg.gd14DeltaVsTeam >= 0 ? "+" : ""}${cg.gd14DeltaVsTeam}g vs ${cg.player}'s ${cg.playerBaseGd14 >= 0 ? "+" : ""}${cg.playerBaseGd14}g lane avg) · ${cg.wins}/${cg.games} games (${cg.wrPct}%)`,
                              teamId: focusedTeam.team_id,
                              teamName: focusedTeam.team_name,
                              champion: cg.champion,
                              receiptIds: cg.receiptIds,
                              gameLog: focusedTeam.game_log,
                              totalK: cg.wins,
                              totalN: cg.games,
                              totalLabel: `${cg.wins}/${cg.games} games`,
                            })
                          }
                          className="tactical-btn luxury-card flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left hover:border-[#38BDF8]/45 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <ChampAvatar
                              name={cg.champion}
                              ddKey={model.champions[cg.champion]?.dd_key}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[12px] font-semibold text-white">
                                {cg.champion}{" "}
                                <span className="font-normal text-[#94A3B8]">· {cg.player}</span>
                              </div>
                              <div className="font-mono text-[10px] text-[#8E8E99]">
                                {cg.wins}W–{cg.games - cg.wins}L ({cg.wrPct}% WR) · GD@14m {cg.avgGd14 >= 0 ? "+" : ""}
                                {cg.avgGd14}g
                              </div>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                              cg.gd14DeltaVsTeam >= 0
                                ? "bg-[#10B981]/16 text-[#34D399]"
                                : "bg-[#F43F5E]/16 text-[#FDA4AF]"
                            }`}
                          >
                            {cg.gd14DeltaVsTeam >= 0 ? "+" : ""}
                            {cg.gd14DeltaVsTeam}g Δ
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Active Tournament Drift */}
              <div className="bento-card rounded-[26px] p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#38BDF8]">
                    <Sparkles className="h-3.5 w-3.5" />
                    {t(locale, "tournament_calib_heading")}
                  </div>
                  <div className="mt-0.5 text-[14px] font-semibold text-[#F6F5F1]">
                    {focusedTeam.macro.tournament_calibration.active_event || "Active Split"} (
                    {focusedTeam.macro.tournament_calibration.event_games} games)
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
                  <span className="luxury-card rounded-lg px-3 py-1.5">
                    WR{" "}
                    <strong className="text-[#7DD3FC]">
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
                      {Math.round(focusedTeam.macro.tournament_calibration.grubs_drift * 100)}
                      <Pp />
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
                      {Math.round(focusedTeam.macro.tournament_calibration.dragon_drift * 100)}
                      <Pp />
                    </strong>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      </StageReveal>
    </div>
  );
}
