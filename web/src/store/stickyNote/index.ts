import { childrenOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";

// A STICKY NOTE IS PLAIN NODES: a box with a text on it, in a group that may hold many (a kanban board). The server
// gives the two their names (internal/board/board.go::stickyAt), and that is how the editor knows a note.
const BOX = "Sticky";
const TEXT = "Sticky text";

const isStickyText = (n: NodeLite) => n.kind === "text" && n.name === TEXT;

const isBox = (n: NodeLite) => n.kind === "rect" && n.name === BOX;

// The other things of a board that are a box with words on it (internal/board/board.go): the text's name, the box's,
// and whether the box is only its words. A column or a zone is mostly room for notes, so there only the title writes.
const WRITTEN: Record<string, { box: RegExp; whole: boolean }> = {
  [TEXT]: { box: /^Sticky$/, whole: true },
  "Card text": { box: /^Card$/, whole: true },
  "Branch text": { box: /^Branch$/, whole: true },
  "Center text": { box: /^Center$/, whole: true },
  "Step text": { box: /^Step /, whole: true },
  "Stage text": { box: /^Stage /, whole: true },
  "Row label": { box: /^Row /, whole: true },
  "Column title": { box: /^Column /, whole: false },
  "Zone title": { box: /^Zone /, whole: false },
};

const isInside = (text: NodeLite, box: NodeLite) =>
  text.x >= box.x && text.x < box.x + box.width && text.y >= box.y && text.y < box.y + box.height;
const belongs = (text: NodeLite, box: NodeLite) =>
  text.kind === "text" && box.kind === "rect" && !!WRITTEN[text.name]?.box.test(box.name) && isInside(text, box);

/**
 * The box a text is the words of, among `all`, its siblings in drawing order. Where two notes overlap a text may stand on
 * both: its own is the nearest one under it, as the two are always drawn one after the other.
 */
function boxOf(all: readonly NodeLite[], text: NodeLite): NodeLite | undefined {
  const under = all.slice(0, all.findIndex((n) => n.id === text.id)).filter((n) => belongs(text, n));
  return under.at(-1) ?? all.find((n) => belongs(text, n));
}

/** Whether a text is the words of a board object: a note, a card, a step. The name is enough only for a note: the others are common words, so their box must be there. */
export function isBoardText(scene: SceneState, n: NodeLite): boolean {
  return isStickyText(n) || (n.kind === "text" && n.name in WRITTEN && childrenOf(scene, n.parentId).some((c) => belongs(n, c)));
}

// What the server writes where words are missing (internal/board/board.go).
const STAND_INS = new Set(["Note", "Idea", "Task", "Main idea"]);

/** Whether a board object still holds the stand-in it was born with, which the first words typed replace. */
export function isUnwritten(scene: SceneState, n: NodeLite): boolean {
  return STAND_INS.has(n.text?.content ?? "") && isBoardText(scene, n);
}

/** The text to write in when `id`, a board object's box or its text, is double-clicked; null when it is neither. */
export function boardTextOf(scene: SceneState, id: string): string | null {
  const n = scene.nodes.at(id);
  if (!n) return null;
  if (isBoardText(scene, n)) return id;
  if (n.kind !== "rect") return null;
  const all = childrenOf(scene, n.parentId);
  return all.find((c) => WRITTEN[c.name]?.whole && boxOf(all, c)?.id === n.id)?.id ?? null;
}

/** What one picks up in a board with more than one thing on it: a note or a card, which is its box and its words. */
export function pieceAt(scene: SceneState, id: string): [box: string, text: string] | null {
  const text = scene.nodes.at(boardTextOf(scene, id) ?? "");
  if (!text || (text.name !== TEXT && text.name !== "Card text")) return null;
  const all = childrenOf(scene, text.parentId);
  const box = boxOf(all, text);
  return box && all.length > 2 && scene.nodes.at(text.parentId)?.kind === "group" ? [box.id, text.id] : null;
}

/** The box that stands for what is under the pointer in a board, which a vote or an arrow goes to: a note, a step, a column. null outside one, and for a note on its own. */
export function boardBoxAt(scene: SceneState, id: string): string | null {
  const n = scene.nodes.at(id);
  const all = n ? childrenOf(scene, n.parentId) : [];
  if (!n || all.length <= 2) return null;
  const box = n.kind === "text" ? boxOf(all, n) : all.some((c) => boxOf(all, c)?.id === id) ? n : undefined;
  return box?.id ?? null;
}

/** The box and the text of a note that is alone in its group; null for a board with several, or for anything else. */
export function singleNote(scene: SceneState, groupId: string): { box: NodeLite; text: NodeLite } | null {
  const inside = childrenOf(scene, groupId);
  const boxes = inside.filter(isBox), texts = inside.filter(isStickyText);
  return boxes.length === 1 && texts.length === 1 && belongs(texts[0], boxes[0]) ? { box: boxes[0], text: texts[0] } : null;
}

/** The papers of the notes `ids` are (the note, its paper or its words), each once; null when something else is among them. */
export function noteBoxes(scene: SceneState, ids: readonly string[]): NodeLite[] | null {
  const boxes = new Map<string, NodeLite>();
  for (const id of ids) {
    const n = scene.nodes.at(id);
    const box = !n ? undefined : isBox(n) ? n : isStickyText(n) ? boxOf(childrenOf(scene, n.parentId), n) : singleNote(scene, id)?.box;
    if (!box) return null;
    boxes.set(box.id, box);
  }
  return boxes.size > 0 ? [...boxes.values()] : null;
}

export interface BoardMove { id: string; y?: number; height?: number }

/**
 * What a card of a kanban, or a note of a retrospective, needs so that a text `height` tall stays inside it: it grows,
 * what is below it in its column or zone moves down, and when that runs out all of them get taller, so they stay level.
 * What stands beside it already may be as tall: then nothing has to move.
 */
export function growInBoard(scene: SceneState, textId: string, height: number): BoardMove[] {
  const text = scene.nodes.at(textId);
  if (!text || (text.name !== "Card text" && !isStickyText(text))) return [];
  const all = childrenOf(scene, text.parentId);
  const card = boxOf(all, text);
  if (!card) return [];
  const tall = height + 2 * (text.y - card.y);
  if (tall <= card.height) return [];
  const isHolder = (n: NodeLite) => n.kind === "rect" && /^(Column|Zone) /.test(n.name);
  const bottom = (n: NodeLite) => n.y + n.height;
  const moves: BoardMove[] = [{ id: card.id, height: tall }];
  const holder = all.find((c) => isHolder(c) && isInside(card, c));
  if (!holder) return moves;
  const others = all.filter((n) => n.id !== card.id && !isHolder(n) && isInside(n, holder));
  const rowEnd = Math.max(bottom(card), ...others.filter((n) => n.y < bottom(card) && n.kind === "rect").map(bottom));
  const shift = Math.max(0, card.y + tall - rowEnd);
  const below = others.filter((n) => n.y >= rowEnd);
  if (shift > 0) moves.push(...below.map((n) => ({ id: n.id, y: n.y + shift })));
  // The room left at the bottom is the one at the side, from the card nearest to it.
  const margin = Math.min(card.x, ...others.filter((n) => n.kind === "rect").map((n) => n.x)) - holder.x;
  const end = Math.max(card.y + tall, ...below.map((n) => bottom(n) + shift)) + margin;
  if (end > bottom(holder)) moves.push(...all.filter((n) => isHolder(n) && bottom(n) < end).map((n) => ({ id: n.id, height: end - n.y })));
  return moves;
}

/** What to call a thing in a list: a note or a piece of a board by its words (they are all named "Sticky note"), the rest by their name. */
export function labelOf(scene: SceneState, id: string): string {
  const words = (singleNote(scene, id)?.text ?? scene.nodes.at(boardTextOf(scene, id) ?? ""))?.text?.content.replace(/\s+/g, " ").trim();
  return words || (scene.nodes.at(id)?.name ?? id);
}
