import { describe, expect, it } from "vitest";
import { corrections, correctTextOps } from "@/tools/correctText";
import { applyOp } from "@/store/applyOp";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

const fix = (s: string, lang = "en", angled = false) => {
  let out = s;
  for (const c of corrections(s, lang, angled).reverse()) out = out.slice(0, c.start) + c.to + out.slice(c.end);
  return out;
};

describe("corrections", () => {
  it("turns quotes the way they face", () => {
    expect(fix('"Go," she said. "Now!"')).toBe("“Go,” she said. “Now!”");
    expect(fix('He said ("maybe") and left')).toBe("He said (“maybe”) and left");
    expect(fix("don't say 'never' to the dogs' owner")).toBe("don’t say ‘never’ to the dogs’ owner");
    expect(fix('a speech\nthat ends here."')).toBe("a speech\nthat ends here.”");
  });
  it("follows quotes inside quotes, and a speech that begins or ends with dots", () => {
    expect(fix("\"Mi ha detto 'vattene' e poi 'resta'\", raccontò", "it")).toBe("“Mi ha detto ‘vattene’ e poi ‘resta’”, raccontò");
    expect(fix('"...e poi?" chiese. "Tu..." "..."', "it")).toBe("“…e poi?” chiese. “Tu…” “…”");
  });
  it("knows an apostrophe that begins a word", () => {
    expect(fix("negli anni '90 un po' di tutto, l'\"arte\"", "it")).toBe("negli anni ’90 un po’ di tutto, l’“arte”");
  });
  it("uses the quotes of the language, or those the document has", () => {
    expect(fix('"Ciao", disse', "it")).toBe("“Ciao”, disse");
    expect(fix('"Ciao", disse', "it", true)).toBe("«Ciao», disse");
    expect(fix('"Hallo", sagte er', "de")).toBe("„Hallo“, sagte er");
    expect(fix('"Salut" ; puis', "fr")).toBe("«\u00a0Salut\u00a0»\u00a0; puis");
  });
  it("mends spaces, dots and hyphens", () => {
    expect(fix("one  two , three... four - five .")).toBe("one two, three… four – five.");
  });
  it("leaves what may be meant", () => {
    for (const s of ["già già", '5\'10" tall', "7 - 3 = 4", "wait....", "a\t\tb", "use .env here", "10:30", "see [#Fruit:\"Apple\"] [!it's a note]", "“done” – it’s…"]) expect(fix(s)).toBe(s);
  });
  it("has nothing left to do the second time", () => {
    const once = fix('"Well...  it\'s \'fine\' - really" , he said', "en");
    expect(corrections(once, "en")).toEqual([]);
  });
});

describe("correctTextOps", () => {
  it("corrects the document and keeps the formatting on its words", () => {
    let s: SceneState = emptyScene("d", "Doc");
    s.textStyles = { b: { id: "b", name: "B", kind: "character", style: { fontFamily: "", fontSize: 0, fontWeight: "700", lineHeight: 0, align: "left" } } };
    const content = 'He said "stop"... and left';
    s.nodes = s.nodes.set("t", {
      id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
      text: { content, style: { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" }, runs: [{ start: 22, end: 26, styleId: "b" }] },
    } as NodeLite);
    const { ops, count } = correctTextOps(s);
    expect(count).toBe(3);
    for (const op of ops) s = applyOp(s, op);
    const text = s.nodes.get("t")!.text!;
    expect(text.content).toBe("He said “stop”… and left");
    expect(text.content.slice(text.runs![0]!.start, text.runs![0]!.end)).toBe("left");
    expect(correctTextOps(s)).toEqual({ ops: [], count: 0 });
  });
});
