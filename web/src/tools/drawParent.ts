import { unionBounds, type Bounds } from "@/canvas/geometry";
import { localToWorld, localTransformOf, mapBounds, worldToLocal } from "@/canvas/transform";
import { contentWorldBounds } from "@/store/groups";
import { pageOf, showsItselfIn } from "@/store/instanceOps";
import { ancestorsOf, childrenOf } from "@/store/tree";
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
// The innermost frame counts: a label drawn on a card in a screen is the card's. Only unrotated ones: for those the
// local position is a subtraction, and there is no doubt about what "inside" means.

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
  const at = frameUnder(scene, pageId, (f, ox, oy) => !f.locked && inside(f, anchor.x - ox, anchor.y - oy) && (clicked || inside(f, cx - ox, cy - oy)));
  if (at === pageId) return onPage;
  const p = worldToLocal(scene, at, box.x, box.y);
  return { parentId: at, x: p.x, y: p.y, room: scene.nodes.at(at).width - p.x };
}

/**
 * The innermost frame of `pageId` that takes something, going down through the topmost ones that `holds` says are there
 * (it is given where their space starts in the world); the page itself when there is none. Hidden and turned frames are
 * not gone into. An auto layout inside a screen is gone through and does not take: who enters it, and where, is decided
 * by tools/layoutDrop.ts.
 */
function frameUnder(scene: SceneState, pageId: string, holds: (f: NodeLite, ox: number, oy: number) => boolean): string {
  let target = pageId, ox = 0, oy = 0;
  for (let at = pageId; ;) {
    const next: NodeLite | undefined = childrenOf(scene, at).filter((f) => f.kind === "frame" && f.visible && (f.rotation ?? 0) === 0 && holds(f, ox, oy)).at(-1);
    if (!next) return target;
    if (at === pageId || !next.autoLayout) target = next.id;
    ox += next.x; oy += next.y; at = next.id;
  }
}

/** A frame this large standing on the page is a screen of its own: dragged over another one, it is only passing. */
const SCREEN_MIN_SIDE = 160;

function isScreen(scene: SceneState, n: NodeLite): boolean {
  return n.kind === "frame" && scene.pages.some((p) => p.id === n.parentId)
    && (Math.min(n.width, n.height) >= SCREEN_MIN_SIDE || Object.keys(n.meta ?? {}).some((k) => k.startsWith("flow.")));
}

/** The box of `n` in the space its x and y are written in, nothing cut away: a group's is that of what it holds. */
function wholeBox(scene: SceneState, n: NodeLite): Bounds | null {
  if (n.kind === "instance") {
    const b = contentWorldBounds(scene, { ...n, parentId: "" });
    return b ?? n;
  }
  if (n.kind !== "group") return n;
  const t = localTransformOf(n);
  const boxes = childrenOf(scene, n.id).filter((c) => c.visible).map((c) => wholeBox(scene, c)).filter((b): b is Bounds => b !== null);
  return boxes.length === 0 ? null : mapBounds(t, unionBounds(boxes)!);
}

/**
 * MOVING IN AND OUT OF SCREENS AND CARDS. The ops to add at the end of a drag so that what was dropped on a frame
 * becomes its child, and what was dragged off it goes to what is there instead: the same rule as drawing, judged on
 * the middle of the object. Without it a rectangle dragged onto a card only looked like part of it, and a button
 * dragged from one screen to the next stayed in the first, which cut it away: it was gone.
 *
 * `moved` holds the final position of each dragged node, in the space of its CURRENT parent. Screens themselves are
 * left alone (dragging one over another must not swallow it). A frame inside a screen takes only what fits in it: a
 * background is laid over a card, not put in it. What an auto layout arranges has its own way in (tools/layoutDrop.ts),
 * and what is in a group, or in something turned, keeps its parent. `free` (Alt) lets it lie on a card without entering.
 */
export function screenDropOps(scene: SceneState, moved: Readonly<Record<string, { x: number; y: number }>>, free = false): Op[] {
  const ops: Op[] = [];
  const topKey = new Map<string, string | null>();
  const keyOnTopOf = (parentId: string) => {
    if (!topKey.has(parentId)) topKey.set(parentId, childrenOf(scene, parentId).at(-1)?.orderKey ?? null);
    const key = orderKeyBetween(topKey.get(parentId) ?? null, null);
    topKey.set(parentId, key);
    return key;
  };
  for (const [id, pos] of Object.entries(moved)) {
    const n = scene.nodes.at(id);
    if (!n || isScreen(scene, n)) continue;
    const above = ancestorsOf(scene, id);
    if (above.some((a) => a.id in moved || a.kind !== "frame" || (a.rotation ?? 0) !== 0) || above.some((a) => a.id === n.parentId && a.autoLayout)) continue;
    const pageId = pageOf(scene, id);
    const own = wholeBox(scene, n);
    if (!pageId || !own) continue;
    const from = localToWorld(scene, n.parentId, 0, 0);
    // Where its middle is, in the world: nothing around it is turned, so spaces differ by where they start.
    const cx = from.x + own.x + (pos.x - n.x) + own.width / 2, cy = from.y + own.y + (pos.y - n.y) + own.height / 2;
    const home = new Set(above.map((a) => a.id));
    const target = frameUnder(scene, pageId, (f, ox, oy) => f.id !== id && !(f.id in moved) && (!f.locked || home.has(f.id)) && inside(f, cx - ox, cy - oy) && !showsItselfIn(scene, id, f.id)
      && (f.parentId === pageId || home.has(f.id) || (!free && own.width <= f.width && own.height <= f.height)));
    if (target === n.parentId) continue;
    const p = worldToLocal(scene, target, from.x + pos.x, from.y + pos.y);
    ops.push(makeReparentOp(id, target, keyOnTopOf(target)));
    ops.push(makeSetPropsOp(id, { x: p.x, y: p.y }, ["x", "y"]));
  }
  return ops;
}
