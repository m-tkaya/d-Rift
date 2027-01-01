"use client";

import { resolveBo5GameSelection } from "@/lib/coach/shared";
import { releaseEarlyClicks } from "@/lib/early-clicks";
import {
  findResumableSeries, hasStarted,
  LIVE_SESSION_KEY,
  saveLiveSession,
  SERIES_PLANS_KEY,
  type SavedSeries
} from "@/lib/session-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  FileText, Layers, Swords,
  Target
} from "lucide-react";
import { toast } from "sonner";
import type { CompletedSeriesGameSnapshot } from "../LiveDraftTimeline";
import type { PlayerPoolDrawerTarget } from "../PlayerPoolDrawer";
import type { PlayerLabExternalFocus } from "../PlayerIntelligenceView";
import { exampleGameOne } from "@/lib/draft/next-game-plan";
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
  applySeriesProgress,
  DEFAULT_FILL_STRATEGY,
  type DefaultSeriesPlans,
  readSeriesProgress,
  reconcileBo5PlansWithVetoes,
  resolvePlannerLaunch,
  type SeriesProgress,
  resolveTeamRolesAndFlex,
  ROLES,
  solveOptimalBo5SpendSaveDeny,
} from "@/lib/draft-engine";
import {
  createCoachNote, loadCoachNotes,
  saveCoachNotes,
  type CoachNote,
  type CoachNoteScope
} from "@/lib/coach-notes";
import {
  computeCockpitHeroPipeline,
  computeCompWinCondition,
  createScrimIntelEntry,
  createStageRule, generateAutoStageRules,
  getTeamScrimIntel,
  applyPlayerOverridesToLineup,
  extractVetoedRoleChampionKeys,
  loadPersistedRosterSwaps,
  loadPlayerChampOverrides,
  loadPoolTierOverrides,
  loadPracticePoolAdditions,
  playerChampOverrideKey,
  rosterSwapKey,
  savePersistedRosterSwaps,
  savePlayerChampOverrides,
  loadScrimIntel,
  loadStageRules,
  MAX_SCRIM_CSV_ROWS, poolOverrideKey,
  savePoolTierOverrides,
  savePracticePoolAdditions,
  saveScrimIntel,
  saveStageRules, solve2026RoFsMinimax,
  type CoachDraftFocus,
  type CoachPackExport,
  type CoachTierOverride,
  type DraftBranchId,
  type DraftBranchSnapshot,
  type PersistedRosterSwap,
  type PersistedRosterSwapMap,
  type PlayerChampOverrideMap,
  type PlayerChampOverrideState,
  type PoolTierOverrideMap,
  type PracticePoolAddition,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
  type StageRule
} from "@/lib/pro-coach";
import {
  hydrateMatchFilmBundle,
  hydrateShowcaseSeriesToFilm,
} from "@/lib/film-room";
import {
  loadRosterSeason,
  resolveSeasonLineup, saveRosterSeason,
  withSeasonStarters,
  type RosterSeason,
  type SeasonLineups
} from "@/lib/roster/season-roster";
import { isStaleChunkError, triggerGuardedChunkReload } from "@/lib/chunk-recovery";
import { t } from "@/lib/i18n";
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

export interface DRiftAppProps {
  teamsIndex: TeamsIndexBundle;
  initialTeams: Record<string, TeamDossier>;
  defaultOurTeamId: string;
  defaultOppTeamId: string;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  validationReport: ValidationReportBundle;
  patchIntel: PatchIntelBundle;
  seasonLineups: SeasonLineups;
  /** Default Bo3 and Bo5 plans for the matchup the page opens with. */
  initialPlans: DefaultSeriesPlans;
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

/** New picks, same side and order choices. */
function keepSelections(prev: Bo5GamePlan[], next: Bo5GamePlan[]): Bo5GamePlan[] {
  return next.map((gp) => {
    const old = prev.find((p) => p.gameNumber === gp.gameNumber);
    return { ...gp, ourMapSide: old?.ourMapSide ?? gp.ourMapSide, ourIsFirstPick: old?.ourIsFirstPick ?? gp.ourIsFirstPick };
  });
}

/** App state: matchup, series, plans, persistence and navigation. The shell parts only render what this returns. */
export function useDriftApp({
  teamsIndex,
  initialTeams,
  defaultOurTeamId,
  defaultOppTeamId,
  model,
  showcaseSeries,
  validationReport,
  patchIntel,
  seasonLineups,
  initialPlans,
}: DRiftAppProps) {
  const [workspace, setWorkspace] = useState<ActiveWorkspace>("prep");
  // Set together with the linked screen, so the content is shown only once that screen is rendered (layout.tsx).
  const [linkedScreenReady, setLinkedScreenReady] = useState(false);
  useEffect(() => {
    if (linkedScreenReady) delete document.documentElement.dataset.wsPending;
  }, [linkedScreenReady]);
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
  const [playerChampOverrides, setPlayerChampOverrides] = useState<PlayerChampOverrideMap>({});
  const [persistedRosterSwaps, setPersistedRosterSwaps] = useState<PersistedRosterSwapMap>({});
  const [rosterSeason, setRosterSeason] = useState<RosterSeason>("2027");
  const [playerDrawerTarget, setPlayerDrawerTarget] = useState<PlayerPoolDrawerTarget | null>(null);
  const [openTransition, setOpenTransition] = useState<{ ourWon: boolean } | null>(null);
  const [completedSeriesGames, setCompletedSeriesGames] = useState<Record<number, CompletedSeriesGameSnapshot>>({});
  const [inspectedDraftGame, setInspectedDraftGame] = useState<number | null>(null);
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
      setPlayerDrawerTarget(null);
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
    setPlayerChampOverrides(loadPlayerChampOverrides());
    setPersistedRosterSwaps(loadPersistedRosterSwaps());
    setRosterSeason(loadRosterSeason());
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

  const handleSetPlayerChampOverride = useCallback(
    (
      teamId: string,
      playerId: string,
      role: Role,
      champion: string,
      state: PlayerChampOverrideState
    ) => {
      const key = playerChampOverrideKey(teamId, playerId, champion);
      setPlayerChampOverrides((prev) => {
        const next = { ...prev };
        if (state === "data") delete next[key];
        else next[key] = state;
        savePlayerChampOverrides(next);
        return next;
      });
      // Keep practicePoolAdditions synced for our team
      if (state === "scrim" || state === "core") {
        handleAddPracticeChamps(teamId, [{ role, champion }]);
      } else {
        handleRemovePracticeChamp(teamId, role, champion);
      }
    },
    [handleAddPracticeChamps, handleRemovePracticeChamp]
  );

  const handleResetPlayerOverrides = useCallback(
    (teamId: string, playerId: string, role: Role) => {
      const prefix = `${teamId}:${playerId}:`;
      setPlayerChampOverrides((prev) => {
        const next: PlayerChampOverrideMap = {};
        for (const [k, v] of Object.entries(prev)) {
          if (!k.startsWith(prefix)) next[k] = v;
        }
        savePlayerChampOverrides(next);
        return next;
      });
      setPracticePoolAdditions((prev) => {
        const list = prev[teamId];
        if (!list) return prev;
        const filtered = list.filter((x) => x.role !== role);
        const next = { ...prev };
        if (filtered.length > 0) next[teamId] = filtered;
        else delete next[teamId];
        savePracticePoolAdditions(next);
        return next;
      });
    },
    []
  );

  const handleSwapRosterPlayer = useCallback(
    (teamId: string, role: Role, swap: PersistedRosterSwap | null) => {
      const key = rosterSwapKey(teamId, role);
      setPersistedRosterSwaps((prev) => {
        const next = { ...prev };
        if (swap) next[key] = swap;
        else delete next[key];
        savePersistedRosterSwaps(next);
        return next;
      });
    },
    []
  );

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

  const handleInspectEvidence = useCallback((sel: EvidenceSelection) => setEvidenceSelection(sel), []);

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
      setCompletedSeriesGames({});
      setInspectedDraftGame(null);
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
      setCompletedSeriesGames({});
      setInspectedDraftGame(null);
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
      setCompletedSeriesGames({});
      setInspectedDraftGame(null);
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

  // Replays are historical, so they always run on the line-ups in the match data.
  const effectiveRosterSeason: RosterSeason = activeReplayGame ? "data" : rosterSeason;
  const ourSeasonLineup = useMemo(
    () => resolveSeasonLineup(ourTeam, effectiveRosterSeason, seasonLineups),
    [ourTeam, effectiveRosterSeason, seasonLineups]
  );
  const oppSeasonLineup = useMemo(
    () => resolveSeasonLineup(oppTeam, effectiveRosterSeason, seasonLineups),
    [oppTeam, effectiveRosterSeason, seasonLineups]
  );
  const seasonTeamsIndex = useMemo(
    () => withSeasonStarters(teamsIndex, effectiveRosterSeason),
    [teamsIndex, effectiveRosterSeason]
  );
  const handleChangeRosterSeason = useCallback((next: RosterSeason) => {
    setRosterSeason(next);
    saveRosterSeason(next);
    setOurLineupOverrides({});
    setOppLineupOverrides({});
  }, []);

  const ourLineup: Record<Role, PlayerProfile> = useMemo(() => {
    const base: Record<Role, PlayerProfile> = { ...ourSeasonLineup };
    for (const r of ROLES) {
      const sw = persistedRosterSwaps[rosterSwapKey(ourTeam.team_id, r)];
      if (sw?.player) base[r] = sw.player;
    }
    return { ...base, ...ourLineupOverrides };
  }, [ourTeam.team_id, ourSeasonLineup, persistedRosterSwaps, ourLineupOverrides]);
  const activeOurPracticeAdditions = useMemo(
    () => practicePoolAdditions[ourTeam.team_id] ?? [],
    [practicePoolAdditions, ourTeam.team_id]
  );
  const effectiveOurLineup: Record<Role, PlayerProfile> = useMemo(
    () =>
      applyPlayerOverridesToLineup({
        teamId: ourTeam.team_id,
        lineup: ourLineup,
        overrides: playerChampOverrides,
        practiceAdditions: activeOurPracticeAdditions,
        model,
      }),
    [ourTeam.team_id, ourLineup, playerChampOverrides, activeOurPracticeAdditions, model]
  );
  const oppLineupBase: Record<Role, PlayerProfile> = useMemo(() => {
    const base: Record<Role, PlayerProfile> = { ...oppSeasonLineup };
    for (const r of ROLES) {
      const sw = persistedRosterSwaps[rosterSwapKey(oppTeam.team_id, r)];
      if (sw?.player) base[r] = sw.player;
    }
    return { ...base, ...oppLineupOverrides };
  }, [oppTeam.team_id, oppSeasonLineup, persistedRosterSwaps, oppLineupOverrides]);
  const oppLineup: Record<Role, PlayerProfile> = useMemo(
    () =>
      applyPlayerOverridesToLineup({
        teamId: oppTeam.team_id,
        lineup: oppLineupBase,
        overrides: playerChampOverrides,
        model,
      }),
    [oppTeam.team_id, oppLineupBase, playerChampOverrides, model]
  );
  const activeOurVetoedPracticeKeys = useMemo(
    () => extractVetoedRoleChampionKeys(ourTeam.team_id, ourLineup, playerChampOverrides),
    [ourTeam.team_id, ourLineup, playerChampOverrides]
  );
  const handleVetoPracticeChamp = useCallback(
    (role: Role, champion: string) => {
      const pl = ourLineup[role];
      if (!pl) return;
      handleSetPlayerChampOverride(ourTeam.team_id, pl.player_id, role, champion, "veto");
    },
    [ourTeam.team_id, ourLineup, handleSetPlayerChampOverride]
  );
  const handleClearVetoedPractice = useCallback(() => {
    const prefix = `${ourTeam.team_id}:`;
    setPlayerChampOverrides((prev) => {
      const next: PlayerChampOverrideMap = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!(k.startsWith(prefix) && v === "veto")) next[k] = v;
      }
      savePlayerChampOverrides(next);
      return next;
    });
  }, [ourTeam.team_id]);
  const handleToggleTargetBanPin = useCallback(
    (entry: {
      teamId: string;
      teamName: string;
      playerName: string;
      role: Role;
      champion: string;
      threat: ScrimThreatLevel;
      note?: string;
    }) => {
      const existing = scrimIntel.find(
        (s) =>
          s.teamId === entry.teamId &&
          s.champion === entry.champion &&
          s.role === entry.role &&
          s.threat === "must_ban"
      );
      if (existing) {
        handleDeleteScrimIntel(existing.id);
        toast.info(`Unpinned target ban: ${entry.champion}`, { duration: 1800 });
      } else {
        handleAddScrimIntel(entry);
        toast.success(`Pinned Target Ban: ${entry.champion} (${entry.playerName})`, {
          duration: 2000,
        });
      }
    },
    [scrimIntel, handleDeleteScrimIntel, handleAddScrimIntel]
  );

  const handleSwapSub = (side: "our" | "opp", role: Role, player: PlayerProfile) => {
    if (side === "our") {
      setOurLineupOverrides((prev) => ({ ...prev, [role]: player }));
    } else {
      setOppLineupOverrides((prev) => ({ ...prev, [role]: player }));
    }
  };

  // Bo5 & Bo3 Series Planner States (propagate active sub-swaps & PlayerPoolDrawer Core/Scrim/Veto overrides live)
  const bo5PairKeyRef = useRef<string>(`${ourTeam.team_id}:${oppTeam.team_id}`);
  const bo5UserEditedRef = useRef<boolean>(false);
  const plansSeededRef = useRef<boolean>(false);
  const [bo5Plans, setBo5Plans] = useState<Bo5GamePlan[]>(initialPlans.bo5);
  const [bo5FillStrategy, setBo5FillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  >(DEFAULT_FILL_STRATEGY);
  const bo5FillStrategyRef = useRef(bo5FillStrategy);
  bo5FillStrategyRef.current = bo5FillStrategy;
  const bo3UserEditedRef = useRef<boolean>(false);
  const [bo3Plans, setBo3Plans] = useState<Bo5GamePlan[]>(initialPlans.bo3);
  const [bo3FillStrategy, setBo3FillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null
  >(DEFAULT_FILL_STRATEGY);
  const bo3FillStrategyRef = useRef(bo3FillStrategy);
  bo3FillStrategyRef.current = bo3FillStrategy;
  // Finished games of the live series, read from the live state further down. Every refill below respects them.
  const liveProgressRef = useRef<{ format: MatchFormat; progress: SeriesProgress | null }>({
    format: "bo5",
    progress: null,
  });

  const handleChangeBo5Plans = useCallback(
    (next: Bo5GamePlan[], meta?: { isStrategyFill?: boolean }) => {
      pendingImportedBo5Ref.current = null;
      bo5UserEditedRef.current = !meta?.isStrategyFill;
      setBo5Plans(next);
    },
    []
  );

  const handleChangeBo3Plans = useCallback(
    (next: Bo5GamePlan[], meta?: { isStrategyFill?: boolean }) => {
      pendingImportedBo3Ref.current = null;
      bo3UserEditedRef.current = !meta?.isStrategyFill;
      setBo3Plans(next);
    },
    []
  );

  useEffect(() => {
    const pairKey = `${ourTeam.team_id}:${oppTeam.team_id}`;
    const matchupChanged = bo5PairKeyRef.current !== pairKey;
    // The first render already shows the plans solved on the server for this exact matchup.
    if (!plansSeededRef.current) {
      plansSeededRef.current = true;
      return;
    }
    bo5PairKeyRef.current = pairKey;

    const progressFor = (fmt: "bo3" | "bo5") =>
      liveProgressRef.current.format === fmt ? liveProgressRef.current.progress : null;
    const buildStrategyPlans = (
      strat: "comfort_first" | "save_comfort_g45" | "optimal_hungarian" | null,
      fmt: "bo3" | "bo5"
    ): Bo5GamePlan[] => {
      if (strat === "optimal_hungarian") {
        return solveOptimalBo5SpendSaveDeny({
          ourTeam,
          oppTeam,
          model,
          ourLineupOverride: effectiveOurLineup,
          oppLineupOverride: oppLineup,
          format: fmt,
          progress: progressFor(fmt),
        }).plans;
      }
      return autoFillBo5Series(
        strat ?? "comfort_first",
        ourTeam,
        oppTeam,
        model,
        effectiveOurLineup,
        oppLineup,
        fmt,
        true,
        progressFor(fmt)
      );
    };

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
        setBo3Plans(buildStrategyPlans(DEFAULT_FILL_STRATEGY, "bo3"));
        setBo3FillStrategy(DEFAULT_FILL_STRATEGY);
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
        setBo5Plans(buildStrategyPlans(DEFAULT_FILL_STRATEGY, "bo5"));
        setBo5FillStrategy(DEFAULT_FILL_STRATEGY);
      }
      return;
    }
    if (matchupChanged) {
      pendingImportedBo5Ref.current = null;
      pendingImportedBo3Ref.current = null;
      bo5UserEditedRef.current = false;
      bo3UserEditedRef.current = false;
      setBo5Plans(buildStrategyPlans(DEFAULT_FILL_STRATEGY, "bo5"));
      setBo5FillStrategy(DEFAULT_FILL_STRATEGY);
      setBo3Plans(buildStrategyPlans(DEFAULT_FILL_STRATEGY, "bo3"));
      setBo3FillStrategy(DEFAULT_FILL_STRATEGY);
      return;
    }
    if (!bo5UserEditedRef.current) {
      setBo5Plans((prev) => keepSelections(prev, buildStrategyPlans(bo5FillStrategyRef.current, "bo5")));
    } else {
      setBo5Plans((prev) => {
        const rec = reconcileBo5PlansWithVetoes({
          plans: applySeriesProgress(prev, progressFor("bo5")),
          ourTeam,
          oppTeam,
          ourLineup: effectiveOurLineup,
          oppLineup,
          model,
        });
        return rec.changed ? rec.plans : prev;
      });
    }
    if (!bo3UserEditedRef.current) {
      setBo3Plans((prev) => keepSelections(prev, buildStrategyPlans(bo3FillStrategyRef.current, "bo3")));
    } else {
      setBo3Plans((prev) => {
        const rec = reconcileBo5PlansWithVetoes({
          plans: applySeriesProgress(prev, progressFor("bo3")),
          ourTeam,
          oppTeam,
          ourLineup: effectiveOurLineup,
          oppLineup,
          model,
        });
        return rec.changed ? rec.plans : prev;
      });
    }
  }, [ourTeam, oppTeam, effectiveOurLineup, oppLineup, model]);

  // Live Match Format & Fearless Draft Cockpit State (global across Prep, Plan, Practice, Draft)
  const [gameNumber, setGameNumber] = useState<number>(1);
  gameNumberRef.current = gameNumber;
  const [liveSeriesFormat, setLiveSeriesFormat] = useState<MatchFormat>("bo5");
  const [seriesScore, setSeriesScore] = useState<{ our: number; opp: number }>({ our: 0, opp: 0 });
  const [lastGameWinner, setLastGameWinner] = useState<"us" | "opp" | null>(null);
  const [ourMapSide, setOurMapSide] = useState<MapSide>("blue");
  const [ourIsFirstPick, setOurIsFirstPick] = useState<boolean>(true);
  const [actions, setActions] = useState<string[]>(() => Array(20).fill(""));
  // One side and pick order per game, shared by Plan, Prep, Draft and the stage sheet.
  // A change in Draft is written to that game's plan; a change in Plan moves Draft while its board is still empty.
  const setActivePlans = liveSeriesFormat === "bo3" ? setBo3Plans : setBo5Plans;
  const chooseDraftSelection = useCallback(
    (next: { ourMapSide?: MapSide; ourIsFirstPick?: boolean }) => {
      if (next.ourMapSide !== undefined) setOurMapSide(next.ourMapSide);
      if (next.ourIsFirstPick !== undefined) setOurIsFirstPick(next.ourIsFirstPick);
      setActivePlans((prev) =>
        prev.map((gp) => (gp.gameNumber === gameNumber ? { ...gp, ...resolveBo5GameSelection(gp), ...next } : gp))
      );
    },
    [gameNumber, setActivePlans]
  );
  const chooseOurMapSide = useCallback((side: MapSide) => chooseDraftSelection({ ourMapSide: side }), [chooseDraftSelection]);
  const chooseOurFirstPick = useCallback((fp: boolean) => chooseDraftSelection({ ourIsFirstPick: fp }), [chooseDraftSelection]);
  const activeGamePlan = (liveSeriesFormat === "bo3" ? bo3Plans : bo5Plans).find((gp) => gp.gameNumber === gameNumber);
  const plannedSelection = activeGamePlan ? resolveBo5GameSelection(activeGamePlan) : null;
  const plannedKey = plannedSelection
    ? `${liveSeriesFormat}:${gameNumber}:${plannedSelection.ourMapSide}:${plannedSelection.ourIsFirstPick}`
    : "";
  const lastPlannedKeyRef = useRef(plannedKey);
  const draftBoardEmpty = !actions.some(Boolean);
  useEffect(() => {
    const scope = `${liveSeriesFormat}:${gameNumber}:`;
    const changedForThisGame = lastPlannedKeyRef.current !== plannedKey && lastPlannedKeyRef.current.startsWith(scope);
    lastPlannedKeyRef.current = plannedKey;
    if (!changedForThisGame || !draftBoardEmpty || !plannedSelection) return;
    setOurMapSide(plannedSelection.ourMapSide);
    setOurIsFirstPick(plannedSelection.ourIsFirstPick);
    // `plannedKey` holds every planned value used here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plannedKey]);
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

  // The coach's own series. A pro replay on screen is not it, so a replay falls back to the saved session.
  const coachSeries = useMemo(() => {
    if (!activeReplayGame) return { gameNumber, liveSeriesFormat, burnedFearless, actions, seriesScore };
    const snap = preReplaySnapshotRef.current;
    return snap && snap.ourTeamId === ourTeamId && snap.oppTeamId === oppTeamId
      ? snap
      : {
          gameNumber: 1,
          liveSeriesFormat,
          burnedFearless: [] as FearlessBurnRecord[],
          actions: [] as string[],
          seriesScore: { our: 0, opp: 0 },
        };
  }, [
    activeReplayGame,
    gameNumber,
    liveSeriesFormat,
    burnedFearless,
    actions,
    seriesScore,
    ourTeamId,
    oppTeamId,
  ]);
  const seriesProgress = useMemo(
    () =>
      readSeriesProgress({
        gameNumber: coachSeries.gameNumber,
        burnedFearless: coachSeries.burnedFearless,
        ourTeamId: ourTeam.team_id,
        oppTeamId: oppTeam.team_id,
        resolveRoles: (champions, side) =>
          Object.fromEntries(
            resolveTeamRolesAndFlex(
              champions,
              model,
              side === "our" ? ourTeam : oppTeam,
              side === "our" ? effectiveOurLineup : oppLineup
            ).resolvedPicks.map((p) => [p.primaryRole, p.champion])
          ),
      }),
    [coachSeries.gameNumber, coachSeries.burnedFearless, ourTeam, oppTeam, effectiveOurLineup, oppLineup, model]
  );
  liveProgressRef.current = { format: coachSeries.liveSeriesFormat, progress: seriesProgress };
  // What every screen shows: the coach's plan with the finished games as they were really played.
  const shownBo5Plans = useMemo(
    () => applySeriesProgress(bo5Plans, coachSeries.liveSeriesFormat === "bo5" ? seriesProgress : null),
    [bo5Plans, coachSeries.liveSeriesFormat, seriesProgress]
  );
  const shownBo3Plans = useMemo(
    () => applySeriesProgress(bo3Plans, coachSeries.liveSeriesFormat === "bo3" ? seriesProgress : null),
    [bo3Plans, coachSeries.liveSeriesFormat, seriesProgress]
  );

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
      // A plan refilled between games depends on what was played, so a reload cannot rebuild it from scratch.
      const { format: liveFmt, progress } = liveProgressRef.current;
      const hasCustomBo5 =
        bo5UserEditedRef.current || bo5FillStrategy !== DEFAULT_FILL_STRATEGY || (progress !== null && liveFmt === "bo5");
      const hasCustomBo3 =
        bo3UserEditedRef.current || bo3FillStrategy !== DEFAULT_FILL_STRATEGY || (progress !== null && liveFmt === "bo3");
      if (!hasCustomBo5 && !hasCustomBo3) {
        const existingRaw = window.sessionStorage.getItem(SERIES_PLANS_KEY);
        if (existingRaw) {
          const existing = JSON.parse(existingRaw) as { key?: string };
          if (existing.key !== currentPair) {
            window.sessionStorage.removeItem(SERIES_PLANS_KEY);
          }
        }
        return;
      }
      window.sessionStorage.setItem(
        SERIES_PLANS_KEY,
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
  const [resumable, setResumable] = useState<SavedSeries | null>(null);
  const teamNameOf = (id: string) => teamsIndex.teams.find((tm) => tm.team_id === id)?.team_name ?? "Saved team";
  // Runs after every restore effect of the first render, so a held press acts on the restored session.
  useEffect(() => {
    const timer = window.setTimeout(releaseEarlyClicks, 0);
    return () => window.clearTimeout(timer);
  }, []);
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
      saveLiveSession(payload);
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
    // A shared link opens exactly what was shared; anything else may offer the series another tab left.
    if (!params.get("s")) setResumable(findResumableSeries());
    const rawInitialWs: ActiveWorkspace = wsParam ? normalizeWorkspace(wsParam) : "prep";
    const initialWs: ActiveWorkspace = rawInitialWs === "bo3" ? "plan" : rawInitialWs;
    if (wsParam) {
      setWorkspace(initialWs);
    }
    setLinkedScreenReady(true);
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
                  SERIES_PLANS_KEY,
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
      const seriesRaw = window.sessionStorage.getItem(SERIES_PLANS_KEY);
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

    // Restore the active game & Fearless vault on reload. Outside Live Draft only a series that has started is
    // restored, and never against a format that the URL asks for.
    {
      try {
        const sessRaw = window.sessionStorage.getItem(LIVE_SESSION_KEY);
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
          const started = hasStarted({ acts: sess.acts ?? [], burn: sess.burn ?? [] });
          const urlFmt = rawInitialWs === "bo3" ? "bo3" : fmtParam;
          const restoreHere = initialWs === "draft" || (started && (!urlFmt || urlFmt === sess.fmt));
          if (restoreHere && sess.key === `${targetOur}:${targetOpp}`) {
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
    nextConfig?: { nextMapSide?: MapSide; nextIsFirstPick?: boolean; nextPlans?: Bo5GamePlan[] }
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
    const nextSelection = {
      ourMapSide: nextConfig?.nextMapSide ?? (ourWon ? ourMapSide : "blue"),
      ourIsFirstPick: nextConfig?.nextIsFirstPick ?? ourIsFirstPick,
    };
    const replanned = nextConfig?.nextPlans;
    const syncPlanList = (list: Bo5GamePlan[]): Bo5GamePlan[] =>
      (replanned ?? list).map((gp) => {
        if (gp.gameNumber === gameNumber) {
          return {
            ...gp,
            ourMapSide,
            ourIsFirstPick,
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
          const isNext = gp.gameNumber === gameNumber + 1;
          return {
            ...gp,
            ...(isNext ? nextSelection : {}),
            ourPicks: cleanedOur,
            oppExpected: cleanedOpp,
          };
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
        // A refilled plan still belongs to its fill button; anything else counts as edited by hand.
        if (!replanned) setBo3FillStrategy(null);
      }
    } else {
      syncedActivePlans = syncPlanList(bo5Plans);
      bo5UserEditedRef.current = true;
      setBo5Plans(syncedActivePlans);
      if (!replanned) setBo5FillStrategy(null);
    }

    setCompletedSeriesGames((prev) => ({
      ...prev,
      [gameNumber]: {
        gameNumber,
        ourMapSide,
        ourIsFirstPick,
        actions: actions.slice(),
        winner: ourWon ? "us" : "opp",
      },
    }));
    setInspectedDraftGame(null);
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
    setOurMapSide(nextSelection.ourMapSide);
    setOurIsFirstPick(nextSelection.ourIsFirstPick);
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
    // A reset is one more step to undo. A replay board is not the coach's draft, so it leaves no step behind.
    setDraftUndoStack((prev) => (hadAny && !prevReplay ? [...prev.slice(-29), snapshot] : []));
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
            else setDraftUndoStack((prev) => prev.slice(0, -1));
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
    const undoSeries = () => {
      setActions(actions);
      setDraftBranches(draftBranches);
      setDraftBranchNames(draftBranchNames);
      setBurnedFearless(burnedFearless);
      setPriorSeriesBans(priorSeriesBans);
      setSeriesScore(seriesScore);
      setCompletedSeriesGames(completedSeriesGames);
      setLastGameWinner(lastGameWinner);
      setGameNumber(gameNumber);
      setOurMapSide(ourMapSide);
      setOurIsFirstPick(ourIsFirstPick);
      setActiveReplayGame(activeReplayGame);
      setActiveBlueprint(activeBlueprint);
    };
    const hadSeries = actions.some(Boolean) || burnedFearless.length > 0;
    const capturedPair = `${ourTeamIdRef.current}:${oppTeamIdRef.current}`;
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
    setCompletedSeriesGames({});
    setInspectedDraftGame(null);
    setLastGameWinner(null);
    setGameNumber(1);
    setOurMapSide("blue");
    setOurIsFirstPick(true);
    setActiveReplayGame(null);
    setActiveBlueprint(null);
    toast.info("Series reset to Game 1 (Hard Fearless Vault cleared)", {
      id: "series-reset",
      duration: hadSeries ? 7000 : 2400,
      ...(hadSeries
        ? {
            action: {
              label: t(locale, "undo_btn"),
              onClick: () => {
                if (`${ourTeamIdRef.current}:${oppTeamIdRef.current}` === capturedPair) undoSeries();
              },
            },
          }
        : {}),
    });
  }, [
    actions,
    draftBranches,
    draftBranchNames,
    burnedFearless,
    priorSeriesBans,
    seriesScore,
    completedSeriesGames,
    lastGameWinner,
    gameNumber,
    ourMapSide,
    ourIsFirstPick,
    activeReplayGame,
    activeBlueprint,
    locale,
  ]);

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
        setCompletedSeriesGames({});
        setInspectedDraftGame(null);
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
    const boardHasPicks = coachSeries.actions.some(Boolean);
    const launch = resolvePlannerLaunch({
      targetGame: clampedGameNum,
      liveGame: coachSeries.gameNumber,
      progress: seriesProgress,
      boardHasPicks,
    });
    if (launch === "already_played") {
      toast.info(`Game ${clampedGameNum} is already played. Its picks stay locked.`, { id: "planner-launch" });
      return;
    }
    if (launch === "not_yet") {
      const winsNeeded = launchedFmt === "bo3" ? 2 : 3;
      const isOver = Math.max(coachSeries.seriesScore.our, coachSeries.seriesScore.opp) >= winsNeeded;
      toast.info(
        isOver
          ? "This series is over. Press New Series in Draft to start another one."
          : `Game ${coachSeries.gameNumber} is still open. Lock its result before you draft Game ${clampedGameNum}.`,
        { id: "planner-launch" }
      );
      return;
    }
    if (launch === "resume") {
      if (activeReplayGame) handleCloseReplay();
      if (!boardHasPicks && selection) {
        setOurMapSide(selection.ourMapSide);
        setOurIsFirstPick(selection.ourIsFirstPick);
      }
      setActiveBlueprint(plannedOurPicks ?? null);
      setActiveBlueprintFormat(launchedFmt === "bo3" ? "bo3" : "bo5");
      navigateWorkspace("draft");
      const burnedCount = seriesProgress?.burned.length ?? 0;
      toast.success(
        `Back in Game ${clampedGameNum} · ${coachSeries.actions.filter(Boolean).length}/20 · ${burnedCount} champions burned.`,
        { id: "planner-launch" }
      );
      return;
    }
    const replaced = boardHasPicks && !activeReplayGame
      ? {
          gameNumber,
          ourMapSide,
          ourIsFirstPick,
          burnedFearless,
          priorSeriesBans,
          actions,
          ourRoleOverrides,
          oppRoleOverrides,
          activeBlueprint,
          activeBlueprintFormat,
          seriesScore,
          lastGameWinner,
        }
      : null;
    const safePriorBurns =
      launchedFmt === "bo1"
        ? []
        : priorBurns.filter((b) => b.gameNumber < clampedGameNum).map((b) => ({ ...b, planned: true }));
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
      `Launched Game ${clampedGameNum} in Live Draft (${selLabel}${safePriorBurns.length} prior champions burned).`,
      replaced
        ? {
            duration: 7000,
            action: {
              label: t(locale, "undo_btn"),
              onClick: () => {
                setGameNumber(replaced.gameNumber);
                setOurMapSide(replaced.ourMapSide);
                setOurIsFirstPick(replaced.ourIsFirstPick);
                setBurnedFearless(replaced.burnedFearless);
                setPriorSeriesBans(replaced.priorSeriesBans);
                setActions(replaced.actions);
                setOurRoleOverrides(replaced.ourRoleOverrides);
                setOppRoleOverrides(replaced.oppRoleOverrides);
                setActiveBlueprint(replaced.activeBlueprint);
                setActiveBlueprintFormat(replaced.activeBlueprintFormat);
                setSeriesScore(replaced.seriesScore);
                setLastGameWinner(replaced.lastGameWinner);
              },
            },
          }
        : undefined
    );
  };

  /** First-screen example: Game 1 of this matchup is over and lost, and the between-game screen opens. */
  const handleLostGameOneExample = useCallback(() => {
    const format: "bo3" | "bo5" = liveSeriesFormat === "bo3" ? "bo3" : "bo5";
    const context = { ourTeam, oppTeam, model, ourLineup: effectiveOurLineup, oppLineup };
    const plans = format === "bo3" ? bo3Plans : bo5Plans;
    const fallback = () =>
      autoFillBo5Series("comfort_first", ourTeam, oppTeam, model, effectiveOurLineup, oppLineup, format)[0];
    const game = exampleGameOne({ ...context, plan: plans[0] }) ?? exampleGameOne({ ...context, plan: fallback() });
    if (!game) return;
    const hadSeries = actions.some(Boolean) || burnedFearless.length > 0;
    // Keeps the coach's own series one Undo away.
    handleResetSeries();
    if (!hadSeries) toast.dismiss("series-reset");
    setLiveSeriesFormat(format);
    setActions(game.actions);
    setOurIsFirstPick(game.ourIsFirstPick);
    setOurMapSide(plans[0]?.ourMapSide ?? "blue");
    setOurRoleOverrides(game.ourRoles);
    setOppRoleOverrides(game.oppRoles);
    setOpenTransition({ ourWon: false });
    navigateWorkspace("draft");
  }, [
    liveSeriesFormat,
    bo3Plans,
    bo5Plans,
    ourTeam,
    oppTeam,
    model,
    effectiveOurLineup,
    oppLineup,
    actions,
    burnedFearless,
    handleResetSeries,
    navigateWorkspace,
  ]);
  const handleTransitionOpened = useCallback(() => setOpenTransition(null), []);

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
              planned: true,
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
              planned: true,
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
          ? shownBo3Plans.slice(0, 3)
          : workspace === "plan"
            ? shownBo5Plans.slice(0, 5)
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
      ourLineup: effectiveOurLineup,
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
      ourLineup: effectiveOurLineup,
      oppLineup,
      gameNumber,
      selector: rofsSelector,
      burnedFearless: burnedSet,
      selection: { ourMapSide, ourIsFirstPick },
      model,
      empirical2026: teamsIndex.empirical_2026_first_selection,
      locale,
    });
    const macroRead = computeLiveMacroPlanRead({
      ourTeam,
      oppTeam,
      ourLineup: effectiveOurLineup,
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
      ourLineup: effectiveOurLineup,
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
      ourLineup: effectiveOurLineup,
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
      objectives: macroRead.objectives,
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
    effectiveOurLineup,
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

  return {
    isFullStage,
    ourTeam,
    oppTeam,
    effectiveRosterSeason,
    activeReplayGame,
    ourLineup,
    teamsIndex,
    oppLineupBase,
    handleChangeRosterSeason,
    resumable,
    actions,
    burnedFearless,
    teamNameOf,
    liveSessionHydratedRef,
    setResumable,
    isPrepHub,
    locale,
    workspace,
    navigateWorkspace,
    handleOpenPatchIntel,
    patchIntel,
    handleOpenFilmRoom,
    effectiveOurLineup,
    oppLineup,
    shownBo5Plans,
    shownBo3Plans,
    playerChampOverrides,
    setPlayerDrawerTarget,
    setGlobalSwitcherSide,
    handleSelectOurTeam,
    handleSelectOppTeam,
    handleSelectMatchupPair,
    handleSwapTeams,
    handleLostGameOneExample,
    liveSeriesFormat,
    handleChangeLiveSeriesFormat,
    setScoutingSliceFocus,
    handleInspectEvidence,
    handleLoadShowcaseGame,
    setActiveReplayGame,
    setReplayAuditOpen,
    setActions,
    setAutoOpponent,
    setWhiteboardOpen,
    coachNotes,
    handleAddCoachNote,
    handleDeleteCoachNote,
    scrimIntel,
    handleAddScrimIntel,
    handleAddScrimIntelBatch,
    handleDeleteScrimIntel,
    showcaseSeries,
    model,
    poolOverrides,
    handleSetPoolOverride,
    handleClearMatchupPoolOverrides,
    validationReport,
    teamCache,
    fetchTeamIfNeeded,
    setMethodologyOpen,
    seasonTeamsIndex,
    ourSeasonLineup,
    oppSeasonLineup,
    handleSwapSub,
    loadingTeamId,
    scoutingSliceFocus,
    filmMatches,
    filmMode,
    ensureFilmLoaded,
    playerLabFocus,
    activeOurPracticeAdditions,
    handleAddPracticeChamps,
    handleRemovePracticeChamp,
    handleClearPracticeChamps,
    activeOurVetoedPracticeKeys,
    handleVetoPracticeChamp,
    handleClearVetoedPractice,
    handleChangeBo3Plans,
    handleChangeBo5Plans,
    stageRules,
    bo3FillStrategy,
    bo5FillStrategy,
    setBo3FillStrategy,
    setBo5FillStrategy,
    coachSeries,
    seriesProgress,
    handleLaunchFromPlanner,
    completedSeriesGames,
    inspectedDraftGame,
    setInspectedDraftGame,
    gameNumber,
    seriesScore,
    ourMapSide,
    chooseOurMapSide,
    ourIsFirstPick,
    chooseOurFirstPick,
    schedule,
    draftUndoStack,
    setDraftUndoStack,
    draftRedoStack,
    setDraftRedoStack,
    draftCoachFocus,
    setDraftCoachFocus,
    draftAiRankMode,
    setDraftAiRankMode,
    ourRoleOverrides,
    setOurRoleOverrides,
    oppRoleOverrides,
    setOppRoleOverrides,
    priorSeriesBans,
    handleCompleteGame,
    handleResetGame,
    handleResetSeries,
    handleTryGame3Fearless,
    openTransition,
    handleTransitionOpened,
    handleCloseReplay,
    replayAuditOpen,
    autoOpponent,
    activeBlueprint,
    activeBlueprintFormat,
    setActiveBlueprint,
    draftBranches,
    setDraftBranches,
    draftBranchNames,
    setDraftBranchNames,
    comfortSlider,
    setComfortSlider,
    top5Pct,
    winLogLoss,
    eloSideLogLoss,
    cmdSearchOpen,
    setCmdSearchOpen,
    allTeamIds,
    setPlayerLabFocus,
    handleSimulateFilmMatch,
    globalSwitcherSide,
    evidenceSelection,
    setEvidenceSelection,
    filmRoomQuery,
    setFilmRoomQuery,
    patchDrawer,
    setPatchDrawer,
    methodologyOpen,
    tourOpen,
    setTourOpen,
    whiteboardOpen,
    stageSheetData,
    lastGameWinner,
    handleAddStageRule,
    handleDeleteStageRule,
    handleImportCoachPack,
    setPrintReady,
    playerDrawerTarget,
    handleSetPlayerChampOverride,
    handleResetPlayerOverrides,
    persistedRosterSwaps,
    handleSwapRosterPlayer,
    handleToggleTargetBanPin,
    shortcutsOpen,
    setShortcutsOpen,
    isDark,
    theme,
    toolsMenuOpen,
    showTourInvite,
    handleOpenCommandSearch,
    handleToggleTheme,
    setToolsMenuOpen,
    handleStartTour,
    handleShareLink,
  };
}

export type DriftAppVm = ReturnType<typeof useDriftApp>;
