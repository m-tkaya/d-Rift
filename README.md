# d-Rift

**60-Second Matchup Prep, Bo5 Hard Fearless Series Planning & Decision-First Live Draft Intelligence for Pro League of Legends**  
Built for the **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends)** + **Bonus Prize: Best AI-Powered Workflow Story**.

[![CI & JetBrains Qodana](https://github.com/m-tkaya/d-Rift/actions/workflows/ci.yml/badge.svg)](https://github.com/m-tkaya/d-Rift/actions/workflows/ci.yml)
![Top-5 Accuracy](https://img.shields.io/badge/2026%20Holdout%20Top--5-54.94%25-059669?style=flat-square)
![Fearless G3-5](https://img.shields.io/badge/Ban--Sheet%20Rerank%20Top--5-81.9%25-1D4ED8?style=flat-square)
![GRID Matches](https://img.shields.io/badge/Official%20GRID%20Games-1%2C697%20(44%20Teams)-0E1014?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-95%20Vitest%20%2B%2037%20Pytest%20%2B%2022%20Kotlin%20(154)-059669?style=flat-square)
![Runtime Cost](https://img.shields.io/badge/Runtime%20Cost-%240%20%C2%B7%20Zero%20API%20Keys-0E1014?style=flat-square)
![JetBrains](https://img.shields.io/badge/JetBrains-Kotlin%20IDE%20Plugin%20%2B%20MCP%20%2B%20Qodana%20%2B%20Air-000000?style=flat-square)

> **Product Thesis:** d-Rift finishes a pro LoL coach's opponent prep in 60 seconds, blueprints the full 5-game Hard Fearless series upfront across all **173 legal Patch 16.24.1 champions**, and predicts the opponent's next live draft move with **54.94% Top-5 accuracy** out of 156 pro-seen champions (**GRID-only, zero external Oracle's Elixir/web scraping**; `+16.78 pp` over patch meta; **`60.38%`** on 2025-H2 validation; **62.6% Top-3 / 81.9% Top-5** on pre-match Ban-Sheet Reranking; verified on `8,860` held-out 2026 pro draft turns with zero future leakage) — paired with a native **Kotlin JetBrains IDE Plugin (`jetbrains-plugin/`)** and **6-tool read-only MCP server** at **\$0 runtime cost**.

> **Judge Fast-Path:** See [`docs/JUDGING_MAP.md`](docs/JUDGING_MAP.md) for a 90-second walkthrough across all 5 official judging criteria, [`DESIGN.md`](DESIGN.md) for the bespoke Studio Contrast & Broadcast Obsidian design system, and [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md) + [`AI_SHOWCASE.md`](AI_SHOWCASE.md) for verified PyCharm 2026.3 + JetBrains Air + Qodana evidence.

> **Attribution & Legal Notice:** Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

---

## Visual Tour (Studio Light ☀ & Broadcast Obsidian Dark ☾ · 44 Geometric Pro Team Crests)

| Live Draft — Studio Light Mode (Default) | Live Draft — Broadcast Obsidian Dark Mode |
| :---: | :---: |
| ![d-Rift Live Draft Studio Light Mode](docs/screenshots/01-live-draft-light.png) | ![d-Rift Live Draft Broadcast Obsidian Dark Mode](docs/screenshots/02-live-draft-dark.png) |

<details>
<summary><strong>Preview: 60-Second Matchup Prep Brief, V4.1 Proof Lab (54.94% Top-5 · 81.9% Ban Rerank) & Native PyCharm Kotlin Plugin</strong></summary>

| 60-Second Matchup Prep Brief (Cloud9 Kia vs. LYON) | Proof Lab — V4.1 FISTA Softmax & Ban-Sheet Reranker |
| :---: | :---: |
| ![d-Rift 60-Second Matchup Prep Brief](docs/screenshots/03-prep-brief.png) | ![d-Rift V4 Proof Lab](docs/screenshots/04-proof-v4-reranker.png) |

**Native Kotlin JetBrains IDE Plugin (`jetbrains-plugin/` · PyCharm 2026.3.2):** Live Hard Fearless squiggles, 15-parameter ranked Top-3 `Alt+Enter` safe pivots (`Anivia` / `Mel` / `Hwei`), and the `d-Rift Scout` Tool Window on exported `*.drift.json` Coach Packs:

![d-Rift Native PyCharm Kotlin Plugin](docs/jetbrains/05-pycharm-drift-plugin.png)
*(Chronological v1.0 PyCharm 2026.3.2 capture; current `1.1.0` build verified `Compatible` on IntelliJ IDEA 2025.1.6 & PyCharm 2026.3.2 via JetBrains Plugin Verifier with Web-identical 2-stage 2026 RoFS Minimax & updated Elo `1591 vs 1674`.)*

</details>

---

## Verified Walk-Forward Benchmarks (Zero Future Leakage · Exact Python === TypeScript Parity)

All models and statistics are computed directly from the official GRID starter corpus (`745` LoL series files → `1,697` valid finished games → `1,684` full 20-action drafts · `44` pro teams · `220+` starters · `28` patches · `20` tournaments across `LCS / Americas`, `LEC / EMEA`, and `LCK 2025`):

| Metric (`stl-hackathon-2026-grid-starter`, `v15.x–v16.17`) | Baseline | **d-Rift (Verified)** |
|---|---:|---:|
| **2026 Out-of-Sample Holdout Top-5** (`n = 8,860` turns · `444` games) | `38.16%` (Patch Meta) / `41.76%` (Team Habits) | **`54.94%`** (`95% CI [53.92%, 55.98%]`, `+16.78 pp` · `Top-3 41.55% · Bans 57.3% · P1 Bans 62.7% · Picks 52.6% · Fearless G3–5 54.15% · LL 3.0941 · ECE 7.2%/5.4%`) |
| **2026 Holdout Ban-Sheet Reranker** (`n = 4,430` bans · `3,003` Top-12) | `47.5%` Top-3 / `66.2%` Top-5 (Static Sheet) | **`62.6%` Top-3 (`+15.1 pp`, CI `+13.3..+16.9`) · `81.9%` Top-5 (`+15.7 pp`, CI `+14.0..+17.4`)** |
| **2025-H2 Walk-Forward Validation Top-5** (`n = 8,740` turns) | `41.66%` (Patch Meta) | **`60.38%`** (`+18.72 pp` · `Picks 60.14% · LL 2.8483 · ECE 4.4%/2.7% · Fearless G3–5 59.78%`) |
| **Symmetric Pre-Game + Draft Win Model** (`all w ≥ 0`, `intercept = 0.0`) | `0.6906` (Side) / `0.6516` (Elo+Side, `Acc 66.0%`) | **`LogLoss 0.6491`** (`Brier 0.2259`, `Acc 65.5%`, **`MaxSymErr = 0.0`**) |
| **Post-Draft / Pre-Game Early-Macro Holdout (`n = 885 / 444 / 444`)** | Fair Side / Elo+Side Priors | **GD@14 Lead `61.0%` vs `59.7%` Elo+Side / `57.2%` Side (LL `0.6675` vs `0.6779`) · Jungle Start `75.6%` (ties Side majority; High-Conf `79.05%` vs `76.65%`, LL `0.5538` vs `0.5626`) · First Dragon `60.1%` vs `60.1%` Side (LL `0.6699` vs `0.6745`, High-Conf `70.4%`)** |
| **Python Backtest === Live TS === MCP Parity** (`5` golden slots / `40` ranks) | — | **40/40 Exact Rank Match · Max Prob Diff `≤ 0.0005` (`0.00005` verified · pure-stdlib MCP)** |
| **GRID Telemetry Sync, ETL Speed & Bundle Budget (`NFR-02/03`)** | `< 4.00 MiB` raw / `< 900 KiB` gz / `< 180 s` | **Median GD@14 `±0s` · Rebuild `153.4s` · Public Split JSONs `3.95 MiB` raw / `679 KiB` gz (`173` champs) · First Load JS `348 kB`** |
| **Automated Verification Suite (3 Languages)** | — | **`37/37 pytest` · `95/95 vitest` · `22/22 Kotlin JUnit 5` (**`154` tests**) · `verifier-cli` Compatible · `verify_compliance.py` PASS (`0/0`)** |

### Scientific Honesty: Why Win Probability Is Context, Not the Headline

d-Rift separates **walk-forward fitted statistical models** from **heuristic tactical layers** transparently in both code and UI (`Proof` tab & `Methodology` drawer):

- **Where our model genuinely excels:** Predicting the next professional ban or pick (**`54.94%` Top-5** overall on 2026 holdout across all 156 pro-seen champions, **`60.38%`** on 2025-H2 validation, **`62.7%`** on Phase-1 bans, and **`62.6%` Top-3 / `81.9%` Top-5** on pre-match Ban-Sheet Reranking) — powered by a strictly causal **V4.1 non-negative FISTA Softmax L2** policy (`60 weights ≥ 0` including 6 learned factorized trait-cross comp terms + calibration-aware causal temperature scaling `T=1.01`) with sublinear log transforms and exact Python === TypeScript === MCP parity combining 72-day decayed player comfort, hot-streak form, team/coach habits, active patch-window meta, pure LoLalytics $\Delta_2$ lane counters & 2v2 synergies, and open-role constraint propagation.
- **Where we stay brutally honest:** Our symmetric L2 win-probability model (`LogLoss 0.6491`) beats the fair decoupled pre-game Elo + Side baseline (`0.6516`) only marginally (and trails slightly on binary accuracy `65.5%` vs `66.0%`) — pro game outcomes are dominated by team Elo, map side, player comfort, and lane GD@14, so non-negative L2 shrunk 5 weak outcome terms (including independent `first_pick_order`) cleanly to `0.0`. Similarly, on post-draft early macro, GD@14 Lead beats Elo+Side (`61.0%` vs `59.7%`, LL `0.6675` vs `0.6779`), while Jungle Start overall ties the 2026 Top-start majority (`75.6%`) and gains signal on High-Confidence reads (`79.05%` vs `76.65%`) and LogLoss (`0.5538` vs `0.5626`). Accordingly, Live Draft surfaces win probability as understated pre-game context (with full formula popover) while putting **Enemy Next Move**, **Fearless Pressure**, **Pick Steal Risk (`LOCK NOW / CONTESTED / DELAYABLE`)**, **Opponent Pick Read**, and plain-language **#1 AI Calls** front and center.
- **Heuristic Tactical Layers (Explicitly Labeled):** Multi-Objective Live Pick Comp Guard (`applyCoachPickCompGuard`: true tank frontline, AD/AP + tank-shred vs enemy tanks, waveclear, 0-carry floor, anti-mobility CC, tempo sync, and zero cross-role comfort leakage), Calibrated 2-Ply Team DNA AI Opponent (`chooseContextualAiMove`, `< 15 ms` client-side), structured **Focus / Scenario** tactical overlays (`applyCoachFocusOverlay`), custom `Meta ↔ Comfort` slider overrides (`≠ 50%`), and symmetric Off-Role / Extreme-Comp Guard (`0.0pp` distortion on legal pro comps).

---

## Core Coaching Workflow: `Prep → Series Plan → Live Draft` + `Proof`

1. **60-Second Matchup Prep Brief (`Prep`):**
   - Opens straight into **Cloud9 Kia vs. LYON** (switchable across all 44 teams with bespoke geometric organization crests — zero third-party trademark hotlinks — plus 1-click **"Our Weaknesses"** non-mutating self-scout toggle).
   - Generates **5 plain-language coach calls** (*Ban*, *Protect*, *Side / Order*, *Early Game*, *Fearless*) deterministically from official GRID aggregates (`$0` runtime, zero LLM API keys). Every call carries a clickable `k/n` + 90% Wilson CI evidence chip opening `EvidenceDrawer` match receipts and a 1-click drill-down into Deep Analysis.
   - Local **Scrim Intel** & **Coach Prep Notes** automatically sync to Live Draft, the copied Markdown brief, and the **Riot-Compliant 1-Page Printable Stage Sheet (`@media print`)**.
2. **Bo5 Hard Fearless Series Plan (`Series Plan`):**
   - Plain-language **Opponent Fearless Pool Cliff**, Game 4 targeted-ban coach directive (`formatRolePinchDirective`), and **"Save for Games 4–5"** strategic callout at the top.
   - 5-Game × 5-Role blueprint with `Comfort First` / `Save for G4–5` auto-fill, live Hard Fearless duplicate & ban-risk **Draft Linter** with 1-click swaps, Role Pinch Stress Test, Tier-1 Meta Cliff, and direct **"Open Live Draft →"** launch per game.
3. **Decision-First Live Draft (`Live Draft`):**
   - Exact **2026 First Selection (`Map Side ≠ Pick Order`)** 20-turn schedule + cumulative Hard Fearless Vault.
   - Scoreboard leads with **Enemy Next Move (Top-3 predictor)** + **Live Fearless Pressure (Us/Opp per role)** while demoting pre-game Elo+side win probability to an honest context pill with full formula popover.
   - Dramatic obsidian **#1 AI Call Spotlight** with plain-language 2–3 sentence coaching rationale (raw factor weights inside collapsible `Model factor details`), live **Pick Steal Risk** urgency badge (`LOCK NOW` / `CONTESTED` / `DELAYABLE` across intervening opponent turns), **Focus / Scenario** tactical overlay (`Pinch TOP/JGL/MID/BOT/SUP`, `Early Tempo`, `Late Scaling` + 8 calibrated Team DNA 2-Ply AI sparring scenarios), live **Opponent Pick Read (`OpponentLockInCard`)** unifying Pro Meta vs. 5-Starter Flex verdicts (`TRUE ROSTER FLEX`, `FAKE FLEX`, `PLAYER POCKET OFF-ROLE`, `LOCKED`, `0g ROSTER · META REACH`), WR-calibrated open counters with 1-click lock, ≥1.2× unlocked 2v2 threats with 1-click ban, and automatic **0–14m Jungler Plan Read**, Plan A/B/C branching, `Ctrl+Z` / `Ctrl+Y` smart undo/redo, and a **60-Second Between-Game Transition Modal**.
4. **Proof Lab (`Proof`):**
   - Hero `54.94%` Top-5 accuracy with clean coach-first horizontal comparisons (`+16.8 pp` over Patch Meta, Hard Fearless G3–5 `54.15%`, and 1-line Pre-Match Ban Sheet Re-Ranking `Top-3 62.6% / Top-5 81.9%`), expandable statistical audit drawer (`95% CI`, sample sizes, `LogLoss`, `ECE Top-1/Top-5`, `T=1.01`, `2025-H2` validation, and refitted 5-group causal feature ablation), **Real 2026 Pro Match Autoplay** (~1.2s/turn, powered by precomputed strictly causal `t_train < t_game` traces and match-day historical 5-player rosters via `auditProDraftReplay`), Honest Win-Model Disclosure, GRID Hygiene Funnel (`745 series → 1,697 games → 1,684 clean 20-action drafts`), and 2026 First Selection 2×2 matrix.
5. **Studio Contrast Design System, Dual Theme & Deep Tools:**
   - Bespoke **Split-Diamond Rift Monolith** brand mark + **44 bespoke geometric pro team crests** (zero third-party logo copyright risk) + geometric LoL lane glyphs (`TOP`, `JGL`, `MID`, `BOT`, `SUP`) + 1-click **Studio Light ☀ / Broadcast Obsidian Dark ☾** switcher (`localStorage` persistent) + Emil Kowalski tactile interaction craft.
   - Full research & coaching toolkit: **6-Step Guided Demo (`▶ Demo`)**, **Team Scouting** (5 sub-tabs × 7 scenarios + Season 16 Summoner's Rift Telestrator), **Player Lab** (5-lane H2H, 220+ directory, pure $\Delta_2$ Counter & 2v2 Matrix), **Patch Intel** (28 patches, 20 tournaments), **Match Film Room**, **Global `⌘K` Omni-Search**, and **Methodology Drawer**.

---

## Two-Tier License-Safe Data Architecture (`COMP-01`)

Per the official Cloud9 × GRID starter repository license, raw GRID event feeds (`.jsonl.zst`), `meta/*.csv`, and full per-game corpus mirrors are **never committed** to Git:

1. **Public Web Bundle (`web/public/data/*.json`, `< 4.00 MB`):** Contains strictly statistical aggregates, trained model parameters, 28-patch / 20-tournament summaries, receipt-only match headers, and **4 Cloud9 Kia 2026 showcase series (17 games)** in `showcase_series.json`. See [`web/public/data/NOTICE.md`](web/public/data/NOTICE.md) for the explicit GRID Hackathon Data License boundary.
2. **Optional Local Full-Corpus Drill-Down (`web/.local-data/match_film.json`, gitignored):** Generated locally when running the ETL against a sibling checkout of `stl-hackathon-2026-grid-starter`, unlocking all `1,697` individual 20-turn match box scores inside the Film Room. Append `?public=1` to simulate the public Vercel showcase mode locally.

---

## Repository Structure

```text
d-rift/
├── .github/workflows/ci.yml     # Automated 37 pytest, 95 vitest, 22 Kotlin JUnit 5, Next.js build, plugin verifier, compliance & Qodana CI
├── jetbrains-plugin/            # Native Kotlin IntelliJ/PyCharm IDE plugin (*.drift.json linter, Alt+Enter pivots & d-Rift Scout Tool Window)
├── examples/                    # Ready-to-inspect sample Coach Pack (`c9-vs-lyon-bo5.drift.json`) for IDE quick-fix demo
├── .idea/                       # JetBrains PyCharm & WebStorm project & 6 runConfigurations (incl. MCP)
├── .junie/guidelines.md         # JetBrains Junie / Air spec-driven guardrails
├── qodana.yaml                  # JetBrains Qodana static analysis configuration
├── AGENTS.md                    # Non-negotiable engineering & hackathon compliance constitution
├── AI_SHOWCASE.md               # Honest AI workflow story & forensic audit log ($1,000 bonus)
├── DESIGN.md                    # Direction C Studio Contrast + Broadcast Obsidian design tokens
├── PRODUCT.md                   # Durable product truth, constraints & operating context
├── LICENSE                      # MIT Open-Source License
├── docs/JUDGING_MAP.md          # 90-second judge verification map across all 5 official criteria
├── docs/REQUIREMENTS.md         # Traceable COMP, FR, and NFR specification
├── docs/jetbrains/              # Authentic JetBrains PyCharm 2026.3, Air & Qodana evidence pack
├── docs/screenshots/            # Verified live rendered UI screenshots (Light & Dark modes)
├── scripts/drift_mcp.py         # Read-only stdio MCP server for PyCharm / JetBrains AI / Junie ($0)
├── scripts/verify_compliance.py # Automated license, <4MB NFR-02, non-negativity & test gate
├── etl/                         # Python 3.12+ GRID ETL, causal Role-Quest solver, FISTA ML & MCP
└── web/                         # Next.js 15 + TypeScript coaching web app
```

---

## Quickstart & Automated Compliance Verification

Clone this repository and (optionally, to rebuild bundles from raw `.jsonl.zst` feeds) clone the official GRID starter dataset **alongside** `d-rift` (never inside it):

```bash
git clone https://github.com/m-tkaya/d-Rift.git
cd d-Rift

# Optional: clone official GRID starter dataset as a sibling directory to rebuild ETL from scratch
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
cd ../stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta && cd ../d-Rift
```

Install Python ETL dependencies (`Python 3.12+`), optionally rebuild aggregates, and run the automated compliance & test gates (`37/37 pytest` [`36 passed, 1 skipped` when optional `../stl-hackathon-2026-grid-starter` is absent] + `95/95 vitest` via `verify_compliance.py`, plus `22/22 Kotlin` via Gradle on JDK 21 — `154` total tests, `< 4.00 MiB` raw / `< 900 KiB` gzipped, zero raw GRID leakage, non-negative symmetric weights):

```bash
python -m venv etl/.venv
# Windows PowerShell: etl\.venv\Scripts\Activate.ps1  |  macOS/Linux: source etl/.venv/bin/activate
pip install -e "./etl[dev]"

# Optional: rebuild public aggregates + gitignored local Film Room cache (~2-3 min)
PYTHONPATH=etl/src python -m drift_etl.build_all --data-dir ../stl-hackathon-2026-grid-starter

# Run automated compliance & Python + Web test gate
python scripts/verify_compliance.py

# Run native Kotlin JetBrains IDE plugin tests & build .zip (requires JDK 21)
cd jetbrains-plugin && ./gradlew test buildPlugin --no-daemon
```

### Connect d-Rift to JetBrains PyCharm AI Assistant / Junie via Read-Only MCP (`$0`)

d-Rift ships a pure-Python stdlib (zero third-party/NumPy runtime imports), read-only JSON-RPC 2.0 **Model Context Protocol (MCP)** server (`scripts/drift_mcp.py`, backed by `etl/src/drift_etl/mcp_server.py` + `policy_core.py`) exposing 6 deterministic coaching tools directly inside JetBrains AI / Junie / Claude (`list_teams`, `scout_matchup`, `fearless_role_pinch`, `predict_draft_turn` with exact `40/40` golden parity + Pick Steal Risk, `lookup_champion_intel`, and `get_validation_proof`):

```json
{
  "mcpServers": {
    "d-rift-scouting": {
      "command": "python",
      "args": ["scripts/drift_mcp.py"]
    }
  }
}
```

Run the web application locally (works immediately out of the box with the precomputed `< 4 MB` public aggregates):

```bash
cd web && npm install && npm run dev
```

---

## License

Original source code is released under the [MIT License](LICENSE).

> **Data License Carve-Out:** Precomputed statistical aggregates, model coefficients, and showcase draft excerpts in [`web/public/data/`](web/public/data/NOTICE.md) are derived from the official `cloud9esports/stl-hackathon-2026-grid-starter` dataset strictly for **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026** demonstration and judging. Those derived data files are **excluded** from the MIT license and remain governed by the proprietary Cloud9 / GRID Hackathon Data License (non-commercial, Hackathon Period only; see [`web/public/data/NOTICE.md`](web/public/data/NOTICE.md)).
