package com.drift.plugin.engine

import com.drift.plugin.model.DiagnosticCode
import com.drift.plugin.model.DiagnosticSeverity
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path

class DRiftCoachPackAnalyzerTest {

    private fun findRepoDataDir(): Path {
        val cwd = Path.of("").toAbsolutePath().normalize()
        val found = DRiftCoachPackAnalyzer.findPublicDataDir(cwd)
        assertNotNull(found, "Expected web/public/data/draft_model.json reachable from $cwd")
        return found!!
    }

    @Test
    fun `loads official GRID model with all 173 Patch 16-24-1 champions including Graves and active C9 vs LYON rosters`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)
        assertNotNull(model)
        assertEquals(173, model!!.champions.size)
        assertTrue("Graves" in model.champions)
        assertTrue("Kayle" in model.champions)
        assertTrue("Samira" in model.champions)
        assertTrue("Vel'Koz" in model.champions)
        assertEquals(1, model.champions["Ezreal"]?.waveclear, "Ezreal must have low waveclear despite range_poke=3")
        assertEquals(3, model.champions["Sivir"]?.waveclear, "Sivir must have top-tier waveclear=3")
        assertEquals(1, model.champions["Rumble"]?.frontline, "Rumble is an AP diver, not a primary tank frontline")
        assertTrue(model.champions["Ornn"]?.isTank == true)

        val c9 = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47351")
        val lyon = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "54198")
        assertNotNull(c9)
        assertNotNull(lyon)
        assertEquals("Cloud9 Kia", c9!!.teamName)
        assertEquals("IWillDominate", c9.headCoach)
        assertEquals("LYON", lyon!!.teamName)
    }

    @Test
    fun `names the roster era so match-data line-ups are not read as the reported 2027 ones`() {
        val dataDir = findRepoDataDir()
        assertEquals("2026_final (GRID match data)", DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47351")!!.rosterEra)
        val index = JsonParser.parseString(Files.readString(dataDir.resolve("teams_index.json"))).asJsonObject
        val old = index.getAsJsonArray("teams").map { it.asJsonObject }.first { !it.get("has_2026").asBoolean }
        val dossier = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, old.get("team_id").asString)
        assertEquals("2025_final (GRID match data)", dossier!!.rosterEra)
    }

    @Test
    fun `role checks read 2026 roles - Aatrox and Jayce jungle, Ziggs mid, Corki bot only`() {
        val champions = DRiftCoachPackAnalyzer.loadDraftModel(findRepoDataDir())!!.champions
        fun share(champion: String, role: String) = champions.getValue(champion).roleProbs[role] ?: 0.0
        assertTrue(share("Aatrox", "jungle") >= 0.5, "Aatrox jungle ${share("Aatrox", "jungle")}")
        assertTrue(share("Jayce", "jungle") >= 0.25, "Jayce jungle ${share("Jayce", "jungle")}")
        assertTrue(share("Ziggs", "mid") >= 0.35, "Ziggs mid ${share("Ziggs", "mid")}")
        assertTrue(share("Corki", "mid") < 0.05, "Corki mid ${share("Corki", "mid")}")
    }

    @Test
    fun `detects Hard Fearless duplicate burn, P1 ban risk, unknown champion typo, and off-role pick with safe quick-fix swaps`() {
        val dataDir = findRepoDataDir()
        val packJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "exportedAt": "2026-10-05T12:00:00Z",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "jungle": "Nocturne", "mid": "Orianna", "bot": "Ezreal", "support": "Bard" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Gnar", "jungle": "Jarvan IV", "mid": "Orianna", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Azir", "bot": "Kai'Sa", "support": "Rell" }
                },
                {
                  "gameNumber": 3,
                  "ourPicks": { "top": "Yuumi", "jungle": "Sejuani", "mid": "Oriana", "bot": "Lucian", "support": "Braum" },
                  "oppExpected": { "top": "Renekton", "jungle": "Maokai", "mid": "Taliyah", "bot": "Kalista", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()

        val report = DRiftCoachPackAnalyzer.analyze(packJson, dataDir)
        assertNotNull(report)
        val diags = report!!.diagnostics

        // 1. Hard Fearless duplicate on Game 2 Mid Orianna with safe unburned swap
        val dup = diags.find { it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT && it.champion == "Orianna" }
        assertNotNull(dup, "Expected Hard Fearless duplicate error for Game 2 Orianna")
        assertEquals(DiagnosticSeverity.ERROR, dup!!.severity)
        assertEquals(2, dup.gameNumber)
        assertNotNull(dup.suggestedSwap)
        assertNotEquals("Orianna", dup.suggestedSwap)

        // 2. High Ban Risk warning on Cloud9 Nocturne (23%+ target banned)
        val banRisk = diags.find { it.code == DiagnosticCode.DRIFT_BAN_RISK && it.champion == "Nocturne" }
        assertNotNull(banRisk, "Expected ban-risk warning for Nocturne")
        assertEquals(DiagnosticSeverity.WARNING, banRisk!!.severity)
        assertNotNull(banRisk.suggestedSwap)

        // 3. Unknown champion typo 'Oriana' -> fuzzy suggestion 'Orianna'
        val typo = diags.find { it.code == DiagnosticCode.DRIFT_UNKNOWN_CHAMPION && it.champion == "Oriana" }
        assertNotNull(typo, "Expected unknown champion error for typo 'Oriana'")
        assertEquals("Orianna", typo!!.suggestedSwap)

        // 4. Unproven off-role Yuumi Top warning with safe Top swap
        val offRole = diags.find { it.code == DiagnosticCode.DRIFT_ROLE_MISMATCH && it.champion == "Yuumi" }
        assertNotNull(offRole, "Expected off-role warning for Yuumi Top")
        assertNotNull(offRole!!.suggestedSwap)

        // 5. Opponent Role Pinch Cliff populated for all 5 roles
        assertEquals(5, report.oppRolePinch.size)
    }

    @Test
    fun `computes accurate 2026 RoFS single-axis denial for both red_fp (LYON) and red_sp (G2 Esports)`() {
        val dataDir = findRepoDataDir()
        val lyon = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "54198")
        val lyonCall = DRiftCoachPackAnalyzer.buildFirstSelectionCall("LYON", lyon)
        assertTrue(lyonCall.contains("Take 1st Pick"), "Expected 1st Pick denial vs LYON, got: $lyonCall")

        // Find G2 Esports dossier dynamically
        val teamsDir = dataDir.resolve("teams")
        val g2 = Files.list(teamsDir).use { stream ->
            stream.map { DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, it.fileName.toString().removeSuffix(".json")) }
                .filter { it?.teamName == "G2 Esports" }
                .findFirst()
                .orElse(null)
        }
        assertNotNull(g2)
        val g2Call = DRiftCoachPackAnalyzer.buildFirstSelectionCall("G2 Esports", g2)
        assertTrue(g2Call.contains("2nd Pick"), "Expected 2nd Pick denial for G2 red_sp, got: $g2Call")
        assertFalse(g2Call.contains("Take Blue Side"), "Must NEVER advise Blue Side to deny Red + 2nd Pick")
    }

    @Test
    fun `parses repository example Coach Pack file cleanly`() {
        val dataDir = findRepoDataDir()
        val exampleFile = dataDir.parent.parent.parent.resolve("examples/c9-vs-lyon-bo5.drift.json")
        assertTrue(Files.isRegularFile(exampleFile), "Expected sample file at $exampleFile")
        val report = DRiftCoachPackAnalyzer.analyze(Files.readString(exampleFile), dataDir)
        assertNotNull(report)
        assertTrue(report!!.errorCount >= 1, "Sample Coach Pack should demonstrate a live Hard Fearless error")
        assertTrue(report.warningCount >= 1, "Sample Coach Pack should demonstrate a live Ban-Risk warning")
    }

    @Test
    fun `reports zero errors on a clean conflict-free 2-game Bo5 blueprint`() {
        val dataDir = findRepoDataDir()
        val cleanPack = """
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
                  "ourPicks": { "top": "Gnar", "jungle": "Wukong", "mid": "Azir", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Taliyah", "bot": "Kai'Sa", "support": "Rell" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(cleanPack, dataDir)
        assertNotNull(report)
        assertEquals(0, report!!.errorCount)
        assertEquals(20, report.uniqueChampionsBudgeted)
    }

    @Test
    fun `never recommends Full-AD Yone into Sion-Maokai-Leona for Game 3 Orianna pivot and returns 3 context-aware AP swaps`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        val exampleFile = dataDir.parent.parent.parent.resolve("examples/c9-vs-lyon-bo5.drift.json")
        val report = DRiftCoachPackAnalyzer.analyze(Files.readString(exampleFile), dataDir)!!

        val g3Dup = report.diagnostics.find {
            it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT && it.gameNumber == 3 && it.champion == "Orianna"
        }
        assertNotNull(g3Dup, "Expected Game 3 Orianna duplicate diagnostic")
        assertTrue(g3Dup!!.suggestedSwaps.size == 3, "Expected Top 3 ranked swaps, got: ${g3Dup.suggestedSwaps}")

        val topPick = g3Dup.suggestedSwaps.first()
        val g2Ban = report.diagnostics.find { it.code == DiagnosticCode.DRIFT_BAN_RISK && it.gameNumber == 2 }
        assertNotNull(g2Ban, "Expected Game 2 Nocturne ban-risk warning")
        assertTrue(g2Ban!!.message.contains("18%") && g2Ban.message.contains("23%"), "Must separate LYON P1 ban (18%) from C9 target-ban (23%): ${g2Ban.message}")
        println("Game 3 Orianna Top-3 Pivots: ${g3Dup.suggestedSwaps}")
        println("Game 2 Nocturne Top-3 Pivots: ${g2Ban.suggestedSwaps}")
        assertNotEquals("Yone", topPick.champion, "Must NEVER recommend Full-AD Yone when team has Renekton+Lucian into 3 enemy tanks")
        assertNotEquals("Lissandra", topPick.champion, "Must NEVER recommend 8-game short-range fringe Lissandra over proven ranged/scaling AP mids")
        assertEquals("AP", model.champions[topPick.champion]?.damage, "Top Game 3 mid pivot must be AP for damage balance")
        assertTrue((model.champions[topPick.champion]?.rangePoke ?: 0) >= 2, "Top Game 3 mid pivot must provide waveclear/range (>=2)")
        assertTrue(topPick.reason.contains("AP"), "Rationale should explicitly explain AP balance: ${topPick.reason}")
        assertEquals(5, report.compProfiles.size, "Expected 5 per-game comp profiles")
    }

    @Test
    fun `flags zero-frontline comp against heavy enemy engage with DRIFT_COMP_WEAKNESS`() {
        val dataDir = findRepoDataDir()
        val zeroFrontJson = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Jayce", "jungle": "Nidalee", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Ahri", "bot": "Kalista", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(zeroFrontJson, dataDir)!!
        val weak = report.diagnostics.find { it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS }
        assertNotNull(weak, "Expected DRIFT_COMP_WEAKNESS warning for zero-frontline comp into 12 enemy engage")
        assertTrue(weak!!.message.contains("Zero-frontline"), weak.message)
    }

    @Test
    fun `flags Full-AD comp into enemy tanks with DRIFT_DAMAGE_IMBALANCE warning and offers AP pivots`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        val exampleFile = dataDir.parent.parent.parent.resolve("examples/c9-vs-lyon-bo5.drift.json")
        // Replace Game 3 Orianna (2nd occurrence) with Full-AD Yone -> 0 AP carries into Sion + Maokai + Leona!
        val orig = Files.readString(exampleFile)
        val firstIdx = orig.indexOf("\"mid\": \"Orianna\"")
        val secondIdx = orig.indexOf("\"mid\": \"Orianna\"", firstIdx + 1)
        assertTrue(secondIdx > firstIdx)
        val fullAdJson = orig.substring(0, secondIdx) + "\"mid\": \"Yone\"" + orig.substring(secondIdx + "\"mid\": \"Orianna\"".length)

        val report = DRiftCoachPackAnalyzer.analyze(fullAdJson, dataDir)!!
        val dmgWarn = report.diagnostics.find {
            it.code == DiagnosticCode.DRIFT_DAMAGE_IMBALANCE && it.gameNumber == 3
        }
        assertNotNull(dmgWarn, "Expected DRIFT_DAMAGE_IMBALANCE warning for Full-AD Game 3 comp")
        assertEquals(DiagnosticSeverity.WARNING, dmgWarn!!.severity)
        assertTrue(dmgWarn.message.contains("Full-AD") && dmgWarn.message.contains("3 enemy tanks"), dmgWarn.message)
        assertTrue(dmgWarn.suggestedSwaps.isNotEmpty())
        assertEquals("AP", model.champions[dmgWarn.suggestedSwaps.first().champion]?.damage)
    }

    @Test
    fun `enchanter UTIL supports like Karma or Milio never mask a Full-AD comp`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        assertEquals("UTIL", model.champions["Karma"]?.damage, "Karma must be classified as UTIL, not AP carry")
        assertEquals("UTIL", model.champions["Milio"]?.damage, "Milio must be classified as UTIL, not AP carry")
        assertEquals("AD", model.champions["Corki"]?.damage, "Reworked Corki must be classified as AD")
        assertEquals("AP", model.champions["Galio"]?.damage, "Pro Mid Galio must be classified as AP (with frontline=3)")

        val fullAdWithEnchanter = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Renekton", "jungle": "Sejuani", "mid": "Yone", "bot": "Lucian", "support": "Karma" },
                  "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Ahri", "bot": "Kalista", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(fullAdWithEnchanter, dataDir)!!
        val dmgWarn = report.diagnostics.find { it.code == DiagnosticCode.DRIFT_DAMAGE_IMBALANCE }
        assertNotNull(dmgWarn, "Full-AD comp with Karma UTIL support MUST still fire DRIFT_DAMAGE_IMBALANCE")
        assertTrue(dmgWarn!!.message.contains("Full-AD"), dmgWarn.message)
    }

    @Test
    fun `zero-frontline quick-fix always recommends a real tank and never suggests frontline-0 Nami or Bard`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        val zeroFrontPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Jayce", "jungle": "Nidalee", "mid": "Azir", "bot": "Corki", "support": "Milio" },
                  "oppExpected": { "top": "Ornn", "jungle": "Sejuani", "mid": "Ahri", "bot": "Ashe", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(zeroFrontPack, dataDir)!!
        val weak = report.diagnostics.find {
            it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("Zero-frontline")
        }
        assertNotNull(weak, "Expected Zero-frontline warning")
        val topSwap = weak!!.suggestedSwaps.firstOrNull()
        assertNotNull(topSwap, "Expected a tank quick-fix swap")
        val topCm = model.champions[topSwap!!.champion]!!
        assertTrue(topCm.frontline >= 2, "Top zero-frontline swap must have frontline>=2 (got ${topSwap.champion}, front=${topCm.frontline})")
        assertNotEquals("Nami", topSwap.champion)
        assertNotEquals("Bard", topSwap.champion)
    }

    @Test
    fun `catches 3-tank plus 1-AD Full-AD, 0-carry 5-tank, and tankless comp even when enemy engage is low`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        val pack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "K'Sante", "jungle": "Sejuani", "mid": "Yone", "bot": "Jinx", "support": "Nautilus" },
                  "oppExpected": { "top": "Ornn", "jungle": "Maokai", "mid": "Orianna", "bot": "Varus", "support": "Braum" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Ornn", "jungle": "Amumu", "mid": "Galio", "bot": "Tahm Kench", "support": "Lulu" },
                  "oppExpected": { "top": "Gnar", "jungle": "Vi", "mid": "Azir", "bot": "Corki", "support": "Rell" }
                },
                {
                  "gameNumber": 3,
                  "ourPicks": { "top": "Kennen", "jungle": "Nidalee", "mid": "Syndra", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Jayce", "jungle": "Kindred", "mid": "Viktor", "bot": "Jhin", "support": "Milio" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(pack, dataDir)!!

        // Game 1: 3-tank + 2-AD (0 AP) must warn Full-AD and suggest AP Mid
        val g1Dmg = report.diagnostics.find { it.gameNumber == 1 && it.code == DiagnosticCode.DRIFT_DAMAGE_IMBALANCE }
        assertNotNull(g1Dmg)
        assertEquals("AP", model.champions[g1Dmg!!.suggestedSwaps.first().champion]?.damage)

        // Game 2 (F-05): Ornn/Amumu/Galio/Tahm Kench/Lulu MUST trigger Zero-carry (Galio is NOT a true DPS carry!)
        val g2ZeroCarry = report.diagnostics.find {
            it.gameNumber == 2 && it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("Zero-carry")
        }
        assertNotNull(g2ZeroCarry, "Game 2 0-carry Galio 5-tank comp MUST fire Zero-carry DRIFT_COMP_WEAKNESS: ${report.diagnostics.filter { it.gameNumber == 2 }}")

        // Game 3: Tankless comp MUST fire even when enemy engage < 8!
        val g3Front = report.diagnostics.find {
            it.gameNumber == 3 && it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("frontline")
        }
        assertNotNull(g3Front, "Tankless comp must trigger even vs low enemy engage")
    }

    @Test
    fun `offers Cross-Role Alt+Enter pivots keeping Yone Mid while swapping BOT to Ziggs or TOP to Aurora and respects calibrated scaling`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        assertEquals(2, model.champions["Ezreal"]?.scaling, "Ezreal is a mid-game spike (scaling=2)")
        assertEquals(1, model.champions["Karma"]?.scaling, "Karma is an early lane bully (scaling=1)")
        assertEquals(1, model.champions["Lucian"]?.scaling, "Lucian is an early/mid snowball ADC (scaling=1)")

        val yoneFullAdPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Renekton", "jungle": "Jarvan IV", "mid": "Yone", "bot": "Ezreal", "support": "Braum" },
                  "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Orianna", "bot": "Varus", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(yoneFullAdPack, dataDir)!!
        val dmgWarn = report.diagnostics.find { it.code == DiagnosticCode.DRIFT_DAMAGE_IMBALANCE }
        assertNotNull(dmgWarn, "Expected Full-AD warning for Yone Mid + Ezreal Bot")
        val crossBotSwap = dmgWarn!!.suggestedSwaps.find { it.targetRole == "bot" }
        val crossTopSwap = dmgWarn.suggestedSwaps.find { it.targetRole == "top" }
        assertNotNull(crossBotSwap, "Expected cross-role BOT AP swap keeping Yone Mid: ${dmgWarn.suggestedSwaps}")
        assertNotNull(crossTopSwap, "Expected cross-role TOP AP swap keeping Yone Mid: ${dmgWarn.suggestedSwaps}")
        assertEquals("Ziggs", crossBotSwap!!.champion, "Cloud9 Tactical has 3g 67% Ziggs Bot -> top AP Bot cross-role swap")
        assertTrue(crossTopSwap!!.champion in setOf("Aurora", "Rumble", "Gwen"), "Expected C9 Thanatos AP Top (got ${crossTopSwap.champion})")
        assertTrue(report.crossRoleHints.isNotEmpty(), "Expected Cross-Role Comp Blueprint hint in Tool Window")
    }

    @Test
    fun `detects Bot-Sup and Team-Sup synergy mismatches and attaches 2-to-4 slot Coordinated Multi-Lane Packages`() {
        val dataDir = findRepoDataDir()
        val exampleFile = dataDir.parent.parent.parent.resolve("examples/c9-vs-lyon-bo5.drift.json")
        val exReport = DRiftCoachPackAnalyzer.analyze(Files.readString(exampleFile), dataDir)!!

        // Game 3 has Orianna error + Lucian low-shred warning -> must attach 2-slot, 3-slot & 4-slot packages!
        val g3Dup = exReport.diagnostics.find { it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT && it.gameNumber == 3 }!!
        assertTrue(g3Dup.coordinatedFixes.size >= 2, "Expected 2..4 slot coordinated packages on Game 3: ${g3Dup.coordinatedFixes}")
        assertTrue(g3Dup.coordinatedFixes.any { it.packageChanges.size >= 3 }, "Expected >=3-slot coordinated package: ${g3Dup.coordinatedFixes}")
        println("Game 3 Coordinated Packages: ${g3Dup.coordinatedFixes.map { "${it.packageChanges.size}-Slot: ${it.packageChanges} (${it.reason})" }}")

        // Bot-Sup mismatch (Ziggs AP Bot + Lulu AS enchanter) & Sejuani < 2 melees must emit DRIFT_SYNERGY_MISMATCH
        val badSynergyPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Jayce", "jungle": "Sejuani", "mid": "Viktor", "bot": "Ziggs", "support": "Lulu" },
                  "oppExpected": { "top": "Ornn", "jungle": "Vi", "mid": "Ahri", "bot": "Varus", "support": "Nautilus" }
                }
              ]
            }
        """.trimIndent()
        val synReport = DRiftCoachPackAnalyzer.analyze(badSynergyPack, dataDir)!!
        val synDiags = synReport.diagnostics.filter { it.code == DiagnosticCode.DRIFT_SYNERGY_MISMATCH }
        assertTrue(synDiags.any { it.message.contains("Ziggs") && it.message.contains("Lulu") }, "Expected Ziggs+Lulu Bot-Sup warning: $synDiags")
        assertTrue(synDiags.any { it.message.contains("Sejuani") }, "Expected Sejuani low-melee warning: $synDiags")
    }

    @Test
    fun `detects 4-carry economy clash, 3 losing lanes, Poke-Dive split, sidelane gap, 5v5 combos, and self-validates Sejuani packages`() {
        val dataDir = findRepoDataDir()
        // 1. Self-validation on Game 3 example: every coordinated package keeps Sejuani with >=2 melee allies!
        val exampleFile = dataDir.parent.parent.parent.resolve("examples/c9-vs-lyon-bo5.drift.json")
        val exReport = DRiftCoachPackAnalyzer.analyze(Files.readString(exampleFile), dataDir)!!
        val g3Pkgs = exReport.coordinatedPackages.filter { it.gameNumber == 3 }
        assertTrue(g3Pkgs.isNotEmpty(), "Expected self-validated Game 3 packages")
        println("Self-Validated Game 3 Packages: $g3Pkgs")
        for (p in g3Pkgs) {
            assertFalse(
                p.changes.values.contains("Blitzcrank"),
                "Game 3 coordinated package must NEVER throw away Braum for 0g fringe Blitzcrank! Got: ${p.changes}"
            )
            // Re-run analyzer on a 1-game pack after applying the package -> MUST have 0 Sejuani warnings!
            val merged = mapOf("top" to "Renekton", "jungle" to "Sejuani", "mid" to "Orianna", "bot" to "Lucian", "support" to "Braum") + p.changes
            val postJson = """
                {
                  "schema": "d_rift_coach_pack_v1",
                  "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
                  "oppTeamId": "54198", "oppTeamName": "LYON",
                  "bo5Plans": [{
                    "gameNumber": 1,
                    "ourPicks": { "top": "${merged["top"]}", "jungle": "${merged["jungle"]}", "mid": "${merged["mid"]}", "bot": "${merged["bot"]}", "support": "${merged["support"]}" },
                    "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Ahri", "bot": "Kalista", "support": "Leona" }
                  }]
                }
            """.trimIndent()
            val postReport = DRiftCoachPackAnalyzer.analyze(postJson, dataDir)!!
            assertFalse(
                postReport.diagnostics.any { it.message.contains("Sejuani") },
                "Self-validated package ${p.changes} must NEVER leave Sejuani with <2 melees!"
            )
        }

        // 2. Deep architecture warnings: 4 hungry carries, 3 losing lanes, Poke-Dive clash, sidelane gap + Ball Delivery combo!
        val archPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Gwen", "jungle": "Viego", "mid": "Azir", "bot": "Jinx", "support": "Braum" },
                  "oppExpected": { "top": "Ornn", "jungle": "Sejuani", "mid": "Orianna", "bot": "Varus", "support": "Alistar" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Ornn", "jungle": "Jarvan IV", "mid": "Kassadin", "bot": "Aphelios", "support": "Tahm Kench" },
                  "oppExpected": { "top": "Jax", "jungle": "Lee Sin", "mid": "Taliyah", "bot": "Lucian", "support": "Nami" }
                },
                {
                  "gameNumber": 3,
                  "ourPicks": { "top": "Jayce", "jungle": "Vi", "mid": "Orianna", "bot": "Ezreal", "support": "Leona" },
                  "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Ahri", "bot": "Kalista", "support": "Rell" }
                }
              ]
            }
        """.trimIndent()
        val archReport = DRiftCoachPackAnalyzer.analyze(archPack, dataDir)!!
        assertTrue(archReport.diagnostics.any { it.gameNumber == 1 && it.message.contains("gold-hungry") }, "Expected 4-carry economy warning")
        assertTrue(archReport.diagnostics.any { it.gameNumber == 2 && it.message.contains("3 losing lanes") }, "Expected 3 losing lanes warning")
        assertTrue(archReport.diagnostics.any { it.gameNumber == 3 && it.message.contains("Comp identity split") }, "Expected Poke vs Dive split warning")
        assertTrue(archReport.crossRoleHints.any { it.gameNumber == 3 && it.suggestion.contains("Ball Delivery") }, "Expected Ball Delivery combo highlight")
    }

    @Test
    fun `same-game duplicate regression - top Yone and jungle Poppy NEVER produce mid Yone or any duplicate in coordinated packages`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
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
                  "ourPicks": { "top": "K'Sante", "jungle": "Jarvan IV", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ryze", "bot": "Varus", "support": "Nautilus" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Yone", "jungle": "Poppy", "mid": "Orianna", "bot": "Lucian", "support": "Braum" },
                  "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Ahri", "bot": "Kalista", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()

        val report = DRiftCoachPackAnalyzer.analyze(packJson, dataDir)!!
        val g2Pkgs = report.coordinatedPackages.filter { it.gameNumber == 2 }
        assertTrue(g2Pkgs.isNotEmpty(), "Expected coordinated packages for Game 2")

        val g2Orig = mapOf("top" to "Yone", "jungle" to "Poppy", "mid" to "Orianna", "bot" to "Lucian", "support" to "Braum")
        val burnedOutsideG2 = setOf(
            "K'Sante", "Jarvan IV", "Orianna", "Ezreal", "Karma",
            "Rumble", "Vi", "Ryze", "Varus", "Nautilus",
            "Sion", "Maokai", "Ahri", "Kalista", "Leona"
        )

        val allPkgMaps = g2Pkgs.map { it.changes } +
            report.diagnostics
                .filter { it.gameNumber == 2 }
                .flatMap { it.coordinatedFixes }
                .map { it.packageChanges }
        assertTrue(allPkgMaps.isNotEmpty())

        for (changes in allPkgMaps) {
            assertNotEquals("Yone", changes["mid"], "top: Yone MUST NEVER produce mid: Yone in any coordinated package! Got: $changes")
            assertNotEquals("Poppy", changes["top"], "jungle: Poppy MUST NEVER duplicate into top! Got: $changes")
            assertNotEquals("Poppy", changes["support"], "jungle: Poppy MUST NEVER duplicate into support! Got: $changes")
            val merged = g2Orig + changes
            assertEquals(5, merged.values.toSet().size, "Merged comp must contain 5 unique champions, got: $merged")
            assertTrue(changes.values.none { it in burnedOutsideG2 }, "Package must not pick champions burned outside Game 2: $changes")
            assertTrue(merged.values.any { DRiftCoachPackAnalyzer.isPrimaryTank(model.champions[it]) }, "Merged comp must retain a primary tank: $merged")
        }
    }

    @Test
    fun `Rakan is NOT a primary tank and IS melee (Patch 12_22+) while Thresh is ranged and Lillia and Evelynn ARE melee`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!

        // Primary tank ontology: frontline >= 3 only (never Rakan [1] or Blitzcrank/Thresh/Taric [2])
        assertFalse(model.champions["Rakan"]!!.isTank, "Rakan (frontline=1) must NOT be a primary tank")
        assertFalse(DRiftCoachPackAnalyzer.isPrimaryTank(model.champions["Rakan"]))
        for (nonPrimaryTank in listOf("Blitzcrank", "Thresh", "Taric")) {
            assertFalse(model.champions[nonPrimaryTank]!!.isTank, "$nonPrimaryTank (frontline=2) must NOT be a primary tank")
            assertFalse(DRiftCoachPackAnalyzer.isPrimaryTank(model.champions[nonPrimaryTank]))
        }
        for (primaryTank in listOf("Ornn", "Leona", "Braum", "Poppy", "Sejuani", "Sion", "Maokai")) {
            assertTrue(DRiftCoachPackAnalyzer.isPrimaryTank(model.champions[primaryTank]), "$primaryTank must be a primary tank")
        }

        // Melee ontology: Rakan changed to melee in Riot Patch 12.22; Thresh (450 range) is ranged; Lillia/Evelynn/Locke are melee
        assertTrue(DRiftCoachPackAnalyzer.isMeleeChampion("Rakan"), "Rakan has been melee since Riot Patch 12.22 and must be in MELEE_CHAMPS")
        assertFalse(DRiftCoachPackAnalyzer.isMeleeChampion("Thresh"), "Thresh (450 range) is ranged and must NOT be in MELEE_CHAMPS")
        assertTrue(DRiftCoachPackAnalyzer.isMeleeChampion("Lillia"), "Lillia must be in MELEE_CHAMPS")
        assertTrue(DRiftCoachPackAnalyzer.isMeleeChampion("Evelynn"), "Evelynn must be in MELEE_CHAMPS")
        assertTrue(DRiftCoachPackAnalyzer.isMeleeChampion("Locke"), "Locke (125-range melee) must be in MELEE_CHAMPS")

        val sejThreshPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Jayce", "jungle": "Sejuani", "mid": "Orianna", "bot": "Xayah", "support": "Thresh" },
                  "oppExpected": { "top": "Ornn", "jungle": "Vi", "mid": "Ahri", "bot": "Varus", "support": "Nautilus" }
                }
              ]
            }
        """.trimIndent()
        val sejThreshReport = DRiftCoachPackAnalyzer.analyze(sejThreshPack, dataDir)!!

        // Thresh is ranged (450) -> Sejuani has 0 melee allies and MUST warn!
        val sejWarnG1 = sejThreshReport.diagnostics.find {
            it.gameNumber == 1 && it.code == DiagnosticCode.DRIFT_SYNERGY_MISMATCH && it.message.contains("Sejuani")
        }
        assertNotNull(sejWarnG1, "Sejuani + Thresh with 3 ranged carries MUST emit Sejuani melee mismatch")
        assertTrue(sejWarnG1!!.message.contains("0 melee"), sejWarnG1.message)

        // Rakan (frontline=1) must NOT suppress zero-frontline / 0-tank warning
        val rakanOnlyPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Jayce", "jungle": "Nidalee", "mid": "Orianna", "bot": "Xayah", "support": "Rakan" },
                  "oppExpected": { "top": "Sion", "jungle": "Maokai", "mid": "Ahri", "bot": "Kai'Sa", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()
        val rakanOnlyReport = DRiftCoachPackAnalyzer.analyze(rakanOnlyPack, dataDir)!!
        assertTrue(
            rakanOnlyReport.diagnostics.any {
                it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("frontline") && it.message.contains("0 tanks")
            },
            "Rakan (frontline=1) must NOT suppress zero-frontline / 0-tank warning"
        )

        // Lillia + Evelynn = 2 melee allies for Sejuani -> ZERO Sejuani melee synergy warnings!
        val sejLilliaEvePack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Lillia", "jungle": "Sejuani", "mid": "Evelynn", "bot": "Corki", "support": "Karma" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Lee Sin", "mid": "Syndra", "bot": "Jinx", "support": "Braum" }
                }
              ]
            }
        """.trimIndent()
        val sejLilliaEveReport = DRiftCoachPackAnalyzer.analyze(sejLilliaEvePack, dataDir)!!
        assertFalse(
            sejLilliaEveReport.diagnostics.any {
                it.code == DiagnosticCode.DRIFT_SYNERGY_MISMATCH && it.message.contains("Sejuani")
            },
            "Lillia + Evelynn must count as 2 melee allies for Sejuani E"
        )
    }

    @Test
    fun `Xin Zhao, Aatrox, Renekton bruisers and Thresh are NOT counted as enemyTanks`() {
        val dataDir = findRepoDataDir()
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
                  "ourPicks": { "top": "Ornn", "jungle": "Sejuani", "mid": "Orianna", "bot": "Jinx", "support": "Braum" },
                  "oppExpected": { "top": "Aatrox", "jungle": "Xin Zhao", "mid": "Sylas", "bot": "Xayah", "support": "Thresh" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "K'Sante", "jungle": "Jarvan IV", "mid": "Azir", "bot": "Corki", "support": "Alistar" },
                  "oppExpected": { "top": "Renekton", "jungle": "Vi", "mid": "Ahri", "bot": "Kai'Sa", "support": "Leona" }
                }
              ]
            }
        """.trimIndent()

        val report = DRiftCoachPackAnalyzer.analyze(packJson, dataDir)!!
        val g1Profile = report.compProfiles.find { it.gameNumber == 1 }!!
        val g2Profile = report.compProfiles.find { it.gameNumber == 2 }!!

        assertEquals(0, g1Profile.enemyTanks, "Aatrox (front=2), Xin Zhao (front=2), Thresh (front=2) must NOT be counted as enemyTanks")
        assertEquals(1, g2Profile.enemyTanks, "Only Leona (front=3) is a true primary tank; Renekton (front=2) must NOT count")
    }

    @Test
    fun `coordinated packages pass full uniqueness, tank, mixed-damage, Kalista-engage, and 5v5 Wombo checks plus fragile-jungler prio`() {
        val dataDir = findRepoDataDir()
        val model = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!

        // Scenario A: Poke enemy comp + zero-frontline & fragile jungler with 2 losing lanes
        val pokeVsSquishyPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351",
              "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198",
              "oppTeamName": "LYON",
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Kayle", "jungle": "Lillia", "mid": "Kassadin", "bot": "Ezreal", "support": "Karma" },
                  "oppExpected": { "top": "Jayce", "jungle": "Nidalee", "mid": "Zoe", "bot": "Varus", "support": "Lux" }
                }
              ]
            }
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyze(pokeVsSquishyPack, dataDir)!!
        assertTrue(
            report.diagnostics.any { it.message.contains("River prio risk") && it.message.contains("Lillia") },
            "Expected FARM_FRAGILE_JUNGLERS river prio warning for Lillia with 2 losing lanes"
        )
        assertTrue(report.coordinatedPackages.isNotEmpty(), "Expected validated coordinated packages for Game 1")
        assertTrue(
            report.coordinatedPackages.any { it.title.contains("5v5 Wombo") || it.title.contains("Ball Delivery") || it.title.contains("Protect-the-Carry") },
            "Expected 5v5 Wombo / Protect-the-Carry archetype against poke comp, got: ${report.coordinatedPackages}"
        )

        val origG1 = mapOf("top" to "Kayle", "jungle" to "Lillia", "mid" to "Kassadin", "bot" to "Ezreal", "support" to "Karma")
        val engageOrRenata = setOf(
            "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Braum",
            "Poppy", "Tahm Kench", "Thresh", "Blitzcrank", "Maokai", "Amumu", "Renata Glasc"
        )
        for (pkg in report.coordinatedPackages) {
            val merged = origG1 + pkg.changes
            assertEquals(5, merged.values.toSet().size, "Package must yield 5 unique champions: $merged")
            assertTrue(merged.values.any { DRiftCoachPackAnalyzer.isPrimaryTank(model.champions[it]) }, "Package must include >=1 primary tank: $merged")
            var ad = 0.0
            var ap = 0.0
            for ((r, ch) in merged) {
                val cm = model.champions[ch]!!
                val scale = if (r == "support") 0.25 else 1.0
                when (cm.damage) {
                    "AD" -> ad += scale
                    "AP" -> ap += scale
                    "MIX" -> { ad += 0.5 * scale; ap += 0.5 * scale }
                }
            }
            assertTrue(ad >= 0.5 && ap >= 0.5, "Package must have mixed AD/AP damage (ad=$ad, ap=$ap): $merged")
            if (merged["bot"] == "Kalista") {
                assertTrue(merged["support"] in engageOrRenata, "Kalista must pair with engage/frontline support: $merged")
            }
        }
    }

    @Test
    fun `Viego, Trundle, and Nocturne count as sustained objective DPS while Ornn-Sejuani-Ahri-Jhin-Rakan still triggers Slow Baron-Dragon burn`() {
        val dataDir = findRepoDataDir()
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
                  "ourPicks": { "top": "Ornn", "jungle": "Viego", "mid": "Akali", "bot": "Jhin", "support": "Rakan" },
                  "oppExpected": { "top": "Jayce", "jungle": "Lee Sin", "mid": "Sylas", "bot": "Xayah", "support": "Thresh" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Sion", "jungle": "Trundle", "mid": "LeBlanc", "bot": "Jhin", "support": "Nautilus" },
                  "oppExpected": { "top": "Gnar", "jungle": "Vi", "mid": "Ahri", "bot": "Varus", "support": "Braum" }
                },
                {
                  "gameNumber": 3,
                  "ourPicks": { "top": "K'Sante", "jungle": "Nocturne", "mid": "Syndra", "bot": "Jhin", "support": "Alistar" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Xin Zhao", "mid": "Taliyah", "bot": "Kai'Sa", "support": "Rell" }
                },
                {
                  "gameNumber": 4,
                  "ourPicks": { "top": "Ornn", "jungle": "Sejuani", "mid": "Ahri", "bot": "Jhin", "support": "Rakan" },
                  "oppExpected": { "top": "Jayce", "jungle": "Lee Sin", "mid": "Sylas", "bot": "Xayah", "support": "Thresh" }
                },
                {
                  "gameNumber": 5,
                  "ourPicks": { "top": "Ornn", "jungle": "Sejuani", "mid": "Syndra", "bot": "Ziggs", "support": "Nautilus" },
                  "oppExpected": { "top": "Jayce", "jungle": "Lee Sin", "mid": "Sylas", "bot": "Xayah", "support": "Thresh" }
                }
              ]
            }
        """.trimIndent()

        val report = DRiftCoachPackAnalyzer.analyze(packJson, dataDir)!!

        // Games 1 (Viego), 2 (Trundle), 3 (Nocturne) all have premier objective burn DPS -> MUST NOT warn Slow Baron/Dragon burn
        for (g in listOf(1, 2, 3)) {
            assertFalse(
                report.diagnostics.any { it.gameNumber == g && it.message.contains("Slow Baron/Dragon burn") },
                "Game $g has Viego/Trundle/Nocturne objective burn DPS and must NOT trigger Slow Baron/Dragon burn: ${report.diagnostics.filter { it.gameNumber == g }}"
            )
        }

        // Game 4 (Ornn/Sejuani/Ahri/Jhin/Rakan) genuinely has 0 sustained objective DPS -> MUST warn Slow Baron/Dragon burn
        val g4SlowBurn = report.diagnostics.find {
            it.gameNumber == 4 && it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("Slow Baron/Dragon burn")
        }
        assertNotNull(g4SlowBurn, "Genuine slow-burn comp Ornn/Sejuani/Ahri/Jhin/Rakan MUST trigger Slow Baron/Dragon burn")

        // Game 5 (Ornn/Sejuani/Syndra/Ziggs/Nautilus) mage bot + 3 tanks -> MUST warn Slow Baron/Dragon burn
        val g5SlowBurn = report.diagnostics.find {
            it.gameNumber == 5 && it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("Slow Baron/Dragon burn")
        }
        assertNotNull(g5SlowBurn, "Mage-bot comp Ornn/Sejuani/Syndra/Ziggs/Nautilus MUST trigger Slow Baron/Dragon burn")
    }

    @Test
    fun `2026 RoFS 2-stage Minimax matches Web compute2026RoFsMinimaxCore on C9 vs LYON (Claim Blue Map Side) and preserves symmetry`() {
        val dataDir = findRepoDataDir()
        val weights = DRiftCoachPackAnalyzer.loadRoFsLogisticWeights(dataDir)
        val c9 = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47351")!!
        val lyon = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "54198")!!

        // 1. Exact centered Web terminal matrix & recommendation parity on flagship C9 (47351) vs LYON (54198)
        val c9VsLyon = DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(c9, lyon, gameNumber = 1, weights = weights)
        assertEquals("blue_map", c9VsLyon.recommendedChoiceId, "C9 vs LYON must recommend Claim Blue Map Side (matching Web)")
        assertEquals("Claim Blue Map Side", c9VsLyon.recommended.choiceLabel)
        assertEquals(0.4878, c9VsLyon.terminalMatrix["blue_fp"]!!, 1e-4)
        assertEquals(0.4932, c9VsLyon.terminalMatrix["blue_sp"]!!, 1e-4)
        assertEquals(0.4380, c9VsLyon.terminalMatrix["red_fp"]!!, 1e-4)
        assertEquals(0.3627, c9VsLyon.terminalMatrix["red_sp"]!!, 1e-4)
        assertEquals(0.4878, c9VsLyon.recommended.floorProb, 1e-4)
        assertEquals("blue_fp", c9VsLyon.recommended.chosenCell)

        // Also preserve exact formula regression lock against the prior 9-feature snapshot weights
        val legacyC9VsLyon = DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(
            c9, lyon, gameNumber = 1, weights = com.drift.plugin.model.RoFsLogisticWeights(2.1407, 0.1293, 0.0, 0.0, 0.0, 0.0)
        )
        assertEquals(0.4264, legacyC9VsLyon.terminalMatrix["blue_fp"]!!, 1e-4)
        assertEquals(0.4320, legacyC9VsLyon.terminalMatrix["blue_sp"]!!, 1e-4)
        assertEquals(0.3788, legacyC9VsLyon.terminalMatrix["red_fp"]!!, 1e-4)
        assertEquals(0.3083, legacyC9VsLyon.terminalMatrix["red_sp"]!!, 1e-4)
        assertEquals(0.4264, legacyC9VsLyon.recommended.floorProb, 1e-4)

        // Formatted recommendation call matches Web headline ("Claim Blue Map Side vs LYON")
        val recText = DRiftCoachPackAnalyzer.buildFirstSelectionRecommendation(c9, "LYON", lyon, weights)
        assertTrue(recText.startsWith("Claim Blue Map Side vs LYON"), "Expected Claim Blue Map Side vs LYON, got: $recText")
        assertTrue(recText.contains("48.8%"), "Expected 48.8% Minimax floor in call: $recText")
        assertFalse(recText.startsWith("Deny LYON Red + 1st Pick"), "Must not override Minimax Blue Side call with legacy single-axis denial: $recText")

        // 2. Strict mathematical symmetry P_us(side, fp) + P_opp(!side, !fp) == 1.0000 across Games 1 & 5
        for (gameNum in listOf(1, 5)) {
            val forward = DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(c9, lyon, gameNumber = gameNum, weights = weights)
            val reverse = DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(lyon, c9, gameNumber = gameNum, weights = weights)
            assertEquals(1.0, forward.terminalMatrix["blue_fp"]!! + reverse.terminalMatrix["red_sp"]!!, 1e-4)
            assertEquals(1.0, forward.terminalMatrix["blue_sp"]!! + reverse.terminalMatrix["red_fp"]!!, 1e-4)
            assertEquals(1.0, forward.terminalMatrix["red_fp"]!! + reverse.terminalMatrix["blue_sp"]!!, 1e-4)
            assertEquals(1.0, forward.terminalMatrix["red_sp"]!! + reverse.terminalMatrix["blue_fp"]!!, 1e-4)
        }

        // 3. Cross-matchup parity across all 4 Stage-1 choices (second_pick, first_pick, red_map)
        val rogue = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "106")!!
        val kt = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "407")!!
        val fnc = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47376")!!
        val lr = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "54398")!!
        assertEquals("second_pick", DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(rogue, kt, gameNumber = 1, weights = weights).recommendedChoiceId)
        assertEquals("first_pick", DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(rogue, fnc, gameNumber = 1, weights = weights).recommendedChoiceId)
        assertEquals("red_map", DRiftCoachPackAnalyzer.analyzeFirstSelectionStrategy(rogue, lr, gameNumber = 1, weights = weights).recommendedChoiceId)
    }

    @Test
    fun `examples c9-vs-lyon-bo5 catches intentional G3 Orianna ERROR and G2 Nocturne WARNING without slow-burn false positives or stacked G3 warnings`() {
        val dataDir = findRepoDataDir()
        val exampleFile = dataDir.parent.parent.parent.resolve("examples/c9-vs-lyon-bo5.drift.json")
        val report = DRiftCoachPackAnalyzer.analyze(Files.readString(exampleFile), dataDir)!!

        println("Example pack RoFS: ${report.firstSelectionCall}")
        println("Example pack diagnostics (${report.errorCount} ERR / ${report.warningCount} WARN):")
        for (d in report.diagnostics) {
            println("  [${d.severity}] G${d.gameNumber} ${d.sideField}.${d.role} (${d.champion}) ${d.code}: ${d.message}")
        }

        // 1. RoFS call agrees 100% with Web ("Claim Blue Map Side vs LYON")
        assertTrue(report.firstSelectionCall.startsWith("Claim Blue Map Side vs LYON"), "Got: ${report.firstSelectionCall}")

        // 2. Intentional Game 3 Orianna Fearless ERROR & Game 2 Nocturne target-ban WARNING
        assertEquals(1, report.errorCount, "Expected exactly 1 intentional Fearless ERROR on example pack")
        assertTrue(
            report.diagnostics.any {
                it.severity == DiagnosticSeverity.ERROR &&
                    it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT &&
                    it.gameNumber == 3 &&
                    it.champion == "Orianna"
            }
        )
        assertTrue(
            report.diagnostics.any {
                it.severity == DiagnosticSeverity.WARNING &&
                    it.code == DiagnosticCode.DRIFT_BAN_RISK &&
                    it.gameNumber == 2 &&
                    it.champion == "Nocturne"
            }
        )

        // 3. Game 1 (Ezreal + Orianna + J4) has ZERO noisy warnings
        assertTrue(
            report.diagnostics.none { it.gameNumber == 1 },
            "Game 1 (K'Sante/J4/Orianna/Ezreal/Karma) must have 0 false warnings: ${report.diagnostics.filter { it.gameNumber == 1 }}"
        )

        // 4. Game 3 (Lucian vs 3 tanks) emits Low tank-shred ONCE without stacking Slow Baron/Dragon burn
        val g3BotDiags = report.diagnostics.filter { it.gameNumber == 3 && it.sideField == "ourPicks" && it.role == "bot" }
        assertEquals(1, g3BotDiags.size, "Game 3 BOT must not stack Low tank-shred + Slow Baron/Dragon burn: $g3BotDiags")
        assertTrue(g3BotDiags.first().message.contains("Low tank-shred DPS"), g3BotDiags.first().message)

        // 5. Game 5 (Viego) and entire example pack emit ZERO Slow Baron/Dragon burn false warnings
        assertTrue(
            report.diagnostics.none { it.message.contains("Slow Baron/Dragon burn") },
            "Example pack must have 0 Slow Baron/Dragon burn false warnings: ${report.diagnostics}"
        )
    }

    @Test
    fun `Miss Fortune objective burn parity and mtime cache reuse work cleanly`() {
        val dataDir = findRepoDataDir()
        // 1. mtime-keyed cache returns the exact cached instance across repeated calls
        val m1 = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        val m2 = DRiftCoachPackAnalyzer.loadDraftModel(dataDir)!!
        assertSame(m1, m2, "Expected loadDraftModel mtime cache to reuse parsed DraftModelSummary")
        val t1 = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47351")!!
        val t2 = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47351")!!
        assertSame(t1, t2, "Expected loadTeamDossier mtime cache to reuse parsed TeamDossierSummary")

        // 2. Miss Fortune satisfies OBJECTIVE_BURN_DPS (exact 37/37 parity with TypeScript comp-synergy.ts)
        val mfPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "bo5Plans": [{
                "gameNumber": 1,
                "ourPicks": { "top": "Ornn", "jungle": "Sejuani", "mid": "Orianna", "bot": "Miss Fortune", "support": "Nautilus" },
                "oppExpected": { "top": "Rumble", "jungle": "Vi", "mid": "Ahri", "bot": "Varus", "support": "Rell" }
              }]
            }
        """.trimIndent()
        val mfReport = DRiftCoachPackAnalyzer.analyze(mfPack, dataDir)!!
        assertTrue(
            mfReport.diagnostics.none { it.message.contains("Slow Baron/Dragon burn") },
            "Miss Fortune comp must NOT emit Slow Baron/Dragon burn warning: ${mfReport.diagnostics}"
        )
    }

    @Test
    fun `Sprint 4 hardening - Turkish locale safety, bundled standalone model fallback, cached RoFs weights, and 4-pick comp checks`() {
        // 1. Standalone classpath fallback works even when dataDir is null (outside the d-Rift repo!)
        val bundled = DRiftCoachPackAnalyzer.loadBundledDraftModel()
        assertNotNull(bundled, "Expected bundled drift-data/draft_model.json on plugin classpath")
        assertEquals(173, bundled!!.champions.size)
        val lw = bundled!!.logisticWeights
        val totalStrengthWeight = lw.eloDiff400 + lw.playerEloDiff + lw.whrTeamDiff + lw.srsGd14Diff
        assertTrue(totalStrengthWeight > 1.5, "Expected cached 15-feature RoFs strength weights (>1.5), got $totalStrengthWeight")
        assertTrue(lw.mapSideBlue > 0.10, "Expected cached mapSideBlue > 0.10, got ${lw.mapSideBlue}")
        assertEquals(44, lw.outcomePriors.whrTeam.size, "Expected 44 bundled WHR team priors")
        assertEquals(44, lw.outcomePriors.srsGd14.size, "Expected 44 bundled GD@14 SRS team priors")
        assertTrue(lw.outcomePriors.playerElo.size >= 250, "Expected >=250 bundled player Elo priors")

        val standalonePack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "bo5Plans": [{
                "gameNumber": 1,
                "ourPicks": { "top": "Jayce", "jungle": "Lee Sin", "mid": "Yone", "bot": "Jhin" },
                "oppExpected": { "top": "Ornn", "jungle": "Sejuani", "mid": "Azir", "bot": "Varus", "support": "Braum" }
              }]
            }
        """.trimIndent()

        // 2. Analyze with dataDir = null AND 4 picks only -> still detects Full-AD imbalance using bundled model!
        val partialReport = DRiftCoachPackAnalyzer.analyze(standalonePack, null)
        assertNotNull(partialReport)
        assertTrue(
            partialReport!!.diagnostics.any { it.code == DiagnosticCode.DRIFT_DAMAGE_IMBALANCE },
            "4-pick Full-AD comp must trigger DRIFT_DAMAGE_IMBALANCE even with dataDir=null: ${partialReport.diagnostics}"
        )

        // 3. Turkish locale invariance: Locale("tr", "TR") must NEVER turn "mid" into "MİD" or break "Irelia"
        val origLocale = java.util.Locale.getDefault()
        try {
            java.util.Locale.setDefault(java.util.Locale.forLanguageTag("tr-TR"))
            val trReport = DRiftCoachPackAnalyzer.analyze(standalonePack, null)!!
            for (d in trReport.diagnostics) {
                assertFalse(d.message.contains('İ'), "Turkish dotted I leaked into diagnostic: ${d.message}")
                assertFalse(d.message.contains('ı'), "Turkish dotless i leaked into diagnostic: ${d.message}")
            }
            assertTrue(DRiftCoachPackAnalyzer.isCoachPackFileName("C9-VS-LYON.DRIFT.JSON"))
        } finally {
            java.util.Locale.setDefault(origLocale)
        }
    }

    @Test
    fun `Forensic Audit Regressions - 4-pick non-null roles, 2-bruiser tankless, weakside HIGH_ECON parity, Ezreal+Lulu, Kalista+Karma, scrim must_ban, and Lucid comfortCountGe3`() {
        val dataDir = findRepoDataDir()

        // 1. F-04: 4-pick partial comp missing 'support' & 'bot' MUST NEVER attach diagnostics to missing roles (champion == "")
        val partialNoSup = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "bo5Plans": [{
                "gameNumber": 1,
                "ourPicks": { "top": "Kennen", "jungle": "Nidalee", "mid": "Akali", "bot": "Jhin" },
                "oppExpected": { "top": "Ornn", "jungle": "Sejuani", "mid": "Orianna", "bot": "Varus", "support": "Braum" }
              }]
            }
        """.trimIndent()
        val rPartial = DRiftCoachPackAnalyzer.analyze(partialNoSup, dataDir)!!
        assertTrue(rPartial.diagnostics.isNotEmpty())
        for (d in rPartial.diagnostics) {
            if (d.sideField == "ourPicks") {
                assertTrue(d.champion.isNotEmpty(), "Diagnostic attached to missing null role: $d")
                assertTrue(d.role != "support", "Diagnostic must not target absent 'support' slot: $d")
            }
        }

        // 2. F-06: 2-bruiser tankless frontline (Renekton[2] + Xin Zhao[2], frontlineSum=4, trueTanks=0) MUST fire tankless warning!
        val twoBruiser = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "bo5Plans": [{
                "gameNumber": 1,
                "ourPicks": { "top": "Renekton", "jungle": "Xin Zhao", "mid": "Orianna", "bot": "Ezreal", "support": "Karma" },
                "oppExpected": { "top": "Ornn", "jungle": "Sejuani", "mid": "Azir", "bot": "Varus", "support": "Rell" }
              }]
            }
        """.trimIndent()
        val rBruiser = DRiftCoachPackAnalyzer.analyze(twoBruiser, dataDir)!!
        assertTrue(
            rBruiser.diagnostics.any { it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("frontline") },
            "2-bruiser tankless comp MUST warn Tankless frontline: ${rBruiser.diagnostics}"
        )

        // 3. F-03: Weakside Rumble/Orianna/Ezreal MUST NOT emit 4-carry economy clash; Ezreal+Lulu & Kalista+Karma MUST warn!
        val parityPack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "scrimIntel": [{ "champion": "Azir", "threat": "must_ban" }],
              "bo5Plans": [
                {
                  "gameNumber": 1,
                  "ourPicks": { "top": "Rumble", "jungle": "Viego", "mid": "Orianna", "bot": "Ezreal", "support": "Nautilus" },
                  "oppExpected": { "top": "Gnar", "jungle": "Vi", "mid": "Syndra", "bot": "Varus", "support": "Rell" }
                },
                {
                  "gameNumber": 2,
                  "ourPicks": { "top": "Ornn", "jungle": "Jarvan IV", "mid": "Azir", "bot": "Ezreal", "support": "Lulu" },
                  "oppExpected": { "top": "K'Sante", "jungle": "Xin Zhao", "mid": "Viktor", "bot": "Jinx", "support": "Braum" }
                },
                {
                  "gameNumber": 3,
                  "ourPicks": { "top": "Sion", "jungle": "Maokai", "mid": "Taliyah", "bot": "Kalista", "support": "Karma" },
                  "oppExpected": { "top": "Ambessa", "jungle": "Nocturne", "mid": "Ahri", "bot": "Kai'Sa", "support": "Alistar" }
                }
              ]
            }
        """.trimIndent()
        val rPar = DRiftCoachPackAnalyzer.analyze(parityPack, dataDir)!!
        assertTrue(
            rPar.diagnostics.none { it.gameNumber == 1 && it.message.contains("4-carry") },
            "Weakside Rumble/Orianna/Ezreal must NOT trigger 4-carry clash: ${rPar.diagnostics.filter { it.gameNumber == 1 }}"
        )
        assertTrue(
            rPar.diagnostics.any { it.gameNumber == 2 && it.code == DiagnosticCode.DRIFT_SYNERGY_MISMATCH && it.message.contains("Ezreal") },
            "Ezreal + Lulu MUST trigger Bot-Sup synergy mismatch: ${rPar.diagnostics.filter { it.gameNumber == 2 }}"
        )
        assertTrue(
            rPar.diagnostics.any { it.gameNumber == 2 && it.code == DiagnosticCode.DRIFT_BAN_RISK && it.champion == "Azir" },
            "Scrim must_ban Azir MUST trigger DRIFT_BAN_RISK: ${rPar.diagnostics.filter { it.gameNumber == 2 }}"
        )
        assertTrue(
            rPar.diagnostics.any { it.gameNumber == 3 && it.code == DiagnosticCode.DRIFT_SYNERGY_MISMATCH && it.message.contains("Kalista") },
            "Kalista + Karma MUST trigger Bot-Sup synergy mismatch: ${rPar.diagnostics.filter { it.gameNumber == 3 }}"
        )

        // 4. F-15b: Dplus KIA Lucid loads exact comfort_count_ge3 (17) and untruncated pool
        val dk = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "48179")!!
        val lucid = dk.activeLineup["jungle"]!!
        assertTrue(lucid.comfortCountGe3 >= 17, "Expected Lucid comfortCountGe3 >= 17, got ${lucid.comfortCountGe3}")
        assertTrue(lucid.pool.size >= lucid.comfortCountGe3)
    }

    @Test
    fun `standalone offline null dataDir loads bundled 44 teams, Elo, Head Coach, RoFS Minimax, Role Pinch, and org aliases`() {
        // Verify org aliases resolve cleanly even with dataDir == null
        assertEquals("47619" to "Movistar KOI", DRiftCoachPackAnalyzer.resolveTeamIdentity("MKOI", null))
        assertEquals("53168" to "GIANTX", DRiftCoachPackAnalyzer.resolveTeamIdentity("GX", null))
        assertEquals("52661" to "Shifters", DRiftCoachPackAnalyzer.resolveTeamIdentity("BDS", null))
        assertEquals("54398" to "Los Ratones", DRiftCoachPackAnalyzer.resolveTeamIdentity("LR", null))
        assertEquals("47757" to "LEVIATÁN", DRiftCoachPackAnalyzer.resolveTeamIdentity("LEV", null))
        assertTrue(DRiftCoachPackAnalyzer.isKnownTeam("Cloud9 Kia", null))
        assertFalse(DRiftCoachPackAnalyzer.isKnownTeam("NotARealTeam999", null))

        // Standalone .zip simulation: dataDir == null must STILL populate Elo, Head Coach, RoFS Minimax, and Role Pinch!
        val dsl = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jg Vi | mid Orianna | bot Ezreal | sup Rell
            opp  1: top Rumble | jg Xin Zhao | mid Ryze | bot Varus | sup Nautilus
        """.trimIndent()
        val report = DRiftCoachPackAnalyzer.analyzeDriftDsl(dsl, dataDir = null)
        assertNotNull(report)
        assertNotNull(report!!.ourTeam, "Standalone bundled plugin MUST load ourTeam without workspace dataDir")
        assertNotNull(report.oppTeam, "Standalone bundled plugin MUST load oppTeam without workspace dataDir")
        assertEquals("IWillDominate", report.ourTeam!!.headCoach)
        assertEquals("Reignover", report.oppTeam!!.headCoach)
        assertTrue(report.ourTeam!!.elo > 1500.0 && report.oppTeam!!.elo > 1500.0)
        assertEquals(5, report.oppRolePinch.size, "Standalone plugin must compute all 5 opponent Role Pinch rows")
        assertTrue(
            report.firstSelectionCall.contains("Minimax floor"),
            "Standalone plugin must compute real 2026 RoFS Minimax floor, got: ${report.firstSelectionCall}"
        )
    }

    @Test
    fun `F-14 regression - 0W-2L+ losing traps (Blaber Skarner 0W-4L, Loki Aurora 0W-2L) never outrank healthy picks in safe swaps or packages`() {
        val dataDir = findRepoDataDir()

        // 1. Trigger a jungle safe-swap recommendation for Cloud9 Kia (Blaber is 0W-4L on Skarner!)
        val jglConflictDsl = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jg Vi | mid Orianna | bot Ezreal | sup Rell
            opp  1: top Rumble | jg Nocturne | mid Ryze | bot Varus | sup Nautilus
            game 2: top Ornn | jg Vi | mid Azir | bot Jinx | sup Braum
            opp  2: top Gnar | jg Sejuani | mid Viktor | bot Kai'Sa | sup Alistar
        """.trimIndent()
        val jglReport = DRiftCoachPackAnalyzer.analyzeDriftDsl(jglConflictDsl, dataDir)!!
        val jglDup = jglReport.diagnostics.first {
            it.gameNumber == 2 && it.role == "jungle" && it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT
        }
        assertTrue(jglDup.suggestedSwaps.isNotEmpty())
        assertTrue(
            jglDup.suggestedSwaps.none { it.champion == "Skarner" },
            "Blaber's 0W-4L Skarner trap must NEVER appear in Top-3 safe swaps: ${jglDup.suggestedSwaps}"
        )

        // 2. Trigger a mid safe-swap recommendation for Cloud9 Kia (Loki is 0W-2L on Aurora!)
        val midConflictDsl = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jg Vi | mid Orianna | bot Ezreal | sup Rell
            opp  1: top Rumble | jg Nocturne | mid Ryze | bot Varus | sup Nautilus
            game 2: top Ornn | jg Xin Zhao | mid Orianna | bot Jinx | sup Braum
            opp  2: top Gnar | jg Sejuani | mid Viktor | bot Kai'Sa | sup Alistar
        """.trimIndent()
        val midReport = DRiftCoachPackAnalyzer.analyzeDriftDsl(midConflictDsl, dataDir)!!
        val midDup = midReport.diagnostics.first {
            it.gameNumber == 2 && it.role == "mid" && it.code == DiagnosticCode.DRIFT_FEARLESS_CONFLICT
        }
        assertTrue(midDup.suggestedSwaps.isNotEmpty())
        assertTrue(
            midDup.suggestedSwaps.none { it.champion == "Aurora" },
            "Loki's 0W-2L Aurora trap must NEVER appear in Top-3 safe swaps: ${midDup.suggestedSwaps}"
        )

        // 3. No coordinated package should inject a 0W-2L+ starter trap (Skarner/Aurora/Lucian/Malphite for C9)
        val c9 = DRiftCoachPackAnalyzer.loadTeamDossier(dataDir, "47351")!!
        for (pkg in midReport.coordinatedPackages) {
            for ((role, champ) in pkg.changes) {
                val pe = c9.activeLineup[role]?.pool?.find { it.champion == champ }
                assertFalse(
                    DRiftCoachPackAnalyzer.isZeroWinTrap(pe),
                    "Coordinated package ${pkg.title} injected 0W-2L+ trap $champ ($role): $pe"
                )
            }
        }
    }

    @Test
    fun `F2-18 parity - 5-man engageSum equals 4 warns Low hard-engage matching Web and MCP while 4-pick partial comp skips engage warning`() {
        val dataDir = findRepoDataDir()
        // K'Sante(2) + Nidalee(0) + Orianna(2) + Ezreal(0) + Lulu(0) => engageSum == 4 (5 picks) -> MUST warn Low hard-engage!
        val engage4Pack = """
            match Cloud9 Kia vs LYON
            game 1: top K'Sante | jg Nidalee | mid Orianna | bot Ezreal | sup Lulu
            opp  1: top Ornn | jg Sejuani | mid Azir | bot Varus | sup Rell
        """.trimIndent()
        val r5 = DRiftCoachPackAnalyzer.analyzeDriftDsl(engage4Pack, dataDir)!!
        assertTrue(
            r5.diagnostics.any {
                it.code == DiagnosticCode.DRIFT_COMP_WEAKNESS && it.message.contains("Low hard-engage")
            },
            "5-man comp with engageSum==4 MUST trigger Low hard-engage (matching Web/MCP <= 4): ${r5.diagnostics}"
        )

        // 4-pick partial comp missing Support must NOT falsely trigger Low hard-engage before Support is selected
        val partial4Pack = """
            {
              "schema": "d_rift_coach_pack_v1",
              "ourTeamId": "47351", "ourTeamName": "Cloud9 Kia",
              "oppTeamId": "54198", "oppTeamName": "LYON",
              "bo5Plans": [{
                "gameNumber": 1,
                "ourPicks": { "top": "Ornn", "jungle": "Viego", "mid": "Orianna", "bot": "Ezreal" },
                "oppExpected": { "top": "Gnar", "jungle": "Sejuani", "mid": "Azir", "bot": "Varus", "support": "Rell" }
              }]
            }
        """.trimIndent()
        val r4 = DRiftCoachPackAnalyzer.analyze(partial4Pack, dataDir)!!
        assertTrue(
            r4.diagnostics.none { it.message.contains("Low hard-engage") },
            "4-pick partial comp missing support must NOT fire Low hard-engage: ${r4.diagnostics}"
        )
    }
}
