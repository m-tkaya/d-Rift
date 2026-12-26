# d-Rift JetBrains IDE Plugin (`jetbrains-plugin/`)

Native **Kotlin / IntelliJ Platform** companion plugin for **d-Rift** (*Cloud9 × JetBrains: Sky's The Limit Hackathon 2026*), compatible with **PyCharm 2026.3, IntelliJ IDEA (2025.1+), and WebStorm**.

## Why an IDE Companion for `*.drift.json` Coach Packs?

Pro LoL head coaches plan visually in the **d-Rift Web Studio** (Studio Light / Broadcast Obsidian Dark) and export a **`*.drift.json` Coach Pack** (`d_rift_coach_pack_v1`). Esports analysts and data engineers working inside **PyCharm / IntelliJ / WebStorm** can open that exact Coach Pack directly in their IDE and get native static analysis backed by official GRID aggregate bundles (`web/public/data/` — `$0` runtime, zero network calls):

1. **Live Hard Fearless, Ban-Risk & Comp-Health Inspection (`DRiftCoachPackInspection`):**
   - `DRIFT_FEARLESS_CONFLICT` (*Error*): Red squiggles on any cross-game or same-game Hard Fearless duplicate across Games 1–5 (both teams).
   - `DRIFT_UNKNOWN_CHAMPION` (*Error*): Catches typos with Levenshtein closest canonical champion suggestions (e.g., `Oriana` → `Orianna`).
   - `DRIFT_BAN_RISK` (*Warning*): Yellow squiggles when a planned pick faces `>= 14%` opponent Phase-1 ban rate or `>= 24%` opponent target-ban rate, reporting each rate separately.
   - `DRIFT_ROLE_MISMATCH` (*Warning*): Flags unproven off-role picks (`< 15%` pro role probability and `< 3` starter games).
   - `DRIFT_DAMAGE_IMBALANCE` (*Warning*): Flags Full-AD (`0 AP`, including 3-tank + 1-AD) or Full-AP (`0 AD`) 5-man drafts (with Enchanter `UTIL` supports excluded so Karma/Milio never mask Full-AD comps) and highlights enemy armor-stacking tanks.
   - `DRIFT_COMP_WEAKNESS` (*Warning*): Independently flags every structural hole — zero/tankless frontline (even vs low enemy engage), 0-carry 5-tank comps, low hard-engage, weak waveclear, and low tank-shred DPS into `>= 2` enemy tanks — guaranteeing tank-frontline quick-fixes (never recommending `frontline=0` enchanters).
   - `DRIFT_SYNERGY_MISMATCH` (*Warning*): Audits **Bot–Sup 2v2 synergy** (`Ziggs/AP Bot + Lulu/Milio/Braum`, `Kalista + Yuumi/Sona`, `Kai'Sa/Samira + 0-CC Enchanter`, `Hyper-carry + Pyke/Elise` into enemy dive) and **Team–Sup / Jungle–Team synergy** (`Sejuani < 2 melees`, `Nidalee 0 reliable lane CC`).
2. **15-Parameter Ranked Top-3 `Alt+Enter` Safe Pivot, Cross-Role & Atomic 2–4 Slot Package PSI Quick-Fixes (`ReplaceChampionQuickFix`):**
   - One-keystroke PSI JSON rewrites scoring legal unburned pivots across **15 pro-LoL parameters** (including calibrated pro scaling, tank-shred vs enemy tanks, and active Tier-1 presence), PLUS **Cross-Role Damage Balancing Quick-Fixes** AND **Atomic 2–4 Slot Coordinated Multi-Lane Package Rewrites** (e.g., `MID→Yone · BOT→Ziggs · SUP→Poppy/Nautilus` in one `Alt+Enter` click)!
3. **`d-Rift Scout` Tool Window (`DRiftScoutToolWindowFactory`):**
   - Compact right-side IDE panel showing the active Coach Pack's matchup Elo, active Head Coach, **2026 First Selection (RoFS)** single-axis denial call, color-coded Fearless & Synergy diagnostics (`Game 1`–`Game 5`, avoiding `G2` team-tag ambiguity) with `#1 Alt+Enter` & Cross-Lane previews, **Cross-Role Comp Blueprints**, **Coordinated Multi-Lane Packages (2–4 Slots)**, **Per-Game Comp Profile (`Game 1–Game 5`)**, and **Opponent Role Pinch Cliff** (Games 1 → 5).

## Quick Verification (Tests & Build — Requires JDK 21)

```bash
cd jetbrains-plugin
# Ensure JAVA_HOME points to JDK 21 (Gradle 8.14.3 / IntelliJ Platform 2025.1+)
./gradlew test buildPlugin --no-daemon
```

- **Installable Plugin Archive:** `jetbrains-plugin/build/distributions/d-rift-jetbrains-plugin-1.1.0.zip` (*Settings → Plugins → ⚙ → Install Plugin from Disk...*)
- **Instant Live Demo File:** Open [`examples/c9-vs-lyon-bo5.drift.json`](../examples/c9-vs-lyon-bo5.drift.json) inside PyCharm / IntelliJ IDEA to see live red/yellow squiggles (`Orianna` Game 3 Hard Fearless conflict + `Nocturne` Game 2 high ban risk) and test ranked Top-3 `Alt+Enter` quick-fixes (`Anivia` / `Aurora` / `Ziggs`) immediately.
- **Automated Tests:** `22/22` JUnit 5 tests (`DRiftCoachPackAnalyzerTest`) covering all `173` Patch `16.24.1` champions, calibrated pro scaling, Bot–Sup/Team–Sup & 5v5 teamfight/economy checks, `24/24` TS===Kotlin set parity, Web-identical 2-stage 2026 RoFS Minimax, mtime JSON caching, and self-validating atomic 2–4 slot `Alt+Enter` packages run locally and in GitHub Actions CI.
