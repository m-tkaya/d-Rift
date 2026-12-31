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
import { PoolErosionView } from "./PoolErosionView";
import { PracticeOptimizerView } from "./PracticeOptimizerView";
import { SeriesDeepDiveCard } from "./SeriesDeepDiveCard";
import { SeriesGameColumn } from "./SeriesGameColumn";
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
  computeSeriesGameBlueprints,
  countPlayerComfortPicks,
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
  serializeCoachPack,
  summarizeBo5GameComps,
  type PracticePoolAddition,
} from "@/lib/pro-coach";
import { hasPlayerData, withPlayerData } from "@/lib/player-data";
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
  TeamsIndexBundle,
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
  vetoedPracticeKeys?: string[];
  onVetoPracticeChamp?: (role: Role, champion: string) => void;
  onClearVetoedPractice?: () => void;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  teamsIndex?: TeamsIndexBundle;
  onSelectOpponentAndPlan?: (oppTeamId: string) => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  plans: Bo5GamePlan[];
  onChangePlans: (next: Bo5GamePlan[], meta?: { isStrategyFill?: boolean }) => void;
  onExportCoachPack?: () => void;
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
  vetoedPracticeKeys: externalVetoedPracticeKeys,
  onVetoPracticeChamp,
  onClearVetoedPractice,
  onOpenPlayerPool,
  teamsIndex,
  onSelectOpponentAndPlan,
  onSelectOppTeam,
  plans,
  onChangePlans,
  onExportCoachPack,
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
  const [localSkippedPracticeKeys, setLocalSkippedPracticeKeys] = useState<string[]>([]);
  const skippedPracticeKeys = externalVetoedPracticeKeys ?? localSkippedPracticeKeys;
  const handleVetoPractice = (role: Role, champion: string) => {
    if (onVetoPracticeChamp) {
      onVetoPracticeChamp(role, champion);
    } else {
      const k = `${role}:${champion}`;
      setLocalSkippedPracticeKeys((prev) => (prev.includes(k) ? prev : [...prev, k]));
    }
  };
  const handleClearVetoes = () => {
    if (onClearVetoedPractice) onClearVetoedPractice();
    else setLocalSkippedPracticeKeys([]);
  };
  const [bo5View, setBo5View] = useState<"budget" | "pinch" | "sim">(
    practiceMode ? "sim" : initialView
  );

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
  const lineupPoolSig = (ln: Record<Role, PlayerProfile>) =>
    ROLES.map((r) => {
      const pl = ln[r];
      const poolHash = (pl?.pool ?? []).map((p) => `${p.champion}:${p.games}`).join(",");
      const vetoHash = (pl?.vetoed_champions ?? []).join(",");
      return `${pl?.player_id ?? ""}:${poolHash}:v=${vetoHash}`;
    }).join(";");
  const mcKey = `${format}:${ourTeam.team_id}:${oppTeam.team_id}:${lineupPoolSig(activeOurLineup)}:${lineupPoolSig(activeOppLineup)}:${practiceKeySig}:${skippedKeySig}`;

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
    return ROLES.filter((r) => hasPlayerData(activeOurLineup[r]))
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
  }, [monteCarloErosion, isBo3, activeOurLineup]);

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
    const ourShallowest = withPlayerData(ourCliff, activeOurLineup).sort(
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
    const tightestOpp = withPlayerData(enemyPoolCliff, activeOppLineup).sort((a, b) => {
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
      onChangePlans(mergeSelections(solved.plans), { isStrategyFill: true });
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
    onChangePlans(mergeSelections(generated), { isStrategyFill: true });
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
                      data-testid="export-drift-json-btn"
                      onClick={() => {
                        setExportMenuOpen(false);
                        if (onExportCoachPack) {
                          onExportCoachPack();
                          return;
                        }
                        const json = serializeCoachPack({
                          ourTeamId: ourTeam.team_id,
                          ourTeamName: ourTeam.team_name,
                          oppTeamId: oppTeam.team_id,
                          oppTeamName: oppTeam.team_name,
                          format,
                          bo5Plans: plans,
                          scrimIntel: [],
                          coachNotes: [],
                          stageRules: [],
                        });
                        const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, "");
                        downloadTextFile(
                          json,
                          `d-rift-coach-pack-${slug}.drift.json`,
                          "application/json;charset=utf-8;"
                        );
                        toast.success(
                          `Exported ${formatTag} Coach Pack (.drift.json) — open in JetBrains IDE or Stage Whiteboard.`,
                          { id: "bo5-drift-json", duration: 2400 }
                        );
                      }}
                      className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] font-semibold text-[#0B0F17] hover:bg-[#F3F5F8] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Download className="h-3.5 w-3.5 text-[#7C3AED]" />
                        <span>Export .drift.json</span>
                      </span>
                      <span className="font-mono text-[9.5px] text-[#667085]">Coach Pack</span>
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
                    handleClearVetoes();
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
                      ? `winning comfort (≥45% WR) thins by Game ${fearlessHeadlineCallout.hitGame} (${fearlessHeadlineCallout.totalComfort} → ${fearlessHeadlineCallout.remG4} left by G${fearlessHeadlineCallout.hitGame}).`
                      : `winning comfort pool (≥45% WR) is already shallow (${fearlessHeadlineCallout.totalComfort} proven ${fearlessHeadlineCallout.totalComfort === 1 ? "pick" : "picks"} entering G${fearlessHeadlineCallout.hitGame}).`}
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

      {/* Main Layout: Full-Width 12-Col in Practice (prevents Radar clipping!) | 8+4 Bento Split in Plan */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 min-w-0">
        {/* Main Col */}
        <div className={`${practiceMode ? "xl:col-span-12" : "xl:col-span-8"} space-y-4 min-w-0`}>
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

            <SeriesGameColumn
              isBo1={isBo1}
              isBo3={isBo3}
              numGames={numGames}
              visiblePlans={visiblePlans}
              gameComps={gameComps}
              seriesBlueprint={seriesBlueprint}
              monteCarloErosion={monteCarloErosion}
              safeInspectedIdx={safeInspectedIdx}
              onInspectGame={setInspectedGameIdx}
              ourTeam={ourTeam}
              oppTeam={oppTeam}
              ourTag={ourTag}
              activeOurLineup={activeOurLineup}
              activeOppLineup={activeOppLineup}
              issues={issues}
              cellAllocationTags={cellAllocationTags}
              editingCell={editingCell}
              onEditCell={(cell) => {
                setEditingCell(cell);
                setPickerSearch("");
              }}
              showOppRows={showOppRows}
              onToggleGameSelection={toggleGameSelection}
              onLaunchGame={handleLaunchGame}
              onOpenPlayerPool={onOpenPlayerPool}
              model={model}
              locale={locale}
            />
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

          {/* Target Priority Dumbbell lives exclusively on Prep to eliminate cross-tab duplication */}

          {bo5View === "budget" && inspectedGameBp && (
            <SeriesDeepDiveCard
              isBo1={isBo1}
              isBo3={isBo3}
              formatTag={formatTag}
              ourTeam={ourTeam}
              oppTeam={oppTeam}
              ourTag={ourTag}
              oppTag={oppTag}
              seriesBlueprint={seriesBlueprint}
              inspectedGameBp={inspectedGameBp}
              safeInspectedIdx={safeInspectedIdx}
              scorelinePcts={scorelinePcts}
              onSelectGameIdx={setInspectedGameIdx}
              onApplyPackageToGame={applyPackageToGame}
              onSetCellChamp={setCellChamp}
              onLaunchGame={handleLaunchGame}
              model={model}
              locale={locale}
            />
          )}
          {bo5View === "sim" && (
            <div
              className="bento-card rounded-[28px] p-6 space-y-5"
              data-testid="bo5-monte-carlo-scrim-section"
              data-mc-runtime={mcWorkerActive ? "worker" : "sync"}
            >
              <PoolErosionView
                isBo3={isBo3}
                numGames={numGames}
                formatTag={formatTag}
                ourTeam={ourTeam}
                ourLineup={activeOurLineup}
                monteCarloErosion={monteCarloErosion}
                mcWorkerActive={mcWorkerActive}
                seriesBlueprint={seriesBlueprint}
                deepSeriesComparison={deepSeriesComparison}
                onOpenPlayerPool={onOpenPlayerPool}
                locale={locale}
              />

              <PracticeOptimizerView
                isBo3={isBo3}
                format={format}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                scrimPrescription={scrimPrescription}
                monteCarloErosion={monteCarloErosion}
                seriesBlueprint={seriesBlueprint}
                practiceAdditions={practiceAdditions}
                vetoedPracticeKeys={skippedPracticeKeys}
                onAddPracticeChamps={onAddPracticeChamps}
                onRemovePracticeChamp={onRemovePracticeChamp}
                onClearPracticeChamps={onClearPracticeChamps}
                onVetoPracticeChamp={handleVetoPractice}
                onClearVetoedPractice={handleClearVetoes}
                onOpenPastePools={() => setPastePoolsOpen(true)}
                onOpenPlayerPool={onOpenPlayerPool}
                showLeagueRadar={practiceMode}
                teamsIndex={teamsIndex}
                onSelectOpponentAndPlan={onSelectOpponentAndPlan}
                onSelectOpponentOnly={onSelectOppTeam}
                model={model}
                locale={locale}
              />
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

        {/* Right 4 Cols: Sticky Real-Time Fearless Draft Linter + Compact Series Summary (Plan only; hidden in standalone Practice) */}
        {!practiceMode && (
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
                      title="Stage comfort picks (≥3 pro stage games)"
                      className="font-mono text-[#7DD3FC]"
                    >
                      {countPlayerComfortPicks(activeOurLineup[seriesSummary.ourShallowest.role])} comfort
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
                      title="Stage comfort picks (≥3 pro stage games)"
                      className="font-mono"
                    >
                      {countPlayerComfortPicks(activeOppLineup[fearlessHeadlineCallout.role])} comfort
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
        )}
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
