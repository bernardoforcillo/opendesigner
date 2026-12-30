import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { applyOp } from "@/store/applyOp";
import { canLink, chainsOf, deriveThreads, flowStory, forgetFlows, headOf, isThreaded, META_NEXT, setThreadMeasure, threadOps, unlinkOps } from "@/store/threads";
import { resolveScene } from "@/store/variables";
import { emptyScene, type NodeLite, type SceneState, type TextStyleLite } from "@/store/types";

// 10 units per character; line height 20 (font 16 x 1.25).
const STYLE: TextStyleLite = { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 1.25, align: "left" };
beforeEach(() => setThreadMeasure(() => (s) => s.length * 10));
afterEach(() => setThreadMeasure(null));

const frame = (id: string, over: Partial<NodeLite> = {}, content = ""): NodeLite => ({
  id, parentId: "page1", orderKey: "a" + id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content, style: STYLE }, ...over,
});

function scene(...nodes: NodeLite[]): SceneState {
  let s = emptyScene("d", "t");
  for (const n of nodes) s = { ...s, nodes: s.nodes.set(n.id, n) };
  return s;
}
const link = (n: NodeLite, to: string): NodeLite => ({ ...n, meta: { ...(n.meta ?? {}), [META_NEXT]: to } });
const text = (s: SceneState, id: string) => s.nodes.get(id)!.text!.content;

describe("flowStory", () => {
  const style = STYLE;
  const m = (s: string) => s.length * 10;
  it("fills each frame with the lines that fit and hands the rest on", () => {
    // 10 chars per line, 2 lines per frame.
    const r = flowStory("aaaa bbbb cccc dddd eeee", [{ width: 100, height: 40 }, { width: 100, height: 40 }], style, m);
    expect(r.slices).toEqual(["aaaa bbbb\ncccc dddd", "eeee"]);
    expect(r.overset).toBe(false);
  });

  it("uses each frame's own width", () => {
    const r = flowStory("aaaa bbbb cccc dddd", [{ width: 50, height: 20 }, { width: 200, height: 40 }], style, m);
    expect(r.slices).toEqual(["aaaa", "bbbb cccc dddd"]);
  });

  it("keeps hard breaks and empty paragraphs", () => {
    const r = flowStory("one\n\ntwo\nthree", [{ width: 100, height: 40 }, { width: 100, height: 40 }], style, m);
    expect(r.slices).toEqual(["one\n", "two\nthree"]);
  });

  it("reports overset text and leaves later frames empty when nothing is left", () => {
    expect(flowStory("aaaa bbbb cccc dddd eeee ffff", [{ width: 100, height: 40 }], style, m)).toEqual({ slices: ["aaaa bbbb\ncccc dddd"], overset: true });
    expect(flowStory("hi", [{ width: 100, height: 40 }, { width: 100, height: 40 }], style, m)).toEqual({ slices: ["hi", ""], overset: false });
  });

  it("never loses or repeats a word, whatever the frame sizes", () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`);
    const story = words.join(" ");
    const frames = [{ width: 70, height: 60 }, { width: 130, height: 40 }, { width: 40, height: 100 }, { width: 300, height: 400 }];
    const { slices, overset } = flowStory(story, frames, STYLE, m);
    expect(overset).toBe(false);
    expect(slices.join(" ").split(/\s+/).filter(Boolean)).toEqual(words);
  });
});

describe("deriveThreads", () => {
  const story = "aaaa bbbb cccc dddd eeee ffff gggg";
  const chain = () => scene(link(frame("A", {}, story), "B"), link(frame("B", { x: 200 }), "C"), frame("C", { x: 400 }));

  it("is the identity without threads", () => {
    const s = scene(frame("A", {}, "x"));
    expect(deriveThreads(s)).toBe(s);
  });

  it("shows each frame's slice, in the first frame's style, and flags overset on the last", () => {
    const s = deriveThreads(chain());
    expect(text(s, "A")).toBe("aaaa bbbb\ncccc dddd");
    expect(text(s, "B")).toBe("eeee ffff\ngggg");
    expect(text(s, "C")).toBe("");
    expect(s.nodes.get("C")!.overset).toBeUndefined();
    const small = scene(link(frame("A", {}, story), "B"), frame("B", { x: 200, height: 20 }));
    const out = deriveThreads(small);
    expect(out.nodes.get("B")!.overset).toBe(true);
    expect(text(out, "B")).toBe("eeee ffff");
  });

  it("takes the follower frames' own style from the head", () => {
    const big: TextStyleLite = { ...STYLE, fontSize: 24, fontWeight: "700" };
    const s = deriveThreads(scene(link(frame("A", { text: { content: "x", style: big } }), "B"), frame("B")));
    expect(s.nodes.get("B")!.text!.style).toBe(big);
  });

  it("is part of resolveScene and does not touch the document", () => {
    const raw = chain();
    expect(text(resolveScene(raw), "B")).toBe("eeee ffff\ngggg");
    expect(text(raw, "B")).toBe("");
  });

  it("ignores dangling links, links to non-text nodes and cycles", () => {
    const dangling = scene(link(frame("A", {}, "hi"), "gone"));
    expect(deriveThreads(dangling)).toBe(dangling);
    const rect = frame("R", { kind: "rect", text: undefined });
    expect(chainsOf(scene(link(frame("A", {}, "hi"), "R"), rect))).toHaveLength(0);
    const cyc = scene(link(frame("A", {}, "x y"), "B"), link(frame("B"), "A"));
    expect(() => deriveThreads(cyc)).not.toThrow();
  });
});

describe("linking", () => {
  it("finds heads and membership", () => {
    const s = scene(link(frame("A", {}, "x"), "B"), link(frame("B"), "C"), frame("C"), frame("D"));
    expect(headOf(s, "C")).toBe("A");
    expect(headOf(s, "D")).toBe("D");
    expect(isThreaded(s, "B")).toBe(true);
    expect(isThreaded(s, "D")).toBe(false);
  });

  it("canLink refuses self, taken ports, targets already followed and cycles", () => {
    const s = scene(link(frame("A"), "B"), frame("B"), frame("C"), frame("R", { kind: "rect", text: undefined }));
    expect(canLink(s, "A", "A")).toBe(false);
    expect(canLink(s, "A", "C")).toBe(false); // A already has a next
    expect(canLink(s, "C", "B")).toBe(false); // B is already followed
    expect(canLink(s, "B", "A")).toBe(false); // would close a cycle
    expect(canLink(s, "B", "C")).toBe(true);
    expect(canLink(s, "B", "R")).toBe(false);
  });

  it("threadOps chains the frames and keeps all the text in the first one", () => {
    const s = scene(frame("A", {}, "first"), frame("B", {}, "second"), frame("C"));
    const ops = threadOps(s, ["A", "B", "C"])!;
    let next = s;
    for (const op of ops) next = applyOp(next, op);
    expect(next.nodes.get("A")!.meta![META_NEXT]).toBe("B");
    expect(next.nodes.get("B")!.meta![META_NEXT]).toBe("C");
    expect(text(next, "A")).toBe("first\nsecond");
    expect(text(next, "B")).toBe("");
    expect(chainsOf(next).map((c) => c.map((n) => n.id))).toEqual([["A", "B", "C"]]);
  });

  it("threadOps skips impossible pairs and returns null when nothing links", () => {
    const s = scene(link(frame("A", {}, "x"), "B"), frame("B"));
    expect(threadOps(s, ["B", "A"])).toBeNull();
    expect(threadOps(s, ["A"])).toBeNull();
  });

  it("unlinkOps cuts after a frame and keeps the story with the first part", () => {
    const s = scene(link(frame("A", {}, "x"), "B"), frame("B"));
    const next = applyOp(s, unlinkOps(s, "A")![0]);
    expect(next.nodes.get("A")!.meta?.[META_NEXT]).toBeUndefined();
    expect(chainsOf(next)).toHaveLength(0);
    expect(unlinkOps(next, "A")).toBeNull();
  });
});

describe("formatted stories", () => {
  // Size 10 at line height 1: every line is 10 tall; 10 characters of 10 units fill a 100-wide frame.
  const base10: TextStyleLite = { ...STYLE, fontSize: 10, lineHeight: 1 };
  const withStyles = (s: SceneState): SceneState => ({
    ...s,
    textStyles: {
      body: { id: "body", name: "Body", style: { ...base10, fontSize: 0, lineHeight: 0 }, spaceAfter: 5 },
      em: { id: "em", name: "Em", kind: "character", style: { ...base10, fontSize: 0, lineHeight: 0, italic: true } },
    },
  });
  const story = (extra: object = {}) =>
    frame("A", { meta: { [META_NEXT]: "B" }, height: 20, text: { content: "aaaa bbbb cccc dddd\neeee ffff", style: base10, paragraphStyles: ["body", "body"], ...extra } as never });

  it("flows paragraphs through the frames, each with the formatting that goes with its text", () => {
    const s = resolveScene(withStyles(scene(story(), link(frame("B", { x: 200, height: 40, text: { content: "", style: base10 } }), "C"), frame("C", { x: 400, height: 20 }))));
    expect(text(s, "A")).toBe("aaaa bbbb cccc dddd");
    expect(s.nodes.get("A")!.text!.paragraphStyles).toEqual(["body"]);
    expect(s.nodes.get("A")!.text!.rich!.paragraphs[0].spaceAfter).toBe(5);
    // The second paragraph went on to B with its style.
    expect(text(s, "B")).toBe("eeee ffff");
    expect(s.nodes.get("B")!.text!.paragraphStyles).toEqual(["body"]);
    expect(s.nodes.get("B")!.text!.rich).toBeDefined();
    expect(text(s, "C")).toBe("");
    expect(s.nodes.get("C")!.overset).toBeUndefined();
  });

  it("a long story fills every frame and loses nothing, laid out a piece at a time", () => {
    // 400 one-line paragraphs of 10 + 5 (space after): 6 fit a frame of 90 (the last one needs no space under it).
    // Far more paragraphs than a frame is first laid out from, so the piece has to be right at every frame.
    const paragraphs = Array.from({ length: 400 }, (_, i) => `p${String(i).padStart(3, "0")}`);
    const frames = Array.from({ length: 70 }, (_, i) =>
      frame(`F${i}`, { x: i * 200, height: 90, ...(i < 69 ? { meta: { [META_NEXT]: `F${i + 1}` } } : {}), text: i === 0 ? { content: paragraphs.join("\n"), style: base10, paragraphStyles: paragraphs.map(() => "body") } as never : { content: "", style: base10 } }));
    const s = resolveScene(withStyles(scene(...frames)));
    const held = frames.map((f) => text(s, f.id));
    expect(held[0]).toBe(paragraphs.slice(0, 6).join("\n"));
    expect(held.filter((t) => t !== "").join("\n")).toBe(paragraphs.join("\n"));
    expect(held.filter((t) => t !== "")).toHaveLength(67); // 66 full frames and the last 4 paragraphs
    expect(s.nodes.get("F69")!.overset).toBeUndefined();
  });

  it("a scene that only changed elsewhere reuses the flow, and a changed story does not", () => {
    let calls = 0;
    setThreadMeasure(() => (t) => { calls++; return t.length * 10; });
    const base = withStyles(scene(story(), frame("B", { x: 200, height: 40, text: { content: "", style: base10 } }), frame("other", { x: 900 }, "x")));
    expect(text(resolveScene(base), "B")).toBe("eeee ffff");
    const first = calls;
    expect(first).toBeGreaterThan(0);
    // Another node moved: a new scene, new node objects for the story too, the same story.
    const moved = { ...base, nodes: base.nodes.set("other", { ...base.nodes.get("other")!, x: 950 }).set("A", { ...base.nodes.get("A")! }) };
    expect(text(resolveScene(moved), "B")).toBe("eeee ffff");
    expect(calls).toBe(first);
    // The story itself changed: laid out again.
    const edited = { ...base, nodes: base.nodes.set("A", { ...base.nodes.get("A")!, text: { ...base.nodes.get("A")!.text!, content: "aaaa bbbb cccc dddd\neeee gggg" } }) };
    expect(text(resolveScene(edited), "B")).toBe("eeee gggg");
    expect(calls).toBeGreaterThan(first);
    // And so did a frame's size.
    const before = calls;
    const taller = { ...base, nodes: base.nodes.set("A", { ...base.nodes.get("A")!, height: 60 }) };
    expect(text(resolveScene(taller), "A")).toBe("aaaa bbbb cccc dddd\neeee ffff");
    // Laid out again (the text above moved), from paragraphs that break where they did: nothing to measure.
    expect(calls).toBe(before);
    // A narrower one breaks them elsewhere.
    const narrow = { ...base, nodes: base.nodes.set("A", { ...base.nodes.get("A")!, width: 40 }) };
    expect(text(resolveScene(narrow), "A")).not.toBe(text(resolveScene(base), "A"));
    expect(calls).toBeGreaterThan(before);
  });

  it("typing in a long story lays out the frames around the change, not all of them", () => {
    let calls = 0;
    setThreadMeasure(() => (t) => { calls++; return t.length * 10; });
    const paragraphs = Array.from({ length: 400 }, (_, i) => `p${String(i).padStart(3, "0")}`);
    const build = (ps: string[]) => withStyles(scene(...Array.from({ length: 70 }, (_, i) =>
      frame(`F${i}`, { x: i * 200, height: 90, ...(i < 69 ? { meta: { [META_NEXT]: `F${i + 1}` } } : {}), text: i === 0 ? { content: ps.join("\n"), style: base10, paragraphStyles: ps.map(() => "body") } as never : { content: "", style: base10 } }))));
    const before = build(paragraphs);
    resolveScene(before);
    const whole = calls;
    // One paragraph in the middle gets a letter (it still fits its line): frame 33 holds it.
    const typed = paragraphs.map((p, i) => (i === 200 ? `${p}x` : p));
    calls = 0;
    const head = before.nodes.get("F0")!;
    const s = resolveScene({ ...before, nodes: before.nodes.set("F0", { ...head, text: { ...head.text!, content: typed.join("\n") } }) });
    expect(text(s, "F33")).toContain("p200x");
    expect(Array.from({ length: 70 }, (_, i) => text(s, `F${i}`)).filter((t) => t !== "").join("\n")).toBe(typed.join("\n"));
    expect(calls).toBeLessThan(whole / 5);
  });

  it("a story that is one long paragraph is not laid out whole for every frame", () => {
    const words = Array.from({ length: 12000 }, (_, i) => `w${i % 997}`);
    const build = (n: number, keepLastLines: number) => {
      const s = withStyles(scene(...Array.from({ length: n }, (_, i) =>
        frame(`F${i}`, { x: i * 200, width: 300, height: 210, ...(i < n - 1 ? { meta: { [META_NEXT]: `F${i + 1}` } } : {}), text: i === 0 ? { content: words.join(" "), style: base10, paragraphStyles: ["body"] } as never : { content: "", style: base10 } }))));
      return { ...s, textStyles: { ...s.textStyles, body: { ...s.textStyles.body!, keepLastLines } } };
    };
    let chars = 0;
    setThreadMeasure(() => (t) => { chars += t.length; return t.length * 10; });
    const s = resolveScene(build(200, 2));
    const held = Array.from({ length: 200 }, (_, i) => text(s, `F${i}`));
    expect(held.filter((t) => t !== "").join(" ")).toBe(words.join(" "));
    // Every full frame holds the 21 lines it has room for, but the one before last when it leaves a line behind.
    const last = held.findIndex((t) => t === "") - 1;
    expect(new Set(held.slice(0, last - 1).map((t) => t.split(" ").length)).size).toBeLessThan(12);
    expect(chars).toBeLessThan(words.join(" ").length * 40);
  });

  it("a line added at the start moves every page on without breaking the paragraphs again", () => {
    let calls = 0;
    const measure = () => (t: string) => { calls++; return t.length * 10; };
    setThreadMeasure(measure);
    // 300 paragraphs of three lines, in frames that each cut one in two.
    const paragraphs = Array.from({ length: 300 }, (_, i) => `aaaa bbbb cccc dddd eeee ${String(i).padStart(4, "0")}`);
    const build = (ps: string[]) => withStyles(scene(...Array.from({ length: 160 }, (_, i) =>
      frame(`F${i}`, { x: i * 200, height: 90, ...(i < 159 ? { meta: { [META_NEXT]: `F${i + 1}` } } : {}), text: i === 0 ? { content: ps.join("\n"), style: base10, paragraphStyles: ps.map(() => "body") } as never : { content: "", style: base10 } }))));
    const flow = (ps: string[]) => { const s = resolveScene(build(ps)); return Array.from({ length: 160 }, (_, i) => s.nodes.get(`F${i}`)!.text); };
    flow(paragraphs);
    const whole = calls;
    calls = 0;
    const longer = ["aaaa bbbb cccc dddd eeee ffff gggg", ...paragraphs.slice(1)];
    const quick = flow(longer);
    expect(calls).toBeLessThan(whole / 2);
    // The same as laid out from nothing.
    forgetFlows();
    expect(flow(longer)).toEqual(quick);
  });

  it("carries character styles to the frame where their text lands, shifted", () => {
    // "eeee" is at 20..24 of the story: it lands at 0..4 in frame B.
    const s = resolveScene(withStyles(scene(story({ runs: [{ start: 20, end: 24, styleId: "em" }] }), frame("B", { x: 200, height: 40, text: { content: "", style: base10 } }))));
    expect(s.nodes.get("A")!.text!.runs).toBeUndefined();
    expect(s.nodes.get("B")!.text!.runs).toEqual([{ start: 0, end: 4, styleId: "em" }]);
    expect(s.nodes.get("B")!.text!.rich!.runs[0].style.italic).toBe(true);
  });

  it("flags overset text when the last frame cannot hold the rest", () => {
    const s = resolveScene(withStyles(scene(story(), frame("B", { x: 200, height: 10, text: { content: "", style: base10 } }))));
    expect(text(s, "B")).toBe("eeee ffff");
    // "eeee ffff" is one line of 10: it fits; shrink B to nothing to overset.
    const tiny = resolveScene(withStyles(scene(story(), frame("B", { x: 200, height: 5, text: { content: "", style: base10 } }))));
    expect(text(tiny, "B")).toBe("");
    expect(tiny.nodes.get("B")!.overset).toBe(true);
  });

  it("never loses or repeats a word", () => {
    const words = Array.from({ length: 40 }, (_, i) => `w${i}`);
    const content = words.slice(0, 20).join(" ") + "\n" + words.slice(20).join(" ");
    const head = frame("A", { meta: { [META_NEXT]: "B" }, width: 60, height: 30, text: { content, style: base10, paragraphStyles: ["body", "body"] } as never });
    const s = resolveScene(withStyles(scene(head, link(frame("B", { x: 100, width: 90, height: 40 }), "C"), frame("C", { x: 200, width: 120, height: 400 }))));
    const all = ["A", "B", "C"].map((id) => text(s, id)).join(" ").split(/\s+/).filter(Boolean);
    expect(all).toEqual(words);
  });

  it("falls back to plain flow when the formatting resolves to nothing", () => {
    const gone = frame("A", { meta: { [META_NEXT]: "B" }, height: 20, text: { content: "aaaa bbbb cccc dddd", style: base10, paragraphStyles: ["missing"] } as never });
    const s = resolveScene(scene(gone, frame("B", { x: 200, height: 40 })));
    expect(text(s, "A")).toBe("aaaa bbbb\ncccc dddd");
  });
});
