import { describe, expect, it } from "vitest";
import { conditionEdit, markEdit, type MarkEdit } from "@/tools/insertMark";
import { tokensOf } from "@/store/textTokens";

const apply = (c: string, e: MarkEdit) => { const out = c.slice(0, e.from) + e.text + c.slice(e.to); return [out, out.slice(e.select.start, e.select.end)]; };

describe("marks put in a text from the menu", () => {
  it("a note goes after the words, with its sample selected", () => {
    expect(apply("One two", markEdit("One two", 3, 3, "footnote", "Your note"))).toEqual(["One[^Your note] two", "Your note"]);
    expect(apply("One two", markEdit("One two", 0, 4, "endnote", "Your note"))).toEqual(["One[*Your note] two", "Your note"]);
  });
  it("an index entry takes the words selected, or a sample without any", () => {
    expect(apply("The printing press.", markEdit("The printing press.", 4, 18, "index", "term"))).toEqual(["The printing press[#printing press].", ""]);
    expect(apply("The", markEdit("The", 3, 3, "index", "term"))).toEqual(["The[#term]", "term"]);
  });
  it("a condition goes around the words", () => {
    expect(apply("See page 3 now", conditionEdit("See page 3 now", 4, 10, "Print"))[0]).toBe("See [?Print]page 3[/?] now");
  });
  it("never cuts a mark that is already there", () => {
    const c = "One[^a note] two";
    expect(apply(c, markEdit(c, 7, 7, "note", "x"))[0]).toBe("One[^a note][!x] two");
    const [out] = apply(c, conditionEdit(c, 0, 7, "Web"));
    expect(out).toBe("[?Web]One[^a note][/?] two");
    expect(tokensOf(out).map((t) => t.kind)).toEqual(["cond", "footnote", "endcond"]);
  });
});
