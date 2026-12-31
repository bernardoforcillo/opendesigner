import { childrenOf } from "@/store/tree";
import type { SceneState } from "@/store/types";

// A STICKY NOTE IS PLAIN NODES: a box with a text on it, in a group that may hold many (a kanban board). The server
// gives the two their names (internal/board/board.go::stickyAt), and that is how the editor knows a note.
const BOX = "Sticky";
const TEXT = "Sticky text";

export const isStickyText = (n: { kind: string; name: string }): boolean => n.kind === "text" && n.name === TEXT;

/** The text to write in when `id`, a note's box or its text, is double-clicked; null when it is no note. */
export function stickyTextOf(scene: SceneState, id: string): string | null {
  const n = scene.nodes.at(id);
  if (!n) return null;
  if (isStickyText(n)) return id;
  if (n.kind !== "rect" || n.name !== BOX) return null;
  const on = childrenOf(scene, n.parentId).find((c) => isStickyText(c) && c.x >= n.x && c.x < n.x + n.width && c.y >= n.y && c.y < n.y + n.height);
  return on?.id ?? null;
}
