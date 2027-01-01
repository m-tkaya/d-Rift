"use client";

import { rankNameMatches } from "@/lib/search-engine";
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { auditProDraftReplay } from "@/lib/draft-engine";
import { t } from "@/lib/i18n";
import {
  buildOfficialVodUrl,
  legalYourCallChampions,
  recordYourCall,
  scoreYourCalls,
  type YourCallAnswers,
} from "@/lib/pro-coach";
import type { DraftModelBundle, Locale, ShowcaseSeries, TeamDossier } from "@/lib/types";

export interface ProofReplayProps {
  model: DraftModelBundle;
  showcaseSeries: ShowcaseSeries[];
  teamCache: Record<string, TeamDossier>;
  onFetchTeam: (teamId: string) => Promise<TeamDossier | null>;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number, openAudit?: boolean) => void;
  locale: Locale;
}

function YourCallPicker({
  teamName,
  isBan,
  champions,
  model,
  onAnswer,
}: {
  teamName: string;
  isBan: boolean;
  champions: string[];
  model: DraftModelBundle;
  onAnswer: (guess: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase().replace(/[^a-z]/g, "");
  const matches = needle ? rankNameMatches(champions, needle) : champions;
  return (
    <div
      data-testid="your-call-picker"
      className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="your-call-search" className="text-[13px] font-semibold text-white">
          What does {teamName} {isBan ? "ban" : "pick"} here?
        </label>
        <div className="flex items-center gap-2">
          <span className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              id="your-call-search"
              type="text"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && needle && matches[0]) onAnswer(matches[0]);
              }}
              placeholder="Champion name, Enter to lock"
              className="w-[230px] rounded-lg border border-white/[0.14] bg-black/35 py-2 pl-8 pr-2.5 text-[12px] text-white placeholder:text-[#94A3B8]"
            />
          </span>
          <button
            type="button"
            data-testid="your-call-skip"
            onClick={() => onAnswer(null)}
            className="tactical-btn rounded-lg border border-white/[0.14] bg-white/[0.05] px-3 py-2 text-[12px] font-semibold text-[#E2E8F0] hover:bg-white/[0.12] cursor-pointer"
          >
            Skip
          </button>
        </div>
      </div>
      <div className="drawer-scroll grid max-h-[220px] grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-4 lg:grid-cols-6">
        {matches.map((champion) => (
          <button
            key={champion}
            type="button"
            data-testid="your-call-option"
            onClick={() => onAnswer(champion)}
            className="tactical-btn flex min-h-[36px] items-center gap-2 rounded-lg border border-white/[0.08] bg-black/35 px-2 py-1 text-left text-[12px] font-medium text-[#E2E8F0] hover:border-white/40 cursor-pointer"
          >
            <ChampAvatar name={champion} ddKey={model.champions[champion]?.dd_key} size="xs" />
            <span className="leading-tight">{champion}</span>
          </button>
        ))}
        {matches.length === 0 && (
          <p className="col-span-full text-[12px] text-[#94A3B8]">No legal champion matches that name.</p>
        )}
      </div>
    </div>
  );
}

/**
 * Turn-by-turn replay of a real 2026 pro draft against the causal d-Rift trace.
 * "Your Call First" (on by default) hides the answer until the coach has made a guess.
 */
export function ProofReplay({
  model,
  showcaseSeries,
  teamCache,
  onFetchTeam,
  onLoadShowcaseGame,
  locale,
}: ProofReplayProps) {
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
  const [yourCall, setYourCall] = useState(true);
  const [askBeforePlay, setAskBeforePlay] = useState(false);
  const [answers, setAnswers] = useState<YourCallAnswers>({});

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
  const replay = useMemo(() => {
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

    const audit = auditProDraftReplay({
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
    return { audit, burnedFearless };
  }, [selectedSeries, selectedGame, gameIdx, teamCache, model, locale]);
  const auditResult = replay?.audit ?? null;

  // Reset playback cleanly whenever series or game changes
  useEffect(() => {
    setPlaying(false);
    setTurnIndex(0);
    setAnswers({});
    setAskBeforePlay(false);
  }, [seriesIdx, gameIdx]);

  // In "Your Call First" the replay never moves past a turn the coach has not answered or skipped.
  const lastTurn = Math.max(0, (auditResult?.turns.length ?? 1) - 1);
  const firstOpenTurn = auditResult?.turns.findIndex((tr) => !(tr.seq in answers)) ?? -1;
  const maxReachable = yourCall && firstOpenTurn >= 0 ? firstOpenTurn : lastTurn;

  // ArrowLeft / ArrowRight keyboard turn stepping inside Proof Lab replay
  useEffect(() => {
    if (!auditResult) return;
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
        e.altKey ||
        (typeof document !== "undefined" &&
          document.querySelector('[role="dialog"][aria-modal="true"]'))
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
        setTurnIndex((p) => Math.min(maxReachable, p + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [auditResult, maxReachable]);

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

  /** The pro's move, the Top-5 and every hint stay hidden until the coach has answered this turn. */
  const isTurnHidden = yourCall && currentTurn !== null && !(currentTurn.seq in answers);
  const yourGuess = yourCall && currentTurn ? answers[currentTurn.seq] : undefined;
  const callScore = useMemo(() => scoreYourCalls(auditResult?.turns ?? [], answers), [auditResult, answers]);
  const legalChampions = useMemo(
    () =>
      isTurnHidden && replay
        ? legalYourCallChampions(
            Object.keys(model.champions).sort(),
            replay.audit.turns,
            turnIndex,
            replay.burnedFearless
          )
        : [],
    [isTurnHidden, replay, model.champions, turnIndex]
  );

  const isCurrentHit = currentTurn !== null && currentTurn.aiRank !== null && currentTurn.aiRank <= 5;

  const handleTogglePlay = () => {
    if (!auditResult) return;
    // Autoplay shows every answer, so it leaves the guessing mode only after the coach agrees.
    if (yourCall && !askBeforePlay) {
      setAskBeforePlay(true);
      return;
    }
    setAskBeforePlay(false);
    setYourCall(false);
    const maxTurn = Math.max(0, auditResult.turns.length - 1);
    if (!playing && turnIndex >= maxTurn) {
      setTurnIndex(0);
      setPlaying(true);
    } else {
      setPlaying((p) => !p);
    }
  };

  const handleToggleYourCall = () => {
    setPlaying(false);
    setTurnIndex(0);
    setAnswers({});
    setAskBeforePlay(false);
    setYourCall((on) => !on);
  };

  const answerTurn = (guess: string | null) => {
    if (currentTurn) setAnswers((prev) => recordYourCall(prev, currentTurn.seq, guess));
  };

  return (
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
              <span>Open in Live Draft</span>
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
                <span
                  data-preserve-light-ink={active ? "true" : undefined}
                  className={
                    active
                      ? "text-[#0369A1] font-mono text-[12px] font-bold"
                      : "text-[#64748B] font-mono text-[12px]"
                  }
                >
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
                className={`tactical-btn rounded-lg px-2.5 py-1 font-mono text-[12px] font-semibold cursor-pointer ${
                  idx === gameIdx
                    ? "bg-[#0284C7] !text-white shadow-xs"
                    : "bg-white/[0.05] text-[#94A3B8] hover:bg-white/[0.1] hover:text-white"
                }`}
              >
                Game {gm.game_number}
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
            title="Previous turn (←)"
            className="tactical-btn rounded-xl border border-white/[0.1] bg-white/[0.04] p-2 text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!auditResult || turnIndex >= maxReachable}
            onClick={() => {
              setPlaying(false);
              setTurnIndex((p) => Math.min(maxReachable, p + 1));
            }}
            aria-label="Next turn"
            title="Next turn (→)"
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

          <button
            type="button"
            data-testid="your-call-toggle"
            aria-pressed={yourCall}
            disabled={!auditResult}
            onClick={handleToggleYourCall}
            title="Guess each pro move before it is shown. Turning it on or off restarts the game and the score."
            className={`tactical-btn rounded-xl border px-3 py-2 text-[12px] font-semibold disabled:opacity-35 cursor-pointer ${
              yourCall
                ? "border-white/50 bg-white text-[#05070B]"
                : "border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] hover:bg-white/[0.1] hover:text-white"
            }`}
          >
            Your Call First: {yourCall ? "On" : "Off"}
          </button>

          {auditResult && (
            <span className="ml-1 font-mono text-[12px] text-[#94A3B8] tabular-nums">
              Turn {turnIndex + 1}/{auditResult.totalTurns}
            </span>
          )}
        </div>

        {/* Live Synced Counter (Exact match with auditProDraftReplay) */}
        {auditResult && yourCall && (
          <div
            data-testid="your-call-score"
            className="flex flex-wrap items-center gap-2 font-mono text-[12px] text-[#CBD5E1] tabular-nums"
          >
            {(
              [
                ["You (1 guess)", callScore.you],
                ["d-Rift #1 (1 guess)", callScore.aiTop1],
                ["d-Rift Top-5 (5 guesses)", callScore.aiTop5],
              ] as const
            ).map(([label, hits]) => (
              <span key={label} className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5">
                {label}:{" "}
                <strong className="text-white">
                  {hits}/{callScore.answered}
                </strong>
              </span>
            ))}
          </div>
        )}
        {auditResult && !yourCall && (
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#10B981]/14 px-3.5 py-1.5">
              <Check className="h-4 w-4 text-[#34D399]" />
              <span className="font-broadcast text-[22px] font-extrabold text-[#34D399] leading-none">
                {runningTop5Hits}/{revealedTurns.length}
              </span>
              <span className="text-[12px] font-medium text-[#A7F3D0]">
                Top-5 hits
              </span>
            </div>
            <span className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 font-mono text-[12px] text-[#CBD5E1]">
              #1 Exact: <strong className="text-white">{runningTop1Hits}</strong>
            </span>
            <span className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 font-mono text-[12px] text-[#94A3B8]">
              Full game:{" "}
              <strong className="text-[#7DD3FC]">
                {auditResult.top5Hits}/{auditResult.totalTurns} ({auditResult.hitRateTop5Pct}%)
              </strong>
            </span>
            {auditResult.isCausalTrace && (
              <span
                title="Precomputed zero-leakage online trace trained strictly on matches before this game (t_train < t_game)."
                className="inline-flex items-center gap-1 rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-2.5 py-1.5 font-mono text-[12px] font-semibold text-[#6EE7B7]"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />
                <span>Past Games Only (No Peek)</span>
              </span>
            )}
          </div>
        )}
      </div>

      {askBeforePlay && (
        <div
          role="alert"
          data-testid="autoplay-confirm"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.14] bg-white/[0.05] px-3.5 py-2 text-[12.5px] text-[#E2E8F0]"
        >
          <span>Auto-Play shows every answer and ends your guesses for this game.</span>
          <span className="flex gap-2">
            <button
              type="button"
              data-testid="autoplay-show-answers"
              onClick={handleTogglePlay}
              className="tactical-btn min-h-[28px] rounded-lg bg-white px-3 text-[12px] font-bold text-[#05070B] cursor-pointer"
            >
              Show answers
            </button>
            <button
              type="button"
              onClick={() => setAskBeforePlay(false)}
              className="tactical-btn min-h-[28px] rounded-lg border border-white/[0.2] px-3 text-[12px] font-semibold text-[#E2E8F0] cursor-pointer"
            >
              Keep guessing
            </button>
          </span>
        </div>
      )}

      {/* Historical Match Roster Strip (Exact 5-player roster from that GRID match date) */}
      {auditResult && auditResult.historicalRosterLabel && selectedSeries && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-2 text-[12px] text-[#CBD5E1]">
          <span className="break-words">
            <strong className="text-white">
              {selectedSeries.team1_id === "47351"
                ? selectedSeries.team1_name
                : selectedSeries.team2_name}
            </strong>{" "}
            match-day roster:{" "}
            <span className="font-mono text-[#7DD3FC]">{auditResult.historicalRosterLabel}</span>
          </span>
          <span className="font-mono text-[12px] text-[#94A3B8] shrink-0">
            {selectedSeries.date} · {selectedSeries.event}
          </span>
        </div>
      )}

      {/* Active Turn Stage: AI Top-5 Portraits vs Actual Pro Stage Move */}
      {loadingTeams || !currentTurn || !auditResult ? (
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-8 text-center text-[13px] text-[#94A3B8]">
          Loading official series dossiers...
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.1] bg-[#070B14] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px]">
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[12px] font-bold uppercase ${
                  currentTurn.type === "ban"
                    ? "bg-[#F43F5E]/20 text-[#FDA4AF]"
                    : "bg-[#38BDF8]/20 text-[#7DD3FC]"
                }`}
              >
                Turn {currentTurn.seq} · {currentTurn.label} · {currentTurn.type === "ban" ? "BAN" : "PICK"}
              </span>
              <span className="font-semibold text-white">{currentTurn.actingTeamName}</span>
            </div>

            {isTurnHidden ? (
              <span className="rounded-full border border-white/15 bg-white/[0.05] px-3 py-1 font-mono text-[12px] font-semibold text-[#CBD5E1]">
                Your call first
              </span>
            ) : (
            <AnimatePresence mode="wait">
              <motion.span
                key={`${currentTurn.seq}-${isCurrentHit}`}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[12px] font-bold ${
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
                        ? "EXACT HIT (#1)"
                        : `TOP-5 HIT (#${currentTurn.aiRank})`}
                    </span>
                  </>
                ) : (
                  <span>Off-script pivot (outside Top 5)</span>
                )}
              </motion.span>
            </AnimatePresence>
            )}
          </div>

          {isTurnHidden ? (
            <YourCallPicker
              key={currentTurn.seq}
              teamName={currentTurn.actingTeamName}
              isBan={currentTurn.type === "ban"}
              champions={legalChampions}
              model={model}
              onAnswer={answerTurn}
            />
          ) : (
          <>
          {yourGuess !== undefined && (
            <div
              data-testid="your-call-result"
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12.5px] text-[#E2E8F0]"
            >
              <span>
                {yourGuess === null ? (
                  "Skipped. This turn does not count for anyone."
                ) : yourGuess === currentTurn.actualChampion ? (
                  <>
                    You called it: <strong className="text-white">{yourGuess}</strong>
                  </>
                ) : (
                  <>
                    Your call: <strong className="text-white">{yourGuess}</strong> · The pros went{" "}
                    <strong className="text-white">{currentTurn.actualChampion}</strong>
                  </>
                )}
              </span>
              {turnIndex < lastTurn && (
                <button
                  type="button"
                  data-testid="your-call-next"
                  onClick={() => setTurnIndex((p) => Math.min(lastTurn, p + 1))}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#F1F5F9] cursor-pointer"
                >
                  Next turn
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Left 8 cols: AI Predicted Top-5 Portrait Strip */}
            <div className="lg:col-span-8 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2.5">
              <div className="text-[12px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                {t(locale, "proof_ai_top5_label")}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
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
                      <div className="flex w-full items-center justify-between font-mono text-[12px]">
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
                        className={`max-w-full truncate text-[12px] font-semibold ${
                          matched ? "text-white" : "text-[#CBD5E1]"
                        }`}
                      >
                        {pred.champion}
                      </span>
                      {matched && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#10B981] px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#05070B]">
                          <Check className="h-2.5 w-2.5" />
                          HIT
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
              <div className="text-[12px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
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
              <div className="text-[12px] text-[#CBD5E1]/90">
                Predicted strictly from board state before this turn.
              </div>
            </div>
          </div>

          </>
          )}

          {/* 20-Turn Clickable Scrubber Strip */}
          <div className="grid grid-cols-10 sm:grid-cols-20 gap-1 pt-1">
            {auditResult.turns.map((tr, idx) => {
              const hit = tr.aiRank !== null && tr.aiRank <= 5;
              const revealed = yourCall ? tr.seq in answers : idx <= turnIndex;
              const active = idx === turnIndex;
              return (
                <button
                  key={tr.seq}
                  type="button"
                  disabled={idx > maxReachable}
                  onClick={() => {
                    setPlaying(false);
                    setTurnIndex(idx);
                  }}
                  title={
                    yourCall && !revealed
                      ? `Turn ${tr.seq} ${tr.label}`
                      : `Turn ${tr.seq} ${tr.label}: ${tr.actualChampion} (${hit ? `Top-5 #${tr.aiRank}` : "Pivot"})`
                  }
                  className={`tactical-btn flex flex-col items-center justify-center rounded-lg border py-1.5 font-mono text-[12px] font-bold cursor-pointer ${
                    active
                      ? "border-[#0E1014] bg-[#0E1014] text-white"
                      : revealed && hit
                        ? "border-[#10B981]/40 bg-[#10B981]/20 text-[#34D399]"
                        : revealed
                          ? "border-amber-400/25 bg-amber-500/12 text-amber-200"
                          : "border-white/[0.06] bg-white/[0.025] text-[#64748B] hover:text-white"
                  }`}
                >
                  <span className="leading-tight">{tr.seq}</span>
                  <span className="h-3 flex items-center justify-center text-[12px] leading-none">
                    {revealed ? (hit ? "✓" : "–") : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
