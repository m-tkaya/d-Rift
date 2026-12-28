package com.drift.plugin.inspection

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.CoachPackAnalysisReport
import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.codeInspection.*
import com.intellij.json.psi.*
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiElementVisitor
import com.intellij.psi.PsiFile
import com.intellij.psi.util.CachedValueProvider
import com.intellij.psi.util.CachedValuesManager
import java.nio.file.Path
import java.util.Locale

internal object DRiftJsonAnalysisCache {
    fun getReport(file: PsiFile): CoachPackAnalysisReport? {
        val fileName = file.name
        val isByName = DRiftCoachPackAnalyzer.isCoachPackFileName(fileName)
        if (!isByName) {
            if (!fileName.endsWith(".json", ignoreCase = true)) return null
            val chars = file.viewProvider.contents
            if (chars.length > 512_000) return null
            if (!chars.contains("\"d_rift_coach_pack_v1\"") && !chars.contains("\"draftedge_coach_pack_v1\"")) {
                return null
            }
        }
        return CachedValuesManager.getCachedValue(file) {
            val text = file.text
            val report = if (!isByName && !DRiftCoachPackAnalyzer.looksLikeCoachPackJson(text)) {
                null
            } else {
                val startDir = file.virtualFile
                    ?.takeIf { it.isInLocalFileSystem }
                    ?.let { runCatching { it.toNioPath().parent }.getOrNull() }
                    ?: file.project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
                val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(startDir)
                DRiftCoachPackAnalyzer.analyze(text, dataDir)
            }
            CachedValueProvider.Result.create(report, file)
        }
    }
}

/**
 * Native JetBrains DumbAware LocalInspectionTool for `*.drift.json` Bo5 Hard Fearless Coach Packs.
 * Highlights Hard Fearless conflicts, unknown champions, Phase-1 ban risks, off-role picks,
 * and Full-AD / Full-AP damage imbalances right inside PyCharm, IntelliJ IDEA, and WebStorm
 * with ranked Alt+Enter context-aware safe pivot quick-fixes.
 */
class DRiftCoachPackInspection : LocalInspectionTool(), DumbAware {

    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor {
        val report = DRiftJsonAnalysisCache.getReport(holder.file) ?: return PsiElementVisitor.EMPTY_VISITOR
        if (report.diagnostics.isEmpty()) return PsiElementVisitor.EMPTY_VISITOR

        val byKey = report.diagnostics.groupBy { Triple(it.gameNumber, it.sideField, it.role) }

        return object : JsonElementVisitor() {
            override fun visitProperty(property: JsonProperty) {
                super.visitProperty(property)
                val roleName = property.name
                if (roleName !in DRiftCoachPackAnalyzer.ROLES) return
                val valueLiteral = property.value as? JsonStringLiteral ?: return

                // Walk up: roleProperty -> ourPicks/oppExpected Object -> sideProperty -> gameObject
                val sideObj = property.parent as? JsonObject ?: return
                val sideProp = sideObj.parent as? JsonProperty ?: return
                val sideField = sideProp.name
                if (sideField != "ourPicks" && sideField != "oppExpected") return
                val gameObj = sideProp.parent as? JsonObject ?: return
                val gameNum = (gameObj.findProperty("gameNumber")?.value as? JsonNumberLiteral)
                    ?.value?.toInt() ?: return

                val diags = byKey[Triple(gameNum, sideField, roleName)] ?: return
                for (diag in diags) {
                    val highlight = if (diag.severity == DiagnosticSeverity.ERROR) {
                        ProblemHighlightType.GENERIC_ERROR
                    } else {
                        ProblemHighlightType.WARNING
                    }
                    val allRecs = diag.suggestedSwaps + diag.coordinatedFixes
                    val fixes: Array<LocalQuickFix> = if (allRecs.isNotEmpty()) {
                        allRecs.mapIndexed { idx, rec ->
                            ReplaceChampionQuickFix(
                                oldChamp = diag.champion,
                                newChamp = rec.champion,
                                reason = rec.reason,
                                rank = idx + 1,
                                targetRole = rec.targetRole,
                                packageChanges = rec.packageChanges
                            )
                        }.toTypedArray()
                    } else {
                        LocalQuickFix.EMPTY_ARRAY
                    }
                    holder.registerProblem(valueLiteral, diag.message, highlight, *fixes)
                }
            }
        }
    }
}

class ReplaceChampionQuickFix(
    private val oldChamp: String,
    private val newChamp: String,
    private val reason: String = "d-Rift Safe Pivot",
    private val rank: Int = 1,
    private val targetRole: String? = null,
    private val packageChanges: Map<String, String> = emptyMap()
) : LocalQuickFix {

    override fun getFamilyName(): String =
        when {
            packageChanges.isNotEmpty() -> "d-Rift Multi-Slot Package Pivot"
            targetRole != null -> "d-Rift Cross-Lane Pivot"
            else -> "d-Rift Single-Lane Safe Pivot"
        }

    override fun getName(): String =
        when {
            packageChanges.isNotEmpty() -> {
                val summary = packageChanges.entries.joinToString(" · ") { (r, ch) -> "${r.uppercase(Locale.ROOT)}→$ch" }
                "d-Rift Package (${packageChanges.size}-Slot): $summary ($reason)"
            }
            targetRole != null ->
                "d-Rift #$rank: Keep '$oldChamp' → swap ${targetRole.uppercase(Locale.ROOT)} to '$newChamp' ($reason)"
            else ->
                "d-Rift #$rank: Replace '$oldChamp' with '$newChamp' ($reason)"
        }

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        val target = descriptor.psiElement as? JsonStringLiteral ?: return
        val generator = JsonElementGenerator(project)
        val upsertLane: (JsonObject, String, String) -> Unit = { sideObj, roleKey, champName ->
            val escaped = champName.replace("\\", "\\\\").replace("\"", "\\\"")
            val existingProp = sideObj.findProperty(roleKey)
            if (existingProp != null) {
                val existingVal = existingProp.value
                if (existingVal != null) {
                    existingVal.replace(generator.createStringLiteral(champName))
                } else {
                    existingProp.replace(generator.createProperty(roleKey, "\"$escaped\""))
                }
            } else {
                JsonPsiUtil.addProperty(sideObj, generator.createProperty(roleKey, "\"$escaped\""), false)
            }
        }
        if (packageChanges.isNotEmpty()) {
            // Atomic Multi-Slot Package PSI Rewrite: updates or inserts 2..4 lane properties cleanly!
            val prop = target.parent as? JsonProperty ?: return
            val sideObj = prop.parent as? JsonObject ?: return
            for ((r, ch) in packageChanges) {
                upsertLane(sideObj, r, ch)
            }
            return
        }
        val replacement = generator.createStringLiteral(newChamp)
        if (targetRole == null) {
            target.replace(replacement)
            return
        }
        // Cross-role PSI rewrite: keep the flagged champion and update or insert sibling lane property!
        val prop = target.parent as? JsonProperty ?: return
        val sideObj = prop.parent as? JsonObject ?: return
        upsertLane(sideObj, targetRole, newChamp)
    }
}
