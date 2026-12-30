# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Pro League of Legends head coaches, assistant coaches, and draft analysts preparing for Best-of-5 (Bo5) matches and operating live 20-turn Fearless Draft pick/ban phases in scrim rooms and backstage green rooms.
- **Secondary evaluators:** Cloud9 × JetBrains Sky's The Limit Hackathon judges (including Cloud9 esports coaching staff and engineering judges) reviewing the live product in 60-second walkthroughs on desktop (`1272px`–`1440px`) and mobile (`390px`).

## Product Purpose

d-Rift is a pro League of Legends macro scouting, Bo5 Hard Fearless series planning, and live 20-turn draft coaching studio built on 1,697 official 2025–2026 GRID matches (444 in 2026 + 1,253 in 2025; `44` teams, `173` legal Patch 16.24.1 champions / `156` pro-seen in backtest, `v16.17`). Success means a coach (or Cloud9 judge) can trust the scouting brief within 60 seconds, plan multi-game Hard Fearless champion-pool cliffs, operate live pick/ban decisions with opponent flex/synergy reads at zero latency, and immediately recognize d-Rift as a bespoke, authoritative esports coaching tool rather than a generic AI-generated dark dashboard.

## Positioning

- **Zero-leakage, exact-parity ML draft engine:** Temporal walk-forward validated **V4.6 Fearless Full-Vocab Phase-Split FISTA Softmax + Stage-2 Top-40 `log_Z_tail` Residual GBDT** on 2026 pro matches (**`57.92%`** Top-5 next-move accuracy overall, **`61.48%`** on 2025-H2 validation, **`64.0%` Top-3 / `83.0%` Top-5** on Ban-Sheet Reranking conditional on `68.8%` Top-12 coverage, **`57.92%`** on Hard Fearless G3–5, `LogLoss 2.9704`, `ECE 5.2%/3.4%`, `104` learned FISTA weights `≥ 0` [`67` active / `37` zeroed] incl. zero-byte Fearless `role_avail_meta_share`, `fearless_comfort`, conditional `open_pick_rate`, Fearless `owner_remaining_pool_share`, and `series_ban_recency` + `218` compact depth-3 phase-split trees [`26.1 KB` JSON]), with bit-for-bit Python (`etl/src/drift_etl`) === TypeScript (`web/src/lib/draft-engine.ts`) === MCP parity verified across 40/40 ranks by automated tests.
- **Zero API keys, zero runtime cost (`$0`):** Runs 100% locally/statically from precomputed compact JSON bundles (`3.78 MiB < 4.00 MiB`, `723.9 KiB` gzipped, `431 kB` First Load JS) with instant client-side inference + live 2-Ply Expectimax EV + off-thread Web Worker Monte Carlo — no hallucinating chatbots, no external LLM latency.
- **Coach-ready depth:** Combines 2026 First-Selection side/pick-order optimization, Hard Fearless pool-cliff pinches, Meta vs. 5-Starter opponent lock-in flex detection (`TRUE ROSTER FLEX`, `FAKE FLEX`, `PLAYER POCKET OFF-ROLE`), post-draft / pre-game early-macro walk-forward proof (`Jungle Start 75.6% / 79.05% strong reads`, `GD@14 Lead 61.0% vs 59.7% Elo+Side`, pre-game `First Dragon 60.1% / 70.4% on n=27 strong reads`), 8 structured AI sparring opponents, 8 live coach focus overlays, and a pure-stdlib read-only 10-tool JetBrains MCP server (`scripts/drift_mcp.py`).

## Operating Context

- Three primary connected coaching workflows plus verifiable proof:
  1. **Prep (`PrepBrief`):** Matchup selector (`44` teams), 5 evidence-backed game-plan calls with clickable match receipts, scrim intel notes, and 1-click drill-downs.
  2. **Series Plan (`Bo5SeriesPlanner`):** Games 1–5 Hard Fearless pool-cliff simulation, targeted ban directives, and First-Selection side calls.
  3. **Live Draft (`DraftCockpitView`):** 20-turn interactive pick/ban board (Blue/Red columns, `#1 Call` recommendation card with splash backdrop & model factor details, `OpponentLockInCard` flex/counter/2v2 threat/0–14m jungler plan read, `ChampionGrid`, AI sparring & focus scenario drawer, Fearless pressure strip).
  4. **Proof (`ProofLab`):** Temporal walk-forward validation metrics, ablation table, replay audits, and methodology receipts.
- Supporting tools accessible without cluttering the primary shell: `CommandSearchModal` (`⌘K`), `TeamSwitcherModal`, `EvidenceDrawer`, `PatchIntelDrawer`, `MethodologyDrawer`, `ChampionFilmRoomModal`, `StageWhiteboardModal`, `PrintableStageSheet`, `GuidedTour`, `ScoutingWorkspace`, `MatchupPoolMatrixView`, `PlayerIntelligenceView`.

## Capabilities and Constraints

- **Must preserve 100% of existing product logic and tests:** `tsc --noEmit` (0 errors), `vitest` (`141/141` including `40/40` Python===TS V4.6 parity + 44-team × 3-strategy Bo5/Bo3 integrity gate [0 Err/Warn, 0 Optimal 0W-2L+ traps, 0 Plan-B lint regressions, exact Cliff=Pinch parity & Opp duplicate swap] + 1,892-pair Self-Scout 0-duplicate/0-pronoun-leak invariant + SSoT Hero Pipeline + Bo3 CoachPack/`?s=` roundtrip + 44-team 0 `0W-2L+` trap invariant + AI Joint Double-Pick / Phase-2 Comp Deny + Worker baseline reuse + Hungarian side fidelity + bidirectional AI `lane_counters` + monotonic `comfortSlider` + ban-free Fearless `save_alert` + Bo3 Scrim Markdown + Phase-4 `2-Ply Expectimax` + Phase-2 zero-centered `comp_tempo_harmony` + Phase-1 5-Support 0-carry/off-role regression + `B=24` block-bootstrap symmetry + 946-pair 15f Bo5 reach unification + exact 25-slot Hungarian Bo5 optimality + deterministic `N=2,000` Monte Carlo pool erosion + 44/44 role-legal Scrim Prescription + Phase-2 `Comp Deny` ban advisor + hardened Scrim CSV importer), `Playwright E2E` (`41/41` against production `next start` across Desktop Light/Dark & Mobile `390×844` incl. full Bo3 Hard Fearless series), `pytest` (`48/48` including V4.6 MCP recency/outcome/Bo5 linter hardening + zero-centered MCP FP1 tempo + ProofLab `.drift` DSL grammar check + unconfounded full-GBDT 5-group ablation + V4.6 Full-Vocab Fearless GBDT lift, Phase-2 5-bin Outcome Reliability Calibration + `Pre-Draft Only` baseline + `B=2,000` series-block paired CI, `B=24` block-bootstrap symmetry, 15-feature Player-Elo/WHR/GD@14-SRS zero-leakage & pure-stdlib 10-tool MCP V2 40/40 parity), Kotlin (`44/44` JetBrains IDE plugin tests: `25` JUnit 5 + `7` JSON PSI + `12` custom `.drift` DSL `BasePlatformTestCase` tests), `next build` (`431 kB` First Load JS), and `python scripts/verify_compliance.py` (`PASS`) — **274 automated tests**.
- **Bundle & compliance constraints:** Do not modify `web/public/data/*.json` beyond `< 4.00 MiB` (`3.78 MiB` verified, `723.9 KiB` gzipped). Zero raw GRID files. Zero occurrences of the legacy brand name anywhere in rendered UI. Public UI is cleanly English-only (`COMP-06`).
- **Responsive breakpoints:** Must hold clean layout with zero horizontal overflow at `1440×900`, `1272×800` (3-column Live Draft intact), and `390×844` mobile.
- **Interaction craft:** Apply Emil Kowalski design-engineering discipline (tactile `:active` scale feedback, custom `ease-out` curves, origin-aware popovers, zero animation on high-frequency keyboard actions, interruptible transitions, `prefers-reduced-motion` support).

## Brand Commitments

- **Product name:** `d-Rift` (rebranded cleanly; zero legacy naming in UI).
- **Anti-generic mandate:** Explicitly rejects the generic AI-generated dark-navy + glowing-cyan/pink frosted-glass bento template common across hackathon projects. Must stand out immediately as a crafted, intentional studio product.
- **Custom brand mark & crests:** Bespoke **Split-Diamond Rift Monolith** SVG emblem (`DRiftLogo.tsx`) paired with 44 bespoke geometric pro team crests (`TeamCrest` in `TacticalPrimitives.tsx`, zero third-party trademark logo hotlinks).

## Evidence on Hand

- `web/public/data/*.json` — 1,697 official 2025–2026 GRID matches (444 in 2026 + 1,253 in 2025; `44` teams, `173` legal Patch 16.24.1 champions, `validation_report.json`, `draft_model.json`, `patch_intel.json`, `showcase_series.json`).
- `docs/jetbrains/` — 5 verified PyCharm 2026.3 + JetBrains Air + Live MCP + Inspect Code + Compliance gate + Native Kotlin Plugin screenshots.
- Automated verification suite (`141/141` Vitest, `41/41` Playwright E2E, `48/48` Pytest, `44/44` Kotlin = **274 tests**, `verify_compliance.py`).

## Product Principles

1. **Coach scan speed over decorative chrome:** Every visual decision must sharpen scanability during live Bo5 draft pressure — never obscure team side (Blue vs. Red), turn ownership, champion portraits, or win-rate evidence.
2. **Unmistakable editorial-grade craft:** Replace generic glow, glass blur, and nested rounded cards with intentional material hierarchy, typography, and structural discipline.
3. **Proof is never hidden:** Every scouting call and ML recommendation ties directly to real 2026 match counts, pro win rates, and zero-leakage validation receipts.
4. **Tactile, honest motion:** Micro-interactions feel crisp, immediate, and physically grounded — never sluggish, bouncy, or distracting during rapid draft clicking.
5. **Cohesive end-to-end identity:** Header, brand emblem, team crests, Prep, Series Plan, Live Draft, and Proof all speak one unified design language.

## Accessibility & Inclusion

- WCAG AA contrast (`≥ 4.5:1` body text, `≥ 3:1` large text and interactive controls).
- Full keyboard navigation (`⌘K` search, Escape dismissal, shortcuts modal, visible `:focus-visible` ring themed to the palette).
- Respect `prefers-reduced-motion: reduce` and gate hover transforms behind `@media (hover: hover) and (pointer: fine)`.
