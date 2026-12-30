import { describe, it, expect } from "vitest";
import { emptyScene, type PageLite, type SceneState } from "@/store/types";
import { readFileSync } from "node:fs";
import { BLANK_PAGE, bookletGroups, buildRegionPdf, creepShift } from "@/export/printPdf";
import type { NodeLite } from "@/store/types";

const sceneOf = (n: number): SceneState => {
  const s = emptyScene("d", "d");
  const pages: PageLite[] = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, width: 100, height: 150 }));
  return { ...s, pages };
};
const names = (s: SceneState) => bookletGroups(s).map((g) => g.map((p) => (p.id.startsWith(BLANK_PAGE) ? "-" : p.name)).join("|"));

describe("creepShift", () => {
  it("leaves the outermost sheet alone and moves inner sheets toward the spine", () => {
    // sides 0 and 1 are the outer sheet; 2 and 3 the next one in.
    expect(creepShift(0, 2, "left")).toBe(0);
    expect(creepShift(1, 2, "right")).toBe(0);
    expect(creepShift(2, 2, "left")).toBe(2);
    expect(creepShift(3, 2, "right")).toBe(-2);
    expect(creepShift(4, 2, "left")).toBe(4);
  });
  it("is zero without creep", () => {
    expect(creepShift(5, 0, "left")).toBe(0);
    expect(creepShift(5, -1, "right")).toBe(0);
  });
});

describe("bookletGroups", () => {
  it("pairs 8 pages as saddle-stitch sheets", () => {
    expect(names(sceneOf(8))).toEqual(["P8|P1", "P2|P7", "P6|P3", "P4|P5"]);
  });
  it("pads to a multiple of four with blanks at the back", () => {
    expect(names(sceneOf(5))).toEqual(["-|P1", "P2|-", "-|P3", "P4|P5"]);
    expect(bookletGroups(sceneOf(5)).flat().filter((p) => p.id.startsWith(BLANK_PAGE))).toHaveLength(3);
  });
  it("is empty without pages and ignores master pages", () => {
    expect(bookletGroups({ ...emptyScene("d", "d"), pages: [] })).toEqual([]);
    const s = sceneOf(4);
    expect(names({ ...s, pages: [...s.pages, { id: "m", name: "A-Master", isMaster: true }] })).toEqual(["P4|P1", "P2|P3"]);
  });
});

// Inter ships with the app: a text that uses it can be embedded without the user uploading anything.
describe("the app's own font", () => {
  const text = (family: string): NodeLite => ({
    id: "t", parentId: "p1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 10, y: 10, width: 80, height: 20, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    text: { content: "Welcome", style: { fontFamily: family, fontSize: 16, fontWeight: "400", lineHeight: 1.2, align: "left" } },
  });
  const inter = () => new Uint8Array(readFileSync("public/fonts/Inter-400.ttf"));
  const build = (family: string, asked: string[], fonts: SceneState["fonts"] = {}, heading?: string) => {
    const n = text(family);
    if (heading) n.text!.rich = { paragraphs: [{ style: { ...n.text!.style, fontFamily: heading }, spaceBefore: 0, spaceAfter: 0, indentFirst: 0, indentLeft: 0 }], runs: [] };
    const s = { ...sceneOf(1), fonts };
    return buildRegionPdf(s, { bounds: { x: 0, y: 0, width: 100, height: 150 }, nodes: [n] } as never, {
      measure: (t) => t.length * 8,
      loadAssetDataUrl: async () => null,
      loadBuiltinFont: async (url) => { asked.push(url); return url.endsWith("Inter-400.ttf") ? inter() : null; },
    });
  };

  it("is embedded when a text uses it and the document did not upload it", async () => {
    const asked: string[] = [];
    const out = await build("Inter", asked);
    expect(asked).toContain("/fonts/Inter-400.ttf");
    expect(out.report.embeddedFonts).toBe(1);
    expect(out.missingFonts).toBe(0);
  });

  it("is embedded when only a paragraph style asks for it", async () => {
    expect((await build("Georgia", [], {}, "Inter")).report.embeddedFonts).toBe(1);
  });

  it("is not read for a document that does not use it, nor when the document has its own Inter", async () => {
    const asked: string[] = [];
    expect((await build("Georgia", asked)).report.embeddedFonts).toBe(0);
    await build("Inter", asked, { f: { id: "f", family: "Inter", weight: "400", style: "normal", assetHash: "h" } });
    expect(asked).toEqual([]);
  });
});
