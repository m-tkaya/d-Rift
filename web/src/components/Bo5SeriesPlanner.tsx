"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  ClipboardPaste,
  Code2,
  Download,
  Eraser,
  Flame,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { PastePoolsModal } from "./PastePoolsModal";
import { TargetPriorityDumbbellCard } from "./TargetPriorityDumbbellCard";
import { getTeamTag, SectionHeading, StageReveal, TeamCrest } from "./TacticalPrimitives";
import { Pp } from "./Term";
import { computeFearlessRoleCliff } from "@/lib/brief-engine";
import { evaluateCompSynergySide } from "@/lib/comp-synergy";
import {
  autoFillBo5Series,
  buildTeamProtectBanRiskMap,
  classifyBo5SpendSaveDeny,
  computeEloDeconfoundedDraftEdge,
  computeScrimPrescription,
  countSavedComfortForG45,
  lintBo5Series,
  ROLES,
  simulateBo5PoolErosion,
  solveOptimalBo5SpendSaveDeny,
  type Bo5PoolErosionReport,
  type ScrimPrescriptionReport,
} from "@/lib/draft-engine";
import type { Bo5ErosionWorkerResponse } from "@/lib/bo5-erosion.worker";
import { fmtWL, possessive, roleLabel, t } from "@/lib/i18n";
import {
  computeAllRolePinchSummary,
  computeCoordinatedCompPackages,
  computeMatchupDeepSeriesComparison,
  computeOpponentTargetDumbbell,
  computeSeriesGameBlueprints,
  downloadCsvFile,
  downloadTextFile,
  findMirrorPlayers,
  formatBo5SelectionShort,
  formatRolePinchDirective,
  formatBo5SeriesPlanCsv,
  formatBo5SeriesPlanDriftDsl,
  formatScrimPrescriptionMarkdown,
  getSideOrderMatrixCell,
  resolveBo5GameSelection,
  roundProbsTo100,
  summarizeBo5GameComps,
  type PracticePoolAddition,
} from "@/lib/pro-coach";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Locale,
  MapSide,
  MatchFormat,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier,
  TeamIndexCard,
} from "@/lib/types";

interface Bo5SeriesPlannerProps {
  format?: SeriesFormat;
  matchFormat?: MatchFormat;
  onSwitchFormat?: (next: SeriesFormat) => void;
  onSwitchMatchFormat?: (next: MatchFormat) => void;
  initialView?: "budget" | "pinch" | "sim";
  practiceMode?: boolean;
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  practiceAdditions?: PracticePoolAddition[];
  onAddPracticeChamps?: (items: PracticePoolAddition[]) => void;
  onRemovePracticeChamp?: (role: Role, champion: string) => void;
  onClearPracticeChamps?: () => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  plans: Bo5GamePlan[];
  onChangePlans: (next: Bo5GamePlan[]) => void;
  activeFillStrategy?: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null;
  onChangeFillStrategy?: (
    next: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  ) => void;
  liveGameNumber?: number;
  liveSeriesFormat?: SeriesFormat;
  liveBurnedCount?: number;
  model: DraftModelBundle;
  locale: Locale;
  onLaunchGameInCockpit: (
    gameNumber: number,
    priorBurnedChamps: Array<{ champion: string; gameNumber: number; teamId: string }>,
    plannedOurPicks?: Partial<Record<Role, string>>,
    selection?: { ourMapSide: MapSide; ourIsFirstPick: boolean }
  ) => void;
}

/**
 * Bo5 Hard Fearless Series Blueprint & Fearless Draft Linter (V2 Killer Feature!).
 * Coaches budget unique champions across Games 1-5 per lane, spot Hard Fearless duplicates
 * & enemy Phase-1 ban risks with 1-click swaps, inspect Opponent Pool Cliff, and jump into Game k live!
 */
export function Bo5SeriesPlanner({
  format = "bo5",
  matchFormat,
  onSwitchFormat,
  onSwitchMatchFormat,
  initialView = "budget",
  practiceMode = false,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  practiceAdditions = [],
  onAddPracticeChamps,
  onRemovePracticeChamp,
  onClearPracticeChamps,
  plans,
  onChangePlans,
  activeFillStrategy: controlledFillStrategy,
  onChangeFillStrategy,
  liveGameNumber = 1,
  liveSeriesFormat = "bo5",
  liveBurnedCount = 0,
  model,
  locale,
  onLaunchGameInCockpit,
}: Bo5SeriesPlannerProps) {
  const effectiveMatchFormat: MatchFormat = matchFormat ?? format;
  // Practice always simulates multi-game Hard Fearless depth (Bo5/Bo3) even if the global pill is Bo1
  const isBo1 = !practiceMode && effectiveMatchFormat === "bo1";
  const isBo3 = practiceMode ? format === "bo3" : effectiveMatchFormat === "bo3";
  const numGames = isBo1 ? 1 : isBo3 ? 3 : 5;
  const maxTotalBudget = numGames * 10;
  const maxTeamSlots = numGames * 5;
  const formatTag = isBo1 ? "Bo1" : isBo3 ? "Bo3" : "Bo5";

  const [editingCell, setEditingCell] = useState<{
    gameIdx: number;
    side: "our" | "opp";
    role: Role;
  } | null>(null);
  const [inspectedGameIdx, setInspectedGameIdx] = useState<number>(0);
  const [pickerSearch, setPickerSearch] = useState("");
  const [showOppRows, setShowOppRows] = useState(true);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [pastePoolsOpen, setPastePoolsOpen] = useState(false);
  const [skippedPracticeKeys, setSkippedPracticeKeys] = useState<string[]>([]);
  const [bo5View, setBo5View] = useState<"budget" | "pinch" | "sim">(
    practiceMode ? "sim" : initialView
  );

  useEffect(() => {
    setSkippedPracticeKeys([]);
  }, [ourTeam.team_id, oppTeam.team_id]);

  useEffect(() => {
    if (practiceMode) setBo5View("sim");
    else if (isBo1) setBo5View("budget");
    else setBo5View(initialView);
  }, [practiceMode, isBo1, initialView]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [exportMenuOpen]);
  const [pinchSide, setPinchSide] = useState<"opp" | "our">("opp");
  const [pinchGame, setPinchGame] = useState<number>(isBo3 ? 3 : 4);
  const safePinchGame = Math.max(1, Math.min(numGames, pinchGame));
  const [pinchRole, setPinchRole] = useState<Role | null>(null);
  const [pinchBanCount, setPinchBanCount] = useState<number>(3);
  const [localFillStrategy, setLocalFillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  >("comfort_first");
  const activeFillStrategy =
    onChangeFillStrategy !== undefined ? (controlledFillStrategy ?? null) : localFillStrategy;
  const setActiveFillStrategy = (
    next: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  ) => {
    if (onChangeFillStrategy) onChangeFillStrategy(next);
    else setLocalFillStrategy(next);
  };
  const [copiedScrimPlan, setCopiedScrimPlan] = useState(false);

  const activeOurLineup = ourLineup ?? ourTeam.active_lineup;
  const activeOppLineup = oppLineup ?? oppTeam.active_lineup;
  const ourTag = getTeamTag(ourTeam.team_name);
  const oppTag = getTeamTag(oppTeam.team_name);

  const cellAllocationTags = useMemo(
    () =>
      classifyBo5SpendSaveDeny({
        plans,
        ourTeam,
        oppTeam,
        model,
        ourLineupOverride: activeOurLineup,
        oppLineupOverride: activeOppLineup,
        format,
      }),
    [plans, ourTeam, oppTeam, model, activeOurLineup, activeOppLineup, format]
  );

  const seriesBlueprint = useMemo(
    () =>
      computeSeriesGameBlueprints({
        plans,
        ourTeam,
        oppTeam,
        ourLineup: activeOurLineup,
        oppLineup: activeOppLineup,
        model,
        format,
        locale,
      }),
    [plans, ourTeam, oppTeam, activeOurLineup, activeOppLineup, model, format, locale]
  );

  const visiblePlans = useMemo(
    () => (isBo1 ? plans.slice(0, 1) : plans),
    [isBo1, plans]
  );
  const safeInspectedIdx = isBo1
    ? 0
    : Math.min(inspectedGameIdx, Math.max(0, seriesBlueprint.games.length - 1));
  const inspectedGameBp = seriesBlueprint.games[safeInspectedIdx] ?? null;
  const scorelinePcts = useMemo(
    () => roundProbsTo100(seriesBlueprint.outcomeProbs.scoreLines.map((sl) => sl.prob)),
    [seriesBlueprint.outcomeProbs.scoreLines]
  );

  const savedComfortStats = useMemo(
    () => countSavedComfortForG45(plans, ourTeam, model, activeOurLineup),
    [plans, ourTeam, model, activeOurLineup]
  );

  // Paket 2 + Package C: Deterministic N=2,000 Monte Carlo Pool Erosion + Weekly 4-Champ Scrim Rx
  // Uses a fast deterministic N=200 sync preview (matching `screenSims=200` in computeScrimPrescription
  // so first-paint champion identities never flip when the off-thread N=2,000 Worker resolves!).
  const SYNC_PREVIEW_SIMS = 200;
  const syncMonteCarloErosion = useMemo(
    () =>
      simulateBo5PoolErosion({
        ourTeam,
        oppTeam,
        ourLineupOverride: activeOurLineup,
        oppLineupOverride: activeOppLineup,
        model,
        simulations: SYNC_PREVIEW_SIMS,
        format,
      }),
    [ourTeam, oppTeam, activeOurLineup, activeOppLineup, model, format]
  );

  const skippedPracticeSet = useMemo(
    () => (skippedPracticeKeys.length > 0 ? new Set(skippedPracticeKeys) : undefined),
    [skippedPracticeKeys]
  );

  const syncScrimPrescription = useMemo(
    () =>
      computeScrimPrescription({
        ourTeam,
        oppTeam,
        ourLineupOverride: activeOurLineup,
        oppLineupOverride: activeOppLineup,
        model,
        simulations: SYNC_PREVIEW_SIMS,
        format,
        excludedChampions: skippedPracticeSet,
        precomputedBaseline: syncMonteCarloErosion,
      }),
    [ourTeam, oppTeam, activeOurLineup, activeOppLineup, model, format, skippedPracticeSet, syncMonteCarloErosion]
  );

  const [workerMcState, setWorkerMcState] = useState<{
    key: string;
    runtime: "worker" | "sync";
    erosion: Bo5PoolErosionReport;
    prescription: ScrimPrescriptionReport;
  } | null>(null);
  const mcWorkerRef = useRef<Worker | null>(null);
  const mcWorkerModelRef = useRef<DraftModelBundle | null>(null);
  const mcReqIdRef = useRef(0);
  const practiceKeySig = practiceAdditions.map((a) => `${a.role}:${a.champion}`).sort().join("|");
  const skippedKeySig = [...skippedPracticeKeys].sort().join("|");
  const mcKey = `${format}:${ourTeam.team_id}:${oppTeam.team_id}:${ROLES.map((r) => activeOurLineup[r]?.player_id ?? "").join(",")}:${ROLES.map((r) => activeOppLineup[r]?.player_id ?? "").join(",")}:${practiceKeySig}:${skippedKeySig}`;

  const targetDumbbellReport = useMemo(() => {
    if (isBo1 || practiceMode) return null;
    return computeOpponentTargetDumbbell({
      ourTeam,
      oppTeam,
      ourLineup: activeOurLineup,
      oppLineup: activeOppLineup,
      plans,
      format,
      model,
      simulations: 360,
    });
  }, [isBo1, practiceMode, ourTeam, oppTeam, activeOurLineup, activeOppLineup, plans, format, model]);

  useEffect(() => {
    const reqId = ++mcReqIdRef.current;
    const targetKey = mcKey;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const scheduleSyncUpgrade = () => {
      if (settled || fallbackTimer !== null) return;
      settled = true;
      fallbackTimer = setTimeout(() => {
        if (mcReqIdRef.current !== reqId) return;
        const exactErosion = simulateBo5PoolErosion({
          ourTeam,
          oppTeam,
          ourLineupOverride: activeOurLineup,
          oppLineupOverride: activeOppLineup,
          model,
          simulations: 2000,
          format,
        });
        setWorkerMcState({
          key: targetKey,
          runtime: "sync",
          erosion: exactErosion,
          prescription: computeScrimPrescription({
            ourTeam,
            oppTeam,
            ourLineupOverride: activeOurLineup,
            oppLineupOverride: activeOppLineup,
            model,
            simulations: 2000,
            format,
            excludedChampions: skippedPracticeSet,
            precomputedBaseline: exactErosion,
          }),
        });
      }, 0);
    };

    if (typeof Worker === "undefined") {
      scheduleSyncUpgrade();
      return () => {
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      };
    }

    let worker = mcWorkerRef.current;
    if (!worker) {
      try {
        worker = new Worker(new URL("../lib/bo5-erosion.worker.ts", import.meta.url), {
          type: "module",
        });
        mcWorkerRef.current = worker;
        mcWorkerModelRef.current = null;
      } catch {
        scheduleSyncUpgrade();
        return () => {
          if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        };
      }
    }

    const handleMessage = (event: MessageEvent<Bo5ErosionWorkerResponse>) => {
      if (event.data?.id !== reqId) return;
      settled = true;
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
      setWorkerMcState({
        key: targetKey,
        runtime: "worker",
        erosion: event.data.erosion,
        prescription: event.data.prescription,
      });
    };
    const handleError = () => {
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
      mcWorkerRef.current?.terminate();
      mcWorkerRef.current = null;
      mcWorkerModelRef.current = null;
      scheduleSyncUpgrade();
    };
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.addEventListener("messageerror", handleError);
    // Guarantee N=2,000 resolution even if a browser silently stalls module Workers
    // (4.5s budget avoids prematurely killing healthy Workers on contended 2-vCPU CI runners)
    watchdogTimer = setTimeout(() => {
      if (!settled && mcReqIdRef.current === reqId) {
        handleError();
      }
    }, 4500);
    const sendModel = mcWorkerModelRef.current !== model;
    if (sendModel) {
      mcWorkerModelRef.current = model;
    }
    worker.postMessage({
      id: reqId,
      ourTeam: {
        team_id: ourTeam.team_id,
        team_name: ourTeam.team_name,
        elo: ourTeam.elo,
        tier: ourTeam.tier,
        recent_form_wr: ourTeam.recent_form_wr,
        game_log: ourTeam.game_log.slice(-10),
        active_lineup: ourTeam.active_lineup,
      },
      oppTeam: {
        team_id: oppTeam.team_id,
        team_name: oppTeam.team_name,
        elo: oppTeam.elo,
        tier: oppTeam.tier,
        recent_form_wr: oppTeam.recent_form_wr,
        game_log: oppTeam.game_log.slice(-10),
        active_lineup: oppTeam.active_lineup,
      },
      ourLineupOverride: activeOurLineup,
      oppLineupOverride: activeOppLineup,
      ...(sendModel ? { model } : {}),
      simulations: 2000,
      format,
      ...(skippedPracticeKeys.length > 0 ? { excludedChampions: skippedPracticeKeys } : {}),
    });
    return () => {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      if (watchdogTimer !== null) clearTimeout(watchdogTimer);
      worker?.removeEventListener("message", handleMessage);
      worker?.removeEventListener("error", handleError);
      worker?.removeEventListener("messageerror", handleError);
    };
  }, [mcKey, ourTeam, oppTeam, activeOurLineup, activeOppLineup, model, format, skippedPracticeKeys, skippedPracticeSet]);

  useEffect(() => {
    return () => {
      mcWorkerRef.current?.terminate();
      mcWorkerRef.current = null;
    };
  }, []);

  const mcStateReady = workerMcState?.key === mcKey;
  const mcWorkerActive = mcStateReady && workerMcState?.runtime === "worker";
  const monteCarloErosion = mcStateReady ? workerMcState.erosion : syncMonteCarloErosion;
  const scrimPrescription = mcStateReady ? workerMcState.prescription : syncScrimPrescription;

  const topThinIceRole = useMemo(() => {
    return [...ROLES]
      .map((r) => ({
        role: r,
        playerName: monteCarloErosion.games[0]?.byRole[r]?.playerName ?? r.toUpperCase(),
        thinPickRiskPct: isBo3
          ? (monteCarloErosion.games[2]?.byRole[r]?.thinPickRiskPct ??
              monteCarloErosion.g45ByRoleThinPickRiskPct[r] ??
              0)
          : (monteCarloErosion.g45ByRoleThinPickRiskPct[r] ?? 0),
      }))
      .sort((a, b) => b.thinPickRiskPct - a.thinPickRiskPct)[0];
  }, [monteCarloErosion, isBo3]);

  useEffect(() => {
    setPinchRole(null);
    setEditingCell(null);
    if (!onChangeFillStrategy) {
      setLocalFillStrategy("comfort_first");
    }
  }, [ourTeam.team_id, oppTeam.team_id, onChangeFillStrategy]);

  useEffect(() => {
    if (!editingCell) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditingCell(null);
        setPickerSearch("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingCell]);

  const gameComps = useMemo(
    () => summarizeBo5GameComps({ plans, model, locale }),
    [plans, model, locale]
  );

  const pinchSummaryByRole = useMemo(
    () =>
      computeAllRolePinchSummary({
        team: pinchSide === "opp" ? oppTeam : ourTeam,
        lineup: pinchSide === "opp" ? activeOppLineup : activeOurLineup,
        plans,
        gameNumber: safePinchGame,
        banCount: pinchBanCount,
        model,
        locale,
      }),
    [
      pinchSide,
      oppTeam,
      ourTeam,
      activeOppLineup,
      activeOurLineup,
      plans,
      safePinchGame,
      pinchBanCount,
      model,
      locale,
    ]
  );

  const activePinchRole: Role = useMemo(() => {
    if (pinchRole) return pinchRole;
    const rank = { broken: 0, strained: 1, safe: 2 };
    return [...ROLES].sort((a, b) => {
      const ra = pinchSummaryByRole[a];
      const rb = pinchSummaryByRole[b];
      if (rank[ra.severity] !== rank[rb.severity]) return rank[ra.severity] - rank[rb.severity];
      return ra.survivingComfort.length - rb.survivingComfort.length;
    })[0];
  }, [pinchRole, pinchSummaryByRole]);

  const activePinch = pinchSummaryByRole[activePinchRole];

  const issues = useMemo(
    () =>
      lintBo5Series(
        visiblePlans,
        ourTeam,
        oppTeam,
        model,
        locale,
        activeOurLineup,
        activeOppLineup
      ),
    [visiblePlans, ourTeam, oppTeam, model, locale, activeOurLineup, activeOppLineup]
  );

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  // Track ALL game numbers where every champion is currently budgeted across active games (G1 only in Bo1)
  const usedInGameMap = useMemo(() => {
    const m = new Map<string, Set<number>>();
    const add = (champ: string | undefined, gn: number) => {
      if (!champ) return;
      let games = m.get(champ);
      if (!games) {
        games = new Set<number>();
        m.set(champ, games);
      }
      games.add(gn);
    };
    for (const gp of visiblePlans) {
      for (const r of ROLES) {
        add(gp.ourPicks[r], gp.gameNumber);
        add(gp.oppExpected[r], gp.gameNumber);
      }
    }
    return m;
  }, [visiblePlans]);

  const totalUniquePlanned = usedInGameMap.size;

  const seriesSummary = useMemo(() => {
    let filledOur = 0;
    let filledOpp = 0;
    for (const gp of plans) {
      for (const r of ROLES) {
        if (gp.ourPicks[r]) filledOur++;
        if (gp.oppExpected[r]) filledOpp++;
      }
    }
    const balancedGames = gameComps.filter((gc) => gc.pickCount === 5 && gc.isBalanced).length;
    const ourCliff = computeFearlessRoleCliff(activeOurLineup, plans);
    const ourShallowest = [...ourCliff].sort(
      (a, b) =>
        a.totalComfort - b.totalComfort ||
        (a.byGameRemaining[a.byGameRemaining.length - 1] ?? 0) -
          (b.byGameRemaining[b.byGameRemaining.length - 1] ?? 0)
    )[0];
    return {
      filledOur,
      filledOpp,
      balancedGames,
      ourShallowest,
    };
  }, [plans, gameComps, activeOurLineup]);

  // Compute Opponent & Our Fearless Pool Cliffs via shared brief-engine source of truth
  const enemyPoolCliff = useMemo(
    () => computeFearlessRoleCliff(activeOppLineup, plans),
    [activeOppLineup, plans]
  );
  const ourPoolCliff = useMemo(
    () => computeFearlessRoleCliff(activeOurLineup, plans),
    [activeOurLineup, plans]
  );

  const fearlessHeadlineCallout = useMemo(() => {
    const lateIdx = isBo3 ? 2 : 3;
    const tightestOpp = [...enemyPoolCliff].sort((a, b) => {
      if (a.totalComfort !== b.totalComfort) return a.totalComfort - b.totalComfort;
      const aLate = a.byGameRemaining[Math.min(lateIdx, Math.max(0, a.byGameRemaining.length - 1))] ?? 0;
      const bLate = b.byGameRemaining[Math.min(lateIdx, Math.max(0, b.byGameRemaining.length - 1))] ?? 0;
      return aLate - bLate;
    })[0];
    if (!tightestOpp) return null;
    const remLate =
      tightestOpp.byGameRemaining[Math.min(lateIdx, Math.max(0, tightestOpp.byGameRemaining.length - 1))] ??
      tightestOpp.totalComfort;
    const hitGame = isBo3
      ? Math.min(3, tightestOpp.cliffGame ?? 3)
      : tightestOpp.cliffGame ?? (remLate <= 3 ? 4 : 5);
    const hitIdx = Math.max(0, Math.min(tightestOpp.byGameRemaining.length - 1, hitGame - 1));
    // Align headline comfort counts with winning >=45% WR proven comfort (matching Role Pinch directive so "5 -> 1 ... 1 ban = 0" stays consistent!)
    const oppRolePool = activeOppLineup[tightestOpp.role]?.pool ?? [];
    const oppWinningComfort = oppRolePool.filter((p) => p.games >= 3 && p.raw_wr >= 0.45);
    const priorBurnedBeforeHit = new Set<string>();
    for (let gi = 0; gi < hitIdx; gi++) {
      for (const rr of ROLES) {
        if (plans[gi]?.ourPicks?.[rr]) priorBurnedBeforeHit.add(plans[gi].ourPicks[rr]!);
        if (plans[gi]?.oppExpected?.[rr]) priorBurnedBeforeHit.add(plans[gi].oppExpected[rr]!);
      }
    }
    const displayTotalComfort =
      oppWinningComfort.length > 0 ? oppWinningComfort.length : tightestOpp.totalComfort;
    const remAtHit =
      oppWinningComfort.length > 0
        ? oppWinningComfort.filter((p) => !priorBurnedBeforeHit.has(p.champion)).length
        : (tightestOpp.byGameRemaining[hitIdx] ?? remLate);
    const ourSameRolePl = activeOurLineup[tightestOpp.role];
    const oppPlannedInRole = new Set(
      plans.map((gp) => gp.oppExpected?.[tightestOpp.role]).filter((x): x is string => Boolean(x))
    );
    const ourPlannedInRole = plans
      .map((gp) => gp.ourPicks?.[tightestOpp.role])
      .filter((x): x is string => Boolean(x));
    const ourComfortSet = new Set(
      (ourSameRolePl?.pool ?? []).filter((p) => p.games >= 3 && p.raw_wr >= 0.45).map((p) => p.champion)
    );
    const ourPlannedComfort = ourPlannedInRole.find((ch) => ourComfortSet.has(ch));
    const ourAnchor = [...(ourSameRolePl?.pool ?? [])]
      .filter((p) => p.games >= 3 && p.raw_wr >= 0.45 && !oppPlannedInRole.has(p.champion))
      .sort((a, b) => b.raw_wr - a.raw_wr || b.games - a.games)[0];
    // Sync strictly with actual matrix SAVE badges (`cellAllocationTags`) so top banner NEVER contradicts matrix badges!
    const lateGames = isBo3 ? [3] : [5, 4];
    let taggedSaveChamp: string | null = null;
    for (const gn of lateGames) {
      const ch = plans[gn - 1]?.ourPicks?.[tightestOpp.role];
      if (ch && cellAllocationTags[gn]?.[tightestOpp.role]?.tag === "save_g45") {
        taggedSaveChamp = ch;
        break;
      }
    }
    const g1OurPick = plans[0]?.ourPicks?.[tightestOpp.role];
    const g3OurPick = plans[2]?.ourPicks?.[tightestOpp.role];
    const g4OurPick = plans[3]?.ourPicks?.[tightestOpp.role];
    const g5OurPick = plans[4]?.ourPicks?.[tightestOpp.role];
    const plannedLateComfort = isBo3
      ? g3OurPick && ourComfortSet.has(g3OurPick) && g3OurPick !== g1OurPick
        ? g3OurPick
        : null
      : g5OurPick && ourComfortSet.has(g5OurPick) && g5OurPick !== g1OurPick
        ? g5OurPick
        : g4OurPick && ourComfortSet.has(g4OurPick) && g4OurPick !== g1OurPick
          ? g4OurPick
          : null;
    const hasMatrixSaveBadge = Boolean(taggedSaveChamp);
    const savedInG45 = Boolean(taggedSaveChamp || plannedLateComfort);
    const saveChamp = taggedSaveChamp ?? plannedLateComfort ?? ourPlannedComfort ?? ourAnchor?.champion ?? null;
    return {
      oppPlayer: tightestOpp.playerName,
      role: tightestOpp.role,
      totalComfort: displayTotalComfort,
      remG4: remAtHit,
      hitGame,
      ourPlayer: ourSameRolePl?.player_name ?? roleLabel(tightestOpp.role, locale),
      saveChamp,
      savedInG45,
      hasMatrixSaveBadge,
    };
  }, [enemyPoolCliff, activeOurLineup, plans, cellAllocationTags, locale, isBo3]);

  const fearlessDirectivePinchByRole = useMemo(() => {
    const targetPinchGame = isBo3 ? 3 : 4;
    if (pinchSide === "opp" && safePinchGame === targetPinchGame && pinchBanCount === 3) {
      return pinchSummaryByRole;
    }
    return computeAllRolePinchSummary({
      team: oppTeam,
      lineup: activeOppLineup,
      plans,
      gameNumber: targetPinchGame,
      banCount: 3,
      model,
      locale,
    });
  }, [
    isBo3,
    pinchSide,
    safePinchGame,
    pinchBanCount,
    pinchSummaryByRole,
    oppTeam,
    activeOppLineup,
    plans,
    model,
    locale,
  ]);

  // Role-by-Role Remaining Tier-1 Meta Champions Cliff (`kkOma` Fearless rule: Games 1 -> 5)
  const metaRoleCliff = useMemo(() => {
    return ROLES.map((r) => {
      const tier1RoleChamps = Object.values(model.champions)
        .filter((c) => c.patch_presence >= 0.14 && (c.role_probs[r] ?? 0) >= 0.25)
        .map((c) => c.name);
      const totalMeta = tier1RoleChamps.length;
      const byGameRemaining = plans.map((_, idx) => {
        const burnedBefore = new Set<string>();
        for (let prev = 0; prev < idx; prev++) {
          for (const rr of ROLES) {
            if (plans[prev].ourPicks[rr]) burnedBefore.add(plans[prev].ourPicks[rr]!);
            if (plans[prev].oppExpected[rr]) burnedBefore.add(plans[prev].oppExpected[rr]!);
          }
        }
        return tier1RoleChamps.filter((cn) => !burnedBefore.has(cn)).length;
      });
      return { role: r, totalMeta, byGameRemaining };
    });
  }, [model.champions, plans]);

  const handleAutoFill = (
    strategy: "comfort_first" | "save_comfort_g45" | "optimal_hungarian"
  ) => {
    const mergeSelections = (nextPlans: Bo5GamePlan[]): Bo5GamePlan[] =>
      nextPlans.map((gp, idx) => ({
        ...gp,
        ourMapSide: plans[idx]?.ourMapSide,
        ourIsFirstPick: plans[idx]?.ourIsFirstPick,
      }));
    if (strategy === "optimal_hungarian") {
      const solved = solveOptimalBo5SpendSaveDeny({
        ourTeam,
        oppTeam,
        model,
        ourLineupOverride: activeOurLineup,
        oppLineupOverride: activeOppLineup,
        format,
        existingSelections: plans.map((gp) => ({
          ourMapSide: gp.ourMapSide,
          ourIsFirstPick: gp.ourIsFirstPick,
        })),
      });
      onChangePlans(mergeSelections(solved.plans));
      setActiveFillStrategy("optimal_hungarian");
      toast.success(
        `Optimal ${maxTeamSlots}-slot Hungarian Spend/Save/Deny solved (${solved.denyCount} early DENY · ${solved.savedG45Count} ${isBo3 ? "SAVE G3" : "SAVE G4–5"} · 0 conflicts)`
      );
      return;
    }
    const generated = autoFillBo5Series(
      strategy,
      ourTeam,
      oppTeam,
      model,
      activeOurLineup,
      activeOppLineup,
      format
    );
    onChangePlans(mergeSelections(generated));
    setActiveFillStrategy(strategy);
    toast.success(
      strategy === "comfort_first"
        ? `${formatTag} blueprint filled: Comfort First (0 Fearless conflicts)`
        : `${formatTag} blueprint filled: Comfort reserved for ${isBo3 ? "Game 3 Decider" : "Games 4–5"}`
    );
  };

  const toggleGameSelection = (gameIdx: number, kind: "side" | "order") => {
    const next = plans.map((gp, i) => {
      if (i !== gameIdx) return gp;
      const cur = resolveBo5GameSelection(gp);
      return {
        ...gp,
        ourMapSide: kind === "side" ? (cur.ourMapSide === "blue" ? "red" : "blue") : cur.ourMapSide,
        ourIsFirstPick: kind === "order" ? !cur.ourIsFirstPick : cur.ourIsFirstPick,
      };
    });
    onChangePlans(next);
  };

  const deepSeriesComparison = useMemo(
    () => computeMatchupDeepSeriesComparison(ourTeam, oppTeam, format),
    [ourTeam, oppTeam, format]
  );

  const mirrorPlayers = useMemo(
    () => findMirrorPlayers(activeOurLineup, activeOppLineup),
    [activeOurLineup, activeOppLineup]
  );

  const handleClear = () => {
    const prevPlans = plans.map((gp) => ({
      ...gp,
      ourPicks: { ...gp.ourPicks },
      oppExpected: { ...gp.oppExpected },
    }));
    const hadAny = prevPlans.some(
      (gp) => Object.keys(gp.ourPicks).length > 0 || Object.keys(gp.oppExpected).length > 0
    );
    const clearGameNums = (isBo3 ? [1, 2, 3] : [1, 2, 3, 4, 5]) as Array<1 | 2 | 3 | 4 | 5>;
    onChangePlans(
      clearGameNums.map((gn, idx) => ({
        gameNumber: gn,
        ourPicks: {},
        oppExpected: {},
        ...(plans[idx]?.ourMapSide ? { ourMapSide: plans[idx].ourMapSide } : {}),
        ...(plans[idx]?.ourIsFirstPick !== undefined
          ? { ourIsFirstPick: plans[idx].ourIsFirstPick }
          : {}),
        notes: "",
      }))
    );
    setEditingCell(null);
    setActiveFillStrategy(null);
    if (hadAny) {
      toast.info(`${numGames}-game ${formatTag} blueprint cleared`, {
        id: "bo5-clear",
        duration: 7000,
        action: {
          label: t(locale, "undo_btn"),
          onClick: () => onChangePlans(prevPlans),
        },
      });
    }
  };

  const setCellChamp = (gameIdx: number, side: "our" | "opp", role: Role, champ: string | undefined) => {
    const next = plans.map((gp, i) => {
      if (i !== gameIdx) return gp;
      const updated = {
        ...gp,
        ourPicks: { ...gp.ourPicks },
        oppExpected: { ...gp.oppExpected },
      };
      if (side === "our") {
        if (champ) updated.ourPicks[role] = champ;
        else delete updated.ourPicks[role];
      } else {
        if (champ) updated.oppExpected[role] = champ;
        else delete updated.oppExpected[role];
      }
      return updated;
    });
    onChangePlans(next);
    setActiveFillStrategy(null);
    setEditingCell(null);
    setPickerSearch("");
    toast.success(
      champ
        ? `Game ${gameIdx + 1} ${roleLabel(role, locale)} → ${champ} assigned`
        : `Game ${gameIdx + 1} ${roleLabel(role, locale)} cleared`,
      { id: "bo5-cell-update", duration: 1500 }
    );
  };

  const applyPackageToGame = (gameIdx: number, changes: Partial<Record<Role, string>>, title: string) => {
    const prevPlans = plans.map((gp) => ({
      ...gp,
      ourPicks: { ...gp.ourPicks },
      oppExpected: { ...gp.oppExpected },
    }));
    const next = plans.map((gp, i) => {
      if (i !== gameIdx) return gp;
      const updatedOur = { ...gp.ourPicks };
      for (const [r, ch] of Object.entries(changes) as Array<[Role, string]>) {
        if (ch) updatedOur[r] = ch;
      }
      return { ...gp, ourPicks: updatedOur };
    });
    onChangePlans(next);
    setActiveFillStrategy(null);
    toast.success(`Game ${gameIdx + 1} updated: ${title}`, {
      id: "bo5-pkg-apply",
      duration: 6000,
      action: {
        label: t(locale, "undo_btn"),
        onClick: () => onChangePlans(prevPlans),
      },
    });
  };

  // Multi-lane coordinated 2-4 slot comp packages: prioritize any game with Linter issues or comp warnings,
  // otherwise sync cleanly to the exact game the coach is inspecting (`safeInspectedIdx`).
  const targetPackageGameIdx = useMemo(() => {
    const firstIssue = issues.find((it) => it.gameNumber >= 1 && it.gameNumber <= numGames);
    if (firstIssue) return firstIssue.gameNumber - 1;
    const firstWarnIdx = gameComps.findIndex((gc) => gc.warnings.length > 0);
    if (firstWarnIdx >= 0) return firstWarnIdx;
    return safeInspectedIdx;
  }, [issues, gameComps, numGames, safeInspectedIdx]);

  const targetPackageHasProblems = useMemo(() => {
    const gameNum = targetPackageGameIdx + 1;
    const hasLintIssue = issues.some((it) => it.gameNumber === gameNum);
    const hasCompWarn = (gameComps[targetPackageGameIdx]?.warnings.length ?? 0) > 0;
    return hasLintIssue || hasCompWarn;
  }, [issues, gameComps, targetPackageGameIdx]);

  const protectedSaveRolesForTarget = useMemo(() => {
    const gp = plans[targetPackageGameIdx];
    if (!gp) return {} as Partial<Record<Role, string>>;
    const locked: Partial<Record<Role, string>> = {};
    const tags = cellAllocationTags[gp.gameNumber];
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      if (tags?.[r]?.tag !== "save_g45") continue;
      const cellHasIssue = issues.some(
        (it) => it.gameNumber === gp.gameNumber && it.role === r && it.champion === ch
      );
      if (!cellHasIssue) {
        locked[r] = ch;
      }
    }
    return locked;
  }, [plans, targetPackageGameIdx, cellAllocationTags, issues]);

  const bo5CoordinatedPackages = useMemo(() => {
    const effectivePkgIdx = isBo1 ? 0 : targetPackageGameIdx;
    const gp = visiblePlans[effectivePkgIdx];
    const targetBp = seriesBlueprint.games[effectivePkgIdx];
    if (!gp || !targetBp) return [];
    const burnedElsewhere = new Set<string>();
    const priorBurned = new Set<string>();
    visiblePlans.forEach((other, idx) => {
      if (idx < effectivePkgIdx) {
        for (const ch of Object.values(other.ourPicks)) if (ch) priorBurned.add(ch);
        for (const ch of Object.values(other.oppExpected)) if (ch) priorBurned.add(ch);
      }
      if (idx === effectivePkgIdx) {
        for (const ch of Object.values(other.oppExpected)) {
          if (ch) burnedElsewhere.add(ch);
        }
        return;
      }
      for (const ch of Object.values(other.ourPicks)) if (ch) burnedElsewhere.add(ch);
      for (const ch of Object.values(other.oppExpected)) if (ch) burnedElsewhere.add(ch);
    });
    // Avoid suggesting any high-ban-risk champion from opponent's predicted Phase-1 bans OR
    // historical Linter ban-risk thresholds (oppP1Bans >= 14% / banned vs us >= 24%) so applying
    // a suggested Multi-Lane Package NEVER triggers a self-inflicted Fearless Draft Linter warning!
    for (const oppBan of targetBp.oppPredictedBans ?? []) {
      if (oppBan.probabilityPct >= 10) {
        burnedElsewhere.add(oppBan.champion);
      }
    }
    const oppP1Bans = model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {};
    for (const [ch, rate] of Object.entries(oppP1Bans)) {
      if (rate >= 0.14) burnedElsewhere.add(ch);
    }
    const ourProtectMap = buildTeamProtectBanRiskMap(ourTeam, activeOurLineup);
    for (const [ch, rate] of ourProtectMap.entries()) {
      if (rate >= 0.24) burnedElsewhere.add(ch);
    }
    const oppPicks = Object.values(gp.oppExpected).filter((x): x is string => Boolean(x));
    const hasLockedSave = Object.keys(protectedSaveRolesForTarget).length > 0;
    const rawPackages = computeCoordinatedCompPackages({
      currentPicks: gp.ourPicks,
      oppPicks,
      ourLineup: activeOurLineup,
      unavailable: burnedElsewhere,
      lockedRoles: hasLockedSave ? protectedSaveRolesForTarget : undefined,
      model,
      locale,
    });
    const oppOverrides: Partial<Record<string, Role>> = {};
    for (const r of ROLES) {
      if (gp.oppExpected[r]) oppOverrides[gp.oppExpected[r]!] = r;
    }
    const curSyn = targetBp.fiveAxis.synergyAudit?.ours.score ?? 0;

    const baseGameIssues = issues.filter((it) => it.gameNumber === gp.gameNumber);
    const baseGameErrors = baseGameIssues.filter((it) => it.severity === "error").length;

    // Guarantee zero intra-game duplicate champion collisions, zero self-inflicted Linter warnings,
    // and attach transparent Win% + 5v5 Syn impact!
    const evaluated = rawPackages
      .filter((pkg) => {
        const merged = { ...gp.ourPicks, ...pkg.changes };
        const vals = Object.values(merged).filter((x): x is string => Boolean(x));
        if (new Set(vals).size !== vals.length) return false;
        const nextPlans = visiblePlans.map((p, idx) =>
          idx === effectivePkgIdx ? { ...p, ourPicks: merged } : p
        );
        const afterIssues = lintBo5Series(
          nextPlans,
          ourTeam,
          oppTeam,
          model,
          locale,
          activeOurLineup,
          activeOppLineup
        );
        const afterGameIssues = afterIssues.filter((it) => it.gameNumber === gp.gameNumber);
        const afterGameErrors = afterGameIssues.filter((it) => it.severity === "error").length;
        if (!targetPackageHasProblems) {
          // Never let an optional "Synergy Upgrade" introduce a new Linter error or warning!
          if (afterGameIssues.length > 0 || afterIssues.length > issues.length) return false;
        } else {
          // Fix packages must never worsen errors or increase issue count
          if (afterGameErrors > baseGameErrors || afterGameIssues.length > baseGameIssues.length) {
            return false;
          }
        }
        return true;
      })
      .map((pkg) => {
        const merged: Partial<Record<Role, string>> = { ...gp.ourPicks, ...pkg.changes };
        const ourPicks = ROLES.map((r) => merged[r]).filter((x): x is string => Boolean(x));
        const ourOverrides: Partial<Record<string, Role>> = {};
        for (const r of ROLES) {
          if (merged[r]) ourOverrides[merged[r]!] = r;
        }
        const edgeAfter = computeEloDeconfoundedDraftEdge({
          ourTeam,
          oppTeam,
          ourLineup: activeOurLineup,
          oppLineup: activeOppLineup,
          ourMapSide: targetBp.ourMapSide,
          ourIsFirstPick: targetBp.ourIsFirstPick,
          gameNumber: gp.gameNumber,
          ourPicks,
          oppPicks,
          ourRoleOverrides: ourOverrides,
          oppRoleOverrides: oppOverrides,
          burnedFearless: priorBurned,
          comfortSlider: 50,
          model,
          locale,
        });
        const newSynSide = evaluateCompSynergySide(ourPicks, oppPicks, model, locale, merged);
        const newSyn = newSynSide.score;
        const curSynWarnings = targetBp.fiveAxis.synergyAudit?.ours.warnings.length ?? 0;
        const newSynWarnings = newSynSide.warnings.length;
        const winDeltaPp = Number(((edgeAfter.projectedProb - targetBp.winProb) * 100).toFixed(1));
        const synDelta = Number((newSyn - curSyn).toFixed(1));
        return { pkg, winDeltaPp, curSyn, newSyn, synDelta, curSynWarnings, newSynWarnings };
      });

    // When the target game already has 0 Linter issues and 0 comp warnings, never push net Win%,
    // 5v5 Synergy downgrades, or new 5v5 comp warnings as "Upgrades"!
    const filtered = targetPackageHasProblems
      ? evaluated
      : evaluated.filter(
          (item) =>
            item.winDeltaPp >= 0 &&
            item.synDelta >= 0 &&
            item.newSynWarnings <= item.curSynWarnings &&
            (item.winDeltaPp >= 0.4 || item.synDelta >= 0.5)
        );
    filtered.sort(
      (a, b) =>
        b.winDeltaPp * 0.75 + b.synDelta * 1.1 - (a.winDeltaPp * 0.75 + a.synDelta * 1.1)
    );
    return filtered;
  }, [
    isBo1,
    visiblePlans,
    issues,
    targetPackageGameIdx,
    targetPackageHasProblems,
    protectedSaveRolesForTarget,
    activeOurLineup,
    activeOppLineup,
    ourTeam,
    oppTeam,
    model,
    locale,
    seriesBlueprint,
  ]);

  const handleLaunchGame = (gameNumber: number) => {
    const priorBurns: Array<{ champion: string; gameNumber: number; teamId: string; role?: Role }> = [];
    const seenBurn = new Set<string>();
    for (const gp of plans) {
      if (gp.gameNumber >= gameNumber) break;
      for (const r of ROLES) {
        const ourCh = gp.ourPicks[r];
        if (ourCh && !seenBurn.has(ourCh)) {
          seenBurn.add(ourCh);
          priorBurns.push({ champion: ourCh, gameNumber: gp.gameNumber, teamId: ourTeam.team_id, role: r });
        }
        const oppCh = gp.oppExpected[r];
        if (oppCh && !seenBurn.has(oppCh)) {
          seenBurn.add(oppCh);
          priorBurns.push({ champion: oppCh, gameNumber: gp.gameNumber, teamId: oppTeam.team_id, role: r });
        }
      }
    }
    const targetPlan = plans.find((gp) => gp.gameNumber === gameNumber);
    const sel = targetPlan
      ? resolveBo5GameSelection(targetPlan)
      : resolveBo5GameSelection({ gameNumber: gameNumber as 1 | 2 | 3 | 4 | 5 });
    onLaunchGameInCockpit(gameNumber, priorBurns, targetPlan?.ourPicks, sel);
  };

  const pickerCandidates = useMemo(() => {
    if (!editingCell) return [];
    const pl = (editingCell.side === "our" ? activeOurLineup : activeOppLineup)[editingCell.role];
    const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
    const q = pickerSearch.trim().toLowerCase();

    return Object.values(model.champions)
      .filter((c) => {
        if (q) return c.name.toLowerCase().includes(q);
        const pe = poolMap.get(c.name);
        const roleProb = c.role_probs[editingCell.role] ?? 0;
        const isRoleLegalPool = Boolean(
          pe &&
            (pe.games >= 3 ||
              (roleProb >= 0.25 && (pe.games >= 2 || c.patch_presence >= 0.03)))
        );
        return (
          isRoleLegalPool ||
          (roleProb >= 0.35 && c.pro_picks >= 5)
        );
      })
      .sort((a, b) => {
        const pa = poolMap.get(a.name)?.games ?? 0;
        const pb = poolMap.get(b.name)?.games ?? 0;
        const tierA = pa >= 3 ? 2 : pa > 0 ? 1 : 0;
        const tierB = pb >= 3 ? 2 : pb > 0 ? 1 : 0;
        if (tierA !== tierB) return tierB - tierA;
        if (tierA > 0 && pa !== pb) return pb - pa;
        if (Math.abs(b.patch_presence - a.patch_presence) > 1e-4) {
          return b.patch_presence - a.patch_presence;
        }
        return (b.role_probs[editingCell.role] ?? 0) - (a.role_probs[editingCell.role] ?? 0);
      })
      .slice(0, 24)
      .map((c) => ({
        champ: c,
        poolEntry: poolMap.get(c.name),
        usedGames: usedInGameMap.get(c.name),
      }));
  }, [editingCell, activeOurLineup, activeOppLineup, model, pickerSearch, usedInGameMap]);

  const headerSplashChamp =
    fearlessHeadlineCallout?.saveChamp ??
    plans[0]?.ourPicks.mid ??
    plans[0]?.ourPicks.top ??
    null;

  const displayUniquePlanned = isBo1
    ? new Set([
        ...Object.values(plans[0]?.ourPicks ?? {}).filter(Boolean),
        ...Object.values(plans[0]?.oppExpected ?? {}).filter(Boolean),
      ]).size
    : totalUniquePlanned;

  return (
    <div className="space-y-3">
      {/* Cloud9 Editorial Studio Series / Practice Header (Clean, Airy, Single-Row Controls) */}
      <div className="bento-card relative rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5 space-y-2.5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] rounded-t-2xl bg-[#0284C7]"
        />

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 min-w-0">
            <h1 className="font-broadcast text-[22px] sm:text-[26px] font-extrabold uppercase tracking-[-0.02em] text-[#0B0F17] leading-none">
              {practiceMode
                ? `${isBo3 ? "Bo3" : "Bo5"} Practice & Weekly Scrim Plan`
                : isBo1
                  ? "Bo1 Single-Game Blueprint"
                  : isBo3
                    ? "Bo3 Hard Fearless Series Plan"
                    : "Bo5 Hard Fearless Series Plan"}
            </h1>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-0.5 text-[11.5px]">
              <span className="rounded bg-[#E0F2FE] px-1.5 py-px font-mono text-[9px] font-extrabold uppercase tracking-wider text-[#0369A1]">
                YOU
              </span>
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
              <span className="font-semibold text-[#0B0F17]">{ourTeam.team_name}</span>
              <span className="text-[#94A3B8]">vs</span>
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
              <span className="font-semibold text-[#E11D48]">{oppTeam.team_name}</span>
            </div>
            {practiceMode && effectiveMatchFormat === "bo1" && (
              <span className="rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#B45309]">
                Bo1 active · simulating {isBo3 ? "Bo3" : "Bo5"} Hard Fearless depth
              </span>
            )}
            {!practiceMode && (
              <span className="rounded-full border border-[#E4E7EC] bg-[#F3F5F8] px-2.5 py-0.5 font-mono text-[10.5px] text-[#475467] tabular-nums">
                {`${t(locale, "unique_champions_budgeted")}: `}
                <strong className="text-[#0284C7] font-bold">
                  {displayUniquePlanned}/{maxTotalBudget}
                </strong>
              </span>
            )}
          </div>

          {/* Right Controls: Clean Strategy Segmented Control + Export Dropdown (zero button soup!) */}
          {!practiceMode && !isBo1 && (
            <div className="flex flex-wrap items-center gap-2">
              <div
                data-tour="plan-autofill"
                role="group"
                aria-label="Series fill strategy"
                className="scroll-mt-24 inline-flex flex-wrap items-center rounded-xl border border-[#E4E7EC] bg-[#F3F5F8] p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  aria-pressed={activeFillStrategy === "comfort_first"}
                  onClick={() => handleAutoFill("comfort_first")}
                  className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] cursor-pointer ${
                    activeFillStrategy === "comfort_first"
                      ? "bg-[#0B0F17] font-bold text-white shadow-xs"
                      : "font-semibold text-[#344054] hover:text-[#0B0F17]"
                  }`}
                >
                  <Sparkles
                    className={`h-3 w-3 ${
                      activeFillStrategy === "comfort_first" ? "text-[#38BDF8]" : "text-[#0284C7]"
                    }`}
                  />
                  <span>{t(locale, "autofill_comfort_first")}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={activeFillStrategy === "save_comfort_g45"}
                  onClick={() => handleAutoFill("save_comfort_g45")}
                  className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] cursor-pointer ${
                    activeFillStrategy === "save_comfort_g45"
                      ? "bg-[#0B0F17] font-bold text-white shadow-xs"
                      : "font-semibold text-[#344054] hover:text-[#0B0F17]"
                  }`}
                >
                  <RefreshCw
                    className={`h-3 w-3 ${
                      activeFillStrategy === "save_comfort_g45" ? "text-[#FBBF24]" : "text-[#D97706]"
                    }`}
                  />
                  <span>{isBo3 ? "Save Anchor for Game 3" : "Save for Games 4–5"}</span>
                  {activeFillStrategy === "save_comfort_g45" && !isBo3 && savedComfortStats.reservedTotal > 0 && (
                    <span className="rounded-full bg-white/15 px-1.5 py-px font-mono text-[9.5px] font-bold text-[#FBBF24] tabular-nums">
                      {savedComfortStats.savedCount}/{savedComfortStats.reservedTotal}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={activeFillStrategy === "optimal_hungarian"}
                  onClick={() => handleAutoFill("optimal_hungarian")}
                  title={`Exact ${maxTeamSlots}-slot Kuhn-Munkres (Hungarian) linear assignment balancing early DENY burns against ${isBo3 ? "Game 3 decider" : "Game 4–5"} comfort insurance.`}
                  className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] cursor-pointer ${
                    activeFillStrategy === "optimal_hungarian"
                      ? "bg-[#059669] font-bold text-white shadow-xs"
                      : "font-semibold text-[#047857] hover:bg-[#ECFDF5]"
                  }`}
                >
                  <Layers className="h-3 w-3" />
                  <span>Optimal Spend / Save / Deny</span>
                </button>
              </div>

              {/* Unified Export & Actions Dropdown */}
              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="plan-export-menu-btn"
                  aria-haspopup="menu"
                  aria-expanded={exportMenuOpen}
                  onClick={() => setExportMenuOpen((o) => !o)}
                  className="tactical-btn studio-tile inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11.5px] font-semibold text-[#0B0F17] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-[#0284C7]" />
                  <span>Export</span>
                  <ChevronDown
                    className={`h-3 w-3 text-[#667085] transition-transform duration-150 ${
                      exportMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {exportMenuOpen && (
                  <div
                    role="menu"
                    className="popover-enter origin-top-right absolute right-0 mt-1.5 z-40 w-56 rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-[0_18px_40px_-12px_rgba(11,15,23,0.2)] space-y-0.5"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="export-drift-dsl-btn"
                      onClick={() => {
                        setExportMenuOpen(false);
                        const dsl = formatBo5SeriesPlanDriftDsl({
                          ourTeam,
                          oppTeam,
                          plans,
                        });
                        const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, "");
                        downloadTextFile(dsl, `${slug}-${format}.drift`, "text/plain;charset=utf-8;");
                        toast.success("Exported .drift DSL — open in JetBrains IDE for live PSI linting & Alt+Enter fixes.", {
                          id: "bo5-drift-dsl",
                          duration: 2400,
                        });
                      }}
                      className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] font-semibold text-[#0B0F17] hover:bg-[#F3F5F8] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Code2 className="h-3.5 w-3.5 text-[#0284C7]" />
                        <span>Export .drift</span>
                      </span>
                      <span className="font-mono text-[9.5px] text-[#667085]">JetBrains IDE</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        const csv = formatBo5SeriesPlanCsv({
                          ourTeam,
                          oppTeam,
                          ourLineup: activeOurLineup,
                          oppLineup: activeOppLineup,
                          plans,
                          model,
                          locale,
                        });
                        const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, "");
                        downloadCsvFile(csv, `d-rift-${format}-${slug}.csv`);
                        toast.success(`${numGames}-game ${formatTag} Series Plan exported to CSV (Excel-ready).`, {
                          id: "bo5-csv",
                          duration: 2200,
                        });
                      }}
                      className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] font-semibold text-[#0B0F17] hover:bg-[#F3F5F8] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Download className="h-3.5 w-3.5 text-[#059669]" />
                        <span>{t(locale, "export_csv_btn")}</span>
                      </span>
                      <span className="font-mono text-[9.5px] text-[#667085]">Excel</span>
                    </button>
                    <div className="my-1 border-t border-[#E4E7EC]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        setShowOppRows((v) => !v);
                      }}
                      className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] font-medium text-[#344054] hover:bg-[#F3F5F8] cursor-pointer"
                    >
                      <span>{showOppRows ? "Hide Opp Expected" : "Show Opp Expected"}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handleClear();
                      }}
                      className="tactical-btn flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] font-medium text-[#E11D48] hover:bg-[#FFF1F2] cursor-pointer"
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      <span>{t(locale, "clear_series_plan")}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {practiceMode && onAddPracticeChamps && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="practice-header-paste-btn"
                onClick={() => setPastePoolsOpen(true)}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] shadow-[0_2px_8px_-2px_rgba(2,132,199,0.45)] cursor-pointer"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>Paste Pools</span>
              </button>
              {(practiceAdditions.length > 0 || skippedPracticeKeys.length > 0) && (
                <button
                  type="button"
                  data-testid="practice-reset-btn"
                  onClick={() => {
                    onClearPracticeChamps?.();
                    setSkippedPracticeKeys([]);
                    toast.info("Reset practice pool additions to official GRID baseline.", {
                      id: "practice-reset",
                      duration: 2000,
                    });
                  }}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-3 py-1.5 text-[11.5px] font-semibold text-[#344054] hover:border-[#CBD5E1] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Practice</span>
                </button>
              )}
            </div>
          )}

          {isBo1 && !practiceMode && (
            <div className="flex flex-wrap items-center gap-2">
              {onSwitchMatchFormat && (
                <button
                  type="button"
                  onClick={() => onSwitchMatchFormat("bo5")}
                  className="tactical-btn rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-3 py-1.5 text-[11.5px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
                >
                  Switch to Bo5 Fearless
                </button>
              )}
              <button
                type="button"
                data-testid="bo1-launch-draft-btn"
                onClick={() => handleLaunchGame(1)}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] shadow-[0_2px_8px_-2px_rgba(2,132,199,0.45)] cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Launch Bo1 Live Draft</span>
              </button>
            </div>
          )}
        </div>

        {/* Mirror-Player Cross-Era Roster Warning (F-20: e.g. 2025 vs 2026 transferred starter) */}
        {mirrorPlayers.length > 0 && (
          <div
            role="note"
            data-testid="mirror-player-warning"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-[11.5px] text-[#92400E]"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
            <span>
              <strong>Cross-Era Roster Overlap:</strong>{" "}
              {mirrorPlayers
                .map((m) => `${m.playerName} (${roleLabel(m.ourRole, locale)})`)
                .join(", ")}{" "}
              appears on both active rosters across different splits — swap a sub or compare same-split rosters for a live matchup.
            </span>
          </div>
        )}

        {/* Plain-Language Fearless Cliff Strategic Strip (clean editorial slate/amber — hidden in Bo1!) */}
        {!isBo1 && fearlessHeadlineCallout && (
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-3 py-2">
            <div data-testid="bo5-fearless-callout-text" className="flex items-start gap-2 min-w-0 flex-1">
              <Flame className="h-3.5 w-3.5 shrink-0 text-[#D97706] mt-0.5" />
              <div className="min-w-0 text-[12px] text-[#344054] leading-snug">
                {fearlessHeadlineCallout.totalComfort === 0 ? (
                  <>
                    <strong className="text-[#0B0F17]">
                      {fearlessHeadlineCallout.oppPlayer} ({roleLabel(fearlessHeadlineCallout.role, locale)})
                    </strong>{" "}
                    has 0 proven 3+ game picks in this dataset — prioritize flexible comfort comps.
                  </>
                ) : (
                  <>
                    <strong className="text-[#0B0F17]">
                      {possessive(fearlessHeadlineCallout.oppPlayer)} ({roleLabel(fearlessHeadlineCallout.role, locale)})
                    </strong>{" "}
                    {fearlessHeadlineCallout.remG4 < fearlessHeadlineCallout.totalComfort
                      ? `comfort thins by Game ${fearlessHeadlineCallout.hitGame} (${fearlessHeadlineCallout.totalComfort} → ${fearlessHeadlineCallout.remG4} left by G${fearlessHeadlineCallout.hitGame}).`
                      : `comfort pool is already shallow (${fearlessHeadlineCallout.totalComfort} proven ${fearlessHeadlineCallout.totalComfort === 1 ? "pick" : "picks"} entering G${fearlessHeadlineCallout.hitGame}).`}
                    {fearlessHeadlineCallout.saveChamp && (() => {
                      const earlySpentIdx = plans
                        .slice(0, isBo3 ? 2 : 3)
                        .findIndex((gp) => gp.ourPicks[fearlessHeadlineCallout.role] === fearlessHeadlineCallout.saveChamp);
                      return (
                      <>
                        {" "}
                        {fearlessHeadlineCallout.savedInG45 ? (
                          <>
                            Our <strong className="text-[#0B0F17]">{fearlessHeadlineCallout.ourPlayer}</strong>:{" "}
                            <strong className="text-[#047857]">{fearlessHeadlineCallout.saveChamp}</strong>{" "}
                            {fearlessHeadlineCallout.hasMatrixSaveBadge ? "saved (SAVE) for" : "planned for"}{" "}
                            {isBo3 ? "Game 3" : "G4–5"}
                            {activeFillStrategy === "save_comfort_g45" && !isBo3 && savedComfortStats.reservedTotal > 0
                              ? ` (${savedComfortStats.savedCount}/${savedComfortStats.reservedTotal} top-2 saved)`
                              : ""}
                            .
                          </>
                        ) : earlySpentIdx >= 0 ? (
                          <>
                            Our <strong className="text-[#0B0F17]">{fearlessHeadlineCallout.ourPlayer}</strong> spends{" "}
                            <strong className="text-[#B45309]">{fearlessHeadlineCallout.saveChamp}</strong> in G{earlySpentIdx + 1} — consider saving for {isBo3 ? "Game 3" : "G4–5"}.
                          </>
                        ) : (
                          <>
                            Consider holding <strong className="text-[#B45309]">{fearlessHeadlineCallout.saveChamp}</strong> for our <strong className="text-[#0B0F17]">{fearlessHeadlineCallout.ourPlayer}</strong> in {isBo3 ? "Game 3" : "G4–5"}.
                          </>
                        )}
                      </>
                      );
                    })()}
                  </>
                )}{" "}
                <span className="ml-1.5 font-mono text-[10.5px] tabular-nums text-[#667085]">
                  · {formatRolePinchDirective(fearlessDirectivePinchByRole[fearlessHeadlineCallout.role], locale)}
                </span>
              </div>
            </div>

            <button
              type="button"
              data-testid="bo5-exec-strip"
              onClick={() => setBo5View("sim")}
              title="Open 2,000-series Pool Erosion curve & 4-Champion Scrim Prescription"
              className="tactical-btn inline-flex w-full lg:w-auto flex-wrap items-center justify-center gap-1.5 rounded-lg border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer shrink-0 tabular-nums"
            >
              <Activity className="h-3 w-3 text-[#0284C7]" />
              <span>
                {isBo3 ? "G1→G3" : "G1→G5"} Pool {monteCarloErosion.games[0]?.totalComfortMedian ?? 0}→
                {monteCarloErosion.games[isBo3 ? 2 : 4]?.totalComfortMedian ?? 0}
              </span>
              {topThinIceRole && (
                <span className="text-[#BE123C]">
                  · {isBo3 ? "G3" : "G4–5"} Risk: {topThinIceRole.playerName} {Math.round(topThinIceRole.thinPickRiskPct)}% thin
                </span>
              )}
              <span className="text-[#047857]">
                · 4 Scrims −{scrimPrescription.totalTeamRiskReductionPp.toFixed(1)}pp
              </span>
              <ArrowDown className="h-3 w-3 text-[#0284C7]" />
            </button>
          </div>
        )}
      </div>

      {/* Bo1 Single-Game Focused Info Banner */}
      {isBo1 && !practiceMode && (
        <div
          data-testid="bo1-single-game-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-2 text-[12px] text-[#0369A1]"
        >
          <span>
            <strong>Best-of-1 Single Game:</strong> All {Object.keys(model.champions).length} champions are open with zero Fearless carryover. Edit Game 1 picks/side below, inspect Predicted Phase-1 Bans &amp; 5-Axis Comp Audit, or launch directly into Live Draft.
          </span>
          {onSwitchMatchFormat && (
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onSwitchMatchFormat("bo3")}
                className="rounded-lg border border-[#BAE6FD] bg-white px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
              >
                Bo3 Fearless
              </button>
              <button
                type="button"
                onClick={() => onSwitchMatchFormat("bo5")}
                className="rounded-lg border border-[#BAE6FD] bg-white px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
              >
                Bo5 Fearless
              </button>
            </div>
          )}
        </div>
      )}

      {/* Top-Level Bo3/Bo5 Sub-View Switcher (hidden in Bo1 & standalone Practice mode!) */}
      {!isBo1 && !practiceMode && (
      <div
        role="tablist"
        aria-label={isBo3 ? "Bo3 Series Planner views" : "Bo5 Series Planner views"}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-1.5"
      >
        <div className="inline-flex flex-wrap items-center gap-1">
          {(() => {
            const pinchAlertCount = Object.values(pinchSummaryByRole).filter(
              (r) => r.severity !== "safe"
            ).length;
            return (
              [
                ["budget", `Series Budget (G1–${numGames})`, `${plans.length * 5} slots`],
                [
                  "pinch",
                  "Role Pinch & Pool Cliff",
                  pinchAlertCount > 0 ? `${pinchAlertCount} strained` : "5 roles",
                ],
                ["sim", "Pool Erosion & Scrim Plan", "2,000 sims"],
              ] as const
            );
          })().map(([id, label, badge]) => {
            const active = bo5View === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`bo5-tab-${id}`}
                onClick={() => setBo5View(id)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer ${
                  active
                    ? "bg-[#0B0F17] text-white shadow-xs"
                    : "text-[#475467] hover:bg-[#F3F5F8] hover:text-[#0B0F17]"
                }`}
              >
                <span>{label}</span>
                <span
                  className={`rounded-md px-1.5 py-px font-mono text-[9.5px] font-bold tabular-nums ${
                    active
                      ? "bg-white/20 text-white"
                      : "bg-[#F3F5F8] border border-[#E4E7EC] text-[#344054]"
                  }`}
                >
                  {badge}
                </span>
              </button>
            );
          })}
        </div>
        <span className="hidden md:inline text-[11px] text-[#667085]">
          Sticky Fearless Linter &amp; Series Summary stay live on the right across all views
        </span>
      </div>
      )}

      {/* Main 2-Column Bento Layout: Active Bo5 View + Sticky Live Fearless Linter */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 min-w-0">
        {/* Left 8 Cols: Active Bo5 Sub-View */}
        <div className="xl:col-span-8 space-y-4 min-w-0">
          {bo5View === "budget" && (
          <div className="bento-card rounded-2xl p-3 sm:p-3.5 max-w-full overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-[15px] font-bold text-[#0F172A]">
                    {ourTeam.team_name} — {numGames}-Game Lane Budget
                  </h2>
                  <span className="rounded-md border border-[#3B82F6]/35 bg-[#2563EB]/12 px-1.5 py-px font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                    Our Side: {ourTag}
                  </span>
                </div>
                <p className="text-[11.5px] text-[#64748B]">
                  Click any cell to swap, or click <strong className="text-[#0F172A]">Blue/Red</strong> &amp; <strong className="text-[#0F172A]">1st/2nd</strong> to toggle {ourTag}&apos;s side ·{" "}
                  <span className="font-mono text-[10.5px]">
                    <strong className="text-[#B45309]">DENY</strong> = steals opp signature (≥55% WR) ·{" "}
                    <strong className="text-[#6D28D9]">SAVE</strong> = top winning anchor held for {isBo3 ? "G3" : "G4–5"}
                  </span>
                </p>
              </div>
              <span className="lg:hidden font-mono text-[10px] font-semibold text-[#64748B]">
                Swipe → {isBo3 ? "Game 3" : "Games 3–5"}
              </span>
            </div>

            <div className={isBo1 ? "min-w-0" : isBo3 ? "min-w-[540px] lg:min-w-[480px]" : "min-w-[740px] lg:min-w-[660px]"}>
              {/* Compact Single-Row Column Headers (Game 1..N) */}
              <div
                className={`grid mb-1.5 ${
                  isBo1
                    ? "gap-2 grid-cols-[136px_minmax(0,1fr)]"
                    : isBo3
                      ? "gap-1.5 grid-cols-[118px_repeat(3,minmax(0,1fr))]"
                      : "gap-1 grid-cols-[96px_repeat(5,minmax(0,1fr))]"
                }`}
              >
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] self-end pb-1">
                  Lane / Starter
                </div>
                {visiblePlans.map((gp, gi) => {
                  const gc = gameComps[gi];
                  const gbp = seriesBlueprint.games[gi];
                  const isInspected = safeInspectedIdx === gi;
                  const reachPct = Math.round((seriesBlueprint.outcomeProbs.reachProbs[gi] ?? 1) * 100);
                  const winPct = gbp ? Math.round(gbp.winProb * 100) : null;
                  const sel = resolveBo5GameSelection(gp);
                  const ourCell = getSideOrderMatrixCell(ourTeam, sel.ourMapSide, sel.ourIsFirstPick);
                  const oppCell = getSideOrderMatrixCell(
                    oppTeam,
                    sel.ourMapSide === "blue" ? "red" : "blue",
                    !sel.ourIsFirstPick
                  );
                  const ourWrNote =
                    ourCell.wrPct !== null
                      ? `${ourCell.wrPct}% (${ourCell.wins}-${ourCell.losses})`
                      : "0 games";
                  const oppWrNote =
                    oppCell.wrPct !== null
                      ? `${oppCell.wrPct}% (${oppCell.wins}-${oppCell.losses})`
                      : "0 games";
                  const selTooltip = `Game ${gp.gameNumber} First Selection: ${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)} · ${ourTeam.team_name} ${ourWrNote} vs ${oppTeam.team_name} ${formatBo5SelectionShort(sel.ourMapSide === "blue" ? "red" : "blue", !sel.ourIsFirstPick)} ${oppWrNote}. Click B/R or FP/SP independently.`;
                  const isDecider = gi === numGames - 1;
                  const stageEdgeCls = isDecider
                    ? "border-t-2 border-t-[#FB7185] shadow-[0_-4px_18px_-8px_rgba(244,63,94,0.45)]"
                    : gi === 3
                      ? "border-t-2 border-t-[#F59E0B]"
                      : gi === 2
                        ? "border-t-2 border-t-[#A78BFA]"
                        : "border-t-2 border-t-[#38BDF8]/70";
                  return (
                    <div
                      key={gp.gameNumber}
                      onClick={() => setInspectedGameIdx(gi)}
                      className={`studio-tile min-w-0 overflow-hidden flex flex-col gap-1 rounded-xl px-1.5 py-1.5 cursor-pointer transition-all ${stageEdgeCls} ${
                        isInspected ? "ring-1 ring-[#38BDF8]/70 bg-[#38BDF8]/[0.06]" : ""
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        <span className="inline-flex items-center gap-1 font-broadcast text-[13px] font-bold uppercase tracking-wide text-white leading-none shrink-0">
                          <span>G{gp.gameNumber}</span>
                          {winPct !== null && (
                            <span
                              title={`Projected ${ourTeam.team_name} Game ${gp.gameNumber} Win% (${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)} · ${reachPct}% chance series reaches Game ${gp.gameNumber})`}
                              className={`rounded px-1 py-px font-mono text-[8.5px] font-bold tabular-nums ${
                                winPct >= 52
                                  ? "bg-[#10B981]/20 text-[#6EE7B7]"
                                  : winPct <= 48
                                    ? "bg-[#F43F5E]/20 text-[#FDA4AF]"
                                    : "bg-white/[0.1] text-[#E2E8F0]"
                              }`}
                            >
                              {ourTag} {winPct}%
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleLaunchGame(gp.gameNumber);
                          }}
                          title={`Open Game ${gp.gameNumber} in Live Draft (${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)}) with Games 1–${gp.gameNumber - 1} auto-burned`}
                          className="tactical-btn inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 rounded-full border border-[#38BDF8]/55 bg-[#38BDF8]/22 px-1.5 py-0.5 text-[9px] font-bold text-white hover:bg-[#38BDF8] hover:text-[#05070B] cursor-pointer"
                        >
                          <Play className="h-2.5 w-2.5 fill-current shrink-0" />
                          <span>Draft</span>
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div
                          className="inline-flex items-center gap-0.5 shrink-0"
                          title={selTooltip}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            data-testid={`bo5-g${gp.gameNumber}-side-btn`}
                            aria-label={`Game ${gp.gameNumber} map side: ${sel.ourMapSide === "blue" ? "Blue" : "Red"} (click to switch)`}
                            onClick={() => toggleGameSelection(gi, "side")}
                            className={`rounded font-mono font-extrabold uppercase cursor-pointer transition-colors ${
                              isBo3 ? "px-1.5 py-px text-[8.5px]" : "px-1 py-px text-[8px]"
                            } ${
                              sel.ourMapSide === "blue"
                                ? "bg-[#2563EB]/30 text-[#93C5FD] border border-[#3B82F6]/50 hover:bg-[#2563EB]/50"
                                : "bg-[#DC2626]/30 text-[#FCA5A5] border border-[#EF4444]/50 hover:bg-[#DC2626]/50"
                            }`}
                          >
                            {sel.ourMapSide === "blue" ? "Blue" : "Red"}
                          </button>
                          <button
                            type="button"
                            data-testid={`bo5-g${gp.gameNumber}-order-btn`}
                            aria-label={`Game ${gp.gameNumber} pick order: ${sel.ourIsFirstPick ? "1st Pick" : "2nd Pick"} (click to switch)`}
                            onClick={() => toggleGameSelection(gi, "order")}
                            className={`rounded font-mono font-extrabold uppercase cursor-pointer transition-colors ${
                              isBo3 ? "px-1.5 py-px text-[8.5px]" : "px-1 py-px text-[8px]"
                            } ${
                              sel.ourIsFirstPick
                                ? "bg-[#0E1014] text-white border border-[#0E1014] hover:opacity-90"
                                : "bg-[#EEF0F4] text-[#334155] border border-[#CBD5E1] hover:bg-[#E2E8F0]"
                            }`}
                          >
                            {isBo3
                              ? sel.ourIsFirstPick
                                ? "1st Pick"
                                : "2nd Pick"
                              : sel.ourIsFirstPick
                                ? "1st"
                                : "2nd"}
                          </button>
                        </div>
                        {gc && gc.ready ? (
                          <div className="flex items-center gap-0.5 min-w-0">
                            <span
                              title={gc.fullLabel}
                              className={`shrink-0 rounded bg-white/[0.06] px-1 py-px font-mono font-semibold text-[#E2E8F0] ${
                                isBo3 ? "text-[8.5px]" : "text-[7.5px]"
                              }`}
                            >
                              {!isBo3
                                ? gc.shortLabel
                                    .replace("Hard Dive", "Dive")
                                    .replace("5v5 Scale", "Scale")
                                    .replace("1-3-1 Split", "Split")
                                    .replace("Poke Siege", "Poke")
                                    .replace("2v2 Skirmish", "Skirm")
                                    .replace("Pick / Catch", "Pick")
                                    .replace("Snowball", "Tempo")
                                : gc.shortLabel}
                            </span>
                            {gc.warnings.length > 0 ? (
                              <span
                                title={gc.warnings.map((w) => w.label).join(" · ")}
                                className="inline-flex items-center gap-0.5 shrink-0 rounded border border-amber-400/40 bg-amber-500/15 px-1 py-px font-mono text-[7.5px] font-bold text-amber-200"
                              >
                                <ShieldAlert className="h-2.5 w-2.5 shrink-0" />
                                <span>{gc.warnings.length}</span>
                              </span>
                            ) : (
                              <span
                                title="Frontline, engage & damage balanced"
                                className="shrink-0 rounded border border-[#10B981]/35 bg-[#10B981]/14 px-1 py-px font-mono text-[7.5px] font-bold text-[#6EE7B7]"
                              >
                                OK
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="truncate font-mono text-[8.5px] text-[#94A3B8] tabular-nums">
                            {ourCell.wrPct !== null ? `${ourCell.wrPct}%` : "—"}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 5 Compact Lane Rows (ALL 5 Lanes fit above the fold on 1440×900!) */}
              <div className="space-y-1">
                {ROLES.map((r) => {
                  const ourPl = activeOurLineup[r];
                  const oppPl = activeOppLineup[r];
                  return (
                    <div
                      key={r}
                      data-testid="bo5-lane-row"
                      className={`grid items-stretch ${
                        isBo1
                          ? "gap-2 grid-cols-[136px_minmax(0,1fr)]"
                          : isBo3
                            ? "gap-1.5 grid-cols-[118px_repeat(3,minmax(0,1fr))]"
                            : "gap-1 grid-cols-[96px_repeat(5,minmax(0,1fr))]"
                      }`}
                    >
                      {/* Lane Label */}
                      <div className={`studio-tile rounded-xl py-1 flex flex-col justify-center ${isBo1 || isBo3 ? "px-2.5" : "px-2"}`}>
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#38BDF8]">
                            {roleLabel(r, locale)}
                          </span>
                          <span
                            title={`${ourPl?.comfort_count_ge3 ?? 0} proven 3+ game comfort champions`}
                            className="font-mono text-[9.5px] text-[#94A3B8]"
                          >
                            {ourPl?.comfort_count_ge3 ?? 0} pool
                          </span>
                        </div>
                        <span className="truncate text-[12.5px] font-bold text-white leading-tight">
                          {ourPl?.player_name ?? "—"}
                        </span>
                      </div>

                      {/* Game 1..N Cells */}
                      {visiblePlans.map((gp, gi) => {
                        const chOur = gp.ourPicks[r];
                        const chOpp = gp.oppExpected[r];
                        const cellIssue = issues.find(
                          (is) =>
                            is.gameNumber === gp.gameNumber &&
                            (is.side ?? "our") === "our" &&
                            is.role === r &&
                            is.champion === chOur
                        );
                        const oppCellIssue = issues.find(
                          (is) =>
                            is.gameNumber === gp.gameNumber &&
                            is.side === "opp" &&
                            is.role === r &&
                            is.champion === chOpp
                        );
                        const allocTag = cellAllocationTags[gp.gameNumber]?.[r];
                        const isEditingOur =
                          editingCell?.gameIdx === gi &&
                          editingCell.side === "our" &&
                          editingCell.role === r;
                        const isEditingOpp =
                          editingCell?.gameIdx === gi &&
                          editingCell.side === "opp" &&
                          editingCell.role === r;

                        const ourCellPoolHit = chOur
                          ? ourPl?.pool.find((p) => p.champion === chOur)
                          : undefined;
                        const ourCellPresPct = chOur
                          ? Math.round((model.champions[chOur]?.patch_presence ?? 0) * 100)
                          : 0;
                        const isSpecialTag = Boolean(allocTag && allocTag.tag !== "spend");
                        const cellWrPct = ourCellPoolHit ? Math.round(ourCellPoolHit.raw_wr * 100) : null;

                        return (
                          <div key={gp.gameNumber} className="flex flex-col gap-0.5">
                            {/* Our Pick Slot */}
                            <button
                              type="button"
                              title={allocTag?.rationale}
                              onClick={() => {
                                setEditingCell({ gameIdx: gi, side: "our", role: r });
                                setPickerSearch("");
                              }}
                              className={`tactical-btn flex items-center gap-1.5 rounded-xl border px-2 py-1 text-left cursor-pointer ${
                                isEditingOur
                                  ? "border-[#38BDF8] bg-[#38BDF8]/18 shadow-[0_0_20px_-6px_rgba(56,189,248,0.6)]"
                                  : cellIssue?.severity === "error"
                                    ? "border-[#F43F5E]/70 bg-[#F43F5E]/14"
                                    : cellIssue?.severity === "warning"
                                      ? "border-amber-400/55 bg-amber-500/[0.1]"
                                      : "border-white/[0.09] bg-white/[0.04] hover:border-[#38BDF8]/45 hover:bg-white/[0.08]"
                              }`}
                            >
                              {chOur ? (
                                <>
                                  <ChampAvatar
                                    name={chOur}
                                    ddKey={model.champions[chOur]?.dd_key}
                                    size="xs"
                                    className="!h-6 !w-6 shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <div className="truncate text-[11.5px] font-semibold text-white leading-tight">
                                        {chOur}
                                      </div>
                                      {cellIssue?.severity === "warning" ? (
                                        <span
                                          title={cellIssue.detail}
                                          className="shrink-0 rounded px-1 py-px font-mono text-[7.5px] font-bold uppercase tracking-tight bg-amber-500/25 text-amber-200"
                                        >
                                          BAN?
                                        </span>
                                      ) : !cellIssue && isSpecialTag && allocTag ? (
                                        <span
                                          className={`shrink-0 rounded px-1 py-px font-mono text-[7.5px] font-bold uppercase tracking-tight ${
                                            allocTag.tag === "deny"
                                              ? "bg-amber-500/22 text-amber-200"
                                              : "bg-[#A78BFA]/25 text-[#DDD6FE]"
                                          }`}
                                        >
                                          {allocTag.tag === "deny" ? "DENY" : "SAVE"}
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="flex items-center gap-1 mt-0.5 font-mono text-[8.5px] tabular-nums">
                                      {cellIssue?.severity === "error" ? (
                                        <span className="truncate font-bold text-[#FB7185]">
                                          Conflict!
                                        </span>
                                      ) : ourCellPoolHit && cellWrPct !== null ? (
                                        <span
                                          className={`truncate ${
                                            cellWrPct >= 55
                                              ? "text-[#6EE7B7]"
                                              : cellWrPct < 45 && ourCellPoolHit.games >= 3
                                                ? "text-amber-300"
                                                : "text-[#94A3B8]"
                                          }`}
                                        >
                                          {ourCellPoolHit.wins}W–{ourCellPoolHit.games - ourCellPoolHit.wins}L · {cellWrPct}%
                                        </span>
                                      ) : (
                                        <span className="truncate text-[#94A3B8]">
                                          {ourCellPresPct}% P+B
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </>
                              ) : (
                                <span className="w-full text-center font-mono text-[10px] text-[#64748B]">
                                  + {roleLabel(r, locale)}
                                </span>
                              )}
                            </button>

                            {/* Optional Opponent Expected Pick Slot */}
                            {showOppRows && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCell({ gameIdx: gi, side: "opp", role: r });
                                  setPickerSearch("");
                                }}
                                className={`tactical-btn flex items-center gap-1.5 rounded-xl border px-2 py-0.5 text-left cursor-pointer ${
                                  isEditingOpp
                                    ? "border-[#F43F5E] bg-[#F43F5E]/15"
                                    : oppCellIssue?.severity === "error"
                                      ? "border-[#F43F5E]/75 bg-[#F43F5E]/14"
                                      : "border-white/[0.06] bg-white/[0.02] hover:border-white/20"
                                }`}
                              >
                                {chOpp ? (
                                  <>
                                    <ChampAvatar
                                      name={chOpp}
                                      ddKey={model.champions[chOpp]?.dd_key}
                                      size="xs"
                                      className="!w-4 !h-4"
                                    />
                                    <span
                                      className={`truncate font-mono text-[10px] ${
                                        oppCellIssue?.severity === "error"
                                          ? "font-bold text-[#FB7185]"
                                          : "text-[#94A3B8]"
                                      }`}
                                    >
                                      {oppCellIssue?.severity === "error" ? `! ${chOpp}` : `vs ${chOpp}`}
                                    </span>
                                  </>
                                ) : (
                                  <span className="truncate font-mono text-[9.5px] text-[#64748B]">
                                    vs {oppPl?.player_name ?? "Opp"}
                                  </span>
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Inline Champion Picker Drawer when a Cell is Selected */}
            {editingCell && (
              <StageReveal
                transitionKey={`${editingCell.gameIdx}-${editingCell.side}-${editingCell.role}`}
                className="mt-5 rounded-2xl border border-[#38BDF8]/45 bg-[#080E1B] p-4 shadow-[0_12px_36px_-12px_rgba(56,189,248,0.45)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="font-mono text-[11.5px] font-semibold text-[#7DD3FC]">
                    {editingCell.side === "our" ? ourTeam.team_name : oppTeam.team_name} ·{" "}
                    {t(locale, "game_label")} {editingCell.gameIdx + 1} · {roleLabel(editingCell.role, locale)}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
                      <input
                        id="bo5-cell-champion-filter"
                        name="bo5-cell-champion-filter"
                        type="text"
                        aria-label="Filter champion"
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder="Filter champion..."
                        className="rounded-full border border-white/12 bg-black/45 pl-8 pr-3 py-1 text-[12px] text-white focus:border-[#38BDF8] focus:outline-none"
                        autoFocus
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCellChamp(editingCell.gameIdx, editingCell.side, editingCell.role, undefined)
                      }
                      className="rounded-full border border-white/12 px-3 py-1 font-mono text-[10.5px] text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      aria-label="Close"
                      onClick={() => setEditingCell(null)}
                      className="rounded-full border border-white/12 p-1 text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="drawer-scroll grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-[210px] overflow-y-auto pr-1">
                  {pickerCandidates.map(({ champ, poolEntry, usedGames }) => {
                    const otherGames = usedGames
                      ? Array.from(usedGames)
                          .filter((g) => g !== editingCell.gameIdx + 1)
                          .sort((a, b) => a - b)
                      : [];
                    const isUsedElsewhere = otherGames.length > 0;
                    const firstOtherGame = otherGames[0];
                    return (
                      <button
                        key={champ.name}
                        type="button"
                        onClick={() =>
                          setCellChamp(editingCell.gameIdx, editingCell.side, editingCell.role, champ.name)
                        }
                        className={`tactical-btn flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left cursor-pointer ${
                          isUsedElsewhere
                            ? "border-[#F43F5E]/35 bg-[#F43F5E]/[0.07] opacity-60 hover:opacity-100"
                            : "border-white/[0.09] bg-white/[0.04] hover:border-[#38BDF8]/55 hover:bg-white/[0.09]"
                        }`}
                      >
                        <ChampAvatar
                          name={champ.name}
                          ddKey={champ.dd_key}
                          size="xs"
                          burnedGame={isUsedElsewhere ? firstOtherGame : undefined}
                          locale={locale}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-semibold text-white">
                            {champ.name}
                          </div>
                          <div
                            title={
                              poolEntry
                                ? `${poolEntry.wins}W–${poolEntry.games - poolEntry.wins}L (${poolEntry.games} ${poolEntry.games === 1 ? "game" : "games"})`
                                : `Active patch Pick + Ban presence: ${Math.round(champ.patch_presence * 100)}% (${Math.round(champ.patch_pick_rate * 100)}% pick · ${Math.round(champ.patch_ban_rate * 100)}% ban)`
                            }
                            className="font-mono text-[9.5px] text-[#94A3B8]"
                          >
                            {poolEntry
                              ? `${poolEntry.games} ${poolEntry.games === 1 ? "game" : "games"} · ${Math.round(poolEntry.raw_wr * 100)}%`
                              : `${Math.round(champ.patch_presence * 100)}% P+B`}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </StageReveal>
            )}
          </div>
          )}

          {/* Editorial "Who Runs Out First?" Interactive Target Priority Dumbbell + Counter-Play Pivot */}
          {bo5View === "budget" && !isBo1 && !practiceMode && targetDumbbellReport && (
            <TargetPriorityDumbbellCard
              ourTeam={ourTeam}
              oppTeam={oppTeam}
              report={targetDumbbellReport}
              balancedGames={seriesSummary.balancedGames}
              totalGames={numGames}
              linterErrorCount={errorCount}
              model={model}
              locale={locale}
              onInspectPinchRole={(role) => {
                setPinchSide("opp");
                setPinchRole(role);
                setBo5View("pinch");
              }}
            />
          )}

          {/* NEW: Interactive Per-Game Comp Story, Predicted Phase-1 Bans (6), Series Odds & Plan-B Pivot */}
          {bo5View === "budget" && inspectedGameBp && (
            <section
              data-testid="series-game-blueprint-panel"
              className="bento-card rounded-2xl p-4 space-y-3.5"
            >
              {/* Top Bar: Series Win% + Exact Scoreline Odds (or Bo1 Game-1 Win%) */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] pb-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div className="inline-flex items-center gap-1.5">
                    <Target className="h-4 w-4 text-[#38BDF8] shrink-0" />
                    <h3 className="font-display text-[14.5px] font-bold text-white">
                      {isBo1
                        ? "Bo1 Game 1 Deep-Dive — Bans, 5-Axis Comp & Plan-B"
                        : `${formatTag} Series Odds & Game ${inspectedGameBp.gameNumber} Deep-Dive`}
                    </h3>
                  </div>
                  <span
                    title={`Projected probability of ${ourTeam.team_name} winning ${isBo1 ? "this Bo1 game" : `this ${formatTag} series across all possible scorelines`}`}
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-bold tabular-nums ${
                      (isBo1 ? inspectedGameBp.winProb : seriesBlueprint.outcomeProbs.seriesWinProb) >= 0.5
                        ? "border border-[#10B981]/40 bg-[#10B981]/15 text-[#6EE7B7]"
                        : "border border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FDA4AF]"
                    }`}
                  >
                    {ourTag} {formatTag} Win:{" "}
                    {((isBo1 ? inspectedGameBp.winProb : seriesBlueprint.outcomeProbs.seriesWinProb) * 100).toFixed(1)}%
                  </span>
                  {!isBo1 && (
                    <span
                      title={`Expected average series length (${seriesBlueprint.outcomeProbs.expectedGames.toFixed(2)} games) weighted across all scorelines`}
                      className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1] tabular-nums"
                    >
                      Avg Length: {seriesBlueprint.outcomeProbs.expectedGames.toFixed(1)} games
                    </span>
                  )}
                </div>

                {/* Exact Markov Series Scorelines (Bo3/Bo5 only) */}
                {!isBo1 && (
                  <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] tabular-nums">
                    {seriesBlueprint.outcomeProbs.scoreLines.map((sl, slIdx) => (
                      <span
                        key={sl.score}
                        className={`rounded-md border px-1.5 py-0.5 ${
                          sl.side === "ours"
                            ? "border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]"
                            : "border-[#F43F5E]/25 bg-[#F43F5E]/10 text-[#FDA4AF]"
                        }`}
                      >
                        {sl.score}: <strong>{scorelinePcts[slIdx] ?? Math.round(sl.prob * 100)}%</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Game Selector Strip (G1..G3 or G1..G5 — single pill in Bo1) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div role="tablist" aria-label="Inspect planned game" className="inline-flex flex-wrap items-center gap-1">
                    {(isBo1 ? seriesBlueprint.games.slice(0, 1) : seriesBlueprint.games).map((gb, idx) => {
                      const active = idx === safeInspectedIdx;
                      const hasBanThreat = gb.oppPredictedBans.some((b) => Boolean(b.threatensPlannedRole));
                      const reachPct = Math.round((seriesBlueprint.outcomeProbs.reachProbs[idx] ?? 1) * 100);
                      return (
                        <button
                          key={`inspect-g-${gb.gameNumber}`}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-testid={`series-blueprint-tab-g${gb.gameNumber}`}
                          onClick={() => setInspectedGameIdx(idx)}
                          className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold cursor-pointer tabular-nums ${
                            active
                              ? "border-[#38BDF8] bg-[#38BDF8]/18 text-white"
                              : "border-white/10 bg-white/[0.03] text-[#94A3B8] hover:border-white/25 hover:text-white"
                          }`}
                        >
                          <span
                            title={`${ourTag} on ${gb.ourMapSide === "blue" ? "Blue" : "Red"} Side`}
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              gb.ourMapSide === "blue" ? "bg-[#3B82F6]" : "bg-[#EF4444]"
                            }`}
                          />
                          <span>Game {gb.gameNumber}</span>
                          <span
                            title={`Projected ${ourTeam.team_name} Game ${gb.gameNumber} win probability (${Math.round(gb.winProb * 100)}%)`}
                            className={`rounded px-1 py-px text-[9.5px] font-bold ${
                              gb.winProb >= 0.52
                                ? "bg-[#10B981]/20 text-[#6EE7B7]"
                                : gb.winProb <= 0.48
                                  ? "bg-[#F43F5E]/20 text-[#FDA4AF]"
                                  : "bg-white/10 text-[#CBD5E1]"
                            }`}
                          >
                            {ourTag} {Math.round(gb.winProb * 100)}%
                          </span>
                          {idx >= (isBo3 ? 2 : 3) && (
                            <span
                              title={`${reachPct}% probability the series reaches Game ${gb.gameNumber}`}
                              className="text-[9px] text-[#94A3B8]"
                            >
                              {reachPct}% reach
                            </span>
                          )}
                          {hasBanThreat && (
                            <span
                              title="Ban risk: one of our planned picks is in opponent's predicted Phase-1 bans"
                              aria-label="Ban risk warning"
                              className="h-2 w-2 rounded-full bg-amber-400"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[#94A3B8] tabular-nums">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-bold ${
                        inspectedGameBp.ourMapSide === "blue"
                          ? "border-[#3B82F6]/40 bg-[#2563EB]/15 text-[#93C5FD]"
                          : "border-[#EF4444]/40 bg-[#DC2626]/15 text-[#FCA5A5]"
                      }`}
                    >
                      <span>
                        {ourTag}: {inspectedGameBp.ourMapSide === "blue" ? "Blue" : "Red"} ·{" "}
                        {inspectedGameBp.ourIsFirstPick ? "1st Pick" : "2nd Pick"}
                      </span>
                    </span>
                    <span
                      title="Hard Fearless: prior games' picked champions are locked out for both teams; bans reset each game."
                      className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5"
                    >
                      {inspectedGameBp.priorBurnedCount} picks burned (bans reset)
                    </span>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                        inspectedGameBp.netDraftEdgePct >= 0
                          ? "border-[#10B981]/30 bg-[#10B981]/12 text-[#6EE7B7]"
                          : "border-[#F43F5E]/30 bg-[#F43F5E]/12 text-[#FDA4AF]"
                      }`}
                    >
                      Draft Δ {inspectedGameBp.netDraftEdgePct >= 0 ? "+" : ""}
                      {inspectedGameBp.netDraftEdgePct.toFixed(1)}
                      <Pp />
                    </span>
                  </div>
                </div>

                {/* Transparent Win% Driver Strip (Pregame Base + Draft Delta breakdown so every Win% is immediately auditable!) */}
                {(() => {
                  const pg = inspectedGameBp.pregameBreakdown;
                  const fp = inspectedGameBp.factorsPct;
                  const fmtSigned = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}pp`;
                  const preDrivers: Array<{ label: string; val: number }> = [
                    { label: "Elo", val: pg.eloDeltaPct ?? 0 },
                    { label: inspectedGameBp.ourMapSide === "blue" ? "Blue Side" : "Red Side", val: pg.sideDeltaPct ?? 0 },
                    { label: "Form", val: pg.formDeltaPct ?? 0 },
                    ...(Math.abs(pg.orderDeltaPct ?? 0) >= 0.1
                      ? [{ label: inspectedGameBp.ourIsFirstPick ? "1st Pick" : "2nd Pick", val: pg.orderDeltaPct ?? 0 }]
                      : []),
                  ].filter((d) => Math.abs(d.val) >= 0.1);
                  const draftDrivers: Array<{ label: string; val: number }> = [
                    { label: "Comp & Tempo", val: fp.compStructure ?? 0 },
                    { label: "Comfort", val: fp.comfortForm ?? 0 },
                    { label: "Duo Synergy", val: fp.duoSynergy ?? 0 },
                    { label: "Lane Matchup", val: (fp.laneCounter ?? 0) + (fp.laneGd14 ?? 0) },
                    { label: "Fearless Pool", val: fp.fearlessPoolHealth ?? 0 },
                    { label: "Comp Guard", val: fp.structuralGuard ?? 0 },
                  ]
                    .filter((d) => Math.abs(d.val) >= 0.2)
                    .sort((a, b) => Math.abs(b.val) - Math.abs(a.val))
                    .slice(0, 3);
                  return (
                    <div
                      data-testid="series-win-driver-strip"
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 font-mono text-[10px] tabular-nums text-[#CBD5E1]"
                    >
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span className="text-[#94A3B8]">
                          Pregame Base <strong className="text-white">{(inspectedGameBp.baselineProb * 100).toFixed(1)}%</strong>:
                        </span>
                        {preDrivers.map((d) => (
                          <span
                            key={`pre-${d.label}`}
                            className={`rounded px-1 py-px font-semibold ${
                              d.val >= 0 ? "bg-[#10B981]/14 text-[#6EE7B7]" : "bg-[#F43F5E]/14 text-[#FDA4AF]"
                            }`}
                          >
                            {d.label} {fmtSigned(d.val)}
                          </span>
                        ))}
                      </span>
                      <span className="text-[#64748B] hidden sm:inline">→</span>
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span className="text-[#94A3B8]">
                          Draft Impact{" "}
                          <strong className={inspectedGameBp.netDraftEdgePct >= 0 ? "text-[#6EE7B7]" : "text-[#FDA4AF]"}>
                            {fmtSigned(inspectedGameBp.netDraftEdgePct)}
                          </strong>
                          :
                        </span>
                        {draftDrivers.length > 0 ? (
                          draftDrivers.map((d) => (
                            <span
                              key={`drf-${d.label}`}
                              className={`rounded px-1 py-px font-semibold ${
                                d.val >= 0 ? "bg-[#10B981]/14 text-[#6EE7B7]" : "bg-[#F43F5E]/14 text-[#FDA4AF]"
                              }`}
                            >
                              {d.label} {fmtSigned(d.val)}
                            </span>
                          ))
                        ) : (
                          <span className="text-[#94A3B8]">Even draft</span>
                        )}
                      </span>
                    </div>
                  );
                })()}
              </div>

              {/* 3-Column Deep Tactical Card: Predicted 6 Bans | 5v5 Comp Story & 5-Axis | Enemy Threat & Plan-B Pivot */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                {/* Col 1 (4 cols): Predicted Phase-1 Bans (Our 3 + Opp 3) */}
                <div className="lg:col-span-4 rounded-xl border border-white/[0.08] bg-black/30 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                      <Ban className="h-3 w-3 text-[#FB7185]" />
                      <span>Predicted Phase-1 Bans (G{inspectedGameBp.gameNumber})</span>
                    </span>
                    <span
                      title="2026 chronological out-of-sample Phase-1 Ban Top-5 accuracy (64.45%)"
                      className="font-mono text-[9px] text-[#64748B] whitespace-nowrap shrink-0"
                    >
                      V4.6 · 64.5%
                    </span>
                  </div>

                  {/* Our 3 Target Bans */}
                  <div className="space-y-1">
                    <div className="font-mono text-[9.5px] font-semibold uppercase tracking-wide text-[#7DD3FC]">
                      Our 3 Target Bans vs {oppTeam.team_name}
                    </div>
                    <div className="space-y-1">
                      {inspectedGameBp.ourPredictedBans.map((b) => (
                        <div
                          key={`our-ban-${b.champion}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-1"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ChampAvatar
                              name={b.champion}
                              ddKey={model.champions[b.champion]?.dd_key}
                              size="xs"
                              banned
                              className="!h-5 !w-5"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[11.5px] font-bold text-white leading-tight">
                                {b.champion}
                              </div>
                              <div className="text-[9.5px] text-[#94A3B8] leading-snug">
                                {b.reason}
                              </div>
                            </div>
                          </div>
                          {b.sourceTag === "pinch" || b.sourceTag === "choke" ? (
                            <span
                              title={
                                b.sourceTag === "pinch"
                                  ? "Hard Fearless Role Pinch target (rule-based pool pressure, not a raw softmax %)"
                                  : "Hard Fearless Class Choke target (rule-based class scarcity, not a raw softmax %)"
                              }
                              className="shrink-0 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/30 px-1.5 py-px font-mono text-[9.5px] font-bold uppercase tracking-wide text-[#7DD3FC]"
                            >
                              {b.sourceTag === "pinch" ? "Pinch" : "Choke"}
                            </span>
                          ) : (
                            <span
                              title={`V4.6 single-turn Ban-1 probability (${b.probabilityPct}% share across all open champions)`}
                              className="shrink-0 font-mono text-[10px] font-semibold text-[#7DD3FC] tabular-nums"
                            >
                              {b.probabilityPct}% B1
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Opp's 3 Predicted Bans vs Us */}
                  <div className="space-y-1 pt-1 border-t border-white/[0.07]">
                    <div className="font-mono text-[9.5px] font-semibold uppercase tracking-wide text-[#FDA4AF]">
                      {possessive(oppTeam.team_name)} 3 Likely Bans vs Us
                    </div>
                    <div className="space-y-1">
                      {inspectedGameBp.oppPredictedBans.map((b) => (
                        <div
                          key={`opp-ban-${b.champion}`}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 ${
                            b.threatensPlannedRole
                              ? "border-amber-400/45 bg-amber-500/[0.1]"
                              : "border-white/[0.07] bg-white/[0.03]"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ChampAvatar
                              name={b.champion}
                              ddKey={model.champions[b.champion]?.dd_key}
                              size="xs"
                              banned
                              className="!h-5 !w-5"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="truncate text-[11.5px] font-bold text-white leading-tight">
                                  {b.champion}
                                </span>
                                {b.threatensPlannedRole && (
                                  <span className="shrink-0 rounded bg-amber-400/25 px-1 py-px font-mono text-[8.5px] font-bold text-amber-200">
                                    Hits our {roleLabel(b.threatensPlannedRole, locale)}!
                                  </span>
                                )}
                              </div>
                              <div className="text-[9.5px] text-[#94A3B8] leading-snug">
                                {b.reason}
                              </div>
                            </div>
                          </div>
                          {b.sourceTag === "pinch" || b.sourceTag === "choke" ? (
                            <span
                              title={
                                b.sourceTag === "pinch"
                                  ? "Hard Fearless Role Pinch target (rule-based pool pressure, not a raw softmax %)"
                                  : "Hard Fearless Class Choke target (rule-based class scarcity, not a raw softmax %)"
                              }
                              className="shrink-0 rounded bg-[#F43F5E]/18 border border-[#F43F5E]/35 px-1.5 py-px font-mono text-[9.5px] font-bold uppercase tracking-wide text-[#FDA4AF]"
                            >
                              {b.sourceTag === "pinch" ? "Pinch" : "Choke"}
                            </span>
                          ) : (
                            <span
                              title={`V4.6 single-turn Ban-1 probability (${b.probabilityPct}% share across all open champions)`}
                              className="shrink-0 font-mono text-[10px] font-semibold text-[#FDA4AF] tabular-nums"
                            >
                              {b.probabilityPct}% B1
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Col 2 (5 cols): 5v5 Comp Story, Win Condition Clash & 5-Axis Metrics */}
                <div className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-black/30 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                      <Sparkles className="h-3 w-3 text-[#A78BFA]" />
                      <span>Comp Story &amp; Win Condition</span>
                    </span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                        inspectedGameBp.clockOwner === "ours"
                          ? "bg-[#10B981]/18 text-[#6EE7B7]"
                          : inspectedGameBp.clockOwner === "opp"
                            ? "bg-[#F43F5E]/18 text-[#FDA4AF]"
                            : "bg-white/10 text-[#CBD5E1]"
                      }`}
                    >
                      {inspectedGameBp.clockOwner === "ours"
                        ? "Late Clock: Ours"
                        : inspectedGameBp.clockOwner === "opp"
                          ? "Late Clock: Opp"
                          : "Even Scaling Clock"}
                    </span>
                  </div>

                  {(() => {
                    const ourIsBlue = inspectedGameBp.ourMapSide === "blue";
                    const ourSideWord = ourIsBlue ? "Blue" : "Red";
                    const oppSideWord = ourIsBlue ? "Red" : "Blue";
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${
                            ourIsBlue
                              ? "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#E0F2FE]"
                              : "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FECDD3]"
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              ourIsBlue ? "bg-[#3B82F6]" : "bg-[#EF4444]"
                            }`}
                          />
                          <span>
                            <strong className="font-mono text-[10px] mr-1">
                              {ourTag} ({ourSideWord}):
                            </strong>
                            {inspectedGameBp.ourIdentity.label} ({inspectedGameBp.ourIdentity.spikeWindow})
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="text-[#64748B] font-mono text-[10px]">vs</span>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${
                              ourIsBlue
                                ? "border-[#F43F5E]/35 bg-[#F43F5E]/12 text-[#FECDD3]"
                                : "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#E0F2FE]"
                            }`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                ourIsBlue ? "bg-[#EF4444]" : "bg-[#3B82F6]"
                              }`}
                            />
                            <span>
                              <strong className="font-mono text-[10px] mr-1">
                                {oppTag} ({oppSideWord}):
                              </strong>
                              {inspectedGameBp.oppIdentity.label}
                            </span>
                          </span>
                        </span>
                      </div>
                    );
                  })()}

                  <div className="space-y-1">
                    <p className="text-[12px] font-semibold text-white leading-snug">
                      {inspectedGameBp.winCondHeadline}
                    </p>
                    <p className="text-[11px] text-[#CBD5E1] leading-snug">
                      {inspectedGameBp.clashPlan}
                    </p>
                  </div>

                  {/* Compact 5-Axis + Synergy + Combat Snapshot */}
                  {inspectedGameBp.fiveAxis.ready && (
                    <div className="space-y-1.5 pt-1 border-t border-white/[0.07]">
                      <div className="flex items-center justify-between gap-2 font-mono text-[9px] text-[#94A3B8]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-[#6EE7B7]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                            Left: {ourTag} ({inspectedGameBp.ourMapSide === "blue" ? "Blue" : "Red"})
                          </span>
                          <span className="text-[#64748B]">vs</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#FDA4AF]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#F43F5E]" />
                            Right: {oppTag} ({inspectedGameBp.ourMapSide === "blue" ? "Red" : "Blue"})
                          </span>
                        </span>
                        <span className="text-[8.5px] uppercase tracking-wide text-[#64748B]">
                          0–10 Scale
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 font-mono text-[9.5px] tabular-nums">
                        {inspectedGameBp.fiveAxis.axes.map((ax) => (
                          <div
                            key={ax.key}
                            className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-1.5 py-1 text-center"
                          >
                            <div className="truncate text-[8.5px] uppercase text-[#94A3B8]">
                              {ax.key === "prio"
                                ? "Prio"
                                : ax.key === "frontline"
                                  ? "Front"
                                  : ax.key === "engage"
                                    ? "Engage"
                                    : ax.key === "range"
                                      ? "Range"
                                      : "Scale"}
                            </div>
                            <div className="mt-0.5 font-bold">
                              <span
                                className={
                                  ax.winner === "ours"
                                    ? "text-[#6EE7B7]"
                                    : ax.winner === "opp"
                                      ? "text-[#94A3B8]"
                                      : "text-white"
                                }
                              >
                                {ax.ourScore.toFixed(1)}
                              </span>
                              <span className="text-[#64748B] mx-0.5 text-[8px]">vs</span>
                              <span
                                className={
                                  ax.winner === "opp" ? "text-[#FDA4AF]" : "text-[#94A3B8]"
                                }
                              >
                                {ax.oppScore.toFixed(1)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
                        {inspectedGameBp.fiveAxis.synergyAudit?.ready && (
                          <span className="rounded bg-[#10B981]/14 border border-[#10B981]/30 px-1.5 py-0.5 text-[#6EE7B7]">
                            5v5 Syn {inspectedGameBp.fiveAxis.synergyAudit.ours.score.toFixed(1)} vs{" "}
                            {inspectedGameBp.fiveAxis.synergyAudit.opp.score.toFixed(1)}
                          </span>
                        )}
                        {inspectedGameBp.fiveAxis.combatMatrix && (
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[#CBD5E1]">
                            Peel {inspectedGameBp.fiveAxis.combatMatrix.ourPeel.toFixed(1)} vs{" "}
                            {inspectedGameBp.fiveAxis.combatMatrix.oppPeel.toFixed(1)}
                          </span>
                        )}
                        {inspectedGameBp.fiveAxis.executionDifficulty.ours === "high" && (
                          <span
                            title="Tight execution margin — low peel/frontline or high-mechanic carry requirement"
                            className="rounded border border-amber-400/35 bg-amber-500/12 px-1.5 py-0.5 text-amber-200"
                          >
                            High Execution
                          </span>
                        )}
                      </div>

                      {inspectedGameBp.fiveAxis.synergyAudit?.ours.highlights &&
                        inspectedGameBp.fiveAxis.synergyAudit.ours.highlights.length > 0 && (() => {
                          // Deduplicate overlapping synergy chips (e.g. "Ball Delivery: J4 + Orianna" vs "5v5 Wombo: J4 → Orianna")
                          const rawHl = inspectedGameBp.fiveAxis.synergyAudit!.ours.highlights;
                          const seenPairs = new Set<string>();
                          const deduped: string[] = [];
                          for (const hl of rawHl) {
                            const normPair = hl
                              .replace(/^[^:]+:\s*/i, "")
                              .replace(/\s*(?:→|\+|enables\s+\w+\s+\w+)\s*/gi, "|")
                              .toLowerCase()
                              .split("|")
                              .map((s) => s.trim())
                              .filter(Boolean)
                              .sort()
                              .join("|");
                            const isGenericDive = /enables team dive/i.test(hl) && rawHl.some((o) => o !== hl && /5v5 Wombo:/i.test(o));
                            if (isGenericDive) continue;
                            if (normPair && seenPairs.has(normPair)) continue;
                            if (normPair) seenPairs.add(normPair);
                            deduped.push(hl);
                          }
                          return (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {deduped.slice(0, 3).map((hl) => (
                                <span
                                  key={hl}
                                  className="rounded-md border border-[#38BDF8]/25 bg-[#38BDF8]/[0.08] px-1.5 py-0.5 text-[10px] text-[#BAE6FD]"
                                >
                                  ✦ {hl}
                                </span>
                              ))}
                            </div>
                          );
                        })()}
                    </div>
                  )}
                </div>

                {/* Col 3 (3 cols): Enemy Threat Watch & Plan-B Ban Contingency */}
                <div className="lg:col-span-3 rounded-xl border border-white/[0.08] bg-black/30 p-3 flex flex-col justify-between gap-2.5">
                  <div className="space-y-2.5">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
                      <ShieldAlert className="h-3 w-3 text-amber-300" />
                      <span>Enemy Watch &amp; Plan B</span>
                    </span>

                    {inspectedGameBp.enemyTopThreat && (
                      <div className="rounded-lg border border-[#F43F5E]/25 bg-[#F43F5E]/[0.06] p-2 space-y-1">
                        <div className="font-mono text-[9px] font-bold uppercase text-[#FDA4AF]">
                          Key {oppTeam.team_name} Threat
                        </div>
                        <div className="flex items-center gap-2">
                          <ChampAvatar
                            name={inspectedGameBp.enemyTopThreat.champion}
                            ddKey={model.champions[inspectedGameBp.enemyTopThreat.champion]?.dd_key}
                            size="xs"
                            className="!h-6 !w-6"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[11.5px] font-bold text-white leading-tight">
                              {inspectedGameBp.enemyTopThreat.champion}
                            </div>
                            <div className="font-mono text-[9.5px] text-[#CBD5E1] leading-snug">
                              {inspectedGameBp.enemyTopThreat.playerName} ({roleLabel(inspectedGameBp.enemyTopThreat.role, locale)})
                              {inspectedGameBp.enemyTopThreat.games > 0
                                ? ` · ${inspectedGameBp.enemyTopThreat.games} ${inspectedGameBp.enemyTopThreat.games === 1 ? "game" : "games"} (${inspectedGameBp.enemyTopThreat.wrPct}%)`
                                : " · Meta"}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {inspectedGameBp.contingencyPivot ? (
                      <div className="rounded-lg border border-amber-400/35 bg-amber-500/[0.08] p-2 space-y-1.5">
                        <div className="font-mono text-[9px] font-bold uppercase text-amber-300">
                          If {inspectedGameBp.contingencyPivot.threatenedChamp} Banned / Stolen
                        </div>
                        <p className="text-[10px] text-[#E2E8F0] leading-snug">
                          {inspectedGameBp.contingencyPivot.reason}
                        </p>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <ChampAvatar
                            name={inspectedGameBp.contingencyPivot.backupChamp}
                            ddKey={model.champions[inspectedGameBp.contingencyPivot.backupChamp]?.dd_key}
                            size="xs"
                            className="!h-5 !w-5"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[11px] font-bold text-[#6EE7B7] leading-tight">
                              Pivot → {inspectedGameBp.contingencyPivot.backupChamp}
                            </div>
                            <div className="text-[9.5px] text-[#CBD5E1] leading-snug">
                              {inspectedGameBp.contingencyPivot.backupReason}
                            </div>
                          </div>
                        </div>
                        {inspectedGameBp.contingencyPivot.pairedSwap && (
                          <div className="flex items-center gap-1.5 pt-1 border-t border-amber-400/20">
                            <ChampAvatar
                              name={inspectedGameBp.contingencyPivot.pairedSwap.toChamp}
                              ddKey={model.champions[inspectedGameBp.contingencyPivot.pairedSwap.toChamp]?.dd_key}
                              size="xs"
                              className="!h-5 !w-5"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[10.5px] font-bold text-[#7DD3FC] leading-tight">
                                + Rebalance {roleLabel(inspectedGameBp.contingencyPivot.pairedSwap.role, locale)} →{" "}
                                {inspectedGameBp.contingencyPivot.pairedSwap.toChamp}
                              </div>
                              <div className="text-[9.5px] text-[#CBD5E1] leading-snug">
                                {inspectedGameBp.contingencyPivot.pairedSwap.reason}
                              </div>
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const pv = inspectedGameBp.contingencyPivot!;
                            if (pv.pairedSwap) {
                              applyPackageToGame(
                                safeInspectedIdx,
                                {
                                  [pv.role]: pv.backupChamp,
                                  [pv.pairedSwap.role]: pv.pairedSwap.toChamp,
                                },
                                `${roleLabel(pv.role, locale)} → ${pv.backupChamp} + ${roleLabel(pv.pairedSwap.role, locale)} → ${pv.pairedSwap.toChamp}`
                              );
                            } else {
                              setCellChamp(safeInspectedIdx, "our", pv.role, pv.backupChamp);
                            }
                          }}
                          className="tactical-btn w-full inline-flex items-center justify-center gap-1 rounded-lg bg-amber-400/20 border border-amber-300/45 px-2 py-1 font-mono text-[10px] font-bold text-amber-100 hover:bg-amber-400/35 cursor-pointer"
                        >
                          <span>
                            {inspectedGameBp.contingencyPivot.pairedSwap
                              ? `Swap ${roleLabel(inspectedGameBp.contingencyPivot.role, locale)} → ${inspectedGameBp.contingencyPivot.backupChamp} + ${roleLabel(inspectedGameBp.contingencyPivot.pairedSwap.role, locale)} → ${inspectedGameBp.contingencyPivot.pairedSwap.toChamp}`
                              : `Swap ${roleLabel(inspectedGameBp.contingencyPivot.role, locale)} → ${inspectedGameBp.contingencyPivot.backupChamp}`}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/[0.07] p-2 text-[10.5px] text-[#6EE7B7]">
                        Low ban-conflict risk — none of our planned Game {inspectedGameBp.gameNumber} picks sit in{" "}
                        {possessive(oppTeam.team_name)} top Phase-1 ban sheet.
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleLaunchGame(inspectedGameBp.gameNumber)}
                    className="tactical-btn w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#38BDF8]/45 bg-[#38BDF8]/16 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#38BDF8] hover:text-[#05070B] cursor-pointer"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    <span>Launch Game {inspectedGameBp.gameNumber} Live</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Paket 2 + Package C: 2,000-Series Pool Erosion (G1->G5) + Weekly 4-Champ Scrim Rx */}
          {bo5View === "sim" && (
          <div
            className="bento-card rounded-[28px] p-6 space-y-5"
            data-testid="bo5-monte-carlo-scrim-section"
            data-mc-runtime={mcWorkerActive ? "worker" : "sync"}
          >
            {/* Part A: Monte Carlo Pool Erosion Curve (G1 -> G5) + Dynamic Elo Reach Probs */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-[#38BDF8]" />
                    <h2 className="font-display text-[17px] font-bold text-white">
                      Series Pool Erosion (G1 → G{numGames})
                    </h2>
                    <span
                      title="Deterministic Mulberry32 Monte Carlo Web Worker engine"
                      className="rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#7DD3FC] tabular-nums"
                    >
                      {monteCarloErosion.simulations.toLocaleString("en-US")} Series · {mcWorkerActive ? "Live Worker" : "Seeded"}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
                    Simulates 2,000 Hard Fearless {formatTag} series to forecast {possessive(ourTeam.team_name)} remaining 3+ game played champions (all WR; median + 10th–90th percentile band) and Thin-Pick Risk (forced onto &lt;5 pro-game picks).
                  </p>
                </div>

                {/* Dynamic Series Reach Probs */}
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                  {isBo3 ? (
                    <>
                      <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                        Reach G3 <strong className="text-[#7DD3FC]">{((seriesBlueprint.outcomeProbs.reachProbs[2] ?? 0.5) * 100).toFixed(1)}%</strong>
                      </span>
                      <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                        Bo3 Win <strong className="text-[#6EE7B7]">{(seriesBlueprint.outcomeProbs.seriesWinProb * 100).toFixed(1)}%</strong>
                      </span>
                      <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#94A3B8]">
                        Avg <strong className="text-white">{seriesBlueprint.outcomeProbs.expectedGames.toFixed(1)} games</strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                        Reach G4 <strong className="text-white">{((seriesBlueprint.outcomeProbs.reachProbs[3] ?? monteCarloErosion.reach.reachProbs[3]) * 100).toFixed(1)}%</strong>
                      </span>
                      <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                        Reach G5 <strong className="text-[#7DD3FC]">{((seriesBlueprint.outcomeProbs.reachProbs[4] ?? monteCarloErosion.reach.reachProbs[4]) * 100).toFixed(1)}%</strong>
                      </span>
                      <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#94A3B8]">
                        E[G] <strong className="text-white">{seriesBlueprint.outcomeProbs.expectedGames.toFixed(2)}</strong>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Clean SVG Curve: Total Team Remaining Comfort (Median + P10-P90 Shaded Band) */}
              {(() => {
                const visibleGames = isBo3
                  ? monteCarloErosion.games.slice(0, 3)
                  : monteCarloErosion.games;
                const W = 620;
                const H = 172;
                const padL = 38;
                const padR = 26;
                const padT = 18;
                const padB = 34;
                const plotW = W - padL - padR;
                const plotH = H - padT - padB;
                const maxVal = Math.max(
                  10,
                  ...visibleGames.map((g) => g.totalComfortP90)
                );
                const xDenom = Math.max(1, visibleGames.length - 1);
                const xFor = (i: number) => padL + (i / xDenom) * plotW;
                const yFor = (v: number) => padT + plotH - (v / maxVal) * plotH;

                const medPts = visibleGames.map((g, i) => `${xFor(i).toFixed(1)},${yFor(g.totalComfortMedian).toFixed(1)}`);
                const upperPts = visibleGames.map((g, i) => `${xFor(i).toFixed(1)},${yFor(g.totalComfortP90).toFixed(1)}`);
                const lowerPts = [...visibleGames]
                  .reverse()
                  .map((g, revIdx) => {
                    const i = xDenom - revIdx;
                    return `${xFor(i).toFixed(1)},${yFor(g.totalComfortP10).toFixed(1)}`;
                  });
                const bandPolygon = [...upperPts, ...lowerPts].join(" ");
                const yTicks = [0, Math.round(maxVal / 2), maxVal];

                return (
                  <div className="obsidian-stage rounded-2xl border border-white/[0.08] !bg-[#080C14] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2 font-mono text-[10.5px]">
                      <span className="text-[#94A3B8]">
                        {ourTeam.team_name} Total Surviving Comfort Pool (5 Roles Combined)
                      </span>
                      <div className="flex items-center gap-3 text-[10px] text-[#94A3B8]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block h-2 w-4 rounded-sm bg-[#38BDF8]/25 border border-[#38BDF8]/50" />
                          <span>P10–P90 Band</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block h-0.5 w-4 bg-[#38BDF8]" />
                          <span className="text-[#E2E8F0]">Median</span>
                        </span>
                      </div>
                    </div>

                    <svg
                      viewBox={`0 0 ${W} ${H}`}
                      role="img"
                      aria-label={`${ourTeam.team_name} Monte Carlo Pool Erosion G1 to G${numGames} curve`}
                      className="w-full h-auto max-h-[190px] overflow-visible"
                      data-testid="bo5-erosion-svg"
                    >
                      {yTicks.map((tv) => {
                        const y = yFor(tv);
                        return (
                          <g key={`yt-${tv}`}>
                            <line
                              x1={padL}
                              x2={W - padR}
                              y1={y}
                              y2={y}
                              stroke="rgba(148,163,184,0.16)"
                              strokeDasharray="3 3"
                            />
                            <text
                              x={padL - 8}
                              y={y + 3.5}
                              textAnchor="end"
                              fill="#94A3B8"
                              fontSize="10"
                              fontFamily="monospace"
                            >
                              {tv}
                            </text>
                          </g>
                        );
                      })}

                      <polygon
                        points={bandPolygon}
                        fill="rgba(56,189,248,0.16)"
                        stroke="rgba(56,189,248,0.35)"
                        strokeWidth="1"
                      />
                      <polyline
                        fill="none"
                        stroke="#38BDF8"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={medPts.join(" ")}
                      />

                      {visibleGames.map((g, i) => {
                        const cx = xFor(i);
                        const cy = yFor(g.totalComfortMedian);
                        // Unified post-draft series reach probabilities across BOTH header pills and SVG x-axis
                        const reachVal = seriesBlueprint.outcomeProbs.reachProbs[i] ?? g.reachProb;
                        const reachPct = Math.round(reachVal * 100);
                        return (
                          <g key={`pt-${g.gameNumber}`}>
                            <circle cx={cx} cy={cy} r="4.5" fill="#0E1014" stroke="#38BDF8" strokeWidth="2.2" />
                            <text
                              x={cx}
                              y={cy - 10}
                              textAnchor="middle"
                              fill="#F8FAFC"
                              fontSize="11"
                              fontWeight="700"
                              fontFamily="monospace"
                            >
                              {g.totalComfortMedian}
                            </text>
                            <text
                              x={cx}
                              y={H - 16}
                              textAnchor="middle"
                              fill="#E2E8F0"
                              fontSize="10.5"
                              fontWeight="700"
                              fontFamily="monospace"
                            >
                              G{g.gameNumber}
                            </text>
                            <text
                              x={cx}
                              y={H - 4}
                              textAnchor="middle"
                              fill="#64748B"
                              fontSize="9"
                              fontFamily="monospace"
                            >
                              {reachPct}% reach
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                );
              })()}

              {/* Per-Role Late-Series Thin-Pick Risk (<5 games) Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums">
                {ROLES.map((r) => {
                  const g1 = monteCarloErosion.games[0].byRole[r];
                  const endGameIdx = isBo3 ? 2 : 4;
                  const gEnd = monteCarloErosion.games[endGameIdx].byRole[r];
                  const lateRisk = isBo3
                    ? gEnd.thinPickRiskPct
                    : monteCarloErosion.g45ByRoleThinPickRiskPct[r];
                  const highRisk = lateRisk >= 55;
                  const medRisk = lateRisk >= 30 && lateRisk < 55;
                  return (
                    <div
                      key={`mc-role-${r}`}
                      className={`rounded-xl border p-2.5 space-y-1 ${
                        highRisk
                          ? "border-[#F43F5E]/40 bg-[#F43F5E]/[0.08]"
                          : medRisk
                            ? "border-amber-400/35 bg-amber-500/[0.06]"
                            : "border-white/[0.08] bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="uppercase font-bold text-[#38BDF8]">{roleLabel(r, locale)}</span>
                        <span
                          className={`font-bold ${
                            highRisk ? "text-[#FB7185]" : medRisk ? "text-amber-300" : "text-[#34D399]"
                          }`}
                        >
                          {lateRisk.toFixed(0)}% &lt;5 games
                        </span>
                      </div>
                      <div className="truncate font-sans text-[12px] font-bold text-white">
                        {g1.playerName}
                      </div>
                      <div className="text-[10px] text-[#94A3B8]">
                        G1 {g1.median} → G{numGames} {gEnd.median}{" "}
                        <span className="text-[#64748B]">({gEnd.p10}–{gEnd.p90})</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* Part A-2: Deep-Series Hard Fearless Reality Check (G1–2 vs Fearless G3–5) */}
              <div
                data-testid="bo5-deep-series-decay"
                className="rounded-2xl border border-white/[0.08] bg-black/25 p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Flame className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" />
                    <h3 className="font-display text-[13.5px] font-bold text-white">
                      {isBo3
                        ? "Late-Series Reality Check (G1–2 → Fearless G3+)"
                        : "Deep-Series Reality Check (G1–2 → Fearless G3–5)"}
                    </h3>
                  </div>
                  <span className="font-mono text-[10px] text-[#94A3B8]">
                    Verified GRID Game-Number Splits
                  </span>
                </div>
                <p className="text-[11.5px] text-[#CBD5E1] leading-snug">
                  {deepSeriesComparison.summaryLine}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 font-mono tabular-nums">
                  {(
                    [
                      { side: "ours" as const, data: deepSeriesComparison.ours, accent: "text-[#7DD3FC]" },
                      { side: "opp" as const, data: deepSeriesComparison.opp, accent: "text-[#FDA4AF]" },
                    ] as const
                  ).map(({ side, data, accent }) => {
                    const fmtGd = (v: number | null) =>
                      v === null ? "—" : `${v >= 0 ? "+" : ""}${v}g`;
                    const verdictBadgeCls =
                      data.verdict === "surges"
                        ? "border-[#10B981]/40 bg-[#10B981]/16 text-[#6EE7B7]"
                        : data.verdict === "decays"
                          ? "border-[#F43F5E]/40 bg-[#F43F5E]/16 text-[#FDA4AF]"
                          : data.verdict === "steady"
                            ? "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#7DD3FC]"
                            : "border-white/15 bg-white/[0.05] text-[#94A3B8]";
                    return (
                      <div
                        key={`decay-${side}`}
                        className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`font-sans text-[12px] font-bold truncate ${accent}`}>
                            {data.teamName}
                          </span>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-px text-[9.5px] font-bold ${verdictBadgeCls}`}
                          >
                            {data.verdictLabel}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-[#E2E8F0]">
                          <span>
                            <span className="text-[#94A3B8]">G1–2:</span>{" "}
                            <strong>{data.g12WrPct !== null ? `${data.g12WrPct}%` : "—"}</strong>{" "}
                            <span className="text-[#94A3B8]">
                              ({data.g12Wins}–{data.g12Games - data.g12Wins}) · {fmtGd(data.g12AvgGd14)}
                            </span>
                          </span>
                          <span className="text-[#64748B]">→</span>
                          <span>
                            <span className="text-[#94A3B8]">{isBo3 ? "G3:" : "G3–5:"}</span>{" "}
                            <strong>{data.g35WrPct !== null ? `${data.g35WrPct}%` : "—"}</strong>{" "}
                            <span className="text-[#94A3B8]">
                              ({data.g35Wins}–{data.g35Games - data.g35Wins}) · {fmtGd(data.g35AvgGd14)}
                            </span>
                          </span>
                        </div>
                        {(data.wrDeltaPp !== null || data.gd14Delta !== null) && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            {data.wrDeltaPp !== null && (
                              <span
                                className={`rounded px-1.5 py-px font-bold ${
                                  data.wrDeltaPp >= 5
                                    ? "bg-[#10B981]/18 text-[#6EE7B7]"
                                    : data.wrDeltaPp <= -5
                                      ? "bg-[#F43F5E]/18 text-[#FDA4AF]"
                                      : "bg-white/[0.06] text-[#CBD5E1]"
                                }`}
                              >
                                {data.wrDeltaPp >= 0 ? "+" : ""}
                                {data.wrDeltaPp}
                                <Pp /> WR
                              </span>
                            )}
                            {data.gd14Delta !== null && (
                              <span
                                className={`rounded px-1.5 py-px font-bold ${
                                  data.gd14Delta >= 200
                                    ? "bg-[#10B981]/18 text-[#6EE7B7]"
                                    : data.gd14Delta <= -200
                                      ? "bg-[#F43F5E]/18 text-[#FDA4AF]"
                                      : "bg-white/[0.06] text-[#CBD5E1]"
                                }`}
                              >
                                {data.gd14Delta >= 0 ? "+" : ""}
                                {data.gd14Delta}g @14m
                              </span>
                            )}
                            {data.g12TopArchetype && data.g35TopArchetype && (
                              <span className="text-[#94A3B8] font-sans text-[10px]">
                                Style: {data.g12TopArchetype} → {data.g35TopArchetype}
                              </span>
                            )}
                          </div>
                        )}
                        {data.regimeDna && (
                          <div className="text-[9.5px] text-[#94A3B8] border-t border-white/[0.06] pt-1">
                            Active Regime G3+ (n={data.regimeDna.games} {data.regimeDna.games === 1 ? "game" : "games"}):{" "}
                            {data.regimeDna.comfortRetentionPct !== null
                              ? `Comfort retained ${data.regimeDna.comfortRetentionPct}%`
                              : ""}
                            {data.regimeDna.comfortRetentionPct !== null &&
                            data.regimeDna.archetypePivotPct !== null
                              ? " · "
                              : ""}
                            {data.regimeDna.archetypePivotPct !== null
                              ? `Archetype pivot ${data.regimeDna.archetypePivotPct}%`
                              : ""}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Part B: Weekly 4-Champion Pro-Synergy Scrim Prescription */}
            <div className="border-t border-white/[0.08] pt-5 space-y-3.5" data-testid="bo5-scrim-prescription">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Target className="h-4 w-4 text-[#34D399]" />
                    <h3 className="font-display text-[16px] font-bold text-white">
                      Weekly 4-Champion Scrim Prescription
                    </h3>
                  </div>
                  <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
                    4 strictly role-legal (&ge;25% lane share), under-5 game pro-meta champions paired with verified teammate pro synergies that cut {possessive(ourTeam.team_name)} {isBo3 ? "Game 3 Decider" : "Game 4–5"} Thin-Pick Risk the most.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-3 py-1.5 font-mono text-[11px] tabular-nums">
                    <span className="text-[#94A3B8]">{isBo3 ? "G3" : "G4–5"} Thin-Pick Risk:</span>
                    <span className="text-[#CBD5E1]">{scrimPrescription.baselineTeamG45RiskPct.toFixed(1)}%</span>
                    <span className="text-[#64748B]">→</span>
                    <strong className="text-[#34D399]">{scrimPrescription.projectedTeamG45RiskPct.toFixed(1)}%</strong>
                    <span className="rounded bg-[#10B981]/25 px-1.5 py-0.5 font-bold text-[#6EE7B7]">
                      −{scrimPrescription.totalTeamRiskReductionPp.toFixed(1)}
                      <Pp />
                    </span>
                  </div>

                  {onAddPracticeChamps && (
                    <button
                      type="button"
                      data-testid="open-paste-pools-btn"
                      onClick={() => setPastePoolsOpen(true)}
                      className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1.5 text-[11.5px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      <span>Paste Pools</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="copy-scrim-plan-btn"
                    onClick={async () => {
                      const md = formatScrimPrescriptionMarkdown({
                        ourTeamName: ourTeam.team_name,
                        oppTeamName: oppTeam.team_name,
                        prescription: scrimPrescription,
                        reach: monteCarloErosion.reach,
                        outcomeProbs: seriesBlueprint.outcomeProbs,
                        format,
                        locale,
                      });
                      try {
                        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                          await navigator.clipboard.writeText(md);
                        } else {
                          const ta = document.createElement("textarea");
                          ta.value = md;
                          ta.setAttribute("readonly", "");
                          ta.style.position = "fixed";
                          ta.style.opacity = "0";
                          document.body.appendChild(ta);
                          ta.select();
                          document.execCommand("copy");
                          document.body.removeChild(ta);
                        }
                        setCopiedScrimPlan(true);
                        window.setTimeout(() => setCopiedScrimPlan(false), 2200);
                        toast.success("Copied Weekly 4-Champion Scrim Plan (Markdown) for team chat", {
                          id: "copy-scrim-plan",
                          duration: 2200,
                        });
                      } catch {
                        toast.error("Clipboard blocked by browser — copy from Export CSV instead.");
                      }
                    }}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-1.5 text-[11.5px] font-semibold text-[#BAE6FD] hover:bg-[#38BDF8]/22 hover:text-white cursor-pointer"
                  >
                    {copiedScrimPlan ? (
                      <Check className="h-3.5 w-3.5 text-[#34D399]" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedScrimPlan ? "Copied Plan" : "Copy Scrim Plan"}</span>
                  </button>
                </div>
              </div>

              {/* Active Coach Practice Pool Additions & Skipped Champions Strip */}
              {(practiceAdditions.length > 0 || skippedPracticeKeys.length > 0) && (
                <div
                  data-testid="practice-active-adds-strip"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[11.5px]"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#047857]">
                      Live Practice Pool ({practiceAdditions.length}):
                    </span>
                    {practiceAdditions.map((pa) => (
                      <span
                        key={`pa-${pa.role}-${pa.champion}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#A7F3D0] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0B0F17]"
                      >
                        <ChampAvatar
                          name={pa.champion}
                          ddKey={model.champions[pa.champion]?.dd_key}
                          size="xs"
                          className="!h-4 !w-4"
                        />
                        <span>{pa.champion}</span>
                        <span className="font-mono text-[9.5px] text-[#0284C7]">
                          {roleLabel(pa.role, locale)}
                        </span>
                        {onRemovePracticeChamp && (
                          <button
                            type="button"
                            aria-label={`Remove ${pa.champion} from practice pool`}
                            onClick={() => onRemovePracticeChamp(pa.role, pa.champion)}
                            className="ml-0.5 rounded p-0.5 text-[#667085] hover:text-[#E11D48] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    ))}
                    {skippedPracticeKeys.length > 0 && (
                      <span className="font-mono text-[10px] font-semibold text-[#B45309]">
                        · {skippedPracticeKeys.length} skipped (&ldquo;Won&apos;t play&rdquo;)
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClearPracticeChamps?.();
                      setSkippedPracticeKeys([]);
                    }}
                    className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A7F3D0] bg-white px-2 py-1 font-mono text-[10px] font-bold text-[#047857] hover:bg-[#D1FAE5] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {scrimPrescription.items.map((item) => (
                  <div
                    key={`scrim-rx-${item.role}-${item.champion}`}
                    className="rounded-2xl border border-white/[0.09] bg-white/[0.03] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ChampAvatar
                          name={item.champion}
                          ddKey={model.champions[item.champion]?.dd_key}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold uppercase text-[#38BDF8]">
                              #{item.rank} {roleLabel(item.role, locale)}
                            </span>
                            <span className="truncate text-[11.5px] font-medium text-[#CBD5E1]">
                              {item.playerName}
                            </span>
                          </div>
                          <div className="truncate text-[14.5px] font-bold text-white leading-tight">
                            {item.champion}
                          </div>
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div
                          title={`Reduces ${possessive(item.playerName)} individual ${roleLabel(item.role, locale)} thin-pick risk by ${item.riskReductionPp.toFixed(1)}pp (team avg −${item.teamRiskReductionPp.toFixed(1)}pp)`}
                          className="rounded-lg border border-[#10B981]/35 bg-[#10B981]/14 px-2 py-0.5 text-[11px] font-bold text-[#34D399]"
                        >
                          Role −{item.riskReductionPp.toFixed(1)}
                          <Pp /> risk
                        </div>
                        <div className="mt-0.5 text-[9.5px] text-[#94A3B8]">
                          {roleLabel(item.role, locale)} lane · {item.currentGames} {item.currentGames === 1 ? "game" : "games"} now · {item.patchPresencePct.toFixed(0)}% meta
                        </div>
                      </div>
                    </div>

                    {item.synergyPartner && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.07] px-2.5 py-1.5 text-[11px]">
                        <span className="text-[#E0F2FE] truncate">
                          Pro Synergy:{" "}
                          <strong>
                            {possessive(item.synergyPartner.teammateName)} {item.synergyPartner.partnerChampion}
                          </strong>{" "}
                          <span className="text-[#94A3B8]">
                            ({item.synergyPartner.partnerGames} games {item.synergyPartner.partnerGames >= 3 ? "comfort" : "stage"})
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] font-bold text-[#7DD3FC] tabular-nums">
                          {item.synergyPartner.synergyGames} games · {item.synergyPartner.synergyLift.toFixed(1)}×
                        </span>
                      </div>
                    )}

                    <p className="text-[11.5px] leading-snug text-[#CBD5E1]">{item.rationale}</p>

                    {onAddPracticeChamps && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                        <button
                          type="button"
                          data-testid={`practice-add-${item.role}-${item.champion.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                          onClick={() => {
                            onAddPracticeChamps([{ role: item.role, champion: item.champion }]);
                            toast.success(
                              `Added ${item.champion} to ${possessive(item.playerName)} practice pool — 2,000-series simulation & Live Draft updated.`,
                              { id: `practice-add-${item.champion}`, duration: 2400 }
                            );
                          }}
                          className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add to {item.playerName}&apos;s Pool</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`practice-skip-${item.role}-${item.champion.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                          onClick={() => {
                            const key = `${item.role}:${item.champion}`;
                            setSkippedPracticeKeys((prev) =>
                              prev.includes(key) ? prev : [...prev, key]
                            );
                            toast.info(
                              `Skipped ${item.champion} for ${item.playerName} — promoted next best meta candidate.`,
                              { id: `practice-skip-${item.champion}`, duration: 2000 }
                            );
                          }}
                          className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2 py-1 text-[11px] font-semibold text-[#94A3B8] hover:border-[#E11D48]/40 hover:text-[#FB7185] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                          <span>Won&apos;t play</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}

          {/* Interactive 3-Ban Role Pinch Stress Test + Pool Cliffs (V7.1 Phase 2) */}
          {bo5View === "pinch" && (
          <>
          <div className="bento-card rounded-[28px] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Ban className="h-4 w-4 text-[#FB7185]" />
                  <h2 className="font-display text-[17px] font-bold text-white">
                    {t(locale, "pinch_test_title")}
                  </h2>
                </div>
                <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
                  Simulate spending {pinchBanCount} target bans on a lane after prior Fearless burns — spot which starter runs out of comfort picks.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Target Side Toggle */}
                <div
                  role="group"
                  aria-label="Pinch stress-test target side"
                  className="inline-flex rounded-full border border-white/[0.1] bg-black/40 p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    aria-pressed={pinchSide === "opp"}
                    onClick={() => {
                      setPinchSide("opp");
                      setPinchRole(null);
                    }}
                    className={`rounded-full px-2.5 py-1 font-semibold cursor-pointer ${
                      pinchSide === "opp"
                        ? "bg-[#F43F5E]/25 text-[#FECDD3]"
                        : "text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    {t(locale, "pinch_side_opp")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={pinchSide === "our"}
                    onClick={() => {
                      setPinchSide("our");
                      setPinchRole(null);
                    }}
                    className={`rounded-full px-2.5 py-1 font-semibold cursor-pointer ${
                      pinchSide === "our"
                        ? "bg-[#38BDF8]/25 text-[#E0F2FE]"
                        : "text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    {t(locale, "pinch_side_our")}
                  </button>
                </div>

                {/* Game Selector (Game 1..Game 5) */}
                <div
                  role="group"
                  aria-label="Stress-test game number"
                  className="inline-flex rounded-full border border-white/[0.1] bg-black/40 p-0.5 font-mono text-[10.5px]"
                >
                  {(isBo3 ? [1, 2, 3] : [1, 2, 3, 4, 5]).map((gn) => {
                    const active = safePinchGame === gn;
                    return (
                      <button
                        key={`pg-${gn}`}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPinchGame(gn)}
                        className={`rounded-full px-2 py-0.5 font-semibold cursor-pointer ${
                          active ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        Game {gn}
                      </button>
                    );
                  })}
                </div>

                {/* Ban Count Selector (2 / 3 / 4) */}
                <div
                  role="group"
                  aria-label="Simulated target ban count"
                  className="inline-flex rounded-full border border-white/[0.1] bg-black/40 p-0.5 font-mono text-[10.5px]"
                >
                  {[2, 3, 4].map((bc) => {
                    const active = pinchBanCount === bc;
                    return (
                      <button
                        key={`pbc-${bc}`}
                        type="button"
                        aria-pressed={active}
                        aria-label={`${bc} target bans`}
                        onClick={() => setPinchBanCount(bc)}
                        className={`rounded-full px-2 py-0.5 font-semibold cursor-pointer ${
                          active ? "bg-[#F43F5E] text-white" : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        {bc}B
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 5-Lane Vulnerability Strip */}
            <div
              role="group"
              aria-label="Lane-by-lane pinch vulnerability"
              className="grid grid-cols-2 sm:grid-cols-5 gap-2"
            >
              {ROLES.map((r) => {
                const res = pinchSummaryByRole[r];
                const selected = activePinchRole === r;
                const sevCls =
                  res.severity === "broken"
                    ? "text-[#FB7185]"
                    : res.severity === "strained"
                      ? "text-amber-300"
                      : "text-[#34D399]";
                const dotCls =
                  res.severity === "broken"
                    ? "bg-[#F43F5E]"
                    : res.severity === "strained"
                      ? "bg-amber-400"
                      : "bg-[#10B981]";
                return (
                  <button
                    key={`pinch-role-${r}`}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setPinchRole(r)}
                    className={`tactical-btn rounded-2xl border px-3 py-2 text-left cursor-pointer ${
                      selected
                        ? "border-[#38BDF8]/65 bg-[#38BDF8]/12"
                        : "border-white/[0.08] bg-white/[0.025] hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                      <span className="font-bold text-[#94A3B8]">{roleLabel(r, locale)}</span>
                      <span className="inline-flex items-center gap-1">
                        <span className={`h-2 w-2 rounded-full ${dotCls}`} aria-hidden="true" />
                        <span className={`font-bold ${sevCls}`}>
                          {res.survivingComfort.length}
                        </span>
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[12.5px] font-bold text-white">
                      {res.playerName}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">
                      {res.severity === "broken"
                        ? "Pool breaks"
                        : res.severity === "strained"
                          ? "1 comfort left"
                          : "Survives"}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Lane Stress-Test Breakdown */}
            <div
              className={`rounded-2xl border p-4 space-y-3 ${
                activePinch.severity === "broken"
                  ? "border-[#F43F5E]/40 bg-[#F43F5E]/[0.07]"
                  : activePinch.severity === "strained"
                    ? "border-amber-400/35 bg-amber-500/[0.06]"
                    : "border-[#10B981]/30 bg-[#10B981]/[0.05]"
              }`}
            >
              <p className="text-[12.5px] font-medium text-white leading-snug">
                {activePinch.verdictLine}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11.5px]">
                {/* Col 1: Burned in Prior Games */}
                <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-2">
                  <div
                    title="Any champion picked in ANY lane during prior games is permanently locked under Hard Fearless if it sits in this starter's pool."
                    className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]"
                  >
                    {safePinchGame === 1
                      ? "Prior Pool Burns (Game 1 — None)"
                      : safePinchGame === 2
                        ? `Prior Pool Burns · Any Lane (G1) (${activePinch.burnedPrior.length})`
                        : `Prior Pool Burns · Any Lane (G1–G${safePinchGame - 1}) (${activePinch.burnedPrior.length})`}
                  </div>
                  {activePinch.burnedPrior.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activePinch.burnedPrior.map((ch) => (
                        <span
                          key={ch}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F5B963]/30 bg-[#F5B963]/10 px-2 py-0.5 text-[11px] text-[#FDE68A]"
                        >
                          <ChampAvatar
                            name={ch}
                            ddKey={model.champions[ch]?.dd_key}
                            size="xs"
                            className="!h-4 !w-4"
                          />
                          <span>{ch}</span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[#64748B]">No pool champions burned yet.</div>
                  )}
                </div>

                {/* Col 2: Simulated Target Bans */}
                <div className="rounded-xl border border-[#F43F5E]/25 bg-black/35 p-3 space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#FDA4AF]">
                    Simulated {activePinch.simulatedBans.length} Target Bans
                  </div>
                  {activePinch.simulatedBans.length > 0 ? (
                    <div className="space-y-1.5">
                      {activePinch.simulatedBans.map((b) => (
                        <div
                          key={b.champion}
                          className="flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <ChampAvatar
                              name={b.champion}
                              ddKey={model.champions[b.champion]?.dd_key}
                              size="xs"
                              banned
                              className="!h-5 !w-5"
                            />
                            <span className="truncate font-semibold text-white line-through decoration-[#F43F5E]/70">
                              {b.champion}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] text-[#94A3B8] shrink-0 tabular-nums">
                            {fmtWL(b.wins, b.games - b.wins, locale)} ({b.wrPct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[#64748B]">No open pool champions left to ban.</div>
                  )}
                </div>

                {/* Col 3: Surviving Comfort & Fallbacks */}
                <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#6EE7B7]">
                    Surviving Comfort (≥3 games) ({activePinch.survivingComfort.length})
                  </div>
                  {activePinch.survivingComfort.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activePinch.survivingComfort.slice(0, 6).map((c) => (
                        <span
                          key={c.champion}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#10B981]/30 bg-[#10B981]/12 px-2 py-0.5 text-[11px] font-medium text-[#D1FAE5]"
                        >
                          <ChampAvatar
                            name={c.champion}
                            ddKey={model.champions[c.champion]?.dd_key}
                            size="xs"
                            className="!h-4 !w-4"
                          />
                          <span>{c.champion}</span>
                        </span>
                      ))}
                      {activePinch.survivingComfort.length > 6 && (
                        <span className="inline-flex items-center rounded-lg border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#94A3B8]">
                          +{activePinch.survivingComfort.length - 6}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="font-semibold text-[#FDA4AF]">
                      {activePinch.survivingFallback.length > 0
                        ? "0 comfort left — forced onto 1–2 game fallbacks!"
                        : "0 comfort & 0 fallbacks left — forced completely off-pool!"}
                    </div>
                  )}
                  {activePinch.survivingFallback.length > 0 && (
                    <div className="pt-1 border-t border-white/[0.06] text-[10.5px] text-[#94A3B8]">
                      <span>Fallbacks (1–2 games): </span>
                      <span className="text-[#CBD5E1]">
                        {activePinch.survivingFallback
                          .slice(0, 4)
                          .map((f) => f.champion)
                          .join(", ")}
                        {activePinch.survivingFallback.length > 4
                          ? ` +${activePinch.survivingFallback.length - 4}`
                          : ""}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* 2nd-Order Counter-Adaptation Watch ("What if the opponent sees this pinch coming?") */}
              {pinchSide === "opp" && (() => {
                const secondaryLane = Object.values(pinchSummaryByRole)
                  .filter((p) => p.role !== activePinch.role)
                  .sort((a, b) => a.survivingComfort.length - b.survivingComfort.length)[0];
                const protectedPick = activePinch.survivingComfort[0]?.champion;
                return (
                  <div
                    data-testid="pinch-counter-adaptation"
                    className="rounded-xl border border-amber-400/30 bg-amber-500/[0.08] px-3.5 py-2.5 text-[11.5px] text-amber-100 leading-snug"
                  >
                    <strong className="text-amber-300">Counter-Adaptation Watch:</strong>{" "}
                    If {oppTeam.team_name} anticipates this {roleLabel(activePinch.role, locale)} pinch and claims{" "}
                    <strong>First Selection (B1/FP1)</strong> in Game {safePinchGame} to blind-lock{" "}
                    <strong className="text-white">
                      {protectedPick ?? `${possessive(activePinch.playerName)} top comfort`}
                    </strong>
                    ,
                    {secondaryLane
                      ? ` pivot your Phase-1 bans onto ${secondaryLane.playerName} (${roleLabel(secondaryLane.role, locale)} — ${secondaryLane.survivingComfort.length} comfort left).`
                      : " shift Phase-1 bans to their secondary carry lane."}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Active-Side Fearless Pool Cliff Timeline (syncs dynamically with Stress-Test Ours / Opp!) */}
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={`${pinchSide === "our" ? ourTeam.team_name : oppTeam.team_name} — ${
                pinchSide === "our"
                  ? `Our Fearless Pool Cliff (Games 1 → ${numGames})`
                  : isBo3
                    ? "Opponent Fearless Pool Cliff (Games 1 → 3)"
                    : t(locale, "enemy_pool_cliff_heading")
              }`}
              subtitle={`Remaining unburned winning comfort picks (≥3 games, ≥45% WR) for each ${
                pinchSide === "our" ? "of our starters" : "opposing starter"
              } before Phase-1 bans as your ${formatTag} plan progresses.`}
            />
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              {(pinchSide === "our" ? ourPoolCliff : enemyPoolCliff).map((lane) => {
                const finalLeft = lane.byGameRemaining[lane.byGameRemaining.length - 1] ?? 0;
                const danger = finalLeft <= 1;
                return (
                  <div
                    key={lane.role}
                    className={`rounded-2xl border p-3.5 ${
                      danger
                        ? "border-[#F43F5E]/45 bg-[#F43F5E]/[0.09]"
                        : "border-white/[0.08] bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className="uppercase font-semibold text-[#38BDF8]">{roleLabel(lane.role, locale)}</span>
                      <span className={danger ? "text-[#FB7185] font-semibold" : "text-[#94A3B8]"}>
                        Game {numGames}: {finalLeft} left
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[13.5px] font-bold text-white">
                      {lane.playerName}
                    </div>
                    <div className="mt-3 pt-1 flex items-end gap-1.5 h-[66px]">
                      {lane.byGameRemaining.map((rem, idx) => {
                        const hPct = Math.min(100, Math.max(14, (rem / Math.max(4, lane.totalComfort)) * 100));
                        return (
                          <div
                            key={idx}
                            title={`Game ${idx + 1}: ${rem} comfort left`}
                            className="flex-1 flex flex-col items-center gap-1 min-w-0"
                          >
                            <span
                              className={`font-mono text-[9.5px] leading-none tabular-nums ${
                                rem <= 1 ? "text-[#FB7185] font-semibold" : "text-[#CBD5E1]"
                              }`}
                            >
                              {rem}
                            </span>
                            <div className="w-full h-8 flex items-end rounded-sm bg-white/[0.06] overflow-hidden">
                              <div
                                className={`w-full rounded-sm transition-[height,background-color] duration-200 ${
                                  rem <= 1 ? "bg-[#F43F5E]" : rem <= 2 ? "bg-amber-400" : "bg-[#38BDF8]"
                                }`}
                                style={{ height: `${hPct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[8.5px] leading-none text-[#64748B]">
                              G{idx + 1}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Role-by-Role Remaining Tier-1 Meta Champions Cliff */}
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={
                isBo3
                  ? "Remaining Tier-1 Meta Champions per Role (Games 1 → 3)"
                  : t(locale, "meta_role_cliff_heading")
              }
              subtitle={`Unburned active-patch Tier-1 meta champions (≥14% presence) remaining per lane from Game 1 to Game ${numGames}.`}
            />
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono text-[10.5px] tabular-nums">
              {metaRoleCliff.map((mc) => {
                const finalLeft = mc.byGameRemaining[mc.byGameRemaining.length - 1] ?? 0;
                const low = finalLeft <= 3;
                return (
                  <div
                    key={mc.role}
                    className={`rounded-2xl border p-3.5 min-w-0 ${
                      low
                        ? "border-amber-400/45 bg-amber-500/[0.09]"
                        : "border-white/[0.08] bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="uppercase font-semibold text-[#38BDF8]">{roleLabel(mc.role, locale)}</span>
                      <span className={low ? "text-amber-300 font-semibold" : "text-[#94A3B8]"}>
                        {finalLeft}/{mc.totalMeta}
                      </span>
                    </div>
                    <div className={`mt-2.5 grid gap-1 text-center ${isBo3 ? "grid-cols-3" : "grid-cols-5"}`}>
                      {mc.byGameRemaining.map((v, i) => (
                        <div
                          key={i}
                          title={`Game ${i + 1}: ${v} Tier-1 meta remaining`}
                          className={`rounded-lg py-1 px-0.5 ${
                            v <= 3
                              ? "bg-amber-400/18 text-amber-200 font-semibold"
                              : "bg-white/[0.05] text-[#E2E8F0]"
                          }`}
                        >
                          <div className="text-[8px] leading-none text-[#64748B]">G{i + 1}</div>
                          <div className="mt-1 text-[10.5px] leading-none">{v}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          </>
          )}
        </div>

        {/* Right 4 Cols: Sticky Real-Time Fearless Draft Linter + Compact Series Summary */}
        <div className="xl:col-span-4 xl:sticky xl:top-20 xl:self-start space-y-4">
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={t(locale, "linter_heading")}
              right={
                <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-semibold ${
                      errorCount > 0
                        ? "bg-[#F43F5E]/18 text-[#FDA4AF] border border-[#F43F5E]/35"
                        : "bg-[#10B981]/18 text-[#34D399] border border-[#10B981]/35"
                    }`}
                  >
                    {errorCount} Err
                  </span>
                  <span className="rounded-full border border-amber-400/35 bg-amber-400/12 px-2.5 py-0.5 font-semibold text-amber-300">
                    {warningCount} Warn
                  </span>
                </div>
              }
            />

            {issues.length === 0 ? (
              <div className="flex items-start gap-2.5 rounded-2xl border border-[#10B981]/35 bg-[#10B981]/[0.09] p-4 text-[13px] text-[#A7F3D0]">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#34D399]" />
                <span>
                  {isBo1
                    ? "0 conflicts — Game 1 composition & role assignments are clean (no Fearless carryover in Bo1)."
                    : isBo3
                      ? "0 conflicts — all planned champions are Hard Fearless legal across Games 1–3."
                      : t(locale, "linter_clean")}
                </span>
              </div>
            ) : (
              <div className="drawer-scroll space-y-3 max-h-[580px] overflow-y-auto pr-1">
                {issues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`rounded-2xl border p-4 space-y-2 ${
                      issue.severity === "error"
                        ? "border-[#F43F5E]/40 bg-[#F43F5E]/[0.09]"
                        : "border-amber-400/35 bg-amber-400/[0.06]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertTriangle
                          className={`h-4 w-4 shrink-0 ${
                            issue.severity === "error" ? "text-[#FB7185]" : "text-amber-300"
                          }`}
                        />
                        <span className="text-[13px] font-semibold text-white">{issue.title}</span>
                      </div>
                    </div>
                    <p className="text-[12px] leading-relaxed text-[#CBD5E1]">{issue.detail}</p>
                    {issue.suggestedSwap && issue.role && (
                      <button
                        type="button"
                        onClick={() => {
                          setCellChamp(
                            issue.gameNumber - 1,
                            issue.side ?? "our",
                            issue.role!,
                            issue.suggestedSwap!
                          );
                          toast.success(
                            `Swapped Game ${issue.gameNumber}${issue.side === "opp" ? " (Opp)" : ""} ${roleLabel(issue.role!, locale)} → ${issue.suggestedSwap}`
                          );
                        }}
                        className="tactical-btn mt-1 inline-flex items-center gap-2 rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-3 py-1 font-mono text-[11px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/28 cursor-pointer"
                      >
                        <ChampAvatar
                          name={issue.suggestedSwap}
                          ddKey={model.champions[issue.suggestedSwap]?.dd_key}
                          size="xs"
                          className="!w-4 !h-4"
                        />
                        <span>
                          {t(locale, "swap_safe_alt")}: {issue.suggestedSwap}
                        </span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Multi-Lane Coordinated Comp Packages (2–4 Slot Atomic Pivots — Synced to Inspected/Flagged Game & SAVE-Protected!) */}
            {(() => {
              const targetBp = seriesBlueprint.games[targetPackageGameIdx];
              const savedChamps = Object.values(protectedSaveRolesForTarget).filter(
                (x): x is string => Boolean(x)
              );
              const curSynScore = targetBp?.fiveAxis.synergyAudit?.ours.score;
              const pkgSlotCounts = bo5CoordinatedPackages.map((p) => p.pkg.slotCount);
              const minSlots = pkgSlotCounts.length > 0 ? Math.min(...pkgSlotCounts) : 2;
              const maxSlots = pkgSlotCounts.length > 0 ? Math.max(...pkgSlotCounts) : 4;
              const slotRangeLabel =
                minSlots === maxSlots
                  ? `${minSlots}-Slot`
                  : `${minSlots}–${maxSlots} Slots`;
              return (
                <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[#C4B5FD]">
                      <Sparkles className="h-3.5 w-3.5 text-[#A78BFA]" />
                      <span>
                        Game {targetPackageGameIdx + 1}{" "}
                        {targetPackageHasProblems
                          ? `Multi-Lane Fix Packages (${slotRangeLabel})`
                          : `Synergy Upgrades (${slotRangeLabel})`}
                      </span>
                    </span>
                    {savedChamps.length > 0 && (
                      <span
                        title={`Locked SAVE anchor(s) preserved untouched by optional packages: ${savedChamps.join(", ")}`}
                        className="rounded border border-[#A78BFA]/35 bg-[#A78BFA]/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#DDD6FE]"
                      >
                        SAVE locked: {savedChamps.join(", ")}
                      </span>
                    )}
                  </div>

                  {bo5CoordinatedPackages.length === 0 ? (
                    <div
                      data-testid="bo5-packages-optimal-note"
                      className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/[0.07] px-3 py-2.5 text-[11.5px] text-[#A7F3D0] leading-snug"
                    >
                      {curSynScore !== undefined && curSynScore < 6.0 ? (
                        <>
                          Game {targetPackageGameIdx + 1} has 0 structural/Fearless issues (5v5 Syn{" "}
                          {curSynScore.toFixed(1)}/10) — no available unburned multi-lane swap
                          improves both Win% and 5v5 synergy
                          {savedChamps.length > 0 ? ` while protecting SAVE ${savedChamps.join(", ")}` : ""}.
                        </>
                      ) : (
                        <>
                          Game {targetPackageGameIdx + 1} comp is already synergy-balanced
                          {curSynScore !== undefined ? ` (${curSynScore.toFixed(1)}/10)` : ""} with 0
                          issues — no multi-lane overhaul improves both Win% and 5v5 synergy
                          {savedChamps.length > 0 ? ` while protecting SAVE ${savedChamps.join(", ")}` : ""}.
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {bo5CoordinatedPackages.map(({ pkg, winDeltaPp, curSyn, newSyn }) => (
                        <div
                          key={pkg.id}
                          className="rounded-2xl border border-[#A78BFA]/30 bg-[#A78BFA]/[0.06] p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-[12px] font-bold text-white leading-snug">
                              {pkg.title}
                            </span>
                            <span className="shrink-0 rounded bg-[#A78BFA]/20 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#EDE9FE]">
                              {Object.keys(pkg.changes).length}-Slot
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
                            <span
                              className={`rounded px-1.5 py-0.5 font-bold ${
                                winDeltaPp > 0
                                  ? "bg-[#10B981]/18 text-[#6EE7B7] border border-[#10B981]/35"
                                  : winDeltaPp < 0
                                    ? "bg-amber-500/16 text-amber-200 border border-amber-400/35"
                                    : "bg-white/10 text-[#CBD5E1]"
                              }`}
                            >
                              {ourTag} Win {winDeltaPp >= 0 ? "+" : "−"}
                              {Math.abs(winDeltaPp).toFixed(1)}pp
                            </span>
                            <span className="rounded bg-white/[0.06] border border-white/10 px-1.5 py-0.5 text-[#CBD5E1]">
                              5v5 Syn {curSyn.toFixed(1)} → {newSyn.toFixed(1)}
                            </span>
                          </div>
                          <p className="text-[11px] leading-snug text-[#CBD5E1]">{pkg.rationale}</p>
                          <div className="flex flex-col gap-2 pt-0.5">
                            <div className="flex flex-wrap items-center gap-1">
                              {(Object.entries(pkg.changes) as Array<[Role, string]>).map(([r, ch]) => {
                                const hit = activeOurLineup[r]?.pool.find((p) => p.champion === ch);
                                const recordNote = hit
                                  ? `${hit.wins}W–${hit.games - hit.wins}L`
                                  : "Meta";
                                return (
                                  <span
                                    key={`${pkg.id}-${r}`}
                                    title={
                                      hit
                                        ? `${activeOurLineup[r]?.player_name}: ${hit.wins}W–${hit.games - hit.wins}L (${Math.round(hit.raw_wr * 100)}% WR)`
                                        : `${activeOurLineup[r]?.player_name}: 0 recorded games (${Math.round((model.champions[ch]?.patch_presence ?? 0) * 100)}% patch P+B)`
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-white"
                                  >
                                    <span className="text-[#7DD3FC] uppercase">{roleLabel(r, locale)}</span>
                                    <span>→ {ch}</span>
                                    <span className="text-[9px] text-[#94A3B8]">({recordNote})</span>
                                  </span>
                                );
                              })}
                            </div>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() =>
                                  applyPackageToGame(targetPackageGameIdx, pkg.changes, pkg.title)
                                }
                                className="tactical-btn inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10.5px] font-bold text-[#05070B] hover:bg-[#EDE9FE] cursor-pointer"
                              >
                                <span>Apply Package</span>
                                <ArrowRight className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Compact Series Readiness Summary Card (Eliminates right-column dead space) */}
          {(() => {
            const displayFilledOur = isBo1
              ? Object.values(plans[0]?.ourPicks ?? {}).filter(Boolean).length
              : seriesSummary.filledOur;
            const displayFilledOpp = isBo1
              ? Object.values(plans[0]?.oppExpected ?? {}).filter(Boolean).length
              : seriesSummary.filledOpp;
            const displayBalancedGames = isBo1
              ? gameComps[0]?.ready && gameComps[0].warnings.length === 0
                ? 1
                : 0
              : seriesSummary.balancedGames;
            const displayWinProb = isBo1
              ? (inspectedGameBp?.winProb ?? seriesBlueprint.outcomeProbs.seriesWinProb)
              : seriesBlueprint.outcomeProbs.seriesWinProb;
            return (
          <div className="bento-card rounded-[28px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#0284C7]" />
                <h3 className="font-display text-[15px] font-bold text-white">
                  {isBo1 ? "Game 1 Summary" : "Series Summary"}
                </h3>
              </div>
              <span className="rounded-full bg-white/[0.06] border border-white/[0.09] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#7DD3FC] tabular-nums">
                {displayUniquePlanned}/{maxTotalBudget}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[12px] tabular-nums">
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10.5px] text-[#94A3B8]">Planned Slots</div>
                <div className="mt-1 font-broadcast text-[22px] font-bold text-white leading-none">
                  {displayFilledOur}/{maxTeamSlots}
                </div>
                <div className="mt-1 text-[10.5px] text-[#64748B]">
                  Opp: {displayFilledOpp}/{maxTeamSlots}
                </div>
              </div>

              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10.5px] text-[#94A3B8]">Balanced Comps</div>
                <div className="mt-1 font-broadcast text-[22px] font-bold text-[#34D399] leading-none">
                  {displayBalancedGames}/{numGames}
                </div>
                <div className="mt-1 text-[10.5px] text-[#64748B]">
                  Win {formatTag}: {(displayWinProb * 100).toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5 text-[12px]">
              {seriesSummary.ourShallowest && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">Our tightest pool</span>
                  <span className="font-semibold text-white truncate">
                    {seriesSummary.ourShallowest.playerName} ({roleLabel(seriesSummary.ourShallowest.role, locale)}) ·{" "}
                    <span
                      title="Proven winning comfort picks (≥3 games, ≥45% WR)"
                      className="font-mono text-[#7DD3FC]"
                    >
                      {seriesSummary.ourShallowest.totalComfort} proven
                    </span>
                  </span>
                </div>
              )}
              {fearlessHeadlineCallout && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">Opp tightest pool</span>
                  <span className="font-semibold text-[#FDA4AF] truncate">
                    {fearlessHeadlineCallout.oppPlayer} ({roleLabel(fearlessHeadlineCallout.role, locale)}) ·{" "}
                    <span
                      title="Proven winning comfort picks (≥3 games, ≥45% WR)"
                      className="font-mono"
                    >
                      {fearlessHeadlineCallout.totalComfort} proven
                    </span>
                  </span>
                </div>
              )}
              {activeFillStrategy === "save_comfort_g45" && savedComfortStats.reservedTotal > 0 && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                  <span className="text-[#94A3B8]">
                    {isBo3 ? "Game 3 anchor saved" : "Games 4–5 comfort saved"}
                  </span>
                  <span className="font-mono font-semibold text-[#6EE7B7] tabular-nums">
                    {savedComfortStats.savedCount}/{savedComfortStats.reservedTotal}{" "}
                    {isBo3 ? "top-1" : "top-2"}
                  </span>
                </div>
              )}
            </div>

            {!isBo1 && liveBurnedCount > 0 && liveSeriesFormat === format && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-2 text-[11.5px] font-medium text-[#0369A1]">
                <span>Live Draft Synced</span>
                <span className="font-mono font-semibold tabular-nums">
                  Game {Math.min(numGames, liveGameNumber)} active · {liveBurnedCount} Fearless burned
                </span>
              </div>
            )}

            {(() => {
              const canContinueSameFormat =
                !isBo1 && liveSeriesFormat === format && liveGameNumber > 1 && liveGameNumber <= numGames;
              const launchGameNum = canContinueSameFormat
                ? Math.min(numGames, liveGameNumber)
                : 1;
              return (
                <button
                  type="button"
                  onClick={() => handleLaunchGame(launchGameNum)}
                  className="tactical-btn flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0284C7] px-4 py-2.5 text-[13px] font-bold text-white shadow-[0_8px_22px_-8px_rgba(2,132,199,0.5)] hover:bg-[#0369A1] cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current text-white" />
                  <span>
                    {isBo1
                      ? "Launch Bo1 Live Draft"
                      : canContinueSameFormat
                        ? `Continue Game ${launchGameNum} Live Draft`
                        : "Launch Game 1 Live Draft"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              );
            })()}
          </div>
            );
          })()}
        </div>
      </div>

      {onAddPracticeChamps && (
        <PastePoolsModal
          open={pastePoolsOpen}
          onClose={() => setPastePoolsOpen(false)}
          teamName={ourTeam.team_name}
          lineup={activeOurLineup}
          mode="our_practice"
          model={model}
          locale={locale}
          onApply={(items) => {
            onAddPracticeChamps(
              items.map((it) => ({ role: it.role, champion: it.champion }))
            );
            toast.success(
              `Added ${items.length} practice champion${items.length === 1 ? "" : "s"} for ${ourTeam.team_name} — Pool Erosion re-simulated live.`,
              { id: "paste-pools-applied", duration: 2600 }
            );
          }}
        />
      )}
    </div>
  );
}
