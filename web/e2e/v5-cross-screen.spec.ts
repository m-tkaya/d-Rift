import type { Page } from "@playwright/test";
import { test, expect, gotoWorkspace } from "./fixtures";

/**
 * V5 audit regressions that only show up between screens: what the coach sets in one place
 * must hold, and mean the same thing, in every other place.
 */

const searchBox = (page: Page) => page.locator('input[placeholder*="Search" i]').first();

async function openOurPlayer(page: Page, role: string) {
  await page.getByTestId(`prep-player-btn-our-${role}`).scrollIntoViewIfNeeded();
  await page.getByTestId(`prep-player-btn-our-${role}`).click();
  const drawer = page.getByTestId("player-pool-drawer");
  await expect(drawer).toBeVisible();
  return drawer;
}

test.describe("V5 cross-screen regressions", () => {
  test("a vetoed champion is suggested on no screen and a Core mark adds no record or Win%", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");
    const win = page.getByTestId("scoreboard-win-btn");
    await expect(win).toBeVisible();
    const winBefore = await win.getAttribute("data-win-exact");

    await page.getByTestId("nav-tab-prep").click();
    const drawer = await openOurPlayer(page, "mid");
    await drawer.getByTestId("override-akali-veto").click();
    await drawer.getByTestId("drawer-done-btn").click();

    // Prep: no call mentions Akali as ours to play.
    const ours = page.locator("main");
    await expect(ours).not.toContainText(/open with [^.]*Akali|Protect[^.]*Akali/);
    await page.getByTestId("nav-tab-plan").click();
    for (let g = 1; g <= 5; g++) {
      await expect(page.getByTestId(`plan-our-pick-g${g}-mid`)).not.toContainText("Akali");
    }
    await page.getByTestId("nav-tab-practice").click();
    await expect(page.getByTestId("bo5-scrim-prescription")).toBeVisible();
    await expect(page.getByTestId("practice-add-mid-akali")).toHaveCount(0);

    // Paste Pools: Frog has no stage data, so a pasted champion must not gain a record.
    await page.getByTestId("practice-header-paste-btn").click();
    await page.getByTestId("paste-pools-textarea").fill("Frog - Renekton\nNotAChampion99");
    await expect(page.getByTestId("paste-pools-preview")).toContainText("Renekton");
    await expect(page.getByTestId("paste-pools-skipped")).toContainText("Line 2: NotAChampion99");
    await page.getByTestId("paste-pools-submit-btn").click();

    await page.getByTestId("nav-tab-prep").click();
    await expect(ours).not.toContainText(/Renekton[^.]{0,12}\d+W/);
    await page.getByTestId("nav-tab-draft").click();
    await expect(win).toHaveAttribute("data-win-exact", winBefore!);
    await page.getByTestId("stage-focus-toggle").click();
    await expect(page.locator('[data-tour="draft-ai-call"]')).not.toContainText("Akali");
  });

  test("Role Pinch says No data for players without a pool instead of calling them broken", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "plan");
    await page.getByTestId("bo5-tab-pinch").click();
    await expect(page.locator("main")).toContainText("No data");
  });

  test("Ctrl+K opens the exact champion and never swaps the opponent on a typo guess", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");
    const opponent = async () => page.evaluate(() => new URLSearchParams(location.search).get("opp"));
    const before = await opponent();
    const heading = await page.locator("header").innerText();

    await page.keyboard.press("Control+k");
    await searchBox(page).fill("varus");
    await expect(page.getByRole("dialog")).toContainText("Varus");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").first()).toContainText("Varus");
    await expect(page.locator("header").first()).toContainText(heading.split("\n")[0]);
    expect(await opponent()).toBe(before);
    await page.keyboard.press("Escape");

    // Our own team as opponent would swap sides, so Enter alone does nothing and says why.
    await page.keyboard.press("Control+k");
    await searchBox(page).fill("c9 ban");
    await expect(page.getByTestId("search-enter-hint")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(searchBox(page)).toBeVisible();
    expect(await opponent()).toBe(before);
    await page.keyboard.press("Escape");

    await page.keyboard.press("Control+k");
    await searchBox(page).fill("faker");
    await page.keyboard.press("Enter");
    await expect(page.locator("main")).toContainText("Faker");
    expect(await opponent()).toBe(before);
  });

  test("Your Call First locks Vi for 'Vi', not Anivia", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "proof");
    await page.getByTestId("your-call-toggle").click();
    await page.locator("#your-call-search").fill("Vi");
    await expect(page.getByTestId("your-call-option").first()).toHaveAccessibleName(/^Vi\b/);
    await page.locator("#your-call-search").press("Enter");
    await expect(page.getByTestId("your-call-result")).toContainText(/\bVi\b/);
    await expect(page.getByTestId("your-call-result")).not.toContainText("Anivia");
  });

  test("Esc closes an open panel first, then Stage Focus", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "draft");
    await page.getByRole("button", { name: /Draft Strategy/i }).first().click();
    await page.getByTestId("stage-focus-toggle").click();
    const bar = page.getByTestId("stage-focus-bar");
    await expect(bar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(bar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(bar).toBeHidden();
  });

  test("the pivot badge never overlaps the ranking buttons", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "draft");
    const card = page.locator('[data-tour="draft-ai-call"]');
    for (let i = 0; i < 8; i++) {
      await card.getByRole("button", { name: /Click to|Lock/ }).first().click();
      await expect(page.locator("main")).toContainText(`${i + 1}/20`);
    }
    await page.getByTestId("stage-focus-toggle").click();
    const badge = card.getByText(/\d+ Pivots? ↓/);
    for (const width of [1100, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const a = (await badge.boundingBox())!;
      const b = (await card.getByRole("group", { name: "Rank by" }).boundingBox())!;
      const box = (await card.boundingBox())!;
      const apart = a.x + a.width <= b.x || a.y + a.height <= b.y;
      expect(apart, `badge and ranking overlap at ${width}px`).toBe(true);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
      const fifth = (await card.getByText(/^#5 /).first().boundingBox())!;
      expect(fifth.y + fifth.height + 20, `alternatives are cut off at ${width}px`).toBeLessThanOrEqual(box.y + box.height);
    }
  });

  test("the pool drawer reaches all five players", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "prep");
    const drawer = await openOurPlayer(page, "top");
    const seen = new Set<string>();
    for (const role of ["top", "jungle", "mid", "bot", "support"]) {
      await drawer.getByTestId(`drawer-role-${role}`).click();
      await expect(drawer.getByTestId(`drawer-role-${role}`)).toHaveAttribute("aria-selected", "true");
      seen.add(await page.getByTestId("drawer-player-name").innerText());
    }
    expect(seen.size).toBe(5);
  });

  test("one side and order per game: a change in Draft is the one Plan and Prep show", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "prep");
    const main = page.locator("main");
    await expect(main).toContainText("Game 1 plan is Blue + 1st Pick");
    await expect(main).not.toContainText(/take 2nd Pick/i);

    await page.getByTestId("nav-tab-draft").click();
    await page.getByRole("button", { name: /^1st Pick/ }).first().click();
    await page.getByTestId("nav-tab-prep").click();
    await expect(main).toContainText(/Game 1 plan is (Blue|Red) \+ 2nd Pick/);
  });

  test("the side and order chosen between games reach the next game's text", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "draft");
    const card = page.locator('[data-tour="draft-ai-call"]');
    for (let i = 0; i < 20; i++) {
      await card.getByRole("button", { name: /Click to|Lock/ }).first().click();
      await expect(page.locator("main")).toContainText(`${i + 1}/20`);
    }
    await page.getByRole("button", { name: /Lock Result: Win/i }).first().click();
    const dialog = page.getByRole("dialog");
    for (const order of ["1st Pick", "2nd Pick"]) {
      await dialog.getByRole("button", { name: order, exact: true }).click();
      await expect(dialog).toContainText(new RegExp(`Game 2 plan is (Blue|Red) \\+ ${order}`));
    }
    await dialog.getByRole("button", { name: /Lock Game 1/i }).click();
    await expect(page.locator("main")).toContainText("Game 2 · 0/20");
    await page.getByTestId("nav-tab-plan").click();
    await expect(page.getByRole("button", { name: /^Game 2 pick order: 2nd Pick/ }).first()).toBeVisible();
  });

  test("a 2025 matchup labels presence as 2026 meta", async ({ strictPage: page }) => {
    await page.goto("/data/teams_index.json");
    const ids = await page.evaluate(() =>
      (JSON.parse(document.body.innerText).teams as Array<{ team_id: string; has_2026: boolean }>)
        .filter((t) => !t.has_2026)
        .slice(0, 2)
        .map((t) => t.team_id)
    );
    await page.goto(`/?ws=draft&our=${ids[0]}&opp=${ids[1]}`);
    const call = page.locator('[data-tour="draft-ai-call"]');
    await expect(call).toBeVisible();
    await expect(page.locator('.drawer-scroll button[title*="2026 meta presence"]').first()).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/\d+% (?:patch |Tier-1 )?presence/);
  });

  test.describe("phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("Prep brief text is at least 240px wide", async ({ strictPage: page }) => {
      await gotoWorkspace(page, "prep");
      const rows = page.getByTestId("brief-row-text");
      await expect(rows.first()).toBeVisible();
      const widths = await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
      expect(widths.length).toBeGreaterThanOrEqual(5);
      for (const w of widths) expect(w).toBeGreaterThanOrEqual(240);
    });

    test("chart labels keep 12px on a phone", async ({ strictPage: page }) => {
      await gotoWorkspace(page, "practice");
      const labels = page.locator("svg text");
      await expect(labels.first()).toBeVisible();
      const sizes = await labels.evaluateAll((els) =>
        (els as SVGTextElement[]).map((el) => parseFloat(getComputedStyle(el).fontSize) * (el.getScreenCTM()?.a ?? 1))
      );
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11.95);
    });
  });
});
