import type { Bounds } from "@/canvas/geometry";
import type { LayoutAlignLite } from "@/store/types";

// HOW THINGS ALREADY STAND, read as an auto layout: a row or a column, in which order, how far apart, lined up on
// which side. Turning auto layout on then keeps what was drawn, instead of throwing it all in a row at the corner.

export interface Arrangement {
  direction: "horizontal" | "vertical";
  /** The ids along the direction. */
  order: string[];
  spacing: number;
  crossAlign: LayoutAlignLite;
}

/** Two edges closer than this are the same line to whoever looks. */
const SAME_LINE = 1;

/** The average gap between consecutive boxes, rounded to the pixel and never negative (overlapping = 0). */
function averageGap(sorted: readonly { start: number; end: number }[]): number {
  if (sorted.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < sorted.length; i++) total += sorted[i].start - sorted[i - 1].end;
  return Math.max(0, Math.round(total / (sorted.length - 1)));
}

const spread = (v: readonly number[]) => (v.length === 0 ? 0 : Math.max(...v) - Math.min(...v));

/** `ids` in drawing order (it settles ties); an id without a box counts as a point at the origin. */
export function arrangementOf(ids: readonly string[], boxes: ReadonlyMap<string, Bounds>): Arrangement {
  const box = (id: string): Bounds => boxes.get(id) ?? { x: 0, y: 0, width: 0, height: 0 };
  const horizontal = spread(ids.map((id) => box(id).x + box(id).width / 2)) >= spread(ids.map((id) => box(id).y + box(id).height / 2));
  const span = (id: string, along: boolean) => {
    const b = box(id);
    return along === horizontal ? { start: b.x, end: b.x + b.width } : { start: b.y, end: b.y + b.height };
  };
  const order = ids.map((id, i) => ({ id, i })).sort((a, b) => span(a.id, true).start - span(b.id, true).start || a.i - b.i).map((o) => o.id);
  const cross = ids.map((id) => span(id, false));
  const lined = (v: readonly number[]) => spread(v) <= SAME_LINE;
  const crossAlign: LayoutAlignLite = lined(cross.map((c) => c.start)) ? "start"
    : lined(cross.map((c) => (c.start + c.end) / 2)) ? "center"
    : lined(cross.map((c) => c.end)) ? "end" : "start";
  return { direction: horizontal ? "horizontal" : "vertical", order, spacing: averageGap(order.map((id) => span(id, true))), crossAlign };
}
