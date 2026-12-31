import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { placeTextLines } from "@/renderer/text";
import { applyOp } from "@/store/applyOp";
import { derivedMeasureFor } from "@/store/threads";
import type { NodeLite, SceneState } from "@/store/types";
import { readTable, resizeTableOps, spanOf } from "@/tools/tableOps";

// ROOM FOR THE WORDS of a table. A row grows while somebody types in it (TextEditorOverlay), but a cell's words can come
// to need more lines without anybody typing: two cells merged into one, a column made narrower. Without this the last
// lines ran over the row below.

/** The height the text of a cell takes, laid out as it is drawn. */
function textHeight(n: NodeLite | undefined): number {
  if (!n?.text) return 0;
  const measure = derivedMeasureFor();
  const lines = placeTextLines(measure(n.text.style), n, measure);
  if (lines.length === 0) return 0;
  return lines.at(-1)!.y - lines[0]!.y + (n.text.style.fontSize || 12) * (n.text.style.lineHeight || 1.2);
}

/**
 * `ops`, which change the table, and after them the ones that make its rows tall enough for the texts they made longer.
 * A text that was cut off already and needs no more room than before is left as somebody set it.
 */
export function withRoomForText(scene: SceneState, tableId: string, ops: readonly Op[]): Op[] {
  const out = [...ops];
  let now = ops.reduce(applyOp, scene);
  for (const [at, cell] of readTable(now, tableId)?.cells ?? []) {
    const text = cell.text;
    const old = text && scene.nodes.get(text.id);
    if (!text || (old && old.width === text.width && old.text?.content === text.text?.content)) continue;
    const need = textHeight(text);
    if (need <= textHeight(old) + 0.5) continue;
    // As it is now: a cell before it may have made the row taller already.
    const table = readTable(now, tableId)!;
    const over = need - (table.cells.get(at)?.text?.height ?? need);
    if (over <= 0.5) continue;
    const row = Number(at.split(",")[0]) + spanOf(cell)[0] - 1;
    const grow = resizeTableOps(now, tableId, "row", row, Math.ceil(table.rows[row]! + over));
    out.push(...grow);
    now = grow.reduce(applyOp, now);
  }
  return out;
}
