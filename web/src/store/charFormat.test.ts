import { describe, expect, it } from "vitest";
import { toggleCharFormat, type CharFormat } from "@/store/charFormat";
import type { TextRunLite, TextStyleDefLite, TextStyleLite } from "@/store/types";

const base: TextStyleLite = { fontFamily: "Inter", fontSize: 16, fontWeight: "", lineHeight: 1.2, align: "left" };
const red: TextStyleDefLite = { id: "red", name: "Red", kind: "character", style: { fontFamily: "", fontSize: 0, fontWeight: "", lineHeight: 0, align: "left", color: { r: 1, g: 0, b: 0, a: 1 } } };

/** A text whose defs and runs follow each key press. */
function text(defs: TextStyleDefLite[] = [], runs: TextRunLite[] = [], over: Partial<TextStyleLite> = {}) {
  const st = { defs: Object.fromEntries(defs.map((d) => [d.id, d])) as Record<string, TextStyleDefLite>, runs };
  let n = 0;
  const press = (format: CharFormat, start: number, end: number) => {
    const r = toggleCharFormat(st.defs, { ...base, ...over }, st.runs, start, end, format, (l) => ({ id: `s${++n}`, name: `${l.basedOn ?? ""}|${l.bold ?? ""}|${l.italic}|${l.underline}` }));
    if (r) { st.runs = r.runs; for (const d of r.made) st.defs[d.id] = d; }
    return r;
  };
  return { st, press };
}

describe("toggleCharFormat", () => {
  it("puts bold on a word and takes it off again, with one style for the whole document", () => {
    const { st, press } = text();
    press("bold", 0, 4);
    expect(st.runs).toEqual([{ start: 0, end: 4, styleId: "s1" }]);
    expect(st.defs.s1).toMatchObject({ kind: "character", style: { fontWeight: "700", fontSize: 0 } });
    press("bold", 6, 9);
    expect(Object.keys(st.defs)).toEqual(["s1"]);
    press("bold", 0, 4);
    expect(st.runs).toEqual([{ start: 6, end: 9, styleId: "s1" }]);
  });

  it("turns it on everywhere when only part of the selection has it", () => {
    const { st, press } = text();
    press("bold", 0, 4);
    press("bold", 2, 8);
    expect(st.runs).toEqual([{ start: 0, end: 8, styleId: "s1" }]);
  });

  it("adds italic to bold, and taking bold off leaves the italic", () => {
    const { st, press } = text();
    press("bold", 0, 4);
    press("italic", 0, 4);
    expect(st.defs[st.runs[0].styleId].style).toMatchObject({ fontWeight: "700", italic: true });
    press("bold", 0, 4);
    expect(st.defs[st.runs[0].styleId].style).toMatchObject({ fontWeight: "", italic: true });
  });

  it("keeps the style the characters already had, and gives it back", () => {
    const { st, press } = text([red], [{ start: 0, end: 4, styleId: "red" }]);
    press("bold", 0, 4);
    expect(st.defs[st.runs[0].styleId].basedOn).toBe("red");
    press("bold", 0, 4);
    expect(st.runs).toEqual([{ start: 0, end: 4, styleId: "red" }]);
  });

  it("in a bold text makes a part regular; an italic text cannot be made upright in part", () => {
    const { st, press } = text([], [], { fontWeight: "700", italic: true });
    press("bold", 0, 4);
    expect(st.defs[st.runs[0].styleId].style.fontWeight).toBe("400");
    expect(press("italic", 5, 8)).toBeNull();
  });
});
