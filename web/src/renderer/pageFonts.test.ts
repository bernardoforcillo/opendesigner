import { describe, expect, it } from "vitest";
import { resolveScene } from "@/store/variables";
import { fontFamiliesOnPage, fontFamiliesShown } from "@/renderer/pageFonts";
import { missingFamilies } from "@/export/preflight";
import { nodesOf } from "@/store/nodeMap";
import { emptyScene } from "@/store/types";
import type { NodeLite } from "@/store/types";

const base = { visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false };
const text = (id: string, parentId: string, family: string): NodeLite => ({ ...base, id, parentId, orderKey: id, name: id, kind: "text", text: { content: "x", style: { fontFamily: family, fontSize: 12, fontWeight: "400", lineHeight: 0, align: "left" } } });
const mk = (nodes: Record<string, NodeLite>) => ({ ...emptyScene("d", "t"), pages: [{ id: "p1", name: "1" }, { id: "p2", name: "2" }], nodes: nodesOf(nodes) });

describe("fontFamiliesOnPage", () => {
  it("lists the families of the page's text, nested ones included, and nothing from other pages", () => {
    const frame: NodeLite = { ...base, id: "f", parentId: "p1", orderKey: "a", name: "f", kind: "frame" };
    const s = mk({ f: frame, t1: text("t1", "f", "Alpha, sans-serif"), t2: text("t2", "p2", "Beta") });
    expect([...fontFamiliesOnPage(s, "p1")!]).toEqual(["alpha"]);
    expect([...fontFamiliesOnPage(s, "p2")!]).toEqual(["beta"]);
  });

  it("lists the fonts of the styles a text uses, and of the page shown beside", () => {
    const style = (fontFamily: string) => ({ fontFamily, fontSize: 0, fontWeight: "", lineHeight: 0, align: "left" as const });
    const t = text("t", "p1", "Alpha");
    const s = {
      ...mk({ t: { ...t, text: { ...t.text!, content: "Title\nBody", paragraphStyles: ["h", ""], runs: [{ start: 6, end: 8, styleId: "c" }] } }, u: text("u", "p2", "Beta") }),
      textStyles: { h: { id: "h", name: "Heading", style: style("Display") }, c: { id: "c", name: "Code", kind: "character" as const, style: style("Mono One, monospace") } },
    };
    expect([...fontFamiliesOnPage(resolveScene(s), "p1")!].sort()).toEqual(["alpha", "display", "mono one"]);
    expect([...fontFamiliesShown(resolveScene(s), "p1", "p2")!].sort()).toEqual(["alpha", "beta", "display", "mono one"]);
    expect([...missingFamilies(s).keys()].sort()).toEqual(["Alpha", "Beta", "Display", "Mono One"]);
  });

  it("gives up (null = load all) on a page with an instance", () => {
    const inst: NodeLite = { ...base, id: "i", parentId: "p1", orderKey: "a", name: "i", kind: "instance" };
    expect(fontFamiliesOnPage(mk({ i: inst }), "p1")).toBeNull();
  });
});
