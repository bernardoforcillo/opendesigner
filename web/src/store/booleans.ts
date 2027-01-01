import type { MultiPolygon } from "polygon-clipping";
import type { Bounds } from "@/canvas/geometry";
import { worldTransformOf } from "@/canvas/transform";
import { booleanOpOf, booleanRegion, regionOf } from "@/vector/regions";
import { recordDelta } from "@/store/sceneDelta";
import { taggedOf } from "@/store/tagged";
import { ancestorsOf, subtreeOf } from "@/store/tree";
import { normalizeVector } from "@/store/vectorGeometry";
import type { NodeLite, SceneState } from "@/store/types";

// LIVE BOOLEAN GROUPS. A group whose meta has `boolean.op` keeps its shapes as children and DRAWS as
// the result of the operation over them, styled by the group's own fills, strokes and effects.
// Nothing is written to the document: like variables, the result is DERIVED (resolveScene) -- the
// canvas, the exports and the prototype draw a scene where the group is a vector node and its
// children are hidden. Editing a child, or moving it, changes the result at once; the tools and the
// layers panel keep working on the real group.

/** The live boolean groups of a scene that are not themselves inside another one. */
export function liveBooleanRoots(scene: SceneState): NodeLite[] {
  const live = taggedOf(scene).booleans;
  if (live.size === 0) return [];
  const inside = (n: NodeLite): boolean => {
    for (let cur = scene.nodes.get(n.parentId), guard = 0; cur && guard < 10000; cur = scene.nodes.get(cur.parentId), guard++) {
      if (live.has(cur.id)) return true;
    }
    return false;
  };
  return [...live].map((id) => scene.nodes.at(id)).filter((n) => !inside(n));
}

/** Whether some of these are pieces of combined shapes: the canvas hides those, and only the document still says where they are. */
export function arePieces(scene: SceneState, ids: readonly string[]): boolean {
  return taggedOf(scene).booleans.size > 0 && ids.some((id) => ancestorsOf(scene, id).some((a) => booleanOpOf(a) !== null));
}

const regions = new WeakMap<SceneState, Map<string, MultiPolygon>>();

/** What a live boolean group draws, in the space its own x and y are written in. */
function drawnRegion(scene: SceneState, g: NodeLite): MultiPolygon {
  let of = regions.get(scene);
  if (!of) regions.set(scene, (of = new Map()));
  let region = of.get(g.id);
  if (!region) of.set(g.id, (region = regionOf(scene, g, worldTransformOf(scene, g.parentId))));
  return region;
}

/** The box of what a live boolean group draws, in the space of its parent; null when nothing is left of it. */
export function booleanBounds(scene: SceneState, g: NodeLite): Bounds | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of drawnRegion(scene, g)) for (const ring of poly) for (const [x, y] of ring) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return x1 < x0 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Whether a live boolean group draws something at a point of its parent's space: not where a shape was taken away. */
export function booleanCovers(scene: SceneState, g: NodeLite, px: number, py: number): boolean {
  return drawnRegion(scene, g).some((poly) => {
    let inside = false;
    for (const ring of poly) for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
      const [xa, ya] = ring[a]!, [xb, yb] = ring[b]!;
      if (ya > py !== yb > py && px < ((xb - xa) * (py - ya)) / (yb - ya) + xa) inside = !inside;
    }
    return inside;
  });
}

const derived = new WeakMap<SceneState, SceneState>();

/** `scene` with every live boolean group turned into a vector and its children hidden; `scene` itself when there are none. */
export function deriveBooleans(scene: SceneState): SceneState {
  const hit = derived.get(scene);
  if (hit) return hit;
  const roots = liveBooleanRoots(scene);
  if (roots.length === 0) { derived.set(scene, scene); return scene; }
  let edit = scene.nodes.edit();
  const changed: string[] = [];
  for (const g of roots) {
    for (const d of subtreeOf(scene, g.id)) {
      if (d.id === g.id) continue;
      edit.set(d.id, { ...d, visible: false });
      changed.push(d.id);
    }
    const region = drawnRegion(scene, g);
    const subpaths = booleanRegion("union", [region]);
    const base: NodeLite = { ...g, kind: "vector", rotation: 0 };
    if (subpaths.length === 0) {
      edit.set(g.id, { ...base, vector: { subpaths: [] }, width: 0, height: 0, visible: false });
    } else {
      const norm = normalizeVector({ x: 0, y: 0 }, subpaths);
      edit.set(g.id, { ...base, vector: { subpaths: norm.subpaths }, x: norm.box.x, y: norm.box.y, width: norm.box.width, height: norm.box.height });
    }
    changed.push(g.id);
  }
  const out: SceneState = { ...scene, nodes: edit.done() };
  recordDelta(out, scene, changed);
  derived.set(scene, out);
  return out;
}
