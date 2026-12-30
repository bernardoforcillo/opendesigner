import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { buildPdf, type PdfBuild, type PdfPageSpec } from "@/pdf/write/pdfDocument";
import { prepareImage, dataUrlBytes } from "@/pdf/write/pdfImages";
import { encodePng } from "@/export/rawPng";
import type { NodeLite, TextStyleLite, VariableLite } from "@/store/types";

const measure = (s: string) => s.length * 8;

function node(over: Partial<NodeLite> & { id: string }): NodeLite {
  return {
    parentId: "page1", orderKey: "a1", name: over.id, visible: true, opacity: 1,
    x: 0, y: 0, width: 10, height: 10, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
    ...over,
  };
}
const style = (over: Partial<TextStyleLite> = {}): TextStyleLite => ({ fontFamily: "Helvetica", fontSize: 16, fontWeight: "400", lineHeight: 1.2, align: "left", ...over });

const page = (nodes: NodeLite[], over: Partial<PdfPageSpec> = {}): PdfPageSpec => ({
  name: "Page 1", media: { x: 0, y: 0, width: 200, height: 100 }, trim: { x: 0, y: 0, width: 200, height: 100 }, bleed: 0, nodes, ...over,
});

function build(pages: PdfPageSpec[], over: Partial<PdfBuild> = {}): Promise<ReturnType<typeof buildPdf> extends Promise<infer R> ? R : never> {
  return buildPdf({
    pages, images: new Map(), faces: [], scene: { variables: {}, collections: {} }, measure,
    title: "Test doc", created: new Date(Date.UTC(2026, 0, 1)), ...over,
  });
}

/** Every Flate stream of the file, inflated and joined: the page content, readable. */
async function contentOf(bytes: Uint8Array): Promise<string> {
  const { inflateSync } = await import("node:zlib");
  const raw = Buffer.from(bytes).toString("latin1");
  const out: string[] = [];
  for (const m of raw.matchAll(/\/Filter\/FlateDecode\/Length (\d+)>>\nstream\n/g)) {
    const start = m.index! + m[0].length;
    try { out.push(inflateSync(Buffer.from(bytes.subarray(start, start + Number(m[1])))).toString("latin1")); } catch { /* not content */ }
  }
  return out.join("\n");
}

async function read(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjs.getDocument({ data: bytes.slice(), useWorkerFetch: false, isEvalSupported: false, verbosity: 0 }).promise;
}

describe("buildPdf — read back with pdf.js", () => {
  it("is a valid PDF with the pages, size in points and the Info title", async () => {
    const { bytes, report } = await build([page([node({ id: "a", x: 10, y: 10, width: 50, height: 20 })]), page([], { name: "Page 2" })]);
    const doc = await read(bytes);
    expect(doc.numPages).toBe(2);
    const p = await doc.getPage(1);
    expect(p.view).toEqual([0, 0, 150, 75]); // 200 x 100 px at 0.75 pt
    const meta = await doc.getMetadata();
    expect((meta.info as { Title: string }).Title).toBe("Test doc");
    expect(report.pages).toBe(2);
  });

  it("draws text with the layout's lines and keeps it searchable", async () => {
    const t = node({ id: "t", kind: "text", x: 10, y: 10, width: 180, height: 40, text: { content: "Hello world\nSecond line", style: style() } });
    const { bytes } = await build([page([t])]);
    const doc = await read(bytes);
    const content = await (await doc.getPage(1)).getTextContent();
    const all = content.items.map((i) => ("str" in i ? i.str : "")).join("|");
    expect(all).toContain("Hello world");
    expect(all).toContain("Second line");
  });

  it("writes a list's markers, small capitals and the width of the letters of a plain text", async () => {
    const at = (id: string, y: number, content: string, extra: Partial<TextStyleLite>) =>
      node({ id, kind: "text", x: 10, y, width: 180, height: 20, text: { content, style: style(extra) } });
    const { bytes } = await build([page([
      at("list", 0, "one\ntwo", { listKind: "numbered" }), at("caps", 40, "Ab", { textCase: "smallCaps" }),
      at("plain", 60, "wide", {}), at("wide", 80, "wide", { horizontalScale: 1.5, textScale: 200 }),
    ])]);
    const items = (await (await (await read(bytes)).getPage(1)).getTextContent()).items.flatMap((i) => ("str" in i ? [i] : []));
    const texts = items.map((i) => i.str.trim());
    expect(texts).toEqual(expect.arrayContaining(["1. one", "2. two", "A", "B"]));
    const [plain, wide] = items.filter((i) => i.str === "wide");
    expect(wide!.width / plain!.width).toBeCloseTo(3);
  });

  it("maps a font family to a standard face, and reports the substitution", async () => {
    const t = node({ id: "t", kind: "text", width: 100, height: 20, text: { content: "x", style: style({ fontFamily: "Georgia, serif", fontWeight: "700", italic: true }) } });
    const { report, bytes } = await build([page([t])]);
    expect(report.substitutedFonts).toEqual(["Georgia → Times-BoldItalic"]);
    expect(new TextDecoder("latin1").decode(bytes)).toContain("/BaseFont/Times-BoldItalic");
  });

  it("winansi: accents and typographic quotes survive, unmapped characters become ?", async () => {
    const t = node({ id: "t", kind: "text", width: 200, height: 20, text: { content: "café “ok” — 日", style: style() } });
    const { bytes } = await build([page([t])]);
    const doc = await read(bytes);
    const str = (await (await doc.getPage(1)).getTextContent()).items.map((i) => ("str" in i ? i.str : "")).join("");
    expect(str).toContain("café");
    expect(str).toContain("“ok”");
    expect(str).toContain("?");
  });

  it("paints shapes, gradients, strokes, dashes and opacity without breaking the content stream", async () => {
    const nodes = [
      node({ id: "r", x: 5, y: 5, width: 60, height: 40, cornerRadius: 8, strokes: [{ color: { r: 1, g: 0, b: 0, a: 1 }, weight: 2, align: "center" }] }),
      node({ id: "e", kind: "ellipse", x: 70, y: 5, width: 40, height: 40, opacity: 0.5, blendMode: "multiply" }),
      node({ id: "g", x: 120, y: 5, width: 60, height: 40, fills: [{ r: 1, g: 0, b: 0, a: 1, gradient: { kind: "linear", x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 1, a: 1 }, position: 0.4 }, { color: { r: 0, g: 1, b: 0, a: 1 }, position: 1 }] } }] }),
      node({ id: "v", kind: "vector", x: 5, y: 55, width: 40, height: 40, meta: { "stroke.dash": "4,2", "stroke.cap": "round" }, strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 1, align: "center" }], vector: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 30, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 15, y: 30, inX: 0, inY: 0, outX: 0, outY: 0 }] }] } }),
    ];
    const { bytes, report } = await build([page(nodes)]);
    const doc = await read(bytes);
    const ops = await (await doc.getPage(1)).getOperatorList();
    expect(ops.fnArray.length).toBeGreaterThan(20);
    expect(report.transparency).toBe(true);
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).toContain("/ShadingType 2");
    expect(raw).toContain("/FunctionType 3");
    expect(raw).toContain("/BM/Multiply");
  });

  it("a CMYK swatch is written as device CMYK, a spot as a Separation, a tint scaled", async () => {
    const variables: Record<string, VariableLite> = {
      c: { id: "c", collectionId: "k", name: "Cyan", type: "color", values: {}, swatch: true, cmyk: { c: 1, m: 0, y: 0, k: 0 } },
      s: { id: "s", collectionId: "k", name: "Brand", type: "color", values: {}, swatch: true, cmyk: { c: 0, m: 1, y: 1, k: 0 }, spotName: "PANTONE 485 C" },
      t: { id: "t", collectionId: "k", name: "Brand 40", type: "color", values: {}, swatch: true, tintOf: "s", tint: 40 },
    };
    const nodes = [
      node({ id: "a", bindings: { "fills.0": "c" } }),
      node({ id: "b", x: 20, bindings: { "fills.0": "s" } }),
      node({ id: "c2", x: 40, bindings: { "fills.0": "t" } }),
      node({ id: "d", x: 60 }),
    ];
    const { bytes, report } = await build([page(nodes)], { scene: { variables, collections: {} } });
    expect(report.spots).toEqual(["PANTONE 485 C"]);
    expect(report.usesCmyk && report.usesRgb).toBe(true);
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).toContain("/Separation/PANTONE#20485#20C/DeviceCMYK");
    await read(bytes);
  });

  it("a CMYK document converts plain colours to device CMYK", async () => {
    const { report } = await build([page([node({ id: "a", fills: [{ r: 1, g: 0, b: 0, a: 1 }] })])], { cmyk: true });
    expect(report.usesRgb).toBe(false);
    expect(report.usesCmyk).toBe(true);
  });

  it("a mask clips the nodes above it, and is not drawn itself", async () => {
    const nodes = [node({ id: "m", kind: "ellipse", isMask: true, width: 40, height: 40 }), node({ id: "x", width: 100, height: 100 })];
    const { bytes } = await build([page(nodes)]);
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).toContain("/Count 1");
    await read(bytes);
  });

  it("no-print nodes are skipped", async () => {
    const hidden = node({ id: "h", x: 1, y: 1, width: 77, height: 33 });
    const { bytes } = await build([page([hidden, node({ id: "k", x: 5, y: 5, width: 11, height: 12 })])], { skip: (n) => n.id === "h" });
    const content = await contentOf(bytes);
    expect(content).toContain("5 5 11 12 re");
    expect(content).not.toContain("77 33 re");
  });
});

describe("buildPdf — print", () => {
  it("writes Trim/Bleed boxes inside a media box that holds the marks", async () => {
    const trim = { x: 0, y: 0, width: 200, height: 100 };
    const media = { x: -50, y: -50, width: 300, height: 200 };
    const { bytes } = await build([page([node({ id: "a" })], { media, trim, bleed: 9 })], { marks: true });
    const doc = await read(bytes);
    const p = await doc.getPage(1);
    expect(p.view).toEqual([0, 0, 225, 150]);
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).toMatch(/\/TrimBox\[37\.5 37\.5 187\.5 112\.5\]/);
    expect(raw).toMatch(/\/BleedBox\[30\.75 30\.75 194\.25 119\.25\]/);
    expect(raw).toContain("/Separation/All/DeviceCMYK");
  });

  it("PDF/X: identification, output intent, XMP, and CMYK-only for X-1a", async () => {
    const { bytes, report } = await build([page([node({ id: "a", fills: [{ r: 0.2, g: 0.4, b: 0.6, a: 1 }] })])], { pdfx: "x1a", condition: "FOGRA39" });
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw.startsWith("%PDF-1.4")).toBe(true);
    expect(raw).toContain("/GTS_PDFXVersion(PDF/X-1a:2003)");
    expect(raw).toContain("/OutputConditionIdentifier(FOGRA39)");
    expect(raw).toContain("<pdfxid:GTS_PDFXVersion>PDF/X-1a:2003");
    expect(report.usesRgb).toBe(false);
    await read(bytes);
  });

  it("embeds the ICC profile as the output intent's DestOutputProfile and converts RGB paints through it", async () => {
    const profile = new Uint8Array(200).fill(7);
    const managed = { colorSpace: "CMYK" as const, description: "Test", cmykToRgb: () => ({ r: 0, g: 0, b: 0 }), rgbToCmyk: () => ({ c: 10, m: 20, y: 30, k: 40 }) };
    const pages = [page([node({ id: "a", fills: [{ r: 0.2, g: 0.4, b: 0.6, a: 1 }] })])];
    const { bytes } = await build(pages, { pdfx: "x4", cmyk: true, condition: "Test", profile: { bytes: profile, components: 4, managed } });
    expect(new TextDecoder("latin1").decode(bytes)).toMatch(/\/DestOutputProfile \d+ 0 R/);
    expect(await contentOf(bytes)).toContain("0.1 0.2 0.3 0.4 k");
    await read(bytes);
    const plain = await build(pages, { pdfx: "x4", cmyk: true, condition: "Test" });
    expect(new TextDecoder("latin1").decode(plain.bytes)).not.toContain("DestOutputProfile");
  });

  it("bookmarks nest by level and links become annotations", async () => {
    const { bytes } = await build(
      [page([], { links: [{ rect: { x: 0, y: 0, width: 50, height: 10 }, url: "https://example.com" }] }), page([], { name: "P2", links: [{ rect: { x: 0, y: 0, width: 50, height: 10 }, page: 0 }] })],
      { outline: [{ title: "One", level: 1, page: 0, top: 0 }, { title: "One.a", level: 2, page: 1, top: 20 }, { title: "Two", level: 1, page: 1, top: 40 }] },
    );
    const doc = await read(bytes);
    const outline = await doc.getOutline();
    expect(outline!.map((o) => o.title)).toEqual(["One", "Two"]);
    expect(outline![0]!.items.map((o) => o.title)).toEqual(["One.a"]);
    const a1 = await (await doc.getPage(1)).getAnnotations();
    expect(a1[0]!.url).toBe("https://example.com/");
    const a2 = await (await doc.getPage(2)).getAnnotations();
    expect(a2).toHaveLength(1);
  });
});

describe("images", () => {
  it("a JPEG goes in untouched, with its dimensions read from the header", async () => {
    // A minimal valid JPEG header (SOI, SOF0 3 components 8 x 4, EOI) is enough to be recognised.
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
    const img = await prepareImage(jpg, "image/jpeg");
    expect(img).toMatchObject({ kind: "jpeg", width: 8, height: 4, components: 3 });
    const { bytes } = await build([page([node({ id: "i", kind: "image", image: { assetHash: "h", mode: "fill" }, width: 80, height: 40 } as Partial<NodeLite> & { id: string })])], { images: new Map([["h", img!]]) });
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).toContain("/Filter/DCTDecode");
  });

  it("a PNG with transparency is rasterized into RGB plus a soft mask", async () => {
    const png = encodePng(2, 2, new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 9, 9, 9, 0]));
    const img = await prepareImage(png, "image/png", async () => ({ width: 2, height: 2, rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 9, 9, 9, 0]) }));
    expect(img?.kind === "png" || img?.kind === "rgba").toBe(true);
    const { bytes } = await build([page([node({ id: "i", kind: "image", image: { assetHash: "h", mode: "fill" }, width: 20, height: 20 } as Partial<NodeLite> & { id: string })])], { images: new Map([["h", img!]]) });
    await read(bytes);
  });

  it("a missing image draws the placeholder, an unusable one is not prepared", async () => {
    const { bytes, report } = await build([page([node({ id: "i", kind: "image", image: { assetHash: "nope", mode: "fill" }, width: 20, height: 20 } as Partial<NodeLite> & { id: string })])]);
    await read(bytes);
    expect(report.lowResolution).toEqual([]);
    expect(await prepareImage(new Uint8Array([1, 2, 3]), "image/webp")).toBeNull();
  });

  it("data: URIs decode", () => {
    expect(dataUrlBytes("data:image/png;base64,AQID")).toEqual({ mime: "image/png", bytes: new Uint8Array([1, 2, 3]) });
    expect(dataUrlBytes("nope")).toBeNull();
  });

  it("reports an image printed under 150 ppi", async () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
    const img = (await prepareImage(jpg, "image/jpeg"))!;
    const { report } = await build([page([node({ id: "i", kind: "image", image: { assetHash: "h", mode: "fill" }, width: 80, height: 40 } as Partial<NodeLite> & { id: string })])], { images: new Map([["h", img]]) });
    expect(report.lowResolution[0]).toMatchObject({ hash: "h", ppi: 10 });
  });
});

describe("buildPdf — tagged", () => {
  const tagged = (over: Partial<PdfBuild> = {}) => build([
    page([
      node({ id: "h", kind: "text", x: 10, y: 10, width: 180, height: 20, text: { content: "Title", style: style({ fontSize: 24 }) } }),
      node({ id: "box", x: 5, y: 5, width: 190, height: 90 }),
      node({ id: "p", kind: "text", x: 10, y: 40, width: 180, height: 20, text: { content: "Body text", style: style() } }),
      node({ id: "img", kind: "image", name: "Cat", meta: { alt: "A cat" }, x: 10, y: 70, width: 20, height: 20, image: { assetHash: "a".repeat(64), originalName: "", pixelWidth: 1, pixelHeight: 1 } }),
    ]),
  ], { tagged: true, headingOf: (n) => (n.id === "h" ? 1 : 0), language: "it", ...over });

  it("marks the content and builds a structure tree in reading order, read back with pdf.js", async () => {
    const { bytes } = await tagged();
    const text = Buffer.from(bytes).toString("latin1");
    expect(text).toContain("/MarkInfo<</Marked true>>");
    expect(text).toContain("/Lang(it)");
    expect(text).toContain("/StructTreeRoot");
    const content = await contentOf(bytes);
    expect(content).toContain("/H1 <</MCID 0>> BDC");
    expect(content).toContain("/P <</MCID 1>> BDC");
    expect(content).toContain("/Figure <</MCID 2>> BDC");
    expect(content).toContain("/Artifact BMC");
    expect((content.match(/BDC|BMC/g) ?? []).length).toBe((content.match(/EMC/g) ?? []).length);
    const doc = await read(bytes);
    const tree = await (await doc.getPage(1)).getStructTree();
    const roles = (function walk(n: { role: string; children?: unknown[] }): string[] { return [n.role, ...(n.children ?? []).flatMap((c) => walk(c as never))]; })(tree as never);
    expect(roles).toContain("H1");
    expect(roles).toContain("P");
    expect(roles).toContain("Figure");
  });

  it("tags every paragraph, a list as a list, an anchored image in its place, and leaves out what the master draws", async () => {
    const flat = { spaceBefore: 0, spaceAfter: 0, indentFirst: 0, indentLeft: 0, style: style() };
    const story = node({ id: "story", kind: "text", x: 10, y: 10, width: 180, height: 80, text: {
      content: "Intro\nTitle\nin the \uFFFC middle\none\ntwo\nfirst", style: style(),
      rich: { paragraphs: [flat, flat, flat, { ...flat, marker: "•" }, { ...flat, marker: "•" }, { ...flat, marker: "1." }], runs: [], inlines: [{ at: 19, id: "img", width: 5, height: 5 }] },
    } });
    const { bytes, report } = await build([page([
      story,
      node({ id: "aside", kind: "text", x: 200, y: 10, width: 50, height: 20, text: { content: "Aside", style: style() } }),
      node({ id: "img", kind: "image", name: "Cat", x: 30, y: 200, width: 5, height: 5, image: { assetHash: "a".repeat(64), originalName: "", pixelWidth: 1, pixelHeight: 1 } }),
      node({ id: "folio", kind: "text", fromMaster: true, x: 10, y: 0, width: 50, height: 10, text: { content: "12", style: style() } }),
    ])], { tagged: true, headingOf: (n, para) => (n.id === "story" && para === 1 ? 1 : 0) });
    expect(report.pages).toBe(1);
    const content = await contentOf(bytes);
    expect(content).toContain("/Artifact <</Type/Pagination>> BDC");
    expect((content.match(/BDC|BMC/g) ?? []).length).toBe((content.match(/EMC/g) ?? []).length);
    const tree = await (await (await read(bytes)).getPage(1)).getStructTree();
    type N = { role?: string; children?: N[] };
    const shape = (n: N): string => (n.role ? `${n.role}${n.children?.some((c) => c.role) ? `(${n.children.map(shape).filter(Boolean).join(" ")})` : ""}` : "");
    expect(shape(tree as N)).toBe("Root(Document(P H1 P Figure L(LI(LBody) LI(LBody)) L(LI(LBody)) P))");
  });

  it("tags its links, and says it is PDF/UA only when nothing speaks against it", async () => {
    const t = node({ id: "t", kind: "text", x: 0, y: 0, width: 90, height: 20, text: { content: "Site", style: style() } });
    const spec = { ...page([t]), links: [{ rect: { x: 0, y: 50, width: 9, height: 9 }, page: 0, label: "Shape" }, { rect: t, url: "https://example.com", label: "Site", nodeId: "t" }] };
    const raw = Buffer.from((await build([spec], { tagged: true })).bytes).toString("latin1");
    expect(raw).toContain("/Contents(Site)/StructParent 2");
    expect(raw).toMatch(/\/ParentTreeNextKey 3/);
    expect(raw.match(/\/S\/Link\/P/g)).toHaveLength(2);
    expect(raw).toMatch(/\/Nums\[0\[[^\]]*\] 1 \d+ 0 R 2 \d+ 0 R\]/);
    // The font is not embedded: the file is tagged, and does not claim the standard.
    expect(raw).toContain("/Subtype/XML");
    expect(raw).not.toContain("<pdfuaid:part>");
    const inter = node({ id: "t", kind: "text", x: 0, y: 0, width: 90, height: 20, text: { content: "Site", style: style({ fontFamily: "Inter" }) } });
    const embedded = await build([page([inter])], { tagged: true, faces: [{ face: { id: "f", family: "Inter", weight: "400", style: "normal", assetHash: "x" }, data: new Uint8Array(readFileSync("public/fonts/Inter-400.ttf")) }] });
    expect(Buffer.from(embedded.bytes).toString("latin1")).toContain("<pdfuaid:part>1</pdfuaid:part>");
  });

  it("tags a table as one, with its headers, its merged cells and the empty ones", async () => {
    const cell = (id: string, x: number, y: number) => node({ id, kind: "text", x, y, width: 40, height: 20, text: { content: id, style: style() } });
    const one = { rowSpan: 1, colSpan: 1 };
    const table = { id: "tb", rows: [[{ nodeId: "Name", head: true, ...one }, { nodeId: "Price", head: true, ...one }], [{ nodeId: "Tea", head: false, ...one }, { nodeId: "none", head: false, ...one }], [{ nodeId: "All", head: false, rowSpan: 1, colSpan: 2 }]] };
    const { bytes } = await build([page([cell("Before", 0, 0), cell("Name", 0, 30), cell("Price", 50, 30), cell("Tea", 0, 60), cell("All", 0, 90), cell("After", 0, 120)])], {
      tagged: true, tableOf: (id) => (table.rows.flat().some((c) => c.nodeId === id) ? table : null),
    });
    const raw = Buffer.from(bytes).toString("latin1");
    expect(raw.match(/\/S\/(Table|TR|TH|TD)\b/g)!.map((m) => m.slice(3)).sort()).toEqual(["TD", "TD", "TD", "TH", "TH", "TR", "TR", "TR", "Table"]);
    expect(raw).toContain("/A<</O/Table/Scope/Column>>");
    expect(raw).toContain("/A<</O/Table/ColSpan 2>>");
    const tree = await (await (await read(bytes)).getPage(1)).getStructTree();
    type N = { role?: string; children?: N[] };
    const roles = (n: N): string[] => [...(n.role ? [n.role] : []), ...(n.children ?? []).flatMap(roles)];
    expect(roles(tree as N).slice(0, 4)).toEqual(["Root", "Document", "P", "Table"]);
    expect(roles(tree as N).at(-1)).toBe("P");
  });

  it("tags the paragraphs of an unstyled text too, and keeps the space a line broke at", async () => {
    const { bytes } = await build([page([node({ id: "t", kind: "text", x: 0, y: 0, width: 60, height: 90, text: { content: "aaaaa bbbbb ccccc\nddd", style: style() } })])], { tagged: true });
    const content = await contentOf(bytes);
    expect(content.match(/\/P <</g)).toHaveLength(2);
    // pdf.js trims the end of a line when it reads it back: what is written is looked at.
    expect(content.match(/\((.*)\) Tj/g)).toEqual(["(aaaaa ) Tj", "(bbbbb ) Tj", "(ccccc) Tj", "(ddd) Tj"]);
  });

  it("writes none of it unless asked", async () => {
    const { bytes } = await tagged({ tagged: false });
    expect(Buffer.from(bytes).toString("latin1")).not.toContain("StructTreeRoot");
    expect(await contentOf(bytes)).not.toContain("BDC");
  });
});

describe("buildPdf — overprint", () => {
  it("writes an overprint graphics state for the nodes that ask for it, and only for them", async () => {
    const { bytes } = await build([page([
      node({ id: "a", x: 0, y: 0, meta: { overprint: "fill" } }),
      node({ id: "b", x: 20, y: 0, meta: { overprint: "both" } }),
      node({ id: "c", x: 40, y: 0 }),
    ])]);
    const raw = Buffer.from(bytes).toString("latin1");
    expect(raw).toContain("/Type/ExtGState/op true/OPM 1");
    expect(raw).toContain("/Type/ExtGState/op true/OP true/OPM 1");
    const content = await contentOf(bytes);
    expect((content.match(/\/OPf gs/g) ?? []).length).toBe(1);
    expect((content.match(/\/OPfs gs/g) ?? []).length).toBe(1);
  });
});

describe("buildPdf — right-to-left and CJK text with a real font", () => {
  const { existsSync } = require("node:fs") as typeof import("node:fs");
  const free = "/usr/share/fonts/truetype/freefont/FreeSerif.ttf";
  const textOf = async (bytes: Uint8Array) => {
    const doc = await read(bytes);
    const items = (await (await doc.getPage(1)).getTextContent()).items as { str: string }[];
    return items.map((i) => i.str).join("");
  };
  const embedded = (family: string, path: string, content: string, over: Partial<PdfBuild> = {}) => build(
    [page([node({ id: "t", kind: "text", x: 10, y: 10, width: 180, height: 40, text: { content, style: style({ fontFamily: family }) } })])],
    { faces: [{ face: { id: "f", family, weight: "400", style: "normal", assetHash: "x" }, data: new Uint8Array(readFileSync(path)) }], ...over },
  );

  it.skipIf(!existsSync(free))("shapes Arabic into joined forms and reorders it, so the PDF reads right to left", async () => {
    const { bytes, report } = await embedded("FreeSerif", free, "بيت");
    expect(report.missingGlyphs).toEqual([]);
    // pdf.js returns right-to-left text in logical order: beh initial, yeh medial, teh final. Joined forms mean the glyphs were drawn
    // shaped and in visual order (unshaped input would come back as the plain letters).
    expect(await textOf(bytes)).toBe("\ufe91\ufef4\ufe96");
  });

  it.skipIf(!existsSync(free))("orders Hebrew and keeps embedded Latin words readable", async () => {
    const { bytes } = await embedded("FreeSerif", free, "אב abc ג");
    expect(await textOf(bytes)).toBe("אב abc ג"); // read back in logical order by pdf.js, so it was drawn in visual order
  });

  it.skipIf(!existsSync(free))("leaves left-to-right text untouched", async () => {
    const { bytes } = await embedded("FreeSerif", free, "Plain text");
    expect(await textOf(bytes)).toBe("Plain text");
  });
});

describe("buildPdf — shapes as the canvas draws them", () => {
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const drawn = async (...nodes: NodeLite[]) => contentOf((await build([page(nodes)])).bytes);
  const line = (over: object) => node({
    id: "l", kind: "vector", x: 20, y: 20, width: 60, height: 0, fills: [], strokes: [{ color: black, weight: 2, align: "center", ...over }],
    vector: { subpaths: [{ closed: false, anchors: [0, 60].map((x) => ({ x, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 })) }] },
  });

  it("a star is a star, not the box around it, also as a mask", async () => {
    const star = node({ id: "s", kind: "star", points: 5, innerRatio: 0.5, x: 10, y: 10, width: 40, height: 40 });
    const out = await drawn(star);
    expect(out).toContain("30 10 m");
    expect(out.match(/ l$/gm)?.length).toBe(9);
    expect(await drawn({ ...star, isMask: true }, node({ id: "x", width: 100, height: 100 }))).toMatch(/30 10 m[^W]*W\* n/);
  });

  const fade = (kind: "linear" | "angular" | "diamond") => ({ r: 1, g: 0, b: 0, a: 1, gradient: { kind, x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 1, a: 1 }, position: 1 }] } });

  it("a border with a gradient is painted with it, where the shape is and turned with it", async () => {
    const box = node({ id: "g", x: 10, y: 20, width: 40, height: 20, strokes: [{ color: fade("linear"), weight: 4, align: "center" }] });
    const { bytes } = await build([page([box])]);
    const raw = Buffer.from(bytes).toString("latin1");
    expect(await contentOf(bytes)).toContain("/Pattern CS /Pt1 SCN");
    expect(raw).toMatch(/\/PatternType 2\/Shading \d+ 0 R\/Matrix\[0\.75 0 0 -0\.75 0 75\]/);
    expect(raw).toContain("/Pattern<</Pt1 ");
    // Turned a quarter around (30, 30): the corner (0, 0) of its space is at (60, 0) of the page.
    const turned = Buffer.from((await build([page([{ ...box, rotation: 90 }])])).bytes).toString("latin1");
    expect(turned).toContain("/Matrix[0 -0.75 -0.75 0 45 75]");
  });

  it("an angular or a diamond gradient is not a radial one", async () => {
    for (const kind of ["angular", "diamond"] as const) {
      const raw = Buffer.from((await build([page([node({ id: "g", width: 40, height: 40, fills: [fade(kind)] })])])).bytes).toString("latin1");
      expect(raw).not.toContain("/ShadingType 3");
      expect(raw).toContain("/Subtype/Image");
    }
  });

  it("a shape is faded as one: its own alpha and its border are inside the group", async () => {
    const { bytes, report } = await build([page([node({ id: "o", x: 10, y: 10, width: 40, height: 40, opacity: 0.5, fills: [{ r: 0, g: 0, b: 1, a: 0.4 }], strokes: [{ color: black, weight: 8, align: "center" }] })])]);
    const raw = Buffer.from(bytes).toString("latin1"), out = await contentOf(bytes);
    expect(raw).toMatch(/\/Subtype\/Form\/BBox\[5 5 55 55\]\/Group<<\/S\/Transparency/);
    expect(out).toMatch(/\/GS1 gs\n\/Gr\d+ Do/);
    expect(raw).toContain("/ca 0.5/CA 0.5");
    expect(raw).toContain("/ca 0.4/CA 1");
    expect(report.pages).toBe(1);
    expect((await (await read(bytes)).getPage(1)).view).toHaveLength(4);
  });

  it("every shadow of a shape is painted, and the border casts with it", async () => {
    const effects: NodeLite["effects"] = [
      { kind: "dropShadow", color: { r: 1, g: 0, b: 0, a: 1 }, offsetX: 3, offsetY: 3, blur: 0 }, { kind: "dropShadow", color: { r: 0, g: 1, b: 0, a: 1 }, offsetX: -3, offsetY: -3, blur: 0 },
    ];
    const out = await drawn(node({ id: "s", width: 40, height: 40, effects, strokes: [{ color: black, weight: 4, align: "center" }] }));
    expect(out).toMatch(/1 0 0 1 -3 -3 cm\n0 1 0 RG\n4 w\n[^Q]*B\nQ\n[^Q]*1 0 0 1 3 3 cm\n1 0 0 RG\n4 w\n[^Q]*B\nQ/);
  });

  it("a turned shape is turned around its centre", async () => {
    expect(await drawn(node({ id: "r", x: 10, y: 10, width: 40, height: 20, rotation: 90 }))).toContain("0 1 -1 0 50 -10 cm");
  });

  it("arrowheads, brushes and a border on one side are there", async () => {
    expect(await drawn(line({ endCap: "triangle" }))).toMatch(/80 20 m\n72 23\.6 l\n72 16\.4 l\nh\nf/);
    expect(await drawn(line({ widthProfile: [{ position: 0, left: 1, right: 1 }, { position: 1, left: 0.2, right: 0.2 }] }))).toMatch(/h\nf\*/);
    expect(await drawn(node({ id: "b", width: 50, height: 50, strokes: [{ color: black, weight: 4, align: "inside", sides: { top: 0, right: 0, bottom: 4, left: 0 } }] }))).toContain("50 46 l");
  });
});
