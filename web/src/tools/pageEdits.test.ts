import { beforeEach, describe, expect, it } from "vitest";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import { addPage, canDeletePage, deletePage, duplicatePage, mastersFor, renamePage, setPageMaster } from "@/tools/pageEdits";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}
const node = (id: string, parentId: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const st = () => useScene.getState();
const pages = () => st().scene!.pages;

beforeEach(() => {
  const s = emptyScene("d", "u");
  s.pages = [{ id: "a", name: "One" }, { id: "b", name: "Two", masterId: "m" }, { id: "m", name: "A-Master", isMaster: true }, { id: "n", name: "B-Master", isMaster: true, masterId: "m" }];
  for (const n of [node("main", "a"), node("copy", "b", { kind: "instance", instance: { componentId: "c", overrides: [] } })]) s.nodes = s.nodes.set(n.id, n);
  s.components = { c: { rootNodeId: "main", name: "Card" } };
  useScene.setState({ gesture: null, undoStack: [], redoStack: [], notice: null, selection: [] });
  st().setSync(new FakeSync());
  st().setScene(s);
  st().setCurrentPage("a");
});

describe("page edits", () => {
  it("deletes the page on screen, shows its neighbour and keeps the copies of its components", () => {
    expect(deletePage("a")).toBe(true);
    expect(pages().map((p) => p.id)).toEqual(["b", "m", "n"]);
    expect(st().currentPageId).toBe("b");
    expect(st().scene!.nodes.at("copy")!.kind).toBe("rect");
    expect(st().notice).toContain("ordinary layer");
    expect(st().undoStack).toHaveLength(1);
    st().undo();
    expect(pages().map((p) => p.id)).toEqual(["a", "b", "m", "n"]);
    expect(st().scene!.nodes.at("copy")!.kind).toBe("instance");
  });

  it("never deletes the last page, whatever the masters", () => {
    deletePage("a");
    expect(canDeletePage(pages(), "b")).toBe(false);
    expect(deletePage("b")).toBe(false);
    expect(pages()).toHaveLength(3);
  });

  it("deletes a master in use: its pages let go of it, in the same undo step", () => {
    expect(deletePage("m")).toBe(true);
    expect(pages().map((p) => [p.id, p.masterId ?? ""])).toEqual([["a", ""], ["b", ""], ["n", ""]]);
    st().undo();
    expect(pages().find((p) => p.id === "b")!.masterId).toBe("m");
  });

  it("renames, and applies a master; a master is never based on itself or on one based on it", () => {
    renamePage("a", "  Cover ");
    renamePage("a", " ");
    renamePage("a", "Cover");
    expect(st().undoStack).toHaveLength(1); // nothing sent for an empty name or the same one
    setPageMaster("a", "n");
    expect(pages()[0]).toMatchObject({ name: "Cover", masterId: "n" });
    setPageMaster("a", "");
    expect(pages()[0].masterId ?? "").toBe("");
    const by = (id: string) => mastersFor(pages(), pages().find((p) => p.id === id)!).map((m) => m.id);
    expect(by("a")).toEqual(["m", "n"]);
    expect(by("m")).toEqual([]);
    expect(by("n")).toEqual(["m"]);
  });

  it("a new page is like the one on screen, masters included; a copy goes after its page; one undo step each", () => {
    const shown = () => pages().find((p) => p.id === st().currentPageId)!;
    st().setScene({ ...st().scene!, pages: pages().map((p) => (p.id === "b" ? { ...p, width: 300, height: 400, leftMasterId: "n" } : p)) });
    st().setCurrentPage("b");
    addPage();
    expect(shown()).toMatchObject({ name: "Page 3", width: 300, height: 400, masterId: "m", leftMasterId: "n" });
    st().undo();
    expect(pages()).toHaveLength(4);
    st().setCurrentPage("a");
    duplicatePage();
    expect(pages()[1]).toEqual(shown());
    expect(shown().name).toBe("One copy");
    expect(st().undoStack).toHaveLength(1);
    addPage(true);
    expect(shown()).toMatchObject({ name: "C-Master", isMaster: true });
    expect(shown().masterId).toBeFalsy();
  });

  it("a page added from a cover comes right after it and is like the page that follows, not another cover", () => {
    const shown = () => pages().find((p) => p.id === st().currentPageId)!;
    const sheet = { width: 432, height: 648 };
    st().setScene({ ...st().scene!, pages: pages().map((p) => (p.id === "b" ? { ...p, ...sheet, marginTop: 54 } : { ...p, ...sheet })) });
    st().setCurrentPage("a");
    addPage();
    expect(shown()).toMatchObject({ masterId: "m", marginTop: 54 });
    expect(pages().map((p) => p.id)).toEqual(["a", shown().id, "b", "m", "n"]);
    st().undo();
    expect(pages().map((p) => p.id)).toEqual(["a", "b", "m", "n"]);
    st().setCurrentPage("b");
    addPage();
    expect(pages().filter((p) => !p.isMaster).at(-1)).toBe(shown()); // after the last one, at the end
    // Of another size, it is not of the same run of pages.
    st().setScene({ ...st().scene!, pages: pages().map((p) => (p.id === "a" ? { ...p, width: 100 } : p)) });
    st().setCurrentPage("a");
    addPage();
    expect(shown().masterId).toBeFalsy();
  });
});
