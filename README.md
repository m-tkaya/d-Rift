# DraftEdge

**Pro League of Legends Macro Scouting, Bo5 Global Fearless Draft Simulator & Riot-Compliant Stage Binder Platform**  
Built for the **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026 (Category 2: League of Legends)**.

> **Attribution & Legal Notice:** Match data is provided by GRID (`cloud9esports/stl-hackathon-2026-grid-starter`). DraftEdge is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

---

## Core Capabilities

- **Prep Room (Opponent Macro Scouting):** Real pro team profiles across LCK, LEC, LTA, and LCS (including **Cloud9 Kia**), data-backed **"How to Win"** insights, 2D Summoner's Rift early-game (`0–14 min`) `{x, y}` pressure heatmaps, and **Tournament Adaptive Calibration** (Historical Prior vs. Active Tournament drift).
- **Bo5 Fearless Draft & Scenario Simulator:** Full tournament turn order (`B1-R1-R2...`), Game 1–5 permanent Fearless lockouts, **Ban Intent Classification** (Target Ban / Meta Denial / Setup Tell), **Meta vs. Roster Flex** with constraint-propagated role locking, **Mid–Jungle 2v2 & Lane Prio**, **Bot 2v2 Synergy**, **6-Axis Composition Radar**, **2nd Ban Phase Role Pinching**, **Champion Burning**, **Explainable Live Win-Rate** with `Meta ↔ Player Comfort` slider, **Plan A / Plan B Branching**, and **Real GRID Pro Series Loader**.
- **Game 3–5 Fearless Chokepoint Simulator:** Simulates multi-game champion pool exhaustion and Blue vs. Red side selection strategy.
- **Riot-Compliant 1-Page Printable Stage Binder:** Clean `@media print` / PDF stage cheat sheet designed specifically for Riot Games LAN stage rules (where laptops/tablets/OCR/LCU hooks are prohibited and only physical notes are permitted).
- **Multi-Language Coaching UI:** English (`en`) default with instant switching to Korean (`ko`), Chinese (`zh`), Spanish (`es`), and Turkish (`tr`).

---

## Repository Structure

```text
draftedge/
├── AGENTS.md                   # Non-negotiable engineering & hackathon compliance rules
├── LICENSE                     # MIT Open-Source License
├── docs/REQUIREMENTS.md        # Traceable FR, NFR, and COMP specification
├── scripts/verify_compliance.py# Automated license, zero-raw-data, and test gatekeeper
├── etl/                        # Python ETL & explainable analytics pipeline (PyCharm)
└── web/                        # Next.js + TypeScript coaching web app (WebStorm)
```

---

## External GRID Dataset Setup (Required for Re-Running ETL)

Per hackathon data-licensing rules, raw GRID data files are **never committed** to this repository. Clone the official starter repository **alongside** `draftedge`:

```bash
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
cd ../stl-hackathon-2026-grid-starter
git sparse-checkout set lol meta
```

Then verify compliance from the `draftedge` root:

```bash
python scripts/verify_compliance.py
```

---

## License

Released under the [MIT License](LICENSE).
