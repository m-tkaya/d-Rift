import fs from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect, gotoWorkspace } from "./fixtures";

async function lockTopCall(page: Page) {
  const lockBtn = page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first();
  await expect(lockBtn).toBeVisible();
  await lockBtn.click();
}

test.describe("Bo5 Series Plan — 5-Game Fearless Matrix, Monte Carlo & Scrim Rx (1440x900)", () => {
  test("7. renders all 5 lane rows of the Bo5 matrix above the 1440x900 fold (0-scroll)", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    await expect(page.locator("h1")).toContainText(/Bo5|Series Plan/i);
    await expect(page.getByTestId("bo5-exec-strip")).toBeVisible();
    await expect(page.getByTestId("bo5-exec-strip")).toContainText(/G1→G5 Pool \d+→\d+/);
    const lanes = ["TOP", "JGL", "MID", "BOT", "SUP"];
    const laneHeaders = page.getByTestId("bo5-lane-row");
    await expect(laneHeaders).toHaveCount(5);

    for (let i = 0; i < 5; i++) {
      const row = laneHeaders.nth(i);
      await expect(row).toContainText(lanes[i]);
      const box = await row.boundingBox();
      expect(box, `Lane row ${lanes[i]} missing bounding box`).not.toBeNull();
      expect(
        box!.y,
        `Lane row ${lanes[i]} starts below 900px fold (y=${box!.y})`
      ).toBeLessThan(900);
      expect(
        box!.y + box!.height,
        `Lane row ${lanes[i]} bottom (${box!.y + box!.height}) overflows 900px fold`
      ).toBeLessThanOrEqual(905);
    }
  });

  test("8. runs Optimal Spend / Save / Deny Hungarian solver + Monte Carlo SVG + 4-Champ Scrim Prescription", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    const optimalBtn = page.getByRole("button", { name: /Optimal Spend \/ Save \/ Deny/i });
    await optimalBtn.click();
    await expect(optimalBtn).toHaveAttribute("aria-pressed", "true");

    // Verify strategy state persists across Prep -> Plan navigation (never falsely resets to Comfort First)
    await page.getByRole("navigation", { name: "Primary workflow" }).getByRole("button", { name: "Prep" }).click();
    await page.getByRole("navigation", { name: "Primary workflow" }).getByRole("button", { name: /^Plan$/i }).click();
    await expect(page.getByRole("button", { name: /Optimal Spend \/ Save \/ Deny/i })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /Auto-Fill: Comfort First/i })).toHaveAttribute("aria-pressed", "false");

    // 50/50 unique champions budgeted with 0 Hard Fearless errors
    await expect(page.locator("main")).toContainText("50/50");
    await expect(page.locator("main")).toContainText("0 Err");

    // Verify Role Pinch & Pool Cliff tab + 2nd-Order Counter-Adaptation Watch
    await page.getByTestId("bo5-tab-pinch").click();
    await expect(page.getByTestId("pinch-counter-adaptation")).toBeVisible();
    await expect(page.getByTestId("pinch-counter-adaptation")).toContainText("Counter-Adaptation Watch");

    // Switch to Pool Erosion & Scrim Plan tab -> Monte Carlo SVG + Web Worker + Elo-linked P(G4)/P(G5)
    await page.getByTestId("bo5-tab-sim").click();
    const mcSection = page.getByTestId("bo5-monte-carlo-scrim-section");
    await expect(mcSection).toBeVisible();
    await expect(mcSection).toHaveAttribute("data-mc-runtime", "worker", { timeout: 10_000 });
    await expect(mcSection).toContainText("2,000 Series · Live Worker");
    await expect(mcSection).toContainText(/Reach G4/);
    await expect(mcSection).toContainText(/Reach G5/);

    const svg = page.getByTestId("bo5-erosion-svg");
    await expect(svg).toBeVisible();
    await expect(svg.locator("polyline")).toHaveCount(1);
    await expect(svg.locator("polygon")).toHaveCount(1);
    await expect(svg.locator("circle")).toHaveCount(5);

    // Weekly 4-Champion Pro-Synergy Scrim Prescription
    const rxSection = page.getByTestId("bo5-scrim-prescription");
    await expect(rxSection).toBeVisible();
    await expect(rxSection).toContainText("#1");
    await expect(rxSection).toContainText("#2");
    await expect(rxSection).toContainText("#3");
    await expect(rxSection).toContainText("#4");
    await expect(rxSection).toContainText(/−\d+\.\d+pp risk/);
  });

  test("9. clicks a Bo5 cell to open inline picker and swaps a champion cleanly", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    const midRow = page.getByTestId("bo5-lane-row").nth(2);
    // Game 2 Our MID cell button (index 2 in row's buttons: G1 our, G1 opp, G2 our)
    const g2OurBtn = midRow.locator("button").nth(2);
    const beforeText = await g2OurBtn.innerText();
    await g2OurBtn.click();

    const filterInput = page.locator("#bo5-cell-champion-filter");
    await expect(filterInput).toBeVisible();
    // Escape cleanly dismisses inline picker drawer
    await page.keyboard.press("Escape");
    await expect(filterInput).toBeHidden();
    await g2OurBtn.click();
    await expect(filterInput).toBeVisible();
    await filterInput.fill("Ahri");
    await page.getByRole("button", { name: /^Ahri/i }).first().click();

    await expect(filterInput).toBeHidden();
    const afterText = await g2OurBtn.innerText();
    expect(afterText).toContain("Ahri");
    expect(afterText).not.toBe(beforeText);
  });

  test("10. detects Hard Fearless duplicate conflict in Linter and resolves it with 1-click swap", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    // Read Game 1 MID champion name from our cell
    const midRow = page.getByTestId("bo5-lane-row").nth(2);
    const g1MidBtn = midRow.locator("button").nth(0);
    const g1Champ = (await g1MidBtn.locator("div.truncate").first().innerText()).trim();
    expect(g1Champ.length).toBeGreaterThan(1);

    // Inject intentional duplicate into Game 2 MID (using picker drawer scoped container!)
    const g2MidBtn = midRow.locator("button").nth(2);
    await g2MidBtn.click();
    const filterInput = page.locator("#bo5-cell-champion-filter");
    await expect(filterInput).toBeVisible();
    await filterInput.fill(g1Champ);
    const pickerDrawer = filterInput.locator("xpath=ancestor::div[contains(@class,'border-[#38BDF8]/45')]");
    await pickerDrawer
      .locator(".drawer-scroll button")
      .filter({ hasText: g1Champ })
      .first()
      .click();

    // Fearless Linter must flag >= 1 Err and offer 1-click Swap Alternative
    await expect(page.locator("main")).toContainText(/[1-9]\s*Err/);
    await expect(page.locator("main")).toContainText("Conflict!");

    const swapBtn = page.getByRole("button", { name: /Swap Alternative/i }).first();
    await expect(swapBtn).toBeVisible();
    await swapBtn.click();

    await expect(page.locator("main")).toContainText("0 Err");
  });

  test("11. exports native .drift DSL file with valid match and game lines", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("plan-export-menu-btn").click();
    await page.getByTestId("export-drift-dsl-btn").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.drift$/);

    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    const content = fs.readFileSync(filePath!, "utf-8");
    expect(content).toContain("match Cloud9 Kia vs LYON");
    expect(content).toContain("game 1:");
    expect(content).toContain("opp  1:");
  });

  test("12. exports Excel-ready CSV file with all 5 games and starters", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("plan-export-menu-btn").click();
    await page.getByRole("menuitem", { name: /Export CSV/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);

    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    const content = fs.readFileSync(filePath!, "utf-8");
    expect(content).toContain("Game,Lane,Cloud9 Kia Starter");
    expect(content).toContain("Game 5");
  });

  test("13. copies evidenced Weekly 4-Champion Scrim Plan Markdown via Copy Scrim Plan button", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    // Intercept clipboard writes deterministically across headless contexts
    await page.evaluate(() => {
      (window as unknown as { __copiedScrimPlan?: string }).__copiedScrimPlan = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copiedScrimPlan?: string }).__copiedScrimPlan = text;
          },
        },
      });
    });

    await page.getByTestId("bo5-tab-sim").click();
    const copyBtn = page.getByTestId("copy-scrim-plan-btn");
    await copyBtn.scrollIntoViewIfNeeded();
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();

    await expect(copyBtn).toContainText("Copied Plan");
    const copied = await page.evaluate(
      () => (window as unknown as { __copiedScrimPlan?: string }).__copiedScrimPlan ?? ""
    );
    expect(copied).toContain("Weekly 4-Champion Scrim Plan");
    expect(copied).toContain("G4–5 Thin-Pick Risk:");
    expect(copied).toContain("pp risk");
    expect(copied).toContain("Game 4");
  });

  test("37. toggles per-game 2026 First Selection (Red + FP), shows G1-2 -> G3-5 Deep-Series Decay, and launches Live Draft with SP5 Counter Budget", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    // 1. Deep-Series Reality Check renders real G1-2 -> Fearless G3-5 splits inside Pool Erosion tab
    await page.getByTestId("bo5-tab-sim").click();
    const decayCard = page.getByTestId("bo5-deep-series-decay");
    await decayCard.scrollIntoViewIfNeeded();
    await expect(decayCard).toBeVisible();
    await expect(decayCard).toContainText("Deep-Series Reality Check");
    await expect(decayCard).toContainText(/G1–2:/);
    await expect(decayCard).toContainText(/G3–5:/);

    // 2. Return to Series Budget tab and decouple Game 3 to Red + 1st Pick independently
    await page.getByTestId("bo5-tab-budget").click();
    await page.evaluate(() => window.scrollTo(0, 0));
    const g3SideBtn = page.getByTestId("bo5-g3-side-btn");
    const g3OrderBtn = page.getByTestId("bo5-g3-order-btn");
    await expect(g3SideBtn).toHaveText("Blue");
    await expect(g3OrderBtn).toHaveText("1st");
    await g3SideBtn.click();
    await expect(g3SideBtn).toHaveText("Red");
    await expect(g3OrderBtn).toHaveText("1st");

    // 3. Launch Game 3 into Live Draft -> preserves Red + 1st Pick (FP) + Game 3 + G3 Fearless Split badge
    const g3Header = g3SideBtn.locator("xpath=ancestor::div[contains(@class,'studio-tile')]");
    await g3Header.getByRole("button", { name: /^Draft$/i }).click();

    await expect(page.locator("main")).toContainText("Game 3 · 0/20");
    await expect(page.getByTestId("live-deep-series-badge")).toBeVisible();
    await expect(page.getByTestId("live-deep-series-badge")).toContainText("G3 Fearless Split");
    // Scoreboard reflects launched Red + 1st Pick (FP)
    await expect(page.getByRole("button", { name: "Red", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "1st Pick (FP)", exact: true }).first()).toBeVisible();

    // 4. Advance through 6 Phase-1 bans to Pick Turn 7 -> verify R5/SP5 Counter Budget strip inside RolePriorityCard
    for (let i = 0; i < 6; i++) {
      await lockTopCall(page);
    }
    await expect(page.locator("main")).toContainText("Game 3 · 6/20");
    const r5Strip = page.getByTestId("r5-counter-budget-strip");
    await expect(r5Strip).toBeVisible({ timeout: 8_000 });
    await expect(r5Strip).toContainText(/SP5 Counter Watch/i);
    await expect(r5Strip).toContainText(/LYON holds SP5/i);

    // 5. Flip pick order to 2nd Pick (SP) -> SP5 ownership flips cleanly to Our SP5 Budget (We hold SP5)
    await page.getByRole("button", { name: "1st Pick (FP)", exact: true }).first().click();
    await expect(r5Strip).toContainText(/Our SP5 Budget/i);
    await expect(r5Strip).toContainText(/We hold SP5/i);
  });

  test("40. Global Bo1/Bo3/Bo5 switcher orders Bo1 < Bo3 < Bo5, renders 30/30 Bo3 matrix, Markov Bo3 odds, 6 Predicted Phase-1 Bans, Comp Story, and clean MID picker", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "bo3");

    // 1. Global format switcher placement: Bo1 < Bo3 < Bo5 in left-to-right order with Bo3 active
    const bo1Btn = page.getByTestId("global-fmt-bo1");
    const bo3Btn = page.getByTestId("global-fmt-bo3");
    const bo5Btn = page.getByTestId("global-fmt-bo5");
    await expect(bo1Btn).toBeVisible();
    await expect(bo3Btn).toBeVisible();
    await expect(bo5Btn).toBeVisible();
    await expect(bo3Btn).toHaveAttribute("aria-pressed", "true");
    const bo1Box = await bo1Btn.boundingBox();
    const bo3Box = await bo3Btn.boundingBox();
    const bo5Box = await bo5Btn.boundingBox();
    expect(bo1Box!.x).toBeLessThan(bo3Box!.x);
    expect(bo3Box!.x).toBeLessThan(bo5Box!.x);

    // 2. 3-game matrix (30/30), unmistakable YOU/side labels + Bo3 Series Odds & Game 1 Deep-Dive Blueprint Panel
    await expect(page.locator("header")).toContainText("YOU");
    await expect(page.locator("h1")).toContainText(/Bo3/i);
    await expect(page.locator("main")).toContainText("30/30");
    await expect(page.getByTestId("bo5-g1-side-btn")).toHaveText("Blue");
    await expect(page.getByTestId("bo5-g1-order-btn")).toHaveText("1st Pick");
    await expect(page.getByTestId("bo5-g2-side-btn")).toHaveText("Red");
    await expect(page.getByTestId("bo5-g2-order-btn")).toHaveText("2nd Pick");

    const bpPanel = page.getByTestId("series-game-blueprint-panel");
    await bpPanel.scrollIntoViewIfNeeded();
    await expect(bpPanel).toBeVisible();
    await expect(bpPanel).toContainText(/Bo3 Series Odds & Game 1 Deep-Dive/i);
    await expect(bpPanel).toContainText("2–0:");
    await expect(bpPanel).toContainText("2–1:");
    await expect(bpPanel).toContainText(/Phase-1 Bans \(G1\)/i);
    await expect(bpPanel).toContainText(/Comp Story & Win Condition/i);
    await expect(bpPanel).toContainText(/C9 \(Blue\):/);
    await expect(bpPanel).toContainText(/LYON \(Red\):/);
    await expect(bpPanel).toContainText(/Enemy Watch & Plan B/i);

    const driverStrip = page.getByTestId("series-win-driver-strip");
    await expect(driverStrip).toBeVisible();
    await expect(driverStrip).toContainText("Pregame Base");
    await expect(driverStrip).toContainText("Draft Impact");

    // Verify Markov scoreline percentages sum to exact 100%
    const bpText = await bpPanel.innerText();
    const scoreMatches = [...bpText.matchAll(/\b[0-2]–[0-2]:\s*(\d+)%/g)].map((m) => Number(m[1]));
    expect(scoreMatches.length).toBe(4);
    expect(scoreMatches.reduce((a, b) => a + b, 0)).toBe(100);

    // 3. Switch inspected tab to Game 3 -> shows 20 prior Fearless burned, G3 bans, and SAVE anchor lock in right sidebar
    await page.getByTestId("series-blueprint-tab-g3").click();
    await expect(bpPanel).toContainText(/Game 3 Deep-Dive/i);
    await expect(bpPanel).toContainText("20 picks burned (bans reset)");
    await expect(bpPanel).toContainText(/Phase-1 Bans \(G3\)/i);
    await expect(page.locator("main")).toContainText(/SAVE locked:/i);

    // 4. Open Game 1 MID inline picker -> shows explicit 'games' / '% P+B' and NEVER leaks Nasus into default MID
    await page.evaluate(() => window.scrollTo(0, 0));
    const midRow = page.getByTestId("bo5-lane-row").nth(2);
    await midRow.getByRole("button").first().click();
    const filterInput = page.locator("#bo5-cell-champion-filter");
    await expect(filterInput).toBeVisible();
    const pickerDrawer = filterInput.locator("xpath=ancestor::div[contains(@class,'rounded-2xl')][1]");
    await expect(pickerDrawer).toContainText(/games|game|% P\+B/);
    await expect(pickerDrawer).not.toContainText(/\b\d+g\b/);
    await expect(pickerDrawer).not.toContainText("Nasus");
  });

  test("41. Audit F-08/F-21: Optimal Spend strategy survives F5 reload via sessionStorage and Bo3 Reality Check uses G3 (never G3-5)", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    const optBtn = page.getByRole("button", { name: /Optimal Spend/i });
    await optBtn.click();
    await expect(optBtn).toHaveAttribute("aria-pressed", "true");
    // Capture every assigned champion across all 5 lanes x 5 games (immune to transient aria-hidden avatar monograms)
    const readBoardChamps = () =>
      page
        .getByTestId("bo5-lane-row")
        .locator("img[alt]")
        .evaluateAll((imgs) => imgs.map((el) => el.getAttribute("alt") ?? ""));
    const boardBefore = await readBoardChamps();
    expect(boardBefore.length).toBeGreaterThanOrEqual(25);

    // Reload page (F5) -> Optimal Spend strategy and full 5-lane board must persist
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /Optimal Spend/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    const boardAfter = await readBoardChamps();
    expect(boardAfter).toEqual(boardBefore);

    // F-21: Bo3 Deep-Series Reality Check must display G3: and never stale G3-5:
    await gotoWorkspace(page, "bo3");
    await page.getByTestId("bo5-tab-sim").click();
    const decayCard = page.getByTestId("bo5-deep-series-decay");
    await expect(decayCard).toBeVisible();
    await expect(decayCard).toContainText("G3:");
    await expect(decayCard).not.toContainText("G3–5:");
  });

  test("44. Phase 1 Global Bo1/Bo3/Bo5 switcher syncs Prep, Plan, Practice & Live Draft cleanly", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    // Default Bo5 -> switch globally to Bo1 -> Prep adapts its 5th row to Single Game Focus
    await page.getByTestId("global-fmt-bo1").click();
    await expect(page.getByTestId("global-fmt-bo1")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("prep-format-badge")).toContainText("Bo1 · Single Game");
    await expect(page.locator("main")).toContainText("Bo1 Stage Draft Focus");

    // Navigate to Plan -> Bo1 renders single-game blueprint (10/10) with Launch Bo1 Live Draft CTA
    await page.getByTestId("nav-tab-plan").click();
    await expect(page.getByTestId("bo1-single-game-banner")).toBeVisible();
    await expect(page.locator("main")).toContainText("10/10");
    await expect(page.getByTestId("bo1-launch-draft-btn")).toBeVisible();

    // Launch into Live Draft -> Scoreboard shows Bo1 · Single Game (no Fearless carryover badge)
    await page.getByTestId("bo1-launch-draft-btn").click();
    await expect(page.getByTestId("scoreboard-bo1-badge")).toBeVisible();
    await expect(page.getByTestId("scoreboard-fearless-pill")).toHaveCount(0);

    // Switch back to Bo5 and open Practice tab -> directly surfaces 2,000-sim Pool Erosion & Scrim Rx
    await page.getByTestId("global-fmt-bo5").click();
    await expect(page.getByTestId("scoreboard-fearless-pill")).toBeVisible();
    await page.getByTestId("nav-tab-practice").click();
    await expect(page.getByTestId("bo5-monte-carlo-scrim-section")).toBeVisible();
    await expect(page.getByTestId("bo5-scrim-prescription")).toBeVisible();
  });

  test("45. Phase 2: Target Priority Dumbbell, Practice Add/Skip & Paste Pools, and 44-Team League Vulnerability Radar", async ({
    strictPage: page,
  }) => {
    // 1. Prep: Editorial Dumbbell Target Priority card renders 5 starters & interactive counter-play pivot (lives exclusively on Prep!)
    await gotoWorkspace(page, "prep");
    const dumbbell = page.getByTestId("series-target-dumbbell");
    await dumbbell.scrollIntoViewIfNeeded();
    await expect(dumbbell).toBeVisible();
    await expect(dumbbell).toContainText("Who can we run out of champions?");
    const prescription = page.getByTestId("dumbbell-prescription-panel");
    const beforeRx = await prescription.innerText();
    // Click a non-selected starter row -> prescription updates dynamically
    const radioRows = dumbbell.locator('[role="radio"]');
    await expect(radioRows).toHaveCount(5);
    await radioRows.nth(1).click();
    await expect(radioRows.nth(1)).toHaveAttribute("aria-checked", "true");
    const afterRx = await prescription.innerText();
    expect(afterRx).not.toBe(beforeRx);
    await expect(prescription).toContainText("Counter-Play Pivot:");

    // 2. Practice: Live + Add to Pool, Won't Play skip, and Paste Pools modal
    await page.getByTestId("nav-tab-practice").click();
    const rxSection = page.getByTestId("bo5-scrim-prescription");
    await expect(rxSection).toBeVisible();

    const firstAddBtn = rxSection.locator('[data-testid^="practice-add-"]').first();
    await expect(firstAddBtn).toBeVisible();
    await firstAddBtn.click();
    await expect(page.getByTestId("practice-active-adds-strip")).toBeVisible();

    const firstSkipBtn = rxSection.locator('[data-testid^="practice-skip-"]').first();
    await expect(firstSkipBtn).toBeVisible();
    await firstSkipBtn.click();
    await expect(page.getByTestId("practice-active-adds-strip")).toContainText("1 skipped");

    await page.getByTestId("practice-header-paste-btn").click();
    const pasteModal = page.getByTestId("paste-pools-modal");
    await expect(pasteModal).toBeVisible();
    await page.getByTestId("paste-pools-textarea").fill("Loki: Galio, LeBlanc\nTop\tMonkeyKing");
    await expect(page.getByTestId("paste-pools-preview")).toContainText("Galio");
    await expect(page.getByTestId("paste-pools-preview")).toContainText("Wukong");
    await page.getByTestId("paste-pools-submit-btn").click();
    await expect(pasteModal).toBeHidden();
    await expect(page.getByTestId("practice-active-adds-strip")).toContainText("Galio");
    await expect(page.getByTestId("practice-active-adds-strip")).toContainText("Wukong");

    // 3. Prep -> Team Scouting: League Vulnerability Radar with That's us benchmark, plain-English labels & 1-click Plan Pinch
    await page.getByTestId("nav-tab-prep").click();
    await page.getByRole("tab", { name: /Team Scouting/i }).first().click();
    const radar = page.getByTestId("league-vulnerability-radar");
    await expect(radar).toBeVisible();
    await expect(radar).toContainText("That's us");
    await expect(radar).toContainText("comfort picks");
    await expect(radar).not.toContainText(/\b\d+g\b/);
    await page.getByTestId("radar-region-all").click();
    await expect(radar).toContainText("24 Teams");
    await expect(radar).not.toContainText("2025 data");
    await page.getByTestId("radar-include-archive").check();
    await expect(radar).toContainText("44 Teams");
    await expect(radar).toContainText("2025 data");
    await page.getByTestId("radar-include-archive").uncheck();
    await expect(radar).toContainText("24 Teams");
    const targetBtn = radar.locator('[data-testid^="radar-target-btn-"]').first();
    await expect(targetBtn).toBeVisible();
    await targetBtn.click();
    await expect(page.locator("h1")).toContainText(/Hard Fearless Series Plan/i);
  });

  test("V2 Audit E2E Regressions: Plan Veto live sync (F2-03), .drift.json export (F2-14), and Practice Light SVG dark-ink contrast (F2-05)", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");
    await expect(page.locator("h1")).toContainText(/Hard Fearless Series Plan/i);

    // F2-14: Export menu offers .drift, .drift.json Coach Pack, and CSV
    await page.getByTestId("plan-export-menu-btn").click();
    await expect(page.getByTestId("export-drift-dsl-btn")).toBeVisible();
    await expect(page.getByTestId("export-drift-json-btn")).toBeVisible();
    await page.keyboard.press("Escape");

    // F2-03: Veto Orianna & Syndra on Loki -> Plan MID picks immediately purge both champions!
    await page.getByTestId("plan-player-btn-our-mid").click();
    const drawer = page.getByTestId("player-pool-drawer");
    await expect(drawer).toBeVisible();
    await drawer.getByTestId("override-orianna-veto").click();
    await drawer.getByTestId("override-syndra-veto").click();
    await drawer.getByTestId("drawer-done-btn").click();
    await expect(drawer).toBeHidden();

    // Confirm none of our 5 planned MID slots in Plan contain vetoed Orianna or Syndra
    for (let g = 1; g <= 5; g++) {
      const slot = page.getByTestId(`plan-our-pick-g${g}-mid`);
      await expect(slot).toBeVisible();
      await expect(slot).not.toContainText("Orianna");
      await expect(slot).not.toContainText("Syndra");
    }

    // F2-05: Switch to Practice in Studio Light -> SVG value labels MUST render dark ink (NOT #F8FAFC white-on-white!)
    await page.getByTestId("nav-tab-practice").click();
    const svg = page.getByTestId("bo5-erosion-svg");
    await expect(svg).toBeVisible();
    const labelFills = await svg.locator("text").evaluateAll((nodes) =>
      nodes.map((n) => getComputedStyle(n).fill)
    );
    expect(labelFills.length).toBeGreaterThanOrEqual(8);
    for (const fill of labelFills) {
      expect(fill, "Practice Light SVG text must NEVER be near-white #F8FAFC / #E2E8F0").not.toMatch(
        /rgb\((24[0-9]|25[0-5]|22[0-9]),\s*(24[0-9]|25[0-5]|23[0-9])/
      );
    }
  });
});
