import type { Page } from "@playwright/test";
import { test, expect, gotoWorkspace } from "./fixtures";

/** V6-01 / V6-02: going back to Plan between games must not lose what was really played. */

const ROLES = ["top", "jungle", "mid", "bot", "support"] as const;
const main = (page: Page) => page.locator("main");

async function lockTopCall(page: Page) {
  await page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first().click();
}

/** Plays Game 1 to the end, locks a loss and returns the champions it burned. */
async function loseGameOne(page: Page): Promise<string[]> {
  await gotoWorkspace(page, "draft");
  for (let i = 0; i < 20; i++) await lockTopCall(page);
  await expect(main(page)).toContainText("Game 1 · 20/20");
  await page.getByRole("button", { name: /Lock Result: Loss/i }).first().click();
  await page.getByRole("button", { name: /Lock Game 1 & Start Game 2/i }).click();
  await expect(main(page)).toContainText("Game 2 · 0/20");
  return burnedInSession(page);
}

const burnedInSession = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const raw = window.sessionStorage.getItem("drift_live_session_v1") ?? "{}";
    return ((JSON.parse(raw) as { burn?: Array<{ champion: string }> }).burn ?? []).map((b) => b.champion).sort();
  });

async function expectOpenGamesAvoid(page: Page, burned: string[]) {
  for (let g = 2; g <= 5; g++) {
    for (const r of ROLES) {
      const ours = page.getByTestId(`plan-our-pick-g${g}-${r}`);
      const names = [
        await ours.locator("div.truncate").first().innerText(),
        (await page.getByTestId(`plan-opp-pick-g${g}-${r}`).innerText()).replace(/^vs /, ""),
      ];
      for (const n of names) expect(burned, `Game ${g} ${r}: ${n}`).not.toContain(n.trim());
    }
  }
}

test.describe("Plan between games", () => {
  test("refilling the plan after Game 1 keeps the real burns, the score and the result", async ({ strictPage: page }) => {
    const burned = await loseGameOne(page);
    expect(burned).toHaveLength(10);

    for (const fill of [/Auto-Fill: Comfort First/i, /Save for Games/i, /Optimal Spend/i]) {
      await page.getByTestId("nav-tab-plan").click();
      await page.getByRole("button", { name: fill }).first().click();
      await expect(page.getByTestId("plan-played-g1")).toHaveText("Played");
      await expect(page.getByTestId("plan-our-pick-g1-mid")).toBeDisabled();
      await expectOpenGamesAvoid(page, burned);

      await page.getByRole("button", { name: "Continue Game 2 Live Draft" }).click();
      await expect(main(page)).toContainText("Game 2 · 0/20");
      await expect(page.getByTestId("live-series-score")).toHaveText("0–1");
      expect(await burnedInSession(page)).toEqual(burned);
    }
  });

  test("Continue returns to a half-finished draft, also after a reload on Plan", async ({ strictPage: page }) => {
    const burned = await loseGameOne(page);
    for (let i = 0; i < 3; i++) await lockTopCall(page);
    await expect(main(page)).toContainText("Game 2 · 3/20");

    await page.getByTestId("nav-tab-plan").click();
    await page.getByRole("button", { name: /Auto-Fill: Comfort First/i }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("plan-played-g1")).toBeVisible();
    await expectOpenGamesAvoid(page, burned);

    // A later game cannot be started over the open one.
    await page.getByTestId("series-game-col-4").getByRole("button", { name: /^Draft$/i }).click();
    await expect(page.getByText(/Game 2 is still open/)).toBeVisible();

    await page.getByRole("button", { name: "Continue Game 2 Live Draft" }).click();
    await expect(main(page)).toContainText("Game 2 · 3/20");
    await expect(page.getByTestId("live-series-score")).toHaveText("0–1");
    expect(await burnedInSession(page)).toEqual(burned);
  });

  test("launching another game over an unfinished rehearsal can be undone", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "draft");
    for (let i = 0; i < 2; i++) await lockTopCall(page);
    await page.getByTestId("nav-tab-plan").click();
    await page.getByTestId("series-game-col-3").getByRole("button", { name: /^Draft$/i }).click();
    await expect(main(page)).toContainText("Game 3 · 0/20");
    await page.locator("[data-sonner-toast]").getByRole("button", { name: /undo/i }).click();
    await expect(main(page)).toContainText("Game 1 · 2/20");
  });
});
