import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { openZip, readZipText } from "@/export/zipRead";
import { applyOp } from "@/store/applyOp";
import { orderKeyBetween } from "@/store/orderKey";
import { childrenOf } from "@/store/tree";
import { toPbNode, type NodeLite, type SceneState, type TextStyleDefLite, type TextStyleLite } from "@/store/types";
import { makeCreateNodeOp, makeCreatePageWithMasterOp, makeSetPropsOp, makeSetTextOp, makeSetTextStyleDefOp, uuid } from "@/tools/ops";
import { withMeta } from "@/flow/meta";
import { pageTextArea, setupOf } from "@/store/docSettings";
import { isLeftPage } from "@/store/masters";
import { META_NEXT, chainFrom, headOf } from "@/store/threads";
import { resolveScene } from "@/store/variables";
import { createTableOps, readTable, resizeTableOps } from "@/tools/tableOps";

// PLACE WORD, RTF AND EXCEL. A Word or RTF file becomes ONE text frame whose paragraphs carry styles (headings get an outline level, so
// the table of contents sees them) and whose bold/italic runs carry character styles. An Excel sheet becomes a table. What is NOT
// carried over: images and footnotes inside Word files (a table's rows become lines, cells a tab apart), fonts and colours, page layout, formulas (Excel gives the cached values).

export interface PlacedParagraph { text: string; level: number; runs: { start: number; end: number; bold: boolean; italic: boolean }[] }

export class PlaceError extends Error {}

const MAX_PARAGRAPHS = 20000;

const decodeXml = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new PlaceError("the file's XML is damaged");
  return doc;
}

const W = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name);

/** The paragraphs of a .docx (body only: headings, text, bold and italic, line breaks, tabs). */
export async function parseDocx(bytes: Uint8Array): Promise<PlacedParagraph[]> {
  let zip;
  try { zip = openZip(bytes); } catch { throw new PlaceError("that is not a .docx file"); }
  const xml = await readZipText(zip, "word/document.xml");
  if (xml === null) throw new PlaceError("that is not a .docx file (no word/document.xml)");
  const body = parseXml(xml).getElementsByTagName("w:body")[0] ?? [...parseXml(xml).getElementsByTagName("*")].find((e) => e.localName === "body");
  if (!body) throw new PlaceError("the document has no body");
  const out: PlacedParagraph[] = [];
  const walk = (parent: Element) => {
    for (const el of parent.children) {
      if (el.localName === "p") {
        out.push(paragraphOf(el));
        if (out.length > MAX_PARAGRAPHS) throw new PlaceError("the document has too many paragraphs");
      } else if (el.localName === "tr") {
        // A ROW OF A TABLE IS ONE LINE, its cells a tab apart. Each cell used to be a paragraph of its own: a
        // price list read "Title", "Author", "Price", "Book 1"... down the page, the rows gone.
        const row: PlacedParagraph = { text: "", level: 0, runs: [] };
        let first = true;
        for (const tc of el.children) {
          if (tc.localName !== "tc") continue;
          if (!first) row.text += "\t";
          first = false;
          let inCell = false;
          for (const p of tc.getElementsByTagName("*")) {
            if (p.localName !== "p") continue;
            const part = paragraphOf(p);
            if (part.text.trim() === "") continue;
            if (inCell) row.text += " ";
            inCell = true;
            const at = row.text.length;
            row.text += part.text;
            for (const r of part.runs) row.runs.push({ ...r, start: r.start + at, end: r.end + at });
          }
        }
        if (row.text.trim() !== "") out.push(row);
        if (out.length > MAX_PARAGRAPHS) throw new PlaceError("the document has too many paragraphs");
      } else if (el.localName === "tbl" || el.localName === "sdt" || el.localName === "sdtContent") walk(el);
    }
  };
  walk(body);
  return out;
}

function paragraphOf(p: Element): PlacedParagraph {
  const pPr = W(p, "pPr")[0];
  const style = pPr ? W(pPr, "pStyle")[0]?.getAttribute("w:val") ?? W(pPr, "pStyle")[0]?.getAttribute("val") ?? "" : "";
  const m = /^(?:heading|titre|überschrift|intestazione)\s*(\d)$/i.exec(style) ?? (/^title$/i.test(style) ? [style, "1"] : null);
  const level = m ? Math.min(3, Number(m[1])) : 0;
  let text = "";
  const runs: PlacedParagraph["runs"] = [];
  const addRuns = (parent: Element) => {
    for (const r of parent.children) {
      if (r.localName === "hyperlink" || r.localName === "smartTag") { addRuns(r); continue; }
      if (r.localName !== "r") continue;
      const rPr = W(r, "rPr")[0];
      const on = (n: string) => { const e = rPr ? W(rPr, n)[0] : undefined; const v = e?.getAttribute("w:val") ?? e?.getAttribute("val"); return e !== undefined && v !== "0" && v !== "false"; };
      const start = text.length;
      for (const c of r.children) {
        if (c.localName === "t") text += c.textContent ?? "";
        else if (c.localName === "tab") text += "\t";
        else if (c.localName === "br" || c.localName === "cr") text += "\n";
      }
      const bold = on("b"), italic = on("i");
      if ((bold || italic) && text.length > start) runs.push({ start, end: text.length, bold, italic });
    }
  };
  addRuns(p);
  return { text: text.replace(/\n/g, " "), level, runs };
}

/** A small RTF reader: paragraphs, \b and \i toggles, \'xx and \uN escapes, \tab; groups for fonts, colours, headers and pictures are skipped. */
export function parseRtf(text: string): PlacedParagraph[] {
  if (!text.startsWith("{\\rtf")) throw new PlaceError("that is not an RTF file");
  const out: PlacedParagraph[] = [];
  let cur: PlacedParagraph = { text: "", level: 0, runs: [] };
  let bold = false, italic = false;
  const stack: { bold: boolean; italic: boolean; skip: boolean }[] = [];
  let skip = false;
  let runStart = -1;
  const SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "footnote", "listtable", "listoverridetable", "generator", "themedata"]);
  const closeRun = () => { if (runStart >= 0 && cur.text.length > runStart && (bold || italic)) cur.runs.push({ start: runStart, end: cur.text.length, bold, italic }); runStart = -1; };
  const put = (s: string) => { if (skip) return; if (runStart < 0) runStart = cur.text.length; cur.text += s; };
  const endPara = () => { closeRun(); out.push(cur); cur = { text: "", level: 0, runs: [] }; if (out.length > MAX_PARAGRAPHS) throw new PlaceError("the document has too many paragraphs"); };
  let skipUc = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "{") { closeRun(); stack.push({ bold, italic, skip }); if (text[i + 1] === "\\" && text[i + 2] === "*") skip = true; }
    else if (ch === "}") { closeRun(); const s = stack.pop(); if (s) { bold = s.bold; italic = s.italic; skip = s.skip; } }
    else if (ch === "\\") {
      const next = text[i + 1] ?? "";
      if (next === "'") { const code = parseInt(text.slice(i + 2, i + 4), 16); if (skipUc > 0) skipUc--; else if (Number.isFinite(code)) put(new TextDecoder("windows-1252").decode(new Uint8Array([code]))); i += 3; continue; }
      if (/[\\{}]/.test(next)) { put(next); i++; continue; }
      if (next === "~") { put(" "); i++; continue; }
      if (next === "-" || next === "_") { put(next === "_" ? "‑" : ""); i++; continue; }
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(text.slice(i, i + 40));
      if (!m) continue;
      i += m[0].length - 1;
      const word = m[1]!, arg = m[2] === undefined ? undefined : Number(m[2]);
      if (SKIP.has(word) && stack.length > 0 && text[i - m[0].length] === "*") skip = true;
      if (SKIP.has(word)) skip = true;
      if (word === "par") endPara();
      else if (word === "line") put(" ");
      else if (word === "tab") put("\t");
      else if (word === "b" || word === "i") { closeRun(); if (word === "b") bold = arg !== 0; else italic = arg !== 0; }
      else if (word === "pard") { /* new paragraph defaults */ }
      else if (word === "u" && arg !== undefined) { put(String.fromCodePoint(arg < 0 ? arg + 65536 : arg)); skipUc = 1; }
      else if (word === "emdash") put("—");
      else if (word === "endash") put("–");
      else if (word === "bullet") put("•");
      else if (word === "lquote") put("‘");
      else if (word === "rquote") put("’");
      else if (word === "ldblquote") put("“");
      else if (word === "rdblquote") put("”");
      continue;
    } else if (ch !== "\r" && ch !== "\n") { if (skipUc > 0) { skipUc--; continue; } put(ch); }
  }
  if (cur.text !== "") endPara();
  return out;
}

/** The first sheet of an .xlsx as rows of cell text (shared strings, cached formula values, dates as 2024-03-09). */
/** A number format that shows a date or a time: it has day, month, year, hour or second letters outside quotes and brackets. */
function isDateCode(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /[dmyhs]/i.test(bare) && !/general/i.test(bare);
}

/** A spreadsheet's day number as a date: 2024-03-09, with the time (18:45) when it has one. */
function serialDate(serial: number, date1904: boolean): string {
  // Day 0 is 30 December 1899 (the sheet's own calendar has a 29 February 1900 that never was), or 1 January 1904.
  const ms = Math.round(serial * 86400) * 1000 + (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30));
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const p2 = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
  const time = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  if (serial < 1) return time; // a time of day on its own
  return d.getUTCHours() || d.getUTCMinutes() ? `${day} ${time}` : day;
}

export async function parseXlsx(bytes: Uint8Array): Promise<string[][]> {
  let zip;
  try { zip = openZip(bytes); } catch { throw new PlaceError("that is not an .xlsx file"); }
  const wb = await readZipText(zip, "xl/workbook.xml");
  if (wb === null) throw new PlaceError("that is not an .xlsx file (no xl/workbook.xml)");
  const shared: string[] = [];
  const ss = await readZipText(zip, "xl/sharedStrings.xml");
  if (ss !== null) for (const si of parseXml(ss).getElementsByTagName("si")) shared.push([...si.getElementsByTagName("t")].map((t) => t.textContent ?? "").join(""));
  // Which cell formats are dates. A date is stored as a NUMBER of days, and only the cell's format says so: read
  // without it, a column of publication dates came out as 45360, 36161...
  const dateFormat: boolean[] = [];
  // ...and which are percentages: 0.125 shown as 12.5% is stored as 0.125.
  const percentFormat: boolean[] = [];
  const st = await readZipText(zip, "xl/styles.xml");
  if (st !== null) {
    const styles = parseXml(st);
    const custom = new Map<number, string>();
    for (const f of styles.getElementsByTagName("numFmt")) custom.set(Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") ?? "");
    const xfs = styles.getElementsByTagName("cellXfs")[0];
    for (const xf of xfs ? xfs.getElementsByTagName("xf") : []) {
      const id = Number(xf.getAttribute("numFmtId") ?? 0);
      const code = custom.get(id);
      percentFormat.push(code !== undefined ? /%/.test(code.replace(/"[^"]*"/g, "")) : id === 9 || id === 10);
      dateFormat.push(code !== undefined ? isDateCode(code) : (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58));
    }
  }
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb);
  const sheetName = zip.names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0];
  if (!sheetName) throw new PlaceError("the workbook has no worksheet");
  const sheet = parseXml((await readZipText(zip, sheetName))!);
  const rows: string[][] = [];
  const colIndex = (ref: string) => { let n = 0; for (const c of /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "") n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
  for (const row of sheet.getElementsByTagName("row")) {
    const r = Number(row.getAttribute("r") ?? rows.length + 1) - 1;
    if (r < 0 || r > 9999) continue;
    const cells: string[] = [];
    for (const c of row.getElementsByTagName("c")) {
      const col = colIndex(c.getAttribute("r") ?? "A1");
      if (col < 0 || col > 999) continue;
      const t = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      const numeric = (t === null || t === "n") && v !== "" && Number.isFinite(Number(v));
      const value = t === "s" ? shared[Number(v)] ?? "" : t === "inlineStr" ? [...c.getElementsByTagName("t")].map((e) => e.textContent ?? "").join("")
        : t === "b" ? (v === "1" ? "TRUE" : "FALSE")
        : numeric && dateFormat[Number(c.getAttribute("s") ?? -1)] ? serialDate(Number(v), date1904)
        // A stored 0.30000000000000004 is the 0.3 the sheet shows.
        : numeric && percentFormat[Number(c.getAttribute("s") ?? -1)] ? `${Number((Number(v) * 100).toPrecision(12))}%`
        : numeric ? String(Number(Number(v).toPrecision(12))) : v;
      cells[col] = decodeXml(value);
    }
    while (rows.length <= r) rows.push([]);
    rows[r] = Array.from(cells, (x) => x ?? "");
  }
  while (rows.length > 0 && rows.at(-1)!.every((c) => c === "")) rows.pop();
  if (rows.length === 0) throw new PlaceError("the first worksheet is empty");
  return rows;
}

// --- ops --------------------------------------------------------------------------------------------------------------------

const BODY: TextStyleLite = { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.4, align: "left" };
const INHERIT: TextStyleLite = { fontFamily: "", fontSize: 0, fontWeight: "", lineHeight: 0, align: "left" };
export const PLACED_STYLES = { body: "placed-body", h: (n: number) => `placed-h${n}`, bold: "placed-bold", italic: "placed-italic", boldItalic: "placed-bold-italic" };

function styleDefs(): TextStyleDefLite[] {
  return [
    { id: PLACED_STYLES.body, name: "Body (placed)", style: BODY, spaceAfter: 6 },
    ...[1, 2, 3].map((n) => ({ id: PLACED_STYLES.h(n), name: `Heading ${n} (placed)`, style: { ...BODY, fontSize: [22, 18, 15][n - 1]!, fontWeight: "700" }, spaceBefore: 10, spaceAfter: 6, outlineLevel: n, keepWithNext: true })),
    // A character style says ONLY what it changes (empty and zero fields are the paragraph's own): given the body's
    // size too, a bold word in a heading shrank to body size, and in a reflowable EPUB -- where sizes are relative
    // -- every bold or italic word came out at three quarters of the text around it.
    { id: PLACED_STYLES.bold, name: "Bold (placed)", kind: "character" as const, style: { ...INHERIT, fontWeight: "700" } },
    { id: PLACED_STYLES.italic, name: "Italic (placed)", kind: "character" as const, style: { ...INHERIT, italic: true } },
    { id: PLACED_STYLES.boldItalic, name: "Bold italic (placed)", kind: "character" as const, style: { ...INHERIT, fontWeight: "700", italic: true } },
  ];
}

export interface PlacedText { ops: Op[]; nodeId: string; paragraphs: number; estimatedHeight: number }

/** One text frame with the paragraphs, sized to an estimated height (a long text may overflow: thread more frames). */
export function placeTextOps(scene: SceneState, paragraphs: readonly PlacedParagraph[], parentId: string, x: number, y: number, width: number): PlacedText | string {
  if (paragraphs.length === 0) return "there is no text to place";
  if (!(width >= 20) || !Number.isFinite(x) || !Number.isFinite(y)) return "width must be at least 20 and x, y numbers";
  let content = "";
  const styles: string[] = [];
  const runs: { start: number; end: number; styleId: string }[] = [];
  paragraphs.forEach((p, i) => {
    const at = content.length;
    content += (i > 0 ? "\n" : "") + p.text;
    const base = i > 0 ? at + 1 : at;
    styles.push(p.level > 0 ? PLACED_STYLES.h(p.level) : PLACED_STYLES.body);
    for (const r of p.runs) runs.push({ start: base + r.start, end: base + r.end, styleId: r.bold && r.italic ? PLACED_STYLES.boldItalic : r.bold ? PLACED_STYLES.bold : PLACED_STYLES.italic });
  });
  const perLine = Math.max(8, Math.floor(width / (BODY.fontSize * 0.5)));
  const lines = paragraphs.reduce((n, p) => n + Math.max(1, Math.ceil(p.text.length / perLine)), 0);
  const height = Math.max(40, lines * BODY.fontSize * BODY.lineHeight + paragraphs.length * 8);
  const top = childrenOf(scene, parentId).at(-1)?.orderKey ?? null;
  const node: NodeLite = {
    id: uuid(), parentId, orderKey: orderKeyBetween(top, null), name: "Placed text", visible: true, opacity: 1, x, y, width, height, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    text: { content: "", style: BODY },
  };
  const ops: Op[] = [...styleDefs().map(makeSetTextStyleDefOp), makeCreateNodeOp(toPbNode(node)), makeSetTextOp(node.id, content, BODY, { paragraphStyles: styles, runs })];
  return { ops, nodeId: node.id, paragraphs: paragraphs.length, estimatedHeight: height };
}

/** The most pages one placed file may add: past this the last frame keeps the rest and preflight says so. */
export const MAX_FLOW_PAGES = 400;

/**
 * A placed text on a page that has a sheet, made to FILL THE TEXT AREA AND RUN ON: the frame takes the height of
 * the page's text area, and while text is left over a new page with the same setup is added at the end, with a
 * frame on its text area that the previous one flows into (store/threads.ts). Without this a chapter placed in a
 * book ran off the bottom of the first sheet in one very tall frame. Returns the ops to add and how many pages.
 */
export function flowAcrossPagesOps(scene: SceneState, placed: PlacedText, pageId: string): { ops: Op[]; pages: number } {
  const page = scene.pages.find((p) => p.id === pageId);
  const first = page ? pageTextArea(page, isLeftPage(scene, page)) : null;
  if (!page || !first || first.height <= 0) return { ops: [], pages: 0 };
  const fit = makeSetPropsOp(placed.nodeId, { height: first.height }, ["height"]);
  // A first guess from the estimated height: the pages are then counted on the text as it is laid out.
  const more = runOnOps([...placed.ops, fit].reduce(applyOp, scene), placed.nodeId, Math.ceil(placed.estimatedHeight / first.height) - 1);
  return { ops: [fit, ...more.ops], pages: more.pages };
}

/**
 * The text left over after frame `fromId` (the last of its story, on a page that has a sheet) given PAGES TO RUN ON:
 * while text is left over a page with that page's setup is added at the end, with a frame on its text area that
 * the previous one flows into. `guess`: how many pages to try first. Pages the text does not reach are not added.
 */
export function runOnOps(scene: SceneState, fromId: string, guess = 1): { ops: Op[]; pages: number } {
  const from = scene.nodes.get(fromId);
  const page = from ? scene.pages.find((p) => p.id === from.parentId) : undefined;
  if (!from || from.kind !== "text" || !from.text || from.meta?.[META_NEXT] || !page || (page.width ?? 0) <= 0 || (page.height ?? 0) <= 0) return { ops: [], pages: 0 };
  let s = scene;
  const groups: { id: string; ops: Op[] }[] = [];
  let prev = from.id;
  const add = () => {
    const newPage = uuid(), frame = uuid();
    const count = s.pages.filter((p) => !p.isMaster).length;
    const ops: Op[] = [makeCreatePageWithMasterOp(newPage, `Page ${count + 1}`, { ...setupOf(page), masterId: page.isMaster ? undefined : page.masterId, leftMasterId: page.isMaster ? undefined : page.leftMasterId })];
    s = applyOp(s, ops[0]!);
    const made = s.pages.find((p) => p.id === newPage)!;
    const area = pageTextArea(made, isLeftPage(s, made));
    const node: NodeLite = { ...from, id: frame, parentId: newPage, orderKey: orderKeyBetween(null, null), meta: undefined, x: area.x, y: area.y, width: area.width, height: area.height, text: { content: "", style: from.text!.style } };
    ops.push(makeCreateNodeOp(toPbNode(node)), makeSetPropsOp(prev, { meta: withMeta(s.nodes.get(prev)!, META_NEXT, frame) }, ["meta"]));
    s = ops.slice(1).reduce(applyOp, s);
    groups.push({ id: frame, ops });
    prev = frame;
  };
  const chain = () => {
    const flowed = resolveScene(s);
    return { flowed, frames: chainFrom(flowed, flowed.nodes.get(headOf(flowed, from.id))!) };
  };
  for (let i = 0, n = Math.min(MAX_FLOW_PAGES, Math.max(1, guess)); i < n; i++) add();
  // The scene as it is drawn (resolveScene): the story is laid out with its paragraph styles only there.
  let now = chain();
  // Laying the story out is the costly part: while text is left over, add as many pages as the rest needs at
  // the rate the frames so far took it, not one page per layout.
  const total = s.nodes.get(headOf(s, from.id))!.text!.content.length;
  while (now.flowed.nodes.get(prev)?.overset && groups.length < MAX_FLOW_PAGES) {
    const held = now.frames.reduce((n, f) => n + (f.text?.content.length ?? 0), 0);
    const perFrame = Math.max(1, held / now.frames.length);
    const more = Math.min(MAX_FLOW_PAGES - groups.length, Math.max(1, Math.ceil((total - held) / perFrame)));
    for (let i = 0; i < more; i++) add();
    now = chain();
  }
  // Pages the text did not reach are not added.
  while (groups.length > 0 && (now.flowed.nodes.get(groups[groups.length - 1]!.id)?.text?.content ?? "").trim() === "") groups.pop();
  return { ops: groups.flatMap((g) => g.ops), pages: groups.length };
}

/**
 * A table with the rows of a sheet (the first row is the header). `fit`: the width it may take (a page's text
 * area) -- the columns share it when the usual 110 each would not fit: a sheet of 8 columns ran off the sheet.
 */
export function placeTableOps(scene: SceneState, rows: readonly (readonly string[])[], parentId: string, x: number, y: number, fit?: number, sizeBy: readonly (readonly string[])[] = rows): { ops: Op[]; tableId: string; rows: number; columns: number } | string {
  const cols = Math.max(...sizeBy.map((r) => r.length), ...rows.map((r) => r.length));
  if (rows.length === 0 || cols === 0) return "the sheet is empty";
  const colWidth = fit && fit > 0 ? Math.min(110, Math.max(36, Math.floor(fit / cols))) : 110;
  const made = createTableOps(scene, parentId, x, y, rows.length, cols, colWidth, 28, 1);
  if (!made) return "the sheet is too large for a table (at most 100 rows and 100 columns)";
  let cur = scene;
  for (const op of made.ops) cur = applyOp(cur, op);
  const tableId = made.selection[0]!;
  const t = readTable(cur, tableId)!;
  const ops = [...made.ops];
  rows.forEach((row, r) => row.forEach((value, c) => {
    const cell = t.cells.get(`${r},${c}`)?.text;
    if (cell && value !== "") ops.push(makeSetTextOp(cell.id, value, cell.text!.style));
  }));
  // ROWS AS TALL AS THEIR TEXT. A value longer than its cell wraps, and the row kept its 28: the second line was
  // cut off (a date in a narrow column, any sentence). Each row grows to the lines its fullest cell needs, by an
  // estimate of the width of the letters -- generous, so that the text is not clipped.
  cur = ops.slice(made.ops.length).reduce(applyOp, cur);
  // COLUMNS AS WIDE AS THEIR WORDS, on a page. Equal shares gave "Title" the room "Published" lacked, which then
  // broke inside the word ("Publis-hed"). Each column asks for its longest word (a short value whole), and the
  // widest give way first when the sheet cannot fit anyway.
  if (fit && fit > 0) {
    const first = t.cells.get("0,0")?.text;
    const size = first?.text?.style.fontSize || 12;
    const pad = first ? Math.max(0, colWidth - first.width) : 0;
    const ask = Array.from({ length: cols }, (_, c) => {
      let chars = 1;
      // `sizeBy`: the whole sheet, when this table is one part of it -- every part gets the same columns.
      for (const row of sizeBy) {
        const value = row[c] ?? "";
        chars = Math.max(chars, value.length <= 12 ? value.length : Math.max(...value.split(/\s+/).map((w) => w.length)));
      }
      return Math.min(220, Math.max(36, Math.ceil(chars * size * 0.6) + pad));
    });
    const total = ask.reduce((a, b) => a + b, 0);
    // Too many columns for the page: the widest give way first (down to one common width), so the short words
    // stay whole and only the long values wrap.
    let cap = Math.max(...ask);
    if (total > fit) {
      const sorted = [...ask].sort((a, b) => a - b);
      let left = fit;
      cap = 36;
      for (let i = 0; i < sorted.length; i++) {
        const share = Math.floor(left / (sorted.length - i));
        if (sorted[i]! > share) { cap = Math.max(36, share); break; }
        left -= sorted[i]!;
        cap = sorted[i]!;
      }
    }
    const widths = ask.map((w) => Math.min(w, cap));
    widths.forEach((w, c) => {
      const grow = resizeTableOps(cur, tableId, "col", c, w);
      ops.push(...grow);
      cur = grow.reduce(applyOp, cur);
    });
  }
  const sized = readTable(cur, tableId)!;
  rows.forEach((row, r) => {
    let need = 0;
    row.forEach((value, c) => {
      const cell = sized.cells.get(`${r},${c}`)?.text;
      if (!cell?.text || value === "") return;
      const size = cell.text.style.fontSize || 12;
      // The same width per letter as the columns were given by: a value its column was sized for is one line.
      const perLine = Math.max(1, Math.floor((cell.width + 1) / (size * 0.6)));
      // A word longer than the line breaks inside itself; otherwise words wrap whole.
      let lines = 0, used = 0;
      for (const word of value.split(/\s+/)) {
        if (word.length > perLine) { lines += (used > 0 ? 1 : 0) + Math.floor(word.length / perLine); used = word.length % perLine; continue; }
        if (used > 0 && used + 1 + word.length > perLine) { lines++; used = word.length; } else used += (used > 0 ? 1 : 0) + word.length;
      }
      if (used > 0) lines++;
      const pad = Math.max(0, 28 - cell.height);
      need = Math.max(need, Math.ceil(lines * size * (cell.text.style.lineHeight || 1.2)) + pad);
    });
    if (need > 28) {
      const grow = resizeTableOps(cur, tableId, "row", r, need);
      ops.push(...grow);
      cur = grow.reduce(applyOp, cur);
    }
  });
  // ONE OP PER NODE. Sizing the columns and the rows re-places every cell each time, and the text is set apart:
  // 22 ops a row, so a sheet of a thousand rows was 22 000 ops -- more than a gesture may send, and the page
  // froze on the refusals. Each node is created once as it ends up (2 ops a cell).
  if (made.ops.every((op) => op.kind.case === "createNode" && cur.nodes.has(op.kind.value.node?.id ?? ""))) {
    return { ops: made.ops.map((op) => makeCreateNodeOp(toPbNode(cur.nodes.get((op.kind.value as { node: { id: string } }).node.id)!))), tableId, rows: rows.length, columns: cols };
  }
  return { ops, tableId, rows: rows.length, columns: cols };
}

/**
 * A sheet placed in a page's text area, CONTINUED ON NEW PAGES when it is taller than the area: a list of 60 rows
 * ran off the bottom of the sheet and past it. Each further page gets a table of its own with the header row
 * again and the same columns. `pages`: how many were added.
 */
export function placeTableAcrossPagesOps(scene: SceneState, rows: readonly (readonly string[])[], pageId: string, area: { x: number; y: number; width: number; height: number }): { ops: Op[]; tableId: string; rows: number; columns: number; pages: number } | string {
  const page = scene.pages.find((p) => p.id === pageId);
  // A table holds 100 rows; a longer sheet is measured in slices (each with the header), since its parts will
  // each be a table of their own anyway.
  const SLICE = 99;
  let whole: { ops: Op[]; tableId: string; rows: number; columns: number } | null = null;
  const heights: number[] = [];
  for (let from = 1; from < rows.length || heights.length === 0; from += SLICE) {
    const slice = placeTableOps(scene, [rows[0]!, ...rows.slice(from, from + SLICE)], pageId, area.x, area.y, area.width, rows);
    if (typeof slice === "string") return slice;
    const h = readTable(slice.ops.reduce(applyOp, scene), slice.tableId)!.rows;
    heights.push(...(heights.length === 0 ? h : h.slice(1)));
    if (rows.length <= SLICE + 1) whole = slice;
  }
  const sum = heights.reduce((a, b) => a + b, 0);
  if (whole && (!page || area.height <= 0 || sum <= area.height)) return { ...whole, pages: 0 };
  if (!page || area.height <= 0) return "the sheet is too large for a table (at most 100 rows and 100 columns)";
  const size = { rows: rows.length, columns: whole?.columns ?? Math.max(...rows.map((r) => r.length)) };
  // The body rows each page holds under the header (one at least, however tall).
  const parts: number[][] = [];
  let used = Infinity;
  for (let r = 1; r < rows.length; r++) {
    if ((used + heights[r]! > area.height || parts.at(-1)!.length >= SLICE) && parts.length < MAX_FLOW_PAGES + 1) { parts.push([]); used = heights[0]!; }
    parts.at(-1)!.push(r);
    used += heights[r]!;
  }
  if (parts.length < 2 && whole) return { ...whole, pages: 0 };
  let s = scene;
  const ops: Op[] = [];
  let tableId = "";
  for (const [i, part] of parts.entries()) {
    let target = pageId, at = area;
    if (i > 0) {
      target = uuid();
      const count = s.pages.filter((p) => !p.isMaster).length;
      const add = makeCreatePageWithMasterOp(target, `Page ${count + 1}`, { ...setupOf(page), masterId: page.isMaster ? undefined : page.masterId, leftMasterId: page.isMaster ? undefined : page.leftMasterId });
      ops.push(add);
      s = applyOp(s, add);
      const made = s.pages.find((p) => p.id === target)!;
      at = pageTextArea(made, isLeftPage(s, made));
    }
    const placed = placeTableOps(s, [rows[0]!, ...part.map((r) => rows[r]!)], target, at.x, at.y, at.width, rows);
    if (typeof placed === "string") return placed;
    ops.push(...placed.ops);
    s = placed.ops.reduce(applyOp, s);
    if (i === 0) tableId = placed.tableId;
  }
  return { ops, tableId, ...size, pages: parts.length - 1 };
}
