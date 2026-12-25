# d-Rift — 90-Second Judge Verification Map

> **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026**  
> **Category 2:** League of Legends Macro Scouting & Draft Management System + **Bonus Prize:** Best AI-Powered Workflow Story  
> **Zero-Setup Instant Verification:** Opens directly into **Cloud9 Kia vs. LYON** on real official GRID telemetry (`745` series → `1,697` valid games · `44` pro teams · `173` legal Patch 16.24.1 champions · `3.96 MiB` public split-JSON / `678 KiB` gzipped · `$0` runtime · zero API keys · GRID-only with zero external scraping).

---

## 1. 90-Second Live Walkthrough (Judge Fast-Path)

1. **`0:00–0:20` — ① Prep (60-Second Matchup Brief):**
   - Inspect the **5 plain-language coach calls** (*Ban*, *Protect*, *Side / Order*, *Early Game*, *Fearless*) with clickable `k/n` + 90% Wilson CI evidence chips opening `EvidenceDrawer` match receipts (including dual-target ban receipts).
   - Click **Our Weaknesses** (non-mutating self-scout toggle) to inspect our own draft vulnerabilities instantly without ever allowing a self-matchup (`resolveDistinctMatchup`).
2. **`0:20–0:35` — ② Series Plan (Bo5 Hard Fearless):**
   - Switch between **Comfort First** and **Save Comfort for G4–5** auto-fill; inspect **Opponent Fearless Pool Cliff**, **Tier-1 Meta Cliff**, and live Hard Fearless duplicate/ban-risk **Draft Linter** with 1-click swaps.
3. **`0:35–1:05` — ③ Live Draft (Decision-First Cockpit + Calibrated 2-Ply AI):**
   - Toggle **Focus / Scenario** in the Scoreboard utility bar: try **Pinch ADC** (our tactical overlay, strictly display-layer with zero parity drift and own-comfort protection) and **Target MID (Loki)** under **AI Opp Scenario** (auto-enables calibrated 2-Ply Team DNA AI Opponent).
   - Lock Phase-1 bans and FP1; watch LYON's AI Opponent respond with real team habits + roster pools (`0` zero-game reaches).
   - Inspect the live **Opponent Pick Read (`OpponentLockInCard`)** that pops up on every opponent pick: **Pro Meta vs. Opponent 5-Starter Flex Verdict** (`TRUE ROSTER FLEX`, `FAKE FLEX`, `PLAYER POCKET OFF-ROLE`, `LOCKED`, `0g ROSTER · META REACH`), **WR-calibrated Best Open Counters (Us)** with 1-click lock, **Unlocked ≥1.2× 2v2 Threats (Opp)** with 1-click ban, and automatic **0–14m Jungler Plan Read** (`Top Start %`, `1st Gank`, `Grubs/Drake %`, `Plates`) whenever a jungler locks.
   - Verify **2026 First Selection (`Map Side ≠ Pick Order`)**, **Scrim Intel** private overlay, **Multi-Branch Scenario Tree (A/B/C)**, and **1-Page Printable Stage Sheet (`@media print`)**.
4. **`1:05–1:30` — Proof Tab (Verified Live Replay & Honest Benchmarks):**
   - Click **Play** on the **Real 2026 Pro Match Autoplay** (`Cloud9 Kia vs. LYON` / `TL` / `FLY`) backed by strictly causal `t_train < t_game` traces and match-day historical rosters (`auditProDraftReplay`) — watching live Top-5 hits accumulate against **55.05% 2026 Holdout Top-5** (`59.87%` on 2025-H2 val, **`62.6%` Top-3 / `81.9%` Top-5** on 2026 Ban-Sheet Reranking, `n = 8,860` held-out pro turns, zero future leakage).
   - Read our **Honest Win-Model Disclosure** (`LogLoss 0.6491` vs `0.6516` fair decoupled Elo+Side baseline — explaining transparently why we surface win% as pre-game context instead of a misleading headline).

---

## 2. Official Judging Criteria → Exact Proof Map

| Official Criterion (Weight) | What d-Rift Delivers | Exact Code / Test / File Proof |
|---|---|---|
| **Stage 1 & Criterion 1: Technological Implementation** *(20% + #1 Tie-Breaker · JetBrains tools + technical depth)* | Streaming Python GRID ETL (`745` series → `1,697` games, median `GD@14` clock sync `±0s`, complete team+player outer turret plates, all `173` Patch 16.24.1 champions with calibrated pro tank/scaling/waveclear/tank-shred/lockdown/sidelane ontology, era-anchored LCK 2025 serving decay), pure-NumPy FISTA non-negative symmetric L2 logistic models (`all w ≥ 0`, `intercept = 0.0`, `MaxSymErr = 0.0`) covering Draft Outcome AND Post-Draft Early-Macro Backtest (**GD@14 Lead `61.4%` vs `60.7%` Elo+Side**, **Jungle Start `75.6%` / `79.05%` High-Conf**, **First Dragon `60.4%`**), **bit-for-bit Python === TypeScript === MCP parity** (`40/40` exact ranks across 5 slots, `max prob diff ≤ 0.0005`), **142 automated tests** (`34 pytest` + `87 vitest` + `21 Kotlin JUnit 5`), `< 4.00 MiB` split-JSON budget (`3.96 MiB` raw / `678 KiB` gzipped), `$0` client-side `< 16 ms` unblinded 2-ply AI opponent + 5-Rule Cross-Role Comp Pairing, Symmetric Bot–Sup & Team–Sup Synergy Audit, live Bot 2v2 Matchup Read & Self-Validating Coordinated 2–4 Slot Packages, **native Kotlin IntelliJ/PyCharm IDE Plugin** (`jetbrains-plugin/`: `LocalInspectionTool` + direct, cross-role & atomic 2–4 slot package `Alt+Enter` PSI quick-fixes + live `Document`-synced `d-Rift Scout` Tool Window on `*.drift.json` Coach Packs), read-only JetBrains AI **MCP Server** (`scripts/drift_mcp.py`), plus `.idea/runConfigurations`, `.junie/guidelines.md`, `qodana.yaml` (`2026.3`), GitHub Actions CI, and verified JetBrains IDE/Air/Junie workflow (`docs/jetbrains/`). | [`etl/src/drift_etl/models_and_backtest.py`](../etl/src/drift_etl/models_and_backtest.py), [`etl/src/drift_etl/early_macro_backtest.py`](../etl/src/drift_etl/early_macro_backtest.py), [`etl/src/drift_etl/mcp_server.py`](../etl/src/drift_etl/mcp_server.py), [`web/src/lib/draft-engine.ts`](../web/src/lib/draft-engine.ts), [`web/src/lib/draft-engine.test.ts`](../web/src/lib/draft-engine.test.ts), [`scripts/verify_compliance.py`](../scripts/verify_compliance.py), [`qodana.yaml`](../qodana.yaml), [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), [`docs/jetbrains/`](jetbrains/README.md) |
| **Criterion 2: Design** *(20% · Complete, coherent UX)* | High-contrast **Studio Light + Broadcast Obsidian Dark** dual-theme coaching studio (Jet-Black `#0E1014` architectural top bar, bespoke **Split-Diamond Rift Monolith** brand mark, **44 bespoke geometric pro team crests** with zero third-party trademark hotlinks, custom geometric LoL lane glyphs, dramatic dark obsidian focal spotlights, and Emil Kowalski tactile micro-interactions), responsive 3-column cockpit down to `1024px/lg` (verified at `1440×900`, `1272×800`, and `390×844` with 0 console/network/image errors), 6-step Guided Tour (`▶ Demo`), inline esports glossary (`<Term>`), and Riot LAN-compliant `@media print` Stage Sheet. | [`DESIGN.md`](../DESIGN.md), [`web/src/components/DRiftLogo.tsx`](../web/src/components/DRiftLogo.tsx), [`web/src/components/TacticalPrimitives.tsx`](../web/src/components/TacticalPrimitives.tsx), [`web/src/components/DraftCockpitView.tsx`](../web/src/components/DraftCockpitView.tsx), [`web/src/components/cockpit/OpponentLockInCard.tsx`](../web/src/components/cockpit/OpponentLockInCard.tsx), [`web/src/components/PrepBrief.tsx`](../web/src/components/PrepBrief.tsx) |
| **Criterion 3: Potential Impact** *(20% · Real Cloud9 LoL coach workflow)* | Directly targets Cloud9 Kia's real matchday & series prep: 60s opponent brief + Self-Scout, Hard Fearless pool erosion & Game 4–5 conservation, 2026 decoupled `Side ≠ Pick` Minimax, live opponent pick/flex/counter/2v2/jungler macro intel, private Scrim Intel overrides (`localStorage`), and 1-page printable stage whiteboard. | [`web/src/lib/brief-engine.ts`](../web/src/lib/brief-engine.ts), [`web/src/lib/pro-coach.ts`](../web/src/lib/pro-coach.ts), [`web/src/components/ScrimIntelBar.tsx`](../web/src/components/ScrimIntelBar.tsx), [`web/src/components/StageWhiteboardModal.tsx`](../web/src/components/StageWhiteboardModal.tsx) |
| **Criterion 4: Quality of the Idea** *(20% · Originality & differentiation)* | Moves beyond generic Fearless draft boards by unifying: (1) strictly causal V4 FISTA Softmax **55.05% Top-5 next-action prediction** (`81.9%` Ban-Sheet Rerank Top-5, `62.7%` Phase-1 Ban Top-5, `54.2%` Hard Fearless G3–5), (2) **live Meta vs. 5-Starter Flex diagnosis** (`TRUE ROSTER FLEX` vs `FAKE FLEX` vs `PLAYER POCKET OFF-ROLE`) + automatic **0–14m Jungler Plan Read**, (3) **Multi-Objective Comp Guard + Unblinded Team DNA 2-Ply AI Opponent + Structured Coach Focus / Sparring Scenarios** at `$0`, (4) **2026 First Selection (`Side ≠ Pick`)**, and (5) **Web-to-IDE `*.drift.json` Coach Pack Companion** (visual web studio for coaches + native Kotlin IDE inspection/quick-fix plugin for analysts). | [`web/src/lib/draft-engine.ts`](../web/src/lib/draft-engine.ts) (`chooseContextualAiMove`), [`web/src/lib/pro-coach.ts`](../web/src/lib/pro-coach.ts) (`applyCoachFocusOverlay`, `applyCoachPickCompGuard`, `buildOpponentLockInIntel`) |
| **Criterion 5: Presentation** *(20% · Demo video & transparent methodology)* | Dedicated `Proof` tab with live 2026 pro match autoplay, transparent `Methodology` drawer, honest win-model disclosure, `k/n` + 90% Wilson CI receipts on every claim, and ≤3-minute demo video. | [`web/src/components/ProofLab.tsx`](../web/src/components/ProofLab.tsx), [`README.md`](../README.md), [`docs/REQUIREMENTS.md`](REQUIREMENTS.md) |
| **Bonus Prize: Best AI-Powered Workflow Story (`$1,000`)** | Documents real forensic "AI was wrong, we caught it" stories (PvE `DMG%` purge, negative FISTA weight fix, GD@14 `±0s` clock sync, Python===TS bit-for-bit parity, product honesty pivot) alongside verifiable JetBrains IDE + Junie/Air sessions. | [`AI_SHOWCASE.md`](../AI_SHOWCASE.md), [`docs/jetbrains/`](jetbrains/README.md), [`.junie/guidelines.md`](../.junie/guidelines.md) |

---

## 3. One-Command Reproducible Verification

```bash
# 1. Automated compliance + Python (34/34) + Web (87/87) tests + <4 MiB raw / <900 KiB gz & zero raw GRID check
python scripts/verify_compliance.py

# 2. TypeScript strict typecheck + production Next.js build
cd web && npx tsc --noEmit && npx vitest run && npm run build

# 3. Native Kotlin JetBrains IDE Plugin tests & archive (JDK 21 required)
cd jetbrains-plugin && ./gradlew test buildPlugin --no-daemon
```

Expected result:
- `verify_compliance.py`: **`RESULT: PASS (0 errors, 0 warning(s))`** (prints exact pytest & vitest summaries)
- `pytest`: **`34 passed`** (including early-macro zero-leakage, causal 5-group leave-one-out ML feature ablation, 173 Patch 16.24.1 pro ontology, EB shrinkage, 44-team pro-truth & active-starter attribution invariants, canonical H2H, Blue/Red kill heatmaps, org-tag aliases & strict MCP 40/40 parity tests)
- `vitest`: **`87 passed`** (including `40/40` Python===TS golden parity across 5 slots, calibrated full-pool Multi-Objective Comp Guard with Kalista/Nidalee/Yasuo/tank-shred/split-push guards, 5-Tank 0-Carry guard, Bot 2v2 Matchup Read, Blue/Red side-conditioned macro, symmetric H2H, monotone Focus/Scrim/Ban overlays, deduplicated Live Role Priority & Counter-Reply Advisor, 6-Rule Cross-Role Comp Pairing, Symmetric Bot–Sup/Team–Sup & 5v5 Teamfight/Economy Audits, self-ban-protected `< 18 ms` PC AI Opponent & Bo5 `save_comfort_g45` AutoFill, Self-Validating 2–4 Slot Adaptive Coordinated Packages with zero same-game duplicates, apples-to-apples 1v1 lane GD@14 & scaling counters, Game 5 Fearless exhaustion fallback, all 17 causal showcase games & all 44 teams)
- `jetbrains-plugin` (`./gradlew test buildPlugin`, JDK 21): **`21/21 Kotlin JUnit 5 passed`** (including Web-identical 2-stage 2026 RoFS Minimax parity & Viego/Trundle/Nocturne objective DPS calibration) + installable `d-rift-jetbrains-plugin-1.1.0.zip` built cleanly
- `web/public/data/*.json` total: **`3.96 MiB`** uncompressed (`< 4.00 MiB`), **`678 KiB`** gzipped (`< 900 KiB` `NFR-02`)
- Raw GRID files committed (`.zst`, `.jsonl`, `meta/*.csv`, `.parquet`, `.sqlite`): **`0`** (`COMP-01`)
