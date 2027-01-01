/** Everything that used to live in this file, now split by topic. Import paths stay the same. */
export { type Bo5LintIssue, BO5_ROLE_PROB_MIN, SCRIM_MIN_PATCH_PRESENCE, buildTeamProtectBanRiskMap, explainMissingCores, autoFillBo5Series, DEFAULT_FILL_STRATEGY, type SeriesFillStrategy, type DefaultSeriesPlans, defaultSeriesPlans, reconcileBo5PlansWithVetoes, countSavedComfortForG45 } from "./series-fill";
export { solveHungarianMax, type Bo5SpendSaveDenyTag, type Bo5CellAllocationTag, type DynamicBo5ReachProbs, type DynamicBo5ReachOptions, computeDynamicBo5ReachProbs, type SeriesScoreLine, type SeriesOutcomeProbs, computeSeriesOutcomeProbs, classifyBo5SpendSaveDeny, solveOptimalBo5SpendSaveDeny } from "./spend-save-deny";
export { type Bo5RoleErosionPoint, type Bo5GameErosionPoint, type Bo5PoolErosionReport, simulateBo5PoolErosion } from "./pool-erosion";
export { type ScrimSynergyPartner, type ScrimPrescriptionItem, type ScrimPrescriptionReport, computeScrimPrescription } from "./scrim-prescription";
export { lintBo5Series } from "./series-lint";
