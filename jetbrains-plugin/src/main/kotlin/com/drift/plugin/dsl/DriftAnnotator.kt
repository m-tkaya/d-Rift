package com.drift.plugin.dsl

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.CoachPackAnalysisReport
import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.codeInsight.intention.IntentionAction
import com.intellij.lang.annotation.AnnotationHolder
import com.intellij.lang.annotation.Annotator
import com.intellij.lang.annotation.HighlightSeverity
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.DumbAware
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
    fun resolveDataDir(file: DriftFile): Path? {
        val startDir = file.virtualFile
            ?.takeIf { it.isInLocalFileSystem }
            ?.let { runCatching { it.toNioPath().parent }.getOrNull() }
            ?: file.project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
        return DRiftCoachPackAnalyzer.findPublicDataDir(startDir)
    }

    fun getReport(file: DriftFile): CoachPackAnalysisReport? {
        return CachedValuesManager.getCachedValue(file) {
            val dataDir = resolveDataDir(file)
            val report = DRiftCoachPackAnalyzer.analyzeDriftDsl(file.text, dataDir)
            CachedValueProvider.Result.create(report, file)
        }
    }
}

/**
 * 100% offline, DumbAware IntelliJ Platform `Annotator` for custom `.drift` files.
 * Validates structural DSL rules (match header, known teams, Bo5 game range 1..5,
 * duplicate game/side lines, duplicate roles, empty champion slots) AND feeds the parsed
 * `.drift` PSI file into the 15-parameter `DRiftCoachPackAnalyzer` (zero HTTP calls) to render
 * live Hard Fearless, Unknown Champion, Ban-Risk, Off-Role, Full-AD/AP, Tankless, and Synergy
 * squiggles with `Alt+Enter` single-slot, cross-lane, and atomic 2–4 slot coordinated rewrites!
 */
class DriftAnnotator : Annotator, DumbAware {

    override fun annotate(element: PsiElement, holder: AnnotationHolder) {
        when (element) {
            is DriftMatchHeader -> annotateMatchHeader(element, holder)
            is DriftGameLine -> annotateGameLine(element, holder)
            is DriftRolePick -> annotateRolePick(element, holder)
        }
    }

    private fun annotateMatchHeader(header: DriftMatchHeader, holder: AnnotationHolder) {
        val driftFile = header.containingFile as? DriftFile ?: return
        val dataDir = DriftFileAnalysisCache.resolveDataDir(driftFile)
        val ourEl = header.ourTeamElement
        val ourName = header.ourTeamName
        if (ourEl != null && ourName != null && !DRiftCoachPackAnalyzer.isKnownTeam(ourName, dataDir)) {
            holder.newAnnotation(
                HighlightSeverity.WARNING,
                "Unknown team '$ourName' — verify official team name or esports tag (e.g. Cloud9 Kia, C9, LYON, G2)."
            ).range(ourEl.textRange).create()
        }
        val oppEl = header.oppTeamElement
        val oppName = header.oppTeamName
        if (oppEl != null && oppName != null && !DRiftCoachPackAnalyzer.isKnownTeam(oppName, dataDir)) {
            holder.newAnnotation(
                HighlightSeverity.WARNING,
                "Unknown opponent team '$oppName' — verify official team name or esports tag (e.g. LYON, FlyQuest, G2)."
            ).range(oppEl.textRange).create()
        }
    }

    private fun annotateGameLine(gameLine: DriftGameLine, holder: AnnotationHolder) {
        val driftFile = gameLine.containingFile as? DriftFile ?: return
        val allLines = driftFile.getGameLines()

        // 1. Warn on first game line if `match <Our> vs <Opp>` header is missing
        if (driftFile.getMatchHeader() == null && allLines.firstOrNull() === gameLine) {
            val kwRange = gameLine.firstChild?.textRange ?: gameLine.textRange
            holder.newAnnotation(
                HighlightSeverity.WARNING,
                "Missing 'match <OurTeam> vs <OppTeam>' header — add a matchup header for team-specific scouting, ban-risk & 2026 RoFS analysis."
            ).range(kwRange).create()
        }

        val numNode = gameLine.node.findChildByType(DriftTokenTypes.NUMBER)
        val gameNum = gameLine.gameNumber

        // 2. Bo5 game number bounds check (1..5)
        if (numNode != null && gameNum != null && gameNum !in 1..5) {
            holder.newAnnotation(
                HighlightSeverity.ERROR,
                "Invalid Bo5 game number '$gameNum' — must be between 1 and 5."
            ).range(numNode.textRange).create()
        }

        // 3. Duplicate `game N:` or `opp N:` declaration check
        if (gameNum != null) {
            val earlierDup = allLines.firstOrNull {
                it !== gameLine &&
                    it.textRange.startOffset < gameLine.textRange.startOffset &&
                    it.isOpponent == gameLine.isOpponent &&
                    it.gameNumber == gameNum
            }
            if (earlierDup != null) {
                val sideLabel = if (gameLine.isOpponent) "opp" else "game"
                val rangeEnd = numNode?.textRange?.endOffset ?: gameLine.firstChild?.textRange?.endOffset ?: gameLine.textRange.endOffset
                holder.newAnnotation(
                    HighlightSeverity.ERROR,
                    "Duplicate '$sideLabel $gameNum:' line — each game side may only appear once in a Bo5 series plan."
                ).range(TextRange(gameLine.textRange.startOffset, rangeEnd)).create()
            }
        }

        // 4. Duplicate role within the same game line (e.g. two `mid` slots)
        val seenRoles = HashSet<String>()
        for (rp in gameLine.rolePicks) {
            val canon = rp.canonicalRole ?: continue
            if (!seenRoles.add(canon)) {
                holder.newAnnotation(
                    HighlightSeverity.ERROR,
                    "Duplicate role '${canon.uppercase(Locale.ROOT)}' in Game ${gameNum ?: "?"}."
                ).range(rp.roleElement?.textRange ?: rp.textRange).create()
            }
        }
    }

    private fun annotateRolePick(rolePick: DriftRolePick, holder: AnnotationHolder) {
        val canonicalRole = rolePick.canonicalRole ?: return
        val champEl = rolePick.championElement
        if (champEl == null) {
            holder.newAnnotation(
                HighlightSeverity.WARNING,
                "Empty champion slot for '${canonicalRole.uppercase(Locale.ROOT)}' — press Ctrl+Space to pick an unburned champion."
            ).range(rolePick.textRange).create()
            return
        }
        val gameLine = rolePick.gameLine ?: return
        val gameNum = gameLine.gameNumber ?: return
        val driftFile = rolePick.containingFile as? DriftFile ?: return

        val report = DriftFileAnalysisCache.getReport(driftFile) ?: return
        if (report.diagnostics.isEmpty()) return

        val matching = report.diagnostics.filter {
            it.gameNumber == gameNum && it.sideField == gameLine.sideField && it.role == canonicalRole
        }
        if (matching.isEmpty()) return

        val lineStartOffset = gameLine.textRange.startOffset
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
                        packageChanges = rec.packageChanges,
                        lineStartOffset = lineStartOffset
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
    private val packageChanges: Map<String, String> = emptyMap(),
    private val lineStartOffset: Int = -1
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

        val allMatchingLines = driftFile.getGameLines().filter {
            it.gameNumber == gameNumber && it.sideField == sideField
        }
        val caretOffset = editor?.caretModel?.offset ?: -1
        val gameLine = allMatchingLines.firstOrNull { caretOffset in it.textRange.startOffset..it.textRange.endOffset }
            ?: allMatchingLines.firstOrNull { lineStartOffset >= 0 && it.textRange.startOffset == lineStartOffset }
            ?: allMatchingLines.firstOrNull()
            ?: return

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
            val hasExistingPicks = gameLine.rolePicks.isNotEmpty()
            val formatted = toAppend.joinToString(" | ") { (r, ch) -> "${shortRoleAlias(r)} $ch" }
            val prefix = when {
                hasExistingPicks -> " | "
                gameLine.text.endsWith(" ") -> ""
                else -> " "
            }
            document.insertString(lineEnd, prefix + formatted)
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
