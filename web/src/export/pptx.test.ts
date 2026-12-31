import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { applyOp } from "@/store/applyOp";
import { emptyScene, toPbNode, type NodeLite, type SceneState } from "@/store/types";
import { makeCreateNodeOp, makeUpdatePageOp } from "@/tools/ops";
import { orderKeyBetween } from "@/store/orderKey";
import { openZip, readZipText } from "@/export/zipRead";
import { buildPptx } from "@/export/pptx";

const base = (over: Partial<NodeLite>): NodeLite => ({ id: "x", parentId: "page1", orderKey: orderKeyBetween(null, null), name: "n", visible: true, opacity: 1, x: 10, y: 20, width: 100, height: 50, rotation: 0, fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over });

function scene(): SceneState {
  let k = orderKeyBetween(null, null);
  const next = () => (k = orderKeyBetween(k, null));
  const nodes: NodeLite[] = [
    base({ id: "r", orderKey: k, name: "Box", cornerRadius: 8, strokes: [{ color: { r: 0, g: 0, b: 1, a: 1 }, weight: 2, align: "center" }] }),
    base({ id: "e", orderKey: next(), kind: "ellipse", x: 200, fills: [{ r: 0, g: 1, b: 0, a: 1, gradient: { kind: "linear", x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ color: { r: 0, g: 1, b: 0, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 0, a: 1 }, position: 1 }] } }] }),
    base({ id: "t", orderKey: next(), kind: "text", fills: [{ r: 0.1, g: 0.1, b: 0.1, a: 1 }], text: { content: "Hello & <world>\nSecond line", style: { fontFamily: "Inter", fontSize: 24, fontWeight: "700", lineHeight: 1.2, align: "center", italic: true } } }),
    base({ id: "v", orderKey: next(), kind: "vector", x: 50, y: 150, width: 60, height: 40, fills: [{ r: 0, g: 0, b: 0, a: 1 }], vector: { subpaths: [{ closed: true, anchors: [{ x: 50, y: 150, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 110, y: 150, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 80, y: 190, inX: 0, inY: 0, outX: 0, outY: 0 }] }] } }),
    base({ id: "i", orderKey: next(), kind: "image", x: 300, image: { assetHash: "a".repeat(64), originalName: "p.png", pixelWidth: 1, pixelHeight: 1 } }),
    base({ id: "hid", orderKey: next(), visible: false }),
  ];
  let s = emptyScene("d", "Deck");
  s = applyOp(s, makeUpdatePageOp({ id: "page1", name: "Page 1", width: 800, height: 450 }));
  return nodes.reduce((acc, n) => applyOp(acc, makeCreateNodeOp(toPbNode(n))), s);
}

// 1x1 PNG
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

describe("buildPptx", () => {
  it("writes a slide per page with the shapes, text and picture", async () => {
    const r = buildPptx(scene(), new Map([["a".repeat(64), { bytes: PNG, mime: "image/png" }]]), "Deck")!;
    if (process.env.PPTX_OUT) writeFileSync(process.env.PPTX_OUT, r.bytes);
    expect(r.slides).toBe(1);
    expect(r.skipped).toEqual([]);
    const zip = openZip(r.bytes);
    expect(zip.names).toContain("ppt/media/image1.png");
    const slide = (await readZipText(zip, "ppt/slides/slide1.xml"))!;
    expect(slide).toContain('prst="roundRect"');
    expect(slide).toContain('prst="ellipse"');
    expect(slide).toContain("<a:gradFill");
    expect(slide).toContain("Hello &amp; &lt;world&gt;");
    expect(slide).toContain('algn="ctr"');
    expect(slide).toContain("<a:custGeom>");
    expect(slide).toContain("<p:pic>");
    expect(slide).not.toContain('name="hid"');
    const pres = (await readZipText(zip, "ppt/presentation.xml"))!;
    expect(pres).toContain(`cx="${800 * 12700}" cy="${450 * 12700}"`);
  });
  it("gives a sheet its size in points, a page without one its size in pixels, and no side over 56 inches", async () => {
    const deck = async (page: { width?: number; height?: number }) => {
      let s = applyOp(emptyScene("d", "Deck"), makeUpdatePageOp({ id: "page1", name: "P", ...page }));
      s = applyOp(s, makeCreateNodeOp(toPbNode(base({ id: "t", kind: "text", text: { content: "Hi", style: { fontFamily: "Inter", fontSize: 24, fontWeight: "400", lineHeight: 1.2, align: "left" } } }))));
      const zip = openZip(buildPptx(s, new Map(), "Deck")!.bytes);
      return [/sldSz cx="(\d+)"/.exec((await readZipText(zip, "ppt/presentation.xml"))!)![1], /sz="(\d+)"/.exec((await readZipText(zip, "ppt/slides/slide1.xml"))!)![1]].map(Number);
    };
    expect(await deck({ width: 595, height: 842 })).toEqual([595 * 12700, 2400]);
    expect(await deck({})).toEqual([960 * 9525, 1800]);
    expect(await deck({ width: 8064, height: 4000 })).toEqual([56 * 914400, 1200]);
  });

  it("keeps a screen's background, stars and arrows, and what is in a turned frame in its place", async () => {
    const blue = { r: 0, g: 0, b: 1, a: 1 }, line = { color: blue, weight: 4, align: "center" as const };
    let s = applyOp(emptyScene("d", "Deck"), makeUpdatePageOp({ id: "page1", name: "Page 1", width: 800, height: 450 }));
    const anchors = [0, 200].map((x) => ({ x, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }));
    for (const n of [
      base({ id: "f", orderKey: "a0", kind: "frame", name: "Screen", x: 100, y: 100, width: 200, height: 100, rotation: 90 }),
      base({ id: "k", orderKey: "a0", parentId: "f", name: "Kid", x: 0, y: 0, width: 40, height: 20, fills: [blue] }),
      base({ id: "s", orderKey: "a1", kind: "star", name: "Star", points: 5, innerRatio: 0.4, x: 350, y: 80, width: 120, height: 120 }),
      base({ id: "a", orderKey: "a2", kind: "vector", name: "Arrow", x: 500, y: 100, width: 200, height: 0, fills: [], strokes: [{ ...line, endCap: "triangle" }], vector: { subpaths: [{ closed: false, anchors }] } }),
      base({ id: "p", orderKey: "a3", kind: "vector", name: "Pen", x: 500, y: 200, width: 200, height: 0, vector: { subpaths: [{ closed: false, anchors }] } }),
      base({ id: "m", orderKey: "a4", name: "Cutter", isMask: true, x: 0, y: 0 }),
    ]) s = applyOp(s, makeCreateNodeOp(toPbNode(n)));
    const r = buildPptx(s, new Map(), "Deck")!;
    if (process.env.PPTX_OUT) writeFileSync(`${process.env.PPTX_OUT}.2.pptx`, r.bytes);
    const slide = (await readZipText(openZip(r.bytes), "ppt/slides/slide1.xml"))!;
    const of = (name: string) => slide.split("<p:sp>").find((x) => x.includes(`name="${name}"`)) ?? "";
    expect(of("Screen")).toContain('<a:srgbClr val="FF0000">');
    // The frame's top left corner, turned with it, is its top right one: the child is there, and lies on its side.
    expect(of("Kid")).toContain(`rot="5400000"><a:off x="${220 * 12700}" y="${60 * 12700}"/>`);
    expect(of("Star").match(/<a:cubicBezTo>/g)).toHaveLength(10);
    expect(of("Arrow")).toContain('<a:tailEnd type="triangle"/>');
    expect(of("Pen")).toMatch(/<a:noFill\/><a:ln w="19050">/);
    expect(of("Cutter")).toBe("");
    expect(r.skipped).toEqual(["masks"]);
  });
  it("keeps the look of single words, lists, and a photo used as a fill", async () => {
    const style = { fontFamily: "Inter", fontSize: 20, fontWeight: "400", lineHeight: 1.2, align: "left" as const };
    const para = { style, spaceBefore: 0, spaceAfter: 8, indentFirst: 0, indentLeft: 0 };
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const s = applyOp(emptyScene("d", "Deck"), makeUpdatePageOp({ id: "page1", name: "Page 1", width: 800, height: 450 }));
    s.nodes = s.nodes.set("t", base({ id: "t", kind: "text", name: "Words", width: 400, height: 200, fills: [{ r: 0, g: 0, b: 0, a: 1 }], text: {
      content: "Plain bold red\nFirst\nSecond", style: { ...style, verticalAlign: "middle", inset: 10 },
      rich: { paragraphs: [para, { ...para, marker: "•" }, { ...para, marker: "2." }], runs: [
        { start: 6, end: 10, style: { ...style, fontWeight: "700" } }, { start: 11, end: 14, style: { ...style, color: red, underline: true } },
      ] },
    } })).set("p", base({ id: "p", orderKey: "z", name: "Photo", x: 450, width: 200, height: 100, fills: [{ ...red, image: { assetHash: "a".repeat(64), mode: "fill" } }] }));
    const r = buildPptx(s, new Map([["a".repeat(64), { bytes: PNG, mime: "image/png" }]]), "Deck")!;
    if (process.env.PPTX_OUT) writeFileSync(`${process.env.PPTX_OUT}.3.pptx`, r.bytes);
    const slide = (await readZipText(openZip(r.bytes), "ppt/slides/slide1.xml"))!;
    expect([...slide.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1])).toEqual(["Plain ", "bold", " ", "red", "First", "Second"]);
    expect(slide).toMatch(/b="1" dirty="0">[^t]*?<a:latin[^>]*><\/a:rPr><a:t>bold</);
    expect(slide).toMatch(/u="sng" dirty="0"><a:solidFill><a:srgbClr val="FF0000">/);
    expect(slide).toContain('<a:buChar char="•"/>');
    expect(slide).toContain('<a:buAutoNum type="arabicPeriod" startAt="2"/>');
    expect(slide).toContain('anchor="ctr"');
    // A square picture on a shape twice as wide: a quarter goes at the top and at the bottom.
    expect(slide).toContain('<a:srcRect l="0" t="25000" r="0" b="25000"/>');
    expect(r.skipped).toEqual([]);
  });
  it("reports images it cannot carry", () => {
    const r = buildPptx(scene(), new Map(), "Deck")!;
    expect(r.skipped).toEqual(["missing images"]);
  });
  it("has nothing to write without pages", () => {
    const s = { ...emptyScene("d", "d"), pages: [] };
    expect(buildPptx(s, new Map(), "x")).toBeNull();
  });
});

describe("links and alternative text", () => {
  it("makes a linked shape clickable and describes a picture", async () => {
    let s = scene();
    for (const [id, meta] of [["r", { "link.url": "https://x.com/?a=1&b=2" }], ["i", { alt: "A cat & a dog" }]] as const) s = { ...s, nodes: s.nodes.set(id, { ...s.nodes.get(id)!, meta }) };
    const zip = openZip(buildPptx(s, new Map([["a".repeat(64), { bytes: PNG, mime: "image/png" }]]), "Deck")!.bytes);
    const slide = (await readZipText(zip, "ppt/slides/slide1.xml"))!, rels = (await readZipText(zip, "ppt/slides/_rels/slide1.xml.rels"))!;
    const rid = /name="Box"><a:hlinkClick r:id="(rId\d+)"\/><\/p:cNvPr>/.exec(slide)![1]!;
    expect(rels).toContain(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://x.com/?a=1&amp;b=2" TargetMode="External"/>`);
    expect(slide).toContain('descr="A cat &amp; a dog"');
    expect(new Set(rels.match(/ Id="[^"]+"/g)).size).toBe(rels.match(/ Id="/g)!.length);
  });
});
