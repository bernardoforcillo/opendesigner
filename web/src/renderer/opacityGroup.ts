import { strokeOutsetOfNode } from "@/canvas/geometry";
import { effectsOutset } from "@/renderer/sceneIndex";
import type { NodeLite } from "@/store/types";

// THE OPACITY OF A NODE IS OF THE WHOLE NODE: at 50% a box with a border shows what is behind both, and not its own fill
// through its own border, nor its own shadow through itself. Painting each part at the node's opacity gives that only when one part is drawn; with
// a fill under a stroke, or over a shadow, the two showed through each other, unlike the SVG and the exported code, where opacity
// belongs to the element. Those nodes are drawn opaque on a layer, and the layer is faded.

/** True when `n` draws a stroke over a fill (or a head over its line), or itself over its shadow, at an opacity that would show one through the other. */
export function fadesAsOne(n: NodeLite): boolean {
  if (!(n.opacity > 0 && n.opacity < 1)) return false;
  if (n.kind === "group" || n.kind === "instance") return false;
  const strokes = n.kind === "image" ? [] : n.strokes.filter((s) => s.weight > 0);
  const shadow = n.effects?.some((e) => e.kind === "dropShadow") ?? false;
  if (strokes.length === 0 && !shadow) return false;
  const under = shadow || n.fills.length > 0 || (n.kind !== "frame" && n.kind !== "vector") || strokes.length > 1
    || strokes.some((s) => s.startCap || s.endCap);
  // What blurs its own background has to see it: on a layer there is nothing behind it.
  return under && !n.effects?.some((e) => e.kind === "backgroundBlur" || e.kind === "glass" || (e.kind === "progressiveBlur" && e.background));
}

/** How far outside its box the layer of `n` has to reach. The point of a sharp corner goes up to ten times the overhang of its stroke (the miter limit), and a head on a line less. */
export function reachOf(n: NodeLite): number {
  const pointed = n.kind === "vector" || n.kind === "star" || n.kind === "polygon";
  return effectsOutset(n) + strokeOutsetOfNode(n) * (pointed ? 10 : 1) + 1;
}

const solids = new WeakMap<NodeLite, NodeLite>();

/** `n` as it is drawn on its layer: opaque, and blended with nothing (the layer is). One copy per node, since the caches of the renderers go by node. */
export function solidOf(n: NodeLite): NodeLite {
  let s = solids.get(n);
  if (!s) {
    s = { ...n, opacity: 1, blendMode: undefined };
    solids.set(n, s);
  }
  return s;
}
