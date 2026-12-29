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

// THE BOX FOLLOWS THE TEXT when its style changes, as it already does when typing ends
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

/**
 * `ops` plus the heights they call for, read against `base`, the scene before them. A box that fitted its text
 * keeps fitting it, taller or shorter; a box with room to spare keeps its height until the text needs more.
 * Never in a book, where a text frame has the height the page gives it; nor in a table or a threaded story,
 * whose boxes belong to the row and to the chain.
 */
export function withTextBoxes(base: SceneState, ops: Op[], measure: MeasureText | undefined = measurer()): Op[] {
  if (!measure || verticalOf(base) === "publishing") return ops;
  const ids = new Set(ops.flatMap((op) =>
    op.kind.case === "setText" ? [op.kind.value.id]
    : op.kind.case === "setProps" && op.kind.value.mask?.paths.includes("text_style_id") ? [op.kind.value.id] : []));
  if (ids.size === 0) return ops;
  const after = ops.reduce(applyOp, base);
  const heights = [...ids].flatMap((id) => {
    const was = textHeight(base, id, measure), needs = textHeight(after, id, measure);
    const height = base.nodes.at(id)?.height;
    if (was === null || needs === null || height === undefined || cellOf(base, id) || isThreaded(base, id)) return [];
    const fitted = Math.abs(was - height) <= HUG;
    if (Math.abs(needs - height) <= 0.5 || (needs < height && !fitted)) return [];
    return [makeSetPropsOp(id, { height: Math.round(needs * 10) / 10 }, ["height"])];
  });
  return heights.length === 0 ? ops : [...ops, ...heights];
}
