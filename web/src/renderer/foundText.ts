import { create } from "zustand";
import { worldToScreen, type Camera } from "@/canvas/camera";
import { applyTransform, centerOf, rotateAround, worldTransformOf } from "@/canvas/transform";
import type { Bounds } from "@/canvas/geometry";
import { fontSizeOf, hscaleOf, piecesOfLine, piecesOfSegment, placeTextLines, trackedMeasureFor, type PlacedPiece } from "@/renderer/text";
import { themeColors, withAlpha } from "@/renderer/themeColors";
import { directionOf } from "@/renderer/textIntl";
import type { Match } from "@/store/findReplace";
import { resolveScene } from "@/store/variables";
import { frameEndsOf } from "@/store/storyPages";
import { derivedMeasureFor } from "@/store/threads";
import type { NodeLite, SceneState, TextStyleLite } from "@/store/types";

// THE WORDS "FIND AND CHANGE" STOPS AT, marked on the page. Selecting their frame is not enough: in a book the frame is
// the page, and which of its twenty "the" was meant could not be told.

const devicePixelRatioOf = () => (typeof devicePixelRatio === "number" ? devicePixelRatio : 1);

interface Point { x: number; y: number }
/** The four corners of a marked piece, in world coordinates. */
export type Quad = [Point, Point, Point, Point];

export const useFoundText = create<{ pageId: string; quads: Quad[] }>(() => ({ pageId: "", quads: [] }));

/** The characters that are not white space: those are the text's, in order, whatever the layout did to the spaces. */
const solid = (s: string) => s.replace(/\s+/g, "");

/** Where the characters `from`..`to` (counted without white space) of a drawn text are, one box per line. */
function boxesIn(n: NodeLite, from: number, to: number): { boxes: Bounds[]; text: string } {
  const measureFor = derivedMeasureFor();
  const tracked = trackedMeasureFor(measureFor);
  const style = n.text!.style;
  const boxes: Bounds[] = [];
  let at = 0, text = "";
  for (const line of placeTextLines(measureFor(style), n, measureFor)) {
    const pieces: { p: PlacedPiece; style: TextStyleLite; angle?: number }[] = line.segments
      ? line.segments.filter((s) => !s.marker && !s.added && !s.inline).flatMap((s) => piecesOfSegment(s, line.y).map((p) => ({ p, style: s.style, angle: s.angle })))
      : piecesOfLine(line).filter((p) => !p.marker).map((p) => ({ p, style }));
    let box: Bounds | null = null;
    for (const { p, style: st, angle } of pieces) {
      let a = -1, b = -1;
      for (let i = 0; i < p.text.length; i++) {
        if (/\s/.test(p.text[i]!)) continue;
        if (at >= from && at < to) { if (a < 0) a = i; b = i + 1; text += p.text[i]; }
        at++;
      }
      if (a < 0) continue;
      const wide = (s: string) => tracked(st)(s) * p.scale * hscaleOf(st);
      let x0 = p.x + wide(p.text.slice(0, a)), x1 = p.x + wide(p.text.slice(0, b));
      if (directionOf(p.text, st) === "rtl") { const all = 2 * p.x + wide(p.text); [x0, x1] = [all - x1, all - x0]; }
      const size = fontSizeOf(st) * p.scale;
      let y0 = p.y - size * 0.95, y1 = p.y + size * 0.25;
      if (angle) { // along a path: the letter leans
        const r = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => rotateAround({ x: x!, y: y! }, p, (angle * 180) / Math.PI));
        x0 = Math.min(...r.map((c) => c.x)); x1 = Math.max(...r.map((c) => c.x)); y0 = Math.min(...r.map((c) => c.y)); y1 = Math.max(...r.map((c) => c.y));
      }
      if (box) { x0 = Math.min(x0, box.x); x1 = Math.max(x1, box.x + box.width); }
      const top: number = box ? Math.min(y0, box.y) : y0, bottom: number = box ? Math.max(y1, box.y + box.height) : y1;
      box = { x: x0, y: top, width: x1 - x0, height: bottom - top };
    }
    if (box) boxes.push(box);
  }
  return { boxes, text };
}

/** Where a match is on its page. [] when it cannot be told for sure: a mark on other words would be worse than none. */
export function foundQuads(scene: SceneState, m: Match): Quad[] {
  const head = scene.nodes.get(m.nodeId);
  if (!head?.text) return [];
  const drawn = resolveScene(scene);
  const content = head.text.content;
  const ends = frameEndsOf(scene, drawn, head.id, content);
  const quads: Quad[] = [];
  let start = 0;
  for (const f of ends.length > 0 ? ends : [{ id: head.id, end: content.length }]) {
    const a = Math.max(m.start, start), b = Math.min(m.end, f.end);
    const n = drawn.nodes.get(f.id);
    if (a < b && n?.text) {
      const before = solid(content.slice(start, a)).length, wanted = solid(content.slice(a, b));
      const { boxes, text } = boxesIn(n, before, before + wanted.length);
      if (text.toLowerCase() === wanted.toLowerCase()) {
        const t = worldTransformOf(drawn, n.parentId), c = centerOf(n);
        const place = (x: number, y: number) => { const p = rotateAround({ x, y }, c, n.rotation); return applyTransform(t, p.x, p.y); };
        for (const r of boxes) quads.push([place(r.x, r.y), place(r.x + r.width, r.y), place(r.x + r.width, r.y + r.height), place(r.x, r.y + r.height)]);
      }
    }
    start = f.end;
  }
  return quads;
}

/** The box around the marked pieces, in world coordinates. */
export function quadsBounds(quads: readonly Quad[]): Bounds | null {
  if (quads.length === 0) return null;
  const xs = quads.flat().map((p) => p.x), ys = quads.flat().map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function drawFoundText(ctx: CanvasRenderingContext2D, cam: Camera, quads: readonly Quad[]): void {
  const dpr = devicePixelRatioOf();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { accent } = themeColors();
  ctx.fillStyle = withAlpha(accent, 0.25);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  for (const q of quads) {
    ctx.beginPath();
    q.forEach((w, i) => { const p = worldToScreen(cam, w.x, w.y); if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
