import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { within, act, render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import { AutoLayoutControls, WrapInAutoLayoutButton } from "@/ui/AutoLayoutControls";
import { applyOp } from "@/store/applyOp";
import { createTableOps, readTable } from "@/tools/tableOps";
import { useLanguage } from "@/i18n";
import { LayoutRelationControls } from "@/ui/LayoutRelationControls";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const base = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1,
  x: 0, y: 0, width: 200, height: 100, rotation: 0, fills: [], strokes: [],
  kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});

function install(grid: boolean) {
  const scene = emptyScene("doc-1", "Untitled");
  const al = { direction: "horizontal" as const, spacing: 8, paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, mainAlign: "start" as const, crossAlign: "start" as const, hugWidth: false, hugHeight: false };
  scene.nodes = scene.nodes.set("f", base("f", { kind: "frame", autoLayout: grid ? { ...al, mode: "grid", columns: [{ kind: "fixed", size: 50 }, { kind: "fr", size: 1 }], rows: [{ kind: "hug", size: 0 }] } : al }));
  scene.nodes = scene.nodes.set("a", base("a", { parentId: "f", width: 20, height: 10 }));
  useScene.getState().setScene(scene);
}

const run = (build: Parameters<React.ComponentProps<typeof AutoLayoutControls>["run"]>[0]) => {
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(build(store.selection));
};

beforeEach(() => {
  useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: ["f"], marquee: null, gesture: null, editingNodeId: null });
  useScene.getState().setSync(new FakeSync());
});
afterEach(cleanup);

describe("Auto layout panel, grid mode", () => {
  it("switches a flex layout to a grid with the mode buttons", async () => {
    install(false);
    render(<AutoLayoutControls run={run} />);
    expect(screen.queryByRole("combobox", { name: "Column 1 kind" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Grid" }));
    expect(useScene.getState().scene!.nodes.at("f").autoLayout).toMatchObject({ mode: "grid", columns: [{ kind: "fr" }, { kind: "fr" }] });
    expect(screen.getByRole("combobox", { name: "Column 2 kind" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Direction" })).toBeNull();
  });

  it("edits, adds and removes tracks", async () => {
    install(true);
    const user = userEvent.setup();
    render(<AutoLayoutControls run={run} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Row 1 kind" }), { target: { value: "fixed" } });
    expect(useScene.getState().scene!.nodes.at("f").autoLayout!.rows).toEqual([{ kind: "fixed", size: 0 }]);
    await user.click(screen.getByRole("button", { name: "Add column" }));
    expect(useScene.getState().scene!.nodes.at("f").autoLayout!.columns).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Remove column 1" }));
    expect(useScene.getState().scene!.nodes.at("f").autoLayout!.columns).toEqual([{ kind: "fr", size: 1 }, { kind: "fr", size: 1 }]);
    expect(useScene.getState().undoStack).toHaveLength(3);
  });
});

describe("Grid cell section", () => {
  it("shows for a child of a grid and writes the cell", () => {
    install(true);
    useScene.setState({ selection: ["a"] });
    render(<LayoutRelationControls />);
    const column = screen.getByRole("textbox", { name: "Column" });
    fireEvent.change(column, { target: { value: "2" } });
    fireEvent.blur(column);
    expect(useScene.getState().scene!.nodes.at("a").gridCell).toEqual({ column: 2 });
  });

  it("offers an instance no size of its own, except to turn off one it already has", () => {
    install(false);
    const s = useScene.getState().scene!;
    const a = s.nodes.at("a")!;
    const put = (over: Partial<NodeLite>) => useScene.setState({ scene: { ...s, nodes: s.nodes.set("a", { ...a, kind: "instance", instance: { componentId: "c", overrides: [] }, ...over }) }, selection: ["a"] });
    put({});
    const { rerender } = render(<LayoutRelationControls />);
    expect(screen.getByRole("combobox", { name: "Layout position" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Width sizing" })).toBeNull();
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    act(() => put({ layoutSizingX: "fill" }));
    rerender(<LayoutRelationControls />);
    expect(screen.getByRole("combobox", { name: "Width sizing" })).toBeInTheDocument();
  });

  it("is absent in a flex layout", () => {
    install(false);
    useScene.setState({ selection: ["a"] });
    render(<LayoutRelationControls />);
    expect(screen.queryByText("Grid cell")).toBeNull();
  });
});

describe("Auto layout panel, flex mode", () => {
  const layout = () => useScene.getState().scene!.nodes.at("f").autoLayout!;
  const names = (group: string) => within(screen.getByRole("group", { name: group })).getAllByRole("button").map((b) => b.textContent);

  it("pads with two numbers while facing sides agree, and with four on request", async () => {
    install(false);
    const user = userEvent.setup();
    render(<AutoLayoutControls run={run} />);
    const across = within(screen.getByRole("group", { name: "Padding" })).getByRole("textbox", { name: "Horizontal" });
    await user.clear(across);
    await user.type(across, "16{Enter}");
    expect(layout()).toMatchObject({ paddingLeft: 16, paddingRight: 16, paddingTop: 0, paddingBottom: 0 });
    expect(useScene.getState().undoStack).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Each side" }));
    const left = screen.getByRole("textbox", { name: "Left" });
    await user.clear(left);
    await user.type(left, "4{Enter}");
    expect(layout()).toMatchObject({ paddingLeft: 4, paddingRight: 16 });
    expect(screen.queryByRole("button", { name: "Each side" })).toBeNull();
  });

  it("aligns by the axis one sees, whichever way the children run; baselines only in a row", async () => {
    install(false);
    const user = userEvent.setup();
    render(<AutoLayoutControls run={run} />);
    expect(names("Horizontal alignment")).toEqual(["Start", "Center", "End", "Distributed"]);
    expect(names("Vertical alignment")).toEqual(["Start", "Center", "End", "Baseline"]);
    await user.click(within(screen.getByRole("group", { name: "Horizontal alignment" })).getByRole("button", { name: "End" }));
    expect(layout()).toMatchObject({ mainAlign: "end", crossAlign: "start" });
    await user.click(within(screen.getByRole("group", { name: "Direction" })).getByRole("button", { name: "Vertical" }));
    expect(names("Horizontal alignment")).toEqual(["Start", "Center", "End"]);
    expect(names("Vertical alignment")).toEqual(["Start", "Center", "End", "Distributed"]);
    await user.click(within(screen.getByRole("group", { name: "Horizontal alignment" })).getByRole("button", { name: "Center" }));
    expect(layout()).toMatchObject({ mainAlign: "end", crossAlign: "center" });
  });
});

describe("Auto layout panel in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("Italian: the grid's tracks, gaps, padding and alignments", () => {
    act(() => { useLanguage.getState().set("it"); });
    install(true);
    render(<AutoLayoutControls run={run} />);
    expect(screen.getByText("Layout automatico")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aggiungi colonna" })).toBeInTheDocument();
    const kind = screen.getByRole("combobox", { name: "Tipo della colonna 2" }) as HTMLSelectElement;
    expect([...kind.options].map((o) => o.textContent)).toEqual(["Fisso", "Adatta", "Frazione"]);
    expect([...kind.options].map((o) => o.value)).toEqual(["fixed", "hug", "fr"]);
    expect(screen.getByText("Colonna 1")).toBeInTheDocument();
    expect(screen.getByText("Riga 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rimuovi la riga 1" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Spazio tra colonne" })).toBeInTheDocument();
    expect(screen.getByText("Spaziatura interna")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Allineamento orizzontale" })).toBeInTheDocument();
  });

  it("Italian: a flex layout's direction, wrap and hug", () => {
    act(() => { useLanguage.getState().set("it"); });
    install(false);
    render(<AutoLayoutControls run={run} />);
    expect(screen.getByRole("group", { name: "Direzione" })).toBeInTheDocument();
    expect(screen.getByLabelText("A capo")).not.toBeChecked();
    expect(screen.getByLabelText("Adatta la larghezza")).not.toBeChecked();
  });
});

describe("WrapInAutoLayoutButton", () => {
  it("is offered for an ordinary layer and not for a table's cell, which stays in its grid", () => {
    const start = emptyScene("doc-1", "Untitled");
    const made = createTableOps(start, "page1", 0, 0, 2, 2, 100, 28, 1)!;
    let scene = made.ops.reduce(applyOp, start);
    scene = { ...scene, nodes: scene.nodes.set("a", base("a")) };
    useScene.getState().setScene(scene);
    useScene.setState({ selection: ["a"] });
    render(<WrapInAutoLayoutButton />);
    expect(screen.getByRole("button", { name: /Add auto layout/ })).toBeInTheDocument();
    act(() => useScene.setState({ selection: [readTable(scene, made.selection[0]!)!.cells.get("1,1")!.text!.id] }));
    expect(screen.queryByRole("button", { name: /Add auto layout/ })).toBeNull();
  });
});
