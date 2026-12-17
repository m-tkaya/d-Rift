"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { ValidationLabView } from "./ValidationLabView";

interface DraftEdgeAppProps {
  dossiers: DossiersBundle;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  validationReport: ValidationReportBundle;
}

const DEFAULT_OUR_ID = "47351"; // Cloud9 Kia
const DEFAULT_OPP_ID = "54198"; // LYON (2026 LCS Split 3 Playoff rival)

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
  accent: "blue" | "red";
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
        tm.coach_dna.active_regime.head_coach.toLowerCase().includes(q)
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
        className={`tactical-btn inline-flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left cursor-pointer ${
          open
            ? accent === "blue"
              ? "border-[#00AEEF]/70 bg-[#132033]"
              : "border-[#E5484D]/70 bg-[#261419]"
            : "border-[#233044] bg-[#0D131D] hover:border-[#374B6B] hover:bg-[#131C2B]"
        }`}
      >
        <TeamCrest teamName={selectedTeam.team_name} accentHint={accent} size="sm" />
        <div className="min-w-0 leading-none">
          <div
            className={`font-mono text-[9.5px] uppercase tracking-wider ${
              accent === "blue" ? "text-[#5CE1FF]" : "text-[#FF8D91]"
            }`}
          >
            {label}
          </div>
          <div className="mt-0.5 flex items-center gap-1">
            <span className="max-w-[116px] sm:max-w-[140px] truncate font-display text-[15px] font-bold tracking-wide text-[#F1F5FB]">
              {selectedTeam.team_name}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#7B8CA6]" />
          </div>
        </div>
      </button>

      {open && (
        <div className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-50 w-[290px] rounded-[8px] border border-[#2B3B54] bg-[#0D131E] p-2 shadow-[0_20px_48px_rgba(0,0,0,0.85)]">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#73849E]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-[5px] border border-[#253349] bg-[#080C13] py-1.5 pl-8 pr-2.5 text-[12px] text-[#F1F5FB] placeholder-[#687790] focus:border-[#00AEEF] focus:outline-none"
            />
          </div>

          <div className="max-h-[280px] overflow-y-auto divide-y divide-[#172030]">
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
                  className={`flex w-full items-center justify-between gap-2 rounded-[4px] px-2 py-2 text-left transition-colors cursor-pointer ${
                    isSelected ? "bg-[#172438] text-[#7CE7FF]" : "hover:bg-[#141D2C] text-[#E2EBF8]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <TeamCrest teamName={tm.team_name} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-semibold">{tm.team_name}</div>
                      <div className="truncate font-mono text-[10.5px] text-[#7D8EA8]">
                        {tm.coach_dna.active_regime.head_coach}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#9AA8BF] tabular-nums">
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

  const [locale, setLocale] = useState<Locale>("en");
  const [screen, setScreen] = useState<ActiveScreen>("dossier");
  const [ourTeamId, setOurTeamId] = useState<string>(
    dossiers.teams[DEFAULT_OUR_ID] ? DEFAULT_OUR_ID : sortedTeams[0]?.team_id ?? ""
  );
  const [oppTeamId, setOppTeamId] = useState<string>(
    dossiers.teams[DEFAULT_OPP_ID] ? DEFAULT_OPP_ID : sortedTeams[1]?.team_id ?? ""
  );

  const [ourSubOverrides, setOurSubOverrides] = useState<Partial<Record<Role, string>>>({});
  const [oppSubOverrides, setOppSubOverrides] = useState<Partial<Record<Role, string>>>({});

  // Draft Cockpit state (defaults to 2026 LCS Split 3 Playoff G1 setup: C9 Red Map + 1st Pick!)
  const [gameNumber, setGameNumber] = useState<number>(1);
  const [ourMapSide, setOurMapSide] = useState<MapSide>("red");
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
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  // Precompute Stage Sheet props so "Print Stage Sheet" works from ANY screen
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

  return (
    <>
      <div className="min-h-screen w-full overflow-x-clip flex flex-col text-[#F1F5FB] print:hidden">
        {/* Broadcast Command Header */}
        <header className="sticky top-0 z-40 border-b border-[#1D283A] bg-[#0A0F17]/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1520px] flex-col gap-2 px-3 sm:px-5 py-2 xl:flex-row xl:flex-nowrap xl:items-center xl:justify-between">
            {/* Left Cluster: Brand Identity + Primary 3-Mode Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 xl:flex-nowrap">
              <div className="flex items-center gap-2 shrink-0">
                <DraftEdgeMark className="h-7 w-7 shrink-0" />
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-[21px] font-bold uppercase tracking-wider text-[#F8FAFC]">
                    {t(locale, "app_title")}
                  </span>
                  <span className="hidden rounded-[4px] border border-[#223047] bg-[#101724] px-1.5 py-0.5 font-mono text-[10px] text-[#8DA0BD] 2xl:inline-block">
                    {dossiers.active_patch_window[0]}–
                    {dossiers.active_patch_window[dossiers.active_patch_window.length - 1]}
                  </span>
                </div>
              </div>

              {/* 3-Tab Segmented Workspace Switcher */}
              <nav
                aria-label="Primary Views"
                className="grid w-full grid-cols-3 items-center rounded-[7px] border border-[#223047] bg-[#070B11] p-1 sm:flex sm:w-auto shrink-0"
              >
                {(
                  [
                    ["dossier", Compass, "01", t(locale, "nav_dossier")],
                    ["cockpit", Layers, "02", t(locale, "nav_cockpit")],
                    ["validation", BarChart3, "03", t(locale, "nav_validation")],
                  ] as const
                ).map(([id, Icon, num, label]) => {
                  const active = screen === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setScreen(id)}
                      className={`tactical-btn inline-flex items-center justify-center gap-1.5 rounded-[5px] px-1.5 sm:px-3 py-1.5 text-[11.5px] sm:text-[12.5px] font-semibold whitespace-nowrap cursor-pointer ${
                        active
                          ? "bg-[#162336] text-[#7CE7FF] shadow-[inset_0_1px_0_rgba(124,231,255,0.22)]"
                          : "text-[#8D9DB6] hover:text-[#F1F5FB]"
                      }`}
                    >
                      <span className="hidden font-mono text-[10px] opacity-60 lg:inline">
                        {num}
                      </span>
                      <Icon className="hidden h-3.5 w-3.5 shrink-0 sm:inline" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Right Cluster: Custom Matchup Popovers + Playoff Replay + Utilities */}
            <div className="flex flex-wrap items-center justify-between gap-2 xl:flex-nowrap xl:justify-end">
              {/* Custom Matchup Arena Selector */}
              <div className="flex items-center gap-1.5 shrink-0">
                <TeamSelectorMenu
                  label={t(locale, "our_team")}
                  selectedTeam={ourTeam}
                  teams={sortedTeams}
                  accent="blue"
                  searchPlaceholder={t(locale, "search_teams")}
                  onSelect={(id) => {
                    setOurTeamId(id);
                    setOurSubOverrides({});
                  }}
                />

                <button
                  type="button"
                  onClick={handleSwapMatchupTeams}
                  title={t(locale, "swap_teams")}
                  aria-label={t(locale, "swap_teams")}
                  className="tactical-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[#233044] bg-[#0D131D] text-[#8FA0BA] hover:border-[#00AEEF]/60 hover:text-[#7CE7FF] cursor-pointer"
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
              </div>

              {/* Action Utilities */}
              <div className="flex flex-wrap items-center gap-1.5 xl:flex-nowrap shrink-0">
                {showcaseSeries[0] && (
                  <button
                    type="button"
                    onClick={() => loadShowcaseGame(showcaseSeries[0], 2, 12)}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#00AEEF]/55 bg-[#00AEEF]/16 px-2.5 py-1.5 text-[12px] font-semibold whitespace-nowrap text-[#7CE7FF] hover:bg-[#00AEEF]/26 cursor-pointer"
                    title="Load Cloud9 Kia vs LYON 2026 Playoffs Game 2 at Phase-2 Ban Pivot (10 G1 Fearless champs locked)"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>{t(locale, "guided_demo")}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopyScenarioLink}
                  className="tactical-btn inline-flex min-w-[84px] items-center justify-center gap-1.5 rounded-[6px] border border-[#263449] bg-[#111826] px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-[#CBD6E8] hover:border-[#00AEEF]/55 hover:text-white cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5 shrink-0 text-[#8FA0BA]" />
                  )}
                  <span>{copiedLink ? t(locale, "copied") : t(locale, "copy_scenario_link")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  title={t(locale, "print_stage_sheet")}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#263449] bg-[#111826] px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-[#CBD6E8] hover:border-[#00AEEF]/55 hover:text-white cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0 text-[#8FA0BA]" />
                  <span className="hidden md:inline">{t(locale, "print_stage_sheet")}</span>
                </button>

                <div
                  role="group"
                  aria-label="Language"
                  className="inline-flex rounded-[6px] border border-[#233044] bg-[#080C12] p-0.5 font-mono text-[11px]"
                >
                  {(["en", "tr"] as const).map((lc) => (
                    <button
                      key={lc}
                      type="button"
                      onClick={() => setLocale(lc)}
                      className={`tactical-btn rounded-[4px] px-2 py-1 uppercase cursor-pointer ${
                        locale === lc
                          ? "bg-[#19263A] font-bold text-[#7CE7FF]"
                          : "text-[#7D8CA3] hover:text-[#F1F5FB]"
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
        <main className="mx-auto w-full max-w-[1520px] flex-1 px-3 sm:px-5 py-5">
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
        <footer className="border-t border-[#182231] bg-[#070A0F] px-4 py-3.5">
          <div className="mx-auto flex max-w-[1520px] flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#7888A3]">
            <p className="max-w-[96ch] leading-relaxed">{t(locale, "legal_footer")}</p>
            <span className="font-mono text-[11px] text-[#96A6C0] tabular-nums">
              1,697 Valid GRID Pro Games · 2026 Holdout Top-5:{" "}
              <strong className="text-[#7CE7FF]">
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
