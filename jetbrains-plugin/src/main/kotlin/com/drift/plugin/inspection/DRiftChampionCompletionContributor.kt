package com.drift.plugin.inspection

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.intellij.codeInsight.completion.*
import com.intellij.codeInsight.lookup.LookupElementBuilder
import com.intellij.icons.AllIcons
import com.intellij.json.JsonLanguage
import com.intellij.json.psi.JsonNumberLiteral
import com.intellij.json.psi.JsonObject
import com.intellij.json.psi.JsonProperty
import com.intellij.json.psi.JsonStringLiteral
import com.intellij.patterns.PlatformPatterns
import com.intellij.util.ProcessingContext
import java.nio.file.Path
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Fearless-Aware 173-Champion Live Autocomplete inside `*.drift.json` Coach Packs!
 * Pressing Ctrl+Space inside `"top" | "jungle" | "mid" | "bot" | "support"` under `ourPicks`
 * or `oppExpected` filters out champions already burned under Hard Fearless rules in earlier/other
 * games, ranks starter proven comfort + role-legal meta champions first, and works 100% offline
 * using workspace `web/public/data/` or the plugin's bundled 173-champion Patch 16.24.1 model.
 */
class DRiftChampionCompletionContributor : CompletionContributor() {

    init {
        extend(
            CompletionType.BASIC,
            PlatformPatterns.psiElement().withLanguage(JsonLanguage.INSTANCE),
            object : CompletionProvider<CompletionParameters>() {
                override fun addCompletions(
                    parameters: CompletionParameters,
                    context: ProcessingContext,
                    result: CompletionResultSet
                ) {
                    val file = parameters.originalFile
                    val fileName = file.name
                    val isByName = DRiftCoachPackAnalyzer.isCoachPackFileName(fileName)
                    if (!isByName) {
                        if (!fileName.endsWith(".json", ignoreCase = true)) return
                        val chars = file.viewProvider.contents
                        if (chars.length > 512_000) return
                        if (!chars.contains("\"d_rift_coach_pack_v1\"") && !chars.contains("\"draftedge_coach_pack_v1\"")) {
                            return
                        }
                    }

                    val position = parameters.position
                    val literal = position.parent as? JsonStringLiteral ?: return
                    val prop = literal.parent as? JsonProperty ?: return
                    val roleName = prop.name
                    if (roleName !in DRiftCoachPackAnalyzer.ROLES) return

                    val sideObj = prop.parent as? JsonObject ?: return
                    val sideProp = sideObj.parent as? JsonProperty ?: return
                    val sideField = sideProp.name
                    if (sideField != "ourPicks" && sideField != "oppExpected") return
                    val gameObj = sideProp.parent as? JsonObject ?: return
                    val currentGameNum = (gameObj.findProperty("gameNumber")?.value as? JsonNumberLiteral)
                        ?.value?.toInt() ?: 1

                    val startDir = file.virtualFile
                        ?.takeIf { it.isInLocalFileSystem }
                        ?.let { runCatching { it.toNioPath().parent }.getOrNull() }
                        ?: file.project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
                    val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(startDir)
                    val model = (dataDir?.let { DRiftCoachPackAnalyzer.loadDraftModel(it) }
                        ?: DRiftCoachPackAnalyzer.loadBundledDraftModel()) ?: return

                    val originalText = file.text
                    val pack = DRiftCoachPackAnalyzer.parseCoachPack(originalText)

                    // Collect every champion already burned in other games or other slots of this game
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
