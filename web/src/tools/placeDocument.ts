import { bookFont } from "@/tools/contents";
import { parseTable } from "@/tools/dataMerge";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { openZip, readZipText } from "@/export/zipRead";
import { applyOp } from "@/store/applyOp";
import { orderKeyBetween } from "@/store/orderKey";
import { childrenOf } from "@/store/tree";
import { toPbNode, type NodeLite, type NumberStyle, type SceneState, type TextStyleDefLite, type TextStyleLite, type PageLite } from "@/store/types";
import { makeCreateNodeOp, makeCreatePageWithMasterOp, makeMovePageOp, makeSetPropsOp, makeSetTextOp, makeSetTextStyleDefOp, uuid } from "@/tools/ops";
import { withMeta } from "@/flow/meta";
import { formatPageNumber } from "@/store/pageNumbers";
import { pageTextArea, setupOf, verticalOf } from "@/store/docSettings";
import { isLeftPage } from "@/store/masters";
import { META_NEXT, chainFrom, chainsOf, headOf, isThreaded } from "@/store/threads";
import { resolveScene } from "@/store/variables";
import { MAX_TABLE_SIDE, cellTextNeed, createTableOps, lettersWidth, mergeCellsOps, readTable, resizeTableOps } from "@/tools/tableOps";

// PLACE WORD, RTF AND EXCEL. A Word or RTF file becomes ONE text frame whose paragraphs carry styles (headings get an outline level, so
// the table of contents sees them) and whose bold/italic runs carry character styles. An Excel sheet becomes a table. What is NOT
// carried over: images inside RTF files (a table's rows become lines, cells a tab apart), fonts and colours, page layout, formulas (Excel gives the cached values).

export interface PlacedParagraph { text: string; level: number; runs: { start: number; end: number; bold: boolean; italic: boolean }[]; list?: PlacedListItem; /** When the file does not set it to the left. */ align?: "center" | "right" | "justify"; /** The file begins a new page here. */ newPage?: boolean; /** What stands at each PICTURE of the text, in order. */ pictures?: PlacedPicture[]; /** A table, in place of the text. */ table?: PlacedTable; /** The first line of a table that stays lines of text. */ wasTable?: boolean }

/** A table of a Word file. `lines`: its rows as lines of text, the cells a tab apart, for when it cannot be a table. */
export interface PlacedTable { rows: PlacedParagraph[][]; merged: { r0: number; c0: number; r1: number; c1: number }[]; head: number; lines: PlacedParagraph[] }

/** A picture of a Word file: its bytes, the size it is shown at (in points) and its alternative text. `node` once it is uploaded. */
export interface PlacedPicture { bytes: Uint8Array; name: string; width: number; height: number; alt: string; node?: { id: string; assetHash: string } }
/** Where a picture stands in the text of a paragraph, until it is placed. */
const PICTURE = "\uFFFC";

/** An item of a Word list. `marker` is the bullet, or the number's pattern with # for the number ("" when a list style cannot say it, as 1.2). */
export interface PlacedListItem { kind: "bullet" | "number"; level: number; marker: string; format: "" | NumberStyle; number: number; label: string; list: string }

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

const val = (el: Element | undefined): string | null => (el ? el.getAttribute("w:val") ?? el.getAttribute("val") : null);
const attr = (el: Element, name: string) => el.getAttribute(`w:${name}`) ?? el.getAttribute(name);

const NUMBER_FORMATS: Record<string, "" | NumberStyle> = { lowerRoman: "i", upperRoman: "I", lowerLetter: "a", upperLetter: "A" };
/** The deepest list level that gets a style of its own: deeper items are drawn at this one. */
const LIST_LEVELS = 3;

/**
 * What marks each paragraph of the file's lists. Word keeps bullets and numbers out of the text (word/numbering.xml,
 * reached from the paragraph or from its style): read without them, a list came in as loose paragraphs.
 */
async function listReader(zip: ReturnType<typeof openZip>): Promise<(p: Element) => PlacedListItem | undefined> {
  const xml = await readZipText(zip, "word/numbering.xml");
  if (xml === null) return () => undefined;
  const root = parseXml(xml).documentElement;
  interface Level { start: number; format: string; text: string; style: string | null }
  const abstracts = new Map<string, Map<number, Level>>();
  for (const a of W(root, "abstractNum")) {
    abstracts.set(attr(a, "abstractNumId") ?? "", new Map(W(a, "lvl").map((l) => [Number(attr(l, "ilvl") ?? 0), {
      start: Number(val(W(l, "start")[0]) ?? 1), format: val(W(l, "numFmt")[0]) ?? "decimal", text: val(W(l, "lvlText")[0]) ?? "", style: val(W(l, "pStyle")[0]),
    }])));
  }
  const nums = new Map(W(root, "num").map((n) => [attr(n, "numId") ?? "", {
    abstract: val(W(n, "abstractNumId")[0]) ?? "",
    restarts: W(n, "lvlOverride").flatMap((o) => { const s = val(W(o, "startOverride")[0]); return s === null ? [] : [[Number(attr(o, "ilvl") ?? 0), Number(s)] as const]; }),
  }]));
  const byStyle = new Map<string, { numId: string | null; ilvl: string | null; basedOn: string | null }>();
  const st = await readZipText(zip, "word/styles.xml");
  for (const s of st === null ? [] : W(parseXml(st).documentElement, "style")) {
    const pPr = W(s, "pPr")[0], numPr = pPr && W(pPr, "numPr")[0];
    byStyle.set(attr(s, "styleId") ?? "", { numId: numPr ? val(W(numPr, "numId")[0]) : null, ilvl: numPr ? val(W(numPr, "ilvl")[0]) : null, basedOn: val(W(s, "basedOn")[0]) });
  }
  // The numbers run on per abstract list: two w:num of the same one continue each other, unless one restarts.
  const counts = new Map<string, Map<number, number>>();
  const seen = new Set<string>();
  return (p) => {
    const pPr = W(p, "pPr")[0];
    if (!pPr) return undefined;
    const own = W(pPr, "numPr")[0];
    let numId = own ? val(W(own, "numId")[0]) : null, ilvl = own ? val(W(own, "ilvl")[0]) : null;
    let from: string | null = null;
    for (let id = val(W(pPr, "pStyle")[0]), hops = 0; numId === null && id !== null && hops < 10; hops++) {
      const s = byStyle.get(id);
      if (s?.numId) { numId = s.numId; ilvl ??= s.ilvl; from = id; }
      id = s?.basedOn ?? null;
    }
    const num = numId === null ? undefined : nums.get(numId);
    const levels = num && abstracts.get(num.abstract);
    if (!num || !levels) return undefined;
    const at = ilvl !== null ? Number(ilvl) : [...levels].find(([, l]) => l.style !== null && l.style === from)?.[0] ?? 0;
    const lvl = levels.get(at);
    if (!lvl || lvl.format === "none") return undefined;
    const level = Math.min(LIST_LEVELS - 1, at);
    if (lvl.format === "bullet") {
      // Word's bullets are glyphs of its symbol fonts, in the private use area: a square there is a dot here.
      const marker = lvl.text === "o" ? "◦" : /^[^\uE000-\uF8FF\s]$/u.test(lvl.text) ? lvl.text : "•";
      return { kind: "bullet", level, marker, format: "", number: 0, label: marker, list: numId! };
    }
    const count = counts.get(num.abstract) ?? new Map<number, number>();
    counts.set(num.abstract, count);
    if (!seen.has(numId!)) { seen.add(numId!); for (const [i, n] of num.restarts) count.set(i, n - 1); }
    const number = (count.get(at) ?? lvl.start - 1) + 1;
    count.set(at, number);
    for (const deeper of [...count.keys()]) if (deeper > at) count.delete(deeper);
    const label = lvl.text.replace(/%(\d)/g, (_, d) => {
      const i = Number(d) - 1, l = levels.get(i);
      return formatPageNumber(i === at ? number : count.get(i) ?? l?.start ?? 1, NUMBER_FORMATS[l?.format ?? ""] || undefined);
    });
    const simple = lvl.text.replace(`%${at + 1}`, "#");
    return { kind: "number", level, marker: /^[^%#]*#[^%#]*$/.test(simple) && new TextEncoder().encode(simple).length <= 16 ? simple : "", format: NUMBER_FORMATS[lvl.format] ?? "", number, label, list: numId! };
  };
}

/** A note as the marker the editor keeps in the text (store/textTokens.ts); a "]" in it would end the marker early. */
const noteToken = (kind: "^" | "*", text: string) => {
  const clean = text.replace(/\s+/g, " ").trim().replace(/\[/g, "(").replace(/\]/g, ")");
  return clean === "" ? "" : `[${kind}${clean}]`;
};

type Notes = Record<"footnote" | "endnote", Map<string, string>>;

/** The picture files of a .docx by the id the text calls them by. */
async function readPictures(zip: ReturnType<typeof openZip>): Promise<Map<string, { bytes: Uint8Array; name: string }>> {
  const out = new Map<string, { bytes: Uint8Array; name: string }>();
  const xml = await readZipText(zip, "word/_rels/document.xml.rels");
  if (xml === null) return out;
  const files = new Map<string, Uint8Array | null>();
  for (const rel of W(parseXml(xml).documentElement, "Relationship")) {
    // A linked picture is not in the file.
    if (!/\/image$/.test(rel.getAttribute("Type") ?? "") || rel.getAttribute("TargetMode") === "External") continue;
    const target = rel.getAttribute("Target") ?? "";
    const path = target.startsWith("/") ? target.slice(1) : `word/${target}`;
    if (!files.has(path)) files.set(path, await zip.read(path));
    const bytes = files.get(path);
    if (bytes) out.set(rel.getAttribute("Id") ?? "", { bytes, name: path.split("/").at(-1)! });
  }
  return out;
}

const EMU_PER_POINT = 12700;
/** The picture a w:drawing shows, or null: one that is not in the file, a chart, a drawn shape. */
function pictureOf(drawing: Element, files: ReadonlyMap<string, { bytes: Uint8Array; name: string }>): PlacedPicture | null {
  const all = [...drawing.getElementsByTagName("*")];
  const find = (name: string) => all.find((e) => e.localName === name);
  const blip = find("blip"), extent = find("extent"), about = find("docPr");
  const file = files.get(blip?.getAttribute("r:embed") ?? "");
  const width = Number(extent?.getAttribute("cx")) / EMU_PER_POINT, height = Number(extent?.getAttribute("cy")) / EMU_PER_POINT;
  if (!file || !(width > 0) || !(height > 0)) return null;
  return { ...file, width, height, alt: about?.getAttribute("descr") ?? "" };
}

interface DocxParts { notes: Notes; styles?: DocxStyles; pictures: ReadonlyMap<string, { bytes: Uint8Array; name: string }>; /** Counts the pictures that could not be read. */ missed: () => void }

/** What the file's styles say of a paragraph and of a run. */
interface DocxStyles {
  /** The heading level (1..3) of a paragraph, 0 for text. */
  level: (pPr: Element | undefined) => number;
  align: (pPr: Element | undefined) => PlacedParagraph["align"];
  newPage: (pPr: Element | undefined) => boolean;
  /** Whether a run is bold ("b") or italic ("i") by its character style. */
  run: (rPr: Element | undefined, what: "b" | "i") => boolean;
}

const isOn = (e: Element | undefined) => { const v = val(e); return e !== undefined && v !== "0" && v !== "false" && v !== "off"; };
const ALIGNS: Record<string, PlacedParagraph["align"]> = { center: "center", right: "right", end: "right", both: "justify", distribute: "justify" };

/**
 * Word names the styles of a file in the language it runs in: the first heading is "Heading1" in English, "Titolo1" in
 * Italian, "berschrift1" in German. The name INSIDE the style is "heading 1" in all of them, and its outline level says
 * the same: read by its id alone, a manuscript written in an Italian Word came in without one heading.
 */
async function readStyles(zip: ReturnType<typeof openZip>): Promise<DocxStyles> {
  interface Style { name: string; basedOn: string | null; pPr?: Element; rPr?: Element }
  const styles = new Map<string, Style>();
  let normal: string | null = null, defaults: Element | undefined;
  const xml = await readZipText(zip, "word/styles.xml");
  if (xml !== null) {
    const root = parseXml(xml).documentElement;
    for (const s of W(root, "style")) {
      const id = attr(s, "styleId") ?? "";
      styles.set(id, { name: val(W(s, "name")[0]) ?? "", basedOn: val(W(s, "basedOn")[0]), pPr: W(s, "pPr")[0], rPr: W(s, "rPr")[0] });
      if (attr(s, "type") === "paragraph" && ["1", "true", "on"].includes(attr(s, "default") ?? "")) normal = id;
    }
    const all = W(root, "docDefaults")[0], paras = all && W(all, "pPrDefault")[0];
    defaults = paras && W(paras, "pPr")[0];
  }
  /** The style and those it is based on, the nearest first. */
  const chain = (id: string | null): Style[] => {
    const out: Style[] = [];
    for (let s = id === null ? undefined : styles.get(id); s && !out.includes(s); s = s.basedOn === null ? undefined : styles.get(s.basedOn)) out.push(s);
    return out;
  };
  const styleOf = (pPr: Element | undefined) => val(pPr && W(pPr, "pStyle")[0]);
  const outline = (pPr: Element | undefined) => { const v = val(pPr && W(pPr, "outlineLvl")[0]); return v === null ? null : Number(v) < 9 ? Math.min(3, Number(v) + 1) : 0; };
  const named = (name: string) => {
    const m = /^(?:heading|titre|überschrift|berschrift|intestazione|titolo|título|ttulo)\s*(\d)$/i.exec(name);
    return m ? Math.min(3, Number(m[1])) : /^title$/i.test(name) ? 1 : null;
  };
  return {
    level: (pPr) => {
      const id = styleOf(pPr), own = outline(pPr);
      if (own !== null) return own;
      for (const s of chain(id)) { const l = outline(s.pPr) ?? named(s.name); if (l !== null) return l; }
      return named(id ?? "") ?? 0;
    },
    align: (pPr) => {
      for (const at of [pPr, ...chain(styleOf(pPr) ?? normal).map((s) => s.pPr), defaults]) { const v = val(at && W(at, "jc")[0]); if (v !== null) return ALIGNS[v]; }
      return undefined;
    },
    newPage: (pPr) => {
      for (const at of [pPr, ...chain(styleOf(pPr) ?? normal).map((s) => s.pPr)]) { const e = at && W(at, "pageBreakBefore")[0]; if (e) return isOn(e); }
      return false;
    },
    run: (rPr, what) => {
      for (const at of [rPr, ...chain(val(rPr && W(rPr, "rStyle")[0])).map((s) => s.rPr)]) { const e = at && W(at, what)[0]; if (e) return isOn(e); }
      return false;
    },
  };
}

/** The notes of a .docx by their id, each on one line: Word keeps them in files of their own. */
async function readNotes(zip: ReturnType<typeof openZip>, styles: DocxStyles): Promise<Notes> {
  const out: Notes = { footnote: new Map(), endnote: new Map() };
  for (const kind of ["footnote", "endnote"] as const) {
    const xml = await readZipText(zip, `word/${kind}s.xml`);
    if (xml === null) continue;
    for (const n of W(parseXml(xml).documentElement, kind)) {
      // The rule above the notes and its continuation are "notes" with a type.
      const type = attr(n, "type");
      if (type !== null && type !== "normal") continue;
      out[kind].set(attr(n, "id") ?? "", [...n.getElementsByTagName("*")].filter((e) => e.localName === "p").map((p) => paragraphOf(p, undefined, styles).text).join(" "));
    }
  }
  return out;
}

/** The paragraphs of a .docx (body only: headings, lists, text, notes, bold and italic, line breaks, tabs). */
export async function parseDocx(bytes: Uint8Array, missed: () => void = () => {}): Promise<PlacedParagraph[]> {
  let zip;
  try { zip = openZip(bytes); } catch { throw new PlaceError("that is not a .docx file"); }
  const xml = await readZipText(zip, "word/document.xml");
  if (xml === null) throw new PlaceError("that is not a .docx file (no word/document.xml)");
  const body = parseXml(xml).getElementsByTagName("w:body")[0] ?? [...parseXml(xml).getElementsByTagName("*")].find((e) => e.localName === "body");
  if (!body) throw new PlaceError("the document has no body");
  const listOf = await listReader(zip), styles = await readStyles(zip), parts: DocxParts = { styles, notes: await readNotes(zip, styles), pictures: await readPictures(zip), missed };
  const out: PlacedParagraph[] = [];
  // A break at the end of a paragraph, or the end of a section, is one before what follows.
  let turned = false;
  const walk = (parent: Element) => {
    for (const el of parent.children) {
      if (el.localName === "p") {
        const { breaks, ...made } = paragraphOf(el, parts);
        const pPr = W(el, "pPr")[0], section = pPr && W(pPr, "sectPr")[0];
        // The paragraph Ctrl+Enter leaves behind holds the break and nothing else.
        if (breaks.before && made.text.trim() === "") { turned = true; continue; }
        if (turned || breaks.before || styles.newPage(pPr)) made.newPage = true;
        turned = breaks.after || (section !== undefined && val(W(section, "type")[0]) !== "continuous");
        // A numbered heading stays a heading: its number is not carried over.
        const list = made.level === 0 && made.text.trim() !== "" ? listOf(el) : undefined;
        out.push(list ? { ...made, list } : made);
        if (out.length > MAX_PARAGRAPHS) throw new PlaceError("the document has too many paragraphs");
      } else if (el.localName === "tbl") {
        const table = tableOf(el, parts, (p) => listOf(p) !== undefined);
        const from = out.length;
        if (table.rows.length > 0) out.push({ text: "", level: 0, runs: [], table });
        else out.push(...table.lines);
        if (turned && out[from]) { out[from].newPage = true; turned = false; }
      } else if (el.localName === "sdt" || el.localName === "sdtContent") walk(el);
    }
  };
  walk(body);
  return out;
}

/**
 * A table of a Word file. Its rows are also kept as lines of text, and that is all there is (`rows` empty) when it is not
 * one the editor can draw: a single column (a box around text), a table in a table, pictures, notes or lists in a cell.
 */
function tableOf(tbl: Element, parts: DocxParts, isItem: (p: Element) => boolean): PlacedTable {
  const lines: PlacedParagraph[] = [], rows: PlacedParagraph[][] = [];
  const merged = new Map<string, { r0: number; c0: number; r1: number; c1: number }>();
  let plain = true, head = 0;
  const holders = new Set(["sdt", "sdtContent", "ins", "moveTo"]);
  const inside = (el: Element, name: string): Element[] => [...el.children].flatMap((c) => (c.localName === name ? [c] : holders.has(c.localName) ? inside(c, name) : []));
  const join = (paras: readonly PlacedParagraph[], sep: string): PlacedParagraph => {
    const out: PlacedParagraph = { text: "", level: 0, runs: [] };
    paras.forEach((p, i) => {
      if (i > 0) out.text += sep;
      const at = out.text.length;
      out.text += p.text;
      if (p.pictures) out.pictures = [...(out.pictures ?? []), ...p.pictures];
      for (const r of p.runs) out.runs.push({ ...r, start: r.start + at, end: r.end + at });
    });
    return out;
  };
  inside(tbl, "tr").forEach((tr, r) => {
    const trPr = W(tr, "trPr")[0];
    if (head === r && trPr && W(trPr, "tblHeader").length > 0) head = r + 1;
    const row: PlacedParagraph[] = [], line: PlacedParagraph[] = [];
    const blank = (n: number) => { for (let i = 0; i < Math.min(n, MAX_TABLE_SIDE); i++) row.push({ text: "", level: 0, runs: [] }); };
    if (trPr) blank(Number(val(W(trPr, "gridBefore")[0]) ?? 0) || 0);
    for (const tc of inside(tr, "tc")) {
      const tcPr = W(tc, "tcPr")[0], all = [...tc.getElementsByTagName("*")];
      const paras = all.filter((e) => e.localName === "p").map((p) => {
        if (isItem(p)) plain = false;
        return paragraphOf(p, parts);
      }).filter((p) => p.text.trim() !== "");
      if (all.some((e) => e.localName === "tbl" || e.localName === "footnoteReference" || e.localName === "endnoteReference") || paras.some((p) => p.pictures)) plain = false;
      line.push(join(paras, " "));
      const wide = Math.max(1, Number(tcPr ? val(W(tcPr, "gridSpan")[0]) ?? 1 : 1) || 1), c = row.length;
      row.push(join(paras, "\n"));
      blank(wide - 1);
      const down = tcPr ? W(tcPr, "vMerge")[0] : undefined;
      const above = down && val(down) !== "restart" ? merged.get(`${c}`) : undefined;
      if (above && above.r1 === r - 1) above.r1 = r;
      // By its first column, the merge last begun there: the ones before are kept under a key of their own.
      else {
        const old = merged.get(`${c}`);
        if (old) merged.set(`${c}/${old.r0}`, old);
        merged.set(`${c}`, { r0: r, c0: c, r1: r, c1: c + wide - 1 });
      }
    }
    const flat = join(line, "\t");
    if (flat.text.trim() !== "") lines.push(flat);
    rows.push(row);
  });
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const look = W(W(tbl, "tblPr")[0] ?? tbl, "tblLook")[0];
  // Word's own tables say in their look that the first row is the header, also when it does not repeat.
  if (head === 0 && look && (attr(look, "firstRow") === "1" || (attr(look, "firstRow") === null && (parseInt(attr(look, "val") ?? "0", 16) & 0x20) !== 0))) head = 1;
  if (cols < 2 || cols > MAX_TABLE_SIDE || lines.length === 0) plain = false;
  if (cols > 1 && lines[0]) lines[0].wasTable = true;
  for (const row of rows) while (row.length < cols) row.push({ text: "", level: 0, runs: [] });
  return { rows: plain ? rows : [], merged: [...merged.values()].filter((m) => m.r1 > m.r0 || m.c1 > m.c0), head: Math.min(head, rows.length - 1), lines };
}

/** What holds runs inside a paragraph: links, fields, content controls, and text added or moved here with tracked changes (what they delete stays out). */
const RUN_HOLDERS = new Set(["hyperlink", "smartTag", "ins", "moveTo", "fldSimple", "sdt", "sdtContent"]);

function paragraphOf(p: Element, parts?: DocxParts, styles = parts?.styles): PlacedParagraph & { breaks: { before: boolean; after: boolean } } {
  const pPr = W(p, "pPr")[0];
  const level = styles?.level(pPr) ?? 0, align = styles?.align(pPr);
  let text = "";
  const runs: PlacedParagraph["runs"] = [];
  const pictures: PlacedPicture[] = [];
  const breaks = { before: false, after: false };
  const addRuns = (parent: Element) => {
    for (const r of parent.children) {
      if (RUN_HOLDERS.has(r.localName)) { addRuns(r); continue; }
      if (r.localName !== "r") continue;
      const rPr = W(r, "rPr")[0];
      const start = text.length;
      for (const c of r.children) {
        if (c.localName === "footnoteReference") text += noteToken("^", parts?.notes.footnote.get(attr(c, "id") ?? "") ?? "");
        else if (c.localName === "endnoteReference") text += noteToken("*", parts?.notes.endnote.get(attr(c, "id") ?? "") ?? "");
        else if (parts && (c.localName === "drawing" || c.localName === "pict" || c.localName === "AlternateContent")) {
          const picture = c.localName === "pict" ? null : pictureOf(c, parts.pictures);
          if (picture) { text += PICTURE; pictures.push(picture); } else parts.missed();
        }
        else if (c.localName === "noBreakHyphen") text += "‑";
        else if (c.localName === "t") { text += c.textContent ?? ""; if (c.textContent) breaks.after = false; }
        // Between two words of a paragraph it is a space: only what stands before or after the text turns the page.
        else if (c.localName === "br" && attr(c, "type") === "page") { if (text.trim() === "") breaks.before = true; else { breaks.after = true; text += " "; } }
        else if (c.localName === "tab") text += "\t";
        else if (c.localName === "br" || c.localName === "cr") text += "\n";
      }
      const bold = styles?.run(rPr, "b") ?? false, italic = styles?.run(rPr, "i") ?? false;
      if ((bold || italic) && text.length > start) runs.push({ start, end: text.length, bold, italic });
    }
  };
  addRuns(p);
  return { breaks, text: text.replace(/\n/g, " "), level, runs, ...(align ? { align } : {}), ...(pictures.length > 0 ? { pictures } : {}) };
}

/**
 * The list item a paragraph of an RTF file is, from the mark the file writes beside it ("•", "3."). Its list tables
 * are not read: a mark that is not a plain number (a letter, 1.2) is kept as text.
 */
function rtfListItem(mark: string, level: number, list: string): PlacedListItem | undefined {
  const label = mark.trim();
  if (label === "") return undefined;
  const at = Math.min(LIST_LEVELS - 1, Math.max(0, level));
  if (!/[\p{L}\p{N}]/u.test(label) || label === "o") return { kind: "bullet", level: at, marker: label === "o" ? "◦" : /^[^\uE000-\uF8FF·]$/u.test(label) ? label : "•", format: "", number: 0, label, list };
  const m = /^([^\p{L}\p{N}#%]{0,2})(\d+)([^\p{L}\p{N}#%]{0,2})$/u.exec(label);
  return { kind: "number", level: at, marker: m ? `${m[1]}#${m[3]}` : "", format: "", number: m ? Number(m[2]) : 0, label, list };
}

/** A small RTF reader: paragraphs, headings (outline levels), lists, \b and \i toggles, \'xx and \uN escapes, \tab; groups for fonts, colours, headers and pictures are skipped. */
export function parseRtf(text: string): PlacedParagraph[] {
  if (!text.startsWith("{\\rtf")) throw new PlaceError("that is not an RTF file");
  const out: PlacedParagraph[] = [];
  let cur: PlacedParagraph = { text: "", level: 0, runs: [] };
  let bold = false, italic = false;
  // What \pard sets back: the outline level, and the list the paragraph is in.
  let level = 0, ls = "", depth = 0;
  let align: PlacedParagraph["align"];
  let newPage = false;
  // The mark written beside a list item, in a group of its own: kept out of the text.
  let marking = false, mark = "";
  // A note is a group where its reference is: its text goes into the marker, not into the paragraph.
  let noting: "" | "^" | "*" = "", note = "";
  const stack: { bold: boolean; italic: boolean; skip: boolean; level: number; ls: string; depth: number; marking: boolean; noting: "" | "^" | "*" }[] = [];
  let skip = false;
  let runStart = -1;
  const SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "listtable", "listoverridetable", "generator", "themedata"]);
  const closeRun = () => { if (runStart >= 0 && cur.text.length > runStart && (bold || italic)) cur.runs.push({ start: runStart, end: cur.text.length, bold, italic }); runStart = -1; };
  const put = (s: string) => { if (skip) return; if (noting) { note += s; return; } if (marking) { mark += s; return; } if (runStart < 0) runStart = cur.text.length; cur.text += s; };
  const endPara = () => {
    closeRun();
    cur.level = level;
    if (align) cur.align = align;
    if (newPage && cur.text.trim() !== "") { cur.newPage = true; newPage = false; }
    // A heading is bold by its style: the file says so again on its words.
    if (level > 0) cur.runs = cur.runs.map((r) => (r.start === 0 && r.end === cur.text.length ? { ...r, bold: false } : r)).filter((r) => r.bold || r.italic);
    const list = level === 0 && cur.text.trim() !== "" ? rtfListItem(mark, depth, ls) : undefined;
    if (list) cur.list = list;
    mark = "";
    out.push(cur); cur = { text: "", level: 0, runs: [] }; if (out.length > MAX_PARAGRAPHS) throw new PlaceError("the document has too many paragraphs"); };
  let skipUc = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "{") { closeRun(); stack.push({ bold, italic, skip, level, ls, depth, marking, noting }); if (text[i + 1] === "\\" && text[i + 2] === "*") skip = true; }
    else if (ch === "}") { closeRun(); const s = stack.pop(); if (s) {
      const ended = noting;
      ({ bold, italic, skip, level, ls, depth, marking, noting } = s);
      if (ended && !noting) { cur.text += noteToken(ended, note); note = ""; }
    } }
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
      if (word === "footnote") { skip = false; noting = "^"; note = ""; }
      else if (word === "ftnalt" && noting) noting = "*";
      else if (word === "par") { if (noting) put(" "); else if (!skip) endPara(); }
      else if (word === "line") put(" ");
      else if (word === "tab") put("\t");
      else if ((word === "page" || word === "pagebb") && !skip) { if (word === "page" && cur.text.trim() !== "") endPara(); newPage = true; }
      else if (word === "b" || word === "i") { closeRun(); if (word === "b") bold = arg !== 0; else italic = arg !== 0; }
      else if (word === "plain") { closeRun(); bold = italic = false; }
      else if (word === "pard") { level = 0; ls = ""; depth = 0; align = undefined; }
      else if (!skip && (word === "qc" || word === "qr" || word === "qj" || word === "ql")) align = word === "qc" ? "center" : word === "qr" ? "right" : word === "qj" ? "justify" : undefined;
      else if (word === "outlinelevel" && arg !== undefined) level = arg >= 0 && arg < 9 ? Math.min(3, arg + 1) : 0;
      else if (word === "ls") ls = String(arg ?? "");
      else if (word === "ilvl") depth = arg ?? 0;
      else if (word === "listtext" || word === "pntext") marking = true;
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

/**
 * The rows of a .csv or .tsv file, headers first. Excel still saves CSV in the old Windows encoding: what is not valid
 * UTF-8 is read as that, so its accents survive.
 */
export function parseDelimited(bytes: Uint8Array): string[][] {
  let text: string;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) text = new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  else try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = new TextDecoder("windows-1252").decode(bytes); }
  const { headers, rows } = parseTable(text);
  if (headers.length === 0) throw new PlaceError("the sheet is empty");
  return [headers, ...rows];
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
/** No line of a paragraph alone at the foot or the head of a page, which is how Word sets its own text unless told otherwise. */
const NO_LONE_LINES = { keepFirstLines: 2, keepLastLines: 2 };
export const PLACED_STYLES = { body: "placed-body", h: (n: number) => `placed-h${n}`, bold: "placed-bold", italic: "placed-italic", boldItalic: "placed-bold-italic" };

const ALIGN_NAMES = { left: "left aligned", center: "centered", right: "right aligned", justify: "justified" };
type Align = keyof typeof ALIGN_NAMES;

/** The alignment most of `paragraphs` have, weighed by their length. */
function usualAlign(paragraphs: readonly PlacedParagraph[], among: readonly Align[]): Align {
  const size = (a: Align) => paragraphs.reduce((n, p) => ((p.align ?? "left") === a ? n + p.text.length : n), 0);
  return among.reduce((best, a) => (size(a) > size(best) ? a : best), "left" as Align);
}

/**
 * `alignOf`: how most text, and most headings of each level, stand in the file. The styles are born that way; a
 * paragraph that stands otherwise ("* * *" between two scenes) gets a style based on the text's.
 */
function styleDefs(alignOf: (level: number) => Align): TextStyleDefLite[] {
  return [
    { id: PLACED_STYLES.body, name: "Body (placed)", style: { ...BODY, align: alignOf(0) }, spaceAfter: 6, ...NO_LONE_LINES },
    ...[1, 2, 3].map((n) => ({ id: PLACED_STYLES.h(n), name: `Heading ${n} (placed)`, style: { ...BODY, align: alignOf(n), fontSize: [22, 18, 15][n - 1]!, fontWeight: "700" }, spaceBefore: 10, spaceAfter: 6, outlineLevel: n, keepWithNext: true })),
    // A character style says ONLY what it changes (empty and zero fields are the paragraph's own): given the body's
    // size too, a bold word in a heading shrank to body size, and in a reflowable EPUB -- where sizes are relative
    // -- every bold or italic word came out at three quarters of the text around it.
    { id: PLACED_STYLES.bold, name: "Bold (placed)", kind: "character" as const, style: { ...INHERIT, fontWeight: "700" } },
    { id: PLACED_STYLES.italic, name: "Italic (placed)", kind: "character" as const, style: { ...INHERIT, italic: true } },
    { id: PLACED_STYLES.boldItalic, name: "Bold italic (placed)", kind: "character" as const, style: { ...INHERIT, fontWeight: "700", italic: true } },
  ];
}

const LIST_STEP = 18;
const code = (s: string) => [...s].map((c) => c.codePointAt(0)!.toString(16)).join("-");

/** The style a list item is given, and the text to write before it when a list style would not show the number the file shows. */
function listStyles(paragraphs: readonly PlacedParagraph[]): { of: (p: PlacedParagraph) => { styleId: string; prefix: string } | null; defs: TextStyleDefLite[] } {
  const nativeId = (l: PlacedListItem) => `placed-${l.kind}-${l.level + 1}-${l.format || "1"}-${code(l.marker)}`;
  // A list style counts the paragraphs one after the other. A Word list may go on after a nested item or a plain
  // paragraph, start from 5, or say 1.2: those numbers are written in the text, right rather than automatic.
  const written = new Set<string>();
  let counter = 0, counting = "";
  for (const { list: l } of paragraphs) {
    const id = l?.kind === "number" ? nativeId(l) : "";
    counter = id !== "" && id === counting ? counter + 1 : 1;
    counting = id;
    if (l?.kind === "number" && (l.marker === "" || l.number !== counter)) written.add(l.list);
  }
  const defs = new Map<string, TextStyleDefLite>();
  const of = (p: PlacedParagraph) => {
    const l = p.list;
    if (!l) return null;
    const asText = l.kind === "number" && written.has(l.list);
    const styleId = asText ? `placed-item-${l.level + 1}` : nativeId(l);
    const depth = l.level > 0 ? ` ${l.level + 1}` : "";
    const base = { id: styleId, style: BODY, spaceAfter: 3, ...NO_LONE_LINES };
    if (!defs.has(styleId)) {
      defs.set(styleId, asText ? { ...base, name: `List item${depth} (placed)`, ...(l.level > 0 ? { indentLeft: LIST_STEP * l.level } : {}) }
        : { ...base, name: `${l.kind === "bullet" ? "Bulleted" : "Numbered"} list ${l.marker.replace("#", l.format || "1")}${depth} (placed)`, listKind: l.kind, listMarker: l.marker, listIndent: LIST_STEP, ...(l.format ? { listNumberStyle: l.format } : {}), ...(l.level > 0 ? { indentLeft: LIST_STEP * l.level } : {}) });
    }
    return { styleId, prefix: asText ? `${l.label} ` : "" };
  };
  for (const p of paragraphs) of(p);
  return { of, defs: [...defs.values()] };
}

export interface PlacedText { ops: Op[]; nodeId: string; paragraphs: number; estimatedHeight: number; /** Tables that came in as lines of text. */ tablesAsLines: number; }

/** One text frame with the paragraphs, sized to an estimated height (a long text may overflow: thread more frames). */
export function placeTextOps(scene: SceneState, read: readonly PlacedParagraph[], parentId: string, x: number, y: number, width: number, maxPicture = width * 1.5, whole = read): PlacedText | string {
  if (read.length === 0) return "there is no text to place";
  if (!(width >= 20) || !Number.isFinite(x) || !Number.isFinite(y)) return "width must be at least 20 and x, y numbers";
  const font = scene.textStyles[PLACED_STYLES.body]?.style.fontFamily ?? bookFont(scene);
  const { paragraphs, tables, below } = placedTables(scene, read, parentId, x, y, width, maxPicture, font);
  let content = "";
  const styles: string[] = [];
  const runs: { start: number; end: number; styleId: string }[] = [];
  const lists = listStyles(paragraphs);
  // Of the `whole` file, of which this may be one chapter: the first is often a title page, all centred.
  const plain = whole.filter((p) => p.level === 0 && !p.list && !p.table && p.text.trim() !== "");
  const usual = [usualAlign(plain, ["left", "justify"]), ...[1, 2, 3].map((n) => usualAlign(whole.filter((p) => p.level === n), ["left", "center", "right", "justify"]))];
  const aligned = new Map<string, TextStyleDefLite>();
  const bodyStyle = (p: PlacedParagraph) => {
    const align = p.align ?? "left";
    if (align === usual[0] || p.text.trim() === "" || below.has(p)) return PLACED_STYLES.body;
    const id = `${PLACED_STYLES.body}-${align}`;
    const name = `Body, ${ALIGN_NAMES[align]} (placed)`;
    // "Left" is what a style that says nothing has: it cannot take a justified base back, so it is a body of its own.
    const body = scene.textStyles[PLACED_STYLES.body] ?? styleDefs((n) => usual[n]!)[0]!;
    aligned.set(id, align === "left" ? { ...body, id, name, style: { ...body.style, align } } : { id, name, basedOn: PLACED_STYLES.body, style: { ...INHERIT, align } });
    return id;
  };
  const base = { ...BODY, fontFamily: font };
  const pictures: PlacedPicture[] = [];
  paragraphs.forEach((p, i) => {
    const at = content.length;
    const item = lists.of(p);
    // Each picture becomes the marker of an object anchored in the text (store/anchored.ts), or nothing when it was not uploaded.
    const marks: { at: number; text: string }[] = [];
    let which = 0;
    const text = p.text.replace(new RegExp(PICTURE, "g"), (_, at: number) => {
      const picture = p.pictures?.[which++];
      const mark = picture?.node ? `[@${picture.node.id.slice(0, 8)}]` : "";
      if (picture?.node) pictures.push(picture);
      marks.push({ at, text: mark });
      return mark;
    });
    // A place in the paragraph as it was read, in the text with its markers.
    const moved = (pos: number) => marks.reduce((n, m) => (m.at < pos ? n + m.text.length - 1 : n), pos);
    content += (i > 0 ? "\n" : "") + (item?.prefix ?? "") + (below.has(p) ? `[@${below.get(p)!.id.slice(0, 8)}]` : text);
    const from = (i > 0 ? at + 1 : at) + (item?.prefix.length ?? 0);
    styles.push(p.level > 0 ? PLACED_STYLES.h(p.level) : item ? item.styleId : bodyStyle(p));
    for (const r of p.runs) if (moved(r.end) > moved(r.start)) runs.push({ start: from + moved(r.start), end: from + moved(r.end), styleId: r.bold && r.italic ? PLACED_STYLES.boldItalic : r.bold ? PLACED_STYLES.bold : PLACED_STYLES.italic });
  });
  const perLine = Math.max(8, Math.floor(width / (BODY.fontSize * 0.5)));
  const lines = paragraphs.reduce((n, p) => n + Math.max(1, Math.ceil(p.text.length / perLine)), 0);
  // A picture is no wider than the text, and no taller than leaves it a page (of the text's width, half as tall again).
  const boxes = pictures.map((q) => { const k = Math.min(1, width / q.width, maxPicture / q.height); return { q, width: q.width * k, height: q.height * k }; });
  const height = Math.max(40, lines * BODY.fontSize * BODY.lineHeight + paragraphs.length * 8 + boxes.reduce((n, b) => n + b.height, 0) + [...below.values()].reduce((n, t) => n + t.height, 0));
  // The tables go over the text too, though they are made first.
  const top = childrenOf(scene, parentId).at(-1)?.orderKey ?? null;
  const above = tables.length > 0 ? childrenOf(tables.reduce(applyOp, scene), parentId).filter((n) => top === null || n.orderKey > top) : [];
  // It goes by its first words, as a text typed by hand does: every file placed was called the same.
  const said = paragraphs.filter((p) => !below.has(p)).map((p) => p.text.replace(new RegExp(PICTURE, "g"), "").replace(/\[[\^@*][^\]\n]*\]/g, "").replace(/\s+/g, " ").trim().slice(0, 40)).find((line) => line !== "");
  const node: NodeLite = {
    id: uuid(), parentId, orderKey: orderKeyBetween(top, above[0]?.orderKey ?? null), name: said ?? "Text", visible: true, opacity: 1, x, y, width, height, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    text: { content: "", style: base },
  };
  // Before the text that names them, so that it is laid out with their boxes from the start.
  const key = (() => { let last = above.at(-1)?.orderKey ?? node.orderKey; return () => (last = orderKeyBetween(last, null)); })();
  const images = boxes.map(({ q, ...box }) => makeCreateNodeOp(toPbNode({
    ...node, id: q.node!.id, orderKey: key(), name: q.alt || q.name, ...box, fills: [], kind: "image", text: undefined,
    image: { assetHash: q.node!.assetHash, originalName: q.name }, ...(q.alt ? { meta: { alt: q.alt } } : {}),
  })));
  // A style already there stays as somebody made it: a second chapter put the first back in the font it came in with.
  // The others are born in the font of what is written already: a chapter in the default one stood out in its own book.
  const styleOps = [...styleDefs((n) => usual[n]!), ...aligned.values(), ...lists.defs].filter((d) => !scene.textStyles[d.id])
    .map((d) => makeSetTextStyleDefOp(d.kind === "character" || d.basedOn ? d : { ...d, style: { ...d.style, fontFamily: font } }));
  const ops: Op[] = [...styleOps, ...tables, ...images, makeCreateNodeOp(toPbNode(node)), makeSetTextOp(node.id, content, base, { paragraphStyles: styles, runs })];
  return { ops, nodeId: node.id, paragraphs: paragraphs.length, estimatedHeight: height, tablesAsLines: paragraphs.filter((p) => p.wasTable).length };
}

/** The cells one file may bring as tables: past them the rows are lines of text (a gesture sends so many changes at most). */
const MAX_PLACED_CELLS = 6000;

/**
 * The tables among `read`, made and each given a paragraph of its own to be anchored in (`below`). One taller than
 * `tallest` is cut between rows, with its header again: an object in a line does not break over two pages.
 */
function placedTables(scene: SceneState, read: readonly PlacedParagraph[], parentId: string, x: number, y: number, width: number, tallest: number, font: string) {
  const tables: Op[] = [], paragraphs: PlacedParagraph[] = [];
  const below = new Map<PlacedParagraph, { id: string; height: number }>();
  let cur = scene, cells = 0;
  for (const p of read) {
    if (!p.table) { paragraphs.push(p); continue; }
    const { rows, merged, head, lines } = p.table;
    const values = rows.map((row) => row.map((c) => c.text));
    cells += rows.length * (rows[0]?.length ?? 0);
    const look = { size: BODY.fontSize, head, font };
    const make = (from: SceneState, which: readonly number[], first: number) => placeTableOps(from, which.map((r) => values[r]!), parentId, x, y, width, values, { ...look, head: first });
    // Measured in slices (a table has 100 rows at most), each row with the columns of the whole.
    const heights: number[] = [];
    let ok = cells <= MAX_PLACED_CELLS;
    for (let r = 0; ok && r < rows.length; r += MAX_TABLE_SIDE) {
      const slice = make(scene, rows.map((_, i) => i).slice(r, r + MAX_TABLE_SIDE), r === 0 ? head : 0);
      if (typeof slice === "string") ok = false;
      else heights.push(...readTable(slice.ops.reduce(applyOp, scene), slice.tableId)!.rows);
    }
    if (!ok) { paragraphs.push(...lines); continue; }
    const header = Array.from({ length: head }, (_, r) => r), headTall = header.reduce((n, r) => n + heights[r]!, 0);
    // Rows a merged cell joins stay together, unless they alone are too tall.
    const joined = (r: number) => merged.some((m) => m.r0 < r && m.r1 >= r);
    const chunks: number[][] = [[...header]];
    let used = headTall;
    for (let r = head; r < rows.length; r++) {
      let block = heights[r]!;
      if (!joined(r)) for (let k = r + 1; k < rows.length && joined(k); k++) block += heights[k]!;
      const full = used + (joined(r) ? heights[r]! : block) > tallest || chunks.at(-1)!.length >= MAX_TABLE_SIDE;
      if (full && chunks.at(-1)!.length > head) { chunks.push([...header]); used = headTall; }
      chunks.at(-1)!.push(r);
      used += heights[r]!;
    }
    for (const chunk of chunks) {
      const made = make(cur, chunk, head);
      if (typeof made === "string") continue;
      const styled: Op[] = [];
      cur = made.ops.reduce(applyOp, cur);
      const apply = (ops: Op[]) => { styled.push(...ops); cur = ops.reduce(applyOp, cur); };
      const at = readTable(cur, made.tableId)!.cells;
      // Bold and italic; the header is bold already.
      chunk.forEach((r, i) => rows[r]!.forEach((c, k) => {
        const cell = at.get(`${i},${k}`)?.text;
        const runs = c.runs.map((q) => ({ start: q.start, end: q.end, styleId: q.bold && q.italic ? PLACED_STYLES.boldItalic : q.bold ? PLACED_STYLES.bold : PLACED_STYLES.italic }));
        if (cell && runs.length > 0) apply([makeSetTextOp(cell.id, c.text, cell.text!.style, { paragraphStyles: [], runs })]);
      }));
      for (const m of merged) {
        const here = chunk.flatMap((r, i) => (r >= m.r0 && r <= m.r1 ? [i] : []));
        if (here.length > 0) apply(mergeCellsOps(cur, { tableId: made.tableId, r0: here[0]!, c0: m.c0, r1: here.at(-1)!, c1: m.c1 }));
      }
      tables.push(...made.ops, ...styled);
      const line: PlacedParagraph = { text: "", level: 0, runs: [] };
      below.set(line, { id: made.tableId, height: chunk.reduce((n, r) => n + heights[r]!, 0) });
      paragraphs.push(line);
    }
  }
  return { paragraphs, tables, below };
}

/** The most pages one placed file may add: past this the last frame keeps the rest and preflight says so. */
export const MAX_FLOW_PAGES = 400;

/**
 * A placed text on a page that has a sheet, made to FILL THE TEXT AREA AND RUN ON: the frame takes the height of
 * the page's text area, and while text is left over a new page with the same setup is added after it, with a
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
 * The ops of a page set up as `like`, right after the page `after`: at the end of the book when that is the last one.
 * A text already running across that point is not cut in two: the page comes after the last one it reaches.
 */
function pageAfterOps(scene: SceneState, after: string, like: PageLite): { id: string; ops: Op[] } {
  const id = uuid();
  let at = scene.pages.findIndex((p) => p.id === after);
  if (scene.pages.slice(at + 1).some((p) => !p.isMaster)) {
    const place = new Map(scene.pages.map((p, i) => [p.id, i]));
    const spans = chainsOf(scene).map((c) => c.map((f) => place.get(f.parentId) ?? -1).filter((i) => i >= 0)).filter((c) => c.length > 1).map((c) => ({ from: Math.min(...c), to: Math.max(...c) }));
    for (let across; (across = spans.find((c) => c.from <= at && c.to > at)); ) at = across.to;
  }
  const make = makeCreatePageWithMasterOp(id, `Page ${scene.pages.filter((p) => !p.isMaster).length + 1}`, { ...setupOf(like), masterId: like.isMaster ? undefined : like.masterId, leftMasterId: like.isMaster ? undefined : like.leftMasterId });
  return { id, ops: scene.pages.slice(at + 1).some((p) => !p.isMaster) ? [make, makeMovePageOp(id, at + 1)] : [make] };
}

/**
 * The pages after those added in the middle of a book may have changed side. A text that sat on its page's text area
 * goes to where that is now: the inside margin of a right-hand page is on the left, of a left-hand one on the right.
 */
function reseatOps(before: SceneState, after: SceneState): Op[] {
  return before.pages.flatMap((page) => {
    if (page.isMaster || (page.width ?? 0) <= 0) return [];
    const was = pageTextArea(page, isLeftPage(before, page)), is = pageTextArea(page, isLeftPage(after, page));
    return childrenOf(before, page.id).filter((n) => n.kind === "text" && !n.fromMaster && Math.abs(n.x - was.x) < 0.01 && Math.abs(n.width - was.width) < 0.01 && after.nodes.get(n.id)?.x !== is.x)
      .map((n) => makeSetPropsOp(n.id, { x: is.x }, ["x"]));
  });
}

/**
 * In a book, where a chapter placed from page `id` begins when that page is not for it: a cover, which has no margins
 * nor master while the pages inside do, or a page already written on. A new page like `like`, after `after`; null: there.
 */
function freshStart(scene: SceneState, id: string): { like: PageLite; after: string } | null {
  const page = scene.pages.find((p) => p.id === id);
  if (!page || page.isMaster || verticalOf(scene) !== "publishing") return null;
  const dressed = (p: PageLite) => !!(p.masterId || p.leftMasterId || p.marginTop || p.marginRight || p.marginBottom || p.marginLeft);
  const inside = dressed(page) ? undefined : scene.pages.filter((p) => !p.isMaster && dressed(p) && p.width === page.width && p.height === page.height).at(-1);
  if (inside) return { like: inside, after: inside.id };
  const a = pageTextArea(page, isLeftPage(scene, page));
  const taken = childrenOf(scene, id).some((n) => n.visible && !n.fromMaster && !(n.kind === "text" && !n.text?.content.trim() && !isThreaded(scene, n.id))
    && n.x < a.x + a.width && n.x + n.width > a.x && n.y < a.y + a.height && n.y + n.height > a.y);
  return taken ? { like: page, after: id } : null;
}

/** Past so many the breaks are not chapters: the file is placed as one text. */
const MAX_CHAPTERS = 120;

/**
 * A FILE THAT TURNS THE PAGE ITSELF, before each chapter: every part is a text of its own, begun on a new page and run
 * on over as many as it needs. As one text a chapter began wherever the one before it ended.
 */
export function placeChaptersOps(scene: SceneState, read: readonly PlacedParagraph[], pageId: string, area: { x: number; y: number; width: number; height: number }): (PlacedText & { pages: number; chapters: number }) | string {
  const page = scene.pages.find((p) => p.id === pageId);
  const parts: PlacedParagraph[][] = [[]];
  const blank = (p: PlacedParagraph) => p.text.trim() === "" && !p.table;
  for (const p of read) {
    const part = parts.at(-1)!;
    if (p.newPage && part.some((q) => !blank(q))) {
      while (blank(part.at(-1)!)) part.pop();
      parts.push([p]);
    } else part.push(p);
  }
  const start = freshStart(scene, pageId);
  const chapters = page && parts.length <= MAX_CHAPTERS ? parts : [[...read]];
  let s = scene, first: PlacedText | null = null, pages = 0, tablesAsLines = 0, last = start?.after ?? pageId;
  const ops: Op[] = [];
  const add = (more: readonly Op[]) => { ops.push(...more); s = more.reduce(applyOp, s); };
  for (const [i, part] of chapters.entries()) {
    let target = pageId, at = area;
    if (i > 0 || start) {
      const fresh = pageAfterOps(s, last, start?.like ?? page!);
      target = fresh.id;
      add(fresh.ops);
      const made = s.pages.find((p) => p.id === target)!;
      at = pageTextArea(made, isLeftPage(s, made));
      pages++;
    }
    const placed = placeTextOps(s, part, target, at.x, at.y, at.width, at.height > 0 ? at.height * 0.9 : undefined, read);
    if (typeof placed === "string") return placed;
    const flow = flowAcrossPagesOps(s, placed, target);
    add([...placed.ops, ...flow.ops]);
    pages += flow.pages;
    last = s.nodes.get(chainFrom(s, s.nodes.get(placed.nodeId)!).at(-1)!.id)!.parentId;
    tablesAsLines += placed.tablesAsLines;
    first ??= placed;
  }
  if (chapters.length > 1 || start) ops.push(...reseatOps(scene, s));
  return { ...first!, ops, paragraphs: read.length, tablesAsLines, pages, chapters: chapters.length };
}

/**
 * The text left over after frame `fromId` (the last of its story, on a page that has a sheet) given PAGES TO RUN ON:
 * while text is left over a page with that page's setup is added after it, with a frame on its text area that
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
    const frame = uuid();
    const { id: newPage, ops } = pageAfterOps(s, s.nodes.get(prev)!.parentId, page);
    const turned = ops.length;
    s = ops.reduce(applyOp, s);
    const made = s.pages.find((p) => p.id === newPage)!;
    const area = pageTextArea(made, isLeftPage(s, made));
    const node: NodeLite = { ...from, id: frame, parentId: newPage, orderKey: orderKeyBetween(null, null), meta: undefined, x: area.x, y: area.y, width: area.width, height: area.height, text: { content: "", style: from.text!.style } };
    ops.push(makeCreateNodeOp(toPbNode(node)), makeSetPropsOp(prev, { meta: withMeta(s.nodes.get(prev)!, META_NEXT, frame) }, ["meta"]));
    s = ops.slice(turned).reduce(applyOp, s);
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
  const ops = groups.flatMap((g) => g.ops);
  return { ops: ops.some((op) => op.kind.case === "movePage") ? [...ops, ...reseatOps(scene, ops.reduce(applyOp, scene))] : ops, pages: groups.length };
}

/** The smallest text a table is given to keep its words whole. */
const SMALLEST_TABLE_TEXT = 9;
/** The width a column asks for: its longest word, `ems` long, at this size. */
const askedWidth = (ems: number, size: number, pad: number) => Math.min(220, Math.max(36, Math.ceil(ems * size) + pad));

/**
 * A table with the rows of a sheet (the first row is the header). `fit`: the width it may take (a page's text
 * area) -- the columns share it when the usual 110 each would not fit: a sheet of 8 columns ran off the sheet.
 * `look`: the font and the size of the text, and how many rows are the header.
 */
export function placeTableOps(scene: SceneState, rows: readonly (readonly string[])[], parentId: string, x: number, y: number, fit?: number, sizeBy: readonly (readonly string[])[] = rows, look: { size?: number; head?: number; font?: string } = {}): { ops: Op[]; tableId: string; rows: number; columns: number } | string {
  const cols = Math.max(...sizeBy.map((r) => r.length), ...rows.map((r) => r.length));
  if (rows.length === 0 || cols === 0) return "the sheet is empty";
  const colWidth = fit && fit > 0 ? Math.min(110, Math.max(36, Math.floor(fit / cols))) : 110;
  const made = createTableOps(scene, parentId, x, y, rows.length, cols, colWidth, 28, look.head ?? 1);
  if (!made) return "the sheet is too large for a table (at most 100 rows and 100 columns)";
  let cur = scene;
  for (const op of made.ops) cur = applyOp(cur, op);
  const tableId = made.selection[0]!;
  const t = readTable(cur, tableId)!;
  const first = t.cells.get("0,0")?.text;
  const pad = first ? Math.max(0, colWidth - first.width) : 0;
  // The longest word of each column, in ems (a short value whole). `sizeBy`: the whole sheet, when this table is one
  // part of it -- every part gets the same columns.
  const words = Array.from({ length: cols }, (_, c) => Math.max(1, ...sizeBy.map((row) => {
    const value = row[c] ?? "";
    return value.length <= 12 ? lettersWidth(value) : Math.max(...value.split(/\s+/).map(lettersWidth));
  })));
  const usual = first?.text?.style.fontSize || 12;
  // SMALLER LETTERS BEFORE BROKEN WORDS. Five columns at the usual 14 on a book page gave "Prodott-o": the text is as
  // large as lets every column hold its longest word, down to a size that is still read.
  let size = look.size ?? usual;
  if (!look.size && fit && fit > 0) while (size > SMALLEST_TABLE_TEXT && words.reduce((sum, w) => sum + askedWidth(w, size, pad), 0) > fit) size = Math.max(SMALLEST_TABLE_TEXT, size - 0.5);
  const resized = look.size !== undefined || size !== usual;
  const ops = [...made.ops];
  // A resized table is resized whole, its empty cells too: what is typed there later is like the rest.
  for (let r = 0; r < rows.length; r++) for (let c = 0; c < cols; c++) {
    const cell = t.cells.get(`${r},${c}`)?.text, value = rows[r]![c] ?? "";
    if (cell && (value !== "" || resized)) ops.push(makeSetTextOp(cell.id, value, resized ? { ...cell.text!.style, fontSize: size, ...(look.font ? { fontFamily: look.font } : {}) } : cell.text!.style));
  }
  // ROWS AS TALL AS THEIR TEXT. A value longer than its cell wraps, and the row kept its 28: the second line was
  // cut off (a date in a narrow column, any sentence). Each row grows to the lines its fullest cell needs, by an
  // estimate of the width of the letters -- generous, so that the text is not clipped.
  cur = ops.slice(made.ops.length).reduce(applyOp, cur);
  // COLUMNS AS WIDE AS THEIR WORDS, on a page. Equal shares gave "Title" the room "Published" lacked, which then
  // broke inside the word ("Publis-hed"). Each column asks for its longest word (a short value whole), and the
  // widest give way first when the sheet cannot fit anyway.
  if (fit && fit > 0) {
    const ask = words.map((w) => askedWidth(w, size, pad));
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
    let widths = ask.map((w) => Math.min(w, cap));
    // Room left over goes to the columns whose longest value would wrap: a title broke over five lines beside
    // a third of the page left empty.
    if (total < fit) {
      const more = widths.map((w, c) => Math.max(0, Math.ceil(Math.max(...sizeBy.map((row) => lettersWidth(row[c] ?? ""))) * size) + pad - w));
      const wanted = more.reduce((a, b) => a + b, 0);
      const share = wanted > 0 ? Math.min(1, (fit - total) / wanted) : 0;
      widths = widths.map((w, c) => w + Math.floor(more[c]! * share));
    }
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
      need = Math.max(need, cellTextNeed(cell, value));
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
