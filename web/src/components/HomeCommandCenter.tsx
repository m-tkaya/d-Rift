"use client";

import React, { useMemo } from "react";
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Bot,
  ChevronDown,
  ClipboardCopy,
  Compass,
  Play,
  Sparkles,
  Swords,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { SectionHeading, TeamCrest } from "./TacticalPrimitives";
import { t } from "@/lib/i18n";
import type {
  ActiveWorkspace,
  DraftModelBundle,
  FilmRoomQuery,
  Locale,
  PatchIntelBundle,
  ShowcaseSeries,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "@/lib/types";

interface HomeCommandCenterProps {
  teamsIndex: TeamsIndexBundle;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  onOpenTeamPicker: (side: "our" | "opp") => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSwapTeams: () => void;
  onNavigate: (ws: ActiveWorkspace) => void;
  onOpenMethodology: () => void;
  onOpenPatchIntel: (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number, openAudit?: boolean) => void;
  onStartAiSparring?: () => void;
  onLaunchRedFpScout?: () => void;
  showcaseSeries: ShowcaseSeries[];
  patchIntel: PatchIntelBundle;
  model: DraftModelBundle;
  validationReport: ValidationReportBundle;
  locale: Locale;
}

/**
 * Modern LoL Esports Studio Overview (Drafter.lol + DPM.lol + GOL.gg caliber).
 * Zero AI-SaaS 01-04 feature boxes, zero native <select> dropdowns, zero nested border soup.
 * Full-bleed Champion Splash Hero + Frosted Glass KPIs + Splash Meta Podium + Patch Shifts + 5v5 Pro Draft Feed.
 */
export function HomeCommandCenter({
  teamsIndex,
  ourTeam,
  oppTeam,
  onOpenTeamPicker,
  onSelectOurTeam,
  onSelectOppTeam,
  onSwapTeams,
  onNavigate,
  onOpenMethodology,
  onOpenPatchIntel,
  onOpenFilmRoom,
  onLoadShowcaseGame,
  onStartAiSparring,
  onLaunchRedFpScout,
  showcaseSeries,
  patchIntel,
  model,
  validationReport,
  locale,
}: HomeCommandCenterProps) {
  const isTr = locale === "tr";

  const featuredMatchups = useMemo(() => {
    const findId = (needle: string) =>
      teamsIndex.teams.find((tm) => tm.team_name.toLowerCase().includes(needle.toLowerCase()))?.team_id;
    const candidates: Array<{ label: string; tag: string; a?: string; b?: string }> = [
      { label: "Cloud9 Kia vs FlyQuest", tag: "LCS", a: findId("Cloud9"), b: findId("FlyQuest") },
      { label: "Cloud9 Kia vs LYON", tag: "LCS Playoffs", a: findId("Cloud9"), b: findId("LYON") },
      { label: "T1 vs Gen.G", tag: "LCK", a: findId("T1"), b: findId("Gen.G") },
      { label: "G2 Esports vs Karmine Corp", tag: "LEC", a: findId("G2 Esports"), b: findId("Karmine") },
    ];
    return candidates.filter((c): c is { label: string; tag: string; a: string; b: string } => Boolean(c.a && c.b));
  }, [teamsIndex.teams]);

  const topTeams2026 = useMemo(() => {
    return teamsIndex.teams
      .filter((tm) => tm.has_2026 && tm.tier !== "tier2")
      .sort((a, b) => b.elo - a.elo)
      .slice(0, 7);
  }, [teamsIndex.teams]);

  const topPatchChamps = useMemo(() => {
    return Object.values(model.champions)
      .sort((a, b) => b.patch_presence - a.patch_presence)
      .slice(0, 6);
  }, [model.champions]);

  const heroChamp = topPatchChamps[0];
  const latestPatchRec = patchIntel.patches[0];
  const h2h = ourTeam.h2h_by_opp?.[oppTeam.team_id];
  const fs26 = teamsIndex.empirical_2026_first_selection;
  const btFull = validationReport.backtest_2026.next_action_prediction.draftedge_full;
  const btMeta = validationReport.backtest_2026.next_action_prediction.patch_meta_only;

  // Recent official pro games flattened with 5v5 draft icons (GOL.gg instant-scan standard!)
  const recentProGames = useMemo(() => {
    const out: Array<{
      series: ShowcaseSeries;
      gameIdx: number;
      date: string;
      event: string;
      patch: string;
      blueName: string;
      redName: string;
      blueWon: boolean;
      bluePicks: string[];
      redPicks: string[];
      gameNumber: number;
      gd14Blue: number | null;
    }> = [];
    for (const sr of showcaseSeries) {
      for (let gi = sr.games.length - 1; gi >= 0; gi--) {
        const gm = sr.games[gi];
        const t1IsBlue = gm.team1_side === "blue";
        const blueId = t1IsBlue ? sr.team1_id : sr.team2_id;
        const redId = t1IsBlue ? sr.team2_id : sr.team1_id;
        const blueName = t1IsBlue ? sr.team1_name : sr.team2_name;
        const redName = t1IsBlue ? sr.team2_name : sr.team1_name;
        const bluePicks = gm.draft_actions
          .filter((a) => a.type === "pick" && a.team_id === blueId)
          .map((a) => a.champion)
          .slice(0, 5);
        const redPicks = gm.draft_actions
          .filter((a) => a.type === "pick" && a.team_id === redId)
          .map((a) => a.champion)
          .slice(0, 5);
        out.push({
          series: sr,
          gameIdx: gi,
          date: sr.date,
          event: sr.event,
          patch: gm.patch,
          blueName,
          redName,
          blueWon: gm.winner_team_id === blueId,
          bluePicks,
          redPicks,
          gameNumber: gm.game_number,
          gd14Blue:
            gm.team1_gd14 != null ? (t1IsBlue ? gm.team1_gd14 : -gm.team1_gd14) : null,
        });
      }
    }
    return out.slice(0, 7);
  }, [showcaseSeries]);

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
        ? `Direct H2H: ${h2h.series_wins}–${h2h.series_losses} series (${h2h.wins}–${h2h.games - h2h.wins} games)`
        : `Direct H2H: First recorded meeting in 2025–2026 GRID corpus`,
      "",
      `## Priority Denials vs ${oppTeam.team_name}`,
      ...(topDenials.length > 0 ? topDenials : ["- Focus on Fearless pool pinch and open-role Phase-2 bans."]),
      "",
      `## Protect Our Picks (${ourTeam.team_name})`,
      ...(protectLines.length > 0 ? protectLines : ["- Balanced target-ban distribution across starters."]),
    ].join("\n");
    navigator.clipboard
      ?.writeText(md)
      .then(() => toast.success(t(locale, "coach_brief_copied")))
      .catch(() => toast.error("Clipboard access blocked."));
  };

  return (
    <div className="space-y-8">
      {/* ================= 1. TOP PAGE HEADER & QUICK MATCHUP PRESETS ================= */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[28px] sm:text-[32px] font-bold tracking-[-0.03em] text-[#FAFAFA] leading-tight">
            {isTr ? "Pro Scouting & Fearless Draft" : "Pro Scouting & Fearless Draft"}
          </h1>
          <p className="mt-1 text-[13.5px] text-[#8E8E99]">
            {isTr
              ? `${validationReport.hygiene.valid_finished_games} resmi GRID pro maçı · ${teamsIndex.teams.length} takım · ${patchIntel.patches.length} yama`
              : `${validationReport.hygiene.valid_finished_games.toLocaleString()} official GRID pro matches · ${teamsIndex.teams.length} teams · ${patchIntel.patches.length} patches`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {featuredMatchups.map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => {
                onSelectOurTeam(m.a);
                onSelectOppTeam(m.b);
              }}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#D4D4D8] hover:bg-white/[0.09] hover:text-white cursor-pointer"
            >
              <span>{m.label}</span>
              <span className="text-[10.5px] text-[#71717A]">{m.tag}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ================= 2. FULL-BLEED CHAMPION SPLASH HERO + GLASS KPI STRIP ================= */}
      <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121215] p-6 sm:p-8 shadow-2xl">
        {heroChamp && (
          <ChampSplashBackdrop
            name={heroChamp.name}
            ddKey={heroChamp.dd_key}
            variant="hero"
          />
        )}

        <div className="relative z-10 space-y-6">
          {/* Active Matchup Stage Switcher (Zero Native <select>!) */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2 max-w-xl">
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#A1A1AA]">
                <button
                  type="button"
                  onClick={() =>
                    onOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })
                  }
                  className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-white hover:bg-white/18 cursor-pointer"
                >
                  v{patchIntel.latest_patch}
                </button>
                <span>
                  {heroChamp
                    ? isTr
                      ? `En çok çekişilen: ${heroChamp.name} (%${Math.round(heroChamp.patch_presence * 100)} varlık)`
                      : `Most contested: ${heroChamp.name} (${Math.round(heroChamp.patch_presence * 100)}% presence)`
                    : ""}
                </span>
              </div>

              <h2 className="font-display text-[32px] sm:text-[40px] font-bold tracking-[-0.035em] text-white leading-[1.06]">
                {ourTeam.team_name}{" "}
                <span className="text-[#71717A] font-medium">vs</span>{" "}
                {oppTeam.team_name}
              </h2>

              <p className="text-[13.5px] text-[#B4B4BE] leading-relaxed">
                {h2h
                  ? isTr
                    ? `Kayıtlı seri dengesi ${h2h.series_wins}–${h2h.series_losses} (${h2h.wins}G–${h2h.games - h2h.wins}M). Rakip koç: ${oppTeam.coach_dna.active_regime.head_coach}.`
                    : `Direct H2H ${h2h.series_wins}–${h2h.series_losses} series (${h2h.wins}W–${h2h.games - h2h.wins}L). Opponent coach: ${oppTeam.coach_dna.active_regime.head_coach}.`
                  : isTr
                    ? `Rakip koç: ${oppTeam.coach_dna.active_regime.head_coach} · Elo ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)}.`
                    : `Opponent coach: ${oppTeam.coach_dna.active_regime.head_coach} · Elo ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)}.`}
              </p>
            </div>

            {heroChamp && (
              <button
                type="button"
                onClick={() => onOpenFilmRoom({ champion: heroChamp.name })}
                className="studio-glass tactical-btn hidden sm:inline-flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-left hover:bg-white/12 cursor-pointer"
              >
                <ChampAvatar name={heroChamp.name} ddKey={heroChamp.dd_key} size="sm" />
                <div>
                  <div className="text-[12.5px] font-semibold text-white">{heroChamp.name}</div>
                  <div className="text-[11px] text-[#A1A1AA] tabular-nums">
                    {Math.round(heroChamp.patch_presence * 100)}% P+B ·{" "}
                    {isTr ? "Maçları aç" : "Inspect film"} →
                  </div>
                </div>
              </button>
            )}
          </div>

          {/* Interactive Matchup Controls + Primary Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenTeamPicker("our")}
              className="studio-glass tactical-btn inline-flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left hover:bg-white/12 cursor-pointer"
            >
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="sm" />
              <div className="leading-tight">
                <div className="text-[10.5px] text-[#60A5FA] font-medium">{t(locale, "our_team")}</div>
                <div className="text-[13.5px] font-semibold text-white">{ourTeam.team_name}</div>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[#A1A1AA] ml-1" />
            </button>

            <button
              type="button"
              onClick={onSwapTeams}
              title={t(locale, "swap_teams")}
              className="studio-glass tactical-btn rounded-xl p-2.5 text-[#D4D4D8] hover:text-white hover:bg-white/12 cursor-pointer"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onOpenTeamPicker("opp")}
              className="studio-glass tactical-btn inline-flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left hover:bg-white/12 cursor-pointer"
            >
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="sm" />
              <div className="leading-tight">
                <div className="text-[10.5px] text-[#F87171] font-medium">{t(locale, "opponent")}</div>
                <div className="text-[13.5px] font-semibold text-white">{oppTeam.team_name}</div>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[#A1A1AA] ml-1" />
            </button>

            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <button
                type="button"
                onClick={() => onNavigate("cockpit")}
                className="tactical-btn inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[13px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
              >
                <Swords className="h-4 w-4" />
                <span>{t(locale, "nav_cockpit")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate("scouting")}
                className="studio-glass tactical-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-medium text-white hover:bg-white/14 cursor-pointer"
              >
                <Compass className="h-4 w-4 text-[#60A5FA]" />
                <span>{t(locale, "nav_scouting")}</span>
              </button>

              <button
                type="button"
                onClick={handleCopyCoachBrief}
                title={t(locale, "copy_coach_brief")}
                className="studio-glass tactical-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[12.5px] text-[#D4D4D8] hover:text-white hover:bg-white/14 cursor-pointer"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{t(locale, "copy_coach_brief")}</span>
              </button>
            </div>
          </div>

          {/* 4 Frosted Glass KPI Tiles Floating Cleanly Over Splash Art */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <button
              type="button"
              onClick={() => onOpenFilmRoom({})}
              className="studio-glass tactical-btn rounded-xl p-3.5 text-left hover:bg-white/10 cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#A1A1AA]">
                {isTr ? "Resmi GRID Arşivi" : "Official GRID Archive"}
              </div>
              <div className="mt-1 font-display text-[22px] font-bold text-white tabular-nums leading-none">
                {validationReport.hygiene.valid_finished_games.toLocaleString()}
              </div>
              <div className="mt-1 text-[11px] text-[#A1A1AA]">
                {teamsIndex.teams.length} {isTr ? "takım" : "teams"} · {teamsIndex.players_directory.length}{" "}
                {isTr ? "oyuncu" : "starters"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })}
              className="studio-glass tactical-btn rounded-xl p-3.5 text-left hover:bg-white/10 cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#A1A1AA]">
                {isTr ? "2026 Mavi vs Kırmızı" : "2026 Blue vs Red"}
              </div>
              <div className="mt-1 font-display text-[22px] font-bold text-[#60A5FA] tabular-nums leading-none">
                {(fs26.blue.wr * 100).toFixed(1)}%{" "}
                <span className="text-[13px] font-medium text-[#A1A1AA]">
                  / {(fs26.red.wr * 100).toFixed(1)}%
                </span>
              </div>
              <div className="mt-1 text-[11px] text-[#A1A1AA]">
                Red + FP: {(fs26.red_fp_share * 100).toFixed(1)}% (n={fs26.total_2026_games})
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenMethodology}
              className="studio-glass tactical-btn rounded-xl p-3.5 text-left hover:bg-white/10 cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#A1A1AA]">
                {isTr ? "2026 Top-5 Tahmin" : "2026 Top-5 Backtest"}
              </div>
              <div className="mt-1 font-display text-[22px] font-bold text-[#34D399] tabular-nums leading-none">
                {(btFull.top5 * 100).toFixed(1)}%
              </div>
              <div className="mt-1 text-[11px] text-[#A1A1AA]">
                vs {(btMeta.top5 * 100).toFixed(1)}% {isTr ? "meta tabanı · Sıfır sızıntı" : "meta baseline · Zero leakage"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("scouting")}
              className="studio-glass tactical-btn rounded-xl p-3.5 text-left hover:bg-white/10 cursor-pointer"
            >
              <div className="text-[11px] font-medium text-[#A1A1AA]">
                {isTr ? "H2H & Eşleşme" : "Matchup H2H"}
              </div>
              <div className="mt-1 font-display text-[22px] font-bold text-white tabular-nums leading-none">
                {h2h
                  ? `${h2h.series_wins}–${h2h.series_losses}`
                  : `${Math.round(ourTeam.elo - oppTeam.elo) >= 0 ? "+" : ""}${Math.round(ourTeam.elo - oppTeam.elo)}`}
              </div>
              <div className="mt-1 text-[11px] text-[#A1A1AA] truncate">
                {h2h
                  ? `${h2h.wins}W–${h2h.games - h2h.wins}L · ${h2h.bans_by_us.slice(0, 2).join(", ") || "GRID"}`
                  : isTr
                    ? "Elo farkı · İlk 2026 buluşması"
                    : "Elo delta · First 2026 meeting"}
              </div>
            </button>
          </div>
        </div>
      </section>

      {/* ================= 2b. 1-CLICK GUIDED COACH WORKFLOWS (FR-10) ================= */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => (onStartAiSparring ? onStartAiSparring() : onNavigate("cockpit"))}
          className="tactical-btn group flex items-center justify-between gap-3 rounded-2xl border border-[#10B981]/25 bg-[#111315] px-4 py-3.5 text-left hover:border-[#10B981]/50 hover:bg-[#141819] cursor-pointer"
        >
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#34D399]">
              <Bot className="h-3.5 w-3.5" />
              <span>{isTr ? "1-Tık AI Sparring" : "1-Click AI Sparring"}</span>
            </div>
            <div className="mt-1 text-[13.5px] font-bold text-white truncate">
              {isTr
                ? `AI ${oppTeam.coach_dna.active_regime.head_coach} (${oppTeam.team_name}) ile Draft At`
                : `Spar vs AI ${oppTeam.coach_dna.active_regime.head_coach} (${oppTeam.team_name})`}
            </div>
            <div className="mt-0.5 text-[11.5px] text-[#8E8E99] truncate">
              {isTr
                ? "Rakip koç kendi GRID DNA ve kadro havuzuyla anlık karşılık verir"
                : "Opponent coach auto-drafts using real GRID Coach DNA & roster comfort"}
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[#71717A] group-hover:text-white group-hover:translate-x-0.5 transition-all" />
        </button>

        {showcaseSeries[0] && (
          <button
            type="button"
            onClick={() => onLoadShowcaseGame(showcaseSeries[0], 0, true)}
            className="tactical-btn group flex items-center justify-between gap-3 rounded-2xl border border-[#3B82F6]/25 bg-[#111218] px-4 py-3.5 text-left hover:border-[#3B82F6]/50 hover:bg-[#141621] cursor-pointer"
          >
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#93C5FD]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isTr ? "20-Tur AI Denetimi" : "20-Turn AI Audit"}</span>
              </div>
              <div className="mt-1 text-[13.5px] font-bold text-white truncate">
                {showcaseSeries[0].score_summary} · G1
              </div>
              <div className="mt-0.5 text-[11.5px] text-[#8E8E99] truncate">
                {isTr
                  ? "Gerçek 2026 Bo5 kararlarını DraftEdge Top-5 ve kırılma anlarıyla kıyasla"
                  : "Audit real 2026 Bo5 turns vs DraftEdge AI Top-5 & turning points"}
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#71717A] group-hover:text-white group-hover:translate-x-0.5 transition-all" />
          </button>
        )}

        <button
          type="button"
          onClick={() => (onLaunchRedFpScout ? onLaunchRedFpScout() : onNavigate("scouting"))}
          className="tactical-btn group flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#121215] px-4 py-3.5 text-left hover:border-white/25 hover:bg-[#17171C] cursor-pointer"
        >
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#FCA5A5]">
              <Compass className="h-3.5 w-3.5" />
              <span>{isTr ? "2026 First Selection Analizi" : "2026 First Selection Slice"}</span>
            </div>
            <div className="mt-1 text-[13.5px] font-bold text-white truncate">
              {isTr
                ? `${oppTeam.team_name} Red + FP & Faz-1 Ban DNA`
                : `Scout ${oppTeam.team_name} Red + FP & P1 Ban DNA`}
            </div>
            <div className="mt-0.5 text-[11.5px] text-[#8E8E99] truncate">
              {isTr
                ? "Taraf/sıra ayrışmalı ban önceliği ve 1–5 seçim sırası dağılımı"
                : "Decoupled side/order ban priority & role pick order profile"}
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[#71717A] group-hover:text-white group-hover:translate-x-0.5 transition-all" />
        </button>
      </section>

      {/* ================= 3. CHAMPION SPLASH PODIUM + LIVE PATCH SHIFTS ================= */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 7 Cols: Tier-1 Priority Meta Podium (Splash Art Cards!) */}
        <div className="xl:col-span-7 studio-surface rounded-2xl p-5 space-y-4">
          <SectionHeading
            title={t(locale, "home_patch_meta")}
            subtitle={`v${teamsIndex.active_patch_window[0] ?? "16.9"}–${patchIntel.latest_patch} · n=${teamsIndex.patch_window_games ?? 140} Tier-1 games`}
            right={
              <button
                type="button"
                onClick={() => onOpenFilmRoom({})}
                className="text-[12px] font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
              >
                {isTr ? "Tüm Maçlar →" : "Open Film Room →"}
              </button>
            }
          />

          {/* Top 3 Splash Art Podium */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {topPatchChamps.slice(0, 3).map((cm, idx) => (
              <button
                key={cm.name}
                type="button"
                onClick={() => onOpenFilmRoom({ champion: cm.name })}
                title={t(locale, "film_inspect_champ_hint")}
                className="tactical-btn group relative h-[156px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#18181D] p-3.5 text-left flex flex-col justify-between cursor-pointer hover:border-white/25"
              >
                <ChampSplashBackdrop name={cm.name} ddKey={cm.dd_key} variant="podium" />
                <div className="relative z-10 flex items-center justify-between">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/65 font-mono text-[11px] font-bold text-white backdrop-blur-sm">
                    #{idx + 1}
                  </span>
                  <span className="rounded-md bg-black/65 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-white tabular-nums backdrop-blur-sm">
                    {Math.round(cm.patch_presence * 100)}%
                  </span>
                </div>
                <div className="relative z-10">
                  <div className="font-display text-[18px] font-bold text-white group-hover:text-[#93C5FD] transition-colors">
                    {cm.name}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#D4D4D8] tabular-nums">
                    {isTr ? "Seçim" : "Pick"} {Math.round(cm.patch_pick_rate * 100)}% · Ban{" "}
                    {Math.round(cm.patch_ban_rate * 100)}%
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Ranks #4-#6 Clean Tonal Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {topPatchChamps.slice(3, 6).map((cm, idx) => (
              <button
                key={cm.name}
                type="button"
                onClick={() => onOpenFilmRoom({ champion: cm.name })}
                className="studio-tile tactical-btn flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-[#FAFAFA]">
                      #{idx + 4} {cm.name}
                    </div>
                    <div className="text-[11px] text-[#8E8E99] tabular-nums">
                      P {Math.round(cm.patch_pick_rate * 100)}% · B {Math.round(cm.patch_ban_rate * 100)}%
                    </div>
                  </div>
                </div>
                <span className="font-mono text-[12px] font-semibold text-[#FAFAFA] tabular-nums">
                  {Math.round(cm.patch_presence * 100)}%
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Right 5 Cols: Latest Patch Empirical Risers & Fallers */}
        <div className="xl:col-span-5 studio-surface rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <SectionHeading
              title={
                isTr
                  ? `v${latestPatchRec?.patch ?? patchIntel.latest_patch} Meta Değişimi`
                  : `Patch v${latestPatchRec?.patch ?? patchIntel.latest_patch} Meta Shifts`
              }
              subtitle={
                latestPatchRec?.prev_baseline_patches.length
                  ? `${isTr ? "Önceki:" : "vs"} ${latestPatchRec.prev_baseline_patches.map((p) => `v${p}`).join(", ")}`
                  : undefined
              }
              right={
                <button
                  type="button"
                  onClick={() =>
                    onOpenPatchIntel({ mode: "patch", patch: latestPatchRec?.patch ?? patchIntel.latest_patch })
                  }
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                >
                  <TrendingUp className="h-3.5 w-3.5" />
                  <span>{isTr ? "28 Yama & 20 Turnuva →" : "All 28 Patches →"}</span>
                </button>
              }
            />

            {latestPatchRec && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Surging */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1 text-[11.5px] font-semibold text-[#34D399]">
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    <span>{isTr ? "Yükselenler" : "Surging"}</span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {latestPatchRec.rising.slice(0, 4).map((r) => (
                      <button
                        key={r.champion}
                        type="button"
                        onClick={() =>
                          onOpenFilmRoom({ champion: r.champion, initialPatch: latestPatchRec.patch })
                        }
                        className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-white/[0.03] rounded-md px-1.5 -mx-1.5 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChampAvatar
                            name={r.champion}
                            ddKey={model.champions[r.champion]?.dd_key}
                            size="xs"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-medium text-[#FAFAFA]">
                              {r.champion}
                            </div>
                            <div className="text-[10.5px] text-[#71717A] tabular-nums">
                              {Math.round(r.prev * 100)}% → {Math.round(r.curr * 100)}%
                            </div>
                          </div>
                        </div>
                        <span className="rounded bg-[#10B981]/14 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#34D399] tabular-nums">
                          +{Math.round(r.delta * 100)}pp
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Falling */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1 text-[11.5px] font-semibold text-[#F87171]">
                    <ArrowDownRight className="h-3.5 w-3.5" />
                    <span>{isTr ? "Düşenler" : "Falling"}</span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {latestPatchRec.falling.slice(0, 4).map((f) => (
                      <button
                        key={f.champion}
                        type="button"
                        onClick={() =>
                          onOpenFilmRoom({ champion: f.champion, initialPatch: latestPatchRec.patch })
                        }
                        className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-white/[0.03] rounded-md px-1.5 -mx-1.5 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChampAvatar
                            name={f.champion}
                            ddKey={model.champions[f.champion]?.dd_key}
                            size="xs"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-medium text-[#FAFAFA]">
                              {f.champion}
                            </div>
                            <div className="text-[10.5px] text-[#71717A] tabular-nums">
                              {Math.round(f.prev * 100)}% → {Math.round(f.curr * 100)}%
                            </div>
                          </div>
                        </div>
                        <span className="rounded bg-[#EF4444]/14 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#F87171] tabular-nums">
                          {Math.round(f.delta * 100)}pp
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenPatchIntel({ mode: "tournament" })}
            className="tactical-btn flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.05] py-2.5 text-[12.5px] font-medium text-[#E4E4E7] hover:bg-white/[0.09] hover:text-white cursor-pointer"
          >
            <span>
              {isTr
                ? `20 Resmi Turnuva Yama Takvimini Aç`
                : `Inspect ${patchIntel.tournaments.length} Tournament Patch Timelines`}
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-[#60A5FA]" />
          </button>
        </div>
      </section>

      {/* ================= 4. RECENT 5V5 OFFICIAL PRO DRAFTS + TIER-1 ELO RANKINGS ================= */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 7 Cols: Instant-Scan 5v5 Pro Draft Feed (GOL.gg precision, zero clutter!) */}
        <div className="xl:col-span-7 studio-surface rounded-2xl p-5">
          <SectionHeading
            title={isTr ? "Son Resmi 5v5 Pro Draftlar" : "Recent Official 5v5 Pro Drafts"}
            subtitle={
              isTr
                ? "Herhangi bir maça tıklayıp 20 turluk canlı draft tekrarını aç."
                : "Click any match to launch its 20-turn live replay scrubber with Hard Fearless locks."
            }
            right={
              <button
                type="button"
                onClick={() => onOpenFilmRoom({})}
                className="text-[12px] font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
              >
                {isTr ? `1,697 Maç Arşivi →` : `Browse 1,697 Matches →`}
              </button>
            }
          />

          <div className="divide-y divide-white/[0.06]">
            {recentProGames.map((gm) => (
              <div
                key={`${gm.series.series_id}-${gm.gameNumber}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
              >
                <div className="flex items-center gap-2.5 min-w-[175px]">
                  <span className="font-mono text-[10.5px] text-[#71717A] tabular-nums">
                    v{gm.patch}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[12.5px]">
                      <span
                        className={`font-semibold ${
                          gm.blueWon ? "text-[#60A5FA]" : "text-[#A1A1AA]"
                        }`}
                      >
                        {gm.blueName}
                      </span>
                      <span className="text-[#52525B]">vs</span>
                      <span
                        className={`font-semibold ${
                          !gm.blueWon ? "text-[#F87171]" : "text-[#A1A1AA]"
                        }`}
                      >
                        {gm.redName}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#71717A]">
                      G{gm.gameNumber} · {gm.date}
                    </div>
                  </div>
                </div>

                {/* 5v5 Champion Strip */}
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    {gm.bluePicks.map((ch) => (
                      <ChampAvatar
                        key={`b-${ch}`}
                        name={ch}
                        ddKey={model.champions[ch]?.dd_key}
                        size="xs"
                        className="ring-[#3B82F6]/35"
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[10px] text-[#52525B]">vs</span>
                  <div className="flex items-center gap-1">
                    {gm.redPicks.map((ch) => (
                      <ChampAvatar
                        key={`r-${ch}`}
                        name={ch}
                        ddKey={model.champions[ch]?.dd_key}
                        size="xs"
                        className="ring-[#EF4444]/35"
                      />
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onLoadShowcaseGame(gm.series, gm.gameIdx)}
                  className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2.5 py-1.5 text-[11.5px] font-medium text-[#E4E4E7] hover:bg-white/[0.12] hover:text-white cursor-pointer"
                >
                  <Play className="h-3 w-3 text-[#60A5FA]" />
                  <span>{isTr ? "Simüle Et" : "Replay"}</span>
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Right 5 Cols: 2026 Tier-1 Elo Power Rankings with TeamCrest Monograms */}
        <div className="xl:col-span-5 studio-surface rounded-2xl p-5">
          <SectionHeading
            title={t(locale, "home_top_teams")}
            subtitle={isTr ? "2026 aktif Tier-1 Elo sıralaması" : "Active 2026 Tier-1 Elo standings"}
            right={
              <button
                type="button"
                onClick={() => onNavigate("scouting")}
                className="text-[12px] font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
              >
                {isTr ? `Tümü (${teamsIndex.teams.length}) →` : `All ${teamsIndex.teams.length} →`}
              </button>
            }
          />

          <div className="divide-y divide-white/[0.06]">
            {topTeams2026.map((tm, idx) => (
              <button
                key={tm.team_id}
                type="button"
                onClick={() => {
                  onSelectOppTeam(tm.team_id);
                  onNavigate("scouting");
                }}
                className="flex w-full items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-lg text-left hover:bg-white/[0.04] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-4 font-mono text-[11px] text-[#71717A] tabular-nums">
                    {idx + 1}
                  </span>
                  <TeamCrest name={tm.team_name} region={tm.region} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-semibold text-[#FAFAFA]">
                      {tm.team_name}
                    </div>
                    <div className="text-[11px] text-[#71717A]">
                      {tm.region} · {tm.active_wins}W–{tm.active_games - tm.active_wins}L
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <div className="font-mono text-[13px] font-semibold text-[#FAFAFA]">
                    {Math.round(tm.elo)}
                  </div>
                  <div className="text-[11px] font-medium text-[#34D399]">
                    {Math.round(tm.active_wr * 100)}% WR
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
