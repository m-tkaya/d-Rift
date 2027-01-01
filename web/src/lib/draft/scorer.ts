/** Everything that used to live in this file, now split by topic. Import paths stay the same. */
export { type RosterFitStatus, type TwoPlyExpectimaxMetrics, type ActionSuggestion, type RoleScopedRosterEval, evalRoleScopedRosterFit } from "./roster-fit";
export { recommendSlotActions } from "./slot-recommender";
export { enrichSuggestionsWithTwoPlyExpectimax } from "./two-ply";
export { type CoachGuardedSuggestion, applyCoachBanDisplayGuard } from "./ban-display-guard";
export { type DraftAuditTurn, type ProDraftAuditResult, auditProDraftReplay } from "./replay-audit";
export { type AiOpponentStrategy, type ContextualAiCategory, type ContextualAiMove, chooseContextualAiMove } from "./ai-opponent";
