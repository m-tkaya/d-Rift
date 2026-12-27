package com.drift.plugin.dsl

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.intellij.codeInsight.completion.*
import com.intellij.codeInsight.lookup.LookupElementBuilder
import com.intellij.icons.AllIcons
import com.intellij.patterns.PlatformPatterns
import com.intellij.psi.util.PsiTreeUtil
import com.intellij.util.ProcessingContext
import java.nio.file.Path
import java.util.Locale
import kotlin.math.roundToInt

/**
 * 100% offline, Fearless-aware 173-champion `Ctrl+Space` autocomplete for custom `.drift` files.
 * Excludes champions already burned in prior/other games, ranks starter proven comfort + role-legal
 * active-patch champions first using the local workspace GRID bundles or bundled model.
 */
class DriftCompletionContributor : CompletionContributor() {

    init {
        extend(
            CompletionType.BASIC,
            PlatformPatterns.psiElement().withLanguage(DriftLanguage),
            object : CompletionProvider<CompletionParameters>() {
                override fun addCompletions(
                    parameters: CompletionParameters,
                    context: ProcessingContext,
                    result: CompletionResultSet
                ) {
                    val driftFile = parameters.originalFile as? DriftFile ?: return
                    val pos = parameters.position
                    val rolePick = PsiTreeUtil.getParentOfType(pos, DriftRolePick::class.java, false) ?: return
                    val roleName = rolePick.canonicalRole ?: return
                    val gameLine = rolePick.gameLine ?: return
                    val currentGameNum = gameLine.gameNumber ?: 1
                    val sideField = gameLine.sideField

                    val startDir = driftFile.virtualFile
                        ?.takeIf { it.isInLocalFileSystem }
                        ?.let { runCatching { it.toNioPath().parent }.getOrNull() }
                        ?: driftFile.project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
                    val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(startDir)
                    val model = (dataDir?.let { DRiftCoachPackAnalyzer.loadDraftModel(it) }
                        ?: DRiftCoachPackAnalyzer.loadBundledDraftModel()) ?: return

                    val pack = DRiftCoachPackAnalyzer.parseDriftDsl(driftFile.text, dataDir)

                    val burned = HashSet<String>()
                    if (pack != null) {
                        for (gp in pack.bo5Plans) {
                            for ((r, ch) in gp.ourPicks) {
                                if (gp.gameNumber == currentGameNum && sideField == "ourPicks" && r == roleName) continue
                                if (ch.isNotBlank()) burned.add(ch)
                            }
                            for ((r, ch) in gp.oppExpected) {
                                if (gp.gameNumber == currentGameNum && sideField == "oppExpected" && r == roleName) continue
                                if (ch.isNotBlank()) burned.add(ch)
                            }
                        }
                    }

                    val teamId = if (sideField == "ourPicks") pack?.ourTeamId else pack?.oppTeamId
                    val teamDossier = if (dataDir != null && !teamId.isNullOrBlank()) {
                        DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, teamId)
                    } else null
                    val starterPoolMap = teamDossier?.activeLineup?.get(roleName)?.pool
                        ?.associateBy { it.champion } ?: emptyMap()

                    val roleUpper = roleName.uppercase(Locale.ROOT)
                    for ((champName, cm) in model.champions) {
                        if (champName in burned) continue
                        val roleProb = cm.roleProbs[roleName] ?: 0.0
                        val poolHit = starterPoolMap[champName]
                        val isComfort = poolHit != null && poolHit.games >= 3
                        val isRoleLegal = roleProb >= 0.10 || isComfort

                        val priority = (if (isComfort) 2000.0 else if (isRoleLegal) 1000.0 else 0.0) +
                            roleProb * 400.0 +
                            cm.patchPresence * 250.0 +
                            (poolHit?.games?.toDouble() ?: 0.0) * 18.0 +
                            (poolHit?.rawWr ?: 0.0) * 40.0

                        val rolePct = (roleProb * 100.0).roundToInt()
                        val presencePct = (cm.patchPresence * 100.0).roundToInt()
                        val tail = buildString {
                            append("  $roleUpper $rolePct%")
                            if (poolHit != null && poolHit.games > 0) {
                                append(" · ${poolHit.games}g ${(poolHit.rawWr * 100.0).roundToInt()}% WR")
                            } else if (presencePct > 0) {
                                append(" · Patch $presencePct%")
                            }
                        }
                        val typeText = if (cm.isTank || cm.frontline >= 3) "${cm.damage} · Tank" else cm.damage
                        val icon = if (isComfort) AllIcons.Nodes.Favorite else AllIcons.Nodes.Class

                        val element = LookupElementBuilder.create(champName)
                            .withIcon(icon)
                            .withTailText(tail, true)
                            .withTypeText(typeText, true)
                            .withBoldness(isComfort)

                        result.addElement(PrioritizedLookupElement.withPriority(element, priority))
                    }
                }
            }
        )
    }
}
