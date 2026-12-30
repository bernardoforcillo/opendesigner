import { create } from "@bufbuild/protobuf";
import { NodeSchema, OpSchema, type Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { uuid } from "@/shared/uuid";
import { applyOp } from "@/store/applyOp";
import { effectiveComponentId } from "@/store/components";
import type { SceneState } from "@/store/types";

// THE COPIES OF A COMPONENT FOLLOW ITS SIZE. An instance is drawn as large as its component, but the size written
// on it stayed the one of the day it was placed: a column kept the old room for a button that had grown, and the
// next element ended up under it. When a gesture resizes a component, its copies are resized in the same gesture.

/** Copies inside another component may resize that one too: a few rounds settle it. */
const MAX_ROUNDS = 5;

/** `ops`, plus the sizes of the instances whose component they resize. The same array when there is none. */
export function withCopySizes(base: SceneState, ops: Op[]): Op[] {
  if (Object.keys(base.components).length === 0) return ops;
  const instances = [...base.nodes.values()].filter((n) => n.instance);
  if (instances.length === 0) return ops;
  const out = [...ops];
  let before = base;
  let after = ops.reduce(applyOp, base);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const resized = new Map<string, { width: number; height: number }>();
    for (const [id, c] of Object.entries(after.components)) {
      const was = before.nodes.at(c.rootNodeId), is = after.nodes.at(c.rootNodeId);
      if (was && is && (was.width !== is.width || was.height !== is.height)) resized.set(id, { width: is.width, height: is.height });
    }
    if (resized.size === 0) break;
    before = after;
    for (const { id } of instances) {
      const n = after.nodes.at(id);
      const size = n?.instance ? resized.get(effectiveComponentId(after, n.instance)) : undefined;
      if (!n || !size) continue;
      // An axis that fills its container belongs to the container.
      const paths = (["width", "height"] as const).filter((k) => n[k] !== size[k] && n[k === "width" ? "layoutSizingX" : "layoutSizingY"] !== "fill");
      if (paths.length === 0) continue;
      const op = create(OpSchema, { opId: uuid(), docId: base.id, kind: { case: "setProps", value: { id, patch: create(NodeSchema, size), mask: { paths } } } });
      out.push(op);
      after = applyOp(after, op);
    }
  }
  return out.length === ops.length ? ops : out;
}
