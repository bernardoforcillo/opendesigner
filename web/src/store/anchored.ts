import { applyTransform, invertTransform, worldTransformOf } from "@/canvas/transform";
import { inlinePositions } from "@/renderer/text";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { makeReparentOp, makeSetPropsOp, makeSetTextOp } from "@/tools/ops";
import { pageOf } from "@/store/footnotes";
import { contentWorldBounds } from "@/store/groups";
import { orderKeyBetween } from "@/store/orderKey";
import { childrenOf } from "@/store/tree";
import { recordDelta } from "@/store/sceneDelta";
import { derivedMeasureFor } from "@/store/threads";
import { anchorTarget, tokensOf } from "@/store/textTokens";
import { reconcileRich } from "@/store/richText";
import type { NodeLite, SceneState } from "@/store/types";

// ANCHORED OBJECTS. A marker `[@a1b2c3d4]` in the content of a text (the start of an object's id) ties that object to the
// place in the text: the text leaves a box in the line, sized like the object and standing on the baseline, and the
// object is drawn there -- it moves with the text, and with the text's edits and reflow. Like threads and wrap the
// position is DERIVED (resolveScene): the object's own x and y are ignored while it is anchored. The object may be
// any shape, picture, group or frame. One that is inside no other layer is drawn on the page its place in the text
// is on, whatever page it was put on. A threaded story anchors it in the
// frame the marker falls in. See docs/graphics-colour.md.

const derived = new WeakMap<SceneState, SceneState>();
const moved = new WeakMap<SceneState, readonly string[]>();

/** The anchored objects `deriveAnchored` put somewhere else, given the scene it returned. */
export const movedByAnchor = (out: SceneState): readonly string[] => moved.get(out) ?? [];

const placed = new WeakMap<SceneState, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();

/** The objects a text places, given the scene `deriveAnchored` returned: their own x and y mean nothing. */
export const placedByText = (out: SceneState): ReadonlySet<string> => placed.get(out) ?? NONE;

/**
 * `scene` with the anchored objects placed where their markers fall in the laid-out text; `scene` itself when there are
 * none. `whole` is the scene before its stories were cut into frames: an object it names whose marker is in no frame
 * (text that does not fit, or that a condition hides) is not drawn. It turned up where it is stored, over another page.
 */
export function deriveAnchored(scene: SceneState, whole: SceneState = scene): SceneState {
  const hit = derived.get(scene);
  if (hit) return hit;
  let edit: ReturnType<SceneState["nodes"]["edit"]> | null = null;
  const changed: string[] = [];
  const all = new Set<string>();
  const measureFor = derivedMeasureFor();
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text" || !n.text?.rich?.inlines?.length) continue;
    const toWorld = worldTransformOf(scene, n.parentId);
    // On a page it was not put on, the object goes right over its text: under it, a click could not reach it.
    let over = n.orderKey;
    const overText = () => {
      const next = childrenOf(scene, n.parentId).find((c) => c.orderKey > n.orderKey);
      return (over = orderKeyBetween(over, next?.orderKey ?? null));
    };
    for (const [id, p] of inlinePositions(measureFor, n)) {
      const target = scene.nodes.get(id);
      if (!target) continue;
      all.add(id);
      const w = applyTransform(toWorld, p.x, p.y);
      // A page draws only what is on it: an object on a page of its own goes along to the page the text has reached.
      const page = pageOf(scene, n);
      const parentId = !scene.nodes.has(target.parentId) ? page : target.parentId;
      const local = applyTransform(invertTransform(worldTransformOf(scene, parentId)), w.x, w.y);
      let x = local.x, y = local.y;
      // A group (or instance) has no box of its own: move it by the distance between where its content is and where it should be.
      if (target.kind === "group" || target.kind === "instance") {
        const b = contentWorldBounds(scene, target);
        if (!b) continue;
        x = target.x + (w.x - b.x);
        y = target.y + (w.y - b.y);
      }
      if (parentId === target.parentId && Math.abs(x - target.x) < 1e-6 && Math.abs(y - target.y) < 1e-6) continue;
      (edit ??= scene.nodes.edit()).set(id, { ...target, parentId, x, y, ...(parentId !== target.parentId && parentId === n.parentId ? { orderKey: overText() } : {}) });
      changed.push(id);
    }
  }
  for (const n of whole.nodes.values()) {
    if (!n.text?.inlineObjects && !n.text?.hiddenObjects) continue;
    for (const id of [...(n.text.inlineObjects ?? []).map((o) => o.id), ...(n.text.hiddenObjects ?? [])]) {
      const target = all.has(id) ? undefined : scene.nodes.get(id);
      if (!target) continue;
      all.add(id);
      if (!target.visible) continue;
      (edit ??= scene.nodes.edit()).set(id, { ...target, visible: false });
      changed.push(id);
    }
  }
  if (!edit) { derived.set(scene, scene); placed.set(scene, all); return scene; }
  const out: SceneState = { ...scene, nodes: edit.done() };
  recordDelta(out, scene, changed);
  moved.set(out, changed);
  placed.set(out, all);
  derived.set(scene, out);
  return out;
}

// --- editing --------------------------------------------------------------------------------------

/** The short reference to a node used in a marker: the shortest prefix of its id (at least 8 characters) no other node shares. */
export function anchorRef(scene: SceneState, id: string): string {
  for (let len = Math.min(8, id.length); len <= id.length; len++) {
    const ref = id.slice(0, len);
    let clash = false;
    for (const n of scene.nodes.values()) if (n.id !== id && n.id.startsWith(ref)) { clash = true; break; }
    if (!clash) return ref;
  }
  return id;
}

/** The objects anchored in a text (by the markers in its content): the marker and the node it names. */
export function anchorsOf(scene: SceneState, text: NodeLite): { token: string; at: number; end: number; node: NodeLite }[] {
  if (text.kind !== "text" || !text.text) return [];
  return tokensOf(text.text.content).flatMap((t) => {
    if (t.kind !== "anchor") return [];
    const node = anchorTarget(scene, t.text, text.id);
    return node ? [{ token: `[@${t.text}]`, at: t.at, end: t.end, node }] : [];
  });
}

/** Ops that anchor `objectId` in `textId`, at character `at` (default: the end of the text). */
export function anchorOps(scene: SceneState, textId: string, objectId: string, at?: number): Op[] {
  const t = scene.nodes.get(textId), o = scene.nodes.get(objectId);
  if (!t || t.kind !== "text" || !t.text || !o || o.id === t.id) return [];
  const pos = Math.min(Math.max(0, at ?? t.text.content.length), t.text.content.length);
  const marker = `[@${anchorRef(scene, objectId)}]`;
  const next = t.text.content.slice(0, pos) + marker + t.text.content.slice(pos);
  return [makeSetTextOp(t.id, next, undefined, { paragraphStyles: t.text.paragraphStyles ?? [], runs: reconcileRich(scene, t.text, next).runs ?? [] })];
}

/**
 * Ops that take the marker `token` (as `anchorsOf` returns it) out of the text, releasing the object where it stands: on
 * the page and at the place the text gave it, read from `seen` (store/variables.ts::seenScene).
 */
export function releaseAnchorOps(scene: SceneState, seen: SceneState, textId: string, at: number, end: number): Op[] {
  const t = scene.nodes.get(textId);
  if (!t || t.kind !== "text" || !t.text) return [];
  const next = t.text.content.slice(0, at) + t.text.content.slice(end);
  const rich = reconcileRich(scene, t.text, next);
  const ops = [makeSetTextOp(t.id, next, undefined, { paragraphStyles: rich.paragraphStyles ?? [], runs: rich.runs ?? [] })];
  const id = anchorsOf(scene, t).find((a) => a.at === at)?.node.id;
  return id ? [...ops, ...standOps(scene, seen, id)] : ops;
}

/** Ops that write in the document the page and the place `seen` shows the object `id` at. */
function standOps(scene: SceneState, seen: SceneState, id: string): Op[] {
  const own = scene.nodes.get(id), stood = seen.nodes.get(id);
  if (!own || !stood || (own.parentId === stood.parentId && own.x === stood.x && own.y === stood.y)) return [];
  return [
    ...(own.parentId !== stood.parentId ? [makeReparentOp(id, stood.parentId, stood.orderKey)] : []),
    makeSetPropsOp(id, { x: stood.x, y: stood.y }, ["x", "y"]),
  ];
}

/**
 * Ops for the objects whose marker was typed away: `scene` has the new text of `textId`, `before` is the scene as it was
 * seen when the typing began. They stay where they stood, as if released; they went back to where they were stored.
 */
export function droppedAnchorOps(scene: SceneState, before: SceneState, textId: string): Op[] {
  const was = before.nodes.get(textId);
  if (!was) return [];
  return [...new Set(anchorsOf(before, was).map((a) => a.node.id))].filter((id) => !anchorHolding(scene, id)).flatMap((id) => standOps(scene, before, id));
}

/** The marker that ties the object `id` to a text, and that text. Null when no text has one. */
export function anchorHolding(scene: SceneState, id: string): { textId: string; at: number; end: number } | null {
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text" || !n.text?.content.includes("[@")) continue;
    const a = anchorsOf(scene, n).find((x) => x.node.id === id);
    if (a) return { textId: n.id, at: a.at, end: a.end };
  }
  return null;
}
