import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { makeDeletePageOp } from "@/tools/ops";
import { duplicatePageOps, movePageBy } from "@/tools/pageOps";
import { withReseat } from "@/tools/pageSides";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";

// Four pages, 200 wide, 40 inside and 20 outside: pages 1 and 3 are right-hand (text from 40), 2 and 4 left-hand (from 20).
function book(facingPages = true): SceneState {
  const s = emptyScene("d", "d");
  s.settings = { vertical: "publishing", facingPages };
  s.pages = ["p1", "p2", "p3", "p4"].map((id) => ({ id, name: id, width: 200, height: 300, marginLeft: 40, marginRight: 20, marginTop: 10, marginBottom: 10 }));
  const text = (id: string, parentId: string, x: number, width: number): NodeLite => ({
    id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x, y: 10, width, height: 280, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    text: { content: id, style: { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.4, align: "left" } },
  });
  for (const n of [text("t1", "p1", 40, 140), text("t2", "p2", 20, 140), text("t3", "p3", 40, 140), text("t4", "p4", 20, 140), text("note", "p4", 20, 50)]) s.nodes = s.nodes.set(n.id, n);
  return s;
}
const xs = (scene: SceneState, ops: Op[]) => {
  const after = ops.reduce(applyOp, scene);
  return after.pages.map((p) => [p.id, ...[...after.nodes.values()].filter((n) => n.parentId === p.id).sort((a, b) => b.id.localeCompare(a.id)).map((n) => n.x)].join(" "));
};

describe("pages that change side", () => {
  it("a page deleted, moved or copied: the texts after it follow their margins, the rest stays", () => {
    const s = book();
    expect(xs(s, withReseat(s, [makeDeletePageOp("p2")]))).toEqual(["p1 40", "p3 20", "p4 40 20"]);
    expect(xs(s, withReseat(s, movePageBy(s.pages, "p2", 1)))).toEqual(["p1 40", "p3 20", "p2 40", "p4 20 20"]);
    expect(xs(s, withReseat(s, duplicatePageOps(s, "p1", "new"), { new: "p1" }))).toEqual(["p1 40", "new 20", "p2 40", "p3 20", "p4 40 20"]);
  });
  it("nothing moves without facing pages, nor when no page changes side", () => {
    const flat = book(false);
    expect(withReseat(flat, [makeDeletePageOp("p2")])).toHaveLength(1);
    const s = book();
    expect(withReseat(s, [makeDeletePageOp("p4")])).toHaveLength(1);
    expect(withReseat(s, [])).toEqual([]);
  });
});
