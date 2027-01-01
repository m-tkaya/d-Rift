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

- **Zero-leakage, exact-parity ML draft engine:** Temporal walk-forward validated **V4.6 Fearless Full-Vocab Phase-Split FISTA Softmax + Stage-2 Top-40 `log_Z_tail` Residual GBDT** on 2026 pro matches (**`58.57%`** Top-5 next-move accuracy overall [`18.3×` vs random], **`61.25%`** on 2025-H2 validation, **`63.7%` Top-3 / `83.4%` Top-5** on Ban-Sheet Reranking conditional on `68.8%` Top-12 coverage, **`58.02%`** on Hard Fearless G3–5, `LogLoss 2.9423`, `ECE 5.2%/2.65%`, `104` learned FISTA weights `≥ 0` incl. zero-byte Fearless `role_avail_meta_share`, `fearless_comfort`, conditional `open_pick_rate`, Fearless `owner_remaining_pool_share`, and `series_ban_recency` + `218` compact depth-3 phase-split trees [`26.0 KB` JSON]), with bit-for-bit Python (`etl/src/drift_etl`) === TypeScript (`web/src/lib/draft/scorer.ts`) === MCP parity verified across 40/40 ranks by automated tests.
- **Zero API keys, zero runtime cost (`$0`):** Runs 100% locally/statically from precomputed compact JSON bundles (`3.73 MiB < 4.00 MiB`, `708.8 KiB` gzipped, `485 kB` First Load JS) with instant client-side inference + live 2-Ply Expectimax EV + off-thread Web Worker Monte Carlo — no hallucinating chatbots, no external LLM latency.
- **Coach-ready depth:** Combines 2026 First-Selection side/pick-order optimization, Hard Fearless pool-cliff pinches, Meta vs. 5-Starter opponent lock-in flex detection (`TRUE ROSTER FLEX`, `FAKE FLEX`, `PLAYER POCKET OFF-ROLE`), post-draft / pre-game early-macro walk-forward proof (`Jungle Start 75.6% / 79.05% strong reads`, `GD@14 Lead 61.0% vs 59.7% Elo+Side`, pre-game `First Dragon 60.1% / 70.4% on n=27 strong reads`), 8 structured AI sparring opponents, 8 live coach focus overlays, and a pure-stdlib read-only 10-tool JetBrains MCP server (`scripts/drift_mcp.py`).

## Operating Context

- Five streamlined connected coaching workspaces synced by a global `[Bo1 | Bo3 | Bo5]` header format pill:
  1. **Prep (`PrepBrief` + `ScoutingWorkspace`):** Matchup selector (`44` teams), above-the-fold 2-column Broadcast War Brief (5 evidence-backed calls + 0–14m 2D Rift Macro Map), unified 5v5 Lane Matchups table with `PlayerPoolDrawer`, interactive "Who can we run out of champions?" Target Priority Dumbbell card with Counter-Play Pivot, scrim intel notes + `Paste Pools`, League Fearless Vulnerability Radar (24 teams with 2026 data, 2025 archive behind a toggle), and 1-click drill-downs.
  2. **Plan (`Bo5SeriesPlanner`):** `Bo1` single-game, `Bo3`, and `Bo5` Hard Fearless blueprints, First-Selection side calls, live Fearless/Veto linter with 1-click swaps, and `.drift` / `.drift.json` / CSV exports.
  3. **Practice (`Bo5SeriesPlanner` Scrim Lab):** Off-thread 2,000-series Monte Carlo pool erosion curve + live `Mark Ready` / `Won't play` / `Paste Pools` practice simulator propagating live into `Prep`, `Plan`, and `Draft`.
  4. **Draft (`DraftCockpitView`):** 20-turn interactive pick/ban board (`Bo1 | Bo3 | Bo5`), 1-click `Try G3 Fearless (20 burned)` demo shortcut, `#1 Call` spotlight with softmax explanation & model factor details, `OpponentLockInCard`, `ChampionGrid`, AI sparring & focus scenario drawer, and Fearless pressure strip.
  5. **Proof (`ProofLab`):** Temporal walk-forward validation hero (`58.57%`), **"What d-Rift Measures vs. Honest Limits"** 3-pillar transparency card, ablation table, replay audits, and methodology receipts.
- Supporting tools accessible without cluttering the primary shell: `CommandSearchModal` (`⌘K`), `TeamSwitcherModal`, `EvidenceDrawer`, `PatchIntelDrawer`, `MethodologyDrawer`, `ChampionFilmRoomModal`, `StageWhiteboardModal`, `PrintableStageSheet`, `GuidedTour`, `ScoutingWorkspace`, `MatchupPoolMatrixView`, `PlayerIntelligenceView`.

## Capabilities and Constraints

- **Must preserve 100% of existing product logic and tests:** `tsc --noEmit` (0 errors), `vitest` (`304/304` including `40/40` Python===TS V4.6 parity + 44-team × 3-strategy Bo5/Bo3 integrity gate + 220-starter unified `>=3g` Comfort Pool SSoT & 0 Dumbbell paradoxes + live Veto sync + League Vulnerability Radar (24 teams by default, 44 with the 2025 archive) / Paste Pools invariants + 1,892-pair Self-Scout [Bo1/Bo3/Bo5] & Attack Brief invariants + SSoT Comp Guard & 5-Axis symmetric troll guards + Worker parity + 173 canonical `/api/art` dd_key allowlist), `Playwright E2E` (`100/100` against production `next start` across Desktop Light/Dark, `1280×800` & Mobile `390×844` incl. global `Bo1/Bo3/Bo5`, V2/V5 cross-screen regressions, Dumbbell/Practice/Radar, `Try G3 Fearless` & Proof Honest Limits), `pytest` (`63/63`), Kotlin (`48/48` JetBrains IDE plugin tests on Gradle `9.2.1` / JDK `21+`), `next build` (`485 kB` First Load JS), and `python scripts/verify_compliance.py` (`PASS`) — **515 automated tests**.
- **Bundle & compliance constraints:** Do not modify `web/public/data/*.json` beyond `< 4.00 MiB` (`3.73 MiB` verified, `708.8 KiB` gzipped). Zero raw GRID files. Zero occurrences of the legacy brand name anywhere in rendered UI. Public UI is cleanly English-only (`COMP-06`).
- **Responsive breakpoints:** Must hold clean layout with zero horizontal overflow at `1440×900`, `1272×800` (3-column Live Draft intact), and `390×844` mobile.
- **Interaction craft:** Apply Emil Kowalski design-engineering discipline (tactile `:active` scale feedback, custom `ease-out` curves, origin-aware popovers, zero animation on high-frequency keyboard actions, interruptible transitions, `prefers-reduced-motion` support).

## Brand Commitments

- **Product name:** `d-Rift` (rebranded cleanly; zero legacy naming in UI).
- **Anti-generic mandate:** Explicitly rejects the generic AI-generated dark-navy + glowing-cyan/pink frosted-glass bento template common across hackathon projects. Must stand out immediately as a crafted, intentional studio product.
- **Custom brand mark & crests:** Bespoke **Split-Diamond Rift Monolith** SVG emblem (`DRiftLogo.tsx`) paired with 44 bespoke geometric pro team crests (`TeamCrest` in `TacticalPrimitives.tsx`, zero third-party trademark logo hotlinks).

## Evidence on Hand

- `web/public/data/*.json` — 1,697 official 2025–2026 GRID matches (444 in 2026 + 1,253 in 2025; `44` teams, `173` legal Patch 16.24.1 champions, `validation_report.json`, `draft_model.json`, `patch_intel.json`, `showcase_series.json`).
- `docs/jetbrains/` — 5 verified PyCharm 2026.3 + JetBrains Air + Live MCP + Inspect Code + Compliance gate + Native Kotlin Plugin screenshots.
- Automated verification suite (`304/304` Vitest, `100/100` Playwright E2E, `63/63` Pytest, `48/48` Kotlin = **515 tests**, `verify_compliance.py`).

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
