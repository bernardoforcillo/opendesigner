import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WrapControls } from "@/ui/TextLayoutControls";
import { ObjectStyleControls } from "@/ui/GraphicsControls";
import { ThreadControls } from "@/ui/ThreadControls";
import { useFlowUi } from "@/store/flowUi";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import type { NodeLite, Vertical } from "@/store/types";
import { panelShows } from "@/verticals";
import { PropertiesPanel } from "@features/editor/components/organisms/PropertiesPanel";

const rect: NodeLite = {
  id: "r", parentId: "page1", orderKey: "a0", name: "r", visible: true, opacity: 1, x: 0, y: 0, width: 50, height: 50, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
};
const text: NodeLite = {
  ...rect, id: "t", kind: "text",
  text: { content: "Hello", style: { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 0, align: "left" } },
};

function install(vertical: Vertical | undefined, node: NodeLite) {
  const scene = emptyScene("d", "d");
  if (vertical && vertical !== "product") scene.settings = { vertical };
  scene.nodes = scene.nodes.set(node.id, node);
  useScene.getState().setScene(scene);
  useScene.setState({ selection: [node.id], gesture: null, editingNodeId: null });
}

// The page-layout sections belong to a book. On a screen design they are noise, so the product and design
// verticals leave them out -- unless the selection already uses one, which must never be hidden.
describe("properties panel sections per vertical", () => {
  afterEach(cleanup);

  it("with nothing selected the panel offers the exports of the whole document", () => {
    install(undefined, rect);
    useScene.setState({ selection: [] });
    const { unmount } = render(<PropertiesPanel />);
    const box = screen.getByRole("region", { name: "Export the document" });
    expect(box).toHaveTextContent("PDF");
    expect(box).not.toHaveTextContent("EPUB"); // a book format: not on a screen design
    // An app comes home as code: the button leads to Develop, where it is chosen and taken.
    fireEvent.click(screen.getByRole("button", { name: "Get the code" }));
    expect(useFlowUi.getState().mode).toBe("dev");
    useFlowUi.getState().setMode("design");
    unmount();
    // With a layer selected the Export section exports that layer: the document's exports sit under it.
    install(undefined, rect);
    const selected = render(<PropertiesPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("region", { name: "Export the document" })).toBeInTheDocument();
    selected.unmount();
    install("publishing", rect);
    useScene.setState({ selection: [] });
    render(<PropertiesPanel />);
    expect(screen.getByRole("region", { name: "Export the document" })).toHaveTextContent("EPUB");
    expect(screen.queryByRole("button", { name: "Get the code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "PNG" })).toBeNull();
    cleanup();
    // A poster is asked for as an image before anything else.
    install("design", rect);
    useScene.setState({ selection: [] });
    render(<PropertiesPanel />);
    expect(screen.getByRole("button", { name: "PNG" })).toBeInTheDocument();
    // Nothing drawn yet, nothing to take away.
    act(() => useScene.getState().setScene(emptyScene("d", "d")));
    expect(screen.queryByRole("region", { name: "Export the document" })).toBeNull();
  });

  it("publishing offers the page-layout sections, product and design do not", () => {
    for (const id of ["text-wrap", "object-style", "text-thread", "cmyk"]) {
      expect(panelShows("publishing", id)).toBe(true);
      expect(panelShows("product", id)).toBe(false);
      expect(panelShows("design", id)).toBe(false);
    }
  });

  it("a rectangle in a product document shows neither text wrap nor object style", () => {
    install(undefined, rect);
    expect(render(<WrapControls />).container).toBeEmptyDOMElement();
    expect(render(<ObjectStyleControls />).container).toBeEmptyDOMElement();
  });

  it("the same rectangle in a book shows both", () => {
    install("publishing", rect);
    render(<WrapControls />);
    render(<ObjectStyleControls />);
    expect(screen.getByRole("checkbox", { name: "Wrap text around this object" })).toBeInTheDocument();
    // No style yet: nothing to choose, so the button alone; then the menu, on the style just made.
    expect(screen.queryByRole("combobox", { name: "Object style" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New style from this" }));
    expect(screen.getByRole("combobox", { name: "Object style" })).not.toHaveValue("");
  });

  it("a plain text in a product document has no thread controls; a text set in columns keeps them", () => {
    install(undefined, text);
    const first = render(<ThreadControls />);
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    install("publishing", text);
    render(<ThreadControls />);
    expect(screen.getByRole("button", { name: "Add next frame" })).toBeInTheDocument();
  });

  it("the CMYK read-out of a fill is for print: a book or a CMYK document shows it, a screen design does not", async () => {
    const { PropertiesPanel } = await import("@/ui/PropertiesPanel");
    install(undefined, rect);
    const screenDoc = render(<PropertiesPanel />);
    expect(screen.queryByRole("button", { name: "CMYK" })).toBeNull();
    screenDoc.unmount();
    install("publishing", rect);
    const book = render(<PropertiesPanel />);
    expect(screen.getByRole("button", { name: "CMYK" })).toBeInTheDocument();
    book.unmount();
    install(undefined, rect);
    useScene.getState().setScene({ ...useScene.getState().scene!, settings: { colorMode: "cmyk" } });
    useScene.setState({ selection: [rect.id] });
    render(<PropertiesPanel />);
    expect(screen.getByRole("button", { name: "CMYK" })).toBeInTheDocument();
  });

  it("an object that already wraps text keeps the control in any vertical, so it can be turned off", () => {
    install(undefined, { ...rect, meta: { "wrap.mode": "box" } });
    render(<WrapControls />);
    const box = screen.queryByRole("checkbox", { name: "Wrap text around this object" });
    expect(box).toBeInTheDocument();
    expect(box).toBeChecked();
  });
});
