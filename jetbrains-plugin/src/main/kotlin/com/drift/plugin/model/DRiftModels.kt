package com.drift.plugin.model

enum class DiagnosticSeverity {
    ERROR,
    WARNING
}

enum class DiagnosticCode {
    DRIFT_FEARLESS_CONFLICT,
    DRIFT_UNKNOWN_CHAMPION,
    DRIFT_BAN_RISK,
    DRIFT_ROLE_MISMATCH,
    DRIFT_DAMAGE_IMBALANCE,
    DRIFT_COMP_WEAKNESS,
    DRIFT_SYNERGY_MISMATCH
}

data class PivotRecommendation(
    val champion: String,
    val reason: String,
    /** When non-null, keeps the flagged slot's champion and swaps this sibling lane in the same game (e.g. keep Yone Mid -> swap BOT to Ziggs). */
    val targetRole: String? = null,
    /** When non-empty (2..4 roles), atomically rewrites multiple lanes in the same game as a coordinated pro comp package! */
    val packageChanges: Map<String, String> = emptyMap()
)

data class CrossRoleBlueprintHint(
    val gameNumber: Int,
    val trigger: String,
    val suggestion: String
)

data class CoordinatedPackageSummary(
    val gameNumber: Int,
    val slotCount: Int,
    val title: String,
    val changes: Map<String, String>,
    val rationale: String
)

data class Bo5GamePlan(
    val gameNumber: Int,
    val ourPicks: Map<String, String>,
    val oppExpected: Map<String, String>,
    val notes: String = ""
)

data class CoachPack(
    val schema: String,
    val ourTeamId: String,
    val ourTeamName: String,
    val oppTeamId: String,
    val oppTeamName: String,
    val bo5Plans: List<Bo5GamePlan>,
    val scrimMustBans: Set<String> = emptySet()
)

data class ChampionEntry(
    val name: String,
    val damage: String,
    val engage: Int,
    val frontline: Int,
    val peel: Int,
    val rangePoke: Int,
    val earlyPrio: Int,
    val scaling: Int,
    val archetype: String,
    val proPicks: Int,
    val patchPresence: Double,
    val patchPickRate: Double,
    val eloAdjEdge: Double,
    val blindSafety: Double,
    val roleProbs: Map<String, Double>,
    val waveclear: Int = rangePoke,
    val tankShred: Int = if (damage == "AD" || damage == "MIX") 2 else 1,
    val lockdownCc: Int = engage,
    val sidelane: Int = if (archetype == "split_131") 3 else 0,
    val isTank: Boolean = frontline >= 3,
    val priorRoles: Set<String> = emptySet()
)

data class LaneCounterEntry(
    val role: String,
    val champ: String,
    val vs: String,
    val games: Int,
    val eloEdge: Double,
    val avgGd14: Double
)

data class TeamHabits(
    val p1Bans: Map<String, Double>,
    val p2Bans: Map<String, Double>,
    val p1Picks: Map<String, Double>,
    val allPicks: Map<String, Double>,
    val bansAgainst: Map<String, Double>
)

data class OutcomePriors(
    val whrTeam: Map<String, Double> = emptyMap(),
    val srsGd14: Map<String, Double> = emptyMap(),
    val playerElo: Map<String, Double> = emptyMap()
)

data class RoFsLogisticWeights(
    val eloDiff400: Double = 0.0,
    val mapSideBlue: Double = 0.1334,
    val firstPickOrder: Double = 0.0,
    val playerEloDiff: Double = 1.1527,
    val whrTeamDiff: Double = 0.2866,
    val srsGd14Diff: Double = 0.4279,
    val outcomePriors: OutcomePriors = OutcomePriors()
)

data class DraftModelSummary(
    val modelVersion: String,
    val champions: Map<String, ChampionEntry>,
    val teamHabits: Map<String, TeamHabits>,
    val synergyLifts: Map<String, Double> = emptyMap(),
    val counterLifts: Map<String, Double> = emptyMap(),
    val laneCounters: Map<String, LaneCounterEntry> = emptyMap(),
    val logisticWeights: RoFsLogisticWeights = RoFsLogisticWeights()
)

data class PoolEntry(
    val champion: String,
    val games: Int,
    val wins: Int,
    val rawWr: Double,
    val ebWr: Double = 0.50,
    val avgGd14: Double = 0.0,
    val hotStreak: Boolean = false
)

data class PlayerSummary(
    val playerName: String,
    val role: String,
    val games: Int,
    val winRate: Double,
    val pool: List<PoolEntry>,
    val comfortCountGe3: Int = pool.count { it.games >= 3 },
    val playerId: String = ""
)

data class SideOrderCell(
    val key: String,
    val games: Int,
    val wins: Int,
    val wr: Double
)

data class TeamDossierSummary(
    val teamId: String,
    val teamName: String,
    val elo: Double,
    val headCoach: String,
    val activeLineup: Map<String, PlayerSummary>,
    val protectBanRates: Map<String, Double>,
    val sideOrderCells: List<SideOrderCell>,
    val redSideFirstPickRate: Double = 0.0,
    val activeHighVolumeBanRates: Map<String, Double> = emptyMap(),
    val tier: String = "tier1",
    /** Last season with GRID match data. The web app may show reported 2027 line-ups instead. */
    val rosterSeason: Int = 2026
) {
    val rosterEra: String get() = "${rosterSeason}_final (GRID match data)"
}

data class GameCompProfile(
    val gameNumber: Int,
    val adCount: Double,
    val apCount: Double,
    val frontline: Int,
    val engage: Int,
    val peel: Int,
    val rangePoke: Int,
    val scaling: Int,
    val enemyTanks: Int,
    val enemyEngage: Int,
    val dominantArchetype: String
)

data class CoachPackDiagnostic(
    val code: DiagnosticCode,
    val severity: DiagnosticSeverity,
    val gameNumber: Int,
    val sideField: String, // "ourPicks" or "oppExpected"
    val role: String,
    val champion: String,
    val message: String,
    val suggestedSwaps: List<PivotRecommendation> = emptyList(),
    val coordinatedFixes: List<PivotRecommendation> = emptyList()
) {
    val suggestedSwap: String? get() = suggestedSwaps.firstOrNull()?.champion
}

data class RolePinchRow(
    val role: String,
    val playerName: String,
    val totalComfort: Int,
    val remainingAfterG3: Int,
    val remainingAfterG4: Int
)

data class CoachPackAnalysisReport(
    val pack: CoachPack,
    val ourTeam: TeamDossierSummary?,
    val oppTeam: TeamDossierSummary?,
    val uniqueChampionsBudgeted: Int,
    val diagnostics: List<CoachPackDiagnostic>,
    val oppRolePinch: List<RolePinchRow>,
    val firstSelectionCall: String,
    val compProfiles: List<GameCompProfile> = emptyList(),
    val crossRoleHints: List<CrossRoleBlueprintHint> = emptyList(),
    val coordinatedPackages: List<CoordinatedPackageSummary> = emptyList()
) {
    val errorCount: Int get() = diagnostics.count { it.severity == DiagnosticSeverity.ERROR }
    val warningCount: Int get() = diagnostics.count { it.severity == DiagnosticSeverity.WARNING }
}
