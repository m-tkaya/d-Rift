import { test, expect, gotoWorkspace } from "./fixtures";
import type { Page } from "@playwright/test";

type Workspace = "prep" | "plan" | "practice" | "draft" | "proof";
const WORKSPACES: Workspace[] = ["prep", "plan", "practice", "draft", "proof"];

interface Audit {
  checked: number;
  overImage: number;
  lowContrast: string[];
  smallText: string[];
  clipped: string[];
}

/** Reads every visible text node: contrast against its solid background, rendered size, and clipping. */
async function auditText(page: Page): Promise<Audit> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const cache = new Map<string, number[]>();
    const rgba = (css: string) => {
      const hit = cache.get(css);
      if (hit) return hit;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      d[3] /= 255;
      cache.set(css, d);
      return d;
    };
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const lum = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const out: Audit = { checked: 0, overImage: 0, lowContrast: [], smallText: [], clipped: [] };
    const seen = new Set<string>();
    const add = (list: string[], key: string) => {
      if (!seen.has(key)) {
        seen.add(key);
        list.push(key);
      }
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent?.trim() ?? "";
      const el = walker.currentNode.parentElement;
      if (!text || !el || el.closest("script,style,noscript,[data-sonner-toaster]")) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (el.closest(".sr-only") || el.closest(":disabled,[aria-disabled=true]")) continue;
      const style = getComputedStyle(el);
      const svg = el.closest("svg");
      let size = parseFloat(style.fontSize);
      if (svg && el instanceof SVGGraphicsElement) size *= el.getScreenCTM()?.a ?? 1;
      const label = `${text.slice(0, 40)} <${String(el.getAttribute("class") ?? "").slice(0, 90)}>`;
      if (size < (svg ? 10.95 : 11.95)) add(out.smallText, `${size.toFixed(1)}px ${label}`);
      out.checked++;

      // Clipping: an ellipsis with no way to read the rest.
      if (style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && !el.closest("[title]")) {
        add(out.clipped, `${el.clientWidth}<${el.scrollWidth} ${label}`);
      }
      // Hard cut: text running past an ancestor that hides overflow without an ellipsis or scrollbar.
      if (!svg && style.textOverflow !== "ellipsis") {
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        const box = range.getBoundingClientRect();
        for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
          const s = getComputedStyle(n);
          if (/auto|scroll/.test(s.overflowX + s.overflowY) || s.position === "fixed") break;
          if (s.webkitLineClamp !== "none" || s.textOverflow === "ellipsis") break;
          if (s.overflowX !== "hidden" && s.overflowX !== "clip") continue;
          const edge = n.getBoundingClientRect();
          if (box.right > edge.right + 1.5 || box.left < edge.left - 1.5 || box.bottom > edge.bottom + 3) {
            add(out.clipped, `cut ${label}`);
            break;
          }
        }
      }
      if (svg) continue;

      const layers: number[][] = [];
      let image = false;
      let alpha = 1;
      for (let n: Element | null = el; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        alpha *= parseFloat(s.opacity);
        if (s.backgroundImage !== "none") {
          image = true;
          break;
        }
        const bg = rgba(s.backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        if (bg[3] >= 0.999) break;
      }
      if (image) {
        out.overImage++;
        continue;
      }
      const bg = layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
      const ink = rgba(style.color).slice();
      ink[3] *= alpha;
      const fg = over(ink, bg);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.01) {
        const hex = (c: number[]) => c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
        add(out.lowContrast, `${ratio.toFixed(2)} #${hex(fg)} on #${hex(bg)} ${label}`);
      }
    }
    return out;
  });
}

async function settle(page: Page) {
  await expect(page.locator("main")).toBeVisible();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" });
  await page.evaluate(() => document.fonts.ready);
  // Workspaces load lazily: measure only once the text count is past the shell and has stopped changing.
  let last = -1;
  await expect
    .poll(async () => {
      const { checked } = await auditText(page);
      const ready = checked > 80 && checked === last;
      last = checked;
      return ready;
    }, { message: "workspace text finished loading", intervals: [250] })
    .toBe(true);
}

for (const theme of ["light", "dark"] as const) {
  for (const ws of WORKSPACES) {
    test(`contrast and 12px floor: ${ws}, ${theme}`, async ({ strictPage: page }, info) => {
      await gotoWorkspace(page, ws);
      if (theme === "dark") {
        await page.getByRole("button", { name: /Switch to Obsidian Dark mode/i }).click();
        await expect(page.locator(".obsidian-dark-scope")).toBeVisible();
      }
      await settle(page);
      const audit = await auditText(page);
      info.annotations.push({
        type: "contrast",
        description: `${audit.checked} text nodes, ${audit.overImage} over an image or gradient (not measured)`,
      });
      expect(audit.checked).toBeGreaterThan(80);
      expect.soft(audit.lowContrast, "text under 4.5:1 (3:1 when large)").toEqual([]);
      expect.soft(audit.smallText, "text under 12px (11px inside charts)").toEqual([]);
    });
  }
}

const PANELS: Array<[string, Workspace, (page: Page) => Promise<void>]> = [
  ["pool drawer", "prep", (p) => p.getByTestId("prep-edit-pools").click()],
  ["evidence drawer", "prep", (p) => p.locator('[data-tour="prep-evidence-chip"]').first().click()],
  ["pool and tiers", "prep", (p) => p.getByText("Pool & Tiers", { exact: true }).first().click()],
  ["team scouting", "prep", (p) => p.locator("#prep-tab-scouting").click()],
  ["players", "prep", (p) => p.locator("#prep-tab-players").click()],
  ["win popover", "draft", (p) => p.getByTestId("scoreboard-win-btn").click()],
];

for (const theme of ["light", "dark"] as const) {
  test(`contrast and 12px floor: drawers and sub-tabs, ${theme}`, async ({ strictPage: page }) => {
    for (const [name, ws, open] of PANELS) {
      await gotoWorkspace(page, ws);
      await settle(page);
      if (theme === "dark" && (await page.locator(".obsidian-dark-scope").count()) === 0) {
        await page.getByRole("button", { name: /Switch to Obsidian Dark mode/i }).click();
        await expect(page.locator(".obsidian-dark-scope")).toBeVisible();
      }
      const before = (await auditText(page)).checked;
      await open(page);
      await expect.poll(async () => (await auditText(page)).checked, { message: name }).not.toBe(before);
      const audit = await auditText(page);
      expect.soft(audit.lowContrast, name).toEqual([]);
      expect.soft(audit.smallText, name).toEqual([]);
    }
  });
}

for (const [width, height] of [[1440, 900], [1280, 800], [390, 844]] as const) {
  test(`no unreadable ellipsis at ${width}px`, async ({ strictPage: page }) => {
    await page.setViewportSize({ width, height });
    for (const ws of WORKSPACES) {
      await gotoWorkspace(page, ws);
      await settle(page);
      const audit = await auditText(page);
      expect.soft(audit.clipped, `${ws} at ${width}px`).toEqual([]);
    }
  });
}
