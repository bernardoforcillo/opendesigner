import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ComponentWindow } from "@/ui/ComponentDialog";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MainComponentControls } from "@features/editor/components/molecules/MainComponentControls";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const box = (id: string, parentId: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: "a0", name: id, visible: true, opacity: 1, x: 10, y: 20, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
});
const sc = () => useScene.getState().scene!;
const chosen = () => useScene.getState().selection[0]!;
const compOf = (root: string) => Object.values(sc().components).find((c) => c.rootNodeId === root)!;
const field = () => screen.getByRole("textbox", { name: "Variant of this variant" }) as HTMLInputElement;
const type = (value: string) => { fireEvent.change(field(), { target: { value } }); fireEvent.blur(field()); };
const add = () => fireEvent.click(screen.getByRole("button", { name: "Add variant" }));

describe("MainComponentControls", () => {
  afterEach(cleanup);
  beforeEach(() => {
    const s = emptyScene("d", "t");
    s.pages = [{ id: "p1", name: "One" }];
    s.nodes = s.nodes.set("btn", box("btn", "p1")).set("label", box("label", "btn", { kind: "rect", x: 5, y: 5, width: 20, height: 10 })).set("loose", box("loose", "p1"));
    s.components = { c1: { name: "Button", rootNodeId: "btn" } };
    useScene.setState({ gesture: null, sync: null, undoStack: [], redoStack: [] });
    useScene.getState().setScene(s);
    useScene.setState({ currentPageId: "p1", selection: ["btn"] });
  });

  it("is only for a main component", () => {
    useScene.setState({ selection: ["loose"] });
    render(<MainComponentControls />);
    expect(screen.queryByRole("button", { name: "Add variant" })).toBeNull();
  });

  // It took a set, an axis, a free option and then the copy, each with its own button.
  it("one click makes a variant beside the original, selected, in one undo step", () => {
    render(<MainComponentControls />);
    add();
    expect(sc().nodes.at(chosen())).toMatchObject({ x: 150, y: 20, name: "Button Variant 2" });
    expect(compOf(chosen()).variant).toEqual({ Variant: "Variant 2" });
    expect(compOf("btn")).toMatchObject({ setId: compOf(chosen()).setId, variant: { Variant: "Default" } });
    expect(useScene.getState().undoStack).toHaveLength(1);
    const made = chosen();
    act(() => useScene.getState().undo());
    expect(sc().nodes.get(made)).toBeUndefined();
    expect(compOf("btn").setId).toBeUndefined();
    act(() => useScene.getState().redo());
    expect(sc().nodes.at(made)).toMatchObject({ x: 150 });
    expect(compOf(made)).toMatchObject({ setId: compOf("btn").setId, variant: { Variant: "Variant 2" } });
    // from the first again: the third goes after the second, not on top of it
    useScene.setState({ selection: ["btn"] });
    cleanup();
    render(<MainComponentControls />);
    add();
    expect(sc().nodes.at(chosen())).toMatchObject({ x: 290, name: "Button Variant 3" });
  });

  it("names the variant where it is selected", () => {
    render(<MainComponentControls />);
    add();
    type("Hover");
    expect(compOf(chosen()).variant).toEqual({ Variant: "Hover" });
    expect(Object.values(sc().componentSets)[0]!.axes).toEqual([{ name: "Variant", options: ["Default", "Hover"] }]);
    type("Default");
    expect(screen.getByRole("status")).toHaveTextContent("another variant already has that combination");
    expect(field().value).toBe("Hover");
  });

  it("its window stays open when something else is selected", () => {
    useScene.setState({ selection: [Object.values(useScene.getState().scene!.components)[0]!.rootNodeId] });
    render(<><MainComponentControls /><ComponentWindow /></>);
    fireEvent.click(screen.getByRole("button", { name: "Variants and properties…" }));
    act(() => useScene.setState({ selection: [] }));
    expect(screen.queryByRole("button", { name: "Variants and properties…" })).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
