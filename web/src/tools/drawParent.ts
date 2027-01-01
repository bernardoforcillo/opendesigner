import { worldToLocal } from "@/canvas/transform";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { orderKeyBetween } from "@/store/orderKey";
import type { NodeLite, SceneState } from "@/store/types";
import { makeReparentOp, makeSetPropsOp } from "@/tools/ops";

// WHERE A NEW SHAPE IS BORN. Something drawn on top of a screen belongs to that screen: it moves with it, and
// it is in its prototype and in its code. Before this, every new node was a child of the page, so a title
// typed over a screen only LOOKED like part of it and was missing as soon as the screen was presented.
//
// The rule is the one of design tools: the pointer went down inside a frame, and the middle of what was drawn
// is inside it too. Starting on a screen and dragging mostly out of it is a new object beside the screen.
// Only the frames standing directly on the page are candidates (the screens), and only unrotated ones: for
// those the local position is a subtraction, and there is no doubt about what "inside" means.

export interface DrawTarget {
  parentId: string;
  /** The top-left corner in the coordinates of that parent. */
  x: number;
  y: number;
  /** When the parent is a screen: how far its right edge is from `x`, for what should not stick out of it. */
  room?: number;
}

function inside(n: NodeLite, x: number, y: number): boolean {
  return x >= n.x && x <= n.x + n.width && y >= n.y && y <= n.y + n.height;
}

/** A frame standing directly on a page, upright and usable: what a drawing or a drop can land in. */
export function isLanding(scene: SceneState, n: NodeLite | undefined): n is NodeLite {
  return !!n && n.kind === "frame" && n.visible && !n.locked && (n.rotation ?? 0) === 0 && scene.pages.some((p) => p.id === n.parentId);
}

export function drawTarget(
  scene: SceneState | null, pageId: string,
  anchor: { x: number; y: number }, box: { x: number; y: number; width: number; height: number },
  // A click, not a drag: the object gets a default size the user did not choose, so only where the click
  // fell counts. (A text clicked near the right edge of a screen has its middle outside of it.)
  clicked = false,
): DrawTarget {
  const onPage: DrawTarget = { parentId: pageId, x: box.x, y: box.y };
  if (!scene) return onPage;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  let best: NodeLite | null = null;
  for (const n of scene.nodes.values()) {
    if (n.kind !== "frame" || n.parentId !== pageId || !n.visible || n.locked || (n.rotation ?? 0) !== 0) continue;
    if (!inside(n, anchor.x, anchor.y) || (!clicked && !inside(n, cx, cy))) continue;
    // Two overlapping screens: the one drawn on top.
    if (!best || n.orderKey > best.orderKey) best = n;
  }
  if (!best) return onPage;
  const p = worldToLocal(scene, best.id, box.x, box.y);
  return { parentId: best.id, x: p.x, y: p.y, room: best.width - p.x };
}

/**
 * MOVING IN AND OUT OF A SCREEN. The ops to add at the end of a drag so that what was dropped on a screen
 * becomes its child, and what was dragged off its screen goes back to the page: the same rule as drawing,
 * judged on the middle of the object. Without it a rectangle drawn beside a screen and then dragged onto it
 * only looks like part of the screen.
 *
 * `moved` holds the final position of each dragged node, in the space of its CURRENT parent. Screens
 * themselves are left alone (dragging one over another must not swallow it), and so is anything whose parent
 * is not a page or an upright screen: deeper nesting keeps its parent.
 */
export function screenDropOps(scene: SceneState, moved: Readonly<Record<string, { x: number; y: number }>>): Op[] {
  const ops: Op[] = [];
  const topKey = new Map<string, string | null>();
  const keyOnTopOf = (parentId: string) => {
    if (!topKey.has(parentId)) {
      let max: string | null = null;
      for (const c of scene.nodes.values()) if (c.parentId === parentId && (max === null || c.orderKey > max)) max = c.orderKey;
      topKey.set(parentId, max);
    }
    const key = orderKeyBetween(topKey.get(parentId) ?? null, null);
    topKey.set(parentId, key);
    return key;
  };
  for (const [id, pos] of Object.entries(moved)) {
    const n = scene.nodes.at(id);
    if (!n || n.kind === "frame") continue;
    const parent = scene.nodes.at(n.parentId);
    const onPage = scene.pages.some((p) => p.id === n.parentId);
    if (!onPage && (!isLanding(scene, parent) || parent.id in moved)) continue;
    const pageId = onPage ? n.parentId : parent!.parentId;
    const wx = (onPage ? 0 : parent!.x) + pos.x, wy = (onPage ? 0 : parent!.y) + pos.y;
    const cx = wx + n.width / 2, cy = wy + n.height / 2;
    let target: NodeLite | null = null;
    for (const f of scene.nodes.values()) {
      if (!isLanding(scene, f) || f.parentId !== pageId || f.id in moved || !inside(f, cx, cy)) continue;
      if (!target || f.orderKey > target.orderKey) target = f;
    }
    const newParent = target?.id ?? pageId;
    if (newParent === n.parentId) continue;
    ops.push(makeReparentOp(id, newParent, keyOnTopOf(newParent)));
    ops.push(makeSetPropsOp(id, { x: wx - (target?.x ?? 0), y: wy - (target?.y ?? 0) }, ["x", "y"]));
  }
  return ops;
}
