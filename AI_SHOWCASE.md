# DraftEdge V3 — AI-Powered & JetBrains Engineering Workflow Showcase

> **Submission Track:** Category 2 (League of Legends: Macro Scouting & Draft Management System) + **Bonus Prize: Best AI-Powered Workflow Story**

---

## 1. Spec-Driven AI Engineering with Adversarial Forensic Audits & Hard Gates

Instead of prompting AI agents ad-hoc and accepting plausible-looking outputs, **DraftEdge V3** was built through a repeatable **Spec → Build → Brutal Read-Only Forensic Audit → Fix → Verify** workflow designed for **JetBrains PyCharm, WebStorm, and Junie**:

1. **Agent Constitution (`AGENTS.md` + `.junie/guidelines.md`):** Locks non-negotiable red lines — zero raw GRID files in Git (`COMP-01`), Riot Legal Jibber Jabber attribution (`COMP-04`), Riot LAN stage competitive-integrity adherence (`COMP-05`), zero paid runtime dependencies (`COMP-08`), strict `< 4.0 MB` data budget (`NFR-02`), and zero future leakage.
2. **Traceable Requirements (`docs/REQUIREMENTS.md`):** Formally tracks `COMP-01..08`, `FR-01..14`, and `NFR-01..05` so no agent can silently relax statistical thresholds, weaken test assertions, or stub telemetry.
3. **Executable Compliance Gatekeeper (`scripts/verify_compliance.py`):** Runs after every milestone to enforce zero forbidden raw GRID files, `< 4.0 MB` `NFR-02`, non-negative symmetric `logistic_weights`, Riot/GRID legal disclaimers, `.idea/` + `.junie/` JetBrains config, and both `pytest` (`13/13`) and `vitest` (`9/9`).

---

## 2. How Our Adversarial Forensic Audit Caught & Fixed 9 Dealbreaker Bugs (V2 → V3)

After shipping V2.1, we ran a read-only staff-engineer audit (`code-quality-auditor`) plus raw `.jsonl.zst` telemetry verification probes across all **745 GRID series (1,697 finished games)**. Every single one of the 9 P0 bugs below would have fooled a superficial review — and every single one is now permanently guarded by automated regression tests:

| # | Forensic Defect Discovered in Raw GRID / Model | V2.1 Before | **DraftEdge V3 After (Verified by Tests)** |
|---|---|---|---|
| **1** | **PvE `damagePercentage` Masquerading as Champion DMG%** (GRID `damageDealtTargets` is `[]`; `damagePerMinute` includes minions & jungle camps — `Jungle` had `37%` vs `Mid 22%`!) | Displayed bogus `DMG%` on Player Lab radar & tables | **Purged completely**; replaced with genuine GRID telemetry: **`Control Wards/g`**, **`Wards Cleared/m`**, **`Oracle Lens Swap`**, and **`Solo Kills / Deaths`** |
| **2** | **`GD@14` Window-Overwrite Timing Bug** (`810..870s` matched multiple checkpoints; last frame overwrote closest `840s`, plus `player-!purchased-item` rollback wasn't undone) | Unsynchronized ~14:25 snapshots (`±25s` drift) | **Atomic synchronized closest-frame snapshot** (`median GD@14 clock delta: ±0s` across 1,697 games!) + exact `!purchased-item` rollback (`FR-01`) |
| **3** | **Inverted Negative Logistic Weights** (`first_pick_order = -0.175`, `lane_gd14 = -0.056`, `lane_counter = -0.068` due to unstandardized collinearity — Red+FP dropped win prob!) | Uncalibrated negative weights + heuristic TS `metaEdge` patch | **Pure-NumPy FISTA Non-Negative Standardized Symmetric L2 Logistic Regression**: `all(w >= 0)`, `MaxSymErr = 0.0`, **`map_side_blue (+0.1003) > first_pick_order (+0.0286)`**, **`comfort_form (+0.2962)`**, **`lane_counter (+0.1422)`**, **`lane_gd14 (+0.0179)`**, 2026 Holdout **`LogLoss = 0.6484`** |
| **4** | **Python Backtest vs TypeScript Live Drift** (TS rebuilt unweighted affinity from top-14 pools instead of exact 72-day decay & missed `setup_lifts` / full-pool softmax) | Unverified live vs backtest drift | **Bit-for-Bit Python===TS Golden Parity**: `validation_report.json` exports 3 golden slots (`Ban P1`, `FP1`, `Phase-2 Pinch`); Vitest asserts **24/24 exact rank match** & **`max prob diff <= 0.00015`** |
| **5** | **Team-Bias Hijacking of Active Patch Meta** (latest 3 patches had heavy C9/LYON playoffs + LCS Promotion, making `Ziggs`/`Cassiopeia` look like #1 global meta!) | `Ziggs` & `Cassiopeia` polluted global meta; Tier-2 `Maryville` reached Elo `1567` | **Team-capped (`<= 15%/team`) Tier-1 2026 Active Meta (`n=140`)**: `Orianna 81.4%`, `Varus 71.5%`, `Jarvan IV 65.1%`, `Nocturne 64.1%`, `Bard 57.2%`; Tier-2 Elo init `1380` keeps `Maryville (1419)` below Tier-1 franchises |
| **6** | **G2 Alias Split (`LECTest1` id `123346`) & Starter Mis-Attribution (`Tactical Ziggs 31/78`)** | `BrokenBlade` split from `LECTest1`; C9's `Ziggs` bans from `APA`'s Split 1–2 attributed to `Tactical` | Canonical alias merger (`LECTest1 → BrokenBlade`, zero `LECTest1` left); `protect_our_picks` strictly counts games where that exact starter played (**C9 top protections: `Bard/Vulcan`, `Nocturne/Blaber`, `Ezreal/Tactical`, `Akali/Loki`**); departed Split 1–2 starters (`APA`, `Zven`) archived to `former_players` |
| **7** | **Unused GRID Goldmines (2D Jungle Pathing, Warding, Baron Power Play, Closeout/Comeback, Kill-Assist Synergy)** | Hardcoded fake Bezier gank curve; no warding/Baron/synergy network | Real **5-waypoint 2D jungle pathing polylines (`0:55–3:30`)** on Summoner's Rift Telestrator, **Warding & Vision Control**, **Baron Power Play + Major Lead Closeout% / Deficit Comeback%**, **2-Player Kill-Assist Synergy Network** (`killAssistsReceivedFromPlayer`), **Direct H2H Matchup History**, and **Fearless G1–2 vs G3–5 Shift** |
| **8** | **Zero-Leakage Causal Role/Coach Priors & Two-Window Evaluation** | End-of-season career role priors leaked slightly; single 2026 window | 100% causal online role inference & Coach DNA; verified on **both 2025-H2 Validation (`55.09%` Top-5)** AND **2026 Out-of-Sample Holdout (`51.98%` Top-5 vs `38.37%` Patch-Meta, `+13.61 pp`)** |
| **9** | **Bundle Size & Dead UI Bloat (`NFR-02`)** | `6.92 MB` initial V3 data; dead `LPL`/`International` filters; unused `motion`/`clsx` packages; fake looping 30s clock | Lean split-JSON bundle **`3.93 MB` (`< 4.0 MB` `NFR-02` enforced in pytest & compliance gate!)**; dead filters & unused deps removed; real stop-at-`0s` clock + `Ctrl+Z` undo + single-slot clear + **20-Turn Pro Replay Scrubber** + **Counter & 2v2 Matrix** |

---

## 3. JetBrains Tooling Integration Map

| JetBrains Tool | Role in DraftEdge V3 | Concrete Repository Artifacts |
|---|---|---|
| **PyCharm** | Python 3.15 streaming `.jsonl.zst` ETL, atomic `±0s` telemetry sync, causal Role-Quest solver, FISTA non-negative symmetric regression, 2025-H2 + 2026 walk-forward backtest, and `pytest` (`13/13`) | `.idea/modules.xml`, `.idea/draftedge.iml`, `.idea/runConfigurations/DraftEdge_Build_ETL.xml`, `etl/src/draftedge_etl/`, `etl/tests/test_etl_and_models.py` |
| **WebStorm** | Next.js 15 + TypeScript `<5ms` Python===TS parity draft engine, 20-Turn Replay Scrubber, Bo5 Series Blueprint + Meta Cliff, Counter & 2v2 Matrix, 2D Jungle Pathing Telestrator, and `vitest` (`9/9`) | `.idea/runConfigurations/DraftEdge_Web_Dev.xml`, `.idea/runConfigurations/DraftEdge_Web_Tests.xml`, `web/src/lib/draft-engine.ts`, `web/src/lib/draft-engine.test.ts` |
| **Junie** | Spec-guided execution governed by `.junie/guidelines.md`, `AGENTS.md`, and `docs/REQUIREMENTS.md`, paired with automated compliance verification | `.junie/guidelines.md`, `.idea/runConfigurations/DraftEdge_Compliance_Gate.xml`, `AGENTS.md`, `scripts/verify_compliance.py` |
