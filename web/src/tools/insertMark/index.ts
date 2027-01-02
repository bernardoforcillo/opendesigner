import { tokensOf } from "@/store/textTokens";

// The marks of a long text (store/textTokens.ts) put in from a menu: nobody has to know that a footnote is "[^...]".

export type MarkKind = "footnote" | "endnote" | "index" | "note";
const SIGN: Record<MarkKind, string> = { footnote: "^", endnote: "*", index: "#", note: "!" };

/** Replace `from`..`to` with `text`, then select `select`: its words to be written over, or the place to go on from. */
export interface MarkEdit { from: number; to: number; text: string; select: { start: number; end: number } }

/** `start`..`end` moved off the marks it cuts: half a mark is no mark, and its signs would be printed. */
function around(content: string, start: number, end: number) {
  let from = start, to = end;
  for (const t of tokensOf(content)) {
    if (t.at < from && from < t.end) from = start === end ? t.end : t.at;
    if (t.at < to && to < t.end) to = t.end;
  }
  return { from, to };
}

/** A note or an index entry after the words selected. The entry takes them; a note gets `sample`, selected, to write over. */
export function markEdit(content: string, start: number, end: number, kind: MarkKind, sample: string): MarkEdit {
  const { from, to } = around(content, start, end);
  const words = content.slice(from, to);
  const term = kind === "index" && !/[[\]]/.test(words) ? words.replace(/\s+/g, " ").trim() : "";
  const text = `[${SIGN[kind]}${term || sample}]`;
  // Right after the word, not after the space a double click takes along with it.
  const at = from + words.trimEnd().length;
  return { from: at, to: at, text, select: term ? { start: at + text.length, end: at + text.length } : { start: at + 2, end: at + text.length - 1 } };
}

/** The words selected, shown only while the condition `name` is. */
export function conditionEdit(content: string, start: number, end: number, name: string): MarkEdit {
  const { from, to } = around(content, start, end);
  const text = `[?${name}]${content.slice(from, to)}[/?]`;
  return { from, to, text, select: { start: from + text.length, end: from + text.length } };
}
