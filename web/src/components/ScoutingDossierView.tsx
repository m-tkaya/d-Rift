"use client";

import React from "react";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Compass,
  Crosshair,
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
import { ChampAvatar } from "./ChampAvatar";
import { EvidenceMeter, RoleGlyph } from "./TacticalPrimitives";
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
  const dna = oppTeam.coach_dna;
  const reg = dna.active_regime;
  const burnedMap = new Map<string, number>();
  for (const b of burnedFearless) burnedMap.set(b.champion, b.gameNumber);

  const dnaMetrics = [
    {
      label: t(locale, "p1_target_ban"),
      val: dna.phase1_target_ban_rate,
      note: `${dna.phase1_bans_n} Phase-1 bans`,
    },
    {
      label: t(locale, "p1_meta_ban"),
      val: dna.phase1_meta_ban_rate,
      note: "Active patch top-15 OPs",
    },
    {
      label: t(locale, "p2_role_pinch"),
      val: dna.phase2_role_pinch_rate,
      note: `${dna.phase2_bans_n} Phase-2 bans`,
    },
    {
      label: t(locale, "first_selection_pref"),
      val: dna.first_selection_2026.retained_first_pick_rate,
      note: `${dna.first_selection_2026.post_loss_opportunities} post-loss choices (2026)`,
    },
    {
      label: t(locale, "comfort_pick_share"),
      val: dna.player_comfort_pick_rate,
      note: `${dna.sample_games} regime games`,
    },
    {
      label: t(locale, "g3_pivot_rate"),
      val: dna.fearless_g3_plus.archetype_pivot_rate,
      note: `${dna.fearless_g3_plus.games} Game 3–5 drafts`,
    },
  ];

  const blindRolesSorted = [...ROLES].sort(
    (a, b) => (dna.early_blind_role_shares[b] ?? 0) - (dna.early_blind_role_shares[a] ?? 0)
  );
  const counterRolesSorted = [...ROLES].sort(
    (a, b) => (dna.counter_pick_role_shares[b] ?? 0) - (dna.counter_pick_role_shares[a] ?? 0)
  );

  const tc = oppTeam.macro.tournament_calibration;

  return (
    <div className="flex flex-col gap-4">
      {/* Top Row: Coach Draft DNA Ledger + Evidence-Graded Counter Plan & Self-Scout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left 5 cols: Coaching Staff & 6-Dimension Draft DNA */}
        <section className="flex flex-col rounded-[6px] border border-[#222B3B] bg-[#111620] lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2736] px-4 py-3">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[#EEF2F8]">
              <Compass className="h-4 w-4 text-[#00AEEF]" />
              <span>
                {oppTeam.team_name} — {t(locale, "coach_dna_heading")}
              </span>
            </h2>
            <span className="rounded-[3px] border border-[#2A364B] bg-[#161D2B] px-2 py-0.5 font-mono text-[11px] text-[#B8C4D9] tabular-nums">
              Elo {Math.round(oppTeam.elo)} · {reg.wins}W–{reg.games - reg.wins}L
            </span>
          </div>

          {/* Active Coaching Staff Identity Row */}
          <div className="flex flex-col gap-1.5 border-b border-[#1E2736] bg-[#141A26] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13.5px] font-medium text-[#EEF2F8]">
                <span className="font-semibold text-[#5CE1FF]">{reg.head_coach}</span>
                {reg.assistants.length > 0 && (
                  <span className="text-[#9BA8BE]"> · Staff: {reg.assistants.join(", ")}</span>
                )}
              </div>
              <span
                className={`rounded-[3px] border px-1.5 py-0.5 font-mono text-[10.5px] ${
                  reg.verified
                    ? "border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7]"
                    : "border-[#334155] bg-[#1E293B] text-[#9BA8BE]"
                }`}
              >
                {reg.verified ? t(locale, "verified_regime") : t(locale, "stage_derived_regime")}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#7D8CA3] tabular-nums">
              <span>{reg.era_label}</span>
              <span>
                {reg.first_date} → {reg.last_date} ({dna.sample_games}g)
              </span>
            </div>
          </div>

          {/* 6-Dimension Measured Coach DNA Bars */}
          <div className="divide-y divide-[#1A2230] px-4 py-1">
            {dnaMetrics.map((m) => (
              <div key={m.label} className="py-2.5">
                <div className="mb-1 flex items-baseline justify-between gap-2 text-[12.5px]">
                  <span className="font-medium text-[#D5DFEE]">{m.label}</span>
                  <span className="font-mono text-[12.5px] font-semibold text-[#EEF2F8] tabular-nums">
                    {Math.round(m.val * 100)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1B2333]">
                  <div
                    className="h-full bg-[#00AEEF] transition-[width] duration-200"
                    style={{ width: `${Math.min(100, Math.round(m.val * 100))}%` }}
                  />
                </div>
                <div className="mt-1 flex justify-between font-mono text-[10.5px] text-[#7D8CA3] tabular-nums">
                  <span>{m.note}</span>
                  {dna.first_selection_2026.red_side_2026_n > 0 &&
                    m.label === t(locale, "first_selection_pref") && (
                      <span>
                        Red-Side FP:{" "}
                        {Math.round(dna.first_selection_2026.red_side_first_pick_rate * 100)}%
                      </span>
                    )}
                </div>
              </div>
            ))}
          </div>

          {/* Role Allocation & Preferred Identity Footer */}
          <div className="mt-auto grid grid-cols-2 gap-3 border-t border-[#1E2736] bg-[#0E131C] px-4 py-3 text-[12px]">
            <div>
              <div className="font-medium text-[#9BA8BE]">{t(locale, "early_blind_sword")}</div>
              <div className="mt-1 font-mono text-[#EEF2F8] tabular-nums">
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
              <div className="font-medium text-[#9BA8BE]">{t(locale, "final_counter_slot")}</div>
              <div className="mt-1 font-mono text-[#EEF2F8] tabular-nums">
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
        </section>

        {/* Right 7 cols: Evidence-Graded Counter Plan ("How to Win") + C9 Self-Scout ("Protect Picks") */}
        <section className="flex flex-col rounded-[6px] border border-[#222B3B] bg-[#111620] lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2736] px-4 py-3">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[#EEF2F8]">
              <Crosshair className="h-4 w-4 text-[#E5484D]" />
              <span>
                {t(locale, "how_to_win_heading")} vs {oppTeam.team_name}
              </span>
            </h2>
            <button
              type="button"
              onClick={onJumpToCockpit}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#00AEEF]/50 bg-[#00AEEF]/12 px-2.5 py-1 text-[12px] font-medium text-[#7CE7FF] hover:bg-[#00AEEF]/22 transition-colors cursor-pointer"
            >
              <span>{t(locale, "simulate_in_cockpit")}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Evidence-Graded How-to-Win Ledger */}
          <div className="divide-y divide-[#1A2230]">
            {oppTeam.how_to_win.slice(0, 4).map((card, idx) => {
              if (card.type === "priority_denial" && card.champion) {
                const cm = model.champions[card.champion];
                return (
                  <div
                    key={`${card.champion}-${idx}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#151C28]/70"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ChampAvatar
                        name={card.champion}
                        ddKey={cm?.dd_key}
                        size="md"
                        burnedGame={burnedMap.get(card.champion)}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-[#EEF2F8]">
                            Deny {card.champion} ({card.player_name})
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] uppercase text-[#9BA8BE]">
                            <RoleGlyph role={card.role} className="h-3 w-3" />
                            {card.role}
                          </span>
                          {card.hot_streak && (
                            <span className="inline-flex items-center gap-1 rounded-[3px] border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-1.5 py-0.5 font-mono text-[10px] text-[#FCD34D]">
                              <Flame className="h-2.5 w-2.5" />
                              {t(locale, "hot_form")}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[12.5px] text-[#9BA8BE]">
                          {oppTeam.team_name} posts{" "}
                          <span className="font-mono font-semibold text-[#EEF2F8] tabular-nums">
                            {Math.round((card.with_wr ?? 0) * 100)}% WR
                          </span>{" "}
                          with {card.champion} vs{" "}
                          <span className="font-mono text-[#C7D2E4] tabular-nums">
                            {Math.round((card.without_wr ?? 0) * 100)}%
                          </span>{" "}
                          off it ({t(locale, "wr_drop_denied")}:{" "}
                          <span className="font-mono font-semibold text-[#10B981] tabular-nums">
                            −{Math.round((card.wr_drop_when_denied ?? 0) * 100)} pts
                          </span>
                          ).
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <EvidenceMeter
                        grade={card.grade}
                        k={card.with_k}
                        n={card.with_n}
                        wilson={card.wilson_90}
                        locale={locale}
                      />
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={`pinch-${card.player_name}-${idx}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 bg-[#141A26]/55"
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[#F5A524]/40 bg-[#F5A524]/10 text-[#FCD34D]">
                      <RoleGlyph role={card.role} className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[13.5px] font-semibold text-[#EEF2F8]">
                        Game 3–5 Pool Pinch Target: {card.player_name} ({card.role.toUpperCase()})
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-[#9BA8BE]">
                        Shallowest comfort runway on active roster:{" "}
                        <span className="font-mono font-semibold text-[#FCD34D] tabular-nums">
                          {card.comfort_count_ge3} champions
                        </span>{" "}
                        with 3+ stage games ({card.key_champions?.join(", ")}). Burn 2 in Games 1–2
                        + Phase-2 pinch ban forces off-comfort picks.
                      </p>
                    </div>
                  </div>
                  <EvidenceMeter grade={card.grade} locale={locale} />
                </div>
              );
            })}
          </div>

          {/* C9 Self-Scout ("Protect Our Picks" — Respect Bans Opponents Throw at Us) */}
          <div className="border-t border-[#222B3B] bg-[#0E131C] px-4 py-3">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#EEF2F8]">
                <Shield className="h-3.5 w-3.5 text-[#00AEEF]" />
                <span>
                  {ourTeam.team_name} — {t(locale, "self_scout_heading")}
                </span>
              </h3>
              <span className="font-mono text-[11px] text-[#7D8CA3] tabular-nums">
                Opponents&apos; Phase-1 target bans vs {ourTeam.team_name}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ourTeam.protect_our_picks.slice(0, 4).map((pp) => {
                const cm = model.champions[pp.champion];
                return (
                  <div
                    key={pp.champion}
                    className="flex items-center justify-between gap-2 rounded-[4px] border border-[#1F293A] bg-[#131925] px-2.5 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChampAvatar name={pp.champion} ddKey={cm?.dd_key} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-medium text-[#EEF2F8]">
                          {pp.champion}{" "}
                          <span className="text-[#8D9DB5]">({pp.player_name})</span>
                        </div>
                        <div className="font-mono text-[11px] text-[#9BA8BE] tabular-nums">
                          {t(locale, "banned_against_rate")}:{" "}
                          <span className="text-[#5CE1FF]">
                            {Math.round(pp.ban_against_rate * 100)}%
                          </span>{" "}
                          ({pp.banned_against_k}/{pp.games_n})
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Middle Row: 2D Summoner's Rift Early Macro Telemetry + Statistical Tells & Tournament Drift */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left 5 cols: 2D Summoner's Rift Schematic */}
        <section className="rounded-[6px] border border-[#222B3B] bg-[#111620] p-4 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight text-[#EEF2F8]">
              {t(locale, "rift_macro_heading")}
            </h2>
            <span className="font-mono text-[11px] text-[#8D9DB5] tabular-nums">
              n={oppTeam.macro.games}g · avg {Math.floor(oppTeam.macro.avg_duration_sec / 60)}:
              {String(oppTeam.macro.avg_duration_sec % 60).padStart(2, "0")}
            </span>
          </div>

          <RiftMacroMap teamName={oppTeam.team_name} macro={oppTeam.macro} />

          {/* Plate Allocation & First Gank Breakdown */}
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#1E2736] pt-3 text-[12px]">
            <div>
              <div className="mb-1.5 font-medium text-[#9BA8BE]">
                {t(locale, "plate_distribution")}
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-[2px] bg-[#1A2232]">
                <div
                  className="bg-[#00AEEF]"
                  style={{ width: `${oppTeam.macro.plate_shares_0_14m.top * 100}%` }}
                  title={`Top ${Math.round(oppTeam.macro.plate_shares_0_14m.top * 100)}%`}
                />
                <div
                  className="bg-[#94A3B8]"
                  style={{ width: `${oppTeam.macro.plate_shares_0_14m.mid * 100}%` }}
                  title={`Mid ${Math.round(oppTeam.macro.plate_shares_0_14m.mid * 100)}%`}
                />
                <div
                  className="bg-[#F5A524]"
                  style={{ width: `${oppTeam.macro.plate_shares_0_14m.bot * 100}%` }}
                  title={`Bot ${Math.round(oppTeam.macro.plate_shares_0_14m.bot * 100)}%`}
                />
              </div>
              <div className="mt-1 flex justify-between font-mono text-[10.5px] text-[#9BA8BE] tabular-nums">
                <span>TOP {Math.round(oppTeam.macro.plate_shares_0_14m.top * 100)}%</span>
                <span>MID {Math.round(oppTeam.macro.plate_shares_0_14m.mid * 100)}%</span>
                <span>BOT {Math.round(oppTeam.macro.plate_shares_0_14m.bot * 100)}%</span>
              </div>
            </div>

            <div>
              <div className="mb-1.5 font-medium text-[#9BA8BE]">
                {t(locale, "first_gank_distribution")}
              </div>
              <div className="flex justify-between font-mono text-[11.5px] text-[#EEF2F8] tabular-nums">
                <span>TOP {Math.round(oppTeam.macro.first_gank_shares.top * 100)}%</span>
                <span>MID {Math.round(oppTeam.macro.first_gank_shares.mid * 100)}%</span>
                <span>BOT {Math.round(oppTeam.macro.first_gank_shares.bot * 100)}%</span>
              </div>
              <div className="mt-1 font-mono text-[10.5px] text-[#7D8CA3] tabular-nums">
                {t(locale, "lane_swap_rate")}: {Math.round(oppTeam.macro.lane_swap_rate * 100)}%
              </div>
            </div>
          </div>
        </section>

        {/* Right 7 cols: Statistical Tells + Active Tournament Calibration Drift */}
        <section className="flex flex-col rounded-[6px] border border-[#222B3B] bg-[#111620] lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2736] px-4 py-3">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[#EEF2F8]">
              <Activity className="h-4 w-4 text-[#00AEEF]" />
              <span>{t(locale, "tells_heading")}</span>
            </h2>
            <span className="font-mono text-[11px] text-[#7D8CA3] tabular-nums">
              Ranked by |z| · log(1 + n) vs League Baseline
            </span>
          </div>

          <div className="divide-y divide-[#1A2230]">
            {oppTeam.tells.slice(0, 6).map((tell, i) => {
              const diffPts = Math.round((tell.rate - tell.league_rate) * 100);
              return (
                <div
                  key={`${tell.label}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-[3px] border border-[#2A364B] bg-[#161E2C] px-1.5 py-[1px] font-mono text-[10px] uppercase text-[#9BA8BE]">
                        {tell.family}
                      </span>
                      <span className="text-[13px] font-medium text-[#EEF2F8]">{tell.label}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11.5px] text-[#9BA8BE] tabular-nums">
                      Observed{" "}
                      <span className="font-semibold text-[#EEF2F8]">
                        {Math.round(tell.rate * 100)}%
                      </span>{" "}
                      ({t(locale, "vs_league")} {Math.round(tell.league_rate * 100)}% ·{" "}
                      <span className={diffPts >= 0 ? "text-[#5CE1FF]" : "text-[#FF8589]"}>
                        {diffPts >= 0 ? `+${diffPts}` : diffPts} pts
                      </span>
                      , z={tell.z_score > 0 ? `+${tell.z_score}` : tell.z_score})
                    </div>
                  </div>
                  <EvidenceMeter
                    grade={tell.grade}
                    k={tell.k}
                    n={tell.n}
                    wilson={tell.wilson_90}
                    locale={locale}
                  />
                </div>
              );
            })}
          </div>

          {/* Active Tournament Calibration & Drift Bar */}
          <div className="mt-auto border-t border-[#222B3B] bg-[#0E131C] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[#EEF2F8]">
                {t(locale, "tournament_calib_heading")}:{" "}
                <span className="text-[#5CE1FF]">{tc.active_event || "Latest Split"}</span>
              </span>
              <span className="font-mono text-[11px] text-[#9BA8BE] tabular-nums">
                {tc.event_games} tournament games · {Math.round(tc.event_win_rate * 100)}% WR
              </span>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3 font-mono text-[11.5px] tabular-nums">
              <div className="rounded-[4px] border border-[#1E2736] bg-[#131925] px-2.5 py-1.5">
                <div className="text-[#7D8CA3]">Voidgrubs Shift</div>
                <div className="mt-0.5 text-[#EEF2F8]">
                  {Math.round(tc.event_grubs_rate * 100)}%{" "}
                  <span className={tc.grubs_drift >= 0 ? "text-[#10B981]" : "text-[#F59E0B]"}>
                    ({tc.grubs_drift >= 0 ? "+" : ""}
                    {Math.round(tc.grubs_drift * 100)} pts vs yr)
                  </span>
                </div>
              </div>
              <div className="rounded-[4px] border border-[#1E2736] bg-[#131925] px-2.5 py-1.5">
                <div className="text-[#7D8CA3]">First Dragon Shift</div>
                <div className="mt-0.5 text-[#EEF2F8]">
                  {Math.round(tc.event_dragon_rate * 100)}%{" "}
                  <span className={tc.dragon_drift >= 0 ? "text-[#10B981]" : "text-[#F59E0B]"}>
                    ({tc.dragon_drift >= 0 ? "+" : ""}
                    {Math.round(tc.dragon_drift * 100)} pts vs yr)
                  </span>
                </div>
              </div>
              <div className="rounded-[4px] border border-[#1E2736] bg-[#131925] px-2.5 py-1.5">
                <div className="text-[#7D8CA3]">Side / Order Split</div>
                <div className="mt-0.5 text-[#EEF2F8]">
                  Blue {Math.round(oppTeam.macro.blue_side.wr * 100)}% · FP{" "}
                  {Math.round(oppTeam.macro.first_pick_order.wr * 100)}%
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Row: Active 5-Player Lineup + Sub Rotation Swapper + Per-Role Fearless Pool Runway */}
      <section className="rounded-[6px] border border-[#222B3B] bg-[#111620]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2736] px-4 py-3">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[#EEF2F8]">
            <Users className="h-4 w-4 text-[#00AEEF]" />
            <span>
              {oppTeam.team_name} — {t(locale, "active_roster_heading")}
            </span>
          </h2>
          <div className="flex items-center gap-3 font-mono text-[11px] text-[#9BA8BE]">
            <span>
              Fearless Burned in Series:{" "}
              <strong className="text-[#F59E0B]">{burnedFearless.length}</strong> total (~
              {(burnedFearless.length / 5).toFixed(1)}/role)
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-[#1E2736] bg-[#0E131C] font-mono text-[11px] uppercase text-[#8D9DB5]">
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">{t(locale, "swap_sub")}</th>
                <th className="px-4 py-2.5 font-medium">{t(locale, "comfort_ge3")}</th>
                <th className="px-4 py-2.5 font-medium">Stage Champion Pool (Unburned vs Locked)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2230]">
              {ROLES.map((role) => {
                const activePlayer = oppLineup[role];
                const roleCandidates = [
                  oppTeam.active_lineup[role],
                  ...oppTeam.substitutes.filter((s) => s.role === role),
                ].filter(Boolean);

                const unburnedComfort = activePlayer.pool.filter(
                  (p) => p.games >= 3 && !burnedMap.has(p.champion)
                ).length;

                return (
                  <tr key={role} className="hover:bg-[#141B27]/60">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase text-[#C7D2E4]">
                        <RoleGlyph role={role} className="h-3.5 w-3.5 text-[#00AEEF]" />
                        {role}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {roleCandidates.length > 1 ? (
                        <select
                          aria-label={`${oppTeam.team_name} ${role} player`}
                          value={activePlayer.player_id}
                          onChange={(e) => onSwapSub("opp", role, e.target.value)}
                          className="rounded-[4px] border border-[#2B374D] bg-[#161E2C] px-2 py-1 text-[12.5px] font-medium text-[#EEF2F8] focus:border-[#00AEEF] focus:outline-none"
                        >
                          {roleCandidates.map((c) => (
                            <option key={c.player_id} value={c.player_id}>
                              {c.player_name} ({c.games}g · {Math.round(c.win_rate * 100)}%)
                              {c.is_starter ? "" : " [Sub]"}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="font-medium text-[#EEF2F8]">
                          {activePlayer.player_name}{" "}
                          <span className="font-mono text-[11px] text-[#8D9DB5] tabular-nums">
                            ({activePlayer.games}g · {Math.round(activePlayer.win_rate * 100)}%)
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums">
                      <span
                        className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 text-[11.5px] font-semibold ${
                          unburnedComfort <= 3
                            ? "border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#FCD34D]"
                            : "border-[#2A364B] bg-[#161E2C] text-[#D5DFEE]"
                        }`}
                      >
                        {unburnedComfort} / {activePlayer.comfort_count_ge3} open
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activePlayer.pool.slice(0, 8).map((pe) => {
                          const cm = model.champions[pe.champion];
                          const bGame = burnedMap.get(pe.champion);
                          return (
                            <div
                              key={pe.champion}
                              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-1.5 py-1 ${
                                bGame
                                  ? "border-[#D97706]/40 bg-[#1B160E] opacity-65"
                                  : pe.games >= 3
                                  ? "border-[#263246] bg-[#151D2B]"
                                  : "border-[#1D2636] bg-[#111722]"
                              }`}
                            >
                              <ChampAvatar
                                name={pe.champion}
                                ddKey={cm?.dd_key}
                                size="xs"
                                burnedGame={bGame}
                              />
                              <div className="leading-tight">
                                <div className="flex items-center gap-1 text-[11.5px] font-medium text-[#EEF2F8]">
                                  <span>{pe.champion}</span>
                                  {pe.hot_streak && (
                                    <Flame
                                      className="h-2.5 w-2.5 text-[#F59E0B]"
                                      aria-label={t(locale, "hot_form")}
                                    />
                                  )}
                                  {pe.pocket_flex && (
                                    <Layers
                                      className="h-2.5 w-2.5 text-[#5CE1FF]"
                                      aria-label={t(locale, "pocket_flex")}
                                    />
                                  )}
                                </div>
                                <div className="font-mono text-[10px] text-[#8D9DB5] tabular-nums">
                                  {pe.games}g · {Math.round(pe.raw_wr * 100)}%
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Fake-Flex vs Roster-Verified Flex Audit Strip */}
        {oppTeam.flex_matrix.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#1E2736] bg-[#0E131C] px-4 py-2.5 text-[11.5px]">
            <span className="inline-flex items-center gap-1 font-medium text-[#9BA8BE]">
              <AlertCircle className="h-3.5 w-3.5 text-[#00AEEF]" />
              Flex Audit ({oppTeam.team_name}):
            </span>
            {oppTeam.flex_matrix.slice(0, 6).map((fm) => (
              <span
                key={fm.champion}
                className={`rounded-[3px] border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                  fm.flex_type === "fake_flex"
                    ? "border-[#334155] bg-[#151D2A] text-[#B8C4D9]"
                    : "border-[#00AEEF]/40 bg-[#00AEEF]/10 text-[#7CE7FF]"
                }`}
              >
                {fm.champion}:{" "}
                {fm.flex_type === "fake_flex"
                  ? `Fake Flex (${Math.round(fm.dominant_share * 100)}% ${fm.dominant_role.toUpperCase()}, ${fm.total_games}g)`
                  : `True Flex (${Object.entries(fm.role_counts)
                      .map(([r, c]) => `${r.slice(0, 3).toUpperCase()}:${c}`)
                      .join("/")})`}
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
