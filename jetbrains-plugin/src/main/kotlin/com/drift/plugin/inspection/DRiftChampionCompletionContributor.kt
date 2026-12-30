package com.drift.plugin.inspection

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.intellij.codeInsight.completion.*
import com.intellij.codeInsight.lookup.LookupElement
import com.intellij.codeInsight.lookup.LookupElementBuilder
import com.intellij.icons.AllIcons
import com.intellij.json.JsonLanguage
import com.intellij.json.psi.JsonArray
import com.intellij.json.psi.JsonFile
import com.intellij.json.psi.JsonNumberLiteral
import com.intellij.json.psi.JsonObject
import com.intellij.json.psi.JsonProperty
import com.intellij.json.psi.JsonStringLiteral
import com.intellij.openapi.project.DumbAware
import com.intellij.patterns.PlatformPatterns
import com.intellij.util.ProcessingContext
import java.nio.file.Path
import java.util.Locale
import kotlin.math.roundToInt

/**
 * DumbAware, Fearless-Aware 173-Champion Live Autocomplete inside `*.drift.json` Coach Packs!
 * Pressing Ctrl+Space inside `"top" | "jungle" | "mid" | "bot" | "support"` VALUE strings under
 * `ourPicks` or `oppExpected` filters out champions already burned under Hard Fearless rules
 * (with fault-tolerant PSI fallback during mid-edit malformed JSON), ranks starter proven comfort
 * + role-legal meta champions first, handles all 19 punctuation/multi-word champions (`K'Sante`,
 * `Lee Sin`, `Dr. Mundo`, `Nunu & Willump`, etc.) cleanly, and works 100% offline.
 */
class DRiftChampionCompletionContributor : CompletionContributor(), DumbAware {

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
                    // Strictly complete JSON property VALUES, never property KEYS like `"mid"`!
                    if (prop.value !== literal) return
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

                    // Collect every champion already burned in other games or other slots of this game.
                    // Falls back to fault-tolerant PSI walk if JSON is temporarily malformed mid-edit!
                    val burned = HashSet<String>()
                    var teamId: String? = if (sideField == "ourPicks") pack?.ourTeamId else pack?.oppTeamId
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
                    } else {
                        val rootObj = (file as? JsonFile)?.topLevelValue as? JsonObject
                        if (rootObj != null) {
                            val idKey = if (sideField == "ourPicks") "ourTeamId" else "oppTeamId"
                            teamId = (rootObj.findProperty(idKey)?.value as? JsonStringLiteral)?.value
                            val plansArr = rootObj.findProperty("bo5Plans")?.value as? JsonArray
                            for (gVal in plansArr?.valueList.orEmpty()) {
                                val gObj = gVal as? JsonObject ?: continue
                                val gNum = (gObj.findProperty("gameNumber")?.value as? JsonNumberLiteral)
                                    ?.value?.toInt() ?: -1
                                for (sf in listOf("ourPicks", "oppExpected")) {
                                    val sObj = gObj.findProperty(sf)?.value as? JsonObject ?: continue
                                    for (rp in sObj.propertyList) {
                                        if (gNum == currentGameNum && sf == sideField && rp.name == roleName) continue
                                        val chVal = (rp.value as? JsonStringLiteral)?.value?.trim().orEmpty()
                                        if (chVal.isNotEmpty() && !chVal.contains(CompletionUtilCore.DUMMY_IDENTIFIER_TRIMMED)) {
                                            burned.add(chVal)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    val teamDossier = if (!teamId.isNullOrBlank()) {
                        DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, teamId)
                    } else null
                    val starterPoolMap = teamDossier?.activeLineup?.get(roleName)?.pool
                        ?.associateBy { it.champion } ?: emptyMap()

                    // Full-literal prefix matcher + clean replacement InsertHandler (handles mid-token edits too!)
                    val rawLit = literal.text
                    val contentStart = literal.textRange.startOffset + (if (rawLit.startsWith("\"")) 1 else 0)
                    val fullPrefix = (if (rawLit.startsWith("\"")) rawLit.substring(1) else rawLit)
                        .substringBefore(CompletionUtilCore.DUMMY_IDENTIFIER_TRIMMED)
                        .substringBefore('"')
                    val customResult = result.withPrefixMatcher(PlainPrefixMatcher(fullPrefix, true))
                    val fullLiteralInsertHandler = InsertHandler<LookupElement> { insCtx, item ->
                        val docText = insCtx.document.charsSequence
                        val start = minOf(contentStart, insCtx.startOffset).coerceAtLeast(0)
                        var scanEnd = insCtx.tailOffset.coerceAtLeast(start)
                        while (scanEnd < docText.length && docText[scanEnd] != '"' && docText[scanEnd] != '\n' && docText[scanEnd] != '\r') {
                            scanEnd++
                        }
                        val inserted = item.lookupString
                        insCtx.document.replaceString(start, scanEnd, inserted)
                        insCtx.editor.caretModel.moveToOffset(start + inserted.length)
                    }

                    val roleUpper = roleName.uppercase(Locale.ROOT)
                    for ((champName, cm) in model.champions) {
                        if (champName in burned) continue
                        val roleProb = cm.roleProbs[roleName] ?: 0.0
                        val poolHit = starterPoolMap[champName]
                        val isZeroWinTrap = DRiftCoachPackAnalyzer.isZeroWinTrap(poolHit)
                        val isComfort = poolHit != null && poolHit.games >= 3 && poolHit.rawWr >= 0.45 && !isZeroWinTrap
                        val isRoleLegal = roleProb >= 0.10 || (poolHit != null && poolHit.games >= 2 && !isZeroWinTrap)

                        val priority = (if (isZeroWinTrap) -500.0 else if (isComfort) 2000.0 else if (isRoleLegal) 1000.0 else 0.0) +
                            roleProb * 400.0 +
                            cm.patchPresence * 250.0 +
                            (if (isZeroWinTrap) 0.0 else (poolHit?.games?.toDouble() ?: 0.0) * 18.0) +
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
                            .withInsertHandler(fullLiteralInsertHandler)

                        customResult.addElement(PrioritizedLookupElement.withPriority(element, priority))
                    }
                }
            }
        )
    }
}
