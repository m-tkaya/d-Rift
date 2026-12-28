# JetBrains PyCharm 2026.3, JetBrains Air & Qodana Evidence Pack

This folder stores **real, verifiable JetBrains workflow evidence** captured inside **PyCharm 2026.3.2** with **JetBrains Air (`Agent Sessions`)**, **JetBrains AI**, **PyCharm Code Inspections**, and **JetBrains Qodana** for Criterion 1 (*Technological Implementation*) and the *Best AI-Powered Workflow Story (\$1,000)* bonus prize.

## Evidence Index

| File | Description |
|---|---|
| [`junie-sessions.md`](junie-sessions.md) | Full factual log of our PyCharm + JetBrains Air / JetBrains AI engineering sessions, exact prompts, modified files, Qodana notes, and verification results (`44/44 pytest`, `114/114 vitest`, `36/36 Playwright E2E`, `43/43 Kotlin` = `237` automated tests, `verify_compliance.py PASS`). |
| [`01-pycharm-air-opponent-card.jpg`](01-pycharm-air-opponent-card.jpg) | Real PyCharm 2026.3.2 + JetBrains Air session compacting `OpponentLockInCard.tsx`, cleaning unused web imports, running Qodana on `etl/`, and passing automated tests + `verify_compliance.py`. *(Authentic chronological Session 2 capture at `42 vitest / 13 pytest` prior to subsequent expansion to `237` tests; the "Since last turn" IDE change tree includes local untracked PyCharm index files outside Git, while `verify_compliance.py` enforces 0 external/raw files in Git.)* |
| [`02-pycharm-inspections.png`](02-pycharm-inspections.png) | Live PyCharm `Code → Inspect Code` capture on `etl/` with `.venv [3.15.1]` bound showing **0 Python errors** during inspection (`3 warnings`, `79 Python weak warnings` at snapshot moment; subsequently resolved alongside Qodana's `bootstrap` config for `numpy`/`zstandard`). |
| [`03-pycharm-compliance-pass.jpg`](03-pycharm-compliance-pass.jpg) | PyCharm one-click Run Configuration (`d-Rift: Compliance & Test Gatekeeper`) passing with `0 errors, 0 warning(s)` and exit code `0`. |
| [`04-pycharm-air-mcp-scouting.jpg`](04-pycharm-air-mcp-scouting.jpg) | Live **PyCharm 2026.3 + JetBrains Air** agent session connected via `AI → Air → MCP Servers` (`mcp.json`) calling `d-rift-scouting/get_validation_proof` and `d-rift-scouting/scout_matchup` (`Made 2 MCP calls`) to produce a verified Cloud9 Kia vs. LYON coaching brief inside the IDE. *(Authentic chronological V3 capture at `52.0%` holdout Top-5 prior to our V4.1 FISTA upgrade to `54.84%` 2026 Holdout / `60.76%` 2025-H2 Val.)* |
| [`05-pycharm-drift-plugin.png`](05-pycharm-drift-plugin.png) | Live **PyCharm 2026.3.2** running our native **Kotlin IntelliJ Platform plugin (`jetbrains-plugin/`)** on `examples/c9-vs-lyon-bo5.drift.json` — showing live red/yellow squiggles (`1 Error · 1 Warning`: Hard Fearless `Orianna` conflict + `23%` Nocturne Phase-1 ban risk), 15-parameter ranked Top-3 **`Alt+Enter` safe pivot quick-fixes** (`Anivia` / `Mel` / `Hwei` with inline diff preview), and the right-side **`d-Rift Scout`** Tool Window (`2026 RoFS`, diagnostics & per-game comp profiles). *(Authentic chronological `1.0` capture at `Elo 1591 vs 1673` showing `Anivia / Mel / Hwei`; current `1.1.0` build runs against rounded `Elo 1591 vs 1674` with ranked Top-3 `Anivia / Aurora / Ziggs` and adds `DRIFT_SYNERGY_MISMATCH`, Web-identical centered 2-stage 2026 RoFS Minimax parity ["Claim Blue Map Side vs LYON"], full TS===Kotlin champion set parity, 4-pick null-safe & 0-carry Galio / 2-bruiser tankless checks, `Scrollable` word-wrap, off-EDT header sniffing, `LafManagerListener` Light/Dark `JBColor`, mtime JSON caching, atomic 2–4 slot Coordinated Packages with `null`-safe PSI rewrites, and live in-memory `Document` Tool Window sync.)* |

## Pre-Configured JetBrains Assets in Repo

- `.idea/runConfigurations/dRift_Compliance_Gate.xml` — 1-click full compliance + pytest + vitest gate
- `.idea/runConfigurations/dRift_Python_Tests.xml` — 1-click `pytest -v` in `etl/`
- `.idea/runConfigurations/dRift_Web_Tests.xml` — 1-click `vitest` in `web/`
- `.idea/runConfigurations/dRift_Web_Dev.xml` — 1-click Next.js dev server
- `.idea/runConfigurations/dRift_Build_ETL.xml` — 1-click GRID ETL rebuild
- `.idea/runConfigurations/dRift_MCP_Server.xml` — 1-click read-only stdio MCP server (`scripts/drift_mcp.py`, protocol `2025-06-18`) for JetBrains AI Assistant / Junie (**10** deterministic scouting, RoFS Minimax, Patch Intel, Outcome, Bo5 Linter & exact-parity draft tools, `$0` runtime)
- `.junie/guidelines.md` — Spec-driven safety constitution enforced during JetBrains Air / Junie sessions
- `qodana.yaml` + `etl/qodana.yaml` + `.github/workflows/ci.yml` + `jetbrains-plugin/` — Automated JetBrains Qodana (`v2026.2` GA, `PyTypeHintsInspection` enabled, `failThreshold: 0`) static analysis + standalone offline native Kotlin IntelliJ/PyCharm IDE plugin (`43/43` Kotlin JUnit 5 + IntelliJ JSON & custom `.drift` DSL PSI tests + `buildPlugin` + `verifyPluginStructure` + JetBrains Plugin Verifier `Compatible`) + GitHub Actions CI (`44/44 pytest` + `114/114 vitest` + `36/36 Playwright E2E` + `43/43 Kotlin` = `237` automated tests)
