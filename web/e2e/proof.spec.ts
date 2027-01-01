import { test, expect, gotoWorkspace } from "./fixtures";

test.describe("Proof Lab — Backtest Honesty, Dual 2026 Holdout & Real Match Autoplay (1440x900)", () => {
  test("21. displays verified 58.57% Top-5 accuracy and fair Meta + Open Role comparison bars", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "proof");

    await expect(page.locator("h1")).toContainText("58.57%");
    await expect(page.locator("main")).toContainText("18.3× vs random");
    const metaOpenRoleBars = page.locator("main").getByText("Meta + Open Role");
    await expect(metaOpenRoleBars).toHaveCount(2); // All 2026 Pro Drafts + Fearless Games 3-5
    await expect(page.locator("main")).toContainText("Team Habits");
    await expect(page.locator("main")).toContainText("Patch Meta");

    // Hovering any `pp` badge reveals the Percentage Points plain-language tooltip
    const firstPp = page.locator("main").getByText("pp", { exact: true }).first();
    await firstPp.hover();
    await expect(page.getByRole("tooltip")).toContainText("Percentage Points (pp)");
  });

  test("22. discloses BOTH Tier-1 2026 (n=400) and All 2026 (n=444) LogLoss plus B=24 Block-Bootstrap CI", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "proof");

    await expect(page.locator("main")).toContainText("All 2026 n=444");
    await expect(page.locator("main")).toContainText("0.6381");
    await expect(page.locator("main")).toContainText("0.6516");
    await expect(page.locator("main")).toContainText("Tier-1 2026 Blind Holdout");
    await expect(page.locator("main")).toContainText("n=400");
    await expect(page.locator("main")).toContainText("0.6369");
    await expect(page.locator("main")).toContainText("B=24 Series Block-Bootstrap 90% CI");
    await expect(page.locator("main")).toContainText("SymErr 0");
  });

  test("23. opens MethodologyDrawer full weight table with all 15 symmetric weights and closes on Escape", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "proof");

    await page.getByRole("button", { name: /Full weight table/i }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("intercept = 0.0000");
    await expect(drawer).toContainText("Recent Form WR");
    await expect(drawer).toContainText("Tempo Harmony");
    await expect(drawer).toContainText("Champ Elo Residual");
    await expect(drawer).toContainText("5-Player Elo Diff");
    await expect(drawer).toContainText("Team WHR Rating");
    await expect(drawer).toContainText("Schedule-Adj GD@14m SRS");
    await expect(drawer).not.toContainText("recent_form_wr");
    await expect(drawer).not.toContainText("comp_tempo_harmony");
    await expect(drawer).toContainText("Tier-1 2026 (n=400)");

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("24. advances real 2026 match replay via Autoplay and scrubber updating Turn state", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "proof");

    await expect(page.locator("main")).toContainText("Turn 1 ·");

    // Trigger Autoplay and verify turn advances naturally beyond Turn 1 without waitForTimeout
    const playBtn = page.getByRole("button", { name: /Auto-Play|Play|Watch/i }).first();
    await expect(playBtn).toBeVisible();
    await playBtn.click();
    // Guessing is on by default, so Auto-Play asks before it shows the answers.
    await expect(page.locator("main")).toContainText("Turn 1 ·");
    await expect(page.getByTestId("your-call-result")).toHaveCount(0);
    await page.getByTestId("autoplay-show-answers").click();

    await expect(page.locator("main")).toContainText(/Turn [2-9] ·/, { timeout: 6_000 });

    // Pause autoplay and jump directly to Turn 12 via scrubber strip
    const pauseBtn = page.getByRole("button", { name: /Pause/i }).first();
    if (await pauseBtn.isVisible()) {
      await pauseBtn.click();
    }
    await page.locator('button[title^="Turn 12 "]').click();
    await expect(page.locator("main")).toContainText("Turn 12 ·");
  });

  test("39. header IDE + MCP pill jumps straight to promoted JetBrains IDE & 3-Way Exact Parity section", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "prep");

    const ideBtn = page.getByTestId("header-jetbrains-ide-btn");
    await expect(ideBtn).toBeVisible();
    await ideBtn.click();

    const companion = page.getByTestId("proof-jetbrains-companion");
    await expect(companion).toBeVisible();
    await expect(companion).toContainText(/3-Way Exact Parity/i);

    // The two headline numbers each appear once, large; the old KPI strip that repeated them is gone.
    await expect(page.getByTestId("proof-kpi-strip")).toHaveCount(0);
    await expect(page.getByText("58.57%", { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("proof-ban-rerank-top5")).toContainText("83.4%");
    await expect(page.getByTestId("proof-why-grid-card")).toBeVisible();
    await expect(page.getByTestId("proof-why-grid-card")).toContainText("Why Official GRID Telemetry Matters");
  });

  test("Your Call First hides the pro move until the coach answers, then scores each turn once", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "proof");
    const toggle = page.getByTestId("your-call-toggle");
    await expect(page.locator("main")).not.toContainText("Full game:");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const picker = page.getByTestId("your-call-picker");
    const score = page.getByTestId("your-call-score");
    await expect(picker).toBeVisible();
    await expect(page.getByTestId("your-call-result")).toHaveCount(0);

    // No timeline tooltip gives the answer away.
    const titles = await page.locator('button[title^="Turn "]').evaluateAll((els) => els.map((el) => el.getAttribute("title")));
    expect(titles.length).toBe(20);
    for (const title of titles) expect(title).not.toMatch(/—|: [A-Z][a-z]+ \(/);

    await page.getByTestId("your-call-option").first().click();
    await expect(page.getByTestId("your-call-result")).toBeVisible();
    await expect(score).toContainText(/\b[01]\/1/);
    await page.getByTestId("your-call-next").click();
    await page.getByTestId("your-call-skip").click();
    await expect(score).toContainText(/\b[01]\/1/);

    // Turning the mode off brings the normal replay back.
    await toggle.click();
    await expect(picker).toHaveCount(0);
  });
});
