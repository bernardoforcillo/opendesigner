import { intersectBounds } from "@/canvas/geometry";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { isMaskShape } from "@/renderer/canvasRenderer";
import { applyOp } from "@/store/applyOp";
import { contentWorldBounds } from "@/store/groups";
import { participates } from "@/store/layout";
import { orderKeyBetween } from "@/store/orderKey";
import { childrenOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { groupOps, ungroupOps, type GestureOps } from "@/tools/grouping";
import { makeSetPropsOp } from "@/tools/ops";

// USE AS MASK. A mask clips EVERY sibling above it, also the ones drawn later: left loose on a page, whatever was
// drawn next to it came out invisible. So the mask and what it clips go in a group of their own, as in other tools.

export const MASK_GROUP_NAME = "Mask group";

const isMask = (n: NodeLite | undefined) => !!n?.isMask && isMaskShape(n);

/** The mask of the selection when it is one: the shape itself, or the bottom one of a mask group. */
export function maskIn(scene: SceneState, n: NodeLite | undefined): NodeLite | undefined {
  if (isMask(n)) return n;
  if (n?.kind !== "group") return undefined;
  const bottom = childrenOf(scene, n.id)[0];
  return isMask(bottom) ? bottom : undefined;
}

/**
 * One shape: it masks what lies over it, or, when nothing does, the thing it was drawn on: a circle drawn over a photo
 * used to vanish and leave the photo whole. Several: the lowest shape masks the others. A selected mask, or mask group,
 * is released. null when nothing in the selection can be a mask, or there is nothing for it to cut.
 */
export function toggleMaskOps(scene: SceneState, selection: readonly string[]): GestureOps | null {
  const only = selection.length === 1 ? scene.nodes.get(selection[0]!) : undefined;
  const on = maskIn(scene, only);
  if (only && on) {
    const off = makeSetPropsOp(on.id, { isMask: false }, ["is_mask"]);
    const freed = only.kind === "group" && only.name === MASK_GROUP_NAME ? ungroupOps(scene, [only.id]) : null;
    return { ops: [off, ...(freed?.ops ?? [])], selection: freed?.selection ?? [...selection] };
  }
  if (only) {
    if (!isMaskShape(only)) return null;
    const parent = scene.nodes.get(only.parentId);
    // In a group it is already contained; where an auto layout places it, a group would change the layout.
    if (parent?.autoLayout && participates(only)) {
      return { ops: [makeSetPropsOp(only.id, { isMask: true }, ["is_mask"])], selection: [only.id] };
    }
    const above = over(scene, only);
    const below = above.length === 0 ? under(scene, only) : undefined;
    if (above.length === 0 && !below) return null;
    if (parent?.kind === "group") {
      if (!below) return { ops: [makeSetPropsOp(only.id, { isMask: true }, ["is_mask"])], selection: [only.id] };
      const siblings = childrenOf(scene, only.parentId);
      const before = siblings[siblings.indexOf(below) - 1];
      const orderKey = orderKeyBetween(before?.orderKey ?? null, below.orderKey);
      return { ops: [makeSetPropsOp(only.id, { orderKey, isMask: true }, ["order_key", "is_mask"])], selection: [only.id] };
    }
    if (below) {
      // The lowest SHAPE becomes the mask, and here the one below may be a shape too: the chosen one goes under it first.
      const lowered = makeSetPropsOp(only.id, { orderKey: orderKeyBetween(null, childrenOf(scene, only.parentId)[0]!.orderKey) }, ["order_key"]);
      const made = maskGroupOps(applyOp(scene, lowered), [only.id, below.id]);
      return made && { ops: [lowered, ...made.ops], selection: made.selection };
    }
    return maskGroupOps(scene, [only.id, ...above]);
  }
  return maskGroupOps(scene, selection);
}

/** The siblings above `n` that overlap it. */
function over(scene: SceneState, n: NodeLite): string[] {
  const siblings = childrenOf(scene, n.parentId);
  return siblings.slice(siblings.findIndex((s) => s.id === n.id) + 1).filter((s) => touches(scene, n, s)).map((s) => s.id);
}

/** The nearest visible sibling below `n` that overlaps it. */
function under(scene: SceneState, n: NodeLite): NodeLite | undefined {
  const siblings = childrenOf(scene, n.parentId);
  return siblings.slice(0, siblings.findIndex((s) => s.id === n.id)).reverse().find((s) => s.visible && touches(scene, n, s));
}

function touches(scene: SceneState, a: NodeLite, b: NodeLite): boolean {
  const x = contentWorldBounds(scene, a), y = contentWorldBounds(scene, b);
  return !!x && !!y && intersectBounds(x, y) !== null;
}

function maskGroupOps(scene: SceneState, ids: readonly string[]): GestureOps | null {
  const made = groupOps(scene, ids);
  if (!made) return null;
  const groupId = made.selection[0]!;
  const kids = childrenOf(made.ops.reduce(applyOp, scene), groupId);
  const mask = kids.find(isMaskShape);
  if (!mask) return null;
  // It clips what is above it, so it goes to the bottom.
  const orderKey = mask.id === kids[0]!.id ? mask.orderKey : orderKeyBetween(null, kids[0]!.orderKey);
  const ops: Op[] = [
    ...made.ops,
    makeSetPropsOp(mask.id, { orderKey, isMask: true }, ["order_key", "is_mask"]),
    makeSetPropsOp(groupId, { name: MASK_GROUP_NAME }, ["name"]),
  ];
  return { ops, selection: made.selection };
}
