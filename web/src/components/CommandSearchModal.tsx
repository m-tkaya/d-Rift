"use client";

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Calendar,
  Clock,
  Compass,
  Film,
  Layers,
  Play,
  Search,
  Sparkles,
  Swords,
  Trophy,
  UserCheck,
  X,
} from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { TeamCrest } from "./TacticalPrimitives";
import { resolveSymmetricH2H } from "@/lib/brief-engine";
import { roleLabel } from "@/lib/i18n";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import {
  defaultEnterIndex,
  detectSmartSearchIntent,
  getChampionAliases,
  getPlayerAliases,
  getTeamAliases,
  matchFilmGameQuery,
  scoreEntityMatch,
  type MatchQuality,
  type ScoutingSubTab,
} from "@/lib/search-engine";
import type {
  ActiveWorkspace,
  DraftModelBundle,
  FilmRoomQuery,
  HydratedFilmMatch,
  Locale,
  PatchIntelBundle,
  PlayerDirectoryEntry,
  ScenarioKey,
  TeamDossier,
  TeamIndexCard,
  TeamsIndexBundle,
} from "@/lib/types";

type SearchCategory = "all" | "teams" | "players" | "champions" | "tournaments" | "matches";

const RECENT_STORAGE_KEY = "drift_recent_searches_v1";
const EXAMPLE_QUERIES = ["c9 vs lyon", "c9 ban", "lyon red", "g2 t1", "faker ryze", "j4", "t1 g3"];

interface CommandSearchModalProps {
  open: boolean;
  onClose: () => void;
  teamsIndex: TeamsIndexBundle;
  patchIntel: PatchIntelBundle;
  model: DraftModelBundle;
  filmMatches: HydratedFilmMatch[];
  filmMode: "full_corpus" | "showcase_only" | "loading";
  teamCache?: Record<string, TeamDossier>;
  /** Current matchup, so Enter never swaps a team by accident. */
  ourTeamId: string;
  oppTeamId: string;
  locale: Locale;
  onSelectTeamScouting: (teamId: string) => void;
  onLaunchTeamAction?: (
    teamId: string,
    opts: { subTab?: ScoutingSubTab; scenario?: ScenarioKey }
  ) => void;
  onLaunchMatchup: (teamAId: string, teamBId: string, target: ActiveWorkspace) => void;
  onSelectPlayerProfile: (player: PlayerDirectoryEntry) => void;
  onSelectChampionMatrix: (champion: string) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  onOpenPatchIntel: (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => void;
  onSimulateMatch: (match: HydratedFilmMatch) => void;
}

export function CommandSearchModal({
  open,
  onClose,
  teamsIndex,
  patchIntel,
  model,
  filmMatches,
  filmMode,
  teamCache,
  ourTeamId,
  oppTeamId,
  locale,
  onSelectTeamScouting,
  onLaunchTeamAction,
  onLaunchMatchup,
  onSelectPlayerProfile,
  onSelectChampionMatrix,
  onOpenFilmRoom,
  onOpenPatchIntel,
  onSimulateMatch,
}: CommandSearchModalProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SearchCategory>("all");
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);
  const [recentQueries, setRecentQueries] = useState<string[]>([]);
  /** Set once the user moves with the arrow keys; until then the best safe match is active. */
  const enterQueuedRef = useRef(false);
  const [movedIdx, setMovedIdx] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const saveRecent = (q: string) => {
    const clean = q.trim();
    if (clean.length < 2) return;
    setRecentQueries((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
      try {
        window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCategory("all");
    setMovedIdx(null);
    try {
      const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentQueries(
            parsed.filter((x): x is string => typeof x === "string").slice(0, 5)
          );
        }
      }
    } catch {
      // ignore
    }
    const tId = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(tId);
  }, [open]);

  const deferredQuery = useDeferredValue(query);
  const trimmed = deferredQuery.trim();
  const allChampsList = useMemo(() => Object.values(model.champions), [model.champions]);

  // Helper: in Public showcase_only mode, route tournaments without showcase replays straight into PatchIntelDrawer!
  const openTournamentSmart = useCallback(
    (eventName: string, extra?: Omit<FilmRoomQuery, "initialEvent">) => {
      const hasFilmGames = filmMatches.some((m) => m.event === eventName);
      if (filmMode === "showcase_only" && !hasFilmGames) {
        onOpenPatchIntel({ mode: "tournament", tournament: eventName });
        return;
      }
      onOpenFilmRoom({ ...(extra ?? {}), initialEvent: eventName });
    },
    [filmMatches, filmMode, onOpenPatchIntel, onOpenFilmRoom]
  );

  // Smart Multi-Entity Intent Detector (`g2 t1`, `g2 vs lyon`, `c9 fly`, `faker ryze`, `blaber noc`, `c9 split 3`)
  const smartIntent = useMemo(() => {
    if (trimmed.length < 3) return null;
    return detectSmartSearchIntent({
      query: trimmed,
      teams: teamsIndex.teams ?? [],
      players: teamsIndex.players_directory ?? [],
      champions: allChampsList,
      tournaments: patchIntel.tournaments ?? [],
      filmMatches,
    });
  }, [trimmed, teamsIndex.teams, teamsIndex.players_directory, allChampsList, patchIntel.tournaments, filmMatches]);

  // 1. Teams (alias + fuzzy typo tolerant!)
  const teamHits = useMemo<Array<{ item: TeamIndexCard; score: number; quality: MatchQuality }>>(() => {
    const list = teamsIndex.teams ?? [];
    if (!trimmed) {
      return list
        .filter((t) => t.tier === "tier1")
        .slice(0, 6)
        .map((item) => ({ item, score: 100, quality: "exact" as const }));
    }
    const scored = list
      .map((tm) => {
        const res = scoreEntityMatch(trimmed, tm.team_name, getTeamAliases(tm.team_name), [
          tm.region,
          tm.head_coach,
          ...Object.values(tm.starters ?? {}).filter((s): s is string => Boolean(s)),
        ]);
        return { item: tm, score: res.score, quality: res.quality };
      })
      .filter((x) => x.score >= 44)
      .sort((a, b) => b.score - a.score || b.item.elo - a.item.elo);

    // If smartIntent resolved two specific teams (e.g., `g2 t1`), guarantee BOTH appear cleanly in Teams!
    if (smartIntent?.kind === "team_vs_team") {
      const existingIds = new Set(scored.map((s) => s.item.team_id));
      const extras: typeof scored = [];
      if (!existingIds.has(smartIntent.teamA.team_id)) {
        extras.push({ item: smartIntent.teamA, score: 98, quality: "alias" });
      }
      if (!existingIds.has(smartIntent.teamB.team_id)) {
        extras.push({ item: smartIntent.teamB, score: 97, quality: "alias" });
      }
      return [...extras, ...scored].slice(0, category === "teams" ? 24 : 5);
    }
    return scored.slice(0, category === "teams" ? 24 : 5);
  }, [teamsIndex.teams, trimmed, category, smartIntent]);

  // 2. Players (alias + fuzzy typo tolerant!)
  const playerHits = useMemo<
    Array<{ item: PlayerDirectoryEntry; score: number; quality: MatchQuality }>
  >(() => {
    const list = teamsIndex.players_directory ?? [];
    if (!trimmed) {
      return [...list]
        .filter((p) => p.tier === "tier1")
        .sort((a, b) => (b.avg_gd14 ?? -999) - (a.avg_gd14 ?? -999))
        .slice(0, 6)
        .map((item) => ({ item, score: 100, quality: "exact" as const }));
    }
    return list
      .map((pl) => {
        const res = scoreEntityMatch(trimmed, pl.player_name, getPlayerAliases(pl.player_name), [
          pl.team_name,
          ...getTeamAliases(pl.team_name),
          ...pl.top_champs,
        ]);
        return { item: pl, score: res.score, quality: res.quality };
      })
      .filter((x) => x.score >= 48)
      .sort((a, b) => b.score - a.score || b.item.games - a.item.games)
      .slice(0, category === "players" ? 24 : 6);
  }, [teamsIndex.players_directory, trimmed, category]);

  // 3. Champions (LoL slang `j4`, `tf`, `ksante`, `mf`, `noc`, `ori` + fuzzy typo tolerant!)
  const champHits = useMemo(() => {
    if (!trimmed) {
      return [...allChampsList]
        .sort((a, b) => b.patch_presence - a.patch_presence)
        .slice(0, 6)
        .map((item) => ({ item, score: 100, quality: "exact" as MatchQuality }));
    }
    return allChampsList
      .map((cm) => {
        const aliases =
          cm.dd_key && cm.dd_key.toLowerCase() !== cm.name.toLowerCase()
            ? [...getChampionAliases(cm.name), cm.dd_key]
            : getChampionAliases(cm.name);
        const res = scoreEntityMatch(trimmed, cm.name, aliases);
        return { item: cm, score: res.score, quality: res.quality };
      })
      .filter((x) => x.score >= 54)
      .sort((a, b) => b.score - a.score || b.item.patch_presence - a.item.patch_presence)
      .slice(0, category === "champions" ? 24 : 6);
  }, [allChampsList, trimmed, category]);

  // 4. Tournaments (all 20 official GRID tournaments, alias + typo tolerant!)
  const tournamentHits = useMemo(() => {
    const list = patchIntel.tournaments ?? [];
    if (!trimmed) {
      return list.slice(0, 6).map((item) => ({ item, score: 100, quality: "exact" as MatchQuality }));
    }
    return list
      .map((ev) => {
        const res = scoreEntityMatch(trimmed, ev.event, [ev.region, String(ev.season)], [
          ev.date_min,
          ev.date_max,
          ...ev.patches.map((p) => p.patch),
        ]);
        return { item: ev, score: res.score, quality: res.quality };
      })
      .filter((x) => x.score >= 48)
      .sort((a, b) => b.score - a.score || b.item.date_max.localeCompare(a.item.date_max))
      .slice(0, category === "tournaments" ? 20 : 5);
  }, [patchIntel.tournaments, trimmed, category]);

  // 5. Matches (alias + multi-token + typo tolerant across 1,697 official GRID pro games!)
  const matchHits = useMemo<HydratedFilmMatch[]>(() => {
    const sorted = [...filmMatches].sort((a, b) =>
      a.date !== b.date ? b.date.localeCompare(a.date) : b.gameNumber - a.gameNumber
    );
    const cap = category === "matches" ? 25 : 6;
    if (!trimmed) return sorted.slice(0, cap);

    // Fast path when SmartIntent already found exact Team A vs Team B H2H games!
    if (smartIntent?.kind === "team_vs_team") {
      return smartIntent.h2hMatches.slice(0, cap);
    }

    const scored: Array<{ m: HydratedFilmMatch; score: number }> = [];
    for (const m of sorted) {
      const s = matchFilmGameQuery(m, trimmed);
      if (s > 0) scored.push({ m, score: s });
    }
    scored.sort((a, b) => b.score - a.score || b.m.date.localeCompare(a.m.date));
    return scored.slice(0, cap).map((x) => x.m);
  }, [filmMatches, trimmed, category, smartIntent]);

  // Primary "Enter" action list for keyboard navigation (↑ / ↓ / Enter!)
  const quickEnterActions = useMemo(() => {
    const acts: Array<{ id: string; score: number; changesMatchup?: boolean; run: () => void }> = [];
    if (smartIntent) {
      if (smartIntent.kind === "team_vs_team") {
        acts.push({
          id: "intent-live-draft",
          score: smartIntent.exactTeams ? 100 : 0,
          changesMatchup: true,
          run: () => {
            saveRecent(trimmed);
            onLaunchMatchup(smartIntent.teamA.team_id, smartIntent.teamB.team_id, "draft");
            onClose();
          },
        });
      } else if (smartIntent.kind === "team_action") {
        acts.push({
          id: "intent-team-action",
          // Our own team as the opponent would swap sides, so that needs an explicit choice.
          score: smartIntent.exactTeams && smartIntent.team.team_id !== ourTeamId ? 100 : 0,
          changesMatchup: smartIntent.team.team_id !== oppTeamId,
          run: () => {
            saveRecent(trimmed);
            if (onLaunchTeamAction) {
              onLaunchTeamAction(smartIntent.team.team_id, {
                subTab: smartIntent.subTab,
                scenario: smartIntent.scenario,
              });
            } else {
              onSelectTeamScouting(smartIntent.team.team_id);
            }
            onClose();
          },
        });
      } else if (smartIntent.kind === "player_champion") {
        acts.push({
          id: "intent-player-champ",
          score: 100,
          run: () => {
            saveRecent(trimmed);
            onOpenFilmRoom({
              playerId: smartIntent.player.player_id,
              playerName: smartIntent.player.player_name,
              teamId: smartIntent.player.team_id,
              teamName: smartIntent.player.team_name,
              champion: smartIntent.champion.name,
              role: smartIntent.player.role,
            });
            onClose();
          },
        });
      } else if (smartIntent.kind === "team_champion") {
        acts.push({
          id: "intent-team-champ",
          score: 100,
          run: () => {
            saveRecent(trimmed);
            onOpenFilmRoom({
              teamId: smartIntent.team.team_id,
              teamName: smartIntent.team.team_name,
              champion: smartIntent.champion.name,
            });
            onClose();
          },
        });
      } else if (smartIntent.kind === "entity_tournament") {
        acts.push({
          id: "intent-entity-tour",
          score: 100,
          run: () => {
            saveRecent(trimmed);
            openTournamentSmart(smartIntent.tournament.event, {
              playerId: smartIntent.player?.player_id,
              playerName: smartIntent.player?.player_name,
              teamId: smartIntent.team?.team_id ?? smartIntent.player?.team_id,
              teamName: smartIntent.team?.team_name ?? smartIntent.player?.team_name,
            });
            onClose();
          },
        });
      }
    }
    const promoteChamps =
      (category === "all" || category === "champions") &&
      champHits.length > 0 &&
      trimmed.length > 0 &&
      champHits[0].quality === "exact";
    if (category === "all" || category === "teams") {
      for (const h of teamHits) {
        acts.push({
          id: `team-${h.item.team_id}`,
          score: trimmed && h.item.team_id !== ourTeamId ? h.score : 0,
          changesMatchup: h.item.team_id !== oppTeamId,
          run: () => {
            saveRecent(trimmed || h.item.team_name);
            onSelectTeamScouting(h.item.team_id);
            onClose();
          },
        });
      }
    }
    if (promoteChamps) {
      for (const h of champHits) {
        acts.push({
          id: `champ-${h.item.name}`,
          score: h.score,
          run: () => {
            saveRecent(trimmed || h.item.name);
            onOpenFilmRoom({ champion: h.item.name });
            onClose();
          },
        });
      }
    }
    if (category === "all" || category === "players") {
      for (const h of playerHits) {
        acts.push({
          id: `player-${h.item.team_id}-${h.item.player_id}`,
          score: h.score,
          run: () => {
            saveRecent(trimmed || h.item.player_name);
            onSelectPlayerProfile(h.item);
            onClose();
          },
        });
      }
    }
    if (category === "all" || category === "tournaments") {
      for (const h of tournamentHits) {
        acts.push({
          id: `tour-${h.item.event}`,
          score: h.score,
          run: () => {
            saveRecent(trimmed || h.item.event);
            openTournamentSmart(h.item.event);
            onClose();
          },
        });
      }
    }
    if (!promoteChamps && (category === "all" || category === "champions")) {
      for (const h of champHits) {
        acts.push({
          id: `champ-${h.item.name}`,
          score: h.score,
          run: () => {
            saveRecent(trimmed || h.item.name);
            onOpenFilmRoom({ champion: h.item.name });
            onClose();
          },
        });
      }
    }
    if (category === "all" || category === "matches") {
      for (const m of matchHits) {
        acts.push({
          id: `match-${m.gameId}`,
          score: 50,
          run: () => {
            saveRecent(trimmed || `${m.team1Name} vs ${m.team2Name}`);
            onOpenFilmRoom({ initialMatchId: m.gameId });
            onClose();
          },
        });
      }
    }
    return acts;
  }, [
    smartIntent,
    category,
    teamHits,
    playerHits,
    tournamentHits,
    champHits,
    matchHits,
    trimmed,
    ourTeamId,
    oppTeamId,
    onLaunchMatchup,
    onLaunchTeamAction,
    onOpenFilmRoom,
    openTournamentSmart,
    onSelectTeamScouting,
    onSelectPlayerProfile,
    onClose,
  ]);

  useEffect(() => {
    setMovedIdx(null);
  }, [open, trimmed, category]);
  const activeFlatIdx = movedIdx ?? (trimmed ? defaultEnterIndex(quickEnterActions) : -1);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (quickEnterActions.length > 0) setMovedIdx((activeFlatIdx + 1) % quickEnterActions.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (quickEnterActions.length > 0) {
          setMovedIdx((Math.max(activeFlatIdx, 0) - 1 + quickEnterActions.length) % quickEnterActions.length);
        }
      } else if (e.key === "Enter" && (quickEnterActions.length > 0 || query.trim() !== trimmed)) {
        // Respect explicit keyboard focus when user Tabbed onto a specific action button!
        if (
          typeof document !== "undefined" &&
          document.activeElement instanceof HTMLButtonElement
        ) {
          return;
        }
        // Results lag one render behind fast typing; wait for them instead of running an older result.
        if (query.trim() !== trimmed) {
          e.preventDefault();
          enterQueuedRef.current = true;
          return;
        }
        const target = quickEnterActions[activeFlatIdx];
        if (target) {
          e.preventDefault();
          target.run();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, quickEnterActions, activeFlatIdx, query, trimmed]);

  useEffect(() => {
    if (!enterQueuedRef.current || query.trim() !== trimmed) return;
    enterQueuedRef.current = false;
    if (open) quickEnterActions[activeFlatIdx]?.run();
  }, [open, query, trimmed, quickEnterActions, activeFlatIdx]);

  if (!open) return null;

  const activeId = quickEnterActions[activeFlatIdx]?.id;
  const totalHits =
    (smartIntent ? 1 : 0) +
    teamHits.length +
    playerHits.length +
    champHits.length +
    tournamentHits.length +
    matchHits.length;

  const showSection = (cat: Exclude<SearchCategory, "all">) =>
    category === "all" || category === cat;

  const renderQualityChip = (q: MatchQuality) => {
    if (!trimmed) return null;
    if (q === "fuzzy") {
      return (
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[12px] font-medium text-amber-300">
          Similar
        </span>
      );
    }
    return null;
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center bg-black/75 px-3 sm:px-5 pt-10 sm:pt-14 pb-6 backdrop-blur-[4px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Global Omni-Search"
    >
      <div
        ref={dialogRef}
        className="flex max-h-[84vh] w-full max-w-[800px] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0D0D11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Search Input */}
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <Search className="h-4.5 w-4.5 shrink-0 text-[#60A5FA]" />
          <input
            ref={inputRef}
            id="command-omni-search"
            name="command-omni-search"
            aria-label="Global Omni-Search query"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tags, matchups, or typos (c9, g2 t1, g2 vs lyon, faker ryze, j4, fakre)..."
            className="w-full bg-transparent text-[14.5px] text-white placeholder:text-[#71717A] focus:outline-none focus-visible:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="rounded-md px-1.5 py-0.5 text-[12px] text-[#8E8E99] hover:bg-white/[0.06] hover:text-white cursor-pointer"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0A0F1B] px-4 py-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", "All", totalHits],
                ["teams", "Teams", teamHits.length],
                ["players", "Players", playerHits.length],
                ["champions", "Champions", champHits.length],
                ["tournaments", "Tournaments", tournamentHits.length],
                ["matches", "Matches", matchHits.length],
              ] as const
            ).map(([id, lbl, cnt]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCategory(id)}
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium cursor-pointer transition-colors ${
                  category === id
                    ? "bg-white text-[#09090B] font-semibold"
                    : "text-[#A1A1AA] hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                {lbl} <span className="tabular-nums">({cnt})</span>
              </button>
            ))}
          </div>

          <span className="text-[12px] text-[#71717A] tabular-nums">
            {filmMode === "loading"
              ? "Loading 1,697 matches..."
              : filmMode === "full_corpus"
                ? `${filmMatches.length} GRID games · ↑↓ Enter`
                : `${filmMatches.length} showcase games`}
          </span>
        </div>

        {trimmed && !activeId && quickEnterActions.length > 0 && (
          <div
            role="status"
            data-testid="search-enter-hint"
            className="border-b border-white/[0.05] bg-[#0B0B0F] px-4 py-2 text-[12px] text-[#A1A1AA]"
          >
            Opening this changes your matchup. Press ↓ then Enter, or click it.
          </div>
        )}

        {/* Quick Example Chips & Recent Searches (when input is empty!) */}
        {!trimmed && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.05] bg-[#0B0B0F] px-4 py-2 text-[12px]">
            {recentQueries.length > 0 && (
              <>
                <span className="inline-flex items-center gap-1 text-[#71717A] mr-0.5">
                  <Clock className="h-3 w-3" />
                  Recent:
                </span>
                {recentQueries.map((rq) => (
                  <button
                    key={rq}
                    type="button"
                    onClick={() => setQuery(rq)}
                    className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[#E4E4E7] hover:bg-white/12 cursor-pointer"
                  >
                    {rq}
                  </button>
                ))}
                <span className="text-white/10 mx-1">|</span>
              </>
            )}
            <span className="text-[#71717A]">Try:</span>
            {EXAMPLE_QUERIES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => setQuery(ex)}
                className="rounded-md bg-[#3B82F6]/12 px-2 py-0.5 text-[#93C5FD] hover:bg-[#3B82F6]/22 cursor-pointer"
              >
                {ex}
              </button>
            ))}
          </div>
        )}

        {/* Results Feed */}
        <div className="drawer-scroll flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* ================= SMART MULTI-ENTITY INTENT BANNER ================= */}
          {smartIntent?.kind === "team_vs_team" && (
            <div
              className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                activeId === "intent-live-draft"
                  ? "border-[#3B82F6]/65 bg-[#3B82F6]/12"
                  : "border-[#3B82F6]/35 bg-[#3B82F6]/[0.07]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex items-center gap-2">
                    <TeamCrest
                      name={smartIntent.teamA.team_name}
                      region={smartIntent.teamA.region}
                      size="sm"
                    />
                    <span className="font-display text-[15px] font-bold text-white">
                      {smartIntent.teamA.team_name}
                    </span>
                    <span className="text-[12px] text-[#8E8E99] tabular-nums">
                      ({Math.round(smartIntent.teamA.elo)})
                    </span>
                  </div>
                  <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[12px] font-bold text-[#93C5FD]">
                    VS
                  </span>
                  <div className="inline-flex items-center gap-2">
                    <TeamCrest
                      name={smartIntent.teamB.team_name}
                      region={smartIntent.teamB.region}
                      size="sm"
                    />
                    <span className="font-display text-[15px] font-bold text-white">
                      {smartIntent.teamB.team_name}
                    </span>
                    <span className="text-[12px] text-[#8E8E99] tabular-nums">
                      ({Math.round(smartIntent.teamB.elo)})
                    </span>
                  </div>
                </div>

                {(() => {
                  const cachedA = teamCache?.[smartIntent.teamA.team_id];
                  const cachedB = teamCache?.[smartIntent.teamB.team_id];
                  const reverseFromB = cachedB?.h2h_by_opp?.[smartIntent.teamA.team_id];
                  const mirroredFromB = reverseFromB
                    ? {
                        ...reverseFromB,
                        opp_id: smartIntent.teamB.team_id,
                        opp_name: smartIntent.teamB.team_name,
                        wins: Math.max(0, reverseFromB.games - reverseFromB.wins),
                        series_wins: reverseFromB.series_losses,
                        series_losses: reverseFromB.series_wins,
                        bans_by_us: reverseFromB.bans_by_opp,
                        bans_by_opp: reverseFromB.bans_by_us,
                      }
                    : undefined;
                  const cachedH2H =
                    cachedA && cachedB
                      ? resolveSymmetricH2H(cachedA, cachedB)
                      : cachedA?.h2h_by_opp?.[smartIntent.teamB.team_id] ?? mirroredFromB;

                  let badgeText: string;
                  if (cachedH2H && cachedH2H.games > smartIntent.h2hMatches.length) {
                    badgeText = `${cachedH2H.games} official 2025–2026 H2H games`;
                  } else if (smartIntent.h2hMatches.length > 0) {
                    badgeText = `${smartIntent.h2hMatches.length} official H2H games`;
                  } else if (cachedH2H && cachedH2H.games > 0) {
                    badgeText = `${cachedH2H.games} official 2025–2026 H2H games`;
                  } else if (filmMode === "showcase_only") {
                    badgeText = "Open Scouting / Live Draft for full 2025–2026 H2H & prep";
                  } else {
                    badgeText = "0 regional 2025–2026 H2H — simulate or scout live";
                  }

                  return (
                    <span className="rounded-md bg-black/35 px-2 py-0.5 text-[12px] text-[#D4D4D8] tabular-nums">
                      {badgeText}
                    </span>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    saveRecent(trimmed);
                    onLaunchMatchup(smartIntent.teamA.team_id, smartIntent.teamB.team_id, "draft");
                    onClose();
                  }}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                >
                  <Swords className="h-3.5 w-3.5" />
                  <span>Open in Live Draft</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    saveRecent(trimmed);
                    onLaunchMatchup(smartIntent.teamA.team_id, smartIntent.teamB.team_id, "scouting");
                    onClose();
                  }}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-white/15 cursor-pointer"
                >
                  <Compass className="h-3.5 w-3.5 text-[#60A5FA]" />
                  <span>Compare in Team Scouting</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    saveRecent(trimmed);
                    onLaunchMatchup(smartIntent.teamA.team_id, smartIntent.teamB.team_id, "players");
                    onClose();
                  }}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-white/15 cursor-pointer"
                >
                  <UserCheck className="h-3.5 w-3.5 text-[#34D399]" />
                  <span>5-Lane Player H2H</span>
                </button>
              </div>
            </div>
          )}

          {smartIntent?.kind === "team_action" && (
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                activeId === "intent-team-action"
                  ? "border-[#3B82F6]/65 bg-[#3B82F6]/12"
                  : "border-[#3B82F6]/35 bg-[#3B82F6]/[0.07]"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <TeamCrest
                  name={smartIntent.team.team_name}
                  region={smartIntent.team.region}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-bold text-white">
                    <span>{smartIntent.team.team_name}</span>
                    <span className="rounded bg-[#3B82F6]/20 px-1.5 py-0.5 text-[12px] font-semibold text-[#93C5FD]">
                      {smartIntent.actionLabelEn}
                    </span>
                  </div>
                  <div className="text-[12px] text-[#A1A1AA]">
                    Head Coach {smartIntent.team.head_coach} · Jump directly into this scouting slice
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  saveRecent(trimmed);
                  if (onLaunchTeamAction) {
                    onLaunchTeamAction(smartIntent.team.team_id, {
                      subTab: smartIntent.subTab,
                      scenario: smartIntent.scenario,
                    });
                  } else {
                    onSelectTeamScouting(smartIntent.team.team_id);
                  }
                  onClose();
                }}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
              >
                <Compass className="h-3.5 w-3.5" />
                <span>Open Slice</span>
              </button>
            </div>
          )}

          {smartIntent?.kind === "player_champion" && (() => {
            const hasReplays =
              filmMode === "full_corpus" ||
              filmMatches.some((m) =>
                [...m.team1Roster, ...m.team2Roster].some(
                  (p) =>
                    p.champion === smartIntent.champion.name &&
                    (p.playerId === smartIntent.player.player_id ||
                      p.playerName.toLowerCase() ===
                        smartIntent.player.player_name.toLowerCase())
                )
              );
            const showcaseAggregateOnly = filmMode === "showcase_only" && !hasReplays;
            return (
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                  activeId === "intent-player-champ"
                    ? "border-[#10B981]/65 bg-[#10B981]/12"
                    : "border-[#10B981]/35 bg-[#10B981]/[0.07]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChampAvatar
                    name={smartIntent.champion.name}
                    ddKey={smartIntent.champion.dd_key}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-bold text-white">
                      {smartIntent.player.player_name} · {smartIntent.champion.name}
                    </div>
                    <div className="text-[12px] text-[#A1A1AA]">
                      {smartIntent.player.team_name} ({roleLabel(smartIntent.player.role, locale)}) —{" "}
                      {showcaseAggregateOnly
                        ? "Verified GRID champion pool & aggregate stats"
                        : "Full matches, tournament splits & lane matchups"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    saveRecent(trimmed);
                    onOpenFilmRoom({
                      playerId: smartIntent.player.player_id,
                      playerName: smartIntent.player.player_name,
                      teamId: smartIntent.player.team_id,
                      teamName: smartIntent.player.team_name,
                      champion: smartIntent.champion.name,
                      role: smartIntent.player.role,
                    });
                    onClose();
                  }}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>
                    {showcaseAggregateOnly ? "Inspect Verified Pool & Stats" : "Open Film Room"}
                  </span>
                </button>
              </div>
            );
          })()}

          {smartIntent?.kind === "team_champion" && (() => {
            const hasReplays =
              filmMode === "full_corpus" ||
              filmMatches.some(
                (m) =>
                  (m.team1Id === smartIntent.team.team_id &&
                    m.team1Roster.some((p) => p.champion === smartIntent.champion.name)) ||
                  (m.team2Id === smartIntent.team.team_id &&
                    m.team2Roster.some((p) => p.champion === smartIntent.champion.name))
              );
            const showcaseAggregateOnly = filmMode === "showcase_only" && !hasReplays;
            return (
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                  activeId === "intent-team-champ"
                    ? "border-[#3B82F6]/65 bg-[#3B82F6]/12"
                    : "border-[#3B82F6]/35 bg-[#3B82F6]/[0.07]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChampAvatar
                    name={smartIntent.champion.name}
                    ddKey={smartIntent.champion.dd_key}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-bold text-white">
                      {smartIntent.team.team_name} · {smartIntent.champion.name}
                    </div>
                    <div className="text-[12px] text-[#A1A1AA]">
                      {showcaseAggregateOnly
                        ? "Verified GRID team aggregate stats & champion priority"
                        : "Official team matches & 20-turn draft order with this champion"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    saveRecent(trimmed);
                    onOpenFilmRoom({
                      teamId: smartIntent.team.team_id,
                      teamName: smartIntent.team.team_name,
                      champion: smartIntent.champion.name,
                    });
                    onClose();
                  }}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>
                    {showcaseAggregateOnly ? "Inspect Verified Stats" : "Open Matches"}
                  </span>
                </button>
              </div>
            );
          })()}

          {smartIntent?.kind === "entity_tournament" && (
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                activeId === "intent-entity-tour"
                  ? "border-[#FBBF24]/60 bg-[#FBBF24]/12"
                  : "border-[#FBBF24]/30 bg-[#FBBF24]/[0.06]"
              }`}
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-bold text-white">
                  {smartIntent.player?.player_name ?? smartIntent.team?.team_name} ·{" "}
                  {smartIntent.tournament.event}
                </div>
                <div className="text-[12px] text-[#A1A1AA]">
                  Match archive filtered directly to this tournament
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  saveRecent(trimmed);
                  openTournamentSmart(smartIntent.tournament.event, {
                    playerId: smartIntent.player?.player_id,
                    playerName: smartIntent.player?.player_name,
                    teamId: smartIntent.team?.team_id ?? smartIntent.player?.team_id,
                    teamName: smartIntent.team?.team_name ?? smartIntent.player?.team_name,
                  });
                  onClose();
                }}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
              >
                <Trophy className="h-3.5 w-3.5" />
                <span>Open Tournament Matches</span>
              </button>
            </div>
          )}

          {totalHits === 0 && (
            <div className="rounded-xl bg-white/[0.03] px-5 py-8 text-center space-y-2">
              <div className="text-[14px] font-semibold text-white">
                No results found for &quot;{query}&quot;
              </div>
              <div className="text-[12px] text-[#8E8E99]">
                Try org tags (c9, tl, g2, t1, geng, dk), champ slang (j4, tf, ksante), or matchups (g2 t1, c9 vs lyon, faker ryze).
              </div>
            </div>
          )}

          {/* 1. Teams */}
          {showSection("teams") && teamHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-[#8E8E99]">
                <Compass className="h-3.5 w-3.5 text-[#60A5FA]" />
                <span>Teams</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {teamHits.map(({ item: tm, quality }) => {
                  const isActive = activeId === `team-${tm.team_id}`;
                  return (
                    <div
                      key={tm.team_id}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 transition-colors ${
                        isActive
                          ? "bg-white/[0.1] ring-1 ring-inset ring-[#3B82F6]/50"
                          : "bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || tm.team_name);
                          onSelectTeamScouting(tm.team_id);
                          onClose();
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <TeamCrest name={tm.team_name} region={tm.region} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-white">
                              {tm.team_name}
                            </span>
                            {renderQualityChip(quality)}
                          </div>
                          <div className="truncate text-[12px] text-[#8E8E99] tabular-nums">
                            {tm.region} · Elo {Math.round(tm.elo)} · {Math.round(tm.active_wr * 100)}% WR ·{" "}
                            {tm.head_coach}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || tm.team_name);
                          onOpenFilmRoom({ teamId: tm.team_id, teamName: tm.team_name });
                          onClose();
                        }}
                        title="Open Team Film Room"
                        className="shrink-0 rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                      >
                        <Film className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 1b. Exact Champion Hit (promoted above Pro Players when query directly names a champion like "orianna") */}
          {showSection("champions") &&
            champHits.length > 0 &&
            trimmed.length > 0 &&
            champHits[0].quality === "exact" && (
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-[#8E8E99]">
                  <Sparkles className="h-3.5 w-3.5 text-[#A5B4FC]" />
                  <span>Champions</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {champHits.map(({ item: cm, quality }) => {
                    const isActive = activeId === `champ-${cm.name}`;
                    return (
                      <div
                        key={`top-champ-${cm.name}`}
                        className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                          isActive
                            ? "bg-white/[0.1] ring-1 ring-inset ring-[#3B82F6]/50"
                            : "bg-white/[0.03] hover:bg-white/[0.06]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            saveRecent(trimmed || cm.name);
                            onOpenFilmRoom({ champion: cm.name });
                            onClose();
                          }}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-[12.5px] font-semibold text-white">
                                {cm.name}
                              </span>
                              {renderQualityChip(quality)}
                            </div>
                            <div className="text-[12px] text-[#8E8E99] tabular-nums">
                              {Math.round(cm.patch_presence * 100)}% P+B · {cm.pro_picks} {cm.pro_picks === 1 ? "game" : "games"}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            saveRecent(trimmed || cm.name);
                            onSelectChampionMatrix(cm.name);
                            onClose();
                          }}
                          title="Open Counter & 2v2 Matrix"
                          className="shrink-0 rounded-md bg-white/[0.05] p-1 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                        >
                          <Swords className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

          {/* 2. Players */}
          {showSection("players") && playerHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-[#8E8E99]">
                <UserCheck className="h-3.5 w-3.5 text-[#34D399]" />
                <span>Pro Players</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {playerHits.map(({ item: pl, quality }) => {
                  const isActive = activeId === `player-${pl.team_id}-${pl.player_id}`;
                  const matchedChamp =
                    trimmed.length >= 2 &&
                    !pl.player_name.toLowerCase().includes(trimmed.toLowerCase())
                      ? pl.top_champs.find((c) => c.toLowerCase().includes(trimmed.toLowerCase()))
                      : undefined;
                  return (
                    <div
                      key={`${pl.team_id}-${pl.player_id}-${pl.role}`}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 transition-colors ${
                        isActive
                          ? "bg-white/[0.1] ring-1 ring-inset ring-[#3B82F6]/50"
                          : "bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || pl.player_name);
                          onSelectPlayerProfile(pl);
                          onClose();
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span className="rounded-md bg-white/[0.07] px-1.5 py-1 text-[12px] font-bold text-[#93C5FD] shrink-0">
                          {roleLabel(pl.role, locale)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-white">
                              {pl.player_name}
                            </span>
                            {matchedChamp && (
                              <span className="shrink-0 rounded bg-[#38BDF8]/15 px-1.5 py-px font-mono text-[12px] text-[#7DD3FC]">
                                {matchedChamp}
                              </span>
                            )}
                            {renderQualityChip(quality)}
                          </div>
                          <div className="truncate text-[12px] text-[#8E8E99] tabular-nums">
                            {pl.team_name}
                            {pl.era_label ? ` (${pl.era_label})` : ""} · KDA {pl.avg_kda?.toFixed(2) ?? "—"} ·{" "}
                            {pl.avg_gd14 != null ? `${pl.avg_gd14 >= 0 ? "+" : ""}${pl.avg_gd14}g` : "—"}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {pl.top_champs.slice(0, 2).map((ch) => (
                          <ChampAvatar
                            key={ch}
                            name={ch}
                            ddKey={model.champions[ch]?.dd_key}
                            size="xs"
                            className="!w-5 !h-5"
                          />
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            saveRecent(trimmed || pl.player_name);
                            onOpenFilmRoom({
                              playerId: pl.player_id,
                              playerName: pl.player_name,
                              teamId: pl.team_id,
                              teamName: pl.team_name,
                              role: pl.role,
                            });
                            onClose();
                          }}
                          title="Open Player Matches & Tournaments"
                          className="ml-1 rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                        >
                          <Film className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 3. Tournaments */}
          {showSection("tournaments") && tournamentHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-[#8E8E99]">
                <Trophy className="h-3.5 w-3.5 text-[#FBBF24]" />
                <span>Official Tournaments (2025–2026)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {tournamentHits.map(({ item: ev, quality }) => {
                  const isActive = activeId === `tour-${ev.event}`;
                  return (
                    <div
                      key={ev.event}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition-colors ${
                        isActive
                          ? "bg-white/[0.1] ring-1 ring-inset ring-[#3B82F6]/50"
                          : "bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || ev.event);
                          openTournamentSmart(ev.event);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-white">{ev.event}</span>
                          {renderQualityChip(quality)}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#8E8E99] tabular-nums">
                          <span>{ev.region}</span>
                          <span>·</span>
                          <span>{ev.games} {ev.games === 1 ? "game" : "games"}</span>
                          <span>·</span>
                          <span>{ev.patches.map((p) => `v${p.patch}`).slice(0, 3).join(", ")}</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || ev.event);
                          onOpenPatchIntel({ mode: "tournament", tournament: ev.event });
                          onClose();
                        }}
                        title="Inspect Tournament Meta Shift"
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2 py-1 text-[12px] text-[#D4D4D8] hover:bg-white/12 hover:text-white cursor-pointer"
                      >
                        <Layers className="h-3 w-3" />
                        <span>Meta</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. Champions (shown here unless already promoted above Pro Players for exact match) */}
          {showSection("champions") &&
            champHits.length > 0 &&
            !(trimmed.length > 0 && champHits[0].quality === "exact") && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-[#8E8E99]">
                <Sparkles className="h-3.5 w-3.5 text-[#A5B4FC]" />
                <span>Champions</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {champHits.map(({ item: cm, quality }) => {
                  const isActive = activeId === `champ-${cm.name}`;
                  return (
                    <div
                      key={cm.name}
                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                        isActive
                          ? "bg-white/[0.1] ring-1 ring-inset ring-[#3B82F6]/50"
                          : "bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || cm.name);
                          onOpenFilmRoom({ champion: cm.name });
                          onClose();
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="truncate text-[12.5px] font-semibold text-white">
                              {cm.name}
                            </span>
                            {renderQualityChip(quality)}
                          </div>
                          <div className="text-[12px] text-[#8E8E99] tabular-nums">
                            {Math.round(cm.patch_presence * 100)}% pres · {cm.pro_picks} {cm.pro_picks === 1 ? "game" : "games"}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || cm.name);
                          onSelectChampionMatrix(cm.name);
                          onClose();
                        }}
                        title="Open Counter & 2v2 Matrix"
                        className="shrink-0 rounded-md bg-white/[0.05] p-1 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                      >
                        <Swords className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 5. Official Matches */}
          {showSection("matches") && matchHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1 text-[12px] font-semibold text-[#8E8E99]">
                <span className="inline-flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-[#60A5FA]" />
                  <span>Official Pro Matches</span>
                </span>
                <span className="font-normal text-[12px] text-[#71717A]">
                  Tip: Try &quot;c9 lyon&quot;, &quot;t1 geng&quot;, or &quot;faker ryze&quot;
                </span>
              </div>
              <div className="space-y-1.5">
                {matchHits.map((m) => {
                  const t1Won = m.winnerTeamId === m.team1Id;
                  const isActive = activeId === `match-${m.gameId}`;
                  return (
                    <div
                      key={m.gameId}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition-colors ${
                        isActive
                          ? "bg-white/[0.1] ring-1 ring-inset ring-[#3B82F6]/50"
                          : "bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(trimmed || `${m.team1Name} vs ${m.team2Name}`);
                          onOpenFilmRoom({ initialMatchId: m.gameId });
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer space-y-1"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-[13px]">
                          <span className={t1Won ? "font-bold text-[#34D399]" : "font-medium text-[#D4D4D8]"}>
                            {m.team1Name}
                          </span>
                          <span className="text-[12px] text-[#71717A]">vs</span>
                          <span className={!t1Won ? "font-bold text-[#34D399]" : "font-medium text-[#D4D4D8]"}>
                            {m.team2Name}
                          </span>
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[12px] text-[#A1A1AA] tabular-nums">
                            Game {m.gameNumber} · v{m.patch}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#8E8E99] tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3 w-3 opacity-65" />
                            {m.date}
                          </span>
                          <span>·</span>
                          <span className="truncate">{m.event}</span>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="hidden sm:flex items-center gap-0.5">
                          {m.team1Roster.slice(0, 5).map((p, idx) => (
                            <ChampAvatar
                              key={`1-${idx}`}
                              name={p.champion}
                              ddKey={model.champions[p.champion]?.dd_key}
                              size="xs"
                              className="!w-5 !h-5"
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            saveRecent(trimmed || `${m.team1Name} vs ${m.team2Name}`);
                            onOpenFilmRoom({ initialMatchId: m.gameId });
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2 py-1 text-[12px] font-medium text-white hover:bg-white/14 cursor-pointer"
                        >
                          <span>Match</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            saveRecent(trimmed || `${m.team1Name} vs ${m.team2Name}`);
                            onSimulateMatch(m);
                            onClose();
                          }}
                          title="Simulate in Live Draft"
                          className="rounded-lg bg-[#3B82F6]/18 p-1.5 text-[#93C5FD] hover:bg-[#3B82F6]/30 cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
