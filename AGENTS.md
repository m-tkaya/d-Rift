# DraftEdge — Agent Constitution & Non-Negotiable Rules

This repository is built for the **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends + Bonus: Best AI-Powered Workflow Story)**.
Every AI coding agent (Antigravity, JetBrains Junie, JetBrains Air, or any subagent) MUST read this file before making any edit.

## 1. Non-Negotiable Compliance Red Lines (Instant Disqualification If Broken)
1. **ZERO Raw GRID Data in Repo:** NEVER copy, generate, stage, or commit any raw or decompressed GRID files (`.zst`, `.jsonl`, `.parquet`, `.sqlite`, `.sqlite3`, `.duckdb`, or copies of `meta/*.csv`) inside this repository.
   - The official starter dataset MUST live **outside** this repo at `../stl-hackathon-2026-grid-starter` (or `STL_DATA_DIR` env var).
   - Only reproducible ETL code (`etl/`) and **aggregated statistical outputs** (`web/public/data/*.json`) are permitted inside this repo.
2. **Riot Games Competitive Integrity Compliance:** This platform is for **Pre-Match Prep, Mock Drafts, Between-Game Locker Room Calibration, and Printable Stage Binders**. NEVER add LCU client hooks, memory readers, or live screen-OCR cheats that violate Riot esports LAN stage rules.
3. **Open-Source License & Attribution:** Maintain `LICENSE` (MIT) at repo root. Keep the attribution notice (*"Match data derived from GRID esports feeds. Not endorsed by Riot Games."*) visible in both `README.md` and the web application footer.
4. **English Default Submission:** Default UI locale MUST always be `en` (English). All documentation, README, commit messages, and demo materials MUST be in English. Additional locales (`ko`, `zh`, `es`, `tr`) are optional user-selectable translations backed by complete i18n dictionaries.
5. **Zero Paid Runtime Dependencies:** The deployed web app MUST run with **$0 runtime cost** (no paid LLM API calls required for live recommendations, win-rate calculation, or scouting).
6. **JetBrains Tooling Evidence:** Preserve `.idea/` (excluding local user-specific `workspace.xml` / sensitive caches) and `.junie/` / `.air/` artifacts where applicable, and keep `AI_SHOWCASE.md` accurate to real tooling usage.

## 2. Anti-Drift & Requirement Protection Rules (Strict)
1. **Immutable Requirements:** `docs/REQUIREMENTS.md` is the single source of truth for all Functional (`FR-*`), Non-Functional (`NFR-*`), and Compliance (`COMP-*`) requirements.
2. **No Silent Weakening:** An agent MUST NEVER delete, relax, comment out, mark `skip`/`xfail`, or weaken any requirement in `docs/REQUIREMENTS.md`, any test assertion, or any check in `scripts/verify_compliance.py` without the human user's **explicit written approval**.
3. **No Fabricated Pro Data:** NEVER hardcode fake win-rates, invented team stats, or mock random numbers where real GRID aggregated metrics belong. Every displayed metric MUST trace back to `etl/` outputs with sample sizes (`n`) and Empirical Bayes smoothing where small samples exist.
4. **Verification Gate Before Done:** Before claiming any milestone or feature complete, run:
   ```powershell
   python scripts/verify_compliance.py
   ```
   and confirm **0 failures**.

## 3. Architecture & Engineering Boundaries
- **ETL & Analytics (`etl/`):** Python 3.12+ (developed in PyCharm). Cleanly separates:
  - GRID feed ingestion (filtering `session_valid == true`, resolving series `2885343` dual session, processing `!` rollback events in `sequenceNumber` order, joining on stable string IDs `team_id` / `player_id` / `character_id`).
  - Macro & `{x, y}` 24×24 tactical telemetry extraction.
  - Tournament-aware adaptive calibration (Historical Prior + Active Tournament 3× weighting + Drift detection).
  - Meta vs. Roster Flex matrix & explainable additive win-rate model.
  - "How to Win" conditional drop-off miner & Fearless Chokepoint calculator.
- **Web App (`web/`):** Next.js (App Router) + TypeScript + Tailwind CSS (developed in WebStorm).
  - Two cleanly separated workflows: **Prep Mode** (Scouting, How-to-Win, Rift Map, Chokepoint, Calibration) and **Draft & Scenario Cockpit** (Bo5 Fearless simulator, 2-second keyboard auto-advance input, Ban Intent, Constraint-Propagated Flex Resolver, Mid-Jungle Prio & Bot 2v2, 6-Axis Comp Radar, Role Pinching, Champion Burning, `Meta ↔ Comfort` slider, Undo & Plan A/B branching, Real GRID Series Loader, and 1-page `@media print` **Stage Binder Export**).
  - Load champion icons from Riot Data Dragon CDN (no bundled copyrighted Riot assets).
- **UI Verification:** Verify rendered Desktop (`1440px`), Mobile (`390px`), and Print Stage Binder layouts via browser inspection before sign-off.
