import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { ControlPanel } from "@/ui/shell/ControlPanel";
import { StatusBar } from "@/ui/shell/StatusBar";
import { ToolDock } from "@/ui/shell/ToolDock";
import { GEOMETRY_FIELDS, numericOps } from "@/ui/PropertiesPanel";
import { useScene } from "@/store/store";
import { applyOp } from "@/store/applyOp";
import { createTableOps, readTable } from "@/tools/tableOps";
import { useAccess } from "@/rpc/access";
import { useGuidesView } from "@/store/guidesView";
import { useSpreadView } from "@/store/spread";
import { NodeMap } from "@/store/nodeMap";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const sheet = { width: 400, height: 600 };
const rect = (id: string, x: number): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x, y: 20, width: 100, height: 50, rotation: 0,
  fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
});
const book = (): SceneState => ({
  ...emptyScene("d", "Book"),
  settings: { vertical: "publishing" },
  pages: [
    { id: "page1", name: "Cover", ...sheet },
    { id: "m1", name: "A-Master", isMaster: true, ...sheet },
    { id: "p2", name: "Chapter", masterId: "m1", ...sheet },
  ],
  nodes: NodeMap.from({ a: rect("a", 10), b: rect("b", 30) }),
});

function install(scene: SceneState) {
  useScene.getState().setScene(scene);
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ currentPageId: "page1", selection: [], gesture: null, undoStack: [], redoStack: [], camera: { x: 0, y: 0, zoom: 1 } });
}
afterEach(cleanup);
beforeEach(() => install(book()));

describe("ControlPanel", () => {
  it("has no fields with nothing selected", () => {
    render(<ControlPanel />);
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("a table's cell has no position or size to type: its table places it", () => {
    const base = useScene.getState().scene!;
    const made = createTableOps(base, "page1", 20, 30, 2, 2, 100, 28, 1)!;
    useScene.getState().setScene(made.ops.reduce(applyOp, base));
    const cell = readTable(useScene.getState().scene!, made.selection[0]!)!.cells.get("1,1")!.rect!;
    useScene.setState({ selection: [cell.id] });
    render(<ControlPanel />);
    for (const name of ["X", "Y", "W", "H"]) expect(screen.queryByRole("textbox", { name })).toBeNull();
    // The table itself can be moved; its sides are its columns and rows, and are only read here.
    act(() => useScene.setState({ selection: [cell.parentId] }));
    expect(screen.getByRole("textbox", { name: "X" })).toBeEnabled();
    for (const name of ["W", "H"]) {
      expect(screen.getByRole("textbox", { name })).toBeDisabled();
      expect(Number((screen.getByRole("textbox", { name }) as HTMLInputElement).value)).toBeGreaterThan(0);
    }
  });

  it("an object anchored in a text shows where the text puts it, and takes a size but no position", () => {
    const base = useScene.getState().scene!;
    const a = base.nodes.get("a")!;
    const style = { fontFamily: "", fontSize: 10, fontWeight: "", lineHeight: 1, align: "left" as const };
    const nodes = base.nodes.set("pic12345", { ...a, id: "pic12345", kind: "rect", text: undefined, x: 900, y: 900, width: 50, height: 40 })
      .set("story", { ...a, id: "story", kind: "text", x: 40, y: 100, width: 300, height: 200, text: { content: "[@pic12345] after", style } });
    useScene.getState().setScene({ ...base, nodes });
    useScene.setState({ selection: ["pic12345"] });
    render(<ControlPanel />);
    expect(screen.getByRole("textbox", { name: "X" })).toHaveValue("40");
    for (const name of ["X", "Y"]) expect(screen.getByRole("textbox", { name })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "W" })).toBeEnabled();
    const [x, , w] = GEOMETRY_FIELDS;
    expect(numericOps(["pic12345", "a"], x, 5)).toHaveLength(1);
    expect(numericOps(["pic12345", "a"], w, 5)).toHaveLength(2);
  });

  it("someone who cannot edit reads the geometry in fields that take no input", () => {
    useScene.setState({ selection: ["a"] });
    useAccess.setState({ role: "view" });
    try {
      render(<ControlPanel />);
      const x = screen.getByLabelText("X");
      expect(x).toHaveValue("10");
      expect(x.closest("[inert]")).not.toBeNull();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("shows the geometry of the selection and writes a typed value as one undo step", () => {
    useScene.setState({ selection: ["a"] });
    render(<ControlPanel />);
    expect(screen.getByRole("textbox", { name: "X" })).toHaveValue("10");
    expect(screen.getByRole("textbox", { name: "W" })).toHaveValue("100");
    const x = screen.getByRole("textbox", { name: "X" });
    fireEvent.change(x, { target: { value: "42" } });
    fireEvent.blur(x);
    expect(useScene.getState().scene!.nodes.at("a")!.x).toBe(42);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("shows Mixed where a multiple selection differs", () => {
    useScene.setState({ selection: ["a", "b"] });
    render(<ControlPanel />);
    expect(screen.getByText("2 objects")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "X" })).toHaveAttribute("placeholder", "Mixed");
    expect(screen.getByRole("textbox", { name: "W" })).toHaveValue("100");
  });
});

const shownPage = () => `${screen.getByLabelText<HTMLInputElement>("Go to page").value} ${screen.getByLabelText("Page").textContent!.trim()}`;

describe("StatusBar", () => {
  it("shows the zoom and steps it around the canvas centre", () => {
    render(<StatusBar />);
    expect(screen.getByLabelText("Zoom")).toHaveValue("100%");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(useScene.getState().camera.zoom).toBeCloseTo(1.25);
    expect(screen.getByLabelText("Zoom")).toHaveValue("125%");
  });

  it("walks the regular pages (masters are not pages)", () => {
    render(<StatusBar />);
    expect(shownPage()).toBe("1 / 2");
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(useScene.getState().currentPageId).toBe("p2");
    expect(shownPage()).toBe("2 / 2");
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("goes to the page typed in the navigator, and Escape puts the real one back", () => {
    render(<StatusBar />);
    const field = screen.getByLabelText("Go to page");
    fireEvent.change(field, { target: { value: "2" } });
    expect(useScene.getState().currentPageId).not.toBe("p2");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(useScene.getState().currentPageId).toBe("p2");
    for (const [typed, key] of [["1", "Escape"], ["abc", "Enter"]] as const) {
      act(() => field.focus());
      fireEvent.change(field, { target: { value: typed } });
      fireEvent.keyDown(field, { key });
      expect(useScene.getState().currentPageId).toBe("p2");
      expect(field).toHaveValue("2");
    }
  });

  it("reports the preflight verdict", () => {
    render(<StatusBar />);
    const button = screen.getByRole("button", { name: /^Preflight: ./ });
    // What is read aloud is what is on screen.
    expect(button.getAttribute("aria-label")).toBe(`Preflight: ${button.textContent}`);
  });
});

describe("StatusBar spread", () => {
  const facing = () => ({ ...book(), settings: { vertical: "publishing" as const, facingPages: true }, pages: [
    { id: "page1", name: "Cover", ...sheet }, { id: "p2", name: "Two", ...sheet }, { id: "p3", name: "Three", ...sheet },
  ] });

  it("is disabled without facing pages", () => {
    render(<StatusBar />);
    expect(screen.getByRole("button", { name: "Spread" })).toBeDisabled();
  });

  it("names the pair on screen when navigating", () => {
    install(facing());
    useSpreadView.getState().setOn(true);
    render(<StatusBar />);
    expect(shownPage()).toBe("1 / 3"); // the first page faces nothing
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(useScene.getState().currentPageId).toBe("p2");
    expect(shownPage()).toBe("2–3 / 3");
  });

  it("turns the spread off and back on", () => {
    install(facing());
    useScene.setState({ currentPageId: "p2" });
    useSpreadView.getState().setOn(true);
    render(<StatusBar />);
    fireEvent.click(screen.getByRole("button", { name: "Spread" }));
    expect(useSpreadView.getState().on).toBe(false);
    expect(shownPage()).toBe("2 / 3");
  });
});

it("the status bar hides the lines that are not printed, and keeps it for the next time", () => {
  render(<StatusBar />);
  const guides = screen.getByRole("button", { name: "Guides" });
  expect(guides).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(guides);
  expect([useGuidesView.getState().on, localStorage.getItem("od.guidesView")]).toEqual([false, "off"]);
  fireEvent.click(guides);
  expect(useGuidesView.getState().on).toBe(true);
});

describe("ToolDock rail", () => {
  it("is a vertical toolbar without the Animation button", () => {
    render(<ToolDock variant="rail" mode="design" toolId="select" onChoose={() => {}} tools={[{ id: "select", label: "Select" }, { id: "text", label: "Text" }]} />);
    const bar = screen.getByRole("toolbar");
    expect(bar).toHaveAttribute("aria-orientation", "vertical");
    expect(screen.queryByRole("button", { name: "Animation" })).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("a view-only visitor has no undo and redo: they make no change to take back", () => {
    useAccess.setState({ role: "view" });
    try {
      for (const variant of ["rail", "dock"] as const) {
        const { unmount } = render(<ToolDock variant={variant} mode="design" toolId="select" onChoose={() => {}} tools={[{ id: "select", label: "Select" }, { id: "hand", label: "Hand" }]} />);
        expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Redo" })).toBeNull();
        unmount();
      }
      // Nor the timeline of a document with no animation, which only offers to make one.
      render(<ToolDock variant="dock" mode="design" toolId="select" onChoose={() => {}} tools={[{ id: "select", label: "Select" }]} />);
      expect(screen.queryByRole("button", { name: "Animation" })).toBeNull();
      cleanup();
      // With two tools and nothing else, the dock has no separator: one marks the gap between two groups.
      const { container, unmount: gone } = render(<ToolDock variant="dock" mode="design" toolId="select" onChoose={() => {}} tools={[{ id: "select", label: "Select" }, { id: "hand", label: "Hand" }]} />);
      expect(container.querySelectorAll("[role=toolbar] > span.w-px")).toHaveLength(0);
      gone();
      // Someone who can comment can take a comment back.
      useAccess.setState({ role: "comment" });
      render(<ToolDock variant="dock" mode="design" toolId="select" onChoose={() => {}} tools={[{ id: "select", label: "Select" }]} />);
      expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    } finally {
      useAccess.setState({ role: null });
    }
  });
});

describe("StatusBar zoom", () => {
  it("types a percentage and applies it on Enter, and Escape puts the real value back", () => {
    render(<StatusBar />);
    const field = screen.getByLabelText("Zoom");
    fireEvent.change(field, { target: { value: "50" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(useScene.getState().camera.zoom).toBeCloseTo(0.5);
    expect(field).toHaveValue("50%");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "999" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(useScene.getState().camera.zoom).toBeCloseTo(0.5);
    expect(field).toHaveValue("50%");
  });

  it("ignores text that is not a number", () => {
    render(<StatusBar />);
    const field = screen.getByLabelText("Zoom");
    fireEvent.change(field, { target: { value: "abc" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(useScene.getState().camera.zoom).toBe(1);
  });
});
