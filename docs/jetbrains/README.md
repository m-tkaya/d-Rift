# JetBrains PyCharm 2026.3, JetBrains Air & Qodana Evidence Pack

This folder stores **real, verifiable JetBrains workflow evidence** captured inside **PyCharm 2026.3.2** with **JetBrains Air (`Agent Sessions`)**, **JetBrains AI**, **PyCharm Code Inspections**, and **JetBrains Qodana** for Criterion 1 (*Technological Implementation*) and the *Best AI-Powered Workflow Story (\$1,000)* bonus prize.

## Evidence Index

| File | Description |
|---|---|
| [`junie-sessions.md`](junie-sessions.md) | Full factual log of our PyCharm + JetBrains Air / JetBrains AI engineering sessions, exact prompts, modified files, Qodana notes, and verification results (`27/27 pytest`, `71/71 vitest` = `98` automated tests, `verify_compliance.py PASS`). |
| [`01-pycharm-air-opponent-card.jpg`](01-pycharm-air-opponent-card.jpg) | Real PyCharm 2026.3.2 + JetBrains Air session compacting `OpponentLockInCard.tsx`, cleaning unused web imports, running Qodana on `etl/`, and passing automated tests + `verify_compliance.py`. |
| [`02-pycharm-inspections.png`](02-pycharm-inspections.png) | PyCharm `Code → Inspect Code` whole-project analysis on `d-rift` confirming **0 JavaScript/TypeScript errors** and **0 Python errors**. |
| [`03-pycharm-compliance-pass.jpg`](03-pycharm-compliance-pass.jpg) | PyCharm one-click Run Configuration (`d-Rift: Compliance & Test Gatekeeper`) passing with `0 errors, 0 warning(s)` and exit code `0`. |
| [`04-pycharm-air-mcp-scouting.jpg`](04-pycharm-air-mcp-scouting.jpg) | Live **PyCharm 2026.3 + JetBrains Air** agent session connected via `AI → Air → MCP Servers` (`mcp.json`) calling `d-rift-scouting/get_validation_proof` and `d-rift-scouting/scout_matchup` (`Made 2 MCP calls`) to produce a verified Cloud9 Kia vs. LYON coaching brief inside the IDE. |

## Pre-Configured JetBrains Assets in Repo

- `.idea/runConfigurations/dRift_Compliance_Gate.xml` — 1-click full compliance + pytest + vitest gate
- `.idea/runConfigurations/dRift_Python_Tests.xml` — 1-click `pytest -v` in `etl/`
- `.idea/runConfigurations/dRift_Web_Tests.xml` — 1-click `vitest` in `web/`
- `.idea/runConfigurations/dRift_Web_Dev.xml` — 1-click Next.js dev server
- `.idea/runConfigurations/dRift_Build_ETL.xml` — 1-click GRID ETL rebuild
- `.idea/runConfigurations/dRift_MCP_Server.xml` — 1-click read-only stdio MCP server (`scripts/drift_mcp.py`) for JetBrains AI Assistant / Junie (6 deterministic scouting & exact-parity draft tools, `$0` runtime)
- `.junie/guidelines.md` — Spec-driven safety constitution enforced during JetBrains Air / Junie sessions
- `qodana.yaml` + `.github/workflows/ci.yml` — Automated JetBrains Qodana (`2026.3`) static analysis + GitHub Actions CI (`27/27 pytest` + `71/71 vitest` = `98` automated tests)
