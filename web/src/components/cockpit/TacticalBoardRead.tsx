"use client";

import React, { memo, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Clock,
  Crosshair,
  Flame,
  Pin,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Swords,
  X,
} from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { Pp, SignedPp } from "../Term";
import { roleLabel, t } from "@/lib/i18n";
import {
  computeCrossLaneMapPressure,
  shortTeamLabel,
  type Bot2v2MatchupRead,
  type CompWinConditionRead,
  type CoordinatedCompPackage,
  type CrossRoleCompBlueprint,
  type FiveAxisCompAudit,
  type LaneMatchupRead,
} from "@/lib/pro-coach";
import type { DraftModelBundle, FilmRoomQuery, Locale, MapSide, Role, TeamDossier } from "@/lib/types";

interface TacticalBoardReadProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourMapSide?: MapSide;
  laneMatchups: LaneMatchupRead[];
  bot2v2Read?: Bot2v2MatchupRead | null;
  winCondition: CompWinConditionRead;
  fiveAxis?: FiveAxisCompAudit;
  /** On a finished draft the verdict card already judges both comps; only the lane reads stay here. */
  lanesOnly?: boolean;
  crossRoleBlueprints?: CrossRoleCompBlueprint[];
  coordinatedPackages?: CoordinatedCompPackage[];
  canQuickPick?: boolean;
  onQuickPick?: (champion: string) => void;
  onPinPackage?: (pkg: CoordinatedCompPackage) => void;
  onCopyDraftReview?: () => void;
  onOpenFilmRoom?: (q: FilmRoomQuery) => void;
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
          className={`h-1.5 w-3 rounded-full ${idx < value ? activeCls : "bg-white/[0.14] pip-empty-slot"}`}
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
  ourMapSide = "blue",
  laneMatchups,
  bot2v2Read,
  winCondition,
  fiveAxis,
  lanesOnly = false,
  crossRoleBlueprints,
  coordinatedPackages,
  canQuickPick,
  onQuickPick,
  onPinPackage,
  onCopyDraftReview,
  onOpenFilmRoom,
  hasManualFlexOverrides,
  onResetFlexOverrides,
  onCycleFlexRole,
  model,
  locale,
}: TacticalBoardReadProps) {
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);
  const [selectedZoneKey, setSelectedZoneKey] = useState<
    "top_grubs" | "mid_jgl" | "bot_drake" | "baron_siege" | null
  >(null);
  const [compactBoard, setCompactBoard] = useState(false);

  const oppMapSide: MapSide = ourMapSide === "blue" ? "red" : "blue";
  const ourIsBlue = ourMapSide === "blue";
  const ourAccentText = ourIsBlue ? "text-[#7DD3FC]" : "text-[#FDA4AF]";
  const oppAccentText = ourIsBlue ? "text-[#FDA4AF]" : "text-[#7DD3FC]";
  const ourDotBg = ourIsBlue ? "bg-[#38BDF8]" : "bg-[#FB7185]";
  const oppDotBg = ourIsBlue ? "bg-[#FB7185]" : "bg-[#38BDF8]";
  const ourPipTone: "blue" | "rose" = ourIsBlue ? "blue" : "rose";
  const oppPipTone: "blue" | "rose" = ourIsBlue ? "rose" : "blue";

  const crossLanePressure = useMemo(
    () => computeCrossLaneMapPressure(laneMatchups, model, ourTeam, oppTeam, oppMapSide),
    [laneMatchups, model, ourTeam, oppTeam, oppMapSide]
  );
  const activeZone = selectedZoneKey
    ? crossLanePressure.zones.find((z) => z.key === selectedZoneKey) ?? null
    : null;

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
      ? "Late Clock Yours"
      : winCondition.clockOwner === "opp"
        ? "Snowball Early (<25m)"
        : "Even Scaling Clock";

  return (
    <section
      id="tactical-board-read"
      aria-label={t(locale, "lane_strip_title")}
      className="scroll-mt-24 bento-card rounded-[24px] overflow-hidden"
    >
      {/* 1. COMPOSITION WIN-CONDITION CLASH STRIP */}
      {!lanesOnly && (
      <div className="border-b border-white/[0.07] bg-white/[0.018] px-4 py-3 sm:px-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-[#7DD3FC]">
              <Crosshair className="h-3 w-3" />
              <span>{t(locale, "win_con_label")}</span>
            </span>

            {winCondition.ready ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white">
                  <span className={ourAccentText}>{winCondition.ourIdentity.label}</span>
                  <span className="text-[#64748B] font-mono text-[12px]">
                    ({winCondition.ourIdentity.spikeWindow})
                  </span>
                  <span className="text-[#64748B]">vs</span>
                  <span className={oppAccentText}>{winCondition.oppIdentity.label}</span>
                  <span className="text-[#64748B] font-mono text-[12px]">
                    ({winCondition.oppIdentity.spikeWindow})
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${clockBadgeCls}`}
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
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold ${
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
                className="tactical-btn inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2.5 py-0.5 text-[12px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t(locale, "flex_reset_btn")}</span>
              </button>
            )}
            <button
              type="button"
              aria-expanded={!compactBoard}
              onClick={() => setCompactBoard((prev) => !prev)}
              title={compactBoard ? "Expand Bot 2v2, 5-Lane & 5-Axis board read" : "Collapse to 1-line Win-Condition summary"}
              className="tactical-btn inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-0.5 text-[12px] font-semibold text-[#CBD5E1] hover:bg-white/[0.1] cursor-pointer"
            >
              {compactBoard ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
              <span>{compactBoard ? "Expand Read" : "Compact"}</span>
            </button>
          </div>
        </div>

        {!compactBoard && winCondition.ready && (
          <p className="text-[12.5px] leading-relaxed text-[#CBD5E1]">
            <strong className="text-white font-semibold">{winCondition.headline}</strong>
            {" — "}
            {winCondition.clashPlan}
          </p>
        )}

        {/* 1A. PRO CROSS-ROLE COMP PAIRING BLUEPRINTS (AD Mid <-> AP Bot/Top/Jgl, Carry Jgl <-> Tank, Shred vs Tanks, Power-Window) */}
        {!compactBoard && crossRoleBlueprints && crossRoleBlueprints.length > 0 && (
          <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
            {crossRoleBlueprints.map((bp) => {
              const badgeCls =
                bp.tone === "warning"
                  ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                  : bp.tone === "positive"
                    ? "border-[#10B981]/35 bg-[#10B981]/14 text-[#6EE7B7]"
                    : "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#7DD3FC]";
              return (
                <div
                  key={`${bp.ruleId}-${bp.triggerLabel}`}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 text-[12px]"
                >
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[12px] font-bold shrink-0 ${badgeCls}`}
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    <span>{bp.triggerLabel}</span>
                  </span>
                  <span className="text-[#CBD5E1] text-[12px]">{bp.headline}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {bp.options.map((opt) => {
                      const chipBody = (
                        <>
                          <ChampAvatar
                            name={opt.champion}
                            ddKey={model.champions[opt.champion]?.dd_key}
                            size="xs"
                            className="!w-4 !h-4"
                          />
                          <span className="font-semibold text-white">{opt.champion}</span>
                          <span className="font-mono text-[12px] text-[#7DD3FC]">{opt.tag}</span>
                          {opt.playerGames > 0 && (
                            <span className="font-mono text-[12px] text-[#94A3B8]">
                              {opt.playerName} {opt.playerGames} {opt.playerGames === 1 ? "game" : "games"}
                              {opt.playerWrPct !== null ? ` (${opt.playerWrPct}%)` : ""}
                            </span>
                          )}
                        </>
                      );
                      return canQuickPick && onQuickPick ? (
                        <button
                          key={`${bp.ruleId}-${opt.role}-${opt.champion}`}
                          type="button"
                          onClick={() => onQuickPick(opt.champion)}
                          className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/14 bg-white/[0.06] px-2 py-0.5 text-[12px] hover:border-[#38BDF8]/60 hover:bg-[#38BDF8]/15 cursor-pointer"
                        >
                          {chipBody}
                        </button>
                      ) : (
                        <span
                          key={`${bp.ruleId}-${opt.role}-${opt.champion}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[12px]"
                        >
                          {chipBody}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 1A-2. COORDINATED MULTI-LANE PACKAGES (1–4 Open-Slot Pro Draft Plans) */}
        {!compactBoard && coordinatedPackages && coordinatedPackages.length > 0 && (
          <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
              <Sparkles className="h-3 w-3 text-[#A78BFA]" />
              <span>Coordinated Multi-Lane Packages (Bot–Sup & Team Synergy)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {coordinatedPackages.map((pkg) => {
                const changeEntries = Object.entries(pkg.changes) as Array<[Role, string]>;
                const exactSlotCount = changeEntries.length;
                return (
                  <div
                    key={pkg.id}
                    className="rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[12px] font-bold text-white leading-snug">
                        {pkg.title}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="rounded bg-[#A78BFA]/20 border border-[#A78BFA]/35 px-1.5 py-px font-mono text-[12px] font-bold text-[#DDD6FE]">
                          {exactSlotCount}-Slot
                        </span>
                        {onPinPackage && (
                          <button
                            type="button"
                            onClick={() => onPinPackage(pkg)}
                            title="Pin this package to the top Live Blueprint bar"
                            className="tactical-btn inline-flex items-center gap-0.5 rounded bg-[#38BDF8]/18 border border-[#38BDF8]/40 px-1.5 py-px text-[12px] font-bold text-[#7DD3FC] hover:bg-[#38BDF8]/30 cursor-pointer"
                          >
                            <Pin className="h-2.5 w-2.5" />
                            <span>Pin Plan</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="inline-flex items-center gap-1 rounded bg-[#10B981]/12 border border-[#10B981]/25 px-1.5 py-px text-[12px] font-semibold text-[#6EE7B7]">
                      <Sparkles className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{pkg.synergyTag}</span>
                    </div>
                    <p className="text-[12px] leading-snug text-[#94A3B8]">{pkg.rationale}</p>
                    <div className="flex flex-wrap items-center gap-1">
                      {changeEntries.map(([r, ch]) =>
                        canQuickPick && onQuickPick ? (
                          <button
                            key={`${pkg.id}-${r}-${ch}`}
                            type="button"
                            onClick={() => onQuickPick(ch)}
                            className="tactical-btn inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/[0.06] px-1.5 py-0.5 text-[12px] text-white hover:border-[#38BDF8]/60 hover:bg-[#38BDF8]/15 cursor-pointer"
                          >
                            <span className="font-mono text-[12px] uppercase text-[#7DD3FC]">
                              {roleLabel(r, locale)}
                            </span>
                            <span className="font-semibold">{ch}</span>
                          </button>
                        ) : (
                          <span
                            key={`${pkg.id}-${r}-${ch}`}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[12px] text-white"
                          >
                            <span className="font-mono text-[12px] uppercase text-[#7DD3FC]">
                              {roleLabel(r, locale)}
                            </span>
                            <span className="font-semibold">{ch}</span>
                          </span>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 1B. 5-AXIS PRO COMP AUDIT BAR (Lane Prio · Frontline · Engage · Range · Scaling) */}
        {!compactBoard && fiveAxis && fiveAxis.ready && (
          <div className="pt-2 border-t border-white/[0.06] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold uppercase tracking-wide text-[#94A3B8]">
                  {t(locale, "five_axis_title")}
                </span>
                <span
                  title="Counts axes led by ≥0.8 on the 0–10 scale; tighter margins count as ties."
                  className="font-mono text-[#E2E8F0] tabular-nums cursor-help"
                >
                  {shortTeamLabel(ourTeam, oppTeam, "Us")}{" "}
                  <strong className="text-[#34D399]">{fiveAxis.ourAxesWon}</strong>–
                  <strong className="text-[#FB7185]">{fiveAxis.oppAxesWon}</strong>{" "}
                  {shortTeamLabel(oppTeam, ourTeam, "Opp")}
                  <span className="ml-1 text-[12px] text-[#64748B]">(≥0.8 edge)</span>
                </span>
                <span className="hidden md:inline text-[#64748B]">·</span>
                <span className="hidden md:inline text-[#94A3B8]">
                  Execution:{" "}
                  <strong className="text-[#E2E8F0]">{fiveAxis.executionDifficulty.oursLabel}</strong>
                </span>
                {fiveAxis.hardCc && (
                  <>
                    <span className="hidden md:inline text-[#64748B]">·</span>
                    <span
                      title="Hard CC & reliable lockdown score (0–10 per side)"
                      className="inline-flex items-center gap-1 font-mono text-[12px] text-[#94A3B8] tabular-nums"
                    >
                      <span>Hard CC:</span>
                      <strong className={fiveAxis.hardCc.winner === "ours" ? "text-[#34D399]" : "text-[#E2E8F0]"}>
                        {fiveAxis.hardCc.ours.toFixed(1)}
                      </strong>
                      <span className="text-[#64748B] mx-0.5 text-[12px]">vs</span>
                      <strong className={fiveAxis.hardCc.winner === "opp" ? "text-[#FB7185]" : "text-[#94A3B8]"}>
                        {fiveAxis.hardCc.opp.toFixed(1)}
                      </strong>
                    </span>
                  </>
                )}
              </div>
              {onCopyDraftReview && (
                <button
                  type="button"
                  onClick={onCopyDraftReview}
                  className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-0.5 text-[12px] font-medium text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white cursor-pointer"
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
                      ? "border-[#10B981]/35 bg-[#10B981]/[0.07]"
                      : ax.winner === "opp"
                        ? "border-[#F43F5E]/35 bg-[#F43F5E]/[0.07]"
                        : "border-white/[0.07] bg-black/25"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[12px]">
                    <span className="font-semibold text-[#94A3B8] truncate">{ax.label}</span>
                    <span className="font-mono font-bold text-[#E2E8F0] shrink-0">
                      <span className={ax.winner === "ours" ? "text-[#34D399]" : ""}>
                        {ax.ourScore.toFixed(1)}
                      </span>
                      <span className="text-[#64748B] mx-1 text-[12px]">vs</span>
                      <span className={ax.winner === "opp" ? "text-[#FB7185]" : "text-[#94A3B8]"}>
                        {ax.oppScore.toFixed(1)}
                      </span>
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#10B981]"
                        style={{ width: `${Math.min(100, ax.ourScore * 10)}%` }}
                      />
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#F43F5E]"
                        style={{ width: `${Math.min(100, ax.oppScore * 10)}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* 1B. COMBAT & OBJECTIVE CAPACITY (Anti-Dive / Peel, Hard CC, Baron/Drake Burn + Engage vs Peel Read) */}
            {fiveAxis.combatMatrix && fiveAxis.combatMatrix.ready && (
              <div className="space-y-2 pt-1.5 border-t border-white/[0.05]">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        label: "Anti-Dive / Peel",
                        ours: fiveAxis.combatMatrix.ourPeel,
                        opp: fiveAxis.combatMatrix.oppPeel,
                      },
                      {
                        label: "Hard CC / Lockdown",
                        ours: fiveAxis.combatMatrix.ourCc,
                        opp: fiveAxis.combatMatrix.oppCc,
                      },
                      {
                        label: "Baron / Drake Burn",
                        ours: fiveAxis.combatMatrix.ourObjBurn,
                        opp: fiveAxis.combatMatrix.oppObjBurn,
                      },
                    ] as const
                  ).map((cmRow) => {
                    const diff = cmRow.ours - cmRow.opp;
                    const winSide = Math.abs(diff) < 0.8 ? "even" : diff > 0 ? "ours" : "opp";
                    return (
                      <div
                        key={cmRow.label}
                        className={`rounded-lg border px-2.5 py-1.5 space-y-1 ${
                          winSide === "ours"
                            ? "border-[#10B981]/30 bg-[#10B981]/[0.05]"
                            : winSide === "opp"
                              ? "border-[#F43F5E]/30 bg-[#F43F5E]/[0.05]"
                              : "bg-white/[0.025] border-white/[0.06]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[12px]">
                          <span className="font-semibold text-[#94A3B8] truncate">{cmRow.label}</span>
                          <span className="font-mono font-bold tabular-nums shrink-0">
                            <span className={winSide === "ours" ? "text-[#34D399]" : "text-[#E2E8F0]"}>
                              {cmRow.ours.toFixed(1)}
                            </span>
                            <span className="text-[#64748B] mx-1 text-[12px]">vs</span>
                            <span className={winSide === "opp" ? "text-[#FB7185]" : "text-[#94A3B8]"}>
                              {cmRow.opp.toFixed(1)}
                            </span>
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#10B981]"
                              style={{ width: `${Math.min(100, cmRow.ours * 10)}%` }}
                            />
                          </div>
                          <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#F43F5E]"
                              style={{ width: `${Math.min(100, cmRow.opp * 10)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div
                  className={`rounded-lg border px-2.5 py-1 text-[12px] font-medium ${
                    fiveAxis.combatMatrix.diveVsPeelTone === "our"
                      ? "border-[#10B981]/30 bg-[#10B981]/[0.08] text-[#A7F3D0]"
                      : fiveAxis.combatMatrix.diveVsPeelTone === "opp"
                        ? "border-amber-400/35 bg-amber-500/[0.08] text-amber-200"
                        : "border-white/[0.07] bg-white/[0.02] text-[#CBD5E1]"
                  }`}
                >
                  <span className="font-mono text-[12px] font-bold uppercase tracking-wider mr-1.5">
                    Engage vs Anti-Dive:
                  </span>
                  {fiveAxis.combatMatrix.diveVsPeelVerdict}
                </div>
              </div>
            )}

            {(fiveAxis.redFlags.length > 0 || (fiveAxis.tacticalAdvisories?.length ?? 0) > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {fiveAxis.redFlags.map((rf) => (
                  <span
                    key={`tb-${rf.side}-${rf.label}`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold ${
                      rf.side === "our"
                        ? "border-amber-400/35 bg-amber-500/14 text-amber-200"
                        : "border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#BAE6FD]"
                    }`}
                  >
                    <ShieldAlert className="h-3 w-3 shrink-0" />
                    <span>{rf.label}</span>
                  </span>
                ))}
                {(fiveAxis.tacticalAdvisories ?? []).map((adv) => (
                  <span
                    key={`adv-${adv.side}-${adv.kind}-${adv.label}`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold ${
                      adv.side === "our"
                        ? "border-[#A78BFA]/35 bg-[#A78BFA]/12 text-[#EDE9FE]"
                        : "border-white/15 bg-white/[0.05] text-[#CBD5E1]"
                    }`}
                  >
                    <span>{adv.label}</span>
                  </span>
                ))}
              </div>
            )}

            {/* 1C. BOT-SUP 2v2 & TEAM-SUP SYNERGY COMPARISON */}
            {fiveAxis.synergyAudit && fiveAxis.synergyAudit.ready && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1.5 border-t border-white/[0.05] text-[12px]">
                {[
                  {
                    side: "ours" as const,
                    label: shortTeamLabel(ourTeam, oppTeam, "Us"),
                    syn: fiveAxis.synergyAudit.ours,
                    isWin: fiveAxis.synergyAudit.winner === "ours",
                    accentCls: "text-[#34D399]",
                    borderCls:
                      fiveAxis.synergyAudit.ours.warnings.length > 0
                        ? "border-amber-400/35 bg-amber-500/[0.05]"
                        : "border-[#10B981]/30 bg-[#10B981]/[0.05]",
                  },
                  {
                    side: "opp" as const,
                    label: shortTeamLabel(oppTeam, ourTeam, "Opp"),
                    syn: fiveAxis.synergyAudit.opp,
                    isWin: fiveAxis.synergyAudit.winner === "opp",
                    accentCls: "text-[#FB7185]",
                    borderCls:
                      fiveAxis.synergyAudit.opp.warnings.length > 0
                        ? "border-amber-400/35 bg-amber-500/[0.05]"
                        : "border-[#F43F5E]/25 bg-[#F43F5E]/[0.05]",
                  },
                ].map(({ side, label, syn, accentCls, borderCls }) => (
                  <div
                    key={side}
                    className={`rounded-xl border px-3 py-2 space-y-1 ${borderCls}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`font-semibold ${accentCls}`}>
                        {label} · Bot–Sup & Team Synergy
                      </span>
                      <span className="font-mono font-bold text-white tabular-nums">
                        {syn.score.toFixed(1)}/10
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      {syn.botSupLabel && (
                        <span
                          className={`rounded px-1.5 py-0.5 border ${
                            syn.botSupTone === "warning"
                              ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                              : syn.botSupTone === "strong"
                                ? "border-[#10B981]/35 bg-[#10B981]/14 text-[#6EE7B7]"
                                : "border-white/10 bg-white/[0.04] text-[#CBD5E1]"
                          }`}
                        >
                          {syn.botSupLabel}
                        </span>
                      )}
                      {syn.teamSupLabel && (
                        <span
                          className={`rounded px-1.5 py-0.5 border ${
                            syn.teamSupTone === "warning"
                              ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                              : syn.teamSupTone === "strong"
                                ? "border-[#10B981]/35 bg-[#10B981]/14 text-[#6EE7B7]"
                                : "border-white/10 bg-white/[0.04] text-[#CBD5E1]"
                          }`}
                        >
                          {syn.teamSupLabel}
                        </span>
                      )}
                      {syn.highlights
                        .filter((h) => h !== syn.botSupLabel && h !== syn.teamSupLabel)
                        .slice(0, 2)
                        .map((h) => (
                          <span
                            key={h}
                            className="rounded border border-[#10B981]/30 bg-[#10B981]/12 px-1.5 py-0.5 text-[#6EE7B7]"
                          >
                            {h}
                          </span>
                        ))}
                      {syn.warnings
                        .filter((w) => w !== syn.botSupLabel && w !== syn.teamSupLabel)
                        .slice(0, 2)
                        .map((w) => (
                          <span
                            key={w}
                            className="rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-amber-200"
                          >
                            {w}
                          </span>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* 2. BOT 2v2 LANE READ + 5-LANE 1v1 MATCHUP & PRIO STRIP (stays visible even when Win-Condition header is Compact!) */}
      <div className="px-4 py-3 sm:px-5 space-y-3">
        {!lanesOnly && bot2v2Read && (() => {
          const badgeToneCls =
            bot2v2Read.prioOwner === "ours"
              ? "border-[#10B981]/40 bg-[#10B981]/16 text-[#6EE7B7]"
              : bot2v2Read.prioOwner === "opp"
                ? "border-[#F43F5E]/40 bg-[#F43F5E]/16 text-[#FDA4AF]"
                : "border-[#38BDF8]/35 bg-[#38BDF8]/14 text-[#7DD3FC]";
          const renderDuoSide = (
            bot: string | null,
            sup: string | null,
            style: string,
            tone: "our" | "opp"
          ) => {
            const pairNames =
              bot && sup
                ? `${bot} + ${sup}`
                : bot
                  ? `${bot} + Open SUP`
                  : sup
                    ? `Open ADC + ${sup}`
                    : "Open Bot";
            const accent = tone === "our" ? ourAccentText : oppAccentText;
            return (
              <div className="inline-flex items-center gap-2 min-w-0">
                <div className="inline-flex items-center gap-1 shrink-0">
                  {bot ? (
                    <ChampAvatar
                      name={bot}
                      ddKey={model.champions[bot]?.dd_key}
                      size="xs"
                      className="!h-6 !w-6 ring-2 ring-[#0B1220]"
                    />
                  ) : (
                    <span
                      title="Open Bot Carry slot"
                      className="flex h-6 px-1 items-center justify-center rounded-md border border-dashed border-white/15 bg-white/[0.04] font-mono text-[12px] text-[#64748B]"
                    >
                      ?ADC
                    </span>
                  )}
                  {sup ? (
                    <ChampAvatar
                      name={sup}
                      ddKey={model.champions[sup]?.dd_key}
                      size="xs"
                      className="!h-6 !w-6 ring-2 ring-[#0B1220]"
                    />
                  ) : (
                    <span
                      title="Open Support slot"
                      className="flex h-6 px-1 items-center justify-center rounded-md border border-dashed border-white/15 bg-white/[0.04] font-mono text-[12px] text-[#64748B]"
                    >
                      ?SUP
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <span className="font-semibold text-white">{pairNames}</span>{" "}
                  <span className={`font-mono text-[12px] font-semibold ${accent}`}>
                    ({style})
                  </span>
                </div>
              </div>
            );
          };

          return (
            <div className="rounded-2xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.05] px-3.5 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#38BDF8]/35 bg-[#38BDF8]/15 px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#7DD3FC]">
                    <Swords className="h-3 w-3" />
                    <span>Bot 2v2 Lane Read</span>
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[12px] font-bold ${badgeToneCls}`}
                  >
                    {bot2v2Read.verdictBadge}
                  </span>
                </div>

                {(bot2v2Read.ourPairSynergy || bot2v2Read.oppPairSynergy) && (
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums">
                    {bot2v2Read.ourPairSynergy && (
                      <span className="rounded-md border border-[#10B981]/35 bg-[#10B981]/14 px-2 py-0.5 font-semibold text-[#6EE7B7]">
                        Our Pro Duo {bot2v2Read.ourPairSynergy.lift.toFixed(1)}× (
                        {bot2v2Read.ourPairSynergy.games} games
                        {bot2v2Read.ourPairSynergy.eloEdgePct !== 0 && (
                          <>
                            , <SignedPp value={bot2v2Read.ourPairSynergy.eloEdgePct} decimals={0} />
                          </>
                        )}
                        )
                      </span>
                    )}
                    {bot2v2Read.oppPairSynergy && (
                      <span className="rounded-md border border-[#F43F5E]/35 bg-[#F43F5E]/14 px-2 py-0.5 font-semibold text-[#FDA4AF]">
                        Opp Pro Duo {bot2v2Read.oppPairSynergy.lift.toFixed(1)}× (
                        {bot2v2Read.oppPairSynergy.games} games
                        {bot2v2Read.oppPairSynergy.eloEdgePct !== 0 && (
                          <>
                            , <SignedPp value={bot2v2Read.oppPairSynergy.eloEdgePct} decimals={0} />
                          </>
                        )}
                        )
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
                {renderDuoSide(bot2v2Read.ourBot, bot2v2Read.ourSup, bot2v2Read.ourStyle, "our")}
                <span className="font-mono text-[12px] font-bold uppercase text-[#64748B]">
                  vs
                </span>
                {renderDuoSide(bot2v2Read.oppBot, bot2v2Read.oppSup, bot2v2Read.oppStyle, "opp")}
              </div>

              <p className="text-[12px] leading-snug text-[#CBD5E1]">
                {bot2v2Read.summaryLine}
              </p>
            </div>
          );
        })()}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#94A3B8]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#E2E8F0]">
            <Swords className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>Lane Matchups, River Prio &amp; Dive Read (Live Board)</span>
          </span>
          <span>
            {ourTeam.has_2026 === false && oppTeam.has_2026 === false
              ? "Click any lane for pro GD@14m & 3:30/6:00 prio · click a pick's role tag to test Flex swaps"
              : t(locale, "lane_strip_hint")}
          </span>
          {lanesOnly && hasManualFlexOverrides && (
            <button
              type="button"
              onClick={onResetFlexOverrides}
              className="tactical-btn inline-flex items-center gap-1 rounded-full border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2.5 py-0.5 text-[12px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/25 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t(locale, "flex_reset_btn")}</span>
            </button>
          )}
        </div>

        {/* Clickable 4-Zone Cross-Lane Map, Objective & Dive Gameplan Strip */}
        {crossLanePressure.ready && (
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 text-[12px]">
              {crossLanePressure.zones.map((item) => {
                const isZoneOpen = selectedZoneKey === item.key;
                const toneCls = isZoneOpen
                  ? "border-[#38BDF8]/65 bg-[#38BDF8]/12 shadow-[0_0_24px_-8px_rgba(56,189,248,0.45)]"
                  : item.owner === "ours"
                    ? "border-[#10B981]/30 bg-[#10B981]/[0.07] hover:border-[#10B981]/55"
                    : item.owner === "opp"
                      ? "border-[#F43F5E]/30 bg-[#F43F5E]/[0.07] hover:border-[#F43F5E]/55"
                      : "border-white/[0.09] bg-white/[0.03] hover:border-white/25";
                const badgeTone =
                  item.owner === "ours"
                    ? "text-[#6EE7B7]"
                    : item.owner === "opp"
                      ? "text-[#FDA4AF]"
                      : "text-[#CBD5E1]";
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-expanded={isZoneOpen}
                    onClick={() =>
                      setSelectedZoneKey((prev) => (prev === item.key ? null : item.key))
                    }
                    className={`tactical-btn flex flex-col gap-1 rounded-xl border px-3 py-2 text-left cursor-pointer transition-colors ${toneCls}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#94A3B8] truncate">
                        {item.title}
                      </span>
                      <span className="inline-flex items-center gap-0.5 font-mono text-[12px] text-[#94A3B8] shrink-0">
                        <span>{isZoneOpen ? "Hide" : "Inspect"}</span>
                        <ChevronDown
                          className={`h-2.5 w-2.5 transition-transform ${
                            isZoneOpen ? "rotate-180" : ""
                          }`}
                        />
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className={`font-semibold leading-tight ${badgeTone}`}>
                        {item.badge}
                      </span>
                      {item.diveTag && (
                        <span
                          className={`shrink-0 rounded-md border px-1.5 py-px font-mono text-[12px] font-bold ${
                            item.diveTag.tone === "our"
                              ? "border-[#38BDF8]/40 bg-[#38BDF8]/16 text-[#7DD3FC]"
                              : "border-amber-400/40 bg-amber-500/16 text-amber-200"
                          }`}
                        >
                          {item.diveTag.label}
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[12px] text-[#94A3B8]">
                      {item.detail}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Expanded Cross-Lane Zone Deep-Dive Panel */}
            {activeZone && (
              <div
                data-testid={`map-zone-panel-${activeZone.key}`}
                className="rounded-2xl border border-[#38BDF8]/30 bg-[#070E1B]/95 p-3.5 sm:p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#38BDF8]/20 px-2 py-0.5 font-mono text-[12px] font-bold uppercase text-[#7DD3FC]">
                      {activeZone.title}
                    </span>
                    <span className="font-display text-[14px] font-bold text-white">
                      {activeZone.badge}
                    </span>
                    <span className="rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[12px] text-[#CBD5E1]">
                      {activeZone.timing}
                    </span>
                    {activeZone.diveTag && (
                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-mono text-[12px] font-bold ${
                          activeZone.diveTag.tone === "our"
                            ? "border-[#38BDF8]/40 bg-[#38BDF8]/16 text-[#7DD3FC]"
                            : "border-amber-400/40 bg-amber-500/16 text-amber-200"
                        }`}
                      >
                        {activeZone.diveTag.label}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedZoneKey(null)}
                    aria-label="Close zone panel"
                    className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 tabular-nums">
                  {activeZone.metrics.map((m) => (
                    <div
                      key={m.label}
                      className={`rounded-xl border px-3 py-2 space-y-1 ${
                        m.winner === "ours"
                          ? "border-[#10B981]/30 bg-[#10B981]/[0.06]"
                          : m.winner === "opp"
                            ? "border-[#F43F5E]/30 bg-[#F43F5E]/[0.06]"
                            : "border-white/[0.08] bg-white/[0.03]"
                      }`}
                    >
                      <div className="text-[12px] font-semibold text-[#94A3B8]">{m.label}</div>
                      <div className="flex items-center justify-between gap-2 font-mono text-[12px] font-bold">
                        <span className={`${ourAccentText} truncate`}>{m.ours}</span>
                        <span className="text-[12px] font-sans font-normal text-[#64748B]">vs</span>
                        <span className={`${oppAccentText} truncate text-right`}>{m.opp}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-black/35 border border-white/[0.06] px-3 py-2 text-[12px]">
                  <p className="text-[#E2E8F0] leading-snug">{activeZone.actionPlan}</p>
                  {activeZone.teamTendency && (
                    <span className="shrink-0 font-mono text-[12px] text-[#7DD3FC]">
                      {activeZone.teamTendency}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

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
                  <span className="inline-flex items-center gap-1 font-mono text-[12px] font-bold uppercase tracking-wider text-[#94A3B8]">
                    <span>{roleLabel(lane.role, locale)}</span>
                    {(lane.ourManualLock || lane.oppManualLock) && (
                      <span
                        title="Manual lane swap — click Reset Flex to restore automatic role assignment"
                        className="rounded bg-[#A78BFA]/25 px-1 text-[12px] text-[#DDD6FE]"
                      >
                        SWAPPED
                      </span>
                    )}
                  </span>
                  {hasPair && (
                    <span
                      title={
                        lane.verdictBadge.includes("@14m")
                          ? "Average gold difference at 14:00 (standard laning-phase benchmark) in pro matchups"
                          : lane.verdictBadge.includes("pp")
                            ? "Elo-adjusted pro win-rate edge (percentage points)"
                            : undefined
                      }
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[12px] font-semibold tabular-nums ${badgeCls}`}
                    >
                      {lane.verdictBadge.endsWith("pp") ? (
                        <>
                          {lane.verdictBadge.slice(0, -2)}
                          <Pp insideButton />
                        </>
                      ) : (
                        lane.verdictBadge
                      )}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 border-t border-white/[0.06] pt-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ourDotBg}`} aria-hidden="true" />
                    {lane.ourChamp ? (
                      <ChampAvatar
                        name={lane.ourChamp}
                        ddKey={model.champions[lane.ourChamp]?.dd_key}
                        size="xs"
                        className="!h-5 !w-5 shrink-0"
                      />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/[0.05] font-mono text-[12px] text-[#64748B]">
                        ?
                      </span>
                    )}
                    <span className="truncate text-[12px] font-semibold text-white">
                      {lane.ourChamp ?? "—"}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${oppDotBg}`} aria-hidden="true" />
                    {lane.oppChamp ? (
                      <ChampAvatar
                        name={lane.oppChamp}
                        ddKey={model.champions[lane.oppChamp]?.dd_key}
                        size="xs"
                        className="!h-5 !w-5 shrink-0"
                      />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/[0.05] font-mono text-[12px] text-[#64748B]">
                        ?
                      </span>
                    )}
                    <span className="truncate text-[12px] font-semibold text-[#E2E8F0]">
                      {lane.oppChamp ?? "—"}
                    </span>
                  </div>
                </div>

                {lane.crossLaneTag && (
                  <div className="pt-0.5">
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-px font-mono text-[12px] font-bold ${
                        lane.crossLaneTag.tone === "our"
                          ? "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#7DD3FC]"
                          : "border-amber-400/35 bg-amber-500/14 text-amber-200"
                      }`}
                    >
                      {lane.crossLaneTag.label}
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* 3. EXPANDED 1v1 LANE MATCHUP INSPECTOR PANEL */}
        {activeLane && (activeLane.ourChamp || activeLane.oppChamp) && (
          <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#070E1B]/95 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="rounded-md bg-[#38BDF8]/20 px-2 py-0.5 font-mono text-[12px] font-bold uppercase text-[#7DD3FC]">
                  {roleLabel(activeLane.role, locale)} 1v1
                </span>
                <span className="font-display text-[15px] font-bold text-white">
                  {activeLane.ourChamp ?? "?"} <span className="text-[#64748B] font-normal">vs</span>{" "}
                  {activeLane.oppChamp ?? "?"}
                </span>
                {activeLane.directPro && activeLane.directPro.games >= 1 && (
                  <span className="rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[12px] text-[#CBD5E1]">
                    {activeLane.directPro.games} pro games
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedRole(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* OUR LANER */}
              <div
                className={`rounded-xl border p-3 space-y-2 ${
                  ourIsBlue
                    ? "border-[#38BDF8]/20 bg-[#38BDF8]/[0.05]"
                    : "border-[#F43F5E]/20 bg-[#F43F5E]/[0.05]"
                }`}
              >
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
                      <div className={`text-[12px] font-semibold uppercase ${ourAccentText}`}>
                        {ourTeam.team_name} · {activeLane.ourPool?.playerName ?? roleLabel(activeLane.role, locale)}
                      </div>
                      <div className="truncate font-broadcast text-[20px] font-bold uppercase text-white leading-tight">
                        {activeLane.ourChamp ?? "Open Slot"}
                      </div>
                    </div>
                  </div>
                  {activeLane.ourChamp && activeLane.ourFlex && (
                    <button
                      type="button"
                      onClick={() => onCycleFlexRole("our", activeLane.ourChamp!)}
                      className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2 py-1 text-[12px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/28 cursor-pointer shrink-0"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>Flex</span>
                    </button>
                  )}
                </div>

                {activeLane.ourPool && (
                  <div className="space-y-1 text-[12px] text-[#CBD5E1] tabular-nums">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        {activeLane.ourPool.games > 0
                          ? `${activeLane.ourPool.wins}W–${activeLane.ourPool.games - activeLane.ourPool.wins}L (${activeLane.ourPool.wrPct}% WR)`
                          : "0 pro games on roster"}
                      </span>
                      {activeLane.ourPool.avgGd14 !== null && (
                        <span
                          className={`font-mono font-semibold ${
                            activeLane.ourPool.avgGd14 >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"
                          }`}
                        >
                          GD@14m {activeLane.ourPool.avgGd14 >= 0 ? "+" : ""}
                          {Math.round(activeLane.ourPool.avgGd14)}g
                        </span>
                      )}
                      {activeLane.ourPool.hotStreak && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[12px] font-semibold text-amber-200">
                          <Flame className="h-2.5 w-2.5" />
                          {t(locale, "hot_form")}
                        </span>
                      )}
                    </div>
                    {activeLane.ourPool.games > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-[#94A3B8]">
                        <span>
                          {activeLane.ourPool.avgKda !== null
                            ? `KDA ${activeLane.ourPool.avgKda.toFixed(2)}`
                            : ""}
                          {activeLane.ourPool.avgKp !== null
                            ? ` · KP ${Math.round(activeLane.ourPool.avgKp)}%`
                            : ""}
                          {activeLane.ourPool.blindP1 + activeLane.ourPool.counterP2 > 0
                            ? ` · ${activeLane.ourPool.blindP1} Blind / ${activeLane.ourPool.counterP2} Counter`
                            : ""}
                        </span>
                        {onOpenFilmRoom && activeLane.ourChamp && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenFilmRoom({
                                champion: activeLane.ourChamp!,
                                teamId: ourTeam.team_id,
                                teamName: ourTeam.team_name,
                                playerId: activeLane.ourPool!.playerId,
                                playerName: activeLane.ourPool!.playerName,
                                role: activeLane.role,
                              })
                            }
                            className="font-sans font-semibold text-[#7DD3FC] hover:text-white cursor-pointer"
                          >
                            Film →
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeLane.ourChamp && (
                  <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[12px] text-[#94A3B8]">
                    <span className="inline-flex items-center gap-1.5">
                      <span>Early Prio</span>
                      <PipMeter value={activeLane.ourEarlyPrio} tone={ourPipTone} />
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span>Scaling</span>
                      <PipMeter value={activeLane.ourScaling} tone={ourPipTone} />
                    </span>
                  </div>
                )}
              </div>

              {/* CENTER: DIRECT PRO H2H + OBJECTIVE PRIO */}
              <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3 flex flex-col justify-between gap-2">
                {activeLane.ourChamp && activeLane.oppChamp ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold uppercase tracking-wide text-[#94A3B8]">
                        GRID Pro H2H
                      </span>
                      {activeLane.directPro && activeLane.directPro.games >= 1 ? (
                        <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums">
                          {activeLane.directPro.avgGd14 !== null && (
                            <span
                              title="Average gold difference at 14:00 (standard laning-phase benchmark) in official pro H2H games"
                              className={`font-bold ${
                                activeLane.directPro.avgGd14 >= 0
                                  ? "text-[#34D399]"
                                  : "text-[#FDA4AF]"
                              }`}
                            >
                              {activeLane.directPro.avgGd14 >= 0 ? "+" : ""}
                              {activeLane.directPro.avgGd14}g @14m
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
                            {activeLane.directPro.eloEdgePp}
                            <Pp />
                          </span>
                        </div>
                      ) : (
                        <span className="text-[12px] text-[#94A3B8]">No direct sample</span>
                      )}
                    </div>
                    <p className="text-[12px] leading-snug text-[#E2E8F0]">
                      {activeLane.summaryLine}
                    </p>
                    <p className="rounded-lg bg-black/35 px-2.5 py-1.5 text-[12px] leading-snug text-[#7DD3FC]">
                      {activeLane.objectiveNote}
                    </p>
                  </>
                ) : (
                  <p className="text-[12px] text-[#94A3B8] my-auto text-center">
                    Waiting for opposing laner lock to compute 1v1 pro matchup & prio.
                  </p>
                )}
              </div>

              {/* OPP LANER */}
              <div
                className={`rounded-xl border p-3 space-y-2 ${
                  ourIsBlue
                    ? "border-[#F43F5E]/20 bg-[#F43F5E]/[0.05]"
                    : "border-[#38BDF8]/20 bg-[#38BDF8]/[0.05]"
                }`}
              >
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
                      <div className={`text-[12px] font-semibold uppercase ${oppAccentText}`}>
                        {oppTeam.team_name} · {activeLane.oppPool?.playerName ?? roleLabel(activeLane.role, locale)}
                      </div>
                      <div className="truncate font-broadcast text-[20px] font-bold uppercase text-white leading-tight">
                        {activeLane.oppChamp ?? "Open Slot"}
                      </div>
                    </div>
                  </div>
                  {activeLane.oppChamp && activeLane.oppFlex && (
                    <button
                      type="button"
                      onClick={() => onCycleFlexRole("opp", activeLane.oppChamp!)}
                      className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A78BFA]/40 bg-[#A78BFA]/15 px-2 py-1 text-[12px] font-semibold text-[#DDD6FE] hover:bg-[#A78BFA]/28 cursor-pointer shrink-0"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>Flex</span>
                    </button>
                  )}
                </div>

                {activeLane.oppPool && (
                  <div className="space-y-1 text-[12px] text-[#CBD5E1] tabular-nums">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        {activeLane.oppPool.games > 0
                          ? `${activeLane.oppPool.wins}W–${activeLane.oppPool.games - activeLane.oppPool.wins}L (${activeLane.oppPool.wrPct}% WR)`
                          : "0 pro games on roster"}
                      </span>
                      {activeLane.oppPool.avgGd14 !== null && (
                        <span
                          className={`font-mono font-semibold ${
                            activeLane.oppPool.avgGd14 >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"
                          }`}
                        >
                          GD@14m {activeLane.oppPool.avgGd14 >= 0 ? "+" : ""}
                          {Math.round(activeLane.oppPool.avgGd14)}g
                        </span>
                      )}
                      {activeLane.oppPool.hotStreak && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[12px] font-semibold text-amber-200">
                          <Flame className="h-2.5 w-2.5" />
                          {t(locale, "hot_form")}
                        </span>
                      )}
                    </div>
                    {activeLane.oppPool.games > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-[#94A3B8]">
                        <span>
                          {activeLane.oppPool.avgKda !== null
                            ? `KDA ${activeLane.oppPool.avgKda.toFixed(2)}`
                            : ""}
                          {activeLane.oppPool.avgKp !== null
                            ? ` · KP ${Math.round(activeLane.oppPool.avgKp)}%`
                            : ""}
                          {activeLane.oppPool.blindP1 + activeLane.oppPool.counterP2 > 0
                            ? ` · ${activeLane.oppPool.blindP1} Blind / ${activeLane.oppPool.counterP2} Counter`
                            : ""}
                        </span>
                        {onOpenFilmRoom && activeLane.oppChamp && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenFilmRoom({
                                champion: activeLane.oppChamp!,
                                teamId: oppTeam.team_id,
                                teamName: oppTeam.team_name,
                                playerId: activeLane.oppPool!.playerId,
                                playerName: activeLane.oppPool!.playerName,
                                role: activeLane.role,
                              })
                            }
                            className="font-sans font-semibold text-[#FDA4AF] hover:text-white cursor-pointer"
                          >
                            Film →
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeLane.oppChamp && (
                  <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[12px] text-[#94A3B8]">
                    <span className="inline-flex items-center gap-1.5">
                      <span>Early Prio</span>
                      <PipMeter value={activeLane.oppEarlyPrio} tone={oppPipTone} />
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span>Scaling</span>
                      <PipMeter value={activeLane.oppScaling} tone={oppPipTone} />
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
