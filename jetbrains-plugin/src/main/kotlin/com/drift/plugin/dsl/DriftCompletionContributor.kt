package com.drift.plugin.dsl

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.intellij.codeInsight.completion.*
import com.intellij.codeInsight.lookup.LookupElement
import com.intellij.codeInsight.lookup.LookupElementBuilder
import com.intellij.icons.AllIcons
import com.intellij.openapi.project.DumbAware
import com.intellij.patterns.PlatformPatterns
import com.intellij.psi.util.PsiTreeUtil
import com.intellij.util.ProcessingContext
import java.nio.file.Path
import java.util.Locale
import kotlin.math.roundToInt

/**
 * 100% offline, DumbAware, Fearless-aware 173-champion `Ctrl+Space` autocomplete for custom `.drift` files.
 * Excludes champions already burned in prior/other games, ranks starter proven comfort + role-legal
 * active-patch champions first, and handles all 19 multi-word/punctuation champions (`K'Sante`,
 * `Kai'Sa`, `Rek'Sai`, `Lee Sin`, `Jarvan IV`, `Dr. Mundo`, `Renata Glasc`, `Nunu & Willump`, etc.)
 * via full-token prefix matching and clean full-token replacement without duplication.
 */
class DriftCompletionContributor : CompletionContributor(), DumbAware {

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
                    val tokType = pos.node?.elementType

                    val startDir = driftFile.virtualFile
                        ?.takeIf { it.isInLocalFileSystem }
                        ?.let { runCatching { it.toNioPath().parent }.getOrNull() }
                        ?: driftFile.project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
                    val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(startDir)

                    // Team-name autocomplete on `match <caret>` / `match Cloud9 vs <caret>`
                    if (tokType == DriftTokenTypes.TEAM_NAME) {
                        val rawTok = pos.text
                        val dummyIdx = rawTok.indexOf(CompletionUtilCore.DUMMY_IDENTIFIER_TRIMMED)
                        val fullPrefix = (if (dummyIdx >= 0) rawTok.substring(0, dummyIdx) else rawTok).trimStart()
                        val tokenStartOffset = pos.textRange.startOffset
                        val customResult = result.withPrefixMatcher(PlainPrefixMatcher(fullPrefix, true))
                        val teamInsertHandler = InsertHandler<LookupElement> { insCtx, item ->
                            val docText = insCtx.document.charsSequence
                            val start = minOf(tokenStartOffset, insCtx.startOffset).coerceAtLeast(0)
                            var scanEnd = insCtx.tailOffset.coerceAtLeast(start)
                            while (scanEnd < docText.length && docText[scanEnd] != '\n' && docText[scanEnd] != '\r' && docText[scanEnd] != '#') {
                                if ((docText[scanEnd] == ' ' || docText[scanEnd] == '\t') &&
                                    scanEnd + 3 <= docText.length &&
                                    docText.subSequence(scanEnd + 1, scanEnd + 3).toString().equals("vs", ignoreCase = true) &&
                                    (scanEnd + 3 == docText.length || docText[scanEnd + 3].isWhitespace())
                                ) {
                                    break
                                }
                                scanEnd++
                            }
                            while (scanEnd > insCtx.tailOffset && (docText[scanEnd - 1] == ' ' || docText[scanEnd - 1] == '\t')) {
                                scanEnd--
                            }
                            val inserted = item.lookupString
                            insCtx.document.replaceString(start, scanEnd, inserted)
                            insCtx.editor.caretModel.moveToOffset(start + inserted.length)
                        }
                        val seenTeams = LinkedHashSet<String>()
                        for (tName in listOf(
                            "Cloud9 Kia", "LYON", "FlyQuest", "Team Liquid Alienware", "Shopify Rebellion",
                            "Dignitas", "Sentinels", "Disguised", "G2 Esports", "Karmine Corp", "Fnatic",
                            "Movistar KOI", "Team Vitality", "GIANTX", "Team Heretics", "SK Gaming", "Shifters",
                            "Natus Vincere", "T1", "Gen.G Esports", "Hanwha Life Esports", "KT Rolster",
                            "Dplus KIA", "BNK FearX", "DRX", "NONGSHIM RED FORCE", "OKSavingsBank BRION",
                            "DN FREECS", "100 Thieves", "Vivo Keyd Stars", "FURIA", "LOUD", "Pain Gaming",
                            "RED Kalunga", "Isurus", "LEVIATÁN", "Fluxo W7M", "Rogue", "Los Ratones",
                            "Karmine Corp Blue", "Maryville University", "Zeu5 Esports", "Cupid Esports", "Fuego"
                        )) {
                            if (seenTeams.add(tName)) {
                                val el = LookupElementBuilder.create(tName)
                                    .withIcon(AllIcons.Nodes.Module)
                                    .withTypeText("Pro Team", true)
                                    .withInsertHandler(teamInsertHandler)
                                customResult.addElement(PrioritizedLookupElement.withPriority(el, 1500.0))
                            }
                        }
                        return
                    }

                    // Never fire champion autocomplete when the caret is editing a ROLE_KEYWORD (e.g. `m<caret>id`)
                    if (tokType != DriftTokenTypes.CHAMPION_NAME) return
                    val rolePick = PsiTreeUtil.getParentOfType(pos, DriftRolePick::class.java, false) ?: return
                    val roleName = rolePick.canonicalRole ?: return
                    val gameLine = rolePick.gameLine ?: return
                    val currentGameNum = gameLine.gameNumber ?: 1
                    val sideField = gameLine.sideField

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
                    val teamDossier = if (!teamId.isNullOrBlank()) {
                        DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, teamId)
                    } else null
                    val starterPoolMap = teamDossier?.activeLineup?.get(roleName)?.pool
                        ?.associateBy { it.champion } ?: emptyMap()

                    // Full-token prefix matcher + clean full-token InsertHandler (handles mid-token edits too!)
                    val rawTok = pos.text
                    val dummyIdx = rawTok.indexOf(CompletionUtilCore.DUMMY_IDENTIFIER_TRIMMED)
                    val fullPrefix = (if (dummyIdx >= 0) rawTok.substring(0, dummyIdx) else rawTok).trimStart()
                    val tokenStartOffset = pos.textRange.startOffset
                    val customResult = result.withPrefixMatcher(PlainPrefixMatcher(fullPrefix, true))
                    val fullTokenInsertHandler = InsertHandler<LookupElement> { insCtx, item ->
                        val docText = insCtx.document.charsSequence
                        val start = minOf(tokenStartOffset, insCtx.startOffset).coerceAtLeast(0)
                        var scanEnd = insCtx.tailOffset.coerceAtLeast(start)
                        while (scanEnd < docText.length && docText[scanEnd] != '|' && docText[scanEnd] != '\n' && docText[scanEnd] != '\r' && docText[scanEnd] != '#') {
                            scanEnd++
                        }
                        while (scanEnd > insCtx.tailOffset && (docText[scanEnd - 1] == ' ' || docText[scanEnd - 1] == '\t')) {
                            scanEnd--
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
                            .withInsertHandler(fullTokenInsertHandler)

                        customResult.addElement(PrioritizedLookupElement.withPriority(element, priority))
                    }
                }
            }
        )
    }
}
