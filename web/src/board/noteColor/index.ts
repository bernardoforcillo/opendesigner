import { STICKY_COLORS } from "@/board/board";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { noteBoxes } from "@/store/stickyNote";
import { toPbFills, toPbStrokes, type FillLite, type SceneState } from "@/store/types";
import { makeSetPropsOp } from "@/tools/ops";

// THE SIX COLOURS OF A NOTE, on notes that are there already. The values are the server's (internal/board/board.go), which
// draws a new one: the paper, and an edge of the same colour a little darker.

export type NoteColorName = (typeof STICKY_COLORS)[number];
const RGB: Record<NoteColorName, readonly [number, number, number]> = {
  yellow: [1, 0.92, 0.45], pink: [1, 0.74, 0.82], green: [0.7, 0.93, 0.65], blue: [0.66, 0.84, 1], orange: [1, 0.78, 0.5], purple: [0.82, 0.74, 1],
};
const EDGE = 0.85;
const paint = (name: NoteColorName, k = 1): FillLite => { const [r, g, b] = RGB[name]; return { r: r * k, g: g * k, b: b * k, a: 1 }; };
export const noteCss = (name: NoteColorName): string => `rgb(${RGB[name].map((c) => Math.round(c * 255)).join(" ")})`;

// The colour picked last is the one the next note is made in, until the page is closed: a person sorting ideas by colour
// writes several of the same.
let last: NoteColorName = "yellow";
export const nextNoteColor = (): NoteColorName => last;
export const pickedNoteColor = (name: NoteColorName): void => { last = name; };

/** The colour all the selected notes have; null when it is not one of the six, or not one. */
export function noteColorOf(scene: SceneState, ids: readonly string[]): NoteColorName | null {
  const fills = (noteBoxes(scene, ids) ?? []).map((n) => n.fills[0]);
  const near = (f: FillLite | undefined, name: NoteColorName) => !!f && !f.gradient && !f.image && [f.r, f.g, f.b].every((c, i) => Math.abs(c - RGB[name][i]!) < 0.01);
  return STICKY_COLORS.find((name) => fills.length > 0 && fills.every((f) => near(f, name))) ?? null;
}

/** Gives the selected notes the colour `name`, edge included. */
export function noteColorOps(scene: SceneState, ids: readonly string[], name: NoteColorName): Op[] {
  return (noteBoxes(scene, ids) ?? []).map((n) => makeSetPropsOp(n.id, {
    fills: toPbFills([paint(name)]), strokes: toPbStrokes(n.strokes.map((s) => ({ ...s, color: paint(name, EDGE) }))),
  }, ["fills", "strokes"]));
}
