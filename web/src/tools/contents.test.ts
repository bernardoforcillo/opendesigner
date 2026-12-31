import { describe, it, expect } from "vitest";
import { applyOp } from "@/store/applyOp";
import { resolveScene } from "@/store/variables";
import { emptyScene, type NodeLite, type SceneState, type TextStyleLite } from "@/store/types";
import { setThreadMeasure } from "@/store/threads";
import { preflightContents } from "@/export/preflight";
import { makeMovePageOp } from "@/tools/ops";
import { contentsNode, contentsTargets, generateContentsOps, outdatedContents } from "@/tools/contents";

const STYLE: TextStyleLite = { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" };
const text = (id: string, parentId: string, content: string, paragraphStyles?: string[], y = 0): NodeLite => ({
  id, parentId, orderKey: "a" + id, name: id, visible: true, opacity: 1, x: 0, y, width: 300, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content, style: STYLE, ...(paragraphStyles ? { paragraphStyles } : {}) },
});

function book(): SceneState {
  let s: SceneState = {
    ...emptyScene("d", "Book"),
    pages: [{ id: "front", name: "Front", numberStyle: "i", width: 400, height: 600, marginLeft: 30, marginRight: 30, marginTop: 40 }, { id: "p2", name: "2", sectionStart: true, width: 400, height: 600 }, { id: "p3", name: "3" }],
    textStyles: {
      h1: { id: "h1", name: "H1", style: STYLE, outlineLevel: 1 }, h2: { id: "h2", name: "H2", style: STYLE, basedOn: "h1", outlineLevel: 2 }, h3: { id: "h3", name: "H3", style: STYLE, outlineLevel: 3 },
      body: { id: "body", name: "Body", style: STYLE },
    },
  };
  for (const n of [
    text("a", "p2", "Start\nbody\nDetail", ["h1", "body", "h2"]),
    text("b", "p3", "Next\nWord[#word] and [#other]", ["h1", "body"]),
    text("c", "front", "Preface[#word]", ["h1"]),
  ]) s = { ...s, nodes: s.nodes.set(n.id, n) };
  return s;
}
const run = (s: SceneState, ops: Parameters<typeof applyOp>[1][]) => ops.reduce(applyOp, s);

describe("table of contents", () => {
  it("lists the headings with their pages, in styles with a right tab and a leader", () => {
    const s = book();
    const g = generateContentsOps(s, "toc", "front")!;
    const next = run(s, g.ops);
    const n = next.nodes.get(g.selection[0])!;
    expect(n.text!.content).toBe("Preface\ti\nStart\t1\nDetail\t1\nNext\t2");
    expect(n.text!.paragraphStyles).toEqual(["contents-1", "contents-1", "contents-2", "contents-1"]);
    expect(n).toMatchObject({ parentId: "front", x: 30, y: 40, width: 340, meta: { "contents.kind": "toc" } });
    expect(next.textStyles["contents-2"]).toMatchObject({ indentLeft: 18, tabStops: [{ position: 340, align: "right", leader: "." }] });
    // The resolved text carries the tab and the leader for the layout.
    const rich = resolveScene(next).nodes.get(n.id)!.text!.rich!;
    expect(rich.paragraphs[0].tabs).toEqual([{ position: 340, align: "right", leader: "." }]);
  });
  it("refreshes the same frame when the headings change", () => {
    let s = book();
    s = run(s, generateContentsOps(s, "toc", "front")!.ops);
    const id = contentsNode(s, "toc")!.id;
    s = { ...s, nodes: s.nodes.set("b", text("b", "p3", "Renamed\nbody", ["h1", "body"])) };
    const g = generateContentsOps(s, "toc", "p3")!;
    expect(g.selection).toEqual([id]);
    s = run(s, g.ops);
    expect(s.nodes.get(id)!.text!.content).toContain("Renamed\t2");
    expect([...s.nodes.values()].filter((n) => n.meta?.["contents.kind"] === "toc")).toHaveLength(1);
  });
  it("is in the font the book is written in", () => {
    const s = book();
    s.textStyles = { ...s.textStyles, body: { ...s.textStyles.body, style: { ...STYLE, fontFamily: "Georgia" } } };
    s.nodes = s.nodes.set("long", text("long", "p3", "A chapter with many more words than the headings have", ["body"]));
    const next = run(s, generateContentsOps(s, "toc", "front")!.ops);
    expect(next.textStyles["contents-1"].style.fontFamily).toBe("Georgia");
    // What the properties panel shows.
    expect(contentsNode(next, "toc")!.text!.style.fontFamily).toBe("Georgia");
  });
  it("keeps the styles as they were changed when it is written again", () => {
    let s = book();
    s = run(s, generateContentsOps(s, "toc", "front")!.ops);
    const mine = { ...s.textStyles["contents-1"], spaceBefore: 9, style: { ...s.textStyles["contents-1"].style, fontSize: 20, fontFamily: "Lora" } };
    s = { ...s, textStyles: { ...s.textStyles, "contents-1": mine } };
    const id = contentsNode(s, "toc")!.id;
    s.nodes = s.nodes.set(id, { ...s.nodes.get(id)!, width: 200 });
    s = run(s, generateContentsOps(s, "toc", "front")!.ops);
    expect(s.textStyles["contents-1"]).toMatchObject({ spaceBefore: 9, style: { fontSize: 20, fontFamily: "Lora" }, tabStops: [{ position: 200 }] });
    // Three lines at 20 and one at 14.
    expect(s.nodes.get(id)!.height).toBeCloseTo(4 * 1.4 * 20 - 6 * 1.4 + 8);
  });
  it("limits the levels and has nothing to write without headings", () => {
    const s = book();
    const g = generateContentsOps(s, "toc", "front", 1)!;
    expect(run(s, g.ops).nodes.get(g.selection[0])!.text!.content).not.toContain("Detail");
    expect(generateContentsOps(emptyScene("d", "d"), "toc", "page1")).toBeNull();
  });
});

describe("index", () => {
  it("lists the marked terms alphabetically with their pages", () => {
    const s = book();
    const g = generateContentsOps(s, "index", "p3")!;
    const n = run(s, g.ops).nodes.get(g.selection[0])!;
    expect(n.text!.content).toBe("other\t2\nword\ti, 2");
    expect(n.text!.paragraphStyles).toEqual(["index-entry", "index-entry"]);
  });
});

describe("where a new frame lands", () => {
  const paint = (s: SceneState, n: NodeLite) => ({ ...s, nodes: s.nodes.set(n.id, n) });
  const cover = () => {
    const s = book();
    s.pages[1] = { ...s.pages[1], marginLeft: 0 };
    const ground = { ...text("ground", "p2", ""), orderKey: "a0", kind: "rect", text: undefined, width: 400, height: 600, fills: [{ r: 0.1, g: 0.2, b: 0.4, a: 1 }] } as NodeLite;
    return paint(s, ground);
  };
  const made = (s: SceneState, kind: "toc" | "index") => {
    const g = generateContentsOps(s, kind, "p2")!;
    const next = run(s, g.ops);
    return { g, next, n: next.nodes.get(g.selection[0])! };
  };

  it("is below what the page has, inside the paper, in a colour that reads on the background", () => {
    const { n, g } = made(cover(), "toc"); // the text "a" is at 0..40
    expect(g.crowded).toBe(false);
    expect(n.y).toBeGreaterThanOrEqual(40);
    expect(n.x).toBeGreaterThan(0);
    expect(n.fills[0]).toMatchObject({ r: 1, g: 1, b: 1 });
  });

  it("does not put the index over the contents", () => {
    const first = made(cover(), "toc");
    const second = made(first.next, "index");
    expect(second.n.y).toBeGreaterThanOrEqual(first.n.y + first.n.height);
  });

  it("says when the page is full", () => {
    const s = paint(book(), { ...text("story", "p2", "words"), width: 400, height: 600 });
    expect(made(s, "toc").g.crowded).toBe(true);
  });
});

describe("a story that runs over several pages", () => {
  // Two lines a frame: "One", "text" on page 1, "Two" and its text on page 2, "Three" on page 3.
  const novel = (): SceneState => {
    let s: SceneState = { ...emptyScene("d", "Book"), pages: ["p1", "p2", "p3", "end"].map((id) => ({ id, name: id, width: 400, height: 600 })), textStyles: { h1: { id: "h1", name: "H1", style: STYLE, outlineLevel: 1 } } };
    const frame = (id: string, page: string, content: string, next?: string): NodeLite => ({ ...text(id, page, content), height: 30, ...(next ? { meta: { "text.next": next } } : {}) });
    const head = frame("f1", "p1", "One\ntext[#sea]\nTwo\ntext[#sea]\nThree\ntext[#sky]", "f2");
    for (const n of [{ ...head, text: { ...head.text!, paragraphStyles: ["h1", "", "h1", "", "h1", ""] } }, frame("f2", "p2", "", "f3"), frame("f3", "p3", ""), text("apart", "p2", "Between", ["h1"], 300)]) s = { ...s, nodes: s.nodes.set(n.id, n) };
    return s;
  };
  it("each heading and each term has the page it is drawn on, not the one the story begins on", () => {
    setThreadMeasure(() => (t) => t.length * 5);
    try {
      const s = novel();
      const lines = (kind: "toc" | "index") => { const g = generateContentsOps(s, kind, "end")!; return run(s, g.ops).nodes.get(g.selection[0])!.text!.content; };
      expect(lines("toc")).toBe("One\t1\nTwo\t2\nBetween\t2\nThree\t3");
      expect(lines("index")).toBe("sea\t1, 2\nsky\t3");
    } finally { setThreadMeasure(null); }
  });
  it("is told out of date once the pages move, and not before", () => {
    setThreadMeasure(() => (t) => t.length * 5);
    try {
      let s = novel();
      expect(outdatedContents(s)).toEqual([]);
      s = run(s, [...generateContentsOps(s, "toc", "end")!.ops]);
      s = run(s, [...generateContentsOps(s, "index", "end")!.ops]);
      expect(preflightContents(s)).toEqual([]);
      s = run(s, [makeMovePageOp("end", 0)]);
      expect(preflightContents(s).map((i) => [i.code, i.pageId])).toEqual([["outdated-toc", "end"], ["outdated-index", "end"]]);
      s = run(s, [...generateContentsOps(s, "toc", "end")!.ops]);
      expect(outdatedContents(s).map((o) => o.kind)).toEqual(["index"]);
    } finally { setThreadMeasure(null); }
  });
  it("one written for the first level only is not out of date for that", () => {
    const s = book();
    expect(outdatedContents(run(s, generateContentsOps(s, "toc", "front", 1)!.ops))).toEqual([]);
  });
});

describe("contentsTargets", () => {
  it("tells headings of the same name apart by their order, and leaves out what names none", () => {
    const headings = ["Intro", "Notes", "Two", "Notes"].map((t) => ({ text: t }));
    expect(contentsTargets(["Intro\t1", "Notes\t2", "Two\t3", "Notes\t4", "Colophon", ""], headings)).toEqual([0, 1, 2, 3, null, null]);
  });
});
