import { describe, expect, it } from "vitest";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { makeCreateNodeOp, makeDeleteOp } from "@/tools/ops";
import { tidyAfterOps, tidyCardsOps } from "@/board/tidyCards";
import { emptyScene, toPbNode, type NodeLite, type SceneState } from "@/store/types";

const node = (id: string, name: string, kind: NodeLite["kind"], x: number, y: number, width: number, height: number, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "g", orderKey: id, name, kind, x, y, width, height, visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, ...over,
});
const text = { content: "Task", style: { fontFamily: "", fontSize: 14, fontWeight: "", lineHeight: 0, align: "left" as const } };
const card = (id: string, x: number, y: number) => [node(id, "Card", "rect", x, y, 216, 72), node(`${id}t`, "Card text", "text", x + 10, y + 10, 196, 20, { text })];
/** Two columns, as the server draws them: a1 and a2 in the first, b1 and b2 in the second. */
const board = (): SceneState => {
  const s = emptyScene("d", "Doc");
  for (const n of [node("g", "Kanban board", "group", 0, 0, 496, 232, { parentId: "p" }),
    node("C1", "Column To do", "rect", 0, 0, 240, 232), node("C2", "Column Done", "rect", 256, 0, 240, 232),
    ...card("a1", 12, 52), ...card("a2", 12, 134), ...card("b1", 268, 52), ...card("b2", 268, 134)]) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const drop = (x: number, y: number) => {
  const s = board();
  const ops = tidyCardsOps(s, { a1: { x, y }, a1t: { x: x + 10, y: y + 10 } }, { a1: { x: 12, y: 52 }, a1t: { x: 22, y: 62 } });
  return Object.fromEntries(ops.map((o) => o.kind.case === "setProps" ? [o.kind.value.id, o.kind.value.mask?.paths.includes("height") ? { height: o.kind.value.patch!.height } : { x: o.kind.value.patch!.x, y: o.kind.value.patch!.y }] : []));
};

const places = (ops: Op[]) => Object.fromEntries(ops.map((o) => o.kind.case === "setProps" ? [o.kind.value.id, o.kind.value.mask?.paths.includes("height") ? o.kind.value.patch!.height : o.kind.value.patch!.y] : []));

describe("cards taken away or added", () => {
  it("the column closes up on a card that is deleted", () => {
    expect(places(tidyAfterOps(board(), [makeDeleteOp("a1"), makeDeleteOp("a1t")], ["a1", "a1t"]))).toEqual({ a2: 52, a2t: 62 });
  });
  it("a duplicate goes right after the card it was made of", () => {
    const s = board();
    const copy = (id: string, as: string) => { const n = toPbNode(s.nodes.at(id)); n.id = as; n.x += 16; n.y += 16; n.orderKey = `z${as}`; return makeCreateNodeOp(n); };
    expect(places(tidyAfterOps(s, [copy("a1", "n"), copy("a1t", "nt")], []))).toEqual({ n: 134, nt: 144, a2: 216, a2t: 226, C1: 300, C2: 300 });
  });
  it("nothing to do for other layers", () => expect(tidyAfterOps(board(), [makeDeleteOp("C2")], ["C2"])).toEqual([]));
});

describe("a kanban card that is dropped", () => {
  it("takes its place between the others; the column it left closes up, and all grow for a third one", () => {
    expect(drop(280, 90)).toEqual({
      a1: { x: 268, y: 134 }, a1t: { x: 278, y: 144 }, b2: { x: 268, y: 216 }, b2t: { x: 278, y: 226 },
      a2: { x: 12, y: 52 }, a2t: { x: 22, y: 62 }, C1: { height: 300 }, C2: { height: 300 },
    });
  });
  it("changes place in its own column, or goes back to where it was", () => {
    expect(drop(20, 150)).toEqual({ a1: { x: 12, y: 134 }, a1t: { x: 22, y: 144 }, a2: { x: 12, y: 52 }, a2t: { x: 22, y: 62 } });
    expect(drop(30, 60)).toEqual({ a1: { x: 12, y: 52 }, a1t: { x: 22, y: 62 } });
  });
  it("stays where it is put outside the columns", () => {
    expect(drop(900, 600)).toEqual({ a2: { x: 12, y: 52 }, a2t: { x: 22, y: 62 } });
  });
});
