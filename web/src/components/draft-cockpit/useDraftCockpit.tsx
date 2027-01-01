"use client";

import { presenceLabel } from "@/lib/meta-window";
import { stageRecordFromWr } from "@/lib/player-data";
import type { SeriesFillStrategy } from "@/lib/draft/series-sim";
import type { Bo5GamePlan } from "@/lib/types";
import { isWinPctSupported } from "@/lib/draft/comp-audit";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  type CompletedSeriesGameSnapshot
} from "../LiveDraftTimeline";
import {
  type GridSortMode,
  type HoverWinPreview
} from "../cockpit/ChampionGrid";
import type { ShotClockState } from "../cockpit/DraftShotClock";
import { computeLiveFearlessPressure } from "@/lib/brief-engine";
import { evSizeLabel } from "@/lib/draft/ev-size";
import {
  getRelevantCoachNotes,
  type CoachNote,
  type CoachNoteScope,
} from "@/lib/coach-notes";
import type {
  AiOpponentStrategy,
  DraftEdgeBreakdown
} from "@/lib/draft-engine";
import {
  applyScrimIntelOverlay,
  buildOpponentLockInIntel,
  buildTurnCalibrationReceipt,
  computeBot2v2MatchupRead,
  computeCockpitHeroPipeline,
  computeCompWinCondition,
  computeCoordinatedCompPackages,
  computeCrossLaneMapPressure,
  computeCrossRoleCompBlueprints,
  computeFiveAxisCompAudit,
  computeLaneMatchupReads,
  computeMatchupDeepSeriesComparison,
  computePickStealRisk,
  computeRolePriorityAdvisor,
  computeTwoPlyCounterReply,
  findDeniedOpponentFallbacks, buildDraftVerdict,
  formatDraftReviewMarkdown, getTeamScrimIntel,
  matchesCoachGridFilter,
  matchesFearlessVaultMetaClass,
  type CoachDraftFocus, type CoachGridFilter,
  type DraftBranchId,
  type DraftBranchSnapshot,
  type PickStealRisk,
  type ScrimAwareSuggestion,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
  type TurnCalibrationReceipt,
  type TwoPlyReplyRead
} from "@/lib/pro-coach";
import {
  advise2026FirstSelection,
  auditProDraftReplay,
  build20TurnSchedule,
  chooseContextualAiMove,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead, detectDuoLockThreats,
  diagnoseOpponentBan,
  recommendSlotActions,
  resolveMatchupEra,
  resolveTeamRolesAndFlex, ROLES
} from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import { getChampionAliases, scoreEntityMatch } from "@/lib/search-engine";
import type {
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  Empirical2026FirstSelection,
  FearlessBurnRecord,
  FilmRoomQuery,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseSeries,
  TeamDossier,
  TeamIndexCard,
  ValidationReportBundle,
} from "@/lib/types";

export interface DraftCockpitViewProps {
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  onOpenTeamPicker?: (side: "our" | "opp") => void;
  onOpenFilmRoom?: (q: FilmRoomQuery) => void;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  onPrintStageSheet?: () => void;
  completedGames?: Record<number, CompletedSeriesGameSnapshot>;
  inspectedGameNumber?: number | null;
  onSelectGameTab?: (gameNum: number | null) => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSwapTeams: () => void;
  gameNumber: number;
  seriesFormat?: "bo1" | "bo3" | "bo5";
  onChangeSeriesFormat?: (fmt: "bo1" | "bo3" | "bo5") => void;
  seriesScore?: { our: number; opp: number };
  ourMapSide: MapSide;
  setOurMapSide: (side: MapSide) => void;
  ourIsFirstPick: boolean;
  setOurIsFirstPick: (fp: boolean) => void;
  schedule: DraftTurnSlot[];
  actions: string[];
  setActions: React.Dispatch<React.SetStateAction<string[]>>;
  undoStack?: string[][];
  setUndoStack?: React.Dispatch<React.SetStateAction<string[][]>>;
  redoStack?: string[][];
  setRedoStack?: React.Dispatch<React.SetStateAction<string[][]>>;
  coachFocus?: CoachDraftFocus;
  setCoachFocus?: React.Dispatch<React.SetStateAction<CoachDraftFocus>>;
  aiRankMode?: "policy" | "ev";
  setAiRankMode?: React.Dispatch<React.SetStateAction<"policy" | "ev">>;
  ourRoleOverrides?: Partial<Record<string, Role>>;
  setOurRoleOverrides?: React.Dispatch<React.SetStateAction<Partial<Record<string, Role>>>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  setOppRoleOverrides?: React.Dispatch<React.SetStateAction<Partial<Record<string, Role>>>>;
  burnedFearless: FearlessBurnRecord[];
  priorSeriesBans: Record<string, string[]>;
  onCompleteGame: (
    ourWon: boolean,
    nextConfig?: { nextMapSide?: MapSide; nextIsFirstPick?: boolean; nextPlans?: Bo5GamePlan[] }
  ) => void;
  onResetGame: () => void;
  onResetSeries?: () => void;
  onTryGame3Fearless?: () => void;
  /** Opens the between-game screen from outside, for the "You lost Game 1" example. */
  openTransition?: { ourWon: boolean } | null;
  onTransitionOpened?: () => void;
  seriesPlans?: Bo5GamePlan[];
  seriesFillStrategy?: SeriesFillStrategy | null;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number) => void;
  activeReplayGame?: { series: ShowcaseSeries; gameIdx: number } | null;
  onCloseReplay?: () => void;
  initialAuditOpen?: boolean;
  autoOpponent?: boolean;
  onToggleAutoOpponent?: (next: boolean) => void;
  coachNotes?: CoachNote[];
  onAddCoachNote?: (scope: CoachNoteScope, target: string, text: string) => void;
  onDeleteCoachNote?: (id: string) => void;
  scrimIntel?: ScrimIntelEntry[];
  onAddScrimIntel?: (entry: {
    teamId: string;
    teamName: string;
    playerName: string;
    role: Role;
    champion: string;
    threat: ScrimThreatLevel;
    note?: string;
  }) => void;
  onAddScrimIntelBatch?: (
    entries: Array<{
      teamId: string;
      teamName: string;
      playerName: string;
      role: Role;
      champion: string;
      threat: ScrimThreatLevel;
      note?: string;
    }>
  ) => void;
  onDeleteScrimIntel?: (id: string) => void;
  activeBlueprint?: Partial<Record<Role, string>> | null;
  activeBlueprintFormat?: "bo3" | "bo5";
  onPinBlueprint?: (blueprint: Partial<Record<Role, string>>) => void;
  onClearBlueprint?: () => void;
  branches?: Partial<Record<DraftBranchId, DraftBranchSnapshot>>;
  onChangeBranches?: React.Dispatch<
    React.SetStateAction<Partial<Record<DraftBranchId, DraftBranchSnapshot>>>
  >;
  branchNames?: Record<DraftBranchId, string>;
  onChangeBranchNames?: React.Dispatch<React.SetStateAction<Record<DraftBranchId, string>>>;
  showcaseSeries: ShowcaseSeries[];
  comfortSlider: number;
  setComfortSlider: (v: number) => void;
  model: DraftModelBundle;
  validation?: ValidationReportBundle;
  empirical2026: Empirical2026FirstSelection;
  top5Pct?: string;
  winLogLoss?: string;
  eloSideLogLoss?: string;
  metaWindow: string;
  locale: Locale;
}

/** All state, derived reads and handlers of the live draft screen. The screen parts only render what this returns. */
export function useDraftCockpit({
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  onOpenTeamPicker,
  onOpenFilmRoom,
  onOpenPlayerPool,
  onPrintStageSheet,
  completedGames = {},
  inspectedGameNumber = null,
  onSelectGameTab,
  onSwapTeams,
  gameNumber,
  seriesFormat = "bo5",
  onChangeSeriesFormat,
  seriesScore = { our: 0, opp: 0 },
  ourMapSide,
  setOurMapSide,
  ourIsFirstPick,
  setOurIsFirstPick,
  schedule,
  actions,
  setActions,
  undoStack: externalUndoStack,
  setUndoStack: externalSetUndoStack,
  redoStack: externalRedoStack,
  setRedoStack: externalSetRedoStack,
  coachFocus: externalCoachFocus,
  setCoachFocus: externalSetCoachFocus,
  aiRankMode: externalAiRankMode,
  setAiRankMode: externalSetAiRankMode,
  ourRoleOverrides: externalOurRoleOverrides,
  setOurRoleOverrides: externalSetOurRoleOverrides,
  oppRoleOverrides: externalOppRoleOverrides,
  setOppRoleOverrides: externalSetOppRoleOverrides,
  burnedFearless,
  priorSeriesBans,
  onCompleteGame,
  onResetGame,
  onResetSeries,
  onTryGame3Fearless,
  openTransition = null,
  onTransitionOpened,
  seriesPlans = [],
  seriesFillStrategy = null,
  onLoadShowcaseGame,
  activeReplayGame,
  onCloseReplay,
  initialAuditOpen = false,
  autoOpponent = false,
  onToggleAutoOpponent,
  coachNotes = [],
  onAddCoachNote,
  onDeleteCoachNote,
  scrimIntel = [],
  onAddScrimIntel,
  onAddScrimIntelBatch,
  onDeleteScrimIntel,
  activeBlueprint,
  activeBlueprintFormat = "bo5",
  onPinBlueprint,
  onClearBlueprint,
  branches: externalBranches,
  onChangeBranches: externalSetBranches,
  branchNames: externalBranchNames,
  onChangeBranchNames: externalSetBranchNames,
  showcaseSeries,
  comfortSlider,
  setComfortSlider,
  model,
  validation,
  empirical2026,
  top5Pct,
  winLogLoss,
  eloSideLogLoss,
  metaWindow,
  locale,
}: DraftCockpitViewProps) {
  const [searchText, setSearchText] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [coachFilter, setCoachFilter] = useState<CoachGridFilter>("all");
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number | null>(null);
  const [slotOrderMode, setSlotOrderMode] = useState<"pick" | "lane">("lane");
  const [localUndoStack, setLocalUndoStack] = useState<string[][]>([]);
  const [localRedoStack, setLocalRedoStack] = useState<string[][]>([]);
  const undoStack = externalUndoStack ?? localUndoStack;
  const setUndoStack = externalSetUndoStack ?? setLocalUndoStack;
  const redoStack = externalRedoStack ?? localRedoStack;
  const setRedoStack = externalSetRedoStack ?? setLocalRedoStack;
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchLockGuardUntilRef = useRef<number>(0);
  const [clockResetNonce, setClockResetNonce] = useState(0);
  const clockStateRef = useRef<ShotClockState>({ on: false, duration: 30, secondsLeft: 30 });
  const [stageFocus, setStageFocus] = useState(false);
  const [localBranches, setLocalBranches] = useState<
    Partial<Record<DraftBranchId, DraftBranchSnapshot>>
  >({});
  const [localBranchNames, setLocalBranchNames] = useState<Record<DraftBranchId, string>>({
    A: "",
    B: "",
    C: "",
  });
  const branches = externalBranches ?? localBranches;
  const setBranches = externalSetBranches ?? setLocalBranches;
  const branchNames = externalBranchNames ?? localBranchNames;
  const setBranchNames = externalSetBranchNames ?? setLocalBranchNames;
  const [branchDrawerOpen, setBranchDrawerOpen] = useState(false);
  const [compareLeft, setCompareLeft] = useState<DraftBranchId | "live">("A");
  const [compareRight, setCompareRight] = useState<DraftBranchId | "live">("live");
  const [auditOpen, setAuditOpen] = useState(initialAuditOpen);
  const [localAiRankMode, setLocalAiRankMode] = useState<"policy" | "ev">("policy");
  const aiRankMode = externalAiRankMode ?? localAiRankMode;
  const setAiRankMode = externalSetAiRankMode ?? setLocalAiRankMode;
  const [gridSortMode, setGridSortMode] = useState<GridSortMode>("patch");
  const [intelOpenReq, setIntelOpenReq] = useState<{
    nonce: number;
    tab: "comp" | "win" | "ban";
  } | null>(null);
  const [dockTab, setDockTab] = useState<"comp" | "macro" | "fearless" | "notes">("comp");
  const [vaultViewMode, setVaultViewMode] = useState<"game" | "role">("game");
  const [vaultSurvivalFilter, setVaultSurvivalFilter] = useState<
    null | "our_comfort" | "opp_comfort" | "frontline" | "engage" | "adc" | "ap_carry"
  >(null);

  useEffect(() => {
    if (seriesFormat === "bo1" && dockTab === "fearless") {
      setDockTab("comp");
    }
  }, [seriesFormat, dockTab]);
  const [notesPanelOpen, setNotesPanelOpen] = useState(false);
  const [scrimPanelOpen, setScrimPanelOpen] = useState(false);
  const [scenarioBarOpen, setScenarioBarOpen] = useState(false);
  const [localCoachFocus, setLocalCoachFocus] = useState<CoachDraftFocus>("balanced");
  const coachFocus = externalCoachFocus ?? localCoachFocus;
  const setCoachFocus = externalSetCoachFocus ?? setLocalCoachFocus;
  const [aiStrategy, setAiStrategy] = useState<AiOpponentStrategy>("team_dna");
  const [aiVarietySeed, setAiVarietySeed] = useState<number>(0);
  const [focusedOppChamp, setFocusedOppChamp] = useState<string | null>(null);
  const [localOurRoleOverrides, setLocalOurRoleOverrides] = useState<Partial<Record<string, Role>>>({});
  const [localOppRoleOverrides, setLocalOppRoleOverrides] = useState<Partial<Record<string, Role>>>({});
  const ourRoleOverrides = externalOurRoleOverrides ?? localOurRoleOverrides;
  const setOurRoleOverrides = externalSetOurRoleOverrides ?? setLocalOurRoleOverrides;
  const oppRoleOverrides = externalOppRoleOverrides ?? localOppRoleOverrides;
  const setOppRoleOverrides = externalSetOppRoleOverrides ?? setLocalOppRoleOverrides;
  const [noteScope, setNoteScope] = useState<CoachNoteScope>("team");
  const [noteTarget, setNoteTarget] = useState<string>("");
  const [noteDraftText, setNoteDraftText] = useState<string>("");
  const [transitionModal, setTransitionModal] = useState<{ open: boolean; ourWon: boolean; example?: boolean }>({
    open: false,
    ourWon: true,
  });
  useEffect(() => {
    if (!openTransition) return;
    setTransitionModal({ open: true, ourWon: openTransition.ourWon, example: true });
    onTransitionOpened?.();
  }, [openTransition, onTransitionOpened]);
  const [lastAiMove, setLastAiMove] = useState<{
    seq: number;
    label: string;
    champion: string;
    teamName: string;
    categoryLabel: string;
    reason: string;
  } | null>(null);

  // Track active matchup/game context so lingering Undo toasts never corrupt a newer game or matchup
  const draftContextKey = `${ourTeam.team_id}:${oppTeam.team_id}:${gameNumber}:${activeReplayGame?.series.series_id ?? ""}:${activeReplayGame?.gameIdx ?? ""}`;
  const draftContextRef = useRef(draftContextKey);
  draftContextRef.current = draftContextKey;

  useEffect(() => {
    if (initialAuditOpen) setAuditOpen(true);
  }, [initialAuditOpen, activeReplayGame]);

  const matchGameKey = `${ourTeam.team_id}:${oppTeam.team_id}:${gameNumber}`;
  const prevMatchGameKeyRef = useRef<string>(matchGameKey);
  const hasExternalBranchesRef = useRef<boolean>(Boolean(externalBranches));
  hasExternalBranchesRef.current = Boolean(externalBranches);

  useEffect(() => {
    // Only reset live board state when matchup or gameNumber ACTUALLY changes —
    // never on tab-return remount or when saving Draft Branches A/B/C!
    if (prevMatchGameKeyRef.current === matchGameKey) return;
    prevMatchGameKeyRef.current = matchGameKey;
    toast.dismiss("branch-load");
    setLastAiMove(null);
    setFocusedOppChamp(null);
    setOurRoleOverrides({});
    setOppRoleOverrides({});
    setUndoStack([]);
    setRedoStack([]);
    setCoachFilter("all");
    if (!hasExternalBranchesRef.current) {
      setLocalBranches({});
      setLocalBranchNames({ A: "", B: "", C: "" });
    }
    setCompareLeft("A");
    setCompareRight("live");
  }, [matchGameKey, setOurRoleOverrides, setOppRoleOverrides, setUndoStack, setRedoStack]);

  useEffect(() => {
    if (activeReplayGame) {
      toast.dismiss("branch-load");
      setLastAiMove(null);
      setUndoStack([]);
      setRedoStack([]);
      setCoachFocus("balanced");
      setAiStrategy("team_dna");
    }
  }, [activeReplayGame]);

  useEffect(() => {
    if (!actions.some(Boolean)) {
      setLastAiMove(null);
      setOurRoleOverrides({});
      setOppRoleOverrides({});
      setSelectedSlotIdx(null);
    }
  }, [actions, setOurRoleOverrides, setOppRoleOverrides]);

  const nextEmptyIdx = useMemo(() => {
    const idx = actions.findIndex((a) => !a);
    return idx === -1 ? (actions.length < 20 ? actions.length : 19) : idx;
  }, [actions]);

  const activeIdx = selectedSlotIdx !== null ? selectedSlotIdx : nextEmptyIdx;
  const activeSlot = schedule[activeIdx];
  const filledCount = actions.filter(Boolean).length;
  const isDraftComplete = filledCount >= 20;

  const handleUndo = useCallback(() => {
    const beforeSnapshot = actions.slice();
    if (undoStack.length > 0) {
      // Chronological Undo: unwind the actual last user action (and any immediately following AI replies)
      let popCount = 1;
      if (autoOpponent && !activeReplayGame && undoStack.length >= 2) {
        const lastPrev = undoStack[undoStack.length - 1];
        const changedIdx = beforeSnapshot.findIndex((c, i) => c !== lastPrev[i]);
        if (changedIdx >= 0 && beforeSnapshot[changedIdx] && schedule[changedIdx]?.teamId !== ourTeam.team_id) {
          // Walk back through consecutive AI auto-moves so Undo returns cleanly to the user's turn
          while (popCount < undoStack.length) {
            const curBoard = popCount === 1 ? lastPrev : undoStack[undoStack.length - popCount];
            const prevBoard = undoStack[undoStack.length - popCount - 1];
            const diffIdx = curBoard.findIndex((c, i) => c !== prevBoard[i]);
            popCount++;
            if (diffIdx >= 0 && curBoard[diffIdx] && schedule[diffIdx]?.teamId === ourTeam.team_id) {
              break;
            }
          }
        }
      }
      const restored = undoStack[undoStack.length - popCount];
      const nextOpenRestored = restored.findIndex((c) => !c);
      if (
        autoOpponent &&
        !activeReplayGame &&
        nextOpenRestored >= 0 &&
        schedule[nextOpenRestored]?.teamId !== ourTeam.team_id
      ) {
        // Pause AI Opponent when Undo lands on an AI-owned turn (e.g. after Swap Teams)
        // so the AI does not immediately re-lock the undone slot.
        onToggleAutoOpponent?.(false);
      }
      setUndoStack((prev) => prev.slice(0, prev.length - popCount));
      setRedoStack((prev) => [...prev.slice(-19), beforeSnapshot]);
      setActions(restored.slice());
      setSelectedSlotIdx(null);
      setLastAiMove(null);
      return;
    }
    const next = actions.slice();
    let lastIdx = -1;
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i]) {
        lastIdx = i;
        break;
      }
    }
    if (lastIdx === -1) return;
    next[lastIdx] = "";
    if (autoOpponent && !activeReplayGame && schedule[lastIdx]?.teamId !== ourTeam.team_id) {
      for (let j = lastIdx - 1; j >= 0; j--) {
        if (!next[j]) continue;
        next[j] = "";
        if (schedule[j]?.teamId === ourTeam.team_id) break;
      }
    }
    const nextOpenAfter = next.findIndex((c) => !c);
    if (
      autoOpponent &&
      !activeReplayGame &&
      nextOpenAfter >= 0 &&
      schedule[nextOpenAfter]?.teamId !== ourTeam.team_id
    ) {
      onToggleAutoOpponent?.(false);
    }
    setRedoStack((prev) => [...prev.slice(-19), beforeSnapshot]);
    setActions(next);
    setSelectedSlotIdx(null);
    setLastAiMove(null);
  }, [actions, undoStack, setActions, autoOpponent, onToggleAutoOpponent, activeReplayGame, schedule, ourTeam.team_id]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setUndoStack((prev) => [...prev.slice(-29), actions.slice()]);
    setRedoStack((prev) => prev.slice(0, -1));
    setActions(restored.slice());
    setSelectedSlotIdx(null);
    setLastAiMove(null);
  }, [redoStack, actions, setActions]);

  const handleClearSlot = useCallback(
    (idx: number) => {
      const ch = actions[idx];
      if (!ch) return;
      const beforeSnapshot = actions.slice();
      const next = actions.slice();
      next[idx] = "";
      setUndoStack((prev) => [...prev.slice(-29), beforeSnapshot]);
      setRedoStack([]);
      setActions(next);
      setSelectedSlotIdx(idx);
      setLastAiMove(null);
      const label = schedule[idx]?.label ?? `#${idx + 1}`;
      toast.info(`Cleared ${label} (${ch})`, { id: "slot-clear", duration: 1500 });
    },
    [actions, schedule, setActions]
  );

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

  // Prune stale manual flex overrides whenever a champion is removed via Undo / Clear Slot
  // so re-picking that champion starts cleanly in Auto flex detection.
  useEffect(() => {
    const ourSet = new Set(ourPicks);
    const oppSet = new Set(oppPicks);
    setOurRoleOverrides((prev) => {
      const keys = Object.keys(prev);
      if (!keys.some((k) => !ourSet.has(k))) return prev;
      const next: Partial<Record<string, Role>> = {};
      for (const k of keys) {
        if (ourSet.has(k)) next[k] = prev[k];
      }
      return next;
    });
    setOppRoleOverrides((prev) => {
      const keys = Object.keys(prev);
      if (!keys.some((k) => !oppSet.has(k))) return prev;
      const next: Partial<Record<string, Role>> = {};
      for (const k of keys) {
        if (oppSet.has(k)) next[k] = prev[k];
      }
      return next;
    });
  }, [ourPicks, oppPicks]);

  const burnedSet = useMemo(
    () =>
      seriesFormat === "bo1"
        ? new Set<string>()
        : new Set(burnedFearless.map((b) => b.champion)),
    [seriesFormat, burnedFearless]
  );
  const burnedGameByChamp = useMemo(() => {
    const m = new Map<string, number>();
    if (seriesFormat === "bo1") return m;
    for (const b of burnedFearless) m.set(b.champion, b.gameNumber);
    return m;
  }, [seriesFormat, burnedFearless]);

  const unavailable = useMemo(() => {
    const s = new Set<string>(burnedSet);
    usedThisGame.forEach((c) => s.add(c));
    return s;
  }, [burnedSet, usedThisGame]);

  const ourPressure = useMemo(
    () => computeLiveFearlessPressure(ourLineup, unavailable),
    [ourLineup, unavailable]
  );
  const oppPressure = useMemo(
    () => computeLiveFearlessPressure(oppLineup, unavailable),
    [oppLineup, unavailable]
  );

  // Prune any manual flex override whose champion was undone or cleared from the board
  const activeOurRoleOverrides = useMemo(() => {
    const out: Partial<Record<string, Role>> = {};
    for (const ch of ourPicks) {
      if (ourRoleOverrides[ch]) out[ch] = ourRoleOverrides[ch];
    }
    return out;
  }, [ourPicks, ourRoleOverrides]);

  const activeOppRoleOverrides = useMemo(() => {
    const out: Partial<Record<string, Role>> = {};
    for (const ch of oppPicks) {
      if (oppRoleOverrides[ch]) out[ch] = oppRoleOverrides[ch];
    }
    return out;
  }, [oppPicks, oppRoleOverrides]);

  const hasManualFlexOverrides =
    Object.keys(activeOurRoleOverrides).length > 0 ||
    Object.keys(activeOppRoleOverrides).length > 0;

  const ourRoleRes = useMemo(
    () =>
      resolveTeamRolesAndFlex(
        ourPicks,
        model,
        ourTeam,
        ourLineup,
        locale,
        activeOurRoleOverrides
      ),
    [ourPicks, model, ourTeam, ourLineup, locale, activeOurRoleOverrides]
  );
  const oppRoleRes = useMemo(
    () =>
      resolveTeamRolesAndFlex(
        oppPicks,
        model,
        oppTeam,
        oppLineup,
        locale,
        activeOppRoleOverrides
      ),
    [oppPicks, model, oppTeam, oppLineup, locale, activeOppRoleOverrides]
  );

  const handleCycleFlexRole = useCallback(
    (side: "our" | "opp", champion: string) => {
      const resolved = (side === "our" ? ourRoleRes : oppRoleRes).resolvedPicks.find(
        (r) => r.champion === champion
      );
      if (!resolved) return;
      const viable = resolved.viableRoles;
      if (viable.length < 2 && !resolved.manualOverride) return;

      const setter = side === "our" ? setOurRoleOverrides : setOppRoleOverrides;
      const currentOverride =
        side === "our" ? activeOurRoleOverrides[champion] : activeOppRoleOverrides[champion];

      let nextRole: Role | undefined;
      if (!currentOverride) {
        nextRole = viable.find((r) => r !== resolved.primaryRole) ?? viable[0];
      } else {
        const idx = viable.indexOf(currentOverride);
        if (idx >= 0 && idx + 1 < viable.length) {
          nextRole = viable[idx + 1];
        } else {
          nextRole = undefined; // cycle back to automatic role resolution
        }
      }

      setter((prev) => {
        const copy = { ...prev };
        if (nextRole) copy[champion] = nextRole;
        else delete copy[champion];
        return copy;
      });

      toast.info(
        nextRole
          ? `Flex Override: ${champion} → ${roleLabel(nextRole, locale)} (matchups updated)`
          : `Flex Reset: ${champion} → Auto role`,
        { id: "flex-override", duration: 1800 }
      );
    },
    [ourRoleRes, oppRoleRes, activeOurRoleOverrides, activeOppRoleOverrides, locale]
  );

  const handleSetFlexRole = useCallback(
    (side: "our" | "opp", champion: string, role: Role | null) => {
      const setter = side === "our" ? setOurRoleOverrides : setOppRoleOverrides;
      const roleRes = side === "our" ? ourRoleRes : oppRoleRes;
      const picks = side === "our" ? ourPicks : oppPicks;
      const team = side === "our" ? ourTeam : oppTeam;
      const lineup = side === "our" ? ourLineup : oppLineup;
      const naturalRoleByChamp = new Map<string, Role>(
        resolveTeamRolesAndFlex(picks, model, team, lineup, locale).resolvedPicks.map((r) => [
          r.champion,
          r.primaryRole,
        ])
      );
      const currentResolved = roleRes.resolvedPicks.find((r) => r.champion === champion);
      const occupyingResolved = role
        ? roleRes.resolvedPicks.find((r) => r.champion !== champion && r.primaryRole === role)
        : undefined;
      const prevRole = currentResolved?.primaryRole;
      let swappedWith: string | null = null;

      setter((prev) => {
        const copy: Partial<Record<string, Role>> = { ...prev };
        if (role === null) {
          delete copy[champion];
          return copy;
        }
        const effectivePrevRole = copy[champion] ?? prevRole;
        const collidingChamp =
          Object.keys(copy).find((c) => c !== champion && copy[c] === role) ??
          occupyingResolved?.champion;
        if (collidingChamp) {
          if (
            effectivePrevRole &&
            effectivePrevRole !== role &&
            !Object.entries(copy).some(
              ([c, r]) => c !== champion && c !== collidingChamp && r === effectivePrevRole
            )
          ) {
            copy[collidingChamp] = effectivePrevRole;
            swappedWith = collidingChamp;
          } else {
            delete copy[collidingChamp];
          }
        }
        copy[champion] = role;
        // Auto-prune overrides that return every champion to its natural auto-detected lane
        const allMatchNatural = Object.entries(copy).every(
          ([ch, r]) => naturalRoleByChamp.get(ch) === r
        );
        if (allMatchNatural) {
          return {};
        }
        return copy;
      });

      toast.info(
        role
          ? swappedWith && prevRole
            ? `Lane Swap: ${champion} → ${roleLabel(role, locale)} ⇄ ${swappedWith} → ${roleLabel(prevRole, locale)}`
            : `Lane Assigned: ${champion} → ${roleLabel(role, locale)} (all matchups updated)`
          : `Lane Reset: ${champion} → Auto role`,
        { id: "flex-override", duration: 1900 }
      );
    },
    [ourRoleRes, oppRoleRes, ourPicks, oppPicks, ourTeam, oppTeam, ourLineup, oppLineup, model, locale]
  );

  const oppScrimIntel = useMemo(
    () => getTeamScrimIntel(scrimIntel, oppTeam.team_id),
    [scrimIntel, oppTeam.team_id]
  );

  const isOurTurn = activeSlot?.teamId === ourTeam.team_id;
  const actingTeam = isOurTurn ? ourTeam : oppTeam;
  const waitingTeam = isOurTurn ? oppTeam : ourTeam;
  const actingLineup = isOurTurn ? ourLineup : oppLineup;
  const waitingLineup = isOurTurn ? oppLineup : ourLineup;
  const actingPicks = isOurTurn ? ourPicks : oppPicks;
  const waitingPicks = isOurTurn ? oppPicks : ourPicks;
  const actingBans = isOurTurn ? ourBans : oppBans;

  const nextOppSlot = useMemo(() => {
    if (!isOurTurn && activeSlot && !isDraftComplete) return activeSlot;
    return schedule.slice(activeIdx + 1).find((s) => s.teamId === oppTeam.team_id);
  }, [isOurTurn, activeSlot, isDraftComplete, schedule, activeIdx, oppTeam.team_id]);

  const nextOppPickSlot = useMemo(() => {
    return schedule
      .slice(activeIdx + 1)
      .find((s) => s.teamId === oppTeam.team_id && s.type === "pick");
  }, [schedule, activeIdx, oppTeam.team_id]);

  // Single Source of Truth suggestion pipeline (shared identically with Printable Stage Sheet!)
  const {
    slotSuggestions,
    pickBaseSuggestions,
    displayedSuggestions,
    enrichedDisplayedSuggestions,
    activeHeroSuggestions,
  } = useMemo(
    () =>
      computeCockpitHeroPipeline({
        slot: activeSlot,
        isDraftComplete,
        isOurTurn,
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        ourPicks,
        oppPicks,
        ourBans,
        oppBans,
        ourResolved: ourRoleRes.resolvedPicks,
        oppResolved: oppRoleRes.resolvedPicks,
        ourOpenRoleProbs: ourRoleRes.openRoleProbs,
        oppOpenRoleProbs: oppRoleRes.openRoleProbs,
        ourRoleOverrides: activeOurRoleOverrides,
        oppRoleOverrides: activeOppRoleOverrides,
        priorSeriesBansByOur: new Set(priorSeriesBans[ourTeam.team_id] ?? []),
        priorSeriesBansByOpp: new Set(priorSeriesBans[oppTeam.team_id] ?? []),
        burnedSet,
        unavailable,
        comfortSlider,
        gameNumber,
        seriesFormat: seriesFormat === "bo1" ? "bo3" : seriesFormat,
        ourMapSide,
        ourIsFirstPick,
        nextOppSlot,
        nextOppPickSlot,
        oppScrimIntel,
        coachFocus,
        activeBlueprint,
        activeBlueprintFormat,
        aiRankMode,
        model,
        locale,
        displayLimit: 6,
      }),
    [
      activeSlot,
      isDraftComplete,
      isOurTurn,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourPicks,
      oppPicks,
      ourBans,
      oppBans,
      ourRoleRes.resolvedPicks,
      oppRoleRes.resolvedPicks,
      ourRoleRes.openRoleProbs,
      oppRoleRes.openRoleProbs,
      activeOurRoleOverrides,
      activeOppRoleOverrides,
      priorSeriesBans,
      burnedSet,
      unavailable,
      comfortSlider,
      gameNumber,
      seriesFormat,
      ourMapSide,
      ourIsFirstPick,
      nextOppSlot,
      nextOppPickSlot,
      oppScrimIntel,
      coachFocus,
      activeBlueprint,
      activeBlueprintFormat,
      aiRankMode,
      model,
      locale,
    ]
  );

  const oppNextPreview = useMemo<ScrimAwareSuggestion[]>(() => {
    if (!nextOppSlot || isDraftComplete) return [];
    const nextUnavailable = new Set(unavailable);
    let ourPicksAfter = ourPicks;
    if (isOurTurn && activeHeroSuggestions[0]) {
      nextUnavailable.add(activeHeroSuggestions[0].champion);
      if (activeSlot?.type === "pick") {
        ourPicksAfter = [...ourPicks, activeHeroSuggestions[0].champion];
      }
    }
    if (!isOurTurn && activeSlot && nextOppSlot.seq === activeSlot.seq && displayedSuggestions.length > 0) {
      let currentOppPool: ScrimAwareSuggestion[] = displayedSuggestions;
      if (nextOppSlot.type === "pick" && oppScrimIntel.length > 0) {
        currentOppPool = applyScrimIntelOverlay({
          suggestions: displayedSuggestions,
          targetTeamScrimIntel: oppScrimIntel,
          mode: "opp_pick",
          unavailable: nextUnavailable,
          openRoleProbs: oppRoleRes.openRoleProbs,
          model,
          locale,
          limit: 12,
        });
      }
      return currentOppPool.slice(0, 3);
    }
    const baseNext = recommendSlotActions({
      slot: nextOppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicksAfter,
      actingRoleOverrides: activeOppRoleOverrides,
      oppRoleOverrides: activeOurRoleOverrides,
      actingBans: oppBans,
      priorSeriesBansByActing: new Set(priorSeriesBans[oppTeam.team_id] ?? []),
      priorSeriesBansByOpp: new Set(priorSeriesBans[ourTeam.team_id] ?? []),
      unavailable: nextUnavailable,
      comfortSlider,
      gameNumber,
      model,
      limit: nextOppSlot.type === "pick" ? 14 : 10,
      locale,
    });

    let forecastPool: ScrimAwareSuggestion[] = baseNext;
    if (nextOppSlot.type === "pick" && oppScrimIntel.length > 0) {
      forecastPool = applyScrimIntelOverlay({
        suggestions: baseNext,
        targetTeamScrimIntel: oppScrimIntel,
        mode: "opp_pick",
        unavailable: nextUnavailable,
        openRoleProbs: oppRoleRes.openRoleProbs,
        model,
        locale,
        limit: 12,
      });
    }
    return forecastPool.slice(0, 3);
  }, [
    nextOppSlot,
    isDraftComplete,
    isOurTurn,
    activeSlot,
    activeHeroSuggestions,
    displayedSuggestions,
    oppTeam,
    ourTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    ourPicks,
    oppBans,
    activeOppRoleOverrides,
    activeOurRoleOverrides,
    priorSeriesBans,
    unavailable,
    comfortSlider,
    gameNumber,
    model,
    locale,
    oppScrimIntel,
    oppRoleRes.openRoleProbs,
  ]);

  const topPickStealRisk: PickStealRisk | null = useMemo(() => {
    if (isDraftComplete || !isOurTurn || activeSlot?.type !== "pick") return null;
    const topChamp = activeHeroSuggestions[0]?.champion;
    if (!topChamp) return null;
    return computePickStealRisk({
      champion: topChamp,
      activeIdx,
      schedule,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourPicks,
      oppPicks,
      oppBans,
      priorSeriesBansByOpp: new Set(priorSeriesBans[oppTeam.team_id] ?? []),
      unavailable,
      comfortSlider,
      model,
      locale,
    });
  }, [
    isDraftComplete,
    isOurTurn,
    activeSlot?.type,
    activeHeroSuggestions,
    activeIdx,
    schedule,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    oppBans,
    priorSeriesBans,
    unavailable,
    comfortSlider,
    model,
    locale,
  ]);

  const twoPlyReply: TwoPlyReplyRead | null = useMemo(() => {
    if (isDraftComplete || !isOurTurn || !activeSlot || !activeHeroSuggestions[0]) return null;
    const topRec = activeHeroSuggestions[0];
    const nextUnavailable = new Set(unavailable);
    nextUnavailable.add(topRec.champion);
    // Guarantee the opponent's projected reply NEVER echoes the exact champion we just banned or picked
    const validOppReply = oppNextPreview.find(
      (c) => c.champion !== topRec.champion && !nextUnavailable.has(c.champion)
    );
    return computeTwoPlyCounterReply({
      ourActionType: activeSlot.type,
      ourChampion: topRec.champion,
      ourRole: topRec.role,
      oppTeam,
      ourLineup,
      nextOppSlot,
      topOppReply: validOppReply,
      unavailableAfterOurMove: nextUnavailable,
      ourOpenRoleProbs: ourRoleRes.openRoleProbs,
      model,
      locale,
    });
  }, [
    isDraftComplete,
    isOurTurn,
    activeSlot,
    activeHeroSuggestions,
    unavailable,
    oppTeam,
    ourLineup,
    nextOppSlot,
    oppNextPreview,
    ourRoleRes.openRoleProbs,
    model,
    locale,
  ]);

  const turnCalibration: TurnCalibrationReceipt | null = useMemo(() => {
    const topRec = activeHeroSuggestions[0];
    const overlayActive = Boolean(
      topRec?.compGuardApplied ||
        topRec?.focusNote ||
        topRec?.scrimAlert ||
        aiRankMode === "ev" ||
        comfortSlider !== 50
    );
    return buildTurnCalibrationReceipt({
      slot: activeSlot,
      gameNumber,
      validation,
      overlayActive,
    });
  }, [activeSlot, gameNumber, validation, activeHeroSuggestions, aiRankMode, comfortSlider]);

  const oppNextCalibration: TurnCalibrationReceipt | null = useMemo(
    () =>
      buildTurnCalibrationReceipt({
        slot: nextOppSlot,
        gameNumber,
        validation,
        overlayActive: false,
      }),
    [nextOppSlot, gameNumber, validation]
  );

  const rolePriorityReport = useMemo(() => {
    if (!activeSlot || isDraftComplete || activeSlot.type !== "pick") return null;
    return computeRolePriorityAdvisor({
      slot: activeSlot,
      isOurTurn,
      actingTeam,
      waitingTeam,
      actingLineup,
      waitingLineup,
      actingPicks,
      waitingPicks,
      actingResolved: isOurTurn ? ourRoleRes.resolvedPicks : oppRoleRes.resolvedPicks,
      waitingResolved: isOurTurn ? oppRoleRes.resolvedPicks : ourRoleRes.resolvedPicks,
      actingOpenRoleProbs: isOurTurn ? ourRoleRes.openRoleProbs : oppRoleRes.openRoleProbs,
      waitingOpenRoleProbs: isOurTurn ? oppRoleRes.openRoleProbs : ourRoleRes.openRoleProbs,
      ourIsFirstPick,
      baseSuggestions: pickBaseSuggestions,
      topPickStealRisk,
      enemyBans: isOurTurn ? oppBans : ourBans,
      unavailable,
      comfortSlider,
      model,
      locale,
    });
  }, [
    activeSlot,
    isDraftComplete,
    isOurTurn,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    ourRoleRes.resolvedPicks,
    oppRoleRes.resolvedPicks,
    ourRoleRes.openRoleProbs,
    oppRoleRes.openRoleProbs,
    ourIsFirstPick,
    pickBaseSuggestions,
    topPickStealRisk,
    oppBans,
    ourBans,
    unavailable,
    comfortSlider,
    model,
    locale,
  ]);

  const deepSeriesComparison = useMemo(
    () => computeMatchupDeepSeriesComparison(ourTeam, oppTeam),
    [ourTeam, oppTeam]
  );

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
        ourRoleOverrides: activeOurRoleOverrides,
        oppRoleOverrides: activeOppRoleOverrides,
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
      activeOurRoleOverrides,
      activeOppRoleOverrides,
      burnedSet,
      comfortSlider,
      model,
      locale,
      gameNumber,
    ]
  );

  const oppMapSide: MapSide = ourMapSide === "blue" ? "red" : "blue";

  const laneMatchups = useMemo(
    () =>
      computeLaneMatchupReads({
        ourResolved: ourRoleRes.resolvedPicks,
        oppResolved: oppRoleRes.resolvedPicks,
        ourLineup,
        oppLineup,
        ourTeam,
        oppTeam,
        model,
        locale,
      }),
    [ourRoleRes.resolvedPicks, oppRoleRes.resolvedPicks, ourLineup, oppLineup, ourTeam, oppTeam, model, locale]
  );

  const bot2v2Read = useMemo(
    () =>
      computeBot2v2MatchupRead({
        ourResolved: ourRoleRes.resolvedPicks,
        oppResolved: oppRoleRes.resolvedPicks,
        ourTeam,
        oppTeam,
        model,
        locale,
      }),
    [ourRoleRes.resolvedPicks, oppRoleRes.resolvedPicks, ourTeam, oppTeam, model, locale]
  );

  const deniedFallbacks = useMemo(
    () =>
      findDeniedOpponentFallbacks({
        oppTeam,
        oppLineup,
        bannedOrBurned: new Set([...ourBans, ...oppBans, ...burnedSet]),
        unavailable,
      }).filter((alert) => (oppRoleRes.openRoleProbs[alert.role] ?? 1) >= 0.35),
    [oppTeam, oppLineup, ourBans, oppBans, burnedSet, unavailable, oppRoleRes.openRoleProbs]
  );

  const winCondition = useMemo(
    () =>
      computeCompWinCondition({
        ourPicks,
        oppPicks,
        ourResolved: ourRoleRes.resolvedPicks,
        oppResolved: oppRoleRes.resolvedPicks,
        ourRoleOverrides: activeOurRoleOverrides,
        oppRoleOverrides: activeOppRoleOverrides,
        ourTeam,
        oppTeam,
        model,
        locale,
      }),
    [ourPicks, oppPicks, ourRoleRes.resolvedPicks, oppRoleRes.resolvedPicks, activeOurRoleOverrides, activeOppRoleOverrides, ourTeam, oppTeam, model, locale]
  );

  const fiveAxis = useMemo(
    () =>
      computeFiveAxisCompAudit({
        ourPicks,
        oppPicks,
        ourResolved: ourRoleRes.resolvedPicks,
        oppResolved: oppRoleRes.resolvedPicks,
        ourRoleOverrides: activeOurRoleOverrides,
        oppRoleOverrides: activeOppRoleOverrides,
        ourTeam,
        oppTeam,
        model,
        locale,
      }),
    [
      ourPicks,
      oppPicks,
      ourRoleRes.resolvedPicks,
      oppRoleRes.resolvedPicks,
      activeOurRoleOverrides,
      activeOppRoleOverrides,
      ourTeam,
      oppTeam,
      model,
      locale,
    ]
  );

  const oppBanDiagnoses = useMemo(() => {
    return schedule
      .map((slot, idx) => ({ slot, ch: actions[idx] }))
      .filter((x) => x.ch && x.slot.type === "ban" && x.slot.teamId === oppTeam.team_id)
      .map((x) =>
        diagnoseOpponentBan(x.ch, x.slot.phase, ourLineup, ourRoleRes.openRoleProbs, model, locale, [ourTeam, oppTeam])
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
        ourLineup,
        oppLineup,
        ourPicks,
        oppPicks,
        oppMapSide,
        ourRoleOverrides: activeOurRoleOverrides,
        oppRoleOverrides: activeOppRoleOverrides,
        model,
        locale,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, ourPicks, oppPicks, oppMapSide, activeOurRoleOverrides, activeOppRoleOverrides, model, locale]
  );

  const liveMapPressure = useMemo(
    () => computeCrossLaneMapPressure(laneMatchups, model, ourTeam, oppTeam, oppMapSide),
    [laneMatchups, model, ourTeam, oppTeam, oppMapSide]
  );

  const draftVerdict = useMemo(
    () =>
      buildDraftVerdict({
        winCondition,
        fiveAxis,
        structuralRisk: draftEdge.structuralRisk,
        mapPressure: liveMapPressure,
        earlyJungle: liveMacro.earlyJungle,
        draftGank: liveMacro.draftGankRead,
        era: resolveMatchupEra(ourTeam, oppTeam),
        oppName: oppTeam.team_name,
        oppMapSide,
      }),
    [winCondition, fiveAxis, draftEdge.structuralRisk, liveMapPressure, liveMacro.earlyJungle, liveMacro.draftGankRead, ourTeam, oppTeam, oppMapSide]
  );

  const handleCopyDraftReview = useCallback(() => {
    const md = formatDraftReviewMarkdown({
      ourTeam,
      oppTeam,
      gameNumber,
      ourMapSide,
      ourIsFirstPick,
      ourBans,
      oppBans,
      ourPicks,
      oppPicks,
      laneMatchups,
      winCondition,
      fiveAxis,
      verdict: draftVerdict,
      locale,
    });
    if (!navigator.clipboard?.writeText) {
      toast.error("Clipboard access is unavailable in this browser.");
      return;
    }
    navigator.clipboard
      .writeText(md)
      .then(() => toast.success(t(locale, "draft_review_copied")))
      .catch(() => toast.error("Clipboard access blocked."));
  }, [
    ourTeam,
    oppTeam,
    gameNumber,
    ourMapSide,
    ourIsFirstPick,
    ourBans,
    oppBans,
    ourPicks,
    oppPicks,
    laneMatchups,
    winCondition,
    fiveAxis,
    draftVerdict,
    locale,
  ]);

  // Preserve each team's exact picks & bans when toggling 1st Pick <-> 2nd Pick on ANY
  // populated draft (partial 1..19 OR complete 20/20!) so round-trip Blue <-> Red
  // or FP <-> SP never teleports champions across teams or wipes manual Flex overrides!
  const handleToggleFirstPickSafe = useCallback(
    (nextFp: boolean) => {
      if (nextFp !== ourIsFirstPick && filledCount > 0) {
        const fpBanIdx = [0, 2, 4, 13, 15];
        const spBanIdx = [1, 3, 5, 12, 14];
        const fpPickIdx = [6, 9, 10, 17, 18];
        const spPickIdx = [7, 8, 11, 16, 19];
        const nextActions = actions.slice();
        for (let k = 0; k < 5; k++) {
          const tmpB = nextActions[fpBanIdx[k]];
          nextActions[fpBanIdx[k]] = nextActions[spBanIdx[k]];
          nextActions[spBanIdx[k]] = tmpB;
          const tmpP = nextActions[fpPickIdx[k]];
          nextActions[fpPickIdx[k]] = nextActions[spPickIdx[k]];
          nextActions[spPickIdx[k]] = tmpP;
        }
        setActions(nextActions);
      }
      setOurIsFirstPick(nextFp);
    },
    [ourIsFirstPick, filledCount, actions, setActions, setOurIsFirstPick]
  );

  // Auto-spotlight the newest opponent pick whenever a new opponent champion locks in
  useEffect(() => {
    setFocusedOppChamp(null);
  }, [oppPicks.length]);

  const oppLockInIntel = useMemo(
    () =>
      buildOpponentLockInIntel({
        oppTeam,
        oppLineup,
        ourTeam,
        ourLineup,
        oppPicks,
        oppResolved: oppRoleRes.resolvedPicks,
        ourOpenRoleProbs: ourRoleRes.openRoleProbs,
        oppOpenRoleProbs: oppRoleRes.openRoleProbs,
        unavailable,
        focusedOppChamp,
        liveMacro,
        model,
        locale,
      }),
    [
      oppTeam,
      oppLineup,
      ourTeam,
      ourLineup,
      oppPicks,
      oppRoleRes.resolvedPicks,
      ourRoleRes.openRoleProbs,
      oppRoleRes.openRoleProbs,
      unavailable,
      focusedOppChamp,
      liveMacro,
      model,
      locale,
    ]
  );

  const activeScenarioCount =
    (coachFocus !== "balanced" ? 1 : 0) + (aiStrategy !== "team_dna" ? 1 : 0);

  const aiStrategyLabel = useCallback(
    (s: AiOpponentStrategy): string => {
      switch (s) {
        case "team_dna":
          return "Real Team DNA";
        case "pinch_weakest":
          return "Pinch Our Weakest";
        case "heavy_meta":
          return "Heavy Patch Meta";
        case "target_top":
          return `AI Targets Our TOP (${ourLineup.top?.player_name ?? "TOP"})`;
        case "target_jungle":
          return `AI Targets Our JGL (${ourLineup.jungle?.player_name ?? "JGL"})`;
        case "target_mid":
          return `AI Targets Our MID (${ourLineup.mid?.player_name ?? "MID"})`;
        case "target_bot":
          return `AI Targets Our ADC (${ourLineup.bot?.player_name ?? "BOT"})`;
        case "target_support":
          return `AI Targets Our SUP (${ourLineup.support?.player_name ?? "SUP"})`;
      }
    },
    [ourLineup]
  );

  const lockChampion = useCallback(
    (champName: string) => {
      if (unavailable.has(champName)) return;
      if (!activeSlot || (isDraftComplete && selectedSlotIdx === null)) return;
      // Record timestamp when a search-filtered lock clears searchText so stray second
      // clicks on newly shifted ChampionGrid tiles within 260ms are safely ignored.
      if (searchText.trim().length > 0) {
        searchLockGuardUntilRef.current = Date.now() + 260;
      }
      setUndoStack((prev) => [...prev.slice(-29), actions.slice()]);
      setRedoStack([]);
      setActions((prev) => {
        const next = prev.slice();
        while (next.length < 20) next.push("");
        next[activeIdx] = champName;
        return next;
      });
      setSelectedSlotIdx(null);
      setSearchText("");
    },
    [unavailable, activeSlot, isDraftComplete, selectedSlotIdx, activeIdx, actions, setActions, searchText]
  );

  const handleGridLockChampion = useCallback(
    (champName: string) => {
      if (searchText.trim().length === 0 && Date.now() < searchLockGuardUntilRef.current) {
        return;
      }
      lockChampion(champName);
    },
    [searchText, lockChampion]
  );

  const handleClearSelectedSlot = useCallback(() => {
    if (selectedSlotIdx === null || !actions[selectedSlotIdx]) return;
    handleClearSlot(selectedSlotIdx);
  }, [selectedSlotIdx, actions, handleClearSlot]);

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

  const applyReplayTurn = useCallback(
    (turnIdx: number) => {
      if (!replayGameObj) return;
      const clamped = Math.max(0, Math.min(replayGameObj.draft_actions.length, turnIdx));
      const padded = Array(20).fill("");
      replayGameObj.draft_actions.slice(0, clamped).forEach((da, i) => {
        padded[i] = da.champion;
      });
      setRedoStack([]);
      setActions(padded);
      setSelectedSlotIdx(null);
    },
    [replayGameObj, setActions]
  );

  // Live Draft Keyboard Ergonomics: Ctrl+Z Undo, Ctrl+Y / Ctrl+Shift+Z Redo, / Focus Search, Backspace Clear Slot, ←/→ Replay Step
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const activeEl =
        typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
      const isEditable = (el: HTMLElement | null) => {
        const tag = el?.tagName;
        return (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          Boolean(el?.isContentEditable)
        );
      };
      if (isEditable(target) || isEditable(activeEl)) {
        return;
      }
      // Never leak Live Draft hotkeys (/, Backspace, Ctrl+Z) behind open modal dialogs!
      if (
        typeof document !== "undefined" &&
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === "z" && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((keyLower === "z" && e.shiftKey) || keyLower === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === "Escape") {
        if (scenarioBarOpen || notesPanelOpen || scrimPanelOpen || branchDrawerOpen) {
          e.preventDefault();
          setScenarioBarOpen(false);
          setNotesPanelOpen(false);
          setScrimPanelOpen(false);
          setBranchDrawerOpen(false);
          return;
        }
        if (stageFocus) {
          e.preventDefault();
          setStageFocus(false);
          return;
        }
      }

      if (e.key === "/") {
        e.preventDefault();
        e.stopPropagation();
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      } else if (
        (e.key === "Backspace" || e.key === "Delete") &&
        selectedSlotIdx !== null &&
        actions[selectedSlotIdx]
      ) {
        e.preventDefault();
        handleClearSlot(selectedSlotIdx);
      } else if (replayGameObj && e.key === "ArrowLeft") {
        e.preventDefault();
        applyReplayTurn(replayTurnCount - 1);
      } else if (replayGameObj && e.key === "ArrowRight") {
        e.preventDefault();
        applyReplayTurn(replayTurnCount + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    stageFocus,
    handleUndo,
    handleRedo,
    handleClearSlot,
    selectedSlotIdx,
    actions,
    replayGameObj,
    replayTurnCount,
    applyReplayTurn,
    scenarioBarOpen,
    notesPanelOpen,
    scrimPanelOpen,
    branchDrawerOpen,
  ]);

  const replayActualNext =
    replayGameObj && replayTurnCount < replayGameObj.draft_actions.length
      ? replayGameObj.draft_actions[replayTurnCount]
      : null;

  // Context-Driven 2-Ply AI Opponent Engine
  const aiThinking =
    autoOpponent &&
    !activeReplayGame &&
    !isDraftComplete &&
    !isOurTurn &&
    selectedSlotIdx === null &&
    Boolean(activeSlot);

  useEffect(() => {
    if (!aiThinking || !activeSlot) return;
    const aiMove = chooseContextualAiMove({
      slot: activeSlot,
      aiTeam: oppTeam,
      userTeam: ourTeam,
      aiLineup: oppLineup,
      userLineup: ourLineup,
      aiMapSide: ourMapSide === "blue" ? "red" : "blue",
      aiIsFirstPick: !ourIsFirstPick,
      gameNumber,
      aiPicks: oppPicks,
      userPicks: ourPicks,
      aiRoleOverrides: activeOppRoleOverrides,
      userRoleOverrides: activeOurRoleOverrides,
      aiBans: oppBans,
      userBans: ourBans,
      burnedFearless: burnedSet,
      unavailable,
      comfortSlider,
      aiStrategy,
      variationSeed: aiVarietySeed > 0 ? aiVarietySeed + gameNumber * 17 : 0,
      model,
      locale,
    });
    if (!aiMove || unavailable.has(aiMove.champion)) {
      onToggleAutoOpponent?.(false);
      toast.info("No legal AI pool move remaining — paused AI Opponent for manual pick.", {
        duration: 2400,
      });
      return;
    }
    const timer = window.setTimeout(() => {
      setUndoStack((prev) => [...prev.slice(-29), actions.slice()]);
      setRedoStack([]);
      setActions((prev) => {
        if (prev[activeIdx]) return prev;
        const next = prev.slice();
        while (next.length < 20) next.push("");
        next[activeIdx] = aiMove.champion;
        return next;
      });
      setLastAiMove({
        seq: activeSlot.seq,
        label: activeSlot.label,
        champion: aiMove.champion,
        teamName: oppTeam.team_name,
        categoryLabel: aiMove.categoryLabel,
        reason: aiMove.reason,
      });
    }, 460);
    return () => window.clearTimeout(timer);
  }, [
    aiThinking,
    activeSlot,
    activeIdx,
    actions,
    oppTeam,
    ourTeam,
    oppLineup,
    ourLineup,
    ourMapSide,
    ourIsFirstPick,
    gameNumber,
    oppPicks,
    ourPicks,
    activeOppRoleOverrides,
    activeOurRoleOverrides,
    oppBans,
    ourBans,
    burnedSet,
    unavailable,
    comfortSlider,
    aiStrategy,
    aiVarietySeed,
    model,
    locale,
    onToggleAutoOpponent,
    setActions,
  ]);

  const relevantCoachNotes = useMemo(() => {
    const players = [
      ...Object.values(ourLineup).map((p) => p.player_name),
      ...Object.values(oppLineup).map((p) => p.player_name),
    ];
    const champs = [...ourPicks, ...oppPicks, ...ourBans, ...oppBans];
    return getRelevantCoachNotes(coachNotes, {
      ourTeamName: ourTeam.team_name,
      oppTeamName: oppTeam.team_name,
      playerNames: players,
      champions: champs,
      includeAllChampions: true,
    });
  }, [coachNotes, ourTeam.team_name, oppTeam.team_name, ourLineup, oppLineup, ourPicks, oppPicks, ourBans, oppBans]);

  const replayNextRankInfo = useMemo<{ rank: number; isCausal: boolean } | null>(() => {
    if (!replayActualNext) return null;
    const causalRow = replayGameObj?.causal_replay?.find(
      (row) => Array.isArray(row) && row.length >= 4 && row[0] === replayActualNext.seq
    );
    if (causalRow && typeof causalRow[1] === "number" && causalRow[1] > 0) {
      return { rank: causalRow[1], isCausal: true };
    }
    const liveIdx = slotSuggestions.slice(0, 5).findIndex((s) => s.champion === replayActualNext.champion);
    if (liveIdx >= 0) {
      return { rank: liveIdx + 1, isCausal: false };
    }
    return null;
  }, [replayActualNext, replayGameObj, slotSuggestions]);

  const replayTop5Rank = replayNextRankInfo && replayNextRankInfo.rank <= 5 ? replayNextRankInfo.rank - 1 : -1;

  const proAudit = useMemo(() => {
    if (!replayGameObj || !auditOpen) return null;
    return auditProDraftReplay({
      game: replayGameObj,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      burnedFearless: burnedSet,
      priorSeriesBans,
      comfortSlider: 50,
      model,
      locale,
    });
  }, [
    replayGameObj,
    auditOpen,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    burnedSet,
    priorSeriesBans,
    model,
    locale,
  ]);

  const handleSubmitCoachNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddCoachNote || !noteDraftText.trim()) return;
    const defaultTarget =
      noteScope === "team"
        ? oppTeam.team_name
        : noteScope === "player"
          ? oppLineup.mid?.player_name ?? ourLineup.mid?.player_name ?? oppTeam.team_name
          : slotSuggestions[0]?.champion ?? ourPicks[0] ?? oppPicks[0] ?? "Orianna";
    onAddCoachNote(noteScope, noteTarget.trim() || defaultTarget, noteDraftText.trim());
    setNoteDraftText("");
    toast.success("Coach note pinned (also included on Printable Stage Sheet).");
  };

  const handleSaveBranch = useCallback(
    (id: DraftBranchId) => {
      const custom = branchNames[id]?.trim() ?? "";
      const displayLabel = custom || `Branch ${id}`;
      const snap: DraftBranchSnapshot = {
        id,
        name: custom,
        savedAt: new Date().toISOString(),
        filledCount,
        ourMapSide,
        ourIsFirstPick,
        actions: actions.slice(),
        ourRoleOverrides: { ...activeOurRoleOverrides },
        oppRoleOverrides: { ...activeOppRoleOverrides },
        ourPicks: [...ourPicks],
        oppPicks: [...oppPicks],
        ourBans: [...ourBans],
        oppBans: [...oppBans],
        projectedProb: draftEdge.projectedProb,
        winPctSupported: isWinPctSupported(draftEdge.structuralRisk),
        netDraftEdgePct: draftEdge.netDraftEdgePct,
        ourAxesWon: fiveAxis.ourAxesWon,
        oppAxesWon: fiveAxis.oppAxesWon,
        redFlagCount: fiveAxis.redFlags.length,
      };
      setBranches((prev) => ({ ...prev, [id]: snap }));
      setScenarioBarOpen(false);
      setNotesPanelOpen(false);
      setScrimPanelOpen(false);
      setBranchDrawerOpen(true);
      toast.success(
        `Saved ${displayLabel} (${filledCount}/20) — branch freely and compare scenarios.`,
        { id: `branch-save-${id}`, duration: 2200 }
      );
    },
    [
      branchNames,
      filledCount,
      ourMapSide,
      ourIsFirstPick,
      actions,
      activeOurRoleOverrides,
      activeOppRoleOverrides,
      ourPicks,
      oppPicks,
      ourBans,
      oppBans,
      draftEdge.projectedProb,
      draftEdge.structuralRisk,
      draftEdge.netDraftEdgePct,
      fiveAxis.ourAxesWon,
      fiveAxis.oppAxesWon,
      fiveAxis.redFlags.length,
      setBranches,
    ]
  );

  const handleLoadBranch = useCallback(
    (id: DraftBranchId) => {
      const snap = branches[id];
      if (!snap) return;
      const capturedContext = draftContextRef.current;
      const displayLabel =
        branchNames[id]?.trim() || snap.name?.trim() || `Branch ${id}`;
      const prevActions = actions.slice();
      const prevSide = ourMapSide;
      const prevFp = ourIsFirstPick;
      const prevOurOv = { ...activeOurRoleOverrides };
      const prevOppOv = { ...activeOppRoleOverrides };
      const prevAutoAi = autoOpponent;

      // If AI Opponent is active and the loaded branch lands on an opponent turn, pause AI so it does not overwrite the loaded state 460ms later
      const nextEmpty = snap.actions.findIndex((a) => !a);
      const targetSched = build20TurnSchedule(
        snap.ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id,
        snap.ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id
      );
      const pausedAi =
        Boolean(autoOpponent) &&
        !activeReplayGame &&
        nextEmpty >= 0 &&
        nextEmpty < 20 &&
        targetSched[nextEmpty]?.teamId !== ourTeam.team_id;
      if (pausedAi) {
        onToggleAutoOpponent?.(false);
      }

      setUndoStack((prev) => [...prev.slice(-29), prevActions]);
      setRedoStack([]);
      setLastAiMove(null);
      setActions(snap.actions.slice());
      setOurMapSide(snap.ourMapSide);
      setOurIsFirstPick(snap.ourIsFirstPick);
      setOurRoleOverrides({ ...snap.ourRoleOverrides });
      setOppRoleOverrides({ ...snap.oppRoleOverrides });
      setSelectedSlotIdx(null);

      toast.info(
        pausedAi
          ? `Loaded ${displayLabel} (AI Opponent paused to keep branch intact).`
          : `Loaded ${displayLabel} onto the board.`,
        {
          id: "branch-load",
          duration: 7000,
          action: {
            label: t(locale, "undo_btn"),
            onClick: () => {
              if (draftContextRef.current !== capturedContext) return;
              setLastAiMove(null);
              setActions(prevActions);
              setOurMapSide(prevSide);
              setOurIsFirstPick(prevFp);
              setOurRoleOverrides(prevOurOv);
              setOppRoleOverrides(prevOppOv);
              setSelectedSlotIdx(null);
              if (pausedAi && prevAutoAi) {
                onToggleAutoOpponent?.(true);
              }
            },
          },
        }
      );
    },
    [
      branches,
      branchNames,
      actions,
      ourMapSide,
      ourIsFirstPick,
      activeOurRoleOverrides,
      activeOppRoleOverrides,
      autoOpponent,
      activeReplayGame,
      ourTeam.team_id,
      oppTeam.team_id,
      onToggleAutoOpponent,
      setActions,
      setOurMapSide,
      setOurIsFirstPick,
      locale,
    ]
  );

  const handleDeleteBranch = useCallback(
    (id: DraftBranchId) => {
      const displayLabel =
        branchNames[id]?.trim() || branches[id]?.name?.trim() || `Branch ${id}`;
      const remainingIds = (["A", "B", "C"] as const).filter(
        (bid) => bid !== id && Boolean(branches[bid])
      );
      setBranches((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      if (compareLeft === id) {
        setCompareLeft(remainingIds[0] ?? "A");
      }
      if (compareRight === id) {
        setCompareRight("live");
      }
      toast.info(`Deleted ${displayLabel}.`, {
        id: `branch-del-${id}`,
        duration: 1800,
      });
    },
    [branchNames, branches, compareLeft, compareRight, setBranches]
  );

  const handleChangeBranchName = useCallback(
    (id: DraftBranchId, name: string) => {
      setBranchNames((prev) => ({ ...prev, [id]: name }));
      setBranches((prev) => {
        const cur = prev[id];
        if (!cur) return prev;
        return {
          ...prev,
          [id]: { ...cur, name: name.trim() },
        };
      });
    },
    [setBranchNames, setBranches]
  );

  const handleChangeCompareLeft = useCallback(
    (next: DraftBranchId | "live") => {
      if (next === compareRight) {
        setCompareRight(compareLeft);
      }
      setCompareLeft(next);
    },
    [compareLeft, compareRight]
  );

  const handleChangeCompareRight = useCallback(
    (next: DraftBranchId | "live") => {
      if (next === compareLeft) {
        setCompareLeft(compareRight);
      }
      setCompareRight(next);
    },
    [compareLeft, compareRight]
  );

  const handleCloseBranchDrawer = useCallback(() => {
    setBranchDrawerOpen(false);
  }, []);

  const liveBoardSummary = useMemo(
    () => ({
      name: "Live Board",
      filledCount,
      ourMapSide,
      ourIsFirstPick,
      actions,
      ourPicks,
      oppPicks,
      projectedProb: draftEdge.projectedProb,
      winPctSupported: isWinPctSupported(draftEdge.structuralRisk),
      netDraftEdgePct: draftEdge.netDraftEdgePct,
      ourAxesWon: fiveAxis.ourAxesWon,
      oppAxesWon: fiveAxis.oppAxesWon,
    }),
    [
      filledCount,
      ourMapSide,
      ourIsFirstPick,
      actions,
      ourPicks,
      oppPicks,
      draftEdge.projectedProb,
      draftEdge.structuralRisk,
      draftEdge.netDraftEdgePct,
      fiveAxis.ourAxesWon,
      fiveAxis.oppAxesWon,
    ]
  );

  const savedBranchCount = Object.keys(branches).length;

  const handleResetGameWithClock = useCallback(() => {
    setClockResetNonce((n) => n + 1);
    setUndoStack([]);
    setRedoStack([]);
    setAiVarietySeed((s) => (s > 0 ? ((s + 37) % 997) + 1 : 0));
    onResetGame();
  }, [onResetGame]);

  const crossRoleBlueprints = useMemo(
    () =>
      computeCrossRoleCompBlueprints({
        ourResolved: ourRoleRes.resolvedPicks,
        ourOpenRoleProbs: ourRoleRes.openRoleProbs,
        oppPicks,
        ourLineup,
        unavailable,
        model,
        locale,
      }),
    [ourRoleRes.resolvedPicks, ourRoleRes.openRoleProbs, oppPicks, ourLineup, unavailable, model, locale]
  );

  const coordinatedPackages = useMemo(
    () =>
      ourPicks.length >= 1 && ourPicks.length <= 4
        ? computeCoordinatedCompPackages({
            currentPicks: Object.fromEntries(
              ourRoleRes.resolvedPicks.map((r) => [r.primaryRole, r.champion])
            ),
            oppPicks,
            ourLineup,
            unavailable,
            model,
            locale,
            preserveCurrentPicks: true,
          }).filter((pkg) => pkg.slotCount >= 1 && Object.keys(pkg.changes).length === pkg.slotCount)
        : [],
    [ourPicks.length, ourRoleRes.resolvedPicks, oppPicks, ourLineup, unavailable, model, locale]
  );

  const roleScopedChampions = useMemo(() => {
    if (roleFilter === "all") return Object.values(model.champions);
    const pocketChamps = new Set<string>();
    for (const pe of ourLineup[roleFilter]?.pool ?? []) {
      if (pe.games >= 2) pocketChamps.add(pe.champion);
    }
    for (const pe of oppLineup[roleFilter]?.pool ?? []) {
      if (pe.games >= 2) pocketChamps.add(pe.champion);
    }
    for (const s of oppScrimIntel) {
      if (s.role === roleFilter) pocketChamps.add(s.champion);
    }
    return Object.values(model.champions).filter(
      (c) => (c.active_role_probs[roleFilter] ?? 0) >= 0.16 || pocketChamps.has(c.name)
    );
  }, [model.champions, roleFilter, ourLineup, oppLineup, oppScrimIntel]);

  const coachFilterCounts = useMemo<Record<CoachGridFilter, number>>(() => {
    const counts: Record<CoachGridFilter, number> = {
      all: roleScopedChampions.length,
      our_comfort: 0,
      opp_threats: 0,
      flex: 0,
      blind_safe: 0,
    };
    for (const champ of roleScopedChampions) {
      if (
        matchesCoachGridFilter({
          champ,
          filter: "our_comfort",
          roleFilter,
          ourLineup,
          oppLineup,
          oppTeam,
          oppScrimIntel,
        })
      )
        counts.our_comfort++;
      if (
        matchesCoachGridFilter({
          champ,
          filter: "opp_threats",
          roleFilter,
          ourLineup,
          oppLineup,
          oppTeam,
          oppScrimIntel,
        })
      )
        counts.opp_threats++;
      if (
        matchesCoachGridFilter({
          champ,
          filter: "flex",
          roleFilter,
          ourLineup,
          oppLineup,
          oppTeam,
          oppScrimIntel,
        })
      )
        counts.flex++;
      if (
        matchesCoachGridFilter({
          champ,
          filter: "blind_safe",
          roleFilter,
          ourLineup,
          oppLineup,
          oppTeam,
          oppScrimIntel,
        })
      )
        counts.blind_safe++;
    }
    return counts;
  }, [roleScopedChampions, roleFilter, ourLineup, oppLineup, oppTeam, oppScrimIntel]);

  const isBanTurnNow = activeSlot?.type === "ban";
  const gridTargetLineup = isBanTurnNow ? waitingLineup : actingLineup;
  const gridTargetOpenRoles = isBanTurnNow
    ? isOurTurn
      ? oppRoleRes.openRoleProbs
      : ourRoleRes.openRoleProbs
    : isOurTurn
      ? ourRoleRes.openRoleProbs
      : oppRoleRes.openRoleProbs;

  const matchesVaultSurvivalClass = useCallback(
    (cm: ChampionModelEntry, kind: NonNullable<typeof vaultSurvivalFilter>): boolean => {
      if (unavailable.has(cm.name)) return false;
      if (kind === "our_comfort") {
        return ROLES.some((r) => ourLineup[r]?.pool?.some((p) => p.champion === cm.name && p.games >= 3));
      }
      if (kind === "opp_comfort") {
        return ROLES.some((r) => oppLineup[r]?.pool?.some((p) => p.champion === cm.name && p.games >= 3));
      }
      // Shared SSoT with computeFearlessVaultEconomy (ChampionGrid compact strip === Vault Matrix counts 1-to-1!)
      if (kind === "frontline") return matchesFearlessVaultMetaClass(cm, "frontline");
      if (kind === "engage") return matchesFearlessVaultMetaClass(cm, "engage");
      if (kind === "adc") return matchesFearlessVaultMetaClass(cm, "marksman");
      if (kind === "ap_carry") return matchesFearlessVaultMetaClass(cm, "ap_carry");
      return true;
    },
    [unavailable, ourLineup, oppLineup]
  );

  const vaultFilterLabel = useMemo(() => {
    switch (vaultSurvivalFilter) {
      case "our_comfort":
        return `Our Open Comfort (${ourTeam.team_name})`;
      case "opp_comfort":
        return `Opp Open Comfort (${oppTeam.team_name})`;
      case "frontline":
        return "Open Meta Frontline";
      case "engage":
        return "Open Hard Engage";
      case "adc":
        return "Open Meta ADC";
      case "ap_carry":
        return "Open AP Carries";
      default:
        return null;
    }
  }, [vaultSurvivalFilter, ourTeam.team_name, oppTeam.team_name]);

  const filteredChampions = useMemo(() => {
    const q = searchText.trim();
    const baseScoped =
      vaultSurvivalFilter !== null
        ? Object.values(model.champions).filter((cm) =>
            matchesVaultSurvivalClass(cm, vaultSurvivalFilter)
          )
        : roleScopedChampions;
    const coachFiltered =
      coachFilter === "all" || vaultSurvivalFilter !== null
        ? baseScoped
        : baseScoped.filter((champ) =>
            matchesCoachGridFilter({
              champ,
              filter: coachFilter,
              roleFilter,
              ourLineup,
              oppLineup,
              oppTeam,
              oppScrimIntel,
            })
          );

    // Live Meta <-> Comfort grid ordering: at slider=0 sorts strictly by Patch Presence;
    // as slider moves toward Comfort (100), proven open-role roster comfort rises right to Row 1!
    const activeRolesForSort: readonly Role[] =
      roleFilter !== "all"
        ? [roleFilter]
        : ROLES.filter((r) => (gridTargetOpenRoles[r] ?? 0) >= 0.35);
    const comfortWeight = Math.max(0, Math.min(1, (comfortSlider - 15) / 85));
    const metaWeight = Math.max(0.08, 1 - comfortWeight * 0.92);

    const gridRankScore = (c: ChampionModelEntry): number => {
      let bestComfort = 0;
      for (const r of activeRolesForSort) {
        const pe = gridTargetLineup[r]?.pool?.find((p) => p.champion === c.name);
        if (!pe || pe.games <= 0) continue;
        // Deprioritize losing volume traps (<42% WR with >=3g) behind winning comfort!
        const wrFactor = pe.games >= 3 && pe.raw_wr < 0.42 ? 0.25 : 0.65 + (pe.eb_wr ?? pe.raw_wr);
        const val = Math.min(1.3, (Math.log1p(pe.games) / 2.6) * wrFactor);
        if (val > bestComfort) bestComfort = val;
      }
      return metaWeight * c.patch_presence + comfortWeight * bestComfort * 1.15;
    };

    if (!q) {
      if (gridSortMode === "patch") {
        // Stable fixed coordinates across turns & phases: champions NEVER jump under the coach's cursor!
        return [...coachFiltered].sort(
          (a, b) => b.patch_presence - a.patch_presence || a.name.localeCompare(b.name)
        );
      }
      if (gridSortMode === "alpha") {
        return [...coachFiltered].sort((a, b) => a.name.localeCompare(b.name));
      }
      return [...coachFiltered].sort((a, b) => {
        const aUn = unavailable.has(a.name) ? 1 : 0;
        const bUn = unavailable.has(b.name) ? 1 : 0;
        if (aUn !== bUn) return aUn - bUn;
        const diff = gridRankScore(b) - gridRankScore(a);
        if (Math.abs(diff) > 1e-6) return diff;
        return b.patch_presence - a.patch_presence;
      });
    }
    return coachFiltered
      .map((c) => ({
        c,
        score: scoreEntityMatch(q, c.name, getChampionAliases(c.name)).score,
      }))
      .filter((x) => x.score >= 54)
      .sort((a, b) => {
        const aUn = unavailable.has(a.c.name) ? 1 : 0;
        const bUn = unavailable.has(b.c.name) ? 1 : 0;
        if (aUn !== bUn) return aUn - bUn;
        if (b.score !== a.score) return b.score - a.score;
        return gridRankScore(b.c) - gridRankScore(a.c);
      })
      .map((x) => x.c);
  }, [
    vaultSurvivalFilter,
    matchesVaultSurvivalClass,
    model.champions,
    roleScopedChampions,
    roleFilter,
    coachFilter,
    gridSortMode,
    ourLineup,
    oppLineup,
    gridTargetLineup,
    gridTargetOpenRoles,
    comfortSlider,
    oppTeam,
    oppScrimIntel,
    searchText,
    unavailable,
  ]);

  // Live pre-click hover Win% & composition preview (answers Next-Level spec directly on cursor hover!)
  const getHoverWinPreview = useCallback(
    (champ: string): HoverWinPreview | null => {
      if (isDraftComplete || !activeSlot || unavailable.has(champ)) return null;
      const cm = model.champions[champ];
      if (!cm) return null;

      const waitingOpenRoleProbs = isOurTurn ? oppRoleRes.openRoleProbs : ourRoleRes.openRoleProbs;
      const actingOpenRoleProbs = isOurTurn ? ourRoleRes.openRoleProbs : oppRoleRes.openRoleProbs;

      if (activeSlot.type === "ban") {
        const hit = enrichedDisplayedSuggestions.find((s) => s.champion === champ);
        if (isOurTurn && hit?.twoPly) {
          const ev = hit.twoPly.expectedDeltaPp;
          return {
            deltaPct: ev,
            label: `If banned: ${evSizeLabel(ev)}`,
            tag: hit.twoPly.worstReplyChamp ? `Opp → ${hit.twoPly.worstReplyChamp}` : undefined,
            tone: ev >= 0.3 ? "pos" : ev <= -0.3 ? "neg" : "neutral",
          };
        }
        // Check target team starter pool threat ONLY on open opponent roles and skip 0%-WR 1-game flukes
        const bestTarget = ROLES.filter((r) => (waitingOpenRoleProbs[r] ?? 0) >= 0.15)
          .map((r) => {
            const pl = waitingLineup[r];
            const p = pl?.pool?.find(
              (e) => e.champion === champ && (e.games >= 2 || (e.games === 1 && e.raw_wr >= 0.5))
            );
            return p ? { player: pl.player_name, wr: Math.round(p.raw_wr * 100), games: p.games } : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
          .sort((a, b) => b.games - a.games)[0];
        if (bestTarget) {
          return {
            deltaPct: 0,
            label: `Denies ${bestTarget.player} (${stageRecordFromWr(bestTarget.games, bestTarget.wr / 100)})`,
            tone: bestTarget.wr >= 55 && bestTarget.games >= 2 ? "pos" : "neutral",
          };
        }
        // Warn if banning our own team's proven comfort pick on an open role
        if (isOurTurn) {
          const ownComfort = ROLES.filter((r) => (ourRoleRes.openRoleProbs[r] ?? 0) >= 0.15)
            .map((r) => {
              const pl = ourLineup[r];
              const p = pl?.pool?.find((e) => e.champion === champ && e.games >= 3 && e.raw_wr >= 0.5);
              return p ? { player: pl.player_name, wr: Math.round(p.raw_wr * 100), games: p.games } : null;
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .sort((a, b) => b.games - a.games)[0];
          if (ownComfort) {
            return {
              deltaPct: -0.5,
              label: `Own comfort: ${ownComfort.player} (${stageRecordFromWr(ownComfort.games, ownComfort.wr / 100)})`,
              tone: "neg",
            };
          }
        }
        return {
          deltaPct: 0,
          label: `Meta ban · ${presenceLabel(cm.patch_presence ?? 0, [ourTeam, oppTeam])}`,
          tone: "neutral",
        };
      }

      // PICK TURN: compute exact marginal live Win% shift from adding (or replacing into) this slot
      const viableChampRoles = ROLES.filter((r) => (cm.active_role_probs[r] ?? 0) >= 0.15);
      const primaryRoleOpen =
        viableChampRoles.length === 0 ||
        viableChampRoles.some((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.15);
      const replacedChamp = actions[activeIdx];
      const baseOurPicks = replacedChamp ? ourPicks.filter((c) => c !== replacedChamp) : ourPicks;
      const baseOppPicks = replacedChamp ? oppPicks.filter((c) => c !== replacedChamp) : oppPicks;
      const nextOurPicks = isOurTurn ? [...baseOurPicks, champ] : baseOurPicks;
      const nextOppPicks = isOurTurn ? baseOppPicks : [...baseOppPicks, champ];
      const nextEdge = computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        ourMapSide,
        ourIsFirstPick,
        ourPicks: nextOurPicks,
        oppPicks: nextOppPicks,
        ourRoleOverrides: activeOurRoleOverrides,
        oppRoleOverrides: activeOppRoleOverrides,
        burnedFearless: burnedSet,
        comfortSlider,
        model,
        locale,
        gameNumber,
      });
      const deltaPct = Number(((nextEdge.projectedProb - draftEdge.projectedProb) * 100).toFixed(1));
      const tags: string[] = [];
      if (!primaryRoleOpen) {
        tags.push("Role filled (off-role)");
      } else if (cm.is_tank || (cm.frontline ?? 0) >= 2.5) {
        tags.push("+Frontline");
      } else if (cm.damage === "AP" && draftEdge.compDiagnostics.ourDamageSplit.ap === 0 && isOurTurn) {
        tags.push("+AP Threat");
      } else if ((cm.engage ?? 0) >= 2.5) {
        tags.push("+Engage");
      }
      const nextRisk = isOurTurn ? nextEdge.structuralRisk.ours : nextEdge.structuralRisk.opp;
      if (nextRisk.level !== "NONE" && primaryRoleOpen) {
        tags.unshift(`${nextRisk.level} comp risk`);
      }
      if (!primaryRoleOpen && !isOurTurn) {
        return {
          deltaPct,
          label: `Off-role for ${actingTeam.team_name} (${evSizeLabel(deltaPct)})`,
          tag: "Role filled",
          tone: "neutral",
        };
      }
      const prefix = isOurTurn ? "If picked" : "If enemy picks";
      if (nextRisk.unseenRoles?.length) {
        return { deltaPct, label: `${prefix}: no pro data in that role`, tag: tags[0], tone: "neg" };
      }
      return {
        deltaPct,
        label: `${prefix}: ${evSizeLabel(deltaPct)}`,
        tag: tags[0],
        tone: !primaryRoleOpen ? "neg" : deltaPct >= 0.2 ? "pos" : deltaPct <= -0.2 ? "neg" : "neutral",
      };
    },
    [
      isDraftComplete,
      activeSlot,
      activeIdx,
      actions,
      unavailable,
      model,
      enrichedDisplayedSuggestions,
      isOurTurn,
      actingTeam.team_name,
      waitingLineup,
      ourRoleRes.openRoleProbs,
      oppRoleRes.openRoleProbs,
      ourPicks,
      oppPicks,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      activeOurRoleOverrides,
      activeOppRoleOverrides,
      burnedSet,
      comfortSlider,
      locale,
      gameNumber,
      draftEdge.projectedProb,
      draftEdge.compDiagnostics.ourDamageSplit.ap,
    ]
  );

  const { ourSlotsBans, ourSlotsPicks, oppSlotsBans, oppSlotsPicks } = useMemo(() => {
    const indexed = schedule.map((s, i) => ({ s, i }));
    return {
      ourSlotsBans: indexed.filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "ban"),
      ourSlotsPicks: indexed.filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "pick"),
      oppSlotsBans: indexed.filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "ban"),
      oppSlotsPicks: indexed.filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "pick"),
    };
  }, [schedule, ourTeam.team_id, oppTeam.team_id]);

  return {
    stageFocus,
    ourTeam,
    oppTeam,
    ourMapSide,
    gameNumber,
    filledCount,
    activeSlot,
    isOurTurn,
    isDraftComplete,
    draftEdge,
    activeIdx,
    clockResetNonce,
    clockStateRef,
    undoStack,
    handleUndo,
    setStageFocus,
    inspectedGameNumber,
    completedGames,
    setOurMapSide,
    ourIsFirstPick,
    handleToggleFirstPickSafe,
    seriesFormat,
    onChangeSeriesFormat,
    seriesScore,
    burnedFearless,
    model,
    empirical2026,
    nextOppSlot,
    oppNextPreview,
    ourPressure,
    oppPressure,
    showcaseSeries,
    onLoadShowcaseGame,
    onOpenTeamPicker,
    onSwapTeams,
    autoOpponent,
    onToggleAutoOpponent,
    scenarioBarOpen,
    setScenarioBarOpen,
    setNotesPanelOpen,
    setScrimPanelOpen,
    setBranchDrawerOpen,
    activeScenarioCount,
    activeReplayGame,
    notesPanelOpen,
    noteTarget,
    setNoteTarget,
    relevantCoachNotes,
    scrimPanelOpen,
    onAddScrimIntel,
    oppScrimIntel,
    onSelectGameTab,
    selectedSlotIdx,
    actions,
    handleClearSelectedSlot,
    redoStack,
    handleRedo,
    handleResetGameWithClock,
    onResetSeries,
    onTryGame3Fearless,
    savedBranchCount,
    branchDrawerOpen,
    top5Pct,
    oppNextCalibration,
    winLogLoss,
    eloSideLogLoss,
    locale,
    ourLineup,
    oppLineup,
    aiThinking,
    lastAiMove,
    coachFocus,
    aiStrategy,
    aiStrategyLabel,
    setCoachFocus,
    setAiStrategy,
    aiVarietySeed,
    setAiVarietySeed,
    onDeleteScrimIntel,
    onAddScrimIntelBatch,
    onDeleteCoachNote,
    onAddCoachNote,
    handleSubmitCoachNote,
    setNoteScope,
    slotSuggestions,
    ourPicks,
    noteScope,
    noteDraftText,
    setNoteDraftText,
    replayGameObj,
    replayTurnCount,
    replayActualNext,
    replayTop5Rank,
    replayNextRankInfo,
    setAuditOpen,
    auditOpen,
    applyReplayTurn,
    onCloseReplay,
    proAudit,
    activeBlueprint,
    activeBlueprintFormat,
    unavailable,
    lockChampion,
    onClearBlueprint,
    deepSeriesComparison,
    branches,
    branchNames,
    handleChangeBranchName,
    handleSaveBranch,
    handleLoadBranch,
    handleDeleteBranch,
    compareLeft,
    compareRight,
    handleChangeCompareLeft,
    handleChangeCompareRight,
    liveBoardSummary,
    schedule,
    handleCloseBranchDrawer,
    ourSlotsBans,
    ourSlotsPicks,
    oppSlotsBans,
    oppSlotsPicks,
    ourBans,
    oppBans,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    activeHeroSuggestions,
    deniedFallbacks,
    topPickStealRisk,
    twoPlyReply,
    turnCalibration,
    comfortSlider,
    setComfortSlider,
    onCompleteGame,
    setTransitionModal,
    fiveAxis,
    draftVerdict,
    bot2v2Read,
    handleCopyDraftReview,
    ourRoleRes,
    rolePriorityReport,
    metaWindow,
    aiRankMode,
    setAiRankMode,
    roleFilter,
    setVaultSurvivalFilter,
    setRoleFilter,
    gridSortMode,
    setGridSortMode,
    coachFilter,
    setCoachFilter,
    coachFilterCounts,
    searchText,
    setSearchText,
    searchInputRef,
    filteredChampions,
    burnedGameByChamp,
    gridTargetLineup,
    gridTargetOpenRoles,
    isBanTurnNow,
    vaultFilterLabel,
    setDockTab,
    handleGridLockChampion,
    getHoverWinPreview,
    oppLockInIntel,
    setSelectedSlotIdx,
    laneMatchups,
    onOpenFilmRoom,
    onOpenPlayerPool,
    burnedSet,
    handleClearSlot,
    handleCycleFlexRole,
    handleSetFlexRole,
    slotOrderMode,
    setSlotOrderMode,
    oppRoleRes,
    liveMacro,
    oppPicks,
    liveMapPressure,
    duoThreats,
    oppBanDiagnoses,
    oppMapSide,
    dockTab,
    focusedOppChamp,
    setFocusedOppChamp,
    winCondition,
    crossRoleBlueprints,
    coordinatedPackages,
    onPinBlueprint,
    hasManualFlexOverrides,
    setOurRoleOverrides,
    setOppRoleOverrides,
    matchesVaultSurvivalClass,
    vaultSurvivalFilter,
    vaultViewMode,
    setVaultViewMode,
    fsAdvice,
    intelOpenReq,
    onPrintStageSheet,
    transitionModal,
    seriesPlans,
    seriesFillStrategy,
    ourRoleOverrides,
    oppRoleOverrides,
  };
}

export type DraftCockpitVm = ReturnType<typeof useDraftCockpit>;
