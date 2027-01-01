# d-Rift — Requirements Specification (v3.1 Final Baseline)

> **Status:** Locked Baseline v3.1 (Approved)  
> **Modification Policy:** Protected by `AGENTS.md`. Zero relaxation, stubbing, or removal permitted without explicit user approval.

---

## 1. Hackathon Compliance Requirements (`COMP`)

- **COMP-01 (Two-Tier License-Safe Data Boundary):** Repository MUST NOT contain `.zst`, `.jsonl`, `.parquet`, `.sqlite`, `.sqlite3`, `.duckdb`, per-game corpus mirrors, or copies of `meta/*.csv`. Public `web/public/data/*.json` holds **strictly statistical aggregates, model parameters, and 4–5 Cloud9 Kia showcase series draft excerpts**; optional local per-game drill-down writes exclusively to gitignored `web/.local-data/`.
- **COMP-02 (Reproducible External Data Path):** ETL CLI MUST read raw GRID data from `--data-dir` / `STL_DATA_DIR` (defaulting to `../stl-hackathon-2026-grid-starter`).
- **COMP-03 (Open-Source License):** Repository root MUST contain a standard MIT `LICENSE` file.
- **COMP-04 (Full Riot Legal Jibber Jabber & GRID Attribution):** Both `README.md` and the web application footer MUST include: *"Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc."*
- **COMP-05 (Riot Esports Stage Integrity):** Zero LCU hooks or live OCR cheats; LAN stage usability is delivered via a **1-Page Printable A4/Letter Stage Sheet (`@media print`)**.
- **COMP-06 (English-Only Public UI):** Public web application renders cleanly in global `en` (English) matching global pro LoL coaching tools (Turkish strings and region-specific toggles removed per final baseline approval).
- **COMP-07 (JetBrains Tooling & Bonus Story):** Repository MUST retain clean `.idea/` project configuration (PyCharm/WebStorm) and `AI_SHOWCASE.md` documenting real JetBrains IDE / Junie / Air workflows.
- **COMP-08 (Zero Paid Runtime):** Public live web app MUST run with **$0 runtime cost**, zero required login, and zero mandatory external LLM keys through February 3, 2027.

---

## 2. Functional Requirements (`FR`)

### A. Data Hygiene, Role Inference, Coach Draft DNA & Telemetry (`etl/`)
- **FR-01 (Session, Hygiene & Rollback Integrity):** Filter `meta/games.csv` to `title == "lol"`, `session_valid == True`, and `finished == True` (resolving dual-session `2885343` to valid session 1). Stream `.jsonl.zst` envelopes in `sequenceNumber` order, apply `!` rollback events (`series-!started-game`, `team-!picked-character`, `team-!banned-character`, `player-!purchased-item`), filter 6-player roster entries via active participation/stats to exact 5 active players, handle `<20`-action truncated drafts safely, and report exact hygiene counts.
- **FR-02 (2026 First Selection Decoupling):** Determine `mapSide` (`blue` / `red`) and `pickOrder` (`first` / `second`, derived from `draftActions[0].drafter`) as **two independent variables** — never assuming Blue Map Side equals First Pick.
- **FR-03 (Lane-Swap-Resistant Role Inference & Active Roster/Sub Tracking):** Infer Top/Jungle/Mid/Bot/Support per game from `1:30–8:00` normalized `{x, y}` spatial occupancy + `8:00` gold/item signatures across all 120 permutations with player career-role consensus fallback. Track each team's **Current Active 5-Player Starting Lineup** AND **Substitute Rotations** (e.g., `APA ↔ Loki`, `Tactical ↔ Zven`, `Dhokla ↔ Castle`, `Bwipo ↔ Gakgos`).
- **FR-04 (Verified Coaching Staff Registry, Regime Split & 6-Dimension Coach Draft DNA):**
  - Map verified split-by-split head/strategic coaching regimes (e.g., Cloud9 Kia 2026 Split 1–2 vs. Split 3 `IWillDominate / Veigarv2`, LYON `Reignover / Rigby`, FlyQuest `Thinkcard`, Team Liquid `Spawn`, Sentinels `Goldenglue`, plus verified LEC/LCK staffs; unverified academy teams labeled transparently as `"Coaching Staff — [Split]"`).
  - Compute per-regime **6-Dimension Coach Draft DNA**: (1) Phase-1 Target-Ban vs. Meta-Ban share, (2) Phase-2 Self-Protect vs. Open-Role Pinch share, (3) 2026 First Selection preference (Blue Map vs. FP1 vs. SP5), (4) Early Blind-Pick vs. SP5 Counter-Pick role allocation, (5) Player-Comfort vs. Patch-Meta lean, and (6) Preferred Comp Identity & Fearless Game 3–5 adaptation style (Archetype Pivot vs. Tier-2 Continuity).
- **FR-05 (Statistical Rigor, Patch-Window Isolation & Hot-Streak Form):**
  - Apply Empirical Bayes shrinkage and **90% Wilson confidence intervals** + evidence grades (`Strong`, `Moderate`, `Suggestive`, `Low Sample`) with explicit `k/n` counts on every scouting claim. Substitute and former-player pool rows carry the same real interval.
  - Draft tells are tested together: exact binomial p-value against the league rate, Benjamini–Hochberg correction over all tells, and a minimum effect. A tell that does not survive the correction is `Suggestive`, never `Strong`.
  - Evidence shows aggregates only: total, Blue/Red side, recent patches vs. earlier. A split with 1–2 games in either half is hidden. No match list is published (`COMP-01`).
  - Two role tables per champion. `role_probs` (45-day half-life, shrunk to career) feeds the learned policy only. `active_role_probs` (2026 games, shrunk to career) feeds every role check, warning and suggestion.
  - Isolate **Patch Meta Strength** to the active patch window (latest 2–3 patches in scope) so stale early-season metas never pollute current meta priority.
  - Compute **Player Hot-Streak / Recent Form** (performance & pick surge over the player's most recent 3 series / 8–10 games vs. baseline).
- **FR-06 (Early-Game `{x, y}` Macro & Draft-Conditioned Plan Read):**
  - Normalize `{x, y}` coordinates (`[0..15000, -300..14700]`) with anti-diagonal mirroring for Red-to-Blue team perspective.
  - Extract **Jungle Start Quadrant (`1:30–2:15` Top vs. Bot)**, **First Gank Lane & Window (`2:30–7:00`)**, **First Scuttle (Top/Bot)**, **Early Lane-Swap Rate**, **`0–14m` Turret Plate Distribution (Top/Mid/Bot Strong-Side share)**, **First Blood / Voidgrubs / First Dragon / Herald / Baron rates & timings** (zero fabricated ward metrics), and 24×24 spatial density grids.
  - Compute hierarchical shrinkage (`League → Team → Jungler Archetype → Specific Jungler Champion`) so locking an opponent Jungler live in draft updates the expected early-game macro read.

### B. Predictive Models & Leak-Free 2026 Backtest (`etl/`)
- **FR-07 (Synergy-, Counter-, Duo-Trap- & Coach-DNA-Aware Next-Action Predictor):**
  - Predict `P(next pick or ban | draft state)` combining: active-lineup player comfort, **recent Hot-Streak form**, **Coach Draft DNA phase/ban habits**, **patch-isolated meta presence**, open-role constraint propagation, **intra-team 2v2 duo synergy (Mid–Jungle & Bot–Support)**, **double-pick turn (`SP1+SP2`, `FP2+FP3`, `FP4+FP5`) Duo-Lock affinity**, lane counter response, and AP/AD/Engage structural need.
- **FR-08 (Elo-Deconfounded Live Draft Edge Model & First Selection Advisor):**
  - Estimate chronological pre-game **Team Elo** separately from draft features so team strength never inflates champion win-rates.
  - Output transparent **5-Component `Δ Draft Edge (± percentage points)`** decomposition (`Player Comfort & Form`, `2v2 Duo Synergy`, `Lane & Comp Counter`, `Comp Structure [AP/AD, Frontline/Engage, Lane Prio, Scaling]`, `Per-Role Fearless Pool Stress`) alongside baseline win probability and uncertainty band. **Win% and its 90% bootstrap band use learned weights only.**
  - Show **`Structural Risk: SEVERE / HIGH (Coach Rule)`** (Full-AD/AP, no frontline, no carry, unproven off-role) as a separate hand-set layer beside Win%, in Draft, Comp Audit and MCP. It may order suggestions and 2-ply replies (`Comp Guard`); it must never move Win%. A champion with zero pro games in its role (e.g. Yuumi top) is always `SEVERE`, for either team, and every screen prints `No data` instead of a Win% for that draft.
  - Compute **First Selection Advisor** comparison (`Choose Blue Map Side` vs. `Choose 1st Pick [FP1]` vs. `Choose 2nd Pick [SP5 Counter]`) conditioned on current series Fearless lockouts, using the **same probability function as Draft** (0 favourite flips over 7,568 cells). Team side/order history is shown beside it as `k/n`, never blended in. The advice separates the map-side Win% edge from the reason to pick order (securing a named champion, denying a target, the opponent's `k/n` habit). State that pick order has no measurable win effect (`209/400 = 52.3%`) and that Fearless pool depth is a planning risk that has not improved win prediction on 2026 data.
- **FR-09 (Strict Rolling-Origin 2026 Holdout Backtest):**
  - Evaluate all 2026 valid 20-action games chronologically using **strictly prior games (`t_train < t_eval`)** — enforced by an automated unit test checking zero future leakage.
  - Report Top-1, Top-3, Top-5 Hit Rate and Log-Loss (with seeded 1,000-iteration 95% bootstrap confidence intervals) comparing **d-Rift Full** against **Patch-Meta-Only** and **Team-Habit-Only** baselines, overall and specifically on **Fearless Game 3–5**.

### C. Web Application — 3 Integrated Screens + Printable Stage Sheet (`web/`)
- **FR-10 (Command Header, Active Lineup/Coach Selector, Guided Demo & URL State):**
  - Opens directly into the tactical workspace (zero marketing fluff) defaulted to **Cloud9 Kia vs. LYON (2026 LCS Split 3 Playoffs)** with active 5-player lineups, substitute swap dropdowns, coaching regime selector, tournament/patch filter, **1-Click Guided Demo**, **Shareable Scenario URL (`Copy Link`)**, and clean English UI (`COMP-06`).
- **FR-11 (Screen 1 — Matchup & Macro Dossier + C9 Self-Scout):**
  - **Coach Draft DNA Card:** Visualizes the 6 measured coaching tendencies vs. league baseline.
  - **Evidence-Graded "How to Win" & Draft Tells:** Statistical tells ranked by corrected evidence grade and conditional drop-off insights with `k/n`, 90% Wilson CIs, and evidence grades.
  - **Cloud9 Self-Scout ("Protect Our Picks"):** Shows which of our active players' comfort/hot-form picks opponents target-ban most and recommends FP1/early protection vs. backup pivots.
  - **2D Summoner's Rift Early-Macro Schematic:** Architectural SVG map showing Jungle Start split, First Gank lane probabilities, Top/Mid/Bot `0–14m` Plate Strong-Side bars, Voidgrub/Dragon trade profile, and 24×24 early-kill pressure overlay. The brief and the live macro read print one identical jungle-start and first-gank sentence with raw `k/n`; side rates are pulled toward the overall rate (15-game prior) before any side call, and no lane call is made under `n = 15`. Teams without 2026 games are labelled `Season 15 · 2025 data`.
  - **Honest Per-Role Fearless Pool Matrix:** Active 5-player pools (with `🔥 Hot Form` badges, comfort game counts, and true per-role burnout projection across Bo3/Bo5 games). **Comfort = 3+ stage games, on every screen; Regular = 5+.** A losing pick stays in the count and shows its record. **A player-champion win rate is printed as W–L only and gets a percentage from 10 games on.** The app states that these are d-Rift rules, not a coaching standard. A player without data shows `—`, never `0`.
  - **One Ban Plan:** Prep, Plan and Draft show the same three bans with the same reasons (target player, record, 2-ply value). A ban with negative value never leads without a stated reason. The first ban rests on at least 5 stage games whenever such a target is worth banning, and strong picks left out of the plan are named with the reason. The imitation probability is a separate label (`Teams like us usually ban · X%`), not advice.
  - **Readable at the desk:** all interface text and rendered SVG chart/map labels are at least `12px` (the printed stage sheet keeps print sizes) and reach `4.5:1` contrast on solid backgrounds in both themes. Headline Win% is a whole number with its 90% range; decimals live in the breakdown popover.
- **FR-12 (Screen 2 — 2026 First-Selection & Bo5 Fearless Draft Cockpit):**
  - **Exact 20-Action 2026 Turn Engine:** Independent `Map Side (Blue/Red)` and `Pick Order (1st/2nd Pick)` controls; exact `FP/SP` turn order (`Ban1: FP-SP-FP-SP-FP-SP`, `Pick1: FP-SP-SP-FP-FP-SP`, `Ban2: SP-FP-SP-FP`, `Pick2: SP-FP-FP-SP`); cross-game Hard Fearless pick lockouts (bans do not carry over).
  - **2-Second Zero-Friction Input:** Always-focused keyboard search + `Enter` auto-advance, 1-click lock from suggestion cards, `Ctrl+Z` undo, optional 30s clock, and **1-Click Real C9 Pro Series Replay** (step forward/backward through real C9 Bo5 drafts and branch into **"What-If / Plan B"** comparison!).
  - **Live Tactical Intelligence Panels:**
    1. *Ban Intent & Duo-Lock Trap Alert:* Classifies enemy bans (`Target Ban`, `Hot-Form Denial`, `Patch Meta Ban`, `Counter-Protection Setup Tell`) and warns before enemy double-pick turns (`SP1+SP2`, `FP2+FP3`, `FP4+FP5`) when high-synergy pairs remain open.
    2. *Meta vs. Roster Flex & Constraint Propagation:* Flags *Fake Flex* vs. *Roster-Verified / Pocket Flex* and automatically narrows/locks lane assignments as subsequent picks constrain roles.
    3. *Elo-Deconfounded Draft Edge Waterfall & one `Rank by` control:* Live `±Δ%` breakdown + `Meta | Balanced | Comfort | Best vs reply` on the call card, re-ranking recommendations in `< 50 ms`. The 0–100 `Meta ↔ Player Comfort` slider sits under `Factors` on the same card.
    4. *Top-3 Recommendations, Predicted Enemy Responses, Phase-2 Open-Role Pinch Radar & Champion Burn Value:* Actionable coach-English explanations backed by `k/n` evidence.
    5. *Mid–Jungle 2v2 Prio, Bot 2v2 Identity & Live Draft-Conditioned Macro Read:* Updates 8:00 Voidgrub / 5:00 Dragon lane priority and expected enemy jungle start/first gank as soon as key champions lock.
    6. *60-Second Between-Game Transition:* Marks game winner, locks 10 picks into the Fearless vault, runs the **First Selection Advisor** for Game `k+1`, and updates in-series tendencies.
    - *Played games are the only truth:* picks, bans and score of finished games are read by the plan, the linter and the launch, and never overwritten by them.
    - *A series survives its tab:* a new tab in the same browser offers to continue it, and two open tabs never overwrite each other.
    7. *One Draft Verdict at 20/20:* Three rows (Win Condition, Biggest Risk, First In-Game Job) labelled as a coach read, with Win% kept separate. Axes, synergy and every other warning sit under one `Details`; no other panel repeats them.
    8. *Stage Focus:* Shows only the turn bar (teams, turn, clock, Win%, Undo, SEVERE/HIGH `Structural Risk`), the #1 call or verdict, both rosters and the champion grid. Leaving Focus restores every open panel.
  - **Phone order:** call, grid, our roster, their roster, then the timeline. The lock button is on the first `390x844` screen; tools and enemy signals open from `Draft tools`.
- **FR-13 (Riot-Compliant 1-Page Printable Stage Sheet):**
  - Dedicated `@media print` A4/Letter single-page high-contrast tactical sheet containing matchup Coach DNA summary, priority bans & picks to protect, IF–THEN decision tree / Duo-Lock warnings, cumulative Fearless lockout grid + pinched roles, First Selection note, and 3-bullet early macro plan.
- **Rationale for the 2027-01-01 change to FR-08, FR-11 and FR-12 (user-approved):**
  - The old Win% included hand-set penalties no data had set, so a rule looked like a measurement. The rule is kept, in its own layer.
  - Side Advisor and Draft used different formulas and could name different favourites; three screens could name different bans; two screens could give different first-gank lanes.
  - `first_pick_order` stays at weight 0: 209/400 is not distinguishable from 50%.
- **Rationale for the 2027-01-01 change to FR-05 and FR-11 (user-approved, second pass):**
  - Team files still listed single matches (date, opponent, result). `COMP-01` allows aggregates and the 4 showcase series only, so the lists became `k/n` splits.
  - Career role shares hid 2026 changes: Aatrox is now mostly a jungler and Corki is no longer a mid pick, but the checks still used old roles.
  - Hundreds of tells were each tested alone, so chance results such as 6/78 were graded `Strong`.
  - Automatic scrim picks need 6%+ patch presence. A coach can still add any champion by hand.
  - The league radar lists teams with 2026 games by default, and a transferred player counts only for the 2027 team. 2025-only teams sit behind a toggle and are labelled `2025 data`.
- **FR-14 (Screen 3 — Model & Backtest Lab):**
  - Displays transparent data hygiene pipeline (`745 series → 1,697 valid games → 1,684 full 20-action drafts`), 2026 First Selection empirical breakdown (`66.2% Red-Side FP in LCS 2026`, `53.83%` across 2026 holdout), and full 2026 walk-forward backtest tables (Top-1/3/5 Hit Rate, Log-Loss, Game 3–5 Fearless subset, 95% bootstrap CIs).
  - Headline accuracy appears once per number (`58.57%` Top-5, `83.4%` ban re-ranking). Corpus size, `40/40` parity, `MaxSymErr` and `B=24` stay one click away under `Statistical audit details` and in the Methodology drawer.
  - **Your Call First** (on by default; Auto-Play asks before it ends the guesses): in Match Replay the coach commits a ban or pick before the pro move is shown. The score puts `You (1 guess)`, `d-Rift #1 (1 guess)` and `d-Rift Top-5 (5 guesses)` side by side, so one guess is never compared only with five.
- **Rationale for the 2027-01-01 change to FR-11, FR-12 and FR-14 (user-approved, UI pass):**
  - The same number, warning or control appeared in several places, and at 20/20 two panels could disagree. One place now owns each.
  - Text went down to `7px` and some colours were near `3:1`, which is hard to read on stage.
  - No `COMP-*` item, model weight, data file or engine output changed.
- **Rationale for the 2027-01-01 change to FR-08, FR-11, FR-12, FR-13 and FR-14 (user-approved, V5 repair pass):**
  - **Coach marks are not match results (FR-08, FR-11, FR-12).** `Core` and `Scrim` used to add invented games and wins to a player, and those reached Win%. Now a mark is only a flag: the record stays as GRID has it, Win% does not move, and depth reads `4 comfort + 1 coach-added`.
  - **Veto and Core hold on every screen (FR-11, FR-12, FR-13).** A vetoed champion is not suggested or protected anywhere. Auto-fill places each Core once per series unless a veto, Hard Fearless, its role or a `SEVERE` comp blocks it, and then it says why.
  - **Side and order follow the coach (FR-08, FR-12).** Pick order has no measured edge (209/400), so the text explains how to use the order selected for that game and no longer argues for the other one. The opening champion is Draft's own top call after our ban plan.
  - **Team numbers stay with the team (FR-11, FR-13).** Jungle-start data names a player only when they played that whole sample. First Dragon and Voidgrubs side rates are shrunk like the jungle start. A player with no pool data reads `No data`, not `Pool breaks`.
  - **Presence names its window (FR-12).** A 2025 matchup labels presence as `2026 meta`; the draft card names the real window (`last 80 pro games, v16.10–16.17`).
  - **`SEVERE` comp risk (FR-08).** The Win% number is unchanged but steps back visually, and `Coach Rule: SEVERE` with `Win% ignores comp flaws` leads.
  - **Search and replay (FR-14).** An exact name beats a prefix, and a prefix beats a typo guess. Enter never changes the matchup on a guess.
  - No `COMP-*` item, model weight, data file, parity check or holdout metric changed.
- **Rationale for the second 2027-01-01 change to FR-08, FR-11 and FR-12 (user-approved):**
  - **No Win% without data (FR-08).** The model learned nothing about Yuumi top, so its 52% said nothing. The learned number is untouched; the screens and the MCP field `win_prob_supported` say it must not be quoted.
  - **Small samples carry no percentage (FR-11).** 4 of 5 can come from a true rate anywhere between 44% and 95%. Comfort stays at 3+ games. `Regular` starts at 5 because 72% of players with 5–7 games pick the champion again within their next 20 games, against 62% with 3–4.
  - **Plain words (FR-11, FR-12).** Method names (Hungarian, ECE, Δ₂, LogLoss) live in Proof only. Suggestions are called common, not proven best.
  - **The plan after a loss (FR-12).** The between-game screen shows three bans and five picks for the next game, without the burned champions, and the first screen opens it with an example Game 1. A plan from a fill button is solved again; a plan edited by hand keeps its open picks and only replaces the burned ones.
  - No threshold, model weight, data file or holdout metric changed.
- **Rationale for the 2027-01-01 change to FR-11, FR-12 and FR-14 (V6 repair pass):**
  - **Finished games (FR-12).** Refilling the plan between games used to replace the champions that were really played, so Draft could offer a burned champion.
  - **Ban plan (FR-11).** A 2–1 record could lead the plan. Value is now shown as a size (`small`, `medium`, `large`), because the measured range of the draft effect includes zero.
  - **Your Call First (FR-14).** The guess is the honest test of the model, so it opens first.
  - No `COMP-*` item, model weight or holdout metric changed. `showcase_series.json` lost its GRID match ids and one unused item slot per player.

---

## 3. Non-Functional Requirements (`NFR`)

- **NFR-01 (Sub-50ms Client Reactivity):** Every draft action, undo, slider drag, and branch toggle MUST recompute in **< 50 ms** client-side.
- **NFR-02 (Lean Zero-Cold-Start Bundle):** Static/edge deployable Next.js build; public aggregate JSON bundle `< 4.00 MiB` uncompressed (`< 900 KiB` gzipped).
- **NFR-03 (Fast Deterministic ETL):** Full Python ETL + V4.6 FISTA/GBDT + 2026 backtests over all 745 `.jsonl.zst` series MUST finish deterministically in **< 180 s** with fixed random seeds and reproducible outputs.
- **NFR-04 (Automated Test Suites):**
  - `etl/`: `pytest` verifying rollback `!`, `session_valid` & `2885343`, 2026 First Selection `mapSide != pickOrder`, role inference on C9 Kia & LYON, zero future leakage in backtest, MCP server hardening, and zero raw data leakage.
  - `web/`: `vitest` verifying exact 20-step `FP/SP` sequence, decoupled Map Side vs. Pick Order, Hard Fearless cross-game lockouts, constraint-propagated flex locking, Duo-Lock trap trigger, Draft Edge decomposition consistency, URL state round-trip, and English copy integrity.
  - `jetbrains-plugin/`: JUnit 5 verifying Coach Pack inspection, same-game duplicate prevention, synergy checks, and coordinated multi-lane packages.
- **NFR-05 (Anti-Slop Visual Precision & Responsive Integrity):** Dual-theme **Studio Light (default) + Broadcast Obsidian Dark** tactical UI (`Operate` standard), `tabular-nums` on every metric, WCAG AA contrast, zero horizontal overflow at `1440×900` and `390×844`, and clean 1-page `@media print` output.
