"use client";

import { isPre2026Matchup, presenceLabel } from "@/lib/meta-window";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Compass,
  Crosshair,
  Flame,
  Layers,
  Plus,
  Printer,
  Radar,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { LiveDraftCallPanel } from "./LiveDraftCallPanel";
import { LiveDraftRosterColumn } from "./LiveDraftRosterColumn";
import {
  LiveDraftTimeline,
  type CompletedSeriesGameSnapshot,
} from "./LiveDraftTimeline";
import { RiftMacroMap } from "./RiftMacroMap";
import { ScrimIntelBar } from "./ScrimIntelBar";
import {
  ChampionGrid,
  type GridSortMode,
  type HoverWinPreview,
} from "./cockpit/ChampionGrid";
import { IntelTabs } from "./cockpit/IntelTabs";
import { OpponentLockInCard } from "./cockpit/OpponentLockInCard";
import { RolePriorityCard } from "./cockpit/RolePriorityCard";
import { Scoreboard } from "./cockpit/Scoreboard";
import type { ShotClockState } from "./cockpit/DraftShotClock";
import { StageFocusBar } from "./cockpit/StageFocusBar";
import { TacticalBoardRead } from "./cockpit/TacticalBoardRead";

const BetweenGameModal = dynamic(
  () => import("./cockpit/BetweenGameModal").then((m) => m.BetweenGameModal),
  { ssr: false }
);
const ScenarioBranchDrawer = dynamic(
  () => import("./cockpit/ScenarioBranchDrawer").then((m) => m.ScenarioBranchDrawer),
  { ssr: false }
);
import { computeLiveFearlessPressure } from "@/lib/brief-engine";
import { pickOrderEvidence } from "@/lib/coach/side-advice";
import { evSizeLabel } from "@/lib/draft/ev-size";
import {
  getRelevantCoachNotes,
  type CoachNote,
  type CoachNoteScope,
} from "@/lib/coach-notes";
import type {
  ActionSuggestion,
  AiOpponentStrategy,
  DraftEdgeBreakdown,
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
  findDeniedOpponentFallbacks,
  findMirrorPlayers,
  buildDraftVerdict,
  formatDraftReviewMarkdown,
  formatWinPct,
  getCoachFocusLabel,
  getTeamScrimIntel,
  matchesCoachGridFilter,
  matchesFearlessVaultMetaClass,
  type CoachDraftFocus,
  type CoachFocusAwareSuggestion,
  type CoachGridFilter,
  type DraftBranchId,
  type DraftBranchSnapshot,
  type PickStealRisk,
  type ScrimAwareSuggestion,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
  type TurnCalibrationReceipt,
  type TwoPlyReplyRead,
} from "@/lib/pro-coach";
import {
  advise2026FirstSelection,
  auditProDraftReplay,
  build20TurnSchedule,
  chooseContextualAiMove,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  MIN_LANE_CALL_GAMES,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  recommendSlotActions,
  resolveMatchupEra,
  resolveTeamRolesAndFlex,
  resolveWardCall,
  ROLES,
} from "@/lib/draft-engine";
import { possessive, roleLabel, t } from "@/lib/i18n";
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
    nextConfig?: { nextMapSide?: MapSide; nextIsFirstPick?: boolean }
  ) => void;
  onResetGame: () => void;
  onResetSeries?: () => void;
  onTryGame3Fearless?: () => void;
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

export function DraftCockpitView({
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
  const [transitionModal, setTransitionModal] = useState<{ open: boolean; ourWon: boolean }>({
    open: false,
    ourWon: true,
  });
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
            label: `Denies ${bestTarget.player} (${bestTarget.wr}% · ${bestTarget.games} ${bestTarget.games === 1 ? "game" : "games"})`,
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
              label: `Own comfort: ${ownComfort.player} (${ownComfort.games} ${ownComfort.games === 1 ? "game" : "games"} · ${ownComfort.wr}%)`,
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

  return (
    <div className="space-y-1.5">
      <h1 className="sr-only">
        Live Draft Cockpit · {ourTeam.team_name} vs {oppTeam.team_name} · Game {inspectedGameNumber ?? gameNumber}
      </h1>
      <h2 className="sr-only">
        {seriesFormat === "bo1"
          ? "Draft Scoreboard, Shot Clock & Pool Depth"
          : "Draft Scoreboard, Shot Clock & Fearless Pressure"}
      </h2>

      {/* ================= 1. DECISION-FIRST SCOREBOARD (ENEMY NEXT MOVE + FEARLESS PRESSURE) ================= */}
      {stageFocus ? (
        <StageFocusBar
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          ourMapSide={ourMapSide}
          gameNumber={gameNumber}
          filledCount={filledCount}
          activeSlot={activeSlot}
          isOurTurn={isOurTurn}
          isDraftComplete={isDraftComplete}
          draftEdge={draftEdge}
          clockResetKey={`${activeIdx}:${gameNumber}:${ourTeam.team_id}:${oppTeam.team_id}`}
          clockResetNonce={clockResetNonce}
          clockStateRef={clockStateRef}
          canUndo={filledCount > 0 || undoStack.length > 0}
          onUndo={handleUndo}
          onExit={() => setStageFocus(false)}
        />
      ) : (
      <Scoreboard
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        ourMapSide={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].ourMapSide
            : ourMapSide
        }
        setOurMapSide={setOurMapSide}
        ourIsFirstPick={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].ourIsFirstPick
            : ourIsFirstPick
        }
        setOurIsFirstPick={handleToggleFirstPickSafe}
        gameNumber={inspectedGameNumber ?? gameNumber}
        seriesFormat={seriesFormat}
        onChangeSeriesFormat={onChangeSeriesFormat}
        seriesScore={seriesScore}
        filledCount={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].actions.filter(Boolean).length
            : filledCount
        }
        burnedFearless={burnedFearless}
        draftEdge={draftEdge}
        pickOrderNote={pickOrderEvidence(model, empirical2026)}
        oppNextSlot={nextOppSlot}
        oppNextMoves={oppNextPreview}
        ourPressure={ourPressure}
        oppPressure={oppPressure}
        showcaseSeries={showcaseSeries}
        onLoadShowcaseGame={onLoadShowcaseGame}
        onOpenTeamPicker={onOpenTeamPicker}
        onSwapTeams={onSwapTeams}
        autoOpponent={autoOpponent}
        onToggleAutoOpponent={onToggleAutoOpponent}
        scenarioBarOpen={scenarioBarOpen}
        onToggleScenarioBar={() => {
          setScenarioBarOpen((v) => {
            const next = !v;
            if (next) {
              setNotesPanelOpen(false);
              setScrimPanelOpen(false);
              setBranchDrawerOpen(false);
            }
            return next;
          });
        }}
        activeScenarioCount={activeScenarioCount}
        activeReplayActive={Boolean(activeReplayGame)}
        notesPanelOpen={notesPanelOpen}
        onToggleNotesPanel={() => {
          setNotesPanelOpen((v) => {
            const next = !v;
            if (next) {
              setScenarioBarOpen(false);
              setScrimPanelOpen(false);
              setBranchDrawerOpen(false);
            }
            return next;
          });
          if (!noteTarget) setNoteTarget(oppTeam.team_name);
        }}
        relevantNotesCount={relevantCoachNotes.length}
        scrimPanelOpen={scrimPanelOpen}
        onToggleScrimPanel={
          onAddScrimIntel
            ? () => {
                setScrimPanelOpen((v) => {
                  const next = !v;
                  if (next) {
                    setScenarioBarOpen(false);
                    setNotesPanelOpen(false);
                    setBranchDrawerOpen(false);
                  }
                  return next;
                });
              }
            : undefined
        }
        scrimIntelCount={oppScrimIntel.length}
        clockResetKey={`${activeIdx}:${gameNumber}:${ourTeam.team_id}:${oppTeam.team_id}`}
        clockResetNonce={clockResetNonce}
        clockStateRef={clockStateRef}
        onEnterStageFocus={() => {
          // Focus is for the live game, so leave any past-game inspection first.
          onSelectGameTab?.(null);
          setStageFocus(true);
          window.scrollTo({ top: 0 });
        }}
        isDraftComplete={isDraftComplete}
        selectedSlotChamp={selectedSlotIdx !== null && actions[selectedSlotIdx] ? actions[selectedSlotIdx] : null}
        onClearSelectedSlot={handleClearSelectedSlot}
        canUndo={filledCount > 0 || undoStack.length > 0}
        onUndo={handleUndo}
        canRedo={redoStack.length > 0}
        onRedo={handleRedo}
        onResetGame={handleResetGameWithClock}
        onResetSeries={onResetSeries}
        onTryGame3Fearless={onTryGame3Fearless}
        savedBranchCount={savedBranchCount}
        branchDrawerOpen={branchDrawerOpen}
        onToggleBranchDrawer={() => {
          setBranchDrawerOpen((v) => {
            const next = !v;
            if (next) {
              setScenarioBarOpen(false);
              setNotesPanelOpen(false);
              setScrimPanelOpen(false);
            }
            return next;
          });
        }}
        top5Pct={top5Pct}
        oppNextCalibration={oppNextCalibration}
        winLogLoss={winLogLoss}
        eloSideLogLoss={eloSideLogLoss}
        model={model}
        locale={locale}
      />
      )}

      {/* Hidden, not unmounted, in Stage Focus: open panels and half-typed notes come back on exit. */}
      <div className={stageFocus ? "hidden" : "space-y-1.5 empty:hidden"}>
      {ourTeam.has_2026 !== oppTeam.has_2026 && (
        <div
          role="note"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-1.5 text-[12px] text-amber-200"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>
            Cross-Season Matchup: {ourTeam.team_name} ({ourTeam.active_era_label}) vs {oppTeam.team_name} ({oppTeam.active_era_label}) — 2025-era team has 0 games under 2026 First Selection (Red+FP/Blue+SP).
          </span>
        </div>
      )}

      {(() => {
        const mirrorList = findMirrorPlayers(ourLineup, oppLineup);
        if (mirrorList.length === 0) return null;
        return (
          <div
            role="note"
            data-testid="mirror-player-warning"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-1.5 text-[12px] text-amber-200"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>
              <strong>Cross-Era Roster Overlap:</strong>{" "}
              {mirrorList.map((m) => `${m.playerName} (${roleLabel(m.ourRole, locale)})`).join(", ")}{" "}
              appears on both active rosters across different splits — interpret lane matchups accordingly.
            </span>
          </div>
        );
      })()}

      {/* Compact Unified Status Ribbon: AI Opponent (2-Ply) + Active Tactical Focus/Scenario + Collapsed Pinned Coach Notes */}
      {((autoOpponent && !activeReplayGame) ||
        (relevantCoachNotes.length > 0 && !notesPanelOpen) ||
        (!scenarioBarOpen && activeScenarioCount > 0)) && (
        <div
          data-testid="cockpit-status-ribbon"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.09] bg-[#0B101C]/90 px-3 py-2 sm:py-1.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 basis-full sm:basis-auto">
            {autoOpponent && !activeReplayGame && (
              <>
                <span
                  title="Live 2-ply lookahead opponent simulator reacting to open roles, synergies & team DNA"
                  className="inline-flex items-center gap-1 rounded-md bg-[#10B981]/20 border border-[#10B981]/30 px-2 py-0.5 text-[12px] font-bold text-[#34D399] shrink-0"
                >
                  <Bot className="h-3 w-3" />
                  {aiThinking
                    ? `AI · ${oppTeam.team_name} reading board...`
                    : `AI · ${oppTeam.team_name} (Live Sim)`}
                </span>
                {lastAiMove ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-[#D4D4D8] min-w-0">
                    <strong className="text-white shrink-0">
                      {lastAiMove.label} {lastAiMove.champion}
                    </strong>
                    <span className="rounded bg-white/10 px-1.5 py-px text-[12px] font-semibold text-[#6EE7B7] shrink-0">
                      {lastAiMove.categoryLabel}
                    </span>
                    <span className="text-[#A1A1AA] truncate hidden md:inline"> — {lastAiMove.reason}</span>
                  </span>
                ) : (
                  <span className="text-[#A1A1AA] break-words sm:truncate">
                    You: {ourTeam.team_name} · AI: {oppTeam.team_name} (reacts to live board)
                  </span>
                )}
              </>
            )}

            {!scenarioBarOpen && activeScenarioCount > 0 && (
              <div className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                {autoOpponent && !activeReplayGame && (
                  <span className="text-white/20 hidden sm:inline">·</span>
                )}
                {coachFocus !== "balanced" && (
                  <button
                    type="button"
                    onClick={() => setScenarioBarOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/18 border border-amber-400/35 px-2 py-0.5 text-[12px] font-semibold text-amber-200 hover:bg-amber-500/28 cursor-pointer"
                  >
                    <Crosshair className="h-3 w-3" />
                    <span>Focus: {getCoachFocusLabel(coachFocus, locale)}</span>
                  </button>
                )}
                {aiStrategy !== "team_dna" && (
                  <button
                    type="button"
                    onClick={() => setScenarioBarOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#38BDF8]/16 border border-[#38BDF8]/35 px-2 py-0.5 text-[12px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/25 cursor-pointer"
                  >
                    <Bot className="h-3 w-3" />
                    <span>AI Scenario: {aiStrategyLabel(aiStrategy)}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCoachFocus("balanced");
                    setAiStrategy("team_dna");
                  }}
                  className="text-[12px] font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
                >
                  Reset
                </button>
              </div>
            )}

            {relevantCoachNotes.length > 0 && !notesPanelOpen && (
              <div className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                {((autoOpponent && !activeReplayGame) || (!scenarioBarOpen && activeScenarioCount > 0)) && (
                  <span className="text-white/20 hidden sm:inline">·</span>
                )}
                <button
                  type="button"
                  onClick={() => setNotesPanelOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md bg-[#FBBF24]/12 border border-[#FBBF24]/25 px-2 py-0.5 text-[12px] font-semibold text-[#FDE68A] hover:bg-[#FBBF24]/22 cursor-pointer shrink-0"
                >
                  <StickyNote className="h-3 w-3" />
                  <span>Notes ({relevantCoachNotes.length})</span>
                </button>
                {relevantCoachNotes.slice(0, 2).map((n) => (
                  <span
                    key={n.id}
                    className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 text-[12px] text-[#E4E4E7]"
                  >
                    <strong className="text-[#FDE68A]">{n.target}:</strong>
                    <span className="truncate max-w-[190px]">{n.text}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
            {autoOpponent && !activeReplayGame && (
              <button
                type="button"
                aria-pressed={aiVarietySeed > 0}
                onClick={() =>
                  setAiVarietySeed((prev) => (prev > 0 ? 0 : ((Date.now() % 997) + 1)))
                }
                title="Switch between deterministic sparring (exact repeatable opponent) and realistic near-tie draft variety across games."
                className={`rounded-md border px-2 py-1 sm:py-0.5 font-mono text-[12px] font-semibold cursor-pointer ${
                  aiVarietySeed > 0
                    ? "border-emerald-400/50 bg-emerald-500/18 text-emerald-200"
                    : "border-white/[0.1] bg-white/[0.05] text-[#CBD5E1] hover:bg-white/12"
                }`}
              >
                {aiVarietySeed > 0 ? "Variety: Realistic" : "Variety: Fixed"}
              </button>
            )}
            {autoOpponent && !activeReplayGame && onOpenTeamPicker && (
              <button
                type="button"
                onClick={() => onOpenTeamPicker("opp")}
                className="rounded-md bg-white/[0.06] px-2 py-1 sm:py-0.5 text-[12px] font-medium text-[#E4E4E7] hover:bg-white/12 cursor-pointer"
              >
                Change Opp Team
              </button>
            )}
            {autoOpponent && !activeReplayGame && (
              <button
                type="button"
                onClick={() => onToggleAutoOpponent?.(false)}
                className="rounded-md px-2 py-1 sm:px-1 sm:py-0.5 text-[12px] font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Pause AI
              </button>
            )}
            {relevantCoachNotes.length > 0 && !notesPanelOpen && (
              <button
                type="button"
                onClick={() => setNotesPanelOpen(true)}
                className="rounded-md bg-white/[0.06] px-2 py-1 sm:py-0.5 text-[12px] font-medium text-[#D4D4D8] hover:bg-white/12 cursor-pointer"
              >
                Manage Notes
              </button>
            )}
          </div>
        </div>
      )}

      {/* Structured Tactical Focus & AI Opponent Sparring Scenario Bar (Collapsible — Zero 0/20 Clutter!) */}
      {scenarioBarOpen && (
        <div
          data-testid="scenario-focus-bar"
          className="rounded-xl border border-amber-400/28 bg-[#0B101C]/95 px-3.5 py-2.5 space-y-2 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-amber-200">
              <Crosshair className="h-3.5 w-3.5 text-amber-300" />
              <span>Tactical Draft Focus & AI Sparring Scenario</span>
              <span className="hidden sm:inline text-[12px] font-normal text-[#94A3B8]">
                · Deterministic live overlay over real player pools & active patch ($0, instant)
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {activeScenarioCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCoachFocus("balanced");
                    setAiStrategy("team_dna");
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.12] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setScenarioBarOpen(false)}
                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#D4D4D8] hover:bg-white/[0.12] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {/* Row 1a: Role Pinch Focus */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[116px] shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              Role Pinch:
            </span>
            {(
              [
                "balanced",
                "pinch_top",
                "pinch_jungle",
                "pinch_mid",
                "pinch_bot",
                "pinch_support",
              ] as const
            ).map((f) => {
              const active = coachFocus === f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCoachFocus(f)}
                  className={`tactical-btn rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                    active
                      ? "border-amber-400/60 bg-amber-500/22 text-amber-100"
                      : "border-white/[0.08] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {getCoachFocusLabel(f, locale)}
                </button>
              );
            })}
          </div>

          {/* Row 1b: Comp Identity Focus */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-[116px] shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              Comp Identity:
            </span>
            {(
              [
                "early_tempo",
                "late_scaling",
                "hard_engage",
                "protect_carry",
                "poke_siege",
                "flex_blind",
              ] as const
            ).map((f) => {
              const active = coachFocus === f;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCoachFocus(f)}
                  className={`tactical-btn rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                    active
                      ? "border-[#38BDF8]/65 bg-[#0284C7]/25 text-[#E0F2FE]"
                      : "border-white/[0.08] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {getCoachFocusLabel(f, locale)}
                </button>
              );
            })}
          </div>

          {/* Row 2: AI Opponent Sparring Scenario */}
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
            <span className="w-[116px] shrink-0 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              AI Opp Scenario:
            </span>
            {(
              [
                "team_dna",
                "pinch_weakest",
                "heavy_meta",
                "target_top",
                "target_jungle",
                "target_mid",
                "target_bot",
                "target_support",
              ] as const
            ).map((st) => {
              const active = aiStrategy === st;
              return (
                <button
                  key={st}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setAiStrategy(st);
                    if (st !== "team_dna" && !autoOpponent && !activeReplayGame && onToggleAutoOpponent) {
                      onToggleAutoOpponent(true);
                      toast.success(
                        `AI Opponent enabled: ${oppTeam.team_name} · ${aiStrategyLabel(st)}`,
                        { id: "ai-scenario-auto", duration: 2200 }
                      );
                    }
                  }}
                  className={`tactical-btn rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                    active
                      ? "border-[#38BDF8]/60 bg-[#38BDF8]/22 text-[#E0F2FE]"
                      : "border-white/[0.08] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {aiStrategyLabel(st)}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={aiVarietySeed > 0}
              onClick={() => {
                setAiVarietySeed((prev) => (prev > 0 ? 0 : ((Date.now() % 997) + 1)));
              }}
              title="Switch between deterministic sparring (exact repeatable opponent) and realistic near-tie draft variety across games."
              className={`ml-auto tactical-btn rounded-lg border px-2 py-1 font-mono text-[12px] font-semibold cursor-pointer ${
                aiVarietySeed > 0
                  ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200"
                  : "border-white/[0.08] bg-white/[0.03] text-[#94A3B8] hover:bg-white/[0.09] hover:text-white"
              }`}
            >
              {aiVarietySeed > 0 ? "AI Variety: Realistic" : "AI Variety: Fixed"}
            </button>
          </div>
        </div>
      )}

      {/* Private Scrim / Pocket-Pick Intel Bar (Visible when active or toggled) */}
      {onAddScrimIntel && onDeleteScrimIntel && (oppScrimIntel.length > 0 || scrimPanelOpen) && (
        <ScrimIntelBar
          oppTeam={oppTeam}
          oppLineup={oppLineup}
          entries={oppScrimIntel}
          onAdd={onAddScrimIntel}
          onAddBatch={onAddScrimIntelBatch}
          onDelete={onDeleteScrimIntel}
          model={model}
          locale={locale}
          compact
        />
      )}

      {/* Expanded Pinned Coach Prep Notes Drawer (Only takes vertical space when opened!) */}
      {notesPanelOpen && (
        <div className="rounded-xl border border-[#FBBF24]/25 bg-[#0B101C]/90 px-3.5 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#FDE68A]">
              <StickyNote className="h-3.5 w-3.5" />
              Pinned Coach Notes ({relevantCoachNotes.length})
            </span>
            <button
              type="button"
              onClick={() => setNotesPanelOpen(false)}
              className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#D4D4D8] hover:bg-white/12 cursor-pointer"
            >
              Collapse
            </button>
          </div>

          {notesPanelOpen && (
            <div className="space-y-2.5 border-t border-white/[0.06] pt-2.5">
              {relevantCoachNotes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {relevantCoachNotes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-2 rounded-lg bg-white/[0.035] px-2.5 py-1.5 text-[12px]"
                    >
                      <div className="min-w-0">
                        <span className="mr-1.5 rounded bg-[#FBBF24]/15 px-1.5 py-0.5 text-[12px] font-semibold uppercase text-[#FDE68A]">
                          {n.scope}
                        </span>
                        <strong className="text-white">{n.target}:</strong>{" "}
                        <span className="text-[#D4D4D8]">{n.text}</span>
                      </div>
                      {onDeleteCoachNote && (
                        <button
                          type="button"
                          onClick={() => onDeleteCoachNote(n.id)}
                          aria-label="Delete note"
                          className="shrink-0 rounded p-1 text-[#71717A] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {onAddCoachNote && (
                <form onSubmit={handleSubmitCoachNote} className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[12px]">
                    {(
                      [
                        ["team", "Team"],
                        ["player", "Player"],
                        ["champion", "Champion"],
                      ] as const
                    ).map(([sc, lbl]) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => {
                          setNoteScope(sc);
                          if (sc === "team") setNoteTarget(oppTeam.team_name);
                          else if (sc === "player") setNoteTarget(oppLineup.mid?.player_name ?? "");
                          else setNoteTarget(slotSuggestions[0]?.champion ?? ourPicks[0] ?? "");
                        }}
                        className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                          noteScope === sc
                            ? "bg-white/14 text-white font-semibold"
                            : "text-[#8E8E99] hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    id="draft-coach-note-target"
                    name="draft-coach-note-target"
                    type="text"
                    aria-label="Coach note target"
                    value={noteTarget}
                    onChange={(e) => setNoteTarget(e.target.value)}
                    placeholder={
                      noteScope === "team"
                        ? oppTeam.team_name
                        : noteScope === "player"
                          ? oppLineup.mid?.player_name ?? "Player"
                          : slotSuggestions[0]?.champion ?? "Champion"
                    }
                    className="w-36 rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[12px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                  />
                  <input
                    id="draft-coach-note-text"
                    name="draft-coach-note-text"
                    type="text"
                    aria-label="Coach note text"
                    value={noteDraftText}
                    onChange={(e) => setNoteDraftText(e.target.value)}
                    placeholder="e.g., Ban Ryze if they take Red + 1st Pick..."
                    className="min-w-[200px] flex-1 rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[12px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Pin Note</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pro Replay Scrubber & 20-Turn AI Audit */}
      {replayGameObj && activeReplayGame && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0B101C]/90 border border-white/[0.07] px-3.5 py-1.5 text-[12px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded bg-[#3B82F6]/16 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#93C5FD]">
                REPLAY
              </span>
              <span className="font-semibold text-white">
                {activeReplayGame.series.score_summary} · Game {replayGameObj.game_number}
              </span>
              <span className="font-mono text-[12px] text-[#8E8E99]">
                Turn {replayTurnCount}/20
              </span>
              {replayActualNext && (
                <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
                  <span className="text-[#71717A]">Next (T{replayTurnCount + 1}):</span>
                  <ChampAvatar
                    name={replayActualNext.champion}
                    ddKey={model.champions[replayActualNext.champion]?.dd_key}
                    size="xs"
                    banned={replayActualNext.type === "ban"}
                    className="!w-5 !h-5"
                  />
                  <strong className="text-white">
                    {replayActualNext.type === "ban" ? "BAN" : "PICK"} {replayActualNext.champion}
                  </strong>
                  {replayTop5Rank >= 0 ? (
                    <span className="rounded bg-[#10B981]/16 px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[#34D399]">
                      {replayNextRankInfo?.isCausal ? "Causal " : ""}Top-5 HIT (#{replayTop5Rank + 1})
                    </span>
                  ) : replayNextRankInfo?.isCausal ? (
                    <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[#94A3B8]">
                      Causal #{replayNextRankInfo.rank}
                    </span>
                  ) : null}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAuditOpen((v) => !v)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                  auditOpen
                    ? "bg-[#3B82F6] text-white"
                    : "bg-[#3B82F6]/16 text-[#93C5FD] hover:bg-[#3B82F6]/28"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>20-Turn AI Audit</span>
              </button>
              <button
                type="button"
                disabled={replayTurnCount <= 0}
                onClick={() => applyReplayTurn(replayTurnCount - 1)}
                aria-label="Previous turn"
                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] text-white disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                id="pro-replay-turn-scrubber"
                name="pro-replay-turn-scrubber"
                type="range"
                min={0}
                max={replayGameObj.draft_actions.length}
                value={replayTurnCount}
                onChange={(e) => applyReplayTurn(Number(e.target.value))}
                aria-label={t(locale, "replay_scrubber_title")}
                className="w-28 sm:w-36 accent-[#3B82F6]"
              />
              <button
                type="button"
                disabled={replayTurnCount >= replayGameObj.draft_actions.length}
                onClick={() => applyReplayTurn(replayTurnCount + 1)}
                aria-label="Next turn"
                className="rounded-md bg-white px-2 py-0.5 text-[12px] font-semibold text-[#09090B] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {onCloseReplay && (
                <button
                  type="button"
                  aria-label="Close replay"
                  onClick={() => {
                    setAuditOpen(false);
                    onCloseReplay();
                  }}
                  className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {auditOpen && proAudit && (
            <div className="studio-surface rounded-2xl border border-[#3B82F6]/30 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[#60A5FA]" />
                    <h3 className="font-display text-[15px] font-bold text-white">
                      20-Turn Draft Audit — d-Rift AI vs. Pro Stage Reality
                    </h3>
                  </div>
                  <p className="text-[12px] text-[#8E8E99]">
                    {proAudit.isCausalTrace
                      ? "Every turn is scored causally with zero future leakage (t_train < t_game). Click any turn or turning point to jump the board directly."
                      : "Archive replay scored with the end-of-season model snapshot (non-causal archive view). Click any turn or turning point to jump the board directly."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[12px] tabular-nums">
                  <div className="rounded-lg bg-[#10B981]/14 px-2.5 py-1 text-[#34D399] font-semibold">
                    Top-5: {proAudit.top5Hits}/{proAudit.totalTurns} ({proAudit.hitRateTop5Pct}%)
                  </div>
                  <div className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-white">
                    #1 Exact: <strong>{proAudit.top1Hits}</strong> · Top-3:{" "}
                    <strong>{proAudit.top3Hits}</strong>
                  </div>
                  <div className="rounded-lg bg-white/[0.05] px-2.5 py-1 text-[#D4D4D8]">
                    Bans {proAudit.banTop5Hits}/{proAudit.banTurns} · Picks {proAudit.pickTop5Hits}/
                    {proAudit.pickTurns}
                  </div>
                </div>
              </div>

              {proAudit.turningPoints.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-semibold text-[#8E8E99]">
                    Key Turning Points:
                  </span>
                  {proAudit.turningPoints.map((tp) => (
                    <button
                      key={tp.seq}
                      type="button"
                      onClick={() => applyReplayTurn(tp.seq)}
                      className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] cursor-pointer ${
                        replayTurnCount === tp.seq
                          ? "border-[#3B82F6] bg-[#3B82F6]/18 text-white"
                          : "border-white/[0.08] bg-white/[0.03] text-[#E4E4E7] hover:bg-white/[0.08]"
                      }`}
                    >
                      <span className="font-mono text-[12px] text-[#8E8E99]">
                        T{tp.seq} · {tp.label}
                      </span>
                      <ChampAvatar
                        name={tp.actualChampion}
                        ddKey={model.champions[tp.actualChampion]?.dd_key}
                        size="xs"
                        className="!w-4 !h-4"
                      />
                      <strong className="text-white">{tp.actualChampion}</strong>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5 max-h-[240px] overflow-y-auto pr-1">
                {proAudit.turns.map((tr) => {
                  const isCurrent = replayTurnCount === tr.seq;
                  const badgeStyle =
                    tr.verdict === "exact"
                      ? "bg-[#10B981]/20 text-[#34D399]"
                      : tr.verdict === "top3"
                        ? "bg-[#3B82F6]/20 text-[#93C5FD]"
                        : tr.verdict === "top5"
                          ? "bg-white/12 text-[#E4E4E7]"
                          : "bg-amber-500/15 text-amber-300";
                  const badgeText =
                    tr.verdict === "exact"
                      ? "AI #1"
                      : tr.aiRank !== null && tr.aiRank <= 5
                        ? `Top-5 (#${tr.aiRank})`
                        : tr.aiRank !== null
                          ? `#${tr.aiRank}`
                          : "Pivot";
                  return (
                    <button
                      key={tr.seq}
                      type="button"
                      onClick={() => applyReplayTurn(tr.seq)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? "border-[#3B82F6] bg-[#3B82F6]/14"
                          : "border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar
                          name={tr.actualChampion}
                          ddKey={model.champions[tr.actualChampion]?.dd_key}
                          size="xs"
                          banned={tr.type === "ban"}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-[12px]">
                            <span className="font-mono text-[#71717A]">
                              {tr.seq}. {tr.label}
                            </span>
                            <span className="truncate font-semibold text-white">
                              {tr.actualChampion}
                            </span>
                          </div>
                          <div className="truncate text-[12px] text-[#8E8E99]">
                            AI #1: {tr.aiTop1}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[12px] font-semibold ${badgeStyle}`}
                      >
                        {badgeText}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional Bo5 Blueprint Bar */}
      {activeBlueprint && Object.keys(activeBlueprint).length > 0 && (() => {
        const isOurPickTurn = isOurTurn && activeSlot?.type === "pick" && !isDraftComplete;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0B101C]/90 border border-[#3B82F6]/35 px-3.5 py-2 text-[12px] shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-3.5 w-3.5 text-[#60A5FA]" />
              <span className="font-semibold text-[#93C5FD]">
                {activeBlueprintFormat === "bo3" ? "Bo3" : "Bo5"} Blueprint (Game {gameNumber})
              </span>
              {!isDraftComplete && (
                <span
                  className={`rounded-md border px-2 py-0.5 font-mono text-[12px] font-semibold ${
                    isOurPickTurn
                      ? "border-[#10B981]/50 bg-[#10B981]/18 text-[#6EE7B7]"
                      : "border-white/[0.18] bg-white/[0.06] text-[#CBD5E1]"
                  }`}
                >
                  {isOurPickTurn
                    ? `Your Pick Turn (${activeSlot?.label}) · Click to lock`
                    : "Available on your Pick turns"}
                </span>
              )}
              {ROLES.map((r) => {
                const ch = activeBlueprint[r];
                if (!ch) return null;
                const locked = ourPicks.includes(ch);
                const blocked = unavailable.has(ch) && !locked;
                const canPickPlanned =
                  isOurTurn && activeSlot?.type === "pick" && !blocked && !locked && !isDraftComplete;
                const pillTitle = locked
                  ? `${ch} already locked for ${ourTeam.team_name}`
                  : blocked
                    ? `${ch} unavailable (banned, burned, or taken)`
                    : canPickPlanned
                      ? `Lock planned ${roleLabel(r, locale)} pick: ${ch} (${activeSlot?.label})`
                      : "Available on your Pick turns";
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={!canPickPlanned}
                    title={pillTitle}
                    onClick={() => {
                      if (!canPickPlanned) return;
                      lockChampion(ch);
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] transition-colors ${
                      locked
                        ? "border-[#10B981]/45 bg-[#10B981]/18 text-[#34D399] cursor-default"
                        : blocked
                          ? "border-[#EF4444]/35 bg-[#EF4444]/14 text-[#FCA5A5] line-through opacity-75 cursor-not-allowed"
                          : canPickPlanned
                            ? "border-[#10B981]/55 bg-[#10B981]/18 text-[#D1FAE5] hover:bg-[#10B981]/30 hover:border-[#34D399] cursor-pointer"
                            : "border-white/[0.16] bg-white/[0.06] text-[#E2E8F0] cursor-not-allowed"
                    }`}
                  >
                    <span
                      className={`font-semibold ${
                        canPickPlanned ? "text-[#A7F3D0]" : locked ? "text-[#34D399]" : "text-[#94A3B8]"
                      }`}
                    >
                      {roleLabel(r, locale)}
                    </span>
                    <span className="font-semibold">{ch}</span>
                  </button>
                );
              })}
            </div>
            {onClearBlueprint && (
              <button
                type="button"
                onClick={onClearBlueprint}
                aria-label={`Clear ${activeBlueprintFormat === "bo3" ? "Bo3" : "Bo5"} Blueprint`}
                className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })()}

      {/* Deep-Series Hard Fearless Decay 1-Line Badge (activates ONLY on Game 3+ — 0px Game 1 bloat!) */}
      {gameNumber >= 3 && (
        <div
          data-testid="live-deep-series-badge"
          className="bento-card flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 px-3.5 py-1.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F59E0B]/18 border border-[#F59E0B]/35 px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wide text-[#FCD34D] shrink-0">
              <Flame className="h-3 w-3" />
              <span>G{gameNumber} Fearless Split</span>
            </span>
            <span className="text-[#E2E8F0] font-medium leading-snug">
              {deepSeriesComparison.summaryLine}
            </span>
          </div>
          <span className="font-mono text-[12px] text-[#94A3B8] tabular-nums shrink-0">
            G3–5: {ourTeam.team_name} {deepSeriesComparison.ours.g35WrPct ?? "—"}% (n={deepSeriesComparison.ours.g35Games}) vs{" "}
            {oppTeam.team_name} {deepSeriesComparison.opp.g35WrPct ?? "—"}% (n={deepSeriesComparison.opp.g35Games})
          </span>
        </div>
      )}

      {/* Multi-Branch Scenario Tree Drawer (A / B / C) — Hidden at 0/20 until toggled */}
      {branchDrawerOpen && (
        <ScenarioBranchDrawer
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          branches={branches}
          branchNames={branchNames}
          onChangeBranchName={handleChangeBranchName}
          onSaveBranch={handleSaveBranch}
          onLoadBranch={handleLoadBranch}
          onDeleteBranch={handleDeleteBranch}
          compareLeft={compareLeft}
          compareRight={compareRight}
          onChangeCompareLeft={handleChangeCompareLeft}
          onChangeCompareRight={handleChangeCompareRight}
          liveBoard={liveBoardSummary}
          schedule={schedule}
          onClose={handleCloseBranchDrawer}
          model={model}
          locale={locale}
        />
      )}
      </div>

      {/* ================= 2. 3-COLUMN DECISION-FIRST STAGE (PICKS + AI CALL + GRID + OPP PICKS) ================= */}
      {(() => {
        const inspectingPastSnap =
          inspectedGameNumber !== null &&
          inspectedGameNumber !== gameNumber &&
          completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber]
            : null;
        const displayActions = inspectingPastSnap ? inspectingPastSnap.actions : actions;
        const displayMapSide = inspectingPastSnap ? inspectingPastSnap.ourMapSide : ourMapSide;
        const displayOppMapSide: MapSide = displayMapSide === "blue" ? "red" : "blue";
        const displayIsFp = inspectingPastSnap ? inspectingPastSnap.ourIsFirstPick : ourIsFirstPick;
        const displaySchedule = inspectingPastSnap
          ? build20TurnSchedule(
              displayIsFp ? ourTeam.team_id : oppTeam.team_id,
              displayIsFp ? oppTeam.team_id : ourTeam.team_id
            )
          : schedule;
        const displayIndexed = displaySchedule.map((s, i) => ({ s, i }));
        const dispOurBans = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "ban")
          : ourSlotsBans;
        const dispOurPicks = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "pick")
          : ourSlotsPicks;
        const dispOppBans = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "ban")
          : oppSlotsBans;
        const dispOppPicks = inspectingPastSnap
          ? displayIndexed.filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "pick")
          : oppSlotsPicks;
        const currentBannedSet = new Set<string>([...ourBans, ...oppBans]);

        return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 xl:gap-4 items-start">
        {/* DOM order is the mobile order: call, grid, our roster, their roster. Desktop places columns with lg:order-*. */}
        {/* CENTER 6 COLS: Plain-Language #1 AI Call + Candidate Bars + Champion Grid (Above the Fold) */}
        <div className="lg:order-3 lg:col-span-6 min-w-0 space-y-2.5">
          {inspectingPastSnap ? (
            <div
              data-testid="inspecting-past-game-banner"
              className="bento-card rounded-2xl border-[#0284C7]/45 bg-[#F0F9FF] p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#0284C7]">
                    Completed Game Inspection · Read-Only
                  </div>
                  <h2 className="font-broadcast text-[20px] font-extrabold uppercase text-[#0B0F17]">
                    Game {inspectingPastSnap.gameNumber} —{" "}
                    {inspectingPastSnap.winner === "us"
                      ? `${ourTeam.team_name} Won`
                      : inspectingPastSnap.winner === "opp"
                        ? `${oppTeam.team_name} Won`
                        : "Completed"}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectGameTab?.(null)}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-2 text-[12px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Return to Live Game {gameNumber}</span>
                </button>
              </div>
              <p className="text-[12.5px] text-[#344054]">
                Reviewing {ourTeam.team_name} ({displayMapSide === "blue" ? "Blue" : "Red"} ·{" "}
                {displayIsFp ? "1st Pick" : "2nd Pick"}) vs {oppTeam.team_name}. All 10 picked
                champions from this game are permanently locked in the Hard Fearless Vault.
              </p>
            </div>
          ) : (
          <>
          <LiveDraftCallPanel
            isDraftComplete={isDraftComplete}
            isOurTurn={isOurTurn}
            gameNumber={gameNumber}
            activeIdx={activeIdx}
            activeSlot={activeSlot}
            actingTeam={actingTeam}
            waitingTeam={waitingTeam}
            actingLineup={actingLineup}
            waitingLineup={waitingLineup}
            actingPicks={actingPicks}
            waitingPicks={waitingPicks}
            slotSuggestions={activeHeroSuggestions}
            deniedFallbacks={deniedFallbacks}
            stealRisk={topPickStealRisk}
            twoPlyReply={twoPlyReply}
            turnCalibration={turnCalibration}
            comfortSlider={comfortSlider}
            onComfortSliderChange={setComfortSlider}
            onLockChampion={lockChampion}
            onCompleteGame={onCompleteGame}
            onOpenTransitionModal={(won) => setTransitionModal({ open: true, ourWon: won })}
            onResetSeries={onResetSeries}
            seriesFormat={seriesFormat}
            seriesScore={seriesScore}
            fiveAxis={fiveAxis}
            verdict={draftVerdict}
            bot2v2Read={bot2v2Read}
            onCopyDraftReview={handleCopyDraftReview}
            ourTeam={ourTeam}
            oppTeam={oppTeam}
            ourMapSide={ourMapSide}
            ourOpenRoleProbs={ourRoleRes.openRoleProbs}
            unavailable={unavailable}
            rolePriorityReport={rolePriorityReport}
            metaWindow={metaWindow}
            rankMode={aiRankMode}
            onRankModeChange={setAiRankMode}
            model={model}
            locale={locale}
          />

          <ChampionGrid
            pre2026={isPre2026Matchup(ourTeam, oppTeam)}
            roleFilter={roleFilter}
            onRoleFilterChange={(rf) => {
              setVaultSurvivalFilter(null);
              setRoleFilter(rf);
            }}
            gridSortMode={gridSortMode}
            onGridSortModeChange={setGridSortMode}
            coachFilter={coachFilter}
            onCoachFilterChange={(cf) => {
              setVaultSurvivalFilter(null);
              setCoachFilter(cf);
            }}
            coachFilterCounts={coachFilterCounts}
            searchText={searchText}
            onSearchTextChange={setSearchText}
            searchInputRef={searchInputRef}
            filteredChampions={filteredChampions}
            unavailable={unavailable}
            burnedGameByChamp={burnedGameByChamp}
            burnedFearless={burnedFearless}
            activeRoster={gridTargetLineup}
            openRoleProbs={gridTargetOpenRoles}
            isBanTurn={isBanTurnNow}
            isDraftComplete={isDraftComplete}
            seriesFormat={seriesFormat}
            activeVaultFilterLabel={vaultFilterLabel}
            onClearVaultFilter={() => setVaultSurvivalFilter(null)}
            onOpenFearlessVault={() => {
              setDockTab("fearless");
              window.requestAnimationFrame(() =>
                document
                  .getElementById("live-fearless-vault-matrix")
                  ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
              );
            }}
            onLockChampion={handleGridLockChampion}
            getHoverWinPreview={getHoverWinPreview}
            model={model}
            locale={locale}
          />

          {/* Compact 1-line Quick-Peek Jump Strip placed BELOW ChampionGrid */}
          {!stageFocus && (oppLockInIntel || rolePriorityReport) && (
            <div className="flex flex-wrap items-center gap-1.5 px-0.5 text-[12px]" data-quick-peek-strip="true">
              {oppLockInIntel && (
                <button
                  type="button"
                  onClick={() => {
                    setDockTab("comp");
                    window.requestAnimationFrame(() =>
                      document
                        .getElementById("live-opp-lockin-card")
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                    );
                  }}
                  className="quick-peek-pill-opp tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#F43F5E]/35 bg-[#FFF1F2] px-2.5 py-1 font-semibold text-[#BE123C] hover:bg-[#FFE4E6] cursor-pointer"
                >
                  <ChampAvatar
                    name={oppLockInIntel.champion}
                    ddKey={model.champions[oppLockInIntel.champion]?.dd_key}
                    size="xs"
                    className="!h-4 !w-4"
                  />
                  <span>
                    {oppTeam.team_name} Read: <strong>{oppLockInIntel.champion}</strong> · {oppLockInIntel.verdictBadge} ↓
                  </span>
                </button>
              )}
              {rolePriorityReport && (
                <button
                  type="button"
                  onClick={() => {
                    setDockTab("comp");
                    window.requestAnimationFrame(() =>
                      document
                        .getElementById("live-role-priority-card")
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                    );
                  }}
                  className="quick-peek-pill-role tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#1D4ED8]/30 bg-[#EFF6FF] px-2.5 py-1 font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer"
                >
                  <span>
                    Role Priority: <strong>{roleLabel(rolePriorityReport.recommendedRole, locale)}</strong> (
                    {rolePriorityReport.options[0]?.champion}) ↓
                  </span>
                </button>
              )}
            </div>
          )}
          </>
          )}
        </div>

        {/* Per-game tabs + 20-slot timeline: full width above the stage on desktop, below the grid on mobile */}
        <div className={stageFocus ? "hidden" : "lg:order-1 lg:col-span-12 lg:-mb-2 min-w-0"}>
      <LiveDraftTimeline
        seriesFormat={seriesFormat}
        activeGameNumber={gameNumber}
        inspectedGameNumber={inspectedGameNumber}
        completedGames={completedGames}
        onSelectGameTab={(gn) => onSelectGameTab?.(gn)}
        ourTeamId={ourTeam.team_id}
        ourMapSide={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].ourMapSide
            : ourMapSide
        }
        schedule={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? build20TurnSchedule(
                completedGames[inspectedGameNumber].ourIsFirstPick
                  ? ourTeam.team_id
                  : oppTeam.team_id,
                completedGames[inspectedGameNumber].ourIsFirstPick
                  ? oppTeam.team_id
                  : ourTeam.team_id
              )
            : schedule
        }
        actions={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? completedGames[inspectedGameNumber].actions
            : actions
        }
        activeIdx={activeIdx}
        isDraftComplete={
          inspectedGameNumber !== null && completedGames[inspectedGameNumber]
            ? true
            : isDraftComplete
        }
        onSelectSlot={setSelectedSlotIdx}
        model={model}
      />
        </div>

        {/* LEFT 3 COLS: Our Picks + Bans */}
        <div className="lg:order-2 lg:col-span-3 min-w-0">
        <LiveDraftRosterColumn
          side="our"
          team={ourTeam}
          lineup={ourLineup}
          oppTeam={oppTeam}
          oppLineup={oppLineup}
          laneMatchups={laneMatchups}
          onOpenFilmRoom={onOpenFilmRoom}
          onOpenPlayerPool={onOpenPlayerPool}
          burnedSet={burnedSet}
          bannedSet={currentBannedSet}
          mapSide={displayMapSide}
          isFirstPick={displayIsFp}
          pickSlots={dispOurPicks}
          banSlots={dispOurBans}
          actions={displayActions}
          activeIdx={activeIdx}
          isDraftComplete={Boolean(inspectingPastSnap) || isDraftComplete}
          onSelectSlot={(idx) => !inspectingPastSnap && setSelectedSlotIdx(idx)}
          onClearSlot={inspectingPastSnap ? undefined : handleClearSlot}
          onCycleFlexRole={inspectingPastSnap ? undefined : (ch) => handleCycleFlexRole("our", ch)}
          onSetFlexRole={inspectingPastSnap ? undefined : (ch, role) => handleSetFlexRole("our", ch, role)}
          resolvedPicks={ourRoleRes.resolvedPicks}
          openRoleProbs={ourRoleRes.openRoleProbs}
          slotOrderMode={slotOrderMode}
          onToggleSlotOrderMode={() =>
            setSlotOrderMode((m) => (m === "pick" ? "lane" : "pick"))
          }
          model={model}
          locale={locale}
        />
        </div>

        {/* RIGHT 3 COLS: Opponent Picks + Bans */}
        <div className="lg:order-4 lg:col-span-3 min-w-0">
        <LiveDraftRosterColumn
          side="opp"
          team={oppTeam}
          lineup={oppLineup}
          oppTeam={ourTeam}
          oppLineup={ourLineup}
          laneMatchups={laneMatchups}
          onOpenFilmRoom={onOpenFilmRoom}
          onOpenPlayerPool={onOpenPlayerPool}
          burnedSet={burnedSet}
          bannedSet={currentBannedSet}
          mapSide={displayOppMapSide}
          isFirstPick={!displayIsFp}
          pickSlots={dispOppPicks}
          banSlots={dispOppBans}
          actions={displayActions}
          activeIdx={activeIdx}
          isDraftComplete={Boolean(inspectingPastSnap) || isDraftComplete}
          onSelectSlot={(idx) => !inspectingPastSnap && setSelectedSlotIdx(idx)}
          onClearSlot={inspectingPastSnap ? undefined : handleClearSlot}
          onCycleFlexRole={inspectingPastSnap ? undefined : (ch) => handleCycleFlexRole("opp", ch)}
          onSetFlexRole={inspectingPastSnap ? undefined : (ch, role) => handleSetFlexRole("opp", ch, role)}
          resolvedPicks={oppRoleRes.resolvedPicks}
          openRoleProbs={oppRoleRes.openRoleProbs}
          slotOrderMode={slotOrderMode}
          onToggleSlotOrderMode={() =>
            setSlotOrderMode((m) => (m === "pick" ? "lane" : "pick"))
          }
          model={model}
          locale={locale}
        />
        </div>
      </div>
        );
      })()}

      {/* ================= 3. COMPACT TABBED TACTICAL DOCK (REPLACES STACKED PANEL WALL) ================= */}
      {(() => {
        const oppJglName = oppLineup.jungle?.player_name ?? "Opp JGL";
        const topStartPct = Math.round(liveMacro.startTopProb * 100);
        const grubsPct = Math.round(liveMacro.grubsProb * 100);
        const drakePct = Math.round(liveMacro.drakeProb * 100);
        const fbPct = Math.round((liveMacro.firstBloodRate ?? oppTeam.macro.first_blood?.rate ?? 0.5) * 100);
        const era = resolveMatchupEra(ourTeam, oppTeam);
        const grubsTimer = era.grubsShortTime;
        const effectiveGankLane =
          liveMacro.draftGankRead?.status === "pivots_from_hist"
            ? liveMacro.draftGankRead.targetLane
            : liveMacro.primaryGankLane;
        const gankLaneLabel = effectiveGankLane
          ? roleLabel(effectiveGankLane, locale)
          : null;
        const startN = oppTeam.macro.jungle_start_top.n;
        const wardAction = resolveWardCall(era, effectiveGankLane, startN >= MIN_LANE_CALL_GAMES ? topStartPct : null);
        const gankTail = gankLaneLabel ? `1st ${gankLaneLabel}` : "no gank call";
        const isLockedJgl = Boolean(liveMacro.conditionedOnJungler);
        const hasAnyPicks = ourPicks.length + oppPicks.length > 0;
        const hasLiveBoard = liveMapPressure.ready;
        const gd14Pct =
          liveMacro.gd14LeadProb !== undefined ? Math.round(liveMacro.gd14LeadProb * 100) : null;
        const winNow = formatWinPct(draftEdge.projectedProb, draftEdge.probBand);
        const alertCount = duoThreats.length + oppBanDiagnoses.length;
        // On a finished draft the verdict card owns every warning, so the dock repeats none of them.
        const redFlags = isDraftComplete ? [] : fiveAxis.redFlags;
        const oppSideSlice = oppTeam.explorer.scenarios[oppMapSide];
        const useOppSideSlice = Boolean(oppSideSlice && oppSideSlice.summary.games >= 4);

        return (
          <section
            data-testid="live-tactical-dock"
            className={stageFocus ? "hidden" : "bento-card rounded-2xl overflow-hidden"}
          >
            {/* Always-Visible Summary Pill Bar + 4 Clean Dock Tabs */}
            <div className="border-b border-[#E4E7EC] bg-[#F8F9FB] px-3.5 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Segmented Dock Tabs (Fearless Vault hidden cleanly in Bo1) */}
                <div
                  role="tablist"
                  aria-label="Live draft tactical dock"
                  className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#E4E7EC] bg-white p-0.5 text-[12px] font-bold"
                >
                  {(
                    [
                      ["comp", "Comp Audit & Win%", redFlags.length > 0 ? redFlags.length : deniedFallbacks.length > 0 ? deniedFallbacks.length : undefined],
                      ["macro", "0–14m Macro", undefined],
                      ...(seriesFormat !== "bo1"
                        ? ([["fearless", "Fearless Vault", burnedFearless.length > 0 ? burnedFearless.length : alertCount > 0 ? alertCount : undefined]] as const)
                        : []),
                      ["notes", "Notes & Export", relevantCoachNotes.length + oppScrimIntel.length > 0 ? relevantCoachNotes.length + oppScrimIntel.length : undefined],
                    ] as const
                  ).map(([id, label, badge]) => {
                    const active = dockTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`tactical-dock-tab-${id}`}
                        onClick={() => setDockTab(id)}
                        className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 cursor-pointer ${
                          active
                            ? "bg-[#0B0F17] text-white shadow-xs"
                            : "text-[#475467] hover:bg-[#F3F5F8] hover:text-[#0B0F17]"
                        }`}
                      >
                        <span>{label}</span>
                        {badge !== undefined && (
                          <span
                            className={`rounded-full px-1.5 py-px font-mono text-[12px] font-extrabold tabular-nums ${
                              id === "comp" && redFlags.length > 0
                                ? "bg-[#DC2626] text-white"
                                : active
                                  ? "bg-black/20 text-white"
                                  : "bg-[#E4E7EC] text-[#344054]"
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Always-Visible Summary Status Pills (Win%, Red Comp Alerts) */}
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums">
                  <span
                    data-testid="dock-summary-win-pill"
                    data-win-exact={(draftEdge.projectedProb * 100).toFixed(2)}
                    className={`rounded-lg border px-2 py-1 font-bold ${
                      draftEdge.netDraftEdgePct <= -1.5
                        ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                        : draftEdge.netDraftEdgePct >= 1.5
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                          : "border-[#E4E7EC] bg-white text-[#0B0F17]"
                    }`}
                  >
                    Win% {winNow.our} <span className="font-normal">({winNow.band})</span>
                  </span>

                  {redFlags.slice(0, 3).map((rf) => (
                    <button
                      key={`dock-rf-${rf.side}-${rf.label}`}
                      type="button"
                      data-testid="dock-red-flag-pill"
                      onClick={() => setDockTab("comp")}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DC2626] bg-[#FEF2F2] px-2 py-1 font-sans text-[12px] font-bold text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
                    >
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#DC2626]" />
                      <span>{rf.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Active Dock Tab Body */}
            <div className="p-3.5 sm:p-4 space-y-3.5">
              {/* TAB 1: COMP AUDIT & WIN% (Including Enemy Pivot Watch + Pre-Draft Summary at 0/20!) */}
              {dockTab === "comp" && (
                <div className="space-y-3.5">
                  {deniedFallbacks.length > 0 && (
                    <div
                      data-testid="dock-enemy-pivot-watch"
                      className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#B45309]">
                          <Radar className="h-3.5 w-3.5 shrink-0" />
                          <span>Enemy Pivot Watch ({deniedFallbacks.length})</span>
                        </span>
                        <span className="font-mono text-[12px] text-[#667085]">
                          Click any historical fallback to ban, steal, or lock
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {deniedFallbacks.map((alert) => (
                          <div
                            key={`dock-pv-${alert.role}-${alert.deniedChampion}`}
                            className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-[#FDE68A] bg-white px-2.5 py-1.5 text-[12px]"
                          >
                            <span className="inline-flex items-center gap-1.5 text-[#344054] shrink-0">
                              <ChampAvatar
                                name={alert.deniedChampion}
                                ddKey={model.champions[alert.deniedChampion]?.dd_key}
                                size="xs"
                                banned
                                className="!h-4 !w-4"
                              />
                              <strong className="text-[#0B0F17]">{alert.deniedChampion}</strong>
                              <span className="text-[#667085]">denied →</span>
                              <strong className="text-[#B45309]">{alert.playerName}</strong>
                              <span className="font-mono text-[12px] uppercase text-[#667085]">
                                ({roleLabel(alert.role, locale)})
                              </span>
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {alert.pivots.map((pv) => {
                                const losses = Math.max(0, pv.games - pv.wins);
                                const wrPct = Math.round(pv.wr * 100);
                                return (
                                  <button
                                    key={`dock-pv-btn-${alert.deniedChampion}-${pv.champion}`}
                                    type="button"
                                    onClick={() => lockChampion(pv.champion)}
                                    className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F8F9FA] px-2 py-0.5 text-[12px] text-[#0B0F17] hover:border-[#0284C7] hover:bg-[#F0F9FF] cursor-pointer tabular-nums"
                                  >
                                    <ChampAvatar
                                      name={pv.champion}
                                      ddKey={model.champions[pv.champion]?.dd_key}
                                      size="xs"
                                      className="!h-4 !w-4"
                                    />
                                    <span className="font-semibold">{pv.champion}</span>
                                    <span className="font-mono text-[12px] text-[#475467]">
                                      ({pv.wins}–{losses}, {wrPct}%)
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {!hasAnyPicks && !oppLockInIntel && !rolePriorityReport && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px]">
                      <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                        <div className="font-mono text-[12px] font-bold uppercase text-[#0284C7]">
                          Pre-Game Edge · {ourTeam.team_name}
                        </div>
                        <div className="text-[14px] font-extrabold text-[#0B0F17] tabular-nums">
                          {winNow.our} vs {winNow.opp}
                        </div>
                        <p className="text-[12px] text-[#667085]">
                          {ourMapSide === "blue" ? "Blue Side" : "Red Side"} ·{" "}
                          {ourIsFirstPick ? "1st Pick (FP1)" : "2nd Pick (SP5 Counter)"} · Elo{" "}
                          {Math.round(ourTeam.elo)} vs {Math.round(oppTeam.elo)}. {pickOrderEvidence(model, empirical2026)}.
                        </p>
                      </div>
                      <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                        <div className="font-mono text-[12px] font-bold uppercase text-[#D97706]">
                          Opp Opening Macro Tell
                        </div>
                        <div className="text-[13px] font-bold text-[#0B0F17]">
                          {oppJglName}: {topStartPct}% Top → {gankTail}
                        </div>
                        <button
                          type="button"
                          onClick={() => setDockTab("macro")}
                          className="font-mono text-[12px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                        >
                          Open 0–14m 2D Rift Map →
                        </button>
                      </div>
                    </div>
                  )}

                  {(oppLockInIntel || rolePriorityReport) && (
                    <div
                      className={`grid grid-cols-1 gap-3.5 items-start ${
                        oppLockInIntel && rolePriorityReport ? "lg:grid-cols-2" : ""
                      }`}
                    >
                      {oppLockInIntel && (
                        <div id="live-opp-lockin-card" className="scroll-mt-24">
                          <OpponentLockInCard
                            intel={oppLockInIntel}
                            oppTeam={oppTeam}
                            oppPicks={oppPicks}
                            focusedOppChamp={focusedOppChamp}
                            onSelectOppChamp={setFocusedOppChamp}
                            isOurTurn={isOurTurn}
                            activeSlot={activeSlot}
                            isDraftComplete={isDraftComplete}
                            onLockChampion={lockChampion}
                            laneMatchups={laneMatchups}
                            model={model}
                            locale={locale}
                          />
                        </div>
                      )}
                      {rolePriorityReport && (
                        <div id="live-role-priority-card" className="scroll-mt-24">
                          <RolePriorityCard
                            report={rolePriorityReport}
                            canQuickPick={Boolean(!isDraftComplete && activeSlot?.type === "pick")}
                            onLockChampion={lockChampion}
                            model={model}
                            locale={locale}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <TacticalBoardRead
                    ourTeam={ourTeam}
                    oppTeam={oppTeam}
                    ourMapSide={ourMapSide}
                    laneMatchups={laneMatchups}
                    bot2v2Read={bot2v2Read}
                    winCondition={winCondition}
                    fiveAxis={fiveAxis}
                    lanesOnly={isDraftComplete}
                    crossRoleBlueprints={crossRoleBlueprints}
                    coordinatedPackages={coordinatedPackages}
                    canQuickPick={Boolean(isOurTurn && !isDraftComplete && activeSlot?.type === "pick")}
                    onQuickPick={lockChampion}
                    onPinPackage={
                      onPinBlueprint
                        ? (pkg) => {
                            const merged: Partial<Record<Role, string>> = {};
                            for (const r of ourRoleRes.resolvedPicks) merged[r.primaryRole] = r.champion;
                            for (const [r, ch] of Object.entries(pkg.changes) as Array<[Role, string]>) {
                              merged[r] = ch;
                            }
                            onPinBlueprint(merged);
                            toast.success(`Pinned to Live Blueprint: ${pkg.title}`, {
                              id: "pin-pkg-blueprint",
                              duration: 2400,
                            });
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }
                        : undefined
                    }
                    onCopyDraftReview={handleCopyDraftReview}
                    onOpenFilmRoom={onOpenFilmRoom}
                    hasManualFlexOverrides={hasManualFlexOverrides}
                    onResetFlexOverrides={() => {
                      setOurRoleOverrides({});
                      setOppRoleOverrides({});
                      toast.info("Cleared all manual Flex overrides", {
                        id: "flex-override",
                        duration: 1600,
                      });
                    }}
                    onCycleFlexRole={handleCycleFlexRole}
                    model={model}
                    locale={locale}
                  />
                </div>
              )}

              {/* TAB 2: 0-14m MACRO (Live Macro Readout + 4-Tile Command Bar + 2D Summoner's Rift SVG Map) */}
              {dockTab === "macro" && (
                <div className="space-y-4">
                  <div
                    data-testid="live-macro-strip"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4E7EC] bg-[#F8F9FB] px-3.5 py-2 text-[12px] tabular-nums"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wide text-[#047857]">
                        <Compass className="h-3 w-3 shrink-0" />
                        <span>Live Macro</span>
                      </span>
                      <span className="font-semibold text-[#0B0F17]">
                        {oppJglName} {topStartPct}% Top → {gankTail}
                        {isLockedJgl ? ` (${liveMacro.conditionedOnJungler})` : ""}
                      </span>
                      <span className="rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[12px] font-bold text-[#0369A1]">
                        {wardAction}
                      </span>
                      {gd14Pct !== null && (
                        <span className="font-mono text-[12px] text-[#475467]">
                          GD@14 Lead:{" "}
                          <strong className="text-[#0B0F17]">
                            {gd14Pct >= 50
                              ? `${ourTeam.team_name} ${gd14Pct}%`
                              : `${oppTeam.team_name} ${100 - gd14Pct}%`}
                          </strong>
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[12px] font-semibold uppercase tracking-wide text-[#667085]">
                      2D Rift Map · Official GRID x/y
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 tabular-nums">
                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>0–4m Clear &amp; 1st Gank</span>
                        <span className="rounded bg-[#F0F9FF] border border-[#BAE6FD] px-1.5 py-px text-[#0369A1]">
                          {wardAction}
                        </span>
                      </div>
                      <div className="text-[12.5px] font-bold text-[#0B0F17]">
                        {oppJglName}: {topStartPct}% Top → {gankTail}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#0284C7]" style={{ width: `${topStartPct}%` }} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>5:00 First Drake</span>
                        <span className="font-bold text-[#0B0F17]">
                          {hasLiveBoard ? liveMapPressure.botDiveDrake.badge : `Opp ${drakePct}%`}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475467]">
                        Opp historical 1st Drake control: <strong>{drakePct}%</strong>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#059669]" style={{ width: `${drakePct}%` }} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>{grubsTimer} Voidgrubs</span>
                        <span className="font-bold text-[#0B0F17]">
                          {hasLiveBoard ? liveMapPressure.topGrubs.badge : `Opp ${grubsPct}%`}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475467]">
                        Opp historical {grubsTimer} Grubs control: <strong>{grubsPct}%</strong>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#D97706]" style={{ width: `${grubsPct}%` }} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>First Blood &amp; Plates</span>
                        <span className="font-bold text-[#0B0F17]">FB {fbPct}%</span>
                      </div>
                      <div className="text-[12px] text-[#475467]">
                        Strong plate lane: <strong>{liveMacro.strongPlateLane.toUpperCase()}</strong>
                        {` · ${liveMacro.scopeLabel}`}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#DC2626]" style={{ width: `${fbPct}%` }} />
                      </div>
                    </div>
                  </div>

                  <RiftMacroMap
                    teamName={oppTeam.team_name}
                    macro={oppTeam.macro}
                    scenarioSummary={useOppSideSlice && oppSideSlice ? oppSideSlice.summary : undefined}
                    scenarioLabel={useOppSideSlice ? `${oppMapSide.toUpperCase()} Side Slice` : undefined}
                    perspectiveSide={oppMapSide}
                    conditionedJungler={liveMacro.conditionedOnJungler}
                    overrideStartTopProb={liveMacro.startTopProb}
                    overrideGrubRate={liveMacro.grubsProb}
                    overrideDrakeRate={liveMacro.drakeProb}
                    overridePrimaryGank={
                      effectiveGankLane === "top" || effectiveGankLane === "mid" || effectiveGankLane === "bot"
                        ? effectiveGankLane
                        : null
                    }
                    season={era.season}
                    locale={locale}
                  />
                </div>
              )}

              {/* TAB 3: UPGRADED FEARLESS VAULT COACH MATRIX (BY GAME / BY ROLE + CLICKABLE COMFORT & META SURVIVAL FILTERS) */}
              {dockTab === "fearless" && seriesFormat !== "bo1" && (() => {
                const allChamps = Object.values(model.champions);
                const ourComfortSet = new Set<string>();
                const oppComfortSet = new Set<string>();
                for (const r of ROLES) {
                  for (const pe of ourLineup[r]?.pool ?? []) {
                    if (pe.games >= 3) ourComfortSet.add(pe.champion);
                  }
                  for (const pe of oppLineup[r]?.pool ?? []) {
                    if (pe.games >= 3) oppComfortSet.add(pe.champion);
                  }
                }
                const ourOpenComfort = [...ourComfortSet].filter((c) => !unavailable.has(c)).length;
                const oppOpenComfort = [...oppComfortSet].filter((c) => !unavailable.has(c)).length;
                const totalFrontline = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "frontline")).length;
                const openFrontline = allChamps.filter((c) => matchesVaultSurvivalClass(c, "frontline")).length;
                const totalEngage = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "engage")).length;
                const openEngage = allChamps.filter((c) => matchesVaultSurvivalClass(c, "engage")).length;
                const totalAdc = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "marksman")).length;
                const openAdc = allChamps.filter((c) => matchesVaultSurvivalClass(c, "adc")).length;
                const totalAp = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "ap_carry")).length;
                const openAp = allChamps.filter((c) => matchesVaultSurvivalClass(c, "ap_carry")).length;

                const applyVaultGridFilter = (next: NonNullable<typeof vaultSurvivalFilter>) => {
                  setVaultSurvivalFilter((cur) => (cur === next ? null : next));
                  window.requestAnimationFrame(() =>
                    document
                      .getElementById("draft-champion-grid")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  );
                };

                const inferBurnRole = (champName: string): Role => {
                  const cm = model.champions[champName];
                  if (!cm) return "mid";
                  return (
                    (Object.entries(cm.active_role_probs) as Array<[Role, number]>).sort((a, b) => b[1] - a[1])[0]?.[0] ??
                    "mid"
                  );
                };

                const gamesMap = new Map<number, FearlessBurnRecord[]>();
                for (const b of burnedFearless) {
                  const arr = gamesMap.get(b.gameNumber) ?? [];
                  arr.push(b);
                  gamesMap.set(b.gameNumber, arr);
                }
                const sortedGameNums = [...gamesMap.keys()].sort((a, b) => a - b);

                return (
                <div id="live-fearless-vault-matrix" className="space-y-4">
                  <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="inline-flex items-center gap-1.5 font-display text-[14.5px] font-extrabold text-[#0B0F17]">
                          <Flame className="h-4 w-4 text-[#D97706]" />
                          <span>Hard Fearless Vault ({burnedFearless.length} Burned)</span>
                        </div>
                        <p className="text-[12px] text-[#667085]">
                          Click any Comfort or Meta Survival chip below to filter the Champion Grid directly to remaining open picks.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <div
                          role="group"
                          aria-label="Fearless Vault grouping"
                          className="inline-flex items-center rounded-lg border border-[#E4E7EC] bg-white p-0.5 font-mono text-[12px] font-bold"
                        >
                          {(
                            [
                              ["game", "By Game"],
                              ["role", "By Role"],
                            ] as const
                          ).map(([mode, lbl]) => (
                            <button
                              key={mode}
                              type="button"
                              aria-pressed={vaultViewMode === mode}
                              onClick={() => setVaultViewMode(mode)}
                              className={`tactical-btn rounded-md px-2 py-0.5 cursor-pointer ${
                                vaultViewMode === mode
                                  ? "bg-[#0B0F17] text-white"
                                  : "text-[#475467] hover:text-[#0B0F17]"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Interactive Comfort & Meta Survival Filter Bar */}
                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      {(
                        [
                          {
                            id: "our_comfort" as const,
                            label: `Our Comfort Left`,
                            val: `${ourOpenComfort}/${ourComfortSet.size}`,
                            tone: "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]",
                          },
                          {
                            id: "opp_comfort" as const,
                            label: `Opp Comfort Left`,
                            val: `${oppOpenComfort}/${oppComfortSet.size}`,
                            tone: "border-[#FECDD3] bg-[#FFF1F2] text-[#BE123C]",
                          },
                          {
                            id: "frontline" as const,
                            label: `Open Frontline`,
                            val: `${openFrontline}/${totalFrontline}`,
                            tone: openFrontline <= 6 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                          {
                            id: "engage" as const,
                            label: `Open Engage`,
                            val: `${openEngage}/${totalEngage}`,
                            tone: openEngage <= 5 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                          {
                            id: "adc" as const,
                            label: `Open Meta ADC`,
                            val: `${openAdc}/${totalAdc}`,
                            tone: openAdc <= 4 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                          {
                            id: "ap_carry" as const,
                            label: `Open AP Carry`,
                            val: `${openAp}/${totalAp}`,
                            tone: openAp <= 5 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                        ] as const
                      ).map((chip) => {
                        const active = vaultSurvivalFilter === chip.id;
                        return (
                          <button
                            key={chip.id}
                            type="button"
                            aria-pressed={active}
                            data-testid={`vault-filter-${chip.id}`}
                            onClick={() => applyVaultGridFilter(chip.id)}
                            className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] font-semibold cursor-pointer ${
                              active ? "border-[#0284C7] bg-[#0284C7] text-white shadow-xs" : chip.tone
                            }`}
                          >
                            <span className={active ? "text-white" : ""}>{chip.label}</span>
                            <strong className={active ? "text-white" : ""}>{chip.val}</strong>
                          </button>
                        );
                      })}
                      {vaultSurvivalFilter && (
                        <button
                          type="button"
                          onClick={() => setVaultSurvivalFilter(null)}
                          className="font-mono text-[12px] font-bold text-[#667085] hover:text-[#0B0F17] underline cursor-pointer ml-1"
                        >
                          Clear filter
                        </button>
                      )}
                    </div>

                    {/* Clean Matrix Display — Zero Horizontal Scrollbar, Zero Duplicate G1 Labels! */}
                    {burnedFearless.length === 0 ? (
                      <p className="text-[12px] text-[#667085]">
                        No champions burned yet in Game {gameNumber}. Complete Game 1 (or click{" "}
                        <strong>Try G3 Fearless</strong> in the scoreboard) to inspect cross-game locks and comfort damage.
                      </p>
                    ) : vaultViewMode === "game" ? (
                      <div className="space-y-2">
                        {sortedGameNums.map((gn) => {
                          const list = gamesMap.get(gn) ?? [];
                          return (
                            <div
                              key={`vault-game-row-${gn}`}
                              className="rounded-xl border border-[#E4E7EC] bg-white p-2.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
                                <span className="font-bold uppercase tracking-wider text-[#B45309]">
                                  Game {gn} Burned ({list.length})
                                </span>
                                <span className="text-[#667085]">
                                  <span className="inline-block h-2 w-2 rounded-full bg-[#0284C7] mr-1 align-middle" />
                                  Our Comfort ·{" "}
                                  <span className="inline-block h-2 w-2 rounded-full bg-[#DC2626] mx-1 align-middle" />
                                  Opp Comfort
                                </span>
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                                {list.map((b) => {
                                  const hitOurs = ourComfortSet.has(b.champion);
                                  const hitOpp = oppComfortSet.has(b.champion);
                                  return (
                                    <div
                                      key={`vg-${gn}-${b.champion}`}
                                      className="flex items-center justify-between gap-1.5 rounded-lg border border-[#EEF0F4] bg-[#F8F9FA] px-2 py-1 text-[12px] font-semibold text-[#344054]"
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <ChampAvatar
                                          name={b.champion}
                                          ddKey={model.champions[b.champion]?.dd_key}
                                          size="xs"
                                          locale={locale}
                                          className="!h-5 !w-5 opacity-80"
                                        />
                                        <span className="truncate">{b.champion}</span>
                                      </div>
                                      <div className="flex items-center gap-0.5 shrink-0">
                                        {hitOurs && (
                                          <span
                                            title={`Hit ${ourTeam.team_name} ≥3g comfort pool`}
                                            className="h-2 w-2 rounded-full bg-[#0284C7]"
                                          />
                                        )}
                                        {hitOpp && (
                                          <span
                                            title={`Hit ${oppTeam.team_name} ≥3g comfort pool`}
                                            className="h-2 w-2 rounded-full bg-[#DC2626]"
                                          />
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                        {ROLES.map((r) => {
                          const roleBurns = burnedFearless.filter((b) => inferBurnRole(b.champion) === r);
                          return (
                            <div
                              key={`vault-role-col-${r}`}
                              className="rounded-xl border border-[#E4E7EC] bg-white p-2.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between font-mono text-[12px] font-bold uppercase text-[#475467] border-b border-[#EEF0F4] pb-1">
                                <span>{roleLabel(r, locale)}</span>
                                <span className="text-[#B45309]">{roleBurns.length}</span>
                              </div>
                              {roleBurns.length === 0 ? (
                                <div className="text-[12px] text-[#94A3B8] py-1">None burned</div>
                              ) : (
                                <div className="space-y-1">
                                  {roleBurns.map((b) => (
                                    <div
                                      key={`vr-${r}-${b.champion}`}
                                      className="flex items-center justify-between gap-1 text-[12px] font-semibold text-[#344054]"
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <ChampAvatar
                                          name={b.champion}
                                          ddKey={model.champions[b.champion]?.dd_key}
                                          size="xs"
                                          locale={locale}
                                          className="!h-4 !w-4 opacity-80"
                                        />
                                        <span className="truncate">{b.champion}</span>
                                      </div>
                                      <span className="font-mono text-[12px] text-[#667085] shrink-0">
                                        G{b.gameNumber}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <IntelTabs
                    ourTeam={ourTeam}
                    oppTeam={oppTeam}
                    ourLineup={ourLineup}
                    oppLineup={oppLineup}
                    ourMapSide={ourMapSide}
                    ourIsFirstPick={ourIsFirstPick}
                    gameNumber={gameNumber}
                    burnedFearless={burnedSet}
                    oppPicks={oppPicks}
                    fiveAxis={fiveAxis}
                    draftEdge={draftEdge}
                    liveMacro={liveMacro}
                    fsAdvice={fsAdvice}
                    empirical2026={empirical2026}
                    duoThreats={duoThreats}
                    oppBanDiagnoses={oppBanDiagnoses}
                    oppRoleRes={oppRoleRes}
                    top5Pct={top5Pct}
                    winLogLoss={winLogLoss}
                    externalOpenRequest={intelOpenReq}
                    model={model}
                    locale={locale}
                  />
                </div>
                );
              })()}

              {/* TAB 4: NOTES & EXPORT */}
              {dockTab === "notes" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12.5px] text-[#475467]">
                      Sync private coach notes, scrim reads, and stage exports for{" "}
                      <strong className="text-[#0B0F17]">{ourTeam.team_name} vs {oppTeam.team_name}</strong>.
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyDraftReview}
                        className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] font-bold text-[#0B0F17] hover:bg-[#F3F5F8] cursor-pointer"
                      >
                        <ClipboardCopy className="h-3.5 w-3.5 text-[#0284C7]" />
                        <span>Copy Draft Review</span>
                      </button>
                      {onPrintStageSheet && (
                        <button
                          type="button"
                          onClick={onPrintStageSheet}
                          className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>1-Page A4 Stage Sheet</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Private Coach Prep Notes (synced directly with Prep Brief, Scoreboard & Stage Sheet — F2-14) */}
                  <div
                    data-testid="dock-coach-notes-panel"
                    className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0B0F17]">
                        <StickyNote className="h-3.5 w-3.5 text-[#D97706]" />
                        <span>Coach Notes ({relevantCoachNotes.length})</span>
                      </span>
                      <span className="font-mono text-[12px] text-[#667085]">
                        Local-only · Syncs to A4 Stage Sheet
                      </span>
                    </div>

                    {relevantCoachNotes.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {relevantCoachNotes.map((n) => (
                          <div
                            key={n.id}
                            className="flex items-start justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-white px-2.5 py-1.5 text-[12px]"
                          >
                            <div className="min-w-0">
                              <span className="mr-1.5 rounded bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 font-mono text-[12px] font-bold uppercase text-[#B45309]">
                                {n.scope}
                              </span>
                              <strong className="text-[#0B0F17]">{n.target}:</strong>{" "}
                              <span className="text-[#344054]">{n.text}</span>
                            </div>
                            {onDeleteCoachNote && (
                              <button
                                type="button"
                                onClick={() => onDeleteCoachNote(n.id)}
                                aria-label="Delete coach note"
                                className="shrink-0 rounded p-1 text-[#667085] hover:text-[#DC2626] cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[12px] text-[#667085]">
                        No pinned coach notes for this matchup yet — add a team, player, or champion reminder below.
                      </p>
                    )}

                    {onAddCoachNote && (
                      <form onSubmit={handleSubmitCoachNote} className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-[#E4E7EC] bg-white p-0.5 text-[12px]">
                          {(
                            [
                              ["team", "Team"],
                              ["player", "Player"],
                              ["champion", "Champion"],
                            ] as const
                          ).map(([sc, lbl]) => (
                            <button
                              key={`dock-note-scope-${sc}`}
                              type="button"
                              onClick={() => {
                                setNoteScope(sc);
                                if (sc === "team") setNoteTarget(oppTeam.team_name);
                                else if (sc === "player") setNoteTarget(oppLineup.mid?.player_name ?? "");
                                else setNoteTarget(slotSuggestions[0]?.champion ?? ourPicks[0] ?? "");
                              }}
                              className={`rounded-md px-2 py-1 font-semibold cursor-pointer ${
                                noteScope === sc
                                  ? "bg-[#0B0F17] text-white"
                                  : "text-[#475467] hover:text-[#0B0F17]"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <input
                          data-testid="dock-coach-note-target"
                          type="text"
                          aria-label="Dock coach note target"
                          value={noteTarget}
                          onChange={(e) => setNoteTarget(e.target.value)}
                          placeholder={
                            noteScope === "team"
                              ? oppTeam.team_name
                              : noteScope === "player"
                                ? oppLineup.mid?.player_name ?? "Player"
                                : slotSuggestions[0]?.champion ?? "Champion"
                          }
                          className="w-36 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[12px] text-[#0B0F17] placeholder:text-[#667085] focus:border-[#0284C7] focus:outline-none"
                        />
                        <input
                          data-testid="dock-coach-note-text"
                          type="text"
                          aria-label="Dock coach note text"
                          value={noteDraftText}
                          onChange={(e) => setNoteDraftText(e.target.value)}
                          placeholder="e.g., Ban Ryze if they take Red + 1st Pick..."
                          className="min-w-[200px] flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[12px] text-[#0B0F17] placeholder:text-[#667085] focus:border-[#0284C7] focus:outline-none"
                        />
                        <button
                          type="submit"
                          data-testid="dock-coach-note-submit"
                          disabled={!noteDraftText.trim()}
                          className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] disabled:opacity-45 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Pin Note</span>
                        </button>
                      </form>
                    )}
                  </div>

                  {onAddScrimIntel && (
                    <ScrimIntelBar
                      oppTeam={oppTeam}
                      oppLineup={oppLineup}
                      entries={oppScrimIntel}
                      onAdd={onAddScrimIntel}
                      onAddBatch={onAddScrimIntelBatch}
                      onDelete={onDeleteScrimIntel ?? (() => {})}
                      model={model}
                      locale={locale}
                      compact
                    />
                  )}
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {/* 60-Second Between-Game Transition Modal (FR-12.6 / P1-3) */}
      {transitionModal.open && (
        <BetweenGameModal
          open={transitionModal.open}
          initialOurWon={transitionModal.ourWon}
          gameNumber={gameNumber}
          seriesFormat={seriesFormat}
          seriesScore={seriesScore}
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          ourLineup={ourLineup}
          oppLineup={oppLineup}
          ourPicksThisGame={ourPicks}
          oppPicksThisGame={oppPicks}
          priorBurnedSet={burnedSet}
          empirical2026={empirical2026}
          model={model}
          locale={locale}
          onClose={() => setTransitionModal((prev) => ({ ...prev, open: false }))}
          onConfirm={({ ourWon, nextMapSide, nextIsFirstPick }) => {
            setTransitionModal({ open: false, ourWon });
            onCompleteGame(ourWon, { nextMapSide, nextIsFirstPick });
          }}
        />
      )}
    </div>
  );
}
