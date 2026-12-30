# JetBrains Junie Guidelines — d-Rift V6 ("Prep → Plan → Draft")

Always read `AGENTS.md` and `docs/REQUIREMENTS.md` before modifying ETL, ML, or frontend code.

## Non-Negotiable Gates
1. **Zero Raw GRID Data (`COMP-01`)**: Never commit `.zst`, `.jsonl`, `.parquet`, `.sqlite`, `.duckdb`, or GRID metadata CSVs. Keep `stl-hackathon-2026-grid-starter` outside the repository.
2. **Strict Data Size Budget (`NFR-02`)**: Total uncompressed `web/public/data/*.json` + `teams/*.json` MUST stay strictly `< 4.00 MiB` (`< 900 KiB` gzipped).
3. **Zero Future Leakage & Exact Parity**:
   - Never use end-of-season priors, future games, or non-causal role/coach stats inside walk-forward backtest loops.
   - Any change to `etl/src/drift_etl/models_and_backtest.py` MUST preserve bit-for-bit Python===TypeScript parity verified by `web/src/lib/draft-engine.test.ts` (`parity_vectors` tolerance `< 0.0005` on softmax probabilities).
   - `logistic_weights` MUST remain strictly non-negative (`all(w >= 0)`), symmetric (`intercept === 0.0`, `P(A) + P(B) === 1.0000`), with `map_side_blue > first_pick_order`.
4. **Honest GRID Telemetry Only**: Never expose PvE `damagePerMinute` or `damagePercentage` as champion damage. Use verified GRID metrics (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens`, `Solo Kills/Deaths`, synchronized `±0s` `GD@14`, `Baron Power Play`, `Closeout%/Comeback%`, `killAssistsReceivedFromPlayer`, real 2D `0:55–3:30` jungle pathing).
5. **Verification Before Sign-Off**:
   - Run `python scripts/verify_compliance.py` (`0 errors, 0 warnings` — runs `50/50` pytest, `144/144` vitest, `tsc --noEmit`, `< 4.00 MiB` raw / `< 900 KiB` gzipped budget, `< 180s` ETL timing, pure-stdlib 10-tool MCP check, license & Riot/GRID checks).
   - Run `cd etl && pytest -v` (`50/50` green [`49 passed, 1 skipped` without external GRID dir]), `cd web && npx tsc --noEmit && npx vitest run --no-file-parallelism && npm run build && npx playwright test` (`144/144` Vitest + `46/46` Playwright E2E green), and `cd jetbrains-plugin && ./gradlew test buildPlugin verifyPluginProjectConfiguration verifyPluginStructure` on JDK `21+` / Gradle `9.2.1` (`45/45` Kotlin tests green) — **285 automated tests**.
