package com.drift.plugin.dsl

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.CoachPackAnalysisReport
import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.codeInsight.intention.IntentionAction
import com.intellij.lang.annotation.AnnotationHolder
import com.intellij.lang.annotation.Annotator
import com.intellij.lang.annotation.HighlightSeverity
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.intellij.psi.util.CachedValueProvider
import com.intellij.psi.util.CachedValuesManager
import java.nio.file.Path
import java.util.Locale

internal object DriftFileAnalysisCache {
    fun getReport(file: DriftFile): CoachPackAnalysisReport? {
        return CachedValuesManager.getCachedValue(file) {
            val startDir = file.virtualFile
                ?.takeIf { it.isInLocalFileSystem }
                ?.let { runCatching { it.toNioPath().parent }.getOrNull() }
                ?: file.project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
            val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(startDir)
            val report = DRiftCoachPackAnalyzer.analyzeDriftDsl(file.text, dataDir)
            CachedValueProvider.Result.create(report, file)
        }
    }
}

/**
 * 100% offline IntelliJ Platform `Annotator` for custom `.drift` files.
 * Feeds the parsed `.drift` PSI file into the exact same 15-parameter `DRiftCoachPackAnalyzer`
 * (zero HTTP calls) to render live Hard Fearless, Unknown Champion, Ban-Risk, Off-Role,
 * Full-AD/AP, Tankless, and Synergy squiggles with `Alt+Enter` single-slot, cross-lane,
 * and atomic 2–4 slot coordinated package PSI/Document rewrites!
 */
class DriftAnnotator : Annotator {

    override fun annotate(element: PsiElement, holder: AnnotationHolder) {
        val rolePick = element as? DriftRolePick ?: return
        val champEl = rolePick.championElement ?: return
        val canonicalRole = rolePick.canonicalRole ?: return
        val gameLine = rolePick.gameLine ?: return
        val gameNum = gameLine.gameNumber ?: return
        val driftFile = rolePick.containingFile as? DriftFile ?: return

        val report = DriftFileAnalysisCache.getReport(driftFile) ?: return
        if (report.diagnostics.isEmpty()) return

        val matching = report.diagnostics.filter {
            it.gameNumber == gameNum && it.sideField == gameLine.sideField && it.role == canonicalRole
        }
        if (matching.isEmpty()) return

        for (diag in matching) {
            val severity = if (diag.severity == DiagnosticSeverity.ERROR) {
                HighlightSeverity.ERROR
            } else {
                HighlightSeverity.WARNING
            }
            var builder = holder.newAnnotation(severity, diag.message).range(champEl.textRange)
            val allRecs = diag.suggestedSwaps + diag.coordinatedFixes
            allRecs.forEachIndexed { idx, rec ->
                builder = builder.withFix(
                    DriftReplaceChampionIntention(
                        gameNumber = gameNum,
                        sideField = gameLine.sideField,
                        sourceRole = canonicalRole,
                        oldChamp = diag.champion,
                        newChamp = rec.champion,
                        reason = rec.reason,
                        rank = idx + 1,
                        targetRole = rec.targetRole,
                        packageChanges = rec.packageChanges
                    )
                )
            }
            builder.create()
        }
    }
}

/**
 * Native `Alt+Enter` `IntentionAction` that rewrites `.drift` game lines cleanly via PSI node ranges
 * (supporting single-slot replacement, cross-lane swaps, and atomic 2–4 slot coordinated comp packages).
 */
class DriftReplaceChampionIntention(
    private val gameNumber: Int,
    private val sideField: String,
    private val sourceRole: String,
    private val oldChamp: String,
    private val newChamp: String,
    private val reason: String,
    private val rank: Int,
    private val targetRole: String? = null,
    private val packageChanges: Map<String, String> = emptyMap()
) : IntentionAction {

    override fun getFamilyName(): String =
        when {
            packageChanges.isNotEmpty() -> "d-Rift DSL Multi-Slot Package Pivot"
            targetRole != null -> "d-Rift DSL Cross-Lane Pivot"
            else -> "d-Rift DSL Safe Pivot"
        }

    override fun getText(): String =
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

    override fun isAvailable(project: Project, editor: Editor?, file: PsiFile?): Boolean =
        file is DriftFile

    override fun startInWriteAction(): Boolean = true

    override fun invoke(project: Project, editor: Editor?, file: PsiFile?) {
        val driftFile = file as? DriftFile ?: return
        val docManager = PsiDocumentManager.getInstance(project)
        val document = docManager.getDocument(driftFile) ?: return

        val gameLine = driftFile.getGameLines().firstOrNull {
            it.gameNumber == gameNumber && it.sideField == sideField
        } ?: return

        val changesToApply: Map<String, String> = when {
            packageChanges.isNotEmpty() -> packageChanges
            targetRole != null -> mapOf(targetRole to newChamp)
            else -> mapOf(sourceRole to newChamp)
        }

        // Collect in-place champion token replacements (applied in descending offset order so offsets stay exact)
        val replacements = mutableListOf<Pair<TextRange, String>>()
        val toAppend = mutableListOf<Pair<String, String>>()

        for ((role, champ) in changesToApply) {
            val pickNode = gameLine.findRolePick(role)
            val champEl = pickNode?.championElement
            if (champEl != null) {
                replacements.add(champEl.textRange to champ)
            } else if (pickNode != null) {
                val end = pickNode.textRange.endOffset
                replacements.add(TextRange(end, end) to " $champ")
            } else {
                toAppend.add(role to champ)
            }
        }

        replacements.sortByDescending { it.first.startOffset }

        if (toAppend.isNotEmpty()) {
            val lineEnd = gameLine.textRange.endOffset
            val suffix = toAppend.joinToString("") { (r, ch) -> " | ${shortRoleAlias(r)} $ch" }
            document.insertString(lineEnd, suffix)
        }
        for ((range, replacement) in replacements) {
            document.replaceString(range.startOffset, range.endOffset, replacement)
        }

        docManager.commitDocument(document)
    }

    private fun shortRoleAlias(canonicalRole: String): String = when (canonicalRole) {
        "jungle" -> "jgl"
        "support" -> "sup"
        else -> canonicalRole
    }
}
