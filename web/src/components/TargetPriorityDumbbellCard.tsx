"use client";

import React, { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Flame, ShieldAlert, Target } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { possessive, roleLabel } from "@/lib/i18n";
import type { OpponentTargetDumbbellReport } from "@/lib/pro-coach";
import type { DraftModelBundle, Locale, Role, TeamDossier } from "@/lib/types";

interface TargetPriorityDumbbellCardProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  report: OpponentTargetDumbbellReport;
  balancedGames: number;
  totalGames: number;
  linterErrorCount: number;
  model: DraftModelBundle;
  locale: Locale;
  onInspectPinchRole?: (role: Role) => void;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
}

/**
 * Editorial "Who Runs Out First?" Target Priority Dumbbell Card.
 * Visualizes Monte Carlo Normal vs. Targeted Pinch late-series off-comfort risk (%) across all 5
 * opponent starters alongside a plain-language counter-play pivot and d-Rift's 5-Axis comp balance check.
 */
export function TargetPriorityDumbbellCard({
  oppTeam,
  report,
  balancedGames,
  totalGames,
  linterErrorCount,
  model,
  locale,
  onInspectPinchRole,
  onOpenPlayerPool,
}: TargetPriorityDumbbellCardProps) {
  const [selectedRole, setSelectedRole] = useState<Role>(report.recommendedTargetRole);
  const [counterMoveActive, setCounterMoveActive] = useState(false);

  useEffect(() => {
    setSelectedRole(report.recommendedTargetRole);
  }, [oppTeam.team_id, report.format, report.recommendedTargetRole]);

  const activeRow =
    report.rows.find((r) => r.role === selectedRole) ?? report.rows[0];
  const pivotRole = activeRow ? report.pivotByRole[activeRow.role] : report.rows[1]?.role;
  const pivotRow = report.rows.find((r) => r.role === pivotRole);

  if (!activeRow) return null;

  return (
    <section
      id="series-target-dumbbell"
      data-testid="series-target-dumbbell"
      className="bento-card rounded-2xl p-4 sm:p-5 space-y-3.5"
    >
      {/* Top Row: Plain-Language Editorial Question + Legend */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E4E7EC] pb-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Target className="h-4 w-4 text-[#0284C7] shrink-0" />
            <h2 className="font-display text-[15.5px] font-extrabold tracking-[-0.015em] text-[#0B0F17]">
              Who can we run out of champions?
            </h2>
            <span className="rounded-md border border-[#E4E7EC] bg-[#F3F5F8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#344054]">
              {report.lateGamesLabel} · {report.banBudget}-Ban Pinch
            </span>
          </div>
          <p className="text-[12px] text-[#667085]">
            Monte Carlo off-comfort risk for {possessive(oppTeam.team_name)} 5 starters in{" "}
            {report.lateGamesLabel} — click any player to inspect target bans &amp; counter-play pivot.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-[#475467]">
          <button
            type="button"
            data-testid="dumbbell-counter-move-toggle"
            aria-pressed={counterMoveActive}
            onClick={() => setCounterMoveActive((v) => !v)}
            className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
              counterMoveActive
                ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309]"
                : "border-[#CBD5E1] bg-[#F8F9FA] text-[#344054] hover:border-[#0284C7] hover:text-[#0284C7]"
            }`}
          >
            <ShieldAlert className="h-3 w-3 shrink-0" />
            <span>If opponent sees it coming</span>
          </button>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#94A3B8]" />
            <span>Normal draft</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                counterMoveActive ? "bg-[#D97706]" : "bg-[#0B0F17]"
              }`}
            />
            <span className="font-semibold text-[#0B0F17]">
              {counterMoveActive ? "Shielded (Counter-Move)" : "Targeted pinch"}
            </span>
          </span>
          {counterMoveActive && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border border-dashed border-[#E11D48] bg-white" />
              <span>Unshielded pinch</span>
            </span>
          )}
        </div>
      </div>

      {/* Main 12-Col Editorial Grid: Left 7 Cols Dumbbell Plot | Right 5 Cols Natural-Language Prescription */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 7 Cols: 5-Row Interactive Dumbbell Dot Plot */}
        <div className="lg:col-span-7 space-y-1.5">
          {/* Scale Header (0% — 50% — 100%) */}
          <div className="grid grid-cols-[132px_minmax(0,1fr)_82px] sm:grid-cols-[152px_minmax(0,1fr)_94px] items-center gap-2.5 px-2 font-mono text-[9.5px] text-[#667085]">
            <span>Opponent Starter</span>
            <div className="flex items-center justify-between">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
            <span className="text-right">Risk Δ</span>
          </div>

          <div
            role="radiogroup"
            aria-label={`Select opponent starter target for ${oppTeam.team_name}`}
            className="space-y-1.5"
          >
          {report.rows.map((row) => {
            const isSelected = row.role === activeRow.role;
            const leftPct = Math.max(0, Math.min(100, row.normalRiskPct));
            const effectiveTargetPct = counterMoveActive ? row.counterPlayRiskPct : row.targetedRiskPct;
            const rightPct = Math.max(leftPct, Math.min(100, effectiveTargetPct));
            const effectiveDeltaPp = Math.max(0, effectiveTargetPct - row.normalRiskPct);
            const isCritical = row.severity === "critical" && !counterMoveActive;

            return (
              <div
                key={row.role}
                role="radio"
                tabIndex={0}
                aria-checked={isSelected}
                data-testid={`dumbbell-row-${row.role}`}
                onClick={() => setSelectedRole(row.role)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedRole(row.role);
                  }
                }}
                className={`tactical-btn w-full grid grid-cols-[132px_minmax(0,1fr)_82px] sm:grid-cols-[152px_minmax(0,1fr)_94px] items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left cursor-pointer ${
                  isSelected
                    ? "border-[#F59E0B] bg-[#FFFBEB] shadow-[0_1px_3px_rgba(217,119,6,0.12)]"
                    : "border-[#E4E7EC] bg-white hover:border-[#CBD5E1] hover:bg-[#F8F9FA]"
                }`}
              >
                {/* Radio indicator + Clickable Player Name + Role */}
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                      isSelected ? "border-[#0B0F17] bg-[#0B0F17]" : "border-[#CBD5E1] bg-white"
                    }`}
                  >
                    {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </span>
                  <div className="min-w-0">
                    {onOpenPlayerPool ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenPlayerPool("opp", row.role);
                        }}
                        title={`Inspect ${row.playerName} Pool & Overrides`}
                        className="truncate block max-w-full text-[12.5px] font-bold text-[#0B0F17] hover:text-[#0284C7] hover:underline leading-tight cursor-pointer text-left"
                      >
                        {row.playerName}
                      </button>
                    ) : (
                      <div className="truncate text-[12.5px] font-bold text-[#0B0F17] leading-tight">
                        {row.playerName}
                      </div>
                    )}
                    <div className="font-mono text-[9.5px] text-[#667085] uppercase">
                      {roleLabel(row.role, locale)} · {row.hasData ? `${row.provenComfort} comfort` : "no data"}
                    </div>
                  </div>
                </div>

                {!row.hasData && (
                  <span className="col-span-2 text-[11.5px] text-[#667085]">No GRID games in this role, so no risk is shown.</span>
                )}
                {/* Horizontal Dumbbell Track with 50% Baseline Tick */}
                {row.hasData && (<>
                <div className="relative h-6 flex items-center">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full bg-[#E4E7EC]"
                  />
                  <span
                    aria-hidden="true"
                    title="50% off-comfort baseline"
                    className="pointer-events-none absolute left-1/2 top-0 bottom-0 w-px bg-[#94A3B8]/65"
                  />
                  {counterMoveActive && row.targetedRiskPct > row.counterPlayRiskPct && (
                    <span
                      aria-hidden="true"
                      style={{ left: `${row.targetedRiskPct}%` }}
                      title={`Unshielded pinch: ${row.targetedRiskPct}%`}
                      className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-[#E11D48] bg-white/80"
                    />
                  )}
                  <span
                    aria-hidden="true"
                    style={{
                      left: `${leftPct}%`,
                      width: `${Math.max(1.5, rightPct - leftPct)}%`,
                    }}
                    className={`absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full transition-all duration-200 ${
                      counterMoveActive
                        ? "bg-[#D97706]"
                        : isCritical
                          ? "bg-[#E11D48]"
                          : "bg-[#0284C7]"
                    }`}
                  />
                  <span
                    title={`Normal draft: ${row.normalRiskPct}% off-comfort risk in ${report.lateGamesLabel}`}
                    style={{ left: `${leftPct}%` }}
                    className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-[#94A3B8]"
                  />
                  <span
                    title={`${counterMoveActive ? "Counter-play shielded" : "Targeted pinch"}: ${effectiveTargetPct}% off-comfort risk in ${report.lateGamesLabel}`}
                    style={{ left: `${rightPct}%` }}
                    className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-xs transition-all duration-200 ${
                      counterMoveActive
                        ? "bg-[#D97706]"
                        : isCritical
                          ? "bg-[#E11D48]"
                          : "bg-[#0B0F17]"
                    }`}
                  />
                </div>

                {/* Crisp Numeric Readout */}
                <div className="text-right font-mono tabular-nums leading-tight">
                  <div className="text-[12px] font-extrabold text-[#0B0F17]">
                    <span className="text-[#667085] font-semibold">{row.normalRiskPct}%</span>
                    <span className="mx-0.5 text-[#94A3B8]">→</span>
                    <span
                      className={
                        counterMoveActive
                          ? "text-[#B45309]"
                          : isCritical
                            ? "text-[#E11D48]"
                            : "text-[#0B0F17]"
                      }
                    >
                      {effectiveTargetPct}%
                    </span>
                  </div>
                  <div className="text-[9.5px] font-semibold text-[#0284C7]">
                    {counterMoveActive && row.counterPlayRiskPct < row.targetedRiskPct
                      ? `−${row.targetedRiskPct - row.counterPlayRiskPct}pp shielded`
                      : effectiveDeltaPp > 0
                        ? `+${effectiveDeltaPp}pp lift`
                        : `${row.remainingLate} left`}
                  </div>
                </div>
                </>)}
              </div>
            );
          })}
          </div>
        </div>

        {/* Right 5 Cols: Plain-Language Coach Prescription + Counter-Play Sensitivity + 5-Axis Edge */}
        {(() => {
          const activeDisplayRiskPct = counterMoveActive
            ? activeRow.counterPlayRiskPct
            : activeRow.targetedRiskPct;
          const activeShieldedDrop = Math.max(
            0,
            activeRow.targetedRiskPct - activeRow.counterPlayRiskPct
          );
          return (
        <div
          data-testid="dumbbell-prescription-panel"
          className="lg:col-span-5 studio-tile rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#0284C7]">
                {counterMoveActive ? "Shielded Counter-Move Read" : "Target Prescription"}
              </div>
              <h3 className="font-display text-[17px] font-extrabold text-[#0B0F17] leading-tight mt-0.5">
                {activeRow.hasData ? "Go after" : "Scout"} {activeRow.playerName} ({roleLabel(activeRow.role, locale)})
              </h3>
            </div>
            <span
              className={`shrink-0 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-extrabold tabular-nums ${
                counterMoveActive
                  ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                  : activeRow.severity === "critical"
                    ? "border-[#FECDD3] bg-[#FFF1F2] text-[#BE123C]"
                    : "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]"
              }`}
            >
              {activeRow.hasData ? `${activeDisplayRiskPct}% ${counterMoveActive ? "shielded" : "off-comfort"}` : "no data"}
            </span>
          </div>

          <p className="text-[12.5px] leading-relaxed text-[#344054]">
            {!activeRow.hasData ? (
              <>
                <strong className="text-[#0B0F17]">{activeRow.playerName}</strong> has no GRID games in this role. Add known picks as Scrim Intel before spending bans here.
              </>
            ) : counterMoveActive && activeShieldedDrop > 0 ? (
              <>
                If <strong className="text-[#0B0F17]">{oppTeam.team_name}</strong> protects{" "}
                <strong className="text-[#0B0F17]">{activeRow.playerName}</strong> early, {report.lateGamesLabel} off-comfort risk drops from{" "}
                <strong className="text-[#E11D48]">{activeRow.targetedRiskPct}%</strong> down to{" "}
                <strong className="text-[#B45309]">{activeDisplayRiskPct}%</strong> (−{activeShieldedDrop}pp shielded).
              </>
            ) : (
              <>
                Targeting <strong className="text-[#0B0F17]">{activeRow.playerName}</strong> pushes their{" "}
                {report.lateGamesLabel} off-comfort risk from{" "}
                <strong className="text-[#0B0F17]">{activeRow.normalRiskPct}%</strong> to{" "}
                <strong className="text-[#E11D48]">{activeDisplayRiskPct}%</strong>{" "}
                {activeRow.provenComfort > 0
                  ? `(${activeRow.provenComfort} comfort picks → ${activeRow.remainingLate} left after ${report.banBudget} targeted bans).`
                  : "(0 proven 3+ game comfort picks on record)."}
              </>
            )}
          </p>

          {/* Top 3 Champions to Ban / Deny */}
          {activeRow.targetChampions.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#667085]">
                Priority {report.banBudget}-Ban / Deny Targets
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeRow.targetChampions.slice(0, 3).map((ch) => (
                  <span
                    key={`t-ch-${ch}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-white px-2 py-1 text-[11.5px] font-semibold text-[#0B0F17]"
                  >
                    <ChampAvatar
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      size="xs"
                      className="!h-4 !w-4"
                    />
                    <span>{ch}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Counter-Play Sensitivity & Automatic #2 Pivot */}
          {pivotRow && activeRow.hasData && (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11.5px] leading-snug text-[#92400E] flex items-start gap-2">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#D97706] mt-0.5" />
              <span>
                <strong>Counter-Play Pivot:</strong>{" "}
                {activeRow.targetChampions.length > 0 && activeRow.counterPlayRiskPct < activeRow.targetedRiskPct ? (
                  <>
                    If {oppTeam.team_name} shields {activeRow.playerName} with an early 1st-pick, pressure drops to{" "}
                    <strong>{activeRow.counterPlayRiskPct}%</strong> — shift bans to{" "}
                  </>
                ) : activeRow.provenComfort === 0 ? (
                  <>
                    {activeRow.playerName} already lacks proven 3+ game comfort without targeted bans — save ban slots for{" "}
                  </>
                ) : (
                  <>
                    Even if {oppTeam.team_name} prioritizes {activeRow.playerName} early ({activeRow.counterPlayRiskPct}% risk), your #2 pressure lane is{" "}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRole(pivotRow.role)}
                  className="underline font-bold text-[#0B0F17] hover:text-[#0284C7] cursor-pointer"
                >
                  {pivotRow.playerName} ({roleLabel(pivotRow.role, locale)})
                </button>{" "}
                ({pivotRow.normalRiskPct}% → {pivotRow.targetedRiskPct}%).
              </span>
            </div>
          )}

          {/* d-Rift 5-Axis Comp Balance Differentiator + Deep Stress Test Jump */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E4E7EC]">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[#047857]">
              {linterErrorCount === 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" />
              ) : (
                <Flame className="h-3.5 w-3.5 text-[#D97706]" />
              )}
              <span>
                {balancedGames}/{totalGames} Comps Balanced · {linterErrorCount} Fearless Err
              </span>
            </span>

            {onInspectPinchRole && (
              <button
                type="button"
                onClick={() => onInspectPinchRole(activeRow.role)}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-1 text-[11px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
              >
                <span>Stress Test {roleLabel(activeRow.role, locale)}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
          );
        })()}
      </div>
    </section>
  );
}
