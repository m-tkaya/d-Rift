# DraftEdge — AI-Powered & JetBrains Engineering Workflow Story

> **Submission Track:** Category 2 (League of Legends: Macro Scouting & Draft Management System) + **Bonus Prize: Best AI-Powered Workflow Story (\$1,000)**  
> **Core Thesis:** Passing CI does not guarantee a trustworthy esports product. Every major leap in DraftEdge — from V1 to V5.2 — came from pairing **spec-driven AI execution** with **adversarial read-only audits, synthetic stress tests, multi-model cross-critique, and executable compliance gates** inside a JetBrains PyCharm / WebStorm / Junie workspace.

---

## 1. Engineering Constitution & Anti-Drift Guardrails

AI coding agents easily fall into three traps on complex data projects: silently relaxing statistical rigor to make tests pass, letting documentation drift from model artifacts, or shipping "AI-slop" SaaS dashboards that ignore domain craft. We prevented all three with an enforceable four-layer architecture:

1. **Non-Negotiable Constitution ([AGENTS.md](AGENTS.md) & [.junie/guidelines.md](.junie/guidelines.md)):** Permanently locks all hackathon red lines — zero raw GRID feeds or corpus mirrors in Git (`COMP-01`), verbatim Riot Legal Jibber Jabber attribution (`COMP-04`), Riot LAN stage integrity via printable `@media print` sheet instead of LCU hooks (`COMP-05`), \$0 runtime with zero mandatory external LLM keys (`COMP-08`), strict `< 4.00 MB` split-JSON data budget (`NFR-02`), and zero future leakage in backtesting.
2. **Traceable Specification ([docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)):** Formal IDs (`COMP-01..08`, `FR-01..14`, `NFR-01..05`) prevent scope relaxation across long multi-iteration sessions.
3. **Executable Gatekeeper ([scripts/verify_compliance.py](scripts/verify_compliance.py)):** Blocks any release that commits forbidden `.zst`/`.jsonl`/`.csv` files, violates `< 4.00 MB` (`3.98 MB` verified), introduces negative logistic weights (`all w ≥ 0`), drops Riot/GRID disclaimers, or breaks either Python (`13/13 pytest`) or TypeScript (`16/16 vitest`) parity suites.
4. **Live Visual & Design Verification:** Every milestone was inspected at rendered Desktop (`1440×900`), Mobile (`390×844`), and Public Vercel Showcase (`?public=1`) viewports with zero console errors, zero horizontal overflow, and automated anti-slop detection (`[]`).

---

## 2. Phase 1 — How Our First Adversarial Forensic Audit Caught 9 P0 Bugs (V2 → V3)

After shipping V2.1 with `12/12 pytest` and `7/7 vitest` **already green**, we launched a read-only staff-engineer audit (`code-quality-auditor`) plus raw `.jsonl.zst` telemetry probes across all **745 GRID series (1,697 finished games)**. Passing tests had masked **9 domain-breaking defects** — every one of which was fixed and locked under permanent regression tests:

| # | Forensic Defect Discovered in Raw GRID / Model | Before (V2.1 — Passing CI!) | **Fixed & Verified (V3 → V5.2)** |
|---|---|---|---|
| **1** | **PvE `damagePercentage` Masquerading as Champion DMG%** (GRID `damageDealtTargets` is `[]`; `damagePerMinute` includes minions & jungle camps — `Jungle` read `37%` vs `Mid 22%`!) | Showed bogus `DMG%` on Player Lab radar & tables | **Purged completely**; replaced with verified GRID vision & combat telemetry: **`Control Wards/g`**, **`Wards Cleared/m`**, **`Oracle Lens Swap`**, and **`Solo Kills / Early Deaths`** |
| **2** | **`GD@14` Window-Overwrite Timing Bug** (`810..870s` matched multiple checkpoints; last frame overwrote closest `840s`, plus `player-!purchased-item` rollback wasn't undone) | Unsynchronized ~14:25 snapshots (`±25s` drift) | **Atomic closest-frame snapshot** (**median GD@14 clock delta `±0s`** across 1,697 games!) + exact `!purchased-item` rollback (`FR-01`) |
| **3** | **Inverted Negative Logistic Weights** (`first_pick_order = -0.175`, `lane_gd14 = -0.056`, `lane_counter = -0.068` due to unstandardized collinearity — Red+FP dropped Win%!) | Negative weights + uncalibrated TS heuristic patch | **Pure-NumPy FISTA Non-Negative Standardized Symmetric L2 Logistic Regression**: `all(w ≥ 0)`, `intercept = 0.0`, **`MaxSymErr = 0.0`**, 2026 Holdout **`LogLoss = 0.6481`** (`Brier 0.2258`, vs Elo+Side `0.6502`) |
| **4** | **Python Backtest vs TypeScript Live Drift** (TS rebuilt unweighted affinity from top-14 pools instead of exact 72-day decay & missed `setup_lifts` / full-pool softmax) | Unverified live vs. backtest drift | **Bit-for-Bit Python === TS Golden Parity**: `validation_report.json` exports 3 golden slots (`Ban P1`, `FP1`, `Phase-2 Pinch`); Vitest asserts **24/24 exact rank match** & **`max prob diff ≤ 0.00015`** |
| **5** | **Team-Bias Hijacking of Active Patch Meta** (latest 3 patches had heavy C9/LYON playoffs + LCS Promotion, making `Ziggs`/`Cassiopeia` look like #1 global meta!) | `Ziggs`/`Cassiopeia` polluted global meta; Tier-2 `Maryville` reached Elo `1567` | **Team-capped (`≤ 15%/team`) Tier-1 2026 Active Meta (`n=140`)**: `Orianna 81.4%`, `Varus 71.5%`, `Jarvan IV 65.1%`, `Nocturne 64.1%`, `Bard 57.2%`; Tier-2 Elo init `1380` keeps `Maryville` below Tier-1 franchises |
| **6** | **G2 Alias Split (`LECTest1` id `123346`) & Starter Mis-Attribution** | `BrokenBlade` split from `LECTest1`; C9 Split 1–2 `APA` bans attributed to `Tactical` | Canonical alias merger (`LECTest1 → BrokenBlade`); `protect_our_picks` strictly starter-scoped; C9 Split 3 active roster (`Thanatos / Blaber / Loki / Tactical / Vulcan`, `IWillDominate / Veigar v2` regime) separated cleanly from departed `APA / Zven` |
| **7** | **Unused GRID Goldmines** | Hardcoded Bezier gank curve; no warding/Baron/synergy network | Real **5-waypoint 2D jungle pathing polylines (`0:55–3:30`)**, **Warding Discipline**, **Baron Power Play + Closeout% / Comeback%**, **2-Player Kill-Assist Synergy Network**, and **Fearless G1–2 vs G3–5 Shift** |
| **8** | **Zero-Leakage Causal Role/Coach Priors & Two-Window Evaluation** | End-of-season priors leaked slightly; single eval window | 100% causal online role inference & Coach DNA verified across **both 2025-H2 Validation (`55.09%` Top-5)** AND **2026 Out-of-Sample Holdout (`51.98%` Top-5 vs `38.37%` Patch-Meta, `+13.61 pp`)** |
| **9** | **Bundle Size Bloat (`6.92 MB`) & Dead UI** | Exceeded `4.00 MB` `NFR-02`; dead `LPL` filters; looping 30s clock | Lean split-JSON bundle **`3.98 MB` (`< 4.00 MB` enforced in pytest & compliance gate)**; real stop-at-`0s` clock, `Ctrl+Z` undo, single-slot clear, and **Bo5 Series Blueprint + Meta Cliff** |

---

## 3. Phase 2 — Pro Platform Benchmarking, Stress Testing & Multi-Model Cross-Critique (V4 → V5.2)

Rather than stopping at V3, we used live browser inspection of real pro LoL tools (**GOL.gg**, **Drafter.lol**, **Prolytics.lol**, **iTero.gg**, **ScoutAhead.pro**), synthetic adversarial stress tests, and **multi-model self-critique** (evaluating our own engine independently across models) to uncover and solve **6 deeper flaws**:

1. **5-ADC / `Jinx Jungle` Stress Test → Symmetric Off-Role & Extreme-Comp Guard (V4.2):**  
   Testing an equal-Elo 5-ADC troll comp (`Caitlyn Top, Jinx Jungle, Lucian Mid, Ezreal Bot, Varus Support`) against a balanced pro comp exposed that pure pro-fitted regression only dropped Win% to `49.3%` because pro teams never draft `Jinx Jungle` in training data. We added a strictly symmetric, explicitly labeled **Off-Role / Comp Guard** (`0.0pp` distortion on legal pro drafts, drops 5-ADC below `32%`).
2. **LoLalytics $\Delta_2$ Normalization & Honest L2 Weight Transparency (V4.2 → V5.2):**  
   Upgraded `lane_counters` and `synergy_pairs` from $\Delta_1$ (Elo-deconfounded) to pure **$\Delta_2$** (also removing independent champion baseline strength), improving 2026 holdout `LogLoss 0.6484 → 0.6481`. When non-negative L2 regularization honestly shrunk `lane_counter`, `duo_synergy`, `comp_structure`, and `fearless_pool_health` to `0.0` on outcome Win%, we surfaced that exact result transparently in both the Win Breakdown Popover and `MethodologyDrawer` instead of hiding zero weights.
3. **Alias-, Typo- & Action-Aware Omni-Search (`Ctrl+K`, V4.3 → V5.0):**  
   Built a deterministic Damerau-Levenshtein + 44-team tag + LoL slang search engine (`c9`, `g2 t1`, `g2 vs lyon`, `j4`, `ksante`, `fakre oriana`, plus coaching action shortcuts `c9 ban`, `lyon red`, `t1 g3`, `c9 macro`) with `useDeferredValue` and Vitest guards ensuring `"c9 ban"` never false-fuzzy-matches `"BNK FEARX"` and `"lyon red"` routes to LYON Red Side while `"lyon vs red"` opens LYON vs RED Kalunga.
4. **Replacing Greedy Historical Ban Bots with a Context-Driven 2-Ply AI Opponent (V5.0 → V5.1):**  
   User testing immediately exposed a classic flaw of frequency-based draft bots: *"Don't ban Zoe just because they banned Zoe in 3 old games — read the live board!"* We replaced the greedy policy wrapper with `chooseContextualAiMove` — zero blind habit repetition, hard Phase-2 open-role gating, live setup-ban reading (`userBans`), live 2v2 combo breaking (`userPicks`), self-protection bans for AI's locked laners & comp archetype, and **2-ply minimax lookahead** running in `< 15 ms` client-side (zero external API keys).
5. **Cross-Role Flex Comfort Leakage & Low-WR Volume Trap Audit (V5.2):**  
   Inspecting live `FP P1` recommendations (`Vulcan Bard 9g 44% WR`, `Thanatos Rumble 8g 38% WR`) and auditing `buildLineupAffinityMaps` uncovered **4 mathematical edge cases**: (a) flat 5-player comfort maps allowed a locked Mid laner's flex champion (`Aurora`/`Jayce`) to bleed comfort into an open Top laner; (b) play-volume comfort treated 38%-WR volume traps identically to 90%-WR carry picks; (c) 2025 LCK teams carried `<5%` dead-patch comfort into v16.17; and (d) `0.65×–1.35×` slider range was too narrow. We wrote `evalRoleScopedRosterFit` + widened the slider to `0.15×–1.85×` (keeping exact `1.0×` Python parity at `50%`!) + surfaced crisp **Roster Fit Badges** (`Proven Comfort`, `Low WR`, `Off-Meta`, `0g Meta Reach`).
6. **Public Showcase (`?public=1`) Mode Hardening & 20-Turn Pro Draft Audit (V5.0):**  
   Built `?mode=showcase` / `?public=1` parity testing so we verified the exact Vercel public experience locally (zero empty dead-ends on non-C9 tournaments or players like `Faker · Ryze`), plus a causal **20-Turn Pro Draft Audit** proving DraftEdge's Turn 1–20 accuracy live on official 2026 Bo5 games.

---

## 4. JetBrains Tooling Integration Map

| JetBrains Tool | Concrete Role in DraftEdge | Verified Repository Artifacts |
|---|---|---|
| **PyCharm** | Python 3.15 streaming `.jsonl.zst` ETL, atomic `±0s` telemetry sync, causal Role-Quest solver, pure $\Delta_2$ normalization, FISTA non-negative symmetric regression, dual-window walk-forward backtest, and `pytest` (`13/13`) | `.idea/modules.xml`, `.idea/draftedge.iml`, `.idea/runConfigurations/DraftEdge_Build_ETL.xml`, `etl/src/draftedge_etl/`, `etl/tests/test_etl_and_models.py` |
| **WebStorm** | Next.js 15 + TypeScript `< 15 ms` Python===TS parity draft engine, 2-Ply Contextual AI Opponent, 20-Turn Pro Draft Audit, Role-Scoped Meta/Comfort engine, Bo5 Blueprint + Draft Linter, 2D Jungle Pathing Telestrator, and `vitest` (`16/16`) | `.idea/runConfigurations/DraftEdge_Web_Dev.xml`, `.idea/runConfigurations/DraftEdge_Web_Tests.xml`, `web/src/lib/draft-engine.ts`, `web/src/lib/search-engine.ts`, `web/src/lib/draft-engine.test.ts` |
| **Junie** | Spec-driven agent execution governed by `.junie/guidelines.md`, `AGENTS.md`, and `docs/REQUIREMENTS.md`, verified automatically by `scripts/verify_compliance.py` | `.junie/guidelines.md`, `.idea/runConfigurations/DraftEdge_Compliance_Gate.xml`, `AGENTS.md`, `scripts/verify_compliance.py` |
