import { verticalOf } from "@/store/docSettings";
import { childrenOf } from "@/store/tree";
import { isThreaded } from "@/store/threads";
import type { NodeLite, SceneState } from "@/store/types";
import { sheetRoom, type Room } from "@/tools/sheetRoom";

// THE RUNNING TEXT OF A BOOK: the look most of its stories are set in, and the pages that wait for more of it.

/** The paragraph style most of the words in the book's stories have, and a text that wears it; null without a story. */
export function runningText(scene: SceneState): { styleId: string; like: NodeLite } | null {
  const seen = new Map<string, { length: number; like: NodeLite }>();
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text" || !n.text?.content || !n.text.paragraphStyles || !isThreaded(scene, n.id)) continue;
    n.text.content.split("\n").forEach((line, i) => {
      const id = n.text!.paragraphStyles![i] ?? "";
      if (id) seen.set(id, { length: (seen.get(id)?.length ?? 0) + line.length, like: seen.get(id)?.like ?? n });
    });
  }
  const most = [...seen].sort((a, b) => b[1].length - a[1].length)[0];
  return most ? { styleId: most[0], like: most[1].like } : null;
}

/** The text area of a page of a book with nothing in it yet, when `point` is inside: where its text goes. */
export function emptyTextArea(scene: SceneState, pageId: string, point: { x: number; y: number }): Room | null {
  const page = scene.pages.find((p) => p.id === pageId);
  const room = page && !page.isMaster && verticalOf(scene) === "publishing" ? sheetRoom(scene, pageId) : null;
  if (!room || point.x < room.x || point.y < room.y || point.x > room.x + room.width || point.y > room.y + room.height) return null;
  return childrenOf(scene, pageId).some((n) => !n.fromMaster) ? null : room;
}
