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

- **Zero-leakage, exact-parity ML draft engine:** Temporal walk-forward validated V4.1 FISTA Softmax on 2026 pro matches (**`54.84%`** Top-5 next-move accuracy overall, **`60.76%`** on 2025-H2 validation, **`62.6%` Top-3 / `81.9%` Top-5** on Ban-Sheet Reranking conditional on `67.8%` Top-12 coverage, `60` learned FISTA weights `≥ 0` [`42` active / `18` zeroed] incl. 6 factorized trait-cross comp terms + 3 fixed decay/window params), with bit-for-bit Python (`etl/src/drift_etl`) === TypeScript (`web/src/lib/draft-engine.ts`) === MCP parity verified across 40/40 ranks by automated tests.
- **Zero API keys, zero runtime cost (`$0`):** Runs 100% locally/statically from precomputed compact JSON bundles (`3.91 MiB < 4.00 MiB`, `714.1 KiB` gzipped, `383 kB` First Load JS) with instant client-side inference + off-thread Web Worker Monte Carlo — no hallucinating chatbots, no external LLM latency.
- **Coach-ready depth:** Combines 2026 First-Selection side/pick-order optimization, Hard Fearless pool-cliff pinches, Meta vs. 5-Starter opponent lock-in flex detection (`TRUE ROSTER FLEX`, `FAKE FLEX`, `PLAYER POCKET OFF-ROLE`), post-draft / pre-game early-macro walk-forward proof (`Jungle Start 75.6% / 79.05% strong reads`, `GD@14 Lead 61.0% vs 59.7% Elo+Side`, pre-game `First Dragon 60.1% / 70.4% on n=27 strong reads`), 8 structured AI sparring opponents, 8 live coach focus overlays, and a pure-stdlib read-only 10-tool JetBrains MCP server (`scripts/drift_mcp.py`).

## Operating Context

- Three primary connected coaching workflows plus verifiable proof:
  1. **Prep (`PrepBrief`):** Matchup selector (`44` teams), 5 evidence-backed game-plan calls with clickable match receipts, scrim intel notes, and 1-click drill-downs.
  2. **Series Plan (`Bo5SeriesPlanner`):** Games 1–5 Hard Fearless pool-cliff simulation, targeted ban directives, and First-Selection side calls.
  3. **Live Draft (`DraftCockpitView`):** 20-turn interactive pick/ban board (Blue/Red columns, `#1 Call` recommendation card with splash backdrop & model factor details, `OpponentLockInCard` flex/counter/2v2 threat/0–14m jungler plan read, `ChampionGrid`, AI sparring & focus scenario drawer, Fearless pressure strip).
  4. **Proof (`ProofLab`):** Temporal walk-forward validation metrics, ablation table, replay audits, and methodology receipts.
- Supporting tools accessible without cluttering the primary shell: `CommandSearchModal` (`⌘K`), `TeamSwitcherModal`, `EvidenceDrawer`, `PatchIntelDrawer`, `MethodologyDrawer`, `ChampionFilmRoomModal`, `StageWhiteboardModal`, `PrintableStageSheet`, `GuidedTour`, `ScoutingWorkspace`, `MatchupPoolMatrixView`, `PlayerIntelligenceView`.

## Capabilities and Constraints

- **Must preserve 100% of existing product logic and tests:** `tsc --noEmit` (0 errors), `vitest` (`114/114` including `40/40` Python===TS parity + `B=24` block-bootstrap symmetry + 946-pair 15f Bo5 reach unification + exact 25-slot Hungarian Bo5 optimality + deterministic `N=2,000` Monte Carlo pool erosion + 44/44 role-legal Scrim Prescription + Phase-2 `Comp Deny` ban advisor + Phase-2 Softmax non-collapse & Flex override propagation + hardened Scrim CSV importer & Copy Scrim Plan Markdown + opponent SP-ban display alignment + Hard CC / Low CC / Solo Anti-Heal & Anti-Shield advisories), `Playwright E2E` (`36/36` against production `next start` across Desktop Light/Dark & Mobile `390×844`, incl. real Web Worker MC verification, Stage Focus toggle, ChampionGrid dot legend, Scrim CSV import, Phase-2 `Comp Deny`, `Copy Scrim Plan`, opponent SP B1 alignment, Dark Mode contrast & Mobile Series Plan non-overlap), `pytest` (`44/44` including `B=24` block-bootstrap symmetry, 15-feature Player-Elo/WHR/GD@14-SRS zero-leakage & statistically significant dual-slice 2026 holdout, exact unpruned `recent_form_wr` on all 44 teams, V4.1 trait-cross + starter-hygiene, zero-coercion GRID telemetry recovery, untruncated pools, fair fitted Meta+Open-Role baseline, empirical blind safety, early-macro zero-leakage, causal feature ablation, 173-champ ontology, EB shrinkage, direct/module CLI invocation & pure-stdlib 10-tool MCP V2 parity), Kotlin (`43/43` JetBrains IDE plugin tests: `25` JUnit 5 + `7` JSON PSI + `11` custom `.drift` DSL `BasePlatformTestCase` tests incl. Lexer/Parser/Highlighter/StructureView/Annotator/Gutter/Autocomplete/Special-Char insertion/Standalone bundled offline 44-team `.zip` + JetBrains Plugin Verifier `Compatible`), `next build` (`383 kB` First Load JS), and `python scripts/verify_compliance.py` (`PASS`) — **237 automated tests**.
- **Bundle & compliance constraints:** Do not modify `web/public/data/*.json` beyond `< 4.00 MiB` (`3.91 MiB` verified, `714.1 KiB` gzipped). Zero raw GRID files. Zero occurrences of the legacy brand name anywhere in rendered UI. Public UI is cleanly English-only (`COMP-06`).
- **Responsive breakpoints:** Must hold clean layout with zero horizontal overflow at `1440×900`, `1272×800` (3-column Live Draft intact), and `390×844` mobile.
- **Interaction craft:** Apply Emil Kowalski design-engineering discipline (tactile `:active` scale feedback, custom `ease-out` curves, origin-aware popovers, zero animation on high-frequency keyboard actions, interruptible transitions, `prefers-reduced-motion` support).

## Brand Commitments

- **Product name:** `d-Rift` (rebranded cleanly; zero legacy naming in UI).
- **Anti-generic mandate:** Explicitly rejects the generic AI-generated dark-navy + glowing-cyan/pink frosted-glass bento template common across hackathon projects. Must stand out immediately as a crafted, intentional studio product.
- **Custom brand mark & crests:** Bespoke **Split-Diamond Rift Monolith** SVG emblem (`DRiftLogo.tsx`) paired with 44 bespoke geometric pro team crests (`TeamCrest` in `TacticalPrimitives.tsx`, zero third-party trademark logo hotlinks).

## Evidence on Hand

- `web/public/data/*.json` — 1,697 official 2025–2026 GRID matches (444 in 2026 + 1,253 in 2025; `44` teams, `173` legal Patch 16.24.1 champions, `validation_report.json`, `draft_model.json`, `patch_intel.json`, `showcase_series.json`).
- `docs/jetbrains/` — 5 verified PyCharm 2026.3 + JetBrains Air + Live MCP + Inspect Code + Compliance gate + Native Kotlin Plugin screenshots.
- Automated verification suite (`114/114` Vitest, `36/36` Playwright E2E, `44/44` Pytest, `43/43` Kotlin = **237 tests**, `verify_compliance.py`).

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
