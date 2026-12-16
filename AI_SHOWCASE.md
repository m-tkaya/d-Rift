# DraftEdge — AI-Powered & JetBrains Engineering Workflow Showcase

> **Submission Track:** Category 2 (League of Legends: Macro Scouting & Draft Management System) + **Bonus Prize: Best AI-Powered Workflow Story**

---

## 1. Spec-Driven AI Engineering with Automated Hard Gates

Rather than prompting AI coding agents ad-hoc and hoping constraints hold across sessions, **DraftEdge** was engineered around a strict three-layer contract designed specifically for **JetBrains PyCharm, WebStorm, JetBrains Air, and Junie**:

1. **Agent Constitution (`AGENTS.md`):** Defines non-negotiable red lines — zero raw GRID files in Git (`COMP-01`), full Riot Legal Jibber Jabber compliance (`COMP-04`), Riot LAN stage competitive-integrity adherence (`COMP-05`), zero paid runtime dependencies (`COMP-08`), and an anti-AI-slop `Operate` UI standard.
2. **Traceable Requirements (`docs/REQUIREMENTS.md`):** Locks `COMP-01..08`, `FR-01..14`, and `NFR-01..05` so no coding agent can silently relax statistical thresholds, weaken test assertions, or stub real data.
3. **Executable Compliance Gatekeeper (`scripts/verify_compliance.py`):** Runs automatically after every milestone to scan Git tracking and the filesystem for forbidden `.zst`/`.jsonl`/`.parquet`/CSV extracts, validate JSON aggregate payloads, verify legal disclaimers, and execute both `pytest` (`etl/`) and `vitest` (`web/`).

---

## 2. Key Technical Challenges Solved Through Our Workflow

### Challenge A — Uncovering & Modeling Riot's 2026 "First Selection" Rule
During automated inspection of official GRID `.jsonl.zst` feeds (such as **Series `3000378`: LYON vs. Cloud9 Kia, 2026 LCS Split 3 Playoffs**), our verification script cross-checked `0:00–0:50` fountain item-purchase coordinates against `draftActions[0].drafter`:
- **Finding:** LYON spawned at Blue fountain `(298, 675)` while Cloud9 Kia spawned at Red fountain `(14055, 14493)` — yet **Cloud9 Kia banned first and first-picked Ezreal**. Across all 444 valid 2026 pro games in the dataset, **53.8% of games (and 68% of LCS 2026 games) featured Red Map Side taking First Pick** under Riot's 2026 **First Selection** rule (which decoupled Map Side from Draft Order).
- **Engineering Outcome:** Instead of mistakenly flipping side labels, we modeled `mapSide` (`blue`/`red`) and `pickOrder` (`first`/`second`) as orthogonal variables across both Python ETL and the TypeScript 20-turn draft engine, and added a post-game **2026 First Selection Advisor**.

### Challenge B — Lane-Swap-Resistant Role Inference & Coaching Regime Splits
`meta/rosters.csv` does not label player positions and orders players arbitrarily, while 2025–2026 pro games frequently feature early Top/Bot lane swaps and mid-season roster/coaching changes (e.g., Cloud9 Kia's Split 3 coaching transition to *IWillDominate, Veigar v2, and YamatoCannon*, and roster rotations such as `Loki ↔ APA`, `Tactical ↔ Zven`, and LYON's `Dhokla ↔ Castle`).
- **Engineering Outcome:** Using PyCharm + `pytest`, we built a two-pass 120-permutation solver combining jungle camp kills, `8:00` gold rank, duo co-occupancy (`1:30–6:00` pairwise proximity, keeping ADC+Support paired even when swapped to Top lane!), anti-diagonal mirrored lane occupancy, and career-role consensus across all 282 pro players, paired with split-aware **6-Dimension Coach Draft DNA** profiling.

### Challenge C — Proving Predictive Value Without Future Data Leakage
Single-game win/loss in pro League of Legends is heavily confounded by team strength, and naive historical win rates overfit 2–3 game samples.
- **Engineering Outcome:**
  1. **Zero-Leakage Rolling-Origin Backtest (`FR-09`):** Every one of the **8,859 draft actions across 444 holdout games in 2026** was scored strictly chronologically using only matches played prior to that game's timestamp — enforced by `test_zero_future_leakage_in_online_predictor` (which mutates future games and asserts bit-for-bit identical predictions at `1e-12` tolerance).
  2. **Measured Gain:** Adding Coach Draft DNA, intra-team 2v2 co-pick synergy lift, counter-response habits, hot-streak form, and Phase-2 open-role pinching lifted **2026 Holdout Top-5 Next-Action Hit Rate to `48.1%` (95% CI `47.0%–49.1%`)**, beating the trailing Patch-Meta baseline (`36.8%`) by **+11.3 percentage points** (`47.9%` on Fearless Games 3–5).
  3. **Elo-Deconfounded Draft Edge:** Pre-game chronological Team Elo (`K=24`) is separated from the 5 transparent Draft Edge components (`Comfort/Form`, `2v2 Synergy`, `Lane Counter`, `Comp Structure`, `Fearless Pool Health`) so team strength never masquerades as champion strength.

---

## 3. JetBrains Tooling Integration Map

| JetBrains Tool | Role in DraftEdge | Concrete Artifacts |
|---|---|---|
| **PyCharm** | Python 3.15 streaming `.jsonl.zst` ETL (`etl/`), 120-permutation role solver, L2 Newton-IRLS logistic calibration, and `pytest` test runner | `etl/pyproject.toml`, `etl/src/draftedge_etl/`, `etl/tests/test_etl_and_models.py` |
| **WebStorm** | Next.js 15 + TypeScript strict client-side `<5ms` tactical engine, `vitest` suite, SVG Summoner's Rift schematic, and `@media print` A4 Stage Sheet | `web/src/lib/draft-engine.ts`, `web/src/lib/draft-engine.test.ts`, `web/src/components/` |
| **Junie & JetBrains Air** | Spec-guided task execution governed by `AGENTS.md` & `docs/REQUIREMENTS.md`, regression test verification, and compliance auditing | `.idea/`, `AGENTS.md`, `docs/REQUIREMENTS.md`, `scripts/verify_compliance.py` |
