import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { currentT } from "@/i18n";
import { applyOp } from "@/store/applyOp";
import { effectiveComponentId } from "@/store/components";
import { useScene } from "@/store/store";
import { subtreeOf } from "@/store/tree";
import type { SceneState } from "@/store/types";
import { detachInstanceOps } from "@/tools/instanceActions";

// DELETING A MAIN COMPONENT KEEPS ITS COPIES. An instance draws the component it points to, so with the component
// gone every copy vanished from the canvas, on every page, leaving layers that show nothing. The copies are
// turned into ordinary layers first, in the same gesture: they look as they did and one undo brings all back.

/** A detached copy may hold instances of another component that is going too: a few rounds settle it. */
const MAX_ROUNDS = 10;

/** The ops, to send BEFORE deleting `ids` (nodes, with their subtrees), that keep the copies left outside them. */
export function keepCopiesOps(scene: SceneState, ids: readonly string[]): { ops: Op[]; copies: number } {
  const gone = new Set(ids.flatMap((id) => subtreeOf(scene, id).map((n) => n.id)));
  const ops: Op[] = [];
  let copies = 0;
  if (!Object.values(scene.components).some((c) => gone.has(c.rootNodeId))) return { ops, copies };
  let state = scene;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const orphans = [...state.nodes.values()].filter((n) => {
      if (!n.instance || gone.has(n.id)) return false;
      const root = state.components[effectiveComponentId(state, n.instance)]?.rootNodeId;
      return root !== undefined && gone.has(root);
    });
    if (orphans.length === 0) break;
    const step = detachInstanceOps(state, orphans.map((n) => n.id));
    if (round === 0) copies = orphans.length;
    ops.push(...step);
    state = step.reduce(applyOp, state);
  }
  return { ops, copies };
}

/** Says what happened to the copies, for whoever does not have them in view. */
export function noteKeptCopies(copies: number): void {
  if (copies > 0) useScene.setState({ notice: currentT().tn("The component is gone. Its {n} copies are now ordinary layers.", copies) });
}

/** How many copies deleting `ids` turns into ordinary layers. */
export const copiesKept = (scene: SceneState, ids: readonly string[]): number => keepCopiesOps(scene, ids).copies;
