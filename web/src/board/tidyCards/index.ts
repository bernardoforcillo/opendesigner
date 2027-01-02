import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { pieceAt } from "@/store/stickyNote";
import { applyOp } from "@/store/applyOp";
import { childrenOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { makeSetPropsOp } from "@/tools/ops";

// A KANBAN CARD DROPPED ON A COLUMN TAKES ITS PLACE IN THE ROW, by how high it was let go, and the column it left closes
// up. It stayed where it fell, over the cards that were there. Distances are those a board is drawn with
// (internal/board/board.go::kanban).

const TOP = 52, GAP = 10, PAD = 12;

type At = Readonly<Record<string, { x: number; y: number }>>;

const isCard = (n: NodeLite | undefined): n is NodeLite => n?.kind === "rect" && n.name === "Card";
const columnsOf = (scene: SceneState, board: string) => childrenOf(scene, board).filter((n) => n.kind === "rect" && n.name.startsWith("Column "));
function columnAt(columns: readonly NodeLite[], card: NodeLite, p: { x: number; y: number }): NodeLite | undefined {
  const cx = p.x + card.width / 2, cy = p.y + card.height / 2;
  return columns.find((c) => cx >= c.x && cx <= c.x + c.width && cy >= c.y && cy <= c.y + c.height);
}

/** Puts the cards of `touched`, columns of `board`, one under the other; `moved` is where some of them are instead. */
function rowsOps(scene: SceneState, board: string, touched: ReadonlySet<string>, moved: At): Op[] {
  const ops: Op[] = [];
  const columns = columnsOf(scene, board), cards = childrenOf(scene, board).filter(isCard);
  const now = (n: NodeLite) => moved[n.id] ?? n;
  let bottom = 0;
  for (const column of columns.filter((c) => touched.has(c.id))) {
    const row = cards.filter((n) => columnAt(columns, n, now(n))?.id === column.id)
      .sort((a, b) => now(a).y + a.height / 2 - (now(b).y + b.height / 2));
    let y = column.y + TOP;
    for (const card of row) {
      const dx = column.x + (column.width - card.width) / 2 - now(card).x, dy = y - now(card).y;
      y += card.height + GAP;
      if (dx === 0 && dy === 0) continue;
      for (const id of pieceAt(scene, card.id) ?? [card.id]) {
        const p = now(scene.nodes.at(id));
        ops.push(makeSetPropsOp(id, { x: p.x + dx, y: p.y + dy }, ["x", "y"]));
      }
    }
    if (row.length > 0) bottom = Math.max(bottom, y - GAP + PAD);
  }
  // All of the columns grow with the longest, so they stay level.
  for (const c of columns) if (c.y + c.height < bottom) ops.push(makeSetPropsOp(c.id, { height: bottom - c.y }, ["height"]));
  return ops;
}

/** `cards` by the board they are on, with the columns that each of `places` puts them in. */
function touchedBy(scene: SceneState, cards: readonly NodeLite[], places: readonly ((n: NodeLite) => { x: number; y: number })[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const n of cards) {
    const columns = columnsOf(scene, n.parentId);
    for (const place of places) {
      const column = columnAt(columns, n, place(n));
      if (column) out.set(n.parentId, (out.get(n.parentId) ?? new Set()).add(column.id));
    }
  }
  return out;
}

/** The ops after a drag: `moved` is where it leaves the cards, `start` where it took them, both in their board. */
export function tidyCardsOps(scene: SceneState, moved: At, start: At): Op[] {
  const dragged = Object.keys(moved).map((id) => scene.nodes.at(id)).filter(isCard).filter((n) => pieceAt(scene, n.id)?.every((p) => p in moved));
  return [...touchedBy(scene, dragged, [(n) => moved[n.id]!, (n) => start[n.id] ?? n])].flatMap(([board, columns]) => rowsOps(scene, board, columns, moved));
}

/** The ops that follow `ops`, which add cards to a board or take some away (`ids`), so that their columns stay in order. */
export function tidyAfterOps(scene: SceneState, ops: readonly Op[], ids: readonly string[]): Op[] {
  const gone = ids.map((id) => scene.nodes.at(id)).filter(isCard);
  const made = ops.map((op) => op.kind.case === "createNode" ? op.kind.value.node : undefined).filter((n) => n?.name === "Card");
  if (gone.length === 0 && made.length === 0) return [];
  const after = ops.reduce(applyOp, scene);
  const here = (n: NodeLite) => n;
  // A whole board that is pasted or deleted has its rows as they were.
  const touched = [...touchedBy(scene, gone, [here]), ...touchedBy(after, made.map((n) => after.nodes.at(n!.id)).filter(isCard).filter((n) => scene.nodes.has(n.parentId)), [here])];
  return touched.filter(([board]) => after.nodes.has(board)).flatMap(([board, columns]) => rowsOps(after, board, columns, {}));
}
