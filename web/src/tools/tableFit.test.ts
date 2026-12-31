import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { setThreadMeasure } from "@/store/threads";
import { emptyScene, type SceneState } from "@/store/types";
import { makeSetTextOp } from "@/tools/ops";
import { withRoomForText } from "@/tools/tableFit";
import { createTableOps, mergeCellsOps, readTable, resizeTableOps } from "@/tools/tableOps";

// Ten units a letter, so that the lines are known: a cell 100 wide holds eight.
beforeEach(() => setThreadMeasure(() => (s) => s.length * 10));
afterEach(() => setThreadMeasure(null));

function make(texts: Record<string, string>) {
  const base = emptyScene("d", "d");
  const t = createTableOps(base, "page1", 0, 0, 3, 2, 100, 30, 0)!;
  const id = t.selection[0]!;
  let scene = t.ops.reduce(applyOp, base);
  for (const [at, s] of Object.entries(texts)) scene = applyOp(scene, makeSetTextOp(readTable(scene, id)!.cells.get(at)!.text!.id, s));
  return { scene, id };
}
const rows = (s: SceneState, id: string) => readTable(s, id)!.rows;

describe("room for the words of a table", () => {
  it("merging cells makes the row tall enough for the lines of both", () => {
    const { scene, id } = make({ "0,0": "Uno", "0,1": "Due" });
    const next = withRoomForText(scene, id, mergeCellsOps(scene, { tableId: id, r0: 0, c0: 0, r1: 0, c1: 1 })).reduce(applyOp, scene);
    const cell = readTable(next, id)!.cells.get("0,0")!.text!;
    expect(cell.text!.content).toBe("Uno\nDue");
    expect(rows(next, id)[0]).toBeGreaterThan(30);
    expect(cell.height).toBeGreaterThanOrEqual(2 * cell.text!.style.fontSize * cell.text!.style.lineHeight);
    expect(rows(next, id).slice(1)).toEqual([30, 30]);
  });

  it("cells merged down a column have the room already", () => {
    const { scene, id } = make({ "0,0": "Uno", "1,0": "Due" });
    const next = withRoomForText(scene, id, mergeCellsOps(scene, { tableId: id, r0: 0, c0: 0, r1: 1, c1: 0 })).reduce(applyOp, scene);
    expect(rows(next, id)).toEqual([30, 30, 30]);
  });

  it("a narrower column makes the rows of its cells taller; a wider one, and a row somebody made low, are left", () => {
    const { scene, id } = make({ "0,0": "uno due", "1,1": "uno due" });
    const narrow = withRoomForText(scene, id, resizeTableOps(scene, id, "col", 0, 60)).reduce(applyOp, scene);
    expect(rows(narrow, id)[0]).toBeGreaterThan(30);
    expect(rows(narrow, id).slice(1)).toEqual([30, 30]);
    const wide = resizeTableOps(scene, id, "col", 0, 200);
    expect(withRoomForText(scene, id, wide)).toEqual(wide);
    const low = resizeTableOps(scene, id, "row", 0, 10);
    expect(withRoomForText(scene, id, low)).toEqual(low);
  });
});
