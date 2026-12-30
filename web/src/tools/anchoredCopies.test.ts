import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { anchorsOf } from "@/store/anchored";
import { setThreadMeasure } from "@/store/threads";
import { isAnchored, resolveScene, seenScene } from "@/store/variables";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { anchoredGone, keepAnchoredOps, withAnchored } from "@/tools/anchoredCopies";
import { pasteOps } from "@/tools/clipboard";
import { keepStoryOps } from "@/tools/keepStory";
import { makeDeletePageOp } from "@/tools/ops";
import { duplicatePageOps } from "@/tools/pageOps";
import { removeOps } from "@/tools/tableOps";

const node = (over: Partial<NodeLite> & { id: string }): NodeLite => ({
  parentId: "page1", orderKey: "a" + over.id, name: over.id, visible: true, opacity: 1, x: 0, y: 0, width: 50, height: 50, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const style = { fontFamily: "", fontSize: 10, fontWeight: "", lineHeight: 1, align: "left" as const };
const text = (id: string, content: string, over: Partial<NodeLite> = {}) => node({ id, kind: "text", text: { content, style }, ...over });
const PIC = "pic12345xyz";
/** A story that starts on page 1 and goes on to page 2, where its picture, stored on page 1, is drawn. */
const book = (second: Partial<NodeLite> = {}): SceneState => [
  text("a", "aaaa bbbb [@pic12345] cccc", { height: 10, meta: { "text.next": "b" } }),
  text("b", "", { parentId: "page2", height: 90, ...second }),
  node({ id: PIC, x: 7, width: 10, height: 10 }),
].reduce((s, n) => ({ ...s, nodes: s.nodes.set(n.id, n) }), { ...emptyScene("d", "d"), pages: [{ id: "page1", name: "1", width: 100, height: 100 }, { id: "page2", name: "2", width: 100, height: 100 }] } as SceneState);
const run = (s: SceneState, ops: Op[]) => ops.reduce(applyOp, s);
const pics = (s: SceneState) => [...s.nodes.values()].filter((n) => n.name === PIC);

beforeEach(() => setThreadMeasure((st) => (s) => s.length * (st.fontSize || 16) * 0.5));
afterEach(() => setThreadMeasure(null));

describe("deleting around an anchored object", () => {
  it("keeps the picture when the page it is stored on goes and the story goes on", () => {
    const s = book();
    const after = run(s, [...keepStoryOps(s, ["a", PIC]), ...keepAnchoredOps(s, "page1"), makeDeletePageOp("page1")]);
    expect(after.nodes.get(PIC)?.parentId).toBe("page2");
    expect(isAnchored(after, PIC)).toBe(true);
    expect(resolveScene(after).nodes.get(PIC)!.visible).toBe(true);
  });

  it("deletes the picture with the whole of its story, and not with a frame of it", () => {
    const s = book();
    expect(anchoredGone(s, ["a"])).toEqual([]);
    expect(run(s, removeOps(s, ["a", "b"])).nodes.has(PIC)).toBe(false);
    expect(run(s, removeOps(s, ["b"])).nodes.has(PIC)).toBe(true);
    expect(anchoredGone(s, ["a", "b", PIC])).toEqual([]); // chosen itself: deleted once
  });

  it("keeps a picture that another text holds too", () => {
    const s = book(), more = text("c", "also [@pic12345]");
    expect(anchoredGone({ ...s, nodes: s.nodes.set("c", more) }, ["a", "b"])).toEqual([]);
  });
});

describe("copying a text with an anchored object", () => {
  it("copies the object and names the copy, leaving the first text its own", () => {
    const s = book();
    const taken = withAnchored(s, [s.nodes.get("a")!, s.nodes.get("b")!]);
    expect(taken.map((n) => n.id)).toEqual(["a", "b", PIC]);
    const made = pasteOps(s, taken);
    const after = run(s, made.ops);
    const copy = after.nodes.get(made.copyOf.get("a")!)!;
    expect(copy.text!.content).toHaveLength(s.nodes.get("a")!.text!.content.length);
    expect(anchorsOf(after, copy)[0].node.id).toBe(made.copyOf.get(PIC));
    expect(anchorsOf(after, after.nodes.get("a")!)[0].node.id).toBe(PIC);
    // What is picked up after the paste is the text, not the picture it places.
    expect(made.roots).toHaveLength(2);
  });

  it("does the same for a page", () => {
    const s = book();
    const after = run(s, duplicatePageOps(s, "page1", "page3"));
    expect(pics(after)).toHaveLength(2);
    expect(resolveScene(after).nodes.get(PIC)!.parentId).toBe("page2");
    const copy = pics(after).find((n) => n.id !== PIC)!;
    expect(resolveScene(after).nodes.get(copy.id)!.parentId).toBe("page3");
  });
});

describe("an object whose place in the text is not drawn", () => {
  it("is not drawn either, nor clicked, when the text does not fit", () => {
    const s = book({ width: 1, height: 1 });
    expect(resolveScene(s).nodes.get(PIC)!.visible).toBe(false);
    expect(seenScene(s).nodes.get(PIC)!.visible).toBe(false);
    expect(s.nodes.get(PIC)!.visible).toBe(true);
    expect(isAnchored(s, PIC)).toBe(true);
  });

  it("nor when a condition hides that part of the text", () => {
    const s = { ...book(), settings: { conditions: [{ name: "Teacher", visible: false }] } };
    const t = text("t", "one [?Teacher][@pic12345][/?] two", { width: 90 });
    const only = { ...s, nodes: s.nodes.set("a", t).set("b", node({ id: "b" })) };
    expect(resolveScene(only).nodes.get(PIC)!.visible).toBe(false);
    expect(resolveScene({ ...only, settings: { conditions: [{ name: "Teacher", visible: true }] } }).nodes.get(PIC)!.visible).toBe(true);
  });
});
