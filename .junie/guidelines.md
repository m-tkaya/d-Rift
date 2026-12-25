# JetBrains Junie Guidelines — d-Rift V6 ("Prep → Plan → Draft")

Always read `AGENTS.md` and `docs/REQUIREMENTS.md` before modifying ETL, ML, or frontend code.

## Non-Negotiable Gates
1. **Zero Raw GRID Data (`COMP-01`)**: Never commit `.zst`, `.jsonl`, `.parquet`, `.sqlite`, `.duckdb`, or GRID metadata CSVs. Keep `stl-hackathon-2026-grid-starter` outside the repository.
2. **Strict Data Size Budget (`NFR-02`)**: Total uncompressed `web/public/data/*.json` + `teams/*.json` MUST stay strictly `< 4.0 MB`.
3. **Zero Future Leakage & Exact Parity**:
   - Never use end-of-season priors, future games, or non-causal role/coach stats inside walk-forward backtest loops.
   - Any change to `etl/src/drift_etl/models_and_backtest.py` MUST preserve bit-for-bit Python===TypeScript parity verified by `web/src/lib/draft-engine.test.ts` (`parity_vectors` tolerance `< 0.0005` on softmax probabilities).
   - `logistic_weights` MUST remain strictly non-negative (`all(w >= 0)`), symmetric (`intercept === 0.0`, `P(A) + P(B) === 1.0000`), with `map_side_blue > first_pick_order`.
4. **Honest GRID Telemetry Only**: Never expose PvE `damagePerMinute` or `damagePercentage` as champion damage. Use verified GRID metrics (`Control Wards/g`, `Wards Cleared/m`, `Oracle Lens`, `Solo Kills/Deaths`, synchronized `±0s` `GD@14`, `Baron Power Play`, `Closeout%/Comeback%`, `killAssistsReceivedFromPlayer`, real 2D `0:55–3:30` jungle pathing).
5. **Verification Before Sign-Off**:
   - Run `python scripts/verify_compliance.py` (`0 errors, 0 warnings`).
   - Run `cd etl && pytest -v` (`30/30` green, incl. early-macro zero-leakage, 173-champ ontology, EB shrinkage & MCP parity), `cd web && npx vitest run` (`79/79` green), `cd jetbrains-plugin && ./gradlew test buildPlugin` (`14/14` Kotlin green), and `npm run build` (**123 automated tests**).
