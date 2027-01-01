import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The A4 stage sheet has to fit one printed page (FR-13), so it keeps print sizes.
const PRINT_ONLY = "PrintableStageSheet.tsx";

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sources(full);
    return e.name.endsWith(".tsx") && e.name !== PRINT_ONLY ? [full] : [];
  });
}

describe("12px text floor", () => {
  it("no component asks for text under 12px", () => {
    const root = path.resolve(__dirname, "..");
    const files = sources(root);
    expect(files.length).toBeGreaterThan(40);
    const small = files.flatMap((file) =>
      [...fs.readFileSync(file, "utf8").matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)]
        .filter((m) => Number(m[1]) < 12)
        .map((m) => `${path.relative(root, file)}: ${m[0]}`)
    );
    expect(small).toEqual([]);
  });
});
