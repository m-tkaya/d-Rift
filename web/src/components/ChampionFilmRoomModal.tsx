"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  ChevronRight,
  Clock,
  ExternalLink,
  Film,
  Filter,
  Play,
  Search,
  Shield,
  Sparkles,
  Swords,
  TrendingUp,
  Trophy,
  UserCheck,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { OrderBadge, SideBadge } from "./TacticalPrimitives";
import { ROLES } from "@/lib/draft-engine";
import { buildOfficialVodUrl } from "@/lib/pro-coach";
import {
  filterFilmPerspectiveRows,
  pickSeqToBadge,
  summarizeFilmRows,
} from "@/lib/film-room";
import { roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  FilmRoomQuery,
  HydratedFilmMatch,
  Locale,
  PatchIntelBundle,
  Role,
} from "@/lib/types";

interface ChampionFilmRoomModalProps {
  query: FilmRoomQuery | null;
  matches: HydratedFilmMatch[];
  filmMode: "full_corpus" | "showcase_only" | "loading";
  model: DraftModelBundle;
  patchIntel?: PatchIntelBundle;
  locale: Locale;
  onClose: () => void;
  onUpdateQuery: (next: FilmRoomQuery) => void;
  onSimulateMatchInCockpit: (match: HydratedFilmMatch, focusTeamId?: string) => void;
  onOpenPatchIntel?: (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => void;
  fallbackTeamDossier?: {
    teamName: string;
    pool?: Array<{
      champion: string;
      playerName?: string;
      games: number;
      wins: number;
      raw_wr: number;
      avg_gd14: number | null;
      avg_kda?: number | null;
    }>;
  } | null;
}

function fmtDur(sec: number): string {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export function ChampionFilmRoomModal({
  query,
  matches,
  filmMode,
  model,
  patchIntel,
  locale,
  onClose,
  onUpdateQuery,
  onSimulateMatchInCockpit,
  onOpenPatchIntel,
  fallbackTeamDossier,
}: ChampionFilmRoomModalProps) {
  const [selectedSeason, setSelectedSeason] = useState<"all" | "2026" | "2025">("all");
  const [selectedEvent, setSelectedEvent] = useState<string>("ALL");
  const [selectedPatch, setSelectedPatch] = useState<string>("ALL");
  const [selectedSide, setSelectedSide] = useState<"all" | "blue" | "red">("all");
  const [selectedOrder, setSelectedOrder] = useState<"all" | "fp" | "sp">("all");
  const [selectedPickContext, setSelectedPickContext] = useState<"all" | "blind" | "counter">("all");
  const [selectedOutcome, setSelectedOutcome] = useState<"all" | "win" | "loss">("all");
  const [selectedRole, setSelectedRole] = useState<Role | "all">("all");
  const [vsChampFilter, setVsChampFilter] = useState<string>("ALL");
  const [matchSearch, setMatchSearch] = useState<string>("");
  const [selectedMatch, setSelectedMatch] = useState<HydratedFilmMatch | null>(null);

  // Sync local filter state when a new FilmRoomQuery arrives
  useEffect(() => {
    if (!query) return;
    setSelectedSeason("all");
    setSelectedEvent(query.initialEvent || "ALL");
    setSelectedPatch(query.initialPatch || "ALL");
    setSelectedSide("all");
    setSelectedOrder("all");
    setSelectedPickContext("all");
    setSelectedOutcome("all");
    setSelectedRole(query.role || "all");
    setVsChampFilter(query.vsChampion || "ALL");
    setMatchSearch("");

    if (query.initialMatchId) {
      const exact = matches.find((m) => m.gameId === query.initialMatchId);
      setSelectedMatch(exact ?? null);
    } else if (query.initialMatchHint) {
      const { date, oppName, gameNumber } = query.initialMatchHint;
      const hintHit = matches.find(
        (m) =>
          m.date === date &&
          m.gameNumber === gameNumber &&
          (m.team1Name === oppName || m.team2Name === oppName) &&
          (!query.teamId || m.team1Id === query.teamId || m.team2Id === query.teamId)
      );
      setSelectedMatch(hintHit ?? null);
    } else {
      setSelectedMatch(null);
    }
  }, [query, matches]);

  // Escape key steps back from Match Screen -> Film List -> Close modal
  useEffect(() => {
    if (!query) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selectedMatch) setSelectedMatch(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [query, selectedMatch, onClose]);

  // Base scope rows (before Tournament / Patch / Side / Order / Outcome / VsChamp sub-filters)
  // so Season & Tournament pills always list all relevant tournaments with exact W-L for the current scope!
  const scopeBaseRows = useMemo(() => {
    if (!query) return [];
    return filterFilmPerspectiveRows(matches, {
      champion: query.champion,
      teamId: query.teamId,
      playerId: query.playerId,
      playerName: query.playerId ? undefined : query.playerName,
      coachName: query.coachName,
      role: selectedRole,
    });
  }, [matches, query, selectedRole]);

  const seasonCounts = useMemo(() => {
    let n2026 = 0;
    let n2025 = 0;
    for (const r of scopeBaseRows) {
      if (r.match.date.startsWith("2026")) n2026++;
      else if (r.match.date.startsWith("2025")) n2025++;
    }
    return { all: scopeBaseRows.length, "2026": n2026, "2025": n2025 };
  }, [scopeBaseRows]);

  const availableEvents = useMemo(() => {
    const map = new Map<string, { games: number; wins: number; latestDate: string }>();
    for (const r of scopeBaseRows) {
      if (selectedSeason !== "all" && !r.match.date.startsWith(selectedSeason)) continue;
      const cur = map.get(r.match.event) ?? { games: 0, wins: 0, latestDate: "" };
      cur.games++;
      if (r.won) cur.wins++;
      if (r.match.date > cur.latestDate) cur.latestDate = r.match.date;
      map.set(r.match.event, cur);
    }
    return Array.from(map.entries())
      .map(([event, v]) => ({
        event,
        games: v.games,
        wins: v.wins,
        wr: v.games > 0 ? v.wins / v.games : 0,
        latestDate: v.latestDate,
      }))
      .sort((a, b) => b.latestDate.localeCompare(a.latestDate) || b.games - a.games);
  }, [scopeBaseRows, selectedSeason]);

  const availablePatches = useMemo(() => {
    const set = new Set<string>();
    for (const r of scopeBaseRows) {
      if (selectedSeason !== "all" && !r.match.date.startsWith(selectedSeason)) continue;
      if (r.match.patch) set.add(r.match.patch);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [scopeBaseRows, selectedSeason]);

  // Top played champions in this Player/Team/Coach scope (for quick 1-click champion switching!)
  const quickChampsInScope = useMemo(() => {
    if (!query || (!query.playerId && !query.playerName && !query.teamId && !query.coachName)) {
      return [];
    }
    const baseNoChamp = filterFilmPerspectiveRows(matches, {
      teamId: query.teamId,
      playerId: query.playerId,
      playerName: query.playerId ? undefined : query.playerName,
      coachName: query.coachName,
    });
    const counts = new Map<string, { games: number; wins: number }>();
    for (const r of baseNoChamp) {
      const list = r.focalPlayer ? [r.focalPlayer] : r.ourRoster;
      for (const p of list) {
        if (!p.champion) continue;
        const cur = counts.get(p.champion) ?? { games: 0, wins: 0 };
        cur.games++;
        if (r.won) cur.wins++;
        counts.set(p.champion, cur);
      }
    }
    return Array.from(counts.entries())
      .map(([name, v]) => ({ name, games: v.games, wins: v.wins }))
      .sort((a, b) => b.games - a.games || b.wins - a.wins)
      .slice(0, 10);
  }, [matches, query]);

  const filteredRows = useMemo(() => {
    if (!query) return [];
    return filterFilmPerspectiveRows(matches, {
      champion: query.champion,
      teamId: query.teamId,
      playerId: query.playerId,
      playerName: query.playerId ? undefined : query.playerName,
      coachName: query.coachName,
      role: selectedRole,
      season: selectedSeason,
      event: selectedEvent,
      patch: selectedPatch,
      side: selectedSide,
      order: selectedOrder,
      pickContext: selectedPickContext,
      outcome: selectedOutcome,
      vsChampion: vsChampFilter,
      searchQuery: matchSearch,
    });
  }, [
    matches,
    query,
    selectedRole,
    selectedSeason,
    selectedEvent,
    selectedPatch,
    selectedSide,
    selectedOrder,
    selectedPickContext,
    selectedOutcome,
    vsChampFilter,
    matchSearch,
  ]);

  const summary = useMemo(() => summarizeFilmRows(filteredRows), [filteredRows]);

  if (!query) return null;

  const isTr = locale === "tr";
  const champEntry = query.champion ? model.champions[query.champion] : undefined;

  const scopeTitle = [
    query.playerName,
    query.coachName ? `${isTr ? "Koç" : "Coach"} ${query.coachName}` : undefined,
    query.teamName,
    query.champion,
  ]
    .filter(Boolean)
    .join(" · ");

  // ==================== VIEW B: FULL BROADCAST MATCH SCREEN ====================
  const renderMatchScreen = (m: HydratedFilmMatch) => {
    const t1Won = m.winnerTeamId === m.team1Id;
    const durMin = Math.max(10, m.durationSec / 60);

    const p1Bans = m.draftActions.filter((d) => d.phase === 1 && d.type === "ban");
    const p1Picks = m.draftActions.filter((d) => d.phase === 1 && d.type === "pick");
    const p2Bans = m.draftActions.filter((d) => d.phase === 2 && d.type === "ban");
    const p2Picks = m.draftActions.filter((d) => d.phase === 2 && d.type === "pick");

    const renderPhaseCards = (
      title: string,
      items: typeof m.draftActions,
      isBanPhase: boolean
    ) => (
      <div className="luxury-card rounded-xl p-3 space-y-2">
        <div className="font-mono text-[10px] uppercase tracking-wider text-[#8E8E99] flex items-center justify-between">
          <span>{title}</span>
          <span>{items.length} {isBanPhase ? (isTr ? "ban" : "bans") : (isTr ? "seçim" : "picks")}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {items.map((da) => {
            const isT1 = da.teamId === m.team1Id;
            const isFocal = query.champion && da.champion === query.champion;
            const sideColor =
              (isT1 ? m.team1Side : m.team2Side) === "blue"
                ? "border-l-[#38BDF8]"
                : "border-l-[#E5485E]";
            return (
              <button
                key={da.seq}
                type="button"
                onClick={() => {
                  if (!da.champion) return;
                  setSelectedMatch(null);
                  onUpdateQuery({
                    champion: da.champion,
                    teamId: da.teamId,
                    teamName: da.teamName,
                  });
                }}
                className={`tactical-btn flex items-center gap-2 rounded-lg border border-l-[3px] px-2 py-1.5 text-left cursor-pointer ${sideColor} ${
                  isFocal
                    ? "border-[#38BDF8] bg-[#38BDF8]/15"
                    : "border-white/[0.08] bg-[#101016] hover:border-white/25"
                }`}
              >
                <ChampAvatar
                  name={da.champion}
                  ddKey={model.champions[da.champion]?.dd_key}
                  size="xs"
                  banned={isBanPhase}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1 font-mono text-[9px]">
                    <span className={isBanPhase ? "text-[#FB7185] font-semibold" : "text-[#7DD3FC] font-semibold"}>
                      #{da.seq} {da.label}
                    </span>
                    <span className="truncate text-[#71717A] max-w-[58px]">{da.teamName}</span>
                  </div>
                  <div className="truncate text-[11.5px] font-medium text-[#F6F5F1]">
                    {da.champion || "—"}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );

    return (
      <div className="drawer-scroll flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedMatch(null)}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#E4E4E7] hover:border-[#38BDF8]/50 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t(locale, "film_back_to_list")}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={buildOfficialVodUrl({
                team1: m.team1Name,
                team2: m.team2Name,
                gameNumber: m.gameNumber,
                date: m.date,
                event: m.event,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#F43F5E]/35 bg-[#F43F5E]/12 px-3 py-1.5 text-[12px] font-semibold text-[#FDA4AF] hover:bg-[#F43F5E]/22 hover:text-white cursor-pointer"
            >
              <span>{t(locale, "watch_official_vod")}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <button
              type="button"
              onClick={() => {
                onSimulateMatchInCockpit(m, query.teamId || m.team1Id);
                onClose();
              }}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-[#38BDF8] px-4 py-1.5 text-[12px] font-semibold text-[#09090D] hover:bg-[#7DD3FC] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {t(locale, "film_load_in_cockpit")}
            </button>
          </div>
        </div>

        {/* Broadcast Match Scoreboard Header */}
        <div className="bento-card rounded-[26px] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06] font-mono text-[10.5px] text-[#8E8E99]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenPatchIntel?.({ mode: "tournament", tournament: m.event })}
                className="rounded bg-[#38BDF8]/15 px-2 py-0.5 font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/28 cursor-pointer"
                title={t(locale, "patch_intel_title")}
              >
                {m.event}
              </button>
              <span>{m.date}</span>
              <button
                type="button"
                onClick={() => onOpenPatchIntel?.({ mode: "patch", patch: m.patch })}
                className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-1.5 py-0.5 font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/22 cursor-pointer"
                title={t(locale, "patch_intel_title")}
              >
                <TrendingUp className="h-3 w-3" />
                v{m.patch}
              </button>
              <span>{isTr ? `Maç ${m.gameNumber}` : `Game ${m.gameNumber}`}</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {fmtDur(m.durationSec)}
              </span>
            </div>
            {m.team1Gd14 !== null && (
              <span className="text-[#E4E4E7]">
                {m.team1Name} GD@14:{" "}
                <strong className={m.team1Gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"}>
                  {m.team1Gd14 >= 0 ? "+" : ""}
                  {m.team1Gd14}g
                </strong>
              </span>
            )}
          </div>

          <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Team 1 */}
            <div
              className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                t1Won
                  ? "border-[#10B981]/45 bg-[#10B981]/[0.06]"
                  : "border-white/[0.08] bg-[#111117]"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-[22px] font-semibold uppercase text-[#F6F5F1]">
                    {m.team1Name}
                  </span>
                  {t1Won && (
                    <span className="inline-flex items-center gap-1 rounded bg-[#10B981]/20 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#6EE7B7]">
                      <Trophy className="h-3 w-3" />
                      WIN
                    </span>
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-[#8E8E99]">
                  {isTr ? "Koç" : "Coach"}: <strong className="text-[#D4D4D8]">{m.team1Coach}</strong>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <SideBadge side={m.team1Side} locale={locale} />
                <OrderBadge isFp={m.firstPickTeamId === m.team1Id} />
              </div>
            </div>

            {/* Team 2 */}
            <div
              className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                !t1Won
                  ? "border-[#10B981]/45 bg-[#10B981]/[0.06]"
                  : "border-white/[0.08] bg-[#111117]"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-[22px] font-semibold uppercase text-[#F6F5F1]">
                    {m.team2Name}
                  </span>
                  {!t1Won && (
                    <span className="inline-flex items-center gap-1 rounded bg-[#10B981]/20 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#6EE7B7]">
                      <Trophy className="h-3 w-3" />
                      WIN
                    </span>
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-[#8E8E99]">
                  {isTr ? "Koç" : "Coach"}: <strong className="text-[#D4D4D8]">{m.team2Coach}</strong>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <SideBadge side={m.team2Side} locale={locale} />
                <OrderBadge isFp={m.firstPickTeamId === m.team2Id} />
              </div>
            </div>
          </div>
        </div>

        {/* Match Gold Diff Trajectory & Major Objective Timeline */}
        {(m.goldCurve.length >= 2 || m.objTimeline.length > 0) && (
          <div className="bento-card rounded-[26px] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-[17px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                {t(locale, "match_gold_curve_heading")}
              </h3>
              <span className="font-mono text-[10px] text-[#8E8E99]">
                + {m.team1Name} ({m.team1Side.toUpperCase()}) · − {m.team2Name} ({m.team2Side.toUpperCase()})
              </span>
            </div>

            {m.goldCurve.length >= 2 && (
              <div className="h-[155px] w-full">
                <ResponsiveContainer width="100%" height={155}>
                  <AreaChart
                    data={m.goldCurve.map(([min, diff]) => ({ min: `${min}m`, diff }))}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="min" tick={{ fill: "#8E8E99", fontSize: 10 }} />
                    <YAxis
                      tick={{ fill: "#8E8E99", fontSize: 10 }}
                      tickFormatter={(v) => `${v >= 0 ? "+" : ""}${(v / 1000).toFixed(1)}k`}
                      width={48}
                    />
                    <ReferenceLine y={0} stroke="rgba(255,255,255,0.28)" strokeDasharray="4 4" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#101016",
                        border: "1px solid rgba(255,255,255,0.12)",
                        borderRadius: "8px",
                        fontSize: "11.5px",
                      }}
                      labelStyle={{ color: "#F4F5F7", fontWeight: 600 }}
                      itemStyle={{ color: "#E2E8F0" }}
                      formatter={(val) => {
                        const n = Number(val);
                        const leader = n >= 0 ? m.team1Name : m.team2Name;
                        return [`${n >= 0 ? "+" : ""}${n.toLocaleString(isTr ? "tr-TR" : "en-US")}g (${leader})`, isTr ? "Altın Farkı" : "Gold Diff"];
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="diff"
                      stroke="#3B82F6"
                      strokeWidth={2.2}
                      fill="#3B82F6"
                      fillOpacity={0.2}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            {m.objTimeline.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.06] font-mono text-[10px]">
                {m.objTimeline
                  .filter(([sec, tside, tag], _, arr) => {
                    if (tag !== "Dragon") return true;
                    return !arr.some(
                      ([s2, t2, tag2]) =>
                        t2 === tside &&
                        Math.abs(s2 - sec) <= 2 &&
                        (tag2 === "Elder" || tag2.endsWith("Drake"))
                    );
                  })
                  .map(([sec, tside, tag], idx) => {
                  const tName = tside === 0 ? m.team1Name : m.team2Name;
                  const isBlue = (tside === 0 ? m.team1Side : m.team2Side) === "blue";
                  const isBaron = tag === "Baron" || tag === "Elder";
                  return (
                    <span
                      key={`${sec}-${tag}-${idx}`}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                        isBaron
                          ? "border-[#C4B5FD]/45 bg-[#C4B5FD]/14 text-[#DDD6FE]"
                          : isBlue
                            ? "border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#BAE6FD]"
                            : "border-[#E5485E]/30 bg-[#E5485E]/10 text-[#FECDD3]"
                      }`}
                    >
                      <span className="opacity-75">{fmtDur(sec)}</span>
                      <strong>{tag}</strong>
                      <span className="opacity-70">({tName.split(" ")[0]})</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Complete 20-Turn Draft Order Timeline */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-[17px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
              {t(locale, "film_draft_timeline_heading")}
            </h3>
            <span className="font-mono text-[10px] text-[#8E8E99]">
              {isTr
                ? "Mavi çizgi = Mavi Taraf · Kırmızı çizgi = Kırmızı Taraf · Şampiyona tıklayıp derinleş"
                : "Blue border = Blue Side · Red border = Red Side · Click any champion to pivot"}
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {renderPhaseCards(isTr ? "1. Faz Banlar (#1–#6)" : "Phase 1 Bans (#1–#6)", p1Bans, true)}
            {renderPhaseCards(isTr ? "1. Faz Seçimler (#7–#12)" : "Phase 1 Picks (#7–#12)", p1Picks, false)}
            {renderPhaseCards(isTr ? "2. Faz Sıkıştırma Banları (#13–#16)" : "Phase 2 Pinch Bans (#13–#16)", p2Bans, true)}
            {renderPhaseCards(isTr ? "2. Faz Kapanış Seçimleri (#17–#20)" : "Phase 2 Closing Picks (#17–#20)", p2Picks, false)}
          </div>
        </div>

        {/* Full 5v5 Role-Aligned Matchup Box Score */}
        <div className="bento-card rounded-[26px] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-[17px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
              {t(locale, "film_box_score_heading")}
            </h3>
            <span className="font-mono text-[10px] text-[#8E8E99]">
              K/D/A · CS (CS/m) · GD@14 · CW · Vision
            </span>
          </div>

          <div className="space-y-2">
            {ROLES.map((rl, idx) => {
              const p1 = m.team1Roster[idx];
              const p2 = m.team2Roster[idx];
              const p1Highlight = query.champion && p1?.champion === query.champion;
              const p2Highlight = query.champion && p2?.champion === query.champion;
              const laneGd = p1?.gd14;

              return (
                <div
                  key={rl}
                  className="grid grid-cols-1 md:grid-cols-[1fr_112px_1fr] items-center gap-2 rounded-xl border border-white/[0.07] bg-[#101016] p-2.5"
                >
                  {/* Team 1 Player */}
                  {p1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMatch(null);
                        onUpdateQuery({
                          champion: p1.champion,
                          playerId: p1.playerId || undefined,
                          playerName: p1.playerName,
                          teamId: m.team1Id,
                          teamName: m.team1Name,
                          role: rl,
                        });
                      }}
                      className={`tactical-btn flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left cursor-pointer ${
                        p1Highlight
                          ? "border-[#38BDF8]/60 bg-[#38BDF8]/12"
                          : "border-transparent hover:border-white/15 hover:bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ChampAvatar name={p1.champion} ddKey={model.champions[p1.champion]?.dd_key} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-[#F6F5F1]">
                              {p1.playerName}
                            </span>
                            {p1.pickSeq > 0 && (
                              <span className="rounded bg-white/[0.07] px-1 py-[0.5px] font-mono text-[8.5px] text-[#7DD3FC]">
                                #{p1.pickSeq} {pickSeqToBadge(p1.pickSeq)}
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {p1.champion} · CS {p1.cs} ({(p1.cs / durMin).toFixed(1)}/m)
                          </div>
                          {p1.items && p1.items.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {p1.items.slice(0, 5).map((it, iIdx) => (
                                <span
                                  key={`${it}-${iIdx}`}
                                  className="rounded border border-white/[0.07] bg-white/[0.03] px-1 py-[0.5px] font-mono text-[8.5px] text-[#A1A1AA]"
                                >
                                  {it}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div className="text-[12.5px] font-semibold text-[#F6F5F1]">
                          {p1.kills}/{p1.deaths}/{p1.assists}
                        </div>
                        <div className="text-[9.5px] text-[#8E8E99]">
                          CW {p1.controlWards} · V {p1.visionScore.toFixed(0)}
                          {p1.soloKills > 0 ? ` · SK ${p1.soloKills}` : ""}
                        </div>
                      </div>
                    </button>
                  )}

                  {/* Center Role & Lane GD@14 Swing */}
                  <div className="flex flex-col items-center justify-center rounded-lg bg-white/[0.03] px-2 py-1.5 font-mono text-center tabular-nums">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8]">
                      {roleLabel(rl, locale)}
                    </span>
                    {laneGd !== null && laneGd !== undefined ? (
                      <span
                        className={`text-[10.5px] font-semibold ${
                          laneGd >= 0 ? "text-[#34D399]" : "text-[#7DD3FC]"
                        }`}
                      >
                        {laneGd >= 0 ? `← +${laneGd}g` : `+${Math.abs(laneGd)}g →`}
                      </span>
                    ) : (
                      <span className="text-[9.5px] text-[#52525B]">@14 —</span>
                    )}
                  </div>

                  {/* Team 2 Player */}
                  {p2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMatch(null);
                        onUpdateQuery({
                          champion: p2.champion,
                          playerId: p2.playerId || undefined,
                          playerName: p2.playerName,
                          teamId: m.team2Id,
                          teamName: m.team2Name,
                          role: rl,
                        });
                      }}
                      className={`tactical-btn flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-right cursor-pointer ${
                        p2Highlight
                          ? "border-[#38BDF8]/60 bg-[#38BDF8]/12"
                          : "border-transparent hover:border-white/15 hover:bg-white/[0.03]"
                      }`}
                    >
                      <div className="shrink-0 text-left font-mono tabular-nums">
                        <div className="text-[12.5px] font-semibold text-[#F6F5F1]">
                          {p2.kills}/{p2.deaths}/{p2.assists}
                        </div>
                        <div className="text-[9.5px] text-[#8E8E99]">
                          CW {p2.controlWards} · V {p2.visionScore.toFixed(0)}
                          {p2.soloKills > 0 ? ` · SK ${p2.soloKills}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2.5 min-w-0">
                        <div className="min-w-0">
                          <div className="flex items-center justify-end gap-1.5">
                            {p2.pickSeq > 0 && (
                              <span className="rounded bg-white/[0.07] px-1 py-[0.5px] font-mono text-[8.5px] text-[#7DD3FC]">
                                #{p2.pickSeq} {pickSeqToBadge(p2.pickSeq)}
                              </span>
                            )}
                            <span className="truncate text-[13px] font-semibold text-[#F6F5F1]">
                              {p2.playerName}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-[#8E8E99]">
                            {p2.champion} · CS {p2.cs} ({(p2.cs / durMin).toFixed(1)}/m)
                          </div>
                          {p2.items && p2.items.length > 0 && (
                            <div className="mt-1 flex flex-wrap justify-end gap-1">
                              {p2.items.slice(0, 5).map((it, iIdx) => (
                                <span
                                  key={`${it}-${iIdx}`}
                                  className="rounded border border-white/[0.07] bg-white/[0.03] px-1 py-[0.5px] font-mono text-[8.5px] text-[#A1A1AA]"
                                >
                                  {it}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <ChampAvatar name={p2.champion} ddKey={model.champions[p2.champion]?.dd_key} size="sm" />
                      </div>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // ==================== VIEW A: CHAMPION / PLAYER / TEAM / COACH FILM ROOM ====================
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 px-3 sm:px-5 py-4 backdrop-blur-[4px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "film_room_eyebrow")}
    >
      <div
        className="flex h-[92vh] w-full max-w-[1160px] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0A0A0F] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Studio Header */}
        <div className="obsidian-stage relative overflow-hidden border-b border-white/[0.08] px-5 sm:px-6 py-4">
          {query.champion && champEntry && (
            <ChampSplashBackdrop name={query.champion} ddKey={champEntry.dd_key} align="right" tone="gold" />
          )}
          <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              {query.champion ? (
                <ChampAvatar name={query.champion} ddKey={champEntry?.dd_key} size="lg" />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/12">
                  <Film className="h-5 w-5 text-[#7DD3FC]" />
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="truncate font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] text-white leading-tight">
                    {scopeTitle || (isTr ? "Pro Maç Arşivi" : "Pro Match Archive")}
                  </h2>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
                      filmMode === "full_corpus"
                        ? "bg-[#10B981]/14 text-[#34D399]"
                        : "bg-white/[0.08] text-[#D4D4D8]"
                    }`}
                  >
                    {filmMode === "loading"
                      ? isTr
                        ? "Yükleniyor..."
                        : "Loading..."
                      : filmMode === "full_corpus"
                        ? `${t(locale, "film_full_corpus_badge")} (${matches.length})`
                        : isTr
                          ? `Genel Vitrin Modu (${matches.length} Bo5 Maçı)`
                          : `Public Showcase Mode (${matches.length} Bo5 Games)`}
                  </span>
                </div>

                {/* Scope Escalation Pills (Player -> Team -> All Pro Matches!) */}
                <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  {(query.playerName || query.playerId) && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/45 bg-[#38BDF8]/15 px-2 py-0.5 text-[#7DD3FC]">
                      <UserCheck className="h-3 w-3" />
                      {query.playerName}
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateQuery({ ...query, playerId: undefined, playerName: undefined })
                        }
                        className="ml-0.5 hover:text-white cursor-pointer"
                        aria-label="Clear player filter"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {query.coachName && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#C4B5FD]/45 bg-[#C4B5FD]/12 px-2 py-0.5 text-[#DDD6FE]">
                      {isTr ? "Koç:" : "Coach:"} {query.coachName}
                      <button
                        type="button"
                        onClick={() => onUpdateQuery({ ...query, coachName: undefined })}
                        className="ml-0.5 hover:text-white cursor-pointer"
                        aria-label="Clear coach filter"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {query.teamId && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-2 py-0.5 text-[#7DD3FC]">
                      <Shield className="h-3 w-3" />
                      {query.teamName || query.teamId}
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateQuery({
                            ...query,
                            teamId: undefined,
                            teamName: undefined,
                            playerId: undefined,
                            playerName: undefined,
                            coachName: undefined,
                          })
                        }
                        className="ml-0.5 hover:text-white cursor-pointer"
                        aria-label="Expand to all pro teams"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {query.champion && (query.teamId || query.playerName || query.coachName) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMatch(null);
                        onUpdateQuery({ champion: query.champion });
                      }}
                      className="rounded border border-white/12 bg-white/[0.04] px-2 py-0.5 text-[#A1A1AA] hover:border-[#38BDF8]/45 hover:text-[#7DD3FC] cursor-pointer"
                    >
                      {t(locale, "film_scope_global")}: {query.champion} →
                    </button>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={t(locale, "close_drawer")}
              className="tactical-btn rounded-lg border border-white/12 bg-black/50 p-2 text-[#A1A1AA] hover:border-white/25 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body: Either Broadcast Match Screen OR Filterable Film Room */}
        {selectedMatch ? (
          renderMatchScreen(selectedMatch)
        ) : (
          <div className="drawer-scroll flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-5">
            {/* Quick Champion Switcher inside Player/Team/Coach Scope */}
            {quickChampsInScope.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateQuery({ ...query, champion: undefined })}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] cursor-pointer ${
                    !query.champion
                      ? "border-[#38BDF8]/60 bg-[#38BDF8]/15 font-semibold text-[#7DD3FC]"
                      : "border-white/[0.08] bg-white/[0.035] text-[#8E8E99] hover:text-white"
                  }`}
                >
                  {isTr ? "Tüm Şampiyonlar" : "All Champs"}
                </button>
                {quickChampsInScope.map((qc) => (
                  <button
                    key={qc.name}
                    type="button"
                    onClick={() => onUpdateQuery({ ...query, champion: qc.name })}
                    className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] cursor-pointer ${
                      query.champion === qc.name
                        ? "border-[#38BDF8]/60 bg-[#38BDF8]/15 font-semibold text-[#7DD3FC]"
                        : "border-white/[0.07] bg-white/[0.035] text-[#D4D4D8] hover:border-white/20"
                    }`}
                  >
                    <ChampAvatar
                      name={qc.name}
                      ddKey={model.champions[qc.name]?.dd_key}
                      size="xs"
                      className="!w-4 !h-4"
                    />
                    <span>{qc.name}</span>
                    <span className="font-mono text-[9.5px] text-[#8E8E99]">({qc.games})</span>
                  </button>
                ))}
              </div>
            )}

            {/* Multi-Dimensional Filter Ribbon (Season, Clickable Tournament Chips, Patch, Search, Side, Order, Blind/Counter, Outcome, Role) */}
            <div className="studio-surface rounded-2xl p-4 space-y-3">
              {/* Row 1: Season Switcher + Inline Match/Opponent Search + Patch Select */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#93C5FD]">
                    <Trophy className="h-3.5 w-3.5" />
                    {isTr ? "Sezon & Turnuva" : "Season & Tournament"}
                  </span>

                  {/* Season Quick Pills */}
                  <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px] tabular-nums">
                    {(
                      [
                        ["all", isTr ? "Tümü" : "All", seasonCounts.all],
                        ["2026", "2026", seasonCounts["2026"]],
                        ["2025", "2025", seasonCounts["2025"]],
                      ] as const
                    ).map(([sv, lbl, cnt]) => (
                      <button
                        key={sv}
                        type="button"
                        disabled={cnt === 0 && sv !== "all"}
                        onClick={() => {
                          setSelectedSeason(sv);
                          setSelectedEvent("ALL");
                        }}
                        className={`rounded-md px-2.5 py-1 font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          selectedSeason === sv
                            ? "bg-white text-[#09090B] font-semibold"
                            : "text-[#8E8E99] hover:text-white"
                        }`}
                      >
                        {lbl} ({cnt})
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Inline Opponent / Team / Player / Match Search */}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                    <input
                      type="text"
                      value={matchSearch}
                      onChange={(e) => setMatchSearch(e.target.value)}
                      placeholder={
                        isTr
                          ? "Rakip, oyuncu veya maç ara (C9 vs LYON)..."
                          : "Filter opponent, player or match..."
                      }
                      className="w-56 sm:w-64 rounded-lg border border-white/10 bg-black/45 pl-8 pr-2.5 py-1 text-[12px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </div>

                  {/* Patch Dropdown */}
                  <select
                    aria-label={t(locale, "film_filter_patch")}
                    value={selectedPatch}
                    onChange={(e) => setSelectedPatch(e.target.value)}
                    className="rounded-lg border border-white/10 bg-black/45 px-2.5 py-1 text-[11.5px] text-[#E4E4E7] tabular-nums focus:border-[#3B82F6] focus:outline-none"
                  >
                    <option value="ALL">{t(locale, "film_filter_patch")}</option>
                    {availablePatches.map((pch) => (
                      <option key={pch} value={pch}>
                        v{pch}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2: Prominent Clickable Tournament Chips (with game counts & exact WR!) */}
              {availableEvents.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setSelectedEvent("ALL")}
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium tabular-nums cursor-pointer transition-colors ${
                      selectedEvent === "ALL"
                        ? "bg-[#3B82F6]/20 text-[#93C5FD] ring-1 ring-inset ring-[#3B82F6]/45 font-semibold"
                        : "bg-white/[0.04] text-[#A1A1AA] hover:bg-white/[0.08] hover:text-white"
                    }`}
                  >
                    {t(locale, "film_filter_tournament")} (
                    {selectedSeason === "all"
                      ? seasonCounts.all
                      : selectedSeason === "2026"
                        ? seasonCounts["2026"]
                        : seasonCounts["2025"]}
                    )
                  </button>
                  {availableEvents.slice(0, 12).map((ev) => {
                    const active = selectedEvent === ev.event;
                    const showWr = Boolean(query.teamId || query.playerId || query.playerName || query.champion || query.coachName);
                    return (
                      <button
                        key={ev.event}
                        type="button"
                        onClick={() => setSelectedEvent(active ? "ALL" : ev.event)}
                        className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium tabular-nums cursor-pointer transition-colors ${
                          active
                            ? "bg-[#3B82F6]/20 text-[#93C5FD] ring-1 ring-inset ring-[#3B82F6]/45 font-semibold"
                            : "bg-white/[0.035] text-[#D4D4D8] hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        <span>{ev.event}</span>
                        <span className="ml-1.5 text-[10.5px] text-[#8E8E99]">
                          {ev.games}g
                          {showWr && ev.games >= 2 ? ` · ${Math.round(ev.wr * 100)}%` : ""}
                        </span>
                      </button>
                    );
                  })}
                  {availableEvents.length > 12 && (
                    <select
                      aria-label={t(locale, "film_filter_tournament")}
                      value={selectedEvent}
                      onChange={(e) => setSelectedEvent(e.target.value)}
                      className="rounded-lg border border-white/10 bg-black/45 px-2 py-1 text-[11px] text-[#D4D4D8] focus:border-[#3B82F6] focus:outline-none"
                    >
                      <option value="ALL">+{availableEvents.length - 12} {isTr ? "daha..." : "more..."}</option>
                      {availableEvents.map((ev) => (
                        <option key={ev.event} value={ev.event}>
                          {ev.event} ({ev.games}g)
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Row 3: Compact Tactical Slice Controls (Side, Order, Blind/Counter, Outcome, Role) */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#71717A]">
                  <Filter className="h-3 w-3" />
                  {isTr ? "Dilim:" : "Slice:"}
                </span>

                {/* Side Filter */}
                <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px]">
                  {(
                    [
                      ["all", isTr ? "Tümü" : "All"],
                      ["blue", isTr ? "Mavi" : "Blue"],
                      ["red", isTr ? "Kırmızı" : "Red"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSelectedSide(val)}
                      className={`rounded-md px-2 py-0.5 cursor-pointer ${
                        selectedSide === val
                          ? val === "blue"
                            ? "bg-[#3B82F6]/22 font-semibold text-[#93C5FD]"
                            : val === "red"
                              ? "bg-[#EF4444]/22 font-semibold text-[#FCA5A5]"
                              : "bg-white/12 font-semibold text-white"
                          : "text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Pick Order Filter */}
                <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px]">
                  {(
                    [
                      ["all", isTr ? "Sıra" : "Order"],
                      ["fp", "FP"],
                      ["sp", "SP"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSelectedOrder(val)}
                      className={`rounded-md px-2 py-0.5 cursor-pointer ${
                        selectedOrder === val
                          ? "bg-white/14 font-semibold text-white"
                          : "text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Blind vs Counter Pick Context Filter */}
                {(query.champion || query.playerId || query.playerName) && (
                  <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px]">
                    {(
                      [
                        ["all", isTr ? "Kör/Counter" : "Blind/Ctr"],
                        ["blind", isTr ? "Kör Seçim" : "Blind"],
                        ["counter", "Counter"],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setSelectedPickContext(val)}
                        className={`rounded-md px-2 py-0.5 cursor-pointer ${
                          selectedPickContext === val
                            ? "bg-[#3B82F6]/22 font-semibold text-[#93C5FD]"
                            : "text-[#8E8E99] hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}

                {/* Outcome Filter */}
                <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px]">
                  {(
                    [
                      ["all", "W/L"],
                      ["win", "W"],
                      ["loss", "L"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSelectedOutcome(val)}
                      className={`rounded-md px-2 py-0.5 cursor-pointer ${
                        selectedOutcome === val
                          ? val === "win"
                            ? "bg-[#10B981]/20 font-semibold text-[#34D399]"
                            : val === "loss"
                              ? "bg-[#EF4444]/20 font-semibold text-[#F87171]"
                              : "bg-white/12 font-semibold text-white"
                          : "text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Role Filter (Flex Picks!) */}
                <div className="inline-flex rounded-lg bg-black/45 p-0.5 text-[11px]">
                  {(["all", ...ROLES] as const).map((rl) => (
                    <button
                      key={rl}
                      type="button"
                      onClick={() => setSelectedRole(rl)}
                      className={`rounded-md px-1.5 py-0.5 cursor-pointer ${
                        selectedRole === rl
                          ? "bg-white/14 font-semibold text-white"
                          : "text-[#8E8E99] hover:text-white"
                      }`}
                    >
                      {rl === "all" ? (isTr ? "Rol" : "Role") : roleLabel(rl, locale)}
                    </button>
                  ))}
                </div>

                {vsChampFilter !== "ALL" && (
                  <button
                    type="button"
                    onClick={() => setVsChampFilter("ALL")}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#3B82F6]/18 px-2.5 py-1 text-[11px] font-semibold text-[#93C5FD] cursor-pointer"
                  >
                    vs {vsChampFilter} ×
                  </button>
                )}
              </div>
            </div>

            {/* Live Recomputed Filtered KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono tabular-nums">
              <div className="luxury-card rounded-xl p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "win_rate")}</div>
                <div
                  className={`mt-0.5 text-[19px] font-bold ${
                    summary.wr >= 0.55 ? "text-[#34D399]" : summary.wr < 0.45 && summary.games > 0 ? "text-[#FB7185]" : "text-[#7DD3FC]"
                  }`}
                >
                  {summary.games > 0 ? `${Math.round(summary.wr * 100)}%` : "—"}
                </div>
                <div className="text-[9.5px] text-[#71717A]">
                  {summary.wins}W–{summary.games - summary.wins}L · B:{summary.blueWins}/{summary.blueGames} R:{summary.redWins}/{summary.redGames}
                </div>
              </div>

              <div className="luxury-card rounded-xl p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">KDA</div>
                <div className="mt-0.5 text-[19px] font-bold text-[#7DD3FC]">
                  {summary.games > 0 && (query.champion || query.playerId || query.playerName)
                    ? summary.kda.toFixed(2)
                    : "—"}
                </div>
                <div className="text-[9.5px] text-[#71717A]">
                  {summary.games > 0 && (query.champion || query.playerId || query.playerName)
                    ? `${summary.avgKills} / ${summary.avgDeaths} / ${summary.avgAssists}`
                    : isTr
                      ? "Şampiyon/oyuncu seç"
                      : "Select champ/player"}
                </div>
              </div>

              <div className="luxury-card rounded-xl p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "metric_gd14")}</div>
                <div
                  className={`mt-0.5 text-[19px] font-bold ${
                    (summary.avgGd14 ?? 0) >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                  }`}
                >
                  {summary.avgGd14 !== null
                    ? `${summary.avgGd14 >= 0 ? "+" : ""}${summary.avgGd14}g`
                    : "—"}
                </div>
                <div className="text-[9.5px] text-[#71717A]">±0s GRID sync</div>
              </div>

              <div className="luxury-card rounded-xl p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "metric_csm")}</div>
                <div className="mt-0.5 text-[19px] font-bold text-[#F6F5F1]">
                  {summary.games > 0 && (query.champion || query.playerId || query.playerName)
                    ? summary.avgCsm.toFixed(1)
                    : "—"}
                </div>
                <div className="text-[9.5px] text-[#71717A]">CS / min</div>
              </div>

              <div className="luxury-card rounded-xl p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">{t(locale, "metric_ctrl_wards")}</div>
                <div className="mt-0.5 text-[19px] font-bold text-[#7DD3FC]">
                  {summary.games > 0 && (query.champion || query.playerId || query.playerName)
                    ? summary.avgControlWards.toFixed(1)
                    : "—"}
                </div>
                <div
                  title={isTr ? "Dakika başına görüş skoru" : "Average Vision Score per Minute"}
                  className="text-[9.5px] text-[#71717A] cursor-help"
                >
                  {isTr ? "Görüş/dk" : "Vision/m"} {summary.avgVisionPerMin.toFixed(2)}
                </div>
              </div>

              <div className="luxury-card rounded-xl p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">
                  {isTr ? "Draft Önceliği" : "Draft Priority"}
                </div>
                <div className="mt-0.5 text-[17px] font-bold text-[#E4E4E7]">
                  P1:{summary.p1BlindGames} / P2:{summary.p2CounterGames}
                </div>
                <div
                  title={isTr ? "7. tur — draftın ilk seçimi (FP1)" : "Turn 7 — First Pick of the draft (FP1)"}
                  className="text-[9.5px] text-[#38BDF8] cursor-help"
                >
                  {isTr ? "1. Seçim:" : "1st Pick:"} {summary.fp1Games}×
                </div>
              </div>
            </div>

            {/* Lane Matchup Breakdown & Ally Co-Picks (when inspecting a champion or player) */}
            {(summary.laneMatchups.length > 0 || summary.allyPartners.length > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bento-card rounded-[26px] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[#38BDF8]">
                      <Swords className="h-3.5 w-3.5" />
                      {t(locale, "film_lane_matchups")}
                    </span>
                    <span className="font-mono text-[10px] text-[#71717A]">
                      {summary.laneMatchups.length} {isTr ? "rakip şampiyon" : "lane opponents"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {summary.laneMatchups.slice(0, 8).map((mu) => {
                      const active = vsChampFilter === mu.oppChampion;
                      return (
                        <button
                          key={mu.oppChampion}
                          type="button"
                          onClick={() =>
                            setVsChampFilter(active ? "ALL" : mu.oppChampion)
                          }
                          className={`tactical-btn flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left cursor-pointer ${
                            active
                              ? "border-[#38BDF8]/65 bg-[#38BDF8]/15"
                              : "border-white/[0.07] bg-[#111117] hover:border-white/20"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <ChampAvatar
                              name={mu.oppChampion}
                              ddKey={model.champions[mu.oppChampion]?.dd_key}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[12px] font-medium text-[#F6F5F1]">
                                vs {mu.oppChampion}
                              </div>
                              <div className="font-mono text-[9.5px] text-[#8E8E99]">
                                {mu.wins}W–{mu.games - mu.wins}L · KDA {mu.avgKda}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono text-[10.5px] tabular-nums">
                            <div className={mu.wr >= 0.55 ? "text-[#34D399] font-semibold" : mu.wr < 0.45 ? "text-[#FB7185]" : "text-[#7DD3FC]"}>
                              {Math.round(mu.wr * 100)}%
                            </div>
                            {mu.avgGd14 !== null && (
                              <div className={mu.avgGd14 >= 0 ? "text-[9.5px] text-[#34D399]" : "text-[9.5px] text-[#FB7185]"}>
                                {mu.avgGd14 >= 0 ? "+" : ""}
                                {mu.avgGd14}g
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-5 bento-card rounded-[26px] p-4 space-y-2.5">
                  <div className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[#7DD3FC]">
                    <Sparkles className="h-3.5 w-3.5" />
                    {t(locale, "film_ally_synergies")}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {summary.allyPartners.slice(0, 6).map((al) => (
                      <button
                        key={al.allyChampion}
                        type="button"
                        onClick={() =>
                          onUpdateQuery({
                            ...query,
                            champion: al.allyChampion,
                            playerId: undefined,
                            playerName: undefined,
                            role: al.role,
                          })
                        }
                        className="tactical-btn flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#111117] px-2.5 py-2 text-left hover:border-[#38BDF8]/45 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChampAvatar
                            name={al.allyChampion}
                            ddKey={model.champions[al.allyChampion]?.dd_key}
                            size="xs"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[12px] font-medium text-[#F6F5F1]">
                              + {al.allyChampion}
                            </div>
                            <div className="font-mono text-[9.5px] text-[#8E8E99]">
                              {roleLabel(al.role, locale)} · {al.wins}–{al.games - al.wins}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono text-[10.5px] font-semibold text-[#7DD3FC]">
                          {Math.round(al.wr * 100)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Official Pro Match Cards List */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-[17px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                  {t(locale, "film_match_list_heading")} ({filteredRows.length})
                </h3>
                <span className="font-mono text-[10px] text-[#8E8E99]">
                  {isTr
                    ? "Tam 20 turluk draft sırası, banlar & 5v5 skor tablosu için herhangi bir maça tıkla"
                    : "Click any match to inspect full 20-turn draft order, bans & 5v5 box score"}
                </span>
              </div>

              {filteredRows.length === 0 ? (
                <div className="studio-surface rounded-2xl p-6 text-center space-y-3 text-[13px] text-[#A1A1AA]">
                  {/* Rich Public-Mode Tournament Aggregate Fallback (so Vercel never feels empty!) */}
                  {selectedEvent !== "ALL" &&
                    patchIntel?.tournaments.find((ev) => ev.event === selectedEvent) &&
                    (() => {
                      const evRec = patchIntel.tournaments.find((ev) => ev.event === selectedEvent)!;
                      return (
                        <div className="mx-auto max-w-xl rounded-xl bg-white/[0.04] p-4 text-left space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-[14.5px] font-bold text-white">{evRec.event}</div>
                              <div className="text-[11.5px] text-[#8E8E99] tabular-nums">
                                {evRec.region} · {evRec.games}g · {evRec.teams_n} {isTr ? "takım" : "teams"} ·{" "}
                                Blue {Math.round(evRec.blue_wr * 100)}% · Red+FP {Math.round(evRec.red_fp_share * 100)}%
                              </div>
                            </div>
                            {onOpenPatchIntel && (
                              <button
                                type="button"
                                onClick={() => onOpenPatchIntel({ mode: "tournament", tournament: evRec.event })}
                                className="tactical-btn rounded-lg bg-white px-3 py-1.5 text-[11.5px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                              >
                                {isTr ? "Tam Turnuva Yama Özeti →" : "Full Tournament Meta Shift →"}
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#D4D4D8]">
                            <span className="text-[#8E8E99]">{isTr ? "En Çok Seçilenler:" : "Top Picks:"}</span>
                            {evRec.top_picks.slice(0, 5).map((tp) => (
                              <span key={tp.champion} className="rounded-md bg-white/[0.06] px-2 py-0.5 tabular-nums">
                                {tp.champion} {Math.round(tp.rate * 100)}%
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                  {/* Rich Public-Mode Player/Team Champion Aggregate Fallback */}
                  {filmMode === "showcase_only" && fallbackTeamDossier?.pool && query.champion && (
                    (() => {
                      const agg = fallbackTeamDossier.pool.find(
                        (x) =>
                          x.champion === query.champion &&
                          (!query.playerName ||
                            !x.playerName ||
                            x.playerName.toLowerCase() === query.playerName.toLowerCase())
                      );
                      if (!agg) return null;
                      return (
                        <div className="mx-auto max-w-lg rounded-xl bg-[#3B82F6]/10 border border-[#3B82F6]/25 px-4 py-3.5 text-left space-y-1.5">
                          <div className="text-[13px] font-semibold text-white tabular-nums">
                            {fallbackTeamDossier.teamName}
                            {agg.playerName ? ` · ${agg.playerName}` : ""} · {agg.champion}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] text-[#BFDBFE] tabular-nums">
                            <span>
                              {agg.wins}W–{agg.games - agg.wins}L ({Math.round(agg.raw_wr * 100)}% WR)
                            </span>
                            {agg.avg_gd14 !== null && (
                              <span>
                                GD@14 {agg.avg_gd14 >= 0 ? "+" : ""}
                                {agg.avg_gd14}g
                              </span>
                            )}
                            {agg.avg_kda ? <span>KDA {agg.avg_kda.toFixed(2)}</span> : null}
                          </div>
                        </div>
                      );
                    })()
                  )}

                  {/* Global Champion Pro Meta Summary Fallback */}
                  {filmMode === "showcase_only" && query.champion && model.champions[query.champion] && (
                    (() => {
                      const cm = model.champions[query.champion];
                      return (
                        <div className="mx-auto max-w-lg rounded-xl bg-white/[0.03] px-4 py-3 text-[12px] text-[#D4D4D8] tabular-nums">
                          <strong>{cm.name}</strong> ({isTr ? "1.697" : "1,697"} GRID): {cm.pro_picks}{" "}
                          {isTr ? "pro seçim" : "pro picks"} · {Math.round(cm.patch_presence * 100)}%{" "}
                          {isTr ? "yama varlığı" : "patch presence"}
                          {cm.avg_pick_slot != null ? ` · Avg Slot #${cm.avg_pick_slot.toFixed(1)}` : ""}
                          {cm.blind_wr != null ? ` · Blind WR ${Math.round(cm.blind_wr * 100)}%` : ""}
                        </div>
                      );
                    })()
                  )}

                  <div className="text-[12px] text-[#8E8E99] max-w-lg mx-auto leading-relaxed">
                    {filmMode === "showcase_only"
                      ? isTr
                        ? `GRID hackathon lisansı gereği genel web vitrininde ${matches.length} Cloud9 Kia 2026 Bo5 maç tekrarı gömülüdür; yukarıdaki istatistikler 1.697 resmi maçın tamamından hesaplanmıştır.`
                        : `Per GRID licensing, the public web showcase embeds ${matches.length} Cloud9 Kia 2026 Bo5 match replays while all aggregate stats above cover the full 1,697-game corpus.`
                      : isTr
                        ? "Bu filtre kombinasyonunda bireysel maç kaydı bulunamadı."
                        : "No individual match replays found for this filter slice."}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredRows.slice(0, 60).map((row) => {
                    const m = row.match;
                    const fp = row.focalPlayer;
                    const opp = row.laneOpponent;
                    const durMin = Math.max(10, m.durationSec / 60);

                    return (
                      <button
                        key={`${m.gameId}-${row.sideIdx}`}
                        type="button"
                        onClick={() => setSelectedMatch(m)}
                        className="tactical-btn luxury-card group w-full rounded-xl p-3.5 text-left hover:border-[#38BDF8]/55 cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          {/* Left: W/L + Tournament + Matchup */}
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-[12px] font-bold ${
                                row.won
                                  ? "border border-[#10B981]/40 bg-[#10B981]/18 text-[#34D399]"
                                  : "border border-[#E5485E]/35 bg-[#E5485E]/15 text-[#FB7185]"
                              }`}
                            >
                              {row.won ? "W" : "L"}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[13.5px] text-[#F6F5F1]">
                                  {row.ourTeamName} vs {row.oppTeamName}
                                </span>
                                <span className="rounded bg-[#38BDF8]/12 px-1.5 py-0.5 font-mono text-[9.5px] text-[#7DD3FC]">
                                  {m.event}
                                </span>
                                <SideBadge side={row.ourSide} locale={locale} />
                                <OrderBadge isFp={row.ourIsFp} />
                                {fp && fp.pickSeq > 0 && (
                                  <span className="rounded border border-white/12 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] text-[#E4E4E7]">
                                    #{fp.pickSeq} {pickSeqToBadge(fp.pickSeq)}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#8E8E99]">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="h-3 w-3 opacity-65" />
                                  {m.date}
                                </span>
                                <span>v{m.patch}</span>
                                <span>G{m.gameNumber}</span>
                                <span>{fmtDur(m.durationSec)}</span>
                                <span>
                                  {isTr ? "Koç:" : "Coach:"} {row.ourCoach}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Middle: Player KDA / CS / GD@14 + Lane Opponent */}
                          <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                            {fp && (
                              <div className="flex items-center gap-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                                <ChampAvatar
                                  name={fp.champion}
                                  ddKey={model.champions[fp.champion]?.dd_key}
                                  size="xs"
                                />
                                <div>
                                  <div className="text-[12px] font-semibold text-[#F6F5F1]">
                                    {fp.playerName}:{" "}
                                    <span className="text-[#7DD3FC]">
                                      {fp.kills}/{fp.deaths}/{fp.assists}
                                    </span>
                                  </div>
                                  <div className="text-[9.5px] text-[#8E8E99]">
                                    CS {fp.cs} ({(fp.cs / durMin).toFixed(1)}/m) · CW {fp.controlWards} · V{" "}
                                    {fp.visionScore.toFixed(0)}
                                    {fp.gd14 !== null && (
                                      <span
                                        className={`ml-1.5 font-semibold ${
                                          fp.gd14 >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                                        }`}
                                      >
                                        {fp.gd14 >= 0 ? "+" : ""}
                                        {fp.gd14}g @14
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}

                            {opp && opp.champion && (
                              <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.035] px-2.5 py-1.5">
                                <span className="text-[9.5px] text-[#71717A]">vs</span>
                                <ChampAvatar
                                  name={opp.champion}
                                  ddKey={model.champions[opp.champion]?.dd_key}
                                  size="xs"
                                />
                                <div className="text-[10.5px]">
                                  <div className="text-[#E4E4E7] font-medium">{opp.champion}</div>
                                  <div className="text-[9px] text-[#71717A]">{opp.playerName}</div>
                                </div>
                              </div>
                            )}

                            <span className="inline-flex items-center gap-1 rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#7DD3FC] group-hover:bg-[#38BDF8]/22">
                              {t(locale, "film_open_match_screen")}
                              <ChevronRight className="h-3.5 w-3.5" />
                            </span>
                          </div>
                        </div>

                        {/* Compact Bans Preview Strip */}
                        {(row.ourBans.length > 0 || row.oppBans.length > 0) && (
                          <div className="mt-2 pt-2 border-t border-white/[0.05] flex flex-wrap items-center justify-between gap-2 font-mono text-[9.5px] text-[#71717A]">
                            <span className="truncate">
                              <strong className="text-[#A1A1AA]">{row.ourTeamName} Bans:</strong>{" "}
                              {row.ourBans.join(", ") || "—"}
                            </span>
                            <span className="truncate">
                              <strong className="text-[#A1A1AA]">{row.oppTeamName} Bans:</strong>{" "}
                              {row.oppBans.join(", ") || "—"}
                            </span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
