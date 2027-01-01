import { ancestorsOf, subtreeOf } from "@/store/tree";
import { booleanBounds, booleanCovers } from "@/store/booleans";
import { booleanOpOf } from "@/vector/regions";
import type { SceneState, NodeLite, FillLite, StrokeLite, InstanceOverrideLite, EffectLite, AnimInfo } from "@/store/types";
import type { Camera } from "@/canvas/camera";
import { type Bounds, boundsIntersect, boundsOfNode, inflateBounds, intersectBounds, worldVisualAabbOfNode } from "@/canvas/geometry";
import {
  IDENTITY,
  applyTransform,
  compose,
  invertTransform,
  localTransformOf,
  worldTransformOf,
  mapBounds,
  type Transform,
} from "@/canvas/transform";
import { borderReach, castsAsOne, fadesAsOne, reachOf, solidOf, unshadowedOf } from "@/renderer/opacityGroup";
import { effectsOutset, sceneIndexOf } from "@/renderer/sceneIndex";
import { contentWorldBounds } from "@/store/groups";
import { instanceDescentLocal, instanceOverrideMap, resolveInstance } from "@/store/instances";
import {
  nodePath, hitTestNode, inkIsBox, nodeCenter, vectorPaths, hasInk, selectionBoundsOfNode,
  VECTOR_FILL_RULE, VECTOR_STROKE_PX,
} from "@/renderer/shapes";
import { drawText, strokeText } from "@/renderer/text";
import { hasRealStroke, vectorStyleOf } from "@/renderer/vectorStyle";
import { drawDash, perimeterOf, vectorDrawSubpaths } from "@/renderer/animDraw";
import { imageCache, type CachedImage } from "@/renderer/imageCache";
import { MESH_BITMAP_SIZE, meshBitmap } from "@/renderer/mesh";
import { hasComputedOutline, traceCommands } from "@/renderer/shapeGeometry";
import { hasArrowheads, strokeHeads } from "@/renderer/arrowheads";
import { sideBandRects } from "@/renderer/strokeSides";
import { strokeInk } from "@/renderer/strokeInk";
import { GRADIENT_BITMAP_SIZE, angularStart, gradientBitmap } from "@/renderer/gradientBitmap";
import { FX_TILE, blurBands, featherBands, gradientFeather, overlayEffects, overlayTile, progressiveBlur, tileUnit, withBandBlur, withExpandedGlass } from "@/renderer/effectsFx";

const DEG_TO_RAD = Math.PI / 180;

// Exported because the DRAW ORDER is not only the canvas's business:
// the export (export/region.ts) must choose and order nodes exactly
// as whoever draws chooses and orders them, or the exported image would not be
// the one that is seen.
export function sortedVisible(state: SceneState): NodeLite[] {
  return [...state.nodes.values()]
    .filter((n) => n.visible)
    .sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0));
}

// THE TREE, no longer the flat map.
//
// A node's coordinates are relative to its parent (see
// canvas/transform.ts), so drawing can no longer read x/y and place them:
// it must DESCEND, accumulating the transform of every container. From here
// follow, with no extra choices, order and visibility too:
//   - a container is drawn BEFORE its children (it sits behind its own
//     content), siblings in order key order;
//   - a node unreachable from a page is not drawn: it has no place
//     in the world (same rule as tree.ts::parentExists);
//   - an invisible container takes its whole subtree away with it -- you cannot
//     draw the child of something that is not there.
// Hit-test walks the same path in reverse, and it is the only way for what
// is seen to be exactly what is clicked.
//
// A children-by-parent index (store/tree.ts::childIndexOf) built once
// per call instead of a childrenOf per node: the latter is a scan
// of the map, and the renderer runs on every frame.
type ChildIndex = Map<string, NodeLite[]>;

// The root nodes of the CURRENT PAGE: its direct children, in order key
// order. The canvas shows ONE page at a time, so drawing, hit-test and
// marquee all descend from here -- it is the only point where the page
// choice enters the renderer, and it is what keeps see-vs-select in agreement (the
// three share rootsOf, so they cannot diverge on the page).
//
// currentPageId is a PARAMETER, not a scene field: the current page is
// view state of the store (store.ts), and the renderer remains a pure function.
// Absent (or null) falls back to the FIRST page -- the store's default -- so
// single-page scenes do not need to say it.
export function rootsOf(state: SceneState, children: ChildIndex, currentPageId?: string | null): NodeLite[] {
  const pageId = currentPageId ?? state.pages[0]?.id;
  return pageId !== undefined ? children.get(pageId) ?? [] : [];
}

// The tint with which a node is actually filled, DEFAULT INCLUDED: a
// node without tints is light gray, and that gray is a renderer decision
// (like the text defaults in renderer/text.ts) that does not live in the model.
// Exported because it serves anyone who must reproduce the same fill
// elsewhere -- the SVG export writes `fill` in separate attributes and not in a
// CSS string, but the default must stay the SAME.
export function resolvedFill(n: NodeLite): FillLite {
  return n.fills[0] ?? { r: 0.8, g: 0.8, b: 0.8, a: 1 };
}

// Exported because a node's color is also needed OUTSIDE the canvas: the
// editing textarea (ui/TextEditorOverlay.tsx) must write with the same
// color with which the canvas will draw that text. A second
// RGBA-float -> CSS conversion elsewhere would be the usual pair destined to diverge.
export function cssColor(n: NodeLite): string {
  // resolvedFill (track 3, gray default) + cssRgba (track 2, float->CSS):
  // the default lives in one place, the conversion in another.
  const f = resolvedFill(n);
  // A fill object is immutable and shared between frames: its CSS string is built once. (Thousands of
  // small nodes per frame made this conversion a visible share of the draw.)
  let s = cssCache.get(f);
  if (s === undefined) cssCache.set(f, (s = cssRgba(f)));
  return s;
}

const cssCache = new WeakMap<object, string>();

// RGBA float 0..1 -> CSS string. A single function for fills and strokes:
// they are the same Color in the proto, and two independent conversions would diverge
// at the first different rounding.
export function cssRgba(c: FillLite): string {
  const to255 = (v: number) => Math.round(v * 255);
  return `rgba(${to255(c.r)}, ${to255(c.g)}, ${to255(c.b)}, ${c.a})`;
}

// The canvas style (CSS color or CanvasGradient) of a fill on the box of
// `n`. The gradient's normalized coordinates are denormalized on the UNROTATED box:
// the node's rotation is already in the context, so the gradient rotates
// with the shape. A degenerate gradient (null axis or radius, fewer than two stops)
// falls back to the flat color, which is always valid.
export function paintStyle(ctx: CanvasRenderingContext2D, f: FillLite, n: NodeLite): string | CanvasGradient | CanvasPattern {
  if (f.mesh) return meshPattern(ctx, f, n);
  if (f.image) return imagePattern(ctx, f, n);
  const g = f.gradient;
  if (!g || g.stops.length < 2) return cssRgba(f);
  const x1 = n.x + g.x1 * n.width, y1 = n.y + g.y1 * n.height;
  const x2 = n.x + g.x2 * n.width, y2 = n.y + g.y2 * n.height;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (!(len > 0)) return cssRgba(f);
  if (g.kind === "diamond") return diamondPattern(ctx, f, n);
  let grad: CanvasGradient;
  if (g.kind === "angular") {
    // No conic gradient in this environment (an old browser, a test canvas): the flat color.
    if (typeof ctx.createConicGradient !== "function") return cssRgba(f);
    grad = ctx.createConicGradient(angularStart(g, n.width, n.height), x1, y1);
  } else {
    grad = g.kind === "linear" ? ctx.createLinearGradient(x1, y1, x2, y2) : ctx.createRadialGradient(x1, y1, 0, x1, y1, len);
  }
  for (const st of g.stops) grad.addColorStop(Math.min(1, Math.max(0, st.position)), cssRgba(st.color));
  return grad;
}

// A DIAMOND gradient has no native canvas form: it is rasterized (renderer/gradientBitmap.ts) over the box
// and drawn as a pattern, like a mesh. The bitmap depends on the box's size, so it is rebuilt when that changes.
const diamondCanvases = new WeakMap<object, { key: string; canvas: HTMLCanvasElement | null }>();

function diamondPattern(ctx: CanvasRenderingContext2D, f: FillLite, n: NodeLite): string | CanvasPattern {
  const flat = cssRgba(f);
  const g = f.gradient!;
  if (typeof document === "undefined" || typeof ImageData === "undefined" || typeof ctx.createPattern !== "function") return flat;
  const key = `${n.width}x${n.height}`;
  let entry = diamondCanvases.get(g);
  if (!entry || entry.key !== key) {
    const c = document.createElement("canvas");
    const total = GRADIENT_BITMAP_SIZE + 2;
    c.width = c.height = total;
    const gc = c.getContext("2d");
    if (gc) gc.putImageData(new ImageData(gradientBitmap(g, n.width, n.height, GRADIENT_BITMAP_SIZE, 1) as unknown as Uint8ClampedArray<ArrayBuffer>, total, total), 0, 0);
    entry = { key, canvas: gc ? c : null };
    diamondCanvases.set(g, entry);
  }
  if (!entry.canvas) return flat;
  const pattern = ctx.createPattern(entry.canvas, "no-repeat");
  if (!pattern || typeof pattern.setTransform !== "function" || typeof DOMMatrix === "undefined") return pattern ?? flat;
  const sx = n.width / GRADIENT_BITMAP_SIZE, sy = n.height / GRADIENT_BITMAP_SIZE;
  pattern.setTransform(new DOMMatrix([sx, 0, 0, sy, n.x - sx, n.y - sy]));
  return pattern;
}

// A MESH paint: the grid rasterized once (renderer/mesh.ts) into a small canvas that the pattern stretches
// over the node's box -- the browser's smoothing does the blend. Where no canvas can be made (a test
// environment) it is the average color, which every mesh carries.
const meshCanvases = new WeakMap<object, HTMLCanvasElement | null>();

function meshCanvas(f: FillLite): HTMLCanvasElement | null {
  const mesh = f.mesh!;
  if (meshCanvases.has(mesh)) return meshCanvases.get(mesh) ?? null;
  let out: HTMLCanvasElement | null = null;
  if (typeof document !== "undefined" && typeof ImageData !== "undefined") {
    const c = document.createElement("canvas");
    const total = MESH_BITMAP_SIZE + 2;
    c.width = c.height = total;
    const g = c.getContext("2d");
    if (g) {
      g.putImageData(new ImageData(meshBitmap(mesh, MESH_BITMAP_SIZE, 1) as unknown as Uint8ClampedArray<ArrayBuffer>, total, total), 0, 0);
      out = c;
    }
  }
  meshCanvases.set(mesh, out);
  return out;
}

function meshPattern(ctx: CanvasRenderingContext2D, f: FillLite, n: NodeLite): string | CanvasPattern {
  const flat = cssRgba(f);
  const tex = meshCanvas(f);
  if (!tex || typeof ctx.createPattern !== "function") return flat;
  const pattern = ctx.createPattern(tex, "no-repeat");
  if (!pattern || typeof pattern.setTransform !== "function" || typeof DOMMatrix === "undefined") return pattern ?? flat;
  const sx = n.width / MESH_BITMAP_SIZE, sy = n.height / MESH_BITMAP_SIZE;
  // The texture has a one-pixel border outside the box on every side.
  pattern.setTransform(new DOMMatrix([sx, 0, 0, sy, n.x - sx, n.y - sy]));
  return pattern;
}

// An IMAGE paint. The images come from the same cache image nodes use; drawScene tells this module
// which one and for which document (the paint functions are called from many places and
// drawing is synchronous). Until the file has arrived the paint is the flat base color, so the
// shape is seen; the cache invalidates the view when the image lands.
let paintImages: ImageSource | null = null;
let paintDocId = "";

// FILL covers the node's box (centered, the overflow is cropped by the shape itself), FIT shows the
// whole image inside it (once, no repeat), TILE repeats it at its natural size from the box's corner.
function imagePattern(ctx: CanvasRenderingContext2D, f: FillLite, n: NodeLite): string | CanvasPattern {
  const flat = cssRgba(f);
  const entry = paintImages?.get(paintDocId, f.image!.assetHash);
  const img = entry?.status === "ready" ? entry.image : null;
  if (!img || !(img.width > 0) || !(img.height > 0) || typeof ctx.createPattern !== "function") return flat;
  const pattern = ctx.createPattern(img, f.image!.mode === "tile" ? "repeat" : "no-repeat");
  if (!pattern || typeof pattern.setTransform !== "function" || typeof DOMMatrix === "undefined") return pattern ?? flat;
  const scale =
    f.image!.mode === "tile" ? 1
    : f.image!.mode === "fit" ? Math.min(n.width / img.width, n.height / img.height)
    : Math.max(n.width / img.width, n.height / img.height);
  const w = img.width * scale, h = img.height * scale;
  const ox = f.image!.mode === "tile" ? n.x : n.x + (n.width - w) / 2;
  const oy = f.image!.mode === "tile" ? n.y : n.y + (n.height - h) / 2;
  pattern.setTransform(new DOMMatrix([scale, 0, 0, scale, ox, oy]));
  return pattern;
}

// --- THE EFFECTS ---------------------------------------------------------------
//
// Canvas 2D has ONE shadow state and ONE filter, so the renderer
// draws the FIRST shadow and the FIRST blur of a node (the model keeps
// the whole list). Offset and blur are in WORLD coordinates, but shadow* and
// filter do NOT go through the context's transform: they must be scaled by hand
// by zoom * dpr, otherwise the shadow would stay a fixed size while the
// node scales up.
type DropShadowLite = Extract<EffectLite, { kind: "dropShadow" }>;
type LayerBlurLite = Extract<EffectLite, { kind: "layerBlur" }>;

export function firstShadow(n: NodeLite): DropShadowLite | undefined {
  return n.effects?.find((e): e is DropShadowLite => e.kind === "dropShadow");
}
export function firstBlur(n: NodeLite): LayerBlurLite | undefined {
  return n.effects?.find((e): e is LayerBlurLite => e.kind === "layerBlur" && e.radius > 0);
}

// Backing-store pixels per world unit: zoom * dpr, read from the
// transform that drawScene has already put on the context (rotation does not
// change it). Reading it from there and not from window.devicePixelRatio is what makes
// the PNG export right too, which draws with dpr 1 on an offscreen canvas.
// A context without getTransform (the test doubles) falls back to the zoom.
function deviceScale(ctx: CanvasRenderingContext2D, cam: Camera): number {
  const m = typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
  return m ? Math.hypot(m.a, m.b) : cam.zoom;
}

// Where a shadow falls, in device px. The canvas does not turn it with the rest, and the page (ck/ckRenderer.ts), the SVG, the
// PDF and the exported code do: the PNG of a turned card had its shadow on another side. `turn` is what `ctx` has not turned yet.
function shadowShift(ctx: CanvasRenderingContext2D, sh: { offsetX: number; offsetY: number }, scale: number, turn = 0): { x: number; y: number } {
  const m = typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
  const a = (m ? Math.atan2(m.b, m.a) : 0) + turn * DEG_TO_RAD;
  if (a === 0) return { x: sh.offsetX * scale, y: sh.offsetY * scale };
  const cos = Math.cos(a) * scale, sin = Math.sin(a) * scale;
  return { x: sh.offsetX * cos - sh.offsetY * sin, y: sh.offsetX * sin + sh.offsetY * cos };
}

// Sets shadow and blur on the context for drawing the node. Returns true
// if it did a save(): the caller must do the matching restore. No
// effect = no save, no cost.
function applyEffects(ctx: CanvasRenderingContext2D, n: NodeLite, scale: number): boolean {
  const shadow = firstShadow(n);
  const blur = firstBlur(n);
  if (!shadow && !blur) return false;
  ctx.save();
  if (shadow) {
    ctx.shadowColor = cssRgba(shadow.color);
    const at = shadowShift(ctx, shadow, scale);
    ctx.shadowOffsetX = at.x;
    ctx.shadowOffsetY = at.y;
    ctx.shadowBlur = Math.max(0, shadow.blur) * scale;
  }
  // `radius` is the standard deviation of the gaussian, as in CSS blur().
  if (blur) ctx.filter = `blur(${blur.radius * scale}px)`;
  return true;
}

// --- BLEND MODE, SEVERAL SHADOWS, INNER SHADOW, BACKGROUND BLUR -------------------
//
// The blend mode is the context's globalCompositeOperation: the CSS names are the
// model's names. It applies to what THE NODE draws against what is already on
// the canvas (children are not isolated into a group of their own).
//
// The shadow state is single, so the shadows after the first are drawn BEFORE the
// node with the usual trick: the shape is drawn far off the canvas
// (SHADOW_PARK device px to the left) and the shadow offset brings the shadow
// back, so only the shadow shows. Inner shadows and background blur need the
// node's outline, so they apply to rect, ellipse and frame only.
const SHADOW_PARK = 100000;

type InnerShadowLite = Extract<EffectLite, { kind: "innerShadow" }>;
type BackgroundBlurLite = Extract<EffectLite, { kind: "backgroundBlur" }>;

function extraShadows(n: NodeLite): DropShadowLite[] {
  return (n.effects?.filter((e): e is DropShadowLite => e.kind === "dropShadow") ?? []).slice(1);
}
function innerShadows(n: NodeLite): InnerShadowLite[] {
  return n.effects?.filter((e): e is InnerShadowLite => e.kind === "innerShadow") ?? [];
}
function backdropBlur(n: NodeLite): BackgroundBlurLite | undefined {
  return n.effects?.find((e): e is BackgroundBlurLite => e.kind === "backgroundBlur" && e.radius > 0);
}
const hasOutline = (n: NodeLite) => n.kind === "rect" || n.kind === "ellipse" || n.kind === "frame" || n.kind === "polygon" || n.kind === "star";

// Blurs what is already drawn behind the node, inside its outline.
function drawBackdropBlur(ctx: CanvasRenderingContext2D, path: Path2D, radius: number, scale: number): void {
  ctx.save();
  ctx.clip(path);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = `blur(${radius * scale}px)`;
  ctx.drawImage(ctx.canvas, 0, 0);
  ctx.restore();
}

function clipPolygon(ctx: CanvasRenderingContext2D, pts: readonly (readonly [number, number])[]): void {
  const path = new Path2D();
  pts.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
  path.closePath();
  ctx.clip(path);
}

// NOISE AND TEXTURE: a repeating tile of grain (effectsFx.ts, seeded, so every renderer draws
// the same grain) used as a pattern in WORLD space, anchored at the node's corner so it moves
// with the node, filled over the node's box and clipped to its outline.
const overlayTiles = new WeakMap<object, CanvasImageSource | null>();

function overlayTileCanvas(e: Extract<EffectLite, { kind: "noise" | "texture" }>): CanvasImageSource | null {
  if (overlayTiles.has(e)) return overlayTiles.get(e) ?? null;
  let tile: CanvasImageSource | null = null;
  try {
    const c: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(FX_TILE, FX_TILE)
      : Object.assign(document.createElement("canvas"), { width: FX_TILE, height: FX_TILE });
    const c2 = c.getContext("2d") as CanvasRenderingContext2D | null;
    if (c2) {
      c2.putImageData(new ImageData(overlayTile(e) as Uint8ClampedArray<ArrayBuffer>, FX_TILE, FX_TILE), 0, 0);
      tile = c;
    }
  } catch {
    tile = null; // no canvas here (a test double): the overlay is skipped
  }
  overlayTiles.set(e, tile);
  return tile;
}

function drawOverlays(ctx: CanvasRenderingContext2D, n: NodeLite, outline: Path2D | null): void {
  for (const e of overlayEffects(n)) {
    const tile = overlayTileCanvas(e);
    if (!tile) continue;
    let pattern: CanvasPattern | null = null;
    try {
      pattern = ctx.createPattern(tile, "repeat");
      const u = tileUnit(e);
      pattern?.setTransform(new DOMMatrix([u, 0, 0, u, n.x, n.y]));
    } catch {
      pattern = null;
    }
    if (!pattern) continue;
    ctx.save();
    if (outline) ctx.clip(outline);
    ctx.globalAlpha = n.opacity;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = pattern;
    ctx.fillRect(n.x, n.y, n.width, n.height);
    ctx.restore();
  }
}

// Draws `body` once per extra drop shadow, parked off canvas (see above).
function drawExtraShadows(ctx: CanvasRenderingContext2D, n: NodeLite, scale: number, body: () => void): void {
  parkShadows(ctx, extraShadows(n), scale, body);
}

function parkShadows(ctx: CanvasRenderingContext2D, shadows: readonly DropShadowLite[], scale: number, body: () => void): void {
  // The last shadow is the lowest, as in a design editor's list.
  for (let i = shadows.length - 1; i >= 0; i--) {
    const sh = shadows[i];
    const m = ctx.getTransform();
    const at = shadowShift(ctx, sh, scale);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, -SHADOW_PARK, 0);
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.shadowColor = cssRgba(sh.color);
    ctx.shadowOffsetX = at.x + SHADOW_PARK;
    ctx.shadowOffsetY = at.y;
    ctx.shadowBlur = Math.max(0, sh.blur) * scale;
    body();
    ctx.restore();
  }
}

// The shadow of everything outside the outline, cast inward and clipped to it.
function drawInnerShadows(ctx: CanvasRenderingContext2D, n: NodeLite, path: Path2D, scale: number): void {
  for (const sh of innerShadows(n)) {
    const margin = Math.max(Math.abs(sh.offsetX), Math.abs(sh.offsetY)) + Math.max(0, sh.blur) * 2 + 8;
    const ring = new Path2D();
    ring.rect(n.x - margin, n.y - margin, n.width + margin * 2, n.height + margin * 2);
    ring.addPath(path);
    ctx.save();
    ctx.clip(path);
    ctx.shadowColor = cssRgba(sh.color);
    const at = shadowShift(ctx, sh, scale);
    ctx.shadowOffsetX = at.x;
    ctx.shadowOffsetY = at.y;
    ctx.shadowBlur = Math.max(0, sh.blur) * scale;
    ctx.fillStyle = "#000";
    ctx.fill(ring, "evenodd");
    ctx.restore();
  }
}

// The camera always stays in CSS pixels: devicePixelRatio must never
// enter the model or the tools, only here in the actual drawing on the canvas.
function devicePixelRatio(): number {
  return typeof window !== "undefined" && window.devicePixelRatio ? window.devicePixelRatio : 1;
}

// Aligns the canvas backing-store resolution to its CSS size
// * devicePixelRatio, to avoid blur on HiDPI screens. Returns true if the
// size changed (useful to avoid superfluous resize/clear on every frame).
export function resizeCanvasToDisplaySize(canvas: HTMLCanvasElement): boolean {
  const dpr = devicePixelRatio();
  const width = Math.round(canvas.clientWidth * dpr);
  const height = Math.round(canvas.clientHeight * dpr);
  if (canvas.width === width && canvas.height === height) return false;
  canvas.width = width;
  canvas.height = height;
  return true;
}

// Draw options. `dpr` exists for a single reason: an OFFSCREEN canvas
// has no device. When drawing for export (export/png.ts) the
// scale is chosen by the user (1x/2x/3x) and the machine's devicePixelRatio must
// not enter into it -- the same document exported at 2x must give the same
// image on a HiDPI laptop and on an external monitor.
export interface DrawOptions {
  dpr?: number;
  // Where already-decoded images come from. The default is the shared
  // cache (renderer/imageCache.ts); it is injected in tests, where no
  // real loading exists.
  images?: ImageSource;
  // The page to draw (store view state). Absent/null falls back to the
  // first page -- see rootsOf. It lives here along with dpr/images because
  // drawScene has a single options parameter: whoever passes only the page can
  // also pass it as a bare string (see drawScene's signature).
  currentPageId?: string | null;
  // The page that faces the one on screen and where it sits (store/spread.ts): drawn beside it.
  spread?: { pageId: string; dx: number } | null;
}

/** The minimum that drawing asks of the image cache. */
export interface ImageSource {
  get(docId: string, hash: string): CachedImage;
}

// The PLACEHOLDER colors -- an image that is not there (or has not arrived yet).
// A node whose asset is missing must be SEEN: vanishing would mean a hole in the
// document without explanation, and throwing would mean shutting down the render loop
// for the whole scene.
const PLACEHOLDER_FILL = "rgba(0, 0, 0, 0.06)";
const PLACEHOLDER_LINE = "rgba(0, 0, 0, 0.35)";

// The placeholder. Drawn with fillRect/strokeRect/moveTo and NOT with a Path2D:
// so it stays the only branch of drawScene fully verifiable in this suite
// (jsdom has no Path2D), which is exactly the branch for which it matters most to know
// that it does not throw.
//
// `px` is how much ONE screen pixel is worth in world coordinates: the ctx here is already
// transformed by the camera, so a constant lineWidth would vanish at low
// zoom and thicken at high zoom.
function drawImagePlaceholder(
  ctx: CanvasRenderingContext2D,
  n: NodeLite,
  px: number,
  missing: boolean,
): void {
  ctx.fillStyle = PLACEHOLDER_FILL;
  ctx.fillRect(n.x, n.y, n.width, n.height);
  ctx.strokeStyle = PLACEHOLDER_LINE;
  ctx.lineWidth = px;
  // The border is inset by half a pixel to stay INSIDE the box: a strokeRect on the
  // exact edge draws half the stroke outside, and the image would come out larger
  // than its selection handles.
  ctx.strokeRect(n.x + px / 2, n.y + px / 2, n.width - px, n.height - px);
  // The cross distinguishes "the asset is not there" from "it is arriving": without it, the two states
  // would be the same gray rectangle and a lost image would look like
  // loading forever.
  if (!missing) return;
  ctx.beginPath();
  ctx.moveTo(n.x, n.y);
  ctx.lineTo(n.x + n.width, n.y + n.height);
  ctx.moveTo(n.x + n.width, n.y);
  ctx.lineTo(n.x, n.y + n.height);
  ctx.stroke();
}

// An image node: the pixels if they exist, the placeholder otherwise.
//
// The image is stretched onto the node's box (`drawImage` with four coordinates), not
// cropped nor letterboxed: the box is born from the file's natural aspect
// (tools/imageDrop.ts) and from there on resizing it is a user choice,
// who must see the effect they ask for. The "fill/fit" modes are a
// separate function, not a default to guess.
function drawImageNode(
  ctx: CanvasRenderingContext2D,
  state: SceneState,
  n: NodeLite,
  px: number,
  images: ImageSource,
): void {
  const entry = images.get(state.id, n.image?.assetHash ?? "");
  if (entry.status === "ready" && entry.image) {
    ctx.drawImage(entry.image, n.x, n.y, n.width, n.height);
    return;
  }
  drawImagePlaceholder(ctx, n, px, entry.status === "missing");
}

// The fourth argument is POLYMORPHIC: a DrawOptions (export/png.ts, the image
// tests) OR directly the current page id (ui/App.tsx, the nesting
// tests). They are the same information as two different conveniences --
// whoever only needs to choose the page does not want to build an object -- and drawScene
// normalizes them right away. null/absent = store default (first page, shared
// cache, device dpr).
export function drawScene(
  ctx: CanvasRenderingContext2D,
  state: SceneState,
  cam: Camera,
  optsOrPageId?: DrawOptions | string | null,
): void {
  const opts: DrawOptions =
    typeof optsOrPageId === "string" ? { currentPageId: optsOrPageId } : optsOrPageId ?? {};
  const { canvas } = ctx;
  const dpr = opts.dpr ?? devicePixelRatio();
  const images = opts.images ?? imageCache;
  paintImages = images;
  paintDocId = state.id;
  const currentPageId = opts.currentPageId ?? null;
  // One screen pixel in world units, for strokes that must stay the
  // same thickness at every zoom (today: the placeholder's border).
  const px = 1 / (cam.zoom || 1);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(cam.zoom * dpr, 0, 0, cam.zoom * dpr, cam.x * dpr, cam.y * dpr);
  const index = sceneIndexOf(state);
  const children = index.children;
  // The VIEW in the world, to skip what is not seen. Without a valid
  // canvas measurement (test doubles, a canvas not yet sized) nothing is
  // discarded: everything is drawn, as before.
  const cssW = canvas.width / dpr;
  const cssH = canvas.height / dpr;
  const cull: Cull | null =
    cssW > 0 && cssH > 0 && cam.zoom > 0
      ? {
          extent: index.extent,
          // Widened by 2 screen px: a zero-area path (the pen
          // tool's point, a horizontal segment) has an extent of size zero and the
          // rectangle comparison is strict; the same margin covers
          // antialiasing and strokes of constant on-screen thickness.
          view: inflateBounds(
            { x: -cam.x / cam.zoom, y: -cam.y / cam.zoom, width: cssW / cam.zoom, height: cssH / cam.zoom },
            2 * px,
          ),
          px,
          anim: state.anim,
        }
      : null;
  drawSiblings(ctx, state, children, rootsOf(state, children, currentPageId), cam, px, images, new Set(), null, new Set(), cull);
  // The facing page of a spread (store/spread.ts), drawn beside the page on screen: the same walk from its
  // roots, under a shift. The view moves the other way, so culling still compares like with like.
  if (opts.spread) {
    const { pageId, dx } = opts.spread;
    ctx.save();
    ctx.translate(dx, 0);
    drawSiblings(ctx, state, children, rootsOf(state, children, pageId), cam, px, images, new Set(), null, new Set(),
      cull ? { ...cull, view: { ...cull.view, x: cull.view.x - dx } } : null);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// What drawSiblings needs to discard subtrees that do not appear:
// the WORLD extent of every node (renderer/sceneIndex.ts), the view in the world and
// the size of a screen pixel in world units.
interface Cull {
  extent: { get(id: string): Bounds | undefined };
  view: Bounds;
  px: number;
  // Only in scenes derived from playback: see AnimInfo.
  anim?: AnimInfo;
}

// Below this size (screen px) an entire subtree paints nothing
// visible: it is skipped. Below LOD_FLAT_PX a SINGLE node is no longer worth its
// full drawing (path, stroke, gradient, text): it becomes a flat
// rectangle of its color, which at that size is indistinguishable.
export const SKIP_SUBTREE_PX = 0.3;
export const LOD_FLAT_PX = 4;
// Below this size on screen a plain box takes the fast path (a bigger one is few enough to afford the general one).
export const FAST_BOX_PX = 32;
// A clipping frame smaller than this (screen px) does not clip: what
// overflows by a few pixels is indistinguishable, and creating a Path2D + clip for every
// frame costs more than the rest of the frame.
export const CLIP_MIN_PX = 12;

// The map of overrides that descends together with an instance's subtree
// (masterNodeId -> override), or `null` outside any instance (the page, the
// content of a normal group or frame). See store/instances.ts.
type OverrideMap = ReadonlyMap<string, InstanceOverrideLite> | null;

// The master's node WITH its override applied, if there is one: the override's
// `fills` in place of its own if present, and -- for a text -- the override's `text`
// in place of its content if present; the numbers a component property writes
// (opacity, a rectangle's corner radius, a text's font size). Returns the node UNTOUCHED
// when there is no override (no needless copy). It never touches the geometry
// (x/y/width/height/rotation): an override changes only what the node paints,
// not where it sits -- the same choice as the bounds in store/groups.ts.
export function withOverride(n: NodeLite, ov: InstanceOverrideLite | undefined): NodeLite {
  if (!ov) return n;
  let eff = n;
  if (ov.fills !== undefined) eff = { ...eff, fills: ov.fills };
  if (ov.text !== undefined && eff.text) eff = { ...eff, text: { ...eff.text, content: ov.text } };
  if (ov.opacity !== undefined) eff = { ...eff, opacity: ov.opacity };
  if (ov.cornerRadius !== undefined && eff.kind === "rect") eff = { ...eff, cornerRadius: ov.cornerRadius };
  if (ov.fontSize !== undefined && eff.text) eff = { ...eff, text: { ...eff.text, style: { ...eff.text.style, fontSize: ov.fontSize } } };
  return eff;
}

// Draws a list of siblings (already sorted) in the ctx's CURRENT space,
// descending into each.
//
// Recursion and not an explicit stack like tree.ts::subtreeOf: here the descent is
// COUPLED to the ctx's save/restore, and an explicit stack would have to rebuild by
// hand precisely that coupling. `seen` still bounds the depth
// by the NUMBER of nodes -- a cycle in a malformed document cannot make it descend
// forever.
function drawSiblings(
  ctx: CanvasRenderingContext2D,
  state: SceneState,
  children: ChildIndex,
  siblings: NodeLite[],
  cam: Camera,
  px: number,
  images: ImageSource,
  seen: Set<string>,
  overrides: OverrideMap,
  visited: ReadonlySet<string>,
  cull: Cull | null,
): void {
  // A MASK clips the siblings drawn after it: each one opens a save() that is closed
  // when the siblings are done (the clip lives in the context's state).
  let masks = 0;
  for (const n of siblings) {
    // `hidden`: a boolean component property turned this master node off for this instance.
    if (!n.visible || seen.has(n.id) || overrides?.get(n.id)?.hidden) continue;
    if (n.isMask && isMaskShape(n)) {
      seen.add(n.id);
      ctx.save();
      masks++;
      clipByMask(ctx, n);
      continue;
    }
    // Out of view, or too small to be seen: skip the WHOLE subtree.
    // `cull` is null inside an instance -- the master's nodes have their extent
    // at their place of origin, not where the instance draws them.
    // A node with animated scale (and its ancestors, whose extent is the union
    // of the children) has in the index an extent that does NOT know the scale: it might
    // declare it out of view while it is coming in. For them no culling -- they
    // are always drawn; it costs one extra node, while skipping it would be a
    // "vanishes mid-animation".
    const anim = cull?.anim;
    if (cull && !(anim && (anim.scaled.has(n.id) || anim.ancestors.has(n.id)))) {
      const e = cull.extent.get(n.id);
      if (!e || !boundsIntersect(e, cull.view)) continue;
      // A vector is not discarded by size: it has a constant on-screen-thickness stroke
      // and may have a null box (a point), but it is seen anyway.
      if (n.kind !== "vector" && e.width / cull.px < SKIP_SUBTREE_PX && e.height / cull.px < SKIP_SUBTREE_PX) continue;
    }
    seen.add(n.id);
    drawNode(ctx, state, n, cam, px, images, overrides);
    // An INSTANCE has no children in `children` (its subtree is virtual):
    // it draws the master under the descent transform, with its OWN
    // overrides, and without descending further here. drawNode has already skipped its box.
    if (n.kind === "instance") {
      drawInstance(ctx, state, children, n, cam, px, images, visited, overrides);
      continue;
    }
    const kids = children.get(n.id);
    if (!kids || kids.length === 0) continue;
    // The container enters the transform ONLY for its children: its own
    // coordinates (and its rotation) have already been used above,
    // in its parent's space. save/restore instead of applying the inverse by
    // hand: the ctx already knows how to undo exactly what was composed onto it.
    // localTransformOf NOW also includes the node's rotation (transform.ts),
    // so the children of a rotated container rotate with it.
    ctx.save();
    const t = localTransformOf(n);
    ctx.transform(t.a, t.b, t.c, t.d, t.e, t.f);
    // A FRAME with clipsContent clips the children to its OWN box. The clip sits
    // here, INSIDE the save/restore and AFTER the transform: it is therefore in the
    // children's local space, where the frame's box is (0,0,width,height) --
    // the frame's origin is the children's origin. It is the SAME clipping that pickIn
    // applies to the point and collectIn to the band (via intersectBounds): see-vs-
    // select, what the clip hides from drawing is not clicked and the marquee
    // does not take it. A frame without clipsContent lets the children overflow.
    if (n.kind === "frame" && n.clipsContent && Math.max(n.width, n.height) / px >= CLIP_MIN_PX) {
      const clip = new Path2D();
      clip.rect(0, 0, n.width, n.height);
      ctx.clip(clip);
    }
    // ...and the subtree of a scaled node moves with it: the descendants'
    // extents are in their base place, so inside it nothing is discarded.
    drawSiblings(ctx, state, children, kids, cam, px, images, seen, overrides, visited, anim?.scaled.has(n.id) ? null : cull);
    ctx.restore();
  }
  while (masks-- > 0) ctx.restore();
}

// Only shapes with an outline can mask (the same set as the boolean operations).
export function isMaskShape(n: NodeLite): boolean {
  return n.kind === "rect" || n.kind === "ellipse" || n.kind === "frame" || n.kind === "vector" || n.kind === "polygon" || n.kind === "star";
}

// Clips the context by the mask node's outline, in the PARENT's space (where the
// node's own x/y live), turned by the node's own rotation around its box center.
// The transform is put back afterwards: the clip stays, the matrix does not.
function clipByMask(ctx: CanvasRenderingContext2D, n: NodeLite): void {
  const path = n.kind === "vector" ? vectorPaths(n).fill : nodePath(n);
  if (!path) return;
  const rotated = n.rotation % 360 !== 0;
  const m = rotated && typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
  if (rotated) {
    const c = nodeCenter(n);
    ctx.translate(c.x, c.y);
    ctx.rotate(n.rotation * DEG_TO_RAD);
    ctx.translate(-c.x, -c.y);
  }
  ctx.clip(path, n.kind === "vector" ? (vectorStyleOf(n).fillRule ?? VECTOR_FILL_RULE) : "nonzero");
  if (m) ctx.setTransform(m);
}

// The VIRTUAL subtree of an instance. As for a normal container the
// content enters the transform inside a save/restore, but the matrix is
// the DESCENT one (instanceDescentLocal: the instance's position plus the
// offset that brings the master's origin to the instance's origin), and the
// "siblings" are only the master's root -- from there drawSiblings' recursion
// descends the rest as for any tree.
//
// `visited` are the componentIds already being rendered on this branch: if the
// instance's component is already inside, we stop (a component whose master
// contains an instance of itself would recurse forever). A FRESH `seen` for the
// master, not the page's: the same component rendered by two
// instances must be drawn twice, and with the shared `seen` the second would
// skip it as "already seen".
function drawInstance(
  ctx: CanvasRenderingContext2D,
  state: SceneState,
  children: ChildIndex,
  n: NodeLite,
  cam: Camera,
  px: number,
  images: ImageSource,
  visited: ReadonlySet<string>,
  outer: OverrideMap = null,
): void {
  if (!n.instance) return;
  // A swap property of the instance this one sits in may have pointed it at another component.
  const resolved = resolveInstance(state, n, outer);
  if (!resolved || visited.has(resolved.componentId)) return;
  const nextVisited = new Set(visited).add(resolved.componentId);
  const overrides = instanceOverrideMap(state, n, outer);
  ctx.save();
  const t = instanceDescentLocal(n, resolved.masterRoot);
  ctx.transform(t.a, t.b, t.c, t.d, t.e, t.f);
  drawSiblings(ctx, state, children, [resolved.masterRoot], cam, px, images, new Set(), overrides, nextVisited, null);
  ctx.restore();
}

// The node and nothing else, in its parent's space (which is the ctx's current one).
// The PER-NODE body of the four tracks: size guard (shapes.ts::
// inkIsBox), rotation of the CONTEXT around the center (track 2), and the if-chain
// text/image/vector/shape with their respective strokes (tracks 2/3/4).
/**
 * A box or ellipse of one flat color (or none), no stroke, effect, blend, rotation or animation: what
 * the fast path can draw without a Path2D. A rectangle's corners count as sharp when they are
 * under ~1.5 screen pixels, which is when nobody can tell. null for anything else.
 */
export function plainShape(n: NodeLite, px: number): "box" | "ellipse" | null {
  if (hasComputedOutline(n)) return null;
  const kind = n.kind === "rect" ? (n.cornerRadius / px < 1.5 ? "box" : null) : n.kind === "frame" ? "box" : n.kind === "ellipse" ? "ellipse" : null;
  if (kind === null) return null;
  if (n.rotation % 360 !== 0 || n.animScale !== undefined || n.animDraw !== undefined || n.blendMode !== undefined) return null;
  if (n.effects !== undefined && n.effects.length > 0) return null;
  for (const s of n.strokes) if (s.weight > 0) return null;
  if (n.fills.length > 1) return null;
  const f = n.fills[0];
  return f === undefined || (!f.gradient && !f.image && !f.mesh) ? kind : null;
}

// Draws `body` on a canvas of its own, over the part of `ctx` the node can reach (and `beyond` device px around it, for what
// is out of sight and still casts a shadow into it), and hands it to `paint`, with the transform of `ctx` at rest.
// False where there is no such canvas (a test double): the caller paints each part by itself instead.
function onLayer(ctx: CanvasRenderingContext2D, n: NodeLite, beyond: number, body: (layer: CanvasRenderingContext2D) => void, paint: (layer: OffscreenCanvas, x: number, y: number) => void): boolean {
  if (typeof OffscreenCanvas === "undefined") return false;
  const m = ctx.getTransform();
  // A text is as large as its lines, which nobody has measured yet, and a scaled one grows: the whole canvas, then.
  const b = n.kind === "text" || n.animScale !== undefined ? null : inflateBounds(boundsOfNode(n), reachOf(n));
  let x0 = -beyond, y0 = -beyond, x1 = ctx.canvas.width + beyond, y1 = ctx.canvas.height + beyond;
  if (b) {
    const c = nodeCenter(n), a = n.rotation * DEG_TO_RAD;
    const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]].map(([x, y]) => {
      const dx = x - c.x, dy = y - c.y;
      const rx = c.x + dx * Math.cos(a) - dy * Math.sin(a), ry = c.y + dx * Math.sin(a) + dy * Math.cos(a);
      return { x: m.a * rx + m.c * ry + m.e, y: m.b * rx + m.d * ry + m.f };
    });
    x0 = Math.max(x0, Math.floor(Math.min(...pts.map((p) => p.x)))); y0 = Math.max(y0, Math.floor(Math.min(...pts.map((p) => p.y))));
    x1 = Math.min(x1, Math.ceil(Math.max(...pts.map((p) => p.x)))); y1 = Math.min(y1, Math.ceil(Math.max(...pts.map((p) => p.y))));
  }
  if (x1 <= x0 || y1 <= y0) return true; // out of the canvas: nothing to see
  const layer = takeLayer(x1 - x0, y1 - y0);
  const lctx = layer.getContext("2d") as unknown as CanvasRenderingContext2D | null;
  if (!lctx) return false;
  lctx.save();
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.clearRect(0, 0, layer.width, layer.height);
  lctx.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
  body(lctx);
  lctx.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (n.blendMode !== undefined) ctx.globalCompositeOperation = n.blendMode as GlobalCompositeOperation;
  paint(layer, x0, y0);
  ctx.restore();
  giveLayer(layer);
  return true;
}

// The layers are used again: a new canvas for each node of each frame took most of the time of drawing it. Their sizes go by
// steps, so nodes of about one size share one; a large one is not kept.
const LAYER_STEP = 64, LAYERS_KEPT = 12, LAYER_KEPT_AREA = 1 << 20;
const freeLayers: OffscreenCanvas[] = [];

function takeLayer(width: number, height: number): OffscreenCanvas {
  const w = Math.ceil(width / LAYER_STEP) * LAYER_STEP, h = Math.ceil(height / LAYER_STEP) * LAYER_STEP;
  const i = freeLayers.findIndex((l) => l.width === w && l.height === h);
  return i >= 0 ? freeLayers.splice(i, 1)[0]! : new OffscreenCanvas(w, h);
}

function giveLayer(layer: OffscreenCanvas): void {
  if (layer.width * layer.height > LAYER_KEPT_AREA) return;
  freeLayers.unshift(layer);
  if (freeLayers.length > LAYERS_KEPT) freeLayers.pop();
}

// The common case of the one above without its cost: an opaque box or ellipse with an opaque border (a card) covers its own
// shadow, so that is the shadow of its outer edge, and the node is drawn on top. False for any other node.
function drawBoxShadows(ctx: CanvasRenderingContext2D, n: NodeLite, scale: number): boolean {
  const opaque = (f: FillLite) => f.a >= 1 && !f.gradient && !f.image && !f.mesh;
  const box = (n.kind === "rect" || n.kind === "frame" || n.kind === "ellipse") && !hasComputedOutline(n);
  if (!box || n.opacity !== 1 || n.blendMode !== undefined || n.animScale !== undefined || firstBlur(n) || !n.fills.every(opaque)) return false;
  if (!n.strokes.every((s) => opaque(s.color) && !s.sides) || n.animDraw !== undefined) return false;
  const o = borderReach(n), c = nodeCenter(n);
  const x = n.x - o, y = n.y - o, w = n.width + 2 * o, h = n.height + 2 * o;
  const edge = new Path2D();
  if (n.kind === "ellipse") edge.ellipse(c.x, c.y, w / 2, h / 2, 0, 0, Math.PI * 2);
  else {
    const r = n.kind === "rect" ? Math.min(n.cornerRadius, n.width / 2, n.height / 2) : 0;
    if (r > 0) edge.roundRect(x, y, w, h, r + o);
    else edge.rect(x, y, w, h);
  }
  ctx.save();
  if (n.rotation !== 0) {
    ctx.translate(c.x, c.y);
    ctx.rotate(n.rotation * DEG_TO_RAD);
    ctx.translate(-c.x, -c.y);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#000";
  const all = [firstShadow(n)!, ...extraShadows(n)];
  parkShadows(ctx, all, scale, () => ctx.fill(edge));
  ctx.restore();
  return true;
}

// The node opaque on a layer, and the layer at the node's opacity.
function drawFaded(ctx: CanvasRenderingContext2D, n: NodeLite, body: (layer: CanvasRenderingContext2D) => void): boolean {
  return onLayer(ctx, n, 0, body, (layer, x, y) => {
    ctx.globalAlpha = n.opacity;
    ctx.drawImage(layer, x, y);
  });
}

// The node without its shadows and its blur on a layer, and the shadows and the blur of the layer: of the border too, as the GPU renderer and the SVG
// give them. The last one is the lowest; those under the first are parked off canvas (see drawExtraShadows).
function drawCasting(ctx: CanvasRenderingContext2D, n: NodeLite, scale: number, body: (layer: CanvasRenderingContext2D) => void): boolean {
  // Worked out here: the layer is painted with the transform at rest.
  const first = firstShadow(n), blur = firstBlur(n);
  const shifts = new Map((first ? [first, ...extraShadows(n)] : []).map((sh) => [sh, shadowShift(ctx, sh, scale, n.rotation)] as const));
  return onLayer(ctx, n, Math.ceil(effectsOutset(n) * scale), body, (layer, x, y) => {
    ctx.globalAlpha = n.opacity;
    if (blur) ctx.filter = `blur(${blur.radius * scale}px)`;
    const cast = (sh: DropShadowLite, park: number) => {
      ctx.shadowColor = cssRgba(sh.color);
      const at = shifts.get(sh)!;
      ctx.shadowOffsetX = at.x + park;
      ctx.shadowOffsetY = at.y;
      ctx.shadowBlur = Math.max(0, sh.blur) * scale;
      ctx.drawImage(layer, x - park, y);
    };
    for (const sh of extraShadows(n).reverse()) cast(sh, SHADOW_PARK);
    if (first) cast(first, 0);
    else ctx.drawImage(layer, x, y);
  });
}

function drawNode(
  ctx: CanvasRenderingContext2D,
  state: SceneState,
  n: NodeLite,
  cam: Camera,
  px: number,
  images: ImageSource,
  overrides: OverrideMap,
): void {
  // A GROUP is not drawn: a container without geometry of its own (its
  // bounds are the union of the children, store/groups.ts) and what is seen are the
  // children. Explicit and not left to the size guard: a group with
  // width/height != 0 -- written by someone who does not know, or by a document from another
  // version -- would appear as a solid rectangle never drawn by the user.
  // An INSTANCE is not drawn here for the same reason: it has no box of its own,
  // its content is the master (drawInstance draws it after this call).
  if (n.kind === "group" || n.kind === "instance") return;
  // The node WITH its override, if it is descending into an instance that
  // overrides it: from here on `eff` is drawn, not `n`. The override touches only
  // fills/text -- the geometry (box, rotation) stays the master's, so
  // the guards and rotation centers below are identical with or without it.
  const eff = withExpandedGlass(withOverride(n, overrides?.get(n.id)));
  // The size guard only applies to shapes whose ink IS the box
  // (rect, ellipse, image, frame): for text and vector a zero side is
  // a legitimate, drawable state. The list of exceptions lives in ONE place
  // only (shapes.ts::inkIsBox), shared with hit-test: a node that is drawn
  // but not clicked -- or the reverse -- is how the two diverge.
  if (inkIsBox(eff) && (eff.width <= 0 || eff.height <= 0)) return;
  // LEVEL OF DETAIL: at a few pixels a node has no more shape, stroke or
  // text to distinguish. A flat rectangle of its color costs a fraction
  // of the full drawing, and it is what allows framing a whole
  // document without paying for every node as if at full size. The
  // vector stays out (a one-anchor path has zero size and is seen
  // anyway), and text counts in font size, not in box.
  const flatSize = eff.kind === "text" ? (eff.text?.style.fontSize || 16) : Math.max(eff.width, eff.height);
  if (eff.kind !== "vector" && flatSize / px < LOD_FLAT_PX) {
    if (eff.kind === "frame" && eff.fills.length === 0) return;
    ctx.globalAlpha = eff.kind === "text" ? eff.opacity * 0.5 : eff.opacity;
    ctx.fillStyle = cssColor(eff);
    ctx.fillRect(eff.x, eff.y, eff.width, eff.height);
    return;
  }
  // THE FAST PATH. Most of what fills a big page is a plain box: a sharp rectangle or a frame with one
  // flat color, no stroke, no effect, no rotation. For those a single fillRect does what the general
  // path does with a Path2D, a save/restore, effect checks and a paint-style lookup -- on tens of
  // thousands of nodes that difference is the frame.
  const plain = flatSize / px < FAST_BOX_PX ? plainShape(eff, px) : null;
  if (plain !== null) {
    if (eff.kind === "frame" && eff.fills.length === 0) return;
    ctx.globalAlpha = eff.opacity;
    ctx.fillStyle = cssColor(eff);
    if (plain === "box") {
      ctx.fillRect(eff.x, eff.y, eff.width, eff.height);
    } else {
      ctx.beginPath();
      ctx.ellipse(eff.x + eff.width / 2, eff.y + eff.height / 2, eff.width / 2, eff.height / 2, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
    return;
  }
  // The opacity of a node with a border or a shadow is of the two together (renderer/opacityGroup.ts).
  if (fadesAsOne(eff) && drawFaded(ctx, eff, (layer) => drawNode(layer, state, solidOf(eff), cam, px, images, null))) return;
  if (castsAsOne(eff)) {
    const scale = deviceScale(ctx, cam);
    if (typeof ctx.getTransform === "function" && drawBoxShadows(ctx, eff, scale)) return drawNode(ctx, state, unshadowedOf(eff), cam, px, images, null);
    if (drawCasting(ctx, eff, scale, (layer) => drawNode(layer, state, unshadowedOf(eff), cam, px, images, null))) return;
  }
  // ROTATION (track 2): it is the CONTEXT that rotates around the box center
  // (nodeCenter, the same function hit-test uses in the opposite direction), not
  // the geometry -- nodePath and drawText stay axis-aligned. The node is
  // drawn in its own parent's space (the ctx's current one); this
  // rotation is ITS OWN, distinct from the one drawSiblings applies when descending
  // into its children. save/restore ONLY when needed.
  // ANIMATED SCALE (only playback-derived scenes): uniform around the
  // same center as the rotation, so the two compose in the same
  // save/restore. `animPivot` is for groups, which have no box of their own.
  const scaled = eff.animScale !== undefined && eff.animScale !== 1;
  const rotated = eff.rotation % 360 !== 0 || scaled;
  if (rotated) {
    const c = eff.animPivot ?? nodeCenter(eff);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(eff.rotation * DEG_TO_RAD);
    if (scaled) ctx.scale(eff.animScale as number, eff.animScale as number);
    ctx.translate(-c.x, -c.y);
  }
  ctx.globalAlpha = eff.opacity;
  const blended = eff.blendMode !== undefined;
  if (blended) ctx.globalCompositeOperation = eff.blendMode as GlobalCompositeOperation;
  const color = cssColor(eff);
  ctx.fillStyle = paintStyle(ctx, resolvedFill(eff), eff);
  const scale = deviceScale(ctx, cam);
  const outline = hasOutline(eff) ? nodePath(eff) : null;
  const bb = backdropBlur(eff);
  if (bb && outline) drawBackdropBlur(ctx, outline, bb.radius, scale);
  // A progressive backdrop blur: the same blur in bands, each of its own radius.
  const pbb = progressiveBlur(eff, true);
  if (pbb && outline) {
    for (const band of blurBands(eff, pbb, 1 / scale)) {
      ctx.save();
      clipPolygon(ctx, band.polygon);
      drawBackdropBlur(ctx, outline, band.radius, scale);
      ctx.restore();
    }
  }
  let castsShadow = false;
  const body = () => {
    if (eff.kind === "text") {
      drawText(ctx, eff);
      drawStrokes(ctx, eff, null);
    } else if (eff.kind === "image") {
      // An image draws itself on its own box (track 3): no
      // fill underneath, and the stroke is not part of its design.
      drawImageNode(ctx, state, eff, px, images);
    } else if (eff.kind === "vector") {
      // The vector has its double pass (even-odd fill + stroke of
      // every outline): it is NOT the model's box, so it does not go through the
      // rectangle branch below. The vector stroke is drawVector's, not
      // drawStrokes' (which is for a box's perimeter).
      drawVector(ctx, eff, color, cam.zoom, castsShadow);
    } else {
      // rect / ellipse / FRAME. A frame is drawn like a rectangle with its
      // fills (nodePath keeps it sharp-cornered even with a cornerRadius), behind
      // its own content -- drawNode runs BEFORE the descent into the children. A SINGLE
      // Path2D per node: the fill's is also the stroke's.
      const path = outline ?? nodePath(eff);
      // A FRAME without a fill is transparent: it is a container, and the default gray
      // (resolvedFill) is for shapes. Without this exception a frame
      // just wrapped around a selection would hide it under a
      // gray rectangle.
      if (!(eff.kind === "frame" && eff.fills.length === 0)) ctx.fill(path);
      // With a visible fill the shadow has already been given by it: giving it again from the stroke
      // would overlap two shadows on the edge and darken it.
      if (castsShadow && eff.fills.length > 0) ctx.shadowColor = "transparent";
      drawStrokes(ctx, eff, path);
    }
  };
  // Shadows after the first go underneath, parked off canvas (see above).
  castsShadow = true;
  if (extraShadows(eff).length > 0) drawExtraShadows(ctx, eff, scale, body);
  // Effects apply to everything the node draws below: shape, text,
  // image, vector.
  const pb = progressiveBlur(eff, false);
  const drawLayer = () => {
    if (pb) {
      // A progressive layer blur: the node drawn once per band, clipped to it, with the band's radius.
      for (const band of blurBands(eff, pb, 1 / scale)) {
        ctx.save();
        clipPolygon(ctx, band.polygon);
        const bandFx = applyEffects(ctx, withBandBlur(eff, pb, band.radius), scale);
        castsShadow = bandFx;
        body();
        if (bandFx) ctx.restore();
        ctx.restore();
      }
    } else {
      const fx = applyEffects(ctx, eff, scale);
      castsShadow = fx;
      body();
      if (fx) ctx.restore();
    }
  };
  const ft = gradientFeather(eff);
  if (ft) {
    // A gradient feather: everything above, once per strip across the ramp, with the strip's opacity.
    for (const band of featherBands(eff, ft)) {
      ctx.save();
      clipPolygon(ctx, band.polygon);
      ctx.globalAlpha = eff.opacity * band.opacity;
      drawLayer();
      ctx.restore();
    }
  } else drawLayer();
  if (outline && innerShadows(eff).length > 0) drawInnerShadows(ctx, eff, outline, scale);
  if (outline || eff.kind === "image") drawOverlays(ctx, eff, outline);
  if (blended) ctx.globalCompositeOperation = "source-over";
  if (rotated) ctx.restore();
}

// --- THE STROKE ---------------------------------------------------------------
//
// Canvas 2D strokes ONLY centered on the path: `lineWidth` is split half
// inside and half outside, and there is no alignment property. The other
// two recipes are obtained by doubling the width -- so the half that
// survives is EXACTLY the requested weight -- and clipping the extra side:
//
//   INSIDE   clip(path)                  -> the inner half remains
//   OUTSIDE  clip(complement, evenodd)  -> the outer half remains
//
// It is the standard technique, and it is exact (not an approximation) for the
// SIMPLE shapes the project draws: rectangle, rounded rectangle, ellipse.
//
// TEXT is a case of its own: a glyph has no Path2D (canvas 2D does not
// expose the text outline), so its stroke is always centered --
// the approximation is declared in renderer/text.ts::strokeText, and
// canvas/geometry.ts::strokeOutsetOfNode counts the overhang with the same
// rule, so measure and drawing stay the same thing.
function drawStrokes(ctx: CanvasRenderingContext2D, n: NodeLite, path: Path2D | null): void {
  // animated `draw` (< 1) on a box: the stroke is drawn for the given fraction of the
  // perimeter. At 1 it is the whole stroke, without dashing (no observable
  // difference and no cost). Text has no perimeter: it ignores `draw`.
  const dashed = n.animDraw !== undefined && n.animDraw < 1 && path !== null;
  // The stroke STYLE (cap, join, miter limit, dash) from the node's meta; a draw-on animation
  // owns the dash while it runs.
  const vs = n.meta ? vectorStyleOf(n) : null;
  if (vs) {
    ctx.lineCap = vs.cap;
    ctx.lineJoin = vs.join;
    ctx.miterLimit = vs.miter;
    if (!dashed) {
      ctx.setLineDash(vs.dash);
      ctx.lineDashOffset = vs.dashOffset;
    }
  }
  if (dashed) ctx.setLineDash(drawDash(perimeterOf(n), n.animDraw as number));
  for (const s of n.strokes) {
    // A non-positive weight is NOT a very thin stroke: it is not a stroke. Canvas
    // with lineWidth 0 draws nothing, and the bounds count no
    // overhang (canvas/geometry.ts::strokeOutset) -- the two things must
    // skip the same stroke.
    if (!(s.weight > 0)) continue;
    ctx.strokeStyle = paintStyle(ctx, s.color, n);
    if (path === null) {
      ctx.lineWidth = s.weight;
      strokeText(ctx, n);
      continue;
    }
    strokeShape(ctx, n, path, s);
  }
  if (dashed || vs) ctx.setLineDash([]);
  if (vs) plainPen(ctx);
}

function strokeShape(ctx: CanvasRenderingContext2D, n: NodeLite, path: Path2D, s: StrokeLite): void {
  if (s.sides && (n.kind === "rect" || n.kind === "frame")) {
    strokeSides(ctx, n, path, s);
    return;
  }
  if (s.align === "center") {
    ctx.lineWidth = s.weight;
    ctx.stroke(path);
    return;
  }
  ctx.save();
  if (s.align === "inside") ctx.clip(path);
  else ctx.clip(outsideClip(n, path, s.weight), "evenodd");
  ctx.lineWidth = s.weight * 2;
  ctx.stroke(path);
  ctx.restore();
}

// PER-SIDE weights (a rectangle or frame whose border is thicker at the bottom, say): the stroke is a band
// between two rectangles, filled with the stroke's paint. INSIDE and OUTSIDE are clipped by the outline like
// the uniform stroke, so a rounded corner still follows the shape.
function strokeSides(ctx: CanvasRenderingContext2D, n: NodeLite, path: Path2D, s: StrokeLite): void {
  const band = new Path2D();
  const { outer, inner } = sideBandRects(n, s);
  band.rect(outer.x, outer.y, outer.width, outer.height);
  band.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.save();
  if (s.align === "inside") ctx.clip(path);
  else if (s.align === "outside") ctx.clip(outsideClip(n, path, Math.max(s.sides!.top, s.sides!.right, s.sides!.bottom, s.sides!.left)), "evenodd");
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fill(band, "evenodd");
  ctx.restore();
}

// The COMPLEMENT of the shape, as a clip region: a rectangle that
// covers the whole outer band PLUS the shape's path, evaluated with evenodd.
// A point inside the shape crosses two edges (even) and therefore stays OUTSIDE
// the region; one in the band crosses only one (odd) and stays
// inside. No path to invert, and the shape is the same as the fill's.
const OUTSIDE_CLIP_MARGIN = 1;

function outsideClip(n: NodeLite, path: Path2D, weight: number): Path2D {
  // As far as a pointed corner can reach, not just the weight: the tips of a star were cut flat.
  const b = inflateBounds(boundsOfNode(n), weight * vectorStyleOf(n).miter + OUTSIDE_CLIP_MARGIN);
  const clip = new Path2D();
  clip.rect(b.x, b.y, b.width, b.height);
  clip.addPath(path);
  return clip;
}

// A vector node in TWO passes: EVERY outline is stroked, and in addition those
// that have area are filled. The stroke is not decoration -- it is what keeps
// an open outline and a closed zero-area outline visible (two
// anchors, or three aligned: two states the pen tool reaches in three clicks,
// and that the fill alone would not paint at all).
//
// The two Path2Ds are separate because an open outline put in the fill's
// would be implicitly closed by the canvas and filled -- and that is why
// vectorPaths returns two of them.
function drawVector(ctx: CanvasRenderingContext2D, n: NodeLite, color: string, zoom: number, castsShadow: boolean): void {
  // animated DRAW-ON (< 1): only the stroke is seen, each outline for the given fraction
  // of its own length; the fill appears when the path is
  // complete (at 1 it falls back to the normal drawing below).
  if (n.animDraw !== undefined && n.animDraw < 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = VECTOR_STROKE_PX / zoom;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const sp of vectorDrawSubpaths(n)) {
      ctx.setLineDash(drawDash(sp.length, n.animDraw));
      ctx.stroke(sp.path);
    }
    ctx.setLineDash([]);
    plainPen(ctx);
    return;
  }
  const { fill, stroke } = vectorPaths(n);
  // The even-odd rule is a CHOICE (motivated on shapes.ts::VECTOR_FILL_RULE)
  // and not the canvas default, so it must be passed to every fill. It is the same
  // one hit-test uses: a hole that is seen but clicked would be the signature of
  // two different rules.
  const vs = vectorStyleOf(n);
  if (fill) ctx.fill(fill, vs.fillRule ?? VECTOR_FILL_RULE);
  // The fill has given the shadow, as for a box: given again by the line around it, it fell on the fill itself.
  // (An open line among closed ones has no fill to give it.)
  if (fill && castsShadow && n.fills.length > 0 && (n.vector?.subpaths ?? []).every((sp) => sp.closed)) ctx.shadowColor = "transparent";
  if (stroke && hasRealStroke(n)) {
    // REAL STROKE (nodes imported from SVG, or with a stroke from the panel): weight
    // in world units, own color/gradient, and caps/joins/dashing from the
    // meta (renderer/vectorStyle.ts). It replaces the 1.5px hairline, which
    // exists only to make a path visible without any other ink.
    ctx.lineCap = vs.cap;
    ctx.lineJoin = vs.join;
    ctx.miterLimit = vs.miter;
    ctx.setLineDash(vs.dash);
    ctx.lineDashOffset = vs.dashOffset;
    for (const s of n.strokes) {
      if (!(s.weight > 0)) continue;
      // A brush or a variable width: an area, filled with the stroke's paint.
      const ink = strokeInk(n, s);
      if (ink) {
        const area = new Path2D();
        traceCommands(area, ink.cmds);
        ctx.fillStyle = paintStyle(ctx, s.color, n);
        ctx.fill(area, ink.rule);
        continue;
      }
      ctx.strokeStyle = paintStyle(ctx, s.color, n);
      ctx.lineWidth = s.weight;
      ctx.stroke(stroke);
    }
    ctx.setLineDash([]);
    if (hasArrowheads(n)) drawArrowheads(ctx, n);
    plainPen(ctx);
  } else if (stroke && vs.hairline) {
    ctx.strokeStyle = color;
    // The ctx is in WORLD transform (drawScene applies zoom * dpr), so
    // a constant on-screen thickness is obtained by dividing by the zoom --
    // dpr takes care of itself, being in the same matrix. Without it, a path's
    // line would thicken along with the drawing and at zoom 64 would be a band.
    ctx.lineWidth = VECTOR_STROKE_PX / zoom;
    // Round joins and caps: they are also what makes an outline of a SINGLE
    // anchor visible, which shapes.ts strokes as a zero-length
    // segment (the pen tool's dot after the first click).
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(stroke);
    plainPen(ctx);
  }
}

// The canvas's own caps and joins, back after a node that set others: the context is shared, and a shape without a
// style of its own does not set them. After a pen line, every rectangle was drawn with its stroke's corners rounded.
function plainPen(ctx: CanvasRenderingContext2D): void {
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.miterLimit = 10;
  ctx.lineDashOffset = 0;
}

// The arrowheads of a vector's strokes (renderer/arrowheads.ts): filled shapes in the stroke's paint, and the
// arrow's open V stroked with it, undashed and with sharp joins.
function drawArrowheads(ctx: CanvasRenderingContext2D, n: NodeLite): void {
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
  for (const s of n.strokes) {
    if (!(s.weight > 0) || (!s.startCap && !s.endCap)) continue;
    const style = paintStyle(ctx, s.color, n);
    ctx.fillStyle = style;
    ctx.strokeStyle = style;
    ctx.lineWidth = s.weight;
    for (const g of strokeHeads(n, s.startCap, s.endCap, s.weight)) {
      if (g.filled.length > 0) {
        const p = new Path2D();
        traceCommands(p, g.filled);
        ctx.fill(p);
      }
      if (g.open.length > 0) {
        const p = new Path2D();
        traceCommands(p, g.open);
        ctx.stroke(p);
      }
    }
  }
}

// hitTest in WORLD coordinates. Returns the topmost node -- the INNERMOST
// where subtrees overlap, because a child is drawn on top of its
// container. Whoever will select the GROUP instead of the child (a click
// selects the group, a double click enters) climbs from here with the tree: it is
// a selection policy, not a hit-test one, and it must not be hidden in here.
//
// It carries BOTH pieces of information from the parallel tracks: `zoom` (track 4)
// goes all the way to hitTestNode because the grab around an OPEN vector
// outline is in SCREEN px (shapes.ts::VECTOR_HIT_PX); `currentPageId` (track 1)
// chooses the page to descend from -- the same scoping as drawScene, so what
// is seen is what is clicked.
export function hitTest(
  state: SceneState,
  wx: number,
  wy: number,
  zoom: number,
  currentPageId?: string | null,
  // The selection: inside a combined shape one has gone into, the pieces it took away can be grabbed too.
  selection: readonly string[] = [],
): string | null {
  const index = sceneIndexOf(state);
  const children = index.children;
  // The WORLD point and the tolerance (the grab around an open path is in
  // screen px, see shapes.ts::VECTOR_HIT_PX): they serve to skip subtrees
  // whose extent cannot contain it.
  const prune: Prune = { extent: index.extent, x: wx, y: wy, pad: HIT_PRUNE_PX / (zoom || 1) };
  return pickIn(state, children, rootsOf(state, children, currentPageId), wx, wy, zoom, new Set(), new Set(), prune, null, enteredBooleans(state, selection));
}

/** The combined shapes one is working inside of: those with something of theirs selected. */
function enteredBooleans(state: SceneState, selection: readonly string[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const id of selection) for (const a of ancestorsOf(state, id)) if (booleanOpOf(a)) out.add(a.id);
  return out;
}

// The SAME walk as drawSiblings, in reverse: siblings from last to
// first (the last is the topmost) and, within each, first the subtree and
// then the node itself.
//
// (px, py) is the point in the LOCAL space of these siblings, that is the one in
// which their coordinates are written: that is where hitTestNode compares them. To
// descend into a container the INVERSE of the transform the renderer applies
// to the ctx is applied to the point -- the same localTransformOf (rotation
// included), read in the other direction.
// Like Cull, for hit-test: the point in the WORLD (pickIn's px/py are in the siblings'
// LOCAL space and change on every descent) and the tolerance in world units.
// `null` inside an instance, for the same reason as drawSiblings.
interface Prune {
  extent: { get(id: string): Bounds | undefined };
  x: number;
  y: number;
  pad: number;
}
// Margin with which a subtree is tried before being discarded (screen px): it covers
// the grab around open paths and what an estimated extent may miss.
const HIT_PRUNE_PX = 12;

function pickIn(
  state: SceneState,
  children: ChildIndex,
  siblings: NodeLite[],
  px: number,
  py: number,
  zoom: number,
  seen: Set<string>,
  visited: ReadonlySet<string>,
  prune: Prune | null,
  // What the instance being hit-tested changes in its master (see store/instances.ts::instanceOverrideMap).
  overrides: OverrideMap = null,
  entered: ReadonlySet<string> | null = null,
): string | null {
  // MASKS clip what is above them in the same list (as drawSiblings does): a node is only
  // hit inside every visible mask below it, and a mask itself is not drawn, so not hit either.
  // The mask's own stroke does not count: it clips by its outline.
  const masks: { at: number; shape: NodeLite }[] = [];
  siblings.forEach((m, at) => {
    if (m.visible && m.isMask && isMaskShape(m)) masks.push({ at, shape: m.strokes.length ? { ...m, strokes: [] } : m });
  });
  for (let i = siblings.length - 1; i >= 0; i--) {
    const n = siblings[i];
    // A master page's copy is drawn but not hit: it belongs to the master, not to this page.
    if (!n.visible || n.fromMaster || n.locked || seen.has(n.id) || overrides?.get(n.id)?.hidden) continue;
    if (n.isMask && isMaskShape(n)) continue;
    if (masks.some((m) => m.at < i && !hitTestNode(m.shape, px, py, zoom))) continue;
    if (prune && n.kind !== "instance") {
      const e = prune.extent.get(n.id);
      if (!e || prune.x < e.x - prune.pad || prune.x > e.x + e.width + prune.pad ||
          prune.y < e.y - prune.pad || prune.y > e.y + e.height + prune.pad) continue;
    }
    seen.add(n.id);
    // An INSTANCE is OPAQUE to selection from outside: we descend into the master (with the
    // point brought into the master's space by the descent inverse) and, if
    // something there is hit, the answer is the INSTANCE -- never a node of the
    // master, which from outside is not selectable on its own. If nothing is
    // hit, `continue`: an instance has no box of its own to hit (like a
    // group), so it does not steal the click from what lies under it.
    if (n.kind === "instance") {
      if (hitInstance(state, children, n, px, py, zoom, visited, overrides)) return n.id;
      continue;
    }
    // Where a shape was taken away there is nothing to click: what lies under it is.
    if (booleanOpOf(n) && !entered?.has(n.id) && !booleanCovers(state, n, px, py)) continue;
    const kids = children.get(n.id);
    if (kids && kids.length > 0) {
      const inner = applyTransform(invertTransform(localTransformOf(n)), px, py);
      // A FRAME with clipsContent hides the children outside its own box: if the
      // point (already in the frame's local space, where the box is
      // (0,0,width,height)) falls outside, those children are clipped away -- they are not
      // drawn there (drawSiblings) and must not be clicked. Same geometry,
      // same result: see-vs-select. The frame itself stays hittable on its
      // box (hitTestNode below). Without a clip the descent is as always.
      const clipsAway =
        n.kind === "frame" && n.clipsContent &&
        !(inner.x >= 0 && inner.x <= n.width && inner.y >= 0 && inner.y <= n.height);
      if (!clipsAway) {
        const hit = pickIn(state, children, kids, inner.x, inner.y, zoom, seen, visited, prune, overrides, entered);
        if (hit) return hit;
      }
    }
    if (hitTestNode(withOverride(n, overrides?.get(n.id)), px, py, zoom)) return n.id;
  }
  return null;
}

/**
 * The text of the component that a WORLD point falls on inside an instance; with a single text in the whole
 * component, that one wherever the point is (a double click beside a button's word means its word). null when it
 * is not clear which.
 */
export function instanceTextAt(state: SceneState, instanceId: string, wx: number, wy: number, zoom: number): string | null {
  const n = state.nodes.at(instanceId);
  const resolved = n ? resolveInstance(state, n) : null;
  if (!n || !resolved) return null;
  const p = applyTransform(invertTransform(worldTransformOf(state, n.parentId)), wx, wy);
  const hit = hitInstance(state, sceneIndexOf(state).children, n, p.x, p.y, zoom, new Set());
  if (hit && state.nodes.at(hit)?.kind === "text") return hit;
  const texts = subtreeOf(state, resolved.masterRoot.id).filter((t) => t.kind === "text");
  return texts.length === 1 ? texts[0].id : null;
}

// The hit-test of an instance's VIRTUAL subtree: brings the point into the master's space
// (inverse of the descent transform) and tries it on the master;
// the id of the master node hit, or null -- pickIn then returns the
// INSTANCE's id, not that one. `visited` and the fresh `seen`
// as in drawInstance: the cycle of a self-referential component stops, and
// the same master hit by two instances does not "self-exclude".
function hitInstance(
  state: SceneState,
  children: ChildIndex,
  n: NodeLite,
  px: number,
  py: number,
  zoom: number,
  visited: ReadonlySet<string>,
  outer: OverrideMap = null,
): string | null {
  if (!n.instance) return null;
  const resolved = resolveInstance(state, n, outer);
  if (!resolved || visited.has(resolved.componentId)) return null;
  const inner = applyTransform(invertTransform(instanceDescentLocal(n, resolved.masterRoot)), px, py);
  const nextVisited = new Set(visited).add(resolved.componentId);
  return pickIn(state, children, [resolved.masterRoot], inner.x, inner.y, zoom, new Set(), nextVisited, null, instanceOverrideMap(state, n, outer));
}

// The nodes whose WORLD box intersects `bounds`, in DRAW order. It is the
// marquee's question ("what is inside this rectangle"), and it lives here with
// drawScene/hitTest because it must answer with the SAME nodes: a marquee
// that selects what the renderer does not draw is the same see-vs-click
// divergence hit-test avoids, only taken from the other side.
// Hence the same descent: we start from the pages' children (whoever is not
// reachable has no place in the world) and an invisible container takes
// its whole subtree away with it.
//
// Unlike pickIn here the transform is accumulated GOING DOWN (local ->
// world) instead of inverted: the marquee rectangle is a single one and sits in the
// world, while the boxes to compare are one per node.
//
// Like hitTest, it NEVER answers with a group (see collectIn): it answers with
// what is seen, and climbing up to groups is the selection policy's job.
export function nodesIntersecting(state: SceneState, bounds: Bounds, currentPageId?: string | null): string[] {
  const index = sceneIndexOf(state);
  const children = index.children;
  const out: string[] = [];
  // The marquee also grabs what is nearby (the band widens on degenerate
  // paths, selectionBoundsOfNode): it is tried with a margin before discarding.
  const probe = inflateBounds(bounds, MARQUEE_PRUNE_PAD);
  collectIn(state, children, rootsOf(state, children, currentPageId), IDENTITY, bounds, out, new Set(), { extent: index.extent, probe });
  return out;
}

// `toWorld` brings to the world the space in which the coordinates of
// THESE siblings are written, that is that of their parent (identity for a page's
// children): the same direction as the warning on worldTransformOf.
//
// The descent is not pruned when a container's box misses the marquee: a
// group does not necessarily contain its own children (its box is its own, not
// the union), so a child inside the marquee would stay out of the
// selection. Only what is not seen is skipped.
const MARQUEE_PRUNE_PAD = 16;

function collectIn(
  state: SceneState,
  children: ChildIndex,
  siblings: NodeLite[],
  toWorld: Transform,
  bounds: Bounds,
  out: string[],
  seen: Set<string>,
  prune: { extent: { get(id: string): Bounds | undefined }; probe: Bounds } | null,
): void {
  for (const n of siblings) {
    if (!n.visible || n.fromMaster || n.locked || seen.has(n.id)) continue;
    // The subtree whose extent does not even touch the widened band has
    // nothing to offer. Not inside an instance (extent in the place of origin) and not
    // for an instance itself, which has its derived bounds below. `probe` is
    // the ORIGINAL band inside a clipping frame? No: a clipping frame's extent
    // is already narrowed to its box, so the comparison stays valid.
    if (prune && n.kind !== "instance") {
      const e = prune.extent.get(n.id);
      if (!e || !boundsIntersect(e, prune.probe)) continue;
    }
    seen.add(n.id);
    // An INSTANCE enters the marquee on its DERIVED bounds (the master's subtree
    // mapped by the descent, store/groups.ts::contentWorldBounds -- the
    // same frame the overlay draws): no descent into the master (its
    // children are not selectable from outside), the instance is added and that is all.
    // A missing master has no bounds and does not enter, as it is not drawn and not
    // hit. The cycle guard is inside contentWorldBounds.
    if (n.kind === "instance") {
      const b = contentWorldBounds(state, n);
      if (b && boundsIntersect(b, bounds)) out.push(n.id);
      continue;
    }
    // Combined shapes: the marquee has to touch what is left of them.
    if (booleanOpOf(n)) {
      const b = booleanBounds(state, n);
      if (!b || !boundsIntersect(mapBounds(toWorld, b), bounds)) continue;
    }
    // The box on which the MARQUEE grabs the node is the VISUAL one, not the raw
    // model box (track 2/4): worldVisualAabbOfNode for shapes whose
    // ink IS the box -- rotation included and stroke overhang included -- and
    // selectionBoundsOfNode for the vector, which widens only the degenerate
    // axis (a horizontal segment, a one-anchor path) so a
    // marquee passing next to it takes it anyway. `hasInk` keeps out a
    // vector with NO anchor: it is not seen and not clicked, so it must not
    // even end up in a marquee. A GROUP NEVER enters on its own account,
    // as it is not drawn (drawNode) and not hit (hitTestNode): selecting
    // it is the job of the POLICY (store/groups.ts), which climbs to groups
    // from the CHILDREN taken below.
    if (n.kind !== "group" && hasInk(n)) {
      const visual = n.kind === "vector" ? selectionBoundsOfNode(n) : worldVisualAabbOfNode(n);
      if (boundsIntersect(mapBounds(toWorld, visual), bounds)) out.push(n.id);
    }
    const kids = children.get(n.id);
    if (!kids || kids.length === 0) continue;
    // The clip of a FRAME with clipsContent uses the MODEL's box (not the
    // visual one): it is the box it clips to, and it narrows the band to its own
    // WORLD box before descending -- the children count only for the part that is SEEN
    // inside the frame, as drawing clips them (drawSiblings) and hit-test
    // hides them (pickIn). intersectBounds returns null when the band does not touch
    // the frame's box at all.
    const frameBox = mapBounds(toWorld, boundsOfNode(n));
    let childBounds: Bounds | null = bounds;
    if (n.kind === "frame" && n.clipsContent) {
      childBounds = intersectBounds(bounds, frameBox);
      if (!childBounds) continue;
    }
    collectIn(state, children, kids, compose(toWorld, localTransformOf(n)), childBounds, out, seen, prune);
  }
}
