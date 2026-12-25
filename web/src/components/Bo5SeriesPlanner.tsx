"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Download,
  Eraser,
  Flame,
  Layers,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { SectionHeading, StageReveal, TeamCrest } from "./TacticalPrimitives";
import { computeFearlessRoleCliff } from "@/lib/brief-engine";
import { autoFillBo5Series, lintBo5Series, ROLES } from "@/lib/draft-engine";
import { fmtWL, roleLabel, t } from "@/lib/i18n";
import {
  computeAllRolePinchSummary,
  computeCoordinatedCompPackages,
  downloadCsvFile,
  formatRolePinchDirective,
  formatBo5SeriesPlanCsv,
  summarizeBo5GameComps,
} from "@/lib/pro-coach";
import { trGenitive } from "@/lib/tr-grammar";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Locale,
  PlayerProfile,
  Role,
  TeamDossier,
  TeamIndexCard,
} from "@/lib/types";

interface Bo5SeriesPlannerProps {
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  plans: Bo5GamePlan[];
  onChangePlans: (next: Bo5GamePlan[]) => void;
  model: DraftModelBundle;
  locale: Locale;
  onLaunchGameInCockpit: (
    gameNumber: number,
    priorBurnedChamps: Array<{ champion: string; gameNumber: number; teamId: string }>,
    plannedOurPicks?: Partial<Record<Role, string>>
  ) => void;
}

/**
 * Bo5 Hard Fearless Series Blueprint & Fearless Draft Linter (V2 Killer Feature!).
 * Coaches budget unique champions across Games 1-5 per lane, spot Hard Fearless duplicates
 * & enemy Phase-1 ban risks with 1-click swaps, inspect Opponent Pool Cliff, and jump into Game k live!
 */
export function Bo5SeriesPlanner({
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  plans,
  onChangePlans,
  model,
  locale,
  onLaunchGameInCockpit,
}: Bo5SeriesPlannerProps) {
  const [editingCell, setEditingCell] = useState<{
    gameIdx: number;
    side: "our" | "opp";
    role: Role;
  } | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const [showOppRows, setShowOppRows] = useState(true);
  const [pinchSide, setPinchSide] = useState<"opp" | "our">("opp");
  const [pinchGame, setPinchGame] = useState<number>(4);
  const [pinchRole, setPinchRole] = useState<Role | null>(null);
  const [pinchBanCount, setPinchBanCount] = useState<number>(3);
  const [activeFillStrategy, setActiveFillStrategy] = useState<
    "comfort_first" | "save_comfort_g45" | null
  >("comfort_first");
  const isTr = locale === "tr";

  const activeOurLineup = ourLineup ?? ourTeam.active_lineup;
  const activeOppLineup = oppLineup ?? oppTeam.active_lineup;

  useEffect(() => {
    setPinchRole(null);
    setEditingCell(null);
    setActiveFillStrategy("comfort_first");
  }, [ourTeam.team_id, oppTeam.team_id]);

  const gameComps = useMemo(
    () => summarizeBo5GameComps({ plans, model, locale }),
    [plans, model, locale]
  );

  const pinchSummaryByRole = useMemo(
    () =>
      computeAllRolePinchSummary({
        team: pinchSide === "opp" ? oppTeam : ourTeam,
        lineup: pinchSide === "opp" ? activeOppLineup : activeOurLineup,
        plans,
        gameNumber: pinchGame,
        banCount: pinchBanCount,
        model,
        locale,
      }),
    [
      pinchSide,
      oppTeam,
      ourTeam,
      activeOppLineup,
      activeOurLineup,
      plans,
      pinchGame,
      pinchBanCount,
      model,
      locale,
    ]
  );

  const activePinchRole: Role = useMemo(() => {
    if (pinchRole) return pinchRole;
    const rank = { broken: 0, strained: 1, safe: 2 };
    return [...ROLES].sort((a, b) => {
      const ra = pinchSummaryByRole[a];
      const rb = pinchSummaryByRole[b];
      if (rank[ra.severity] !== rank[rb.severity]) return rank[ra.severity] - rank[rb.severity];
      return ra.survivingComfort.length - rb.survivingComfort.length;
    })[0];
  }, [pinchRole, pinchSummaryByRole]);

  const activePinch = pinchSummaryByRole[activePinchRole];

  const issues = useMemo(
    () => lintBo5Series(plans, ourTeam, oppTeam, model, locale, activeOurLineup),
    [plans, ourTeam, oppTeam, model, locale, activeOurLineup]
  );

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  // Track where every champion is currently budgeted across Games 1..5
  const usedInGameMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const gp of plans) {
      for (const r of ROLES) {
        if (gp.ourPicks[r] && !m.has(gp.ourPicks[r]!)) m.set(gp.ourPicks[r]!, gp.gameNumber);
        if (gp.oppExpected[r] && !m.has(gp.oppExpected[r]!)) m.set(gp.oppExpected[r]!, gp.gameNumber);
      }
    }
    return m;
  }, [plans]);

  const totalUniquePlanned = usedInGameMap.size;

  const seriesSummary = useMemo(() => {
    let filledOur = 0;
    let filledOpp = 0;
    for (const gp of plans) {
      for (const r of ROLES) {
        if (gp.ourPicks[r]) filledOur++;
        if (gp.oppExpected[r]) filledOpp++;
      }
    }
    const balancedGames = gameComps.filter((gc) => gc.pickCount === 5 && gc.isBalanced).length;
    const ourCliff = computeFearlessRoleCliff(activeOurLineup, plans);
    const ourShallowest = [...ourCliff].sort(
      (a, b) => a.totalComfort - b.totalComfort || (a.byGameRemaining[4] ?? 0) - (b.byGameRemaining[4] ?? 0)
    )[0];
    return {
      filledOur,
      filledOpp,
      balancedGames,
      ourShallowest,
    };
  }, [plans, gameComps, activeOurLineup]);

  // Compute Opponent & Our Fearless Pool Cliffs via shared brief-engine source of truth
  const enemyPoolCliff = useMemo(
    () => computeFearlessRoleCliff(activeOppLineup, plans),
    [activeOppLineup, plans]
  );

  const fearlessHeadlineCallout = useMemo(() => {
    const tightestOpp = [...enemyPoolCliff].sort((a, b) => {
      if (a.totalComfort !== b.totalComfort) return a.totalComfort - b.totalComfort;
      return (a.byGameRemaining[3] ?? 0) - (b.byGameRemaining[3] ?? 0);
    })[0];
    if (!tightestOpp) return null;
    const hitGame = tightestOpp.cliffGame ?? ((tightestOpp.byGameRemaining[3] ?? 9) <= 3 ? 4 : 5);
    const ourSameRolePl = activeOurLineup[tightestOpp.role];
    const ourAnchor = [...(ourSameRolePl?.pool ?? [])]
      .filter((p) => p.games >= 3)
      .sort((a, b) => b.raw_wr - a.raw_wr || b.games - a.games)[0];
    const g1OurPick = plans[0]?.ourPicks?.[tightestOpp.role];
    const g4OurPick = plans[3]?.ourPicks?.[tightestOpp.role];
    const g5OurPick = plans[4]?.ourPicks?.[tightestOpp.role];
    const ourComfortSet = new Set(
      (ourSameRolePl?.pool ?? []).filter((p) => p.games >= 3).map((p) => p.champion)
    );
    const reservedLateComfort =
      (g5OurPick && ourComfortSet.has(g5OurPick) && g5OurPick !== g1OurPick ? g5OurPick : null) ??
      (g4OurPick && ourComfortSet.has(g4OurPick) && g4OurPick !== g1OurPick ? g4OurPick : null) ??
      (activeFillStrategy === "save_comfort_g45" ? g5OurPick ?? g4OurPick ?? null : null);
    const savedInG45 = Boolean(
      activeFillStrategy === "save_comfort_g45" ||
        (reservedLateComfort && (!g1OurPick || !ourComfortSet.has(g1OurPick)))
    );
    const saveChamp = savedInG45
      ? reservedLateComfort ?? ourAnchor?.champion ?? g1OurPick
      : ourAnchor?.champion ?? g1OurPick;
    return {
      oppPlayer: tightestOpp.playerName,
      role: tightestOpp.role,
      totalComfort: tightestOpp.totalComfort,
      remG4: tightestOpp.byGameRemaining[3] ?? tightestOpp.totalComfort,
      hitGame,
      ourPlayer: ourSameRolePl?.player_name ?? roleLabel(tightestOpp.role, locale),
      saveChamp,
      savedInG45,
    };
  }, [enemyPoolCliff, activeOurLineup, plans, activeFillStrategy, locale]);

  const fearlessDirectivePinchByRole = useMemo(() => {
    if (pinchSide === "opp" && pinchGame === 4 && pinchBanCount === 3) {
      return pinchSummaryByRole;
    }
    return computeAllRolePinchSummary({
      team: oppTeam,
      lineup: activeOppLineup,
      plans,
      gameNumber: 4,
      banCount: 3,
      model,
      locale,
    });
  }, [
    pinchSide,
    pinchGame,
    pinchBanCount,
    pinchSummaryByRole,
    oppTeam,
    activeOppLineup,
    plans,
    model,
    locale,
  ]);

  // Role-by-Role Remaining Tier-1 Meta Champions Cliff (`kkOma` Fearless rule: Games 1 -> 5)
  const metaRoleCliff = useMemo(() => {
    return ROLES.map((r) => {
      const tier1RoleChamps = Object.values(model.champions)
        .filter((c) => c.patch_presence >= 0.14 && (c.role_probs[r] ?? 0) >= 0.25)
        .map((c) => c.name);
      const totalMeta = tier1RoleChamps.length;
      const byGameRemaining = plans.map((_, idx) => {
        const burnedBefore = new Set<string>();
        for (let prev = 0; prev < idx; prev++) {
          for (const rr of ROLES) {
            if (plans[prev].ourPicks[rr]) burnedBefore.add(plans[prev].ourPicks[rr]!);
            if (plans[prev].oppExpected[rr]) burnedBefore.add(plans[prev].oppExpected[rr]!);
          }
        }
        return tier1RoleChamps.filter((cn) => !burnedBefore.has(cn)).length;
      });
      return { role: r, totalMeta, byGameRemaining };
    });
  }, [model.champions, plans]);

  const handleAutoFill = (strategy: "comfort_first" | "save_comfort_g45") => {
    const generated = autoFillBo5Series(
      strategy,
      ourTeam,
      oppTeam,
      model,
      activeOurLineup,
      activeOppLineup
    );
    onChangePlans(generated);
    setActiveFillStrategy(strategy);
    toast.success(
      strategy === "comfort_first"
        ? locale === "tr"
          ? "Bo5 planı konfor öncelikli dolduruldu (0 çakışma)"
          : "Bo5 blueprint filled: Comfort First (0 Fearless conflicts)"
        : locale === "tr"
          ? "Konfor havuzu Maç 4–5 için korundu (0 çakışma)"
          : "Bo5 blueprint filled: Comfort reserved for Games 4–5"
    );
  };

  const handleClear = () => {
    const prevPlans = plans.map((gp) => ({
      ...gp,
      ourPicks: { ...gp.ourPicks },
      oppExpected: { ...gp.oppExpected },
    }));
    const hadAny = prevPlans.some(
      (gp) => Object.keys(gp.ourPicks).length > 0 || Object.keys(gp.oppExpected).length > 0
    );
    onChangePlans(
      ([1, 2, 3, 4, 5] as const).map((gn) => ({
        gameNumber: gn,
        ourPicks: {},
        oppExpected: {},
        notes: "",
      }))
    );
    setEditingCell(null);
    setActiveFillStrategy(null);
    if (hadAny) {
      toast.info(
        locale === "tr" ? "5 maçlık Bo5 planı temizlendi" : "5-game Bo5 blueprint cleared",
        {
          id: "bo5-clear",
          duration: 7000,
          action: {
            label: t(locale, "undo_btn"),
            onClick: () => onChangePlans(prevPlans),
          },
        }
      );
    }
  };

  const setCellChamp = (gameIdx: number, side: "our" | "opp", role: Role, champ: string | undefined) => {
    const next = plans.map((gp, i) => {
      if (i !== gameIdx) return gp;
      const updated = {
        ...gp,
        ourPicks: { ...gp.ourPicks },
        oppExpected: { ...gp.oppExpected },
      };
      if (side === "our") {
        if (champ) updated.ourPicks[role] = champ;
        else delete updated.ourPicks[role];
      } else {
        if (champ) updated.oppExpected[role] = champ;
        else delete updated.oppExpected[role];
      }
      return updated;
    });
    onChangePlans(next);
    setEditingCell(null);
    setPickerSearch("");
    toast.success(
      champ
        ? locale === "tr"
          ? `Maç ${gameIdx + 1} ${roleLabel(role, locale)} → ${champ} atandı`
          : `Game ${gameIdx + 1} ${roleLabel(role, locale)} → ${champ} assigned`
        : locale === "tr"
          ? `Maç ${gameIdx + 1} ${roleLabel(role, locale)} temizlendi`
          : `Game ${gameIdx + 1} ${roleLabel(role, locale)} cleared`,
      { id: "bo5-cell-update", duration: 1500 }
    );
  };

  const applyPackageToGame = (gameIdx: number, changes: Partial<Record<Role, string>>, title: string) => {
    const prevPlans = plans.map((gp) => ({
      ...gp,
      ourPicks: { ...gp.ourPicks },
      oppExpected: { ...gp.oppExpected },
    }));
    const next = plans.map((gp, i) => {
      if (i !== gameIdx) return gp;
      const updatedOur = { ...gp.ourPicks };
      for (const [r, ch] of Object.entries(changes) as Array<[Role, string]>) {
        if (ch) updatedOur[r] = ch;
      }
      return { ...gp, ourPicks: updatedOur };
    });
    onChangePlans(next);
    toast.success(
      locale === "tr"
        ? `Maç ${gameIdx + 1} güncellendi: ${title}`
        : `Game ${gameIdx + 1} updated: ${title}`,
      {
        id: "bo5-pkg-apply",
        duration: 6000,
        action: {
          label: t(locale, "undo_btn"),
          onClick: () => onChangePlans(prevPlans),
        },
      }
    );
  };

  // Multi-lane coordinated 2-4 slot comp packages for the first game with issues (or Game 3 default)
  const targetPackageGameIdx = useMemo(() => {
    const firstIssue = issues.find((it) => it.gameNumber >= 1 && it.gameNumber <= 5);
    if (firstIssue) return firstIssue.gameNumber - 1;
    const firstWarnIdx = gameComps.findIndex((gc) => gc.warnings.length > 0);
    return firstWarnIdx >= 0 ? firstWarnIdx : 2;
  }, [issues, gameComps]);

  const bo5CoordinatedPackages = useMemo(() => {
    const gp = plans[targetPackageGameIdx];
    if (!gp) return [];
    const burnedElsewhere = new Set<string>();
    plans.forEach((other, idx) => {
      if (idx === targetPackageGameIdx) {
        for (const ch of Object.values(other.oppExpected)) {
          if (ch) burnedElsewhere.add(ch);
        }
        return;
      }
      for (const ch of Object.values(other.ourPicks)) if (ch) burnedElsewhere.add(ch);
      for (const ch of Object.values(other.oppExpected)) if (ch) burnedElsewhere.add(ch);
    });
    return computeCoordinatedCompPackages({
      currentPicks: gp.ourPicks,
      oppPicks: Object.values(gp.oppExpected).filter((x): x is string => Boolean(x)),
      ourLineup: activeOurLineup,
      unavailable: burnedElsewhere,
      model,
      locale,
    });
  }, [plans, targetPackageGameIdx, activeOurLineup, model, locale]);

  const handleLaunchGame = (gameNumber: number) => {
    const priorBurns: Array<{ champion: string; gameNumber: number; teamId: string }> = [];
    const seenBurn = new Set<string>();
    for (const gp of plans) {
      if (gp.gameNumber >= gameNumber) break;
      for (const r of ROLES) {
        const ourCh = gp.ourPicks[r];
        if (ourCh && !seenBurn.has(ourCh)) {
          seenBurn.add(ourCh);
          priorBurns.push({ champion: ourCh, gameNumber: gp.gameNumber, teamId: ourTeam.team_id });
        }
        const oppCh = gp.oppExpected[r];
        if (oppCh && !seenBurn.has(oppCh)) {
          seenBurn.add(oppCh);
          priorBurns.push({ champion: oppCh, gameNumber: gp.gameNumber, teamId: oppTeam.team_id });
        }
      }
    }
    const targetPlan = plans.find((gp) => gp.gameNumber === gameNumber);
    onLaunchGameInCockpit(gameNumber, priorBurns, targetPlan?.ourPicks);
  };

  const pickerCandidates = useMemo(() => {
    if (!editingCell) return [];
    const pl = (editingCell.side === "our" ? activeOurLineup : activeOppLineup)[editingCell.role];
    const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
    const q = pickerSearch.trim().toLowerCase();

    return Object.values(model.champions)
      .filter((c) => {
        if (q) return c.name.toLowerCase().includes(q);
        return poolMap.has(c.name) || (c.role_probs[editingCell.role] ?? 0) >= 0.18;
      })
      .sort((a, b) => {
        const pa = poolMap.get(a.name)?.games ?? 0;
        const pb = poolMap.get(b.name)?.games ?? 0;
        if (pa !== pb) return pb - pa;
        return b.patch_presence - a.patch_presence;
      })
      .slice(0, 24)
      .map((c) => ({
        champ: c,
        poolEntry: poolMap.get(c.name),
        usedGame: usedInGameMap.get(c.name),
      }));
  }, [editingCell, activeOurLineup, activeOppLineup, model, pickerSearch, usedInGameMap]);

  return (
    <div className="space-y-7">
      {/* Dramatic Obsidian Blueprint Stage Header */}
      <div className="obsidian-stage relative overflow-hidden rounded-2xl p-5 sm:p-7 space-y-5">
        <div className="relative z-10 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="font-broadcast text-[36px] sm:text-[44px] font-extrabold uppercase tracking-[-0.015em] text-white leading-none">
              {t(locale, "planner_title")}
            </h1>
            <p className="mt-2 text-[13.5px] text-[#94A3B8]">{t(locale, "planner_subtitle")}</p>
          </div>

          <div className="bento-glass inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-[13px]">
            <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
            <span className="font-semibold text-[#7DD3FC]">{ourTeam.team_name}</span>
            <span className="text-[#64748B]">vs</span>
            <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
            <span className="font-semibold text-[#FDA4AF]">{oppTeam.team_name}</span>
          </div>
        </div>

        {/* Plain-Language Fearless Cliff & Save-for-G4-5 Strategic Banner (P1-2) */}
        {fearlessHeadlineCallout && (
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#A78BFA]/30 bg-[#A78BFA]/[0.09] px-4 py-3">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <Flame className="h-4 w-4 shrink-0 text-[#C4B5FD] mt-0.5" />
              <div className="min-w-0">
                <p className="text-[13px] text-[#F1F5F9] leading-snug">
                  {locale === "tr" ? (
                    <>
                      <strong className="text-white">
                        {trGenitive(fearlessHeadlineCallout.oppPlayer)} ({roleLabel(fearlessHeadlineCallout.role, locale)})
                      </strong>{" "}
                      konfor havuzu Maç {fearlessHeadlineCallout.hitGame}
                      {fearlessHeadlineCallout.hitGame === 1 || fearlessHeadlineCallout.hitGame === 2 ? "'de" : "'te"}{" "}
                      daralıyor ({fearlessHeadlineCallout.totalComfort} konfor → Maç 4&apos;te{" "}
                      {fearlessHeadlineCallout.remG4} açık).
                      {fearlessHeadlineCallout.saveChamp && (
                        <>
                          {" "}
                          {fearlessHeadlineCallout.savedInG45 ? (
                            <>
                              <strong className="text-[#6EE7B7]">{fearlessHeadlineCallout.saveChamp}</strong> kartı Maç 4–5 için korunmuş durumda.
                            </>
                          ) : (
                            <>
                              <strong className="text-[#C4B5FD]">{fearlessHeadlineCallout.saveChamp}</strong> kartını Maç 1&apos;de harcama, Maç 4–5&apos;e sakla.
                            </>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <strong className="text-white">
                        {fearlessHeadlineCallout.oppPlayer}&apos;s ({roleLabel(fearlessHeadlineCallout.role, locale)})
                      </strong>{" "}
                      comfort pool thins by Game {fearlessHeadlineCallout.hitGame} (
                      {fearlessHeadlineCallout.totalComfort} comfort picks → {fearlessHeadlineCallout.remG4} left by Game 4).
                      {fearlessHeadlineCallout.saveChamp && (
                        <>
                          {" "}
                          {fearlessHeadlineCallout.savedInG45 ? (
                            <>
                              <strong className="text-[#6EE7B7]">{fearlessHeadlineCallout.saveChamp}</strong> is already reserved for Games 4–5.
                            </>
                          ) : (
                            <>
                              Don&apos;t burn{" "}
                              <strong className="text-[#C4B5FD]">{fearlessHeadlineCallout.saveChamp}</strong> in Game 1 — save it for Games 4–5.
                            </>
                          )}
                        </>
                      )}
                    </>
                  )}
                </p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-[#C4B5FD]">
                  {formatRolePinchDirective(
                    fearlessDirectivePinchByRole[fearlessHeadlineCallout.role],
                    locale
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleAutoFill("save_comfort_g45")}
              className={`tactical-btn w-full sm:w-auto text-center shrink-0 rounded-xl border px-3.5 py-2 sm:py-1.5 text-[12px] font-semibold cursor-pointer ${
                fearlessHeadlineCallout.savedInG45
                  ? "border-[#10B981]/45 bg-[#10B981]/20 text-[#6EE7B7] hover:bg-[#10B981]/30"
                  : "border-[#C4B5FD]/40 bg-[#A78BFA]/20 text-white hover:bg-[#A78BFA]/35"
              }`}
            >
              {fearlessHeadlineCallout.savedInG45
                ? locale === "tr"
                  ? "M4–5 İçin Korundu ✓"
                  : "Saved for G4–5 ✓"
                : locale === "tr"
                  ? "M4–5 İçin Sakla Uygula"
                  : "Apply Save for G4–5"}
            </button>
          </div>
        )}

        {/* Clean Action & Live Status Ribbon */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.09] pt-5">
          <div data-tour="plan-autofill" className="scroll-mt-24 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              aria-pressed={activeFillStrategy === "comfort_first"}
              onClick={() => handleAutoFill("comfort_first")}
              className={`tactical-btn inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-[13px] cursor-pointer ${
                activeFillStrategy === "comfort_first"
                  ? "bg-white font-bold text-[#05070B] shadow-[0_8px_28px_-6px_rgba(56,189,248,0.5)] hover:bg-[#F1F5F9]"
                  : "bento-glass font-semibold text-white hover:bg-white/[0.14]"
              }`}
            >
              <Sparkles
                className={`h-4 w-4 ${
                  activeFillStrategy === "comfort_first" ? "text-[#0284C7]" : "text-[#38BDF8]"
                }`}
              />
              {t(locale, "autofill_comfort_first")}
            </button>
            <button
              type="button"
              aria-pressed={activeFillStrategy === "save_comfort_g45"}
              onClick={() => handleAutoFill("save_comfort_g45")}
              className={`tactical-btn inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-[13px] cursor-pointer ${
                activeFillStrategy === "save_comfort_g45"
                  ? "bg-white font-bold text-[#05070B] shadow-[0_8px_28px_-6px_rgba(167,139,250,0.5)] hover:bg-[#F1F5F9]"
                  : "bento-glass font-semibold text-white hover:bg-white/[0.14]"
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  activeFillStrategy === "save_comfort_g45" ? "text-[#7C3AED]" : "text-[#38BDF8]"
                }`}
              />
              {t(locale, "autofill_save_g45")}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-2xl border border-white/[0.1] bg-white/[0.04] px-4 py-2.5 text-[12.5px] font-medium text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
              {t(locale, "clear_series_plan")}
            </button>
            <button
              type="button"
              onClick={() => {
                const csv = formatBo5SeriesPlanCsv({
                  ourTeam,
                  oppTeam,
                  ourLineup: activeOurLineup,
                  oppLineup: activeOppLineup,
                  plans,
                  model,
                  locale,
                });
                const slug = `${ourTeam.team_name}-vs-${oppTeam.team_name}`
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-|-$/g, "");
                downloadCsvFile(csv, `d-rift-bo5-${slug}.csv`);
                toast.success(
                  isTr
                    ? "5 maçlık Bo5 Seri Planı Excel/CSV olarak indirildi."
                    : "5-game Bo5 Series Plan exported to CSV (Excel-ready).",
                  { id: "bo5-csv", duration: 2200 }
                );
              }}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-2xl border border-white/[0.1] bg-white/[0.04] px-4 py-2.5 text-[12.5px] font-medium text-[#E2E8F0] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{t(locale, "export_csv_btn")}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono text-[11.5px]">
            <button
              type="button"
              onClick={() => setShowOppRows((v) => !v)}
              className={`tactical-btn rounded-full border px-3.5 py-1.5 text-[11.5px] font-medium cursor-pointer ${
                showOppRows
                  ? "border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC]"
                  : "border-white/[0.1] bg-white/[0.04] text-[#94A3B8] hover:text-white"
              }`}
            >
              {showOppRows
                ? locale === "tr"
                  ? "Rakip Tahminlerini Gizle"
                  : "Hide Opp Expected"
                : locale === "tr"
                  ? "Rakip Tahminlerini Göster"
                  : "Show Opp Expected"}
            </button>
            <span className="bento-glass rounded-full px-3.5 py-1.5 text-[#CBD5E1]">
              {t(locale, "unique_champions_budgeted")}:{" "}
              <strong className="text-[#38BDF8] font-bold">{totalUniquePlanned}/50</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Bento Layout: 5-Game Matrix + Live Fearless Linter */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 8 Cols: 5-Game Hard Fearless Role Matrix */}
        <div className="xl:col-span-8 space-y-6">
          <div className="bento-card rounded-[28px] p-6 overflow-x-auto">
            <SectionHeading
              title={`${ourTeam.team_name} — ${locale === "tr" ? "5 Maçlık Şampiyon Bütçesi" : "5-Game Lane Budget"}`}
              subtitle={
                locale === "tr"
                  ? "Herhangi bir hücreye tıklayıp şampiyon seçin; Maç k'yi doğrudan Canlı Draftta açın."
                  : "Click any cell to assign or swap a champion, or jump straight into Game k with prior games auto-burned."
              }
            />

            <div className="min-w-[680px]">
              {/* Column Headers (Game 1..5) */}
              <div className="grid grid-cols-[126px_repeat(5,1fr)] gap-2.5 mb-3">
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#64748B] self-end pb-1">
                  {locale === "tr" ? "Koridor / Oyuncu" : "Lane / Starter"}
                </div>
                {plans.map((gp, gi) => {
                  const gc = gameComps[gi];
                  return (
                    <div
                      key={gp.gameNumber}
                      className="studio-tile flex flex-col items-center gap-1.5 rounded-2xl px-2.5 py-2.5"
                    >
                      <span className="font-broadcast text-[18px] font-bold uppercase tracking-wide text-white leading-none">
                        {t(locale, "game_label")} {gp.gameNumber}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleLaunchGame(gp.gameNumber)}
                        className="tactical-btn inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/55 bg-[#38BDF8]/22 px-3 py-1 text-[10.5px] font-bold text-white hover:bg-[#38BDF8] hover:text-[#05070B] cursor-pointer"
                      >
                        <Play className="h-2.5 w-2.5 fill-current" />
                        <span>{isTr ? "Canlı Draftta Aç →" : "Open Live Draft →"}</span>
                      </button>
                      {gc && gc.ready && (
                        <div className="flex flex-wrap items-center justify-center gap-1 pt-0.5">
                          <span
                            title={gc.fullLabel}
                            className="rounded-md border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#E2E8F0]"
                          >
                            {gc.shortLabel}
                          </span>
                          {gc.warnings.length > 0 ? (
                            <span
                              title={gc.warnings.map((w) => w.label).join(" · ")}
                              className="inline-flex items-center gap-0.5 rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-200"
                            >
                              <ShieldAlert className="h-2.5 w-2.5 shrink-0" />
                              <span>
                                {gc.warnings[0].label}
                                {gc.warnings.length > 1 ? ` +${gc.warnings.length - 1}` : ""}
                              </span>
                            </span>
                          ) : (
                            <span
                              title={isTr ? "Ön saf, başlatma ve hasar dengeli" : "Frontline, engage & damage balanced"}
                              className="rounded-md border border-[#10B981]/35 bg-[#10B981]/14 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#6EE7B7]"
                            >
                              {isTr ? "Dengeli" : "Balanced"}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 5 Lane Rows */}
              <div className="space-y-2.5">
                {ROLES.map((r) => {
                  const ourPl = activeOurLineup[r];
                  const oppPl = activeOppLineup[r];
                  return (
                    <div
                      key={r}
                      className="grid grid-cols-[126px_repeat(5,1fr)] gap-2.5 items-stretch"
                    >
                      {/* Lane Label */}
                      <div className="studio-tile rounded-2xl px-3 py-2.5 flex flex-col justify-center">
                        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                          {roleLabel(r, locale)}
                        </span>
                        <span className="truncate text-[13.5px] font-bold text-white">
                          {ourPl?.player_name ?? "—"}
                        </span>
                        <span className="font-mono text-[10.5px] text-[#64748B]">
                          {ourPl?.comfort_count_ge3 ?? 0} {locale === "tr" ? "konfor" : "comfort"}
                        </span>
                      </div>

                      {/* Game 1..5 Cells */}
                      {plans.map((gp, gi) => {
                        const chOur = gp.ourPicks[r];
                        const chOpp = gp.oppExpected[r];
                        const cellIssue = issues.find(
                          (is) => is.gameNumber === gp.gameNumber && is.role === r && is.champion === chOur
                        );
                        const isEditingOur =
                          editingCell?.gameIdx === gi &&
                          editingCell.side === "our" &&
                          editingCell.role === r;
                        const isEditingOpp =
                          editingCell?.gameIdx === gi &&
                          editingCell.side === "opp" &&
                          editingCell.role === r;

                        return (
                          <div key={gp.gameNumber} className="flex flex-col gap-1.5">
                            {/* Our Pick Slot */}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCell({ gameIdx: gi, side: "our", role: r });
                                setPickerSearch("");
                              }}
                              className={`tactical-btn flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left cursor-pointer ${
                                isEditingOur
                                  ? "border-[#38BDF8] bg-[#38BDF8]/18 shadow-[0_0_20px_-6px_rgba(56,189,248,0.6)]"
                                  : cellIssue?.severity === "error"
                                    ? "border-[#F43F5E]/70 bg-[#F43F5E]/14"
                                    : cellIssue?.severity === "warning"
                                      ? "border-amber-400/55 bg-amber-500/[0.1]"
                                      : "border-white/[0.09] bg-white/[0.04] hover:border-[#38BDF8]/45 hover:bg-white/[0.08]"
                              }`}
                            >
                              {chOur ? (
                                <>
                                  <ChampAvatar
                                    name={chOur}
                                    ddKey={model.champions[chOur]?.dd_key}
                                    size="xs"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-[12px] font-semibold text-white">
                                      {chOur}
                                    </div>
                                    {cellIssue && (
                                      <div
                                        className={`truncate font-mono text-[9.5px] font-semibold ${
                                          cellIssue.severity === "error" ? "text-[#FB7185]" : "text-amber-300"
                                        }`}
                                      >
                                        {cellIssue.severity === "error"
                                          ? locale === "tr"
                                            ? "Çakışma!"
                                            : "Conflict!"
                                          : locale === "tr"
                                            ? "Ban riski"
                                            : "Ban risk"}
                                      </div>
                                    )}
                                  </div>
                                </>
                              ) : (
                                <span className="w-full text-center font-mono text-[10.5px] text-[#64748B]">
                                  + {roleLabel(r, locale)}
                                </span>
                              )}
                            </button>

                            {/* Optional Opponent Expected Pick Slot */}
                            {showOppRows && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCell({ gameIdx: gi, side: "opp", role: r });
                                  setPickerSearch("");
                                }}
                                className={`tactical-btn flex items-center gap-1.5 rounded-xl border px-2 py-1 text-left cursor-pointer ${
                                  isEditingOpp
                                    ? "border-[#F43F5E] bg-[#F43F5E]/15"
                                    : "border-white/[0.06] bg-white/[0.02] hover:border-white/20"
                                }`}
                              >
                                {chOpp ? (
                                  <>
                                    <ChampAvatar
                                      name={chOpp}
                                      ddKey={model.champions[chOpp]?.dd_key}
                                      size="xs"
                                      className="!w-4 !h-4"
                                    />
                                    <span className="truncate font-mono text-[10px] text-[#94A3B8]">
                                      vs {chOpp}
                                    </span>
                                  </>
                                ) : (
                                  <span className="truncate font-mono text-[9.5px] text-[#64748B]">
                                    vs {oppPl?.player_name ?? "Opp"}
                                  </span>
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Inline Champion Picker Drawer when a Cell is Selected */}
            {editingCell && (
              <StageReveal
                transitionKey={`${editingCell.gameIdx}-${editingCell.side}-${editingCell.role}`}
                className="mt-5 rounded-2xl border border-[#38BDF8]/45 bg-[#080E1B] p-4 shadow-[0_12px_36px_-12px_rgba(56,189,248,0.45)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="font-mono text-[11.5px] font-semibold text-[#7DD3FC]">
                    {editingCell.side === "our" ? ourTeam.team_name : oppTeam.team_name} ·{" "}
                    {t(locale, "game_label")} {editingCell.gameIdx + 1} · {roleLabel(editingCell.role, locale)}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
                      <input
                        type="text"
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder={locale === "tr" ? "Şampiyon ara..." : "Filter champion..."}
                        className="rounded-full border border-white/12 bg-black/45 pl-8 pr-3 py-1 text-[12px] text-white focus:border-[#38BDF8] focus:outline-none"
                        autoFocus
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCellChamp(editingCell.gameIdx, editingCell.side, editingCell.role, undefined)
                      }
                      className="rounded-full border border-white/12 px-3 py-1 font-mono text-[10.5px] text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      {locale === "tr" ? "Boşalt" : "Clear"}
                    </button>
                    <button
                      type="button"
                      aria-label={locale === "tr" ? "Kapat" : "Close"}
                      onClick={() => setEditingCell(null)}
                      className="rounded-full border border-white/12 p-1 text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="drawer-scroll grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-[210px] overflow-y-auto pr-1">
                  {pickerCandidates.map(({ champ, poolEntry, usedGame }) => {
                    const isUsedElsewhere =
                      usedGame !== undefined && usedGame !== editingCell.gameIdx + 1;
                    return (
                      <button
                        key={champ.name}
                        type="button"
                        onClick={() =>
                          setCellChamp(editingCell.gameIdx, editingCell.side, editingCell.role, champ.name)
                        }
                        className={`tactical-btn flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left cursor-pointer ${
                          isUsedElsewhere
                            ? "border-[#F43F5E]/35 bg-[#F43F5E]/[0.07] opacity-60 hover:opacity-100"
                            : "border-white/[0.09] bg-white/[0.04] hover:border-[#38BDF8]/55 hover:bg-white/[0.09]"
                        }`}
                      >
                        <ChampAvatar
                          name={champ.name}
                          ddKey={champ.dd_key}
                          size="xs"
                          burnedGame={isUsedElsewhere ? usedGame : undefined}
                          locale={locale}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-semibold text-white">
                            {champ.name}
                          </div>
                          <div className="font-mono text-[9.5px] text-[#94A3B8]">
                            {poolEntry
                              ? `${poolEntry.games}g · ${Math.round(poolEntry.raw_wr * 100)}%`
                              : `${Math.round(champ.patch_presence * 100)}% meta`}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </StageReveal>
            )}
          </div>

          {/* Interactive 3-Ban Role Pinch Stress Test (V7.1 Phase 2) */}
          <div className="bento-card rounded-[28px] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Ban className="h-4 w-4 text-[#FB7185]" />
                  <h2 className="font-display text-[17px] font-bold text-white">
                    {t(locale, "pinch_test_title")}
                  </h2>
                </div>
                <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
                  {isTr
                    ? `Önceki Fearless yanıklarından sonra bir koridora ${pinchBanCount} hedef ban atıldığında kimin konfor havuzunun kuruduğunu test et.`
                    : `Simulate spending ${pinchBanCount} target bans on a lane after prior Fearless burns — spot which starter runs out of comfort picks.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Target Side Toggle */}
                <div
                  role="group"
                  aria-label={isTr ? "Stres testi hedef tarafı" : "Pinch stress-test target side"}
                  className="inline-flex rounded-full border border-white/[0.1] bg-black/40 p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    aria-pressed={pinchSide === "opp"}
                    onClick={() => {
                      setPinchSide("opp");
                      setPinchRole(null);
                    }}
                    className={`rounded-full px-2.5 py-1 font-semibold cursor-pointer ${
                      pinchSide === "opp"
                        ? "bg-[#F43F5E]/25 text-[#FECDD3]"
                        : "text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    {t(locale, "pinch_side_opp")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={pinchSide === "our"}
                    onClick={() => {
                      setPinchSide("our");
                      setPinchRole(null);
                    }}
                    className={`rounded-full px-2.5 py-1 font-semibold cursor-pointer ${
                      pinchSide === "our"
                        ? "bg-[#38BDF8]/25 text-[#E0F2FE]"
                        : "text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    {t(locale, "pinch_side_our")}
                  </button>
                </div>

                {/* Game Selector (G1..G5) */}
                <div
                  role="group"
                  aria-label={isTr ? "Stres testi maç seçimi" : "Stress-test game number"}
                  className="inline-flex rounded-full border border-white/[0.1] bg-black/40 p-0.5 font-mono text-[10.5px]"
                >
                  {[1, 2, 3, 4, 5].map((gn) => {
                    const active = pinchGame === gn;
                    return (
                      <button
                        key={`pg-${gn}`}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPinchGame(gn)}
                        className={`rounded-full px-2 py-0.5 font-semibold cursor-pointer ${
                          active ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        {isTr ? `Maç ${gn}` : `Game ${gn}`}
                      </button>
                    );
                  })}
                </div>

                {/* Ban Count Selector (2 / 3 / 4) */}
                <div
                  role="group"
                  aria-label={isTr ? "Simüle hedef ban sayısı" : "Simulated target ban count"}
                  className="inline-flex rounded-full border border-white/[0.1] bg-black/40 p-0.5 font-mono text-[10.5px]"
                >
                  {[2, 3, 4].map((bc) => {
                    const active = pinchBanCount === bc;
                    return (
                      <button
                        key={`pbc-${bc}`}
                        type="button"
                        aria-pressed={active}
                        aria-label={isTr ? `${bc} hedef ban` : `${bc} target bans`}
                        onClick={() => setPinchBanCount(bc)}
                        className={`rounded-full px-2 py-0.5 font-semibold cursor-pointer ${
                          active ? "bg-[#F43F5E] text-white" : "text-[#94A3B8] hover:text-white"
                        }`}
                      >
                        {bc}B
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 5-Lane Vulnerability Strip */}
            <div
              role="group"
              aria-label={isTr ? "Koridor bazlı sıkıştırma dayanıklılığı" : "Lane-by-lane pinch vulnerability"}
              className="grid grid-cols-2 sm:grid-cols-5 gap-2"
            >
              {ROLES.map((r) => {
                const res = pinchSummaryByRole[r];
                const selected = activePinchRole === r;
                const sevCls =
                  res.severity === "broken"
                    ? "text-[#FB7185]"
                    : res.severity === "strained"
                      ? "text-amber-300"
                      : "text-[#34D399]";
                const dotCls =
                  res.severity === "broken"
                    ? "bg-[#F43F5E]"
                    : res.severity === "strained"
                      ? "bg-amber-400"
                      : "bg-[#10B981]";
                return (
                  <button
                    key={`pinch-role-${r}`}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setPinchRole(r)}
                    className={`tactical-btn rounded-2xl border px-3 py-2 text-left cursor-pointer ${
                      selected
                        ? "border-[#38BDF8]/65 bg-[#38BDF8]/12"
                        : "border-white/[0.08] bg-white/[0.025] hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                      <span className="font-bold text-[#94A3B8]">{roleLabel(r, locale)}</span>
                      <span className="inline-flex items-center gap-1">
                        <span className={`h-2 w-2 rounded-full ${dotCls}`} aria-hidden="true" />
                        <span className={`font-bold ${sevCls}`}>
                          {res.survivingComfort.length}
                        </span>
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[12.5px] font-bold text-white">
                      {res.playerName}
                    </div>
                    <div className="text-[10px] text-[#94A3B8]">
                      {res.severity === "broken"
                        ? isTr
                          ? "Havuz kırılır"
                          : "Pool breaks"
                        : res.severity === "strained"
                          ? isTr
                            ? "Son 1 konfor"
                            : "1 comfort left"
                          : isTr
                            ? "Dayanıklı"
                            : "Survives"}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Lane Stress-Test Breakdown */}
            <div
              className={`rounded-2xl border p-4 space-y-3 ${
                activePinch.severity === "broken"
                  ? "border-[#F43F5E]/40 bg-[#F43F5E]/[0.07]"
                  : activePinch.severity === "strained"
                    ? "border-amber-400/35 bg-amber-500/[0.06]"
                    : "border-[#10B981]/30 bg-[#10B981]/[0.05]"
              }`}
            >
              <p className="text-[12.5px] font-medium text-white leading-snug">
                {activePinch.verdictLine}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11.5px]">
                {/* Col 1: Burned in Prior Games */}
                <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
                    {pinchGame === 1
                      ? isTr
                        ? "Önceki Yanıklar (M1 — Yok)"
                        : "Prior Burns (G1 — None)"
                      : pinchGame === 2
                        ? isTr
                          ? `Önceki Yanıklar (M1) (${activePinch.burnedPrior.length})`
                          : `Prior Burns (G1) (${activePinch.burnedPrior.length})`
                        : isTr
                          ? `Önceki Yanıklar (M1–M${pinchGame - 1}) (${activePinch.burnedPrior.length})`
                          : `Prior Burns (G1–G${pinchGame - 1}) (${activePinch.burnedPrior.length})`}
                  </div>
                  {activePinch.burnedPrior.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activePinch.burnedPrior.map((ch) => (
                        <span
                          key={ch}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F5B963]/30 bg-[#F5B963]/10 px-2 py-0.5 text-[11px] text-[#FDE68A]"
                        >
                          <ChampAvatar
                            name={ch}
                            ddKey={model.champions[ch]?.dd_key}
                            size="xs"
                            className="!h-4 !w-4"
                          />
                          <span>{ch}</span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[#64748B]">
                      {isTr ? "Önceki maçlarda havuzundan yanık yok." : "No pool champions burned yet."}
                    </div>
                  )}
                </div>

                {/* Col 2: Simulated Target Bans */}
                <div className="rounded-xl border border-[#F43F5E]/25 bg-black/35 p-3 space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#FDA4AF]">
                    {isTr
                      ? `Simüle ${activePinch.simulatedBans.length} Hedef Ban`
                      : `Simulated ${activePinch.simulatedBans.length} Target Bans`}
                  </div>
                  {activePinch.simulatedBans.length > 0 ? (
                    <div className="space-y-1.5">
                      {activePinch.simulatedBans.map((b) => (
                        <div
                          key={b.champion}
                          className="flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <ChampAvatar
                              name={b.champion}
                              ddKey={model.champions[b.champion]?.dd_key}
                              size="xs"
                              banned
                              className="!h-5 !w-5"
                            />
                            <span className="truncate font-semibold text-white line-through decoration-[#F43F5E]/70">
                              {b.champion}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] text-[#94A3B8] shrink-0 tabular-nums">
                            {fmtWL(b.wins, b.games - b.wins, locale)} (
                            {isTr ? `%${b.wrPct}` : `${b.wrPct}%`})
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[#64748B]">
                      {isTr ? "Banlanacak açık şampiyon yok." : "No open pool champions left to ban."}
                    </div>
                  )}
                </div>

                {/* Col 3: Surviving Comfort & Fallbacks */}
                <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#6EE7B7]">
                    {isTr ? "Kalan Konfor (≥3m)" : "Surviving Comfort (≥3g)"} (
                    {activePinch.survivingComfort.length})
                  </div>
                  {activePinch.survivingComfort.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activePinch.survivingComfort.slice(0, 6).map((c) => (
                        <span
                          key={c.champion}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#10B981]/30 bg-[#10B981]/12 px-2 py-0.5 text-[11px] font-medium text-[#D1FAE5]"
                        >
                          <ChampAvatar
                            name={c.champion}
                            ddKey={model.champions[c.champion]?.dd_key}
                            size="xs"
                            className="!h-4 !w-4"
                          />
                          <span>{c.champion}</span>
                        </span>
                      ))}
                      {activePinch.survivingComfort.length > 6 && (
                        <span className="inline-flex items-center rounded-lg border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#94A3B8]">
                          +{activePinch.survivingComfort.length - 6}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="font-semibold text-[#FDA4AF]">
                      {activePinch.survivingFallback.length > 0
                        ? isTr
                          ? "0 konfor kaldı — 1–2 maçlık yedeklere düşüyor!"
                          : "0 comfort left — forced onto 1–2g fallbacks!"
                        : isTr
                          ? "0 konfor ve 0 yedek kaldı — tamamen havuz dışı!"
                          : "0 comfort & 0 fallbacks left — forced completely off-pool!"}
                    </div>
                  )}
                  {activePinch.survivingFallback.length > 0 && (
                    <div className="pt-1 border-t border-white/[0.06] text-[10.5px] text-[#94A3B8]">
                      <span>{isTr ? "Yedekler (1–2m): " : "Fallbacks (1–2g): "}</span>
                      <span className="text-[#CBD5E1]">
                        {activePinch.survivingFallback
                          .slice(0, 4)
                          .map((f) => f.champion)
                          .join(", ")}
                        {activePinch.survivingFallback.length > 4
                          ? ` +${activePinch.survivingFallback.length - 4}`
                          : ""}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Opponent Fearless Pool Cliff Timeline */}
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={`${oppTeam.team_name} — ${t(locale, "enemy_pool_cliff_heading")}`}
              subtitle={
                locale === "tr"
                  ? "Planlanan maçlar ilerledikçe rakip oyuncuların kalan 3+ maçlık konfor şampiyonu sayısı."
                  : "Remaining unburned 3+ game comfort champions for each opposing starter as your Bo5 plan progresses."
              }
            />
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              {enemyPoolCliff.map((lane) => {
                const g5Left = lane.byGameRemaining[4] ?? 0;
                const danger = g5Left <= 1;
                return (
                  <div
                    key={lane.role}
                    className={`rounded-2xl border p-3.5 ${
                      danger
                        ? "border-[#F43F5E]/45 bg-[#F43F5E]/[0.09]"
                        : "border-white/[0.08] bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className="uppercase font-semibold text-[#38BDF8]">{roleLabel(lane.role, locale)}</span>
                      <span className={danger ? "text-[#FB7185] font-semibold" : "text-[#94A3B8]"}>
                        {locale === "tr" ? `M5: ${g5Left} açık` : `G5: ${g5Left} left`}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[13.5px] font-bold text-white">
                      {lane.playerName}
                    </div>
                    <div className="mt-3 pt-1 flex items-end gap-1.5 h-[66px]">
                      {lane.byGameRemaining.map((rem, idx) => {
                        const hPct = Math.min(100, Math.max(14, (rem / Math.max(4, lane.totalComfort)) * 100));
                        return (
                          <div key={idx} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                            <span
                              className={`font-mono text-[9.5px] leading-none tabular-nums ${
                                rem <= 1 ? "text-[#FB7185] font-semibold" : "text-[#CBD5E1]"
                              }`}
                            >
                              {rem}
                            </span>
                            <div className="w-full h-8 flex items-end rounded-sm bg-white/[0.06] overflow-hidden">
                              <div
                                className={`w-full rounded-sm transition-[height,background-color] duration-200 ${
                                  rem <= 1 ? "bg-[#F43F5E]" : rem <= 2 ? "bg-amber-400" : "bg-[#38BDF8]"
                                }`}
                                style={{ height: `${hPct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[8.5px] leading-none text-[#64748B]">
                              {locale === "tr" ? `M${idx + 1}` : `G${idx + 1}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Role-by-Role Remaining Tier-1 Meta Champions Cliff */}
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={t(locale, "meta_role_cliff_heading")}
              subtitle={
                locale === "tr"
                  ? "Aktif yamada ≥%14 varlığa sahip Tier-1 meta şampiyonlarının 1 → 5. maçta kalan sayısı."
                  : "Unburned active-patch Tier-1 meta champions (≥14% presence) remaining per lane from Game 1 to Game 5."
              }
            />
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono text-[10.5px] tabular-nums">
              {metaRoleCliff.map((mc) => {
                const g5Left = mc.byGameRemaining[4] ?? 0;
                const low = g5Left <= 3;
                return (
                  <div
                    key={mc.role}
                    className={`rounded-2xl border p-3.5 min-w-0 ${
                      low
                        ? "border-amber-400/45 bg-amber-500/[0.09]"
                        : "border-white/[0.08] bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="uppercase font-semibold text-[#38BDF8]">{roleLabel(mc.role, locale)}</span>
                      <span className={low ? "text-amber-300 font-semibold" : "text-[#94A3B8]"}>
                        {g5Left}/{mc.totalMeta}
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-5 gap-1 text-center">
                      {mc.byGameRemaining.map((v, i) => (
                        <div
                          key={i}
                          className={`rounded-lg py-1 px-0.5 ${
                            v <= 3
                              ? "bg-amber-400/18 text-amber-200 font-semibold"
                              : "bg-white/[0.05] text-[#E2E8F0]"
                          }`}
                        >
                          <div className="text-[8px] leading-none text-[#64748B]">
                            {locale === "tr" ? `M${i + 1}` : `G${i + 1}`}
                          </div>
                          <div className="mt-1 text-[10.5px] leading-none">{v}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right 4 Cols: Sticky Real-Time Fearless Draft Linter + Compact Series Summary */}
        <div className="xl:col-span-4 xl:sticky xl:top-20 xl:self-start space-y-4">
          <div className="bento-card rounded-[28px] p-6">
            <SectionHeading
              title={t(locale, "linter_heading")}
              right={
                <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-semibold ${
                      errorCount > 0
                        ? "bg-[#F43F5E]/18 text-[#FDA4AF] border border-[#F43F5E]/35"
                        : "bg-[#10B981]/18 text-[#34D399] border border-[#10B981]/35"
                    }`}
                  >
                    {errorCount} {locale === "tr" ? "Hata" : "Err"}
                  </span>
                  <span className="rounded-full border border-amber-400/35 bg-amber-400/12 px-2.5 py-0.5 font-semibold text-amber-300">
                    {warningCount} {locale === "tr" ? "Uyarı" : "Warn"}
                  </span>
                </div>
              }
            />

            {issues.length === 0 ? (
              <div className="flex items-start gap-2.5 rounded-2xl border border-[#10B981]/35 bg-[#10B981]/[0.09] p-4 text-[13px] text-[#A7F3D0]">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#34D399]" />
                <span>{t(locale, "linter_clean")}</span>
              </div>
            ) : (
              <div className="drawer-scroll space-y-3 max-h-[580px] overflow-y-auto pr-1">
                {issues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`rounded-2xl border p-4 space-y-2 ${
                      issue.severity === "error"
                        ? "border-[#F43F5E]/40 bg-[#F43F5E]/[0.09]"
                        : "border-amber-400/35 bg-amber-400/[0.06]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertTriangle
                          className={`h-4 w-4 shrink-0 ${
                            issue.severity === "error" ? "text-[#FB7185]" : "text-amber-300"
                          }`}
                        />
                        <span className="text-[13px] font-semibold text-white">{issue.title}</span>
                      </div>
                    </div>
                    <p className="text-[12px] leading-relaxed text-[#CBD5E1]">{issue.detail}</p>
                    {issue.suggestedSwap && issue.role && (
                      <button
                        type="button"
                        onClick={() => {
                          setCellChamp(issue.gameNumber - 1, "our", issue.role!, issue.suggestedSwap!);
                          toast.success(
                            locale === "tr"
                              ? `Maç ${issue.gameNumber} ${roleLabel(issue.role!, locale)} → ${issue.suggestedSwap} olarak güncellendi`
                              : `Swapped Game ${issue.gameNumber} ${issue.role!.toUpperCase()} → ${issue.suggestedSwap}`
                          );
                        }}
                        className="tactical-btn mt-1 inline-flex items-center gap-2 rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-3 py-1 font-mono text-[11px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/28 cursor-pointer"
                      >
                        <ChampAvatar
                          name={issue.suggestedSwap}
                          ddKey={model.champions[issue.suggestedSwap]?.dd_key}
                          size="xs"
                          className="!w-4 !h-4"
                        />
                        <span>
                          {t(locale, "swap_safe_alt")}: {issue.suggestedSwap}
                        </span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Multi-Lane Coordinated Comp Packages (2–4 Slot Atomic Pivots) */}
            {bo5CoordinatedPackages.length > 0 && (
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[#C4B5FD]">
                    <Sparkles className="h-3.5 w-3.5 text-[#A78BFA]" />
                    <span>
                      {isTr
                        ? `Maç ${targetPackageGameIdx + 1} Çoklu-Slot Paketleri (2–4 Rol)`
                        : `Game ${targetPackageGameIdx + 1} Multi-Lane Packages (2–4 Slots)`}
                    </span>
                  </span>
                </div>
                <div className="space-y-2">
                  {bo5CoordinatedPackages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className="rounded-2xl border border-[#A78BFA]/30 bg-[#A78BFA]/[0.06] p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[12px] font-bold text-white leading-snug">
                          {pkg.title}
                        </span>
                        <span className="shrink-0 rounded bg-[#A78BFA]/20 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#EDE9FE]">
                          {pkg.slotCount}-Slot
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug text-[#CBD5E1]">{pkg.rationale}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {(Object.entries(pkg.changes) as Array<[Role, string]>).map(([r, ch]) => (
                            <span
                              key={`${pkg.id}-${r}`}
                              className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-white"
                            >
                              <span className="text-[#7DD3FC] uppercase">{roleLabel(r, locale)}</span>
                              <span>→ {ch}</span>
                            </span>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            applyPackageToGame(targetPackageGameIdx, pkg.changes, pkg.title)
                          }
                          className="tactical-btn inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10.5px] font-bold text-[#05070B] hover:bg-[#EDE9FE] cursor-pointer"
                        >
                          <span>{isTr ? "Paketi Uygula" : "Apply Package"}</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Compact Series Readiness Summary Card (Eliminates right-column dead space) */}
          <div className="bento-card rounded-[28px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="font-display text-[15px] font-bold text-white">
                  {locale === "tr" ? "Seri Özeti" : "Series Summary"}
                </h3>
              </div>
              <span className="rounded-full bg-white/[0.06] border border-white/[0.09] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#7DD3FC] tabular-nums">
                {totalUniquePlanned}/50
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[12px] tabular-nums">
              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10.5px] text-[#94A3B8]">
                  {locale === "tr" ? "Planlanan Slot" : "Planned Slots"}
                </div>
                <div className="mt-1 font-broadcast text-[22px] font-bold text-white leading-none">
                  {seriesSummary.filledOur}/25
                </div>
                <div className="mt-1 text-[10.5px] text-[#64748B]">
                  {locale === "tr"
                    ? `Rakip: ${seriesSummary.filledOpp}/25`
                    : `Opp: ${seriesSummary.filledOpp}/25`}
                </div>
              </div>

              <div className="studio-tile rounded-xl p-3">
                <div className="text-[10.5px] text-[#94A3B8]">
                  {isTr ? "Dengeli Maç" : "Balanced Comps"}
                </div>
                <div className="mt-1 font-broadcast text-[22px] font-bold text-[#34D399] leading-none">
                  {seriesSummary.balancedGames}/5
                </div>
                <div className="mt-1 text-[10.5px] text-[#64748B]">
                  {isTr ? "Ön saf · Başlatma · AD/AP" : "Front · Engage · AD/AP"}
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5 text-[12px]">
              {seriesSummary.ourShallowest && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">
                    {locale === "tr" ? "En dar rolümüz" : "Our tightest pool"}
                  </span>
                  <span className="font-semibold text-white truncate">
                    {seriesSummary.ourShallowest.playerName} ({roleLabel(seriesSummary.ourShallowest.role, locale)}) ·{" "}
                    <span className="font-mono text-[#7DD3FC]">{seriesSummary.ourShallowest.totalComfort}</span>
                  </span>
                </div>
              )}
              {fearlessHeadlineCallout && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A3B8]">
                    {locale === "tr" ? "Rakibin en dar rolü" : "Opp tightest pool"}
                  </span>
                  <span className="font-semibold text-[#FDA4AF] truncate">
                    {fearlessHeadlineCallout.oppPlayer} ({roleLabel(fearlessHeadlineCallout.role, locale)}) ·{" "}
                    <span className="font-mono">{fearlessHeadlineCallout.totalComfort}</span>
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleLaunchGame(1)}
              className="tactical-btn flex w-full items-center justify-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-[13px] font-bold text-[#05070B] shadow-[0_8px_24px_-8px_rgba(56,189,248,0.45)] hover:bg-[#F1F5F9] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current text-[#0284C7]" />
              <span>
                {locale === "tr" ? "Maç 1 Canlı Draftı Başlat" : "Launch Game 1 Live Draft"}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
