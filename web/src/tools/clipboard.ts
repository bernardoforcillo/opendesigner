import { tidyAfterOps } from "@/board/tidyCards";
import { useFlowUi } from "@/store/flowUi";
import { cameraToFit, isFullyVisible } from "@/flow/camera";
import { verticalOf } from "@/store/docSettings";
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { NodeSchema, type Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { applyOp } from "@/store/applyOp";
import { nextOrderKey, orderKeyBetween } from "@/store/orderKey";
import {
  toNodeLite,
  toPbNode,
  toTextStyleLite,
  type EffectLite,
  type FlowLite,
  type FillLite,
  type GradientLite,
  type NodeLite,
  type SceneState,
  type StrokeAlignLite,
  type StrokeLite,
  type TextAlignLite,
  type TextLite,
  type TextStyleLite,
  type TransitionLite,
} from "@/store/types";
import { isValidFontFeatures } from "@/store/typography";
import { META_KEYS, withMeta } from "@/flow/meta";
import { META_NEXT } from "@/store/threads";
import { makeCreateNodeOp, makeSetFlowOp, makeSetTextOp, makeSetTransitionOp, uuid } from "@/tools/ops";
import { isInDialog, isTypingField } from "@/tools/toolManager";
import { dropImages, freeCenter } from "@/tools/imageDrop";
import { pasteTextAt } from "@/tools/textTool";
import { drawTarget, isLanding } from "@/tools/drawParent";
import { keptIn, sheetRoom } from "@/tools/sheetRoom";
import { placeTableOps } from "@/tools/placeDocument";
import { MAX_TABLE_SIDE, META_TABLE_SPAN, META_TABLE_TEXT, addRowOps, cellOf, cellTextNeed, resizeTableOps, readTable, removeInOneStep, tableIdOf } from "@/tools/tableOps";
import { importSvgAt, looksLikeSvg, viewportCenter } from "@/tools/svgImport";
import { anchoredAmong, remapAnchors, withAnchored } from "@/tools/anchoredCopies";
import { seenScene } from "@/store/variables";
import { ancestorsOf, childrenOf, topmostOf } from "@/store/tree";
import { pageOf } from "@/store/instanceOps";
import { applyTransform, worldTransformOf } from "@/canvas/transform";
import { currentT } from "@/i18n";

// COPY / PASTE / DUPLICATE (track 3, task 1).
//
// The SYSTEM clipboard with a JSON payload all our own, and not just an
// in-memory buffer: it is the only form that allows copying in one document and
// pasting in ANOTHER (or in another window), which is the point of the
// feature. The in-memory buffer remains as a FALLBACK -- `navigator.clipboard`
// does not exist outside secure contexts (non-localhost http://), and even where
// it exists reading may be denied by the "clipboard-read" permission. In those
// cases copy and paste keep working inside the window.
//
// The payload is labeled and versioned on purpose: anyone else's text also ends up on
// the clipboard, and a paste must not try to interpret as a scene
// whatever happens to be in there.

export const CLIPBOARD_FORMAT = "opendesigner/clipboard";
export const CLIPBOARD_VERSION = 1;

// Offset (WORLD units) of pasted or duplicated nodes. It makes the
// copy visible: without it, it would land exactly on top of the original and it would seem
// that nothing happened.
export const PASTE_OFFSET = 16;

// The notice when the payload is ours but talks about something this build does not
// know. It goes through `notice` and not `lastError`: no change was
// undone (it was not even attempted), and it is information, not a server
// error.
const unsupportedNotice = () => currentT().t("The clipboard holds something this version cannot read, so nothing was pasted.");

// --- the format -------------------------------------------------------------

// The node kinds this build can reconstruct. It is a Record indexed on
// NodeLite["kind"] and not an array of strings: adding a kind to the model
// without listing it here becomes a COMPILE error, instead of a payload
// that pastes as a rectangle because the field was not recognized.
// `image` is here, and with it only the HASH is copied: the bytes stay in the assets
// folder of the source document. Pasting into ANOTHER document thus produces
// a node whose asset is not there -- which the renderer draws as a
// placeholder instead of vanishing or blowing up. It is the honest behavior: the copy
// says which image it refers to, and if that image is not reachable
// from there you can see it. (Copying the bytes too would mean putting a photo on the
// system clipboard as JSON: exactly what content addressing
// exists to avoid.)
// The value is `boolean` (not `true`) on purpose: the Record stays EXHAUSTIVE on
// NodeLite["kind"] -- adding a kind to the model without listing it here is still
// a compile error -- but a kind PRESENT in the model that this file
// cannot yet reconstruct from JSON is marked `false` instead of being omitted. Today
// that is the case of `vector` (the anchor geometry has no reconstruction
// branch in parseClipboard) and of `unknown` (an opaque shape that not even
// the model can name): both must be rejected wholesale on paste, not
// degraded to a rectangle.
const KNOWN_KINDS: Record<NodeLite["kind"], boolean> = {
  rect: true,
  ellipse: true,
  polygon: true,
  star: true,
  text: true,
  image: true,
  vector: false,
  unknown: false,
  // Nesting containers (track 1): this side does not yet reconstruct
  // a subtree from the clipboard, so -- like vector/unknown -- they must be
  // rejected wholesale on paste instead of degraded to an empty rectangle.
  group: false,
  frame: false,
  // An instance (track M4) references a component by id: pasting it into a
  // document that does not have that component would give a node that renders nothing (and
  // core.applyCreate would reject it with ErrComponentNotFound). Until the
  // clipboard also carries the component, it must be rejected wholesale --
  // like vector/unknown/group/frame -- instead of degraded to a rectangle.
  instance: false,
};

function isKnownKind(kind: unknown): kind is NodeLite["kind"] {
  return typeof kind === "string"
    && Object.prototype.hasOwnProperty.call(KNOWN_KINDS, kind)
    && KNOWN_KINDS[kind as NodeLite["kind"]];
}

// The outcome of reading the clipboard. The two forms of rejection are different and
// must be kept distinct:
//  - "foreign": it is not our stuff (text from another application, someone
//    else's JSON, empty clipboard). It is not an error: there is simply
//    nothing to paste from there. Note, it is not a pass for
//    the in-memory buffer either: if the clipboard let itself be read, that text
//    IS the user's most recent copy (see pasteClipboard).
//  - "unsupported": it is an opendesigner payload, but of a version or with a node type
//    that this build cannot reconstruct. Here the fallback would be WRONG
//    (the user copied THAT), and degrading the node would be even more so: it is
//    rejected and reported.
/** The prototype that travels with copied screens: the links between them, and the flows those belong to. */
export interface ClipboardLinks { links: TransitionLite[]; flows: FlowLite[] }

export type ClipboardParse =
  | { ok: true; nodes: NodeLite[]; carried?: ClipboardLinks }
  | { ok: false; reason: "foreign" }
  | { ok: false; reason: "unsupported" };

export function serializeNodes(nodes: readonly NodeLite[], carried?: ClipboardLinks): string {
  // `pb`: every node again, as the model's own JSON. `nodes` is read field by field and carries only the plain
  // shapes; `pb` is read by the model's parser, whole or not at all, and so carries a frame, a group, a pen path
  // and everything set on them. A build that does not know `pb` reads `nodes` as before.
  return JSON.stringify({ format: CLIPBOARD_FORMAT, version: CLIPBOARD_VERSION, nodes, pb: nodes.map((n) => toJson(NodeSchema, toPbNode(n))), ...(carried && carried.links.length > 0 ? { carried } : {}) });
}

// The links and flows of a payload, read leniently: only text and numbers are taken, and each link is tried
// against the scene before it is sent (pasteNodes), so a damaged one is dropped and never refuses the paste.
function toCarried(raw: unknown): ClipboardLinks | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null).slice(0, 2000) : []);
  const links = list(r.links).map((t): TransitionLite => ({
    id: str(t.id, ""), flowId: str(t.flowId, ""), fromId: str(t.fromId, ""), toId: str(t.toId, ""),
    label: str(t.label, ""), trigger: str(t.trigger, ""), elementId: str(t.elementId, ""), guard: str(t.guard, ""), effect: str(t.effect, ""),
    ...(typeof t.animation === "string" ? { animation: t.animation } : {}),
    ...(typeof t.durationMs === "number" ? { durationMs: t.durationMs } : {}),
    ...(typeof t.easing === "string" ? { easing: t.easing } : {}),
    ...(typeof t.delayMs === "number" ? { delayMs: t.delayMs } : {}),
    ...(typeof t.order === "number" ? { order: t.order } : {}),
  }));
  const flows = list(r.flows).map((f): FlowLite => ({ id: str(f.id, ""), name: str(f.name, ""), description: str(f.description, ""), startId: str(f.startId, "") }));
  return links.length > 0 ? { links, flows } : undefined;
}

// What the model's JSON may bring in from another document. An instance names a component by id, which that
// document may not have (see KNOWN_KINDS); an unknown shape is one this build cannot name.
function fromModelJson(list: unknown, count: number): NodeLite[] | null {
  if (!Array.isArray(list) || list.length !== count) return null;
  try {
    const nodes = list.map((raw) => toNodeLite(fromJson(NodeSchema, raw as JsonValue)));
    return nodes.some((n) => n.kind === "unknown" || n.kind === "instance") ? null : nodes;
  } catch {
    // A field or a shape this build does not know: the field-by-field reading below decides.
    return null;
  }
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function str(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function toFills(v: unknown): FillLite[] {
  if (!Array.isArray(v)) return [];
  return v.map((f) => {
    const o = (f ?? {}) as Record<string, unknown>;
    const base: FillLite = { r: num(o.r, 0), g: num(o.g, 0), b: num(o.b, 0), a: num(o.a, 1) };
    const g = toGradient(o.gradient);
    return g ? { ...base, gradient: g } : base;
  });
}

function toEffects(v: unknown): EffectLite[] {
  if (!Array.isArray(v)) return [];
  const out: EffectLite[] = [];
  for (const raw of v) {
    const e = (raw ?? {}) as Record<string, unknown>;
    if (e.kind === "dropShadow") {
      const c = (e.color ?? {}) as Record<string, unknown>;
      out.push({
        kind: "dropShadow",
        color: { r: num(c.r, 0), g: num(c.g, 0), b: num(c.b, 0), a: num(c.a, 1) },
        offsetX: num(e.offsetX, 0), offsetY: num(e.offsetY, 0), blur: Math.max(0, num(e.blur, 0)),
      });
    } else if (e.kind === "layerBlur") {
      out.push({ kind: "layerBlur", radius: Math.max(0, num(e.radius, 0)) });
    } else if (e.kind === "progressiveBlur") {
      out.push({
        kind: "progressiveBlur", startRadius: Math.max(0, num(e.startRadius, 0)), endRadius: Math.max(0, num(e.endRadius, 0)),
        x1: num(e.x1, 0.5), y1: num(e.y1, 0), x2: num(e.x2, 0.5), y2: num(e.y2, 1), background: e.background === true,
      });
    } else if (e.kind === "gradientFeather") {
      const unit = (v: unknown, d: number) => Math.min(1, Math.max(0, num(v, d)));
      out.push({
        kind: "gradientFeather", startOpacity: unit(e.startOpacity, 1), endOpacity: unit(e.endOpacity, 0),
        x1: num(e.x1, 0.5), y1: num(e.y1, 0), x2: num(e.x2, 0.5), y2: num(e.y2, 1),
      });
    } else if (e.kind === "noise") {
      const rgba = (v: unknown, d: number) => {
        const c = (v ?? {}) as Record<string, unknown>;
        return { r: num(c.r, d), g: num(c.g, d), b: num(c.b, d), a: num(c.a, 1) };
      };
      const mode = e.mode === "duo" || e.mode === "multi" ? e.mode : "mono";
      out.push({
        kind: "noise", mode, size: Math.max(0, num(e.size, 1)), density: Math.min(1, Math.max(0, num(e.density, 0.5))),
        opacity: Math.min(1, Math.max(0, num(e.opacity, 0.25))), color: rgba(e.color, 0), color2: rgba(e.color2, 1), seed: Math.max(0, Math.round(num(e.seed, 1))),
      });
    } else if (e.kind === "texture") {
      out.push({ kind: "texture", scale: Math.max(0, num(e.scale, 8)), intensity: Math.min(1, Math.max(0, num(e.intensity, 0.4))), seed: Math.max(0, Math.round(num(e.seed, 1))) });
    } else if (e.kind === "glass") {
      out.push({
        kind: "glass", frost: Math.max(0, num(e.frost, 12)), light: Math.min(1, Math.max(0, num(e.light, 0.5))),
        lightAngle: num(e.lightAngle, 45), noise: Math.min(1, Math.max(0, num(e.noise, 0.25))),
      });
    }
  }
  return out;
}

function toGradient(v: unknown): GradientLite | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  if ((o.kind !== "linear" && o.kind !== "radial" && o.kind !== "angular" && o.kind !== "diamond") || !Array.isArray(o.stops)) return undefined;
  const stops = o.stops.map((st) => {
    const so = (st ?? {}) as Record<string, unknown>;
    const c = (so.color ?? {}) as Record<string, unknown>;
    return {
      color: { r: num(c.r, 0), g: num(c.g, 0), b: num(c.b, 0), a: num(c.a, 1) },
      position: num(so.position, 0),
    };
  });
  if (stops.length < 2) return undefined;
  return { kind: o.kind, stops, x1: num(o.x1, 0), y1: num(o.y1, 0), x2: num(o.x2, 1), y2: num(o.y2, 0) };
}

const STROKE_ALIGNS: Record<StrokeAlignLite, true> = { center: true, inside: true, outside: true };

function toStrokeAlign(v: unknown): StrokeAlignLite {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(STROKE_ALIGNS, v)
    ? (v as StrokeAlignLite)
    : "center";
}

// Like toFills, on the stroke side: the clipboard payload is JSON of our own
// format, re-read defensively -- a missing or
// crooked field falls back to the honest default (no stroke, weight 0) instead of
// blowing up the paste. It preserves the stroke of a copied node through the
// serialize/paste round-trip.
function toStrokes(v: unknown): StrokeLite[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => {
    const o = (s ?? {}) as Record<string, unknown>;
    const c = (o.color ?? {}) as Record<string, unknown>;
    return {
      color: { r: num(c.r, 0), g: num(c.g, 0), b: num(c.b, 0), a: num(c.a, 1) },
      weight: num(o.weight, 0),
      align: toStrokeAlign(o.align),
    };
  });
}

const ALIGNS: Record<TextAlignLite, true> = { left: true, center: true, right: true, justify: true };

function toAlign(v: unknown): TextAlignLite {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(ALIGNS, v)
    ? (v as TextAlignLite)
    : "left";
}

// A text node without `text` is not an error to reject: it is a badly
// written or truncated payload, and an EMPTY text is the honest reconstruction (the
// same default that toTextStyleLite gives an absent style). Rejecting here
// would mean throwing away the healthy nodes next to it as well.
// The type extras of a pasted style: only well-formed values survive (same shapes as store/types.ts).
function pickTextExtras(s: Record<string, unknown>): Partial<TextStyleLite> {
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
    allowed.includes(v as T) ? (v as T) : undefined;
  const textCase = oneOf(s.textCase, ["upper", "lower", "title", "smallCaps"] as const);
  const textScript = oneOf(s.textScript, ["super", "sub"] as const);
  const listKind = oneOf(s.listKind, ["bullet", "numbered"] as const);
  const verticalAlign = oneOf(s.verticalAlign, ["middle", "bottom"] as const);
  const direction = oneOf(s.direction, ["ltr", "rtl"] as const);
  const writingMode = oneOf(s.writingMode, ["vertical"] as const);
  return {
    ...(direction ? { direction } : {}),
    ...(writingMode ? { writingMode } : {}),
    ...(textCase ? { textCase } : {}),
    ...(textScript ? { textScript } : {}),
    ...(listKind ? { listKind } : {}),
    ...(verticalAlign ? { verticalAlign } : {}),
    ...(typeof s.indent === "number" && s.indent > 0 && Number.isFinite(s.indent) ? { indent: s.indent } : {}),
    ...(typeof s.inset === "number" && s.inset > 0 && Number.isFinite(s.inset) ? { inset: s.inset } : {}),
    ...(typeof s.textScale === "number" && s.textScale >= 1 && s.textScale <= 1000 ? { textScale: s.textScale } : {}),
    ...(typeof s.fontFeatures === "string" && isValidFontFeatures(s.fontFeatures) && s.fontFeatures !== "" ? { fontFeatures: s.fontFeatures } : {}),
  };
}

function toText(v: unknown): TextLite {
  const o = (v ?? {}) as Record<string, unknown>;
  const s = (o.style ?? {}) as Record<string, unknown>;
  const zero = toTextStyleLite(undefined);
  return {
    content: str(o.content, ""),
    style: {
      fontFamily: str(s.fontFamily, zero.fontFamily),
      fontSize: num(s.fontSize, zero.fontSize),
      fontWeight: str(s.fontWeight, zero.fontWeight),
      lineHeight: num(s.lineHeight, zero.lineHeight),
      align: toAlign(s.align),
      ...(s.italic === true ? { italic: true } : {}),
      ...pickTextExtras(s),
    },
  };
}

export function parseClipboard(text: string): ClipboardParse {
  if (text.trim() === "") return { ok: false, reason: "foreign" };
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, reason: "foreign" };
  }
  if (typeof payload !== "object" || payload === null) return { ok: false, reason: "foreign" };
  const p = payload as Record<string, unknown>;
  if (p.format !== CLIPBOARD_FORMAT) return { ok: false, reason: "foreign" };
  // From here on the payload is OURS: every rejection is "unsupported", never
  // "foreign" -- the user copied this, and silently falling back to an earlier
  // copy would paste one thing for another.
  if (p.version !== CLIPBOARD_VERSION) return { ok: false, reason: "unsupported" };
  if (!Array.isArray(p.nodes)) return { ok: false, reason: "unsupported" };

  const nodes: NodeLite[] = [];
  for (const raw of p.nodes) {
    if (typeof raw !== "object" || raw === null) return { ok: false, reason: "unsupported" };
    const n = raw as Record<string, unknown>;
    // THE check that matters: a type this build does not know (a
    // VectorNode from track 4, an M4 InstanceNode, a future build) must be
    // rejected as a WHOLE. Rebuilding it as a rectangle -- which is what
    // any silent default would do, toNodeLite included -- would create a
    // node that is not what the user copied, inside a document that
    // then persists it.
    if (!isKnownKind(n.kind)) {
      // A container, a pen path: the model's own JSON carries them, when the payload has it and it reads whole.
      const whole = fromModelJson(p.pb, p.nodes.length);
      return whole ? { ok: true, nodes: whole, carried: toCarried(p.carried) } : { ok: false, reason: "unsupported" };
    }
    const kind = n.kind;
    nodes.push({
      id: str(n.id, ""),
      parentId: str(n.parentId, ""),
      orderKey: str(n.orderKey, ""),
      name: str(n.name, ""),
      visible: bool(n.visible, true),
      opacity: num(n.opacity, 1),
      x: num(n.x, 0),
      y: num(n.y, 0),
      width: num(n.width, 0),
      height: num(n.height, 0),
      rotation: num(n.rotation, 0),
      fills: toFills(n.fills),
      strokes: toStrokes(n.strokes),
      ...(toEffects(n.effects).length > 0 ? { effects: toEffects(n.effects) } : {}),
      kind,
      cornerRadius: num(n.cornerRadius, 0),
      ...parametricShape(kind, n),
      // Always false: KNOWN_KINDS rejects frames wholesale (this side does not
      // reconstruct containers), so here `kind` is only rect/ellipse/text/image.
      clipsContent: false,
      ...(kind === "text" ? { text: toText(n.text) } : {}),
      // An image without a readable hash is not a payload to reject: it is a
      // node whose asset cannot be found, i.e. exactly the case the
      // renderer already draws as a placeholder. Same choice as toText on a
      // truncated text.
      ...(kind === "image"
        ? { image: { assetHash: str((n.image as Record<string, unknown> | undefined)?.assetHash, "") } }
        : {}),
    });
  }
  return { ok: true, nodes };
}

// The parametric shape fields (docs/shapes.md) a payload may carry, re-read defensively: a missing or
// crooked one falls back to the shape's default.
function parametricShape(kind: NodeLite["kind"], n: Record<string, unknown>): Partial<NodeLite> {
  const obj = (v: unknown) => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  if (kind === "polygon") return { sides: clamp(Math.round(num(n.sides, 3)), 3, 60) };
  if (kind === "star") return { points: clamp(Math.round(num(n.points, 5)), 3, 60), innerRatio: clamp(num(n.innerRatio, 0.5), 0.05, 0.95) };
  if (kind === "ellipse") {
    const out: Partial<NodeLite> = {};
    if (num(n.arcStart, 0) !== 0) out.arcStart = num(n.arcStart, 0);
    if (num(n.arcSweep, 0) !== 0) out.arcSweep = clamp(num(n.arcSweep, 0), -360, 360);
    if (num(n.innerRatio, 0) > 0) out.innerRatio = clamp(num(n.innerRatio, 0), 0, 0.99);
    return out;
  }
  if (kind === "rect") {
    const out: Partial<NodeLite> = {};
    if (num(n.cornerSmoothing, 0) > 0) out.cornerSmoothing = clamp(num(n.cornerSmoothing, 0), 0, 1);
    if (n.radii) {
      const r = obj(n.radii);
      out.radii = { topLeft: Math.max(0, num(r.topLeft, 0)), topRight: Math.max(0, num(r.topRight, 0)), bottomRight: Math.max(0, num(r.bottomRight, 0)), bottomLeft: Math.max(0, num(r.bottomLeft, 0)) };
    }
    return out;
  }
  return {};
}

// --- the paste ops ----------------------------------------------------------

function byOrderKey(a: NodeLite, b: NodeLite): number {
  return a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0;
}

// An id the destination document knows: a node or a page
// (pages are not in `nodes`, but they are legitimate parents -- today in fact the
// only ones).
function existsInScene(scene: SceneState, id: string): boolean {
  return scene.nodes.has(id) || scene.pages.some((p) => p.id === id);
}

export interface PasteOps {
  ops: Op[];
  // The NEW ids, in the order the nodes are created: the selection to
  // install after the paste.
  ids: string[];
  // Those of `ids` whose parent is not itself pasted: what a person pasted, as against what came inside it.
  roots: string[];
  // Source id -> the id of its copy, for what else refers to a pasted node (a prototype's transitions).
  copyOf: Map<string, string>;
}

/** How far a copy lands from what it was made of. */
export interface Step { x: number; y: number }

/**
 * The creation ops to paste `nodes` into `scene`.
 *
 * Written in terms of the PASSED NODES and their parent, never of "all the nodes
 * of the document": it is what lets it survive nesting
 * (track 1), where a payload will contain a container together with its children.
 *
 * Each node receives a NEW id (a duplicate id would make the server reject the op
 * -- ErrNodeExists in core.applyCreate -- leaving the local scene
 * diverged) and a NEW order key taken from the fractional index, at the top of the
 * document and in the relative order of the source nodes.
 */
export function pasteOps(
  scene: SceneState,
  nodes: readonly NodeLite[],
  offset: number | Step = PASTE_OFFSET,
): PasteOps {
  // In sibling order, and a PARENT BEFORE ITS CHILDREN: a child created first would name a parent that is not
  // there yet, and the server refuses it.
  const step = typeof offset === "number" ? { x: offset, y: offset } : offset;
  const inPayload = new Set(nodes.map((n) => n.id));
  const depth = (n: NodeLite): number => {
    let d = 0;
    for (let cur: NodeLite | undefined = n, guard = 0; cur && guard < 1000 && cur.parentId !== cur.id && inPayload.has(cur.parentId); guard++) {
      d++;
      cur = nodes.find((o) => o.id === cur!.parentId);
    }
    return d;
  };
  const depths = new Map(nodes.map((n) => [n, depth(n)] as const));
  const sorted = [...nodes].sort((a, b) => (depths.get(a)! - depths.get(b)!) || byOrderKey(a, b));
  // A new id per POSITION in the list, not per source id. The
  // difference matters because the payload ids are not guaranteed: parseClipboard
  // tolerates a node without `id` (it reads it as "") and nothing prevents a
  // hand-written payload from repeating the same id twice. Indexing on the id,
  // those nodes would collapse onto ONE SINGLE uuid and two CreateNodes
  // with the same id would come out of here: locally applyOp discards the second (parity with
  // core.applyCreate, ErrNodeExists) and the scene gains one node while `ids` and
  // the undo entry declare two; against the server the op is REJECTED mid-
  // gesture and the rollback kicks in. N nodes passed, N nodes created, always.
  const freshIds = sorted.map(() => uuid());

  // The old id -> new id mapping, computed BEFORE building the
  // ops: it serves ONLY to remap parents (see below), which may point to a
  // node that comes later in the list. Two exclusions, both necessary:
  //  - the EMPTY id is not an identity: mapping it would attach every node without
  //    a parent (parentId "") to the copy of the node without an id;
  //  - a REPEATED id is ambiguous (which of the two copies does a
  //    child refer to?): `null` is recorded and it is not remapped at all, so the parent
  //    falls on cases 2/3 below instead of being drawn by lot.
  const byOldId = new Map<string, string | null>();
  sorted.forEach((n, i) => {
    if (n.id === "") return;
    byOldId.set(n.id, byOldId.has(n.id) ? null : freshIds[i]);
  });

  const fallbackParent = scene.pages[0]?.id ?? "";
  let key = nextOrderKey(scene);
  const ops: Op[] = [];
  const ids: string[] = [];
  const roots: string[] = [];
  const copyOf = new Map<string, string>();
  for (const [old, fresh] of byOldId) if (fresh !== null) copyOf.set(old, fresh);
  const anchored = anchoredAmong(sorted);

  for (const [i, n] of sorted.entries()) {
    const id = freshIds[i];
    // A node that declares itself as its own parent is a cycle: it is not
    // remapped (today it would be harmless, with the nesting of track 1 it would not).
    const mapped = n.parentId === n.id ? null : (byOldId.get(n.parentId) ?? null);
    // Three cases, in this order:
    //  1. the parent is also in the payload -> the child follows the COPY, not
    //     the original (without this, pasting a group would leave the children
    //     attached to the source group);
    //  2. the parent exists in the destination document -> it stays where it is;
    //  3. it does not exist (paste into ANOTHER document) -> the node lands on the
    //     page, instead of remaining orphaned of a nonexistent parent.
    const parentId =
      mapped ?? (existsInScene(scene, n.parentId) ? n.parentId : fallbackParent);
    // Only the ROOTS of the pasted set take the offset. Today the
    // coordinates are all world and the scene is flat, so they are all the
    // nodes; when coordinates become relative to the parent, moving
    // the children too would move them twice. "Root" = parent NOT remapped:
    // an ambiguous or nonexistent parent leaves the node uncovered, hence root.
    const moved = mapped !== null ? { x: n.x, y: n.y } : { x: n.x + step.x, y: n.y + step.y };
    // toPbNode is the EXACT inverse of toNodeLite (store/types.ts): going through it
    // instead of rebuilding the Node by hand is what makes every
    // model field survive the copy, including those added later.
    // A text frame flows into the COPY of the next one, or into nothing: never into the original's.
    const next = n.meta?.[META_NEXT];
    const meta = next === undefined ? n.meta : withMeta(n, META_NEXT, byOldId.get(next) ?? "");
    ops.push(makeCreateNodeOp(toPbNode({ ...remapAnchors(n, copyOf), meta, id, parentId, orderKey: key, ...moved })));
    ids.push(id);
    // An object that a pasted text places is not picked up on its own.
    if (mapped === null && !anchored.has(n.id)) roots.push(id);
    key = orderKeyBetween(key, null);
  }
  return { ops, ids, roots, copyOf };
}

// --- the system clipboard ---------------------------------------------------

// The FALLBACK: the last copy made in this window. It is needed when the
// system clipboard is absent or cannot be read; inside the window
// copy and paste keep working anyway.
//
// An exported object and not a private `let`: it is MODULE state, so it lives
// as long as the page, and "no copy was ever made" is a legitimate starting state
// that must be restorable (tests reset it the way they reset
// the store). `null` = no copy in this window.
//
// `onSystem` says whether the last copy ARRIVED on the system clipboard. It is
// what distinguishes "the buffer is a convenience, the real copy is out there" from "the
// buffer is the ONLY copy that exists": only in the second case is falling back on it
// legitimate when the clipboard reads fine but contains someone else's stuff
// (see pasteClipboard).
export const clipboardMemory: { text: string | null; onSystem: boolean; plain?: string | null; nodes?: { doc: string; list: NodeLite[]; links?: TransitionLite[]; starts?: { flowId: string; nodeId: string }[] } | null } = {
  text: null,
  plain: null,
  nodes: null,
  onSystem: false,
};

// One paste at a time. Reading the clipboard is ASYNCHRONOUS and can stay
// hanging for a long time -- Chromium does not resolve `readText()` until the document
// has focus -- and meanwhile the user, seeing nothing happen, presses
// Ctrl+V again. Without a guard those reads all queue up and land
// TOGETHER as soon as the first unblocks: a burst of pastes that nobody asked
// for, which moreover have to be undone one Ctrl+Z at a time.
let pasting = false;

function systemClipboard(): Clipboard | undefined {
  // `navigator` exists wherever this code runs, but `clipboard` does not (insecure
  // contexts): the check is on the property, not on the object.
  return globalThis.navigator?.clipboard as Clipboard | undefined;
}

// The payload travels INSIDE the HTML flavour when the copy has words in it, so that the plain flavour can be those
// words: pasted into a mail or a sheet, a copied heading used to arrive as a screen of JSON.
const HTML_MARK = "data-opendesigner";
const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// In pieces: one call with every byte as an argument overflows the stack for a large copy (a whole screen).
export const toBase64 = (v: string) => {
  const bytes = new TextEncoder().encode(v);
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
export const fromBase64 = (v: string) => new TextDecoder().decode(Uint8Array.from(atob(v), (c) => c.charCodeAt(0)));

/** The words of the copied nodes, for another application: a table as rows of tab-separated cells. */
export function plainOf(scene: SceneState, nodes: readonly NodeLite[]): { plain: string; html: string } {
  const lines: string[] = [], html: string[] = [];
  const walk = (n: NodeLite) => {
    const table = n.kind === "group" ? readTable(scene, n.id) : null;
    if (table) {
      const grid = table.rows.map((_, r) => table.cols.map((_, c) => table.cells.get(`${r},${c}`)?.text?.text?.content ?? ""));
      for (const row of grid) lines.push(row.map((v) => v.replace(/[\t\n]+/g, " ")).join("\t"));
      html.push("<table>" + grid.map((row) => "<tr>" + row.map((v) => `<td>${escapeHtml(v)}</td>`).join("") + "</tr>").join("") + "</table>");
    } else if (n.kind === "text") {
      if (n.text && n.text.content !== "") { lines.push(n.text.content); html.push(`<p>${escapeHtml(n.text.content).replace(/\n/g, "<br>")}</p>`); }
    } else for (const child of childrenOf(scene, n.id)) walk(child);
  };
  // From the roots only: a container's children come with it in `nodes`, and are walked through it.
  const ids = new Set(nodes.map((n) => n.id));
  nodes.filter((n) => !ids.has(n.parentId)).forEach(walk);
  return { plain: lines.join("\n"), html: html.join("") };
}

async function writeSystem(text: string, words?: { plain: string; html: string }): Promise<boolean> {
  const cb = systemClipboard();
  // Two flavours, where the browser can: the words as plain text, the payload inside the HTML.
  if (words && words.plain !== "" && typeof cb?.write === "function" && typeof ClipboardItem === "function") {
    try {
      const html = `<meta charset="utf-8"><div ${HTML_MARK}="${toBase64(text)}">${words.html}</div>`;
      await cb.write([new ClipboardItem({ "text/plain": new Blob([words.plain], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
      return true;
    } catch {
      // Falls through to the single flavour below.
    }
  }
  if (typeof cb?.writeText !== "function") return false;
  try {
    await cb.writeText(text);
    return true;
  } catch {
    // Permission denied, document not focused: the copy stays valid in memory.
    return false;
  }
}

async function readSystem(): Promise<string | null> {
  const cb = systemClipboard();
  if (typeof cb?.readText !== "function") return null;
  try {
    return await cb.readText();
  } catch {
    return null;
  }
}

/** Our own copy with words in it: its payload is in the HTML flavour (see writeSystem). null when there is none. */
async function readSystemPayload(): Promise<string | null> {
  const cb = systemClipboard() as (Clipboard & { read?: () => Promise<ClipboardItem[]> }) | undefined;
  if (typeof cb?.read !== "function") return null;
  try {
    for (const item of await cb.read()) {
      if (!item.types.includes("text/html")) continue;
      const found = new RegExp(`${HTML_MARK}="([A-Za-z0-9+/=]+)"`).exec(await (await item.getType("text/html")).text());
      if (found) return fromBase64(found[1]!);
    }
  } catch {
    // No permission for read(), or nothing readable.
  }
  return null;
}

/**
 * The pictures on the system clipboard: a screenshot, an image copied from a page. Empty when there are
 * none, when the clipboard cannot be read, or when the browser has no `read()`.
 */
async function readSystemImages(): Promise<File[]> {
  const cb = systemClipboard() as (Clipboard & { read?: () => Promise<ClipboardItem[]> }) | undefined;
  if (typeof cb?.read !== "function") return [];
  try {
    const files: File[] = [];
    for (const item of await cb.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (!type) continue;
      files.push(new File([await item.getType(type)], `pasted.${type.slice(6).replace("svg+xml", "svg")}`, { type }));
    }
    return files;
  } catch {
    return [];
  }
}

// --- the commands -----------------------------------------------------------

function selectedNodes(): NodeLite[] {
  const { scene: stored, selection } = useScene.getState();
  if (!stored) return [];
  // An object anchored in a text is copied from where it is seen.
  const scene = seenScene(stored);
  // Goes through the SELECTION and not [...scene.nodes.values()]: it is the same
  // reason pasteOps talks about the passed nodes and not the document --
  // surviving nesting without rewrites.
  const picked = selection.map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => n !== undefined)
    .map((n) => outOfTable(scene, n)).filter((n): n is NodeLite => n !== null);
  // A CONTAINER GOES WITH WHAT IS IN IT. Only the selected nodes were copied, so a group, a frame or a table
  // was pasted as an empty box: its children stayed with the original. pasteOps re-parents them onto the copy.
  const out = [...picked];
  const seen = new Set(picked.map((n) => n.id));
  const add = (parentId: string) => {
    for (const child of childrenOf(scene, parentId)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push(child);
      add(child.id);
    }
  };
  for (const n of picked) if (cellOf(scene, n.id) === null) add(n.id);
  return withAnchored(scene, out);
}

/**
 * A table's CELL is copied as what it says: its text, as an ordinary text beside the table. Copied as it is, the
 * copy was a second "row 2, column 1" inside the same table -- and a cell's box alone is nothing to paste.
 */
function outOfTable(scene: SceneState, n: NodeLite): NodeLite | null {
  if (cellOf(scene, n.id) === null) return n;
  if (n.kind !== "text") return null;
  const meta = Object.fromEntries(Object.entries(n.meta ?? {}).filter(([k]) => k !== META_TABLE_TEXT && k !== META_TABLE_SPAN));
  // BESIDE the table, at the cell's height: over the grid the copy read as a misprinted cell.
  const table = readTable(scene, n.parentId);
  let x = table ? table.x + table.cols.reduce((sum, w) => sum + w, 0) : n.x;
  // A second copy of the same row goes to the right of the first, not on top of it.
  const home = scene.nodes.at(n.parentId)?.parentId;
  const taken = (at: number) => [...scene.nodes.values()].some((o) => o.parentId === home && Math.abs(o.x - (at + PASTE_OFFSET)) < 0.5 && Math.abs(o.y - n.y) < 0.5);
  for (let i = 0; table && i < 50 && taken(x); i++) x += n.width + PASTE_OFFSET;
  // The paste steps aside by PASTE_OFFSET on both axes: taken back on y, so the copy sits on its cell's row.
  return { ...n, x, y: table ? n.y - PASTE_OFFSET : n.y, parentId: scene.nodes.at(n.parentId)?.parentId ?? n.parentId, meta: Object.keys(meta).length > 0 ? meta : undefined };
}

/**
 * Ctrl+C. Returns false when there is nothing to copy (no selection,
 * no document): in that case the system clipboard is NOT touched --
 * emptying it would be a change the user did not ask for.
 */
export async function copySelection(): Promise<boolean> {
  const nodes = selectedNodes();
  if (nodes.length === 0) return false;
  // The links BETWEEN the copied screens go with them, and their flows: pasted into another document, a set
  // of screens is still a prototype.
  const sceneNow = useScene.getState().scene;
  const idsNow = new Set(nodes.map((n) => n.id));
  const between = sceneNow ? Object.values(sceneNow.transitions).filter((t) => idsNow.has(t.fromId) && idsNow.has(t.toId) && (t.elementId === "" || idsNow.has(t.elementId))) : [];
  const flowIds = new Set(between.map((t) => t.flowId));
  const text = serializeNodes(nodes, { links: between, flows: sceneNow ? Object.values(sceneNow.flows).filter((f) => flowIds.has(f.id)) : [] });
  // The in-memory buffer is ALWAYS written, even when the system clipboard
  // is available: if the system write fails halfway (permission, lost
  // focus) paste inside this window must still work.
  clipboardMemory.text = text;
  const scene = useScene.getState().scene;
  const words = scene ? plainOf(scene, nodes) : undefined;
  clipboardMemory.plain = words?.plain ?? null;
  const copied = new Set(nodes.map((n) => n.id));
  clipboardMemory.nodes = scene ? { doc: scene.id, list: nodes, links: Object.values(scene.transitions).filter((t) => copied.has(t.fromId) || copied.has(t.toId)), starts: Object.values(scene.flows).filter((f) => copied.has(f.startId)).map((f) => ({ flowId: f.id, nodeId: f.startId })) } : null;
  clipboardMemory.onSystem = await writeSystem(text, words);
  return true;
}

// The common part of paste and duplicate: ONE gesture, hence ONE undo entry --
// one Ctrl+Z removes everything pasted together, not one node at a time.
// The room left between a screen and its copy.
const SCREEN_GAP = 40;

/**
 * SCREENS ARE PASTED SIDE BY SIDE. A frame standing on the page copied 16 px down and right covered the original
 * almost whole: nothing seemed to have happened, and the copy had to be dragged off to be seen. When everything
 * pasted is such a frame, the copies go to the right of the originals, past whatever already stands there.
 * null for anything else, which keeps the small step aside.
 */
function besideScreens(scene: SceneState, nodes: readonly NodeLite[]): NodeLite[] | null {
  // Not in a book, where a frame on the page is a box of the layout and "beside" may be off the sheet.
  if (verticalOf(scene) === "publishing") return null;
  const ids = new Set(nodes.map((n) => n.id));
  const roots = nodes.filter((n) => !ids.has(n.parentId));
  const onPage = (id: string) => scene.pages.some((p) => p.id === id);
  if (roots.length === 0 || !roots.every((n) => n.kind === "frame" && n.rotation === 0 && onPage(n.parentId))) return null;
  const pageId = roots[0]!.parentId;
  if (!roots.every((n) => n.parentId === pageId)) return null;
  const left = Math.min(...roots.map((n) => n.x)), right = Math.max(...roots.map((n) => n.x + n.width));
  const top = Math.min(...roots.map((n) => n.y)), bottom = Math.max(...roots.map((n) => n.y + n.height));
  const others = [...scene.nodes.values()].filter((o) => o.parentId === pageId);
  // From where they were: a screen that was CUT goes back to its own place, a copy steps past the original.
  let dx = 0;
  const hits = (shift: number) => others.find((o) => o.x < right + shift && o.x + o.width > left + shift && o.y < bottom && o.y + o.height > top);
  for (let i = 0, hit = hits(dx); hit && i < 200; i++, hit = hits(dx)) dx = hit.x + hit.width + SCREEN_GAP - left;
  // A NAME OF ITS OWN: "Choose 2". Two screens called "Choose" could not be told apart in the Flows panel
  // ("Choose -> Done" twice, "Screen Choose is not reachable": which?). The code export was never at risk: it
  // gives two screens of one name two component names by itself (internal/codegen, dedupe).
  // Told apart from the screens of EVERY page: names and routes are the document's.
  const screens = [...scene.nodes.values()].filter((o) => onPage(o.parentId));
  const taken = new Set(screens.map((o) => o.name));
  const named = (name: string) => {
    if (!taken.has(name)) { taken.add(name); return name; } // free again (the screen was cut): kept
    const base = name.replace(/ \d+$/, "") || name;
    for (let i = 2; i < 10000; i++) if (!taken.has(`${base} ${i}`)) { taken.add(`${base} ${i}`); return `${base} ${i}`; }
    return name;
  };
  // A ROUTE AND A COMPONENT OF ITS OWN, for the same reason and a harder one: two screens on "/choose" are a
  // blocker in Develop ("duplicate route"), raised the moment a screen is duplicated, and one address for two
  // pages in the exported code. "/choose" becomes "/choose-2", "Choose" becomes "Choose2".
  const own = (key: string, join: string) => {
    const used = new Set(screens.map((o) => o.meta?.[key] ?? "").filter((v) => v !== ""));
    return (value: string | undefined) => {
      if (!value || !used.has(value)) { if (value) used.add(value); return value; }
      const base = value.replace(new RegExp(`${join}\\d+$`), "") || value;
      for (let i = 2; i < 10000; i++) if (!used.has(`${base}${join}${i}`)) { used.add(`${base}${join}${i}`); return `${base}${join}${i}`; }
      return value;
    };
  };
  const route = own(META_KEYS.route, "-"), component = own(META_KEYS.component, "");
  return nodes.map((n) => {
    if (!roots.includes(n)) return n;
    const moved = { ...n, x: n.x + dx, name: named(n.name) };
    if (!n.meta) return moved;
    const meta = { ...n.meta };
    const r = route(meta[META_KEYS.route]), c = component(meta[META_KEYS.component]);
    if (r) meta[META_KEYS.route] = r;
    if (c) meta[META_KEYS.component] = c;
    // A copy under a new route or component is a screen nobody has built or tested yet: "implemented" or
    // "tested" was said of the original, and on the copy it would overstate the progress shown in Develop.
    // The new NAME says "copy" as well: a screen with no route written yet is still not the one that was tested.
    if (r !== n.meta[META_KEYS.route] || c !== n.meta[META_KEYS.component] || moved.name !== n.name) delete meta[META_KEYS.status];
    return { ...moved, meta };
  });
}

/**
 * WHAT IS PASTED LANDS ON THE PAGE ON SCREEN. A copy went back to the container it came from while that still
 * existed: copied on page 1 and pasted on page 2, it was added to page 1, out of sight, and the page on screen
 * stayed empty around a selection of nothing. From another page (or another document) the roots go on the page on
 * screen, where they stood in the page they left. null when they are already at home, which keeps the rule there.
 */
function ontoPage(scene: SceneState, nodes: readonly NodeLite[], pageId: string | null): NodeLite[] | null {
  if (!pageId || !scene.pages.some((p) => p.id === pageId)) return null;
  const ids = new Set(nodes.map((n) => n.id));
  let moved = false;
  const out = nodes.map((n) => {
    if (ids.has(n.parentId) && n.parentId !== n.id) return n;
    const home = scene.nodes.has(n.parentId) ? pageOf(scene, n.parentId) : n.parentId;
    if (home === pageId) return n;
    moved = true;
    const t = worldTransformOf(scene, n.parentId);
    const c = applyTransform(t, n.x + n.width / 2, n.y + n.height / 2);
    return { ...n, parentId: pageId, x: c.x - n.width / 2, y: c.y - n.height / 2, rotation: n.rotation + (Math.atan2(t.b, t.a) * 180) / Math.PI };
  });
  return moved ? out : null;
}

const chosen = () => {
  const { scene, selection } = useScene.getState();
  return scene ? [chosenCard(scene, selection), chosenScreen(scene, selection)].filter((f): f is NodeLite => f !== null) : [];
};

/** The frame inside a screen that the selection points at, by the same rule: what is drawn on a card is the card's too. */
function chosenCard(scene: SceneState, selection: readonly string[]): NodeLite | null {
  if (verticalOf(scene) === "publishing") return null;
  const takes = (n: NodeLite | undefined) => n && n.kind === "frame" && scene.nodes.has(n.parentId)
    && [n, ...ancestorsOf(scene, n.id)].every((a) => a.visible && !a.locked && (a.rotation ?? 0) === 0) ? n : null;
  const nodes = selection.flatMap((id) => scene.nodes.get(id) ?? []);
  if (nodes.length === 0) return null;
  const parent = nodes.every((n) => n.parentId === nodes[0]!.parentId) ? scene.nodes.get(nodes[0]!.parentId) : undefined;
  return (nodes.length === 1 ? takes(nodes[0]) : null) ?? takes(parent);
}

/** The screen the selection points at: the one selected, or the one everything selected stands in. */
function chosenScreen(scene: SceneState, selection: readonly string[]): NodeLite | null {
  const nodes = selection.flatMap((id) => scene.nodes.at(id) ?? []);
  if (nodes.length === 0 || nodes.length !== selection.length || verticalOf(scene) === "publishing") return null;
  if (nodes.length === 1 && isLanding(scene, nodes[0])) return nodes[0]!;
  const parent = scene.nodes.at(nodes[0]!.parentId);
  return nodes.every((n) => n.parentId === parent?.id) && isLanding(scene, parent) ? parent : null;
}

/**
 * PASTED INTO THE SCREEN CHOSEN. A button copied on one screen and pasted with another selected went back to the
 * first, next to the original, and had to be dragged across. It goes where it stood in its own screen when it fits
 * there, in the middle otherwise. null for what stays under the rules below: a copy pasted in its own screen, a
 * whole screen (it goes beside), objects of several containers, or something larger than the screen.
 */
function ontoScreen(scene: SceneState, nodes: readonly NodeLite[], screen: NodeLite): NodeLite[] | null {
  const ids = new Set(nodes.map((n) => n.id));
  const roots = nodes.filter((n) => !ids.has(n.parentId) || n.parentId === n.id);
  const home = roots[0]?.parentId;
  if (home === undefined || home === screen.id || ids.has(screen.id) || !roots.every((n) => n.parentId === home)) return null;
  const onPage = !scene.nodes.has(home); // a page, or another document's: a frame from there is a screen
  if (onPage && roots.every((n) => n.kind === "frame")) return null;
  // A group has no box of its own: what it holds does.
  const boxes = (n: NodeLite, dx: number, dy: number, depth = 0): { x: number; y: number; r: number; b: number }[] =>
    n.kind === "group" && depth < 100
      ? nodes.filter((c) => c.parentId === n.id && c.id !== n.id).flatMap((c) => boxes(c, dx + n.x, dy + n.y, depth + 1))
      : [{ x: dx + n.x, y: dy + n.y, r: dx + n.x + n.width, b: dy + n.y + n.height }];
  const all = roots.flatMap((n) => boxes(n, 0, 0));
  if (all.length === 0) return null;
  const x = Math.min(...all.map((o) => o.x)), y = Math.min(...all.map((o) => o.y));
  const r = Math.max(...all.map((o) => o.r)), b = Math.max(...all.map((o) => o.b));
  if (r - x > screen.width || b - y > screen.height) return null;
  const card = scene.nodes.has(screen.parentId);
  // As large as the card: another one like it, to go beside.
  if (card && r - x === screen.width && b - y === screen.height) return null;
  const same = card === scene.nodes.has(scene.nodes.get(home)?.parentId ?? "") && scene.nodes.at(home)?.kind === "frame" && x >= 0 && y >= 0 && r <= screen.width && b <= screen.height;
  const dx = same ? 0 : Math.round((screen.width - (r - x)) / 2 - x), dy = same ? 0 : Math.round((screen.height - (b - y)) / 2 - y);
  return nodes.map((n) => (roots.includes(n) ? { ...n, parentId: screen.id, x: n.x + dx, y: n.y + dy } : n));
}

/** The same place as on the page they left, one step aside for each copy already standing there. */
function freeStep(scene: SceneState, nodes: readonly NodeLite[], pageId: string): number {
  const ids = new Set(nodes.map((n) => n.id));
  const roots = nodes.filter((n) => !ids.has(n.parentId));
  const there = [...scene.nodes.values()].filter((o) => o.parentId === pageId);
  let step = 0;
  while (roots.some((n) => there.some((o) => Math.abs(o.x - n.x - step) < 0.5 && Math.abs(o.y - n.y - step) < 0.5))) step += PASTE_OFFSET;
  return step;
}

function pasteNodes(given: readonly NodeLite[], links?: readonly TransitionLite[], starts?: readonly { flowId: string; nodeId: string }[], carried?: ClipboardLinks, step?: Step, into: readonly NodeLite[] = []): string[] {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || given.length === 0) return [];
  const pageId = store.currentPageId;
  let landed: NodeLite[] | null = null, landedIn = pageId;
  for (const f of into) if (!landed && (landed = ontoScreen(scene, given, f))) landedIn = f.id;
  const elsewhere = landed ?? ontoPage(scene, given, pageId);
  const nodes = elsewhere ?? given;
  // Same guard as undo/redo (store.ts): with a gesture open (a drag in progress)
  // the ops would end up in the gesture BASE, and the next pointerup
  // would rebuild the scene on a state that is not the one the drag
  // started from.
  if (store.gesture) return [];

  // The selection is the pasted ROOTS: a container, not each thing inside it.
  const aside = besideScreens(scene, nodes);
  const source = new Map(nodes.map((n) => [n.id, n]));
  const beside = aside && step ? aside.map((n) => (source.has(n.parentId) ? n : { ...n, x: source.get(n.id)!.x + step.x, y: source.get(n.id)!.y + step.y })) : aside;
  const { ops, roots: ids, copyOf } = beside ? pasteOps(scene, beside, 0) : pasteOps(scene, nodes, elsewhere ? freeStep(scene, nodes, landedIn!) : step ?? PASTE_OFFSET);
  // THE COPY OF A SCREEN KEEPS ITS LINKS. A transition that leaves a copied node is copied with it: from the
  // copy, on the copy's own button, to the same destination -- or to the destination's copy when that was copied
  // too. Without them a duplicated screen was a dead end in the prototype, to be wired again by hand.
  // `links`: the transitions as they were when the copy was made, for a screen that was CUT -- its own went
  // with it. Each still needs its flow, and a destination that exists.
  // A flow that STARTED on a screen that was cut starts on it again -- while the flow has no start, so that a
  // second paste, or a duplicate, never moves the start.
  for (const st of starts ?? []) {
    const flow = scene.flows[st.flowId], start = copyOf.get(st.nodeId);
    if (flow && start && flow.startId === "") ops.push(makeSetFlowOp({ ...flow, startId: start }));
  }
  const has = (id: string) => copyOf.has(id) || scene.nodes.has(id);
  for (const t of links ?? Object.values(scene.transitions)) {
    if (!scene.flows[t.flowId] || (t.elementId !== "" && !has(t.elementId))) continue;
    let from = copyOf.get(t.fromId);
    if (from) {
      if ((!links && !scene.nodes.has(t.fromId)) || !has(t.toId)) continue;
    } else {
      // A link that CAME to a screen that was cut: it goes to the screen that is back, unless that button
      // already leads somewhere (the cut screen pasted a second time).
      const lost = links && copyOf.has(t.toId) && !scene.nodes.has(t.toId) && scene.nodes.has(t.fromId);
      if (!lost || Object.values(scene.transitions).some((o) => o.fromId === t.fromId && o.elementId === t.elementId && o.trigger === t.trigger)) continue;
      from = t.fromId;
    }
    ops.push(makeSetTransitionOp({ ...t, id: uuid(), fromId: from, toId: copyOf.get(t.toId) ?? t.toId, elementId: copyOf.get(t.elementId) ?? t.elementId }));
  }
  // FROM ANOTHER DOCUMENT: the links between the pasted screens, which nothing here knows. A flow of theirs
  // that this document does not have is made, under its name, starting where it started if that screen came.
  // Each op is tried on the scene first, and one the model would refuse is left out: the paste still happens.
  // Not into a book: there a screen lands as a box of the layout, and a prototype flow has no place to show.
  if (carried && !links && verticalOf(scene) !== "publishing") {
    let trial = ops.reduce(applyOp, scene);
    const tryOp = (op: Op) => {
      const next = applyOp(trial, op);
      if (next === trial) return false;
      trial = next;
      ops.push(op);
      return true;
    };
    const flowOf = new Map<string, string>();
    const used = new Set<string>();
    for (const t of carried.links) {
      const from = copyOf.get(t.fromId), to = copyOf.get(t.toId);
      // Not when the originals are here (the same document in another tab): their links were copied above.
      if (!from || !to || scene.nodes.has(t.fromId)) continue;
      if (!flowOf.has(t.flowId)) {
        const flow = carried.flows.find((f) => f.id === t.flowId);
        const id = uuid();
        // Under a name no flow here has: two flows called "Onboarding" could not be told apart in the list.
        const names = new Set(Object.values(trial.flows).map((f) => f.name));
        let name = flow?.name ?? "";
        for (let i = 2; names.has(name) && i < 10000; i++) name = `${flow!.name} ${i}`;
        if (!flow || !tryOp(makeSetFlowOp({ id, name, description: flow.description, startId: copyOf.get(flow.startId) ?? "" }))) continue;
        flowOf.set(t.flowId, id);
      }
      if (tryOp(makeSetTransitionOp({ ...t, id: uuid(), flowId: flowOf.get(t.flowId)!, fromId: from, toId: to, elementId: t.elementId === "" ? "" : (copyOf.get(t.elementId) ?? "") }))) used.add(flowOf.get(t.flowId)!);
    }
    // A flow none of whose links could be made is not left behind, empty.
    for (const id of flowOf.values()) {
      if (used.has(id)) continue;
      const at = ops.findIndex((op) => op.kind.case === "setFlow" && op.kind.value.flow?.id === id);
      if (at >= 0) ops.splice(at, 1);
    }
  }
  store.beginGesture();
  // The selection goes on the NEW nodes, as in every editor: it is the pasted stuff that
  // gets moved right after. Set before endGesture, which reconciles it against
  // the FINAL scene (the one containing the newly created nodes) -- see the
  // comment on `intended` in store.ts.
  useScene.getState().setSelection(ids);
  useScene.getState().endGesture([...ops, ...tidyAfterOps(scene, ops, [])]);
  // A copy placed beside may be past the edge of the view: the view comes to hold the originals and the copies.
  if (beside) {
    const inPaste = new Set(nodes.map((n) => n.id));
    const boxes = [...nodes, ...beside].filter((n) => !inPaste.has(n.parentId));
    const copies = beside.filter((n) => !inPaste.has(n.parentId));
    const bounds = (list: readonly NodeLite[]) => {
      const x = Math.min(...list.map((n) => n.x)), y = Math.min(...list.map((n) => n.y));
      return { x, y, width: Math.max(...list.map((n) => n.x + n.width)) - x, height: Math.max(...list.map((n) => n.y + n.height)) - y };
    };
    const el = typeof document !== "undefined" ? document.getElementById("scene") : null;
    const w = el?.clientWidth || 800, h = el?.clientHeight || 600;
    const st = useScene.getState();
    if (!isFullyVisible(bounds(copies), st.camera, w, h)) st.setCamera(cameraToFit(bounds(boxes), w, h));
  }
  return ids;
}

/**
 * Ctrl+V. Reads the SYSTEM clipboard (so a payload copied in another
 * window or in another document pastes here) and falls back to the in-memory buffer
 * only when that clipboard is not reachable -- not when it is
 * reachable and contains something else.
 */
/**
 * Cells copied in a spreadsheet (Excel, Numbers, Google Sheets) reach the clipboard as lines of values a tab
 * apart. That, and only that, is read as a table: at least two rows and two columns, every row as wide as
 * the first, small enough for one table. A paragraph that merely has a tab in it stays text.
 */
export function tabularRows(text: string): string[][] | null {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  const rows = lines.map((l) => l.split("\t"));
  const cols = rows[0]!.length;
  if (rows.length < 2 || cols < 2 || rows.some((r) => r.length !== cols)) return null;
  return rows.map((r) => r.map((c) => c.trim()));
}

/**
 * Text pasted with ONE table cell selected fills the table from that cell on: one value into the cell, copied
 * cells over the cells to its right and below, with rows added at the bottom when the block is longer. One undo
 * step. null (so the caller pastes as before) when the selection is not a cell or the block is wider than the
 * columns left: a block is not cut short without a word.
 */
function pasteIntoCells(text: string): string[] | null {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || store.gesture || store.selection.length === 0) return null;
  const at = cellOf(scene, store.selection[0]!);
  const tableId = tableIdOf(scene, store.selection[0]!);
  if (!at || !tableId || store.selection.some((id) => cellOf(scene, id)?.join() !== at.join() || tableIdOf(scene, id) !== tableId)) return null;
  const grid = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").map((l) => l.split("\t").map((c) => c.trim()));
  const table = readTable(scene, tableId);
  if (!table || grid.some((r) => at[1] + r.length > table.cols.length) || at[0] + grid.length > MAX_TABLE_SIDE) return null;
  const ops: Op[] = [];
  let next = scene;
  for (let rows = table.rows.length; rows < at[0] + grid.length; rows++) {
    const add = addRowOps(next, tableId, rows - 1);
    if (add.length === 0) return null;
    ops.push(...add);
    next = add.reduce(applyOp, next);
  }
  const cells = readTable(next, tableId)!.cells;
  grid.forEach((row, r) => row.forEach((value, c) => {
    const target = cells.get(`${at[0] + r},${at[1] + c}`)?.text;
    if (target && target.text?.content !== value) ops.push(makeSetTextOp(target.id, value));
  }));
  // A row grows for a value that wraps, as it does while typing; it never shrinks here.
  next = ops.reduce(applyOp, scene);
  grid.forEach((row, r) => {
    const now = readTable(next, tableId)!;
    const need = Math.max(0, ...row.map((value, c) => { const t = now.cells.get(`${at[0] + r},${at[1] + c}`)?.text; return t ? cellTextNeed(t, value) : 0; }));
    if (need > now.rows[at[0] + r]!) {
      const grow = resizeTableOps(next, tableId, "row", at[0] + r, need);
      ops.push(...grow);
      next = grow.reduce(applyOp, next);
    }
  });
  if (ops.length === 0) return [...store.selection];
  store.beginGesture();
  store.endGesture(ops);
  return [...useScene.getState().selection];
}

function pasteTableAt(rows: string[][], point: { x: number; y: number }): string | null {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || store.gesture) return null;
  // Centred by the size it really has, not by 110 x 28 px a cell: a column is wider for a long word and a row
  // taller for a text that wraps, and the middle of the guess is then not the middle of the table.
  // On a sheet the columns share the room between the margins, as those of a placed file do.
  const pageId = store.currentPageId ?? scene.pages[0]?.id ?? "page1";
  const room = sheetRoom(scene, pageId);
  const trial = placeTableOps(scene, rows, pageId, 0, 0, room?.width);
  if (typeof trial === "string") return null;
  const sized = readTable(trial.ops.reduce(applyOp, scene), trial.tableId);
  const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
  const width = sized ? sum(sized.cols) : rows[0]!.length * 110, height = sized ? sum(sized.rows) : rows.length * 28;
  const at = keptIn(room, { x: point.x - width / 2, y: point.y - height / 2, width, height });
  const box = { x: Math.round(at.x), y: Math.round(at.y), width, height };
  const target = drawTarget(scene, pageId, point, box);
  // Pasted again, it does not land on top of the first.
  const tables = [...scene.nodes.values()].filter((n) => n.kind === "group" && n.parentId === target.parentId).map((n) => readTable(scene, n.id)).filter((t) => t !== null);
  while (tables.some((t) => t.x === target.x && t.y === target.y)) { target.x += PASTE_OFFSET; target.y += PASTE_OFFSET; }
  const made = placeTableOps(scene, rows, target.parentId, target.x, target.y, room?.width);
  if (typeof made === "string") return null;
  store.endTextEditing();
  store.beginGesture();
  store.setSelection([made.tableId]);
  store.endGesture(made.ops);
  return made.tableId;
}

export async function pasteClipboard(): Promise<string[]> {
  if (pasting) return [];
  pasting = true;
  try {
    let fromSystem = await readSystem();
    // The clipboard gave back only the WORDS of our last copy (its HTML flavour could not be read): that copy
    // is what is meant, not its words as a new text.
    if (fromSystem !== null && clipboardMemory.text !== null && clipboardMemory.plain && fromSystem.trim() === clipboardMemory.plain.trim()) fromSystem = clipboardMemory.text;
    // Words that are not that copy may still be ours, copied in another tab: the HTML flavour says. Only read
    // for text that is not already a payload, so a plain copy of layers never asks for more than its text.
    else if (fromSystem !== null && fromSystem.trim() !== "" && fromSystem !== clipboardMemory.text && !parseClipboard(fromSystem).ok) fromSystem = (await readSystemPayload()) ?? fromSystem;
    // THE COPY MADE IN THIS WINDOW, as it was: the text form does not carry a group, a frame, a pen path or an
    // instance (parseClipboard refuses them), so until now none of those could be copied and pasted at all.
    // Inside the document they were copied from, the layers themselves are pasted; elsewhere the text form rules.
    const read = (text: string): ClipboardParse => {
      const own = clipboardMemory.nodes;
      return own && text === clipboardMemory.text && own.doc === useScene.getState().scene?.id ? { ok: true, nodes: own.list } : parseClipboard(text);
    };
    let parsed: ClipboardParse | null = fromSystem === null ? null : read(fromSystem);
    // A clipboard with no text may hold a PICTURE (a screenshot is the commonest thing a person pastes
    // into a design tool): it goes on the canvas like a dropped file, in the middle of the view. Only
    // when there is no text, so layers copied here, which are text, always win.
    if (fromSystem === null || fromSystem.trim() === "") {
      const images = await readSystemImages();
      if (images.length > 0) {
        await dropImages(images, freeCenter(viewportCenter()));
        return [...useScene.getState().selection];
      }
    }
    // Text that is an SVG document (copied from a site, from another editor, from
    // a file opened as text): it is not a payload of ours ("foreign") but has a
    // precise meaning -- it is imported as nodes, at the center of the view. The
    // opendesigner payload ALWAYS takes precedence: a node named
    // "<svg>" must not hijack the paste.
    if (fromSystem !== null && parsed && !parsed.ok && parsed.reason === "foreign" && looksLikeSvg(fromSystem)) {
      const id = await importSvgAt(fromSystem, viewportCenter());
      return id ? [id] : [];
    }
    // When it is possible to fall back on the in-memory buffer. It is NOT enough that the clipboard
    // contains someone else's stuff: a SUCCESSFUL read is the last copy
    // the user really made (text selected in the layers panel and
    // Ctrl+C -- which here yields to the browser on purpose -- or a copy in another
    // application), and pasting a rectangle copied ten minutes earlier on top of it
    // would be pasting one thing for another, silently: the same
    // reason an `unsupported` payload does not fall back. Two cases remain
    // in which the buffer is the only copy that exists:
    //  - the clipboard did not answer (`null`: API absent outside secure
    //    contexts, or read denied/failed);
    //  - our copy never got that far (write denied or unfocused),
    //    so out there nothing represents it.
    // Read before the fallback below may replace `parsed` with the in-memory copy.
    const foreignText = fromSystem !== null && fromSystem.trim() !== "" && parsed !== null && !parsed.ok && parsed.reason === "foreign";
    const mayFallBack = fromSystem === null || !clipboardMemory.onSystem;
    if (mayFallBack && (parsed === null || (!parsed.ok && parsed.reason === "foreign"))) {
      parsed = clipboardMemory.text === null ? null : read(clipboardMemory.text);
    }
    // Text copied in another application, with nothing of ours to fall back on: it becomes a text layer in
    // the middle of the view. A paste that did nothing, with no word about it, read as a broken shortcut.
    if (foreignText && (parsed === null || (!parsed.ok && parsed.reason === "foreign"))) {
      // With a table's CELL selected the text goes INTO the table from that cell on, as in every sheet.
      const filled = pasteIntoCells(fromSystem!);
      if (filled) return filled;
      // Cells copied from a sheet are a table, not a paragraph with tabs in it.
      const rows = tabularRows(fromSystem!);
      const tooLarge = rows !== null && (rows.length > MAX_TABLE_SIDE || rows[0]!.length > MAX_TABLE_SIDE);
      // Said, or a long sheet pasted as one block of text looks like the paste went wrong.
      if (tooLarge) useScene.setState({ notice: currentT().t("The copied cells are too many for one table (at most {n} rows and {n} columns): they were pasted as text.", { n: MAX_TABLE_SIDE }) });
      const tableId = rows && !tooLarge ? pasteTableAt(rows, viewportCenter()) : null;
      if (tableId) return [tableId];
      const id = pasteTextAt(fromSystem!, viewportCenter());
      return id ? [id] : [];
    }
    if (parsed === null) return [];
    if (!parsed.ok) {
      if (parsed.reason === "unsupported") {
        // Written directly into the state: `notice` is a read-only channel
        // for the UI (ui/App.tsx shows it and offers to dismiss it), it has
        // no dedicated action, and this module has no reason to add one
        // to the store.
        useScene.setState({ notice: unsupportedNotice() });
      }
      return [];
    }
    // Our own copy, pasted as it was: with the links it had then.
    const own = clipboardMemory.nodes;
    const mine = own && parsed.nodes === own.list ? own : null;
    return pasteNodes(parsed.nodes, mine?.links, mine?.starts, mine ? undefined : parsed.carried, undefined, chosen());
  } finally {
    pasting = false;
  }
}

/**
 * Ctrl+D. Duplicates the selection with the same offset as paste and does NOT
 * touch the clipboard: duplicating is not copying, and overwriting the clipboard
 * would throw away what the user had put there.
 *
 * A repeated Ctrl+D scales: the copies stay selected, so the next
 * duplicate starts from them, and repeats the distance they were moved by (stepAgain).
 */
export function duplicateSelection({ repeat = true }: { repeat?: boolean } = {}): string[] {
  const doc = useScene.getState().scene?.id;
  const from = selectedNodes();
  const step = repeat ? stepAgain(from) : undefined;
  const ids = pasteNodes(from, undefined, undefined, undefined, step);
  const after = useScene.getState().scene;
  const inside = new Set(from.map((n) => n.id));
  const roots = from.filter((n) => !inside.has(n.parentId)).sort(byOrderKey);
  lastDuplicate = null;
  if (after && doc && ids.length === roots.length) {
    const made = ids.map((id) => after.nodes.at(id));
    if (made.every((n) => n !== undefined)) lastDuplicate = { doc, pairs: made.map((n, i) => ({ id: n.id, from: roots[i]!, x: n.x, y: n.y })), step };
  }
  return ids;
}

/** The last Ctrl+D: each copy, what it was made of, and where it landed. */
let lastDuplicate: { doc: string; pairs: { id: string; from: NodeLite; x: number; y: number }[]; step: Step | undefined } | null = null;

/**
 * A ROW IN A FEW KEYS: duplicate a card, drag the copy where the second one goes, and every Ctrl+D after that repeats the
 * same distance, as in Figma, Illustrator and PowerPoint. The third copy used to land on the second, 16 px aside,
 * and each one had to be dragged into line. undefined: the copies were not moved, or something else is selected.
 */
function stepAgain(nodes: readonly NodeLite[]): Step | undefined {
  const last = lastDuplicate, scene = useScene.getState().scene;
  if (!last || !scene || scene.id !== last.doc) return undefined;
  const inside = new Set(nodes.map((n) => n.id));
  const roots = new Map(nodes.filter((n) => !inside.has(n.parentId)).map((n) => [n.id, n]));
  if (roots.size !== last.pairs.length || !last.pairs.every((p) => roots.get(p.id)?.parentId === p.from.parentId)) return undefined;
  if (last.pairs.every((p) => Math.abs(roots.get(p.id)!.x - p.x) < 0.01 && Math.abs(roots.get(p.id)!.y - p.y) < 0.01)) return last.step;
  const of = (p: (typeof last.pairs)[number]) => ({ x: roots.get(p.id)!.x - p.from.x, y: roots.get(p.id)!.y - p.from.y });
  const step = of(last.pairs[0]!);
  // Moved apart from each other, there is no one distance to repeat; put back on the original, none at all.
  if (!last.pairs.every((p) => Math.abs(of(p).x - step.x) < 0.01 && Math.abs(of(p).y - step.y) < 0.01)) return undefined;
  return step.x === 0 && step.y === 0 ? undefined : step;
}

// --- the shortcuts ----------------------------------------------------------

interface ShortcutTarget {
  addEventListener(type: "keydown", handler: (e: KeyboardEvent) => void): void;
  removeEventListener(type: "keydown", handler: (e: KeyboardEvent) => void): void;
}

/**
 * Ctrl/Cmd+X. Copies the selection, then deletes it in one undoable step. Nothing is deleted when the copy
 * did not happen (nothing selected, a gesture open): a cut that loses the objects would be a delete.
 */
export async function cutSelection(): Promise<boolean> {
  if (!(await copySelection())) return false;
  const store = useScene.getState();
  if (!store.scene || store.gesture) return false;
  const ids = topmostOf(store.scene, store.selection);
  if (ids.length === 0) return false;
  // A cut cell is EMPTIED, not removed (as Delete does: tools/selectTool.ts).
  const scene = store.scene;
  removeInOneStep(scene, ids);
  return true;
}

/**
 * Hooks up Ctrl/Cmd+C, +X, +V, +D. On the WINDOW like the undo/redo shortcuts
 * (ui/App.tsx) and for the same reason: the canvas is not focusable, so the keys
 * would never reach it.
 *
 * Returns the detach function.
 */
export function attachClipboardShortcuts(target: ShortcutTarget = window): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    // Inside a text field copy belongs to the FIELD: stealing it would mean
    // copying the selected rectangle instead of the highlighted word.
    if (isTypingField(e.target) || isInDialog(e.target)) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    // In Develop the code covers the page: cutting, pasting or duplicating there would work out of sight.
    if (useFlowUi.getState().mode === "dev" && e.key.toLowerCase() !== "c") {
      if (e.key.toLowerCase() === "d") e.preventDefault(); // the browser's bookmark
      return;
    }
    switch (e.key.toLowerCase()) {
      case "c": {
        // With text highlighted in the page (layers panel, notices) the
        // copy stays with the browser: it is the one the user is asking for.
        const sel = globalThis.getSelection?.();
        if (sel && !sel.isCollapsed) return;
        e.preventDefault();
        void copySelection();
        return;
      }
      case "x": {
        const sel = globalThis.getSelection?.();
        if (sel && !sel.isCollapsed) return;
        e.preventDefault();
        void cutSelection();
        return;
      }
      case "v":
        e.preventDefault();
        void pasteClipboard();
        return;
      case "d":
        // always preventDefault: Ctrl+D is "bookmark" in the browser.
        e.preventDefault();
        duplicateSelection();
        return;
      default:
        return;
    }
  };
  target.addEventListener("keydown", onKeyDown);
  return () => target.removeEventListener("keydown", onKeyDown);
}
