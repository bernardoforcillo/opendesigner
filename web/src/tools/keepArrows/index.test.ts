import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { NodeSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import { hitTest } from "@/renderer/canvasRenderer";
import { applyOp } from "@/store/applyOp";
import { NodeMap } from "@/store/nodeMap";
import { emptyScene, toNodeLite } from "@/store/types";
import type { NodeLite, SceneState } from "@/store/types";
import { resolveScene, seenScene } from "@/store/variables";
import { makeSetPropsOp } from "@/tools/ops";
import { removeOps } from "@/tools/tableOps";
import { connectOps } from "@/vector/connect";
import { connectorOf } from "@/vector/connector";

const node = (id: string, x: number, y: number, over: Partial<NodeLite> = {}): NodeLite => ({
  ...toNodeLite(create(NodeSchema, { id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x, y, width: 50, height: 50, shape: { case: "rect", value: {} } })), ...over,
});
const sceneOf = (...nodes: NodeLite[]): SceneState => ({ ...emptyScene("d", "d"), nodes: NodeMap.from(nodes.map((n) => [n.id, n] as const)) });
const boxOf = (s: SceneState, id: string) => { const n = s.nodes.at(id); return [n.x, n.y, n.width, n.height].map((v) => Math.round(v)); };

/** a and b tied by an arrow, and b taken from the right of a to under it. */
function moved() {
  const base = sceneOf(node("a", 0, 0), node("b", 200, 0));
  const made = connectOps(base, "a", "b")!;
  const tied = made.ops.reduce(applyOp, base);
  return { scene: applyOp(tied, makeSetPropsOp("b", { x: 0, y: 200 }, ["x", "y"])), arrow: made.selection[0]! };
}

describe("a connector after its shape has moved", () => {
  it("is where it is drawn for the tools too: a click, the handles, the panel", () => {
    const { scene, arrow } = moved();
    expect(boxOf(scene, arrow)).not.toEqual(boxOf(resolveScene(scene), arrow));
    expect(boxOf(seenScene(scene), arrow)).toEqual(boxOf(resolveScene(scene), arrow));
    expect(hitTest(seenScene(scene), 25, 120, 1, "page1")).toBe(arrow);
    expect(hitTest(seenScene(scene), 120, 25, 1, "page1")).toBeNull();
  });

  it("stays there when the shape is deleted, as an ordinary arrow", () => {
    const { scene, arrow } = moved();
    const before = boxOf(resolveScene(scene), arrow);
    const after = removeOps(scene, ["b"]).reduce(applyOp, scene);
    expect(after.nodes.get("b")).toBeUndefined();
    expect(boxOf(resolveScene(after), arrow)).toEqual(before);
    expect(connectorOf(after.nodes.at(arrow))).toBeNull();
    // Deleted with its shape, it is simply gone.
    expect(removeOps(scene, ["b", arrow]).reduce(applyOp, scene).nodes.get(arrow)).toBeUndefined();
    // Another shape's deletion is none of its business.
    expect(removeOps({ ...scene, nodes: scene.nodes.set("c", node("c", 9, 9)) }, ["c"])).toHaveLength(1);
  });

  it("stays there when the shape is hidden", () => {
    const { scene, arrow } = moved();
    const hidden = applyOp(scene, makeSetPropsOp("b", { visible: false }, ["visible"]));
    expect(boxOf(resolveScene(hidden), arrow)).toEqual(boxOf(resolveScene(scene), arrow));
  });
});

describe("a connector to a group", () => {
  it("reaches what the group holds, which has no size of its own", () => {
    const s = sceneOf(node("a", 0, 0), node("g", 0, 0, { kind: "group", width: 0, height: 0 }), node("k", 200, 0, { parentId: "g" }));
    const made = connectOps(s, "a", "g")!;
    const drawn = resolveScene(made.ops.reduce(applyOp, s));
    // From the right side of a (50) to the left side of what is in the group (200).
    const [x, y, w, h] = boxOf(drawn, made.selection[0]!);
    expect(x).toBe(50);
    // Level with both middles, its head included.
    expect(y! + h! / 2).toBe(25);
    expect(x! + w!).toBeGreaterThan(190);
  });
});
