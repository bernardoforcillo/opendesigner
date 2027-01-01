import { useFlowUi } from "@/store/flowUi";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// The upload is the server's: here only "which files reach the canvas, and when" is under test.
const dropped = vi.hoisted(() => ({ dropImages: vi.fn(async (_files: File[], _at: { x: number; y: number }) => {}) }));
vi.mock("@/tools/imageDrop", async (orig) => ({ ...(await orig<typeof import("@/tools/imageDrop")>()), dropImages: dropped.dropImages }));

import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import {
  CLIPBOARD_FORMAT,
  CLIPBOARD_VERSION,
  PASTE_OFFSET,
  serializeNodes,
  parseClipboard,
  pasteOps,
  copySelection,
  pasteClipboard,
  duplicateSelection,
  attachClipboardShortcuts,
  cutSelection,
  clipboardMemory,
  tabularRows,
  toBase64,
  fromBase64,
} from "@/tools/clipboard";
import { META_KEYS } from "@/flow/meta";
import { readTable } from "@/tools/tableOps";
import { viewportCenter } from "@/tools/svgImport";
import { makeSetPropsOp } from "@/tools/ops";

// --- fixtures ---------------------------------------------------------------

function rect(id: string, over: Partial<NodeLite> = {}): NodeLite {
  return {
    id,
    parentId: "page1",
    orderKey: "a000001",
    name: "Rettangolo",
    visible: true,
    opacity: 1,
    x: 10,
    y: 20,
    width: 30,
    height: 40,
    rotation: 0,
    fills: [{ r: 0.5, g: 0.25, b: 0.125, a: 1 }],
    strokes: [],
    kind: "rect",
    cornerRadius: 4,
    clipsContent: false,
    ...over,
  };
}

function text(id: string, over: Partial<NodeLite> = {}): NodeLite {
  return rect(id, {
    kind: "text",
    cornerRadius: 0,
    name: "Text",
    text: {
      content: "hello",
      style: { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 1.2, align: "center" },
    },
    ...over,
  });
}

function installScene(nodes: NodeLite[]): void {
  const scene = emptyScene("doc-1", "Untitled");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  useScene.getState().setScene(scene);
}

// The system clipboard does not exist in jsdom: it is installed (or removed,
// for the "API not available" case) on navigator for every test.
interface ClipboardStub {
  writeText: ReturnType<typeof vi.fn>;
  readText: ReturnType<typeof vi.fn>;
}

function setClipboard(stub: ClipboardStub | null): void {
  Object.defineProperty(globalThis.navigator, "clipboard", {
    value: stub ?? undefined,
    configurable: true,
    writable: true,
  });
}

function clipboardStub(initial: string | null = null): ClipboardStub {
  let held = initial;
  return {
    writeText: vi.fn(async (t: string) => {
      held = t;
    }),
    readText: vi.fn(async () => held ?? ""),
  };
}

beforeEach(() => {
  useScene.setState({
    selection: [],
    gesture: null,
    undoStack: [],
    redoStack: [],
    canUndo: false,
    canRedo: false,
    notice: null,
    lastError: null,
    sync: null,
    history: [],
    pending: [],
  });
  installScene([]);
  setClipboard(clipboardStub());
  // The fallback buffer is MODULE state: without resetting it, a copy made by
  // a previous test would remain pasteable in the next one.
  clipboardMemory.text = null;
  clipboardMemory.plain = null;
  clipboardMemory.nodes = null;
  clipboardMemory.onSystem = false;
});

afterEach(() => {
  setClipboard(null);
});

// --- format -----------------------------------------------------------------

describe("the clipboard payload", () => {
  it("makes the full serialize -> parse round trip without losing anything", () => {
    const nodes = [rect("n1"), text("n2")];
    const parsed = parseClipboard(serializeNodes(nodes));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("unreachable");
    expect(parsed.nodes).toEqual(nodes);
  });

  it("keeps effects and gradients through the serialize -> parse round trip", () => {
    const n = rect("n1", {
      fills: [{
        r: 1, g: 0, b: 0, a: 1,
        gradient: {
          kind: "radial", x1: 0.5, y1: 0.5, x2: 1, y2: 0.5,
          stops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 1, a: 0.5 }, position: 1 }],
        },
      }],
      effects: [
        { kind: "dropShadow", color: { r: 0, g: 0, b: 0, a: 0.3 }, offsetX: 1, offsetY: 5, blur: 9 },
        { kind: "layerBlur", radius: 2 },
      ],
    });
    const parsed = parseClipboard(serializeNodes([n]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("unreachable");
    expect(parsed.nodes).toEqual([n]);
  });

  it("ignores an unknown or malformed effect instead of rejecting everything, and clamps negative values", () => {
    const payload = JSON.parse(serializeNodes([rect("n1")]));
    payload.nodes.at(0).effects = [{ kind: "glow" }, { kind: "layerBlur", radius: -4 }, null, { kind: "dropShadow", blur: -1 }];
    const parsed = parseClipboard(JSON.stringify(payload));
    if (!parsed.ok) throw new Error("unreachable");
    expect(parsed.nodes[0].effects).toEqual([
      { kind: "layerBlur", radius: 0 },
      { kind: "dropShadow", color: { r: 0, g: 0, b: 0, a: 1 }, offsetX: 0, offsetY: 0, blur: 0 },
    ]);
  });

  it("is a labeled and versioned JSON (so another window recognizes it)", () => {
    const payload = JSON.parse(serializeNodes([rect("n1")]));
    expect(payload.format).toBe(CLIPBOARD_FORMAT);
    expect(payload.version).toBe(CLIPBOARD_VERSION);
    expect(payload.nodes).toHaveLength(1);
  });

  it("treats as FOREIGN anything that is not an opendesigner payload", () => {
    for (const t of ["", "   ", "hello world", "{ not json", JSON.stringify({ hello: "world" })]) {
      const parsed = parseClipboard(t);
      expect(parsed.ok, t).toBe(false);
      if (parsed.ok) throw new Error("unreachable");
      expect(parsed.reason, t).toBe("foreign");
    }
  });

  // The central requirement: a payload that talks about a node type that this
  // build does not know (another window, a newer version) must be REJECTED
  // wholesale -- creating a "vector" node degraded to a rectangle would be a
  // silently corrupted document.
  it("REJECTS a payload with an unknown node type, instead of degrading it", () => {
    const payload = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      nodes: [rect("n1"), { ...rect("n2"), kind: "vector" }],
    });
    const parsed = parseClipboard(payload);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) throw new Error("unreachable");
    expect(parsed.reason).toBe("unsupported");
  });

  it("REJECTS a payload from a future version", () => {
    const payload = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION + 1,
      nodes: [rect("n1")],
    });
    const parsed = parseClipboard(payload);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) throw new Error("unreachable");
    expect(parsed.reason).toBe("unsupported");
  });

  it("fills in missing fields instead of producing a half node", () => {
    const payload = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      nodes: [{ id: "n1", kind: "text" }],
    });
    const parsed = parseClipboard(payload);
    if (!parsed.ok) throw new Error("should have been accepted");
    const n = parsed.nodes[0];
    expect(n.kind).toBe("text");
    expect(n.text).toBeDefined();
    expect(n.text?.content).toBe("");
    expect(n.x).toBe(0);
    expect(n.fills).toEqual([]);
  });
});

// --- paste ops --------------------------------------------------------------

describe("pasteOps", () => {
  it("gives NEW ids to every pasted node", () => {
    installScene([rect("n1")]);
    const { ops, ids } = pasteOps(useScene.getState().scene!, [rect("n1")]);
    expect(ops).toHaveLength(1);
    expect(ids[0]).not.toBe("n1");
    expect(ids[0]).not.toBe("");
    const op = ops[0];
    if (op.kind.case !== "createNode") throw new Error("wrong kind");
    expect(op.kind.value.node?.id).toBe(ids[0]);
  });

  // A duplicate id or order key would corrupt the document: the first
  // because core.applyCreate rejects the op (ErrNodeExists) leaving the local
  // scene diverged, the second because the draw order would become
  // undefined between the two nodes.
  it("gives NEW order keys, at the top of the document and in the order of the copied nodes", () => {
    installScene([rect("a", { orderKey: "a000001" }), rect("b", { orderKey: "a000005" })]);
    const scene = useScene.getState().scene!;
    const { ops } = pasteOps(scene, [rect("x", { orderKey: "a000009" }), rect("y", { orderKey: "a000002" })]);
    const keys = ops.map((op) => (op.kind.case === "createNode" ? op.kind.value.node!.orderKey : ""));
    expect(keys).toHaveLength(2);
    // Above every key already in the document...
    for (const k of keys) expect(k > "a000005").toBe(true);
    // ...increasing among themselves, and in the RELATIVE order of the copied nodes (y before
    // x: its starting order key was lower).
    expect(keys[0] < keys[1]).toBe(true);
    const names = ops.map((op) => (op.kind.case === "createNode" ? op.kind.value.node!.id : ""));
    expect(new Set(names).size).toBe(2);
  });

  it("offsets the pasted nodes", () => {
    const scene = useScene.getState().scene!;
    const { ops } = pasteOps(scene, [rect("n1", { x: 10, y: 20 })]);
    const node = ops[0].kind.case === "createNode" ? ops[0].kind.value.node! : null;
    expect(node?.x).toBe(10 + PASTE_OFFSET);
    expect(node?.y).toBe(20 + PASTE_OFFSET);
  });

  it("keeps the shape, style and text of the source node", () => {
    const scene = useScene.getState().scene!;
    const { ops } = pasteOps(scene, [text("t1", { opacity: 0.5, rotation: 30 })]);
    const node = ops[0].kind.case === "createNode" ? ops[0].kind.value.node! : null;
    expect(node?.shape.case).toBe("text");
    expect(node?.shape.case === "text" && node.shape.value.content).toBe("hello");
    expect(node?.opacity).toBe(0.5);
    expect(node?.rotation).toBe(30);
    expect(node?.fills).toHaveLength(1);
  });

  // "The selected nodes and their parent", not "all the nodes of the document":
  // when nesting arrives (track 1) a payload may contain a
  // container together with its children, and the child must follow the COPY of the
  // container, not the original.
  it("remaps the parent when the parent is also in the payload", () => {
    const scene = useScene.getState().scene!;
    const parent = rect("p1", { orderKey: "a000001" });
    const child = rect("c1", { parentId: "p1", orderKey: "a000002", x: 5, y: 5 });
    const { ops, ids } = pasteOps(scene, [parent, child]);
    const nodes = ops.map((op) => (op.kind.case === "createNode" ? op.kind.value.node! : null));
    expect(nodes.at(0)?.id).toBe(ids[0]);
    expect(nodes.at(1)?.parentId).toBe(ids[0]);
    // The child does NOT take the offset: the container takes it, and moving
    // both would move it twice the day coordinates
    // become relative to the parent.
    expect(nodes.at(1)?.x).toBe(5);
    expect(nodes.at(0)?.x).toBe(10 + PASTE_OFFSET);
  });

  it("keeps the parent when it exists in the destination document", () => {
    installScene([rect("host")]);
    const scene = useScene.getState().scene!;
    const { ops } = pasteOps(scene, [rect("n1", { parentId: "host" })]);
    const node = ops[0].kind.case === "createNode" ? ops[0].kind.value.node! : null;
    expect(node?.parentId).toBe("host");
  });

  it("falls back to the page when the parent does not exist (paste into ANOTHER document)", () => {
    const scene = useScene.getState().scene!;
    const { ops } = pasteOps(scene, [rect("n1", { parentId: "group-from-another-document" })]);
    const node = ops[0].kind.case === "createNode" ? ops[0].kind.value.node! : null;
    expect(node?.parentId).toBe("page1");
  });

  // The payload ids are NOT guaranteed: parseClipboard tolerates a node without
  // `id` (it reads it as "") and a hand-written payload can repeat one. If the
  // new id were chosen by source id instead of by position, those
  // nodes would collapse onto a single uuid: two CreateNodes with the same id, which
  // locally applyOp discards (the scene gains ONE node while `ids` declares
  // two) and which the server rejects with ErrNodeExists mid-gesture.
  it("gives DISTINCT ids even to payload nodes without an id", () => {
    const scene = useScene.getState().scene!;
    const { ops, ids } = pasteOps(scene, [rect("", { x: 1 }), rect("", { x: 2 })]);
    expect(ops).toHaveLength(2);
    expect(ids).toHaveLength(2);
    const created = ops.map((op) => (op.kind.case === "createNode" ? op.kind.value.node!.id : ""));
    expect(new Set(created).size).toBe(2);
    expect(created).toEqual(ids);
    expect(created).not.toContain("");
  });

  it("gives DISTINCT ids even to payload nodes that repeat the same id", () => {
    const scene = useScene.getState().scene!;
    const { ops, ids } = pasteOps(scene, [
      rect("same", { orderKey: "a000001" }),
      rect("same", { orderKey: "a000002" }),
    ]);
    const created = ops.map((op) => (op.kind.case === "createNode" ? op.kind.value.node!.id : ""));
    expect(new Set(created).size).toBe(2);
    expect(ids).toEqual(created);
  });

  // The empty id is not an identity: without this distinction a node with
  // parentId "" would be "remapped" under the copy of the node without an id.
  it("does not attach a node without a parent to the copy of the node without an id", () => {
    const scene = useScene.getState().scene!;
    const { ops, ids } = pasteOps(scene, [
      rect("", { orderKey: "a000001" }),
      rect("n2", { parentId: "", orderKey: "a000002" }),
    ]);
    const nodes = ops.map((op) => (op.kind.case === "createNode" ? op.kind.value.node! : null));
    expect(nodes.at(1)?.parentId).toBe("page1");
    expect(nodes.at(1)?.parentId).not.toBe(ids[0]);
    // And since it is a child of nothing, it stays a ROOT: it takes the offset.
    expect(nodes.at(1)?.x).toBe(10 + PASTE_OFFSET);
  });

  // An ambiguous parent (two nodes with the same id) is not drawn by lot: the node
  // falls back on the "exists in the document" / "lands on the page" cases.
  it("does not remap an ambiguous parent", () => {
    const scene = useScene.getState().scene!;
    const { ops, ids } = pasteOps(scene, [
      rect("dup", { orderKey: "a000001" }),
      rect("dup", { orderKey: "a000002" }),
      rect("c1", { parentId: "dup", orderKey: "a000003" }),
    ]);
    const child = ops[2].kind.case === "createNode" ? ops[2].kind.value.node! : null;
    expect(child?.parentId).toBe("page1");
    expect(ids).not.toContain(child?.parentId);
  });

  it("does not create a node that is its own child", () => {
    installScene([]);
    const scene = useScene.getState().scene!;
    const { ops, ids } = pasteOps(scene, [rect("n1", { parentId: "n1" })]);
    const node = ops[0].kind.case === "createNode" ? ops[0].kind.value.node! : null;
    expect(node?.parentId).not.toBe(ids[0]);
    expect(node?.parentId).toBe("page1");
  });
});

// --- copy -------------------------------------------------------------------

describe("copySelection", () => {
  it("writes the selection to the SYSTEM clipboard as an opendesigner payload", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([rect("n1"), rect("n2")]);
    useScene.getState().setSelection(["n1"]);

    expect(await copySelection()).toBe(true);
    expect(cb.writeText).toHaveBeenCalledTimes(1);
    const parsed = parseClipboard(cb.writeText.mock.calls[0][0] as string);
    if (!parsed.ok) throw new Error("should have been an opendesigner payload");
    expect(parsed.nodes.map((n) => n.id)).toEqual(["n1"]);
  });

  it("copies nothing (and does not touch the clipboard) without a selection", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([rect("n1")]);
    expect(await copySelection()).toBe(false);
    expect(cb.writeText).not.toHaveBeenCalled();
  });
});

// --- paste ------------------------------------------------------------------

describe("pasteClipboard", () => {
  it("pastes the system clipboard payload with new ids", async () => {
    const cb = clipboardStub(serializeNodes([rect("n1"), rect("n2")]));
    setClipboard(cb);
    installScene([]);

    await pasteClipboard();

    const scene = useScene.getState().scene!;
    const ids = [...scene.nodes.ids()];
    expect(ids).toHaveLength(2);
    expect(ids).not.toContain("n1");
    expect(useScene.getState().selection).toEqual(ids.sort((a, b) =>
      scene.nodes.at(a).orderKey < scene.nodes.at(b).orderKey ? -1 : 1));
  });

  // The point of "a single gesture": one Ctrl+Z removes ALL the pasted stuff, not one
  // node at a time.
  it("is a SINGLE gesture: one Ctrl+Z removes all the pasted nodes together", async () => {
    setClipboard(clipboardStub(serializeNodes([rect("n1"), rect("n2"), rect("n3")])));
    installScene([rect("already-here")]);

    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(4);
    expect(useScene.getState().undoStack).toHaveLength(1);

    useScene.getState().undo();
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["already-here"]);
  });

  it("pastes from the in-memory buffer when the system clipboard is not available", async () => {
    setClipboard(null); // no navigator.clipboard: insecure environment, permission denied...
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    await copySelection();

    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(2);
  });

  it("pastes from the in-memory buffer when the system clipboard REFUSES the read", async () => {
    const cb = clipboardStub();
    cb.readText.mockRejectedValue(new Error("permission denied"));
    setClipboard(cb);
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    await copySelection();

    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(2);
  });

  it("pastes nothing when there has never been a copy and the clipboard is empty", async () => {
    setClipboard(clipboardStub(null));
    installScene([rect("n1")]);
    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["n1"]);
    expect(useScene.getState().undoStack).toHaveLength(0);
  });

  it("cleanly rejects a payload with an unknown type: no node, a notice", async () => {
    const payload = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      nodes: [{ ...rect("n1"), kind: "vector" }],
    });
    setClipboard(clipboardStub(payload));
    installScene([rect("already-here")]);

    await pasteClipboard();

    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["already-here"]);
    expect(useScene.getState().undoStack).toHaveLength(0);
    expect(useScene.getState().notice).toBeTruthy();
  });

  // Reading the clipboard is ASYNCHRONOUS and can stay hanging for a long time
  // (Chromium does not resolve readText until the document has focus).
  // Without a guard, the Ctrl+V pressed in the meantime queue up and land
  // ALL TOGETHER when the read unblocks: a burst of pastes that
  // nobody asked for, which moreover have to be undone one by one.
  it("a second Ctrl+V while the read is still hanging does not queue another paste", async () => {
    let release: (t: string) => void = () => {};
    const cb = clipboardStub();
    cb.readText.mockImplementation(() => new Promise<string>((res) => (release = res)));
    setClipboard(cb);
    installScene([]);

    const first = pasteClipboard();
    const second = pasteClipboard();
    release(serializeNodes([rect("n1")]));
    await Promise.all([first, second]);

    expect(cb.readText).toHaveBeenCalledTimes(1);
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(1);
  });

  // The end-to-end case of the badly written payload: two nodes without `id`. They must
  // become TWO nodes, and the selection (which is also what the undo entry
  // will remove) must match what is really in the scene.
  it("pastes two nodes even if the payload gives them no id", async () => {
    const payload = JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      nodes: [{ kind: "rect" }, { kind: "rect" }],
    });
    setClipboard(clipboardStub(payload));
    installScene([]);

    const ids = await pasteClipboard();

    const nodes = [...useScene.getState().scene!.nodes.ids()];
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(nodes.sort()).toEqual([...ids].sort());
    expect(useScene.getState().selection).toEqual(ids);

    useScene.getState().undo();
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual([]);
  });

  // The fallback on the in-memory buffer is NOT for "there is something else on the clipboard": a
  // successful read is the last copy the user really made (text
  // selected in the page and Ctrl+C, or a copy in another application).
  // Pasting a previously copied rectangle in its place would be pasting one
  // thing for another, without saying so.
  it("a wide sheet pasted on a page shares the room between its margins", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    const scene = useScene.getState().scene!;
    useScene.getState().setScene({ ...scene, pages: scene.pages.map((p) => ({ ...p, width: 432, height: 648, marginLeft: 54, marginRight: 54, marginTop: 54, marginBottom: 54 })) });
    cb.readText.mockResolvedValue("Product\tNotes\tAmount\tPrice\tSupplier\nBread\tBaked in a wood oven\t12\t4\tBakery\n");
    const [id] = await pasteClipboard();
    const table = readTable(useScene.getState().scene!, id!)!;
    expect(table.x).toBeGreaterThanOrEqual(54);
    expect(table.x + table.cols.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(432 - 54);
    // Smaller letters rather than broken words; a table with room keeps the usual size.
    const size = (t: typeof table) => t.cells.get("1,0")!.text!.text!.style.fontSize;
    expect(size(table)).toBeLessThan(14);
    expect(size(table)).toBeGreaterThanOrEqual(9);
    cb.readText.mockResolvedValue("Title\tPrice\nBook 1\t10\n");
    const [small] = await pasteClipboard();
    expect(size(readTable(useScene.getState().scene!, small!)!)).toBe(14);
  });

  it("cells copied from a sheet are pasted as a table, in one undo", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    cb.readText.mockResolvedValue("Title\tPrice\r\nBook 1\t10\r\nBook 2\t12\r\n");
    const pasted = await pasteClipboard();
    expect(pasted).toHaveLength(1);
    const table = readTable(useScene.getState().scene!, pasted[0]!)!;
    expect([table.rows.length, table.cols.length]).toEqual([3, 2]);
    expect(table.cells.get("2,1")!.text!.text!.content).toBe("12");
    expect(useScene.getState().selection).toEqual(pasted);
    expect(useScene.getState().undoStack).toHaveLength(1);
    // Its middle is the middle of the view, by the size it really has.
    const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
    const c = viewportCenter();
    expect(Math.abs(table.x + sum(table.cols) / 2 - c.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(table.y + sum(table.rows) / 2 - c.y)).toBeLessThanOrEqual(1);
    // Pasted again, it does not cover the first.
    const again = await pasteClipboard();
    const at = (id: string) => readTable(useScene.getState().scene!, id)!;
    expect([at(again[0]!).x - at(pasted[0]!).x, at(again[0]!).y - at(pasted[0]!).y]).toEqual([16, 16]);
  });

  it("a table's cell is copied as an ordinary text beside the table, and cut empties it", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    cb.readText.mockResolvedValue("Title\tPrice\nBook 1\t10\n");
    const [tableId] = await pasteClipboard();
    const cell = () => readTable(useScene.getState().scene!, tableId!)!.cells.get("1,1")!;
    const count = () => [...useScene.getState().scene!.nodes.ids()].length;
    const before = count();

    useScene.getState().setSelection([cell().text!.id, cell().rect!.id]);
    expect(duplicateSelection()).toHaveLength(1);
    expect(count()).toBe(before + 1);
    const copy = useScene.getState().scene!.nodes.at(useScene.getState().selection[0]!)!;
    expect(copy).toMatchObject({ kind: "text", parentId: "page1" });
    expect(copy.meta?.["table.text"]).toBeUndefined();
    expect(copy.text!.content).toBe("10");
    expect(copy.y).toBe(cell().text!.y); // on its cell's row
    // Past the table's right edge, not over the grid.
    const grid = readTable(useScene.getState().scene!, tableId!)!;
    expect(copy.x).toBeGreaterThanOrEqual(grid.x + grid.cols.reduce((sum, w) => sum + w, 0));
    // The table still has its four cells, each once.
    expect(readTable(useScene.getState().scene!, tableId!)!.cells.size).toBe(4);

    // A second copy of the same cell stands beside the first.
    useScene.getState().setSelection([cell().text!.id]);
    duplicateSelection();
    const second = useScene.getState().scene!.nodes.at(useScene.getState().selection[0]!)!;
    expect(second.y).toBe(copy.y);
    expect(second.x).toBeGreaterThanOrEqual(copy.x + copy.width);

    useScene.getState().setSelection([cell().text!.id]);
    expect(await cutSelection()).toBe(true);
    expect(cell().text!.text!.content).toBe("");
    expect(count()).toBe(before + 2);
  });

  it("with a cell selected, pasted text fills the table from that cell on and adds the rows it needs", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    cb.readText.mockResolvedValue("Title\tPrice\nBook 1\t10\n");
    const [tableId] = await pasteClipboard();
    const table = () => readTable(useScene.getState().scene!, tableId!)!;
    const text = (k: string) => table().cells.get(k)!.text!.text!.content;
    const count = () => [...useScene.getState().scene!.nodes.ids()].length;
    const before = count();
    const undo = useScene.getState().undoStack.length;

    // One value goes into the cell.
    useScene.getState().setSelection([table().cells.get("1,1")!.text!.id]);
    cb.readText.mockResolvedValue("12.50");
    await pasteClipboard();
    expect(text("1,1")).toBe("12.50");
    expect(count()).toBe(before);

    // A block goes over the cells from there on; a longer one adds rows. One undo step.
    useScene.getState().setSelection([table().cells.get("1,0")!.text!.id]);
    cb.readText.mockResolvedValue("Book A\t1\nBook B\t2\nBook C\t3\n");
    await pasteClipboard();
    expect(table().rows).toHaveLength(4);
    expect([text("1,0"), text("1,1"), text("3,0"), text("3,1")]).toEqual(["Book A", "1", "Book C", "3"]);
    expect(useScene.getState().undoStack).toHaveLength(undo + 2);

    // A value that wraps makes its row taller, as typing it would.
    const low = table().rows[2]!;
    useScene.getState().setSelection([table().cells.get("2,0")!.text!.id]);
    cb.readText.mockResolvedValue("A title long enough to need several lines in a narrow column of a table");
    await pasteClipboard();
    expect(table().rows[2]!).toBeGreaterThan(low);
    expect(table().rows[1]!).toBe(low);

    // Wider than the columns left: not cut short, pasted as its own table as before.
    useScene.getState().setSelection([table().cells.get("1,1")!.text!.id]);
    cb.readText.mockResolvedValue("a\tb\nc\td\n");
    const [other] = await pasteClipboard();
    expect(other).not.toBe(tableId);
    expect(text("1,1")).toBe("1");
  });

  it("a copy with words in it gives another application the words, and comes back here as the layers", async () => {
    // A clipboard with both flavours, as a browser has: what is written is what is read back.
    let items: { types: string[]; getType: (t: string) => Promise<Blob> }[] = [];
    let plain = "";
    class Item { constructor(public parts: Record<string, Blob>) {} }
    vi.stubGlobal("ClipboardItem", Item);
    const cb = {
      ...clipboardStub(),
      write: vi.fn(async (list: Item[]) => {
        items = list.map((i) => ({ types: Object.keys(i.parts), getType: async (t: string) => i.parts[t]! }));
        plain = await list[0]!.parts["text/plain"]!.text();
      }),
      read: vi.fn(async () => items),
    };
    cb.readText.mockImplementation(async () => plain);
    setClipboard(cb as unknown as ClipboardStub);
    try {
      installScene([]);
      cb.readText.mockResolvedValueOnce("Title\tPrice\nBook 1\t10\n");
      const [tableId] = await pasteClipboard();
      const count = () => [...useScene.getState().scene!.nodes.ids()].length;
      const before = count();
      useScene.getState().setSelection([tableId!]);
      expect(await copySelection()).toBe(true);
      // Outside: rows of tab-separated cells, and an HTML table. No JSON in the plain flavour.
      expect(plain).toBe("Title\tPrice\nBook 1\t10");
      expect(await items[0]!.getType("text/html").then((b) => b.text())).toContain("<td>Book 1</td>");
      expect(cb.writeText).not.toHaveBeenCalled();
      // Here: the table again, as layers.
      const [pasted] = await pasteClipboard();
      expect(readTable(useScene.getState().scene!, pasted!)!.cells.get("1,1")!.text!.text!.content).toBe("10");
      expect(count()).toBe(before * 2);
      // The HTML flavour unreadable (no permission for read()): the words alone still mean that copy.
      cb.read.mockRejectedValue(new Error("denied"));
      const [again] = await pasteClipboard();
      expect(readTable(useScene.getState().scene!, again!)).not.toBeNull();
      expect(count()).toBe(before * 3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a group is duplicated, and copied and pasted, with what is in it", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    cb.readText.mockResolvedValue("Title\tPrice\nBook 1\t10\n");
    const [tableId] = await pasteClipboard();
    const count = () => [...useScene.getState().scene!.nodes.ids()].length;
    const one = count();

    // Duplicate: the whole table, selected as ONE thing, its cells its own.
    useScene.getState().setSelection([tableId!]);
    const [copy] = duplicateSelection();
    expect(useScene.getState().selection).toEqual([copy]);
    expect(count()).toBe(one * 2);
    const dup = readTable(useScene.getState().scene!, copy!)!;
    expect(dup.cells.get("1,0")!.text!.text!.content).toBe("Book 1");
    expect(dup.cells.get("1,0")!.text!.id).not.toBe(readTable(useScene.getState().scene!, tableId!)!.cells.get("1,0")!.text!.id);

    // Copy and paste, in the document it was copied in: the same. It used to say "cannot read".
    useScene.getState().setSelection([tableId!]);
    expect(await copySelection()).toBe(true);
    const [pasted] = await pasteClipboard();
    expect(useScene.getState().notice).toBeNull();
    expect(readTable(useScene.getState().scene!, pasted!)!.cells.size).toBe(4);
    expect(count()).toBe(one * 3);

    // One undo takes the paste back whole.
    useScene.getState().undo();
    expect(count()).toBe(one * 2);
  });

  it("a group copied in one document is pasted whole in another, an instance is still refused", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    cb.readText.mockResolvedValue("Title\tPrice\nBook 1\t10\n");
    const [tableId] = await pasteClipboard();
    const source = useScene.getState().scene!;
    const size = [...source.nodes.ids()].length;
    useScene.getState().setSelection([tableId!]);
    expect(await copySelection()).toBe(true);
    const text = cb.writeText.mock.calls.at(-1)![0] as string;

    // ANOTHER document, another window: nothing in memory, only the text on the clipboard.
    clipboardMemory.text = null;
    clipboardMemory.plain = null;
    clipboardMemory.nodes = null;
    useScene.getState().setScene(emptyScene("other", "Other"));
    const [pasted] = await pasteClipboard();
    expect(useScene.getState().notice).toBeNull();
    const table = readTable(useScene.getState().scene!, pasted!)!;
    expect(table.cells.get("1,0")!.text!.text!.content).toBe("Book 1");
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(size);

    // The model's JSON damaged, or naming an instance: refused whole, as before.
    const broken = JSON.parse(text);
    broken.pb[0].noSuchField = 1;
    expect(parseClipboard(JSON.stringify(broken))).toEqual({ ok: false, reason: "unsupported" });
    const short = JSON.parse(text);
    short.pb.pop();
    expect(parseClipboard(JSON.stringify(short))).toEqual({ ok: false, reason: "unsupported" });
  });

  it("a pen path survives the clipboard with its anchors, a frame with what clips and names it", () => {
    const path = rect("v1", {
      kind: "vector", width: 100, height: 40,
      vector: { subpaths: [{ closed: false, anchors: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 20, outY: 10 }, { x: 100, y: 40, inX: -20, inY: -10, outX: 0, outY: 0 }] }] },
    });
    const frame = rect("f1", { kind: "frame", clipsContent: true, name: "Screen", meta: { role: "screen" } });
    const child = rect("c1", { parentId: "f1" });
    const parsed = parseClipboard(serializeNodes([path, frame, child]));
    if (!parsed.ok) throw new Error("refused");
    expect(parsed.nodes.find((n) => n.id === "v1")!.vector!.subpaths[0]!.anchors).toEqual(path.vector!.subpaths[0]!.anchors);
    expect(parsed.nodes.find((n) => n.id === "f1")).toMatchObject({ kind: "frame", clipsContent: true, name: "Screen", meta: { role: "screen" } });
    expect(parsed.nodes.find((n) => n.id === "c1")!.parentId).toBe("f1");
  });

  it("a screen is duplicated beside the original, and again beside the copy", () => {
    installScene([
      rect("f1", { kind: "frame", x: 0, y: 0, width: 390, height: 844 }),
      rect("c1", { parentId: "f1", x: 10, y: 10, width: 50, height: 50 }),
    ]);
    useScene.getState().setSelection(["f1"]);
    const at = (id: string) => useScene.getState().scene!.nodes.at(id)!;
    const [a] = duplicateSelection();
    expect(at(a!)).toMatchObject({ x: 430, y: 0, name: "Rettangolo 2" });
    // What is in it comes along, where it was inside the screen.
    const inside = [...useScene.getState().scene!.nodes.values()].find((n) => n.parentId === a)!;
    expect(inside).toMatchObject({ x: 10, y: 10 });
    useScene.getState().setSelection(["f1"]);
    const [b] = duplicateSelection();
    expect(at(b!)).toMatchObject({ x: 860, y: 0, name: "Rettangolo 3" });
    // The second copy is past the 800 px of the view: the view pulls back to hold the original and the copy.
    const cam = useScene.getState().camera;
    expect(cam.zoom).toBeLessThan(1);
    expect((860 + 390) * cam.zoom + cam.x).toBeLessThanOrEqual(800);
    expect(0 * cam.zoom + cam.x).toBeGreaterThanOrEqual(0);
    // A plain layer keeps the small step aside.
    useScene.getState().setSelection([inside.id]);
    const [c] = duplicateSelection();
    expect(at(c!)).toMatchObject({ x: 10 + PASTE_OFFSET, y: 10 + PASTE_OFFSET });
  });

  it("pastes into the screen chosen, where the copy stood in its own or in the middle", async () => {
    setClipboard(null);
    installScene([
      rect("s1", { kind: "frame", x: 0, y: 0, width: 400, height: 800 }),
      rect("s2", { kind: "frame", x: 500, y: 0, width: 400, height: 800 }),
      rect("tiny", { kind: "frame", x: 1000, y: 0, width: 200, height: 200 }),
      rect("btn", { parentId: "s1", x: 20, y: 700, width: 100, height: 40 }),
    ]);
    const store = () => useScene.getState();
    store().setSelection(["btn"]);
    await copySelection();
    const pasteOn = async (ids: string[]) => {
      store().setSelection(ids);
      const [id] = await pasteClipboard();
      return store().scene!.nodes.at(id!)!;
    };
    expect(await pasteOn(["s2"])).toMatchObject({ parentId: "s2", x: 20, y: 700 });
    expect(await pasteOn(["s2"])).toMatchObject({ parentId: "s2", x: 20 + PASTE_OFFSET, y: 700 + PASTE_OFFSET });
    expect(await pasteOn(["tiny"])).toMatchObject({ parentId: "tiny", x: 50, y: 80 });
    expect(await pasteOn(["btn"])).toMatchObject({ parentId: "s1" });
    // A whole screen goes beside, never inside another.
    store().setSelection(["tiny"]);
    await copySelection();
    expect((await pasteOn(["s2"])).parentId).toBe(store().scene!.nodes.at("s2")!.parentId);
  });

  it("pastes into the card chosen in a screen, unless it is another card like it", async () => {
    setClipboard(null);
    installScene([
      rect("s1", { kind: "frame", x: 0, y: 0, width: 400, height: 800 }),
      rect("c1", { kind: "frame", parentId: "s1", x: 20, y: 20, width: 200, height: 100 }),
      rect("c2", { kind: "frame", parentId: "s1", x: 20, y: 140, width: 200, height: 100 }),
      rect("dot", { parentId: "s1", x: 300, y: 700, width: 20, height: 20 }),
    ]);
    const store = () => useScene.getState();
    const copyTo = async (from: string, to: string[]) => {
      if (from) { store().setSelection([from]); await copySelection(); }
      if (to.length) store().setSelection(to);
      const [id] = await pasteClipboard();
      return store().scene!.nodes.at(id!)!;
    };
    expect(await copyTo("dot", ["c1"])).toMatchObject({ parentId: "c1", x: 90, y: 40 });
    // Again, with the copy selected: the same card, one step aside.
    expect(await copyTo("", [])).toMatchObject({ parentId: "c1", x: 90 + PASTE_OFFSET, y: 40 + PASTE_OFFSET });
    expect(await copyTo("c1", ["c2"])).toMatchObject({ parentId: "s1" });
  });

  it("repeats the distance a copy was moved by, until something else is selected", () => {
    installScene([rect("f", { kind: "frame", x: 0, y: 0, width: 600, height: 400 }), rect("a", { parentId: "f", x: 10, y: 20, width: 100, height: 100 })]);
    const store = () => useScene.getState();
    const at = (id: string) => { const n = store().scene!.nodes.at(id)!; return [n.x, n.y]; };
    const move = (id: string, x: number, y: number) => { store().beginGesture(); store().endGesture([makeSetPropsOp(id, { x, y }, ["x", "y"])]); };
    store().setSelection(["a"]);
    const [b] = duplicateSelection();
    expect(at(b!)).toEqual([26, 36]);
    move(b!, 140, 20);
    const [c] = duplicateSelection();
    expect(at(c!)).toEqual([270, 20]);
    const [d] = duplicateSelection();
    expect(at(d!)).toEqual([400, 20]);
    move(d!, 400, 50); // moved again: the new distance counts
    expect(at(duplicateSelection()[0]!)).toEqual([530, 80]);
    store().setSelection(["a"]);
    expect(at(duplicateSelection()[0]!)).toEqual([26, 36]);
    // An agent's duplicate does not take up where a person left off.
    move(store().selection[0]!, 10, 200);
    expect(at(duplicateSelection({ repeat: false })[0]!)).toEqual([26, 216]);
  });

  it("screens moved below the original go on below it", () => {
    installScene([rect("s", { kind: "frame", x: 0, y: 0, width: 390, height: 844 })]);
    useScene.getState().setSelection(["s"]);
    const [b] = duplicateSelection();
    useScene.getState().beginGesture();
    useScene.getState().endGesture([makeSetPropsOp(b!, { x: 0, y: 900 }, ["x", "y"])]);
    const [c] = duplicateSelection();
    expect(useScene.getState().scene!.nodes.at(c!)).toMatchObject({ x: 0, y: 1800, name: "Rettangolo 3" });
  });

  it("the copy of a screen has a route and a component of its own", () => {
    installScene([rect("s1", { kind: "frame", x: 0, y: 0, width: 390, height: 844, name: "Choose", meta: { "code.route": "/choose", "code.component": "Choose", "test.id": "choose", status: "tested" } })]);
    useScene.getState().setSelection(["s1"]);
    const [a] = duplicateSelection();
    useScene.getState().setSelection(["s1"]);
    const [b] = duplicateSelection();
    const at = (id: string) => useScene.getState().scene!.nodes.get(id)!;
    expect(at(a!).meta).toMatchObject({ "code.route": "/choose-2", "code.component": "Choose2", "test.id": "choose" });
    expect(at(b!).meta).toMatchObject({ "code.route": "/choose-3", "code.component": "Choose3" });
    expect(at("s1").meta).toMatchObject({ "code.route": "/choose", "code.component": "Choose", status: "tested" });
    // "Tested" was said of the original: the copy is a screen nobody has built yet.
    expect(at(a!).meta!.status).toBeUndefined();
    expect(at(b!).meta!.status).toBeUndefined();

    // The same for a screen with no route written yet: its new name is what says it is a copy.
    installScene([rect("p1", { kind: "frame", x: 0, y: 0, width: 390, height: 844, name: "Plain", meta: { status: "implemented" } })]);
    useScene.getState().setSelection(["p1"]);
    const [p] = duplicateSelection();
    expect(at(p!)).toMatchObject({ name: "Plain 2" });
    expect(at(p!).meta?.status).toBeUndefined();
    expect(at("p1").meta!.status).toBe("implemented");
  });

  it("a duplicated screen keeps its links: from its own button, to the same destination", () => {
    installScene([
      rect("s1", { kind: "frame", x: 0, y: 0, width: 390, height: 844 }),
      rect("btn", { parentId: "s1", x: 10, y: 700, width: 100, height: 40 }),
      rect("s2", { kind: "frame", x: 430, y: 0, width: 390, height: 844 }),
    ]);
    const link = { id: "t1", flowId: "flow1", fromId: "s1", toId: "s2", label: "", trigger: "click", elementId: "btn", guard: "", effect: "" };
    useScene.getState().setScene({ ...useScene.getState().scene!, transitions: { t1: link }, flows: { flow1: { id: "flow1", name: "Flow", description: "", startId: "s1" } } });
    useScene.getState().setSelection(["s1"]);
    const [copy] = duplicateSelection();
    const scene = useScene.getState().scene!;
    const made = Object.values(scene.transitions).filter((t) => t.id !== "t1");
    expect(made).toHaveLength(1);
    const button = [...scene.nodes.values()].find((n) => n.parentId === copy)!;
    expect(made[0]).toMatchObject({ fromId: copy, toId: "s2", elementId: button.id, trigger: "click", flowId: "flow1" });
    // The original's link is untouched, and one undo takes screen and link back together.
    expect(scene.transitions.t1).toEqual(link);
    useScene.getState().undo();
    expect(Object.keys(useScene.getState().scene!.transitions)).toEqual(["t1"]);
  });

  it("screens pasted into another document bring the links between them, and their flow", async () => {
    const clip = clipboardStub();
    setClipboard(clip);
    installScene([
      rect("s1", { kind: "frame", x: 0, y: 0, width: 390, height: 844, name: "Home" }),
      rect("btn", { parentId: "s1", x: 10, y: 700, width: 100, height: 40 }),
      rect("s2", { kind: "frame", x: 430, y: 0, width: 390, height: 844, name: "Done" }),
      rect("s3", { kind: "frame", x: 860, y: 0, width: 390, height: 844, name: "Left behind" }),
    ]);
    const link = { id: "t1", flowId: "flow1", fromId: "s1", toId: "s2", label: "Go", trigger: "click", elementId: "btn", guard: "", effect: "" };
    const out = { ...link, id: "t2", fromId: "s2", toId: "s3", elementId: "" };
    useScene.getState().setScene({ ...useScene.getState().scene!, transitions: { t1: link, t2: out }, flows: { flow1: { id: "flow1", name: "Sign up", description: "", startId: "s1" } } });
    useScene.getState().setSelection(["s1", "s2"]);
    expect(await copySelection()).toBe(true);
    const text = clip.writeText.mock.calls.at(-1)?.[0] ?? clipboardMemory.text;

    // Another document: nothing of the first is here.
    const other = emptyScene("doc-2", "Other");
    useScene.getState().setScene(other);
    useScene.getState().setScene({ ...other, flows: { own: { id: "own", name: "Sign up", description: "", startId: "" } } });
    clipboardMemory.nodes = null;
    clip.readText.mockResolvedValue(text);
    const pasted = await pasteClipboard();
    expect(pasted).toHaveLength(2);
    const scene = useScene.getState().scene!;
    const flows = Object.values(scene.flows);
    expect(flows).toHaveLength(2);
    const home = [...scene.nodes.values()].find((n) => n.name === "Home")!;
    const done = [...scene.nodes.values()].find((n) => n.name === "Done")!;
    // This document had a "Sign up" of its own: the one that came is told apart.
    const came = flows.find((f) => f.id !== "own")!;
    expect(came).toMatchObject({ name: "Sign up 2", startId: home.id });
    // Only the link BETWEEN the two: the one to the screen left behind has nowhere to go.
    const links = Object.values(scene.transitions);
    expect(links).toHaveLength(1);
    const button = [...scene.nodes.values()].find((n) => n.parentId === home.id)!;
    expect(links[0]).toMatchObject({ flowId: came.id, fromId: home.id, toId: done.id, elementId: button.id, label: "Go" });
    // One undo takes screens, flow and link away together.
    useScene.getState().undo();
    const undone = useScene.getState().scene!;
    expect(undone.nodes.size).toBe(0);
    expect(Object.keys(undone.flows)).toEqual(["own"]);

    // Into a BOOK the screens come as boxes of the layout: no flow, no links.
    const book = emptyScene("doc-3", "Book");
    useScene.getState().setScene({ ...book, settings: { ...book.settings, vertical: "publishing" } as typeof book.settings });
    clipboardMemory.nodes = null;
    expect(await pasteClipboard()).toHaveLength(2);
    const inBook = useScene.getState().scene!;
    expect(Object.keys(inBook.flows)).toHaveLength(0);
    expect(Object.keys(inBook.transitions)).toHaveLength(0);
  });

  it("damaged links in a payload cost the links, never the paste", async () => {
    const clip = clipboardStub();
    setClipboard(clip);
    installScene([
      rect("s1", { kind: "frame", x: 0, y: 0, width: 390, height: 844, name: "Home" }),
      rect("s2", { kind: "frame", x: 430, y: 0, width: 390, height: 844, name: "Done" }),
    ]);
    const link = { id: "t1", flowId: "flow1", fromId: "s1", toId: "s2", label: "", trigger: "click", elementId: "", guard: "", effect: "" };
    useScene.getState().setScene({ ...useScene.getState().scene!, transitions: { t1: link }, flows: { flow1: { id: "flow1", name: "Flow", description: "", startId: "s1" } } });
    useScene.getState().setSelection(["s1", "s2"]);
    expect(await copySelection()).toBe(true);
    const payload = JSON.parse(clip.writeText.mock.calls.at(-1)?.[0] ?? clipboardMemory.text);
    for (const carried of [
      "nonsense",
      { links: [{ ...link, animation: "explode" }, { ...link, durationMs: -5 }, { ...link, flowId: "nowhere" }, null, 7], flows: payload.carried.flows },
      { links: [{ ...link, fromId: "ghost" }, { ...link, elementId: "ghost" }], flows: "x" },
    ]) {
      useScene.getState().setScene(emptyScene("doc-2", "Other"));
      clipboardMemory.nodes = null;
      clip.readText.mockResolvedValue(JSON.stringify({ ...payload, carried }));
      expect(await pasteClipboard()).toHaveLength(2);
      const scene = useScene.getState().scene!;
      expect(scene.nodes.size).toBe(2);
      expect(Object.keys(scene.transitions)).toHaveLength(0);
      // ...and no empty flow is left behind for links that could not be made.
      expect(Object.keys(scene.flows)).toHaveLength(0);
    }
  });

  it("a screen that is cut and pasted comes back with the links it had", async () => {
    setClipboard(clipboardStub());
    installScene([
      rect("s1", { kind: "frame", x: 0, y: 0, width: 390, height: 844, name: "Home" }),
      rect("btn", { parentId: "s1", x: 10, y: 700, width: 100, height: 40 }),
      rect("s2", { kind: "frame", x: 430, y: 0, width: 390, height: 844 }),
    ]);
    const link = { id: "t1", flowId: "flow1", fromId: "s1", toId: "s2", label: "", trigger: "click", elementId: "btn", guard: "", effect: "" };
    const coming = { ...link, id: "t2", fromId: "s2", toId: "s1", elementId: "", trigger: "back" };
    useScene.getState().setScene({ ...useScene.getState().scene!, transitions: { t1: link, t2: coming }, flows: { flow1: { id: "flow1", name: "Flow", description: "", startId: "s1" } } });
    useScene.getState().setSelection(["s1"]);
    expect(await cutSelection()).toBe(true);
    // The screen is gone, and its link with it (as the server does on a delete).
    const gone = useScene.getState().scene!;
    expect(gone.nodes.has("s1")).toBe(false);
    expect(gone.flows.flow1!.startId).toBe("");
    useScene.getState().setScene({ ...gone, transitions: {} });
    const [back] = await pasteClipboard();
    const scene = useScene.getState().scene!;
    const button = [...scene.nodes.values()].find((n) => n.parentId === back)!;
    const links = Object.values(scene.transitions);
    expect(links).toHaveLength(2);
    expect(links.find((t) => t.fromId === back)).toMatchObject({ toId: "s2", elementId: button.id });
    // The link that CAME to it leads to it again.
    expect(links.find((t) => t.fromId === "s2")).toMatchObject({ toId: back, trigger: "back" });
    // The flow started on it, and starts on it again.
    expect(scene.flows.flow1!.startId).toBe(back);
    // In its own place and under its own name: nothing else took either.
    expect(scene.nodes.at(back!)).toMatchObject({ x: 0, y: 0, name: "Home" });
    // Pasted a second time: a second screen with its own way out, but the way in still leads to the first.
    await pasteClipboard();
    const twice = Object.values(useScene.getState().scene!.transitions);
    expect(twice).toHaveLength(3);
    expect(twice.filter((t) => t.fromId === "s2")).toHaveLength(1);
    expect(useScene.getState().scene!.flows.flow1!.startId).toBe(back);
  });

  it("a large copy survives the trip through the HTML flavour, accents included", () => {
    const big = "é€ " + "a".repeat(600_000);
    expect(fromBase64(toBase64(big))).toBe(big);
  });

  it("cells too many for one table are pasted as text, and it says so", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([]);
    useScene.setState({ notice: null });
    cb.readText.mockResolvedValue(Array.from({ length: 101 }, (_, i) => `a${i}\tb${i}`).join("\n"));
    const pasted = await pasteClipboard();
    expect(useScene.getState().scene!.nodes.at(pasted[0]!)).toMatchObject({ kind: "text" });
    expect(useScene.getState().notice).toBe("The copied cells are too many for one table (at most 100 rows and 100 columns): they were pasted as text.");
  });

  it("only a regular grid is a table: a paragraph with a tab in it stays text", () => {
    expect(tabularRows("a\tb\nc\td")).toEqual([["a", "b"], ["c", "d"]]);
    expect(tabularRows("one line\twith a tab")).toBeNull();
    expect(tabularRows("a\tb\nno tab here")).toBeNull();
    expect(tabularRows("a\nb\nc")).toBeNull();
  });

  it("text copied elsewhere is pasted as a text layer, and the previous copy is NOT pasted in its place", async () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    await copySelection();
    // Someone else (the browser, another application) overwrites the clipboard.
    cb.readText.mockResolvedValue("some text copied elsewhere");

    // What is pasted is what the clipboard holds now: that text, as a text layer. Never the rectangle.
    const pasted = await pasteClipboard();
    expect(pasted).toHaveLength(1);
    const scene = useScene.getState().scene!;
    expect([...scene.nodes.ids()]).toHaveLength(2);
    expect(scene.nodes.at(pasted[0])).toMatchObject({ kind: "text", name: "some text copied elsewhere" });
    expect(useScene.getState().selection).toEqual(pasted);
    // One gesture: a single undo takes it away.
    expect(useScene.getState().undoStack).toHaveLength(1);
    // Pasted again, it does not land on top of the first.
    const again = await pasteClipboard();
    const [one, two] = [scene.nodes.at(pasted[0])!, useScene.getState().scene!.nodes.at(again[0])!];
    expect([two.x - one.x, two.y - one.y]).toEqual([16, 16]);
  });

  // ...but if our copy never reached the system clipboard
  // (write denied, document unfocused), the in-memory buffer is the ONLY
  // copy that exists: there the fallback remains the only sensible thing.
  it("falls back anyway when the system WRITE had failed", async () => {
    const cb = clipboardStub();
    cb.writeText.mockRejectedValue(new Error("permission denied"));
    setClipboard(cb);
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    await copySelection();
    cb.readText.mockResolvedValue("some text copied elsewhere");

    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(2);
  });

  it("does not paste with an open gesture (a drag in progress): deferred, like undo/redo", async () => {
    setClipboard(clipboardStub(serializeNodes([rect("n1")])));
    installScene([]);
    useScene.getState().beginGesture();
    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(0);
  });
});

// --- duplicate --------------------------------------------------------------

describe("pasting on another page", () => {
  const twoPages = (nodes: NodeLite[]) => {
    const s = emptyScene("doc-1", "Untitled");
    s.pages = [{ id: "page1", name: "One" }, { id: "page2", name: "Two" }];
    for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
    useScene.getState().setScene(s);
    useScene.getState().setCurrentPage("page1");
  };
  const copyThenOpen2 = async (id: string) => {
    useScene.getState().setSelection([id]);
    await copySelection();
    useScene.getState().setCurrentPage("page2");
  };
  const at = (id: string) => useScene.getState().scene!.nodes.at(id)!;

  // It went back to page 1, out of sight, and page 2 stayed empty around a selection of nothing.
  it("lands on the page on screen, in the same place, then one step aside", async () => {
    setClipboard(clipboardStub());
    twoPages([rect("a")]);
    await copyThenOpen2("a");
    const [first] = await pasteClipboard();
    expect(at(first)).toMatchObject({ parentId: "page2", x: 10, y: 20 });
    expect(useScene.getState().selection).toEqual([first]);
    const [second] = await pasteClipboard();
    expect(at(second)).toMatchObject({ parentId: "page2", x: 10 + PASTE_OFFSET, y: 20 + PASTE_OFFSET });
  });

  it("something copied out of a screen lands where it stood on the page", async () => {
    setClipboard(clipboardStub());
    twoPages([rect("f", { kind: "frame", x: 100, y: 200, width: 300, height: 300 }), rect("in", { parentId: "f" })]);
    await copyThenOpen2("in");
    const [id] = await pasteClipboard();
    expect(at(id)).toMatchObject({ parentId: "page2", x: 110, y: 220, rotation: 0 });
  });

  it("a screen keeps what is in it, its place, and takes a name and a route of its own", async () => {
    setClipboard(clipboardStub());
    twoPages([rect("f", { kind: "frame", name: "Home", x: 100, y: 200, meta: { [META_KEYS.route]: "/home" } }), rect("in", { parentId: "f" })]);
    await copyThenOpen2("f");
    const [id] = await pasteClipboard();
    expect(at(id)).toMatchObject({ parentId: "page2", name: "Home 2", x: 100, y: 200 });
    expect([...useScene.getState().scene!.nodes.values()].filter((n) => n.parentId === id)).toHaveLength(1);
    expect(at(id).meta?.[META_KEYS.route]).toBe("/home-2");
  });
});

describe("duplicateSelection", () => {
  it("duplicates the selection with the offset, and selects the copies", () => {
    installScene([rect("n1", { x: 100, y: 200 })]);
    useScene.getState().setSelection(["n1"]);

    const ids = duplicateSelection();

    const scene = useScene.getState().scene!;
    expect(ids).toHaveLength(1);
    expect([...scene.nodes.ids()]).toHaveLength(2);
    expect(scene.nodes.at(ids[0]).x).toBe(100 + PASTE_OFFSET);
    expect(scene.nodes.at(ids[0]).y).toBe(200 + PASTE_OFFSET);
    expect(useScene.getState().selection).toEqual(ids);
  });

  it("is a SINGLE gesture on several nodes too", () => {
    installScene([rect("n1"), rect("n2", { orderKey: "a000002" })]);
    useScene.getState().setSelection(["n1", "n2"]);

    duplicateSelection();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(4);
    expect(useScene.getState().undoStack).toHaveLength(1);

    useScene.getState().undo();
    expect([...useScene.getState().scene!.nodes.ids()].sort()).toEqual(["n1", "n2"]);
  });

  it("does NOT touch the clipboard: duplicating is not copying", () => {
    const cb = clipboardStub();
    setClipboard(cb);
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);

    duplicateSelection();
    expect(cb.writeText).not.toHaveBeenCalled();
  });

  it("does nothing without a selection", () => {
    installScene([rect("n1")]);
    expect(duplicateSelection()).toEqual([]);
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["n1"]);
  });
});

// --- shortcuts --------------------------------------------------------------

describe("attachClipboardShortcuts", () => {
  let detach: () => void = () => {};

  afterEach(() => {
    detach();
    detach = () => {};
    document.body.replaceChildren();
  });

  function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window): void {
    const e = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
  }

  it("Ctrl+D duplicates the selection", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);

    press("d");
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(2);
  });

  it("in Develop, where the code covers the page, does not duplicate or cut", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    useFlowUi.setState({ mode: "dev" });
    try {
      press("d");
      press("x");
      expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["n1"]);
    } finally {
      useFlowUi.setState({ mode: "design" });
    }
  });

  it("inside a dialog the keys belong to the dialog", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    const button = dialog.appendChild(document.createElement("button"));
    press("d", {}, button);
    press("x", {}, button);
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["n1"]);
  });

  it("Ctrl+C then Ctrl+V copy and paste", async () => {
    setClipboard(clipboardStub());
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);

    press("c");
    await vi.waitFor(() => expect(useScene.getState().selection).toEqual(["n1"]));
    press("v");
    await vi.waitFor(() => expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(2));
  });

  it("ignores the shortcuts inside a text field (there copy belongs to the field)", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    const input = document.createElement("input");
    document.body.appendChild(input);

    press("d", {}, input);
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(1);
  });

  it("keeps working with the focus on an option just chosen: a radio or a checkbox is not typed in", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    let expected = 1;
    for (const type of ["radio", "checkbox", "range"]) {
      const input = document.createElement("input");
      input.type = type;
      document.body.appendChild(input);
      useScene.getState().setSelection(["n1"]);
      press("d", {}, input);
      expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(++expected);
    }
    // A field one types in still keeps its own Ctrl+D, whatever its type.
    for (const type of ["text", "number", "search"]) {
      const input = document.createElement("input");
      input.type = type;
      document.body.appendChild(input);
      press("d", {}, input);
      expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(expected);
    }
  });

  it("ignores a key without the modifier, and Ctrl+Shift+D (which is another shortcut)", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);

    press("d", { ctrlKey: false });
    press("d", { shiftKey: true });
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(1);
  });

  it("the cleanup really detaches the listener", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);
    detach();
    detach = () => {};

    press("d");
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(1);
  });

  it("prevents the default ONLY when it handles the key", () => {
    detach = attachClipboardShortcuts();
    installScene([rect("n1")]);
    useScene.getState().setSelection(["n1"]);

    const handled = new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(handled);
    expect(handled.defaultPrevented).toBe(true);

    const other = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
  });
});

// --- images (track 3) -------------------------------------------------------

function imageNode(id: string, hash: string, over: Partial<NodeLite> = {}): NodeLite {
  return rect(id, { kind: "image", cornerRadius: 0, name: "logo.png", image: { assetHash: hash }, ...over });
}

describe("clipboard: images", () => {
  it("copies and re-reads an image node keeping its hash", () => {
    // `image` is in KNOWN_KINDS: without it, this payload would have been rejected
    // as "unsupported" -- which is the guarantee that a NEW type is never pasted
    // degraded to a rectangle.
    const parsed = parseClipboard(serializeNodes([imageNode("n1", "abc123")]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.nodes[0].kind).toBe("image");
    expect(parsed.nodes[0].image?.assetHash).toBe("abc123");
  });

  it("an image without a readable hash pastes as a placeholder, it does not fail the paste", () => {
    const parsed = parseClipboard(JSON.stringify({
      format: CLIPBOARD_FORMAT,
      version: CLIPBOARD_VERSION,
      nodes: [{ id: "n1", kind: "image" }],
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.nodes[0].image?.assetHash).toBe("");
  });

  it("the paste gives a NEW id but the SAME hash: the bytes are not duplicated", () => {
    // It is content addressing that makes this correct: two nodes
    // pointing at the same sha256 are a single file on disk.
    const scene = emptyScene("doc-1", "Untitled");
    const { ops } = pasteOps(scene, [imageNode("n1", "abc123")]);
    const node = ops[0].kind.case === "createNode" ? ops[0].kind.value.node! : null;
    expect(node?.id).not.toBe("n1");
    expect(node?.shape.case).toBe("image");
    expect(node?.shape.case === "image" ? node.shape.value.assetHash : "").toBe("abc123");
  });
});

describe("pasteClipboard: a picture on the system clipboard", () => {
  const picture = () => [{ types: ["image/png"], getType: async () => new Blob(["x"], { type: "image/png" }) }];
  beforeEach(() => dropped.dropImages.mockClear());

  it("a clipboard with no text and a picture puts the picture on the canvas", async () => {
    setClipboard({ ...clipboardStub(null), read: vi.fn(async () => picture()) } as unknown as ClipboardStub);
    installScene([]);
    await pasteClipboard();
    expect(dropped.dropImages).toHaveBeenCalledTimes(1);
    const [files] = dropped.dropImages.mock.calls[0];
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: "pasted.png", type: "image/png" });
    // With something already centred where it would land, the paste steps aside instead of covering it.
    const [, first] = dropped.dropImages.mock.calls[0];
    installScene([rect("there", { x: first.x - 15, y: first.y - 20, width: 30, height: 40 })]);
    await pasteClipboard();
    const [, second] = dropped.dropImages.mock.calls[1];
    expect([second.x - first.x, second.y - first.y]).toEqual([16, 16]);
  });

  it("layers copied here win over a picture: the text payload is pasted, the picture is not read", async () => {
    const read = vi.fn(async () => picture());
    setClipboard({ ...clipboardStub(serializeNodes([rect("n1")])), read } as unknown as ClipboardStub);
    installScene([]);
    await pasteClipboard();
    expect(read).not.toHaveBeenCalled();
    expect(dropped.dropImages).not.toHaveBeenCalled();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(1);
  });

  it("a clipboard that cannot be read, or holds no picture, pastes nothing and does not fail", async () => {
    setClipboard({ ...clipboardStub(null), read: vi.fn(async () => { throw new Error("denied"); }) } as unknown as ClipboardStub);
    installScene([]);
    await expect(pasteClipboard()).resolves.toEqual([]);
    setClipboard({ ...clipboardStub(null), read: vi.fn(async () => [{ types: ["text/html"], getType: async () => new Blob([]) }]) } as unknown as ClipboardStub);
    await expect(pasteClipboard()).resolves.toEqual([]);
    expect(dropped.dropImages).not.toHaveBeenCalled();
  });
});

describe("cutSelection", () => {
  it("copies, then removes the selection in one undoable step; a paste brings it back", async () => {
    setClipboard(clipboardStub());
    installScene([rect("n1"), rect("n2", { orderKey: "a000002" })]);
    useScene.getState().setSelection(["n1"]);
    expect(await cutSelection()).toBe(true);
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["n2"]);
    expect(useScene.getState().undoStack).toHaveLength(1);
    await pasteClipboard();
    expect([...useScene.getState().scene!.nodes.ids()]).toHaveLength(2);
  });

  it("with nothing selected it removes nothing", async () => {
    setClipboard(clipboardStub());
    installScene([rect("n1")]);
    expect(await cutSelection()).toBe(false);
    expect([...useScene.getState().scene!.nodes.ids()]).toEqual(["n1"]);
  });
});
