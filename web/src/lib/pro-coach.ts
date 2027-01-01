/**
 * d-Rift Pro Coach Intelligence — Public Barrel Export.
 * Modularized into cohesive domain engines under `./coach/*` while preserving 100% public import compatibility.
 */
export { evaluateCompSynergySide, type CompSynergyComparison, type CompSynergySideSummary } from "./comp-synergy";
export * from "./coach/shared";
export * from "./coach/pool-overrides";
export * from "./coach/paste-parser";
export * from "./coach/stage-export";
export * from "./coach/series-planner";
export * from "./coach/scrim-optimizer";
export * from "./coach/cockpit-intel";
export * from "./coach/draft-verdict";
export * from "./coach/win-pct";
export * from "./coach/your-call";
