import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { textPaintBounds, type MeasureText } from "@/renderer/text";
import { applyOp } from "@/store/applyOp";
import { verticalOf } from "@/store/docSettings";
import { isThreaded } from "@/store/threads";
import { subtreeOf } from "@/store/tree";
import type { SceneState } from "@/store/types";
import { resolveNode } from "@/store/variables";
import { makeSetPropsOp } from "@/tools/ops";
import { cellOf } from "@/tools/tableOps";
import { measurer } from "@/ui/shell/preflightIssues";

// THE BOX FOLLOWS THE TEXT when its style or its width changes, its own or its container's, as it already does when typing ends
// (TextEditorOverlay): a text set from 16 to 48 kept a box one small line high, so the selection frame, the
// clicks and the alignment only knew about a sliver of it.

/** A box this close to the height of its text was made to fit it. */
const HUG = 1;

/** The height the text of `id` takes at its width; null where the box is not ours to set. */
function textHeight(scene: SceneState, id: string, measure: MeasureText): number | null {
  const raw = scene.nodes.at(id);
  if (!raw || raw.kind !== "text" || !raw.text || raw.text.content === "" || raw.bindings?.["height"]) return null;
  const n = resolveNode(scene, raw);
  if (n.text!.onPath || n.text!.style.writingMode) return null;
  return textPaintBounds(measure, { ...n, height: 0 }).height;
}

/** Whether `op` changes how the text of its node is set: its style, or the width it wraps at with the height left alone. */
function textOf(base: SceneState, op: Op): string | null {
  if (op.kind.case === "setText") return op.kind.value.id;
  if (op.kind.case !== "setProps") return null;
  const { id, patch, mask } = op.kind.value;
  const paths = mask?.paths ?? [];
  if (paths.includes("text_style_id")) return id;
  const n = base.nodes.at(id);
  if (!n || n.kind !== "text" || !patch || !paths.includes("width") || Math.abs(patch.width - n.width) < 0.01) return null;
  // A corner or the bottom edge dragged: the height is a choice too. A turned box would drift as it grew.
  if ((paths.includes("height") && Math.abs(patch.height - n.height) > 0.01) || n.rotation % 360 !== 0) return null;
  return id;
}

/** The texts set in a shared style, when `op` changes one: styles build on each other, so any style counts. */
function textsStyled(base: SceneState, op: Op): string[] {
  if (op.kind.case !== "setTextStyleDef") return [];
  return [...base.nodes.values()]
    .filter((n) => n.kind === "text" && (n.textStyleId || n.text?.paragraphStyles || n.text?.runs))
    .map((n) => n.id);
}

/** The texts whose size or words come from a variable, when `op` can give that variable another value there. */
function textsBound(base: SceneState, op: Op): string[] {
  const k = op.kind;
  const changes = k.case === "setVariable" || k.case === "deleteVariable" || k.case === "setCollection" || k.case === "deleteCollection" ||
    (k.case === "setProps" && (k.value.mask?.paths ?? []).some((p) => p === "bindings" || p === "modes"));
  if (!changes) return [];
  const after = applyOp(base, op);
  return [...after.nodes.values()]
    .filter((n) => n.kind === "text" && [n, base.nodes.at(n.id)].some((m) => m?.bindings?.["font_size"] || m?.bindings?.["text"]))
    .map((n) => n.id);
}

const WIDTH_PATHS = ["width", "auto_layout", "layout_sizing_x", "min_width", "max_width"];
/** Whether `op` can change the width of a node, or of what it lays out. */
function setsWidth(op: Op): boolean {
  return op.kind.case === "setProps" && (op.kind.value.mask?.paths ?? []).some((p) => WIDTH_PATHS.includes(p));
}

/**
 * The texts inside what `ops` resize whose width came out different: a paragraph that fills its column wraps
 * elsewhere when the column narrows. A preview takes them all, to put back the ones that return to their width.
 */
function textsWithin(base: SceneState, after: SceneState, ops: Op[], preview: boolean): string[] {
  const resized = ops.flatMap((op) => {
    if (op.kind.case !== "setProps" || !setsWidth(op)) return [];
    const { id, mask } = op.kind.value;
    // How a node shares the free space changes its siblings too: the whole of its parent is looked at.
    const parent = base.nodes.at(id)?.parentId;
    return !mask?.paths.includes("width") && parent && base.nodes.at(parent) ? [parent] : [id];
  });
  return resized.flatMap((id) => subtreeOf(after, id)).flatMap((n) => {
    // A text that fills the height too takes the one it is given.
    if (n.kind !== "text" || n.rotation % 360 !== 0 || n.layoutSizingY === "fill") return [];
    const width = base.nodes.at(n.id)?.width;
    return width !== undefined && (preview || Math.abs(n.width - width) > 0.01) ? [n.id] : [];
  });
}

/** `ops` with the height of `id` set to `height`: in the op that already writes it, or in one more. */
function withHeight(ops: Op[], id: string, height: number): Op[] {
  let found = false;
  const out = ops.map((op) => {
    if (op.kind.case !== "setProps" || op.kind.value.id !== id) return op;
    const { patch, mask } = op.kind.value;
    if (!patch || !mask?.paths.includes("height")) return op;
    found = true;
    return makeSetPropsOp(id, { ...patch, height }, mask.paths as Parameters<typeof makeSetPropsOp>[2]);
  });
  return found ? out : [...out, makeSetPropsOp(id, { height }, ["height"])];
}

/**
 * `ops` plus the heights they call for, read against `base`, the scene before them. A box that fitted its text
 * keeps fitting it, taller or shorter; a box with room to spare keeps its height until the text needs more.
 * Never in a book, where a text frame has the height the page gives it; nor in a table or a threaded story,
 * whose boxes belong to the row and to the chain.
 *
 * `preview` states the height even when it is the one of `base`: the previews of a drag add up, and the height
 * of the step before would otherwise stay on screen.
 */
export function withTextBoxes(base: SceneState, ops: Op[], { measure = measurer(), preview = false }: { measure?: MeasureText; preview?: boolean } = {}): Op[] {
  if (!measure || verticalOf(base) === "publishing") return ops;
  const own = ops.flatMap((op) => textOf(base, op) ?? [...textsStyled(base, op), ...textsBound(base, op)]);
  if (own.length === 0 && !ops.some(setsWidth)) return ops;
  const after = ops.reduce(applyOp, base);
  // A text whose own height was chosen in the same gesture is not in `own`: its container's rule must not undo that.
  const chosen = new Set(ops.flatMap((op) => (op.kind.case === "setProps" && op.kind.value.mask?.paths.includes("height") && !own.includes(op.kind.value.id) ? [op.kind.value.id] : [])));
  const ids = new Set([...own, ...textsWithin(base, after, ops, preview).filter((id) => !chosen.has(id))]);
  let out = ops;
  for (const id of ids) {
    const now = after.nodes.at(id);
    if (preview && now && !own.includes(id) && Math.abs(now.width - (base.nodes.at(id)?.width ?? 0)) <= 0.01) {
      out = withHeight(out, id, now.height); // back to its width: no need to measure it
      continue;
    }
    const was = textHeight(base, id, measure), needs = textHeight(after, id, measure);
    const before = base.nodes.at(id)?.height, height = after.nodes.at(id)?.height;
    if (was === null || needs === null || before === undefined || height === undefined || cellOf(base, id) || isThreaded(base, id)) continue;
    // A height the resize itself changed (a text pinned top and bottom) is not one that fitted the words.
    const fitted = Math.abs(was - before) <= HUG && Math.abs(height - before) <= 0.5;
    // Text that takes the same room as before asks for nothing: a colour changed must not touch a box left too small.
    if (Math.abs(needs - was) > 0.5 && Math.abs(needs - height) > 0.5 && (needs > height || fitted)) out = withHeight(out, id, Math.round(needs * 10) / 10);
    else if (preview) out = withHeight(out, id, height);
  }
  return out;
}
