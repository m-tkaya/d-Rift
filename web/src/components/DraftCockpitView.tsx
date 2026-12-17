"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  GitCompare,
  Layers,
  Lock,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Trophy,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { RiftMacroMap } from "./RiftMacroMap";
import { OrderBadge, Season16TimerStrip, SectionHeading, SideBadge, TeamCrest } from "./TacticalPrimitives";
import type { ActionSuggestion, DraftEdgeBreakdown } from "@/lib/draft-engine";
import {
  advise2026FirstSelection,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
} from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Empirical2026FirstSelection,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseSeries,
  TeamDossier,
  TeamIndexCard,
} from "@/lib/types";

interface PlanSnapshot {
  label: string;
  actions: string[];
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  projectedProb: number;
  netDraftEdgePct: number;
}

interface DraftCockpitViewProps {
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  onOpenTeamPicker?: (side: "our" | "opp") => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSwapTeams: () => void;
  gameNumber: number;
  ourMapSide: MapSide;
  setOurMapSide: (side: MapSide) => void;
  ourIsFirstPick: boolean;
  setOurIsFirstPick: (fp: boolean) => void;
  schedule: DraftTurnSlot[];
  actions: string[];
  setActions: React.Dispatch<React.SetStateAction<string[]>>;
  burnedFearless: FearlessBurnRecord[];
  priorSeriesBans: Record<string, string[]>;
  onCompleteGame: (ourWon: boolean) => void;
  onResetGame: () => void;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number) => void;
  activeReplayGame?: { series: ShowcaseSeries; gameIdx: number } | null;
  onCloseReplay?: () => void;
  activeBlueprint?: Partial<Record<Role, string>> | null;
  onClearBlueprint?: () => void;
  showcaseSeries: ShowcaseSeries[];
  comfortSlider: number;
  setComfortSlider: (v: number) => void;
  model: DraftModelBundle;
  empirical2026: Empirical2026FirstSelection;
  locale: Locale;
}

export function DraftCockpitView({
  teamsList,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  onOpenTeamPicker,
  onSelectOurTeam,
  onSelectOppTeam,
  onSwapTeams,
  gameNumber,
  ourMapSide,
  setOurMapSide,
  ourIsFirstPick,
  setOurIsFirstPick,
  schedule,
  actions,
  setActions,
  burnedFearless,
  priorSeriesBans,
  onCompleteGame,
  onResetGame,
  onLoadShowcaseGame,
  activeReplayGame,
  onCloseReplay,
  activeBlueprint,
  onClearBlueprint,
  showcaseSeries,
  comfortSlider,
  setComfortSlider,
  model,
  empirical2026,
  locale,
}: DraftCockpitViewProps) {
  const [searchText, setSearchText] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number | null>(null);
  const [timerOn, setTimerOn] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [planA, setPlanA] = useState<PlanSnapshot | null>(null);
  const [showPlanDiff, setShowPlanDiff] = useState(false);
  const [selectedReplaySid, setSelectedReplaySid] = useState(showcaseSeries[0]?.series_id ?? "");

  // Active slot = explicit override if clicked, else first empty slot in 20-turn schedule
  const nextEmptyIdx = useMemo(() => {
    const idx = actions.findIndex((a) => !a);
    return idx === -1 ? (actions.length < 20 ? actions.length : 19) : idx;
  }, [actions]);

  const activeIdx = selectedSlotIdx !== null ? selectedSlotIdx : nextEmptyIdx;
  const activeSlot = schedule[activeIdx];
  const isDraftComplete = actions.filter(Boolean).length >= 20;

  // Real 30s shot-clock: stops cleanly at 0s (never silently loops!)
  useEffect(() => {
    if (!timerOn || isDraftComplete || secondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerOn, isDraftComplete, secondsLeft]);

  useEffect(() => {
    if (timerOn) setSecondsLeft(30);
  }, [activeIdx, timerOn]);

  // Global Ctrl+Z / Cmd+Z Undo keyboard shortcut (ignores text inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        setActions((prev) => {
          const next = prev.slice();
          for (let i = next.length - 1; i >= 0; i--) {
            if (next[i]) {
              next[i] = "";
              break;
            }
          }
          return next;
        });
        setSelectedSlotIdx(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setActions]);

  // Partition current game bans & picks cleanly by team
  const { ourBans, oppBans, ourPicks, oppPicks, usedThisGame } = useMemo(() => {
    const ob: string[] = [];
    const eb: string[] = [];
    const op: string[] = [];
    const ep: string[] = [];
    const used = new Set<string>();
    schedule.forEach((slot, idx) => {
      const ch = actions[idx];
      if (!ch) return;
      used.add(ch);
      if (slot.teamId === ourTeam.team_id) {
        if (slot.type === "ban") ob.push(ch);
        else op.push(ch);
      } else {
        if (slot.type === "ban") eb.push(ch);
        else ep.push(ch);
      }
    });
    return { ourBans: ob, oppBans: eb, ourPicks: op, oppPicks: ep, usedThisGame: used };
  }, [schedule, actions, ourTeam.team_id]);

  const burnedSet = useMemo(() => new Set(burnedFearless.map((b) => b.champion)), [burnedFearless]);
  const burnedGameByChamp = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of burnedFearless) m.set(b.champion, b.gameNumber);
    return m;
  }, [burnedFearless]);

  const unavailable = useMemo(() => {
    const s = new Set<string>(burnedSet);
    usedThisGame.forEach((c) => s.add(c));
    return s;
  }, [burnedSet, usedThisGame]);

  const ourRoleRes = useMemo(
    () => resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup, locale),
    [ourPicks, model, ourTeam, ourLineup, locale]
  );
  const oppRoleRes = useMemo(
    () => resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale),
    [oppPicks, model, oppTeam, oppLineup, locale]
  );

  const isOurTurn = activeSlot?.teamId === ourTeam.team_id;
  const actingTeam = isOurTurn ? ourTeam : oppTeam;
  const waitingTeam = isOurTurn ? oppTeam : ourTeam;
  const actingLineup = isOurTurn ? ourLineup : oppLineup;
  const waitingLineup = isOurTurn ? oppLineup : ourLineup;
  const actingPicks = isOurTurn ? ourPicks : oppPicks;
  const waitingPicks = isOurTurn ? oppPicks : ourPicks;
  const actingBans = isOurTurn ? ourBans : oppBans;

  // Backtest-Parity Recommendations for the Active Slot
  const slotSuggestions: ActionSuggestion[] = useMemo(() => {
    if (!activeSlot || isDraftComplete) return [];
    const priorBansSet = new Set(priorSeriesBans[actingTeam.team_id] ?? []);
    return recommendSlotActions({
      slot: activeSlot,
      actingTeam,
      oppTeam: waitingTeam,
      actingLineup,
      oppLineup: waitingLineup,
      actingPicks,
      oppPicks: waitingPicks,
      actingBans,
      priorSeriesBansByActing: priorBansSet,
      unavailable,
      comfortSlider,
      model,
      limit: 6,
      locale,
    });
  }, [
    activeSlot,
    isDraftComplete,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    actingBans,
    priorSeriesBans,
    unavailable,
    comfortSlider,
    model,
    locale,
  ]);

  // Predicted Opponent Next Turn preview
  const nextOppSlot = useMemo(() => {
    return schedule.slice(activeIdx + 1).find((s) => s.teamId === oppTeam.team_id);
  }, [schedule, activeIdx, oppTeam.team_id]);

  const oppNextPreview = useMemo(() => {
    if (!nextOppSlot || isDraftComplete) return [];
    const priorOppBans = new Set(priorSeriesBans[oppTeam.team_id] ?? []);
    // Exclude our #1 recommendation when it's our turn so opponent preview doesn't echo our own pick/ban
    const nextUnavail = new Set(unavailable);
    if (isOurTurn && slotSuggestions[0]) {
      nextUnavail.add(slotSuggestions[0].champion);
    }
    return recommendSlotActions({
      slot: nextOppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingBans: oppBans,
      priorSeriesBansByActing: priorOppBans,
      unavailable: nextUnavail,
      comfortSlider,
      model,
      limit: 3,
      locale,
    });
  }, [
    nextOppSlot,
    isDraftComplete,
    isOurTurn,
    slotSuggestions,
    oppTeam,
    ourTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    ourPicks,
    oppBans,
    priorSeriesBans,
    unavailable,
    comfortSlider,
    model,
    locale,
  ]);

  // Strictly Symmetric Non-Negative Draft Win-Impact (with G3-5 FP1 decay!)
  const draftEdge: DraftEdgeBreakdown = useMemo(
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
        locale,
        gameNumber,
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
      locale,
      gameNumber,
    ]
  );

  // Ban Diagnoses + Duo-Lock Radar + Honest 2026 First Selection Brief + Season 16 Live Macro
  const oppBanDiagnoses = useMemo(() => {
    return schedule
      .map((slot, idx) => ({ slot, ch: actions[idx] }))
      .filter((x) => x.ch && x.slot.type === "ban" && x.slot.teamId === oppTeam.team_id)
      .map((x) =>
        diagnoseOpponentBan(x.ch, x.slot.phase, ourLineup, ourRoleRes.openRoleProbs, model, locale)
      );
  }, [schedule, actions, oppTeam.team_id, ourLineup, ourRoleRes.openRoleProbs, model, locale]);

  const duoThreats = useMemo(
    () =>
      detectDuoLockThreats(
        schedule,
        activeIdx,
        oppTeam.team_id,
        oppLineup,
        oppRoleRes.openRoleProbs,
        unavailable,
        model,
        locale
      ),
    [schedule, activeIdx, oppTeam.team_id, oppLineup, oppRoleRes.openRoleProbs, unavailable, model, locale]
  );

  const fsAdvice = useMemo(
    () =>
      advise2026FirstSelection({
        gameNumber,
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: burnedSet,
        model,
        empirical2026,
        locale,
      }),
    [gameNumber, ourTeam, oppTeam, ourLineup, oppLineup, burnedSet, model, empirical2026, locale]
  );

  const liveMacro = useMemo(
    () =>
      computeLiveMacroPlanRead({
        ourTeam,
        oppTeam,
        ourPicks,
        oppPicks,
        model,
        locale,
      }),
    [ourTeam, oppTeam, ourPicks, oppPicks, model, locale]
  );

  const lockChampion = (champName: string) => {
    if (unavailable.has(champName)) return;
    if (!activeSlot) return;
    setActions((prev) => {
      const next = prev.slice();
      while (next.length < 20) next.push("");
      next[activeIdx] = champName;
      return next;
    });
    setSelectedSlotIdx(null);
    setSearchText("");
  };

  const handleClearSelectedSlot = () => {
    if (selectedSlotIdx === null || !actions[selectedSlotIdx]) return;
    setActions((prev) => {
      const next = prev.slice();
      next[selectedSlotIdx] = "";
      return next;
    });
  };

  // Active 20-Turn Pro Replay Scrubber helper
  const replayGameObj = activeReplayGame
    ? activeReplayGame.series.games[activeReplayGame.gameIdx]
    : null;
  const replayTurnCount = useMemo(() => {
    if (!replayGameObj) return 0;
    let cnt = 0;
    for (let i = 0; i < 20; i++) {
      if (actions[i]) cnt++;
      else break;
    }
    return cnt;
  }, [replayGameObj, actions]);

  const applyReplayTurn = (turnIdx: number) => {
    if (!replayGameObj) return;
    const clamped = Math.max(0, Math.min(replayGameObj.draft_actions.length, turnIdx));
    const padded = Array(20).fill("");
    replayGameObj.draft_actions.slice(0, clamped).forEach((da, i) => {
      padded[i] = da.champion;
    });
    setActions(padded);
    setSelectedSlotIdx(null);
  };

  const replayActualNext =
    replayGameObj && replayTurnCount < replayGameObj.draft_actions.length
      ? replayGameObj.draft_actions[replayTurnCount]
      : null;
  const replayTop5Rank = useMemo(() => {
    if (!replayActualNext) return -1;
    return slotSuggestions.slice(0, 5).findIndex((s) => s.champion === replayActualNext.champion);
  }, [replayActualNext, slotSuggestions]);

  const handleUndo = () => {
    setActions((prev) => {
      const next = prev.slice();
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i]) {
          next[i] = "";
          break;
        }
      }
      return next;
    });
    setSelectedSlotIdx(null);
  };

  const handleSavePlanA = () => {
    setPlanA({
      label: `Plan A (${actions.filter(Boolean).length}/20)`,
      actions: actions.slice(),
      ourPicks: [...ourPicks],
      oppPicks: [...oppPicks],
      ourBans: [...ourBans],
      oppBans: [...oppBans],
      projectedProb: draftEdge.projectedProb,
      netDraftEdgePct: draftEdge.netDraftEdgePct,
    });
    toast.success(
      locale === "tr"
        ? "Plan A anlık görüntüsü kaydedildi — şimdi Plan B dallanmasını test edebilirsiniz."
        : "Plan A snapshot saved — branch freely and compare Plan A vs B."
    );
  };

  const handleRestorePlanA = () => {
    if (!planA) return;
    setActions(planA.actions.slice());
    setSelectedSlotIdx(null);
    setShowPlanDiff(false);
    toast.info(locale === "tr" ? "Plan A tahtasına geri dönüldü." : "Restored Plan A draft board.");
  };

  // Filtered Champion Grid
  const filteredChampions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return Object.values(model.champions)
      .filter((c) => {
        if (q && !c.name.toLowerCase().includes(q)) return false;
        if (roleFilter !== "all" && (c.role_probs[roleFilter] ?? 0) < 0.16) return false;
        return true;
      })
      .sort((a, b) => {
        const aUn = unavailable.has(a.name) ? 1 : 0;
        const bUn = unavailable.has(b.name) ? 1 : 0;
        if (aUn !== bUn) return aUn - bUn;
        return b.patch_presence - a.patch_presence;
      });
  }, [model.champions, searchText, roleFilter, unavailable]);

  const ourSlotsBans = schedule.map((s, i) => ({ s, i })).filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "ban");
  const ourSlotsPicks = schedule.map((s, i) => ({ s, i })).filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "pick");
  const oppSlotsBans = schedule.map((s, i) => ({ s, i })).filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "ban");
  const oppSlotsPicks = schedule.map((s, i) => ({ s, i })).filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "pick");

  const activeReplay = showcaseSeries.find((s) => s.series_id === selectedReplaySid) ?? showcaseSeries[0];
  const topRec = slotSuggestions[0];
  const isBanTurn = activeSlot?.type === "ban";
  const actingIsFpBan = isBanTurn && (activeSlot.seq === 1 || activeSlot.seq === 3 || activeSlot.seq === 5);

  const ourWinPct = Number((draftEdge.projectedProb * 100).toFixed(1));
  const oppWinPct = Number((100 - ourWinPct).toFixed(1));

  return (
    <div className="space-y-4">
      {/* 1. Compact Broadcast Control Strip (Zero Native <select>, Maximum Stage Canvas!) */}
      <div className="studio-surface rounded-2xl px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Teams + 2026 First Selection Decoupled Side/Order Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenTeamPicker?.("our")}
              className="tactical-btn inline-flex items-center gap-2 rounded-xl bg-white/[0.05] px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-white/[0.1] cursor-pointer"
            >
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
              <span>{ourTeam.team_name}</span>
            </button>

            <button
              type="button"
              onClick={() => setOurMapSide(ourMapSide === "blue" ? "red" : "blue")}
              className={`tactical-btn rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold cursor-pointer ${
                ourMapSide === "blue"
                  ? "bg-[#3B82F6]/18 text-[#60A5FA] ring-1 ring-inset ring-[#3B82F6]/40"
                  : "bg-[#EF4444]/18 text-[#F87171] ring-1 ring-inset ring-[#EF4444]/40"
              }`}
            >
              {ourMapSide === "blue" ? t(locale, "blue_side") : t(locale, "red_side")}
            </button>

            <button
              type="button"
              onClick={() => setOurIsFirstPick(!ourIsFirstPick)}
              className={`tactical-btn rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-semibold cursor-pointer ${
                ourIsFirstPick
                  ? "bg-white/12 text-white"
                  : "bg-white/[0.04] text-[#A1A1AA] hover:text-white"
              }`}
            >
              {ourIsFirstPick ? t(locale, "first_pick") : t(locale, "second_pick")}
            </button>

            <button
              type="button"
              onClick={onSwapTeams}
              title={t(locale, "swap_teams")}
              className="tactical-btn rounded-lg bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onOpenTeamPicker?.("opp")}
              className="tactical-btn inline-flex items-center gap-2 rounded-xl bg-white/[0.05] px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-white/[0.1] cursor-pointer"
            >
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
              <span>{oppTeam.team_name}</span>
            </button>

            <span className="rounded-lg bg-white/[0.07] px-2.5 py-1 font-mono text-[11.5px] font-semibold text-white">
              {t(locale, "game_label")} {gameNumber}
            </span>
          </div>

          {/* Board Actions & Pro Bo5 Replay Loader */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!timerOn) setSecondsLeft(30);
                setTimerOn((v) => !v);
              }}
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono text-[11px] cursor-pointer ${
                timerOn && secondsLeft === 0
                  ? "bg-[#EF4444]/20 text-[#FCA5A5] font-semibold"
                  : timerOn
                    ? "bg-[#3B82F6]/18 text-[#93C5FD]"
                    : "bg-white/[0.04] text-[#8E8E99] hover:text-white"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {timerOn ? (secondsLeft === 0 ? "0s!" : `${secondsLeft}s`) : t(locale, "timer_off")}
            </button>

            {selectedSlotIdx !== null && actions[selectedSlotIdx] && (
              <button
                type="button"
                onClick={handleClearSelectedSlot}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#EF4444]/16 px-2.5 py-1.5 text-[11.5px] font-medium text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer"
              >
                <Eraser className="h-3.5 w-3.5" />
                {t(locale, "clear_slot_btn")} ({actions[selectedSlotIdx]})
              </button>
            )}

            <button
              type="button"
              onClick={handleUndo}
              title="Ctrl+Z"
              className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-[#D4D4D8] hover:bg-white/[0.09] hover:text-white cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              {t(locale, "undo_btn")}
            </button>
            <button
              type="button"
              onClick={onResetGame}
              className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-[#D4D4D8] hover:bg-white/[0.09] hover:text-white cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t(locale, "reset_game_btn")}
            </button>

            <button
              type="button"
              onClick={handleSavePlanA}
              className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2.5 py-1.5 text-[12px] text-[#E4E4E7] hover:bg-white/[0.1] cursor-pointer"
            >
              <Bookmark className="h-3.5 w-3.5 text-[#60A5FA]" />
              {t(locale, "branch_save_btn")}
            </button>

            {planA && (
              <>
                <button
                  type="button"
                  onClick={() => setShowPlanDiff((v) => !v)}
                  className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer ${
                    showPlanDiff
                      ? "bg-[#3B82F6]/20 text-[#93C5FD]"
                      : "bg-[#3B82F6]/10 text-[#93C5FD] hover:bg-[#3B82F6]/18"
                  }`}
                >
                  <GitCompare className="h-3.5 w-3.5" />
                  {t(locale, "branch_compare_btn")}
                </button>
                <button
                  type="button"
                  onClick={handleRestorePlanA}
                  className="tactical-btn rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-[#A1A1AA] hover:text-white cursor-pointer"
                >
                  {t(locale, "branch_restore_btn")}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Hard Fearless Vault + Official Bo5 Replay Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#E2B978]">
              <Lock className="h-3 w-3" />
              {t(locale, "fearless_vault")} ({burnedFearless.length})
            </span>
            {burnedFearless.length === 0 ? (
              <span className="text-[11.5px] text-[#71717A]">{t(locale, "no_burned_yet")}</span>
            ) : (
              <div className="flex flex-wrap items-center gap-1">
                {burnedFearless.slice(0, 16).map((b) => (
                  <span
                    key={`${b.champion}-${b.gameNumber}`}
                    className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] text-[#E4E4E7]"
                  >
                    <ChampAvatar
                      name={b.champion}
                      ddKey={model.champions[b.champion]?.dd_key}
                      size="xs"
                      className="!w-4 !h-4"
                    />
                    <span>{b.champion}</span>
                    <span className="font-mono text-[9.5px] text-[#E2B978]">G{b.gameNumber}</span>
                  </span>
                ))}
                {burnedFearless.length > 16 && (
                  <span className="font-mono text-[10.5px] text-[#8E8E99]">+{burnedFearless.length - 16}</span>
                )}
              </div>
            )}
          </div>

          {activeReplay && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <span className="text-[#71717A]">{t(locale, "load_real_series")}:</span>
              <select
                value={activeReplay.series_id}
                onChange={(e) => setSelectedReplaySid(e.target.value)}
                className="rounded-lg bg-[#09090B] border border-white/10 px-2 py-1 text-[11.5px] text-[#E4E4E7]"
              >
                {showcaseSeries.map((sr) => (
                  <option key={sr.series_id} value={sr.series_id}>
                    {sr.score_summary} (v{sr.patch})
                  </option>
                ))}
              </select>
              {activeReplay.games.map((gm, gIdx) => (
                <button
                  key={gm.game_number}
                  type="button"
                  onClick={() => onLoadShowcaseGame(activeReplay, gIdx)}
                  className="tactical-btn rounded-md bg-white/[0.07] px-2 py-1 font-mono text-[10.5px] font-semibold text-[#FAFAFA] hover:bg-white/[0.14] cursor-pointer"
                >
                  {t(locale, "load_game_short")}
                  {gm.game_number}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Live Broadcast Win-Probability Tension Bar (Strictly Side-Color Matched!) */}
        <div className="flex items-center gap-3 pt-1">
          <span
            className={`font-mono text-[12px] font-bold tabular-nums w-12 ${
              ourMapSide === "blue" ? "text-[#60A5FA]" : "text-[#F87171]"
            }`}
          >
            {ourWinPct.toFixed(1)}%
          </span>
          <div
            className={`relative h-1.5 flex-1 overflow-hidden rounded-full ${
              ourMapSide === "blue" ? "bg-[#EF4444]/45" : "bg-[#3B82F6]/45"
            }`}
          >
            <div
              className={`h-full transition-all duration-300 ${
                ourMapSide === "blue" ? "bg-[#3B82F6]" : "bg-[#EF4444]"
              }`}
              style={{ width: `${Math.max(5, Math.min(95, ourWinPct))}%` }}
            />
            <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] bg-white/40" />
          </div>
          <span
            className={`font-mono text-[12px] font-bold tabular-nums w-12 text-right ${
              ourMapSide === "blue" ? "text-[#F87171]" : "text-[#60A5FA]"
            }`}
          >
            {oppWinPct.toFixed(1)}%
          </span>
        </div>
      </div>

      {/* 20-Turn Pro Bo5 Draft Replay Scrubber (Live Policy vs Actual Pro Coach Proof!) */}
      {replayGameObj && activeReplayGame && (
        <div className="studio-surface rounded-2xl border-white/10 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="rounded-md bg-[#3B82F6]/16 px-2 py-0.5 font-semibold text-[#93C5FD]">
                {t(locale, "replay_scrubber_title")}
              </span>
              <span className="text-white font-semibold">
                {activeReplayGame.series.score_summary} · G{replayGameObj.game_number} (v{replayGameObj.patch})
              </span>
              <span className="font-mono text-[11.5px] text-[#8E8E99]">
                Turn {replayTurnCount}/20
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={replayTurnCount <= 0}
                onClick={() => applyReplayTurn(replayTurnCount - 1)}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2.5 py-1 text-[11.5px] font-medium text-[#E4E4E7] hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <input
                type="range"
                min={0}
                max={replayGameObj.draft_actions.length}
                value={replayTurnCount}
                onChange={(e) => applyReplayTurn(Number(e.target.value))}
                aria-label={t(locale, "replay_scrubber_title")}
                className="w-32 sm:w-44 accent-[#3B82F6]"
              />
              <button
                type="button"
                disabled={replayTurnCount >= replayGameObj.draft_actions.length}
                onClick={() => applyReplayTurn(replayTurnCount + 1)}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] disabled:opacity-35 cursor-pointer"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {onCloseReplay && (
                <button
                  type="button"
                  onClick={onCloseReplay}
                  className="rounded p-1 text-[#8E8E99] hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {replayActualNext && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.025] px-3 py-1.5 font-mono text-[11px]">
              <div className="flex items-center gap-2">
                <span className="text-[#8E8E99]">
                  {locale === "tr" ? "Gerçek Pro Koç Hamlesi:" : "Actual Pro Coach Move:"}
                </span>
                <ChampAvatar
                  name={replayActualNext.champion}
                  ddKey={model.champions[replayActualNext.champion]?.dd_key}
                  size="xs"
                  banned={replayActualNext.type === "ban"}
                />
                <strong className="text-[#F6F5F1]">
                  {replayActualNext.type.toUpperCase()} {replayActualNext.champion}
                </strong>
              </div>
              {replayTop5Rank >= 0 ? (
                <span className="inline-flex items-center gap-1 rounded border border-[#10B981]/45 bg-[#10B981]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#6EE7B7]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  DraftEdge Top-5 HIT (#{replayTop5Rank + 1})
                </span>
              ) : (
                <span className="text-[10.5px] text-[#8E8E99]">
                  {locale === "tr" ? "DraftEdge Top-5 dışı (cebe özel)" : "Outside DraftEdge Top-5 (pocket call)"}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bo5 Blueprint Live Checklist (when launched from Bo5 Series Planner!) */}
      {activeBlueprint && Object.keys(activeBlueprint).length > 0 && (
        <div className="luxury-panel rounded-xl border-[#10B981]/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[#6EE7B7]">
              <Layers className="h-3.5 w-3.5" />
              {t(locale, "blueprint_checklist_title")} (G{gameNumber}):
            </span>
            {ROLES.map((r) => {
              const planned = activeBlueprint[r];
              if (!planned) return null;
              const isLockedByUs = ourPicks.includes(planned);
              const isBlocked = !isLockedByUs && unavailable.has(planned);
              const canClickLock = !isLockedByUs && !isBlocked && isOurTurn && !isBanTurn && !isDraftComplete;
              return (
                <button
                  key={r}
                  type="button"
                  disabled={!canClickLock}
                  onClick={() => canClickLock && lockChampion(planned)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[10.5px] ${
                    isLockedByUs
                      ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#6EE7B7]"
                      : isBlocked
                        ? "border-[#E5485E]/40 bg-[#E5485E]/10 text-[#FDA4AF] line-through"
                        : canClickLock
                          ? "border-[#D9B36C]/50 bg-[#D9B36C]/12 text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
                          : "border-white/10 bg-white/[0.03] text-[#D4D4D8]"
                  }`}
                >
                  <span className="text-[9px] opacity-75">{roleLabel(r, locale)}</span>
                  <span>{planned}</span>
                  {isLockedByUs ? "✓" : isBlocked ? "✗" : ""}
                </button>
              );
            })}
          </div>
          {onClearBlueprint && (
            <button
              type="button"
              onClick={onClearBlueprint}
              className="rounded p-1 text-[#8E8E99] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Optional Plan A vs Plan B Side-by-Side Diff Card */}
      {planA && showPlanDiff && (
        <div className="luxury-panel rounded-xl border-[#38BDF8]/35 p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 font-display text-[16px] font-semibold uppercase tracking-wider text-[#7DD3FC]">
              <GitCompare className="h-4 w-4" />
              {t(locale, "plan_a_vs_b_title")}
            </div>
            <button
              type="button"
              onClick={() => setShowPlanDiff(false)}
              className="rounded p-1 text-[#8E8E99] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px]">
            <div className="luxury-card rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between font-mono">
                <span className="text-[#A1A1AA]">{planA.label}</span>
                <span className="font-semibold text-[#F0D59B]">
                  {(planA.projectedProb * 100).toFixed(1)}% ({planA.netDraftEdgePct >= 0 ? "+" : ""}
                  {planA.netDraftEdgePct}pp)
                </span>
              </div>
              <div className="text-[#D4D4D8]">
                {ourTeam.team_name}: {planA.ourPicks.join(", ") || "—"}
              </div>
              <div className="text-[#8E8E99]">
                {oppTeam.team_name}: {planA.oppPicks.join(", ") || "—"}
              </div>
            </div>
            <div className="luxury-card rounded-lg border-[#38BDF8]/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between font-mono">
                <span className="text-[#7DD3FC]">
                  Plan B ({locale === "tr" ? "Canlı" : "Current"})
                </span>
                <span className="font-semibold text-[#34D399]">
                  {ourWinPct.toFixed(1)}% (Δ{" "}
                  {(draftEdge.netDraftEdgePct - planA.netDraftEdgePct >= 0 ? "+" : "")}
                  {(draftEdge.netDraftEdgePct - planA.netDraftEdgePct).toFixed(2)}pp vs A)
                </span>
              </div>
              <div className="text-[#F6F5F1]">
                {ourTeam.team_name}: {ourPicks.join(", ") || "—"}
              </div>
              <div className="text-[#8E8E99]">
                {oppTeam.team_name}: {oppPicks.join(", ") || "—"}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. Symmetric 3-Column Broadcast Draft Arena */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT 3 COLS: Our Team 5 Splash Pick Slots + 2-Phase Grouped Bans ([B1-3] [B4-5]) */}
        <div className="xl:col-span-3 studio-surface rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="sm" />
              <div className="min-w-0">
                <div className="font-display text-[17px] font-bold tracking-tight text-white truncate">
                  {ourTeam.team_name}
                </div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <SideBadge side={ourMapSide} locale={locale} />
                  <OrderBadge isFp={ourIsFirstPick} />
                </div>
              </div>
            </div>
            <div className="text-right font-mono">
              <div
                className={`text-[17px] font-bold tabular-nums ${
                  ourMapSide === "blue" ? "text-[#60A5FA]" : "text-[#F87171]"
                }`}
              >
                {ourWinPct.toFixed(1)}%
              </div>
              <div className="text-[10px] text-[#71717A]">{t(locale, "projected_win_prob")}</div>
            </div>
          </div>

          {/* Our 5 Full-Bleed Splash Pick Cards (Drafter.lol Stage Height!) */}
          <div className="space-y-2">
            {ourSlotsPicks.map(({ s, i }) => {
              const ch = actions[i];
              const isAct = i === activeIdx && !isDraftComplete;
              const resolved = ch ? ourRoleRes.resolvedPicks.find((r) => r.champion === ch) : undefined;
              return (
                <button
                  key={s.seq}
                  type="button"
                  onClick={() => setSelectedSlotIdx(i)}
                  className={`relative min-h-[68px] w-full overflow-hidden rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                    isAct
                      ? "active-slot-blue border-[#3B82F6] bg-[#101828]"
                      : ch
                        ? "border-white/[0.08] bg-[#16161B] hover:border-[#3B82F6]/45"
                        : "border-white/[0.06] bg-[#151519] hover:border-white/18"
                  }`}
                >
                  {ch && (
                    <ChampSplashBackdrop
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      align="left"
                      tone={ourMapSide === "blue" ? "blue" : "ruby"}
                    />
                  )}
                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {ch ? (
                        <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="md" />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/[0.04] font-mono text-[11px] font-semibold text-[#71717A]">
                          {s.label.split(" ")[1]}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-mono text-[10px] font-medium text-[#60A5FA]">
                          {s.label} {resolved ? `· ${roleLabel(resolved.primaryRole, locale)}` : ""}
                        </div>
                        <div className="truncate font-display text-[16px] font-bold text-white leading-tight">
                          {ch || (isAct ? (locale === "tr" ? "Seçim Bekleniyor..." : "Selecting...") : "—")}
                        </div>
                        {resolved && (
                          <div className="text-[10.5px] text-[#A1A1AA]">{resolved.flexNote}</div>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Our 5 Bans — Grouped [B1-B3] | [B4-B5] Phase Split */}
          <div className="flex items-center gap-2 pt-1">
            <div className="grid flex-1 grid-cols-3 gap-1.5">
              {ourSlotsBans.slice(0, 3).map(({ s, i }) => {
                const ch = actions[i];
                const isAct = i === activeIdx && !isDraftComplete;
                return (
                  <button
                    key={s.seq}
                    type="button"
                    onClick={() => setSelectedSlotIdx(i)}
                    className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 cursor-pointer ${
                      isAct
                        ? "active-slot-ruby border-[#EF4444] bg-[#EF4444]/14"
                        : "border-white/[0.06] bg-[#16161B] hover:border-white/20"
                    }`}
                  >
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[9.5px] text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                    <span className="max-w-full truncate text-[10px] text-[#8E8E99]">
                      {ch || s.label.split(" ")[1]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="h-8 w-[1px] bg-white/10" />
            <div className="grid w-[38%] grid-cols-2 gap-1.5">
              {ourSlotsBans.slice(3, 5).map(({ s, i }) => {
                const ch = actions[i];
                const isAct = i === activeIdx && !isDraftComplete;
                return (
                  <button
                    key={s.seq}
                    type="button"
                    onClick={() => setSelectedSlotIdx(i)}
                    className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 cursor-pointer ${
                      isAct
                        ? "active-slot-ruby border-[#EF4444] bg-[#EF4444]/14"
                        : "border-white/[0.06] bg-[#16161B] hover:border-white/20"
                    }`}
                  >
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[9.5px] text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                    <span className="max-w-full truncate text-[10px] text-[#8E8E99]">
                      {ch || s.label.split(" ")[1]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* CENTER 6 COLS: Clean Tactical Hero Call + Spacious Champion Portrait Grid */}
        <div className="xl:col-span-6 space-y-3.5">
          {!isDraftComplete && activeSlot && topRec ? (
            <div
              className={`relative overflow-hidden rounded-2xl border p-4 ${
                isBanTurn
                  ? "border-[#EF4444]/40 bg-[#170D10]"
                  : "border-[#3B82F6]/40 bg-[#0F1520]"
              }`}
            >
              <ChampSplashBackdrop
                name={topRec.champion}
                ddKey={model.champions[topRec.champion]?.dd_key}
                align="left"
                tone={isBanTurn ? "ruby" : "blue"}
              />
              <div className="relative z-10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold tracking-wide ${
                        isBanTurn
                          ? "bg-[#EF4444] text-white"
                          : "bg-[#3B82F6] text-white"
                      }`}
                    >
                      {isBanTurn ? t(locale, "top_ban_call") : t(locale, "top_pick_call")}
                    </span>
                    <span className="text-[12.5px] text-[#E4E4E7]">
                      {actingTeam.team_name} · <strong className="font-mono">{activeSlot.label}</strong>
                    </span>
                    {isBanTurn && topRec.safeToBan && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#10B981]/16 px-2 py-0.5 text-[10.5px] font-medium text-[#34D399]">
                        <Shield className="h-3 w-3" />
                        {t(locale, "safe_to_ban_badge")}
                      </span>
                    )}
                    {actingIsFpBan && (
                      <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10.5px] text-[#D4D4D8]">
                        {t(locale, "fp1_self_protect_note")}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11.5px] text-[#D4D4D8] tabular-nums">
                    {Math.round(topRec.probability * 100)}% {locale === "tr" ? "güven" : "policy prob"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <ChampAvatar
                      name={topRec.champion}
                      ddKey={model.champions[topRec.champion]?.dd_key}
                      size="lg"
                      banned={isBanTurn}
                    />
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="font-display text-[24px] font-bold tracking-tight text-white leading-none">
                          {topRec.champion}
                        </span>
                        <span className="text-[12px] text-[#A1A1AA]">
                          {roleLabel(topRec.role, locale)}
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] text-[#D4D4D8]">{topRec.reason}</p>
                      {topRec.volatileBlindWarning && (
                        <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-amber-500/14 px-2 py-0.5 text-[11px] text-amber-200">
                          <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
                          <span>{topRec.volatileBlindWarning}</span>
                        </div>
                      )}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {topRec.tags.map((tg) => (
                          <span
                            key={tg}
                            className="rounded-md bg-black/50 px-2 py-0.5 text-[11px] text-[#E4E4E7]"
                          >
                            {tg}
                          </span>
                        ))}
                      </div>
                      {topRec.factors && topRec.factors.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1 font-mono text-[10px] tabular-nums">
                          <span className="text-[#8E8E99] mr-0.5">
                            {locale === "tr" ? "Model:" : "Drivers:"}
                          </span>
                          {topRec.factors.map((f) => (
                            <span
                              key={f.label}
                              className={`rounded-md px-1.5 py-[1px] ${
                                f.value >= 0
                                  ? "bg-[#10B981]/14 text-[#34D399]"
                                  : "bg-[#EF4444]/14 text-[#F87171]"
                              }`}
                            >
                              {f.label} {f.value >= 0 ? "+" : ""}
                              {f.value.toFixed(2)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => lockChampion(topRec.champion)}
                    className={`tactical-btn shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-semibold cursor-pointer ${
                      isBanTurn
                        ? "bg-[#EF4444] text-white hover:bg-[#DC2626]"
                        : "bg-white text-[#09090B] hover:bg-[#E4E4E7]"
                    }`}
                  >
                    {isBanTurn ? t(locale, "click_to_ban") : t(locale, "click_to_pick")}
                  </button>
                </div>

                {/* Runner-Up Backtest-Parity Calls (#2..#5) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 border-t border-white/[0.08]">
                  {slotSuggestions.slice(1, 5).map((rec, idx) => (
                    <button
                      key={rec.champion}
                      type="button"
                      onClick={() => lockChampion(rec.champion)}
                      className="tactical-btn flex items-center gap-2 rounded-xl bg-black/45 px-2.5 py-2 text-left hover:bg-black/65 cursor-pointer"
                    >
                      <ChampAvatar
                        name={rec.champion}
                        ddKey={model.champions[rec.champion]?.dd_key}
                        size="xs"
                        banned={isBanTurn}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-semibold text-white">
                          #{idx + 2} {rec.champion}
                        </div>
                        <div className="font-mono text-[10px] text-[#A1A1AA]">
                          {roleLabel(rec.role, locale)} · {Math.round(rec.probability * 100)}%
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="studio-surface rounded-2xl p-5 text-center space-y-3">
              <div className="inline-flex items-center gap-2 font-display text-[20px] font-bold text-white">
                <Trophy className="h-5 w-5 text-[#60A5FA]" />
                {locale === "tr" ? `Maç ${gameNumber} Draftı Tamamlandı` : `Game ${gameNumber} Draft Complete`}
              </div>
              {gameNumber >= 5 ? (
                <div className="inline-flex items-center gap-2 rounded-xl bg-white/[0.07] px-4 py-2 text-[12.5px] font-medium text-white">
                  <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                  {t(locale, "series_complete_badge")}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onCompleteGame(true)}
                    className="tactical-btn rounded-xl bg-[#10B981]/18 px-4 py-2 text-[12.5px] font-semibold text-[#34D399] hover:bg-[#10B981]/28 cursor-pointer"
                  >
                    {t(locale, "next_game_our_win")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompleteGame(false)}
                    className="tactical-btn rounded-xl bg-[#EF4444]/16 px-4 py-2 text-[12.5px] font-semibold text-[#F87171] hover:bg-[#EF4444]/26 cursor-pointer"
                  >
                    {t(locale, "next_game_opp_win")}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Spacious Drafter.lol-Caliber Champion Portrait Grid */}
          <div className="studio-surface rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-[#09090B] p-1">
                {(["all", ...ROLES] as const).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    onClick={() => setRoleFilter(rf)}
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium cursor-pointer ${
                      roleFilter === rf
                        ? "bg-white text-[#09090B] font-semibold"
                        : "text-[#8E8E99] hover:text-white"
                    }`}
                  >
                    {rf === "all" ? (locale === "tr" ? "Tümü" : "All") : roleLabel(rf, locale)}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 min-w-[180px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const firstOpen = filteredChampions.find((c) => !unavailable.has(c.name));
                      if (firstOpen) lockChampion(firstOpen.name);
                    }
                  }}
                  placeholder={t(locale, "search_placeholder")}
                  className="w-full rounded-xl border border-white/10 bg-[#09090B] pl-9 pr-3 py-1.5 text-[12.5px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-0.5 text-[11.5px] text-[#8E8E99]">
              <span>{t(locale, "meta_comfort_slider")}</span>
              <div className="flex items-center gap-2">
                <span>Meta</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={comfortSlider}
                  onChange={(e) => setComfortSlider(Number(e.target.value))}
                  aria-label={t(locale, "meta_comfort_slider")}
                  className="w-28 accent-[#3B82F6]"
                />
                <span>
                  {locale === "tr" ? "Konfor" : "Comfort"} ({comfortSlider})
                </span>
              </div>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-7 gap-2 max-h-[340px] overflow-y-auto pr-1">
              {filteredChampions.map((cm) => {
                const isUnavail = unavailable.has(cm.name);
                const burnedG = burnedGameByChamp.get(cm.name);
                return (
                  <button
                    key={cm.name}
                    type="button"
                    disabled={isUnavail || isDraftComplete}
                    onClick={() => lockChampion(cm.name)}
                    className={`tactical-btn flex flex-col items-center gap-1.5 rounded-xl p-1.5 cursor-pointer disabled:cursor-not-allowed ${
                      isUnavail
                        ? "opacity-35"
                        : "hover:bg-white/[0.06]"
                    }`}
                  >
                    <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="md" burnedGame={burnedG} />
                    <span className="max-w-full truncate text-[10.5px] font-medium text-[#D4D4D8]">
                      {cm.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT 3 COLS: Opponent 5 Mirrored Splash Pick Slots + 2-Phase Grouped Bans + Expected Response */}
        <div className="xl:col-span-3 studio-surface rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-1">
            <div className="font-mono">
              <div
                className={`text-[17px] font-bold tabular-nums ${
                  ourMapSide === "blue" ? "text-[#F87171]" : "text-[#60A5FA]"
                }`}
              >
                {oppWinPct.toFixed(1)}%
              </div>
              <div className="text-[10px] text-[#71717A]">{t(locale, "projected_win_prob")}</div>
            </div>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="text-right min-w-0">
                <div className="font-display text-[17px] font-bold tracking-tight text-white truncate">
                  {oppTeam.team_name}
                </div>
                <div className="flex items-center justify-end gap-1.5 mt-0.5">
                  <OrderBadge isFp={!ourIsFirstPick} />
                  <SideBadge side={ourMapSide === "blue" ? "red" : "blue"} locale={locale} />
                </div>
              </div>
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="sm" />
            </div>
          </div>

          {/* Opponent 5 Mirrored Splash Pick Cards */}
          <div className="space-y-2">
            {oppSlotsPicks.map(({ s, i }) => {
              const ch = actions[i];
              const isAct = i === activeIdx && !isDraftComplete;
              const resolved = ch ? oppRoleRes.resolvedPicks.find((r) => r.champion === ch) : undefined;
              return (
                <button
                  key={s.seq}
                  type="button"
                  onClick={() => setSelectedSlotIdx(i)}
                  className={`relative min-h-[68px] w-full overflow-hidden rounded-xl border px-3 py-2.5 text-right transition-all cursor-pointer ${
                    isAct
                      ? "active-slot-ruby border-[#EF4444] bg-[#1F1013]"
                      : ch
                        ? "border-white/[0.08] bg-[#16161B] hover:border-[#EF4444]/45"
                        : "border-white/[0.06] bg-[#151519] hover:border-white/18"
                  }`}
                >
                  {ch && (
                    <ChampSplashBackdrop
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      align="right"
                      tone={ourMapSide === "blue" ? "ruby" : "blue"}
                    />
                  )}
                  <div className="relative z-10 flex items-center justify-end gap-2.5">
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] font-medium text-[#F87171]">
                        {resolved ? `${roleLabel(resolved.primaryRole, locale)} · ` : ""}
                        {s.label}
                      </div>
                      <div className="truncate font-display text-[16px] font-bold text-white leading-tight">
                        {ch || (isAct ? (locale === "tr" ? "Rakip Sırası..." : "Opp Turn...") : "—")}
                      </div>
                      {resolved && (
                        <div className="text-[10.5px] text-[#A1A1AA]">{resolved.flexNote}</div>
                      )}
                    </div>
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="md" />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/[0.04] font-mono text-[11px] font-semibold text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Opponent 5 Bans — Grouped [B4-B5] | [B1-B3] Mirrored Phase Split */}
          <div className="flex items-center gap-2 pt-1">
            <div className="grid w-[38%] grid-cols-2 gap-1.5">
              {oppSlotsBans.slice(3, 5).map(({ s, i }) => {
                const ch = actions[i];
                const isAct = i === activeIdx && !isDraftComplete;
                return (
                  <button
                    key={s.seq}
                    type="button"
                    onClick={() => setSelectedSlotIdx(i)}
                    className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 cursor-pointer ${
                      isAct
                        ? "active-slot-ruby border-[#EF4444] bg-[#EF4444]/14"
                        : "border-white/[0.06] bg-[#16161B] hover:border-white/20"
                    }`}
                  >
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[9.5px] text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                    <span className="max-w-full truncate text-[10px] text-[#8E8E99]">
                      {ch || s.label.split(" ")[1]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="h-8 w-[1px] bg-white/10" />
            <div className="grid flex-1 grid-cols-3 gap-1.5">
              {oppSlotsBans.slice(0, 3).map(({ s, i }) => {
                const ch = actions[i];
                const isAct = i === activeIdx && !isDraftComplete;
                return (
                  <button
                    key={s.seq}
                    type="button"
                    onClick={() => setSelectedSlotIdx(i)}
                    className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 cursor-pointer ${
                      isAct
                        ? "active-slot-ruby border-[#EF4444] bg-[#EF4444]/14"
                        : "border-white/[0.06] bg-[#16161B] hover:border-white/20"
                    }`}
                  >
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[9.5px] text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                    <span className="max-w-full truncate text-[10px] text-[#8E8E99]">
                      {ch || s.label.split(" ")[1]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expected Next Opponent Response */}
          {oppNextPreview.length > 0 && nextOppSlot && (
            <div className="rounded-xl bg-white/[0.03] p-3 space-y-1.5">
              <div className="text-[11px] font-medium text-[#8E8E99]">
                {t(locale, "predicted_opp_responses")} ({nextOppSlot.label})
              </div>
              {oppNextPreview.map((r) => (
                <div key={r.champion} className="flex items-center justify-between gap-2 text-[12px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <ChampAvatar
                      name={r.champion}
                      ddKey={model.champions[r.champion]?.dd_key}
                      size="xs"
                    />
                    <span className="truncate font-medium text-[#FAFAFA]">{r.champion}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[#A1A1AA]">
                    {Math.round(r.probability * 100)}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Lower Tactical Intelligence Deck (3 Clean Panels) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Panel A: Strictly Symmetric Draft Win-Impact Gauge */}
        <div className="luxury-panel rounded-xl p-5 space-y-4">
          <SectionHeading
            title={t(locale, "draft_edge_heading")}
            right={
              <span className="rounded border border-[#10B981]/30 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[9.5px] text-[#6EE7B7]">
                P(A)+P(B)=100%
              </span>
            }
          />

          {/* Tug-of-War Symmetry Bar */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between font-mono text-[12px] tabular-nums">
              <span className="font-semibold text-[#F0D59B]">
                {ourTeam.team_name} {ourWinPct.toFixed(1)}%
              </span>
              <span className="text-[#A1A1AA]">
                {oppWinPct.toFixed(1)}% {oppTeam.team_name}
              </span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full bg-gradient-to-r from-[#B89049] to-[#F0D59B] transition-all duration-300"
                style={{ width: `${ourWinPct}%` }}
              />
              <div className="h-full flex-1 bg-white/[0.12]" />
            </div>
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[#8E8E99]">
              <span>
                {t(locale, "pregame_elo_prior")}: {(draftEdge.pregameBaseProb * 100).toFixed(1)}%
              </span>
              <span
                className={
                  draftEdge.netDraftEdgePct >= 0 ? "text-[#34D399] font-semibold" : "text-[#FB7185] font-semibold"
                }
              >
                {t(locale, "net_draft_edge")}: {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
                {draftEdge.netDraftEdgePct}pp
              </span>
            </div>
          </div>

          {/* 6-Factor Breakdown */}
          <div className="space-y-2 pt-2 border-t border-white/[0.06] font-mono text-[11px] tabular-nums">
            {(
              [
                [t(locale, "factor_comfort"), draftEdge.factorsPct.comfortForm],
                [t(locale, "factor_synergy"), draftEdge.factorsPct.duoSynergy],
                [t(locale, "factor_counter"), draftEdge.factorsPct.laneCounter],
                [t(locale, "factor_gd14"), draftEdge.factorsPct.laneGd14],
                [t(locale, "factor_comp"), draftEdge.factorsPct.compStructure],
                [t(locale, "factor_pool"), draftEdge.factorsPct.fearlessPoolHealth],
              ] as const
            ).map(([lbl, val]) => (
              <div key={lbl} className="flex items-center justify-between">
                <span className="text-[#A1A1AA]">{lbl}</span>
                <span className={val > 0 ? "text-[#34D399]" : val < 0 ? "text-[#FB7185]" : "text-[#71717A]"}>
                  {val > 0 ? `+${val.toFixed(2)}` : val.toFixed(2)}pp
                </span>
              </div>
            ))}
          </div>

          {/* Honest Empirical 2026 First Selection Brief */}
          <div className="rounded-lg border border-[#D9B36C]/25 bg-[#D9B36C]/[0.05] p-3 space-y-1.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
              {t(locale, "first_selection_advisor_heading")}
            </div>
            <div className="text-[13px] font-semibold text-[#F6F5F1]">{fsAdvice.headline}</div>
            <p className="text-[11.5px] leading-relaxed text-[#A1A1AA]">{fsAdvice.rationale}</p>
            <div className="flex flex-wrap gap-1.5 pt-1 font-mono text-[9.5px] text-[#E9D19B]">
              {fsAdvice.options.map((o) => (
                <span key={o.id} className="rounded border border-white/10 bg-black/35 px-2 py-0.5">
                  {o.empiricalStat}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Panel B: Ban Intent Diagnosis + Duo-Lock Radar */}
        <div className="luxury-panel rounded-xl p-5 space-y-4">
          <SectionHeading title={t(locale, "ban_intent_heading")} />

          {duoThreats.length > 0 && (
            <div className="space-y-2">
              {duoThreats.map((dt) => (
                <div
                  key={`${dt.champA}-${dt.champB}`}
                  className="rounded-lg border border-amber-400/35 bg-amber-500/[0.08] p-3 space-y-1"
                >
                  <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    DUO-LOCK ({dt.turnWindow}): {dt.champA} + {dt.champB}
                  </div>
                  <p className="text-[11.5px] text-[#D4D4D8]">{dt.note}</p>
                </div>
              ))}
            </div>
          )}

          {oppBanDiagnoses.length === 0 ? (
            <div className="luxury-card rounded-lg p-3.5 text-[12px] text-[#8E8E99]">
              {locale === "tr"
                ? "Rakip ban yaptığında hedef ban, sıcak form veya setup ipucu tanısı burada görünür."
                : "Lock opponent bans to diagnose Target Bans, Hot-Form denials, or empirical Setup Tells."}
            </div>
          ) : (
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {oppBanDiagnoses.map((d, i) => (
                <div key={`${d.champion}-${i}`} className="luxury-card rounded-lg p-3 space-y-1">
                  <div className="flex items-center gap-2">
                    <ChampAvatar name={d.champion} ddKey={model.champions[d.champion]?.dd_key} size="xs" banned />
                    <span className="text-[12.5px] font-semibold text-[#F6F5F1]">{d.headline}</span>
                  </div>
                  <p className="text-[11.5px] text-[#A1A1AA]">{d.detail}</p>
                  {d.counterAction && (
                    <div className="font-mono text-[10px] text-[#F0D59B]">{d.counterAction}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Open Role Tracker */}
          <div className="border-t border-white/[0.06] pt-3 space-y-1.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#8E8E99]">
              {oppTeam.team_name} · {t(locale, "unfilled_roles")}
            </div>
            <div className="grid grid-cols-5 gap-1.5 font-mono text-[10px]">
              {ROLES.map((r) => {
                const openP = oppRoleRes.openRoleProbs[r];
                return (
                  <div
                    key={r}
                    className={`rounded-md border px-1.5 py-1 text-center ${
                      openP >= 0.5
                        ? "border-[#D9B36C]/35 bg-[#D9B36C]/10 text-[#F0D59B]"
                        : "border-white/[0.06] bg-white/[0.02] text-[#71717A]"
                    }`}
                  >
                    <div>{roleLabel(r, locale)}</div>
                    <div className="font-semibold">{Math.round(openP * 100)}%</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Panel C: Live Season 16 Macro Plan & Comp Balance */}
        <div className="luxury-panel rounded-xl p-5 space-y-3.5">
          <SectionHeading title={t(locale, "live_macro_read_heading")} />
          <Season16TimerStrip locale={locale} />

          {/* Comp Structure Diagnostics */}
          <div className="luxury-card rounded-lg p-3 space-y-2 text-[11.5px]">
            <div className="flex items-center justify-between font-mono text-[10.5px]">
              <span className="text-[#A1A1AA]">
                AD {draftEdge.compDiagnostics.ourDamageSplit.ad} · AP {draftEdge.compDiagnostics.ourDamageSplit.ap} · Tank{" "}
                {draftEdge.compDiagnostics.ourDamageSplit.tank}
              </span>
              <span className="text-[#F0D59B]">
                Engage {draftEdge.compDiagnostics.ourEngage} · Front {draftEdge.compDiagnostics.ourFrontline}
              </span>
            </div>
            <div className="text-[#E4E4E7]">{draftEdge.compDiagnostics.midJungleSynergyLabel}</div>
            {draftEdge.compDiagnostics.warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-1.5 text-[#FDA4AF]">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>

          <ul className="space-y-1.5 text-[11.5px] text-[#C4C4CC]">
            {liveMacro.bullets.map((b, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <Sparkles className="h-3 w-3 shrink-0 mt-1 text-[#D9B36C]" />
                <span>{b}</span>
              </li>
            ))}
          </ul>

          <RiftMacroMap
            teamName={oppTeam.team_name}
            macro={oppTeam.macro}
            conditionedJungler={liveMacro.conditionedOnJungler}
            overrideStartTopProb={liveMacro.startTopProb}
            overridePrimaryGank={liveMacro.primaryGankLane}
            compact
            locale={locale}
          />
        </div>
      </div>
    </div>
  );
}
