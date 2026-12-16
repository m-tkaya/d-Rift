"use client";

import React from "react";
import { CheckCircle2, Database, GitCompare, ShieldCheck } from "lucide-react";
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
      name:
        locale === "tr"
          ? "DraftEdge Full (Koç DNA + 2v2 Sinerji + Counter + Açık Rol Sıkıştırma + Sıcak Form)"
          : "DraftEdge Full (Coach DNA + 2v2 Synergy + Counter + Open-Role Pinch + Hot Form)",
      m: na.draftedge_full,
      highlight: true,
    },
    {
      name:
        locale === "tr"
          ? "Takım Alışkanlığı & Oyuncu Konforu Baz Modeli (Açık Rol Filtreli)"
          : "Team-Habit & Player-Comfort Baseline (Open-Role Filtered)",
      m: na.team_habit_only,
      highlight: false,
    },
    {
      name:
        locale === "tr"
          ? "Aktif Yama Metası Baz Modeli (Son 90 Maçlık Pencere)"
          : "Active Patch-Meta Presence Baseline (Trailing 90-Game Window)",
      m: na.patch_meta_only,
      highlight: false,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Header Banner */}
      <section className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-[#EEF2F8]">
            <ShieldCheck className="h-4 w-4 text-[#10B981]" />
            <span>{t(locale, "validation_heading")}</span>
          </h2>
          <span className="rounded-[3px] border border-[#10B981]/40 bg-[#10B981]/10 px-2 py-0.5 font-mono text-[11px] text-[#6EE7B7] tabular-nums">
            Zero Future Leakage Verified (pytest) · Built in {report.build_seconds}s
          </span>
        </div>
        <p className="mt-1.5 max-w-[74ch] text-[13px] text-[#9BA8BE]">
          {t(locale, "zero_leakage_note")}
        </p>
      </section>

      {/* Next-Action Holdout Benchmark Table */}
      <section className="rounded-[6px] border border-[#222B3B] bg-[#111620]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2736] px-4 py-3">
          <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-[#EEF2F8]">
            <GitCompare className="h-4 w-4 text-[#00AEEF]" />
            <span>
              {locale === "tr"
                ? `2026 Holdout Sıradaki Pick / Ban Tahmini (${numFmt(na.draftedge_full.actions_n)} Hamle)`
                : `2026 Holdout Next-Pick / Next-Ban Prediction (${numFmt(na.draftedge_full.actions_n)} Actions)`}
            </span>
          </h3>
          <span className="font-mono text-[11px] text-[#8D9DB5] tabular-nums">
            {locale === "tr"
              ? "1.000 Tekrarlı %95 Bootstrap Güven Aralığı"
              : "1,000-Resample Seeded 95% Bootstrap Confidence Intervals"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[780px] w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[#1E2736] bg-[#0E131C] font-mono text-[11px] uppercase text-[#8D9DB5]">
                <th className="px-4 py-2.5 font-medium">Policy / Model</th>
                <th className="px-4 py-2.5 font-medium">Top-1</th>
                <th className="px-4 py-2.5 font-medium">Top-3</th>
                <th className="px-4 py-2.5 font-medium">Top-5 (95% CI)</th>
                <th className="px-4 py-2.5 font-medium">Picks Top-5</th>
                <th className="px-4 py-2.5 font-medium">Bans Top-5</th>
                <th className="px-4 py-2.5 font-medium">Fearless G3–5 Top-5</th>
                <th className="px-4 py-2.5 font-medium">Mean Log-Loss</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2230] font-mono tabular-nums">
              {rows.map((r) => (
                <tr
                  key={r.name}
                  className={r.highlight ? "bg-[#00AEEF]/8 text-[#EEF2F8]" : "text-[#B8C4D9]"}
                >
                  <td className="px-4 py-3 font-sans font-medium">{r.name}</td>
                  <td className="px-4 py-3">{(r.m.top1 * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3">{(r.m.top3 * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3 font-semibold text-[#5CE1FF]">
                    {(r.m.top5 * 100).toFixed(1)}%{" "}
                    <span className="font-normal text-[#7D8CA3]">
                      [{(r.m.top5_ci95[0] * 100).toFixed(1)}–{(r.m.top5_ci95[1] * 100).toFixed(1)}%]
                    </span>
                  </td>
                  <td className="px-4 py-3">{(r.m.picks_top5 * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3">{(r.m.bans_top5 * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3 text-[#FCD34D]">
                    {(r.m.fearless_g3_plus_top5 * 100).toFixed(1)}%{" "}
                    <span className="text-[11px] text-[#7D8CA3]">
                      (n={r.m.fearless_g3_plus_actions_n})
                    </span>
                  </td>
                  <td className="px-4 py-3">{r.m.logloss.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Split: Elo-Deconfounded Outcome Calibration + Official GRID Data Hygiene Audit */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-4">
          <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-[#EEF2F8]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            <span>Elo-Deconfounded Draft Edge Calibration (2026 Holdout, n={oc.holdout_games_2026})</span>
          </h3>
          <p className="mt-1 text-[12.5px] text-[#9BA8BE]">
            {locale === "tr" ? (
              <>
                2026 öncesi {numFmt(oc.train_games_pre2026)} pro maç üzerinde eğitildi (
                <code className="rounded bg-[#182234] px-1 py-0.5 font-mono text-[11px] text-[#7CE7FF]">
                  K=24
                </code>{" "}
                kronolojik Takım Elo puanı 5 Draft Edge bileşeninden ayrıştırıldı) ve 2026&apos;daki{" "}
                {numFmt(oc.holdout_games_2026)} maçta örneklem dışı test edildi.
              </>
            ) : (
              <>
                Trained strictly on {numFmt(oc.train_games_pre2026)} pre-2026 pro matches (
                <code className="rounded bg-[#182234] px-1 py-0.5 font-mono text-[11px] text-[#7CE7FF]">
                  K=24
                </code>{" "}
                chronological Team Elo separated from the 5 additive Draft Edge features) and
                evaluated out-of-sample on {numFmt(oc.holdout_games_2026)} games from 2026.
              </>
            )}
          </p>

          <div className="mt-3 divide-y divide-[#1A2230] border-t border-[#1E2736] font-mono text-[12px] tabular-nums">
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#9BA8BE]">Map-Side Only Reference</span>
              <span>
                Log-Loss {oc.side_baseline_logloss.toFixed(4)} · Brier {oc.side_baseline_brier.toFixed(4)}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#B8C4D9]">Pre-Game Team Elo + 2026 First Selection</span>
              <span>
                Log-Loss {oc.elo_plus_first_selection_logloss.toFixed(4)} · Brier{" "}
                {oc.elo_plus_first_selection_brier.toFixed(4)}
              </span>
            </div>
            <div className="flex justify-between py-2 font-semibold text-[#6EE7B7]">
              <span className="font-sans">DraftEdge Full (Elo + 5 Draft Edge Components)</span>
              <span>
                Log-Loss {oc.draftedge_full_logloss.toFixed(4)} · Brier{" "}
                {oc.draftedge_full_brier.toFixed(4)} ({(oc.draftedge_holdout_accuracy * 100).toFixed(1)}% Acc)
              </span>
            </div>
          </div>
        </section>

        <section className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-4">
          <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-[#EEF2F8]">
            <Database className="h-4 w-4 text-[#00AEEF]" />
            <span>GRID Corpus Hygiene &amp; 2026 First Selection Empirical Audit</span>
          </h3>
          <div className="mt-3 divide-y divide-[#1A2230] border-t border-[#1E2736] font-mono text-[12px] tabular-nums">
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#9BA8BE]">Official GRID LoL Series Streams</span>
              <span className="text-[#EEF2F8]">
                {h.total_series_files} files → {h.valid_series_ingested} valid series
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#9BA8BE]">
                Valid Finished Games (
                <code className="rounded bg-[#182234] px-1 py-0.5 font-mono text-[11px] text-[#7CE7FF]">
                  session_valid = True
                </code>
                )
              </span>
              <span className="text-[#EEF2F8]">
                {numFmt(h.valid_finished_games)} ({h.excluded_invalid_session_rows} invalid rows excluded)
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#9BA8BE]">Complete 20-Action Pro Drafts</span>
              <span className="text-[#EEF2F8]">
                {numFmt(h.clean_20_action_draft_games)} ({h.partial_draft_action_games} partial penalty drafts flagged)
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#9BA8BE]">2026 Red-Side First Pick Frequency (First Selection Rule)</span>
              <span className="font-semibold text-[#FCD34D]">
                {(h.red_side_first_pick_rate_2026 * 100).toFixed(1)}% ({h.red_side_first_pick_games_2026}/{h.games_2026} games)
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="font-sans text-[#9BA8BE]">Players Mapped via 2-Pass Lane-Swap-Safe Role Inference</span>
              <span className="text-[#EEF2F8]">{report.role_inference.players_inferred} pro players</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
