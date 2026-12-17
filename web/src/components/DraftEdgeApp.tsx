"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  BarChart3,
  Compass,
  Film,
  Home,
  Layers,
  PanelLeft,
  Printer,
  Search,
  Share2,
  ShieldCheck,
  Swords,
  TrendingUp,
  UserCheck,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import { Bo5SeriesPlanner } from "./Bo5SeriesPlanner";
import { ChampionFilmRoomModal } from "./ChampionFilmRoomModal";
import { CommandSearchModal } from "./CommandSearchModal";
import { DraftCockpitView } from "./DraftCockpitView";
import { EvidenceDrawer } from "./EvidenceDrawer";
import { HomeCommandCenter } from "./HomeCommandCenter";
import { MethodologyDrawer } from "./MethodologyDrawer";
import { PatchIntelDrawer } from "./PatchIntelDrawer";
import { PlayerIntelligenceView, type PlayerLabExternalFocus } from "./PlayerIntelligenceView";
import { PrintableStageSheet } from "./PrintableStageSheet";
import { ScoutingWorkspace } from "./ScoutingWorkspace";
import { TeamCrest } from "./TacticalPrimitives";
import { TeamSwitcherModal } from "./TeamSwitcherModal";
import {
  advise2026FirstSelection,
  autoFillBo5Series,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  decodeScenarioFromQuery,
  detectDuoLockThreats,
  encodeScenarioToQuery,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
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
  hydrateMatchFilmBundle,
  hydrateShowcaseSeriesToFilm,
} from "@/lib/film-room";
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
  PatchIntelBundle,
  PlayerProfile,
  Role,
  ScenarioKey,
  ShowcaseSeries,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "@/lib/types";

interface DraftEdgeAppProps {
  teamsIndex: TeamsIndexBundle;
  initialTeams: Record<string, TeamDossier>;
  defaultOurTeamId: string;
  defaultOppTeamId: string;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  validationReport: ValidationReportBundle;
  patchIntel: PatchIntelBundle;
}

export function DraftEdgeApp({
  teamsIndex,
  initialTeams,
  defaultOurTeamId,
  defaultOppTeamId,
  model,
  showcaseSeries,
  validationReport,
  patchIntel,
}: DraftEdgeAppProps) {
  const [workspace, setWorkspace] = useState<ActiveWorkspace>("home");
  const [locale, setLocale] = useState<Locale>("en");
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [globalSwitcherSide, setGlobalSwitcherSide] = useState<"our" | "opp" | null>(null);
  const [cmdSearchOpen, setCmdSearchOpen] = useState(false);
  const [playerLabFocus, setPlayerLabFocus] = useState<PlayerLabExternalFocus | null>(null);
  const [scoutingSliceFocus, setScoutingSliceFocus] = useState<{
    subTab?: ScoutingSubTab;
    scenario?: ScenarioKey;
    nonce: number;
  } | null>(null);
  const [autoOpponent, setAutoOpponent] = useState(false);
  const [replayAuditOpen, setReplayAuditOpen] = useState(false);
  const [coachNotes, setCoachNotes] = useState<CoachNote[]>([]);

  useEffect(() => {
    setCoachNotes(loadCoachNotes());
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
    }
  }, []);

  const handleOpenCommandSearch = useCallback(() => {
    setCmdSearchOpen(true);
    void ensureFilmLoaded();
  }, [ensureFilmLoaded]);

  // Global Cmd+K / Ctrl+K shortcut for instant Omni-Search (Teams, Players, Champions, Tournaments, Matches)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdSearchOpen((prev) => {
          const next = !prev;
          if (next) void ensureFilmLoaded();
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ensureFilmLoaded]);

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
  const ourReqRef = useRef(0);
  const oppReqRef = useRef(0);
  const [activeReplayGame, setActiveReplayGame] = useState<{
    series: ShowcaseSeries;
    gameIdx: number;
  } | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<Partial<Record<Role, string>> | null>(null);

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

  const handleOpenFilmRoom = useCallback(
    (q: FilmRoomQuery) => {
      setEvidenceSelection(null);
      setPatchDrawer((prev) => (prev.open ? { ...prev, open: false } : prev));
      setFilmRoomQuery(q);
      if (q.teamId) void fetchTeamIfNeeded(q.teamId);
      void ensureFilmLoaded();
    },
    [ensureFilmLoaded, fetchTeamIfNeeded]
  );

  const handleSelectOurTeam = useCallback(
    async (tid: string) => {
      const reqId = ++ourReqRef.current;
      const loaded = await fetchTeamIfNeeded(tid);
      if (reqId !== ourReqRef.current || !loaded) return;
      setOurTeamId(tid);
      setActions(Array(20).fill(""));
      setBurnedFearless([]);
      setPriorSeriesBans({});
      setGameNumber(1);
      setActiveReplayGame(null);
      setActiveBlueprint(null);
    },
    [fetchTeamIfNeeded]
  );

  const handleSelectOppTeam = useCallback(
    async (tid: string) => {
      const reqId = ++oppReqRef.current;
      const loaded = await fetchTeamIfNeeded(tid);
      if (reqId !== oppReqRef.current || !loaded) return;
      setOppTeamId(tid);
      setActions(Array(20).fill(""));
      setBurnedFearless([]);
      setPriorSeriesBans({});
      setGameNumber(1);
      setActiveReplayGame(null);
      setActiveBlueprint(null);
    },
    [fetchTeamIfNeeded]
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

  // Bo5 Series Planner State
  const [bo5Plans, setBo5Plans] = useState<Bo5GamePlan[]>(() =>
    autoFillBo5Series("comfort_first", ourTeam, oppTeam, model)
  );

  useEffect(() => {
    setBo5Plans(autoFillBo5Series("comfort_first", ourTeam, oppTeam, model));
  }, [ourTeam.team_id, oppTeam.team_id, model]);

  // Live Fearless Draft Cockpit State
  const [gameNumber, setGameNumber] = useState<number>(1);
  const [ourMapSide, setOurMapSide] = useState<MapSide>("blue");
  const [ourIsFirstPick, setOurIsFirstPick] = useState<boolean>(true);
  const [actions, setActions] = useState<string[]>(() => Array(20).fill(""));
  const [burnedFearless, setBurnedFearless] = useState<FearlessBurnRecord[]>([]);
  const [priorSeriesBans, setPriorSeriesBans] = useState<Record<string, string[]>>({});
  const [comfortSlider, setComfortSlider] = useState<number>(50);

  // Restore shareable URL scenario on mount if `?s=...` is present
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("s");
    if (!raw) return;
    const decoded = decodeScenarioFromQuery(raw);
    if (!decoded) return;
    (async () => {
      await Promise.all([fetchTeamIfNeeded(decoded.our), fetchTeamIfNeeded(decoded.opp)]);
      setOurTeamId(decoded.our);
      setOppTeamId(decoded.opp);
      setGameNumber(decoded.g || 1);
      setOurMapSide(decoded.side || "blue");
      setOurIsFirstPick(decoded.fp === 1);
      const padded = Array(20).fill("");
      decoded.acts.slice(0, 20).forEach((c, i) => {
        padded[i] = c;
      });
      setActions(padded);
      setBurnedFearless(decoded.burn || []);
      setComfortSlider(decoded.cw ?? 50);
      setWorkspace("cockpit");
    })();
  }, [fetchTeamIfNeeded]);

  const schedule = useMemo(() => {
    const fpTeam = ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id;
    const spTeam = ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id;
    return build20TurnSchedule(fpTeam, spTeam);
  }, [ourIsFirstPick, ourTeam.team_id, oppTeam.team_id]);

  const handleSwapTeams = () => {
    const prevOur = ourTeamId;
    setOurTeamId(oppTeamId);
    setOppTeamId(prevOur);
    setActiveReplayGame(null);
    setActiveBlueprint(null);
  };

  const handleCompleteGame = (ourWon: boolean) => {
    if (gameNumber >= 5) {
      toast.info(t(locale, "series_complete_badge"));
      return;
    }
    const newBurns: FearlessBurnRecord[] = [];
    const nextPriorBans: Record<string, string[]> = {
      [ourTeam.team_id]: [...(priorSeriesBans[ourTeam.team_id] ?? [])],
      [oppTeam.team_id]: [...(priorSeriesBans[oppTeam.team_id] ?? [])],
    };

    schedule.forEach((slot, idx) => {
      const ch = actions[idx];
      if (!ch) return;
      if (slot.type === "pick") {
        newBurns.push({ champion: ch, gameNumber, teamId: slot.teamId });
      } else if (slot.type === "ban") {
        const arr = nextPriorBans[slot.teamId] ?? [];
        if (!arr.includes(ch)) arr.push(ch);
        nextPriorBans[slot.teamId] = arr;
      }
    });

    setBurnedFearless((prev) => [...prev, ...newBurns]);
    setPriorSeriesBans(nextPriorBans);
    setGameNumber((g) => Math.min(5, g + 1));
    setActions(Array(20).fill(""));
    setActiveReplayGame(null);
    if (!ourWon) {
      setOurMapSide("blue");
    }
    toast.success(
      locale === "tr"
        ? `Maç ${gameNumber} kilitlendi (${newBurns.length} şampiyon Fearless kasasına eklendi).`
        : `Game ${gameNumber} locked (${newBurns.length} champions added to Hard Fearless Vault).`
    );
  };

  const handleResetGame = () => {
    setActions(Array(20).fill(""));
    setActiveReplayGame(null);
  };

  const handleLoadShowcaseGame = async (
    series: ShowcaseSeries,
    gameIdx: number,
    openAudit = false
  ) => {
    const gm = series.games[gameIdx];
    if (!gm) return;
    await Promise.all([fetchTeamIfNeeded(series.team1_id), fetchTeamIfNeeded(series.team2_id)]);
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
    for (let gi = 0; gi < gameIdx; gi++) {
      const prevG = series.games[gi];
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
    setActiveBlueprint(null);
    setAutoOpponent(false);
    setReplayAuditOpen(openAudit);
    setActiveReplayGame({ series, gameIdx });

    const padded = Array(20).fill("");
    gm.draft_actions.slice(0, openAudit ? 20 : 12).forEach((da, idx) => {
      padded[idx] = da.champion;
    });
    setActions(padded);
    setWorkspace("cockpit");
    toast.success(
      openAudit
        ? `${series.score_summary} · G${gm.game_number} loaded with 20-Turn AI Audit`
        : `${series.score_summary} · G${gm.game_number} loaded (20-Turn Replay Scrubber active)`
    );
  };

  const handleSimulateFilmMatch = async (match: HydratedFilmMatch, focusTeamId?: string) => {
    await Promise.all([fetchTeamIfNeeded(match.team1Id), fetchTeamIfNeeded(match.team2Id)]);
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
    for (const prevM of orderedGames) {
      if (prevM.gameNumber >= match.gameNumber) continue;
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
    setActiveBlueprint(null);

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
    setWorkspace("cockpit");
    toast.success(
      locale === "tr"
        ? `${match.team1Name} vs ${match.team2Name} (G${match.gameNumber}) Canlı Drafta yüklendi${priorBurns.length > 0 ? ` (${priorBurns.length} Fearless kilitli)` : ""}.`
        : `Loaded ${match.team1Name} vs ${match.team2Name} (G${match.gameNumber}) in Live Draft${priorBurns.length > 0 ? ` (${priorBurns.length} Hard Fearless locked)` : ""}.`
    );
  };

  const handleLaunchFromPlanner = (
    targetGameNum: number,
    priorBurns: Array<{ champion: string; gameNumber: number; teamId: string }>,
    plannedOurPicks?: Partial<Record<Role, string>>
  ) => {
    setGameNumber(targetGameNum);
    setBurnedFearless(priorBurns);
    setPriorSeriesBans({});
    setActions(Array(20).fill(""));
    setActiveReplayGame(null);
    setActiveBlueprint(plannedOurPicks ?? null);
    setWorkspace("cockpit");
    toast.success(
      locale === "tr"
        ? `Maç ${targetGameNum} Canlı Drafta aktarıldı (${priorBurns.length} şampiyon Fearless kilitli).`
        : `Launched Game ${targetGameNum} in Live Draft (${priorBurns.length} prior champions burned).`
    );
  };

  const handleShareLink = () => {
    const encoded = encodeScenarioToQuery({
      our: ourTeam.team_id,
      opp: oppTeam.team_id,
      g: gameNumber,
      side: ourMapSide,
      fp: ourIsFirstPick ? 1 : 0,
      acts: actions,
      burn: burnedFearless,
      cw: comfortSlider,
    });
    const url = `${window.location.origin}${window.location.pathname}?s=${encoded}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => toast.success(t(locale, "copied")))
        .catch(() => toast.error("Clipboard access blocked."));
    } else {
      toast.info(url);
    }
  };

  // Compute Print Stage Sheet Props
  const stageSheetData = useMemo(() => {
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
    const activeSlot = schedule[nextIdx === -1 ? 19 : nextIdx];
    const isOurAct = activeSlot.teamId === ourTeam.team_id;
    const burnedSet = new Set(burnedFearless.map((b) => b.champion));

    const suggestions = recommendSlotActions({
      slot: activeSlot,
      actingTeam: isOurAct ? ourTeam : oppTeam,
      oppTeam: isOurAct ? oppTeam : ourTeam,
      actingLineup: isOurAct ? ourLineup : oppLineup,
      oppLineup: isOurAct ? oppLineup : ourLineup,
      actingPicks: isOurAct ? ourP : oppP,
      oppPicks: isOurAct ? oppP : ourP,
      actingBans: isOurAct ? ourB : oppB,
      unavailable: used,
      comfortSlider,
      model,
      limit: 3,
      locale,
    });

    const oppOpen = resolveTeamRolesAndFlex(oppP, model, oppTeam, oppLineup, locale).openRoleProbs;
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
    const macroRead = computeLiveMacroPlanRead({
      ourTeam,
      oppTeam,
      ourPicks: ourP,
      oppPicks: oppP,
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
      burnedFearless: burnedSet,
      comfortSlider,
      model,
      locale,
      gameNumber,
    });

    return {
      ourP,
      oppP,
      ourB,
      oppB,
      activeSlot,
      suggestions,
      duoThreats,
      fsAdvice,
      macroBullets: macroRead.bullets,
      draftEdge,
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
    ourMapSide,
    ourIsFirstPick,
    teamsIndex.empirical_2026_first_selection,
  ]);

  const top5Pct = (
    validationReport.backtest_2026.next_action_prediction.draftedge_full.top5 * 100
  ).toFixed(1);

  const navItems = [
    ["home", t(locale, "nav_home"), Home],
    ["scouting", t(locale, "nav_scouting"), Compass],
    ["players", t(locale, "nav_players"), UserCheck],
    ["planner", t(locale, "nav_planner"), Layers],
    ["cockpit", t(locale, "nav_cockpit"), Swords],
  ] as const;

  // Full-stage Broadcast mode when inside Live Draft: sidebar collapses so the arena claims 100% viewport width!
  const isFullStage = workspace === "cockpit";

  return (
    <>
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#09090B] text-[#FAFAFA] print:hidden">
        {/* ================= DESKTOP LEFT SIDEBAR RAIL (Hidden in Full-Stage Live Draft!) ================= */}
        {!isFullStage && (
          <aside className="hidden lg:flex lg:w-[244px] lg:shrink-0 lg:flex-col lg:sticky lg:top-0 lg:h-screen border-r border-white/[0.06] bg-[#0D0D10] px-3.5 py-4 justify-between overflow-y-auto">
            <div className="space-y-5">
              {/* Brand Mark + Patch Pill */}
              <div className="flex items-center justify-between gap-2 px-1.5">
                <button
                  type="button"
                  onClick={() => setWorkspace("home")}
                  className="flex items-center gap-2.5 text-left cursor-pointer group"
                >
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#09090B] font-display text-[13px] font-extrabold tracking-tighter">
                    DE
                  </div>
                  <span className="font-display text-[17px] font-bold tracking-[-0.03em] text-[#FAFAFA]">
                    DraftEdge
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                  }
                  title={t(locale, "patch_intel_subtitle")}
                  className="tactical-btn inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#D4D4D8] hover:bg-white/[0.12] hover:text-white cursor-pointer"
                >
                  <span>v{patchIntel.latest_patch}</span>
                </button>
              </div>

              {/* Global Omni-Search Trigger (Teams, Players, Champions, Tournaments, Matches — Ctrl+K) */}
              <button
                type="button"
                onClick={handleOpenCommandSearch}
                className="tactical-btn flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141418] px-3 py-2 text-left text-[12px] text-[#8E8E99] hover:border-white/20 hover:bg-[#19191F] hover:text-white cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 min-w-0 truncate">
                  <Search className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
                  <span className="truncate">
                    {locale === "tr" ? "Takım, oyuncu, maç ara..." : "Search teams, players..."}
                  </span>
                </span>
                <kbd className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
                  Ctrl K
                </kbd>
              </button>

              {/* Global Matchup Context Selector (Single Source of Truth — Zero Native <select>!) */}
              <div className="rounded-xl bg-[#141418] p-2.5 space-y-1.5 border border-white/[0.05]">
                <div className="flex items-center justify-between px-1 text-[11px] font-medium text-[#71717A]">
                  <span>{locale === "tr" ? "Aktif Eşleşme" : "Active Matchup"}</span>
                  <button
                    type="button"
                    onClick={handleSwapTeams}
                    title={t(locale, "swap_teams")}
                    className="rounded p-1 text-[#8E8E99] hover:bg-white/[0.08] hover:text-white cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setGlobalSwitcherSide("our")}
                  className="tactical-btn flex w-full items-center gap-2 rounded-lg bg-white/[0.035] px-2.5 py-2 text-left hover:bg-white/[0.075] cursor-pointer"
                >
                  <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-semibold text-[#FAFAFA] leading-tight">
                      {ourTeam.team_name}
                    </div>
                    <div className="text-[10.5px] text-[#60A5FA]">{t(locale, "our_team")}</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setGlobalSwitcherSide("opp")}
                  className="tactical-btn flex w-full items-center gap-2 rounded-lg bg-white/[0.035] px-2.5 py-2 text-left hover:bg-white/[0.075] cursor-pointer"
                >
                  <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-semibold text-[#FAFAFA] leading-tight">
                      {oppTeam.team_name}
                    </div>
                    <div className="text-[10.5px] text-[#F87171]">{t(locale, "opponent")}</div>
                  </div>
                </button>
              </div>

              {/* Primary Workspace Navigation */}
              <nav aria-label="Primary workspaces" className="space-y-0.5">
                {navItems.map(([id, label, Icon]) => {
                  const active = workspace === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setWorkspace(id)}
                      className={`tactical-btn flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium cursor-pointer ${
                        active
                          ? "bg-white/[0.09] text-white font-semibold"
                          : "text-[#A1A1AA] hover:bg-white/[0.04] hover:text-[#FAFAFA]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-[#60A5FA]" : "text-[#71717A]"
                        }`}
                      />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </nav>

              {/* Intelligence Drawers (Direct 1-Click Access, No Nav Clutter) */}
              <div className="border-t border-white/[0.06] pt-4 space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    handleOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                  }
                  className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12.5px] text-[#A1A1AA] hover:bg-white/[0.04] hover:text-white cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <TrendingUp className="h-3.5 w-3.5 text-[#71717A]" />
                    <span className="truncate">{t(locale, "patch_intel_btn")}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#71717A]">
                    {patchIntel.patches.length}p
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenFilmRoom({})}
                  className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12.5px] text-[#A1A1AA] hover:bg-white/[0.04] hover:text-white cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <Film className="h-3.5 w-3.5 text-[#71717A]" />
                    <span className="truncate">
                      {locale === "tr" ? "Maç Film Odası" : "Match Film Room"}
                    </span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#71717A]">
                    {validationReport.hygiene.valid_finished_games}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setMethodologyOpen(true)}
                  className="tactical-btn flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12.5px] text-[#A1A1AA] hover:bg-white/[0.04] hover:text-white cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5 truncate">
                    <BarChart3 className="h-3.5 w-3.5 text-[#71717A]" />
                    <span className="truncate">{t(locale, "nav_methodology")}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#34D399]">{top5Pct}%</span>
                </button>
              </div>
            </div>

            {/* Bottom Utility Cluster */}
            <div className="border-t border-white/[0.06] pt-3 flex items-center justify-between gap-1.5">
              <div className="inline-flex rounded-lg bg-[#141418] p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setLocale("en")}
                  className={`rounded-md px-2 py-1 cursor-pointer ${
                    locale === "en" ? "bg-white/14 text-white font-semibold" : "text-[#71717A]"
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => setLocale("tr")}
                  className={`rounded-md px-2 py-1 cursor-pointer ${
                    locale === "tr" ? "bg-white/14 text-white font-semibold" : "text-[#71717A]"
                  }`}
                >
                  TR
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => window.print()}
                  title={t(locale, "print_stage_sheet")}
                  className="tactical-btn rounded-lg p-1.5 text-[#8E8E99] hover:bg-white/[0.06] hover:text-white cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleShareLink}
                  title={t(locale, "copy_scenario_link")}
                  className="tactical-btn rounded-lg p-1.5 text-[#8E8E99] hover:bg-white/[0.06] hover:text-white cursor-pointer"
                >
                  <Share2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </aside>
        )}

        {/* ================= MAIN CONTENT SHELL ================= */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Compact Top Bar: Always shown on Mobile (< lg) AND in Full-Stage Broadcast Live Draft! */}
          <header
            className={`sticky top-0 z-40 border-b border-white/[0.06] luxury-glass ${
              isFullStage ? "block" : "lg:hidden"
            }`}
          >
            <div className="mx-auto flex h-12 max-w-[1600px] items-center justify-between gap-2 px-3 sm:px-5">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setWorkspace("home")}
                  className="flex items-center gap-2 shrink-0 text-left cursor-pointer"
                >
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-white text-[#09090B] font-display text-[11px] font-extrabold">
                    DE
                  </div>
                  <span className="font-display text-[15px] font-bold tracking-tight text-[#FAFAFA]">
                    DraftEdge
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                  }
                  className="hidden sm:inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-[#D4D4D8] hover:bg-white/[0.12] cursor-pointer"
                >
                  <TrendingUp className="h-3 w-3 text-[#60A5FA]" />
                  <span>v{patchIntel.latest_patch}</span>
                </button>
              </div>

              {/* Desktop inline workspace pill switcher during Full-Stage Live Draft */}
              {isFullStage && (
                <nav
                  aria-label="Primary workspaces"
                  className="hidden md:flex items-center gap-0.5 rounded-lg bg-white/[0.04] p-0.5"
                >
                  {navItems.map(([id, label, Icon]) => {
                    const active = workspace === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setWorkspace(id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                          active
                            ? "bg-white text-[#09090B] font-semibold"
                            : "text-[#A1A1AA] hover:text-white"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </nav>
              )}

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenCommandSearch}
                  title={locale === "tr" ? "Genel Arama (Ctrl+K)" : "Global Search (Ctrl+K)"}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-md bg-white/[0.06] px-2.5 py-1 text-[11.5px] text-[#D4D4D8] hover:bg-white/12 hover:text-white cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5 text-[#60A5FA]" />
                  <span className="hidden sm:inline">
                    {locale === "tr" ? "Ara" : "Search"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMethodologyOpen(true)}
                  className="tactical-btn inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] text-[#D4D4D8] hover:bg-white/10 cursor-pointer"
                >
                  <BarChart3 className="h-3.5 w-3.5 text-[#60A5FA]" />
                  <span className="font-mono text-[#34D399]">{top5Pct}%</span>
                </button>
                <div className="inline-flex rounded-md bg-white/[0.05] p-0.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setLocale("en")}
                    className={`rounded px-1.5 py-0.5 cursor-pointer ${
                      locale === "en" ? "bg-white/15 font-semibold text-white" : "text-[#8E8E99]"
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocale("tr")}
                    className={`rounded px-1.5 py-0.5 cursor-pointer ${
                      locale === "tr" ? "bg-white/15 font-semibold text-white" : "text-[#8E8E99]"
                    }`}
                  >
                    TR
                  </button>
                </div>
                {isFullStage && (
                  <>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      title={t(locale, "print_stage_sheet")}
                      className="hidden sm:inline-flex rounded-md p-1.5 text-[#A1A1AA] hover:bg-white/[0.07] hover:text-white cursor-pointer"
                    >
                      <Printer className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleShareLink}
                      title={t(locale, "copy_scenario_link")}
                      className="hidden sm:inline-flex rounded-md p-1.5 text-[#A1A1AA] hover:bg-white/[0.07] hover:text-white cursor-pointer"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Mobile Horizontal Navigation Strip */}
            <div className="flex lg:hidden items-center gap-1 overflow-x-auto border-t border-white/[0.05] bg-[#0B0B0E] px-2.5 py-1.5">
              {navItems.map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setWorkspace(id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium cursor-pointer ${
                    workspace === id
                      ? "bg-white text-[#09090B] font-semibold"
                      : "text-[#A1A1AA]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  handleOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                }
                className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2.5 py-1 text-[11.5px] text-[#D4D4D8] cursor-pointer"
              >
                <PanelLeft className="h-3 w-3 text-[#60A5FA]" />
                <span>v{patchIntel.latest_patch}</span>
              </button>
            </div>
          </header>

          {/* Main Workspace Canvas */}
          <main
            className={`mx-auto w-full flex-1 px-4 sm:px-6 ${
              isFullStage ? "max-w-[1600px] py-4" : "max-w-[1280px] py-6"
            }`}
          >
            {workspace === "home" && (
              <HomeCommandCenter
                teamsIndex={teamsIndex}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                onNavigate={setWorkspace}
                onOpenMethodology={() => setMethodologyOpen(true)}
                onOpenPatchIntel={handleOpenPatchIntel}
                onOpenFilmRoom={handleOpenFilmRoom}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                onStartAiSparring={() => {
                  setActiveReplayGame(null);
                  setReplayAuditOpen(false);
                  setActions(Array(20).fill(""));
                  setAutoOpponent(true);
                  setWorkspace("cockpit");
                }}
                onLaunchRedFpScout={() => {
                  setScoutingSliceFocus({ subTab: "flow", scenario: "red_fp", nonce: Date.now() });
                  setWorkspace("scouting");
                }}
                showcaseSeries={showcaseSeries}
                patchIntel={patchIntel}
                model={model}
                validationReport={validationReport}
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
                onInspectEvidence={(sel) => setEvidenceSelection(sel)}
                onOpenFilmRoom={handleOpenFilmRoom}
                onNavigatePlayers={() => setWorkspace("players")}
                onNavigateCockpit={() => setWorkspace("cockpit")}
                onNavigatePlanner={() => setWorkspace("planner")}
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
                onInspectEvidence={(sel) => setEvidenceSelection(sel)}
                onOpenFilmRoom={handleOpenFilmRoom}
                onOpenPatchIntel={handleOpenPatchIntel}
                filmMatches={filmMatches}
                filmMode={filmMode}
                onEnsureFilmLoaded={ensureFilmLoaded}
                externalFocus={playerLabFocus}
              />
            )}

            {workspace === "planner" && (
              <Bo5SeriesPlanner
                teamsList={teamsIndex.teams}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                plans={bo5Plans}
                onChangePlans={setBo5Plans}
                model={model}
                locale={locale}
                onLaunchGameInCockpit={handleLaunchFromPlanner}
              />
            )}

            {workspace === "cockpit" && (
              <DraftCockpitView
                teamsList={teamsIndex.teams}
                ourTeam={ourTeam}
                oppTeam={oppTeam}
                ourLineup={ourLineup}
                oppLineup={oppLineup}
                onOpenTeamPicker={(side) => setGlobalSwitcherSide(side)}
                onSelectOurTeam={handleSelectOurTeam}
                onSelectOppTeam={handleSelectOppTeam}
                onSwapTeams={handleSwapTeams}
                gameNumber={gameNumber}
                ourMapSide={ourMapSide}
                setOurMapSide={setOurMapSide}
                ourIsFirstPick={ourIsFirstPick}
                setOurIsFirstPick={setOurIsFirstPick}
                schedule={schedule}
                actions={actions}
                setActions={setActions}
                burnedFearless={burnedFearless}
                priorSeriesBans={priorSeriesBans}
                onCompleteGame={handleCompleteGame}
                onResetGame={handleResetGame}
                onLoadShowcaseGame={handleLoadShowcaseGame}
                activeReplayGame={activeReplayGame}
                onCloseReplay={() => {
                  setActiveReplayGame(null);
                  setReplayAuditOpen(false);
                }}
                initialAuditOpen={replayAuditOpen}
                autoOpponent={autoOpponent}
                onToggleAutoOpponent={setAutoOpponent}
                coachNotes={coachNotes}
                onAddCoachNote={handleAddCoachNote}
                onDeleteCoachNote={handleDeleteCoachNote}
                activeBlueprint={activeBlueprint}
                onClearBlueprint={() => setActiveBlueprint(null)}
                showcaseSeries={showcaseSeries}
                comfortSlider={comfortSlider}
                setComfortSlider={setComfortSlider}
                model={model}
                empirical2026={teamsIndex.empirical_2026_first_selection}
                locale={locale}
              />
            )}
          </main>

          {/* Clean Compliance Footer */}
          <footer className="border-t border-white/[0.05] py-4 mt-8">
            <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 sm:px-6 text-[11px] text-[#71717A]">
              <p className="max-w-3xl leading-relaxed">{t(locale, "legal_footer")}</p>
              <button
                type="button"
                onClick={() => setMethodologyOpen(true)}
                className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
                {t(locale, "nav_methodology")} · {validationReport.hygiene.valid_finished_games}{" "}
                {locale === "tr" ? "GRID maçı" : "GRID games"}
              </button>
            </div>
          </footer>
        </div>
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
        locale={locale}
        onSelectTeamScouting={(tid) => {
          void handleSelectOppTeam(tid);
          setWorkspace("scouting");
        }}
        onLaunchTeamAction={(tid, opts) => {
          void (async () => {
            await handleSelectOppTeam(tid);
            setScoutingSliceFocus({
              subTab: opts.subTab,
              scenario: opts.scenario,
              nonce: Date.now(),
            });
            setWorkspace("scouting");
          })();
        }}
        onLaunchMatchup={(teamAId, teamBId, target) => {
          void (async () => {
            await Promise.all([handleSelectOurTeam(teamAId), handleSelectOppTeam(teamBId)]);
            setWorkspace(target);
          })();
        }}
        onSelectPlayerProfile={(pl) => {
          setPlayerLabFocus({ type: "player", player: pl, nonce: Date.now() });
          setWorkspace("players");
        }}
        onSelectChampionMatrix={(ch) => {
          setPlayerLabFocus({ type: "matrix", champion: ch, nonce: Date.now() });
          setWorkspace("players");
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
          const td = tid ? teamCache[tid] : undefined;
          if (!td) return null;
          const allPlayers = [
            ...Object.values(td.active_lineup),
            ...(td.substitutes ?? []),
            ...(td.former_players ?? []),
          ];
          const targetPlayers = filmRoomQuery?.playerId
            ? allPlayers.filter((pl) => pl.player_id === filmRoomQuery.playerId)
            : Object.values(td.active_lineup);
          const poolEntries = (targetPlayers.length > 0 ? targetPlayers : Object.values(td.active_lineup)).flatMap(
            (pl) =>
              pl.pool.map((p) => ({
                champion: p.champion,
                games: p.games,
                wins: p.wins,
                raw_wr: p.raw_wr,
                avg_gd14: p.avg_gd14,
                avg_kda: p.avg_kda,
              }))
          );
          return {
            teamName: td.team_name,
            playerName: filmRoomQuery?.playerName,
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

      {/* Riot-Compliant 1-Page Printable Stage Reference Sheet */}
      <PrintableStageSheet
        ourTeam={ourTeam}
        oppTeam={oppTeam}
        ourLineup={ourLineup}
        oppLineup={oppLineup}
        gameNumber={gameNumber}
        ourMapSide={ourMapSide}
        ourIsFirstPick={ourIsFirstPick}
        activeSlotType={stageSheetData.activeSlot.type}
        activeSlotLabel={stageSheetData.activeSlot.label}
        burnedFearless={burnedFearless}
        ourPicks={stageSheetData.ourP}
        oppPicks={stageSheetData.oppP}
        ourBans={stageSheetData.ourB}
        oppBans={stageSheetData.oppB}
        topSuggestions={stageSheetData.suggestions}
        duoThreats={stageSheetData.duoThreats}
        fsAdvice={stageSheetData.fsAdvice}
        macroBullets={stageSheetData.macroBullets}
        draftEdge={stageSheetData.draftEdge}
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
        })}
        locale={locale}
      />

      <Toaster theme="dark" position="bottom-right" richColors />
    </>
  );
}
