import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Windows' contrast themes drop backgrounds and shadows, and that is how the editor says what is selected and where
// the keyboard is. jsdom has no forced colours: what can be held here is that the rules are there.
it("says what is selected, and where the keyboard is, in high contrast", () => {
  const css = readFileSync(join(process.cwd(), "src/index.css"), "utf8");
  const block = css.slice(css.indexOf("@media (forced-colors: active)"));
  for (const state of ["aria-selected", "aria-pressed", "aria-checked", "data-selected", "data-focused"]) expect(block).toContain(state);
  expect(block).toMatch(/background: Highlight;/);
  expect(block).toMatch(/:focus-visible[^{]*\{ outline: 3px solid/);
});
