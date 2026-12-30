import { beforeEach, describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { copiesKept } from "@/tools/keepCopies";
import { removeInOneStep, removeOps } from "@/tools/tableOps";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const box = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "p", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const copy = (id: string, componentId: string, over: Partial<NodeLite> = {}) =>
  box(id, { kind: "instance", fills: [], instance: { componentId, overrides: [] }, ...over });

function scene(...nodes: NodeLite[]): SceneState {
  const s = emptyScene("d", "u");
  s.pages = [{ id: "p", name: "One" }, { id: "q", name: "Two" }];
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
}

describe("deleting a main component", () => {
  let s: SceneState;
  beforeEach(() => {
    // Card holds a Button: with both gone, a copy of Card must not keep a copy of nothing.
    s = scene(box("button", { width: 120 }), box("card", { kind: "frame" }), copy("inside", "b", { parentId: "card" }),
      copy("c1", "b", { parentId: "q", x: 7 }), copy("c2", "k", { x: 9 }));
    s.components = { b: { rootNodeId: "button", name: "Button" }, k: { rootNodeId: "card", name: "Card" } };
  });

  it("leaves its copies as ordinary layers, on every page, as large as they were drawn", () => {
    const next = removeOps(s, ["button"]).reduce(applyOp, s);
    expect(next.nodes.at("button")).toBeUndefined();
    expect(next.nodes.at("c1")).toMatchObject({ kind: "rect", parentId: "q", x: 7, width: 120, fills: [{ r: 1 }] });
    expect(next.nodes.at("inside")).toMatchObject({ kind: "rect", parentId: "card" });
    expect(next.nodes.at("c2")!.kind).toBe("instance");
    expect(copiesKept(s, ["button"])).toBe(2);
  });

  it("settles a copy of a component that held one of the deleted component", () => {
    const next = removeOps(s, ["card", "button"]).reduce(applyOp, s);
    expect(next.nodes.at("c2")!.kind).toBe("frame");
    expect([...next.nodes.values()].filter((n) => n.instance)).toEqual([]);
  });

  it("deletes a copy, or a plain layer, and nothing more", () => {
    expect(removeOps(s, ["c1"])).toHaveLength(1);
    expect(copiesKept(s, ["c1"])).toBe(0);
  });

  it("says so, and one undo brings everything back", () => {
    const sync = new FakeSync();
    useScene.setState({ gesture: null, selection: [], undoStack: [], redoStack: [], notice: null });
    useScene.getState().setSync(sync);
    useScene.getState().setScene(s);
    removeInOneStep(s, ["button"]);
    expect(useScene.getState().notice).toBe("The component is gone. Its 2 copies are now ordinary layers.");
    expect(useScene.getState().undoStack).toHaveLength(1);
    useScene.getState().undo();
    expect(useScene.getState().scene!.nodes.at("c1")!.kind).toBe("instance");
    expect(useScene.getState().scene!.nodes.at("button")).toBeDefined();
  });
});
