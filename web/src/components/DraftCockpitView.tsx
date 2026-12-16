"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Crosshair,
  Flame,
  GitBranch,
  Lock,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Sliders,
  StepForward,
  Undo2,
} from "lucide-react";
import {
  ROLES,
  advise2026FirstSelection,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
} from "@/lib/draft-engine";
import { t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseSeries,
  TeamDossier,
} from "@/lib/types";
import { ChampAvatar } from "./ChampAvatar";
import { MapSideBadge, PickOrderBadge, RoleGlyph } from "./TacticalPrimitives";

interface PlanSnapshot {
  label: string;
  actions: string[];
  netEdgePct: number;
  projectedProb: number;
}

interface DraftCockpitViewProps {
  locale: Locale;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  gameNumber: number;
  setGameNumber: (g: number) => void;
  ourMapSide: MapSide;
  setOurMapSide: (s: MapSide) => void;
  ourIsFirstPick: boolean;
  setOurIsFirstPick: (fp: boolean) => void;
  actions: string[]; // length <= 20
  setActions: React.Dispatch<React.SetStateAction<string[]>>;
  burnedFearless: FearlessBurnRecord[];
  setBurnedFearless: React.Dispatch<React.SetStateAction<FearlessBurnRecord[]>>;
  comfortSlider: number;
  setComfortSlider: (v: number) => void;
  showcaseSeries: ShowcaseSeries[];
  onLoadShowcaseSeriesGame: (series: ShowcaseSeries, gameNum: number, stepLimit?: number) => void;
  model: DraftModelBundle;
}

export function DraftCockpitView({
  locale,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  gameNumber,
  setGameNumber,
  ourMapSide,
  setOurMapSide,
  ourIsFirstPick,
  setOurIsFirstPick,
  actions,
  setActions,
  burnedFearless,
  setBurnedFearless,
  comfortSlider,
  setComfortSlider,
  showcaseSeries,
  onLoadShowcaseSeriesGame,
  model,
}: DraftCockpitViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [planA, setPlanA] = useState<PlanSnapshot | null>(null);
  const [clockEnabled, setClockEnabled] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [selectedReplayId, setSelectedReplayId] = useState<string>(
    showcaseSeries[0]?.series_id ?? ""
  );
  const searchInputRef = useRef<HTMLInputElement>(null);

  const oppMapSide: MapSide = ourMapSide === "blue" ? "red" : "blue";
  const fpTeamId = ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id;
  const spTeamId = ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id;

  const schedule = useMemo(
    () => build20TurnSchedule(fpTeamId, spTeamId),
    [fpTeamId, spTeamId]
  );

  const currentStepIdx = actions.length; // 0..20
  const activeSlot = currentStepIdx < 20 ? schedule[currentStepIdx] : null;
  const isOurTurn = activeSlot?.teamId === ourTeam.team_id;

  // Optional 30s Mock-Draft Countdown
  useEffect(() => {
    setSecondsLeft(30);
  }, [currentStepIdx, gameNumber]);

  useEffect(() => {
    if (!clockEnabled || !activeSlot) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [clockEnabled, activeSlot]);

  // Global Ctrl+Z keyboard undo shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setActions((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setActions]);

  const burnedMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of burnedFearless) {
      if (b.gameNumber < gameNumber) m.set(b.champion, b.gameNumber);
    }
    return m;
  }, [burnedFearless, gameNumber]);

  const burnedSet = useMemo(() => new Set(burnedMap.keys()), [burnedMap]);
  const usedInCurrentGame = useMemo(() => new Set(actions.filter(Boolean)), [actions]);
  const unavailableSet = useMemo(() => {
    const s = new Set<string>(usedInCurrentGame);
    // Hard Fearless: burned champions cannot be picked (and nobody wastes a ban on an unpickable champ)
    for (const b of burnedSet) s.add(b);
    return s;
  }, [usedInCurrentGame, burnedSet]);

  // Partition current game's locked picks & bans by team
  const { ourBans, oppBans, ourPicks, oppPicks, oppBanEvents } = useMemo(() => {
    const ob: string[] = [];
    const eb: string[] = [];
    const op: string[] = [];
    const ep: string[] = [];
    const ebEvents: Array<{ champ: string; phase: 1 | 2 }> = [];

    actions.forEach((champ, idx) => {
      const sl = schedule[idx];
      if (!sl || !champ) return;
      const ours = sl.teamId === ourTeam.team_id;
      if (sl.type === "ban") {
        if (ours) ob.push(champ);
        else {
          eb.push(champ);
          ebEvents.push({ champ, phase: sl.phase });
        }
      } else {
        if (ours) op.push(champ);
        else ep.push(champ);
      }
    });
    return { ourBans: ob, oppBans: eb, ourPicks: op, oppPicks: ep, oppBanEvents: ebEvents };
  }, [actions, schedule, ourTeam.team_id]);

  // Constraint-Propagated Flex Role Assignments
  const ourRoleState = useMemo(
    () => resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup),
    [ourPicks, model, ourTeam, ourLineup]
  );
  const oppRoleState = useMemo(
    () => resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup),
    [oppPicks, model, oppTeam, oppLineup]
  );

  // Live Elo-Deconfounded Draft Edge Decomposition
  const draftEdge = useMemo(
    () =>
      computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        ourMapSide,
        ourIsFirstPick,
        ourPicks,
        oppPicks,
        burnedFearless: burnedSet,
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
      ourPicks,
      oppPicks,
      burnedSet,
      comfortSlider,
      model,
    ]
  );

  // Top-5 Recommendations for Current Active Slot
  const topRecommendations = useMemo(() => {
    if (!activeSlot) return [];
    const actingIsOur = activeSlot.teamId === ourTeam.team_id;
    return recommendSlotActions({
      slot: activeSlot,
      actingTeam: actingIsOur ? ourTeam : oppTeam,
      oppTeam: actingIsOur ? oppTeam : ourTeam,
      actingLineup: actingIsOur ? ourLineup : oppLineup,
      oppLineup: actingIsOur ? oppLineup : ourLineup,
      actingPicks: actingIsOur ? ourPicks : oppPicks,
      oppPicks: actingIsOur ? oppPicks : ourPicks,
      unavailable: unavailableSet,
      comfortSlider,
      model,
      limit: 5,
    });
  }, [
    activeSlot,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    unavailableSet,
    comfortSlider,
    model,
  ]);

  // Predicted Opponent Next Responses (lookahead to next opponent turn!)
  const predictedOppResponses = useMemo(() => {
    const nextOppSlot = schedule
      .slice(currentStepIdx)
      .find((s) => s.teamId === oppTeam.team_id);
    if (!nextOppSlot) return [];
    return recommendSlotActions({
      slot: nextOppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      unavailable: unavailableSet,
      comfortSlider: 55,
      model,
      limit: 3,
    });
  }, [
    schedule,
    currentStepIdx,
    oppTeam,
    ourTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    ourPicks,
    unavailableSet,
    model,
  ]);

  // Ban Intent Diagnostics + Upcoming Double-Pick Duo-Lock Threats
  const banDiagnoses = useMemo(
    () =>
      oppBanEvents.map((ev) =>
        diagnoseOpponentBan(ev.champ, ev.phase, ourLineup, ourRoleState.openRoleProbs, model)
      ),
    [oppBanEvents, ourLineup, ourRoleState.openRoleProbs, model]
  );

  const duoThreats = useMemo(
    () =>
      detectDuoLockThreats(
        schedule,
        currentStepIdx,
        oppTeam.team_id,
        oppLineup,
        oppRoleState.openRoleProbs,
        unavailableSet,
        model
      ),
    [schedule, currentStepIdx, oppTeam.team_id, oppLineup, oppRoleState.openRoleProbs, unavailableSet, model]
  );

  // Phase-2 Open-Role Pinch Radar
  const openOppPinchRoles = useMemo(() => {
    return ROLES.filter((r) => oppRoleState.openRoleProbs[r] >= 0.45).map((r) => {
      const pl = oppLineup[r];
      const remComfort = pl.pool.filter(
        (p) => p.games >= 3 && !unavailableSet.has(p.champion)
      );
      return {
        role: r,
        player: pl.player_name,
        openProb: oppRoleState.openRoleProbs[r],
        remainingComfort: remComfort,
      };
    });
  }, [oppRoleState.openRoleProbs, oppLineup, unavailableSet]);

  // Live Draft-Conditioned Macro Read & First Selection Advisor
  const macroRead = useMemo(
    () =>
      computeLiveMacroPlanRead({
        ourTeam,
        oppTeam,
        ourPicks,
        oppPicks,
        model,
      }),
    [ourTeam, oppTeam, ourPicks, oppPicks, model]
  );

  const fsAdvice = useMemo(
    () =>
      advise2026FirstSelection({
        gameNumber: Math.min(5, gameNumber + 1),
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: new Set([...burnedSet, ...ourPicks, ...oppPicks]),
        model,
      }),
    [gameNumber, ourTeam, oppTeam, ourLineup, oppLineup, burnedSet, ourPicks, oppPicks, model]
  );

  // Filtered 155-Champion Grid
  const filteredChampions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return Object.values(model.champions)
      .filter((c) => {
        if (q && !c.name.toLowerCase().includes(q)) return false;
        if (roleFilter !== "all" && (c.role_probs[roleFilter] ?? 0) < 0.12) return false;
        return true;
      })
      .sort((a, b) => {
        const aUnavail = unavailableSet.has(a.name) ? 1 : 0;
        const bUnavail = unavailableSet.has(b.name) ? 1 : 0;
        if (aUnavail !== bUnavail) return aUnavail - bUnavail;
        return b.patch_presence - a.patch_presence;
      });
  }, [model.champions, searchQuery, roleFilter, unavailableSet]);

  const lockChampion = (champName: string) => {
    if (!activeSlot) return;
    if (unavailableSet.has(champName)) return;
    setActions((prev) => [...prev, champName]);
    setSearchQuery("");
    searchInputRef.current?.focus();
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const firstAvail = filteredChampions.find((c) => !unavailableSet.has(c.name));
      if (firstAvail) {
        lockChampion(firstAvail.name);
      }
    } else if (e.key === "Escape") {
      setSearchQuery("");
    }
  };

  const completeGameAndAdvance = (weWon: boolean) => {
    const newBurns: FearlessBurnRecord[] = [
      ...burnedFearless.filter((b) => b.gameNumber < gameNumber),
      ...ourPicks.map((c) => ({ champion: c, gameNumber, teamId: ourTeam.team_id })),
      ...oppPicks.map((c) => ({ champion: c, gameNumber, teamId: oppTeam.team_id })),
    ];
    setBurnedFearless(newBurns);
    const nextG = Math.min(5, gameNumber + 1);
    setGameNumber(nextG);
    setActions([]);
    // Apply 2026 First Selection logic: losing team gets First Selection!
    if (!weWon) {
      if (fsAdvice.recommendedChoice === "blue_map") {
        setOurMapSide("blue");
      } else if (fsAdvice.recommendedChoice === "first_pick") {
        setOurIsFirstPick(true);
      } else {
        setOurIsFirstPick(false);
      }
    }
  };

  const activeReplaySeries = showcaseSeries.find((s) => s.series_id === selectedReplayId);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Top Series, 2026 First Selection & Official Replay Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#222B3B] bg-[#111620] px-3.5 py-2.5">
        {/* Game 1..5 Selector */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[4px] border border-[#253044] bg-[#0D121B] p-0.5">
            {[1, 2, 3, 4, 5].map((gn) => (
              <button
                key={gn}
                type="button"
                onClick={() => {
                  setGameNumber(gn);
                  setActions([]);
                }}
                className={`rounded-[3px] px-2.5 py-1 font-mono text-[12px] font-semibold transition-colors cursor-pointer ${
                  gameNumber === gn
                    ? "bg-[#00AEEF] text-[#071019]"
                    : "text-[#9BA8BE] hover:text-[#EEF2F8]"
                }`}
              >
                G{gn}
              </button>
            ))}
          </div>

          {/* Independent 2026 First Selection Controls: Map Side !== Pick Order */}
          <div className="flex items-center gap-1.5 rounded-[4px] border border-[#253044] bg-[#0D121B] px-2 py-1 text-[11.5px]">
            <span className="text-[#8D9DB5]">{t(locale, "map_side_label")}:</span>
            <button
              type="button"
              onClick={() => setOurMapSide(ourMapSide === "blue" ? "red" : "blue")}
              className="cursor-pointer"
            >
              <MapSideBadge side={ourMapSide} locale={locale} />
            </button>
            <span className="mx-0.5 text-[#334155]">|</span>
            <span className="text-[#8D9DB5]">{t(locale, "pick_order_label")}:</span>
            <button
              type="button"
              onClick={() => setOurIsFirstPick(!ourIsFirstPick)}
              className="cursor-pointer"
            >
              <PickOrderBadge isFirstPick={ourIsFirstPick} locale={locale} />
            </button>
          </div>
        </div>

        {/* Official Pro Series Replay Loader + Plan A Branch + Undo/Reset */}
        <div className="flex flex-wrap items-center gap-2">
          {showcaseSeries.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-[4px] border border-[#253044] bg-[#0D121B] px-2 py-1">
              <Play className="h-3.5 w-3.5 text-[#00AEEF]" />
              <select
                aria-label={t(locale, "load_real_series")}
                value={selectedReplayId}
                onChange={(e) => setSelectedReplayId(e.target.value)}
                className="max-w-[190px] sm:max-w-none truncate bg-transparent text-[12px] text-[#D5DFEE] focus:outline-none"
              >
                {showcaseSeries.map((s) => (
                  <option key={s.series_id} value={s.series_id} className="bg-[#111620]">
                    {s.score_summary} ({s.event})
                  </option>
                ))}
              </select>
              {activeReplaySeries && (
                <div className="flex flex-wrap items-center gap-1 border-l border-[#232F42] pl-1.5">
                  {activeReplaySeries.games.map((sg) => (
                    <button
                      key={sg.game_number}
                      type="button"
                      onClick={() =>
                        onLoadShowcaseSeriesGame(activeReplaySeries, sg.game_number)
                      }
                      className="rounded-[3px] border border-[#2B3950] bg-[#162032] px-1.5 py-0.5 font-mono text-[10.5px] text-[#7CE7FF] hover:bg-[#00AEEF]/20 cursor-pointer"
                      title={`Load ${activeReplaySeries.score_summary} Game ${sg.game_number}`}
                    >
                      {t(locale, "load_game_short")}{sg.game_number}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              setPlanA({
                label: `G${gameNumber} Step ${actions.length}`,
                actions: [...actions],
                netEdgePct: draftEdge.netDraftEdgePct,
                projectedProb: draftEdge.projectedProb,
              })
            }
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#2B374D] bg-[#151D2B] px-2.5 py-1 text-[12px] text-[#C7D2E4] hover:border-[#00AEEF]/60 cursor-pointer"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#00AEEF]" />
            <span>{t(locale, "branch_save_btn")}</span>
          </button>

          {planA && (
            <button
              type="button"
              onClick={() => setActions([...planA.actions])}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#F5A524]/45 bg-[#F5A524]/12 px-2.5 py-1 font-mono text-[11.5px] text-[#FCD34D] cursor-pointer tabular-nums"
            >
              <span>
                vs Plan A:{" "}
                {draftEdge.netDraftEdgePct - planA.netEdgePct >= 0 ? "+" : ""}
                {(draftEdge.netDraftEdgePct - planA.netEdgePct).toFixed(2)}% (Restore)
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={actions.length === 0}
            onClick={() => setActions((prev) => prev.slice(0, -1))}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#2B374D] bg-[#151D2B] px-2.5 py-1 text-[12px] text-[#C7D2E4] hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>{t(locale, "undo_btn")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActions([])}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#2B374D] bg-[#151D2B] px-2 py-1 text-[12px] text-[#9BA8BE] hover:text-white cursor-pointer"
            title={t(locale, "reset_game_btn")}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      {/* Hard Fearless Burned Vault Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[#222B3B] bg-[#0E131C] px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] font-semibold text-[#F59E0B] tabular-nums">
            <Lock className="h-3.5 w-3.5" />
            {t(locale, "fearless_vault")} ({burnedMap.size}):
          </span>
          {burnedMap.size === 0 ? (
            <span className="text-[12px] text-[#7D8CA3]">{t(locale, "no_burned_yet")}</span>
          ) : (
            <div className="flex flex-wrap items-center gap-1">
              {Array.from(burnedMap.entries()).map(([ch, gn]) => (
                <span
                  key={ch}
                  className="inline-flex items-center gap-1 rounded-[3px] border border-[#D97706]/35 bg-[#1B150C] px-1.5 py-0.5 font-mono text-[11px] text-[#FCD34D]"
                >
                  {ch} <span className="text-[#B45309]">G{gn}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        {(ourPicks.length === 5 && oppPicks.length === 5 && gameNumber < 5) && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => completeGameAndAdvance(true)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#10B981]/50 bg-[#10B981]/15 px-2.5 py-1 text-[11.5px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/25 cursor-pointer"
            >
              <StepForward className="h-3.5 w-3.5" />
              {t(locale, "next_game_our_win")}
            </button>
            <button
              type="button"
              onClick={() => completeGameAndAdvance(false)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#E5484D]/50 bg-[#E5484D]/15 px-2.5 py-1 text-[11.5px] font-semibold text-[#FCA5A5] hover:bg-[#E5484D]/25 cursor-pointer"
            >
              <StepForward className="h-3.5 w-3.5" />
              {t(locale, "next_game_opp_win")}
            </button>
          </div>
        )}
      </div>

      {/* Main 3-Column Broadcast Draft Workbench */}
      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        {/* LEFT COLUMN (3 cols): OUR TEAM DRAFT STACK */}
        <section
          className={`flex flex-col rounded-[6px] border bg-[#111620] xl:col-span-3 ${
            ourMapSide === "blue" ? "border-[#00AEEF]/45" : "border-[#E5484D]/45"
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#1E2736] px-3.5 py-2.5">
            <div>
              <div className="text-[14px] font-semibold text-[#EEF2F8]">{ourTeam.team_name}</div>
              <div className="mt-1 flex items-center gap-1.5">
                <MapSideBadge side={ourMapSide} locale={locale} />
                <PickOrderBadge isFirstPick={ourIsFirstPick} locale={locale} />
              </div>
            </div>
            <div className="text-right font-mono text-[11px] text-[#8D9DB5] tabular-nums">
              <div>Elo {Math.round(ourTeam.elo)}</div>
              <div>{ourTeam.coach_dna.active_regime.head_coach}</div>
            </div>
          </div>

          {/* Bans Row (3 Phase-1 + 2 Phase-2) */}
          <div className="flex items-center justify-between gap-1.5 border-b border-[#1E2736] bg-[#0D121B] px-3 py-2">
            <span className="font-mono text-[10.5px] uppercase text-[#7D8CA3]">{t(locale, "bans_label")}</span>
            <div className="flex items-center gap-1">
              {[0, 1, 2, 3, 4].map((bIdx) => {
                const bChamp = ourBans[bIdx];
                return (
                  <React.Fragment key={bIdx}>
                    {bIdx === 3 && <span className="mx-0.5 h-5 w-[1px] bg-[#263246]" />}
                    {bChamp ? (
                      <ChampAvatar
                        name={bChamp}
                        ddKey={model.champions[bChamp]?.dd_key}
                        size="xs"
                        banned
                      />
                    ) : (
                      <div className="h-6 w-6 rounded-[3px] border border-dashed border-[#273246] bg-[#131926]" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* 5 Pick Slots */}
          <div className="divide-y divide-[#1A2230]">
            {[0, 1, 2, 3, 4].map((pIdx) => {
              const pChamp = ourPicks[pIdx];
              const resolved = ourRoleState.resolvedPicks[pIdx];
              const assignedPlayer = resolved ? ourLineup[resolved.primaryRole] : undefined;
              const isNextOurPickSlot =
                activeSlot?.type === "pick" && isOurTurn && ourPicks.length === pIdx;

              return (
                <div
                  key={pIdx}
                  className={`flex items-center justify-between gap-2.5 px-3.5 py-3 ${
                    isNextOurPickSlot ? "bg-[#00AEEF]/10" : ""
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {pChamp ? (
                      <ChampAvatar
                        name={pChamp}
                        ddKey={model.champions[pChamp]?.dd_key}
                        size="md"
                      />
                    ) : (
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border font-mono text-[11px] ${
                          isNextOurPickSlot
                            ? "border-[#00AEEF] bg-[#00AEEF]/15 text-[#7CE7FF]"
                            : "border-dashed border-[#2A364B] bg-[#0E131C] text-[#6E7D96]"
                        }`}
                      >
                        P{pIdx + 1}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold text-[#EEF2F8]">
                        {pChamp || (isNextOurPickSlot ? "Active Pick Slot" : `Pick ${pIdx + 1}`)}
                      </div>
                      {resolved ? (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#9BA8BE]">
                          <RoleGlyph role={resolved.primaryRole} className="h-3 w-3 text-[#00AEEF]" />
                          <span>{assignedPlayer?.player_name}</span>
                          <span
                            className={`rounded-[2px] px-1 py-[0.5px] text-[10px] ${
                              resolved.flexBadge === "locked"
                                ? "bg-[#1A2334] text-[#9BA8BE]"
                                : "bg-[#00AEEF]/15 text-[#7CE7FF]"
                            }`}
                          >
                            {resolved.flexNote}
                          </span>
                        </div>
                      ) : (
                        <div className="font-mono text-[11px] text-[#6E7D96]">
                          {ourIsFirstPick ? ["FP P1", "FP P2", "FP P3", "FP P4", "FP P5"][pIdx] : ["SP P1", "SP P2", "SP P3", "SP P4", "SP P5"][pIdx]}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Open-Role Probability Footer */}
          <div className="mt-auto border-t border-[#1E2736] bg-[#0D121B] px-3.5 py-2.5">
            <div className="mb-1.5 font-mono text-[10.5px] uppercase text-[#7D8CA3]">
              {t(locale, "unfilled_roles")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ROLES.map((r) => {
                const p = ourRoleState.openRoleProbs[r];
                return (
                  <span
                    key={r}
                    className={`inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums ${
                      p >= 0.45
                        ? "border-[#2B3950] bg-[#162032] text-[#D5DFEE]"
                        : "border-[#1A2230] bg-[#0F141E] text-[#56637A]"
                    }`}
                  >
                    {r.slice(0, 3).toUpperCase()} {Math.round(p * 100)}%
                  </span>
                );
              })}
            </div>
          </div>
        </section>

        {/* CENTER COLUMN (6 cols): LIVE TURN ENGINE, DRAFT EDGE WATERFALL, RECOMMENDATIONS & PICKER */}
        <section className="flex flex-col gap-3.5 xl:col-span-6">
          {/* 1. Elo-Deconfounded Draft Edge Decomposition + Meta <-> Comfort Slider */}
          <div className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[#EEF2F8]">
                {t(locale, "draft_edge_heading")}
              </h2>
              <div className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                <span className="text-[#8D9DB5]">
                  {t(locale, "pregame_elo_prior")}:{" "}
                  <strong className="text-[#C7D2E4]">
                    {(draftEdge.pregameBaseProb * 100).toFixed(1)}%
                  </strong>
                </span>
                <span className="text-[#334155]">|</span>
                <span className="text-[#8D9DB5]">
                  {t(locale, "net_draft_edge")}:{" "}
                  <strong
                    className={
                      draftEdge.netDraftEdgePct >= 0 ? "text-[#10B981]" : "text-[#FF8589]"
                    }
                  >
                    {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
                    {draftEdge.netDraftEdgePct.toFixed(2)}%
                  </strong>
                </span>
                <span className="text-[#334155]">|</span>
                <span className="rounded-[3px] border border-[#2B374D] bg-[#161E2C] px-1.5 py-0.5 text-[#EEF2F8]">
                  {Math.round(draftEdge.probBand[0] * 100)}–
                  {Math.round(draftEdge.probBand[1] * 100)}%
                </span>
              </div>
            </div>

            {/* Dual Tug-of-War Win Projection Bar */}
            <div className="mt-2.5">
              <div className="flex h-2.5 w-full overflow-hidden rounded-[3px] border border-[#263246] bg-[#1A2232]">
                <div
                  className={ourMapSide === "blue" ? "bg-[#00AEEF]" : "bg-[#E5484D]"}
                  style={{ width: `${Math.round(draftEdge.projectedProb * 100)}%` }}
                />
                <div
                  className={oppMapSide === "blue" ? "bg-[#00AEEF]/45" : "bg-[#E5484D]/45"}
                  style={{ width: `${100 - Math.round(draftEdge.projectedProb * 100)}%` }}
                />
              </div>
            </div>

            {/* 5 Additive Component Chips */}
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 sm:grid-cols-5 font-mono text-[11px] tabular-nums">
              {[
                [t(locale, "factor_comfort"), draftEdge.factorsPct.comfortForm],
                [t(locale, "factor_synergy"), draftEdge.factorsPct.duoSynergy],
                [t(locale, "factor_counter"), draftEdge.factorsPct.laneCounter],
                [t(locale, "factor_comp"), draftEdge.factorsPct.compStructure],
                [t(locale, "factor_pool"), draftEdge.factorsPct.fearlessPoolHealth],
              ].map(([lbl, val]) => {
                const num = Number(val);
                return (
                  <div
                    key={String(lbl)}
                    className="rounded-[4px] border border-[#1E2736] bg-[#0D121B] px-2 py-1.5"
                  >
                    <div className="truncate font-sans text-[10.5px] text-[#8D9DB5]">
                      {String(lbl)}
                    </div>
                    <div
                      className={`mt-0.5 font-semibold ${
                        num > 0.05
                          ? "text-[#10B981]"
                          : num < -0.05
                          ? "text-[#FF8589]"
                          : "text-[#C7D2E4]"
                      }`}
                    >
                      {num >= 0 ? "+" : ""}
                      {num.toFixed(2)}%
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Coaching Philosophy Slider: Meta Priority <-> Player Comfort */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2736] pt-2.5 text-[12px]">
              <label
                htmlFor="comfort-slider"
                className="inline-flex items-center gap-1.5 font-medium text-[#B8C4D9]"
              >
                <Sliders className="h-3.5 w-3.5 text-[#00AEEF]" />
                <span>{t(locale, "meta_comfort_slider")}</span>
              </label>
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] text-[#7D8CA3]">Meta {100 - comfortSlider}%</span>
                <input
                  id="comfort-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={comfortSlider}
                  onChange={(e) => setComfortSlider(Number(e.target.value))}
                  className="h-1.5 w-32 accent-[#00AEEF] cursor-pointer"
                />
                <span className="font-mono text-[11px] text-[#5CE1FF] tabular-nums">
                  Comfort {comfortSlider}%
                </span>
              </div>
            </div>
          </div>

          {/* 2. Active Turn Status + Top-5 Recommendations + Opponent Next Responses */}
          <div className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2736] pb-2.5">
              {activeSlot ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-[3px] px-2 py-0.5 font-mono text-[11.5px] font-bold uppercase ${
                      activeSlot.type === "ban"
                        ? "bg-[#E5484D]/20 text-[#FF8589] border border-[#E5484D]/45"
                        : "bg-[#00AEEF]/20 text-[#7CE7FF] border border-[#00AEEF]/45"
                    }`}
                  >
                    Turn {activeSlot.seq}/20 · {activeSlot.label} ({activeSlot.type.toUpperCase()})
                  </span>
                  <span className="text-[13.5px] font-semibold text-[#EEF2F8]">
                    {isOurTurn ? ourTeam.team_name : oppTeam.team_name} Acting
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#10B981]">
                  <Check className="h-4 w-4" />
                  <span>Draft Complete (20/20 Actions Locked)</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => setClockEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-mono text-[11.5px] cursor-pointer tabular-nums ${
                  clockEnabled
                    ? "border-[#F5A524]/50 bg-[#F5A524]/15 text-[#FCD34D]"
                    : "border-[#2A364B] bg-[#151D2B] text-[#8D9DB5]"
                }`}
              >
                <Clock className="h-3 w-3" />
                <span>{clockEnabled ? `${secondsLeft}s` : t(locale, "timer_off")}</span>
              </button>
            </div>

            {activeSlot && (
              <div className="mt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[#D5DFEE]">
                    {t(locale, "top_recommendations")} (1-Click Lock)
                  </span>
                  <span className="font-mono text-[11px] text-[#7D8CA3]">
                    {isOurTurn ? ourTeam.team_name : oppTeam.team_name} perspective
                  </span>
                </div>

                <div className="divide-y divide-[#1A2230] rounded-[4px] border border-[#1E2736] bg-[#0D121B]">
                  {topRecommendations.map((rec, idx) => (
                    <button
                      key={rec.champion}
                      type="button"
                      onClick={() => lockChampion(rec.champion)}
                      className="flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left hover:bg-[#162032] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-4 font-mono text-[11px] font-bold text-[#6E7D96]">
                          #{idx + 1}
                        </span>
                        <ChampAvatar
                          name={rec.champion}
                          ddKey={model.champions[rec.champion]?.dd_key}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-semibold text-[#EEF2F8]">
                              {rec.champion}
                            </span>
                            <span className="inline-flex items-center gap-0.5 font-mono text-[10.5px] uppercase text-[#8D9DB5]">
                              <RoleGlyph role={rec.role} className="h-3 w-3" />
                              {rec.role}
                            </span>
                            {rec.tags.map((tg) => (
                              <span
                                key={tg}
                                className="rounded-[2px] border border-[#28354A] bg-[#161F2E] px-1.5 py-[0.5px] font-mono text-[10px] text-[#7CE7FF]"
                              >
                                {tg}
                              </span>
                            ))}
                          </div>
                          <div className="truncate text-[11.5px] text-[#9BA8BE]">{rec.reason}</div>
                          {rec.volatileBlindWarning && (
                            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#F59E0B]">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span>{rec.volatileBlindWarning}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[12px] font-semibold text-[#5CE1FF] tabular-nums">
                        {Math.round(rec.probability * 100)}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Predicted Opponent Next Responses */}
            {predictedOppResponses.length > 0 && isOurTurn && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#1E2736] bg-[#0E131C] px-3 py-2 text-[11.5px]">
                <span className="font-medium text-[#9BA8BE]">
                  {t(locale, "predicted_opp_responses")} ({oppTeam.team_name}):
                </span>
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  {predictedOppResponses.map((pr) => (
                    <span
                      key={pr.champion}
                      className="inline-flex items-center gap-1 text-[#EEF2F8]"
                    >
                      <ChampAvatar
                        name={pr.champion}
                        ddKey={model.champions[pr.champion]?.dd_key}
                        size="xs"
                      />
                      <span>{pr.champion}</span>
                      <span className="text-[#8D9DB5]">({Math.round(pr.probability * 100)}%)</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. Zero-Friction Keyboard Search & 155-Champion Selector Grid */}
          <div className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="relative flex-1 min-w-[210px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7D8CA3]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={t(locale, "search_placeholder")}
                  className="w-full rounded-[4px] border border-[#2B374D] bg-[#0D121B] py-1.5 pl-8 pr-3 text-[12.5px] text-[#EEF2F8] placeholder-[#6E7D96] focus:border-[#00AEEF] focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-[4px] border border-[#253044] bg-[#0D121B] p-0.5">
                {(["all", ...ROLES] as const).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    onClick={() => setRoleFilter(rf)}
                    className={`rounded-[3px] px-2 py-1 font-mono text-[11px] uppercase cursor-pointer ${
                      roleFilter === rf
                        ? "bg-[#1E2A3F] text-[#7CE7FF]"
                        : "text-[#8D9DB5] hover:text-[#EEF2F8]"
                    }`}
                  >
                    {rf === "all" ? "ALL" : rf.slice(0, 3)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid max-h-[256px] grid-cols-5 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-8">
              {filteredChampions.map((c) => {
                const bGame = burnedMap.get(c.name);
                const isUsed = usedInCurrentGame.has(c.name);
                const disabled = !activeSlot || bGame !== undefined || isUsed;

                return (
                  <button
                    key={c.name}
                    type="button"
                    disabled={disabled}
                    onClick={() => lockChampion(c.name)}
                    className={`flex flex-col items-center gap-1 rounded-[4px] border p-1.5 text-center transition-colors ${
                      disabled
                        ? "border-[#1A2230] bg-[#0C1018] opacity-45 cursor-not-allowed"
                        : "border-[#222D40] bg-[#141B27] hover:border-[#00AEEF] cursor-pointer"
                    }`}
                  >
                    <ChampAvatar
                      name={c.name}
                      ddKey={c.dd_key}
                      size="sm"
                      burnedGame={bGame}
                      banned={isUsed && !ourPicks.includes(c.name) && !oppPicks.includes(c.name)}
                    />
                    <span className="w-full truncate text-[10.5px] font-medium text-[#D5DFEE]">
                      {c.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN (3 cols): OPPONENT STACK + BAN INTENT / DUO-LOCK / MACRO / FIRST SELECTION */}
        <section className="flex flex-col gap-3.5 xl:col-span-3">
          {/* Opponent Draft Stack */}
          <div
            className={`flex flex-col rounded-[6px] border bg-[#111620] ${
              oppMapSide === "blue" ? "border-[#00AEEF]/45" : "border-[#E5484D]/45"
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#1E2736] px-3.5 py-2.5">
              <div>
                <div className="text-[14px] font-semibold text-[#EEF2F8]">{oppTeam.team_name}</div>
                <div className="mt-1 flex items-center gap-1.5">
                  <MapSideBadge side={oppMapSide} locale={locale} />
                  <PickOrderBadge isFirstPick={!ourIsFirstPick} locale={locale} />
                </div>
              </div>
              <div className="text-right font-mono text-[11px] text-[#8D9DB5] tabular-nums">
                <div>Elo {Math.round(oppTeam.elo)}</div>
                <div>{oppTeam.coach_dna.active_regime.head_coach}</div>
              </div>
            </div>

            {/* Opponent Bans */}
            <div className="flex items-center justify-between gap-1.5 border-b border-[#1E2736] bg-[#0D121B] px-3 py-2">
              <span className="font-mono text-[10.5px] uppercase text-[#7D8CA3]">{t(locale, "bans_label")}</span>
              <div className="flex items-center gap-1">
                {[0, 1, 2, 3, 4].map((bIdx) => {
                  const bChamp = oppBans[bIdx];
                  return (
                    <React.Fragment key={bIdx}>
                      {bIdx === 3 && <span className="mx-0.5 h-5 w-[1px] bg-[#263246]" />}
                      {bChamp ? (
                        <ChampAvatar
                          name={bChamp}
                          ddKey={model.champions[bChamp]?.dd_key}
                          size="xs"
                          banned
                        />
                      ) : (
                        <div className="h-6 w-6 rounded-[3px] border border-dashed border-[#273246] bg-[#131926]" />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Opponent 5 Picks */}
            <div className="divide-y divide-[#1A2230]">
              {[0, 1, 2, 3, 4].map((pIdx) => {
                const pChamp = oppPicks[pIdx];
                const resolved = oppRoleState.resolvedPicks[pIdx];
                const assignedPlayer = resolved ? oppLineup[resolved.primaryRole] : undefined;
                const isNextOppPick =
                  activeSlot?.type === "pick" && !isOurTurn && oppPicks.length === pIdx;

                return (
                  <div
                    key={pIdx}
                    className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 ${
                      isNextOppPick ? "bg-[#E5484D]/10" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {pChamp ? (
                        <ChampAvatar
                          name={pChamp}
                          ddKey={model.champions[pChamp]?.dd_key}
                          size="sm"
                        />
                      ) : (
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border font-mono text-[10.5px] ${
                            isNextOppPick
                              ? "border-[#E5484D] bg-[#E5484D]/15 text-[#FF9CA0]"
                              : "border-dashed border-[#2A364B] bg-[#0E131C] text-[#6E7D96]"
                          }`}
                        >
                          P{pIdx + 1}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-[#EEF2F8]">
                          {pChamp || `Opp Pick ${pIdx + 1}`}
                        </div>
                        {resolved && (
                          <div className="flex flex-wrap items-center gap-1 font-mono text-[10.5px] text-[#9BA8BE]">
                            <span>{assignedPlayer?.player_name}</span>
                            <span className="text-[#7CE7FF]">· {resolved.flexNote}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ban Intent Reader + SP1+SP2 Duo-Lock Trap Radar */}
          <div className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-3.5">
            <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#EEF2F8]">
              <ShieldAlert className="h-4 w-4 text-[#F5A524]" />
              <span>{t(locale, "ban_intent_heading")}</span>
            </h3>

            {duoThreats.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {duoThreats.map((dt) => (
                  <div
                    key={`${dt.champA}-${dt.champB}`}
                    className="rounded-[4px] border border-[#F59E0B]/45 bg-[#F59E0B]/10 p-2 text-[11.5px]"
                  >
                    <div className="font-semibold text-[#FCD34D]">
                      Duo-Lock Threat ({dt.turnWindow}): {dt.champA} + {dt.champB}
                    </div>
                    <div className="mt-0.5 text-[#D5DFEE]">{dt.note}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-2 divide-y divide-[#1A2230]">
              {banDiagnoses.length === 0 ? (
                <p className="py-2 text-[12px] text-[#7D8CA3]">
                  Lock opponent bans to classify Target Bans, Hot-Form Denials, and Counter-Protection Setup Tells.
                </p>
              ) : (
                banDiagnoses.slice(-3).map((bd, i) => (
                  <div key={`${bd.champion}-${i}`} className="py-2 text-[11.5px]">
                    <div className="flex items-center gap-1.5 font-semibold text-[#EEF2F8]">
                      {bd.category === "target_hot" && (
                        <Flame className="h-3.5 w-3.5 text-[#F59E0B]" />
                      )}
                      <span>
                        {bd.champion}: {bd.headline}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[#9BA8BE]">{bd.detail}</div>
                    {bd.counterAction && (
                      <div className="mt-0.5 font-mono text-[10.5px] text-[#5CE1FF]">
                        {bd.counterAction}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Phase-2 Open-Role Pinch Summary */}
            {openOppPinchRoles.length > 0 && openOppPinchRoles.length <= 3 && (
              <div className="mt-2 border-t border-[#1E2736] pt-2">
                <div className="mb-1 flex items-center gap-1 font-mono text-[10.5px] uppercase text-[#FCD34D]">
                  <Crosshair className="h-3 w-3" />
                  <span>{t(locale, "role_pinch_heading")}</span>
                </div>
                {openOppPinchRoles.map((pr) => (
                  <div key={pr.role} className="text-[11.5px] text-[#C7D2E4] py-0.5">
                    <strong>
                      {pr.player} ({pr.role.toUpperCase()})
                    </strong>
                    :{" "}
                    {pr.remainingComfort.length > 0
                      ? pr.remainingComfort
                          .slice(0, 3)
                          .map((c) => `${c.champion}(${c.games}g)`)
                          .join(", ")
                      : "0 comfort picks left!"}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Draft-Conditioned Early Macro Read + Comp Warnings + First Selection Advisor */}
          <div className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-3.5 text-[12px]">
            <h3 className="text-[13.5px] font-semibold text-[#EEF2F8]">
              {t(locale, "live_macro_read_heading")}
            </h3>
            <div className="mt-1 font-mono text-[11px] text-[#5CE1FF]">
              {draftEdge.compDiagnostics.midJungleSynergyLabel}
            </div>

            {draftEdge.compDiagnostics.warnings.length > 0 && (
              <div className="mt-2 space-y-1">
                {draftEdge.compDiagnostics.warnings.map((w) => (
                  <div
                    key={w}
                    className="flex items-start gap-1.5 rounded-[3px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-2 py-1 text-[11px] text-[#FCA5A5]"
                  >
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <ul className="mt-2 space-y-1.5 border-t border-[#1E2736] pt-2 text-[11.5px] text-[#B8C4D9]">
              {macroRead.bullets.map((b, idx) => (
                <li key={idx} className="leading-snug">
                  • {b}
                </li>
              ))}
            </ul>

            <div className="mt-2.5 border-t border-[#1E2736] pt-2">
              <div className="font-mono text-[10.5px] uppercase text-[#8D9DB5]">
                {t(locale, "first_selection_advisor_heading")}
              </div>
              <div className="mt-0.5 font-semibold text-[#FCD34D]">{fsAdvice.headline}</div>
              <div className="text-[11px] text-[#9BA8BE]">{fsAdvice.rationale}</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
