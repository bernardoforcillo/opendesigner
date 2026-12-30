import { describe, expect, it } from "vitest";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { instanceSpot } from "@/tools/placeInstance";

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
