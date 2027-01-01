import { describe, expect, it } from "vitest";
import { contentWorldBounds } from "@/store/groups";
import { applyOp } from "@/store/applyOp";
import { emptyScene, type NodeLite } from "@/store/types";
import { groupSizeOps } from "@/tools/resizeNodes";

const node = (id: string, over: Partial<NodeLite>): NodeLite => ({
  id, name: id, parentId: "page1", orderKey: "a0", kind: "rect", x: 0, y: 0, width: 10, height: 10, rotation: 0, opacity: 1,
  visible: true, locked: false, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, ...over,
}) as NodeLite;

const sceneOf = (...nodes: NodeLite[]) => {
  const s = emptyScene("d", "D");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
};

describe("groupSizeOps", () => {
  it("stretches the content, inner groups included, and keeps the top left corner", () => {
    const s = sceneOf(
      node("g", { kind: "group", x: 5, y: 5, width: 0, height: 0 }),
      node("in", { kind: "group", parentId: "g", x: 20, y: 0, width: 0, height: 0 }),
      node("a", { parentId: "g", x: 0, y: 0, width: 20, height: 50 }),
      node("b", { parentId: "in", x: 10, y: 0, width: 20, height: 100 }),
    );
    const after = groupSizeOps(s, "g", "width", 25).reduce(applyOp, s);
    expect(contentWorldBounds(after, after.nodes.at("g")!)).toEqual({ x: 5, y: 5, width: 25, height: 100 });
    const back = groupSizeOps(after, "g", "width", 50).reduce(applyOp, after);
    expect(back.nodes.at("b")).toMatchObject({ x: 10, width: 20, height: 100 });
  });

  it("has nothing to write for an empty group, for the size it has, and for a side of zero", () => {
    const s = sceneOf(
      node("e", { kind: "group", width: 0, height: 0 }),
      node("g", { kind: "group", width: 0, height: 0 }),
      node("line", { parentId: "g", width: 40, height: 0 }),
    );
    expect(groupSizeOps(s, "e", "width", 10)).toEqual([]);
    expect(groupSizeOps(s, "g", "width", 40)).toEqual([]);
    expect(groupSizeOps(s, "g", "height", 40)).toEqual([]);
  });
});
