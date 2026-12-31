import { pageTextArea } from "@/store/docSettings";
import { isLeftPage } from "@/store/masters";
import type { SceneState } from "@/store/types";

// THE ROOM ON A SHEET. What the program puts on a page by itself -- a table, a picture, pasted words -- goes between
// the margins; only a person puts things across them.

export interface Room { x: number; y: number; width: number; height: number }

/** The room between the margins of a page with a size; null on an unbounded one. */
export function sheetRoom(scene: SceneState | null, pageId: string | null | undefined): Room | null {
  const page = scene?.pages.find((p) => p.id === pageId) ?? scene?.pages[0];
  if (!scene || !page?.width || !page.height) return null;
  const room = pageTextArea(page, isLeftPage(scene, page));
  return room.width > 0 && room.height > 0 ? room : null;
}

/** The box, moved to stay in the room; one too large for it starts at its left or top edge. Without a room, as it is. */
export function keptIn(room: Room | null, box: Room): { x: number; y: number } {
  if (!room) return { x: box.x, y: box.y };
  const at = (v: number, size: number, from: number, length: number) => Math.max(from, Math.min(v, from + length - size));
  return { x: at(box.x, box.width, room.x, room.width), y: at(box.y, box.height, room.y, room.height) };
}
