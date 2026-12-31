# d-Rift — Agent Constitution & Non-Negotiable Rules (v3.1)

This repository is built for the **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends + Bonus: Best AI-Powered Workflow Story)**.
Every AI coding agent (Antigravity, JetBrains Junie, JetBrains Air, or any subagent) MUST read and obey this file before making any edit.

## 1. Non-Negotiable Compliance Red Lines (Instant Disqualification If Broken)
1. **ZERO Raw or Per-Game Mirror GRID Data in Repo (`COMP-01`):**
   - NEVER copy, generate, stage, or commit `.zst`, `.jsonl`, `.parquet`, `.sqlite`, `.sqlite3`, `.duckdb`, raw match logs, per-game corpus mirrors, or copies of `meta/*.csv` inside this repository.
   - The official starter dataset MUST live **outside** this repo at `../stl-hackathon-2026-grid-starter` (or `STL_DATA_DIR` env var).
   - `web/public/data/*.json` (committed for the public live judge demo) MUST contain **strictly aggregate statistical summaries & model weights** plus **at most 4–5 small Cloud9 Kia showcase series draft excerpts**. Optional local full-corpus drill-down caches MUST write ONLY to gitignored `web/.local-data/`.
2. **Riot Games Legal Jibber Jabber & Competitive Integrity (`COMP-04`, `COMP-05`):**
   - Maintain MIT `LICENSE` at repo root.
   - Display Riot's full official legal boilerplate + GRID attribution in both `README.md` and the live app footer:
     *"Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc."*
   - NEVER add LCU hooks, memory readers, or live screen-OCR cheats. Stage support is delivered via a Riot-compliant **1-Page Printable Stage Sheet (`@media print`)**.
3. **English-Only Public UI (`COMP-06`):** Public web application runs cleanly in global `en` (English) matching global pro League of Legends coaching tools.
4. **Zero Paid Runtime Dependencies (`COMP-08`):** Deployed web app MUST operate at **$0 runtime cost** with zero required API keys through February 3, 2027 (any LLM narrator feature MUST be strictly optional BYOK with full deterministic default).
5. **JetBrains Tooling Evidence (`COMP-07`):** Maintain clean `.idea/` project config (excluding user-private `workspace.xml`) and accurate `AI_SHOWCASE.md`.

## 2. Anti-Drift & Zero-Relaxation Rules
1. **Immutable Specification:** `docs/REQUIREMENTS.md` (v3.1) is the single source of truth for all `COMP-*`, `FR-*`, and `NFR-*` items.
2. **No Silent Weakening:** An agent MUST NEVER delete, relax, mock, stub, mark `skip`/`xfail`, or weaken any requirement in `docs/REQUIREMENTS.md`, any test assertion, or any check in `scripts/verify_compliance.py` without explicit written user approval.
3. **Zero Fabricated Numbers:** Every metric, tell, coach DNA trait, pool depth, and backtest figure MUST be computed by `etl/` from real GRID data with sample size `k/n` and Wilson/Bayesian uncertainty handling.
   - Win% and its 90% band use learned weights only. Hand-set coach rules (`Structural Risk`, `Comp Guard`) are labelled as rules and may order suggestions, never move Win%.
4. **Anti-AI-Slop UI Mandate:** NEVER use generic purple/neon SaaS gradients, glassmorphism cards, marketing landing hero banners, or emoji-stuffed pills. Build a high-density, broadcast/pit-wall tactical instrument (`Operate` craft: hairline `1px` architectural grids, matte obsidian/slate surfaces, functional color encoding only, monospace `tabular-nums` on every metric).
5. **Mandatory Gate Check:** Run `python scripts/verify_compliance.py` before marking any milestone complete and confirm **0 errors**.
