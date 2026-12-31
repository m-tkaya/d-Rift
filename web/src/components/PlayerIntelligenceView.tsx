"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Download,
  Film,
  Flame,
  Search,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { isTeamTagRedundant, SectionHeading, SegmentedTabs, StageReveal, TeamCrest } from "./TacticalPrimitives";
import { Pp, Term } from "./Term";
import { ROLES } from "@/lib/draft-engine";
import { filterFilmPerspectiveRows } from "@/lib/film-room";
import { archetypeLabel, roleLabel, t } from "@/lib/i18n";
import { hasPlayerData } from "@/lib/player-data";
import { downloadCsvFile, formatPlayerDirectoryCsv } from "@/lib/pro-coach";
import {
  getChampionAliases,
  getPlayerAliases,
  getTeamAliases,
  scoreEntityMatch,
} from "@/lib/search-engine";
import type {
  DraftModelBundle,
  EvidenceSelection,
  FilmRoomQuery,
  HydratedFilmMatch,
  Locale,
  PlayerDirectoryEntry,
  PlayerProfile,
  Role,
  TeamDossier,
  TeamsIndexBundle,
} from "@/lib/types";

export type PlayerLabExternalFocus =
  | { type: "player"; player: PlayerDirectoryEntry; nonce: number }
  | { type: "matrix"; champion: string; nonce: number };

interface PlayerIntelligenceViewProps {
  teamsIndex: TeamsIndexBundle;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSwapTeams: () => void;
  onFetchTeam: (teamId: string) => Promise<TeamDossier | null>;
  model: DraftModelBundle;
  locale: Locale;
  onInspectEvidence: (sel: EvidenceSelection) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  onOpenPatchIntel?: (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => void;
  filmMatches?: HydratedFilmMatch[];
  filmMode?: "full_corpus" | "showcase_only" | "loading";
  onEnsureFilmLoaded?: () => void;
  externalFocus?: PlayerLabExternalFocus | null;
}

type SortKey =
  | "avg_gd14"
  | "avg_gpm"
  | "avg_cs_per_min"
  | "avg_control_wards"
  | "avg_solo_kills"
  | "avg_kp"
  | "avg_kda"
  | "avg_vision_per_min"
  | "win_rate"
  | "comfort_count_ge3";

function normRadarScore(
  val: number | null | undefined,
  base: number | undefined,
  opts?: { isDiff?: boolean; spreadFrac?: number; diffSpread?: number }
): number {
  if (val === null || val === undefined) return 50;
  if (opts?.isDiff) {
    // Map GD@14 (-600..+600) cleanly to [15..92] centered uniformly at 50
    const diffScale = opts.diffSpread ?? 600;
    return Math.round(Math.max(15, Math.min(92, 50 + (val / diffScale) * 38)));
  }
  const b = base && base > 0 ? base : 1;
  const spread = opts?.spreadFrac ?? 0.25;
  const relDelta = (val - b) / b;
  // Normalize each metric by its typical role spread so low-variance stats (GPM, CS/m)
  // and high-variance stats (KDA, Control Wards) span [15..92] fairly around 50.
  return Math.round(Math.max(15, Math.min(92, 50 + (relDelta / spread) * 35)));
}

function fmtVal(v: number | null | undefined, suffix = "", signed = false): string {
  if (v === null || v === undefined) return "—";
  const sign = signed && v > 0 ? "+" : "";
  return `${sign}${v}${suffix}`;
}

export function PlayerIntelligenceView({
  teamsIndex,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  onSwapTeams,
  onFetchTeam,
  model,
  locale,
  onOpenFilmRoom,
  onOpenPatchIntel,
  filmMatches = [],
  filmMode = "showcase_only",
  onEnsureFilmLoaded,
  externalFocus,
}: PlayerIntelligenceViewProps) {
  const [mode, setMode] = useState<"h2h" | "directory" | "matrix">("h2h");
  const [selectedRole, setSelectedRole] = useState<Role>("mid");

  // Global Player Directory state
  const [dirRole, setDirRole] = useState<Role | "all">("all");
  const [dirRegion, setDirRegion] = useState<string>("ALL");
  const [dirTier1Only, setDirTier1Only] = useState<boolean>(true);
  const [expandedPools, setExpandedPools] = useState<Record<string, boolean>>({});
  const [dirQuery, setDirQuery] = useState("");
  const [dirSort, setDirSort] = useState<SortKey>("avg_gd14");
  const [inspectedGlobal, setInspectedGlobal] = useState<{
    team: TeamDossier;
    player: PlayerProfile;
  } | null>(null);
  const [loadingGlobal, setLoadingGlobal] = useState(false);

  // Per-Player Inline Season, Tournament & Role-Scope Filter (powered by 1,697-game GRID corpus!)
  const [playerSeasonFilter, setPlayerSeasonFilter] = useState<"all" | "2026" | "2025">("all");
  const [playerEventFilter, setPlayerEventFilter] = useState<string>("ALL");
  const [includeOffRoleFilm, setIncludeOffRoleFilm] = useState<boolean>(false);

  // Champion Counter & 2v2 Matrix state
  const [matrixQuery, setMatrixQuery] = useState("");
  const [matrixChamp, setMatrixChamp] = useState<string>("Orianna");

  // React to Global Omni-Search jumps (directly open a player dossier or champion matrix!)
  useEffect(() => {
    if (!externalFocus) return;
    if (externalFocus.type === "matrix") {
      setMode("matrix");
      setInspectedGlobal(null);
      setMatrixChamp(externalFocus.champion);
      return;
    }
    if (externalFocus.type === "player") {
      setMode("directory");
      setPlayerEventFilter("ALL");
      onEnsureFilmLoaded?.();
      let cancelled = false;
      (async () => {
        setLoadingGlobal(true);
        const td = await onFetchTeam(externalFocus.player.team_id);
        if (cancelled) return;
        setLoadingGlobal(false);
        if (!td) return;
        setPlayerSeasonFilter(td.has_2026 ? "2026" : "2025");
        const pl =
          td.active_lineup[externalFocus.player.role] ??
          Object.values(td.active_lineup).find(
            (x) =>
              x.player_id === externalFocus.player.player_id ||
              x.player_name.toLowerCase() === externalFocus.player.player_name.toLowerCase()
          );
        if (pl) setInspectedGlobal({ team: td, player: pl });
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [externalFocus, onFetchTeam, onEnsureFilmLoaded]);

  // Ensure full 1,697-game match corpus loads whenever inspecting a single player dossier
  useEffect(() => {
    setIncludeOffRoleFilm(false);
    if (inspectedGlobal) {
      onEnsureFilmLoaded?.();
    }
  }, [inspectedGlobal, onEnsureFilmLoaded]);

  // Compute live tournament splits & tournament-filtered champion pool for `inspectedGlobal`
  // Strictly scope by `teamId` first (so transferred players never mix old-team rows) AND
  // default-scope by primary `role` (so off-role cameos like Malrang Support / Teddy Support never
  // create Header !== Table mismatches unless the coach opts into "+N off-role").
  const inspectedPlayerFilm = useMemo(() => {
    if (!inspectedGlobal || filmMatches.length === 0) return null;
    const teamScopedById = filterFilmPerspectiveRows(filmMatches, {
      playerId: inspectedGlobal.player.player_id,
      teamId: inspectedGlobal.team.team_id,
    });
    const teamScopedByName =
      teamScopedById.length > 0
        ? teamScopedById
        : filterFilmPerspectiveRows(filmMatches, {
            playerName: inspectedGlobal.player.player_name,
            teamId: inspectedGlobal.team.team_id,
          });
    if (teamScopedByName.length === 0) return null;

    const primaryRole = inspectedGlobal.player.role;
    const offRoleGames = teamScopedByName.filter(
      (r) =>
        (playerSeasonFilter === "all" || r.match.date.startsWith(playerSeasonFilter)) &&
        r.focalPlayer &&
        r.focalPlayer.role !== primaryRole
    ).length;
    const primaryRoleRows = teamScopedByName.filter(
      (r) => !r.focalPlayer || r.focalPlayer.role === primaryRole
    );
    const rows =
      includeOffRoleFilm || primaryRoleRows.length === 0 ? teamScopedByName : primaryRoleRows;

    let n2026 = 0;
    let n2025 = 0;
    const evMap = new Map<string, { games: number; wins: number; latestDate: string }>();
    for (const r of rows) {
      if (r.match.date.startsWith("2026")) n2026++;
      else if (r.match.date.startsWith("2025")) n2025++;
      if (playerSeasonFilter !== "all" && !r.match.date.startsWith(playerSeasonFilter)) continue;
      const cur = evMap.get(r.match.event) ?? { games: 0, wins: 0, latestDate: "" };
      cur.games++;
      if (r.won) cur.wins++;
      if (r.match.date > cur.latestDate) cur.latestDate = r.match.date;
      evMap.set(r.match.event, cur);
    }
    const tournaments = Array.from(evMap.entries())
      .map(([event, v]) => ({
        event,
        games: v.games,
        wins: v.wins,
        wr: v.games > 0 ? v.wins / v.games : 0,
        latestDate: v.latestDate,
      }))
      .sort((a, b) => b.latestDate.localeCompare(a.latestDate) || b.games - a.games);

    const scopedRows = rows.filter((r) => {
      if (playerSeasonFilter !== "all" && !r.match.date.startsWith(playerSeasonFilter)) return false;
      if (playerEventFilter !== "ALL" && r.match.event !== playerEventFilter) return false;
      return true;
    });

    const champMap = new Map<
      string,
      {
        games: number;
        wins: number;
        k: number;
        d: number;
        a: number;
        gds: number[];
        csmSum: number;
        blind: number;
        counter: number;
      }
    >();
    let totW = 0;
    let totK = 0;
    let totD = 0;
    let totA = 0;
    let totCsm = 0;
    let totCtrl = 0;
    let totVisM = 0;
    let totSoloK = 0;
    const allGds: number[] = [];

    for (const r of scopedRows) {
      const fp = r.focalPlayer;
      if (!fp || !fp.champion) continue;
      if (r.won) totW++;
      totK += fp.kills;
      totD += fp.deaths;
      totA += fp.assists;
      if (fp.gd14 !== null) allGds.push(fp.gd14);

      const durMin = Math.max(10, r.match.durationSec / 60);
      totCsm += fp.cs / durMin;
      totCtrl += fp.controlWards;
      totVisM += fp.visionScore / durMin;
      totSoloK += fp.soloKills;
      const cur = champMap.get(fp.champion) ?? {
        games: 0,
        wins: 0,
        k: 0,
        d: 0,
        a: 0,
        gds: [],
        csmSum: 0,
        blind: 0,
        counter: 0,
      };
      cur.games++;
      if (r.won) cur.wins++;
      cur.k += fp.kills;
      cur.d += fp.deaths;
      cur.a += fp.assists;
      cur.csmSum += fp.cs / durMin;
      if (fp.gd14 !== null) cur.gds.push(fp.gd14);
      if (fp.pickSeq > 0 && r.laneOpponent && r.laneOpponent.pickSeq > 0) {
        if (fp.pickSeq < r.laneOpponent.pickSeq) cur.blind++;
        else if (fp.pickSeq > r.laneOpponent.pickSeq) cur.counter++;
      }
      champMap.set(fp.champion, cur);
    }

    const poolRows = Array.from(champMap.entries())
      .map(([champion, v]) => ({
        champion,
        games: v.games,
        wins: v.wins,
        wr: v.games > 0 ? v.wins / v.games : 0,
        avgGd14: v.gds.length > 0 ? Math.round(v.gds.reduce((s, x) => s + x, 0) / v.gds.length) : null,
        kda: Number(((v.k + v.a) / Math.max(1, v.d)).toFixed(2)),
        avgCsm: Number((v.csmSum / Math.max(1, v.games)).toFixed(1)),
        blind: v.blind,
        counter: v.counter,
      }))
      .sort((a, b) => b.games - a.games || b.wr - a.wr);

    const gN = Math.max(1, scopedRows.length);
    return {
      totalGamesAll: rows.length,
      offRoleGames,
      n2026,
      n2025,
      tournaments,
      scopedGames: scopedRows.length,
      scopedWins: totW,
      scopedWr: scopedRows.length > 0 ? totW / scopedRows.length : 0,
      scopedKda: Number(((totK + totA) / Math.max(1, totD)).toFixed(2)),
      scopedAvgKills: Number((totK / gN).toFixed(1)),
      scopedAvgDeaths: Number((totD / gN).toFixed(1)),
      scopedAvgAssists: Number((totA / gN).toFixed(1)),
      scopedGd14:
        allGds.length > 0 ? Math.round(allGds.reduce((s, x) => s + x, 0) / allGds.length) : null,
      scopedAvgCsm: Number((totCsm / gN).toFixed(1)),
      scopedAvgControlWards: Number((totCtrl / gN).toFixed(1)),
      scopedAvgVisionPerMin: Number((totVisM / gN).toFixed(2)),
      scopedAvgSoloKills: Number((totSoloK / gN).toFixed(2)),
      scopedComfortGe3: poolRows.filter((p) => p.games >= 3).length,
      scopedDistinct: poolRows.length,
      poolRows,
    };
  }, [inspectedGlobal, filmMatches, playerSeasonFilter, playerEventFilter, includeOffRoleFilm]);

  const ourPl = ourLineup[selectedRole];
  const oppPl = oppLineup[selectedRole];
  const roleBase = teamsIndex.role_baselines?.[selectedRole] ?? {};

  // Build uniform-baseline (50) 6-axis radar with metric-appropriate role spreads and REAL units for tooltip inspection
  const h2hRadarData = useMemo(() => {
    return [
      {
        axis: t(locale, "metric_gd14"),
        our: normRadarScore(ourPl.avg_gd14, 0, { isDiff: true, diffSpread: 600 }),
        opp: normRadarScore(oppPl.avg_gd14, 0, { isDiff: true, diffSpread: 600 }),
        avg: 50,
        ourRaw: fmtVal(ourPl.avg_gd14, "g", true),
        oppRaw: fmtVal(oppPl.avg_gd14, "g", true),
        avgRaw: "0g",
      },
      {
        axis: t(locale, "metric_gpm"),
        our: normRadarScore(ourPl.avg_gpm, roleBase.avg_gpm, { spreadFrac: 0.12 }),
        opp: normRadarScore(oppPl.avg_gpm, roleBase.avg_gpm, { spreadFrac: 0.12 }),
        avg: 50,
        ourRaw: fmtVal(ourPl.avg_gpm, " g/m"),
        oppRaw: fmtVal(oppPl.avg_gpm, " g/m"),
        avgRaw: fmtVal(roleBase.avg_gpm, " g/m"),
      },
      {
        axis: t(locale, "metric_ctrl_wards"),
        our: normRadarScore(ourPl.avg_control_wards, roleBase.avg_control_wards, { spreadFrac: 0.45 }),
        opp: normRadarScore(oppPl.avg_control_wards, roleBase.avg_control_wards, { spreadFrac: 0.45 }),
        avg: 50,
        ourRaw: ourPl.avg_control_wards !== null && ourPl.avg_control_wards !== undefined ? `${ourPl.avg_control_wards.toFixed(1)}/g` : "—",
        oppRaw: oppPl.avg_control_wards !== null && oppPl.avg_control_wards !== undefined ? `${oppPl.avg_control_wards.toFixed(1)}/g` : "—",
        avgRaw: roleBase.avg_control_wards ? `${roleBase.avg_control_wards.toFixed(1)}/g` : "—",
      },
      {
        axis: t(locale, "metric_kp"),
        our: normRadarScore(ourPl.avg_kp, roleBase.avg_kp, { spreadFrac: 0.15 }),
        opp: normRadarScore(oppPl.avg_kp, roleBase.avg_kp, { spreadFrac: 0.15 }),
        avg: 50,
        ourRaw: fmtVal(ourPl.avg_kp, "%"),
        oppRaw: fmtVal(oppPl.avg_kp, "%"),
        avgRaw: fmtVal(roleBase.avg_kp, "%"),
      },
      {
        axis: t(locale, "metric_kda"),
        our: normRadarScore(ourPl.avg_kda, roleBase.avg_kda, { spreadFrac: 0.45 }),
        opp: normRadarScore(oppPl.avg_kda, roleBase.avg_kda, { spreadFrac: 0.45 }),
        avg: 50,
        ourRaw: ourPl.avg_kda !== null && ourPl.avg_kda !== undefined ? ourPl.avg_kda.toFixed(2) : "—",
        oppRaw: oppPl.avg_kda !== null && oppPl.avg_kda !== undefined ? oppPl.avg_kda.toFixed(2) : "—",
        avgRaw: roleBase.avg_kda ? roleBase.avg_kda.toFixed(2) : "—",
      },
      {
        axis: t(locale, "metric_vis_m"),
        our: normRadarScore(ourPl.avg_vision_per_min, roleBase.avg_vision_per_min, { spreadFrac: 0.25 }),
        opp: normRadarScore(oppPl.avg_vision_per_min, roleBase.avg_vision_per_min, { spreadFrac: 0.25 }),
        avg: 50,
        ourRaw: ourPl.avg_vision_per_min !== null && ourPl.avg_vision_per_min !== undefined ? `${ourPl.avg_vision_per_min.toFixed(2)}/m` : "—",
        oppRaw: oppPl.avg_vision_per_min !== null && oppPl.avg_vision_per_min !== undefined ? `${oppPl.avg_vision_per_min.toFixed(2)}/m` : "—",
        avgRaw: roleBase.avg_vision_per_min ? `${roleBase.avg_vision_per_min.toFixed(2)}/m` : "—",
      },
    ];
  }, [ourPl, oppPl, roleBase, locale]);

  // Matrix lookup: best counters into `matrixChamp`, hardest matchups for `matrixChamp`, and top 2v2 synergies
  const matrixChampCandidates = useMemo(() => {
    const q = matrixQuery.trim();
    const all = Object.values(model.champions);
    if (!q) return all.sort((a, b) => b.patch_presence - a.patch_presence).slice(0, 28);
    return all
      .map((c) => ({ c, score: scoreEntityMatch(q, c.name, getChampionAliases(c.name)).score }))
      .filter((x) => x.score >= 54)
      .sort((a, b) => b.score - a.score || b.c.patch_presence - a.c.patch_presence)
      .slice(0, 28)
      .map((x) => x.c);
  }, [model.champions, matrixQuery]);

  const matrixDetails = useMemo(() => {
    const target = matrixChamp;
    const weightedCounterScore = (lc: DraftModelBundle["lane_counters"][number]) => {
      const sampleW = lc.games / (lc.games + 8);
      const gdTerm = Math.max(-250, Math.min(500, lc.avg_gd14 ?? 0)) / 80;
      const pres = model.champions[lc.champ]?.patch_presence ?? 0;
      // Dampen dead-patch (<5% presence) small-sample (n<6) counters like 4g Aurelion Sol (-707g) below active meta counters
      const deadPatchDamp = lc.games < 6 && pres < 0.05 ? 0.35 : 1.0;
      return sampleW * (lc.elo_edge * 100 + gdTerm) * deadPatchDamp;
    };
    const countersAgainstTarget = (model.lane_counters ?? [])
      .filter((lc) => lc.vs === target && lc.games >= 4 && weightedCounterScore(lc) > 0)
      .sort((a, b) => weightedCounterScore(b) - weightedCounterScore(a))
      .slice(0, 8);
    const targetGoodInto = (model.lane_counters ?? [])
      .filter((lc) => lc.champ === target && lc.games >= 4 && weightedCounterScore(lc) > 0)
      .sort((a, b) => weightedCounterScore(b) - weightedCounterScore(a))
      .slice(0, 8);
    const topDuos = (model.synergy_pairs ?? [])
      .filter((sp) => (sp.a === target || sp.b === target) && sp.games >= 3)
      .map((sp) => ({
        partner: sp.a === target ? sp.b : sp.a,
        games: sp.games,
        lift: sp.lift,
        elo_edge: sp.elo_edge,
      }))
      .sort((a, b) => {
        const aWin = Math.round(a.elo_edge * 100) >= 0 ? 1 : 0;
        const bWin = Math.round(b.elo_edge * 100) >= 0 ? 1 : 0;
        if (aWin !== bWin) return bWin - aWin;
        return b.lift * (1 + Math.max(-0.35, b.elo_edge * 2.5)) - a.lift * (1 + Math.max(-0.35, a.elo_edge * 2.5));
      })
      .slice(0, 8);
    return { countersAgainstTarget, targetGoodInto, topDuos };
  }, [matrixChamp, model.lane_counters, model.synergy_pairs]);

  // Find shared 2+ game contested champions in the selected lane
  const contestedChamps = useMemo(() => {
    const oppMap = new Map(oppPl.pool.map((p) => [p.champion, p]));
    return ourPl.pool
      .filter((p) => p.games >= 2 && (oppMap.get(p.champion)?.games ?? 0) >= 2)
      .map((p) => ({
        champion: p.champion,
        ourEntry: p,
        oppEntry: oppMap.get(p.champion)!,
      }))
      .sort((a, b) => b.ourEntry.games + b.oppEntry.games - (a.ourEntry.games + a.oppEntry.games));
  }, [ourPl, oppPl]);

  const totalDirectoryCount = teamsIndex.players_directory?.length ?? 0;
  const tier1DirectoryCount = useMemo(
    () => (teamsIndex.players_directory ?? []).filter((p) => p.tier !== "tier2").length,
    [teamsIndex.players_directory]
  );

  // Filtered & sorted global 220+ pro player directory (alias + typo tolerant!)
  const filteredDirectory = useMemo(() => {
    const q = dirQuery.trim();
    const base = (teamsIndex.players_directory ?? []).filter((p) => {
      if (dirTier1Only && p.tier === "tier2") return false;
      if (dirRole !== "all" && p.role !== dirRole) return false;
      if (dirRegion !== "ALL" && p.region !== dirRegion) return false;
      return true;
    });
    if (!q) {
      return base.sort((a, b) => {
        const va = (a[dirSort] as number | null | undefined) ?? -9999;
        const vb = (b[dirSort] as number | null | undefined) ?? -9999;
        return vb - va;
      });
    }
    return base
      .map((p) => ({
        p,
        score: scoreEntityMatch(q, p.player_name, getPlayerAliases(p.player_name), [
          p.team_name,
          ...getTeamAliases(p.team_name),
          ...p.top_champs,
        ]).score,
      }))
      .filter((x) => x.score >= 48)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const va = (a.p[dirSort] as number | null | undefined) ?? -9999;
        const vb = (b.p[dirSort] as number | null | undefined) ?? -9999;
        return vb - va;
      })
      .map((x) => x.p);
  }, [teamsIndex.players_directory, dirTier1Only, dirRole, dirRegion, dirQuery, dirSort]);

  const globalReqRef = useRef(0);
  const [showAllDirRows, setShowAllDirRows] = useState(false);

  const handleOpenGlobalPlayer = async (entry: PlayerDirectoryEntry) => {
    const reqId = ++globalReqRef.current;
    setPlayerEventFilter("ALL");
    onEnsureFilmLoaded?.();
    setLoadingGlobal(true);
    const td = await onFetchTeam(entry.team_id);
    if (reqId !== globalReqRef.current) return;
    setLoadingGlobal(false);
    if (!td) return;
    setPlayerSeasonFilter(td.has_2026 ? "2026" : "2025");
    const pl = td.active_lineup[entry.role];
    if (pl) {
      setInspectedGlobal({ team: td, player: pl });
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    }
  };

  const fmtSoloKD = (
    k: number | null | undefined,
    d: number | null | undefined
  ): string => {
    if (k === null || k === undefined) return "—";
    const dStr = d !== null && d !== undefined ? d.toFixed(2) : "—";
    const net = d !== null && d !== undefined ? k - d : null;
    const netStr =
      net !== null ? ` (${net >= 0 ? "+" : ""}${net.toFixed(2)})` : "";
    return `${k.toFixed(2)} / ${dStr}${netStr}`;
  };

  const allStatRows: Array<{
    label: string;
    tooltip?: string;
    ourVal: number | null | undefined;
    oppVal: number | null | undefined;
    baseVal?: number;
    ourDisplay?: string;
    oppDisplay?: string;
    baseDisplay?: string;
    skipCompare?: boolean;
    lowerIsBetter?: boolean;
    fmt: (v: number | null | undefined) => string;
  }> = [
    {
      label: t(locale, "metric_gd14"),
      ourVal: ourPl.avg_gd14,
      oppVal: oppPl.avg_gd14,
      baseVal: 0,
      fmt: (v) => fmtVal(v, "g", true),
    },
    ...(ourPl.avg_xpd14 !== null && ourPl.avg_xpd14 !== undefined ||
    (oppPl.avg_xpd14 !== null && oppPl.avg_xpd14 !== undefined)
      ? [
          {
            label: t(locale, "metric_xpd14"),
            tooltip: (() => {
              const parts: string[] = [];
              if (ourPl.xpd14_n !== undefined && ourPl.xpd14_n < ourPl.games) {
                parts.push(`${ourPl.player_name}: n=${ourPl.xpd14_n}/${ourPl.games} games`);
              }
              if (oppPl.xpd14_n !== undefined && oppPl.xpd14_n < oppPl.games) {
                parts.push(`${oppPl.player_name}: n=${oppPl.xpd14_n}/${oppPl.games} games`);
              }
              return parts.length > 0
                ? `Synchronized XP@14m differential (${parts.join(" · ")})`
                : undefined;
            })(),
            ourVal: ourPl.avg_xpd14,
            oppVal: oppPl.avg_xpd14,
            baseVal: 0,
            fmt: (v: number | null | undefined) => fmtVal(v, " xp", true),
          },
        ]
      : []),
    {
      label: t(locale, "metric_gpm"),
      ourVal: ourPl.avg_gpm,
      oppVal: oppPl.avg_gpm,
      baseVal: roleBase.avg_gpm,
      fmt: (v) => (v !== null && v !== undefined ? `${Math.round(v)}g/m` : "—"),
    },
    {
      label: t(locale, "metric_gold_pct"),
      ourVal: ourPl.avg_gold_pct,
      oppVal: oppPl.avg_gold_pct,
      baseVal: roleBase.avg_gold_pct,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(1)}%` : "—"),
    },
    {
      label: t(locale, "metric_csm"),
      ourVal: ourPl.avg_cs_per_min,
      oppVal: oppPl.avg_cs_per_min,
      baseVal: roleBase.avg_cs_per_min,
      fmt: (v) => (v !== null && v !== undefined ? v.toFixed(1) : "—"),
    },
    {
      label: t(locale, "metric_ctrl_wards"),
      ourVal: ourPl.avg_control_wards,
      oppVal: oppPl.avg_control_wards,
      baseVal: roleBase.avg_control_wards,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(1)}/game` : "—"),
    },
    {
      label: t(locale, "metric_wards_cleared"),
      ourVal: ourPl.avg_wards_cleared_per_min,
      oppVal: oppPl.avg_wards_cleared_per_min,
      baseVal: roleBase.avg_wards_cleared_per_min,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(2)}/m` : "—"),
    },
    {
      label:
        roleBase.avg_solo_deaths !== undefined
          ? "Solo K / D · Net Solo K−D"
          : "Solo K / D (vs Role Avg K · Net Solo K−D)",
      tooltip:
        "Solo Kills / Solo Deaths per game — highlighted leader compares Net Solo K−D.",
      ourVal:
        ourPl.avg_solo_kills !== null && ourPl.avg_solo_kills !== undefined
          ? ourPl.avg_solo_kills - (ourPl.avg_solo_deaths ?? 0)
          : null,
      oppVal:
        oppPl.avg_solo_kills !== null && oppPl.avg_solo_kills !== undefined
          ? oppPl.avg_solo_kills - (oppPl.avg_solo_deaths ?? 0)
          : null,
      ourDisplay: fmtSoloKD(ourPl.avg_solo_kills, ourPl.avg_solo_deaths),
      oppDisplay: fmtSoloKD(oppPl.avg_solo_kills, oppPl.avg_solo_deaths),
      baseDisplay:
        roleBase.avg_solo_kills !== undefined
          ? roleBase.avg_solo_deaths !== undefined
            ? `${roleBase.avg_solo_kills.toFixed(2)} / ${roleBase.avg_solo_deaths.toFixed(2)}`
            : `Avg K ${roleBase.avg_solo_kills.toFixed(2)}`
          : undefined,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(2)}` : "—"),
    },
    {
      label: t(locale, "metric_early_deaths"),
      ourVal: ourPl.avg_early_deaths_14m,
      oppVal: oppPl.avg_early_deaths_14m,
      baseVal: roleBase.avg_early_deaths_14m,
      lowerIsBetter: true,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(2)}/game` : "—"),
    },
    {
      label: t(locale, "metric_kp"),
      ourVal: ourPl.avg_kp,
      oppVal: oppPl.avg_kp,
      baseVal: roleBase.avg_kp,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(1)}%` : "—"),
    },
    {
      label: t(locale, "metric_kda"),
      ourVal: ourPl.avg_kda,
      oppVal: oppPl.avg_kda,
      baseVal: roleBase.avg_kda,
      fmt: (v) => (v !== null && v !== undefined ? v.toFixed(2) : "—"),
    },
    {
      label: t(locale, "metric_vis_m"),
      ourVal: ourPl.avg_vision_per_min,
      oppVal: oppPl.avg_vision_per_min,
      baseVal: roleBase.avg_vision_per_min,
      fmt: (v) => (v !== null && v !== undefined ? v.toFixed(2) : "—"),
    },
    {
      label: t(locale, "metric_fwd_pct"),
      ourVal: ourPl.avg_forward_pct,
      oppVal: oppPl.avg_forward_pct,
      baseVal: roleBase.avg_forward_pct,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(1)}%` : "—"),
    },
    {
      label: "Blind Pick % / Counter Pick %",
      tooltip:
        "True same-role draft order: % of games picked before (Blind) vs after (Counter) the opposing laner.",
      ourVal: ourPl.p1_blind_rate,
      oppVal: oppPl.p1_blind_rate,
      skipCompare: true,
      ourDisplay:
        ourPl.p1_blind_rate !== null && ourPl.p1_blind_rate !== undefined
          ? `${Math.round(ourPl.p1_blind_rate * 100)}% / ${Math.round((ourPl.p2_counter_rate ?? 0) * 100)}%`
          : "—",
      oppDisplay:
        oppPl.p1_blind_rate !== null && oppPl.p1_blind_rate !== undefined
          ? `${Math.round(oppPl.p1_blind_rate * 100)}% / ${Math.round((oppPl.p2_counter_rate ?? 0) * 100)}%`
          : "—",
      fmt: () => "—",
    },
  ];
  const statRows = allStatRows.filter(
    (row) => (row.ourVal !== null && row.ourVal !== undefined) || (row.oppVal !== null && row.oppVal !== undefined)
  );

  const renderPoolTable = (team: TeamDossier, pl: PlayerProfile) => {
    const poolKey = `${team.team_id}:${pl.player_id || pl.player_name}`;
    const isExpanded = Boolean(expandedPools[poolKey]);
    const visiblePool = isExpanded ? pl.pool : pl.pool.slice(0, 12);
    return (
    <div className="overflow-x-auto max-w-full">
      <table className="w-full text-left font-mono text-[11px] tabular-nums">
        <thead className="border-b border-white/10 text-[9.5px] uppercase text-[#8E8E99]">
          <tr>
            <th className="py-2 pr-2">Champion</th>
            <th className="py-2 px-1.5">W–L</th>
            <th className="py-2 px-1.5">GD@14m</th>
            <th className="py-2 px-1.5">KDA</th>
            <th className="py-2 px-1.5">KP%</th>
            <th
              className="py-2 px-1.5 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4"
              title="Blind Pick count / Counter Pick count (same-role draft order vs opposing laner)"
            >
              Blind/Ctr
            </th>
            <th className="py-2 pl-1.5 text-right">Proof</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {visiblePool.map((pe) => (
            <tr
              key={pe.champion}
              onClick={() =>
                onOpenFilmRoom({
                  champion: pe.champion,
                  playerId: pl.player_id,
                  playerName: pl.player_name,
                  teamId: team.team_id,
                  teamName: team.team_name,
                  role: pl.role,
                })
              }
              title={t(locale, "film_inspect_champ_hint")}
              className="hover:bg-[#38BDF8]/[0.08] cursor-pointer transition-colors"
            >
              <td className="py-1.5 pr-2">
                <div className="flex items-center gap-2">
                  <ChampAvatar name={pe.champion} ddKey={model.champions[pe.champion]?.dd_key} size="xs" />
                  <span className="font-sans text-[12px] font-medium text-[#F6F5F1] underline decoration-white/20 underline-offset-2">
                    {pe.champion}
                  </span>
                  {pe.hot_streak && <Flame className="h-3 w-3 text-amber-300" />}
                </div>
              </td>
              <td className="py-1.5 px-1.5">
                <span className={pe.raw_wr >= 0.55 ? "text-[#34D399]" : pe.raw_wr < 0.45 ? "text-[#FB7185]" : "text-[#E4E4E7]"}>
                  {pe.wins}–{pe.games - pe.wins} ({Math.round(pe.raw_wr * 100)}%)
                </span>
              </td>
              <td className="py-1.5 px-1.5">
                {pe.avg_gd14 !== null ? (
                  <span className={pe.avg_gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                    {pe.avg_gd14 >= 0 ? "+" : ""}
                    {pe.avg_gd14}g
                  </span>
                ) : (
                  <span className="text-[#71717A]">—</span>
                )}
              </td>
              <td className="py-1.5 px-1.5 text-[#D4D4D8]">
                {pe.avg_kda !== null && pe.avg_kda !== undefined ? pe.avg_kda.toFixed(2) : "—"}
              </td>
              <td className="py-1.5 px-1.5 text-[#A1A1AA]">
                {pe.avg_kp !== null && pe.avg_kp !== undefined ? `${Math.round(pe.avg_kp)}%` : "—"}
              </td>
              <td className="py-1.5 px-1.5 text-[#8E8E99]">
                {pe.blind_p1 ?? 0}/{pe.counter_p2 ?? 0}
              </td>
              <td className="py-1.5 pl-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() =>
                    onOpenFilmRoom({
                      champion: pe.champion,
                      playerId: pl.player_id,
                      playerName: pl.player_name,
                      teamId: team.team_id,
                      teamName: team.team_name,
                      role: pl.role,
                    })
                  }
                  className="tactical-btn inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/25 cursor-pointer"
                >
                  <Film className="h-3 w-3" />
                  {pe.games} {pe.games === 1 ? "game" : "games"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pl.pool.length > 12 && (
        <div className="mt-2 text-center">
          <button
            type="button"
            onClick={() =>
              setExpandedPools((prev) => ({ ...prev, [poolKey]: !prev[poolKey] }))
            }
            className="tactical-btn rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1 font-mono text-[10.5px] text-[#7DD3FC] hover:border-[#38BDF8]/40 hover:bg-white/[0.07] cursor-pointer"
          >
            {isExpanded
              ? "Show top 12"
              : `Show all ${pl.pool.length} champions (+${pl.pool.length - 12} more)`}
          </button>
        </div>
      )}
    </div>
    );
  };

  const ourTopChamp = ourPl.pool[0]?.champion;
  const oppTopChamp = oppPl.pool[0]?.champion;

  return (
    <div className="space-y-7 min-w-0 max-w-full overflow-x-hidden">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-4 min-w-0">
        <div className="max-w-2xl min-w-0">
          <h1 className="font-broadcast text-[32px] sm:text-[44px] font-extrabold uppercase tracking-[-0.015em] text-white leading-none break-words">
            {t(locale, "player_lab_title")}
          </h1>
          <p className="mt-1.5 text-[13.5px] text-[#94A3B8]">
            {statRows.length} role-normalized laning & economy metrics · {teamsIndex.players_directory?.length ?? 0} pro starters · Counter & 2v2 matrix
          </p>
        </div>

        <div className="max-w-full overflow-x-auto">
          <SegmentedTabs
            layoutId="player-lab-mode"
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
              if (nextMode !== "directory") setInspectedGlobal(null);
            }}
            size="md"
            options={[
              { id: "h2h", label: t(locale, "player_mode_h2h") },
              {
                id: "directory",
                label: t(locale, "player_mode_directory"),
                badge: `(${teamsIndex.players_directory?.length ?? 0})`,
              },
              { id: "matrix", label: t(locale, "player_mode_matrix") },
            ]}
          />
        </div>
      </div>

      {/* ================= MODE 1: 5-LANE CINEMATIC DUAL-SPLASH HEAD-TO-HEAD ================= */}
      {mode === "h2h" && (
        <div className="space-y-6 min-w-0">
          {/* 5-Lane Interactive Selector Strip (Stacked dual-row cards: full player names, zero ellipsis, aligned single-line headers) */}
          <div
            role="group"
            aria-label="5-lane 1v1 selector"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
          >
            {ROLES.map((r) => {
              const pA = ourLineup[r];
              const pB = oppLineup[r];
              const gdDiff =
                pA.avg_gd14 !== null && pB.avg_gd14 !== null
                  ? Math.round(pA.avg_gd14 - pB.avg_gd14)
                  : null;
              const isAct = selectedRole === r;
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={isAct}
                  onClick={() => setSelectedRole(r)}
                  className={`interactive-card rounded-2xl p-3.5 text-left space-y-2.5 cursor-pointer min-w-0 ${
                    isAct
                      ? "!border-[#38BDF8]/65 !bg-[#38BDF8]/14 shadow-[0_12px_32px_-12px_rgba(56,189,248,0.55)]"
                      : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider">
                    <span
                      className={`whitespace-nowrap ${
                        isAct ? "text-[#7DD3FC]" : "text-[#94A3B8]"
                      }`}
                    >
                      {roleLabel(r, locale)}
                    </span>
                    <span
                      title={`Average Gold Diff at 14:00 gap across all pro games (${pA.player_name} ${fmtVal(pA.avg_gd14, "g", true)} vs ${pB.player_name} ${fmtVal(pB.avg_gd14, "g", true)})`}
                      className={`font-mono normal-case tracking-normal whitespace-nowrap shrink-0 tabular-nums cursor-help ${
                        gdDiff === null ? "text-[#94A3B8]" : gdDiff >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                      }`}
                    >
                      @14m {gdDiff === null ? "no data" : `${gdDiff >= 0 ? "+" : ""}${gdDiff}g`}
                    </span>
                  </div>

                  <div className="space-y-1.5 border-t border-white/[0.07] pt-2">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#38BDF8]"
                          aria-hidden="true"
                        />
                        <span className="truncate font-display text-[14px] font-bold text-[#7DD3FC] leading-tight">
                          {pA.player_name}
                        </span>
                      </span>
                      <span
                        title="KDA · 3+ game comfort pool"
                        className="font-mono text-[10.5px] text-[#94A3B8] whitespace-nowrap shrink-0 tabular-nums"
                      >
                        {hasPlayerData(pA) ? `${pA.avg_kda?.toFixed(1) ?? "—"} KDA · ${pA.comfort_count_ge3} pool` : "no data"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#FB7185]"
                          aria-hidden="true"
                        />
                        <span className="truncate font-display text-[14px] font-bold text-[#FDA4AF] leading-tight">
                          {pB.player_name}
                        </span>
                      </span>
                      <span
                        title="KDA · 3+ game comfort pool"
                        className="font-mono text-[10.5px] text-[#94A3B8] whitespace-nowrap shrink-0 tabular-nums"
                      >
                        {hasPlayerData(pB) ? `${pB.avg_kda?.toFixed(1) ?? "—"} KDA · ${pB.comfort_count_ge3} pool` : "no data"}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Cinematic Dual-Splash Lane Head-to-Head Hero Stage */}
          <StageReveal transitionKey={`${ourTeam.team_id}-${oppTeam.team_id}-${selectedRole}`} className="space-y-6">
          <section className="obsidian-stage relative overflow-hidden rounded-[28px] border border-white/[0.11] bg-[#070B14] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_28px_60px_-24px_rgba(0,0,0,0.92)]">
            {/* Split Dual Champion Splash Backdrops (Left = Our Laner's #1 Champ, Right = Opp Laner's #1 Champ) */}
            <div className="pointer-events-none absolute inset-0 grid grid-cols-2" aria-hidden="true">
              <div className="relative h-full w-full overflow-hidden">
                {ourTopChamp && (
                  <ChampSplashBackdrop
                    name={ourTopChamp}
                    ddKey={model.champions[ourTopChamp]?.dd_key}
                    variant="split-left"
                  />
                )}
              </div>
              <div className="relative h-full w-full overflow-hidden">
                {oppTopChamp && (
                  <ChampSplashBackdrop
                    name={oppTopChamp}
                    ddKey={model.champions[oppTopChamp]?.dd_key}
                    variant="split-right"
                  />
                )}
              </div>
            </div>

            <div className="relative z-10 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-4 sm:gap-5 p-4 sm:p-7">
              {/* Left Player Spotlight */}
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                {ourTopChamp && (
                  <ChampAvatar
                    name={ourTopChamp}
                    ddKey={model.champions[ourTopChamp]?.dd_key}
                    size="xl"
                    className="shrink-0 ring-2 ring-[#38BDF8]/50 shadow-xl"
                  />
                )}
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 min-w-0">
                    {!isTeamTagRedundant(ourTeam.team_name) && (
                      <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
                    )}
                    <span className="truncate text-[12px] font-semibold text-[#7DD3FC]">{ourTeam.team_name}</span>
                  </div>
                  <div className="font-broadcast text-[30px] sm:text-[46px] font-extrabold uppercase tracking-tight text-white leading-[0.92] truncate">
                    {ourPl.player_name}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11.5px] sm:text-[12px] text-[#CBD5E1] tabular-nums">
                    <span>{ourPl.games} {ourPl.games === 1 ? "game" : "games"}</span>
                    <span className="text-[#34D399] font-semibold">
                      {Math.round(ourPl.win_rate * 100)}% WR
                    </span>
                    <span>GD@14m {fmtVal(ourPl.avg_gd14, "g", true)}</span>
                    <span>KDA {ourPl.avg_kda?.toFixed(2) ?? "—"}</span>
                  </div>
                </div>
              </div>

              {/* Center VS + Swap Control */}
              <div className="flex flex-row md:flex-col items-center justify-center gap-2">
                <span className="bento-glass rounded-full px-3.5 py-1 font-mono text-[11px] font-bold uppercase tracking-widest text-white">
                  {roleLabel(selectedRole, locale)}
                </span>
                <button
                  type="button"
                  onClick={onSwapTeams}
                  aria-label={t(locale, "swap_teams")}
                  title={t(locale, "swap_teams")}
                  className="bento-glass tactical-btn rounded-full p-2 text-[#CBD5E1] hover:bg-white/[0.14] hover:text-white cursor-pointer"
                >
                  <ArrowLeftRight className="h-4 w-4" />
                </button>
              </div>

              {/* Right Player Spotlight */}
              <div className="flex items-center justify-end gap-3 sm:gap-4 min-w-0 text-right">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center justify-end gap-2 min-w-0">
                    <span className="truncate text-[12px] font-semibold text-[#FDA4AF]">{oppTeam.team_name}</span>
                    {!isTeamTagRedundant(oppTeam.team_name) && (
                      <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
                    )}
                  </div>
                  <div className="font-broadcast text-[30px] sm:text-[46px] font-extrabold uppercase tracking-tight text-white leading-[0.92] truncate">
                    {oppPl.player_name}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 font-mono text-[11.5px] sm:text-[12px] text-[#CBD5E1] tabular-nums">
                    <span>KDA {oppPl.avg_kda?.toFixed(2) ?? "—"}</span>
                    <span>GD@14m {fmtVal(oppPl.avg_gd14, "g", true)}</span>
                    <span className="text-[#34D399] font-semibold">
                      {Math.round(oppPl.win_rate * 100)}% WR
                    </span>
                    <span>{oppPl.games} {oppPl.games === 1 ? "game" : "games"}</span>
                  </div>
                </div>
                {oppTopChamp && (
                  <ChampAvatar
                    name={oppTopChamp}
                    ddKey={model.champions[oppTopChamp]?.dd_key}
                    size="xl"
                    className="shrink-0 ring-2 ring-[#F43F5E]/50 shadow-xl"
                  />
                )}
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 min-w-0">
            {/* Left 5 Cols: 6-Axis Role-Normalized Radar */}
            <div className="xl:col-span-5 bento-card rounded-[26px] p-5 sm:p-6 flex flex-col justify-between min-w-0 overflow-hidden">
              <SectionHeading
                title={`${roleLabel(selectedRole, locale)}: ${ourPl.player_name} vs ${oppPl.player_name}`}
                subtitle={t(locale, "role_baseline_note")}
              />
              <div className="h-[290px] w-full min-w-0">
                <ResponsiveContainer width="100%" height={290}>
                  <RadarChart
                    data={h2hRadarData}
                    outerRadius="64%"
                    margin={{ top: 10, right: 32, bottom: 10, left: 32 }}
                  >
                    <PolarGrid stroke="rgba(255,255,255,0.11)" />
                    <PolarAngleAxis dataKey="axis" tick={{ fill: "#D4D4D8", fontSize: 10.5 }} />
                    <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const row = payload[0]?.payload as {
                          axis: string;
                          ourRaw: string;
                          oppRaw: string;
                          avgRaw: string;
                        };
                        if (!row) return null;
                        return (
                          <div className="obsidian-stage rounded-lg border border-white/15 bg-[#0D0D14]/95 px-3 py-2 font-mono text-[11px] shadow-xl space-y-1">
                            <div className="font-semibold text-[#F6F5F1]">{row.axis}</div>
                            <div className="text-[#38BDF8]">
                              {ourPl.player_name}: <strong>{row.ourRaw}</strong>
                            </div>
                            <div className="text-[#F43F5E]">
                              {oppPl.player_name}: <strong>{row.oppRaw}</strong>
                            </div>
                            <div className="text-[#8E8E99]">
                              {t(locale, "vs_league")}: {row.avgRaw}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Radar
                      name={t(locale, "vs_league")}
                      dataKey="avg"
                      stroke="#71717A"
                      strokeDasharray="4 4"
                      fill="transparent"
                      isAnimationActive={false}
                    />
                    <Radar
                      name={`${ourPl.player_name} (${ourTeam.team_name})`}
                      dataKey="our"
                      stroke="#3B82F6"
                      fill="#3B82F6"
                      fillOpacity={0.26}
                      strokeWidth={2.2}
                      dot={{ r: 3.5, fill: "#60A5FA", strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                    <Radar
                      name={`${oppPl.player_name} (${oppTeam.team_name})`}
                      dataKey="opp"
                      stroke="#EF4444"
                      fill="#EF4444"
                      fillOpacity={0.22}
                      strokeWidth={2.2}
                      dot={{ r: 3.5, fill: "#F87171", strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-4 pt-2 text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#60A5FA]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#3B82F6]" />
                  {ourPl.player_name} ({ourTeam.team_name})
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#F87171]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" />
                  {oppPl.player_name} ({oppTeam.team_name})
                </span>
              </div>
            </div>

            {/* Right 7 Cols: 14-Metric Exact Pro Box & Laning Comparison */}
            <div className="xl:col-span-7 bento-card rounded-[26px] p-5 sm:p-6 min-w-0 overflow-hidden">
              <SectionHeading
                title="Exact Laning, Economy & Combat Metrics"
                right={
                  <span className="font-mono text-[10.5px] text-[#8E8E99]">
                    {ourPl.games} vs {oppPl.games} games
                  </span>
                }
              />
              <div className="divide-y divide-white/[0.05] font-mono text-[11.5px] sm:text-[12px] tabular-nums">
                {statRows.map((row) => {
                  const ourLeads =
                    !row.skipCompare &&
                    row.ourVal !== null &&
                    row.ourVal !== undefined &&
                    row.oppVal !== null &&
                    row.oppVal !== undefined &&
                    (row.lowerIsBetter ? row.ourVal < row.oppVal : row.ourVal > row.oppVal);
                  const oppLeads =
                    !row.skipCompare &&
                    row.ourVal !== null &&
                    row.ourVal !== undefined &&
                    row.oppVal !== null &&
                    row.oppVal !== undefined &&
                    (row.lowerIsBetter ? row.oppVal < row.ourVal : row.oppVal > row.ourVal);

                  const ourDisplay = row.ourDisplay ?? row.fmt(row.ourVal);
                  const oppDisplay = row.oppDisplay ?? row.fmt(row.oppVal);
                  const baseLabel =
                    row.baseDisplay ??
                    (row.baseVal !== undefined && !row.skipCompare && row.baseVal !== 0
                      ? row.fmt(row.baseVal)
                      : null);

                  return (
                    <div
                      key={row.label}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)] items-center gap-1.5 sm:gap-2 py-2"
                    >
                      <div
                        className={`text-left leading-tight break-words ${ourLeads ? "font-bold text-[#38BDF8]" : "text-[#D4D4D8]"}`}
                      >
                        {ourDisplay}
                      </div>
                      <div
                        title={row.tooltip}
                        className={`text-center font-sans text-[11.5px] sm:text-[12px] text-[#8E8E99] break-words ${
                          row.tooltip ? "cursor-help" : ""
                        }`}
                      >
                        {row.label === t(locale, "metric_gd14") ? (
                          <Term id="gd14" locale={locale}>{row.label}</Term>
                        ) : row.label === t(locale, "metric_xpd14") ? (
                          <Term id="xpd14" locale={locale}>{row.label}</Term>
                        ) : (
                          row.label
                        )}
                        {baseLabel && (
                          <span className="ml-1 font-mono text-[10px] text-[#52525B]">
                            ({baseLabel})
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-right leading-tight break-words ${oppLeads ? "font-bold text-[#F43F5E]" : "text-[#D4D4D8]"}`}
                      >
                        {oppDisplay}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Contested Shared Champions */}
          <div className="bento-card rounded-[26px] p-5 min-w-0">
            <SectionHeading title={t(locale, "contested_picks_heading")} />
            {contestedChamps.length === 0 ? (
              <p className="text-[12.5px] text-[#8E8E99]">{t(locale, "no_contested_picks")}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {contestedChamps.map(({ champion, ourEntry, oppEntry }) => (
                  <button
                    key={champion}
                    type="button"
                    onClick={() =>
                      onOpenFilmRoom({
                        champion,
                        role: selectedRole,
                      })
                    }
                    title={t(locale, "film_inspect_champ_hint")}
                    className="tactical-btn luxury-card rounded-xl p-3 space-y-2 text-left hover:border-[#38BDF8]/50 cursor-pointer min-w-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChampAvatar name={champion} ddKey={model.champions[champion]?.dd_key} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate font-display text-[17px] font-semibold uppercase text-[#F6F5F1]">
                          {champion}
                        </div>
                        <div className="font-mono text-[10px] text-[#38BDF8]">
                          {ourEntry.games + oppEntry.games} combined games
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10.5px] tabular-nums border-t border-white/[0.06] pt-2">
                      <span className="text-[#38BDF8]">
                        {ourPl.player_name}: {ourEntry.wins}–{ourEntry.games - ourEntry.wins} (
                        {Math.round(ourEntry.raw_wr * 100)}%)
                      </span>
                      <span className="text-[#F43F5E]">
                        {oppPl.player_name}: {oppEntry.wins}–{oppEntry.games - oppEntry.wins} (
                        {Math.round(oppEntry.raw_wr * 100)}%)
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Side-by-Side Full Champion Pool Tables */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 min-w-0">
            <div className="bento-card rounded-[26px] p-5 min-w-0 overflow-hidden">
              <SectionHeading
                title={`${ourPl.player_name} (${ourTeam.team_name})`}
                subtitle={`${ourPl.comfort_count_ge3} comfort (3+ games) · ${ourPl.played_distinct} distinct · K/D/A ${ourPl.avg_kills}/${ourPl.avg_deaths}/${ourPl.avg_assists}`}
              />
              {renderPoolTable(ourTeam, ourPl)}
            </div>
            <div className="bento-card rounded-[26px] p-5 min-w-0 overflow-hidden">
              <SectionHeading
                title={`${oppPl.player_name} (${oppTeam.team_name})`}
                subtitle={`${oppPl.comfort_count_ge3} comfort (3+ games) · ${oppPl.played_distinct} distinct · K/D/A ${oppPl.avg_kills}/${oppPl.avg_deaths}/${oppPl.avg_assists}`}
              />
              {renderPoolTable(oppTeam, oppPl)}
            </div>
          </div>
          </StageReveal>
        </div>
      )}

      {/* ================= MODE 2: GLOBAL PRO PLAYER DIRECTORY (220+ STARTERS) ================= */}
      {mode === "directory" && !inspectedGlobal && (
        <div className="bento-card rounded-[26px] p-4 sm:p-5 space-y-4 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              {(["all", ...ROLES] as const).map((rf) => (
                <button
                  key={rf}
                  type="button"
                  onClick={() => setDirRole(rf)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] uppercase cursor-pointer ${
                    dirRole === rf
                      ? "border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#7DD3FC]"
                      : "border-white/[0.08] bg-white/[0.02] text-[#8E8E99] hover:text-white"
                  }`}
                >
                  {rf === "all" ? "All Roles" : roleLabel(rf, locale)}
                </button>
              ))}
              <select
                id="players-directory-region"
                name="players-directory-region"
                aria-label="Filter league region"
                value={dirRegion}
                onChange={(e) => setDirRegion(e.target.value)}
                className="ml-0 sm:ml-1 rounded-lg border border-white/10 bg-white/[0.035] px-2.5 py-1 font-mono text-[10.5px] text-[#E4E4E7] max-w-full"
              >
                <option value="ALL">All Leagues</option>
                <option value="LCS / Americas">LCS / Americas</option>
                <option value="LEC / EMEA">LEC / EMEA</option>
                <option value="LCK">LCK</option>
              </select>
              <div
                role="group"
                aria-label="Tier filter"
                className="inline-flex items-center rounded-lg border border-white/10 bg-white/[0.03] p-0.5 font-mono text-[10.5px]"
              >
                <button
                  type="button"
                  aria-pressed={dirTier1Only}
                  onClick={() => setDirTier1Only(true)}
                  title={`Show Tier-1 starters only (${tier1DirectoryCount} players, excludes Tier-2 / Promotion rosters)`}
                  className={`rounded-md px-2 py-0.5 cursor-pointer transition-colors ${
                    dirTier1Only
                      ? "bg-[#10B981]/20 text-[#6EE7B7] font-semibold"
                      : "text-[#8E8E99] hover:text-white"
                  }`}
                >
                  {t(locale, "tier1_only_label")} ({tier1DirectoryCount})
                </button>
                <button
                  type="button"
                  aria-pressed={!dirTier1Only}
                  onClick={() => setDirTier1Only(false)}
                  title={`Show all starters across Tier-1 + Promotion (${totalDirectoryCount} players)`}
                  className={`rounded-md px-2 py-0.5 cursor-pointer transition-colors ${
                    !dirTier1Only
                      ? "bg-[#38BDF8]/20 text-[#7DD3FC] font-semibold"
                      : "text-[#8E8E99] hover:text-white"
                  }`}
                >
                  All Tiers ({totalDirectoryCount})
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
              <div className="relative w-full sm:w-64 min-w-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  id="players-directory-search"
                  name="players-directory-search"
                  aria-label={t(locale, "search_players_placeholder")}
                  type="text"
                  value={dirQuery}
                  onChange={(e) => setDirQuery(e.target.value)}
                  placeholder={t(locale, "search_players_placeholder")}
                  className="w-full rounded-lg border border-white/10 bg-[#0A0A0E] pl-8 pr-3 py-1.5 text-[12px] text-[#F6F5F1] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <select
                id="players-directory-sort"
                name="players-directory-sort"
                aria-label={t(locale, "sort_by_label")}
                value={dirSort}
                onChange={(e) => setDirSort(e.target.value as SortKey)}
                className="rounded-lg border border-white/10 bg-white/[0.035] px-2.5 py-1.5 font-mono text-[11px] text-[#7DD3FC] max-w-full"
              >
                <option value="avg_gd14">{t(locale, "sort_by_label")}: GD@14m</option>
                <option value="avg_gpm">{t(locale, "sort_by_label")}: GPM</option>
                <option value="avg_cs_per_min">{t(locale, "sort_by_label")}: CS/Min</option>
                <option value="avg_control_wards">{t(locale, "sort_by_label")}: Ctrl Wards/game</option>
                <option value="avg_solo_kills">{t(locale, "sort_by_label")}: Solo Kills/game</option>
                <option value="avg_kp">{t(locale, "sort_by_label")}: KP%</option>
                <option value="avg_kda">{t(locale, "sort_by_label")}: KDA</option>
                <option value="avg_vision_per_min">{t(locale, "sort_by_label")}: Vision/m</option>
                <option value="win_rate">{t(locale, "sort_by_label")}: WR%</option>
                <option value="comfort_count_ge3">
                  {t(locale, "sort_by_label")}: Comfort Pool
                </option>
              </select>
              <button
                type="button"
                disabled={filteredDirectory.length === 0}
                onClick={() => {
                  const csv = formatPlayerDirectoryCsv(filteredDirectory, locale);
                  const roleTag = dirRole === "all" ? "all-roles" : dirRole;
                  downloadCsvFile(csv, `d-rift-players-${roleTag}.csv`);
                  toast.success(
                    `Exported ${filteredDirectory.length} players to CSV (Excel-ready).`,
                    { id: "players-csv", duration: 2200 }
                  );
                }}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#E2E8F0] hover:bg-white/[0.12] hover:text-white disabled:opacity-40 cursor-pointer tabular-nums"
              >
                <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>
                  {t(locale, "export_csv_btn")} ({filteredDirectory.length})
                </span>
              </button>
            </div>
          </div>

          {loadingGlobal && (
            <div className="font-mono text-[11px] text-[#7DD3FC]">{t(locale, "loading_team")}</div>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#94A3B8]">
            <span>
              Showing <strong className="text-[#F6F5F1]">{filteredDirectory.length}</strong> of{" "}
              {totalDirectoryCount} starters
              {dirTier1Only ? " (Tier-1 only)" : " (All tiers)"}
            </span>
            <span className="sm:hidden text-[10px] text-[#7DD3FC]">Swipe table →</span>
          </div>

          <div className="overflow-x-auto max-w-full -mx-1 px-1">
            <table className="w-full min-w-[780px] text-left font-mono text-[11.5px] tabular-nums">
              <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                <tr>
                  <th className="sticky left-0 z-10 bg-[var(--bg-surface)] py-2 pr-2">Player</th>
                  <th className="py-2 px-2">Team</th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "win_rate" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Win Rate"
                  >
                    WR
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_gd14" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Gold Difference at 14:00"
                  >
                    GD@14m
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_gpm" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Gold Per Minute"
                  >
                    GPM
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_cs_per_min" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Creep Score per Minute"
                  >
                    CS/m
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_control_wards" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Control Wards Purchased per Game"
                  >
                    CW/game
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_solo_kills" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Solo Kills per Game"
                  >
                    Solo K/game
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_kp" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Kill Participation %"
                  >
                    <Term id="kp" locale={locale}>KP%</Term>
                  </th>
                  <th
                    className="py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4"
                    title="First Blood Participation %"
                  >
                    FB%
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_kda" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="(Kills + Assists) / Deaths"
                  >
                    KDA
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "avg_vision_per_min" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Vision Score per Minute"
                  >
                    V/m
                  </th>
                  <th
                    className={`py-2 px-2 cursor-help underline decoration-dotted decoration-current/35 underline-offset-4 ${
                      dirSort === "comfort_count_ge3" ? "text-[#7DD3FC]" : ""
                    }`}
                    title="Comfort Pool (3+ games) / Distinct Champions Played"
                  >
                    Pool
                  </th>
                  <th className="py-2 pl-2">Top Pool</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {(showAllDirRows ? filteredDirectory : filteredDirectory.slice(0, 60)).map((p) => (
                  <tr
                    key={`${p.team_id}-${p.player_id}-${p.role}`}
                    onClick={() => handleOpenGlobalPlayer(p)}
                    className="hover:bg-[#38BDF8]/[0.06] cursor-pointer transition-colors"
                  >
                    <td className="sticky left-0 z-10 bg-[var(--bg-surface)] py-2 pr-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] text-[#38BDF8]">
                          {roleLabel(p.role, locale)}
                        </span>
                        <span className="font-sans text-[13px] font-semibold text-[#F6F5F1]">
                          {p.player_name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-2 font-sans text-[12px] text-[#A1A1AA]">
                      {p.team_name}{" "}
                      <span className="font-mono text-[9.5px] text-[#71717A]">({p.era_label})</span>
                    </td>
                    <td className="py-2 px-2">
                      <span className={p.win_rate >= 0.55 ? "text-[#34D399]" : p.win_rate < 0.45 ? "text-[#FB7185]" : "text-[#E4E4E7]"}>
                        {Math.round(p.win_rate * 100)}%
                      </span>{" "}
                      <span className="text-[10px] text-[#71717A]">({p.games} {p.games === 1 ? "game" : "games"})</span>
                    </td>
                    <td className="py-2 px-2">
                      {p.avg_gd14 !== null ? (
                        <span className={p.avg_gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                          {p.avg_gd14 >= 0 ? "+" : ""}
                          {p.avg_gd14}g
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 px-2 text-[#D4D4D8]">{p.avg_gpm ?? "—"}</td>
                    <td className="py-2 px-2 text-[#A1A1AA]">{p.avg_cs_per_min?.toFixed(1) ?? "—"}</td>
                    <td className="py-2 px-2 text-[#D4D4D8]">
                      {p.avg_control_wards !== null && p.avg_control_wards !== undefined
                        ? p.avg_control_wards.toFixed(1)
                        : "—"}
                    </td>
                    <td className="py-2 px-2 text-[#E4E4E7]">
                      {p.avg_solo_kills !== null && p.avg_solo_kills !== undefined
                        ? p.avg_solo_kills.toFixed(2)
                        : "—"}
                    </td>
                    <td className="py-2 px-2 text-[#D4D4D8]">{p.avg_kp !== null ? `${p.avg_kp}%` : "—"}</td>
                    <td className="py-2 px-2 text-[#A1A1AA]">
                      {p.fb_part_rate !== null && p.fb_part_rate !== undefined
                        ? `${Math.round(p.fb_part_rate * 100)}%`
                        : "—"}
                    </td>
                    <td className="py-2 px-2 text-[#7DD3FC]">{p.avg_kda?.toFixed(2) ?? "—"}</td>
                    <td className="py-2 px-2 text-[#7DD3FC]">{p.avg_vision_per_min?.toFixed(2) ?? "—"}</td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      <span className="font-semibold text-[#F6F5F1]">{p.comfort_count_ge3} pool</span>
                      <span className="text-[10px] text-[#71717A]">/{p.played_distinct}</span>
                    </td>
                    <td className="py-2 pl-2">
                      <div className="flex items-center gap-1">
                        {p.top_champs.slice(0, 3).map((ch) => (
                          <ChampAvatar key={ch} name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" />
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredDirectory.length > 60 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 text-[12px]">
              <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                Showing {showAllDirRows ? filteredDirectory.length : 60} of {filteredDirectory.length} players
              </span>
              <button
                type="button"
                onClick={() => setShowAllDirRows((v) => !v)}
                className="tactical-btn rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-3 py-1 text-[11.5px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
              >
                {showAllDirRows ? "Show Top 60" : `Show All ${filteredDirectory.length} Players`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Deep Single-Player Dossier (from Global Directory click!) */}
      {mode === "directory" && inspectedGlobal && (
        <StageReveal transitionKey={inspectedGlobal.player.player_id} className="space-y-5">
          <button
            type="button"
            onClick={() => setInspectedGlobal(null)}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#E4E4E7] hover:border-[#38BDF8]/45 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t(locale, "back_to_directory")}
          </button>

          <div className="bento-card rounded-[26px] p-5 space-y-5">
            {(() => {
              const useScopedFilm =
                filmMode === "full_corpus" &&
                inspectedPlayerFilm !== null &&
                inspectedPlayerFilm.scopedGames > 0;
              const isCustomFilmSlice =
                useScopedFilm &&
                (playerEventFilter !== "ALL" ||
                  playerSeasonFilter !== (inspectedGlobal.team.has_2026 ? "2026" : "2025"));
              const hdrEraLabel = useScopedFilm
                ? playerEventFilter !== "ALL"
                  ? playerEventFilter
                  : playerSeasonFilter === "all"
                    ? inspectedPlayerFilm.n2025 > 0 && inspectedPlayerFilm.n2026 > 0
                      ? "All Splits (2025–2026)"
                      : inspectedGlobal.team.active_era_label
                    : `${playerSeasonFilter} Season`
                : inspectedGlobal.team.active_era_label;
              const hdrWr = useScopedFilm
                ? inspectedPlayerFilm.scopedWr
                : inspectedGlobal.player.win_rate;
              const hdrWins = useScopedFilm
                ? inspectedPlayerFilm.scopedWins
                : inspectedGlobal.player.wins;
              const hdrGames = useScopedFilm
                ? inspectedPlayerFilm.scopedGames
                : inspectedGlobal.player.games;
              const hdrKda = useScopedFilm
                ? inspectedPlayerFilm.scopedKda
                : inspectedGlobal.player.avg_kda;
              const hdrK = useScopedFilm
                ? inspectedPlayerFilm.scopedAvgKills
                : inspectedGlobal.player.avg_kills;
              const hdrD = useScopedFilm
                ? inspectedPlayerFilm.scopedAvgDeaths
                : inspectedGlobal.player.avg_deaths;
              const hdrA = useScopedFilm
                ? inspectedPlayerFilm.scopedAvgAssists
                : inspectedGlobal.player.avg_assists;
              const hdrGd14 = useScopedFilm
                ? inspectedPlayerFilm.scopedGd14
                : inspectedGlobal.player.avg_gd14;
              const hdrCsm = useScopedFilm
                ? inspectedPlayerFilm.scopedAvgCsm
                : inspectedGlobal.player.avg_cs_per_min;
              const kpiCtrlWards = useScopedFilm
                ? `${inspectedPlayerFilm.scopedAvgControlWards.toFixed(1)}/g`
                : inspectedGlobal.player.avg_control_wards !== null &&
                    inspectedGlobal.player.avg_control_wards !== undefined
                  ? `${inspectedGlobal.player.avg_control_wards.toFixed(1)}/g`
                  : "—";
              const kpiSoloKills = useScopedFilm
                ? `${inspectedPlayerFilm.scopedAvgSoloKills.toFixed(2)}/g`
                : `${inspectedGlobal.player.avg_solo_kills?.toFixed(2) ?? "—"} / ${inspectedGlobal.player.avg_solo_deaths?.toFixed(2) ?? "—"}`;
              const kpiVisPerMin = useScopedFilm
                ? inspectedPlayerFilm.scopedAvgVisionPerMin.toFixed(2)
                : (inspectedGlobal.player.avg_vision_per_min?.toFixed(2) ?? "—");
              const eraSuffix = isCustomFilmSlice ? " (Era)" : "";
              return (
              <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#38BDF8]">
                  {roleLabel(inspectedGlobal.player.role, locale)} · {inspectedGlobal.team.team_name} ·{" "}
                  {hdrEraLabel}
                </div>
                <h2 className="mt-1 font-display text-[34px] font-semibold uppercase text-[#F6F5F1] leading-none">
                  {inspectedGlobal.player.player_name}
                </h2>
              </div>
              <div
                data-testid="player-dossier-header-kpis"
                className="flex flex-wrap gap-2 font-mono text-[11px] tabular-nums"
              >
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  WR <strong className="text-[#34D399]">{Math.round(hdrWr * 100)}%</strong> (
                  {hdrWins}–{hdrGames - hdrWins})
                </span>
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  KDA <strong className="text-[#7DD3FC]">{hdrKda?.toFixed(2) ?? "—"}</strong> (
                  {hdrK}/{hdrD}/{hdrA})
                </span>
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  GD@14m{" "}
                  <strong
                    className={(hdrGd14 ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}
                  >
                    {fmtVal(hdrGd14, "g", true)}
                  </strong>
                </span>
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  GPM{eraSuffix} <strong className="text-[#F6F5F1]">{inspectedGlobal.player.avg_gpm ?? "—"}</strong> · CS/m{" "}
                  <strong className="text-[#7DD3FC]">{hdrCsm?.toFixed(1) ?? "—"}</strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 font-mono text-[11px] tabular-nums">
              {(
                [
                  [
                    `${t(locale, "metric_wards_cleared")}${eraSuffix}`,
                    inspectedGlobal.player.avg_wards_cleared_per_min !== null &&
                    inspectedGlobal.player.avg_wards_cleared_per_min !== undefined
                      ? `${inspectedGlobal.player.avg_wards_cleared_per_min.toFixed(2)}/m`
                      : "—",
                  ],
                  [`${t(locale, "metric_gold_pct")}${eraSuffix}`, fmtVal(inspectedGlobal.player.avg_gold_pct, "%")],
                  [t(locale, "metric_ctrl_wards"), kpiCtrlWards],
                  [useScopedFilm ? "Solo Kills" : t(locale, "metric_solo_kills"), kpiSoloKills],
                  [`${t(locale, "metric_kp")}${eraSuffix}`, fmtVal(inspectedGlobal.player.avg_kp, "%")],
                  [t(locale, "metric_vis_m"), kpiVisPerMin],
                ] as const
              ).map(([lbl, val]) => (
                <div key={lbl} className="luxury-card rounded-lg p-3">
                  <div className="text-[9.5px] uppercase text-[#8E8E99]">{lbl}</div>
                  <div className="mt-1 text-[16px] font-semibold text-[#F6F5F1]">{val}</div>
                </div>
              ))}
            </div>
              </>
              );
            })()}

            <div className="space-y-4">
              {filmMode === "loading" && !inspectedPlayerFilm && (
                <div className="rounded-xl bg-white/[0.03] px-4 py-2.5 text-[12px] text-[#93C5FD]">
                  Loading tournament & match-level champion splits...
                </div>
              )}

              {/* Public Showcase Mode Context — NEVER override full season pool with subset showcase replays! */}
              {filmMode === "showcase_only" && (
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#93C5FD]">
                        <Trophy className="h-3.5 w-3.5" />
                        Official Tournaments Played (2025–2026 GRID)
                      </span>
                      {inspectedPlayerFilm && inspectedPlayerFilm.totalGamesAll > 0 && (
                        <span className="rounded-md border border-amber-400/35 bg-amber-500/14 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-200 tabular-nums">
                          Showcase Replays Only ({inspectedPlayerFilm.totalGamesAll} of {inspectedGlobal.player.games} games) — Full season pool shown below
                        </span>
                      )}
                    </div>
                    {inspectedPlayerFilm && inspectedPlayerFilm.totalGamesAll > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenFilmRoom({
                            playerId: inspectedGlobal.player.player_id,
                            playerName: inspectedGlobal.player.player_name,
                            teamId: inspectedGlobal.team.team_id,
                            teamName: inspectedGlobal.team.team_name,
                            role: inspectedGlobal.player.role,
                          })
                        }
                        className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-white/12 cursor-pointer"
                      >
                        <Film className="h-3.5 w-3.5 text-[#60A5FA]" />
                        <span>
                          Open {inspectedPlayerFilm.totalGamesAll} Showcase Replays
                        </span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#8E8E99]">
                        Public showcase: click any tournament for meta shift
                      </span>
                    )}
                  </div>
                  {inspectedGlobal.team.events.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {inspectedGlobal.team.events.map((evName) => (
                        <button
                          key={evName}
                          type="button"
                          onClick={() => onOpenPatchIntel?.({ mode: "tournament", tournament: evName })}
                          className="rounded-lg bg-white/[0.05] px-2.5 py-1 text-[11.5px] font-medium text-[#E4E4E7] hover:bg-white/12 hover:text-white cursor-pointer"
                        >
                          {evName} →
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Inline Season & Tournament Selector (Full Corpus Mode Only — preserves full season pool on showcase_only!) */}
              {filmMode === "full_corpus" && inspectedPlayerFilm && (
                <div className="rounded-xl bg-white/[0.03] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#93C5FD]">
                        <Trophy className="h-3.5 w-3.5" />
                        Tournament & Season Champion Splits
                      </span>
                      <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px] tabular-nums">
                        {(
                          [
                            ["all", "All", inspectedPlayerFilm.totalGamesAll],
                            ["2026", "2026", inspectedPlayerFilm.n2026],
                            ["2025", "2025", inspectedPlayerFilm.n2025],
                          ] as const
                        ).map(([sv, lbl, cnt]) => (
                          <button
                            key={sv}
                            type="button"
                            disabled={cnt === 0 && sv !== "all"}
                            onClick={() => {
                              setPlayerSeasonFilter(sv);
                              setPlayerEventFilter("ALL");
                            }}
                            className={`rounded-md px-2.5 py-0.5 font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                              playerSeasonFilter === sv
                                ? "bg-white text-[#09090B] font-semibold"
                                : "text-[#8E8E99] hover:text-white"
                            }`}
                          >
                            {lbl} ({cnt})
                          </button>
                        ))}
                      </div>
                      {inspectedPlayerFilm.offRoleGames > 0 && (
                        <button
                          type="button"
                          onClick={() => setIncludeOffRoleFilm((v) => !v)}
                          title="Toggle off-role cameo games played on this roster"
                          className={`rounded-lg border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold cursor-pointer ${
                            includeOffRoleFilm
                              ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                              : "border-white/15 bg-white/[0.04] text-[#94A3B8] hover:text-white"
                          }`}
                        >
                          {includeOffRoleFilm
                            ? `Showing +${inspectedPlayerFilm.offRoleGames} off-role`
                            : `+${inspectedPlayerFilm.offRoleGames} off-role ${inspectedPlayerFilm.offRoleGames === 1 ? "game" : "games"} hidden`}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onOpenFilmRoom({
                          playerId: inspectedGlobal.player.player_id,
                          playerName: inspectedGlobal.player.player_name,
                          teamId: inspectedGlobal.team.team_id,
                          teamName: inspectedGlobal.team.team_name,
                          role: inspectedGlobal.player.role,
                          initialEvent: playerEventFilter !== "ALL" ? playerEventFilter : undefined,
                        })
                      }
                      className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-white/12 cursor-pointer"
                    >
                      <Film className="h-3.5 w-3.5 text-[#60A5FA]" />
                      <span>Open All Matches in Film Room</span>
                    </button>
                  </div>

                  {/* Clickable Tournament Chips with Exact Games & WR */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPlayerEventFilter("ALL")}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium tabular-nums cursor-pointer ${
                        playerEventFilter === "ALL"
                          ? "bg-[#3B82F6]/20 text-[#93C5FD] ring-1 ring-inset ring-[#3B82F6]/45 font-semibold"
                          : "bg-white/[0.04] text-[#A1A1AA] hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      All Tournaments (
                      {playerSeasonFilter === "all"
                        ? inspectedPlayerFilm.totalGamesAll
                        : playerSeasonFilter === "2026"
                          ? inspectedPlayerFilm.n2026
                          : inspectedPlayerFilm.n2025}
                      )
                    </button>
                    {inspectedPlayerFilm.tournaments.map((ev) => {
                      const active = playerEventFilter === ev.event;
                      return (
                        <button
                          key={ev.event}
                          type="button"
                          onClick={() => setPlayerEventFilter(active ? "ALL" : ev.event)}
                          className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium tabular-nums cursor-pointer ${
                            active
                              ? "bg-[#3B82F6]/20 text-[#93C5FD] ring-1 ring-inset ring-[#3B82F6]/45 font-semibold"
                              : "bg-white/[0.04] text-[#D4D4D8] hover:bg-white/[0.08] hover:text-white"
                          }`}
                        >
                          {ev.event}{" "}
                          <span className="text-[10.5px] text-[#8E8E99]">
                            {ev.games} {ev.games === 1 ? "game" : "games"} · {Math.round(ev.wr * 100)}%
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Live Tournament-Scoped KPI Banner when a Season or Tournament is active */}
                  {(playerEventFilter !== "ALL" || playerSeasonFilter !== "all") && (
                    <div className="flex flex-wrap items-center gap-4 border-t border-white/[0.06] pt-2.5 text-[12px] tabular-nums">
                      <span className="font-semibold text-white">
                        {playerEventFilter !== "ALL"
                          ? playerEventFilter
                          : `${playerSeasonFilter} Season`}
                      </span>
                      <span className="text-[#A1A1AA]">
                        {inspectedPlayerFilm.scopedWins}W–
                        {inspectedPlayerFilm.scopedGames - inspectedPlayerFilm.scopedWins}L (
                        <strong className="text-[#34D399]">
                          {Math.round(inspectedPlayerFilm.scopedWr * 100)}%
                        </strong>
                        )
                      </span>
                      <span className="text-[#A1A1AA]">
                        KDA <strong className="text-white">{inspectedPlayerFilm.scopedKda.toFixed(2)}</strong>
                      </span>
                      {inspectedPlayerFilm.scopedGd14 !== null && (
                        <span className="text-[#A1A1AA]">
                          GD@14m{" "}
                          <strong
                            className={
                              inspectedPlayerFilm.scopedGd14 >= 0 ? "text-[#34D399]" : "text-[#F87171]"
                            }
                          >
                            {inspectedPlayerFilm.scopedGd14 >= 0 ? "+" : ""}
                            {inspectedPlayerFilm.scopedGd14}g
                          </strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <SectionHeading
                  title={
                    filmMode === "full_corpus" && playerEventFilter !== "ALL"
                      ? `${playerEventFilter} — Champion Pool`
                      : "Complete Champion Pool & Match Receipts"
                  }
                  subtitle={`${
                    filmMode === "full_corpus" && inspectedPlayerFilm && inspectedPlayerFilm.scopedGames > 0
                      ? inspectedPlayerFilm.scopedComfortGe3
                      : inspectedGlobal.player.comfort_count_ge3
                  } comfort (3+ games) · ${
                    filmMode === "full_corpus" && inspectedPlayerFilm && inspectedPlayerFilm.scopedGames > 0
                      ? inspectedPlayerFilm.scopedDistinct
                      : inspectedGlobal.player.played_distinct
                  } distinct champions · Click any champion for full matches & draft order`}
                />

                {filmMode === "full_corpus" &&
                inspectedPlayerFilm &&
                inspectedPlayerFilm.poolRows.length > 0 ? (
                  <div className="overflow-x-auto max-w-full">
                    <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                      <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                        <tr>
                          <th className="py-2 pr-2">Champion</th>
                          <th className="py-2 px-1.5">W–L</th>
                          <th className="py-2 px-1.5">GD@14m</th>
                          <th className="py-2 px-1.5">KDA</th>
                          <th className="py-2 px-1.5">CS/m</th>
                          <th className="py-2 px-1.5">Blind/Ctr</th>
                          <th className="py-2 pl-1.5 text-right">Film</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {inspectedPlayerFilm.poolRows.map((row) => (
                          <tr
                            key={row.champion}
                            onClick={() =>
                              onOpenFilmRoom({
                                champion: row.champion,
                                playerId: inspectedGlobal.player.player_id,
                                playerName: inspectedGlobal.player.player_name,
                                teamId: inspectedGlobal.team.team_id,
                                teamName: inspectedGlobal.team.team_name,
                                role: inspectedGlobal.player.role,
                                initialEvent: playerEventFilter !== "ALL" ? playerEventFilter : undefined,
                              })
                            }
                            className="hover:bg-white/[0.05] cursor-pointer transition-colors"
                          >
                            <td className="py-2 pr-2">
                              <div className="flex items-center gap-2">
                                <ChampAvatar
                                  name={row.champion}
                                  ddKey={model.champions[row.champion]?.dd_key}
                                  size="xs"
                                />
                                <span className="font-sans text-[12.5px] font-medium text-white">
                                  {row.champion}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 px-1.5">
                              <span
                                className={
                                  row.wr >= 0.55
                                    ? "text-[#34D399]"
                                    : row.wr < 0.45
                                      ? "text-[#F87171]"
                                      : "text-[#E4E4E7]"
                                }
                              >
                                {row.wins}–{row.games - row.wins} ({Math.round(row.wr * 100)}%)
                              </span>
                            </td>
                            <td className="py-2 px-1.5">
                              {row.avgGd14 !== null ? (
                                <span className={row.avgGd14 >= 0 ? "text-[#34D399]" : "text-[#F87171]"}>
                                  {row.avgGd14 >= 0 ? "+" : ""}
                                  {row.avgGd14}g
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="py-2 px-1.5 text-[#E4E4E7]">{row.kda.toFixed(2)}</td>
                            <td className="py-2 px-1.5 text-[#A1A1AA]">{row.avgCsm.toFixed(1)}</td>
                            <td className="py-2 px-1.5 text-[#8E8E99]">
                              {row.blind}/{row.counter}
                            </td>
                            <td className="py-2 pl-1.5 text-right">
                              <span className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[10.5px] text-white">
                                <Film className="h-3 w-3 text-[#60A5FA]" />
                                {row.games} {row.games === 1 ? "game" : "games"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  renderPoolTable(inspectedGlobal.team, inspectedGlobal.player)
                )}
              </div>
            </div>
          </div>
        </StageReveal>
      )}

      {/* ================= MODE 3: CHAMPION COUNTER & 2V2 SYNERGY MATRIX ================= */}
      {mode === "matrix" && (
        <div className="space-y-5 min-w-0">
          <div className="bento-card rounded-[26px] p-5 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <ChampAvatar name={matrixChamp} ddKey={model.champions[matrixChamp]?.dd_key} size="md" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-[24px] font-semibold uppercase text-[#F6F5F1] leading-none">
                      {matrixChamp}
                    </h2>
                    <button
                      type="button"
                      onClick={() => onOpenFilmRoom({ champion: matrixChamp })}
                      className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#38BDF8]/45 bg-[#38BDF8]/12 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
                    >
                      <Film className="h-3 w-3" />
                      Inspect Pro Matches (Film Room)
                    </button>
                  </div>
                  <div className="mt-1 font-mono text-[10.5px] text-[#8E8E99]">
                    <Term id="presence" locale={locale}>2026 Tier-1 Presence</Term>:{" "}
                    <strong className="text-[#7DD3FC]">
                      {Math.round((model.champions[matrixChamp]?.patch_presence ?? 0) * 100)}%
                    </strong>{" "}
                    · {model.champions[matrixChamp]?.damage ?? "MIX"} ·{" "}
                    {model.champions[matrixChamp]?.archetype
                      ? archetypeLabel(model.champions[matrixChamp].archetype, locale)
                      : "—"}
                  </div>
                </div>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  id="counter-matrix-champion-search"
                  name="counter-matrix-champion-search"
                  aria-label={t(locale, "matrix_search_placeholder")}
                  type="text"
                  value={matrixQuery}
                  onChange={(e) => setMatrixQuery(e.target.value)}
                  placeholder={t(locale, "matrix_search_placeholder")}
                  className="w-full rounded-lg border border-white/12 bg-[#0A0A0E] pl-9 pr-3 py-1.5 text-[12.5px] text-[#F6F5F1] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {matrixChampCandidates.map((cm) => (
                <button
                  key={cm.name}
                  type="button"
                  onClick={() => setMatrixChamp(cm.name)}
                  className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] cursor-pointer ${
                    matrixChamp === cm.name
                      ? "border-[#38BDF8]/60 bg-[#38BDF8]/15 font-semibold text-[#7DD3FC]"
                      : "border-white/[0.07] bg-white/[0.035] text-[#D4D4D8] hover:border-white/20"
                  }`}
                >
                  <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" className="!w-4 !h-4" />
                  <span>{cm.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
            {/* Column 1: Best Lane Counters AGAINST matrixChamp */}
            <div className="bento-card rounded-[26px] p-5 space-y-3 min-w-0">
              <SectionHeading
                title={`${t(locale, "matrix_best_counters")} ${matrixChamp}`}
                subtitle="Elo-deconfounded win edge & lane GD@14m (n≥4 · Scaling Counter flagged when <−150g @14m)"
              />
              {matrixDetails.countersAgainstTarget.length === 0 ? (
                <p className="text-[12px] text-[#71717A]">
                  No 4+ game pro lane counter sample recorded.
                </p>
              ) : (
                <div className="space-y-2">
                  {matrixDetails.countersAgainstTarget.map((lc) => (
                    <div
                      key={`${lc.champ}-${lc.role}`}
                      className="luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => setMatrixChamp(lc.champ)}
                        className="flex items-center gap-2 min-w-0 text-left hover:text-[#7DD3FC] cursor-pointer"
                      >
                        <ChampAvatar name={lc.champ} ddKey={model.champions[lc.champ]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-[13px] font-medium text-[#F6F5F1]">{lc.champ}</span>
                            {lc.avg_gd14 !== null && lc.avg_gd14 <= -150 && (
                              <span className="shrink-0 rounded bg-amber-500/20 border border-amber-400/35 px-1 py-px font-mono text-[8.5px] font-bold uppercase text-amber-200">
                                Scaling
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {roleLabel(lc.role, locale)} · {lc.games} games
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right font-mono text-[11px] tabular-nums">
                          <div className={(lc.avg_gd14 ?? 0) >= 0 ? "text-[#34D399] font-semibold" : "text-[#FB7185]"}>
                            {lc.avg_gd14 !== null ? `${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14}g @14m` : "—"}
                          </div>
                          <div className="text-[9.5px] text-[#38BDF8]">
                            Elo {lc.elo_edge >= 0 ? "+" : ""}
                            {Math.round(lc.elo_edge * 100)}
                            <Pp />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenFilmRoom({
                              champion: lc.champ,
                              vsChampion: matrixChamp,
                              role: lc.role,
                            })
                          }
                          aria-label={`${lc.champ} vs ${matrixChamp} Film Room`}
                          title={`${lc.champ} vs ${matrixChamp} Film Room`}
                          className="tactical-btn rounded-md border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-1.5 text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
                        >
                          <Film className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Column 2: Matchups matrixChamp Beats */}
            <div className="bento-card rounded-[26px] p-5 space-y-3 min-w-0">
              <SectionHeading
                title={`${matrixChamp} Favorable Matchups`}
                subtitle="Matchups won by Elo-adj edge (Lane win vs Scaling outscale @14m)"
              />
              {matrixDetails.targetGoodInto.length === 0 ? (
                <p className="text-[12px] text-[#71717A]">
                  No 3+ game pro matchup sample recorded.
                </p>
              ) : (
                <div className="space-y-2">
                  {matrixDetails.targetGoodInto.map((lc) => (
                    <div
                      key={`${lc.vs}-${lc.role}`}
                      className="luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => setMatrixChamp(lc.vs)}
                        className="flex items-center gap-2 min-w-0 text-left hover:text-[#7DD3FC] cursor-pointer"
                      >
                        <ChampAvatar name={lc.vs} ddKey={model.champions[lc.vs]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-[13px] font-medium text-[#F6F5F1]">vs {lc.vs}</span>
                            {lc.avg_gd14 !== null && lc.avg_gd14 <= -150 && (
                              <span className="shrink-0 rounded bg-amber-500/20 border border-amber-400/35 px-1 py-px font-mono text-[8.5px] font-bold uppercase text-amber-200">
                                Outscales
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {roleLabel(lc.role, locale)} · {lc.games} games
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right font-mono text-[11px] tabular-nums">
                          <div className={(lc.avg_gd14 ?? 0) >= 0 ? "text-[#34D399] font-semibold" : "text-[#FB7185]"}>
                            {lc.avg_gd14 !== null ? `${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14}g @14m` : "—"}
                          </div>
                          <div className="text-[9.5px] text-[#7DD3FC]">
                            Elo {lc.elo_edge >= 0 ? "+" : ""}
                            {Math.round(lc.elo_edge * 100)}
                            <Pp />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenFilmRoom({
                              champion: matrixChamp,
                              vsChampion: lc.vs,
                              role: lc.role,
                            })
                          }
                          aria-label={`${matrixChamp} vs ${lc.vs} Film Room`}
                          title={`${matrixChamp} vs ${lc.vs} Film Room`}
                          className="tactical-btn rounded-md border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-1.5 text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
                        >
                          <Film className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Column 3: Top 2v2 Co-Pick Synergies */}
            <div className="bento-card rounded-[26px] p-5 space-y-3 min-w-0">
              <SectionHeading
                title={`${t(locale, "matrix_best_duos")} · ${matrixChamp}`}
                subtitle="Pro co-pick synergy lift & Elo-adjusted WR"
              />
              {matrixDetails.topDuos.length === 0 ? (
                <p className="text-[12px] text-[#71717A]">
                  No 3+ game pro co-pick pairs recorded.
                </p>
              ) : (
                <div className="space-y-2">
                  {matrixDetails.topDuos.map((d) => {
                    const eloPp = Math.round(d.elo_edge * 100);
                    return (
                    <button
                      key={d.partner}
                      type="button"
                      onClick={() => setMatrixChamp(d.partner)}
                      className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#38BDF8]/45 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={d.partner} ddKey={model.champions[d.partner]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-medium text-[#F6F5F1]">+ {d.partner}</span>
                            {eloPp < 0 && (
                              <span className="rounded bg-white/[0.08] px-1 py-px font-mono text-[8.5px] font-semibold uppercase text-[#CBD5E1] shrink-0">
                                High Co-Pick
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {d.games} pro games
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono text-[11px] tabular-nums">
                        <div className="font-semibold text-[#7DD3FC]">{d.lift.toFixed(2)}× lift</div>
                        <div className={eloPp > 0 ? "text-[9.5px] text-[#34D399]" : eloPp < 0 ? "text-[9.5px] text-[#FB7185]" : "text-[9.5px] text-[#94A3B8]"}>
                          Elo {eloPp > 0 ? "+" : ""}
                          {eloPp}
                          <Pp insideButton />
                        </div>
                      </div>
                    </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
