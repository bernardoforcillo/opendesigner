import { describe, expect, it } from "vitest";
import { labelOf, singleNote, stickyTextOf } from "@/store/stickyNote";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

const node = (id: string, parentId: string, name: string, kind: NodeLite["kind"], x: number, y: number, width: number, height: number, content?: string): NodeLite => ({
  id, parentId, orderKey: id, name, kind, x, y, width, height, visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false,
  ...(content === undefined ? {} : { text: { content, style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" } } }),
});
const sceneOf = (...nodes: NodeLite[]): SceneState => {
  const s = emptyScene("d", "Doc");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const note = (at: string, group: string, x: number, words: string) => [
  node(`${at}b`, group, "Sticky", "rect", x, 0, 160, 160), node(`${at}t`, group, "Sticky text", "text", x + 12, 12, 136, 20, words),
];

describe("sticky notes", () => {
  const one = sceneOf(node("g", "p", "Sticky note", "group", 0, 0, 160, 160), ...note("1", "g", 0, "Ship\n it"));
  const two = sceneOf(node("g", "p", "Kanban", "group", 0, 0, 400, 160), ...note("1", "g", 0, "First"), ...note("2", "g", 180, "Second"));

  it("the box leads to its own text", () => {
    expect(stickyTextOf(two, "2b")).toBe("2t");
    expect(stickyTextOf(two, "1t")).toBe("1t");
    expect(stickyTextOf(two, "g")).toBeNull();
  });

  it("a note alone in its group is called by its words, a board by its name", () => {
    expect(singleNote(one, "g")?.box.id).toBe("1b");
    expect(labelOf(one, "g")).toBe("Ship it");
    expect(singleNote(two, "g")).toBeNull();
    expect(labelOf(two, "g")).toBe("Kanban");
    expect(labelOf(one, "gone")).toBe("gone");
  });
});
