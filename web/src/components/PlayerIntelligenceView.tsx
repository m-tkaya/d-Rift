"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Film,
  Flame,
  Search,
  Sparkles,
  Swords,
  Trophy,
  UserCheck,
  Users,
} from "lucide-react";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { ChampAvatar } from "./ChampAvatar";
import { SectionHeading, TeamCrest } from "./TacticalPrimitives";
import { ROLES } from "@/lib/draft-engine";
import { filterFilmPerspectiveRows } from "@/lib/film-room";
import { roleLabel, t } from "@/lib/i18n";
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

function normRadarScore(val: number | null | undefined, base: number | undefined, isDiff = false): number {
  if (val === null || val === undefined) return 50;
  if (isDiff) {
    // Map GD@14 (-600..+600) cleanly to [10..95] centered uniformly at 50
    return Math.round(Math.max(10, Math.min(98, 50 + (val / 600) * 42)));
  }
  const b = base && base > 0 ? base : 1;
  // Ratio vs Tier-1 role baseline -> 1.0x = 50 (uniform hexagon!), 1.4x = 90, 0.6x = 10
  return Math.round(Math.max(10, Math.min(98, 50 + ((val - b) / b) * 100)));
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
  onSelectOurTeam,
  onSelectOppTeam,
  onSwapTeams,
  onFetchTeam,
  model,
  locale,
  onInspectEvidence,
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
  const [dirQuery, setDirQuery] = useState("");
  const [dirSort, setDirSort] = useState<SortKey>("avg_gd14");
  const [inspectedGlobal, setInspectedGlobal] = useState<{
    team: TeamDossier;
    player: PlayerProfile;
  } | null>(null);
  const [loadingGlobal, setLoadingGlobal] = useState(false);

  // Per-Player Inline Season & Tournament Split Filter (powered by 1,697-game GRID corpus!)
  const [playerSeasonFilter, setPlayerSeasonFilter] = useState<"all" | "2026" | "2025">("all");
  const [playerEventFilter, setPlayerEventFilter] = useState<string>("ALL");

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
      setPlayerSeasonFilter("all");
      setPlayerEventFilter("ALL");
      onEnsureFilmLoaded?.();
      let cancelled = false;
      (async () => {
        setLoadingGlobal(true);
        const td = await onFetchTeam(externalFocus.player.team_id);
        if (cancelled) return;
        setLoadingGlobal(false);
        if (!td) return;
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
    if (inspectedGlobal) {
      onEnsureFilmLoaded?.();
    }
  }, [inspectedGlobal, onEnsureFilmLoaded]);

  // Compute live tournament splits & tournament-filtered champion pool for `inspectedGlobal`
  const inspectedPlayerFilm = useMemo(() => {
    if (!inspectedGlobal || filmMatches.length === 0) return null;
    const allRows = filterFilmPerspectiveRows(filmMatches, {
      playerId: inspectedGlobal.player.player_id,
    });
    const rows =
      allRows.length > 0
        ? allRows
        : filterFilmPerspectiveRows(filmMatches, {
            playerName: inspectedGlobal.player.player_name,
          });
    if (rows.length === 0) return null;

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

    return {
      totalGamesAll: rows.length,
      n2026,
      n2025,
      tournaments,
      scopedGames: scopedRows.length,
      scopedWins: totW,
      scopedWr: scopedRows.length > 0 ? totW / scopedRows.length : 0,
      scopedKda: Number(((totK + totA) / Math.max(1, totD)).toFixed(2)),
      scopedGd14:
        allGds.length > 0 ? Math.round(allGds.reduce((s, x) => s + x, 0) / allGds.length) : null,
      poolRows,
    };
  }, [inspectedGlobal, filmMatches, playerSeasonFilter, playerEventFilter]);

  const ourPl = ourLineup[selectedRole];
  const oppPl = oppLineup[selectedRole];
  const roleBase = teamsIndex.role_baselines?.[selectedRole] ?? {};

  // Build uniform-baseline (50) 6-axis radar with REAL units for tooltip inspection
  const h2hRadarData = useMemo(() => {
    return [
      {
        axis: t(locale, "metric_gd14"),
        our: normRadarScore(ourPl.avg_gd14, 0, true),
        opp: normRadarScore(oppPl.avg_gd14, 0, true),
        avg: 50,
        ourRaw: fmtVal(ourPl.avg_gd14, "g", true),
        oppRaw: fmtVal(oppPl.avg_gd14, "g", true),
        avgRaw: "0g",
      },
      {
        axis: t(locale, "metric_gpm"),
        our: normRadarScore(ourPl.avg_gpm, roleBase.avg_gpm),
        opp: normRadarScore(oppPl.avg_gpm, roleBase.avg_gpm),
        avg: 50,
        ourRaw: fmtVal(ourPl.avg_gpm, " g/m"),
        oppRaw: fmtVal(oppPl.avg_gpm, " g/m"),
        avgRaw: fmtVal(roleBase.avg_gpm, " g/m"),
      },
      {
        axis: t(locale, "metric_ctrl_wards"),
        our: normRadarScore(ourPl.avg_control_wards, roleBase.avg_control_wards),
        opp: normRadarScore(oppPl.avg_control_wards, roleBase.avg_control_wards),
        avg: 50,
        ourRaw: ourPl.avg_control_wards !== null && ourPl.avg_control_wards !== undefined ? `${ourPl.avg_control_wards.toFixed(1)}/g` : "—",
        oppRaw: oppPl.avg_control_wards !== null && oppPl.avg_control_wards !== undefined ? `${oppPl.avg_control_wards.toFixed(1)}/g` : "—",
        avgRaw: roleBase.avg_control_wards ? `${roleBase.avg_control_wards.toFixed(1)}/g` : "—",
      },
      {
        axis: t(locale, "metric_kp"),
        our: normRadarScore(ourPl.avg_kp, roleBase.avg_kp),
        opp: normRadarScore(oppPl.avg_kp, roleBase.avg_kp),
        avg: 50,
        ourRaw: fmtVal(ourPl.avg_kp, "%"),
        oppRaw: fmtVal(oppPl.avg_kp, "%"),
        avgRaw: fmtVal(roleBase.avg_kp, "%"),
      },
      {
        axis: t(locale, "metric_kda"),
        our: normRadarScore(ourPl.avg_kda, roleBase.avg_kda),
        opp: normRadarScore(oppPl.avg_kda, roleBase.avg_kda),
        avg: 50,
        ourRaw: ourPl.avg_kda !== null && ourPl.avg_kda !== undefined ? ourPl.avg_kda.toFixed(2) : "—",
        oppRaw: oppPl.avg_kda !== null && oppPl.avg_kda !== undefined ? oppPl.avg_kda.toFixed(2) : "—",
        avgRaw: roleBase.avg_kda ? roleBase.avg_kda.toFixed(2) : "—",
      },
      {
        axis: t(locale, "metric_vis_m"),
        our: normRadarScore(ourPl.avg_vision_per_min, roleBase.avg_vision_per_min),
        opp: normRadarScore(oppPl.avg_vision_per_min, roleBase.avg_vision_per_min),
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
    const countersAgainstTarget = (model.lane_counters ?? [])
      .filter((lc) => lc.vs === target && lc.games >= 3)
      .sort(
        (a, b) =>
          b.elo_edge * 100 +
          (b.avg_gd14 ?? 0) / 60 -
          (a.elo_edge * 100 + (a.avg_gd14 ?? 0) / 60)
      )
      .slice(0, 8);
    const targetGoodInto = (model.lane_counters ?? [])
      .filter((lc) => lc.champ === target && lc.games >= 3)
      .sort(
        (a, b) =>
          b.elo_edge * 100 +
          (b.avg_gd14 ?? 0) / 60 -
          (a.elo_edge * 100 + (a.avg_gd14 ?? 0) / 60)
      )
      .slice(0, 8);
    const topDuos = (model.synergy_pairs ?? [])
      .filter((sp) => (sp.a === target || sp.b === target) && sp.games >= 3)
      .map((sp) => ({
        partner: sp.a === target ? sp.b : sp.a,
        games: sp.games,
        lift: sp.lift,
        elo_edge: sp.elo_edge,
      }))
      .sort((a, b) => b.lift - a.lift)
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

  const handleOpenGlobalPlayer = async (entry: PlayerDirectoryEntry) => {
    setPlayerSeasonFilter("all");
    setPlayerEventFilter("ALL");
    onEnsureFilmLoaded?.();
    setLoadingGlobal(true);
    const td = await onFetchTeam(entry.team_id);
    setLoadingGlobal(false);
    if (!td) return;
    const pl = td.active_lineup[entry.role];
    if (pl) {
      setInspectedGlobal({ team: td, player: pl });
    }
  };

  const statRows: Array<{
    label: string;
    ourVal: number | null | undefined;
    oppVal: number | null | undefined;
    baseVal?: number;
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
    {
      label: t(locale, "metric_xpd14"),
      ourVal: ourPl.avg_xpd14,
      oppVal: oppPl.avg_xpd14,
      baseVal: 0,
      fmt: (v) => fmtVal(v, " xp", true),
    },
    {
      label: t(locale, "metric_gpm"),
      ourVal: ourPl.avg_gpm,
      oppVal: oppPl.avg_gpm,
      baseVal: roleBase.avg_gpm,
      fmt: (v) => fmtVal(v, "g/m"),
    },
    {
      label: t(locale, "metric_gold_pct"),
      ourVal: ourPl.avg_gold_pct,
      oppVal: oppPl.avg_gold_pct,
      baseVal: roleBase.avg_gold_pct,
      fmt: (v) => fmtVal(v, "%"),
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
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(1)}/g` : "—"),
    },
    {
      label: t(locale, "metric_wards_cleared"),
      ourVal: ourPl.avg_wards_cleared_per_min,
      oppVal: oppPl.avg_wards_cleared_per_min,
      baseVal: roleBase.avg_wards_cleared_per_min,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(2)}/m` : "—"),
    },
    {
      label: t(locale, "metric_solo_kills"),
      ourVal: ourPl.avg_solo_kills,
      oppVal: oppPl.avg_solo_kills,
      baseVal: roleBase.avg_solo_kills,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(2)}` : "—"),
    },
    {
      label: t(locale, "metric_early_deaths"),
      ourVal: ourPl.avg_early_deaths_14m,
      oppVal: oppPl.avg_early_deaths_14m,
      baseVal: roleBase.avg_early_deaths_14m,
      lowerIsBetter: true,
      fmt: (v) => (v !== null && v !== undefined ? `${v.toFixed(2)}/g` : "—"),
    },
    {
      label: t(locale, "metric_kp"),
      ourVal: ourPl.avg_kp,
      oppVal: oppPl.avg_kp,
      baseVal: roleBase.avg_kp,
      fmt: (v) => fmtVal(v, "%"),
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
      fmt: (v) => fmtVal(v, "%"),
    },
    {
      label: `${t(locale, "metric_p1_blind")} / ${t(locale, "metric_p2_counter")}`,
      ourVal: ourPl.p1_blind_rate,
      oppVal: oppPl.p1_blind_rate,
      fmt: () =>
        ourPl.p1_blind_rate !== null && ourPl.p1_blind_rate !== undefined
          ? `${Math.round(ourPl.p1_blind_rate * 100)}% / ${Math.round((ourPl.p2_counter_rate ?? 0) * 100)}%`
          : "—",
    },
  ];

  const renderPoolTable = (team: TeamDossier, pl: PlayerProfile) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left font-mono text-[11px] tabular-nums">
        <thead className="border-b border-white/10 text-[9.5px] uppercase text-[#8E8E99]">
          <tr>
            <th className="py-2 pr-2">{locale === "tr" ? "Şampiyon" : "Champion"}</th>
            <th className="py-2 px-1.5">W–L</th>
            <th className="py-2 px-1.5">GD@14</th>
            <th className="py-2 px-1.5">KDA</th>
            <th className="py-2 px-1.5">KP%</th>
            <th className="py-2 px-1.5">P1/P2</th>
            <th className="py-2 pl-1.5 text-right">{locale === "tr" ? "Kanıt" : "Proof"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {pl.pool.slice(0, 12).map((pe) => (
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
              className="hover:bg-[#D9B36C]/[0.07] cursor-pointer transition-colors"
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
                  className="tactical-btn inline-flex items-center gap-1 rounded border border-[#D9B36C]/35 bg-[#D9B36C]/10 px-2 py-0.5 font-mono text-[10px] text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
                >
                  <Film className="h-3 w-3" />
                  {pe.games}g
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header + Mode Switcher (Zero Eyebrow, Zero Native <select> Clutter!) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.03em] text-[#FAFAFA] leading-tight">
            {t(locale, "player_lab_title")}
          </h1>
          <p className="mt-1 text-[13px] text-[#8E8E99]">
            {locale === "tr"
              ? `13 koridor & ekonomi metriği · ${teamsIndex.players_directory?.length ?? 0} profesyonel oyuncu · Şampiyon Counter & 2v2 matrisi`
              : `13 role-normalized laning & economy metrics · ${teamsIndex.players_directory?.length ?? 0} pro starters · Counter & 2v2 matrix`}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-[#121215] border border-white/[0.07] p-1">
          <button
            type="button"
            onClick={() => {
              setMode("h2h");
              setInspectedGlobal(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
              mode === "h2h"
                ? "bg-white text-[#09090B] font-semibold"
                : "text-[#A1A1AA] hover:text-white"
            }`}
          >
            <Swords className="h-3.5 w-3.5" />
            {t(locale, "player_mode_h2h")}
          </button>
          <button
            type="button"
            onClick={() => setMode("directory")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
              mode === "directory"
                ? "bg-white text-[#09090B] font-semibold"
                : "text-[#A1A1AA] hover:text-white"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            {t(locale, "player_mode_directory")} ({teamsIndex.players_directory?.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("matrix");
              setInspectedGlobal(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
              mode === "matrix"
                ? "bg-white text-[#09090B] font-semibold"
                : "text-[#A1A1AA] hover:text-white"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {t(locale, "player_mode_matrix")}
          </button>
        </div>
      </div>

      {mode === "h2h" && (
        <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
          <span className="inline-flex items-center gap-2 rounded-xl bg-[#121215] border border-white/[0.07] px-3 py-1.5">
            <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
            <span className="font-semibold text-[#60A5FA]">{ourTeam.team_name}</span>
          </span>
          <button
            type="button"
            onClick={onSwapTeams}
            title={t(locale, "swap_teams")}
            className="tactical-btn rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>
          <span className="inline-flex items-center gap-2 rounded-xl bg-[#121215] border border-white/[0.07] px-3 py-1.5">
            <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
            <span className="font-semibold text-[#F87171]">{oppTeam.team_name}</span>
          </span>
        </div>
      )}

      {/* ================= MODE 1: 5-LANE HEAD-TO-HEAD ================= */}
      {mode === "h2h" && (
        <div className="space-y-6">
          {/* 5-Lane Selector Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            {ROLES.map((r) => {
              const pA = ourLineup[r];
              const pB = oppLineup[r];
              const gdDiff = (pA.avg_gd14 ?? 0) - (pB.avg_gd14 ?? 0);
              const isAct = selectedRole === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelectedRole(r)}
                  className={`tactical-btn rounded-xl p-3.5 text-left cursor-pointer ${
                    isAct
                      ? "bg-[#3B82F6]/14 ring-1 ring-inset ring-[#3B82F6]/45"
                      : "bg-[#121215] border border-white/[0.06] hover:bg-[#19191E]"
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-medium">
                    <span className="text-[#A1A1AA]">{roleLabel(r, locale)}</span>
                    <span className={`font-mono ${gdDiff >= 0 ? "text-[#34D399]" : "text-[#F87171]"}`}>
                      Δ14 {gdDiff >= 0 ? "+" : ""}
                      {gdDiff}g
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-1">
                    <span className="truncate font-display text-[15px] font-semibold text-[#60A5FA]">
                      {pA.player_name}
                    </span>
                    <span className="text-[10.5px] text-[#52525B]">vs</span>
                    <span className="truncate font-display text-[15px] font-semibold text-[#F87171]">
                      {pB.player_name}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#8E8E99] tabular-nums">
                    <span>
                      KDA {pA.avg_kda?.toFixed(1) ?? "—"} · {pA.comfort_count_ge3}c
                    </span>
                    <span>
                      {pB.avg_kda?.toFixed(1) ?? "—"} · {pB.comfort_count_ge3}c
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Deep 1v1 Lane Matchup Analytics */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left 5 Cols: 6-Axis Role-Normalized Radar */}
            <div className="xl:col-span-5 luxury-panel rounded-xl p-5 flex flex-col justify-between">
              <SectionHeading
                title={`${roleLabel(selectedRole, locale)}: ${ourPl.player_name} vs ${oppPl.player_name}`}
                subtitle={t(locale, "role_baseline_note")}
              />
              <div className="h-[290px] w-full">
                <ResponsiveContainer width="100%" height={290}>
                  <RadarChart data={h2hRadarData} outerRadius="74%">
                    <PolarGrid stroke="rgba(255,255,255,0.11)" />
                    <PolarAngleAxis dataKey="axis" tick={{ fill: "#D4D4D8", fontSize: 11 }} />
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
                          <div className="rounded-lg border border-white/15 bg-[#0D0D14]/95 px-3 py-2 font-mono text-[11px] shadow-xl space-y-1">
                            <div className="font-semibold text-[#F6F5F1]">{row.axis}</div>
                            <div className="text-[#F0D59B]">
                              {ourPl.player_name}: <strong>{row.ourRaw}</strong>
                            </div>
                            <div className="text-[#7DD3FC]">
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

            {/* Right 7 Cols: 11-Metric Exact Pro Box & Laning Comparison */}
            <div className="xl:col-span-7 luxury-panel rounded-xl p-5">
              <SectionHeading
                title={locale === "tr" ? "Detaylı Koridor & Ekonomi Metrikleri" : "Exact Laning, Economy & Combat Metrics"}
                right={
                  <span className="font-mono text-[10.5px] text-[#8E8E99]">
                    {ourPl.games}g vs {oppPl.games}g
                  </span>
                }
              />
              <div className="divide-y divide-white/[0.05] font-mono text-[12px] tabular-nums">
                {statRows.map((row, idx) => {
                  const isDualBlindRow = idx === statRows.length - 1;
                  const ourLeads =
                    !isDualBlindRow &&
                    row.ourVal !== null &&
                    row.ourVal !== undefined &&
                    row.oppVal !== null &&
                    row.oppVal !== undefined &&
                    (row.lowerIsBetter ? row.ourVal < row.oppVal : row.ourVal > row.oppVal);
                  const oppLeads =
                    !isDualBlindRow &&
                    row.ourVal !== null &&
                    row.ourVal !== undefined &&
                    row.oppVal !== null &&
                    row.oppVal !== undefined &&
                    (row.lowerIsBetter ? row.oppVal < row.ourVal : row.oppVal > row.ourVal);

                  const oppDisplay = isDualBlindRow
                    ? oppPl.p1_blind_rate !== null && oppPl.p1_blind_rate !== undefined
                      ? `${Math.round(oppPl.p1_blind_rate * 100)}% / ${Math.round((oppPl.p2_counter_rate ?? 0) * 100)}%`
                      : "—"
                    : row.fmt(row.oppVal);

                  return (
                    <div key={row.label} className="grid grid-cols-3 items-center gap-2 py-2">
                      <div className={`text-left ${ourLeads ? "font-bold text-[#60A5FA]" : "text-[#D4D4D8]"}`}>
                        {row.fmt(row.ourVal)}
                      </div>
                      <div className="text-center font-sans text-[12px] text-[#8E8E99]">
                        {row.label}
                        {row.baseVal !== undefined && !isDualBlindRow && row.baseVal !== 0 && (
                          <span className="ml-1 font-mono text-[10px] text-[#52525B]">
                            ({row.fmt(row.baseVal)})
                          </span>
                        )}
                      </div>
                      <div className={`text-right ${oppLeads ? "font-bold text-[#F87171]" : "text-[#D4D4D8]"}`}>
                        {oppDisplay}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Contested Shared Champions */}
          <div className="luxury-panel rounded-xl p-5">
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
                    className="tactical-btn luxury-card rounded-xl p-3 space-y-2 text-left hover:border-[#D9B36C]/50 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <ChampAvatar name={champion} ddKey={model.champions[champion]?.dd_key} size="sm" />
                      <div>
                        <div className="font-display text-[17px] font-semibold uppercase text-[#F6F5F1]">
                          {champion}
                        </div>
                        <div className="font-mono text-[10px] text-[#D9B36C]">
                          {ourEntry.games + oppEntry.games} {locale === "tr" ? "toplam maç" : "combined games"}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums border-t border-white/[0.06] pt-2">
                      <span className="text-[#F0D59B]">
                        {ourPl.player_name}: {ourEntry.wins}–{ourEntry.games - ourEntry.wins} (
                        {Math.round(ourEntry.raw_wr * 100)}%)
                      </span>
                      <span className="text-[#7DD3FC]">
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
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="luxury-panel rounded-xl p-5">
              <SectionHeading
                title={`${ourPl.player_name} (${ourTeam.team_name})`}
                subtitle={
                  locale === "tr"
                    ? `${ourPl.comfort_count_ge3} konfor (3+m) · ${ourPl.played_distinct} farklı · K/D/A ${ourPl.avg_kills}/${ourPl.avg_deaths}/${ourPl.avg_assists}`
                    : `${ourPl.comfort_count_ge3} comfort (3+g) · ${ourPl.played_distinct} distinct · K/D/A ${ourPl.avg_kills}/${ourPl.avg_deaths}/${ourPl.avg_assists}`
                }
              />
              {renderPoolTable(ourTeam, ourPl)}
            </div>
            <div className="luxury-panel rounded-xl p-5">
              <SectionHeading
                title={`${oppPl.player_name} (${oppTeam.team_name})`}
                subtitle={
                  locale === "tr"
                    ? `${oppPl.comfort_count_ge3} konfor (3+m) · ${oppPl.played_distinct} farklı · K/D/A ${oppPl.avg_kills}/${oppPl.avg_deaths}/${oppPl.avg_assists}`
                    : `${oppPl.comfort_count_ge3} comfort (3+g) · ${oppPl.played_distinct} distinct · K/D/A ${oppPl.avg_kills}/${oppPl.avg_deaths}/${oppPl.avg_assists}`
                }
              />
              {renderPoolTable(oppTeam, oppPl)}
            </div>
          </div>
        </div>
      )}

      {/* ================= MODE 2: GLOBAL PRO PLAYER DIRECTORY (220+ STARTERS) ================= */}
      {mode === "directory" && !inspectedGlobal && (
        <div className="luxury-panel rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", ...ROLES] as const).map((rf) => (
                <button
                  key={rf}
                  type="button"
                  onClick={() => setDirRole(rf)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] uppercase cursor-pointer ${
                    dirRole === rf
                      ? "border-[#D9B36C]/50 bg-[#D9B36C]/15 text-[#F0D59B]"
                      : "border-white/[0.08] bg-white/[0.02] text-[#8E8E99] hover:text-white"
                  }`}
                >
                  {rf === "all" ? (locale === "tr" ? "Tüm Roller" : "All Roles") : roleLabel(rf, locale)}
                </button>
              ))}
              <select
                value={dirRegion}
                onChange={(e) => setDirRegion(e.target.value)}
                className="ml-1 rounded-lg border border-white/10 bg-[#121218] px-2.5 py-1 font-mono text-[10.5px] text-[#E4E4E7]"
              >
                <option value="ALL">{locale === "tr" ? "Tüm Ligler" : "All Leagues"}</option>
                <option value="LCS / Americas">LCS / Americas</option>
                <option value="LEC / EMEA">LEC / EMEA</option>
                <option value="LCK">LCK</option>
              </select>
              <button
                type="button"
                onClick={() => setDirTier1Only((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] cursor-pointer ${
                  dirTier1Only
                    ? "border-[#10B981]/45 bg-[#10B981]/12 text-[#6EE7B7]"
                    : "border-white/10 bg-white/[0.03] text-[#8E8E99]"
                }`}
              >
                {t(locale, "tier1_only_label")}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  type="text"
                  value={dirQuery}
                  onChange={(e) => setDirQuery(e.target.value)}
                  placeholder={t(locale, "search_players_placeholder")}
                  className="w-64 rounded-lg border border-white/10 bg-[#0A0A0E] pl-8 pr-3 py-1.5 text-[12px] text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
                />
              </div>
              <select
                aria-label={t(locale, "sort_by_label")}
                value={dirSort}
                onChange={(e) => setDirSort(e.target.value as SortKey)}
                className="rounded-lg border border-white/10 bg-[#121218] px-2.5 py-1.5 font-mono text-[11px] text-[#F0D59B]"
              >
                <option value="avg_gd14">{t(locale, "sort_by_label")}: GD@14</option>
                <option value="avg_gpm">{t(locale, "sort_by_label")}: GPM</option>
                <option value="avg_cs_per_min">{t(locale, "sort_by_label")}: CS/Min</option>
                <option value="avg_control_wards">{t(locale, "sort_by_label")}: Ctrl Wards/g</option>
                <option value="avg_solo_kills">{t(locale, "sort_by_label")}: Solo Kills/g</option>
                <option value="avg_kp">{t(locale, "sort_by_label")}: KP%</option>
                <option value="avg_kda">{t(locale, "sort_by_label")}: KDA</option>
                <option value="avg_vision_per_min">{t(locale, "sort_by_label")}: Vision/m</option>
                <option value="win_rate">{t(locale, "sort_by_label")}: WR%</option>
                <option value="comfort_count_ge3">
                  {t(locale, "sort_by_label")}: {locale === "tr" ? "Konfor Havuzu" : "Comfort Pool"}
                </option>
              </select>
            </div>
          </div>

          {loadingGlobal && (
            <div className="font-mono text-[11px] text-[#F0D59B]">{t(locale, "loading_team")}</div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
              <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                <tr>
                  <th className="py-2 pr-2">{locale === "tr" ? "Oyuncu" : "Player"}</th>
                  <th className="py-2 px-2">{locale === "tr" ? "Takım" : "Team"}</th>
                  <th className="py-2 px-2">WR</th>
                  <th className="py-2 px-2">GD@14</th>
                  <th className="py-2 px-2">GPM</th>
                  <th className="py-2 px-2">CS/m</th>
                  <th className="py-2 px-2">CW/g</th>
                  <th className="py-2 px-2">KP%</th>
                  <th className="py-2 px-2">KDA</th>
                  <th className="py-2 px-2">V/m</th>
                  <th className="py-2 pl-2">{locale === "tr" ? "Ana Havuz" : "Top Pool"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredDirectory.slice(0, 60).map((p) => (
                  <tr
                    key={`${p.team_id}-${p.player_id}-${p.role}`}
                    onClick={() => handleOpenGlobalPlayer(p)}
                    className="hover:bg-[#D9B36C]/[0.06] cursor-pointer transition-colors"
                  >
                    <td className="py-2 pr-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] text-[#D9B36C]">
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
                      <span className="text-[10px] text-[#71717A]">({p.games}g)</span>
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
                    <td className="py-2 px-2 text-[#D4D4D8]">{p.avg_kp !== null ? `${p.avg_kp}%` : "—"}</td>
                    <td className="py-2 px-2 text-[#F0D59B]">{p.avg_kda?.toFixed(2) ?? "—"}</td>
                    <td className="py-2 px-2 text-[#7DD3FC]">{p.avg_vision_per_min?.toFixed(2) ?? "—"}</td>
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
        </div>
      )}

      {/* Deep Single-Player Dossier (from Global Directory click!) */}
      {mode === "directory" && inspectedGlobal && (
        <div className="space-y-5">
          <button
            type="button"
            onClick={() => setInspectedGlobal(null)}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#E4E4E7] hover:border-[#D9B36C]/45 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t(locale, "back_to_directory")}
          </button>

          <div className="luxury-panel rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#D9B36C]">
                  {roleLabel(inspectedGlobal.player.role, locale)} · {inspectedGlobal.team.team_name} ·{" "}
                  {inspectedGlobal.team.active_era_label}
                </div>
                <h2 className="mt-1 font-display text-[34px] font-semibold uppercase text-[#F6F5F1] leading-none">
                  {inspectedGlobal.player.player_name}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  WR <strong className="text-[#34D399]">{Math.round(inspectedGlobal.player.win_rate * 100)}%</strong> (
                  {inspectedGlobal.player.wins}–{inspectedGlobal.player.games - inspectedGlobal.player.wins})
                </span>
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  KDA <strong className="text-[#F0D59B]">{inspectedGlobal.player.avg_kda?.toFixed(2) ?? "—"}</strong> (
                  {inspectedGlobal.player.avg_kills}/{inspectedGlobal.player.avg_deaths}/{inspectedGlobal.player.avg_assists})
                </span>
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  GD@14{" "}
                  <strong
                    className={(inspectedGlobal.player.avg_gd14 ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}
                  >
                    {fmtVal(inspectedGlobal.player.avg_gd14, "g", true)}
                  </strong>
                </span>
                <span className="luxury-card rounded-lg px-3 py-1.5">
                  GPM <strong className="text-[#F6F5F1]">{inspectedGlobal.player.avg_gpm ?? "—"}</strong> · CS/m{" "}
                  <strong className="text-[#7DD3FC]">{inspectedGlobal.player.avg_cs_per_min?.toFixed(1) ?? "—"}</strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 font-mono text-[11px] tabular-nums">
              {(
                [
                  [t(locale, "metric_xpd14"), fmtVal(inspectedGlobal.player.avg_xpd14, " xp", true)],
                  [t(locale, "metric_gold_pct"), fmtVal(inspectedGlobal.player.avg_gold_pct, "%")],
                  [
                    t(locale, "metric_ctrl_wards"),
                    inspectedGlobal.player.avg_control_wards !== null && inspectedGlobal.player.avg_control_wards !== undefined
                      ? `${inspectedGlobal.player.avg_control_wards.toFixed(1)}/g`
                      : "—",
                  ],
                  [
                    t(locale, "metric_solo_kills"),
                    `${inspectedGlobal.player.avg_solo_kills?.toFixed(2) ?? "—"} / ${inspectedGlobal.player.avg_solo_deaths?.toFixed(2) ?? "—"}`,
                  ],
                  [t(locale, "metric_kp"), fmtVal(inspectedGlobal.player.avg_kp, "%")],
                  [t(locale, "metric_vis_m"), inspectedGlobal.player.avg_vision_per_min?.toFixed(2) ?? "—"],
                ] as const
              ).map(([lbl, val]) => (
                <div key={lbl} className="luxury-card rounded-lg p-3">
                  <div className="text-[9.5px] uppercase text-[#8E8E99]">{lbl}</div>
                  <div className="mt-1 text-[16px] font-semibold text-[#F6F5F1]">{val}</div>
                </div>
              ))}
            </div>

            <div className="space-y-4">
              {filmMode === "loading" && !inspectedPlayerFilm && (
                <div className="rounded-xl bg-white/[0.03] px-4 py-2.5 text-[12px] text-[#93C5FD]">
                  {locale === "tr"
                    ? "Turnuva & maç bazlı şampiyon geçmişi yükleniyor..."
                    : "Loading tournament & match-level champion splits..."}
                </div>
              )}

              {/* Public Showcase Mode Tournament Context (clickable into PatchIntelDrawer so Vercel never feels empty!) */}
              {filmMode === "showcase_only" && !inspectedPlayerFilm && inspectedGlobal.team.events.length > 0 && (
                <div className="rounded-xl bg-white/[0.03] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#93C5FD]">
                      <Trophy className="h-3.5 w-3.5" />
                      {locale === "tr"
                        ? "Oynadığı Resmi Turnuvalar (2025–2026 GRID)"
                        : "Official Tournaments Played (2025–2026 GRID)"}
                    </span>
                    <span className="text-[11px] text-[#8E8E99]">
                      {locale === "tr"
                        ? "Vitrin modu: yama & meta özeti için turnuvaya tıkla"
                        : "Public showcase: click any tournament for meta shift"}
                    </span>
                  </div>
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
                </div>
              )}

              {/* Inline Season & Tournament Selector directly on the Player Profile! */}
              {inspectedPlayerFilm && (
                <div className="rounded-xl bg-white/[0.03] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#93C5FD]">
                        <Trophy className="h-3.5 w-3.5" />
                        {locale === "tr"
                          ? "Turnuva & Sezon Bazlı Şampiyon Havuzu"
                          : "Tournament & Season Champion Splits"}
                      </span>
                      <div className="inline-flex rounded-lg bg-[#09090B] p-0.5 text-[11px] tabular-nums">
                        {(
                          [
                            ["all", locale === "tr" ? "Tümü" : "All", inspectedPlayerFilm.totalGamesAll],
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
                      <span>
                        {locale === "tr" ? "Tüm Maçları Film Odasında Aç" : "Open All Matches in Film Room"}
                      </span>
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
                      {locale === "tr" ? "Tüm Turnuvalar" : "All Tournaments"} (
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
                            {ev.games}g · {Math.round(ev.wr * 100)}%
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
                          : `${playerSeasonFilter} ${locale === "tr" ? "Sezonu" : "Season"}`}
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
                          GD@14{" "}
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
                    playerEventFilter !== "ALL"
                      ? `${playerEventFilter} — ${locale === "tr" ? "Şampiyon Havuzu" : "Champion Pool"}`
                      : locale === "tr"
                        ? "Tam Şampiyon Havuzu & Maç Kanıtları"
                        : "Complete Champion Pool & Match Receipts"
                  }
                  subtitle={
                    locale === "tr"
                      ? `${inspectedGlobal.player.comfort_count_ge3} konfor (3+m) · ${inspectedGlobal.player.played_distinct} farklı şampiyon · Herhangi bir şampiyona tıklayıp maç & turnuva detayını aç`
                      : `${inspectedGlobal.player.comfort_count_ge3} comfort (3+g) · ${inspectedGlobal.player.played_distinct} distinct champions · Click any champion for full matches & draft order`
                  }
                />

                {inspectedPlayerFilm &&
                (playerEventFilter !== "ALL" || playerSeasonFilter !== "all") ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                      <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                        <tr>
                          <th className="py-2 pr-2">{locale === "tr" ? "Şampiyon" : "Champion"}</th>
                          <th className="py-2 px-1.5">W–L</th>
                          <th className="py-2 px-1.5">GD@14</th>
                          <th className="py-2 px-1.5">KDA</th>
                          <th className="py-2 px-1.5">CS/m</th>
                          <th className="py-2 px-1.5">{locale === "tr" ? "Kör/Ctr" : "Blind/Ctr"}</th>
                          <th className="py-2 pl-1.5 text-right">{locale === "tr" ? "Maçlar" : "Film"}</th>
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
                                {row.games}g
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
        </div>
      )}

      {/* ================= MODE 3: CHAMPION COUNTER & 2V2 SYNERGY MATRIX ================= */}
      {mode === "matrix" && (
        <div className="space-y-5">
          <div className="luxury-panel rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ChampAvatar name={matrixChamp} ddKey={model.champions[matrixChamp]?.dd_key} size="md" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-[24px] font-semibold uppercase text-[#F6F5F1] leading-none">
                      {matrixChamp}
                    </h2>
                    <button
                      type="button"
                      onClick={() => onOpenFilmRoom({ champion: matrixChamp })}
                      className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#D9B36C]/45 bg-[#D9B36C]/12 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
                    >
                      <Film className="h-3 w-3" />
                      {locale === "tr" ? "Pro Maçlarını Aç (Film Odası)" : "Inspect Pro Matches (Film Room)"}
                    </button>
                  </div>
                  <div className="mt-1 font-mono text-[10.5px] text-[#8E8E99]">
                    {locale === "tr" ? "2026 Tier-1 Varlık" : "2026 Tier-1 Presence"}:{" "}
                    <strong className="text-[#F0D59B]">
                      {Math.round((model.champions[matrixChamp]?.patch_presence ?? 0) * 100)}%
                    </strong>{" "}
                    · {model.champions[matrixChamp]?.damage ?? "MIX"} ·{" "}
                    {model.champions[matrixChamp]?.archetype}
                  </div>
                </div>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  type="text"
                  value={matrixQuery}
                  onChange={(e) => setMatrixQuery(e.target.value)}
                  placeholder={t(locale, "matrix_search_placeholder")}
                  className="w-full rounded-lg border border-white/12 bg-[#0A0A0E] pl-9 pr-3 py-1.5 text-[12.5px] text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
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
                      ? "border-[#D9B36C]/60 bg-[#D9B36C]/15 font-semibold text-[#F0D59B]"
                      : "border-white/[0.07] bg-[#121218] text-[#D4D4D8] hover:border-white/20"
                  }`}
                >
                  <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" className="!w-4 !h-4" />
                  <span>{cm.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Column 1: Best Lane Counters AGAINST matrixChamp */}
            <div className="luxury-panel rounded-xl p-5 space-y-3">
              <SectionHeading
                title={`${t(locale, "matrix_best_counters")} ${matrixChamp}`}
                subtitle={locale === "tr" ? "Elo-arındırılmış galibiyet & GD@14 (n≥3)" : "Elo-deconfounded win edge & lane GD@14 (n≥3)"}
              />
              {matrixDetails.countersAgainstTarget.length === 0 ? (
                <p className="text-[12px] text-[#71717A]">
                  {locale === "tr" ? "3+ maçlık koridor counter kaydı yok." : "No 3+ game pro lane counter sample recorded."}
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
                        className="flex items-center gap-2 min-w-0 text-left hover:text-[#F0D59B] cursor-pointer"
                      >
                        <ChampAvatar name={lc.champ} ddKey={model.champions[lc.champ]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-[#F6F5F1]">{lc.champ}</div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {roleLabel(lc.role, locale)} · n={lc.games}g
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right font-mono text-[11px] tabular-nums">
                          <div className={(lc.avg_gd14 ?? 0) >= 0 ? "text-[#34D399] font-semibold" : "text-[#FB7185]"}>
                            {lc.avg_gd14 !== null ? `${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14}g @14` : "—"}
                          </div>
                          <div className="text-[9.5px] text-[#D9B36C]">
                            Elo {lc.elo_edge >= 0 ? "+" : ""}
                            {Math.round(lc.elo_edge * 100)}pp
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
                          title={`${lc.champ} vs ${matrixChamp} Film Room`}
                          className="tactical-btn rounded-md border border-[#D9B36C]/35 bg-[#D9B36C]/10 p-1.5 text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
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
            <div className="luxury-panel rounded-xl p-5 space-y-3">
              <SectionHeading
                title={`${matrixChamp} ${locale === "tr" ? "Üstün Eşleşmeleri" : "Favorable Lane Matchups"}`}
                subtitle={locale === "tr" ? "Koridorda avantaj sağladığı rakipler" : "Lane matchups where this champion excels"}
              />
              {matrixDetails.targetGoodInto.length === 0 ? (
                <p className="text-[12px] text-[#71717A]">
                  {locale === "tr" ? "3+ maçlık koridor eşleşme verisi yok." : "No 3+ game pro matchup sample recorded."}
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
                          <div className="truncate text-[13px] font-medium text-[#F6F5F1]">vs {lc.vs}</div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {roleLabel(lc.role, locale)} · n={lc.games}g
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right font-mono text-[11px] tabular-nums">
                          <div className={(lc.avg_gd14 ?? 0) >= 0 ? "text-[#34D399] font-semibold" : "text-[#FB7185]"}>
                            {lc.avg_gd14 !== null ? `${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14}g @14` : "—"}
                          </div>
                          <div className="text-[9.5px] text-[#7DD3FC]">
                            Elo {lc.elo_edge >= 0 ? "+" : ""}
                            {Math.round(lc.elo_edge * 100)}pp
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
            <div className="luxury-panel rounded-xl p-5 space-y-3">
              <SectionHeading
                title={`${t(locale, "matrix_best_duos")} · ${matrixChamp}`}
                subtitle={locale === "tr" ? "Pro draft birlikte seçim katsayısı (lift)" : "Pro co-pick synergy lift & Elo-adjusted WR"}
              />
              {matrixDetails.topDuos.length === 0 ? (
                <p className="text-[12px] text-[#71717A]">
                  {locale === "tr" ? "3+ maçlık 2v2 sinerji kaydı yok." : "No 3+ game pro co-pick pairs recorded."}
                </p>
              ) : (
                <div className="space-y-2">
                  {matrixDetails.topDuos.map((d) => (
                    <button
                      key={d.partner}
                      type="button"
                      onClick={() => setMatrixChamp(d.partner)}
                      className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#D9B36C]/45 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar name={d.partner} ddKey={model.champions[d.partner]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-[#F6F5F1]">+ {d.partner}</div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {d.games} {locale === "tr" ? "pro maç" : "pro games"}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono text-[11px] tabular-nums">
                        <div className="font-semibold text-[#F0D59B]">{d.lift.toFixed(2)}× lift</div>
                        <div className={d.elo_edge >= 0 ? "text-[9.5px] text-[#34D399]" : "text-[9.5px] text-[#FB7185]"}>
                          Elo {d.elo_edge >= 0 ? "+" : ""}
                          {Math.round(d.elo_edge * 100)}pp
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
