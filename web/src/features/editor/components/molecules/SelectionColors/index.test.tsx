import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SelectionColors } from "@features/editor/components/molecules/SelectionColors";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const blue = { r: 0, g: 0, b: 1, a: 1 }, white = { r: 1, g: 1, b: 1, a: 1 };
const node = (id: string, parentId: string, over: Partial<NodeLite>): NodeLite => ({
  id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0,
  fills: [blue], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
function install(selection: string[]) {
  const s = emptyScene("d", "d");
  for (const n of [node("s1", "page1", { kind: "frame", fills: [white] }), node("b1", "s1", {}), node("s2", "page1", { kind: "frame", fills: [white] }), node("b2", "s2", {})]) s.nodes = s.nodes.set(n.id, n);
  useScene.getState().setScene(s);
  useScene.getState().setSync(null);
  useScene.setState({ selection, gesture: null, undoStack: [] });
}
afterEach(cleanup);

describe("SelectionColors", () => {
  it("changes a colour of the selected screens everywhere, in one undo step", async () => {
    install(["s1", "s2"]);
    render(<SelectionColors />);
    const field = screen.getByRole("textbox", { name: "Color #0000FF" });
    const user = userEvent.setup();
    await user.clear(field);
    await user.type(field, "ff0000{Enter}");
    const at = (id: string) => useScene.getState().scene!.nodes.at(id).fills[0];
    expect([at("b1"), at("b2")]).toEqual([{ r: 1, g: 0, b: 0, a: 1 }, { r: 1, g: 0, b: 0, a: 1 }]);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("is not there for a layer inside a screen, which has its own Fill", () => {
    install(["b1"]);
    const { container } = render(<SelectionColors />);
    expect(container).toBeEmptyDOMElement();
  });
});
