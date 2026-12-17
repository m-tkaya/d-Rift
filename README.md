# DraftEdge

**2026 Pro League of Legends Macro Scouting, Bo5 Hard Fearless Series Planner & Backtest-Parity Live Draft Intelligence**  
Built for the **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends)**.

> **Attribution & Legal Notice:** Match data is provided by GRID (`cloud9esports/stl-hackathon-2026-grid-starter`). DraftEdge is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

---

## Verified 2026 Benchmark Results (Strict Zero-Leakage Rolling-Origin Holdout)

| Metric (Official 2026 GRID Holdout · `n = 444` games / `8,880` draft turns) | Baseline | **DraftEdge V2** |
|---|---:|---:|
| **Next-Action Top-5 Hit Rate** (`Backtest = Live Engine`) | `38.93%` (Patch Meta) | **`52.01%`** (`95% CI [50.96%, 53.04%]`, `+13.08 pp`) |
| **Next-Action Top-1 / Top-3 Hit Rate** | `12.1%` / `27.3%` | **`17.00%` / `38.80%`** |
| **Symmetric Draft Win-Impact LogLoss** (`intercept = 0.0`) | `0.6906` (Map-Side) / `0.6569` (Elo+Side) | **`0.6472`** (`Brier 0.2277`, `MaxSymErr = 0.0`) |
| **2026 Empirical First Selection Decoupling** | — | **Blue `54.7%` vs Red `45.3%`** · **FP `51.4%` vs SP `48.6%`** (`53.8%` Red+FP) |

---

## Core Capabilities (3 Clean Coaching Workspaces + Slide-Over Proof Drawer)

1. **01 Scouting & Matchup (`Single Team` ↔ `vs Opponent`):**
   - Covers all **44 pro teams** across LCS/Americas, LEC/EMEA, LCK, LPL, and International events with **`2026 Active Season`** vs **`2025–2026 All`** dual-era toggles and **7 scenario filters** (`All`, `Blue`, `Red`, `FP`, `SP`, `Red+FP 2026`, `Fearless G3–5`).
   - Authentic 2026 Season 16 telemetry: `Avg GD@14`, `Vision/Min`, `First Turret`, `Dragon Soul`, `0–14m Outer Turret Plates`, `2026 Role Quest` lane-swap-resistant role inference, **active vs. departed former roster separation**, real per-regime **6-Dimension Coach Draft DNA** with empirical league baselines, active-scoped **"How to Win"** cards with **"When Burned / Banned Fallbacks"**, and **clickable `k/n` Evidence Receipts** on every stat.
   - Scenario-synchronized **Summoner's Rift Telestrator (0–14m)** with 4 toggleable tactical layers calibrated to 2026 Season 16 timers (`0:55` camps · `2:55` Scuttle · `8:00` Voidgrubs · `20:00` Baron).
2. **02 Bo5 Series Planner & Fearless Draft Linter:**
   - Interactive 5-Game Hard Fearless series blueprint (`Game 1..5 × 5 Roles`) with `Auto-Fill: Comfort First` and `Save Comfort for G4–5`.
   - Live **Fearless Draft Linter** flagging duplicate burns, high opponent Phase-1 ban risk, and damage skew with **1-click safe unburned swaps**, Opponent Fearless Pool Cliff visualization, and 1-click launch into Game `k` in Live Draft.
3. **03 Live Fearless Draft Arena:**
   - Exact **Backtest = Live Parity** engine with distinct **Ruby `#1 BAN CALL`** (including **FP1 Self-Ban Protection** & `Safe to Ban` badges) vs. **Champagne `#1 PICK CALL`** full-bleed splash-art cards.
   - Strictly symmetric **Draft Win-Impact (`P(A)+P(B) = 100.0%`)** with 6-factor attribution (`Comfort/Form`, `2v2 Synergy`, `Lane Counter`, `Lane GD@14`, `Comp Balance`, `Pool Health`), **Plan A vs. Plan B live diff**, **Honest Empirical 2026 First Selection Brief**, official Cloud9 Kia Bo5 replays, and a **Riot-Compliant 1-Page Printable A4 Stage Sheet** (`@media print`).
4. **Complete Bilingual Support:** English (`en`) default with 100% Turkish (`tr`) parity verified by automated tests.

---

## Repository Structure

```text
draftedge/
├── .idea/runConfigurations/     # Pre-configured JetBrains PyCharm & WebStorm runners
├── AGENTS.md                    # Non-negotiable engineering & hackathon compliance rules
├── AI_SHOWCASE.md               # AI-powered & JetBrains workflow story ($1,000 bonus prize)
├── LICENSE                      # MIT Open-Source License
├── docs/REQUIREMENTS.md         # Traceable FR, NFR, and COMP specification
├── scripts/verify_compliance.py # Automated license, zero-raw-data, and test gatekeeper
├── etl/                         # Python 3.15 GRID ETL, Role-Quest solver & causal backtest
└── web/                         # Next.js 15 + TypeScript Quiet-Luxury coaching web app
```

---

## Quickstart & Compliance Verification

Per hackathon data-licensing rules, raw GRID feeds are **never committed** to this repository. To rebuild the aggregate JSON bundles from scratch, clone the official starter repository **alongside** `draftedge`:

```bash
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
cd ../stl-hackathon-2026-grid-starter
git sparse-checkout set lol meta
```

Run the full automated compliance & test suite from `draftedge/`:

```bash
python scripts/verify_compliance.py
```

Launch the web app locally:

```bash
cd web && npm install && npm run dev
```

---

## License

Released under the [MIT License](LICENSE).
