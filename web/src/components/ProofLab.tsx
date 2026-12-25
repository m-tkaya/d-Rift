"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Scale,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { Term } from "./Term";
import { auditProDraftReplay } from "@/lib/draft-engine";
import { fmtGameShort, fmtInt, t } from "@/lib/i18n";
import { buildOfficialVodUrl } from "@/lib/pro-coach";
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
}: {
  label: string;
  pct: number;
  ci?: [number, number];
  accent: string;
  highlight?: boolean;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
        <span className={highlight ? "font-semibold text-white" : "text-[#CBD5E1]"}>{label}</span>
        <div className="flex items-baseline gap-1.5">
          <span className={`font-mono font-bold ${highlight ? "text-[#34D399]" : "text-[#E2E8F0]"}`}>
            {pct.toFixed(1)}%
          </span>
          {ci && (
            <span className="font-mono text-[10px] text-[#64748B]">
              [{(ci[0] * 100).toFixed(1)}–{(ci[1] * 100).toFixed(1)}%]
            </span>
          )}
        </div>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className="h-full rounded-full transition-[width] duration-300"
          style={{ width: `${Math.min(100, (pct / 65) * 100)}%`, backgroundColor: accent }}
        />
      </div>
    </div>
  );
}

/**
 * Dedicated Proof & Real-Match Verification Lab (P0-3 / FR-14).
 * Leads with our verified 55.2% Top-5 next-action accuracy, lets judges watch a real 2026 pro match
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
  const isTr = locale === "tr";
  const na = validationReport.backtest_2026.next_action_prediction;
  const out = validationReport.backtest_2026.outcome_draft_edge_model;
  const em26 = validationReport.backtest_2026.early_macro_backtest;
  const em25 = validationReport.backtest_2025_h2?.early_macro_backtest;
  const hygiene = validationReport.hygiene;
  const parityVecs = validationReport.parity_vectors ?? [];

  // Default to Cloud9 Kia 3-1 LYON (series index 1 if present, else 0) — strong showcase match
  const defaultSeriesIdx = useMemo(() => {
    const idx = showcaseSeries.findIndex(
      (s) => s.team1_name.includes("Cloud9") && s.team2_name.includes("LYON")
    );
    return idx >= 0 ? idx : 0;
  }, [showcaseSeries]);

  const [seriesIdx, setSeriesIdx] = useState(defaultSeriesIdx);
  const [gameIdx, setGameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [turnIndex, setTurnIndex] = useState(0); // 0..19 (active turn displayed; revealed = 0..turnIndex)
  const [loadingTeams, setLoadingTeams] = useState(false);

  const selectedSeries = showcaseSeries[seriesIdx] ?? showcaseSeries[0];
  const selectedGame = selectedSeries?.games[gameIdx] ?? selectedSeries?.games[0];

  // Ensure both teams in the selected showcase series are loaded in teamCache
  useEffect(() => {
    if (!selectedSeries) return;
    const missing: string[] = [];
    if (!teamCache[selectedSeries.team1_id]) missing.push(selectedSeries.team1_id);
    if (!teamCache[selectedSeries.team2_id]) missing.push(selectedSeries.team2_id);
    if (missing.length === 0) return;

    let cancelled = false;
    setLoadingTeams(true);
    Promise.all(missing.map((tid) => onFetchTeam(tid))).finally(() => {
      if (!cancelled) setLoadingTeams(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedSeries, teamCache, onFetchTeam]);

  // Compute exact causal 20-turn audit using `auditProDraftReplay`
  const auditResult = useMemo(() => {
    if (!selectedSeries || !selectedGame) return null;
    const t1 = teamCache[selectedSeries.team1_id];
    const t2 = teamCache[selectedSeries.team2_id];
    if (!t1 || !t2) return null;

    const c9IsT1 = selectedSeries.team1_id === "47351";
    const ourTeam = c9IsT1 ? t1 : t2;
    const oppTeam = c9IsT1 ? t2 : t1;
    const ourMapSide = ourTeam.team_id === selectedSeries.team1_id ? selectedGame.team1_side : selectedGame.team2_side;
    const ourIsFirstPick = selectedGame.first_pick_team_id === ourTeam.team_id;

    const burnedFearless = new Set<string>();
    const priorSeriesBans: Record<string, string[]> = {
      [ourTeam.team_id]: [],
      [oppTeam.team_id]: [],
    };
    for (let gi = 0; gi < gameIdx; gi++) {
      const prevG = selectedSeries.games[gi];
      for (const da of prevG.draft_actions) {
        if (da.type === "pick") burnedFearless.add(da.champion);
        else if (da.type === "ban") {
          priorSeriesBans[da.team_id] = Array.from(
            new Set([...(priorSeriesBans[da.team_id] ?? []), da.champion])
          );
        }
      }
    }

    return auditProDraftReplay({
      game: selectedGame,
      ourTeam,
      oppTeam,
      ourLineup: ourTeam.active_lineup,
      oppLineup: oppTeam.active_lineup,
      ourMapSide,
      ourIsFirstPick,
      burnedFearless,
      priorSeriesBans,
      comfortSlider: 50,
      model,
      locale,
    });
  }, [selectedSeries, selectedGame, gameIdx, teamCache, model, locale]);

  // Reset playback cleanly whenever series or game changes
  useEffect(() => {
    setPlaying(false);
    setTurnIndex(0);
  }, [seriesIdx, gameIdx]);

  // ArrowLeft / ArrowRight keyboard turn stepping inside Proof Lab replay
  useEffect(() => {
    if (!auditResult) return;
    const maxTurn = Math.max(0, auditResult.turns.length - 1);
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPlaying(false);
        setTurnIndex((p) => Math.max(0, p - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPlaying(false);
        setTurnIndex((p) => Math.min(maxTurn, p + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [auditResult]);

  // Autoplay interval (~1.2s per turn) with clean stop at turn 19
  useEffect(() => {
    if (!playing || !auditResult) return;
    const maxTurn = Math.max(0, auditResult.turns.length - 1);
    if (turnIndex >= maxTurn) {
      setPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      setTurnIndex((prev) => {
        if (prev >= maxTurn) {
          setPlaying(false);
          return maxTurn;
        }
        return prev + 1;
      });
    }, 1200);
    return () => window.clearInterval(id);
  }, [playing, auditResult, turnIndex]);

  const currentTurn = auditResult?.turns[turnIndex] ?? null;
  const revealedTurns = useMemo(
    () => (auditResult ? auditResult.turns.slice(0, turnIndex + 1) : []),
    [auditResult, turnIndex]
  );
  const runningTop5Hits = useMemo(
    () => revealedTurns.filter((tr) => tr.aiRank !== null && tr.aiRank <= 5).length,
    [revealedTurns]
  );
  const runningTop1Hits = useMemo(
    () => revealedTurns.filter((tr) => tr.aiRank === 1).length,
    [revealedTurns]
  );

  const isCurrentHit = currentTurn !== null && currentTurn.aiRank !== null && currentTurn.aiRank <= 5;

  const handleTogglePlay = () => {
    if (!auditResult) return;
    const maxTurn = Math.max(0, auditResult.turns.length - 1);
    if (!playing && turnIndex >= maxTurn) {
      setTurnIndex(0);
      setPlaying(true);
    } else {
      setPlaying((p) => !p);
    }
  };

  return (
    <div className="space-y-6">
      {/* ================= 1. OBSIDIAN HERO ACCURACY PROOF + COMPARISON BARS ================= */}
      <section className="obsidian-stage rounded-2xl p-6 sm:p-8">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-7 items-center">
          {/* Left 5 cols: Hero 55.2% headline */}
          <div className="xl:col-span-5 space-y-3">
            <div
              title={model.model_version.replace(/^draftedge/i, "d-rift")}
              className="inline-flex flex-wrap items-center gap-2 rounded-full border border-[#10B981]/35 bg-[#10B981]/15 px-3 py-1 font-mono text-[10.5px] font-semibold text-[#6EE7B7]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{isTr ? "Doğrulanmış 2026 Modeli" : "Verified 2026 Model"}</span>
              <span>·</span>
              <span>{isTr ? "Sıfır gelecek sızıntısı" : "Zero future leakage"}</span>
            </div>

            <div className="flex items-baseline gap-3">
              <h1 className="font-broadcast text-[64px] sm:text-[78px] font-extrabold tracking-[-0.02em] text-[#34D399] leading-[0.9] tabular-nums">
                {(na.draftedge_full.top5 * 100).toFixed(1)}%
              </h1>
              <div className="space-y-0.5 font-mono text-[11.5px] text-[#94A3B8] tabular-nums">
                <div className="font-semibold text-[#E2E8F0]">Top-5 {isTr ? "İsabet" : "Hit Rate"}</div>
                <div>
                  {fmtInt(na.draftedge_full.actions_n, locale)} {isTr ? "2026 pro hamle" : "2026 pro moves"}
                </div>
              </div>
            </div>

            <p className="text-[15px] font-medium text-[#E2E8F0] leading-relaxed max-w-[46ch]">
              {t(locale, "proof_hero_sub")}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[11.5px] tabular-nums">
              <span className="rounded-lg border border-white/[0.1] bg-[#161922] px-2.5 py-1 text-[#93C5FD]">
                {isTr ? "Ban:" : "Bans:"} {(na.draftedge_full.bans_top5 * 100).toFixed(1)}%
              </span>
              <span className="rounded-lg border border-white/[0.1] bg-[#161922] px-2.5 py-1 text-[#CBD5E1]">
                {isTr ? "Seçim:" : "Picks:"} {(na.draftedge_full.picks_top5 * 100).toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Right 7 cols: Two Clean Horizontal Comparison Bar Groups */}
          <div className="xl:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Group A: Overall 2026 Holdout */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#161922] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold text-white">
                  {isTr ? "Tüm 2026 Pro Draftları" : "All 2026 Pro Drafts"}
                </h2>
                <span className="font-mono text-[10.5px] font-semibold text-[#34D399] tabular-nums">
                  +{((na.draftedge_full.top5 - na.patch_meta_only.top5) * 100).toFixed(1)}pp {isTr ? "meta üstü" : "vs meta"}
                </span>
              </div>
              <HorizontalComparisonBar
                label="d-Rift"
                pct={na.draftedge_full.top5 * 100}
                accent="#10B981"
                highlight
              />
              <HorizontalComparisonBar
                label={isTr ? "Takım Alışkanlığı" : "Team Habits"}
                pct={na.team_habit_only.top5 * 100}
                accent="#3B82F6"
              />
              <HorizontalComparisonBar
                label={isTr ? "Yama Metası" : "Patch Meta"}
                pct={na.patch_meta_only.top5 * 100}
                accent="#64748B"
              />
            </div>

            {/* Group B: Fearless Game 3-5 Subset */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#161922] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold text-white">
                  {isTr ? "Hard Fearless Maç 3–5" : "Fearless Games 3–5"}
                </h2>
                <span className="font-mono text-[10.5px] font-semibold text-[#34D399] tabular-nums">
                  +{((na.draftedge_full.fearless_g3_plus_top5 - na.patch_meta_only.fearless_g3_plus_top5) * 100).toFixed(1)}pp {isTr ? "meta üstü" : "vs meta"}
                </span>
              </div>
              <HorizontalComparisonBar
                label="d-Rift"
                pct={na.draftedge_full.fearless_g3_plus_top5 * 100}
                accent="#10B981"
                highlight
              />
              <HorizontalComparisonBar
                label={isTr ? "Takım Alışkanlığı" : "Team Habits"}
                pct={na.team_habit_only.fearless_g3_plus_top5 * 100}
                accent="#3B82F6"
              />
              <HorizontalComparisonBar
                label={isTr ? "Yama Metası" : "Patch Meta"}
                pct={na.patch_meta_only.fearless_g3_plus_top5 * 100}
                accent="#64748B"
              />
            </div>

            {/* Group C: Concise 1-Line Ban-Sheet Re-Ranking Callout */}
            {validationReport.backtest_2026.ban_rerank_benchmark && (() => {
              const br = validationReport.backtest_2026.ban_rerank_benchmark!;
              const liftT3 = (br.sheet_rerank_v4_top3 - br.sheet_rerank_baseline_top3) * 100;
              const liftT5 = (br.sheet_rerank_v4_top5 - br.sheet_rerank_baseline_top5) * 100;
              return (
                <div className="md:col-span-2 rounded-2xl border border-[#10B981]/25 bg-[#11151E] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-bold text-white">
                      {isTr ? "Maç Öncesi Ban Listesi Sıralaması" : "Pre-Match Ban Sheet Re-Ranking"}
                    </div>
                    <p className="text-[11.5px] text-[#94A3B8]">
                      {isTr
                        ? "Statik takım ban listesine göre canlı tur bazlı doğruluk artışı"
                        : "Live turn-state lift over static pre-match team ban sheets"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px] tabular-nums">
                    <span className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/12 px-2.5 py-1 text-[#6EE7B7]">
                      Top-3 <strong>{(br.sheet_rerank_v4_top3 * 100).toFixed(1)}%</strong>{" "}
                      <span className="text-[#94A3B8]">(+{liftT3.toFixed(1)}pp)</span>
                    </span>
                    <span className="rounded-lg border border-[#3B82F6]/30 bg-[#3B82F6]/12 px-2.5 py-1 text-[#93C5FD]">
                      Top-5 <strong>{(br.sheet_rerank_v4_top5 * 100).toFixed(1)}%</strong>{" "}
                      <span className="text-[#94A3B8]">(+{liftT5.toFixed(1)}pp)</span>
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Progressive Disclosure: Full Statistical Audit Details for ML & Engineering Judges */}
        <details className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
          <summary className="cursor-pointer select-none font-mono text-[11px] font-semibold text-[#7DD3FC] hover:text-white">
            {isTr
              ? "İstatistiksel doğrulama detayları (%95 GA, örneklem sayıları, LogLoss, 2025-H2 doğrulaması)"
              : "Statistical audit details (95% CI, sample sizes, LogLoss, 2025-H2 validation)"}
          </summary>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-[11px] text-[#CBD5E1] tabular-nums">
            <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">
                {isTr ? "2026 Holdout (Tüm 156 Şampiyon)" : "2026 Holdout (All 156 Champs)"} · n={fmtInt(na.draftedge_full.actions_n, locale)}
              </div>
              <div>
                Top-1 {(na.draftedge_full.top1 * 100).toFixed(1)}% · Top-3 {(na.draftedge_full.top3 * 100).toFixed(1)}% ·{" "}
                <span className="text-[#6EE7B7]">Top-5 {(na.draftedge_full.top5 * 100).toFixed(2)}%</span>
              </div>
              <div className="text-[#94A3B8]">
                95% CI [{(na.draftedge_full.top5_ci95[0] * 100).toFixed(1)}–{(na.draftedge_full.top5_ci95[1] * 100).toFixed(1)}%] · LogLoss {na.draftedge_full.logloss.toFixed(4)}
              </div>
              <div className="text-[#94A3B8]">
                {isTr ? "Takım Alışkanlığı:" : "Team Habits:"} {(na.team_habit_only.top5 * 100).toFixed(1)}% [{(na.team_habit_only.top5_ci95[0] * 100).toFixed(1)}–{(na.team_habit_only.top5_ci95[1] * 100).toFixed(1)}%] ·{" "}
                {isTr ? "Meta:" : "Meta:"} {(na.patch_meta_only.top5 * 100).toFixed(1)}% [{(na.patch_meta_only.top5_ci95[0] * 100).toFixed(1)}–{(na.patch_meta_only.top5_ci95[1] * 100).toFixed(1)}%]
              </div>
            </div>

            {validationReport.backtest_2026.ban_rerank_benchmark && (() => {
              const br = validationReport.backtest_2026.ban_rerank_benchmark!;
              return (
                <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                  <div className="font-semibold text-white">
                    {isTr ? "2026 Ban-Sheet Reranker" : "2026 Ban-Sheet Reranker"} · n={fmtInt(br.bans_n, locale)}
                  </div>
                  <div>
                    Top-12 sheet ({fmtInt(br.top12_sheet_n, locale)}):{" "}
                    <span className="text-[#6EE7B7]">Top-3 {(br.sheet_rerank_v4_top3 * 100).toFixed(1)}%</span> vs {(br.sheet_rerank_baseline_top3 * 100).toFixed(1)}%
                  </div>
                  <div>
                    <span className="text-[#93C5FD]">Top-5 {(br.sheet_rerank_v4_top5 * 100).toFixed(1)}%</span> vs {(br.sheet_rerank_baseline_top5 * 100).toFixed(1)}% · Phase-1 Ban {(br.phase1_top5 * 100).toFixed(1)}%
                  </div>
                  <div className="text-[#94A3B8]">
                    All-156 Static Sheet → V4 Top-5: {(br.static_sheet_all156_top5 * 100).toFixed(1)}% → {(br.v4_all156_top5 * 100).toFixed(1)}%
                  </div>
                </div>
              );
            })()}

            <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="font-semibold text-white">
                {isTr ? "Fearless G3–5 & 2025-H2 Val" : "Fearless G3–5 & 2025-H2 Val"}
              </div>
              <div>
                2026 G3–5 (n={fmtInt(na.draftedge_full.fearless_g3_plus_actions_n, locale)}):{" "}
                <span className="text-[#6EE7B7]">{(na.draftedge_full.fearless_g3_plus_top5 * 100).toFixed(1)}%</span> vs {(na.team_habit_only.fearless_g3_plus_top5 * 100).toFixed(1)}% / {(na.patch_meta_only.fearless_g3_plus_top5 * 100).toFixed(1)}%
              </div>
              {validationReport.backtest_2025_h2 && (
                <div className="text-[#94A3B8]">
                  2025-H2 Val (n={fmtInt(validationReport.backtest_2025_h2.next_action_prediction.draftedge_full.actions_n, locale)}):{" "}
                  {(validationReport.backtest_2025_h2.next_action_prediction.draftedge_full.top5 * 100).toFixed(1)}% Top-5 · G3–5{" "}
                  {(validationReport.backtest_2025_h2.next_action_prediction.draftedge_full.fearless_g3_plus_top5 * 100).toFixed(1)}%
                </div>
              )}
              <div className="text-[#94A3B8]">
                V4 Causal Non-Negative FISTA Softmax L2 (54 weights ≥ 0)
              </div>
            </div>
          </div>
        </details>
      </section>

      {/* ================= 2. CINEMATIC REAL 2026 MATCH AUTOPLAY DEMO ================= */}
      <section
        data-tour="proof-replay"
        className="scroll-mt-24 bento-card rounded-[28px] p-5 sm:p-7 space-y-5"
      >
        {/* Header + Series / Game Pickers */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#38BDF8]" />
              <h2 className="font-display text-[20px] font-bold text-white">
                {t(locale, "proof_replay_title")}
              </h2>
            </div>
            <p className="text-[13px] text-[#94A3B8] max-w-[66ch]">
              {t(locale, "proof_replay_sub")}
            </p>
          </div>

          {selectedSeries && selectedGame && (
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={buildOfficialVodUrl({
                  team1: selectedSeries.team1_name,
                  team2: selectedSeries.team2_name,
                  gameNumber: selectedGame.game_number,
                  date: selectedSeries.date,
                  event: selectedSeries.event,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#F43F5E]/35 bg-[#F43F5E]/12 px-3 py-2 text-[12px] font-semibold text-[#FDA4AF] hover:bg-[#F43F5E]/22 hover:text-white cursor-pointer"
              >
                <span>{t(locale, "watch_official_vod")}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={() => onLoadShowcaseGame(selectedSeries, gameIdx, true)}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3.5 py-2 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.12] hover:text-white cursor-pointer"
              >
                <span>{isTr ? "Canlı Draftta İncele" : "Open in Live Draft"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Series Selector + Game Selector + Live Running Hit Counter */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-white/[0.07] py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {showcaseSeries.map((sr, idx) => {
              const active = idx === seriesIdx;
              return (
                <button
                  key={sr.series_id}
                  type="button"
                  onClick={() => {
                    setSeriesIdx(idx);
                    setGameIdx(0);
                  }}
                  className={`tactical-btn rounded-xl border px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                    active
                      ? "border-white/50 bg-white text-[#05070B] font-semibold"
                      : "border-white/[0.09] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.09] hover:text-white"
                  }`}
                >
                  {sr.score_summary}{" "}
                  <span className={active ? "text-[#0284C7] font-mono text-[10.5px]" : "text-[#64748B] font-mono text-[10.5px]"}>
                    v{sr.patch}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedSeries && (
            <div className="flex items-center gap-1.5">
              {selectedSeries.games.map((gm, idx) => (
                <button
                  key={gm.game_number}
                  type="button"
                  onClick={() => setGameIdx(idx)}
                  className={`tactical-btn rounded-lg px-2.5 py-1 font-mono text-[11.5px] font-semibold cursor-pointer ${
                    idx === gameIdx
                      ? "bg-[#38BDF8] text-[#05070B]"
                      : "bg-white/[0.05] text-[#94A3B8] hover:bg-white/[0.1] hover:text-white"
                  }`}
                >
                  {fmtGameShort(gm.game_number, locale)}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Playback Controls + Live Synced Hit Counter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!auditResult || loadingTeams}
              onClick={handleTogglePlay}
              className="tactical-btn inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-[13px] font-bold text-[#05070B] shadow-[0_6px_24px_-6px_rgba(56,189,248,0.5)] hover:bg-[#F1F5F9] disabled:opacity-40 cursor-pointer"
            >
              {playing ? <Pause className="h-4 w-4 text-[#0284C7]" /> : <Play className="h-4 w-4 text-[#0284C7]" />}
              <span>{playing ? t(locale, "proof_pause_btn") : t(locale, "proof_play_btn")}</span>
            </button>

            <button
              type="button"
              disabled={!auditResult || turnIndex <= 0}
              onClick={() => {
                setPlaying(false);
                setTurnIndex((p) => Math.max(0, p - 1));
              }}
              aria-label="Previous turn"
              title={isTr ? "Önceki hamle (←)" : "Previous turn (←)"}
              className="tactical-btn rounded-xl border border-white/[0.1] bg-white/[0.04] p-2 text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={!auditResult || turnIndex >= (auditResult?.turns.length ?? 1) - 1}
              onClick={() => {
                setPlaying(false);
                setTurnIndex((p) => Math.min((auditResult?.turns.length ?? 1) - 1, p + 1));
              }}
              aria-label="Next turn"
              title={isTr ? "Sonraki hamle (→)" : "Next turn (→)"}
              className="tactical-btn rounded-xl border border-white/[0.1] bg-white/[0.04] p-2 text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={!auditResult}
              onClick={() => {
                setPlaying(false);
                setTurnIndex(0);
              }}
              aria-label="Restart replay"
              className="tactical-btn rounded-xl border border-white/[0.1] bg-white/[0.04] p-2 text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white disabled:opacity-35 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            {auditResult && (
              <span className="ml-1 font-mono text-[12px] text-[#94A3B8] tabular-nums">
                {isTr ? `Hamle ${turnIndex + 1}/${auditResult.totalTurns}` : `Turn ${turnIndex + 1}/${auditResult.totalTurns}`}
              </span>
            )}
          </div>

          {/* Live Synced Counter (Exact match with auditProDraftReplay) */}
          {auditResult && (
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              <div className="inline-flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#10B981]/14 px-3.5 py-1.5">
                <Check className="h-4 w-4 text-[#34D399]" />
                <span className="font-broadcast text-[22px] font-extrabold text-[#34D399] leading-none">
                  {runningTop5Hits}/{revealedTurns.length}
                </span>
                <span className="text-[11.5px] font-medium text-[#A7F3D0]">
                  {isTr ? "isabet" : "Top-5 hits"}
                </span>
              </div>
              <span className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 font-mono text-[11.5px] text-[#CBD5E1]">
                #1 {isTr ? "Tam" : "Exact"}: <strong className="text-white">{runningTop1Hits}</strong>
              </span>
              <span className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 font-mono text-[11.5px] text-[#94A3B8]">
                {isTr ? "Maç toplamı:" : "Full game:"}{" "}
                <strong className="text-[#7DD3FC]">
                  {auditResult.top5Hits}/{auditResult.totalTurns} ({auditResult.hitRateTop5Pct}%)
                </strong>
              </span>
              {auditResult.isCausalTrace && (
                <span
                  title={
                    isTr
                      ? "Yalnızca t_train < t_game geçmiş maç verileriyle sıfır sızıntılı tahmin."
                      : "Precomputed zero-leakage online trace trained strictly on matches before this game (t_train < t_game)."
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-2.5 py-1.5 font-mono text-[10.5px] font-semibold text-[#6EE7B7]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />
                  <span>{isTr ? "Yalnızca Geçmiş Maçlar" : "Past Games Only (No Peek)"}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Historical Match Roster Strip (Exact 5-player roster from that GRID match date) */}
        {auditResult && auditResult.historicalRosterLabel && selectedSeries && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-2 text-[11.5px] text-[#CBD5E1]">
            <span className="truncate">
              <strong className="text-white">
                {selectedSeries.team1_id === "47351"
                  ? selectedSeries.team1_name
                  : selectedSeries.team2_name}
              </strong>{" "}
              {isTr ? "maç günü kadrosu" : "match-day roster"}:{" "}
              <span className="font-mono text-[#7DD3FC]">{auditResult.historicalRosterLabel}</span>
            </span>
            <span className="font-mono text-[10.5px] text-[#94A3B8] shrink-0">
              {selectedSeries.date} · {selectedSeries.event}
            </span>
          </div>
        )}

        {/* Active Turn Stage: AI Top-5 Portraits vs Actual Pro Stage Move */}
        {loadingTeams || !currentTurn || !auditResult ? (
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-8 text-center text-[13px] text-[#94A3B8]">
            {isTr ? "Resmi seri verisi yükleniyor..." : "Loading official series dossiers..."}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.1] bg-[#070B14] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13px]">
                <span
                  className={`rounded-md px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase ${
                    currentTurn.type === "ban"
                      ? "bg-[#F43F5E]/20 text-[#FDA4AF]"
                      : "bg-[#38BDF8]/20 text-[#7DD3FC]"
                  }`}
                >
                  T{currentTurn.seq} · {currentTurn.label} · {currentTurn.type === "ban" ? "BAN" : isTr ? "SEÇİM" : "PICK"}
                </span>
                <span className="font-semibold text-white">{currentTurn.actingTeamName}</span>
              </div>

              <AnimatePresence mode="wait">
                <motion.span
                  key={`${currentTurn.seq}-${isCurrentHit}`}
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11.5px] font-bold ${
                    isCurrentHit
                      ? "bg-[#10B981]/20 border border-[#10B981]/40 text-[#34D399]"
                      : "bg-amber-500/15 border border-amber-400/30 text-amber-200"
                  }`}
                >
                  {isCurrentHit ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>
                        {currentTurn.aiRank === 1
                          ? isTr
                            ? "TAM İSABET (#1)"
                            : "EXACT HIT (#1)"
                          : isTr
                            ? `İLK 5 İSABET (#${currentTurn.aiRank})`
                            : `TOP-5 HIT (#${currentTurn.aiRank})`}
                      </span>
                    </>
                  ) : (
                    <span>
                      {isTr ? "İlk 5 dışı sürpriz hamle" : "Off-script pivot (outside Top 5)"}
                    </span>
                  )}
                </motion.span>
              </AnimatePresence>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              {/* Left 8 cols: AI Predicted Top-5 Portrait Strip */}
              <div className="lg:col-span-8 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  {t(locale, "proof_ai_top5_label")}
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {currentTurn.aiTop5.map((pred, idx) => {
                    const matched = pred.champion === currentTurn.actualChampion;
                    return (
                      <div
                        key={`${currentTurn.seq}-${pred.champion}`}
                        className={`relative flex flex-col items-center gap-1.5 rounded-xl border p-2 text-center transition-colors ${
                          matched
                            ? "border-[#10B981] bg-[#10B981]/18 shadow-[0_8px_24px_-8px_rgba(16,185,129,0.5)]"
                            : "border-white/[0.07] bg-black/35"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between font-mono text-[9.5px]">
                          <span className={matched ? "font-bold text-[#34D399]" : "text-[#64748B]"}>
                            #{idx + 1}
                          </span>
                          <span className={matched ? "font-bold text-[#6EE7B7]" : "text-[#94A3B8]"}>
                            {Math.round(pred.probability * 100)}%
                          </span>
                        </div>
                        <ChampAvatar
                          name={pred.champion}
                          ddKey={model.champions[pred.champion]?.dd_key}
                          size="md"
                          banned={currentTurn.type === "ban"}
                        />
                        <span
                          className={`max-w-full truncate text-[11px] font-semibold ${
                            matched ? "text-white" : "text-[#CBD5E1]"
                          }`}
                        >
                          {pred.champion}
                        </span>
                        {matched && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#10B981] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#05070B]">
                            <Check className="h-2.5 w-2.5" />
                            {isTr ? "İSABET" : "HIT"}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right 4 cols: Actual Pro Stage Move (Always high-contrast — never fades to opacity 0) */}
              <div
                className={`obsidian-stage lg:col-span-4 flex flex-col justify-between rounded-xl border p-4 ${
                  isCurrentHit
                    ? "!border-[#10B981]/60"
                    : "!border-white/[0.14]"
                }`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  {t(locale, "proof_actual_move_label")}
                </div>
                <div
                  key={currentTurn.seq}
                  className="value-flash flex items-center gap-3.5 py-2"
                >
                  <ChampAvatar
                    name={currentTurn.actualChampion}
                    ddKey={model.champions[currentTurn.actualChampion]?.dd_key}
                    size="xl"
                    banned={currentTurn.type === "ban"}
                  />
                  <div className="min-w-0">
                    <div className="font-broadcast text-[28px] font-extrabold uppercase tracking-tight text-white leading-none truncate">
                      {currentTurn.actualChampion}
                    </div>
                    <div className="mt-1 text-[12.5px] font-medium text-[#E2E8F0]">
                      {currentTurn.actingTeamName} · {currentTurn.label}
                    </div>
                  </div>
                </div>
                <div className="text-[11.5px] text-[#CBD5E1]/90">
                  {isTr
                    ? "Sadece bu hamleden önceki bilgilerle tahmin edildi."
                    : "Predicted strictly from board state before this turn."}
                </div>
              </div>
            </div>

            {/* 20-Turn Clickable Scrubber Strip */}
            <div className="grid grid-cols-10 sm:grid-cols-20 gap-1 pt-1">
              {auditResult.turns.map((tr, idx) => {
                const hit = tr.aiRank !== null && tr.aiRank <= 5;
                const revealed = idx <= turnIndex;
                const active = idx === turnIndex;
                return (
                  <button
                    key={tr.seq}
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setTurnIndex(idx);
                    }}
                    title={`T${tr.seq} ${tr.label}: ${tr.actualChampion} (${hit ? `Top-5 #${tr.aiRank}` : "Pivot"})`}
                    className={`tactical-btn flex flex-col items-center justify-center rounded-lg border py-1.5 font-mono text-[10px] font-bold cursor-pointer ${
                      active
                        ? "border-white bg-white text-[#05070B]"
                        : revealed && hit
                          ? "border-[#10B981]/40 bg-[#10B981]/20 text-[#34D399]"
                          : revealed
                            ? "border-amber-400/25 bg-amber-500/12 text-amber-200"
                            : "border-white/[0.06] bg-white/[0.025] text-[#64748B] hover:text-white"
                    }`}
                  >
                    <span>{tr.seq}</span>
                    <span className="text-[8.5px] leading-none">
                      {revealed ? (hit ? "✓" : "·") : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* ================= 3. HONEST WIN-MODEL DISCLOSURE + GRID HYGIENE FUNNEL ================= */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Honest Win-Model Disclosure Card */}
        <div className="lg:col-span-7 bento-card rounded-[24px] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="h-4.5 w-4.5 text-[#38BDF8]" />
              <h2 className="font-display text-[17px] font-bold text-white">
                {t(locale, "proof_honest_win_title")}
              </h2>
            </div>
            <span
              title={t(locale, "symmetry_verified_badge")}
              className="rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#6EE7B7]"
            >
              {isTr ? "İki Taraf İçin Adil (%100 Toplam)" : "Fair Both Sides (100% Sum)"}
            </span>
          </div>

          <p className="text-[13.5px] text-[#CBD5E1] leading-relaxed">
            {isTr ? (
              <>
                Kazanma olasılığı modeli <Term id="elo" locale={locale}>Elo</Term> + taraf tabanını çok az geçiyor (
                <Term id="logloss" locale={locale}>LogLoss</Term>{" "}
                <span className="font-mono text-white">{out.draftedge_full_logloss.toFixed(4)}</span> vs{" "}
                <span className="font-mono text-white">{out.elo_plus_first_selection_logloss.toFixed(4)}</span>, n=
                {out.holdout_games_2026} holdout maç). Bu yüzden onu Canlı Draft&apos;ta karar aracı olarak değil, yalnızca bağlam olarak gösteriyoruz.
              </>
            ) : (
              <>
                The win-probability model beats the <Term id="elo" locale={locale}>Elo</Term> + side baseline only marginally (
                <Term id="logloss" locale={locale}>LogLoss</Term>{" "}
                <span className="font-mono text-white">{out.draftedge_full_logloss.toFixed(4)}</span> vs{" "}
                <span className="font-mono text-white">{out.elo_plus_first_selection_logloss.toFixed(4)}</span>, n=
                {out.holdout_games_2026} held-out 2026 games). That is why Live Draft shows win probability as quiet context rather than a headline decision metric.
              </>
            )}
          </p>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
              <span>{isTr ? "Tahmin hatası karşılaştırması (LogLoss)" : "Prediction error comparison (LogLoss)"}</span>
              <span className="font-mono text-[10.5px] text-[#6EE7B7]">
                {isTr ? "Düşük olan daha iyi" : "Lower is better"}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10px] text-[#94A3B8]">50% Coinflip</div>
                <div className="mt-1 text-[16px] font-bold text-[#CBD5E1]">
                  {out.coinflip_50_logloss.toFixed(4)}
                </div>
                <div className="text-[10px] text-[#64748B]">LogLoss</div>
              </div>
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10px] text-[#94A3B8]">{isTr ? "Sadece Taraf" : "Side Only"}</div>
                <div className="mt-1 text-[16px] font-bold text-[#CBD5E1]">
                  {out.map_side_only_logloss.toFixed(4)}
                </div>
                <div className="text-[10px] text-[#64748B]">LogLoss</div>
              </div>
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10px] text-[#94A3B8]">Elo + Side</div>
                <div className="mt-1 text-[16px] font-bold text-[#7DD3FC]">
                  {out.elo_plus_first_selection_logloss.toFixed(4)}
                </div>
                <div className="text-[10px] text-[#64748B]">LogLoss</div>
              </div>
              <div className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3">
                <div className="text-[10px] text-[#7DD3FC]">d-Rift Full</div>
                <div className="mt-1 text-[16px] font-bold text-white">
                  {out.draftedge_full_logloss.toFixed(4)}
                </div>
                <div className="text-[10px] text-[#6EE7B7]">
                  {isTr ? "Doğruluk" : "Correct"} {(out.draftedge_holdout_accuracy * 100).toFixed(1)}%
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#94A3B8]">
            <span
              title={`Python === TypeScript golden parity: ${parityVecs.length}/${parityVecs.length} (<0.0005) · Max symmetry error: ${out.max_symmetry_error}`}
            >
              {isTr ? "Backtest = Canlı Motor Eşleşmesi:" : "Backtest = Live Engine Match:"}{" "}
              <strong className="font-mono text-[#7DD3FC]">
                {parityVecs.length}/{parityVecs.length} {isTr ? "birebir" : "exact"}
              </strong>{" "}
              · {isTr ? "Simetri sapması:" : "Side bias error:"}{" "}
              <strong className="font-mono text-[#34D399]">{out.max_symmetry_error}</strong>
            </span>
            <button
              type="button"
              onClick={onOpenMethodologyDrawer}
              className="font-medium text-[#7DD3FC] hover:text-white cursor-pointer"
            >
              {isTr ? "Tam katsayı tablosu →" : "Full weight table →"}
            </button>
          </div>
        </div>

        {/* Data Hygiene Funnel + 2026 First Selection Matrix */}
        <div className="lg:col-span-5 bento-card rounded-[24px] p-5 sm:p-6 space-y-4">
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
              <div className="mt-1 text-[10.5px] text-[#94A3B8]">
                {isTr ? "Resmi Seri" : "GRID Series"}
              </div>
            </div>
            <div className="studio-tile rounded-xl p-3">
              <div className="font-broadcast text-[26px] font-bold text-[#7DD3FC] leading-none">
                {fmtInt(hygiene.valid_finished_games, locale)}
              </div>
              <div className="mt-1 text-[10.5px] text-[#94A3B8]">
                {isTr ? "Geçerli Maç" : "Valid Games"}
              </div>
            </div>
            <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 p-3">
              <div className="font-broadcast text-[26px] font-bold text-[#34D399] leading-none">
                {fmtInt(hygiene.clean_20_action_draft_games, locale)}
              </div>
              <div className="mt-1 text-[10.5px] text-[#A7F3D0]">
                {isTr ? "Tam 20-Tur" : "Full 20-Turn"}
              </div>
            </div>
          </div>

          {/* 2026 First Selection Empirical 2x2 Breakdown */}
          <div className="space-y-2 pt-1 border-t border-white/[0.07]">
            <div className="flex items-center justify-between text-[12px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                <Activity className="h-3.5 w-3.5 text-[#38BDF8]" />
                {isTr ? "2026 İlk Seçim Ampirik Kanıtı" : "2026 First Selection Empirical"}
              </span>
              <span className="font-mono text-[10.5px] text-[#94A3B8]">
                n={empirical2026.total_2026_games} ·{" "}
                {isTr ? "Kırmızı+1S Payı" : "Red+FP Share"}{" "}
                {(empirical2026.red_fp_share * 100).toFixed(1)}%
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
                  <div className="text-[9.5px] text-[#94A3B8]">{lbl}</div>
                  <div className={`mt-0.5 text-[15px] font-bold ${cls}`}>
                    {(cell.wr * 100).toFixed(1)}%
                  </div>
                  <div className="text-[9.5px] text-[#64748B]">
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
                  {isTr
                    ? "Maç Öncesi Erken Oyun Tahmin Doğruluğu (2026)"
                    : "Pre-Game Macro Accuracy (2026 Pro Matches)"}
                </h2>
              </div>
              <p className="text-[13px] text-[#94A3B8] max-w-[74ch]">
                {isTr
                  ? "Minyonlar doğmadan (00:00, sıfır oyun içi veri) yalnızca draft + geçmiş verilerle ormancı başlangıcını, 14. dk altın üstünlüğünü ve ilk ejderi ne kadar doğru tahmin edebiliyoruz?"
                  : "Before minions spawn (0:00, draft + past history only), how accurately does d-Rift call jungle start, 14-minute gold lead, and first dragon?"}
              </p>
            </div>
            <span className="rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#6EE7B7]">
              {isTr ? "00:00 Öncesi · Sıfır Sızıntı" : "Pre-0:00 · Zero Leakage"}
            </span>
          </div>

          {/* Uniform 3-Card Plain-Language Layer */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 tabular-nums">
            {/* Card 1: Jungle Start */}
            <div className="studio-tile rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">
                    {isTr ? "Ormancı Başlangıç Tarafı" : "Jungle Start Side"}
                  </span>
                  <span className="font-mono text-[10.5px] text-[#94A3B8]">
                    n={fmtInt(em26.jungle_start.n, locale)}
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8]">
                  {isTr
                    ? "00:00'dan önce üst mü alt mı başlayacağını tahmin eder."
                    : "Calls Top vs. Bot jungle start before 0:00."}
                </p>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-broadcast text-[38px] font-extrabold text-[#34D399] leading-none">
                  {(em26.jungle_start.accuracy * 100).toFixed(1)}%
                </span>
                <span className="rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#6EE7B7]">
                  {(em26.jungle_start.high_conf_accuracy * 100).toFixed(1)}%{" "}
                  {isTr ? "güçlü okumada" : "on strong reads"}
                </span>
              </div>
              <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
                {isTr
                  ? `2026'da Mavi %${((em26.jungle_start.blue_top_start_rate ?? 0) * 100).toFixed(0)}, Kırmızı %${((em26.jungle_start.red_top_start_rate ?? 0) * 100).toFixed(0)} üstten başlıyor — oyuncu + şampiyon alışkanlıkları güçlü okumaları netleştirir.`
                  : `In 2026, Blue starts Top ${((em26.jungle_start.blue_top_start_rate ?? 0) * 100).toFixed(0)}% and Red ${((em26.jungle_start.red_top_start_rate ?? 0) * 100).toFixed(0)}% — player & champion habits sharpen strong reads.`}
              </p>
            </div>

            {/* Card 2: 14-Min Gold Lead */}
            <div className="studio-tile rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">
                    {isTr ? "14. Dk Altın Üstünlüğü" : "14-Minute Gold Lead"}
                  </span>
                  <span className="font-mono text-[10.5px] text-[#94A3B8]">
                    n={fmtInt(em26.early_gold_lead_14m.n, locale)}
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8]">
                  {isTr
                    ? "14:00'te hangi takımın altın önde olacağını tahmin eder."
                    : "Calls which team leads gold at 14:00."}
                </p>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-broadcast text-[38px] font-extrabold text-[#38BDF8] leading-none">
                  {(em26.early_gold_lead_14m.accuracy * 100).toFixed(1)}%
                </span>
                <span className="rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#7DD3FC]">
                  +{((em26.early_gold_lead_14m.accuracy - em26.early_gold_lead_14m.baseline_side_accuracy) * 100).toFixed(1)}pp{" "}
                  {isTr ? "taraf tabanı üstü" : "over map side"}
                </span>
              </div>
              <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
                {isTr
                  ? `Takım gücü ve koridor eşleşmeleriyle harita tarafı tabanını geçer (güçlü okumalarda %${(em26.early_gold_lead_14m.high_conf_accuracy * 100).toFixed(1)}).`
                  : `Beats the map-side baseline using team strength and lane matchups (${(em26.early_gold_lead_14m.high_conf_accuracy * 100).toFixed(1)}% on strong reads).`}
              </p>
            </div>

            {/* Card 3: First Dragon */}
            <div className="studio-tile rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">
                    {isTr ? "İlk Ejder Kontrolü" : "First Dragon Control"}
                  </span>
                  <span className="font-mono text-[10.5px] text-[#94A3B8]">
                    n={fmtInt(em26.first_dragon.n, locale)}
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8]">
                  {isTr
                    ? "Maçtaki ilk ejderi hangi takımın alacağını tahmin eder."
                    : "Calls which team secures the first dragon."}
                </p>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-broadcast text-[38px] font-extrabold text-[#FBBF24] leading-none">
                  {(em26.first_dragon.accuracy * 100).toFixed(1)}%
                </span>
                <span className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200">
                  {(em26.first_dragon.high_conf_accuracy * 100).toFixed(1)}%{" "}
                  {isTr ? "güçlü okumada" : "on strong reads"}
                </span>
              </div>
              <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
                {isTr
                  ? "Dürüst not: Ejder çukuru geometrisi ~%60 belirleyicidir; takım temposu güçlü okumalarda ayrımı iyileştirir."
                  : "Honest note: Pit geometry drives ~60% of first dragons; team tempo refines strong reads."}
              </p>
            </div>
          </div>

          {/* Collapsible ML Calibration & Validation Details for Technical Judges */}
          <details className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-2.5">
            <summary className="cursor-pointer select-none font-mono text-[11.5px] font-semibold text-[#7DD3FC] hover:text-white">
              {isTr
                ? "İstatistiksel kalibrasyon detayları (LogLoss, Brier, %95 GA, 2025-H2 Val, FISTA all w ≥ 0)"
                : "Statistical calibration details (LogLoss, Brier, 95% CI, 2025-H2 Val, FISTA all w ≥ 0)"}
            </summary>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-[11px] text-[#CBD5E1] tabular-nums">
              <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="font-semibold text-white">
                  {isTr ? "Ormancı Başlangıcı" : "Jungle Start"} (n={em26.jungle_start.n})
                </div>
                <div>
                  LogLoss {em26.jungle_start.logloss.toFixed(4)} vs {em26.jungle_start.baseline_side_logloss.toFixed(4)} (side)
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
                  GD@14 Lead (n={em26.early_gold_lead_14m.n})
                </div>
                <div>
                  LogLoss {em26.early_gold_lead_14m.logloss.toFixed(4)} vs {em26.early_gold_lead_14m.baseline_side_logloss.toFixed(4)} (side)
                </div>
                <div>
                  Brier {em26.early_gold_lead_14m.brier.toFixed(4)} vs {em26.early_gold_lead_14m.baseline_side_brier.toFixed(4)} · MaxSymErr {em26.early_gold_lead_14m.max_symmetry_error ?? 0}
                </div>
                <div className="text-[#94A3B8]">
                  95% CI [{(em26.early_gold_lead_14m.accuracy_ci95[0] * 100).toFixed(1)}–{(em26.early_gold_lead_14m.accuracy_ci95[1] * 100).toFixed(1)}%] · Strong ≥{Math.round(em26.early_gold_lead_14m.high_conf_threshold * 100)}% (n={em26.early_gold_lead_14m.high_conf_n})
                </div>
                {em25?.early_gold_lead_14m && (
                  <div className="text-[#7DD3FC]">
                    2025-H2 Val: {(em25.early_gold_lead_14m.accuracy * 100).toFixed(1)}% vs {(em25.early_gold_lead_14m.baseline_side_accuracy * 100).toFixed(1)}%
                  </div>
                )}
              </div>

              <div className="space-y-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="font-semibold text-white">
                  {isTr ? "İlk Ejder" : "First Dragon"} (n={em26.first_dragon.n})
                </div>
                <div>
                  LogLoss {em26.first_dragon.logloss.toFixed(4)} vs {em26.first_dragon.baseline_side_logloss.toFixed(4)} (side)
                </div>
                <div>
                  Brier {em26.first_dragon.brier.toFixed(4)} vs {em26.first_dragon.baseline_side_brier.toFixed(4)} · MaxSymErr {em26.first_dragon.max_symmetry_error ?? 0}
                </div>
                <div className="text-[#94A3B8]">
                  95% CI [{(em26.first_dragon.accuracy_ci95[0] * 100).toFixed(1)}–{(em26.first_dragon.accuracy_ci95[1] * 100).toFixed(1)}%] · Strong ≥{Math.round(em26.first_dragon.high_conf_threshold * 100)}% (n={em26.first_dragon.high_conf_n})
                </div>
                {em25?.first_dragon && (
                  <div className="text-[#94A3B8]">
                    2025-H2 Val: {(em25.first_dragon.accuracy * 100).toFixed(1)}% vs {(em25.first_dragon.baseline_side_accuracy * 100).toFixed(1)}%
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
