import { flattenStyle, paragraphStyleIdOf } from "@/store/richText";
import { textNodesInReadingOrder, tokensOf } from "@/store/textTokens";
import type { SceneState } from "@/store/types";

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

/** A heading a reference can point at: its paragraph in the text of `nodeId`, and the name it is already known by, if any. */
export interface HeadingPlace { nodeId: string; level: number; text: string; start: number; end: number; anchor?: string }

/** The headings of the document in reading order, with where each stands in its text. */
export function headingPlaces(scene: SceneState): HeadingPlace[] {
  const levels = new Map(Object.keys(scene.textStyles).map((id) => [id, flattenStyle(scene.textStyles, id)?.outlineLevel ?? 0]));
  if (![...levels.values()].some((level) => level > 0)) return [];
  const out: HeadingPlace[] = [];
  for (const { node } of textNodesInReadingOrder(scene)) {
    const own = node.text!.paragraphStyles ?? [];
    if (!levels.get(node.textStyleId ?? "") && own.every((id) => !levels.get(id))) continue;
    let start = 0;
    node.text!.content.split("\n").forEach((para, i) => {
      const level = levels.get(paragraphStyleIdOf(scene.textStyles, node, own[i])) ?? 0, marks = tokensOf(para);
      const text = marks.reduceRight((t, m) => t.slice(0, m.at) + t.slice(m.end), para).trim();
      const anchor = marks.find((m) => m.kind === "dest")?.text;
      if (level > 0 && text) out.push({ nodeId: node.id, level, text, start, end: start + para.trimEnd().length, ...(anchor ? { anchor } : {}) });
      start += para.length + 1;
    });
  }
  return out;
}

/** A name for a place in the text, made of its words: it is read in the text while writing ("[>chapter-one]"). None other has it. */
export function anchorName(scene: SceneState, words: string): string {
  const base = words.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24).replace(/^-+|-+$/g, "") || "place";
  const taken = new Set<string>();
  for (const n of scene.nodes.values()) if (n.text?.content.includes("[=")) for (const m of tokensOf(n.text.content)) if (m.kind === "dest") taken.add(m.text);
  for (let i = 1; ; i++) { const name = i === 1 ? base : `${base}-${i}`; if (!taken.has(name)) return name; }
}

/** `mark` at the caret, or after the words selected. */
export function putAt(content: string, at: number, mark: string): MarkEdit {
  const { to } = around(content, at, at);
  return { from: to, to, text: mark, select: { start: to + mark.length, end: to + mark.length } };
}
