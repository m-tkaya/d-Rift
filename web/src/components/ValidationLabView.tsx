"use client";

import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
      shortName: "DraftEdge Full",
      title: "DraftEdge Full Ensemble",
      subtitle:
        locale === "tr"
          ? "Koç DNA + 2v2 Sinerji + Counter + Açık Rol Sıkıştırma + Sıcak Form"
          : "Coach DNA + 2v2 Synergy + Counter + Open-Role Pinch + Hot Form",
      m: na.draftedge_full,
      highlight: true,
      fill: "#D4A853",
    },
    {
      shortName: "Team Habit",
      title: locale === "tr" ? "Takım & Oyuncu Konfor Baz Modeli" : "Team-Habit & Comfort Baseline",
      subtitle:
        locale === "tr"
          ? "Açık rol kısıt çözücülü oyuncu havuzu"
          : "Open-role constraint-filtered roster habits",
      m: na.team_habit_only,
      highlight: false,
      fill: "#71717A",
    },
    {
      shortName: "Patch Meta",
      title: locale === "tr" ? "Aktif Yama Metası Baz Modeli" : "Active Patch-Meta Baseline",
      subtitle:
        locale === "tr"
          ? "Son 90 maçlık yama varlık oranı"
          : "Trailing 90-game active patch presence",
      m: na.patch_meta_only,
      highlight: false,
      fill: "#3F3F46",
    },
  ];

  const chartData = rows.map((r) => ({
    name: r.shortName,
    top5: Number((r.m.top5 * 100).toFixed(1)),
    fearless: Number((r.m.fearless_g3_plus_top5 * 100).toFixed(1)),
    fill: r.fill,
  }));

  const liftOverMetaPts = ((na.draftedge_full.top5 - na.patch_meta_only.top5) * 100).toFixed(1);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Hero Quantitative Proof KPIs */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="tactical-panel rounded-[9px] p-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#F3D58D]">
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
          <div className="mt-1.5 font-mono text-[11px] text-[#8E8E99] tabular-nums">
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
            <span className="font-mono text-[11.5px] text-[#F3D58D] tabular-nums">
              n={numFmt(na.draftedge_full.fearless_g3_plus_actions_n)}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[#8E8E99]">
            20–40 champions burned per game
          </div>
        </div>

        <div className="tactical-panel rounded-[9px] p-4">
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#FDA4AF]">
            2026 Red-Side 1st Pick Rate
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-[34px] font-bold leading-none text-white tabular-nums">
              {(h.red_side_first_pick_rate_2026 * 100).toFixed(1)}%
            </span>
            <span className="font-mono text-[11.5px] text-[#A1A1AA] tabular-nums">
              {h.red_side_first_pick_games_2026}/{h.games_2026}g
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[#8E8E99]">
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
          <div className="mt-1.5 font-mono text-[11px] text-[#8E8E99] tabular-nums">
            pytest verified · built in {report.build_seconds}s
          </div>
        </div>
      </section>

      {/* 2. Recharts Holdout Benchmark + Responsive Table */}
      <section className="tactical-panel overflow-hidden rounded-[10px]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-4 py-3.5">
          <div>
            <h2 className="flex items-center gap-2 font-display text-[20px] font-bold uppercase tracking-wide text-white">
              <GitCompare className="h-4 w-4 text-[#D4A853]" />
              <span>{t(locale, "validation_heading")}</span>
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#A1A1AA]">{t(locale, "zero_leakage_note")}</p>
          </div>
          <span className="rounded-[5px] border border-[#10B981]/40 bg-[#10B981]/12 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#6EE7B7]">
            <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
            1,000-Resample 95% Bootstrap CIs
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 border-b border-white/8 bg-[#0E0E12] p-4 lg:grid-cols-12 lg:items-center">
          <div className="h-[190px] w-full lg:col-span-5">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
                <XAxis
                  type="number"
                  domain={[0, 60]}
                  unit="%"
                  tick={{ fill: "#A1A1AA", fontSize: 10, fontFamily: "var(--font-mono)" }}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={102}
                  tick={{ fill: "#F5F4F0", fontSize: 11, fontFamily: "var(--font-mono)" }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#14141A",
                    borderColor: "rgba(212,168,83,0.4)",
                    borderRadius: "6px",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="top5" name="Top-5 Hit Rate %" radius={[0, 4, 4, 0]}>
                  {chartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:col-span-7">
            {rows.map((r) => (
              <div
                key={r.title}
                className={`rounded-[8px] border p-3.5 ${
                  r.highlight
                    ? "border-[#D4A853]/55 bg-[#1B1710]"
                    : "border-white/8 bg-[#15151B]"
                }`}
              >
                <div className="text-[13px] font-semibold text-[#F5F4F0]">{r.title}</div>
                <div className="mt-1 font-display text-[28px] font-bold text-[#F3D58D] tabular-nums">
                  {(r.m.top5 * 100).toFixed(1)}%
                </div>
                <div className="mt-1 flex justify-between font-mono text-[10.5px] text-[#A1A1AA] tabular-nums">
                  <span>Picks {(r.m.picks_top5 * 100).toFixed(1)}%</span>
                  <span>Bans {(r.m.bans_top5 * 100).toFixed(1)}%</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[680px] w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-white/8 bg-[#0C0C10] font-mono text-[10.5px] uppercase tracking-wider text-[#A1A1AA]">
                <th className="px-4 py-2.5 font-semibold">Policy / Model</th>
                <th className="px-3 py-2.5 font-semibold">Top-1</th>
                <th className="px-3 py-2.5 font-semibold">Top-3</th>
                <th className="px-3 py-2.5 font-semibold">Top-5 (95% CI)</th>
                <th className="px-3 py-2.5 font-semibold">Fearless G3–5</th>
                <th className="px-4 py-2.5 font-semibold text-right">Log-Loss</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6 font-mono tabular-nums">
              {rows.map((r) => (
                <tr
                  key={r.title}
                  className={r.highlight ? "bg-[#D4A853]/10 text-white" : "text-[#D4D4D8]"}
                >
                  <td className="px-4 py-3 font-sans">
                    <div className="font-semibold text-[#F5F4F0]">{r.title}</div>
                    <div className="text-[11px] text-[#8E8E99]">{r.subtitle}</div>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{(r.m.top1 * 100).toFixed(1)}%</td>
                  <td className="px-3 py-3 whitespace-nowrap">{(r.m.top3 * 100).toFixed(1)}%</td>
                  <td className="px-3 py-3 whitespace-nowrap font-bold text-[#F3D58D]">
                    {(r.m.top5 * 100).toFixed(1)}%{" "}
                    <span className="font-normal text-[11px] text-[#8E8E99]">
                      [{(r.m.top5_ci95[0] * 100).toFixed(1)}–{(r.m.top5_ci95[1] * 100).toFixed(1)}%]
                    </span>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-[#34D399]">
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
          <h3 className="flex items-center gap-2 font-display text-[18px] font-bold uppercase tracking-wide text-white">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>
              Elo-Deconfounded Draft Edge Calibration (n={oc.holdout_games_2026} Holdout Games)
            </span>
          </h3>
          <p className="mt-1 text-[12.5px] text-[#A1A1AA]">
            Trained strictly on {numFmt(oc.train_games_pre2026)} pre-2026 pro matches (
            <code className="rounded bg-[#201C13] px-1.5 py-0.5 font-mono text-[11px] text-[#F3D58D]">
              K=24
            </code>{" "}
            chronological Team Elo separated from the 5 additive Draft Edge components) and
            evaluated out-of-sample on {numFmt(oc.holdout_games_2026)} matches from 2026.
          </p>

          <div className="mt-3.5 space-y-2 font-mono text-[12px] tabular-nums">
            <div className="flex items-center justify-between rounded-[6px] border border-white/8 bg-[#15151B] px-3 py-2">
              <span className="font-sans text-[#A1A1AA]">Map-Side Only Reference</span>
              <span>
                LogLoss {oc.side_baseline_logloss.toFixed(4)} · Brier{" "}
                {oc.side_baseline_brier.toFixed(4)}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-[6px] border border-white/8 bg-[#15151B] px-3 py-2">
              <span className="font-sans text-[#D4D4D8]">Pre-Game Elo + 2026 First Selection</span>
              <span>
                LogLoss {oc.elo_plus_first_selection_logloss.toFixed(4)} · Brier{" "}
                {oc.elo_plus_first_selection_brier.toFixed(4)}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-[6px] border border-[#10B981]/45 bg-[#0E1D17] px-3 py-2 font-semibold text-[#6EE7B7]">
              <span className="font-sans">DraftEdge Full (Elo + 5 Draft Edge Factors)</span>
              <span>
                LogLoss {oc.draftedge_full_logloss.toFixed(4)} ·{" "}
                {(oc.draftedge_holdout_accuracy * 100).toFixed(1)}% Acc
              </span>
            </div>
          </div>
        </section>

        <section className="tactical-panel rounded-[10px] p-4">
          <h3 className="flex items-center gap-2 font-display text-[18px] font-bold uppercase tracking-wide text-white">
            <Database className="h-4 w-4 text-[#D4A853]" />
            <span>GRID Telemetry Hygiene &amp; Rollback Pipeline</span>
          </h3>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono tabular-nums">
            {[
              ["Series Streams", h.total_series_files],
              ["Raw Game Rows", h.total_lol_game_rows],
              ["Valid Finished", h.valid_finished_games],
              ["20-Act Drafts", h.clean_20_action_draft_games],
            ].map(([lbl, count], idx) => (
              <div
                key={String(lbl)}
                className="relative rounded-[6px] border border-white/8 bg-[#15151B] p-2.5"
              >
                <div className="font-sans text-[10.5px] text-[#A1A1AA]">{String(lbl)}</div>
                <div className="mt-0.5 flex items-center justify-between text-[16px] font-bold text-white">
                  <span>{numFmt(Number(count))}</span>
                  {idx < 3 && <ArrowRight className="h-3.5 w-3.5 text-[#71717A]" />}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-3 divide-y divide-white/6 font-mono text-[11.5px] tabular-nums">
            <div className="flex justify-between py-1.5">
              <span className="font-sans text-[#A1A1AA]">
                Invalid / Unfinished / Dual-Session Deduped
              </span>
              <span className="text-[#E4E4E7]">
                {h.excluded_invalid_session_rows +
                  h.excluded_unfinished_rows +
                  h.deduped_dual_session_rows}{" "}
                excluded
              </span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="font-sans text-[#A1A1AA]">6-Player Roster Envelopes Filtered</span>
              <span className="text-[#E4E4E7]">{h.six_player_roster_filtered_sides} sides</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="font-sans text-[#A1A1AA]">
                2-Pass Spatial + Gold/Item Role Inference
              </span>
              <span className="text-[#F3D58D]">
                {report.role_inference.players_inferred} pro players
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
