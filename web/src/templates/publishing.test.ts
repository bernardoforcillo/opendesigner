import { flattenStyle } from "@/store/richText";
import { describe, expect, it } from "vitest";
import { buildBook, buildMagazine, buildReport } from "@/templates/publishing";

const ids = () => { let n = 0; return () => `id${++n}`; };
const headings = (b: ReturnType<typeof buildBook>) => {
  const levelOne = new Set(b.textStyles.filter((s) => s.outlineLevel === 1).map((s) => s.id));
  return b.nodes.flatMap((n) => (n.text?.paragraphStyles ?? []).map((id, i) => (levelOne.has(id) ? n.text!.content.split("\n")[i]! : null)).filter((t): t is string => t !== null));
};

describe("publishing templates", () => {
  it("a book's chapter title and a report's section titles are headings of the document", () => {
    // What a table of contents, a PDF's bookmarks and an EPUB's contents list: without it an EPUB of the book
    // template listed "Cover" and page names.
    expect(headings(buildBook("p", ids()))).toEqual(["Chapter One"]);
    expect(headings(buildReport("p", ids()))).toEqual(["Summary", "Findings"]);
  });

  it("a magazine's headline, set as two paragraphs, is not two entries of the contents", () => {
    expect(headings(buildMagazine("p", ids()))).toEqual([]);
  });
});

it("a font given to the body text is given to the first paragraph of a chapter too, which only drops the indent", () => {
  let n = 0;
  const defs = Object.fromEntries(buildBook("p", () => `id${n++}`).textStyles.map((d) => [d.id, d]));
  const byName = (name: string) => Object.values(defs).find((d) => d.name === name)!;
  const body = byName("Body"), first = byName("Body (first paragraph)");
  const flat = flattenStyle({ ...defs, [body.id]: { ...body, style: { ...body.style, fontFamily: "Lora", fontSize: 12 } } }, first.id)!;
  expect(flat).toMatchObject({ style: { fontFamily: "Lora", fontSize: 12 }, alignToGrid: true, keepFirstLines: 2 });
  expect(flat.indentFirst).toBeLessThan(0.1);
});
