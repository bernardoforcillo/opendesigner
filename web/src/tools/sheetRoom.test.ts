import { beforeEach, describe, expect, it } from "vitest";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { keptIn, sheetRoom } from "@/tools/sheetRoom";
import { pasteTextAt } from "@/tools/textTool";

const sheet = { width: 300, height: 400, marginLeft: 50, marginRight: 50, marginTop: 40, marginBottom: 40 };
const scene = () => useScene.getState().scene!;
beforeEach(() => {
  useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null });
  const s = emptyScene("d", "d");
  useScene.getState().setScene({ ...s, pages: s.pages.map((p) => ({ ...p, ...sheet })) });
  useScene.setState({ currentPageId: scene().pages[0]!.id });
});

describe("the room on a sheet", () => {
  it("is what the margins leave, and there is none on an unbounded page", () => {
    expect(sheetRoom(scene(), scene().pages[0]!.id)).toEqual({ x: 50, y: 40, width: 200, height: 320 });
    expect(sheetRoom(emptyScene("d", "d"), "page1")).toBeNull();
  });

  it("moves a box inside, starts one too large at the edge, and leaves it alone without a room", () => {
    const room = { x: 50, y: 40, width: 200, height: 320 };
    expect(keptIn(room, { x: 0, y: 350, width: 100, height: 100 })).toEqual({ x: 50, y: 260 });
    expect(keptIn(room, { x: -100, y: 90, width: 500, height: 10 })).toEqual({ x: 50, y: 90 });
    expect(keptIn(null, { x: -7, y: 3, width: 500, height: 10 })).toEqual({ x: -7, y: 3 });
  });

  it("pasted words wrap at the margins of a small page", () => {
    const id = pasteTextAt("una frase piuttosto lunga ".repeat(6), { x: 0, y: 100 })!;
    expect(scene().nodes.get(id)).toMatchObject({ x: 50, width: 200 });
  });
});
