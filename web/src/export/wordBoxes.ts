import type { Bounds } from "@/canvas/geometry";
import { fontSizeOf, type MeasureText, type PlacedLine } from "@/renderer/text";
import type { TextStyleLite } from "@/store/types";

// WHERE SOME WORDS OF A TEXT ARE DRAWN. The lines do not say which characters they hold: laying a text out drops the
// spaces it breaks at and adds dots and hyphens. Characters that are not white space stay, in order, so places in a
// text are told here by counting those.

/** How many characters of `s` are not white space. */
export const solid = (s: string): number => s.replace(/\s+/g, "").length;

/** One box a line for the characters from `from` up to `to` (counted by `solid`), in the space the text is placed in. */
export function wordBoxes(lines: readonly PlacedLine[], own: TextStyleLite, from: number, to: number, measure: MeasureText): Bounds[] {
  const out: Bounds[] = [];
  let at = 0;
  for (const line of lines) {
    if (at >= to) break;
    let left = Infinity, right = -Infinity, size = 0;
    for (const seg of line.segments ?? [{ text: line.text, x: line.x, width: line.width, style: own, marker: false, added: false }]) {
      if (seg.marker || seg.added) continue;
      const holds = solid(seg.text), first = Math.max(from - at, 0), last = Math.min(to - at, holds);
      at += holds;
      if (first >= last) continue;
      // Measured like the segment itself, whatever its spacing and scale: as a share of its width.
      const whole = measure(seg.text, seg.style) || 1;
      const x = (upTo: number) => seg.x + (measure(seg.text.slice(0, upTo), seg.style) / whole) * seg.width;
      left = Math.min(left, x(indexOf(seg.text, first)));
      right = Math.max(right, x(indexOf(seg.text, last - 1) + 1));
      size = Math.max(size, fontSizeOf(seg.style));
    }
    if (right > left) out.push({ x: left, y: line.y - size, width: right - left, height: size * 1.3 });
  }
  return out;
}

/** The place in `s` of its character number `n` that is not white space. */
function indexOf(s: string, n: number): number {
  for (let i = 0, seen = 0; i < s.length; i++) if (!/\s/.test(s[i]!) && seen++ === n) return i;
  return s.length;
}
