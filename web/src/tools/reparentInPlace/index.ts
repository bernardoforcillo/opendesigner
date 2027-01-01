import { applyTransform, invertTransform, worldTransformOf } from "@/canvas/transform";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { unionBounds, type Bounds } from "@/canvas/geometry";
import { applyOp } from "@/store/applyOp";
import { contentWorldBounds } from "@/store/groups";
import { hasLayout, participates } from "@/store/layout";
import type { SceneState } from "@/store/types";
import { makeReparentOp, makeSetPropsOp } from "@/tools/ops";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * Puts layers in `parentId` where they are seen now. A layer's x and y count from its container: with the container
 * alone changed, a layer moved in the list jumped across the canvas, often out of the frame that was to hold it. Its
 * turn counts from the container's too. In an auto layout the place is the layout's to give.
 *
 * Put in a frame that is elsewhere they would be out of it, cut away: they take the places they had in their own
 * frame, or the middle when those are no places in this one. All by the same rule, so that the distances between them
 * stay: each one put in the middle for itself, a title and its text came out one over the other.
 */
export function reparentInPlaceOps(scene: SceneState, moves: readonly { id: string; orderKey: string }[], parentId: string): Op[] {
  const only = moves.map((m) => makeReparentOp(m.id, parentId, m.orderKey));
  const frame = scene.nodes.get(parentId);
  const nodes = moves.flatMap((m) => scene.nodes.get(m.id) ?? []).filter((n) => !(hasLayout(frame) && participates(n)));
  const to = worldTransformOf(scene, parentId);
  const places = nodes.map((n) => {
    const from = worldTransformOf(scene, n.parentId);
    // By the middle, which is what a layer turns around.
    const c = applyTransform(from, n.x + n.width / 2, n.y + n.height / 2);
    const at = applyTransform(invertTransform(to), c.x, c.y);
    return { n, x: at.x - n.width / 2, y: at.y - n.height / 2, turn: ((Math.atan2(from.b, from.a) - Math.atan2(to.b, to.a)) * 180) / Math.PI };
  });
  const placed = (dx: number, dy: number) => places.flatMap(({ n, x, y, turn }) => [
    ...(near(x + dx, n.x) && near(y + dy, n.y) ? [] : [makeSetPropsOp(n.id, { x: x + dx, y: y + dy }, ["x", "y"])]),
    ...(near(turn, 0) ? [] : [makeSetPropsOp(n.id, { rotation: n.rotation + turn }, ["rotation"])]),
  ]);
  const here = [...only, ...placed(0, 0)];
  if (frame?.kind !== "frame") return here;

  /** What is seen of them from the frame, as if it stood on the page: how it is turned does not matter. */
  const boxes = (ops: Op[]) => {
    const s = ops.reduce(applyOp, scene);
    const alone = { ...s, nodes: s.nodes.set(parentId, { ...frame, parentId: "", x: 0, y: 0, rotation: 0, clipsContent: false }) };
    return nodes.flatMap((n) => contentWorldBounds(alone, alone.nodes.at(n.id)) ?? []);
  };
  const inside = (list: Bounds[]) => list.every((b) => b.x < frame.width && b.y < frame.height && b.x + b.width > 0 && b.y + b.height > 0);
  const seen = boxes(here);
  if (inside(seen)) return here;
  const home = nodes[0]?.parentId ?? "";
  if (scene.nodes.get(home)?.kind === "frame" && nodes.every((n) => n.parentId === home) && inside(boxes(only))) return only;
  const all = unionBounds(seen)!;
  const middle = [...only, ...placed(Math.round((frame.width - all.width) / 2) - all.x, Math.round((frame.height - all.height) / 2) - all.y)];
  // Too far apart for this frame: kept together some would be out of it, so each finds its own place.
  return moves.length === 1 || inside(boxes(middle)) ? middle : moves.flatMap((m) => reparentInPlaceOps(scene, [m], parentId));
}
