package com.drift.plugin.dsl

import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.codeInsight.daemon.GutterIconNavigationHandler
import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProvider
import com.intellij.icons.AllIcons
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.psi.PsiElement

/**
 * Native JetBrains Gutter `LineMarkerProvider` for custom `.drift` files.
 * Attaches red/amber gutter shield icons strictly to leaf `CHAMPION_NAME` PSI tokens
 * per IntelliJ Platform performance best practices (clicking opens `d-Rift Scout`).
 */
class DriftLineMarkerProvider : LineMarkerProvider, DumbAware {

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? = null

    override fun collectSlowLineMarkers(
        elements: List<PsiElement>,
        result: MutableCollection<in LineMarkerInfo<*>>
    ) {
        if (elements.isEmpty()) return
        val driftFile = elements.firstOrNull()?.containingFile as? DriftFile ?: return
        val report = DriftFileAnalysisCache.getReport(driftFile) ?: return
        if (report.diagnostics.isEmpty()) return

        val byKey = report.diagnostics.groupBy { Triple(it.gameNumber, it.sideField, it.role) }
        val markedKeys = HashSet<Triple<Int, String, String>>()

        for (el in elements) {
            // Strictly leaf CHAMPION_NAME token inside a DriftRolePick
            if (el.firstChild != null) continue
            if (el.node?.elementType != DriftTokenTypes.CHAMPION_NAME) continue
            val rolePick = el.parent as? DriftRolePick ?: continue
            val role = rolePick.canonicalRole ?: continue
            val gameLine = rolePick.gameLine ?: continue
            val gameNum = gameLine.gameNumber ?: continue

            val key = Triple(gameNum, gameLine.sideField, role)
            if (!markedKeys.add(key)) continue
            val diags = byKey[key] ?: continue

            val hasError = diags.any { it.severity == DiagnosticSeverity.ERROR }
            val icon = if (hasError) AllIcons.General.Error else AllIcons.General.Warning
            val primary = diags.first()
            val topPivot = primary.suggestedSwaps.firstOrNull() ?: primary.coordinatedFixes.firstOrNull()
            val tooltip = buildString {
                append("d-Rift (.drift): ")
                append(primary.message)
                if (diags.size > 1) {
                    append(" (+${diags.size - 1} more issue${if (diags.size - 1 == 1) "" else "s"})")
                }
                if (topPivot != null) {
                    append(" · Alt+Enter #1 pivot: ${topPivot.champion} (${topPivot.reason})")
                }
            }

            val navHandler = GutterIconNavigationHandler<PsiElement> { _, psi ->
                ToolWindowManager.getInstance(psi.project)
                    .getToolWindow("d-Rift Scout")
                    ?.activate(null)
            }

            result.add(
                LineMarkerInfo(
                    el,
                    el.textRange,
                    icon,
                    { tooltip },
                    navHandler,
                    GutterIconRenderer.Alignment.LEFT,
                    { if (hasError) "d-Rift Hard Fearless Error" else "d-Rift Draft Warning" }
                )
            )
        }
    }
}
