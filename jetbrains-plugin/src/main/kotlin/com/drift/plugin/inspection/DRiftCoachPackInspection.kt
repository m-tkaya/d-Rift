package com.drift.plugin.inspection

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.codeInspection.*
import com.intellij.json.psi.*
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiElementVisitor
import com.intellij.psi.PsiFile
import java.nio.file.Path

/**
 * Native JetBrains LocalInspectionTool for `*.drift.json` Bo5 Hard Fearless Coach Packs.
 * Highlights Hard Fearless conflicts, unknown champions, Phase-1 ban risks, off-role picks,
 * and Full-AD / Full-AP damage imbalances right inside PyCharm, IntelliJ IDEA, and WebStorm
 * with ranked Alt+Enter context-aware safe pivot quick-fixes.
 */
class DRiftCoachPackInspection : LocalInspectionTool() {

    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor {
        val file: PsiFile = holder.file
        val fileName = file.name
        val text = file.text
        if (!DRiftCoachPackAnalyzer.isCoachPackFileName(fileName) &&
            !DRiftCoachPackAnalyzer.looksLikeCoachPackJson(text)
        ) {
            return PsiElementVisitor.EMPTY_VISITOR
        }

        val startDir = file.virtualFile?.path?.let { Path.of(it).parent }
            ?: holder.project.basePath?.let { Path.of(it) }
        val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(startDir)
        val report = DRiftCoachPackAnalyzer.analyze(text, dataDir) ?: return PsiElementVisitor.EMPTY_VISITOR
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

    override fun getFamilyName(): String = "d-Rift Safe Fearless Pivot"

    override fun getName(): String =
        when {
            packageChanges.isNotEmpty() -> {
                val summary = packageChanges.entries.joinToString(" · ") { (r, ch) -> "${r.uppercase()}→$ch" }
                "d-Rift Package (${packageChanges.size}-Slot): $summary ($reason)"
            }
            targetRole != null ->
                "d-Rift #$rank: Keep '$oldChamp' → swap ${targetRole.uppercase()} to '$newChamp' ($reason)"
            else ->
                "d-Rift #$rank: Replace '$oldChamp' with '$newChamp' ($reason)"
        }

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        val target = descriptor.psiElement as? JsonStringLiteral ?: return
        val generator = JsonElementGenerator(project)
        if (packageChanges.isNotEmpty()) {
            // Atomic Multi-Slot Package PSI Rewrite: updates 2..4 lane properties in the same game object!
            val prop = target.parent as? JsonProperty ?: return
            val sideObj = prop.parent as? JsonObject ?: return
            for ((r, ch) in packageChanges) {
                val laneLiteral = sideObj.findProperty(r)?.value as? JsonStringLiteral ?: continue
                laneLiteral.replace(generator.createStringLiteral(ch))
            }
            return
        }
        val replacement = generator.createStringLiteral(newChamp)
        if (targetRole == null) {
            target.replace(replacement)
            return
        }
        // Cross-role PSI rewrite: keep the flagged champion and update sibling lane property in the same game object!
        val prop = target.parent as? JsonProperty ?: return
        val sideObj = prop.parent as? JsonObject ?: return
        val siblingLiteral = sideObj.findProperty(targetRole)?.value as? JsonStringLiteral ?: return
        siblingLiteral.replace(replacement)
    }
}
