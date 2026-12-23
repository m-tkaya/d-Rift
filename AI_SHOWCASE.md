# d-Rift — Honest AI-Powered Engineering & Tooling Story

> **Submission Track:** Category 2 (League of Legends: Macro Scouting & Draft Management System) + **Bonus Prize: Best AI-Powered Workflow Story (\$1,000)**  
> **Core Thesis:** Passing CI does not guarantee a trustworthy esports product. Every major leap in d-Rift — from V1 to V6 (*Prep → Series Plan → Live Draft + Proof*) — came from pairing **spec-driven AI execution** with **adversarial read-only audits, synthetic stress tests, multi-model self-critique, and executable compliance gates** — and being radically transparent about what each tool actually did and where our own models succeeded or hit limits.

---

## 1. Honest Tool Attribution — What Each Tool Actually Did

We do not inflate or fabricate tool usage. Here is the exact, verifiable division of engineering work on d-Rift:

| Tool | What It Actually Did in This Project | Verifiable Artifacts in Repo |
|---|---|---|
| **JetBrains PyCharm 2026.3 + JetBrains Air (`Agent Sessions`) + JetBrains AI** | Real feature implementation, responsive layout hardening, static symbol cleanup, whole-project IDE code inspections (**0 JS/TS errors, 0 Python errors**), Qodana static analysis over `etl/`, and one-click execution of all 5 `.idea/runConfigurations` (`pytest`, `vitest`, `verify_compliance.py`). Specifically shipped the bilingual Game 4 Fearless Pool targeted-ban coach directive (`formatRolePinchDirective` + 4 new Vitest tests in `pro-coach.test.ts`), compacted `OpponentLockInCard.tsx` with `1272px`/`390px` overflow guards, and cleaned unused imports across web components. | [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md), [`docs/jetbrains/01-pycharm-air-opponent-card.jpg`](docs/jetbrains/01-pycharm-air-opponent-card.jpg), [`docs/jetbrains/02-pycharm-inspections.png`](docs/jetbrains/02-pycharm-inspections.png), [`docs/jetbrains/03-pycharm-compliance-pass.jpg`](docs/jetbrains/03-pycharm-compliance-pass.jpg), `.idea/runConfigurations/*.xml`, `.junie/guidelines.md`, `qodana.yaml`, `.github/workflows/ci.yml` |
| **Google Antigravity (Multi-Agent IDE & Subagents)** | Co-development environment for core Python GRID ETL (`etl/`), FISTA non-negative logistic regression & walk-forward backtests, Next.js 15 + TypeScript coaching web application (`web/`), Phase 2 AI calibration & opponent pick/flex engine, read-only staff-engineer audits, and live Chromium browser QA (`1440×900`, `1272×800`, `390×844`). | Full git history, `etl/`, `web/`, `docs/JUDGING_MAP.md` |

---

## 2. Engineering Constitution & Anti-Drift Guardrails

AI coding agents easily fall into three traps on complex sports-data projects: silently relaxing statistical rigor to make tests pass, letting documentation drift from model artifacts, or hiding weak model baselines behind flashy UI. We prevented all three with an enforceable four-layer architecture:

1. **Non-Negotiable Constitution ([AGENTS.md](AGENTS.md) & [.junie/guidelines.md](.junie/guidelines.md)):** Locks all hackathon red lines — zero raw GRID feeds or corpus mirrors in Git (`COMP-01`), verbatim Riot Legal Jibber Jabber attribution (`COMP-04`), Riot LAN stage integrity via printable `@media print` sheet instead of LCU hooks (`COMP-05`), \$0 runtime with zero mandatory external LLM keys (`COMP-08`), strict `< 4.00 MB` split-JSON data budget (`NFR-02`), and zero future leakage in backtesting.
2. **Traceable Specification ([docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)):** Formal IDs (`COMP-01..08`, `FR-01..14`, `NFR-01..05`) prevent scope relaxation across long multi-iteration sessions.
3. **Executable Gatekeeper ([scripts/verify_compliance.py](scripts/verify_compliance.py)):** Automatically fails any release that commits forbidden `.zst`/`.jsonl`/`.csv` files, violates `< 4.00 MB` (`3.98 MB` verified), introduces negative logistic weights (`all w ≥ 0`), drops Riot/GRID disclaimers, or breaks either Python (`13/13 pytest`) or TypeScript (`42/42 vitest`) suites.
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
- Live Draft was showcasing **Win Probability** (`55.4% vs 44.6%`, `Draft −0.5pp`) as the biggest number on screen — even though our own honest backtest proved the win model barely beats pre-game Elo + Side (`LogLoss 0.6481 vs 0.6502`). Meanwhile, our genuinely breakout capability — **51.98% Top-5 next-action prediction on 8,859 held-out 2026 pro moves (`+13.61pp` vs patch meta, `52.92%` in Fearless G3–5)** — was buried inside a drawer.
- In V6, we restructured the entire product around a 3-step coach workflow (**`① Prep → ② Series Plan → ③ Live Draft` + `Proof` + `Deep Analysis`**): a **60-Second Matchup Brief** with 5 plain-language evidence-backed calls, a **Decision-First Live Draft** replacing the oversized win bar with **Enemy Next Move** + **Fearless Pressure**, a dedicated **Proof** tab with **real 2026 pro match autoplay** synced to `auditProDraftReplay`, a **6-Step Guided Demo**, and a **bilingual jargon glossary**.

### Full V2 → V3 Forensic Audit Table (All 9 P0 Defects Locked Under Regression Tests)

| # | Forensic Defect Discovered in Raw GRID / Model | Before (V2.1 — Passing CI!) | **Fixed & Verified (V3 → V6)** |
|---|---|---|---|
| **1** | **PvE `damagePercentage` Masquerading as Champion DMG%** | Showed bogus `DMG%` on Player Lab radar & tables | **Purged completely**; replaced with verified GRID vision & combat telemetry (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens Swap`, `Solo Kills / Early Deaths`) |
| **2** | **`GD@14` Window-Overwrite Timing Bug** | Unsynchronized ~14:25 snapshots (`±25s` drift) | **Atomic closest-frame snapshot** (**median GD@14 clock delta `±0s`** across 1,697 games) + exact `!purchased-item` rollback (`FR-01`) |
| **3** | **Inverted Negative Logistic Weights** | Negative weights (`first_pick_order = -0.175`) | **FISTA Non-Negative Symmetric L2 Logistic Regression**: `all(w ≥ 0)`, `intercept = 0.0`, `MaxSymErr = 0.0`, 2026 Holdout `LogLoss = 0.6481` |
| **4** | **Python Backtest vs TypeScript Live Drift** | Unverified live vs. backtest drift | **Bit-for-Bit Python === TS Golden Parity**: `24/24` exact rank match & `max prob diff ≤ 0.00015` verified in Vitest |
| **5** | **Team-Bias Hijacking of Active Patch Meta** | `Ziggs`/`Cassiopeia` polluted global meta | **Team-capped (`≤ 15%/team`) Tier-1 2026 Active Meta (`n=140`)** + Tier-2 Elo init `1380` |
| **6** | **G2 Alias Split (`LECTest1`) & Starter Mis-Attribution** | `BrokenBlade` split; departed starters mixed | Canonical alias merger (`LECTest1 → BrokenBlade`); `protect_our_picks` strictly starter-scoped |
| **7** | **Unused GRID Goldmines** | Hardcoded Bezier gank curve | Real **5-waypoint 2D jungle pathing (`0:55–3:30`)**, **Warding Discipline**, **Baron Power Play**, **2-Player Kill-Assist Synergy Network**, and **Fearless Shift** |
| **8** | **Zero-Leakage Causal Role/Coach Priors** | End-of-season priors leaked slightly | 100% causal online priors across **2025-H2 Val (`55.09%` Top-5)** AND **2026 Holdout (`51.98%` Top-5)** |
| **9** | **Bundle Size Bloat (`6.92 MB`) & Dead UI** | Exceeded `4.00 MB` `NFR-02` | Lean split-JSON bundle **`3.98 MB`** enforced by `verify_compliance.py` |

---

## 4. Verified JetBrains & Submission Evidence Checklist

- [x] **JetBrains PyCharm 2026.3 + JetBrains Air + Qodana Evidence:** Completed real feature, layout-hardening, static inspection, Qodana ETL analysis, and one-click Compliance Gate runs inside PyCharm 2026.3.2 — see [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md) and all 3 verified IDE screenshots in [`docs/jetbrains/`](docs/jetbrains/README.md).
- [x] **Automated CI & JetBrains Qodana Configuration:** Added `qodana.yaml` + `.github/workflows/ci.yml` (`tsc`, `42/42 vitest`, `next build`, `13/13 pytest`, `verify_compliance.py`, and JetBrains Qodana static analysis) plus [`docs/JUDGING_MAP.md`](docs/JUDGING_MAP.md).
- [ ] **Demo Video (≤ 3 min):** Record the end-to-end d-Rift walkthrough (*Prep Brief → Evidence Receipts → Series Plan Game 4 Cliff → Live Draft Focus/Scenario & Opponent Pick/Flex/Jungler Read → Proof Real 2026 Match Autoplay → Stage Whiteboard + PyCharm/JetBrains Air clip*).
