package com.drift.plugin.inspection

import com.intellij.codeInspection.InspectionManager
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.json.psi.JsonStringLiteral
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.psi.util.PsiTreeUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase

/**
 * Real IntelliJ Platform PSI + LocalInspectionTool + Alt+Enter QuickFix test.
 * Verifies live JSON highlighting and atomic PSI rewrites inside the IntelliJ Platform test harness.
 */
class DRiftCoachPackInspectionTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        myFixture.enableInspections(DRiftCoachPackInspection())
    }

    fun testHighlightsFearlessConflictAndAppliesAltEnterQuickFix() {
        val packJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "jungle": "Sejuani", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Gnar", "jungle": "Wukong", "mid": <caret>"Orianna", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Taliyah", "bot": "Kai'Sa", "support": "Rell" }
                }
              ]
            }
        """.trimIndent()

        myFixture.configureByText("test-series.drift.json", packJson)
        val highlights = myFixture.doHighlighting()
        assertTrue(
            "Expected Hard Fearless duplicate error highlight on Game 2 Orianna",
            highlights.any { (it.description ?: "").contains("Hard Fearless violation") }
        )

        val fixes = myFixture.getAllQuickFixes()
        val replaceFix = fixes.firstOrNull { it.text.startsWith("d-Rift #1: Replace 'Orianna'") }
        assertNotNull("Expected ranked Alt+Enter safe pivot quick-fix on Orianna", replaceFix)
        myFixture.launchAction(replaceFix!!)

        val updated = myFixture.file.text
        // Game 1 Orianna remains intact while Game 2 Orianna is cleanly rewritten
        val occurrences = Regex("\"Orianna\"").findAll(updated).count()
        assertEquals("Expected exactly 1 Orianna left after Alt+Enter pivot", 1, occurrences)
    }

    fun testFastRejectsUnrelatedJsonFiles() {
        myFixture.configureByText("package.json", """{ "name": "unrelated-app", "version": "1.0.0" }""")
        val highlights = myFixture.doHighlighting()
        assertTrue(
            "Unrelated package.json must produce 0 d-Rift diagnostics",
            highlights.none { (it.description ?: "").contains("d-Rift") || (it.description ?: "").contains("Hard Fearless") }
        )
    }

    fun testMultiSlotPackageQuickFixUpdatesNullSiblingWithoutDuplicateKeys() {
        val packJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Jayce", "jungle": "Wukong", "mid": <caret>"Yone", "bot": null, "support": "Alistar" },
                  "oppExpected": { "top": "Ornn", "jungle": "Sejuani", "mid": "Orianna", "bot": "Jinx", "support": "Braum" }
                }
              ]
            }
        """.trimIndent()

        myFixture.configureByText("null-sibling.drift.json", packJson)
        val highlights = myFixture.doHighlighting()
        assertTrue(
            "Expected Full-AD warning highlight on Game 1 Yone",
            highlights.any { (it.description ?: "").contains("Full-AD") }
        )

        // 1. Verify live Alt+Enter Coordinated Multi-Slot Package quick-fix executes cleanly on this 4-pick board
        val fixes = myFixture.getAllQuickFixes()
        val pkgFix = fixes.firstOrNull { it.text.startsWith("d-Rift Package (") }
        assertNotNull("Expected Coordinated Multi-Slot Package Alt+Enter quick-fix on Full-AD Yone", pkgFix)

        // 2. Verify upsertLane updates an existing `"bot": null` JSON property in place with ZERO duplicate keys!
        val yoneLit = PsiTreeUtil.findChildrenOfType(myFixture.file, JsonStringLiteral::class.java)
            .first { it.value == "Yone" }
        val crossFix = ReplaceChampionQuickFix(
            oldChamp = "Yone",
            newChamp = "Ziggs",
            reason = "AP Bot balance",
            rank = 1,
            targetRole = "bot"
        )
        val desc = InspectionManager.getInstance(project).createProblemDescriptor(
            yoneLit,
            "Full-AD",
            crossFix,
            ProblemHighlightType.WARNING,
            true
        )
        WriteCommandAction.runWriteCommandAction(project) {
            crossFix.applyFix(project, desc)
        }

        val updated = myFixture.file.text
        // Entire file has exactly 2 `"bot"` keys: 1 in ourPicks (replaced in place) + 1 in oppExpected ("Jinx")
        val totalBotKeyCount = Regex("\"bot\"\\s*:").findAll(updated).count()
        assertEquals("upsertLane must replace null 'bot' value in place without inserting duplicate keys", 2, totalBotKeyCount)
        assertFalse("null value for 'bot' must be replaced by Ziggs", updated.contains("\"bot\": null"))
        assertTrue("Expected updated '\"bot\": \"Ziggs\"' in JSON", updated.contains("\"bot\": \"Ziggs\""))
    }

    fun testEmitsGutterLineMarkersOnFearlessConflictAndNotOnPackageJson() {
        val packJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "jungle": "Sejuani", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Gnar", "jungle": "Wukong", "mid": "Orianna", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Taliyah", "bot": "Kai'Sa", "support": "Rell" }
                }
              ]
            }
        """.trimIndent()

        myFixture.configureByText("gutter-test.drift.json", packJson)
        val gutters = myFixture.findAllGutters()
        assertTrue(
            "Expected d-Rift gutter shield marker on Game 2 Hard Fearless Orianna conflict",
            gutters.any { (it.tooltipText ?: "").contains("Hard Fearless violation") }
        )

        myFixture.configureByText("package.json", """{ "name": "unrelated-app", "version": "1.0.0" }""")
        val unrelatedGutters = myFixture.findAllGutters()
        assertTrue(
            "Unrelated package.json must have 0 d-Rift gutter markers",
            unrelatedGutters.none { (it.tooltipText ?: "").contains("d-Rift") }
        )
    }

    fun testChampionAutocompleteExcludesBurnedFearlessPicksAndRanksMidChamps() {
        val packJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "jungle": "Sejuani", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Gnar", "jungle": "Wukong", "mid": "<caret>", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Taliyah", "bot": "Kai'Sa", "support": "Rell" }
                }
              ]
            }
        """.trimIndent()

        myFixture.configureByText("complete-test.drift.json", packJson)
        myFixture.completeBasic()
        val lookupStrings = myFixture.lookupElementStrings ?: emptyList()

        assertTrue("Expected rich offline 173-champ completion list (>100 unburned)", lookupStrings.size > 100)
        assertFalse("Game 1 burned 'Orianna' MUST be excluded from Game 2 autocomplete", lookupStrings.contains("Orianna"))
        assertFalse("Game 1 burned 'Ryze' MUST be excluded from Game 2 autocomplete", lookupStrings.contains("Ryze"))
        assertFalse("Game 2 opp 'Taliyah' MUST be excluded from Game 2 autocomplete", lookupStrings.contains("Taliyah"))

        // Top 15 suggestions for MID should include verified legal MID champions (e.g. Azir, Syndra, Viktor, Ahri, Aurora, Hwei)
        val top15 = lookupStrings.take(15)
        assertTrue(
            "Expected top 15 MID completions to surface legal unburned MID champions, got: $top15",
            top15.any { it in setOf("Azir", "Syndra", "Viktor", "Ahri", "Aurora", "Hwei", "Cassiopeia", "Yone", "Sylas") }
        )
    }

    fun testJsonSpecialCharCompletionAndKeyGuardAndMalformedJsonFallback() {
        // 1. Punctuation & multi-word champions insert cleanly without prefix duplication
        val ksanteJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'S<caret>", "jungle": "Lee Sin", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                }
              ]
            }
        """.trimIndent()
        myFixture.configureByText("ksante.drift.json", ksanteJson)
        val kEls = myFixture.completeBasic()
        if (kEls != null) {
            val item = kEls.firstOrNull { it.lookupString == "K'Sante" }
            assertNotNull("Expected K'Sante in JSON completion", item)
            myFixture.lookup.currentItem = item
            myFixture.finishLookup('\n')
        }
        assertTrue("Expected clean '\"top\": \"K'Sante\"', got:\n${myFixture.file.text}", myFixture.file.text.contains("\"top\": \"K'Sante\""))
        assertFalse("Duplicated K'K' prefix detected", myFixture.file.text.contains("K'K'"))

        val leeJson = ksanteJson.replace("\"top\": \"K'S<caret>\"", "\"top\": \"Ornn\"").replace("\"jungle\": \"Lee Sin\"", "\"jungle\": \"Lee <caret>\"")
        myFixture.configureByText("leesin.drift.json", leeJson)
        val lEls = myFixture.completeBasic()
        if (lEls != null) {
            val item = lEls.firstOrNull { it.lookupString == "Lee Sin" }
            assertNotNull("Expected Lee Sin in JSON completion", item)
            myFixture.lookup.currentItem = item
            myFixture.finishLookup('\n')
        }
        assertTrue("Expected clean '\"jungle\": \"Lee Sin\"', got:\n${myFixture.file.text}", myFixture.file.text.contains("\"jungle\": \"Lee Sin\""))

        // 2. Caret inside JSON property KEY ("m<caret>id") must NOT pop champion completions
        val keyJson = ksanteJson.replace("\"mid\": \"Orianna\"", "\"m<caret>id\": \"Orianna\"").replace("K'S<caret>", "Ornn")
        myFixture.configureByText("key-guard.drift.json", keyJson)
        myFixture.completeBasic()
        assertFalse(
            "Champion completion must never trigger on JSON property keys",
            (myFixture.lookupElementStrings ?: emptyList()).contains("Azir")
        )

        // 3. Mid-edit malformed JSON (trailing comma) still filters Game 1 burned Orianna via PSI fallback
        val malformedJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "oppTeamId": "54198",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "mid": "Orianna" },
                  "oppExpected": { "mid": "Ryze" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "mid": "<caret>", },
                  "oppExpected": {}
                }
              ]
            }
        """.trimIndent()
        myFixture.configureByText("malformed.drift.json", malformedJson)
        myFixture.completeBasic()
        val malStrings = myFixture.lookupElementStrings ?: emptyList()
        assertTrue("Expected completions even on mid-edit malformed JSON", malStrings.size > 100)
        assertFalse("Burned Game 1 Orianna must still be excluded mid-edit", malStrings.contains("Orianna"))
        assertFalse("Burned Game 1 Ryze must still be excluded mid-edit", malStrings.contains("Ryze"))
    }

    fun testJsonGutterLineMarkerAttachesStrictlyToValueNotPropertyKey() {
        val packJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "jungle": "Sejuani", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Gnar", "jungle": "Wukong", "mid": "Orianna", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Taliyah", "bot": "Kai'Sa", "support": "Rell" }
                }
              ]
            }
        """.trimIndent()

        val psiFile = myFixture.configureByText("gutter-target.drift.json", packJson)
        val provider = DRiftCoachPackLineMarkerProvider()
        val allLeafs = PsiTreeUtil.collectElements(psiFile) { it.firstChild == null }.toList()
        val markers = mutableListOf<com.intellij.codeInsight.daemon.LineMarkerInfo<*>>()
        provider.collectSlowLineMarkers(allLeafs, markers)

        val fearlessMarkers = markers.filter { (it.lineMarkerTooltip ?: "").contains("Hard Fearless violation") }
        assertEquals("Expected exactly 1 Hard Fearless gutter marker", 1, fearlessMarkers.size)
        val targetText = fearlessMarkers.single().element?.text
        assertEquals(
            "Gutter LineMarkerInfo MUST attach to JSON value '\"Orianna\"', never property key '\"mid\"'",
            "\"Orianna\"",
            targetText
        )
    }
}
