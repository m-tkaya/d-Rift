# DraftEdge — AI-Powered & JetBrains Engineering Workflow Showcase

> **Submission Track:** Category 2 (League of Legends: Macro Scouting & Draft Management System) + **Bonus Prize: Best AI-Powered Workflow Story**

---

## 1. Spec-Driven AI Engineering with Adversarial Self-Audits & Hard Gates

Instead of prompting AI agents ad-hoc and accepting plausible-looking outputs, **DraftEdge** was built through an explicit **Spec → Build → Adversarial Audit → Verify** loop tailored for **JetBrains PyCharm, WebStorm, JetBrains Air, and Junie**:

1. **Agent Constitution (`AGENTS.md`):** Locks non-negotiable red lines — zero raw GRID files in Git (`COMP-01`), Riot Legal Jibber Jabber attribution (`COMP-04`), Riot LAN stage competitive-integrity adherence (`COMP-05`), zero paid runtime dependencies (`COMP-08`), and an anti-AI-slop `Operate` UI floor.
2. **Traceable Requirements (`docs/REQUIREMENTS.md`):** Formally tracks `COMP-01..08`, `FR-01..14`, and `NFR-01..05` so no coding agent can silently relax statistical thresholds, weaken test assertions, or stub real telemetry.
3. **Executable Compliance Gatekeeper (`scripts/verify_compliance.py`):** Runs after every milestone to scan Git tracking and the filesystem for forbidden `.zst`/`.jsonl`/`.parquet`/CSV files, validate every split aggregate JSON in `web/public/data/`, verify legal disclaimers, check `.idea/` JetBrains configurations, and execute both `pytest` (`etl/`) and `vitest` (`web/`).

---

## 2. Four Real-Data Discoveries & Adversarial Audit Fixes

### Discovery A — 2026 Season 16 Rule Shifts Directly Verified in Raw GRID Feeds
Running Python diagnostic probes inside PyCharm against all **745 `.jsonl.zst` series (1,697 finished games)** revealed two major 2026 Season 16 game-rule shifts that generic 2024–2025 LoL tooling gets wrong:
- **2026 First Selection Decoupling:** Across **444 official 2026 games**, **53.8% featured Red Map Side taking First Pick** (`Red + FP`, e.g., Series `3000378`: LYON Blue vs. Cloud9 Kia Red FP1). Crucially, empirical 2026 win rates show **Blue Map Geometry (`54.7%` vs `45.3%`, `+9.5 pp`)** outstrips **1st-Pick Order (`51.4%` vs `48.6%`, `+2.7 pp`)**.
- **2026 Season 16 Objective Timers & Role Quests:** Median First Blood shifted from `3:36` (2025) to **`2:27` (2026)**, first jungle camp from `1:45` to **`1:11`** (`0:55` spawn), first Scuttle to **`3:04`** (`2:55` spawn), first Voidgrubs from `6:10` to **`8:15`** (single `8:00` spawn), and Baron to **`21:39`** (`20:00` spawn). Furthermore, 2026 full-state inventories contain explicit **`Top/Jungle/Mid/Bot Lane Quest Reward`** items — giving us near-100% deterministic role inference even during early lane swaps.

### Discovery B — Catching & Fixing 12 Statistical Defects via Adversarial Code Audit
Before declaring V1 complete, we ran a read-only staff-engineer audit (`code-quality-auditor`) across every Python and TypeScript file and caught subtle defects that would have undermined coaching trust:
1. **Symmetrizing Draft Win-Impact (`P(A)+P(B) === 100.0%`):** In V1, `team1_id` seed order induced a non-zero logistic intercept (`+0.1881`), making `P(A)+P(B) = 109.4%`. In V2, training on symmetrized `(X, y) ∪ (-X, 1-y)` with `intercept = 0.0` identically and ZERO hardcoded positive weight floors achieved **`MaxSymErr = 0.0`** and lowered 2026 holdout LogLoss to **`0.6472`** — beating both `Map-Side Only (0.6906)` and `Elo + Side/Order (0.6569)`.
2. **Backtest = Live Model Parity (`52.01%` 2026 Holdout Top-5):** V2 exports exact `policy_weights`, recency-weighted `team_habits`, `counter_responses`, `empirical_setup_ban_tells`, and `lane_counters` (with real `GD@14`) into `draft_model.json` so TypeScript executes the exact policy backtested on **8,880 real 2026 draft actions (`52.01%` Top-5, 95% CI `[50.96%, 53.04%]` vs `38.93%` Patch-Meta baseline, `+13.08 pp`)**.
3. **Eliminating Pooling, Denominator & Telemetry Traps:** Fixed negative-z Phase-1 tells (true single-team denominator + positive-only `z >= +1.25`), strictly separated 2026 active rosters from departed 2025 players (`former_players`), deduplicated elemental dragon vs. generic `slayDragon` events, switched turret plates to team-level `team-completed-destroyTurretPlate*` outer plates, captured `100%` of First Turrets via both team and player tower events, added FP1 self-ban protection, and split monolithic `4.11 MB` JSON into lean lazy-loaded per-team JSONs (`teams_index.json` `38.7 KB`) with deduplicated `game_log` clickable Evidence Receipts.

---

## 3. JetBrains Tooling Integration Map

| JetBrains Tool | Role in DraftEdge V2 | Concrete Artifacts |
|---|---|---|
| **PyCharm** | Python 3.15 streaming `.jsonl.zst` ETL, 2026 Role-Quest 120-permutation solver, symmetrized L2 Newton-IRLS regression, causal backtest, and `pytest` suite (`12/12` passing) | `.idea/runConfigurations/DraftEdge_Build_ETL.xml`, `etl/src/draftedge_etl/`, `etl/tests/test_etl_and_models.py` |
| **WebStorm** | Next.js 15 + TypeScript strict `<5ms` Backtest-Parity draft engine, Bo5 Series Planner & Fearless Linter, Recharts/SVG Telestrator, and `vitest` suite (`7/7` passing) | `.idea/runConfigurations/DraftEdge_Web_Dev.xml`, `.idea/runConfigurations/DraftEdge_Web_Tests.xml`, `web/src/lib/draft-engine.ts` |
| **Junie & JetBrains Air** | Spec-guided execution governed by `AGENTS.md` & `docs/REQUIREMENTS.md`, adversarial statistical auditing, and automated compliance verification | `.idea/runConfigurations/DraftEdge_Compliance_Gate.xml`, `AGENTS.md`, `docs/REQUIREMENTS.md`, `scripts/verify_compliance.py` |
