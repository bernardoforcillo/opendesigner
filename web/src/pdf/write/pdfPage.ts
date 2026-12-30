import { forPdf } from "@/renderer/bidi";
import { rotatedCorners } from "@/canvas/transform";
import type { BlendModeLite, ClipBox, EffectLite, FillLite, GradientLite, NodeLite } from "@/store/types";
import { type Bounds, boundsOfNode, inflateBounds } from "@/canvas/geometry";
import { borderReach, reachOf } from "@/renderer/opacityGroup";
import { decorationBars, fontSizeOf, paragraphDecorations, piecesOfLine, piecesOfSegment, placeTextLines, stretchOf, type MeasureText } from "@/renderer/text";
import { strokeHeads } from "@/renderer/arrowheads";
import { isMaskShape, resolvedFill } from "@/renderer/canvasRenderer";
import { outlineCommands, type PathCmd } from "@/renderer/shapeGeometry";
import { strokeInk } from "@/renderer/strokeInk";
import { hasRealStroke, vectorStyleOf } from "@/renderer/vectorStyle";
import { GRADIENT_BITMAP_SIZE, gradientBitmap, gradientDrawable } from "@/renderer/gradientBitmap";
import { meshBitmap } from "@/renderer/mesh";
import { writeImage, type PreparedImage } from "@/pdf/write/pdfImages";
import { effectBitmap, type FxBitmap, type FxShape, type FxSpec } from "@/pdf/write/pdfEffects";
import { nodeBitmap } from "@/pdf/write/pdfPicture";
import { num, pdfName, type PdfFile } from "@/pdf/write/pdfFile";
import type { PdfColors } from "@/pdf/write/pdfColor";
import type { PdfFonts } from "@/pdf/write/pdfFonts";

// A PAGE'S CONTENT STREAM, from the same nodes the SVG export draws (export/region.ts picks and orders
// them). One world unit is a point on a sheet, a CSS pixel = 0.75 pt on a page without a size; the page's initial matrix flips y so nodes keep
// their document coordinates and the bounds' top-left is the page's top-left.
//
// What carries over: rectangles (rounded), ellipses, vectors (fill rule, caps, joins, miter, dash),
// text (placed by the same layout as the canvas, real fonts, real colour, decorations), images
// (original JPEG/PNG bytes), linear and radial gradients (true shadings), mesh gradients (a small
// bitmap), opacity and blend modes (ExtGState), masks (clip paths), CMYK and spot paints.
// PDF/X-1a and X-3 (`flatten`): opacity, paint alpha, gradient stop alpha and alpha channels are baked into opaque
// colours over white paper; blurs fall back to the hard stand-in and blend modes are dropped, both listed by the preflight.
// Also carried over: gradient stop transparency (a luminosity soft mask built from the stops' alpha), and
// blurred drop shadows, inner shadows and layer blur (a small bitmap: pdfEffects.ts, pdfPicture.ts).
// What does not: those effects on texts, pictures and dashed borders (a hard offset copy stands in for a drop shadow), the
// layer blur of a gradient or an image, background and progressive blur, per-glyph OpenType features. The preflight lists these.

/** The points of a world unit where the page has no size: a CSS pixel. On a sheet it is 1 (store/docSettings.ts, `pointsPerUnit`). */
export const PT = 0.75;

const KAPPA = 0.5522847498;

const BLEND: Record<BlendModeLite, string> = {
  multiply: "Multiply", screen: "Screen", overlay: "Overlay", darken: "Darken", lighten: "Lighten", "color-dodge": "ColorDodge",
  "color-burn": "ColorBurn", "hard-light": "HardLight", "soft-light": "SoftLight", difference: "Difference", exclusion: "Exclusion",
  hue: "Hue", saturation: "Saturation", color: "Color", luminosity: "Luminosity",
};

export interface PageDeps {
  file: PdfFile;
  fonts: PdfFonts;
  colors: PdfColors;
  measure: MeasureText;
  /** Prepared images by asset hash. */
  images: Map<string, PreparedImage>;
  /** Image XObjects already written (shared across pages). */
  imageObjs: Map<string, number>;
  /** Tagged PDF: text and images are wrapped in marked content, everything else is an artifact. `headingOf` = outline level of a paragraph of a text node. */
  tagged?: { headingOf: (n: NodeLite, para: number) => number };
  /** PDF/X-1a and X-3 allow no transparency: alpha is baked into the colours (over white paper) and no ExtGState, soft mask or alpha channel is written. */
  flatten?: boolean;
}

/** One marked-content item of a tagged page. An item of a list ("LI") says which kind: items in a row of one kind are one list. */
export interface PdfTag { mcid: number; role: string; nodeId: string; alt?: string; list?: "bullet" | "number" }

export interface Placed { assetHash: string; width: number; height: number }

export interface PageRender {
  content: string;
  resources: string;
  /** Every image placed on the page, with the box it was drawn into (for the preflight's resolution check). */
  placed: Placed[];
  transparency: boolean;
  /** Flattening only: some opacity, gradient alpha or alpha channel was baked into opaque colours. */
  baked: boolean;
  /** Effects the PDF cannot reproduce, by node id. */
  flattened: string[];
  /** Tagged PDF only: the marked content on the page, in the order it is to be read. */
  tags: PdfTag[];
}

type Matrix = [number, number, number, number, number, number];

class Page {
  out: string[] = [];
  xobjects = new Map<string, number>();
  gstates: string[] = [];
  gsKey = new Map<string, string>();
  shadings: string[] = [];
  patterns: string[] = [];
  /** From the space the node is drawn in to the page's own (or the form's, inside one): where a pattern is laid. */
  space: Matrix = [1, 0, 0, 1, 0, 0];
  placed: Placed[] = [];
  transparency = false;
  baked = false;
  /** Flattening: the current node's opacity, folded into every paint of the node. */
  nodeOpacity = 1;
  /** The node being drawn (for the flattened list). */
  nodeId = "";
  flattened: string[] = [];
  constructor(readonly d: PageDeps) {}

  /** Overprint graphics state for fills and/or strokes (OPM 1: a 0% plate in a colour does not knock out). */
  overprint(mode: string): string {
    const fill = mode === "fill" || mode === "both", stroke = mode === "stroke" || mode === "both";
    if (!fill && !stroke) return "";
    const name = `OP${fill ? "f" : ""}${stroke ? "s" : ""}`;
    if (!this.gsKey.has(`op/${name}`)) {
      this.gsKey.set(`op/${name}`, name);
      this.gstates.push(`${pdfName(name)}<</Type/ExtGState${fill ? "/op true" : ""}${stroke ? "/OP true" : ""}/OPM 1>>`);
    }
    this.overprinted++;
    return `${pdfName(name)} gs\n`;
  }
  overprinted = 0;

  gs(ca: number, CA: number, blend?: BlendModeLite): string {
    if (this.d.flatten) {
      // Opaque output: the alpha goes into the colours (PdfColors.ops); a blend mode has no flat equivalent.
      this.d.colors.fillAlpha = ca * this.nodeOpacity;
      this.d.colors.strokeAlpha = CA * this.nodeOpacity;
      if (ca < 1 || CA < 1 || this.nodeOpacity < 1) this.baked = true;
      if (blend) this.flattened.push(this.nodeId);
      return "";
    }
    if (ca >= 1 && CA >= 1 && !blend) return "";
    const key = `${num(ca)}/${num(CA)}/${blend ?? ""}`;
    let name = this.gsKey.get(key);
    if (!name) {
      name = `GS${this.gstates.length + 1}`;
      this.gsKey.set(key, name);
      this.gstates.push(`${pdfName(name)}<</Type/ExtGState/ca ${num(ca)}/CA ${num(CA)}${blend ? `/BM/${BLEND[blend]}` : ""}>>`);
    }
    if (ca >= 1 && CA >= 1 && !blend) return "";
    this.transparency = true;
    return `${pdfName(name)} gs\n`;
  }

  image(hash: string): string | null {
    let img = this.d.images.get(hash);
    if (!img) return null;
    if (this.d.flatten && img.kind === "rgba") {
      // The alpha channel goes onto white paper: an opaque bitmap, no soft mask.
      const flat = flattenRgba(img.rgba);
      if (flat.changed) { this.baked = true; img = { ...img, rgba: flat.rgba }; this.d.images.set(hash, img); }
    }
    let obj = this.d.imageObjs.get(hash);
    if (obj === undefined) { obj = writeImage(this.d.file, img); this.d.imageObjs.set(hash, obj); }
    const name = `Im${obj}`;
    this.xobjects.set(name, obj);
    return name;
  }
}

/** `rgba` composited over white; `changed` says whether any pixel was not opaque. */
function flattenRgba(rgba: Uint8ClampedArray | Uint8Array): { rgba: Uint8ClampedArray; changed: boolean } {
  const out = new Uint8ClampedArray(rgba.length);
  let changed = false;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    if (a < 1) changed = true;
    for (let k = 0; k < 3; k++) out[i + k] = Math.round(255 - a * (255 - rgba[i + k]!));
    out[i + 3] = 255;
  }
  return { rgba: out, changed };
}

// --- paths ------------------------------------------------------------------------------------------

const p = (x: number, y: number) => `${num(x)} ${num(y)}`;

function rectPath(x: number, y: number, w: number, h: number, r: number): string {
  if (r <= 0) return `${p(x, y)} ${p(w, h)} re\n`;
  const k = r * (1 - KAPPA);
  return (
    `${p(x + r, y)} m ${p(x + w - r, y)} l ${p(x + w - k, y)} ${p(x + w, y + k)} ${p(x + w, y + r)} c ` +
    `${p(x + w, y + h - r)} l ${p(x + w, y + h - k)} ${p(x + w - k, y + h)} ${p(x + w - r, y + h)} c ` +
    `${p(x + r, y + h)} l ${p(x + k, y + h)} ${p(x, y + h - k)} ${p(x, y + h - r)} c ` +
    `${p(x, y + r)} l ${p(x, y + k)} ${p(x + k, y)} ${p(x + r, y)} c h\n`
  );
}

function ellipsePath(x: number, y: number, w: number, h: number): string {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry, kx = rx * KAPPA, ky = ry * KAPPA;
  return (
    `${p(cx + rx, cy)} m ${p(cx + rx, cy + ky)} ${p(cx + kx, cy + ry)} ${p(cx, cy + ry)} c ` +
    `${p(cx - kx, cy + ry)} ${p(cx - rx, cy + ky)} ${p(cx - rx, cy)} c ` +
    `${p(cx - rx, cy - ky)} ${p(cx - kx, cy - ry)} ${p(cx, cy - ry)} c ` +
    `${p(cx + kx, cy - ry)} ${p(cx + rx, cy - ky)} ${p(cx + rx, cy)} c h\n`
  );
}

function subPaths(n: NodeLite, closedOnly: boolean | null): string {
  let out = "";
  for (const sp of n.vector?.subpaths ?? []) {
    const k = sp.anchors.length;
    const closed = sp.closed && k >= 2;
    if (k === 0 || (closedOnly === true && !closed) || (closedOnly === false && closed)) continue;
    const a0 = sp.anchors[0]!;
    out += `${p(n.x + a0.x, n.y + a0.y)} m `;
    const segs = sp.closed ? k : k - 1;
    for (let i = 0; i < segs; i++) {
      const a = sp.anchors[i]!, b = sp.anchors[(i + 1) % k]!;
      out += `${p(n.x + a.x + a.outX, n.y + a.y + a.outY)} ${p(n.x + b.x + b.inX, n.y + b.y + b.inY)} ${p(n.x + b.x, n.y + b.y)} c `;
    }
    out += sp.closed ? "h\n" : "\n";
  }
  return out;
}

const pathOf = (cmds: readonly PathCmd[]): string => cmds.map((c) =>
  c[0] === "M" ? `${p(c[1], c[2])} m\n` : c[0] === "L" ? `${p(c[1], c[2])} l\n` : c[0] === "C" ? `${p(c[1], c[2])} ${p(c[3], c[4])} ${p(c[5], c[6])} c\n` : "h\n").join("");

/** The outline of a node as path operators, or "" for kinds with none. `forFill` keeps only closed vector outlines. */
function outline(n: NodeLite, forFill: boolean): string {
  // Polygon, star, arc, corners of their own: they were printed as the box or the ellipse around them.
  const cmds = outlineCommands(n);
  if (cmds) return pathOf(cmds);
  if (n.kind === "ellipse") return ellipsePath(n.x, n.y, n.width, n.height);
  if (n.kind === "vector") return subPaths(n, forFill ? true : null);
  const r = n.kind === "rect" ? Math.min(n.cornerRadius, n.width / 2, n.height / 2) : 0;
  return rectPath(n.x, n.y, n.width, n.height, r);
}

// --- paints -----------------------------------------------------------------------------------------

/** A luminosity soft mask (ExtGState name) that gives the gradient's stops their alpha, or null when every stop is opaque. */
function stopAlphaMask(pg: Page, n: NodeLite, g: GradientLite, sp: { x1: number; y1: number; x2: number; y2: number; len: number }): string | null {
  const stops = [...g.stops].sort((a, b) => a.position - b.position);
  if (stops.every((s) => s.color.a >= 1)) return null;
  if (pg.d.flatten) return null; // flattened: the stops are lightened instead (shadingFor)
  const fns: string[] = [], bounds: number[] = [], encode: string[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    fns.push(`${pg.d.file.add(`<</FunctionType 2/Domain[0 1]/C0[${num(stops[i]!.color.a)}]/C1[${num(stops[i + 1]!.color.a)}]/N 1>>`)} 0 R`);
    if (i > 0) bounds.push(Math.min(1, Math.max(0, stops[i]!.position)));
    encode.push("0 1");
  }
  const fn = stops.length === 2 ? fns[0]! : `${pg.d.file.add(`<</FunctionType 3/Domain[0 1]/Functions[${fns.join(" ")}]/Bounds[${bounds.map(num).join(" ")}]/Encode[${encode.join(" ")}]>>`)} 0 R`;
  const { x1, y1, x2, y2, len } = sp;
  const dict = g.kind === "linear"
    ? `<</ShadingType 2/ColorSpace/DeviceGray/Coords[${num(x1)} ${num(y1)} ${num(x2)} ${num(y2)}]/Function ${fn}/Extend[true true]>>`
    : `<</ShadingType 3/ColorSpace/DeviceGray/Coords[${num(x1)} ${num(y1)} 0 ${num(x1)} ${num(y1)} ${num(len)}]/Function ${fn}/Extend[true true]>>`;
  const sh = pg.d.file.add(dict);
  // The form covers the node's box generously: the gradient extends, the fill's own clip cuts it.
  const m = Math.max(n.width, n.height) + 1;
  const form = pg.d.file.stream(
    `/Type/XObject/Subtype/Form/BBox[${num(n.x - m)} ${num(n.y - m)} ${num(n.x + n.width + m)} ${num(n.y + n.height + m)}]/Group<</S/Transparency/CS/DeviceGray>>/Resources<</Shading<</ShA ${sh} 0 R>>>>`,
    "/ShA sh\n",
  );
  const name = `GM${pg.gstates.length + 1}`;
  pg.gstates.push(`${pdfName(name)}<</Type/ExtGState/SMask<</Type/Mask/S/Luminosity/G ${form} 0 R>>>>`);
  pg.transparency = true;
  return name;
}

function shadingFor(pg: Page, n: NodeLite, g: GradientLite): { name: string; mask: string | null } | null {
  const x1 = n.x + g.x1 * n.width, y1 = n.y + g.y1 * n.height, x2 = n.x + g.x2 * n.width, y2 = n.y + g.y2 * n.height;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (!(len > 0) || g.stops.length < 2) return null;
  const stops = [...g.stops].sort((a, b) => a.position - b.position);
  // RGB (or device CMYK in a CMYK document) interpolation between stops, stitched into one function.
  // Flattening: a stop's alpha (and the fill's and node's) lightens its colour toward white paper.
  const lift = (s: (typeof stops)[number]) => {
    const a = s.color.a * pg.d.colors.fillAlpha;
    if (a < 1) pg.baked = true;
    return a >= 1 ? s.color : { r: 1 - a * (1 - s.color.r), g: 1 - a * (1 - s.color.g), b: 1 - a * (1 - s.color.b) };
  };
  const comp = (s: (typeof stops)[number]) => {
    const c = pg.d.flatten ? lift(s) : s.color;
    return cmykDoc(pg) ? cmykOf(c) : [c.r, c.g, c.b];
  };
  const fns: string[] = [], bounds: number[] = [], encode: string[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    fns.push(`${pg.d.file.add(`<</FunctionType 2/Domain[0 1]/C0[${comp(stops[i]!).map(num).join(" ")}]/C1[${comp(stops[i + 1]!).map(num).join(" ")}]/N 1>>`)} 0 R`);
    if (i > 0) bounds.push(Math.min(1, Math.max(0, stops[i]!.position)));
    encode.push("0 1");
  }
  const fn = stops.length === 2 ? fns[0]! : `${pg.d.file.add(`<</FunctionType 3/Domain[0 1]/Functions[${fns.join(" ")}]/Bounds[${bounds.map(num).join(" ")}]/Encode[${encode.join(" ")}]>>`)} 0 R`;
  const space = cmykDoc(pg) ? "/DeviceCMYK" : "/DeviceRGB";
  const dict = g.kind === "linear"
    ? `<</ShadingType 2/ColorSpace${space}/Coords[${num(x1)} ${num(y1)} ${num(x2)} ${num(y2)}]/Function ${fn}/Extend[true true]>>`
    : `<</ShadingType 3/ColorSpace${space}/Coords[${num(x1)} ${num(y1)} 0 ${num(x1)} ${num(y1)} ${num(len)}]/Function ${fn}/Extend[true true]>>`;
  const name = `Sh${pg.shadings.length + 1}`;
  pg.shadings.push(`${pdfName(name)} ${pg.d.file.add(dict)} 0 R`);
  return { name, mask: stopAlphaMask(pg, n, g, { x1, y1, x2, y2, len }) };
}

const cmykDoc = (pg: Page) => pg.d.colors.cmykDocument;
function cmykOf(c: { r: number; g: number; b: number }): number[] {
  const k = 1 - Math.max(c.r, c.g, c.b);
  if (k >= 1) return [0, 0, 0, 1];
  return [(1 - c.r - k) / (1 - k), (1 - c.g - k) / (1 - k), (1 - c.b - k) / (1 - k), k];
}

/** Paints the current path with `f`: flat colour, gradient shading, image or mesh. `path` is already on the stream. */
function paintFill(pg: Page, n: NodeLite, f: FillLite, slot: string, evenOdd: boolean, path: string): void {
  const op = evenOdd ? "f*" : "f";
  const clip = evenOdd ? "W*" : "W";
  // Neither a mesh nor an angular or diamond gradient is among a PDF's shadings: a small picture of it.
  const drawn = f.gradient && (f.gradient.kind === "angular" || f.gradient.kind === "diamond") && gradientDrawable(f.gradient, n.width, n.height) ? f.gradient : null;
  if ((f.mesh || drawn) && n.width > 0 && n.height > 0) {
    const SIZE = f.mesh ? 32 : GRADIENT_BITMAP_SIZE;
    const px = f.mesh ? meshBitmap(f.mesh, SIZE, 0) : gradientBitmap(drawn!, n.width, n.height, SIZE);
    // Flattening: the node's opacity scales the pixels' alpha, and the result is composited on white in pg.image.
    if (pg.d.flatten && pg.nodeOpacity < 1) for (let i = 3; i < px.length; i += 4) px[i] = Math.round(px[i]! * pg.nodeOpacity);
    const prepared: PreparedImage = { kind: "rgba", width: SIZE, height: SIZE, rgba: px };
    const key = `mesh:${n.id}:${slot}`;
    pg.d.images.set(key, prepared);
    const name = pg.image(key);
    if (name) {
      if (!pg.d.flatten) pg.transparency ||= (f.mesh ? f.mesh.colors : drawn!.stops.map((s) => s.color)).some((c) => c.a < 1);
      pg.out.push(`q\n${path}${clip} n\n${num(n.width)} 0 0 ${num(-n.height)} ${num(n.x)} ${num(n.y + n.height)} cm\n${pdfName(name)} Do\nQ\n`);
      return;
    }
  }
  if (f.image) {
    let hash = f.image.assetHash;
    if (pg.d.flatten && pg.nodeOpacity < 1) {
      const src = pg.d.images.get(hash);
      if (src?.kind === "rgba") {
        // A derived bitmap with the node's opacity folded into its alpha (flattened onto white by pg.image).
        const faded = new Uint8ClampedArray(src.rgba);
        for (let i = 3; i < faded.length; i += 4) faded[i] = Math.round(faded[i]! * pg.nodeOpacity);
        hash = `${hash}@${pg.nodeOpacity}`;
        pg.d.images.set(hash, { ...src, rgba: faded });
      } else if (src) pg.flattened.push(n.id); // an opaque JPEG/PNG cannot be lightened without decoding it
    }
    const name = pg.image(hash);
    const img = pg.d.images.get(hash);
    if (name && img && n.width > 0 && n.height > 0) {
      const sx = n.width / img.width, sy = n.height / img.height;
      const s = f.image.mode === "fit" ? Math.min(sx, sy) : Math.max(sx, sy);
      const w = img.width * s, h = img.height * s;
      pg.placed.push({ assetHash: f.image.assetHash, width: w, height: h });
      pg.out.push(`q\n${path}${clip} n\n${num(w)} 0 0 ${num(-h)} ${num(n.x + (n.width - w) / 2)} ${num(n.y + (n.height + h) / 2)} cm\n${pdfName(name)} Do\nQ\n`);
      return;
    }
  }
  if (f.gradient) {
    const sh = shadingFor(pg, n, f.gradient);
    if (sh) {
      pg.out.push(`q\n${path}${clip} n\n${sh.mask ? `${pdfName(sh.mask)} gs\n` : ""}${pdfName(sh.name)} sh\nQ\n`);
      return;
    }
  }
  pg.out.push(pg.d.colors.ops(pg.d.colors.paintOf(n, slot, f), false), path, `${op}\n`);
}

function strokeOf(n: NodeLite) {
  return n.strokes.find((s) => s.weight > 0);
}

/** The colour operators of a stroke painted with a linear or radial gradient; null for any other. */
function strokePattern(pg: Page, n: NodeLite, f: FillLite): string | null {
  if (!f.gradient || (f.gradient.kind !== "linear" && f.gradient.kind !== "radial")) return null;
  const sh = shadingFor(pg, n, f.gradient);
  if (!sh) return null;
  const name = `Pt${pg.patterns.length + 1}`;
  const shading = pg.shadings.pop()!.replace(/^\S+ /, "");
  pg.patterns.push(`${pdfName(name)} ${pg.d.file.add(`<</Type/Pattern/PatternType 2/Shading ${shading}/Matrix[${pg.space.map(num).join(" ")}]>>`)} 0 R`);
  return `${sh.mask ? `${pdfName(sh.mask)} gs\n` : ""}/Pattern CS ${pdfName(name)} SCN\n`;
}

function strokeOps(pg: Page, n: NodeLite): string {
  const s = strokeOf(n);
  if (!s) return "";
  const vs = n.kind === "vector" || n.meta ? vectorStyleOf(n) : null;
  const cap = vs ? { butt: 0, round: 1, square: 2 }[vs.cap] : 0;
  const join = vs ? { miter: 0, round: 1, bevel: 2 }[vs.join] : 0;
  const idx = n.strokes.indexOf(s);
  return (
    `${num(s.weight)} w ${cap} J ${join} j\n` +
    (vs && hasRealStroke(n) && vs.miter !== 10 ? `${num(vs.miter)} M\n` : "") +
    (vs && vs.dash.length > 0 ? `[${vs.dash.map(num).join(" ")}] ${num(vs.dashOffset)} d\n` : "[] 0 d\n") +
    (strokePattern(pg, n, s.color) ?? pg.d.colors.ops(pg.d.colors.paintOf(n, `strokes.${idx}`, s.color), true))
  );
}

// --- one node ---------------------------------------------------------------------------------------

/** The closed-form outline of a node, for the effect bitmaps; null for vectors. */
function fxShape(n: NodeLite): FxShape | null {
  if (outlineCommands(n)) return null;
  if (n.width <= 0 || n.height <= 0) return null;
  if (n.kind === "ellipse") return { kind: "ellipse", w: n.width, h: n.height, r: 0 };
  if (n.kind === "rect") return { kind: "rect", w: n.width, h: n.height, r: Math.min(n.cornerRadius, n.width / 2, n.height / 2) };
  if (n.kind === "frame") return { kind: "rect", w: n.width, h: n.height, r: 0 };
  return null;
}

/** Draws an effect bitmap (optionally clipped to `clip`, a path). False when there is nothing to draw. */
function fxImage(pg: Page, n: NodeLite, shape: FxShape, spec: FxSpec, clip: string): boolean {
  if (pg.d.flatten) return false; // a blurred bitmap needs an alpha channel: the hard-edged stand-in is used and listed
  const bmp: FxBitmap | null = effectBitmap(shape, spec);
  if (!bmp) return false;
  return placeFx(pg, n, bmp, `fx:${n.id}:${spec.mode}:${shape.w}x${shape.h}:${shape.r}:${spec.sigma}:${spec.dx ?? 0},${spec.dy ?? 0}:${spec.color.r},${spec.color.g},${spec.color.b},${spec.color.a}`, clip);
}

/** The same for a node no closed form describes: any outline, and the border with it (pdfPicture.ts). */
function fxPicture(pg: Page, n: NodeLite, spec: FxSpec, clip = ""): boolean {
  if (pg.d.flatten) return false;
  const bmp = nodeBitmap(n, spec);
  return !!bmp && placeFx(pg, n, bmp, `fx:${n.id}:whole:${pg.d.images.size}`, clip);
}

function placeFx(pg: Page, n: NodeLite, bmp: FxBitmap, key: string, clip: string): boolean {
  pg.d.images.set(key, { kind: "rgba", width: bmp.width, height: bmp.height, rgba: bmp.rgba });
  const name = pg.image(key);
  if (!name) return false;
  pg.transparency = true;
  const x = n.x + bmp.x, y = n.y + bmp.y;
  pg.out.push(`q\n${clip ? `${clip}W n\n` : ""}${num(bmp.w)} 0 0 ${num(-bmp.h)} ${num(x)} ${num(y + bmp.h)} cm\n${pdfName(name)} Do\nQ\n`);
  return true;
}

// The drop shadows, under everything: the first of the list is the one on top. The border casts with the shape, so the
// silhouette is that much larger all around.
function drawShadows(pg: Page, n: NodeLite, path: string, evenOdd: boolean): void {
  const f = resolvedFill(n), unfilled = n.kind === "frame" && n.fills.length === 0;
  const softened = blurOf(n)?.radius ?? 0;
  const o = borderReach(n);
  // The closed form is for an opaque shape: through any other the shadow is lighter, or has a hole.
  const shape = unfilled || softened > 0 || (!f.gradient && f.a < 1) || n.strokes.some((s) => s.sides) ? null : fxShape(n);
  const whole = shape && { ...shape, w: shape.w + 2 * o, h: shape.h + 2 * o, r: shape.r > 0 ? shape.r + o : 0 };
  for (const shadow of [...(n.effects ?? [])].reverse()) {
    if (shadow.kind !== "dropShadow") continue;
    // The blur of the node softens its shadow too.
    const sigma = Math.hypot(shadow.blur / 2, softened);
    if (sigma > 0 && whole && fxImage(pg, n, whole, { mode: "drop", color: shadow.color, dx: shadow.offsetX - o, dy: shadow.offsetY - o, sigma }, "")) continue;
    if ((sigma > 0 || unfilled || path === "") && fxPicture(pg, n, { mode: "drop", color: shadow.color, dx: shadow.offsetX, dy: shadow.offsetY, sigma })) continue;
    if (sigma > 0) pg.flattened.push(n.id);
    if (path === "" || unfilled) continue;
    // Nothing soft can be drawn (dashes, a file without transparency): a hard-edged copy at the shadow's colour and alpha.
    pg.out.push(`q\n${pg.gs(shadow.color.a, shadow.color.a)}1 0 0 1 ${num(shadow.offsetX)} ${num(shadow.offsetY)} cm\n`);
    // One operator for the two, or they would show where they overlap.
    const border = o > 0 ? `${pg.d.colors.rgbOps(shadow.color, true)}${num(2 * o)} w\n` : "";
    pg.out.push(border, pg.d.colors.rgbOps(shadow.color, false), path, `${border ? "B" : "f"}${evenOdd ? "*" : ""}\n`);
    pg.out.push("Q\n");
  }
}

function blurOf(n: NodeLite) {
  return n.effects?.find((e): e is Extract<EffectLite, { kind: "layerBlur" }> => e.kind === "layerBlur" && e.radius > 0);
}

/** The node blurred, in the place of the node. False when it has none, or one that cannot be drawn. */
function drawBlurred(pg: Page, n: NodeLite): boolean {
  const blur = blurOf(n);
  if (!blur) return false;
  const f = resolvedFill(n), shape = fxShape(n);
  const plain = shape && !strokeOf(n) && !(n.kind === "frame" && n.fills.length === 0) && !f.gradient && !f.image && !f.mesh;
  const done = plain
    ? fxImage(pg, n, shape, { mode: "blur", color: { r: f.r, g: f.g, b: f.b, a: f.a }, sigma: blur.radius }, "")
    : fxPicture(pg, n, { mode: "blur", color: { r: 0, g: 0, b: 0, a: 1 }, sigma: blur.radius });
  if (!done) pg.flattened.push(n.id);
  return done;
}

// A node drawn with several shapes (NodeLite.parts): its shadows, and then each of them. The caller has turned the space.
function drawParts(pg: Page, n: NodeLite, parts: readonly NodeLite[]): void {
  drawShadows(pg, n, outline(n, true), n.kind === "vector" ? (vectorStyleOf(n).fillRule ?? "evenodd") === "evenodd" : n.kind === "ellipse");
  if (n.effects?.some((e) => e.kind === "backgroundBlur")) pg.flattened.push(n.id);
  if (drawBlurred(pg, n)) return;
  let cut = "";
  for (const part of parts) {
    if (part.isMask) {
      cut = `${maskOutline(part) ?? ""}W* n\n`;
      continue;
    }
    pg.out.push("q\n", part.maskedBy ? cut : "");
    drawShape(pg, part);
    pg.out.push("Q\n");
  }
}

function drawShape(pg: Page, n: NodeLite): void {
  const fillable = !(n.kind === "frame" && n.fills.length === 0);
  const evenOdd = n.kind === "vector" ? (vectorStyleOf(n).fillRule ?? "evenodd") === "evenodd" : n.kind === "ellipse"; // a ring's hole
  const f = resolvedFill(n);
  const path = outline(n, true);
  const s = strokeOf(n);
  const shape = fxShape(n);
  drawShadows(pg, n, path, evenOdd);
  const alpha = fillable && !f.gradient && !f.image && !f.mesh ? f.a : 1;
  const blurred = drawBlurred(pg, n);
  if (fillable && path !== "" && !blurred) {
    pg.out.push(`q\n${pg.gs(alpha, 1)}`);
    paintFill(pg, n, f, "fills.0", evenOdd, path);
    pg.out.push("Q\n");
  }
  for (const e of n.effects ?? []) {
    if (e.kind === "backgroundBlur") pg.flattened.push(n.id);
    else if (e.kind === "innerShadow" && path !== "") {
      const ok = !!shape && fxImage(pg, n, shape, { mode: "inner", color: e.color, dx: e.offsetX, dy: e.offsetY, sigma: e.blur / 2 }, outline(n, true))
        || !shape && n.kind !== "vector" && fxPicture(pg, n, { mode: "inner", color: e.color, dx: e.offsetX, dy: e.offsetY, sigma: e.blur / 2 }, outline(n, true));
      if (!ok) pg.flattened.push(n.id);
    }
  }
  if (s && !blurred) {
    const ink = strokeInk(n, s);
    const heads = !ink && n.kind === "vector" ? strokeHeads(n, s.startCap, s.endCap, s.weight) : [];
    const fill = pg.d.colors.ops(pg.d.colors.paintOf(n, `strokes.${n.strokes.indexOf(s)}`, s.color), false);
    pg.out.push(`q\n${pg.gs(s.color.a, s.color.a)}`);
    if (ink) paintFill(pg, n, s.color, `strokes.${n.strokes.indexOf(s)}`, ink.rule === "evenodd", pathOf(ink.cmds));
    else pg.out.push(`${strokeOps(pg, n)}${outline(n, false)}S\n`);
    for (const g of heads) {
      if (g.filled.length > 0) pg.out.push(`${fill}${pathOf(g.filled)}f\n`);
      if (g.open.length > 0) pg.out.push(`0 J 0 j [] 0 d\n${pathOf(g.open)}S\n`);
    }
    pg.out.push("Q\n");
  }
}

function drawImage(pg: Page, n: NodeLite): void {
  const hash = n.image?.assetHash ?? "";
  const name = pg.image(hash);
  if (!name) {
    // The same placeholder the canvas and the SVG show: faint box, border, cross.
    pg.out.push(`q\n${pg.gs(0.06, 1)}${pg.d.colors.rgbOps({ r: 0, g: 0, b: 0 }, false)}${p(n.x, n.y)} ${p(n.width, n.height)} re f\nQ\n`);
    pg.out.push(`q\n${pg.gs(1, 0.35)}${pg.d.colors.rgbOps({ r: 0, g: 0, b: 0 }, true)}1 w\n${p(n.x, n.y)} ${p(n.width, n.height)} re S\n${p(n.x, n.y)} m ${p(n.x + n.width, n.y + n.height)} l ${p(n.x + n.width, n.y)} m ${p(n.x, n.y + n.height)} l S\nQ\n`);
    return;
  }
  pg.placed.push({ assetHash: hash, width: n.width, height: n.height });
  // An opaque JPEG/PNG cannot be lightened without decoding it: flattening draws it at full strength and lists it.
  if (pg.d.flatten && n.opacity < 1) pg.flattened.push(n.id);
  pg.out.push(`q\n${num(n.width)} 0 0 ${num(-n.height)} ${num(n.x)} ${num(n.y + n.height)} cm\n${pdfName(name)} Do\nQ\n`);
}

// Tagged PDF: `open` gives the operator that starts the marked content of a paragraph, `anchored` hears of the objects in it.
interface TextMarks { open: (para: number) => string; anchored: (id: string) => void }

function drawText(pg: Page, n: NodeLite, marks?: TextMarks): void {
  const style = n.text?.style;
  if (!style) return;
  const lines = placeTextLines((s) => pg.d.measure(s, style), n, (st) => (s) => pg.d.measure(s, st));
  if (lines.length === 0) return;
  const base = resolvedFill(n);
  // Shading, borders and rules go behind the text.
  const decorations = paragraphDecorations((st) => (s) => pg.d.measure(s, st), n);
  if (marks && decorations.length > 0) pg.out.push("/Artifact BMC\n");
  for (const d of decorations) {
    const rect = `${p(d.x, d.y)} ${p(d.width, d.height)} re\n`;
    if (d.kind === "border") pg.out.push(`q\n${pg.gs(1, d.color.a)}${num(d.weight ?? 1)} w\n${pg.d.colors.rgbOps(d.color, true)}${rect}S\nQ\n`);
    else pg.out.push(`q\n${pg.gs(d.color.a, 1)}${pg.d.colors.rgbOps(d.color, false)}${rect}f\nQ\n`);
  }
  if (marks && decorations.length > 0) pg.out.push("EMC\n");
  pg.out.push("BT\n");
  let marked: number | null = null;
  for (const l of lines) {
    const segs = l.segments ?? [{ text: l.text, x: l.x, width: l.width, style }];
    const last = l.space ? segs.filter((s) => s.text !== "").at(-1) : undefined;
    for (const seg of segs) {
      if (seg.inline) marks?.anchored(seg.inline.id);
      if (seg.text === "" || seg.inline) continue;
      if (marks && marked !== (l.para ?? 0)) {
        if (marked !== null) pg.out.push("EMC\n");
        marked = l.para ?? 0;
        pg.out.push(marks.open(marked));
      }
      const st = seg.style;
      const font = pg.d.fonts.fontFor(st);
      const color = st.color ?? base;
      const paint = st.color ? pg.d.colors.paintOf({ ...n, bindings: undefined }, "", st.color) : pg.d.colors.paintOf(n, "fills.0", base);
      const a = seg.angle ?? 0;
      const c = Math.cos(a), s = Math.sin(a);
      // An italic drawn with an upright font leans (PdfFontRef.slant): a shear of the glyphs along the line.
      const k = font.slant ?? 0;
      // A list's marker, small capitals and a superscript are pieces of their own, each with its size and baseline.
      const pieces = l.segments ? piecesOfSegment(seg, l.y) : piecesOfLine(l);
      pieces.forEach((piece, i) => {
        if (piece.text === "") return;
        // Read aloud, a line that broke at a space needs it: "on the / quay" was "on thequay".
        const text = marks && seg === last && i === pieces.length - 1 && st.direction !== "rtl" ? `${piece.text} ` : piece.text;
        // Tz widens the spacing (Tc) too, and the layout does not with `horizontalScale`: divided, it comes out as laid out.
        pg.out.push(
          `${pg.gs(color.a, color.a)}${pg.d.colors.ops(paint, false)}${pdfName(font.res)} ${num(fontSizeOf(st) * piece.scale)} Tf\n` +
          `${num((st.letterSpacing ?? 0) / (st.horizontalScale || 1))} Tc ${num(stretchOf(st) * 100)} Tz\n` +
          `${num(c)} ${num(s)} ${num(s + k * c)} ${num(-c + k * s)} ${num(piece.x)} ${num(piece.y - (st.baselineShift ?? 0))} Tm\n${font.encode(forPdf(text, st.direction ? st.direction === "rtl" : undefined))} Tj\n`,
        );
      });
    }
  }
  if (marked !== null) pg.out.push("EMC\n");
  pg.out.push("ET\n");
  if (marks) pg.out.push("/Artifact BMC\n");
  for (const l of lines) {
    for (const seg of l.segments ?? [{ text: l.text, x: l.x, width: l.width, style, marker: false }]) {
      if (seg.text === "" || seg.angle || seg.marker) continue;
      const y = (seg.y ?? l.y) - (seg.style.baselineShift ?? 0);
      const bars = decorationBars(seg.style, y);
      if (bars.length === 0) continue;
      const color = seg.style.color ?? base;
      pg.out.push(`q\n${pg.gs(color.a, color.a)}${pg.d.colors.ops(pg.d.colors.paintOf({ ...n, bindings: undefined }, "", color), false)}`);
      for (const b of bars) pg.out.push(`${p(seg.x, b.y)} ${p(seg.width, b.height)} re f\n`);
      pg.out.push("Q\n");
    }
  }
  if (marks) pg.out.push("EMC\n");
}

// A clipping frame's box as a path (rotated around its centre), in the page's user space.
function boxPath(c: ClipBox): string {
  const [a, b, d, e] = rotatedCorners({ x: c.x, y: c.y, width: c.width, height: c.height }, c.rotation);
  return `${num(a.x)} ${num(a.y)} m ${num(b.x)} ${num(b.y)} l ${num(d.x)} ${num(d.y)} l ${num(e.x)} ${num(e.y)} l h\n`;
}

/** `page` with the node's own turn before it (see turnOp). */
function turnedSpace(n: NodeLite, page: Matrix): Matrix {
  if (n.rotation % 360 === 0) return page;
  const a = (n.rotation * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
  const t: Matrix = [cos, sin, -sin, cos, cx - cx * cos + cy * sin, cy - cx * sin - cy * cos];
  const mul = (x: number, y: number) => [x * page[0] + y * page[2], x * page[1] + y * page[3]] as const;
  const [e, f] = mul(t[4], t[5]);
  return [...mul(t[0], t[1]), ...mul(t[2], t[3]), e + page[4], f + page[5]];
}

// Turns the space around the centre of the node's box, one way or back. Nothing for an upright node.
function turnOp(n: NodeLite, way: 1 | -1): string {
  if (n.rotation % 360 === 0) return "";
  const a = (way * n.rotation * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
  const m = (v: number) => String(Math.round(v * 1e6) / 1e6 + 0);
  return `${m(cos)} ${m(sin)} ${m(-sin)} ${m(cos)} ${num(cx - cx * cos + cy * sin)} ${num(cy - cx * sin - cy * cos)} cm\n`;
}

function maskOutline(n: NodeLite): string | null {
  if (n.kind !== "vector" && isMaskShape(n)) return outline(n, true);
  if (n.kind === "vector") {
    const s = subPaths(n, true);
    return s === "" ? null : s;
  }
  return null;
}

/**
 * Renders `nodes` (already in draw order) into a content stream for a page whose top-left is `bounds`' top-left.
 * `noPrint` ids are skipped: nodes on a no-print layer do not reach the output.
 */
export function renderPage(deps: PageDeps, nodes: readonly NodeLite[], bounds: Bounds, skip: (n: NodeLite) => boolean = () => false, unit = PT): PageRender {
  const pg = new Page(deps);
  const clipOf = new Map<string, string>();
  const maskClip = new Map<string, string>();
  const clipOpen = new Set<string>();
  const tags: PdfTag[] = [];
  // Reading order: top to bottom, left to right by OBJECT; within a text its paragraphs, each followed by what is anchored in it.
  const reading: { id: string; parentId: string; x: number; y: number; items: (PdfTag | string)[] }[] = [];
  // y flipped, origin at the bounds' top-left, scaled to points.
  const page: Matrix = [unit, 0, 0, -unit, -bounds.x * unit, (bounds.y + bounds.height) * unit];
  pg.out.push(`${page.map(num).join(" ")} cm\n`);
  // What the groups draw with is known at the end of the page: they share its resources.
  let shared = 0;
  for (const n of nodes) {
    if (skip(n)) continue;
    if (n.isMask) {
      const path = maskOutline(n);
      if (path !== null) {
        // A turned mask: its path is written turned, and the space put back as it was. The clip stays.
        const clip = `${turnOp(n, 1)}${path}W* n\n${turnOp(n, -1)}`;
        clipOf.set(n.parentId, clip);
        maskClip.set(n.id, clip);
        continue;
      }
    }
    const clip = n.maskedBy ? n.maskedBy.map((id) => maskClip.get(id) ?? "").join("") : clipOf.get(n.parentId);
    // Tagged PDF: each paragraph and each image is a structure element; any other drawing is an artifact (not part of
    // the reading content), and so is what the master page puts on every page: running heads, page numbers.
    let marks: TextMarks | undefined;
    if (deps.tagged) {
      const { headingOf } = deps.tagged;
      const items: (PdfTag | string)[] = [];
      const add = (t: Omit<PdfTag, "mcid" | "nodeId">): string => {
        const tag: PdfTag = { mcid: tags.length, nodeId: n.id, ...t };
        tags.push(tag);
        items.push(tag);
        return `/${tag.role === "LI" ? "LBody" : tag.role} <</MCID ${tag.mcid}>> BDC\n`;
      };
      if (n.fromMaster) pg.out.push("/Artifact <</Type/Pagination>> BDC\n");
      else if (n.kind === "image") pg.out.push(add({ role: "Figure", alt: String(n.meta?.["alt"] ?? n.name ?? "") }));
      else if (n.kind === "text") {
        marks = {
          open: (para) => {
            const level = headingOf(n, para), marker = n.text?.rich?.paragraphs[para]?.marker;
            if (level > 0) return add({ role: `H${Math.min(6, level)}` });
            return add(marker ? { role: "LI", list: /[\p{L}\p{N}]/u.test(marker) ? "number" : "bullet" } : { role: "P" });
          },
          anchored: (id) => items.push(id),
        };
      } else pg.out.push("/Artifact BMC\n");
      reading.push({ id: n.id, parentId: n.parentId, x: n.x, y: n.y, items });
    }
    pg.out.push("q\n");
    if (n.meta?.["overprint"]) pg.out.push(pg.overprint(n.meta["overprint"]));
    if (clip && !clipOpen.has(n.id)) pg.out.push(clip);
    // Frames that clip their content: each one's (possibly rotated) box intersects the clip.
    for (const c of n.exportClips ?? []) pg.out.push(`${boxPath(c)}W n\n`);
    pg.out.push(turnOp(n, 1));
    // Node opacity and blend mode wrap the whole node; the paint's own alpha is applied inside.
    pg.nodeId = n.id;
    pg.nodeOpacity = 1;
    pg.d.colors.fillAlpha = pg.d.colors.strokeAlpha = 1;
    if (n.opacity !== 1 || n.blendMode) pg.out.push(pg.gs(n.opacity, n.opacity, n.blendMode));
    if (pg.d.flatten) pg.nodeOpacity = n.opacity;
    // The opacity is of the whole node: its parts, with the alpha of their own, are painted in a group and the group is faded.
    // (Flattened, the colours are opaque already and nothing shows through.)
    const whole = !pg.d.flatten && (n.opacity < 1 || (n.parts && n.blendMode)) && n.kind !== "text" && n.kind !== "image" ? pg.out : null;
    if (whole) pg.out = [];
    pg.space = whole ? [1, 0, 0, 1, 0, 0] : turnedSpace(n, page);
    if (n.kind === "text") drawText(pg, n, marks);
    else if (n.kind === "image") drawImage(pg, n);
    else if (n.parts) drawParts(pg, n, n.parts);
    else drawShape(pg, n);
    if (whole) {
      shared ||= pg.d.file.alloc();
      const box = inflateBounds(boundsOfNode(n), reachOf(n));
      const form = pg.d.file.stream(
        `/Type/XObject/Subtype/Form/BBox[${num(box.x)} ${num(box.y)} ${num(box.x + box.width)} ${num(box.y + box.height)}]/Group<</S/Transparency/CS${cmykDoc(pg) ? "/DeviceCMYK" : "/DeviceRGB"}>>/Resources ${shared} 0 R`,
        pg.out.join(""),
      );
      pg.xobjects.set(`Gr${form}`, form);
      pg.out = whole;
      pg.out.push(`/Gr${form} Do\n`);
    }
    pg.out.push("Q\n");
    if (deps.tagged && !marks) pg.out.push("EMC\n");
  }
  const res: string[] = [];
  if (pg.xobjects.size) res.push(`/XObject<<${[...pg.xobjects].map(([k, v]) => `${pdfName(k)} ${v} 0 R`).join(" ")}>>`);
  if (pg.gstates.length) res.push(`/ExtGState<<${pg.gstates.join(" ")}>>`);
  if (pg.shadings.length) res.push(`/Shading<<${pg.shadings.join(" ")}>>`);
  if (pg.patterns.length) res.push(`/Pattern<<${pg.patterns.join(" ")}>>`);
  if (shared) pg.d.file.set(shared, `<<${res.join("")}>>`);
  // What is anchored in a text is read there: an image, or a group (a table) with all it holds.
  const anchored = new Set(reading.flatMap((r) => r.items.filter((i): i is string => typeof i === "string")));
  const ordered = reading.sort((a, b) => a.y - b.y || a.x - b.x);
  const done = new Set<string>();
  const read = (r: (typeof reading)[number]): PdfTag[] => {
    if (done.has(r.id)) return [];
    done.add(r.id);
    return r.items.flatMap((i) => (typeof i === "string" ? ordered.filter((o) => o.id === i || o.parentId === i).flatMap(read) : i));
  };
  const inOrder = ordered.filter((r) => !anchored.has(r.id) && !anchored.has(r.parentId)).flatMap(read);
  return { content: pg.out.join(""), resources: res.join(""), placed: pg.placed, transparency: pg.transparency, baked: pg.baked, flattened: [...new Set(pg.flattened)], tags: inOrder };
}
