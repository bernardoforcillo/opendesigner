import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [join(dir, e.name)] : []);

// A window is centred: one taller than the screen puts its buttons past the bottom edge, where nothing scrolls. It
// happens to whoever zooms the browser in, which is who can least afford it.
describe("windows and menus on a short screen", () => {
  const opened = files(join(process.cwd(), "src")).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/<(Modal|SideWindow|Popover)\b[^>]*?className="([^"]*)"/g)].map((m) => ({ f, tag: m[1], cls: m[2] })));

  it("finds them", () => { expect(opened.length).toBeGreaterThan(20); });

  it("every window has a height limit, and scrolls or lets its lists scroll", () => {
    expect(opened.filter((o) => o.tag !== "Popover" && !(/max-h-/.test(o.cls) && /overflow-/.test(o.cls))).map((o) => o.f)).toEqual([]);
  });

  it("every menu scrolls: react-aria limits its height, and what is past it would spill out", () => {
    expect(opened.filter((o) => o.tag === "Popover" && !/overflow-(y-)?auto/.test(o.cls)).map((o) => o.f)).toEqual([]);
  });
});
