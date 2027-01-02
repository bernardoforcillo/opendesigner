import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { colorsIn, recolorOps } from "@/store/colorsIn";
import { emptyScene, type FillLite, type NodeLite, type SceneState } from "@/store/types";

const blue: FillLite = { r: 0, g: 0, b: 1, a: 1 }, red = { r: 1, g: 0, b: 0 }, white: FillLite = { r: 1, g: 1, b: 1, a: 1 };
const node = (id: string, parentId: string, over: Partial<NodeLite>): NodeLite => ({
  id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
function scene(): SceneState {
  const s = emptyScene("d", "d");
  s.variables = { v: { id: "v" } as never };
  s.paintStyles = { st: { id: "st", name: "Brand", paints: [blue] } };
  for (const n of [
    node("screen", "page1", { kind: "frame", fills: [white] }),
    node("button", "screen", { fills: [{ ...blue, a: 0.5 }] }),
    node("outline", "screen", { strokes: [{ color: blue, weight: 2, align: "inside" }] }),
    node("bound", "screen", { fills: [blue], bindings: { "fills.0": "v" } }),
    node("styled", "screen", { fills: [blue], fillStyleId: "st" }),
    node("none", "screen", { fills: [{ r: 0, g: 0, b: 0, a: 0 }] }),
    node("outside", "page1", { fills: [blue] }),
  ]) s.nodes = s.nodes.set(n.id, n);
  return s;
}

describe("the colours of a selection", () => {
  it("counts the plain colours of the layers inside, the most used first", () => {
    expect(colorsIn(scene(), ["screen"]).map((c) => [c.hex, c.layers])).toEqual([["#0000FF", 2], ["#FFFFFF", 1]]);
    // A layer inside another selected one is not counted twice.
    expect(colorsIn(scene(), ["button", "screen"])[0].layers).toBe(2);
  });

  it("changes one everywhere in it, and each paint keeps its opacity and its thickness", () => {
    const s = scene();
    const after = recolorOps(s, ["screen"], "#0000FF", red).reduce(applyOp, s);
    expect(after.nodes.at("button").fills).toEqual([{ ...red, a: 0.5 }]);
    expect(after.nodes.at("outline").strokes[0]).toMatchObject({ color: { ...red, a: 1 }, weight: 2, align: "inside" });
    for (const id of ["bound", "styled", "outside", "screen"]) expect(after.nodes.at(id).fills).toEqual(s.nodes.at(id).fills);
  });
});
