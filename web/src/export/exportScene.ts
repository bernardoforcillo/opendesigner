import { errorText } from "@/rpc/errorText";
import { expandInstances, fileScene } from "@/export/expand";
import { writtenScene } from "@/store/variables";
import { documentLanguage } from "@/store/documentLanguage";
import { sayUntilNextChange } from "@/store/passingNotice";
import { useScene } from "@/store/store";
import { fontString } from "@/renderer/text";
import { assetUrl } from "@/rpc/assets";
import type { ImageSource } from "@/renderer/canvasRenderer";
import type { NodeLite, PageLite, SceneState } from "@/store/types";
import { layerDisplayName } from "@/store/layerName";
import { headOf } from "@/store/threads";
import { NodeMap } from "@/store/nodeMap";
import { isReachableFrom } from "@/store/tree";
import { apart, exportRegion, type ExportRegion, type ExportScope } from "@/export/region";
import { fontsReady } from "@/export/fontsReady";
import { loadWebFonts } from "@/export/webFonts";
import { buildHtml } from "@/export/htmlExport";
import { pageImageAlts, pageReadingText } from "@/export/readingText";
import { buildIdml } from "@/export/idml";
import { buildPptx, type PptxImage } from "@/export/pptx";
import { buildEpub, type EpubPage } from "@/export/epub";
import { NothingToFlowError, buildReflowEpub, buildReflowHtml, type ReflowImage } from "@/export/epubReflow";
import { encodePng } from "@/export/rawPng";
import { dataUrlBytes } from "@/pdf/write/pdfImages";
import { nodesToEps } from "@/export/eps";
import { nodesToSvg, type MeasureText, type ResolveImageHref } from "@/export/svg";
import { canvasToPngBlob, renderRegionToCanvas, type ExportScale } from "@/export/png";
import { hasErrors, preflightReport, preflightContents, preflightScene, type PreflightIssue } from "@/export/preflight";
import { buildPackage } from "@/export/packageForPrint";
import { buildDocumentPdf, buildRegionPdf, canvasRasterize, imageHashes, regionUnit, type PrintPdfOptions } from "@/export/printPdf";
import type { Rasterize } from "@/pdf/write/pdfImages";
import { currentT, refText } from "@/i18n";
import { limitList } from "@/i18n/limits";

// EXPORT — the command.
//
// Why CLIENT SIDE. The original design had `ExportImage` as a
// server-stream RPC with progress. For a LOCAL editor it is the wrong shape: the
// browser already has the scene and already has the renderer that draws it: sending the
// document to Go, redrawing it there with a second renderer and bringing back
// the bytes would add a network round trip and -- above all -- a SECOND
// implementation of the drawing, destined to diverge from the one the user
// sees on screen. Export would be the only function of the app that does not show
// what the canvas shows. Progress, then, makes sense on a rendering that takes
// minutes, not on a canvas that draws in a frame.
//
// So: no `ExportImage` in the proto, no route on the server, no
// half-way path. The PNG goes through an offscreen canvas (export/png.ts) and
// the SVG through a pure generator (export/svg.ts).

// "pdf" is a real PDF written by pdf/write: vector, fonts embedded, images as the original bytes,
// CMYK/spot paints kept, the document's pages and boxes. It draws from the same nodes as the SVG.
// "eps" is Encapsulated PostScript Level 2 (export/eps.ts): vector shapes and text in base-14 fonts, no images.
export type ExportFormat = "png" | "svg" | "pdf" | "eps";

export interface ExportRequest {
  format: ExportFormat;
  scope: ExportScope;
  /** The page to export (default: the one on screen) -- how an agent exports a page without moving the editor. */
  pageId?: string;
  /** For a selection export: these nodes instead of the editor's selection. */
  nodeIds?: readonly string[];
  // Used only by the PNG: the SVG is vector, a "scale" means nothing.
  scale: ExportScale;
}

// The OUTER dependencies (canvas, encoding, saving, text measuring),
// injectable because none of the four exists in Node: it is what makes the path
// verifiable without a browser.
export interface ExportDeps {
  createCanvas?: () => HTMLCanvasElement;
  toPngBlob?: (canvas: HTMLCanvasElement) => Promise<Blob>;
  download?: (blob: Blob, filename: string) => void;
  // PDF only: how to rasterize an image the writer cannot place as it is (alpha PNG, WebP...).
  rasterize?: Rasterize;
  measure?: MeasureText;
  // PDF only: the bytes of a font file that ships with the app (export/printPdf.ts::BUILTIN_FAMILY).
  loadBuiltinFont?: (url: string) => Promise<Uint8Array | null>;
  // The bytes of an asset as a data URI. Injectable like the others: it needs `fetch`
  // and `FileReader`, which are not there in a test. BOTH formats use it --
  // the SVG to embed them, the PNG to decode and draw them.
  loadAssetDataUrl?: (docId: string, hash: string) => Promise<string | null>;
  // How to go from those bytes to something `drawImage` can draw, for the
  // PNG. Injectable because it needs `new Image()` and a real decode.
  decodeImage?: (dataUrl: string) => Promise<HTMLImageElement | null>;
}

// The reasons an export wrote nothing, in the reader's language (functions: the language can change while the editor is open).
const nothingSelected = () => currentT().t("Nothing to export: select something, or export the whole page.");
const emptyPage = () => currentT().t("Nothing to export: the page is empty.");
const everyPageEmpty = () => currentT().t("Nothing to export: every page is empty.");
const nothingToFlow = () => currentT().t("Nothing to export: the document has no text or images yet.");
/** What an earlier export said (a failure, a warning) is not about this one: the banner starts empty. */
const clearNotice = () => { if (useScene.getState().notice !== null) useScene.setState({ notice: null }); };
const noPages = () => currentT().t("Nothing to export: the document has no pages.");
const exportFailed = (reason: string) => currentT().t("The export failed: {reason}", { reason });

// The characters Windows does not accept in a file name (other systems
// forbid fewer, so this set is fine everywhere), plus control
// characters. The document name is written by the user and may contain them.
const ILLEGAL_IN_FILENAME = /[\\/:*?"<>|\x00-\x1f]/g;

// Spaces, hyphens and dots at the START or END: a name ending with a dot
// is invalid on Windows, one starting with a dot is a hidden file on
// Unix, and hyphens at the ends are almost always the leftover of the characters
// just removed (a document named "///" would give "---").
const TRIM_FROM_FILENAME = /^[-\s.]+|[-\s.]+$/g;

const FALLBACK_NAME = "opendesigner";

/**
 * The file name proposed for the download: the document's name -- for a selection
 * the layer's, see selectionName --, the scale if it is not 1x, and the extension.
 *
 * The scale suffix is the one design editors use (`@2x`), and it serves
 * one concrete thing: exporting the same document at two scales must not
 * produce two files with the same name.
 */
export function exportFileName(name: string, req: ExportRequest): string {
  const base =
    name.replace(ILLEGAL_IN_FILENAME, "-").replace(TRIM_FROM_FILENAME, "") || FALLBACK_NAME;
  const scale = req.format === "png" && req.scale !== 1 ? `@${req.scale}x` : "";
  return `${base}${scale}.${req.format}`;
}

const MAX_NAME = 80;

/**
 * What a file made from some layers is called: the layer's name, and "+2" when two more come with it. They were
 * all "<document>-selection", so ten icons exported one by one gave ten files with one name.
 */
export function selectionName(scene: SceneState, ids: readonly string[]): string {
  const n = scene.nodes.at(ids[0]);
  // A text nobody renamed goes by what it says, as in the Layers panel.
  const own = n?.kind === "text" && n.name === "Text" ? n.text?.content.split("\n")[0] : n?.name;
  return `${own?.trim().slice(0, MAX_NAME) || scene.name}${ids.length > 1 ? ` +${ids.length - 1}` : ""}`;
}

/** The sheet of a sized page as a rectangle at the origin, or null for an unbounded page. */
export function sheetOf(page: PageLite | undefined, bleed = false): { x: number; y: number; width: number; height: number } | null {
  const w = page?.width ?? 0, h = page?.height ?? 0;
  if (!(w > 0) || !(h > 0)) return null;
  const b = bleed ? page?.bleed ?? 0 : 0;
  return { x: -b, y: -b, width: w + 2 * b, height: h + 2 * b };
}

/**
 * The page on screen as a picture, asked with no scale to choose. A sheet is measured in points, 72 to the inch: one
 * pixel for each makes an A3 poster 842 px wide, blurred wherever it is opened, so it is drawn at twice that. A page
 * with no size is measured in pixels already.
 */
export function exportPageImage(format: "png" | "svg", deps: ExportDeps = {}): Promise<boolean> {
  const { scene, currentPageId } = useScene.getState();
  const sheet = format === "png" && sheetOf(scene?.pages.find((p) => p.id === currentPageId)) !== null;
  return runExport({ format, scope: "page", scale: sheet ? 2 : 1 }, deps);
}

/** `scene` reduced to the nodes that hang from page `pageId` (master copies included). */
function onPage(scene: SceneState, pageId: string): SceneState {
  const own = [...scene.nodes.values()].filter((n) => isReachableFrom(scene, n.id, pageId));
  return { ...scene, nodes: NodeMap.from(own.map((n) => [n.id, n] as const)) };
}

/**
 * Hands the blob to the user as a download.
 *
 * The anchor really enters the document before the click: in some browsers a detached
 * element does not trigger the download. The URL is let go of ten seconds
 * later, as for the code packages (dev/zip.ts): the download starts after the click, and a browser that
 * is slow to begin a big file would find nothing at an address already closed.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * The text measure for the SVG, taken from a real canvas.
 *
 * It is the SAME measure the canvas uses to wrap (`ctx.measureText` with
 * `ctx.font` set by `fontString`), so the exported SVG breaks lines
 * exactly where the screen breaks them. Approximating it here -- so many pixels per
 * character -- would give a file that resembles the document without being it.
 */
export function canvasMeasure(createCanvas: () => HTMLCanvasElement): MeasureText {
  const ctx = createCanvas().getContext("2d");
  if (!ctx) throw new Error("the export canvas's 2D context is not available");
  return (text, style) => {
    ctx.font = fontString(style);
    return ctx.measureText(text).width;
  };
}

function defaultCanvas(): HTMLCanvasElement {
  return document.createElement("canvas");
}

// `charset=utf-8` is not decorative: without it, an SVG file with accented
// text opened by a browser is interpreted as latin-1.
const SVG_MIME = "image/svg+xml;charset=utf-8";

/**
 * The bytes of an asset as a `data:` URI, taken from the route that serves them.
 *
 * It goes through the ORIGINAL BYTES and not through a canvas re-encoding: a JPEG
 * rewritten as PNG would change size and (for a lossy image) quality,
 * inside a file the user exports precisely to hand it to someone else.
 * The decoded image in the renderer's cache is of no use here: what
 * is needed is the bytes, and the response almost always comes from the browser's
 * HTTP cache (the route is `immutable`).
 */
export async function fetchAssetDataUrl(docId: string, hash: string): Promise<string | null> {
  const res = await fetch(assetUrl(docId, hash));
  if (!res.ok) return null;
  const blob = await res.blob();
  return await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    // An unreadable asset does not make the export fail: it becomes a placeholder, as
    // on the canvas.
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/**
 * A data URI into a drawable element. It NEVER throws: an asset that does not
 * decode is a missing image, not a failed export.
 *
 * Null dimensions count as failure for the same reason as the renderer's
 * cache: some browsers emit `load` on unreadable bytes, and drawing
 * that element produces no pixels -- better the placeholder than nothing.
 */
export function decodeDataUrl(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

// The region's assets, RESOLVED and AWAITED: the hrefs for the SVG, the decoded
// images for the PNG, and how many image nodes will remain a placeholder.
interface ResolvedAssets {
  href: ResolveImageHref;
  images: ImageSource;
  missing: number;
}

// No image for that hash. It NEVER returns "loading": the export has already
// waited, so every node is either drawn or placeholder -- not "arriving".
const NO_IMAGE = { status: "missing", image: null } as const;

/**
 * Resolves the image nodes' assets in advance, for both formats.
 *
 * BEFORE and not during, for two different and equally binding reasons.
 * `nodesToSvg` is a PURE, synchronous function and must stay so -- it is what
 * makes the markup's correctness verifiable on paper. And `drawScene` is
 * SYNCHRONOUS by construction (it runs in a render loop): if the images are not
 * already ready when it starts drawing, it draws the placeholder and there is no
 * second round. Taking the pixels from the renderer's cache -- which fills itself
 * when it can -- would mean the same document exported twice
 * gives two different files depending on what this session has already seen
 * go by: exporting right after opening would give the placeholder's crosses, exporting
 * a second later the photographs. Here the bytes are asked for and AWAITED, always,
 * and the images' source is LOCAL to this export.
 *
 * Hashes are deduplicated: the same image used by ten nodes is downloaded
 * (and decoded) only once. Decoding is done only by the PNG: for the SVG the
 * bytes are enough as they are, and it is also the reason the SVG embeds the
 * ORIGINAL file instead of a re-encoding.
 */
async function resolveAssets(
  nodes: readonly NodeLite[],
  docId: string,
  format: ExportFormat,
  deps: ExportDeps,
): Promise<ResolvedAssets> {
  const load = deps.loadAssetDataUrl ?? fetchAssetDataUrl;
  const decode = deps.decodeImage ?? decodeDataUrl;
  const imageNodes = nodes.filter((n) => n.kind === "image");
  // Photos used as a fill or a stroke too: only image layers were asked for, and a shape filled with one came out flat.
  const paints = nodes.flatMap((n) => [...n.fills, ...n.strokes.map((s) => s.color)].map((f) => f.image?.assetHash ?? ""));
  const hashes = [...new Set([...imageNodes.map((n) => n.image?.assetHash ?? ""), ...paints].filter((h) => h !== ""))];

  const uris = new Map<string, string>();
  const decoded = new Map<string, HTMLImageElement>();
  await Promise.all(
    hashes.map(async (hash) => {
      try {
        const uri = await load(docId, hash);
        if (uri === null) return;
        uris.set(hash, uri);
        if (format !== "png") return;
        const img = await decode(uri);
        if (img) decoded.set(hash, img);
      } catch {
        // An asset that does not download is a MISSING image, not a failed
        // export: the document really contains a broken reference, and the
        // file shows it instead of not existing.
      }
    }),
  );

  // NODES are counted and not hashes: it is what the user sees missing from the
  // file, and it is also the only way to count nodes whose hash is empty -- which
  // have nothing to ask for and still remain a placeholder.
  const ok = format === "png" ? decoded : uris;
  const missing = imageNodes.filter((n) => !ok.has(n.image?.assetHash ?? "")).length;

  return {
    href: (hash) => uris.get(hash) ?? null,
    images: {
      get: (_docId, hash) => {
        const img = decoded.get(hash);
        return img ? { status: "ready", image: img } : NO_IMAGE;
      },
    },
    missing,
  };
}

/** What is said when the file comes out with holes. */
function missingImagesNotice(count: number): string {
  return currentT().tn("{n} images were not included: their files are not reachable, and placeholders take their place", count);
}

// The file's bytes. The two roads are truly different -- the PNG goes through a
// canvas and an asynchronous encoding, the SVG through a pure function -- and keeping them
// in two readable branches instead of a nested ternary is all the advantage
// of this function.
async function exportBlob(
  region: ExportRegion,
  req: ExportRequest,
  deps: ExportDeps,
  createCanvas: () => HTMLCanvasElement,
  measure: MeasureText,
  assets: ResolvedAssets,
  scene: SceneState,
): Promise<Blob> {
  if (req.format === "png") {
    // Images come from here and NOT from the renderer's cache: they are already
    // decoded and already awaited, so the drawing is deterministic.
    const canvas = renderRegionToCanvas(region, req.scale, createCanvas, assets.images);
    return (deps.toPngBlob ?? canvasToPngBlob)(canvas);
  }
  return new Blob([svgMarkup(region, measure, assets, scene)], { type: SVG_MIME });
}

// The SVG markup of a region.
function svgMarkup(region: ExportRegion, measure: MeasureText, assets: ResolvedAssets, scene: SceneState): string {
  return nodesToSvg(region.nodes, region.bounds, measure, assets.href, Object.values(scene.fonts).map((f) => f.family), scene.nodes);
}

/**
 * Runs an export. Returns `false` (without downloading anything) when there is
 * nothing to export or when something goes wrong: in both cases the reason
 * ends up in `notice`, the store's informational channel.
 *
 * It goes through `notice` and not `lastError`: no change was undone --
 * export does not touch the document, and in fact it opens no gesture and
 * produces no op. It is the only function of the app that only reads the scene.
 */
export async function runExport(req: ExportRequest, deps: ExportDeps = {}): Promise<boolean> {
  const state = useScene.getState();
  const { scene: raw } = state;
  const selection = req.nodeIds ?? state.selection;
  const currentPageId = req.pageId ?? state.currentPageId;
  if (!raw) return false;
  // What is exported is what is drawn: variables resolved for each node's active mode, the
  // master page's content in place, and only the page on screen.
  const resolved = fileScene(raw);
  const scene = onPage(resolved, currentPageId ?? resolved.pages[0]?.id ?? "");
  clearNotice();

  const createCanvas = deps.createCanvas ?? defaultCanvas;
  try {
    // The text measure is built BEFORE the region, and for BOTH
    // formats: it serves not only to wrap the SVG, it serves to know how tall
    // the text is -- that is to size the region, therefore the PNG's
    // canvas too (see export/region.ts). It sits inside the try because building it
    // needs a 2D context, which may not exist: one more reason an
    // export can fail, and it goes through the channel of all the others.
    await fontsReady(scene);
    const measure = deps.measure ?? canvasMeasure(createCanvas);

    // A sized page exports as its sheet (see PageSetupDialog); an unbounded one as what is drawn on it.
    const page = resolved.pages.find((p) => p.id === (currentPageId ?? resolved.pages[0]?.id));
    const region = exportRegion(scene, selection, req.scope, measure, sheetOf(page));
    if (!region) {
      sayUntilNextChange(req.scope === "selection" ? nothingSelected() : emptyPage());
      return false;
    }

    const fileName = exportFileName(req.scope === "selection" ? selectionName(scene, selection) : scene.name, req);
    if (req.format === "pdf") {
      const pdf = await buildRegionPdf(scene, region, printDeps(deps, measure));
      (deps.download ?? downloadBlob)(new Blob([pdf.bytes as BlobPart], { type: PDF_MIME }), fileName);
      const holes = pdf.missingImages;
      if (holes > 0) useScene.setState({ notice: missingImagesNotice(holes) });
      return true;
    }
    if (req.format === "eps") {
      const { eps, warnings } = nodesToEps(apart(region.nodes), region.bounds, measure, scene.name, regionUnit(scene, region));
      (deps.download ?? downloadBlob)(new Blob([eps], { type: EPS_MIME }), fileName);
      if (warnings.length > 0) useScene.setState({ notice: currentT().t("EPS written with limits: {details}", { details: limitList(currentT(), warnings) }) });
      return true;
    }
    const assets = await resolveAssets(region.nodes, scene.id, req.format, deps);
    const blob = await exportBlob(region, req, deps, createCanvas, measure, assets, scene);
    (deps.download ?? downloadBlob)(blob, fileName);
    // The file is there and is the requested one, but it contains placeholders in place of
    // photographs: an export that succeeds HALFWAY and does not say so is the
    // worst way to fail, because the user finds out from someone else.
    if (assets.missing > 0) useScene.setState({ notice: missingImagesNotice(assets.missing) });
    return true;
  } catch (err) {
    const reason = errorText(err);
    useScene.setState({ notice: exportFailed(reason) });
    return false;
  }
}

// ---------------------------------------------------------------------------
// THE WHOLE DOCUMENT: every page, as one PDF (print dialog) or one EPUB (file).

export type DocumentExportFormat = "pdf" | "epub" | "epub-reflow" | "html" | "html-text" | "pptx" | "idml";

export interface DocumentExportDeps extends ExportDeps {
  now?: () => Date;
}

const EPUB_MIME = "application/epub+zip";
const PDF_MIME = "application/pdf";
const EPS_MIME = "application/postscript";
const IDML_MIME = "application/vnd.adobe.indesign-idml-package";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** The bytes of a font file that ships with the app, or null when it cannot be read. */
async function fetchBuiltinFont(url: string): Promise<Uint8Array | null> {
  if (typeof fetch !== "function") return null;
  try {
    const res = await fetch(url);
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } catch { return null; }
}

function printDeps(deps: ExportDeps, measure: MeasureText) {
  return { measure, loadAssetDataUrl: deps.loadAssetDataUrl ?? fetchAssetDataUrl, rasterize: deps.rasterize ?? canvasRasterize, loadBuiltinFont: deps.loadBuiltinFont ?? fetchBuiltinFont };
}

/**
 * The bytes of every image the document uses, for the PPTX and IDML writers. PNG and JPEG go in as
 * they are; any other type (WebP, GIF...) is decoded and re-encoded as PNG, so it is not lost.
 * An unreachable or undecodable image is left out; the writer reports it.
 */
async function loadDeckImages(raw: SceneState, deps: DocumentExportDeps): Promise<Map<string, PptxImage>> {
  const load = deps.loadAssetDataUrl ?? fetchAssetDataUrl;
  const rasterize = deps.rasterize ?? canvasRasterize;
  const images = new Map<string, PptxImage>();
  const hashes = imageHashes([...raw.nodes.values()]);
  await Promise.all(hashes.map(async (hash) => {
    try {
      const uri = await load(raw.id, hash);
      const d = uri === null ? null : dataUrlBytes(uri);
      if (!d) return;
      if (d.mime === "image/png" || d.mime === "image/jpeg") { images.set(hash, { bytes: d.bytes, mime: d.mime }); return; }
      const px = await rasterize(d.bytes, d.mime);
      images.set(hash, px && px.width > 0 && px.height > 0 ? { bytes: encodePng(px.width, px.height, px.rgba), mime: "image/png" } : d);
    } catch { /* an unreachable image is left out */ }
  }));
  return images;
}

/** The download name of a whole-document export (`<name>.epub`). */
export function documentFileName(docName: string, format: DocumentExportFormat): string {
  return exportFileName(docName, { format: "svg", scope: "page", scale: 1 }).replace(/\.svg$/, `.${format === "epub-reflow" ? "epub" : format === "html-text" ? "html" : format}`);
}

/**
 * Exports EVERY page of the open document. Empty pages are skipped (and not counted as an
 * error); if all are empty there is nothing to export. Same channels as `runExport`:
 * `false` plus a `notice` when nothing was produced.
 *
 * `opts` shapes a PDF for print (see export/printPdf.ts): bleed, marks, slug, spreads, a PDF/X mode.
 * The EPUB ignores them -- it is a screen format.
 */
export async function runDocumentExport(
  format: DocumentExportFormat,
  deps: DocumentExportDeps = {},
  opts: PrintPdfOptions = {},
): Promise<boolean> {
  const written = await writeDocument(format, deps, opts);
  // The formats that set a story as running text carry all of it, whatever the frames hold.
  if (written && format !== "epub-reflow" && format !== "html-text") sayTextLeftOut();
  return written;
}

/**
 * A file made of pages ends where the frames end: a manuscript pasted in a four-page book came out as four pages, and
 * nothing said the rest was missing. Preflight knew, for whoever opened it. Said first, before any other limit.
 */
function sayTextLeftOut(): void {
  const { scene, notice } = useScene.getState();
  if (!scene) return;
  const cut = [...fileScene(scene).nodes.values()].filter((n) => n.overset && n.visible && !n.fromMaster);
  if (cut.length === 0) return;
  const names = new Set(cut.map((n) => {
    const own = scene.nodes.get(n.id.split("#c")[0]!) ?? n;
    return layerDisplayName(scene.nodes.get(headOf(scene, own.id)) ?? own);
  }));
  const tr = currentT();
  const said = tr.t("The end of the text is not in the file: “{names}” is longer than its frames. Preflight can add the pages.", { names: [...names].join(", ") });
  // A notice of the store may be a catalog key: joined to another sentence it is no longer one, so it is said here.
  useScene.setState({ notice: notice ? `${said} ${tr.tx(notice)}` : said });
}

async function writeDocument(format: DocumentExportFormat, deps: DocumentExportDeps, opts: PrintPdfOptions): Promise<boolean> {
  const { scene: raw } = useScene.getState();
  if (!raw) return false;
  const scene = fileScene(raw);
  clearNotice();
  try {
    await fontsReady(scene);
    const measure = deps.measure ?? canvasMeasure(deps.createCanvas ?? defaultCanvas);

    if (format === "pdf") {
      const pdf = await buildDocumentPdf(
        scene,
        (pageId, sheet) => exportRegion(onPage(scene, pageId), [], "page", measure, sheet ?? sheetOf(scene.pages.find((p) => p.id === pageId))),
        opts,
        { ...printDeps(deps, measure), now: deps.now },
      );
      if (!pdf) {
        sayUntilNextChange(everyPageEmpty());
        return false;
      }
      (deps.download ?? downloadBlob)(new Blob([pdf.bytes as BlobPart], { type: PDF_MIME }), documentFileName(scene.name, "pdf"));
      // What the writer saw while writing -- resolution, glyphs, effects it could not reproduce -- as one line.
      const found = preflightReport(pdf.report, opts, pdf.missingImages, pdf.missingFonts);
      if (found.length > 0) {
        const tr = currentT();
        // In the reader's language, like the Preflight panel: the banner used to quote the English sentences.
        const first = found.slice(0, 3).map((i) => (i.key ? refText(tr, { key: i.key, args: i.args, plural: i.plural }) : i.message)).join(" ");
        const details = found.length > 3 ? tr.t("{text} (+{n} more)", { text: first, n: found.length - 3 }) : first;
        useScene.setState({ notice: hasErrors(found) ? tr.t("PDF written with problems: {details}", { details }) : tr.t("PDF written with warnings: {details}", { details }) });
      }
      return true;
    }

    if (format === "pptx") {
      const images = await loadDeckImages(raw, deps);
      const deck = buildPptx(scene, images, scene.name || FALLBACK_NAME);
      if (!deck) {
        sayUntilNextChange(noPages());
        return false;
      }
      (deps.download ?? downloadBlob)(new Blob([deck.bytes as BlobPart], { type: PPTX_MIME }), documentFileName(scene.name, "pptx"));
      const written = currentT().tn("PowerPoint file written ({n} slides). Effects, masks and auto layout are not carried over; fonts are named, not embedded.", deck.slides);
      useScene.setState({ notice: deck.skipped.length > 0 ? currentT().t("{text} Not carried over: {items}.", { text: written, items: deck.skipped.map((k) => currentT().t(k)).join(", ") }) : written });
      return true;
    }

    if (format === "idml") {
      const pkg = buildIdml(scene, scene.name || FALLBACK_NAME, undefined, await loadDeckImages(raw, deps));
      if (!pkg) {
        sayUntilNextChange(noPages());
        return false;
      }
      (deps.download ?? downloadBlob)(new Blob([pkg.bytes as BlobPart], { type: IDML_MIME }), documentFileName(scene.name, "idml"));
      const written = currentT().tn("IDML written ({n} pages). Images are embedded as PNG/JPEG. Not carried over: effects, master pages' items, tables.", pkg.pages);
      useScene.setState({ notice: pkg.skipped.length ? currentT().t("{text} Also left out here: {items}.", { text: written, items: pkg.skipped.map((k) => currentT().t(k)).join(", ") }) : written });
      return true;
    }

    if (format === "epub-reflow" || format === "html-text") {
      // Stories flow as text: the RAW scene is read (footnote markers are still in the content), images by hash.
      // With what the copies of components show and what the variables say: the reader sees those words too.
      const written = writtenScene(expandInstances(raw));
      const load = deps.loadAssetDataUrl ?? fetchAssetDataUrl;
      const images = new Map<string, ReflowImage>();
      await Promise.all(imageHashes([...written.nodes.values()]).map(async (hash) => {
        try {
          const uri = await load(raw.id, hash);
          const d = uri === null ? null : dataUrlBytes(uri);
          if (d) images.set(hash, { bytes: d.bytes, mime: d.mime });
        } catch { /* an unreachable image is left out of the book */ }
      }));
      // The app's own font stays out: this text is set by its reader, who has one to read with.
      const fonts = await loadWebFonts(raw, scene.nodes.values(), { loadAssetDataUrl: load });
      if (format === "html-text") {
        const html = buildReflowHtml(written, { title: scene.name || FALLBACK_NAME, language: documentLanguage(scene), book: scene.settings?.book }, images, fonts);
        (deps.download ?? downloadBlob)(new Blob([html], { type: "text/html" }), documentFileName(scene.name, "html").replace(/\.html$/, "-text.html"));
        return true;
      }
      const data = buildReflowEpub(written, { title: scene.name || FALLBACK_NAME, language: documentLanguage(scene), identifier: `urn:opendesigner:${scene.id}`, modified: (deps.now?.() ?? new Date()).toISOString(), book: scene.settings?.book }, images, fonts);
      (deps.download ?? downloadBlob)(new Blob([data as BlobPart], { type: EPUB_MIME }), documentFileName(scene.name, "epub").replace(/\.epub$/, "-reflow.epub"));
      return true;
    }

    const pages: (EpubPage & { region: ExportRegion })[] = [];
    // Master pages are templates, not pages of the output: their content already shows through
    // the pages that apply them.
    for (const page of scene.pages.filter((p) => !p.isMaster)) {
      const region = exportRegion(onPage(scene, page.id), [], "page", measure, sheetOf(page));
      if (region) pages.push({ name: page.name, svg: "", width: region.bounds.width, height: region.bounds.height, region, text: pageReadingText(scene, page.id), imageAlts: pageImageAlts(scene, page.id) });
    }
    if (pages.length === 0) {
      sayUntilNextChange(everyPageEmpty());
      return false;
    }
    const all = pages.flatMap((p) => p.region.nodes);
    const assets = await resolveAssets(all, scene.id, "svg", deps);
    for (const p of pages) p.svg = svgMarkup(p.region, measure, assets, scene);

    const loadAssetDataUrl = deps.loadAssetDataUrl ?? fetchAssetDataUrl;
    if (format === "html") {
      const html = buildHtml(pages, { title: scene.name || FALLBACK_NAME, language: documentLanguage(scene) }, await loadWebFonts(raw, all, { loadAssetDataUrl }));
      (deps.download ?? downloadBlob)(new Blob([html], { type: "text/html" }), documentFileName(scene.name, "html"));
      if (assets.missing > 0) useScene.setState({ notice: missingImagesNotice(assets.missing) });
      return true;
    }

    const data = buildEpub(pages, { title: scene.name || FALLBACK_NAME, language: documentLanguage(scene), identifier: `urn:opendesigner:${scene.id}`, modified: (deps.now?.() ?? new Date()).toISOString(), book: scene.settings?.book }, await loadWebFonts(raw, all, { loadAssetDataUrl, loadBuiltinFont: deps.loadBuiltinFont ?? fetchBuiltinFont }));
    (deps.download ?? downloadBlob)(new Blob([data as BlobPart], { type: EPUB_MIME }), documentFileName(scene.name, "epub"));
    if (assets.missing > 0) useScene.setState({ notice: missingImagesNotice(assets.missing) });
    return true;
  } catch (err) {
    if (err instanceof NothingToFlowError) sayUntilNextChange(nothingToFlow());
    else useScene.setState({ notice: exportFailed(errorText(err)) });
    return false;
  }
}

/**
 * Exports the document as a PACKAGE FOR PRINT (see export/packageForPrint.ts): the PDF with the chosen
 * options, the uploaded fonts, the placed image files and a text report, in one zip.
 */
export async function runPackage(deps: DocumentExportDeps = {}, opts: PrintPdfOptions = {}): Promise<boolean> {
  const { scene: raw } = useScene.getState();
  if (!raw) return false;
  const scene = fileScene(raw);
  clearNotice();
  try {
    await fontsReady(scene);
    const measure = deps.measure ?? canvasMeasure(deps.createCanvas ?? defaultCanvas);
    const pd = { ...printDeps(deps, measure), now: deps.now };
    const pdf = await buildDocumentPdf(scene, (pageId, sheet) => exportRegion(onPage(scene, pageId), [], "page", measure, sheet ?? sheetOf(scene.pages.find((p) => p.id === pageId))), opts, pd);
    if (!pdf) {
      sayUntilNextChange(everyPageEmpty());
      return false;
    }
    const issues = [...preflightContents(raw), ...preflightScene(scene, opts, measure), ...preflightReport(pdf.report, opts, pdf.missingImages, pdf.missingFonts)];
    const pkg = await buildPackage({ scene, pdf: pdf.bytes, report: pdf.report, issues, now: deps.now?.() ?? new Date() }, { loadAssetDataUrl: pd.loadAssetDataUrl });
    (deps.download ?? downloadBlob)(new Blob([pkg.bytes as BlobPart], { type: "application/zip" }), documentFileName(scene.name, "pdf").replace(/\.pdf$/, "-package.zip"));
    if (pkg.missing.length > 0) useScene.setState({ notice: currentT().t("Package written without: {items} (not reachable).", { items: pkg.missing.join(", ") }) });
    sayTextLeftOut();
    return true;
  } catch (err) {
    if (err instanceof NothingToFlowError) sayUntilNextChange(nothingToFlow());
    else useScene.setState({ notice: exportFailed(errorText(err)) });
    return false;
  }
}

/**
 * The preflight of the document as the editor would show it: what the document says (fonts, bleed, overset text...)
 * plus what the PDF writer finds while writing it (image resolution, missing glyphs, transparency under X-1a...).
 * Nothing is downloaded. `null` when there is no document or every page is empty.
 */
export async function runPreflight(deps: DocumentExportDeps = {}, opts: PrintPdfOptions = {}): Promise<PreflightIssue[] | null> {
  const { scene: raw } = useScene.getState();
  if (!raw) return null;
  const scene = fileScene(raw);
  await fontsReady(scene);
  const measure = deps.measure ?? canvasMeasure(deps.createCanvas ?? defaultCanvas);
  const pdf = await buildDocumentPdf(scene, (pageId, sheet) => exportRegion(onPage(scene, pageId), [], "page", measure, sheet ?? sheetOf(scene.pages.find((p) => p.id === pageId))), opts, { ...printDeps(deps, measure), now: deps.now });
  if (!pdf) return null;
  return [...preflightContents(raw), ...preflightScene(scene, opts, measure), ...preflightReport(pdf.report, opts, pdf.missingImages, pdf.missingFonts)];
}
