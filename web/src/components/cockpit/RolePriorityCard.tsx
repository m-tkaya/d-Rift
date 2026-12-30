"use client";

import React, { memo, useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Compass, ShieldAlert, Sparkles, Swords } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { roleLabel } from "@/lib/i18n";
import type { RolePriorityAdvisorReport } from "@/lib/pro-coach";
import type { DraftModelBundle, Locale, Role } from "@/lib/types";

interface RolePriorityCardProps {
  report: RolePriorityAdvisorReport;
  canQuickPick: boolean;
  onLockChampion: (champion: string) => void;
  model: DraftModelBundle;
  locale: Locale;
}

export const RolePriorityCard = memo(function RolePriorityCard({
  report,
  canQuickPick,
  onLockChampion,
  model,
  locale,
}: RolePriorityCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [selectedRole, setSelectedRole] = useState<Role>(report.recommendedRole);

  useEffect(() => {
    setSelectedRole(report.recommendedRole);
  }, [report.recommendedRole, report.slotLabel]);

  const activeOpt =
    report.options.find((o) => o.role === selectedRole) ?? report.options[0];
  if (!activeOpt) return null;

  const isOurPerspective = report.perspective === "our";

  const verdictBadgeCls = (v: "lock_now" | "strong" | "delay_counter") =>
    v === "lock_now"
      ? "border-[#10B981]/40 bg-[#10B981]/16 text-[#6EE7B7]"
      : v === "delay_counter"
        ? "border-amber-400/40 bg-amber-500/16 text-amber-200"
        : "border-[#38BDF8]/35 bg-[#38BDF8]/14 text-[#7DD3FC]";

  return (
    <div
      data-testid="role-priority-card"
      className={`obsidian-stage rounded-2xl border px-3.5 py-2.5 space-y-2.5 text-[11.5px] ${
        isOurPerspective
          ? "border-[#38BDF8]/30"
          : "border-[#F43F5E]/35"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide shrink-0 ${
              isOurPerspective
                ? "border-[#38BDF8]/35 bg-[#38BDF8]/15 text-[#7DD3FC]"
                : "border-[#FB7185]/35 bg-[#F43F5E]/16 text-[#FDA4AF]"
            }`}
          >
            <Compass className="h-3 w-3" />
            <span>
              {isOurPerspective
                ? "Role Priority & Counter-Reply"
                : "Opp Role Priority & Our Answer"}
            </span>
          </span>
          <span className="text-[#E2E8F0] font-medium leading-snug">{report.headline}</span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-[#CBD5E1] hover:bg-white/[0.12] hover:text-white cursor-pointer shrink-0"
        >
          <span>{expanded ? "Hide" : "Expand"}</span>
          <ChevronDown
            className={`h-3 w-3 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {/* R5 / SP5 Last-Pick Counter Budget Strip (Verified GRID closing_role_shares + sp5_count) */}
      {report.counterBudget && report.counterBudget.primaryTarget && (
        <div
          data-testid="r5-counter-budget-strip"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] ${
            report.counterBudget.holderSide === "opp"
              ? "border-amber-400/35 bg-amber-500/[0.09] text-amber-100"
              : "border-[#10B981]/35 bg-[#10B981]/[0.09] text-[#D1FAE5]"
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className={`rounded px-1.5 py-px font-mono text-[9.5px] font-extrabold uppercase tracking-wide shrink-0 ${
                report.counterBudget.holderSide === "opp"
                  ? "bg-amber-400/22 text-amber-200"
                  : "bg-[#10B981]/22 text-[#6EE7B7]"
              }`}
            >
              {report.counterBudget.holderSide === "opp" ? "SP5 Counter Watch" : "Our SP5 Budget"}
            </span>
            <span className="font-semibold text-white">{report.counterBudget.headline}</span>
            <span className="text-[#CBD5E1]">{report.counterBudget.actionableNote}</span>
          </div>
          {report.counterBudget.sampleGames > 0 && (
            <span className="font-mono text-[9.5px] text-[#94A3B8] tabular-nums shrink-0">
              n={report.counterBudget.sampleGames} games
            </span>
          )}
        </div>
      )}

      {/* Open-Role Comparison Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {report.options.map((opt, idx) => {
          const isSelected = opt.role === activeOpt.role;
          return (
            <button
              key={opt.role}
              type="button"
              onClick={() => {
                setSelectedRole(opt.role);
                setExpanded(true);
              }}
              aria-pressed={isSelected}
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-left cursor-pointer ${
                isSelected
                  ? isOurPerspective
                    ? "border-[#38BDF8]/70 bg-[#38BDF8]/16 text-white shadow-xs"
                    : "border-[#FB7185]/70 bg-[#F43F5E]/18 text-white shadow-xs"
                  : "border-white/[0.09] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.08]"
              }`}
            >
              <span className="font-mono text-[9.5px] font-bold text-[#94A3B8]">
                #{idx + 1}
              </span>
              <span className="font-mono text-[10px] font-bold uppercase text-[#7DD3FC]">
                {roleLabel(opt.role, locale)}
              </span>
              <ChampAvatar
                name={opt.champion}
                ddKey={opt.ddKey}
                size="xs"
                className="!h-4 !w-4 shrink-0"
              />
              <span className="font-semibold text-white">{opt.champion}</span>
              <span
                className={`rounded border px-1 py-px font-mono text-[9px] font-bold ${
                  opt.isPinchUrgent
                    ? "border-amber-400/50 bg-amber-500/22 text-amber-200"
                    : verdictBadgeCls(opt.verdict)
                }`}
              >
                {opt.isPinchUrgent
                  ? `PINCH · ${opt.remainingComfort ?? 0} LEFT`
                  : opt.verdict === "lock_now"
                    ? "NOW"
                    : opt.verdict === "delay_counter"
                      ? "DELAY"
                      : "OK"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Focused Open-Role Tactical Readout: Best Pick -> Enemy Counter/Reply -> Unlocked Combo */}
      {expanded && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1.5 border-t border-white/[0.07]">
          {/* Col 1: Recommended Pick for Selected Role */}
          <div className="rounded-xl border border-white/[0.08] bg-black/30 px-2.5 py-2 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <ChampAvatar name={activeOpt.champion} ddKey={activeOpt.ddKey} size="xs" />
                <span className="font-bold text-white truncate">
                  {roleLabel(activeOpt.role, locale)}: {activeOpt.champion}
                </span>
              </div>
              {canQuickPick && (
                <button
                  type="button"
                  onClick={() => onLockChampion(activeOpt.champion)}
                  className="tactical-btn shrink-0 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-[#0E1014] hover:bg-[#E2E8F0] cursor-pointer"
                >
                  Pick
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-[#94A3B8]">
              <span>
                {activeOpt.playerName}{" "}
                {activeOpt.playerGames > 0
                  ? `${activeOpt.playerGames} ${activeOpt.playerGames === 1 ? "game" : "games"}${
                      activeOpt.playerWrPct !== null ? ` (${activeOpt.playerWrPct}%)` : ""
                    }`
                  : "0 games · Meta"}
              </span>
              <span>·</span>
              <span>Blind {activeOpt.blindSafetyPct}%</span>
              {activeOpt.playerBlindPct !== null && activeOpt.playerBlindPct !== undefined && (
                <>
                  <span>·</span>
                  <span title="Starter's real GRID Phase-1 blind / Phase-2 counter draft frequency">
                    P1 {activeOpt.playerBlindPct}% / P2 {activeOpt.playerCounterPct ?? 100 - activeOpt.playerBlindPct}%
                  </span>
                </>
              )}
              {activeOpt.isFlex && (
                <span className="rounded bg-[#A78BFA]/20 px-1 text-[9px] font-bold text-[#DDD6FE]">
                  FLEX
                </span>
              )}
              {activeOpt.isDeepPool && activeOpt.remainingComfort !== undefined && (
                <span
                  title="Deep unburned comfort pool — safe to hold for later picks while protecting pinched lanes"
                  className="rounded bg-[#10B981]/16 px-1 text-[9px] font-semibold text-[#6EE7B7]"
                >
                  DEEP ({activeOpt.remainingComfort})
                </span>
              )}
            </div>
            <p className="text-[10.5px] leading-snug text-[#CBD5E1]">{activeOpt.whyNow}</p>
            {activeOpt.warning && (
              <div className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                <ShieldAlert className="h-3 w-3 shrink-0" />
                <span>{activeOpt.warning}</span>
              </div>
            )}
          </div>

          {/* Col 2: Predicted Counter / Response */}
          <div className="rounded-xl border border-white/[0.08] bg-black/30 px-2.5 py-2 space-y-1">
            <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#FDA4AF]">
              <Swords className="h-3 w-3" />
              <span>
                {isOurPerspective ? "Likely Opponent Reply" : "Our Best Immediate Counter"}
              </span>
            </div>
            {activeOpt.enemyReply ? (
              <>
                <div className="flex items-center gap-1.5">
                  <ChampAvatar
                    name={activeOpt.enemyReply.champion}
                    ddKey={model.champions[activeOpt.enemyReply.champion]?.dd_key}
                    size="xs"
                    className="!h-4 !w-4 shrink-0"
                  />
                  <span className="font-bold text-white">{activeOpt.enemyReply.champion}</span>
                  <span className="font-mono text-[9.5px] uppercase text-[#94A3B8]">
                    ({roleLabel(activeOpt.enemyReply.role, locale)} · {activeOpt.enemyReply.playerName})
                  </span>
                </div>
                <p className="text-[10.5px] leading-snug text-[#CBD5E1]">
                  {activeOpt.enemyReply.detail}
                </p>
              </>
            ) : (
              <p className="text-[10.5px] text-[#94A3B8]">
                No open direct lane counter threat — clean lock.
              </p>
            )}
            {activeOpt.oppCounterSharePct !== null &&
              activeOpt.oppCounterSharePct !== undefined && (
                <div className="font-mono text-[9.5px] text-[#94A3B8] pt-0.5 tabular-nums">
                  {isOurPerspective ? "Opp" : "Our"} closing share on{" "}
                  {roleLabel(activeOpt.role, locale)}: {activeOpt.oppCounterSharePct}%
                  {activeOpt.oppAvgPickSlot !== null && activeOpt.oppAvgPickSlot !== undefined
                    ? ` (avg slot ${activeOpt.oppAvgPickSlot.toFixed(1)})`
                    : ""}
                </div>
              )}
          </div>

          {/* Col 3: Combo & Next-Turn Follow-Up */}
          <div className="rounded-xl border border-white/[0.08] bg-black/30 px-2.5 py-2 space-y-1">
            <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#6EE7B7]">
              <Sparkles className="h-3 w-3" />
              <span>
                {isOurPerspective ? "Unlocked Combo & Follow-Up" : "Combo It Unlocks For Them"}
              </span>
            </div>
            {activeOpt.comboPlan ? (
              <div className="space-y-1">
                {activeOpt.comboPartnerChamp && (
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-white">
                    <span>{activeOpt.champion}</span>
                    <ArrowRight className="h-3 w-3 text-[#34D399]" />
                    <ChampAvatar
                      name={activeOpt.comboPartnerChamp}
                      ddKey={model.champions[activeOpt.comboPartnerChamp]?.dd_key}
                      size="xs"
                      className="!h-4 !w-4 shrink-0"
                    />
                    <span className="text-[#6EE7B7]">{activeOpt.comboPartnerChamp}</span>
                  </div>
                )}
                <p className="text-[10.5px] leading-snug text-[#CBD5E1]">{activeOpt.comboPlan}</p>
              </div>
            ) : (
              <p className="text-[10.5px] text-[#94A3B8]">
                Standalone high-value lane anchor preserving draft balance.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
