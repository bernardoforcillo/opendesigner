import { describe, expect, it } from "vitest";
import { emptyScene } from "@/store/types";
import { editorialNotes } from "@/store/textTokens";
import { checkText } from "@/tools/textChecks";

const withText = (content: string) => {
  const s = emptyScene("d", "Doc");
  s.nodes = s.nodes.set("t", {
    id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
    fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    text: { content, style: { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" } },
  });
  return s;
};
const repeated = (content: string) => checkText(withText(content), ["repeated-word"]).map((x) => x.text);

describe("checkText", () => {
  it("sees a repeated word that begins or ends with an accent", () => {
    expect(repeated("era già già detto")).toEqual(["già già"]);
    expect(repeated("élan élan")).toEqual(["élan élan"]);
    expect(repeated("the the end")).toEqual(["the the"]);
  });

  it("does not take the end of a word for a word", () => {
    expect(repeated("però rovina, cittàdi dio, sabatoato")).toEqual([]);
    expect(repeated("and Andrew")).toEqual([]);
  });

  it("gives the words around a slip, on its own line", () => {
    const [slip] = checkText(withText('prima\nun "titolo\ndopo'), ["straight-quote"]);
    expect(slip).toMatchObject({ before: "un ", text: '"', after: "titolo" });
  });
});

describe("the words before an editorial note", () => {
  it("leave no piece of another marker", () => {
    const [note] = editorialNotes(withText("Ciao [?Web]solo per il web[/?] e poi fine[!nota]"));
    expect(note.context).toBe("solo per il web e poi fine".slice(-note.context.length));
    expect(note.context).not.toMatch(/[[\]]/);
  });
});
