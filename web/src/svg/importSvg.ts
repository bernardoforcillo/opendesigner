import type { MessageKey, Vars } from "@/i18n";
import { MessageError } from "@/i18n/errors";
import { uuid } from "@/shared/uuid";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { NodeSchema, OpSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Node, Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyTransform, compose, rotateAround, type Transform } from "@/canvas/transform";
import { orderKeyBetween } from "@/store/orderKey";
import {
  toPbFills, toPbStrokes, toPbSubPaths, toPbTextStyle,
  type FillLite, type GradientLite, type StrokeLite, type SubPathLite, type TextStyleLite,
} from "@/store/types";
import { vectorBounds } from "@/store/vectorGeometry";
import {
  META_CAP, META_DASH, META_DASH_OFFSET, META_FILL_RULE, META_JOIN, META_MITER, META_NO_HAIRLINE,
} from "@/renderer/vectorStyle";
import { parseColor, type Rgba } from "@/svg/color";
import { cmdsToSubPaths, parsePathData, transformCmds, type PathCmd } from "@/svg/pathData";
import { computeStyle, declaredProps, parseCss, type CssRule, type Decl, type Props } from "@/svg/styles";
import {
  isTranslationM, lengthScaleOf, parseTransform, similarityOf, translateM,
} from "@/svg/transform";

// SVG IMPORT -> EDITABLE NODES.
//
// `importSvg(source, opts)` is PURE: text in, `createNode` ops out (in
// parent-before-children order, ready for a single gesture). It does not touch the store,
// does no network, does not decode images; the only I/O is DOMParser, which exists
// wherever the rest runs (browser, jsdom). Ids come from an injectable
// generator so tests are deterministic.
//
// WHAT BECOMES WHAT
//   <svg>                       -> a root GROUP (the thing that is selected,
//                                  moved and animated as a single object)
//   <g>, <a>, <switch>, <use>   -> nested GROUP (the structure is preserved)
//   <rect>/<circle>/<ellipse>   -> rect/ellipse node when the matrix is a
//                                  similarity (translation+uniform scale+
//                                  rotation), otherwise a PATH
//   <path>/<line>/<polyline>/
//   <polygon>                   -> vector node
//   <text>                      -> text node
//   <image data:...>            -> image node (the asset is loaded by whoever applies)
//
// TRANSFORMS ARE BAKED into the geometry: the model has no
// arbitrary per-node transforms, so every `transform` (and the viewBox) is
// composed into a matrix applied to anchors and handles. The only
// exception is the pure translation of a <g>, which becomes the group's x/y
// (so the group can still be moved/animated as expected).
//
// Everything the model cannot express (filters, masks, patterns, ...)
// produces ONE warning with a count and a fallback, never an exception. The only real
// errors are those that make importing impossible: not an SVG,
// too large, too many nodes.

export class SvgImportError extends MessageError {
  constructor(key: MessageKey, args?: Vars) {
    super(key, args);
    this.name = "SvgImportError";
  }
}

export const MAX_SVG_BYTES = 5 * 1024 * 1024;
export const MAX_SVG_NODES = 5000;
/** Maximum long side (world units) of the import: like the images' MAX_DROP_SIZE. */
export const DEFAULT_MAX_SIZE = 512;
// Elements visited in total (it also counts the <use>s that multiply): the cap
// on NODES alone does not stop a document that discards millions of them.
const MAX_VISITS = 100_000;
const MAX_DEPTH = 128;

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape";

/** An embedded asset (data URI) that whoever applies the ops still has to load. */
export interface PendingAsset {
  /** The image node created with assetHash "" to be filled in. */
  nodeId: string;
  mime: string;
  bytes: Uint8Array;
  name: string;
}

export interface ImportOptions {
  /** docId stamped in the ops (empty in pure tests). */
  docId?: string;
  /** The root group's parent (page id or container id). */
  parentId?: string;
  /** Order key of the root group (default: the first key). */
  orderKey?: string | null;
  /** Id generator (nodes and ops). Default: uuid() from @/shared/uuid. */
  newId?: () => string;
  /** Fallback name of the root group (e.g. the file name without extension). */
  name?: string;
  /** Maximum long side: the largest SVG is shrunk proportionally. */
  maxSize?: number;
  /** Explicit scale (wins over maxSize). */
  scale?: number;
  /** Points per unit of the page it lands on (default: a CSS pixel, 0.75). On a sheet, 1, a drawing measured in mm keeps its size. */
  pointsPerUnit?: number;
  /** Top-left corner of the root group in the parent's space. */
  at?: { x: number; y: number };
  /** Width of a text line (serves to align text-anchor). */
  measureText?: (text: string, style: TextStyleLite) => number;
  maxNodes?: number;
  maxBytes?: number;
  /** Internal: measures the content of an SVG without a viewBox (see measureContent). */
  probe?: boolean;
}

export interface ImportResult {
  ops: Op[];
  rootId: string;
  warnings: string[];
  /** The dimensions (world) of the root group: the scaled SVG viewport. */
  size: { width: number; height: number };
  /** How many nodes (groups included) were created. */
  nodeCount: number;
  assets: PendingAsset[];
}

// --- numeri e lunghezze -------------------------------------------------------

// Beyond this distance from the origin a coordinate is not a drawing: it is a
// hostile (or broken) file that would make the boxes overflow.
const MAX_COORD = 1e9;

const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

const UNIT: Record<string, number> = {
  "": 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96,
};

/** An SVG length in user px; `ref` is the base for percentages. */
function lengthOf(v: string | null | undefined, ref = 0, fontSize = 16): number | undefined {
  if (v == null) return undefined;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|rem|ex|%)?\s*$/i.exec(v);
  if (!m) return undefined;
  const n = Number(m[1]);
  // Non-finite or absurd values ("1e400") are not lengths: keeping them
  // would put Infinity/NaN in an op, which the server would reject.
  if (!Number.isFinite(n) || Math.abs(n) > MAX_COORD) return undefined;
  const u = (m[2] ?? "").toLowerCase();
  if (u === "%") return (n / 100) * ref;
  if (u === "em") return n * fontSize;
  if (u === "rem") return n * 16;
  if (u === "ex") return n * fontSize * 0.5;
  return n * UNIT[u];
}

function numberList(s: string | null | undefined): number[] {
  if (!s) return [];
  const out: number[] = [];
  const re = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) out.push(Number(m[0]));
  return out;
}

function opacityOf(v: string | undefined): number {
  if (v === undefined) return 1;
  const t = v.trim();
  const n = t.endsWith("%") ? parseFloat(t) / 100 : parseFloat(t);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

// --- the document -------------------------------------------------------------

const KNOWN_PREFIXES: Record<string, string> = {
  xlink: XLINK_NS,
  inkscape: INKSCAPE_NS,
  sodipodi: "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd",
  sketch: "http://www.bohemiancoding.com/sketch/ns",
  serif: "http://www.serif.com/",
  svg: SVG_NS,
};

// A hand-written SVG (or one obtained from innerHTML) often omits the xmlns: the
// browser digests it, a strict XML parser does not. Only the missing and known ones
// are added on the root tag, instead of rejecting a file that anyone
// would see render.
function withNamespaces(source: string): string {
  const m = /<svg\b[^>]*>/i.exec(source);
  if (!m) return source;
  let tag = m[0];
  let extra = "";
  if (!/\sxmlns\s*=/.test(tag)) extra += ` xmlns="${SVG_NS}"`;
  for (const [p, uri] of Object.entries(KNOWN_PREFIXES)) {
    if (p === "svg") continue;
    const used = new RegExp(`[\\s<]${p}:[\\w-]+`).test(source);
    if (used && !new RegExp(`xmlns:${p}\\s*=`).test(source)) extra += ` xmlns:${p}="${uri}"`;
  }
  if (extra === "") return source;
  tag = tag.replace(/<svg\b/i, (s) => s + extra);
  return source.slice(0, m.index) + tag + source.slice(m.index + m[0].length);
}

function byteLength(s: string): number {
  return typeof TextEncoder !== "undefined" ? new TextEncoder().encode(s).length : s.length;
}

function parseDocument(source: string, maxBytes: number): Document {
  if (typeof source !== "string" || source.trim() === "") throw new SvgImportError("the SVG file is empty");
  if (byteLength(source) > maxBytes) {
    throw new SvgImportError("the SVG file exceeds {n} MB: too large to be imported", { n: Math.round(maxBytes / 1024 / 1024) });
  }
  // XML entities defined by the document are the classic attack on parsers
  // (billion laughs, XXE): a design SVG does not need them, they are rejected.
  if (/<!ENTITY/i.test(source)) throw new SvgImportError("the SVG file contains XML entities: not imported for safety");
  const doc = new DOMParser().parseFromString(withNamespaces(source), "image/svg+xml");
  const err = doc.getElementsByTagName("parsererror");
  const root = doc.documentElement;
  if (err.length > 0 || !root || root.localName.toLowerCase() !== "svg") {
    throw new SvgImportError("the file is not a valid SVG");
  }
  return doc;
}

// --- the import context --------------------------------------------------------

interface Env {
  opts: ImportOptions;
  doc: Document;
  root: Element;
  ids: Map<string, Element>;
  ruleDecls: Map<Element, Decl[]>;
  declaredCache: Map<Element, Props>;
  ops: Op[];
  assets: PendingAsset[];
  warnings: Map<string, number>;
  counters: Map<string, number>;
  keys: Map<string, string | null>;
  nodeCount: number;
  visits: number;
  maxNodes: number;
  vbW: number;
  vbH: number;
  newId: () => string;
  docId: string;
  useStack: Set<Element>;
  scale: number;
}

interface State {
  /** From the element's user coordinates to the PARENT node's space. */
  M: Transform;
  /** Computed style of the parent (for inheritance). */
  style: Props;
  /** Product of the ancestors' `opacity` (groups do not draw it). */
  opacity: number;
  depth: number;
  /** The parent is hidden by display:none: the children stay, hidden. */
  hidden: boolean;
}

function warn(env: Env, message: string): void {
  env.warnings.set(message, (env.warnings.get(message) ?? 0) + 1);
}

function declared(env: Env, el: Element): Props {
  let p = env.declaredCache.get(el);
  if (!p) {
    p = declaredProps(el, env.ruleDecls.get(el));
    env.declaredCache.set(el, p);
  }
  return p;
}

function nextKey(env: Env, parentId: string): string {
  const k = orderKeyBetween(env.keys.get(parentId) ?? null, null);
  env.keys.set(parentId, k);
  return k;
}

function pushNode(env: Env, node: Node): number {
  if (env.nodeCount >= env.maxNodes) {
    throw new SvgImportError("the SVG has too many elements (over {n}): not imported", { n: env.maxNodes });
  }
  env.nodeCount++;
  env.ops.push(create(OpSchema, {
    opId: env.newId(), docId: env.docId, kind: { case: "createNode", value: { node } },
  }));
  return env.ops.length - 1;
}

// --- nomi ---------------------------------------------------------------------

function cleanName(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

// The label the author gave the element, if any: it is what the animation
// will use to address it, so it takes precedence over any generated name.
function labelOf(el: Element, withId = true): string {
  const candidates = [
    el.getAttributeNS(INKSCAPE_NS, "label") ?? el.getAttribute("inkscape:label"),
    el.getAttribute("data-name"),
    withId ? el.getAttribute("id") : null,
    el.getAttribute("aria-label"),
  ];
  for (const c of candidates) {
    const n = c ? cleanName(c) : "";
    if (n !== "") return n;
  }
  return "";
}

function nameOf(env: Env, el: Element, base: string): string {
  const label = labelOf(el);
  if (label !== "") return label;
  const n = (env.counters.get(base) ?? 0) + 1;
  env.counters.set(base, n);
  return `${base} ${n}`;
}

// --- paint e gradienti --------------------------------------------------------

const NO_FILL: FillLite = { r: 0, g: 0, b: 0, a: 0 };

type PaintSpec =
  | { t: "none" }
  | { t: "color"; c: Rgba }
  | { t: "grad"; el: Element };

function parsePaint(env: Env, raw: string | undefined, style: Props, fallbackNone: boolean): PaintSpec {
  const dflt: PaintSpec = fallbackNone ? { t: "none" } : { t: "color", c: { r: 0, g: 0, b: 0, a: 1 } };
  if (raw === undefined) return dflt;
  const v = raw.trim();
  if (v === "" ) return dflt;
  const low = v.toLowerCase();
  if (low === "none") return { t: "none" };
  const currentColor = (): Rgba => parseColor(style.get("color") ?? "") ?? { r: 0, g: 0, b: 0, a: 1 };
  if (low === "currentcolor") return { t: "color", c: currentColor() };
  const u = /^url\(\s*(['"]?)([^'")]*)\1\s*\)\s*(.*)$/i.exec(v);
  if (u) {
    const fb = u[3].trim();
    const fbSpec: PaintSpec | null = fb === ""
      ? null
      : fb.toLowerCase() === "none" ? { t: "none" }
      : fb.toLowerCase() === "currentcolor" ? { t: "color", c: currentColor() }
      : (() => { const c = parseColor(fb); return c ? { t: "color" as const, c } : null; })();
    if (!u[2].startsWith("#")) {
      warn(env, "external paint reference ignored");
      return fbSpec ?? { t: "none" };
    }
    const target = env.ids.get(u[2].slice(1));
    const tag = target?.localName;
    if (tag === "linearGradient" || tag === "radialGradient") return { t: "grad", el: target as Element };
    if (tag === "pattern") {
      warn(env, "unsupported pattern: replaced by a gray");
      return fbSpec ?? { t: "color", c: { r: 0.5, g: 0.5, b: 0.5, a: 1 } };
    }
    warn(env, `paint "${u[2]}" not found`);
    return fbSpec ?? { t: "none" };
  }
  if (low === "context-fill" || low === "context-stroke") return dflt;
  const c = parseColor(v);
  if (c) return { t: "color", c };
  warn(env, `color "${v.slice(0, 30)}" not recognized`);
  return dflt;
}

interface GradStop { offset: number; color: Rgba }

interface GradDef {
  radial: boolean;
  attr: (name: string) => string | null;
  stops: GradStop[];
}

function hrefOf(el: Element): string | null {
  return el.getAttribute("href") ?? el.getAttributeNS(XLINK_NS, "href") ?? el.getAttribute("xlink:href");
}

function resolveGradient(env: Env, el: Element): GradDef {
  const chain: Element[] = [];
  let cur: Element | undefined = el;
  while (cur && chain.length < 12 && !chain.includes(cur)) {
    chain.push(cur);
    const h = hrefOf(cur);
    cur = h && h.startsWith("#") ? env.ids.get(h.slice(1)) : undefined;
    if (cur && cur.localName !== "linearGradient" && cur.localName !== "radialGradient") cur = undefined;
  }
  const attr = (name: string): string | null => {
    for (const g of chain) {
      const v = g.getAttribute(name);
      if (v !== null && v.trim() !== "") return v.trim();
    }
    return null;
  };
  const stopHolder = chain.find((g) => childElements(g).some((c) => c.localName === "stop"));
  const stops: GradStop[] = [];
  let prev = 0;
  for (const s of (stopHolder ? childElements(stopHolder) : [])) {
    if (s.localName !== "stop") continue;
    const p = declared(env, s);
    const rawOff = s.getAttribute("offset") ?? "0";
    let off = rawOff.trim().endsWith("%") ? parseFloat(rawOff) / 100 : parseFloat(rawOff);
    if (!Number.isFinite(off)) off = 0;
    off = Math.min(1, Math.max(prev, Math.max(0, off)));
    prev = off;
    const raw = p.get("stop-color");
    const col = raw === undefined ? { r: 0, g: 0, b: 0, a: 1 }
      : raw.trim().toLowerCase() === "currentcolor" ? (parseColor(p.get("color") ?? "") ?? { r: 0, g: 0, b: 0, a: 1 })
      : (parseColor(raw) ?? { r: 0, g: 0, b: 0, a: 1 });
    const so = opacityOf(p.get("stop-opacity"));
    stops.push({ offset: off, color: { ...col, a: col.a * so } });
  }
  return { radial: el.localName === "radialGradient", attr, stops };
}

/** The geometry in which a paint is evaluated: it serves to normalize gradients. */
interface PaintGeom {
  /** The node's box in the parent's space (unrotated). */
  box: { x: number; y: number; width: number; height: number };
  rotation: number;
  /** From the element's user coordinates to the parent node's space. */
  M: Transform;
  /** User-space bounding box of the element (for objectBoundingBox). Lazy. */
  userBBox: () => { x: number; y: number; width: number; height: number } | null;
}

function solidOf(c: Rgba, alphaMul: number): FillLite {
  return { r: c.r, g: c.g, b: c.b, a: c.a * alphaMul };
}

function gradientPaint(env: Env, el: Element, g: PaintGeom, alphaMul: number): FillLite | null {
  const def = resolveGradient(env, el);
  if (def.stops.length === 0) return null;
  const first = def.stops[0].color;
  const last = def.stops[def.stops.length - 1].color;
  if (def.stops.length === 1) return solidOf(first, alphaMul);

  const spread = def.attr("spreadMethod");
  if (spread && spread !== "pad") warn(env, `gradient with spreadMethod="${spread}": rendered as "pad"`);

  const obb = (def.attr("gradientUnits") ?? "objectBoundingBox") !== "userSpaceOnUse";
  const gt = parseTransform(def.attr("gradientTransform")).matrix;
  let total: Transform;
  if (obb) {
    const bb = g.userBBox();
    if (!bb || !(bb.width > 0) || !(bb.height > 0)) return solidOf(first, alphaMul);
    total = compose(compose(g.M, { a: bb.width, b: 0, c: 0, d: bb.height, e: bb.x, f: bb.y }), gt);
  } else {
    total = compose(g.M, gt);
  }
  // Coordinates: in bbox they are fractions (number or %), in user space they are
  // lengths with percentages referred to the viewport.
  const coord = (name: string, dflt: string, axis: "x" | "y" | "d"): number => {
    const raw = def.attr(name) ?? dflt;
    if (obb) {
      const t = raw.trim();
      const n = t.endsWith("%") ? parseFloat(t) / 100 : parseFloat(t);
      return Number.isFinite(n) ? n : 0;
    }
    const ref = axis === "x" ? env.vbW : axis === "y" ? env.vbH : Math.hypot(env.vbW, env.vbH) / Math.SQRT2;
    return lengthOf(raw, ref) ?? 0;
  };
  const { box, rotation } = g;
  if (!(box.width > 0) || !(box.height > 0)) return solidOf(first, alphaMul);
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // From the parent's space to the node's NORMALIZED box (canceling the
  // rotation, which the renderer applies to the context).
  const norm = (p: { x: number; y: number }) => {
    const q = rotation === 0 ? p : rotateAround(p, center, -rotation);
    return { x: (q.x - box.x) / box.width, y: (q.y - box.y) / box.height };
  };
  const stops = def.stops.map((s) => ({
    color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a * alphaMul },
    position: s.offset,
  }));
  let gradient: GradientLite;
  if (!def.radial) {
    const qx1 = coord("x1", obb ? "0" : "0%", "x"), qy1 = coord("y1", obb ? "0" : "0%", "y");
    const qx2 = coord("x2", obb ? "1" : "100%", "x"), qy2 = coord("y2", "0" + (obb ? "" : "%"), "y");
    const dx = qx2 - qx1, dy = qy2 - qy1;
    const len2 = dx * dx + dy * dy;
    const det = total.a * total.d - total.b * total.c;
    // x1==x2 and y1==y2: by spec the area is painted with the color of the last stop.
    if (!(len2 > 0)) return solidOf(last, alphaMul);
    if (!(Math.abs(det) > 1e-12)) return solidOf(first, alphaMul);
    const p1 = applyTransform(total, qx1, qy1);
    // A linear gradient is a COVECTOR: t(P) = (P - p1)·g. With a
    // non-similarity matrix (non-square bbox in objectBoundingBox, non-uniform scale,
    // skew) the covector is NOT the transformed vector p2-p1: it is its
    // inverse-transpose. The model (like the canvas) has isolines orthogonal
    // to the axis, so a p1->p2 axis is rebuilt with that covector and the
    // result is EXACT even under skew, not an approximation.
    const cx = dx / len2, cy = dy / len2;
    const gx = (total.d * cx - total.b * cy) / det;
    const gy = (-total.c * cx + total.a * cy) / det;
    const g2 = gx * gx + gy * gy;
    if (!(g2 > 0)) return solidOf(first, alphaMul);
    const p2 = { x: p1.x + gx / g2, y: p1.y + gy / g2 };
    const n1 = norm(p1);
    const n2 = norm(p2);
    gradient = { kind: "linear", stops, x1: n1.x, y1: n1.y, x2: n2.x, y2: n2.y };
  } else {
    const cx = coord("cx", obb ? "0.5" : "50%", "x");
    const cy = coord("cy", obb ? "0.5" : "50%", "y");
    const r = coord("r", obb ? "0.5" : "50%", "d");
    if (!(r > 0)) return solidOf(last, alphaMul);
    const fx = def.attr("fx");
    const fy = def.attr("fy");
    if ((fx !== null && coord("fx", "0", "x") !== cx) || (fy !== null && coord("fy", "0", "y") !== cy)) {
      warn(env, "radial gradient with off-center focus: rendered centered");
    }
    const c = applyTransform(total, cx, cy);
    const ex = applyTransform(total, cx + r, cy);
    const ey = applyTransform(total, cx, cy + r);
    const rx = Math.hypot(ex.x - c.x, ex.y - c.y);
    const ry = Math.hypot(ey.x - c.x, ey.y - c.y);
    // The model has a single radius (circle): for an ellipse the
    // geometric mean is taken. Exact when the bbox is square.
    const rad = Math.sqrt(rx * ry);
    if (Math.abs(rx - ry) > 0.02 * Math.max(rx, ry)) warn(env, "elliptical radial gradient approximated by a circle");
    const n1 = norm(c);
    gradient = { kind: "radial", stops, x1: n1.x, y1: n1.y, x2: n1.x + rad / box.width, y2: n1.y };
  }
  return { ...stops[0].color, gradient };
}

function resolveFill(env: Env, spec: PaintSpec, opacity: number, g: PaintGeom): FillLite | null {
  if (spec.t === "none") return null;
  if (spec.t === "color") return solidOf(spec.c, opacity);
  return gradientPaint(env, spec.el, g, opacity);
}

// --- foglie --------------------------------------------------------------------

type Box = { x: number; y: number; width: number; height: number };

interface LeafSpec {
  kind: "rect" | "ellipse" | "vector" | "text" | "image";
  base: string;
  box: Box;
  rotation: number;
  cornerRadius?: number;
  /** The radius in USER units (cornerRadius is already scaled): it serves to redo the path. */
  userRadius?: number;
  subpaths?: SubPathLite[];
  text?: { content: string; style: TextStyleLite };
  image?: { bytes: Uint8Array; mime: string };
  M: Transform;
  userBBox: () => Box | null;
  /** The tag, for exceptions (line is not filled). */
  tag: string;
  /** For the text node's name. */
  nameHint?: string;
}

function strokeSpecOf(env: Env, style: Props, M: Transform, g: PaintGeom): {
  stroke: StrokeLite | null; cap: string; join: string; miter: number; dash: number[]; dashOffset: number;
} {
  const none = { stroke: null, cap: "butt", join: "miter", miter: 4, dash: [] as number[], dashOffset: 0 };
  const spec = parsePaint(env, style.get("stroke"), style, true);
  if (spec.t === "none") return none;
  const sf = lengthScaleOf(M);
  const fs = lengthOf(style.get("font-size"), 16) ?? 16;
  const w = (lengthOf(style.get("stroke-width"), Math.hypot(env.vbW, env.vbH) / Math.SQRT2, fs) ?? 1) * sf;
  if (!(w > 0)) return none;
  const so = opacityOf(style.get("stroke-opacity"));
  const paint = resolveFill(env, spec, so, g);
  if (!paint) return none;
  const capRaw = style.get("stroke-linecap")?.trim();
  const joinRaw = style.get("stroke-linejoin")?.trim();
  const miter = Number(style.get("stroke-miterlimit"));
  const dashRaw = style.get("stroke-dasharray");
  let dash: number[] = [];
  if (dashRaw && dashRaw.trim().toLowerCase() !== "none") {
    dash = dashRaw.split(/[\s,]+/).filter((s) => s !== "")
      .map((s) => (lengthOf(s, Math.hypot(env.vbW, env.vbH) / Math.SQRT2, fs) ?? NaN) * sf);
    if (dash.some((d) => !Number.isFinite(d) || d < 0) || !dash.some((d) => d > 0)) dash = [];
  }
  return {
    stroke: { color: paint, weight: r4(w), align: "center" },
    cap: capRaw === "round" || capRaw === "square" ? capRaw : "butt",
    join: joinRaw === "round" || joinRaw === "bevel" ? joinRaw : "miter",
    miter: Number.isFinite(miter) && miter >= 1 ? miter : 4,
    dash,
    dashOffset: (lengthOf(style.get("stroke-dashoffset"), 0, fs) ?? 0) * sf,
  };
}

function emitLeaf(
  env: Env,
  parentId: string,
  el: Element,
  spec: LeafSpec,
  style: Props,
  st: State,
  opacity: number,
  visible: boolean,
): void {
  const isText = spec.kind === "text";
  const isImage = spec.kind === "image";
  const geom: PaintGeom = { box: spec.box, rotation: spec.rotation, M: spec.M, userBBox: spec.userBBox };

  // FILL. `fill="none"` is a TRANSPARENT fill and not an empty
  // list: for the model `fills: []` means "the shapes' default gray"
  // (renderer/canvasRenderer.ts::resolvedFill), the opposite.
  let fills: FillLite[] = [NO_FILL];
  let fillVisible = false;
  if (!isImage) {
    const fSpec = parsePaint(env, style.get("fill"), style, false);
    const fo = opacityOf(style.get("fill-opacity"));
    const f = resolveFill(env, fSpec, fo, geom);
    if (f) { fills = [f]; fillVisible = f.a > 0 || f.gradient !== undefined; }
  }

  let strokes: StrokeLite[] = [];
  const strokeInfo = strokeSpecOf(env, style, spec.M, geom);
  if (!isImage && strokeInfo.stroke) strokes = [strokeInfo.stroke];

  let kind = spec.kind;
  let subpaths = spec.subpaths;
  let box = spec.box;
  let rotation = spec.rotation;
  let cornerRadius = spec.cornerRadius ?? 0;
  const hasStroke = strokes.length > 0;

  // Shapes the renderer cannot dash/round on the corners:
  // they become paths (which carry cap/join/dash in the meta) instead of losing
  // their look. A rect with a radius has no corners, so the join does not matter.
  if (hasStroke && (kind === "rect" || kind === "ellipse")) {
    const needPath = strokeInfo.dash.length > 0
      || (kind === "rect" && cornerRadius === 0 && strokeInfo.join !== "miter");
    if (needPath) {
      const n = shapeAsPath(spec, st.M);
      if (n) { kind = "vector"; subpaths = n.subpaths; box = n.box; rotation = 0; }
    }
  }

  // An OPEN filled path: SVG implicitly closes it for the
  // fill, the model fills only closed ones. Without a stroke the closure
  // is invisible and is done; with a stroke it would change the drawing, it is flagged.
  if (kind === "vector" && subpaths && fillVisible && spec.tag !== "line") {
    const hasOpen = subpaths.some((sp) => !sp.closed && sp.anchors.length > 2);
    if (hasOpen) {
      if (!hasStroke) subpaths = subpaths.map((sp) => (sp.anchors.length > 2 ? { ...sp, closed: true } : sp));
      else warn(env, "open path with fill and stroke: the fill is not drawn");
    }
  }

  const meta: Record<string, string> = {};
  if (kind === "vector") {
    meta[META_NO_HAIRLINE] = "0";
    const rule = style.get("fill-rule")?.trim();
    meta[META_FILL_RULE] = rule === "evenodd" ? "evenodd" : "nonzero";
    if (hasStroke) {
      if (strokeInfo.cap !== "butt") meta[META_CAP] = strokeInfo.cap;
      if (strokeInfo.join !== "miter") meta[META_JOIN] = strokeInfo.join;
      meta[META_MITER] = String(r4(strokeInfo.miter));
      if (strokeInfo.dash.length > 0) {
        meta[META_DASH] = strokeInfo.dash.map((d) => String(r4(d))).join(",");
        if (strokeInfo.dashOffset !== 0) meta[META_DASH_OFFSET] = String(r4(strokeInfo.dashOffset));
      }
    }
  }

  const id = env.newId();
  // An author label (id, inkscape:label, ...) always wins; for
  // text, lacking one, the name is the content (as in every editor).
  const name = isText && spec.nameHint && labelOf(el) === ""
    ? (cleanName(spec.nameHint) || nameOf(env, el, spec.base))
    : nameOf(env, el, spec.base);

  const node = create(NodeSchema, {
    id,
    parentId,
    orderKey: nextKey(env, parentId),
    name,
    visible,
    opacity: r4(opacity),
    x: r4(box.x), y: r4(box.y), width: r4(box.width), height: r4(box.height),
    rotation: r4(rotation),
    fills: isImage ? [] : toPbFills(fills),
    strokes: toPbStrokes(strokes),
    meta,
    shape: shapeInit(kind, spec, subpaths, cornerRadius),
  });
  pushNode(env, node);
  if (isImage && spec.image) {
    env.assets.push({ nodeId: id, mime: spec.image.mime, bytes: spec.image.bytes, name });
  }
}

function shapeInit(kind: LeafSpec["kind"], spec: LeafSpec, subpaths: SubPathLite[] | undefined, cornerRadius: number): MessageInitShape<typeof NodeSchema>["shape"] {
  switch (kind) {
    case "ellipse": return { case: "ellipse" as const, value: {} };
    case "vector": return { case: "vector" as const, value: { subpaths: toPbSubPaths(subpaths ?? []) } };
    case "text": return {
      case: "text" as const,
      value: { content: spec.text?.content ?? "", style: toPbTextStyle(spec.text?.style as TextStyleLite) },
    };
    case "image": return { case: "image" as const, value: { assetHash: "" } };
    default: return { case: "rect" as const, value: { cornerRadius: r4(cornerRadius) } };
  }
}

// The subpaths NORMALIZED to the box and the box, from commands already in the
// parent's space. It respects the proto's invariant: after writing the local bbox
// of the geometry is (0,0)-(width,height), and it is the TRUE bbox of the curves.
function normalizeVector(cmds: readonly PathCmd[]): { subpaths: SubPathLite[]; box: Box } | null {
  const raw = cmdsToSubPaths(cmds);
  if (raw.length === 0) return null;
  const b = vectorBounds(raw);
  if (![b.x, b.y, b.width, b.height].every((v) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD)) return null;
  const subpaths = raw.map((sp) => ({
    closed: sp.closed,
    anchors: sp.anchors.map((a) => ({
      x: r4(a.x - b.x), y: r4(a.y - b.y), inX: r4(a.inX), inY: r4(a.inY), outX: r4(a.outX), outY: r4(a.outY),
    })),
  }));
  return { subpaths, box: { x: b.x, y: b.y, width: b.width, height: b.height } };
}

/** A rect/ellipse as a path in the parent's space (for conversions). */
function shapeAsPath(spec: LeafSpec, _M: Transform): { subpaths: SubPathLite[]; box: Box } | null {
  void _M;
  const bb = spec.userBBox();
  if (!bb) return null;
  const cmds = spec.kind === "ellipse"
    ? ellipseCmds(bb.x + bb.width / 2, bb.y + bb.height / 2, bb.width / 2, bb.height / 2)
    : roundedRectCmds(bb.x, bb.y, bb.width, bb.height, spec.userRadius ?? 0, spec.userRadius ?? 0);
  return normalizeVector(transformCmds(cmds, spec.M));
}

function ellipseCmds(cx: number, cy: number, rx: number, ry: number): PathCmd[] {
  const d = `M${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}Z`;
  return parsePathData(d).cmds;
}

function roundedRectCmds(x: number, y: number, w: number, h: number, rx: number, ry: number): PathCmd[] {
  if (!(rx > 0) && !(ry > 0)) return parsePathData(`M${x} ${y}H${x + w}V${y + h}H${x}Z`).cmds;
  const d =
    `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}` +
    `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}` +
    `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
  return parsePathData(d).cmds;
}

// --- visita --------------------------------------------------------------------

const SKIPPED = new Set([
  "defs", "style", "title", "desc", "metadata", "linearGradient", "radialGradient", "pattern",
  "clipPath", "mask", "marker", "filter", "symbol", "script", "foreignObject",
  "animate", "animateTransform", "animateMotion", "set", "mpath",
  "namedview", "font", "font-face", "view", "cursor", "color-profile",
]);
const ANIMATIONS = new Set(["animate", "animateTransform", "animateMotion", "set"]);
const SHAPES = new Set(["rect", "circle", "ellipse", "line", "polyline", "polygon", "path"]);
const CONTAINERS = new Set(["g", "a", "switch", "svg"]);

function isSvgElement(el: Element): boolean {
  return el.namespaceURI === SVG_NS || el.namespaceURI === null || el.namespaceURI === "";
}

// The ELEMENT children in an array, walking the chain of siblings: index
// access on an HTMLCollection costs O(n) in jsdom (quadratic on thousands
// of children: 5000 shapes = 4 seconds), while firstElementChild/nextElementSibling
// are O(1) everywhere.
function childElements(el: Element): Element[] {
  const out: Element[] = [];
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) out.push(c);
  return out;
}

function walkChildren(env: Env, container: Element, parentId: string, st: State): void {
  for (const child of childElements(container)) walkElement(env, child, parentId, st);
}

function viewBoxMatrix(
  vb: { x: number; y: number; w: number; h: number },
  W: number,
  H: number,
  par: string | null,
): Transform {
  const parts = (par ?? "xMidYMid meet").trim().split(/\s+/).filter((p) => p !== "defer");
  const align = parts[0] ?? "xMidYMid";
  const slice = parts[1] === "slice";
  const sx = W / vb.w;
  const sy = H / vb.h;
  if (align === "none") return { a: sx, b: 0, c: 0, d: sy, e: -vb.x * sx, f: -vb.y * sy };
  const u = slice ? Math.max(sx, sy) : Math.min(sx, sy);
  const ax = align.includes("xMin") ? 0 : align.includes("xMax") ? 1 : 0.5;
  const ay = align.includes("YMin") ? 0 : align.includes("YMax") ? 1 : 0.5;
  return {
    a: u, b: 0, c: 0, d: u,
    e: ax * (W - vb.w * u) - vb.x * u,
    f: ay * (H - vb.h * u) - vb.y * u,
  };
}

function parseViewBox(s: string | null): { x: number; y: number; w: number; h: number } | null {
  const v = numberList(s);
  if (v.length !== 4 || !(v[2] > 0) || !(v[3] > 0)) return null;
  return { x: v[0], y: v[1], w: v[2], h: v[3] };
}

function walkElement(env: Env, el: Element, parentId: string, st: State): void {
  if (++env.visits > MAX_VISITS) throw new SvgImportError("the SVG is too complex: not imported");
  const tag = el.localName;
  if (!isSvgElement(el)) return;
  if (SKIPPED.has(tag)) {
    if (ANIMATIONS.has(tag)) warn(env, "SMIL animation ignored");
    else if (tag === "foreignObject") warn(env, "<foreignObject> removed");
    else if (tag === "script") warn(env, "<script> removed");
    return;
  }
  if (st.depth > MAX_DEPTH) { warn(env, "nesting too deep: branch ignored"); return; }

  const own = declared(env, el);
  const style = computeStyle(own, st.style);
  const display = own.get("display")?.trim();
  const hiddenSelf = display === "none";
  const vis = style.get("visibility")?.trim();
  const visible = !st.hidden && !hiddenSelf && vis !== "hidden" && vis !== "collapse";

  for (const [prop, label] of [["filter", "filter"], ["clip-path", "clip-path"], ["mask", "mask"], ["mix-blend-mode", "blend mode"]] as const) {
    const v = own.get(prop)?.trim();
    if (v && v !== "none" && v !== "normal") warn(env, `${label} not supported: ignored`);
  }
  for (const m of ["marker-start", "marker-mid", "marker-end"]) {
    const v = own.get(m)?.trim();
    if (v && v !== "none") { warn(env, "marker not supported: ignored"); break; }
  }

  const tr = parseTransform(own.get("transform") ?? el.getAttribute("transform"));
  if (!tr.ok) warn(env, "invalid transform: partly ignored");
  const opacity = st.opacity * opacityOf(own.get("opacity"));

  if (tag === "use") return walkUse(env, el, parentId, st, style, tr.matrix, opacity, visible, hiddenSelf);
  if (CONTAINERS.has(tag)) {
    return walkContainer(env, el, parentId, st, style, tr.matrix, opacity, visible, hiddenSelf);
  }
  if (!SHAPES.has(tag) && tag !== "text" && tag !== "image") return; // unknown element: ignored

  const M = compose(st.M, tr.matrix);
  const fs = lengthOf(style.get("font-size"), 16) ?? 16;
  const lenX = (a: string) => lengthOf(el.getAttribute(a), env.vbW, fs);
  const lenY = (a: string) => lengthOf(el.getAttribute(a), env.vbH, fs);
  const lenD = (a: string) => lengthOf(el.getAttribute(a), Math.hypot(env.vbW, env.vbH) / Math.SQRT2, fs);
  const leaf = (spec: LeafSpec) => emitLeaf(env, parentId, el, spec, style, st, opacity, visible);

  switch (tag) {
    case "rect": {
      const x = lenX("x") ?? 0, y = lenY("y") ?? 0;
      const w = lenX("width") ?? 0, h = lenY("height") ?? 0;
      if (!(w > 0) || !(h > 0)) return;
      let rx = lenX("rx"), ry = lenY("ry");
      if (rx === undefined && ry === undefined) { rx = 0; ry = 0; }
      else if (rx === undefined) rx = ry;
      else if (ry === undefined) ry = rx;
      rx = Math.min(Math.max(0, rx ?? 0), w / 2);
      ry = Math.min(Math.max(0, ry ?? 0), h / 2);
      const bbox = { x, y, width: w, height: h };
      const sim = similarityOf(M);
      if (sim && rx === ry) {
        const c = applyTransform(M, x + w / 2, y + h / 2);
        leaf({
          kind: "rect", base: "Rectangle", tag,
          box: { x: c.x - (w * sim.s) / 2, y: c.y - (h * sim.s) / 2, width: w * sim.s, height: h * sim.s },
          rotation: sim.rotation, cornerRadius: rx * sim.s, userRadius: rx, M, userBBox: () => bbox,
        });
        return;
      }
      const n = normalizeVector(transformCmds(roundedRectCmds(x, y, w, h, rx, ry), M));
      if (n) leaf({ kind: "vector", base: "Rectangle", tag, box: n.box, rotation: 0, subpaths: n.subpaths, M, userBBox: () => bbox });
      return;
    }
    case "circle":
    case "ellipse": {
      const cx = lenX("cx") ?? 0, cy = lenY("cy") ?? 0;
      let rx: number | undefined, ry: number | undefined;
      if (tag === "circle") { rx = ry = lenD("r"); }
      else {
        rx = lenX("rx"); ry = lenY("ry");
        if (rx === undefined) rx = ry; else if (ry === undefined) ry = rx;
      }
      if (!(rx !== undefined && ry !== undefined && rx > 0 && ry > 0)) return;
      const bbox = { x: cx - rx, y: cy - ry, width: 2 * rx, height: 2 * ry };
      const sim = similarityOf(M);
      const base = tag === "circle" ? "Circle" : "Ellipse";
      if (sim) {
        const c = applyTransform(M, cx, cy);
        leaf({
          kind: "ellipse", base, tag,
          box: { x: c.x - rx * sim.s, y: c.y - ry * sim.s, width: 2 * rx * sim.s, height: 2 * ry * sim.s },
          rotation: sim.rotation, M, userBBox: () => bbox,
        });
        return;
      }
      const n = normalizeVector(transformCmds(ellipseCmds(cx, cy, rx, ry), M));
      if (n) leaf({ kind: "vector", base, tag, box: n.box, rotation: 0, subpaths: n.subpaths, M, userBBox: () => bbox });
      return;
    }
    case "line": {
      const x1 = lenX("x1") ?? 0, y1 = lenY("y1") ?? 0, x2 = lenX("x2") ?? 0, y2 = lenY("y2") ?? 0;
      const cmds: PathCmd[] = [{ t: "M", x: x1, y: y1 }, { t: "L", x: x2, y: y2 }];
      emitPathLike(env, leaf, "Line", tag, cmds, M);
      return;
    }
    case "polyline":
    case "polygon": {
      const pts = numberList(el.getAttribute("points"));
      if (pts.length % 2 === 1) { pts.pop(); warn(env, "points with an odd number of coordinates: the last one is ignored"); }
      if (pts.length < 4) return;
      const cmds: PathCmd[] = [];
      for (let i = 0; i < pts.length; i += 2) cmds.push({ t: i === 0 ? "M" : "L", x: pts[i], y: pts[i + 1] });
      if (tag === "polygon") cmds.push({ t: "Z" });
      emitPathLike(env, leaf, tag === "polygon" ? "Polygon" : "Polyline", tag, cmds, M);
      return;
    }
    case "path": {
      const parsed = parsePathData(el.getAttribute("d") ?? "");
      if (parsed.error) warn(env, "path with invalid data: drawn up to the error");
      if (parsed.cmds.length === 0) return;
      emitPathLike(env, leaf, "Path", tag, parsed.cmds, M);
      return;
    }
    case "text":
      return emitText(env, el, parentId, st, style, M, opacity, visible);
    case "image":
      return emitImage(env, el, leaf, M, lenX, lenY);
  }
}

function emitPathLike(
  env: Env,
  leaf: (s: LeafSpec) => void,
  base: string,
  tag: string,
  cmds: PathCmd[],
  M: Transform,
): void {
  void env;
  const n = normalizeVector(transformCmds(cmds, M));
  if (!n) return;
  leaf({
    kind: "vector", base, tag, box: n.box, rotation: 0, subpaths: n.subpaths, M,
    // The USER bbox (before M) serves only objectBoundingBox gradients.
    userBBox: () => {
      const raw = cmdsToSubPaths(cmds);
      if (raw.length === 0) return null;
      const b = vectorBounds(raw);
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    },
  });
}

function walkContainer(
  env: Env, el: Element, parentId: string, st: State, style: Props,
  T: Transform, opacity: number, visible: boolean, hiddenSelf: boolean,
  extra?: { name?: string },
): void {
  let M2: Transform;
  let gx = 0, gy = 0;
  let inner = T;
  // nested <svg>: x/y + viewBox -> width/height.
  if (el.localName === "svg" || el.localName === "symbol") {
    const x = lengthOf(el.getAttribute("x"), env.vbW) ?? 0;
    const y = lengthOf(el.getAttribute("y"), env.vbH) ?? 0;
    const vb = parseViewBox(el.getAttribute("viewBox"));
    const w = lengthOf(el.getAttribute("width"), env.vbW);
    const h = lengthOf(el.getAttribute("height"), env.vbH);
    let local = translateM(x, y);
    if (vb && w !== undefined && h !== undefined && w > 0 && h > 0) {
      local = compose(local, viewBoxMatrix(vb, w, h, el.getAttribute("preserveAspectRatio")));
    } else if (vb) {
      local = compose(local, translateM(-vb.x, -vb.y));
    }
    inner = compose(T, local);
  }
  if (isTranslationM(inner) && (inner.e !== 0 || inner.f !== 0)) {
    // A pure translation stays the GROUP's x/y: it can still be moved and
    // animated as a group. The delta is in the parent's space (linear part
    // of M, without its translation: the parent already applies that).
    gx = st.M.a * inner.e + st.M.c * inner.f;
    gy = st.M.b * inner.e + st.M.d * inner.f;
    M2 = st.M;
  } else {
    M2 = compose(st.M, inner);
  }
  const id = env.newId();
  const node = create(NodeSchema, {
    id, parentId, orderKey: nextKey(env, parentId),
    name: extra?.name ?? nameOf(env, el, "Group"),
    visible: !hiddenSelf && !st.hidden,
    opacity: 1,
    x: r4(gx), y: r4(gy), width: 0, height: 0, rotation: 0,
    shape: { case: "group", value: {} },
  });
  const before = env.nodeCount;
  const idx = pushNode(env, node);
  void visible;
  walkChildren(env, el, id, {
    M: M2, style, opacity, depth: st.depth + 1, hidden: st.hidden || hiddenSelf,
  });
  // A group that produced no children (only <defs>, zero-area shapes)
  // is not a layer: it must not clutter the panel.
  if (env.nodeCount === before + 1) {
    env.ops.splice(idx, 1);
    env.nodeCount--;
    env.keys.delete(id);
  }
}

function walkUse(
  env: Env, el: Element, parentId: string, st: State, style: Props,
  T: Transform, opacity: number, visible: boolean, hiddenSelf: boolean,
): void {
  const href = hrefOf(el);
  if (!href || !href.startsWith("#")) { warn(env, "<use> with external reference ignored"); return; }
  const ref = env.ids.get(href.slice(1));
  if (!ref) { warn(env, `<use> to "${href.slice(1)}" which does not exist`); return; }
  if (env.useStack.has(ref) || env.useStack.size > 32) { warn(env, "<use> recursive, ignored"); return; }
  const ux = lengthOf(el.getAttribute("x"), env.vbW) ?? 0;
  const uy = lengthOf(el.getAttribute("y"), env.vbH) ?? 0;
  const T2 = compose(T, translateM(ux, uy));
  const id = env.newId();
  const hasTranslateOnly = isTranslationM(T2) && (T2.e !== 0 || T2.f !== 0);
  const gx = hasTranslateOnly ? st.M.a * T2.e + st.M.c * T2.f : 0;
  const gy = hasTranslateOnly ? st.M.b * T2.e + st.M.d * T2.f : 0;
  const M2 = hasTranslateOnly ? st.M : compose(st.M, T2);
  const node = create(NodeSchema, {
    id, parentId, orderKey: nextKey(env, parentId),
    name: nameOf(env, el, "Instance"),
    visible: !hiddenSelf && !st.hidden, opacity: 1,
    x: r4(gx), y: r4(gy), width: 0, height: 0, rotation: 0,
    shape: { case: "group", value: {} },
  });
  const before = env.nodeCount;
  const idx = pushNode(env, node);
  void visible;
  env.useStack.add(ref);
  try {
    const sub: State = { M: M2, style, opacity, depth: st.depth + 1, hidden: st.hidden || hiddenSelf };
    if (ref.localName === "symbol" || ref.localName === "svg") {
      // The content of a referenced symbol/svg, with its viewBox.
      walkContainerAsChildren(env, ref, id, sub, el);
    } else {
      walkElement(env, ref, id, sub);
    }
  } finally {
    env.useStack.delete(ref);
  }
  if (env.nodeCount === before + 1) {
    env.ops.splice(idx, 1);
    env.nodeCount--;
    env.keys.delete(id);
  }
}

// The children of a <symbol>/<svg> invoked by <use>: the viewBox maps onto
// width/height of the <use> (or of the symbol).
function walkContainerAsChildren(env: Env, ref: Element, parentId: string, st: State, use: Element): void {
  const vb = parseViewBox(ref.getAttribute("viewBox"));
  const w = lengthOf(use.getAttribute("width"), env.vbW) ?? lengthOf(ref.getAttribute("width"), env.vbW);
  const h = lengthOf(use.getAttribute("height"), env.vbH) ?? lengthOf(ref.getAttribute("height"), env.vbH);
  let M = st.M;
  if (vb && w !== undefined && h !== undefined && w > 0 && h > 0) {
    M = compose(M, viewBoxMatrix(vb, w, h, ref.getAttribute("preserveAspectRatio")));
  } else if (vb) {
    M = compose(M, translateM(-vb.x, -vb.y));
  }
  const own = declared(env, ref);
  walkChildren(env, ref, parentId, { ...st, M, style: computeStyle(own, st.style) });
}

// --- testo ---------------------------------------------------------------------

function collapseSpace(s: string): string {
  return s.replace(/[\t\r\n ]+/g, " ");
}

function emitText(
  env: Env, el: Element, parentId: string, st: State, style: Props, M: Transform,
  opacity: number, visible: boolean,
): void {
  const fs = lengthOf(style.get("font-size"), 16) ?? 16;
  const family = (style.get("font-family") ?? "").trim();
  const wRaw = style.get("font-weight")?.trim() ?? "";
  const weight = wRaw === "bold" ? "700" : wRaw === "normal" ? "400" : /^\d+$/.test(wRaw) ? wRaw : wRaw === "bolder" ? "700" : "";
  const anchor = style.get("text-anchor")?.trim() ?? "start";
  if (el.querySelector("textPath")) warn(env, "text on path (textPath): rendered as simple text");

  // The rows: a <tspan> with its own y (or dy) starts a new row.
  const lines: string[] = [""];
  const preserve = (el.getAttribute("xml:space") ?? "") === "preserve";
  const first = (a: string | null) => (a ? numberList(a)[0] : undefined);
  // `curY` is the current row's y: a tspan with a different y, or with a non-null
  // dy, opens a new row (and the difference is the line spacing).
  let curY = first(el.getAttribute("y"));
  let firstTy: number | undefined;
  let firstTx: number | undefined;
  let lineStep: number | undefined;
  const walk = (node: Element) => {
    for (const ch of Array.from(node.childNodes)) {
      if (ch.nodeType === 3 || ch.nodeType === 4) {
        lines[lines.length - 1] += preserve ? (ch.nodeValue ?? "") : collapseSpace(ch.nodeValue ?? "");
        continue;
      }
      if (ch.nodeType !== 1) continue;
      const c = ch as Element;
      if (c.localName !== "tspan" && c.localName !== "textPath" && c.localName !== "a") continue;
      const ty = first(c.getAttribute("y"));
      const dyRaw = c.getAttribute("dy");
      const dy = dyRaw ? lengthOf(dyRaw.trim().split(/[\s,]+/)[0], 0, fs) : undefined;
      if (firstTy === undefined) firstTy = ty;
      if (firstTx === undefined) firstTx = first(c.getAttribute("x"));
      const newLine = (ty !== undefined && curY !== undefined && ty !== curY) || (dy !== undefined && dy !== 0);
      if (newLine && lines[lines.length - 1].trim() !== "") {
        lines.push("");
        if (lines.length === 2) {
          lineStep = dy !== undefined && dy !== 0 ? dy : ty !== undefined && curY !== undefined ? ty - curY : undefined;
        }
      }
      if (ty !== undefined) curY = ty;
      else if (dy !== undefined && curY !== undefined) curY += dy;
      walk(c);
    }
  };
  walk(el);
  const content = lines
    .map((l) => (preserve ? l : l.trim()))
    .filter((l, i, arr) => !(l === "" && (i === 0 || i === arr.length - 1)))
    .join("\n");
  if (content.trim() === "") return;

  const x = first(el.getAttribute("x")) ?? firstTx ?? 0;
  const y = first(el.getAttribute("y")) ?? firstTy ?? 0;
  // Line spacing as a multiplier of the font size, if the rows declare one.
  const lhMult = lineStep !== undefined && lineStep > 0 && lines.length > 1 ? lineStep / fs : 0;
  const tstyle: TextStyleLite = {
    fontFamily: family.replace(/\s+/g, " "),
    fontSize: r4(fs),
    fontWeight: weight,
    lineHeight: r4(lhMult),
    align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left",
    ...(/^(italic|oblique)/.test(style.get("font-style")?.trim() ?? "") ? { italic: true } : {}),
  };
  const mult = lhMult > 0 ? lhMult : 1.2;
  const lh = fs * mult;
  const ascent = (lh - fs) / 2 + fs * 0.8;
  const rows = content.split("\n");
  const measure = env.opts.measureText;
  const widest = Math.max(...rows.map((r) => (measure ? measure(r, tstyle) : r.length * fs * 0.56)));
  // The box has a bit of breathing room: if the import measure and the
  // rendering one differ by a hair (font not yet loaded) a row
  // must not wrap on its own.
  const bw = widest * 1.04 + fs * 0.2;
  const bh = rows.length * lh;
  const left = anchor === "middle" ? x - bw / 2 : anchor === "end" ? x - bw : x;
  const top = y - ascent;
  const sim = similarityOf(M);
  if (!sim) warn(env, "text with non-uniform transform: approximated");
  const s = sim?.s ?? lengthScaleOf(M);
  const c = applyTransform(M, left + bw / 2, top + bh / 2);
  const spec: LeafSpec = {
    kind: "text", base: "Text", tag: "text", nameHint: rows[0].slice(0, 40),
    box: { x: c.x - (bw * s) / 2, y: c.y - (bh * s) / 2, width: bw * s, height: bh * s },
    rotation: sim?.rotation ?? 0,
    text: { content, style: { ...tstyle, fontSize: r4(fs * s) } },
    M,
    userBBox: () => ({ x: left, y: top, width: bw, height: bh }),
  };
  emitLeaf(env, parentId, el, spec, style, st, opacity, visible);
}

// --- images --------------------------------------------------------------------

export function decodeDataUri(href: string, maxBytes = MAX_SVG_BYTES): { mime: string; bytes: Uint8Array } | null {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/is.exec(href.trim());
  if (!m) return null;
  const mime = (m[1] || "text/plain").toLowerCase();
  const base64 = /;base64/i.test(m[2]);
  try {
    let bytes: Uint8Array;
    if (base64) {
      const bin = atob(m[3].replace(/\s+/g, ""));
      if (bin.length > maxBytes) return null;
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(m[3]));
      if (bytes.length > maxBytes) return null;
    }
    return { mime, bytes };
  } catch {
    return null;
  }
}

/** Natural dimensions (px) of PNG, GIF and JPEG from the header, or null. */
export function imageSizeOf(b: Uint8Array): { width: number; height: number } | null {
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p + 9 < b.length) {
      if (b[p] !== 0xff) { p++; continue; }
      const marker = b[p + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8] };
      }
      p += 2 + ((b[p + 2] << 8) | b[p + 3]);
    }
  }
  return null;
}

function emitImage(
  env: Env, el: Element, leaf: (s: LeafSpec) => void, M: Transform,
  lenX: (a: string) => number | undefined, lenY: (a: string) => number | undefined,
): void {
  const href = hrefOf(el) ?? "";
  if (!/^data:image\//i.test(href.trim())) {
    warn(env, "external image (not a data URI) ignored");
    return;
  }
  const data = decodeDataUri(href);
  if (!data) { warn(env, "embedded image not readable, ignored"); return; }
  const nat = imageSizeOf(data.bytes);
  let w = lenX("width");
  let h = lenY("height");
  if (w === undefined && h === undefined && nat) { w = nat.width; h = nat.height; }
  else if (w === undefined && h !== undefined && nat) w = (h * nat.width) / nat.height;
  else if (h === undefined && w !== undefined && nat) h = (w * nat.height) / nat.width;
  if (w === undefined || h === undefined || !(w > 0) || !(h > 0)) {
    warn(env, "embedded image without dimensions ignored");
    return;
  }
  let x = lenX("x") ?? 0;
  let y = lenY("y") ?? 0;
  // preserveAspectRatio defaults to "meet": the image sits INSIDE the rectangle
  // without deforming. The image node instead stretches onto its own box, so
  // the box must be reduced to the rectangle the image would actually occupy.
  const par = (el.getAttribute("preserveAspectRatio") ?? "xMidYMid meet").trim();
  if (nat && !par.startsWith("none")) {
    const u = Math.min(w / nat.width, h / nat.height);
    const iw = nat.width * u, ih = nat.height * u;
    const ax = par.includes("xMin") ? 0 : par.includes("xMax") ? 1 : 0.5;
    const ay = par.includes("YMin") ? 0 : par.includes("YMax") ? 1 : 0.5;
    x += ax * (w - iw); y += ay * (h - ih);
    w = iw; h = ih;
  }
  const bbox = { x, y, width: w, height: h };
  const sim = similarityOf(M);
  let box: Box;
  let rotation = 0;
  if (sim) {
    const c = applyTransform(M, x + w / 2, y + h / 2);
    box = { x: c.x - (w * sim.s) / 2, y: c.y - (h * sim.s) / 2, width: w * sim.s, height: h * sim.s };
    rotation = sim.rotation;
  } else {
    warn(env, "image with non-uniform transform: approximated");
    const pts = [applyTransform(M, x, y), applyTransform(M, x + w, y), applyTransform(M, x + w, y + h), applyTransform(M, x, y + h)];
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  leaf({
    kind: "image", base: "Image", tag: "image", box, rotation,
    image: { bytes: data.bytes, mime: data.mime }, M, userBBox: () => bbox,
  });
}

// --- the root ------------------------------------------------------------------

function applyRules(doc: Document, env: Env): void {
  const rules: CssRule[] = [];
  let order = 0;
  const atRules = new Set<string>();
  for (const s of Array.from(doc.getElementsByTagName("style"))) {
    const parsed = parseCss(s.textContent ?? "", order);
    order += parsed.rules.length;
    rules.push(...parsed.rules);
    parsed.atRules.forEach((a) => atRules.add(a));
  }
  for (const a of atRules) {
    warn(env, a === "@keyframes" || a === "@-webkit-keyframes"
      ? "CSS animations (@keyframes) ignored"
      : `CSS rule ${a} ignored`);
  }
  const perEl = new Map<Element, CssRule[]>();
  for (const rule of rules) {
    let hits: ArrayLike<Element>;
    try {
      hits = doc.querySelectorAll(rule.selector);
    } catch {
      warn(env, "CSS selector not supported, ignored");
      continue;
    }
    for (const el of Array.from(hits)) {
      const list = perEl.get(el);
      if (list) list.push(rule); else perEl.set(el, [rule]);
    }
  }
  for (const [el, list] of perEl) {
    list.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    env.ruleDecls.set(el, list.flatMap((r) => r.decls));
  }
}

function defaultNewId(): string {
  return uuid();
}

/**
 * Imports an SVG's text as `createNode` ops (parents before children).
 * Throws SvgImportError only for what makes the import impossible; everything
 * else is a warning in `warnings`.
 */
export function importSvg(source: string, opts: ImportOptions = {}): ImportResult {
  const maxBytes = opts.maxBytes ?? MAX_SVG_BYTES;
  const doc = parseDocument(source, maxBytes);
  const root = doc.documentElement;
  const newId = opts.newId ?? defaultNewId;

  // viewBox and declared dimensions.
  // In PROBE mode (measuring the content of an SVG without a viewBox) the
  // viewport is a huge square: shapes are never resized.
  const vb = opts.probe
    ? { x: 0, y: 0, w: 100_000, h: 100_000 }
    : parseViewBox(root.getAttribute("viewBox"));
  const wAttr = opts.probe ? undefined : lengthOf(root.getAttribute("width"), vb?.w ?? 100);
  const hAttr = opts.probe ? undefined : lengthOf(root.getAttribute("height"), vb?.h ?? 100);
  const pctW = /%\s*$/.test(root.getAttribute("width") ?? "");
  const pctH = /%\s*$/.test(root.getAttribute("height") ?? "");
  let natW: number | undefined = pctW ? undefined : wAttr;
  let natH: number | undefined = pctH ? undefined : hAttr;
  if (vb) {
    if (natW === undefined && natH === undefined) { natW = vb.w; natH = vb.h; }
    else if (natW === undefined && natH !== undefined) natW = (natH * vb.w) / vb.h;
    else if (natH === undefined && natW !== undefined) natH = (natW * vb.h) / vb.w;
  }

  const env: Env = {
    opts, doc, root,
    ids: new Map(), ruleDecls: new Map(), declaredCache: new Map(),
    ops: [], assets: [], warnings: new Map(), counters: new Map(), keys: new Map(),
    nodeCount: 0, visits: 0, maxNodes: opts.maxNodes ?? MAX_SVG_NODES,
    vbW: vb?.w ?? natW ?? 300, vbH: vb?.h ?? natH ?? 150,
    newId, docId: opts.docId ?? "", useStack: new Set(), scale: 1,
  };
  for (const el of Array.from(doc.querySelectorAll("[id]"))) {
    const id = el.getAttribute("id");
    if (id && !env.ids.has(id)) env.ids.set(id, el);
  }
  applyRules(doc, env);

  // Without viewBox or dimensions there is no viewport: the bbox of the
  // content is used (a "bare" SVG is still a finite drawing).
  let contentBox: { x: number; y: number; w: number; h: number } | null = null;
  if (!vb && (natW === undefined || natH === undefined)) {
    contentBox = measureContent(source, opts);
    if (contentBox) { natW = natW ?? contentBox.w; natH = natH ?? contentBox.h; }
    else { natW = natW ?? 300; natH = natH ?? 150; }
    warn(env, "SVG without viewBox or dimensions: content size used");
  }
  const W0 = natW as number;
  const H0 = natH as number;
  // Pixels are taken as units, as the drawing programs that work at 72 to the inch write them.
  const measured = ["width", "height"].some((a) => /(?:pt|pc|mm|cm|in)\s*$/i.test(root.getAttribute(a) ?? ""));
  // On paper a drawing that says how large it is, is: a sticker of 80 mm, or a whole A4.
  const real = measured && opts.pointsPerUnit === 1 ? 0.75 : undefined;
  const scale = opts.scale ?? real ?? Math.min(1, (opts.maxSize ?? DEFAULT_MAX_SIZE) / Math.max(W0, H0, 1e-9));
  const W = W0 * scale;
  const H = H0 * scale;
  env.scale = scale;
  const viewBox = vb ?? contentBox ?? { x: 0, y: 0, w: W0, h: H0 };
  const M0 = viewBoxMatrix(viewBox, W, H, root.getAttribute("preserveAspectRatio"));
  env.vbW = viewBox.w;
  env.vbH = viewBox.h;

  const rootProps = computeStyle(declared(env, root), null);
  const rootId = newId();
  const at = opts.at ?? { x: 0, y: 0 };
  const rootName = labelOf(root, false)
    || cleanName(childElements(root).find((c) => c.localName === "title")?.textContent ?? "")
    || cleanName(opts.name ?? "")
    || labelOf(root)
    || "SVG";
  pushNode(env, create(NodeSchema, {
    id: rootId,
    parentId: opts.parentId ?? "",
    orderKey: opts.orderKey ?? orderKeyBetween(null, null),
    name: rootName,
    visible: true, opacity: 1,
    x: r4(at.x), y: r4(at.y), width: 0, height: 0, rotation: 0,
    shape: { case: "group", value: {} },
  }));
  walkChildren(env, root, rootId, {
    M: M0, style: rootProps, opacity: opacityOf(declared(env, root).get("opacity")), depth: 0,
    hidden: declared(env, root).get("display")?.trim() === "none",
  });

  // Only the root? Nothing importable.
  if (env.nodeCount <= 1) throw new SvgImportError("the SVG contains no importable shapes");

  const warnings = [...env.warnings].map(([m, n]) => (n > 1 ? `${m} (${n}×)` : m));
  return {
    ops: env.ops, rootId, warnings,
    size: { width: r4(W), height: r4(H) },
    nodeCount: env.nodeCount, assets: env.assets,
  };
}

// Bbox of the content (in user units) for an SVG without viewBox/dimensions:
// a first import at scale 1 and a provisional viewport, from which the
// top-level nodes' boxes are read.
function measureContent(source: string, opts: ImportOptions): { x: number; y: number; w: number; h: number } | null {
  try {
    let n = 0;
    const r = importSvg(source, { ...opts, probe: true, scale: 1, newId: () => `m${n++}`, at: { x: 0, y: 0 } });
    const boxes: Box[] = [];
    // The ops are parent-first: the cumulative offset of the groups (x/y of a pure
    // translation) accumulates while descending.
    const offset = new Map<string, { x: number; y: number }>([[r.rootId, { x: 0, y: 0 }]]);
    for (const op of r.ops) {
      if (op.kind.case !== "createNode") continue;
      const nd = op.kind.value.node;
      if (!nd) continue;
      const po = offset.get(nd.parentId) ?? { x: 0, y: 0 };
      if (nd.shape.case === "group") { offset.set(nd.id, { x: po.x + nd.x, y: po.y + nd.y }); continue; }
      boxes.push({ x: po.x + nd.x, y: po.y + nd.y, width: nd.width, height: nd.height });
    }
    if (boxes.length === 0) return null;
    const minX = Math.min(...boxes.map((b) => b.x)), minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width)), maxY = Math.max(...boxes.map((b) => b.y + b.height));
    if (!(maxX > minX) && !(maxY > minY)) return null;
    return { x: minX, y: minY, w: Math.max(maxX - minX, 1), h: Math.max(maxY - minY, 1) };
  } catch {
    return null;
  }
}
