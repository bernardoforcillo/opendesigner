import { applyTransform, invertTransform, worldTransformOf } from "@/canvas/transform";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Bounds } from "@/canvas/geometry";
import { applyOp } from "@/store/applyOp";
import { contentWorldBounds } from "@/store/groups";
import { hasLayout, participates } from "@/store/layout";
import type { SceneState } from "@/store/types";
import { makeReparentOp, makeSetPropsOp } from "@/tools/ops";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * Puts layer `id` in `parentId` where it is seen now. A layer's x and y count from its container: with the container
 * alone changed, a layer moved in the list jumped across the canvas, often out of the frame that was to hold it. Its
 * turn counts from the container's too. In an auto layout the place is the layout's to give.
 *
 * Put in a frame that is elsewhere it would be out of it, cut away: it takes the place it had in its own frame, or
 * the middle when that is no place in this one.
 */
export function reparentInPlaceOps(scene: SceneState, id: string, parentId: string, orderKey: string): Op[] {
  const ops = [makeReparentOp(id, parentId, orderKey)];
  const n = scene.nodes.get(id);
  if (!n || (hasLayout(scene.nodes.get(parentId)) && participates(n))) return ops;
  const from = worldTransformOf(scene, n.parentId), to = worldTransformOf(scene, parentId);
  // By the middle, which is what a layer turns around.
  const c = applyTransform(from, n.x + n.width / 2, n.y + n.height / 2);
  const at = applyTransform(invertTransform(to), c.x, c.y);
  const x = at.x - n.width / 2, y = at.y - n.height / 2;
  if (!near(x, n.x) || !near(y, n.y)) ops.push(makeSetPropsOp(id, { x, y }, ["x", "y"]));
  const turn = ((Math.atan2(from.b, from.a) - Math.atan2(to.b, to.a)) * 180) / Math.PI;
  if (!near(turn, 0)) ops.push(makeSetPropsOp(id, { rotation: n.rotation + turn }, ["rotation"]));
  const frame = scene.nodes.get(parentId);
  if (frame?.kind !== "frame") return ops;
  const shownIn = (s: SceneState) => {
    // Seen from the frame, as if it stood on the page: how it is turned does not matter.
    const alone = { ...s, nodes: s.nodes.set(parentId, { ...frame, parentId: "", x: 0, y: 0, rotation: 0, clipsContent: false }) };
    return contentWorldBounds(alone, alone.nodes.at(id));
  };
  const seen = (b: Bounds | null) => !b || (b.x < frame.width && b.y < frame.height && b.x + b.width > 0 && b.y + b.height > 0);
  if (seen(shownIn(ops.reduce(applyOp, scene)))) return ops;
  const plain = applyOp(scene, ops[0]!), b = shownIn(plain);
  if (!b || (scene.nodes.get(n.parentId)?.kind === "frame" && seen(b))) return ops.slice(0, 1);
  const middle = { x: n.x + Math.round((frame.width - b.width) / 2 - b.x), y: n.y + Math.round((frame.height - b.height) / 2 - b.y) };
  return [ops[0]!, makeSetPropsOp(id, middle, ["x", "y"])];
}
