import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SelectionFonts } from "@features/editor/components/molecules/SelectionFonts";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const style = { fontFamily: "", fontSize: 16, fontWeight: "700", lineHeight: 1.2, align: "left" as const };
const node = (id: string, parentId: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 20, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content: id, style }, ...over,
});
function install(selection: string[]) {
  const s = emptyScene("d", "d");
  s.fonts = { f: { id: "f", family: "Brand", weight: "400", style: "normal", assetHash: "h" } };
  s.textStyles = { st: { id: "st", name: "Title", style } };
  for (const n of [
    node("screen", "page1", { kind: "frame", text: undefined }), node("a", "screen"), node("b", "screen", { text: { content: "b", style: { ...style, fontFamily: "Inter, sans-serif" } } }),
    node("serif", "screen", { text: { content: "s", style: { ...style, fontFamily: "Georgia, serif" } } }), node("shared", "screen", { textStyleId: "st" }),
  ]) s.nodes = s.nodes.set(n.id, n);
  useScene.getState().setScene(s);
  useScene.getState().setSync(null);
  useScene.setState({ selection, gesture: null, undoStack: [] });
}
afterEach(cleanup);

describe("SelectionFonts", () => {
  it("gives an uploaded font to every text of a screen that had another, in one undo step", () => {
    install(["screen"]);
    render(<SelectionFonts />);
    expect(screen.getAllByRole("combobox")).toHaveLength(2);
    fireEvent.change(screen.getByRole("combobox", { name: "Font Inter" }), { target: { value: "Brand" } });
    const font = (id: string) => useScene.getState().scene!.nodes.at(id).text!.style;
    expect([font("a"), font("b")].map((s) => s.fontFamily)).toEqual(["Brand", "Brand"]);
    expect(font("a")).toMatchObject({ fontSize: 16, fontWeight: "700" });
    expect(font("serif").fontFamily).toBe("Georgia, serif");
    // The text that wears a shared style keeps it: the style is where its font is changed.
    expect(useScene.getState().scene!.nodes.at("shared").textStyleId).toBe("st");
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("leaves texts alone to their own section", () => {
    install(["a", "b"]);
    const { container } = render(<SelectionFonts />);
    expect(container).toBeEmptyDOMElement();
  });
});
