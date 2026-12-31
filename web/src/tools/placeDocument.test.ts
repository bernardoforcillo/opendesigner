import { describe, it, expect } from "vitest";
import { en } from "@/i18n/locales/en";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { emptyScene } from "@/store/types";
import { headingsOf } from "@/store/textTokens";
import { placeChaptersOps, parseDelimited, parseDocx, parseRtf, parseXlsx, placeTableAcrossPagesOps, placeTableOps, placeTextOps, runOnOps, PlaceError, type PlacedText } from "@/tools/placeDocument";
import { zipStore } from "@/export/zip";
import { META_NEXT, setThreadMeasure } from "@/store/threads";
import { resolveScene } from "@/store/variables";
import type { NodeLite, SceneState } from "@/store/types";
import { readTable, spanOf } from "@/tools/tableOps";

const fx = (n: string) => new Uint8Array(readFileSync(join(process.cwd(), "src/tools/__fixtures__", n)));

describe("place Word", () => {
  it("reads a .csv, in the encoding Excel saves too", () => {
    expect(parseDelimited(new TextEncoder().encode("\ufeffTitolo;Prezzo\r\n\"Uno; due\";12,50\r\n"))).toEqual([["Titolo", "Prezzo"], ["Uno; due", "12,50"]]);
    expect(parseDelimited(Uint8Array.from([..."Quantit"].map((c) => c.charCodeAt(0)).concat(0xe0)))).toEqual([["Quantità"]]);
    expect(() => parseDelimited(new Uint8Array())).toThrow(/empty/);
  });
  it("reads headings, text and bold/italic runs from a real .docx (deflated)", async () => {
    const ps = await parseDocx(fx("sample.docx"));
    expect(ps.map((p) => [p.level, p.text])).toEqual([[1, "Chapter One"], [0, "Plain, bold and italic text."], [2, "Section"], [0, "Second paragraph with café."]]);
    expect(ps[1]!.runs).toEqual([{ start: 7, end: 11, bold: true, italic: false }, { start: 16, end: 22, bold: false, italic: true }]);
  });
  it("refuses files that are not .docx", async () => {
    await expect(parseDocx(new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(PlaceError);
    await expect(parseDocx(fx("sample.xlsx"))).rejects.toThrow(/no word\/document.xml/);
  });
  it("places a styled frame whose headings reach the table of contents", async () => {
    const base = emptyScene("d", "d");
    const made = placeTextOps(base, await parseDocx(fx("sample.docx")), "page1", 20, 30, 300);
    expect(typeof made).not.toBe("string");
    const after = (made as { ops: Op[] }).ops.reduce(applyOp, base);
    expect(headingsOf(after).map((h) => [h.level, h.text])).toEqual([[1, "Chapter One"], [2, "Section"]]);
    const n = after.nodes.get((made as { nodeId: string }).nodeId)!;
    expect(n.text!.content.split("\n")).toHaveLength(4);
    expect(n.text!.runs!.map((r) => r.styleId)).toEqual(["placed-bold", "placed-italic"]);
  });
});

describe("the styles of a Word file", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const docx = (body: string, styles?: string) => zipStore([
    { name: "word/document.xml", data: new TextEncoder().encode(`<w:document ${W}><w:body>${body}</w:body></w:document>`) },
    ...(styles ? [{ name: "word/styles.xml", data: new TextEncoder().encode(`<w:styles ${W}>${styles}</w:styles>`) }] : []),
  ]);
  const p = (text: string, pPr = "", rPr = "") => `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t>${text}</w:t></w:r></w:p>`;
  const style = (id: string) => `<w:pStyle w:val="${id}"/>`, jc = (v: string) => `<w:jc w:val="${v}"/>`;

  it("are headings by what they are, not by the language of the Word that wrote them", async () => {
    const styles = `<w:style w:type="paragraph" w:styleId="Titolo1"><w:name w:val="heading 1"/></w:style>
      <w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Capitolo"><w:name w:val="Capitolo"/><w:basedOn w:val="Titolo1"/></w:style>
      <w:style w:type="paragraph" w:styleId="Titolosommario"><w:name w:val="TOC Heading"/><w:basedOn w:val="Titolo1"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Intestazione"><w:name w:val="header"/></w:style>`;
    const read = await parseDocx(docx(["Titolo1", "berschrift2", "Capitolo", "Titolosommario", "Intestazione"].map((id) => p(id, style(id))).join("") + p("own", '<w:outlineLvl w:val="0"/>'), styles));
    expect(read.map((x) => x.level)).toEqual([1, 2, 1, 0, 0, 1]);
    expect((await parseDocx(docx(p("a", style("Titolo2")) + p("b", style("Heading1")) + p("c"))))!.map((x) => x.level)).toEqual([2, 1, 0]);
  });
  it("give their words the bold and italic of a character style, unless the words say otherwise", async () => {
    const styles = `<w:style w:type="character" w:styleId="Enfasicorsivo"><w:name w:val="Emphasis"/><w:rPr><w:i/></w:rPr></w:style>`;
    const r = '<w:rStyle w:val="Enfasicorsivo"/>';
    const read = await parseDocx(docx(p("si", "", r) + p("no", "", `${r}<w:i w:val="0"/>`), styles));
    expect(read.map((x) => x.runs)).toEqual([[{ start: 0, end: 2, bold: false, italic: true }], []]);
  });
  it("keep the alignment: the usual one in the body style, the others in styles based on it", async () => {
    const styles = `<w:style w:type="paragraph" w:default="1" w:styleId="Normale"><w:name w:val="Normal"/><w:pPr>${jc("both")}</w:pPr></w:style><w:style w:type="paragraph" w:styleId="Titolo1"><w:name w:val="heading 1"/><w:pPr>${jc("center")}</w:pPr></w:style>`;
    const long = "Il porto ha tre moli e un faro spento da anni.";
    const read = await parseDocx(docx(p("Uno", style("Titolo1")) + p(long) + p("* * *", jc("center")) + p(long) + p("L'autore", jc("right")) + p("Un verso", jc("left")), styles));
    const place = (base: SceneState) => {
      const made = placeTextOps(base, read, "page1", 0, 0, 300) as PlacedText;
      const s = made.ops.reduce(applyOp, base);
      return { s, rich: resolveScene(s).nodes.get(made.nodeId)! };
    };
    const { s, rich } = place(emptyScene("d", "d"));
    expect(rich.text!.rich!.paragraphs.map((x) => x.style.align)).toEqual(["center", "justify", "center", "justify", "right", "left"]);
    expect(rich.text!.rich!.paragraphs[2]!.style.fontSize).toBe(12);
    // A second file goes in the styles as they are by then: the body's was changed.
    const body = s.textStyles["placed-body"]!;
    const again = place({ ...s, textStyles: { ...s.textStyles, "placed-body": { ...body, style: { ...body.style, align: "left" } } } });
    expect(again.rich.text!.rich!.paragraphs.map((x) => x.style.align)).toEqual(["center", "left", "center", "left", "right", "left"]);
  });
  it("turn the page where the file does: a break, a style, the end of a section", async () => {
    const styles = `<w:style w:type="paragraph" w:styleId="Capitolo"><w:name w:val="heading 1"/><w:pPr><w:pageBreakBefore/></w:pPr></w:style>`;
    const br = '<w:r><w:br w:type="page"/></w:r>';
    const read = await parseDocx(docx(p("Uno", style("Capitolo")) + p("a") + p("Due", style("Capitolo")) + p("b") + `<w:p>${br}</w:p>` + p("Tre") + p("c").replace("</w:p>", `${br}</w:p>`) + p("Quattro")
      + p("d", "<w:sectPr/>") + p("Cinque") + p("e", '<w:sectPr><w:type w:val="continuous"/></w:sectPr>') + p("f"), styles));
    expect(read.map((x) => (x.newPage ? "/" : "") + x.text.trim())).toEqual(["/Uno", "a", "/Due", "b", "/Tre", "c", "/Quattro", "d", "/Cinque", "e", "f"]);
    expect(parseRtf("{\\rtf1 \\pard uno\\par \\page due\\par tre\\page\\par quattro\\par}").map((x) => (x.newPage ? "/" : "") + x.text)).toEqual(["uno", "/due", "tre", "", "/quattro"]);

    let scene = emptyScene("d", "d");
    scene.pages = scene.pages.map((x) => ({ ...x, width: 220, height: 200, marginLeft: 10, marginRight: 10, marginTop: 10, marginBottom: 10 }));
    setThreadMeasure(() => (t) => t.length * 5);
    try {
      const made = placeChaptersOps(scene, read, scene.pages[0]!.id, { x: 10, y: 10, width: 200, height: 180 });
      if (typeof made === "string") throw new Error(made);
      expect(made).toMatchObject({ pages: 4, chapters: 5 });
      scene = resolveScene(made.ops.reduce(applyOp, scene));
      const onPage = scene.pages.map((pg) => [...scene.nodes.values()].filter((n) => n.parentId === pg.id).map((n) => n.text!.content.replace(/\s+/g, " ").trim()));
      expect(onPage).toEqual([["Uno a"], ["Due b"], ["Tre c"], ["Quattro d"], ["Cinque e f"]]);
    } finally { setThreadMeasure(null); }
  });
  it("in a book, do not begin on the cover nor over what is written", () => {
    const read = [{ text: "Uno", level: 1, runs: [] }];
    let scene = emptyScene("d", "d");
    const cover = { ...scene.pages[0]!, width: 220, height: 200 };
    const inside = { ...cover, id: "in", name: "In", marginLeft: 20, marginRight: 10, marginTop: 10, marginBottom: 10 };
    scene.settings = { vertical: "publishing" };
    scene.pages = [cover, inside, { ...cover, id: "back", name: "Back" }];
    const place = (from: string) => {
      const made = placeChaptersOps(scene, read, from, { x: 20, y: 10, width: 190, height: 180 });
      if (typeof made === "string") throw new Error(made);
      const after = made.ops.reduce(applyOp, scene);
      return { after, at: after.pages.findIndex((p) => p.id === after.nodes.get(made.nodeId)!.parentId), pages: made.pages };
    };
    // Between the last page inside and the back cover, with the margins of the pages inside.
    const fromCover = place(cover.id);
    expect([fromCover.at, fromCover.pages, fromCover.after.pages[2]!.marginLeft, fromCover.after.pages[3]!.name]).toEqual([2, 1, 20, "Back"]);
    // An empty page takes it; once written on, the next chapter goes after it.
    expect(place("in")).toMatchObject({ at: 1, pages: 0 });
    scene = place("in").after;
    expect(place("in")).toMatchObject({ at: 2, pages: 1 });
    // So does a page where a text only ends: its frame holds no words of its own.
    const end = { ...scene.nodes.values().next().value!, id: "end", parentId: "back", x: 0, text: { content: "", style: scene.nodes.values().next().value!.text!.style } };
    const first = scene.nodes.values().next().value!;
    const running = scene;
    scene = { ...scene, pages: scene.pages.map((p) => (p.id === "back" ? { ...inside, id: "back" } : p)), nodes: scene.nodes.set("end", end) };
    expect(place("back")).toMatchObject({ pages: 0 });
    scene = { ...scene, nodes: scene.nodes.set(first.id, { ...first, meta: { [META_NEXT]: "end" } }) };
    expect(place("back")).toMatchObject({ at: 3, pages: 1 });
    scene = running;
    // A poster is not a book: the words land on the sheet in view.
    scene = { ...scene, settings: { vertical: "design" } };
    expect(place("in")).toMatchObject({ at: 1, pages: 0 });
  });
  it("RTF says it on the paragraph", () => {
    expect(parseRtf("{\\rtf1 \\pard\\qj uno\\par \\pard\\qc due\\par \\pard tre\\par}").map((x) => x.align)).toEqual(["justify", "center", undefined]);
  });
});

describe("placed character styles", () => {
  it("come in the font the book is written in", async () => {
    const base = emptyScene("d", "d");
    base.nodes = base.nodes.set("t", { id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 90, height: 20, rotation: 0, fills: [], strokes: [],
      kind: "text", cornerRadius: 0, clipsContent: false, text: { content: "Once upon a time", style: { fontFamily: "Georgia", fontSize: 11, fontWeight: "", lineHeight: 1.4, align: "left" } } });
    const made = placeTextOps(base, await parseDocx(fx("sample.docx")), "page1", 0, 0, 300) as PlacedText;
    const s = made.ops.reduce(applyOp, base);
    expect([s.textStyles["placed-body"], s.textStyles["placed-h1"], s.textStyles["placed-bold"]].map((d) => d.style.fontFamily)).toEqual(["Georgia", "Georgia", ""]);
    expect(s.nodes.get(made.nodeId)!.text!.style.fontFamily).toBe("Georgia");
  });
  it("a second file keeps the styles as they were changed after the first", async () => {
    const read = await parseDocx(fx("sample.docx"));
    const base = emptyScene("d", "d");
    const first = (placeTextOps(base, read, "page1", 0, 0, 300) as PlacedText).ops.reduce(applyOp, base);
    const body = first.textStyles["placed-body"];
    const mine = { ...body, spaceAfter: 0, style: { ...body.style, fontFamily: "Lora", fontSize: 10 } };
    const restyled = { ...first, textStyles: { ...first.textStyles, "placed-body": mine } };
    const second = (placeTextOps(restyled, read, "page1", 0, 500, 300) as PlacedText).ops.reduce(applyOp, restyled);
    expect(second.textStyles["placed-body"]).toEqual(mine);
    expect(Object.keys(second.textStyles).sort()).toEqual(Object.keys(first.textStyles).sort());
  });
  it("names the frame by the first words of the file, without its notes", () => {
    const base = emptyScene("d", "d");
    const read = [{ text: "", level: 0, runs: [] }, { text: "Chapter one[^A note.] begins[*Another.]", level: 1, runs: [] }, { text: "It was late.", level: 0, runs: [] }];
    const made = placeTextOps(base, read, "page1", 0, 0, 300) as PlacedText;
    expect(made.ops.reduce(applyOp, base).nodes.get(made.nodeId)!.name).toBe("Chapter one begins");
  });

  it("say only what they change: a bold word in a heading keeps the heading's size", () => {
    const base = emptyScene("d", "d");
    const made = placeTextOps(base, [
      { text: "A bold title", level: 1, runs: [{ start: 2, end: 6, bold: true, italic: false }] },
      { text: "Some italic text", level: 0, runs: [{ start: 5, end: 11, bold: false, italic: true }] },
    ], "page1", 0, 0, 400) as PlacedText;
    const after = resolveScene(made.ops.reduce(applyOp, base));
    for (const id of ["placed-bold", "placed-italic", "placed-bold-italic"]) {
      expect(after.textStyles[id]!.style.fontSize).toBe(0);
      expect(after.textStyles[id]!.style.lineHeight).toBe(0);
    }
    const rich = after.nodes.get(made.nodeId)!.text!.rich!;
    const sizes = rich.runs.map((r) => [r.style.fontSize, r.style.fontWeight, r.style.italic === true]);
    // Size 0 is "the paragraph's": the bold word of the heading is drawn at the heading's 22, the italic word of
    // the body at the body's 12 -- and a reflowable EPUB gives the spans no size of their own.
    expect(sizes).toEqual([[0, "700", false], [0, "", true]]);
    expect(rich.paragraphs.map((p) => p.style.fontSize)).toEqual([22, 12]);
  });
});

describe("place RTF", () => {
  it("reads paragraphs, bold, italic, accents and unicode escapes", () => {
    const ps = parseRtf(readFileSync(join(process.cwd(), "src/tools/__fixtures__/sample.rtf"), "utf8"));
    expect(ps.map((p) => p.text)).toEqual(["Hello bold and italic.", "Café € done"]);
    expect(ps[0]!.runs).toEqual([{ start: 6, end: 10, bold: true, italic: false }, { start: 15, end: 21, bold: false, italic: true }]);
    expect(() => parseRtf("plain")).toThrow(PlaceError);
  });
  it("ends bold where the file says plain, and reads headings by their outline level", () => {
    const ps = parseRtf("{\\rtf1{\\stylesheet{\\s1\\outlinelevel0\\b Heading 1;}}\\pard\\plain \\s1\\outlinelevel0\\b{\\loch Title}\\par \\pard\\plain Text with {\\b one} bold word.\\par}");
    expect(ps).toEqual([{ level: 1, text: "Title", runs: [] }, { level: 0, text: "Text with one bold word.", runs: [{ start: 10, end: 13, bold: true, italic: false }] }]);
  });
  it("reads the mark beside a list item as the item's, not as text", () => {
    const li = (ls: number, i: number, mark: string, t: string) => `\\pard\\plain {\\listtext\\pard\\plain ${mark}\\tab}\\ls${ls}\\ilvl${i} ${t}\\par `;
    const ps = parseRtf(`{\\rtf1${li(1, 0, "\\u8226 ?", "a")}${li(1, 1, "\\'b7", "b")}${li(2, 0, "1.", "c")}${li(2, 1, "a.", "d")}\\pard\\plain end\\par}`);
    expect(ps.map((p) => [p.text, p.list?.kind, p.list?.level, p.list?.marker, p.list?.label])).toEqual([
      ["a", "bullet", 0, "•", "•"], ["b", "bullet", 1, "•", "·"], ["c", "number", 0, "#.", "1."], ["d", "number", 1, "", "a."], ["end", undefined, undefined, undefined, undefined]]);
  });
});

describe("place Excel", () => {
  it("reads dates as dates, not day numbers, and numbers as the sheet shows them", async () => {
    const rows = await parseXlsx(fx("dates.xlsx"));
    expect(rows[0]).toEqual(["Title", "Published", "Updated", "Price", "Share", "In print", "Note", "Total"]);
    // The date, the date with a time, 0.1 + 0.2, a percentage as the sheet shows it, a boolean, text that looks like a day number.
    expect(rows[1]!.slice(0, 7)).toEqual(["First", "2024-03-09", "2025-12-31 18:45", "0.3", "12.5%", "TRUE", "plain 45000"]);
    // On a page, 8 columns share the text area (400 wide here) instead of running off the sheet at 110 each.
    const base = emptyScene("d", "d");
    const fitted = placeTableOps(base, rows, "page1", 0, 0, 400);
    if (typeof fitted === "string") throw new Error(fitted);
    const table = readTable(fitted.ops.reduce(applyOp, base), fitted.tableId)!;
    expect(table.cells.get("0,7")!.text!.x + table.cells.get("0,7")!.text!.width).toBeLessThanOrEqual(400);
    // The room goes where the words are: "Published" is wider than "Price".
    // A column sized for its words keeps one-line rows ("Libro 10" under "Libro 9" used to be given two lines).
    const list = placeTableOps(base, [["Titolo", "Prezzo"], ["Libro 9", "14.5"], ["Libro 10", "15"]], "page1", 0, 0, 400);
    if (typeof list === "string") throw new Error(list);
    expect(readTable(list.ops.reduce(applyOp, base), list.tableId)!.rows).toEqual([28, 28, 28]);
    const two = placeTableOps(base, [["Id", "Description"], ["1", "Encyclopaedia"]], "page1", 0, 0, 400);
    if (typeof two === "string") throw new Error(two);
    const twoCols = readTable(two.ops.reduce(applyOp, base), two.tableId)!.cols;
    expect(twoCols[1]!).toBeGreaterThan(twoCols[0]! * 2);
    expect(table.cols.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(400);
    // The narrow columns wrap "2025-12-31 18:45": its row is taller than the 28 of a one-line row, and the rows
    // still sit one under the other.
    expect(table.rows[1]!).toBeGreaterThan(28);
    expect(table.cells.get("2,0")!.rect!.y).toBe(table.cells.get("1,0")!.rect!.y + table.rows[1]!);
    // A sheet whose values fit keeps its rows as they were.
    const roomy = placeTableOps(base, [["a", "b"], ["c", "d"]], "page1", 0, 0, 400);
    if (typeof roomy === "string") throw new Error(roomy);
    expect(readTable(roomy.ops.reduce(applyOp, base), roomy.tableId)!.rows).toEqual([28, 28]);
    // A date keeps to one line, and the room left goes to the long title.
    const books = placeTableOps(base, [["Title", "Date"], ["A book with quite a long title", "2024-03-09"]], "page1", 0, 0, 400);
    if (typeof books === "string") throw new Error(books);
    const bt = readTable(books.ops.reduce(applyOp, base), books.tableId)!;
    expect(bt.rows).toEqual([28, 28]);
    expect(bt.cols[1]!).toBeGreaterThan(80);
    // A plain 45000 in a cell with no date format stays the number it is.
    expect(rows[2]!.slice(0, 7)).toEqual(["Second", "1999-01-01", "", "12", "1", "FALSE", "45000"]);
  });

  it("continues a table taller than the page on new pages, the header on each", () => {
    const base = emptyScene("d", "d");
    base.pages = base.pages.map((p) => ({ ...p, width: 400, height: 300 }));
    const rows = [["Title", "Price"], ...Array.from({ length: 20 }, (_, i) => [`Book ${i + 1}`, String(i)])];
    // 28 a row: the header and 6 rows fit 200, so 20 rows take 4 pages.
    const made = placeTableAcrossPagesOps(base, rows, "page1", { x: 20, y: 20, width: 360, height: 200 });
    if (typeof made === "string") throw new Error(made);
    expect(made.pages).toBe(3);
    const after = made.ops.reduce(applyOp, base);
    expect(after.pages.filter((p) => !p.isMaster)).toHaveLength(4);
    const tables = [...after.nodes.values()].filter((n) => readTable(after, n.id) && n.kind !== "text" && n.kind !== "rect").map((n) => readTable(after, n.id)!);
    expect(tables.map((t) => t.rows.length).sort()).toEqual([3, 7, 7, 7]);
    for (const t of tables) {
      expect(t.cells.get("0,0")!.text!.text!.content).toBe("Title");
      expect(t.cols).toEqual(tables[0]!.cols);
      expect(t.rows.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(200);
    }
    expect(tables.find((t) => t.rows.length === 3)!.cells.get("2,0")!.text!.text!.content).toBe("Book 20");
    // A sheet longer than one table can hold (100 rows) is placed all the same: 250 rows, 6 to a page.
    const long = [["Title", "Price"], ...Array.from({ length: 250 }, (_, i) => [`Book ${i + 1}`, String(i)])];
    const many = placeTableAcrossPagesOps(base, long, "page1", { x: 20, y: 20, width: 360, height: 200 });
    if (typeof many === "string") throw new Error(many);
    expect([many.rows, many.pages]).toEqual([251, 41]);
    // Two ops a cell (its box and its text), one a table, one a page: not the 22 a row of sizing cell by cell.
    expect(many.ops.length).toBeLessThan(251 * 2 * 2 + 42 * 2 * 2 + 42 * 2 + 100);
    const all = many.ops.reduce(applyOp, base);
    expect([...all.nodes.values()].filter((n) => n.text?.content.startsWith("Book ")).length).toBe(250);
    // One that fits is one table and no page.
    const small = placeTableAcrossPagesOps(base, rows.slice(0, 4), "page1", { x: 20, y: 20, width: 360, height: 200 });
    expect(typeof small !== "string" && small.pages).toBe(0);
  });

  it("reads the first sheet and makes a table with the values", async () => {
    const rows = await parseXlsx(fx("sample.xlsx"));
    expect(rows).toEqual([["Name", "Qty", "Note"], ["Apples", "3", "fresh"], ["Pears", "12", "a & b"]]);
    const base = emptyScene("d", "d");
    const made = placeTableOps(base, rows, "page1", 10, 10) as { ops: never[]; tableId: string; rows: number; columns: number };
    // What the banner tells: how much of the sheet arrived.
    expect([made.rows, made.columns]).toEqual([3, 3]);
    const after = made.ops.reduce(applyOp, base);
    const t = readTable(after, made.tableId)!;
    expect(t.cells.get("1,0")!.text!.text!.content).toBe("Apples");
    expect(t.cells.get("2,2")!.text!.text!.content).toBe("a & b");
  });
});

describe("run on over new pages", () => {
  it("facing pages: each new frame sits on its own page's text area, mirrored on left-hand pages", () => {
    setThreadMeasure(() => (t) => t.length * 10);
    try {
      let scene = emptyScene("doc-1", "Untitled");
      scene.settings = { vertical: "publishing", facingPages: true };
      // 150 x 60 with a wide inside margin: 30 inside, 20 outside, 10 above and below. Text area 100 x 40.
      scene.pages = scene.pages.map((p) => ({ ...p, width: 150, height: 60, marginLeft: 30, marginRight: 20, marginTop: 10, marginBottom: 10 }));
      const page = scene.pages[0]!;
      const words = Array.from({ length: 10 }, (_, i) => `word${String(i).padStart(5, "0")}`).join(" ");
      const head: NodeLite = {
        id: "a", parentId: page.id, orderKey: "a0", name: "a", visible: true, opacity: 1, x: 30, y: 10, width: 100, height: 40, rotation: 0,
        fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
        text: { content: words, style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 1.25, align: "left" } },
      };
      scene.nodes = scene.nodes.set("a", head);
      const { ops, pages } = runOnOps(scene, "a");
      // 10 lines, 2 a frame: 4 more pages.
      expect(pages).toBe(4);
      const after = resolveScene(ops.reduce(applyOp, scene));
      const added = after.pages.filter((p) => !p.isMaster).slice(1);
      expect(added).toHaveLength(4);
      const frames = added.map((p) => [...after.nodes.values()].find((n) => n.parentId === p.id)!);
      // Page 1 is a right-hand page: 2 and 4 are left-hand (inside margin on the right), 3 and 5 right-hand.
      expect(frames.map((f) => f.x)).toEqual([20, 30, 20, 30]);
      expect(frames.every((f) => f.y === 10 && f.width === 100 && f.height === 40)).toBe(true);
      expect(frames.at(-1)!.overset).toBeFalsy();
      expect(["a", ...frames.map((f) => f.id)].map((id) => after.nodes.get(id)!.text!.content).join(" ").replace(/\s+/g, " ")).toBe(words);
    } finally { setThreadMeasure(null); }
  });

  it("a placed chapter leaves no line of a paragraph alone at the foot or the head of a page", () => {
    setThreadMeasure(() => (t) => t.length * 5);
    try {
      let scene = emptyScene("doc-1", "Untitled");
      scene.pages = scene.pages.map((p) => ({ ...p, width: 220, height: 200, marginLeft: 10, marginRight: 10, marginTop: 10, marginBottom: 10 }));
      // Paragraphs of one to seven lines, one word of 39 letters a line.
      const word = "x".repeat(39);
      const read = Array.from({ length: 40 }, (_, i) => ({ text: Array(1 + (i * 5) % 7).fill(word).join(" "), level: 0, runs: [] }));
      const made = placeTextOps(scene, read, scene.pages[0]!.id, 10, 10, 200) as PlacedText;
      scene = made.ops.reduce(applyOp, scene);
      const head = scene.nodes.get(made.nodeId)!;
      scene.nodes = scene.nodes.set(head.id, { ...head, height: 180 });
      scene = runOnOps(scene, head.id).ops.reduce(applyOp, scene);
      const seen = resolveScene(scene);
      const byPage = seen.pages.map((p) => [...seen.nodes.values()].find((n) => n.parentId === p.id && n.kind === "text")!.text!.content);
      expect(byPage.length).toBeGreaterThan(5);
      expect(byPage.join(" ").match(/x+/g)!).toHaveLength(read.reduce((n, p) => n + p.text.split(" ").length, 0));
      const all = read.map((p) => p.text.split(" ").length);
      let para = 0, done = 0;
      const alone: string[] = [];
      byPage.forEach((content, i) => {
        for (const [k, lines] of content.split("\n").map((l) => (l.match(/x+/g) ?? []).length).entries()) {
          if (lines === 0) continue;
          done += lines;
          if (lines === 1 && all[para]! > 1) alone.push(`page ${i + 1}, paragraph ${k + 1}`);
          if (done === all[para]) { para++; done = 0; }
        }
      });
      expect(alone).toEqual([]);
    } finally { setThreadMeasure(null); }
  });

  it("in the middle of a book the pages come right after, and the ones that change side keep their margins", () => {
    setThreadMeasure(() => (t) => t.length * 10);
    try {
      let scene = emptyScene("doc-1", "Untitled");
      scene.settings = { vertical: "publishing", facingPages: true };
      const sheet = { width: 150, height: 60, marginLeft: 30, marginRight: 20, marginTop: 10, marginBottom: 10 };
      const first = scene.pages[0]!;
      scene.pages = [{ ...first, ...sheet }, { ...first, ...sheet, id: "p2", name: "Two" }, { ...first, ...sheet, id: "p3", name: "Three" }];
      const text = (id: string, parentId: string, x: number, content: string): NodeLite => ({
        id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x, y: 10, width: 100, height: 40, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
        text: { content, style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 1.25, align: "left" } },
      });
      // "a" is a chapter on page 1 that has grown: 4 lines, 2 a page. "b" and "c" fill their pages; "note" does not.
      for (const n of [text("a", first.id, 30, "word000000 word000001 word000002 word000003"), text("b", "p2", 20, "two"), text("c", "p3", 30, "three"), { ...text("note", "p3", 5, "n"), width: 20 }]) scene.nodes = scene.nodes.set(n.id, n);
      const { ops, pages } = runOnOps(scene, "a");
      expect(pages).toBe(1);
      const after = ops.reduce(applyOp, scene);
      expect(after.pages.map((p) => p.name)).toEqual(["Page 1", "Page 4", "Two", "Three"].map((n, i) => (i === 0 ? first.name : n)));
      expect(["b", "c", "note"].map((id) => after.nodes.get(id)!.x)).toEqual([30, 20, 5]);
      // Another text already runs from page 1 to page 2: the new page does not come between its two.
      const other = { ...scene, nodes: scene.nodes.set("x", { ...text("x", first.id, 0, "x"), meta: { [META_NEXT]: "b" } }) };
      expect(runOnOps(other, "a").ops.reduce(applyOp, other).pages.map((p) => p.name)).toEqual([first.name, "Two", "Page 4", "Three"]);
    } finally { setThreadMeasure(null); }
  });

  it("adds nothing when the frame already flows into another, or its page has no sheet", () => {
    const scene = emptyScene("doc-1", "Untitled");
    const head = { id: "a", parentId: scene.pages[0]!.id, orderKey: "a0", name: "a", visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content: "x", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 1.25, align: "left" } } } as NodeLite;
    scene.nodes = scene.nodes.set("a", head);
    expect(runOnOps(scene, "a")).toEqual({ ops: [], pages: 0 });
  });
});

// What a failed placement says is shown to the person who chose the file: each sentence is in the catalog.
describe("a table inside a Word file", () => {
  it("is a table anchored between its paragraphs; its rows are kept as lines too, its cells a tab apart, bold where it was", async () => {
    const read = await parseDocx(fx("table.docx"));
    expect(read.map((p) => p.text)).toEqual(["Listino", "Prima della tabella.", "", "Dopo la tabella."]);
    expect(read[2]!.table!.rows.map((row) => row.map((c) => c.text))).toEqual([["Titolo", "Autore", "Prezzo"], ["Libro 1", "Autrice 1", "10,50"], ["Libro 2", "Autrice 2", "11,00"]]);
    const base = emptyScene("d", "d");
    const made = placeTextOps(base, read, "page1", 0, 0, 400) as PlacedText;
    const after = made.ops.reduce(applyOp, base);
    const group = [...after.nodes.values()].find((n) => n.kind === "group")!;
    expect(readTable(after, group.id)!.rows).toHaveLength(3);
    expect(group.orderKey > after.nodes.get(made.nodeId)!.orderKey).toBe(true);
    expect(after.nodes.get(made.nodeId)!.text!.content).toBe(`Listino\nPrima della tabella.\n[@${group.id.slice(0, 8)}]\nDopo la tabella.`);
    const ps = read.flatMap((p) => p.table?.lines ?? [p]);
    expect(ps.map((p) => p.text)).toEqual(["Listino", "Prima della tabella.", "Titolo\tAutore\tPrezzo", "Libro 1\tAutrice 1\t10,50", "Libro 2\tAutrice 2\t11,00", "Dopo la tabella."]);
    const head = ps[2]!;
    expect(head.runs.filter((r) => r.bold).map((r) => head.text.slice(r.start, r.end))).toEqual(["Titolo", "Autore", "Prezzo"]);
    expect(ps[3]!.runs.some((r) => r.bold)).toBe(false);
  });
});

describe("the tables of a Word file", () => {
  const docx = (body: string) => zipStore([{ name: "word/document.xml", data: new TextEncoder().encode(`<w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`) }]);
  const p = (t: string, b = false) => `<w:p><w:r>${b ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t>${t}</w:t></w:r></w:p>`;
  const tc = (inner: string, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr>${inner}</w:tc>`;
  const tables = (s: SceneState) => [...s.nodes.values()].filter((n) => n.kind === "group").map((n) => readTable(s, n.id)!);
  it("keep merged cells, the paragraphs of a cell and its bold words; without a header none is made up", async () => {
    const read = await parseDocx(docx(`<w:tbl><w:tr>${tc(p("Wide"), '<w:gridSpan w:val="2"/>')}${tc(p("C"))}</w:tr><w:tr>${tc(p("Tall"), '<w:vMerge w:val="restart"/>')}${tc(p("one") + p("two", true))}${tc(p("x"))}</w:tr><w:tr>${tc("<w:p/>", "<w:vMerge/>")}${tc(p("y"))}${tc(p("z"))}</w:tr></w:tbl>`));
    const base = emptyScene("d", "d");
    const s = (placeTextOps(base, read, "page1", 0, 0, 400) as PlacedText).ops.reduce(applyOp, base);
    const [t] = tables(s);
    expect(t!.head).toBe(0);
    expect(spanOf(t!.cells.get("0,0"))).toEqual([1, 2]);
    expect(spanOf(t!.cells.get("1,0"))).toEqual([2, 1]);
    const cell = t!.cells.get("1,1")!.text!.text!;
    expect(cell.content).toBe("one\ntwo");
    expect(cell.runs!.map((q) => cell.content.slice(q.start, q.end))).toEqual(["two"]);
    expect(t!.rows[1]).toBeGreaterThan(28);
  });
  it("are cut between rows, the header again, when taller than a page can hold", async () => {
    const row = (i: number) => `<w:tr>${i === 0 ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${tc(p(`a${i}`))}${tc(p(`b${i}`))}</w:tr>`;
    const read = await parseDocx(docx(`<w:tbl>${Array.from({ length: 21 }, (_, i) => row(i)).join("")}</w:tbl>`));
    const base = emptyScene("d", "d");
    const s = (placeTextOps(base, read, "page1", 0, 0, 400, 300) as PlacedText).ops.reduce(applyOp, base);
    const parts = tables(s);
    expect(parts.map((t) => t.rows.length - t.head).reduce((a, b) => a + b, 0)).toBe(20);
    for (const t of parts) {
      expect(t.rows.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(300);
      expect(t.cells.get("0,0")!.text!.text!.content).toBe("a0");
    }
  });
  it("stay lines of text when a table cannot say what is in them", async () => {
    const read = await parseDocx(docx(`<w:tbl><w:tr>${tc(p("only"))}</w:tr></w:tbl><w:tbl><w:tr>${tc(p("a") + `<w:tbl><w:tr>${tc(p("in"))}</w:tr></w:tbl>`)}${tc(p("b"))}</w:tr></w:tbl>`));
    expect(read.map((q) => q.text)).toEqual(["only", "a in\tb"]);
    // Said: but a box around text, one column, is no table.
    expect((placeTextOps(emptyScene("d", "d"), read, "page1", 0, 0, 400) as PlacedText).tablesAsLines).toBe(1);
  });
});

describe("the lists of a Word file", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const lvl = (i: number, fmt: string, text: string, more = "") => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
  const num = (id: number, abs: number, more = "") => `<w:num w:numId="${id}"><w:abstractNumId w:val="${abs}"/>${more}</w:num>`;
  const numbering = `<w:numbering ${W}>
    <w:abstractNum w:abstractNumId="0">${lvl(0, "bullet", "\uF0B7")}${lvl(1, "bullet", "o")}</w:abstractNum>
    <w:abstractNum w:abstractNumId="1">${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%2)")}</w:abstractNum>
    <w:abstractNum w:abstractNumId="2">${lvl(0, "decimal", "%1.")}${lvl(1, "decimal", "%1.%2")}</w:abstractNum>
    ${num(1, 0)}${num(2, 1)}${num(3, 1, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>')}${num(4, 2)}</w:numbering>`;
  const styles = `<w:styles ${W}><w:style w:styleId="ListBullet"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style><w:style w:styleId="Mine"><w:basedOn w:val="ListBullet"/></w:style></w:styles>`;
  const item = (n: number, i: number, t: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${i}"/><w:numId w:val="${n}"/></w:numPr></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
  const styled = (s: string, t: string) => `<w:p><w:pPr><w:pStyle w:val="${s}"/></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
  const place = async (body: string) => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const ps = await parseDocx(zipStore([{ name: "word/document.xml", data: enc(`<w:document ${W}><w:body>${body}</w:body></w:document>`) }, { name: "word/numbering.xml", data: enc(numbering) }, { name: "word/styles.xml", data: enc(styles) }]));
    const base = emptyScene("d", "d");
    const made = placeTextOps(base, ps, "page1", 0, 0, 400) as PlacedText;
    const t = resolveScene(made.ops.reduce(applyOp, base)).nodes.get(made.nodeId)!.text!;
    return t.content.split("\n").map((line, i) => `${"  ".repeat((t.rich!.paragraphs[i]!.indentLeft ?? 0) / 18)}${t.rich!.paragraphs[i]!.marker ?? ""}|${line}`);
  };
  it("keeps bullets, nested ones too, from the paragraph or from its style", async () => {
    expect(await place(item(1, 0, "a") + item(1, 1, "b") + styled("ListBullet", "c") + styled("Mine", "d") + styled("Body", "e"))).toEqual(["•|a", "  ◦|b", "•|c", "•|d", "|e"]);
  });
  it("counts a numbered list, and a second one from 1 again", async () => {
    expect(await place(item(2, 0, "a") + item(2, 0, "b") + styled("Body", "x") + item(3, 0, "c") + item(3, 0, "d"))).toEqual(["1.|a", "2.|b", "|x", "1.|c", "2.|d"]);
  });
  it("writes the numbers the file shows when a list style would count them wrong", async () => {
    expect(await place(item(2, 0, "a") + item(2, 1, "in") + item(2, 0, "b"))).toEqual(["|1. a", "  |a) in", "|2. b"]);
    expect(await place(item(4, 0, "a") + item(4, 1, "in") + item(4, 1, "in2"))).toEqual(["|1. a", "  |1.1 in", "  |1.2 in2"]);
  });
});

describe("the notes of a Word file", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  it("go into the text as the editor's own notes, with text added by tracked changes and without what they delete", async () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const run = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
    const body = `<w:p>${run("One")}<w:r><w:footnoteReference w:id="2"/></w:r>${run(" two")}<w:r><w:endnoteReference w:id="2"/></w:r><w:ins>${run(" added")}</w:ins><w:del><w:r><w:delText>gone</w:delText></w:r></w:del>${run(".")}</w:p>`;
    const ps = await parseDocx(zipStore([
      { name: "word/document.xml", data: enc(`<w:document ${W}><w:body>${body}</w:body></w:document>`) },
      { name: "word/footnotes.xml", data: enc(`<w:footnotes ${W}><w:footnote w:type="separator" w:id="0"><w:p/></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r>${run(" See [1].")}</w:p><w:p>${run("More.")}</w:p></w:footnote></w:footnotes>`) },
      { name: "word/endnotes.xml", data: enc(`<w:endnotes ${W}><w:endnote w:id="2"><w:p>${run("The end.")}</w:p></w:endnote></w:endnotes>`) },
    ]));
    expect(ps.map((p) => p.text)).toEqual(["One[^See (1). More.] two[*The end.] added."]);
  });
  it("are read from RTF too", () => {
    const ps = parseRtf("{\\rtf1\\pard\\plain One{\\super\\chftn{\\*\\footnote\\pard\\plain\\chftn  See {\\i this}.\\par More.}} two{\\*\\footnote\\ftnalt The end.}.\\par}");
    expect(ps.map((p) => [p.text, p.runs])).toEqual([["One[^See this. More.] two[*The end.].", []]]);
  });
});

describe("the images of a Word file", () => {
  it("are anchored where they stand, no wider than the text, and what cannot be read is counted", async () => {
    const enc = (t: string) => new TextEncoder().encode(t);
    const drawing = (rid: string, cx: number, cy: number) => `<w:r><w:drawing><wp:inline xmlns:wp="wp"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr descr="A cat"/><a:blip xmlns:a="a" xmlns:r="r" r:embed="${rid}"/></wp:inline></w:drawing></w:r>`;
    const run = (t: string, b = false) => `<w:r>${b ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${t}</w:t></w:r>`;
    let missed = 0;
    const ps = await parseDocx(zipStore([
      { name: "word/document.xml", data: enc(`<w:document xmlns:w="w"><w:body><w:p>${run("See ")}${drawing("rId1", 12700 * 800, 12700 * 400)}${run("here", true)}${drawing("rId9", 1, 1)}</w:p></w:body></w:document>`) },
      { name: "word/_rels/document.xml.rels", data: enc('<Relationships><Relationship Id="rId1" Type="http://x/image" Target="media/cat.png"/></Relationships>') },
      { name: "word/media/cat.png", data: new Uint8Array([1, 2, 3]) },
    ]), () => missed++);
    expect(missed).toBe(1);
    const base = emptyScene("d", "d");
    // Not uploaded: no trace of it in the text.
    const bare = placeTextOps(base, ps, "page1", 0, 0, 400) as PlacedText;
    expect(bare.ops.reduce(applyOp, base).nodes.get(bare.nodeId)!.text!.content).toBe("See here");
    ps[0]!.pictures![0]!.node = { id: "abcd1234-0000", assetHash: "f".repeat(64) };
    const made = placeTextOps(base, ps, "page1", 0, 0, 400) as PlacedText;
    const after = made.ops.reduce(applyOp, base);
    const t = after.nodes.get(made.nodeId)!.text!;
    expect(t.content).toBe("See [@abcd1234]here");
    expect(t.runs!.map((r) => t.content.slice(r.start, r.end))).toEqual(["here"]);
    expect(after.nodes.get("abcd1234-0000")).toMatchObject({ kind: "image", width: 400, height: 200, meta: { alt: "A cat" } });
  });
});

describe("place messages are translatable", () => {
  it("each refusal is a key of the English catalog", () => {
    const src = readFileSync(join(process.cwd(), "src/tools/placeDocument.ts"), "utf8") + readFileSync(join(process.cwd(), "src/jobs/commands.ts"), "utf8").split("place_document")[1]!.split("register_font")[0]!;
    const said = [...src.matchAll(/(?:new PlaceError\(|return fail\(|return |: )"((?:the |that |there )[^"]*)"/g)].map((m) => m[1]!);
    for (const m of readFileSync(join(process.cwd(), "src/export/idml.ts"), "utf8").matchAll(/new IdmlError\("([^"]*)"\)/g)) said.push(m[1]!);
    expect(said.length).toBeGreaterThan(16);
    for (const k of said) expect(Object.keys(en), k).toContain(k);
  });
});
