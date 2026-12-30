import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { childrenOf } from "@/store/tree";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { MASK_GROUP_NAME, toggleMaskOps } from "@/tools/mask";

const box = (id: string, x: number, orderKey: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey, name: id, visible: true, opacity: 1, x, y: 0, width: 50, height: 50, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const sceneOf = (...nodes: NodeLite[]): SceneState => {
  const s = emptyScene("d", "t");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const run = (s: SceneState, selection: string[]) => {
  const res = toggleMaskOps(s, selection)!;
  return { scene: res.ops.reduce(applyOp, s), selection: res.selection };
};
const ids = (s: SceneState, parent: string) => childrenOf(s, parent).map((n) => n.id);

describe("use as mask", () => {
  // Loose on the page, the mask also hid the shape beside it and every shape drawn afterwards.
  it("one shape masks what lies over it, and nothing else", () => {
    const s = sceneOf(box("mask", 0, "a1"), box("photo", 20, "a2"), box("far", 500, "a3"));
    const out = run(s, ["mask"]);
    const g = out.selection[0]!;
    expect(ids(out.scene, g)).toEqual(["mask", "photo"]);
    expect(out.scene.nodes.at(g).name).toBe(MASK_GROUP_NAME);
    expect(out.scene.nodes.at("mask").isMask).toBe(true);
    expect(out.scene.nodes.at("far").parentId).toBe("page1");
  });

  // The circle just drawn is on top and selected: used as a mask it vanished, and the photo stayed whole.
  it("with nothing over it, masks what it was drawn on", () => {
    const s = sceneOf(box("back", 0, "a1"), box("photo", 0, "a2"), box("circle", 20, "a3", { kind: "ellipse" }));
    const out = run(s, ["circle"]);
    const g = out.selection[0]!;
    expect(ids(out.scene, g)).toEqual(["circle", "photo"]);
    expect(out.scene.nodes.at("circle").isMask).toBe(true);
    expect(out.scene.nodes.at("photo").isMask).toBeUndefined();
    expect(ids(out.scene, "page1")).toEqual(["back", g]);

    const inGroup = sceneOf(box("g", 0, "a1", { kind: "group", width: 0, height: 0 }), box("photo", 0, "a1", { parentId: "g" }), box("circle", 9, "a2", { parentId: "g" }));
    expect(ids(run(inGroup, ["circle"]).scene, "g")).toEqual(["circle", "photo"]);
  });

  it("does nothing to a shape with nothing over or under it", () => {
    expect(toggleMaskOps(sceneOf(box("alone", 0, "a1"), box("far", 500, "a2")), ["alone"])).toBeNull();
  });

  it("releasing gives back what there was", () => {
    const s = sceneOf(box("mask", 0, "a1"), box("photo", 20, "a2"));
    const on = run(s, ["mask"]);
    const off = run(on.scene, on.selection);
    expect(ids(off.scene, "page1")).toEqual(["mask", "photo"]);
    expect(off.selection).toEqual(["mask", "photo"]);
    expect(off.scene.nodes.at("mask").isMask).toBeUndefined();
  });

  it("with several, the lowest SHAPE masks the others, even from above a text", () => {
    const s = sceneOf(box("words", 0, "a1", { kind: "text" }), box("low", 0, "a2"), box("top", 20, "a3"));
    const out = run(s, ["top", "low", "words"]);
    expect(ids(out.scene, out.selection[0]!)).toEqual(["low", "words", "top"]);
    expect(childrenOf(out.scene, out.selection[0]!).filter((n) => n.isMask).map((n) => n.id)).toEqual(["low"]);
    expect(toggleMaskOps(s, ["words"])).toBeNull();
  });

  it("inside a group only the shape changes, and the group stays when released", () => {
    const s = sceneOf(box("g", 0, "a1", { kind: "group", width: 0, height: 0 }), box("mask", 0, "a1", { parentId: "g" }), box("photo", 9, "a2", { parentId: "g" }));
    const on = run(s, ["mask"]);
    expect(on.selection).toEqual(["mask"]);
    const off = run(on.scene, ["g"]);
    expect(ids(off.scene, "g")).toEqual(["mask", "photo"]);
    expect(off.scene.nodes.at("mask").isMask).toBeUndefined();
  });
});
