import { describe, expect, it } from "vitest";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { applyOp } from "@/store/applyOp";
import { screenDropOps } from "@/tools/drawParent";
import { enterLayoutDrop } from "@/tools/layoutDrop";
import { componentDrop, instanceSpot } from "@/tools/placeInstance";

const box = (id: string, parentId: string, x: number, y: number, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: "a0", name: id, visible: true, opacity: 1, x, y, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
});
const sceneOf = (...nodes: NodeLite[]): SceneState => {
  const s = emptyScene("d", "t");
  s.pages = [{ id: "p1", name: "One" }, { id: "p2", name: "Two" }];
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  s.components = { c: { name: "Button", rootNodeId: "main" } };
  return s;
};
const VIEW = { x: 0, y: 0, width: 800, height: 600 };

describe("where an instance lands", () => {
  // It landed 20 px down and right of the component, and covered it.
  it("beside its component when that is in view, past what already stands there", () => {
    expect(instanceSpot(sceneOf(box("main", "p1", 100, 100)), "c", "p1", VIEW)).toEqual({ x: 220, y: 100 });
    expect(instanceSpot(sceneOf(box("main", "p1", 100, 100), box("i", "p1", 220, 100)), "c", "p1", VIEW)).toEqual({ x: 340, y: 100 });
  });

  it("below it when there is no room beside it", () => {
    expect(instanceSpot(sceneOf(box("main", "p1", 690, 100)), "c", "p1", VIEW)).toEqual({ x: 690, y: 160 });
  });

  it("one step aside, on top of what is there, when neither is in view", () => {
    const big = { width: 780, height: 580 };
    expect(instanceSpot(sceneOf(box("main", "p1", 10, 10, big)), "c", "p1", VIEW)).toEqual({ x: 30, y: 30 });
    expect(instanceSpot(sceneOf(box("main", "p1", 10, 10, big), box("i", "p1", 30, 30, big)), "c", "p1", VIEW)).toEqual({ x: 50, y: 50 });
  });

  // It took the component's coordinates, wherever the component was.
  it("in the middle of the view when the component is far away or on another page", () => {
    expect(instanceSpot(sceneOf(box("main", "p1", 9000, 9000)), "c", "p1", VIEW)).toEqual({ x: 350, y: 280 });
    expect(instanceSpot(sceneOf(box("main", "p1", 100, 100)), "c", "p2", VIEW)).toEqual({ x: 350, y: 280 });
  });

  it("counts where a component inside a frame really is, and lands outside the frame", () => {
    const s = sceneOf(box("f", "p1", 300, 200, { width: 300, height: 200 }), box("main", "f", 10, 10));
    expect(instanceSpot(s, "c", "p1", VIEW)).toEqual({ x: 620, y: 210 });
  });

  it("centres a grouped component by what it shows", () => {
    const s = sceneOf(box("main", "p1", 0, 0, { kind: "group", width: 0, height: 0 }), box("a", "main", 50, 50));
    expect(instanceSpot(s, "c", "p2", VIEW)).toEqual({ x: 300, y: 230 });
  });
});

describe("a component dragged from the panel", () => {
  const screen = box("s", "p1", 0, 0, { width: 400, height: 800 });
  const drop = (s: SceneState, x: number, y: number, free = false) => {
    const d = componentDrop(s, "c", "p1", { x, y }, free)!;
    const n = d.ops.reduce(applyOp, s).nodes.get(d.node.id)!;
    return { parentId: n.parentId, x: n.x, y: n.y, entry: d.entry };
  };

  it("lands with its middle under the pointer, in the screen or the card that is there", () => {
    const s = sceneOf(box("main", "p1", 900, 0), screen, box("card", "s", 20, 300, { width: 300, height: 200 }));
    expect(drop(s, 200, 120)).toMatchObject({ parentId: "s", x: 150, y: 100 });
    expect(drop(s, 200, 400)).toMatchObject({ parentId: "card", x: 130, y: 80 });
    expect(drop(s, 200, 400, true)).toMatchObject({ parentId: "s", x: 150, y: 380 });
    expect(drop(s, 600, 400)).toMatchObject({ parentId: "p1", x: 550, y: 380 });
  });

  it("enters the row it is dropped on, and a grouped one is centred by what it shows", () => {
    const row = box("row", "s", 20, 300, { width: 300, height: 100, autoLayout: { direction: "horizontal" } as NodeLite["autoLayout"] });
    expect(drop(sceneOf(box("main", "p1", 900, 0), screen, row), 100, 350)).toMatchObject({ parentId: "row", entry: { frameId: "row", index: 0 } });
    const group = sceneOf(box("main", "p1", 900, 0, { kind: "group", width: 0, height: 0 }), box("a", "main", 50, 50), screen);
    expect(drop(group, 200, 120)).toMatchObject({ parentId: "s", x: 100, y: 50 });
  });

  // The component would contain itself, without end.
  it("does not go into its own component, nor does an instance dragged there", () => {
    const s = sceneOf(box("main", "s", 20, 300, { width: 300, height: 200, autoLayout: { direction: "horizontal" } as NodeLite["autoLayout"] }), screen,
      box("in", "main", 10, 10, { width: 200, height: 150 }));
    expect(drop(s, 150, 400)).toMatchObject({ parentId: "s", entry: null });
    const made = componentDrop(s, "c", "p1", { x: 800, y: 100 })!;
    const there = made.ops.reduce(applyOp, s), id = made.node.id;
    expect(enterLayoutDrop(there, [id], { x: 150, y: 400 })).toBeNull();
    const ops = screenDropOps(there, { [id]: { x: 0, y: 300 } });
    expect(ops.flatMap((o) => (o.kind.case === "reparentNode" ? o.kind.value.newParentId : []))).toEqual(["s"]);
  });
});
