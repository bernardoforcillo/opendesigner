import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { pieceAt } from "@/store/stickyNote";
import { childrenOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { makeSetPropsOp } from "@/tools/ops";

// A KANBAN CARD DROPPED ON A COLUMN TAKES ITS PLACE IN THE ROW, by how high it was let go, and the column it left closes
// up. It stayed where it fell, over the cards that were there. Distances are those a board is drawn with
// (internal/board/board.go::kanban).

const TOP = 52, GAP = 10, PAD = 12;

type At = Readonly<Record<string, { x: number; y: number }>>;

/** The ops after a drag: `moved` is where it leaves the cards, `start` where it took them, both in their board. */
export function tidyCardsOps(scene: SceneState, moved: At, start: At): Op[] {
  const dragged = new Map<string, [string, string]>(); // box → its piece
  for (const id of Object.keys(moved)) {
    const piece = pieceAt(scene, id);
    if (piece && scene.nodes.at(piece[0]).name === "Card" && piece.every((p) => p in moved)) dragged.set(piece[0], piece);
  }
  const ops: Op[] = [];
  for (const board of new Set([...dragged.keys()].map((id) => scene.nodes.at(id).parentId))) {
    const all = childrenOf(scene, board);
    const columns = all.filter((n) => n.kind === "rect" && n.name.startsWith("Column "));
    const now = (n: NodeLite) => moved[n.id] ?? n;
    const columnOf = (n: NodeLite, p: { x: number; y: number }) => {
      const cx = p.x + n.width / 2, cy = p.y + n.height / 2;
      return columns.find((c) => cx >= c.x && cx <= c.x + c.width && cy >= c.y && cy <= c.y + c.height);
    };
    const cards = all.filter((n) => n.kind === "rect" && n.name === "Card");
    const touched = new Set(cards.filter((n) => dragged.has(n.id)).flatMap((n) => [columnOf(n, now(n)), columnOf(n, start[n.id] ?? n)]));
    let bottom = 0;
    for (const column of touched) {
      if (!column) continue;
      const row = cards.filter((n) => columnOf(n, now(n)) === column)
        // Let go level with another card, the dragged one goes before it or after it by its middle.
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
  }
  return ops;
}
