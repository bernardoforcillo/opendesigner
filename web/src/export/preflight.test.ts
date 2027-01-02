import { resolveScene } from "@/store/variables";
import { setThreadMeasure } from "@/store/threads";
import { createTableOps } from "@/tools/tableOps";
import { applyOp } from "@/store/applyOp";
import { registerCatalog } from "@/i18n";
import { describe, it, expect } from "vitest";
import { TEMPLATE_RUNNING_HEADS, hasErrors, preflightReport, preflightScene } from "@/export/preflight";
import { PUBLISHING_TEMPLATES, templateOps } from "@/templates/catalog";
import { emptyScene } from "@/store/types";
import type { NodeLite, SceneState } from "@/store/types";
import type { PdfReport } from "@/pdf/write/pdfDocument";

const text = (id: string, family: string, content = "x", over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: "a", name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 20, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content, style: { fontFamily: family, fontSize: 16, fontWeight: "400", lineHeight: 1.2, align: "left" } }, ...over,
});
const sceneWith = (...nodes: NodeLite[]): SceneState => { const s = emptyScene("d", "Doc"); for (const n of nodes) s.nodes = s.nodes.set(n.id, n); return s; };
const codes = (l: { code: string }[]) => l.map((i) => i.code);

describe("preflightScene", () => {
  it("flags a font that is not uploaded, once per family, and makes it an error under PDF/X", () => {
    const s = sceneWith(text("a", "Garamond"), text("b", "Garamond"), text("c", "sans-serif"));
    const plain = preflightScene(s);
    expect(plain.filter((i) => i.code === "font-not-embedded")).toHaveLength(1);
    expect(plain[0]!.severity).toBe("warning");
    expect(preflightScene(s, { pdfx: "x4" }).find((i) => i.code === "font-not-embedded")!.severity).toBe("error");
  });
  it("says which link no file will carry, and nothing about a good one or a field to fill", () => {
    const at = (id: string, url: string) => text(id, "Inter", "x", { meta: { "link.url": url } });
    const found = preflightScene(sceneWith(at("bad", "click here"), at("good", "x.com"), at("field", "https://x.com/{{Id}}"), text("none", "Inter"))).filter((i) => i.code === "bad-link");
    expect(found.map((i) => i.nodeId)).toEqual(["bad"]);
    expect(found[0]!.message).toBe('"bad" leads to "click here", which is not an address: the link is left out of the files.');
  });
  it("accepts the app's own font, which is embedded from the copy that ships with it", () => {
    expect(codes(preflightScene(sceneWith(text("a", "Inter"))))).not.toContain("font-not-embedded");
    expect(codes(preflightScene(sceneWith(text("a", "Inter")), { pdfx: "x4" }))).not.toContain("font-not-embedded");
  });
  it("warns about a book still called Untitled, until it is renamed or given a title", () => {
    const book = (name: string, title?: string): SceneState => ({ ...sceneWith(text("a", "Inter")), name, settings: { vertical: "publishing", ...(title ? { book: { title } } : {}) } as SceneState["settings"] });
    expect(codes(preflightScene(book("Untitled book 2")))).toContain("book-untitled");
    // A blank sheet has nothing to publish yet.
    expect(codes(preflightScene({ ...book("Untitled book"), nodes: emptyScene("d", "d").nodes }))).not.toContain("book-untitled");
    expect(codes(preflightScene(book("My Own Book")))).not.toContain("book-untitled");
    expect(codes(preflightScene(book("Untitled book", "My Own Book")))).not.toContain("book-untitled");
    // The name a book is given in another language of the interface is no more of a title.
    registerCatalog("it", { "Untitled book": "Libro senza titolo" });
    expect(codes(preflightScene(book("Libro senza titolo 3")))).toContain("book-untitled");
    // A screen design is not a book: its name is nobody's title.
    expect(codes(preflightScene(emptyScene("d", "Untitled")))).not.toContain("book-untitled");
  });
  it.each(PUBLISHING_TEMPLATES.filter((t) => !t.id.startsWith("blank")).map((t) => [t.id, t] as const))("%s: says the running head is still the template's once the cover has its own title", (_, t) => {
    const rewrite = (s: SceneState, at: (n: NodeLite) => boolean): SceneState => {
      const n = [...s.nodes.values()].find(at)!;
      return { ...s, nodes: s.nodes.set(n.id, { ...n, text: { ...n.text!, content: "My Own" } }) };
    };
    const start = templateOps(t, "d", "page1").reduce((s, op) => applyOp(s, op), emptyScene("d", "My Own"));
    const isMaster = (s: SceneState, id: string) => !!s.pages.find((p) => p.id === id)?.isMaster;
    const head = [...start.nodes.values()].find((n) => n.text && isMaster(start, n.parentId) && n.text.content in TEMPLATE_RUNNING_HEADS)!;
    // Fresh from the template the two agree: nothing to say yet.
    expect(codes(preflightScene(start))).not.toContain("running-head-template");
    const titled = rewrite(start, (n) => n.text?.content === TEMPLATE_RUNNING_HEADS[head.text!.content] && !isMaster(start, n.parentId));
    expect(preflightScene(titled).find((i) => i.code === "running-head-template")).toMatchObject({ severity: "warning", nodeId: head.id, pageId: head.parentId });
    expect(codes(preflightScene(rewrite(titled, (n) => n.id === head.id)))).not.toContain("running-head-template");
  });
  it("accepts an uploaded family", () => {
    const s = sceneWith(text("a", "Garamond, serif"));
    s.fonts = { f: { id: "f", family: "garamond", weight: "400", style: "normal", assetHash: "h" } };
    expect(codes(preflightScene(s))).not.toContain("font-not-embedded");
  });
  it("warns of a table that runs past the bottom of its page, and not of one that fits", () => {
    const base = emptyScene("d", "d");
    base.pages = base.pages.map((p) => ({ ...p, width: 400, height: 300 }));
    const fits = createTableOps(base, "page1", 20, 20, 5, 2, 100, 28, 1)!;
    expect(codes(preflightScene(fits.ops.reduce(applyOp, base)))).not.toContain("table-off-page");
    const long = createTableOps(base, "page1", 20, 20, 12, 2, 100, 28, 1)!;
    const found = preflightScene(long.ops.reduce(applyOp, base)).find((f) => f.code === "table-off-page");
    expect(found?.nodeId).toBe(long.selection[0]);
    expect(found?.pageId).toBe("page1");
    // Moved down, one that fitted no longer does.
    const id = fits.selection[0]!;
    const at = fits.ops.reduce(applyOp, base);
    const moved = { ...at, nodes: at.nodes.set(id, { ...at.nodes.get(id)!, y: 200 }) };
    expect(codes(preflightScene(moved))).toContain("table-off-page");
  });
  it("warns of a table that runs past the side of its page", () => {
    const base = emptyScene("d", "d");
    base.pages = base.pages.map((p) => ({ ...p, width: 400, height: 300 }));
    const table = (cols: number) => codes(preflightScene(createTableOps(base, "page1", 20, 20, 2, cols, 100, 28, 1)!.ops.reduce(applyOp, base)));
    expect(table(3)).not.toContain("table-off-side");
    expect(table(4)).toContain("table-off-side");
  });

  it("finds a story longer than its frames, in the document as it is edited", () => {
    setThreadMeasure((st) => (s) => s.length * (st.fontSize || 16) * 0.5);
    const frame = (id: string, content: string, next?: string): NodeLite => ({
      id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 50, height: 10, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
      text: { content, style: { fontFamily: "", fontSize: 10, fontWeight: "", lineHeight: 1, align: "left" } }, ...(next ? { meta: { "text.next": next } } : {}),
    });
    const story = (content: string): SceneState => {
      const s = emptyScene("d", "d");
      return { ...s, nodes: s.nodes.set("a", frame("a", content, "b")).set("b", frame("b", "")) };
    };
    const found = (s: SceneState) => preflightScene(s).filter((i) => i.code === "overset-story").map((i) => [i.nodeId, i.pageId, i.args?.name]);
    expect(found(story("aaaa bbbb cccc dddd eeee ffff"))).toEqual([["b", "page1", "a"]]);
    expect(found(resolveScene(story("aaaa bbbb cccc dddd eeee ffff")))).toEqual([["b", "page1", "a"]]);
    expect(found(story("aaaa"))).toEqual([]);
    setThreadMeasure(null);
  });

  it("finds overset text with a measure", () => {
    const s = sceneWith(text("a", "x", "aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd", { width: 100, height: 20 }));
    expect(codes(preflightScene(s, {}, (t) => t.length * 10))).toContain("overset");
    expect(codes(preflightScene(s))).not.toContain("overset");
    // Named as the Layers panel names it: "Text" is what every text is called until someone renames it.
    const unnamed = sceneWith(text("t", "Inter", "Once upon a time", { name: "Text" }));
    expect(preflightScene(unnamed, {}, (t) => t.length * 100).find((i) => i.code === "overset")?.args).toEqual({ name: "Once upon a time" });
  });
  it("wants a bleed when printing with bleed or marks, and sizes on pages", () => {
    const s = sceneWith();
    s.pages = [{ id: "page1", name: "One", width: 100, height: 100 }, { id: "p2", name: "Free" }];
    expect(codes(preflightScene(s))).toEqual(["page-unsized"]);
    expect(codes(preflightScene(s, { marks: true }))).toEqual(["page-unsized", "no-bleed"]);
    s.pages = ["One", "Two", "Three"].map((name) => ({ id: name, name, width: 100, height: 100 }));
    expect(preflightScene(s, { bleed: true }).map((i) => i.message)).toEqual(["3 pages have no bleed; artwork that reaches the edge may show white slivers when trimmed."]);
  });
  it("finds what reaches the edge of a page with a bleed and stops there", () => {
    const at = (over: Partial<NodeLite>, page: object = {}, settings = {}) => {
      const n = { ...text("g", "Inter", ""), kind: "rect" as const, text: undefined, x: 0, y: 0, width: 100, height: 100, fills: [{ r: 1, g: 0, b: 0, a: 1 }], ...over };
      const s = { ...sceneWith(n), settings, pages: [{ id: "page1", name: "One", width: 100, height: 100, bleed: 9, ...page }] };
      return codes(preflightScene(s, { live: true })).includes("stops-at-trim");
    };
    expect(at({})).toBe(true);
    expect(at({ x: -9, y: -9, width: 118, height: 118 })).toBe(false);
    expect(at({ x: -9, y: -9, width: 118, height: 109 })).toBe(true); // the foot
    expect(at({ x: 10, y: 10, width: 50, height: 50 })).toBe(false);
    expect(at({ x: 100, width: 50 })).toBe(false); // put aside
    expect(at({ fills: [{ r: 1, g: 1, b: 1, a: 1 }] })).toBe(false);
    expect(at({}, { bleed: 0 })).toBe(false);
    // The first page is a right one: its left edge is in the fold.
    expect(at({ x: 0, y: -9, width: 109, height: 118 }, {}, { facingPages: true })).toBe(false);
    expect(at({ x: 0, y: -9, width: 109, height: 118 })).toBe(true);
  });
  it("says so of a PDF for the press, and not of one for the screen", () => {
    const s = { ...sceneWith({ ...text("g", "Inter", ""), kind: "rect", text: undefined, x: 0, y: 0, width: 100, height: 100, fills: [{ r: 1, g: 0, b: 0, a: 1 }] }), pages: [{ id: "page1", name: "One", width: 100, height: 100, bleed: 9 }] };
    expect(codes(preflightScene(s, { bleed: true }))).toEqual(["stops-at-trim"]);
    expect(codes(preflightScene(s))).toEqual([]);
  });
  it("mentions layers that do not print and spot colours", () => {
    const s = sceneWith();
    s.layers = [{ id: "l", name: "Notes", noPrint: true }];
    s.variables = { v: { id: "v", collectionId: "c", name: "Brand", type: "color", values: {}, swatch: true, spotName: "PANTONE 485 C" } };
    const c = codes(preflightScene(s));
    expect(c).toContain("no-print-layer");
    expect(c).toContain("spot-colours");
  });
});

describe("preflightReport", () => {
  const base: PdfReport = { pages: 1, pdfx: "none", substitutedFonts: [], missingGlyphs: [], embeddedFonts: 0, spots: [], usesRgb: false, usesCmyk: false, transparency: false, transparencyFlattened: false, flattened: [], lowResolution: [], fontBytesSaved: 0, validation: { pdfx: null, pdfua: { standard: "PDF/UA-1", checks: [], conformant: false } } };
  it("warns that opacity was flattened onto white under X-1a / X-3 only", () => {
    const r = { ...base, transparencyFlattened: true };
    expect(codes(preflightReport(r, { pdfx: "x3" }))).toContain("transparency-flattened");
    expect(codes(preflightReport(r, { pdfx: "x4" }))).not.toContain("transparency-flattened");
  });
  it("reports resolution, transparency and RGB against the chosen mode", () => {
    const r = { ...base, transparency: true, usesRgb: true, lowResolution: [{ page: "One", hash: "h", ppi: 72 }], flattened: ["n"] };
    const x1a = preflightReport(r, { pdfx: "x1a" });
    expect(codes(x1a)).toEqual(["low-resolution", "transparency", "rgb", "effects"]);
    expect(hasErrors(x1a)).toBe(true);
    const x4 = preflightReport(r, { pdfx: "x4" });
    expect(codes(x4)).not.toContain("transparency");
    expect(hasErrors(preflightReport({ ...base, lowResolution: [{ page: "One", hash: "h", ppi: 72 }] }))).toBe(false);
  });
  it("reports unreadable assets", () => {
    expect(codes(preflightReport(base, {}, 2, 1))).toEqual(["missing-image", "font-unreadable"]);
  });
});
