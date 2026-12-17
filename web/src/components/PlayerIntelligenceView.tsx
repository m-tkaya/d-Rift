"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Film,
  Flame,
  Search,
  Sparkles,
  Swords,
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
import { SectionHeading } from "./TacticalPrimitives";
import { ROLES } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  EvidenceSelection,
  FilmRoomQuery,
  Locale,
  PlayerDirectoryEntry,
  PlayerProfile,
  Role,
  TeamDossier,
  TeamsIndexBundle,
} from "@/lib/types";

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

  // Champion Counter & 2v2 Matrix state
  const [matrixQuery, setMatrixQuery] = useState("");
  const [matrixChamp, setMatrixChamp] = useState<string>("Orianna");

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
    const q = matrixQuery.trim().toLowerCase();
    return Object.values(model.champions)
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .sort((a, b) => b.patch_presence - a.patch_presence)
      .slice(0, 28);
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

  // Filtered & sorted global 220+ pro player directory
  const filteredDirectory = useMemo(() => {
    const q = dirQuery.trim().toLowerCase();
    return (teamsIndex.players_directory ?? [])
      .filter((p) => {
        if (dirTier1Only && p.tier === "tier2") return false;
        if (dirRole !== "all" && p.role !== dirRole) return false;
        if (dirRegion !== "ALL" && p.region !== dirRegion) return false;
        if (!q) return true;
        return (
          p.player_name.toLowerCase().includes(q) ||
          p.team_name.toLowerCase().includes(q) ||
          p.top_champs.some((c) => c.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const va = (a[dirSort] as number | null | undefined) ?? -9999;
        const vb = (b[dirSort] as number | null | undefined) ?? -9999;
        return vb - va;
      });
  }, [teamsIndex.players_directory, dirTier1Only, dirRole, dirRegion, dirQuery, dirSort]);

  const handleOpenGlobalPlayer = async (entry: PlayerDirectoryEntry) => {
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
      {/* Header + Mode Switcher */}
      <div className="luxury-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#7DD3FC]">
              <UserCheck className="h-3.5 w-3.5" />
              <span>
                {locale === "tr"
                  ? "13 Pro İstatistik & Koridor Metriği · Role Göre Normalize Taban"
                  : "13 Pro Box & Laning Metrics · Role-Normalized Baselines"}
              </span>
            </div>
            <h1 className="mt-1 font-display text-[28px] font-semibold uppercase tracking-wide text-[#F6F5F1] leading-none">
              {t(locale, "player_lab_title")}
            </h1>
            <p className="mt-1.5 text-[13px] text-[#9A9AA6]">{t(locale, "player_lab_subtitle")}</p>
          </div>

          <div className="inline-flex rounded-xl border border-white/10 bg-[#0A0A0E] p-1">
            <button
              type="button"
              onClick={() => {
                setMode("h2h");
                setInspectedGlobal(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                mode === "h2h"
                  ? "bg-[#F6F5F1] text-[#09090D] font-semibold"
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
                  ? "bg-[#F6F5F1] text-[#09090D] font-semibold"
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
                  ? "bg-[#F6F5F1] text-[#09090D] font-semibold"
                  : "text-[#A1A1AA] hover:text-white"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t(locale, "player_mode_matrix")}
            </button>
          </div>
        </div>

        {/* Team Selectors in H2H Mode */}
        {mode === "h2h" && (
          <div className="flex flex-wrap items-center gap-2.5 border-t border-white/[0.06] pt-3.5">
            <select
              value={ourTeam.team_id}
              onChange={(e) => onSelectOurTeam(e.target.value)}
              className="rounded-lg border border-[#D9B36C]/40 bg-[#121218] px-3 py-1.5 text-[12.5px] font-semibold text-[#F6F5F1]"
            >
              {teamsIndex.teams.map((tm) => (
                <option key={tm.team_id} value={tm.team_id}>
                  {tm.team_name} ({tm.region})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onSwapTeams}
              title={t(locale, "swap_teams")}
              className="tactical-btn rounded-lg border border-white/10 bg-white/[0.03] p-1.5 text-[#A1A1AA] hover:text-[#F0D59B] cursor-pointer"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
            <select
              value={oppTeam.team_id}
              onChange={(e) => onSelectOppTeam(e.target.value)}
              className="rounded-lg border border-[#38BDF8]/35 bg-[#121218] px-3 py-1.5 text-[12.5px] font-semibold text-[#F6F5F1]"
            >
              {teamsIndex.teams.map((tm) => (
                <option key={tm.team_id} value={tm.team_id}>
                  {tm.team_name} ({tm.region})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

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
                  className={`tactical-btn rounded-xl border p-3.5 text-left cursor-pointer ${
                    isAct
                      ? "border-[#D9B36C]/65 bg-[#D9B36C]/12"
                      : "border-white/[0.07] bg-[#111117] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="uppercase tracking-wider text-[#D9B36C]">{roleLabel(r, locale)}</span>
                    <span className={gdDiff >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                      Δ14 {gdDiff >= 0 ? "+" : ""}
                      {gdDiff}g
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-1">
                    <span className="truncate font-display text-[17px] font-semibold text-[#F0D59B]">
                      {pA.player_name}
                    </span>
                    <span className="font-mono text-[10px] text-[#71717A]">vs</span>
                    <span className="truncate font-display text-[17px] font-semibold text-[#7DD3FC]">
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
                      stroke="#D9B36C"
                      fill="#D9B36C"
                      fillOpacity={0.28}
                      strokeWidth={2.2}
                      dot={{ r: 3.5, fill: "#F0D59B", strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                    <Radar
                      name={`${oppPl.player_name} (${oppTeam.team_name})`}
                      dataKey="opp"
                      stroke="#38BDF8"
                      fill="#38BDF8"
                      fillOpacity={0.22}
                      strokeWidth={2.2}
                      dot={{ r: 3.5, fill: "#7DD3FC", strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-4 pt-2 font-mono text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[#F0D59B]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#D9B36C]" />
                  {ourPl.player_name} ({ourTeam.team_name})
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#7DD3FC]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8]" />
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
                      <div className={`text-left ${ourLeads ? "font-bold text-[#F0D59B]" : "text-[#D4D4D8]"}`}>
                        {row.fmt(row.ourVal)}
                      </div>
                      <div className="text-center font-sans text-[11.5px] text-[#8E8E99]">
                        {row.label}
                        {row.baseVal !== undefined && !isDualBlindRow && row.baseVal !== 0 && (
                          <span className="ml-1 font-mono text-[9.5px] text-[#52525B]">
                            ({row.fmt(row.baseVal)})
                          </span>
                        )}
                      </div>
                      <div className={`text-right ${oppLeads ? "font-bold text-[#7DD3FC]" : "text-[#D4D4D8]"}`}>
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

            <div>
              <SectionHeading
                title={locale === "tr" ? "Tam Şampiyon Havuzu & Maç Kanıtları" : "Complete Champion Pool & Match Receipts"}
                subtitle={
                  locale === "tr"
                    ? `${inspectedGlobal.player.comfort_count_ge3} konfor (3+m) · ${inspectedGlobal.player.played_distinct} farklı şampiyon`
                    : `${inspectedGlobal.player.comfort_count_ge3} comfort (3+g) · ${inspectedGlobal.player.played_distinct} distinct champions`
                }
              />
              {renderPoolTable(inspectedGlobal.team, inspectedGlobal.player)}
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
