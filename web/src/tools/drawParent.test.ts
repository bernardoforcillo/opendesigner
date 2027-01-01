import { describe, expect, it } from "vitest";
import { drawTarget, screenDropOps } from "@/tools/drawParent";
import { emptyScene } from "@/store/types";
import type { NodeLite } from "@/store/types";

const frame = (id: string, x: number, y: number, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x, y, width: 200, height: 400, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
});

function scene(...nodes: NodeLite[]) {
  const s = emptyScene("d", "d");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
}

describe("drawTarget", () => {
  const s = scene(frame("a", 100, 100));

  it("something drawn on a screen is born inside it, in its coordinates", () => {
    expect(drawTarget(s, "page1", { x: 150, y: 160 }, { x: 150, y: 160, width: 100, height: 20 }))
      .toEqual({ parentId: "a", x: 50, y: 60, room: 150 });
  });

  it("a click near the edge of a screen still lands in it, and says how much room is left", () => {
    // The default box of a click sticks out: its middle is outside, the click was inside.
    const box = { x: 280, y: 160, width: 200, height: 20 };
    expect(drawTarget(s, "page1", { x: 280, y: 160 }, box).parentId).toBe("page1");
    expect(drawTarget(s, "page1", { x: 280, y: 160 }, box, true)).toEqual({ parentId: "a", x: 180, y: 60, room: 20 });
  });

  it("on the empty board it stays on the page", () => {
    expect(drawTarget(s, "page1", { x: 500, y: 160 }, { x: 500, y: 160, width: 100, height: 20 }))
      .toEqual({ parentId: "page1", x: 500, y: 160 });
    expect(drawTarget(null, "page1", { x: 1, y: 2 }, { x: 1, y: 2, width: 3, height: 4 })).toEqual({ parentId: "page1", x: 1, y: 2 });
  });

  it("starting on a screen and dragging mostly out of it is a new object beside the screen", () => {
    expect(drawTarget(s, "page1", { x: 280, y: 160 }, { x: 280, y: 160, width: 300, height: 300 }).parentId).toBe("page1");
  });

  it("a hidden, locked or rotated screen, or one on another page, is not a target", () => {
    for (const over of [{ visible: false }, { locked: true }, { rotation: 30 }, { parentId: "page2" }] as Partial<NodeLite>[]) {
      const t = drawTarget(scene(frame("a", 100, 100, over)), "page1", { x: 150, y: 160 }, { x: 150, y: 160, width: 10, height: 10 });
      expect(t.parentId).toBe("page1");
    }
  });

  it("on a card in a screen it is born in the card; on an auto layout, in the screen", () => {
    const card = (over: Partial<NodeLite> = {}) => scene(frame("a", 100, 100), { ...frame("c", 20, 30), parentId: "a", width: 100, height: 100, ...over });
    const at = { x: 130, y: 140 }, box = { ...at, width: 20, height: 20 };
    expect(drawTarget(card(), "page1", at, box)).toEqual({ parentId: "c", x: 10, y: 10, room: 90 });
    for (const over of [{ locked: true }, { autoLayout: { direction: "horizontal" } as NodeLite["autoLayout"] }]) {
      expect(drawTarget(card(over), "page1", at, box)).toEqual({ parentId: "a", x: 30, y: 40, room: 170 });
    }
    // Begun on the card and drawn mostly out of it.
    expect(drawTarget(card(), "page1", at, { ...at, width: 20, height: 220 }).parentId).toBe("a");
  });

  it("of two overlapping screens the one on top takes it", () => {
    const two = scene(frame("a", 100, 100), frame("b", 120, 120));
    expect(drawTarget(two, "page1", { x: 150, y: 160 }, { x: 150, y: 160, width: 10, height: 10 }))
      .toEqual({ parentId: "b", x: 30, y: 40, room: 170 });
  });
});

describe("screenDropOps", () => {
  const rect = (id: string, parentId: string, x: number, y: number): NodeLite => ({
    ...frame(id, x, y), parentId, kind: "rect", width: 40, height: 40,
  });
  const summary = (ops: ReturnType<typeof screenDropOps>) => ops.map((op) =>
    op.kind.case === "reparentNode" ? `reparent ${op.kind.value.id} -> ${op.kind.value.newParentId}`
      : op.kind.case === "setProps" ? `move ${op.kind.value.id} ${op.kind.value.patch?.x},${op.kind.value.patch?.y}` : op.kind.case);

  it("dropped on a screen, a shape from the page becomes its child, in the screen's coordinates", () => {
    const s = scene(frame("a", 100, 100), rect("r", "page1", 600, 600));
    expect(summary(screenDropOps(s, { r: { x: 150, y: 200 } }))).toEqual(["reparent r -> a", "move r 50,100"]);
  });

  it("dragged off its screen, a shape goes back to the page, where it was left", () => {
    const s = scene(frame("a", 100, 100), rect("r", "a", 10, 10));
    expect(summary(screenDropOps(s, { r: { x: 400, y: 10 } }))).toEqual(["reparent r -> page1", "move r 500,110"]);
  });

  it("from one screen to another", () => {
    const s = scene(frame("a", 100, 100), frame("b", 400, 100), rect("r", "a", 10, 10));
    expect(summary(screenDropOps(s, { r: { x: 320, y: 20 } }))).toEqual(["reparent r -> b", "move r 20,20"]);
  });

  it("moved within the same parent, nothing is added", () => {
    const s = scene(frame("a", 100, 100), rect("r", "a", 10, 10), rect("p", "page1", 600, 600));
    expect(screenDropOps(s, { r: { x: 60, y: 60 }, p: { x: 700, y: 700 } })).toEqual([]);
  });

  it("a screen dragged over another is not swallowed, and its children stay with it", () => {
    const s = scene(frame("a", 100, 100), frame("b", 400, 100), rect("r", "b", 10, 10));
    expect(screenDropOps(s, { b: { x: 120, y: 120 } })).toEqual([]);
    expect(screenDropOps(s, { b: { x: 120, y: 120 }, r: { x: 10, y: 10 } })).toEqual([]);
  });

  it("two shapes dropped together stack in order on top of what the screen holds", () => {
    const s = scene(frame("a", 100, 100), rect("old", "a", 0, 0), rect("r1", "page1", 600, 600), rect("r2", "page1", 700, 600));
    const ops = screenDropOps(s, { r1: { x: 150, y: 150 }, r2: { x: 160, y: 160 } }).filter((o) => o.kind.case === "reparentNode");
    const keys = ops.map((o) => (o.kind.case === "reparentNode" ? o.kind.value.orderKey : ""));
    expect(keys[0] > "old").toBe(true);
    expect(keys[1] > keys[0]).toBe(true);
  });

  const card = (over: Partial<NodeLite> = {}) => ({ ...frame("c", 20, 30), parentId: "a", width: 100, height: 100, ...over });

  it("dropped on a card in a screen, a shape becomes part of the card, and leaves it again", () => {
    const s = scene(frame("a", 100, 100), card(), rect("r", "a", 10, 300));
    expect(summary(screenDropOps(s, { r: { x: 40, y: 50 } }))).toEqual(["reparent r -> c", "move r 20,20"]);
    const within = scene(frame("a", 100, 100), card(), rect("r", "c", 20, 20));
    expect(screenDropOps(within, { r: { x: 50, y: 50 } })).toEqual([]);
    expect(summary(screenDropOps(within, { r: { x: 20, y: 200 } }))).toEqual(["reparent r -> a", "move r 40,230"]);
    expect(summary(screenDropOps(within, { r: { x: 500, y: 0 } }))).toEqual(["reparent r -> page1", "move r 620,130"]);
  });

  it("what does not fit in the card lies on it, and so does what is dropped with Alt", () => {
    const s = scene(frame("a", 100, 100), card(), { ...rect("r", "a", 10, 300), width: 150 }, rect("t", "a", 10, 300));
    expect(screenDropOps(s, { r: { x: 0, y: 50 } })).toEqual([]);
    expect(screenDropOps(s, { t: { x: 40, y: 50 } }, true)).toEqual([]);
    // An auto layout has its own way in, which says between whom.
    const row = scene(frame("a", 100, 100), card({ autoLayout: { direction: "horizontal" } as NodeLite["autoLayout"] }), rect("t", "a", 10, 300));
    expect(screenDropOps(row, { t: { x: 40, y: 50 } })).toEqual([]);
  });

  it("a button, a card, a group go from one screen to the other: they stayed in the first, which cut them away", () => {
    const s = scene(frame("a", 100, 100), frame("b", 400, 100), card(),
      { ...frame("g", 0, 0), parentId: "a", kind: "group", width: 0, height: 0 }, rect("k", "g", 20, 200));
    expect(summary(screenDropOps(s, { c: { x: 320, y: 30 } }))).toEqual(["reparent c -> b", "move c 20,30"]);
    expect(summary(screenDropOps(s, { g: { x: 300, y: 0 } }))).toEqual(["reparent g -> b", "move g 0,0"]);
    // What is inside the group is moved within it.
    expect(screenDropOps(s, { k: { x: 320, y: 200 } })).toEqual([]);
  });

  it("a small frame beside a screen enters it; a step of a flow does not, however small", () => {
    const small = (meta?: Record<string, string>) => scene(frame("a", 100, 100), { ...frame("i", 600, 600), width: 40, height: 40, meta });
    expect(summary(screenDropOps(small(), { i: { x: 150, y: 200 } }))).toEqual(["reparent i -> a", "move i 50,100"]);
    expect(screenDropOps(small({ "flow.kind": "decision" }), { i: { x: 150, y: 200 } })).toEqual([]);
  });
});
