import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { textPaintBounds, type MeasureText } from "@/renderer/text";
import { applyOp } from "@/store/applyOp";
import { verticalOf } from "@/store/docSettings";
import { isThreaded } from "@/store/threads";
import type { SceneState } from "@/store/types";
import { resolveNode } from "@/store/variables";
import { makeSetPropsOp } from "@/tools/ops";
import { cellOf } from "@/tools/tableOps";
import { measurer } from "@/ui/shell/preflightIssues";

// THE BOX FOLLOWS THE TEXT when its style or its width changes, as it already does when typing ends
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
  const ids = new Set(ops.flatMap((op) => textOf(base, op) ?? []));
  if (ids.size === 0) return ops;
  const after = ops.reduce(applyOp, base);
  let out = ops;
  for (const id of ids) {
    const was = textHeight(base, id, measure), needs = textHeight(after, id, measure);
    const height = base.nodes.at(id)?.height;
    if (was === null || needs === null || height === undefined || cellOf(base, id) || isThreaded(base, id)) continue;
    const fitted = Math.abs(was - height) <= HUG;
    if (Math.abs(needs - height) > 0.5 && (needs > height || fitted)) out = withHeight(out, id, Math.round(needs * 10) / 10);
    else if (preview) out = withHeight(out, id, height);
  }
  return out;
}
