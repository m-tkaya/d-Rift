# DraftEdge V3

**2026 Pro League of Legends Macro Scouting, Player & Matchup Lab, Bo5 Hard Fearless Planner & Exact-Parity Live Draft Intelligence**  
Built for the **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends)** + **Bonus Prize: Best AI-Powered Workflow Story**.

> **Attribution & Legal Notice:** Match data is provided by GRID (`cloud9esports/stl-hackathon-2026-grid-starter`). DraftEdge is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

---

## Verified Walk-Forward Benchmarks (Zero Future Leakage · Exact Python===TS Parity)

| Metric (Official GRID LoL Corpus · `745` series · `1,697` finished games) | Baseline | **DraftEdge V3** |
|---|---:|---:|
| **2025-H2 Walk-Forward Validation Top-5** (`n = 8,740` draft turns) | `41.66%` (Patch Meta) | **`55.09%`** (`95% CI [54.03%, 56.15%]`, `+13.43 pp`) |
| **2026 Out-of-Sample Holdout Top-5** (`n = 8,859` turns · `444` games) | `38.37%` (Patch Meta) | **`51.98%`** (`Top-1 16.82% · Top-3 37.89%`, `+13.61 pp`) |
| **Non-Negative Symmetric Win-Impact LogLoss** (`all w ≥ 0`, `intercept = 0.0`) | `0.6906` (Map-Side) / `0.6502` (Elo+Side) | **`0.6484`** (`Brier 0.2259`, `Acc 66.0%`, **`MaxSymErr = 0.0`**) |
| **Python Backtest === Live TypeScript Engine Parity** (`3` golden slots / `24` ranks) | — | **24/24 Exact Rank Match · Max Prob Diff `≤ 0.00015`** |
| **GRID Telemetry Sync & Lean Data Budget (`NFR-02`)** | `< 4.00 MB` limit | **Median GD@14 Delta `±0s` · Total Split JSONs `3.93 MB`** |

---

## Four Coaching Workspaces + Slide-Over Backtest Proof Drawer

1. **Overview Command Center (`Home`):**
   - Instant matchup launcher across **44 pro teams** (`LCS / Americas`, `LEC / EMEA`, `LCK`), **Tier-1 2026 Elo Leaderboard**, **Team-Capped Tier-1 2026 Patch Priority Meta** (`Orianna`, `Varus`, `Jarvan IV`, `Nocturne`, `Bard`, `Nautilus`), **Direct Head-to-Head Matchup Snapshot**, and **1-Click Copy Executive Coach Brief**.
2. **Team Scouting (`5 Clean Sub-Tabs` + `7 Scenario Filters`):**
   - `2026 Active Season` vs `2025–2026 All` era toggle, **Head-to-Head Matchup History**, **Fearless Game 1–2 vs Game 3–5 Strategy Shift**, verified 2026 & 2025 **6-Dimension Coach Draft DNA** (`Reapered`, `Inero`, `Thinkcard`, `Spawn`, `Dylan Falco`, `kkOma`, `KIM`, etc.), starter-scoped **Priority Denials** with **"When Burned / Banned Fallbacks"**, and clickable `k/n` **Evidence Receipts**.
   - **Season 16 Summoner's Rift Telestrator (`0:55` camps · `2:55` Scuttle · `8:00` Voidgrubs · `20:00` Baron)** displaying **real 5-waypoint 2D jungle pathing polylines (`0:55–3:30`)**, **Warding & Vision Discipline** (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens Swap`), **Baron Power Play & Major-Lead Closeout% / Deficit Comeback%**, and **2-Player Kill-Assist Synergy Network** (`killAssistsReceivedFromPlayer`).
3. **Player, Lane & Matchup Lab (`3 Modes`):**
   - **5-Lane Head-to-Head:** Uniform-baseline (`50`) 6-axis RadarChart with **real-unit hover tooltips**, 13 verified GRID laning/vision/combat metrics (zero PvE `DMG%`), and Contested Shared Champion detection.
   - **Global Player Directory (`220` Pro Starters):** Filter by role, league (`LCS / Americas`, `LEC / EMEA`, `LCK`), and `Tier-1 Only` toggle, sortable across `GD@14`, `GPM`, `CS/m`, `Control Wards/g`, `Solo Kills/g`, `KP%`, `KDA`, and `Vision/m`.
   - **Champion Counter & 2v2 Matrix:** Search any champion to inspect Elo-deconfounded lane counters (`GD@14` + win edge + `n`) and top 2v2 co-pick synergy pairs.
4. **Bo5 Hard Fearless Planner + Live Draft Arena:**
   - **Bo5 Series Blueprint:** 5-Game × 5-Role Hard Fearless planner with `Comfort First` / `Save for G4–5` auto-fill, live duplicate/ban-risk linter with 1-click swaps, Opponent Comfort Cliff, and **Role-by-Role Tier-1 Meta Cliff** (`Games 1 → 5`), launching directly into Live Draft with an active **Bo5 Blueprint Checklist**.
   - **Live Draft Arena:** Exact Python===TS backtested recommendations, distinct Ruby `#1 BAN CALL` (with FP1 self-ban protection) vs Champagne `#1 PICK CALL` (with risky Phase-1 blind warnings), **20-Turn Pro Bo5 Replay Scrubber** comparing DraftEdge Top-5 live against actual pro coaches, strictly symmetric Win-Impact with G3–5 FP1 decay, Plan A vs B diff, `Ctrl+Z` undo, single-slot clear, stop-at-`0s` clock, and a **Riot-Compliant 1-Page Printable A4 Stage Sheet** (`@media print`).
   - **100% Bilingual (`EN` / `TR`)** verified by automated Vitest dictionary-parity checks.

---

## Repository Structure

```text
draftedge/
├── .idea/                       # JetBrains PyCharm & WebStorm project & runConfigurations
├── .junie/guidelines.md         # JetBrains Junie spec-driven guardrails
├── AGENTS.md                    # Non-negotiable engineering & hackathon compliance rules
├── AI_SHOWCASE.md               # Forensic V2→V3 AI & JetBrains workflow story ($1,000 bonus)
├── LICENSE                      # MIT Open-Source License
├── docs/REQUIREMENTS.md         # Traceable FR, NFR, and COMP specification
├── scripts/verify_compliance.py # Automated license, <4MB NFR-02, non-negativity & test gate
├── etl/                         # Python 3.15 GRID ETL, causal Role-Quest solver & FISTA ML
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

Run the full automated compliance & test suite (`13/13 pytest` + `9/9 vitest` + `< 4.0 MB` + zero raw GRID checks) from `draftedge/`:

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
