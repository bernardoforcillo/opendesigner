import { describe, it, expect } from "vitest";
import { foundQuads, quadsBounds } from "@/renderer/foundText";
import { findAll, type Match } from "@/store/findReplace";
import { emptyScene, type NodeLite, type SceneState, type TextStyleLite } from "@/store/types";

const STYLE: TextStyleLite = { fontFamily: "", fontSize: 10, fontWeight: "", lineHeight: 1.2, align: "left" };
const text = (content: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 100, y: 50, width: 2000, height: 400, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content, style: STYLE }, ...over,
});
const on = (...nodes: NodeLite[]): SceneState => {
  const scene = emptyScene("d", "D");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  return scene;
};
const all = (scene: SceneState, query: string) => findAll(scene, { query, matchCase: false, wholeWord: false, regex: false }) as Match[];

describe("foundQuads", () => {
  it("marks each of the same words in its own place", () => {
    const scene = on(text("the cat and the dog\nthe end"));
    const at = all(scene, "the").map((m) => quadsBounds(foundQuads(scene, m))!);
    expect(at).toHaveLength(3);
    expect(at[0].x).toBe(100);
    expect(at[1].x).toBeGreaterThan(at[0].x + at[0].width);
    expect(at[1].y).toBe(at[0].y);
    expect(at[2].x).toBe(100);
    expect(at[2].y).toBeGreaterThan(at[0].y);
    for (const b of at) expect(b.width).toBeCloseTo(at[0].width);
  });

  it("has a box per line for words that wrap, and leaves the marker of a list out of the count", () => {
    const scene = on(text("aaaa bbbb", { width: 30 }));
    expect(foundQuads(scene, all(scene, "aaaa bbbb")[0]!).length).toBeGreaterThan(1);
    const list = on(text("one\ntwo", { text: { content: "one\ntwo", style: { ...STYLE, listKind: "numbered" } } }));
    const plain = on(text("one\ntwo"));
    const inList = quadsBounds(foundQuads(list, all(list, "two")[0]!))!;
    expect(inList.width).toBeCloseTo(quadsBounds(foundQuads(plain, all(plain, "two")[0]!))!.width);
    expect(inList.x).toBeGreaterThan(100);
  });

  it("leans with the letters along a path", () => {
    const scene = on(text("the cat", { text: { content: "the cat", style: STYLE, onPath: [{ x: 0, y: 0 }, { x: 0, y: 200 }] } }));
    const b = quadsBounds(foundQuads(scene, all(scene, "the")[0]!))!;
    expect(b.y).toBeCloseTo(0); // from the start of the path, and as wide as the letters are tall
    expect(b.width).toBeCloseTo(12);
  });

  it("follows the rotation, and marks nothing when the words are not where they should be", () => {
    const scene = on(text("the cat", { rotation: 90, width: 100, height: 100 }));
    const b = quadsBounds(foundQuads(scene, all(scene, "the")[0]!))!;
    expect(b.height).toBeGreaterThan(b.width);
    expect(foundQuads(scene, { ...all(scene, "the")[0]!, start: 50, end: 53 })).toEqual([]);
  });
});
