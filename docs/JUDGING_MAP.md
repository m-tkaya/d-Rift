# d-Rift — 90-Second Judge Verification Map

> **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026**  
> **Category 2:** League of Legends Macro Scouting & Draft Management System + **Bonus Prize:** Best AI-Powered Workflow Story  
> **Zero-Setup Instant Verification:** Opens directly into **Cloud9 Kia vs. LYON** on real official GRID telemetry (`745` series → `1,697` valid games · `44` pro teams · `3.96 MB` public split-JSON · `$0` runtime · zero API keys required).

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
   - Click **Play** on the **Real 2026 Pro Match Autoplay** (`Cloud9 Kia vs. LYON` / `TL` / `FLY`) backed by strictly causal `t_train < t_game` traces and match-day historical rosters (`auditProDraftReplay`) — watching live Top-5 hits accumulate against **51.70% 2026 Holdout Top-5** (`52.97%` in Fearless Games 3–5, `n = 8,860` held-out pro turns, zero future leakage).
   - Read our **Honest Win-Model Disclosure** (`LogLoss 0.6491` vs `0.6516` fair decoupled Elo+Side baseline — explaining transparently why we surface win% as pre-game context instead of a misleading headline).

---

## 2. Official Judging Criteria → Exact Proof Map

| Official Criterion (Weight) | What d-Rift Delivers | Exact Code / Test / File Proof |
|---|---|---|
| **Stage 1 & Criterion 1: Technological Implementation** *(20% + #1 Tie-Breaker · JetBrains tools + technical depth)* | Streaming Python GRID ETL (`745` series → `1,697` games, median `GD@14` clock sync `±0s`, complete team+player outer turret plates), pure-NumPy FISTA non-negative symmetric L2 logistic models (`all w ≥ 0`, `intercept = 0.0`, `MaxSymErr = 0.0`) covering Draft Outcome AND Post-Draft Early-Macro Backtest (**GD@14 Lead `61.4%` vs `60.7%` Elo+Side**, **Jungle Start `75.6%` / `79.05%` High-Conf**, **First Dragon `60.4%`**), **bit-for-bit Python === TypeScript === MCP parity** (`40/40` exact ranks across 5 slots, `max prob diff ≤ 0.0005`), **99 automated tests** (`28 pytest` + `71 vitest`), `< 4.00 MB` split-JSON budget (`3.96 MB`), `$0` client-side `< 15 ms` 2-ply AI opponent, read-only JetBrains AI **MCP Server** (`scripts/drift_mcp.py`), plus `.idea/runConfigurations`, `.junie/guidelines.md`, `qodana.yaml` (`2026.3`), GitHub Actions CI, and verified JetBrains IDE/Air/Junie workflow (`docs/jetbrains/`). | [`etl/src/drift_etl/models_and_backtest.py`](../etl/src/drift_etl/models_and_backtest.py), [`etl/src/drift_etl/early_macro_backtest.py`](../etl/src/drift_etl/early_macro_backtest.py), [`etl/src/drift_etl/mcp_server.py`](../etl/src/drift_etl/mcp_server.py), [`web/src/lib/draft-engine.ts`](../web/src/lib/draft-engine.ts), [`web/src/lib/draft-engine.test.ts`](../web/src/lib/draft-engine.test.ts), [`scripts/verify_compliance.py`](../scripts/verify_compliance.py), [`qodana.yaml`](../qodana.yaml), [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), [`docs/jetbrains/`](jetbrains/README.md) |
| **Criterion 2: Design** *(20% · Complete, coherent UX)* | High-contrast **Studio Light + Broadcast Obsidian Dark** dual-theme coaching studio (Jet-Black `#0E1014` architectural top bar, bespoke **Split-Diamond Rift Monolith** brand mark, **44 bespoke geometric pro team crests** with zero third-party trademark hotlinks, custom geometric LoL lane glyphs, dramatic dark obsidian focal spotlights, and Emil Kowalski tactile micro-interactions), responsive 3-column cockpit down to `1024px/lg` (verified at `1440×900`, `1272×800`, and `390×844` with 0 console/network/image errors), 6-step Guided Tour (`▶ Demo`), bilingual glossary (`<Term>`), and Riot LAN-compliant `@media print` Stage Sheet. | [`DESIGN.md`](../DESIGN.md), [`web/src/components/DRiftLogo.tsx`](../web/src/components/DRiftLogo.tsx), [`web/src/components/TacticalPrimitives.tsx`](../web/src/components/TacticalPrimitives.tsx), [`web/src/components/DraftCockpitView.tsx`](../web/src/components/DraftCockpitView.tsx), [`web/src/components/cockpit/OpponentLockInCard.tsx`](../web/src/components/cockpit/OpponentLockInCard.tsx), [`web/src/components/PrepBrief.tsx`](../web/src/components/PrepBrief.tsx) |
| **Criterion 3: Potential Impact** *(20% · Real Cloud9 LoL coach workflow)* | Directly targets Cloud9 Kia's real matchday & series prep: 60s opponent brief + Self-Scout, Hard Fearless pool erosion & Game 4–5 conservation, 2026 decoupled `Side ≠ Pick` Minimax, live opponent pick/flex/counter/2v2/jungler macro intel, private Scrim Intel overrides (`localStorage`), and 1-page printable stage whiteboard. | [`web/src/lib/brief-engine.ts`](../web/src/lib/brief-engine.ts), [`web/src/lib/pro-coach.ts`](../web/src/lib/pro-coach.ts), [`web/src/components/ScrimIntelBar.tsx`](../web/src/components/ScrimIntelBar.tsx), [`web/src/components/StageWhiteboardModal.tsx`](../web/src/components/StageWhiteboardModal.tsx) |
| **Criterion 4: Quality of the Idea** *(20% · Originality & differentiation)* | Moves beyond generic Fearless draft boards by unifying: (1) leak-free **51.70% Top-5 next-action prediction** (`52.97%` G3–5), (2) **live Meta vs. 5-Starter Flex diagnosis** (`TRUE ROSTER FLEX` vs `FAKE FLEX` vs `PLAYER POCKET OFF-ROLE`) + automatic **0–14m Jungler Plan Read**, (3) **Team DNA 2-Ply AI Opponent + Structured Coach Focus / Sparring Scenarios** at `$0`, and (4) **2026 First Selection (`Side ≠ Pick`)**. | [`web/src/lib/draft-engine.ts`](../web/src/lib/draft-engine.ts) (`chooseContextualAiMove`), [`web/src/lib/pro-coach.ts`](../web/src/lib/pro-coach.ts) (`applyCoachFocusOverlay`, `buildOpponentLockInIntel`) |
| **Criterion 5: Presentation** *(20% · Demo video & transparent methodology)* | Dedicated `Proof` tab with live 2026 pro match autoplay, transparent `Methodology` drawer, honest win-model disclosure, `k/n` + 90% Wilson CI receipts on every claim, and ≤3-minute demo video. | [`web/src/components/ProofLab.tsx`](../web/src/components/ProofLab.tsx), [`README.md`](../README.md), [`docs/REQUIREMENTS.md`](REQUIREMENTS.md) |
| **Bonus Prize: Best AI-Powered Workflow Story (`$1,000`)** | Documents real forensic "AI was wrong, we caught it" stories (PvE `DMG%` purge, negative FISTA weight fix, GD@14 `±0s` clock sync, Python===TS bit-for-bit parity, product honesty pivot) alongside verifiable JetBrains IDE + Junie/Air sessions. | [`AI_SHOWCASE.md`](../AI_SHOWCASE.md), [`docs/jetbrains/`](jetbrains/README.md), [`.junie/guidelines.md`](../.junie/guidelines.md) |

---

## 3. One-Command Reproducible Verification

```bash
# 1. Automated compliance + Python (28/28) + Web (71/71) tests + <4MB & zero raw GRID check
python scripts/verify_compliance.py

# 2. TypeScript strict typecheck + production Next.js build
cd web && npx tsc --noEmit && npx vitest run && npm run build
```

Expected result:
- `verify_compliance.py`: **`RESULT: PASS (0 errors, 0 warning(s))`**
- `pytest`: **`27 passed`** (including early-macro zero-leakage & read-only MCP 40/40 parity tests)
- `vitest`: **`71 passed`** (including `40/40` Python===TS golden parity across 5 slots, Game 5 Fearless exhaustion fallback, all 17 causal showcase games & all 44 teams)
- `web/public/data/*.json` uncompressed total: **`3.96 MB`** (`< 4.00 MB` `NFR-02`)
- Raw GRID files committed (`.zst`, `.jsonl`, `meta/*.csv`, `.parquet`, `.sqlite`): **`0`** (`COMP-01`)
