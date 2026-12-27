import fs from "node:fs";
import { test, expect, gotoWorkspace } from "./fixtures";

test.describe("Bo5 Series Plan — 5-Game Fearless Matrix, Monte Carlo & Scrim Rx (1440x900)", () => {
  test("7. renders all 5 lane rows of the Bo5 matrix above the 1440x900 fold (0-scroll)", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");

    await expect(page.locator("h1")).toContainText(/Bo5|Series Plan/i);
    await expect(page.getByTestId("bo5-exec-strip")).toBeVisible();
    await expect(page.getByTestId("bo5-exec-strip")).toContainText(/MC \d+→\d+/);
    const lanes = ["TOP", "JGL", "MID", "BOT", "SUP"];
    const laneHeaders = page.locator("main").locator("div.grid.grid-cols-\\[118px_repeat\\(5\\,1fr\\)\\].items-stretch");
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

    // 50/50 unique champions budgeted with 0 Hard Fearless errors
    await expect(page.locator("main")).toContainText("50/50");
    await expect(page.locator("main")).toContainText("0 Err");

    // Monte Carlo Pool Erosion (G1 -> G5) SVG + Web Worker execution + Elo-linked P(G4) / P(G5)
    const mcSection = page.getByTestId("bo5-monte-carlo-scrim-section");
    await expect(mcSection).toBeVisible();
    await expect(mcSection).toHaveAttribute("data-mc-runtime", "worker", { timeout: 6_000 });
    await expect(mcSection).toContainText("N=2,000 · Web Worker");
    await expect(mcSection).toContainText(/P\(G4\)/);
    await expect(mcSection).toContainText(/P\(G5\)/);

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

    const midRow = page
      .locator("div.grid.grid-cols-\\[118px_repeat\\(5\\,1fr\\)\\].items-stretch")
      .nth(2);
    // Game 2 Our MID cell button (index 2 in row's buttons: G1 our, G1 opp, G2 our)
    const g2OurBtn = midRow.locator("button").nth(2);
    const beforeText = await g2OurBtn.innerText();
    await g2OurBtn.click();

    const filterInput = page.locator("#bo5-cell-champion-filter");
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
    const midRow = page
      .locator("div.grid.grid-cols-\\[118px_repeat\\(5\\,1fr\\)\\].items-stretch")
      .nth(2);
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
    await page.getByRole("button", { name: /Export CSV/i }).click();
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
    expect(copied).toContain("P(G4)");
  });
});
