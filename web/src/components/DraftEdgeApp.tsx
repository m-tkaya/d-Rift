"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Check,
  Compass,
  Layers,
  Play,
  Printer,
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
  ValidationReportBundle,
} from "@/lib/types";
import { DraftCockpitView } from "./DraftCockpitView";
import { PrintableStageSheet } from "./PrintableStageSheet";
import { ScoutingDossierView } from "./ScoutingDossierView";
import { ValidationLabView } from "./ValidationLabView";

interface DraftEdgeAppProps {
  dossiers: DossiersBundle;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  validationReport: ValidationReportBundle;
}

const DEFAULT_OUR_ID = "47351"; // Cloud9 Kia
const DEFAULT_OPP_ID = "54198"; // LYON (2026 LCS Split 3 Playoff rival)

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

  // Per-role lineup overrides for substitute rotation testing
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

    // Accumulate prior games' picks into Hard Fearless Vault!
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
    [schedule, actions.length, oppTeam.team_id, oppLineup, stageOppRoles.openRoleProbs, unavailForSheet, model]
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
      {/* Interactive Dark Tactical Workbench (hidden during print) */}
      <div className="min-h-screen w-full overflow-x-clip flex flex-col bg-[#0B0E14] text-[#EEF2F8] print:hidden">
        {/* Top Command Header */}
        <header className="sticky top-0 z-30 border-b border-[#222B3B] bg-[#0F141E]">
          <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2.5">
            {/* Brand + Patch Window */}
            <div className="flex w-full flex-wrap items-center justify-between gap-2.5 lg:w-auto lg:justify-start">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-[#00AEEF]/60 bg-[#00AEEF]/15 font-mono text-[12px] font-bold text-[#5CE1FF]">
                  DE
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-[15px] font-bold tracking-tight text-[#EEF2F8]">
                    {t(locale, "app_title")}
                  </span>
                  <span className="hidden font-mono text-[11px] text-[#7D8CA3] md:inline">
                    Patches {dossiers.active_patch_window.join(" · ")}
                  </span>
                </div>
              </div>

              {/* 3 Screen Navigation Tabs — full-width 3-col grid on mobile, inline flex on tablet+ */}
              <nav
                aria-label="Primary Views"
                className="grid w-full grid-cols-3 items-center rounded-[4px] border border-[#243044] bg-[#0B0E14] p-0.5 sm:flex sm:w-auto"
              >
                <button
                  type="button"
                  onClick={() => setScreen("dossier")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-[3px] px-2 sm:px-2.5 py-1 text-[11.5px] sm:text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    screen === "dossier"
                      ? "bg-[#182234] text-[#7CE7FF]"
                      : "text-[#9BA8BE] hover:text-[#EEF2F8]"
                  }`}
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t(locale, "nav_dossier")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setScreen("cockpit")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-[3px] px-2 sm:px-2.5 py-1 text-[11.5px] sm:text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    screen === "cockpit"
                      ? "bg-[#182234] text-[#7CE7FF]"
                      : "text-[#9BA8BE] hover:text-[#EEF2F8]"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t(locale, "nav_cockpit")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setScreen("validation")}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-[3px] px-2 sm:px-2.5 py-1 text-[11.5px] sm:text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    screen === "validation"
                      ? "bg-[#182234] text-[#7CE7FF]"
                      : "text-[#9BA8BE] hover:text-[#EEF2F8]"
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t(locale, "nav_validation")}</span>
                </button>
              </nav>
            </div>

            {/* Matchup Selector + Guided Demo + Share + Print + Locale */}
            <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
              <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded-[4px] border border-[#243044] bg-[#0B0E14] px-2 py-1 text-[12px]">
                <label htmlFor="our-team-select" className="font-mono text-[10.5px] text-[#5CE1FF]">
                  {t(locale, "our_team")}:
                </label>
                <select
                  id="our-team-select"
                  value={ourTeam.team_id}
                  onChange={(e) => {
                    setOurTeamId(e.target.value);
                    setOurSubOverrides({});
                  }}
                  className="bg-transparent font-medium text-[#EEF2F8] focus:outline-none"
                >
                  {sortedTeams.map((tm) => (
                    <option key={tm.team_id} value={tm.team_id} className="bg-[#111620]">
                      {tm.team_name}
                    </option>
                  ))}
                </select>
                <span className="px-1 font-mono text-[11px] text-[#6E7D96]">vs</span>
                <label htmlFor="opp-team-select" className="font-mono text-[10.5px] text-[#FF8589]">
                  {t(locale, "opponent")}:
                </label>
                <select
                  id="opp-team-select"
                  value={oppTeam.team_id}
                  onChange={(e) => {
                    setOppTeamId(e.target.value);
                    setOppSubOverrides({});
                  }}
                  className="bg-transparent font-medium text-[#EEF2F8] focus:outline-none"
                >
                  {sortedTeams.map((tm) => (
                    <option key={tm.team_id} value={tm.team_id} className="bg-[#111620]">
                      {tm.team_name}
                    </option>
                  ))}
                </select>
              </div>

              {showcaseSeries[0] && (
                <button
                  type="button"
                  onClick={() => loadShowcaseGame(showcaseSeries[0], 2, 12)}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#00AEEF]/50 bg-[#00AEEF]/14 px-2.5 py-1 text-[12px] font-medium text-[#7CE7FF] hover:bg-[#00AEEF]/25 transition-colors cursor-pointer"
                  title="Load Cloud9 Kia vs LYON 2026 Playoffs Game 2 at Phase-2 Ban Pivot (10 G1 Fearless champs locked)"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{t(locale, "guided_demo")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyScenarioLink}
                className="inline-flex min-w-[144px] items-center justify-center gap-1 rounded-[4px] border border-[#283449] bg-[#141B27] px-2.5 py-1 text-[12px] text-[#C7D2E4] hover:border-[#00AEEF]/60 cursor-pointer"
              >
                {copiedLink ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                ) : (
                  <Share2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{copiedLink ? t(locale, "copied") : t(locale, "copy_scenario_link")}</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 rounded-[4px] border border-[#283449] bg-[#141B27] px-2.5 py-1 text-[12px] text-[#C7D2E4] hover:border-[#00AEEF]/60 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{t(locale, "print_stage_sheet")}</span>
              </button>

              <div
                role="group"
                aria-label="Language"
                className="inline-flex rounded-[4px] border border-[#243044] bg-[#0B0E14] p-0.5 font-mono text-[11px]"
              >
                {(["en", "tr"] as const).map((lc) => (
                  <button
                    key={lc}
                    type="button"
                    onClick={() => setLocale(lc)}
                    className={`rounded-[3px] px-2 py-0.5 uppercase cursor-pointer ${
                      locale === lc
                        ? "bg-[#1A2538] font-semibold text-[#7CE7FF]"
                        : "text-[#7D8CA3] hover:text-[#EEF2F8]"
                    }`}
                  >
                    {lc}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>

        {/* Main Workspace Body */}
        <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-4">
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
        <footer className="border-t border-[#1C2433] bg-[#090C11] px-4 py-3">
          <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#7D8CA3]">
            <p className="max-w-[95ch]">{t(locale, "legal_footer")}</p>
            <span className="font-mono text-[11px] text-[#8D9DB5] tabular-nums">
              1,697 Valid GRID Pro Games · 2026 Holdout Top-5:{" "}
              {(
                validationReport.backtest_2026.next_action_prediction.draftedge_full.top5 * 100
              ).toFixed(1)}
              %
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
