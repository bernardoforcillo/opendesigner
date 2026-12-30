import { caseAfter, overlayStyle } from "@/renderer/text";
import type { NodeLite, TextStyleLite } from "@/store/types";

// A TEXT AS PARAGRAPHS OF RUNS, for the formats with a text of their own (PowerPoint, IDML): the same resolved styles the
// layout reads (`text.rich`, store/richText.ts), so a word in bold or in colour stays one.

export interface TextPiece { text: string; style: TextStyleLite }
export interface TextParagraph {
  style: TextStyleLite;
  pieces: TextPiece[];
  /** "bullet" with its sign, or "number" with its value; absent outside lists. */
  list?: { kind: "bullet"; sign: string } | { kind: "number"; value: number };
  spaceBefore: number; spaceAfter: number; indentFirst: number; indentLeft: number;
}

export function textParagraphs(n: NodeLite): TextParagraph[] {
  const t = n.text;
  if (!t) return [];
  const rich = t.rich;
  const out: TextParagraph[] = [];
  let at = 0, ordinal = 0;
  // Offsets are those of the content as it is stored: a CRLF counts two.
  for (const part of t.content.split(/(\r\n?|\n)/).filter((_, i) => i % 2 === 0)) {
    const own = rich?.paragraphs[out.length];
    const style = own?.style ?? t.style;
    const pieces: TextPiece[] = [];
    const end = at + part.length;
    const runs = (rich?.runs ?? []).filter((r) => r.start < end && r.end > at);
    const cuts = [...new Set([at, end, ...runs.flatMap((r) => [Math.max(at, r.start), Math.min(end, r.end)])])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const from = cuts[i]!, to = cuts[i + 1]!;
      const look = runs.filter((r) => r.start <= from && r.end >= to).reduce((s, r) => overlayStyle(s, r.style), style);
      // An object anchored in the text is one character of its own; the object leaves the document by itself.
      const text = caseAfter(part.slice(Math.max(0, from - at - 1), from - at), part.slice(from - at, to - at).replaceAll("\uFFFC", ""), look);
      if (text !== "") pieces.push({ text, style: look });
    }
    ordinal = style.listKind === "numbered" && part.trim() !== "" ? ordinal + 1 : style.listKind === "numbered" ? ordinal : 0;
    const number = /^(\d+)\.$/.exec(own?.marker ?? "");
    const list: TextParagraph["list"] = number ? { kind: "number", value: Number(number[1]) }
      : own?.marker ? { kind: "bullet", sign: own.marker }
      : part.trim() === "" ? undefined
      : style.listKind === "numbered" ? { kind: "number", value: ordinal }
      : style.listKind === "bullet" ? { kind: "bullet", sign: "•" } : undefined;
    out.push({
      style, pieces, ...(list ? { list } : {}),
      spaceBefore: own?.spaceBefore ?? 0, spaceAfter: own?.spaceAfter ?? 0,
      indentFirst: own?.indentFirst ?? 0, indentLeft: (own?.indentLeft ?? 0) + (style.indent ?? 0),
    });
    at = end + (t.content.startsWith("\r\n", end) ? 2 : 1);
  }
  return out;
}

export const isBold = (st: TextStyleLite): boolean => Number(st.fontWeight) >= 600 || st.fontWeight === "bold";
/** How far a list's text sits from its marker. */
export const listGap = (st: TextStyleLite): number => st.fontSize * 1.5;
export const isSmallCapsStyle = (st: TextStyleLite): boolean => !!st.smallCaps || st.textCase === "smallCaps";
export const scriptOf = (st: TextStyleLite): "super" | "sub" | undefined => st.script ?? st.textScript;
