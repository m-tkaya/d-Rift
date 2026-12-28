package com.drift.plugin.inspection

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.codeInsight.daemon.GutterIconNavigationHandler
import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProvider
import com.intellij.icons.AllIcons
import com.intellij.json.psi.JsonNumberLiteral
import com.intellij.json.psi.JsonObject
import com.intellij.json.psi.JsonProperty
import com.intellij.json.psi.JsonStringLiteral
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile

/**
 * Native JetBrains DumbAware Gutter LineMarkerProvider for `*.drift.json` Bo5 Coach Packs.
 * Renders red/amber shield icons directly in the editor gutter on Hard Fearless conflicts,
 * ban risks, off-role picks, damage imbalances, and synergy clashes (clicking focuses the
 * `d-Rift Scout` Tool Window). Uses `DRiftJsonAnalysisCache` + `collectSlowLineMarkers` so
 * analysis runs ONCE per PSI modification, and attaches strictly to leaf PSI tokens of
 * `prop.value` (never the JSON property key!).
 */
class DRiftCoachPackLineMarkerProvider : LineMarkerProvider, DumbAware {

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? = null

    override fun collectSlowLineMarkers(
        elements: List<PsiElement>,
        result: MutableCollection<in LineMarkerInfo<*>>
    ) {
        if (elements.isEmpty()) return
        val file: PsiFile = elements.firstOrNull()?.containingFile ?: return
        val report = DRiftJsonAnalysisCache.getReport(file) ?: return
        if (report.diagnostics.isEmpty()) return

        val byKey = report.diagnostics.groupBy { Triple(it.gameNumber, it.sideField, it.role) }
        val markedKeys = HashSet<Triple<Int, String, String>>()

        for (el in elements) {
            // Attach strictly to the leaf token inside the JsonStringLiteral VALUE (never property KEY!)
            if (el.firstChild != null) continue
            val literal = el.parent as? JsonStringLiteral ?: continue
            if (literal.firstChild !== el) continue
            val prop = literal.parent as? JsonProperty ?: continue
            if (prop.value !== literal) continue
            val roleName = prop.name
            if (roleName !in DRiftCoachPackAnalyzer.ROLES) continue

            val sideObj = prop.parent as? JsonObject ?: continue
            val sideProp = sideObj.parent as? JsonProperty ?: continue
            val sideField = sideProp.name
            if (sideField != "ourPicks" && sideField != "oppExpected") continue
            val gameObj = sideProp.parent as? JsonObject ?: continue
            val gameNum = (gameObj.findProperty("gameNumber")?.value as? JsonNumberLiteral)
                ?.value?.toInt() ?: continue

            val key = Triple(gameNum, sideField, roleName)
            if (!markedKeys.add(key)) continue
            val diags = byKey[key] ?: continue

            val hasError = diags.any { it.severity == DiagnosticSeverity.ERROR }
            val icon = if (hasError) AllIcons.General.Error else AllIcons.General.Warning
            val primary = diags.first()
            val topPivot = (primary.suggestedSwaps.firstOrNull() ?: primary.coordinatedFixes.firstOrNull())
            val tooltip = buildString {
                append("d-Rift: ")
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
