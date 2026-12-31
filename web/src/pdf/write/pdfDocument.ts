import type { FontLite, NodeLite, SceneState } from "@/store/types";
import type { Bounds } from "@/canvas/geometry";
import type { MeasureText } from "@/renderer/text";
import type { IccProfile } from "@/color/icc";
import { PdfColors } from "@/pdf/write/pdfColor";
import { PdfFonts } from "@/pdf/write/pdfFonts";
import { effectivePpi, type PreparedImage } from "@/pdf/write/pdfImages";
import { PdfFile, num, pdfDate, pdfName, pdfText } from "@/pdf/write/pdfFile";
import { PT, renderPage, type PdfTag } from "@/pdf/write/pdfPage";
import { validatePdfUa, validatePdfX, type Validation } from "@/pdf/write/pdfValidate";

// THE DOCUMENT: pages with their boxes, print marks, the outline (bookmarks), link annotations, the
// Info dictionary and, for print, the PDF/X identification and an output intent.
//
// HONEST SCOPE of "PDF/X". The file carries what a printer's checker looks for first -- a PDF/X
// version in Info and XMP, TrimBox and BleedBox on every page, an OutputIntent naming the print
// condition, every font embedded or flagged, CMYK/spot paints kept as such, and -- when the document carries
// an ICC profile -- that profile embedded as the intent's DestOutputProfile. It is still "PDF/X-ready", not validated PDF/X. A printer's
// preflight (Acrobat) remains the judge; the in-app preflight lists what it can see. `report.validation` (pdfValidate.ts)
// lists the PDF/X and PDF/UA checks the writer can answer about its own output, pass / warn / fail.

export type PdfXMode = "none" | "x1a" | "x3" | "x4";

/** `area` is the part of `page` to show, all of it when absent. `label` says where it leads, and `nodeId` what carries it: for the reader of a tagged PDF. */
export interface PdfLink { rect: Bounds; url?: string; page?: number; area?: Bounds; label?: string; nodeId?: string }
export interface PdfOutlineItem { title: string; level: number; page: number; top: number }

export interface PdfPageSpec {
  name: string;
  /** The world rectangle the page's content stream covers (trim + bleed + marks area). */
  media: Bounds;
  /** The finished page, and the bleed around it (0 = none). */
  trim: Bounds;
  bleed: number;
  /** Points per world unit (default: a CSS pixel, 0.75; 1 on a sheet). */
  unit?: number;
  nodes: readonly NodeLite[];
  links?: readonly PdfLink[];
}

export interface PdfBuild {
  pages: readonly PdfPageSpec[];
  images: Map<string, PreparedImage>;
  faces: readonly { face: FontLite; data: Uint8Array }[];
  scene: Pick<SceneState, "variables" | "collections">;
  measure: MeasureText;
  title: string;
  author?: string;
  subject?: string;
  created: Date;
  /** The document is in CMYK mode (or PDF/X-1a forces it). */
  cmyk?: boolean;
  pdfx?: PdfXMode;
  /** The ICC profile / print condition named in the output intent. */
  condition?: string;
  /** The raw bytes of the document's ICC output profile, embedded as the output intent's DestOutputProfile; `managed` is its parsed form (CMYK only), used to convert RGB paints. */
  profile?: { bytes: Uint8Array; components: 3 | 4; managed?: IccProfile | null };
  marks?: boolean;
  outline?: readonly PdfOutlineItem[];
  skip?: (n: NodeLite) => boolean;
  docId?: string;
  /** Tagged PDF (marked content, structure tree, document language); `headingOf` gives the outline level of a paragraph of a text node. */
  tagged?: boolean;
  headingOf?: (n: NodeLite, para: number) => number;
  /** Tagged PDF: the table a text is a cell of, if any. */
  tableOf?: (nodeId: string) => PdfTable | null;
  language?: string;
}

/** A table as its rows of cells (the ones a merged cell covers left out); `nodeId` is the text in the cell. */
export interface PdfTable { id: string; rows: { nodeId?: string; head: boolean; rowSpan: number; colSpan: number }[][] }

export interface PdfReport {
  pages: number;
  pdfx: PdfXMode;
  substitutedFonts: string[];
  missingGlyphs: string[];
  embeddedFonts: number;
  spots: string[];
  usesRgb: boolean;
  usesCmyk: boolean;
  transparency: boolean;
  /** PDF/X-1a / X-3: opacity or alpha was baked into opaque colours (over white paper) instead of written as transparency. */
  transparencyFlattened: boolean;
  flattened: string[];
  lowResolution: { page: string; hash: string; ppi: number }[];
  /** Bytes saved by subsetting the embedded fonts. */
  fontBytesSaved: number;
  validation: { pdfx: Validation | null; pdfua: Validation };
}

const PDFX_NAME: Record<Exclude<PdfXMode, "none">, string> = { x1a: "PDF/X-1a:2003", x3: "PDF/X-3:2003", x4: "PDF/X-4" };

const MARK_OFFSET = 9, MARK_LENGTH = 28;

/** The extra world margin around the bleed box that print marks need. */
export const MARKS_MARGIN = MARK_OFFSET + MARK_LENGTH + 2;

const unitOf = (spec: PdfPageSpec) => spec.unit ?? PT;

/** The box `b` (world) as a PDF rectangle, relative to the media box of the page. */
function box(b: Bounds, media: Bounds, PT: number): string {
  const x0 = (b.x - media.x) * PT, x1 = (b.x + b.width - media.x) * PT;
  const y0 = (media.y + media.height - (b.y + b.height)) * PT, y1 = (media.y + media.height - b.y) * PT;
  return `[${num(x0)} ${num(y0)} ${num(x1)} ${num(y1)}]`;
}

/** Crop marks at the trim corners, in registration colour (every plate), plus a slug line naming the file, clear of the mark beside it. */
function marksContent(spec: PdfPageSpec, label: string, font: { res: string; encode(t: string): string }): string {
  const { trim, bleed } = spec;
  const off = bleed + MARK_OFFSET, len = MARK_LENGTH;
  let out = `q\n/CSReg CS 1 SCN 0.35 w\n`;
  for (const [cx, sx] of [[trim.x, -1], [trim.x + trim.width, 1]] as const) {
    for (const [cy, sy] of [[trim.y, -1], [trim.y + trim.height, 1]] as const) {
      out += `${num(cx + sx * off)} ${num(cy)} m ${num(cx + sx * (off + len))} ${num(cy)} l S\n`;
      out += `${num(cx)} ${num(cy + sy * off)} m ${num(cx)} ${num(cy + sy * (off + len))} l S\n`;
    }
  }
  out += `0 0 0 1 k\nBT ${pdfName(font.res)} 6 Tf 1 0 0 -1 ${num(trim.x + 4)} ${num(trim.y + trim.height + bleed + MARK_OFFSET + 8)} Tm ${font.encode(label)} Tj ET\nQ\n`;
  return out;
}

export async function buildPdf(b: PdfBuild): Promise<{ bytes: Uint8Array; report: PdfReport }> {
  const mode = b.pdfx ?? "none";
  const file = new PdfFile();
  const fonts = new PdfFonts(b.faces);
  const colors = new PdfColors(b.scene, b.cmyk === true || mode === "x1a", b.profile?.managed ?? undefined);
  const imageObjs = new Map<string, number>();
  const root = file.alloc(), pagesNode = file.alloc(), info = file.alloc();
  const pageIds = b.pages.map(() => file.alloc());

  let transparency = false;
  let baked = false;
  const flattened: string[] = [];
  const lowResolution: PdfReport["lowResolution"] = [];
  const regFont = b.marks ? fonts.fontFor({ fontFamily: "Helvetica", fontSize: 6, fontWeight: "400", lineHeight: 1, align: "left" }) : null;
  let usesMarks = false;

  const rendered = b.pages.map((spec) => {
    const r = renderPage({ file, fonts, colors, measure: b.measure, images: b.images, imageObjs, flatten: mode === "x1a" || mode === "x3", ...(b.tagged ? { tagged: { headingOf: b.headingOf ?? (() => 0) } } : {}) }, spec.nodes, spec.media, b.skip, unitOf(spec));
    transparency ||= r.transparency;
    baked ||= r.baked;
    flattened.push(...r.flattened);
    for (const pl of r.placed) {
      const img = b.images.get(pl.assetHash);
      if (!img) continue;
      const ppi = effectivePpi(img, pl.width * unitOf(spec), pl.height * unitOf(spec));
      if (ppi < 150) lowResolution.push({ page: spec.name, hash: pl.assetHash, ppi: Math.round(ppi) });
    }
    let content = r.content;
    if (regFont) {
      usesMarks = true;
      // Still in the page's flipped, scaled space: renderPage's matrix is set once, outside its q/Q pairs.
      content += marksContent(spec, `${b.title} - ${spec.name}`, regFont);
    }
    return { spec, r, content };
  });

  const fontRes = fonts.emit(file);
  const csRes = colors.emit(file) + (usesMarks ? `/CSReg [/Separation/All/DeviceCMYK ${file.add("<</FunctionType 2/Domain[0 1]/C0[0 0 0 0]/C1[1 1 1 1]/N 1>>")} 0 R] ` : "");

  // Tagged PDF: each link annotation, with its key in the parent tree (after the pages').
  const linkAnnots: { page: number; id: number; key: number; nodeId?: string }[] = [];
  rendered.forEach(({ spec, r, content }, i) => {
    const contentId = file.stream("", content);
    const annots = (spec.links ?? []).map((l) => {
      const rect = box(l.rect, spec.media, unitOf(spec)).slice(1, -1);
      const to = b.pages[l.page ?? 0];
      const view = l.area && to ? `/FitR ${box(l.area, to.media, unitOf(to)).slice(1, -1)}` : "/Fit";
      const action = l.url !== undefined ? `/A<</S/URI/URI${pdfText(l.url)}>>` : `/Dest[${pageIds[l.page ?? 0]} 0 R${view}]`;
      const key = b.pages.length + linkAnnots.length;
      const id = file.add(`<</Type/Annot/Subtype/Link/Rect[${rect}]/Border[0 0 0]${action}${b.tagged ? `/Contents${pdfText(l.label || l.url || spec.name)}/StructParent ${key}` : ""}>>`);
      if (b.tagged) linkAnnots.push({ page: i, id, key, nodeId: l.nodeId });
      return `${id} 0 R`;
    });
    const media = box(spec.media, spec.media, unitOf(spec));
    const xBoxes = spec.bleed > 0 || mode !== "none" || b.marks
      ? `/TrimBox${box(spec.trim, spec.media, unitOf(spec))}/BleedBox${box({ x: spec.trim.x - spec.bleed, y: spec.trim.y - spec.bleed, width: spec.trim.width + 2 * spec.bleed, height: spec.trim.height + 2 * spec.bleed }, spec.media, unitOf(spec))}/ArtBox${box(spec.trim, spec.media, unitOf(spec))}`
      : "";
    file.set(
      pageIds[i]!,
      `<</Type/Page/Parent ${pagesNode} 0 R/MediaBox${media}${xBoxes}/Contents ${contentId} 0 R` +
      `/Resources<<${r.resources.replace("/XObject", "/XObject")}${fontRes ? `/Font<<${fontRes}>>` : ""}${csRes ? `/ColorSpace<<${csRes}>>` : ""}>>` +
      `${transparency && mode !== "x1a" ? "/Group<</S/Transparency/CS/DeviceRGB>>" : ""}${annots.length ? `/Annots[${annots.join(" ")}]` : ""}${b.tagged ? `/Tabs/S/StructParents ${i}` : ""}>>`,
    );
  });
  file.set(pagesNode, `<</Type/Pages/Count ${pageIds.length}/Kids[${pageIds.map((id) => `${id} 0 R`).join(" ")}]>>`);

  // OUTLINE (bookmarks): a tree built from the items' levels.
  let outlines = "";
  if (b.outline && b.outline.length > 0) {
    const items = b.outline.map((o) => ({ ...o, id: file.alloc(), kids: [] as number[], parent: -1 }));
    const top = file.alloc();
    const stack: typeof items = [];
    const roots: number[] = [];
    items.forEach((it, idx) => {
      while (stack.length && stack[stack.length - 1]!.level >= it.level) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) { it.parent = items.indexOf(parent); parent.kids.push(idx); } else roots.push(idx);
      stack.push(it);
    });
    const siblings = (list: number[], parentId: number) => list.forEach((idx, k) => {
      const it = items[idx]!;
      const spec = b.pages[it.page];
      const y = spec ? (spec.media.y + spec.media.height - it.top) * unitOf(spec) : 0;
      file.set(
        it.id,
        `<</Title${pdfText(it.title)}/Parent ${parentId} 0 R${k > 0 ? `/Prev ${items[list[k - 1]!]!.id} 0 R` : ""}${k < list.length - 1 ? `/Next ${items[list[k + 1]!]!.id} 0 R` : ""}` +
        `${it.kids.length ? `/First ${items[it.kids[0]!]!.id} 0 R/Last ${items[it.kids[it.kids.length - 1]!]!.id} 0 R/Count ${it.kids.length}` : ""}` +
        `/Dest[${pageIds[it.page] ?? pageIds[0]} 0 R/XYZ 0 ${num(y)} null]>>`,
      );
      if (it.kids.length) siblings(it.kids, it.id);
    });
    siblings(roots, top);
    file.set(top, `<</Type/Outlines/First ${items[roots[0]!]!.id} 0 R/Last ${items[roots[roots.length - 1]!]!.id} 0 R/Count ${items.length}>>`);
    outlines = `/Outlines ${top} 0 R/PageMode/UseOutlines`;
  }

  // TAGGED PDF: Document > one element per marked item (headings, paragraphs, figures; the items of a list in it; tables), in the order pdfPage.ts reads each page.
  let tagged = "";
  if (b.tagged) {
    const docElem = file.alloc(), treeRoot = file.alloc(), parentTree = file.alloc();
    const kids: number[] = [];
    const nums: string[] = [];
    const linkNums: string[] = [];
    rendered.forEach(({ r }, i) => {
      const links = linkAnnots.filter((l) => l.page === i);
      // A link comes after what carries it; one on a drawing, which is not read, at the end of its page.
      const placeLink = (l: (typeof links)[number], parent: number): number => {
        const id = file.add(`<</Type/StructElem/S/Link/P ${parent} 0 R/Pg ${pageIds[i]} 0 R/K<</Type/OBJR/Obj ${l.id} 0 R/Pg ${pageIds[i]} 0 R>>>>`);
        linkNums.push(`${l.key} ${id} 0 R`);
        return id;
      };
      const lastTag = new Map(r.tags.map((t) => [t.nodeId, t.mcid]));
      const byMcid: number[] = [];
      const refs = (ids: readonly number[]) => ids.map((k) => `${k} 0 R`).join(" ");
      // The elements for `tags` under `parent`. Items of a list one after the other, of one kind, are one list: L > LI > LBody.
      const place = (tags: readonly PdfTag[], parent: number): number[] => {
        const out: number[] = [];
        const lists: { id: number; kind: string; items: number[] }[] = [];
        let open: (typeof lists)[number] | undefined;
        for (const t of tags) {
          const elem = (role: string, up: number) => `<</Type/StructElem/S/${role}/P ${up} 0 R/Pg ${pageIds[i]} 0 R/K ${t.mcid}${t.alt !== undefined ? `/Alt${pdfText(t.alt)}` : ""}>>`;
          if (!t.list) {
            open = undefined;
            out.push((byMcid[t.mcid] = file.add(elem(t.role, parent))));
            if (lastTag.get(t.nodeId) === t.mcid) for (const l of links) if (l.nodeId === t.nodeId) out.push(placeLink(l, parent));
            continue;
          }
          if (open?.kind !== t.list) { lists.push((open = { id: file.alloc(), kind: t.list, items: [] })); out.push(open.id); }
          const item = file.alloc(), body = file.add(elem("LBody", item));
          file.set(item, `<</Type/StructElem/S/LI/P ${open.id} 0 R/K ${body} 0 R>>`);
          open.items.push(item);
          byMcid[t.mcid] = body;
          if (lastTag.get(t.nodeId) === t.mcid) for (const l of links) if (l.nodeId === t.nodeId) { out.push(placeLink(l, parent)); open = undefined; }
        }
        for (const l of lists) file.set(l.id, `<</Type/StructElem/S/L/P ${parent} 0 R/K[${refs(l.items)}]>>`);
        return out;
      };
      // Table > TR > TH or TD, an empty cell too: a reader counts the columns, and says the header of the one it is in.
      const placeTable = (t: PdfTable, tags: readonly PdfTag[]): number => {
        const table = file.alloc();
        file.set(table, `<</Type/StructElem/S/Table/P ${docElem} 0 R/K[${refs(t.rows.map((row) => {
          const tr = file.alloc();
          file.set(tr, `<</Type/StructElem/S/TR/P ${table} 0 R/K[${refs(row.map((c) => {
            const cell = file.alloc();
            const attrs = `${c.head ? "/Scope/Column" : ""}${c.rowSpan > 1 ? `/RowSpan ${c.rowSpan}` : ""}${c.colSpan > 1 ? `/ColSpan ${c.colSpan}` : ""}`;
            const inside = place(tags.filter((x) => x.nodeId === c.nodeId), cell);
            file.set(cell, `<</Type/StructElem/S/${c.head ? "TH" : "TD"}/P ${tr} 0 R${attrs ? `/A<</O/Table${attrs}>>` : ""}/K[${refs(inside)}]>>`);
            return cell;
          }))}]>>`);
          return tr;
        }))}]>>`);
        return table;
      };
      // The tags in their order, those of a table together where its first one is.
      const inTable = new Map<string, { table: PdfTable; tags: PdfTag[] }>();
      const runs: (PdfTag[] | string)[] = [];
      for (const t of r.tags) {
        const table = b.tableOf?.(t.nodeId);
        if (table) {
          const seen = inTable.get(table.id);
          if (seen) seen.tags.push(t);
          else { inTable.set(table.id, { table, tags: [t] }); runs.push(table.id); }
          continue;
        }
        const last = runs[runs.length - 1];
        if (Array.isArray(last)) last.push(t);
        else runs.push([t]);
      }
      for (const run of runs) {
        if (typeof run !== "string") kids.push(...place(run, docElem));
        else { const { table, tags } = inTable.get(run)!; kids.push(placeTable(table, tags)); }
      }
      for (const l of links) if (l.nodeId === undefined || !lastTag.has(l.nodeId)) kids.push(placeLink(l, docElem));
      nums.push(`${i}[${byMcid.map((id) => `${id} 0 R`).join(" ")}]`);
    });
    file.set(docElem, `<</Type/StructElem/S/Document/P ${treeRoot} 0 R/K[${kids.map((k) => `${k} 0 R`).join(" ")}]>>`);
    file.set(parentTree, `<</Nums[${[...nums, ...linkNums.sort((x, y) => parseInt(x) - parseInt(y))].join(" ")}]>>`);
    file.set(treeRoot, `<</Type/StructTreeRoot/K ${docElem} 0 R/ParentTree ${parentTree} 0 R/ParentTreeNextKey ${rendered.length + linkAnnots.length}>>`);
    tagged = `/MarkInfo<</Marked true>>/StructTreeRoot ${treeRoot} 0 R/Lang${pdfText(b.language || "en")}/ViewerPreferences<</DisplayDocTitle true>>`;
  }

  const profileId = b.profile ? file.stream(`/N ${b.profile.components}`, b.profile.bytes) : 0;
  const intent = mode === "none" && !b.profile ? "" :
    `/OutputIntents[<</Type/OutputIntent/S/GTS_PDFX/OutputConditionIdentifier${pdfText(b.condition || "Custom")}/Info${pdfText(b.condition || "Custom")}/RegistryName(http://www.color.org)${profileId ? `/DestOutputProfile ${profileId} 0 R` : ""}>>]`;
  const tags = rendered.flatMap(({ r }) => r.tags);
  const figures = tags.filter((t) => t.role === "Figure");
  const facts = {
    pdfx: mode, tagged: b.tagged === true, language: b.tagged ? b.language || "en" : undefined, title: b.title, pages: b.pages.length,
    hasTrimBox: b.pages.length > 0, hasOutputIntent: mode !== "none", iccEmbedded: false,
    substitutedFonts: [...fonts.substituted], missingGlyphs: [...fonts.missingGlyphs],
    usesRgb: colors.usesRgb, transparency, lowResolution: lowResolution.length,
    headingLevels: tags.filter((t) => /^H[1-6]$/.test(t.role)).map((t) => Number(t.role[1])),
    figures: figures.length, figuresWithoutAlt: figures.filter((t) => (t.alt ?? "").trim() === "").length, taggedItems: tags.length,
  };
  const pdfua = validatePdfUa(facts);
  // The file says it is PDF/UA only when nothing we can check speaks against it.
  const saysUa = pdfua.conformant && facts.missingGlyphs.length === 0;
  const xmp = mode === "none" && !b.tagged ? "" : `/Metadata ${file.stream(
    "/Type/Metadata/Subtype/XML",
    `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/" xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/" xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `${mode === "none" ? "" : `<pdfxid:GTS_PDFXVersion>${PDFX_NAME[mode]}</pdfxid:GTS_PDFXVersion><pdfx:GTS_PDFXVersion>${PDFX_NAME[mode]}</pdfx:GTS_PDFXVersion>`}${saysUa ? "<pdfuaid:part>1</pdfuaid:part>" : ""}` +
    `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(b.title)}</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
    false,
  )} 0 R`;
  file.set(root, `<</Type/Catalog/Pages ${pagesNode} 0 R${outlines}${tagged}${intent}${xmp}>>`);
  file.set(
    info,
    `<</Title${pdfText(b.title)}${b.author ? `/Author${pdfText(b.author)}` : ""}${b.subject ? `/Subject${pdfText(b.subject.slice(0, 2000))}` : ""}/Producer(OpenDesigner)/Creator(OpenDesigner)/CreationDate(${pdfDate(b.created)})/ModDate(${pdfDate(b.created)})` +
    `${mode === "none" ? "" : `/GTS_PDFXVersion(${PDFX_NAME[mode]})/Trapped/False`}>>`,
  );

  const header = mode === "x4" ? "%PDF-1.6\n" : mode === "none" ? "%PDF-1.7\n" : "%PDF-1.4\n";
  const bytes = await file.build(root, { info, fileId: b.docId ?? b.title, header });
  return {
    bytes,
    report: {
      pages: b.pages.length, pdfx: mode,
      substitutedFonts: [...fonts.substituted], missingGlyphs: [...fonts.missingGlyphs],
      embeddedFonts: b.faces.length, spots: [...colors.spots],
      usesRgb: colors.usesRgb, usesCmyk: colors.usesCmyk, transparency, transparencyFlattened: baked, flattened: [...new Set(flattened)], lowResolution,
      fontBytesSaved: fonts.subsetBytes,
      validation: { pdfx: validatePdfX(facts), pdfua },
    },
  };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
