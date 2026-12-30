import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { cls } from "@/ui/ds";

describe("the shared classes", () => {
  it("a menu has its arrow, from a rule of the stylesheet", () => {
    expect(cls.select.split(/\s+/)).toContain("select-arrow");
    expect(readFileSync("src/index.css", "utf8")).toMatch(/\.select-arrow \{\s*background-image: url\("data:image\/svg\+xml/);
  });
  it("none carries an image inside a class: its spaces split it, and it is silently not drawn", () => {
    for (const [name, value] of Object.entries(cls)) expect(value, name).not.toMatch(/url\(|[<>"]/);
  });
});
