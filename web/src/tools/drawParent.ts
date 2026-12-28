import { worldToLocal } from "@/canvas/transform";
import type { NodeLite, SceneState } from "@/store/types";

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
}

function inside(n: NodeLite, x: number, y: number): boolean {
  return x >= n.x && x <= n.x + n.width && y >= n.y && y <= n.y + n.height;
}

export function drawTarget(
  scene: SceneState | null, pageId: string,
  anchor: { x: number; y: number }, box: { x: number; y: number; width: number; height: number },
): DrawTarget {
  const onPage: DrawTarget = { parentId: pageId, x: box.x, y: box.y };
  if (!scene) return onPage;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  let best: NodeLite | null = null;
  for (const n of scene.nodes.values()) {
    if (n.kind !== "frame" || n.parentId !== pageId || !n.visible || n.locked || (n.rotation ?? 0) !== 0) continue;
    if (!inside(n, anchor.x, anchor.y) || !inside(n, cx, cy)) continue;
    // Two overlapping screens: the one drawn on top.
    if (!best || n.orderKey > best.orderKey) best = n;
  }
  if (!best) return onPage;
  const p = worldToLocal(scene, best.id, box.x, box.y);
  return { parentId: best.id, x: p.x, y: p.y };
}
