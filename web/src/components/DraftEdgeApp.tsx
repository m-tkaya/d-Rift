"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { Toaster, toast } from "sonner";
import {
  ArrowLeftRight,
  BarChart3,
  Check,
  ChevronDown,
  Compass,
  Layers,
  Play,
  Printer,
  Search,
  Share2,
  Swords,
} from "lucide-react";
import {
  ROLES,
  advise2026FirstSelection,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  decodeScenarioFromQuery,
  detectDuoLockThreats,
  encodeScenarioToQuery,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
} from "@/lib/draft-engine";
import { t } from "@/lib/i18n";
import type {
  ActiveScreen,
  DossiersBundle,
  DraftModelBundle,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseSeries,
  TeamDossier,
  ValidationReportBundle,
} from "@/lib/types";
import { DraftCockpitView } from "./DraftCockpitView";
import { PrintableStageSheet } from "./PrintableStageSheet";
import { ScoutingDossierView } from "./ScoutingDossierView";
import { DraftEdgeMark, TeamCrest } from "./TacticalPrimitives";
import { TeamExplorerView } from "./TeamExplorerView";
import { ValidationLabView } from "./ValidationLabView";

interface DraftEdgeAppProps {
  dossiers: DossiersBundle;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  validationReport: ValidationReportBundle;
}

const DEFAULT_OUR_ID = "47351"; // Cloud9 Kia

function TeamSelectorMenu({
  label,
  selectedTeam,
  teams,
  accent,
  searchPlaceholder,
  onSelect,
}: {
  label: string;
  selectedTeam: TeamDossier;
  teams: TeamDossier[];
  accent: "gold" | "red";
  searchPlaceholder: string;
  onSelect: (teamId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return teams;
    return teams.filter(
      (tm) =>
        tm.team_name.toLowerCase().includes(q) ||
        tm.coach_dna.active_regime.head_coach.toLowerCase().includes(q) ||
        (tm.explorer?.region ?? "").toLowerCase().includes(q)
    );
  }, [teams, query]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
        aria-expanded={open}
        aria-label={`${label}: ${selectedTeam.team_name}`}
        className={`tactical-btn inline-flex items-center gap-2 rounded-[7px] border px-2.5 py-1.5 text-left cursor-pointer ${
          open
            ? accent === "gold"
              ? "border-[#D4A853]/80 bg-[#1E1A12]"
              : "border-[#F43F5E]/80 bg-[#231217]"
            : "border-white/10 bg-[#141419] hover:border-[#D4A853]/45 hover:bg-[#1A1A22]"
        }`}
      >
        <TeamCrest teamName={selectedTeam.team_name} accentHint={accent} size="sm" />
        <div className="min-w-0 leading-none">
          <div
            className={`font-mono text-[9.5px] uppercase tracking-wider ${
              accent === "gold" ? "text-[#F3D58D]" : "text-[#FDA4AF]"
            }`}
          >
            {label}
          </div>
          <div className="mt-0.5 flex items-center gap-1">
            <span className="max-w-[116px] sm:max-w-[136px] truncate font-display text-[15px] font-bold tracking-wide text-[#F5F4F0]">
              {selectedTeam.team_name}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8E8E99]" />
          </div>
        </div>
      </button>

      {open && (
        <div className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-50 w-[300px] rounded-[9px] border border-[#D4A853]/35 bg-[#121217] p-2 shadow-[0_22px_50px_rgba(0,0,0,0.9)]">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-[6px] border border-white/12 bg-[#09090C] py-1.5 pl-8 pr-2.5 text-[12px] text-[#F5F4F0] placeholder-[#71717A] focus:border-[#D4A853] focus:outline-none"
            />
          </div>

          <div className="max-h-[290px] overflow-y-auto divide-y divide-white/6">
            {filtered.map((tm) => {
              const isSelected = tm.team_id === selectedTeam.team_id;
              return (
                <button
                  key={tm.team_id}
                  type="button"
                  onClick={() => {
                    onSelect(tm.team_id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-2 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[#221D13] text-[#F3D58D]"
                      : "hover:bg-white/[0.04] text-[#E4E4E7]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <TeamCrest teamName={tm.team_name} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-semibold">{tm.team_name}</div>
                      <div className="truncate font-mono text-[10.5px] text-[#8E8E99]">
                        {tm.explorer?.region ?? "Pro"} · {tm.coach_dna.active_regime.head_coach}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                    {Math.round(tm.elo)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function DraftEdgeApp({
  dossiers,
  model,
  showcaseSeries,
  validationReport,
}: DraftEdgeAppProps) {
  const sortedTeams = useMemo(
    () =>
      Object.values(dossiers.teams).sort((a, b) => {
        if (a.team_id === DEFAULT_OUR_ID) return -1;
        if (b.team_id === DEFAULT_OUR_ID) return 1;
        return b.elo - a.elo;
      }),
    [dossiers.teams]
  );

  // Pick FlyQuest (or highest-Elo non-C9 LCS/major rival) as clean default Matchup Rival so LYON is never forced front-and-center
  const defaultRivalId = useMemo(() => {
    const fly = sortedTeams.find((tm) => tm.team_name.toLowerCase().includes("flyquest"));
    if (fly) return fly.team_id;
    const tl = sortedTeams.find((tm) => tm.team_name.toLowerCase().includes("liquid"));
    if (tl) return tl.team_id;
    return sortedTeams[1]?.team_id ?? sortedTeams[0]?.team_id ?? "";
  }, [sortedTeams]);

  const [locale, setLocale] = useState<Locale>("en");
  // Default landing screen: Single-Team Scouting & Analytics Explorer!
  const [screen, setScreen] = useState<ActiveScreen>("explorer");
  const [ourTeamId, setOurTeamId] = useState<string>(
    dossiers.teams[DEFAULT_OUR_ID] ? DEFAULT_OUR_ID : sortedTeams[0]?.team_id ?? ""
  );
  const [oppTeamId, setOppTeamId] = useState<string>(defaultRivalId);

  const [ourSubOverrides, setOurSubOverrides] = useState<Partial<Record<Role, string>>>({});
  const [oppSubOverrides, setOppSubOverrides] = useState<Partial<Record<Role, string>>>({});

  // Draft Simulator state
  const [gameNumber, setGameNumber] = useState<number>(1);
  const [ourMapSide, setOurMapSide] = useState<MapSide>("blue");
  const [ourIsFirstPick, setOurIsFirstPick] = useState<boolean>(true);
  const [actions, setActions] = useState<string[]>([]);
  const [burnedFearless, setBurnedFearless] = useState<FearlessBurnRecord[]>([]);
  const [comfortSlider, setComfortSlider] = useState<number>(55);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  // Hydrate shared scenario from URL `?s=...` if present
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("s");
    if (!raw) return;
    const decoded = decodeScenarioFromQuery(raw);
    if (decoded && dossiers.teams[decoded.our] && dossiers.teams[decoded.opp]) {
      setOurTeamId(decoded.our);
      setOppTeamId(decoded.opp);
      setGameNumber(Math.max(1, Math.min(5, decoded.g)));
      setOurMapSide(decoded.side);
      setOurIsFirstPick(decoded.fp === 1);
      setActions(decoded.acts.slice(0, 20));
      setBurnedFearless(decoded.burn ?? []);
      setComfortSlider(decoded.cw ?? 55);
      setScreen("cockpit");
    }
  }, [dossiers.teams]);

  const ourTeam = dossiers.teams[ourTeamId] ?? sortedTeams[0];
  const oppTeam = dossiers.teams[oppTeamId] ?? sortedTeams[1] ?? sortedTeams[0];

  const resolveLineup = (
    team: typeof ourTeam,
    overrides: Partial<Record<Role, string>>
  ): Record<Role, PlayerProfile> => {
    const out = { ...team.active_lineup };
    for (const r of ROLES) {
      const pid = overrides[r];
      if (!pid) continue;
      const cand = [team.active_lineup[r], ...team.substitutes].find(
        (p) => p && p.role === r && p.player_id === pid
      );
      if (cand) out[r] = cand;
    }
    return out;
  };

  const ourLineup = useMemo(
    () => resolveLineup(ourTeam, ourSubOverrides),
    [ourTeam, ourSubOverrides]
  );
  const oppLineup = useMemo(
    () => resolveLineup(oppTeam, oppSubOverrides),
    [oppTeam, oppSubOverrides]
  );

  const handleSwapSub = (side: "our" | "opp", role: Role, playerId: string) => {
    if (side === "our") {
      setOurSubOverrides((prev) => ({ ...prev, [role]: playerId }));
    } else {
      setOppSubOverrides((prev) => ({ ...prev, [role]: playerId }));
    }
  };

  const handleSwapMatchupTeams = () => {
    const prevOur = ourTeam.team_id;
    const prevOpp = oppTeam.team_id;
    const prevOurSubs = ourSubOverrides;
    setOurTeamId(prevOpp);
    setOppTeamId(prevOur);
    setOurSubOverrides(oppSubOverrides);
    setOppSubOverrides(prevOurSubs);
  };

  const loadShowcaseGame = (series: ShowcaseSeries, targetGameNum: number, stepLimit = 14) => {
    const c9IsT1 = series.team1_id === DEFAULT_OUR_ID;
    const newOurId = dossiers.teams[DEFAULT_OUR_ID]
      ? c9IsT1
        ? series.team1_id
        : series.team2_id
      : series.team1_id;
    const newOppId = newOurId === series.team1_id ? series.team2_id : series.team1_id;

    if (dossiers.teams[newOurId]) setOurTeamId(newOurId);
    if (dossiers.teams[newOppId]) setOppTeamId(newOppId);

    const priorBurns: FearlessBurnRecord[] = [];
    for (const g of series.games) {
      if (g.game_number < targetGameNum) {
        for (const da of g.draft_actions) {
          if (da.type === "pick" && da.champion) {
            priorBurns.push({
              champion: da.champion,
              gameNumber: g.game_number,
              teamId: da.team_id,
            });
          }
        }
      }
    }

    const targetGame =
      series.games.find((g) => g.game_number === targetGameNum) ?? series.games[0];
    if (!targetGame) return;

    const ourSide: MapSide =
      newOurId === series.team1_id ? targetGame.team1_side : targetGame.team2_side;
    const ourFp = targetGame.first_pick_team_id === newOurId;

    setBurnedFearless(priorBurns);
    setGameNumber(targetGame.game_number);
    setOurMapSide(ourSide);
    setOurIsFirstPick(ourFp);
    setActions(
      targetGame.draft_actions
        .slice(0, stepLimit)
        .map((d) => d.champion)
        .filter(Boolean)
    );
    setScreen("cockpit");
    toast.success(`Loaded ${series.score_summary} — Game ${targetGame.game_number}`);
  };

  const handleCopyScenarioLink = () => {
    if (typeof window === "undefined") return;
    const token = encodeScenarioToQuery({
      our: ourTeam.team_id,
      opp: oppTeam.team_id,
      g: gameNumber,
      side: ourMapSide,
      fp: ourIsFirstPick ? 1 : 0,
      acts: actions,
      burn: burnedFearless,
      cw: comfortSlider,
    });
    const url = `${window.location.origin}${window.location.pathname}?s=${token}`;
    window.history.replaceState(null, "", `?s=${token}`);
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    toast.success("Shareable scenario URL copied to clipboard");
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  // Precompute Stage Sheet props
  const fpTeamId = ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id;
  const spTeamId = ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id;
  const schedule = useMemo(() => build20TurnSchedule(fpTeamId, spTeamId), [fpTeamId, spTeamId]);
  const burnedPriorSet = useMemo(
    () => new Set(burnedFearless.filter((b) => b.gameNumber < gameNumber).map((b) => b.champion)),
    [burnedFearless, gameNumber]
  );

  const partitioned = useMemo(() => {
    const ourBans: string[] = [];
    const oppBans: string[] = [];
    const ourPicks: string[] = [];
    const oppPicks: string[] = [];
    actions.forEach((c, idx) => {
      const sl = schedule[idx];
      if (!sl || !c) return;
      const ours = sl.teamId === ourTeam.team_id;
      if (sl.type === "ban") (ours ? ourBans : oppBans).push(c);
      else (ours ? ourPicks : oppPicks).push(c);
    });
    return { ourBans, oppBans, ourPicks, oppPicks };
  }, [actions, schedule, ourTeam.team_id]);

  const unavailForSheet = useMemo(
    () => new Set([...burnedPriorSet, ...actions.filter(Boolean)]),
    [burnedPriorSet, actions]
  );

  const stageEdge = useMemo(
    () =>
      computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        ourMapSide,
        ourIsFirstPick,
        ourPicks: partitioned.ourPicks,
        oppPicks: partitioned.oppPicks,
        burnedFearless: burnedPriorSet,
        comfortSlider,
        model,
      }),
    [
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      partitioned,
      burnedPriorSet,
      comfortSlider,
      model,
    ]
  );

  const stageSuggestions = useMemo(() => {
    const slot = schedule[actions.length] ?? schedule[6];
    return recommendSlotActions({
      slot,
      actingTeam: ourTeam,
      oppTeam,
      actingLineup: ourLineup,
      oppLineup,
      actingPicks: partitioned.ourPicks,
      oppPicks: partitioned.oppPicks,
      unavailable: unavailForSheet,
      comfortSlider,
      model,
      limit: 3,
    });
  }, [
    schedule,
    actions.length,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    partitioned,
    unavailForSheet,
    comfortSlider,
    model,
  ]);

  const stageOppRoles = useMemo(
    () => resolveTeamRolesAndFlex(partitioned.oppPicks, model, oppTeam, oppLineup),
    [partitioned.oppPicks, model, oppTeam, oppLineup]
  );

  const stageDuoThreats = useMemo(
    () =>
      detectDuoLockThreats(
        schedule,
        actions.length,
        oppTeam.team_id,
        oppLineup,
        stageOppRoles.openRoleProbs,
        unavailForSheet,
        model
      ),
    [
      schedule,
      actions.length,
      oppTeam.team_id,
      oppLineup,
      stageOppRoles.openRoleProbs,
      unavailForSheet,
      model,
    ]
  );

  const stageFsAdvice = useMemo(
    () =>
      advise2026FirstSelection({
        gameNumber: Math.min(5, gameNumber + 1),
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: unavailForSheet,
        model,
      }),
    [gameNumber, ourTeam, oppTeam, ourLineup, oppLineup, unavailForSheet, model]
  );

  const stageMacro = useMemo(
    () =>
      computeLiveMacroPlanRead({
        ourTeam,
        oppTeam,
        ourPicks: partitioned.ourPicks,
        oppPicks: partitioned.oppPicks,
        model,
      }),
    [ourTeam, oppTeam, partitioned, model]
  );

  // Pick the 5-game Silver Scrapes C9 vs FlyQuest Bo5 if available, else first showcase series
  const featuredReplay =
    showcaseSeries.find((s) => s.series_id === "2953533") ?? showcaseSeries[0];

  const isMatchupMode = screen === "dossier" || screen === "cockpit";

  return (
    <>
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          style: {
            background: "#16161D",
            border: "1px solid rgba(212,168,83,0.4)",
            color: "#F5F4F0",
          },
        }}
      />

      <div className="min-h-screen w-full overflow-x-clip flex flex-col text-[#F5F4F0] print:hidden">
        {/* Prestige Gold & Warm Carbon Top Navigation Shell */}
        <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0B0B0E]/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1540px] flex-col gap-2 px-3 sm:px-5 py-2 xl:flex-row xl:flex-nowrap xl:items-center xl:justify-between">
            {/* Left Cluster: Brand + 4 Clear Workspaces */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 xl:flex-nowrap">
              <div className="flex items-center gap-2 shrink-0">
                <DraftEdgeMark className="h-7 w-7 shrink-0" />
                <span className="font-display text-[22px] font-bold uppercase tracking-wider text-white">
                  {t(locale, "app_title")}
                </span>
              </div>

              {/* 4-Tab Workspace Navigation with Spring Pill */}
              <nav
                aria-label="Primary Workspaces"
                className="grid w-full grid-cols-2 sm:flex sm:w-auto items-center gap-0.5 rounded-[8px] border border-white/10 bg-[#131318] p-1 shrink-0"
              >
                {(
                  [
                    ["explorer", Compass, t(locale, "nav_explorer")],
                    ["dossier", Swords, t(locale, "nav_dossier")],
                    ["cockpit", Layers, t(locale, "nav_cockpit")],
                    ["validation", BarChart3, t(locale, "nav_validation")],
                  ] as const
                ).map(([id, Icon, label]) => {
                  const active = screen === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setScreen(id)}
                      className={`relative inline-flex items-center justify-center gap-1.5 rounded-[6px] px-2.5 sm:px-3 py-1.5 text-[12px] sm:text-[12.5px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        active ? "text-[#110E08]" : "text-[#A1A1AA] hover:text-[#F5F4F0]"
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId="primary-nav-pill"
                          transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
                          className="absolute inset-0 rounded-[6px] bg-gradient-to-b from-[#EAC370] to-[#C89B3C]"
                        />
                      )}
                      <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                      <span className="relative z-10 truncate">{label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Right Cluster: Contextual Team Selector(s) + Replay + Utilities */}
            <div className="flex flex-wrap items-center justify-between gap-2 xl:flex-nowrap xl:justify-end">
              <div className="flex items-center gap-1.5 shrink-0">
                <TeamSelectorMenu
                  label={t(locale, "our_team")}
                  selectedTeam={ourTeam}
                  teams={sortedTeams}
                  accent="gold"
                  searchPlaceholder={t(locale, "search_teams")}
                  onSelect={(id) => {
                    setOurTeamId(id);
                    setOurSubOverrides({});
                  }}
                />

                {isMatchupMode && (
                  <>
                    <button
                      type="button"
                      onClick={handleSwapMatchupTeams}
                      title={t(locale, "swap_teams")}
                      aria-label={t(locale, "swap_teams")}
                      className="tactical-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-white/10 bg-[#141419] text-[#A1A1AA] hover:border-[#D4A853]/60 hover:text-[#F3D58D] cursor-pointer"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                    </button>

                    <TeamSelectorMenu
                      label={t(locale, "opponent")}
                      selectedTeam={oppTeam}
                      teams={sortedTeams}
                      accent="red"
                      searchPlaceholder={t(locale, "search_teams")}
                      onSelect={(id) => {
                        setOppTeamId(id);
                        setOppSubOverrides({});
                      }}
                    />
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 xl:flex-nowrap shrink-0">
                {featuredReplay && (
                  <button
                    type="button"
                    onClick={() => loadShowcaseGame(featuredReplay, 3, 12)}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#D4A853]/55 bg-[#D4A853]/15 px-2.5 py-1.5 text-[12px] font-semibold whitespace-nowrap text-[#F3D58D] hover:bg-[#D4A853]/25 cursor-pointer"
                    title="Load Official Pro Fearless Bo5 Game 3 Pivot (20 prior champions locked)"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>{t(locale, "guided_demo")}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopyScenarioLink}
                  className="tactical-btn inline-flex min-w-[82px] items-center justify-center gap-1.5 rounded-[6px] border border-white/10 bg-[#15151C] px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-[#E4E4E7] hover:border-[#D4A853]/50 cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
                  )}
                  <span>{copiedLink ? t(locale, "copied") : t(locale, "copy_scenario_link")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  title={t(locale, "print_stage_sheet")}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-white/10 bg-[#15151C] px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-[#E4E4E7] hover:border-[#D4A853]/50 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
                  <span className="hidden 2xl:inline">{t(locale, "print_stage_sheet")}</span>
                </button>

                <div
                  role="group"
                  aria-label="Language"
                  className="inline-flex rounded-[6px] border border-white/10 bg-[#0E0E12] p-0.5 font-mono text-[11px]"
                >
                  {(["en", "tr"] as const).map((lc) => (
                    <button
                      key={lc}
                      type="button"
                      onClick={() => setLocale(lc)}
                      className={`tactical-btn rounded-[4px] px-2 py-1 uppercase cursor-pointer ${
                        locale === lc
                          ? "bg-[#241F15] font-bold text-[#F3D58D]"
                          : "text-[#71717A] hover:text-[#F5F4F0]"
                      }`}
                    >
                      {lc}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Main Workspace Container */}
        <main className="mx-auto w-full max-w-[1540px] flex-1 px-3 sm:px-5 py-5">
          {screen === "explorer" && (
            <TeamExplorerView
              locale={locale}
              selectedTeam={ourTeam}
              allTeams={sortedTeams}
              onSelectTeam={(id) => {
                setOurTeamId(id);
                setOurSubOverrides({});
              }}
              lineup={ourLineup}
              onSwapSub={(role, pid) => handleSwapSub("our", role, pid)}
              leagueBaselines={dossiers.league_baselines}
              burnedFearless={burnedFearless}
              model={model}
              onGoMatchupPrep={() => setScreen("dossier")}
              onGoDraftSimulator={() => setScreen("cockpit")}
            />
          )}

          {screen === "dossier" && (
            <ScoutingDossierView
              locale={locale}
              ourTeam={ourTeam}
              oppTeam={oppTeam}
              ourLineup={ourLineup}
              oppLineup={oppLineup}
              onSwapSub={handleSwapSub}
              leagueBaselines={dossiers.league_baselines}
              burnedFearless={burnedFearless}
              model={model}
              onJumpToCockpit={() => setScreen("cockpit")}
            />
          )}

          {screen === "cockpit" && (
            <DraftCockpitView
              locale={locale}
              ourTeam={ourTeam}
              oppTeam={oppTeam}
              ourLineup={ourLineup}
              oppLineup={oppLineup}
              gameNumber={gameNumber}
              setGameNumber={setGameNumber}
              ourMapSide={ourMapSide}
              setOurMapSide={setOurMapSide}
              ourIsFirstPick={ourIsFirstPick}
              setOurIsFirstPick={setOurIsFirstPick}
              actions={actions}
              setActions={setActions}
              burnedFearless={burnedFearless}
              setBurnedFearless={setBurnedFearless}
              comfortSlider={comfortSlider}
              setComfortSlider={setComfortSlider}
              showcaseSeries={showcaseSeries}
              onLoadShowcaseSeriesGame={loadShowcaseGame}
              model={model}
            />
          )}

          {screen === "validation" && (
            <ValidationLabView locale={locale} report={validationReport} />
          )}
        </main>

        {/* Riot Legal Jibber Jabber & Official GRID Attribution Footer (COMP-04) */}
        <footer className="border-t border-white/8 bg-[#09090B] px-4 py-3.5">
          <div className="mx-auto flex max-w-[1540px] flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#71717A]">
            <p className="max-w-[96ch] leading-relaxed">{t(locale, "legal_footer")}</p>
            <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
              1,697 Valid GRID Pro Games · 2026 Holdout Top-5:{" "}
              <strong className="text-[#F3D58D]">
                {(
                  validationReport.backtest_2026.next_action_prediction.draftedge_full.top5 * 100
                ).toFixed(1)}
                %
              </strong>
            </span>
          </div>
        </footer>
      </div>

      {/* Riot-Compliant 1-Page Printable A4 Stage Sheet */}
      <PrintableStageSheet
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        ourLineup={ourLineup}
        oppLineup={oppLineup}
        gameNumber={gameNumber}
        ourMapSide={ourMapSide}
        ourIsFirstPick={ourIsFirstPick}
        burnedFearless={burnedFearless.filter((b) => b.gameNumber < gameNumber)}
        ourPicks={partitioned.ourPicks}
        oppPicks={partitioned.oppPicks}
        ourBans={partitioned.ourBans}
        oppBans={partitioned.oppBans}
        topSuggestions={stageSuggestions}
        duoThreats={stageDuoThreats}
        fsAdvice={stageFsAdvice}
        macroBullets={stageMacro.bullets}
        draftEdge={stageEdge}
      />
    </>
  );
}
