import { describe, it, expect } from "vitest";
import { applyOp } from "@/store/applyOp";
import { changeText, compile, findAll, replaceOps, replacementFor } from "@/store/findReplace";
import { setThreadMeasure } from "@/store/threads";
import { emptyScene, type NodeLite, type SceneState, type TextStyleDefLite, type TextStyleLite } from "@/store/types";

const STYLE: TextStyleLite = { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" };
const text = (id: string, parentId: string, content: string, y = 0, extra: Partial<NodeLite["text"] & object> = {}, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: "a" + id, name: id, visible: true, opacity: 1, x: 0, y, width: 300, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content, style: STYLE, ...extra }, ...over,
});
function doc(nodes: NodeLite[]): SceneState {
  let s: SceneState = { ...emptyScene("d", "d"), pages: [{ id: "p1", name: "1" }, { id: "p2", name: "2" }, { id: "m", name: "M", isMaster: true }],
    textStyles: { b: { id: "b", name: "B", kind: "character", style: { ...STYLE, fontWeight: "700", fontSize: 0, lineHeight: 0 } } } };
  for (const n of nodes) s = { ...s, nodes: s.nodes.set(n.id, n) };
  return s;
}
const ok = (r: ReturnType<typeof findAll>) => { if (!Array.isArray(r)) throw new Error(r.error); return r; };

describe("find", () => {
  const s = doc([text("b", "p2", "the cat"), text("a", "p1", "Cat and cat, concatenate", 5), text("m", "m", "cat on a master"), text("z", "p1", "Cat", 0)]);
  it("finds in reading order across pages, ignoring case by default", () => {
    expect(ok(findAll(s, { query: "cat" })).map((m) => [m.nodeId, m.start])).toEqual([["z", 0], ["a", 0], ["a", 8], ["a", 16], ["b", 4], ["m", 0]]);
  });
  it("matches case, whole words and regular expressions", () => {
    expect(ok(findAll(s, { query: "cat", matchCase: true }))).toHaveLength(4);
    expect(ok(findAll(s, { query: "cat", wholeWord: true })).map((m) => m.nodeId)).toEqual(["z", "a", "a", "b", "m"]);
    expect(ok(findAll(s, { query: "c[a-z]t", regex: true }))).toHaveLength(6);
    expect(ok(findAll(s, { query: ".", regex: false }))).toEqual([]);
  });
  it("reports a bad pattern and treats an empty query as no match", () => {
    expect(findAll(s, { query: "(", regex: true })).toHaveProperty("error");
    expect(findAll(s, { query: "" })).toEqual([]);
    expect(compile({ query: "" })).toBeNull();
  });
  it("skips the later frames of a thread: their text is the first frame's story", () => {
    const t = doc([text("h", "p1", "story cat", 0, {}, { meta: { "text.next": "f" } }), text("f", "p2", "cat follower")]);
    expect(ok(findAll(t, { query: "cat" })).map((m) => m.nodeId)).toEqual(["h"]);
  });
});

describe("change", () => {
  it("replaces every match and keeps the runs attached to their characters", () => {
    const s = doc([text("a", "p1", "cat and cat", 0, { runs: [{ start: 8, end: 11, styleId: "b" }], paragraphStyles: [] })]);
    const matches = ok(findAll(s, { query: "cat" }));
    const next = replaceOps(s, matches, { query: "cat" }, "elephant").reduce(applyOp, s);
    expect(next.nodes.get("a")!.text!.content).toBe("elephant and elephant");
    // The bold run was the second "cat": it now covers the second "elephant".
    expect(next.nodes.get("a")!.text!.runs).toEqual([{ start: 13, end: 21, styleId: "b" }]);
  });
  it("changes one match and leaves the others", () => {
    const s = doc([text("a", "p1", "one two one")]);
    const matches = ok(findAll(s, { query: "one" }));
    const next = replaceOps(s, [matches[1]], { query: "one" }, "1").reduce(applyOp, s);
    expect(next.nodes.get("a")!.text!.content).toBe("one two 1");
  });
  it("expands groups for a regular expression", () => {
    const s = doc([text("a", "p1", "2024-05-06")]);
    const opts = { query: "(\\d+)-(\\d+)-(\\d+)", regex: true };
    const matches = ok(findAll(s, opts));
    expect(replacementFor(matches[0], opts, "$3/$2/$1")).toBe("06/05/2024");
    expect(replaceOps(s, matches, opts, "$3/$2/$1").reduce(applyOp, s).nodes.get("a")!.text!.content).toBe("06/05/2024");
  });
  it("changes what a pattern found by looking at the text around it", () => {
    const s = doc([text("a", "p1", "pag. 12 e 34, pag. 5")]);
    const run = (query: string, replacement: string) => {
      const opts = { query, regex: true };
      return replaceOps(s, ok(findAll(s, opts)), opts, replacement).reduce(applyOp, s).nodes.get("a")!.text!.content;
    };
    expect(run("(?<=pag\\. )\\d+", "[$&]")).toBe("pag. [12] e 34, pag. [5]");
    expect(run("(?<=pag\\. )(\\d)(\\d)?", "$2$10")).toBe("pag. 210 e 34, pag. 50");
    expect(run(" e ", "\\n\\t\\\\")).toBe("pag. 12\n\t\\34, pag. 5");
    expect(run("pag\\. (?<n>\\d+)", "p.$<n> $$ $7")).toBe("p.12 $ $7 e 34, p.5 $ $7");
  });
  it("can delete matches with an empty replacement", () => {
    const s = doc([text("a", "p1", "a--b--c")]);
    expect(replaceOps(s, ok(findAll(s, { query: "--" })), { query: "--" }, "").reduce(applyOp, s).nodes.get("a")!.text!.content).toBe("abc");
  });
});

describe("find in a threaded story", () => {
  it("tells each match by the frame and page it is shown in, not the first frame's", () => {
    setThreadMeasure(() => (t) => t.length * 10);
    try {
      // Frames of 300 x 40 at 12/1.2 hold 2 lines of 30 characters: two words of 9 a line... the story is 12 words.
      const words = ["alpha", "bravo", "cat", "delta"].flatMap((w) => [`${w}aaaaaaaaaaaaaaaaaaaaaaaaa`.slice(0, 28), `${w}bbbbbbbbbbbbbbbbbbbbbbbbb`.slice(0, 28)]);
      const s = doc([
        text("h", "p1", words.join(" "), 0, {}, { meta: { "text.next": "f" } }),
        text("f", "p2", "", 0),
      ]);
      // Four lines fit in h (two frames of two lines: h holds 2, f the rest and is overset, which is fine here).
      const found = ok(findAll(s, { query: "cat" }));
      expect(found).toHaveLength(2);
      expect(found.map((m) => [m.nodeId, m.frameId, m.pageId])).toEqual([["h", "f", "p2"], ["h", "f", "p2"]]);
      const first = ok(findAll(s, { query: "alpha" }));
      expect(first.map((m) => [m.frameId, m.pageId])).toEqual([["h", "p1"], ["h", "p1"]]);
      // The change still goes to the story, in the first frame.
      const after = replaceOps(s, found, { query: "cat" }, "dog").reduce(applyOp, s);
      expect(after.nodes.get("h")!.text!.content).toBe(words.join(" ").replace(/cat/g, "dog"));
    } finally { setThreadMeasure(null); }
  });
});

describe("change all in a long text", () => {
  // A small generator with a fixed seed: the same texts at every run.
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const WORDS = ["cat", "dog", "the", "a", "concatenate", "Cat", "on", "mat"];

  it("paragraph by paragraph gives exactly what one match at a time over the whole text gives", () => {
    for (let round = 0; round < 40; round++) {
      const paragraphs = Array.from({ length: 3 + rnd(12) }, () => Array.from({ length: rnd(9) }, () => WORDS[rnd(WORDS.length)]).join(" "));
      const content = paragraphs.join("\n");
      const runs: { start: number; end: number; styleId: string }[] = [];
      for (let at = rnd(6); at < content.length; ) {
        const end = Math.min(content.length, at + 1 + rnd(14));
        runs.push({ start: at, end, styleId: rnd(3) === 0 ? "c" : "b" });
        at = end + rnd(8);
      }
      const node = text("t", "p1", content, 0, { runs, paragraphStyles: paragraphs.map((_, i) => (i % 3 === 0 ? "h" : "")) });
      const s = doc([node]);
      for (const [opts, to] of [[{ query: "cat" }, "lion"], [{ query: "cat" }, ""], [{ query: "a" }, "aa"], [{ query: "the", wholeWord: true }, "THE"], [{ query: "(c)(at)", regex: true }, "$2$1"], [{ query: "t c" }, "t\u00a0c"],
        // Line breaks removed and added.
        [{ query: "\\n", regex: true }, " "], [{ query: "\\n+", regex: true }, "\n"], [{ query: "cat\\n", regex: true }, ""], [{ query: "\\n(?=a)", regex: true }, "; "], [{ query: "cat" }, "lion\nking"], [{ query: "dog" }, "\n"], [{ query: " the" }, "\n\nthe"]] as const) {
        const found = ok(findAll(s, opts));
        const quick = changeText(s, node.text!, found, opts, to);
        const plain = changeText(s, node.text!, found, opts, to, true);
        expect(quick.content).toBe(plain.content);
        expect(quick.runs ?? []).toEqual(plain.runs ?? []);
        expect(quick.paragraphStyles ?? []).toEqual(plain.paragraphStyles ?? []);
      }
    }
  });

  it("taking the empty lines out of a manuscript does not take seconds", () => {
    const line = "Era una notte buia e tempestosa, e la pioggia cadeva a torrenti sulle strade deserte.";
    const paragraphs = Array.from({ length: 4006 }, (_, i) => `Paragrafo ${i + 1}. ${line}`);
    const node = text("t", "p1", paragraphs.join("\n\n"), 0, { paragraphStyles: paragraphs.flatMap((_, i) => [i % 9 === 0 ? "h" : "", ""]).slice(0, -1) });
    const s0 = doc([node]);
    const h: TextStyleDefLite = { id: "h", name: "H", style: STYLE };
    const s = { ...s0, textStyles: { ...s0.textStyles, h } };
    const opts = { query: "\\n\\n", regex: true };
    const t0 = performance.now();
    const after = replaceOps(s, ok(findAll(s, opts)), opts, "\n").reduce(applyOp, s).nodes.get("t")!.text!;
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(after.content).toBe(paragraphs.join("\n"));
    expect(after.paragraphStyles).toEqual(paragraphs.map((_, i) => (i % 9 === 0 ? "h" : "")));
  });

  it("3,000 changes in a text of 3,000 paragraphs do not take seconds", () => {
    const line = "Era una notte buia e tempestosa, e la pioggia cadeva a torrenti sulle strade deserte della città vecchia.";
    const content = Array.from({ length: 3000 }, (_, i) => `Paragrafo ${i + 1}. ${line}`).join("\n");
    const node = text("t", "p1", content, 0, { paragraphStyles: Array.from({ length: 3000 }, () => "") });
    const s = doc([node]);
    const found = ok(findAll(s, { query: "notte buia" }));
    expect(found).toHaveLength(3000);
    const t0 = performance.now();
    const after = replaceOps(s, found, { query: "notte buia" }, "sera chiara").reduce(applyOp, s);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(after.nodes.get("t")!.text!.content).toBe(content.replace(/notte buia/g, "sera chiara"));
  });
});
