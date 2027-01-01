import { expect, gotoWorkspace, test } from "./fixtures";

test("You lost Game 1: one click shows a Game 2 plan without the burned champions", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "prep");
  await expect(page.getByTestId("prep-core-sentence")).toContainText("60 seconds between games");
  await page.getByTestId("prep-lost-game-one").click();

  const dialog = page.getByRole("dialog", { name: "60-Second Between-Game Transition" });
  await expect(dialog.getByTestId("example-note")).toContainText("Example, not a real result");
  const plan = dialog.getByTestId("next-game-plan");
  await expect(plan.getByTestId("next-plan-ban")).toHaveCount(3);
  const picks = await plan.locator('[data-testid^="next-plan-pick-"] strong').allInnerTexts();
  expect(picks).toHaveLength(5);
  await dialog.getByRole("button", { name: /Start Game 2/ }).click();

  await expect(page.locator("main")).toContainText("Game 2 · 0/20");
  await expect(page.getByTestId("live-series-score")).toHaveText("0–1");
  const burned = await page.evaluate(() => {
    const raw = window.sessionStorage.getItem("drift_live_session_v1") ?? "{}";
    return ((JSON.parse(raw) as { burn?: Array<{ champion: string }> }).burn ?? []).map((b) => b.champion);
  });
  expect(burned).toHaveLength(10);
  for (const pick of picks) expect(burned).not.toContain(pick.trim());

  // The plan shown in the dialog is the plan the series keeps.
  await page.getByTestId("nav-tab-plan").click();
  for (const [i, role] of ["top", "jungle", "mid", "bot", "support"].entries()) {
    await expect(page.getByTestId(`plan-our-pick-g2-${role}`).locator("div.truncate").first()).toHaveText(picks[i].trim());
  }
});

test("a link to Draft never shows Prep first, even when scripts load slowly", async ({ strictPage: page }) => {
  await page.route("**/_next/static/chunks/**", async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.goto("/?ws=draft", { waitUntil: "commit" });
  await expect(page.getByTestId("prep-core-sentence")).toBeAttached();
  await expect(page.getByTestId("prep-core-sentence")).toBeHidden();

  await page.getByTestId("scoreboard-win-btn").click();
  await expect(page.getByRole("dialog", { name: "Win Projection Breakdown" })).toBeVisible();
});

test("the data note says where line-ups come from and what suggestions mean", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "prep");
  const bar = page.getByTestId("roster-basis-bar");
  await expect(bar).toContainText("Match data ends Oct 13, 2026");
  await expect(bar).toContainText("entered by hand");
  await bar.locator("summary").click();
  await expect(bar).toContainText("common, not proven best");
  await expect(bar).toContainText("not a coaching standard");
});
