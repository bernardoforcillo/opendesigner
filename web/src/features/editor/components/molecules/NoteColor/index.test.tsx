import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NoteColor } from "@features/editor/components/molecules/NoteColor";
import { SelectionColors } from "@features/editor/components/molecules/SelectionColors";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const YELLOW = { r: 1, g: 0.92, b: 0.45, a: 1 }, EDGE = { r: 0.85, g: 0.782, b: 0.3825, a: 1 };
const node = (id: string, parentId: string, name: string, kind: NodeLite["kind"], over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: id, name, kind, x: 0, y: 0, width: 160, height: 160, visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, ...over,
});
const note = (at: string) => [
  node(at, "page1", "Sticky note", "group"),
  node(`${at}b`, at, "Sticky", "rect", { fills: [YELLOW], strokes: [{ color: EDGE, weight: 1, align: "center" }] }),
  node(`${at}t`, at, "Sticky text", "text", { x: 12, y: 12, fills: [{ r: 0, g: 0, b: 0, a: 1 }], text: { content: "Hi", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" } } }),
];
function install(selection: string[]) {
  const scene = emptyScene("d", "Doc");
  for (const n of [...note("1"), ...note("2"), node("r", "page1", "Box", "rect", { fills: [YELLOW] })]) scene.nodes = scene.nodes.set(n.id, n);
  useScene.getState().setScene(scene);
  useScene.getState().setSync(null);
  useScene.setState({ selection, gesture: null, undoStack: [] });
}
const box = (id: string) => useScene.getState().scene!.nodes.at(id);
afterEach(cleanup);

describe("NoteColor", () => {
  it("recolours the paper and the edge of every selected note, in one undo step", () => {
    install(["1", "2t"]); // a note, and the words of another
    render(<NoteColor />);
    expect(screen.getByRole("button", { name: "Sticky color yellow" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Sticky color pink" }));
    for (const id of ["1b", "2b"]) {
      expect(box(id).fills[0]!.b).toBeCloseTo(0.82);
      expect(box(id).strokes[0]).toMatchObject({ weight: 1 });
      expect(box(id).strokes[0]!.color.b).toBeCloseTo(0.697);
    }
    expect(box("1t").fills[0]).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(useScene.getState().undoStack).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Sticky color pink" })).toHaveAttribute("aria-pressed", "true");
  });

  it("stands in for the list of the note's colours, and is not there for other things", () => {
    install(["1"]);
    const { container, unmount } = render(<SelectionColors />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    install(["1", "r"]);
    expect(render(<NoteColor />).container).toBeEmptyDOMElement();
  });
});
