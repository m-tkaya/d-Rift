"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import dynamic from "next/dynamic";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  FileText,
  Film,
  Keyboard,
  Layers,
  LayoutGrid,
  Moon,
  Play,
  Printer,
  Search,
  Share2,
  ShieldCheck,
  Sun,
  Swords,
  Target,
  TrendingUp,
  UserCheck,
  X,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import { DRiftLogo } from "./DRiftLogo";
import { DraftCockpitView } from "./DraftCockpitView";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import type { PlayerLabExternalFocus } from "./PlayerIntelligenceView";
import { PrepBrief } from "./PrepBrief";
import { PrintableStageSheet } from "./PrintableStageSheet";
import { getTeamTag, StageReveal, TeamCrest } from "./TacticalPrimitives";

function WorkspaceSkeleton() {
  return (
    <div className="space-y-4 py-2" aria-busy="true" aria-label="Loading workspace">
      <div className="bento-card rounded-2xl p-6 space-y-3">
        <div className="h-4 w-40 rounded bg-[#E2E5EC]/75 animate-pulse" />
        <div className="h-8 w-80 max-w-full rounded bg-[#E2E5EC]/75 animate-pulse" />
        <div className="h-3 w-64 max-w-full rounded bg-[#E2E5EC]/60 animate-pulse" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bento-card h-36 rounded-2xl animate-pulse" />
        <div className="bento-card h-36 rounded-2xl animate-pulse" />
        <div className="bento-card h-36 rounded-2xl animate-pulse" />
      </div>
    </div>
  );
}

const Bo5SeriesPlanner = dynamic(
  () => import("./Bo5SeriesPlanner").then((m) => m.Bo5SeriesPlanner),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);
const ChampionFilmRoomModal = dynamic(
  () => import("./ChampionFilmRoomModal").then((m) => m.ChampionFilmRoomModal),
  { ssr: false }
);
const CommandSearchModal = dynamic(
  () => import("./CommandSearchModal").then((m) => m.CommandSearchModal),
  { ssr: false }
);
const EvidenceDrawer = dynamic(
  () => import("./EvidenceDrawer").then((m) => m.EvidenceDrawer),
  { ssr: false }
);
const TeamSwitcherModal = dynamic(
  () => import("./TeamSwitcherModal").then((m) => m.TeamSwitcherModal),
  { ssr: false }
);
const GuidedTour = dynamic(
  () => import("./GuidedTour").then((m) => m.GuidedTour),
  { ssr: false }
);
const KeyboardShortcutsModal = dynamic(
  () => import("./KeyboardShortcutsModal").then((m) => m.KeyboardShortcutsModal),
  { ssr: false }
);
const MatchupPoolMatrixView = dynamic(
  () => import("./MatchupPoolMatrixView").then((m) => m.MatchupPoolMatrixView),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);
const MethodologyDrawer = dynamic(
  () => import("./MethodologyDrawer").then((m) => m.MethodologyDrawer),
  { ssr: false }
);
const PatchIntelDrawer = dynamic(
  () => import("./PatchIntelDrawer").then((m) => m.PatchIntelDrawer),
  { ssr: false }
);
const PlayerIntelligenceView = dynamic(
  () => import("./PlayerIntelligenceView").then((m) => m.PlayerIntelligenceView),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);
const ProofLab = dynamic(
  () => import("./ProofLab").then((m) => m.ProofLab),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);
const ScoutingWorkspace = dynamic(
  () => import("./ScoutingWorkspace").then((m) => m.ScoutingWorkspace),
  { ssr: false, loading: () => <WorkspaceSkeleton /> }
);
const StageWhiteboardModal = dynamic(
  () => import("./StageWhiteboardModal").then((m) => m.StageWhiteboardModal),
  { ssr: false }
);
import {
  normalizeWorkspace,
  resolveDistinctMatchup,
  sanitizeMatchupPair,
} from "@/lib/brief-engine";
import {
  advise2026FirstSelection,
  autoFillBo5Series,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  decodeScenarioFromQuery,
  detectDuoLockThreats,
  encodeScenarioToQuery,
  resolveTeamRolesAndFlex,
  ROLES,
} from "@/lib/draft-engine";
import {
  createCoachNote,
  getRelevantCoachNotes,
  loadCoachNotes,
  saveCoachNotes,
  type CoachNote,
  type CoachNoteScope,
} from "@/lib/coach-notes";
import {
  computeCockpitHeroPipeline,
  computeCompWinCondition,
  createScrimIntelEntry,
  createStageRule,
  generateAutoStageRules,
  getTeamScrimIntel,
  loadPoolTierOverrides,
  loadPracticePoolAdditions,
  loadScrimIntel,
  loadStageRules,
  MAX_SCRIM_CSV_ROWS,
  mergePracticePoolIntoLineup,
  poolOverrideKey,
  savePoolTierOverrides,
  savePracticePoolAdditions,
  saveScrimIntel,
  saveStageRules,
  solve2026RoFsMinimax,
  type CoachDraftFocus,
  type CoachPackExport,
  type CoachTierOverride,
  type DraftBranchId,
  type DraftBranchSnapshot,
  type PoolTierOverrideMap,
  type PracticePoolAddition,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
  type StageRule,
} from "@/lib/pro-coach";
import {
  hydrateMatchFilmBundle,
  hydrateShowcaseSeriesToFilm,
} from "@/lib/film-room";
import { isStaleChunkError, triggerGuardedChunkReload } from "@/lib/chunk-recovery";
import { fmtInt, t } from "@/lib/i18n";
import type { ScoutingSubTab } from "@/lib/search-engine";
import type {
  ActiveWorkspace,
  Bo5GamePlan,
  DraftModelBundle,
  EvidenceSelection,
  FearlessBurnRecord,
  FilmRoomQuery,
  HydratedFilmMatch,
  Locale,
  MapSide,
  MatchFilmBundle,
  MatchFormat,
  PatchIntelBundle,
  PlayerProfile,
  Role,
  ScenarioKey,
  ShowcaseSeries,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "@/lib/types";

interface DRiftAppProps {
  teamsIndex: TeamsIndexBundle;
  initialTeams: Record<string, TeamDossier>;
  defaultOurTeamId: string;
  defaultOppTeamId: string;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  validationReport: ValidationReportBundle;
  patchIntel: PatchIntelBundle;
}

const MATCHUP_STORAGE_KEY = "drift_matchup_v1";

function workspaceLabel(ws: ActiveWorkspace, locale: Locale): string {
  switch (ws) {
    case "prep":
      return t(locale, "nav_prep");
    case "pool":
      return t(locale, "nav_pool");
    case "bo3":
      return "Plan (Bo3)";
    case "plan":
      return "Plan";
    case "practice":
      return "Practice";
    case "draft":
      return "Draft";
    case "proof":
      return t(locale, "nav_proof");
    case "scouting":
      return t(locale, "nav_scouting");
    case "players":
      return t(locale, "nav_players");
  }
}

function buildAppUrl(
  ws: ActiveWorkspace,
  our: string,
  opp: string,
  defaultOur: string,
  defaultOpp: string
): string {
  if (typeof window === "undefined") return "/";
  const currentParams = new URLSearchParams(window.location.search);
  const nextParams = new URLSearchParams();
  if (ws !== "prep") nextParams.set("ws", ws);
  if (our !== defaultOur || opp !== defaultOpp) {
    nextParams.set("our", our);
    nextParams.set("opp", opp);
  }
  if (currentParams.get("public") === "1") {
    nextParams.set("public", "1");
  }
  const qs = nextParams.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ""}`;
}

export function DRiftApp({
  teamsIndex,
  initialTeams,
  defaultOurTeamId,
  defaultOppTeamId,
  model,
  showcaseSeries,
  validationReport,
  patchIntel,
}: DRiftAppProps) {
  const [workspace, setWorkspace] = useState<ActiveWorkspace>("prep");
  const [historyTrail, setHistoryTrail] = useState<ActiveWorkspace[]>([]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const locale: Locale = "en" as Locale;
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [globalSwitcherSide, setGlobalSwitcherSide] = useState<"our" | "opp" | null>(null);
  const [cmdSearchOpen, setCmdSearchOpen] = useState(false);
  const [playerLabFocus, setPlayerLabFocus] = useState<PlayerLabExternalFocus | null>(null);
  const [scoutingSliceFocus, setScoutingSliceFocus] = useState<{
    subTab?: ScoutingSubTab;
    scenario?: ScenarioKey;
    focusSide?: "our" | "opp";
    nonce: number;
  } | null>(null);
  const [autoOpponent, setAutoOpponent] = useState(false);
  const [replayAuditOpen, setReplayAuditOpen] = useState(false);
  const [coachNotes, setCoachNotes] = useState<CoachNote[]>([]);
  const [scrimIntel, setScrimIntel] = useState<ScrimIntelEntry[]>([]);
  const [stageRules, setStageRules] = useState<StageRule[]>([]);
  const [poolOverrides, setPoolOverrides] = useState<PoolTierOverrideMap>({});
  const [practicePoolAdditions, setPracticePoolAdditions] = useState<
    Record<string, PracticePoolAddition[]>
  >({});
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [showTourInvite, setShowTourInvite] = useState(true);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<ActiveWorkspace>(workspace);
  workspaceRef.current = workspace;
  const ourTeamIdRef = useRef<string>(defaultOurTeamId);
  const oppTeamIdRef = useRef<string>(defaultOppTeamId);
  const isRestoringPopRef = useRef(false);

  const persistMatchupUrlAndStorage = useCallback(
    (nextOur: string, nextOpp: string, wsOverride?: ActiveWorkspace) => {
      try {
        window.localStorage.setItem(
          MATCHUP_STORAGE_KEY,
          JSON.stringify({ our: nextOur, opp: nextOpp })
        );
      } catch {
        // ignore storage restrictions
      }
      if (typeof window !== "undefined" && !isRestoringPopRef.current) {
        const activeWs = wsOverride ?? workspaceRef.current;
        const url = buildAppUrl(activeWs, nextOur, nextOpp, defaultOurTeamId, defaultOppTeamId);
        window.history.replaceState(
          { drift: true, ws: activeWs, our: nextOur, opp: nextOpp },
          "",
          url
        );
      }
    },
    [defaultOurTeamId, defaultOppTeamId]
  );

  const [printReady, setPrintReady] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onBeforePrint = () => {
      flushSync(() => setPrintReady(true));
    };
    const onAfterPrint = () => setPrintReady(false);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const seen = window.localStorage.getItem("drift_tour_seen_v6");
      if (seen) {
        document.documentElement.dataset.tourSeen = "1";
        setShowTourInvite(false);
      }
      const savedTheme = window.localStorage.getItem("drift_theme_v1");
      if (savedTheme === "dark" || savedTheme === "light") {
        document.documentElement.classList.add("theme-switching");
        setTheme(savedTheme);
        document.documentElement.dataset.theme = savedTheme;
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            document.documentElement.classList.remove("theme-switching");
          });
        });
      } else {
        document.documentElement.dataset.theme = "light";
        document.documentElement.classList.remove("theme-switching");
      }
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const handleToggleTheme = useCallback(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.add("theme-switching");
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          document.documentElement.classList.remove("theme-switching");
        });
      });
    }
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      if (typeof document !== "undefined") {
        document.documentElement.dataset.theme = next;
      }
      try {
        window.localStorage.setItem("drift_theme_v1", next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  const handleStartTour = useCallback(() => {
    setShowTourInvite(false);
    setToolsMenuOpen(false);
    setTourOpen(true);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.tourSeen = "1";
    }
    try {
      window.localStorage.setItem("drift_tour_seen_v6", "1");
    } catch {
      // ignore
    }
  }, []);

  const navigateWorkspace = useCallback(
    (
      rawNext: ActiveWorkspace,
      opts?: { our?: string; opp?: string; replace?: boolean }
    ) => {
      let next = rawNext;
      if (next === "bo3") {
        setLiveSeriesFormat("bo3");
        setActiveBlueprintFormat("bo3");
        next = "plan";
      }
      const prev = workspaceRef.current;
      const nextOur = opts?.our ?? ourTeamIdRef.current;
      const nextOpp = opts?.opp ?? oppTeamIdRef.current;
      setToolsMenuOpen(false);
      setPatchDrawer((cur) => (cur.open ? { ...cur, open: false } : cur));
      setEvidenceSelection(null);
      setMethodologyOpen(false);
      if (prev !== next) {
        setHistoryTrail((trail) => [...trail.slice(-11), prev]);
      }
      setWorkspace(next);
      if (typeof window !== "undefined" && !isRestoringPopRef.current) {
        const url = buildAppUrl(next, nextOur, nextOpp, defaultOurTeamId, defaultOppTeamId);
        const stateObj = { drift: true, ws: next, our: nextOur, opp: nextOpp };
        if (opts?.replace) {
          window.history.replaceState(stateObj, "", url);
        } else if (
          prev !== next ||
          nextOur !== ourTeamIdRef.current ||
          nextOpp !== oppTeamIdRef.current
        ) {
          window.history.pushState(stateObj, "", url);
        }
      }
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      }
    },
    [defaultOurTeamId, defaultOppTeamId]
  );

  const handleGoBack = useCallback(() => {
    setToolsMenuOpen(false);
    setPatchDrawer((cur) => (cur.open ? { ...cur, open: false } : cur));
    setEvidenceSelection(null);
    setMethodologyOpen(false);
    if (
      typeof window !== "undefined" &&
      (window.history.state as { drift?: boolean } | null)?.drift &&
      historyTrail.length > 0
    ) {
      window.history.back();
      return;
    }
    if (historyTrail.length > 0) {
      const target = historyTrail[historyTrail.length - 1];
      setHistoryTrail((trail) => trail.slice(0, -1));
      setWorkspace(target);
      if (typeof window !== "undefined") {
        const url = buildAppUrl(
          target,
          ourTeamIdRef.current,
          oppTeamIdRef.current,
          defaultOurTeamId,
          defaultOppTeamId
        );
        window.history.replaceState(
          {
            drift: true,
            ws: target,
            our: ourTeamIdRef.current,
            opp: oppTeamIdRef.current,
          },
          "",
          url
        );
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      }
      return;
    }
    if (workspaceRef.current !== "prep") {
      navigateWorkspace("prep");
    }
  }, [historyTrail, defaultOurTeamId, defaultOppTeamId, navigateWorkspace]);

  useEffect(() => {
    if (!toolsMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setToolsMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [toolsMenuOpen]);

  useEffect(() => {
    setCoachNotes(loadCoachNotes());
    setScrimIntel(loadScrimIntel());
    setStageRules(loadStageRules());
    setPoolOverrides(loadPoolTierOverrides());
    setPracticePoolAdditions(loadPracticePoolAdditions());
  }, []);

  const handleAddPracticeChamps = useCallback(
    (teamId: string, additions: PracticePoolAddition[]) => {
      if (additions.length === 0) return;
      setPracticePoolAdditions((prev) => {
        const existing = prev[teamId] ?? [];
        const seen = new Set(existing.map((x) => `${x.role}:${x.champion}`));
        const merged = [...existing];
        for (const item of additions) {
          const k = `${item.role}:${item.champion}`;
          if (!seen.has(k)) {
            seen.add(k);
            merged.push(item);
          }
        }
        const next = { ...prev, [teamId]: merged.slice(0, 40) };
        savePracticePoolAdditions(next);
        return next;
      });
    },
    []
  );

  const handleRemovePracticeChamp = useCallback((teamId: string, role: Role, champion: string) => {
    setPracticePoolAdditions((prev) => {
      const filtered = (prev[teamId] ?? []).filter(
        (x) => !(x.role === role && x.champion === champion)
      );
      const next = { ...prev };
      if (filtered.length > 0) next[teamId] = filtered;
      else delete next[teamId];
      savePracticePoolAdditions(next);
      return next;
    });
  }, []);

  const handleClearPracticeChamps = useCallback((teamId: string) => {
    setPracticePoolAdditions((prev) => {
      if (!prev[teamId]) return prev;
      const next = { ...prev };
      delete next[teamId];
      savePracticePoolAdditions(next);
      return next;
    });
  }, []);

  const handleSetPoolOverride = useCallback(
    (teamId: string, role: Role, champion: string, tag: CoachTierOverride | null) => {
      const k = poolOverrideKey(teamId, role, champion);
      setPoolOverrides((prev) => {
        const next = { ...prev };
        if (tag) next[k] = tag;
        else delete next[k];
        savePoolTierOverrides(next);
        return next;
      });
    },
    []
  );

  const handleClearMatchupPoolOverrides = useCallback((teamIds: string[]) => {
    const prefixes = teamIds.map((tid) => `${tid}:`);
    setPoolOverrides((prev) => {
      const next: PoolTierOverrideMap = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!prefixes.some((p) => k.startsWith(p))) next[k] = v;
      }
      savePoolTierOverrides(next);
      return next;
    });
  }, []);

  const handleAddStageRule = useCallback(
    (teamId: string, ifCondition: string, thenAction: string) => {
      setStageRules((prev) => {
        const next = [createStageRule(teamId, ifCondition, thenAction), ...prev].slice(0, 40);
        saveStageRules(next);
        return next;
      });
    },
    []
  );

  const handleDeleteStageRule = useCallback((id: string) => {
    setStageRules((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveStageRules(next);
      return next;
    });
  }, []);

  const handleAddScrimIntel = useCallback(
    (entry: {
      teamId: string;
      teamName: string;
      playerName: string;
      role: Role;
      champion: string;
      threat: ScrimThreatLevel;
      note?: string;
    }) => {
      setScrimIntel((prev) => {
        const filtered = prev.filter(
          (e) => !(e.teamId === entry.teamId && e.champion === entry.champion && e.role === entry.role)
        );
        const next = [createScrimIntelEntry(entry), ...filtered].slice(0, MAX_SCRIM_CSV_ROWS);
        saveScrimIntel(next);
        return next;
      });
    },
    []
  );

  const handleAddScrimIntelBatch = useCallback(
    (
      batch: Array<{
        teamId: string;
        teamName: string;
        playerName: string;
        role: Role;
        champion: string;
        threat: ScrimThreatLevel;
        note?: string;
      }>
    ) => {
      if (batch.length === 0) return;
      setScrimIntel((prev) => {
        const keyOf = (x: { teamId: string; champion: string; role: Role }) =>
          `${x.teamId}|${x.role}|${x.champion.toLowerCase()}`;
        const incomingKeys = new Set(batch.map(keyOf));
        const kept = prev.filter((e) => !incomingKeys.has(keyOf(e)));
        const created = batch.map((item) => createScrimIntelEntry(item));
        const next = [...created, ...kept].slice(0, MAX_SCRIM_CSV_ROWS);
        saveScrimIntel(next);
        return next;
      });
    },
    []
  );

  const handleDeleteScrimIntel = useCallback((id: string) => {
    setScrimIntel((prev) => {
      const next = prev.filter((e) => e.id !== id);
      saveScrimIntel(next);
      return next;
    });
  }, []);

  const handleAddCoachNote = useCallback(
    (scope: CoachNoteScope, target: string, text: string) => {
      setCoachNotes((prev) => {
        const next = [createCoachNote(scope, target, text), ...prev].slice(0, 60);
        saveCoachNotes(next);
        return next;
      });
    },
    []
  );

  const handleDeleteCoachNote = useCallback((id: string) => {
    setCoachNotes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      saveCoachNotes(next);
      return next;
    });
  }, []);
  const [patchDrawer, setPatchDrawer] = useState<{
    open: boolean;
    mode: "patch" | "tournament";
    patch?: string;
    tournament?: string;
  }>({ open: false, mode: "patch" });
  const [evidenceSelection, setEvidenceSelection] = useState<EvidenceSelection | null>(null);

  // Lazy-loaded Full-Corpus Champion Film Room state (`GET /api/film` -> local 1,697 games or public showcase fallback)
  const [filmRoomQuery, setFilmRoomQuery] = useState<FilmRoomQuery | null>(null);
  const [filmMatches, setFilmMatches] = useState<HydratedFilmMatch[]>(() =>
    hydrateShowcaseSeriesToFilm(showcaseSeries)
  );
  const [filmMode, setFilmMode] = useState<"full_corpus" | "showcase_only" | "loading">(
    "showcase_only"
  );
  const [filmProbed, setFilmProbed] = useState(false);
  const filmFetchedRef = useRef(false);

  const ensureFilmLoaded = useCallback(async () => {
    if (filmFetchedRef.current) return;
    filmFetchedRef.current = true;
    setFilmMode("loading");
    try {
      const forcePublic =
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("public") === "1";
      const res = await fetch(forcePublic ? "/api/film?mode=showcase" : "/api/film");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload: MatchFilmBundle = await res.json();
      if (payload.mode === "full_corpus" && payload.matches && payload.matches.length > 0) {
        setFilmMatches(hydrateMatchFilmBundle(payload));
        setFilmMode("full_corpus");
      } else {
        setFilmMode("showcase_only");
      }
    } catch {
      setFilmMode("showcase_only");
    } finally {
      setFilmProbed(true);
    }
  }, []);

  const handleOpenCommandSearch = useCallback(() => {
    setCmdSearchOpen(true);
    void ensureFilmLoaded();
  }, [ensureFilmLoaded]);

  // Global keyboard shortcuts: Cmd/Ctrl+K omni-search, 1/2/3/4 workspace jumps, ? shortcuts cheatsheet
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdSearchOpen((prev) => {
          const next = !prev;
          if (next) void ensureFilmLoaded();
          return next;
        });
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const anyOtherOverlayOpen =
        cmdSearchOpen ||
        whiteboardOpen ||
        globalSwitcherSide !== null ||
        filmRoomQuery !== null ||
        evidenceSelection !== null ||
        patchDrawer.open ||
        methodologyOpen ||
        tourOpen;

      if (e.key === "?") {
        if (!anyOtherOverlayOpen) {
          e.preventDefault();
          setShortcutsOpen((prev) => !prev);
        }
        return;
      }

      if (anyOtherOverlayOpen || shortcutsOpen) return;

      if (e.key === "1") {
        e.preventDefault();
        navigateWorkspace("prep");
      } else if (e.key === "2") {
        e.preventDefault();
        navigateWorkspace("plan");
      } else if (e.key === "3") {
        e.preventDefault();
        navigateWorkspace("practice");
      } else if (e.key === "4") {
        e.preventDefault();
        navigateWorkspace("draft");
      } else if (e.key === "5") {
        e.preventDefault();
        navigateWorkspace("proof");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    ensureFilmLoaded,
    navigateWorkspace,
    cmdSearchOpen,
    whiteboardOpen,
    globalSwitcherSide,
    filmRoomQuery,
    evidenceSelection,
    patchDrawer.open,
    methodologyOpen,
    tourOpen,
    shortcutsOpen,
  ]);

  // Auto-recover seamlessly if a newer Vercel deploy replaced lazy modal/tab chunk hashes
  useEffect(() => {
    const onRejection = (ev: PromiseRejectionEvent) => {
      if (isStaleChunkError(ev.reason)) triggerGuardedChunkReload();
    };
    const onErr = (ev: ErrorEvent) => {
      if (isStaleChunkError(ev.error ?? ev.message)) triggerGuardedChunkReload();
    };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onErr);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onErr);
    };
  }, []);

  const handleOpenPatchIntel = useCallback(
    (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => {
      setFilmRoomQuery(null);
      setMethodologyOpen(false);
      setEvidenceSelection(null);
      setPatchDrawer({ open: true, ...opts });
    },
    []
  );

  // Lazy-loaded team dossier cache
  const [teamCache, setTeamCache] = useState<Record<string, TeamDossier>>(initialTeams);
  const cacheRef = useRef(teamCache);
  cacheRef.current = teamCache;
  const [loadingTeamId, setLoadingTeamId] = useState<string | null>(null);

  const [ourTeamId, setOurTeamId] = useState<string>(defaultOurTeamId);
  const [oppTeamId, setOppTeamId] = useState<string>(defaultOppTeamId);
  ourTeamIdRef.current = ourTeamId;
  oppTeamIdRef.current = oppTeamId;
  const matchupEpochRef = useRef(0);
  const gameNumberRef = useRef(1);
  const [activeReplayGame, setActiveReplayGame] = useState<{
    series: ShowcaseSeries;
    gameIdx: number;
  } | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<Partial<Record<Role, string>> | null>(null);
  const [activeBlueprintFormat, setActiveBlueprintFormat] = useState<"bo3" | "bo5">("bo5");

  const fetchTeamIfNeeded = useCallback(async (tid: string): Promise<TeamDossier | null> => {
    if (cacheRef.current[tid]) return cacheRef.current[tid];
    setLoadingTeamId(tid);
    try {
      const res = await fetch(`/data/teams/${encodeURIComponent(tid)}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const dossier: TeamDossier = await res.json();
      setTeamCache((prev) => ({ ...prev, [tid]: dossier }));
      return dossier;
    } catch {
      toast.error("Failed to load team dossier.");
      return null;
    } finally {
      setLoadingTeamId((cur) => (cur === tid ? null : cur));
    }
  }, []);

  const pendingImportedBo5Ref = useRef<{
    pairKey: string;
    plans: Bo5GamePlan[];
    strategy?: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null;
  } | null>(null);
  const pendingImportedBo3Ref = useRef<{
    pairKey: string;
    plans: Bo5GamePlan[];
    strategy?: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null;
  } | null>(null);

  const handleImportCoachPack = useCallback(
    (pack: CoachPackExport) => {
      const importedBo5 = pack.bo5Plans.length === 5 ? pack.bo5Plans : null;
      const importedBo3 =
        pack.bo3Plans && pack.bo3Plans.length === 3
          ? pack.bo3Plans
          : pack.bo5Plans.length === 3
            ? pack.bo5Plans
            : null;
      const applyImportedPlans = () => {
        if (importedBo5) {
          bo5UserEditedRef.current = true;
          setBo5Plans(importedBo5);
          setBo5FillStrategy(null);
        }
        if (importedBo3) {
          bo3UserEditedRef.current = true;
          setBo3Plans(importedBo3);
          setBo3FillStrategy(null);
        }
        if (pack.format === "bo3" || pack.format === "bo5") {
          setLiveSeriesFormat(pack.format);
        }
      };

      const mismatch =
        pack.ourTeamId !== ourTeamId || pack.oppTeamId !== oppTeamId;
      if (mismatch) {
        const hasOur = teamsIndex.teams.some((tm) => tm.team_id === pack.ourTeamId);
        const hasOpp = teamsIndex.teams.some((tm) => tm.team_id === pack.oppTeamId);
        if (hasOur && hasOpp && pack.ourTeamId !== pack.oppTeamId) {
          const reqEpoch = ++matchupEpochRef.current;
          const pairKey = `${pack.ourTeamId}:${pack.oppTeamId}`;
          if (importedBo5) pendingImportedBo5Ref.current = { pairKey, plans: importedBo5 };
          if (importedBo3) pendingImportedBo3Ref.current = { pairKey, plans: importedBo3 };
          void Promise.all([
            fetchTeamIfNeeded(pack.ourTeamId),
            fetchTeamIfNeeded(pack.oppTeamId),
          ]).then(([loadedOur, loadedOpp]) => {
            if (reqEpoch !== matchupEpochRef.current) {
              pendingImportedBo5Ref.current = null;
              pendingImportedBo3Ref.current = null;
              return;
            }
            if (loadedOur && loadedOpp) {
              setOurTeamId(pack.ourTeamId);
              setOppTeamId(pack.oppTeamId);
              applyImportedPlans();
              setActions(Array(20).fill(""));
              setBurnedFearless([]);
              setPriorSeriesBans({});
              setSeriesScore({ our: 0, opp: 0 });
              setLastGameWinner(null);
              setGameNumber(1);
              setActiveReplayGame(null);
              setActiveBlueprint(null);
              setOurRoleOverrides({});
              setOppRoleOverrides({});
              persistMatchupUrlAndStorage(pack.ourTeamId, pack.oppTeamId);
              toast.info(
                `Switched matchup to match Coach Pack: ${pack.ourTeamName} vs ${pack.oppTeamName}.`,
                { duration: 2800 }
              );
            } else {
              pendingImportedBo5Ref.current = null;
              pendingImportedBo3Ref.current = null;
            }
          });
        } else {
          applyImportedPlans();
        }
      } else {
        applyImportedPlans();
      }
      if (pack.scrimIntel.length > 0) {
        setScrimIntel((prev) => {
          const merged = [
            ...pack.scrimIntel,
            ...prev.filter((p) => !pack.scrimIntel.some((x) => x.id === p.id)),
          ].slice(0, MAX_SCRIM_CSV_ROWS);
          saveScrimIntel(merged);
          return merged;
        });
      }
      if (pack.coachNotes.length > 0) {
        setCoachNotes((prev) => {
          const merged = [
            ...pack.coachNotes,
            ...prev.filter((p) => !pack.coachNotes.some((x) => x.id === p.id)),
          ].slice(0, 60);
          saveCoachNotes(merged);
          return merged;
        });
      }
      if (pack.stageRules.length > 0) {
        setStageRules((prev) => {
          const merged = [
            ...pack.stageRules,
            ...prev.filter((p) => !pack.stageRules.some((x) => x.id === p.id)),
          ].slice(0, 40);
          saveStageRules(merged);
          return merged;
        });
      }
      if (pack.poolOverrides && Object.keys(pack.poolOverrides).length > 0) {
        setPoolOverrides((prev) => {
          const merged = { ...prev, ...pack.poolOverrides };
          savePoolTierOverrides(merged);
          return merged;
        });
      }
    },
    [ourTeamId, oppTeamId, teamsIndex.teams, locale, fetchTeamIfNeeded, persistMatchupUrlAndStorage]
  );

  const handleOpenFilmRoom = useCallback(
    (q: FilmRoomQuery) => {
      setEvidenceSelection(null);
      setPatchDrawer((prev) => (prev.open ? { ...prev, open: false } : prev));
      let resolvedTeamId = q.teamId;
      if (!resolvedTeamId && q.teamName) {
        const matched = teamsIndex.teams.find(
          (tm) => tm.team_name.toLowerCase() === q.teamName!.toLowerCase()
        );
        if (matched) resolvedTeamId = matched.team_id;
      }
      setFilmRoomQuery(resolvedTeamId && !q.teamId ? { ...q, teamId: resolvedTeamId } : q);
      if (resolvedTeamId) void fetchTeamIfNeeded(resolvedTeamId);
      void ensureFilmLoaded();
    },
    [ensureFilmLoaded, fetchTeamIfNeeded, teamsIndex.teams]
  );

  const handleInspectEvidence = useCallback(
    (sel: EvidenceSelection) => {
      setEvidenceSelection(sel);
      void ensureFilmLoaded();
    },
    [ensureFilmLoaded]
  );

  const allTeamIds = useMemo(
    () => teamsIndex.teams.map((tm) => tm.team_id),
    [teamsIndex.teams]
  );

  const handleSelectOurTeam = useCallback(
    async (tid: string) => {
      const reqEpoch = ++matchupEpochRef.current;
      const resolved = resolveDistinctMatchup({
        side: "our",
        nextId: tid,
        currentOurId: ourTeamIdRef.current,
        currentOppId: oppTeamIdRef.current,
        fallbackTeamIds: allTeamIds,
      });
      const [loadedOur, loadedOpp] = await Promise.all([
        fetchTeamIfNeeded(resolved.ourId),
        resolved.oppId !== oppTeamIdRef.current
          ? fetchTeamIfNeeded(resolved.oppId)
          : Promise.resolve(cacheRef.current[resolved.oppId] ?? null),
      ]);
      if (reqEpoch !== matchupEpochRef.current || !loadedOur) return;
      setOurTeamId(resolved.ourId);
      if (resolved.oppId !== oppTeamIdRef.current && loadedOpp) {
        setOppTeamId(resolved.oppId);
      }
      setActions(Array(20).fill(""));
      setBurnedFearless([]);
      setPriorSeriesBans({});
      setSeriesScore({ our: 0, opp: 0 });
      setLastGameWinner(null);
      setGameNumber(1);
      if (loadedOur.has_2026 === false && loadedOpp?.has_2026 === false) {
        setOurMapSide("blue");
        setOurIsFirstPick(true);
      }
      setActiveReplayGame(null);
      setActiveBlueprint(null);
      persistMatchupUrlAndStorage(resolved.ourId, resolved.oppId);
      toast.success(
        resolved.swapped && loadedOpp
          ? `Auto-swapped sides: ${loadedOur.team_name} vs ${loadedOpp.team_name}`
          : `Our team set to ${loadedOur.team_name}`,
        { id: "matchup-change", duration: 1800 }
      );
    },
    [allTeamIds, fetchTeamIfNeeded, persistMatchupUrlAndStorage]
  );

  const handleSelectOppTeam = useCallback(
    async (tid: string) => {
      const reqEpoch = ++matchupEpochRef.current;
      const resolved = resolveDistinctMatchup({
        side: "opp",
        nextId: tid,
        currentOurId: ourTeamIdRef.current,
        currentOppId: oppTeamIdRef.current,
        fallbackTeamIds: allTeamIds,
      });
      const [loadedOpp, loadedOur] = await Promise.all([
        fetchTeamIfNeeded(resolved.oppId),
        resolved.ourId !== ourTeamIdRef.current
          ? fetchTeamIfNeeded(resolved.ourId)
          : Promise.resolve(cacheRef.current[resolved.ourId] ?? null),
      ]);
      if (reqEpoch !== matchupEpochRef.current || !loadedOpp) return;
      if (resolved.ourId !== ourTeamIdRef.current && loadedOur) {
        setOurTeamId(resolved.ourId);
      }
      setOppTeamId(resolved.oppId);
      setActions(Array(20).fill(""));
      setBurnedFearless([]);
      setPriorSeriesBans({});
      setSeriesScore({ our: 0, opp: 0 });
      setLastGameWinner(null);
      setGameNumber(1);
      if (loadedOur?.has_2026 === false && loadedOpp.has_2026 === false) {
        setOurMapSide("blue");
        setOurIsFirstPick(true);
      }
      setActiveReplayGame(null);
      setActiveBlueprint(null);
      persistMatchupUrlAndStorage(resolved.ourId, resolved.oppId);
      toast.success(
        resolved.swapped && loadedOur
          ? `Auto-swapped sides: ${loadedOur.team_name} vs ${loadedOpp.team_name}`
          : `Opponent set to ${loadedOpp.team_name}`,
        { id: "matchup-change", duration: 1800 }
      );
    },
    [allTeamIds, fetchTeamIfNeeded, persistMatchupUrlAndStorage]
  );

  const handleSelectMatchupPair = useCallback(
    async (nextOurId: string, nextOppId: string) => {
      const clean = sanitizeMatchupPair(nextOurId, nextOppId, allTeamIds);
      const reqEpoch = ++matchupEpochRef.current;
      const [loadedOur, loadedOpp] = await Promise.all([
        fetchTeamIfNeeded(clean.ourId),
        fetchTeamIfNeeded(clean.oppId),
      ]);
      if (reqEpoch !== matchupEpochRef.current || !loadedOur || !loadedOpp) {
        return;
      }
      setOurTeamId(clean.ourId);
      setOppTeamId(clean.oppId);
      setActions(Array(20).fill(""));
      setBurnedFearless([]);
      setPriorSeriesBans({});
      setSeriesScore({ our: 0, opp: 0 });
      setLastGameWinner(null);
      setGameNumber(1);
      if (loadedOur.has_2026 === false && loadedOpp.has_2026 === false) {
        setOurMapSide("blue");
        setOurIsFirstPick(true);
      }
      setActiveReplayGame(null);
      setActiveBlueprint(null);
      persistMatchupUrlAndStorage(clean.ourId, clean.oppId);
      toast.success(
        `Matchup: ${loadedOur.team_name} vs ${loadedOpp.team_name}`,
        { id: "matchup-change", duration: 1800 }
      );
    },
    [allTeamIds, fetchTeamIfNeeded, persistMatchupUrlAndStorage]
  );

  const ourTeam = teamCache[ourTeamId] ?? Object.values(teamCache)[0];
  const oppTeam = teamCache[oppTeamId] ?? Object.values(teamCache)[1] ?? ourTeam;

  // Active sub overrides
  const [ourLineupOverrides, setOurLineupOverrides] = useState<Partial<Record<Role, PlayerProfile>>>({});
  const [oppLineupOverrides, setOppLineupOverrides] = useState<Partial<Record<Role, PlayerProfile>>>({});

  useEffect(() => {
    setOurLineupOverrides({});
  }, [ourTeamId]);
  useEffect(() => {
    setOppLineupOverrides({});
  }, [oppTeamId]);

  const ourLineup: Record<Role, PlayerProfile> = useMemo(
    () => ({ ...ourTeam.active_lineup, ...ourLineupOverrides }),
    [ourTeam, ourLineupOverrides]
  );
  const activeOurPracticeAdditions = useMemo(
    () => practicePoolAdditions[ourTeam.team_id] ?? [],
    [practicePoolAdditions, ourTeam.team_id]
  );
  const effectiveOurLineup: Record<Role, PlayerProfile> = useMemo(
    () => mergePracticePoolIntoLineup(ourLineup, activeOurPracticeAdditions, model),
    [ourLineup, activeOurPracticeAdditions, model]
  );
  const oppLineup: Record<Role, PlayerProfile> = useMemo(
    () => ({ ...oppTeam.active_lineup, ...oppLineupOverrides }),
    [oppTeam, oppLineupOverrides]
  );

  const handleSwapSub = (side: "our" | "opp", role: Role, player: PlayerProfile) => {
    if (side === "our") {
      setOurLineupOverrides((prev) => ({ ...prev, [role]: player }));
    } else {
      setOppLineupOverrides((prev) => ({ ...prev, [role]: player }));
    }
  };

  // Bo5 & Bo3 Series Planner States (propagate active sub-swaps unless coach manually customized plans)
  const bo5PairKeyRef = useRef<string>(`${ourTeam.team_id}:${oppTeam.team_id}`);
  const bo5UserEditedRef = useRef<boolean>(false);
  const [bo5Plans, setBo5Plans] = useState<Bo5GamePlan[]>(() =>
    autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo5")
  );
  const [bo5FillStrategy, setBo5FillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  >("comfort_first");
  const bo3UserEditedRef = useRef<boolean>(false);
  const [bo3Plans, setBo3Plans] = useState<Bo5GamePlan[]>(() =>
    autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo3")
  );
  const [bo3FillStrategy, setBo3FillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  >("comfort_first");

  const handleChangeBo5Plans = useCallback((next: Bo5GamePlan[]) => {
    pendingImportedBo5Ref.current = null;
    bo5UserEditedRef.current = true;
    setBo5Plans(next);
  }, []);

  const handleChangeBo3Plans = useCallback((next: Bo5GamePlan[]) => {
    pendingImportedBo3Ref.current = null;
    bo3UserEditedRef.current = true;
    setBo3Plans(next);
  }, []);

  useEffect(() => {
    const pairKey = `${ourTeam.team_id}:${oppTeam.team_id}`;
    const matchupChanged = bo5PairKeyRef.current !== pairKey;
    bo5PairKeyRef.current = pairKey;

    const hasPendingBo3 = pendingImportedBo3Ref.current?.pairKey === pairKey;
    const hasPendingBo5 = pendingImportedBo5Ref.current?.pairKey === pairKey;
    if (hasPendingBo3 || hasPendingBo5) {
      if (hasPendingBo3 && pendingImportedBo3Ref.current) {
        const importedBo3 = pendingImportedBo3Ref.current.plans;
        const importedBo3Strategy = pendingImportedBo3Ref.current.strategy ?? null;
        pendingImportedBo3Ref.current = null;
        bo3UserEditedRef.current = true;
        setBo3Plans(importedBo3);
        setBo3FillStrategy(importedBo3Strategy);
      } else if (matchupChanged) {
        bo3UserEditedRef.current = false;
        setBo3Plans(
          autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo3")
        );
        setBo3FillStrategy("comfort_first");
      }
      if (hasPendingBo5 && pendingImportedBo5Ref.current) {
        const importedBo5 = pendingImportedBo5Ref.current.plans;
        const importedBo5Strategy = pendingImportedBo5Ref.current.strategy ?? null;
        pendingImportedBo5Ref.current = null;
        bo5UserEditedRef.current = true;
        setBo5Plans(importedBo5);
        setBo5FillStrategy(importedBo5Strategy);
      } else if (matchupChanged) {
        bo5UserEditedRef.current = false;
        setBo5Plans(
          autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo5")
        );
        setBo5FillStrategy("comfort_first");
      }
      return;
    }
    if (matchupChanged) {
      pendingImportedBo5Ref.current = null;
      pendingImportedBo3Ref.current = null;
      bo5UserEditedRef.current = false;
      bo3UserEditedRef.current = false;
      setBo5Plans(
        autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo5")
      );
      setBo5FillStrategy("comfort_first");
      setBo3Plans(
        autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo3")
      );
      setBo3FillStrategy("comfort_first");
      return;
    }
    if (!bo5UserEditedRef.current) {
      setBo5Plans(
        autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo5")
      );
      setBo5FillStrategy("comfort_first");
    }
    if (!bo3UserEditedRef.current) {
      setBo3Plans(
        autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, ourLineup, oppLineup, "bo3")
      );
      setBo3FillStrategy("comfort_first");
    }
  }, [ourTeam, oppTeam, ourLineup, oppLineup, model]);

  // Live Match Format & Fearless Draft Cockpit State (global across Prep, Plan, Practice, Draft)
  const [gameNumber, setGameNumber] = useState<number>(1);
  gameNumberRef.current = gameNumber;
  const [liveSeriesFormat, setLiveSeriesFormat] = useState<MatchFormat>("bo5");
  const [seriesScore, setSeriesScore] = useState<{ our: number; opp: number }>({ our: 0, opp: 0 });
  const [lastGameWinner, setLastGameWinner] = useState<"us" | "opp" | null>(null);
  const [ourMapSide, setOurMapSide] = useState<MapSide>("blue");
  const [ourIsFirstPick, setOurIsFirstPick] = useState<boolean>(true);
  const [actions, setActions] = useState<string[]>(() => Array(20).fill(""));
  const [draftUndoStack, setDraftUndoStack] = useState<string[][]>([]);
  const [draftRedoStack, setDraftRedoStack] = useState<string[][]>([]);
  const [draftCoachFocus, setDraftCoachFocus] = useState<CoachDraftFocus>("balanced");
  const [draftAiRankMode, setDraftAiRankMode] = useState<"policy" | "ev">("policy");
  const [ourRoleOverrides, setOurRoleOverrides] = useState<Partial<Record<string, Role>>>({});
  const [oppRoleOverrides, setOppRoleOverrides] = useState<Partial<Record<string, Role>>>({});
  const [burnedFearless, setBurnedFearless] = useState<FearlessBurnRecord[]>([]);
  const [priorSeriesBans, setPriorSeriesBans] = useState<Record<string, string[]>>({});
  const [comfortSlider, setComfortSlider] = useState<number>(50);
  const [draftBranches, setDraftBranches] = useState<
    Partial<Record<DraftBranchId, DraftBranchSnapshot>>
  >({});
  const [draftBranchNames, setDraftBranchNames] = useState<Record<DraftBranchId, string>>({
    A: "",
    B: "",
    C: "",
  });

  // Snapshot live draft session before entering Pro Replay so closing Replay restores coach work cleanly
  const preReplaySnapshotRef = useRef<{
    ourTeamId: string;
    oppTeamId: string;
    gameNumber: number;
    liveSeriesFormat: MatchFormat;
    seriesScore: { our: number; opp: number };
    lastGameWinner: "us" | "opp" | null;
    ourMapSide: MapSide;
    ourIsFirstPick: boolean;
    actions: string[];
    burnedFearless: FearlessBurnRecord[];
    priorSeriesBans: Record<string, string[]>;
    activeBlueprint: Partial<Record<Role, string>> | null;
    activeBlueprintFormat: "bo3" | "bo5";
    autoOpponent: boolean;
    ourRoleOverrides: Partial<Record<string, Role>>;
    oppRoleOverrides: Partial<Record<string, Role>>;
  } | null>(null);

  useEffect(() => {
    setDraftBranches({});
    setDraftBranchNames({ A: "", B: "", C: "" });
    setDraftUndoStack([]);
    setDraftRedoStack([]);
  }, [ourTeamId, oppTeamId, gameNumber]);

  // Persist matchup-scoped Bo3 & Bo5 series plans + active strategy across same-tab F5 reloads
  useEffect(() => {
    if (typeof window === "undefined" || !liveSessionHydratedRef.current) return;
    const currentPair = `${ourTeamId}:${oppTeamId}`;
    if (pendingHydratePairRef.current && pendingHydratePairRef.current !== currentPair) return;
    try {
      const hasCustomBo5 = bo5UserEditedRef.current || bo5FillStrategy !== "comfort_first";
      const hasCustomBo3 = bo3UserEditedRef.current || bo3FillStrategy !== "comfort_first";
      if (!hasCustomBo5 && !hasCustomBo3) {
        const existingRaw = window.sessionStorage.getItem("drift_series_plans_v1");
        if (existingRaw) {
          const existing = JSON.parse(existingRaw) as { key?: string };
          if (existing.key !== currentPair) {
            window.sessionStorage.removeItem("drift_series_plans_v1");
          }
        }
        return;
      }
      window.sessionStorage.setItem(
        "drift_series_plans_v1",
        JSON.stringify({
          key: currentPair,
          bo5Plans: hasCustomBo5 ? bo5Plans : null,
          bo5FillStrategy: hasCustomBo5 ? bo5FillStrategy : null,
          bo3Plans: hasCustomBo3 ? bo3Plans : null,
          bo3FillStrategy: hasCustomBo3 ? bo3FillStrategy : null,
        })
      );
    } catch {
      // ignore storage restrictions
    }
  }, [ourTeamId, oppTeamId, bo5Plans, bo5FillStrategy, bo3Plans, bo3FillStrategy]);

  // Persist active Live Draft game, format, score, prior bans, blueprint & Fearless vault across same-tab reloads
  const liveSessionHydratedRef = useRef(false);
  const pendingHydratePairRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || !liveSessionHydratedRef.current) return;
    const currentPair = `${ourTeamId}:${oppTeamId}`;
    if (pendingHydratePairRef.current) {
      if (pendingHydratePairRef.current !== currentPair) return;
      pendingHydratePairRef.current = null;
    }
    try {
      const payload = {
        key: currentPair,
        g: gameNumber,
        fmt: liveSeriesFormat,
        sc: seriesScore,
        side: ourMapSide,
        fp: ourIsFirstPick ? 1 : 0,
        acts: actions,
        burn: burnedFearless,
        pb: priorSeriesBans,
        bp: activeBlueprint ?? null,
        cw: comfortSlider,
      };
      window.sessionStorage.setItem("drift_live_session_v1", JSON.stringify(payload));
    } catch {
      // ignore storage restrictions
    }
  }, [
    ourTeamId,
    oppTeamId,
    gameNumber,
    liveSeriesFormat,
    seriesScore,
    ourMapSide,
    ourIsFirstPick,
    actions,
    burnedFearless,
    priorSeriesBans,
    activeBlueprint,
    comfortSlider,
  ]);

  // Restore shareable URL scenario (`?s=...`), URL workspace/matchup (`?ws=...&our=...&opp=...`),
  // or returning-user matchup from localStorage.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);

    const wsParam = params.get("ws");
    const fmtParam = params.get("fmt");
    const rawInitialWs: ActiveWorkspace = wsParam ? normalizeWorkspace(wsParam) : "prep";
    const initialWs: ActiveWorkspace = rawInitialWs === "bo3" ? "plan" : rawInitialWs;
    if (wsParam) {
      setWorkspace(initialWs);
    }
    if (rawInitialWs === "bo3") {
      setLiveSeriesFormat("bo3");
      setActiveBlueprintFormat("bo3");
    } else if (fmtParam === "bo1" || fmtParam === "bo3" || fmtParam === "bo5") {
      setLiveSeriesFormat(fmtParam);
      if (fmtParam === "bo3" || fmtParam === "bo5") {
        setActiveBlueprintFormat(fmtParam);
      }
    }

    const validTeamIds = new Set(teamsIndex.teams.map((tm) => tm.team_id));
    const raw = params.get("s");
    if (raw) {
      const decoded = decodeScenarioFromQuery(raw);
      if (decoded) {
        (async () => {
          try {
            const reqEpoch = ++matchupEpochRef.current;
            const safeOur = validTeamIds.has(decoded.our) ? decoded.our : defaultOurTeamId;
            const safeOpp = validTeamIds.has(decoded.opp) ? decoded.opp : defaultOppTeamId;
            const clean = sanitizeMatchupPair(safeOur, safeOpp, allTeamIds);
            const [loadedOur, loadedOpp] = await Promise.all([
              fetchTeamIfNeeded(clean.ourId),
              fetchTeamIfNeeded(clean.oppId),
            ]);
            if (reqEpoch !== matchupEpochRef.current || !loadedOur || !loadedOpp) return;
            setOurTeamId(clean.ourId);
            setOppTeamId(clean.oppId);
            setGameNumber(decoded.g || 1);
            setOurMapSide(decoded.side || "blue");
            setOurIsFirstPick(decoded.fp === 1);
            const cleanBurnSet = new Set<string>();
            const cleanBurn = (decoded.burn || []).filter((b) => {
              if (!b.champion || !model.champions[b.champion] || cleanBurnSet.has(b.champion)) {
                return false;
              }
              cleanBurnSet.add(b.champion);
              return true;
            });
            const seenUrlActs = new Set<string>();
            const padded = Array(20).fill("");
            decoded.acts.slice(0, 20).forEach((c, i) => {
              if (c && model.champions[c] && !cleanBurnSet.has(c) && !seenUrlActs.has(c)) {
                seenUrlActs.add(c);
                padded[i] = c;
              }
            });
            setActions(padded);
            setBurnedFearless(cleanBurn);
            setComfortSlider(decoded.cw ?? 50);
            let isBo3Url = false;
            const hasBpPlans = Boolean(decoded.bp && decoded.bp.length > 0);
            if (decoded.bp && decoded.bp.length > 0) {
              isBo3Url = rawInitialWs === "bo3" || decoded.bp.length <= 3;
              const restoredCount = isBo3Url ? 3 : 5;
              const baseSeed = autoFillBo5Series(
                "comfort_first",
                loadedOur,
                loadedOpp,
                model,
                undefined,
                undefined,
                isBo3Url ? "bo3" : "bo5"
              );
              const restoredPlans: Bo5GamePlan[] = baseSeed.slice(0, restoredCount).map((gp, idx) => {
                const row = decoded.bp?.[idx];
                if (!row) return gp;
                const cleanOur: Partial<Record<Role, string>> = {};
                const hasExplicitOpp = row.e !== undefined;
                const cleanOpp: Partial<Record<Role, string>> = hasExplicitOpp
                  ? {}
                  : { ...gp.oppExpected };
                for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
                  const oc = row.o?.[r];
                  if (oc && model.champions[oc]) cleanOur[r] = oc;
                  if (hasExplicitOpp) {
                    const ec = row.e?.[r];
                    if (ec && model.champions[ec]) cleanOpp[r] = ec;
                  }
                }
                const restoredSide: MapSide | undefined =
                  row.ms === "r" ? "red" : row.ms === "b" ? "blue" : gp.ourMapSide;
                const restoredFp: boolean | undefined =
                  row.fp === 1 ? true : row.fp === 0 ? false : gp.ourIsFirstPick;
                return {
                  ...gp,
                  ourPicks: cleanOur,
                  oppExpected: cleanOpp,
                  ...(restoredSide ? { ourMapSide: restoredSide } : {}),
                  ...(restoredFp !== undefined ? { ourIsFirstPick: restoredFp } : {}),
                };
              });
              const decodedStrategy =
                decoded.st === "comfort_first" ||
                decoded.st === "save_comfort_g45" ||
                decoded.st === "optimal_hungarian"
                  ? decoded.st
                  : null;
              const decodedPairKey = `${clean.ourId}:${clean.oppId}`;
              if (isBo3Url) {
                if (decodedPairKey !== bo5PairKeyRef.current) {
                  pendingImportedBo3Ref.current = {
                    pairKey: decodedPairKey,
                    plans: restoredPlans,
                    strategy: decodedStrategy,
                  };
                }
                bo3UserEditedRef.current = true;
                setBo3Plans(restoredPlans);
                setBo3FillStrategy(decodedStrategy);
                setLiveSeriesFormat("bo3");
                setActiveBlueprintFormat("bo3");
              } else {
                if (decodedPairKey !== bo5PairKeyRef.current) {
                  pendingImportedBo5Ref.current = {
                    pairKey: decodedPairKey,
                    plans: restoredPlans,
                    strategy: decodedStrategy,
                  };
                }
                bo5UserEditedRef.current = true;
                setBo5Plans(restoredPlans);
                setBo5FillStrategy(decodedStrategy);
              }
              try {
                window.sessionStorage.setItem(
                  "drift_series_plans_v1",
                  JSON.stringify({
                    key: `${clean.ourId}:${clean.oppId}`,
                    bo5Plans: !isBo3Url ? restoredPlans : null,
                    bo5FillStrategy: !isBo3Url ? decodedStrategy : null,
                    bo3Plans: isBo3Url ? restoredPlans : null,
                    bo3FillStrategy: isBo3Url ? decodedStrategy : null,
                  })
                );
              } catch {
                // ignore storage errors
              }
            }
            const restoredWs: ActiveWorkspace = wsParam
              ? normalizeWorkspace(wsParam)
              : hasBpPlans && !padded.some(Boolean)
                ? isBo3Url
                  ? "bo3"
                  : "plan"
                : "draft";
            setWorkspace(restoredWs);
            const cleanUrl = buildAppUrl(
              restoredWs,
              clean.ourId,
              clean.oppId,
              defaultOurTeamId,
              defaultOppTeamId
            );
            window.history.replaceState(
              { drift: true, ws: restoredWs, our: clean.ourId, opp: clean.oppId },
              "",
              cleanUrl
            );
          } finally {
            liveSessionHydratedRef.current = true;
          }
        })();
        return;
      }
    }

    let targetOur = defaultOurTeamId;
    let targetOpp = defaultOppTeamId;
    const urlOur = params.get("our");
    const urlOpp = params.get("opp");
    if (urlOur && validTeamIds.has(urlOur)) targetOur = urlOur;
    if (urlOpp && validTeamIds.has(urlOpp)) targetOpp = urlOpp;

    if (!urlOur && !urlOpp) {
      try {
        const savedRaw = window.localStorage.getItem(MATCHUP_STORAGE_KEY);
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw) as { our?: string; opp?: string };
          if (parsed.our && validTeamIds.has(parsed.our)) targetOur = parsed.our;
          if (parsed.opp && validTeamIds.has(parsed.opp)) targetOpp = parsed.opp;
        }
      } catch {
        // ignore
      }
    }

    const cleanInit = sanitizeMatchupPair(targetOur, targetOpp, allTeamIds);
    targetOur = cleanInit.ourId;
    targetOpp = cleanInit.oppId;

    // Restore matchup-scoped Bo3 & Bo5 series plans across same-tab F5 reloads on ALL workspaces
    try {
      const seriesRaw = window.sessionStorage.getItem("drift_series_plans_v1");
      if (seriesRaw) {
        const savedSeries = JSON.parse(seriesRaw) as {
          key?: string;
          bo5Plans?: Bo5GamePlan[] | null;
          bo5FillStrategy?: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null;
          bo3Plans?: Bo5GamePlan[] | null;
          bo3FillStrategy?: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null;
        };
        const pairKey = `${targetOur}:${targetOpp}`;
        if (savedSeries.key === pairKey) {
          const sanitizePlans = (arr: Bo5GamePlan[] | null | undefined, expectedLen: 3 | 5): Bo5GamePlan[] | null => {
            if (!Array.isArray(arr) || arr.length !== expectedLen) return null;
            return arr.map((gp, idx) => {
              const cleanOur: Partial<Record<Role, string>> = {};
              const cleanOpp: Partial<Record<Role, string>> = {};
              for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
                const oc = gp?.ourPicks?.[r];
                const ec = gp?.oppExpected?.[r];
                if (typeof oc === "string" && model.champions[oc]) cleanOur[r] = oc;
                if (typeof ec === "string" && model.champions[ec]) cleanOpp[r] = ec;
              }
              return {
                gameNumber: (idx + 1) as 1 | 2 | 3 | 4 | 5,
                ourPicks: cleanOur,
                oppExpected: cleanOpp,
                notes: typeof gp?.notes === "string" ? gp.notes : "",
                ...(gp?.ourMapSide === "blue" || gp?.ourMapSide === "red"
                  ? { ourMapSide: gp.ourMapSide }
                  : {}),
                ...(typeof gp?.ourIsFirstPick === "boolean"
                  ? { ourIsFirstPick: gp.ourIsFirstPick }
                  : {}),
              };
            });
          };
          const cleanBo5 = sanitizePlans(savedSeries.bo5Plans, 5);
          const cleanBo3 = sanitizePlans(savedSeries.bo3Plans, 3);
          const validStrat = (s: unknown): "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null =>
            s === "comfort_first" || s === "save_comfort_g45" || s === "optimal_hungarian" ? s : null;
          if (cleanBo5) {
            const st5 = validStrat(savedSeries.bo5FillStrategy);
            if (pairKey !== bo5PairKeyRef.current) {
              pendingImportedBo5Ref.current = { pairKey, plans: cleanBo5, strategy: st5 };
            }
            bo5UserEditedRef.current = true;
            setBo5Plans(cleanBo5);
            setBo5FillStrategy(st5);
          }
          if (cleanBo3) {
            const st3 = validStrat(savedSeries.bo3FillStrategy);
            if (pairKey !== bo5PairKeyRef.current) {
              pendingImportedBo3Ref.current = { pairKey, plans: cleanBo3, strategy: st3 };
            }
            bo3UserEditedRef.current = true;
            setBo3Plans(cleanBo3);
            setBo3FillStrategy(st3);
          }
        }
      }
    } catch {
      // ignore storage errors
    }

    // Restore active Bo5 game & Fearless vault on reload when returning directly to Live Draft
    if (initialWs === "draft") {
      try {
        const sessRaw = window.sessionStorage.getItem("drift_live_session_v1");
        if (sessRaw) {
          const sess = JSON.parse(sessRaw) as {
            key?: string;
            g?: number;
            fmt?: MatchFormat;
            sc?: { our?: number; opp?: number };
            side?: MapSide;
            fp?: number;
            acts?: string[];
            burn?: FearlessBurnRecord[];
            pb?: Record<string, string[]>;
            bp?: Partial<Record<Role, string>> | null;
            cw?: number;
          };
          if (sess.key === `${targetOur}:${targetOpp}`) {
            if (sess.fmt === "bo1" || sess.fmt === "bo3" || sess.fmt === "bo5") {
              setLiveSeriesFormat(sess.fmt);
              if (sess.fmt === "bo3" || sess.fmt === "bo5") {
                setActiveBlueprintFormat(sess.fmt);
              }
            }
            if (
              sess.sc &&
              typeof sess.sc.our === "number" &&
              typeof sess.sc.opp === "number" &&
              sess.sc.our >= 0 &&
              sess.sc.opp >= 0
            ) {
              setSeriesScore({
                our: Math.min(3, Math.floor(sess.sc.our)),
                opp: Math.min(3, Math.floor(sess.sc.opp)),
              });
            }
            if (typeof sess.g === "number" && sess.g >= 1 && sess.g <= 5) {
              setGameNumber(sess.g);
            }
            if (sess.side === "blue" || sess.side === "red") {
              setOurMapSide(sess.side);
            }
            if (sess.fp === 0 || sess.fp === 1) {
              setOurIsFirstPick(sess.fp === 1);
            }
            if (Array.isArray(sess.burn)) {
              const seenB = new Set<string>();
              const validB = sess.burn.filter((b) => {
                if (!b?.champion || !model.champions[b.champion] || seenB.has(b.champion)) return false;
                seenB.add(b.champion);
                return true;
              });
              setBurnedFearless(validB);
            }
            if (sess.pb && typeof sess.pb === "object") {
              const cleanPb: Record<string, string[]> = {};
              for (const [k, arr] of Object.entries(sess.pb)) {
                if (Array.isArray(arr)) {
                  cleanPb[k] = arr.filter((c) => typeof c === "string" && Boolean(model.champions[c]));
                }
              }
              setPriorSeriesBans(cleanPb);
            }
            if (Array.isArray(sess.acts) && sess.acts.length > 0) {
              const padded = Array(20).fill("");
              sess.acts.slice(0, 20).forEach((c, idx) => {
                if (typeof c === "string" && c && model.champions[c]) padded[idx] = c;
              });
              setActions(padded);
            }
            if (sess.bp && typeof sess.bp === "object") {
              const cleanBp: Partial<Record<Role, string>> = {};
              for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
                const c = sess.bp[r];
                if (typeof c === "string" && c && model.champions[c]) cleanBp[r] = c;
              }
              if (Object.keys(cleanBp).length > 0) {
                setActiveBlueprint(cleanBp);
              }
            }
            if (typeof sess.cw === "number" && Number.isFinite(sess.cw)) {
              setComfortSlider(Math.max(0, Math.min(100, Math.round(sess.cw))));
            }
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    const needsAsyncTeamFetch =
      targetOur !== defaultOurTeamId || targetOpp !== defaultOppTeamId;
    if (needsAsyncTeamFetch) {
      pendingHydratePairRef.current = `${targetOur}:${targetOpp}`;
    }
    liveSessionHydratedRef.current = true;

    const initUrl = buildAppUrl(initialWs, targetOur, targetOpp, defaultOurTeamId, defaultOppTeamId);
    window.history.replaceState(
      { drift: true, ws: initialWs, our: targetOur, opp: targetOpp },
      "",
      initUrl
    );

    if (needsAsyncTeamFetch) {
      void (async () => {
        const [ourLoaded, oppLoaded] = await Promise.all([
          fetchTeamIfNeeded(targetOur),
          fetchTeamIfNeeded(targetOpp),
        ]);
        if (ourLoaded) setOurTeamId(targetOur);
        if (oppLoaded) setOppTeamId(targetOpp);
        if (!ourLoaded || !oppLoaded) {
          pendingHydratePairRef.current = null;
        }
      })();
    }
  }, [fetchTeamIfNeeded, defaultOurTeamId, defaultOppTeamId, teamsIndex.teams]);

  // Sync browser Back / Forward buttons cleanly (`popstate`)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const validTeamIds = new Set(teamsIndex.teams.map((tm) => tm.team_id));
    const onPopState = (e: PopStateEvent) => {
      const st = e.state as {
        drift?: boolean;
        ws?: ActiveWorkspace;
        our?: string;
        opp?: string;
      } | null;
      const params = new URLSearchParams(window.location.search);
      const targetWs: ActiveWorkspace =
        st?.ws ?? (params.get("ws") ? normalizeWorkspace(params.get("ws")!) : "prep");
      const rawOur = st?.our ?? params.get("our") ?? defaultOurTeamId;
      const rawOpp = st?.opp ?? params.get("opp") ?? defaultOppTeamId;
      const rawTargetOur = validTeamIds.has(rawOur) ? rawOur : defaultOurTeamId;
      const rawTargetOpp = validTeamIds.has(rawOpp) ? rawOpp : defaultOppTeamId;
      const cleanPop = sanitizeMatchupPair(rawTargetOur, rawTargetOpp, allTeamIds);
      const targetOur = cleanPop.ourId;
      const targetOpp = cleanPop.oppId;

      isRestoringPopRef.current = true;
      setToolsMenuOpen(false);
      setPatchDrawer((cur) => (cur.open ? { ...cur, open: false } : cur));
      setEvidenceSelection(null);
      setMethodologyOpen(false);
      setHistoryTrail((trail) => (trail.length > 0 ? trail.slice(0, -1) : []));
      setWorkspace(targetWs);

      const reqEpoch = ++matchupEpochRef.current;
      void Promise.all([
        targetOur !== ourTeamIdRef.current
          ? fetchTeamIfNeeded(targetOur)
          : Promise.resolve(cacheRef.current[targetOur] ?? null),
        targetOpp !== oppTeamIdRef.current
          ? fetchTeamIfNeeded(targetOpp)
          : Promise.resolve(cacheRef.current[targetOpp] ?? null),
      ])
        .then(([loadedOur, loadedOpp]) => {
          if (reqEpoch !== matchupEpochRef.current) return;
          if (targetOur !== ourTeamIdRef.current && loadedOur) setOurTeamId(targetOur);
          if (targetOpp !== oppTeamIdRef.current && loadedOpp) setOppTeamId(targetOpp);
        })
        .finally(() => {
          isRestoringPopRef.current = false;
        });
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [defaultOurTeamId, defaultOppTeamId, fetchTeamIfNeeded, teamsIndex.teams]);

  const schedule = useMemo(() => {
    const fpTeam = ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id;
    const spTeam = ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id;
    return build20TurnSchedule(fpTeam, spTeam);
  }, [ourIsFirstPick, ourTeam.team_id, oppTeam.team_id]);

  const handleSwapTeams = () => {
    ++matchupEpochRef.current;
    const prevOur = ourTeamId;
    const prevOpp = oppTeamId;
    const prevOurName = ourTeam.team_name;
    const prevOppName = oppTeam.team_name;
    const prevOurOv = ourRoleOverrides;
    const prevOppOv = oppRoleOverrides;
    if (actions.some(Boolean)) {
      // Preserve every locked pick & ban with the exact team that drafted it (swap perspective cleanly!)
      setOurMapSide((s) => (s === "blue" ? "red" : "blue"));
      setOurIsFirstPick((fp) => !fp);
      setOurRoleOverrides(prevOppOv);
      setOppRoleOverrides(prevOurOv);
    } else {
      setOurRoleOverrides({});
      setOppRoleOverrides({});
    }
    setOurTeamId(prevOpp);
    setOppTeamId(prevOur);
    setSeriesScore((prev) => ({ our: prev.opp, opp: prev.our }));
    setLastGameWinner((prev) => (prev === "us" ? "opp" : prev === "opp" ? "us" : null));
    setActiveReplayGame(null);
    setActiveBlueprint(null);
    persistMatchupUrlAndStorage(prevOpp, prevOur);
    toast.success(
      `Swapped matchup: ${prevOppName} vs ${prevOurName}`,
      { id: "matchup-change", duration: 1800 }
    );
  };

  const handleCompleteGame = (
    ourWon: boolean,
    nextConfig?: { nextMapSide?: MapSide; nextIsFirstPick?: boolean }
  ) => {
    const maxGames = liveSeriesFormat === "bo1" ? 1 : liveSeriesFormat === "bo3" ? 3 : 5;
    const winsToClinch = liveSeriesFormat === "bo1" ? 1 : liveSeriesFormat === "bo3" ? 2 : 3;
    const alreadyOver =
      seriesScore.our >= winsToClinch || seriesScore.opp >= winsToClinch;
    if (alreadyOver) {
      toast.info(t(locale, "series_complete_badge"));
      return;
    }
    const newBurns: FearlessBurnRecord[] = [];
    const nextPriorBans: Record<string, string[]> = {
      [ourTeam.team_id]: [...(priorSeriesBans[ourTeam.team_id] ?? [])],
      [oppTeam.team_id]: [...(priorSeriesBans[oppTeam.team_id] ?? [])],
    };

    const nextOurWins = seriesScore.our + (ourWon ? 1 : 0);
    const nextOppWins = seriesScore.opp + (ourWon ? 0 : 1);
    const seriesClinched =
      nextOurWins >= winsToClinch ||
      nextOppWins >= winsToClinch ||
      gameNumber >= maxGames;
    const nextGameNum = Math.min(maxGames, gameNumber + 1);
    const completedOurPicks = schedule
      .map((s, idx) => (s.type === "pick" && s.teamId === ourTeam.team_id ? actions[idx] : ""))
      .filter(Boolean);
    const completedOppPicks = schedule
      .map((s, idx) => (s.type === "pick" && s.teamId === oppTeam.team_id ? actions[idx] : ""))
      .filter(Boolean);
    const ourRoleMap: Partial<Record<Role, string>> = {};
    const ourChampToRole = new Map<string, Role>();
    for (const r of resolveTeamRolesAndFlex(
      completedOurPicks,
      model,
      ourTeam,
      effectiveOurLineup,
      locale,
      ourRoleOverrides
    ).resolvedPicks) {
      ourRoleMap[r.primaryRole] = r.champion;
      ourChampToRole.set(r.champion, r.primaryRole);
    }
    const oppRoleMap: Partial<Record<Role, string>> = {};
    const oppChampToRole = new Map<string, Role>();
    for (const r of resolveTeamRolesAndFlex(
      completedOppPicks,
      model,
      oppTeam,
      oppLineup,
      locale,
      oppRoleOverrides
    ).resolvedPicks) {
      oppRoleMap[r.primaryRole] = r.champion;
      oppChampToRole.set(r.champion, r.primaryRole);
    }

    schedule.forEach((slot, idx) => {
      const ch = actions[idx];
      if (!ch) return;
      if (slot.type === "pick") {
        const resolvedRole =
          slot.teamId === ourTeam.team_id ? ourChampToRole.get(ch) : oppChampToRole.get(ch);
        newBurns.push({ champion: ch, gameNumber, teamId: slot.teamId, role: resolvedRole });
      } else if (slot.type === "ban") {
        const arr = nextPriorBans[slot.teamId] ?? [];
        if (!arr.includes(ch)) arr.push(ch);
        nextPriorBans[slot.teamId] = arr;
      }
    });
    const newlyBurnedSet = new Set(newBurns.map((b) => b.champion));
    const syncPlanList = (list: Bo5GamePlan[]): Bo5GamePlan[] =>
      list.map((gp) => {
        if (gp.gameNumber === gameNumber) {
          return {
            ...gp,
            ourPicks: { ...gp.ourPicks, ...ourRoleMap },
            oppExpected: { ...gp.oppExpected, ...oppRoleMap },
          };
        }
        if (gp.gameNumber > gameNumber) {
          const cleanedOur: Partial<Record<Role, string>> = {};
          const cleanedOpp: Partial<Record<Role, string>> = {};
          for (const [r, ch] of Object.entries(gp.ourPicks) as Array<[Role, string | undefined]>) {
            if (ch && !newlyBurnedSet.has(ch)) cleanedOur[r] = ch;
          }
          for (const [r, ch] of Object.entries(gp.oppExpected) as Array<[Role, string | undefined]>) {
            if (ch && !newlyBurnedSet.has(ch)) cleanedOpp[r] = ch;
          }
          return { ...gp, ourPicks: cleanedOur, oppExpected: cleanedOpp };
        }
        return gp;
      });

    // Strictly isolate Bo3 vs Bo5 plan mutations to the active live series format
    let syncedActivePlans: Bo5GamePlan[];
    if (liveSeriesFormat === "bo3") {
      syncedActivePlans = gameNumber <= 3 ? syncPlanList(bo3Plans) : bo3Plans;
      if (gameNumber <= 3) {
        bo3UserEditedRef.current = true;
        setBo3Plans(syncedActivePlans);
        setBo3FillStrategy(null);
      }
    } else {
      syncedActivePlans = syncPlanList(bo5Plans);
      bo5UserEditedRef.current = true;
      setBo5Plans(syncedActivePlans);
      setBo5FillStrategy(null);
    }

    setSeriesScore({ our: nextOurWins, opp: nextOppWins });
    setLastGameWinner(ourWon ? "us" : "opp");

    if (seriesClinched) {
      // Keep the final game's completed draft & Post-Draft Verdict visible on screen
      const winnerName = nextOurWins >= nextOppWins ? ourTeam.team_name : oppTeam.team_name;
      toast.success(
        `${liveSeriesFormat.toUpperCase()} Series Complete — ${winnerName} wins ${nextOurWins}–${nextOppWins}!`,
        { duration: 4000 }
      );
      return;
    }

    setBurnedFearless((prev) => [...prev, ...newBurns]);
    setPriorSeriesBans(nextPriorBans);
    setGameNumber(nextGameNum);
    setActions(Array(20).fill(""));
    setOurRoleOverrides({});
    setOppRoleOverrides({});
    setActiveReplayGame(null);
    // Advance Blueprint cleanly from the matching Bo3 or Bo5 plan (never pull Bo5 picks into a Bo3 series!)
    if (activeBlueprint) {
      const nextPlanPicks = syncedActivePlans[nextGameNum - 1]?.ourPicks;
      const hasAnyNextPick = Boolean(nextPlanPicks && Object.values(nextPlanPicks).some(Boolean));
      setActiveBlueprint(hasAnyNextPick && nextPlanPicks ? nextPlanPicks : null);
    }
    if (nextConfig?.nextMapSide) {
      setOurMapSide(nextConfig.nextMapSide);
    } else if (!ourWon) {
      setOurMapSide("blue");
    }
    if (nextConfig?.nextIsFirstPick !== undefined) {
      setOurIsFirstPick(nextConfig.nextIsFirstPick);
    }
    toast.success(
      `Game ${gameNumber} locked (${nextOurWins}–${nextOppWins} · ${newBurns.length} picks added to Hard Fearless Vault) → Game ${nextGameNum}/${maxGames}.`
    );
  };

  const handleResetGame = useCallback(() => {
    const snapshot = actions.slice();
    const prevReplay = activeReplayGame;
    const hadAny = snapshot.some(Boolean);
    const capturedCtx = `${ourTeamIdRef.current}:${oppTeamIdRef.current}:${gameNumberRef.current}`;
    setActions(Array(20).fill(""));
    setDraftUndoStack([]);
    setDraftRedoStack([]);
    setOurRoleOverrides({});
    setOppRoleOverrides({});
    setActiveReplayGame(null);
    if (hadAny) {
      toast.info(`Game ${gameNumber} draft reset`, {
        id: "draft-reset",
        duration: 7000,
        action: {
          label: t(locale, "undo_btn"),
          onClick: () => {
            const curCtx = `${ourTeamIdRef.current}:${oppTeamIdRef.current}:${gameNumberRef.current}`;
            if (curCtx !== capturedCtx) return;
            setActions(snapshot);
            if (prevReplay) setActiveReplayGame(prevReplay);
          },
        },
      });
    } else {
      toast.info(`Game ${gameNumber} draft is already empty`, {
        id: "draft-reset",
        duration: 1800,
      });
    }
  }, [actions, activeReplayGame, gameNumber, locale]);

  const handleResetSeries = useCallback(() => {
    setActions(Array(20).fill(""));
    setDraftUndoStack([]);
    setDraftRedoStack([]);
    setDraftBranches({});
    setDraftBranchNames({ A: "", B: "", C: "" });
    setOurRoleOverrides({});
    setOppRoleOverrides({});
    setBurnedFearless([]);
    setPriorSeriesBans({});
    setSeriesScore({ our: 0, opp: 0 });
    setLastGameWinner(null);
    setGameNumber(1);
    setOurMapSide("blue");
    setOurIsFirstPick(true);
    setActiveReplayGame(null);
    setActiveBlueprint(null);
    toast.info("Series reset to Game 1 (Hard Fearless Vault cleared)", {
      id: "series-reset",
      duration: 2400,
    });
  }, []);

  const handleChangeLiveSeriesFormat = useCallback(
    (nextFmt: MatchFormat) => {
      if (nextFmt === liveSeriesFormat) return;
      setLiveSeriesFormat(nextFmt);
      if (nextFmt === "bo3" || nextFmt === "bo5") {
        setActiveBlueprintFormat(nextFmt);
      }
      const nextGameNum =
        nextFmt === "bo1"
          ? 1
          : nextFmt === "bo3"
            ? Math.min(3, gameNumber)
            : gameNumber;
      if (nextGameNum !== gameNumber) {
        setGameNumber(nextGameNum);
      }
      if (nextFmt === "bo1") {
        // Bo1 is a single stage game with zero Fearless carryover and fresh 0-0 score
        setBurnedFearless([]);
        setPriorSeriesBans({});
        setSeriesScore({ our: 0, opp: 0 });
        setLastGameWinner(null);
      } else if (nextFmt === "bo3") {
        // Prune any burns from >= clamped game and reset already-clinched Bo5 scores (>=2 wins)
        setBurnedFearless((prev) => prev.filter((b) => b.gameNumber < nextGameNum));
        setSeriesScore((prev) =>
          prev.our >= 2 || prev.opp >= 2
            ? { our: Math.min(1, prev.our), opp: Math.min(1, prev.opp) }
            : prev
        );
      }
      if (activeBlueprint) {
        const targetPlans = nextFmt === "bo3" ? bo3Plans : bo5Plans;
        const gIdx =
          nextFmt === "bo1"
            ? 0
            : Math.min(targetPlans.length - 1, Math.max(0, nextGameNum - 1));
        const nextPicks = targetPlans[gIdx]?.ourPicks;
        if (nextPicks && Object.values(nextPicks).some(Boolean)) {
          setActiveBlueprint(nextPicks);
        }
      }
      toast.info(
        nextFmt === "bo1"
          ? "Match format switched to Best-of-1 (single stage game, no Fearless carryover)"
          : nextFmt === "bo3"
            ? "Match format switched to Best-of-3 Hard Fearless (first to 2 wins)"
            : "Match format switched to Best-of-5 Hard Fearless (first to 3 wins)",
        { id: "live-series-format", duration: 1800 }
      );
    },
    [liveSeriesFormat, gameNumber, activeBlueprint, bo3Plans, bo5Plans]
  );

  const capturePreReplaySnapshot = useCallback(() => {
    if (activeReplayGame || preReplaySnapshotRef.current) return;
    preReplaySnapshotRef.current = {
      ourTeamId,
      oppTeamId,
      gameNumber,
      liveSeriesFormat,
      seriesScore: { ...seriesScore },
      lastGameWinner,
      ourMapSide,
      ourIsFirstPick,
      actions: actions.slice(),
      burnedFearless: burnedFearless.slice(),
      priorSeriesBans: Object.fromEntries(
        Object.entries(priorSeriesBans).map(([k, v]) => [k, v.slice()])
      ),
      activeBlueprint: activeBlueprint ? { ...activeBlueprint } : null,
      activeBlueprintFormat,
      autoOpponent,
      ourRoleOverrides: { ...ourRoleOverrides },
      oppRoleOverrides: { ...oppRoleOverrides },
    };
  }, [
    activeReplayGame,
    ourTeamId,
    oppTeamId,
    gameNumber,
    liveSeriesFormat,
    seriesScore,
    lastGameWinner,
    ourMapSide,
    ourIsFirstPick,
    actions,
    burnedFearless,
    priorSeriesBans,
    activeBlueprint,
    activeBlueprintFormat,
    autoOpponent,
    ourRoleOverrides,
    oppRoleOverrides,
  ]);

  const handleCloseReplay = useCallback(() => {
    setActiveReplayGame(null);
    setReplayAuditOpen(false);
    const snap = preReplaySnapshotRef.current;
    if (!snap) return;
    preReplaySnapshotRef.current = null;
    setOurTeamId(snap.ourTeamId);
    setOppTeamId(snap.oppTeamId);
    setGameNumber(snap.gameNumber);
    setLiveSeriesFormat(snap.liveSeriesFormat);
    setSeriesScore(snap.seriesScore);
    setLastGameWinner(snap.lastGameWinner);
    setOurMapSide(snap.ourMapSide);
    setOurIsFirstPick(snap.ourIsFirstPick);
    setActions(snap.actions);
    setBurnedFearless(snap.burnedFearless);
    setPriorSeriesBans(snap.priorSeriesBans);
    setActiveBlueprint(snap.activeBlueprint);
    setActiveBlueprintFormat(snap.activeBlueprintFormat);
    setAutoOpponent(snap.autoOpponent);
    setOurRoleOverrides(snap.ourRoleOverrides);
    setOppRoleOverrides(snap.oppRoleOverrides);
    persistMatchupUrlAndStorage(snap.ourTeamId, snap.oppTeamId, "draft");
  }, [persistMatchupUrlAndStorage]);

  const handleLoadShowcaseGame = async (
    series: ShowcaseSeries,
    gameIdx: number,
    openAudit = false
  ) => {
    const gm = series.games[gameIdx];
    if (!gm) return;
    capturePreReplaySnapshot();
    const reqEpoch = ++matchupEpochRef.current;
    const [loadedT1, loadedT2] = await Promise.all([
      fetchTeamIfNeeded(series.team1_id),
      fetchTeamIfNeeded(series.team2_id),
    ]);
    if (reqEpoch !== matchupEpochRef.current || !loadedT1 || !loadedT2) return;
    const c9IsT1 = series.team1_id === "47351";
    const ourId = c9IsT1 ? series.team1_id : series.team2_id;
    const oppId = c9IsT1 ? series.team2_id : series.team1_id;
    setOurTeamId(ourId);
    setOppTeamId(oppId);
    setGameNumber(gm.game_number);
    setOurMapSide(ourId === series.team1_id ? gm.team1_side : gm.team2_side);
    setOurIsFirstPick(gm.first_pick_team_id === ourId);

    const priorBurns: FearlessBurnRecord[] = [];
    const priorBans: Record<string, string[]> = { [ourId]: [], [oppId]: [] };
    let priorOurWins = 0;
    let priorOppWins = 0;
    let totalT1Wins = 0;
    let totalT2Wins = 0;
    for (const sg of series.games) {
      if (sg.winner_team_id === series.team1_id) totalT1Wins++;
      else if (sg.winner_team_id === series.team2_id) totalT2Wins++;
    }
    for (let gi = 0; gi < gameIdx; gi++) {
      const prevG = series.games[gi];
      if (prevG.winner_team_id === ourId) priorOurWins += 1;
      else if (prevG.winner_team_id === oppId) priorOppWins += 1;
      for (const da of prevG.draft_actions) {
        if (da.type === "pick") {
          priorBurns.push({ champion: da.champion, gameNumber: prevG.game_number, teamId: da.team_id });
        } else if (da.type === "ban") {
          priorBans[da.team_id] = Array.from(new Set([...(priorBans[da.team_id] ?? []), da.champion]));
        }
      }
    }
    setBurnedFearless(priorBurns);
    setPriorSeriesBans(priorBans);
    setLiveSeriesFormat(
      series.games.length > 3 || Math.max(totalT1Wins, totalT2Wins) >= 3 ? "bo5" : "bo3"
    );
    setSeriesScore({ our: priorOurWins, opp: priorOppWins });
    setLastGameWinner(
      gameIdx > 0
        ? series.games[gameIdx - 1]?.winner_team_id === ourId
          ? "us"
          : "opp"
        : null
    );
    setActiveBlueprint(null);
    setAutoOpponent(false);
    setDraftBranches({});
    setDraftBranchNames({ A: "", B: "", C: "" });
    setReplayAuditOpen(openAudit);
    setActiveReplayGame({ series, gameIdx });

    const padded = Array(20).fill("");
    gm.draft_actions.slice(0, openAudit ? 20 : 12).forEach((da, idx) => {
      padded[idx] = da.champion;
    });
    setActions(padded);
    navigateWorkspace("draft", { our: ourId, opp: oppId });
    toast.success(
      openAudit
        ? `${series.score_summary} · Game ${gm.game_number} loaded with 20-Turn AI Audit`
        : `${series.score_summary} · Game ${gm.game_number} loaded (20-Turn Replay Scrubber active)`
    );
  };

  const handleSimulateFilmMatch = async (match: HydratedFilmMatch, focusTeamId?: string) => {
    capturePreReplaySnapshot();
    const reqEpoch = ++matchupEpochRef.current;
    const [loadedT1, loadedT2] = await Promise.all([
      fetchTeamIfNeeded(match.team1Id),
      fetchTeamIfNeeded(match.team2Id),
    ]);
    if (reqEpoch !== matchupEpochRef.current || !loadedT1 || !loadedT2) return;
    const ourId =
      focusTeamId && (focusTeamId === match.team1Id || focusTeamId === match.team2Id)
        ? focusTeamId
        : match.team1Id;
    const oppId = ourId === match.team1Id ? match.team2Id : match.team1Id;
    setOurTeamId(ourId);
    setOppTeamId(oppId);
    setGameNumber(match.gameNumber);
    setOurMapSide(ourId === match.team1Id ? match.team1Side : match.team2Side);
    setOurIsFirstPick(match.firstPickTeamId === ourId);

    const seriesGamesUpToCurrent = filmMatches
      .filter((m) => m.seriesId === match.seriesId && m.gameNumber <= match.gameNumber)
      .sort((a, b) => a.gameNumber - b.gameNumber);
    const orderedGames =
      seriesGamesUpToCurrent.length > 0 &&
      seriesGamesUpToCurrent.some((g) => g.gameId === match.gameId)
        ? seriesGamesUpToCurrent
        : [match];

    const priorBurns: FearlessBurnRecord[] = [];
    const priorBans: Record<string, string[]> = { [ourId]: [], [oppId]: [] };
    let priorOurWins = 0;
    let priorOppWins = 0;
    for (const prevM of orderedGames) {
      if (prevM.gameNumber >= match.gameNumber) continue;
      if (prevM.winnerTeamId === ourId) priorOurWins += 1;
      else if (prevM.winnerTeamId === oppId) priorOppWins += 1;
      for (const da of prevM.draftActions) {
        if (da.type === "pick") {
          priorBurns.push({
            champion: da.champion,
            gameNumber: prevM.gameNumber,
            teamId: da.teamId,
          });
        } else if (da.type === "ban") {
          priorBans[da.teamId] = Array.from(
            new Set([...(priorBans[da.teamId] ?? []), da.champion])
          );
        }
      }
    }

    setBurnedFearless(priorBurns);
    setPriorSeriesBans(priorBans);
    setLiveSeriesFormat(match.gameNumber > 3 || orderedGames.length > 3 ? "bo5" : "bo3");
    setSeriesScore({ our: priorOurWins, opp: priorOppWins });
    setLastGameWinner(null);
    setActiveBlueprint(null);
    setAutoOpponent(false);
    setOurRoleOverrides({});
    setOppRoleOverrides({});

    const syntheticSeries: ShowcaseSeries = {
      series_id: match.seriesId,
      event: match.event,
      stage: "",
      date: match.date,
      patch: match.patch,
      team1_id: match.team1Id,
      team1_name: match.team1Name,
      team1_coach: match.team1Coach,
      team2_id: match.team2Id,
      team2_name: match.team2Name,
      team2_coach: match.team2Coach,
      score_summary: `${match.team1Name} vs ${match.team2Name}`,
      games: orderedGames.map((gm) => ({
        game_id: gm.gameId,
        game_number: gm.gameNumber,
        patch: gm.patch,
        duration_sec: gm.durationSec,
        winner_team_id: gm.winnerTeamId,
        first_pick_team_id: gm.firstPickTeamId,
        team1_side: gm.team1Side,
        team2_side: gm.team2Side,
        team1_gd14: gm.team1Gd14,
        draft_actions: gm.draftActions.map((d) => ({
          seq: d.seq,
          type: d.type,
          team_id: d.teamId,
          champion: d.champion,
        })),
        lineups: [
          ...gm.team1Roster.map((p) => ({
            team_id: gm.team1Id,
            player_id: p.playerId,
            player_name: p.playerName,
            role: p.role,
            champion: p.champion,
          })),
          ...gm.team2Roster.map((p) => ({
            team_id: gm.team2Id,
            player_id: p.playerId,
            player_name: p.playerName,
            role: p.role,
            champion: p.champion,
          })),
        ],
      })),
    };

    const targetGameIdx = Math.max(
      0,
      orderedGames.findIndex((g) => g.gameId === match.gameId)
    );
    setActiveReplayGame({ series: syntheticSeries, gameIdx: targetGameIdx });
    const padded = Array(20).fill("");
    match.draftActions.slice(0, 12).forEach((da, idx) => {
      padded[idx] = da.champion;
    });
    setActions(padded);
    navigateWorkspace("draft", { our: ourId, opp: oppId });
    toast.success(
      `Loaded ${match.team1Name} vs ${match.team2Name} (Game ${match.gameNumber}) in Live Draft${priorBurns.length > 0 ? ` (${priorBurns.length} Hard Fearless locked)` : ""}.`
    );
  };

  const handleLaunchFromPlanner = (
    targetGameNum: number,
    priorBurns: Array<{ champion: string; gameNumber: number; teamId: string }>,
    plannedOurPicks?: Partial<Record<Role, string>>,
    selection?: { ourMapSide: MapSide; ourIsFirstPick: boolean }
  ) => {
    const launchedFmt: MatchFormat = workspace === "bo3" ? "bo3" : liveSeriesFormat;
    const maxGamesForFmt = launchedFmt === "bo1" ? 1 : launchedFmt === "bo3" ? 3 : 5;
    const clampedGameNum = Math.max(1, Math.min(maxGamesForFmt, targetGameNum));
    const safePriorBurns =
      launchedFmt === "bo1" ? [] : priorBurns.filter((b) => b.gameNumber < clampedGameNum);
    setGameNumber(clampedGameNum);
    if (selection) {
      setOurMapSide(selection.ourMapSide);
      setOurIsFirstPick(selection.ourIsFirstPick);
    }
    setBurnedFearless(safePriorBurns);
    setPriorSeriesBans({});
    setActions(Array(20).fill(""));
    setOurRoleOverrides({});
    setOppRoleOverrides({});
    setActiveReplayGame(null);
    setActiveBlueprint(plannedOurPicks ?? null);
    setActiveBlueprintFormat(launchedFmt === "bo3" ? "bo3" : "bo5");
    setLiveSeriesFormat(launchedFmt);
    // Exact mathematically forced decider score when jumping straight to Silver Scrapes (Bo3 G3 = 1-1, Bo5 G5 = 2-2)
    if (launchedFmt === "bo3" && clampedGameNum === 3) {
      setSeriesScore({ our: 1, opp: 1 });
    } else if (launchedFmt === "bo5" && clampedGameNum === 5) {
      setSeriesScore({ our: 2, opp: 2 });
    } else {
      setSeriesScore({ our: 0, opp: 0 });
    }
    setLastGameWinner(null);
    navigateWorkspace("draft");
    const selLabel = selection
      ? `${selection.ourMapSide === "blue" ? "Blue" : "Red"} + ${selection.ourIsFirstPick ? "FP" : "SP"} · `
      : "";
    toast.success(
      `Launched Game ${clampedGameNum} in Live Draft (${selLabel}${safePriorBurns.length} prior champions burned).`
    );
  };

  /**
   * 1-click Live Draft demo shortcut: burns the 20 planned Game 1–2 champions for the current matchup
   * into the Hard Fearless Vault and drops the coach right onto Game 3 Turn 1/20 (1–1 tied).
   */
  const handleTryGame3Fearless = useCallback(() => {
    const targetFmt: "bo3" | "bo5" = liveSeriesFormat === "bo3" ? "bo3" : "bo5";
    const activePlans = targetFmt === "bo3" ? bo3Plans : bo5Plans;
    const collectG12Burns = (sourcePlans: Bo5GamePlan[]): FearlessBurnRecord[] => {
      const seen = new Set<string>();
      const out: FearlessBurnRecord[] = [];
      for (const gp of sourcePlans) {
        if (gp.gameNumber >= 3) continue;
        for (const r of ROLES) {
          const ourCh = gp.ourPicks[r];
          if (ourCh && !seen.has(ourCh)) {
            seen.add(ourCh);
            out.push({
              champion: ourCh,
              gameNumber: gp.gameNumber,
              teamId: ourTeam.team_id,
              role: r,
            });
          }
          const oppCh = gp.oppExpected[r];
          if (oppCh && !seen.has(oppCh)) {
            seen.add(oppCh);
            out.push({
              champion: oppCh,
              gameNumber: gp.gameNumber,
              teamId: oppTeam.team_id,
              role: r,
            });
          }
        }
      }
      return out;
    };
    let sourcePlans = activePlans;
    let priorBurns = collectG12Burns(sourcePlans);
    // If coach cleared Plan earlier, auto-seed a fresh comfort_first G1-G2 set strictly for G3 burns
    if (priorBurns.length < 20) {
      sourcePlans = autoFillBo5Series(
        "comfort_first",
        ourTeam,
        oppTeam,
        model,
        effectiveOurLineup,
        oppLineup,
        targetFmt
      );
      priorBurns = collectG12Burns(sourcePlans);
    }
    const g3Plan = sourcePlans[2];
    setLiveSeriesFormat(targetFmt);
    setActiveBlueprintFormat(targetFmt);
    setGameNumber(3);
    setSeriesScore({ our: 1, opp: 1 });
    setLastGameWinner(null);
    setBurnedFearless(priorBurns);
    setPriorSeriesBans({});
    setActions(Array(20).fill(""));
    setDraftUndoStack([]);
    setDraftRedoStack([]);
    setOurRoleOverrides({});
    setOppRoleOverrides({});
    setActiveReplayGame(null);
    if (g3Plan) {
      setOurMapSide(g3Plan.ourMapSide ?? "blue");
      setOurIsFirstPick(g3Plan.ourIsFirstPick ?? true);
      const hasAnyG3Pick = Object.values(g3Plan.ourPicks).some(Boolean);
      setActiveBlueprint(hasAnyG3Pick ? g3Plan.ourPicks : null);
    }
    toast.success(
      `Game 3 Hard Fearless loaded (${priorBurns.length} champs burned from G1–G2 · 1–1 tied)`,
      {
        id: "try-g3-fearless",
        duration: 5000,
        action: {
          label: "Reset → G1",
          onClick: () => handleResetSeries(),
        },
      }
    );
  }, [
    liveSeriesFormat,
    bo3Plans,
    bo5Plans,
    ourTeam,
    oppTeam,
    model,
    effectiveOurLineup,
    oppLineup,
    handleResetSeries,
  ]);

  const handleShareLink = () => {
    try {
      const seriesPlansToEncode =
        workspace === "bo3" || (workspace === "plan" && liveSeriesFormat === "bo3")
          ? bo3Plans.slice(0, 3)
          : workspace === "plan"
            ? bo5Plans.slice(0, 5)
            : null;
      const bpPayload = seriesPlansToEncode
        ? seriesPlansToEncode.map((gp) => ({
            o: gp.ourPicks,
            e: gp.oppExpected,
            ...(gp.ourMapSide ? { ms: (gp.ourMapSide === "red" ? "r" : "b") as "b" | "r" } : {}),
            ...(gp.ourIsFirstPick !== undefined
              ? { fp: (gp.ourIsFirstPick ? 1 : 0) as 0 | 1 }
              : {}),
          }))
        : undefined;
      const activeSeriesStrategy =
        workspace === "bo3" || (workspace === "plan" && liveSeriesFormat === "bo3")
          ? bo3FillStrategy
          : workspace === "plan"
            ? bo5FillStrategy
            : null;
      const encoded = encodeScenarioToQuery({
        our: ourTeam.team_id,
        opp: oppTeam.team_id,
        g: gameNumber,
        side: ourMapSide,
        fp: ourIsFirstPick ? 1 : 0,
        acts: actions,
        burn: burnedFearless,
        cw: comfortSlider,
        ...(bpPayload ? { bp: bpPayload } : {}),
        ...(bpPayload && activeSeriesStrategy ? { st: activeSeriesStrategy } : {}),
      });
      const wsParam = workspace !== "prep" ? `ws=${workspace}&` : "";
      const url = `${window.location.origin}${window.location.pathname}?${wsParam}s=${encoded}`;
      try {
        window.history.replaceState(
          { drift: true, ws: workspace, our: ourTeam.team_id, opp: oppTeam.team_id },
          "",
          `?${wsParam}s=${encoded}`
        );
      } catch {
        // Ignore history restrictions in sandboxed iframes
      }
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(url)
          .then(() => toast.success(t(locale, "copied"), { id: "share-link", duration: 2200 }))
          .catch(() =>
            toast.info("Scenario link updated in address bar — copy from URL.", {
              id: "share-link",
              duration: 3000,
            })
          );
      } else {
        toast.info("Scenario link updated in address bar — copy from URL.", {
          id: "share-link",
          duration: 3000,
        });
      }
    } catch {
      toast.error("Could not generate share link.", { id: "share-link", duration: 2600 });
    }
  };

  // Compute Print Stage Sheet Props LAZILY only when Stage Whiteboard or Print is active
  // (eliminates 2x ML recommendation execution on every interactive draft click!)
  const stageSheetData = useMemo(() => {
    if (!whiteboardOpen && !printReady) return null;
    const ourP: string[] = [];
    const oppP: string[] = [];
    const ourB: string[] = [];
    const oppB: string[] = [];
    const used = new Set<string>(burnedFearless.map((b) => b.champion));
    schedule.forEach((slot, idx) => {
      const ch = actions[idx];
      if (!ch) return;
      used.add(ch);
      if (slot.teamId === ourTeam.team_id) {
        if (slot.type === "pick") ourP.push(ch);
        else ourB.push(ch);
      } else {
        if (slot.type === "pick") oppP.push(ch);
        else oppB.push(ch);
      }
    });
    const nextIdx = actions.findIndex((a) => !a);
    const activeIdxSafe = nextIdx === -1 ? 19 : nextIdx;
    const isComplete = nextIdx === -1 && actions.filter(Boolean).length >= 20;
    const activeSlot = schedule[activeIdxSafe];
    const isOurAct = activeSlot.teamId === ourTeam.team_id;
    const burnedSet =
      liveSeriesFormat === "bo1"
        ? new Set<string>()
        : new Set(burnedFearless.map((b) => b.champion));
    const ourRoleRes = resolveTeamRolesAndFlex(ourP, model, ourTeam, effectiveOurLineup, locale, ourRoleOverrides);
    const oppRoleRes = resolveTeamRolesAndFlex(oppP, model, oppTeam, oppLineup, locale, oppRoleOverrides);
    const ourOpen = ourRoleRes.openRoleProbs;
    const oppOpen = oppRoleRes.openRoleProbs;
    const oppScrimList = getTeamScrimIntel(scrimIntel, oppTeam.team_id);
    const nextOppSlot =
      !isOurAct && !isComplete
        ? activeSlot
        : schedule.slice(activeIdxSafe + 1).find((s) => s.teamId === oppTeam.team_id);
    const nextOppPickSlot = schedule
      .slice(activeIdxSafe + 1)
      .find((s) => s.teamId === oppTeam.team_id && s.type === "pick");

    const heroPipeline = computeCockpitHeroPipeline({
      slot: activeSlot,
      isDraftComplete: isComplete,
      isOurTurn: isOurAct,
      ourTeam,
      oppTeam,
      ourLineup: effectiveOurLineup,
      oppLineup,
      ourPicks: ourP,
      oppPicks: oppP,
      ourBans: ourB,
      oppBans: oppB,
      ourResolved: ourRoleRes.resolvedPicks,
      oppResolved: oppRoleRes.resolvedPicks,
      ourOpenRoleProbs: ourOpen,
      oppOpenRoleProbs: oppOpen,
      ourRoleOverrides,
      oppRoleOverrides,
      priorSeriesBansByOur: new Set(priorSeriesBans[ourTeam.team_id] ?? []),
      priorSeriesBansByOpp: new Set(priorSeriesBans[oppTeam.team_id] ?? []),
      burnedSet,
      unavailable: used,
      comfortSlider,
      gameNumber,
      seriesFormat: liveSeriesFormat === "bo1" ? "bo3" : liveSeriesFormat,
      ourMapSide,
      ourIsFirstPick,
      nextOppSlot,
      nextOppPickSlot,
      oppScrimIntel: oppScrimList,
      coachFocus: draftCoachFocus,
      activeBlueprint,
      activeBlueprintFormat,
      aiRankMode: draftAiRankMode,
      model,
      locale,
      displayLimit: 6,
    });
    const suggestions = heroPipeline.activeHeroSuggestions.slice(0, 3);
    const duoThreats = detectDuoLockThreats(
      schedule,
      nextIdx === -1 ? 19 : nextIdx,
      oppTeam.team_id,
      oppLineup,
      oppOpen,
      used,
      model,
      locale
    );
    const fsAdvice = advise2026FirstSelection({
      gameNumber,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      burnedFearless: burnedSet,
      model,
      empirical2026: teamsIndex.empirical_2026_first_selection,
      locale,
    });
    const rofsSelector: "us" | "opp" =
      gameNumber === 1 ? "us" : lastGameWinner === "us" ? "opp" : "us";
    const rofsMinimax = solve2026RoFsMinimax({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      gameNumber,
      selector: rofsSelector,
      burnedFearless: burnedSet,
      model,
      locale,
    });
    const macroRead = computeLiveMacroPlanRead({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourPicks: ourP,
      oppPicks: oppP,
      oppMapSide: ourMapSide === "blue" ? "red" : "blue",
      model,
      locale,
    });
    const draftEdge = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      ourPicks: ourP,
      oppPicks: oppP,
      ourRoleOverrides,
      oppRoleOverrides,
      burnedFearless: burnedSet,
      comfortSlider,
      model,
      locale,
      gameNumber,
    });

    const winCondition = computeCompWinCondition({
      ourPicks: ourP,
      oppPicks: oppP,
      ourTeam,
      oppTeam,
      ourResolved: ourRoleRes.resolvedPicks,
      oppResolved: oppRoleRes.resolvedPicks,
      ourRoleOverrides,
      oppRoleOverrides,
      model,
      locale,
    });

    const autoStageRules = generateAutoStageRules({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      rofsMinimax,
      locale,
    });
    const customMatchupRules = stageRules.filter((r) => r.teamId === oppTeam.team_id);
    const seenRuleKeys = new Set<string>();
    const combinedStageRules: StageRule[] = [];
    for (const r of [...customMatchupRules, ...autoStageRules]) {
      const key = `${r.ifCondition.trim().toLowerCase()}=>${r.thenAction.trim().toLowerCase()}`;
      if (seenRuleKeys.has(key)) continue;
      seenRuleKeys.add(key);
      combinedStageRules.push(r);
      if (combinedStageRules.length >= 3) break;
    }

    return {
      ourP,
      oppP,
      ourB,
      oppB,
      activeSlot,
      isOurAct,
      suggestions,
      duoThreats,
      rofsMinimax,
      fsAdvice,
      macroBullets: macroRead.bullets,
      draftEdge,
      winCondition,
      combinedStageRules,
    };
  }, [
    schedule,
    actions,
    burnedFearless,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    comfortSlider,
    model,
    locale,
    gameNumber,
    liveSeriesFormat,
    activeBlueprint,
    activeBlueprintFormat,
    draftCoachFocus,
    draftAiRankMode,
    ourRoleOverrides,
    oppRoleOverrides,
    lastGameWinner,
    priorSeriesBans,
    ourMapSide,
    ourIsFirstPick,
    scrimIntel,
    stageRules,
    teamsIndex.empirical_2026_first_selection,
    whiteboardOpen,
    printReady,
  ]);

  const top5Pct = (
    validationReport.backtest_2026.next_action_prediction.draftedge_full.top5 * 100
  ).toFixed(2);
  const winLogLoss =
    validationReport.backtest_2026.outcome_draft_edge_model.draftedge_full_logloss.toFixed(4);
  const eloSideLogLoss =
    validationReport.backtest_2026.outcome_draft_edge_model.elo_plus_first_selection_logloss.toFixed(4);

  const stepNavItems = [
    ["prep", 1, "Prep", "Prep", FileText],
    ["plan", 2, "Plan", "Plan", Layers],
    ["practice", 3, "Practice", "Practice", Target],
    ["draft", 4, "Draft", "Draft", Swords],
  ] as const;

  const isDeepWorkspace =
    workspace === "pool" || workspace === "scouting" || workspace === "players";
  const isPrepHub = workspace === "prep" || isDeepWorkspace;

  // Full-stage Broadcast mode when inside Live Draft: arena claims 100% viewport width!
  const isFullStage = workspace === "draft";
  const isDark = theme === "dark";

  return (
    <MotionConfig reducedMotion="user">
      {/* Global Cloud9 Azure Top Loading Shimmer Bar */}
      {loadingTeamId && (
        <div className="fixed inset-x-0 top-0 z-50 h-[2.5px] overflow-hidden bg-[#0284C7]/20 print:hidden">
          <div className="loading-shimmer-bar h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-[#0284C7] to-transparent" />
        </div>
      )}

      <div
        className={`${
          isDark
            ? `obsidian-dark-scope ${isFullStage ? "broadcast-arena-canvas" : "editorial-canvas"} text-[#F4F6FB]`
            : `studio-light-scope ${isFullStage ? "broadcast-arena-canvas" : "editorial-canvas"} text-[#0B0F17]`
        } min-h-screen flex flex-col overflow-x-clip print:hidden`}
      >
        {/* ================= CLOUD9 EDITORIAL STUDIO TOP NAVIGATION BAR ================= */}
        <header className="editorial-header sticky top-0 z-50 backdrop-blur-md">
          <div className="mx-auto max-w-[1560px] px-2.5 sm:px-5 lg:px-6">
            <div className="flex h-14 items-center justify-between gap-2 sm:gap-3">
              {/* Left: Brand + Patch (2xl+) + Matchup Switcher + Global Bo1/Bo3/Bo5 Format Toggle */}
              <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateWorkspace("prep")}
                  className="tactical-btn flex items-center gap-1.5 sm:gap-2 shrink-0 text-left cursor-pointer group"
                >
                  <DRiftLogo
                    size={26}
                    className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:scale-105"
                  />
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-display text-[15px] sm:text-[17px] font-extrabold tracking-[-0.03em] leading-none ${
                        isDark ? "text-white" : "text-[#0B0F17]"
                      }`}
                    >
                      d-Rift
                    </span>
                    <span
                      title={`Latest official GRID pro match patch (${patchIntel.latest_patch})`}
                      className={`hidden 2xl:inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                        isDark
                          ? "bg-[#171D2C] border-white/[0.08] text-[#94A3B8]"
                          : "bg-[#F3F5F8] border-[#E4E7EC] text-[#667085]"
                      }`}
                    >
                      v{patchIntel.latest_patch}
                    </span>
                  </div>
                </button>

                {/* Compact Mobile/Tablet Matchup Switcher Pill (zero nav clipping on 390px!) */}
                <div
                  className={`flex lg:hidden items-center gap-0.5 rounded-lg border p-0.5 shrink-0 ${
                    isDark
                      ? "bg-[#111622] border-white/[0.12]"
                      : "bg-[#F3F5F8] border-[#E4E7EC]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setGlobalSwitcherSide("our")}
                    aria-label={`${getTeamTag(ourTeam.team_name)} — ${ourTeam.team_name} (Switch our team)`}
                    title={`Coaching (You): ${ourTeam.team_name} — Click to switch our team`}
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-1.5 py-1 border text-[10.5px] font-extrabold cursor-pointer ${
                      isDark
                        ? "bg-[#0284C7]/25 border-[#38BDF8]/40 text-white"
                        : "bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[#0284C7] shrink-0"
                    />
                    <span>{getTeamTag(ourTeam.team_name)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSwapTeams}
                    aria-label={`Swap — ${t(locale, "swap_teams")}`}
                    title={t(locale, "swap_teams")}
                    className={`tactical-btn inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md border px-1 py-1 cursor-pointer ${
                      isDark
                        ? "border-white/[0.12] bg-white/[0.06] text-[#CBD5E1] hover:border-[#38BDF8]/60 hover:text-[#7DD3FC]"
                        : "border-[#E4E7EC] bg-white text-[#475467] hover:border-[#0284C7] hover:text-[#0284C7]"
                    }`}
                  >
                    <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setGlobalSwitcherSide("opp")}
                    aria-label={`${getTeamTag(oppTeam.team_name)} — ${oppTeam.team_name} (Switch opponent)`}
                    title={`Opponent: ${oppTeam.team_name} — Click to switch opponent`}
                    className={`inline-flex min-h-[36px] items-center rounded-md px-1.5 py-1 border text-[10.5px] font-extrabold cursor-pointer ${
                      isDark
                        ? "bg-[#E11D48]/25 border-[#FB7185]/35 text-white"
                        : "bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]"
                    }`}
                  >
                    <span>{getTeamTag(oppTeam.team_name)}</span>
                  </button>
                </div>

                {/* Desktop Official-Logo Matchup Switcher Pill */}
                <div
                  className={`hidden lg:flex items-center gap-1 rounded-xl border p-0.5 ${
                    isDark
                      ? "bg-[#111622] border-white/[0.1]"
                      : "bg-[#F3F5F8] border-[#E4E7EC]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setGlobalSwitcherSide("our")}
                    aria-label={`${getTeamTag(ourTeam.team_name)} — ${ourTeam.team_name} (Switch our team)`}
                    title={`Coaching (You): ${ourTeam.team_name} — Click to switch our team`}
                    className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 border text-[11px] font-extrabold tracking-tight cursor-pointer ${
                      isDark
                        ? "bg-[#0284C7]/24 border-[#38BDF8]/40 text-white hover:bg-[#0284C7]/40"
                        : "bg-white border-[#BAE6FD] text-[#0B0F17] hover:border-[#0284C7] shadow-[0_1px_2px_rgba(11,15,23,0.04)]"
                    }`}
                  >
                    <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" bare />
                    <span
                      className={`rounded px-1 py-px font-mono text-[8.5px] font-extrabold uppercase tracking-wider leading-none ${
                        isDark
                          ? "bg-[#38BDF8]/25 text-[#BAE6FD]"
                          : "bg-[#E0F2FE] text-[#0369A1]"
                      }`}
                    >
                      YOU
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSwapTeams}
                    aria-label={`VS — ${t(locale, "swap_teams")}`}
                    title={`${t(locale, "swap_teams")} (${ourTeam.team_name} ⇄ ${oppTeam.team_name})`}
                    className={`tactical-btn group inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10px] font-bold cursor-pointer ${
                      isDark
                        ? "text-[#CBD5E1] hover:bg-white/[0.08] hover:text-[#38BDF8]"
                        : "text-[#475467] hover:bg-white hover:text-[#0284C7]"
                    }`}
                  >
                    <ArrowLeftRight
                      className={`h-3 w-3 transition-transform duration-200 group-hover:rotate-180 ${
                        isDark ? "text-[#38BDF8]" : "text-[#0284C7]"
                      }`}
                      aria-hidden="true"
                    />
                    <span className="tracking-wider">VS</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGlobalSwitcherSide("opp")}
                    aria-label={`${getTeamTag(oppTeam.team_name)} — ${oppTeam.team_name} (Switch opponent)`}
                    title={`Opponent: ${oppTeam.team_name} — Click to switch opponent`}
                    className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 border text-[11px] font-extrabold tracking-tight cursor-pointer ${
                      isDark
                        ? "bg-[#E11D48]/22 border-[#FB7185]/35 text-white hover:bg-[#E11D48]/38"
                        : "bg-white border-[#FECDD3] text-[#0B0F17] hover:border-[#E11D48] shadow-[0_1px_2px_rgba(11,15,23,0.04)]"
                    }`}
                  >
                    <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" bare />
                  </button>
                </div>

                {/* Global Series Format Switcher (Bo1 | Bo3 | Bo5) — drives Prep, Plan, Practice & Live Draft */}
                <div
                  role="group"
                  aria-label="Global match format"
                  data-testid="global-format-toggle"
                  className={`hidden lg:inline-flex items-center rounded-xl border p-0.5 font-mono text-[11px] font-bold ${
                    isDark
                      ? "bg-[#111622] border-white/[0.1]"
                      : "bg-[#F3F5F8] border-[#E4E7EC]"
                  }`}
                >
                  {(["bo1", "bo3", "bo5"] as const).map((fmt) => {
                    const active = liveSeriesFormat === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        aria-pressed={active}
                        data-testid={`global-fmt-${fmt}`}
                        onClick={() => handleChangeLiveSeriesFormat(fmt)}
                        className={`tactical-btn rounded-lg px-2 py-1 leading-none cursor-pointer ${
                          active
                            ? isDark
                              ? "bg-[#F4F6FB] text-[#05070B] shadow-xs"
                              : "bg-[#0B0F17] text-white shadow-xs"
                            : isDark
                              ? "text-[#94A3B8] hover:text-white"
                              : "text-[#475467] hover:text-[#0B0F17]"
                        }`}
                      >
                        {fmt === "bo1" ? "Bo1" : fmt === "bo3" ? "Bo3" : "Bo5"}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Center: 5 Crisp Single-Word Workflow Tabs (Prep · Plan · Practice · Draft · Proof) */}
              <nav
                aria-label="Primary workflow"
                className="hidden lg:flex h-14 shrink-0 items-stretch gap-1 xl:gap-2"
              >
                {stepNavItems.map(([id, , label]) => {
                  const active =
                    id === "prep"
                      ? isPrepHub
                      : id === "plan"
                        ? workspace === "plan" || workspace === "bo3"
                        : workspace === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`nav-tab-${id}`}
                      onClick={() => navigateWorkspace(id)}
                      className={`relative inline-flex items-center px-2.5 xl:px-3 text-[13px] transition-colors cursor-pointer ${
                        active
                          ? isDark
                            ? "text-white font-bold"
                            : "text-[#0B0F17] font-bold"
                          : isDark
                            ? "text-[#94A3B8] font-medium hover:text-[#E2E8F0]"
                            : "text-[#475467] font-medium hover:text-[#0B0F17]"
                      }`}
                    >
                      <span className="whitespace-nowrap">{label}</span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="editorial-nav-beam absolute inset-x-1.5 bottom-0 h-[2.5px] rounded-t-full"
                        />
                      )}
                    </button>
                  );
                })}

                <button
                  type="button"
                  data-testid="nav-tab-proof"
                  onClick={() => navigateWorkspace("proof")}
                  className={`relative inline-flex items-center gap-1.5 px-2.5 xl:px-3 text-[13px] transition-colors cursor-pointer ${
                    workspace === "proof"
                      ? isDark
                        ? "text-white font-bold"
                        : "text-[#0B0F17] font-bold"
                      : isDark
                        ? "text-[#94A3B8] font-medium hover:text-[#E2E8F0]"
                        : "text-[#475467] font-medium hover:text-[#0B0F17]"
                  }`}
                >
                  <ShieldCheck className={`h-3.5 w-3.5 ${isDark ? "text-[#34D399]" : "text-[#059669]"}`} />
                  <span className="whitespace-nowrap">{t(locale, "nav_proof")}</span>
                  {workspace === "proof" && (
                    <span
                      aria-hidden="true"
                      className="editorial-nav-beam-proof absolute inset-x-1.5 bottom-0 h-[2.5px] rounded-t-full"
                    />
                  )}
                </button>
              </nav>

              {/* Right: Clean Utility Trio (Search + IDE & MCP + Theme + Tools Popover incl. Demo) */}
              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenCommandSearch}
                  aria-label="Global Search (Ctrl+K)"
                  title="Global Search (Ctrl+K)"
                  className={`tactical-btn inline-flex h-[36px] w-[36px] sm:h-8 sm:w-auto justify-center items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border sm:px-2.5 text-[12px] cursor-pointer ${
                    isDark
                      ? "border-white/[0.1] bg-[#111622] text-[#94A3B8] hover:border-white/25 hover:text-white"
                      : "border-[#E4E7EC] bg-[#F8F9FA] text-[#475467] hover:border-[#CBD5E1] hover:text-[#0B0F17]"
                  }`}
                >
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span aria-hidden="true" className="hidden 2xl:inline">Search</span>
                  <kbd
                    aria-hidden="true"
                    className={`hidden sm:inline rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      isDark
                        ? "bg-white/[0.08] text-[#CBD5E1]"
                        : "bg-white border border-[#E4E7EC] text-[#475467]"
                    }`}
                  >
                    ⌘K
                  </kbd>
                </button>

                <button
                  type="button"
                  data-testid="header-jetbrains-ide-btn"
                  onClick={() => {
                    const alreadyOnProof = workspace === "proof";
                    if (!alreadyOnProof) navigateWorkspace("proof");
                    const scrollToCompanion = (attemptsLeft: number) => {
                      const el = document.getElementById("proof-jetbrains-companion");
                      if (el && el.getBoundingClientRect().height > 40) {
                        el.scrollIntoView({ behavior: alreadyOnProof ? "smooth" : "auto", block: "start" });
                        el.classList.add("ring-2", "ring-[#0284C7]");
                        window.setTimeout(() => el.classList.remove("ring-2", "ring-[#0284C7]"), 1400);
                        if (!alreadyOnProof) {
                          window.setTimeout(() => {
                            document
                              .getElementById("proof-jetbrains-companion")
                              ?.scrollIntoView({ behavior: "smooth", block: "start" });
                          }, 260);
                        } else {
                          toast.info("Jumped to 3-Way Exact Parity & JetBrains IDE Companion", {
                            id: "ide-mcp-jump",
                            duration: 1800,
                          });
                        }
                      } else if (attemptsLeft > 0) {
                        window.setTimeout(() => scrollToCompanion(attemptsLeft - 1), 60);
                      }
                    };
                    window.setTimeout(() => scrollToCompanion(24), alreadyOnProof ? 20 : 80);
                  }}
                  title="Native Kotlin IntelliJ/PyCharm IDE Plugin (.drift DSL) + 10-Tool MCP Server"
                  className={`hidden xl:inline-flex tactical-btn h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 font-mono text-[11px] font-semibold cursor-pointer ${
                    isDark
                      ? "border-[#38BDF8]/35 bg-[#0284C7]/15 text-[#BAE6FD] hover:border-[#38BDF8]/60 hover:bg-[#0284C7]/25 hover:text-white"
                      : "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1] hover:border-[#0284C7] hover:bg-[#E0F2FE]"
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>IDE + MCP</span>
                </button>

                {/* Crisp Studio Light / Broadcast Obsidian Dark Toggle */}
                <button
                  type="button"
                  onClick={handleToggleTheme}
                  aria-label={
                    theme === "light"
                      ? "Switch to Obsidian Dark mode"
                      : "Switch to Studio Light mode"
                  }
                  title={
                    theme === "light"
                      ? "Switch to Obsidian Dark Mode"
                      : "Switch to Studio Light Mode"
                  }
                  className={`tactical-btn inline-flex h-[36px] w-[36px] sm:h-8 sm:w-8 items-center justify-center shrink-0 rounded-lg border cursor-pointer ${
                    isDark
                      ? "border-white/[0.1] bg-[#111622] text-[#CBD5E1] hover:border-white/25 hover:text-white"
                      : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17]"
                  }`}
                >
                  {theme === "light" ? (
                    <Moon className="h-3.5 w-3.5" />
                  ) : (
                    <Sun className="h-3.5 w-3.5 text-[#FBBF24]" />
                  )}
                </button>

                <div ref={toolsMenuRef} className="relative">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={toolsMenuOpen}
                    aria-label={t(locale, "nav_tools_menu")}
                    onClick={() => setToolsMenuOpen((o) => !o)}
                    className={`tactical-btn inline-flex h-[36px] w-[36px] sm:h-8 sm:w-auto justify-center items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border sm:px-2.5 text-[12px] font-medium cursor-pointer ${
                      toolsMenuOpen
                        ? isDark
                          ? "border-white/30 bg-white/12 text-white"
                          : "border-[#0B0F17] bg-[#0B0F17] text-white"
                        : isDark
                          ? "border-white/[0.1] bg-[#111622] text-[#E2E8F0] hover:border-white/25 hover:text-white"
                          : "border-[#E4E7EC] bg-[#F8F9FA] text-[#0B0F17] hover:border-[#CBD5E1]"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                    <span className="hidden sm:inline whitespace-nowrap">
                      {t(locale, "nav_tools_menu")}
                    </span>
                    <ChevronDown
                      className={`hidden sm:inline-block h-3 w-3 shrink-0 transition-transform duration-150 ${
                        toolsMenuOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  <AnimatePresence>
                    {toolsMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 4, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 2, scale: 0.96 }}
                        transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
                        className={`origin-top-right absolute right-0 mt-2 w-64 rounded-xl border p-1.5 z-50 ${
                          isDark
                            ? "border-[#232B3B] bg-[#111622] text-[#F4F6FB] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)]"
                            : "border-[#E4E7EC] bg-white text-[#0B0F17] shadow-[0_20px_50px_-14px_rgba(11,15,23,0.18)]"
                        }`}
                      >
                        <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#667085]">
                          {t(locale, "nav_tools_menu")}
                        </div>

                        <button
                          type="button"
                          onClick={handleStartTour}
                          className={`tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                            isDark
                              ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                              : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Play className={`h-3.5 w-3.5 fill-current ${isDark ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                            <span>60-Second Guided Demo</span>
                          </span>
                          {showTourInvite && (
                            <span className="rounded bg-[#0284C7]/15 px-1.5 py-px font-mono text-[9.5px] font-bold text-[#0284C7]">
                              Tour
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setWhiteboardOpen(true);
                          }}
                          className={`tactical-btn flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                            isDark
                              ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                              : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                          }`}
                        >
                          <Printer className={`h-4 w-4 ${isDark ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                          <span>{t(locale, "whiteboard_btn")}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setPrintReady(true);
                            window.setTimeout(() => window.print(), 140);
                          }}
                          className={`tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                            isDark
                              ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                              : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <FileText className={`h-4 w-4 ${isDark ? "text-[#38BDF8]" : "text-[#0284C7]"}`} />
                            <span>Print Stage Sheet</span>
                          </span>
                          <span className="font-mono text-[10px] text-[#667085]">1-Page A4</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            handleShareLink();
                          }}
                          className={`tactical-btn flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                            isDark
                              ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                              : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                          }`}
                        >
                          <Share2 className="h-4 w-4 text-[#667085]" />
                          <span>{t(locale, "copy_scenario_link")}</span>
                        </button>

                        <div className={`my-1 border-t ${isDark ? "border-white/[0.08]" : "border-[#E4E7EC]"}`} />

                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setMethodologyOpen(true);
                          }}
                          className={`tactical-btn flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                            isDark
                              ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                              : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <BarChart3 className={`h-4 w-4 ${isDark ? "text-[#34D399]" : "text-[#059669]"}`} />
                            <span>{t(locale, "nav_methodology")}</span>
                          </span>
                          <span className={`font-mono text-[11px] font-bold ${isDark ? "text-[#34D399]" : "text-[#059669]"}`}>
                            {top5Pct}%
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setShortcutsOpen(true);
                          }}
                          className={`tactical-btn flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[12.5px] font-medium cursor-pointer ${
                            isDark
                              ? "text-[#E2E8F0] hover:bg-white/[0.08]"
                              : "text-[#0B0F17] hover:bg-[#F3F5F8]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Keyboard className="h-4 w-4 text-[#667085]" />
                            <span>{t(locale, "shortcuts_btn")}</span>
                          </span>
                          <kbd
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              isDark
                                ? "bg-white/[0.1] text-[#CBD5E1]"
                                : "bg-[#F3F5F8] text-[#344054]"
                            }`}
                          >
                            ?
                          </kbd>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Mobile & Tablet Navigation + Cleanly Wrapped Bo1/Bo3/Bo5 Switcher (100% visible on 390px!) */}
            <nav
              aria-label="Mobile workflow"
              className={`flex lg:hidden flex-wrap items-center justify-between gap-1.5 border-t py-1.5 ${
                isDark ? "border-white/[0.08]" : "border-[#E4E7EC]"
              }`}
            >
              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                {stepNavItems.map(([id, , , mobileLabel]) => {
                  const active =
                    id === "prep"
                      ? isPrepHub
                      : id === "plan"
                        ? workspace === "plan" || workspace === "bo3"
                        : workspace === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => navigateWorkspace(id)}
                      className={`shrink-0 inline-flex items-center rounded-lg px-2 sm:px-2.5 py-1.5 min-h-[36px] text-[11.5px] sm:text-[12px] cursor-pointer ${
                        active
                          ? isDark
                            ? "bg-[#F4F6FB] text-[#05070B] font-bold"
                            : "bg-[#0B0F17] text-white font-bold"
                          : isDark
                            ? "text-[#94A3B8] font-medium hover:text-white"
                            : "text-[#475467] font-medium hover:text-[#0B0F17]"
                      }`}
                    >
                      <span>{mobileLabel}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => navigateWorkspace("proof")}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1.5 min-h-[36px] text-[11.5px] sm:text-[12px] cursor-pointer ${
                    workspace === "proof"
                      ? "bg-[#059669] text-white font-bold"
                      : isDark
                        ? "text-[#34D399] font-medium hover:text-white"
                        : "text-[#059669] font-semibold hover:bg-[#ECFDF5]"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{t(locale, "nav_proof")}</span>
                </button>
              </div>

              <div
                role="group"
                aria-label="Mobile match format"
                className={`inline-flex shrink-0 items-center rounded-lg border p-0.5 font-mono text-[10.5px] font-bold ${
                  isDark ? "bg-[#111622] border-white/[0.1]" : "bg-[#F3F5F8] border-[#E4E7EC]"
                }`}
              >
                {(["bo1", "bo3", "bo5"] as const).map((fmt) => {
                  const active = liveSeriesFormat === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleChangeLiveSeriesFormat(fmt)}
                      className={`rounded-md px-2 py-1 leading-none cursor-pointer ${
                        active
                          ? isDark
                            ? "bg-[#F4F6FB] text-[#05070B]"
                            : "bg-[#0B0F17] text-white"
                          : isDark
                            ? "text-[#94A3B8]"
                            : "text-[#475467]"
                      }`}
                    >
                      {fmt === "bo1" ? "Bo1" : fmt === "bo3" ? "Bo3" : "Bo5"}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>
        </header>

        {/* ================= MAIN STUDIO LIGHT WORKSPACE ================= */}
        <div className="flex-1 flex flex-col min-w-0">
          <main
            className={`mx-auto w-full flex-1 ${
              isFullStage
                ? "max-w-[1560px] px-3.5 sm:px-5 lg:px-6 py-2"
                : "max-w-[1400px] px-4 sm:px-6 lg:px-8 py-3"
            }`}
          >
            {isDeepWorkspace && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={handleGoBack}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D8DCE6] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#0F172A] hover:border-[#94A3B8] hover:bg-[#F8F9FB] shadow-[0_1px_2px_rgba(14,16,20,0.04)] cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-[#1D4ED8]" />
                    <span>
                      {t(locale, "back_to_prefix")}{" "}
                      {(() => {
                        const prevWs =
                          historyTrail.length > 0 ? historyTrail[historyTrail.length - 1] : "prep";
                        return prevWs === "prep"
                          ? t(locale, "prep_tab_brief")
                          : workspaceLabel(prevWs, locale);
                      })()}
                    </span>
                  </button>

                  <nav
                    aria-label="Breadcrumb"
                    className="hidden sm:flex items-center gap-1.5 text-[11.5px] text-[#64748B]"
                  >
                    <button
                      type="button"
                      onClick={() => navigateWorkspace("prep")}
                      className="hover:text-[#0F172A] transition-colors cursor-pointer"
                    >
                      {t(locale, "nav_prep")}
                    </button>
                    <ChevronRight className="h-3 w-3 text-[#94A3B8]" />
                    <span className="font-semibold text-[#0F172A]">
                      {workspaceLabel(workspace, locale)}
                    </span>
                  </nav>
                </div>

                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  title={`${t(locale, "shortcuts_btn")} (?)`}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D8DCE6] bg-white px-2.5 py-1 text-[11px] font-medium text-[#475569] hover:border-[#94A3B8] hover:text-[#0F172A] cursor-pointer"
                >
                  <Keyboard className="h-3 w-3 text-[#1D4ED8]" />
                  <span className="hidden sm:inline">{t(locale, "shortcuts_btn")}</span>
                  <kbd className="rounded bg-[#EEF0F4] px-1 py-px font-mono text-[9.5px] text-[#334155]">
                    ?
                  </kbd>
                </button>
              </div>
            )}

            {/* Quiet Hairline Prep & Research Sub-Navigation (zero heavy box chrome so eye hits Hero + 5 Cards first) */}
            {isPrepHub && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E5EC] pb-2 max-w-full">
                <div
                  role="tablist"
                  aria-label={t(locale, "nav_prep")}
                  className="flex max-w-full flex-wrap items-center gap-1"
                >
                  {(
                    [
                      ["prep", t(locale, "prep_tab_brief"), FileText],
                      ["pool", t(locale, "prep_tab_pool"), Layers],
                      ["scouting", t(locale, "prep_tab_scouting"), Compass],
                      ["players", t(locale, "prep_tab_players"), UserCheck],
                    ] as const
                  ).map(([tabId, label, Icon]) => {
                    const active = workspace === tabId;
                    return (
                      <button
                        key={tabId}
                        id={`prep-tab-${tabId}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-controls={`prep-panel-${tabId}`}
                        onClick={() => navigateWorkspace(tabId)}
                        className={`tactical-btn shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                          active
                            ? "bg-[#0E1014] text-white font-semibold"
                            : "text-[#64748B] hover:bg-[#E2E5EC]/60 hover:text-[#0F172A]"
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active ? "text-white" : "text-[#94A3B8]"
                          }`}
                        />
                        <span className="whitespace-nowrap">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                    }
                    title={`Browse all 28 LoL patches & tournaments (latest GRID match patch: ${patchIntel.latest_patch})`}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-[#475569] hover:bg-[#E2E5EC]/60 hover:text-[#0F172A] cursor-pointer"
                  >
                    <TrendingUp className="h-3.5 w-3.5 text-[#1D4ED8]" />
                    <span>{t(locale, "prep_tab_patch")}</span>
                    <span className="font-mono text-[10px] text-[#1D4ED8]">
                      {patchIntel.latest_patch}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenFilmRoom({})}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-[#475569] hover:bg-[#E2E5EC]/60 hover:text-[#0F172A] cursor-pointer"
                  >
                    <Film className="h-3.5 w-3.5 text-[#6D28D9]" />
                    <span>{t(locale, "prep_tab_film")}</span>
                  </button>
                </div>
              </div>
            )}

            <StageReveal transitionKey={workspace}>
            <PanelErrorBoundary
              panelName={workspace.toUpperCase()}
              resetKey={`${workspace}:${ourTeam.team_id}:${oppTeam.team_id}`}
            >
            <div
              id={isPrepHub ? `prep-panel-${workspace}` : undefined}
              role={isPrepHub ? "tabpanel" : undefined}
              aria-labelledby={isPrepHub ? `prep-tab-${workspace}` : undefined}
            >
            {workspace === "prep" && (
              <PrepBrief
                teamsIndex={teamsIndex}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={ourLineup}
                oppLineup={oppLineup}
                bo5Plans={bo5Plans}
                onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSelectMatchupPair={handleSelectMatchupPair}
                onSwapTeams={handleSwapTeams}
                matchFormat={liveSeriesFormat}
                onChangeMatchFormat={handleChangeLiveSeriesFormat}
                onNavigate={navigateWorkspace}
                onDrillDown={({ workspace: targetWs, subTab, scenario, focusSide }) => {
                  if (targetWs === "scouting" && (subTab || scenario || focusSide)) {
                    setScoutingSliceFocus({ subTab, scenario, focusSide, nonce: Date.now() });
                  }
                  navigateWorkspace(targetWs);
                }}
                onInspectEvidence={handleInspectEvidence}
                onOpenPatchIntel={handleOpenPatchIntel}
                onOpenFilmRoom={handleOpenFilmRoom}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                onStartAiSparring={() => {
                  setActiveReplayGame(null);
                  setReplayAuditOpen(false);
                  setActions(Array(20).fill(""));
                  setAutoOpponent(true);
                  navigateWorkspace("draft");
                }}
                onPrintStageSheet={() => setWhiteboardOpen(true)}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
                scrimIntel={scrimIntel}
                onAddScrimIntel={handleAddScrimIntel}
                onAddScrimIntelBatch={handleAddScrimIntelBatch}
                onDeleteScrimIntel={handleDeleteScrimIntel}
                showcaseSeries={showcaseSeries}
                patchIntel={patchIntel}
                model={model}
                top5Pct={top5Pct}
                locale={locale}
              />
            )}

            {workspace === "pool" && (
              <MatchupPoolMatrixView
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={ourLineup}
                oppLineup={oppLineup}
                scrimIntel={scrimIntel}
                poolOverrides={poolOverrides}
                onSetPoolOverride={handleSetPoolOverride}
                onClearMatchupOverrides={handleClearMatchupPoolOverrides}
                onOpenFilmRoom={handleOpenFilmRoom}
                onNavigateDraft={() => navigateWorkspace("draft")}
                model={model}
                locale={locale}
              />
            )}

            {workspace === "proof" && (
              <ProofLab
                validationReport={validationReport}
                empirical2026={teamsIndex.empirical_2026_first_selection}
                model={model}
                showcaseSeries={showcaseSeries}
                teamCache={teamCache}
                onFetchTeam={fetchTeamIfNeeded}
                onOpenMethodologyDrawer={() => setMethodologyOpen(true)}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                locale={locale}
              />
            )}

            {workspace === "scouting" && (
              <ScoutingWorkspace
                teamsIndex={teamsIndex}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={ourLineup}
                oppLineup={oppLineup}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                onSwapSub={handleSwapSub}
                model={model}
                locale={locale}
                onInspectEvidence={handleInspectEvidence}
                onOpenFilmRoom={handleOpenFilmRoom}
                onNavigatePlayers={() => navigateWorkspace("players")}
                onNavigateCockpit={() => navigateWorkspace("draft")}
                onNavigatePlanner={() => navigateWorkspace("plan")}
                onSelectOpponentAndPlan={async (targetOppId) => {
                  await handleSelectOppTeam(targetOppId);
                  if (liveSeriesFormat === "bo1") handleChangeLiveSeriesFormat("bo5");
                  navigateWorkspace("plan", { opp: targetOppId });
                }}
                loadingTeamId={loadingTeamId}
                externalSlice={scoutingSliceFocus}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
              />
            )}

            {workspace === "players" && (
              <PlayerIntelligenceView
                teamsIndex={teamsIndex}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={ourLineup}
                oppLineup={oppLineup}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                onFetchTeam={fetchTeamIfNeeded}
                model={model}
                locale={locale}
                onInspectEvidence={handleInspectEvidence}
                onOpenFilmRoom={handleOpenFilmRoom}
                onOpenPatchIntel={handleOpenPatchIntel}
                filmMatches={filmMatches}
                filmMode={filmMode}
                onEnsureFilmLoaded={ensureFilmLoaded}
                externalFocus={playerLabFocus}
              />
            )}

            {(workspace === "bo3" || workspace === "plan" || workspace === "practice") && (
              <Bo5SeriesPlanner
                key={`${workspace}-${liveSeriesFormat}`}
                format={liveSeriesFormat === "bo3" ? "bo3" : "bo5"}
                matchFormat={liveSeriesFormat}
                onSwitchFormat={(nextFmt) => handleChangeLiveSeriesFormat(nextFmt)}
                onSwitchMatchFormat={handleChangeLiveSeriesFormat}
                initialView={workspace === "practice" ? "sim" : "budget"}
                practiceMode={workspace === "practice"}
                teamsList={teamsIndex.teams}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                practiceAdditions={activeOurPracticeAdditions}
                onAddPracticeChamps={(items) => handleAddPracticeChamps(ourTeam.team_id, items)}
                onRemovePracticeChamp={(r, ch) => handleRemovePracticeChamp(ourTeam.team_id, r, ch)}
                onClearPracticeChamps={() => handleClearPracticeChamps(ourTeam.team_id)}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                plans={liveSeriesFormat === "bo3" ? bo3Plans : bo5Plans}
                onChangePlans={liveSeriesFormat === "bo3" ? handleChangeBo3Plans : handleChangeBo5Plans}
                activeFillStrategy={liveSeriesFormat === "bo3" ? bo3FillStrategy : bo5FillStrategy}
                onChangeFillStrategy={liveSeriesFormat === "bo3" ? setBo3FillStrategy : setBo5FillStrategy}
                liveGameNumber={gameNumber}
                liveSeriesFormat={liveSeriesFormat === "bo1" ? "bo3" : liveSeriesFormat}
                liveBurnedCount={burnedFearless.length}
                model={model}
                locale={locale}
                onLaunchGameInCockpit={handleLaunchFromPlanner}
              />
            )}

            {workspace === "draft" && (
              <DraftCockpitView
                teamsList={teamsIndex.teams}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={effectiveOurLineup}
                oppLineup={oppLineup}
                onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
                onOpenFilmRoom={handleOpenFilmRoom}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                gameNumber={gameNumber}
                seriesFormat={liveSeriesFormat}
                onChangeSeriesFormat={handleChangeLiveSeriesFormat}
                seriesScore={seriesScore}
                ourMapSide={ourMapSide}
                setOurMapSide={setOurMapSide}
                ourIsFirstPick={ourIsFirstPick}
                setOurIsFirstPick={setOurIsFirstPick}
                schedule={schedule}
                actions={actions}
                setActions={setActions}
                undoStack={draftUndoStack}
                setUndoStack={setDraftUndoStack}
                redoStack={draftRedoStack}
                setRedoStack={setDraftRedoStack}
                coachFocus={draftCoachFocus}
                setCoachFocus={setDraftCoachFocus}
                aiRankMode={draftAiRankMode}
                setAiRankMode={setDraftAiRankMode}
                ourRoleOverrides={ourRoleOverrides}
                setOurRoleOverrides={setOurRoleOverrides}
                oppRoleOverrides={oppRoleOverrides}
                setOppRoleOverrides={setOppRoleOverrides}
                burnedFearless={burnedFearless}
                priorSeriesBans={priorSeriesBans}
                onCompleteGame={handleCompleteGame}
                onResetGame={handleResetGame}
                onResetSeries={handleResetSeries}
                onTryGame3Fearless={handleTryGame3Fearless}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                activeReplayGame={activeReplayGame}
                onCloseReplay={handleCloseReplay}
                initialAuditOpen={replayAuditOpen}
                autoOpponent={autoOpponent}
                onToggleAutoOpponent={setAutoOpponent}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
                scrimIntel={scrimIntel}
                onAddScrimIntel={handleAddScrimIntel}
                onAddScrimIntelBatch={handleAddScrimIntelBatch}
                onDeleteScrimIntel={handleDeleteScrimIntel}
                activeBlueprint={activeBlueprint}
                activeBlueprintFormat={activeBlueprintFormat}
                onPinBlueprint={(bp) => setActiveBlueprint(bp)}
                onClearBlueprint={() => setActiveBlueprint(null)}
                branches={draftBranches}
                onChangeBranches={setDraftBranches}
                branchNames={draftBranchNames}
                onChangeBranchNames={setDraftBranchNames}
                showcaseSeries={showcaseSeries}
                comfortSlider={comfortSlider}
                setComfortSlider={setComfortSlider}
                model={model}
                validation={validationReport}
                empirical2026={teamsIndex.empirical_2026_first_selection}
                top5Pct={top5Pct}
                winLogLoss={winLogLoss}
                eloSideLogLoss={eloSideLogLoss}
                latestPatch={patchIntel.latest_patch}
                locale={locale}
              />
            )}
            </div>
            </PanelErrorBoundary>
            </StageReveal>
          </main>

          {/* Clean Compliance Footer */}
          <footer className="border-t border-[#E2E5EC] bg-white py-6 mt-10">
            <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-5 sm:px-8 lg:px-10 text-[11.5px] text-[#64748B]">
              <div className="max-w-3xl space-y-1.5">
                <p className="leading-relaxed">{t(locale, "legal_footer")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <Keyboard className="h-3.5 w-3.5 text-[#1D4ED8]" />
                  <span>{t(locale, "shortcuts_btn")}</span>
                  <kbd className="rounded bg-[#EEF0F4] border border-[#D8DCE6] px-1.5 py-0.5 font-mono text-[10px] text-[#334155]">
                    ?
                  </kbd>
                </button>
                <a
                  href="https://github.com/m-tkaya/d-Rift"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A]"
                >
                  <span>GitHub (MIT)</span>
                </a>
                <a
                  href="https://github.com/m-tkaya/d-Rift/tree/main/jetbrains-plugin"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A]"
                >
                  <span>JetBrains Plugin &amp; MCP</span>
                </a>
                <button
                  type="button"
                  onClick={() => setMethodologyOpen(true)}
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" />
                  {t(locale, "nav_methodology")} · {fmtInt(validationReport.hygiene.valid_finished_games, locale)}{" "}
                  GRID games
                </button>
              </div>
            </div>
          </footer>
        </div>

      {/* Global Omni-Search Command Palette (Teams, Players, Champions, Tournaments & 1,697 Matches — Ctrl+K) */}
      <CommandSearchModal
        open={cmdSearchOpen}
        onClose={() => setCmdSearchOpen(false)}
        teamsIndex={teamsIndex}
        patchIntel={patchIntel}
        model={model}
        filmMatches={filmMatches}
        filmMode={filmMode}
        teamCache={teamCache}
        locale={locale}
        onSelectTeamScouting={(tid) => {
          void handleSelectOppTeam(tid);
          navigateWorkspace("scouting", { opp: tid });
        }}
        onLaunchTeamAction={(tid, opts) => {
          void (async () => {
            await handleSelectOppTeam(tid);
            setScoutingSliceFocus({
              subTab: opts.subTab,
              scenario: opts.scenario,
              nonce: Date.now(),
            });
            navigateWorkspace("scouting", { opp: tid });
          })();
        }}
        onLaunchMatchup={(teamAId, teamBId, target) => {
          void (async () => {
            await handleSelectMatchupPair(teamAId, teamBId);
            const clean = sanitizeMatchupPair(teamAId, teamBId, allTeamIds);
            navigateWorkspace(target, { our: clean.ourId, opp: clean.oppId });
          })();
        }}
        onSelectPlayerProfile={(pl) => {
          setPlayerLabFocus({ type: "player", player: pl, nonce: Date.now() });
          navigateWorkspace("players");
        }}
        onSelectChampionMatrix={(ch) => {
          setPlayerLabFocus({ type: "matrix", champion: ch, nonce: Date.now() });
          navigateWorkspace("players");
        }}
        onOpenFilmRoom={handleOpenFilmRoom}
        onOpenPatchIntel={handleOpenPatchIntel}
        onSimulateMatch={(m) => void handleSimulateFilmMatch(m)}
      />

      {/* Global Searchable 44-Team Picker Modal (Replaces Native <select> Everywhere) */}
      <TeamSwitcherModal
        open={globalSwitcherSide !== null}
        title={
          globalSwitcherSide === "our"
            ? `${t(locale, "team_switcher_title")} — ${t(locale, "our_team")}`
            : `${t(locale, "team_switcher_title")} — ${t(locale, "opponent")}`
        }
        teams={teamsIndex.teams}
        selectedTeamId={globalSwitcherSide === "our" ? ourTeam.team_id : oppTeam.team_id}
        oppositeTeamId={globalSwitcherSide === "our" ? oppTeam.team_id : ourTeam.team_id}
        onSelect={(tid) =>
          globalSwitcherSide === "our" ? handleSelectOurTeam(tid) : handleSelectOppTeam(tid)
        }
        onClose={() => setGlobalSwitcherSide(null)}
        locale={locale}
      />

      {/* Slide-Over Drawers & Champion Film Room Studio */}
      <EvidenceDrawer
        selection={evidenceSelection}
        model={model}
        locale={locale}
        onClose={() => setEvidenceSelection(null)}
        onOpenFilmRoom={handleOpenFilmRoom}
        filmMode={filmMode}
        filmMatches={filmMatches}
      />

      <ChampionFilmRoomModal
        query={filmRoomQuery}
        matches={filmMatches}
        filmMode={filmMode}
        model={model}
        patchIntel={patchIntel}
        locale={locale}
        onClose={() => setFilmRoomQuery(null)}
        onUpdateQuery={setFilmRoomQuery}
        onSimulateMatchInCockpit={handleSimulateFilmMatch}
        onOpenPatchIntel={handleOpenPatchIntel}
        fallbackTeamDossier={(() => {
          const tid = filmRoomQuery?.teamId;
          const td =
            (tid ? teamCache[tid] : undefined) ??
            (filmRoomQuery?.teamName
              ? Object.values(teamCache).find(
                  (tItem) =>
                    tItem.team_name.toLowerCase() ===
                    filmRoomQuery.teamName!.toLowerCase()
                )
              : undefined);
          if (!td) return null;
          const activeTeamLineup =
            td.team_id === ourTeam.team_id
              ? ourLineup
              : td.team_id === oppTeam.team_id
                ? oppLineup
                : td.active_lineup;
          const seenIds = new Set<string>();
          const allPlayers = [
            ...Object.values(activeTeamLineup),
            ...Object.values(td.active_lineup),
            ...(td.substitutes ?? []),
            ...(td.former_players ?? []),
          ].filter((pl) => {
            if (!pl || seenIds.has(pl.player_id)) return false;
            seenIds.add(pl.player_id);
            return true;
          });
          const targetPlayers = filmRoomQuery?.playerId
            ? allPlayers.filter((pl) => pl.player_id === filmRoomQuery.playerId)
            : filmRoomQuery?.playerName
              ? allPlayers.filter(
                  (pl) =>
                    pl.player_name.toLowerCase() ===
                    filmRoomQuery.playerName!.toLowerCase()
                )
              : Object.values(activeTeamLineup);
          const resolvedPlayers =
            targetPlayers.length > 0 ? targetPlayers : Object.values(activeTeamLineup);
          const focusedPlayer =
            (filmRoomQuery?.playerId || filmRoomQuery?.playerName) &&
            targetPlayers.length === 1
              ? targetPlayers[0]
              : null;
          const poolEntries = resolvedPlayers.flatMap((pl) =>
            pl.pool.map((p) => ({
              champion: p.champion,
              playerName: pl.player_name,
              role: pl.role,
              games: p.games,
              wins: p.wins,
              raw_wr: p.raw_wr,
              avg_gd14: p.avg_gd14,
              avg_kda: p.avg_kda,
              blind_p1: p.blind_p1,
              counter_p2: p.counter_p2,
            }))
          );
          return {
            teamName: td.team_name,
            playerName: focusedPlayer?.player_name ?? filmRoomQuery?.playerName,
            teamGames: td.macro.games,
            teamWins: td.macro.wins,
            teamAvgGd14: td.macro.avg_gd14,
            teamAvgDurationSec: td.macro.avg_duration_sec,
            teamAvgControlWards: td.macro.avg_control_wards,
            teamAvgVisionPerMin: td.macro.avg_vision_per_min,
            teamBlueGames: td.macro.blue_side.games,
            teamBlueWins: td.macro.blue_side.wins,
            teamRedGames: td.macro.red_side.games,
            teamRedWins: td.macro.red_side.wins,
            playerSummary: focusedPlayer
              ? {
                  playerName: focusedPlayer.player_name,
                  role: focusedPlayer.role,
                  games: focusedPlayer.games,
                  wins: focusedPlayer.wins,
                  avgGd14: focusedPlayer.avg_gd14,
                  avgKda: focusedPlayer.avg_kda ?? null,
                  avgKills: focusedPlayer.avg_kills ?? null,
                  avgDeaths: focusedPlayer.avg_deaths ?? null,
                  avgAssists: focusedPlayer.avg_assists ?? null,
                  avgCsm: focusedPlayer.avg_cs_per_min ?? null,
                  avgControlWards: focusedPlayer.avg_control_wards ?? null,
                  avgVisionPerMin: focusedPlayer.avg_vision_per_min ?? null,
                }
              : null,
            pool: poolEntries,
          };
        })()}
      />

      <PatchIntelDrawer
        open={patchDrawer.open}
        initialMode={patchDrawer.mode}
        initialPatch={patchDrawer.patch}
        initialTournament={patchDrawer.tournament}
        patchIntel={patchIntel}
        model={model}
        locale={locale}
        onClose={() => setPatchDrawer((prev) => ({ ...prev, open: false }))}
        onOpenFilmRoom={handleOpenFilmRoom}
      />

      <MethodologyDrawer
        open={methodologyOpen}
        onClose={() => setMethodologyOpen(false)}
        validationReport={validationReport}
        empirical2026={teamsIndex.empirical_2026_first_selection}
        model={model}
        locale={locale}
      />

      {/* 6-Step Guided Demo Tour (FR-10 / P0-4) */}
      <GuidedTour
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        workspace={workspace}
        onNavigateWorkspace={navigateWorkspace}
        locale={locale}
      />

      {/* Interactive Coach Whiteboard & Stage Binder Preview (V6.4) */}
      <StageWhiteboardModal
        open={whiteboardOpen}
        onClose={() => setWhiteboardOpen(false)}
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        ourLineup={effectiveOurLineup}
        oppLineup={oppLineup}
        gameNumber={gameNumber}
        burnedFearless={new Set(burnedFearless.map((b) => b.champion))}
        bannedChamps={
          stageSheetData
            ? new Set([...stageSheetData.ourB, ...stageSheetData.oppB])
            : new Set(
                [0, 1, 2, 3, 4, 5, 12, 13, 14, 15]
                  .map((idx) => actions[idx])
                  .filter(Boolean)
              )
        }
        rofsSelector={
          gameNumber === 1 || lastGameWinner === null
            ? "us"
            : lastGameWinner === "us"
              ? "opp"
              : "us"
        }
        seriesFormat={liveSeriesFormat === "bo1" ? "bo3" : liveSeriesFormat}
        bo5Plans={bo5Plans}
        bo3Plans={bo3Plans}
        scrimIntel={scrimIntel}
        coachNotes={getRelevantCoachNotes(coachNotes, {
          ourTeamName: ourTeam.team_name,
          oppTeamName: oppTeam.team_name,
          playerNames: [
            ...Object.values(ourLineup).map((p) => p.player_name),
            ...Object.values(oppLineup).map((p) => p.player_name),
          ],
          champions: stageSheetData
            ? [
                ...stageSheetData.ourP,
                ...stageSheetData.oppP,
                ...stageSheetData.ourB,
                ...stageSheetData.oppB,
              ]
            : actions.filter(Boolean),
          includeAllChampions: true,
        })}
        stageRules={stageRules}
        poolOverrides={poolOverrides}
        onAddStageRule={handleAddStageRule}
        onDeleteStageRule={handleDeleteStageRule}
        onImportCoachPack={handleImportCoachPack}
        onPrintA4={() => {
          setPrintReady(true);
          setWhiteboardOpen(false);
          window.setTimeout(() => window.print(), 140);
        }}
        model={model}
        locale={locale}
      />

      <KeyboardShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        locale={locale}
      />
      </div>

      {/* Riot-Compliant 1-Page Printable Stage Reference Sheet (mounted lazily when printing/whiteboard open) */}
      {stageSheetData && (
        <PrintableStageSheet
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          ourLineup={effectiveOurLineup}
          oppLineup={oppLineup}
          gameNumber={gameNumber}
          ourMapSide={ourMapSide}
          ourIsFirstPick={ourIsFirstPick}
          isOurTurn={stageSheetData.isOurAct}
          activeSlotType={stageSheetData.activeSlot.type}
          activeSlotLabel={stageSheetData.activeSlot.label}
          burnedFearless={burnedFearless}
          ourPicks={stageSheetData.ourP}
          oppPicks={stageSheetData.oppP}
          ourBans={stageSheetData.ourB}
          oppBans={stageSheetData.oppB}
          topSuggestions={stageSheetData.suggestions}
          duoThreats={stageSheetData.duoThreats}
          rofsMinimax={stageSheetData.rofsMinimax}
          fsAdvice={stageSheetData.fsAdvice}
          macroBullets={stageSheetData.macroBullets}
          draftEdge={stageSheetData.draftEdge}
          scrimIntel={getTeamScrimIntel(scrimIntel, oppTeam.team_id)}
          stageRules={stageSheetData.combinedStageRules}
          winCondition={stageSheetData.winCondition}
          coachNotes={getRelevantCoachNotes(coachNotes, {
            ourTeamName: ourTeam.team_name,
            oppTeamName: oppTeam.team_name,
            playerNames: [
              ...Object.values(ourLineup).map((p) => p.player_name),
              ...Object.values(oppLineup).map((p) => p.player_name),
            ],
            champions: [
              ...stageSheetData.ourP,
              ...stageSheetData.oppP,
              ...stageSheetData.ourB,
              ...stageSheetData.oppB,
            ],
            includeAllChampions: true,
          })}
          locale={locale}
        />
      )}

      <div className="print:hidden">
        <Toaster
          theme={theme}
          position="bottom-right"
          closeButton
          offset={{ bottom: 16 }}
          mobileOffset={{ bottom: 12 }}
          richColors
        />
      </div>
    </MotionConfig>
  );
}
