"use client";

import React, { memo, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Clock, Layers, ShieldAlert, TrendingUp } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { RiftMacroMap } from "../RiftMacroMap";
import { SignedPp, Term } from "../Term";
import { StructuralRiskNote } from "./StructuralRisk";
import {
  Season16TimerStrip,
  SectionHeading,
  SegmentedTabs,
  StageReveal,
} from "../TacticalPrimitives";
import type {
  BanDiagnosis,
  DraftEdgeBreakdown,
  DuoLockThreat,
} from "@/lib/draft-engine";
import {
  advise2026FirstSelection,
  computeLiveMacroPlanRead,
  resolveTeamRolesAndFlex,
  ROLES,
} from "@/lib/draft-engine";
import { resolveMatchupEra } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import {
  computeDraftToMacroLinkages,
  solve2026RoFsMinimax,
  type FiveAxisCompAudit,
  formatWinPct,
} from "@/lib/pro-coach";
import type {
  DraftModelBundle,
  Empirical2026FirstSelection,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

type LiveMacroPlanRead = ReturnType<typeof computeLiveMacroPlanRead>;
type FirstSelectionAdvice = ReturnType<typeof advise2026FirstSelection>;
type TeamRoleResolution = ReturnType<typeof resolveTeamRolesAndFlex>;

interface IntelTabsProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  gameNumber?: number;
  burnedFearless?: Set<string>;
  oppPicks?: string[];
  fiveAxis?: FiveAxisCompAudit;
  draftEdge: DraftEdgeBreakdown;
  liveMacro: LiveMacroPlanRead;
  fsAdvice: FirstSelectionAdvice;
  empirical2026?: Empirical2026FirstSelection;
  duoThreats: DuoLockThreat[];
  oppBanDiagnoses: BanDiagnosis[];
  oppRoleRes: TeamRoleResolution;
  top5Pct?: string;
  winLogLoss?: string;
  externalOpenRequest?: { nonce: number; tab: "comp" | "win" | "ban" } | null;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Collapsible Deep Tactical Intel Accordion (CLOSED by default during Live Draft so the coach focuses
 * on the Champion Grid + #1 AI Call + Both Pick Columns without scrolling past walls of charts).
 */
export const IntelTabs = memo(function IntelTabs({
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  ourMapSide,
  ourIsFirstPick,
  gameNumber = 1,
  burnedFearless,
  oppPicks = [],
  fiveAxis,
  draftEdge,
  liveMacro,
  fsAdvice,
  empirical2026,
  duoThreats,
  oppBanDiagnoses,
  oppRoleRes,
  top5Pct = "57.00",
  winLogLoss = "0.6382",
  externalOpenRequest = null,
  model,
  locale,
}: IntelTabsProps) {
  const [expanded, setExpanded] = useState(false);
  const [lowerTab, setLowerTab] = useState<"comp" | "win" | "ban">("comp");
  const [rofsSelector, setRofsSelector] = useState<"us" | "opp">("us");

  useEffect(() => {
    if (!externalOpenRequest || externalOpenRequest.nonce === 0) return;
    setExpanded(true);
    setLowerTab(externalOpenRequest.tab);
    window.requestAnimationFrame(() => {
      document
        .getElementById("live-deep-tactical-intel")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [externalOpenRequest]);

  const selection = useMemo(() => ({ ourMapSide, ourIsFirstPick }), [ourMapSide, ourIsFirstPick]);
  const rofsMinimax = useMemo(
    () =>
      solve2026RoFsMinimax({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        gameNumber,
        selector: rofsSelector,
        burnedFearless,
        selection,
        model,
        empirical2026,
        locale,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, gameNumber, rofsSelector, burnedFearless, selection, model, empirical2026, locale]
  );

  const oppCausal = useMemo(
    () => computeDraftToMacroLinkages(oppTeam, locale),
    [oppTeam, locale]
  );

  const activeOppCausalHits = useMemo(() => {
    const pickSet = new Set(oppPicks);
    const lockedJgHit = oppCausal.junglerShifts.find((j) => pickSet.has(j.champion)) ?? null;
    const goldHits = oppCausal.championGoldShifts
      .filter((c) => pickSet.has(c.champion))
      .slice(0, 2);
    const matchedBoard = oppPicks.length > 0 && (Boolean(lockedJgHit) || goldHits.length > 0);
    // Never inject an unpicked historical jungler into a "Live locked read" once opponent picks exist.
    const jgHit = matchedBoard ? lockedJgHit : oppCausal.junglerShifts[0] ?? null;
    return { jgHit, goldHits, matchedBoard };
  }, [oppCausal, oppPicks]);

  const ourSideColor = ourMapSide === "blue" ? "text-[#60A5FA]" : "text-[#F87171]";
  const oppSideColor = ourMapSide === "blue" ? "text-[#F87171]" : "text-[#60A5FA]";
  const oppMapSide: MapSide = ourMapSide === "blue" ? "red" : "blue";
  const oppSideSlice = oppTeam.explorer.scenarios[oppMapSide];
  const useOppSideSlice = Boolean(oppSideSlice && oppSideSlice.summary.games >= 4);
  const oppSideBadgeLabel = oppMapSide === "blue" ? "Blue Side Read" : "Red Side Read";
  const alertCount = duoThreats.length + oppBanDiagnoses.length;

  return (
    <div id="live-deep-tactical-intel" className="scroll-mt-20 bento-card rounded-[24px] overflow-hidden">
      {/* Accordion Header Bar */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <Layers className="h-4 w-4 text-[#38BDF8]" />
          <span className="font-display text-[15px] font-bold text-white">
            {t(locale, "draft_deep_intel_accordion")}
          </span>
          <span className="text-[12px] text-[#94A3B8] hidden sm:inline">
            Comp Profile · Rift Macro · First Selection · Ban Intent
          </span>
          {alertCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/18 border border-amber-400/30 px-2 py-0.5 font-mono text-[12px] font-semibold text-amber-200">
              <AlertTriangle className="h-3 w-3" />
              {alertCount} {alertCount === 1 ? "alert" : "alerts"}
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] border border-white/[0.09] px-3 py-1 text-[12px] font-medium text-[#CBD5E1]">
          <span>{expanded ? "Hide" : "Expand"}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-200 ${
              expanded ? "rotate-180 text-[#38BDF8]" : ""
            }`}
          />
        </span>
      </button>

      {/* Expandable 3-Tab Tactical Deck */}
      {expanded && (
        <div className="border-t border-white/[0.08] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              layoutId="cockpit-lower-intel"
              value={lowerTab}
              onChange={setLowerTab}
              size="md"
              options={[
                {
                  id: "comp",
                  label: "Comp Profile & Rift Macro",
                },
                {
                  id: "win",
                  label: resolveMatchupEra(ourTeam, oppTeam).hasFirstSelection2026
                    ? "Win Formula & 2026 First Selection"
                    : "Win Formula & Side Selection (2025 Era)",
                },
                {
                  id: "ban",
                  label: "Ban Intent & Duo-Lock Radar",
                  badge: alertCount > 0 ? alertCount : undefined,
                },
              ]}
            />
            <span className="rounded-full bg-[#10B981]/14 border border-[#10B981]/25 px-3 py-1 font-mono text-[12px] font-semibold text-[#34D399]">
              LogLoss {winLogLoss} · P(A)+P(B)=100%
            </span>
          </div>

          <StageReveal transitionKey={lowerTab}>
            {lowerTab === "comp" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 space-y-4">
                  <SectionHeading
                    title={t(locale, "comp_profile_heading")}
                    subtitle={
                      oppTeam.has_2026 === false
                        ? "Live Season 15 Macro & Comp Balance"
                        : t(locale, "live_macro_read_heading")
                    }
                  />
                  {(() => {
                    const ourP = draftEdge.compDiagnostics.ourProfile;
                    const oppP = draftEdge.compDiagnostics.oppProfile;
                    const ourBarBg = ourMapSide === "blue" ? "bg-[#38BDF8]" : "bg-[#F43F5E]";
                    const oppBarBg = ourMapSide === "blue" ? "bg-[#F43F5E]" : "bg-[#38BDF8]";
                    // Use the unified 0–10 Five-Axis metrics when available so Comp Profile NEVER contradicts 5-Axis Comp Audit!
                    const useUnified10 = Boolean(fiveAxis && fiveAxis.axes.length > 0);
                    const scaleMax = useUnified10 ? 10 : 5;
                    const rows: Array<{ label: string; ourVal: number; oppVal: number }> = useUnified10
                      ? [
                          ...fiveAxis!.axes.map((a) => ({
                            label: a.label,
                            ourVal: a.ourScore,
                            oppVal: a.oppScore,
                          })),
                          ...(fiveAxis!.combatMatrix?.ready
                            ? [
                                {
                                  label: "Anti-Dive / Peel",
                                  ourVal: fiveAxis!.combatMatrix.ourPeel,
                                  oppVal: fiveAxis!.combatMatrix.oppPeel,
                                },
                              ]
                            : []),
                        ]
                      : [
                          { label: "Early Power", ourVal: ourP.earlyPower, oppVal: oppP.earlyPower },
                          { label: "Mid Power", ourVal: ourP.midPower, oppVal: oppP.midPower },
                          { label: "Late Scaling", ourVal: ourP.latePower, oppVal: oppP.latePower },
                          { label: "Frontline", ourVal: ourP.tankiness, oppVal: oppP.tankiness },
                          { label: "Engage", ourVal: ourP.engage, oppVal: oppP.engage },
                        ];
                    return (
                      <div className="studio-tile rounded-2xl p-4 space-y-3 text-[12px]">
                        <div className="flex items-center justify-between font-semibold">
                          <span className={`truncate max-w-[42%] ${ourSideColor}`}>{ourTeam.team_name}</span>
                          <span className="rounded bg-white/[0.05] px-1.5 py-px font-mono text-[12px] text-[#94A3B8]">
                            {useUnified10 ? "Scale 0–10" : "Scale 0–5"}
                          </span>
                          <span className={`truncate max-w-[42%] text-right ${oppSideColor}`}>{oppTeam.team_name}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-3 pb-2 border-b border-white/[0.07]">
                          {[
                            { p: ourP, name: ourTeam.team_name },
                            { p: oppP, name: oppTeam.team_name },
                          ].map((side, sIdx) => (
                            <div key={sIdx} className="space-y-1.5">
                              {side.p.adPct === 0 && side.p.apPct === 0 ? (
                                <div className="flex items-center justify-between font-mono text-[12px]">
                                  <span className="text-[#F87171]">No Carry Damage</span>
                                  <span className="text-[#64748B]">AD 0% · AP 0%</span>
                                </div>
                              ) : (
                                <div className="flex items-center justify-between font-mono text-[12px]">
                                  <span className="text-[#F5B963]">AD {side.p.adPct}%</span>
                                  <span className="text-[#A5B4FC]">AP {side.p.apPct}%</span>
                                </div>
                              )}
                              <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                                <div className="bg-[#F59E0B] transition-[width] duration-200" style={{ width: `${side.p.adPct}%` }} />
                                <div className="bg-[#818CF8] transition-[width] duration-200" style={{ width: `${side.p.apPct}%` }} />
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="space-y-2 tabular-nums">
                          {rows.map((r) => (
                            <div key={r.label} className="grid grid-cols-[36px_1fr_92px_1fr_36px] items-center gap-2">
                              <span
                                className={`font-mono text-[12px] font-semibold ${
                                  r.ourVal > r.oppVal + 0.15 ? ourSideColor : "text-[#CBD5E1]"
                                }`}
                              >
                                {r.ourVal > 0 ? r.ourVal.toFixed(1) : "—"}
                              </span>
                              <div className="flex h-2 justify-end overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={`rounded-full transition-[width] duration-200 ${ourBarBg}`}
                                  style={{ width: `${Math.min(100, (r.ourVal / scaleMax) * 100)}%` }}
                                />
                              </div>
                              <span className="text-center text-[12px] font-medium text-[#94A3B8] truncate">
                                {r.label}
                              </span>
                              <div className="flex h-2 justify-start overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={`rounded-full transition-[width] duration-200 ${oppBarBg}`}
                                  style={{ width: `${Math.min(100, (r.oppVal / scaleMax) * 100)}%` }}
                                />
                              </div>
                              <span
                                className={`text-right font-mono text-[12px] font-semibold ${
                                  r.oppVal > r.ourVal + 0.15 ? oppSideColor : "text-[#CBD5E1]"
                                }`}
                              >
                                {r.oppVal > 0 ? r.oppVal.toFixed(1) : "—"}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="border-t border-white/[0.07] pt-2.5 text-[12px] text-[#E2E8F0]">
                          {draftEdge.compDiagnostics.midJungleSynergyLabel}
                        </div>

                        {draftEdge.compDiagnostics.warnings.map((w, i) => (
                          <div key={i} className="flex items-start gap-2 text-[12px] text-[#FDA4AF]">
                            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  {oppTeam.has_2026 === false ? (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-500/[0.10] border border-amber-400/25 px-3.5 py-2 text-[12px] text-amber-200">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <span>
                        Season 15 Timers ({oppTeam.team_name} 2025 Era): 1:30 Camps · 3:30 Scuttle · 5:00 Drake · 6:00 Grubs · 20:00 Atakhan · 25:00 Baron
                      </span>
                    </div>
                  ) : (
                    <Season16TimerStrip locale={locale} />
                  )}
                  <ul className="space-y-2 text-[12.5px] text-[#CBD5E1]">
                    {liveMacro.bullets.map((b, i) => (
                      <li key={i} className="studio-tile rounded-xl px-3.5 py-2.5 leading-relaxed">
                        {b}
                      </li>
                    ))}
                  </ul>

                  {/* Draft-to-Macro Causal Linkage Callout (Real GRID deltas vs team baseline!) */}
                  {(activeOppCausalHits.jgHit || activeOppCausalHits.goldHits.length > 0) && (
                    <div className="studio-tile rounded-2xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[#7DD3FC]">
                        <span className="inline-flex items-center gap-1.5">
                          <TrendingUp className="h-3.5 w-3.5" />
                          <span>
                            {t(locale, "draft_macro_causal_title")} ({oppTeam.team_name})
                          </span>
                        </span>
                        <span className="font-mono text-[12px] text-[#94A3B8]">
                          {activeOppCausalHits.matchedBoard ? "Live locked read" : "Top causal shift"}
                        </span>
                      </div>
                      <div className="space-y-1.5 text-[12px] tabular-nums">
                        {activeOppCausalHits.jgHit && (
                          <div className="flex items-center justify-between gap-2 rounded-lg bg-black/35 px-2.5 py-1.5">
                            <span className="inline-flex items-center gap-1.5 text-white font-medium min-w-0">
                              <ChampAvatar
                                name={activeOppCausalHits.jgHit.champion}
                                ddKey={model.champions[activeOppCausalHits.jgHit.champion]?.dd_key}
                                size="xs"
                                className="!h-5 !w-5"
                              />
                              <span className="truncate">
                                {activeOppCausalHits.jgHit.champion} ({activeOppCausalHits.jgHit.games} games)
                              </span>
                            </span>
                            <span className="font-mono text-[12px] text-[#6EE7B7] shrink-0">
                              {activeOppCausalHits.jgHit.headlineDelta}
                              {activeOppCausalHits.jgHit.primaryGankLane
                                ? ` · 1st ${roleLabel(activeOppCausalHits.jgHit.primaryGankLane, locale)}`
                                : ""}
                            </span>
                          </div>
                        )}
                        {activeOppCausalHits.goldHits.map((g) => (
                          <div
                            key={g.champion}
                            className="flex items-center justify-between gap-2 rounded-lg bg-black/35 px-2.5 py-1.5"
                          >
                            <span className="inline-flex items-center gap-1.5 text-white font-medium min-w-0">
                              <ChampAvatar
                                name={g.champion}
                                ddKey={model.champions[g.champion]?.dd_key}
                                size="xs"
                                className="!h-5 !w-5"
                              />
                              <span className="truncate">
                                {g.champion} ({g.player}, {g.games} games)
                              </span>
                            </span>
                            <span
                              className={`font-mono text-[12px] font-semibold shrink-0 ${
                                g.gd14DeltaVsTeam >= 0 ? "text-[#34D399]" : "text-[#FDA4AF]"
                              }`}
                            >
                              GD@14m {g.gd14DeltaVsTeam >= 0 ? "+" : ""}
                              {g.gd14DeltaVsTeam}g vs avg
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-6 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display text-[13.5px] font-bold text-white">
                      Macro &amp; Map · {oppTeam.team_name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[12px] font-bold ${
                          oppMapSide === "blue"
                            ? "border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC]"
                            : "border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FDA4AF]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            oppMapSide === "blue" ? "bg-[#38BDF8]" : "bg-[#FB7185]"
                          }`}
                        />
                        <span>{oppSideBadgeLabel}</span>
                        {useOppSideSlice && oppSideSlice ? (
                          <span>· {oppSideSlice.summary.games} games</span>
                        ) : (
                          <span>· All-side fallback</span>
                        )}
                      </span>
                    </div>
                  </div>
                  <RiftMacroMap
                    teamName={oppTeam.team_name}
                    macro={oppTeam.macro}
                    scenarioSummary={useOppSideSlice ? oppSideSlice?.summary : undefined}
                    scenarioLabel={useOppSideSlice ? oppSideBadgeLabel : undefined}
                    perspectiveSide={oppMapSide}
                    conditionedJungler={liveMacro?.conditionedOnJungler ?? undefined}
                    overrideStartTopProb={liveMacro?.startTopProb}
                    overrideGrubRate={liveMacro?.grubsProb}
                    overrideDrakeRate={liveMacro?.drakeProb}
                    overrideSampleN={liveMacro?.junglerSampleN}
                    overridePrimaryGank={
                      liveMacro?.draftGankRead?.status === "pivots_from_hist"
                        ? liveMacro.draftGankRead.targetLane
                        : liveMacro?.primaryGankLane
                    }
                    draftShiftNote={
                      liveMacro?.draftGankRead?.status === "pivots_from_hist"
                        ? liveMacro.draftGankRead.shortLabel
                        : undefined
                    }
                    season={oppTeam.has_2026 === false ? 15 : 16}
                    locale={locale}
                    compact
                  />
                </div>
              </div>
            )}

            {lowerTab === "win" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <div className="studio-tile rounded-2xl p-5 space-y-4">
                  <SectionHeading
                    title={t(locale, "draft_edge_heading")}
                    subtitle={`Uncertainty band ${Math.round(draftEdge.probBand[0] * 100)}–${Math.round(draftEdge.probBand[1] * 100)}% · LogLoss ${winLogLoss}`}
                  />
                  <div className="space-y-2 text-[13px] tabular-nums">
                    <div className="flex items-center justify-between text-[#94A3B8]">
                      <span
                        title={`Active 5-Starter Elo (${draftEdge.pregameBreakdown.ourPlayerElo ?? draftEdge.pregameBreakdown.ourElo} vs ${draftEdge.pregameBreakdown.oppPlayerElo ?? draftEdge.pregameBreakdown.oppElo}) + WHR + SRS composite; raw Team Elo is ${draftEdge.pregameBreakdown.ourElo} vs ${draftEdge.pregameBreakdown.oppElo}`}
                      >
                        {t(locale, "pregame_elo_prior")} (
                        {draftEdge.pregameBreakdown.ourStrengthRating ?? draftEdge.pregameBreakdown.ourElo} vs{" "}
                        {draftEdge.pregameBreakdown.oppStrengthRating ?? draftEdge.pregameBreakdown.oppElo})
                      </span>
                      <span className="font-mono font-semibold text-white">
                        {formatWinPct(draftEdge.pregameBaseProb).our}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#94A3B8]">
                      <span>{t(locale, "net_draft_edge")}</span>
                      <span
                        className={`font-mono font-semibold ${
                          draftEdge.netDraftEdgePct >= 0 ? "text-[#34D399]" : "text-[#FB7185]"
                        }`}
                      >
                        <SignedPp value={draftEdge.netDraftEdgePct} />
                      </span>
                    </div>
                  </div>
                  <div className="space-y-2 pt-3 border-t border-white/[0.07] text-[12.5px] tabular-nums">
                    {(
                      [
                        ["Comp Tempo & Structure", draftEdge.factorsPct.compStructure],
                        ["Comfort & Champ Edge", draftEdge.factorsPct.comfortForm],
                        ...(Math.abs(draftEdge.factorsPct.laneGd14) >= 0.05
                          ? ([[t(locale, "factor_gd14"), draftEdge.factorsPct.laneGd14]] as const)
                          : []),
                        ...(Math.abs(draftEdge.factorsPct.duoSynergy) >= 0.05
                          ? ([["2v2 Synergy", draftEdge.factorsPct.duoSynergy]] as const)
                          : []),
                        ...(Math.abs(draftEdge.factorsPct.laneCounter) >= 0.05
                          ? ([["Lane Counters", draftEdge.factorsPct.laneCounter]] as const)
                          : []),
                        ...(Math.abs(draftEdge.factorsPct.fearlessPoolHealth) >= 0.05
                          ? ([["Fearless Depth", draftEdge.factorsPct.fearlessPoolHealth]] as const)
                          : []),
                      ] as const
                    ).map(([lbl, val]) => (
                      <div key={lbl} className="flex items-center justify-between">
                        <span className="text-[#94A3B8]">
                          {lbl === t(locale, "factor_gd14") ? (
                            <Term id="gd14" locale={locale}>{lbl}</Term>
                          ) : (
                            lbl
                          )}
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            val > 0 ? "text-[#34D399]" : val < 0 ? "text-[#FB7185]" : "text-[#64748B]"
                          }`}
                        >
                          <SignedPp value={val} />
                        </span>
                      </div>
                    ))}
                    <StructuralRiskNote draftEdge={draftEdge} ourTeam={ourTeam} oppTeam={oppTeam} tone="dark" />
                    <p className="pt-2 text-[12px] text-[#94A3B8] leading-relaxed">
                      Transparency: Pre-game win probability improves blind 2026 LogLoss over Elo+Side ({winLogLoss} vs 0.6516), while in-game execution still drives most variance. Comp Tempo &amp; Structure reflects the fitted 2026 logistic tempo weight; severe structural flaws (0 frontline, Full AD, off-role) are a hand-set Coach Rule shown as Structural Risk. They reorder suggestions but never change this Win%.
                    </p>
                  </div>
                </div>

                <div className="studio-tile rounded-2xl p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                        {resolveMatchupEra(ourTeam, oppTeam).hasFirstSelection2026
                          ? t(locale, "rofs_minimax_title")
                          : "Side & Pick Order Advisor (2025 Era · Simulated under 2026 Rules)"}
                      </div>
                      <p className="text-[12px] text-[#94A3B8]">
                        {resolveMatchupEra(ourTeam, oppTeam).hasFirstSelection2026
                          ? t(locale, "rofs_minimax_sub")
                          : "Both teams are 2025 Season 15 rosters (pre-First Selection); branch floors apply 2026 global priors to each team's historical Blue/Red splits."}
                      </p>
                    </div>
                    <div className="inline-flex rounded-xl bg-black/45 border border-white/[0.08] p-0.5 text-[12px]">
                      <button
                        type="button"
                        onClick={() => setRofsSelector("us")}
                        className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                          rofsSelector === "us" ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        We Select
                      </button>
                      <button
                        type="button"
                        onClick={() => setRofsSelector("opp")}
                        className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                          rofsSelector === "opp" ? "bg-[#F43F5E] text-white" : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        Opp Selects
                      </button>
                    </div>
                  </div>

                  <div className="font-display text-[15.5px] font-bold text-white leading-snug">
                    {rofsMinimax.summaryHeadline}
                  </div>
                  <p className="text-[12px] leading-relaxed text-[#CBD5E1]">
                    {rofsMinimax.summaryRationale}
                  </p>

                  <div className="space-y-1.5">
                    {rofsMinimax.branches.map((br) => (
                      <div
                        key={br.choiceId}
                        className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-[12px] ${
                          br.isOptimal
                            ? "border-[#10B981]/45 bg-[#10B981]/10"
                            : "border-white/[0.07] bg-black/30"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-white">
                            {br.isOptimal && (
                              <span className="rounded bg-[#10B981]/25 px-1.5 py-px font-mono text-[12px] font-bold text-[#6EE7B7]">
                                {rofsSelector === "us" ? "OPTIMAL" : "LIKELY"}
                              </span>
                            )}
                            <span className="truncate">{br.choiceLabel}</span>
                          </div>
                          <div className="text-[12px] text-[#94A3B8] truncate">
                            {br.oppCounterLabel} · {br.resultingCellLabel}
                          </div>
                        </div>
                        <div className="text-right font-mono shrink-0 tabular-nums">
                          <div className="text-[12.5px] font-bold text-[#7DD3FC]">
                            {formatWinPct(br.ourMinimaxProb).our}
                          </div>
                          <div className="text-[12px] text-[#64748B]">{br.ourEmpiricalRecord}</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/[0.07] font-mono text-[12px] text-[#94A3B8]">
                    {fsAdvice.options.map((o) => (
                      <span key={o.id} className="rounded-full bg-white/[0.05] border border-white/[0.08] px-2.5 py-0.5">
                        {o.empiricalStat}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {lowerTab === "ban" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <div className="space-y-3">
                  <SectionHeading title={t(locale, "ban_intent_heading")} />
                  {duoThreats.length > 0 && (
                    <div className="space-y-2.5">
                      {duoThreats.map((dt) => (
                        <div
                          key={`${dt.champA}-${dt.champB}`}
                          className="rounded-2xl bg-amber-500/[0.1] border border-amber-400/30 p-4 space-y-1"
                        >
                          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-amber-300">
                            <AlertTriangle className="h-4 w-4" />
                            Duo-Lock ({dt.turnWindow}): {dt.champA} + {dt.champB}
                          </div>
                          <p className="text-[12.5px] text-[#E2E8F0]">{dt.note}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {oppBanDiagnoses.length === 0 ? (
                    <div className="studio-tile rounded-2xl p-5 text-[13px] text-[#94A3B8]">
                      Lock opponent bans to diagnose Target Bans, Hot-Form denials, or empirical Setup Tells.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                      {oppBanDiagnoses.map((d, i) => (
                        <div key={`${d.champion}-${i}`} className="studio-tile rounded-2xl p-3.5 space-y-1.5">
                          <div className="flex items-center gap-2.5">
                            <ChampAvatar
                              name={d.champion}
                              ddKey={model.champions[d.champion]?.dd_key}
                              size="xs"
                              banned
                            />
                            <span className="text-[13px] font-semibold text-white">{d.headline}</span>
                          </div>
                          <p className="text-[12px] text-[#94A3B8]">{d.detail}</p>
                          {d.counterAction && (
                            <div className="text-[12px] font-medium text-[#7DD3FC]">{d.counterAction}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="studio-tile rounded-2xl p-5 space-y-3">
                  {oppRoleRes.resolvedPicks.length >= 5 ||
                  ROLES.every((r) => (oppRoleRes.openRoleProbs[r] ?? 0) < 0.05) ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-white">
                          {oppTeam.team_name} · All 5 Roles Locked
                        </span>
                        <span className="rounded-full border border-[#10B981]/35 bg-[#10B981]/12 px-2 py-0.5 font-mono text-[12px] font-bold text-[#6EE7B7]">
                          Draft Complete
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-2 font-mono text-[12px]">
                        {ROLES.map((r) => {
                          const rp = oppRoleRes.resolvedPicks.find((p) => p.primaryRole === r);
                          return (
                            <div
                              key={r}
                              className="rounded-xl px-1.5 py-2.5 text-center border border-white/[0.08] bg-white/[0.03] space-y-1"
                            >
                              <div className="text-[12px] text-[#94A3B8]">{roleLabel(r, locale)}</div>
                              <div className="truncate text-[12px] font-semibold text-white">
                                {rp?.champion ?? "—"}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-[13px] font-semibold text-white">
                        {oppTeam.team_name} · {t(locale, "unfilled_roles")}
                      </div>
                      <div className="grid grid-cols-5 gap-2 font-mono text-[12px]">
                        {ROLES.map((r) => {
                          const openP = oppRoleRes.openRoleProbs[r];
                          return (
                            <div
                              key={r}
                              className={`rounded-xl px-2 py-3 text-center border ${
                                openP >= 0.5
                                  ? "border-[#38BDF8]/35 bg-[#38BDF8]/15 text-[#7DD3FC]"
                                  : "border-white/[0.06] bg-white/[0.03] text-[#64748B]"
                              }`}
                            >
                              <div className="text-[12px]">{roleLabel(r, locale)}</div>
                              <div className="mt-1 font-broadcast text-[20px] font-bold leading-none">
                                {Math.round(openP * 100)}%
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </StageReveal>
        </div>
      )}
    </div>
  );
});
