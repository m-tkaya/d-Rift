# DraftEdge

**2026 Pro League of Legends Macro Scouting, Player & Film Studio, Bo5 Hard Fearless Planner & Context-Aware Live Draft Intelligence**  
Built for the **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends)** + **Bonus Prize: Best AI-Powered Workflow Story**.

> **Attribution & Legal Notice:** Match data is provided by GRID. DraftEdge is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

---

## Verified Walk-Forward Benchmarks (Zero Future Leakage · Exact Python === TypeScript Parity)

All models and statistics are computed directly from the official GRID starter corpus (`745` LoL series files → `1,697` valid finished games · `44` pro teams · `220+` starters · `28` patches · `20` tournaments across `LCS / Americas`, `LEC / EMEA`, and `LCK 2025`):

| Metric (`stl-hackathon-2026-grid-starter`, `v15.x–v16.17`) | Baseline | **DraftEdge (Verified)** |
|---|---:|---:|
| **2025-H2 Walk-Forward Validation Top-5** (`n = 8,740` draft turns) | `41.66%` (Patch Meta) | **`55.09%`** (`95% CI [54.03%, 56.15%]`, `+13.43 pp`) |
| **2026 Out-of-Sample Holdout Top-5** (`n = 8,859` turns · `444` games) | `38.37%` (Patch Meta) | **`51.98%`** (`Top-1 16.82% · Top-3 37.89% · G3–5 52.92%`, `+13.61 pp`) |
| **Symmetric Elo-Deconfounded Win Projection** (`all w ≥ 0`, `intercept = 0.0`) | `0.6906` (Side) / `0.6502` (Elo+Side) | **`LogLoss 0.6481`** (`Brier 0.2258`, `Acc 65.5%`, **`MaxSymErr = 0.0`**) |
| **Python Backtest === Live TypeScript Engine Parity** (`3` golden slots / `24` ranks) | — | **24/24 Exact Rank Match · Max Prob Diff `≤ 0.00015`** |
| **GRID Telemetry Sync & Public Bundle Budget (`NFR-02`)** | `< 4.00 MB` limit | **Median GD@14 Delta `±0s` · Public Split JSONs `3.98 MB`** |
| **Automated Verification Suite** | — | **`13/13 pytest` · `16/16 vitest` · `verify_compliance.py` PASS (`0/0`)** |

### Scientific Honesty: Fitted ML vs. Heuristic Tactical Layers

DraftEdge separates **walk-forward fitted statistical models** from **heuristic tactical layers** transparently in both code and UI (`Backtest & Proof` drawer):

- **Walk-Forward Fitted & Parity-Verified (`50%` Balanced Default):**
  - *20-Turn Next-Action Policy:* Exact Python === TypeScript log-linear policy (`51.98%` 2026 holdout Top-5) combining 72-day decayed player affinity, hot form, team/coach habits, patch-window meta, pure LoLalytics $\Delta_2$ lane counters & 2v2 synergies, and open-role constraint propagation.
  - *Symmetric Win Projection (`LogLoss 0.6481`):* Pure-NumPy FISTA non-negative standardized L2 logistic regression (`P(A,B) + P(B,A) === 1.0000`). Active fitted weights: `elo_diff_400 (+2.1502)`, `map_side_blue (+0.1010)`, `first_pick_order (+0.0288)`, `comfort_form (+0.3023)`, `lane_gd14 (+0.0322)`. Zero-signal outcome terms (`duo_synergy`, `lane_counter`, `comp_structure`, `fearless_pool_health`) were shrunk honestly to `0.0` by L2 regularization — team Elo + side + player comfort + lane GD@14 dominate out-of-sample match outcomes, while $\Delta_2$ counters & 2v2 synergies power draft prediction and AI sparring.
- **Heuristic Tactical Layers (Explicitly Labeled in UI):**
  - *2-Ply Context-Aware AI Opponent (`chooseContextualAiMove`):* Zero blind historical ban repetition — enforces a hard Phase-2 open-role gate, reads user setup bans, breaks live 2v2 combos, protects AI's locked laners & comp archetype, applies role-scoped WR-calibrated roster comfort, and runs 2-ply minimax lookahead on picks in `< 15 ms` (client-side, **\$0** runtime, zero LLM API keys).
  - *Custom `Meta ↔ Comfort` Slider Overrides (`≠ 50%`):* Exact `1.0×` backtest parity at `50%`; widens symmetrically to `0.15×–1.85×` with WR-quality gating (`Low WR` trap discounting & `<5%` stale-patch damping) when coaches intentionally lean Meta or Comfort.
  - *Symmetric Off-Role / Extreme-Comp Guard:* Adds `0.0pp` distortion on legal pro comps while penalizing unplayed off-roles (`Jinx Jungle`) or 5-AD / 0-Frontline breakdowns symmetrically in live stress testing.

---

## Five Integrated Coaching Workspaces + Intelligence Drawers

1. **Overview Command Center (`Home`):**
   - Full-bleed champion splash hero with instant matchup switcher across **44 pro teams** (`LCS / Americas`, `LEC / EMEA`, `LCK`), **3 One-Click Guided Coach Workflows** (*Live Draft vs AI*, *20-Turn AI Audit: C9 vs LYON G1*, *2026 First Selection Red + FP Slice*), Tier-1 Patch Meta Podium, Live Patch Shift risers/fallers, and 5v5 Recent Pro Draft Feed.
2. **Team Scouting (`5 Sub-Tabs` × `7 Scenario Filters`):**
   - `2026 Active Season` vs `2025–2026 All` era toggle, **Head-to-Head Matchup History**, **GOL.gg-style `Role Pick Priority (Avg Slot 1–5)`** & **`Team Average Gold Curve (0m–30m)`**, **Fearless Game 1–2 vs Game 3–5 Strategy Shift**, split-verified **6-Dimension Coach Draft DNA** (including Cloud9 Kia's 2026 Split 3 `IWillDominate / Veigar v2` regime and active `Thanatos / Blaber / Loki / Tactical / Vulcan` roster with departed `APA / Zven` separated cleanly), pinned **Coach Prep Notes**, and clickable `k/n` **Evidence Receipts**.
   - **Season 16 Summoner's Rift Telestrator (`0:55` camps · `2:55` Scuttle · `8:00` Voidgrubs · `20:00` Baron):** Real 5-waypoint 2D jungle pathing polylines (`0:55–3:30`), **Warding & Vision Discipline** (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens Swap`), **Baron Power Play & Closeout% / Comeback%**, and **2-Player Kill-Assist Synergy Network**.
3. **Player, Lane & Matchup Lab (`3 Modes`):**
   - **5-Lane Head-to-Head:** Uniform-baseline 6-axis radar with real-unit tooltips, 13 verified GRID laning/vision/combat metrics (zero bogus PvE `DMG%`), and inline **Season & Tournament Champion Splits**.
   - **Global Player Directory (`220+` Pro Starters):** Searchable, sortable across `GD@14`, `GPM`, `CS/m`, `Control Wards/g`, `Solo Kills/g`, `KP%`, `KDA`, and `Vision/m`.
   - **Pure LoLalytics $\Delta_2$ Counter & 2v2 Synergy Matrix:** Search any champion for Elo- and champion-strength-deconfounded counters and 2v2 co-pick duos.
4. **Bo5 Hard Fearless Series Planner:**
   - 5-Game × 5-Role Hard Fearless planner (`Comfort First` / `Save for G4–5`), live duplicate/ban-risk **Draft Linter** with 1-click swaps, Opponent Comfort Cliff, and **Role-by-Role Tier-1 Meta Cliff** launching directly into Live Draft.
5. **Full-Stage Live Draft Arena + Riot-Compliant Printable Stage Sheet:**
   - Exact **2026 First Selection (`Map Side ≠ Pick Order`)** 20-turn schedule + Hard Fearless Vault, **Context-Driven 2-Ply AI Opponent** (assign any of the 44 teams to the AI in 1 click!), **20-Turn Pro Draft Audit** (causal Turn 1–20 AI vs. Pro Stage Reality with Top-5 Hit Rate & 3 clickable Turning Points), **Role-Scoped Roster Fit Badges** (`Proven Comfort`, `Low WR`, `0g Meta Reach`, `Off-Meta`), interactive `Meta ↔ Comfort` slider, side-by-side **Comp Profile** (`Early/Mid/Late`, `AD/AP%`, `Frontline`, `Engage`), **Coach Prep Notes** (`localStorage`), Plan A vs B branching, `Ctrl+Z` smart undo, and a **1-Page Printable A4/Letter Stage Reference Sheet (`@media print`)**.
6. **Global Omni-Search (`Ctrl+K`), Patch & Tournament Meta Drawer & Champion Film Room:**
   - Typo-tolerant (`fakre → Faker`, `oriana → Orianna`), slang/tag-aware (`c9`, `g2 t1`, `g2 vs lyon`, `j4`, `ksante`, `c9 ban`, `lyon red`, `t1 g3`) command palette spanning all 44 teams, 220+ players, 155+ champions, 20 tournaments, and 1,697 matches — plus **Patch & Tournament Meta Shift Drawer** (`Drafter.lol` Draft Order `1–10` & `Prolytics` True Blind Picks) and **Champion Film Room** with graceful **Public Showcase Mode** aggregate fallbacks.
   - **100% Bilingual (`EN` / `TR`)** with zero runtime API keys (**\$0** hosting cost).

---

## Two-Tier License-Safe Data Architecture (`COMP-01`)

Per the official Cloud9 × GRID starter repository license, raw GRID event feeds (`.jsonl.zst`), `meta/*.csv`, and full per-game corpus mirrors are **never committed** to Git:

1. **Public Web Bundle (`web/public/data/*.json`, `3.98 MB < 4.00 MB`):** Contains strictly statistical aggregates, trained model parameters, 28-patch / 20-tournament summaries, and `17` Cloud9 Kia 2026 Bo5 showcase replays (`showcase_series.json`) so the hosted web app delivers 100% of scouting, ML, 2-Ply AI sparring, and 20-Turn Audit workflows with zero licensing risk.
2. **Optional Local Full-Corpus Drill-Down (`web/.local-data/match_film.json`, gitignored):** Generated locally when running the ETL against a sibling checkout of `stl-hackathon-2026-grid-starter`, unlocking all `1,697` individual 20-turn match box scores inside the Film Room. Append `?public=1` to the local URL to simulate the exact public Vercel showcase mode locally.

---

## Repository Structure

```text
draftedge/
├── .idea/                       # JetBrains PyCharm & WebStorm project & runConfigurations
├── .junie/guidelines.md         # JetBrains Junie spec-driven guardrails
├── AGENTS.md                    # Non-negotiable engineering & hackathon compliance constitution
├── AI_SHOWCASE.md               # V1→V5.2 AI-powered & JetBrains workflow story ($1,000 bonus)
├── LICENSE                      # MIT Open-Source License
├── docs/REQUIREMENTS.md         # Traceable COMP, FR, and NFR specification
├── scripts/verify_compliance.py # Automated license, <4MB NFR-02, non-negativity & test gate
├── etl/                         # Python 3.15 GRID ETL, causal Role-Quest solver & FISTA ML
└── web/                         # Next.js 15 + TypeScript Modern Esports Studio web app
```

---

## Quickstart & Automated Compliance Verification

Clone the official GRID starter dataset **alongside** `draftedge` (never inside it) to rebuild all bundles from raw `.jsonl.zst` feeds:

```bash
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
cd ../stl-hackathon-2026-grid-starter
git sparse-checkout set lol meta
```

Rebuild ETL + run the full automated compliance & verification suite (`13/13 pytest`, `16/16 vitest`, `< 4.00 MB`, zero raw GRID leakage, non-negative symmetric weights):

```bash
python scripts/verify_compliance.py
```

Run the web application locally:

```bash
cd web && npm install && npm run dev
```

---

## License

Released under the [MIT License](LICENSE).
