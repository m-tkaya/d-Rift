"use client";

import React, { memo, useState } from "react";
import {
  ArrowLeftRight,
  ClipboardCopy,
  Clock,
  Crosshair,
  Flame,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Swords,
  X,
} from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { roleLabel, t } from "@/lib/i18n";
import {
  shortTeamLabel,
  type CompWinConditionRead,
  type FiveAxisCompAudit,
  type LaneMatchupRead,
} from "@/lib/pro-coach";
import type { DraftModelBundle, Locale, Role, TeamDossier } from "@/lib/types";

interface TacticalBoardReadProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  laneMatchups: LaneMatchupRead[];
  winCondition: CompWinConditionRead;
  fiveAxis?: FiveAxisCompAudit;
  onCopyDraftReview?: () => void;
  hasManualFlexOverrides: boolean;
  onResetFlexOverrides: () => void;
  onCycleFlexRole: (side: "our" | "opp", champion: string) => void;
  model: DraftModelBundle;
  locale: Locale;
}

function PipMeter({ value, max = 3, tone }: { value: number; max?: number; tone: "blue" | "rose" }) {
  const activeCls = tone === "blue" ? "bg-[#38BDF8]" : "bg-[#FB7185]";
  return (
    <span role="img" className="inline-flex items-center gap-0.5" aria-label={`${value}/${max}`}>
      {Array.from({ length: max }).map((_, idx) => (
        <span
          key={idx}
          className={`h-1.5 w-3 rounded-full ${idx < value ? activeCls : "bg-white/12"}`}
        />
      ))}
    </span>
  );
}

/**
 * Unified Pro-Coach Tactical Board Readout below the 3-column Live Draft stage:
 * 1) 1-Line Composition Win-Condition Clash Banner (who owns the late-game clock & how each comp wins),
 * 2) 1-Click 5-Lane 1v1 Matchup & Early Prio Strip (direct pro GD@14, player pool snap, 2:55/8:00 prio, & instant Flex swap).
 */
export const TacticalBoardRead = memo(function TacticalBoardRead({
  ourTeam,
  oppTeam,
  laneMatchups,
  winCondition,
  fiveAxis,
  onCopyDraftReview,
  hasManualFlexOverrides,
  onResetFlexOverrides,
  onCycleFlexRole,
  model,
  locale,
}: TacticalBoardReadProps) {
  const isTr = locale === "tr";
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);

  const anyPickLocked = laneMatchups.some((m) => m.ourChamp || m.oppChamp);
  if (!anyPickLocked) return null;

  const activeLane = selectedRole
    ? laneMatchups.find((m) => m.role === selectedRole) ?? null
    : null;

  const clockBadgeCls =
    winCondition.clockOwner === "ours"
      ? "border-[#10B981]/35 bg-[#10B981]/14 text-[#6EE7B7]"
      : winCondition.clockOwner === "opp"
        ? "border-amber-400/35 bg-amber-500/14 text-amber-200"
        : "border-white/15 bg-white/[0.06] text-[#CBD5E1]";

  const clockBadgeText =
    winCondition.clockOwner === "ours"
      ? isTr
        ? "Geç Oyun Saati Sende"
        : "Late Clock Yours"
      : winCondition.clockOwner === "opp"
        ? isTr
          ? "Erken Tempo Şart (<25dk)"
          : "Snowball Early (<25m)"
        : isTr
          ? "Eşit Zaman Eğrisi"
          : "Even Scaling Clock";

  return (
    <section
      id="tactical-board-read"
      aria-label={t(locale, "lane_strip_title")}
      className="scroll-mt-24 bento-card rounded-[24px] overflow-hidden"
    >
      {/* 1. COMPOSITION WIN-CONDITION CLASH STRIP */}
      <div className="border-b border-white/[0.07] bg-white/[0.018] px-4 py-3 sm:px-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-[#7DD3FC]">
              <Crosshair className="h-3 w-3" />
              <span>{t(locale, "win_con_label")}</span>
            </span>

            {winCondition.ready ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white">
                  <span className="text-[#7DD3FC]">{winCondition.ourIdentity.label}</span>
                  <span className="text-[#64748B] font-mono text-[10.5px]">
                    ({winCondition.ourIdentity.spikeWindow})
                  </span>
                  <span className="text-[#64748B]">vs</span>
                  <span className="text-[#FDA4AF]">{winCondition.oppIdentity.label}</span>
                  <span className="text-[#64748B] font-mono text-[10.5px]">
                    ({winCondition.oppIdentity.spikeWindow})
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${clockBadgeCls}`}
                >
                  <Clock className="h-3 w-3" />
                  <span>{clockBadgeText}</span>
                </span>
              </>
            ) : (
              <span className="text-[12px] text-[#94A3B8]">{winCondition.headline}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {winCondition.callouts.map((c) => (
              <span
                key={c.label}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                  c.tone === "positive"
                    ? "border-[#10B981]/30 bg-[#10B981]/12 text-[#6EE7B7]"
                    : c.tone === "warning"
                      ? "border-amber-400/35 bg-amber-500/14 text-amber-200"
                      : "border-white/12 bg-white/[0.05] text-[#CBD5E1]"
                }`}
              >
                {c.tone === "warning" ? (
                  <ShieldAlert className="h-3 w-3" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                <span>{c.label}</span>
              </span>
            ))}
            {hasManualFlexOverrides && (
              <button
                type="button"
                onClick={onResetFlexOverrides}
                className="tactical-btn inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t(locale, "flex_reset_btn")}</span>
              </button>
            )}
          </div>
        </div>

        {winCondition.ready && (
          <p className="text-[12.5px] leading-relaxed text-[#CBD5E1]">
            <strong className="text-white font-semibold">{winCondition.headline}</strong>
            {" — "}
            {winCondition.clashPlan}
          </p>
        )}

        {/* 1B. 5-AXIS PRO COMP AUDIT BAR (Lane Prio · Frontline · Engage · Range · Scaling) */}
        {fiveAxis && fiveAxis.ready && (
          <div className="pt-2 border-t border-white/[0.06] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold uppercase tracking-wide text-[#94A3B8]">
                  {t(locale, "five_axis_title")}
                </span>
                <span className="font-mono text-[#E2E8F0] tabular-nums">
                  {shortTeamLabel(ourTeam, oppTeam, isTr ? "Biz" : "Us")}{" "}
                  <strong className="text-[#7DD3FC]">{fiveAxis.ourAxesWon}</strong>–
                  <strong className="text-[#FDA4AF]">{fiveAxis.oppAxesWon}</strong>{" "}
                  {shortTeamLabel(oppTeam, ourTeam, isTr ? "Rakip" : "Opp")}
                </span>
                <span className="hidden md:inline text-[#64748B]">·</span>
                <span className="hidden md:inline text-[#94A3B8]">
                  {isTr ? "Zorluk:" : "Execution:"}{" "}
                  <strong className="text-[#E2E8F0]">{fiveAxis.executionDifficulty.oursLabel}</strong>
                </span>
              </div>
              {onCopyDraftReview && (
                <button
                  type="button"
                  onClick={onCopyDraftReview}
                  className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white cursor-pointer"
                >
                  <ClipboardCopy className="h-3 w-3 text-[#38BDF8]" />
                  <span>{t(locale, "draft_review_copy_btn")}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums">
              {fiveAxis.axes.map((ax) => (
                <div
                  key={ax.key}
                  className={`rounded-xl border px-2.5 py-1.5 space-y-1 ${
                    ax.winner === "ours"
                      ? "border-[#38BDF8]/30 bg-[#38BDF8]/[0.06]"
                      : ax.winner === "opp"
                        ? "border-[#F43F5E]/30 bg-[#F43F5E]/[0.06]"
                        : "border-white/[0.07] bg-black/25"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[10px]">
                    <span className="font-semibold text-[#94A3B8] truncate">{ax.label}</span>
                    <span className="font-mono font-bold text-[#E2E8F0] shrink-0">
                      <span className={ax.winner === "ours" ? "text-[#7DD3FC]" : ""}>
                        {ax.ourScore.toFixed(1)}
                      </span>
                      <span className="text-white/25 mx-0.5">/</span>
                      <span className={ax.winner === "opp" ? "text-[#FDA4AF]" : "text-[#94A3B8]"}>
                        {ax.oppScore.toFixed(1)}
                      </span>
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#38BDF8]"
                        style={{ width: `${Math.min(100, ax.ourScore * 10)}%` }}
                      />
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#FB7185]"
                        style={{ width: `${Math.min(100, ax.oppScore * 10)}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. 5-LANE 1v1 MATCHUP & PRIO STRIP */}
      <div className="px-4 py-3 sm:px-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#E2E8F0]">
            <Swords className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>{isTr ? "1v1 Koridor Eşleşmeleri (Canlı Tahta)" : "1v1 Lane Matchups (Live Board)"}</span>
          </span>
          <span>{t(locale, "lane_strip_hint")}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {laneMatchups.map((lane) => {
            const isSelected = selectedRole === lane.role;
            const hasPair = Boolean(lane.ourChamp && lane.oppChamp);
            const hasAny = Boolean(lane.ourChamp || lane.oppChamp);
            const badgeCls =
              lane.verdictTone === "our"
                ? "bg-[#10B981]/18 text-[#6EE7B7] border-[#10B981]/30"
                : lane.verdictTone === "opp"
                  ? "bg-[#F43F5E]/16 text-[#FDA4AF] border-[#F43F5E]/30"
                  : "bg-white/[0.06] text-[#CBD5E1] border-white/[0.1]";

            return (
              <button
                key={lane.role}
                type="button"
                disabled={!hasAny}
                onClick={() => setSelectedRole((prev) => (prev === lane.role ? null : lane.role))}
                aria-expanded={isSelected}
                className={`tactical-btn flex flex-col gap-1.5 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                  !hasAny
                    ? "border-white/[0.05] bg-white/[0.015] opacity-45 cursor-default"
                    : isSelected
                      ? "border-[#38BDF8]/65 bg-[#38BDF8]/12 shadow-[0_0_24px_-8px_rgba(56,189,248,0.45)] cursor-pointer"
                      : "border-white/[0.09] bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06] cursor-pointer"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    <span>{roleLabel(lane.role, locale)}</span>
                    {(lane.ourManualLock || lane.oppManualLock) && (
                      <span
                        title={isTr ? "Manuel Flex Kilidi" : "Manual Flex Override"}
                        className="rounded bg-[#A78BFA]/25 px-1 text-[9px] text-[#DDD6FE]"
                      >
                        FLEX
                      </span>
                    )}
                  </span>
                  {hasPair && (
                    <span
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tabular-nums ${badgeCls}`}
                    >
                      {lane.verdictBadge}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 border-t border-white/[0.06] pt-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#38BDF8]" aria-hidden="true" />
                    {lane.ourChamp ? (
                      <ChampAvatar
                        name={lane.ourChamp}
                        ddKey={model.champions[lane.ourChamp]?.dd_key}
                        size="xs"
                        className="!h-5 !w-5 shrink-0"
                      />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/[0.05] font-mono text-[9.5px] text-[#64748B]">
                        ?
                      </span>
                    )}
                    <span className="truncate text-[12px] font-semibold text-white">
                      {lane.ourChamp ?? "—"}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#FB7185]" aria-hidden="true" />
                    {lane.oppChamp ? (
                      <ChampAvatar
                        name={lane.oppChamp}
                        ddKey={model.champions[lane.oppChamp]?.dd_key}
                        size="xs"
                        className="!h-5 !w-5 shrink-0"
                      />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/[0.05] font-mono text-[9.5px] text-[#64748B]">
                        ?
                      </span>
                    )}
                    <span className="truncate text-[12px] font-semibold text-[#E2E8F0]">
                      {lane.oppChamp ?? "—"}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* 3. EXPANDED 1v1 LANE MATCHUP INSPECTOR PANEL */}
        {activeLane && (activeLane.ourChamp || activeLane.oppChamp) && (
          <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#070E1B]/95 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="rounded-md bg-[#38BDF8]/20 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-[#7DD3FC]">
                  {roleLabel(activeLane.role, locale)} 1v1
                </span>
                <span className="font-display text-[15px] font-bold text-white">
                  {activeLane.ourChamp ?? "?"} <span className="text-[#64748B] font-normal">vs</span>{" "}
                  {activeLane.oppChamp ?? "?"}
                </span>
                {activeLane.directPro && activeLane.directPro.games >= 1 && (
                  <span className="rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[10.5px] text-[#CBD5E1]">
                    {activeLane.directPro.games} {isTr ? "pro maç" : "pro games"}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedRole(null)}
                aria-label={isTr ? "Kapat" : "Close"}
                className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* OUR LANER */}
              <div className="rounded-xl border border-[#38BDF8]/20 bg-[#38BDF8]/[0.05] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {activeLane.ourChamp && (
                      <ChampAvatar
                        name={activeLane.ourChamp}
                        ddKey={model.champions[activeLane.ourChamp]?.dd_key}
                        size="sm"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase text-[#7DD3FC]">
                        {ourTeam.team_name} · {activeLane.ourPool?.playerName ?? roleLabel(activeLane.role, locale)}
                      </div>
                      <div className="truncate font-broadcast text-[20px] font-bold uppercase text-white leading-tight">
                        {activeLane.ourChamp ?? (isTr ? "Açık Slot" : "Open Slot")}
                      </div>
                    </div>
                  </div>
                  {activeLane.ourChamp && activeLane.ourFlex && (
                    <button
                      type="button"
                      onClick={() => onCycleFlexRole("our", activeLane.ourChamp!)}
                      className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2 py-1 text-[10.5px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/28 cursor-pointer shrink-0"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>Flex</span>
                    </button>
                  )}
                </div>

                {activeLane.ourPool && (
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#CBD5E1] tabular-nums">
                    <span>
                      {activeLane.ourPool.games > 0
                        ? isTr
                          ? `${activeLane.ourPool.wins}/${activeLane.ourPool.games}m (%${activeLane.ourPool.wrPct})`
                          : `${activeLane.ourPool.wins}/${activeLane.ourPool.games}g (${activeLane.ourPool.wrPct}% WR)`
                        : isTr
                          ? "Resmi maç kaydı yok (0m)"
                          : "0 pro games on roster"}
                    </span>
                    {activeLane.ourPool.avgGd14 !== null && (
                      <span
                        className={`font-mono font-semibold ${
                          activeLane.ourPool.avgGd14 >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"
                        }`}
                      >
                        GD@14 {activeLane.ourPool.avgGd14 >= 0 ? "+" : ""}
                        {Math.round(activeLane.ourPool.avgGd14)}g
                      </span>
                    )}
                    {activeLane.ourPool.hotStreak && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        <Flame className="h-2.5 w-2.5" />
                        {t(locale, "hot_form")}
                      </span>
                    )}
                  </div>
                )}

                {activeLane.ourChamp && (
                  <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[11px] text-[#94A3B8]">
                    <span className="inline-flex items-center gap-1.5">
                      <span>{isTr ? "Erken Prio" : "Early Prio"}</span>
                      <PipMeter value={activeLane.ourEarlyPrio} tone="blue" />
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span>{isTr ? "Geç Oyun" : "Scaling"}</span>
                      <PipMeter value={activeLane.ourScaling} tone="blue" />
                    </span>
                  </div>
                )}
              </div>

              {/* CENTER: DIRECT PRO H2H + OBJECTIVE PRIO */}
              <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3 flex flex-col justify-between gap-2">
                {activeLane.ourChamp && activeLane.oppChamp ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-[#94A3B8]">
                        {isTr ? "GRID Pro H2H" : "GRID Pro H2H"}
                      </span>
                      {activeLane.directPro && activeLane.directPro.games >= 1 ? (
                        <div className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                          {activeLane.directPro.avgGd14 !== null && (
                            <span
                              className={`font-bold ${
                                activeLane.directPro.avgGd14 >= 0
                                  ? "text-[#34D399]"
                                  : "text-[#FDA4AF]"
                              }`}
                            >
                              {activeLane.directPro.avgGd14 >= 0 ? "+" : ""}
                              {activeLane.directPro.avgGd14}g @14
                            </span>
                          )}
                          <span
                            className={`font-semibold ${
                              activeLane.directPro.eloEdgePp >= 0
                                ? "text-[#7DD3FC]"
                                : "text-[#FDA4AF]"
                            }`}
                          >
                            {activeLane.directPro.eloEdgePp >= 0 ? "+" : ""}
                            {activeLane.directPro.eloEdgePp}pp
                          </span>
                        </div>
                      ) : (
                        <span className="text-[10.5px] text-[#94A3B8]">
                          {isTr ? "Doğrudan örneklem yok" : "No direct sample"}
                        </span>
                      )}
                    </div>
                    <p className="text-[12px] leading-snug text-[#E2E8F0]">
                      {activeLane.summaryLine}
                    </p>
                    <p className="rounded-lg bg-black/35 px-2.5 py-1.5 text-[11.5px] leading-snug text-[#7DD3FC]">
                      {activeLane.objectiveNote}
                    </p>
                  </>
                ) : (
                  <p className="text-[12px] text-[#94A3B8] my-auto text-center">
                    {isTr
                      ? "1v1 karşılaştırma için rakip koridor seçiminin kilitlenmesini bekliyor."
                      : "Waiting for opposing laner lock to compute 1v1 pro matchup & prio."}
                  </p>
                )}
              </div>

              {/* OPP LANER */}
              <div className="rounded-xl border border-[#F43F5E]/20 bg-[#F43F5E]/[0.05] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {activeLane.oppChamp && (
                      <ChampAvatar
                        name={activeLane.oppChamp}
                        ddKey={model.champions[activeLane.oppChamp]?.dd_key}
                        size="sm"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase text-[#FDA4AF]">
                        {oppTeam.team_name} · {activeLane.oppPool?.playerName ?? roleLabel(activeLane.role, locale)}
                      </div>
                      <div className="truncate font-broadcast text-[20px] font-bold uppercase text-white leading-tight">
                        {activeLane.oppChamp ?? (isTr ? "Açık Slot" : "Open Slot")}
                      </div>
                    </div>
                  </div>
                  {activeLane.oppChamp && activeLane.oppFlex && (
                    <button
                      type="button"
                      onClick={() => onCycleFlexRole("opp", activeLane.oppChamp!)}
                      className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2 py-1 text-[10.5px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/28 cursor-pointer shrink-0"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>Flex</span>
                    </button>
                  )}
                </div>

                {activeLane.oppPool && (
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#CBD5E1] tabular-nums">
                    <span>
                      {activeLane.oppPool.games > 0
                        ? isTr
                          ? `${activeLane.oppPool.wins}/${activeLane.oppPool.games}m (%${activeLane.oppPool.wrPct})`
                          : `${activeLane.oppPool.wins}/${activeLane.oppPool.games}g (${activeLane.oppPool.wrPct}% WR)`
                        : isTr
                          ? "Resmi maç kaydı yok (0m)"
                          : "0 pro games on roster"}
                    </span>
                    {activeLane.oppPool.avgGd14 !== null && (
                      <span
                        className={`font-mono font-semibold ${
                          activeLane.oppPool.avgGd14 >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"
                        }`}
                      >
                        GD@14 {activeLane.oppPool.avgGd14 >= 0 ? "+" : ""}
                        {Math.round(activeLane.oppPool.avgGd14)}g
                      </span>
                    )}
                    {activeLane.oppPool.hotStreak && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        <Flame className="h-2.5 w-2.5" />
                        {t(locale, "hot_form")}
                      </span>
                    )}
                  </div>
                )}

                {activeLane.oppChamp && (
                  <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[11px] text-[#94A3B8]">
                    <span className="inline-flex items-center gap-1.5">
                      <span>{isTr ? "Erken Prio" : "Early Prio"}</span>
                      <PipMeter value={activeLane.oppEarlyPrio} tone="rose" />
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span>{isTr ? "Geç Oyun" : "Scaling"}</span>
                      <PipMeter value={activeLane.oppScaling} tone="rose" />
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
