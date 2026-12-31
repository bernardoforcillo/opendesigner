import type { MessageKey } from "@/i18n";
import { NodeMap } from "@/store/nodeMap";
import type { NodeLite, SceneState } from "@/store/types";
import { type Bounds, boundsOfNode, inflateBounds, intersectBounds, strokeOutsetOfNode, unionBounds, worldAabbOfNode } from "@/canvas/geometry";
import { applyTransform, compose, IDENTITY, localTransformOf, mapBounds, rotatedAabb, type Transform } from "@/canvas/transform";
import { childIndexOf } from "@/store/tree";
import type { ClipBox } from "@/store/types";
import { strokeHeads } from "@/renderer/arrowheads";
import { isMaskShape, resolvedFill } from "@/renderer/canvasRenderer";
import { effectsOutset } from "@/renderer/sceneIndex";
import { outlineCommands, type PathCmd } from "@/renderer/shapeGeometry";
import { hasInk, isPaintable, VECTOR_STROKE_PX } from "@/renderer/shapes";
import { hasRealStroke, META_CAP, META_JOIN, vectorStyleOf } from "@/renderer/vectorStyle";
import { subpathFills } from "@/store/vectorGeometry";
import { cmdsToSubPaths } from "@/svg/pathData";
import { textPaintBounds, type MeasureText } from "@/renderer/text";

// WHAT IS EXPORTED, AND WHERE IT SITS.
//
// Export happens CLIENT SIDE (see export/png.ts and export/svg.ts): this
// module is the piece common to both formats, that is the answer to two questions that
// do not depend on the format -- which nodes end up in the file, and what is the
// world rectangle the file represents.
//
// No `Camera` parameter, and it is not an oversight: it is this module's
// invariant. The exported region is a function of the NODES, not of where the user had
// scrolled or how much they had zoomed. An export that depended on the camera
// would give different files from the same document.
//
// There is instead a TEXT MEASURE, which is not the same thing: it does not say where
// the user is looking, it says how big a glyph is -- a property of the
// document and of the font, identical at every zoom. Without it, the bounds would be those
// of the model's boxes, and the text that overflows its own box (see
// renderer/text.ts::textPaintBounds) would be cropped out of the file without a
// warning. The measure stays injected, so this module still touches neither
// the DOM nor a canvas.

export type ExportScope = "selection" | "page";

export interface ExportRegion {
  scope: ExportScope;
  // The nodes to draw, in DRAW ORDER (from bottom to top), already
  // filtered the way the renderer filters them.
  nodes: NodeLite[];
  // The WORLD rectangle occupied exactly by those nodes.
  bounds: Bounds;
  // The scene REDUCED to those nodes. It serves export/png.ts, which reuses drawScene
  // (the only renderer that exists) instead of rewriting a second one: passing it
  // the whole scene would also draw the unselected nodes.
  scene: SceneState;
  // The page they hang from: the renderer draws one page, and left to itself the FIRST of the document. Null: an empty sheet.
  pageId: string | null;
}

// The rectangle a node occupies IN THE FILE: everything it paints, or the file crops it. That is the model's box (for
// text the lines the layout produces, which may leave the box in all directions), plus what a stroke, a shadow, a blur
// or an arrowhead put outside it, turned with the node. `boundsOfNode` stays the MODEL's box -- that of the handles,
// the selection rectangle and the properties panel --: here the question is "what would be cropped away".
function exportBounds(n: NodeLite, measure: MeasureText): Bounds {
  const box = n.kind === "text" ? textPaintBounds(measure, n) : boundsOfNode(n);
  // Whole pixels: half of a 1 px stroke would move the whole drawing by half a pixel, and blur it.
  let ink = inflateBounds(box, Math.ceil(strokeOutsetOfNode(n) * miterReach(n) + effectsOutset(n)));
  const heads = headBounds(n);
  if (heads) ink = unionBounds([ink, heads])!;
  if (n.rotation % 360 === 0) return ink;
  // Around the centre of the MODEL's box, which is not that of the ink when a text overflows.
  const turn = localTurn(n);
  return mapBounds(turn, ink);
}

// How much further than its weight a stroke goes at the sharpest corner: the tip of a star is a long point, not a round one.
function miterReach(n: NodeLite): number {
  const { join, miter } = vectorStyleOf(n);
  if (join !== "miter" || strokeOutsetOfNode(n) === 0) return 1;
  const cmds = n.kind === "vector" ? null : outlineCommands(n);
  let reach = 1;
  for (const { anchors, closed } of n.kind === "vector" ? n.vector?.subpaths ?? [] : cmds ? subpathsOf(cmds) : []) {
    anchors.forEach((a, i) => {
      if (!closed && (i === 0 || i === anchors.length - 1)) return;
      const before = anchors[(i + anchors.length - 1) % anchors.length]!, after = anchors[(i + 1) % anchors.length]!;
      const u = a.inX || a.inY ? [-a.inX, -a.inY] : [a.x - before.x, a.y - before.y];
      const v = a.outX || a.outY ? [a.outX, a.outY] : [after.x - a.x, after.y - a.y];
      const len = Math.hypot(u[0]!, u[1]!) * Math.hypot(v[0]!, v[1]!);
      if (!(len > 0)) return;
      const ratio = Math.sqrt(2 / Math.max(1e-9, 1 + (u[0]! * v[0]! + u[1]! * v[1]!) / len));
      if (ratio <= miter) reach = Math.max(reach, ratio); // beyond the limit the corner is cut flat
    });
  }
  return reach;
}

// The arrowheads at the ends of a line, wider than its stroke.
function headBounds(n: NodeLite): Bounds | null {
  if (n.kind !== "vector") return null;
  const out: Bounds[] = [];
  for (const s of n.strokes) {
    if (!(s.weight > 0) || (!s.startCap && !s.endCap)) continue;
    for (const g of strokeHeads(n, s.startCap, s.endCap, s.weight)) {
      for (const c of [...g.filled, ...g.open]) {
        // Control points too: they contain the curve.
        for (let i = 1; i + 1 < c.length; i += 2) out.push(inflateBounds({ x: c[i] as number, y: c[i + 1] as number, width: 0, height: 0 }, Math.ceil(s.weight)));
      }
    }
  }
  return unionBounds(out);
}

/** The node's own rotation, around the centre of its box, in the space its x and y are in. */
function localTurn(n: NodeLite): Transform {
  const a = (n.rotation * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
  return { a: cos, b: sin, c: -sin, d: cos, e: cx - cx * cos + cy * sin, f: cy - cx * sin - cy * cos };
}

// Does this node leave a mark in the file? A container without a box of its own does not, nor an instance (export/expand.ts
// has put its layers in its place); a horizontal line does, though its box has no height.
function paints(n: NodeLite): boolean {
  if (n.kind === "group" || n.kind === "instance") return false;
  return n.kind === "vector" ? hasInk(n) : isPaintable(n);
}

/**
 * The region to export, or `null` when there is nothing to export (empty
 * page, empty selection or reduced to invisible nodes).
 *
 * Nodes are chosen and ordered by `sortedVisible` + `isPaintable`, that is by the
 * same two functions `drawScene` uses: what is seen on the canvas is what
 * ends up in the file, and -- just as important -- what is NOT seen does not
 * widen the bounds. A 0x0 rectangle forgotten at (5000, 5000) would otherwise produce
 * a huge image with the real drawing in a corner.
 *
 * `measure` is mandatory and not optional on purpose: the fallback value
 * (the model's box) would be wrong for text and wrong silently,
 * that is the signature would invite producing cropped files. Whoever exports a canvas
 * already has it; whoever cannot measure cannot even know what they are exporting.
 */
export function exportRegion(
  scene: SceneState,
  selection: readonly string[],
  scope: ExportScope,
  measure: MeasureText,
  // The sheet of a sized page: exporting the page is exporting THIS rectangle (content outside it is
  // cropped, an empty sheet is still a page), not the bounding box of what is drawn on it.
  sheet: Bounds | null = null,
): ExportRegion | null {
  const walked = walkTree(scene, scope === "selection" ? new Set(selection) : null);
  // A node clipped away entirely by a frame around it paints nothing: it neither widens the bounds nor reaches the file.
  const masks = new Map<string, Bounds>();
  for (const w of walked) if (isMask(w.flat)) masks.set(w.flat.id, worldAabbOfNode(w.flat));
  const seen = (n: NodeLite) => visibleBounds(n, masks, measure);
  const cut = (n: NodeLite) => (n.exportClips !== undefined || n.maskedBy !== undefined) && seen(n) === null;
  const nodes = walked.map((w) => w.flat).filter((n) => paints(n) && !cut(n));
  const bounds = scope === "page" && sheet ? sheet : unionBounds(nodes.filter((n) => !isMask(n)).map(seen).filter((b): b is Bounds => b !== null));
  if (bounds === null) return null;
  const kept = new Set(nodes.map((n) => n.id));
  return {
    scope,
    nodes: nodes.map(withHairline).flatMap(partsOf),
    bounds,
    pageId: walked[0]?.tree.parentId ?? null,
    // With the groups: they paint nothing, but without them what they hold hangs from nowhere, and is not drawn.
    scene: { ...scene, nodes: NodeMap.from(walked.filter((w) => kept.has(w.flat.id) || w.flat.kind === "group").map((w) => [w.tree.id, w.tree] as const)) },
  };
}

// NESTED FRAMES. The model keeps a child's box in its PARENT's space, but the file formats that read `nodes` (SVG, PDF) draw
// flat: so every node leaves here already in WORLD space (position, accumulated rotation), in tree draw order (a container, then
// its children, siblings by order key), carrying the clipping frames around it. `tree` is the same node as the canvas draws it
// (relative to its parent) for the PNG, which reuses drawScene; a selected node whose parent is not exported is lifted to the
// world there, so it is not orphaned.
interface Walked { flat: NodeLite; tree: NodeLite }

function walkTree(scene: SceneState, selected: ReadonlySet<string> | null, pageId?: string): Walked[] {
  const children = childIndexOf(scene);
  const out: Walked[] = [];
  const seen = new Set<string>();
  const roots = [...scene.nodes.values()].filter((n) => (pageId === undefined ? !scene.nodes.has(n.parentId) : n.parentId === pageId)).sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0));
  const visit = (n: NodeLite, t: Transform, clips: readonly ClipBox[], masks: readonly string[], inSel: boolean, pageId: string): void => {
    if (!n.visible || seen.has(n.id)) return;
    seen.add(n.id);
    let nClips = clips, nMasks = masks, nInSel = inSel;
    // A selection root: what is exported starts here, so the frames and masks around it do not cut it.
    const root = !!selected && !inSel && selected.has(n.id);
    if (root) { nInSel = true; nClips = []; nMasks = []; }
    let world = placeInWorld(n, t);
    // A mask on its own is asked for as the shape it is: as a mask it would have nothing to cut, and draw nothing.
    if (root && world.isMask) world = { ...world, isMask: undefined };
    if (nInSel) {
      const flat = nClips.length > 0 || nMasks.length > 0
        ? { ...world, ...(nClips.length > 0 ? { exportClips: nClips } : {}), ...(nMasks.length > 0 ? { maskedBy: nMasks } : {}) } : world;
      const tree = root ? { ...world, parentId: pageId } : n;
      out.push({ flat, tree });
    }
    const inner = compose(t, localTransformOf(n));
    if (n.kind === "frame" && n.clipsContent) nClips = [...nClips, { x: world.x, y: world.y, width: n.width, height: n.height, rotation: world.rotation }];
    visitAll(children.get(n.id) ?? [], inner, nClips, nMasks, nInSel, pageId);
  };
  // A mask cuts the siblings after it, and all they hold.
  const visitAll = (siblings: readonly NodeLite[], t: Transform, clips: readonly ClipBox[], masks: readonly string[], inSel: boolean, pageId?: string): void => {
    let now = masks;
    for (const k of siblings) {
      visit(k, t, clips, now, inSel, pageId ?? k.parentId);
      if (k.visible && isMask(k)) now = [...now, k.id];
    }
  };
  visitAll(roots, IDENTITY, [], [], selected === null);
  return out;
}

// The node with its box in world space: where the centre of its box lands and the rotation accumulated from the containers.
function placeInWorld(n: NodeLite, parent: Transform): NodeLite {
  if (parent === IDENTITY) return n;
  const c = applyTransform(parent, n.x + n.width / 2, n.y + n.height / 2);
  const turn = (Math.atan2(parent.b, parent.a) * 180) / Math.PI;
  return { ...n, x: c.x - n.width / 2, y: c.y - n.height / 2, rotation: n.rotation + (Math.abs(turn) < 1e-9 ? 0 : turn) };
}

const clipAabb = (c: ClipBox): Bounds => rotatedAabb({ x: c.x, y: c.y, width: c.width, height: c.height }, c.rotation);

const isMask = (n: NodeLite): boolean => !!n.isMask && isMaskShape(n);

// The part of the node inside every clipping frame and mask around it; null when nothing is left.
function visibleBounds(n: NodeLite, masks: ReadonlyMap<string, Bounds>, measure: MeasureText): Bounds | null {
  let b: Bounds | null = exportBounds(n, measure);
  for (const c of n.exportClips ?? []) b = b && intersectBounds(b, clipAabb(c));
  for (const id of n.maskedBy ?? []) { const m = masks.get(id); if (m) b = b && intersectBounds(b, m); }
  return b;
}

// AN OPEN LINE WITH NO STROKE is drawn as a hairline, in its fill colour, or nobody would see it (canvasRenderer.ts::
// drawVector). A file has it too: a line drawn with the pen was missing from every SVG and PDF.
function withHairline(n: NodeLite): NodeLite {
  if (n.kind !== "vector" || hasRealStroke(n) || !vectorStyleOf(n).hairline) return n;
  if (!n.vector?.subpaths.some((sp) => sp.anchors.length > 0 && !subpathFills(sp))) return n;
  return { ...n, strokes: [{ color: resolvedFill(n), weight: VECTOR_STROKE_PX, align: "center" }], meta: { ...n.meta, [META_CAP]: "round", [META_JOIN]: "round" } };
}

// INSIDE AND OUTSIDE STROKES. SVG, PDF and EPS only draw a stroke centred on its path, and that is how these came out:
// half in and half out. On a box or an ellipse the same stroke is a centred one on a path moved by half its weight, so
// it leaves as a second node, right over the filled one. Any other outline is stroked at twice the weight and cut by
// itself, as the canvas does.
function splitStroke(n: NodeLite): NodeLite[] {
  const s = n.strokes.find((st) => st.weight > 0);
  if (!s || s.align === "center" || s.sides || s.brush || (s.widthProfile?.length ?? 0) > 0 || isMask(n)) return [n];
  const cmds = n.radii && !n.cornerSmoothing ? null : outlineCommands(n);
  if (cmds) return clippedStroke(n, s, cmds);
  if (n.kind !== "rect" && n.kind !== "frame" && n.kind !== "ellipse") return [n];
  // An inside stroke thicker than half the shape fills it.
  const weight = s.align === "inside" ? Math.min(s.weight, Math.min(n.width, n.height) / 2) : s.weight;
  const by = s.align === "inside" ? -weight / 2 : weight / 2;
  const radius = (r: number) => (r > 0 ? Math.max(0, r + by) : 0);
  const { effects: _fx, ...plain } = n;
  return [
    { ...n, strokes: [] },
    {
      ...plain, id: `${n.id}:stroke`, ...inflateBounds(boundsOfNode(n), by), cornerRadius: radius(n.cornerRadius),
      ...(n.radii ? { radii: { topLeft: radius(n.radii.topLeft), topRight: radius(n.radii.topRight), bottomRight: radius(n.radii.bottomRight), bottomLeft: radius(n.radii.bottomLeft) } } : {}),
      // A see-through paint: with none at all a shape is drawn light grey (resolvedFill).
      fills: n.kind === "frame" ? [] : [{ r: 0, g: 0, b: 0, a: 0 }],
      strokes: [{ ...s, weight, align: "center" }],
    },
  ];
}

// What the two halves of a split stroke have in common is of the node: its shadow is of the border too, and at 50% the fill
// does not show through the border. Such a node leaves whole, with its parts in it. (Glass is worked out by each format.)
function partsOf(n: NodeLite): NodeLite[] {
  const s = n.strokes.find((st) => st.weight > 0);
  if (!s || isMask(n)) return [n];
  const shared = n.effects?.some((e) => WHOLE_FX.has(e.kind)) ?? false;
  if (n.effects?.some((e) => e.kind === "glass") || !(shared || n.opacity < 1 || n.blendMode)) return splitStroke(n);
  const bare: NodeLite = {
    ...n, opacity: 1, blendMode: undefined, rotation: 0, exportClips: undefined, maskedBy: undefined,
    effects: n.effects?.filter((e) => e.kind === "innerShadow"),
  };
  const parts = splitStroke(bare);
  const several = parts.length > 1 || (shared && !!(s.sides || s.brush || s.widthProfile?.length || s.startCap || s.endCap));
  return several ? [{ ...n, parts }] : [n];
}
const WHOLE_FX: ReadonlySet<string> = new Set(["dropShadow", "layerBlur", "progressiveBlur"]);

/** The nodes for a format with no shadow, blur or transparency of its own (EPS): the parts in the place of the whole. */
export function apart(nodes: readonly NodeLite[]): NodeLite[] {
  return nodes.flatMap((n) => n.parts?.map((p) => ({
    ...p, opacity: n.opacity, rotation: n.rotation, exportClips: n.exportClips, effects: n.effects, blendMode: n.blendMode,
    maskedBy: n.maskedBy || p.maskedBy ? [...(n.maskedBy ?? []), ...(p.maskedBy ?? [])] : undefined,
  })) ?? [n]);
}

/**
 * A page's nodes for the formats that only know rectangles, ellipses, free paths, texts and pictures (PowerPoint, IDML):
 * in drawing order, already where they are on the page, with everything else turned into one of those. A frame leaves as
 * the rectangle of its background, and a star as a path: both were dropped, so a screen lost its background. `lost`
 * collects what cannot be carried.
 */
export function simpleNodes(scene: SceneState, pageId: string, lost: Set<MessageKey>): NodeLite[] {
  const out: NodeLite[] = [];
  for (const { flat: n } of walkTree(scene, null, pageId)) {
    // The shape that cuts is not a shape to see: it covered the very picture it should let through.
    if (isMask(n)) { lost.add("masks"); continue; }
    if (!paints(n)) continue;
    if (n.kind === "text" || n.kind === "image") { out.push(n); continue; }
    if (n.kind === "frame") {
      const seen = n.fills.length > 0 || hasRealStroke(n);
      if (seen) out.push({ ...n, kind: "rect", cornerRadius: 0, radii: undefined, cornerSmoothing: undefined });
      continue;
    }
    const drawn = withHairline({ ...n, fills: [resolvedFill(n)] });
    const cmds = outlineCommands(n);
    if (cmds) out.push({ ...drawn, kind: "vector", vector: { subpaths: subpathsOf(localTo(n, cmds)) } });
    // Only closed paths have an inside.
    else out.push(n.kind === "vector" && !n.vector?.subpaths.some(subpathFills) ? { ...drawn, fills: [] } : drawn);
  }
  return out;
}

const localTo = (n: NodeLite, cmds: readonly PathCmd[]): PathCmd[] => cmds.map((c) =>
  c[0] === "Z" ? c : c[0] === "C" ? ["C", c[1] - n.x, c[2] - n.y, c[3] - n.x, c[4] - n.y, c[5] - n.x, c[6] - n.y] : [c[0], c[1] - n.x, c[2] - n.y]);

// An outline as a vector's subpaths (svg/pathData.ts has its own form of the same four commands).
const subpathsOf = (cmds: readonly PathCmd[]) => cmdsToSubPaths(cmds.map((c) =>
  c[0] === "Z" ? { t: "Z" } : c[0] === "C" ? { t: "C", x1: c[1], y1: c[2], x2: c[3], y2: c[4], x: c[5], y: c[6] } : { t: c[0], x: c[1], y: c[2] }));

function clippedStroke(n: NodeLite, s: NodeLite["strokes"][number], cmds: readonly PathCmd[]): NodeLite[] {
  const { effects: _fx, ...plain } = n;
  const cut = `${n.id}:cut`;
  const far = 4 * (s.weight * vectorStyleOf(n).miter + n.width + n.height);
  const outside: PathCmd[] = s.align === "inside" ? []
    : [["M", n.x - far, n.y - far], ["L", n.x + far, n.y - far], ["L", n.x + far, n.y + far], ["L", n.x - far, n.y + far], ["Z"]];
  return [
    { ...n, strokes: [] },
    // Under a parent of its own: a mask also cuts what follows it under the same one.
    { ...plain, id: cut, parentId: cut, kind: "vector", isMask: true, strokes: [], meta: undefined, vector: { subpaths: subpathsOf(localTo(n, [...outside, ...cmds])) } },
    { ...plain, id: `${n.id}:stroke`, fills: [{ r: 0, g: 0, b: 0, a: 0 }], strokes: [{ ...s, weight: s.weight * 2, align: "center" }], maskedBy: [...(n.maskedBy ?? []), cut] },
  ];
}
