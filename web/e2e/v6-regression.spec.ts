import type { Page } from "@playwright/test";
import { test, expect, gotoWorkspace } from "./fixtures";

/** V6 audit findings that only show in a real browser. Each one failed on the code before the fix. */

const main = (page: Page) => page.locator("main");
const lockTopCall = (page: Page) =>
  page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first().click();

test("a button pressed before the scripts arrive still works", async ({ strictPage: page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const bo3 = page.getByTestId("global-fmt-bo3");
  await bo3.click();
  release();
  await expect(bo3).toHaveAttribute("aria-pressed", "true");
});

test("V6-11: the whiteboard and the plan show no Win% decimals for one champion", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "prep");
  await page.locator('[data-tour="prep-print"]').click();
  const board = page.getByRole("dialog").first();
  await expect(board).toContainText("7W–1L");
  await expect(board).not.toContainText(/L · [+−]\d+\.\d%/);
  await page.keyboard.press("Escape");
  await gotoWorkspace(page, "plan");
  await expect(main(page)).toContainText("Fearless Draft Linter");
  await expect(main(page)).not.toContainText(/Win [+−]\d+\.\dpp/);
});

test("V6-16: Ctrl+Z brings a reset draft back", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "draft");
  for (let i = 0; i < 3; i++) await lockTopCall(page);
  await expect(main(page)).toContainText("Game 1 · 3/20");
  await page.getByRole("button", { name: "Reset", exact: true }).first().click();
  await expect(main(page)).toContainText("Game 1 · 0/20");
  await page.keyboard.press("Control+z");
  await expect(main(page)).toContainText("Game 1 · 3/20");
});

test("V6-17: a new tab offers the series another tab left and never changes that tab", async ({
  strictPage: page,
  context,
}) => {
  await gotoWorkspace(page, "draft");
  for (let i = 0; i < 2; i++) await lockTopCall(page);
  await expect(main(page)).toContainText("Game 1 · 2/20");
  const first = await page.evaluate(() => sessionStorage.getItem("drift_live_session_v1"));

  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByTestId("resume-series-bar")).toContainText("2/20");
  // Nothing is loaded before the coach asks for it, and a reload does not lose the offer.
  await second.reload();
  await second.getByTestId("resume-series-btn").click();
  await expect(main(second)).toContainText("Game 1 · 2/20");
  await lockTopCall(second);
  await expect(main(second)).toContainText("Game 1 · 3/20");

  await page.reload();
  await expect(main(page)).toContainText("Game 1 · 2/20");
  expect(await page.evaluate(() => sessionStorage.getItem("drift_live_session_v1"))).toBe(first);
});

test("V6-20: Auto-Play asks before it ends the guesses", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "proof");
  await page.getByTestId("your-call-option").first().click();
  await expect(page.getByTestId("your-call-score")).toContainText(/\/1/);
  await page.getByRole("button", { name: "Play Match" }).first().click();
  await expect(page.getByTestId("autoplay-confirm")).toBeVisible();
  await page.getByRole("button", { name: "Keep guessing" }).click();
  await expect(page.getByTestId("autoplay-confirm")).toHaveCount(0);
  await expect(page.getByTestId("your-call-score")).toContainText(/\/1/);
});

test("V6-21 / V6-26: banned portraits stay readable and the notice sits at the bottom", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "draft");
  await lockTopCall(page);
  const banned = page.locator("main img.grayscale-\\[35\\%\\]").first();
  await expect(banned).toBeVisible();
  await expect.poll(() => banned.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await page.getByRole("button", { name: "Reset", exact: true }).first().click();
  const toast = page.locator("[data-sonner-toast]").first();
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await toast.boundingBox())!.y).toBeGreaterThan(700);
});

test("V6-22 / V6-23: phone header stays on two short rows with full-size targets", async ({ strictPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoWorkspace(page, "prep");
  expect((await page.locator("header").boundingBox())!.height).toBeLessThanOrEqual(104);
  const format = page.getByLabel("Mobile match format");
  await format.selectOption("bo3");
  await expect(format).toHaveValue("bo3");
  await expect(page.locator('[data-tour="prep-print"]')).toHaveAccessibleName("Stage Sheet");
});

test("V6-23: visible buttons are at least 24px and say what they show", async ({ strictPage: page }) => {
  for (const ws of ["prep", "plan", "draft", "proof"] as const) {
    await gotoWorkspace(page, ws);
    const small = await page.locator("button:visible, select:visible").evaluateAll((els) =>
      els
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && (r.height < 24 || r.width < 24))
        .map(({ el, r }) => `${Math.round(r.width)}x${Math.round(r.height)} ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}`)
    );
    expect(small, ws).toEqual([]);
  }
});

test("V6-24: a player who left is marked as 2026 roster", async ({ strictPage: page }) => {
  await gotoWorkspace(page, "prep");
  await page.getByRole("tab", { name: "Team Scouting" }).click();
  await expect(main(page)).toContainText("(2026 roster)");
});
