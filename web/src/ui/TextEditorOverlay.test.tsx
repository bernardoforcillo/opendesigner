// jest-dom's matchers are already installed by the setupFiles (vite.config.ts);
// the import here serves TYPE-SCRIPT (tsc -b does not read the setupFiles).
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { create } from "@bufbuild/protobuf";
import { OpSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { setThreadMeasure } from "@/store/threads";
import { storyOffsetAfter, TextEditorOverlay } from "@/ui/TextEditorOverlay";
import { App } from "@/ui/App";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import type { NodeLite } from "@/store/types";
import { applyOp } from "@/store/applyOp";
import { createTableOps, readTable, resizeTableOps } from "@/tools/tableOps";

// App talks to the network at bootstrap (createDocument + SyncClient): it is only needed
// in the undo/redo guard test, and there an inert transport is enough.
vi.mock("@/rpc/client", () => ({
  docClient: { createDocument: vi.fn(async () => ({ id: "doc-1" })) },
}));
vi.mock("@/rpc/syncClient", () => ({
  SyncClient: class {
    async start() {}
    stop() {}
  },
}));
// jsdom here does not expose localStorage (Node disables it without
// --localstorage-file): with a docId in cache App's bootstrap does not fail.
vi.stubGlobal("localStorage", {
  getItem: () => "doc-1",
  setItem: () => {},
  removeItem: () => {},
});

// SyncClient double: records the ops that end up ON THE WIRE and models a
// server that accepts and ECHOES at once (applyPending + apply), as in the other
// store tests.
class FakeSync {
  sent: Op[] = [];
  submit(op: Op) {
    this.sent.push(op);
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

function textNode(id: string, content: string, over: Partial<NodeLite> = {}): NodeLite {
  return {
    id, parentId: "page1", orderKey: "a0", name: "Text", visible: true, opacity: 1,
    x: 10, y: 20, width: 200, height: 24, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [],
    kind: "text", cornerRadius: 0, clipsContent: false,
    text: {
      content,
      style: { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 1.5, align: "left" },
    },
    ...over,
  };
}

function installScene(...nodes: NodeLite[]) {
  const scene = emptyScene("doc-1", "Untitled");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  // setScene and not setState({scene}): installs a COHERENT scene (view and
  // confirmed aligned, queue empty) -- the reconciliation's invariant.
  useScene.getState().setScene(scene);
}

function deleteOp(id: string): Op {
  return create(OpSchema, { opId: "del-" + id, docId: "doc-1", kind: { case: "deleteNode", value: { id } } });
}

let sync: FakeSync;

// The editing field, looked up by ACCESSIBLE NAME and not by role alone:
// since App also mounts the properties panel (ui/App.tsx, the three columns)
// any "textbox" could be the panel's X field. The name is the one
// the overlay declares (aria-label), so the query stays identical both for
// the overlay mounted alone and for the whole app.
const FIELD_NAME = "Text content";

function field(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: FIELD_NAME }) as HTMLTextAreaElement;
}

function content(id = "t1"): string | undefined {
  return useScene.getState().scene?.nodes.at(id)?.text?.content;
}

beforeEach(() => {
  sync = new FakeSync();
  useScene.setState({
    camera: { x: 0, y: 0, zoom: 1 },
    selection: [],
    marquee: null,
    gesture: null,
    editingNodeId: null,
  });
  installScene(textNode("t1", "hello"));
  useScene.getState().setSync(sync);
  useScene.getState().setSelection(["t1"]);
  // The flag is turned on by whoever enters editing (textTool / selectTool's double click):
  // the overlay finds it already on and turns it off on exit.
  useScene.setState({ editingNodeId: "t1" });
});

afterEach(cleanup);

// --- Step 1: positioning -------------------------------------------------

describe("positioning", () => {
  it("a story edited from one of its later frames: the field sits on THAT frame, the cursor where its text ends", () => {
    setThreadMeasure(() => (t) => t.length * 10);
    try {
      // Frames of 200 x 24 hold one line of 20 characters at 16/1.5: three words of 9 make one line and a bit.
      const words = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd eeeeeeeee fffffffff";
      installScene(
        textNode("t1", words, { meta: { "text.next": "t2" } }),
        textNode("t2", "", { x: 300, y: 50, meta: { "text.next": "t3" } }),
        textNode("t3", "", { x: 600, y: 80 }),
      );
      useScene.setState({ editingNodeId: null });
      useScene.getState().beginTextEditing("t2");
      expect(useScene.getState().editingNodeId).toBe("t1");
      render(<TextEditorOverlay nodeId="t1" />);
      const ta = field();
      expect(ta.value).toBe(words);
      expect(ta.style.left).toBe("300px");
      expect(ta.style.top).toBe("50px");
      // t1 holds "aaaaaaaaa bbbbbbbbb", t2 "ccccccccc ddddddddd": the cursor is after the fourth word.
      expect(ta.selectionStart).toBe(words.indexOf(" eeeeeeeee"));
      expect(storyOffsetAfter(useScene.getState().scene!, "t1", "t1", words)).toBe(words.indexOf(" ccccccccc"));
      expect(storyOffsetAfter(useScene.getState().scene!, "t1", "t3", words)).toBe(words.length);
      useScene.getState().endTextEditing();
      expect(useScene.getState().editingFrameId).toBeNull();
    } finally { setThreadMeasure(null); }
  });

  it.each([["a text just clicked into being grows with its words in a book too", 19.2, 96], ["a height the page gave stays", 60, 60]])("%s", (_, height, after) => {
    const base = emptyScene("d", "d");
    base.settings = { ...base.settings, vertical: "publishing" };
    base.nodes = base.nodes.set("t", { id: "t", parentId: "page1", orderKey: "a0", name: "t", visible: true, opacity: 1, x: 0, y: 0, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, kind: "text", width: 200, height, text: { content: "", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 1.2, align: "left" } } } as NodeLite);
    useScene.getState().setScene(base);
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(96);
    try {
      useScene.setState({ editingNodeId: "t" });
      render(<TextEditorOverlay nodeId="t" />);
      fireEvent.change(field(), { target: { value: "words that take five lines" } });
      fireEvent.blur(field());
      expect(useScene.getState().scene!.nodes.at("t").height).toBe(after);
    } finally { tall.mockRestore(); }
  });

  it("a table cell whose text needs more lines makes its row taller, the rows below moving down", () => {
    const base = emptyScene("d", "d");
    base.settings = { ...base.settings, vertical: "publishing" };
    const made = createTableOps(base, "page1", 0, 0, 3, 2, 100, 28, 1)!;
    useScene.getState().setScene(made.ops.reduce(applyOp, base));
    const before = readTable(useScene.getState().scene!, made.selection[0]!)!;
    const cell = before.cells.get("1,0")!.text!;
    // jsdom lays nothing out: the typed text is said to need 40 more than the cell's box.
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(cell.height + 40);
    try {
      useScene.setState({ editingNodeId: cell.id });
      render(<TextEditorOverlay nodeId={cell.id} />);
      fireEvent.change(field(), { target: { value: "a title too long for one line of its cell" } });
      fireEvent.blur(field());
      const after = readTable(useScene.getState().scene!, made.selection[0]!)!;
      expect(after.rows).toEqual([28, 68, 28]);
      expect(after.cells.get("2,0")!.rect!.y).toBe(before.cells.get("2,0")!.rect!.y + 40);
      expect(after.cells.get("1,0")!.text!.text!.content).toBe("a title too long for one line of its cell");
      // One step back undoes the text and the row together.
      act(() => { useScene.getState().undo(); });
      expect(readTable(useScene.getState().scene!, made.selection[0]!)!.rows).toEqual([28, 28, 28]);
    } finally { tall.mockRestore(); }
  });

  it("the first words on a note take the place of its stand-in", () => {
    const scene = emptyScene("d", "d");
    const base = { orderKey: "a", visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false };
    scene.nodes = scene.nodes.set("t", { ...base, id: "t", parentId: "page1", name: "Sticky text", kind: "text", x: 12, y: 12, width: 136, height: 136,
      text: { content: "Note", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" } } });
    useScene.getState().setScene(scene);
    act(() => { useScene.getState().beginTextEditing("t"); });
    render(<TextEditorOverlay nodeId="t" />);
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4]);
  });

  it("a sticky note grows with its words", () => {
    const scene = emptyScene("d", "d");
    const base = { orderKey: "a", visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false };
    for (const n of [
      { ...base, id: "g", parentId: "page1", name: "Sticky note", kind: "group" as const, x: 0, y: 0, width: 160, height: 160 },
      { ...base, id: "b", parentId: "g", name: "Sticky", kind: "rect" as const, x: 0, y: 0, width: 160, height: 160 },
      { ...base, id: "t", parentId: "g", name: "Sticky text", kind: "text" as const, x: 12, y: 12, width: 136, height: 136,
        text: { content: "Note", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const } } },
    ]) scene.nodes = scene.nodes.set(n.id, n);
    useScene.getState().setScene(scene);
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(300);
    try {
      useScene.setState({ editingNodeId: "t" });
      render(<TextEditorOverlay nodeId="t" />);
      fireEvent.change(field(), { target: { value: "a whole paragraph" } });
      fireEvent.blur(field());
      expect(useScene.getState().scene!.nodes.get("b")!.height).toBe(324);
      act(() => { useScene.getState().undo(); });
      expect(useScene.getState().scene!.nodes.get("b")!.height).toBe(160);
    } finally { tall.mockRestore(); }
  });

  it("in a table, Tab goes on to the next cell and Shift+Tab back, keeping what was typed", () => {
    const base = emptyScene("d", "d");
    const made = createTableOps(base, "page1", 0, 0, 2, 2, 100, 28, 1)!;
    useScene.getState().setScene(made.ops.reduce(applyOp, base));
    const cells = readTable(useScene.getState().scene!, made.selection[0]!)!.cells;
    const id = (k: string) => cells.get(k)!.text!.id;
    useScene.setState({ editingNodeId: id("0,1") });
    const view = render(<TextEditorOverlay nodeId={id("0,1")} />);
    fireEvent.change(field(), { target: { value: "Price" } });
    fireEvent.keyDown(field(), { key: "Tab" });
    // The end of a row goes on to the start of the next.
    expect(useScene.getState().editingNodeId).toBe(id("1,0"));
    expect(useScene.getState().scene!.nodes.get(id("0,1"))!.text!.content).toBe("Price");
    view.unmount();
    render(<TextEditorOverlay nodeId={id("1,0")} />);
    fireEvent.keyDown(field(), { key: "Tab", shiftKey: true });
    expect(useScene.getState().editingNodeId).toBe(id("0,1"));
    // Passing through an empty cell leaves the cell there (a text left empty is otherwise removed).
    expect(useScene.getState().scene!.nodes.has(id("1,0"))).toBe(true);
    cleanup();
    // From the last cell Tab adds a row and goes on in its first cell; Shift+Tab from the first cell stays in it.
    // (The last row has grown for a long text: the new one is still one line tall.)
    act(() => { const sc = useScene.getState(); sc.beginGesture(); sc.endGesture(resizeTableOps(sc.scene!, made.selection[0]!, "row", 1, 90)); });
    useScene.setState({ editingNodeId: id("1,1") });
    const last = render(<TextEditorOverlay nodeId={id("1,1")} />);
    fireEvent.change(field(), { target: { value: "9" } });
    fireEvent.keyDown(field(), { key: "Tab" });
    const grown = readTable(useScene.getState().scene!, made.selection[0]!)!;
    expect(grown.rows).toHaveLength(3);
    expect(grown.rows[2]).toBe(28);
    expect(useScene.getState().editingNodeId).toBe(grown.cells.get("2,0")!.text!.id);
    expect(useScene.getState().scene!.nodes.get(id("1,1"))!.text!.content).toBe("9");
    last.unmount();
    act(() => { useScene.getState().endTextEditing(); });
    act(() => { useScene.getState().undo(); });
    expect(readTable(useScene.getState().scene!, made.selection[0]!)!.rows).toEqual([28, 90]);
    expect(useScene.getState().scene!.nodes.get(id("1,1"))!.text!.content).toBe("9");
    useScene.setState({ editingNodeId: id("0,0") });
    render(<TextEditorOverlay nodeId={id("0,0")} />);
    fireEvent.keyDown(field(), { key: "Tab", shiftKey: true });
    expect(useScene.getState().editingNodeId).toBe(id("0,0"));
  });

  it("in a table, Down at the end of the text goes to the cell below and Up at its start to the cell above", () => {
    const base = emptyScene("d", "d");
    const made = createTableOps(base, "page1", 0, 0, 3, 2, 100, 28, 1)!;
    useScene.getState().setScene(made.ops.reduce(applyOp, base));
    const id = (k: string) => readTable(useScene.getState().scene!, made.selection[0]!)!.cells.get(k)!.text!.id;
    useScene.setState({ editingNodeId: id("1,1") });
    const view = render(<TextEditorOverlay nodeId={id("1,1")} />);
    fireEvent.change(field(), { target: { value: "ab" } });
    // Inside the text the arrow is the caret's.
    field().setSelectionRange(1, 1);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(useScene.getState().editingNodeId).toBe(id("1,1"));
    field().setSelectionRange(2, 2);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(useScene.getState().editingNodeId).toBe(id("2,1"));
    expect(useScene.getState().scene!.nodes.get(id("1,1"))!.text!.content).toBe("ab");
    view.unmount();
    render(<TextEditorOverlay nodeId={id("2,1")} />);
    field().setSelectionRange(0, 0);
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    expect(useScene.getState().editingNodeId).toBe(id("1,1"));
  });

  it("says a table is full when Tab cannot add another row", () => {
    const base = emptyScene("d", "d");
    const made = createTableOps(base, "page1", 0, 0, 100, 1, 100, 28, 1)!;
    useScene.getState().setScene(made.ops.reduce(applyOp, base));
    const last = readTable(useScene.getState().scene!, made.selection[0]!)!.cells.get("99,0")!.text!.id;
    useScene.setState({ editingNodeId: last, notice: null });
    render(<TextEditorOverlay nodeId={last} />);
    fireEvent.keyDown(field(), { key: "Tab" });
    expect(readTable(useScene.getState().scene!, made.selection[0]!)!.rows).toHaveLength(100);
    expect(useScene.getState().notice).toBe("A table holds at most 100 rows: continue in a new table.");
  });

  it("a story that flows on into another frame: the field stays on the first frame and scrolls", () => {
    // jsdom lays nothing out: a text taller than the box is given by hand.
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(5000);
    try {
      installScene(textNode("t1", "a long story", { meta: { "text.next": "t2" } }), textNode("t2", "", { x: 300 }));
      useScene.setState({ editingNodeId: "t1" });
      render(<TextEditorOverlay nodeId="t1" />);
      const ta = field();
      expect(ta.style.height).toBe("24px");
      expect(ta.className).toContain("overflow-y-auto");
      cleanup();
      // A frame on its own still grows to cover its text.
      installScene(textNode("t1", "a long label"));
      useScene.setState({ editingNodeId: "t1" });
      render(<TextEditorOverlay nodeId="t1" />);
      expect(field().style.height).toBe("5000px");
      expect(field().className).toContain("overflow-hidden");
    } finally { tall.mockRestore(); }
  });

  it("a text set in the middle or at the bottom of its box is typed there, not at the top", () => {
    const tall = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(40);
    try {
      const at = (verticalAlign?: "middle" | "bottom", height = 100) => {
        cleanup();
        const n = textNode("t1", "Ciao", { height });
        installScene({ ...n, text: { ...n.text!, style: { ...n.text!.style, ...(verticalAlign ? { verticalAlign } : {}) } } });
        useScene.setState({ editingNodeId: "t1" });
        render(<TextEditorOverlay nodeId="t1" />);
        return [field().style.paddingTop, field().style.height];
      };
      expect(at()).toEqual(["0px", "100px"]);
      expect(at("middle")).toEqual(["30px", "100px"]);
      expect(at("bottom")).toEqual(["60px", "100px"]);
      expect(at("bottom", 30)).toEqual(["0px", "40px"]); // taller than its box: it starts at the top
    } finally { tall.mockRestore(); }
  });

  it("sits on the node: origin from worldToScreen, measures in SCREEN px", () => {
    useScene.setState({ camera: { x: 5, y: 7, zoom: 2 } });
    render(<TextEditorOverlay nodeId="t1" />);
    const ta = field();

    expect(ta.style.left).toBe("25px"); // 10 * 2 + 5
    expect(ta.style.top).toBe("47px"); // 20 * 2 + 7
    expect(ta.style.width).toBe("400px"); // 200 * 2
    expect(ta.style.fontSize).toBe("32px"); // 16 * 2
    expect(ta.style.lineHeight).toBe("48px"); // 16 * 1.5 * 2
    // The field covers at least the node's box: it is what hides the text
    // drawn on the canvas (see the component's comment).
    expect(ta.style.minHeight).toBe("48px"); // 24 * 2
  });

  it("resolves the renderer's defaults when the style does not specify them", () => {
    installScene(textNode("t1", "hello", {
      text: { content: "hello", style: { fontFamily: "", fontSize: 0, fontWeight: "", lineHeight: 0, align: "left" } },
    }));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);

    // DEFAULT_FONT_SIZE = 16, DEFAULT_LINE_HEIGHT = 1.2 (renderer/text.ts)
    expect(field().style.fontSize).toBe("16px");
    expect(field().style.lineHeight).toBe("19.2px");
  });

  it("gives a light text a dark ground, so a white label can be read while it is typed", () => {
    installScene(textNode("t1", "Sign in", { fills: [{ r: 1, g: 1, b: 1, a: 1 }] }));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);
    expect(field().style.backgroundColor).toBe("rgb(31, 31, 31)");
  });

  it("is see-through when the text reads on what is behind it: a cover's title, a button's label", () => {
    const navy = { r: 0.12, g: 0.23, b: 0.37, a: 1 };
    const cover = textNode("bg", "", { kind: "rect", orderKey: "a0", x: 0, y: 0, width: 400, height: 600, fills: [navy] });
    installScene(cover, textNode("t1", "The Title", { orderKey: "a1", fills: [{ r: 1, g: 1, b: 1, a: 1 }] }));
    useScene.setState({ editingNodeId: "t1" });
    const { unmount } = render(<TextEditorOverlay nodeId="t1" />);
    expect(field().style.backgroundColor).toBe("transparent");
    unmount();

    // Inside a filled container, with nothing else behind: the container's colour.
    const button = textNode("btn", "", { kind: "frame", x: 40, y: 40, width: 200, height: 40, fills: [{ r: 0.15, g: 0.39, b: 0.92, a: 1 }] });
    installScene(button, textNode("t2", "Sign in", { parentId: "btn", x: 10, y: 10, width: 100, height: 20, fills: [{ r: 1, g: 1, b: 1, a: 1 }] }));
    useScene.setState({ editingNodeId: "t2" });
    render(<TextEditorOverlay nodeId="t2" />);
    expect(field().style.backgroundColor).toBe("transparent");
  });

  it("keeps a ground over a colour the text would vanish on, and none over a picture", () => {
    const white = { r: 1, g: 1, b: 1, a: 1 };
    installScene(textNode("bg", "", { kind: "rect", orderKey: "a0", x: 0, y: 0, width: 400, height: 600, fills: [{ r: 0.95, g: 0.95, b: 0.95, a: 1 }] }), textNode("t1", "x", { orderKey: "a1", fills: [white] }));
    useScene.setState({ editingNodeId: "t1" });
    const { unmount } = render(<TextEditorOverlay nodeId="t1" />);
    expect(field().style.backgroundColor).toBe("rgb(31, 31, 31)"); // white on light grey: the dark ground
    unmount();
    const gradient = { r: 0, g: 0, b: 0, a: 1, gradient: { type: "linear", stops: [] } } as never;
    installScene(textNode("bg", "", { kind: "rect", orderKey: "a0", x: 0, y: 0, width: 400, height: 600, fills: [gradient] }), textNode("t1", "x", { orderKey: "a1" }));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);
    expect(field().style.backgroundColor).toBe("transparent");
  });

  it("keeps a dark or mid-tone text on white", () => {
    installScene(textNode("t1", "Sign in", { fills: [{ r: 0.15, g: 0.39, b: 0.92, a: 1 }] }));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);
    expect(field().style.backgroundColor).toBe("rgb(255, 255, 255)");
  });

  it("stays OPAQUE even on a semi-transparent node: it is what covers the canvas text", () => {
    installScene(textNode("t1", "hello", { opacity: 0.2 }));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);

    // With the node's opacity applied to the field, the background would become
    // semi-transparent and the text drawn underneath would show through: two overlapping,
    // offset texts, that is the flaw the coverage avoids.
    expect(field().style.opacity).toBe("");
  });

  // The field COVERS the glyphs drawn on the canvas: it is the invariant on which
  // the whole choice of the opaque field rests (see the component's comment). A
  // ROTATED node broke it: drawScene drew the text turned (it rotates the context
  // around the center of the box) and the field stayed straight on top -- the text
  // was seen TWICE, at two different angles.
  describe("on a ROTATED node", () => {
    it("rotates with the node, around the center of its box", () => {
      installScene(textNode("t1", "hello", { rotation: 30 }));
      useScene.setState({ editingNodeId: "t1" });
      render(<TextEditorOverlay nodeId="t1" />);
      const ta = field();

      // same convention as the renderer: degrees, clockwise, around the CENTER of the
      // node's box (200x24 at zoom 1 -> 100px, 12px from the field's corner)
      expect(ta.style.transform).toBe("rotate(30deg)");
      expect(ta.style.transformOrigin).toBe("100px 12px");
      // the origin stays the model's: it is the field that rotates, not the point
      expect(ta.style.left).toBe("10px");
      expect(ta.style.top).toBe("20px");
    });

    it("keeps the pivot in SCREEN px even under zoom", () => {
      installScene(textNode("t1", "hello", { rotation: 90 }));
      useScene.setState({ editingNodeId: "t1", camera: { x: 0, y: 0, zoom: 2 } });
      render(<TextEditorOverlay nodeId="t1" />);

      expect(field().style.transform).toBe("rotate(90deg)");
      expect(field().style.transformOrigin).toBe("200px 24px"); // (200/2, 24/2) * 2
    });

    it("a NULL angle writes no transform", () => {
      render(<TextEditorOverlay nodeId="t1" />);
      expect(field().style.transform).toBe("");
      expect(field().style.transformOrigin).toBe("");
    });
  });

  it("a NESTED node is positioned on its WORLD origin, not the local one", () => {
    // page1 > g(100,50) > t1(10,20): the field must cover the text where the
    // canvas draws it, that is at (110,70). With local coordinates it would end up at
    // (10,20) -- very far from the node being edited.
    const g: NodeLite = {
      id: "g", parentId: "page1", orderKey: "a0", name: "g", visible: true, opacity: 1,
      x: 100, y: 50, width: 400, height: 400, rotation: 0, fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
    };
    installScene(g, textNode("t1", "hello", { parentId: "g" }));
    useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);

    expect(field().style.left).toBe("110px");
    expect(field().style.top).toBe("70px");
  });

  it("repositions at every camera change: pan and zoom do not detach it from the node", () => {
    render(<TextEditorOverlay nodeId="t1" />);
    expect(field().style.left).toBe("10px");

    act(() => useScene.getState().setCamera({ x: 100, y: 40, zoom: 1 }));
    expect(field().style.left).toBe("110px");
    expect(field().style.top).toBe("60px");

    act(() => useScene.getState().setCamera({ x: 0, y: 0, zoom: 4 }));
    expect(field().style.left).toBe("40px");
    expect(field().style.width).toBe("800px");
    expect(field().style.fontSize).toBe("64px");
  });
});

// --- Step 5: focus and cursor ------------------------------------------------

describe("entering editing", () => {
  it("takes focus on its own and puts the cursor at the END of the text", () => {
    render(<TextEditorOverlay nodeId="t1" />);
    const ta = field();

    expect(document.activeElement).toBe(ta);
    expect(ta.value).toBe("hello");
    expect(ta.selectionStart).toBe(5);
    expect(ta.selectionEnd).toBe(5);
  });

  it("opens ONE gesture on mount (the whole session is a single gesture)", () => {
    expect(useScene.getState().gesture).toBeNull();
    render(<TextEditorOverlay nodeId="t1" />);
    expect(useScene.getState().gesture).not.toBeNull();
  });
});

// --- Step 2: gesture lifecycle ---------------------------------------

describe("preview while writing", () => {
  it("every change is an applyLocal: it shows on the canvas but does not go on the wire", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), " world");

    expect(content()).toBe("hello world");
    expect(sync.sent).toHaveLength(0);
    expect(useScene.getState().undoStack).toHaveLength(0);
    expect(useScene.getState().gesture).not.toBeNull();
  });

  it("a long session does not accumulate a preview per key", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), "0123456789");

    expect(useScene.getState().gesture!.preview.size).toBe(1);
    expect(content()).toBe("hello0123456789");
  });
});

describe("exit with commit", () => {
  it("sends ONE SINGLE setText and leaves ONE undo entry", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), " world");
    fireEvent.blur(field());

    expect(sync.sent).toHaveLength(1);
    expect(sync.sent[0].kind.case).toBe("setText");
    expect(sync.sent[0].kind.case === "setText" && sync.sent[0].kind.value.content).toBe("hello world");
    expect(content()).toBe("hello world");
    expect(useScene.getState().undoStack).toHaveLength(1);
    expect(useScene.getState().gesture).toBeNull();
    expect(useScene.getState().editingNodeId).toBeNull();
  });

  it("the WHOLE session is ONE undo entry: ten keys, a single Ctrl+Z", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), "0123456789");
    fireEvent.blur(field());
    expect(content()).toBe("hello0123456789");

    act(() => useScene.getState().undo());

    // A single step back returns to the STARTING content, not to the
    // second-to-last character.
    expect(content()).toBe("hello");
    expect(useScene.getState().canUndo).toBe(false);
    expect(useScene.getState().canRedo).toBe(true);
  });

  it("Tab commits (focus leaves the field)", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), "!");
    await userEvent.tab();

    expect(sync.sent).toHaveLength(1);
    expect(content()).toBe("hello!");
    expect(useScene.getState().editingNodeId).toBeNull();
  });

  it("leaving without having changed anything sends nothing and does not dirty the history", () => {
    render(<TextEditorOverlay nodeId="t1" />);
    fireEvent.blur(field());

    expect(sync.sent).toHaveLength(0);
    expect(useScene.getState().undoStack).toHaveLength(0);
    expect(useScene.getState().canUndo).toBe(false);
    expect(useScene.getState().editingNodeId).toBeNull();
    expect(content()).toBe("hello");
  });
});

// --- Step 3: exit ---------------------------------------------------------

describe("exit with Escape", () => {
  it("keeps what was typed, as one op and one undo entry (Ctrl+Z takes it back)", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), " kept");
    expect(content()).toBe("hello kept");

    fireEvent.keyDown(field(), { key: "Escape" });

    expect(sync.sent).toHaveLength(1);
    expect(content()).toBe("hello kept");
    expect(useScene.getState().undoStack).toHaveLength(1);
    act(() => useScene.getState().undo());
    expect(content()).toBe("hello");
    expect(useScene.getState().gesture).toBeNull();
    expect(useScene.getState().editingNodeId).toBeNull();
  });

  it("on a just-created node the typed text stays: Escape does not throw the new label away", async () => {
    installScene(textNode("t1", ""));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), "abc");

    fireEvent.keyDown(field(), { key: "Escape" });

    expect(useScene.getState().scene!.nodes.at("t1")?.text?.content).toBe("abc");
    expect(useScene.getState().editingNodeId).toBeNull();
  });

  it("on a just-created node left EMPTY, leaving makes it disappear, in an undoable way", () => {
    installScene(textNode("t1", ""));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);

    fireEvent.keyDown(field(), { key: "Escape" });

    // The node had stayed empty: the store's policy (endTextEditing) deletes
    // it instead of leaving a ghost on the scene -- but going through a
    // gesture, so with its Ctrl+Z.
    expect(useScene.getState().scene!.nodes.at("t1")).toBeUndefined();
    expect(sync.sent).toHaveLength(1);
    expect(sync.sent[0].kind.case).toBe("deleteNode");
    act(() => useScene.getState().undo());
    expect(useScene.getState().scene!.nodes.at("t1")).toBeDefined();
  });
});

describe("Ctrl+B on some characters", () => {
  it("makes them bold with a character style, all of it one undo step", () => {
    render(<TextEditorOverlay nodeId="t1" />);
    const f = field() as HTMLTextAreaElement;
    f.setSelectionRange(1, 3);
    fireEvent.keyDown(f, { key: "b", ctrlKey: true });
    fireEvent.keyDown(f, { key: "Escape" });

    const scene = () => useScene.getState().scene!;
    const run = scene().nodes.at("t1")!.text!.runs![0];
    expect(run).toMatchObject({ start: 1, end: 3 });
    expect(scene().textStyles[run.styleId]).toMatchObject({ name: "Bold", kind: "character", style: { fontWeight: "700" } });
    expect(sync.sent.map((op) => op.kind.case)).toEqual(["setTextStyleDef", "setText"]);
    act(() => useScene.getState().undo());
    expect(scene().nodes.at("t1")!.text!.runs ?? []).toEqual([]);
    expect(Object.keys(scene().textStyles)).toEqual([]);
  });

  it("bold and off again leaves nothing behind", () => {
    render(<TextEditorOverlay nodeId="t1" />);
    const f = field() as HTMLTextAreaElement;
    f.setSelectionRange(1, 3);
    fireEvent.keyDown(f, { key: "b", ctrlKey: true });
    fireEvent.keyDown(f, { key: "b", ctrlKey: true });
    fireEvent.keyDown(f, { key: "Escape" });
    expect(sync.sent).toHaveLength(0);
    expect(Object.keys(useScene.getState().scene!.textStyles)).toEqual([]);
  });
});

describe("Enter", () => {
  it("makes a newline and does NOT commit: it is a multiline editor", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), "{Enter}line2");

    expect(field().value).toBe("hello\nline2");
    expect(content()).toBe("hello\nline2");
    expect(useScene.getState().editingNodeId).toBe("t1");
    expect(useScene.getState().gesture).not.toBeNull();
    expect(sync.sent).toHaveLength(0);
  });
});

// --- Step 4: global shortcuts stay out ---------------------------

describe("global shortcuts while writing", () => {
  it("Ctrl+Z inside the field does not reach the app's undo (and outside it does)", () => {
    // The field here comes from the real App (which mounts it by itself when
    // editingNodeId is set): the guard is verified on the mounted app,
    // not on an overlay placed alongside by hand.
    render(<App />);

    // App.tsx's isTextField guard exits BEFORE preventDefault: if
    // the event was not cancelled, the shortcut did not even
    // consider it -- the field's native undo stays the browser's.
    const inField = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      field().dispatchEvent(inField);
    });
    expect(inField.defaultPrevented).toBe(false);

    const outside = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(outside);
    });
    expect(outside.defaultPrevented).toBe(true);
  });

  it("Backspace in the field does not delete the selected node", async () => {
    render(<App />);
    expect(useScene.getState().selection).toEqual(["t1"]);

    await userEvent.type(field(), "{Backspace}{Backspace}");

    expect(field().value).toBe("hel");
    expect(useScene.getState().scene!.nodes.at("t1")).toBeDefined();
    expect(sync.sent).toHaveLength(0);
  });
});

// --- Step 5: accents and IME --------------------------------------------------

describe("accents and IME", () => {
  it("accents arrive intact up to the final op", async () => {
    installScene(textNode("t1", ""));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);

    await userEvent.type(field(), "café{Enter}naïve");
    fireEvent.blur(field());

    expect(sync.sent).toHaveLength(1);
    expect(sync.sent[0].kind.case === "setText" && sync.sent[0].kind.value.content).toBe("café\nnaïve");
  });

  it("an IME composition is not lost: the field's value counts, not the keys", () => {
    render(<TextEditorOverlay nodeId="t1" />);
    const ta = field();

    // Typical IME sequence: no useful keydown, only composition +
    // input. The overlay reads the field's VALUE, so it sees all of it.
    fireEvent.compositionStart(ta);
    fireEvent.change(ta, { target: { value: "hello に" } });
    fireEvent.compositionEnd(ta, { data: "に" });

    expect(content()).toBe("hello に");
    fireEvent.blur(ta);
    expect(sync.sent[0].kind.case === "setText" && sync.sent[0].kind.value.content).toBe("hello に");
  });

  // Bug found in review: Escape was handled UNCONDITIONALLY. With an IME
  // open that key is the standard way to reject a conversion (it closes
  // the candidates window), and treating it as "cancel everything" threw away
  // the whole editing session -- precisely with the languages the DOM
  // overlay exists for.
  describe("Escape while the IME is composing", () => {
    it("does not close the session: that key belongs to the IME", () => {
      render(<TextEditorOverlay nodeId="t1" />);
      const ta = field();

      fireEvent.compositionStart(ta);
      fireEvent.change(ta, { target: { value: "hello に" } });
      // The user rejects the candidate: the IME closes, the editing does NOT.
      fireEvent.keyDown(ta, { key: "Escape" });

      expect(screen.queryByRole("textbox", { name: FIELD_NAME })).not.toBeNull();
      expect(useScene.getState().editingNodeId).toBe("t1");
      expect(useScene.getState().gesture).not.toBeNull();
      expect(content()).toBe("hello に");
      expect(sync.sent).toHaveLength(0);
    });

    it("becomes ours again as soon as the composition ends", () => {
      render(<TextEditorOverlay nodeId="t1" />);
      const ta = field();

      fireEvent.compositionStart(ta);
      fireEvent.change(ta, { target: { value: "hello に" } });
      fireEvent.compositionEnd(ta, { data: "に" });

      fireEvent.keyDown(ta, { key: "Escape" });

      // Now Escape leaves as always, keeping the composed text.
      expect(useScene.getState().editingNodeId).toBeNull();
      expect(useScene.getState().gesture).toBeNull();
      expect(content()).toBe("hello に");
      expect(sync.sent).toHaveLength(1);
    });

    it("also honors isComposing and keyCode 229, which some browsers send on their own", () => {
      render(<TextEditorOverlay nodeId="t1" />);
      const ta = field();

      // No compositionstart seen by us (the order of events varies from
      // browser to browser): the standard flag on the event remains...
      fireEvent.keyDown(ta, { key: "Escape", isComposing: true });
      expect(useScene.getState().editingNodeId).toBe("t1");

      // ...and the old "key being processed by the IME".
      fireEvent.keyDown(ta, { key: "Escape", keyCode: 229 });
      expect(useScene.getState().editingNodeId).toBe("t1");
      expect(useScene.getState().gesture).not.toBeNull();

      // A normal Escape, instead, exits.
      fireEvent.keyDown(ta, { key: "Escape" });
      expect(useScene.getState().editingNodeId).toBeNull();
    });
  });
});

// --- the wiring in the app -----------------------------------------------------
//
// A component nobody mounts is dead code: the text could be created
// but not written. These tests close that hole -- it is the same shape
// as the "the text tool was not in the toolbar" bug (see App.test.tsx).
describe("App mounts the overlay", () => {
  it("when there is a node being edited the field exists and is LIVE", async () => {
    render(<App />);

    const ta = field();
    expect(ta.value).toBe("hello");
    expect(document.activeElement).toBe(ta);

    await userEvent.type(ta, " world");
    fireEvent.blur(ta);

    // It is not enough for the field to appear: it must be connected to the real store.
    expect(sync.sent).toHaveLength(1);
    expect(sync.sent[0].kind.case).toBe("setText");
    expect(content()).toBe("hello world");
    expect(useScene.getState().editingNodeId).toBeNull();
  });

  it("without editing there is no field (and no open gesture)", () => {
    useScene.setState({ editingNodeId: null });
    render(<App />);

    expect(screen.queryByRole("textbox", { name: FIELD_NAME })).toBeNull();
    expect(useScene.getState().gesture).toBeNull();
  });

  it("changing the node being edited moves the field to the other node", () => {
    installScene(textNode("t1", "first"), textNode("t2", "second", { x: 300 }));
    useScene.setState({ editingNodeId: "t1" });
    render(<App />);
    expect(field().value).toBe("first");

    act(() => useScene.getState().beginTextEditing("t2"));

    expect(field().value).toBe("second");
    expect(field().style.left).toBe("300px");
  });
});

// --- robustness -------------------------------------------------------------

it("another page on screen (the browser's Back) ends the session and keeps what was typed", async () => {
  render(<TextEditorOverlay nodeId="t1" />);
  await userEvent.type(field(), " world");
  act(() => useScene.setState({ currentPageId: "elsewhere" }));
  expect(useScene.getState().editingNodeId).toBeNull();
  expect(useScene.getState().scene!.nodes.at("t1")!.text!.content).toBe("hello world");
});

describe("the node disappears while it is being edited", () => {
  it("the words typed so far are kept and the writing goes on; undoing takes the text away", async () => {
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), " world");
    act(() => useScene.getState().apply(deleteOp("t1")));

    expect(field()).toHaveFocus();
    expect(field()).toHaveValue("hello world");
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["createNode"]);
    expect(useScene.getState().notice).toMatch(/it was put back, with your words/);
    await userEvent.keyboard("!");
    act(() => field().blur());
    expect(useScene.getState().scene!.nodes.at("t1")!.text!.content).toBe("hello world!");
    act(() => { useScene.getState().undo(); useScene.getState().undo(); });
    expect(useScene.getState().scene!.nodes.at("t1")).toBeUndefined();
  });

  it("when its frame is gone too, the text stays on the page where it was seen", async () => {
    installScene(textNode("f", "", { kind: "frame", text: undefined, x: 100, y: 50 }), textNode("t1", "hello", { parentId: "f", x: 10, y: 20 }));
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);
    await userEvent.type(field(), " world");
    act(() => useScene.getState().apply(deleteOp("f")));

    expect(useScene.getState().scene!.nodes.at("t1")).toMatchObject({ parentId: useScene.getState().currentPageId, x: 110, y: 70, text: { content: "hello world" } });
    expect(field()).toHaveValue("hello world");
  });

  it("with nothing typed, a remote delete closes the session without leaving a gesture open", () => {
    render(<TextEditorOverlay nodeId="t1" />);

    act(() => useScene.getState().apply(deleteOp("t1")));

    expect(screen.queryByRole("textbox", { name: FIELD_NAME })).toBeNull();
    expect(useScene.getState().gesture).toBeNull();
    expect(useScene.getState().editingNodeId).toBeNull();
    expect(sync.sent).toHaveLength(0);
  });

  it("a node that is not text opens no field", () => {
    installScene({ ...textNode("t1", "hello"), kind: "rect", text: undefined });
    useScene.setState({ editingNodeId: "t1" });
    render(<TextEditorOverlay nodeId="t1" />);

    expect(screen.queryByRole("textbox", { name: FIELD_NAME })).toBeNull();
  });
});
