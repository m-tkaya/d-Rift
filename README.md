# d-Rift

Draft preparation and live draft support for professional League of Legends coaches.

A pro coach has 60 seconds between two games to decide what to ban, which side to take and which champions are still left. d-Rift turns official GRID match data into that decision: who to ban, whom to protect and what to pick next, for all 44 teams in the data. In a test on 444 games from 2026 that the model had not seen, the champion the pros really picked or banned was among its five suggestions 58.57% of the time.

**[Try it live](https://d-rift.vercel.app)** (free, no login) · [90-second tour for judges](docs/JUDGING_MAP.md) · [How we built it with AI](AI_SHOWCASE.md)

<!-- Demo video: put the link on the line above once it is public. -->

Built for the **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026**, Category 2 (League of Legends) and the bonus prize for the best AI-powered workflow story.

> **Attribution & Legal Notice:** Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

---

## Visual Tour (Studio Light ☀ & Broadcast Obsidian Dark ☾ · 44 Geometric Pro Team Crests)

| Live Draft — Studio Light Mode (Default) | Live Draft — Broadcast Obsidian Dark Mode |
| :---: | :---: |
| ![d-Rift Live Draft Studio Light Mode](docs/screenshots/01-live-draft-light.png) | ![d-Rift Live Draft Broadcast Obsidian Dark Mode](docs/screenshots/02-live-draft-dark.png) |

<details>
<summary><strong>Preview: 60-Second Prep Brief, Bo3 / Bo5 Hard Fearless Series Plan, V4.6 Proof Lab & Native PyCharm Kotlin Plugin</strong></summary>

| 60-Second Matchup Prep Brief (Cloud9 Kia vs. LYON) | Bo5 Hard Fearless Series Plan (Monte Carlo & Scrim Rx) |
| :---: | :---: |
| ![d-Rift 60-Second Matchup Prep Brief](docs/screenshots/03-prep-brief.png) | ![d-Rift Bo5 Series Plan](docs/screenshots/05-series-plan.png) |

| Proof Lab — V4.6 FISTA Softmax + Residual GBDT & Ban-Sheet Reranker | Native PyCharm Kotlin Plugin (`*.drift.json` live capture; `.drift` DSL verified via 12 PSI tests) |
| :---: | :---: |
| ![d-Rift V4.6 Proof Lab](docs/screenshots/04-proof-v4-reranker.png) | ![d-Rift Native PyCharm Kotlin Plugin](docs/jetbrains/05-pycharm-drift-plugin.png) |

**Native Kotlin JetBrains IDE Plugin (`jetbrains-plugin/` · PyCharm 2026.3.2 & IntelliJ IDEA 2025.1+):** Custom **`.drift` DSL language support** (`DumbAware` `LexerBase` + error-reporting `PsiParser` + PSI nodes + `SyntaxHighlighter` + `ColorSettingsPage` + `StructureView` + offline `Annotator` + leaf-token Gutter Markers + Fearless-aware 173-champ `Ctrl+Space` autocomplete handling `K'Sante`/`Lee Sin`/`Dr. Mundo`/`Nunu & Willump` cleanly) alongside `*.drift.json` Coach Pack inspection, standalone bundled 44-team + 173-champ offline data inside the `.zip`, 15-parameter ranked Top-3 & multi-slot `Alt+Enter` safe pivots (`Anivia` / `Aurora` / `Ziggs` in `1.1.0`, with strict `0W-2L+` trap demotion), and the live `d-Rift Scout` Tool Window *(chronological v1.0 `*.drift.json` PyCharm capture above; current `1.1.0` build verified `Compatible` via JetBrains Plugin Verifier with `48/48` Kotlin tests passing on Gradle 9.2.1 / JDK 21+, including `12` IntelliJ `BasePlatformTestCase` `.drift` DSL PSI tests).*

</details>

---

## Why It Exists and What It Does

[![Live Demo](https://img.shields.io/badge/Live%20Demo-d--rift.vercel.app-2563EB?style=flat-square&logo=vercel)](https://d-rift.vercel.app)
[![CI & JetBrains Qodana](https://github.com/m-tkaya/d-Rift/actions/workflows/ci.yml/badge.svg)](https://github.com/m-tkaya/d-Rift/actions/workflows/ci.yml)
![Top-5 Accuracy](https://img.shields.io/badge/2026%20Holdout%20Top--5-58.57%25-059669?style=flat-square)
![Ban-Sheet Rerank](https://img.shields.io/badge/Ban--Sheet%20Rerank%20Top--5-83.4%25%20(68.8%25%20cov)-1D4ED8?style=flat-square)
![GRID Matches](https://img.shields.io/badge/Official%20GRID%20Games-1%2C697%20(44%20Teams)-0E1014?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-304%20Vitest%20%2B%20100%20E2E%20%2B%2063%20Pytest%20%2B%2048%20Kotlin%20(515)-059669?style=flat-square)
![Runtime Cost](https://img.shields.io/badge/Runtime%20Cost-%240%20%C2%B7%20Zero%20API%20Keys-0E1014?style=flat-square)
![JetBrains](https://img.shields.io/badge/JetBrains-Kotlin%20IDE%20Plugin%20%2B%2010--Tool%20MCP%20%2B%20Qodana%20%2B%20Air-000000?style=flat-square)

**Why d-Rift Exists (October 3, 2026 — LCS Split 3 Playoffs, Patch `16.17`):** Cloud9 Kia chose **Red-Side First Pick** under Riot's decoupled 2026 First Selection rule, crushed Game 1 with a **`+1,828 GD@14`** early lead — and still lost the Hard Fearless Bo5 **`1–3`** to LYON as twenty, then thirty burned champions eroded late-series comfort pools. Between games, a pro LoL coaching staff has **60 seconds backstage** to decide Side vs. Pick Order, spot which enemy lane is one ban away from collapsing, and read the opponent's next pick without guessing.

**Product Thesis:** d-Rift finishes a pro LoL coach's opponent prep in 60 seconds, blueprints full **Bo3 & Bo5 Hard Fearless** series upfront across all **173 legal DataDragon `16.24.1` champions** (`154` picked + `2` banned-only `Darius`/`Graves` = `156` observed in the official GRID corpus through **`v16.17`**, `2026-10-13`, plus `17` zero-pick champions), and predicts the opponent's next live draft move with **58.57% Top-5 accuracy** (`18.3×` vs random; **GRID-only, zero external Oracle's Elixir/web scraping**; **`+7.15 pp`** net scouting lift over a fair fitted **Patch-Meta + Open-Role** baseline [`51.42%`, LL `3.1856 → 2.9423`] and `+19.60 pp` over uncalibrated raw patch meta [`38.97%`]; **`61.25%`** on 2025-H2 validation; **63.7% Top-3 / 83.4% Top-5** on pre-match Ban-Sheet Reranking conditional on `68.8%` Top-12 coverage; verified on `8,860` held-out 2026 pro draft turns with zero future leakage) — paired with a standalone offline **Kotlin JetBrains IDE Plugin (`jetbrains-plugin/`)** and **10-tool pure-stdlib read-only MCP server** at **\$0 runtime cost**.

More detail: [`DESIGN.md`](DESIGN.md) for the design system, [`docs/jetbrains/junie-sessions.md`](docs/jetbrains/junie-sessions.md) for the PyCharm, JetBrains Air and Qodana sessions.

---

## Verified Walk-Forward Benchmarks (Zero Future Leakage · Exact Python === TypeScript Parity)

All models and statistics are computed directly from the official GRID starter corpus (`745` LoL series files → `1,697` valid finished games → `1,684` full 20-action drafts · `44` pro teams · `210` unique starters / `220` team-role slots · `28` patches · `20` tournaments across `LCS / Americas`, `LEC / EMEA`, and `LCK 2025`):

| Metric (`stl-hackathon-2026-grid-starter`, `v15.x–v16.17`) | Baseline | **d-Rift (Verified)** |
|---|---:|---:|
| **2026 Out-of-Sample Holdout Top-5** (`n = 8,860` turns · `444` games) | `51.42%` Fitted Meta+Open-Role (`LL 3.1856`) / `42.35%` Team Habits / `38.97%` Raw Meta | **`58.57%`** (`95% CI [57.55%, 59.63%]`, **`+7.15 pp` vs Meta+Role** / `+19.60 pp` vs Raw Meta · `18.3×` vs random · `Top-1 20.21% · Top-3 44.16% · Bans 59.0% · P1 Bans 64.4% · Picks 58.2% · Fearless G3–5 58.02% · LL 2.9423 · ECE 5.2%/2.65%`) |
| **2026 Holdout Ban-Sheet Reranker** (`n = 4,430` bans · `3,048` Top-12 = `68.8%` coverage) | `48.2%` Top-3 / `66.5%` Top-5 (Static Sheet) | **`63.7%` Top-3 (`+15.5 pp`, CI `+13.6..+17.3`) · `83.4%` Top-5 (`+16.9 pp`, CI `+15.1..+18.6`)** |
| **2025-H2 Walk-Forward Validation Top-5** (`n = 8,740` turns) | `41.38%` (Raw Meta) / `55.34%` (Fitted Meta+Role) | **`61.25%`** (`Picks 61.81% · Fearless G3–5 61.44% · LL 2.8068 · ECE 3.2%/1.7%`) |
| **Symmetric Pre-Game + Draft Win Model & `B=24` Block-Bootstrap** (`15` features: `8` active / `7` zeroed; `all w ≥ 0`, `intercept = 0.0`) | `0.6906` (Side) / `0.6516` (All 2026 Elo+Side) / `0.6415` (**Pre-Draft Only** WHR+SRS+PlayerElo+Form+Side) | **All 2026 (`n=444`): `LogLoss 0.6381` (`Brier 0.2213`, `Outcome ECE 4.75%`, `Acc 66.0%`, `B=24` Ens `0.6371`, vs Elo+Side CI `[-0.0275, -0.0015]`, vs Pre-Draft-Only CI `[-0.0071, +0.0002]`, mean 90% CI `8.49pp`) · Tier-1 2026 (`n=400`): `LogLoss 0.6369` vs `0.6400` Pre-Draft-Only / `0.6532` Elo+Side (`Outcome ECE 3.34%`, `Acc 65.3%`, `B=24` Ens `0.6358`) · `MaxSymErr = 0.0`** |
| **Post-Draft / Pre-Game Early-Macro Holdout (`n = 885 / 444 / 444`)** | Fair Side / Elo+Side Priors | **GD@14 Lead `61.0%` vs `59.7%` Elo+Side / `57.2%` Side (LL `0.6675` vs `0.6779`) · Jungle Start `75.6%` (ties Side majority; High-Conf `79.05%` vs `76.65%`, LL `0.5538` vs `0.5626`) · First Dragon `60.1%` vs `60.1%` Side (LL `0.6699` vs `0.6745`, High-Conf `70.4%` on `n=27` / `6.1%` cov; `2025-H2` LL `0.6615` vs `0.6608`)** |
| **Python Backtest === Live TS === MCP Parity** (`5` golden slots / `40` ranks) | — | **40/40 Exact Rank Match · Max Prob Diff `≤ 0.0005` (`pure-stdlib zero-NumPy 10-tool MCP + V4.6 Fearless Full-Vocab Phase-Split Residual GBDT`)** |
| **GRID Telemetry Sync, ETL Speed & Bundle Budget (`NFR-02/03`)** | `< 4.00 MiB` raw / `< 900 KiB` gz / `< 180 s` | **Median GD@14 `±0s` · Rebuild `157.4s` · Public Split JSONs `3.73 MiB` raw (`708.8 KiB` gz · `173` DataDragon `16.24.1` champs via allowlisted same-origin cached `/api/art` · `n=80` active meta `v16.10–v16.17` with `hl=20g` recency decay · Stage-2 Full-Vocab Phase-Split GBDT `26.0 KB` [`218` trees] · `B=24` bootstrap `2.4 KB` · WHR/SRS/Player-Elo priors `5.6 KB`) · First Load JS `485 kB`** |
| **Automated Verification Suite (3 Languages + Real Browser E2E)** | — | **`63/63 pytest` · `304/304 vitest` · `100/100 Playwright E2E` · `48/48 Kotlin` (`29` JUnit 5 + `7` JSON PSI + `12` `.drift` DSL PSI) (`515` tests) · `verifyPluginStructure` PASS · `verify_compliance.py` PASS (`0/0`)** |

### Scientific Honesty: Why Win Probability Is Context, Not the Headline

d-Rift separates **walk-forward fitted statistical models** from **heuristic tactical layers** transparently in both code and UI (`Proof` tab & `Methodology` drawer):

- **Where our model genuinely excels:** Predicting the next professional ban or pick (**`58.57%` Top-5** overall on 2026 holdout across all pro-seen champions, **`61.25%`** on 2025-H2 validation, **`64.4%`** on Phase-1 bans, **`58.17%`** on picks, **`58.02%`** on Hard Fearless Games 3–5, and **`63.7%` Top-3 / `83.4%` Top-5** on pre-match Ban-Sheet Reranking conditional on `68.8%` Top-12 coverage) — powered by a strictly causal **V4.6 Fearless Full-Vocab Phase-Split non-negative FISTA Softmax L2 + Stage-2 Top-40 `log_Z_tail` Residual GBDT** policy (`104` learned FISTA weights `≥ 0` including zero-byte Fearless role-meta depletion `role_avail_meta_share`, deep-series comfort scaling `fearless_comfort`, exact `counter_log_lift` denominator, conditional open-pick rate, Fearless remaining pool concentration, and series ban recency — plus `218` compact depth-3 full-vocab residual boosting trees [`26.0 KB` JSON, `lr=0.08`] early-stopped strictly on `2025-H2`, `T=1.00`, **`LogLoss 2.9423`**, `ECE 5.2%/2.65%`) with exact Python === TypeScript === pure-stdlib MCP parity.
- **Where we stay brutally honest:** Adding 6 strictly causal features selected solely on `2025-H2` validation (`recent_form_wr`, smooth `comp_tempo_harmony`, `champ_elo_resid`, 5-starter **`player_elo_diff`**, exact 45×45 time-decayed **`whr_team_diff`**, and schedule-adjusted **`srs_gd14_diff`**; `2025-H2` `LogLoss 0.6093` vs `0.6175`, `Acc 66.9%`) improved our blind 2026 symmetric L2 win model from `0.6491` down to **`LogLoss 0.6381`** (`Brier 0.2213`, `Outcome ECE 4.75%`, `Acc 66.0%` matching Elo+Side with significantly better probability calibration, `B=24` series-block bootstrap ensemble **`0.6371`**, mean 90% CI **`8.49pp`**, **`MaxSymErr = 0.0`**, paired 95% CI **`[-0.0275, -0.0015]`**) vs `0.6516` Elo+Side on All 2026 (`n=444`), and **`0.6369` vs `0.6532`** (`B=24` Ens **`0.6358`**, `Brier 0.2213`, `Outcome ECE 3.34%`, **`Acc 65.3%` vs `64.5%`**, paired 95% CI **`[-0.0308, -0.0025]`**) on Tier-1 2026 (`n=400`), while 7 weak/collinear outcome terms (including independent `first_pick_order`) were shrunk honestly to `0.0` by L2 NNLS. Note also that `comfort_form` trains over causal career history (so newly transferred 2026 starters are not zeroed out early in a split) while live serving intentionally scopes player comfort pools to `active_era_games` to prevent departed-roster pool leakage. Even with that statistically significant calibration gain, in-game execution still drives most match variance — and on post-draft early macro, GD@14 Lead beats Elo+Side (`61.0%` vs `59.7%`, LL `0.6675` vs `0.6779`), Jungle Start overall ties the 2026 Top-start majority (`75.6%`) while improving High-Confidence reads (`79.05%` vs `76.65%`) and LogLoss (`0.5538` vs `0.5626`), and pre-game First Dragon ties Side overall (`60.1%`, High-Conf `70.4%` on a small `n=27` / `6.1%` slice; `2025-H2` LL `0.6615` vs `0.6608`). Note also that champion icons & roster ontology target DataDragon `16.24.1` (`173` champions) while the official GRID match corpus concludes at **`v16.17`** (`2026-10-13`), disclosed explicitly inside `Patch Intel`. Accordingly, Live Draft surfaces win probability (with real `B=24` block-bootstrap 90% CI) as understated pre-game context while putting **Enemy Next Move**, **Fearless Pressure**, **Pick Steal Risk (`LOCK NOW / CONTESTED / DELAYABLE`)**, **Opponent Pick Read**, **Stage Focus** mode, and plain-language **#1 AI Calls** front and center.
- **Heuristic Tactical Layers (Explicitly Labeled):** Multi-Objective Live Pick Comp Guard (`applyCoachPickCompGuard`: true tank frontline, AD/AP + tank-shred vs enemy tanks, waveclear, 0-carry floor, anti-mobility CC, tempo sync, and zero cross-role comfort leakage), Calibrated 2-Ply Team DNA AI Opponent (`chooseContextualAiMove`, `< 15 ms` client-side), clickable **4-Zone Map/Objective/Dive/20:00 Baron Analyzer** (`computeCrossLaneMapPressure`, Season 16 ruleset accurate: `0:55` camps, `2:55` Scuttle, `8:00` Grubs, permanent plates `11–15m` resistance softening, `15:00` Herald, `20:00` Baron, Faelights & Role Quests), structured **Draft Strategy** tactical overlays (`applyCoachFocusOverlay`), custom `Meta ↔ Comfort` slider overrides (`≠ 50%`), and the **`Structural Risk` coach rule** (Full-AD/AP, no frontline, unproven off-role): shown beside Win% and used to order suggestions, but never part of the learned Win% or its 90% band.

---

## Core Coaching Workflow: `Prep · Plan · Practice · Draft · Proof` (Global `Bo1 | Bo3 | Bo5`)

1. **60-Second Matchup Prep Brief (`Prep`) + 2D Rift Macro Map + Target Priority Dumbbell + League Vulnerability Radar:**
   - **`2027 line-ups` / `2026 final` switch (LCS):** the app opens on the 2027 line-ups, and the 2026 final is one click away. The GRID package ends on Oct 13, 2026, before the transfer window. Reported 2027 LCS line-ups ([`rosters-2027.json`](web/src/lib/roster/rosters-2027.json), hand-entered with source links) decide only *who starts*; every player statistic is still GRID. Starters without data (Frog, Impact as support) show `no data` instead of a number, Win% and team habits still come from the pre-transfer teams, and replays, Proof, MCP and the IDE plugin stay on the 2026 line-ups.
   - Opens straight into **Cloud9 Kia vs. LYON** (switchable across all 44 teams with bespoke geometric organization crests — zero third-party trademark hotlinks — plus 1-click **"Our Weaknesses"** non-mutating self-scout toggle and global `[Bo1 | Bo3 | Bo5]` header format switcher).
   - Above-the-fold **2-Column Broadcast War Brief**: **5 plain-language coach calls** (*Ban*, *Protect*, *Side / Order* with `2026 · Side ≠ Pick`, *Early Game*, *Fearless* or *Bo1 Stage Focus*) on the left with clickable `k/n` + 90% Wilson CI evidence chips opening `EvidenceDrawer` side/patch breakdowns, paired directly beside the **0–14m Official GRID 2D Summoner's Rift Macro Map** on the right.
   - Directly below: the unified **5v5 Lane Matchups table** (unified `≥3` pro stage games Comfort Pool SSoT + click any starter to open **`PlayerPoolDrawer`** for `Data | Core | Scrim | Veto` overrides, Lane H2H, and 3-mode Pro Transfer/Sub/Custom roster swaps) and the interactive **"Who can we run out of champions?" Target Priority Dumbbell Card** (comparing `Normal draft → Targeted pinch` Monte Carlo off-comfort risk with 1-click **Counter-Play Pivot** switching).
   - Inside **Team Scouting**, a zero-byte **League Fearless Vulnerability Radar** ranks the `24` teams with 2026 data (filterable by region; the `20` LCK 2025 / archive teams are one toggle away and labelled `2025 data`) by shallowest 3+ game comfort pool with a `"That's us"` benchmark and 1-click **`Plan Pinch →`**.
   - Local **Scrim Intel** (including hardened `$0` client-side **Import Scrim CSV** and **Paste Pools** modal for Excel/Google Sheets/Discord lists with `dd_key`/alias resolution) & **Coach Prep Notes** automatically sync to Live Draft, the copied Markdown brief, the **Stage Whiteboard Modal**, and the **Riot-Compliant 1-Page Printable Stage Sheet (`@media print`)**.
2. **Series Plan (`Plan` — `Bo1` Single-Game, `Bo3` & `Bo5` Hard Fearless):**
   - First-class **Bo1 Single-Game Blueprint** (`10/10`, `5/5`, `1/1`), **3-Game Bo3** (30-champion budget, Game 3 decider), and **5-Game Bo5** (50-champion budget, Games 4–5 cliff) with plain-language **Opponent Fearless Pool Cliff**, Game 3/4 targeted-ban coach directive (`formatRolePinchDirective`), and **"Save for Game 3 / Games 4–5"** strategic callout at the top — with all 5 lane rows fitting 0-scroll above the `1440×900` fold.
   - Blueprints with `Comfort First`, `Save for G3 / G4–5`, and exact Hungarian **`Optimal Spend / Save / Deny`** powered by **symmetric 15-feature unified dynamic reach probabilities** (0 favorite inversions vs Live Draft across all 946 team pairs), live Hard Fearless duplicate, veto & ban-risk **Draft Linter** with 1-click swaps, Role Pinch Stress Test, Tier-1 Meta Cliff, streamlined **`Export ▾`** menu (`.drift` DSL + `.drift.json` Coach Pack + Excel CSV), and direct **"Open Live Draft →"** launch per game.
3. **Practice Lab (`Practice` — Live Monte Carlo Pool Erosion & Interactive Scrim Rx):**
   - Dedicated workspace powered by deterministic Mulberry32 **Web Worker `N=2,000` Monte Carlo Pool Erosion** SVG curve (`P10–P90` band + per-role `<3g` Off-Comfort Risk aligned to our `≥3g` Comfort Pool SSoT) and **Weekly 4-Champion Pro-Synergy Scrim Prescription** with 1-click **Copy Scrim Plan** Markdown export.
   - Live coach actions: click **`Mark Ready`** to simulate adding a `<3g` champion to our starter's comfort pool (immediately re-running the 2,000-series Worker and propagating to `Prep`, `Plan` & `Live Draft`), **`Won't play`** to veto an unwanted recommendation and surface the next best pick, or **`Paste Pools`** to bulk-paste scrim pools from Sheets/Discord.
4. **Decision-First Live Draft (`Draft` — `Bo1 | Bo3 | Bo5` + 1-Click `Try G3 Fearless`):**
   - Exact **2026 First Selection (`Map Side ≠ Pick Order`)** 20-turn schedule + cumulative Hard Fearless Vault (`Bo1 · Single Game` mode in Bo1) + 1-click **`Try G3 Fearless (20 burned)`** demo shortcut dropping coaches straight onto Game 3 (`1–1` tied, 20 prior champs burned) for any matchup.
   - Scoreboard leads with **Enemy Next Move (Top-3 predictor)** + **Live Fearless Pressure (Us/Opp per role)** while demoting pre-game Elo+side win probability to an honest context pill with full 5-Starter Elo + WHR + SRS formula popover.
   - Dramatic **LCS / Worlds Broadcast Stage** `#1 AI Call` spotlight & horizontal champion splash-art pick frames with crisp 2-second scannable coaching rationale (plus softmax `%` explanation tooltip & collapsible `Model factor details`), Phase-2 **Comp Deny** + **Combo Breaker** + **Protect Pick** display-layer ban advisors (preserving `40/40` golden parity), live **Pick Steal Risk** urgency badge (`LOCK NOW` / `CONTESTED` / `DELAYABLE`), **Draft Strategy** tactical overlay (`Pinch TOP/JGL/MID/BOT/SUP`, `Early Tempo`, `Late Scaling` + 8 calibrated Team DNA 2-Ply AI sparring scenarios), live **Opponent Pick Read (`OpponentLockInCard`)**, clickable **4-Zone Map, Objective, Tower-Dive & 20:00 Baron Analyzer** + 1v1 pro `@14m` lane inspector, Plan A/B/C branching, `Ctrl+Z` / `Ctrl+Y` smart undo/redo, and a **60-Second Between-Game Transition Modal**.
5. **Proof Lab (`Proof` — Verified Replay & Honest Scientific Scope):**
   - Hero `58.57%` Top-5 accuracy (`18.3×` vs random) with clean coach-first horizontal comparisons (`+19.6 pp` over Patch Meta, Hard Fearless G3–5 `58.02%`, and 1-line Pre-Match Ban Sheet Re-Ranking `Top-3 63.7% / Top-5 83.4%`) paired directly with our **"What d-Rift Measures vs. Honest Limits"** 3-pillar transparency card (draft policy vs. in-game execution & `B=24` 90% CI; public GRID data vs. coach-injected scrims; exact `40/40` parity vs. single-turn softmax / Bo1 variance).
   - **Your Call First** (on by default; Auto-Play asks before it shows the answers): commit your own ban or pick before the replay shows the pro move, then compare `You (1 guess)`, `d-Rift #1 (1 guess)` and `d-Rift Top-5 (5 guesses)`.
   - Expandable statistical audit drawer (`95% CI`, sample sizes, `LogLoss 2.9423`, `ECE 5.2%/2.65%`, `T=1.00`, `2025-H2` validation `61.25%`, and unconfounded full-GBDT 5-group causal feature ablation), **Real 2026 Pro Match Autoplay** (~1.2s/turn via `auditProDraftReplay`), Honest Win-Model Disclosure with **`Pre-Draft Only` attribution**, **5-Bin Outcome Reliability Calibration (`Outcome ECE 4.75%`) + `B=2,000` Series-Block Paired CI**, GRID Hygiene Funnel, and 2026 First Selection 2×2 matrix.
6. **Cloud9 Editorial Studio Design System, Dual Theme & Deep Tools:**
   - Bespoke **Split-Diamond Rift Monolith** brand mark + **44 bespoke geometric pro team crests** + geometric LoL lane glyphs (`TOP`, `JGL`, `MID`, `BOT`, `SUP`) + 1-click **Cloud9 Editorial Light ☀ / Broadcast Obsidian Dark ☾** switcher (`localStorage` persistent) + Emil Kowalski tactile interaction craft.
   - **Readability gate:** Playwright measures WCAG AA contrast (`4.5:1`, or `3:1` for large text) on solid backgrounds and a `12px` text floor (including rendered SVG chart and map labels) across all five screens in both themes. The printed stage sheet keeps print sizes.
   - Full research & coaching toolkit: **6-Step Guided Demo (`Tools ▾ → Guided Demo`)**, **Team Scouting** (League Vulnerability Radar + 5 sub-tabs × 7 scenarios + Season 16 Summoner's Rift Telestrator), **Player Lab** (5-lane H2H, 220-slot / 210-unique-starter directory, pure $\Delta_2$ Counter & 2v2 Matrix), **Patch Intel** (28 patches, 20 tournaments), **Match Film Room**, **Global `⌘K` Omni-Search**, and **Methodology Drawer**.

---

## Two-Tier License-Safe Data Architecture (`COMP-01`)

Per the official Cloud9 × GRID starter repository license, raw GRID event feeds (`.jsonl.zst`), `meta/*.csv`, and full per-game corpus mirrors are **never committed** to Git:

1. **Public Web Bundle (`web/public/data/*.json`, `< 4.00 MiB`):** Contains strictly statistical aggregates, trained model parameters, 28-patch / 20-tournament summaries, zero per-match rows, and **4 Cloud9 Kia 2026 showcase series (17 games)** in `showcase_series.json`. See [`web/public/data/NOTICE.md`](web/public/data/NOTICE.md) for the explicit GRID Hackathon Data License boundary.
2. **Optional Local Full-Corpus Drill-Down (`web/.local-data/match_film.json`, gitignored):** Generated locally when running the ETL against a sibling checkout of `stl-hackathon-2026-grid-starter`, unlocking all `1,697` individual 20-turn match box scores inside the Film Room during local `npm run dev` (`NODE_ENV === "development"`). Production builds (`next start` / Vercel) serve `showcase_only` by design (`COMP-01`), and you can append `?public=1` in dev mode to preview the public showcase behavior locally.

---

## Repository Structure

```text
d-rift/
├── .github/workflows/ci.yml     # Automated 63 pytest, 304 vitest, 100 Playwright E2E, 48 Kotlin tests, Next.js build, plugin structure check, compliance & Qodana CI
├── jetbrains-plugin/            # Native Kotlin IntelliJ/PyCharm IDE plugin (custom .drift DSL + *.drift.json linter, Alt+Enter pivots & d-Rift Scout Tool Window)
├── examples/                    # Ready-to-inspect sample plans (`c9-vs-lyon-bo5.drift` & `c9-vs-lyon-bo5.drift.json`) for IDE quick-fix demo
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

Install Python ETL dependencies (`Python 3.12+`), optionally rebuild aggregates, and run the automated compliance & test gates (`63/63 pytest` [`62 passed, 1 skipped` when optional `../stl-hackathon-2026-grid-starter` is absent] + `304/304 vitest` + `tsc --noEmit` via `verify_compliance.py`, `100/100 Playwright E2E` against `next start`, plus `48/48 Kotlin` via Gradle `9.2.1` on JDK `21+` — **515 total tests**, `< 4.00 MiB` raw / `< 900 KiB` gzipped, zero raw GRID leakage, non-negative symmetric weights):

```bash
python -m venv etl/.venv
# Windows PowerShell: etl\.venv\Scripts\Activate.ps1  |  macOS/Linux: source etl/.venv/bin/activate
pip install -e "./etl[dev]"

# Optional: rebuild public aggregates + gitignored local Film Room cache (~2-3 min)
PYTHONPATH=etl/src python -m drift_etl.build_all --data-dir ../stl-hackathon-2026-grid-starter

# Run automated compliance & Python + Web test gate
python scripts/verify_compliance.py

# Run native Kotlin JetBrains IDE plugin tests & build .zip (JDK 21+ / Gradle 9.2.1)
cd jetbrains-plugin && ./gradlew test buildPlugin verifyPluginProjectConfiguration verifyPluginStructure --no-daemon
```

### Connect d-Rift to JetBrains PyCharm AI Assistant / Junie via Read-Only MCP (`$0`)

d-Rift ships a pure-Python stdlib (zero third-party/NumPy runtime imports), read-only JSON-RPC 2.0 **Model Context Protocol (MCP)** server (`scripts/drift_mcp.py`, protocol `2025-06-18` with `2024-11-05` negotiation, backed by `etl/src/drift_etl/mcp_server.py` + `policy_core.py`) exposing **10 deterministic coaching tools** directly inside JetBrains AI / Junie / Claude (`list_teams`, `scout_matchup`, `fearless_role_pinch`, `predict_draft_turn` with exact `40/40` golden parity + Pick Steal Risk, `lookup_champion_intel`, `get_validation_proof`, `analyze_rofs_minimax`, `get_patch_intel`, `evaluate_draft_outcome`, and `lint_bo5_plan`):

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

Run the web application locally (works immediately out of the box with the precomputed `< 4.00 MiB` public aggregates):

```bash
cd web && npm install && npm run dev
```

---

## License

Original source code is released under the [MIT License](LICENSE).

> **Data License Carve-Out:** Precomputed statistical aggregates, model coefficients, and showcase draft excerpts in [`web/public/data/`](web/public/data/NOTICE.md) are derived from the official `cloud9esports/stl-hackathon-2026-grid-starter` dataset strictly for **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026** demonstration and judging. Those derived data files are **excluded** from the MIT license and remain governed by the proprietary Cloud9 / GRID Hackathon Data License (non-commercial, Hackathon Period only; see [`web/public/data/NOTICE.md`](web/public/data/NOTICE.md)).
