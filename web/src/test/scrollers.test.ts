import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Hidden labels (sr-only) and the inputs under our switches are absolute. In a scrolling panel that is not itself
// positioned they hang from the page, not from the panel: they make the page taller than the window, and moving to one
// of them scrolls the whole editor away. It happened in the properties panel and in the Flows list. jsdom has no layout,
// so what is checked is the class.
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /(?<!\.test)\.tsx$/.test(e.name) ? [join(dir, e.name)] : []));

describe("scrolling panels", () => {
  it("are positioned, so that what is hidden in them scrolls with them", () => {
    const loose = files("src").flatMap((f) => [...readFileSync(f, "utf8").matchAll(/"([^"\n]*\boverflow(?:-y)?-auto\b[^"\n]*)"/g)]
      .map((m) => m[1].split(/\s+/))
      .filter((c) => (c.includes("flex-1") || c.includes("shrink-0")) && !c.some((x) => ["relative", "absolute", "fixed", "sticky"].includes(x)))
      .map((c) => `${f}: ${c.join(" ")}`));
    expect(loose).toEqual([]);
  });
});
