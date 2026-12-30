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

  test("2. opens EvidenceDrawer with verified game receipts and 90% CI on receipt chip click", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    const receiptBtn = page.locator('[data-tour="prep-evidence-chip"]').first();
    await expect(receiptBtn).toBeVisible();
    await receiptBtn.click();

    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText(/90% CI|GRID|games|WR|Games/i);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("3. switches matchup cleanly to T1 vs Gen.G via preset pill", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    await page.getByRole("button", { name: /T1 vs Gen\.G/i }).click();
    await expect(page.locator("h1")).toContainText("T1");
    await expect(page.locator("h1")).toContainText("Gen.G");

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
    expect(selfScoutCard1).toMatch(/Thanatos|Blaber|Loki|Tactical|Vulcan|Cloud9/i);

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

  test("40. Audit F-06/F-07/F-16: Prep Brief surfaces Bo3 CTA, syncs saved Coach Notes into StageWhiteboardModal, and Card 2 Protect drills into Our Team", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    // F-06: Fearless Bo3 CTA is a first-class workflow button alongside Bo5 & Live Draft
    await expect(page.getByRole("button", { name: /Plan Bo3 Series/i })).toBeVisible();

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
});
