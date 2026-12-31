import { beforeEach, describe, expect, it } from "vitest";
import { useScene } from "@/store/store";
import { useAccess } from "@/rpc/access";
import { emptyScene, type NodeLite } from "@/store/types";
import { applyOp } from "@/store/applyOp";
import { createTableOps, readTable } from "@/tools/tableOps";
import { BIG_NUDGE, finishNudge, handleSelectionKey, nudgeOps, selectAllIds, toggleTextLine } from "@/tools/selectionKeys";

const node = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, kind: "rect", visible: true, opacity: 1,
  x: 10, y: 20, width: 50, height: 40, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, ...over,
} as NodeLite);

function install(nodes: NodeLite[], selection: string[] = []) {
  const scene = emptyScene("doc", "Doc");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null });
  useScene.getState().setScene(scene);
  useScene.getState().setSelection(selection);
}
const key = (k: string, over: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key: k, cancelable: true, ...over });
const at = (id: string) => { const n = useScene.getState().scene!.nodes.at(id)!; return [n.x, n.y]; };

beforeEach(() => { finishNudge(); install([]); });

describe("nudgeOps", () => {
  it("moves each selected node once: a child of a selected parent goes with the parent, a locked one stays", () => {
    install([node("frame", { kind: "frame" }), node("child", { parentId: "frame" }), node("locked", { locked: true }), node("free")]);
    const ops = nudgeOps(useScene.getState().scene!, ["frame", "child", "locked", "free"], 3, 0);
    expect(ops.map((o) => o.kind.case === "setProps" && o.kind.value.id)).toEqual(["frame", "free"]);
  });

  it("writes only the coordinate that moves, so two people nudging one layer in different directions both count", () => {
    install([node("free", { x: 10, y: 20 })]);
    const paths = (dx: number, dy: number) => {
      const o = nudgeOps(useScene.getState().scene!, ["free"], dx, dy)[0];
      return o.kind.case === "setProps" ? o.kind.value.mask?.paths : null;
    };
    expect(paths(1, 0)).toEqual(["x"]);
    expect(paths(0, -10)).toEqual(["y"]);
    expect(paths(1, 1)).toEqual(["x", "y"]);
    expect(nudgeOps(useScene.getState().scene!, ["free"], 0, 0)).toEqual([]);
  });
});

describe("selectAllIds", () => {
  it("takes what sits on the page and can be picked, not what is inside a frame, hidden or locked", () => {
    install([node("a"), node("inside", { parentId: "a" }), node("hidden", { visible: false }), node("locked", { locked: true }), node("b")]);
    expect(selectAllIds(useScene.getState().scene!, "page1").sort()).toEqual(["a", "b"]);
  });
});

describe("selectAllIds inside a container", () => {
  it("with the selection inside one screen it takes that screen's objects; across two parents, the page's", () => {
    install([node("f", { kind: "frame" }), node("x", { parentId: "f" }), node("y", { parentId: "f" }), node("g", { kind: "frame" }), node("z", { parentId: "g" })]);
    const scene = useScene.getState().scene!;
    expect(selectAllIds(scene, "page1", ["x"]).sort()).toEqual(["x", "y"]);
    expect(selectAllIds(scene, "page1", ["x", "z"]).sort()).toEqual(["f", "g"]);
    expect(selectAllIds(scene, "page1", ["f"]).sort()).toEqual(["f", "g"]);
  });
});

describe("handleSelectionKey", () => {
  it("an arrow moves the selection by one, with Shift by ten, as one undoable step each", () => {
    install([node("a")], ["a"]);
    const e = key("ArrowRight");
    expect(handleSelectionKey(e, true)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(at("a")).toEqual([11, 20]);
    handleSelectionKey(key("ArrowUp", { shiftKey: true }), true);
    expect(at("a")).toEqual([11, 20 - BIG_NUDGE]);
    finishNudge();
    expect(useScene.getState().undoStack).toHaveLength(2);
  });

  it("an arrow held down is one change, written when the key comes up: one undo takes it all back", () => {
    install([node("a"), node("b")], ["a", "b"]);
    const sent: string[] = [];
    useScene.setState({ sync: { submit: (op: { opId: string }) => { sent.push(op.opId); useScene.getState().apply(op as never, true); } } as never });
    for (let i = 0; i < 30; i++) handleSelectionKey(key("ArrowRight", { repeat: i > 0 }), true);
    expect(at("a")).toEqual([40, 20]); // on screen at once
    expect(sent).toHaveLength(0);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight" }));
    expect(at("b")).toEqual([40, 20]);
    expect(sent).toHaveLength(2); // one per layer, not one per repeat
    expect(useScene.getState().gesture).toBeNull();
    useScene.getState().undo();
    expect(at("a")).toEqual([10, 20]);
  });

  it("what begins while the arrow is held finds the nudge written: a key, a click, leaving the window", () => {
    for (const begin of [new KeyboardEvent("keydown", { key: "Control" }), new Event("pointerdown"), new Event("blur")]) {
      install([node("a")], ["a"]);
      handleSelectionKey(key("ArrowDown"), true);
      expect(useScene.getState().gesture).not.toBeNull();
      window.dispatchEvent(begin);
      expect(useScene.getState().gesture).toBeNull();
      expect(at("a")).toEqual([10, 21]);
      expect(useScene.getState().undoStack).toHaveLength(1);
    }
  });

  it("a step on many layers updates the interface once, not once per layer", () => {
    const ids = Array.from({ length: 50 }, (_, i) => `n${i}`);
    install(ids.map((id) => node(id)), ids);
    handleSelectionKey(key("ArrowRight"), true);
    let updates = 0;
    const off = useScene.subscribe(() => { updates++; });
    handleSelectionKey(key("ArrowRight", { repeat: true }), true);
    off();
    expect(updates).toBe(1);
    expect(at("n49")).toEqual([12, 20]);
  });

  it("a layer deleted by someone else during the hold is not written back", () => {
    install([node("a"), node("b")], ["a", "b"]);
    handleSelectionKey(key("ArrowRight"), true);
    const st = useScene.getState();
    st.apply({ opId: "x", kind: { case: "deleteNode", value: { id: "b" } } } as never);
    finishNudge();
    expect(useScene.getState().scene!.nodes.has("b")).toBe(false);
    expect(at("a")).toEqual([11, 20]);
  });

  it("through a link that cannot edit, the keys that change the document do nothing and those that select still work", () => {
    install([node("a")], ["a"]);
    useAccess.setState({ role: "view" });
    try {
      expect(handleSelectionKey(key("ArrowRight"), true)).toBe(false);
      expect(at("a")).toEqual([10, 20]);
      handleSelectionKey(key("h", { ctrlKey: true, shiftKey: true, code: "KeyH" }), true);
      handleSelectionKey(key("]", { ctrlKey: true, code: "BracketRight" }), true);
      expect(useScene.getState().undoStack).toHaveLength(0);
      expect(handleSelectionKey(key("Escape"), true)).toBe(true);
      expect(useScene.getState().selection).toEqual([]);
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("an arrow with nothing selected, or in the middle of a drag, is left alone", () => {
    install([node("a")]);
    expect(handleSelectionKey(key("ArrowRight"), true)).toBe(false);
    install([node("a")], ["a"]);
    expect(handleSelectionKey(key("ArrowRight"), false)).toBe(false);
    expect(at("a")).toEqual([10, 20]);
  });

  it("Ctrl/Cmd+A selects the layers with the focus on a button just clicked, and leaves a list its own", () => {
    install([node("a"), node("b")]);
    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    try {
      const press = (taken: boolean) => {
        const e = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true });
        button.addEventListener("keydown", (ev) => { if (taken) ev.preventDefault(); handleSelectionKey(ev, true); }, { once: true });
        button.dispatchEvent(e);
        return e.defaultPrevented;
      };
      press(true);
      expect(useScene.getState().selection).toEqual([]);
      expect(press(false)).toBe(true);
      expect([...useScene.getState().selection].sort()).toEqual(["a", "b"]);
      // The other shortcuts work from there too; the arrows and Enter stay the button's.
      const from = (k: string, init: KeyboardEventInit) => {
        let handled = false;
        const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
        button.addEventListener("keydown", (ev) => { handled = handleSelectionKey(ev, true); }, { once: true });
        button.dispatchEvent(e);
        return handled && e.defaultPrevented;
      };
      expect(from("[", { metaKey: true, code: "BracketLeft" })).toBe(true);
      expect(from("ArrowRight", {})).toBe(false);
      expect(from("Enter", {})).toBe(false);
    } finally { button.remove(); }
  });

  it("Ctrl+A selects the page; Escape lets the selection go, and with none does nothing", () => {
    install([node("a"), node("b")]);
    const all = key("a", { ctrlKey: true });
    expect(handleSelectionKey(all, true)).toBe(true);
    expect(all.defaultPrevented).toBe(true);
    expect([...useScene.getState().selection].sort()).toEqual(["a", "b"]);
    expect(handleSelectionKey(key("Escape"), true)).toBe(true);
    expect(useScene.getState().selection).toEqual([]);
    expect(handleSelectionKey(key("Escape"), true)).toBe(false);
  });

  it("Ctrl+] and Ctrl+[ restack the selection, with Shift all the way", () => {
    install([node("a", { orderKey: "a1" }), node("b", { orderKey: "a2" }), node("c", { orderKey: "a3" })], ["a"]);
    const order = () => [...useScene.getState().scene!.nodes.values()].sort((x, y) => (x.orderKey < y.orderKey ? -1 : 1)).map((n) => n.id).join("");
    const e = key("]", { ctrlKey: true, code: "BracketRight" });
    expect(handleSelectionKey(e, true)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(order()).toBe("bac");
    handleSelectionKey(key("}", { ctrlKey: true, shiftKey: true, code: "BracketRight" }), true);
    expect(order()).toBe("bca");
    handleSelectionKey(key("{", { ctrlKey: true, shiftKey: true, code: "BracketLeft" }), true);
    expect(order()).toBe("abc");
  });

  it("Ctrl+Shift+H hides the selection in one step, and shows it again when all of it is hidden", () => {
    install([node("a"), node("b", { visible: false })], ["a", "b"]);
    const vis = () => ["a", "b"].map((id) => useScene.getState().scene!.nodes.at(id)!.visible);
    const press = () => handleSelectionKey(key("H", { ctrlKey: true, shiftKey: true, code: "KeyH" }), true);
    expect(press()).toBe(true);
    expect(vis()).toEqual([false, false]);
    expect(useScene.getState().undoStack).toHaveLength(1);
    press();
    expect(vis()).toEqual([true, true]);
  });

  it("Enter opens a single selected text for typing, and does nothing for a shape or for two texts", () => {
    install([node("t", { kind: "text" }), node("u", { kind: "text" }), node("r")], ["t"]);
    const e = key("Enter");
    expect(handleSelectionKey(e, true)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(useScene.getState().editingNodeId).toBe("t");
    useScene.getState().endTextEditing();
    useScene.getState().setSelection(["r"]);
    expect(handleSelectionKey(key("Enter"), true)).toBe(false);
    useScene.getState().setSelection(["t", "u"]);
    expect(handleSelectionKey(key("Enter"), true)).toBe(false);
    expect(useScene.getState().editingNodeId).toBeNull();
  });

  it("Ctrl+B and Ctrl+I make the selected texts bold and italic, and plain again when they all are", () => {
    const text = (id: string, fontWeight: string) => node(id, { kind: "text", text: { content: "a", style: { fontFamily: "Inter", fontSize: 16, fontWeight, lineHeight: 1.2, align: "left" } } } as Partial<NodeLite>);
    install([text("t", "400"), text("u", "700"), node("r")], ["t", "u", "r"]);
    const style = (id: string) => useScene.getState().scene!.nodes.at(id)!.text!.style;
    const press = (code: string) => handleSelectionKey(key(code === "KeyB" ? "b" : "i", { ctrlKey: true, code }), true);
    expect(press("KeyB")).toBe(true);
    expect([style("t").fontWeight, style("u").fontWeight]).toEqual(["700", "700"]);
    expect(useScene.getState().undoStack).toHaveLength(1);
    press("KeyB");
    expect([style("t").fontWeight, style("u").fontWeight]).toEqual(["400", "400"]);
    press("KeyI");
    expect([style("t").italic, style("u").italic]).toEqual([true, true]);
    // The palette's underline and strike work alike: one of two underlined, both become so; then neither.
    toggleTextLine("underline");
    expect([style("t").underline, style("u").underline]).toEqual([true, true]);
    toggleTextLine("underline");
    expect([Boolean(style("t").underline), Boolean(style("u").underline)]).toEqual([false, false]);
    // With no text in the selection the key is left to the browser.
    useScene.getState().setSelection(["r"]);
    expect(press("KeyB")).toBe(false);
  });

  it("the arrows do not nudge a table's cell out of its table", () => {
    install([]);
    const made = createTableOps(useScene.getState().scene!, "page1", 0, 0, 2, 2, 100, 28, 1)!;
    const scene = made.ops.reduce(applyOp, useScene.getState().scene!);
    const cell = readTable(scene, made.selection[0]!)!.cells.get("1,1")!;
    expect(nudgeOps(scene, [cell.text!.id, cell.rect!.id], 1, 0)).toEqual([]);
    // The table as a whole still moves.
    expect(nudgeOps(scene, made.selection, 1, 0)).toHaveLength(1);
  });

  it("Enter on a table opens its first cell for typing", () => {
    install([]);
    const made = createTableOps(useScene.getState().scene!, "page1", 0, 0, 2, 2, 100, 28, 1)!;
    useScene.getState().setScene(made.ops.reduce(applyOp, useScene.getState().scene!));
    useScene.getState().setSelection(made.selection);
    expect(handleSelectionKey(key("Enter"), true)).toBe(true);
    const first = readTable(useScene.getState().scene!, made.selection[0]!)!.cells.get("0,0")!.text!.id;
    expect(useScene.getState().editingNodeId).toBe(first);
    expect(useScene.getState().selection).toEqual([first]);
  });

  it("Enter on a container selects what is inside it, and Shift+Enter goes back up to the container", () => {
    install([node("frame", { kind: "frame" }), node("a", { parentId: "frame" }), node("b", { parentId: "frame" }), node("hidden", { parentId: "frame", visible: false }), node("empty")], ["frame"]);
    const sel = () => useScene.getState().selection;
    expect(handleSelectionKey(key("Enter"), true)).toBe(true);
    expect([...sel()].sort()).toEqual(["a", "b"]);
    expect(handleSelectionKey(key("Enter", { shiftKey: true }), true)).toBe(true);
    expect(sel()).toEqual(["frame"]);
    // At the top of the page there is nothing above, and an empty shape has nothing inside: the key is left alone.
    expect(handleSelectionKey(key("Enter", { shiftKey: true }), true)).toBe(false);
    useScene.getState().setSelection(["empty"]);
    expect(handleSelectionKey(key("Enter"), true)).toBe(false);
    expect(sel()).toEqual(["empty"]);
  });

  it("Enter and Shift+Enter work on several containers at once", () => {
    install([node("f1", { kind: "frame" }), node("f2", { kind: "frame" }), node("a", { parentId: "f1" }), node("b", { parentId: "f2" }), node("locked", { parentId: "f2", locked: true })], ["f1", "f2"]);
    const sel = () => [...useScene.getState().selection].sort();
    expect(handleSelectionKey(key("Enter"), true)).toBe(true);
    expect(sel()).toEqual(["a", "b"]);
    expect(handleSelectionKey(key("Enter", { shiftKey: true }), true)).toBe(true);
    expect(sel()).toEqual(["f1", "f2"]);
    // one of them is at the top of the page: there is no container for the whole selection
    useScene.getState().setSelection(["a", "f2"]);
    expect(handleSelectionKey(key("Enter", { shiftKey: true }), true)).toBe(false);
  });

  it("a key pressed on a control that uses arrows itself is not taken", () => {
    install([node("a")], ["a"]);
    const tab = document.createElement("button");
    document.body.append(tab);
    tab.focus();
    const e = key("ArrowRight");
    Object.defineProperty(e, "target", { value: tab });
    expect(handleSelectionKey(e, true)).toBe(false);
    expect(at("a")).toEqual([10, 20]);
    tab.remove();
  });

  it("a plain button just clicked leaves the arrows and Escape to the canvas; a list's item, or after Tab, it keeps them", () => {
    const box = document.body.appendChild(document.createElement("div"));
    const button = box.appendChild(document.createElement("button"));
    const press = (k: string) => {
      let taken: boolean | null = null;
      button.addEventListener("keydown", (e) => { taken = handleSelectionKey(e, true); }, { once: true });
      button.dispatchEvent(key(k, { bubbles: true }));
      finishNudge();
      return taken;
    };
    const click = () => { button.dispatchEvent(new Event("pointerdown", { bubbles: true })); button.focus(); };
    try {
      install([node("a")], ["a"]);
      click();
      expect(press("ArrowRight")).toBe(true);
      expect(at("a")).toEqual([11, 20]);
      expect(press("Enter")).toBe(false);
      expect(press("Escape")).toBe(true);
      expect(useScene.getState().selection).toEqual([]);

      useScene.getState().setSelection(["a"]);
      box.setAttribute("role", "tablist");
      click();
      expect(press("ArrowRight")).toBe(false);
      box.removeAttribute("role");
      click();
      button.dispatchEvent(key("Tab", { bubbles: true }));
      expect(press("ArrowRight")).toBe(false);
      expect(at("a")).toEqual([11, 20]);
    } finally { box.remove(); }
  });
});
