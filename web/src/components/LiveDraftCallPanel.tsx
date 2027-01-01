"use client";

import React, { memo } from "react";
import { AiCallCard } from "./cockpit/AiCallCard";
import type {
  Bot2v2MatchupRead,
  CoachFocusAwareSuggestion,
  DeniedFallbackAlert,
  DraftVerdict,
  FiveAxisCompAudit,
  PickStealRisk,
  RolePriorityAdvisorReport,
  TurnCalibrationReceipt,
  TwoPlyReplyRead,
} from "@/lib/pro-coach";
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
  verdict?: DraftVerdict;
  bot2v2Read?: Bot2v2MatchupRead | null;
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
 * Modular Center-Stage Call Panel.
 * Renders the fixed-height, zero-layout-shift #1 Broadcast Call Card (#1 + #2..#5 runner-ups with probability bars),
 * eliminating the duplicated candidate strip that previously pushed the Champion Grid below the fold.
 */
export const LiveDraftCallPanel = memo(function LiveDraftCallPanel(
  props: LiveDraftCallPanelProps
) {
  return <AiCallCard {...props} />;
});
