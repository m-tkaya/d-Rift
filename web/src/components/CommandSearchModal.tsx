"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Calendar,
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
import { roleLabel } from "@/lib/i18n";
import type {
  DraftModelBundle,
  FilmRoomQuery,
  HydratedFilmMatch,
  Locale,
  PatchIntelBundle,
  PlayerDirectoryEntry,
  TeamIndexCard,
  TeamsIndexBundle,
} from "@/lib/types";

type SearchCategory = "all" | "teams" | "players" | "champions" | "tournaments" | "matches";

interface CommandSearchModalProps {
  open: boolean;
  onClose: () => void;
  teamsIndex: TeamsIndexBundle;
  patchIntel: PatchIntelBundle;
  model: DraftModelBundle;
  filmMatches: HydratedFilmMatch[];
  filmMode: "full_corpus" | "showcase_only" | "loading";
  locale: Locale;
  onSelectTeamScouting: (teamId: string) => void;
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
  locale,
  onSelectTeamScouting,
  onSelectPlayerProfile,
  onSelectChampionMatrix,
  onOpenFilmRoom,
  onOpenPatchIntel,
  onSimulateMatch,
}: CommandSearchModalProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SearchCategory>("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const isTr = locale === "tr";

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCategory("all");
    const tId = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(tId);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const qNorm = query.trim().toLowerCase();

  // 1. Teams search
  const teamHits = useMemo<TeamIndexCard[]>(() => {
    const list = teamsIndex.teams ?? [];
    if (!qNorm) return list.filter((t) => t.tier === "tier1").slice(0, 6);
    return list
      .filter(
        (t) =>
          t.team_name.toLowerCase().includes(qNorm) ||
          t.region.toLowerCase().includes(qNorm) ||
          t.head_coach.toLowerCase().includes(qNorm) ||
          Object.values(t.starters ?? {}).some((s) => s?.toLowerCase().includes(qNorm))
      )
      .sort((a, b) => {
        const aExact = a.team_name.toLowerCase().startsWith(qNorm) ? 1 : 0;
        const bExact = b.team_name.toLowerCase().startsWith(qNorm) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.elo - a.elo;
      })
      .slice(0, category === "teams" ? 24 : 5);
  }, [teamsIndex.teams, qNorm, category]);

  // 2. Players search
  const playerHits = useMemo<PlayerDirectoryEntry[]>(() => {
    const list = teamsIndex.players_directory ?? [];
    if (!qNorm) {
      return [...list]
        .filter((p) => p.tier === "tier1")
        .sort((a, b) => (b.avg_gd14 ?? -999) - (a.avg_gd14 ?? -999))
        .slice(0, 6);
    }
    return list
      .filter(
        (p) =>
          p.player_name.toLowerCase().includes(qNorm) ||
          p.team_name.toLowerCase().includes(qNorm) ||
          p.top_champs.some((c) => c.toLowerCase().includes(qNorm))
      )
      .sort((a, b) => {
        const aExact = a.player_name.toLowerCase().startsWith(qNorm) ? 1 : 0;
        const bExact = b.player_name.toLowerCase().startsWith(qNorm) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.games - a.games;
      })
      .slice(0, category === "players" ? 24 : 6);
  }, [teamsIndex.players_directory, qNorm, category]);

  // 3. Champions search
  const champHits = useMemo(() => {
    const list = Object.values(model.champions);
    if (!qNorm) {
      return [...list].sort((a, b) => b.patch_presence - a.patch_presence).slice(0, 6);
    }
    return list
      .filter((c) => c.name.toLowerCase().includes(qNorm))
      .sort((a, b) => {
        const aExact = a.name.toLowerCase().startsWith(qNorm) ? 1 : 0;
        const bExact = b.name.toLowerCase().startsWith(qNorm) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.patch_presence - a.patch_presence;
      })
      .slice(0, category === "champions" ? 24 : 6);
  }, [model.champions, qNorm, category]);

  // 4. Tournaments search (all 20 official GRID tournaments)
  const tournamentHits = useMemo(() => {
    const list = patchIntel.tournaments ?? [];
    if (!qNorm) return list.slice(0, 6);
    return list
      .filter(
        (ev) =>
          ev.event.toLowerCase().includes(qNorm) ||
          ev.region.toLowerCase().includes(qNorm) ||
          String(ev.season).includes(qNorm) ||
          ev.date_min.includes(qNorm) ||
          ev.date_max.includes(qNorm) ||
          ev.patches.some((p) => p.patch.toLowerCase().includes(qNorm))
      )
      .slice(0, category === "tournaments" ? 20 : 5);
  }, [patchIntel.tournaments, qNorm, category]);

  // 5. Matches search (`1,697` official GRID pro matches, including `Team A vs Team B` queries!)
  const matchHits = useMemo<HydratedFilmMatch[]>(() => {
    const sorted = [...filmMatches].sort((a, b) =>
      a.date !== b.date ? b.date.localeCompare(a.date) : b.gameNumber - a.gameNumber
    );
    if (!qNorm) return sorted.slice(0, category === "matches" ? 20 : 5);

    const vsParts = qNorm.includes(" vs ")
      ? qNorm
          .split(" vs ")
          .map((s) => s.trim())
          .filter(Boolean)
      : null;

    const hits: HydratedFilmMatch[] = [];
    const cap = category === "matches" ? 25 : 6;

    for (const m of sorted) {
      if (vsParts && vsParts.length === 2) {
        const [a, b] = vsParts;
        const t1 = m.team1Name.toLowerCase();
        const t2 = m.team2Name.toLowerCase();
        const p1 = m.team1Roster.some((r) => r.playerName.toLowerCase().includes(a) || r.champion.toLowerCase().includes(a));
        const p2 = m.team2Roster.some((r) => r.playerName.toLowerCase().includes(b) || r.champion.toLowerCase().includes(b));
        const p1Rev = m.team1Roster.some((r) => r.playerName.toLowerCase().includes(b) || r.champion.toLowerCase().includes(b));
        const p2Rev = m.team2Roster.some((r) => r.playerName.toLowerCase().includes(a) || r.champion.toLowerCase().includes(a));
        const matched =
          (t1.includes(a) && t2.includes(b)) ||
          (t1.includes(b) && t2.includes(a)) ||
          (p1 && p2) ||
          (p1Rev && p2Rev);
        if (!matched) continue;
      } else {
        const matched =
          m.team1Name.toLowerCase().includes(qNorm) ||
          m.team2Name.toLowerCase().includes(qNorm) ||
          m.event.toLowerCase().includes(qNorm) ||
          m.patch.toLowerCase().includes(qNorm) ||
          m.team1Coach.toLowerCase().includes(qNorm) ||
          m.team2Coach.toLowerCase().includes(qNorm) ||
          m.team1Roster.some(
            (r) => r.playerName.toLowerCase().includes(qNorm) || r.champion.toLowerCase().includes(qNorm)
          ) ||
          m.team2Roster.some(
            (r) => r.playerName.toLowerCase().includes(qNorm) || r.champion.toLowerCase().includes(qNorm)
          );
        if (!matched) continue;
      }
      hits.push(m);
      if (hits.length >= cap) break;
    }
    return hits;
  }, [filmMatches, qNorm, category]);

  if (!open) return null;

  const totalHits =
    teamHits.length + playerHits.length + champHits.length + tournamentHits.length + matchHits.length;

  const showSection = (cat: Exclude<SearchCategory, "all">) =>
    category === "all" || category === cat;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-3 sm:px-5 pt-12 sm:pt-16 pb-6 backdrop-blur-[4px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isTr ? "Genel Arama" : "Global Omni-Search"}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0D0D11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Search Input */}
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <Search className="h-4.5 w-4.5 shrink-0 text-[#60A5FA]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isTr
                ? "Takım, oyuncu, şampiyon, turnuva veya maç ara (örn. C9 vs LYON, Faker, LCK, Orianna)..."
                : "Search teams, players, champions, tournaments, or matches (e.g. C9 vs LYON, Faker, LCK, Orianna)..."
            }
            className="w-full bg-transparent text-[14.5px] text-white placeholder:text-[#71717A] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="rounded-md px-1.5 py-0.5 text-[11px] text-[#8E8E99] hover:bg-white/[0.06] hover:text-white cursor-pointer"
            >
              {isTr ? "Temizle" : "Clear"}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={isTr ? "Kapat" : "Close"}
            className="rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#111115] px-4 py-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", isTr ? "Tümü" : "All", totalHits],
                ["teams", isTr ? "Takımlar" : "Teams", teamHits.length],
                ["players", isTr ? "Oyuncular" : "Players", playerHits.length],
                ["champions", isTr ? "Şampiyonlar" : "Champions", champHits.length],
                ["tournaments", isTr ? "Turnuvalar" : "Tournaments", tournamentHits.length],
                ["matches", isTr ? "Maçlar" : "Matches", matchHits.length],
              ] as const
            ).map(([id, lbl, cnt]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCategory(id)}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium cursor-pointer transition-colors ${
                  category === id
                    ? "bg-white text-[#09090B] font-semibold"
                    : "text-[#A1A1AA] hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                {lbl} <span className="tabular-nums opacity-65">({cnt})</span>
              </button>
            ))}
          </div>

          <span className="text-[11px] text-[#71717A] tabular-nums">
            {filmMode === "loading"
              ? isTr
                ? "1.697 maç yükleniyor..."
                : "Loading 1,697 matches..."
              : filmMode === "full_corpus"
                ? `${filmMatches.length} ${isTr ? "GRID maçı hazır" : "GRID games indexed"}`
                : `${filmMatches.length} ${isTr ? "vitrin maçı" : "showcase games"}`}
          </span>
        </div>

        {/* Results Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {totalHits === 0 && (
            <div className="rounded-xl bg-white/[0.03] px-5 py-8 text-center space-y-1.5">
              <div className="text-[14px] font-semibold text-white">
                {isTr ? `"${query}" için sonuç bulunamadı` : `No matches found for "${query}"`}
              </div>
              <div className="text-[12px] text-[#8E8E99]">
                {isTr
                  ? "Veri setinde 2025–2026 LCS, LEC, LCK ve LTA resmi GRID maçları yer alır (örn. Cloud9, T1, G2, Faker, Caps, LCK Split 3, Orianna)."
                  : "Dataset covers 2025–2026 official GRID LCS, LEC, LCK & LTA tournaments (try Cloud9, T1, G2, Faker, Caps, LCK Split 3, or Orianna)."}
              </div>
            </div>
          )}

          {/* 1. Teams */}
          {showSection("teams") && teamHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#8E8E99]">
                <Compass className="h-3.5 w-3.5 text-[#60A5FA]" />
                <span>{isTr ? "Takımlar" : "Teams"}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {teamHits.map((tm) => (
                  <div
                    key={tm.team_id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2 hover:bg-white/[0.06] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTeamScouting(tm.team_id);
                        onClose();
                      }}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <TeamCrest name={tm.team_name} region={tm.region} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-white">
                          {tm.team_name}
                        </div>
                        <div className="truncate text-[11px] text-[#8E8E99] tabular-nums">
                          {tm.region} · Elo {Math.round(tm.elo)} · {Math.round(tm.active_wr * 100)}% WR · {tm.head_coach}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenFilmRoom({ teamId: tm.team_id, teamName: tm.team_name });
                        onClose();
                      }}
                      title={isTr ? "Takım Maç Film Odası" : "Open Team Film Room"}
                      className="shrink-0 rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                    >
                      <Film className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 2. Players */}
          {showSection("players") && playerHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#8E8E99]">
                <UserCheck className="h-3.5 w-3.5 text-[#34D399]" />
                <span>{isTr ? "Pro Oyuncular" : "Pro Players"}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {playerHits.map((pl) => (
                  <div
                    key={`${pl.team_id}-${pl.player_id}-${pl.role}`}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2 hover:bg-white/[0.06] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPlayerProfile(pl);
                        onClose();
                      }}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span className="rounded-md bg-white/[0.07] px-1.5 py-1 text-[10px] font-bold text-[#93C5FD] shrink-0">
                        {roleLabel(pl.role, locale)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-white">
                          {pl.player_name}
                        </div>
                        <div className="truncate text-[11px] text-[#8E8E99] tabular-nums">
                          {pl.team_name} · KDA {pl.avg_kda?.toFixed(2) ?? "—"} ·{" "}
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
                          onOpenFilmRoom({
                            playerId: pl.player_id,
                            playerName: pl.player_name,
                            teamId: pl.team_id,
                            teamName: pl.team_name,
                            role: pl.role,
                          });
                          onClose();
                        }}
                        title={isTr ? "Oyuncu Maçları & Turnuva Filtresi" : "Open Player Matches & Tournaments"}
                        className="ml-1 rounded-lg bg-white/[0.05] p-1.5 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                      >
                        <Film className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 3. Tournaments */}
          {showSection("tournaments") && tournamentHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#8E8E99]">
                <Trophy className="h-3.5 w-3.5 text-[#FBBF24]" />
                <span>{isTr ? "Resmi Turnuvalar (2025–2026)" : "Official Tournaments (2025–2026)"}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {tournamentHits.map((ev) => (
                  <div
                    key={ev.event}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2.5 hover:bg-white/[0.06] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenFilmRoom({ initialEvent: ev.event });
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="truncate text-[13px] font-semibold text-white">{ev.event}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8E8E99] tabular-nums">
                        <span>{ev.region}</span>
                        <span>·</span>
                        <span>{ev.games}g</span>
                        <span>·</span>
                        <span>
                          {ev.patches.map((p) => `v${p.patch}`).slice(0, 3).join(", ")}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPatchIntel({ mode: "tournament", tournament: ev.event });
                        onClose();
                      }}
                      title={isTr ? "Turnuva Yama Özeti" : "Inspect Tournament Meta Shift"}
                      className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-[#D4D4D8] hover:bg-white/12 hover:text-white cursor-pointer"
                    >
                      <Layers className="h-3 w-3" />
                      <span>{isTr ? "Yama" : "Meta"}</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 4. Champions */}
          {showSection("champions") && champHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#8E8E99]">
                <Sparkles className="h-3.5 w-3.5 text-[#A5B4FC]" />
                <span>{isTr ? "Şampiyonlar" : "Champions"}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {champHits.map((cm) => (
                  <div
                    key={cm.name}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-2.5 py-2 hover:bg-white/[0.06] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenFilmRoom({ champion: cm.name });
                        onClose();
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-white">{cm.name}</div>
                        <div className="text-[10.5px] text-[#8E8E99] tabular-nums">
                          {Math.round(cm.patch_presence * 100)}% pres · {cm.pro_picks}g
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectChampionMatrix(cm.name);
                        onClose();
                      }}
                      title={isTr ? "Counter & 2v2 Matrisi" : "Open Counter & 2v2 Matrix"}
                      className="shrink-0 rounded-md bg-white/[0.05] p-1 text-[#A1A1AA] hover:bg-white/12 hover:text-white cursor-pointer"
                    >
                      <Swords className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 5. Official Matches */}
          {showSection("matches") && matchHits.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-[#8E8E99]">
                <span className="inline-flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-[#60A5FA]" />
                  <span>{isTr ? "Resmi Pro Karşılaşmalar" : "Official Pro Matches"}</span>
                </span>
                <span className="font-normal text-[10.5px] text-[#71717A]">
                  {isTr ? 'İpucu: "C9 vs LYON" veya "T1 vs Gen" yazabilirsin' : 'Tip: Try "C9 vs LYON" or "T1 vs Gen"'}
                </span>
              </div>
              <div className="space-y-1.5">
                {matchHits.map((m) => {
                  const t1Won = m.winnerTeamId === m.team1Id;
                  return (
                    <div
                      key={m.gameId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2.5 hover:bg-white/[0.06] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onOpenFilmRoom({ initialMatchId: m.gameId });
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer space-y-1"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-[13px]">
                          <span className={t1Won ? "font-bold text-[#34D399]" : "font-medium text-[#D4D4D8]"}>
                            {m.team1Name}
                          </span>
                          <span className="text-[11px] text-[#71717A]">vs</span>
                          <span className={!t1Won ? "font-bold text-[#34D399]" : "font-medium text-[#D4D4D8]"}>
                            {m.team2Name}
                          </span>
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-[#A1A1AA] tabular-nums">
                            G{m.gameNumber} · v{m.patch}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8E8E99] tabular-nums">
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
                            onOpenFilmRoom({ initialMatchId: m.gameId });
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-white hover:bg-white/14 cursor-pointer"
                        >
                          <span>{isTr ? "Maç" : "Match"}</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSimulateMatch(m);
                            onClose();
                          }}
                          title={isTr ? "Canlı Draftta Simüle Et" : "Simulate in Live Draft"}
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
