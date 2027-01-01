import { describe, expect, it } from "vitest";
import { fieldLook } from "@/canvas/fieldLook";
import { applyOp } from "@/store/applyOp";
import { makeCreateNodeOp } from "@/tools/ops";
import { emptyScene, toPbNode, type NodeLite, type SceneState, type TextLite, type TextStyleDefLite, type TextStyleLite } from "@/store/types";

const plain: TextStyleLite = { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 1.5, align: "left" };
const unset: TextStyleLite = { fontFamily: "", fontSize: 0, fontWeight: "", lineHeight: 0, align: "left" };

function sceneOf(styles: TextStyleDefLite[], text: Partial<TextLite>, over: Partial<NodeLite> = {}): { scene: SceneState; node: NodeLite } {
  const base = emptyScene("doc", "Doc");
  const scene: SceneState = {
    ...base, pages: [{ id: "p", name: "P" }], textStyles: Object.fromEntries(styles.map((d) => [d.id, d])),
    settings: { ...base.settings!, baselineIncrement: 16 },
  };
  const made = applyOp(scene, makeCreateNodeOp(toPbNode({
    id: "t", parentId: "p", orderKey: "a0", name: "T", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    ...over, text: { content: "Ciao", style: plain, ...text },
  } as NodeLite)));
  return { scene: made, node: made.nodes.at("t")! };
}

describe("fieldLook", () => {
  it("is the text's own look when no style changes it", () => {
    const { scene, node } = sceneOf([], {});
    expect(fieldLook(scene, node)).toMatchObject({ lineHeight: 24, color: "rgba(0, 0, 0, 1)", style: { fontSize: 16 } });
  });

  it("follows the shared style given to the whole text", () => {
    const { scene, node } = sceneOf([{ id: "h", name: "Heading", style: { ...unset, fontSize: 32, fontWeight: "700", color: { r: 1, g: 0, b: 0, a: 1 } } }], {}, { textStyleId: "h" });
    const look = fieldLook(scene, node);
    expect(look.style).toMatchObject({ fontSize: 32, fontWeight: "700" });
    expect(look.color).toBe("rgba(255, 0, 0, 1)");
  });

  it("takes the paragraph style most of the text is in, and its step on the baseline grid", () => {
    const { scene, node } = sceneOf([
      { id: "h", name: "Title", style: { ...unset, fontSize: 32 } },
      { id: "b", name: "Body", style: { ...unset, fontSize: 11, lineHeight: 1.2 }, alignToGrid: true },
    ], { content: "Titolo\nUn paragrafo ben più lungo del titolo.\nE un altro.", paragraphStyles: ["h", "b", "b"] });
    const look = fieldLook(scene, node);
    expect(look.style?.fontSize).toBe(11);
    expect(look.lineHeight).toBe(16); // 13.2 rounded up to the grid the page prints on
  });

  it("is bold when the whole text is, not when one word is", () => {
    const bold: TextStyleDefLite = { id: "x", name: "Bold", kind: "character", style: { ...unset, fontWeight: "700" } };
    const all = sceneOf([bold], { runs: [{ start: 0, end: 4, styleId: "x" }] });
    expect(fieldLook(all.scene, all.node).style?.fontWeight).toBe("700");
    const some = sceneOf([bold], { runs: [{ start: 0, end: 2, styleId: "x" }] });
    expect(fieldLook(some.scene, some.node).style?.fontWeight).toBe("400");
  });

  it("a long text keeps its look while it is typed, and takes a style changed meanwhile", () => {
    const body = (fontSize: number): TextStyleDefLite => ({ id: "b", name: "Body", style: { ...unset, fontSize } });
    const { scene, node } = sceneOf([body(11)], { content: "parola ".repeat(4000), paragraphStyles: ["b"] });
    expect(fieldLook(scene, node).style?.fontSize).toBe(11);
    const typed = { ...node, text: { ...node.text!, content: node.text!.content + "x" } };
    expect(fieldLook({ ...scene, nodes: scene.nodes.set("t", typed) }, typed).style?.fontSize).toBe(11);
    const more = { ...typed, text: { ...typed.text, content: typed.text.content + "y" } };
    expect(fieldLook({ ...scene, textStyles: { b: body(14) }, nodes: scene.nodes.set("t", more) }, more).style?.fontSize).toBe(14);
  });
});
