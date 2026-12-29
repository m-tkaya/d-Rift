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
  ClipboardCopy,
  Code2,
  Download,
  Eraser,
  Flame,
  Layers,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { SectionHeading, StageReveal, TeamCrest } from "./TacticalPrimitives";
import { Pp } from "./Term";
import { computeFearlessRoleCliff } from "@/lib/brief-engine";
import {
  autoFillBo5Series,
  classifyBo5SpendSaveDeny,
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
import { fmtWL, roleLabel, t } from "@/lib/i18n";
import {
  computeAllRolePinchSummary,
  computeCoordinatedCompPackages,
  computeMatchupDeepSeriesComparison,
  downloadCsvFile,
  downloadTextFile,
  formatBo5SelectionShort,
  formatRolePinchDirective,
  formatBo5SeriesPlanCsv,
  formatBo5SeriesPlanDriftDsl,
  formatScrimPrescriptionMarkdown,
  getSideOrderMatrixCell,
  resolveBo5GameSelection,
  summarizeBo5GameComps,
} from "@/lib/pro-coach";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
  TeamIndexCard,
} from "@/lib/types";

interface Bo5SeriesPlannerProps {
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  plans: Bo5GamePlan[];
  onChangePlans: (next: Bo5GamePlan[]) => void;
  liveGameNumber?: number;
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
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  plans,
  onChangePlans,
  liveGameNumber = 1,
  liveBurnedCount = 0,
  model,
  locale,
  onLaunchGameInCockpit,
}: Bo5SeriesPlannerProps) {
  const [editingCell, setEditingCell] = useState<{
    gameIdx: number;
    side: "our" | "opp";
    role: Role;
  } | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const [showOppRows, setShowOppRows] = useState(true);
  const [bo5View, setBo5View] = useState<"budget" | "pinch" | "sim">("budget");
  const [pinchSide, setPinchSide] = useState<"opp" | "our">("opp");
  const [pinchGame, setPinchGame] = useState<number>(4);
  const [pinchRole, setPinchRole] = useState<Role | null>(null);
  const [pinchBanCount, setPinchBanCount] = useState<number>(3);
  const [activeFillStrategy, setActiveFillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  >("comfort_first");
  const [copiedScrimPlan, setCopiedScrimPlan] = useState(false);

  const activeOurLineup = ourLineup ?? ourTeam.active_lineup;
  const activeOppLineup = oppLineup ?? oppTeam.active_lineup;

  const cellAllocationTags = useMemo(
    () =>
      classifyBo5SpendSaveDeny({
        plans,
        ourTeam,
        oppTeam,
        model,
        ourLineupOverride: activeOurLineup,
        oppLineupOverride: activeOppLineup,
      }),
    [plans, ourTeam, oppTeam, model, activeOurLineup, activeOppLineup]
  );

  const savedComfortStats = useMemo(
    () => countSavedComfortForG45(plans, ourTeam, model, activeOurLineup),
    [plans, ourTeam, model, activeOurLineup]
  );

  // Paket 2 + Package C: Deterministic N=2,000 Monte Carlo Pool Erosion + Weekly 4-Champ Scrim Rx
  // Uses a fast (<8ms) deterministic N=160 sync preview for SSR/first-paint parity so tab switches
  // never freeze the main thread, then upgrades off-thread to exact N=2,000 via Web Worker.
  const SYNC_PREVIEW_SIMS = 160;
  const syncMonteCarloErosion = useMemo(
    () =>
      simulateBo5PoolErosion({
        ourTeam,
        oppTeam,
        ourLineupOverride: activeOurLineup,
        oppLineupOverride: activeOppLineup,
        model,
        simulations: SYNC_PREVIEW_SIMS,
      }),
    [ourTeam, oppTeam, activeOurLineup, activeOppLineup, model]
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
      }),
    [ourTeam, oppTeam, activeOurLineup, activeOppLineup, model]
  );

  const [workerMcState, setWorkerMcState] = useState<{
    key: string;
    runtime: "worker" | "sync";
    erosion: Bo5PoolErosionReport;
    prescription: ScrimPrescriptionReport;
  } | null>(null);
  const mcWorkerRef = useRef<Worker | null>(null);
  const mcReqIdRef = useRef(0);
  const mcKey = `${ourTeam.team_id}:${oppTeam.team_id}:${ROLES.map((r) => activeOurLineup[r]?.player_id ?? "").join(",")}:${ROLES.map((r) => activeOppLineup[r]?.player_id ?? "").join(",")}`;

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
        setWorkerMcState({
          key: targetKey,
          runtime: "sync",
          erosion: simulateBo5PoolErosion({
            ourTeam,
            oppTeam,
            ourLineupOverride: activeOurLineup,
            oppLineupOverride: activeOppLineup,
            model,
            simulations: 2000,
          }),
          prescription: computeScrimPrescription({
            ourTeam,
            oppTeam,
            ourLineupOverride: activeOurLineup,
            oppLineupOverride: activeOppLineup,
            model,
            simulations: 2000,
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
      scheduleSyncUpgrade();
    };
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.addEventListener("messageerror", handleError);
    // Guarantee N=2,000 resolution even if a browser silently stalls module Workers
    watchdogTimer = setTimeout(() => {
      if (!settled && mcReqIdRef.current === reqId) {
        handleError();
      }
    }, 1200);
    worker.postMessage({
      id: reqId,
      ourTeam,
      oppTeam,
      ourLineupOverride: activeOurLineup,
      oppLineupOverride: activeOppLineup,
      model,
      simulations: 2000,
    });
    return () => {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      if (watchdogTimer !== null) clearTimeout(watchdogTimer);
      worker?.removeEventListener("message", handleMessage);
      worker?.removeEventListener("error", handleError);
      worker?.removeEventListener("messageerror", handleError);
    };
  }, [mcKey, ourTeam, oppTeam, activeOurLineup, activeOppLineup, model]);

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
        thinPickRiskPct: monteCarloErosion.g45ByRoleThinPickRiskPct[r] ?? 0,
      }))
      .sort((a, b) => b.thinPickRiskPct - a.thinPickRiskPct)[0];
  }, [monteCarloErosion]);

  useEffect(() => {
    setPinchRole(null);
    setEditingCell(null);
    setActiveFillStrategy("comfort_first");
  }, [ourTeam.team_id, oppTeam.team_id]);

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
        gameNumber: pinchGame,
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
      pinchGame,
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
    () => lintBo5Series(plans, ourTeam, oppTeam, model, locale, activeOurLineup),
    [plans, ourTeam, oppTeam, model, locale, activeOurLineup]
  );

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  // Track ALL game numbers where every champion is currently budgeted across Games 1..5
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
    for (const gp of plans) {
      for (const r of ROLES) {
        add(gp.ourPicks[r], gp.gameNumber);
        add(gp.oppExpected[r], gp.gameNumber);
      }
    }
    return m;
  }, [plans]);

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
      (a, b) => a.totalComfort - b.totalComfort || (a.byGameRemaining[4] ?? 0) - (b.byGameRemaining[4] ?? 0)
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

  const fearlessHeadlineCallout = useMemo(() => {
    const tightestOpp = [...enemyPoolCliff].sort((a, b) => {
      if (a.totalComfort !== b.totalComfort) return a.totalComfort - b.totalComfort;
      return (a.byGameRemaining[3] ?? 0) - (b.byGameRemaining[3] ?? 0);
    })[0];
    if (!tightestOpp) return null;
    const hitGame = tightestOpp.cliffGame ?? ((tightestOpp.byGameRemaining[3] ?? 9) <= 3 ? 4 : 5);
    const ourSameRolePl = activeOurLineup[tightestOpp.role];
    const ourAnchor = [...(ourSameRolePl?.pool ?? [])]
      .filter((p) => p.games >= 3)
      .sort((a, b) => b.raw_wr - a.raw_wr || b.games - a.games)[0];
    const g1OurPick = plans[0]?.ourPicks?.[tightestOpp.role];
    const g4OurPick = plans[3]?.ourPicks?.[tightestOpp.role];
    const g5OurPick = plans[4]?.ourPicks?.[tightestOpp.role];
    const ourComfortSet = new Set(
      (ourSameRolePl?.pool ?? []).filter((p) => p.games >= 3).map((p) => p.champion)
    );
    const reservedLateComfort =
      (g5OurPick && ourComfortSet.has(g5OurPick) && g5OurPick !== g1OurPick ? g5OurPick : null) ??
      (g4OurPick && ourComfortSet.has(g4OurPick) && g4OurPick !== g1OurPick ? g4OurPick : null) ??
      (activeFillStrategy === "save_comfort_g45" ? g5OurPick ?? g4OurPick ?? null : null);
    const savedInG45 = Boolean(
      activeFillStrategy === "save_comfort_g45" ||
        (reservedLateComfort && (!g1OurPick || !ourComfortSet.has(g1OurPick)))
    );
    const saveChamp = savedInG45
      ? reservedLateComfort ?? ourAnchor?.champion ?? g1OurPick
      : ourAnchor?.champion ?? g1OurPick;
    return {
      oppPlayer: tightestOpp.playerName,
      role: tightestOpp.role,
      totalComfort: tightestOpp.totalComfort,
      remG4: tightestOpp.byGameRemaining[3] ?? tightestOpp.totalComfort,
      hitGame,
      ourPlayer: ourSameRolePl?.player_name ?? roleLabel(tightestOpp.role, locale),
      saveChamp,
      savedInG45,
    };
  }, [enemyPoolCliff, activeOurLineup, plans, activeFillStrategy, locale]);

  const fearlessDirectivePinchByRole = useMemo(() => {
    if (pinchSide === "opp" && pinchGame === 4 && pinchBanCount === 3) {
      return pinchSummaryByRole;
    }
    return computeAllRolePinchSummary({
      team: oppTeam,
      lineup: activeOppLineup,
      plans,
      gameNumber: 4,
      banCount: 3,
      model,
      locale,
    });
  }, [
    pinchSide,
    pinchGame,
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
      });
      onChangePlans(mergeSelections(solved.plans));
      setActiveFillStrategy("optimal_hungarian");
      toast.success(
        `Optimal 25-slot Hungarian Spend/Save/Deny solved (${solved.denyCount} early DENY · ${solved.savedG45Count} SAVE G4–5 · 0 conflicts)`
      );
      return;
    }
    const generated = autoFillBo5Series(
      strategy,
      ourTeam,
      oppTeam,
      model,
      activeOurLineup,
      activeOppLineup
    );
    onChangePlans(mergeSelections(generated));
    setActiveFillStrategy(strategy);
    toast.success(
      strategy === "comfort_first"
        ? "Bo5 blueprint filled: Comfort First (0 Fearless conflicts)"
        : "Bo5 blueprint filled: Comfort reserved for Games 4–5"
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
    () => computeMatchupDeepSeriesComparison(ourTeam, oppTeam),
    [ourTeam, oppTeam]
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
    onChangePlans(
      ([1, 2, 3, 4, 5] as const).map((gn) => ({
        gameNumber: gn,
        ourPicks: {},
        oppExpected: {},
        notes: "",
      }))
    );
    setEditingCell(null);
    setActiveFillStrategy(null);
    if (hadAny) {
      toast.info("5-game Bo5 blueprint cleared", {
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

  // Multi-lane coordinated 2-4 slot comp packages for the first game with issues (or Game 3 default)
  const targetPackageGameIdx = useMemo(() => {
    const firstIssue = issues.find((it) => it.gameNumber >= 1 && it.gameNumber <= 5);
    if (firstIssue) return firstIssue.gameNumber - 1;
    const firstWarnIdx = gameComps.findIndex((gc) => gc.warnings.length > 0);
    return firstWarnIdx >= 0 ? firstWarnIdx : 2;
  }, [issues, gameComps]);

  const bo5CoordinatedPackages = useMemo(() => {
    const gp = plans[targetPackageGameIdx];
    if (!gp) return [];
    const burnedElsewhere = new Set<string>();
    plans.forEach((other, idx) => {
      if (idx === targetPackageGameIdx) {
        for (const ch of Object.values(other.oppExpected)) {
          if (ch) burnedElsewhere.add(ch);
        }
        return;
      }
      for (const ch of Object.values(other.ourPicks)) if (ch) burnedElsewhere.add(ch);
      for (const ch of Object.values(other.oppExpected)) if (ch) burnedElsewhere.add(ch);
    });
    return computeCoordinatedCompPackages({
      currentPicks: gp.ourPicks,
      oppPicks: Object.values(gp.oppExpected).filter((x): x is string => Boolean(x)),
      ourLineup: activeOurLineup,
      unavailable: burnedElsewhere,
      model,
      locale,
    });
  }, [plans, targetPackageGameIdx, activeOurLineup, model, locale]);

  const handleLaunchGame = (gameNumber: number) => {
    const priorBurns: Array<{ champion: string; gameNumber: number; teamId: string }> = [];
    const seenBurn = new Set<string>();
    for (const gp of plans) {
      if (gp.gameNumber >= gameNumber) break;
      for (const r of ROLES) {
        const ourCh = gp.ourPicks[r];
        if (ourCh && !seenBurn.has(ourCh)) {
          seenBurn.add(ourCh);
          priorBurns.push({ champion: ourCh, gameNumber: gp.gameNumber, teamId: ourTeam.team_id });
        }
        const oppCh = gp.oppExpected[r];
        if (oppCh && !seenBurn.has(oppCh)) {
          seenBurn.add(oppCh);
          priorBurns.push({ champion: oppCh, gameNumber: gp.gameNumber, teamId: oppTeam.team_id });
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
        return poolMap.has(c.name) || (c.role_probs[editingCell.role] ?? 0) >= 0.18;
      })
      .sort((a, b) => {
        const pa = poolMap.get(a.name)?.games ?? 0;
        const pb = poolMap.get(b.name)?.games ?? 0;
        if (pa !== pb) return pb - pa;
        return b.patch_presence - a.patch_presence;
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

  return (
    <div className="space-y-2.5">
      {/* Compact High-Signal Obsidian Blueprint Stage Header (fits 5 lanes cleanly above the fold!) */}
      <div className="obsidian-stage relative overflow-hidden rounded-2xl px-4 py-2.5 sm:px-5 sm:py-3 space-y-2">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] bg-gradient-to-r from-[#38BDF8] via-[#A78BFA] to-[#FB7185]"
        />
        {headerSplashChamp && (
          <ChampSplashBackdrop
            name={headerSplashChamp}
            ddKey={model.champions[headerSplashChamp]?.dd_key}
            variant="hero"
          />
        )}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
            <h1 className="font-broadcast text-[22px] sm:text-[28px] font-extrabold uppercase tracking-[-0.015em] text-white leading-none">
              {t(locale, "planner_title")}
            </h1>
            <p className="text-[12px] text-[#94A3B8] hidden md:inline">{t(locale, "planner_subtitle")}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="bento-glass inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px]">
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
              <span className="font-semibold text-[#7DD3FC]">{ourTeam.team_name}</span>
              <span className="text-[#64748B]">vs</span>
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
              <span className="font-semibold text-[#FDA4AF]">{oppTeam.team_name}</span>
            </div>
            <span className="bento-glass rounded-full px-3 py-1 font-mono text-[11px] text-[#CBD5E1] tabular-nums">
              {`${t(locale, "unique_champions_budgeted")}: `}
              <strong className="text-[#38BDF8] font-bold">{totalUniquePlanned}/50</strong>
            </span>
          </div>
        </div>

        {/* Plain-Language Fearless Cliff Strategic Strip (single unified CTA in action bar below — zero duplication!) */}
        {fearlessHeadlineCallout && (
          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 rounded-xl border border-[#A78BFA]/30 bg-[#A78BFA]/[0.09] px-3 py-1.5">
            <div data-testid="bo5-fearless-callout-text" className="flex items-start gap-2 min-w-0 flex-1">
              <Flame className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD] mt-0.5" />
              <div className="min-w-0 text-[12px] text-[#F1F5F9] leading-snug">
                <strong className="text-white">
                  {fearlessHeadlineCallout.oppPlayer}&apos;s ({roleLabel(fearlessHeadlineCallout.role, locale)})
                </strong>{" "}
                {fearlessHeadlineCallout.totalComfort === 0 ? (
                  <>
                    has 0 proven 3+g picks in this dataset — prioritize flexible comfort comps.
                  </>
                ) : (
                  <>
                    comfort thins by Game {fearlessHeadlineCallout.hitGame} (
                    {fearlessHeadlineCallout.totalComfort} → {fearlessHeadlineCallout.remG4} left by G4).
                    {fearlessHeadlineCallout.saveChamp && (
                      <>
                        {" "}
                        {fearlessHeadlineCallout.savedInG45 ? (
                          <>
                            <strong className="text-[#6EE7B7]">{fearlessHeadlineCallout.saveChamp}</strong> reserved for G4–5
                            {activeFillStrategy === "save_comfort_g45" && savedComfortStats.reservedTotal > 0
                              ? ` (${savedComfortStats.savedCount}/${savedComfortStats.reservedTotal})`
                              : ""}
                            .
                          </>
                        ) : (
                          <>
                            Save <strong className="text-[#C4B5FD]">{fearlessHeadlineCallout.saveChamp}</strong> for G4–5.
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
                <span className="ml-2 font-mono text-[10.5px] tabular-nums text-[#C4B5FD]">
                  · {formatRolePinchDirective(fearlessDirectivePinchByRole[fearlessHeadlineCallout.role], locale)}
                </span>
              </div>
            </div>

            <button
              type="button"
              data-testid="bo5-exec-strip"
              onClick={() => setBo5View("sim")}
              title="Open 2,000-series Pool Erosion curve & 4-Champion Scrim Prescription"
              className="tactical-btn inline-flex w-full lg:w-auto flex-wrap items-center justify-center gap-1.5 rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#E0F2FE] hover:bg-[#38BDF8]/22 cursor-pointer shrink-0 tabular-nums"
            >
              <Activity className="h-3 w-3 text-[#38BDF8]" />
              <span>
                G1→G5 Pool {monteCarloErosion.games[0]?.totalComfortMedian ?? 0}→
                {monteCarloErosion.games[4]?.totalComfortMedian ?? 0}
              </span>
              {topThinIceRole && (
                <span className="text-[#FCA5A5]">
                  · G4–5 Risk: {topThinIceRole.playerName} {Math.round(topThinIceRole.thinPickRiskPct)}% thin
                </span>
              )}
              <span className="text-[#6EE7B7]">
                · 4 Scrims −{scrimPrescription.totalTeamRiskReductionPp.toFixed(1)}%
              </span>
              <ArrowDown className="h-3 w-3 text-[#7DD3FC]" />
            </button>
          </div>
        )}

        {/* Unified Action & Strategy Bar */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2">
          <div data-tour="plan-autofill" className="scroll-mt-24 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={activeFillStrategy === "comfort_first"}
              onClick={() => handleAutoFill("comfort_first")}
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] cursor-pointer ${
                activeFillStrategy === "comfort_first"
                  ? "bg-white font-bold text-[#05070B] shadow-sm hover:bg-[#F1F5F9]"
                  : "bento-glass font-semibold text-white hover:bg-white/[0.14]"
              }`}
            >
              <Sparkles
                className={`h-3.5 w-3.5 ${
                  activeFillStrategy === "comfort_first" ? "text-[#0284C7]" : "text-[#38BDF8]"
                }`}
              />
              {t(locale, "autofill_comfort_first")}
            </button>
            <button
              type="button"
              aria-pressed={activeFillStrategy === "save_comfort_g45"}
              onClick={() => handleAutoFill("save_comfort_g45")}
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] cursor-pointer ${
                activeFillStrategy === "save_comfort_g45"
                  ? "bg-white font-bold text-[#05070B] shadow-sm hover:bg-[#F1F5F9]"
                  : "bento-glass font-semibold text-white hover:bg-white/[0.14]"
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  activeFillStrategy === "save_comfort_g45" ? "text-[#7C3AED]" : "text-[#38BDF8]"
                }`}
              />
              <span>Save for Games 4–5</span>
              {activeFillStrategy === "save_comfort_g45" && savedComfortStats.reservedTotal > 0 && (
                <span className="rounded-full bg-[#7C3AED]/15 px-1.5 py-px font-mono text-[10px] font-bold text-[#6D28D9] tabular-nums">
                  {savedComfortStats.savedCount}/{savedComfortStats.reservedTotal}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={activeFillStrategy === "optimal_hungarian"}
              onClick={() => handleAutoFill("optimal_hungarian")}
              title="Exact 25-slot Kuhn-Munkres (Hungarian) linear assignment balancing early DENY burns against Game 4–5 comfort insurance."
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] cursor-pointer ${
                activeFillStrategy === "optimal_hungarian"
                  ? "bg-[#10B981] font-bold text-[#05070B] shadow-sm hover:bg-[#34D399]"
                  : "border border-[#10B981]/28 bg-[#10B981]/8 font-medium text-[#6EE7B7]/85 hover:bg-[#10B981]/18 hover:text-[#6EE7B7]"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Optimal Spend / Save / Deny</span>
            </button>
            <span
              aria-hidden="true"
              className="hidden sm:inline-block h-5 w-px bg-white/[0.12] mx-0.5"
            />
            <button
              type="button"
              onClick={handleClear}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.16] hover:text-white cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
              {t(locale, "clear_series_plan")}
            </button>
            <button
              type="button"
              onClick={() => {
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
                downloadCsvFile(csv, `d-rift-bo5-${slug}.csv`);
                toast.success("5-game Bo5 Series Plan exported to CSV (Excel-ready).", {
                  id: "bo5-csv",
                  duration: 2200,
                });
              }}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.15] bg-white/[0.06] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.12] hover:text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{t(locale, "export_csv_btn")}</span>
            </button>
            <button
              type="button"
              data-testid="export-drift-dsl-btn"
              onClick={() => {
                const dsl = formatBo5SeriesPlanDriftDsl({
                  ourTeam,
                  oppTeam,
                  plans,
                });
                const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "");
                downloadTextFile(dsl, `${slug}-bo5.drift`, "text/plain;charset=utf-8;");
                toast.success("Exported .drift DSL — open in JetBrains IDE for live PSI linting & Alt+Enter fixes.", {
                  id: "bo5-drift-dsl",
                  duration: 2400,
                });
              }}
              title="Export 5-game Hard Fearless plan as custom .drift DSL for JetBrains PyCharm / IntelliJ / WebStorm"
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#A78BFA]/35 bg-[#A78BFA]/12 px-3 py-1.5 text-[12px] font-medium text-[#DDD6FE] hover:bg-[#A78BFA]/22 hover:text-white cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5 text-[#C4B5FD]" />
              <span>Export .drift</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowOppRows((v) => !v)}
            className={`tactical-btn rounded-full border px-3 py-1 font-mono text-[11px] font-medium cursor-pointer ${
              showOppRows
                ? "border-[#38BDF8]/45 bg-[#38BDF8]/18 text-[#E0F2FE]"
                : "border-white/[0.15] bg-white/[0.05] text-[#CBD5E1] hover:text-white"
            }`}
          >
            {showOppRows ? "Hide Opp Expected" : "Show Opp Expected"}
          </button>
        </div>
      </div>

      {/* Top-Level Bo5 Sub-View Switcher (Surfaces Role Pinch, Pool Cliff & Pool Erosion in 1 Click Above the Fold!) */}
      <div
        role="tablist"
        aria-label="Bo5 Series Planner views"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] px-2.5 py-1.5"
      >
        <div className="inline-flex flex-wrap items-center gap-1">
          {(() => {
            const pinchAlertCount = Object.values(pinchSummaryByRole).filter(
              (r) => r.severity !== "safe"
            ).length;
            return (
              [
                ["budget", "Series Budget (G1–5)", `${plans.length * 5} slots`],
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
                    ? "bg-[#0E1014] text-white shadow-xs"
                    : "text-[#475569] hover:bg-white hover:text-[#0F172A]"
                }`}
              >
                <span>{label}</span>
                <span
                  className={`rounded-md px-1.5 py-px font-mono text-[9.5px] font-bold tabular-nums ${
                    active ? "bg-white/15 text-[#E2E8F0]" : "bg-[#EEF0F4] text-[#475569]"
                  }`}
                >
                  {badge}
                </span>
              </button>
            );
          })}
        </div>
        <span className="hidden md:inline text-[11px] text-[#64748B]">
          Sticky Fearless Linter &amp; Series Summary stay live on the right across all views
        </span>
      </div>

      {/* Main 2-Column Bento Layout: Active Bo5 View + Sticky Live Fearless Linter */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 min-w-0">
        {/* Left 8 Cols: Active Bo5 Sub-View */}
        <div className="xl:col-span-8 space-y-4 min-w-0">
          {bo5View === "budget" && (
          <div className="bento-card rounded-2xl p-3 sm:p-3.5 max-w-full overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <div>
                <h2 className="font-display text-[15px] font-bold text-[#0F172A]">
                  {ourTeam.team_name} — 5-Game Lane Budget
                </h2>
                <p className="text-[11.5px] text-[#64748B]">
                  Click any cell to swap, or jump into Game k with prior games burned ·{" "}
                  <span className="font-mono text-[10.5px]">
                    <strong className="text-[#B45309]">STEAL</strong> = early burn to deny opp ·{" "}
                    <strong className="text-[#6D28D9]">SAVE</strong> = G4–5 anchor ·{" "}
                    <strong className="text-[#475569]">SPEND</strong> = stage staple
                  </span>
                </p>
              </div>
              <span className="lg:hidden font-mono text-[10px] font-semibold text-[#64748B]">
                Swipe → Games 3–5
              </span>
            </div>

            <div className="min-w-[640px]">
              {/* Compact Single-Row Column Headers (Game 1..5) */}
              <div className="grid grid-cols-[118px_repeat(5,1fr)] gap-1.5 mb-1.5">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] self-end pb-1">
                  Lane / Starter
                </div>
                {plans.map((gp, gi) => {
                  const gc = gameComps[gi];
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
                      : "0g";
                  const oppWrNote =
                    oppCell.wrPct !== null
                      ? `${oppCell.wrPct}% (${oppCell.wins}-${oppCell.losses})`
                      : "0g";
                  const selTooltip = `Game ${gp.gameNumber} First Selection: ${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)} · ${ourTeam.team_name} ${ourWrNote} vs ${oppTeam.team_name} ${formatBo5SelectionShort(sel.ourMapSide === "blue" ? "red" : "blue", !sel.ourIsFirstPick)} ${oppWrNote}. Click B/R or FP/SP independently.`;
                  const stageEdgeCls =
                    gi === 4
                      ? "border-t-2 border-t-[#FB7185] shadow-[0_-4px_18px_-8px_rgba(244,63,94,0.45)]"
                      : gi === 3
                        ? "border-t-2 border-t-[#F59E0B]"
                        : gi === 2
                          ? "border-t-2 border-t-[#A78BFA]"
                          : "border-t-2 border-t-[#38BDF8]/70";
                  return (
                    <div
                      key={gp.gameNumber}
                      className={`studio-tile min-w-0 overflow-hidden flex flex-col gap-1 rounded-xl px-1.5 py-1.5 ${stageEdgeCls}`}
                    >
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <span className="inline-flex items-center gap-0.5 font-broadcast text-[14px] font-bold uppercase tracking-wide text-white leading-none shrink-0">
                          <span>G{gp.gameNumber}</span>
                          {gi === 4 && (
                            <span
                              title="Game 5 Decider (Silver Scrapes — 40 prior picks burned)"
                              className="rounded bg-[#F43F5E]/20 px-1 py-px font-mono text-[7.5px] font-bold tracking-wider text-[#FDA4AF] cursor-help"
                            >
                              FINAL
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleLaunchGame(gp.gameNumber)}
                          title={`Open Game ${gp.gameNumber} in Live Draft (${formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick)}) with Games 1–${gp.gameNumber - 1} auto-burned`}
                          className="tactical-btn inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 rounded-full border border-[#38BDF8]/55 bg-[#38BDF8]/22 px-1.5 py-0.5 text-[9.5px] font-bold text-white hover:bg-[#38BDF8] hover:text-[#05070B] cursor-pointer"
                        >
                          <Play className="h-2.5 w-2.5 fill-current shrink-0" />
                          <span>Draft</span>
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="inline-flex items-center gap-0.5 shrink-0" title={selTooltip}>
                          <button
                            type="button"
                            data-testid={`bo5-g${gp.gameNumber}-side-btn`}
                            aria-label={`Game ${gp.gameNumber} map side: ${sel.ourMapSide === "blue" ? "Blue" : "Red"} (click to switch)`}
                            onClick={() => toggleGameSelection(gi, "side")}
                            className={`rounded px-1 py-px font-mono text-[8.5px] font-extrabold uppercase cursor-pointer transition-colors ${
                              sel.ourMapSide === "blue"
                                ? "bg-[#2563EB]/35 text-[#93C5FD] border border-[#3B82F6]/45 hover:bg-[#2563EB]/55"
                                : "bg-[#DC2626]/35 text-[#FCA5A5] border border-[#EF4444]/45 hover:bg-[#DC2626]/55"
                            }`}
                          >
                            {sel.ourMapSide === "blue" ? "B" : "R"}
                          </button>
                          <button
                            type="button"
                            data-testid={`bo5-g${gp.gameNumber}-order-btn`}
                            aria-label={`Game ${gp.gameNumber} pick order: ${sel.ourIsFirstPick ? "1st Pick" : "2nd Pick"} (click to switch)`}
                            onClick={() => toggleGameSelection(gi, "order")}
                            className={`rounded px-1 py-px font-mono text-[8.5px] font-extrabold uppercase cursor-pointer transition-colors ${
                              sel.ourIsFirstPick
                                ? "bg-white/90 text-[#0E1014] hover:bg-white"
                                : "bg-white/[0.1] text-[#CBD5E1] border border-white/[0.14] hover:bg-white/[0.18]"
                            }`}
                          >
                            {sel.ourIsFirstPick ? "FP" : "SP"}
                          </button>
                        </div>
                        {gc && gc.ready ? (
                          <div className="flex items-center gap-1 min-w-0">
                            <span
                              title={gc.fullLabel}
                              className="truncate rounded bg-white/[0.06] px-1 py-px font-mono text-[8.5px] font-semibold text-[#E2E8F0]"
                            >
                              {gc.shortLabel}
                            </span>
                            {gc.warnings.length > 0 ? (
                              <span
                                title={gc.warnings.map((w) => w.label).join(" · ")}
                                className="inline-flex items-center gap-0.5 shrink-0 rounded border border-amber-400/40 bg-amber-500/15 px-1 py-px font-mono text-[8px] font-bold text-amber-200"
                              >
                                <ShieldAlert className="h-2.5 w-2.5 shrink-0" />
                                <span>{gc.warnings.length}</span>
                              </span>
                            ) : (
                              <span
                                title="Frontline, engage & damage balanced"
                                className="shrink-0 rounded border border-[#10B981]/35 bg-[#10B981]/14 px-1 py-px font-mono text-[8px] font-bold text-[#6EE7B7]"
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
                      className="grid grid-cols-[118px_repeat(5,1fr)] gap-1.5 items-stretch"
                    >
                      {/* Lane Label */}
                      <div className="studio-tile rounded-xl px-2.5 py-1 flex flex-col justify-center">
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

                      {/* Game 1..5 Cells */}
                      {plans.map((gp, gi) => {
                        const chOur = gp.ourPicks[r];
                        const chOpp = gp.oppExpected[r];
                        const cellIssue = issues.find(
                          (is) => is.gameNumber === gp.gameNumber && is.role === r && is.champion === chOur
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
                                    <div className="truncate text-[11.5px] font-semibold text-white leading-tight">
                                      {chOur}
                                    </div>
                                    <div className="flex items-center gap-1 mt-0.5">
                                      {cellIssue ? (
                                        <span
                                          className={`truncate font-mono text-[8.5px] font-bold ${
                                            cellIssue.severity === "error" ? "text-[#FB7185]" : "text-amber-300"
                                          }`}
                                        >
                                          {cellIssue.severity === "error" ? "Conflict!" : "Ban risk"}
                                        </span>
                                      ) : allocTag ? (
                                        <span
                                          className={`rounded px-1 py-px font-mono text-[8px] font-bold uppercase tracking-tight ${
                                            allocTag.tag === "deny"
                                              ? "bg-amber-500/22 text-amber-200"
                                              : allocTag.tag === "save_g45"
                                                ? "bg-[#A78BFA]/25 text-[#DDD6FE]"
                                                : "bg-white/[0.08] text-[#94A3B8]"
                                          }`}
                                        >
                                          {allocTag.tag === "deny"
                                            ? "STEAL"
                                            : allocTag.tag === "save_g45"
                                              ? "SAVE"
                                              : allocTag.label}
                                        </span>
                                      ) : null}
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
                                    <span className="truncate font-mono text-[10px] text-[#94A3B8]">
                                      vs {chOpp}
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
                          <div className="font-mono text-[9.5px] text-[#94A3B8]">
                            {poolEntry
                              ? `${poolEntry.games}g · ${Math.round(poolEntry.raw_wr * 100)}%`
                              : `${Math.round(champ.patch_presence * 100)}% meta`}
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
                      Series Pool Erosion (G1 → G5)
                    </h2>
                    <span
                      title="Deterministic Mulberry32 Monte Carlo Web Worker engine"
                      className="rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#7DD3FC] tabular-nums"
                    >
                      {monteCarloErosion.simulations.toLocaleString("en-US")} Series · {mcWorkerActive ? "Live Worker" : "Seeded"}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
                    Simulates 2,000 Hard Fearless series to forecast {ourTeam.team_name}&apos;s remaining 3+ game comfort picks (median + 10th–90th percentile band) and Thin-Pick Risk (forced onto &lt;5 pro-game picks).
                  </p>
                </div>

                {/* Elo-Derived Dynamic Bo5 Series Reach Probs */}
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                  <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                    P(G4) <strong className="text-white">{(monteCarloErosion.reach.reachProbs[3] * 100).toFixed(1)}%</strong>
                  </span>
                  <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#CBD5E1]">
                    P(G5) <strong className="text-[#7DD3FC]">{(monteCarloErosion.reach.reachProbs[4] * 100).toFixed(1)}%</strong>
                  </span>
                  <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#94A3B8]">
                    E[G] <strong className="text-white">{monteCarloErosion.reach.expectedGames.toFixed(2)}</strong>
                  </span>
                </div>
              </div>

              {/* Clean SVG Curve: Total Team Remaining Comfort (Median + P10-P90 Shaded Band) */}
              {(() => {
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
                  ...monteCarloErosion.games.map((g) => g.totalComfortP90)
                );
                const xFor = (i: number) => padL + (i / 4) * plotW;
                const yFor = (v: number) => padT + plotH - (v / maxVal) * plotH;

                const medPts = monteCarloErosion.games.map((g, i) => `${xFor(i).toFixed(1)},${yFor(g.totalComfortMedian).toFixed(1)}`);
                const upperPts = monteCarloErosion.games.map((g, i) => `${xFor(i).toFixed(1)},${yFor(g.totalComfortP90).toFixed(1)}`);
                const lowerPts = [...monteCarloErosion.games]
                  .reverse()
                  .map((g, revIdx) => {
                    const i = 4 - revIdx;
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
                      aria-label={`${ourTeam.team_name} Monte Carlo Pool Erosion G1 to G5 curve`}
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

                      {monteCarloErosion.games.map((g, i) => {
                        const cx = xFor(i);
                        const cy = yFor(g.totalComfortMedian);
                        const reachPct = Math.round(g.reachProb * 100);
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

              {/* Per-Role Game 4-5 Thin-Pick Risk (<5g) Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums">
                {ROLES.map((r) => {
                  const g1 = monteCarloErosion.games[0].byRole[r];
                  const g5 = monteCarloErosion.games[4].byRole[r];
                  const g45Risk = monteCarloErosion.g45ByRoleThinPickRiskPct[r];
                  const highRisk = g45Risk >= 55;
                  const medRisk = g45Risk >= 30 && g45Risk < 55;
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
                          {g45Risk.toFixed(0)}% &lt;5g
                        </span>
                      </div>
                      <div className="truncate font-sans text-[12px] font-bold text-white">
                        {g1.playerName}
                      </div>
                      <div className="text-[10px] text-[#94A3B8]">
                        G1 {g1.median} → G5 {g5.median}{" "}
                        <span className="text-[#64748B]">({g5.p10}–{g5.p90})</span>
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
                      Deep-Series Reality Check (G1–2 → Fearless G3–5)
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
                            <span className="text-[#94A3B8]">G3–5:</span>{" "}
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
                            Active Regime G3+ (n={data.regimeDna.games}g):{" "}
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
                    4 strictly role-legal (&ge;25% lane share), under-5g pro-meta champions paired with verified teammate pro synergies that cut {ourTeam.team_name}&apos;s Game 4–5 Thin-Pick Risk the most.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-3 py-1.5 font-mono text-[11px] tabular-nums">
                    <span className="text-[#94A3B8]">G4–5 Thin-Pick Risk:</span>
                    <span className="text-[#CBD5E1]">{scrimPrescription.baselineTeamG45RiskPct.toFixed(1)}%</span>
                    <span className="text-[#64748B]">→</span>
                    <strong className="text-[#34D399]">{scrimPrescription.projectedTeamG45RiskPct.toFixed(1)}%</strong>
                    <span className="rounded bg-[#10B981]/25 px-1.5 py-0.5 font-bold text-[#6EE7B7]">
                      −{scrimPrescription.totalTeamRiskReductionPp.toFixed(1)}
                      <Pp />
                    </span>
                  </div>

                  <button
                    type="button"
                    data-testid="copy-scrim-plan-btn"
                    onClick={async () => {
                      const md = formatScrimPrescriptionMarkdown({
                        ourTeamName: ourTeam.team_name,
                        oppTeamName: oppTeam.team_name,
                        prescription: scrimPrescription,
                        reach: monteCarloErosion.reach,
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
                        <div className="rounded-lg border border-[#10B981]/35 bg-[#10B981]/14 px-2 py-0.5 text-[11px] font-bold text-[#34D399]">
                          −{item.riskReductionPp.toFixed(1)}
                          <Pp /> risk
                        </div>
                        <div className="mt-0.5 text-[9.5px] text-[#94A3B8]">
                          {roleLabel(item.role, locale)} lane · {item.currentGames} games now · {item.patchPresencePct.toFixed(0)}% meta
                        </div>
                      </div>
                    </div>

                    {item.synergyPartner && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.07] px-2.5 py-1.5 text-[11px]">
                        <span className="text-[#E0F2FE] truncate">
                          Pro Synergy:{" "}
                          <strong>
                            {item.synergyPartner.teammateName}&apos;s {item.synergyPartner.partnerChampion}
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
                  {[1, 2, 3, 4, 5].map((gn) => {
                    const active = pinchGame === gn;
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
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
                    {pinchGame === 1
                      ? "Prior Burns (Game 1 — None)"
                      : pinchGame === 2
                        ? `Prior Burns (Game 1) (${activePinch.burnedPrior.length})`
                        : `Prior Burns (Games 1–${pinchGame - 1}) (${activePinch.burnedPrior.length})`}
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
                        ? "0 comfort left — forced onto 1–2g fallbacks!"
                        : "0 comfort & 0 fallbacks left — forced completely off-pool!"}
                    </div>
                  )}
                  {activePinch.survivingFallback.length > 0 && (
                    <div className="pt-1 border-t border-white/[0.06] text-[10.5px] text-[#94A3B8]">
                      <span>Fallbacks (1–2g): </span>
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
                    <strong>First Selection (B1/FP1)</strong> in Game {pinchGame} to blind-lock{" "}
                    <strong className="text-white">
                      {protectedPick ?? `${activePinch.playerName}'s top comfort`}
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

          {/* Opponent Fearless Pool Cliff Timeline */}
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={`${oppTeam.team_name} — ${t(locale, "enemy_pool_cliff_heading")}`}
              subtitle="Remaining unburned 3+ game comfort champions for each opposing starter as your Bo5 plan progresses."
            />
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              {enemyPoolCliff.map((lane) => {
                const g5Left = lane.byGameRemaining[4] ?? 0;
                const danger = g5Left <= 1;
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
                        Game 5: {g5Left} left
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
              title={t(locale, "meta_role_cliff_heading")}
              subtitle="Unburned active-patch Tier-1 meta champions (≥14% presence) remaining per lane from Game 1 to Game 5."
            />
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono text-[10.5px] tabular-nums">
              {metaRoleCliff.map((mc) => {
                const g5Left = mc.byGameRemaining[4] ?? 0;
                const low = g5Left <= 3;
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
                        {g5Left}/{mc.totalMeta}
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-5 gap-1 text-center">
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
                <span>{t(locale, "linter_clean")}</span>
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
                          setCellChamp(issue.gameNumber - 1, "our", issue.role!, issue.suggestedSwap!);
                          toast.success(
                            `Swapped Game ${issue.gameNumber} ${roleLabel(issue.role!, locale)} → ${issue.suggestedSwap}`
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

            {/* Multi-Lane Coordinated Comp Packages (2–4 Slot Atomic Pivots) */}
            {bo5CoordinatedPackages.length > 0 && (
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[#C4B5FD]">
                    <Sparkles className="h-3.5 w-3.5 text-[#A78BFA]" />
                    <span>
                      Game {targetPackageGameIdx + 1}{" "}
                      {issues.length === 0
                        ? "Optional Synergy Upgrade (2–4 Slots)"
                        : "Multi-Lane Packages (2–4 Slots)"}
                    </span>
                  </span>
                </div>
                <div className="space-y-2">
                  {bo5CoordinatedPackages.map((pkg) => (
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
                      <p className="text-[11px] leading-snug text-[#CBD5E1]">{pkg.rationale}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {(Object.entries(pkg.changes) as Array<[Role, string]>).map(([r, ch]) => (
                            <span
                              key={`${pkg.id}-${r}`}
                              className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-white"
                            >
                              <span className="text-[#7DD3FC] uppercase">{roleLabel(r, locale)}</span>
                              <span>→ {ch}</span>
                            </span>
                          ))}
                        </div>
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
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Compact Series Readiness Summary Card (Eliminates right-column dead space) */}
          <div className="bento-card rounded-[28px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="font-display text-[15px] font-bold text-white">Series Summary</h3>
              </div>
              <span className="rounded-full bg-white/[0.06] border border-white/[0.09] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#7DD3FC] tabular-nums">
                {totalUniquePlanned}/50
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[12px] tabular-nums">
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10.5px] text-[#94A3B8]">Planned Slots</div>
                <div className="mt-1 font-broadcast text-[22px] font-bold text-white leading-none">
                  {seriesSummary.filledOur}/25
                </div>
                <div className="mt-1 text-[10.5px] text-[#64748B]">
                  Opp: {seriesSummary.filledOpp}/25
                </div>
              </div>

              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10.5px] text-[#94A3B8]">Balanced Comps</div>
                <div className="mt-1 font-broadcast text-[22px] font-bold text-[#34D399] leading-none">
                  {seriesSummary.balancedGames}/5
                </div>
                <div className="mt-1 text-[10.5px] text-[#64748B]">Front · Engage · AD/AP</div>
              </div>
            </div>

            <div className="space-y-2 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5 text-[12px]">
              {seriesSummary.ourShallowest && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">Our tightest pool</span>
                  <span className="font-semibold text-white truncate">
                    {seriesSummary.ourShallowest.playerName} ({roleLabel(seriesSummary.ourShallowest.role, locale)}) ·{" "}
                    <span className="font-mono text-[#7DD3FC]">
                      {seriesSummary.ourShallowest.totalComfort} champs
                    </span>
                  </span>
                </div>
              )}
              {fearlessHeadlineCallout && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">Opp tightest pool</span>
                  <span className="font-semibold text-[#FDA4AF] truncate">
                    {fearlessHeadlineCallout.oppPlayer} ({roleLabel(fearlessHeadlineCallout.role, locale)}) ·{" "}
                    <span className="font-mono">{fearlessHeadlineCallout.totalComfort} champs</span>
                  </span>
                </div>
              )}
              {activeFillStrategy === "save_comfort_g45" && savedComfortStats.reservedTotal > 0 && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                  <span className="text-[#94A3B8]">Games 4–5 comfort saved</span>
                  <span className="font-mono font-semibold text-[#6EE7B7] tabular-nums">
                    {savedComfortStats.savedCount}/{savedComfortStats.reservedTotal} top-2
                  </span>
                </div>
              )}
            </div>

            {liveBurnedCount > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#A78BFA]/30 bg-[#A78BFA]/10 px-3 py-2 text-[11.5px] text-[#E9D5FF]">
                <span>Live Draft Synced</span>
                <span className="font-mono font-semibold tabular-nums">
                  Game {liveGameNumber} active · {liveBurnedCount} Fearless burned
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => handleLaunchGame(liveGameNumber > 1 ? liveGameNumber : 1)}
              className="tactical-btn flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#2563EB] to-[#0284C7] px-4 py-2.5 text-[13px] font-bold text-white shadow-[0_10px_28px_-8px_rgba(37,99,235,0.55)] hover:from-[#1D4ED8] hover:to-[#0369A1] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current text-white" />
              <span>
                {liveGameNumber > 1
                  ? `Continue Game ${liveGameNumber} Live Draft`
                  : "Launch Game 1 Live Draft"}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
