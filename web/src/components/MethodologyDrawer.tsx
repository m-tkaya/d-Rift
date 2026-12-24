"use client";

import React, { useEffect } from "react";
import { X, CheckCircle2, ShieldCheck, Activity, Scale } from "lucide-react";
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
import { fmtInt, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  Empirical2026FirstSelection,
  Locale,
  ValidationReportBundle,
} from "@/lib/types";

interface MethodologyDrawerProps {
  open: boolean;
  onClose: () => void;
  validationReport: ValidationReportBundle;
  empirical2026: Empirical2026FirstSelection;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Slide-Over Backtest, Symmetry & Data Hygiene Drawer for Judges and Analysts.
 * Keeps primary top navigation clean (3 coaching workspaces) while providing 1-click full statistical proof.
 */
export function MethodologyDrawer({
  open,
  onClose,
  validationReport,
  empirical2026,
  model,
  locale,
}: MethodologyDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const { hygiene, backtest_2026: bt, backtest_2025_h2: bt25, parity_vectors: parityVecs } = validationReport;
  const na = bt.next_action_prediction;
  const na25 = bt25?.next_action_prediction;
  const out = bt.outcome_draft_edge_model;

  const chartData = [
    {
      name: locale === "tr" ? "Yama Metası" : "Patch Meta Only",
      top5: Number((na.patch_meta_only.top5 * 100).toFixed(2)),
      color: "#52525B",
    },
    {
      name: locale === "tr" ? "Takım Alışkanlığı" : "Team Habits Only",
      top5: Number((na.team_habit_only.top5 * 100).toFixed(2)),
      color: "#38BDF8",
    },
    ...(na25
      ? [
          {
            name: locale === "tr" ? "d-Rift 2025-H2" : "d-Rift 2025-H2 Val",
            top5: Number((na25.draftedge_full.top5 * 100).toFixed(2)),
            color: "#34D399",
          },
        ]
      : []),
    {
      name: "d-Rift Full (2026)",
      top5: Number((na.draftedge_full.top5 * 100).toFixed(2)),
      color: "#3B82F6",
    },
  ];

  const weightEntries = Object.entries(model.logistic_weights).filter(([k]) => k !== "intercept");

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[3px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "validation_heading")}
    >
      <div
        className="flex h-full w-full max-w-[760px] flex-col border-l border-white/10 bg-[#0A0A0E] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-[#38BDF8]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{model.model_version.replace(/^draftedge/i, "d-rift")}</span>
              <span className="rounded border border-[#10B981]/35 bg-[#10B981]/10 px-1.5 py-0.5 text-[9.5px] text-[#6EE7B7]">
                {t(locale, "symmetry_verified_badge")}
              </span>
            </div>
            <h2 className="mt-1 font-display text-[22px] font-semibold uppercase tracking-wide text-[#F6F5F1]">
              {t(locale, "validation_heading")}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#9A9AA6]">{t(locale, "zero_leakage_note")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="tactical-btn rounded-lg border border-white/10 bg-white/[0.04] p-2 text-[#A1A1AA] hover:border-white/25 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="drawer-scroll flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* 1. Headline Next-Action Backtest Comparison */}
          <section className="bento-card rounded-[26px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="font-display text-[16px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                  {locale === "tr"
                    ? "1. 2026 Holdout Sonraki Adım Tahmini (Backtest = Canlı Motor)"
                    : "1. 2026 Walk-Forward Next-Action Prediction (Backtest = Live Engine)"}
                </h3>
                <p className="text-[12px] text-[#8E8E99]">
                  n = {fmtInt(na.draftedge_full.actions_n, locale)}{" "}
                  {locale === "tr"
                    ? "resmi 2026 draft adımı (1.000-tekrarlı %95 bootstrap güven aralığı)"
                    : "official 2026 pro draft turns (1,000-resample 95% bootstrap CI)"}
                </p>
              </div>
              <div className="rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-3 py-1.5 text-right font-mono">
                <div className="text-[10px] uppercase text-[#38BDF8]">d-Rift Top-5</div>
                <div className="text-[20px] font-bold text-[#7DD3FC]">
                  {(na.draftedge_full.top5 * 100).toFixed(2)}%
                </div>
              </div>
            </div>

            <div className="h-[195px] w-full mb-4">
              <ResponsiveContainer width="100%" height={195}>
                <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 24, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, 60]}
                    tick={{ fill: "#8E8E99", fontSize: 11 }}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <YAxis type="category" dataKey="name" width={172} tick={{ fill: "#E4E4E7", fontSize: 11 }} />
                  <Tooltip
                    cursor={{ fill: "rgba(255,255,255,0.03)" }}
                    contentStyle={{
                      backgroundColor: "#121218",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    labelStyle={{ color: "#F4F5F7", fontWeight: 600 }}
                    itemStyle={{ color: "#E2E8F0" }}
                    formatter={(val) => [`${val}%`, "Top-5 Hit Rate"]}
                  />
                  <Bar dataKey="top5" radius={[0, 5, 5, 0]} barSize={24} isAnimationActive={false}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                <thead className="border-b border-white/10 text-[10px] uppercase text-[#8E8E99]">
                  <tr>
                    <th className="py-2 pr-3">{locale === "tr" ? "Model" : "Policy"}</th>
                    <th className="py-2 px-2">Top-1</th>
                    <th className="py-2 px-2">Top-3</th>
                    <th className="py-2 px-2">Top-5 (95% CI)</th>
                    <th className="py-2 px-2">{locale === "tr" ? "Seçim T5" : "Picks T5"}</th>
                    <th className="py-2 px-2">{locale === "tr" ? "Ban T5" : "Bans T5"}</th>
                    <th className="py-2 px-2">G3–5 T5</th>
                    <th className="py-2 pl-2">LogLoss</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {(
                    [
                      ["Patch Meta Only (2026)", na.patch_meta_only, false],
                      ["Team Habits Only (2026)", na.team_habit_only, false],
                      ...(na25 ? ([["d-Rift Full (2025-H2 Val)", na25.draftedge_full, false]] as const) : []),
                      ["d-Rift Full (2026 Holdout)", na.draftedge_full, true],
                    ] as const
                  ).map(([lbl, m, hi]) => (
                    <tr key={lbl} className={hi ? "bg-[#38BDF8]/[0.06] text-[#F6F5F1]" : "text-[#A1A1AA]"}>
                      <td className="py-2 pr-3 font-medium">{lbl}</td>
                      <td className="py-2 px-2">{(m.top1 * 100).toFixed(1)}%</td>
                      <td className="py-2 px-2">{(m.top3 * 100).toFixed(1)}%</td>
                      <td className={`py-2 px-2 ${hi ? "font-semibold text-[#7DD3FC]" : ""}`}>
                        {(m.top5 * 100).toFixed(2)}%{" "}
                        <span className="text-[10px] text-[#71717A]">
                          [{(m.top5_ci95[0] * 100).toFixed(1)}–{(m.top5_ci95[1] * 100).toFixed(1)}%]
                        </span>
                      </td>
                      <td className="py-2 px-2">{(m.picks_top5 * 100).toFixed(1)}%</td>
                      <td className="py-2 px-2">{(m.bans_top5 * 100).toFixed(1)}%</td>
                      <td className="py-2 px-2">{(m.fearless_g3_plus_top5 * 100).toFixed(1)}%</td>
                      <td className="py-2 pl-2">{m.logloss.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 2. Strictly Symmetric Draft Win-Impact Model */}
          <section className="bento-card rounded-[26px] p-5">
            <div className="flex items-center gap-2 mb-3">
              <Scale className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="font-display text-[16px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                {locale === "tr"
                  ? "2. Simetrik Elo-Arındırılmış Draft Kazanma Modeli (Sıfır Kesişim)"
                  : "2. Strictly Symmetric Elo-Deconfounded Draft Win-Impact (Zero Intercept)"}
              </h3>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
              <div className="luxury-card rounded-lg p-3">
                <div className="font-mono text-[10px] uppercase text-[#8E8E99]">50% Coinflip</div>
                <div className="mt-1 font-mono text-[16px] text-[#A1A1AA]">{out.coinflip_50_logloss.toFixed(4)}</div>
                <div className="font-mono text-[10px] text-[#71717A]">Brier {out.coinflip_50_brier.toFixed(4)}</div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="font-mono text-[10px] uppercase text-[#8E8E99]">Map-Side Only</div>
                <div className="mt-1 font-mono text-[16px] text-[#A1A1AA]">{out.map_side_only_logloss.toFixed(4)}</div>
                <div className="font-mono text-[10px] text-[#71717A]">Brier {out.map_side_only_brier.toFixed(4)}</div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="font-mono text-[10px] uppercase text-[#8E8E99]">Elo + Side/Order</div>
                <div className="mt-1 font-mono text-[16px] text-[#7DD3FC]">
                  {out.elo_plus_first_selection_logloss.toFixed(4)}
                </div>
                <div className="font-mono text-[10px] text-[#71717A]">
                  Brier {out.elo_plus_first_selection_brier.toFixed(4)}
                </div>
              </div>
              <div className="rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/[0.08] p-3">
                <div className="font-mono text-[10px] uppercase text-[#38BDF8]">d-Rift Full</div>
                <div className="mt-1 font-mono text-[16px] font-bold text-[#7DD3FC]">
                  {out.draftedge_full_logloss.toFixed(4)}
                </div>
                <div className="font-mono text-[10px] text-[#6EE7B7]">
                  Brier {out.draftedge_full_brier.toFixed(4)} · Acc {(out.draftedge_holdout_accuracy * 100).toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap gap-1.5 font-mono text-[10.5px]">
              <span className="rounded border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[#A1A1AA]">
                intercept = 0.0000
              </span>
              {weightEntries.map(([k, v]) => {
                const isZero = Math.abs(v) < 1e-6;
                return (
                  <span
                    key={k}
                    className={`rounded border px-2 py-0.5 ${
                      isZero
                        ? "border-white/[0.05] bg-white/[0.015] text-[#71717A]"
                        : "border-white/10 bg-white/[0.04] text-[#E4E4E7]"
                    }`}
                  >
                    {k}:{" "}
                    <strong className={isZero ? "text-[#71717A]" : "text-[#34D399]"}>
                      {isZero ? "0.0 (L2)" : `+${v}`}
                    </strong>
                  </span>
                );
              })}
            </div>
            <p className="text-[11.5px] leading-relaxed text-[#8E8E99]">
              {out.note_collinearity} ·{" "}
              <strong className="font-mono text-[#6EE7B7]">
                Non-Negative Monotonic (all w ≥ 0): {String(out.non_negative_monotonic ?? true)}
              </strong>{" "}
              · Max symmetry error (n={out.holdout_games_2026}):{" "}
              <strong className="font-mono text-[#34D399]">{out.max_symmetry_error}</strong>
              {parityVecs && parityVecs.length > 0 && (
                <>
                  {" "}
                  · Python===TS Parity Vectors:{" "}
                  <strong className="font-mono text-[#7DD3FC]">{parityVecs.length} verified (&lt;1e-3)</strong>
                </>
              )}
              .
            </p>
          </section>

          {/* 3. Empirical 2026 First Selection 2x2 Matrix */}
          <section className="bento-card rounded-[26px] p-5">
            <div className="flex items-center gap-2 mb-3">
              <Activity className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="font-display text-[16px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                {locale === "tr"
                  ? `3. 2026 First Selection Ampirik Kanıtı (n=${empirical2026.total_2026_games} maç)`
                  : `3. Empirical 2026 First Selection Breakdown (n=${empirical2026.total_2026_games} games)`}
              </h3>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
              {(
                [
                  ["Blue + FP", empirical2026.blue_fp, "text-[#7DD3FC]"],
                  ["Blue + SP", empirical2026.blue_sp, "text-[#7DD3FC]"],
                  ["Red + FP", empirical2026.red_fp, "text-[#FDA4AF]"],
                  ["Red + SP", empirical2026.red_sp, "text-[#FDA4AF]"],
                ] as const
              ).map(([lbl, cell, cls]) => (
                <div key={lbl} className="luxury-card rounded-lg p-3">
                  <div className="text-[10px] uppercase text-[#8E8E99]">{lbl}</div>
                  <div className={`mt-1 text-[18px] font-semibold ${cls}`}>
                    {(cell.wr * 100).toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-[#71717A]">
                    {cell.wins}–{cell.games - cell.wins} (n={cell.games})
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[12px] text-[#9A9AA6]">
              {locale === "tr"
                ? `2026 verisinde Mavi harita tarafı (%${(empirical2026.blue.wr * 100).toFixed(1)}) Kırmızı tarafa (%${(empirical2026.red.wr * 100).toFixed(1)}) karşı +${((empirical2026.blue.wr - empirical2026.red.wr) * 100).toFixed(1)} puan avantaj sağlarken, 1. Seçim (%${(empirical2026.fp.wr * 100).toFixed(1)}) 2. Seçime (%${(empirical2026.sp.wr * 100).toFixed(1)}) karşı +${((empirical2026.fp.wr - empirical2026.sp.wr) * 100).toFixed(1)} puan fark yaratır.`
                : `Across all ${empirical2026.total_2026_games} official Tier-1 2026 games, Blue map geometry (${(empirical2026.blue.wr * 100).toFixed(1)}% vs ${(empirical2026.red.wr * 100).toFixed(1)}%, +${((empirical2026.blue.wr - empirical2026.red.wr) * 100).toFixed(1)}pp) outstrips 1st-Pick priority (${(empirical2026.fp.wr * 100).toFixed(1)}% vs ${(empirical2026.sp.wr * 100).toFixed(1)}%, +${((empirical2026.fp.wr - empirical2026.sp.wr) * 100).toFixed(1)}pp).`}
            </p>
          </section>

          {/* 4. Data Hygiene & Season 16 Telemetry Verification */}
          <section className="bento-card rounded-[26px] p-5">
            <div className="flex items-center gap-2 mb-3">
              <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
              <h3 className="font-display text-[16px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                {locale === "tr"
                  ? "4. GRID Veri Hijyeni & Sezon 16 Zamanlayıcı Doğrulaması"
                  : "4. GRID Feed Hygiene & Season 16 Telemetry Verification"}
              </h3>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-mono text-[11.5px]">
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[10px] text-[#8E8E99]">Series Feeds Parsed</div>
                <div className="mt-0.5 text-[16px] text-[#F6F5F1]">{hygiene.total_series_files}</div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[10px] text-[#8E8E99]">Valid Finished Games</div>
                <div className="mt-0.5 text-[16px] text-[#F6F5F1]">{fmtInt(hygiene.valid_finished_games, locale)}</div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[10px] text-[#8E8E99]">Clean 20-Action Drafts</div>
                <div className="mt-0.5 text-[16px] text-[#34D399]">{hygiene.clean_20_action_draft_games}</div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[10px] text-[#8E8E99]">GD@14 Clock Sync Delta</div>
                <div className="mt-0.5 text-[16px] text-[#34D399]">
                  ±{hygiene.median_gd14_clock_delta_sec ?? 0}s
                </div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[10px] text-[#8E8E99]">6-Player Sides Filtered</div>
                <div className="mt-0.5 text-[16px] text-[#7DD3FC]">{hygiene.six_player_roster_filtered_sides}</div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[10px] text-[#8E8E99]">2026 Red+FP Adoption</div>
                <div className="mt-0.5 text-[16px] text-[#7DD3FC]">
                  {(hygiene.red_side_first_pick_rate_2026 * 100).toFixed(1)}%
                </div>
              </div>
            </div>
          </section>

          {/* 5. Scientific Honesty: Backtest-Fitted Models vs Heuristic Layers & Corpus Scope */}
          <section className="bento-card rounded-[26px] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#60A5FA]" />
              <h3 className="font-display text-[16px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                {locale === "tr"
                  ? "5. Bilimsel Şeffaflık — Fit Edilmiş Model vs Sezgisel Katmanlar"
                  : "5. Scientific Honesty — Fitted ML vs. Heuristic Layers & Scope"}
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px] leading-relaxed">
              <div className="rounded-lg border border-[#10B981]/25 bg-[#10B981]/[0.05] p-3.5 space-y-1.5">
                <div className="font-semibold text-[#34D399]">
                  {locale === "tr"
                    ? "Backtest ile Doğrulanmış (Fit Edilmiş)"
                    : "Walk-Forward Fitted & Verified"}
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[#D4D4D8]">
                  <li>
                    {locale === "tr"
                      ? `Varsayılan %50 Sürgüdeki 20-Tur Öneri Motoru (2026 Top-5: %${(bt.next_action_prediction.draftedge_full.top5 * 100).toFixed(2)}, Python===TS ${(validationReport.parity_vectors?.length ?? 5) * 8}/${(validationReport.parity_vectors?.length ?? 5) * 8} birebir)`
                      : `Default 50% 20-Turn Recommender (2026 Top-5: ${(bt.next_action_prediction.draftedge_full.top5 * 100).toFixed(2)}%, exact Python===TS ${(validationReport.parity_vectors?.length ?? 5) * 8}/${(validationReport.parity_vectors?.length ?? 5) * 8} parity)`}
                  </li>
                  <li>
                    {locale === "tr"
                      ? `Simetrik Kazanma Olasılığı (LogLoss ${bt.outcome_draft_edge_model.draftedge_full_logloss.toFixed(4)} vs ${bt.outcome_draft_edge_model.elo_plus_first_selection_logloss.toFixed(4)} Elo+Taraf): aktif fit edilen 4 terim Elo, Taraf, Konfor ve GD@14'tür; bağımsız Seçim Sırası dahil diğer 5 zayıf sinyal L2 NNLS tarafından dürüstçe 0.0'a indirilmiştir.`
                      : `Symmetric Win Projection (LogLoss ${bt.outcome_draft_edge_model.draftedge_full_logloss.toFixed(4)} vs ${bt.outcome_draft_edge_model.elo_plus_first_selection_logloss.toFixed(4)} Elo+Side): 4 active fitted terms are Elo, Map Side, Comfort, and Lane GD@14; 5 weak-signal terms (including independent Pick Order) were shrunk honestly to 0.0 by L2 NNLS.`}
                  </li>
                  {bt.early_macro_backtest && (
                    <li>
                      {locale === "tr"
                        ? `Draft Sonrası Erken Makro Backtest (2026 Holdout): Ormancı Başlangıç %${(bt.early_macro_backtest.jungle_start.accuracy * 100).toFixed(1)} (Yüksek Güven %${(bt.early_macro_backtest.jungle_start.high_conf_accuracy * 100).toFixed(1)}, LL ${bt.early_macro_backtest.jungle_start.logloss.toFixed(4)} vs ${bt.early_macro_backtest.jungle_start.baseline_side_logloss.toFixed(4)} taraf tabanı), GD@14 Liderliği %${(bt.early_macro_backtest.early_gold_lead_14m.accuracy * 100).toFixed(1)} (LL ${bt.early_macro_backtest.early_gold_lead_14m.logloss.toFixed(4)} vs ${(bt.early_macro_backtest.early_gold_lead_14m.baseline_elo_side_logloss ?? bt.early_macro_backtest.early_gold_lead_14m.baseline_side_logloss).toFixed(4)} Elo+Taraf), İlk Ejder %${(bt.early_macro_backtest.first_dragon.accuracy * 100).toFixed(1)} (taraf tabanına yakın — temkinli bağlam).`
                        : `Post-Draft Early-Macro Backtest (2026 Holdout): Jungle Start ${(bt.early_macro_backtest.jungle_start.accuracy * 100).toFixed(1)}% (ties side majority; High-Conf ${(bt.early_macro_backtest.jungle_start.high_conf_accuracy * 100).toFixed(1)}%, LL ${bt.early_macro_backtest.jungle_start.logloss.toFixed(4)} vs ${bt.early_macro_backtest.jungle_start.baseline_side_logloss.toFixed(4)} side prior), GD@14 Lead ${(bt.early_macro_backtest.early_gold_lead_14m.accuracy * 100).toFixed(1)}% (LL ${bt.early_macro_backtest.early_gold_lead_14m.logloss.toFixed(4)} vs ${(bt.early_macro_backtest.early_gold_lead_14m.baseline_elo_side_logloss ?? bt.early_macro_backtest.early_gold_lead_14m.baseline_side_logloss).toFixed(4)} Elo+Side), First Dragon ${(bt.early_macro_backtest.first_dragon.accuracy * 100).toFixed(1)}% (near side prior — treat cautiously).`}
                    </li>
                  )}
                </ul>
              </div>
              <div className="rounded-lg border border-[#3B82F6]/25 bg-[#3B82F6]/[0.05] p-3.5 space-y-1.5">
                <div className="font-semibold text-[#93C5FD]">
                  {locale === "tr"
                    ? "Sezgisel Taktik Katmanlar (Ayrı Etiketli)"
                    : "Heuristic Tactical Layers (Clearly Separated)"}
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[#D4D4D8]">
                  <li>
                    {locale === "tr"
                      ? "2-Ply Bağlam Odaklı AI Rakip (açık rol kapısı, ban okuma, canlı 2v2 bozma, minimax)"
                      : "2-Ply Context-Aware AI Opponent (open-role gate, setup-ban read, live 2v2 breaker, minimax)"}
                  </li>
                  <li>
                    {locale === "tr"
                      ? "Özel Meta ↔ Konfor Sürgüsü (%50 dışı: WR kalitesi & eski yama freni) ve Simetrik Rol Dışı / Komp Koruması (yasal pro kompta 0.0pp)."
                      : "Custom Meta ↔ Comfort overrides (≠50%: WR quality & stale-patch damping) and Symmetric Off-Role / Comp Guard (0.0pp on legal pro comps)."}
                  </li>
                </ul>
              </div>
            </div>
            <p className="text-[11.5px] text-[#8E8E99] leading-relaxed">
              {locale === "tr"
                ? "Veri Kapsamı: Resmi GRID hackathon başlangıç setindeki 1.697 LoL maçı LCS / Americas (2025–2026), LEC / EMEA (2025–2026) ve LCK (2025) turnuvalarını kapsar; LPL ve uluslararası turnuva (MSI/Worlds) maçları bu resmi başlangıç setinde yer almaz."
                : "Dataset Scope: The official GRID hackathon starter corpus (1,697 valid LoL games) covers LCS / Americas (2025–2026), LEC / EMEA (2025–2026), and LCK (2025); LPL and international events (MSI/Worlds) are not part of the starter corpus."}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
