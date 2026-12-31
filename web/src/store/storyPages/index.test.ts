import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findAll } from "@/store/findReplace";
import { setThreadMeasure } from "@/store/threads";
import { emptyScene, type NodeLite, type SceneState, type TextStyleLite } from "@/store/types";
import { resolveScene } from "@/store/variables";

const STYLE: TextStyleLite = { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" };
const text = (id: string, parentId: string, content: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 300, height: 30, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content, style: STYLE }, ...over,
});

// One story, two lines a frame, a chapter a page. The master prints the chapter at the top of the pages.
function novel(top = "<h1>"): SceneState {
  const s = emptyScene("d", "Book");
  s.pages = [{ id: "m", name: "A", isMaster: true }, ...["p1", "p2", "p3", "p4"].map((id) => ({ id, name: id, masterId: "m" }))];
  s.textStyles = { h1: { id: "h1", name: "H1", style: STYLE, outlineLevel: 1 } };
  const story = "One\nsee page [>end] and [>end:text]\nTwo\ntext\nThree\nneedle[=end]";
  const head = text("f1", "p1", story, { y: 50, meta: { "text.next": "f2" } });
  for (const n of [
    text("top", "m", top),
    { ...head, text: { ...head.text!, paragraphStyles: ["h1", "", "h1", "", "h1", ""] } },
    text("f2", "p2", "", { y: 50, meta: { "text.next": "f3" } }), text("f3", "p3", "", { y: 50 }),
    text("other", "p4", "back to [>end]"),
  ]) s.nodes = s.nodes.set(n.id, n);
  return s;
}
const says = (s: SceneState, id: string) => s.nodes.get(id)!.text!.content.trim();

describe("the page a word is on, in a story that runs over several", () => {
  beforeAll(() => setThreadMeasure(() => (t) => t.length * 5));
  afterAll(() => setThreadMeasure(null));

  it("the top of each page prints the chapter that is on it", () => {
    const drawn = resolveScene(novel());
    const tops = ["p1", "p2", "p3", "p4"].map((p) => [...drawn.nodes.values()].find((n) => n.parentId === p && n.fromMaster)!.text!.content);
    expect(tops).toEqual(["One", "Two", "Three", "Three"]);
  });
  it("a reference prints the page its anchor is drawn on, from the story itself and from elsewhere", () => {
    const drawn = resolveScene(novel());
    expect(says(drawn, "other")).toBe("back to 3");
    expect(says(drawn, "f1")).toBe("One\nsee page 3 and needle");
    expect(says(drawn, "f3")).toBe("Three\nneedle");
  });
  it("a search tells the page past a reference, whose words are not in the story", () => {
    const found = findAll(novel(), { query: "needle" } as Parameters<typeof findAll>[1]);
    expect(Array.isArray(found) && found.map((m) => m.pageId)).toEqual(["p3"]);
  });
  it("is worked out once, and only where a page tells the place of something", () => {
    const s = novel();
    expect(resolveScene(s)).toBe(resolveScene(s));
    expect(resolveScene(s).placed).toBeDefined();
    const plain = novel("no title");
    plain.nodes = plain.nodes.set("f1", { ...plain.nodes.get("f1")!, text: { ...plain.nodes.get("f1")!.text!, content: "One\ntext\nTwo\ntext\nThree\ntext" } }).set("other", text("other", "p4", "none"));
    expect(resolveScene(plain).placed).toBeUndefined();
  });
});
