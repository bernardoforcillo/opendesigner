import { beforeEach, describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { enableAutoLayoutOps } from "@/tools/enableAutoLayout";
import { wrapSelectionInFrame } from "@/tools/wrapFrame";

const box = (id: string, x: number, y: number, width: number, height: number, orderKey: string): NodeLite => ({
  id, parentId: "f", orderKey, name: id, visible: true, opacity: 1, x, y, width, height, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
});
const sceneOf = (...kids: NodeLite[]): SceneState => {
  const s = emptyScene("d", "t");
  for (const n of [{ ...box("f", 100, 50, 200, 300, "a0"), kind: "frame" as const, parentId: "page1" }, ...kids]) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const places = (s: SceneState) => Object.fromEntries(childrenOf(s, "f").map((n) => [n.id, [n.x, n.y]]));

describe("turning auto layout on for a frame", () => {
  it("keeps a column a column, in place, whatever the order it was drawn in", () => {
    const s = sceneOf(box("low", 20, 120, 60, 40, "a1"), box("high", 20, 30, 100, 40, "a2"));
    const out = enableAutoLayoutOps(s, ["f"]).reduce(applyOp, s);
    expect(places(out)).toEqual({ high: [20, 30], low: [20, 120] });
    expect(out.nodes.at("f")).toMatchObject({ width: 200, height: 300, autoLayout: { direction: "vertical", spacing: 50, paddingLeft: 20, paddingTop: 30 } });
  });

  it("keeps a row lined up on its middle", () => {
    const s = sceneOf(box("icon", 10, 30, 20, 20, "a1"), box("label", 40, 20, 80, 40, "a2"));
    const out = enableAutoLayoutOps(s, ["f"]).reduce(applyOp, s);
    expect(places(out)).toEqual({ icon: [10, 30], label: [40, 20] });
    expect(out.nodes.at("f")!.autoLayout).toMatchObject({ direction: "horizontal", crossAlign: "center" });
  });

  it("gives an empty frame the default, and leaves one that has it alone", () => {
    const s = sceneOf();
    const out = enableAutoLayoutOps(s, ["f"]).reduce(applyOp, s);
    expect(out.nodes.at("f")!.autoLayout).toMatchObject({ direction: "horizontal", spacing: 8 });
    expect(enableAutoLayoutOps(out, ["f"])).toEqual([]);
  });
});

describe("Shift+A", () => {
  beforeEach(() => useScene.setState({ gesture: null, undoStack: [], redoStack: [] }));
  const sent = (s: SceneState, selection: string[]) => {
    useScene.getState().setScene(s);
    useScene.setState({ selection });
    wrapSelectionInFrame(true);
    return useScene.getState().scene!;
  };

  // It put the frame inside a second one, which nobody had asked for.
  it("on one frame gives that frame auto layout, and on anything else wraps it", () => {
    const s = sceneOf(box("a", 10, 10, 20, 20, "a1"), box("b", 10, 60, 20, 20, "a2"));
    const one = sent(s, ["f"]);
    expect(one.nodes.size).toBe(3);
    expect(one.nodes.at("f")!.autoLayout?.direction).toBe("vertical");
    expect(sent(s, ["a", "b"]).nodes.size).toBe(4);
  });
});
