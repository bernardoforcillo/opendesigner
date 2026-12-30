import type { FillLite, NodeLite } from "@/store/types";
import { resolvedFill } from "@/renderer/canvasRenderer";
import { strokeHeads } from "@/renderer/arrowheads";
import { flattenCommands, type PathCmd } from "@/renderer/shapeGeometry";
import { strokeInk } from "@/renderer/strokeInk";
import { vectorStyleOf } from "@/renderer/vectorStyle";
import { strokePolyline } from "@/vector/outlineStroke";
import { BEZIER_TOLERANCE, localOutlines } from "@/vector/regions";
import { gaussianBlur, type FxBitmap, type FxSpec, type Rgba } from "@/pdf/write/pdfEffects";

// THE WHOLE NODE AS A SMALL BITMAP, for a blur or a shadow no closed form gives (pdfEffects.ts does the box and the ellipse
// without a border): any outline, with its border and the heads of its line. The areas are filled on a grid, one over the
// other, and blurred together.

type Point = readonly [number, number];
type Ring = readonly Point[];

/** An area of one colour, in the node's own space. `side`: only the part inside or outside the fill. */
interface Area { rings: Ring[]; rule: "nonzero" | "evenodd"; color: FillLite; side?: "inside" | "outside" }

// The longest side of the grid, and how finely a row is sampled for its edges.
const COARSE_SIDE = 384, FINE_SIDE = 1024, SUB_ROWS = 4;

/** What `n` paints, bottom to top; null when a part has no area to compute (dashes, texts, pictures). */
function areasOf(n: NodeLite): { fill: Area; areas: Area[] } | null {
  if (n.kind === "text" || n.kind === "image") return null;
  const outlines = localOutlines(n, BEZIER_TOLERANCE);
  if (outlines.length === 0) return null;
  const vs = vectorStyleOf(n);
  const ringOf = (pts: readonly { x: number; y: number }[]): Ring => pts.map((p) => [p.x, p.y] as const);
  const fill: Area = { rings: outlines.filter((o) => o.closed && o.points.length > 2).map((o) => ringOf(o.points)), rule: n.kind === "vector" ? vs.fillRule ?? "evenodd" : "evenodd", color: resolvedFill(n) };
  const areas: Area[] = n.kind === "frame" && n.fills.length === 0 ? [] : [fill];
  const s = n.strokes.find((st) => st.weight > 0);
  if (!s) return { fill, areas };
  const local = (cmds: readonly PathCmd[]): Ring[] => flattenCommands(cmds).map((r) => r.map(([x, y]) => [x - n.x, y - n.y] as const));
  const ink = strokeInk(n, s);
  if (ink) return { fill, areas: [...areas, { rings: local(ink.cmds), rule: ink.rule, color: s.color }] };
  if (vs.dash.length > 0) return null;
  // The pieces of a line overlap: wound the same way, they merge.
  const line = (pts: { x: number; y: number }[], closed: boolean, weight: number, g = { cap: vs.cap, join: vs.join, miter: Math.max(1, vs.miter) }): Ring[] =>
    strokePolyline(pts, closed, weight, g).flatMap((m) => m.flatMap((poly) => poly.map(sameWay)));
  const side = s.align === "center" || n.kind === "vector" && fill.rings.length === 0 ? undefined : s.align;
  areas.push({ rings: outlines.flatMap((o) => line(o.points, o.closed, side ? s.weight * 2 : s.weight)), rule: "nonzero", color: s.color, side });
  for (const h of n.kind === "vector" ? strokeHeads(n, s.startCap, s.endCap, s.weight) : []) {
    const open = local(h.open).flatMap((r) => line(r.map(([x, y]) => ({ x, y })), false, s.weight, { cap: "butt", join: "miter", miter: 10 }));
    areas.push({ rings: [...local(h.filled).map(sameWay), ...open], rule: "nonzero", color: s.color });
  }
  return { fill, areas };
}

function sameWay(ring: Ring): Ring {
  let area = 0;
  ring.forEach(([x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]!; area += x * v - u * y; });
  return area < 0 ? [...ring].reverse() : ring;
}

/** How much of each cell of a `w` x `h` grid the rings cover, 0..1. The grid starts at (ox, oy) with `s` cells per unit. */
export function coverage(rings: readonly Ring[], rule: "nonzero" | "evenodd", ox: number, oy: number, s: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const rows: { x: number; dir: number }[][] = Array.from({ length: h * SUB_ROWS }, () => []);
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % ring.length]!;
      // In sub-rows, sampled in the middle of each.
      const y0 = (ay - oy) * s * SUB_ROWS - 0.5, y1 = (by - oy) * s * SUB_ROWS - 0.5;
      if (y0 === y1) continue;
      const from = Math.max(0, Math.ceil(Math.min(y0, y1))), to = Math.min(rows.length, Math.ceil(Math.max(y0, y1)));
      for (let r = from; r < to; r++) rows[r]!.push({ x: (ax + ((bx - ax) * (r - y0)) / (y1 - y0) - ox) * s, dir: y1 > y0 ? 1 : -1 });
    }
  }
  rows.forEach((cuts, r) => {
    cuts.sort((a, b) => a.x - b.x);
    const base = Math.floor(r / SUB_ROWS) * w;
    let wind = 0;
    for (let i = 0; i + 1 < cuts.length; i++) {
      wind += rule === "evenodd" ? 1 : cuts[i]!.dir;
      if (rule === "evenodd" ? wind % 2 === 0 : wind === 0) continue;
      const a = Math.max(0, cuts[i]!.x), b = Math.min(w, cuts[i + 1]!.x);
      for (let x = Math.floor(a); x < b; x++) out[base + x] += (Math.min(b, x + 1) - Math.max(a, x)) / SUB_ROWS;
    }
  });
  return out;
}

const flat = (f: FillLite) => !f.gradient && !f.image && !f.mesh;
/** The alpha a paint casts a shadow with: a gradient's stops are too fine a point for a blur. */
const alphaOf = (f: FillLite) => (flat(f) ? f.a : 1);

/**
 * The bitmap of an effect of a whole node, placed from the node's corner; null when it cannot be computed. `drop` tints what
 * the node covers, `blur` keeps its colours (flat ones only), `inner` is what its fill, moved by the offset, leaves uncovered.
 */
export function nodeBitmap(n: NodeLite, spec: FxSpec): FxBitmap | null {
  const painted = areasOf(n);
  if (!painted) return null;
  const { fill } = painted;
  const areas = spec.mode === "inner" ? [{ ...fill, color: { r: 0, g: 0, b: 0, a: 1 } }] : painted.areas;
  if (spec.mode === "blur" && !areas.every((a) => flat(a.color))) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of areas) for (const r of a.rings) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!(x1 > x0) || !(y1 > y0)) return null;
  const dx = spec.mode === "blur" ? 0 : spec.dx ?? 0, dy = spec.mode === "blur" ? 0 : spec.dy ?? 0;
  // A drop shadow is the picture itself put elsewhere; an inner one is seen through the shape, so the grid stays on it.
  const inner = spec.mode === "inner";
  const pad = Math.ceil(spec.sigma * 3) + 1 + (inner ? Math.ceil(Math.hypot(dx, dy)) : 0);
  x0 -= pad; y0 -= pad;
  const tw = x1 + pad - x0, th = y1 + pad - y0, long = Math.max(tw, th);
  // Two cells per unit at most; on a large shape, as many as its blur leaves visible.
  const s = Math.min(2, Math.max(COARSE_SIDE / long, Math.min(FINE_SIDE / long, 1.5 / Math.max(spec.sigma, 1e-3))));
  const w = Math.max(1, Math.ceil(tw * s)), h = Math.max(1, Math.ceil(th * s));
  const ox = x0 - (inner ? dx : 0), oy = y0 - (inner ? dy : 0);

  // Premultiplied, each area over those under it.
  const rgb = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  let alpha: Float32Array = new Float32Array(w * h);
  const inside = areas.some((a) => a.side) ? coverage(fill.rings, fill.rule, ox, oy, s, w, h) : null;
  for (const a of areas) {
    const cov = coverage(a.rings, a.rule, ox, oy, s, w, h);
    const c: Rgba = a.color, opacity = alphaOf(a.color);
    for (let k = 0; k < cov.length; k++) {
      const v = Math.min(1, cov[k]!) * opacity * (a.side === "inside" ? inside![k]! : a.side === "outside" ? 1 - inside![k]! : 1);
      if (v === 0) continue;
      alpha[k] = v + alpha[k]! * (1 - v);
      rgb[0]![k] = c.r * v + rgb[0]![k]! * (1 - v); rgb[1]![k] = c.g * v + rgb[1]![k]! * (1 - v); rgb[2]![k] = c.b * v + rgb[2]![k]! * (1 - v);
    }
  }
  alpha = gaussianBlur(alpha, w, h, spec.sigma * s);
  const out = new Uint8ClampedArray(w * h * 4);
  if (spec.mode === "blur") {
    const [r, g, b] = rgb.map((c) => gaussianBlur(c, w, h, spec.sigma * s)) as [Float32Array, Float32Array, Float32Array];
    for (let k = 0; k < alpha.length; k++) {
      const a = alpha[k]!;
      if (a > 1e-4) out.set([(r[k]! / a) * 255, (g[k]! / a) * 255, (b[k]! / a) * 255, a * 255], k * 4);
    }
  } else {
    const c = spec.color;
    for (let k = 0; k < alpha.length; k++) out.set([c.r * 255, c.g * 255, c.b * 255, (inner ? 1 - alpha[k]! : alpha[k]!) * c.a * 255], k * 4);
  }
  return { width: w, height: h, rgba: out, x: x0 + (inner ? 0 : dx), y: y0 + (inner ? 0 : dy), w: w / s, h: h / s };
}
