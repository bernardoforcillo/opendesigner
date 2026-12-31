import { languageTag } from "@/store/documentLanguage";
import { linkAround } from "@/store/webLink";
import { fontDataUri, fontFaceCss, fontFile, type WebFont } from "@/export/webFonts";
import { readTable, spanOf, tableIdOf } from "@/tools/tableOps";
import type { NodeLite, NumberStyle, SceneState, TextStyleLite } from "@/store/types";
import { flattenStyle, paragraphStyleIdOf, type FlatStyle } from "@/store/richText";
import { resolveScene } from "@/store/variables";
import { META_CONTENTS, contentsTargets, contentsTitle } from "@/tools/contents";
import { worldTransformOf } from "@/canvas/transform";
import { anchorTarget, destinationsOf, isShown, isTextShown, textNodesInReadingOrder, tokensOf, visibleText } from "@/store/textTokens";
import { formatPageNumber, pageNumbers } from "@/store/pageNumbers";
import { zipStore, type ZipEntry } from "@/export/zip";
import { bookParts, accessibilityMeta, opfMetadata, xmlEscape, type EpubMeta, fontItems } from "@/export/epub";

// EPUB 3, REFLOWABLE: the document's stories in reading order as real text -- headings, paragraphs,
// character styling, footnotes as notes, images -- with the paragraph and character styles turned into
// CSS and the headings into the navigation. Page geometry is deliberately NOT kept (that is the
// fixed-layout EPUB's job): a reader sets the text in its own page size and font size.
//
// Reading order is the order of the pages, then top-to-bottom, left-to-right on a page; threaded frames
// count as one story (its first frame); a level-1 heading starts a new chapter file.
// The contents, the index and the references written by the editor become links; their page numbers go.
// What does not carry over: text on a path, wrapped-text
// geometry, tabs and leaders, drop caps, OpenType features.

const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s);

/** The document has no text and no image: not a failure of the export, there is nothing to put in it yet. */
export class NothingToFlowError extends Error {
  constructor() { super("nothing to export: no text or images to flow"); this.name = "NothingToFlowError"; }
}

export interface ReflowImage { bytes: Uint8Array; mime: string }

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };

/**
 * `sizeBase`: the size that is 1em where this rule applies -- the document's body size for a paragraph, the
 * paragraph's size for a span inside it. Margins and indents are in the element's OWN em (CSS resolves them
 * against the element's font size, not its parent's).
 */
function cssOf(s: TextStyleLite, f?: FlatStyle, sizeBase = 16): string {
  const d: string[] = [];
  const em = (px: number, base: number) => `${Math.round((px / base) * 1000) / 1000}em`;
  const own = s.fontSize || sizeBase;
  if (s.fontFamily) d.push(`font-family:${s.fontFamily.replace(/"/g, "'")}`);
  if (s.fontSize && s.fontSize !== sizeBase) d.push(`font-size:${em(s.fontSize, sizeBase)}`);
  if (s.fontWeight) d.push(`font-weight:${s.fontWeight}`);
  if (s.italic) d.push("font-style:italic");
  if (s.underline || s.strikethrough) d.push(`text-decoration:${[s.underline ? "underline" : "", s.strikethrough ? "line-through" : ""].filter(Boolean).join(" ")}`);
  if (s.letterSpacing) d.push(`letter-spacing:${s.letterSpacing}px`);
  if (s.smallCaps) d.push("font-variant:small-caps");
  if (s.color) d.push(`color:rgb(${Math.round(s.color.r * 255)},${Math.round(s.color.g * 255)},${Math.round(s.color.b * 255)})`);
  if (f) {
    if (s.lineHeight) d.push(`line-height:${Math.round(s.lineHeight * 1000) / 1000}`);
    if (s.align) d.push(`text-align:${s.align}`);
    if (f.spaceBefore) d.push(`margin-top:${em(f.spaceBefore, own)}`);
    if (f.spaceAfter) d.push(`margin-bottom:${em(f.spaceAfter, own)}`);
    if (f.indentFirst) d.push(`text-indent:${em(f.indentFirst, own)}`);
    if (f.indentLeft) d.push(`margin-left:${em(f.indentLeft, own)}`);
    if (f.hyphenate) d.push("hyphens:auto");
  }
  return d.join(";");
}

export interface Block { kind: "p"; level: number; cls: string; html: string; text: string; hid?: string; /** An item of a list: the items one after the other are written as one. */ list?: "ul" | "ol" }
export interface Fig { kind: "img"; src: string; alt: string; described: boolean; link: string | null }
/** A table as a table: rows of cells (`text` escaped), the first `head` rows its header. */
export interface Tbl { kind: "table"; head: number; rows: { text: string; rowSpan: number; colSpan: number }[][] }
export interface Chapter { title: string; blocks: (Block | Fig | Tbl)[]; headings: { level: number; text: string; id: string }[] }

/** The document's stories as chapters of blocks, footnotes and CSS: what the reflowable EPUB and HTML are both written from. */
export interface Reflow {
  chapters: Chapter[];
  notes: { id: string; num: number; text: string }[][];
  css: string[];
  assetFiles: Map<string, { href: string; mime: string }>;
  /** Where a link to `GOTO + name` leads: the chapter and the id in it. A name not here was never written. */
  targets: Map<string, { chapter: number; id: string }>;
  /** Of each image, also those in the middle of a line, whether it has a description. */
  described: boolean[];
}

// A link inside the book, written before the chapter it leads to is known: each writer turns it into its own address.
const GOTO = "opendesigner-goto:";
const goTo = (name: string, html: string) => `<a href="${GOTO}${xmlEscape(name)}">${html}</a>`;
/** The links inside the book as `addressOf` tells them; the words alone where a link leads nowhere. */
const settleLinks = (html: string, targets: Reflow["targets"], addressOf: (t: { chapter: number; id: string }) => string) =>
  !html.includes(GOTO) ? html : html.replace(/<a href="opendesigner-goto:([^"]*)">([\s\S]*?)<\/a>/g, (_, name: string, inner: string) => {
    const t = targets.get(name);
    return t ? `<a href="${addressOf(t)}">${inner}</a>` : inner;
  });

/** `html` as a link, around the links already in it (a footnote's number, a picture's own): one cannot hold another. */
const linked = (html: string, link: string | null) =>
  link === null ? html : html.split(/(<a [\s\S]*?<\/a>)/).map((s) => (s.trim() === "" || s.startsWith("<a ") ? s : `<a href="${xmlEscape(link)}">${s}</a>`)).join("");

const figHtml = (b: Fig, src: string) => linked(`<img src="${src}" alt="${xmlEscape(b.alt)}"${b.alt === "" ? ' role="presentation"' : ""}/>`, b.link);

/**
 * The blocks of a chapter as markup. The items of a list are in a list, so that a screen reader says how many there
 * are and goes from one to the next; the mark or number stays text, as the document has it ("a)", "1.2").
 */
function blocksHtml(blocks: readonly (Block | Fig | Tbl)[], srcOf: (href: string) => string, inner: (html: string) => string): string {
  const out: string[] = [];
  let open: "ul" | "ol" | null = null;
  const into = (list: "ul" | "ol" | null) => {
    if (list === open) return;
    if (open) out.push(`</${open}>`);
    if (list) out.push(`<${list} class="list">`);
    open = list;
  };
  for (const b of blocks) {
    const list = b.kind === "p" && b.level === 0 ? b.list ?? null : null;
    into(list);
    if (b.kind === "table") out.push(tableHtml(b));
    else if (b.kind === "img") out.push(`<figure>${figHtml(b, srcOf(b.src))}</figure>`);
    else {
      const tag = list ? "li" : b.level > 0 ? `h${Math.min(b.level, 6)}` : "p";
      out.push(`<${tag}${b.cls ? ` class="${b.cls}"` : ""}${b.hid ? ` id="${b.hid}"` : ""}>${inner(b.html)}</${tag}>`);
    }
  }
  into(null);
  return out.join("\n");
}

// Header cells say they head a COLUMN: a screen reader then reads "Price: 12.50" on each cell below, not the bare figure.
function tableHtml(t: Tbl): string {
  const row = (cells: Tbl["rows"][number], tag: "th" | "td") => `<tr>${cells.map((c) => `<${tag}${tag === "th" ? ' scope="col"' : ""}${c.rowSpan > 1 ? ` rowspan="${c.rowSpan}"` : ""}${c.colSpan > 1 ? ` colspan="${c.colSpan}"` : ""}>${c.text}</${tag}>`).join("")}</tr>`;
  const head = t.rows.slice(0, t.head).map((r) => row(r, "th")).join("\n");
  const body = t.rows.slice(t.head).map((r) => row(r, "td")).join("\n");
  return `<table>${head ? `\n<thead>\n${head}\n</thead>` : ""}\n<tbody>\n${body}\n</tbody>\n</table>`;
}

/**
 * `relative`: sizes are told against the document's BODY size -- the size most of its running text is set in --
 * which becomes 1em: the reader's own choice of size. A book set in 12 px used to be written as 0.75em, three
 * quarters of what its reader had asked for. Without it (HTML) 1em is 16 px and the sizes are the document's.
 */
export function collectReflow(scene: SceneState, images: ReadonlyMap<string, ReflowImage>, relative = false): Reflow {
  const classOf = new Map<string, string>(); // style id -> css class
  const css: string[] = ["body{font-family:serif;line-height:1.35}img{max-width:100%;height:auto}figure{margin:1em 0;text-align:center}aside.note{font-size:.85em}table{border-collapse:collapse;margin:1em 0}td,th{border:1px solid;padding:.2em .5em;text-align:left;vertical-align:top}.list{list-style:none;margin:0;padding:0}"];
  const cls = (prefix: string, id: string, rule: string) => {
    const key = prefix + id;
    let c = classOf.get(key);
    if (!c) { c = `${prefix}${[...classOf.keys()].filter((k) => k[0] === prefix).length + 1}`; classOf.set(key, c); if (rule) css.push(`.${c}{${rule}}`); }
    return c;
  };

  const pageIndex = new Map(scene.pages.filter((p) => !p.isMaster).map((p, i) => [p.id, i] as const));
  const pageOf = (n: NodeLite): number => {
    for (let c: NodeLite | undefined = n, g = 0; c && g < 64; c = scene.nodes.get(c.parentId), g++) if (pageIndex.has(c.parentId)) return pageIndex.get(c.parentId)!;
    return -1;
  };
  const continuation = new Set<string>();
  for (const n of scene.nodes.values()) { const next = n.meta?.["text.next"]; if (next) continuation.add(next); }

  // The images and tables anchored in a story are written where their marker is, not beside it.
  const inText = new Set<string>();
  for (const { node } of textNodesInReadingOrder(scene)) {
    if (continuation.has(node.id)) continue;
    for (const tok of tokensOf(node.text!.content)) if (tok.kind === "anchor") { const target = anchorTarget(scene, tok.text, node.id); if (target?.kind === "image" || (target && readTable(scene, target.id))) inText.add(target.id); }
  }

  // What is hidden in the document is not published.
  type Item = { n: NodeLite; page: number };
  const items: Item[] = [
    // A TABLE IS WRITTEN AS A TABLE (below): its cells' texts are not paragraphs of their own -- a price list
    // came out as one word a line, "Title", "Author", "Price", "Book 1"..., with nothing to say which went with which.
    ...textNodesInReadingOrder(scene).filter(({ node }) => !continuation.has(node.id) && isTextShown(scene, node) && node.text!.content.trim() !== "" && tableIdOf(scene, node.id) === null).map(({ node }) => ({ n: node, page: pageOf(node) })),
    ...[...scene.nodes.values()].filter((n) => n.kind === "image" && !n.fromMaster && isShown(scene, n) && !inText.has(n.id) && n.image?.assetHash && images.has(n.image.assetHash)).map((n) => ({ n, page: pageOf(n) })),
    ...[...scene.nodes.values()].filter((n) => n.kind === "group" && !n.fromMaster && isShown(scene, n) && !inText.has(n.id) && readTable(scene, n.id) !== null).map((n) => ({ n, page: pageOf(n) })),
  ].filter((i) => i.page >= 0);
  // Text keeps the order textNodesInReadingOrder gave it; images slot in by position on their page: on the page, not
  // in the group or the frame that holds them.
  const placeOf = new Map(items.map(({ n }) => { const w = worldTransformOf(scene, n.parentId); return [n.id, { x: n.x + w.e, y: n.y + w.f }] as const; }));
  items.sort((a, b) => a.page - b.page || placeOf.get(a.n.id)!.y - placeOf.get(b.n.id)!.y || placeOf.get(a.n.id)!.x - placeOf.get(b.n.id)!.x);

  // The page a reference prints is the one its anchor is drawn on, as in the document.
  const dests = destinationsOf({ ...scene, placed: resolveScene(scene).placed });
  const targets: Reflow["targets"] = new Map();
  /** An empty mark to lead to, in the chapter being written. */
  const markAt = (name: string): string => {
    if (targets.has(name)) return "";
    const id = `m${targets.size + 1}`;
    targets.set(name, { chapter: Math.max(0, chapters.length - 1), id });
    return `<span id="${id}"></span>`;
  };
  // The marks of the index: how many times each term was met.
  const termCount = new Map<string, number>();
  const generated: { block: Block; line: string; kind: string; level: number }[] = [];
  const labels = pageNumbers(scene.pages);
  const assetFiles = new Map<string, { href: string; mime: string }>();
  const chapters: Chapter[] = [];
  const notes: { id: string; num: number; text: string }[][] = [];
  let footnoteCount = 0;
  let headingCount = 0;
  const described: boolean[] = [];
  const tableOfGroup = (id: string): Tbl | null => {
    const t = readTable(scene, id);
    if (!t) return null;
    const rows = t.rows.map((_, r) => t.cols.flatMap((_, c) => {
      const cell = t.cells.get(`${r},${c}`);
      if (!cell) return []; // covered by a merged cell
      const [rowSpan, colSpan] = spanOf(cell);
      const text = cell.text?.text ? visibleText(scene, cell.text.text).content : "";
      return [{ text: xmlEscape(text.replace(/\r\n?/g, "\n").trim()).replace(/\n/g, "<br/>"), rowSpan, colSpan }];
    }));
    return rows.every((r) => r.every((c) => c.text === "")) ? null : { kind: "table", head: Math.min(t.head, rows.length - 1), rows };
  };
  const figOf = (n: NodeLite): Fig | null => {
    const hash = n.image?.assetHash ?? "", img = images.get(hash);
    if (!img) return null;
    let f = assetFiles.get(hash);
    if (!f) assetFiles.set(hash, (f = { href: `images/img-${assetFiles.size + 1}.${EXT[img.mime] ?? "bin"}`, mime: img.mime }));
    const alt = n.meta?.["alt"] ?? (/\.(png|jpe?g|gif|webp|svg)$/i.test(n.name) ? "" : n.name);
    described.push(alt.trim() !== "");
    return { kind: "img", src: f.href, alt, described: alt.trim() !== "", link: linkAround(scene.nodes, n) };
  };
  const open = (title: string) => { chapters.push({ title, blocks: [], headings: [] }); notes.push([]); return chapters[chapters.length - 1]!; };

  let base = 16;
  if (relative) {
    const weight = new Map<number, number>();
    for (const { n } of items) {
      if (n.kind !== "text" || !n.text) continue;
      n.text.content.replace(/\r\n?/g, "\n").split("\n").forEach((para, pi) => {
        const id = paragraphStyleIdOf(scene.textStyles, n, n.text!.paragraphStyles?.[pi]);
        const flat = id ? flattenStyle(scene.textStyles, id) : null;
        if (!flat || (flat.outlineLevel ?? 0) > 0 || !flat.style.fontSize) return;
        weight.set(flat.style.fontSize, (weight.get(flat.style.fontSize) ?? 0) + para.length);
      });
    }
    let most = 0;
    for (const [size, w] of weight) if (w > most) { most = w; base = size; }
  }

  for (const { n, page } of items) {
    if (n.kind === "group") {
      const table = tableOfGroup(n.id);
      if (table) (chapters[chapters.length - 1] ?? open(scene.pages.filter((p) => !p.isMaster)[page]?.name || "Start")).blocks.push(table);
      continue;
    }
    if (n.kind === "image") {
      (chapters[chapters.length - 1] ?? open(scene.pages.filter((p) => !p.isMaster)[page]?.name || "Start")).blocks.push(figOf(n)!);
      continue;
    }
    const t = visibleText(scene, n.text!);
    const content = t.content.replace(/\r\n?/g, "\n");
    // CONTENTS, INDEX AND ENDNOTES written by the editor. Page numbers mean nothing where the reader has no pages:
    // the lines become links (below). The endnotes are already written with the notes of their chapter.
    const made = n.meta?.[META_CONTENTS];
    if (made === "endnotes") continue;
    const tokens = tokensOf(content);
    const link = linkAround(scene.nodes, n);
    let ps = 0;
    let listCount = 0, counting = "";
    content.split("\n").forEach((para, pi) => {
      const start = ps; ps += para.length + 1;
      const styleId = paragraphStyleIdOf(scene.textStyles, n, t.paragraphStyles?.[pi]);
      const whole = styleId !== "" && styleId !== t.paragraphStyles?.[pi]; // the text style of the whole text
      const full = styleId ? flattenStyle(scene.textStyles, styleId) : null;
      // Of a style given to the whole text only the type is drawn: its lists and spaces belong to paragraphs.
      const flat: FlatStyle | null = full && whole ? { ...full, listKind: undefined, spaceBefore: 0, spaceAfter: 0, indentFirst: 0, indentLeft: 0 } : full;
      const level = flat?.outlineLevel ?? 0;
      // Walk the paragraph's characters, applying character-style runs and turning footnote tokens into notes.
      let html = "", plain = "", current = "";
      const figs: Fig[] = [], tables: Tbl[] = [], marks: string[] = [];
      const close = () => { if (current) html += "</span>"; current = ""; };
      const styleAt = (i: number) => { let id = ""; for (const r of t.runs ?? []) if (i >= r.start && i < r.end) id = r.styleId; return id; };
      for (let i = start; i < start + para.length;) {
        const tok = tokens.find((x) => x.at === i);
        if (tok) {
          close();
          if (tok.kind === "xref") {
            const d = dests.get(tok.text);
            const shown = !d ? "??" : tok.format === "text" ? d.paragraph : labels.get(d.pageId)?.label ?? "??";
            html += d ? goTo(`a:${tok.text}`, xmlEscape(shown)) : xmlEscape(shown); plain += shown;
          }
          if (tok.kind === "dest") marks.push(`a:${tok.text}`);
          if (tok.kind === "index") {
            const term = tok.text.split(":").map((x) => x.trim()).filter((x) => x !== "").slice(0, 4).join(":");
            const k = (termCount.get(term) ?? 0) + 1;
            if (term) { termCount.set(term, k); marks.push(`i:${term}:${k}`); }
          }
          if (tok.kind === "footnote" || tok.kind === "endnote") {
            const num = ++footnoteCount;
            (notes[notes.length - 1] ?? (open("Start"), notes[notes.length - 1]!)).push({ id: `fn${num}`, num, text: tok.text });
            html += `<a epub:type="noteref" role="doc-noteref" id="r${num}" href="#fn${num}"><sup>${num}</sup></a>`;
          }
          if (tok.kind === "anchor") {
            const target = anchorTarget(scene, tok.text, n.id), fig = target?.kind === "image" ? figOf(target) : null;
            const table = target?.kind === "group" ? tableOfGroup(target.id) : null;
            if (table) tables.push(table);
            if (fig) { figs.push(fig); html += figHtml(fig, fig.src); }
          }
          i = tok.end;
          continue;
        }
        const sid = styleAt(i);
        if (sid !== current) {
          close();
          if (sid) {
            // A span's size is relative to ITS paragraph's: the same character style is a different rule in a heading.
            const cs = scene.textStyles[sid]?.style ?? ({} as TextStyleLite);
            const within = flat?.style.fontSize || base;
            html += `<span class="${cls("c", cs.fontSize ? `${sid}@${within}` : sid, cssOf(cs, undefined, within))}">`;
            current = sid;
          }
        }
        const ch = String.fromCodePoint(content.codePointAt(i)!);
        html += xmlEscape(ch); plain += ch;
        i += ch.length;
      }
      close();
      if (plain.trim() === "" && html === "" && tables.length === 0) return;
      if (made) plain = contentsTitle(para), html = xmlEscape(plain);
      const onlyFigs = figs.length > 0 && plain.trim() === "" && !/<sup>/.test(html);
      html = linked(html, link);
      // Counted as the editor does (store/richText.ts): the paragraphs of one numbered style, one after the other.
      if (flat?.listKind === "number") { listCount = counting === styleId ? listCount + 1 : 1; counting = styleId; } else counting = "";
      if (flat?.listKind) {
        const mark = flat.listKind === "bullet" ? flat.listMarker || "•" : (flat.listMarker || "#.").replace("#", formatPageNumber(listCount, (flat.listNumberStyle || undefined) as NumberStyle | undefined));
        html = `<span class="marker">${xmlEscape(mark)}</span> ${html}`;
      }
      if (level === 1 || chapters.length === 0) open(level === 1 ? plain.trim() : scene.pages.filter((p) => !p.isMaster)[page]?.name || "Start");
      const ch = chapters[chapters.length - 1]!;
      // A table cannot stand in a line: it comes after the words it was anchored among.
      if (tables.length > 0 && plain.trim() === "" && html === "") { ch.blocks.push(...tables); return; }
      // A line that is only its images is a figure.
      if (onlyFigs) { ch.blocks.push(...figs, ...tables); return; }
      // Set at the start of the paragraph, once its chapter is known: a reader shows the paragraph anyway.
      html = marks.map(markAt).join("") + html;
      const c = styleId ? cls("p", whole ? `${styleId}@text` : styleId, cssOf(flat!.style, flat!, base)) : "";
      if (level > 0) ch.headings.push({ level, text: plain.trim(), id: `h${++headingCount}` });
      const block: Block = { kind: "p", level, cls: c, html, text: plain, ...(flat?.listKind ? { list: flat.listKind === "bullet" ? "ul" as const : "ol" as const } : {}), ...(level > 0 ? { hid: `h${headingCount}` } : {}) };
      ch.blocks.push(block);
      if (made) generated.push({ block, line: para, kind: made, level: Number(/-(\d)$/.exec(t.paragraphStyles?.[pi] ?? "")?.[1] ?? 1) });
      ch.blocks.push(...tables);
    });
  }
  const headings = chapters.flatMap((ch, chapter) => ch.headings.map((h) => ({ ...h, chapter })));
  const listed = generated.filter((g) => g.kind === "toc");
  for (const [i, at] of contentsTargets(listed.map((g) => g.line), headings).entries()) {
    if (at === null) continue;
    targets.set(headings[at]!.id, { chapter: headings[at]!.chapter, id: headings[at]!.id });
    listed[i]!.block.html = goTo(headings[at]!.id, listed[i]!.block.html);
  }
  // An entry of the index leads to each place its term is marked, counted where the page numbers were.
  const path: string[] = [];
  for (const { block, level } of generated.filter((g) => g.kind === "index")) {
    path.splice(level - 1, path.length, block.text);
    const term = path.join(":"), count = termCount.get(term) ?? 0;
    if (count > 0) block.html += ` ${Array.from({ length: count }, (_, k) => goTo(`i:${term}:${k + 1}`, String(k + 1))).join(", ")}`;
  }
  // A table continued over pages (a long sheet placed on a page) is one table again: the reader has no pages.
  for (const ch of chapters) {
    ch.blocks = ch.blocks.reduce<(Block | Fig | Tbl)[]>((out, b) => {
      const prev = out[out.length - 1];
      const sameHead = (a: Tbl, z: Tbl) => a.head === z.head && a.head > 0 && JSON.stringify(a.rows.slice(0, a.head)) === JSON.stringify(z.rows.slice(0, z.head));
      if (b.kind === "table" && prev?.kind === "table" && sameHead(prev, b)) prev.rows.push(...b.rows.slice(b.head));
      else out.push(b);
      return out;
    }, []);
  }
  if (chapters.length === 0) throw new NothingToFlowError();
  return { chapters, notes, css, assetFiles, described, targets };
}

/** The EPUB, ready to download. `images` holds the bytes of each image asset by hash. */
export function buildReflowEpub(scene: SceneState, meta: EpubMeta, images: ReadonlyMap<string, ReflowImage>, fonts: readonly WebFont[] = []): Uint8Array {
  const lang = languageTag(meta.language ?? meta.book?.language ?? "en");
  const { chapters, notes, css, assetFiles, described, targets } = collectReflow(scene, images, true);
  const fileOf = (i: number) => `chapter-${String(i + 1).padStart(3, "0")}.xhtml`;
  const entries: ZipEntry[] = [
    { name: "mimetype", data: bytes("application/epub+zip") },
    { name: "META-INF/container.xml", data: bytes(`<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`) },
    { name: "OEBPS/style.css", data: bytes([...(fonts.length > 0 ? [fontFaceCss(fonts, fontFile)] : []), ...css].join("\n") + "\n") },
    ...fonts.map((f, i) => ({ name: `OEBPS/${fontFile(f, i)}`, data: f.bytes })),
  ];
  chapters.forEach((ch, i) => {
    const body = blocksHtml(ch.blocks, (href) => href, (h) => settleLinks(h, targets, (t) => `${t.chapter === i ? "" : fileOf(t.chapter)}#${t.id}`));
    const foot = notes[i]!.map((x) => `<aside epub:type="footnote" role="doc-footnote" class="note" id="${x.id}"><p><a href="#r${x.num}">${x.num}</a> ${xmlEscape(x.text)}</p></aside>`).join("\n");
    entries.push({
      name: `OEBPS/${fileOf(i)}`,
      data: bytes(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xmlEscape(lang)}"><head><meta charset="utf-8"/><title>${xmlEscape(ch.title)}</title><link rel="stylesheet" href="style.css"/></head><body><section epub:type="chapter" role="doc-chapter">\n${body}\n</section>\n${foot}\n</body></html>`),
    });
  });
  for (const [hash, f] of assetFiles) entries.push({ name: `OEBPS/${f.href}`, data: images.get(hash)!.bytes });

  // Navigation: the headings, nested by level; a chapter without one is listed by its title.
  type Nav = { text: string; href: string; kids: Nav[]; level: number };
  const roots: Nav[] = [], stack: Nav[] = [];
  chapters.forEach((ch, i) => {
    const list = ch.headings.length > 0 ? ch.headings.map((h) => ({ text: h.text, href: `${fileOf(i)}#${h.id}`, kids: [] as Nav[], level: h.level })) : [{ text: ch.title, href: fileOf(i), kids: [] as Nav[], level: 1 }];
    for (const nav of list) {
      while (stack.length && stack[stack.length - 1]!.level >= nav.level) stack.pop();
      (stack.length ? stack[stack.length - 1]!.kids : roots).push(nav);
      stack.push(nav);
    }
  });
  const ol = (list: Nav[]): string => `<ol>${list.map((n) => `<li><a href="${n.href}">${xmlEscape(n.text)}</a>${n.kids.length ? ol(n.kids) : ""}</li>`).join("")}</ol>`;
  const title = xmlEscape(meta.title);
  entries.push({ name: "OEBPS/nav.xhtml", data: bytes(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xmlEscape(lang)}"><head><meta charset="utf-8"/><title>${title}</title></head><body><nav epub:type="toc" role="doc-toc">${ol(roots)}</nav><nav epub:type="landmarks" hidden=""><ol><li><a epub:type="bodymatter" href="${fileOf(0)}">${bookParts(lang).start}</a></li></ol></nav></body></html>`) });

  const manifest = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`, `<item id="css" href="style.css" media-type="text/css"/>`,
    ...chapters.map((_, i) => `<item id="c${i + 1}" href="${fileOf(i)}" media-type="application/xhtml+xml"/>`),
    ...[...assetFiles.values()].map((f, i) => `<item id="i${i + 1}" href="${f.href}" media-type="${f.mime}"/>`),
    fontItems(fonts, false),
  ];
  entries.splice(2, 0, {
    name: "OEBPS/content.opf",
    data: bytes(`<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${opfMetadata(meta, accessibilityMeta({ fixedLayout: false, hasImages: described.length > 0, allImagesDescribed: described.every(Boolean), hasHeadings: chapters.some((c) => c.headings.length > 0), hasText: true }))}</metadata><manifest>${manifest.join("")}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("")}</spine></package>`),
  });
  return zipStore(entries);
}

/**
 * One standalone HTML file of the same reflowable text: semantic headings and paragraphs, the styles as CSS, a
 * table of contents linked to the headings, footnotes as `doc-footnote` notes at the end of their chapter and the
 * images inlined as data URIs, so the file is the whole document and opens anywhere.
 */
export function buildReflowHtml(scene: SceneState, meta: EpubMeta, images: ReadonlyMap<string, ReflowImage>, fonts: readonly WebFont[] = []): string {
  const lang = languageTag(meta.language ?? meta.book?.language ?? "en");
  const { chapters, notes, css, assetFiles, targets } = collectReflow(scene, images);
  const uri = new Map<string, string>();
  for (const [hash, f] of assetFiles) {
    const img = images.get(hash)!;
    let bin = "";
    for (let i = 0; i < img.bytes.length; i += 0x8000) bin += String.fromCharCode(...img.bytes.subarray(i, i + 0x8000));
    uri.set(f.href, `data:${img.mime};base64,${btoa(bin)}`);
  }
  const plainHtml = (h: string) => settleLinks(h, targets, (t) => `#${t.id}`).replace(/ epub:type="[^"]*"/g, "").replace(/(<img src=")(images\/[^"]+)/g, (_, tag: string, href: string) => tag + (uri.get(href) ?? ""));
  const toc: string[] = [];
  const sections = chapters.map((ch, i) => {
    const body = blocksHtml(ch.blocks, (href) => uri.get(href) ?? "", plainHtml);
    // Footnote ids are numbered across the whole document, so they stay unique in one file.
    const foot = notes[i]!.map((x) => `<aside role="doc-footnote" class="note" id="${x.id}"><p><a href="#r${x.num}">${x.num}</a> ${xmlEscape(x.text)}</p></aside>`).join("\n");
    const items = ch.headings.length > 0 ? ch.headings.map((h) => ({ ...h, href: `#${h.id}` })) : [{ level: 1, text: ch.title, href: `#ch${i + 1}` }];
    for (const h of items) toc.push(`<li class="l${Math.min(h.level, 6)}"><a href="${h.href}">${xmlEscape(h.text)}</a></li>`);
    return `<section role="doc-chapter" id="ch${i + 1}">\n${body}\n${foot}\n</section>`;
  });
  const nav = toc.length > 1 ? `<nav role="doc-toc" aria-label="${bookParts(lang).contents}"><ol>${toc.join("")}</ol></nav>\n` : "";
  const style = [...(fonts.length > 0 ? [fontFaceCss(fonts, fontDataUri)] : []), ...css, "main{max-width:42em;margin:0 auto;padding:1.5em 1em}nav ol{list-style:none;padding:0}nav li.l2{margin-left:1em}nav li.l3{margin-left:2em}"].join("\n");
  return `<!DOCTYPE html>\n<html lang="${xmlEscape(lang)}"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${xmlEscape(meta.title)}</title><style>\n${style}\n</style></head><body><main>\n<h1 class="doc-title">${xmlEscape(meta.title)}</h1>\n${nav}${sections.join("\n")}\n</main></body></html>\n`;
}
