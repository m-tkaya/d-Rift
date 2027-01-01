"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Flame, Lock, ShieldCheck, Trophy, X } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { advise2026FirstSelection } from "@/lib/draft-engine";
import { fmtGameShort, roleLabel, t } from "@/lib/i18n";
import { formatWinPct, solve2026RoFsMinimax } from "@/lib/pro-coach";
import { isPlanReadyEntry, poolRecordLabel } from "@/lib/player-data";
import { planAfterGame, type NextGamePlan } from "@/lib/draft/next-game-plan";
import type { SeriesFillStrategy } from "@/lib/draft/series-sim";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Empirical2026FirstSelection,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

const MODAL_ROLES: Role[] = ["top", "jungle", "mid", "bot", "support"];

interface BetweenGameModalProps {
  open: boolean;
  initialOurWon: boolean;
  gameNumber: number;
  seriesFormat?: "bo1" | "bo3" | "bo5";
  seriesScore?: { our: number; opp: number };
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicksThisGame: string[];
  oppPicksThisGame: string[];
  priorBurnedSet: Set<string>;
  /** Everything burned before this game, with game and team, so the next plan keeps the real history. */
  priorBurns: FearlessBurnRecord[];
  seriesPlans: Bo5GamePlan[];
  /** The first-screen example: says that this game was never played. */
  example?: boolean;
  /** null: the coach edited the plan by hand. */
  fillStrategy: SeriesFillStrategy | null;
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  empirical2026: Empirical2026FirstSelection;
  model: DraftModelBundle;
  locale: Locale;
  onClose: () => void;
  onConfirm: (opts: {
    ourWon: boolean;
    nextMapSide: MapSide;
    nextIsFirstPick: boolean;
    nextPlans?: Bo5GamePlan[];
  }) => void;
}

/**
 * 60-Second Between-Game Transition Modal (FR-12.6 / P1-3).
 * Marks Game k winner, previews the 10 champions entering the Hard Fearless Vault,
 * runs `advise2026FirstSelection` conditioned on the updated lockouts, and sets Game k+1 side & pick order.
 */
export function BetweenGameModal({
  open,
  initialOurWon,
  gameNumber,
  seriesFormat = "bo5",
  seriesScore = { our: 0, opp: 0 },
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  ourPicksThisGame,
  oppPicksThisGame,
  priorBurnedSet,
  priorBurns,
  seriesPlans,
  example = false,
  fillStrategy,
  ourRoleOverrides,
  oppRoleOverrides,
  empirical2026,
  model,
  locale,
  onClose,
  onConfirm,
}: BetweenGameModalProps) {
  const [ourWon, setOurWon] = useState(initialOurWon);
  const [nextMapSide, setNextMapSide] = useState<MapSide>("blue");
  const [nextIsFirstPick, setNextIsFirstPick] = useState<boolean>(true);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    setOurWon(initialOurWon);
  }, [open, initialOurWon]);

  // Updated cumulative Hard Fearless lockouts entering Game k+1
  const nextBurnedSet = useMemo(() => {
    const s = new Set<string>(priorBurnedSet);
    ourPicksThisGame.forEach((c) => s.add(c));
    oppPicksThisGame.forEach((c) => s.add(c));
    return s;
  }, [priorBurnedSet, ourPicksThisGame, oppPicksThisGame]);

  const maxGames = seriesFormat === "bo1" ? 1 : seriesFormat === "bo3" ? 3 : 5;
  const winsToClinch = seriesFormat === "bo1" ? 1 : seriesFormat === "bo3" ? 2 : 3;
  const nextGameNumber = Math.min(maxGames, gameNumber + 1);
  const projectedOurWins = seriesScore.our + (ourWon ? 1 : 0);
  const projectedOppWins = seriesScore.opp + (ourWon ? 0 : 1);
  const clinchesSeries =
    projectedOurWins >= winsToClinch ||
    projectedOppWins >= winsToClinch ||
    gameNumber >= maxGames;

  const nextPlan = useMemo<NextGamePlan | null>(() => {
    if (!open || clinchesSeries || seriesFormat === "bo1") return null;
    const burnsOf = (picks: string[], teamId: string, roles?: Partial<Record<string, Role>>) =>
      picks.map((champion) => ({ champion, gameNumber, teamId, role: roles?.[champion] }));
    return planAfterGame({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      model,
      finishedGame: gameNumber,
      burns: [
        ...priorBurns,
        ...burnsOf(ourPicksThisGame, ourTeam.team_id, ourRoleOverrides),
        ...burnsOf(oppPicksThisGame, oppTeam.team_id, oppRoleOverrides),
      ],
      plans: seriesPlans,
      strategy: fillStrategy,
      format: seriesFormat,
    });
  }, [
    open,
    clinchesSeries,
    seriesFormat,
    gameNumber,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    model,
    priorBurns,
    ourPicksThisGame,
    oppPicksThisGame,
    ourRoleOverrides,
    oppRoleOverrides,
    seriesPlans,
    fillStrategy,
  ]);

  // 60-Second Between-Game Fearless Burn Impact: spot which enemy lane just hit a pinch cliff
  // and which of our lanes needs protection entering Game k+1.
  const burnAdaptation = useMemo(() => {
    const newThisGame = new Set<string>([...ourPicksThisGame, ...oppPicksThisGame]);
    const evalLineup = (lineup: Record<Role, PlayerProfile>) => {
      const rows = MODAL_ROLES.map((r) => {
        const pl = lineup[r];
        const rawPool = pl?.pool ?? [];
        const comfort = rawPool.filter(isPlanReadyEntry);
        const remaining = [...comfort]
          .filter((p) => !nextBurnedSet.has(p.champion))
          .sort((a, b) => b.raw_wr - a.raw_wr || b.games - a.games);
        const burnedNow = comfort.filter((p) => newThisGame.has(p.champion)).map((p) => p.champion);
        return {
          role: r,
          playerName: pl?.player_name ?? r.toUpperCase(),
          totalComfort: comfort.length,
          remainingCount: remaining.length,
          topOpen: remaining.slice(0, 2).map((p) => p.champion),
          burnedNow,
        };
      });
      // Prioritize lanes with real comfort pools that either just lost comfort picks or are tightest
      // (deprioritize 0-comfort rookie/sub lanes so they never hijack the Fearless Burn alert!)
      rows.sort((a, b) => {
        const aEmpty = a.totalComfort === 0 ? 1 : 0;
        const bEmpty = b.totalComfort === 0 ? 1 : 0;
        if (aEmpty !== bEmpty) return aEmpty - bEmpty;
        return (
          a.remainingCount - b.remainingCount ||
          b.burnedNow.length - a.burnedNow.length ||
          b.totalComfort - a.totalComfort
        );
      });
      return rows[0] ?? null;
    };
    return {
      oppTightest: evalLineup(oppLineup),
      ourTightest: evalLineup(ourLineup),
    };
  }, [oppLineup, ourLineup, ourPicksThisGame, oppPicksThisGame, nextBurnedSet]);

  const nextFsAdvice = useMemo(
    () =>
      advise2026FirstSelection({
        gameNumber: nextGameNumber,
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: nextBurnedSet,
        model,
        empirical2026,
        locale,
      }),
    [nextGameNumber, ourTeam, oppTeam, ourLineup, oppLineup, nextBurnedSet, model, empirical2026, locale]
  );

  const rofsMinimax = useMemo(
    () =>
      solve2026RoFsMinimax({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: nextBurnedSet,
        gameNumber: nextGameNumber,
        selector: ourWon ? "opp" : "us",
        selection: { ourMapSide: nextMapSide, ourIsFirstPick: nextIsFirstPick },
        model,
        empirical2026,
        locale,
      }),
    [ourTeam, oppTeam, ourLineup, oppLineup, nextBurnedSet, nextGameNumber, ourWon, nextMapSide, nextIsFirstPick, model, empirical2026, locale]
  );

  // Sync smart default side/order from 2-Stage RoFS Minimax Solver whenever winner/modal changes
  useEffect(() => {
    if (!open) return;
    setNextMapSide(rofsMinimax.recommended.resultingOurSide);
    setNextIsFirstPick(rofsMinimax.recommended.resultingOurIsFp);
  }, [open, rofsMinimax.recommended.resultingOurSide, rofsMinimax.recommended.resultingOurIsFp]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const newBurnsCount = ourPicksThisGame.length + oppPicksThisGame.length;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-start sm:items-center justify-center overflow-y-auto bg-black/75 p-3 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="60-Second Between-Game Transition"
    >
      <div
        ref={dialogRef}
        className="obsidian-stage my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto w-full max-w-[600px] rounded-[26px] border border-white/15 bg-[#090E1B] p-4 sm:p-6 shadow-[0_32px_80px_-16px_rgba(0,0,0,0.96)] space-y-4 sm:space-y-5 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2.5 py-0.5 font-mono text-[12px] font-semibold text-[#7DD3FC]">
              <Flame className="h-3 w-3" />
              <span>
                {clinchesSeries
                  ? `${seriesFormat.toUpperCase()} Series Clincher · Final Score ${projectedOurWins}–${projectedOppWins}`
                  : `60s Between-Game Transition · ${seriesFormat.toUpperCase()} Game ${gameNumber}/${maxGames} → Game ${nextGameNumber}/${maxGames} (${projectedOurWins}–${projectedOppWins})`}
              </span>
            </div>
            {example && (
              <p data-testid="example-note" className="m-0 text-[12px] font-semibold text-[#FDE68A]">
                Example, not a real result: your planned Game 1, lost.
              </p>
            )}
            <h2 className="font-display text-[20px] font-bold text-white">
              {clinchesSeries
                ? `Lock Game ${gameNumber} & Finish ${seriesFormat.toUpperCase()} Series`
                : `Lock Game ${gameNumber} & Prep Game ${nextGameNumber}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-xl border border-white/10 bg-white/[0.04] p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 1. Winner Selection */}
        <div className="space-y-2">
          <div className="text-[12px] font-semibold text-[#94A3B8]">
            1. Game {gameNumber} Winner
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setOurWon(true)}
              className={`tactical-btn flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold cursor-pointer ${
                ourWon
                  ? "border-[#10B981] bg-[#10B981]/20 text-[#34D399]"
                  : "border-white/[0.09] bg-white/[0.03] text-[#94A3B8] hover:text-white"
              }`}
            >
              <Trophy className="h-4 w-4" />
              <span>{ourTeam.team_name} Won</span>
            </button>
            <button
              type="button"
              onClick={() => setOurWon(false)}
              className={`tactical-btn flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold cursor-pointer ${
                !ourWon
                  ? "border-[#F43F5E] bg-[#F43F5E]/20 text-[#FDA4AF]"
                  : "border-white/[0.09] bg-white/[0.03] text-[#94A3B8] hover:text-white"
              }`}
            >
              <Trophy className="h-4 w-4" />
              <span>{oppTeam.team_name} Won</span>
            </button>
          </div>
        </div>

        {nextPlan && (
          <div
            data-testid="next-game-plan"
            className="rounded-2xl border border-[#10B981]/30 bg-[#10B981]/[0.07] p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <h3 className="m-0 text-[14px] font-bold text-white">Your Game {nextGameNumber} plan</h3>
              <span className="text-[12px] text-[#CBD5E1]">None of the {nextBurnedSet.size} burned champions is in it</span>
            </div>
            <ol className="m-0 list-none p-0 space-y-1 text-[12px] text-[#CBD5E1]">
              {nextPlan.bans.map((b) => (
                <li key={b.champion} data-testid="next-plan-ban" className="flex items-start gap-2">
                  <ChampAvatar name={b.champion} ddKey={model.champions[b.champion]?.dd_key} size="xs" />
                  <span>
                    <strong className="text-white">Ban {b.champion}.</strong> {b.why}
                  </span>
                </li>
              ))}
            </ol>
            <ul className="m-0 grid list-none grid-cols-2 gap-1.5 p-0 sm:grid-cols-5">
              {MODAL_ROLES.map((r) => {
                const ch = nextPlan.next.ourPicks[r];
                const swap = nextPlan.replaced.find((x) => x.role === r);
                const hit = ch ? ourLineup[r]?.pool.find((p) => p.champion === ch) : undefined;
                return (
                  <li
                    key={r}
                    data-testid={`next-plan-pick-${r}`}
                    className="min-w-0 rounded-lg border border-white/[0.09] bg-black/30 px-2 py-1.5 text-[12px]"
                  >
                    <div className="flex items-center gap-1.5">
                      {ch && <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" />}
                      <strong className="break-words text-white">{ch ?? "Open"}</strong>
                    </div>
                    <div className="mt-0.5 break-words text-[#CBD5E1]">
                      <div>{ourLineup[r]?.player_name ?? roleLabel(r, locale)}</div>
                      {ch && <div>{hit ? poolRecordLabel(hit) : "No stage games"}</div>}
                    </div>
                    {swap && <div className="text-[#FDE68A]">{swap.from} burned</div>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* 2. Hard Fearless Vault Preview (10 Picks Locked) */}
        <div className="rounded-2xl border border-[#F5B963]/25 bg-[#F5B963]/[0.06] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5B963]">
              <Lock className="h-3.5 w-3.5" />
              Entering Hard Fearless Vault ({newBurnsCount} picks)
            </span>
            <span className="font-mono text-[12px] text-[#CBD5E1]">
              Total locked: {nextBurnedSet.size}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[...ourPicksThisGame, ...oppPicksThisGame].map((ch) => (
              <div
                key={ch}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black/40 border border-white/[0.08] px-2 py-1 text-[12px] text-[#E2E8F0]"
              >
                <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" burnedGame={gameNumber} />
                <span>{ch}</span>
              </div>
            ))}
          </div>
          {!clinchesSeries && (burnAdaptation.oppTightest || burnAdaptation.ourTightest) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-white/[0.08] text-[12px]">
              {burnAdaptation.oppTightest && (
                <div className="rounded-xl border border-[#F43F5E]/25 bg-[#F43F5E]/[0.07] px-3 py-2 space-y-0.5">
                  <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#FDA4AF]">
                    Game {nextGameNumber} Pinch Target ({oppTeam.team_name})
                  </div>
                  <div className="font-semibold text-white">
                    {burnAdaptation.oppTightest.playerName} ({roleLabel(burnAdaptation.oppTightest.role, locale)}):{" "}
                    <span className="font-mono text-[#FDA4AF]">
                      {burnAdaptation.oppTightest.remainingCount} comfort left
                    </span>
                  </div>
                  <div className="text-[12px] text-[#CBD5E1]">
                    {burnAdaptation.oppTightest.burnedNow.length > 0
                      ? `Burned in G${gameNumber} (both teams): ${burnAdaptation.oppTightest.burnedNow.join(", ")} · `
                      : ""}
                    {burnAdaptation.oppTightest.topOpen.length > 0
                      ? `Ban/deny next: ${burnAdaptation.oppTightest.topOpen.join(", ")}`
                      : "0 comfort picks (3+ games) left"}
                  </div>
                </div>
              )}
              {burnAdaptation.ourTightest && (
                <div className="rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.07] px-3 py-2 space-y-0.5">
                  <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#7DD3FC]">
                    Game {nextGameNumber} Pool Watch ({ourTeam.team_name})
                  </div>
                  <div className="font-semibold text-white">
                    {burnAdaptation.ourTightest.playerName} ({roleLabel(burnAdaptation.ourTightest.role, locale)}):{" "}
                    <span className="font-mono text-[#7DD3FC]">
                      {burnAdaptation.ourTightest.remainingCount} comfort left
                    </span>
                  </div>
                  <div className="text-[12px] text-[#CBD5E1]">
                    {burnAdaptation.ourTightest.burnedNow.length > 0
                      ? `Burned in G${gameNumber} (both teams): ${burnAdaptation.ourTightest.burnedNow.join(", ")} · `
                      : ""}
                    {burnAdaptation.ourTightest.topOpen.length > 0
                      ? `Protect next: ${burnAdaptation.ourTightest.topOpen.join(", ")}`
                      : "Prepare pocket / flex pivot"}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Series Clincher Summary OR 2026 RoFS 2-Stage Minimax Solver for Game k+1 */}
        {clinchesSeries ? (
          <div className="rounded-2xl border border-[#10B981]/35 bg-[#10B981]/[0.1] p-4 space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#6EE7B7]">
              <Trophy className="h-4 w-4" />
              <span>
                {seriesFormat.toUpperCase()} Series Clinched · Final Score {projectedOurWins}–{projectedOppWins}
              </span>
            </div>
            <p className="text-[12.5px] text-[#D1FAE5] leading-relaxed">
              <strong className="text-white">
                {ourWon ? ourTeam.team_name : oppTeam.team_name} wins the {seriesFormat.toUpperCase()} series ({projectedOurWins}–{projectedOppWins}).
              </strong>{" "}
              Confirming locks Game {gameNumber}&apos;s draft ({nextBurnedSet.size} total Hard Fearless picks across the series) into your{" "}
              {seriesFormat.toUpperCase()} planner and marks the series complete.
            </p>
          </div>
        ) : (
        <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#38BDF8]/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#7DD3FC]">
              <ShieldCheck className="h-4 w-4" />
              {t(locale, "rofs_minimax_title")} · {fmtGameShort(nextGameNumber, locale)}
            </span>
            <span className="text-[12px] text-[#CBD5E1]">
              {!ourWon
                ? "You hold First Selection (post-loss)"
                : "Opponent holds First Selection"}
            </span>
          </div>

          <div className="text-[14px] font-bold text-white leading-snug">
            {rofsMinimax.summaryHeadline}
          </div>
          <p className="text-[12px] text-[#CBD5E1] leading-relaxed">
            {rofsMinimax.summaryRationale}
            {nextFsAdvice.empiricalSummary.pinchedEnemyNote
              ? ` · ${nextFsAdvice.empiricalSummary.pinchedEnemyNote}.`
              : ""}
          </p>

          {/* Clickable 2-Stage Minimax Branches (Click any row to apply its resulting Side + Order!) */}
          <div className="space-y-1.5">
            {rofsMinimax.branches.slice(0, 3).map((br) => {
              const isSelectedBranch =
                nextMapSide === br.resultingOurSide && nextIsFirstPick === br.resultingOurIsFp;
              return (
                <button
                  key={br.choiceId}
                  type="button"
                  onClick={() => {
                    setNextMapSide(br.resultingOurSide);
                    setNextIsFirstPick(br.resultingOurIsFp);
                  }}
                  className={`tactical-btn flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left cursor-pointer ${
                    isSelectedBranch
                      ? "border-[#38BDF8] bg-[#38BDF8]/18"
                      : "border-white/[0.09] bg-black/35 hover:border-white/25"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-white">
                      {br.isOptimal && (
                        <span className="shrink-0 rounded bg-[#10B981]/25 px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#6EE7B7]">
                          OPTIMAL
                        </span>
                      )}
                      <span className="truncate">{br.choiceLabel}</span>
                    </div>
                    <div className="text-[12px] text-[#94A3B8] truncate">
                      {br.oppCounterLabel} · {br.resultingCellLabel}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <div className="text-[13px] font-bold text-[#7DD3FC]">
                      {formatWinPct(br.ourMinimaxProb).our}
                    </div>
                    <div className="text-[12px] text-[#94A3B8]">{t(locale, "rofs_minimax_floor")}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.1]">
            <span className="text-[12px] font-medium text-[#94A3B8]">
              Game {nextGameNumber} Setup:
            </span>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl bg-black/45 p-0.5 border border-white/[0.09] text-[12px]">
                <button
                  type="button"
                  onClick={() => setNextMapSide("blue")}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    nextMapSide === "blue" ? "bg-[#38BDF8] text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  Blue Side
                </button>
                <button
                  type="button"
                  onClick={() => setNextMapSide("red")}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    nextMapSide === "red" ? "bg-[#F43F5E] text-white" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  Red Side
                </button>
              </div>

              <div className="inline-flex rounded-xl bg-black/45 p-0.5 border border-white/[0.09] text-[12px]">
                <button
                  type="button"
                  onClick={() => setNextIsFirstPick(true)}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    nextIsFirstPick ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  1st Pick
                </button>
                <button
                  type="button"
                  onClick={() => setNextIsFirstPick(false)}
                  className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                    !nextIsFirstPick ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  2nd Pick
                </button>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="tactical-btn rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-[12.5px] font-medium text-[#CBD5E1] hover:bg-white/[0.1] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm({ ourWon, nextMapSide, nextIsFirstPick, nextPlans: nextPlan?.plans })}
            className="tactical-btn inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2 text-[13px] font-bold text-[#05070B] shadow-[0_8px_24px_-6px_rgba(56,189,248,0.5)] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4 text-[#0284C7]" />
            <span>
              {clinchesSeries
                ? `Lock Game ${gameNumber} & Finish ${seriesFormat.toUpperCase()} (${projectedOurWins}–${projectedOppWins})`
                : `Lock Game ${gameNumber} & Start Game ${nextGameNumber}`}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
