package com.drift.plugin.dsl

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.DiagnosticCode
import com.intellij.ide.structureView.TreeBasedStructureViewBuilder
import com.intellij.psi.tree.IElementType
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.nio.file.Files
import java.nio.file.Path

/**
 * Real IntelliJ Platform `BasePlatformTestCase` verification suite for the custom `.drift` DSL:
 *   1. `DriftLexer` tokenization (comments, keywords, multi-word team/champion names like K'Sante & Jarvan IV)
 *   2. `DriftParser` real hierarchical PSI tree (`DriftFile` -> `DriftMatchHeader`, `DriftGameLine`, `DriftRolePick`)
 *   3. `DriftSyntaxHighlighter` & `DriftColorSettingsPage`
 *   4. `DriftStructureViewFactory` Match -> Game 1..5 -> Role tree
 *   5. `DriftAnnotator` + `Alt+Enter` single-slot AND multi-slot coordinated package PSI rewrites
 *   6. `DriftLineMarkerProvider` red/amber leaf-token gutter markers
 *   7. `DriftCompletionContributor` offline 173-champ Fearless-aware role-ranked `Ctrl+Space` completion
 *   8. `DRiftCoachPackAnalyzer.analyzeDriftDsl` on `examples/c9-vs-lyon-bo5.drift`
 */
class DriftDslLanguageTest : BasePlatformTestCase() {

    fun testDriftLexerTokenizesMultiWordTeamsChampsAndComments() {
        val sample = """
            # d-Rift Bo5 Hard Fearless Series Plan
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jgl Jarvan IV | mid Orianna | bot Kai'Sa | sup Nunu & Willump
            opp  1: top Dr. Mundo | jgl Lee Sin | mid Aurelion Sol | bot Miss Fortune | sup Renata Glasc
        """.trimIndent()

        val lexer = DriftLexer()
        lexer.start(sample, 0, sample.length, DriftLexer.STATE_LINE_START)
        val tokens = mutableListOf<Pair<IElementType, String>>()
        while (lexer.tokenType != null) {
            tokens.add(lexer.tokenType!! to sample.substring(lexer.tokenStart, lexer.tokenEnd))
            lexer.advance()
        }

        assertTrue("Expected COMMENT token", tokens.any { it.first == DriftTokenTypes.COMMENT })
        assertTrue("Expected MATCH_KEYWORD", tokens.any { it.first == DriftTokenTypes.MATCH_KEYWORD && it.second == "match" })
        assertTrue("Expected VS_KEYWORD", tokens.any { it.first == DriftTokenTypes.VS_KEYWORD && it.second == "vs" })
        assertEquals(
            listOf("Cloud9 Kia", "LYON"),
            tokens.filter { it.first == DriftTokenTypes.TEAM_NAME }.map { it.second }
        )
        val champs = tokens.filter { it.first == DriftTokenTypes.CHAMPION_NAME }.map { it.second }
        assertEquals(
            listOf(
                "K'Sante", "Jarvan IV", "Orianna", "Kai'Sa", "Nunu & Willump",
                "Dr. Mundo", "Lee Sin", "Aurelion Sol", "Miss Fortune", "Renata Glasc"
            ),
            champs
        )
        assertEquals(10, tokens.count { it.first == DriftTokenTypes.ROLE_KEYWORD })
        assertEquals(8, tokens.count { it.first == DriftTokenTypes.PIPE })
    }

    fun testDriftParserBuildsRealPsiTree() {
        val dsl = """
            # Sample Bo5
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jgl Sejuani | mid Orianna | bot Ezreal | sup Karma
            opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
            game 2: top Gnar | jgl Wukong | mid Azir | bot Corki | sup Alistar
        """.trimIndent()

        val psiFile = myFixture.configureByText("series.drift", dsl)
        assertTrue("Expected DriftFile PSI root, got ${psiFile.javaClass}", psiFile is DriftFile)
        val driftFile = psiFile as DriftFile

        val hdr = driftFile.getMatchHeader()
        assertNotNull("Expected DriftMatchHeader PSI node", hdr)
        assertEquals("Cloud9 Kia", hdr!!.ourTeamName)
        assertEquals("LYON", hdr.oppTeamName)

        val lines = driftFile.getGameLines()
        assertEquals(3, lines.size)

        assertFalse(lines[0].isOpponent)
        assertEquals(1, lines[0].gameNumber)
        assertEquals("ourPicks", lines[0].sideField)
        assertEquals(5, lines[0].rolePicks.size)
        assertEquals("K'Sante", lines[0].findRolePick("top")?.championName)
        assertEquals("Sejuani", lines[0].findRolePick("jungle")?.championName)
        assertEquals("Karma", lines[0].findRolePick("support")?.championName)

        assertTrue(lines[1].isOpponent)
        assertEquals(1, lines[1].gameNumber)
        assertEquals("oppExpected", lines[1].sideField)
        assertEquals("Nautilus", lines[1].findRolePick("support")?.championName)

        assertFalse(lines[2].isOpponent)
        assertEquals(2, lines[2].gameNumber)
        assertEquals("Azir", lines[2].findRolePick("mid")?.championName)
    }

    fun testSyntaxHighlighterAndColorSettingsPage() {
        val hl = DriftSyntaxHighlighter()
        assertEquals(DriftHighlighterKeys.COMMENT, hl.getTokenHighlights(DriftTokenTypes.COMMENT).single())
        assertEquals(DriftHighlighterKeys.KEYWORD, hl.getTokenHighlights(DriftTokenTypes.MATCH_KEYWORD).single())
        assertEquals(DriftHighlighterKeys.KEYWORD, hl.getTokenHighlights(DriftTokenTypes.GAME_KEYWORD).single())
        assertEquals(DriftHighlighterKeys.ROLE, hl.getTokenHighlights(DriftTokenTypes.ROLE_KEYWORD).single())
        assertEquals(DriftHighlighterKeys.TEAM_NAME, hl.getTokenHighlights(DriftTokenTypes.TEAM_NAME).single())
        assertEquals(DriftHighlighterKeys.CHAMPION_NAME, hl.getTokenHighlights(DriftTokenTypes.CHAMPION_NAME).single())

        val page = DriftColorSettingsPage()
        assertTrue(page.attributeDescriptors.size >= 7)
        assertTrue(page.demoText.contains("match Cloud9 Kia vs LYON"))
    }

    fun testStructureViewBuildsMatchGameAndRoleHierarchy() {
        val dsl = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jgl Sejuani | mid Orianna | bot Ezreal | sup Karma
            opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
        """.trimIndent()

        val psiFile = myFixture.configureByText("structure.drift", dsl)
        val builder = DriftStructureViewFactory().getStructureViewBuilder(psiFile)
        assertTrue("Expected TreeBasedStructureViewBuilder", builder is TreeBasedStructureViewBuilder)
        val model = (builder as TreeBasedStructureViewBuilder).createStructureViewModel(myFixture.editor)
        val root = model.root
        assertEquals("Cloud9 Kia vs LYON", root.presentation.presentableText)

        val topChildren = root.children
        assertEquals(3, topChildren.size) // MatchHeader + Game 1 Our + Game 1 Opp
        assertEquals("Cloud9 Kia vs LYON", topChildren[0].presentation.presentableText)
        assertEquals("Game 1 — Our Picks", topChildren[1].presentation.presentableText)
        assertEquals("Game 1 — Opp Expected", topChildren[2].presentation.presentableText)

        val g1Roles = topChildren[1].children
        assertEquals(5, g1Roles.size)
        assertEquals("TOP: K'Sante", g1Roles[0].presentation.presentableText)
        assertEquals("JUNGLE: Sejuani", g1Roles[1].presentation.presentableText)
        assertEquals("SUPPORT: Karma", g1Roles[4].presentation.presentableText)
    }

    fun testAnnotatorHighlightsFearlessErrorAndAppliesSingleSlotAltEnterRewrite() {
        val dsl = """
            # Fearless conflict demo
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jgl Sejuani | mid Orianna | bot Ezreal | sup Karma
            opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
            game 2: top Gnar | jgl Wukong | mid <caret>Orianna | bot Corki | sup Alistar
            opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell
        """.trimIndent()

        myFixture.configureByText("fearless-conflict.drift", dsl)
        val highlights = myFixture.doHighlighting()
        assertTrue(
            "Expected Hard Fearless error squiggle on Game 2 Orianna",
            highlights.any { (it.description ?: "").contains("Hard Fearless violation") }
        )

        val fixes = myFixture.getAllQuickFixes()
        val pivotFix = fixes.firstOrNull { it.text.startsWith("d-Rift #1: Replace 'Orianna'") }
        assertNotNull("Expected Alt+Enter single-slot safe pivot intention on Orianna", pivotFix)
        myFixture.launchAction(pivotFix!!)

        val updated = myFixture.file.text
        val occurrences = Regex("\\bOrianna\\b").findAll(updated).count()
        assertEquals("Expected Game 1 Orianna preserved and Game 2 Orianna rewritten", 1, occurrences)
        assertTrue("Expected Game 2 line structure preserved", updated.contains("game 2: top Gnar | jgl Wukong | mid "))
    }

    fun testAnnotatorAppliesMultiSlotCoordinatedPackageAltEnterRewriteOnDrift() {
        val dsl = """
            match Cloud9 Kia vs LYON
            game 1: top Jayce | jgl Wukong | mid <caret>Yone | sup Alistar
            opp  1: top Ornn | jgl Sejuani | mid Orianna | bot Jinx | sup Braum
        """.trimIndent()

        myFixture.configureByText("full-ad-package.drift", dsl)
        val highlights = myFixture.doHighlighting()
        assertTrue(
            "Expected Full-AD warning highlight on Game 1 Yone",
            highlights.any { (it.description ?: "").contains("Full-AD") }
        )

        val fixes = myFixture.getAllQuickFixes()
        val pkgFix = fixes.firstOrNull { it.text.startsWith("d-Rift Package (") }
        assertNotNull("Expected Multi-Slot Coordinated Package Alt+Enter intention on .drift Full-AD Yone", pkgFix)
        myFixture.launchAction(pkgFix!!)

        val updated = myFixture.file.text
        assertFalse("Multi-slot Alt+Enter rewrite must modify .drift text", updated == dsl.replace("<caret>", ""))
        val parsed = DRiftCoachPackAnalyzer.parseDriftDsl(updated)
        assertNotNull(parsed)
        assertTrue(
            "Multi-slot rewrite should preserve valid parsed game 1 picks (>= 4 slots)",
            (parsed!!.bo5Plans.firstOrNull()?.ourPicks?.size ?: 0) >= 4
        )
    }

    fun testDriftLineMarkerProviderEmitsLeafTokenGutterMarkers() {
        val dsl = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jgl Sejuani | mid Orianna | bot Ezreal | sup Karma
            opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
            game 2: top Gnar | jgl Wukong | mid Orianna | bot Corki | sup Alistar
            opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell
        """.trimIndent()

        myFixture.configureByText("gutter.drift", dsl)
        val gutters = myFixture.findAllGutters()
        assertTrue(
            "Expected d-Rift (.drift) gutter icon on Game 2 Hard Fearless Orianna conflict",
            gutters.any { (it.tooltipText ?: "").contains("Hard Fearless violation") }
        )
    }

    fun testDriftCompletionExcludesBurnedFearlessChampsAndRanksRoleChamps() {
        val dsl = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jgl Sejuani | mid Orianna | bot Ezreal | sup Karma
            opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
            game 2: top Gnar | jgl Wukong | mid <caret> | bot Corki | sup Alistar
            opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell
        """.trimIndent()

        myFixture.configureByText("complete.drift", dsl)
        myFixture.completeBasic()
        val lookupStrings = myFixture.lookupElementStrings ?: emptyList()

        assertTrue("Expected offline 173-champ .drift completion list (>100 unburned)", lookupStrings.size > 100)
        assertFalse("Burned Game 1 Orianna must be excluded from .drift Game 2 completion", lookupStrings.contains("Orianna"))
        assertFalse("Burned Game 1 Ryze must be excluded from .drift Game 2 completion", lookupStrings.contains("Ryze"))
        assertFalse("Burned Game 2 Taliyah must be excluded from .drift Game 2 completion", lookupStrings.contains("Taliyah"))
        assertTrue(
            "Expected legal MID staples in top 15 .drift completions, got: ${lookupStrings.take(15)}",
            lookupStrings.take(15).any { it in setOf("Azir", "Syndra", "Viktor", "Ahri", "Aurora", "Hwei", "Cassiopeia", "Yone", "Sylas") }
        )
    }

    fun testExampleDriftFileAnalyzesCleanlyWithRealConflictsAndWarnings() {
        val cwd = Path.of("").toAbsolutePath()
        val examplePath = listOf(
            cwd.resolve("../examples/c9-vs-lyon-bo5.drift"),
            cwd.resolve("examples/c9-vs-lyon-bo5.drift")
        ).firstOrNull { Files.isRegularFile(it) }
        assertNotNull("examples/c9-vs-lyon-bo5.drift must exist in repo", examplePath)

        val dslText = Files.readString(examplePath!!)
        val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(examplePath.parent)
        val report = DRiftCoachPackAnalyzer.analyzeDriftDsl(dslText, dataDir)
        assertNotNull("Expected valid CoachPackAnalysisReport from examples/c9-vs-lyon-bo5.drift", report)
        assertEquals("47351", report!!.pack.ourTeamId)
        assertEquals("54198", report.pack.oppTeamId)
        assertEquals(5, report.pack.bo5Plans.size)
        assertTrue(
            "Expected Game 3 Orianna Hard Fearless error in examples/c9-vs-lyon-bo5.drift",
            report.diagnostics.any {
                it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT && it.gameNumber == 3 && it.champion == "Orianna"
            }
        )
        assertTrue(
            "Expected Game 2 Nocturne ban-risk warning in examples/c9-vs-lyon-bo5.drift",
            report.diagnostics.any {
                it.code == DiagnosticCode.DRIFT_BAN_RISK && it.gameNumber == 2 && it.champion == "Nocturne"
            }
        )
    }

    fun testSpecialCharAndMultiWordCompletionInsertsCleanlyWithoutDuplication() {
        val cases = listOf(
            Triple("top K'S<caret>", "K'Sante", "top K'Sante"),
            Triple("jg Lee <caret>", "Lee Sin", "jg Lee Sin"),
            Triple("top Dr. <caret>", "Dr. Mundo", "top Dr. Mundo"),
            Triple("jg Nunu & <caret>", "Nunu & Willump", "jg Nunu & Willump"),
            Triple("bot Kai'<caret>", "Kai'Sa", "bot Kai'Sa")
        )
        for ((slotText, expectedChamp, expectedLine) in cases) {
            val dsl = "match Cloud9 Kia vs LYON\ngame 1: $slotText\n"
            myFixture.configureByText("special-${expectedChamp.filter { it.isLetter() }}.drift", dsl)
            val elements = myFixture.completeBasic()
            if (elements != null) {
                val target = elements.firstOrNull { it.lookupString == expectedChamp }
                assertNotNull("Expected '$expectedChamp' in completions for '$slotText'", target)
                myFixture.lookup.currentItem = target
                myFixture.finishLookup('\n')
            }
            val resultText = myFixture.file.text
            assertTrue(
                "Expected clean insertion '$expectedLine' without prefix duplication, got:\n$resultText",
                resultText.contains(expectedLine)
            )
            assertFalse(
                "Duplicated prefix detected in '$resultText'",
                resultText.contains("K'K'") || resultText.contains("Lee Lee") || resultText.contains("Dr. Dr.") || resultText.contains("Nunu & Nunu")
            )
        }

        // Caret on ROLE_KEYWORD itself must NOT pop champion completions
        myFixture.configureByText("role-kw-guard.drift", "match Cloud9 Kia vs LYON\ngame 1: m<caret>id Orianna\n")
        myFixture.completeBasic()
        val kwStrings = myFixture.lookupElementStrings ?: emptyList()
        assertFalse("Champion autocomplete must not fire on ROLE_KEYWORD", kwStrings.contains("Azir"))
    }

    fun testDriftLexerAndParserHandleJgAliasAndEmitRealSyntaxAndStructuralDiagnostics() {
        // 1. `jg` alias resolves to `jungle` cleanly
        val jgFile = myFixture.configureByText(
            "jg-alias.drift",
            "match C9 vs LYON\ngame 1: top K'Sante | jg Sejuani | mid Orianna | bot Ezreal | sup Rell\n"
        ) as DriftFile
        assertEquals("Sejuani", jgFile.getGameLines().single().findRolePick("jungle")?.championName)

        // 2. `match vs LYON` must NOT put LYON into ourTeamName
        val vsOnly = myFixture.configureByText("vs-only.drift", "match vs LYON\ngame 1: top Ornn\n") as DriftFile
        assertNull("ourTeamName must be null when missing before 'vs'", vsOnly.getMatchHeader()?.ourTeamName)
        assertEquals("LYON", vsOnly.getMatchHeader()?.oppTeamName)

        // 3. Structural & syntax errors surface visibly in editor highlighting
        val broken = """
            game 1: top K'Sante | top Gnar | jg
            game 1: mid Orianna
            game 7: top Ornn
            badline here
        """.trimIndent()
        myFixture.configureByText("structural-errors.drift", broken)
        val highlights = myFixture.doHighlighting()
        val msgs = highlights.mapNotNull { it.description }
        assertTrue("Expected missing match header warning, got: $msgs", msgs.any { it.contains("Missing 'match") })
        assertTrue("Expected duplicate role error, got: $msgs", msgs.any { it.contains("Duplicate role 'TOP'") })
        assertTrue("Expected empty champion slot warning, got: $msgs", msgs.any { it.contains("Empty champion slot") })
        assertTrue("Expected duplicate game 1 line error, got: $msgs", msgs.any { it.contains("Duplicate 'game 1:'") })
        assertTrue("Expected out-of-range game 7 error, got: $msgs", msgs.any { it.contains("Invalid Bo5 game number '7'") })
        assertTrue("Expected syntax error on badline, got: $msgs", msgs.any { it.contains("Expected 'match") })

        // 4. Unknown team warning in match header
        myFixture.configureByText("unknown-team.drift", "match FakeTeamXYZ vs LYON\ngame 1: top Ornn\n")
        val teamMsgs = myFixture.doHighlighting().mapNotNull { it.description }
        assertTrue("Expected unknown team warning, got: $teamMsgs", teamMsgs.any { it.contains("Unknown team 'FakeTeamXYZ'") })
    }

    fun testMidTokenCompletionReplacesWholeTokenAndMatchHeaderCompletesTeams() {
        // 1. Mid-token champion completion replaces full champion token cleanly (no trailing garbage)
        myFixture.configureByText(
            "mid-token.drift",
            "match Cloud9 Kia vs LYON\ngame 1: top K'Sante | mid Or<caret>ianna | bot Ezreal\n"
        )
        val elements = myFixture.completeBasic()
        if (elements != null) {
            val target = elements.firstOrNull { it.lookupString == "Orianna" }
            assertNotNull("Expected 'Orianna' in mid-token completions", target)
            myFixture.lookup.currentItem = target
            myFixture.finishLookup('\n')
        }
        val midText = myFixture.file.text
        assertTrue("Expected clean 'mid Orianna | bot Ezreal', got:\n$midText", midText.contains("mid Orianna | bot Ezreal"))
        assertFalse("Mid-token trailing duplication detected in:\n$midText", midText.contains("Oriannaianna"))

        // 2. Match header team-name completion auto-inserts unique match and lists multi-match Tier-1 teams
        myFixture.configureByText("team-complete.drift", "match Clo<caret> vs LYON\ngame 1: top Ornn\n")
        myFixture.completeBasic()
        val afterUniqueTeam = myFixture.file.text
        val uniqueLookups = myFixture.lookupElementStrings ?: emptyList()
        assertTrue(
            "Expected 'Cloud9 Kia' auto-inserted or offered for 'match Clo', text:\n$afterUniqueTeam\nlookups:$uniqueLookups",
            afterUniqueTeam.contains("match Cloud9 Kia vs LYON") || uniqueLookups.contains("Cloud9 Kia")
        )
        myFixture.configureByText("team-multi.drift", "match Team <caret> vs LYON\ngame 1: top Ornn\n")
        myFixture.completeBasic()
        val multiTeams = myFixture.lookupElementStrings ?: emptyList()
        assertTrue(
            "Expected multiple Team-* entries in match header completions, got: ${multiTeams.take(10)}",
            multiTeams.contains("Team Liquid Alienware") && multiTeams.contains("Team Vitality")
        )
    }
}
