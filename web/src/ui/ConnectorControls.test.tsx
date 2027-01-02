// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { nodesOf } from "@/store/nodeMap";
import { emptyScene } from "@/store/types";
import type { NodeLite } from "@/store/types";
import { contextMenuEntries } from "@/ui/contextMenuItems";
import { PropertiesPanel } from "@/ui/PropertiesPanel";
import { ConnectorControls } from "@/ui/ConnectorControls";

afterEach(cleanup);

const sync = {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  },
};

const rect = (id: string, x: number): NodeLite => ({
  id, parentId: "page1", orderKey: `a${id}`, name: id, visible: true, opacity: 1, x, y: 0, width: 50, height: 30, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
});

describe("ConnectorControls", () => {
  it("connects two selected nodes, then edits the connector", () => {
    useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: [], gesture: null, sync: null });
    useScene.getState().setScene({ ...emptyScene("d", "t"), nodes: nodesOf({ a: rect("a", 0), b: rect("b", 200) }) });
    useScene.setState({ sync: sync as never, selection: ["a", "b"] });
    const { container } = render(<ConnectorControls />);
    // Made from the right-click menu: two objects selected offer no row of their own in the panel.
    expect(container).toBeEmptyDOMElement();
    const entry = contextMenuEntries(useScene.getState().scene!, ["a", "b"]).find((e) => "id" in e && e.id === "connect") as { onSelect: () => void };
    act(() => entry.onSelect());
    const sel = useScene.getState().selection;
    expect(sel).toHaveLength(1);
    const made = useScene.getState().scene!.nodes.at(sel[0])!;
    expect(made.meta?.["connector.from"]).toBe("a");
    fireEvent.click(screen.getByRole("button", { name: "Elbow" }));
    expect(useScene.getState().scene!.nodes.at(sel[0])!.meta?.["connector.route"]).toBe("elbow");
  });

  it("an arrow has no position, size or fill to type: it follows the layers it joins, until one is gone", () => {
    const arrow: NodeLite = { ...rect("c", 50), kind: "vector", name: "a → b", strokes: [], vector: { subpaths: [] }, meta: { "connector.from": "a", "connector.to": "b" } };
    useScene.getState().setScene({ ...emptyScene("d", "t"), nodes: nodesOf({ a: rect("a", 0), b: rect("b", 200), c: arrow }) });
    useScene.setState({ sync: sync as never, selection: ["c"], gesture: null });
    render(<PropertiesPanel />);
    for (const name of ["Layout", "Fill"]) expect(screen.queryByText(name)).toBeNull();
    expect(screen.getByText("Stroke")).toBeInTheDocument();
    cleanup();
    // The heads are in "Connector"; the stroke's own pair shows only to take off one that is there.
    const line: NodeLite["strokes"][number] = { color: { r: 0, g: 0, b: 0, a: 1 }, weight: 2, align: "center" };
    const withStroke = (stroke: typeof line) => {
      const v = { subpaths: [{ closed: false, anchors: [0, 9].map((x) => ({ x, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 })) }] };
      useScene.getState().setScene({ ...emptyScene("d", "t"), nodes: nodesOf({ a: rect("a", 0), b: rect("b", 200), c: { ...arrow, vector: v, strokes: [stroke] } }) });
      useScene.setState({ selection: ["c"] });
      render(<PropertiesPanel />);
    };
    withStroke(line);
    expect(screen.getByRole("button", { name: "Both" })).toBeInTheDocument();
    expect(screen.queryByLabelText("End")).toBeNull();
    cleanup();
    withStroke({ ...line, endCap: "circle" });
    expect(screen.getByLabelText("End")).toBeInTheDocument();
    cleanup();
    useScene.getState().setScene({ ...emptyScene("d", "t"), nodes: nodesOf({ a: rect("a", 0), c: arrow }) });
    useScene.setState({ selection: ["c"] });
    render(<PropertiesPanel />);
    expect(screen.getByText("Layout")).toBeInTheDocument();
  });
});
