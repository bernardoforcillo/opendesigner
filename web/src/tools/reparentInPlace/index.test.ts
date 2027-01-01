import { describe, expect, it } from "vitest";
import { localToWorld } from "@/canvas/transform";
import { applyOp } from "@/store/applyOp";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { reparentInPlaceOps } from "@/tools/reparentInPlace";

const box = (id: string, parentId: string, x: number, y: number, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: "a0", name: id, visible: true, opacity: 1, x, y, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
});
const sceneOf = (...nodes: NodeLite[]): SceneState => {
  const s = emptyScene("d", "t");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const moved = (s: SceneState, to: string) => reparentInPlaceOps(s, [{ id: "r", orderKey: "a5" }], to).reduce(applyOp, s);

describe("a layer put in another container", () => {
  it("stays where it is seen", () => {
    const s = sceneOf(box("a", "page1", 100, 100), box("b", "page1", 90, 110, { width: 200, height: 200 }), box("r", "a", 10, 20));
    expect(moved(s, "b").nodes.at("r")).toMatchObject({ parentId: "b", x: 20, y: 10, rotation: 0 });
    expect(moved(s, "page1").nodes.at("r")).toMatchObject({ parentId: "page1", x: 110, y: 120 });
  });

  // Left where it was seen it would be out of the frame, cut away.
  it("in a frame that is elsewhere takes the place it had in its own, or the middle", () => {
    const s = sceneOf(box("a", "page1", 0, 0, { width: 400, height: 800 }), box("b", "page1", 500, 0, { width: 400, height: 800 }),
      box("small", "page1", 1000, 0, { width: 200, height: 200 }), box("r", "a", 20, 700), box("g", "page1", 0, 900, { kind: "group", width: 0, height: 0 }),
      box("in", "g", 30, 50));
    expect(moved(s, "b").nodes.at("r")).toMatchObject({ parentId: "b", x: 20, y: 700 });
    expect(moved(s, "small").nodes.at("r")).toMatchObject({ parentId: "small", x: 50, y: 80 });
    const group = reparentInPlaceOps(s, [{ id: "g", orderKey: "a5" }], "small").reduce(applyOp, s).nodes.at("g");
    expect([group.x + 30, group.y + 50]).toEqual([50, 80]);
  });

  it("several keep the distances between them", () => {
    const s = sceneOf(box("a", "page1", 0, 0, { width: 400, height: 800 }), box("small", "page1", 1000, 0, { width: 200, height: 200 }),
      box("t", "a", 20, 600), box("u", "a", 20, 660));
    const after = reparentInPlaceOps(s, [{ id: "t", orderKey: "a5" }, { id: "u", orderKey: "a4" }], "small").reduce(applyOp, s);
    expect(after.nodes.at("t")).toMatchObject({ parentId: "small", x: 50, y: 50 });
    expect(after.nodes.at("u")).toMatchObject({ parentId: "small", x: 50, y: 110 });
    // Too far apart to be all in it: seen, each in a place of its own.
    const far = { ...s, nodes: s.nodes.set("t", box("t", "a", 20, 100)) };
    const apart = reparentInPlaceOps(far, [{ id: "t", orderKey: "a5" }, { id: "u", orderKey: "a4" }], "small").reduce(applyOp, far);
    expect(apart.nodes.at("t")).toMatchObject({ x: 20, y: 100 });
    expect(apart.nodes.at("u")).toMatchObject({ x: 50, y: 80 });
  });

  it("is not moved when the two spaces are the same, nor in an auto layout, which places it", () => {
    const s = sceneOf(box("g", "page1", 0, 0, { kind: "group", width: 0, height: 0 }), box("r", "page1", 10, 20),
      box("row", "page1", 300, 0, { autoLayout: { direction: "horizontal" } as NodeLite["autoLayout"] }));
    expect(reparentInPlaceOps(s, [{ id: "r", orderKey: "a5" }], "g")).toHaveLength(1);
    expect(reparentInPlaceOps(s, [{ id: "r", orderKey: "a5" }], "row")).toHaveLength(1);
  });

  it("keeps its turn out of a turned frame", () => {
    const s = sceneOf(box("a", "page1", 100, 100, { rotation: 90 }), box("r", "a", 0, 0));
    const before = localToWorld(s, "a", 50, 20), after = moved(s, "page1");
    const n = after.nodes.at("r");
    expect(n.rotation).toBeCloseTo(90);
    expect(n.x + 50).toBeCloseTo(before.x);
    expect(n.y + 20).toBeCloseTo(before.y);
  });
});
