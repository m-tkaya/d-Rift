package com.drift.plugin.engine

import com.drift.plugin.model.*
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.nio.file.Files
import java.nio.file.Path
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.roundToInt

/**
 * Pure Kotlin deterministic analyzer for d-Rift Bo5 Hard Fearless Coach Packs (`.drift.json`).
 * Zero external network calls ($0 runtime) — reads strictly from the workspace's `web/public/data`
 * official GRID aggregate bundles (COMP-01 safe).
 *
 * Evaluates 15 real pro-LoL draft parameters backed by official GRID telemetry:
 *  1. Team AD/AP damage split (incl. 3-tank + 1-carry & 0-carry floor) + enemy armor/MR tank density
 *  2. True minion waveclear & siege defense (`waveclear` + `range_poke`)
 *  3. True primary tank vs bruiser frontline & hard-engage coverage (`is_tank`, `frontline`, `engage`)
 *  4. Peel / disengage vs enemy dive/engage threat (`peel` vs `oppEngage`)
 *  5. Scaling curve, tempo power-window sync & mid-jungle early-prio (`scaling`, `early_prio`)
 *  6. Tank-shred sustained DPS / %HP threat vs >=2 enemy tanks (`tank_shred`)
 *  7. Point-and-click lockdown CC vs high-mobility threats (`lockdown_cc`)
 *  8. 1-3-1 sidelane dueling anchor vs enemy split-pushers (`sidelane`)
 *  9. Comp archetype cohesion & counter-archetype fit (`front_to_back`, `dive`, `poke_siege`, etc.)
 * 10. Blind-pick safety & pro sample reliability (`blind_safety`, `pro_picks`, `patch_presence`)
 * 11. Multi-role flex ambiguity (`active_role_probs` spread)
 * 12. Starter player comfort, Empirical Bayes WR, lane GD@14 & hot streak
 * 13. Team organizational draft DNA (`team_habits.all_picks` & `p1_picks`)
 * 14. Direct lane matchup (`lane_counters`), full-comp counters (`counter_lifts`) & ally synergies (`synergy_lifts`)
 * 15. Opponent Phase-1 & Phase-2 ban risk + Hard Fearless burn safety
 */
object DRiftCoachPackAnalyzer {

    val ROLES: List<String> = listOf("top", "jungle", "mid", "bot", "support")
    private val CARRY_ROLES: Set<String> = setOf("top", "jungle", "mid", "bot")
    private val HIGH_MOBILITY_THREATS: Set<String> = setOf(
        "Ahri", "Akali", "Ambessa", "Aurora", "Camille", "Ezreal", "Irelia",
        "K'Sante", "Kai'Sa", "Kalista", "Kindred", "LeBlanc", "Lee Sin",
        "Lucian", "Sylas", "Viego", "Yone", "Zeri"
    )
    private val RELIABLE_LOCKDOWN: Set<String> = setOf(
        "Alistar", "Annie", "Braum", "Cassiopeia", "Galio", "Leona", "Lissandra",
        "Malzahar", "Maokai", "Nautilus", "Pantheon", "Poppy", "Rell", "Renekton",
        "Sejuani", "Skarner", "Taliyah", "Twisted Fate", "Vex", "Vi"
    )
    private val SIDELANE_THREATS: Set<String> = setOf(
        "Ambessa", "Camille", "Fiora", "Garen", "Gwen", "Jax", "K'Sante",
        "Nasus", "Ryze", "Sion", "Tryndamere", "Yorick"
    )
    private val AA_BUFF_ENCHANTERS: Set<String> = setOf("Lulu", "Milio", "Yuumi")
    private val PASSIVE_ENCHANTERS: Set<String> = setOf("Yuumi", "Sona", "Soraka", "Janna", "Nami", "Lulu", "Milio")
    private val ENGAGE_TANK_SUPS: Set<String> = setOf(
        "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Braum", "Poppy", "Tahm Kench", "Thresh", "Blitzcrank", "Maokai", "Amumu"
    )
    private val HARD_CC_ENGAGE_SUPS: Set<String> = setOf(
        "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Braum", "Blitzcrank", "Poppy", "Thresh", "Maokai", "Amumu"
    )
    private val POKE_PUSH_SUPS: Set<String> = setOf("Karma", "Lux", "Bard", "Neeko", "Heimerdinger", "Zyra", "Vel'Koz")
    private val HYPER_CARRY_BOTS: Set<String> = setOf("Jinx", "Aphelios", "Kog'Maw", "Zeri", "Twitch", "Smolder", "Vayne", "Sivir", "Yunara")
    private val ALLIN_CC_BOTS: Set<String> = setOf("Kai'Sa", "Samira")
    private val LUCIAN_ENABLERS: Set<String> = setOf("Nami", "Milio", "Braum", "Sona", "Karma", "Yuumi")
    private val PEEL_WARDEN_SUPS: Set<String> = setOf("Braum", "Tahm Kench", "Renata Glasc", "Milio", "Lulu", "Poppy", "Janna", "Thresh", "Taric")
    private val KNOCKUP_ENABLERS: Set<String> = setOf(
        "Alistar", "Rakan", "Rell", "Ornn", "Gragas", "Wukong", "Jarvan IV", "Vi", "Diana", "Malphite",
        "Nautilus", "Poppy", "Azir", "Rek'Sai", "Sion", "Xin Zhao", "Zac", "Cho'Gath", "Braum", "Aatrox", "Blitzcrank", "Lee Sin",
        "Yone", "K'Sante", "Taliyah", "Sejuani", "Maokai", "Nami", "Janna",
        "Galio", "Gnar", "Orianna", "Thresh", "Kalista", "Lulu", "Sett", "Qiyana", "Zaahen", "Nilah", "Neeko", "Tahm Kench", "Zyra"
    )
    private val RELIABLE_CC_SETUP: Set<String> = setOf(
        "Renekton", "Pantheon", "Twisted Fate", "Lissandra", "Galio", "Nautilus", "Leona", "Maokai",
        "Vi", "Ryze", "Annie", "Sejuani", "Braum", "Alistar", "Rell", "Skarner", "Poppy", "Amumu", "Malzahar", "Taliyah"
    )
    private val MELEE_CHAMPS: Set<String> = setOf(
        "Aatrox", "Akali", "Alistar", "Ambessa", "Amumu", "Bel'Veth", "Blitzcrank", "Braum", "Briar",
        "Camille", "Cho'Gath", "Darius", "Diana", "Dr. Mundo", "Ekko", "Evelynn", "Fiora", "Fizz", "Galio",
        "Gangplank", "Garen", "Gnar", "Gragas", "Gwen", "Hecarim", "Illaoi", "Irelia", "Jarvan IV",
        "Jax", "K'Sante", "Kassadin", "Katarina", "Kayn", "Kha'Zix", "Kled", "Lee Sin", "Leona", "Lillia", "Locke",
        "Malphite", "Maokai", "Master Yi", "Mordekaiser", "Naafiri", "Nasus", "Nautilus", "Nilah",
        "Nocturne", "Nunu & Willump", "Olaf", "Ornn", "Pantheon", "Poppy", "Pyke", "Qiyana",
        "Rakan", "Rammus", "Rek'Sai", "Rell", "Renekton", "Rengar", "Riven", "Rumble", "Sejuani", "Sett",
        "Shaco", "Shen", "Shyvana", "Singed", "Sion", "Skarner", "Sylas", "Tahm Kench", "Talon",
        "Taric", "Trundle", "Tryndamere", "Udyr", "Vi", "Viego", "Volibear", "Warwick", "Wukong",
        "Xin Zhao", "Yasuo", "Yone", "Yorick", "Zaahen", "Zac", "Zed"
    )
    private val BALL_DELIVERY_PARTNERS: Set<String> = setOf(
        "Jarvan IV", "Wukong", "Nocturne", "Vi", "Xin Zhao", "Maokai", "Rakan", "Alistar", "Ambessa", "Malphite",
        "Zac", "Camille", "Diana", "Hecarim", "Lee Sin", "Rek'Sai", "Rell", "Sejuani", "Leona", "Nautilus"
    )
    private val PRIMARY_INITIATORS: Set<String> = setOf(
        "Ornn", "Alistar", "Rell", "Nautilus", "Sejuani", "Maokai", "Jarvan IV", "Vi", "Leona",
        "Rakan", "Amumu", "Skarner", "Wukong", "Malphite", "Nocturne", "Zac", "Neeko", "Annie", "Kennen", "Bard", "Blitzcrank"
    )
    private val AOE_WOMBO_PAYOFFS: Set<String> = setOf(
        "Orianna", "Rumble", "Aurora", "Miss Fortune", "Ziggs", "Kennen", "Viktor", "Neeko", "Yone",
        "Galio", "Renata Glasc", "Anivia", "Brand", "Hwei", "Seraphine", "Cassiopeia", "Azir", "Jinx", "Aphelios", "Smolder", "Zyra", "Fiddlesticks"
    )
    private val GLOBAL_COLLAPSE_CHAMPS: Set<String> = setOf(
        "Nocturne", "Twisted Fate", "Galio", "Shen", "Pantheon", "Taliyah", "Kai'Sa", "Gangplank", "Karthus"
    )
    private val RESET_CARRIES: Set<String> = setOf(
        "Viego", "Jinx", "Tristana", "Kai'Sa", "Pyke", "Bel'Veth", "Katarina", "Master Yi", "Samira", "Locke"
    )
    private val BURST_PICK_ENABLERS: Set<String> = setOf(
        "Vi", "Pantheon", "Nautilus", "Lissandra", "Ahri", "Syndra", "LeBlanc", "Annie", "Maokai", "Blitzcrank", "Thresh", "Elise", "Leona"
    )
    private val HIGH_ECON_CARRIES: Set<String> = setOf(
        "Gwen", "Fiora", "Jax", "Camille", "Jayce", "Ambessa", "Gangplank", "Kayle", "Vladimir", "Yorick", "Aurora",
        "Viego", "Kindred", "Graves", "Lillia", "Karthus", "Nidalee", "Bel'Veth", "Master Yi", "Evelynn", "Shyvana", "Zed", "Qiyana", "Kayn",
        "Azir", "Viktor", "Ryze", "Cassiopeia", "Syndra", "Yone", "Yasuo", "Smolder", "Tristana", "Corki", "Aurelion Sol", "Kassadin", "Akali", "Sylas", "Hwei", "Mel", "Locke",
        "Jinx", "Aphelios", "Kai'Sa", "Zeri", "Sivir", "Xayah", "Caitlyn", "Lucian", "Kalista", "Kog'Maw", "Vayne", "Draven", "Twitch", "Yunara", "Samira", "Nilah"
    )
    private val CASTER_POKE_BOTS: Set<String> = setOf("Ezreal", "Jhin", "Varus", "Miss Fortune", "Corki")
    private val PURE_POKE_CHAMPS: Set<String> = setOf(
        "Jayce", "Varus", "Ezreal", "Ziggs", "Nidalee", "Xerath", "Vel'Koz", "Zoe", "Hwei", "Caitlyn", "Lux"
    )
    private val HARD_DIVE_COMMIT: Set<String> = setOf(
        "Nocturne", "Vi", "Akali", "Leona", "Diana", "Camille", "Ambessa", "Kai'Sa", "Alistar", "Rell", "Rakan", "Wukong", "Jarvan IV", "Malphite", "Zac", "Samira", "Nilah", "Briar", "Hecarim"
    )
    private val OBJECTIVE_ZONE_CONTROLLERS: Set<String> = setOf(
        "Anivia", "Orianna", "Rumble", "Viktor", "Taliyah", "Hwei", "Ziggs", "Aurora", "Maokai",
        "Renata Glasc", "Braum", "Azir", "Cassiopeia", "Zyra", "Brand", "Gangplank", "Heimerdinger", "Veigar", "Syndra",
        "Gragas", "Poppy", "Jarvan IV", "Bard", "Neeko", "Karma", "Seraphine",
        "Ornn", "Sejuani", "Leona", "Alistar", "Rell", "Skarner", "Amumu", "Malphite", "Sion", "Gnar",
        "Wukong", "Zac", "Kennen", "Fiddlesticks", "Swain"
    )
    private val OBJECTIVE_BURN_DPS: Set<String> = setOf(
        "Azir", "Cassiopeia", "Kalista", "Kai'Sa", "Jinx", "Aphelios", "Kog'Maw", "Vayne", "Brand",
        "Zyra", "Lillia", "Vi", "Kindred", "Bel'Veth", "Master Yi", "Gwen", "Varus", "Sivir",
        "Tristana", "Xayah", "Smolder", "Yunara", "Karthus", "Heimerdinger", "Ryze", "Mordekaiser",
        "Caitlyn", "Ashe", "Corki", "Zeri", "Yone", "Yasuo", "Xin Zhao", "Miss Fortune",
        "Viego", "Trundle", "Nocturne"
    )
    private data class CachedEntry<T>(val mtimeMs: Long, val value: T)
    private val draftModelCache = ConcurrentHashMap<Path, CachedEntry<DraftModelSummary>>()
    private val teamDossierCache = ConcurrentHashMap<Path, CachedEntry<TeamDossierSummary>>()
    private val teamsIndexCache = ConcurrentHashMap<Path, CachedEntry<Map<String, Pair<String, String>>>>()
    private val bundledTeamDossierCache = ConcurrentHashMap<String, TeamDossierSummary>()
    @Volatile
    private var bundledDraftModelCache: DraftModelSummary? = null
    @Volatile
    private var bundledTeamsIndexCache: Map<String, Pair<String, String>>? = null
    private val FARM_FRAGILE_JUNGLERS: Set<String> = setOf("Lillia", "Karthus", "Viego", "Kindred", "Bel'Veth", "Shyvana", "Evelynn", "Master Yi", "Graves")
    private const val MIN_ROLE_PROB_FOR_LEGAL_BO5 = 0.15
    private const val MIN_ROLE_PROB_FOR_SWAP = 0.35
    private const val OPP_P1_BAN_RISK_THRESHOLD = 0.14
    private const val PROTECT_BAN_RISK_THRESHOLD = 0.24

    /** True primary tank requires frontline >= 3 (excludes Rakan [1] and Blitzcrank/Thresh/Taric [2]). */
    fun isPrimaryTank(cm: ChampionEntry?): Boolean = cm != null && cm.frontline >= 3 && cm.isTank

    /** Unified 0W-2L+ winless-trap predicate matching TypeScript `draft-engine.ts` (never reward 0-win volume!). */
    fun isZeroWinTrap(pe: PoolEntry?): Boolean = pe != null && pe.games >= 2 && pe.wins == 0

    /** Official LoL melee classification (Rakan changed to melee in Riot Patch 12.22 and triggers Sejuani E; Thresh is 450-range ranged; Lillia/Evelynn/Locke are melee). */
    fun isMeleeChampion(champion: String): Boolean = champion in MELEE_CHAMPS

    private val CANONICAL_TEAM_NAME_TO_ID: Map<String, Pair<String, String>> = mapOf(
        "g2 esports" to ("47380" to "G2 Esports"),
        "g2" to ("47380" to "G2 Esports"),
        "lyon" to ("54198" to "LYON"),
        "karmine corp" to ("53165" to "Karmine Corp"),
        "kc" to ("53165" to "Karmine Corp"),
        "team liquid alienware" to ("47363" to "Team Liquid Alienware"),
        "team liquid" to ("47363" to "Team Liquid Alienware"),
        "tl" to ("47363" to "Team Liquid Alienware"),
        "movistar koi" to ("47619" to "Movistar KOI"),
        "koi" to ("47619" to "Movistar KOI"),
        "mkoi" to ("47619" to "Movistar KOI"),
        "cloud9 kia" to ("47351" to "Cloud9 Kia"),
        "cloud9" to ("47351" to "Cloud9 Kia"),
        "c9" to ("47351" to "Cloud9 Kia"),
        "flyquest" to ("340" to "FlyQuest"),
        "fly" to ("340" to "FlyQuest"),
        "team vitality" to ("47370" to "Team Vitality"),
        "vit" to ("47370" to "Team Vitality"),
        "giantx" to ("53168" to "GIANTX"),
        "gx" to ("53168" to "GIANTX"),
        "fnatic" to ("47376" to "Fnatic"),
        "fnc" to ("47376" to "Fnatic"),
        "natus vincere" to ("55749" to "Natus Vincere"),
        "navi" to ("55749" to "Natus Vincere"),
        "disguised" to ("52416" to "Disguised"),
        "dsg" to ("52416" to "Disguised"),
        "sentinels" to ("56389" to "Sentinels"),
        "sen" to ("56389" to "Sentinels"),
        "shifters" to ("52661" to "Shifters"),
        "bds" to ("52661" to "Shifters"),
        "shopify rebellion" to ("53073" to "Shopify Rebellion"),
        "sr" to ("53073" to "Shopify Rebellion"),
        "sk gaming" to ("353" to "SK Gaming"),
        "sk" to ("353" to "SK Gaming"),
        "team heretics" to ("47435" to "Team Heretics"),
        "th" to ("47435" to "Team Heretics"),
        "dignitas" to ("47499" to "Dignitas"),
        "dig" to ("47499" to "Dignitas"),
        "gen.g esports" to ("47558" to "Gen.G Esports"),
        "gen.g" to ("47558" to "Gen.G Esports"),
        "geng" to ("47558" to "Gen.G Esports"),
        "hanwha life esports" to ("406" to "Hanwha Life Esports"),
        "hle" to ("406" to "Hanwha Life Esports"),
        "t1" to ("47494" to "T1"),
        "vivo keyd stars" to ("48173" to "Vivo Keyd Stars"),
        "vks" to ("48173" to "Vivo Keyd Stars"),
        "100 thieves" to ("47497" to "100 Thieves"),
        "100t" to ("47497" to "100 Thieves"),
        "kt rolster" to ("407" to "KT Rolster"),
        "kt" to ("407" to "KT Rolster"),
        "loud" to ("47960" to "LOUD"),
        "dplus kia" to ("48179" to "Dplus KIA"),
        "dk" to ("48179" to "Dplus KIA"),
        "red kalunga" to ("52573" to "RED Kalunga"),
        "furia" to ("47389" to "FURIA"),
        "fur" to ("47389" to "FURIA"),
        "pain gaming" to ("3389" to "Pain Gaming"),
        "png" to ("3389" to "Pain Gaming"),
        "isurus" to ("54284" to "Isurus"),
        "isg" to ("54284" to "Isurus"),
        "bnk fearx" to ("4035" to "BNK FearX"),
        "fearx" to ("4035" to "BNK FearX"),
        "bfx" to ("4035" to "BNK FearX"),
        "leviatán" to ("47757" to "LEVIATÁN"),
        "leviatan" to ("47757" to "LEVIATÁN"),
        "lev" to ("47757" to "LEVIATÁN"),
        "rogue" to ("106" to "Rogue"),
        "rge" to ("106" to "Rogue"),
        "drx" to ("47961" to "DRX"),
        "oksavingsbank brion" to ("52817" to "OKSavingsBank BRION"),
        "bro" to ("52817" to "OKSavingsBank BRION"),
        "nongshim red force" to ("52747" to "NONGSHIM RED FORCE"),
        "ns" to ("52747" to "NONGSHIM RED FORCE"),
        "fluxo w7m" to ("48070" to "Fluxo W7M"),
        "dn freecs" to ("3483" to "DN FREECS"),
        "dnf" to ("3483" to "DN FREECS"),
        "maryville university" to ("20484" to "Maryville University"),
        "los ratones" to ("54398" to "Los Ratones"),
        "lr" to ("54398" to "Los Ratones"),
        "zeu5 esports" to ("46113" to "Zeu5 Esports"),
        "zeu5" to ("46113" to "Zeu5 Esports"),
        "cupid esports" to ("57774" to "Cupid Esports"),
        "karmine corp blue" to ("48007" to "Karmine Corp Blue"),
        "kcb" to ("48007" to "Karmine Corp Blue"),
        "fuego" to ("46230" to "Fuego")
    )

    fun isCoachPackFileName(fileName: String): Boolean {
        val lower = fileName.lowercase(Locale.ROOT)
        return lower.endsWith(".drift.json") || lower.startsWith("d-rift-coach-pack")
    }

    fun isDriftDslFileName(fileName: String): Boolean {
        return fileName.lowercase(Locale.ROOT).endsWith(".drift")
    }

    private fun parseTeamsIndexLookup(jsonText: String): Map<String, Pair<String, String>> {
        val out = mutableMapOf<String, Pair<String, String>>()
        runCatching {
            val root = JsonParser.parseString(jsonText).asJsonObject
            val teams = root.getAsJsonArray("teams") ?: return@runCatching
            for (el in teams) {
                if (!el.isJsonObject) continue
                val o = el.asJsonObject
                val tid = o.get("team_id")?.asString ?: continue
                val tname = o.get("team_name")?.asString ?: continue
                val pair = tid to tname
                out[tname.lowercase(Locale.ROOT)] = pair
                out[tid] = pair
            }
        }
        return out
    }

    private fun loadBundledTeamsIndex(): Map<String, Pair<String, String>> {
        bundledTeamsIndexCache?.let { return it }
        val stream = DRiftCoachPackAnalyzer::class.java.classLoader
            ?.getResourceAsStream("drift-data/teams_index.json")
            ?: return emptyMap()
        val text = runCatching { stream.bufferedReader(Charsets.UTF_8).use { it.readText() } }.getOrNull()
            ?: return emptyMap()
        return parseTeamsIndexLookup(text).also { bundledTeamsIndexCache = it }
    }

    private fun loadTeamsIndexLookup(dataDir: Path?): Map<String, Pair<String, String>> {
        if (dataDir != null) {
            val idxFile = dataDir.resolve("teams_index.json").toAbsolutePath().normalize()
            if (Files.isRegularFile(idxFile)) {
                val mtimeMs = runCatching { Files.getLastModifiedTime(idxFile).toMillis() }.getOrDefault(-1L)
                teamsIndexCache[idxFile]?.let { cached ->
                    if (cached.mtimeMs == mtimeMs) return cached.value
                }
                val parsed = runCatching { Files.readString(idxFile) }.getOrNull()?.let { parseTeamsIndexLookup(it) }
                if (parsed != null && parsed.isNotEmpty()) {
                    if (mtimeMs >= 0L) teamsIndexCache[idxFile] = CachedEntry(mtimeMs, parsed)
                    return parsed
                }
            }
        }
        return loadBundledTeamsIndex()
    }

    fun isKnownTeam(rawName: String, dataDir: Path?): Boolean {
        val cleaned = rawName.trim()
        if (cleaned.isEmpty()) return false
        val key = cleaned.lowercase(Locale.ROOT)
        if (key in CANONICAL_TEAM_NAME_TO_ID) return true
        val idx = loadTeamsIndexLookup(dataDir)
        return key in idx || cleaned in idx
    }

    fun resolveTeamIdentity(rawName: String, dataDir: Path?): Pair<String, String> {
        val cleaned = rawName.trim()
        val key = cleaned.lowercase(Locale.ROOT)
        CANONICAL_TEAM_NAME_TO_ID[key]?.let { return it }
        val idx = loadTeamsIndexLookup(dataDir)
        idx[key]?.let { return it }
        idx[cleaned]?.let { return it }
        return cleaned to cleaned
    }

    /**
     * Parses a `.drift` Bo5 Hard Fearless DSL document into a structured `CoachPack`
     * using the exact `DriftLexer` token stream (zero regex shortcuts).
     */
    fun parseDriftDsl(dslText: String, dataDir: Path? = null): CoachPack? {
        val lexer = com.drift.plugin.dsl.DriftLexer()
        lexer.start(dslText, 0, dslText.length, com.drift.plugin.dsl.DriftLexer.STATE_LINE_START)

        var ourRaw = ""
        var oppRaw = ""
        val ourGames = linkedMapOf<Int, MutableMap<String, String>>()
        val oppGames = linkedMapOf<Int, MutableMap<String, String>>()

        var inMatch = false
        var seenVs = false
        var curGameSide: String? = null
        var curGameNum: Int? = null
        var curRole: String? = null

        while (lexer.tokenType != null) {
            val tt = lexer.tokenType
            val tok = dslText.substring(lexer.tokenStart, lexer.tokenEnd).trim()
            when (tt) {
                com.drift.plugin.dsl.DriftTokenTypes.MATCH_KEYWORD -> {
                    inMatch = true
                    seenVs = false
                    curGameSide = null
                    curGameNum = null
                    curRole = null
                }
                com.drift.plugin.dsl.DriftTokenTypes.VS_KEYWORD -> {
                    if (inMatch) seenVs = true
                }
                com.drift.plugin.dsl.DriftTokenTypes.TEAM_NAME -> {
                    if (inMatch) {
                        if (!seenVs) ourRaw = tok else oppRaw = tok
                    }
                }
                com.drift.plugin.dsl.DriftTokenTypes.GAME_KEYWORD -> {
                    inMatch = false
                    curGameSide = "ourPicks"
                    curGameNum = null
                    curRole = null
                }
                com.drift.plugin.dsl.DriftTokenTypes.OPP_KEYWORD -> {
                    inMatch = false
                    curGameSide = "oppExpected"
                    curGameNum = null
                    curRole = null
                }
                com.drift.plugin.dsl.DriftTokenTypes.NUMBER -> {
                    if (curGameSide != null && curGameNum == null) {
                        curGameNum = tok.toIntOrNull()
                    }
                }
                com.drift.plugin.dsl.DriftTokenTypes.ROLE_KEYWORD -> {
                    curRole = com.drift.plugin.dsl.DriftLexer.canonicalRole(tok)
                }
                com.drift.plugin.dsl.DriftTokenTypes.CHAMPION_NAME -> {
                    val gn = curGameNum
                    val rl = curRole
                    if (gn != null && rl != null && tok.isNotEmpty() && !tok.contains("IntellijIdeaRulezzz")) {
                        val target = if (curGameSide == "oppExpected") {
                            oppGames.getOrPut(gn) { linkedMapOf() }
                        } else {
                            ourGames.getOrPut(gn) { linkedMapOf() }
                        }
                        target[rl] = tok
                    }
                    curRole = null
                }
                com.drift.plugin.dsl.DriftTokenTypes.NEWLINE -> {
                    inMatch = false
                    seenVs = false
                    curGameSide = null
                    curGameNum = null
                    curRole = null
                }
            }
            lexer.advance()
        }

        val allGameNums = (ourGames.keys + oppGames.keys).toSortedSet()
        if (allGameNums.isEmpty() && ourRaw.isEmpty() && oppRaw.isEmpty()) return null

        val (ourId, ourName) = if (ourRaw.isNotEmpty()) resolveTeamIdentity(ourRaw, dataDir) else ("47351" to "Cloud9 Kia")
        val (oppId, oppName) = if (oppRaw.isNotEmpty()) resolveTeamIdentity(oppRaw, dataDir) else ("54198" to "LYON")

        val plans = allGameNums.map { gn ->
            Bo5GamePlan(
                gameNumber = gn,
                ourPicks = ourGames[gn]?.toMap().orEmpty(),
                oppExpected = oppGames[gn]?.toMap().orEmpty(),
                notes = ""
            )
        }
        return CoachPack(
            schema = "d_rift_dsl_v1",
            ourTeamId = ourId,
            ourTeamName = ourName,
            oppTeamId = oppId,
            oppTeamName = oppName,
            bo5Plans = plans,
            scrimMustBans = emptySet()
        )
    }

    fun analyzeDriftDsl(dslText: String, dataDir: Path?): CoachPackAnalysisReport? {
        val pack = parseDriftDsl(dslText, dataDir) ?: return null
        return analyzePack(pack, dataDir)
    }

    fun looksLikeCoachPackJson(text: String): Boolean {
        return (text.contains("\"d_rift_coach_pack_v1\"") || text.contains("\"draftedge_coach_pack_v1\"")) &&
            text.contains("\"bo5Plans\"")
    }

    /**
     * Walk upward from `startPath` to locate `web/public/data/draft_model.json`.
     */
    fun findPublicDataDir(startPath: Path?): Path? {
        var cur = startPath?.toAbsolutePath()?.normalize()
        var depth = 0
        while (cur != null && depth < 8) {
            val candidate = cur.resolve("web").resolve("public").resolve("data")
            if (Files.isRegularFile(candidate.resolve("draft_model.json"))) {
                return candidate
            }
            if (Files.isRegularFile(cur.resolve("draft_model.json"))) {
                return cur
            }
            cur = cur.parent
            depth++
        }
        return null
    }

    fun parseCoachPack(jsonText: String): CoachPack? {
        return try {
            val root = JsonParser.parseString(jsonText).asJsonObject
            val schema = root.get("schema")?.asString ?: return null
            if (schema != "d_rift_coach_pack_v1" && schema != "draftedge_coach_pack_v1") return null
            val ourTeamId = root.get("ourTeamId")?.asString?.trim().orEmpty()
            val oppTeamId = root.get("oppTeamId")?.asString?.trim().orEmpty()
            if (ourTeamId.isEmpty() || oppTeamId.isEmpty()) return null
            val ourTeamName = root.get("ourTeamName")?.asString ?: ourTeamId
            val oppTeamName = root.get("oppTeamName")?.asString ?: oppTeamId
            val plansArr = root.getAsJsonArray("bo5Plans") ?: return null

            val plans = plansArr.mapNotNull { el ->
                if (!el.isJsonObject) return@mapNotNull null
                val obj = el.asJsonObject
                val gNum = obj.get("gameNumber")?.asInt ?: return@mapNotNull null
                Bo5GamePlan(
                    gameNumber = gNum,
                    ourPicks = readRoleMap(obj.get("ourPicks")),
                    oppExpected = readRoleMap(obj.get("oppExpected")),
                    notes = obj.get("notes")?.asString.orEmpty()
                )
            }.sortedBy { it.gameNumber }

            val scrimMustBans = mutableSetOf<String>()
            val scrimArr = root.getAsJsonArray("scrimIntel")
            if (scrimArr != null) {
                for (el in scrimArr) {
                    if (!el.isJsonObject) continue
                    val so = el.asJsonObject
                    val threat = so.get("threat")?.asString?.lowercase(Locale.ROOT)
                    val ch = so.get("champion")?.asString?.trim().orEmpty()
                    if (threat == "must_ban" && ch.isNotEmpty()) {
                        scrimMustBans.add(ch)
                    }
                }
            }

            CoachPack(
                schema = schema,
                ourTeamId = ourTeamId,
                ourTeamName = ourTeamName,
                oppTeamId = oppTeamId,
                oppTeamName = oppTeamName,
                bo5Plans = plans,
                scrimMustBans = scrimMustBans
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun parseDraftModelJson(jsonText: String): DraftModelSummary? {
        return try {
            val root = JsonParser.parseString(jsonText).asJsonObject
            val version = root.get("model_version")?.asString ?: "d-rift-v4"
            val champsObj = root.getAsJsonObject("champions") ?: JsonObject()
            val champions = mutableMapOf<String, ChampionEntry>()
            for ((name, el) in champsObj.entrySet()) {
                if (!el.isJsonObject) continue
                val co = el.asJsonObject
                // Role checks read this season's shares; `role_probs` is the learned policy's own table.
                val rpObj = co.getAsJsonObject("active_role_probs") ?: co.getAsJsonObject("role_probs")
                val rp = mutableMapOf<String, Double>()
                if (rpObj != null) {
                    for (r in ROLES) {
                        rp[r] = rpObj.get(r)?.asDouble ?: 0.0
                    }
                }
                val dmg = co.get("damage")?.asString?.uppercase(Locale.ROOT) ?: "MIX"
                val eng = co.get("engage")?.asInt ?: 1
                val front = co.get("frontline")?.asInt ?: 0
                val rPoke = co.get("range_poke")?.asInt ?: 1
                val arch = co.get("archetype")?.asString ?: "front_to_back"
                val priorArr = co.getAsJsonArray("prior_roles")
                val priorRolesSet = buildSet {
                    if (priorArr != null) {
                        for (pr in priorArr) {
                            if (pr.isJsonPrimitive) add(pr.asString.lowercase(Locale.ROOT))
                        }
                    }
                }
                champions[name] = ChampionEntry(
                    name = name,
                    damage = dmg,
                    engage = eng,
                    frontline = front,
                    peel = co.get("peel")?.asInt ?: 1,
                    rangePoke = rPoke,
                    earlyPrio = co.get("early_prio")?.asInt ?: 1,
                    scaling = co.get("scaling")?.asInt ?: 2,
                    archetype = arch,
                    proPicks = co.get("pro_picks")?.asInt ?: 0,
                    patchPresence = co.get("patch_presence")?.asDouble ?: 0.0,
                    patchPickRate = co.get("patch_pick_rate")?.asDouble ?: 0.0,
                    eloAdjEdge = co.get("elo_adj_edge")?.asDouble ?: 0.0,
                    blindSafety = co.get("blind_safety")?.asDouble ?: 0.55,
                    roleProbs = rp,
                    waveclear = co.get("waveclear")?.asInt ?: rPoke,
                    tankShred = co.get("tank_shred")?.asInt ?: if (dmg == "AD" || dmg == "MIX") 2 else 1,
                    lockdownCc = co.get("lockdown_cc")?.asInt ?: eng,
                    sidelane = co.get("sidelane")?.asInt ?: if (arch == "split_131") 3 else 0,
                    isTank = front >= 3 && (co.get("is_tank")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean ?: true),
                    priorRoles = priorRolesSet
                )
            }

            val habObj = root.getAsJsonObject("team_habits") ?: JsonObject()
            val teamHabits = mutableMapOf<String, TeamHabits>()
            for ((tid, el) in habObj.entrySet()) {
                if (!el.isJsonObject) continue
                val ho = el.asJsonObject
                teamHabits[tid] = TeamHabits(
                    p1Bans = readDoubleMap(ho.get("p1_bans")),
                    p2Bans = readDoubleMap(ho.get("p2_bans")),
                    p1Picks = readDoubleMap(ho.get("p1_picks")),
                    allPicks = readDoubleMap(ho.get("all_picks")),
                    bansAgainst = readDoubleMap(ho.get("bans_against"))
                )
            }

            val synLifts = readDoubleMap(root.get("synergy_lifts"))
            val ctrLifts = readDoubleMap(root.get("counter_lifts"))
            val laneCounters = mutableMapOf<String, LaneCounterEntry>()
            val lcArr = root.getAsJsonArray("lane_counters")
            if (lcArr != null) {
                for (el in lcArr) {
                    if (!el.isJsonObject) continue
                    val o = el.asJsonObject
                    val r = o.get("role")?.asString ?: continue
                    val ch = o.get("champ")?.asString ?: continue
                    val vs = o.get("vs")?.asString ?: continue
                    laneCounters["$r|$ch|$vs"] = LaneCounterEntry(
                        role = r,
                        champ = ch,
                        vs = vs,
                        games = o.get("games")?.asInt ?: 0,
                        eloEdge = o.get("elo_edge")?.asDouble ?: 0.0,
                        avgGd14 = o.get("avg_gd14")?.asDouble ?: 0.0
                    )
                }
            }

            val priorsObj = root.getAsJsonObject("outcome_priors")
            val whrMap = mutableMapOf<String, Double>()
            val srsMap = mutableMapOf<String, Double>()
            val pEloMap = mutableMapOf<String, Double>()
            if (priorsObj != null) {
                priorsObj.getAsJsonObject("whr_team")?.entrySet()?.forEach { (k, v) ->
                    if (v.isJsonPrimitive && v.asJsonPrimitive.isNumber) whrMap[k] = v.asDouble
                }
                priorsObj.getAsJsonObject("srs_gd14")?.entrySet()?.forEach { (k, v) ->
                    if (v.isJsonPrimitive && v.asJsonPrimitive.isNumber) srsMap[k] = v.asDouble
                }
                priorsObj.getAsJsonObject("player_elo")?.entrySet()?.forEach { (k, v) ->
                    if (v.isJsonPrimitive && v.asJsonPrimitive.isNumber) pEloMap[k] = v.asDouble
                }
            }
            val parsedPriors = com.drift.plugin.model.OutcomePriors(whrMap, srsMap, pEloMap)

            val w = root.getAsJsonObject("logistic_weights")
            val logisticWeights = if (w != null) {
                RoFsLogisticWeights(
                    eloDiff400 = w.get("elo_diff_400")?.asDouble ?: 0.0,
                    mapSideBlue = w.get("map_side_blue")?.asDouble ?: 0.1334,
                    firstPickOrder = w.get("first_pick_order")?.asDouble ?: 0.0,
                    playerEloDiff = w.get("player_elo_diff")?.asDouble ?: 0.0,
                    whrTeamDiff = w.get("whr_team_diff")?.asDouble ?: 0.0,
                    srsGd14Diff = w.get("srs_gd14_diff")?.asDouble ?: 0.0,
                    outcomePriors = parsedPriors
                )
            } else {
                RoFsLogisticWeights(outcomePriors = parsedPriors)
            }

            DraftModelSummary(version, champions, teamHabits, synLifts, ctrLifts, laneCounters, logisticWeights)
        } catch (_: Exception) {
            null
        }
    }

    /** Loads the bundled 173-champion GRID model packaged inside the plugin JAR when opening packs outside the d-Rift repo. */
    fun loadBundledDraftModel(): DraftModelSummary? {
        bundledDraftModelCache?.let { return it }
        val stream = DRiftCoachPackAnalyzer::class.java.classLoader
            ?.getResourceAsStream("drift-data/draft_model.json")
            ?: return null
        val text = runCatching { stream.bufferedReader(Charsets.UTF_8).use { it.readText() } }.getOrNull()
            ?: return null
        return parseDraftModelJson(text)?.also { bundledDraftModelCache = it }
    }

    fun loadDraftModel(dataDir: Path): DraftModelSummary? {
        val file = dataDir.resolve("draft_model.json").toAbsolutePath().normalize()
        if (!Files.isRegularFile(file)) return loadBundledDraftModel()
        val mtimeMs = runCatching { Files.getLastModifiedTime(file).toMillis() }.getOrDefault(-1L)
        draftModelCache[file]?.let { cached ->
            if (cached.mtimeMs == mtimeMs) return cached.value
        }
        val summary = runCatching { Files.readString(file) }.getOrNull()?.let { parseDraftModelJson(it) }
        if (summary != null && mtimeMs >= 0L) {
            draftModelCache[file] = CachedEntry(mtimeMs, summary)
        }
        return summary ?: loadBundledDraftModel()
    }

    /** Loads a bundled offline team dossier from `drift-data/teams/<teamId>.json` inside the plugin JAR. */
    fun loadBundledTeamDossier(teamId: String): TeamDossierSummary? {
        val safeId = teamId.filter { it.isLetterOrDigit() || it == '_' || it == '-' }
        if (safeId.isEmpty()) return null
        bundledTeamDossierCache[safeId]?.let { return it }
        val stream = DRiftCoachPackAnalyzer::class.java.classLoader
            ?.getResourceAsStream("drift-data/teams/$safeId.json")
            ?: return null
        val text = runCatching { stream.bufferedReader(Charsets.UTF_8).use { it.readText() } }.getOrNull()
            ?: return null
        return parseTeamDossierJson(text, safeId)?.also { bundledTeamDossierCache[safeId] = it }
    }

    fun loadTeamDossier(dataDir: Path?, teamId: String): TeamDossierSummary? {
        val safeId = teamId.filter { it.isLetterOrDigit() || it == '_' || it == '-' }
        if (safeId.isEmpty()) return null
        if (dataDir != null) {
            val file = dataDir.resolve("teams").resolve("$safeId.json").toAbsolutePath().normalize()
            if (Files.isRegularFile(file)) {
                val mtimeMs = runCatching { Files.getLastModifiedTime(file).toMillis() }.getOrDefault(-1L)
                teamDossierCache[file]?.let { cached ->
                    if (cached.mtimeMs == mtimeMs) return cached.value
                }
                val summary = runCatching { Files.readString(file) }.getOrNull()
                    ?.let { parseTeamDossierJson(it, safeId) }
                if (summary != null) {
                    if (mtimeMs >= 0L) {
                        teamDossierCache[file] = CachedEntry(mtimeMs, summary)
                    }
                    return summary
                }
            }
        }
        return loadBundledTeamDossier(safeId)
    }

    private fun parseTeamDossierJson(jsonText: String, safeId: String): TeamDossierSummary? {
        return try {
            val root = JsonParser.parseString(jsonText).asJsonObject
            val teamName = root.get("team_name")?.asString ?: safeId
            val elo = root.get("elo")?.asDouble ?: 1500.0
            val headCoach = root.getAsJsonObject("coach_dna")
                ?.getAsJsonObject("active_regime")
                ?.get("head_coach")?.asString
                ?: "Coaching Staff"

            val lineupObj = root.getAsJsonObject("active_lineup") ?: JsonObject()
            val lineup = mutableMapOf<String, PlayerSummary>()
            for (r in ROLES) {
                val po = lineupObj.getAsJsonObject(r) ?: continue
                val poolArr = po.getAsJsonArray("pool")
                val pool = mutableListOf<PoolEntry>()
                if (poolArr != null) {
                    for (pe in poolArr) {
                        if (!pe.isJsonObject) continue
                        val peo = pe.asJsonObject
                        val ch = peo.get("champion")?.asString ?: continue
                        val g = peo.get("games")?.asInt ?: 0
                        val w = peo.get("wins")?.asInt ?: 0
                        val rawWr = peo.get("raw_wr")?.asDouble ?: 0.0
                        val ebWr = peo.get("eb_wr")?.asDouble ?: ((w + 2.0) / (g + 4.0))
                        val gd14 = peo.get("avg_gd14")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asDouble ?: 0.0
                        val hot = peo.get("hot_streak")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean ?: false
                        pool.add(PoolEntry(ch, g, w, rawWr, ebWr, gd14, hot))
                    }
                }
                lineup[r] = PlayerSummary(
                    playerName = po.get("player_name")?.asString ?: r.uppercase(Locale.ROOT),
                    role = r,
                    games = po.get("games")?.asInt ?: 0,
                    winRate = po.get("win_rate")?.asDouble ?: 0.0,
                    pool = pool,
                    comfortCountGe3 = po.get("comfort_count_ge3")?.asInt ?: pool.count { it.games >= 3 },
                    playerId = po.get("player_id")?.asString ?: ""
                )
            }

            val protectRates = mutableMapOf<String, Double>()
            val protectArr = root.getAsJsonArray("protect_our_picks")
            if (protectArr != null) {
                for (pe in protectArr) {
                    if (!pe.isJsonObject) continue
                    val po = pe.asJsonObject
                    val ch = po.get("champion")?.asString ?: continue
                    val playerWr = po.get("player_wr")?.asDouble ?: 1.0
                    if (playerWr < 0.50) continue
                    val rate = po.get("ban_against_rate")?.asDouble ?: 0.0
                    protectRates[ch] = maxOf(protectRates[ch] ?: 0.0, rate)
                }
            }
            // Track Phase-1 bans_against separately for high-volume active starters (games >= 6,
            // e.g. Blaber's 9g Nocturne) so DRIFT_BAN_RISK warnings stay accurate without leaking
            // departed players' target bans (e.g. former mid APA's Ziggs) into isSafeSwapCandidate.
            val activeHighVolBanRates = mutableMapOf<String, Double>()
            val starterGamesByChamp = mutableMapOf<String, Int>()
            for (ps in lineup.values) {
                for (pe in ps.pool) {
                    starterGamesByChamp[pe.champion] = maxOf(starterGamesByChamp[pe.champion] ?: 0, pe.games)
                }
            }
            val p1BansAgainst = root.getAsJsonObject("explorer")
                ?.getAsJsonObject("scenarios")
                ?.getAsJsonObject("all")
                ?.getAsJsonObject("draft_flow")
                ?.getAsJsonObject("ban_phase_1")
                ?.getAsJsonArray("bans_against")
            if (p1BansAgainst != null) {
                for (be in p1BansAgainst) {
                    if (!be.isJsonObject) continue
                    val bo = be.asJsonObject
                    val ch = bo.get("champion")?.asString ?: continue
                    if ((starterGamesByChamp[ch] ?: 0) < 6) continue
                    val rate = bo.get("rate")?.asDouble ?: 0.0
                    activeHighVolBanRates[ch] = maxOf(activeHighVolBanRates[ch] ?: 0.0, rate)
                }
            }

            val cells = mutableListOf<SideOrderCell>()
            val matrixObj = root.getAsJsonObject("explorer")?.getAsJsonObject("side_order_matrix")
            if (matrixObj != null) {
                for (key in listOf("blue_fp", "blue_sp", "red_fp", "red_sp")) {
                    val co = matrixObj.getAsJsonObject(key) ?: continue
                    val g = co.get("games")?.asInt ?: 0
                    val w = co.get("wins")?.asInt ?: 0
                    val wr = co.get("wr")?.asDouble ?: 0.0
                    cells.add(SideOrderCell(key, g, w, wr))
                }
            }

            val redFpRate = root.getAsJsonObject("coach_dna")
                ?.getAsJsonObject("first_selection_2026")
                ?.get("red_side_first_pick_rate")
                ?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
                ?.asDouble ?: 0.0

            val tierStr = root.get("tier")?.asString ?: "tier1"
            TeamDossierSummary(
                teamId = safeId,
                teamName = teamName,
                elo = elo,
                headCoach = headCoach,
                rosterSeason = if (root.get("has_2026")?.asBoolean == false) 2025 else 2026,
                activeLineup = lineup,
                protectBanRates = protectRates,
                sideOrderCells = cells,
                redSideFirstPickRate = redFpRate,
                activeHighVolumeBanRates = activeHighVolBanRates,
                tier = tierStr
            )
        } catch (_: Exception) {
            null
        }
    }

    fun analyze(jsonText: String, dataDir: Path?): CoachPackAnalysisReport? {
        val pack = parseCoachPack(jsonText) ?: return null
        return analyzePack(pack, dataDir)
    }

    fun analyzePack(pack: CoachPack, dataDir: Path?): CoachPackAnalysisReport {
        val model = dataDir?.let { loadDraftModel(it) } ?: loadBundledDraftModel()
        val ourTeam = loadTeamDossier(dataDir, pack.ourTeamId)
        val oppTeam = loadTeamDossier(dataDir, pack.oppTeamId)

        val allPlanned = mutableSetOf<String>()
        for (gp in pack.bo5Plans) {
            allPlanned.addAll(gp.ourPicks.values)
            allPlanned.addAll(gp.oppExpected.values)
        }

        val oppHabits = model?.teamHabits?.get(pack.oppTeamId)
        val ourHabits = model?.teamHabits?.get(pack.ourTeamId)
        val oppP1Bans = oppHabits?.p1Bans.orEmpty()
        val oppP2Bans = oppHabits?.p2Bans.orEmpty()
        val ourProtect = ourTeam?.protectBanRates.orEmpty()
        val ourHighVolBans = ourTeam?.activeHighVolumeBanRates.orEmpty()

        fun isSafeSwapCandidate(champ: String, avoid: Set<String>, checkBanRisk: Boolean): Boolean {
            if (champ in avoid) return false
            if (checkBanRisk) {
                if ((oppP1Bans[champ] ?: 0.0) >= OPP_P1_BAN_RISK_THRESHOLD) return false
                if ((ourProtect[champ] ?: 0.0) >= PROTECT_BAN_RISK_THRESHOLD) return false
                if ((ourHighVolBans[champ] ?: 0.0) >= PROTECT_BAN_RISK_THRESHOLD) return false
                if (champ in pack.scrimMustBans) return false
            }
            return true
        }

        fun canonicalSynKey(a: String, b: String): String = if (a < b) "$a|$b" else "$b|$a"

        /**
         * 15-Parameter Pro-LoL Context-Aware Safe Pivot Recommender (Top 3 ranked).
         */
        fun findSafeSwaps(
            gp: Bo5GamePlan,
            sideField: String,
            role: String,
            avoid: Set<String>,
            team: TeamDossierSummary?,
            limit: Int = 3
        ): List<PivotRecommendation> {
            val isOurSide = sideField == "ourPicks"
            val allyMap = (if (isOurSide) gp.ourPicks else gp.oppExpected).filterKeys { it != role }
            val allyPicks = allyMap.values.toList()
            val enemyMap = if (isOurSide) gp.oppExpected else gp.ourPicks
            val enemyPicks = enemyMap.values.toList()
            val enemySameRole = enemyMap[role]
            val teamHab = if (isOurSide) ourHabits else oppHabits

            if (model == null) {
                val player = team?.activeLineup?.get(role)
                val safePool = player?.pool.orEmpty().filter { isSafeSwapCandidate(it.champion, avoid, isOurSide) }
                val nonTraps = safePool.filterNot { isZeroWinTrap(it) }
                val ranked = (if (nonTraps.isNotEmpty()) nonTraps else safePool)
                    .sortedWith(compareByDescending<PoolEntry> { it.rawWr >= 0.45 }.thenByDescending { it.games * it.ebWr })
                return ranked
                    .take(limit)
                    .map {
                        PivotRecommendation(
                            champion = it.champion,
                            reason = "${player?.playerName ?: role.uppercase(Locale.ROOT)} ${it.games}g (${(it.rawWr * 100).roundToInt()}%)"
                        )
                    }
            }

            // Compute full comp vectors for the other 4 allies & all 5 enemies
            // Utility/Enchanter supports ("UTIL") contribute 0.0 to primary AD/AP carry damage;
            // damage-support picks in the support slot are damped to 0.25 so they never mask Full-AD/AP.
            var allyAd = 0.0
            var allyAp = 0.0
            var allyFrontline = 0
            var allyTrueTanks = 0
            var allyEngage = 0
            var allyRange = 0
            var allyWaveclear = 0
            var allyTankShred = 0
            var allyScaling = 0
            var allyEarlyOnly = 0
            var allyLateOnly = 0
            val allyArchCounts = mutableMapOf<String, Int>()
            for ((allyRole, ally) in allyMap) {
                val cm = model.champions[ally] ?: continue
                val roleDmgScale = if (allyRole == "support") 0.25 else 1.0
                when (cm.damage) {
                    "AD" -> allyAd += 1.0 * roleDmgScale
                    "AP" -> allyAp += 1.0 * roleDmgScale
                    "MIX" -> {
                        allyAd += 0.5 * roleDmgScale
                        allyAp += 0.5 * roleDmgScale
                    }
                    // "TANK" and "UTIL" do not count as primary AD/AP carries
                }
                if (isPrimaryTank(cm)) allyTrueTanks++
                allyFrontline += cm.frontline
                allyEngage += cm.engage
                allyRange += cm.rangePoke
                allyWaveclear += cm.waveclear
                allyTankShred += cm.tankShred
                allyScaling += cm.scaling
                if (cm.earlyPrio >= 3 && cm.scaling <= 1) allyEarlyOnly++
                if (cm.scaling >= 3 && cm.earlyPrio <= 1) allyLateOnly++
                allyArchCounts[cm.archetype] = (allyArchCounts[cm.archetype] ?: 0) + 1
            }
            val dominantAllyArch = allyArchCounts.maxByOrNull { it.value }?.key ?: "front_to_back"

            var enemyTanks = 0
            var enemyEngage = 0
            var enemyMobility = 0
            var enemyHasSidelaner = false
            val enemyArchCounts = mutableMapOf<String, Int>()
            for (en in enemyPicks) {
                val cm = model.champions[en] ?: continue
                if (isPrimaryTank(cm)) enemyTanks++
                if (en in HIGH_MOBILITY_THREATS) enemyMobility++
                if (cm.sidelane >= 3 || en in SIDELANE_THREATS || cm.archetype == "split_131") enemyHasSidelaner = true
                enemyEngage += cm.engage
                enemyArchCounts[cm.archetype] = (enemyArchCounts[cm.archetype] ?: 0) + 1
            }
            val enemyHeavyDive = enemyEngage >= 9 || (enemyArchCounts["dive"] ?: 0) >= 2
            val enemyPokeSiege = (enemyArchCounts["poke_siege"] ?: 0) >= 2
            val needsLockdown = enemyMobility >= 3
            val allyHasSidelaner = allyMap.entries.any { (r, ch) ->
                (r == "top" || r == "mid") &&
                    ((model.champions[ch]?.sidelane ?: 0) >= 3 || ch in SIDELANE_THREATS || model.champions[ch]?.archetype == "split_131")
            }
            val needsSidelaneAnswer = enemyHasSidelaner && !allyHasSidelaner && (role == "top" || role == "mid")

            val needsCarry = role in CARRY_ROLES && allyAd < 0.5 && allyAp < 0.5 && allyPicks.size >= 3
            // Catch classic 3-tank + 1-AD/AP comps (`allyAd >= 1.0`, not just `>= 1.5`!)
            val needsAp = !needsCarry && role in CARRY_ROLES && allyAp < 0.5 && allyAd >= 1.0
            val needsAd = !needsCarry && role in CARRY_ROLES && allyAd < 0.5 && allyAp >= 1.0
            val needsFrontline = role in setOf("top", "jungle", "support") && (allyFrontline <= 2 || allyTrueTanks == 0)
            val criticalZeroFrontline = role in setOf("top", "jungle", "support") && allyTrueTanks == 0 && allyFrontline <= 2
            val needsEngage = role in setOf("top", "jungle", "support", "mid") && allyEngage <= 4
            val needsRangeWaveclear = role in setOf("mid", "bot") && (allyWaveclear <= 4 || allyRange <= 3)
            val needsTankShred = role in CARRY_ROLES && enemyTanks >= 2 && allyTankShred <= 4
            val needsScaling = role in setOf("mid", "bot", "top") && (allyScaling <= 8 || enemyTanks >= 2)
            val partnerEarlyPrio = when (role) {
                "mid" -> allyMap["jungle"]?.let { model.champions[it]?.earlyPrio } ?: 1
                "jungle" -> allyMap["mid"]?.let { model.champions[it]?.earlyPrio } ?: 1
                "bot" -> allyMap["support"]?.let { model.champions[it]?.earlyPrio } ?: 1
                "support" -> allyMap["bot"]?.let { model.champions[it]?.earlyPrio } ?: 1
                else -> 1
            }

            val player = team?.activeLineup?.get(role)
            val playerPoolByChamp = player?.pool?.associateBy { it.champion }.orEmpty()

            data class ScoredCandidate(
                val champion: String,
                val score: Double,
                val tags: List<String>
            )

            val scored = mutableListOf<ScoredCandidate>()
            for (cm in model.champions.values) {
                if (!isSafeSwapCandidate(cm.name, avoid, isOurSide)) continue
                val rp = cm.roleProbs[role] ?: 0.0
                val pe = playerPoolByChamp[cm.name]
                val isLegal = rp >= MIN_ROLE_PROB_FOR_SWAP || (pe != null && pe.games >= 3 && pe.rawWr >= 0.45)
                if (!isLegal) continue
                if (cm.patchPresence < 0.015 && (pe == null || pe.games < 2)) continue

                var score = 0.0
                val tags = mutableListOf<String>()

                // 1. Damage balance, 0-carry floor & enemy armor/MR tank awareness
                if (needsCarry) {
                    if (cm.damage in setOf("AD", "AP", "MIX")) {
                        score += 3.20
                        tags.add("Carry DPS")
                    } else {
                        score -= 4.20
                    }
                } else if (needsAp) {
                    when (cm.damage) {
                        "AP" -> {
                            score += 2.35 + if (enemyTanks >= 2) 0.55 else 0.0
                            tags.add(if (enemyTanks >= 2) "AP vs ${enemyTanks} tanks" else "AP balance")
                        }
                        "MIX" -> {
                            score += 1.05
                            tags.add("Mixed dmg")
                        }
                        "AD" -> score -= 3.80 + if (enemyTanks >= 2) 1.20 else 0.0
                    }
                } else if (needsAd) {
                    when (cm.damage) {
                        "AD" -> {
                            score += 2.35 + if (enemyTanks >= 2) 0.55 else 0.0
                            tags.add(if (enemyTanks >= 2) "AD vs ${enemyTanks} tanks" else "AD balance")
                        }
                        "MIX" -> {
                            score += 1.05
                            tags.add("Mixed dmg")
                        }
                        "AP" -> score -= 3.80 + if (enemyTanks >= 2) 1.20 else 0.0
                    }
                }

                // 2. True waveclear & range floor (separates Ezreal waveclear=1 from Azir/Sivir/Ryze=3)
                if (needsRangeWaveclear) {
                    if (cm.waveclear >= 2 || cm.rangePoke >= 2) {
                        score += 0.45 * maxOf(cm.waveclear - 1, cm.rangePoke - 1)
                        if (cm.waveclear == 3 || cm.rangePoke == 3) tags.add("Waveclear/range")
                    } else {
                        score -= 0.90
                    }
                }

                // 3. Hard Tank / Frontline & Hard-Engage Deficit (NEVER recommend frontline=0 Nami/Bard to fix zero-frontline!)
                if (criticalZeroFrontline) {
                    when {
                        isPrimaryTank(cm) -> {
                            score += 2.85
                            tags.add("Tank frontline")
                        }
                        cm.frontline == 2 -> {
                            score += 1.30
                            tags.add("Frontline")
                        }
                        cm.frontline == 1 -> score -= 1.45
                        else -> score -= 3.60
                    }
                } else if (needsFrontline) {
                    when {
                        isPrimaryTank(cm) -> {
                            score += 1.65
                            tags.add("Tank frontline")
                        }
                        cm.frontline == 2 -> {
                            score += 0.85
                            tags.add("Frontline")
                        }
                        cm.frontline == 0 -> score -= 1.20
                    }
                }
                if (needsEngage) {
                    if (cm.engage >= 2) {
                        score += 0.55
                        tags.add("Engage")
                    } else if (cm.engage == 0) {
                        score -= 0.70
                    }
                }

                // 3b. Tank-Shred DPS into >=2 enemy tanks & Tempo power-window sync
                if (needsTankShred) {
                    if (cm.tankShred >= 3) {
                        score += 1.35
                        tags.add("Tank shred")
                    } else if (cm.tankShred == 2) {
                        score += 0.65
                        tags.add("Tank DPS")
                    } else {
                        score -= 0.55
                    }
                }
                if (allyEarlyOnly >= 2 && cm.scaling >= 3 && cm.earlyPrio <= 1) score -= 0.65
                if (allyLateOnly >= 2 && cm.earlyPrio >= 3 && cm.scaling <= 1) score -= 0.65

                // 4. Peel / disengage counter into heavy enemy engage/dive (e.g. Sion+Maokai+Leona)
                if (enemyHeavyDive && cm.peel >= 2) {
                    score += 0.35 * cm.peel
                    if (cm.peel >= 3) tags.add("Anti-dive peel")
                }

                // 5. Scaling curve & Mid-Jungle 2v2 early prio tempo
                if (needsScaling) {
                    if (cm.scaling >= 3) {
                        score += 0.55
                        tags.add("Scaling")
                    } else if (cm.scaling <= 1) {
                        score -= 0.45
                    }
                }
                if (partnerEarlyPrio >= 2 && cm.earlyPrio >= 2 && role in setOf("mid", "jungle", "bot", "support")) {
                    score += 0.25
                }

                // 5b. Point-and-click lockdown / anti-mobility vs >=3 high-mobility threats
                if (needsLockdown && (cm.lockdownCc >= 3 || cm.name in RELIABLE_LOCKDOWN)) {
                    score += 0.45
                    if (tags.size < 3) tags.add("Lockdown")
                }

                // 5c. Sidelane 1v1 anchor vs enemy split-pushers
                if (needsSidelaneAnswer && (cm.sidelane >= 3 || cm.name in SIDELANE_THREATS || cm.archetype == "split_131")) {
                    score += 0.35
                    if (tags.size < 3) tags.add("Sidelane")
                }

                // 6. Comp archetype cohesion & counter-archetype fit
                if (cm.archetype == dominantAllyArch) {
                    score += 0.35
                }
                if (enemyHeavyDive && cm.archetype == "front_to_back") {
                    score += 0.30
                }
                if (enemyPokeSiege && (cm.archetype == "dive" || cm.archetype == "pick_catch")) {
                    score += 0.30
                }

                // 7. Pro sample reliability, active Tier-1 patch meta & blind safety
                val isFringeNiche = cm.proPicks < 20 && cm.patchPresence < 0.05 && (pe == null || pe.games < 2)
                if (isFringeNiche) {
                    score -= 1.45
                } else if (cm.patchPresence < 0.06 && cm.proPicks < 65 && (pe == null || pe.games < 2)) {
                    score -= 0.55
                }
                score += 2.65 * cm.patchPresence +
                    1.65 * cm.patchPickRate +
                    1.30 * cm.eloAdjEdge.coerceIn(-0.10, 0.10) +
                    0.50 * (cm.blindSafety - 0.50)

                // 8. Multi-role flex ambiguity value (hides draft lane in Phase 1)
                val secondRoleProb = cm.roleProbs.filterKeys { it != role }.values.maxOrNull() ?: 0.0
                if (secondRoleProb >= 0.25) {
                    score += 0.30
                    tags.add("Flex")
                }

                // 9. Starter player comfort, Empirical Bayes WR, lane GD@14 & hot streak
                // Exact TS parity: NEVER reward 0W-2L+ winless traps or <36% WR 4+g volume traps with positive volume bonus!
                if (pe != null && pe.games > 0) {
                    val wrPct = (pe.rawWr * 100.0).roundToInt()
                    when {
                        isZeroWinTrap(pe) -> {
                            score -= 2.85 + minOf(1.0, (pe.games - 2) * 0.35)
                            tags.add("${player?.playerName ?: role.uppercase(Locale.ROOT)} 0W-${pe.games}L")
                        }
                        pe.games == 1 && pe.wins == 0 -> {
                            score -= 0.45
                            tags.add("${player?.playerName ?: role.uppercase(Locale.ROOT)} 0W-1L")
                        }
                        pe.games >= 4 && pe.rawWr < 0.36 -> {
                            score += -0.75 + 2.00 * (pe.ebWr - 0.50)
                            tags.add("${player?.playerName ?: role.uppercase(Locale.ROOT)} ${pe.games}g ($wrPct%)")
                        }
                        else -> {
                            score += 0.60 * ln(1.0 + pe.games) +
                                2.00 * (pe.ebWr - 0.50) +
                                0.0008 * pe.avgGd14.coerceIn(-400.0, 400.0) +
                                if (pe.hotStreak) 0.45 else 0.0
                            tags.add("${player?.playerName ?: role.uppercase(Locale.ROOT)} ${pe.games}g ($wrPct%)")
                        }
                    }
                }

                // 10. Team organizational draft DNA (`all_picks` & `p1_picks`)
                val teamAllRate = teamHab?.allPicks?.get(cm.name) ?: 0.0
                val teamP1Rate = teamHab?.p1Picks?.get(cm.name) ?: 0.0
                if (teamAllRate > 0.0 || teamP1Rate > 0.0) {
                    score += 3.50 * teamAllRate + 2.00 * teamP1Rate
                    if (pe == null && teamAllRate >= 0.045) {
                        tags.add("${team?.teamName ?: "Team"} DNA")
                    }
                }

                // 11. Direct lane matchup (`lane_counters`, damped by sample reliability n/12), enemy counters, ally 2v2 synergy
                if (!enemySameRole.isNullOrBlank()) {
                    val lc = model.laneCounters["$role|${cm.name}|$enemySameRole"]
                    if (lc != null && lc.games >= 4) {
                        val reliability = minOf(1.0, lc.games / 12.0)
                        score += reliability * (
                            3.50 * lc.eloEdge.coerceIn(-0.20, 0.20) +
                                0.0010 * lc.avgGd14.coerceIn(-500.0, 500.0)
                            )
                        if (lc.eloEdge >= 0.015 && lc.games >= 6) {
                            val edgePct = (lc.eloEdge * 100.0).roundToInt()
                            tags.add("+${edgePct}% vs $enemySameRole")
                        }
                    }
                }

                var ctrSum = 0.0
                var bestEnemy: String? = null
                var bestEnemyLift = 0.0
                for (enemy in enemyPicks) {
                    val ll = model.counterLifts["$enemy|${cm.name}"] ?: 0.0
                    ctrSum += ll
                    if (ll > bestEnemyLift) {
                        bestEnemyLift = ll
                        bestEnemy = enemy
                    }
                }
                score += (ctrSum * 0.45).coerceIn(-0.80, 1.00)
                if (bestEnemy != null && bestEnemyLift >= 0.30 && !isFringeNiche) {
                    tags.add("Counters $bestEnemy")
                }

                var synSum = 0.0
                var bestAlly: String? = null
                var bestAllyLift = 0.0
                for (ally in allyPicks) {
                    val ll = model.synergyLifts[canonicalSynKey(cm.name, ally)] ?: 0.0
                    synSum += ll
                    if (ll > bestAllyLift) {
                        bestAllyLift = ll
                        bestAlly = ally
                    }
                }
                score += (synSum * 0.65).coerceIn(-0.80, 1.15)
                if (bestAlly != null && bestAllyLift >= 0.28) {
                    tags.add("+$bestAlly syn")
                }

                // 12. Phase-2 ban risk soft discount (keeps pick safer into Rotation 2)
                if (isOurSide) {
                    val p2Ban = oppP2Bans[cm.name] ?: 0.0
                    score -= 1.80 * p2Ban
                }

                // Add concise pro-meta badge if room remains
                if (cm.patchPresence >= 0.15 && tags.size < 3) {
                    tags.add("Meta ${(cm.patchPresence * 100.0).roundToInt()}%")
                }

                scored.add(ScoredCandidate(cm.name, score, tags))
            }

            return scored
                .sortedByDescending { it.score }
                .take(limit)
                .map { cand ->
                    val reasonText = if (cand.tags.isNotEmpty()) {
                        cand.tags.distinct().take(3).joinToString(" · ")
                    } else {
                        "Safe Fearless pivot"
                    }
                    PivotRecommendation(cand.champion, reasonText)
                }
        }

        /**
         * Finds cross-role damage-balancing swaps that KEEP the flagged champion intact
         * (e.g. keep Yone Mid -> swap BOT to Tactical's Ziggs / Kai'Sa, TOP to Thanatos's Aurora / Rumble, or JGL to Lillia/Zyra).
         */
        fun findCrossRoleDamagePivots(
            gp: Bo5GamePlan,
            keepRole: String,
            keepChamp: String,
            needDamage: String, // "AP" or "AD"
            avoid: Set<String>,
            team: TeamDossierSummary?
        ): List<PivotRecommendation> {
            if (model == null) return emptyList()
            val candidateRoles = if (needDamage == "AP") {
                listOf("bot", "top", "jungle")
            } else {
                listOf("mid", "top", "bot")
            }.filter { it != keepRole && gp.ourPicks.containsKey(it) }

            val results = mutableListOf<PivotRecommendation>()
            for (r in candidateRoles) {
                val player = team?.activeLineup?.get(r)
                val poolByChamp = player?.pool?.associateBy { it.champion }.orEmpty()
                val best = model.champions.values
                    .asSequence()
                    .filter { cm ->
                        isSafeSwapCandidate(cm.name, avoid, checkBanRisk = true) &&
                            (cm.damage == needDamage || (needDamage == "AP" && r == "bot" && cm.damage == "MIX"))
                    }
                    .mapNotNull { cm ->
                        val rp = cm.roleProbs[r] ?: 0.0
                        val pe = poolByChamp[cm.name]
                        if (isZeroWinTrap(pe)) return@mapNotNull null
                        val minRp = if (r == "bot" && needDamage == "AP") 0.16 else if (r == "jungle") 0.35 else 0.20
                        val legal = rp >= minRp || (pe != null && pe.games >= 2 && pe.wins >= 1)
                        if (!legal) return@mapNotNull null
                        if (cm.patchPresence < 0.015 && cm.proPicks < 12 && (pe == null || pe.games < 2)) return@mapNotNull null
                        // EB-calibrated starter affinity (NO flat +2.2 handout so 0% WR / 30% WR volume traps never outrank proven meta!)
                        val starterBoost = when {
                            pe == null -> 0.0
                            pe.games == 1 && pe.wins == 0 -> -0.45
                            pe.games >= 4 && pe.rawWr < 0.36 -> -0.75 + (pe.ebWr - 0.50) * 2.5
                            else -> ln(1.0 + pe.games) * (0.30 + 1.45 * maxOf(0.0, pe.ebWr - 0.38)) +
                                (pe.ebWr - 0.50) * 3.4
                        }
                        val rolePriority = when {
                            needDamage == "AP" && r == "bot" -> if (cm.damage == "AP") 0.85 else 0.40
                            needDamage == "AP" && r == "top" -> 0.80
                            needDamage == "AP" && r == "jungle" -> 0.25
                            else -> 0.75
                        }
                        val metaScore = cm.patchPresence * 3.0 + minOf(1.0, cm.proPicks / 120.0) * 0.75 + rp * 0.60
                        Triple(cm, pe, starterBoost + rolePriority + metaScore)
                    }
                    .maxByOrNull { it.third }
                if (best != null) {
                    val (cm, pe, _) = best
                    val starterTag = if (pe != null) {
                        "${player?.playerName ?: r.uppercase(Locale.ROOT)} ${pe.games}g (${(pe.rawWr * 100.0).roundToInt()}%)"
                    } else {
                        "Meta ${(cm.patchPresence * 100.0).roundToInt()}%"
                    }
                    val dmgLabel = if (cm.damage == "MIX") "MIX" else needDamage
                    results.add(
                        PivotRecommendation(
                            champion = cm.name,
                            reason = "Keep $keepChamp ${keepRole.uppercase(Locale.ROOT)} → $dmgLabel ${r.uppercase(Locale.ROOT)} ($starterTag)",
                            targetRole = r
                        )
                    )
                }
            }
            return results.take(2)
        }

        /**
         * Builds archetype-adaptive 2, 3, and 4-slot coordinated multi-lane pro comp packages respecting
         * Hard Fearless burns OUTSIDE this game (preserving cohesive current-game picks like Braum!),
         * EB-calibrated starter pools, damage balance, tank-shred, AND Bot-Sup / 5v5 Teamfight synergy!
         */
        fun buildCoordinatedPackages(
            gp: Bo5GamePlan,
            burnedOutsideThisGame: Set<String>,
            team: TeamDossierSummary?
        ): List<CoordinatedPackageSummary> {
            if (model == null) return emptyList()
            val enemyTanks = gp.oppExpected.values.count { en -> isPrimaryTank(model.champions[en]) }
            val enemyEngage = gp.oppExpected.values.sumOf { model.champions[it]?.engage ?: 0 }
            val enemyPoke = gp.oppExpected.values.count { (model.champions[it]?.rangePoke ?: 0) >= 3 }

            fun baseExclusions(replacedRoles: Set<String>): MutableSet<String> {
                val ex = burnedOutsideThisGame.toMutableSet()
                for ((r, ch) in gp.ourPicks) {
                    if (r !in replacedRoles) {
                        ex.add(ch)
                    }
                }
                return ex
            }

            fun starterAffinity(role: String, champ: String): Double {
                val pe = team?.activeLineup?.get(role)?.pool?.find { it.champion == champ } ?: return 0.0
                if (isZeroWinTrap(pe)) return -3.0 - minOf(1.0, (pe.games - 2) * 0.35)
                if (pe.games == 1 && pe.wins == 0) return -0.45
                if (pe.games >= 4 && pe.rawWr < 0.36) return -0.75 + (pe.ebWr - 0.50) * 2.5
                return ln(1.0 + pe.games) * (0.45 + 1.85 * maxOf(0.0, pe.ebWr - 0.36)) +
                    (pe.ebWr - 0.50) * 4.2 +
                    if (pe.hotStreak) 0.35 else 0.0
            }

            fun pickBest(
                role: String,
                ex: Set<String>,
                predicate: (ChampionEntry) -> Boolean,
                bonusFn: (ChampionEntry) -> Double = { 0.0 }
            ): String? {
                val player = team?.activeLineup?.get(role)
                val poolByChamp = player?.pool?.associateBy { it.champion }.orEmpty()
                val otherSameGamePicks = gp.ourPicks.filterKeys { it != role }.values.toSet()
                return model.champions.values
                    .asSequence()
                    .filter { cm ->
                        cm.name !in otherSameGamePicks &&
                            isSafeSwapCandidate(cm.name, ex, checkBanRisk = true) &&
                            predicate(cm)
                    }
                    .mapNotNull { cm ->
                        val rp = cm.roleProbs[role] ?: 0.0
                        val pe = poolByChamp[cm.name]
                        if (isZeroWinTrap(pe)) return@mapNotNull null
                        val minRp = if (role == "bot" && cm.damage == "AP") 0.16 else if (role == "jungle") 0.35 else 0.20
                        if (rp < minRp && (pe == null || pe.games < 2 || pe.wins < 1)) return@mapNotNull null
                        if (cm.patchPresence < 0.015 && cm.proPicks < 12 && (pe == null || pe.games < 2)) return@mapNotNull null
                        // Reject 0g fringe picks like Blitzcrank (32 pro games, 0% Vulcan pool) when real pro picks exist!
                        val isFringeNoPool = pe == null && cm.patchPresence < 0.06 && cm.proPicks < 55
                        val starter = starterAffinity(role, cm.name)
                        val meta = cm.patchPresence * 2.1 + minOf(1.0, cm.proPicks / 140.0) * 0.55 + rp * 0.45
                        val keepBonus = if (gp.ourPicks[role] == cm.name) 0.55 else 0.0
                        cm.name to (starter * 1.35 + meta + keepBonus + bonusFn(cm) - if (isFringeNoPool) 2.2 else 0.0)
                    }
                    .maxByOrNull { it.second }
                    ?.first
            }

            fun kalistaBotAllowedWith(sup: String?): Boolean =
                sup == null || sup in ENGAGE_TANK_SUPS || sup == "Renata Glasc" || sup == "Neeko" || sup == "Taric"

            data class RankedPkg(val pkg: CoordinatedPackageSummary, val rank: Double)
            val candidates = mutableListOf<RankedPkg>()

            fun register(pkg: CoordinatedPackageSummary, archetypeBonus: Double) {
                val comfortAvg = if (pkg.changes.isNotEmpty()) {
                    pkg.changes.entries.sumOf { (r, ch) -> starterAffinity(r, ch) } / pkg.changes.size
                } else 0.0
                candidates.add(RankedPkg(pkg, comfortAvg * 1.45 + archetypeBonus))
            }

            // Package 1 (2-Slot): Front-to-Back AP Control/Shred Mid + Sustained DPS Bot (preserves Support synergy!)
            run {
                val ex = baseExclusions(setOf("mid", "bot"))
                val curSup = gp.ourPicks["support"]
                val apMid = pickBest(
                    "mid",
                    ex,
                    { cm -> cm.damage == "AP" && cm.waveclear >= 2 && (if (enemyTanks >= 2) cm.tankShred >= 2 else true) },
                    { cm ->
                        cm.tankShred * 0.40 +
                            cm.peel * 0.25 +
                            (if (cm.name in OBJECTIVE_ZONE_CONTROLLERS) 0.35 else 0.0)
                    }
                )
                if (apMid != null) ex.add(apMid)
                val shredBot = pickBest(
                    "bot",
                    ex,
                    { cm ->
                        cm.damage != "AP" && cm.damage != "TANK" &&
                            cm.tankShred >= (if (enemyTanks >= 2) 2 else 1) &&
                            (cm.name != "Kalista" || kalistaBotAllowedWith(curSup))
                    },
                    { cm ->
                        cm.tankShred * 0.45 +
                            (if (cm.name in OBJECTIVE_BURN_DPS) 0.25 else 0.0) +
                            (if (curSup == "Braum" && cm.damage == "AD") 0.50 else 0.0) +
                            (if (curSup in PEEL_WARDEN_SUPS && cm.name in HYPER_CARRY_BOTS) 0.55 else 0.0)
                    }
                )
                if (apMid != null && shredBot != null) {
                    val ch = linkedMapOf<String, String>()
                    if (apMid != gp.ourPicks["mid"]) ch["mid"] = apMid
                    if (shredBot != gp.ourPicks["bot"]) ch["bot"] = shredBot
                    if (ch.size >= 2) {
                        register(
                            CoordinatedPackageSummary(
                                gameNumber = gp.gameNumber,
                                slotCount = ch.size,
                                title = "Front-to-Back Core ($apMid + $shredBot)",
                                changes = ch,
                                rationale = "Fixes AP control + tank-shred ADC${if (enemyTanks >= 2) " vs $enemyTanks tanks" else ""}${curSup?.let { " with $it synergy" }.orEmpty()}"
                            ),
                            if (enemyTanks >= 2) 1.25 else 0.60
                        )
                    }
                }
            }

            // Package 2 (3-Slot): Cross-Lane AD Mid + AP Bot + Matching CC/Poke Support (zero hardcoded Yone bias!)
            run {
                val ex = baseExclusions(setOf("mid", "bot", "support"))
                val curTop = gp.ourPicks["top"]
                val curJgl = gp.ourPicks["jungle"]
                val isSejJgl = curJgl == "Sejuani"
                val needTankSup = !isPrimaryTank(curTop?.let { model.champions[it] }) &&
                    !isPrimaryTank(curJgl?.let { model.champions[it] })
                val adMid = pickBest("mid", ex, { cm -> cm.damage == "AD" && (cm.roleProbs["mid"] ?: 0.0) >= 0.20 })
                if (adMid != null) ex.add(adMid)
                val apBot = pickBest("bot", ex, { cm -> cm.damage == "AP" }, { cm -> cm.waveclear * 0.25 })
                if (apBot != null) ex.add(apBot)
                val preMelees = listOfNotNull(curTop, adMid, apBot).count { it in MELEE_CHAMPS }
                val needMeleeSup = isSejJgl && preMelees < 2
                val fitSup = pickBest(
                    "support",
                    ex,
                    { cm ->
                        (cm.name in HARD_CC_ENGAGE_SUPS || cm.name in POKE_PUSH_SUPS) &&
                            cm.name !in AA_BUFF_ENCHANTERS &&
                            cm.name != "Braum" &&
                            (!needTankSup || isPrimaryTank(cm)) &&
                            (!needMeleeSup || cm.name in MELEE_CHAMPS)
                    },
                    { cm ->
                        (if (isPrimaryTank(cm)) 0.65 else 0.0) +
                            (if (adMid == "Yasuo" && cm.name in KNOCKUP_ENABLERS) 0.65 else 0.0) +
                            (if (enemyEngage >= 8 && cm.peel >= 2) 0.40 else 0.0)
                    }
                )
                if (adMid != null && apBot != null && fitSup != null) {
                    val ch = linkedMapOf<String, String>()
                    if (adMid != gp.ourPicks["mid"]) ch["mid"] = adMid
                    if (apBot != gp.ourPicks["bot"]) ch["bot"] = apBot
                    if (fitSup != gp.ourPicks["support"]) ch["support"] = fitSup
                    if (ch.size >= 2) {
                        register(
                            CoordinatedPackageSummary(
                                gameNumber = gp.gameNumber,
                                slotCount = ch.size,
                                title = "Cross-Lane Triad ($adMid Mid + $apBot Bot + $fitSup Sup)",
                                changes = ch,
                                rationale = "Pairs $adMid AD Mid + $apBot AP Bot & aligns $fitSup for AP-Bot CC/push + $adMid setup"
                            ),
                            0.65
                        )
                    }
                }
            }

            // Package 3 (3-4 Slot): Protect-the-Carry / Anti-Dive (Tank Top + Zone Mid + Hyper-Carry Bot + Warden/Peel Sup)
            run {
                val ex = baseExclusions(setOf("top", "mid", "bot", "support"))
                val isSejJgl = gp.ourPicks["jungle"] == "Sejuani"
                val tankTop = pickBest(
                    "top",
                    ex,
                    { cm -> isPrimaryTank(cm) },
                    { cm -> (if (isSejJgl && cm.name in MELEE_CHAMPS) 0.65 else 0.0) + cm.peel * 0.25 }
                )
                if (tankTop != null) ex.add(tankTop)
                val zoneMid = pickBest(
                    "mid",
                    ex,
                    { cm -> cm.damage == "AP" && (cm.name in OBJECTIVE_ZONE_CONTROLLERS || cm.waveclear >= 2 || cm.peel >= 2) },
                    { cm ->
                        cm.scaling * 0.35 +
                            cm.peel * 0.35 +
                            (if (cm.name in OBJECTIVE_ZONE_CONTROLLERS) 0.30 else 0.0)
                    }
                )
                if (zoneMid != null) ex.add(zoneMid)
                val hyperBot = pickBest(
                    "bot",
                    ex,
                    { cm -> (cm.name in HYPER_CARRY_BOTS || (cm.damage == "AD" && cm.scaling >= 3 && cm.name != "Caitlyn")) && cm.name != "Kalista" },
                    { cm -> cm.tankShred * 0.40 + (if (cm.name in OBJECTIVE_BURN_DPS) 0.25 else 0.0) }
                )
                if (hyperBot != null) ex.add(hyperBot)
                val preMelees = listOfNotNull(tankTop, zoneMid, hyperBot).count { it in MELEE_CHAMPS }
                val needMeleeSup = isSejJgl && preMelees < 2
                val peelSup = pickBest(
                    "support",
                    ex,
                    { cm -> cm.name in PEEL_WARDEN_SUPS && (!needMeleeSup || cm.name in MELEE_CHAMPS) },
                    { cm -> cm.peel * 0.45 }
                )
                val resolvedSup = peelSup ?: gp.ourPicks["support"]?.takeIf {
                    needMeleeSup && it in MELEE_CHAMPS && it !in ex
                }
                if (tankTop != null && zoneMid != null && hyperBot != null && resolvedSup != null) {
                    val ch = linkedMapOf<String, String>()
                    if (tankTop != gp.ourPicks["top"]) ch["top"] = tankTop
                    if (zoneMid != gp.ourPicks["mid"]) ch["mid"] = zoneMid
                    if (hyperBot != gp.ourPicks["bot"]) ch["bot"] = hyperBot
                    if (resolvedSup != gp.ourPicks["support"]) ch["support"] = resolvedSup
                    if (ch.size >= 3) {
                        register(
                            CoordinatedPackageSummary(
                                gameNumber = gp.gameNumber,
                                slotCount = ch.size,
                                title = "Protect-the-Carry ($hyperBot + $resolvedSup + $tankTop)",
                                changes = ch,
                                rationale = "Anchors $hyperBot behind $tankTop frontline & $resolvedSup anti-dive peel with $zoneMid choke control"
                            ),
                            if (enemyEngage >= 8) 1.35 else 0.70
                        )
                    }
                }
            }

            // Package 4 (3-4 Slot): 5v5 Wombo Engage (Initiator Top + AoE Wombo Mid + Hard-CC Engage Sup + Follow-Up Bot)
            run {
                val ex = baseExclusions(setOf("top", "mid", "bot", "support"))
                val curJgl = gp.ourPicks["jungle"]
                val isSejJgl = curJgl == "Sejuani"
                val jglIsTank = isPrimaryTank(curJgl?.let { model.champions[it] })
                val womboMid = pickBest(
                    "mid",
                    ex,
                    { cm -> cm.damage == "AP" && cm.name in AOE_WOMBO_PAYOFFS },
                    { cm ->
                        (if (curJgl != null && curJgl in BALL_DELIVERY_PARTNERS && cm.name == "Orianna") 0.95 else 0.0) +
                            cm.waveclear * 0.25 +
                            (if (cm.name in OBJECTIVE_ZONE_CONTROLLERS) 0.25 else 0.0)
                    }
                )
                if (womboMid != null) ex.add(womboMid)
                val initTop = pickBest(
                    "top",
                    ex,
                    { cm -> cm.name in PRIMARY_INITIATORS || cm.engage >= 2 },
                    { cm ->
                        (if (womboMid == "Orianna" && cm.name in BALL_DELIVERY_PARTNERS) 0.65 else 0.0) +
                            (if (isPrimaryTank(cm)) 0.65 else if (cm.frontline >= 2) 0.35 else 0.0) +
                            (if (isSejJgl && cm.name in MELEE_CHAMPS) 0.55 else 0.0)
                    }
                )
                if (initTop != null) ex.add(initTop)
                val needTankSup = !jglIsTank && !isPrimaryTank(initTop?.let { model.champions[it] })
                val preMelees = listOfNotNull(initTop, womboMid).count { it in MELEE_CHAMPS }
                val needMeleeSup = isSejJgl && preMelees < 2
                val engageSup = pickBest(
                    "support",
                    ex,
                    { cm ->
                        cm.name in HARD_CC_ENGAGE_SUPS &&
                            (cm.engage >= 2 || isPrimaryTank(cm)) &&
                            (!needTankSup || isPrimaryTank(cm)) &&
                            (!needMeleeSup || cm.name in MELEE_CHAMPS)
                    },
                    { cm ->
                        (if (womboMid == "Orianna" && cm.name in BALL_DELIVERY_PARTNERS) 0.60 else 0.0) +
                            (if (isPrimaryTank(cm)) 0.45 else 0.0) +
                            cm.engage * 0.25
                    }
                )
                if (engageSup != null) ex.add(engageSup)
                val followBot = pickBest(
                    "bot",
                    ex,
                    { cm ->
                        cm.damage != "AP" && cm.damage != "TANK" &&
                            (cm.name != "Kalista" || kalistaBotAllowedWith(engageSup))
                    },
                    { cm ->
                        cm.tankShred * 0.35 +
                            (if (cm.name in OBJECTIVE_BURN_DPS) 0.25 else 0.0) +
                            (if (cm.name in ALLIN_CC_BOTS && (engageSup in HARD_CC_ENGAGE_SUPS || ((model.champions[engageSup]?.frontline ?: 0) >= 2 && engageSup in PEEL_WARDEN_SUPS))) 0.55 else 0.0) +
                            (if (cm.name == "Lucian" && engageSup in LUCIAN_ENABLERS) 0.55 else 0.0) +
                            (if (cm.name in RESET_CARRIES && (initTop in BURST_PICK_ENABLERS || womboMid in BURST_PICK_ENABLERS || engageSup in BURST_PICK_ENABLERS)) 0.30 else 0.0) +
                            (if (cm.name == "Xayah" && engageSup == "Rakan") 0.85 else 0.0)
                    }
                )
                if (initTop != null && womboMid != null && followBot != null && engageSup != null) {
                    val ch = linkedMapOf<String, String>()
                    if (initTop != gp.ourPicks["top"]) ch["top"] = initTop
                    if (womboMid != gp.ourPicks["mid"]) ch["mid"] = womboMid
                    if (followBot != gp.ourPicks["bot"]) ch["bot"] = followBot
                    if (engageSup != gp.ourPicks["support"]) ch["support"] = engageSup
                    if (ch.size >= 3) {
                        val comboTitle = if (womboMid == "Orianna" && (initTop in BALL_DELIVERY_PARTNERS || engageSup in BALL_DELIVERY_PARTNERS)) {
                            "Ball Delivery"
                        } else {
                            "5v5 Wombo Engage"
                        }
                        register(
                            CoordinatedPackageSummary(
                                gameNumber = gp.gameNumber,
                                slotCount = ch.size,
                                title = "$comboTitle ($initTop + $womboMid + $engageSup)",
                                changes = ch,
                                rationale = "Layers $initTop + $engageSup hard engage into $womboMid AoE payoff while $followBot cleans up fights & objectives"
                            ),
                            if (enemyPoke >= 2) 1.30 else 0.75
                        )
                    }
                }
            }

            // Package 5 (3-4 Slot): Self-Validating AP Top + AD Mid + Tank-Shred Bot + Cohesive Support (preserves Braum/Sejuani!)
            run {
                val ex = baseExclusions(setOf("top", "mid", "bot", "support"))
                val curJgl = gp.ourPicks["jungle"]
                val isSejJgl = curJgl == "Sejuani"
                val jglIsTank = isPrimaryTank(curJgl?.let { model.champions[it] })
                val apTop = pickBest(
                    "top",
                    ex,
                    { cm -> cm.damage == "AP" },
                    { cm ->
                        cm.tankShred * 0.35 +
                            (if (isSejJgl && cm.name in MELEE_CHAMPS) 0.80 else 0.0) +
                            (if (cm.name in AOE_WOMBO_PAYOFFS) 0.25 else 0.0)
                    }
                )
                if (apTop != null) ex.add(apTop)
                val adMid = pickBest(
                    "mid",
                    ex,
                    { cm -> cm.damage == "AD" && (cm.roleProbs["mid"] ?: 0.0) >= 0.20 },
                    { cm -> if (isSejJgl && cm.name in MELEE_CHAMPS) 0.45 else 0.0 }
                )
                if (adMid != null) ex.add(adMid)
                val shredBot = pickBest(
                    "bot",
                    ex,
                    { cm -> cm.damage != "AP" && cm.damage != "TANK" && cm.tankShred >= 2 },
                    { cm -> cm.tankShred * 0.40 + (if (cm.name in OBJECTIVE_BURN_DPS) 0.25 else 0.0) }
                )
                if (shredBot != null) ex.add(shredBot)
                val needTankSup = !jglIsTank && !isPrimaryTank(apTop?.let { model.champions[it] })
                val preMelees = listOfNotNull(apTop, adMid, shredBot).count { it in MELEE_CHAMPS }
                val needMeleeSup = isSejJgl && preMelees < 2
                val fitSup = pickBest(
                    "support",
                    ex,
                    { cm ->
                        (isPrimaryTank(cm) || (!needTankSup && cm.name in PEEL_WARDEN_SUPS)) &&
                            (!needMeleeSup || cm.name in MELEE_CHAMPS) &&
                            (shredBot != "Kalista" || kalistaBotAllowedWith(cm.name))
                    },
                    { cm ->
                        (if (isPrimaryTank(cm)) 0.55 else 0.0) +
                            (if (shredBot in HYPER_CARRY_BOTS && cm.name in PEEL_WARDEN_SUPS) 0.55 else 0.0) +
                            (if (adMid == "Yasuo" && cm.name in KNOCKUP_ENABLERS) 0.50 else 0.0)
                    }
                )
                val resolvedSup = fitSup ?: gp.ourPicks["support"]?.takeIf {
                    needMeleeSup && it in MELEE_CHAMPS && it !in ex &&
                        (!needTankSup || isPrimaryTank(model.champions[it])) &&
                        (shredBot != "Kalista" || kalistaBotAllowedWith(it))
                }
                if (apTop != null && adMid != null && shredBot != null && resolvedSup != null) {
                    val ch = linkedMapOf<String, String>()
                    if (apTop != gp.ourPicks["top"]) ch["top"] = apTop
                    if (adMid != gp.ourPicks["mid"]) ch["mid"] = adMid
                    if (shredBot != gp.ourPicks["bot"]) ch["bot"] = shredBot
                    if (resolvedSup != gp.ourPicks["support"]) ch["support"] = resolvedSup
                    if (ch.size >= 3) {
                        register(
                            CoordinatedPackageSummary(
                                gameNumber = gp.gameNumber,
                                slotCount = ch.size,
                                title = "AP Top + AD Mid Pivot ($apTop + $adMid + $shredBot)",
                                changes = ch,
                                rationale = "$apTop AP Top unlocks $adMid AD Mid with cohesive $shredBot + $resolvedSup Bot–Sup, 5v5 combo & frontline"
                            ),
                            if (enemyPoke >= 2) 1.0 else 0.65
                        )
                    }
                }
            }

            // Self-Validation Gate: uniqueness, true tank frontline, mixed AD/AP, Sejuani >=2 melees,
            // Kalista + engage support, Bot-Sup sanity, no 4-carry weakside collapse, no Poke-Dive split
            fun passesGate(pkg: CoordinatedPackageSummary): Boolean {
                val merged = gp.ourPicks + pkg.changes
                if (merged.values.toSet().size != merged.size) return false
                if (pkg.changes.values.any { it in burnedOutsideThisGame }) return false
                val vals = merged.values.toList()
                val hasTrueTank = vals.any { isPrimaryTank(model.champions[it]) }
                if (!hasTrueTank) return false

                var ad = 0.0
                var ap = 0.0
                for ((r, ch) in merged) {
                    val cm = model.champions[ch] ?: continue
                    val scale = if (r == "support") 0.25 else 1.0
                    when (cm.damage) {
                        "AD" -> ad += 1.0 * scale
                        "AP" -> ap += 1.0 * scale
                        "MIX" -> {
                            ad += 0.5 * scale
                            ap += 0.5 * scale
                        }
                    }
                }
                val mixedDmgOk = ad >= 0.5 && ap >= 0.5
                val sejOk = "Sejuani" !in vals || vals.count { it != "Sejuani" && it in MELEE_CHAMPS } >= 2
                val bot = merged["bot"]
                val sup = merged["support"]
                val botCm = bot?.let { model.champions[it] }
                val supCm = sup?.let { model.champions[it] }
                val kalistaOk = bot != "Kalista" || (sup != null && kalistaBotAllowedWith(sup))
                val botSupOk = when {
                    botCm?.damage == "AP" && sup in AA_BUFF_ENCHANTERS -> false
                    botCm?.damage == "AP" && sup == "Braum" && vals.count { it != bot && it != sup && it in MELEE_CHAMPS } < 2 -> false
                    bot in setOf("Ezreal", "Jhin") && sup in AA_BUFF_ENCHANTERS -> false
                    bot in ALLIN_CC_BOTS && sup in AA_BUFF_ENCHANTERS && (supCm?.engage ?: 0) <= 1 -> false
                    bot in HYPER_CARRY_BOTS && sup in setOf("Pyke", "Elise") && enemyEngage >= 7 -> false
                    else -> true
                }
                val econOk = vals.count { it in HIGH_ECON_CARRIES } <= 3
                val pokeCnt = vals.count { it in PURE_POKE_CHAMPS }
                val diveCnt = vals.count { it in HARD_DIVE_COMMIT && it !in PURE_POKE_CHAMPS }
                val identityOk = !(pokeCnt >= 2 && diveCnt >= 2)
                return mixedDmgOk && sejOk && kalistaOk && botSupOk && econOk && identityOk
            }

            val valid = candidates
                .filter { (p, _) -> passesGate(p) }
                .sortedByDescending { it.rank }

            val chosen = mutableListOf<CoordinatedPackageSummary>()
            fun isDistinctFromChosen(pkg: CoordinatedPackageSummary): Boolean {
                val curVals = pkg.changes.values.toSet()
                return chosen.none { prev ->
                    val prevVals = prev.changes.values.toSet()
                    val shared = curVals.intersect(prevVals).size
                    shared >= minOf(curVals.size, prevVals.size) - 1 && shared >= 2
                }
            }
            val bestTwoSlot = valid.firstOrNull { it.pkg.slotCount == 2 }?.pkg
            for ((pkg, _) in valid.filter { it.pkg.slotCount >= 3 }) {
                if (chosen.size >= (if (bestTwoSlot != null) 2 else 3)) break
                if (isDistinctFromChosen(pkg)) chosen.add(pkg)
            }
            if (bestTwoSlot != null && chosen.size < 3 && isDistinctFromChosen(bestTwoSlot)) {
                chosen.add(bestTwoSlot)
            }
            for ((pkg, _) in valid) {
                if (chosen.size >= 3) break
                if (pkg !in chosen && isDistinctFromChosen(pkg)) chosen.add(pkg)
            }
            return chosen
        }

        val diagnostics = mutableListOf<CoachPackDiagnostic>()
        val compProfiles = mutableListOf<GameCompProfile>()
        val crossRoleHints = mutableListOf<CrossRoleBlueprintHint>()
        val coordinatedPackages = mutableListOf<CoordinatedPackageSummary>()
        val firstSeen = mutableMapOf<String, Triple<Int, String, String>>() // champ -> (gameNumber, sideField, role)

        for (gp in pack.bo5Plans) {
            for (role in ROLES) {
                val sideChecks = listOf(
                    "ourPicks" to gp.ourPicks[role],
                    "oppExpected" to gp.oppExpected[role]
                )
                for ((sideField, champ) in sideChecks) {
                    if (champ.isNullOrBlank()) continue
                    val targetTeam = if (sideField == "ourPicks") ourTeam else oppTeam

                    // 1. Unknown champion check (with Levenshtein fuzzy quick-fix)
                    if (model != null && champ !in model.champions) {
                        val suggestion = findClosestChampion(champ, model.champions.keys)
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_UNKNOWN_CHAMPION,
                                severity = DiagnosticSeverity.ERROR,
                                gameNumber = gp.gameNumber,
                                sideField = sideField,
                                role = role,
                                champion = champ,
                                message = "Unknown champion '$champ' in Game ${gp.gameNumber} (${role.uppercase(Locale.ROOT)})." +
                                    (suggestion?.let { " Did you mean '$it'?" } ?: ""),
                                suggestedSwaps = suggestion?.let {
                                    listOf(PivotRecommendation(it, "Closest GRID champion"))
                                }.orEmpty()
                            )
                        )
                        continue
                    }

                    // 2. Hard Fearless cross-game (and same-game) duplicate check (BOTH teams burn globally!)
                    val prev = firstSeen[champ]
                    if (prev != null) {
                        val swaps = findSafeSwaps(gp, sideField, role, allPlanned, targetTeam)
                        val dupMsg = if (prev.first == gp.gameNumber) {
                            "Duplicate champion in Game ${gp.gameNumber}: '$champ' is already assigned " +
                                "in Game ${gp.gameNumber} (${prev.third.uppercase(Locale.ROOT)})."
                        } else {
                            "Hard Fearless violation: '$champ' is already burned in Game ${prev.first} " +
                                "and is illegal in Game ${gp.gameNumber} (${role.uppercase(Locale.ROOT)})."
                        }
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_FEARLESS_CONFLICT,
                                severity = DiagnosticSeverity.ERROR,
                                gameNumber = gp.gameNumber,
                                sideField = sideField,
                                role = role,
                                champion = champ,
                                message = dupMsg,
                                suggestedSwaps = swaps
                            )
                        )
                    } else {
                        firstSeen[champ] = Triple(gp.gameNumber, sideField, role)
                    }

                    // 3. Opponent Phase-1 Ban Risk, Target-Ban Risk & Scrim Must-Ban Risk on OUR picks
                    if (sideField == "ourPicks") {
                        val oppBanRate = oppP1Bans[champ] ?: 0.0
                        val targetRate = maxOf(ourProtect[champ] ?: 0.0, ourHighVolBans[champ] ?: 0.0)
                        val isScrimMustBan = champ in pack.scrimMustBans
                        if (oppBanRate >= OPP_P1_BAN_RISK_THRESHOLD || targetRate >= PROTECT_BAN_RISK_THRESHOLD || isScrimMustBan) {
                            val swaps = findSafeSwaps(gp, sideField, role, allPlanned, ourTeam)
                            val oppPct = (oppBanRate * 100.0).roundToInt()
                            val targetPct = (targetRate * 100.0).roundToInt()
                            val detail = when {
                                isScrimMustBan && oppBanRate < OPP_P1_BAN_RISK_THRESHOLD && targetRate < PROTECT_BAN_RISK_THRESHOLD ->
                                    "'$champ' is flagged must_ban in Scrim Intel"
                                oppBanRate >= OPP_P1_BAN_RISK_THRESHOLD && targetRate >= 0.15 ->
                                    "${pack.oppTeamName} Phase-1 bans '$champ' in $oppPct% of games ($targetPct% target-ban vs ${pack.ourTeamName})"
                                oppBanRate >= OPP_P1_BAN_RISK_THRESHOLD ->
                                    "${pack.oppTeamName} Phase-1 bans '$champ' in $oppPct% of games"
                                else ->
                                    "opponents target-ban '$champ' against ${pack.ourTeamName} in $targetPct% of games"
                            }
                            diagnostics.add(
                                CoachPackDiagnostic(
                                    code = DiagnosticCode.DRIFT_BAN_RISK,
                                    severity = DiagnosticSeverity.WARNING,
                                    gameNumber = gp.gameNumber,
                                    sideField = sideField,
                                    role = role,
                                    champion = champ,
                                    message = "High ban risk in Game ${gp.gameNumber} (${role.uppercase(Locale.ROOT)}): $detail — prepare a safe backup.",
                                    suggestedSwaps = swaps
                                )
                            )
                        }
                    }

                    // 4. Off-role mismatch check (unproven champion in assigned role — respects ontology prior_roles SSoT)
                    if (model != null) {
                        val cm = model.champions[champ]
                        val roleProb = cm?.roleProbs?.get(role) ?: 0.0
                        val isPriorProRole = cm != null && role in cm.priorRoles
                        val starterEntry = targetTeam?.activeLineup?.get(role)?.pool?.find { it.champion == champ }
                        val isProvenPocket = starterEntry != null && starterEntry.games >= 3 && starterEntry.rawWr >= 0.45
                        if (cm != null && roleProb < MIN_ROLE_PROB_FOR_LEGAL_BO5 && !isPriorProRole && !isProvenPocket) {
                            val swaps = findSafeSwaps(gp, sideField, role, allPlanned, targetTeam)
                            val starterDetail = if (starterEntry != null && starterEntry.games >= 3) {
                                "and only ${(starterEntry.rawWr * 100.0).roundToInt()}% starter WR (${starterEntry.games}g)"
                            } else {
                                "and <3 starter games"
                            }
                            diagnostics.add(
                                CoachPackDiagnostic(
                                    code = DiagnosticCode.DRIFT_ROLE_MISMATCH,
                                    severity = DiagnosticSeverity.WARNING,
                                    gameNumber = gp.gameNumber,
                                    sideField = sideField,
                                    role = role,
                                    champion = champ,
                                    message = "Unproven off-role pick in Game ${gp.gameNumber}: '$champ' has only " +
                                        "${(roleProb * 100.0).roundToInt()}% pro ${role.uppercase(Locale.ROOT)} share $starterDetail.",
                                    suggestedSwaps = swaps
                                )
                            )
                        }
                    }
                }
            }

            // 5. Structural 4..5-Man Comp Profile & Draft-Flaw Linter (Damage, 0-Carry, Tank/Frontline, Engage, Waveclear, Tank-Shred)
            if (model != null && gp.ourPicks.size >= 4 && gp.ourPicks.values.all { it in model.champions }) {
                fun isTrueCarryThreat(cm: ChampionEntry): Boolean {
                    if (cm.damage == "TANK" || cm.damage == "UTIL") return false
                    if (cm.frontline >= 2 && cm.peel >= 3 && cm.tankShred <= 1) return false
                    return true
                }
                fun pickPresentRole(preferred: List<String>, pred: (String) -> Boolean = { true }): String =
                    preferred.firstOrNull { it in gp.ourPicks && pred(it) }
                        ?: preferred.firstOrNull { it in gp.ourPicks }
                        ?: gp.ourPicks.keys.first()

                var adCount = 0.0
                var apCount = 0.0
                var trueCarryCount = 0
                var trueTankCount = 0
                var maxFrontline = 0
                var frontlineSum = 0
                var engageSum = 0
                var peelSum = 0
                var rangeSum = 0
                var waveclearSum = 0
                var tankShredSum = 0
                var scalingSum = 0
                val archCounts = mutableMapOf<String, Int>()

                for ((r, ch) in gp.ourPicks) {
                    val cm = model.champions[ch] ?: continue
                    val roleDmgScale = if (r == "support") 0.25 else 1.0
                    val isSeraBot = r == "bot" && ch == "Seraphine"
                    if (isSeraBot) {
                        apCount += 1.0
                    } else {
                        when (cm.damage) {
                            "AD" -> adCount += 1.0 * roleDmgScale
                            "AP" -> apCount += 1.0 * roleDmgScale
                            "MIX" -> {
                                adCount += 0.5 * roleDmgScale
                                apCount += 0.5 * roleDmgScale
                            }
                        }
                    }
                    if (r != "support" && (isSeraBot || isTrueCarryThreat(cm))) trueCarryCount++
                    if (isPrimaryTank(cm)) trueTankCount++
                    if (cm.frontline > maxFrontline) maxFrontline = cm.frontline
                    frontlineSum += cm.frontline
                    engageSum += cm.engage
                    peelSum += cm.peel
                    rangeSum += cm.rangePoke
                    waveclearSum += cm.waveclear
                    tankShredSum += cm.tankShred
                    scalingSum += cm.scaling
                    archCounts[cm.archetype] = (archCounts[cm.archetype] ?: 0) + 1
                }
                val enemyTanksList = gp.oppExpected.values.filter { en -> isPrimaryTank(model.champions[en]) }
                val enemyEngageSum = gp.oppExpected.values.sumOf { model.champions[it]?.engage ?: 0 }
                val domArch = archCounts.maxByOrNull { it.value }?.key ?: "front_to_back"

                compProfiles.add(
                    GameCompProfile(
                        gameNumber = gp.gameNumber,
                        adCount = adCount,
                        apCount = apCount,
                        frontline = frontlineSum,
                        engage = engageSum,
                        peel = peelSum,
                        rangePoke = rangeSum,
                        scaling = scalingSum,
                        enemyTanks = enemyTanksList.size,
                        enemyEngage = enemyEngageSum,
                        dominantArchetype = domArch
                    )
                )

                // 5a. Zero-Carry (aligned with Web `isTrueCarryThreat` — catches Galio 5-tank!) / Full-AD / Full-AP warning
                if (trueCarryCount == 0 || (adCount < 0.5 && apCount < 0.5)) {
                    val pivotRole = pickPresentRole(listOf("bot", "mid", "top", "jungle"))
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val swaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "Zero-carry comp in Game ${gp.gameNumber} (0 true AD/AP carries) — lacks sustained DPS to close teamfights.",
                            suggestedSwaps = swaps
                        )
                    )
                } else if (apCount < 0.5 && adCount >= 1.0) {
                    val pivotRole = pickPresentRole(listOf("mid", "jungle", "top")) { r ->
                        model.champions[gp.ourPicks[r]]?.damage == "AD"
                    }
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val directSwaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam, limit = 2)
                    val crossSwaps = findCrossRoleDamagePivots(gp, pivotRole, pivotChamp, "AP", allPlanned, ourTeam)
                    val swaps = (directSwaps + crossSwaps).take(4)
                    val tankClause = if (enemyTanksList.size >= 2) {
                        " into ${enemyTanksList.size} enemy tanks (${enemyTanksList.joinToString(", ")})"
                    } else {
                        ""
                    }
                    val crossClause = if (crossSwaps.isNotEmpty()) {
                        val altText = crossSwaps.joinToString(" or ") {
                            "${it.targetRole?.uppercase(Locale.ROOT)}→${it.champion}"
                        }
                        " Or keep '$pivotChamp' & pair $altText."
                    } else {
                        ""
                    }
                    if (crossSwaps.isNotEmpty()) {
                        crossRoleHints.add(
                            CrossRoleBlueprintHint(
                                gameNumber = gp.gameNumber,
                                trigger = "AD ${pivotRole.uppercase(Locale.ROOT)} ($pivotChamp) · Full-AD",
                                suggestion = "Keep $pivotChamp → pair " + crossSwaps.joinToString(" / ") {
                                    "${it.targetRole?.uppercase(Locale.ROOT)} ${it.champion} (${it.reason.substringAfter("→ ")})"
                                }
                            )
                        )
                    }
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_DAMAGE_IMBALANCE,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "Full-AD comp in Game ${gp.gameNumber} (0 AP carries$tankClause) — enemy armor stacking punishes '$pivotChamp'; pivot to AP.$crossClause",
                            suggestedSwaps = swaps
                        )
                    )
                } else if (adCount < 0.5 && apCount >= 1.0) {
                    val pivotRole = pickPresentRole(listOf("bot", "top", "jungle", "mid")) { r ->
                        model.champions[gp.ourPicks[r]]?.damage == "AP"
                    }
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val directSwaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam, limit = 2)
                    val crossSwaps = findCrossRoleDamagePivots(gp, pivotRole, pivotChamp, "AD", allPlanned, ourTeam)
                    val swaps = (directSwaps + crossSwaps).take(4)
                    if (crossSwaps.isNotEmpty()) {
                        crossRoleHints.add(
                            CrossRoleBlueprintHint(
                                gameNumber = gp.gameNumber,
                                trigger = "AP ${pivotRole.uppercase(Locale.ROOT)} ($pivotChamp) · Full-AP",
                                suggestion = "Keep $pivotChamp → pair " + crossSwaps.joinToString(" / ") {
                                    "${it.targetRole?.uppercase(Locale.ROOT)} ${it.champion} (${it.reason.substringAfter("→ ")})"
                                }
                            )
                        )
                    }
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_DAMAGE_IMBALANCE,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "Full-AP comp in Game ${gp.gameNumber} (0 AD carries) — enemy MR stacking punishes '$pivotChamp'; pivot to AD.",
                            suggestedSwaps = swaps
                        )
                    )
                } else {
                    // Balanced comp: highlight positive pro cross-role pairings (AD Mid + AP Bot/Top, AP Bot + AD Mid, Carry Jgl + Tank)
                    val midCh = gp.ourPicks["mid"]
                    val botCh = gp.ourPicks["bot"]
                    val topCh = gp.ourPicks["top"]
                    val jglCh = gp.ourPicks["jungle"]
                    val midCm = midCh?.let { model.champions[it] }
                    val botCm = botCh?.let { model.champions[it] }
                    val topCm = topCh?.let { model.champions[it] }
                    val jglCm = jglCh?.let { model.champions[it] }
                    if (midCm != null && midCm.damage == "AD" && apCount >= 0.5) {
                        val apPartners = listOfNotNull(
                            botCh?.takeIf { botCm?.damage == "AP" || botCm?.damage == "MIX" }?.let { "BOT $it (${botCm?.damage})" },
                            topCh?.takeIf { topCm?.damage == "AP" }?.let { "TOP $it (AP)" },
                            jglCh?.takeIf { jglCm?.damage == "AP" }?.let { "JGL $it (AP)" }
                        )
                        if (apPartners.isNotEmpty()) {
                            crossRoleHints.add(
                                CrossRoleBlueprintHint(
                                    gameNumber = gp.gameNumber,
                                    trigger = "AD MID ($midCh)",
                                    suggestion = "Balanced by ${apPartners.joinToString(" + ")}"
                                )
                            )
                        }
                    } else if (botCm != null && botCm.damage == "AP" && adCount >= 0.5) {
                        val adPartners = listOfNotNull(
                            midCh?.takeIf { midCm?.damage == "AD" }?.let { "MID $it (AD)" },
                            topCh?.takeIf { topCm?.damage == "AD" }?.let { "TOP $it (AD)" }
                        )
                        if (adPartners.isNotEmpty()) {
                            crossRoleHints.add(
                                CrossRoleBlueprintHint(
                                    gameNumber = gp.gameNumber,
                                    trigger = "AP BOT ($botCh)",
                                    suggestion = "Balanced by ${adPartners.joinToString(" + ")}"
                                )
                            )
                        }
                    }
                }

                // 5b. Independent Structural Comp Holes (4-layer SSoT: frontSum <= 2 OR 0 primary tanks with frontSum < 5 or maxFront <= 1)
                if (frontlineSum <= 2 || (trueTankCount == 0 && (frontlineSum < 5 || maxFrontline <= 1))) {
                    val pivotRole = pickPresentRole(listOf("support", "top", "jungle")) { r ->
                        (model.champions[gp.ourPicks[r]]?.frontline ?: 0) <= 1
                    }
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val swaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam)
                    val prefix = if (frontlineSum <= 1) "Zero-frontline" else "Tankless frontline"
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "$prefix comp in Game ${gp.gameNumber} (frontline $frontlineSum/15, 0 tanks vs enemy engage $enemyEngageSum) — cannot check objectives safely.",
                            suggestedSwaps = swaps
                        )
                    )
                }
                if (gp.ourPicks.size >= 5 && engageSum <= 4) {
                    val pivotRole = pickPresentRole(listOf("support", "jungle", "top")) { r ->
                        (model.champions[gp.ourPicks[r]]?.engage ?: 0) <= 1
                    }
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val swaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "Low hard-engage comp in Game ${gp.gameNumber} (engage $engageSum/15) — struggles to force fights or punish flashes.",
                            suggestedSwaps = swaps
                        )
                    )
                }
                if (waveclearSum <= 4 || rangeSum <= 2) {
                    val pivotRole = pickPresentRole(listOf("mid", "bot", "top", "jungle")) { r ->
                        (model.champions[gp.ourPicks[r]]?.waveclear ?: 1) <= 1
                    }
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val swaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "Low waveclear / short-range comp in Game ${gp.gameNumber} (waveclear $waveclearSum/15, range $rangeSum/15) — vulnerable to siege and choke control.",
                            suggestedSwaps = swaps
                        )
                    )
                }
                var emittedLowTankShred = false
                if (enemyTanksList.size >= 2 && tankShredSum <= 4 && adCount + apCount >= 0.5) {
                    emittedLowTankShred = true
                    val pivotRole = pickPresentRole(listOf("bot", "mid", "top", "jungle")) { r ->
                        (model.champions[gp.ourPicks[r]]?.tankShred ?: 1) <= 1
                    }
                    val pivotChamp = gp.ourPicks[pivotRole].orEmpty()
                    val swaps = findSafeSwaps(gp, "ourPicks", pivotRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = pivotRole,
                            champion = pivotChamp,
                            message = "Low tank-shred DPS in Game ${gp.gameNumber} (shred $tankShredSum/15 vs ${enemyTanksList.size} enemy tanks) — struggles to kill frontline.",
                            suggestedSwaps = swaps
                        )
                    )
                }

                // 5c. Bot-Sup 2v2 Synergy & Team-Sup / Core Jungle-Team Synergy Audits
                val botCh = gp.ourPicks["bot"]
                val supCh = gp.ourPicks["support"]
                val botCm = botCh?.let { model.champions[it] }
                val supCm = supCh?.let { model.champions[it] }
                if (botCh != null && supCh != null && botCm != null && supCm != null) {
                    var botSupIssue: String? = null
                    val fixRole = "support"
                    if (botCh == "Kalista" && supCh in setOf("Yuumi", "Sona", "Soraka")) {
                        botSupIssue = "Bot–Sup synergy mismatch in Game ${gp.gameNumber}: '$supCh' cannot be thrown reliably by Kalista R — pair an engage/tank Support."
                    } else if (botCh == "Kalista" && supCh !in ENGAGE_TANK_SUPS && supCh !in setOf("Renata Glasc", "Neeko", "Taric") && supCm.frontline == 0) {
                        botSupIssue = "Weak Bot–Sup synergy in Game ${gp.gameNumber}: Kalista R wants an engage/frontline support instead of squishy '$supCh'."
                    } else if (botCh in ALLIN_CC_BOTS && supCh in AA_BUFF_ENCHANTERS && supCm.engage <= 1) {
                        botSupIssue = "Weak Bot–Sup synergy in Game ${gp.gameNumber}: '$botCh' wants hard-CC engage to stack passive, not low-CC '$supCh'."
                    } else if (botCh in setOf("Ezreal", "Jhin") && supCh in AA_BUFF_ENCHANTERS) {
                        botSupIssue = "Weak Bot–Sup synergy in Game ${gp.gameNumber}: '$supCh' attack-speed/on-hit buffs are under-utilized on caster '$botCh' — pair Poke or Engage Support."
                    } else if (botCm.damage == "AP" && supCh in AA_BUFF_ENCHANTERS) {
                        botSupIssue = "Bot–Sup synergy mismatch in Game ${gp.gameNumber}: '$supCh' AS/on-hit buffs are wasted on AP Bot '$botCh' — pair Engage/CC or Poke Support."
                    } else if (botCm.damage == "AP" && supCh == "Braum") {
                        val melees = gp.ourPicks.values.count { it != botCh && it != supCh && it in MELEE_CHAMPS }
                        if (melees < 2) {
                            botSupIssue = "Weak Bot–Sup synergy in Game ${gp.gameNumber}: AP Bot '$botCh' stacks Braum passive too slowly (only $melees melee allies)."
                        }
                    } else if (botCh in HYPER_CARRY_BOTS && supCh in setOf("Pyke", "Elise") && enemyEngageSum >= 7) {
                        botSupIssue = "Bot–Sup protection mismatch in Game ${gp.gameNumber}: hyper-carry '$botCh' left exposed by 0-peel '$supCh' into enemy engage $enemyEngageSum."
                    }
                    if (botSupIssue != null) {
                        val swaps = findSafeSwaps(gp, "ourPicks", fixRole, allPlanned, ourTeam)
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_SYNERGY_MISMATCH,
                                severity = DiagnosticSeverity.WARNING,
                                gameNumber = gp.gameNumber,
                                sideField = "ourPicks",
                                role = fixRole,
                                champion = gp.ourPicks[fixRole].orEmpty(),
                                message = botSupIssue,
                                suggestedSwaps = swaps
                            )
                        )
                    }
                }
                if (gp.ourPicks["jungle"] == "Sejuani") {
                    val melees = gp.ourPicks.values.count { it != "Sejuani" && it in MELEE_CHAMPS }
                    if (melees < 2) {
                        val swaps = findSafeSwaps(gp, "ourPicks", "jungle", allPlanned, ourTeam)
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_SYNERGY_MISMATCH,
                                severity = DiagnosticSeverity.WARNING,
                                gameNumber = gp.gameNumber,
                                sideField = "ourPicks",
                                role = "jungle",
                                champion = "Sejuani",
                                message = "Team synergy mismatch in Game ${gp.gameNumber}: Sejuani only has $melees melee ally for E Permafrost stacks.",
                                suggestedSwaps = swaps
                            )
                        )
                    }
                }
                if (gp.ourPicks["jungle"] == "Nidalee") {
                    val ccCount = gp.ourPicks.values.count { it != "Nidalee" && it in RELIABLE_CC_SETUP }
                    if (ccCount == 0) {
                        val swaps = findSafeSwaps(gp, "ourPicks", "jungle", allPlanned, ourTeam)
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_SYNERGY_MISMATCH,
                                severity = DiagnosticSeverity.WARNING,
                                gameNumber = gp.gameNumber,
                                sideField = "ourPicks",
                                role = "jungle",
                                champion = "Nidalee",
                                message = "Team synergy mismatch in Game ${gp.gameNumber}: Nidalee has 0 reliable lane CC setups for guaranteed spears.",
                                suggestedSwaps = swaps
                            )
                        )
                    }
                }
                val allOurChamps = gp.ourPicks.values.toList()
                if ("Yasuo" in allOurChamps) {
                    val knockups = allOurChamps.count { it != "Yasuo" && it in KNOCKUP_ENABLERS }
                    if (knockups == 0) {
                        val yasRole = gp.ourPicks.entries.firstOrNull { it.value == "Yasuo" }?.key ?: "mid"
                        val swaps = findSafeSwaps(gp, "ourPicks", yasRole, allPlanned, ourTeam)
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_SYNERGY_MISMATCH,
                                severity = DiagnosticSeverity.WARNING,
                                gameNumber = gp.gameNumber,
                                sideField = "ourPicks",
                                role = yasRole,
                                champion = "Yasuo",
                                message = "Team synergy mismatch in Game ${gp.gameNumber}: Yasuo has 0 ally knockup enablers for Last Breath (R).",
                                suggestedSwaps = swaps
                            )
                        )
                    }
                }

                // 5c-2. Deep 5v5 Teamfight & Map-Economy Architecture (Hungry Carries, 3 Losing Lanes, Poke-Dive Split, Obj Zone/Burn, Sidelane, Combos)
                val highEconList = allOurChamps.filter { it in HIGH_ECON_CARRIES }
                if (highEconList.size >= 4) {
                    val weakRole = listOf("top", "jungle", "mid").firstOrNull { r -> gp.ourPicks[r] in HIGH_ECON_CARRIES } ?: "top"
                    val swaps = findSafeSwaps(gp, "ourPicks", weakRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = weakRole,
                            champion = gp.ourPicks[weakRole].orEmpty(),
                            message = "Resource/Economy clash in Game ${gp.gameNumber}: ${highEconList.size} gold-hungry carries (${highEconList.joinToString(", ")}) leave 0 weakside/low-econ roles.",
                            suggestedSwaps = swaps
                        )
                    )
                }
                val losingLaneRoles = listOf("top", "mid", "bot").filter { r ->
                    (model.champions[gp.ourPicks[r]]?.earlyPrio ?: 2) <= 1
                }
                if (losingLaneRoles.size >= 3) {
                    val prioRole = losingLaneRoles.first()
                    val swaps = findSafeSwaps(gp, "ourPicks", prioRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = prioRole,
                            champion = gp.ourPicks[prioRole].orEmpty(),
                            message = "3 losing lanes in Game ${gp.gameNumber} (0 early prio across TOP/MID/BOT) — cannot contest early Scuttle or Voidgrubs.",
                            suggestedSwaps = swaps
                        )
                    )
                } else if (losingLaneRoles.size >= 2 && gp.ourPicks["jungle"] in FARM_FRAGILE_JUNGLERS) {
                    val jglChamp = gp.ourPicks["jungle"].orEmpty()
                    val losingChamps = losingLaneRoles.mapNotNull { gp.ourPicks[it] }.joinToString(" + ")
                    val swaps = findSafeSwaps(gp, "ourPicks", "jungle", allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = "jungle",
                            champion = jglChamp,
                            message = "River prio risk in Game ${gp.gameNumber}: $losingChamps low-prio lanes expose '$jglChamp' to early invades.",
                            suggestedSwaps = swaps
                        )
                    )
                }
                if (allOurChamps.none { it in OBJECTIVE_ZONE_CONTROLLERS }) {
                    val zoneRole = pickPresentRole(listOf("mid", "top", "jungle", "support", "bot"))
                    val swaps = findSafeSwaps(gp, "ourPicks", zoneRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = zoneRole,
                            champion = gp.ourPicks[zoneRole].orEmpty(),
                            message = "0 objective pit zone control in Game ${gp.gameNumber} — struggles to contest Dragon/Baron chokes.",
                            suggestedSwaps = swaps
                        )
                    )
                }
                val hasSustainedNonTankShred = gp.ourPicks.entries.any { (r, ch) ->
                    val cm = model.champions[ch]
                    r != "support" && cm != null && cm.damage != "TANK" && cm.damage != "UTIL" && cm.tankShred >= 2
                }
                val hasStandardAdMarksmanBurn = botCh != null &&
                    botCh != "Jhin" &&
                    botCm?.damage == "AD" &&
                    (botCm.roleProbs["bot"] ?: 0.0) >= 0.20 &&
                    adCount + apCount >= 2.0
                val hasObjectiveBurn = allOurChamps.any { it in OBJECTIVE_BURN_DPS } ||
                    hasSustainedNonTankShred ||
                    hasStandardAdMarksmanBurn
                if (!emittedLowTankShred && !hasObjectiveBurn && adCount + apCount >= 0.5) {
                    val burnRole = pickPresentRole(listOf("bot", "mid", "jungle", "top"))
                    val swaps = findSafeSwaps(gp, "ourPicks", burnRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = burnRole,
                            champion = gp.ourPicks[burnRole].orEmpty(),
                            message = "Slow Baron/Dragon burn in Game ${gp.gameNumber} (0 sustained objective DPS).",
                            suggestedSwaps = swaps
                        )
                    )
                }
                val purePokeList = allOurChamps.filter { it in PURE_POKE_CHAMPS }
                val hardDiveList = allOurChamps.filter { it in HARD_DIVE_COMMIT && it !in PURE_POKE_CHAMPS }
                if (purePokeList.size >= 2 && hardDiveList.size >= 2) {
                    val clashRole = pickPresentRole(listOf("mid", "top", "jungle", "support")) { r -> gp.ourPicks[r] in hardDiveList }
                    val swaps = findSafeSwaps(gp, "ourPicks", clashRole, allPlanned, ourTeam)
                    diagnostics.add(
                        CoachPackDiagnostic(
                            code = DiagnosticCode.DRIFT_SYNERGY_MISMATCH,
                            severity = DiagnosticSeverity.WARNING,
                            gameNumber = gp.gameNumber,
                            sideField = "ourPicks",
                            role = clashRole,
                            champion = gp.ourPicks[clashRole].orEmpty(),
                            message = "Comp identity split in Game ${gp.gameNumber}: Poke (${purePokeList.joinToString("/")}) clashes with Hard-Dive (${hardDiveList.joinToString("/")}).",
                            suggestedSwaps = swaps
                        )
                    )
                }
                val enemySplitChamp = gp.oppExpected.values.firstOrNull { en ->
                    val cm = model.champions[en]
                    cm != null && (cm.sidelane >= 3 || cm.archetype == "split_131")
                }
                if (enemySplitChamp != null) {
                    val topSide = model.champions[gp.ourPicks["top"]]?.sidelane ?: 0
                    val midSide = model.champions[gp.ourPicks["mid"]]?.sidelane ?: 0
                    if (topSide <= 1 && midSide <= 1) {
                        val sideRole = pickPresentRole(listOf("top", "mid", "jungle"))
                        val swaps = findSafeSwaps(gp, "ourPicks", sideRole, allPlanned, ourTeam)
                        diagnostics.add(
                            CoachPackDiagnostic(
                                code = DiagnosticCode.DRIFT_COMP_WEAKNESS,
                                severity = DiagnosticSeverity.WARNING,
                                gameNumber = gp.gameNumber,
                                sideField = "ourPicks",
                                role = sideRole,
                                champion = gp.ourPicks[sideRole].orEmpty(),
                                message = "Sidelane gap in Game ${gp.gameNumber}: 0 side-lane 1v1 answer in TOP/MID vs enemy split-pusher '$enemySplitChamp'.",
                                suggestedSwaps = swaps
                            )
                        )
                    }
                }
                // Highlight positive 5v5 Teamfight Combo Chains in Tool Window
                val comboTags = mutableListOf<String>()
                var ballDeliveryCarrier: String? = null
                if ("Orianna" in allOurChamps) {
                    allOurChamps.firstOrNull { it != "Orianna" && it in BALL_DELIVERY_PARTNERS }?.let {
                        ballDeliveryCarrier = it
                        comboTags.add("Ball Delivery ($it + Orianna)")
                    }
                }
                val inits = allOurChamps.filter { it in PRIMARY_INITIATORS }
                val payoffs = allOurChamps.filter { it in AOE_WOMBO_PAYOFFS && it !in inits }
                if (inits.isNotEmpty() && payoffs.isNotEmpty()) {
                    val initFirst = inits.first()
                    val payoffFirst = payoffs.first()
                    if (!(ballDeliveryCarrier == initFirst && payoffFirst == "Orianna")) {
                        comboTags.add("5v5 Wombo ($initFirst → $payoffFirst)")
                    }
                }
                val globals = allOurChamps.filter { it in GLOBAL_COLLAPSE_CHAMPS }
                if (globals.size >= 2) {
                    comboTags.add("Global Collapse (${globals.take(2).joinToString(" + ")})")
                }
                if (comboTags.isNotEmpty()) {
                    crossRoleHints.add(
                        CrossRoleBlueprintHint(
                            gameNumber = gp.gameNumber,
                            trigger = "5v5 Combos",
                            suggestion = comboTags.joinToString(" · ")
                        )
                    )
                }

                // 5d. Coordinated Multi-Lane Packages (2, 3, and 4-slot atomic pivots!) for any game with >=1 issue
                // CRITICAL: only exclude champions burned in OTHER games + THIS game's opponent (NEVER falsely burn THIS game's own cohesive picks like Braum!)
                val gameHasIssue = diagnostics.any { it.gameNumber == gp.gameNumber && it.sideField == "ourPicks" }
                if (gameHasIssue) {
                    val burnedOutsideThisGame = mutableSetOf<String>()
                    for (other in pack.bo5Plans) {
                        if (other.gameNumber != gp.gameNumber) {
                            burnedOutsideThisGame.addAll(other.ourPicks.values)
                            burnedOutsideThisGame.addAll(other.oppExpected.values)
                        }
                    }
                    burnedOutsideThisGame.addAll(gp.oppExpected.values)
                    val pkgs = buildCoordinatedPackages(gp, burnedOutsideThisGame, ourTeam)
                    coordinatedPackages.addAll(pkgs)
                    // Attach coordinated multi-slot packages right into Alt+Enter on this game's primary diagnostic!
                    val primaryIdx = diagnostics.indexOfFirst {
                        it.gameNumber == gp.gameNumber &&
                            it.sideField == "ourPicks" &&
                            (it.severity == DiagnosticSeverity.ERROR || it.code == DiagnosticCode.DRIFT_DAMAGE_IMBALANCE || it.code == DiagnosticCode.DRIFT_SYNERGY_MISMATCH)
                    }.takeIf { it >= 0 } ?: diagnostics.indexOfFirst { it.gameNumber == gp.gameNumber && it.sideField == "ourPicks" }
                    if (primaryIdx >= 0 && pkgs.isNotEmpty()) {
                        val orig = diagnostics[primaryIdx]
                        val pkgFixes = pkgs.map { p ->
                            PivotRecommendation(
                                champion = p.changes.values.first(),
                                reason = p.rationale,
                                packageChanges = p.changes
                            )
                        }
                        diagnostics[primaryIdx] = orig.copy(coordinatedFixes = pkgFixes)
                    }
                }
            }
        }

        // Compute Opponent Role Pinch Cliff across Games 1..5
        val burnedByG3 = mutableSetOf<String>()
        val burnedByG4 = mutableSetOf<String>()
        for (gp in pack.bo5Plans) {
            if (gp.gameNumber <= 3) {
                burnedByG3.addAll(gp.ourPicks.values)
                burnedByG3.addAll(gp.oppExpected.values)
            }
            if (gp.gameNumber <= 4) {
                burnedByG4.addAll(gp.ourPicks.values)
                burnedByG4.addAll(gp.oppExpected.values)
            }
        }

        // Standardized across Web (`brief-engine.ts`), Kotlin IDE Plugin, and MCP (`mcp_server.py`): comfort = games >= 3
        val rolePinch = ROLES.mapNotNull { role ->
            val pl = oppTeam?.activeLineup?.get(role) ?: return@mapNotNull null
            val comfort = pl.pool.filter { it.games >= 3 }
            RolePinchRow(
                role = role,
                playerName = pl.playerName,
                totalComfort = comfort.size,
                remainingAfterG3 = comfort.count { it.champion !in burnedByG3 },
                remainingAfterG4 = comfort.count { it.champion !in burnedByG4 }
            )
        }.sortedWith(compareBy<RolePinchRow> { it.remainingAfterG3 }.thenBy { it.totalComfort })

        val rofsWeights = model?.logisticWeights ?: loadRoFsLogisticWeights(dataDir)
        val rofsCall = buildFirstSelectionRecommendation(ourTeam, pack.oppTeamName, oppTeam, rofsWeights)

        return CoachPackAnalysisReport(
            pack = pack,
            ourTeam = ourTeam,
            oppTeam = oppTeam,
            uniqueChampionsBudgeted = allPlanned.size,
            diagnostics = diagnostics,
            oppRolePinch = rolePinch,
            firstSelectionCall = rofsCall,
            compProfiles = compProfiles,
            crossRoleHints = crossRoleHints,
            coordinatedPackages = coordinatedPackages
        )
    }

    data class RoFsBranchFloor(
        val choiceId: String,
        val choiceLabel: String,
        val floorProb: Double,
        val bestProb: Double,
        val chosenCell: String,
        val oppCounterLabel: String,
        val resultingCellLabel: String
    )

    data class RoFsMinimaxResult(
        val terminalMatrix: Map<String, Double>,
        val recommendedChoiceId: String,
        val recommended: RoFsBranchFloor,
        val branchFloors: Map<String, RoFsBranchFloor>
    )

    fun loadRoFsLogisticWeights(dataDir: Path?): RoFsLogisticWeights {
        if (dataDir == null) return loadBundledDraftModel()?.logisticWeights ?: RoFsLogisticWeights()
        return loadDraftModel(dataDir)?.logisticWeights ?: RoFsLogisticWeights()
    }

    /**
     * Strictly symmetric 2026 Riot First Selection 2-Stage Minimax solver (`priorStrength = 6`).
     * Exact parity with Web `compute2026RoFsMinimaxCore` (`web/src/lib/draft-engine.ts`) and
     * `solve2026RoFsMinimax` (`web/src/lib/pro-coach.ts`) so JetBrains IDE and Web agree 100%
     * on every matchup and preserve `P_us(side, fp) + P_opp(!side, !fp) == 1.0000`.
     */
    fun analyzeFirstSelectionStrategy(
        ourTeam: TeamDossierSummary,
        oppTeam: TeamDossierSummary,
        gameNumber: Int = 1,
        selector: String = "us",
        burnedFearless: Set<String> = emptySet(),
        weights: RoFsLogisticWeights = RoFsLogisticWeights()
    ): RoFsMinimaxResult {
        val eloDiff400 = (ourTeam.elo - oppTeam.elo) / 400.0
        val priors = weights.outcomePriors
        fun avgPlayerElo(team: TeamDossierSummary): Double {
            val defElo = if (team.tier == "tier2") 1380.0 else 1500.0
            if (priors.playerElo.isEmpty()) return defElo
            var sum = 0.0
            var cnt = 0
            for (r in ROLES) {
                val pl = team.activeLineup[r] ?: continue
                sum += priors.playerElo[pl.playerId] ?: defElo
                cnt++
            }
            return if (cnt > 0) sum / cnt else defElo
        }
        val playerEloDiff400 = (avgPlayerElo(ourTeam) - avgPlayerElo(oppTeam)) / 400.0
        val ourWhrDef = if (ourTeam.tier == "tier2") -0.6 else 0.0
        val oppWhrDef = if (oppTeam.tier == "tier2") -0.6 else 0.0
        val whrDiff = if (priors.whrTeam.isNotEmpty()) {
            (priors.whrTeam[ourTeam.teamId] ?: ourWhrDef) - (priors.whrTeam[oppTeam.teamId] ?: oppWhrDef)
        } else 0.0
        val srsDiff = if (priors.srsGd14.isNotEmpty()) {
            (priors.srsGd14[ourTeam.teamId] ?: 0.0) - (priors.srsGd14[oppTeam.teamId] ?: 0.0)
        } else 0.0
        val strengthLogit =
            weights.eloDiff400 * eloDiff400 +
                weights.playerEloDiff * playerEloDiff400 +
                weights.whrTeamDiff * whrDiff +
                weights.srsGd14Diff * srsDiff
        val fpGameFactor = if (gameNumber >= 3) 0.65 else 1.0
        val depthScale = when {
            gameNumber >= 5 -> 1.0
            gameNumber == 4 -> 0.85
            gameNumber == 3 -> 0.5
            else -> 0.0
        }

        fun remainingComfortFor(team: TeamDossierSummary, role: String): Int {
            val pl = team.activeLineup[role] ?: return 5
            if (burnedFearless.isEmpty()) return pl.comfortCountGe3
            return pl.pool.count { it.games >= 3 && it.champion !in burnedFearless }
        }

        val soloRoles = listOf("top", "mid", "support")
        val ourShallow = soloRoles.count { remainingComfortFor(ourTeam, it) <= 4 }
        val oppShallow = soloRoles.count { remainingComfortFor(oppTeam, it) <= 4 }
        val ourAvgComfort = ROLES.sumOf { remainingComfortFor(ourTeam, it) } / 5.0
        val oppAvgComfort = ROLES.sumOf { remainingComfortFor(oppTeam, it) } / 5.0
        val fearlessPoolLogit = ((ourAvgComfort - oppAvgComfort) * 0.025 * depthScale).coerceIn(-0.1, 0.1)
        val fearlessSpLeverage = (0.045 + 0.015 * (ourShallow + oppShallow)) * depthScale

        fun oppositeCell(key: String): String = when (key) {
            "blue_fp" -> "red_sp"
            "blue_sp" -> "red_fp"
            "red_fp" -> "blue_sp"
            else -> "blue_fp"
        }

        fun cellLabel(key: String): String = when (key) {
            "blue_fp" -> "Blue + 1st Pick"
            "blue_sp" -> "Blue + 2nd Pick"
            "red_fp" -> "Red + 1st Pick"
            else -> "Red + 2nd Pick"
        }

        val ourCells = ourTeam.sideOrderCells.associateBy { it.key }
        val oppCells = oppTeam.sideOrderCells.associateBy { it.key }
        val ourTotalGames = ourTeam.sideOrderCells.sumOf { it.games }
        val ourTotalWins = ourTeam.sideOrderCells.sumOf { it.wins }
        val oppTotalGames = oppTeam.sideOrderCells.sumOf { it.games }
        val oppTotalWins = oppTeam.sideOrderCells.sumOf { it.wins }
        val ourOverallWr = if (ourTotalGames > 0) ourTotalWins.toDouble() / ourTotalGames else 0.5
        val oppOverallWr = if (oppTotalGames > 0) oppTotalWins.toDouble() / oppTotalGames else 0.5

        val priorStrength = 6.0
        val maxTeamAdjLogit = 0.44
        val terminalMatrix = linkedMapOf<String, Double>()

        for (key in listOf("blue_fp", "blue_sp", "red_fp", "red_sp")) {
            val isBlue = key.startsWith("blue")
            val isFp = key.endsWith("fp")
            val oppKey = oppositeCell(key)

            val baseLogit =
                strengthLogit +
                    (if (isBlue) 1.0 else -1.0) * weights.mapSideBlue +
                    (if (isFp) 1.0 else -1.0) * weights.firstPickOrder * fpGameFactor +
                    (if (isFp) -1.0 else 1.0) * fearlessSpLeverage +
                    fearlessPoolLogit

            val ourCell = ourCells[key]
            val oppCell = oppCells[oppKey]
            // Center side-specific shrinkage on league-side-expected WR identically to Web
            // `compute2026RoFsMinimaxCore` (zero Blue-side double counting + exact Us<->Opp symmetry!)
            fun clipWr(p: Double): Double = p.coerceIn(0.05, 0.95)
            fun logitWr(p: Double): Double {
                val c = clipWr(p)
                return ln(c / (1.0 - c))
            }
            fun sigWr(z: Double): Double = 1.0 / (1.0 + exp(-z))
            val sideSign = if (isBlue) 1.0 else -1.0
            val ourExpCellWr = sigWr(logitWr(ourOverallWr) + sideSign * weights.mapSideBlue)
            val oppExpCellWr = sigWr(logitWr(oppOverallWr) - sideSign * weights.mapSideBlue)

            val ourShrunkDelta = if (ourCell != null && ourCell.games > 0) {
                (ourCell.wins - ourCell.games * ourExpCellWr) / (ourCell.games + priorStrength)
            } else {
                0.0
            }
            val oppShrunkDelta = if (oppCell != null && oppCell.games > 0) {
                (oppCell.wins - oppCell.games * oppExpCellWr) / (oppCell.games + priorStrength)
            } else {
                0.0
            }

            val rawAdj = (ourShrunkDelta - oppShrunkDelta) * 2.6
            val adjLogit = rawAdj.coerceIn(-maxTeamAdjLogit, maxTeamAdjLogit)
            val prob = 1.0 / (1.0 + exp(-(baseLogit + adjLogit)))
            terminalMatrix[key] = (prob * 10000.0).roundToInt() / 10000.0
        }

        data class BranchSpec(
            val choiceId: String,
            val choiceLabel: String,
            val cellA: String,
            val respA: String,
            val cellB: String,
            val respB: String
        )

        val specs = if (selector == "us") {
            listOf(
                BranchSpec("blue_map", "Claim Blue Map Side", "blue_sp", "Opp takes 1st Pick (Red+FP)", "blue_fp", "Opp takes 2nd Pick (Red+SP)"),
                BranchSpec("first_pick", "Claim 1st Pick (FP1)", "red_fp", "Opp takes Blue Side (Blue+SP)", "blue_fp", "Opp takes Red Side (Red+SP)"),
                BranchSpec("second_pick", "Claim 2nd Pick (SP5 Counter)", "red_sp", "Opp takes Blue Side (Blue+FP)", "blue_sp", "Opp takes Red Side (Red+FP)"),
                BranchSpec("red_map", "Claim Red Map Side", "red_sp", "Opp takes 1st Pick (Blue+FP)", "red_fp", "Opp takes 2nd Pick (Blue+SP)")
            )
        } else {
            listOf(
                BranchSpec("blue_map", "${oppTeam.teamName} claims Blue Side", "red_fp", "You counter with 1st Pick (Red+FP)", "red_sp", "You counter with 2nd Pick (Red+SP)"),
                BranchSpec("first_pick", "${oppTeam.teamName} claims 1st Pick (FP1)", "blue_sp", "You counter with Blue Side (Blue+SP)", "red_sp", "You counter with Red Side (Red+SP)"),
                BranchSpec("second_pick", "${oppTeam.teamName} claims 2nd Pick (SP5)", "blue_fp", "You counter with Blue Side (Blue+FP)", "red_fp", "You counter with Red Side (Red+FP)"),
                BranchSpec("red_map", "${oppTeam.teamName} claims Red Side", "blue_fp", "You counter with 1st Pick (Blue+FP)", "blue_sp", "You counter with 2nd Pick (Blue+SP)")
            )
        }

        val branchFloors = linkedMapOf<String, RoFsBranchFloor>()
        for (sp in specs) {
            val pA = terminalMatrix[sp.cellA] ?: 0.5
            val pB = terminalMatrix[sp.cellB] ?: 0.5
            val pickA = if (selector == "us") pA <= pB else pA >= pB
            val chosenCell = if (pickA) sp.cellA else sp.cellB
            val chosenResp = if (pickA) sp.respA else sp.respB
            val floorProb = terminalMatrix[chosenCell] ?: 0.5
            val bestProb = if (selector == "us") maxOf(pA, pB) else floorProb
            branchFloors[sp.choiceId] = RoFsBranchFloor(
                choiceId = sp.choiceId,
                choiceLabel = sp.choiceLabel,
                floorProb = floorProb,
                bestProb = bestProb,
                chosenCell = chosenCell,
                oppCounterLabel = chosenResp,
                resultingCellLabel = cellLabel(chosenCell)
            )
        }

        val orderedIds = listOf("blue_map", "first_pick", "second_pick", "red_map")
        val sortedIds = if (selector == "us") {
            orderedIds.sortedByDescending { branchFloors[it]!!.floorProb }
        } else {
            orderedIds.sortedBy { branchFloors[it]!!.floorProb }
        }
        val bestId = sortedIds.first()
        return RoFsMinimaxResult(
            terminalMatrix = terminalMatrix,
            recommendedChoiceId = bestId,
            recommended = branchFloors[bestId]!!,
            branchFloors = branchFloors
        )
    }

    /**
     * Exact 2026 First Selection (RoFS) 2-Stage Minimax recommendation matching Web `brief-engine.ts`
     * + `compute2026RoFsMinimaxCore`. Falls back to single-axis opponent denial when `ourTeam` is unavailable.
     */
    fun buildFirstSelectionRecommendation(
        ourTeam: TeamDossierSummary?,
        oppName: String,
        oppTeam: TeamDossierSummary?,
        weights: RoFsLogisticWeights = RoFsLogisticWeights(),
        gameNumber: Int = 1,
        burnedFearless: Set<String> = emptySet()
    ): String {
        if (ourTeam == null || oppTeam == null) {
            return buildFirstSelectionCall(oppName, oppTeam)
        }
        val ourHasCells = ourTeam.sideOrderCells.any { it.games > 0 }
        val oppCells = oppTeam.sideOrderCells.filter { it.games > 0 }
        if (!ourHasCells && oppCells.isEmpty()) {
            return buildFirstSelectionCall(oppName, oppTeam)
        }

        val solution = analyzeFirstSelectionStrategy(
            ourTeam = ourTeam,
            oppTeam = oppTeam,
            gameNumber = gameNumber,
            selector = "us",
            burnedFearless = burnedFearless,
            weights = weights
        )
        val rec = solution.recommended
        val floorPct = String.format(Locale.US, "%.1f", rec.floorProb * 100.0)

        val highVol = oppCells.filter { it.games >= 6 }
        val pool = if (highVol.isNotEmpty()) highVol else oppCells
        val redFp = oppCells.find { it.key == "red_fp" }
        val blueSp = oppCells.find { it.key == "blue_sp" }
        val highlightRedFp = redFp != null &&
            redFp.games >= 6 &&
            redFp.wr >= 0.60 &&
            (oppTeam.redSideFirstPickRate >= 0.45 || (blueSp != null && redFp.wr >= blueSp.wr + 0.05))
        val bestOppCell = if (highlightRedFp) {
            redFp
        } else {
            pool.maxWithOrNull(compareBy<SideOrderCell> { it.wr }.thenBy { it.games })
        }

        if (bestOppCell == null || bestOppCell.wr < 0.50) {
            return "${rec.choiceLabel} vs $oppName ($floorPct% Minimax floor → ${rec.resultingCellLabel}; ${rec.oppCounterLabel})."
        }

        val bestLabel = when (bestOppCell.key) {
            "blue_fp" -> "Blue + 1st Pick"
            "blue_sp" -> "Blue + 2nd Pick"
            "red_fp" -> "Red + 1st Pick"
            else -> "Red + 2nd Pick"
        }
        val bestPct = (bestOppCell.wr * 100.0).roundToInt()
        val bestRecord = "${bestOppCell.wins}-${bestOppCell.games - bestOppCell.wins}"
        val denialMatchesMinimax =
            (bestOppCell.key == "blue_fp" && (rec.choiceId == "first_pick" || rec.choiceId == "blue_map")) ||
                (bestOppCell.key == "red_fp" && (rec.choiceId == "first_pick" || rec.choiceId == "red_map")) ||
                (bestOppCell.key == "blue_sp" && (rec.choiceId == "blue_map" || rec.choiceId == "second_pick")) ||
                (bestOppCell.key == "red_sp" && (rec.choiceId == "second_pick" || rec.choiceId == "red_map"))

        return if (denialMatchesMinimax) {
            "Deny $oppName $bestLabel ($bestRecord, $bestPct%) → ${rec.choiceLabel} ($floorPct% Minimax floor → ${rec.resultingCellLabel})."
        } else {
            "${rec.choiceLabel} vs $oppName ($floorPct% Minimax floor → ${rec.resultingCellLabel}; ${rec.oppCounterLabel} · Watch $oppName $bestLabel $bestRecord, $bestPct%)."
        }
    }

    /**
     * Opponent-only 2026 First Selection (RoFS) single-axis denial fallback when `ourTeam` is omitted.
     */
    fun buildFirstSelectionCall(oppName: String, oppTeam: TeamDossierSummary?): String {
        val cells = oppTeam?.sideOrderCells?.filter { it.games > 0 }.orEmpty()
        if (cells.isEmpty()) {
            return "2026 First Selection: Take Blue Side or 1st Pick per Game-state priority."
        }
        val highVol = cells.filter { it.games >= 6 }
        val pool = if (highVol.isNotEmpty()) highVol else cells
        val redFp = cells.find { it.key == "red_fp" }
        val blueSp = cells.find { it.key == "blue_sp" }
        val highlightRedFp = redFp != null &&
            redFp.games >= 6 &&
            redFp.wr >= 0.60 &&
            ((oppTeam?.redSideFirstPickRate ?: 0.0) >= 0.45 || (blueSp != null && redFp.wr >= blueSp.wr + 0.05))
        val best = if (highlightRedFp) {
            redFp!!
        } else {
            pool.maxWithOrNull(compareBy<SideOrderCell> { it.wr }.thenBy { it.games }) ?: return ""
        }
        val bestLabel = when (best.key) {
            "blue_fp" -> "Blue + 1st Pick"
            "blue_sp" -> "Blue + 2nd Pick"
            "red_fp" -> "Red + 1st Pick"
            else -> "Red + 2nd Pick"
        }
        val pct = (best.wr * 100.0).roundToInt()
        if (best.wr < 0.50) {
            return "Claim Blue Side or 1st Pick vs $oppName (peak split $pct%, ${best.wins}-${best.games - best.wins} on $bestLabel)."
        }
        val action = when (best.key) {
            "blue_fp", "red_fp" -> "Take 1st Pick"
            "blue_sp" -> "Take Blue Side"
            else -> "Take 2nd Pick (or Red Side)"
        }
        return "Deny $oppName $bestLabel (${best.wins}-${best.games - best.wins}, $pct%): $action when holding 2026 First Selection."
    }

    private fun findClosestChampion(query: String, candidates: Set<String>): String? {
        val q = query.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "")
        if (q.isEmpty()) return null
        var best: String? = null
        var bestDist = Int.MAX_VALUE
        for (c in candidates) {
            val norm = c.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "")
            val d = levenshtein(q, norm)
            if (d < bestDist) {
                bestDist = d
                best = c
            }
        }
        return if (bestDist <= 3) best else null
    }

    private fun levenshtein(a: String, b: String): Int {
        val dp = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            var prev = dp[0]
            dp[0] = i
            for (j in 1..b.length) {
                val temp = dp[j]
                val cost = if (a[i - 1] == b[j - 1]) 0 else 1
                dp[j] = minOf(dp[j] + 1, dp[j - 1] + 1, prev + cost)
                prev = temp
            }
        }
        return dp[b.length]
    }

    private fun readRoleMap(el: JsonElement?): Map<String, String> {
        if (el == null || !el.isJsonObject) return emptyMap()
        val out = mutableMapOf<String, String>()
        for ((k, v) in el.asJsonObject.entrySet()) {
            if (k in ROLES && v.isJsonPrimitive && v.asJsonPrimitive.isString) {
                val s = v.asString.trim()
                if (s.isNotEmpty()) out[k] = s
            }
        }
        return out
    }

    private fun readDoubleMap(el: JsonElement?): Map<String, Double> {
        if (el == null || !el.isJsonObject) return emptyMap()
        val out = mutableMapOf<String, Double>()
        for ((k, v) in el.asJsonObject.entrySet()) {
            if (v.isJsonPrimitive && v.asJsonPrimitive.isNumber) {
                out[k] = v.asDouble
            }
        }
        return out
    }
}
