import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (file: string) => readFileSync(join(process.cwd(), "src/ui/ds", file), "utf8");
/** Every block of a sheet that sets both the text and the surface colours: one per theme. */
const themes = (css: string) => css.split("}").map((b) => new Map([...b.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]))).filter((t) => t.has("fg-subtle") && t.has("surface-3"));

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// The faintest grey was a shade short on a highlighted row: shortcuts and hints are read there too (WCAG AA, 4.5:1).
it.each([["tokens.css", 3], ["flow-stage.css", 1]] as const)("every text grey of %s is readable on every surface", (file, count) => {
  const found = themes(read(file));
  expect(found).toHaveLength(count);
  for (const t of found) for (const fg of ["fg", "fg-muted", "fg-subtle"]) for (const bg of ["surface", "surface-2", "surface-3"]) {
    const [a, b] = [t.get(fg), t.get(bg)];
    if (a && b) expect(contrast(a, b), `${fg} ${a} on ${bg} ${b}`).toBeGreaterThanOrEqual(4.5);
  }
});
