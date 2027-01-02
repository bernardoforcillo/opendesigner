import { create } from "@bufbuild/protobuf";
import { mapBounds, worldToLocal, worldTransformOf } from "@/canvas/transform";
import { NodeSchema, type Op, type RenderBoardResponse } from "@/gen/opendesigner/v1/opendesigner_pb";
import { orderKeyBetween } from "@/store/orderKey";
import { singleNote } from "@/store/stickyNote";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import { toPbFills, toPbStrokes, type NodeLite, type SceneState } from "@/store/types";
import { applyOp } from "@/store/applyOp";
import { tidyCardsOps } from "@/board/tidyCards";
import { makeCreateNodeOp, makeDeleteOp, makeReparentOp, makeSetPropsOp } from "@/tools/ops";
import { META_CONNECTOR_FROM, META_CONNECTOR_TO } from "@/vector/connector";

// A NOTE PUT ON A COLUMN IS PART OF THAT BOARD. Made or dropped over a retrospective it only lay on top of it: moving the
// board left it behind, over nothing.

const isColumn = (n: NodeLite) => n.kind === "rect" && n.visible && /^(Column|Zone) /.test(n.name);
const holds = (c: NodeLite, p: { x: number; y: number }) => p.x >= c.x && p.x <= c.x + c.width && p.y >= c.y && p.y <= c.y + c.height;

/** The board of page `pageId` with a column under a point of the world, the topmost one; null when there is none. */
export function boardUnder(scene: SceneState, pageId: string, x: number, y: number): string | null {
  return [...childrenOf(scene, pageId)].reverse().find((g) => {
    if (g.kind !== "group" || !g.visible || g.locked) return false;
    const p = worldToLocal(scene, g.id, x, y);
    return childrenOf(scene, g.id).some((c) => isColumn(c) && holds(c, p));
  })?.id ?? null;
}

type Drawn = Pick<RenderBoardResponse, "nodes" | "width" | "height">;

/** A note made into a card of a kanban column, with the measures and the colours of the others (internal/board/board.go::kanban). */
function asCard(note: Drawn, column: NodeLite): Drawn {
  const width = column.width - 24, height = 72;
  const nodes = note.nodes.map((n, i) => {
    if (i === 0) return n;
    const own = { id: n.id, parentId: n.parentId, visible: true, opacity: 1 };
    if (n.shape.case !== "text") {
      return create(NodeSchema, {
        ...own, name: "Card", width, height, fills: toPbFills([{ r: 1, g: 1, b: 1, a: 1 }]), strokes: toPbStrokes(column.strokes),
        shape: { case: "rect", value: { cornerRadius: 6 } },
      });
    }
    const style = n.shape.value.style;
    return create(NodeSchema, {
      ...own, name: "Card text", x: 10, y: 10, width: width - 20, height: height - 20, fills: n.fills,
      shape: { case: "text", value: { content: "Task", style: { fontFamily: style?.fontFamily, fontWeight: style?.fontWeight, lineHeight: style?.lineHeight, align: style?.align, fontSize: 14 } } },
    });
  });
  return { nodes, width, height };
}

/**
 * Adds a new note, as the server drew it, to a board: its middle at a point of the world. On a kanban it is a card, which
 * takes its place in the column. false when it cannot be.
 */
export function addNoteTo(boardId: string, note: Drawn, at: { x: number; y: number }): boolean {
  const st = useScene.getState();
  if (!st.scene?.nodes.has(boardId) || st.gesture || note.nodes.length < 2) return false;
  const here = worldToLocal(st.scene, boardId, at.x, at.y);
  const column = childrenOf(st.scene, boardId).find((c) => isColumn(c) && c.name.startsWith("Column ") && holds(c, here));
  const res = column ? asCard(note, column) : note;
  const p = worldToLocal(st.scene, boardId, at.x - res.width / 2, at.y - res.height / 2);
  let key = childrenOf(st.scene, boardId).at(-1)?.orderKey ?? null;
  // Without the group it comes in: in a board a note is its box and its words (store/stickyNote.ts::pieceAt).
  const ops = res.nodes.slice(1).map((n) => {
    key = orderKeyBetween(key, null);
    return makeCreateNodeOp(create(NodeSchema, { ...n, parentId: boardId, orderKey: key, x: n.x + p.x, y: n.y + p.y }));
  });
  const made = ops.reduce(applyOp, st.scene);
  const where = Object.fromEntries(res.nodes.slice(1).map((n) => [n.id, { x: n.x + p.x, y: n.y + p.y }]));
  st.beginGesture();
  useScene.getState().endGesture([...ops, ...tidyCardsOps(made, where, where)]);
  return true;
}

/**
 * The ops that make of the loose notes among `moved` (where a drag leaves them, on the page) a part of the board they were
 * dropped on, and the layers to select then. An arrow is tied to the note as a whole, so a note with one stays as it is.
 */
export function joinBoardOps(scene: SceneState, moved: Readonly<Record<string, { x: number; y: number }>>): { ops: Op[]; selection: Record<string, string[]> } {
  const ops: Op[] = [], selection: Record<string, string[]> = {};
  const top = new Map<string, string | null>();
  for (const [id, pos] of Object.entries(moved)) {
    const group = scene.nodes.at(id);
    const note = group?.kind === "group" && (group.rotation ?? 0) === 0 ? singleNote(scene, id) : null;
    if (!group || !note || !scene.pages.some((p) => p.id === group.parentId)) continue;
    if ([...scene.nodes.values()].some((n) => n.meta?.[META_CONNECTOR_FROM] === id || n.meta?.[META_CONNECTOR_TO] === id)) continue;
    const box = mapBounds(worldTransformOf(scene, id), note.box);
    const dx = pos.x - group.x, dy = pos.y - group.y;
    const board = boardUnder(scene, group.parentId, box.x + dx + box.width / 2, box.y + dy + box.height / 2);
    if (!board || board in moved) continue;
    for (const n of [note.box, note.text]) {
      const w = mapBounds(worldTransformOf(scene, id), n);
      const p = worldToLocal(scene, board, w.x + dx, w.y + dy);
      const key = orderKeyBetween(top.has(board) ? top.get(board)! : childrenOf(scene, board).at(-1)?.orderKey ?? null, null);
      top.set(board, key);
      ops.push(makeReparentOp(n.id, board, key), makeSetPropsOp(n.id, { x: p.x, y: p.y }, ["x", "y"]));
    }
    ops.push(makeDeleteOp(id));
    selection[id] = [note.box.id, note.text.id];
  }
  return { ops, selection };
}
