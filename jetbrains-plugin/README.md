# d-Rift JetBrains IDE Plugin (`jetbrains-plugin/`)

Native **Kotlin / IntelliJ Platform** companion plugin for **d-Rift** (*Cloud9 × JetBrains: Sky's The Limit Hackathon 2026*), compatible with **PyCharm 2026.3, IntelliJ IDEA (2025.1+), and WebStorm**.

## Why an IDE Companion for Custom `.drift` DSL & `*.drift.json` Coach Packs?

Pro LoL head coaches plan visually in the **d-Rift Web Studio** (Studio Light / Broadcast Obsidian Dark) and export either a clean human-editable **`.drift` Series Plan DSL** or a full **`*.drift.json` Coach Pack** (`d_rift_coach_pack_v1`). Esports analysts and data engineers working inside **PyCharm / IntelliJ / WebStorm** can open either format directly in their IDE and get native static analysis backed by official GRID aggregate bundles (`web/public/data/` — `$0` runtime, zero network calls):

0. **Custom `.drift` Bo5 Hard Fearless Language Support (`com.drift.plugin.dsl`):**
   - Full native IntelliJ Platform custom language (`DriftLanguage`, `DriftFileType` with custom `.svg` icon, `DriftTokenTypes`, stateful `DriftLexer` handling multi-word team/champion names like `K'Sante`, `Jarvan IV`, `Nunu & Willump`, `DriftParserDefinition` + real `DriftParser` building `DriftFile → DriftMatchHeader / DriftGameLine → DriftRolePick` PSI trees).
   - Theme-adaptive `DriftSyntaxHighlighter` + `DriftColorSettingsPage`, navigable `DriftStructureViewFactory` (`Alt+7` Match → Game 1–5 → Role tree), 100% offline `DriftAnnotator` with single-slot & multi-slot `Alt+Enter` PSI rewrites (`DriftReplaceChampionIntention`), leaf-token `DriftLineMarkerProvider` gutter icons, and 173-champion Fearless-aware `DriftCompletionContributor` (`Ctrl+Space`).
   - Sample syntax:
     ```drift
     # d-Rift Bo5 Hard Fearless Series Plan
     match Cloud9 Kia vs LYON
     game 1: top K'Sante | jgl Jarvan IV | mid Orianna | bot Ezreal | sup Karma
     opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
     ```

1. **Live Hard Fearless, Ban-Risk & Comp-Health Inspection (`DRiftCoachPackInspection`):**
   - `DRIFT_FEARLESS_CONFLICT` (*Error*): Red squiggles on any cross-game or same-game Hard Fearless duplicate across Games 1–5 (both teams).
   - `DRIFT_UNKNOWN_CHAMPION` (*Error*): Catches typos with Levenshtein closest canonical champion suggestions (e.g., `Oriana` → `Orianna`).
   - `DRIFT_BAN_RISK` (*Warning*): Yellow squiggles when a planned pick faces `>= 14%` opponent Phase-1 ban rate or `>= 24%` opponent target-ban rate, reporting each rate separately.
   - `DRIFT_ROLE_MISMATCH` (*Warning*): Flags unproven off-role picks (`< 15%` pro role probability and `< 3` starter games).
   - `DRIFT_DAMAGE_IMBALANCE` (*Warning*): Flags Full-AD (`0 AP`, including 3-tank + 1-AD) or Full-AP (`0 AD`) 5-man drafts (with Enchanter `UTIL` supports excluded so Karma/Milio never mask Full-AD comps) and highlights enemy armor-stacking tanks.
   - `DRIFT_COMP_WEAKNESS` (*Warning*): Independently flags every structural hole — zero/tankless frontline (even vs low enemy engage), 0-carry 5-tank comps, low hard-engage, weak waveclear, and low tank-shred DPS into `>= 2` enemy tanks — guaranteeing tank-frontline quick-fixes (never recommending `frontline=0` enchanters).
   - `DRIFT_SYNERGY_MISMATCH` (*Warning*): Audits **Bot–Sup 2v2 synergy** (`Ziggs/AP Bot + Lulu/Milio/Braum`, `Kalista + Yuumi/Sona`, `Kai'Sa/Samira + 0-CC Enchanter`, `Hyper-carry + Pyke/Elise` into enemy dive) and **Team–Sup / Jungle–Team synergy** (`Sejuani < 2 melees`, `Nidalee 0 reliable lane CC`).
2. **15-Parameter Deterministic GRID-Backed `Alt+Enter` Safe Pivot, Cross-Role & Atomic 2–4 Slot Package PSI Quick-Fixes (`ReplaceChampionQuickFix`):**
   - One-keystroke PSI JSON rewrites scoring legal unburned pivots across **15 deterministic GRID-backed pro-LoL factors** (starter pool affinity with strict `0W-2L+` / `<36%` trap demotion, Tier-1 presence, Elo-deconfounded delta, 2v2 synergy/counter lifts, comp-hole repair, scaling, tank-shred vs enemy tanks — separate from the Web Studio's V4.6 FISTA Softmax + Stage-2 Residual GBDT next-action forecaster), PLUS **Cross-Role Damage Balancing Quick-Fixes** AND **Atomic 2–4 Slot Coordinated Multi-Lane Package Rewrites** (e.g., `MID→Yone · BOT→Ziggs · SUP→Poppy/Nautilus` in one `Alt+Enter` click)!
3. **Gutter Shield Icons (`DRiftCoachPackLineMarkerProvider`) & 173-Champion Fearless-Aware Autocomplete (`DRiftChampionCompletionContributor`):**
   - Left-gutter error/warning shield markers on every flagged Hard Fearless or ban-risk line (hover shows the exact issue + `#1 Alt+Enter` pivot; click focuses `d-Rift Scout`).
   - Pressing `Ctrl+Space` inside any `"top" | "jungle" | "mid" | "bot" | "support"` slot autocompletes from all **173 Patch 16.24.1 champions** offline — automatically **excluding champions already burned in earlier/other games** and ranking starter proven comfort + role-legal picks first!
4. **`d-Rift Scout` Tool Window (`DRiftScoutToolWindowFactory`):**
   - Compact right-side IDE panel showing the active Coach Pack's matchup Elo, active Head Coach, **2026 First Selection (RoFS)** 2-stage Minimax call, color-coded Fearless & Synergy diagnostics (`Game 1`–`Game 5`, avoiding `G2` team-tag ambiguity) with `#1 Alt+Enter` & Cross-Lane previews, **Cross-Role Comp Blueprints**, **Coordinated Multi-Lane Packages (2–4 Slots)**, **Per-Game Comp Profile (`Game 1–Game 5`)**, and **Opponent Role Pinch Cliff** (Games 1 → 5).

## Quick Verification (Tests & Build — JDK 21+ via Gradle 9.2.1)

```bash
cd jetbrains-plugin
# Compiles to JVM 21 bytecode via Kotlin toolchain (runs cleanly on JDK 21 and JDK 25 · Gradle 9.2.1 / IntelliJ Platform 2025.1+)
./gradlew test buildPlugin verifyPluginProjectConfiguration verifyPluginStructure --no-daemon
```

- **Installable Plugin Archive:** `jetbrains-plugin/build/distributions/d-rift-jetbrains-plugin-1.1.0.zip` (`1.18 MiB` · *Settings → Plugins → ⚙ → Install Plugin from Disk...*)
- **Instant Live Demo Files:** Open [`examples/c9-vs-lyon-bo5.drift`](../examples/c9-vs-lyon-bo5.drift) (custom `.drift` DSL) OR [`examples/c9-vs-lyon-bo5.drift.json`](../examples/c9-vs-lyon-bo5.drift.json) inside PyCharm / IntelliJ IDEA to see live red/yellow squiggles (`Orianna` Game 3 Hard Fearless conflict + `Nocturne` Game 2 high ban risk), Structure View (`Alt+7`), leaf-token value-only Gutter Shield icons, `Ctrl+Space` Fearless autocomplete (including `K'Sante`, `Lee Sin`, `Dr. Mundo`, `Nunu & Willump`), and ranked Top-3 `Alt+Enter` quick-fixes immediately.
- **100% Standalone Offline Bundle:** Bundles `draft_model.json` (`173` DataDragon `16.24.1` champions), `teams_index.json`, all **44 official GRID team dossiers (`teams/*.json`)**, and `NOTICE.md` directly inside the plugin JAR (`drift-data/`) as a classpath fallback — so installing the `.zip` into any clean PyCharm / IntelliJ / WebStorm outside the `d-rift` workspace runs full Hard Fearless linting, Elo, Head Coach, 2026 RoFS Minimax, Role Pinch Cliffs, starter pools, target-ban risk, and pocket-pick exemptions 100% offline (`$0` runtime).
- **Automated Tests (`47/47` Kotlin):** `28` JUnit 5 (`DRiftCoachPackAnalyzerTest`, incl. `0W-2L+` losing-trap demotion parity, 5-man `engageSum <= 4` parity with Web/MCP + standalone `dataDir == null` bundled offline teams/RoFS/Pinch) + `7` IntelliJ Platform JSON PSI/QuickFix/Gutter/Completion tests (`DRiftCoachPackInspectionTest`, incl. special-char insertion, key guard, malformed-JSON fallback & value-only gutter target) + `12` IntelliJ Platform custom `.drift` DSL `BasePlatformTestCase` tests (`DriftDslLanguageTest`: `DumbAware` Lexer incl. `jg` alias, error-reporting PSI Parser, SyntaxHighlighter/ColorSettingsPage, StructureView, Offline Annotator + structural diagnostics + single-slot & multi-slot `Alt+Enter` PSI rewrites, leaf-token Gutter LineMarkers, Fearless-aware special-char & mid-token / team-header autocomplete, and `examples/c9-vs-lyon-bo5.drift` analysis) run locally and in GitHub Actions CI.
