import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { withTextBoxes } from "@/ui/textBox";
import { makeSetPropsOp } from "@/tools/ops";
import { styleOps } from "@/ui/typographyOps";

// Every character is half its size wide: "Ciao mondo" takes one line of 200 at 16 and two at 48.
const measure = (s: string, style: { fontSize: number }) => s.length * style.fontSize * 0.5;

function sceneWith(over: Partial<NodeLite> = {}): SceneState {
  const scene = emptyScene("doc-1", "Untitled");
  scene.nodes = scene.nodes.set("t", {
    id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 19.2,
    rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    text: { content: "Ciao mondo", style: { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 1.2, align: "left" } },
    ...over,
  });
  return scene;
}
const sized = (scene: SceneState, fontSize: number) =>
  withTextBoxes(scene, styleOps(scene, ["t"], { fontSize }), { measure }).reduce(applyOp, scene);
const height = (scene: SceneState) => scene.nodes.get("t")!.height;

describe("the box of a text whose style changes", () => {
  it("follows the text when it fitted it, taller and shorter", () => {
    const big = sized(sceneWith(), 48);
    expect(height(big)).toBeCloseTo(115.2);
    expect(height(sized(big, 16))).toBeCloseTo(19.2);
  });

  it("with room to spare keeps its height until the text needs more", () => {
    expect(height(sized(sceneWith({ height: 60 }), 20))).toBe(60);
    expect(height(sized(sceneWith({ height: 60 }), 48))).toBeCloseTo(115.2);
  });

  it("stays as the page set it in a book", () => {
    const scene = sceneWith();
    scene.settings = { ...scene.settings, vertical: "publishing" } as SceneState["settings"];
    expect(height(sized(scene, 48))).toBe(19.2);
  });

  it("is left alone by ops that do not touch the text", () => {
    expect(withTextBoxes(sceneWith(), [], { measure })).toEqual([]);
  });

  const widened = (scene: SceneState, width: number, h = 19.2) =>
    withTextBoxes(scene, [makeSetPropsOp("t", { x: 0, y: 0, width, height: h }, ["x", "y", "width", "height"])], { measure });

  it("follows the text when a side is dragged and it wraps onto other lines", () => {
    const ops = widened(sceneWith(), 50);
    expect(ops).toHaveLength(1);
    const narrow = ops.reduce(applyOp, sceneWith());
    expect(height(narrow)).toBeCloseTo(38.4);
    expect(height(widened(narrow, 200, 38.4).reduce(applyOp, narrow))).toBeCloseTo(19.2);
  });

  it("keeps the height a corner drag chose, and a turned box", () => {
    expect(height(widened(sceneWith(), 50, 90).reduce(applyOp, sceneWith()))).toBe(90);
    const turned = sceneWith({ rotation: 30 });
    expect(height(widened(turned, 50).reduce(applyOp, turned))).toBe(19.2);
  });

  it("a preview says the height even when it is back where it started", () => {
    const scene = sceneWith();
    const back = withTextBoxes(scene, [makeSetPropsOp("t", { width: 180 }, ["width"])], { measure, preview: true });
    expect(back).toHaveLength(2);
    expect(height(back.reduce(applyOp, scene))).toBe(19.2);
  });
});
