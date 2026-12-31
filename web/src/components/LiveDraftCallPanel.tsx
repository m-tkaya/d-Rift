"use client";

import React, { memo } from "react";
import { AiCallCard } from "./cockpit/AiCallCard";
import { ChampAvatar } from "./ChampAvatar";
import type {
  CoachFocusAwareSuggestion,
  CompWinConditionRead,
  DeniedFallbackAlert,
  FiveAxisCompAudit,
  PickStealRisk,
  RolePriorityAdvisorReport,
  TurnCalibrationReceipt,
  TwoPlyReplyRead,
} from "@/lib/pro-coach";
import { roleLabel } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

export interface LiveDraftCallPanelProps {
  isDraftComplete: boolean;
  isOurTurn: boolean;
  gameNumber: number;
  activeIdx: number;
  activeSlot: DraftTurnSlot | undefined;
  actingTeam: TeamDossier;
  waitingTeam: TeamDossier;
  actingLineup: Record<Role, PlayerProfile>;
  waitingLineup: Record<Role, PlayerProfile>;
  actingPicks: string[];
  waitingPicks: string[];
  slotSuggestions: CoachFocusAwareSuggestion[];
  deniedFallbacks?: DeniedFallbackAlert[];
  stealRisk?: PickStealRisk | null;
  twoPlyReply?: TwoPlyReplyRead | null;
  turnCalibration?: TurnCalibrationReceipt | null;
  comfortSlider: number;
  onComfortSliderChange?: (v: number) => void;
  onLockChampion: (champ: string) => void;
  onCompleteGame: (ourWon: boolean) => void;
  onOpenTransitionModal?: (ourWon: boolean) => void;
  onResetSeries?: () => void;
  seriesFormat?: "bo1" | "bo3" | "bo5";
  seriesScore?: { our: number; opp: number };
  fiveAxis?: FiveAxisCompAudit;
  winCondition?: CompWinConditionRead;
  onCopyDraftReview?: () => void;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourMapSide?: MapSide;
  ourOpenRoleProbs?: Record<Role, number>;
  unavailable?: Set<string>;
  rolePriorityReport?: RolePriorityAdvisorReport | null;
  latestPatch?: string;
  rankMode?: "policy" | "ev";
  onRankModeChange?: (mode: "policy" | "ev") => void;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Modular Center-Stage Call Panel (Workstream 3.4 & Workstream 4).
 * Pairs the #1 Broadcast Call Card with clean horizontal candidate comparison bars
 * including an explicit "Other / None of theirs" probability reference baseline.
 */
export const LiveDraftCallPanel = memo(function LiveDraftCallPanel(
  props: LiveDraftCallPanelProps
) {
  const {
    isDraftComplete,
    activeSlot,
    slotSuggestions,
    onLockChampion,
    model,
    locale,
  } = props;

  const topCandidates = slotSuggestions.slice(0, 4);
  const topSumPct = Math.min(
    100,
    Math.round(topCandidates.reduce((sum, s) => sum + s.probability * 100, 0))
  );
  const restPct = Math.max(0, 100 - topSumPct);
  const maxBarPct = Math.max(
    25,
    restPct,
    ...topCandidates.map((s) => Math.round(s.probability * 100))
  );

  return (
    <div className="space-y-1.5">
      <AiCallCard {...props} />

      {/* Compact Horizontal Candidate Comparison Bars + "None of theirs / Other" Baseline */}
      {!isDraftComplete && activeSlot && topCandidates.length > 0 && (
        <div
          data-testid="live-candidate-bars"
          className="bento-card rounded-xl px-2.5 py-1 space-y-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#667085]">
            <span>
              {activeSlot.type === "ban" ? "Top Ban Candidates" : "Top Pick Candidates"}
            </span>
            <div className="flex items-center gap-2 tabular-nums">
              <span className="text-[#0B0F17]">Top {topCandidates.length}: {topSumPct}%</span>
              <span className="inline-flex items-center gap-1.5 text-[#475467]">
                <span>None of theirs (Other)</span>
                <span className="relative inline-block h-1.5 w-14 rounded-full bg-[#E4E7EC] overflow-hidden align-middle">
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 top-0 bottom-0 w-px bg-[#94A3B8]/70"
                  />
                  <span
                    style={{ width: `${Math.min(100, restPct)}%` }}
                    className="block h-full rounded-full bg-[#94A3B8]"
                  />
                </span>
                <strong className="text-[#0B0F17]">{restPct}%</strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 tabular-nums">
            {topCandidates.map((rec, idx) => {
              const pct = Math.round(rec.probability * 100);
              const fillW = Math.max(5, Math.min(100, (pct / maxBarPct) * 100));
              const isBan = activeSlot.type === "ban";
              return (
                <button
                  key={`cand-bar-${rec.champion}`}
                  type="button"
                  onClick={() => onLockChampion(rec.champion)}
                  title={`Click to ${isBan ? "ban" : "pick"} ${rec.champion} (${roleLabel(rec.role, locale)} · ${pct}%)`}
                  className="group flex items-center gap-1.5 rounded-lg border border-[#EEF0F4] bg-[#F8F9FA]/70 px-1.5 py-1 text-left hover:border-[#0284C7] hover:bg-[#F0F9FF] transition-colors cursor-pointer"
                >
                  <ChampAvatar
                    name={rec.champion}
                    ddKey={model.champions[rec.champion]?.dd_key}
                    size="xs"
                    banned={isBan}
                    className="!h-4 !w-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-1 text-[10.5px] leading-none">
                      <span className="truncate font-bold text-[#0B0F17] group-hover:text-[#0284C7]">
                        #{idx + 1} {rec.champion}
                      </span>
                      <span className="font-mono text-[10px] font-extrabold text-[#0B0F17] shrink-0">
                        {pct}%
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-[#E4E7EC] overflow-hidden">
                      <div
                        style={{ width: `${fillW}%` }}
                        className={`h-full rounded-full transition-[width] duration-200 ${
                          idx === 0
                            ? isBan
                              ? "bg-[#DC2626]"
                              : "bg-[#0284C7]"
                            : "bg-[#64748B]"
                        }`}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
