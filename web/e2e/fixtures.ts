import { test as base, expect, type Page } from "@playwright/test";

// Per-worker in-memory cache of real DataDragon responses to prevent parallel Chromium workers
// from triggering Riot CDN TLS connection resets (zero mocks — always fetches real CDN bytes!).
const ddragonCache = new Map<string, { status: number; contentType: string; body: Buffer }>();

/**
 * Shared zero-relaxation E2E fixture enforced on EVERY SINGLE Playwright test:
 *   1. 0 `console.error`
 *   2. 0 uncaught `pageerror`
 *   3. 0 HTTP responses with `status >= 400`
 *   4. 0 broken in-viewport visible `<img>` elements (`complete && naturalWidth > 0`)
 *   5. 0px horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`)
 */
export const test = base.extend<{ strictPage: Page }>({
  strictPage: async ({ page, request }, use) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedResponses: string[] = [];

    // Deduplicate & retry transient TLS resets against Riot DataDragon CDN across tests in this worker
    await page.route("https://ddragon.leagueoflegends.com/**", async (route) => {
      const url = route.request().url();
      const cached = ddragonCache.get(url);
      if (cached) {
        await route.fulfill({
          status: cached.status,
          contentType: cached.contentType,
          body: cached.body,
        });
        return;
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const resp = await request.get(url, { timeout: 10_000 });
          const body = await resp.body();
          const contentType = resp.headers()["content-type"] ?? "image/png";
          const status = resp.status();
          if (status >= 200 && status < 400) {
            ddragonCache.set(url, { status, contentType, body });
          }
          await route.fulfill({ status, contentType, body });
          return;
        } catch {
          if (attempt === 2) {
            await route.continue();
            return;
          }
        }
      }
    });

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(String(err));
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await use(page);

    // Wait for all visible in-viewport images (and eager images) to settle with naturalWidth > 0
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const imgs = Array.from(document.querySelectorAll("img"));
            const broken: string[] = [];
            for (const img of imgs) {
              const rect = img.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;
              const style = window.getComputedStyle(img);
              if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                continue;
              }
              // Offscreen loading="lazy" images are intentionally deferred by Chromium until scrolled into view
              const isOffscreenLazy =
                img.loading === "lazy" &&
                (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth);
              if (isOffscreenLazy) continue;
              if (!img.complete || img.naturalWidth === 0) {
                broken.push(img.getAttribute("src") ?? img.alt ?? "unknown-img");
              }
            }
            return broken;
          }),
        { timeout: 10_000, message: "Broken visible <img> elements detected" }
      )
      .toEqual([]);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      overflow.scrollWidth,
      `Horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
    ).toBeLessThanOrEqual(overflow.innerWidth);

    expect(consoleErrors, `console.error emitted:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `Uncaught pageerror emitted:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(failedResponses, `HTTP >=400 responses:\n${failedResponses.join("\n")}`).toEqual([]);
  },
});

export { expect };

export async function gotoWorkspace(
  page: Page,
  ws?: "prep" | "bo3" | "plan" | "practice" | "draft" | "proof"
) {
  const url = ws ? `/?ws=${ws}` : "/";
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.locator("header")).toBeVisible();
  await expect(page.locator("main")).toBeVisible();
}

export async function assertCleanNoOverflow(page: Page) {
  const res = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(res.scrollWidth).toBeLessThanOrEqual(res.innerWidth);
}
