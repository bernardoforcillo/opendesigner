import { childrenOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";

// A STICKY NOTE IS PLAIN NODES: a box with a text on it, in a group that may hold many (a kanban board). The server
// gives the two their names (internal/board/board.go::stickyAt), and that is how the editor knows a note.
const BOX = "Sticky";
const TEXT = "Sticky text";

export const isStickyText = (n: { kind: string; name: string }): boolean => n.kind === "text" && n.name === TEXT;

const isBox = (n: NodeLite) => n.kind === "rect" && n.name === BOX;
const isOn = (text: NodeLite, box: NodeLite) =>
  isBox(box) && isStickyText(text) && text.x >= box.x && text.x < box.x + box.width && text.y >= box.y && text.y < box.y + box.height;

/** The text to write in when `id`, a note's box or its text, is double-clicked; null when it is no note. */
export function stickyTextOf(scene: SceneState, id: string): string | null {
  const n = scene.nodes.at(id);
  if (!n) return null;
  if (isStickyText(n)) return id;
  return isBox(n) ? (childrenOf(scene, n.parentId).find((c) => isOn(c, n))?.id ?? null) : null;
}

/** The box and the text of a note that is alone in its group; null for a board with several, or for anything else. */
export function singleNote(scene: SceneState, groupId: string): { box: NodeLite; text: NodeLite } | null {
  const inside = childrenOf(scene, groupId);
  const boxes = inside.filter(isBox), texts = inside.filter(isStickyText);
  return boxes.length === 1 && texts.length === 1 && isOn(texts[0], boxes[0]) ? { box: boxes[0], text: texts[0] } : null;
}

/** What to call a thing in a list: a note by its words (they are all named "Sticky note"), the rest by their name. */
export function labelOf(scene: SceneState, id: string): string {
  const words = singleNote(scene, id)?.text.text?.content.replace(/\s+/g, " ").trim();
  return words || (scene.nodes.at(id)?.name ?? id);
}
