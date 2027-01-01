import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { withTextBoxes } from "@/ui/textBox";
import { makeSetPropsOp, makeSetTextOp, makeSetTextStyleDefOp, makeSetVariableOp } from "@/tools/ops";
import { sizingOps } from "@/ui/layoutRelationOps";
import { bindingOps, modeOps } from "@/ui/variableOps";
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

  it("follows the words too: fewer lines, a shorter box", () => {
    const two = sceneWith({ height: 38.4, text: { ...sceneWith().nodes.get("t")!.text!, content: "Ciao mondo, come stai oggi?" } });
    const typed = (scene: SceneState) => withTextBoxes(scene, [makeSetTextOp("t", "Ok")], { measure }).reduce(applyOp, scene);
    expect(height(typed(two))).toBeCloseTo(19.2);
    expect(height(typed({ ...two, nodes: two.nodes.set("t", { ...two.nodes.get("t")!, height: 80 }) }))).toBe(80);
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

  // A column 200 wide holding the text, which fills it, and a square under it.
  const column = () => {
    const scene = sceneWith({ parentId: "f", layoutSizingX: "fill" });
    const box = { ...scene.nodes.get("t")!, text: undefined, layoutSizingX: undefined, width: 200, height: 200 };
    scene.nodes = scene.nodes
      .set("f", { ...box, id: "f", parentId: "page1", kind: "frame", autoLayout: { direction: "vertical", spacing: 10, paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, mainAlign: "start", crossAlign: "start", hugWidth: false, hugHeight: false } })
      .set("s", { ...box, id: "s", parentId: "f", orderKey: "b", kind: "rect", y: 29.2, width: 40, height: 40 });
    return scene;
  };
  const resized = (scene: SceneState, width: number, preview = false) =>
    withTextBoxes(scene, [makeSetPropsOp("f", { x: 0, y: 0, width, height: 200 }, ["x", "y", "width", "height"])], { measure, preview });

  it("follows the text when its container narrows, and what is under it moves down", () => {
    const narrow = resized(column(), 50).reduce(applyOp, column());
    expect(narrow.nodes.get("t")!.width).toBe(50);
    expect(height(narrow)).toBeCloseTo(38.4);
    expect(narrow.nodes.get("s")!.y).toBeCloseTo(48.4);
    expect(height(resized(narrow, 200).reduce(applyOp, narrow))).toBeCloseTo(19.2);
  });

  it("a container that changes nobody's width adds nothing, except to a preview", () => {
    const scene = column();
    const taller = [makeSetPropsOp("f", { x: 0, y: 0, width: 200, height: 300 }, ["x", "y", "width", "height"])];
    expect(withTextBoxes(scene, taller, { measure })).toEqual(taller);
    expect(withTextBoxes(scene, taller, { measure, preview: true })).toHaveLength(2);
  });

  it("follows a shared style that changes, on every text set in it", () => {
    const scene = sceneWith({ textStyleId: "h" });
    const def = { id: "h", name: "Heading", style: scene.nodes.get("t")!.text!.style };
    scene.textStyles = { h: def };
    scene.nodes = scene.nodes.set("u", { ...scene.nodes.get("t")!, id: "u", y: 200 }).set("v", { ...scene.nodes.get("t")!, id: "v", textStyleId: undefined });
    const next = withTextBoxes(scene, [makeSetTextStyleDefOp({ ...def, style: { ...def.style, fontSize: 48 } })], { measure }).reduce(applyOp, scene);
    expect(height(next)).toBeCloseTo(115.2);
    expect(next.nodes.get("u")!.height).toBeCloseTo(115.2);
    expect(next.nodes.get("v")!.height).toBe(19.2);
  });

  it("follows the text when it goes from a fixed width to filling its column", () => {
    const scene = column();
    scene.nodes = scene.nodes.set("t", { ...scene.nodes.get("t")!, width: 50, height: 38.4, layoutSizingX: undefined });
    const next = withTextBoxes(scene, sizingOps(scene, ["t"], "x", "fill"), { measure }).reduce(applyOp, scene);
    expect(next.nodes.get("t")!.width).toBe(200);
    expect(height(next)).toBeCloseTo(19.2);
  });

  it("follows a size that comes from a variable: bound, given another value, read in another mode", () => {
    const scene = sceneWith();
    scene.collections = { c: { id: "c", name: "Type", modes: [{ id: "small", name: "Small" }, { id: "big", name: "Big" }] } };
    const size = { id: "v", collectionId: "c", name: "body", type: "number" as const, values: { small: 16, big: 48 } };
    scene.variables = { v: size };
    const after = (from: SceneState, ops: Parameters<typeof withTextBoxes>[1]) => withTextBoxes(from, ops, { measure }).reduce(applyOp, from);
    const bound = after(scene, bindingOps(scene, ["t"], "font_size", "v"));
    expect(height(bound)).toBeCloseTo(19.2);
    expect(height(after(bound, [makeSetVariableOp({ ...size, values: { small: 48, big: 48 } })]))).toBeCloseTo(115.2);
    const big = after(bound, modeOps(bound, ["t"], "c", "big"));
    expect(height(big)).toBeCloseTo(115.2);
    expect(height(after(big, modeOps(big, ["t"], "c", null)))).toBeCloseTo(19.2);
  });

  it("a variable that does not change the size leaves a box that was already too small", () => {
    const scene = sceneWith({ height: 5, bindings: { font_size: "v" } });
    scene.collections = { c: { id: "c", name: "Type", modes: [{ id: "m", name: "M" }] } };
    const size = { id: "v", collectionId: "c", name: "body", type: "number" as const, values: { m: 16 } };
    scene.variables = { v: size };
    expect(withTextBoxes(scene, [makeSetVariableOp({ ...size, name: "text" })], { measure })).toHaveLength(1);
  });
});
