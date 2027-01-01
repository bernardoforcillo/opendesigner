import { invertTransform, mapBounds, worldBoundsOfNode, worldTransformOf } from "@/canvas/transform";
import { connectorOf, connectorSubpaths } from "@/vector/connector";
import { recordDelta } from "@/store/sceneDelta";
import { taggedOf } from "@/store/tagged";
import { normalizeVector } from "@/store/vectorGeometry";
import type { Bounds } from "@/canvas/geometry";
import { contentWorldBounds } from "@/store/groups";
import { ancestorsOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { META_BOOLEAN } from "@/vector/regions";

// CONNECTORS THAT FOLLOW THEIR SHAPES. A vector node with `connector.from` / `connector.to` meta is
// redrawn between the two nodes wherever they are: like live booleans and variables the result is
// DERIVED (resolveScene) and never written, so a remote move, an agent's setProps or an undo all
// keep the arrow attached. The stored path is only what the connector looked like when it was made.

/**
 * The box a connector is tied to. A group and an instance have none of their own: with their width of 0 the arrow went to
 * the corner they start from. null when there is nothing to reach.
 */
export function endBox(scene: SceneState, n: NodeLite): Bounds | null {
  return n.kind === "group" || n.kind === "instance" ? contentWorldBounds(scene, n) : worldBoundsOfNode(scene, n);
}

/** A piece of combined shapes: where the drawn scene has it is not where it is (see store/booleans.ts). */
const isPiece = (scene: SceneState, n: NodeLite) => !n.visible && ancestorsOf(scene, n.id).some((a) => !!a.meta?.[META_BOOLEAN]);

const derived = new WeakMap<SceneState, SceneState>();

/** `scene` with each connector's path recomputed from its ends; `scene` itself when there are none (or none moved). */
export function deriveConnectors(scene: SceneState): SceneState {
  const hit = derived.get(scene);
  if (hit) return hit;
  let edit: ReturnType<SceneState["nodes"]["edit"]> | null = null;
  const changed: string[] = [];
  const ids = taggedOf(scene).connectors;
  if (ids.size === 0) { derived.set(scene, scene); return scene; }
  for (const id of ids) {
    const n = scene.nodes.get(id);
    const spec = n ? connectorOf(n) : null;
    if (!n || !spec) continue;
    const a = scene.nodes.get(spec.from);
    const b = scene.nodes.get(spec.to);
    // An end that is hidden still says where the arrow goes: left alone, it sprang back to where it was first drawn.
    if (!a || !b || isPiece(scene, a) || isPiece(scene, b)) continue;
    const endA = endBox(scene, a), endB = endBox(scene, b);
    if (!endA || !endB) continue;
    // The ends in the connector's own parent space, where its path lives.
    const into = invertTransform(worldTransformOf(scene, n.parentId));
    const boxA = mapBounds(into, endA);
    const boxB = mapBounds(into, endB);
    const weight = n.strokes[0]?.weight ?? 1;
    const subpaths = connectorSubpaths(boxA, boxB, spec, weight);
    if (subpaths.length === 0) continue;
    const norm = normalizeVector({ x: 0, y: 0 }, subpaths);
    (edit ??= scene.nodes.edit()).set(n.id, {
      ...n, rotation: 0, vector: { subpaths: norm.subpaths },
      x: norm.box.x, y: norm.box.y, width: norm.box.width, height: norm.box.height,
    });
    changed.push(n.id);
  }
  if (!edit) { derived.set(scene, scene); return scene; }
  const out: SceneState = { ...scene, nodes: edit.done() };
  recordDelta(out, scene, changed);
  derived.set(scene, out);
  return out;
}
