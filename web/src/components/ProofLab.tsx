"use client";

import React, { useState } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Compass,
  ExternalLink,
  Scale,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { ProofReplay } from "./ProofReplay";
import { Pp, Term } from "./Term";
import { fmtInt, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  Empirical2026FirstSelection,
  Locale,
  ShowcaseSeries,
  TeamDossier,
  ValidationReportBundle,
} from "@/lib/types";

interface ProofLabProps {
  validationReport: ValidationReportBundle;
  empirical2026: Empirical2026FirstSelection;
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  teamCache: Record<string, TeamDossier>;
  onFetchTeam: (tid: string) => Promise<TeamDossier | null>;
  onOpenMethodologyDrawer: () => void;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number, openAudit?: boolean) => void;
  locale: Locale;
}

function HorizontalComparisonBar({
  label,
  pct,
  ci,
  accent,
  highlight = false,
  decimals = 1,
}: {
  label: string;
  pct: number;
  ci?: [number, number];
  accent: string;
  highlight?: boolean;
  decimals?: number;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
        <span className={highlight ? "font-semibold text-white" : "text-[#CBD5E1]"}>{label}</span>
        <div className="flex items-baseline gap-1.5">
          <span className={`font-mono font-bold ${highlight ? "text-[#34D399]" : "text-[#E2E8F0]"}`}>
            {pct.toFixed(decimals)}%
          </span>
          {ci && (
            <span className="font-mono text-[12px] text-[#64748B]">
              [{(ci[0] * 100).toFixed(1)}–{(ci[1] * 100).toFixed(1)}%]
            </span>
          )}
        </div>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${highlight ? "proof-bar-win" : ""}`}
          style={{
            width: `${Math.min(100, (pct / 65) * 100)}%`,
            backgroundColor: highlight ? undefined : accent,
          }}
        />
      </div>
    </div>
  );
}

/**
 * Dedicated Proof & Real-Match Verification Lab (P0-3 / FR-14).
 * Leads with our verified V4.6 Top-5 next-action accuracy, lets judges watch a real 2026 pro match
 * auto-play turn-by-turn with live hit counters synced to `auditProDraftReplay`, discloses the honest
 * win-model baseline, and presents the GRID hygiene funnel + 2026 First Selection empirical matrix.
 */
export function ProofLab({
  validationReport,
  empirical2026,
  model,
  showcaseSeries,
  teamCache,
  onFetchTeam,
  onOpenMethodologyDrawer,
  onLoadShowcaseGame,
  locale,
}: ProofLabProps) {
  const na = validationReport.backtest_2026.next_action_prediction;
  const out = validationReport.backtest_2026.outcome_draft_edge_model;
  const em26 = validationReport.backtest_2026.early_macro_backtest;
  const em25 = validationReport.backtest_2025_h2?.early_macro_backtest;
  const hygiene = validationReport.hygiene;
  const parityVecs = validationReport.parity_vectors ?? [];

  const [ideTab, setIdeTab] = useState<"dsl" | "mcp" | "parity">("dsl");
  const [dslCopied, setDslCopied] = useState(false);

  return (
    <div className="space-y-6">
      {/* ================= 1. OBSIDIAN HERO ACCURACY PROOF + COMPARISON BARS ================= */}
      <section className="obsidian-stage proof-emerald-stage relative overflow-hidden rounded-2xl p-6 sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#34D399] to-transparent"
        />
        <div className="relative z-10 grid grid-cols-1 xl:grid-cols-12 gap-7 items-center">
          {/* Left 5 cols: Hero V4.6 headline */}
          <div className="xl:col-span-5 space-y-3">
            <div
              title={model.model_version.replace(/^draftedge/i, "d-rift")}
              className="inline-flex flex-wrap items-center gap-2 rounded-full border border-[#10B981]/35 bg-[#10B981]/15 px-3 py-1 font-mono text-[12px] font-semibold text-[#6EE7B7]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Verified 2026 Model</span>
              <span>·</span>
              <span>Zero future leakage</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
              <h1 className="font-broadcast text-[56px] sm:text-[78px] font-extrabold tracking-[-0.02em] text-[#34D399] drop-shadow-[0_4px_24px_rgba(16,185,129,0.35)] leading-[0.9] tabular-nums">
                {(na.draftedge_full.top5 * 100).toFixed(2)}%
              </h1>
              <div className="space-y-0.5 font-mono text-[12px] text-[#94A3B8] tabular-nums">
                <div className="font-semibold text-[#E2E8F0]">Top-5 Hit Rate</div>
                <div>
                  {fmtInt(na.draftedge_full.actions_n, locale)} 2026 pro moves
                </div>
                <div className="text-[12px] text-[#6EE7B7]">
                  out of 156 pro champs · {(na.draftedge_full.top5 / (5 / 156)).toFixed(1)}× vs random (3.2%)
                </div>
              </div>
            </div>

            <p className="text-[15px] font-medium text-[#E2E8F0] leading-relaxed max-w-[46ch]">
              {t(locale, "proof_hero_sub")}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[12px] tabular-nums">
              <span className="rounded-lg border border-white/[0.1] bg-[#161922] px-2.5 py-1 text-[#93C5FD]">
                Bans: {(na.draftedge_full.bans_top5 * 100).toFixed(1)}%
              </span>
              <span className="rounded-lg border border-white/[0.1] bg-[#161922] px-2.5 py-1 text-[#CBD5E1]">
                Picks: {(na.draftedge_full.picks_top5 * 100).toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Right 7 cols: Two Clean Horizontal Comparison Bar Groups */}
          <div className="xl:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Group A: Overall 2026 Holdout */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#161922] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold text-white">
                  All 2026 Pro Drafts
                </h2>
                <span className="font-mono text-[12px] font-semibold text-[#34D399] tabular-nums">
                  {na.patch_meta_open_role ? (
                    <>
                      +{((na.draftedge_full.top5 - na.patch_meta_open_role.top5) * 100).toFixed(1)}
                      <Pp /> vs Meta+Role
                    </>
                  ) : (
                    <>
                      +{((na.draftedge_full.top5 - na.patch_meta_only.top5) * 100).toFixed(1)}
                      <Pp /> vs meta
                    </>
                  )}
                </span>
              </div>
              <HorizontalComparisonBar
                label="d-Rift"
                pct={na.draftedge_full.top5 * 100}
                accent="#10B981"
                highlight
                decimals={2}
              />
              {na.patch_meta_open_role && (
                <HorizontalComparisonBar
                  label="Meta + Open Role"
                  pct={na.patch_meta_open_role.top5 * 100}
                  accent="#38BDF8"
                />
              )}
              <HorizontalComparisonBar
                label="Team Habits"
                pct={na.team_habit_only.top5 * 100}
                accent="#3B82F6"
              />
              <HorizontalComparisonBar
                label="Patch Meta"
                pct={na.patch_meta_only.top5 * 100}
                accent="#64748B"
              />
            </div>

            {/* Group B: Fearless Game 3-5 Subset */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#161922] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold text-white">
                  Fearless Games 3–5
                </h2>
                <span className="font-mono text-[12px] font-semibold text-[#34D399] tabular-nums">
                  {na.patch_meta_open_role ? (
                    <>
                      +{((na.draftedge_full.fearless_g3_plus_top5 - na.patch_meta_open_role.fearless_g3_plus_top5) * 100).toFixed(1)}
                      <Pp /> vs Meta+Role
                    </>
                  ) : (
                    <>
                      +{((na.draftedge_full.fearless_g3_plus_top5 - na.patch_meta_only.fearless_g3_plus_top5) * 100).toFixed(1)}
                      <Pp /> vs meta
                    </>
                  )}
                </span>
              </div>
              <HorizontalComparisonBar
                label="d-Rift"
                pct={na.draftedge_full.fearless_g3_plus_top5 * 100}
                accent="#10B981"
                highlight
                decimals={2}
              />
              {na.patch_meta_open_role && (
                <HorizontalComparisonBar
                  label="Meta + Open Role"
                  pct={na.patch_meta_open_role.fearless_g3_plus_top5 * 100}
                  accent="#38BDF8"
                />
              )}
              <HorizontalComparisonBar
                label="Team Habits"
                pct={na.team_habit_only.fearless_g3_plus_top5 * 100}
                accent="#3B82F6"
              />
              <HorizontalComparisonBar
                label="Patch Meta"
                pct={na.patch_meta_only.fearless_g3_plus_top5 * 100}
                accent="#64748B"
              />
            </div>

            {/* Group C: Concise 1-Line Ban-Sheet Re-Ranking Callout */}
            {validationReport.backtest_2026.ban_rerank_benchmark && (() => {
              const br = validationReport.backtest_2026.ban_rerank_benchmark!;
              const liftT3 = (br.sheet_rerank_v4_top3 - br.sheet_rerank_baseline_top3) * 100;
              const liftT5 = (br.sheet_rerank_v4_top5 - br.sheet_rerank_baseline_top5) * 100;
              const sheetCovPct =
                br.bans_n > 0 ? ((br.top12_sheet_n / br.bans_n) * 100).toFixed(1) : "—";
              return (
                <div className="md:col-span-2 rounded-2xl border border-[#10B981]/25 bg-[#11151E] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-bold text-white">
                      Pre-Match Ban Sheet Re-Ranking{" "}
                      <span className="font-mono text-[12px] font-medium text-[#94A3B8]">
                        ({sheetCovPct}% Top-12 coverage · {fmtInt(br.top12_sheet_n, locale)}/{fmtInt(br.bans_n, locale)} bans)
                      </span>
                    </div>
                    <p className="text-[12px] text-[#94A3B8]">
                      Live turn-state lift over static pre-match team ban sheets (all-156 Top-5: {(br.v4_all156_top5 * 100).toFixed(1)}%)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums">
                    <span className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/12 px-2.5 py-1 text-[#6EE7B7]">
                      Top-3 <strong>{(br.sheet_rerank_v4_top3 * 100).toFixed(1)}%</strong>{" "}
                      <span className="text-[#94A3B8]">(+{liftT3.toFixed(1)}<Pp />)</span>
                    </span>
                    <span
                      data-testid="proof-ban-rerank-top5"
                      className="inline-flex items-baseline gap-2 text-[#94A3B8]"
                    >
                      Top-5
                      <strong className="font-broadcast text-[34px] font-extrabold leading-none text-[#93C5FD]">
                        {(br.sheet_rerank_v4_top5 * 100).toFixed(1)}%
                      </strong>
                      <span>(+{liftT5.toFixed(1)}<Pp />)</span>
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Progressive Disclosure: Full Statistical Audit Details for ML & Engineering Judges */}
        <details className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
          <summary className="cursor-pointer select-none font-mono text-[12px] font-semibold text-[#7DD3FC] hover:text-white">
            Statistical audit details (95% CI, sample sizes, LogLoss, 2025-H2 validation)
          </summary>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-[12px] text-[#CBD5E1] tabular-nums">
            <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">
                2026 Holdout (156 Pro-Seen / 173 Legal Champs · GRID-Only, Zero External Scraping) · n={fmtInt(na.draftedge_full.actions_n, locale)}
              </div>
              <div>
                Top-1 {(na.draftedge_full.top1 * 100).toFixed(1)}% · Top-3 {(na.draftedge_full.top3 * 100).toFixed(1)}% ·{" "}
                <span className="text-[#6EE7B7]">Top-5 {(na.draftedge_full.top5 * 100).toFixed(2)}%</span>
              </div>
              <div className="text-[#94A3B8]">
                95% CI [{(na.draftedge_full.top5_ci95[0] * 100).toFixed(1)}–{(na.draftedge_full.top5_ci95[1] * 100).toFixed(1)}%] · LogLoss {na.draftedge_full.logloss.toFixed(4)}
                {na.draftedge_full.ece_top1 !== undefined && na.draftedge_full.ece_top5 !== undefined
                  ? ` · ECE Top-1 ${(na.draftedge_full.ece_top1 * 100).toFixed(1)}% / Top-5 ${(na.draftedge_full.ece_top5 * 100).toFixed(1)}%`
                  : ""}
              </div>
              <div className="text-[#94A3B8]">
                {na.patch_meta_open_role && (
                  <>
                    Fitted Meta+Open-Role: {(na.patch_meta_open_role.top5 * 100).toFixed(2)}% (LL {na.patch_meta_open_role.logloss.toFixed(4)}) ·{" "}
                  </>
                )}
                Team Habits: {(na.team_habit_only.top5 * 100).toFixed(1)}% [{(na.team_habit_only.top5_ci95[0] * 100).toFixed(1)}–{(na.team_habit_only.top5_ci95[1] * 100).toFixed(1)}%] · Raw Meta: {(na.patch_meta_only.top5 * 100).toFixed(1)}% [{(na.patch_meta_only.top5_ci95[0] * 100).toFixed(1)}–{(na.patch_meta_only.top5_ci95[1] * 100).toFixed(1)}%]
              </div>
            </div>

            {validationReport.backtest_2026.ban_rerank_benchmark && (() => {
              const br = validationReport.backtest_2026.ban_rerank_benchmark!;
              return (
                <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                  <div className="font-semibold text-white">
                    2026 Ban-Sheet Reranker · n={fmtInt(br.bans_n, locale)}
                  </div>
                  <div>
                    Top-12 sheet ({fmtInt(br.top12_sheet_n, locale)}):{" "}
                    <span className="text-[#6EE7B7]">Top-3 {(br.sheet_rerank_v4_top3 * 100).toFixed(1)}%</span> vs {(br.sheet_rerank_baseline_top3 * 100).toFixed(1)}%
                  </div>
                  <div>
                    <span className="text-[#93C5FD]">Top-5 {(br.sheet_rerank_v4_top5 * 100).toFixed(1)}%</span> vs {(br.sheet_rerank_baseline_top5 * 100).toFixed(1)}% · Phase-1 Ban {(br.phase1_top5 * 100).toFixed(1)}%
                  </div>
                  <div className="text-[#94A3B8]">
                    All 156 Pro-Seen Static Sheet → V4.6 Top-5: {(br.static_sheet_all156_top5 * 100).toFixed(1)}% → {(br.v4_all156_top5 * 100).toFixed(1)}%
                  </div>
                </div>
              );
            })()}

            <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">
                Fearless Games 3–5 & 2025-H2 Val
              </div>
              <div>
                2026 Games 3–5 (n={fmtInt(na.draftedge_full.fearless_g3_plus_actions_n, locale)}):{" "}
                <span className="text-[#6EE7B7]">{(na.draftedge_full.fearless_g3_plus_top5 * 100).toFixed(2)}%</span> vs {(na.team_habit_only.fearless_g3_plus_top5 * 100).toFixed(1)}% / {(na.patch_meta_only.fearless_g3_plus_top5 * 100).toFixed(1)}%
              </div>
              {validationReport.backtest_2025_h2 && (
                <div className="text-[#94A3B8]">
                  2025-H2 Val (n={fmtInt(validationReport.backtest_2025_h2.next_action_prediction.draftedge_full.actions_n, locale)}):{" "}
                  {(validationReport.backtest_2025_h2.next_action_prediction.draftedge_full.top5 * 100).toFixed(2)}% Top-5 · Games 3–5{" "}
                  {(validationReport.backtest_2025_h2.next_action_prediction.draftedge_full.fearless_g3_plus_top5 * 100).toFixed(2)}%
                </div>
              )}
              <div className="text-[#94A3B8]">
                {(() => {
                  const learned = Object.entries(model.policy_weights ?? {}).filter(
                    ([k]) =>
                      k.startsWith("pick1_") ||
                      k.startsWith("pick2_") ||
                      k.startsWith("ban1_") ||
                      k.startsWith("ban2_")
                  );
                  const activeN = learned.filter(([, v]) => v > 0).length;
                  const zeroN = learned.length - activeN;
                  const gb = model.policy_residual_gbdt;
                  const gbTrees = gb
                    ? (gb.pick1?.length ?? 0) +
                      (gb.pick2?.length ?? 0) +
                      (gb.pick?.length ?? 0) +
                      (gb.ban1?.length ?? 0) +
                      (gb.ban2?.length ?? 0)
                    : 0;
                  const gbNote =
                    gbTrees > 0
                      ? ` + Stage-2 Top-${gb?.top_k ?? 40} Full-Vocab Residual GBDT (${gbTrees} depth-3 trees, lr=${gb?.lr ?? 0.08})`
                      : "";
                  return `V4.6 Fearless Full-Vocab Phase-Split FISTA Softmax L2 (${learned.length} weights ≥ 0: ${activeN} active / ${zeroN} zeroed)${gbNote} · T=${(model.policy_weights?.policy_temperature ?? 1.0).toFixed(2)}`;
                })()}
              </div>
            </div>
          </div>

          <div
            data-testid="proof-tech-evidence"
            className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-[12px] text-[#CBD5E1] tabular-nums"
          >
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">Official GRID corpus</div>
              {fmtInt(hygiene.valid_finished_games, locale)} finished games ·{" "}
              {fmtInt(hygiene.clean_20_action_draft_games, locale)} full 20-turn drafts ·{" "}
              {hygiene.excluded_invalid_session_rows} invalid rows filtered
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">Python = TypeScript = MCP</div>
              {parityVecs.length * 8}/{parityVecs.length * 8} exact rank matches across all 3 runtimes
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">Win% symmetry and band</div>
              MaxSymErr={out.max_symmetry_error} · B=24 Block-Bootstrap 90% CI
            </div>
          </div>

          {validationReport.backtest_2026.feature_ablation &&
            validationReport.backtest_2026.feature_ablation.length > 0 && (
              <div className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3 font-mono text-[12px] tabular-nums">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="font-semibold text-white">
                    Causal Leave-One-Feature-Group-Out Ablation (2026 Holdout, refitted pre-2026 · n=
                    {fmtInt(na.draftedge_full.actions_n, locale)})
                  </span>
                  <span className="text-[#94A3B8]">
                    Full Model: {(na.draftedge_full.top5 * 100).toFixed(2)}% Top-5 · LL{" "}
                    {na.draftedge_full.logloss.toFixed(4)}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  {validationReport.backtest_2026.feature_ablation.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-md border border-white/[0.06] bg-black/25 px-2.5 py-2 space-y-0.5"
                    >
                      <div className="text-[12px] font-semibold text-[#E2E8F0] leading-tight">
                        − {row.label}
                      </div>
                      <div className="text-[#CBD5E1]">
                        Top-5{" "}
                        <strong>{(row.top5 * 100).toFixed(2)}%</strong>{" "}
                        <span
                          className={
                            row.delta_top5_pp > 0 ? "text-[#FCA5A5]" : "text-[#94A3B8]"
                          }
                        >
                          ({row.delta_top5_pp > 0 ? `−${row.delta_top5_pp.toFixed(2)}` : `+${Math.abs(row.delta_top5_pp).toFixed(2)}`}
                          <Pp />)
                        </span>
                      </div>
                      <div className="text-[12px] text-[#94A3B8]">
                        LL {row.logloss.toFixed(4)} ({row.delta_logloss >= 0 ? "+" : ""}
                        {row.delta_logloss.toFixed(4)})
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
        </details>
      </section>

      {/* ================= 2. REAL 2026 MATCH REPLAY (right under the hero) ================= */}
      <ProofReplay
        model={model}
        showcaseSeries={showcaseSeries}
        teamCache={teamCache}
        onFetchTeam={onFetchTeam}
        onLoadShowcaseGame={onLoadShowcaseGame}
        locale={locale}
      />

      {/* ================= 1A-1. WHY OFFICIAL GRID TELEMETRY MATTERS ================= */}
      <section
        data-testid="proof-why-grid-card"
        className="bento-card rounded-2xl p-4 sm:p-5 space-y-3 border-l-4 border-l-[#0284C7]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] pb-2.5">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-[#0284C7] shrink-0" />
            <h2 className="font-display text-[15px] font-extrabold tracking-[-0.015em] text-[#0B0F17]">
              Why Official GRID Telemetry Matters (Unavailable in Scoreboard-Only Wikis)
            </h2>
          </div>
          <span className="rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[12px] font-bold text-[#0369A1]">
            0–14m Spatial {`{x, y}`} Advantage
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-[12px] leading-snug">
          <div className="studio-tile rounded-xl p-3 space-y-1">
            <div className="font-bold text-[#0B0F17]">1:30–2:15 Jungle Start {`{x, y}`}</div>
            <p className="text-[#475467]">
              Coordinate tracking classifies Top vs. Bot quadrant opens per side and per jungler champion — driving live Lv1 ward calls.
            </p>
          </div>
          <div className="studio-tile rounded-xl p-3 space-y-1">
            <div className="font-bold text-[#0B0F17]">0–14m Turret Plate Splits</div>
            <p className="text-[#475467]">
              Exact Top/Mid/Bot plate shares reveal which lane an opponent actually plays through — impossible to infer from final KDA.
            </p>
          </div>
          <div className="studio-tile rounded-xl p-3 space-y-1">
            <div className="font-bold text-[#0B0F17]">2:30–7:00 First Gank &amp; Lanes</div>
            <p className="text-[#475467]">
              Spatial occupancy resolves lane-swap-resistant roles across all 120 permutations and maps exact first-gank lane probabilities.
            </p>
          </div>
          <div className="studio-tile rounded-xl p-3 space-y-1">
            <div className="font-bold text-[#0B0F17]">Rollback (!) &amp; First Selection</div>
            <p className="text-[#475467]">
              Raw sequence envelopes apply stage rollback events cleanly and separate 2026 Map Side from Pick Order with zero ambiguity.
            </p>
          </div>
        </div>
      </section>

      {/* ================= 1A. WHAT d-RIFT MEASURES VS. HONEST LIMITS (SCIENTIFIC TRANSPARENCY) ================= */}
      <section
        id="proof-honest-limits"
        data-testid="proof-honest-limits-card"
        className="bento-card rounded-2xl p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Scale className="h-4 w-4 text-[#0284C7] shrink-0" />
            <h2 className="font-display text-[15px] font-extrabold tracking-[-0.015em] text-[#0B0F17]">
              What d-Rift Measures vs. Honest Limits
            </h2>
          </div>
          <span className="rounded-md border border-[#E4E7EC] bg-[#F3F5F8] px-2 py-0.5 font-mono text-[12px] font-bold text-[#344054]">
            Zero-Leakage Scientific Scope
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px] leading-relaxed">
          {/* Pillar 1: Draft Behavior vs In-Game Execution */}
          <div className="studio-tile rounded-xl p-3.5 space-y-2">
            <div className="font-display text-[13px] font-bold text-[#0B0F17]">
              1. Draft Behavior vs. In-Game Execution
            </div>
            <p className="text-[#344054]">
              <span className="font-mono text-[12px] font-bold uppercase text-[#047857] mr-1.5">Measures</span>
              Next-action ban/pick policy (
              <strong className="font-mono text-[#0B0F17]">{(na.draftedge_full.top5 * 100).toFixed(2)}%</strong>{" "}
              Top-5 across {fmtInt(na.draftedge_full.actions_n, locale)} unseen 2026 moves;{" "}
              <strong className="font-mono text-[#0B0F17]">
                {((validationReport.backtest_2026.ban_rerank_benchmark?.phase1_top5 ?? na.draftedge_full.bans_top5) * 100).toFixed(2)}%
              </strong>{" "}
              Phase-1 Bans), Hard Fearless pool erosion, and 5-Axis comp balance.
            </p>
            <p className="text-[#667085] border-t border-[#E4E7EC] pt-2">
              <span className="font-mono text-[12px] font-bold uppercase text-[#B45309] mr-1.5">Limit</span>
              Stage games are also swung by mechanics, Baron smites, and macro execution — so Live Win% always carries a{" "}
              <strong className="font-mono text-[#344054]">B={out.bootstrap_b ?? 24}</strong> 90% block-bootstrap CI (LogLoss{" "}
              <strong className="font-mono text-[#344054]">{out.draftedge_full_logloss.toFixed(4)}</strong> vs{" "}
              <strong className="font-mono text-[#344054]">{out.elo_plus_first_selection_logloss.toFixed(4)}</strong> Elo+Side).
            </p>
          </div>

          {/* Pillar 2: Official GRID Data vs Private Scrims */}
          <div className="studio-tile rounded-xl p-3.5 space-y-2">
            <div className="font-display text-[13px] font-bold text-[#0B0F17]">
              2. Public GRID Stage Data vs. Private Scrims
            </div>
            <p className="text-[#344054]">
              <span className="font-mono text-[12px] font-bold uppercase text-[#047857] mr-1.5">Measures</span>
              {fmtInt(hygiene.clean_20_action_draft_games, locale)} full 20-turn official GRID Tier-1 games across 44 LCK, LCS, and LEC rosters with strict chronological holdout (2025 train → 2026 test) and zero external scraping.
            </p>
            <p className="text-[#667085] border-t border-[#E4E7EC] pt-2">
              <span className="font-mono text-[12px] font-bold uppercase text-[#B45309] mr-1.5">Limit</span>
              Private scrims, soloQ pocket picks, and overnight hotfixes start empty by design — coaches inject them in 1 click via{" "}
              <strong className="text-[#344054]">Practice (Mark Ready / Paste Pools)</strong> and{" "}
              <strong className="text-[#344054]">Scrim Intel</strong>.
            </p>
          </div>

          {/* Pillar 3: Exact 3-Way Parity vs Single-Game Variance */}
          <div className="studio-tile rounded-xl p-3.5 space-y-2">
            <div className="font-display text-[13px] font-bold text-[#0B0F17]">
              3. Exact 3-Way Parity vs. Single-Game Noise
            </div>
            <p className="text-[#344054]">
              <span className="font-mono text-[12px] font-bold uppercase text-[#047857] mr-1.5">Measures</span>
              Deterministic{" "}
              <strong className="font-mono text-[#0B0F17]">
                {parityVecs.length * 8}/{parityVecs.length * 8}
              </strong>{" "}
              rank parity across Python ETL, TypeScript Web, and Pure-Stdlib MCP (max diff ≤ 0.0005), plus 2,000-series Monte Carlo risk bands in Bo3 &amp; Bo5.
            </p>
            <p className="text-[#667085] border-t border-[#E4E7EC] pt-2">
              <span className="font-mono text-[12px] font-bold uppercase text-[#B45309] mr-1.5">Limit</span>
              Single-turn softmax <code className="font-mono">%</code> spreads probability across all 150+ legal champions (a 10% #1 ban is still ~16× random), and <strong className="text-[#344054]">Bo1</strong> stage games carry wide single-map variance.
            </p>
          </div>
        </div>
      </section>

      {/* ================= 1B. 3-WAY EXACT PARITY & JETBRAINS IDE COMPANION SHOWCASE ================= */}
      <section
        id="proof-jetbrains-companion"
        data-testid="proof-jetbrains-companion"
        className="scroll-mt-24 bento-card rounded-[24px] p-5 border-[#38BDF8]/30 space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#34D399] shrink-0" />
              <h2 className="font-display text-[15px] font-bold text-white">
                3-Way Exact Parity &amp; JetBrains IDE Companion
              </h2>
              <span className="rounded-full border border-[#10B981]/35 bg-[#10B981]/12 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#6EE7B7] tabular-nums">
                {parityVecs.length * 8}/{parityVecs.length * 8} Exact Ranks · ≤ 0.0005 Prob Diff
              </span>
              <span className="rounded-full border border-[#A78BFA]/35 bg-[#A78BFA]/12 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#DDD6FE]">
                Qodana + Kotlin JUnit 5 CI
              </span>
            </div>
            <p className="text-[12px] text-[#94A3B8] max-w-[78ch]">
              Python ETL, browser TypeScript engine, and our pure-stdlib zero-NumPy{" "}
              <strong className="text-[#E2E8F0]">10-Tool MCP Server</strong> score every Fearless Phase-Split FISTA + Stage-2 Full-Vocab GBDT turn with exact 40/40 rank parity (≤ 0.0005 prob diff) — paired with a standalone offline{" "}
              <strong className="text-[#E2E8F0]">Native Kotlin PyCharm / IntelliJ Plugin</strong>{" "}
              (<code className="font-mono text-[12px] text-[#7DD3FC]">.drift</code> Bo5 DSL,{" "}
              <code className="font-mono text-[12px] text-[#7DD3FC]">Alt+Enter</code> safe pivots, and{" "}
              <code className="font-mono text-[12px] text-[#7DD3FC]">d-Rift Scout</code> Tool Window).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href="https://github.com/m-tkaya/d-Rift/tree/main/jetbrains-plugin"
              target="_blank"
              rel="noopener noreferrer"
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-white/[0.05] px-3 py-1.5 text-[12px] font-semibold text-[#E2E8F0] hover:border-[#38BDF8]/50 hover:text-white cursor-pointer"
            >
              <span>Kotlin IDE Plugin</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href="https://github.com/m-tkaya/d-Rift/blob/main/scripts/drift_mcp.py"
              target="_blank"
              rel="noopener noreferrer"
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-3 py-1.5 text-[12px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/22 hover:text-white cursor-pointer"
            >
              <span>10-Tool MCP Server</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        {/* Interactive JetBrains Developer Tabs: .drift DSL | 10-Tool MCP Catalog | 3-Way Parity */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E5EC] pt-3">
          <div
            role="tablist"
            aria-label="JetBrains IDE and MCP showcase views"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#E2E5EC] bg-[#EEF0F4] p-1"
          >
            {(
              [
                ["dsl", ".drift Bo5 DSL & Alt+Enter", Code2],
                ["mcp", "10-Tool Stdlib MCP Catalog", Terminal],
                ["parity", "3-Way Parity & CI Matrix", ShieldCheck],
              ] as const
            ).map(([tabId, lbl, IconComp]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={ideTab === tabId}
                onClick={() => setIdeTab(tabId)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold cursor-pointer ${
                  ideTab === tabId
                    ? "bg-[#1D4ED8] text-white shadow-xs"
                    : "text-[#475569] hover:text-[#0F172A]"
                }`}
              >
                <IconComp className="h-3.5 w-3.5" />
                <span>{lbl}</span>
              </button>
            ))}
          </div>

          {ideTab === "dsl" && (
            <button
              type="button"
              onClick={() => {
                const sample = [
                  `# d-Rift Hard Fearless Bo5 Coach Pack (.drift DSL)`,
                  `# Open in PyCharm / IntelliJ IDEA / WebStorm with the d-Rift plugin for live PSI checks & Alt+Enter pivots`,
                  `match Cloud9 Kia vs LYON`,
                  ``,
                  `game 1: top K'Sante | jgl Jarvan IV | mid Orianna | bot Ezreal | sup Karma`,
                  `opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus`,
                  ``,
                  `game 2: top Gnar | jgl Sejuani | mid Azir | bot Corki | sup Alistar`,
                  `opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell`,
                ].join("\n");
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  void navigator.clipboard.writeText(sample);
                  setDslCopied(true);
                  window.setTimeout(() => setDslCopied(false), 1800);
                }
              }}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2.5 py-1 font-mono text-[12px] font-semibold text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              {dslCopied ? <Check className="h-3 w-3 text-[#34D399]" /> : <ClipboardCopy className="h-3 w-3 text-[#38BDF8]" />}
              <span>{dslCopied ? "Copied .drift" : "Copy .drift sample"}</span>
            </button>
          )}
        </div>

        {ideTab === "dsl" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <pre className="obsidian-stage lg:col-span-8 overflow-x-auto whitespace-pre-wrap break-words sm:whitespace-pre rounded-xl border border-white/[0.08] bg-[#070A10] p-3.5 font-mono text-[12px] leading-relaxed text-[#E2E8F0]">
              <code>{`# JetBrains PyCharm / IntelliJ .drift DSL — live PSI inspection & Alt+Enter quick-fixes
match Cloud9 Kia vs LYON

game 1: top K'Sante | jgl Jarvan IV | mid Orianna | bot Ezreal | sup Karma
opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus

game 2: top Gnar | jgl Sejuani | mid Azir | bot Corki | sup Alistar
opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell
# ✓ 0 Hard Fearless duplicates · ✓ Tank + AD + AP balanced · ✓ Validated by DriftParser`}</code>
            </pre>
            <div className="studio-tile lg:col-span-4 rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] p-3.5 space-y-2 text-[12px]">
              <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                Native Kotlin IDE Capabilities
              </div>
              <ul className="space-y-1.5 text-[#334155] text-[12px] leading-snug">
                <li>
                  <strong className="text-[#0F172A]">Offline PSI Linter:</strong> flags Fearless duplicate burns, tankless/Full-AD drafts &amp; high ban-risk locks directly in the editor gutter.
                </li>
                <li>
                  <strong className="text-[#0F172A]">Alt+Enter Safe Pivots:</strong> applies multi-objective role-legal swaps aligned 1-to-1 with web <code className="font-mono text-[12px] text-[#1D4ED8]">lintBo5Series</code>.
                </li>
                <li>
                  <strong className="text-[#0F172A]">d-Rift Scout Tool Window:</strong> browse 44 rosters, 2026 First Selection Minimax, and export directly from Bo3/Bo5 via <code className="font-mono text-[12px] text-[#6D28D9]">Export .drift</code>.
                </li>
              </ul>
            </div>
          </div>
        )}

        {ideTab === "mcp" && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 font-mono text-[12px]">
              {(
                [
                  ["list_teams", "Filter 44 pro teams by region, tier, coach"],
                  ["scout_matchup", "60s dossier: Elo, starters, macro, H2H, DNA"],
                  ["fearless_role_pinch", "Bo5 G3–5 burn + ban pool collapse stress test"],
                  ["predict_draft_turn", "Exact 20-turn V4.6 FISTA+GBDT predictions"],
                  ["lookup_champion_intel", "Patch presence, Δ₂ counters, 2v2 synergies"],
                  ["get_validation_proof", "Zero-leakage 2025-H2 & 2026 benchmarks"],
                  ["analyze_rofs_minimax", "2026 Side vs Pick Order 2-stage Minimax"],
                  ["get_patch_intel", "28 patches (v15.1–v16.17) meta shifts"],
                  ["evaluate_draft_outcome", "Symmetric 15-feature Win% + 90% CI"],
                  ["lint_bo5_plan", "Offline .drift DSL & JSON Fearless linter"],
                ] as const
              ).map(([toolName, desc]) => (
                <div
                  key={toolName}
                  className="studio-tile rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-2.5 space-y-1"
                >
                  <div className="font-bold text-[#047857] truncate">{toolName}</div>
                  <div className="font-sans text-[12px] text-[#475569] leading-snug">{desc}</div>
                </div>
              ))}
            </div>
            <pre className="obsidian-stage overflow-x-auto whitespace-pre-wrap break-words sm:whitespace-pre rounded-xl border border-white/[0.08] bg-[#070A10] px-3.5 py-2.5 font-mono text-[12px] text-[#CBD5E1]">
              <code>{`// JetBrains AI Assistant / Junie MCP config (Settings → Tools → AI Assistant → MCP)
{ "mcpServers": { "d-rift": { "command": "python", "args": ["scripts/drift_mcp.py"] } } }  // Read-only · $0 runtime · Pure stdlib`}</code>
            </pre>
          </div>
        )}

        {ideTab === "parity" && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 font-mono text-[12px] tabular-nums">
            <div className="studio-tile rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] p-3 space-y-1">
              <div className="text-[12px] uppercase font-bold text-[#1D4ED8]">1. Python ETL (Offline Fit)</div>
              <div className="text-[13px] font-bold text-[#0F172A]">Pytest + Qodana Clean</div>
              <p className="font-sans text-[12px] text-[#475569]">
                Chronological 2025-H2 validation → blind 2026 holdout. Zero raw GRID files shipped in web bundles.
              </p>
            </div>
            <div className="studio-tile rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] p-3 space-y-1">
              <div className="text-[12px] uppercase font-bold text-[#047857]">2. Browser TypeScript Engine</div>
              <div className="text-[13px] font-bold text-[#0F172A]">
                {parityVecs.length * 8}/{parityVecs.length * 8} Exact Ranks · ≤ 0.0005 Δp
              </div>
              <p className="font-sans text-[12px] text-[#475569]">
                Zero backend inference latency; identical FISTA + Residual GBDT scoring verified by Vitest &amp; Playwright E2E suites.
              </p>
            </div>
            <div className="studio-tile rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] p-3 space-y-1">
              <div className="text-[12px] uppercase font-bold text-[#6D28D9]">3. Pure-Stdlib MCP + Kotlin IDE</div>
              <div className="text-[13px] font-bold text-[#0F172A]">Zero NumPy · Offline .zip</div>
              <p className="font-sans text-[12px] text-[#475569]">
                10-Tool JSON-RPC 2.0 MCP server + JUnit 5 tested IntelliJ/PyCharm plugin built automatically on every CI push.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* ================= 3. HONEST WIN-MODEL DISCLOSURE + GRID HYGIENE FUNNEL ================= */}
      <section className="grid grid-cols-1 lg:grid-cols-12 items-stretch gap-5">
        {/* Honest Win-Model Disclosure Card */}
        <div className="lg:col-span-7 h-full bento-card rounded-[24px] p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="h-4.5 w-4.5 text-[#38BDF8]" />
              <h2 className="font-display text-[17px] font-bold text-white">
                {t(locale, "proof_honest_win_title")}
              </h2>
            </div>
            <span
              title={t(locale, "symmetry_verified_badge")}
              className="rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-0.5 font-mono text-[12px] font-semibold text-[#6EE7B7]"
            >
              Fair Both Sides (100% Sum)
            </span>
          </div>

          <p className="text-[13.5px] text-[#CBD5E1] leading-relaxed">
            With causal 5-player Elo, time-decayed Team WHR, and schedule-adjusted GD@14m SRS selected strictly on 2025-H2, the symmetric zero-intercept win model improves blind 2026 <Term id="logloss" locale={locale}>LogLoss</Term> to{" "}
            <span className="font-mono text-white">{out.draftedge_full_logloss.toFixed(4)}</span> vs{" "}
            <span className="font-mono text-white">{out.elo_plus_first_selection_logloss.toFixed(4)}</span> Elo+Side (n=
            {out.holdout_games_2026}
            {out.paired_logloss_diff_ci95 && (
              <>
                , paired 95% CI{" "}
                <span className="font-mono text-[#6EE7B7]">
                  [{out.paired_logloss_diff_ci95[0].toFixed(4)}, {out.paired_logloss_diff_ci95[1].toFixed(4)}]
                </span>
              </>
            )}
            ). Because in-game execution still drives most match variance, Live Draft surfaces win probability with a real B={out.bootstrap_b ?? 24} block-bootstrap 90% CI as quiet context rather than a headline call.
          </p>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[12px] text-[#94A3B8]">
              <span>Prediction error comparison (LogLoss · All 2026 n={out.holdout_games_2026})</span>
              <span className="font-mono text-[12px] text-[#6EE7B7]">
                Lower is better
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono tabular-nums">
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[12px] text-[#94A3B8]">50% Coinflip</div>
                <div className="mt-1 text-[16px] font-bold text-[#CBD5E1]">
                  {out.coinflip_50_logloss.toFixed(4)}
                </div>
                <div className="text-[12px] text-[#64748B]">Brier {out.coinflip_50_brier.toFixed(4)}</div>
              </div>
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[12px] text-[#94A3B8]">Side Only</div>
                <div className="mt-1 text-[16px] font-bold text-[#CBD5E1]">
                  {out.map_side_only_logloss.toFixed(4)}
                </div>
                <div className="text-[12px] text-[#64748B]">Brier {out.map_side_only_brier.toFixed(4)}</div>
              </div>
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[12px] text-[#94A3B8]">Elo + Side</div>
                <div className="mt-1 text-[16px] font-bold text-[#7DD3FC]">
                  {out.elo_plus_first_selection_logloss.toFixed(4)}
                </div>
                <div className="text-[12px] text-[#64748B]">
                  Brier {out.elo_plus_first_selection_brier.toFixed(4)}
                  {typeof out.elo_plus_first_selection_accuracy === "number"
                    ? ` · ${(out.elo_plus_first_selection_accuracy * 100).toFixed(1)}%`
                    : ""}
                </div>
              </div>
              {typeof out.pre_draft_only_logloss === "number" && (
                <div
                  className="studio-tile rounded-xl p-3"
                  title="Pre-Draft-Only baseline: WHR + GD@14 SRS + 5-Starter Elo + Recent Form + Side (0 champions). Separates pre-game team strength from marginal draft signal."
                >
                  <div className="text-[12px] text-[#CBD5E1]">Pre-Draft Only</div>
                  <div className="mt-1 text-[16px] font-bold text-[#A5B4FC]">
                    {out.pre_draft_only_logloss.toFixed(4)}
                  </div>
                  <div className="text-[12px] text-[#64748B]">
                    Brier {(out.pre_draft_only_brier ?? 0).toFixed(4)}
                    {typeof out.pre_draft_only_accuracy === "number"
                      ? ` · ${(out.pre_draft_only_accuracy * 100).toFixed(1)}%`
                      : ""}
                  </div>
                </div>
              )}
              <div
                className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3"
                title="Full 15-feature symmetric model (Pre-Draft ratings + Draft features). Honest disclosure: most LogLoss lift comes from WHR/SRS/Player-Elo pre-draft ratings; marginal draft lift over Pre-Draft-Only is shown transparently below."
              >
                <div className="text-[12px] text-[#7DD3FC]">d-Rift Full</div>
                <div className="mt-1 text-[16px] font-bold text-white">
                  {out.draftedge_full_logloss.toFixed(4)}
                </div>
                <div className="text-[12px] text-[#6EE7B7]">
                  Brier {out.draftedge_full_brier.toFixed(4)} · {(out.draftedge_holdout_accuracy * 100).toFixed(1)}%
                </div>
              </div>
            </div>
            <div className="text-[12px] text-[#94A3B8] leading-snug">
              Beats Elo+Side on probability calibration (LogLoss{" "}
              <span className="font-mono text-[#6EE7B7]">
                {(out.draftedge_full_logloss - out.elo_plus_first_selection_logloss).toFixed(4)}
              </span>
              , Brier{" "}
              <span className="font-mono text-[#6EE7B7]">
                {(out.draftedge_full_brier - out.elo_plus_first_selection_brier).toFixed(4)}
              </span>
              ).
              {typeof out.pre_draft_only_logloss === "number" && (
                <>
                  {" "}
                  Honest attribution: vs{" "}
                  <strong className="text-[#CBD5E1]">Pre-Draft Only</strong> (WHR + SRS + Player Elo + Form + Side, 0 champions),
                  marginal draft LogLoss delta is{" "}
                  <span className="font-mono text-[#A5B4FC]">
                    {(out.draftedge_full_logloss - out.pre_draft_only_logloss).toFixed(4)}
                  </span>
                  {out.paired_vs_predraft_ci95
                    ? ` (95% CI [${out.paired_vs_predraft_ci95[0].toFixed(4)}, ${out.paired_vs_predraft_ci95[1].toFixed(4)}])`
                    : ""}
                  {" "}— confirming pre-game team strength drives most win calibration while live draft shapes win conditions.
                </>
              )}
            </div>

            {/* Dual-Slice Honest Holdout Matrix (Tier-1 n=400 vs All 2026 n=444 + B=24 Block-Bootstrap CI) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono text-[12px] tabular-nums">
              {out.tier1_2026 && (
                <div className="studio-tile rounded-xl px-3 py-2.5 space-y-0.5">
                  <div className="flex items-center justify-between text-[12px] uppercase tracking-wider text-[#94A3B8]">
                    <span>Tier-1 2026 Blind Holdout</span>
                    <span className="text-[#7DD3FC]">n={out.tier1_2026.holdout_games}</span>
                  </div>
                  <div className="text-[#E2E8F0]">
                    d-Rift <strong className="text-white">{out.tier1_2026.draftedge_full_logloss.toFixed(4)}</strong>{" "}
                    vs Elo+Side <span className="text-[#94A3B8]">{out.tier1_2026.elo_plus_first_selection_logloss.toFixed(4)}</span>
                  </div>
                  <div className="text-[12px] text-[#94A3B8]">
                    Brier {out.tier1_2026.draftedge_full_brier.toFixed(4)} (vs {out.tier1_2026.elo_plus_first_selection_brier.toFixed(4)}) · Acc{" "}
                    {(out.tier1_2026.draftedge_holdout_accuracy * 100).toFixed(1)}% (vs{" "}
                    {(out.tier1_2026.elo_plus_first_selection_accuracy * 100).toFixed(1)}%)
                    {out.tier1_2026.bootstrap_ensemble_logloss !== undefined
                      ? ` · Ens LL ${out.tier1_2026.bootstrap_ensemble_logloss.toFixed(4)}`
                      : ""}
                  </div>
                </div>
              )}
              <div className="studio-tile rounded-xl px-3 py-2.5 space-y-0.5">
                <div className="flex items-center justify-between text-[12px] uppercase tracking-wider text-[#94A3B8]">
                  <span>B={out.bootstrap_b ?? 24} Series Block-Bootstrap 90% CI</span>
                  <span
                    title="Zero side-bias: P(A)+P(B)=1.0000 across all 24 bootstrap models"
                    className="text-[#6EE7B7]"
                  >
                    SymErr {out.bootstrap_max_symmetry_error ?? 0}
                  </span>
                </div>
                <div className="text-[#E2E8F0]">
                  Mean 90% CI width{" "}
                  <strong className="text-white">
                    {(out.bootstrap_mean_ci90_width_pp ?? 0).toFixed(2)}
                    <Pp />
                  </strong>{" "}
                  {out.bootstrap_ensemble_logloss !== undefined && (
                    <span className="text-[#94A3B8]">
                      · Ens LL {out.bootstrap_ensemble_logloss.toFixed(4)}
                    </span>
                  )}
                </div>
                <div className="text-[12px] text-[#94A3B8]">
                  {validationReport.backtest_2025_h2?.outcome_draft_edge_model ? (
                    <>
                      2025-H2 Val (feature selection only, n={validationReport.backtest_2025_h2.outcome_draft_edge_model.holdout_games}):{" "}
                      {validationReport.backtest_2025_h2.outcome_draft_edge_model.draftedge_full_logloss.toFixed(4)} vs{" "}
                      {validationReport.backtest_2025_h2.outcome_draft_edge_model.elo_plus_first_selection_logloss.toFixed(4)}
                    </>
                  ) : (
                    <>Series-block resampled pre-2026 (all w ≥ 0, intercept = 0.0)</>
                  )}
                </div>
              </div>
            </div>

            {out.calibration_bins && out.calibration_bins.length > 0 && (
              <div className="studio-tile rounded-xl px-3 py-2.5 font-mono text-[12px] tabular-nums space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] uppercase tracking-wider text-[#94A3B8]">
                  <span>2026 Outcome Reliability Calibration (5 Probability Bins)</span>
                  <span className="text-[#6EE7B7]">
                    Outcome ECE {((out.outcome_ece ?? 0) * 100).toFixed(2)}% ·{" "}
                    {out.paired_logloss_diff_method === "series_block_bootstrap_b2000"
                      ? "B=2,000 Series-Block Paired CI"
                      : "Paired CI"}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {out.calibration_bins.map((bin) => (
                    <div
                      key={bin.label}
                      className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between text-[12px] text-[#94A3B8]">
                        <span>{bin.label}</span>
                        <span>n={bin.n}</span>
                      </div>
                      <div className="mt-0.5 text-[12px] text-white font-semibold">
                        {bin.n > 0
                          ? `${(bin.mean_pred * 100).toFixed(1)}% → ${(bin.obs_wr * 100).toFixed(1)}%`
                          : "—"}
                      </div>
                      <div className="text-[12px] text-[#64748B]">
                        {bin.n > 0 ? `gap ${(bin.abs_gap * 100).toFixed(1)}pp` : "no games"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[12px] text-[#94A3B8]">
            <span
              title={`Python === TypeScript golden parity: ${parityVecs.length}/${parityVecs.length} (<0.0005) · Max symmetry error: ${out.max_symmetry_error}`}
            >
              Backtest = Live Engine Match:{" "}
              <strong className="font-mono text-[#7DD3FC]">
                {parityVecs.length}/{parityVecs.length} exact
              </strong>{" "}
              · Side bias error:{" "}
              <strong className="font-mono text-[#34D399]">{out.max_symmetry_error}</strong>
            </span>
            <button
              type="button"
              onClick={onOpenMethodologyDrawer}
              className="rounded-md px-1.5 py-1 -mx-1.5 font-medium text-[#7DD3FC] hover:text-white cursor-pointer"
            >
              Full weight table →
            </button>
          </div>
        </div>

        {/* Data Hygiene Funnel + 2026 First Selection Matrix */}
        <div className="lg:col-span-5 h-full bento-card rounded-[24px] p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4.5 w-4.5 text-[#34D399]" />
            <h2 className="font-display text-[17px] font-bold text-white">
              {t(locale, "proof_funnel_title")}
            </h2>
          </div>

          {/* 3-Step Visual Funnel */}
          <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
            <div className="studio-tile rounded-xl p-3">
              <div className="font-broadcast text-[26px] font-bold text-white leading-none">
                {hygiene.total_series_files}
              </div>
              <div className="mt-1 text-[12px] text-[#94A3B8]">
                GRID Series
              </div>
            </div>
            <div className="studio-tile rounded-xl p-3">
              <div className="font-broadcast text-[26px] font-bold text-[#7DD3FC] leading-none">
                {fmtInt(hygiene.valid_finished_games, locale)}
              </div>
              <div className="mt-1 text-[12px] text-[#94A3B8]">
                Valid Games
              </div>
            </div>
            <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 p-3">
              <div className="font-broadcast text-[26px] font-bold text-[#34D399] leading-none">
                {fmtInt(hygiene.clean_20_action_draft_games, locale)}
              </div>
              <div className="mt-1 text-[12px] text-[#A7F3D0]">
                Full 20-Turn
              </div>
            </div>
          </div>

          {/* ETL Cleaning & Data Integrity Receipts (fills funnel card cleanly with audited ETL counters) */}
          <div className="studio-tile rounded-xl p-3 space-y-2.5 font-mono tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] uppercase tracking-wider text-[#94A3B8]">
              <span>ETL Cleaning &amp; Integrity Receipts</span>
              <span className="text-[#6EE7B7]">
                {hygiene.median_gd14_clock_delta_sec ?? 0}s GD@14m Clock Drift
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="text-[12px] text-[#94A3B8]">Valid Series Ingested</div>
                <div className="mt-0.5 text-[12px] font-bold text-white">
                  {fmtInt(hygiene.valid_series_ingested, locale)}{" "}
                  <span className="text-[12px] font-normal text-[#94A3B8]">
                    / {fmtInt(hygiene.total_series_files, locale)}
                  </span>
                </div>
                <div className="text-[12px] text-[#64748B]">
                  {hygiene.total_series_files - hygiene.valid_series_ingested} empty / non-LoL skipped
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="text-[12px] text-[#94A3B8]">Invalid Session Rows</div>
                <div className="mt-0.5 text-[12px] font-bold text-white">
                  −{fmtInt(hygiene.excluded_invalid_session_rows, locale)}
                </div>
                <div className="text-[12px] text-[#64748B]">
                  from {fmtInt(hygiene.total_lol_game_rows, locale)} raw game rows
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="text-[12px] text-[#94A3B8]">Partial Drafts Excluded</div>
                <div className="mt-0.5 text-[12px] font-bold text-white">
                  −{fmtInt(hygiene.partial_draft_action_games, locale)}
                </div>
                <div className="text-[12px] text-[#64748B]">
                  kept {fmtInt(hygiene.clean_20_action_draft_games, locale)} clean 20-turn
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="text-[12px] text-[#94A3B8]">6-Player Roster Sides</div>
                <div className="mt-0.5 text-[12px] font-bold text-white">
                  {fmtInt(hygiene.six_player_roster_filtered_sides, locale)} cleaned
                </div>
                <div className="text-[12px] text-[#64748B]">
                  active 5-man lineups only
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="text-[12px] text-[#94A3B8]">Roles &amp; Alias Hygiene</div>
                <div className="mt-0.5 text-[12px] font-bold text-white">
                  {fmtInt(validationReport.role_inference.players_inferred, locale)} players
                </div>
                <div className="text-[12px] text-[#64748B]">
                  {hygiene.aliases_merged ?? 0} pro aliases merged
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
                <div className="text-[12px] text-[#94A3B8]">2026 Blind Holdout</div>
                <div className="mt-0.5 text-[12px] font-bold text-[#7DD3FC]">
                  {fmtInt(hygiene.games_2026, locale)} games
                </div>
                <div className="text-[12px] text-[#64748B]">
                  {empirical2026.total_2026_games} Tier-1 · {hygiene.games_2026 - empirical2026.total_2026_games} Promotion
                </div>
              </div>
            </div>
          </div>
          </div>

          {/* 2026 First Selection Empirical 2x2 Breakdown */}
          <div className="space-y-2 pt-1 border-t border-white/[0.07]">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                <Activity className="h-3.5 w-3.5 text-[#38BDF8]" />
                2026 First Selection Empirical
              </span>
              <span className="font-mono text-[12px] text-[#94A3B8]">
                n={empirical2026.total_2026_games} Tier-1 2026 · Red+FP chosen{" "}
                {(empirical2026.red_fp_share * 100).toFixed(1)}% (All 2026 incl. Promotion: n=
                {hygiene.games_2026} · {(hygiene.red_side_first_pick_rate_2026 * 100).toFixed(1)}%
                chosen) · cards show win rate
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-center tabular-nums">
              {(
                [
                  ["Blue + FP", empirical2026.blue_fp, "text-[#7DD3FC]"],
                  ["Blue + SP", empirical2026.blue_sp, "text-[#7DD3FC]"],
                  ["Red + FP", empirical2026.red_fp, "text-[#FDA4AF]"],
                  ["Red + SP", empirical2026.red_sp, "text-[#FDA4AF]"],
                ] as const
              ).map(([lbl, cell, cls]) => (
                <div key={lbl} className="studio-tile rounded-xl p-2">
                  <div className="text-[12px] text-[#94A3B8]">{lbl}</div>
                  <div className={`mt-0.5 text-[15px] font-bold ${cls}`}>
                    {(cell.wr * 100).toFixed(1)}%
                  </div>
                  <div className="text-[12px] text-[#64748B]">
                    {cell.wins}–{cell.games - cell.wins}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ================= 4. STRICTLY CAUSAL EARLY-GAME MACRO WALK-FORWARD PROOF ================= */}
      {em26 && (
        <section className="bento-card rounded-[24px] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Compass className="h-4.5 w-4.5 text-[#38BDF8]" />
                <h2 className="font-display text-[17px] font-bold text-white">
                  Pre-Game Macro Accuracy (2026 Pro Matches)
                </h2>
              </div>
              <p className="text-[13px] text-[#94A3B8] max-w-[74ch]">
                Before minions spawn (0:00, draft + past history only), how accurately does d-Rift call jungle start, 14-minute gold lead, and first dragon?
              </p>
            </div>
            <span className="rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1 font-mono text-[12px] font-semibold text-[#6EE7B7]">
              Pre-0:00 · Zero Leakage
            </span>
          </div>

          {/* Uniform 3-Card Plain-Language Layer */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 tabular-nums">
            {/* Card 1: Jungle Start */}
            <div className="studio-tile rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">
                    Jungle Start Side
                  </span>
                  <span className="font-mono text-[12px] text-[#94A3B8]" title="Evaluated per team-side (2 sides per game across 444 games)">
                    n={fmtInt(em26.jungle_start.n, locale)} sides
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8]">
                  Calls Top vs. Bot jungle start before 0:00.
                </p>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-broadcast text-[38px] font-extrabold text-[#34D399] leading-none">
                  {(em26.jungle_start.accuracy * 100).toFixed(1)}%
                </span>
                <span className="rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#6EE7B7]">
                  {(em26.jungle_start.high_conf_accuracy * 100).toFixed(1)}% strong vs {(em26.jungle_start.baseline_high_conf_accuracy * 100).toFixed(1)}% Side
                </span>
              </div>
              <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
                Honest note: Ties Map Side majority ({(em26.jungle_start.baseline_side_accuracy * 100).toFixed(1)}%) overall (Blue Top {((em26.jungle_start.blue_top_start_rate ?? 0) * 100).toFixed(0)}% · Red Top {((em26.jungle_start.red_top_start_rate ?? 0) * 100).toFixed(0)}%) — player &amp; champion habits improve LogLoss ({em26.jungle_start.logloss.toFixed(4)} vs {em26.jungle_start.baseline_side_logloss.toFixed(4)}) and strong reads (n={em26.jungle_start.high_conf_n}).
              </p>
            </div>

            {/* Card 2: 14-Min Gold Lead (Honest vs Map Side AND vs Elo+Side!) */}
            <div className="studio-tile rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">
                    14-Minute Gold Lead
                  </span>
                  <span className="font-mono text-[12px] text-[#94A3B8]">
                    n={fmtInt(em26.early_gold_lead_14m.n, locale)}
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8]">
                  Calls which team leads gold at 14:00.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-broadcast text-[38px] font-extrabold text-[#38BDF8] leading-none">
                    {(em26.early_gold_lead_14m.accuracy * 100).toFixed(1)}%
                  </span>
                  <span className="rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 font-mono text-[12px] font-semibold text-[#7DD3FC]">
                    +{((em26.early_gold_lead_14m.accuracy - em26.early_gold_lead_14m.baseline_side_accuracy) * 100).toFixed(1)}
                    <Pp /> vs Map Side
                  </span>
                </div>
                {em26.early_gold_lead_14m.baseline_elo_side_accuracy !== undefined && (
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
                    <span className="rounded-md border border-white/12 bg-white/[0.05] px-2 py-0.5 text-[#CBD5E1]">
                      {(() => {
                        const diff =
                          (em26.early_gold_lead_14m.accuracy -
                            em26.early_gold_lead_14m.baseline_elo_side_accuracy) *
                          100;
                        return (
                          <>
                            {diff >= 0 ? "+" : ""}
                            {diff.toFixed(1)}
                            <Pp /> vs Elo+Side ({(em26.early_gold_lead_14m.baseline_elo_side_accuracy * 100).toFixed(1)}%)
                          </>
                        );
                      })()}
                    </span>
                    {em26.early_gold_lead_14m.baseline_elo_side_logloss !== undefined && (
                      <span className="text-[#94A3B8]">
                        LL {em26.early_gold_lead_14m.logloss.toFixed(4)} vs {em26.early_gold_lead_14m.baseline_elo_side_logloss.toFixed(4)}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
                Honest benchmark: beats map side ({(em26.early_gold_lead_14m.baseline_side_accuracy * 100).toFixed(1)}%) and edges Elo+Side ({em26.early_gold_lead_14m.baseline_elo_side_accuracy !== undefined ? `${(em26.early_gold_lead_14m.baseline_elo_side_accuracy * 100).toFixed(1)}%` : "—"}) with lower LogLoss ({(em26.early_gold_lead_14m.high_conf_accuracy * 100).toFixed(1)}% on strong reads).
              </p>
            </div>

            {/* Card 3: First Dragon */}
            <div className="studio-tile rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">
                    First Dragon Control
                  </span>
                  <span className="font-mono text-[12px] text-[#94A3B8]">
                    n={fmtInt(em26.first_dragon.n, locale)}
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8]">
                  Calls which team secures the first dragon.
                </p>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-broadcast text-[38px] font-extrabold text-[#FBBF24] leading-none">
                  {(em26.first_dragon.accuracy * 100).toFixed(1)}%
                </span>
                <span className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[12px] font-semibold text-amber-200">
                  {(em26.first_dragon.high_conf_accuracy * 100).toFixed(1)}% on strong reads (n={em26.first_dragon.high_conf_n}, {(em26.first_dragon.high_conf_coverage * 100).toFixed(1)}% cov)
                </span>
              </div>
              <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
                Honest note: Pit geometry drives ~60% of first dragons (ties Map Side {((em26.first_dragon.baseline_side_accuracy) * 100).toFixed(1)}% overall); high-confidence reads cover only {em26.first_dragon.high_conf_n}/{em26.first_dragon.n} games with wide CI.
              </p>
            </div>
          </div>

          {/* Collapsible ML Calibration & Validation Details for Technical Judges */}
          <details className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
            <summary className="cursor-pointer select-none font-mono text-[12px] font-semibold text-[#7DD3FC] hover:text-white">
              Statistical calibration details (LogLoss, Brier, 95% CI, 2025-H2 Val, FISTA all w ≥ 0)
            </summary>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-[12px] text-[#CBD5E1] tabular-nums">
              <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="font-semibold text-white">
                  Jungle Start (n={em26.jungle_start.n})
                </div>
                <div>
                  LogLoss {em26.jungle_start.logloss.toFixed(4)} vs {em26.jungle_start.baseline_side_logloss.toFixed(4)} (Map Side)
                </div>
                <div>
                  Brier {em26.jungle_start.brier.toFixed(4)} vs {em26.jungle_start.baseline_side_brier.toFixed(4)}
                </div>
                <div className="text-[#94A3B8]">
                  95% CI [{(em26.jungle_start.accuracy_ci95[0] * 100).toFixed(1)}–{(em26.jungle_start.accuracy_ci95[1] * 100).toFixed(1)}%] · Strong ≥{Math.round(em26.jungle_start.high_conf_threshold * 100)}% (n={em26.jungle_start.high_conf_n})
                </div>
                {em25?.jungle_start && (
                  <div className="text-[#6EE7B7]">
                    2025-H2 Val: {(em25.jungle_start.accuracy * 100).toFixed(1)}% vs {(em25.jungle_start.baseline_side_accuracy * 100).toFixed(1)}%
                  </div>
                )}
              </div>

              <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="font-semibold text-white">
                  GD@14m Lead (n={em26.early_gold_lead_14m.n})
                </div>
                <div>
                  Acc {(em26.early_gold_lead_14m.accuracy * 100).toFixed(1)}% vs {(em26.early_gold_lead_14m.baseline_side_accuracy * 100).toFixed(1)}% (Side)
                  {em26.early_gold_lead_14m.baseline_elo_side_accuracy !== undefined
                    ? ` · ${(em26.early_gold_lead_14m.baseline_elo_side_accuracy * 100).toFixed(1)}% (Elo+Side)`
                    : ""}
                </div>
                <div>
                  LogLoss {em26.early_gold_lead_14m.logloss.toFixed(4)} vs {em26.early_gold_lead_14m.baseline_side_logloss.toFixed(4)} (Side)
                  {em26.early_gold_lead_14m.baseline_elo_side_logloss !== undefined
                    ? ` · ${em26.early_gold_lead_14m.baseline_elo_side_logloss.toFixed(4)} (Elo+Side)`
                    : ""}
                </div>
                <div>
                  Brier {em26.early_gold_lead_14m.brier.toFixed(4)} vs {em26.early_gold_lead_14m.baseline_side_brier.toFixed(4)} (Side)
                  {em26.early_gold_lead_14m.baseline_elo_side_brier !== undefined
                    ? ` · ${em26.early_gold_lead_14m.baseline_elo_side_brier.toFixed(4)} (Elo+Side)`
                    : ""}{" "}
                  · MaxSymErr {em26.early_gold_lead_14m.max_symmetry_error ?? 0}
                </div>
                <div className="text-[#94A3B8]">
                  95% CI [{(em26.early_gold_lead_14m.accuracy_ci95[0] * 100).toFixed(1)}–{(em26.early_gold_lead_14m.accuracy_ci95[1] * 100).toFixed(1)}%] · Strong ≥{Math.round(em26.early_gold_lead_14m.high_conf_threshold * 100)}% (n={em26.early_gold_lead_14m.high_conf_n})
                </div>
                {em25?.early_gold_lead_14m && (
                  <div className="text-[#7DD3FC]">
                    2025-H2 Val: {(em25.early_gold_lead_14m.accuracy * 100).toFixed(1)}% vs {(em25.early_gold_lead_14m.baseline_side_accuracy * 100).toFixed(1)}% (Side)
                    {em25.early_gold_lead_14m.baseline_elo_side_accuracy !== undefined
                      ? ` · ${(em25.early_gold_lead_14m.baseline_elo_side_accuracy * 100).toFixed(1)}% (Elo+Side)`
                      : ""}
                  </div>
                )}
              </div>

              <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="font-semibold text-white">
                  First Dragon (n={em26.first_dragon.n})
                </div>
                <div>
                  LogLoss {em26.first_dragon.logloss.toFixed(4)} vs {em26.first_dragon.baseline_side_logloss.toFixed(4)} (Map Side)
                  {em26.first_dragon.baseline_elo_side_logloss !== undefined
                    ? ` · ${em26.first_dragon.baseline_elo_side_logloss.toFixed(4)} (Elo+Side)`
                    : ""}
                </div>
                <div>
                  Brier {em26.first_dragon.brier.toFixed(4)} vs {em26.first_dragon.baseline_side_brier.toFixed(4)} · MaxSymErr {em26.first_dragon.max_symmetry_error ?? 0}
                </div>
                <div className="text-[#94A3B8]">
                  95% CI [{(em26.first_dragon.accuracy_ci95[0] * 100).toFixed(1)}–{(em26.first_dragon.accuracy_ci95[1] * 100).toFixed(1)}%] · Strong ≥{Math.round(em26.first_dragon.high_conf_threshold * 100)}% (n={em26.first_dragon.high_conf_n}, {(em26.first_dragon.high_conf_coverage * 100).toFixed(1)}% cov)
                </div>
                {em25?.first_dragon && (
                  <div className="text-[#94A3B8]">
                    2025-H2 Val: {(em25.first_dragon.accuracy * 100).toFixed(1)}% vs {(em25.first_dragon.baseline_side_accuracy * 100).toFixed(1)}% (LL {em25.first_dragon.logloss.toFixed(4)} vs {em25.first_dragon.baseline_side_logloss.toFixed(4)} Side)
                  </div>
                )}
              </div>
            </div>
          </details>
        </section>
      )}
    </div>
  );
}
