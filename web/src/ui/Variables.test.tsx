import { useVariablesDialog } from "@/store/dialogs";
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene, type CollectionLite, type NodeLite, type VariableLite } from "@/store/types";
import { PropertiesPanel } from "@/ui/PropertiesPanel";
import { VariablesDialog } from "@/ui/VariablesDialog";
import { VariablesSection } from "@/ui/VariablesSection";
import {
  MIXED, aliasCandidates, bindingOps, boundVariable, modeOps, newCollection, newVariable, newVariableName, pinnedMode, removeModeOps, variablesOfType, withAlias, withMode, withoutAlias,
} from "@/ui/variableOps";

// A server that accepts and echoes at once, like the other panel tests.
class FakeSync {
  sent: Op[] = [];
  submit(op: Op) {
    this.sent.push(op);
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const rect = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1,
  x: 0, y: 0, width: 10, height: 10, rotation: 0,
  fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});

const THEME: CollectionLite = { id: "theme", name: "Theme", modes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }] };
const BG: VariableLite = { id: "bg", collectionId: "theme", name: "color/bg", type: "color", values: { light: { r: 1, g: 1, b: 1, a: 1 }, dark: { r: 0, g: 0, b: 0, a: 1 } } };
const DIM: VariableLite = { id: "dim", collectionId: "theme", name: "opacity/dim", type: "number", values: { light: 1, dark: 0.4 } };

function install(...nodes: NodeLite[]) {
  const scene = emptyScene("doc-1", "Untitled");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  scene.collections = { theme: THEME };
  scene.variables = { bg: BG, dim: DIM };
  useScene.getState().setScene(scene);
  return useScene.getState().scene!;
}

let sync: FakeSync;
beforeEach(() => {
  sync = new FakeSync();
  useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: [], marquee: null, gesture: null, editingNodeId: null });
  useScene.getState().setSync(sync);
});
afterEach(cleanup);

describe("variableOps", () => {
  it("bindingOps writes one setProps per node that changes and rejects a type mismatch", () => {
    const scene = install(rect("a"), rect("b", { bindings: { "fills.0": "bg" } }));
    const ops = bindingOps(scene, ["a", "b"], "fills.0", "bg");
    expect(ops).toHaveLength(1);                                   // b is already bound
    expect(ops[0].kind.case === "setProps" && ops[0].kind.value.id).toBe("a");
    expect(bindingOps(scene, ["a"], "fills.0", "dim")).toEqual([]); // number var on a color property
    expect(bindingOps(scene, ["a"], "bogus", "bg")).toEqual([]);
    expect(bindingOps(scene, ["b"], "fills.0", null)).toHaveLength(1); // detach
  });

  it("boundVariable / pinnedMode report none, one and mixed", () => {
    const scene = install(rect("a", { bindings: { opacity: "dim" }, modes: { theme: "dark" } }), rect("b"));
    expect(boundVariable(scene, ["a"], "opacity")).toBe("dim");
    expect(boundVariable(scene, ["b"], "opacity")).toBeNull();
    expect(boundVariable(scene, ["a", "b"], "opacity")).toBe(MIXED);
    expect(pinnedMode(scene, ["a"], "theme")).toBe("dark");
    expect(pinnedMode(scene, ["a", "b"], "theme")).toBe(MIXED);
  });

  it("modeOps refuses a mode the collection does not have", () => {
    const scene = install(rect("a"));
    expect(modeOps(scene, ["a"], "theme", "sepia")).toEqual([]);
    expect(modeOps(scene, ["a"], "theme", "dark")).toHaveLength(1);
    expect(modeOps(scene, ["a"], "theme", null)).toEqual([]);      // nothing pinned, nothing to clear
  });

  it("variablesOfType filters by type; new collections, modes and variables are consistent", () => {
    const scene = install(rect("a"));
    expect(variablesOfType(scene, "number").map((v) => v.id)).toEqual(["dim"]);
    const c = withMode(newCollection(scene));
    expect(c.modes).toHaveLength(2);
    const v = newVariable(c, "color", "x");
    expect(Object.keys(v.values)).toEqual(c.modes.map((m) => m.id));
    expect(removeModeOps(c, c.modes[0].id)).toHaveLength(1);
    expect(removeModeOps({ ...c, modes: [c.modes[0]] }, c.modes[0].id)).toEqual([]); // never the last mode
  });
});

describe("aliases in variableOps", () => {
  it("aliasCandidates offers same-type variables that cannot close a cycle, and the alias round-trips to values", () => {
    const sem: VariableLite = withAlias({ id: "sem", collectionId: "theme", name: "sem/bg", type: "color", values: {} }, "bg");
    const scene = install(rect("a"));
    scene.variables = { bg: BG, dim: DIM, sem };
    expect(aliasCandidates(scene, BG).map((v) => v.id)).toEqual([]);          // sem reads bg: it would be a cycle
    expect(aliasCandidates(scene, sem).map((v) => v.id)).toEqual(["bg"]);                      // dim is a number, sem itself is out
    expect(sem.values).toEqual({});
    const flat = withoutAlias(scene, THEME, sem);
    expect(flat.aliasOf).toBeUndefined();
    expect(flat.values).toEqual(BG.values);                                                   // keeps what it resolved to
  });
});

describe("VariablesSection", () => {
  // The section starts closed when nothing is bound; these tests are about its content, so they open it as a person would have.
  beforeEach(() => { localStorage.setItem("od.sections", JSON.stringify({ Variables: false })); });
  afterEach(() => { localStorage.removeItem("od.sections"); });

  it("binds the opacity of the selection to a variable in one undoable gesture, and detaches it", () => {
    install(rect("a"));
    useScene.setState({ selection: ["a"] });
    render(<VariablesSection />);
    fireEvent.change(screen.getByRole("combobox", { name: "Opacity" }), { target: { value: "dim" } });
    expect(useScene.getState().scene!.nodes.at("a").bindings).toEqual({ opacity: "dim" });
    expect(useScene.getState().undoStack).toHaveLength(1);
    useScene.getState().undo();
    expect(useScene.getState().scene!.nodes.at("a").bindings).toBeUndefined();
    useScene.getState().redo();
    fireEvent.change(screen.getByRole("combobox", { name: "Opacity" }), { target: { value: "" } });
    expect(useScene.getState().scene!.nodes.at("a").bindings).toBeUndefined();
  });

  it("only offers variables of the right type, and pins a collection to a mode", () => {
    install(rect("a"));
    useScene.setState({ selection: ["a"] });
    render(<VariablesSection />);
    const opacity = screen.getByRole("combobox", { name: "Opacity" });
    expect(within(opacity).getAllByRole("option").map((o) => o.textContent)).toEqual(["None", DIM.name]);
    expect(within(opacity).getByRole("group")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Theme" }), { target: { value: "dark" } });
    expect(useScene.getState().scene!.nodes.at("a").modes).toEqual({ theme: "dark" });
  });

  it("opens the variables from here when the document has none", () => {
    install(rect("a"));
    const scene = useScene.getState().scene!;
    useScene.getState().setScene({ ...scene, collections: {}, variables: {} });
    useScene.setState({ selection: ["a"] });
    render(<VariablesSection />);
    expect(screen.getByText("No variables yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Variables…" }));
    expect(useVariablesDialog.getState().open).toBe(true);
    act(() => useVariablesDialog.getState().setOpen(false));
  });

  it("with colours only, says where they are chosen", () => {
    const scene = install(rect("a"));
    useScene.getState().setScene({ ...scene, variables: { bg: BG }, collections: { theme: { ...THEME, modes: [THEME.modes[0]!] } } });
    useScene.setState({ selection: ["a"] });
    render(<VariablesSection />);
    if (!screen.queryByText(/^Color variables/)) fireEvent.click(screen.getByRole("button", { name: "Variables" }));
    expect(screen.getByText("Color variables are chosen in Fill and Stroke.")).toBeInTheDocument();
  });

  it("leaves out the properties no variable can be bound to", () => {
    install(rect("a"));
    useScene.setState({ selection: ["a"] });
    render(<VariablesSection />);
    expect(screen.getByRole("combobox", { name: "Opacity" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Visible" })).toBeNull();
  });
});

describe("PropertiesPanel with a bound color", () => {
  it("shows what the variable resolves to, read-only, and the literal once detached", () => {
    install(rect("a", { bindings: { "fills.0": "bg" }, modes: { theme: "dark" } }));
    useScene.setState({ selection: ["a"] });
    render(<PropertiesPanel />);
    // The literal is red; the bound variable is black in dark.
    const fill = screen.getByRole("textbox", { name: "Fill" });
    expect(fill).toHaveValue("#000000");
    expect(fill).toBeDisabled();
    // Detach: the node's own literal is editable and shown again.
    fireEvent.change(screen.getByRole("combobox", { name: "Fill style or variable" }), { target: { value: "" } });
    expect(screen.getByRole("textbox", { name: "Fill" })).toHaveValue("#FF0000");
    expect(screen.getByRole("textbox", { name: "Fill" })).not.toBeDisabled();
  });
});

describe("the menu of shared colours in Fill", () => {
  it("has the variables with the styles; picking one lets go of the other, in one step", () => {
    const scene = install(rect("a"));
    useScene.getState().setScene({ ...scene, paintStyles: { s1: { id: "s1", name: "Brand", paints: [{ r: 0, g: 1, b: 0, a: 1 }] } } });
    useScene.setState({ selection: ["a"] });
    render(<PropertiesPanel />);
    const node = () => useScene.getState().scene!.nodes.at("a");
    const pick = (value: string) => fireEvent.change(screen.getByRole("combobox", { name: "Fill style or variable" }), { target: { value } });
    pick("s1");
    expect(node().fillStyleId).toBe("s1");
    pick("var:bg");
    expect(node().fillStyleId).toBeUndefined();
    expect(node().bindings).toEqual({ "fills.0": "bg" });
    expect(useScene.getState().undoStack).toHaveLength(2);
    // A style made now would keep the colour under the variable, not the one that is seen.
    expect(screen.queryByRole("button", { name: "New style from this" })).toBeNull();
    pick("s1");
    expect(node()).toMatchObject({ fillStyleId: "s1" });
    expect(node().bindings).toBeUndefined();
  });
});

describe("VariablesDialog", () => {
  it("a name left empty goes back to what it was, and a new variable never takes a name in use", () => {
    const scene = install(rect("a"));
    render(<VariablesDialog isOpen onOpenChange={() => {}} />);
    const field = screen.getByRole("textbox", { name: "Variable name color/bg" });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "  " } });
    fireEvent.blur(field);
    expect(field).toHaveValue("color/bg");
    expect(newVariableName("color", [{ ...scene.variables.bg, name: "color/2" }])).toBe("color/3");
    expect(newVariableName("number", [{ ...scene.variables.bg, name: "color/1" }])).toBe("number/1");
  });

  it("the first button makes a variable, ready to be given its colour; following another waits for another", () => {
    install(rect("a"));
    useScene.getState().setScene({ ...useScene.getState().scene!, collections: {}, variables: {} });
    render(<VariablesDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "New color variable" }));
    expect(Object.values(useScene.getState().scene!.variables).map((v) => v.type)).toEqual(["color"]);
    expect(useScene.getState().undoStack).toHaveLength(1);
    expect(screen.queryByRole("columnheader", { name: "Alias of" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Variable name color/1" }));
    expect(screen.getByRole("columnheader", { name: "Value" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Color" }));
    expect(screen.getByRole("columnheader", { name: "Alias of" })).toBeInTheDocument();
  });

  it("offers a yes or no in words, and says which one it is", () => {
    install();
    render(<VariablesDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Yes or no" }));
    const box = within(screen.getByRole("table")).getAllByRole("checkbox")[0]!;
    const word = () => box.closest("label")!.textContent;
    const before = word();
    expect(["Yes", "No"]).toContain(before);
    fireEvent.click(box);
    expect(word()).toBe(before === "Yes" ? "No" : "Yes");
  });

  it("creates a collection, a variable and a mode, then deletes the collection", () => {
    install(rect("a"));
    useScene.getState().setScene({ ...useScene.getState().scene!, collections: {}, variables: {} });
    render(<VariablesDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "New color variable" }));
    fireEvent.click(screen.getByRole("button", { name: /^Delete variable/ }));
    const st = () => useScene.getState().scene!;
    expect(Object.keys(st().collections)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Add mode" }));
    expect(Object.values(st().collections)[0].modes).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Color" }));
    const v = Object.values(st().variables)[0];
    expect(v.type).toBe("color");
    expect(Object.keys(v.values)).toHaveLength(2);                 // one value per mode, the second mode already existed
    fireEvent.click(screen.getByRole("button", { name: "Add mode" }));
    expect(Object.values(st().collections)[0].modes).toHaveLength(3);
    expect(Object.keys(Object.values(st().variables)[0].values)).toHaveLength(2); // the new mode has no value: it resolves to the default's
    fireEvent.click(screen.getByRole("button", { name: "Delete collection" }));
    expect(Object.keys(st().collections)).toHaveLength(0);
    expect(Object.keys(st().variables)).toHaveLength(0);
  });
});
