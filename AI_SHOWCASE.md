# d-Rift — Honest AI-Powered Engineering & Tooling Story

> **Submission Track:** Category 2 (League of Legends: Macro Scouting & Draft Management System) + **Bonus Prize: Best AI-Powered Workflow Story (\$1,000)**  
> **Core Thesis:** Passing CI does not guarantee a trustworthy esports product. Every major leap in d-Rift — from V1 to V6 (*Prep → Series Plan → Live Draft + Proof*) — came from pairing **spec-driven AI execution** with **adversarial read-only audits, synthetic stress tests, multi-model self-critique, and executable compliance gates** — and being radically transparent about what each tool actually did and where our own models succeeded or hit limits.

---

## 1. Honest Tool Attribution — What Each Tool Actually Did

We do not inflate or fabricate tool usage. Here is the exact, verifiable division of engineering work on d-Rift:

| Tool | What It Actually Did in This Project | Verifiable Artifacts in Repo |
|---|---|---|
| **JetBrains PyCharm 2026.3 + JetBrains Air (`Agent Sessions`) + JetBrains AI** | Real feature implementation, responsive layout hardening, static symbol cleanup, whole-project IDE code inspections (**0 JS/TS errors, 0 Python errors**), Qodana static analysis over `etl/`, one-click execution of all 6 `.idea/runConfigurations`, and live **JetBrains Air MCP integration** calling our read-only `d-rift-scouting` MCP server (`scout_matchup` + `get_validation_proof`) inside PyCharm. Specifically shipped the bilingual Game 4 Fearless Pool targeted-ban coach directive (`formatRolePinchDirective` + 4 new Vitest tests in `pro-coach.test.ts`), compacted `OpponentLockInCard.tsx` with `1272px`/`390px` overflow guards, cleaned unused imports across web components, and verified live IDE scouting via `AI → Air → MCP Servers`. | [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md), [`docs/jetbrains/01-pycharm-air-opponent-card.jpg`](docs/jetbrains/01-pycharm-air-opponent-card.jpg), [`docs/jetbrains/02-pycharm-inspections.png`](docs/jetbrains/02-pycharm-inspections.png), [`docs/jetbrains/03-pycharm-compliance-pass.jpg`](docs/jetbrains/03-pycharm-compliance-pass.jpg), [`docs/jetbrains/04-pycharm-air-mcp-scouting.jpg`](docs/jetbrains/04-pycharm-air-mcp-scouting.jpg), `.idea/runConfigurations/*.xml`, `.junie/guidelines.md`, `scripts/drift_mcp.py`, `qodana.yaml`, `.github/workflows/ci.yml` |
| **Google Antigravity (Multi-Agent IDE & Subagents)** | Co-development environment for core Python GRID ETL (`etl/`), FISTA non-negative logistic regression & walk-forward backtests, Next.js 15 + TypeScript coaching web application (`web/`), Phase 2 AI calibration & opponent pick/flex engine, read-only staff-engineer audits, and live Chromium browser QA (`1440×900`, `1272×800`, `390×844`). | Full git history, `etl/`, `web/`, `docs/JUDGING_MAP.md` |

---

## 2. Engineering Constitution & Anti-Drift Guardrails

AI coding agents easily fall into three traps on complex sports-data projects: silently relaxing statistical rigor to make tests pass, letting documentation drift from model artifacts, or hiding weak model baselines behind flashy UI. We prevented all three with an enforceable four-layer architecture:

1. **Non-Negotiable Constitution ([AGENTS.md](AGENTS.md) & [.junie/guidelines.md](.junie/guidelines.md)):** Locks all hackathon red lines — zero raw GRID feeds or corpus mirrors in Git (`COMP-01`), verbatim Riot Legal Jibber Jabber attribution (`COMP-04`), Riot LAN stage integrity via printable `@media print` sheet instead of LCU hooks (`COMP-05`), \$0 runtime with zero mandatory external LLM keys (`COMP-08`), strict `< 4.00 MB` split-JSON data budget (`NFR-02`), and zero future leakage in backtesting.
2. **Traceable Specification ([docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)):** Formal IDs (`COMP-01..08`, `FR-01..14`, `NFR-01..05`) prevent scope relaxation across long multi-iteration sessions.
3. **Executable Gatekeeper ([scripts/verify_compliance.py](scripts/verify_compliance.py)):** Automatically fails any release that commits forbidden `.zst`/`.jsonl`/`.csv` files, violates `< 4.00 MB` (`3.96 MB` verified), introduces negative logistic weights (`all w ≥ 0`), drops Riot/GRID disclaimers or `web/public/data/NOTICE.md`, hotlinks third-party trademark logos, or breaks either Python (`28/28 pytest`, including early-macro zero-leakage & MCP 40/40 parity tests) or TypeScript (`71/71 vitest` — **99 automated tests**) suites.
4. **Live Browser Verification:** Every milestone is verified in a real Chromium browser at Desktop (`1440×900`) and Mobile (`390×844`) viewports with zero console errors, zero failed requests, zero horizontal overflow, and zero broken `<img>` nodes.

---

## 3. Three Concrete "AI Was Wrong, We Caught It" Stories (Plus Full 9-Bug Forensic Log)

### Story A — Passing CI Masked Bogus PvE Damage% & Inverted Model Weights (V2 → V3)
After shipping V2.1 with `12/12 pytest` and `7/7 vitest` already green, a read-only audit probed the raw `.jsonl.zst` GRID feeds directly and discovered two silent landmines:
- GRID's `damageDealtTargets` array is empty (`[]`), so `damagePerMinute` / `damagePercentage` included **minions and jungle camps** — making Junglers show `37%` team damage while Mids showed `22%`. We purged `DMG%` completely and replaced it with verified GRID telemetry (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens Swap`, `Solo Kills / Early Deaths`).
- Unstandardized collinearity had produced **negative logistic weights** (`first_pick_order = -0.175`, `lane_gd14 = -0.056`), making a strong lane pick drop Win%. We replaced it with pure-NumPy FISTA non-negative symmetric L2 logistic regression (`all w ≥ 0`, `intercept = 0.0`, `MaxSymErr = 0.0`) enforced permanently inside `scripts/verify_compliance.py`.

### Story B — Cross-Role Flex Comfort Leakage & Frequency-Bot Blind Bans (V5.0 → V5.2)
Live sparring exposed two subtle failure modes in AI recommendations:
- A flat 5-player comfort lookup let a locked Mid laner's flex champion (`Aurora`/`Jayce`) bleed comfort credit into an open Top laner, while volume-only comfort treated a `38% WR` volume trap the same as a `90% WR` carry. We wrote role-scoped, WR-calibrated `evalRoleScopedRosterFit` (verified by unit tests in `web/src/lib/draft-engine.test.ts`).
- Frequency-based AI opponent bans blindly repeated old habits instead of reading the live draft board. We built `chooseContextualAiMove` with hard Phase-2 open-role gating, setup-ban reading, live 2v2 combo breaking, and 2-ply minimax lookahead running in `< 15 ms` client-side.

### Story C — Product Honesty Audit: Our Headline Metric Was Contradicting Our Own Product (V5.3 → V6)
An end-to-end jury-perspective product audit of V5.3 caught our biggest strategic blind spot:
- Live Draft was showcasing **Win Probability** (`55.4% vs 44.6%`, `Draft −0.5pp`) as the biggest number on screen — even though our own honest backtest proved the win model barely beats the fair decoupled pre-game Elo + Side baseline (`LogLoss 0.6491 vs 0.6516`). Meanwhile, our genuinely breakout capability — **51.70% Top-5 next-action prediction on 8,860 held-out 2026 pro moves (`+13.54pp` vs patch meta, `52.97%` in Fearless G3–5)** — was buried inside a drawer.
- In V6, we restructured the entire product around a 3-step coach workflow (**`① Prep → ② Series Plan → ③ Live Draft` + `Proof` + `Deep Analysis`**): a **60-Second Matchup Brief** with 5 plain-language evidence-backed calls (plus 1-click `2D Rift Macro Map →` bridge), a **Decision-First Live Draft** replacing the oversized win bar with **Enemy Next Move**, **Fearless Pressure**, and **Pick Steal Risk (`LOCK NOW / CONTESTED / DELAYABLE`)**, a dedicated **Proof** tab with **real 2026 pro match autoplay** backed by precomputed strictly causal `t_train < t_game` traces (`auditProDraftReplay`), a **6-Step Guided Demo**, and a **bilingual jargon glossary**.

### Story D — Pre-Submission Adversarial & Off-Role Domain Audit (V6 → Final)
Before shipping, a zero-trust audit tested all 44 real teams, 156 champions, 33 real pro off-role pocket picks, and live Chromium renders at `1440×900`, `1272×800`, and `390×844` — catching subtle failures that 55 green tests had missed:
- **Strictly Causal Replay & Fair Outcome Baseline:** Live `ProofLab` replay was scoring May 2026 matches with end-of-season weights and Split 3 rosters (`Loki`/`Tactical` instead of May starters `APA`/`Zven`), and `p_elo_side` lacked the same 2026 Blue/FP decoupling as `p_full`. We recorded precomputed strictly causal `t_train < t_game` traces inside `OnlineDraftHistory` (`showcase_series.json`), attached match-day historical rosters, equalized the baseline (`0.6491 vs 0.6516`), and stayed strictly under `< 4.00 MB` (`3.96 MB`).
- **Off-Role Pro Pocket Pick Consistency:** Testing real off-role pockets across 44 rosters exposed that `ChampionGrid` role filters hid 33 real pockets (e.g., C9 Blaber's `4g 75% WR Ambessa Jungle`, LYON Dhokla's `Varus Top`, Movistar KOI Myrwn's `3g 100% WR Varus Top`), and single-player pockets resolved to the 0-game meta lane with mismatched counters. We unified starter-aware role resolution, pocket-aware grid/Bo5 filtering, and dual-lane flex counters while preserving exact **`40/40` Python === TypeScript === MCP parity**.
- **Post-Draft Early-Macro Walk-Forward Backtest & Read-Only JetBrains MCP Server:** Added a zero-leakage post-draft FISTA walk-forward benchmark (`etl/src/drift_etl/early_macro_backtest.py`) evaluated against fair Side and Elo+Side baselines (**GD@14 Lead `61.4%` vs `60.7%` Elo+Side, LL `0.6634` vs `0.6735`, `MaxSymErr = 0.0`**; **Jungle Start Quadrant `75.6%` tying Side majority, High-Conf `79.05%` vs `76.65%`, LL `0.5538` vs `0.5626`**; **First Dragon `60.4%` vs `60.1%` Side**) on 2026 holdout games, plus a zero-dependency read-only stdio **MCP server** (`scripts/drift_mcp.py`, 6 tools, `40/40` exact parity across 5 slots, case-insensitive normalization & strict schedule validation) for JetBrains AI Assistant / Junie — expanding verification to **99 automated tests (`28 pytest` + `71 vitest`)**.
- **Forensic Data & UI Hardening (Pre-Submission Audit):** Fixed `player-completed-destroyTurretPlate*` omission (restoring 58.4% of outer turret plates), added 6 pre-completion Season 16 Role Quest item names, corrected Cloud9 Kia (`2025 Reapered / 2026-S1-2 Inero / 2026-S3 IWillDominate`), Karmine Corp (`2025 Reha / 2026 Reapered`), and BNK FearX (`2025 Ryu`) coaching regimes, added banned-only `Graves`, fixed `ProofLab` match-day roster team label, `PickColumn` open-slot role neutrality, 0-game jungler `Team Baseline` attribution, Game 4–5 Fearless AI fallback, `Fuego 0–5` side advice, Studio Light button contrast (`Start Demo` & `Patch Meta`), and scrubbed local file paths from `docs/jetbrains/03-pycharm-compliance-pass.jpg`.
- **CSV 100× Scaling, Theme Scoping & Security Hardening:** Fixed `formatPlayerDirectoryCsv` double-scaling `Gold%/KP%/FWD%`, moved all modals/drawers inside the Studio Light / Broadcast Dark scope, enforced `CSP` / `Referrer-Policy: no-referrer` / `X-Frame-Options: DENY` headers, gated `/api/film` strictly to `NODE_ENV === "development"` with `ETag`, and upgraded `Vitest 5.1.2` + `Qodana 2026.3`.

### Full V2 → V3 Forensic Audit Table (All 9 P0 Defects Locked Under Regression Tests)

| # | Forensic Defect Discovered in Raw GRID / Model | Before (V2.1 — Passing CI!) | **Fixed & Verified (V3 → V6)** |
|---|---|---|---|
| **1** | **PvE `damagePercentage` Masquerading as Champion DMG%** | Showed bogus `DMG%` on Player Lab radar & tables | **Purged completely**; replaced with verified GRID vision & combat telemetry (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens Swap`, `Solo Kills / Early Deaths`) |
| **2** | **`GD@14` Window-Overwrite Timing Bug** | Unsynchronized ~14:25 snapshots (`±25s` drift) | **Atomic closest-frame snapshot** (**median GD@14 clock delta `±0s`** across 1,697 games) + exact `!purchased-item` rollback (`FR-01`) |
| **3** | **Inverted Negative Logistic Weights** | Negative weights (`first_pick_order = -0.175`) | **FISTA Non-Negative Symmetric L2 Logistic Regression**: `all(w ≥ 0)`, `intercept = 0.0`, `MaxSymErr = 0.0`, 2026 Holdout `LogLoss = 0.6491` |
| **4** | **Python Backtest vs TypeScript Live Drift** | Unverified live vs. backtest drift | **Bit-for-Bit Python === TS Golden Parity**: `40/40` exact rank match across 5 slots & `max prob diff ≤ 0.0005` verified in Vitest & Pytest |
| **5** | **Team-Bias Hijacking of Active Patch Meta** | `Ziggs`/`Cassiopeia` polluted global meta | **Team-capped (`≤ 15%/team`) Tier-1 2026 Active Meta (`n=140`)** + Tier-2 Elo init `1380` |
| **6** | **G2 Alias Split (`LECTest1`) & Starter Mis-Attribution** | `BrokenBlade` split; departed starters mixed | Canonical alias merger (`LECTest1 → BrokenBlade`); `protect_our_picks` strictly starter-scoped |
| **7** | **Unused GRID Goldmines** | Hardcoded Bezier gank curve | Real **5-waypoint 2D jungle pathing (`0:55–3:30`)**, **Warding Discipline**, **Baron Power Play**, **2-Player Kill-Assist Synergy Network**, and **Fearless Shift** |
| **8** | **Zero-Leakage Causal Role/Coach Priors** | End-of-season priors leaked slightly | 100% causal online priors across **2025-H2 Val (`55.09%` Top-5)** AND **2026 Holdout (`51.70%` Top-5)** |
| **9** | **Bundle Size Bloat (`6.92 MB`) & Dead UI** | Exceeded `4.00 MB` `NFR-02` | Lean split-JSON bundle **`3.96 MB`** enforced by `verify_compliance.py` |

---

## 4. Verified JetBrains & Submission Evidence Checklist

- [x] **JetBrains PyCharm 2026.3 + JetBrains Air + MCP + Qodana Evidence:** Completed real feature, layout-hardening, static inspection, Qodana ETL analysis, one-click Compliance Gate runs, and live **JetBrains Air MCP tool execution** (`d-rift-scouting/scout_matchup` + `get_validation_proof`) inside PyCharm 2026.3.2 — see [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md) and all 4 verified IDE screenshots in [`docs/jetbrains/`](docs/jetbrains/README.md).
- [x] **Automated CI, JetBrains Qodana & Read-Only MCP Server:** Added `qodana.yaml` (`2026.3`) + `.github/workflows/ci.yml` (`tsc`, `71/71 vitest`, `next build`, `28/28 pytest`, `verify_compliance.py`, and JetBrains Qodana `v2026.3` static analysis) + read-only JetBrains MCP Server (`scripts/drift_mcp.py` + `.idea/runConfigurations/dRift_MCP_Server.xml`) plus [`docs/JUDGING_MAP.md`](docs/JUDGING_MAP.md).
- [ ] **Demo Video (≤ 3 min):** Record the end-to-end d-Rift walkthrough (*Prep Brief → Evidence Receipts → 2D Rift Macro Map → Series Plan Game 4 Cliff → Live Draft Pick Steal Risk, Off-Role Pocket & Opponent Pick/Flex/Jungler Read → Proof Strictly Causal 2026 Autoplay → Stage Whiteboard + PyCharm/JetBrains Air clip*).

---

## 5. Concrete, Actionable Feedback for JetBrains (PyCharm 2026.3, JetBrains Air & Qodana)

From real day-to-day usage documented in [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md), three specific refinements would make JetBrains Air + PyCharm even stronger for polyglot (`Python + Next.js/Tailwind v4`) teams:

1. **Tailwind CSS v4 At-Rule Recognition in Default PyCharm Inspections:** Whole-project `Code → Inspect Code` (`02-pycharm-inspections.png`) reported **0 JS/TS errors and 0 Python errors**, but flagged 7 false-positive CSS errors on standard Tailwind CSS v4 `@theme` / `@custom-variant` directives. Bundling Tailwind v4 grammar in the default CSS profile would eliminate noise for modern Next.js repos.
2. **Automatic Subdirectory `.venv` Discovery in Polyglot Monorepos:** Opening a polyglot repo where Python lives under `etl/.venv` showed `No interpreter` until manually bound (`01-pycharm-air-opponent-card.jpg` → resolved in `03-pycharm-compliance-pass.jpg`). Auto-detecting `etl/.venv` / `backend/.venv` on project open would make `.idea/runConfigurations` zero-click on fresh clones.
3. **Built-in Viewport Overflow Check in JetBrains Air Agent Sessions:** During Session 2 (`01-pycharm-air-opponent-card.jpg`), JetBrains Air transparently noted *"No browser-based 1272px/390px overflow measurement was available"* after hardening `OpponentLockInCard.tsx`. Adding a lightweight built-in Playwright/headless viewport probe to Air would let agents verify responsive CSS claims before completing a turn.
