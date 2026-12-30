import { nodesOf } from "@/store/nodeMap";
import { describe, it, expect } from "vitest";
import { applyOp } from "@/store/applyOp";
import { emptyScene } from "@/store/types";
import type { NodeLite, SceneState } from "@/store/types";
import {
  fillKindOf, fillKindOps, gradientAngleOf, gradientAngleOps, gradientStopOps, imagePaintOps, addGradientStopOps, removeGradientStopOps, gradientStopPositionOps, meshPointOps, meshSizeOps,
} from "@/ui/gradientOps";

function sceneWith(over: Partial<NodeLite> = {}): SceneState {
  const n: NodeLite = {
    id: "a", parentId: "page1", orderKey: "a0", name: "a", visible: true, opacity: 1,
    x: 0, y: 0, width: 100, height: 100, rotation: 0,
    fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
    ...over,
  };
  const s = emptyScene("d", "t");
  return { ...s, nodes: nodesOf({ a: n }) };
}

function run(s: SceneState, ops: ReturnType<typeof fillKindOps>): NodeLite {
  return ops.reduce(applyOp, s).nodes.at("a");
}

describe("gradientOps", () => {
  it("solid -> linear: starts from the color and ends transparent", () => {
    const s = sceneWith();
    const n = run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear"));
    expect(fillKindOf(n.fills[0])).toBe("linear");
    expect(n.fills[0].gradient?.stops.map((st) => st.color.a)).toEqual([1, 0]);
    expect(n.fills[0].gradient).toMatchObject({ x1: 0.5, y1: 0, x2: 0.5, y2: 1 });
  });

  it("linear -> radial keeps the stops and redoes the geometry", () => {
    let s = sceneWith();
    s = { ...s, nodes: nodesOf({ a: run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear")) }) };
    const n = run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "radial"));
    expect(n.fills[0].gradient?.kind).toBe("radial");
    expect(n.fills[0].gradient?.stops).toHaveLength(2);
    expect(n.fills[0].gradient).toMatchObject({ x1: 0.5, y1: 0.5, x2: 1, y2: 0.5 });
  });

  it("gradient -> solid keeps the first stop; same type = no op", () => {
    let s = sceneWith();
    s = { ...s, nodes: nodesOf({ a: run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear")) }) };
    expect(fillKindOps(["a"], (id) => s.nodes.at(id), "linear")).toEqual([]);
    const n = run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "solid"));
    expect(n.fills[0]).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it("the node's other fills survive", () => {
    const extra = { r: 0, g: 1, b: 0, a: 1 };
    const s = sceneWith({ fills: [{ r: 1, g: 0, b: 0, a: 1 }, extra] });
    const n = run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear"));
    expect(n.fills).toHaveLength(2);
    expect(n.fills[1]).toEqual(extra);
  });

  it("a gradient given to a shape without a fill can be seen", () => {
    const s = sceneWith({ fills: [{ r: 0, g: 0, b: 0, a: 0 }] });
    expect(run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear")).fills[0].gradient?.stops[0].color.a).toBe(1);
  });

  it("a stop's color: changes RGB and keeps the stop's alpha; one that could not be seen becomes opaque", () => {
    let s = sceneWith({ fills: [{ r: 1, g: 0, b: 0, a: 0.5 }] });
    s = { ...s, nodes: nodesOf({ a: run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear")) }) };
    const n = run(s, gradientStopOps(["a"], (id) => s.nodes.at(id), 1, { r: 0, g: 0, b: 1 }));
    expect(n.fills[0].gradient?.stops[1].color).toEqual({ r: 0, g: 0, b: 1, a: 1 });
    const from = run(s, gradientStopOps(["a"], (id) => s.nodes.at(id), 0, { r: 0, g: 0, b: 1 }));
    expect(from.fills[0].gradient?.stops[0].color).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(gradientStopOps(["a"], (id) => s.nodes.at(id), 5, { r: 0, g: 0, b: 1 })).toEqual([]);
  });

  it("angle: 0 = left->right, 90 = top->bottom, and reads back the same", () => {
    let s = sceneWith();
    s = { ...s, nodes: nodesOf({ a: run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear")) }) };
    const h = run(s, gradientAngleOps(["a"], (id) => s.nodes.at(id), 0));
    expect(h.fills[0].gradient?.x1).toBeCloseTo(0);
    expect(h.fills[0].gradient?.x2).toBeCloseTo(1);
    expect(h.fills[0].gradient?.y1).toBeCloseTo(0.5);
    expect(gradientAngleOf(h.fills[0])).toBe(0);
    const d = run(s, gradientAngleOps(["a"], (id) => s.nodes.at(id), 45));
    expect(gradientAngleOf(d.fills[0])).toBe(45);
  });

  it("several stops: add, move and remove keep them sorted, and a gradient keeps two", () => {
    let s = sceneWith();
    s = { ...s, nodes: nodesOf({ a: run(s, fillKindOps(["a"], (id) => s.nodes.at(id), "linear")) }) };
    const L = (st: typeof s) => (id: string) => st.nodes.at(id);
    let n = run(s, addGradientStopOps(["a"], L(s)));
    expect(n.fills[0].gradient?.stops.map((x) => x.position)).toEqual([0, 0.5, 1]);
    s = { ...s, nodes: nodesOf({ a: n }) };
    n = run(s, gradientStopPositionOps(["a"], L(s), 1, 2));
    expect(n.fills[0].gradient?.stops.map((x) => x.position)).toEqual([0, 1, 1]);
    n = run(s, removeGradientStopOps(["a"], L(s), 1));
    expect(n.fills[0].gradient?.stops).toHaveLength(2);
    s = { ...s, nodes: nodesOf({ a: n }) };
    expect(removeGradientStopOps(["a"], L(s), 0)).toEqual([]);
  });

  it("the same ops edit the first STROKE's paint, keeping its weight and alignment", () => {
    let s = sceneWith();
    const withStroke = { ...s.nodes.at("a"), strokes: [{ color: { r: 1, g: 0, b: 0, a: 1 }, weight: 6, align: "inside" as const }] };
    s = { ...s, nodes: nodesOf({ a: withStroke }) };
    const L = (st: typeof s) => (id: string) => st.nodes.at(id);
    let n = run(s, fillKindOps(["a"], L(s), "linear", "stroke"));
    expect(n.strokes[0]).toMatchObject({ weight: 6, align: "inside" });
    expect(n.strokes[0].color.gradient?.kind).toBe("linear");
    expect(n.fills).toEqual(s.nodes.at("a").fills);
    s = { ...s, nodes: nodesOf({ a: n }) };
    n = run(s, addGradientStopOps(["a"], L(s), "stroke"));
    expect(n.strokes[0].color.gradient?.stops).toHaveLength(3);
    s = { ...s, nodes: nodesOf({ a: n }) };
    n = run(s, gradientAngleOps(["a"], L(s), 90, "stroke"));
    expect(n.strokes[0].color.gradient).toMatchObject({ y2: expect.closeTo(1, 5) });
  });

  it("image paints: set from a hash, change the mode, back to a flat color; nothing without a hash", () => {
    let s = sceneWith();
    const L = (st: typeof s) => (id: string) => st.nodes.at(id);
    const hash = "e".repeat(64);
    expect(imagePaintOps(["a"], L(s), { mode: "fit" })).toEqual([]);
    let n = run(s, imagePaintOps(["a"], L(s), { assetHash: hash }));
    expect(n.fills[0].image).toEqual({ assetHash: hash, mode: "fill" });
    expect(fillKindOf(n.fills[0])).toBe("image");
    s = { ...s, nodes: nodesOf({ a: n }) };
    n = run(s, imagePaintOps(["a"], L(s), { mode: "tile" }));
    expect(n.fills[0].image).toEqual({ assetHash: hash, mode: "tile" });
    expect(imagePaintOps(["a"], L(s), { mode: "fill" })).toEqual([]);
    expect(run(s, fillKindOps(["a"], L(s), "solid")).fills[0].image).toBeUndefined();
    expect(run(s, fillKindOps(["a"], L(s), "linear")).fills[0].gradient?.kind).toBe("linear");
  });

  it("mesh paints: made from the fill, a point's color changes, the grid resizes, back to flat keeps the average", () => {
    let s = sceneWith();
    const L = (st: typeof s) => (id: string) => st.nodes.at(id);
    let n = run(s, fillKindOps(["a"], L(s), "mesh", "fill"));
    expect(fillKindOf(n.fills[0])).toBe("mesh");
    expect(n.fills[0].mesh).toMatchObject({ rows: 3, cols: 3 });
    expect(n.fills[0].mesh!.colors).toHaveLength(9);
    s = { ...s, nodes: nodesOf({ a: n }) };
    n = run(s, meshPointOps(["a"], L(s), 4, { r: 0, g: 0, b: 1 }));
    expect(n.fills[0].mesh!.colors[4]).toMatchObject({ r: 0, g: 0, b: 1 });
    expect(meshPointOps(["a"], L(s), 99, { r: 0, g: 0, b: 1 })).toEqual([]);
    s = { ...s, nodes: nodesOf({ a: n }) };
    n = run(s, meshSizeOps(["a"], L(s), 2, 4));
    expect(n.fills[0].mesh).toMatchObject({ rows: 2, cols: 4 });
    expect(n.fills[0].mesh!.colors).toHaveLength(8);
    expect(meshSizeOps(["a"], L(s), 3, 3)).toEqual([]);
    s = { ...s, nodes: nodesOf({ a: n }) };
    expect(meshSizeOps(["a"], L(s), 2, 4)).toEqual([]);
    const flat = run(s, fillKindOps(["a"], L(s), "solid"));
    expect(flat.fills[0].mesh).toBeUndefined();
    expect(flat.fills[0].a).toBe(1);
  });
});

describe("angular and diamond gradients", () => {
  const L = (s: SceneState) => (id: string) => s.nodes.at(id);
  it("a solid becomes an angular gradient centered, 0% pointing right; the stops are kept switching to diamond", () => {
    let s = sceneWith();
    const n = run(s, fillKindOps(["a"], L(s), "angular"));
    expect(fillKindOf(n.fills[0])).toBe("angular");
    expect(n.fills[0].gradient).toMatchObject({ x1: 0.5, y1: 0.5, x2: 1, y2: 0.5 });
    s = { ...s, nodes: nodesOf({ a: n }) };
    const d = run(s, fillKindOps(["a"], L(s), "diamond"));
    expect(d.fills[0].gradient?.kind).toBe("diamond");
    expect(d.fills[0].gradient?.stops).toHaveLength(2);
  });

  it("the angle of an angular gradient turns the 0% direction in world units, on a non-square box", () => {
    let s = sceneWith({ width: 200, height: 100 });
    s = { ...s, nodes: nodesOf({ a: run(s, fillKindOps(["a"], L(s), "angular")) }) };
    const n = run(s, gradientAngleOps(["a"], L(s), 90));
    const g = n.fills[0].gradient!;
    expect(g.x2).toBeCloseTo(g.x1, 6);
    expect(g.y2).toBeCloseTo(g.y1 + 0.5, 6); // half the short side, down
    expect(gradientAngleOf(n.fills[0], { width: 200, height: 100 })).toBe(90);
  });
});
