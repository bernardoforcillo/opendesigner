import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Vite empties web/dist on every build and then copies web/public into it. The tracked web/dist/.gitkeep, which
// `//go:embed all:dist` needs in a clean checkout, survives only because its twin is there: they must be equal,
// or every build would show it as changed.
it("web/public/.gitkeep is the same as web/dist/.gitkeep", () => {
  expect(readFileSync("public/.gitkeep", "utf8")).toBe(readFileSync("dist/.gitkeep", "utf8"));
});
