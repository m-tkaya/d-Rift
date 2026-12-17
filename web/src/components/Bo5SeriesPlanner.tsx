"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eraser,
  Layers,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { SectionHeading } from "./TacticalPrimitives";
import { autoFillBo5Series, lintBo5Series, ROLES } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Locale,
  Role,
  TeamDossier,
  TeamIndexCard,
} from "@/lib/types";

interface Bo5SeriesPlannerProps {
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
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
  teamsList,
  ourTeam,
  oppTeam,
  onSelectOurTeam,
  onSelectOppTeam,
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

  const issues = useMemo(
    () => lintBo5Series(plans, ourTeam, oppTeam, model, locale),
    [plans, ourTeam, oppTeam, model, locale]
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

  // Compute Opponent Fearless Pool Cliff across Games 1..5
  const enemyPoolCliff = useMemo(() => {
    return ROLES.map((r) => {
      const pl = oppTeam.active_lineup[r];
      const totalComfort = pl?.pool.filter((p) => p.games >= 3).length ?? 0;
      const byGameRemaining = plans.map((_, idx) => {
        const burnedBefore = new Set<string>();
        for (let prev = 0; prev < idx; prev++) {
          for (const rr of ROLES) {
            if (plans[prev].ourPicks[rr]) burnedBefore.add(plans[prev].ourPicks[rr]!);
            if (plans[prev].oppExpected[rr]) burnedBefore.add(plans[prev].oppExpected[rr]!);
          }
        }
        return (pl?.pool ?? []).filter((p) => p.games >= 3 && !burnedBefore.has(p.champion)).length;
      });
      return {
        role: r,
        playerName: pl?.player_name ?? r.toUpperCase(),
        totalComfort,
        byGameRemaining,
      };
    });
  }, [oppTeam, plans]);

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
    const generated = autoFillBo5Series(strategy, ourTeam, oppTeam, model);
    onChangePlans(generated);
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
    onChangePlans(
      ([1, 2, 3, 4, 5] as const).map((gn) => ({
        gameNumber: gn,
        ourPicks: {},
        oppExpected: {},
        notes: "",
      }))
    );
    setEditingCell(null);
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
  };

  const handleLaunchGame = (gameNumber: number) => {
    const priorBurns: Array<{ champion: string; gameNumber: number; teamId: string }> = [];
    for (const gp of plans) {
      if (gp.gameNumber >= gameNumber) break;
      for (const r of ROLES) {
        if (gp.ourPicks[r]) {
          priorBurns.push({ champion: gp.ourPicks[r]!, gameNumber: gp.gameNumber, teamId: ourTeam.team_id });
        }
        if (gp.oppExpected[r]) {
          priorBurns.push({ champion: gp.oppExpected[r]!, gameNumber: gp.gameNumber, teamId: oppTeam.team_id });
        }
      }
    }
    const targetPlan = plans.find((gp) => gp.gameNumber === gameNumber);
    onLaunchGameInCockpit(gameNumber, priorBurns, targetPlan?.ourPicks);
  };

  const pickerCandidates = useMemo(() => {
    if (!editingCell) return [];
    const team = editingCell.side === "our" ? ourTeam : oppTeam;
    const pl = team.active_lineup[editingCell.role];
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
  }, [editingCell, ourTeam, oppTeam, model, pickerSearch, usedInGameMap]);

  return (
    <div className="space-y-6">
      {/* Editorial Header + Controls */}
      <div className="luxury-panel rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#D9B36C]">
              <Layers className="h-3.5 w-3.5" />
              <span>
                {locale === "tr"
                  ? "Hard Fearless · 50 Şampiyonluk Seri Bütçesi"
                  : "Hard Fearless · 50-Champion Series Budget"}
              </span>
            </div>
            <h1 className="mt-1 font-display text-[28px] font-semibold uppercase tracking-wide text-[#F6F5F1] leading-none">
              {t(locale, "planner_title")}
            </h1>
            <p className="mt-1.5 text-[13px] text-[#9A9AA6]">{t(locale, "planner_subtitle")}</p>
          </div>

          {/* Matchup Selectors */}
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[9.5px] uppercase tracking-wider text-[#8E8E99]">
                {t(locale, "our_team")}
              </span>
              <select
                value={ourTeam.team_id}
                onChange={(e) => onSelectOurTeam(e.target.value)}
                className="rounded-lg border border-[#D9B36C]/35 bg-[#121218] px-3 py-1.5 text-[12.5px] font-medium text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
              >
                {teamsList.map((tm) => (
                  <option key={tm.team_id} value={tm.team_id}>
                    {tm.team_name} ({tm.region})
                  </option>
                ))}
              </select>
            </label>
            <span className="mt-4 font-mono text-[11px] text-[#71717A]">vs</span>
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[9.5px] uppercase tracking-wider text-[#8E8E99]">
                {t(locale, "opponent")}
              </span>
              <select
                value={oppTeam.team_id}
                onChange={(e) => onSelectOppTeam(e.target.value)}
                className="rounded-lg border border-white/12 bg-[#121218] px-3 py-1.5 text-[12.5px] font-medium text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
              >
                {teamsList.map((tm) => (
                  <option key={tm.team_id} value={tm.team_id}>
                    {tm.team_name} ({tm.region})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Action Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleAutoFill("comfort_first")}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D9B36C]/40 bg-[#D9B36C]/12 px-3 py-1.5 text-[12px] font-medium text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t(locale, "autofill_comfort_first")}
            </button>
            <button
              type="button"
              onClick={() => handleAutoFill("save_comfort_g45")}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-[#E4E4E7] hover:border-white/25 hover:bg-white/[0.08] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#7DD3FC]" />
              {t(locale, "autofill_save_g45")}
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-transparent px-3 py-1.5 text-[12px] text-[#8E8E99] hover:border-white/20 hover:text-white cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
              {t(locale, "clear_series_plan")}
            </button>
          </div>

          <div className="flex items-center gap-3 font-mono text-[11px]">
            <button
              type="button"
              onClick={() => setShowOppRows((v) => !v)}
              className={`rounded-md border px-2.5 py-1 text-[10.5px] cursor-pointer ${
                showOppRows
                  ? "border-white/15 bg-white/[0.06] text-[#F6F5F1]"
                  : "border-white/[0.06] text-[#8E8E99]"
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
            <span className="text-[#8E8E99]">
              {t(locale, "unique_champions_budgeted")}:{" "}
              <strong className="text-[#F0D59B]">{totalUniquePlanned}/50</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Layout: 5-Game Matrix + Live Fearless Linter */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left 8 Cols: 5-Game Hard Fearless Role Matrix */}
        <div className="xl:col-span-8 space-y-5">
          <div className="luxury-panel rounded-xl p-5 overflow-x-auto">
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
              <div className="grid grid-cols-[120px_repeat(5,1fr)] gap-2 mb-2.5">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] self-end pb-1">
                  {locale === "tr" ? "Koridor / Oyuncu" : "Lane / Starter"}
                </div>
                {plans.map((gp) => (
                  <div
                    key={gp.gameNumber}
                    className="flex flex-col items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.02] px-2 py-2"
                  >
                    <span className="font-display text-[14px] font-semibold uppercase tracking-wider text-[#F6F5F1]">
                      {t(locale, "game_label")} {gp.gameNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleLaunchGame(gp.gameNumber)}
                      className="tactical-btn inline-flex items-center gap-1 rounded border border-[#D9B36C]/35 bg-[#D9B36C]/10 px-2 py-0.5 font-mono text-[9.5px] text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
                    >
                      <Play className="h-2.5 w-2.5" />
                      {locale === "tr" ? "Drafta Aktar" : "Live Draft"}
                    </button>
                  </div>
                ))}
              </div>

              {/* 5 Lane Rows */}
              <div className="space-y-2">
                {ROLES.map((r) => {
                  const ourPl = ourTeam.active_lineup[r];
                  const oppPl = oppTeam.active_lineup[r];
                  return (
                    <div
                      key={r}
                      className="grid grid-cols-[120px_repeat(5,1fr)] gap-2 items-stretch"
                    >
                      {/* Lane Label */}
                      <div className="luxury-card rounded-lg px-2.5 py-2 flex flex-col justify-center">
                        <span className="font-mono text-[9.5px] uppercase tracking-wider text-[#D9B36C]">
                          {roleLabel(r, locale)}
                        </span>
                        <span className="truncate text-[13px] font-semibold text-[#F6F5F1]">
                          {ourPl?.player_name ?? "—"}
                        </span>
                        <span className="font-mono text-[10px] text-[#71717A]">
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
                          <div key={gp.gameNumber} className="flex flex-col gap-1">
                            {/* Our Pick Slot */}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCell({ gameIdx: gi, side: "our", role: r });
                                setPickerSearch("");
                              }}
                              className={`tactical-btn flex items-center gap-2 rounded-lg border px-2 py-2 text-left cursor-pointer ${
                                isEditingOur
                                  ? "border-[#D9B36C] bg-[#D9B36C]/15"
                                  : cellIssue?.severity === "error"
                                    ? "border-[#E5485E]/70 bg-[#E5485E]/10"
                                    : cellIssue?.severity === "warning"
                                      ? "border-amber-400/50 bg-amber-500/[0.08]"
                                      : "border-white/[0.08] bg-[#121218] hover:border-[#D9B36C]/45"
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
                                    <div className="truncate text-[11.5px] font-medium text-[#F6F5F1]">
                                      {chOur}
                                    </div>
                                    {cellIssue && (
                                      <div
                                        className={`truncate font-mono text-[9px] ${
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
                                <span className="w-full text-center font-mono text-[10px] text-[#52525B]">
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
                                className={`tactical-btn flex items-center gap-1.5 rounded-md border px-2 py-1 text-left cursor-pointer ${
                                  isEditingOpp
                                    ? "border-[#38BDF8] bg-[#38BDF8]/12"
                                    : "border-white/[0.05] bg-white/[0.015] hover:border-white/15"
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
                                    <span className="truncate font-mono text-[10px] text-[#8E8E99]">
                                      vs {chOpp}
                                    </span>
                                  </>
                                ) : (
                                  <span className="truncate font-mono text-[9.5px] text-[#52525B]">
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
              <div className="mt-4 rounded-xl border border-[#D9B36C]/35 bg-[#101016] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="font-mono text-[11px] text-[#F0D59B]">
                    {editingCell.side === "our" ? ourTeam.team_name : oppTeam.team_name} ·{" "}
                    {t(locale, "game_label")} {editingCell.gameIdx + 1} · {roleLabel(editingCell.role, locale)}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                      <input
                        type="text"
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder={locale === "tr" ? "Şampiyon ara..." : "Filter champion..."}
                        className="rounded-md border border-white/12 bg-[#09090D] pl-8 pr-2.5 py-1 text-[12px] text-[#F6F5F1] focus:border-[#D9B36C] focus:outline-none"
                        autoFocus
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCellChamp(editingCell.gameIdx, editingCell.side, editingCell.role, undefined)
                      }
                      className="rounded-md border border-white/10 px-2 py-1 font-mono text-[10.5px] text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      {locale === "tr" ? "Boşalt" : "Clear"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCell(null)}
                      className="rounded-md border border-white/10 p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-[210px] overflow-y-auto pr-1">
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
                        className={`tactical-btn flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left cursor-pointer ${
                          isUsedElsewhere
                            ? "border-[#E5485E]/30 bg-[#E5485E]/[0.05] opacity-60 hover:opacity-100"
                            : "border-white/[0.08] bg-[#16161F] hover:border-[#D9B36C]/55"
                        }`}
                      >
                        <ChampAvatar
                          name={champ.name}
                          ddKey={champ.dd_key}
                          size="xs"
                          burnedGame={isUsedElsewhere ? usedGame : undefined}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-medium text-[#F6F5F1]">
                            {champ.name}
                          </div>
                          <div className="font-mono text-[9.5px] text-[#8E8E99]">
                            {poolEntry
                              ? `${poolEntry.games}g · ${Math.round(poolEntry.raw_wr * 100)}%`
                              : `${Math.round(champ.patch_presence * 100)}% meta`}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Opponent Fearless Pool Cliff Timeline */}
          <div className="luxury-panel rounded-xl p-5">
            <SectionHeading
              title={`${oppTeam.team_name} — ${t(locale, "enemy_pool_cliff_heading")}`}
              subtitle={
                locale === "tr"
                  ? "Planlanan maçlar ilerledikçe rakip oyuncuların kalan 3+ maçlık konfor şampiyonu sayısı."
                  : "Remaining unburned 3+ game comfort champions for each opposing starter as your Bo5 plan progresses."
              }
            />
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              {enemyPoolCliff.map((lane) => {
                const g5Left = lane.byGameRemaining[4] ?? 0;
                const danger = g5Left <= 1;
                return (
                  <div
                    key={lane.role}
                    className={`rounded-lg border p-3 ${
                      danger
                        ? "border-[#E5485E]/40 bg-[#E5485E]/[0.07]"
                        : "border-white/[0.07] bg-[#121218]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className="uppercase text-[#D9B36C]">{roleLabel(lane.role, locale)}</span>
                      <span className={danger ? "text-[#FB7185] font-semibold" : "text-[#8E8E99]"}>
                        G5: {g5Left} {locale === "tr" ? "açık" : "left"}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[13px] font-semibold text-[#F6F5F1]">
                      {lane.playerName}
                    </div>
                    <div className="mt-2.5 flex items-end gap-1.5 h-10">
                      {lane.byGameRemaining.map((rem, idx) => {
                        const hPct = Math.min(100, Math.max(12, (rem / Math.max(4, lane.totalComfort)) * 100));
                        return (
                          <div key={idx} className="flex-1 flex flex-col items-center gap-0.5">
                            <span className="font-mono text-[9px] text-[#A1A1AA]">{rem}</span>
                            <div className="w-full h-7 flex items-end rounded-sm bg-white/[0.04] overflow-hidden">
                              <div
                                className={`w-full rounded-sm transition-all ${
                                  rem <= 1 ? "bg-[#E5485E]" : rem <= 2 ? "bg-amber-400" : "bg-[#D9B36C]"
                                }`}
                                style={{ height: `${hPct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[8.5px] text-[#71717A]">G{idx + 1}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Role-by-Role Remaining Tier-1 Meta Champions Cliff (kkOma Fearless Rule) */}
          <div className="luxury-panel rounded-xl p-5">
            <SectionHeading
              title={t(locale, "meta_role_cliff_heading")}
              subtitle={
                locale === "tr"
                  ? "Aktif yamada ≥%14 varlığa sahip Tier-1 meta şampiyonlarının 1 → 5. maçta kalan sayısı."
                  : "Unburned active-patch Tier-1 meta champions (≥14% presence) remaining per lane from Game 1 to Game 5."
              }
            />
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono text-[10.5px] tabular-nums">
              {metaRoleCliff.map((mc) => {
                const g5Left = mc.byGameRemaining[4] ?? 0;
                const low = g5Left <= 3;
                return (
                  <div
                    key={mc.role}
                    className={`rounded-lg border p-3 ${
                      low
                        ? "border-amber-400/40 bg-amber-500/[0.07]"
                        : "border-white/[0.07] bg-[#121218]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="uppercase text-[#D9B36C]">{roleLabel(mc.role, locale)}</span>
                      <span className={low ? "text-amber-300 font-semibold" : "text-[#8E8E99]"}>
                        {g5Left}/{mc.totalMeta}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[10px] text-[#A1A1AA]">
                      {mc.byGameRemaining.map((v, i) => (
                        <span key={i} className={v <= 3 ? "text-amber-300 font-semibold" : ""}>
                          G{i + 1}:{v}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right 4 Cols: Real-Time Fearless Draft Linter */}
        <div className="xl:col-span-4 space-y-4">
          <div className="luxury-panel rounded-xl p-5">
            <SectionHeading
              title={t(locale, "linter_heading")}
              right={
                <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                  <span
                    className={`rounded px-2 py-0.5 ${
                      errorCount > 0
                        ? "bg-[#E5485E]/15 text-[#FB7185] border border-[#E5485E]/35"
                        : "bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/35"
                    }`}
                  >
                    {errorCount} {locale === "tr" ? "Hata" : "Err"}
                  </span>
                  <span className="rounded border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-amber-300">
                    {warningCount} {locale === "tr" ? "Uyarı" : "Warn"}
                  </span>
                </div>
              }
            />

            {issues.length === 0 ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/[0.07] p-3.5 text-[12.5px] text-[#A7F3D0]">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#34D399]" />
                <span>{t(locale, "linter_clean")}</span>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
                {issues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`rounded-lg border p-3 space-y-1.5 ${
                      issue.severity === "error"
                        ? "border-[#E5485E]/40 bg-[#E5485E]/[0.08]"
                        : "border-amber-400/30 bg-amber-400/[0.05]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <AlertTriangle
                          className={`h-3.5 w-3.5 shrink-0 ${
                            issue.severity === "error" ? "text-[#FB7185]" : "text-amber-300"
                          }`}
                        />
                        <span className="text-[12.5px] font-semibold text-[#F6F5F1]">{issue.title}</span>
                      </div>
                    </div>
                    <p className="text-[11.5px] leading-relaxed text-[#A1A1AA]">{issue.detail}</p>
                    {issue.suggestedSwap && issue.role && (
                      <button
                        type="button"
                        onClick={() => {
                          setCellChamp(issue.gameNumber - 1, "our", issue.role!, issue.suggestedSwap!);
                          toast.success(
                            locale === "tr"
                              ? `Maç ${issue.gameNumber} ${roleLabel(issue.role!, locale)} → ${issue.suggestedSwap} olarak güncellendi`
                              : `Swapped G${issue.gameNumber} ${issue.role!.toUpperCase()} → ${issue.suggestedSwap}`
                          );
                        }}
                        className="tactical-btn mt-1 inline-flex items-center gap-1.5 rounded-md border border-[#D9B36C]/40 bg-[#D9B36C]/12 px-2.5 py-1 font-mono text-[10.5px] font-medium text-[#F0D59B] hover:bg-[#D9B36C]/22 cursor-pointer"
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
          </div>
        </div>
      </div>
    </div>
  );
}
