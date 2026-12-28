import { describe, expect, it } from "vitest";
import { drawTarget } from "@/tools/drawParent";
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
      .toEqual({ parentId: "a", x: 50, y: 60 });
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

  it("of two overlapping screens the one on top takes it", () => {
    const two = scene(frame("a", 100, 100), frame("b", 120, 120));
    expect(drawTarget(two, "page1", { x: 150, y: 160 }, { x: 150, y: 160, width: 10, height: 10 }))
      .toEqual({ parentId: "b", x: 30, y: 40 });
  });
});
