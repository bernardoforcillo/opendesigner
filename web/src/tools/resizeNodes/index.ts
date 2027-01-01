import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Bounds } from "@/canvas/geometry";
import { invertTransform, mapBounds, worldBoundsOfNode, worldTransformOf, type Transform } from "@/canvas/transform";
import { selectionFrame } from "@/renderer/overlayRenderer";
import { applyFrameResizeToNode, resizeFrame, type FrameResize } from "@/selection/handles";
import { transformTargetsOf } from "@/store/groups";
import { topmostOf } from "@/store/tree";
import type { SceneState, SubPathLite } from "@/store/types";
import { resizeVector } from "@/store/vectorGeometry";
import { makeSetPropsOp, makeSetVectorPathOp } from "@/tools/ops";
import { cellOf } from "@/tools/tableOps";

// RESIZING SEVERAL NODES AS ONE, as the handles do and as the W and H of a group do: one computation, so a typed
// number and a dragged corner cannot give two different drawings.

/** A node as it was when the resize started: its box in the WORLD, its angle, and the way back to its parent's space. */
export interface ResizeStart {
  bounds: Bounds;
  rotation: number;
  toLocal: Transform;
  /** The drawing of a vector node, whose anchors are lengths and have to grow with the box. */
  subpaths?: SubPathLite[];
}

/**
 * What a resize of `ids` rewrites: one entry per TOPMOST node with GROUPS EXPANDED into their children -- a group
 * has no box of its own, resizing it is resizing its content, and a descendant selected with its container would be
 * transformed twice. A table's cells are left out: the table places them.
 */
export function resizeStartOf(scene: SceneState, ids: readonly string[]): Record<string, ResizeStart> {
  const start: Record<string, ResizeStart> = {};
  for (const id of transformTargetsOf(scene, topmostOf(scene, ids))) {
    const n = scene.nodes.at(id);
    if (!n || cellOf(scene, id) !== null) continue;
    start[id] = {
      bounds: worldBoundsOfNode(scene, n),
      rotation: n.rotation,
      toLocal: invertTransform(worldTransformOf(scene, n.parentId)),
      subpaths: n.kind === "vector" ? n.vector?.subpaths : undefined,
    };
  }
  return start;
}

/** The ops that bring every node of `starts` where the resize `r` puts it. */
export function resizedOps(starts: Readonly<Record<string, ResizeStart>>, r: FrameResize): Op[] {
  const ops: Op[] = [];
  for (const [id, start] of Object.entries(starts)) {
    const next = applyFrameResizeToNode(start.bounds, start.rotation, r);
    // The computation happens in the WORLD (where the frame is), then the box goes back into the
    // PARENT space before ending up in an op (T1 nesting): in the model
    // x/y/width/height are relative to the parent, and writing a world box there
    // would shift a nested node by its container's offset. For a node
    // child of a page toLocal is the identity and localBounds === next.bounds.
    const localBounds = mapBounds(start.toLocal, next.bounds);
    // The angle enters the mask ONLY when it really changes (a node aligned
    // with the frame -- the normal case -- sends exactly the op as before). It changes
    // when a non-uniform scale or a flip turns the node's
    // axes: without sending it, the node would be seen with the new shape and the old
    // angle, i.e. outside the box.
    ops.push(
      next.rotation === start.rotation
        ? makeSetPropsOp(id, localBounds, ["x", "y", "width", "height"])
        : makeSetPropsOp(id, { ...localBounds, rotation: next.rotation }, ["x", "y", "width", "height", "rotation"]),
    );
    // A VECTOR node carries its geometry inside the SAME gesture: the
    // anchors are lengths in local coordinates, not fractions of the box,
    // so without this second op the box would grow and the ink
    // would stay its size -- violating the proto invariant (after a
    // SetVectorPath the geometry's local bbox is (0,0)-(width,height)). The
    // scale comes from the group transformation (r.transform), the same that
    // just mapped the box; in preview the two coalescing keys
    // (`s|id|...` and `v|id`, see store.ts::previewKey) do not crush each
    // other, and it is a single undo entry.
    if (!start.subpaths) continue;
    // resizeVector measures the anchors against the box in the node's LOCAL space.
    const localStart = mapBounds(start.toLocal, start.bounds);
    ops.push(makeSetVectorPathOp(id, resizeVector(
      start.subpaths,
      localStart,
      { signed: r.transform.signedW, start: r.transform.startW },
      { signed: r.transform.signedH, start: r.transform.startH },
    )));
  }
  return ops;
}

/** A GROUP brought to a width or a height, as with its right or bottom handle: the left and top edges stay. */
export function groupSizeOps(scene: SceneState, groupId: string, axis: "width" | "height", value: number): Op[] {
  const frame = selectionFrame(scene, [groupId]);
  // Empty, or a straight line on that side: nothing to stretch.
  if (!frame || frame.bounds[axis] === 0 || frame.bounds[axis] === value) return [];
  const d = value - frame.bounds[axis];
  return resizedOps(resizeStartOf(scene, [groupId]), axis === "width" ? resizeFrame(frame, "e", d, 0) : resizeFrame(frame, "s", 0, d));
}
