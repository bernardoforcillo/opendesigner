import { describe, expect, it } from "vitest";
import { boardBoxAt, growInBoard, pieceAt, isBoardText, isUnwritten, labelOf, singleNote, boardTextOf } from "@/store/stickyNote";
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

  it("a board with several is picked up, voted on and linked a note at a time; a note on its own, whole", () => {
    expect(pieceAt(two, "2b")).toEqual(["2b", "2t"]);
    expect(pieceAt(two, "1t")).toEqual(["1b", "1t"]);
    expect(boardBoxAt(two, "2t")).toBe("2b");
    expect(pieceAt(one, "1b")).toBeNull();
    expect(boardBoxAt(one, "1b")).toBeNull();
    expect(labelOf(two, "2b")).toBe("Second");
  });

  it("where two notes overlap, each keeps its own words", () => {
    const over = sceneOf(node("g", "p", "Board", "group", 0, 0, 400, 160), ...note("1", "g", 0, "Under"), ...note("2", "g", 5, "Over"));
    expect(pieceAt(over, "1b")).toEqual(["1b", "1t"]);
    expect(pieceAt(over, "2b")).toEqual(["2b", "2t"]);
  });

  it("the box leads to its own text", () => {
    expect(boardTextOf(two, "2b")).toBe("2t");
    expect(boardTextOf(two, "1t")).toBe("1t");
    expect(boardTextOf(two, "g")).toBeNull();
  });

  it("a note alone in its group is called by its words, a board by its name", () => {
    expect(singleNote(one, "g")?.box.id).toBe("1b");
    expect(labelOf(one, "g")).toBe("Ship it");
    expect(singleNote(two, "g")).toBeNull();
    expect(labelOf(two, "g")).toBe("Kanban");
    expect(labelOf(one, "gone")).toBe("gone");
  });

  it("knows a note nobody has written on yet", () => {
    const s = sceneOf(...note("1", "g", 0, "Note"), ...note("2", "g", 180, "Notes of today"), node("t", "g", "Title", "text", 0, 300, 90, 20, "Note"));
    expect(["1t", "2t", "t"].map((id) => isUnwritten(s, s.nodes.at(id)!))).toEqual([true, false, false]);
  });

  it("cards, branches and steps are written in like a note, a column only on its title", () => {
    const s = sceneOf(
      node("g", "p", "Board", "group", 0, 0, 900, 400),
      node("col", "g", "Column To do", "rect", 0, 0, 240, 400), node("ct", "g", "Column title", "text", 12, 14, 200, 24, "To do"),
      node("card", "g", "Card", "rect", 12, 60, 216, 72), node("cardt", "g", "Card text", "text", 22, 70, 196, 52, "Task"),
      node("step", "g", "Step Home", "rect", 300, 56, 150, 70), node("stept", "g", "Step text", "text", 310, 80, 130, 22, "Home"),
      node("lone", "g", "Card text", "text", 800, 300, 80, 20, "Mine"),
    );
    expect(boardTextOf(s, "card")).toBe("cardt");
    expect(boardTextOf(s, "step")).toBe("stept");
    expect(boardTextOf(s, "ct")).toBe("ct");
    expect(boardTextOf(s, "col")).toBeNull();
    expect(isBoardText(s, s.nodes.at("lone")!)).toBe(false);
  });

  it("a kanban card grows, the ones below move down and the columns stay level", () => {
    const card = (id: string, x: number, y: number) => [node(id, "g", "Card", "rect", x, y, 216, 72), node(`${id}t`, "g", "Card text", "text", x + 10, y + 10, 196, 52, "Task")];
    const s = sceneOf(
      node("g", "p", "Kanban board", "group", 0, 0, 496, 232),
      node("c1", "g", "Column To do", "rect", 0, 0, 240, 232), node("c2", "g", "Column Done", "rect", 256, 0, 240, 232),
      ...card("a", 12, 52), ...card("b", 12, 134), ...card("d", 268, 134),
    );
    expect(growInBoard(s, "at", 52)).toEqual([]);
    expect(growInBoard(s, "at", 92)).toEqual([
      { id: "a", height: 112 }, { id: "b", y: 174 }, { id: "bt", y: 184 }, { id: "c1", height: 258 }, { id: "c2", height: 258 },
    ]);
    expect(growInBoard(s, "bt", 62)[0]).toEqual({ id: "b", height: 82 });
    expect(growInBoard(s, "a", 200)).toEqual([]);
  });

  it("a note alone grows by itself; in a zone the row under it moves once for the whole row", () => {
    expect(growInBoard(one, "1t", 176)).toEqual([{ id: "1b", height: 200 }]);
    const at = (id: string, x: number, y: number, h = 160) => [node(id, "g", "Sticky", "rect", x, y, 160, h), node(`${id}t`, "g", "Sticky text", "text", x + 12, y + 12, 136, h - 24, "Note")];
    const zone = (leftHeight: number) => sceneOf(
      node("g", "p", "Retrospective", "group", 0, 0, 380, 476), node("z", "g", "Zone Went well", "rect", 0, 56, 380, 420),
      ...at("a", 16, 108, leftHeight), ...at("b", 188, 108), ...at("c", 16, 280 + leftHeight - 160),
    );
    expect(growInBoard(zone(160), "bt", 176)).toEqual([{ id: "b", height: 200 }, { id: "c", y: 320 }, { id: "ct", y: 332 }, { id: "z", height: 440 }]);
    expect(growInBoard(zone(200), "bt", 176)[1]?.id).not.toBe("c");
  });
});
