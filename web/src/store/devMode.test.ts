import { describe, expect, it } from "vitest";
import { ANNOTATION_CATEGORIES, CATEGORY_INK } from "@/store/devMode";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("annotation categories", () => {
  it("a label written on any category's colour reads at 4.5:1 or better (WCAG AA for small text)", () => {
    for (const c of ANNOTATION_CATEGORIES) expect(contrast(CATEGORY_INK, c.color), c.id).toBeGreaterThanOrEqual(4.5);
  });

  it("white would not: the reason the ink is dark", () => {
    for (const c of ANNOTATION_CATEGORIES) expect(contrast("#ffffff", c.color), c.id).toBeLessThan(4.5);
  });
});
