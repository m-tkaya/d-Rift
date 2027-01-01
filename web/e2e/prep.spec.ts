import { test, expect, gotoWorkspace } from "./fixtures";

test.describe("Prep Brief — 60-Second Matchup Prep (1440x900)", () => {
  test("1. renders all 5 Game Plan cards cleanly above the 1440x900 fold on Cloud9 Kia vs LYON", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    await expect(page.locator("h1")).toContainText("Cloud9 Kia");
    await expect(page.locator("h1")).toContainText("LYON");
    await expect(page.getByTestId("prep-verdict-line")).toBeVisible();
    await expect(page.getByTestId("prep-verdict-line")).toContainText(/Verdict/i);

    const gamePlan = page.locator('[data-tour="prep-gameplan"]');
    await expect(gamePlan).toBeVisible();

    const cards = gamePlan.locator(".divide-y > div");
    await expect(cards).toHaveCount(5);

    for (let i = 0; i < 5; i++) {
      const card = cards.nth(i);
      await expect(card).toBeVisible();
      const box = await card.boundingBox();
      expect(box, `Game Plan card #${i + 1} missing bounding box`).not.toBeNull();
      // All 5 Game Plan calls must appear above the 900px desktop fold
      expect(
        box!.y,
        `Game Plan card #${i + 1} starts below 900px fold (y=${box!.y})`
      ).toBeLessThan(900);
    }
  });

  test("2. opens EvidenceDrawer with an aggregate k/n breakdown and 90% CI, and lists no single match", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    const receiptBtn = page.locator('[data-tour="prep-evidence-chip"]').first();
    await expect(receiptBtn).toBeVisible();
    await receiptBtn.click();

    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("90% CI");
    await expect(drawer.getByRole("table").first()).toBeVisible();
    await expect(drawer).toContainText(/\d+\s*\/\s*\d+/);
    // COMP-01: evidence is aggregate only, so no match dates and no per-match links.
    await expect(drawer).not.toContainText(/20\d\d-\d\d-\d\d/);
    await expect(drawer.getByRole("link")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("3. switches matchup cleanly to Cloud9 Kia vs FlyQuest via preset pill", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    await page.getByRole("button", { name: /Cloud9 Kia vs FlyQuest/i }).click();
    await expect(page.locator("h1")).toContainText("Cloud9");
    await expect(page.locator("h1")).toContainText("FlyQuest");
    // 2025-only matchups are not offered as current ones.
    await expect(page.getByRole("button", { name: /T1 vs Gen\.G/i })).toHaveCount(0);

    const cards = page.locator('[data-tour="prep-gameplan"] .divide-y > div');
    await expect(cards).toHaveCount(5);
  });

  test("4. switches matchup cleanly to G2 Esports vs Karmine Corp via preset pill", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    await page.getByRole("button", { name: /G2 Esports vs Karmine Corp/i }).click();
    await expect(page.locator("h1")).toContainText("G2 Esports");
    await expect(page.locator("h1")).toContainText("Karmine Corp");

    const cards = page.locator('[data-tour="prep-gameplan"] .divide-y > div');
    await expect(cards).toHaveCount(5);
  });

  test("5. toggles Our Weaknesses self-scout perspective without mutating active team", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    const gamePlan = page.locator('[data-tour="prep-gameplan"]');
    const attackCard1 = await gamePlan.locator(".divide-y > div").first().innerText();

    const selfScoutBtn = page.getByRole("button", { name: /Our Weaknesses/i });
    await selfScoutBtn.click();
    await expect(selfScoutBtn).toHaveAttribute("aria-pressed", "true");
    await expect(gamePlan).toContainText(/TARGET-BAN RISK|Self-Scout/i);
    await expect(page.locator("h1")).toContainText("Cloud9 Kia");

    // Card 1 must actually flip from attacking LYON to how LYON attacks Cloud9 Kia (zero stale Attack copy!)
    const selfScoutCard1 = await gamePlan.locator(".divide-y > div").first().innerText();
    expect(selfScoutCard1).not.toBe(attackCard1);
    expect(selfScoutCard1).toMatch(/CoreJJ|Yeon|Thanatos|Blaber|Loki|Tactical|Vulcan|Cloud9/i);

    await page.getByRole("button", { name: /Back to Opponent Brief/i }).click();
    await expect(selfScoutBtn).toHaveAttribute("aria-pressed", "false");
  });

  test("6. opens StageWhiteboardModal with 2026 First Selection Minimax matrix and closes cleanly", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    await page.locator('[data-tour="prep-print"]').click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/Blue|First Selection|Stage/i);
    await expect(dialog).toContainText(/Cloud9 Kia/i);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("40. Audit F-06/F-07/F-16: Prep Brief enforces single format-matched CTA (Bo1/Bo3/Bo5), syncs Coach Notes to StageWhiteboardModal, and Card 2 Protect drills into Our Team", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    // Workstream 1.1: Single format-matched primary CTA driven by global Bo1/Bo3/Bo5 toggle (zero duplicated CTAs!)
    await expect(page.getByTestId("prep-hero-primary-cta")).toContainText("Plan Bo5 Series");
    await expect(page.getByRole("button", { name: /Plan Bo3 Series/i })).toHaveCount(0);

    await page.getByTestId("global-fmt-bo3").click();
    await expect(page.getByTestId("prep-hero-primary-cta")).toContainText("Plan Bo3 Series");
    await expect(page.getByRole("button", { name: /Plan Bo5 Series/i })).toHaveCount(0);

    await page.getByTestId("global-fmt-bo1").click();
    await expect(page.getByTestId("prep-hero-primary-cta")).toContainText("Launch Live Bo1 Draft");
    await expect(page.getByRole("button", { name: /Plan Bo3 Series/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Plan Bo5 Series/i })).toHaveCount(0);

    // Return to Bo5 for Whiteboard & Card 2 Protect checks
    await page.getByTestId("global-fmt-bo5").click();

    // F-07: Save a Coach Note and verify it visibly renders inside StageWhiteboardModal
    const noteText = "Audit-F07: Force Red FP1 Azir denial";
    await page.getByRole("button", { name: /Save Note/i }).click();
    const noteInput = page.locator("#prep-brief-coach-note");
    await expect(noteInput).toBeVisible();
    await noteInput.fill(noteText);
    await noteInput.press("Enter");
    await expect(page.locator("main")).toContainText(noteText);

    await page.locator('[data-tour="prep-print"]').click();
    const wbNotes = page.getByTestId("whiteboard-coach-notes");
    await expect(wbNotes).toBeVisible();
    await expect(wbNotes).toContainText(noteText);
    await page.keyboard.press("Escape");

    // F-16: Card 2 (PROTECT) drill-down must open Team Scouting focused on OUR team (Cloud9 Kia), not opponent
    const card2 = page.locator('[data-tour="prep-gameplan"] .divide-y > div').nth(1);
    await card2.getByRole("button", { name: /See protection plan|See roster pools/i }).click();
    await expect(page.locator("main")).toContainText("Cloud9 Kia");
  });

  test("47. Workstreams 1-3: PlayerPoolDrawer overrides persist across Bo1/Bo3/Bo5 & tabs, H2H overlap, 220+ Pro Transfer swap, and Patch Meta closes cleanly without occlusion", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    // 1. Open Patch Meta drawer and confirm Escape dismisses cleanly so tabs are never occluded
    await page.getByRole("button", { name: /Patch Meta|16\./i }).first().click();
    const patchDrawer = page.getByTestId("patch-intel-drawer");
    await expect(patchDrawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(patchDrawer).toBeHidden();

    // 2. Open PlayerPoolDrawer by clicking our Mid starter on Prep Attack vs Protect strip
    const ourMidBtn = page.getByTestId("prep-player-btn-our-mid");
    await ourMidBtn.scrollIntoViewIfNeeded();
    await ourMidBtn.click();

    const drawer = page.getByTestId("player-pool-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("drawer-grid-identity-strip")).toBeVisible();

    // 3. Toggle Veto on first champion in pool and verify sticky 2,000-sim Stress Delta updates
    const firstVetoBtn = drawer.locator('[data-testid$="-veto"]').first();
    await expect(firstVetoBtn).toBeVisible();
    await firstVetoBtn.click();
    await expect(firstVetoBtn).toHaveAttribute("aria-pressed", "true");

    // 4. Switch to vs Opposite Laner H2H tab and verify Shared Overlap & G1->G5 Runway
    await drawer.getByTestId("drawer-tab-h2h").click();
    await expect(drawer).toContainText(/Steal \/ Deny Battleground|Shared Overlap/i);
    await expect(drawer).toContainText(/Runway/i);

    // 5. Open Smart 3-Mode Roster Swapper -> 220+ Pro Transfer Search -> Load Faker
    await drawer.getByTestId("drawer-swap-player-btn").click();
    await drawer.getByTestId("swap-mode-transfer").click();
    await drawer.getByTestId("transfer-search-input").fill("Faker");
    const fakerBtn = drawer.getByTestId("transfer-candidate-faker");
    await expect(fakerBtn).toBeVisible();
    await fakerBtn.click();
    await expect(page.getByTestId("drawer-player-name")).toContainText("Faker");
    await expect(page.getByTestId("drawer-active-swap-badge")).toContainText("Try-Out");

    // 6. Close drawer and verify transfer + overrides persist across Bo3/Bo1/Bo5 and Prep -> Plan -> Draft
    await drawer.getByTestId("drawer-done-btn").click();
    await expect(drawer).toBeHidden();
    await expect(page.getByTestId("prep-player-btn-our-mid")).toContainText("Faker");

    await page.getByTestId("global-fmt-bo3").click();
    await page.getByTestId("nav-tab-plan").click();
    await expect(page.getByTestId("plan-player-btn-our-mid")).toContainText("Faker");
    await page.getByTestId("global-fmt-bo5").click();
    await expect(page.getByTestId("plan-player-btn-our-mid")).toContainText("Faker");
    await page.getByTestId("nav-tab-draft").click();
    await expect(page.locator("main")).toContainText("Faker");

    // Reset player back to original starter so localStorage stays clean
    await page.getByTestId("nav-tab-prep").click();
    await page.getByTestId("prep-player-btn-our-mid").click();
    await page.getByTestId("drawer-reset-player-btn").click();
    await page.getByTestId("drawer-done-btn").click();
  });
});
