# DraftEdge — Requirements Specification (FR / NFR / Compliance)

> **Status:** Active Baseline (v1.0)  
> **Modification Policy:** Requirements in this document are protected by `AGENTS.md`. No agent may remove, weaken, or bypass any `FR-*`, `NFR-*`, or `COMP-*` item without explicit user approval.

---

## 1. Hackathon Compliance Requirements (`COMP`)

- **COMP-01 (No Raw GRID Data in Repo):** Repository MUST NOT contain `.zst`, `.jsonl`, `.parquet`, `.sqlite`, `.sqlite3`, `.duckdb`, raw match logs, or copies of `meta/*.csv` from `stl-hackathon-2026-grid-starter`.
- **COMP-02 (Reproducible External Data Path):** ETL CLI MUST read raw GRID data from an external directory (`--data-dir` / `STL_DATA_DIR`, defaulting to `../stl-hackathon-2026-grid-starter`).
- **COMP-03 (Open-Source License):** Repository root MUST contain a standard MIT `LICENSE` file detectable by GitHub/GitLab/Bitbucket.
- **COMP-04 (Riot & GRID Legal Attribution):** Both `README.md` and the live web application footer MUST display: *"Match data derived from GRID esports feeds. Not endorsed by Riot Games."*
- **COMP-05 (Riot Esports Integrity):** Application MUST NOT include LCU client hooks, memory readers, or live screen-OCR cheats. Stage usability is delivered via a Riot-legal **1-Page Printable Stage Binder**.
- **COMP-06 (English Default Submission):** Default UI locale MUST be `en`; all docs, README, and demo scripts MUST be in English.
- **COMP-07 (JetBrains Evidence & Bonus Story):** Repository MUST document JetBrains tool usage (PyCharm, WebStorm, Junie/Air), retain non-sensitive `.idea/` config, and include `AI_SHOWCASE.md` for the Best AI-Powered Workflow Story bonus prize.
- **COMP-08 (Zero Paid Runtime):** Live deployed web app MUST remain free, publicly accessible, login-free, and zero-cost to operate through **February 3, 2027**.

---

## 2. Functional Requirements (`FR`)

### A. Data Ingestion, Cleaning & Calibration (`etl/`)
- **FR-01 (Valid Session Filtering):** ETL MUST ingest `meta/games.csv` and process only games where `session_valid` is true, explicitly handling dual-session series `2885343` (valid session 1 only).
- **FR-02 (Rollback & Stable ID Integrity):** ETL MUST process GRID `.jsonl.zst` events in `sequenceNumber` order, accurately applying `!` rollback events (`team-!picked-character`, `team-!banned-character`, etc.), and join entities strictly via stable string IDs (`team_id`, `player_id`, `character_id`).
- **FR-03 (Statistical Small-Sample Guard):** All champion, player, synergy, and counter win-rates MUST apply Empirical Bayes smoothing and expose sample counts (`n`) so 1–2 game outliers never report misleading 100%/0% certainty.
- **FR-04 (Tournament Adaptive Calibration):** ETL & web engine MUST compute both **Historical Baseline (Prior)** and **Per-Tournament Metrics**, supporting an adaptive calibration mode (e.g., 3× recency weight on the selected active tournament) and surfacing **Tournament Drift** alerts where a team's objective priority or champion pool meaningfully shifted.
- **FR-05 (Macro & `{x, y}` Telemetry Aggregation):** ETL MUST extract Blue/Red win-rates, average game duration, objective priorities (First Blood, Voidgrubs, First Dragon, Herald, Atakhan, Baron), and aggregated 24×24 Summoner's Rift early-game (`0–14 min`) pressure/kill density grids per team.

### B. Prep Mode — Opponent Macro Scouting (`web/`)
- **FR-06 (Zero-Friction Team & Tournament Workspace):** On load, workspace defaults to a real flagship pro matchup (**Cloud9 Kia** vs. top LTA/LCS/LEC/LCK opponent) with full real data immediately visible; coaches can switch both teams, league/tournament scope, and patch context.
- **FR-07 (Data-Backed "How to Win" Cards):** System MUST generate quantified coaching recommendations backed by conditional match evidence (e.g., opponent pick rate, win-rate drop when denied/banned, sample size `n`, and actionable takeaway).
- **FR-08 (2D Summoner's Rift Tactical Map):** Interactive 2D Rift visualization displaying aggregated early-game (`0–14 min`) kill/pressure zones and objective tendencies for the selected matchup.

### C. Bo5 Fearless Draft & Scenario Simulator (`web/`)
- **FR-09 (Official Tournament Turn Sequence & Bo5 Fearless Lockout):** Full tournament pick/ban sequence (`B1-R1-R2-B2-B3-R3` bans/picks → Phase 2 bans `R4-B4-R5-B5` → Phase 2 picks `R4-B4-B5-R5`) across Games 1–5; every champion picked in Games `1..k-1` is permanently locked out for both teams in Game `k`.
- **FR-10 (Ban Intent Classifier):** For every enemy ban, display an evidence-backed classification: **Target Ban** (high ally player comfort/WR vs. lower patch ban rate), **Meta / OP Denial** (high patch presence), and/or **Setup Tell** (banning a primary counter to an enemy comp archetype/champion), with suggested counter-action.
- **FR-11 (Meta vs. Roster Flex & Constraint Propagation):** Distinguish **Meta Flex** from **Roster-Verified Flex** (detecting *Fake Flex* when a team plays a global flex in one role ≥90% of the time, and *Pocket Flex* when a specific player plays an off-meta secondary role). Unassigned picks display role probabilities and automatically narrow/lock as subsequent picks constrain open roles.
- **FR-12 (Explainable Live Win-Rate & `Meta ↔ Comfort` Slider):** Update predicted Blue vs. Red win-rate live on every ban/pick with explicit additive factor decomposition (`Base/Side`, `Player Comfort`, `Synergy`, `Counter`, `Comp Balance`, `Fearless Fatigue`). Include an interactive **`Meta Priority ↔ Player Comfort`** coaching weight slider that re-ranks recommendations and win-rate live.
- **FR-13 (Slot-Aware Recommendations, Role Pinching, Champion Burning & Enemy Response):**
  - Early slots prioritize **Safe Blind Anchors** and **Flex Picks**, flagging **Volatile Blinds** with a warning.
  - Ban Phase 2 automatically activates the **Role Pinching Radar**, highlighting remaining comfort champions in the opponent's 2 open roles.
  - Surface **Champion Burn Value** when taking an enemy star pick permanently removes it from Games 2–5.
  - Show **Top 3 Predicted Opponent Responses** for the next turn.
- **FR-14 (Mid–Jungle Prio, Bot 2v2 & 6-Axis Composition Radar):** Live evaluation of Mid–Jungle tempo pairing, Top/Mid/Bot early lane priority (for 5:00 Voidgrubs / First Dragon), Bot 2v2 synergy identity, AP/AD damage balance, Frontline, Engage/CC, Range/Waveclear, and Early/Mid/Late scaling curve — plus a **Draft-to-Macro 3-Point Game Plan**.
- **FR-15 (Fast Cockpit UX, Scenario Branching & Real Series Loader):**
  - Keyboard-first auto-advance input (type partial name + `Enter` to lock active slot, 1-click lock from recommendation cards, `Ctrl+Z` undo, optional 30s mock-draft timer).
  - **What-If / Plan B Branching:** Save and compare an alternative draft branch side-by-side from any turn.
  - **Load Real Pro Series:** 1-click loader to hydrate the board with an actual GRID pro series (e.g., Cloud9 Kia Bo5) and simulate alternate branches.
  - **3-Second Between-Game Calibration (`Blue/Red Won → Next Game`):** Locks the 10 played champions for Fearless, updates live tournament calibration state in-session, and recommends Blue vs. Red side selection for the next game.

### D. Game 3–5 Chokepoint Simulator, Stage Binder & i18n (`web/`)
- **FR-16 (Game 3–5 Fearless Chokepoint Simulator):** Quantifies per-role champion pool depth and lets coaches simulate targeting 1–2 opponent roles in Games 1–2 to inspect which player's comfort pool collapses first in Games 3–5.
- **FR-17 (Riot-Compliant 1-Page Printable Stage Binder):** Clean `@media print` / PDF-ready single-page stage cheat sheet summarizing priority bans, IF–THEN decision tree / Plan B branches, Fearless lockouts & pinched roles, Mid–Jungle prio/side cues, and Top 3 "How to Win" bullets.
- **FR-18 (Multi-Language i18n):** English (`en`) strict default with instant language switcher supporting Korean (`ko`), Chinese (`zh`), Spanish (`es`), and Turkish (`tr`) across all UI chrome and parameterized coaching templates.

---

## 3. Non-Functional Requirements (`NFR`)

- **NFR-01 (Interactive Latency):** Every live draft action (ban, pick, undo, slider drag, branch switch) MUST recompute win-rate, flex constraints, and recommendations in **< 100 ms** client-side.
- **NFR-02 (Initial Load & Bundle Budget):** Deployed web app MUST load cleanly with zero cold-start backend wait (static/edge Next.js hosting) and keep aggregated JSON payloads lean (< 5 MB total gzipped, lazy-loaded per module/team if needed).
- **NFR-03 (ETL Performance & Determinism):** Full Python ETL over all valid GRID LoL games MUST complete cleanly on a standard laptop (< 120 s) and produce deterministic, reproducible JSON outputs.
- **NFR-04 (Automated Test Coverage):**
  - `etl/`: `pytest` suite covering rollback handling (`!`), `session_valid` filtering, `2885343` dual session, Empirical Bayes bounds, and output schema validity.
  - `web/`: `vitest` suite covering exact 20-step turn sequence, Fearless lockout enforcement across Games 1–5, constraint-propagated flex resolution, win-rate bounds `[0, 100]` & factor sum consistency, and i18n key completeness across all 5 locales.
- **NFR-05 (Visual & Responsive Quality):** Zero layout overflow or clipped controls at Desktop (`1440×900`), Laptop (`1280×800`), Mobile (`390×844`), and Print A4/Letter (`Stage Binder`).
- **NFR-06 (Accessibility & Clarity):** Tabular numerals (`tabular-nums`) for all percentages/timings, WCAG AA text contrast on dark esports surfaces, keyboard-accessible draft input (`Enter` / `Escape` / `Ctrl+Z`).
