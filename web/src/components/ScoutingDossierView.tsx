"use client";

import React, { useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Eye,
  Flame,
  Layers,
  Shield,
  Users,
} from "lucide-react";
import type {
  DraftModelBundle,
  FearlessBurnRecord,
  Locale,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";
import { ROLES } from "@/lib/draft-engine";
import { t } from "@/lib/i18n";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { EvidenceMeter, RoleGlyph, TeamCrest } from "./TacticalPrimitives";
import { RiftMacroMap } from "./RiftMacroMap";

interface ScoutingDossierViewProps {
  locale: Locale;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  onSwapSub: (side: "our" | "opp", role: Role, playerId: string) => void;
  leagueBaselines: Record<string, number>;
  burnedFearless: FearlessBurnRecord[];
  model: DraftModelBundle;
  onJumpToCockpit: () => void;
}

export function ScoutingDossierView({
  locale,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  onSwapSub,
  leagueBaselines,
  burnedFearless,
  model,
  onJumpToCockpit,
}: ScoutingDossierViewProps) {
  const [expandedProofIdx, setExpandedProofIdx] = useState<number | null>(null);
  const [showTellProofs, setShowTellProofs] = useState(false);
  const [compareCoaches, setCompareCoaches] = useState(true);
  const [selectedRegimeId, setSelectedRegimeId] = useState<string>("");
  const [rosterTab, setRosterTab] = useState<"opp" | "our" | "flex">("opp");

  const dna = oppTeam.coach_dna;
  const ourDna = ourTeam.coach_dna;
  const activeRegime =
    dna.all_regimes.find((r) => r.regime_id === selectedRegimeId) ?? dna.active_regime;

  const burnedMap = new Map<string, number>();
  for (const b of burnedFearless) burnedMap.set(b.champion, b.gameNumber);

  // Pre-game Elo prior between Our Team and Opponent
  const eloProb = 1 / (1 + Math.pow(10, (oppTeam.elo - ourTeam.elo) / 400));

  const dnaMetrics = [
    {
      label: t(locale, "p1_target_ban"),
      val: dna.phase1_target_ban_rate,
      ourVal: ourDna.phase1_target_ban_rate,
      leagueVal: leagueBaselines.phase1_target_ban_rate ?? 0.48,
      note: `${dna.phase1_bans_n} Phase-1 bans`,
    },
    {
      label: t(locale, "p1_meta_ban"),
      val: dna.phase1_meta_ban_rate,
      ourVal: ourDna.phase1_meta_ban_rate,
      leagueVal: leagueBaselines.phase1_meta_ban_rate ?? 0.42,
      note: "Active patch top-15 presence",
    },
    {
      label: t(locale, "p2_role_pinch"),
      val: dna.phase2_role_pinch_rate,
      ourVal: ourDna.phase2_role_pinch_rate,
      leagueVal: leagueBaselines.phase2_role_pinch_rate ?? 0.68,
      note: `${dna.phase2_bans_n} Phase-2 bans`,
    },
    {
      label: t(locale, "first_selection_pref"),
      val: dna.first_selection_2026.retained_first_pick_rate,
      ourVal: ourDna.first_selection_2026.retained_first_pick_rate,
      leagueVal: 0.56,
      note: `${dna.first_selection_2026.post_loss_opportunities} post-loss choices · Red FP ${Math.round(
        dna.first_selection_2026.red_side_first_pick_rate * 100
      )}%`,
    },
    {
      label: t(locale, "comfort_pick_share"),
      val: dna.player_comfort_pick_rate,
      ourVal: ourDna.player_comfort_pick_rate,
      leagueVal: leagueBaselines.player_comfort_pick_rate ?? 0.52,
      note: `${dna.sample_games} regime games`,
    },
    {
      label: t(locale, "g3_pivot_rate"),
      val: dna.fearless_g3_plus.archetype_pivot_rate,
      ourVal: ourDna.fearless_g3_plus.archetype_pivot_rate,
      leagueVal: 0.58,
      note: `${dna.fearless_g3_plus.games} Fearless G3–5 drafts`,
    },
  ];

  const blindRolesSorted = [...ROLES].sort(
    (a, b) => (dna.early_blind_role_shares[b] ?? 0) - (dna.early_blind_role_shares[a] ?? 0)
  );
  const counterRolesSorted = [...ROLES].sort(
    (a, b) => (dna.counter_pick_role_shares[b] ?? 0) - (dna.counter_pick_role_shares[a] ?? 0)
  );

  const tc = oppTeam.macro.tournament_calibration;
  const topDenialCards = oppTeam.how_to_win.slice(0, 3);
  const fourthCard = oppTeam.how_to_win[3];

  const renderRosterTable = (side: "opp" | "our") => {
    const team = side === "opp" ? oppTeam : ourTeam;
    const lineup = side === "opp" ? oppLineup : ourLineup;

    return (
      <div className="divide-y divide-[#172233]">
        {ROLES.map((role) => {
          const activePlayer = lineup[role];
          const roleCandidates = [
            team.active_lineup[role],
            ...team.substitutes.filter((s) => s.role === role),
          ].filter(Boolean);

          const unburnedComfort = activePlayer.pool.filter(
            (p) => p.games >= 3 && !burnedMap.has(p.champion)
          ).length;
          const totalComfort = Math.max(1, activePlayer.comfort_count_ge3);

          return (
            <div
              key={`${side}-${role}`}
              className="grid grid-cols-1 gap-3 px-4 py-3.5 transition-colors hover:bg-[#1A1A22]/65 lg:grid-cols-12 lg:items-center"
            >
              {/* Lane & Active/Sub Segmented Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 lg:col-span-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[#2A2A36] bg-[#15151B] text-[#F3D58D]">
                    <RoleGlyph role={role} className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[#7D8EA8]">
                      {role}
                    </div>
                    {roleCandidates.length <= 1 ? (
                      <div className="flex items-baseline gap-2">
                        <span className="font-display text-[18px] font-bold tracking-wide text-[#F1F5FB]">
                          {activePlayer.player_name}
                        </span>
                        <span className="font-mono text-[11px] text-[#8FA0BA] tabular-nums">
                          {activePlayer.games}g · {Math.round(activePlayer.win_rate * 100)}% WR
                        </span>
                      </div>
                    ) : (
                      <div className="mt-0.5 inline-flex flex-wrap rounded-[5px] border border-[#26344B] bg-[#0A0F18] p-0.5">
                        {roleCandidates.map((cand) => {
                          const isCurrent = cand.player_id === activePlayer.player_id;
                          return (
                            <button
                              key={cand.player_id}
                              type="button"
                              onClick={() => onSwapSub(side, role, cand.player_id)}
                              className={`tactical-btn rounded-[4px] px-2 py-0.5 text-[12px] font-semibold cursor-pointer ${
                                isCurrent
                                  ? "bg-[#241E14] text-[#F3D58D]"
                                  : "text-[#8C9CB5] hover:text-[#F1F5FB]"
                              }`}
                            >
                              {cand.player_name}{" "}
                              <span className="font-mono text-[10px] opacity-75">
                                ({cand.games}g)
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Comfort Runway Pill */}
                <div className="flex flex-col items-end">
                  <span
                    className={`rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                      unburnedComfort <= 2
                        ? "border-[#F59E0B]/45 bg-[#F59E0B]/14 text-[#FCD34D]"
                        : "border-[#2A2A36] bg-[#16161D] text-[#D2DDF0]"
                    }`}
                  >
                    {unburnedComfort}/{activePlayer.comfort_count_ge3} Comfort Open
                  </span>
                  <div className="mt-1 flex gap-1">
                    {Array.from({ length: Math.min(6, totalComfort) }).map((_, dotIdx) => (
                      <span
                        key={dotIdx}
                        className={`h-1.5 w-3 rounded-[1px] ${
                          dotIdx < unburnedComfort ? "bg-[#D4A853]" : "bg-[#D97706]/50"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Champion Pool Tiles */}
              <div className="flex flex-wrap items-center gap-2 lg:col-span-8">
                {activePlayer.pool.slice(0, 7).map((pe) => {
                  const cm = model.champions[pe.champion];
                  const bGame = burnedMap.get(pe.champion);
                  return (
                    <div
                      key={pe.champion}
                      title={`${pe.champion}: ${pe.wins}W-${pe.games - pe.wins}L (${Math.round(
                        pe.raw_wr * 100
                      )}% raw, 90% CI ${Math.round(pe.wilson_90[0] * 100)}–${Math.round(
                        pe.wilson_90[1] * 100
                      )}%)`}
                      className={`flex items-center gap-2 rounded-[6px] border px-2 py-1.5 transition-colors ${
                        bGame
                          ? "border-[#D97706]/40 bg-[#17120A] opacity-60"
                          : pe.games >= 3
                          ? "border-[#2C2C38] bg-[#17171F] hover:border-[#395073]"
                          : "border-[#1B2536] bg-[#0D131E] opacity-85"
                      }`}
                    >
                      <ChampAvatar
                        name={pe.champion}
                        ddKey={cm?.dd_key}
                        size="sm"
                        burnedGame={bGame}
                      />
                      <div className="leading-tight">
                        <div className="flex items-center gap-1 text-[12px] font-semibold text-[#F1F5FB]">
                          <span>{pe.champion}</span>
                          {pe.hot_streak && (
                            <Flame
                              className="h-3 w-3 text-[#F59E0B]"
                              aria-label={t(locale, "hot_form")}
                            />
                          )}
                          {pe.pocket_flex && (
                            <Layers
                              className="h-3 w-3 text-[#F3D58D]"
                              aria-label={t(locale, "pocket_flex")}
                            />
                          )}
                        </div>
                        <div className="font-mono text-[10.5px] text-[#8FA0BA] tabular-nums">
                          {pe.games}g ·{" "}
                          <span
                            className={
                              pe.raw_wr >= 0.65 && pe.games >= 3
                                ? "font-semibold text-[#6EE7B7]"
                                : ""
                            }
                          >
                            {Math.round(pe.raw_wr * 100)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Broadcast Matchup Arena Header Strip */}
      <section className="tactical-panel relative overflow-hidden rounded-[10px] p-4 sm:p-5">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, rgba(212,168,83,0.11) 0%, rgba(13,18,26,0) 42%, rgba(229,72,77,0.09) 100%)",
          }}
        />
        <div className="relative z-10 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-center">
          {/* Our Team Identity */}
          <div className="flex items-center gap-3.5 lg:col-span-4">
            <TeamCrest teamName={ourTeam.team_name} accentHint="blue" size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display text-[24px] font-bold uppercase leading-none tracking-wide text-[#F8FAFC]">
                  {ourTeam.team_name}
                </span>
                <span className="rounded-[4px] border border-[#D4A853]/40 bg-[#D4A853]/12 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#F3D58D] tabular-nums">
                  Elo {Math.round(ourTeam.elo)}
                </span>
              </div>
              <div className="mt-1 text-[12px] text-[#9AA8BF]">
                Coach:{" "}
                <strong className="text-[#D8E3F4]">
                  {ourTeam.coach_dna.active_regime.head_coach}
                </strong>
                {ourTeam.coach_dna.active_regime.assistants.length > 0 && (
                  <span className="text-[#7888A3]">
                    {" "}
                    · {ourTeam.coach_dna.active_regime.assistants.join(", ")}
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[10.5px] text-[#7D8EA8]">
                {ROLES.map((r) => (
                  <span key={r}>{ourLineup[r]?.player_name}</span>
                ))}
              </div>
            </div>
          </div>

          {/* Center Pre-Draft Tug-of-War & Launch CTA */}
          <div className="flex flex-col items-center justify-center gap-2 border-y border-[#24242F] py-3 lg:col-span-4 lg:border-y-0 lg:border-x lg:px-5 lg:py-0">
            <div className="flex w-full items-baseline justify-between font-mono text-[12px] tabular-nums">
              <span className="font-bold text-[#F3D58D]">{Math.round(eloProb * 100)}%</span>
              <span className="text-[11px] uppercase tracking-wider text-[#8898B3]">
                {t(locale, "pregame_elo_prior")}
              </span>
              <span className="font-bold text-[#FF9296]">
                {100 - Math.round(eloProb * 100)}%
              </span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#23232D]">
              <div
                className="bg-[#D4A853] transition-all duration-300"
                style={{ width: `${Math.round(eloProb * 100)}%` }}
              />
              <div
                className="bg-[#E5484D] transition-all duration-300"
                style={{ width: `${100 - Math.round(eloProb * 100)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={onJumpToCockpit}
              className="tactical-btn mt-1 inline-flex items-center gap-1.5 rounded-[6px] border border-[#D4A853]/60 bg-[#D4A853]/18 px-3.5 py-1.5 text-[12.5px] font-semibold text-[#F3D58D] hover:bg-[#D4A853]/28 cursor-pointer"
            >
              <span>{t(locale, "simulate_in_cockpit")}</span>
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>

          {/* Opponent Identity */}
          <div className="flex items-center justify-between gap-3.5 lg:col-span-4 lg:flex-row-reverse lg:text-right">
            <TeamCrest teamName={oppTeam.team_name} accentHint="red" size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 lg:justify-end">
                <span className="rounded-[4px] border border-[#E5484D]/40 bg-[#E5484D]/12 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#FF9296] tabular-nums">
                  Elo {Math.round(oppTeam.elo)}
                </span>
                <span className="font-display text-[24px] font-bold uppercase leading-none tracking-wide text-[#F8FAFC]">
                  {oppTeam.team_name}
                </span>
              </div>
              <div className="mt-1 text-[12px] text-[#9AA8BF]">
                Coach: <strong className="text-[#D8E3F4]">{activeRegime.head_coach}</strong>
                {activeRegime.assistants.length > 0 && (
                  <span className="text-[#7888A3]">
                    {" "}
                    · {activeRegime.assistants.join(", ")}
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[10.5px] text-[#7D8EA8] lg:justify-end">
                {ROLES.map((r) => (
                  <span key={r}>{oppLineup[r]?.player_name}</span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Primary Visual Focal Point: 3 Splash-Art Game-Winning Draft Priorities */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <h2 className="flex items-center gap-2 font-display text-[20px] font-bold uppercase tracking-wide text-[#F8FAFC]">
            <Crosshair className="h-4 w-4 text-[#E5484D]" />
            <span>
              {t(locale, "how_to_win_heading")} — vs {oppTeam.team_name}
            </span>
          </h2>
          <span className="font-mono text-[11px] text-[#8898B3]">
            Empirical Bayes + 90% Wilson Confidence Grading
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {topDenialCards.map((card, idx) => {
            const isProofOpen = expandedProofIdx === idx;

            if (card.type === "priority_denial" && card.champion) {
              const cm = model.champions[card.champion];
              const bGame = burnedMap.get(card.champion);
              const dropPts = Math.round((card.wr_drop_when_denied ?? 0) * 100);
              const withWr = Math.round((card.with_wr ?? 0) * 100);
              const withoutWr = Math.round((card.without_wr ?? 0) * 100);

              return (
                <article
                  key={`${card.champion}-${idx}`}
                  className="relative flex flex-col justify-between overflow-hidden rounded-[9px] border border-[#2A2A36] bg-[#0E1420] p-4 shadow-[0_12px_28px_-12px_rgba(0,0,0,0.75)]"
                >
                  <ChampSplashBackdrop
                    name={card.champion}
                    ddKey={cm?.dd_key}
                    align="left"
                    dimmed={bGame !== undefined}
                  />

                  <div className="relative z-10">
                    {/* Top Metadata Pill Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase text-[#9EB0CA]">
                        <RoleGlyph role={card.role} className="h-3.5 w-3.5 text-[#F3D58D]" />
                        {card.player_name} · {card.role}
                      </span>
                      {card.hot_streak ? (
                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#F59E0B]/50 bg-[#1B1307]/90 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#FCD34D]">
                          <Flame className="h-3 w-3 text-[#F59E0B]" />
                          {t(locale, "hot_form")}
                        </span>
                      ) : bGame ? (
                        <span className="rounded-[4px] border border-[#D97706]/50 bg-[#191206]/90 px-2 py-0.5 font-mono text-[10.5px] text-[#FBBF24]">
                          Burned G{bGame}
                        </span>
                      ) : null}
                    </div>

                    {/* Champion Headline */}
                    <h3 className="mt-2 font-display text-[25px] font-bold uppercase leading-tight tracking-wide text-[#FFFFFF]">
                      Deny {card.champion}
                    </h3>

                    {/* Primary Impact Metric (3-Second Scan) */}
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="font-mono text-[22px] font-bold text-[#34D399] tabular-nums">
                        −{dropPts} pts
                      </span>
                      <span className="text-[12.5px] text-[#C4D1E5]">
                        {t(locale, "wr_drop_denied")}
                      </span>
                    </div>
                  </div>

                  {/* Footer + Progressive Disclosure Drawer */}
                  <div className="relative z-10 mt-4 pt-2.5 border-t border-white/10">
                    <div className="flex items-center justify-between gap-2">
                      <EvidenceMeter
                        grade={card.grade}
                        k={card.with_k}
                        n={card.with_n}
                        wilson={card.wilson_90}
                        showInterval={isProofOpen}
                        locale={locale}
                      />
                      <button
                        type="button"
                        onClick={() => setExpandedProofIdx(isProofOpen ? null : idx)}
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-[#F3D58D] hover:underline cursor-pointer"
                      >
                        <span>{isProofOpen ? t(locale, "hide_proof") : t(locale, "show_proof")}</span>
                        {isProofOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {isProofOpen && (
                      <div className="mt-2.5 rounded-[6px] border border-white/10 bg-[#080C14]/90 p-2.5 font-mono text-[11px] text-[#CBD6E8] tabular-nums">
                        <div className="flex justify-between">
                          <span>On {card.champion}:</span>
                          <strong className="text-[#F8FAFC]">
                            {withWr}% WR ({card.with_k}/{card.with_n}g)
                          </strong>
                        </div>
                        <div className="mt-1 flex justify-between">
                          <span>Without {card.champion}:</span>
                          <span>{withoutWr}% WR</span>
                        </div>
                        {card.wilson_90 && (
                          <div className="mt-1 flex justify-between text-[#8FA0BA]">
                            <span>90% Wilson Interval:</span>
                            <span>
                              [{Math.round(card.wilson_90[0] * 100)}%–
                              {Math.round(card.wilson_90[1] * 100)}%]
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            }

            // Fearless Role-Pinch Card
            return (
              <article
                key={`pinch-${card.player_name}-${idx}`}
                className="tactical-panel relative flex flex-col justify-between rounded-[9px] p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase text-[#FCD34D]">
                      <RoleGlyph role={card.role} className="h-3.5 w-3.5" />
                      {card.player_name} · {card.role}
                    </span>
                    <EvidenceMeter grade={card.grade} locale={locale} />
                  </div>
                  <h3 className="mt-2 font-display text-[24px] font-bold uppercase leading-tight text-[#FFFFFF]">
                    Pinch {card.player_name} Pool
                  </h3>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-[#B6C4DA]">
                    Only{" "}
                    <strong className="font-mono text-[#FCD34D]">
                      {card.comfort_count_ge3} stage comfort picks
                    </strong>{" "}
                    ({card.key_champions?.join(", ")}). Burn 2 in Games 1–2 + Phase-2 ban forces
                    off-comfort fallback.
                  </p>
                </div>
              </article>
            );
          })}
        </div>

        {/* Optional Compact 4th Counter/Pinch Callout Strip */}
        {fourthCard && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#282834] bg-[#15151B] px-4 py-2.5 text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-[4px] border border-[#D8A648]/45 bg-[#D8A648]/14 px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase text-[#FCD34D]">
                {fourthCard.type === "priority_denial" ? "Secondary Denial" : "Bo5 Fearless Squeeze"}
              </span>
              {fourthCard.type === "priority_denial" && fourthCard.champion ? (
                <span className="text-[#D8E3F4]">
                  <strong>
                    Deny {fourthCard.champion} ({fourthCard.player_name})
                  </strong>{" "}
                  — {Math.round((fourthCard.with_wr ?? 0) * 100)}% WR on pick (−
                  {Math.round((fourthCard.wr_drop_when_denied ?? 0) * 100)} pts when denied)
                </span>
              ) : (
                <span className="text-[#D8E3F4]">
                  <strong>
                    Game 3–5 Pool Pinch Target: {fourthCard.player_name} (
                    {fourthCard.role.toUpperCase()})
                  </strong>{" "}
                  — Shallowest comfort runway ({fourthCard.comfort_count_ge3} picks with 3+ stage
                  games: {fourthCard.key_champions?.join(", ")})
                </span>
              )}
            </div>
            <EvidenceMeter
              grade={fourthCard.grade}
              k={fourthCard.with_k}
              n={fourthCard.with_n}
              wilson={fourthCard.wilson_90}
              locale={locale}
            />
          </div>
        )}
      </section>

      {/* 3. Middle Tactical Split: Coach Draft DNA vs League Baseline + Summoner's Rift Telestrator */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left 6 Cols: Coach Draft DNA Fingerprint */}
        <section className="tactical-panel flex flex-col rounded-[10px] xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#22222B] px-4 py-3.5">
            <h2 className="flex items-center gap-2 font-display text-[19px] font-bold uppercase tracking-wide text-[#F8FAFC]">
              <Compass className="h-4 w-4 text-[#D4A853]" />
              <span>
                {oppTeam.team_name} — {t(locale, "coach_dna_heading")}
              </span>
            </h2>

            <button
              type="button"
              onClick={() => setCompareCoaches((v) => !v)}
              className={`tactical-btn rounded-[5px] border px-2.5 py-1 font-mono text-[11px] cursor-pointer ${
                compareCoaches
                  ? "border-[#D4A853]/50 bg-[#D4A853]/14 text-[#F3D58D]"
                  : "border-[#2A2A36] bg-[#16161D] text-[#8FA0BA]"
              }`}
            >
              {t(locale, "compare_coaches")}
            </button>
          </div>

          {/* Active Coaching Staff & Regime Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#202029] bg-[#121217] px-4 py-2.5 text-[12px]">
            <div>
              <span className="font-semibold text-[#F1F5FB]">{activeRegime.head_coach}</span>
              {activeRegime.assistants.length > 0 && (
                <span className="text-[#8FA0BA]"> · {activeRegime.assistants.join(", ")}</span>
              )}
              <span className="ml-2 font-mono text-[10.5px] text-[#6D7E99]">
                ({activeRegime.wins}W–{activeRegime.games - activeRegime.wins}L)
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {dna.all_regimes.length > 1 ? (
                <div className="inline-flex rounded-[4px] border border-[#2A2A36] bg-[#080C13] p-0.5 font-mono text-[10px]">
                  {dna.all_regimes.slice(0, 2).map((rg) => {
                    const active = rg.regime_id === activeRegime.regime_id;
                    return (
                      <button
                        key={rg.regime_id}
                        type="button"
                        onClick={() => setSelectedRegimeId(rg.regime_id)}
                        className={`rounded-[3px] px-1.5 py-0.5 cursor-pointer ${
                          active ? "bg-[#241E14] text-[#F3D58D]" : "text-[#7A8BA6]"
                        }`}
                      >
                        {rg.head_coach}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span
                  className={`rounded-[4px] border px-2 py-0.5 font-mono text-[10.5px] ${
                    activeRegime.verified
                      ? "border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7]"
                      : "border-[#2C3B53] bg-[#151F2E] text-[#9AA8BF]"
                  }`}
                >
                  {activeRegime.verified
                    ? t(locale, "verified_regime")
                    : t(locale, "stage_derived_regime")}
                </span>
              )}
            </div>
          </div>

          {/* 6-Dimension Comparison Tracks with League Baseline Tick & Our-Coach Marker */}
          <div className="divide-y divide-[#162030] px-4 py-1.5">
            {dnaMetrics.map((m) => {
              const pct = Math.min(100, Math.round(m.val * 100));
              const lgPct = Math.min(100, Math.round(m.leagueVal * 100));
              const ourPct = Math.min(100, Math.round(m.ourVal * 100));
              const delta = pct - lgPct;

              return (
                <div key={m.label} className="py-2.5" title={m.note}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-[#D8E3F4]">{m.label}</span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      {Math.abs(delta) >= 8 && (
                        <span
                          className={`text-[10.5px] ${
                            delta > 0 ? "text-[#FCD34D]" : "text-[#8FA0BA]"
                          }`}
                        >
                          {delta > 0 ? `+${delta}` : delta} vs Lg
                        </span>
                      )}
                      <span className="text-[13.5px] font-bold text-[#F8FAFC]">{pct}%</span>
                    </div>
                  </div>

                  {/* Comparison Track */}
                  <div className="relative h-2 w-full rounded-full bg-[#23232D]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#D97706] to-[#FBBF24] transition-[width] duration-200"
                      style={{ width: `${pct}%` }}
                    />
                    {/* White League Baseline Tick */}
                    <div
                      className="absolute -top-1 h-4 w-[2px] bg-[#E2E8F0] opacity-85"
                      style={{ left: `${lgPct}%` }}
                      title={`League Avg: ${lgPct}%`}
                    />
                    {/* Cyan Our-Coach Diamond Marker */}
                    {compareCoaches && (
                      <div
                        className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-[#070A0F] bg-[#D4A853] shadow-[0_0_6px_rgba(0,174,239,0.85)]"
                        style={{ left: `${ourPct}%` }}
                        title={`${ourTeam.team_name} (${ourTeam.coach_dna.active_regime.head_coach}): ${ourPct}%`}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Track Legend + Blind/Counter Role Allocation Footer */}
          <div className="mt-auto border-t border-[#22222B] bg-[#101015] px-4 py-3 text-[11.5px]">
            <div className="mb-2.5 flex flex-wrap items-center gap-4 font-mono text-[10.5px] text-[#8898B3]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-3 rounded-[2px] bg-[#FBBF24]" />
                {oppTeam.team_name}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-[2px] bg-[#E2E8F0]" />
                {t(locale, "vs_league")}
              </span>
              {compareCoaches && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rotate-45 bg-[#D4A853]" />
                  {ourTeam.team_name}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-[#162030] pt-2.5">
              <div>
                <div className="text-[11px] text-[#8898B3]">{t(locale, "early_blind_sword")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[#F1F5FB] tabular-nums">
                  {blindRolesSorted
                    .slice(0, 2)
                    .map(
                      (r) =>
                        `${r.toUpperCase()} ${Math.round(
                          (dna.early_blind_role_shares[r] ?? 0) * 100
                        )}%`
                    )
                    .join(" · ")}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8898B3]">{t(locale, "final_counter_slot")}</div>
                <div className="mt-0.5 font-mono text-[12px] font-semibold text-[#F1F5FB] tabular-nums">
                  {counterRolesSorted
                    .slice(0, 2)
                    .map(
                      (r) =>
                        `${r.toUpperCase()} ${Math.round(
                          (dna.counter_pick_role_shares[r] ?? 0) * 100
                        )}%`
                    )
                    .join(" · ")}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right 7 Cols: Summoner's Rift Telestrator + Ranked Tells & Tournament Drift */}
        <section className="tactical-panel flex flex-col rounded-[10px] xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#22222B] px-4 py-3.5">
            <h2 className="flex items-center gap-2 font-display text-[19px] font-bold uppercase tracking-wide text-[#F8FAFC]">
              <Activity className="h-4 w-4 text-[#D4A853]" />
              <span>{t(locale, "rift_macro_heading")}</span>
            </h2>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] text-[#8898B3] tabular-nums">
                n={oppTeam.macro.games}g · avg {Math.floor(oppTeam.macro.avg_duration_sec / 60)}:
                {String(oppTeam.macro.avg_duration_sec % 60).padStart(2, "0")}
              </span>
              <button
                type="button"
                onClick={() => setShowTellProofs((v) => !v)}
                className="tactical-btn inline-flex items-center gap-1 rounded-[5px] border border-[#2A2A36] bg-[#16161D] px-2 py-1 font-mono text-[10.5px] text-[#9EB0CA] hover:text-white cursor-pointer"
              >
                <Eye className="h-3 w-3" />
                <span>{showTellProofs ? "Hide CI / z" : "90% CI / z"}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-12">
            {/* High-Res Rift Telestrator (6 cols) */}
            <div className="md:col-span-6">
              <RiftMacroMap teamName={oppTeam.team_name} macro={oppTeam.macro} />
            </div>

            {/* Ranked Tells + Lane/Event Drift (6 cols) */}
            <div className="flex flex-col justify-between gap-3 md:col-span-6">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#8FA0BA]">
                    {t(locale, "tells_heading")}
                  </span>
                </div>

                <div className="space-y-2">
                  {oppTeam.tells.slice(0, 5).map((tell, i) => {
                    const obsPct = Math.round(tell.rate * 100);
                    const lgPct = Math.round(tell.league_rate * 100);
                    const diffPts = obsPct - lgPct;

                    return (
                      <div
                        key={`${tell.label}-${i}`}
                        className="rounded-[6px] border border-[#24242F] bg-[#121217] px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12.5px] font-semibold text-[#F1F5FB]">
                            {tell.label}
                          </span>
                          <span
                            className={`shrink-0 font-mono text-[11.5px] font-bold tabular-nums ${
                              diffPts >= 0 ? "text-[#F3D58D]" : "text-[#FF8D91]"
                            }`}
                          >
                            {obsPct}%{" "}
                            <span className="font-normal text-[10.5px] opacity-85">
                              ({diffPts >= 0 ? `+${diffPts}` : diffPts})
                            </span>
                          </span>
                        </div>

                        {/* Visual Rate Bar + League Baseline Tick */}
                        <div className="relative mt-1.5 h-1.5 w-full rounded-full bg-[#23232D]">
                          <div
                            className={`h-full rounded-full ${
                              diffPts >= 0 ? "bg-[#D4A853]" : "bg-[#E5484D]"
                            }`}
                            style={{ width: `${Math.min(100, obsPct)}%` }}
                          />
                          <div
                            className="absolute -top-[3px] h-3 w-[1.5px] bg-[#F8FAFC]"
                            style={{ left: `${Math.min(100, lgPct)}%` }}
                            title={`League Avg: ${lgPct}%`}
                          />
                        </div>

                        {showTellProofs && (
                          <div className="mt-1.5 flex items-center justify-between font-mono text-[10.5px] text-[#8898B3] tabular-nums">
                            <span>
                              {tell.k}/{tell.n}g · Lg {lgPct}% · z=
                              {tell.z_score > 0 ? `+${tell.z_score}` : tell.z_score}
                            </span>
                            <span>
                              90% CI [{Math.round(tell.wilson_90[0] * 100)}–
                              {Math.round(tell.wilson_90[1] * 100)}%]
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Compact Active Tournament Drift Strip */}
              <div className="rounded-[7px] border border-[#1F2C40] bg-[#101015] p-3">
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="font-semibold text-[#D8E3F4]">
                    {t(locale, "tournament_calib_heading")}:{" "}
                    <span className="text-[#F3D58D]">{tc.active_event || "Current Split"}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#8FA0BA] tabular-nums">
                    {tc.event_games}g · {Math.round(tc.event_win_rate * 100)}% WR
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                  <div>
                    <div className="text-[10px] text-[#7888A3]">Voidgrubs</div>
                    <div className="font-semibold text-[#F1F5FB]">
                      {Math.round(tc.event_grubs_rate * 100)}%{" "}
                      <span className={tc.grubs_drift >= 0 ? "text-[#34D399]" : "text-[#FBBF24]"}>
                        ({tc.grubs_drift >= 0 ? "+" : ""}
                        {Math.round(tc.grubs_drift * 100)})
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#7888A3]">1st Dragon</div>
                    <div className="font-semibold text-[#F1F5FB]">
                      {Math.round(tc.event_dragon_rate * 100)}%{" "}
                      <span className={tc.dragon_drift >= 0 ? "text-[#34D399]" : "text-[#FBBF24]"}>
                        ({tc.dragon_drift >= 0 ? "+" : ""}
                        {Math.round(tc.dragon_drift * 100)})
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#7888A3]">Lane Swap</div>
                    <div className="font-semibold text-[#F1F5FB]">
                      {Math.round(oppTeam.macro.lane_swap_rate * 100)}%
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 4. Unified 5-Lane Lineup, Sub Swapper, Self-Scout & Flex Audit Dock */}
      <section className="tactical-panel overflow-hidden rounded-[10px]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#22222B] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Users className="h-4 w-4 text-[#D4A853]" />
            <h2 className="font-display text-[19px] font-bold uppercase tracking-wide text-[#F8FAFC]">
              {t(locale, "active_roster_heading")}
            </h2>
          </div>

          {/* 3-Tab Switcher: Opponent Pool | Our Pool & Self-Scout | Flex Audit */}
          <div className="inline-flex flex-wrap rounded-[6px] border border-[#2A2A36] bg-[#080C13] p-0.5">
            {(
              [
                ["opp", `${t(locale, "roster_tab_opp")} (${oppTeam.team_name})`],
                ["our", `${t(locale, "roster_tab_our")} (${ourTeam.team_name})`],
                ["flex", `${t(locale, "roster_tab_flex")} (${oppTeam.flex_matrix.length})`],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setRosterTab(tabId)}
                className={`tactical-btn rounded-[5px] px-3 py-1 text-[12px] font-semibold cursor-pointer ${
                  rosterTab === tabId
                    ? "bg-[#241E14] text-[#F3D58D]"
                    : "text-[#8C9CB5] hover:text-[#F1F5FB]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Tab 1: Opponent 5-Lane Roster & Sub Swapper */}
        {rosterTab === "opp" && (
          <>
            {renderRosterTable("opp")}
            {oppTeam.flex_matrix.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[#202029] bg-[#101015] px-4 py-2.5 text-[11.5px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#9EB0CA]">
                  <AlertCircle className="h-3.5 w-3.5 text-[#D4A853]" />
                  Roster Flex Quick-Audit:
                </span>
                {oppTeam.flex_matrix.slice(0, 5).map((fm) => (
                  <span
                    key={fm.champion}
                    className={`rounded-[4px] border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                      fm.flex_type === "fake_flex"
                        ? "border-[#2A384E] bg-[#121A27] text-[#B6C4DA]"
                        : "border-[#D4A853]/40 bg-[#D4A853]/12 text-[#F3D58D]"
                    }`}
                  >
                    {fm.champion}:{" "}
                    {fm.flex_type === "fake_flex"
                      ? `Fake Flex (${Math.round(fm.dominant_share * 100)}% ${fm.dominant_role.toUpperCase()})`
                      : `True Flex (${Object.entries(fm.role_counts)
                          .map(([r, c]) => `${r.slice(0, 3).toUpperCase()}:${c}`)
                          .join("/")})`}
                  </span>
                ))}
              </div>
            )}
          </>
        )}

        {/* Tab 2: Our Team Self-Scout (Target-Ban Exposure) + Our Active/Sub Swapper */}
        {rosterTab === "our" && (
          <div>
            <div className="border-b border-[#202029] bg-[#101015] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F1F5FB]">
                  <Shield className="h-4 w-4 text-[#D4A853]" />
                  <span>
                    {ourTeam.team_name} — {t(locale, "self_scout_heading")}
                  </span>
                </h3>
                <span className="font-mono text-[11px] text-[#8898B3]">
                  Opponents&apos; Phase-1 target-ban frequency vs {ourTeam.team_name}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {ourTeam.protect_our_picks.slice(0, 4).map((pp) => {
                  const cm = model.champions[pp.champion];
                  return (
                    <div
                      key={pp.champion}
                      className="relative overflow-hidden rounded-[8px] border border-[#243349] bg-[#101724] p-3"
                    >
                      <ChampSplashBackdrop name={pp.champion} ddKey={cm?.dd_key} align="left" />
                      <div className="relative z-10 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono text-[10.5px] uppercase text-[#F3D58D]">
                            {pp.player_name} · {pp.role}
                          </div>
                          <div className="font-display text-[20px] font-bold uppercase text-white">
                            {pp.champion}
                          </div>
                          <div className="mt-1 font-mono text-[11.5px] text-[#CBD6E8] tabular-nums">
                            {t(locale, "banned_against_rate")}:{" "}
                            <strong className="text-[#F3D58D]">
                              {Math.round(pp.ban_against_rate * 100)}%
                            </strong>{" "}
                            ({pp.banned_against_k}/{pp.games_n}g)
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {renderRosterTable("our")}
          </div>
        )}

        {/* Tab 3: Detailed Fake-Flex vs True-Flex Matrix */}
        {rosterTab === "flex" && (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {oppTeam.flex_matrix.map((fm) => {
              const cm = model.champions[fm.champion];
              const isFake = fm.flex_type === "fake_flex";
              return (
                <div
                  key={fm.champion}
                  className="flex items-center justify-between gap-3 rounded-[7px] border border-[#282834] bg-[#15151B] p-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ChampAvatar name={fm.champion} ddKey={cm?.dd_key} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-display text-[18px] font-bold text-[#F8FAFC]">
                          {fm.champion}
                        </span>
                        <span
                          className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                            isFake
                              ? "border-[#384861] bg-[#162030] text-[#B6C4DA]"
                              : "border-[#D4A853]/45 bg-[#D4A853]/14 text-[#F3D58D]"
                          }`}
                        >
                          {isFake ? "Fake Flex" : "Verified Roster Flex"}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#8FA0BA] tabular-nums">
                        {Object.entries(fm.role_counts)
                          .map(([r, c]) => `${r.toUpperCase()}: ${c}g`)
                          .join(" · ")}{" "}
                        ({Math.round(fm.dominant_share * 100)}% {fm.dominant_role.toUpperCase()})
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
