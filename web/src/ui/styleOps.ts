import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { makeDeleteEffectStyleDefOp, makeDeletePaintStyleDefOp, makeSetEffectStyleDefOp, makeSetPaintStyleDefOp, makeSetPropsOp, uuid } from "@/tools/ops";
import { toEffectLite, toFillLite, toPbEffects, toPbFills, toPbStrokes } from "@/store/types";
import type { NodeLite, SceneState } from "@/store/types";
import { useScene } from "@/store/store";
import type { NodeLookup } from "@/ui/gradientOps";

// The panel's ops for SHARED PAINT AND EFFECT STYLES (docs/shapes.md; the text-style flow's twin). A style is
// a named list of paints (used by fills or strokes) or of effects; a node that names one draws with it and
// keeps its own values as the fallback. Detaching writes the style's values into the node, so what is drawn
// does not change.

export type PaintTarget = "fill" | "stroke";

/** The id of the paint style a node uses for `target`, or undefined. */
export const paintStyleIdOf = (n: NodeLite | undefined, target: PaintTarget): string | undefined =>
  (target === "fill" ? n?.fillStyleId : n?.strokeStyleId) || undefined;

const path = (target: PaintTarget) => (target === "fill" ? "fill_style_id" : "stroke_style_id") as "fill_style_id" | "stroke_style_id";
const field = (target: PaintTarget) => (target === "fill" ? "fillStyleId" : "strokeStyleId") as "fillStyleId" | "strokeStyleId";

/** A new paint style from the node's fills (or strokes' paints), applied to that node. null when it has no paints. */
export function createPaintStyleOps(node: NodeLite, target: PaintTarget, name: string): { id: string; ops: Op[] } | null {
  const paints = target === "fill" ? node.fills : node.strokes.map((s) => s.color);
  if (paints.length === 0) return null;
  const id = uuid();
  return {
    id,
    ops: [
      makeSetPaintStyleDefOp({ id, name, paints: [...paints] }),
      makeSetPropsOp(node.id, { [field(target)]: id }, [path(target)]),
    ],
  };
}

/** Applies the paint style `styleId` ("" detaches, keeping what is drawn) to `ids`. */
export function applyPaintStyleOps(scene: SceneState, ids: readonly string[], target: PaintTarget, styleId: string): Op[] {
  const def = styleId === "" ? undefined : scene.paintStyles[styleId];
  if (styleId !== "" && !def) return [];
  return ids.flatMap((id) => {
    const n = scene.nodes.at(id);
    if (!n) return [];
    const cur = paintStyleIdOf(n, target) ?? "";
    if (cur === styleId) return [];
    if (def) return [makeSetPropsOp(id, { [field(target)]: styleId }, [path(target)])];
    // Detach: copy the style's paints into the node first.
    const old = scene.paintStyles[cur];
    if (!old) return [makeSetPropsOp(id, { [field(target)]: "" }, [path(target)])];
    if (target === "fill") return [makeSetPropsOp(id, { fills: toPbFills(old.paints), fillStyleId: "" }, ["fills", "fill_style_id"])];
    const strokes = n.strokes.map((s, i) => ({ ...s, color: old.paints[Math.min(i, old.paints.length - 1)] }));
    return [makeSetPropsOp(id, { strokes: toPbStrokes(strokes), strokeStyleId: "" }, ["strokes", "stroke_style_id"])];
  });
}

/** Deletes a paint style (the server clears it from the nodes that used it; they keep their own paints). */
export function deletePaintStyleOps(scene: SceneState, styleId: string): Op[] {
  return scene.paintStyles[styleId] ? [makeDeletePaintStyleDefOp(styleId)] : [];
}

/** Renames a paint style. */
export function renamePaintStyleOps(scene: SceneState, styleId: string, name: string): Op[] {
  const def = scene.paintStyles[styleId], next = name.trim();
  return def && next !== "" && next !== def.name ? [makeSetPaintStyleDefOp({ ...def, name: next })] : [];
}

/** Gives paint `index` of a paint style another colour (its opacity stays): every node that uses the style follows. */
export function recolorPaintStyleOps(scene: SceneState, styleId: string, index: number, rgb: { r: number; g: number; b: number }): Op[] {
  const def = scene.paintStyles[styleId];
  if (!def?.paints[index]) return [];
  return [makeSetPaintStyleDefOp({ ...def, paints: def.paints.map((p, i) => (i === index ? { ...p, ...rgb } : p)) })];
}

/** What the fill controls read when they edit paint `index` of a style: `like` (a node drawn with it) with that paint. */
export const paintStyleLookup = (like: NodeLite, styleId: string, index: number): NodeLookup => () => {
  const paint = useScene.getState().scene?.paintStyles[styleId]?.paints[index];
  return paint && { ...like, fills: [paint] };
};

/**
 * The panel's ops for the first fill of a node, turned on paint `index` of a paint style: a gradient, an image or a
 * mesh in a style is changed with the controls it has on a layer. `build` must read
 * the paint through `paintStyleLookup`.
 */
export function editPaintStyleOps(scene: SceneState, styleId: string, index: number, build: (ids: readonly string[]) => Op[]): Op[] {
  const def = scene.paintStyles[styleId];
  if (!def?.paints[index]) return [];
  return build([styleId]).flatMap((op) => {
    const next = op.kind.case === "setProps" ? op.kind.value.patch?.fills[0] : undefined;
    return next ? [makeSetPaintStyleDefOp({ ...def, paints: def.paints.map((p, i) => (i === index ? toFillLite(next) : p)) })] : [];
  });
}

// ---------- effect styles ----------

/** Renames an effect style. */
export function renameEffectStyleOps(scene: SceneState, styleId: string, name: string): Op[] {
  const def = scene.effectStyles[styleId], next = name.trim();
  return def && next !== "" && next !== def.name ? [makeSetEffectStyleDefOp({ ...def, name: next })] : [];
}

/** `n` with the effects it is DRAWN with: those of its effect style, when it has one. */
export function withDrawnEffects(scene: SceneState | null, n: NodeLite | undefined): NodeLite | undefined {
  const def = n?.effectStyleId ? scene?.effectStyles[n.effectStyleId] : undefined;
  return n && def ? { ...n, effects: def.effects } : n;
}

/**
 * Effects written on a node that has an effect style go to the STYLE: on the node they would be covered by it, and
 * the change would not be seen. Each style is written once, however many of its nodes are selected.
 */
export function effectsIntoStyles(scene: SceneState | null, ops: readonly Op[]): Op[] {
  const done = new Set<string>();
  return ops.flatMap((op) => {
    if (op.kind.case !== "setProps" || !op.kind.value.mask?.paths.includes("effects")) return [op];
    const def = scene?.effectStyles[scene.nodes.at(op.kind.value.id)?.effectStyleId ?? ""];
    if (!def) return [op];
    if (done.has(def.id)) return [];
    done.add(def.id);
    return [makeSetEffectStyleDefOp({ ...def, effects: (op.kind.value.patch?.effects ?? []).map(toEffectLite) })];
  });
}

/** A new effect style from the node's effects, applied to that node. */
export function createEffectStyleOps(node: NodeLite, name: string): { id: string; ops: Op[] } | null {
  if (!node.effects || node.effects.length === 0) return null;
  const id = uuid();
  return {
    id,
    ops: [
      makeSetEffectStyleDefOp({ id, name, effects: [...node.effects] }),
      makeSetPropsOp(node.id, { effectStyleId: id }, ["effect_style_id"]),
    ],
  };
}

/** Applies the effect style `styleId` ("" detaches, keeping the effects that were drawn). */
export function applyEffectStyleOps(scene: SceneState, ids: readonly string[], styleId: string): Op[] {
  const def = styleId === "" ? undefined : scene.effectStyles[styleId];
  if (styleId !== "" && !def) return [];
  return ids.flatMap((id) => {
    const n = scene.nodes.at(id);
    if (!n) return [];
    const cur = n.effectStyleId ?? "";
    if (cur === styleId) return [];
    if (def) return [makeSetPropsOp(id, { effectStyleId: styleId }, ["effect_style_id"])];
    const old = scene.effectStyles[cur];
    if (!old) return [makeSetPropsOp(id, { effectStyleId: "" }, ["effect_style_id"])];
    return [makeSetPropsOp(id, { effects: toPbEffects(old.effects), effectStyleId: "" }, ["effects", "effect_style_id"])];
  });
}

/** Deletes an effect style. */
export function deleteEffectStyleOps(scene: SceneState, styleId: string): Op[] {
  return scene.effectStyles[styleId] ? [makeDeleteEffectStyleDefOp(styleId)] : [];
}

export type { NodeLookup };
