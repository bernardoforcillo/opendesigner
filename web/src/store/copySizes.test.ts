import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { withCopySizes } from "@/store/copySizes";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { makeSetPropsOp } from "@/tools/ops";

const box = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "p", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
});

function scene(...nodes: NodeLite[]): SceneState {
  const s = emptyScene("d", "u");
  s.pages = [{ id: "p", name: "One" }];
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  s.components = { c: { rootNodeId: "m", name: "Button" } };
  return s;
}
const copy = (id: string, over: Partial<NodeLite> = {}) => box(id, { kind: "instance", instance: { componentId: "c", overrides: [] }, ...over });

describe("withCopySizes", () => {
  it("resizes the copies of the component a gesture resizes, and nothing else", () => {
    const s = scene(box("m"), box("other"), copy("i"), copy("filled", { layoutSizingX: "fill", width: 300 }));
    const ops = [makeSetPropsOp("m", { width: 260 }, ["width"])];
    const next = withCopySizes(s, ops).reduce(applyOp, s);
    expect(next.nodes.at("i")!.width).toBe(260);
    expect(next.nodes.at("filled")!.width).toBe(300);
    const moved = [makeSetPropsOp("m", { x: 5 }, ["x"])];
    expect(withCopySizes(s, moved)).toBe(moved);
    const elsewhere = [makeSetPropsOp("other", { width: 9 }, ["width"])];
    expect(withCopySizes(s, elsewhere)).toBe(elsewhere);
  });
});
