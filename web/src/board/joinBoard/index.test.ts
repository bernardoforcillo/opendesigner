import { create } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, it } from "vitest";
import { addNoteTo, boardUnder, joinBoardOps } from "@/board/joinBoard";
import { NodeSchema, type Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { pieceAt } from "@/store/stickyNote";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import { emptyScene, type NodeLite } from "@/store/types";

const node = (id: string, parentId: string, name: string, kind: NodeLite["kind"], x: number, y: number, width: number, height: number, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: id, name, kind, x, y, width, height, visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, ...over,
});
const words = { text: { content: "Hi", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const } } };
const scene = () => useScene.getState().scene!;
const noteGroup = (extra: NodeLite[] = []) => [
  node("b0", "p1", "Sticky note", "group", 900, 50, 160, 160),
  node("b1", "b0", "Sticky", "rect", 0, 0, 160, 160), node("b2", "b0", "Sticky text", "text", 12, 12, 136, 20, words), ...extra,
];
const install = (...more: NodeLite[]) => {
  const s = { ...emptyScene("d", "Doc"), pages: [{ id: "p1", name: "One" }] };
  for (const n of [node("a0", "p1", "Retrospective", "group", 100, 100, 800, 400), node("a1", "a0", "Zone Went well", "rect", 0, 50, 380, 350), node("a2", "a0", "Zone Actions", "rect", 400, 50, 380, 350), ...more]) s.nodes = s.nodes.set(n.id, n);
  useScene.getState().setScene(s);
};

const at = { visible: true, opacity: 1 };
/** A note as the server draws it. */
const drawn = () => ({ width: 160, height: 160, nodes: [
    create(NodeSchema, { id: "r", name: "Sticky note", ...at, shape: { case: "group", value: {} } }),
    create(NodeSchema, { id: "x", parentId: "r", name: "Sticky", width: 160, height: 160, ...at, shape: { case: "rect", value: {} } }),
    create(NodeSchema, { id: "y", parentId: "r", name: "Sticky text", x: 12, y: 12, width: 136, height: 136, ...at, shape: { case: "text", value: { content: "Note" } } }),
  ] });

beforeEach(() => {
  useScene.setState({ gesture: null, undoStack: [] });
  useScene.getState().setSync({ submit: (op: Op) => { useScene.getState().applyPending(op); useScene.getState().apply(op); } });
});

describe("notes that join a board", () => {
  it("a board is where its columns are, not the room between them", () => {
    install();
    expect(boardUnder(scene(), "p1", 200, 300)).toBe("a0");
    expect(boardUnder(scene(), "p1", 490, 300)).toBeNull();
    expect(boardUnder(scene(), "p1", 200, 120)).toBeNull();
  });

  it("a new note goes in as its box and its words, where it was clicked", () => {
    install();
    const res = drawn();
    expect(addNoteTo("a0", res, { x: 300, y: 300 })).toBe(true);
    expect(scene().nodes.at("x")).toMatchObject({ parentId: "a0", x: 120, y: 120 });
    expect(pieceAt(scene(), "x")).toEqual(["x", "y"]);
    expect(scene().nodes.has("r")).toBe(false);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("on a kanban column it is a card like the others, in its place", () => {
    const EDGE = [{ color: { r: 0.8, g: 0.8, b: 0.9, a: 1 }, weight: 1, align: "center" as const }];
    install(node("k", "p1", "Kanban board", "group", 2000, 0, 240, 232), node("k1", "k", "Column To do", "rect", 0, 0, 240, 232, { strokes: EDGE }),
      node("k2", "k", "Card", "rect", 12, 52, 216, 72), node("k3", "k", "Card text", "text", 22, 62, 196, 20, words));
    expect(addNoteTo("k", drawn(), { x: 2100, y: 220 })).toBe(true);
    expect(scene().nodes.at("x")).toMatchObject({ name: "Card", parentId: "k", x: 12, y: 134, width: 216, height: 72, cornerRadius: 6 });
    expect(scene().nodes.at("x").strokes[0]).toMatchObject({ weight: 1 });
    expect(scene().nodes.at("y")).toMatchObject({ name: "Card text", x: 22, y: 144 });
    expect(scene().nodes.at("y").text?.content).toBe("Task");
    expect(pieceAt(scene(), "x")).toEqual(["x", "y"]);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("a loose note dropped on a column becomes a piece of the board, and undo puts it back", () => {
    install(...noteGroup());
    const { ops, selection } = joinBoardOps(scene(), { b0: { x: 520, y: 200 } });
    expect(selection).toEqual({ b0: ["b1", "b2"] });
    useScene.getState().beginGesture();
    useScene.getState().endGesture(ops);
    expect(childrenOf(scene(), "a0").map((n) => n.id)).toEqual(["a1", "a2", "b1", "b2"]);
    expect(scene().nodes.at("b1")).toMatchObject({ x: 420, y: 100 });
    expect(scene().nodes.at("b2")).toMatchObject({ x: 432, y: 112 });
    useScene.getState().undo();
    expect(scene().nodes.at("b1")).toMatchObject({ parentId: "b0", x: 0, y: 0 });
    expect(scene().nodes.at("b0")).toMatchObject({ x: 900, y: 50 });
  });

  it("not when dropped beside it, nor with an arrow tied to it", () => {
    install(...noteGroup());
    expect(joinBoardOps(scene(), { b0: { x: 1200, y: 200 } }).ops).toHaveLength(0);
    install(...noteGroup([node("c", "p1", "arrow", "vector", 0, 0, 10, 10, { meta: { "connector.from": "b0", "connector.to": "a1" } })]));
    expect(joinBoardOps(scene(), { b0: { x: 520, y: 200 } }).ops).toHaveLength(0);
  });
});
