import polygonClipping from "polygon-clipping";
import type { MultiPolygon, Ring } from "polygon-clipping";
import { describe, expect, it } from "vitest";
import { clip, clipWith } from "@/vector/clip";
import { variableStrokePolyline } from "@/vector/widthProfile";

const inRing = (x: number, y: number, ring: Ring): boolean => {
  let inside = false;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const [xa, ya] = ring[a]!, [xb, yb] = ring[b]!;
    if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
  }
  return inside;
};
const inRegion = (x: number, y: number, m: MultiPolygon) => m.some((poly) => poly.reduce((c, ring) => c !== inRing(x, y, ring), false));

describe("clip", () => {
  it("joins the pieces of strokes the library gives up on, and covers every one of them", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let refused = 0, looked = 0, missed = 0;
    for (let i = 0; i < 2500; i++) {
      const pts = Array.from({ length: 3 + Math.floor(rnd() * 4) }, () => ({ x: Math.round(rnd() * 381) / 1.27, y: Math.round(rnd() * 381) / 1.27 }));
      const pieces = variableStrokePolyline(pts, i % 5 === 0, [0.5, 1, 2, 7][i % 4]!, [{ position: 0.25, left: 1, right: 1 }], i % 2 ? { cap: "round", join: "round" } : { cap: "square", join: "bevel" });
      try { polygonClipping.union(pieces[0]!, ...pieces.slice(1)); continue; } catch { refused++; }
      const whole = clip.union(pieces[0]!, ...pieces.slice(1));
      for (const [ring] of pieces.flat()) {
        // The middle of each piece: far enough from its edges for the grid not to matter.
        const x = ring!.reduce((s, p) => s + p[0], 0) / ring!.length, y = ring!.reduce((s, p) => s + p[1], 0) / ring!.length;
        if (!([[0.02, 0], [-0.02, 0], [0, 0.02], [0, -0.02]] as const).every(([dx, dy]) => inRing(x + dx, y + dy, ring!))) continue;
        looked++;
        if (!inRegion(x, y, whole)) missed++;
      }
    }
    expect(refused).toBeGreaterThan(10);
    expect(looked).toBeGreaterThan(50);
    expect(missed).toBe(0);
  });

  it("falls back on what it is given when nothing goes through, and never throws", () => {
    const square: MultiPolygon = [[[[0, 0], [1, 0], [1, 1], [0, 1]]]];
    let tries = 0;
    expect(clipWith(() => { tries++; throw new Error("no"); }, [square], () => square)).toBe(square);
    expect(tries).toBeGreaterThan(3);
  });
});
