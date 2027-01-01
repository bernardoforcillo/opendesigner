import polygonClipping from "polygon-clipping";
import type { Geom, MultiPolygon } from "polygon-clipping";

// THE ONE WAY TO polygon-clipping. The library throws ("Unable to complete output ring") when edges of its
// inputs are almost, but not exactly, on top of each other, which is what a stroke's pieces are: about one
// bent line in a hundred. Thrown while the canvas draws, that stopped the whole frame. Putting the points
// on a grid makes the near misses exact, so a failed operation is tried again on coarser and coarser ones.

/** Far below a screen pixel at any zoom to start with; the last is a hundredth of a unit. */
const GRIDS = [1e-6, 1e-5, 1e-4, 1e-3, 1e-2] as const;

type Nested = number | readonly Nested[];
function onGrid(g: Nested, step: number): Nested {
  return typeof g === "number" ? Math.round(g / step) * step : g.map((x) => onGrid(x, step));
}

/** `run` on `geoms` as they are, then on each grid; `otherwise` when none of them goes through. */
export function clipWith(run: (geoms: Geom[]) => MultiPolygon, geoms: Geom[], otherwise: () => MultiPolygon): MultiPolygon {
  try { return run(geoms); } catch { /* near misses: on a grid, below */ }
  for (const step of GRIDS) {
    try { return run(geoms.map((g) => onGrid(g as Nested, step) as unknown as Geom)); } catch { /* a coarser one */ }
  }
  return otherwise();
}

/** A polygon or several, as several. */
const many = (g: Geom): MultiPolygon => (typeof g[0]?.[0]?.[0] === "number" ? [g] : g) as MultiPolygon;

const op = (name: "union" | "intersection" | "difference" | "xor", otherwise: (first: Geom, rest: Geom[]) => MultiPolygon) =>
  (first: Geom, ...rest: Geom[]): MultiPolygon =>
    clipWith(([a, ...b]) => polygonClipping[name](a!, ...b), [first, ...rest], () => otherwise(first, rest));

export const clip = {
  // Not joined, but all there: the pieces one by one cover what their union would.
  union: op("union", (a, b) => [a, ...b].flatMap(many)),
  intersection: op("intersection", many),
  difference: op("difference", many),
  xor: op("xor", (a, b) => [a, ...b].flatMap(many)),
};
