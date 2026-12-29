import { describe, expect, it } from "vitest";
import { typingGround, withoutTyped } from "@/canvas/typingGround";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

const node = (id: string, over: Partial<NodeLite>): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const words = { content: "Open air", style: { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 1.2, align: "left" as const } };

function poster(over: Partial<NodeLite> = {}, ground = { r: 0.95, g: 0.92, b: 0.86, a: 1 }): SceneState {
  const scene = emptyScene("d", "d");
  scene.nodes = scene.nodes.set("a", node("a", { height: 400, fills: [ground] })).set("b", node("b", { kind: "text", text: words, ...over }));
  return scene;
}

describe("the scene drawn while a text is typed", () => {
  it("leaves out the text whose field is see-through, and nothing else", () => {
    const scene = poster();
    const drawn = withoutTyped(scene, scene, "b");
    expect(drawn.nodes.get("b")!.text!.content).toBe("");
    expect(drawn.nodes.get("a")).toBe(scene.nodes.get("a"));
    expect(scene.nodes.get("b")!.text!.content).toBe("Open air");
    expect(withoutTyped(scene, scene, "b")).toBe(drawn); // an idle canvas stays idle
  });

  it("is the scene itself when nothing is typed, or the field covers the text", () => {
    const scene = poster();
    expect(withoutTyped(scene, scene, null)).toBe(scene);
    const dark = poster({}, { r: 0.05, g: 0.05, b: 0.05, a: 1 }); // black on near black
    expect(typingGround(dark, dark.nodes.get("b")!)).toBe("#ffffff");
    expect(withoutTyped(dark, dark, "b")).toBe(dark);
  });

  it("a text in columns keeps its ground: its pieces are drawn by several nodes", () => {
    const scene = poster({ meta: { "text.columns": "2" } });
    expect(typingGround(scene, scene.nodes.get("b")!)).toBe("#ffffff");
  });
});
