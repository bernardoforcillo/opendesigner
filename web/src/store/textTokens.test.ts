import { deriveThreads, setThreadMeasure, storyFrameEnds } from "@/store/threads";
import { deriveColumns } from "@/store/columns";
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { deriveMasters } from "@/store/masters";
import { resolveScene } from "@/store/variables";
import { deriveTextTokens, headingsOf, indexEntries, rewriteTokens, runningHeads, substituteVariables, superscript, tokensOf } from "@/store/textTokens";
import { emptyScene, type NodeLite, type PageLite, type SceneState, type TextStyleDefLite, type TextStyleLite } from "@/store/types";

const STYLE: TextStyleLite = { fontFamily: "", fontSize: 10, fontWeight: "", lineHeight: 1.2, align: "left" };
const text = (id: string, parentId: string, content: string, over: Partial<NodeLite> = {}, paragraphStyles?: string[]): NodeLite => ({
  id, parentId, orderKey: "a" + id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content, style: STYLE, ...(paragraphStyles ? { paragraphStyles } : {}) }, ...over,
});
const h = (level: number): TextStyleDefLite => ({ id: `h${level}`, name: `H${level}`, style: STYLE, outlineLevel: level });

function scene(pages: PageLite[], nodes: NodeLite[], styles: TextStyleDefLite[] = []): SceneState {
  let s: SceneState = { ...emptyScene("d", "My Book"), pages, textStyles: Object.fromEntries(styles.map((d) => [d.id, d])) };
  for (const n of nodes) s = { ...s, nodes: s.nodes.set(n.id, n) };
  return s;
}

describe("tokens", () => {
  it("finds footnotes and index markers", () => {
    expect(tokensOf("a[^one]b[#term]c")).toEqual([
      { kind: "footnote", text: "one", at: 1, end: 7 }, { kind: "index", text: "term", at: 8, end: 15 },
    ]);
    expect(tokensOf("no [^ unclosed or [# also")).toEqual([]);
  });
  it("writes numbers as superscripts", () => {
    expect(superscript(12)).toBe("¹²");
  });
  it("rewrites tokens and moves the runs with their characters", () => {
    const t = rewriteTokens({ content: "ab[^x]cd", style: STYLE, runs: [{ start: 0, end: 1, styleId: "r" }, { start: 6, end: 8, styleId: "r2" }, { start: 3, end: 5, styleId: "inside" }] }, () => "¹");
    expect(t.content).toBe("ab¹cd");
    expect(t.runs).toEqual([{ start: 0, end: 1, styleId: "r" }, { start: 3, end: 5, styleId: "r2" }]);
  });
});

describe("footnotes", () => {
  const s = scene([{ id: "p1", name: "1", width: 300, height: 400, marginLeft: 20, marginRight: 20, marginBottom: 30 }, { id: "p2", name: "2", width: 300, height: 400 }], [
    text("a", "p1", "First[^Note one] and second[^Note two].", { y: 10 }),
    text("b", "p2", "Third[^Note three]", { y: 10 }),
  ]);
  it("numbers them through the document and draws them as superscripts", () => {
    const out = deriveTextTokens(s);
    expect(out.nodes.get("a")!.text!.content).toBe("First¹ and second².");
    expect(out.nodes.get("b")!.text!.content).toBe("Third³");
    // The raw document keeps its markers.
    expect(s.nodes.get("a")!.text!.content).toContain("[^Note one]");
  });
  it("sets the notes at the foot of each page, above the bottom margin", () => {
    const out = deriveTextTokens(s);
    const p1 = out.nodes.get("p1~fn")!;
    expect(p1.text!.content).toBe("¹ Note one\n² Note two");
    expect(p1.x).toBe(20);
    expect(p1.y + p1.height).toBeCloseTo(370);
    expect(p1.fromMaster).toBe(true);
    expect(out.nodes.get("p1~fn-rule")).toBeDefined();
    expect(out.nodes.get("p2~fn")!.text!.content).toBe("³ Note three");
  });
  it("returns the scene itself without markers", () => {
    const plain = scene([{ id: "p1", name: "1" }], [text("a", "p1", "nothing here")]);
    expect(deriveTextTokens(plain)).toBe(plain);
  });
  it("removes index markers from what is drawn", () => {
    const x = scene([{ id: "p1", name: "1" }], [text("a", "p1", "A word[#word] here")]);
    expect(deriveTextTokens(x).nodes.get("a")!.text!.content).toBe("A word here");
    expect(deriveTextTokens(x).nodes.get("p1~fn")).toBeUndefined();
  });
});

describe("the footnotes of a story that flows", () => {
  const sheet = (id: string): PageLite => ({ id, name: id, width: 200, height: 200, marginLeft: 10, marginRight: 10, marginTop: 10, marginBottom: 10 });
  const line = (i: number, note = "") => `line ${i}${note}`;
  const frame = (id: string, page: string, content: string, next?: string, over: Partial<NodeLite> = {}) =>
    text(id, page, content, { x: 10, y: 10, width: 180, height: 180, ...(next ? { meta: { "text.next": next } } : {}), ...over });
  const lines = (id: string, s: SceneState) => s.nodes.get(id)!.text!.content.split("\n").filter((l) => l !== "");
  beforeAll(() => setThreadMeasure(() => (t) => t.length * 5));
  afterAll(() => setThreadMeasure(null));
  const content = Array.from({ length: 24 }, (_, i) => line(i + 1, i === 2 ? "[^early]" : i === 20 ? "[^late]" : "")).join("\n");
  for (const [what, styles] of [["plain", undefined], ["formatted", Array.from({ length: 24 }, () => "h1")]] as const) {
    it(`sets each at the foot of the page its number is on, clear of the text (${what})`, () => {
      const s = scene([sheet("p1"), sheet("p2"), sheet("p3")], [
        frame("a", "p1", content, "b"), frame("b", "p2", "", "c"), frame("c", "p3", ""),
      ].map((n) => (styles && n.id === "a" ? { ...n, text: { ...n.text!, paragraphStyles: [...styles] } } : n)), [h(1)]);
      const out = resolveScene(s);
      const where = ["a", "b", "c"].find((id) => out.nodes.get(id)!.text!.content.includes("²"))!;
      const page = { a: "p1", b: "p2", c: "p3" }[where]!;
      expect(page).not.toBe("p1");
      expect(out.nodes.get("p1~fn")!.text!.content).toBe("¹ early");
      expect(out.nodes.get(`${page}~fn`)!.text!.content).toBe("² late");
      // No line is lost, and the frame holds fewer than without a note.
      expect(["a", "b", "c"].flatMap((id) => lines(id, out)).map((l) => l.replace(/[¹²]/, ""))).toEqual(Array.from({ length: 24 }, (_, i) => line(i + 1)));
      const bare = resolveScene({ ...s, nodes: s.nodes.set("a", { ...s.nodes.get("a")!, text: { ...s.nodes.get("a")!.text!, content: content.replace(/\[\^\w+\]/g, "") } }) });
      expect(lines("a", out).length).toBeLessThan(lines("a", bare).length);
      expect(storyFrameEnds(out, "a", content)[0]!.end).toBe(content.indexOf(`\nline ${lines("a", out).length + 1}`));
    });
  }
  it("shortens the first column too when the note is in the second", () => {
    const cols = (note: string) => deriveThreads(deriveColumns(deriveTextTokens(scene([sheet("p1")], [frame("a", "p1", Array.from({ length: 24 }, (_, i) => line(i + 1, i === 19 ? note : "")).join("\n"), undefined, { meta: { "text.columns": "2" } })]))));
    const out = cols("[^second]");
    expect(out.nodes.get("a#c2")!.text!.content).toContain("line 20¹");
    expect(out.nodes.get("p1~fn")!.text!.content).toBe("¹ second");
    expect(lines("a", out).length).toBeLessThan(lines("a", cols("")).length);
  });
  it("keeps the notes of a frame whose link leads nowhere", () => {
    expect(resolveScene(scene([sheet("p1")], [frame("a", "p1", "One[^n]", "gone")])).nodes.get("p1~fn")!.text!.content).toBe("¹ n");
  });
});

describe("headings, running heads and variables", () => {
  const pages: PageLite[] = [{ id: "m", name: "M", isMaster: true }, { id: "p1", name: "1", masterId: "m" }, { id: "p2", name: "2", masterId: "m" }, { id: "p3", name: "3", masterId: "m" }];
  const s = scene(pages, [
    text("t1", "p1", "Intro\nbody\nA section", { y: 0 }, ["h1", "", "h2"]),
    text("t2", "p2", "just text", { y: 0 }),
    text("t3", "p3", "Chapter two[^n]\nmore", { y: 0 }, ["h1", ""]),
    text("run", "m", "<h1> · <h2> · page <#> of <pages> · <doc>", { y: 0 }),
  ], [h(1), h(2)]);
  it("lists the headings in reading order, without markers", () => {
    expect(headingsOf(s).map((x) => [x.level, x.text, x.pageId])).toEqual([[1, "Intro", "p1"], [2, "A section", "p1"], [1, "Chapter two", "p3"]]);
  });
  it("counts a heading style given to the whole text, and a paragraph's own style wins over it", () => {
    const s2 = scene([{ id: "p1", name: "1" }], [
      text("a", "p1", "Title", { textStyleId: "h1" }), text("b", "p1", "Sub\nplain", { textStyleId: "h1", y: 50 }, ["h2", "body"]), text("c", "p1", "x", { textStyleId: "gone", y: 90 }),
    ], [h(1), h(2), { id: "body", name: "Body", style: STYLE }]);
    expect(headingsOf(s2).map((x) => [x.level, x.text])).toEqual([[1, "Title"], [2, "Sub"]]);
  });
  it("carries the running head to the pages without a heading and resets deeper levels", () => {
    const heads = runningHeads(s);
    expect(heads.get("p1")).toEqual({ 1: "Intro", 2: "A section" });
    expect(heads.get("p2")).toEqual({ 1: "Intro", 2: "A section" });
    expect(heads.get("p3")).toEqual({ 1: "Chapter two" });
  });
  it("fills the variables of a master's text on each page", () => {
    const out = deriveMasters(s);
    expect(out.nodes.get("p1~run")!.text!.content).toBe("Intro · A section · page 1 of 3 · My Book");
    expect(out.nodes.get("p3~run")!.text!.content).toBe("Chapter two ·  · page 3 of 3 · My Book");
    expect(substituteVariables("<h3>|<unknown>", { name: "x" }, "1", 1, {})).toBe("|<unknown>");
  });
  it("draws through resolveScene", () => {
    expect(resolveScene(s).nodes.get("p2~run")!.text!.content).toContain("Intro");
  });
});

describe("index entries", () => {
  it("lists the terms alphabetically with the pages (in their numbering) they are on", () => {
    const s = scene([{ id: "p1", name: "1", numberStyle: "i" }, { id: "p2", name: "2" }], [
      text("a", "p1", "Zebra[#zebra] and apple[#apple]"), text("b", "p2", "More apple[#apple] and [#zebra]"), text("c", "p2", "[#] empty", { y: 50 }),
    ]);
    expect(indexEntries(s)).toEqual([{ term: "apple", level: 1, label: "apple", pages: ["i", "ii"] }, { term: "zebra", level: 1, label: "zebra", pages: ["i", "ii"] }]);
  });
});
