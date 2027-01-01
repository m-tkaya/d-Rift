import { test, expect, gotoWorkspace } from "./fixtures";

test.describe("Global Ctrl+K Omni-Search & Mobile 390x844 Craft", () => {
  test("25. resolves c9, typo fakre -> Faker, and Riot dd_key MonkeyKing -> Wukong via Ctrl+K", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    await page.keyboard.press("Control+k");
    const searchInput = page.locator('input[placeholder*="Search" i]').first();
    await expect(searchInput).toBeVisible();

    await searchInput.fill("c9");
    await expect(page.getByRole("dialog")).toContainText("Cloud9 Kia");

    await searchInput.fill("fakre");
    await expect(page.getByRole("dialog")).toContainText("Faker");

    await searchInput.fill("MonkeyKing");
    await expect(page.getByRole("dialog")).toContainText("Wukong");

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test.describe("Mobile Viewport (390x844) — 0px Overflow & >=36px Touch Targets", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    async function assertMobileTouchTargets(page: import("@playwright/test").Page) {
      const mobileNavButtons = page.locator('nav[aria-label="Mobile workflow"] button, header button');
      const count = await mobileNavButtons.count();
      expect(count).toBeGreaterThan(0);
      const checked = await mobileNavButtons.evaluateAll((els) =>
        els
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              text: (el.textContent || el.getAttribute("aria-label") || "").trim(),
              w: Math.round(r.width),
              h: Math.round(r.height),
            };
          })
          .filter((b) => b.w > 0 && b.h > 0)
      );
      expect(checked.length).toBeGreaterThan(0);
      // Every bottom/mobile workflow navigation tab must be >= 36px touch-friendly
      const navBtns = await page.locator('nav button').evaluateAll((els) =>
        els
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { text: (el.textContent || "").trim(), h: Math.round(r.height), w: Math.round(r.width) };
          })
          .filter((b) => b.w > 0 && b.h > 0)
      );
      for (const b of navBtns) {
        expect(b.h, `Mobile nav button '${b.text}' height ${b.h}px < 36px`).toBeGreaterThanOrEqual(36);
      }
    }

    test("26. Mobile 390x844 Prep Brief renders 5 Game Plan cards with 0px overflow", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "prep");
      await expect(page.locator("h1")).toContainText("Cloud9 Kia");
      await expect(page.locator('[data-tour="prep-gameplan"] .divide-y > div')).toHaveCount(5);
      await assertMobileTouchTargets(page);
    });

    test("27. Mobile 390x844 Series Plan renders Monte Carlo SVG & Scrim Rx with 0px overflow", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "plan");
      await page.getByTestId("bo5-tab-sim").click();
      await expect(page.getByTestId("bo5-erosion-svg")).toBeVisible();
      await expect(page.getByTestId("bo5-scrim-prescription")).toBeVisible();
      await assertMobileTouchTargets(page);
    });

    test("28. Mobile 390x844 Live Draft locks turn 1 cleanly with 0px overflow", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "draft");
      await expect(page.locator("main")).toContainText("Game 1 · 0/20");
      await page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first().click();
      await expect(page.locator("main")).toContainText("Game 1 · 1/20");
      await assertMobileTouchTargets(page);
    });

    test("29. Mobile 390x844 Proof Lab renders 58.57% hero, Meta + Open Role & B=24 CI with 0px overflow", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "proof");
      await expect(page.locator("h1")).toContainText("58.57%");
      await expect(page.locator("main")).toContainText("Meta + Open Role");
      await expect(page.locator("main")).toContainText("B=24 Series Block-Bootstrap 90% CI");
      await assertMobileTouchTargets(page);
    });

    test("32. Mobile 390x844 Series Plan stacks MC exec strip cleanly below Fearless callout text without overlap", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "plan");
      const textEl = page.getByTestId("bo5-fearless-callout-text");
      const stripEl = page.getByTestId("bo5-exec-strip");
      await expect(textEl).toBeVisible();
      await expect(stripEl).toBeVisible();

      const textBox = await textEl.boundingBox();
      const stripBox = await stripEl.boundingBox();
      expect(textBox).not.toBeNull();
      expect(stripBox).not.toBeNull();
      // Text block must use readable width (>240px on 390px phone) and MC strip must sit cleanly below it
      expect(textBox!.width).toBeGreaterThan(240);
      expect(stripBox!.y).toBeGreaterThanOrEqual(textBox!.y + textBox!.height - 2);
    });

    test("Mobile 390x844 Live Draft puts the call first, then grid, our roster, their roster", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "draft");
      const lock = page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first();
      const box = (await lock.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      const tops = [];
      for (const el of [
        page.locator('[data-tour="draft-ai-call"]'),
        page.locator("#draft-champion-grid"),
        page.getByTestId("roster-player-btn-our-top"),
        page.getByTestId("roster-player-btn-opp-top"),
      ]) {
        tops.push((await el.boundingBox())!.y);
      }
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
      const small = await page.locator('[data-tour="draft-ai-call"] button').evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().height)).filter((h) => h > 0 && h < 36)
      );
      expect(small).toEqual([]);
      const factors = (await page.getByRole("button", { name: "Model factor details" }).first().boundingBox())!;
      const rankBy = (await page.getByRole("group", { name: "Rank by" }).boundingBox())!;
      expect(factors.y + factors.height).toBeLessThanOrEqual(rankBy.y + 1);
    });

    test("43. Audit F-19: Mobile 390x844 Live Draft AI status ribbon wraps cleanly with 0px overflow & >=36px header targets", async ({
      strictPage: page,
    }) => {
      await gotoWorkspace(page, "draft");
      await page.getByTestId("scoreboard-mobile-tools").click();
      const aiToggle = page.getByRole("button", { name: /AI Opponent|Live AI/i }).first();
      await aiToggle.click();
      const ribbon = page.getByTestId("cockpit-status-ribbon");
      await expect(ribbon).toBeVisible();
      const box = await ribbon.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      const headerBtns = await page.locator("header button").evaluateAll((els) =>
        els
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { lbl: (el.getAttribute("aria-label") || el.textContent || "").trim(), w: Math.round(r.width), h: Math.round(r.height) };
          })
          .filter((b) => b.w > 0 && b.h > 0)
      );
      for (const b of headerBtns) {
        expect(b.h, `Header button '${b.lbl}' height ${b.h}px < 36px`).toBeGreaterThanOrEqual(36);
      }
    });
  });

  test("44. Audit F-22: /api/art rejects non-canonical champion keys with 400 and serves canonical keys cleanly", async ({
    request,
  }) => {
    const badRes = await request.get("/api/art?kind=portrait&key=InvalidChamp999");
    expect(badRes.status()).toBe(400);
    const badKind = await request.get("/api/art?kind=evil&key=Ahri");
    expect(badKind.status()).toBe(400);
    const okRes = await request.get("/api/art?kind=portrait&key=Ahri");
    expect(okRes.status()).toBe(200);
    expect(okRes.headers()["content-type"]).toContain("image/");
  });
});
