import { describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { chainsOf, META_NEXT } from "@/store/threads";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { keepStoryOps } from "@/tools/keepStory";
import { pasteOps } from "@/tools/clipboard";

const frame = (id: string, content: string, next?: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, ...(next ? { meta: { [META_NEXT]: next } } : {}),
  text: { content, style: { fontFamily: "", fontSize: content ? 18 : 12, fontWeight: "", lineHeight: 1.25, align: "left" } }, ...over,
});
const story = (): SceneState => {
  const s = emptyScene("d", "t");
  for (const n of [frame("a", "The whole chapter", "b"), frame("b", "", "c"), frame("c", "")]) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const after = (s: SceneState, ids: string[]) => keepStoryOps(s, ids).reduce(applyOp, s);
const next = (s: SceneState, id: string) => s.nodes.at(id)!.meta?.[META_NEXT];

describe("keepStoryOps", () => {
  it("hands the text and its style to the next frame when the first one goes", () => {
    const s = after(story(), ["a"]);
    expect(s.nodes.at("b")!.text).toMatchObject({ content: "The whole chapter", style: { fontSize: 18 } });
    expect(next(s, "b")).toBe("c");
  });

  it("links over a frame deleted in the middle, and lets the last one go", () => {
    expect(next(after(story(), ["b"]), "a")).toBe("c");
    expect(next(after(story(), ["c"]), "b")).toBeUndefined();
  });

  it("does nothing for the whole story, nor for something else", () => {
    expect(keepStoryOps(story(), ["a", "b", "c"])).toEqual([]);
    expect(keepStoryOps(story(), [])).toEqual([]);
  });
});

describe("pasting frames of a story", () => {
  // The copy flowed into the original's next frame, so two stories ran into one frame.
  it("links the copies to each other, never to the originals", () => {
    const s = story();
    const { ops, copyOf } = pasteOps(s, [s.nodes.at("a")!, s.nodes.at("b")!]);
    const out = ops.reduce(applyOp, s);
    expect(next(out, copyOf.get("a")!)).toBe(copyOf.get("b"));
    expect(next(out, copyOf.get("b")!)).toBeUndefined();
    expect(chainsOf(out)).toHaveLength(2);
  });
});
