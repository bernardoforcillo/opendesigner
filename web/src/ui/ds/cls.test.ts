import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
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

describe("the colours named in the classes", () => {
  // A name the palette does not have makes no rule and no error: a border, a background or a hover is just missing.
  const palette = new Set([...readFileSync("src/ui/ds/tokens.css", "utf8").matchAll(/--color-([a-z0-9-]+):/g)].map((m) => m[1]!));
  const PLAIN = /^(?:transparent|white|black|current|none|inset|dashed|[trblxy](?:-\d)?|xs|sm|left|right|center)$/;
  // Names that start like a class and are something else: an id, a section of the panel, a mode of an export.
  const OTHER = new Set(["text-columns", "text-gutter", "text-thread", "text-wrap", "text-only"]);

  it("are all in the palette", () => {
    const missing: string[] = [];
    for (const file of readdirSync("src", { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".tsx") || file.includes(".test.")) continue;
      for (const [, kind, name] of readFileSync(`src/${file}`, "utf8").matchAll(/(?<![\w-])(?:[a-z-]+:)*(bg|border|text|ring|fill|stroke|outline)-([a-z][a-z0-9-]*)(?=[\s"`']|\/\d)/g))
        if (!palette.has(name!) && !PLAIN.test(name!) && !OTHER.has(`${kind}-${name}`)) missing.push(`${file}: ${kind}-${name}`);
    }
    expect(missing).toEqual([]);
    expect(palette.size).toBeGreaterThan(15);
  });
});
