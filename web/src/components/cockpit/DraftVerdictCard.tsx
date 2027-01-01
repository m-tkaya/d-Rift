"use client";

import React, { memo } from "react";
import { CheckCircle2, ClipboardCopy, Trophy } from "lucide-react";
import { t } from "@/lib/i18n";
import {
  shortTeamLabel,
  type Bot2v2MatchupRead,
  type DraftVerdict,
  type FiveAxisCompAudit,
} from "@/lib/pro-coach";
import type { Locale, TeamDossier } from "@/lib/types";

interface DraftVerdictCardProps {
  gameNumber: number;
  verdict?: DraftVerdict;
  fiveAxis?: FiveAxisCompAudit;
  bot2v2Read?: Bot2v2MatchupRead | null;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  seriesFormat: "bo1" | "bo3" | "bo5";
  seriesScore: { our: number; opp: number };
  onCopyDraftReview?: () => void;
  onResetSeries?: () => void;
  onRecordResult: (ourWon: boolean) => void;
  locale: Locale;
}

/** The only comp judgement on a finished draft: three lines, with everything else under one Details. */
export const DraftVerdictCard = memo(function DraftVerdictCard({
  gameNumber,
  verdict,
  fiveAxis,
  bot2v2Read,
  ourTeam,
  oppTeam,
  seriesFormat,
  seriesScore,
  onCopyDraftReview,
  onResetSeries,
  onRecordResult,
  locale,
}: DraftVerdictCardProps) {
  const ourLabel = shortTeamLabel(ourTeam, oppTeam, "Us");
  const oppLabel = shortTeamLabel(oppTeam, ourTeam, "Opp");
  const rows = verdict
    ? [
        {
          id: "win-condition",
          label: "Win Condition",
          main: verdict.winCondition.headline.includes(verdict.winCondition.archetype)
            ? verdict.winCondition.headline
            : `${verdict.winCondition.archetype}: ${verdict.winCondition.headline}`,
          sub: verdict.winCondition.plan,
          tone: "text-white",
        },
        {
          id: "biggest-risk",
          label: "Biggest Risk",
          main:
            verdict.biggestRisk.source === "structural_risk"
              ? `${verdict.biggestRisk.level}: ${verdict.biggestRisk.text}`
              : verdict.biggestRisk.text,
          sub: "",
          tone: verdict.biggestRisk.source === "none" ? "text-white" : "text-[#FDA4AF]",
        },
        {
          id: "first-job",
          label: verdict.firstJob.basis === "draft" ? "First In-Game Job" : "Opponent Habit: First Gank",
          main: verdict.firstJob.call,
          sub: `${oppLabel} — ${verdict.firstJob.evidence}`,
          tone: "text-white",
        },
      ]
    : [];

  return (
    <div
      data-tour="draft-ai-call"
      data-testid="draft-verdict-card"
      className="scroll-mt-24 bento-card rounded-2xl p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="inline-flex items-center gap-2 font-broadcast text-[24px] font-bold uppercase text-white leading-none">
            <Trophy className="h-5 w-5 text-[#38BDF8]" />
            <span>Game {gameNumber} Draft Verdict</span>
          </h2>
          <p className="mt-1 text-[12px] text-[#94A3B8]">
            Coach read from comp rules. Win% is learned separately and does not use it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onCopyDraftReview && (
            <button
              type="button"
              onClick={onCopyDraftReview}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-white/[0.06] px-2.5 py-1.5 text-[12px] font-semibold text-white whitespace-nowrap hover:bg-white/[0.14] cursor-pointer"
            >
              <ClipboardCopy className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{t(locale, "draft_review_copy_btn")}</span>
            </button>
          )}
          {(() => {
            const winsToClinch = seriesFormat === "bo1" ? 1 : seriesFormat === "bo3" ? 2 : 3;
            const isSeriesOver =
              seriesScore.our >= winsToClinch || seriesScore.opp >= winsToClinch;
            if (isSeriesOver) {
              const weWonSeries = seriesScore.our >= winsToClinch;
              return (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    data-testid="series-complete-badge"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-bold ${
                      weWonSeries
                        ? "border-[#10B981]/40 bg-[#10B981]/18 text-[#6EE7B7]"
                        : "border-[#F43F5E]/40 bg-[#F43F5E]/18 text-[#FDA4AF]"
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {seriesFormat.toUpperCase()} Series Complete ({seriesScore.our}–{seriesScore.opp})
                    </span>
                  </span>
                  {onResetSeries && (
                    <button
                      type="button"
                      onClick={onResetSeries}
                      className="tactical-btn rounded-xl border border-white/[0.16] bg-white/[0.08] px-2.5 py-1.5 text-[12px] font-semibold text-white hover:bg-white/[0.16] cursor-pointer"
                    >
                      New Series
                    </button>
                  )}
                </div>
              );
            }
            return (
              <>
                <button
                  type="button"
                  onClick={() => onRecordResult(true)}
                  className="tactical-btn rounded-xl bg-[#10B981]/20 border border-[#10B981]/35 px-2.5 py-1.5 text-[12px] font-semibold text-[#34D399] whitespace-nowrap hover:bg-[#10B981]/30 cursor-pointer"
                >
                  {t(locale, "next_game_our_win")}
                </button>
                <button
                  type="button"
                  onClick={() => onRecordResult(false)}
                  className="tactical-btn rounded-xl bg-[#F43F5E]/18 border border-[#F43F5E]/35 px-2.5 py-1.5 text-[12px] font-semibold text-[#FDA4AF] whitespace-nowrap hover:bg-[#F43F5E]/28 cursor-pointer"
                >
                  {t(locale, "next_game_opp_win")}
                </button>
              </>
            );
          })()}
        </div>
      </div>

      <dl className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
        {rows.map((row) => (
          <div
            key={row.id}
            data-testid={`verdict-${row.id}`}
            className="grid grid-cols-1 gap-x-4 gap-y-1 py-3 sm:grid-cols-[140px_minmax(0,1fr)]"
          >
            <dt className="text-[12px] font-semibold text-[#94A3B8]">{row.label}</dt>
            <dd className="min-w-0">
              <div className={`text-[14px] font-semibold leading-snug ${row.tone}`}>{row.main}</div>
              {row.sub && <p className="mt-0.5 text-[12.5px] leading-snug text-[#CBD5E1]">{row.sub}</p>}
            </dd>
          </div>
        ))}
      </dl>

      {fiveAxis && fiveAxis.ready && (
        <details data-testid="verdict-details">
          <summary className="cursor-pointer select-none text-[12px] font-semibold text-[#7DD3FC] hover:text-white">
            Details: 5-axis comparison, bot lane and other warnings
          </summary>
          <div className="mt-3 space-y-3 text-[12px] text-[#CBD5E1]">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums">
              {fiveAxis.axes.map((ax) => {
                const ourBorder = "border-[#10B981]/40 bg-[#10B981]/[0.09]";
                const oppBorder = "border-[#F43F5E]/40 bg-[#F43F5E]/[0.09]";
                const ourNumText = "text-[#6EE7B7]";
                const oppNumText = "text-[#FDA4AF]";
                const ourBarBg = "bg-[#10B981]";
                const oppBarBg = "bg-[#F43F5E]";
                return (
                <div
                  key={ax.key}
                  className={`rounded-xl border px-2.5 py-2 space-y-1.5 ${
                    ax.winner === "ours"
                      ? ourBorder
                      : ax.winner === "opp"
                        ? oppBorder
                        : "border-white/[0.08] bg-white/[0.025]"
                  }`}
                >
                  <div className="text-[12px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                    {ax.label}
                  </div>
                  <div className="flex items-center justify-between gap-1 font-mono text-[12.5px] font-bold">
                    <span className={ax.winner === "ours" ? ourNumText : "text-white"}>
                      {ax.ourScore.toFixed(1)}
                    </span>
                    <span className="text-[12px] font-normal text-[#64748B] shrink-0">vs</span>
                    <span className={ax.winner === "opp" ? oppNumText : "text-[#CBD5E1]"}>
                      {ax.oppScore.toFixed(1)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${ourBarBg}`}
                        style={{ width: `${Math.min(100, ax.ourScore * 10)}%` }}
                      />
                    </div>
                    <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${oppBarBg}`}
                        style={{ width: `${Math.min(100, ax.oppScore * 10)}%` }}
                      />
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                <strong className="text-white">{ourLabel}:</strong> {fiveAxis.executionDifficulty.oursLabel}
              </span>
              <span>
                <strong className="text-white">{oppLabel}:</strong> {fiveAxis.executionDifficulty.oppLabel}
              </span>
              {fiveAxis.synergyAudit?.ready && (
                <span className="tabular-nums">
                  <strong className="text-white">5v5 synergy:</strong>{" "}
                  {fiveAxis.synergyAudit.ours.score.toFixed(1)} vs {fiveAxis.synergyAudit.opp.score.toFixed(1)}
                </span>
              )}
            </div>
            {bot2v2Read && (
              <p>
                <strong className="text-white">Bot 2v2 ({bot2v2Read.verdictBadge}):</strong> {bot2v2Read.summaryLine}
              </p>
            )}
            {verdict && verdict.otherWarnings.length > 0 && (
              <ul data-testid="verdict-other-warnings" className="space-y-1">
                {verdict.otherWarnings.map((w) => (
                  <li key={`${w.side}-${w.text}`}>
                    <strong className="text-white">{w.side === "our" ? ourLabel : oppLabel}:</strong> {w.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}
    </div>
  );
});
