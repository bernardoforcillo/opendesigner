import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LayerPropertyControls } from "@features/editor/components/molecules/LayerPropertyControls";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import { toggleLayerPropertyOps } from "@/tools/layerProperty";

const box = (id: string, parentId: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: "a0", name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const sc = () => useScene.getState().scene!;
const props = () => sc().components.c1!.properties ?? [];
const names = () => screen.getAllByRole("checkbox").map((c) => c.closest("label")!.textContent);

describe("LayerPropertyControls", () => {
  afterEach(cleanup);
  beforeEach(() => {
    const s = emptyScene("d", "t");
    s.nodes = s.nodes.set("btn", box("btn", "page1", { kind: "frame" }))
      .set("label", box("label", "btn", { kind: "text", text: { content: "Buy", style: { fontSize: 16 } } as NodeLite["text"] }))
      .set("icon", box("icon", "btn")).set("loose", box("loose", "page1"));
    s.components = { c1: { name: "Button", rootNodeId: "btn" } };
    useScene.setState({ gesture: null, sync: null, undoStack: [], redoStack: [] });
    useScene.getState().setScene(s);
    useScene.setState({ selection: ["label"] });
  });

  it("is only for a layer inside a main component", () => {
    for (const id of ["btn", "loose"]) {
      useScene.setState({ selection: [id] });
      render(<LayerPropertyControls />);
      expect(screen.queryByRole("group")).toBeNull();
      cleanup();
    }
  });

  it("one click lets the instances change the text, and another takes it back", () => {
    render(<LayerPropertyControls />);
    expect(names()).toEqual(["Text", "Show / hide"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Text/ }));
    expect(props()).toMatchObject([{ name: "label", type: "text", defaultValue: "Buy", targetNodeIds: ["label"] }]);
    expect(names()[0]).toBe("Textlabel");
    fireEvent.click(screen.getByRole("checkbox", { name: /^Text/ }));
    expect(props()).toEqual([]);
    expect(useScene.getState().undoStack).toHaveLength(2);
  });

  it("offers what fits the layer, and never takes a name in use", () => {
    render(<LayerPropertyControls />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Show/ }));
    cleanup();
    useScene.setState({ scene: { ...sc(), nodes: sc().nodes.set("icon", { ...sc().nodes.at("icon"), name: "label" }) }, selection: ["icon"] });
    render(<LayerPropertyControls />);
    expect(names()).toEqual(["Show / hide"]);
    expect(toggleLayerPropertyOps(sc(), "c1", sc().nodes.at("icon"), "boolean", "Show label").map((o) => (o.kind.value as unknown as { properties: { name: string }[] }).properties.map((p) => p.name)))
      .toEqual([["Show label", "Show label 2"]]);
  });

  it("a property that also drives another layer stays for that one", () => {
    useScene.setState({ scene: { ...sc(), components: { c1: { ...sc().components.c1!, properties: [{ name: "All", type: "boolean", defaultValue: "true", targetNodeIds: ["label", "icon"] }] } } } });
    render(<LayerPropertyControls />);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Show/ }));
    expect(props()).toMatchObject([{ name: "All", targetNodeIds: ["icon"] }]);
  });
});
