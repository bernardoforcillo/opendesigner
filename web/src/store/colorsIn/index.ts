import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { rgbToHex, type RgbLite } from "@/shared/components/molecules/ColorField";
import { subtreeOf } from "@/store/tree";
import { toPbFills, toPbStrokes, type FillLite, type NodeLite, type SceneState } from "@/store/types";
import { makeSetPropsOp } from "@/tools/ops";

// THE COLOURS OF SEVERAL LAYERS AT ONCE: which plain colours the fills and the strokes of `ids`, and of all that is in
// them, are painted with, and one of them changed everywhere. What a variable or a shared style decides is left out: it
// has its own place to be changed in, and its layers would not show the change.

export interface UsedColor { hex: string; color: RgbLite; layers: number }

const plain = (p: FillLite) => p.a > 0 && !p.gradient && !p.image && !p.mesh;

/** `n` with every plain colour given to `change`, which answers with the new one or null; null when none changed. */
function repaint(scene: SceneState, n: NodeLite, change: (c: FillLite) => RgbLite | null): { fills?: FillLite[]; strokes?: NodeLite["strokes"] } | null {
  let fills: FillLite[] | undefined, strokes: NodeLite["strokes"] | undefined;
  const own = (key: string) => !(n.bindings?.[key] && scene.variables[n.bindings[key]!]);
  if (!(n.fillStyleId && scene.paintStyles[n.fillStyleId])) n.fills.forEach((p, i) => {
    const next = plain(p) && own(`fills.${i}`) ? change(p) : null;
    if (next) (fills ??= [...n.fills])[i] = { ...p, ...next };
  });
  if (!(n.strokeStyleId && scene.paintStyles[n.strokeStyleId])) n.strokes.forEach((s, i) => {
    const next = s.weight > 0 && plain(s.color) && own(`strokes.${i}`) ? change(s.color) : null;
    if (next) (strokes ??= [...n.strokes])[i] = { ...s, color: { ...s.color, ...next } };
  });
  return fills || strokes ? { ...(fills ? { fills } : {}), ...(strokes ? { strokes } : {}) } : null;
}

/** Several layers, or one that stands on its page (a screen): more than one thing with a look of its own. */
export const spansLayers = (scene: SceneState, ids: readonly string[]): boolean =>
  ids.length > 1 || scene.pages.some((p) => p.id === scene.nodes.at(ids[0] ?? "")?.parentId);

/** `ids` and all that is in them, each once. */
export function layersIn(scene: SceneState, ids: readonly string[]): NodeLite[] {
  const all = new Map<string, NodeLite>();
  for (const id of ids) if (!all.has(id)) for (const n of subtreeOf(scene, id)) all.set(n.id, n);
  return [...all.values()];
}

/** The colours, the one on most layers first. */
export function colorsIn(scene: SceneState, ids: readonly string[]): UsedColor[] {
  const used = new Map<string, UsedColor>();
  for (const n of layersIn(scene, ids)) {
    const seen = new Set<string>();
    repaint(scene, n, (c) => {
      const hex = rgbToHex(c);
      if (!seen.has(hex)) { seen.add(hex); used.set(hex, { hex, color: used.get(hex)?.color ?? c, layers: (used.get(hex)?.layers ?? 0) + 1 }); }
      return null;
    });
  }
  return [...used.values()].sort((a, b) => b.layers - a.layers);
}

/** `hex` becomes `to` wherever it is used in `ids`; each paint keeps its own opacity. */
export function recolorOps(scene: SceneState, ids: readonly string[], hex: string, to: RgbLite): Op[] {
  const rgb = { r: to.r, g: to.g, b: to.b };
  return layersIn(scene, ids).flatMap((n) => {
    const next = repaint(scene, n, (c) => (rgbToHex(c) === hex ? rgb : null));
    return next ? [makeSetPropsOp(n.id, {
      ...(next.fills ? { fills: toPbFills(next.fills) } : {}), ...(next.strokes ? { strokes: toPbStrokes(next.strokes) } : {}),
    }, [...(next.fills ? ["fills" as const] : []), ...(next.strokes ? ["strokes" as const] : [])])] : [];
  });
}
