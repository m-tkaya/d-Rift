"use client";

import React, { useMemo } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  ClipboardCopy,
  Compass,
  Layers,
  ShieldCheck,
  Sparkles,
  Swords,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { SectionHeading } from "./TacticalPrimitives";
import { t } from "@/lib/i18n";
import type {
  ActiveWorkspace,
  DraftModelBundle,
  FilmRoomQuery,
  Locale,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "@/lib/types";

interface HomeCommandCenterProps {
  teamsIndex: TeamsIndexBundle;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSwapTeams: () => void;
  onNavigate: (ws: ActiveWorkspace) => void;
  onOpenMethodology: () => void;
  onOpenPatchIntel: (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  model: DraftModelBundle;
  validationReport: ValidationReportBundle;
  locale: Locale;
}

/**
 * Quiet-Luxury Command Center (Home / Main Menu).
 * Eliminates first-load cognitive overload: pick a matchup in 1 click, then launch
 * cleanly into Team Scouting, Player Lab, Bo5 Planner, or Live Fearless Draft.
 */
export function HomeCommandCenter({
  teamsIndex,
  ourTeam,
  oppTeam,
  onSelectOurTeam,
  onSelectOppTeam,
  onSwapTeams,
  onNavigate,
  onOpenMethodology,
  onOpenPatchIntel,
  onOpenFilmRoom,
  model,
  validationReport,
  locale,
}: HomeCommandCenterProps) {
  // Resolve popular preset pro matchups dynamically from teamsIndex
  const featuredMatchups = useMemo(() => {
    const findId = (needle: string) =>
      teamsIndex.teams.find((tm) => tm.team_name.toLowerCase().includes(needle.toLowerCase()))?.team_id;
    const candidates: Array<{ label: string; tag: string; a?: string; b?: string }> = [
      { label: "Cloud9 Kia vs FlyQuest", tag: "LCS 2026", a: findId("Cloud9"), b: findId("FlyQuest") },
      { label: "Cloud9 Kia vs LYON", tag: "LCS Playoffs", a: findId("Cloud9"), b: findId("LYON") },
      { label: "T1 vs Gen.G", tag: "LCK", a: findId("T1"), b: findId("Gen.G") },
      { label: "G2 Esports vs Karmine Corp", tag: "LEC 2026", a: findId("G2 Esports"), b: findId("Karmine") },
    ];
    return candidates.filter((c): c is { label: string; tag: string; a: string; b: string } => Boolean(c.a && c.b));
  }, [teamsIndex.teams]);

  const topTeams2026 = useMemo(() => {
    return teamsIndex.teams
      .filter((tm) => tm.has_2026 && tm.tier !== "tier2")
      .sort((a, b) => b.elo - a.elo)
      .slice(0, 6);
  }, [teamsIndex.teams]);

  const topPatchChamps = useMemo(() => {
    return Object.values(model.champions)
      .sort((a, b) => b.patch_presence - a.patch_presence)
      .slice(0, 6);
  }, [model.champions]);

  const h2h = ourTeam.h2h_by_opp?.[oppTeam.team_id];
  const fs26 = teamsIndex.empirical_2026_first_selection;
  const btFull = validationReport.backtest_2026.next_action_prediction.draftedge_full;
  const btMeta = validationReport.backtest_2026.next_action_prediction.patch_meta_only;
  const bt25 = validationReport.backtest_2025_h2?.next_action_prediction?.draftedge_full;
  const outEval = validationReport.backtest_2026.outcome_draft_edge_model;

  const patchWindowLabel = useMemo(() => {
    const pw = teamsIndex.active_patch_window;
    if (!pw || pw.length === 0) return "S16";
    if (pw.length === 1) return `v${pw[0]}`;
    return `v${pw[0]}–${pw[pw.length - 1]}`;
  }, [teamsIndex.active_patch_window]);

  const handleCopyCoachBrief = () => {
    const topDenials = oppTeam.how_to_win
      .filter((c) => c.type === "priority_denial" && c.champion)
      .slice(0, 3)
      .map(
        (c) =>
          `- Deny ${c.champion} (${c.player_name} ${c.role.toUpperCase()}): ${Math.round((c.with_wr ?? 0) * 100)}% WR (${c.with_k}/${c.with_n}g), -${Math.round((c.wr_drop_when_denied ?? 0) * 100)}pp when denied`
      );
    const protectLines = ourTeam.protect_our_picks
      .slice(0, 3)
      .map(
        (p) =>
          `- Protect ${p.champion} (${p.player_name}): banned ${Math.round(p.ban_against_rate * 100)}% (${p.banned_against_k}/${p.games_n}g, +${Math.round(p.excess_ban_rate * 100)}pp vs meta)`
      );
    const md = [
      `# DraftEdge Pre-Match Coach Brief: ${ourTeam.team_name} vs ${oppTeam.team_name}`,
      `Opponent Coach: ${oppTeam.coach_dna.active_regime.head_coach} | Elo: ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)}`,
      h2h
        ? `Direct H2H: ${h2h.series_wins}–${h2h.series_losses} series (${h2h.wins}–${h2h.games - h2h.wins} games) | Mutual Bans: ${h2h.bans_by_us.slice(0, 3).join(", ")} / ${h2h.bans_by_opp.slice(0, 3).join(", ")}`
        : `Direct H2H: First recorded meeting in 2025–2026 GRID corpus`,
      "",
      `## Priority Denials vs ${oppTeam.team_name}`,
      ...(topDenials.length > 0 ? topDenials : ["- No single-champ denial exceeds +5pp threshold; prioritize Fearless pool pinch."]),
      "",
      `## Target-Ban Protection (${ourTeam.team_name})`,
      ...(protectLines.length > 0 ? protectLines : ["- Balanced target-ban distribution across starters."]),
      "",
      `## Season 16 Early Macro (${oppTeam.team_name})`,
      `- GD@14: ${oppTeam.macro.avg_gd14 !== null ? `${oppTeam.macro.avg_gd14 >= 0 ? "+" : ""}${oppTeam.macro.avg_gd14}g` : "n/a"} | First Voidgrubs (8:00): ${Math.round(oppTeam.macro.first_grubs.rate * 100)}% | First Dragon: ${Math.round(oppTeam.macro.first_dragon.rate * 100)}%`,
      `- Control Wards/g: ${oppTeam.macro.avg_control_wards ?? "n/a"} | Baron Power Play: ${oppTeam.macro.avg_baron_power_play !== null && oppTeam.macro.avg_baron_power_play !== undefined ? `${oppTeam.macro.avg_baron_power_play >= 0 ? "+" : ""}${oppTeam.macro.avg_baron_power_play}g` : "n/a"}`,
    ].join("\n");
    navigator.clipboard
      ?.writeText(md)
      .then(() => toast.success(t(locale, "coach_brief_copied")))
      .catch(() => toast.error("Clipboard access blocked."));
  };

  return (
    <div className="space-y-8">
      {/* 1. Calm Editorial Hero + Single-Row Matchup Selector */}
      <section className="luxury-panel relative overflow-hidden rounded-2xl p-6 sm:p-8">
        <div
          className="pointer-events-none absolute -top-24 right-0 h-72 w-72 rounded-full opacity-25 blur-3xl"
          style={{ background: "radial-gradient(circle, rgba(217,179,108,0.55), transparent 70%)" }}
        />

        <div className="relative z-10 space-y-6">
          <div className="max-w-3xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-xl sm:rounded-full border border-[#D9B36C]/30 bg-[#D9B36C]/[0.08] px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.12em] text-[#F0D59B]">
              <Sparkles className="h-3 w-3" />
              <span>{t(locale, "home_eyebrow")}</span>
            </div>
            <h1 className="font-display text-[36px] sm:text-[46px] font-semibold uppercase tracking-wide text-[#F6F5F1] leading-[1.03]">
              {t(locale, "home_headline")}
            </h1>
            <p className="text-[14px] leading-relaxed text-[#A1A1AA] max-w-2xl">
              {t(locale, "home_subhead")}
            </p>
          </div>

          {/* Active Matchup Selector Bar */}
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0F]/85 p-4">
            <label className="flex flex-col gap-1 flex-1 min-w-[200px]">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#D9B36C]">
                {t(locale, "our_team")}
              </span>
              <select
                value={ourTeam.team_id}
                onChange={(e) => onSelectOurTeam(e.target.value)}
                className="rounded-lg border border-[#D9B36C]/40 bg-[#121218] px-3.5 py-2 text-[13.5px] font-semibold text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
              >
                {teamsIndex.teams.map((tm) => (
                  <option key={tm.team_id} value={tm.team_id}>
                    {tm.team_name} ({tm.region} · {tm.active_era_label})
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={onSwapTeams}
              title={t(locale, "swap_teams")}
              className="tactical-btn mb-0.5 rounded-lg border border-white/12 bg-white/[0.04] p-2.5 text-[#A1A1AA] hover:border-[#D9B36C]/50 hover:text-[#F0D59B] cursor-pointer"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <label className="flex flex-col gap-1 flex-1 min-w-[200px]">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#7DD3FC]">
                {t(locale, "opponent")}
              </span>
              <select
                value={oppTeam.team_id}
                onChange={(e) => onSelectOppTeam(e.target.value)}
                className="rounded-lg border border-[#38BDF8]/35 bg-[#121218] px-3.5 py-2 text-[13.5px] font-semibold text-[#F6F5F1] focus:border-[#38BDF8] focus:outline-none"
              >
                {teamsIndex.teams.map((tm) => (
                  <option key={tm.team_id} value={tm.team_id}>
                    {tm.team_name} ({tm.region} · {tm.active_era_label})
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={() => onNavigate("cockpit")}
              className="tactical-btn inline-flex items-center gap-2 rounded-lg bg-[#D9B36C] px-5 py-2.5 text-[13px] font-semibold text-[#09090D] hover:bg-[#F0D59B] cursor-pointer"
            >
              <Swords className="h-4 w-4" />
              <span>{t(locale, "nav_cockpit")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 1-Click Popular Pro Matchups + Direct H2H Snapshot */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mr-1">
                {t(locale, "home_featured_matchups")}:
              </span>
              {featuredMatchups.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  onClick={async () => {
                    onSelectOurTeam(m.a);
                    onSelectOppTeam(m.b);
                  }}
                  className="tactical-btn inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[12px] text-[#E4E4E7] hover:border-[#D9B36C]/45 hover:bg-[#D9B36C]/[0.08] cursor-pointer"
                >
                  <span>{m.label}</span>
                  <span className="font-mono text-[9.5px] text-[#D9B36C]">{m.tag}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleCopyCoachBrief}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D9B36C]/35 bg-[#D9B36C]/10 px-3 py-1.5 font-mono text-[11px] font-medium text-[#F0D59B] hover:bg-[#D9B36C]/20 cursor-pointer"
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
              {t(locale, "copy_coach_brief")}
            </button>
          </div>

          {h2h && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-2.5 font-mono text-[11px]">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="uppercase tracking-wider text-[#D9B36C]">{t(locale, "home_h2h_snapshot")}</span>
                <span className="text-[#F6F5F1] font-semibold">
                  {ourTeam.team_name} {h2h.series_wins}–{h2h.series_losses} {oppTeam.team_name}
                </span>
                <span className="text-[#8E8E99]">
                  ({h2h.wins}W–{h2h.games - h2h.wins}L {locale === "tr" ? "maç" : "games"})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-[#A1A1AA]">
                {h2h.bans_by_us.length > 0 && (
                  <span>
                    {locale === "tr" ? "Bizim Banlar:" : "Our Bans:"}{" "}
                    <strong className="text-[#F0D59B]">{h2h.bans_by_us.slice(0, 3).join(", ")}</strong>
                  </span>
                )}
                {h2h.bans_by_opp.length > 0 && (
                  <span>
                    {locale === "tr" ? "Rakip Banlar:" : "Opp Bans:"}{" "}
                    <strong className="text-[#7DD3FC]">{h2h.bans_by_opp.slice(0, 3).join(", ")}</strong>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 2. Four Crystal-Clear Workspace Mission Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {(
          [
            {
              ws: "scouting" as const,
              num: "01",
              title: t(locale, "nav_scouting"),
              desc: t(locale, "home_card_scouting_desc"),
              metric: `${teamsIndex.teams.length} ${locale === "tr" ? "Takım · 7 Senaryo" : "Teams · 7 Scenarios"}`,
              Icon: Compass,
              accent: "text-[#D9B36C]",
            },
            {
              ws: "players" as const,
              num: "02",
              title: t(locale, "nav_players"),
              desc: t(locale, "home_card_players_desc"),
              metric: `${teamsIndex.players_directory.length} ${locale === "tr" ? "Pro Oyuncu · 12 Metrik" : "Pro Starters · 12 Metrics"}`,
              Icon: UserCheck,
              accent: "text-[#7DD3FC]",
            },
            {
              ws: "planner" as const,
              num: "03",
              title: t(locale, "nav_planner"),
              desc: t(locale, "home_card_planner_desc"),
              metric: locale === "tr" ? "5 Maç · 50 Şampiyon Bütçesi" : "5 Games · 50-Champ Budget",
              Icon: Layers,
              accent: "text-[#34D399]",
            },
            {
              ws: "cockpit" as const,
              num: "04",
              title: t(locale, "nav_cockpit"),
              desc: t(locale, "home_card_cockpit_desc"),
              metric: `${(btFull.top5 * 100).toFixed(1)}% Top-5 · P(A)+P(B)=100%`,
              Icon: Swords,
              accent: "text-[#F0D59B]",
            },
          ] as const
        ).map(({ ws, num, title, desc, metric, Icon, accent }) => (
          <button
            key={ws}
            type="button"
            onClick={() => onNavigate(ws)}
            className="tactical-btn group luxury-panel flex flex-col justify-between rounded-xl p-5 text-left hover:border-[#D9B36C]/50 cursor-pointer"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] group-hover:border-[#D9B36C]/45">
                  <Icon className={`h-5 w-5 ${accent}`} />
                </div>
                <span className="font-mono text-[11px] text-[#71717A]">{num}</span>
              </div>
              <div>
                <h2 className="font-display text-[22px] font-semibold uppercase tracking-wide text-[#F6F5F1] group-hover:text-[#F0D59B] transition-colors">
                  {title}
                </h2>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#9A9AA6]">{desc}</p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-white/[0.06] pt-3 font-mono text-[10.5px]">
              <span className="text-[#D4D4D8]">{metric}</span>
              <ArrowRight className="h-3.5 w-3.5 text-[#D9B36C] transition-transform group-hover:translate-x-1" />
            </div>
          </button>
        ))}
      </section>

      {/* 3. Season 16 Live Pulse: Top Elo Teams, Patch Meta Leaders, & 2026 Proof */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Top 2026 Pro Teams */}
        <div className="luxury-panel rounded-xl p-5">
          <SectionHeading
            title={t(locale, "home_top_teams")}
            right={
              <button
                type="button"
                onClick={() => onNavigate("scouting")}
                className="font-mono text-[10.5px] text-[#D9B36C] hover:text-[#F0D59B] cursor-pointer"
              >
                {locale === "tr" ? `Tümü (${teamsIndex.teams.length}) →` : `All ${teamsIndex.teams.length} →`}
              </button>
            }
          />
          <div className="space-y-2">
            {topTeams2026.map((tm, idx) => (
              <button
                key={tm.team_id}
                type="button"
                onClick={() => {
                  onSelectOppTeam(tm.team_id);
                  onNavigate("scouting");
                }}
                className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#D9B36C]/45 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-4 font-mono text-[11px] text-[#71717A]">{idx + 1}</span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-[#F6F5F1]">{tm.team_name}</div>
                    <div className="font-mono text-[10px] text-[#8E8E99]">
                      {tm.region} · {tm.active_wins}W–{tm.active_games - tm.active_wins}L
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-[12.5px] font-semibold text-[#F0D59B]">Elo {Math.round(tm.elo)}</div>
                  <div className="text-[9.5px] text-[#34D399]">{Math.round(tm.active_wr * 100)}% WR</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Active Patch Meta Leaders */}
        <div className="luxury-panel rounded-xl p-5">
          <SectionHeading
            title={t(locale, "home_patch_meta")}
            subtitle={`${patchWindowLabel} · n=${teamsIndex.patch_window_games ?? 140} Tier-1g`}
            right={
              <button
                type="button"
                onClick={() => onOpenPatchIntel({ mode: "patch" })}
                className="font-mono text-[10.5px] text-[#D9B36C] hover:text-[#F0D59B] cursor-pointer"
              >
                {locale === "tr" ? "Yama & Turnuva →" : "Patch Shifts →"}
              </button>
            }
          />
          <div className="space-y-2">
            {topPatchChamps.map((cm) => (
              <button
                key={cm.name}
                type="button"
                onClick={() => onOpenFilmRoom({ champion: cm.name })}
                title={t(locale, "film_inspect_champ_hint")}
                className="tactical-btn luxury-card flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:border-[#D9B36C]/45 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-[#F6F5F1]">{cm.name}</div>
                    <div className="font-mono text-[10px] text-[#8E8E99]">
                      {locale === "tr" ? "Seçim" : "Pick"} {Math.round(cm.patch_pick_rate * 100)}% · Ban {Math.round(cm.patch_ban_rate * 100)}%
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-md border border-[#D9B36C]/30 bg-[#D9B36C]/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F0D59B] tabular-nums">
                  {Math.round(cm.patch_presence * 100)}%
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 2026 First Selection & Model Proof Card */}
        <div className="luxury-panel rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <SectionHeading
              title={t(locale, "home_fs_pulse")}
              right={
                <span className="inline-flex items-center gap-1 rounded border border-[#10B981]/35 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[9.5px] text-[#6EE7B7]">
                  <ShieldCheck className="h-3 w-3" />
                  {locale === "tr" ? "Sıfır Sızıntı" : "Zero Leakage"}
                </span>
              }
            />
            <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">
                  {locale === "tr" ? "2026 Mavi vs Kırmızı" : "2026 Blue vs Red"}
                </div>
                <div className="mt-1 text-[16px] font-semibold text-[#7DD3FC]">
                  {(fs26.blue.wr * 100).toFixed(1)}%{" "}
                  <span className="text-[11px] text-[#71717A]">/ {(fs26.red.wr * 100).toFixed(1)}%</span>
                </div>
                <div className="text-[9.5px] text-[#71717A]">
                  n={fs26.total_2026_games} {locale === "tr" ? "maç" : "games"}
                </div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">
                  {locale === "tr" ? "2026 İlk vs İkinci Seçim" : "2026 FP vs SP"}
                </div>
                <div className="mt-1 text-[16px] font-semibold text-[#F0D59B]">
                  {(fs26.fp.wr * 100).toFixed(1)}%{" "}
                  <span className="text-[11px] text-[#71717A]">/ {(fs26.sp.wr * 100).toFixed(1)}%</span>
                </div>
                <div className="text-[9.5px] text-[#71717A]">
                  Red+FP: {(fs26.red_fp_share * 100).toFixed(1)}%
                </div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">
                  {locale === "tr" ? "2026 Top-5 İsabet" : "2026 Top-5 Hit"}
                </div>
                <div className="mt-1 text-[18px] font-bold text-[#34D399]">
                  {(btFull.top5 * 100).toFixed(2)}%
                </div>
                <div className="text-[9.5px] text-[#71717A]">
                  {locale === "tr"
                    ? `vs %${(btMeta.top5 * 100).toFixed(1)} meta${bt25 ? ` · 25H2 %${(bt25.top5 * 100).toFixed(1)}` : ""}`
                    : `vs ${(btMeta.top5 * 100).toFixed(1)}% meta${bt25 ? ` · 25H2 ${(bt25.top5 * 100).toFixed(1)}%` : ""}`}
                </div>
              </div>
              <div className="luxury-card rounded-lg p-3">
                <div className="text-[9.5px] uppercase text-[#8E8E99]">
                  {locale === "tr" ? "Simetrik LogLoss" : "Symmetric LogLoss"}
                </div>
                <div className="mt-1 text-[18px] font-bold text-[#F6F5F1]">
                  {outEval.draftedge_full_logloss.toFixed(4)}
                </div>
                <div className="text-[9.5px] text-[#6EE7B7]">MaxSymErr = 0.0</div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenMethodology}
            className="tactical-btn flex w-full items-center justify-center gap-2 rounded-lg border border-[#D9B36C]/40 bg-[#D9B36C]/12 py-2.5 font-mono text-[11.5px] font-semibold text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
          >
            <BarChart3 className="h-4 w-4" />
            <span>{t(locale, "nav_methodology")}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
