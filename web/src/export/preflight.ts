import { META_LINK, webAddress } from "@/store/webLink";
import { BUILTIN_FAMILY } from "@/export/printPdf";
import type { NodeLite, PageLite, SceneState } from "@/store/types";
import { CATALOGS } from "@/i18n";
import { interpolate } from "@/i18n/core";
import { drawnStyles, mainFamily, placeTextLines, type MeasureText } from "@/renderer/text";
import { headOf } from "@/store/threads";
import { layerDisplayName } from "@/store/layerName";
import { resolveScene } from "@/store/variables";
import { outdatedContents } from "@/tools/contents";
import { readTable } from "@/tools/tableOps";
import { isLeftPage } from "@/store/masters";
import type { PdfReport, PdfXMode } from "@/pdf/write/pdfDocument";

// PREFLIGHT: what a print shop's checker would flag, as far as this editor can see it. Two parts:
//  - `preflightScene` reads the document (no export needed): fonts, overset text, bleed, colour mode,
//    layers, unsized pages;
//  - `preflightReport` reads what the PDF writer actually did (images' resolution, glyphs a font
//    lacks, effects it could not reproduce, transparency under X-1a/X-3, RGB in a CMYK-only mode).
// It is a checklist of known problems, NOT a PDF/X validator: a clean preflight is not a guarantee.

export type Severity = "error" | "warning" | "info";
export interface PreflightIssue {
  severity: Severity; code: string; message: string; nodeId?: string; pageId?: string;
  /** The message as a template of the interface catalogs (`{name}` placeholders) with its values; `message` is the English result. */
  key?: string; args?: Record<string, string | number>;
  /** `key` has plural forms counted by `args.n`. */
  plural?: boolean;
}

// The names a new publication is given, which nobody means as a title. A document is named in the language
// of the interface, so the name is looked up in every catalog that is loaded.
const PUBLICATION_NAMES = ["Untitled publication", "Untitled book", "Untitled magazine", "Untitled report"];
function isTemplateName(name: string): boolean {
  const base = name.trim().replace(/\s+\d+$/, "");
  if (/^untitled\b/i.test(base)) return true;
  return Object.values(CATALOGS).some((c) => PUBLICATION_NAMES.some((k) => c[k] === base));
}

/** What the publishing templates print at the top of every page, and the cover text it repeats (templates/publishing.ts). */
export const TEMPLATE_RUNNING_HEADS: Readonly<Record<string, string>> = {
  "The Title of the Book": "The Title of the Book",
  "MAGAZINE · AUTUMN": "MAGAZINE",
  "Annual Report 2026": "Annual Report",
};

/** The message fields of an issue: English text for exports and tests, the template and values for the panel. */
function msg(key: string, args?: Record<string, string | number>, plural = false): Pick<PreflightIssue, "message" | "key" | "args" | "plural"> {
  const text = plural ? ((args?.n ?? 0) === 1 ? PLURAL_EN[key]![0] : PLURAL_EN[key]![1]) : key;
  return { message: interpolate(text, args), key, ...(args ? { args } : {}), ...(plural ? { plural } : {}) };
}
const PLURAL_EN: Record<string, [string, string]> = {
  "{n} pages have no bleed; artwork that reaches the edge may show white slivers when trimmed.": ["{n} page has no bleed; artwork that reaches the edge may show white slivers when trimmed.", "{n} pages have no bleed; artwork that reaches the edge may show white slivers when trimmed."],
  "{n} image could not be read and is drawn as a placeholder.": ["{n} image could not be read and is drawn as a placeholder.", "{n} images could not be read and are drawn as placeholders."],
  "{n} uploaded font could not be read.": ["{n} uploaded font could not be read.", "{n} uploaded fonts could not be read."],
  "{n} object uses blur or inner-shadow effects the PDF cannot reproduce (drop shadows are drawn hard-edged).": ["{n} object uses blur or inner-shadow effects the PDF cannot reproduce (drop shadows are drawn hard-edged).", "{n} objects use blur or inner-shadow effects the PDF cannot reproduce (drop shadows are drawn hard-edged)."],
};

export interface PreflightOptions { pdfx?: PdfXMode; bleed?: boolean; marks?: boolean;
  /** The check beside the canvas, while the document is being made: no export is under way. */
  live?: boolean;
}

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+)$/i;

/** The families the texts are drawn in, their styles included, that the document does not hold, each with the first text that uses it. */
export function missingFamilies(scene: SceneState): Map<string, NodeLite> {
  const uploaded = new Set(Object.values(scene.fonts).map((f) => f.family.toLowerCase()));
  const out = new Map<string, NodeLite>();
  for (const n of resolveScene(scene).nodes.values()) {
    // Notes and master items repeated on a page are drawn like the text they come from.
    const own = n.fromMaster ? undefined : scene.nodes.get(n.id);
    if (!own || !n.text) continue;
    for (const style of drawnStyles(n.text)) {
      const fam = mainFamily(style);
      // The app's own font is embedded from the copy that ships with it (export/printPdf.ts).
      if (GENERIC.test(fam) || fam.toLowerCase() === BUILTIN_FAMILY.toLowerCase() || uploaded.has(fam.toLowerCase()) || out.has(fam)) continue;
      out.set(fam, own);
    }
  }
  return out;
}

const WHITE_OR_NONE = (n: NodeLite): boolean => n.kind !== "image" && n.fills.every((f) => !f.gradient && !f.image && (f.a === 0 || (f.r === 1 && f.g === 1 && f.b === 1)));

/** The first thing on a page with a bleed that reaches the edge of the paper and stops there. White on white paper leaves no sliver. */
function stopsAtTrim(scene: SceneState, page: PageLite): NodeLite | undefined {
  const b = page.bleed ?? 0, W = page.width ?? 0, H = page.height ?? 0;
  if (!(b > 0 && W > 0 && H > 0)) return undefined;
  // The edges in the fold of facing pages are not trimmed. A master serves both sides.
  const facing = scene.settings?.facingPages === true, left = isLeftPage(scene, page);
  const outerLeft = !facing || (left && !page.isMaster), outerRight = !facing || (!left && !page.isMaster);
  const short = (past: number) => past >= -0.5 && past < b - 0.5;
  for (const n of scene.nodes.values()) {
    if (n.parentId !== page.id || !n.visible || n.rotation % 360 !== 0 || !(n.kind === "rect" || n.kind === "image" || n.kind === "frame") || WHITE_OR_NONE(n)) continue;
    // Off the paper altogether, as something put aside is.
    if (n.x >= W || n.y >= H || n.x + n.width <= 0 || n.y + n.height <= 0) continue;
    if (short(-n.y) || short(n.y + n.height - H) || (outerLeft && short(-n.x)) || (outerRight && short(n.x + n.width - W))) return n;
  }
  return undefined;
}

/** The regular page a node is on, however deep. */
function pageFinder(scene: SceneState): (n: NodeLite) => string | undefined {
  const pages = new Set(scene.pages.filter((p) => !p.isMaster).map((p) => p.id));
  return (n) => {
    for (let c: NodeLite | undefined = n, g = 0; c && g < 64; c = scene.nodes.get(c.parentId), g++) if (pages.has(c.parentId)) return c.parentId;
    return undefined;
  };
}

/**
 * The contents, index or endnotes that no longer say what the book says. Of the document itself, never of the scene as
 * it is drawn, which the exports hand to `preflightScene`: there a story is already dealt out to its frames.
 */
export function preflightContents(document: SceneState): PreflightIssue[] {
  const pageIdOf = pageFinder(document);
  return outdatedContents(document).map(({ kind, node }) => ({
    severity: "warning", code: `outdated-${kind}`, nodeId: node.id, pageId: pageIdOf(node), ...msg('"{name}" no longer matches the book: a page number, a title or an entry has changed. Update it before you export.', { name: layerDisplayName(node) }),
  }));
}

export function preflightScene(scene: SceneState, opts: PreflightOptions = {}, measure?: MeasureText): PreflightIssue[] {
  const out: PreflightIssue[] = [];
  const x = (opts.pdfx ?? "none") !== "none";
  const pageIdOf = pageFinder(scene);

  // Fonts that are not uploaded cannot be embedded: the PDF falls back to a standard face.
  for (const [fam, n] of missingFamilies(scene)) {
    out.push({
      severity: x ? "error" : "warning", code: "font-not-embedded", nodeId: n.id, pageId: pageIdOf(n),
      ...(x
        ? msg('Font "{font}" is not uploaded to the document, so it cannot be embedded: the PDF uses a standard face instead. PDF/X requires every font embedded.', { font: fam })
        : msg('Font "{font}" is not uploaded to the document, so it cannot be embedded: the PDF uses a standard face instead.', { font: fam })),
    });
  }

  // A book still called "Untitled...": the name becomes the title readers see in their library. Only for a
  // publication with something in it (a blank sheet just made was greeted with a warning), and only while the name is
  // the one the template gave it.
  if (scene.nodes.size > 0 && scene.settings?.vertical === "publishing" && !scene.settings.book?.title?.trim() && isTemplateName(scene.name)) {
    out.push({ severity: "warning", code: "book-untitled", ...msg('This publication has no title of its own: an EPUB or a PDF made from it is titled "{name}". Rename the document, or give it a title in Book metadata.', { name: scene.name }) });
  }

  // The cover has its own title and the running head still prints the template's on every page: it lives on the
  // master, so nobody meets it while writing. Said only once the cover's was changed: a fresh template is in step.
  if (scene.settings?.vertical === "publishing") {
    const masters = new Set(scene.pages.filter((p) => p.isMaster && scene.pages.some((q) => q.masterId === p.id)).map((p) => p.id));
    const texts = [...scene.nodes.values()].filter((n) => n.kind === "text" && n.text);
    for (const n of texts) {
      const cover = masters.has(n.parentId) ? TEMPLATE_RUNNING_HEADS[n.text!.content] : undefined;
      if (!cover || texts.some((o) => o.text!.content === cover && pageIdOf(o) !== undefined)) continue;
      out.push({ severity: "warning", code: "running-head-template", nodeId: n.id, pageId: n.parentId, ...msg('The top of the pages still prints "{text}", from the template. Change it on the master page.', { text: n.text!.content }) });
    }
  }

  // A story longer than its frames. Only the scene as it is drawn knows (store/threads.ts, store/columns.ts); an export
  // is given that one already, the live check the document. The warning leads to the last frame, where the text is cut,
  // and names the first, which holds how it begins.
  const flowed = [...scene.nodes.values()].some((n) => n.overset) ? scene : resolveScene(scene);
  for (const n of flowed.nodes.values()) {
    if (!n.overset || !n.visible || n.fromMaster) continue;
    const own = scene.nodes.get(n.id) ?? scene.nodes.get(n.id.split("#c")[0]!) ?? n;
    out.push({ severity: "warning", code: "overset-story", nodeId: own.id, pageId: pageIdOf(own), ...msg('The text "{name}" has more text than its frames hold: the rest is not printed.', { name: layerDisplayName(scene.nodes.get(headOf(scene, own.id)) ?? own) }) });
  }

  // Text that does not fit its frame (threaded frames are laid out as a story, so they are not judged here).
  if (measure) {
    for (const own of scene.nodes.values()) {
      if (own.kind !== "text" || !own.text || own.meta?.["text.next"] || own.meta?.["text.prev"] || own.meta?.["text.columns"]) continue;
      // With pictures or tables anchored in it, as it is drawn: they take room too.
      const n = own.text.content.includes("[@") ? flowed.nodes.get(own.id) ?? own : own;
      if (!n.text) continue;
      const lines = placeTextLines((s) => measure(s, n.text!.style), n, (st) => (s) => measure(s, st));
      const last = lines[lines.length - 1];
      if (last && last.y > n.y + n.height + n.text.style.fontSize * 0.3) {
        out.push({ severity: "warning", code: "overset", nodeId: n.id, pageId: pageIdOf(n), ...msg('Text in "{name}" does not fit its frame; it runs past the bottom.', { name: layerDisplayName(n) }) });
      }
    }
  }

  // A table longer or wider than its page: rows and columns added past the edge are simply not there in the PDF.
  for (const n of scene.nodes.values()) {
    if (n.kind !== "group" || n.fromMaster) continue;
    const page = scene.pages.find((p) => p.id === n.parentId && !p.isMaster);
    const t = page?.height ? readTable(scene, n.id) : null;
    // The cells are in the group's space: a table that was moved has its place in the group's x and y.
    if (t && t.group.y + t.y + t.rows.reduce((a, b) => a + b, 0) > page!.height! + (page!.bleed ?? 0) + 0.5) {
      out.push({ severity: "warning", code: "table-off-page", nodeId: n.id, pageId: page!.id, ...msg('Table "{name}" runs past the bottom of its page; the rows below the edge are not printed.', { name: n.name }) });
    }
    if (t && page!.width && t.group.x + t.x + t.cols.reduce((a, b) => a + b, 0) > page!.width + (page!.bleed ?? 0) + 0.5) {
      out.push({ severity: "warning", code: "table-off-side", nodeId: n.id, pageId: page!.id, ...msg('Table "{name}" runs past the side of its page; the columns beyond the edge are not printed.', { name: n.name }) });
    }
  }

  const pages = scene.pages.filter((p) => !p.isMaster);
  for (const p of pages) {
    if (!(p.width && p.height)) out.push({ severity: "warning", code: "page-unsized", pageId: p.id, ...msg('Page "{name}" has no size; it is exported as the bounds of what is drawn on it.', { name: p.name }) });
  }
  // Said once: a book has as many pages without a bleed as it has pages, and they hid every other warning.
  const bare = opts.bleed || opts.marks ? pages.filter((p) => p.width && p.height && !p.bleed) : [];
  if (bare.length > 0) {
    out.push({ severity: "warning", code: "no-bleed", pageId: bare[0]!.id, ...(bare.length === 1
      ? msg('Page "{name}" has no bleed; artwork that reaches the edge may show white slivers when trimmed.', { name: bare[0]!.name })
      : msg("{n} pages have no bleed; artwork that reaches the edge may show white slivers when trimmed.", { n: bare.length }, true)) });
  }

  // Not said of a PDF for the screen, which is cut at the paper.
  if (opts.bleed || opts.marks || opts.live) {
    for (const p of scene.pages) {
      const n = stopsAtTrim(scene, p);
      if (n) out.push({ severity: "warning", code: "stops-at-trim", nodeId: n.id, pageId: p.id, ...msg('"{name}" stops at the edge of the paper: take it on to the end of the bleed, or a white sliver may show when trimmed.', { name: layerDisplayName(n) }) });
    }
  }

  if (scene.layers.some((l) => l.noPrint)) {
    const names = scene.layers.filter((l) => l.noPrint).map((l) => l.name).join(", ");
    out.push({ severity: "info", code: "no-print-layer", ...msg("Layers that do not print: {names}.", { names }) });
  }
  if (scene.layers.some((l) => l.hidden)) out.push({ severity: "info", code: "hidden-layer", ...msg("Hidden layers are not exported.") });

  if (x && scene.settings?.colorMode !== "cmyk" && (opts.pdfx === "x1a")) {
    out.push({ severity: "info", code: "convert-cmyk", ...msg(scene.settings?.iccProfileAsset
      ? "PDF/X-1a is CMYK only: RGB colours are converted through the document's ICC profile."
      : "PDF/X-1a is CMYK only: RGB colours are converted with the plain device conversion (no ICC profile is applied).") });
  }
  if (x && !scene.settings?.iccProfile && !scene.settings?.iccProfileAsset) {
    out.push({ severity: "warning", code: "no-condition", ...msg('No output condition (ICC profile name) is set in Swatches and colour mode; the output intent will read "Custom".') });
  }
  for (const n of scene.nodes.values()) {
    const mode = n.meta?.["overprint"];
    if (!mode || n.fromMaster) continue;
    const white = (f: { r: number; g: number; b: number } | undefined) => !!f && f.r >= 0.995 && f.g >= 0.995 && f.b >= 0.995;
    if (((mode === "fill" || mode === "both") && white(n.fills[0])) || ((mode === "stroke" || mode === "both") && white(n.strokes[0]?.color))) {
      out.push({ severity: "warning", code: "overprint-white", nodeId: n.id, pageId: pageIdOf(n), ...msg('"{name}" overprints white: it will not show on press (white knocks nothing out).', { name: layerDisplayName(n) }) });
    }
  }
  if (x && (opts.pdfx === "x1a" || opts.pdfx === "x3")) {
    const total = Object.values(scene.variables).filter((v) => v.swatch && v.cmyk && !v.spotName && Math.round((v.cmyk.c + v.cmyk.m + v.cmyk.y + v.cmyk.k) * 100) > 300);
    if (total.length > 0) out.push({ severity: "warning", code: "ink-limit", ...msg("Total ink over 300% in: {names}.", { names: total.map((v) => v.name).join(", ") }) });
  }
  for (const n of scene.nodes.values()) {
    const typed = n.meta?.[META_LINK] ?? "";
    if (!n.visible || n.fromMaster || webAddress(typed) !== null) continue;
    out.push({ severity: "warning", code: "bad-link", nodeId: n.id, pageId: pageIdOf(n), ...msg('"{name}" leads to "{address}", which is not an address: the link is left out of the files.', { name: layerDisplayName(n), address: typed.length > 60 ? `${typed.slice(0, 60)}…` : typed }) });
  }
  const spots = Object.values(scene.variables).filter((v) => v.swatch && v.spotName);
  if (spots.length > 0) out.push({ severity: "info", code: "spot-colours", ...msg("Spot colours become separations: {names}.", { names: [...new Set(spots.map((s) => s.spotName))].join(", ") }) });
  return out;
}

/** What the writer found while writing the file. */
export function preflightReport(report: PdfReport, opts: PreflightOptions = {}, missingImages = 0, missingFonts = 0): PreflightIssue[] {
  const out: PreflightIssue[] = [];
  const x = (opts.pdfx ?? "none") !== "none";
  for (const l of report.lowResolution) out.push({ severity: x ? "error" : "warning", code: "low-resolution", ...msg('An image on "{page}" prints at {ppi} ppi (under 150).', { page: l.page, ppi: l.ppi }) });
  // One line per font, its characters together: a paragraph of Greek used to be thirty lines of one character each.
  const lacking = new Map<string, string[]>();
  for (const g of report.missingGlyphs) {
    const cut = g.indexOf(": ");
    const font = cut < 0 ? "" : g.slice(0, cut);
    lacking.set(font, [...(lacking.get(font) ?? []), cut < 0 ? g : g.slice(cut + 2)]);
  }
  for (const [font, chars] of lacking) {
    const glyphs = chars.slice(0, 24).join(" ") + (chars.length > 24 ? " …" : "");
    out.push({ severity: "warning", code: "missing-glyph", ...msg("{font} cannot write these characters: {glyphs}.", { font, glyphs }) });
  }
  if (missingImages > 0) out.push({ severity: "error", code: "missing-image", ...msg("{n} image could not be read and is drawn as a placeholder.", { n: missingImages }, true) });
  if (missingFonts > 0) out.push({ severity: "warning", code: "font-unreadable", ...msg("{n} uploaded font could not be read.", { n: missingFonts }, true) });
  if (report.transparency && (opts.pdfx === "x1a" || opts.pdfx === "x3")) out.push({ severity: "error", code: "transparency", ...msg("{mode} does not allow transparency (opacity, blend modes); this file uses it. Use PDF/X-4 or flatten.", { mode: opts.pdfx === "x1a" ? "PDF/X-1a" : "PDF/X-3" }) });
  if (report.usesRgb && opts.pdfx === "x1a") out.push({ severity: "error", code: "rgb", ...msg("RGB content remains (images); PDF/X-1a is CMYK only.") });
  if (report.transparencyFlattened && (opts.pdfx === "x1a" || opts.pdfx === "x3")) out.push({ severity: "warning", code: "transparency-flattened", ...msg("Opacity was flattened onto white paper for {mode}: translucent areas print lighter than on screen.", { mode: opts.pdfx === "x1a" ? "PDF/X-1a" : "PDF/X-3" }) });
  if (report.flattened.length > 0) out.push({ severity: "warning", code: "effects", ...msg("{n} object uses blur or inner-shadow effects the PDF cannot reproduce (drop shadows are drawn hard-edged).", { n: report.flattened.length }, true) });
  return out;
}

export const hasErrors = (issues: readonly PreflightIssue[]) => issues.some((i) => i.severity === "error");
