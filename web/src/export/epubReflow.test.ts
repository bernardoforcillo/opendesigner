import { describe, it, expect } from "vitest";
import { inflateRawSync } from "node:zlib";
import { buildReflowEpub, buildReflowHtml } from "@/export/epubReflow";
import { pageReadingText } from "@/export/readingText";
import { resolveScene } from "@/store/variables";
import { headingsOf } from "@/store/textTokens";
import { emptyScene } from "@/store/types";
import { applyOp } from "@/store/applyOp";
import { placeTableAcrossPagesOps, placeTableOps } from "@/tools/placeDocument";
import { mergeCellsOps } from "@/tools/tableOps";
import type { NodeLite, SceneState } from "@/store/types";

const style = { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const };
const text = (id: string, y: number, content: string, over: Partial<NodeLite> = {}, page = "page1"): NodeLite => ({
  id, parentId: page, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y, width: 200, height: 50, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content, style }, ...over,
});

// zipStore writes STORED entries: read the file back by scanning local headers.
function unzip(data: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let o = 0; o + 30 < data.length && v.getUint32(o, true) === 0x04034b50;) {
    const method = v.getUint16(o + 8, true), size = v.getUint32(o + 18, true), nl = v.getUint16(o + 26, true), xl = v.getUint16(o + 28, true);
    const name = new TextDecoder().decode(data.subarray(o + 30, o + 30 + nl));
    const body = data.subarray(o + 30 + nl + xl, o + 30 + nl + xl + size);
    out.set(name, new TextDecoder().decode(method === 8 ? inflateRawSync(body) : body));
    o += 30 + nl + xl + size;
  }
  return out;
}

function book(): SceneState {
  const s = emptyScene("d", "Book");
  s.textStyles = {
    h1: { id: "h1", name: "Title", style: { ...style, fontSize: 32, fontWeight: "700" }, outlineLevel: 1 },
    h2: { id: "h2", name: "Section", style: { ...style, fontSize: 24 }, outlineLevel: 2 },
    body: { id: "body", name: "Body", style: { ...style, align: "justify" }, spaceAfter: 8 },
    em: { id: "em", name: "Emph", kind: "character", style: { ...style, italic: true } },
  };
  s.pages = [{ id: "page1", name: "One" }, { id: "p2", name: "Two" }];
  const a = text("a", 0, "Chapter One\nIntro\nA body with *stress* and a note[^the note text] here.", {
    text: { content: "Chapter One\nIntro\nA body with *stress* and a note[^the note text] here.", style, paragraphStyles: ["h1", "h2", "body"], runs: [{ start: 30, end: 38, styleId: "em" }] },
  });
  const b = text("b", 0, "Chapter Two\nMore & more <text>", { text: { content: "Chapter Two\nMore & more <text>", style, paragraphStyles: ["h1", "body"] } }, "p2");
  for (const n of [a, b]) s.nodes = s.nodes.set(n.id, n);
  return s;
}

describe("buildReflowEpub", () => {
  it("is a reflowable package: no pre-paginated layout, one chapter per level-1 heading", () => {
    const files = unzip(buildReflowEpub(book(), { title: "Book", modified: "2026-01-01T00:00:00Z" }, new Map()));
    const opf = files.get("OEBPS/content.opf")!;
    expect(opf).not.toContain("pre-paginated");
    expect(opf).toContain("chapter-001.xhtml");
    expect(opf).toContain("chapter-002.xhtml");
    expect([...files.keys()][0]).toBe("mimetype");
  });

  it("a style given to the whole text sets its type and its heading level, not the lists and spaces of paragraphs", () => {
    const s = book();
    s.textStyles = { ...s.textStyles, big: { id: "big", name: "Big", style: { ...style, fontSize: 40 }, outlineLevel: 1, spaceAfter: 30, listKind: "bullet" } };
    s.nodes = s.nodes.set("w", { ...text("w", 0, "Foreword"), orderKey: "0", y: -50, textStyleId: "big" });
    const files = unzip(buildReflowEpub(s, { title: "Book", modified: "2026-01-01T00:00:00Z" }, new Map()));
    const first = files.get("OEBPS/chapter-001.xhtml")!;
    expect(first).toMatch(/<h1 class="p1" id="h1">Foreword<\/h1>/);
    expect(files.get("OEBPS/nav.xhtml")).toContain(">Foreword</a>");
    const rule = files.get("OEBPS/style.css")!.split("\n").find((l) => l.startsWith(".p1{"))!;
    expect(rule).toContain("font-size");
    expect(rule).not.toContain("40px");
    expect(rule).not.toMatch(/margin[^;}]*[1-9]/);
  });

  it("sets headings as h1/h2, body as p with a style class, and turns styles into CSS", () => {
    const files = unzip(buildReflowEpub(book(), { title: "Book" }, new Map()));
    const c1 = files.get("OEBPS/chapter-001.xhtml")!;
    expect(c1).toMatch(/<h1 class="p1" id="h1">Chapter One<\/h1>/);
    expect(c1).toMatch(/<h2 class="p2" id="h2">Intro<\/h2>/);
    expect(c1).toMatch(/<p class="p3">A body with /);
    const css = files.get("OEBPS/style.css")!;
    expect(css).toContain("font-size:2em");
    expect(css).toContain("text-align:justify");
    expect(css).toContain("margin-bottom:0.5em");
  });

  it("the body size of the book is the reader's 1em: a book set in 12 px is not written at three quarters", () => {
    const s = book();
    s.textStyles = {
      h1: { id: "h1", name: "Title", style: { ...style, fontSize: 24, fontWeight: "700" }, outlineLevel: 1, spaceAfter: 12 },
      h2: { id: "h2", name: "Section", style: { ...style, fontSize: 18 }, outlineLevel: 2 },
      body: { id: "body", name: "Body", style: { ...style, fontSize: 12 }, spaceAfter: 6 },
      // A character style with a size of its own (9 px), and one without.
      em: { id: "em", name: "Small", kind: "character", style: { ...style, fontSize: 9 } },
    };
    const css = unzip(buildReflowEpub(s, { title: "Book" }, new Map())).get("OEBPS/style.css")!;
    const rule = (c: string) => css.split("\n").find((l) => l.startsWith(`.${c}{`)) ?? "";
    expect(rule("p1")).toContain("font-size:2em"); // 24 / 12
    expect(rule("p1")).toContain("margin-bottom:0.5em"); // 12 px in its own 24 px em
    expect(rule("p2")).toContain("font-size:1.5em");
    expect(rule("p3")).not.toContain("font-size"); // the body: 1em, the reader's size
    expect(rule("p3")).toContain("margin-bottom:0.5em"); // 6 px in its own 12 px em
    expect(rule("c1")).toContain("font-size:0.75em"); // 9 inside a 12 px paragraph
    // A line height worked out from a leading (16 / 11) is written to three places, not sixteen.
    s.textStyles = { ...s.textStyles, body: { ...s.textStyles.body!, style: { ...s.textStyles.body!.style, lineHeight: 16 / 11 } } };
    expect(unzip(buildReflowEpub(s, { title: "Book" }, new Map())).get("OEBPS/style.css")!).toContain("line-height:1.455;");
    // The HTML page keeps the document's own sizes (1em = 16 px there).
    expect(buildReflowHtml(s, { title: "Book" }, new Map())).toContain("font-size:0.75em");
  });

  it("applies character styles as spans and footnotes as numbered notes", () => {
    const files = unzip(buildReflowEpub(book(), { title: "Book" }, new Map()));
    const c1 = files.get("OEBPS/chapter-001.xhtml")!;
    expect(c1).toContain('<span class="c1">*stress*</span>');
    expect(c1).toContain('<a epub:type="noteref" role="doc-noteref" id="r1" href="#fn1"><sup>1</sup></a>');
    expect(c1).toContain('<aside epub:type="footnote" role="doc-footnote" class="note" id="fn1">');
    expect(c1).toContain("the note text");
    expect(c1).not.toContain("[^");
  });

  it("escapes markup in the text and builds a nested navigation from the headings", () => {
    const files = unzip(buildReflowEpub(book(), { title: "Book" }, new Map()));
    expect(files.get("OEBPS/chapter-002.xhtml")!).toContain("More &amp; more &lt;text&gt;");
    const nav = files.get("OEBPS/nav.xhtml")!;
    expect(nav).toContain('<li><a href="chapter-001.xhtml#h1">Chapter One</a><ol><li><a href="chapter-001.xhtml#h2">Intro</a></li></ol></li>');
    expect(nav).toContain('href="chapter-002.xhtml#h3">Chapter Two');
  });

  it("places images in reading order and packages their bytes", () => {
    const s = book();
    const img: NodeLite = { id: "im", parentId: "page1", orderKey: "z", name: "Photo", visible: true, opacity: 1, x: 0, y: 100, width: 50, height: 50, rotation: 0, fills: [], strokes: [], kind: "image", cornerRadius: 0, clipsContent: false, image: { assetHash: "abc" } };
    s.nodes = s.nodes.set("im", img);
    const files = unzip(buildReflowEpub(s, { title: "Book" }, new Map([["abc", { bytes: new Uint8Array([1, 2, 3]), mime: "image/png" }]])));
    expect(files.get("OEBPS/chapter-001.xhtml")!).toContain('<figure><img src="images/img-1.png" alt="Photo"/></figure>');
    expect(files.has("OEBPS/images/img-1.png")).toBe(true);
    expect(files.get("OEBPS/content.opf")!).toContain('media-type="image/png"');
  });

  it("refuses a document with nothing to flow", () => {
    expect(() => buildReflowEpub(emptyScene("d", "E"), { title: "E" }, new Map())).toThrow(/nothing to export/);
  });
});

describe("long-document tokens in the reflowable book", () => {
  it("resolves cross-references, lists endnotes like notes and leaves hidden conditional text out", () => {
    const s = emptyScene("d", "Book");
    s.settings = { conditions: [{ name: "Web", visible: false }] };
    s.pages = [{ id: "page1", name: "One" }];
    s.nodes = s.nodes
      .set("a", text("a", 0, "Intro [=top]Start here\nSee [>top:text] on page [>top]. Done[*the source][?Web] web only[/?][!todo]"))
      .set("b", text("b", 50, "Second text"));
    const files = unzip(buildReflowEpub(s, { title: "Book" }, new Map()));
    const c = files.get("OEBPS/chapter-001.xhtml")!;
    expect(c).toContain("Intro Start here");
    expect(c).toContain('See <a href="#m1">Intro Start here</a> on page <a href="#m1">1</a>. Done');
    expect(c).not.toContain("web only");
    expect(c).not.toContain("todo");
    expect(c).toContain('epub:type="noteref"');
    expect(c).toContain("the source");
  });
});

describe("buildReflowHtml", () => {
  it("is one standalone page: semantic headings, a linked contents list, the styles as CSS", () => {
    const html = buildReflowHtml(book(), { title: "Book" }, new Map());
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain("<title>Book</title>");
    expect(html).toMatch(/<h1 class="p1" id="h1">Chapter One<\/h1>/);
    expect(html).toMatch(/<h2 class="p2" id="h2">Intro<\/h2>/);
    expect(html).toContain('<nav role="doc-toc"');
    expect(html).toContain('href="#h1"');
    expect(html).toContain("<style>");
    expect(html).not.toContain("epub:type");
  });

  it("inlines images as data URIs", () => {
    const s = book();
    const img: NodeLite = { id: "im", parentId: "page1", orderKey: "z", name: "Photo", visible: true, opacity: 1, x: 0, y: 100, width: 50, height: 50, rotation: 0, fills: [], strokes: [], kind: "image", cornerRadius: 0, clipsContent: false, image: { assetHash: "abc" } };
    s.nodes = s.nodes.set("im", img);
    const html = buildReflowHtml(s, { title: "Book" }, new Map([["abc", { bytes: new Uint8Array([1, 2, 3]), mime: "image/png" }]]));
    expect(html).toContain('<img src="data:image/png;base64,AQID" alt="Photo"/>');
  });

  it("refuses a document with nothing to flow", () => {
    expect(() => buildReflowHtml(emptyScene("d", "E"), { title: "E" }, new Map())).toThrow(/nothing to export/);
  });
});

describe("tables in the reflowable book", () => {
  const rows = [["Title", "Price"], ...Array.from({ length: 12 }, (_, i) => [`Book ${i + 1}`, i === 0 ? "1 < 2" : String(i)])];

  it("writes a table as a table, header and all, not one cell a paragraph", () => {
    const base = emptyScene("d", "List");
    const made = placeTableOps(base, rows.slice(0, 3), "page1", 20, 40);
    if (typeof made === "string") throw new Error(made);
    const scene = [...made.ops].reduce(applyOp, base);
    scene.nodes = scene.nodes.set("intro", text("intro", 0, "The list"));
    const html = buildReflowHtml(scene, { title: "List" }, new Map());
    expect(html).toContain("<thead>\n<tr><th scope=\"col\">Title</th><th scope=\"col\">Price</th></tr>\n</thead>");
    expect(html).toContain("<tr><td>Book 1</td><td>1 &lt; 2</td></tr>");
    expect(html).not.toContain("<p>Book 1</p>");
    // In reading order: the paragraph above it comes first.
    expect(html.indexOf("The list")).toBeLessThan(html.indexOf("<table>"));
    const files = unzip(buildReflowEpub(scene, { title: "List" }, new Map()));
    expect([...files.values()].some((f) => f.includes("<td>Book 2</td>"))).toBe(true);
  });

  it("a merged cell spans its columns, and the cells it covers are not written", () => {
    const base = emptyScene("d", "List");
    const made = placeTableOps(base, [["A", "B", "C"], ["Whole", "", "x"]], "page1", 0, 0);
    if (typeof made === "string") throw new Error(made);
    let scene = made.ops.reduce(applyOp, base);
    scene = mergeCellsOps(scene, { tableId: made.tableId, r0: 1, c0: 0, r1: 1, c1: 1 }).reduce(applyOp, scene);
    const html = buildReflowHtml(scene, { title: "List" }, new Map());
    expect(html).toContain('<tr><td colspan="2">Whole</td><td>x</td></tr>');
  });

  it("a table continued over pages is one table again", () => {
    const base = emptyScene("d", "List");
    base.pages = base.pages.map((p) => ({ ...p, width: 400, height: 300 }));
    const made = placeTableAcrossPagesOps(base, rows, "page1", { x: 20, y: 20, width: 360, height: 150 });
    if (typeof made === "string") throw new Error(made);
    expect(made.pages).toBeGreaterThan(1);
    const html = buildReflowHtml(made.ops.reduce(applyOp, base), { title: "List" }, new Map());
    expect(html.match(/<table>/g)).toHaveLength(1);
    expect(html.match(/<th scope="col">Title<\/th>/g)).toHaveLength(1);
    expect(html.match(/<td>Book \d+<\/td>/g)).toHaveLength(12);
    expect(html.indexOf("Book 3<")).toBeLessThan(html.indexOf("Book 11<"));
  });
});

describe("lists and images inside a story", () => {
  const png = "a".repeat(64);
  const story = (): SceneState => {
    const s = book();
    const pb = { ...style };
    s.textStyles = {
      ...s.textStyles,
      ul: { id: "ul", name: "Bullets", style: pb, listKind: "bullet" }, ol: { id: "ol", name: "Letters", style: pb, listKind: "number", listMarker: "#)", listNumberStyle: "a" },
    };
    const content = "One\ntwo\nfirst\nsecond\nSee [@pic12345] here\n[@pic12345]\nThe end";
    s.nodes = s.nodes.set("a", text("a", 0, content, { text: { content, style, paragraphStyles: ["ul", "ul", "ol", "ol", "body", "body", "body"] } }))
      .set("pic12345xyz", { ...text("pic12345xyz", 900, ""), kind: "image", text: undefined, name: "cat.png", meta: { alt: "A cat" }, image: { assetHash: png } } as NodeLite);
    return s;
  };
  const images = new Map([[png, { bytes: new Uint8Array([1]), mime: "image/png" }]]);
  it("writes real lists with the marks of the document, and each image where it stands", () => {
    const ch = unzip(buildReflowEpub(story(), { title: "B" }, images)).get("OEBPS/chapter-001.xhtml")!;
    expect(ch.replace(/ class="p\d+"/g, "")).toContain('<ul class="list">\n<li><span class="marker">•</span> One</li>\n<li><span class="marker">•</span> two</li>\n</ul>\n<ol class="list">\n<li><span class="marker">a)</span> first</li>\n<li><span class="marker">b)</span> second</li>\n</ol>');
    expect(ch).toMatch(/See <img src="images\/img-1\.png" alt="A cat"\/> here<\/p>\n<figure><img src="images\/img-1\.png" alt="A cat"\/><\/figure>\n<p[^>]*>The end/);
    expect(ch.match(/<img/g)).toHaveLength(2);
  });
  it("writes a table anchored in the story in its place, once", () => {
    let s = book();
    const placed = placeTableOps(s, [["Name", "Price"], ["Tea", "3"]], "page1", 0, 500);
    if (typeof placed === "string") throw new Error(placed);
    s = placed.ops.reduce(applyOp, s);
    const content = `Before\n[@${placed.tableId.slice(0, 8)}]\nAfter`;
    s = { ...s, nodes: s.nodes.set("a", text("a", 0, content, { text: { content, style, paragraphStyles: ["body", "body", "body"] } })) };
    const ch = unzip(buildReflowEpub(s, { title: "B" }, new Map())).get("OEBPS/chapter-001.xhtml")!;
    expect(ch.match(/<table>/g)).toHaveLength(1);
    expect(ch.indexOf("Before")).toBeLessThan(ch.indexOf("<table>"));
    expect(ch.indexOf("</table>")).toBeLessThan(ch.indexOf("After"));
  });
  it("carries them in the one HTML file too", () => {
    const html = buildReflowHtml(story(), { title: "B" }, images);
    expect(html.match(/<img src="data:image\/png;base64,AQ=="/g)).toHaveLength(2);
    expect(html).not.toContain("images/img-1");
  });
});

describe("links", () => {
  it("makes a linked text a link, around the number of its note", () => {
    const s = emptyScene("d", "Book");
    s.nodes = s.nodes.set("a", text("a", 0, "See the site[^a note] today", { meta: { "link.url": "https://x.com/?a=1&b=2" } }));
    const html = buildReflowHtml(s, { title: "T", identifier: "u", modified: "2020-01-01T00:00:00Z" } as never, new Map());
    const p = /<p>.*today.*<\/p>/.exec(html)![0];
    expect(p).toContain('<a href="https://x.com/?a=1&amp;b=2">See the site</a><a role="doc-noteref"');
    expect(p).toContain('<a href="https://x.com/?a=1&amp;b=2"> today</a>');
  });
});

describe("contents, index and references where there are no pages", () => {
  const guide = (): SceneState => {
    const s = book();
    const set = (n: NodeLite) => { s.nodes = s.nodes.set(n.id, n); };
    set(text("b", 0, "", { text: { content: "Chapter Two\nMore[#Sea:Boats] & more[=end]\nNotes\nand boats[#Sea:Boats][*A source]", style, paragraphStyles: ["h1", "body", "h2", "body"] } }, "p2"));
    set(text("c", 200, "", { text: { content: "See page [>end] or [>gone]", style, paragraphStyles: ["body"] } }));
    set(text("toc", 300, "", { meta: { "contents.kind": "toc" }, text: { content: "Chapter One\t1\nChapter Two\t2\nNotes\t2\nBy hand\t9", style, paragraphStyles: ["contents-1", "contents-1", "contents-2", "contents-1"] } }));
    set(text("index", 400, "", { meta: { "contents.kind": "index" }, text: { content: "Sea\nBoats\t2", style, paragraphStyles: ["index-entry", "index-entry-2"] } }));
    set(text("ends", 500, "", { meta: { "contents.kind": "endnotes" }, text: { content: "1. A source", style } }));
    return s;
  };
  it("EPUB: the lines are links without page numbers, and every link leads to something", () => {
    const files = unzip(buildReflowEpub(guide(), { title: "Book" }, new Map()));
    const one = files.get("OEBPS/chapter-001.xhtml")!, two = files.get("OEBPS/chapter-002.xhtml")!;
    expect(one).toContain('<a href="#h1">Chapter One</a>');
    expect(one).toContain('<a href="chapter-002.xhtml#h3">Chapter Two</a>');
    expect(one).toContain('<a href="chapter-002.xhtml#h4">Notes</a>');
    // A line somebody wrote stays, and leads nowhere.
    expect(one).toMatch(/>By hand<\/p>/);
    expect(one).toMatch(/>Boats <a href="chapter-002.xhtml#(\w+)">1<\/a>, <a href="chapter-002.xhtml#(\w+)">2<\/a><\/p>/);
    expect(one).toMatch(/See page <a href="chapter-002.xhtml#\w+">2<\/a> or \?\?/);
    // The endnotes are with their chapter: not a second time.
    expect([one, two].join("").split("A source")).toHaveLength(2);
    for (const page of [one, two]) for (const [, file, id] of page.matchAll(/href="([\w.-]*)#(\w+)"/g)) expect(file ? files.get(`OEBPS/${file}`)! : page).toContain(`id="${id}"`);
    expect([one, two].join("")).not.toContain("goto:");
  });
  it("HTML: the same, in one file", () => {
    const html = buildReflowHtml(guide(), { title: "Book" }, new Map());
    expect(html).toContain('<a href="#h3">Chapter Two</a></p>');
    for (const [, id] of html.matchAll(/href="#(\w+)"/g)) expect(html).toContain(`id="${id}"`);
    expect(html).not.toContain("goto:");
  });
});

describe("what is hidden, and the order", () => {
  const set = (s: SceneState, ...list: NodeLite[]) => { for (const n of list) s.nodes = s.nodes.set(n.id, n); };
  const h1 = (content: string) => ({ text: { content, style, paragraphStyles: ["h1"] } });
  it("a hidden text is not published: not in the text, the navigation, the reading text or the notes", () => {
    const s = book();
    set(s,
      text("draft", 300, "", { ...h1("Secret[^hidden note]"), visible: false }),
      text("off", 400, "", { kind: "frame", text: undefined, visible: false }), text("inside", 5, "", h1("Buried"), "off"),
      // A story goes on being read while one of its frames is seen.
      text("s1", 500, "Going on", { visible: false, meta: { "text.next": "s2" } }), text("s2", 600, ""),
    );
    const out = [...unzip(buildReflowEpub(s, { title: "Book" }, new Map())).values()].join("");
    for (const word of ["Secret", "hidden note", "Buried"]) expect(out).not.toContain(word);
    expect(out).toContain("Going on");
    expect(headingsOf(s).map((h) => h.text)).not.toContain("Secret");
    const drawn = resolveScene(s);
    expect(JSON.stringify(pageReadingText(drawn, "page1"))).not.toMatch(/Secret|Buried/);
    expect([...drawn.nodes.values()].some((n) => n.visible && n.text?.content.includes("hidden note"))).toBe(false);
  });
  it("a text in a frame is read where it is on the page", () => {
    const s = emptyScene("d", "d");
    s.pages = [{ id: "page1", name: "One" }];
    set(s, text("low", 300, "", { kind: "frame", text: undefined }), text("in", 5, "SECOND", {}, "low"), text("top", 100, "FIRST"));
    const html = buildReflowHtml(s, { title: "T" }, new Map());
    expect(html.indexOf("FIRST")).toBeLessThan(html.indexOf("SECOND"));
  });
  it("names the parts of the book in its language", () => {
    expect(buildReflowHtml(book(), { title: "T", language: "it-IT" }, new Map())).toContain('aria-label="Sommario"');
    expect(unzip(buildReflowEpub(book(), { title: "T", language: "pt-BR" }, new Map())).get("OEBPS/nav.xhtml")).toContain("Início do texto");
    expect(buildReflowHtml(book(), { title: "T", language: "fi" }, new Map())).toContain('aria-label="Contents"');
  });
});
