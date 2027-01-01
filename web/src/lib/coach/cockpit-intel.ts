/** Everything that used to live in this file, now split by topic. Import paths stay the same. */
export { type CoachDraftFocus, type CoachFocusAwareSuggestion, getCoachFocusLabel, applyCoachFocusOverlay, applyCoachPickCompGuard } from "./coach-focus";
export { type CrossRoleRuleId, type CrossRolePairingOption, type CrossRoleCompBlueprint, computeCrossRoleCompBlueprints, type CoordinatedCompPackage, computeCoordinatedCompPackages } from "./cross-role-comps";
export { type OpponentFlexVerdict, type OpponentRosterRoleMatch, type LiveCounterOption, type LiveSynergyThreatOption, type OpponentLockInIntel, buildOpponentLockInIntel, type PickStealRisk, computePickStealRisk } from "./opponent-lockin";
export { type RolePriorityOption, type CounterPickRoleBudget, type CounterPickBudgetRead, type RolePriorityAdvisorReport, computeCounterPickBudgetRead, computeRolePriorityAdvisor } from "./role-priority";
export { type Bot2v2MatchupRead, computeBot2v2MatchupRead, type DeniedFallbackAlert, findDeniedOpponentFallbacks, type TwoPlyReplyRead, computeTwoPlyCounterReply, type TurnCalibrationReceipt, buildTurnCalibrationReceipt } from "./matchup-reads";
export { type CockpitHeroPipelineParams, type CockpitHeroPipelineResult, computeCockpitHeroPipeline } from "./hero-pipeline";
