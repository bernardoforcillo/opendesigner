import { documentLanguage } from "@/store/documentLanguage";
import { pointsPerUnit } from "@/store/docSettings";
import { linkOf } from "@/store/webLink";
import { drawnStyles, mainFamily, placeTextLines, type PlacedLine } from "@/renderer/text";
import { outlineLevelOf } from "@/store/richText";
import type { FontLite, NodeLite, PageLite, SceneState } from "@/store/types";
import type { Bounds } from "@/canvas/geometry";
import { headingsOf, visibleText } from "@/store/textTokens";
import { isRightPage, pageNumbers } from "@/store/pageNumbers";
import { buildPdf, MARKS_MARGIN, type PdfLink, type PdfOutlineItem, type PdfPageSpec, type PdfReport, type PdfTable, type PdfXMode } from "@/pdf/write/pdfDocument";
import { dataUrlBytes, prepareImage, type PreparedImage, type Rasterize } from "@/pdf/write/pdfImages";
import type { MeasureText } from "@/renderer/text";
import { loadStoredProfile, type LoadedProfile } from "@/color/profileAsset";
import { contributorNames } from "@/export/onix";
import { applyTransform, centerOf, rotateAround, rotatedCorners, worldTransformOf } from "@/canvas/transform";
import { clickTargets } from "@/flow/clickTargets";
import { solid, wordBoxes } from "@/export/wordBoxes";
import { isVertical } from "@/renderer/textIntl";
import { undividedOf } from "@/store/columns";
import { chainFrom } from "@/store/threads";
import { META_CONTENTS, contentsTargets, contentsTitle } from "@/tools/contents";
import { readTable, spanOf } from "@/tools/tableOps";
import type { ExportRegion } from "@/export/region";

// THE PDF OF A DOCUMENT, from the resolved scene. This module decides WHAT goes on each PDF page (the
// sheet, its bleed, the marks and slug around it, a spread as one wide page) and gathers what the
// writer needs that lives outside the scene (image bytes, font bytes); pdf/write/* turns it into bytes.

export interface PrintPdfOptions {
  /** PDF/X identification ("none" = an ordinary PDF). */
  pdfx?: PdfXMode;
  /** Each sheet with its bleed area (a page's `bleed`). */
  bleed?: boolean;
  /** Crop marks and a page-info line outside the bleed. */
  marks?: boolean;
  /** The page's slug area (its `slug`), shown as extra paper around the sheet. */
  slug?: boolean;
  /** Facing pages as one wide page per spread. */
  spreads?: boolean;
  /** Bookmarks from headings and link annotations (default on). */
  interactive?: boolean;
  /** Booklet imposition: two pages per sheet side in saddle-stitch order (padded with blanks to a multiple of 4); overrides `spreads`. */
  booklet?: boolean;
  /** Booklet creep: how far (world units) each sheet nested inside the previous one moves its content toward the spine, to make up for the paper the fold pushes out. 0 = none. Needs `booklet`. */
  creep?: number;
  /** Tagged PDF: marked content and a structure tree (headings, paragraphs, figures with alt text). */
  tagged?: boolean;
}

export interface PrintPdfDeps {
  measure: MeasureText;
  loadAssetDataUrl: (docId: string, hash: string) => Promise<string | null>;
  rasterize?: Rasterize;
  now?: () => Date;
  /** Reads a font file that ships with the app (the bytes behind a `/fonts/...` URL), or null. */
  loadBuiltinFont?: (url: string) => Promise<Uint8Array | null>;
}

// THE APP'S OWN FONT. Inter is the default of every new text and ships with the app, so a document that uses
// it without having uploaded it can still embed it: the PDF then shows the face the canvas shows, instead of
// falling back to a standard one. An uploaded Inter always wins.
export const BUILTIN_FAMILY = "Inter";
const BUILTIN_WEIGHTS = ["400", "500", "600", "700"] as const;

export interface PrintPdfResult { bytes: Uint8Array; report: PdfReport; missingImages: number; missingFonts: number }

/** Decodes any browser-supported image to RGBA through a canvas; null where the browser cannot. */
export const canvasRasterize: Rasterize = async (bytes, mime) => {
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0);
    return { width: bmp.width, height: bmp.height, rgba: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
  } catch {
    return null;
  }
};

/** Image hashes a set of nodes draws: image nodes and image fills. */
export function imageHashes(nodes: readonly NodeLite[]): string[] {
  const out = new Set<string>();
  for (const n of nodes) {
    if (n.kind === "image" && n.image?.assetHash) out.add(n.image.assetHash);
    const f = n.fills[0];
    if (f?.image?.assetHash) out.add(f.image.assetHash);
  }
  return [...out];
}

async function loadImages(nodes: readonly NodeLite[], docId: string, deps: PrintPdfDeps) {
  const images = new Map<string, PreparedImage>();
  await Promise.all(imageHashes(nodes).map(async (hash) => {
    try {
      const uri = await deps.loadAssetDataUrl(docId, hash);
      const data = uri === null ? null : dataUrlBytes(uri);
      const img = data ? await prepareImage(data.bytes, data.mime, deps.rasterize) : null;
      if (img) images.set(hash, img);
    } catch { /* a missing image is a placeholder, not a failed export */ }
  }));
  const wanted = nodes.filter((n) => n.kind === "image" || n.fills[0]?.image);
  const missing = wanted.filter((n) => !images.has(n.kind === "image" ? n.image?.assetHash ?? "" : n.fills[0]!.image!.assetHash)).length;
  return { images, missing };
}

/** The document's ICC output profile (the stored asset), or null when it has none or the asset is gone: the export then keeps the plain conversion. */
async function loadOutputProfile(scene: SceneState, deps: PrintPdfDeps): Promise<LoadedProfile | null> {
  const hash = scene.settings?.iccProfileAsset;
  if (!hash) return null;
  try {
    const uri = await deps.loadAssetDataUrl(scene.id, hash);
    const data = uri === null ? null : dataUrlBytes(uri);
    return loadStoredProfile(data ? data.bytes : null);
  } catch { return null; }
}

/** Does any of these texts ask for the app's own font? */
function usesBuiltinFont(nodes: readonly NodeLite[]): boolean {
  return nodes.some((n) => n.text !== undefined && [...drawnStyles(n.text)].some((s) => mainFamily(s).toLowerCase() === BUILTIN_FAMILY.toLowerCase()));
}

async function loadFaces(fonts: Record<string, FontLite>, docId: string, deps: PrintPdfDeps, usesBuiltin = false) {
  const faces: { face: FontLite; data: Uint8Array }[] = [];
  let missing = 0;
  await Promise.all(Object.values(fonts).map(async (face) => {
    try {
      const uri = await deps.loadAssetDataUrl(docId, face.assetHash);
      const data = uri === null ? null : dataUrlBytes(uri);
      if (data) faces.push({ face, data: data.bytes }); else missing++;
    } catch { missing++; }
  }));
  const load = deps.loadBuiltinFont;
  if (load && usesBuiltin && !Object.values(fonts).some((f) => f.family.toLowerCase() === BUILTIN_FAMILY.toLowerCase())) {
    await Promise.all(BUILTIN_WEIGHTS.map(async (weight) => {
      // Not counted as missing when it fails: the document never promised this face.
      const data = await load(`/fonts/${BUILTIN_FAMILY}-${weight}.ttf`).catch(() => null);
      if (data) faces.push({ face: { id: `builtin:${BUILTIN_FAMILY}-${weight}`, family: BUILTIN_FAMILY, weight, style: "normal", assetHash: "" }, data });
    }));
  }
  // Stable order, whatever order the downloads finished in.
  faces.sort((a, b) => (a.face.id < b.face.id ? -1 : 1));
  return { faces, missing };
}

const shift = (n: NodeLite, dx: number): NodeLite => (dx === 0 ? n : { ...n, x: n.x + dx, ...(n.exportClips ? { exportClips: n.exportClips.map((c) => ({ ...c, x: c.x + dx })) } : {}), ...(n.parts ? { parts: n.parts.map((part) => shift(part, dx)) } : {}) });

export interface PageGroup { pages: PageLite[]; width: number; height: number }

/** The output pages: one per page, or a facing-pages spread (left + right) as one wide page. */
export function groupPages(scene: SceneState, spreads: boolean): PageLite[][] {
  const pages = scene.pages.filter((p) => !p.isMaster);
  if (!spreads || scene.settings?.facingPages !== true) return pages.map((p) => [p]);
  const numbers = pageNumbers(scene.pages);
  const out: PageLite[][] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!, next = pages[i + 1];
    if (!isRightPage(numbers.get(p.id)) && next && isRightPage(numbers.get(next.id)) && !next.sectionStart) { out.push([p, next]); i++; }
    else out.push([p]);
  }
  return out;
}

/** The id prefix of a blank page added by booklet imposition. */
export const BLANK_PAGE = "blank:";

/**
 * Saddle-stitch imposition: the pages (padded with blanks to a multiple of 4) paired as they sit on the sheet, left then right:
 * N-1|1, 2|N-2, N-3|3, 4|N-4, ... Folded and nested, the sheets read in order.
 */
export function bookletGroups(scene: SceneState): PageLite[][] {
  const pages = scene.pages.filter((p) => !p.isMaster);
  if (pages.length === 0) return [];
  const ref = pages[0]!;
  const n = Math.ceil(pages.length / 4) * 4;
  const at = (i: number): PageLite => pages[i] ?? { id: `${BLANK_PAGE}${i}`, name: "Blank", width: ref.width, height: ref.height, bleed: ref.bleed, slug: ref.slug };
  const out: PageLite[][] = [];
  for (let s = 0; s < n / 4; s++) {
    out.push([at(n - 1 - 2 * s), at(2 * s)]);
    out.push([at(2 * s + 1), at(n - 2 - 2 * s)]);
  }
  return out;
}

/**
 * Creep of the pages of one imposed side. The outermost sheet (index 0) does not move; every sheet nested inside it
 * moves its content `creep` further toward the spine: the left page of a side to the right (+), the right page to
 * the left (-). `side` is the index of the side in `bookletGroups` (two sides per sheet).
 */
export function creepShift(side: number, creep: number, position: "left" | "right"): number {
  if (!(creep > 0)) return 0;
  const sheet = Math.floor(side / 2);
  if (sheet === 0) return 0; // not -0
  return (position === "left" ? 1 : -1) * creep * sheet;
}

/**
 * The whole document as a PDF, or null when every page is empty. `regionOf(pageId, sheet)` returns the page's
 * region for a given sheet rectangle (null sheet = the bounds of what is drawn), as export/region.ts builds it.
 */
export async function buildDocumentPdf(
  scene: SceneState,
  regionOf: (pageId: string, sheet: Bounds | null) => ExportRegion | null,
  opts: PrintPdfOptions,
  deps: PrintPdfDeps,
): Promise<PrintPdfResult | null> {
  const specs: PdfPageSpec[] = [];
  const pageIndex = new Map<string, number>(); // page id -> output page
  const offsetOf = new Map<string, number>(); // page id -> x shift inside its spread
  const noPrint = new Set(scene.layers.filter((l) => l.noPrint).map((l) => l.id));
  const regions: ExportRegion[] = [];

  const groups = opts.booklet ? bookletGroups(scene) : groupPages(scene, opts.spreads === true);
  for (const [side, group] of groups.entries()) {
    const w = group.reduce((s, p) => s + (p.width ?? 0), 0);
    const h = Math.max(...group.map((p) => p.height ?? 0));
    const sized = group.every((p) => (p.width ?? 0) > 0 && (p.height ?? 0) > 0);
    const bleed = opts.bleed ? Math.max(...group.map((p) => p.bleed ?? 0)) : 0;
    const slug = opts.slug ? Math.max(...group.map((p) => p.slug ?? 0)) : 0;
    const margin = bleed + Math.max(slug, opts.marks ? MARKS_MARGIN : 0);

    let x = 0;
    const nodes: NodeLite[] = [];
    let trim: Bounds | null = sized ? { x: 0, y: 0, width: w, height: h } : null;
    for (const [slot, p] of group.entries()) {
      if (p.id.startsWith(BLANK_PAGE)) { x += p.width ?? 0; continue; }
      const creepDx = opts.booklet ? creepShift(side, opts.creep ?? 0, slot === 0 ? "left" : "right") : 0;
      // An unbounded page is exported as what is drawn on it (its bounds become the trim).
      const probe = sized ? null : regionOf(p.id, null);
      if (!sized && !probe) continue;
      const region = regionOf(p.id, sized ? { x: -margin, y: -margin, width: (p.width ?? 0) + 2 * margin, height: (p.height ?? 0) + 2 * margin } : probe!.bounds);
      if (!region) continue;
      if (!sized) trim = probe!.bounds;
      regions.push(region);
      nodes.push(...region.nodes.map((n) => shift(n, x + creepDx)));
      offsetOf.set(p.id, x + creepDx);
      pageIndex.set(p.id, specs.length);
      x += p.width ?? 0;
    }
    if (!trim || nodes.length === 0 && !sized) continue;
    if (opts.booklet && nodes.length === 0 && group.every((p) => p.id.startsWith(BLANK_PAGE))) continue;
    specs.push({
      name: group.map((p) => p.name).join(" + "),
      trim, bleed, unit: sized ? 1 : undefined,
      media: { x: trim.x - margin, y: trim.y - margin, width: trim.width + 2 * margin, height: trim.height + 2 * margin },
      nodes,
    });
  }
  if (specs.length === 0) return null;

  const allNodes = specs.flatMap((s) => s.nodes);
  const [{ images, missing }, { faces, missing: missingFonts }, profile] = await Promise.all([loadImages(allNodes, scene.id, deps), loadFaces(scene.fonts, scene.id, deps, usesBuiltinFont(allNodes)), loadOutputProfile(scene, deps)]);

  if (opts.interactive !== false) addInteractivity(scene, specs, pageIndex, offsetOf, deps.measure);
  const outline: PdfOutlineItem[] = opts.interactive === false ? [] : headingsOf(scene).flatMap((h) => {
    const page = pageIndex.get(h.pageId);
    const n = scene.nodes.get(h.nodeId);
    return page === undefined || !n ? [] : [{ title: h.text, level: h.level, page, top: onPage(scene, n, n).y }];
  });

  const { bytes, report } = await buildPdf({
    pages: specs, images, faces, scene, measure: deps.measure,
    title: scene.settings?.book?.title || scene.name || "opendesigner", created: (deps.now?.() ?? new Date()),
    author: contributorNames(scene.settings?.book).join(", ") || undefined, subject: scene.settings?.book?.description,
    cmyk: scene.settings?.colorMode === "cmyk", pdfx: opts.pdfx ?? "none", condition: scene.settings?.iccProfile || profile?.managed?.description || undefined, profile: profile ?? undefined,
    marks: opts.marks === true, outline, docId: scene.id, tagged: opts.tagged === true, language: documentLanguage(scene), headingOf: (n, para) => headingLevelOf(scene, n, para), tableOf: opts.tagged === true ? tablesOf(scene) : undefined,
    skip: (n) => !!n.layerId && noPrint.has(n.layerId),
  });
  return { bytes, report, missingImages: missing, missingFonts };
}

/** The table each cell's text belongs to, by the text's id. */
function tablesOf(scene: SceneState): (nodeId: string) => PdfTable | null {
  const of = new Map<string, PdfTable>();
  for (const n of scene.nodes.values()) {
    const t = n.kind === "group" ? readTable(scene, n.id) : null;
    if (!t) continue;
    const table: PdfTable = { id: n.id, rows: t.rows.map((_, r) => t.cols.flatMap((_, c) => {
      const cell = t.cells.get(`${r},${c}`);
      if (!cell) return []; // covered by a merged cell
      const [rowSpan, colSpan] = spanOf(cell);
      return [{ nodeId: cell.text?.id, head: r < t.head, rowSpan, colSpan }];
    })) };
    for (const cell of t.cells.values()) if (cell.text) of.set(cell.text.id, table);
  }
  return (id) => of.get(id) ?? null;
}

/** The outline level (1..9) of a paragraph of a text node, 0 for body text. */
function headingLevelOf(scene: SceneState, n: NodeLite, para: number): number {
  return outlineLevelOf(scene.textStyles, n, n.text?.paragraphStyles?.[para]);
}

/** A box in the space `n` is placed in (its parent's), where it is on the page: a node in a screen or a group is told from there. */
function onPage(scene: SceneState, n: NodeLite, box: Bounds): Bounds {
  const parent = worldTransformOf(scene, n.parentId), c = centerOf(n);
  const at = rotatedCorners(box, 0).map((p) => rotateAround(p, c, n.rotation)).map((p) => applyTransform(parent, p.x, p.y));
  const x = Math.min(...at.map((p) => p.x)), y = Math.min(...at.map((p) => p.y));
  return { x, y, width: Math.max(...at.map((p) => p.x)) - x, height: Math.max(...at.map((p) => p.y)) - y };
}

/** Link annotations: URLs from a node's `link.url`, and prototype transitions from an element to another page. */
function addInteractivity(scene: SceneState, specs: PdfPageSpec[], pageIndex: Map<string, number>, offsetOf: Map<string, number>, measure: MeasureText): void {
  const pageOf = (id: string): string | null => {
    for (let cur = scene.nodes.get(id), guard = 0; cur && guard < 64; cur = scene.nodes.get(cur.parentId), guard++) {
      if (scene.pages.some((p) => p.id === cur!.parentId)) return cur.parentId;
    }
    return null;
  };
  const labelOf = (n: NodeLite) => (n.text ? visibleText(scene, n.text).content.trim() : n.meta?.["alt"]) || n.name;
  const shown = (n: NodeLite) => { for (let c: NodeLite | undefined = n, i = 0; c && i < 64; c = scene.nodes.get(c.parentId), i++) if (!c.visible) return false; return true; };
  /** `box`, in the space `n` is placed in, as a link on the page `n` is drawn on. */
  const link = (n: NodeLite, box: Bounds, to: Pick<PdfLink, "url" | "page" | "area" | "label">) => {
    const pid = pageOf(n.id), page = pid ? pageIndex.get(pid) : undefined;
    const spec = page === undefined ? undefined : specs[page];
    if (!spec || !shown(n)) return;
    const b = onPage(scene, n, box);
    spec.links = [...(spec.links ?? []), { rect: { ...b, x: b.x + (offsetOf.get(pid!) ?? 0) }, ...to, nodeId: n.id }];
  };
  for (const n of scene.nodes.values()) {
    const url = linkOf(n);
    if (url) link(n, undividedOf(n), { url, label: labelOf(n) });
  }
  // WORDS THAT LEAD SOMEWHERE: the lines of the contents, the page numbers of the index, the references in the text.
  const linkWords = (n: NodeLite, from: number, to: number, pageId: string, label: string) => {
    const page = pageIndex.get(pageId);
    if (page === undefined || !n.text || isVertical(n.text.style) || n.text.onPath) return;
    for (const box of wordBoxes(linesOf(n), n.text.style, from, to, measure)) link(n, box, { page, label });
  };
  const laid = new Map<string, PlacedLine[]>();
  const linesOf = (n: NodeLite) => {
    let lines = laid.get(n.id);
    if (!lines) laid.set(n.id, (lines = placeTextLines((s) => measure(s, n.text!.style), n, (st) => (s) => measure(s, st))));
    return lines;
  };
  const headings = headingsOf(scene);
  const pageOfLabel = new Map<string, string | null>(); // null: two pages are numbered so, and which is meant is not known
  for (const [id, { label }] of pageNumbers(scene.pages)) pageOfLabel.set(label, pageOfLabel.has(label) ? null : id);
  for (const head of scene.nodes.values()) {
    const kind = head.meta?.[META_CONTENTS];
    if (!head.text || (kind !== "toc" && kind !== "index")) continue;
    // Every line, over the columns and the frames the text goes on in.
    const lines = chainFrom(scene, head).flatMap((n) => {
      let at = 0;
      return (n.text?.content ?? "").split("\n").map((line) => { const from = at; at += solid(line); return { n, line, from }; });
    });
    if (kind === "toc") {
      for (const [i, at] of contentsTargets(lines.map((l) => l.line), headings).entries()) {
        const { n, line, from } = lines[i]!;
        if (at !== null) linkWords(n, from, from + solid(line), headings[at]!.pageId, contentsTitle(line));
      }
    } else for (const { n, line, from } of lines) {
      const tab = line.lastIndexOf("\t");
      if (tab < 0) continue;
      for (const m of line.slice(tab + 1).matchAll(/[^,\s][^,]*/g)) {
        const label = m[0].trim(), to = pageOfLabel.get(label), at = from + solid(line.slice(0, tab + 1 + m.index));
        if (to) linkWords(n, at, at + solid(label), to, `${line.slice(0, tab).trim()}, ${label}`);
      }
    }
  }
  for (const ref of scene.references ?? []) {
    const node = scene.nodes.get(ref.nodeId);
    if (!node) continue;
    let from = solid(ref.content.slice(0, ref.at)), to = from + solid(ref.content.slice(ref.at, ref.end));
    for (const n of chainFrom(scene, node)) {
      const holds = solid(n.text?.content ?? "");
      if (to > 0 && from < holds) linkWords(n, Math.max(0, from), Math.min(to, holds), ref.pageId, ref.content.slice(ref.at, ref.end));
      from -= holds; to -= holds;
    }
  }
  for (const [id, t] of clickTargets(scene)) {
    const el = scene.nodes.get(id);
    const to = pageOf(t.toId) ?? (scene.pages.some((p) => p.id === t.toId) ? t.toId : null);
    if (!el || !to || !pageIndex.has(to)) continue;
    // The screens of an app are all on one page: "go to its page" is staying where one is. The link shows the screen.
    const screen = scene.nodes.get(t.toId), at = screen && onPage(scene, screen, undividedOf(screen));
    link(el, undividedOf(el), { page: pageIndex.get(to)!, ...(at ? { area: { ...at, x: at.x + (offsetOf.get(to) ?? 0) } } : {}), label: labelOf(el) });
  }
}

/** Points per unit where the region is: a selection on a sheet is as large as it is there. */
export function regionUnit(scene: SceneState, region: ExportRegion): number {
  let id = region.nodes[0]?.id;
  while (id !== undefined && scene.nodes.has(id)) id = scene.nodes.get(id)!.parentId;
  return pointsPerUnit(scene.pages.find((p) => p.id === id));
}

/** A single region (a selection, or the page on screen) as a one-page PDF. */
export async function buildRegionPdf(scene: SceneState, region: ExportRegion, deps: PrintPdfDeps): Promise<PrintPdfResult> {
  const noPrint = new Set(scene.layers.filter((l) => l.noPrint).map((l) => l.id));
  const [{ images, missing }, { faces, missing: missingFonts }, profile] = await Promise.all([loadImages(region.nodes, scene.id, deps), loadFaces(scene.fonts, scene.id, deps, usesBuiltinFont(region.nodes)), loadOutputProfile(scene, deps)]);
  const { bytes, report } = await buildPdf({
    pages: [{ name: scene.name, media: region.bounds, trim: region.bounds, bleed: 0, nodes: region.nodes, unit: regionUnit(scene, region) }],
    images, faces, scene, measure: deps.measure, title: scene.settings?.book?.title || scene.name || "opendesigner", created: deps.now?.() ?? new Date(),
    author: contributorNames(scene.settings?.book).join(", ") || undefined, subject: scene.settings?.book?.description,
    profile: profile ?? undefined, cmyk: scene.settings?.colorMode === "cmyk", docId: scene.id, skip: (n) => !!n.layerId && noPrint.has(n.layerId),
  });
  return { bytes, report, missingImages: missing, missingFonts };
}
