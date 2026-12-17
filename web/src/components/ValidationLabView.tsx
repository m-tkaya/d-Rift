"use client";

import React from "react";
import { ArrowRight, CheckCircle2, Database, GitCompare, ShieldCheck } from "lucide-react";
import type { Locale, ValidationReportBundle } from "@/lib/types";
import { t } from "@/lib/i18n";

export function ValidationLabView({
  locale,
  report,
}: {
  locale: Locale;
  report: ValidationReportBundle;
}) {
  const h = report.hygiene;
  const na = report.backtest_2026.next_action_prediction;
  const oc = report.backtest_2026.outcome_draft_edge_model;

  const numFmt = (n: number) =>
    n.toLocaleString(locale === "tr" ? "tr-TR" : "en-US");

  const rows = [
    {
      title: "DraftEdge Full Ensemble",
      subtitle:
        locale === "tr"
          ? "Koç DNA + 2v2 Sinerji + Counter + Açık Rol Sıkıştırma + Sıcak Form"
          : "Coach DNA + 2v2 Synergy + Counter + Open-Role Pinch + Hot Form",
      m: na.draftedge_full,
      highlight: true,
      barColor: "bg-[#00AEEF]",
    },
    {
      title: locale === "tr" ? "Takım & Oyuncu Konfor Baz Modeli" : "Team-Habit & Comfort Baseline",
      subtitle:
        locale === "tr"
          ? "Açık rol kısıt çözücülü oyuncu havuzu"
          : "Open-role constraint-filtered roster habits",
      m: na.team_habit_only,
      highlight: false,
      barColor: "bg-[#64748B]",
    },
    {
      title: locale === "tr" ? "Aktif Yama Metası Baz Modeli" : "Active Patch-Meta Baseline",
      subtitle:
        locale === "tr"
          ? "Son 90 maçlık yama varlık oranı"
          : "Trailing 90-game active patch presence",
      m: na.patch_meta_only,
      highlight: false,
      barColor: "bg-[#3B4961]",
    },
  ];

  const liftOverMetaPts = ((na.draftedge_full.top5 - na.patch_meta_only.top5) * 100).toFixed(1);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Hero Quantitative Proof KPIs */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="tactical-panel rounded-[9px] p-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#7CE7FF]">
            2026 Holdout Top-5 Accuracy
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-[34px] font-bold leading-none text-white tabular-nums">
              {(na.draftedge_full.top5 * 100).toFixed(1)}%
            </span>
            <span className="font-mono text-[12px] font-semibold text-[#34D399] tabular-nums">
              +{liftOverMetaPts} pts vs Meta
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[#8898B3] tabular-nums">
            95% CI [{(na.draftedge_full.top5_ci95[0] * 100).toFixed(1)}–
            {(na.draftedge_full.top5_ci95[1] * 100).toFixed(1)}%] · {numFmt(na.draftedge_full.actions_n)} actions
          </div>
        </div>

        <div className="tactical-panel rounded-[9px] p-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#FCD34D]">
            Hard Fearless Game 3–5 Top-5
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-[34px] font-bold leading-none text-white tabular-nums">
              {(na.draftedge_full.fearless_g3_plus_top5 * 100).toFixed(1)}%
            </span>
            <span className="font-mono text-[11.5px] text-[#FCD34D] tabular-nums">
              n={numFmt(na.draftedge_full.fearless_g3_plus_actions_n)}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[#8898B3]">
            20–40 champions burned per game
          </div>
        </div>

        <div className="tactical-panel rounded-[9px] p-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#FF9296]">
            2026 Red-Side 1st Pick Rate
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-[34px] font-bold leading-none text-white tabular-nums">
              {(h.red_side_first_pick_rate_2026 * 100).toFixed(1)}%
            </span>
            <span className="font-mono text-[11.5px] text-[#9AA8BF] tabular-nums">
              {h.red_side_first_pick_games_2026}/{h.games_2026}g
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[#8898B3]">
            2026 First Selection decoupled rule
          </div>
        </div>

        <div className="tactical-panel rounded-[9px] p-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#34D399]">
            Walk-Forward Integrity
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-[34px] font-bold leading-none text-white tabular-nums">
              {numFmt(h.valid_finished_games)}
            </span>
            <span className="font-mono text-[11.5px] text-[#34D399]">0 Leakage</span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[#8898B3] tabular-nums">
            pytest verified · built in {report.build_seconds}s
          </div>
        </div>
      </section>

      {/* 2. Visual Benchmark Chart + Responsive Holdout Table */}
      <section className="tactical-panel overflow-hidden rounded-[10px]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1C2739] px-4 py-3.5">
          <div>
            <h2 className="flex items-center gap-2 font-display text-[20px] font-bold uppercase tracking-wide text-[#F8FAFC]">
              <GitCompare className="h-4 w-4 text-[#00AEEF]" />
              <span>{t(locale, "validation_heading")}</span>
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#8FA0BA]">{t(locale, "zero_leakage_note")}</p>
          </div>
          <span className="rounded-[5px] border border-[#10B981]/40 bg-[#10B981]/12 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#6EE7B7]">
            <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
            1,000-Resample 95% Bootstrap CIs
          </span>
        </div>

        {/* Visual Top-5 Bar Comparison */}
        <div className="grid grid-cols-1 gap-3 border-b border-[#192334] bg-[#0A0F17] p-4 md:grid-cols-3">
          {rows.map((r) => (
            <div
              key={r.title}
              className={`rounded-[7px] border p-3 ${
                r.highlight
                  ? "border-[#00AEEF]/45 bg-[#101B2B]"
                  : "border-[#1D293B] bg-[#0D131E]"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#F1F5FB]">{r.title}</span>
                <span className="font-mono text-[16px] font-bold text-[#7CE7FF] tabular-nums">
                  {(r.m.top5 * 100).toFixed(1)}%
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#182233]">
                <div
                  className={`h-full rounded-full ${r.barColor}`}
                  style={{ width: `${Math.min(100, r.m.top5 * 160)}%` }}
                />
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[10.5px] text-[#8898B3] tabular-nums">
                <span>Picks {(r.m.picks_top5 * 100).toFixed(1)}%</span>
                <span>Bans {(r.m.bans_top5 * 100).toFixed(1)}%</span>
                <span>LogLoss {r.m.logloss.toFixed(2)}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Clean Responsive Table */}
        <div className="overflow-x-auto">
          <table className="min-w-[680px] w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[#1C2739] bg-[#090D15] font-mono text-[10.5px] uppercase tracking-wider text-[#8898B3]">
                <th className="px-4 py-2.5 font-semibold">Policy / Model</th>
                <th className="px-3 py-2.5 font-semibold">Top-1</th>
                <th className="px-3 py-2.5 font-semibold">Top-3</th>
                <th className="px-3 py-2.5 font-semibold">Top-5 (95% CI)</th>
                <th className="px-3 py-2.5 font-semibold">Fearless G3–5</th>
                <th className="px-4 py-2.5 font-semibold text-right">Log-Loss</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172131] font-mono tabular-nums">
              {rows.map((r) => (
                <tr
                  key={r.title}
                  className={r.highlight ? "bg-[#00AEEF]/8 text-[#F8FAFC]" : "text-[#B8C6DC]"}
                >
                  <td className="px-4 py-3 font-sans">
                    <div className="font-semibold text-[#F1F5FB]">{r.title}</div>
                    <div className="text-[11px] text-[#8898B3]">{r.subtitle}</div>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{(r.m.top1 * 100).toFixed(1)}%</td>
                  <td className="px-3 py-3 whitespace-nowrap">{(r.m.top3 * 100).toFixed(1)}%</td>
                  <td className="px-3 py-3 whitespace-nowrap font-bold text-[#7CE7FF]">
                    {(r.m.top5 * 100).toFixed(1)}%{" "}
                    <span className="font-normal text-[11px] text-[#7D8EA8]">
                      [{(r.m.top5_ci95[0] * 100).toFixed(1)}–{(r.m.top5_ci95[1] * 100).toFixed(1)}%]
                    </span>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-[#FCD34D]">
                    {(r.m.fearless_g3_plus_top5 * 100).toFixed(1)}%
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-right">
                    {r.m.logloss.toFixed(3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Data Hygiene Funnel & Elo-Deconfounded Outcome Calibration */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="tactical-panel rounded-[10px] p-4">
          <h3 className="flex items-center gap-2 font-display text-[18px] font-bold uppercase tracking-wide text-[#F8FAFC]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>
              Elo-Deconfounded Draft Edge Calibration (n={oc.holdout_games_2026} Holdout Games)
            </span>
          </h3>
          <p className="mt-1 text-[12.5px] text-[#9AA8BF]">
            Trained strictly on {numFmt(oc.train_games_pre2026)} pre-2026 pro matches (
            <code className="rounded bg-[#162234] px-1.5 py-0.5 font-mono text-[11px] text-[#7CE7FF]">
              K=24
            </code>{" "}
            chronological Team Elo separated from the 5 additive Draft Edge components) and
            evaluated out-of-sample on {numFmt(oc.holdout_games_2026)} matches from 2026.
          </p>

          <div className="mt-3.5 space-y-2 font-mono text-[12px] tabular-nums">
            <div className="flex items-center justify-between rounded-[6px] border border-[#1D293B] bg-[#0B1018] px-3 py-2">
              <span className="font-sans text-[#9AA8BF]">Map-Side Only Reference</span>
              <span>
                LogLoss {oc.side_baseline_logloss.toFixed(4)} · Brier{" "}
                {oc.side_baseline_brier.toFixed(4)}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-[6px] border border-[#1D293B] bg-[#0B1018] px-3 py-2">
              <span className="font-sans text-[#C5D2E6]">Pre-Game Elo + 2026 First Selection</span>
              <span>
                LogLoss {oc.elo_plus_first_selection_logloss.toFixed(4)} · Brier{" "}
                {oc.elo_plus_first_selection_brier.toFixed(4)}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-[6px] border border-[#10B981]/45 bg-[#0C1D19] px-3 py-2 font-semibold text-[#6EE7B7]">
              <span className="font-sans">DraftEdge Full (Elo + 5 Draft Edge Factors)</span>
              <span>
                LogLoss {oc.draftedge_full_logloss.toFixed(4)} ·{" "}
                {(oc.draftedge_holdout_accuracy * 100).toFixed(1)}% Acc
              </span>
            </div>
          </div>
        </section>

        <section className="tactical-panel rounded-[10px] p-4">
          <h3 className="flex items-center gap-2 font-display text-[18px] font-bold uppercase tracking-wide text-[#F8FAFC]">
            <Database className="h-4 w-4 text-[#00AEEF]" />
            <span>GRID Telemetry Hygiene &amp; Rollback Pipeline</span>
          </h3>

          {/* Visual 4-Step Funnel */}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono tabular-nums">
            {[
              ["Series Streams", h.total_series_files],
              ["Raw Game Rows", h.total_lol_game_rows],
              ["Valid Finished", h.valid_finished_games],
              ["20-Act Drafts", h.clean_20_action_draft_games],
            ].map(([lbl, count], idx) => (
              <div
                key={String(lbl)}
                className="relative rounded-[6px] border border-[#1F2C40] bg-[#0B1018] p-2.5"
              >
                <div className="font-sans text-[10.5px] text-[#8898B3]">{String(lbl)}</div>
                <div className="mt-0.5 flex items-center justify-between text-[16px] font-bold text-[#F8FAFC]">
                  <span>{numFmt(Number(count))}</span>
                  {idx < 3 && <ArrowRight className="h-3.5 w-3.5 text-[#4A5D7A]" />}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 divide-y divide-[#172131] font-mono text-[11.5px] tabular-nums">
            <div className="flex justify-between py-1.5">
              <span className="font-sans text-[#9AA8BF]">
                Invalid / Unfinished / Dual-Session Deduped
              </span>
              <span className="text-[#E2EBF8]">
                {h.excluded_invalid_session_rows +
                  h.excluded_unfinished_rows +
                  h.deduped_dual_session_rows}{" "}
                excluded
              </span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="font-sans text-[#9AA8BF]">6-Player Roster Envelopes Filtered</span>
              <span className="text-[#E2EBF8]">{h.six_player_roster_filtered_sides} sides</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="font-sans text-[#9AA8BF]">
                2-Pass Spatial + Gold/Item Role Inference
              </span>
              <span className="text-[#7CE7FF]">
                {report.role_inference.players_inferred} pro players
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
