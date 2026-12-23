"use client";

import React, { memo, useMemo, useState } from "react";
import {
  ArrowRight,
  Ban,
  Check,
  ClipboardCopy,
  Film,
  Flame,
  Layers,
  Radar,
  RotateCcw,
  Shield,
  Sparkles,
  Swords,
  Tag,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { TeamCrest } from "./TacticalPrimitives";
import {
  buildMatchupPoolMatrix,
  formatPoolMatrixMarkdown,
  poolOverrideKey,
  type CoachTierOverride,
  type PoolMatrixChampItem,
  type PoolTierOverrideMap,
  type ScrimIntelEntry,
} from "@/lib/pro-coach";
import { fmtWL, roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  FilmRoomQuery,
  Locale,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

interface MatchupPoolMatrixViewProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  scrimIntel: ScrimIntelEntry[];
  poolOverrides: PoolTierOverrideMap;
  onSetPoolOverride: (teamId: string, role: Role, champion: string, tag: CoachTierOverride | null) => void;
  onClearMatchupOverrides: (teamIds: string[]) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  onNavigateDraft: () => void;
  model: DraftModelBundle;
  locale: Locale;
}

type MatrixFilter = "all" | "contested" | "flex" | "blind" | "tagged";

function badgeMeta(
  item: PoolMatrixChampItem,
  isTr: boolean
): { label: string; cls: string; isOverride: boolean } {
  if (item.coachOverride) {
    switch (item.coachOverride) {
      case "ban":
        return {
          label: isTr ? "KOÇ: BAN" : "COACH: BAN",
          cls: "border-[#F43F5E]/60 bg-[#F43F5E]/25 text-[#FECDD3]",
          isOverride: true,
        };
      case "S":
        return {
          label: isTr ? "KOÇ: S-PRIO" : "COACH: S",
          cls: "border-[#F59E0B]/60 bg-[#F59E0B]/25 text-[#FEF3C7]",
          isOverride: true,
        };
      case "A":
        return {
          label: isTr ? "KOÇ: A-KONFOR" : "COACH: A",
          cls: "border-[#38BDF8]/60 bg-[#38BDF8]/25 text-[#E0F2FE]",
          isOverride: true,
        };
      case "pocket":
        return {
          label: isTr ? "KOÇ: POCKET" : "COACH: POCKET",
          cls: "border-[#A78BFA]/60 bg-[#A78BFA]/25 text-[#EDE9FE]",
          isOverride: true,
        };
    }
  }
  if (item.scrimAlert) {
    return {
      label: item.scrimAlert.threat === "must_ban" ? "SCRIM BAN" : "SCRIM",
      cls: "border-[#A78BFA]/50 bg-[#A78BFA]/20 text-[#EDE9FE]",
      isOverride: false,
    };
  }
  switch (item.autoBadge) {
    case "ban":
      return {
        label: isTr ? "HEDEF BAN" : "TARGET BAN",
        cls: "border-[#F43F5E]/40 bg-[#F43F5E]/16 text-[#FDA4AF]",
        isOverride: false,
      };
    case "priority":
      return {
        label: isTr ? "S · ÖNCELİK" : "S · PRIO",
        cls: "border-[#F59E0B]/40 bg-[#F59E0B]/16 text-[#FDE68A]",
        isOverride: false,
      };
    case "flex":
      return {
        label: "FLEX",
        cls: "border-[#A78BFA]/35 bg-[#A78BFA]/15 text-[#DDD6FE]",
        isOverride: false,
      };
    case "blind":
      return {
        label: isTr ? "KÖR SEÇİM" : "BLIND",
        cls: "border-[#38BDF8]/35 bg-[#38BDF8]/14 text-[#BAE6FD]",
        isOverride: false,
      };
    case "pocket":
      return {
        label: "POCKET",
        cls: "border-[#10B981]/35 bg-[#10B981]/14 text-[#A7F3D0]",
        isOverride: false,
      };
    default:
      return {
        label: isTr ? "KONFOR" : "COMFORT",
        cls: "border-white/12 bg-white/[0.06] text-[#CBD5E1]",
        isOverride: false,
      };
  }
}

/**
 * Single-Screen 5-Lane Champion Pool & Tier Matrix (V7.0 Phase 1).
 * Replaces the #1 tab of pro-coach Google Sheets: Our Starter vs Opp Starter per lane
 * with auto-classified GRID tactical tags + 1-click local Coach Tier Overrides (`S / A / Pocket / Ban`).
 */
export const MatchupPoolMatrixView = memo(function MatchupPoolMatrixView({
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  scrimIntel,
  poolOverrides,
  onSetPoolOverride,
  onClearMatchupOverrides,
  onOpenFilmRoom,
  onNavigateDraft,
  model,
  locale,
}: MatchupPoolMatrixViewProps) {
  const isTr = locale === "tr";
  const [filter, setFilter] = useState<MatrixFilter>("all");
  const [editingKey, setEditingKey] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      buildMatchupPoolMatrix({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        model,
        overrides: poolOverrides,
        scrimIntel,
        maxPerSide: 8,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, model, poolOverrides, scrimIntel]
  );

  const customCount = useMemo(() => {
    const prefixes = [`${ourTeam.team_id}:`, `${oppTeam.team_id}:`];
    return Object.keys(poolOverrides).filter((k) =>
      prefixes.some((p) => k.startsWith(p))
    ).length;
  }, [poolOverrides, ourTeam.team_id, oppTeam.team_id]);

  const totalContested = useMemo(
    () => rows.reduce((acc, r) => acc + r.contestedChamps.length, 0),
    [rows]
  );

  const taggedCount = useMemo(
    () =>
      rows.reduce(
        (acc, r) =>
          acc +
          r.ourChamps.filter((c) => Boolean(c.coachOverride || c.scrimAlert)).length +
          r.oppChamps.filter((c) => Boolean(c.coachOverride || c.scrimAlert)).length,
        0
      ),
    [rows]
  );

  const matchesFilter = (item: PoolMatrixChampItem): boolean => {
    switch (filter) {
      case "contested":
        return item.contested;
      case "flex":
        return item.isFlex;
      case "blind":
        return item.isBlindSafe;
      case "tagged":
        return Boolean(item.coachOverride || item.scrimAlert);
      default:
        return true;
    }
  };

  const handleCopyPoolSheet = () => {
    const md = formatPoolMatrixMarkdown({ ourTeam, oppTeam, rows, locale });
    if (!navigator.clipboard?.writeText) {
      toast.error(
        isTr
          ? "Pano erişimi bu tarayıcıda desteklenmiyor."
          : "Clipboard access is unavailable in this browser."
      );
      return;
    }
    navigator.clipboard
      .writeText(md)
      .then(() =>
        toast.success(
          isTr
            ? "5 koridor Havuz & Tier panosu panoya kopyalandı."
            : "5-lane Champion Pool & Tier sheet copied."
        )
      )
      .catch(() =>
        toast.error(isTr ? "Pano erişimi engellendi." : "Clipboard access blocked.")
      );
  };

  const renderChampCard = (
    teamId: string,
    teamName: string,
    playerName: string,
    role: Role,
    side: "our" | "opp",
    item: PoolMatrixChampItem
  ) => {
    const key = poolOverrideKey(teamId, role, item.champion);
    const editId = `${side}:${key}`;
    const isEditing = editingKey === editId;
    const badge = badgeMeta(item, isTr);
    const gd = item.avgGd14;

    return (
      <div
        key={editId}
        className={`rounded-xl border transition-colors ${
          isEditing
            ? "border-[#38BDF8]/65 bg-[#0C172B] shadow-[0_0_20px_-8px_rgba(56,189,248,0.6)]"
            : item.contested
              ? "border-amber-400/35 bg-amber-500/[0.05] hover:border-amber-400/60"
              : side === "our"
                ? "border-white/[0.08] bg-white/[0.028] hover:border-[#38BDF8]/40 hover:bg-white/[0.05]"
                : "border-white/[0.08] bg-white/[0.028] hover:border-[#F43F5E]/40 hover:bg-white/[0.05]"
        }`}
      >
        <button
          type="button"
          aria-expanded={isEditing}
          onClick={() => setEditingKey((cur) => (cur === editId ? null : editId))}
          className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <ChampAvatar
              name={item.champion}
              ddKey={model.champions[item.champion]?.dd_key}
              size="xs"
              className="!h-7 !w-7 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate text-[12px] font-semibold text-white">
                  {item.champion}
                </span>
                {item.hotStreak && (
                  <Flame
                    className="h-3 w-3 shrink-0 text-amber-300"
                    aria-label={t(locale, "hot_form")}
                  />
                )}
                {item.contested && (
                  <span
                    title={isTr ? "İki oyuncu da oynuyor (Ortak Çekişmeli)" : "Played by both laners (Contested)"}
                    className="rounded bg-amber-500/22 px-1 py-0.2 font-mono text-[8.5px] font-bold text-amber-200 shrink-0"
                  >
                    2×
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#94A3B8] tabular-nums">
                {item.games > 0 ? (
                  <>
                    <span
                      className={
                        item.wrPct >= 60
                          ? "text-[#34D399] font-semibold"
                          : item.wrPct < 45
                            ? "text-[#FDA4AF]"
                            : "text-[#CBD5E1]"
                      }
                    >
                      {fmtWL(item.wins, item.games - item.wins, locale)} (
                      {isTr ? `%${item.wrPct}` : `${item.wrPct}%`})
                    </span>
                    {gd !== null && Math.abs(gd) >= 120 && (
                      <span className={gd >= 0 ? "text-[#7DD3FC]" : "text-[#FB7185]"}>
                        {gd >= 0 ? "+" : ""}
                        {gd}g
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-[#C4B5FD]">
                    {isTr ? "Scrim Kaydı" : "Scrim Read"}
                  </span>
                )}
              </div>
            </div>
          </div>

          <span
            className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-tight ${badge.cls}`}
          >
            {badge.label}
          </span>
        </button>

        {/* Inline 1-Click Coach Tier Override Strip */}
        {isEditing && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/[0.08] bg-black/40 px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["S", "S"],
                  ["A", "A"],
                  ["pocket", "Pocket"],
                  ["ban", "Ban"],
                ] as const
              ).map(([tagVal, lbl]) => {
                const active = item.coachOverride === tagVal;
                return (
                  <button
                    key={tagVal}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      onSetPoolOverride(teamId, role, item.champion, active ? null : tagVal);
                      setEditingKey(null);
                    }}
                    className={`tactical-btn inline-flex items-center gap-0.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold cursor-pointer ${
                      active
                        ? "border-white bg-white text-[#05070B]"
                        : "border-white/15 bg-white/[0.06] text-[#E2E8F0] hover:bg-white/[0.14]"
                    }`}
                  >
                    {active && <Check className="h-2.5 w-2.5" />}
                    <span>{lbl}</span>
                  </button>
                );
              })}
              {item.coachOverride && (
                <button
                  type="button"
                  onClick={() => {
                    onSetPoolOverride(teamId, role, item.champion, null);
                    setEditingKey(null);
                  }}
                  className="rounded-md px-1.5 py-0.5 font-mono text-[10px] text-[#94A3B8] hover:text-white cursor-pointer"
                >
                  {isTr ? "Oto" : "Auto"}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onOpenFilmRoom({
                  champion: item.champion,
                  teamId,
                  teamName,
                  playerName,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-[#A78BFA]/35 bg-[#A78BFA]/15 px-2 py-0.5 text-[10px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/28 cursor-pointer"
            >
              <Film className="h-2.5 w-2.5" />
              <span>{isTr ? "Maçlar" : "Film"}</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls Card */}
      <section className="bento-card rounded-[26px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#7DD3FC]">
                <Layers className="h-3 w-3" />
                <span>{isTr ? "KOÇ ŞAMPİYON HAVUZU" : "COACH POOL SHEET"}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/12 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-amber-200">
                <Swords className="h-3 w-3" />
                <span>
                  {totalContested} {isTr ? "ortak çekişmeli" : "contested picks"}
                </span>
              </span>
              {customCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/35 bg-[#A78BFA]/15 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#DDD6FE]">
                  <Tag className="h-3 w-3" />
                  <span>
                    {customCount} {isTr ? "özel koç etiketi" : "custom tags"}
                  </span>
                </span>
              )}
            </div>
            <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-white">
              {t(locale, "pool_matrix_title")}
            </h1>
            <p className="text-[12.5px] text-[#94A3B8] max-w-[74ch]">
              {t(locale, "pool_matrix_sub")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {customCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearMatchupOverrides([ourTeam.team_id, oppTeam.team_id]);
                  setEditingKey(null);
                  toast.info(
                    isTr
                      ? "Bu eşleşmedeki özel koç etiketleri sıfırlandı."
                      : "Cleared custom coach tier tags for this matchup."
                  );
                }}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.11] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isTr ? "Etiketleri Sıfırla" : "Reset Tags"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyPoolSheet}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.11] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <ClipboardCopy className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{isTr ? "Panoyu Kopyala" : "Copy Sheet"}</span>
            </button>
            <button
              type="button"
              onClick={onNavigateDraft}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#F1F5F9] cursor-pointer"
            >
              <span>{isTr ? "Canlı Drafta Geç" : "Live Draft"}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Filter Strip + Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", isTr ? "Tüm Havuz" : "All Pools"],
                ["contested", isTr ? `Ortak Çekişmeli (${totalContested})` : `Contested (${totalContested})`],
                ["flex", isTr ? "Flex (2+ Rol)" : "Flex (2+ Roles)"],
                ["blind", isTr ? "Kör Seçime Güvenli" : "Blind-Safe"],
                ["tagged", isTr ? `Koç / Scrim (${taggedCount})` : `Coach / Scrim (${taggedCount})`],
              ] as const
            ).map(([id, lbl]) => {
              const active = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(id)}
                  className={`tactical-btn rounded-full border px-3 py-1 text-[11.5px] font-medium cursor-pointer ${
                    active
                      ? "border-white bg-white text-[#05070B] font-semibold shadow-sm"
                      : "border-white/[0.09] bg-white/[0.03] text-[#CBD5E1] hover:border-white/25 hover:text-white"
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>

          <div className="hidden xl:flex items-center gap-3 text-[11px] text-[#94A3B8]">
            <span className="inline-flex items-center gap-1">
              <Ban className="h-3 w-3 text-[#FB7185]" />
              {isTr ? "Hedef Ban" : "Target Ban"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3 text-[#FDE68A]" />
              {isTr ? "S · Öncelik" : "S · Priority"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Shield className="h-3 w-3 text-[#7DD3FC]" />
              {isTr ? "Kör Seçim" : "Blind-Safe"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Radar className="h-3 w-3 text-[#C4B5FD]" />
              {isTr ? "Flex / Scrim" : "Flex / Scrim"}
            </span>
          </div>
        </div>
      </section>

      {/* 5 Lane Rows: Our Starter (Left) vs Opp Starter (Right) */}
      <div className="space-y-3.5">
        {rows.map((row) => {
          const ourVisible = row.ourChamps.filter(matchesFilter);
          const oppVisible = row.oppChamps.filter(matchesFilter);
          const depthDelta = row.ourComfortCount - row.oppComfortCount;

          return (
            <section
              key={row.role}
              className="bento-card rounded-[24px] overflow-hidden"
            >
              {/* Lane Header */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.07] bg-white/[0.02] px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded-lg bg-[#38BDF8]/18 border border-[#38BDF8]/30 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#7DD3FC]">
                    {roleLabel(row.role, locale)}
                  </span>
                  <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                    <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
                    <span className="text-white">{row.ourPlayer.player_name}</span>
                    <span className="font-mono text-[11px] text-[#7DD3FC] tabular-nums">
                      ({row.ourComfortCount})
                    </span>
                    <span className="text-[#64748B] font-normal">vs</span>
                    <span className="text-white">{row.oppPlayer.player_name}</span>
                    <span className="font-mono text-[11px] text-[#FDA4AF] tabular-nums">
                      ({row.oppComfortCount})
                    </span>
                    <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {row.contestedChamps.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-amber-200/90 font-semibold">
                        {isTr ? "Çekişmeli:" : "Contested:"}
                      </span>
                      {row.contestedChamps.slice(0, 3).map((ch) => (
                        <span
                          key={ch}
                          className="rounded-md border border-amber-400/35 bg-amber-500/14 px-1.5 py-0.5 font-medium text-amber-100"
                        >
                          {ch}
                        </span>
                      ))}
                    </div>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${
                      depthDelta > 0
                        ? "bg-[#10B981]/15 text-[#6EE7B7]"
                        : depthDelta < 0
                          ? "bg-[#F43F5E]/15 text-[#FDA4AF]"
                          : "bg-white/[0.06] text-[#94A3B8]"
                    }`}
                  >
                    {isTr ? "3+m Havuz:" : "3+g Depth:"} {depthDelta > 0 ? `+${depthDelta}` : depthDelta}
                  </span>
                </div>
              </div>

              {/* Side-by-Side Pools */}
              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07]">
                {/* OUR STARTER POOL */}
                <div className="p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold uppercase tracking-wider text-[#7DD3FC]">
                      {ourTeam.team_name} · {row.ourPlayer.player_name}
                    </span>
                    <span className="font-mono text-[#94A3B8] tabular-nums">
                      {fmtWL(row.ourPlayer.wins, row.ourPlayer.games - row.ourPlayer.wins, locale)} ·{" "}
                      {row.ourPlayer.played_distinct} {isTr ? "şamp." : "unique"}
                    </span>
                  </div>
                  {ourVisible.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {ourVisible.map((item) =>
                        renderChampCard(
                          ourTeam.team_id,
                          ourTeam.team_name,
                          row.ourPlayer.player_name,
                          row.role,
                          "our",
                          item
                        )
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.05] bg-white/[0.015] px-3 py-4 text-center text-[11.5px] text-[#64748B]">
                      {isTr
                        ? "Bu filtreye uyan şampiyon yok."
                        : "No champions match this filter."}
                    </div>
                  )}
                </div>

                {/* OPP STARTER POOL */}
                <div className="p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold uppercase tracking-wider text-[#FDA4AF]">
                      {oppTeam.team_name} · {row.oppPlayer.player_name}
                    </span>
                    <span className="font-mono text-[#94A3B8] tabular-nums">
                      {fmtWL(row.oppPlayer.wins, row.oppPlayer.games - row.oppPlayer.wins, locale)} ·{" "}
                      {row.oppPlayer.played_distinct} {isTr ? "şamp." : "unique"}
                    </span>
                  </div>
                  {oppVisible.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {oppVisible.map((item) =>
                        renderChampCard(
                          oppTeam.team_id,
                          oppTeam.team_name,
                          row.oppPlayer.player_name,
                          row.role,
                          "opp",
                          item
                        )
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.05] bg-white/[0.015] px-3 py-4 text-center text-[11.5px] text-[#64748B]">
                      {isTr
                        ? "Bu filtreye uyan şampiyon yok."
                        : "No champions match this filter."}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
});
