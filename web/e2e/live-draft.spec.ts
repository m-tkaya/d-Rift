import { test, expect, gotoWorkspace } from "./fixtures";
import type { Page } from "@playwright/test";

async function lockTopCall(page: Page) {
  const lockBtn = page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first();
  await expect(lockBtn).toBeVisible();
  await lockBtn.click();
}

test.describe("Live Draft Cockpit — 20-Turn Simulation, Undo/Redo, Branches, Dark Mode & Fearless (1440x900)", () => {
  test("13. renders #1 Call with best-reply read + Calibration Receipt AND ChampionGrid above the 1440x900 fold", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    await expect(page.locator("main")).toContainText("Game 1 · 0/20");

    const lockBtn = page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first();
    await expect(lockBtn).toBeVisible();
    const lockBox = await lockBtn.boundingBox();
    expect(lockBox).not.toBeNull();
    expect(lockBox!.y).toBeLessThan(900);

    // Best-reply read and empirical calibration receipt must render inside AiCallCard
    await expect(page.getByTestId("best-reply-slot")).toContainText("After their best reply");
    await expect(page.locator("main")).toContainText(/2026 Backtest|Top-5|Hit/i);

    // ChampionGrid search input and All (173) filter bar must appear above the 900px desktop fold
    const gridSearch = page.locator('main input[type="text"]').first();
    await expect(gridSearch).toBeVisible();
    const gridBox = await gridSearch.boundingBox();
    expect(gridBox).not.toBeNull();
    expect(gridBox!.y).toBeLessThan(900);
    await expect(page.locator("main")).toContainText(/All\s*\(173\)/);
  });

  test("14. renders Pick Steal Risk, RolePriorityCard, and OpponentLockInCard during live pick phase", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Lock 6 Phase-1 bans -> Turn 7 (FP1 Pick)
    for (let i = 0; i < 6; i++) {
      await lockTopCall(page);
    }
    await expect(page.locator("main")).toContainText("Game 1 · 6/20");

    // Pick turn must display Pick Steal Risk badge & RolePriorityCard
    await expect(page.locator("main")).toContainText(/Lock Now|Contested|Safe to Wait/i);
    await expect(page.locator("#live-role-priority-card")).toBeVisible();

    // Lock our FP1 (turn 7) + Opponent SP1 (turn 8) -> OpponentLockInCard activates
    await lockTopCall(page);
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 1 · 8/20");
    await expect(page.locator("#live-opp-lockin-card")).toBeVisible();
  });

  test("15. completes a full 20-turn draft end-to-end with 5-Axis Comp Audit & Win Condition", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    for (let turn = 0; turn < 20; turn++) {
      await lockTopCall(page);
    }

    await expect(page.locator("main")).toContainText("Game 1 · 20/20");
    await expect(page.locator("main")).toContainText(/Win Condition/i);

    // One verdict, three rows; everything else waits behind Details.
    const card = page.getByTestId("draft-verdict-card");
    await expect(card.getByTestId("verdict-win-condition")).toBeVisible();
    await expect(card.getByTestId("verdict-first-job")).toBeVisible();
    await expect(card.getByTestId("verdict-details")).not.toHaveAttribute("open");
    await card.getByTestId("verdict-details").locator("summary").click();
    await expect(card.getByTestId("verdict-details")).toContainText(/5v5 synergy/i);
  });

  test("16. transitions Game 1 -> Game 2 locking all 10 Game 1 picks under Hard Fearless rules", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    for (let turn = 0; turn < 20; turn++) {
      await lockTopCall(page);
    }
    await expect(page.locator("main")).toContainText("Game 1 · 20/20");

    // Open BetweenGameModal via Lock Result: Win button in Draft Complete card
    await page.getByRole("button", { name: /Lock Result: Win/i }).first().click();
    const confirmBtn = page.getByRole("button", { name: /Lock Game 1 & Start Game 2/i });
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();

    await expect(page.locator("main")).toContainText("Game 2 · 0/20");
    await expect(page.locator("main")).toContainText("Hard Fearless Vault (10)");
  });

  test("17. supports Ctrl+Z Undo and Ctrl+Y Redo restoring exact turn count", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    await lockTopCall(page);
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 1 · 2/20");

    await page.keyboard.press("Control+z");
    await expect(page.locator("main")).toContainText("Game 1 · 1/20");

    await page.keyboard.press("Control+y");
    await expect(page.locator("main")).toContainText("Game 1 · 2/20");
  });

  test("18. saves Branch A and Branch B in ScenarioBranchDrawer and compares them side-by-side", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    await lockTopCall(page);
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 1 · 2/20");

    await page.getByRole("button", { name: /Branch|Branches/i }).first().click();
    const saveABtn = page.getByRole("button", { name: /Save.*A|Snapshot A/i }).first();
    await expect(saveABtn).toBeVisible();
    await saveABtn.click();

    // Advance 2 more turns and save Branch B
    await lockTopCall(page);
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 1 · 4/20");

    const saveBBtn = page.getByRole("button", { name: /Save.*B|Snapshot B/i }).first();
    await expect(saveBBtn).toBeVisible();
    await saveBBtn.click();

    await expect(page.locator("main")).toContainText(/Branch A/i);
    await expect(page.locator("main")).toContainText(/Branch B/i);
  });

  test("19. toggles Broadcast Obsidian Dark Mode and styles Quick-Peek Jump Strip cleanly for dark theme", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Advance to turn 8 so BOTH Opp Read & Role Priority pills render in the Quick-Peek Jump Strip
    for (let i = 0; i < 8; i++) {
      await lockTopCall(page);
    }
    const strip = page.locator('[data-quick-peek-strip="true"]');
    await expect(strip).toBeVisible();

    // Switch to Broadcast Obsidian Dark Mode
    await page.getByRole("button", { name: /Switch to Obsidian Dark mode/i }).click();
    await expect(page.locator(".obsidian-dark-scope")).toBeVisible();

    // Verify neither Quick-Peek pill retains raw light-mode pastel backgrounds (#FFF1F2 or #EFF6FF)
    const pillBgs = await strip.locator("button").evaluateAll((btns) =>
      btns.map((b) => ({
        bg: window.getComputedStyle(b).backgroundColor,
        color: window.getComputedStyle(b).color,
      }))
    );
    expect(pillBgs.length).toBeGreaterThanOrEqual(2);
    for (const st of pillBgs) {
      expect(st.bg).not.toBe("rgb(255, 241, 242)");
      expect(st.bg).not.toBe("rgb(239, 246, 255)");
    }
  });

  test("20. shows the 90% range in the Win Projection popover and its B=24 method in Proof details", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    const estBtn = page.getByRole("button", { name: /Pre-Game|Est/i }).first();
    await estBtn.click();

    const pop = page.getByRole("dialog", { name: "Win Projection Breakdown" });
    await expect(pop).toBeVisible();
    await expect(pop).toContainText("P(A)+P(B)=100%");
    await expect(pop).toContainText(/\d+\.\d+%–\d+\.\d+%/);

    // The method label left the coach screens; judges find it one click away in Proof.
    await gotoWorkspace(page, "proof");
    await page.getByText(/Statistical audit details/i).first().click();
    const tech = page.getByTestId("proof-tech-evidence");
    await expect(tech).toContainText("B=24 Block-Bootstrap 90% CI");
    await expect(tech).toContainText("40/40");
    await expect(tech).toContainText("MaxSymErr=0");
  });

  test("30. Stage Focus leaves only turn bar, call, rosters and grid, and restores open panels on exit", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");
    await lockTopCall(page);

    // Leave a panel open with half-typed text, so exit can prove nothing was lost.
    await page.getByRole("button", { name: /Draft Strategy/i }).first().click();
    const hidden = [
      page.locator('[data-tour="draft-opp-next"]'),
      page.getByTestId("draft-20-slot-timeline"),
      page.getByTestId("live-tactical-dock"),
      page.getByRole("button", { name: /AI Opponent/i }).first(),
      page.getByRole("button", { name: /Draft Strategy/i }).first(),
    ];
    for (const el of hidden) await expect(el).toBeVisible();
    const pageText = () => page.locator("main").innerText();
    const before = (await pageText()).split("\n").length;

    await page.getByTestId("stage-focus-toggle").click();
    const bar = page.getByTestId("stage-focus-bar");
    await expect(bar).toContainText("Game 1 · 1/20");
    await expect(bar).toContainText(/Win% \d+%/);
    await expect(page.getByTestId("stage-focus-turn")).toContainText("2nd-pick team, ban 1");
    await expect(page.locator('[data-tour="draft-ai-call"]')).toBeVisible();
    await expect(page.locator("#draft-champion-grid")).toBeVisible();
    await expect(page.getByTestId("roster-player-btn-our-mid")).toBeVisible();
    await expect(page.getByTestId("roster-player-btn-opp-mid")).toBeVisible();
    for (const el of hidden) await expect(el).toBeHidden();
    expect((await pageText()).split("\n").length).toBeLessThan(before);

    // Drafting and Undo work without leaving Focus.
    await lockTopCall(page);
    await expect(bar).toContainText("2/20");
    await bar.getByRole("button", { name: /Undo/i }).click();
    await expect(bar).toContainText("1/20");

    await page.getByTestId("stage-focus-exit").click();
    await expect(bar).toBeHidden();
    for (const el of hidden) await expect(el).toBeVisible();
    expect((await pageText()).split("\n").length).toBeGreaterThanOrEqual(before - 1);
  });

  test("call card keeps one height on every turn of a full draft", async ({ strictPage: page }) => {
    await gotoWorkspace(page, "draft");
    const card = page.locator('[data-tour="draft-ai-call"]');
    const heights: number[] = [];
    for (let turn = 0; turn < 20; turn++) {
      heights.push((await card.boundingBox())!.height);
      await lockTopCall(page);
    }
    expect(Math.max(...heights) - Math.min(...heights), heights.join(", ")).toBeLessThanOrEqual(2);
  });

  test("31. aligns opponent SP B1 #1 Call with Scoreboard Enemy Next Move (0 self-protect contradictions) and enforces Dark Mode badge/button contrast", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Lock our FP B1 -> Turn 2 is LYON SP B1
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 1 · 1/20");

    // Scoreboard Enemy Next Move #1 must match the #1 Call button champion, with zero "Own pool — protect" contradiction
    const oppNextStrip = page.locator('[data-tour="draft-opp-next"]');
    await expect(oppNextStrip).toBeVisible();
    const firstLockBtn = page.getByRole("button", { name: /Click to Ban/i }).first();
    await expect(firstLockBtn).toBeVisible();
    const aiCallCard = firstLockBtn.locator("xpath=ancestor::div[contains(@class,'obsidian-stage')]").first();
    const cardText = (await aiCallCard.innerText()).toLowerCase();
    const oppStripText = await oppNextStrip.innerText();
    const oppTopChampMatch = oppStripText.match(/#1\s+([A-Za-z' .&-]+?)\s+\d+%/);
    expect(oppTopChampMatch, `Could not parse #1 Enemy Next Move from: ${oppStripText}`).not.toBeNull();
    expect(cardText).toContain(oppTopChampMatch![1].trim().toLowerCase());
    await expect(page.locator("main")).not.toContainText("Own pool — protect");
    await expect(page.locator("main")).not.toContainText("Own comfort — protect");

    // Toggle Broadcast Obsidian Dark Mode and verify AI Opponent button & Prep sub-nav count badges have dark-mapped colors
    await page.getByRole("button", { name: /Switch to Obsidian Dark mode/i }).click();
    await expect(page.locator(".obsidian-dark-scope")).toBeVisible();

    const aiOppBtn = page.getByRole("button", { name: /AI Opponent/i }).first();
    await expect(aiOppBtn).toBeVisible();
    const aiOppColors = await aiOppBtn.evaluate((el) => ({
      bg: window.getComputedStyle(el).backgroundColor,
      fg: window.getComputedStyle(el).color,
    }));
    expect(aiOppColors.fg).not.toBe("rgb(6, 95, 70)");
    expect(aiOppColors.bg).not.toBe("rgba(236, 253, 245, 0.45)");

    // Open Prep tab in Dark Mode and confirm Team Scouting & Players & 1v1 tabs render cleanly without bare count badges
    await page.getByRole("button", { name: /^Prep$/i }).first().click();
    const scoutingTab = page.locator("#prep-tab-scouting");
    const playersTab = page.locator("#prep-tab-players");
    await expect(scoutingTab).toBeVisible();
    await expect(scoutingTab).toHaveText("Team Scouting");
    await expect(playersTab).toHaveText("Players & 1v1");
  });

  test("32. renders ChampionGrid status dot legend, single-label empty ban slots, and xl Notes/Scrim labels without wrapping", async ({
    strictPage: page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoWorkspace(page, "draft");

    // 1. ChampionGrid dot legend visible above the grid explaining both primary and low-WR dots
    const dotLegend = page.getByTestId("champion-grid-dot-legend");
    await expect(dotLegend).toBeVisible();
    await expect(dotLegend).toContainText("Opp Threat");
    await expect(dotLegend).toContainText("Low-WR");

    // 2. Empty ban tiles must NOT duplicate "B2 / B2" text
    const b2Tile = page.getByRole("button", { name: /^Select .*B2$/i }).first();
    await expect(b2Tile).toBeVisible();
    const b2Text = (await b2Tile.innerText()).trim();
    expect(b2Text).toBe("B2");

    // 3. Scoreboard Notes & Scrim labels visible at 1440px (xl+)
    const notesBtn = page.getByRole("button", { name: "Coach Prep Notes" });
    const scrimBtn = page.getByRole("button", { name: "Scrim Intel" });
    await expect(notesBtn).toContainText("Notes");
    await expect(scrimBtn).toContainText("Scrim");
  });

  test("33. imports Scrim CSV (including MonkeyKing dd_key & formula sanitization) and surfaces Private Scrim Intel on Live Draft #1 Call", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Open Scrim Intel bar from Scoreboard toolbar
    await page.getByRole("button", { name: "Scrim Intel" }).click();
    await page.getByTestId("scrim-csv-import-toggle").click();
    const textarea = page.getByTestId("scrim-csv-textarea");
    await expect(textarea).toBeVisible();

    await textarea.fill(
      [
        "champion,role,player,threat,note",
        "MonkeyKing,jungle,Inspired,must_ban,=CMD|' /C calc'!A0 scrim pocket",
        "BadChampXYZ,mid,Saint,watch,ignored malformed row",
      ].join("\n")
    );

    const submitBtn = page.getByTestId("scrim-csv-import-submit");
    await expect(submitBtn).toContainText("Import 1 Entry");
    await submitBtn.click();

    // Wukong should appear as a Scrim Intel chip and boost into Live Draft ban suggestions
    await expect(page.locator("main")).toContainText("Wukong");
    await expect(page.locator("main")).toContainText("Private Scrim Intel");
    await expect(page.locator("main")).not.toContainText("=CMD");
  });

  test("34. surfaces Phase-2 Comp Deny AP ban after opponent locks 3-AD Phase-1 core", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Fast-forward Phase-1 (6 bans + 6 picks) with opponent locking 3-AD core (Ambessa, Vi, Varus)
    const searchInput = page.locator("#champion-grid-search");
    const lockNamed = async (name: string) => {
      await searchInput.fill(name);
      await page.keyboard.press("Enter");
      await searchInput.fill("");
    };
    // 6 Phase-1 bans
    for (const b of ["Rumble", "Nocturne", "Ezreal", "Xayah", "Kalista", "Corki"]) {
      await lockNamed(b);
    }
    // Phase-1 Picks: FP1 (us), SP1 (opp), SP2 (opp), FP2 (us), FP3 (us), SP3 (opp)
    await lockNamed("Gnar"); // Us P1
    await lockNamed("Ambessa"); // Opp P1 (AD Top)
    await lockNamed("Vi"); // Opp P2 (AD Jgl)
    await lockNamed("Sejuani"); // Us P2
    await lockNamed("Orianna"); // Us P3
    await lockNamed("Varus"); // Opp P3 (AD Bot)

    // Turn 13 is Phase-2 Ban (opponent B4) -> skip to Turn 14 (our B4) so we inspect our Comp Deny ban!
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 1 · 13/20");

    // On our Phase-2 Ban turn against 3-AD Ambessa/Vi/Varus, Comp Deny tag must surface on an open-lane AP threat
    await expect(page.locator("main")).toContainText("Breaks their comp");
  });

  test("38. surfaces Live Macro Strip, stable Patch-order grid coordinates, and live Hover Win% delta", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Live Macro & Jungle Pathing Strip lives cleanly inside the 0-14m Macro Tactical Dock tab
    await page.getByTestId("tactical-dock-tab-macro").click();
    const macroStrip = page.getByTestId("live-macro-strip");
    await expect(macroStrip).toBeVisible();
    await expect(macroStrip).toContainText(/Live Macro/i);
    await expect(macroStrip).toContainText(/2D Rift Map/i);

    // Default Patch order keeps champion grid coordinates fixed across turns
    const patchBtn = page
      .getByRole("group", { name: "Champion grid sort order" })
      .getByRole("button", { name: "Patch" });
    await expect(patchBtn).toHaveAttribute("aria-pressed", "true");
    const gridTiles = page.locator('.drawer-scroll button[title*="presence"]');
    const firstChampBefore = (await gridTiles.first().innerText()).trim();
    await lockTopCall(page);
    const firstChampAfter = (await gridTiles.first().innerText()).trim();
    expect(firstChampAfter).toBe(firstChampBefore);

    // Hovering an open champion shows real-time Hover Win% / Ban EV preview
    const firstOpenTile = page.locator('.drawer-scroll button[title*="presence"]:not([disabled])').first();
    await firstOpenTile.hover();
    await expect(page.getByTestId("hover-win-delta")).toBeVisible();
  });

  test("41. runs a complete Bo3 Hard Fearless series (Game 1 -> Game 2 reload + 10 burned split Us vs Opp -> 2-0 Series Complete)", async ({
    strictPage: page,
  }) => {
    test.setTimeout(90_000);
    await gotoWorkspace(page, "draft");

    // 1. Toggle Live Draft directly into Bo3 format via single global header switcher
    const fmtGroup = page.getByTestId("global-format-toggle");
    await expect(fmtGroup).toBeVisible();
    await page.getByTestId("global-fmt-bo3").click();
    await expect(page.getByTestId("global-fmt-bo3")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // 2. Complete Game 1 (20/20) and lock Win -> Game 2
    for (let i = 0; i < 20; i++) {
      await lockTopCall(page);
    }
    await page.getByRole("button", { name: /Lock Result: Win/i }).click();
    const g1Modal = page.getByRole("dialog", { name: /Between-Game Transition/i });
    await expect(g1Modal).toBeVisible();
    await expect(g1Modal).toContainText(/BO3 Game 1\/3 → Game 2\/3/i);
    await g1Modal.getByRole("button", { name: /Lock Game 1 & Start Game 2/i }).click();

    // 3. Verify Game 2 starts at 1-0 with 10 Hard Fearless picks burned & Vault splits Us (5) vs Opp (5)
    await expect(page.locator("main")).toContainText("Game 2 · 0/20");
    await expect(page.getByTestId("live-series-score")).toHaveText("1–0");
    const fearlessPill = page.getByTestId("scoreboard-fearless-pill");
    await expect(fearlessPill).toContainText("10 burned");
    await fearlessPill.click();
    await expect(page.locator("main")).toContainText("Game 1 Locks (10 · Both Teams Locked)");
    await expect(page.locator("main")).toContainText("Cloud9 Kia (5)");
    await expect(page.locator("main")).toContainText("LYON (5)");
    await page.keyboard.press("Escape");

    // 3b. Reload page on Game 2 and confirm Bo3 format, 1-0 score & 10 burned Fearless locks persist cleanly
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("main")).toContainText("Game 2 · 0/20");
    await expect(page.getByTestId("live-series-score")).toHaveText("1–0");
    await expect(page.getByTestId("global-fmt-bo3")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("scoreboard-fearless-pill")).toContainText("10 burned");

    // 4. Complete Game 2 (20/20) and lock Win -> Bo3 Series Clincher (2-0) hides Game 3 advisor & finishes cleanly
    for (let i = 0; i < 20; i++) {
      await lockTopCall(page);
    }
    await page.getByRole("button", { name: /Lock Result: Win/i }).click();
    const g2Modal = page.getByRole("dialog", { name: /Between-Game Transition/i });
    await expect(g2Modal).toBeVisible();
    await expect(g2Modal).toContainText(/BO3 Series Clincher · Final Score 2–0/i);
    await expect(g2Modal).not.toContainText(/2026 First Selection Advisor/i);
    await expect(g2Modal).not.toContainText(/Game 3 Setup/i);
    await g2Modal.getByRole("button", { name: /Lock Game 2 & Finish BO3 \(2–0\)/i }).click();

    await expect(page.getByTestId("series-complete-badge")).toContainText(
      "BO3 Series Complete (2–0)"
    );
    await expect(page.getByTestId("live-series-score")).toHaveText("2–0");
    await expect(page.getByRole("button", { name: "New Series", exact: true })).toBeVisible();
  });

  test("42. Audit F-09/F-11: Undo stack survives Branch save & workspace tab switches, and Pre-Game breakdown shows active 5-Starter strength", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // Lock 2 moves on the board
    const lockBtn = page.getByRole("button", { name: /Click to Ban|Click to Pick/i }).first();
    await lockBtn.click();
    await expect(page.locator("main")).toContainText("Game 1 · 1/20");
    await lockBtn.click();
    await expect(page.locator("main")).toContainText("Game 1 · 2/20");

    // F-09a: Open Branches drawer and save Branch A -> Undo stack MUST NOT be wiped
    await page.getByRole("button", { name: /Branch|Branches/i }).first().click();
    const saveABtn = page.getByRole("button", { name: /Save.*A|Snapshot A/i }).first();
    await expect(saveABtn).toBeVisible();
    await saveABtn.click();

    // F-09b: Switch away to Prep and back to Live Draft -> Undo must still unwind 2/20 -> 1/20
    await page.getByRole("navigation", { name: "Primary workflow" }).getByRole("button", { name: "Prep" }).click();
    await expect(page.locator('[data-tour="prep-gameplan"]')).toBeVisible();
    await page.getByRole("navigation", { name: "Primary workflow" }).getByRole("button", { name: /^Draft$/i }).click();
    await expect(page.locator("main")).toContainText("Game 1 · 2/20");

    const undoBtn = page.getByRole("button", { name: /Undo/i }).first();
    await expect(undoBtn).toBeEnabled();
    await undoBtn.click();
    await expect(page.locator("main")).toContainText("Game 1 · 1/20");

    // F-11: Pre-Game breakdown displays 5-Starter Elo + WHR + SRS composite rating cleanly
    await page.getByRole("button", { name: /Pre-game|Win Prob|Breakdown|est\./i }).first().click();
    await expect(page.locator("main")).toContainText(/Strength Rating — 5-Starter Elo \+ WHR \+ SRS/i);
  });

  test("46. Phase 3: 1-click Try G3 Fearless (20 burned) shortcut in Live Draft & Honest Limits card in Proof Lab", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // 1. Try G3 Fearless (20 burned) button renders cleanly above fold on Game 1 (0/20)
    const tryG3Btn = page.getByTestId("try-g3-fearless-btn");
    await expect(tryG3Btn).toBeVisible();
    const g3Box = await tryG3Btn.boundingBox();
    expect(g3Box).not.toBeNull();
    expect(g3Box!.y).toBeLessThan(900);

    // 2. Clicking it drops coach directly onto Game 3 (0/20, 1-1 tied) with 20 Hard Fearless burns
    await tryG3Btn.click();
    await expect(page.locator("main")).toContainText("Game 3 · 0/20");
    await expect(page.getByTestId("live-series-score")).toHaveText("1–1");
    await expect(page.getByTestId("scoreboard-fearless-pill")).toContainText(/20 burned/i);
    await expect(tryG3Btn).toBeHidden();

    // Turn 1 lock works cleanly with 20 burned champions active
    await lockTopCall(page);
    await expect(page.locator("main")).toContainText("Game 3 · 1/20");

    // Adversarial P0-1 Regression: switching directly from Game 3 (1-1, 20 burned) -> Bo1
    // MUST clear burnedFearless, reset score (no stale 1-1 clinched badge), and jump to Game 1!
    await page.getByTestId("global-fmt-bo1").click();
    await expect(page.locator("main")).toContainText("Game 1 · 1/20");
    await expect(page.getByTestId("live-series-score")).toBeHidden();
    await expect(page.getByTestId("scoreboard-bo1-badge")).toContainText("Bo1 · Single Game");
    await expect(tryG3Btn).toBeHidden();

    // Switching back to Bo5 after Bo1 keeps 0 burned (no zombie burns leaked back!)
    await page.getByTestId("global-fmt-bo5").click();
    await expect(page.getByTestId("scoreboard-fearless-pill")).toContainText(/0 burned/i);

    // Resetting game restores empty Game 1 (0/20) & Try G3 Fearless shortcut
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(page.locator("main")).toContainText("Game 1 · 0/20");
    await expect(tryG3Btn).toBeVisible();

    // Adversarial P0-2 Regression: Bo1 Plan mode MUST NOT dim/lint champions from hidden Games 2-5
    await page.getByTestId("global-fmt-bo1").click();
    await page.getByRole("navigation", { name: "Primary workflow" }).getByRole("button", { name: /^Plan$/i }).click();
    await expect(page.locator("main")).toContainText("Bo1 Single-Game Blueprint");
    await expect(page.locator("main")).toContainText("0 Err");
    // Open Game 1 TOP cell picker, verify zero G2-G5 burned badges, and pick K'Sante (hidden G2 TOP) with 0 Err!
    await page.getByTestId("bo5-lane-row").first().locator("button").first().click();
    const pickerInput = page.locator("#bo5-cell-champion-filter");
    await expect(pickerInput).toBeVisible();
    const pickerGrid = page.locator("main .drawer-scroll").first();
    await expect(pickerGrid).not.toContainText(/\bG[2-5]\b/);
    await pickerInput.fill("K'Sante");
    await pickerGrid.getByRole("button", { name: /K'Sante/i }).first().click();
    await expect(page.locator("main")).toContainText("0 Err");
    await page.getByTestId("global-fmt-bo5").click();

    // 3. Proof Lab renders "What d-Rift Measures vs. Honest Limits" right beneath 58.57% hero
    await page.getByRole("navigation", { name: "Primary workflow" }).getByRole("button", { name: /^Proof$/i }).click();
    const limitsCard = page.getByTestId("proof-honest-limits-card");
    await expect(limitsCard).toBeVisible();
    await expect(limitsCard).toContainText("What d-Rift Measures vs. Honest Limits");
    await expect(limitsCard).toContainText("1. Draft Behavior vs. In-Game Execution");
    await expect(limitsCard).toContainText("2. Public GRID Stage Data vs. Private Scrims");
    await expect(limitsCard).toContainText("3. Exact 3-Way Parity vs. Single-Game Noise");
    await expect(limitsCard).toContainText(/58\.57%/);
    await expect(limitsCard).toContainText(/B=24/);
    await expect(limitsCard).toContainText(/40\/40/);

    // Verify 0px horizontal overflow on Proof Lab
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("48. Workstream 3.4: Draft per-game tabs (G1..G5), Red+FP 20-slot timeline, Compact Tactical Dock, and Full-AD tankless Comp Audit stress test", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");

    // 1. Per-game tabs, 20-slot timeline, #1 Broadcast Call Card, and Compact Tabbed Tactical Dock render cleanly
    await expect(page.getByTestId("live-draft-timeline")).toBeVisible();
    await expect(page.getByTestId("draft-series-game-tabs")).toBeVisible();
    await expect(page.getByTestId("draft-20-slot-timeline")).toBeVisible();
    await expect(page.locator('[data-tour="draft-ai-call"]')).toBeVisible();
    await expect(page.getByTestId("live-tactical-dock")).toBeVisible();
    // Single global format toggle only (no duplicate format toggle inside Scoreboard)
    await expect(page.getByTestId("live-series-format-toggle")).toHaveCount(0);

    // 2. Switch to Red Side + 1st Pick (2026 First Selection decoupled!) -> Timeline reflects 1st Pick: Red
    await page.getByRole("button", { name: "Blue", exact: true }).first().click();
    await expect(page.getByRole("button", { name: "Red", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^1st Pick/ }).first()).toBeVisible();
    // Turn 1 stays ours and turns red on the timeline.
    await expect(page.getByTestId("timeline-slot-1")).toHaveAttribute("title", /\(Red/);

    // 3. Run Full-AD Tankless stress test (Jayce/Graves/Zed/Caitlyn/Pyke) vs balanced opponent
    const winPill = page.getByTestId("dock-summary-win-pill");
    const pctBefore = Number(await winPill.getAttribute("data-win-exact"));
    const searchInput = page.locator("#champion-grid-search");
    const lockNamed = async (name: string) => {
      await searchInput.fill(name);
      await page.keyboard.press("Enter");
      await searchInput.fill("");
    };
    // 6 Phase-1 bans
    for (const b of ["Rumble", "Nocturne", "Ezreal", "Xayah", "Kalista", "Corki"]) {
      await lockNamed(b);
    }
    // FP picks (us): Jayce, Graves, Zed | SP picks (opp): K'Sante, Sejuani, Orianna
    await lockNamed("Jayce"); // Us P1
    await lockNamed("K'Sante"); // Opp P1
    await lockNamed("Sejuani"); // Opp P2
    await lockNamed("Graves"); // Us P2
    await lockNamed("Zed"); // Us P3
    await lockNamed("Orianna"); // Opp P3
    // 4 Phase-2 bans
    for (const b of ["Ahri", "Syndra", "Alistar", "Braum"]) {
      await lockNamed(b);
    }
    // Phase-2 picks: SP4 (opp), FP4 (us), FP5 (us), SP5 (opp)
    await lockNamed("Varus"); // Opp P4
    await lockNamed("Caitlyn"); // Us P4
    await lockNamed("Pyke"); // Us P5
    await lockNamed("Rell"); // Opp P5

    await expect(page.locator("main")).toContainText("Game 1 · 20/20");
    // The verdict names the Full-AD / tankless comp once, and nothing else on the page repeats it.
    const risk = page.getByTestId("verdict-biggest-risk");
    await expect(risk).toContainText(/SEVERE|HIGH/);
    await expect(risk).toContainText(/AD|Frontline|Tank|AP/i);
    await expect(page.getByTestId("dock-red-flag-pill")).toHaveCount(0);
    const riskText = (await risk.locator("dd").innerText()).replace(/^[A-Z]+: /, "").trim();
    const mainText = await page.locator("main").innerText();
    expect(mainText.split(riskText).length - 1, riskText).toBe(1);
    const pctAfter = Number(await winPill.getAttribute("data-win-exact"));
    expect(pctBefore).toBeGreaterThan(0);
    expect(pctAfter).toBeLessThan(pctBefore);

    // 4. Advance Game 1 -> Game 2 and click Game 1 tab to inspect completed Game 1, then return to Game 2
    await page.getByRole("button", { name: /Lock Result: Win/i }).first().click();
    await page.getByRole("button", { name: /Lock Game 1 & Start Game 2/i }).click();
    await expect(page.locator("main")).toContainText("Game 2 · 0/20");

    await page.getByTestId("draft-game-tab-1").click();
    await expect(page.locator("main")).toContainText("Completed Game Inspection");
    await page.getByTestId("draft-return-active-game-btn").click();
    await expect(page.locator("main")).toContainText("Game 2 · 0/20");
  });

  test("V2 Audit E2E Regressions: Ban-turn enabled player buttons (F2-04), Vault SSoT counts (F2-13), Dock Coach Notes (F2-14), and Bo1 Pool Depth / 0px Turn 0->1 shift (F2-17)", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");
    await expect(page.getByTestId("live-draft-timeline")).toBeVisible();

    // F2-04: During Turn 0 (Ban Phase), roster player buttons MUST be enabled & directly clickable (no aria-disabled parent!)
    const lokiBtn = page.getByTestId("roster-player-btn-our-mid");
    await expect(lokiBtn).toBeEnabled();
    await lokiBtn.click();
    const drawer = page.getByTestId("player-pool-drawer");
    await expect(drawer).toBeVisible();
    // F2-02: Drawer header matches unified >=3g comfort SSoT ("6 comfort" for Loki)
    await expect(drawer).toContainText("6 comfort");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    // F2-17: Turn 0 -> Turn 1 produces <= 1.5px grid shift when Try G3 Fearless unmounts
    const gridEl = page.locator("#draft-champion-grid");
    const topBefore = (await gridEl.boundingBox())!.y;
    await lockTopCall(page);
    const topAfter = (await gridEl.boundingBox())!.y;
    expect(Math.abs(topAfter - topBefore)).toBeLessThanOrEqual(1.5);
    await page.getByRole("button", { name: /^Reset$/i }).first().click();

    // F2-13: ChampionGrid compact Vault strip === Fearless Vault Matrix chip counts (SSoT)
    await page.getByTestId("try-g3-fearless-btn").click();
    await page.getByTestId("tactical-dock-tab-fearless").click();
    const gridStripText = await gridEl.innerText();
    const vaultMatrixText = await page.locator("#live-fearless-vault-matrix").innerText();
    const gridFrontMatch = gridStripText.match(/Frontline\s*(\d+\/\d+)/i);
    const gridEngMatch = gridStripText.match(/Hard Engage\s*(\d+\/\d+)/i);
    const gridAdcMatch = gridStripText.match(/Bot \/ ADC\s*(\d+\/\d+)/i);
    expect(gridFrontMatch).toBeTruthy();
    expect(gridEngMatch).toBeTruthy();
    expect(gridAdcMatch).toBeTruthy();
    expect(vaultMatrixText).toContain(gridFrontMatch![1]);
    expect(vaultMatrixText).toContain(gridEngMatch![1]);
    expect(vaultMatrixText).toContain(gridAdcMatch![1]);

    // F2-14: Notes & Export dock tab includes working Coach Notes panel
    await page.getByTestId("tactical-dock-tab-notes").click();
    await expect(page.getByTestId("dock-coach-notes-panel")).toBeVisible();
    await page.getByTestId("dock-coach-note-text").fill("Ban Orianna if Red FP");
    await page.getByTestId("dock-coach-note-submit").click();
    await expect(page.getByTestId("dock-coach-notes-panel")).toContainText("Ban Orianna if Red FP");

    // F2-17: Switching to Bo1 replaces "Fearless Pressure" with "Pool Depth"
    await page.getByRole("button", { name: /^Bo1$/i }).first().click();
    await expect(page.locator("main")).toContainText("Pool Depth");
    await expect(page.locator("main")).not.toContainText("Fearless Pressure");
  });

  test("49. keeps imitation odds apart from advice, shows no-data players as a dash, and flags a Full-AD comp beside Win%", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");
    await expect(page.getByTestId("imitation-probability").first()).toContainText(/Teams like us usually ban · \d/);
    await expect(page.getByTestId("pool-depth-note")).toHaveCount(0);
    // 2027 rosters: Frog and Impact have no stage data for their role.
    await expect(page.locator("main")).toContainText("—");
    await expect(page.getByTestId("structural-risk-ours")).toHaveCount(0);

    const searchInput = page.locator("#champion-grid-search");
    const lockNamed = async (name: string) => {
      await searchInput.fill(name);
      await page.keyboard.press("Enter");
      await searchInput.fill("");
    };
    // 20 actions in order; ours are the AD-only picks: Jayce, Lee Sin, Zed, Caitlyn, Pyke.
    const order = [
      "Rumble", "Nocturne", "Ezreal", "Xayah", "Kalista", "Corki",
      "Jayce", "Ornn", "Sejuani", "Lee Sin", "Zed", "Orianna",
      "Azir", "Akali", "Sylas", "Aurora",
      "Jinx", "Caitlyn", "Pyke", "Braum",
    ];
    for (const champion of order) await lockNamed(champion);
    await expect(page.locator("main")).toContainText("20/20");

    const badge = page.getByTestId("structural-risk-ours");
    await expect(badge).toBeVisible();
    await expect(badge).toContainText("SEVERE COMP RISK");
    await expect(badge).toContainText("Coach Rule — Win% assumes standard pro comps");
    await expect(page.getByTestId("structural-risk-opp")).toHaveCount(0);

    // The note inside the Win% popover must stay readable on the dark theme.
    await page.getByRole("button", { name: /Switch to Obsidian Dark mode/i }).click();
    await expect(page.locator(".obsidian-dark-scope")).toBeVisible();
    const popover = page.getByRole("dialog", { name: "Win Projection Breakdown" });
    if (!(await popover.isVisible())) await page.getByRole("button", { name: /Live Win%/i }).first().click();
    const note = popover.getByTestId("structural-risk-note");
    await expect(note).toBeVisible();
    await expect(note).not.toHaveCSS("color", "rgb(153, 27, 27)");
    await expect(note).toHaveCSS("color", "rgb(251, 113, 133)");
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  });

  test("50. says in Fearless Game 3 that pool depth is a planning risk, not a proven Win% input", async ({
    strictPage: page,
  }) => {
    await gotoWorkspace(page, "draft");
    await page.getByTestId("try-g3-fearless-btn").click();
    await expect(page.getByTestId("pool-depth-note")).toContainText(
      "Pool depth is a planning risk; it has not improved win prediction on 2026 data"
    );
  });
});
