"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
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
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { RiftMacroMap } from "./RiftMacroMap";
import { MapSideBadge, PickOrderBadge, RoleGlyph, TeamCrest } from "./TacticalPrimitives";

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
  actions: string[];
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
  const [replayMenuOpen, setReplayMenuOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [edgeDrawerOpen, setEdgeDrawerOpen] = useState(false);
  const [intelTab, setIntelTab] = useState<"bans" | "macro" | "selection">("bans");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const replayMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!replayMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (replayMenuRef.current && !replayMenuRef.current.contains(e.target as Node)) {
        setReplayMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [replayMenuOpen]);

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

  // Optional 30s Countdown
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

  // Predicted Opponent Next Responses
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
    [
      schedule,
      currentStepIdx,
      oppTeam.team_id,
      oppLineup,
      oppRoleState.openRoleProbs,
      unavailableSet,
      model,
    ]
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

  const activeReplaySeries =
    showcaseSeries.find((s) => s.series_id === selectedReplayId) ?? showcaseSeries[0];

  const primaryRec = topRecommendations[0];
  const secondaryRecs = topRecommendations.slice(1, 5);

  // Group burned Fearless champions by game number (G1..G4)
  const burnsByGame = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const [ch, gn] of burnedMap.entries()) {
      const list = map.get(gn) ?? [];
      list.push(ch);
      map.set(gn, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [burnedMap]);

  return (
    <div className="flex flex-col gap-4">
      {/* 1. Compact Top Series, 2026 First Selection, Pro Replay & Fearless Vault Toolbar */}
      <section className="tactical-panel flex flex-wrap items-center justify-between gap-2.5 rounded-[9px] px-3.5 py-2.5">
        {/* Left: Game G1..G5 + Independent 2026 First Selection Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[6px] border border-[#2A2A36] bg-[#0D0D11] p-0.5">
            {[1, 2, 3, 4, 5].map((gn) => (
              <button
                key={gn}
                type="button"
                onClick={() => {
                  setGameNumber(gn);
                  setActions([]);
                }}
                className={`tactical-btn rounded-[4px] px-2.5 py-1 font-mono text-[12px] font-bold cursor-pointer ${
                  gameNumber === gn
                    ? "bg-[#D4A853] text-[#110E08]"
                    : "text-[#8FA0BA] hover:text-[#F1F5FB]"
                }`}
              >
                G{gn}
              </button>
            ))}
          </div>

          {/* Decoupled 2026 First Selection Pills */}
          <div className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#2A2A36] bg-[#101015] px-2 py-1 text-[11.5px]">
            <span className="font-mono text-[10.5px] uppercase text-[#7888A3]">
              {t(locale, "map_side_label")}:
            </span>
            <button
              type="button"
              onClick={() => setOurMapSide(ourMapSide === "blue" ? "red" : "blue")}
              className="tactical-btn cursor-pointer"
              title="Toggle 2026 Map Side independently from Draft Pick Order"
            >
              <MapSideBadge side={ourMapSide} locale={locale} />
            </button>
            <span className="mx-0.5 text-[#2D2D3A]">|</span>
            <span className="font-mono text-[10.5px] uppercase text-[#7888A3]">
              {t(locale, "pick_order_label")}:
            </span>
            <button
              type="button"
              onClick={() => setOurIsFirstPick(!ourIsFirstPick)}
              className="tactical-btn cursor-pointer"
              title="Toggle 1st Pick (FP) vs 2nd Pick (SP) independently from Map Side"
            >
              <PickOrderBadge isFirstPick={ourIsFirstPick} locale={locale} />
            </button>
          </div>

          {/* Fearless Vault Pill */}
          <button
            type="button"
            onClick={() => setVaultOpen((v) => !v)}
            className={`tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 font-mono text-[11.5px] font-semibold cursor-pointer tabular-nums ${
              burnedMap.size > 0
                ? "border-[#D97706]/55 bg-[#1B1307] text-[#FCD34D]"
                : "border-[#2A2A36] bg-[#111116] text-[#8898B3]"
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            <span>
              {t(locale, "fearless_vault")} ({burnedMap.size})
            </span>
            {burnedMap.size > 0 &&
              (vaultOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              ))}
          </button>
        </div>

        {/* Right: Custom Pro Series Replay Menu + Plan A Branch + Undo/Reset + Clock */}
        <div className="flex flex-wrap items-center gap-1.5">
          {showcaseSeries.length > 0 && (
            <div ref={replayMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setReplayMenuOpen((v) => !v)}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#2E2E3B] bg-[#16161D] px-2.5 py-1.5 text-[12px] font-semibold text-[#D6E1F2] hover:border-[#D4A853]/60 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 text-[#D4A853]" />
                <span>{t(locale, "load_real_series")}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#7A8BA6]" />
              </button>

              {replayMenuOpen && (
                <div className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-50 w-[330px] rounded-[8px] border border-[#2C3E59] bg-[#131319] p-2.5 shadow-[0_22px_50px_rgba(0,0,0,0.88)]">
                  <div className="mb-2 font-mono text-[10.5px] uppercase tracking-wider text-[#8898B3]">
                    Official Cloud9 GRID Series Replays
                  </div>
                  <div className="space-y-2">
                    {showcaseSeries.map((s) => {
                      const isSel = s.series_id === activeReplaySeries?.series_id;
                      return (
                        <div
                          key={s.series_id}
                          className={`rounded-[6px] border p-2 ${
                            isSel
                              ? "border-[#D4A853]/45 bg-[#1C1811]"
                              : "border-[#252530] bg-[#0F1622]"
                          }`}
                        >
                          <div className="text-[12.5px] font-semibold text-[#F1F5FB]">
                            {s.score_summary}
                          </div>
                          <div className="font-mono text-[10.5px] text-[#8898B3]">
                            {s.event} · Patch {s.patch}
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {s.games.map((sg) => (
                              <button
                                key={sg.game_number}
                                type="button"
                                onClick={() => {
                                  setSelectedReplayId(s.series_id);
                                  onLoadShowcaseSeriesGame(s, sg.game_number, 12);
                                  setReplayMenuOpen(false);
                                }}
                                className="tactical-btn rounded-[4px] border border-[#2B3D57] bg-[#231D13] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F3D58D] hover:bg-[#D4A853]/25 cursor-pointer"
                              >
                                {t(locale, "load_game_short")}
                                {sg.game_number} (Pivot)
                              </button>
                            ))}
                            {s.games[0] && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedReplayId(s.series_id);
                                  onLoadShowcaseSeriesGame(
                                    s,
                                    s.games[s.games.length - 1].game_number,
                                    20
                                  );
                                  setReplayMenuOpen(false);
                                }}
                                className="tactical-btn rounded-[4px] border border-[#253348] bg-[#16161D] px-2 py-0.5 font-mono text-[10.5px] text-[#B8C6DC] hover:text-white cursor-pointer"
                              >
                                Full G{s.games[s.games.length - 1].game_number}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              setPlanA({
                label: `G${gameNumber} T${actions.length}`,
                actions: [...actions],
                netEdgePct: draftEdge.netDraftEdgePct,
                projectedProb: draftEdge.projectedProb,
              })
            }
            className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#2C2C38] bg-[#16161D] px-2.5 py-1.5 text-[12px] font-medium text-[#CBD6E8] hover:border-[#D4A853]/55 cursor-pointer"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#D4A853]" />
            <span>{t(locale, "branch_save_btn")}</span>
          </button>

          {planA && (
            <button
              type="button"
              onClick={() => setActions([...planA.actions])}
              className="tactical-btn inline-flex items-center gap-1 rounded-[6px] border border-[#D8A648]/55 bg-[#1B1407] px-2.5 py-1.5 font-mono text-[11.5px] font-semibold text-[#FCD34D] cursor-pointer tabular-nums"
            >
              <span>
                vs {planA.label}:{" "}
                {draftEdge.netDraftEdgePct - planA.netEdgePct >= 0 ? "+" : ""}
                {(draftEdge.netDraftEdgePct - planA.netEdgePct).toFixed(2)}%
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={actions.length === 0}
            onClick={() => setActions((prev) => prev.slice(0, -1))}
            className="tactical-btn inline-flex items-center gap-1 rounded-[6px] border border-[#2C2C38] bg-[#16161D] px-2.5 py-1.5 text-[12px] font-medium text-[#CBD6E8] hover:text-white disabled:opacity-40 cursor-pointer"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>{t(locale, "undo_btn")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActions([])}
            className="tactical-btn inline-flex items-center justify-center rounded-[6px] border border-[#2C2C38] bg-[#16161D] p-1.5 text-[#9AA8BF] hover:text-white cursor-pointer"
            title={t(locale, "reset_game_btn")}
            aria-label={t(locale, "reset_game_btn")}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setClockEnabled((v) => !v)}
            className={`tactical-btn inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1.5 font-mono text-[11.5px] font-semibold cursor-pointer tabular-nums ${
              clockEnabled
                ? "border-[#F59E0B]/55 bg-[#1C1407] text-[#FCD34D]"
                : "border-[#2C2C38] bg-[#16161D] text-[#8FA0BA]"
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span>{clockEnabled ? `${secondsLeft}s` : t(locale, "timer_off")}</span>
          </button>
        </div>
      </section>

      {/* Expandable Hard Fearless Portrait Shelf */}
      {vaultOpen && burnedMap.size > 0 && (
        <section className="rounded-[8px] border border-[#D97706]/40 bg-[#120E08] px-4 py-3">
          <div className="flex flex-wrap items-center gap-4">
            {burnsByGame.map(([gn, champs]) => (
              <div key={gn} className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-[4px] border border-[#D97706]/50 bg-[#1F1609] px-2 py-0.5 font-mono text-[11px] font-bold text-[#FBBF24]">
                  Game {gn}
                </span>
                {champs.map((ch) => (
                  <div
                    key={ch}
                    className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#2C2315] bg-[#17120B] px-1.5 py-1"
                  >
                    <ChampAvatar
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      size="xs"
                      burnedGame={gn}
                    />
                    <span className="text-[11.5px] font-medium text-[#E6D5B8]">{ch}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Between-Game Completion Banner when 10 Picks Locked */}
      {ourPicks.length === 5 && oppPicks.length === 5 && gameNumber < 5 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#10B981]/45 bg-[#0A1915] px-4 py-2.5">
          <div className="text-[13px] font-medium text-[#D1FAE5]">
            <strong>Game {gameNumber} Draft Complete (20/20)</strong> — Lock all 10 picked
            champions into the Hard Fearless Vault and advance to Game {gameNumber + 1}:
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => completeGameAndAdvance(true)}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#10B981]/60 bg-[#10B981]/20 px-3 py-1.5 text-[12px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/30 cursor-pointer"
            >
              <StepForward className="h-3.5 w-3.5" />
              <span>{t(locale, "next_game_our_win")}</span>
            </button>
            <button
              type="button"
              onClick={() => completeGameAndAdvance(false)}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5484D]/60 bg-[#E5484D]/20 px-3 py-1.5 text-[12px] font-semibold text-[#FDA4AF] hover:bg-[#E5484D]/30 cursor-pointer"
            >
              <StepForward className="h-3.5 w-3.5" />
              <span>{t(locale, "next_game_opp_win")}</span>
            </button>
          </div>
        </section>
      )}

      {/* 2. Broadcast Scoreboard, Bans & Live Win-Edge Tug-of-War Ribbon */}
      <section className="tactical-panel overflow-hidden rounded-[10px]">
        <div className="grid grid-cols-1 gap-3 p-3.5 xl:grid-cols-12 xl:items-center">
          {/* Left: Our Team Crest + 5 Ban Slots */}
          <div className="flex flex-wrap items-center justify-between gap-3 xl:col-span-4">
            <div className="flex items-center gap-2.5">
              <TeamCrest teamName={ourTeam.team_name} accentHint={ourMapSide} size="md" />
              <div>
                <div className="font-display text-[21px] font-bold uppercase leading-none tracking-wide text-[#F8FAFC]">
                  {ourTeam.team_name}
                </div>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-[10.5px] text-[#8FA0BA]">
                  <span className={ourMapSide === "blue" ? "text-[#7DD3FC]" : "text-[#FF8D91]"}>
                    {ourMapSide.toUpperCase()} MAP
                  </span>
                  <span>·</span>
                  <span className="text-[#FCD34D]">{ourIsFirstPick ? "1ST PICK" : "2ND PICK"}</span>
                </div>
              </div>
            </div>

            {/* Our 5 Bans (3 Phase-1 | 2 Phase-2) */}
            <div className="flex items-center gap-1" aria-label={`${ourTeam.team_name} Bans`}>
              {[0, 1, 2, 3, 4].map((bIdx) => {
                const bChamp = ourBans[bIdx];
                const isNextOurBan =
                  activeSlot?.type === "ban" && isOurTurn && ourBans.length === bIdx;
                return (
                  <React.Fragment key={bIdx}>
                    {bIdx === 3 && <span className="mx-1 h-6 w-[1px] bg-[#263449]" />}
                    {bChamp ? (
                      <ChampAvatar
                        name={bChamp}
                        ddKey={model.champions[bChamp]?.dd_key}
                        size="sm"
                        banned
                      />
                    ) : (
                      <div
                        className={`flex h-8 w-8 items-center justify-center rounded-[5px] border font-mono text-[9.5px] ${
                          isNextOurBan
                            ? "border-[#E5484D] bg-[#281217] font-bold text-[#FF9296] active-slot-red"
                            : "border-dashed border-[#2D2D3A] bg-[#121217] text-[#5D6E88]"
                        }`}
                      >
                        B{bIdx + 1}
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Center: Turn Banner + Elo-Deconfounded Win-Edge Tug-of-War */}
          <div className="flex flex-col gap-1.5 border-y border-[#23232D] py-2.5 xl:col-span-4 xl:border-y-0 xl:border-x xl:px-4 xl:py-0">
            <div className="flex items-center justify-between gap-2">
              {activeSlot ? (
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                      activeSlot.type === "ban"
                        ? "border-[#E5484D]/55 bg-[#E5484D]/18 text-[#FF9296]"
                        : "border-[#D4A853]/55 bg-[#D4A853]/18 text-[#F3D58D]"
                    }`}
                  >
                    Turn {activeSlot.seq}/20 · {activeSlot.label}
                  </span>
                  <span className="truncate font-display text-[17px] font-bold uppercase tracking-wide text-[#F8FAFC]">
                    {isOurTurn ? ourTeam.team_name : oppTeam.team_name}
                  </span>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-display text-[17px] font-bold uppercase text-[#34D399]">
                  <Check className="h-4 w-4" />
                  Draft Locked (20/20)
                </span>
              )}

              <button
                type="button"
                onClick={() => setEdgeDrawerOpen((v) => !v)}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#F3D58D] hover:underline cursor-pointer tabular-nums"
              >
                <span
                  className={
                    draftEdge.netDraftEdgePct >= 0 ? "text-[#34D399]" : "text-[#FF8D91]"
                  }
                >
                  {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
                  {draftEdge.netDraftEdgePct.toFixed(2)}% Edge
                </span>
                {edgeDrawerOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {/* Tug-of-War Gauge with Pre-Draft Elo Tick */}
            <div className="relative flex h-2.5 w-full overflow-hidden rounded-full bg-[#23232D]">
              <div
                className={`h-full transition-all duration-300 ${
                  ourMapSide === "blue" ? "bg-[#38BDF8]" : "bg-[#E5484D]"
                }`}
                style={{ width: `${Math.round(draftEdge.projectedProb * 100)}%` }}
              />
              <div
                className={`h-full transition-all duration-300 ${
                  oppMapSide === "blue" ? "bg-[#38BDF8]/45" : "bg-[#E5484D]/45"
                }`}
                style={{ width: `${100 - Math.round(draftEdge.projectedProb * 100)}%` }}
              />
              {/* Pre-Draft Elo Baseline Tick */}
              <div
                className="pointer-events-none absolute top-0 h-full w-[2px] bg-white shadow-[0_0_4px_#000]"
                style={{ left: `${Math.round(draftEdge.pregameBaseProb * 100)}%` }}
                title={`Pre-Draft Elo & Side Baseline: ${(draftEdge.pregameBaseProb * 100).toFixed(
                  1
                )}%`}
              />
            </div>

            <div className="flex items-center justify-between font-mono text-[10.5px] text-[#8FA0BA] tabular-nums">
              <span className="font-bold text-[#F1F5FB]">
                {Math.round(draftEdge.projectedProb * 100)}%
              </span>
              <span>
                Base {(draftEdge.pregameBaseProb * 100).toFixed(1)}% · Band{" "}
                {Math.round(draftEdge.probBand[0] * 100)}–
                {Math.round(draftEdge.probBand[1] * 100)}%
              </span>
              <span className="font-bold text-[#F1F5FB]">
                {100 - Math.round(draftEdge.projectedProb * 100)}%
              </span>
            </div>
          </div>

          {/* Right: Opponent 5 Ban Slots + Opponent Crest */}
          <div className="flex flex-wrap items-center justify-between gap-3 xl:col-span-4">
            <div className="flex items-center gap-1" aria-label={`${oppTeam.team_name} Bans`}>
              {[0, 1, 2, 3, 4].map((bIdx) => {
                const bChamp = oppBans[bIdx];
                const isNextOppBan =
                  activeSlot?.type === "ban" && !isOurTurn && oppBans.length === bIdx;
                return (
                  <React.Fragment key={bIdx}>
                    {bIdx === 3 && <span className="mx-1 h-6 w-[1px] bg-[#263449]" />}
                    {bChamp ? (
                      <ChampAvatar
                        name={bChamp}
                        ddKey={model.champions[bChamp]?.dd_key}
                        size="sm"
                        banned
                      />
                    ) : (
                      <div
                        className={`flex h-8 w-8 items-center justify-center rounded-[5px] border font-mono text-[9.5px] ${
                          isNextOppBan
                            ? "border-[#E5484D] bg-[#281217] font-bold text-[#FF9296] active-slot-red"
                            : "border-dashed border-[#2D2D3A] bg-[#121217] text-[#5D6E88]"
                        }`}
                      >
                        B{bIdx + 1}
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 text-right">
              <div>
                <div className="font-display text-[21px] font-bold uppercase leading-none tracking-wide text-[#F8FAFC]">
                  {oppTeam.team_name}
                </div>
                <div className="mt-1 flex items-center justify-end gap-1.5 font-mono text-[10.5px] text-[#8FA0BA]">
                  <span className="text-[#FCD34D]">
                    {!ourIsFirstPick ? "1ST PICK" : "2ND PICK"}
                  </span>
                  <span>·</span>
                  <span className={oppMapSide === "blue" ? "text-[#7DD3FC]" : "text-[#FF8D91]"}>
                    {oppMapSide.toUpperCase()} MAP
                  </span>
                </div>
              </div>
              <TeamCrest teamName={oppTeam.team_name} accentHint={oppMapSide} size="md" />
            </div>
          </div>
        </div>

        {/* Expandable 5-Component Elo-Deconfounded Waterfall & Meta <-> Comfort Philosophy Slider */}
        {edgeDrawerOpen && (
          <div className="border-t border-[#23232D] bg-[#101015] px-4 py-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 font-mono text-[11px] tabular-nums">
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
                    className="rounded-[6px] border border-[#1E2B3E] bg-[#0E1522] px-2.5 py-1.5"
                  >
                    <div className="font-sans text-[10.5px] text-[#8898B3]">{String(lbl)}</div>
                    <div
                      className={`mt-0.5 text-[13px] font-bold ${
                        num > 0.05
                          ? "text-[#34D399]"
                          : num < -0.05
                          ? "text-[#FF8D91]"
                          : "text-[#D6E1F2]"
                      }`}
                    >
                      {num >= 0 ? "+" : ""}
                      {num.toFixed(2)}%
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#172233] pt-2.5 text-[12px]">
              <label
                htmlFor="comfort-slider"
                className="inline-flex items-center gap-1.5 font-medium text-[#C5D2E6]"
              >
                <Sliders className="h-3.5 w-3.5 text-[#D4A853]" />
                <span>{t(locale, "meta_comfort_slider")}</span>
              </label>
              <div className="flex items-center gap-3">
                <span className="font-mono text-[11px] text-[#8898B3] tabular-nums">
                  Meta {100 - comfortSlider}%
                </span>
                <input
                  id="comfort-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={comfortSlider}
                  onChange={(e) => setComfortSlider(Number(e.target.value))}
                  className="h-1.5 w-36 accent-[#D4A853] cursor-pointer"
                />
                <span className="font-mono text-[11px] font-semibold text-[#F3D58D] tabular-nums">
                  Comfort {comfortSlider}%
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. Symmetric 3-Column Broadcast Champion Select Arena */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT COLUMN (3 cols): OUR TEAM 5 CINEMATIC SPLASH-ART PICK SLOTS */}
        <section className="flex flex-col gap-2 xl:col-span-3">
          {[0, 1, 2, 3, 4].map((pIdx) => {
            const pChamp = ourPicks[pIdx];
            const resolved = ourRoleState.resolvedPicks[pIdx];
            const assignedPlayer = resolved ? ourLineup[resolved.primaryRole] : undefined;
            const isNextOurPickSlot =
              activeSlot?.type === "pick" && isOurTurn && ourPicks.length === pIdx;
            const slotCode = ourIsFirstPick
              ? ["FP P1", "FP P2", "FP P3", "FP P4", "FP P5"][pIdx]
              : ["SP P1", "SP P2", "SP P3", "SP P4", "SP P5"][pIdx];

            return (
              <div
                key={`our-pick-${pIdx}`}
                className={`relative flex h-[76px] items-center justify-between overflow-hidden rounded-[8px] border px-3.5 transition-all ${
                  pChamp
                    ? ourMapSide === "blue"
                      ? "border-[#38BDF8]/45 bg-[#121720]"
                      : "border-[#E5484D]/45 bg-[#191016]"
                    : isNextOurPickSlot
                    ? ourMapSide === "blue"
                      ? "border-[#38BDF8] bg-[#121D2B] active-slot-blue"
                      : "border-[#E5484D] bg-[#241117] active-slot-red"
                    : "border-[#252530] bg-[#121217]"
                }`}
              >
                {pChamp && (
                  <ChampSplashBackdrop
                    name={pChamp}
                    ddKey={model.champions[pChamp]?.dd_key}
                    align="left"
                  />
                )}

                {/* Faction Edge Indicator Bar */}
                <span
                  className={`pointer-events-none absolute inset-y-0 left-0 w-[3px] ${
                    pChamp || isNextOurPickSlot
                      ? ourMapSide === "blue"
                        ? "bg-[#38BDF8]"
                        : "bg-[#F43F5E]"
                      : "bg-[#1F2C40]"
                  }`}
                />

                <div className="relative z-10 flex w-full items-center justify-between gap-2 pl-1">
                  <div className="min-w-0">
                    {pChamp && resolved ? (
                      <>
                        <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase text-[#9ADCF8]">
                          <RoleGlyph role={resolved.primaryRole} className="h-3 w-3" />
                          <span>{assignedPlayer?.player_name}</span>
                          <span className="rounded-[3px] border border-white/15 bg-black/45 px-1 py-[0.5px] text-[9.5px] text-[#E2E8F0]">
                            {resolved.flexNote}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-display text-[23px] font-bold uppercase leading-none tracking-wide text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                          {pChamp}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#7888A3]">
                          {slotCode}
                        </div>
                        <div
                          className={`mt-0.5 font-display text-[18px] font-bold uppercase ${
                            isNextOurPickSlot ? "text-[#F3D58D]" : "text-[#4D5E78]"
                          }`}
                        >
                          {isNextOurPickSlot ? "Selecting Now..." : `Pick Slot ${pIdx + 1}`}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Compact Open-Role Solver Strip */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[7px] border border-[#23232D] bg-[#121217] px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-[#7888A3]">
              {t(locale, "unfilled_roles")}:
            </span>
            <div className="flex flex-wrap gap-1">
              {ROLES.map((r) => {
                const p = ourRoleState.openRoleProbs[r];
                return (
                  <span
                    key={r}
                    className={`rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      p >= 0.45
                        ? "bg-[#211C13] font-semibold text-[#F3D58D]"
                        : "bg-[#0E141E] text-[#4A5A73]"
                    }`}
                  >
                    {r.slice(0, 3).toUpperCase()} {Math.round(p * 100)}%
                  </span>
                );
              })}
            </div>
          </div>
        </section>

        {/* CENTER COLUMN (6 cols): AI COACH ADVISOR + FAST 155-CHAMPION GRID */}
        <section className="flex flex-col gap-3 xl:col-span-6">
          {/* Contextual Duo-Lock Trap Warning Banner (only shown when active threat exists) */}
          {duoThreats.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-[8px] border border-[#F59E0B]/50 bg-[#1B1307] px-3.5 py-2.5 text-[12px]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#FBBF24]" />
              <div>
                <span className="font-semibold text-[#FDE68A]">
                  Duo-Lock Double-Pick Trap ({duoThreats[0].turnWindow}):{" "}
                  {duoThreats[0].champA} + {duoThreats[0].champB}
                </span>
                <span className="ml-1.5 text-[#E5D3B3]">{duoThreats[0].note}</span>
              </div>
            </div>
          )}

          {/* Tactical Slot Recommendations Card */}
          {activeSlot && primaryRec && (
            <div className="tactical-panel rounded-[9px] p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-display text-[17px] font-bold uppercase tracking-wide text-[#F8FAFC]">
                  {t(locale, "top_recommendations")} —{" "}
                  <span className="text-[#F3D58D]">
                    {isOurTurn ? ourTeam.team_name : oppTeam.team_name}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setEdgeDrawerOpen((v) => !v)}
                  className="font-mono text-[10.5px] text-[#8FA0BA] hover:text-white cursor-pointer"
                >
                  Comfort Weight: {comfortSlider}% ▾
                </button>
              </div>

              {/* Featured #1 Call */}
              <button
                type="button"
                onClick={() => lockChampion(primaryRec.champion)}
                className="tactical-btn relative flex w-full items-center justify-between gap-3 overflow-hidden rounded-[8px] border border-[#D4A853]/55 bg-[#1A1711] p-3 text-left hover:border-[#F3D58D] cursor-pointer"
              >
                <ChampSplashBackdrop
                  name={primaryRec.champion}
                  ddKey={model.champions[primaryRec.champion]?.dd_key}
                  align="left"
                />
                <div className="relative z-10 flex items-center gap-3 min-w-0">
                  <ChampAvatar
                    name={primaryRec.champion}
                    ddKey={model.champions[primaryRec.champion]?.dd_key}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-[3px] bg-[#D4A853] px-1.5 py-[1px] font-mono text-[10px] font-bold text-[#110E08]">
                        #1 CALL
                      </span>
                      <span className="font-display text-[22px] font-bold uppercase leading-none text-white">
                        {primaryRec.champion}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase text-[#9ADCF8]">
                        <RoleGlyph role={primaryRec.role} className="h-3 w-3" />
                        {primaryRec.role}
                      </span>
                      {primaryRec.tags.slice(0, 2).map((tg) => (
                        <span
                          key={tg}
                          className="rounded-[3px] border border-white/15 bg-black/50 px-1.5 py-[1px] font-mono text-[10px] text-[#E2E8F0]"
                        >
                          {tg}
                        </span>
                      ))}
                    </div>
                    <p className="mt-1 truncate text-[12px] text-[#D0DCF0]">{primaryRec.reason}</p>
                    {primaryRec.volatileBlindWarning && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-[#FCD34D]">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        <span className="truncate">{primaryRec.volatileBlindWarning}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="relative z-10 shrink-0 text-right">
                  <div className="font-mono text-[18px] font-bold text-[#F3D58D] tabular-nums">
                    {Math.round(primaryRec.probability * 100)}%
                  </div>
                  <div className="font-mono text-[10px] uppercase text-[#A3B8D6]">Click Lock</div>
                </div>
              </button>

              {/* Compact 2x2 Grid for #2..#5 Calls */}
              {secondaryRecs.length > 0 && (
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {secondaryRecs.map((rec, idx) => (
                    <button
                      key={rec.champion}
                      type="button"
                      onClick={() => lockChampion(rec.champion)}
                      className="tactical-btn flex items-center justify-between gap-2 rounded-[6px] border border-[#282834] bg-[#131319] px-2.5 py-2 text-left hover:border-[#D4A853]/55 hover:bg-[#1B1914] cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10.5px] font-bold text-[#6E7F99]">
                          #{idx + 2}
                        </span>
                        <ChampAvatar
                          name={rec.champion}
                          ddKey={model.champions[rec.champion]?.dd_key}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-[#F1F5FB]">
                              {rec.champion}
                            </span>
                            <RoleGlyph role={rec.role} className="h-3 w-3 shrink-0 text-[#7A8BA6]" />
                          </div>
                          <div className="truncate text-[11px] text-[#8898B3]">
                            {rec.tags[0] ?? rec.reason}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[12px] font-semibold text-[#F3D58D] tabular-nums">
                        {Math.round(rec.probability * 100)}%
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Expected Opponent Next Response Lookahead */}
              {predictedOppResponses.length > 0 && isOurTurn && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#23232D] pt-2 text-[11.5px]">
                  <span className="font-mono text-[10.5px] uppercase text-[#8898B3]">
                    {t(locale, "predicted_opp_responses")} ({oppTeam.team_name}):
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums">
                    {predictedOppResponses.map((pr) => (
                      <span
                        key={pr.champion}
                        className="inline-flex items-center gap-1 text-[#DCE6F5]"
                      >
                        <ChampAvatar
                          name={pr.champion}
                          ddKey={model.champions[pr.champion]?.dd_key}
                          size="xs"
                        />
                        <span>{pr.champion}</span>
                        <span className="text-[#7D8EA8]">{Math.round(pr.probability * 100)}%</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Fast 155-Champion Tactical Grid */}
          <div className="tactical-panel flex flex-1 flex-col rounded-[9px] p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7888A3]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={t(locale, "search_placeholder")}
                  className="w-full rounded-[6px] border border-[#2C2C38] bg-[#0D0D11] py-1.5 pl-8 pr-3 text-[12.5px] text-[#F1F5FB] placeholder-[#687790] focus:border-[#D4A853] focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-[6px] border border-[#2A2A36] bg-[#0D0D11] p-0.5">
                {(["all", ...ROLES] as const).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    onClick={() => setRoleFilter(rf)}
                    className={`tactical-btn inline-flex items-center gap-1 rounded-[4px] px-2 py-1 font-mono text-[10.5px] font-semibold uppercase cursor-pointer ${
                      roleFilter === rf
                        ? "bg-[#231D13] text-[#F3D58D]"
                        : "text-[#8898B3] hover:text-[#F1F5FB]"
                    }`}
                  >
                    {rf === "all" ? "ALL" : <RoleGlyph role={rf} className="h-3.5 w-3.5" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid max-h-[248px] grid-cols-5 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-7 md:grid-cols-8">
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
                    className={`tactical-btn flex flex-col items-center gap-1 rounded-[6px] border p-1.5 text-center ${
                      disabled
                        ? "border-[#161F2E] bg-[#090D14] opacity-40 cursor-not-allowed"
                        : "border-[#272733] bg-[#16161D] hover:border-[#D4A853] hover:bg-[#1D1A14] cursor-pointer"
                    }`}
                  >
                    <ChampAvatar
                      name={c.name}
                      ddKey={c.dd_key}
                      size="md"
                      burnedGame={bGame}
                      banned={isUsed && !ourPicks.includes(c.name) && !oppPicks.includes(c.name)}
                    />
                    <span className="w-full truncate text-[10.5px] font-medium text-[#D8E3F4]">
                      {c.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN (3 cols): OPPONENT TEAM 5 CINEMATIC SPLASH-ART PICK SLOTS (SYMMETRIC MIRROR) */}
        <section className="flex flex-col gap-2 xl:col-span-3">
          {[0, 1, 2, 3, 4].map((pIdx) => {
            const pChamp = oppPicks[pIdx];
            const resolved = oppRoleState.resolvedPicks[pIdx];
            const assignedPlayer = resolved ? oppLineup[resolved.primaryRole] : undefined;
            const isNextOppPick =
              activeSlot?.type === "pick" && !isOurTurn && oppPicks.length === pIdx;
            const slotCode = !ourIsFirstPick
              ? ["FP P1", "FP P2", "FP P3", "FP P4", "FP P5"][pIdx]
              : ["SP P1", "SP P2", "SP P3", "SP P4", "SP P5"][pIdx];

            return (
              <div
                key={`opp-pick-${pIdx}`}
                className={`relative flex h-[76px] items-center justify-end overflow-hidden rounded-[8px] border px-3.5 text-right transition-all ${
                  pChamp
                    ? oppMapSide === "blue"
                      ? "border-[#38BDF8]/45 bg-[#121720]"
                      : "border-[#E5484D]/45 bg-[#191016]"
                    : isNextOppPick
                    ? oppMapSide === "blue"
                      ? "border-[#38BDF8] bg-[#121D2B] active-slot-blue"
                      : "border-[#E5484D] bg-[#241117] active-slot-red"
                    : "border-[#252530] bg-[#121217]"
                }`}
              >
                {pChamp && (
                  <ChampSplashBackdrop
                    name={pChamp}
                    ddKey={model.champions[pChamp]?.dd_key}
                    align="right"
                  />
                )}

                {/* Right Faction Edge Indicator Bar */}
                <span
                  className={`pointer-events-none absolute inset-y-0 right-0 w-[3px] ${
                    pChamp || isNextOppPick
                      ? oppMapSide === "blue"
                        ? "bg-[#38BDF8]"
                        : "bg-[#F43F5E]"
                      : "bg-[#1F2C40]"
                  }`}
                />

                <div className="relative z-10 flex w-full items-center justify-end gap-2 pr-1">
                  <div className="min-w-0">
                    {pChamp && resolved ? (
                      <>
                        <div className="flex items-center justify-end gap-1.5 font-mono text-[10.5px] font-semibold uppercase text-[#FDA4AF]">
                          <span className="rounded-[3px] border border-white/15 bg-black/45 px-1 py-[0.5px] text-[9.5px] text-[#E2E8F0]">
                            {resolved.flexNote}
                          </span>
                          <span>{assignedPlayer?.player_name}</span>
                          <RoleGlyph role={resolved.primaryRole} className="h-3 w-3" />
                        </div>
                        <div className="mt-0.5 truncate font-display text-[23px] font-bold uppercase leading-none tracking-wide text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                          {pChamp}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#7888A3]">
                          {slotCode}
                        </div>
                        <div
                          className={`mt-0.5 font-display text-[18px] font-bold uppercase ${
                            isNextOppPick ? "text-[#FF9296]" : "text-[#4D5E78]"
                          }`}
                        >
                          {isNextOppPick ? "Opponent Selecting..." : `Opp Pick ${pIdx + 1}`}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Compact Opponent Open-Role Strip */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[7px] border border-[#23232D] bg-[#121217] px-3 py-2">
            <span className="font-mono text-[10px] uppercase text-[#7888A3]">
              {oppTeam.team_name}:
            </span>
            <div className="flex flex-wrap gap-1">
              {ROLES.map((r) => {
                const p = oppRoleState.openRoleProbs[r];
                return (
                  <span
                    key={r}
                    className={`rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      p >= 0.45
                        ? "bg-[#26141A] font-semibold text-[#FDA4AF]"
                        : "bg-[#0E141E] text-[#4A5A73]"
                    }`}
                  >
                    {r.slice(0, 3).toUpperCase()} {Math.round(p * 100)}%
                  </span>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* 4. Clean 3-Tab Tactical Intelligence Dock (Zero Clutter) */}
      <section className="tactical-panel overflow-hidden rounded-[10px]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232D] bg-[#101015] px-4 py-2.5">
          <div className="inline-flex flex-wrap rounded-[6px] border border-[#2A2A36] bg-[#0C0C10] p-0.5">
            {(
              [
                [
                  "bans",
                  ShieldAlert,
                  `${t(locale, "ban_intent_heading")} (${banDiagnoses.length})`,
                ],
                ["macro", Activity, t(locale, "live_macro_read_heading")],
                ["selection", Compass, t(locale, "first_selection_advisor_heading")],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setIntelTab(id)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-[12px] font-semibold cursor-pointer ${
                  intelTab === id
                    ? "bg-[#231D13] text-[#F3D58D]"
                    : "text-[#8C9CB5] hover:text-[#F1F5FB]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <span className="font-mono text-[11px] text-[#8898B3]">
            {draftEdge.compDiagnostics.midJungleSynergyLabel}
          </span>
        </div>

        {/* Dock Tab 1: Ban Intent Reader + Duo-Lock + Phase-2 Open-Role Pinch */}
        {intelTab === "bans" && (
          <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <div className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#8FA0BA]">
                Opponent Ban Intent Classification
              </div>
              {banDiagnoses.length === 0 ? (
                <div className="rounded-[7px] border border-[#252530] bg-[#121217] p-3.5 text-[12.5px] text-[#8898B3]">
                  Lock opponent bans (or click <strong>Playoff G2 Pivot</strong> above) to classify
                  Target Bans, Hot-Form Denials, and Counter-Protection Setup Tells in real time.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {banDiagnoses.map((bd, i) => (
                    <div
                      key={`${bd.champion}-${i}`}
                      className="flex items-start gap-2.5 rounded-[7px] border border-[#272733] bg-[#14141A] p-3 text-[12px]"
                    >
                      <ChampAvatar
                        name={bd.champion}
                        ddKey={model.champions[bd.champion]?.dd_key}
                        size="sm"
                        banned
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-semibold text-[#F1F5FB]">
                          {bd.category === "target_hot" && (
                            <Flame className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                          )}
                          <span className="truncate">
                            {bd.champion}: {bd.headline}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-[#9AA8BF]">{bd.detail}</p>
                        {bd.counterAction && (
                          <div className="mt-1 font-mono text-[10.5px] text-[#F3D58D]">
                            {bd.counterAction}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5">
              <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#FCD34D]">
                <Crosshair className="h-3.5 w-3.5" />
                <span>
                  {t(locale, "role_pinch_heading")} ({oppTeam.team_name})
                </span>
              </div>
              <div className="space-y-2">
                {openOppPinchRoles.map((pr) => (
                  <div
                    key={pr.role}
                    className="rounded-[7px] border border-[#272733] bg-[#14141A] px-3 py-2 text-[12px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#F1F5FB]">
                        {pr.player} ({pr.role.toUpperCase()})
                      </span>
                      <span className="font-mono text-[10.5px] text-[#FCD34D] tabular-nums">
                        {pr.remainingComfort.length} comfort open
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#9AA8BF]">
                      {pr.remainingComfort.length > 0
                        ? pr.remainingComfort
                            .slice(0, 4)
                            .map((c) => `${c.champion} (${c.games}g)`)
                            .join(" · ")
                        : "All 3+g comfort picks exhausted!"}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Dock Tab 2: Live Draft-Conditioned Rift Macro & Comp Diagnostics */}
        {intelTab === "macro" && (
          <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <RiftMacroMap
                teamName={oppTeam.team_name}
                macro={oppTeam.macro}
                conditionedJungler={macroRead.conditionedOnJungler}
                overrideStartTopProb={macroRead.startTopProb}
                overridePrimaryGank={macroRead.primaryGankLane}
                compact
              />
            </div>

            <div className="flex flex-col gap-3 lg:col-span-7">
              {draftEdge.compDiagnostics.warnings.length > 0 && (
                <div className="space-y-1.5">
                  {draftEdge.compDiagnostics.warnings.map((w) => (
                    <div
                      key={w}
                      className="flex items-center gap-2 rounded-[6px] border border-[#E5484D]/45 bg-[#241116] px-3 py-2 text-[12px] text-[#FDA4AF]"
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {macroRead.bullets.map((b, idx) => (
                  <div
                    key={idx}
                    className="rounded-[7px] border border-[#272733] bg-[#14141A] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#D5E0F2]"
                  >
                    {b}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Dock Tab 3: 2026 First Selection Advisor & Next-Game Transition */}
        {intelTab === "selection" && (
          <div className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#D8A648]/40 bg-[#151109] p-3.5">
              <div>
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#FBBF24]">
                  Game {Math.min(5, gameNumber + 1)} Recommended First Selection Call
                </div>
                <div className="mt-0.5 font-display text-[22px] font-bold uppercase text-white">
                  {fsAdvice.headline}
                </div>
                <p className="mt-0.5 text-[12.5px] text-[#D8CBB3]">{fsAdvice.rationale}</p>
              </div>

              {gameNumber < 5 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => completeGameAndAdvance(true)}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#10B981]/55 bg-[#10B981]/16 px-3 py-1.5 text-[12px] font-semibold text-[#6EE7B7] cursor-pointer"
                  >
                    <StepForward className="h-3.5 w-3.5" />
                    <span>{t(locale, "next_game_our_win")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => completeGameAndAdvance(false)}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5484D]/55 bg-[#E5484D]/16 px-3 py-1.5 text-[12px] font-semibold text-[#FDA4AF] cursor-pointer"
                  >
                    <StepForward className="h-3.5 w-3.5" />
                    <span>{t(locale, "next_game_opp_win")}</span>
                  </button>
                </div>
              )}
            </div>

            {fsAdvice.options && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {fsAdvice.options.map((opt) => {
                  const isRec = opt.id === fsAdvice.recommendedChoice;
                  return (
                    <div
                      key={opt.id}
                      className={`rounded-[7px] border p-3 ${
                        isRec
                          ? "border-[#D4A853]/55 bg-[#1C1811]"
                          : "border-[#1F2C40] bg-[#14141A]"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-[17px] font-bold uppercase text-[#F8FAFC]">
                          {opt.label}
                        </span>
                        <span className="font-mono text-[13px] font-bold text-[#F3D58D] tabular-nums">
                          {opt.expectedEdgePct >= 0 ? "+" : ""}
                          {opt.expectedEdgePct.toFixed(2)}%
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] text-[#9AA8BF]">{opt.note}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
