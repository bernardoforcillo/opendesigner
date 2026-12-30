import { describe, expect, it } from "vitest";
import { buildEpub } from "@/export/epub";
import { fontFaceCss, fontType, loadWebFonts } from "@/export/webFonts";
import { emptyScene, type FontLite, type NodeLite, type SceneState, type TextStyleLite } from "@/store/types";

const TTF = new Uint8Array([0, 1, 0, 0, 9]);
const style = (fontFamily: string, fontWeight = "400"): TextStyleLite => ({ fontFamily, fontSize: 12, fontWeight, lineHeight: 0, align: "left" });
const text = (id: string, s: TextStyleLite, more: Partial<NonNullable<NodeLite["text"]>> = {}): NodeLite => ({
  id, parentId: "p", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content: "x", style: s, ...more },
});
const font = (id: string, family: string): FontLite => ({ id, family, weight: "400", style: "normal", assetHash: id });
const scene = (...fonts: FontLite[]): SceneState => ({ ...emptyScene("d", "d"), fonts: Object.fromEntries(fonts.map((f) => [f.id, f])) });
const loadAssetDataUrl = async (_: string, hash: string) => (hash === "gone" ? null : `data:font/ttf;base64,${btoa(String.fromCharCode(...TTF))}`);

describe("loadWebFonts", () => {
  it("takes the uploaded fonts the texts are drawn in, a style's included, and no other", async () => {
    const heading = text("t", style("Georgia, serif"), { rich: { paragraphs: [{ style: style("Display") } as never], runs: [{ start: 0, end: 1, style: style("'Mono One'") }] } });
    const got = await loadWebFonts(scene(font("a", "Display"), font("b", "Mono One"), font("c", "Unused"), font("d", "Georgia")), [heading], { loadAssetDataUrl });
    expect(got.map((f) => [f.family, f.ext])).toEqual([["Display", "ttf"], ["Mono One", "ttf"]]);
  });

  it("adds the weights of the app's own font that are used, only when it may read them", async () => {
    const asked: string[] = [];
    const deps = { loadAssetDataUrl, loadBuiltinFont: async (url: string) => { asked.push(url); return TTF; } };
    const nodes = [text("a", style("Inter")), text("b", style("Inter, sans-serif", "bold"))];
    expect((await loadWebFonts(scene(), nodes, deps)).map((f) => f.weight)).toEqual(["400", "700"]);
    expect(asked).toEqual(["/fonts/Inter-400.ttf", "/fonts/Inter-700.ttf"]);
    expect(await loadWebFonts(scene(), nodes, { loadAssetDataUrl })).toEqual([]);
  });

  it("leaves out a file that cannot be read or is not a font", async () => {
    expect(await loadWebFonts(scene(font("gone", "Display")), [text("a", style("Display"))], { loadAssetDataUrl })).toEqual([]);
    expect(fontType(new Uint8Array([60, 104, 116, 109]))).toBeNull();
  });
});

describe("the fonts in the files", () => {
  const fonts = [{ family: 'A"</style>', weight: "700", italic: true, bytes: TTF, mime: "font/ttf", ext: "ttf" }];

  it("a name cannot get out of the rule", () => {
    expect(fontFaceCss(fonts, () => "x")).toBe('@font-face{font-family:"A/style";font-weight:700;font-style:italic;src:url(x)}');
  });

  it("an EPUB holds the files, lists them and links their sheet; without fonts nothing changes", () => {
    const page = { name: "1", svg: "<svg></svg>", width: 10, height: 10 }, meta = { title: "T", identifier: "urn:x", modified: "2026-01-01T00:00:00Z" };
    const out = new TextDecoder("latin1").decode(buildEpub([page], meta, fonts));
    expect(out).toContain("OEBPS/fonts/font-1.ttf");
    expect(out).toContain('<item id="f1" href="fonts/font-1.ttf" media-type="font/ttf"/>');
    expect(out).toContain('href="fonts.css"/><style>');
    expect(new TextDecoder("latin1").decode(buildEpub([page], meta))).not.toContain("fonts");
  });
});
