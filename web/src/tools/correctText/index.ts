import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { documentLanguage, guessLanguage } from "@/store/documentLanguage";
import { replaceOps, type Match } from "@/store/findReplace";
import { textNodesInReadingOrder } from "@/store/textTokens";
import { nextOf } from "@/store/threads";
import type { SceneState } from "@/store/types";

// CORRECTING the slips checkText finds (tools/textChecks.ts), all at once: a manuscript has hundreds of straight
// quotes. Only what has one answer is touched. A repeated word may be meant ("già già"), a mark after a digit may be
// inches, a hyphen between two numbers a minus: those stay for a person to look at.

/** A piece of a text and what it becomes. */
export interface Correction { start: number; end: number; to: string }

interface Quotes { open: string; close: string; single: [string, string] }
const CURLY: Quotes = { open: "“", close: "”", single: ["‘", "’"] };
const ANGLED: Quotes = { ...CURLY, open: "«", close: "»" };
const NBSP = "\u00a0";

function quotesFor(lang: string, angled: boolean): Quotes {
  if (lang === "de") return { open: "„", close: "“", single: ["‚", "‘"] };
  if (lang === "fr") return { ...CURLY, open: `«${NBSP}`, close: `${NBSP}»` };
  // These use both: the ones the document already has.
  return angled && ["it", "es", "pt"].includes(lang) ? ANGLED : CURLY;
}

// The markers of long text ([=anchor] [#index] [!note] ...) are not prose. A footnote and an endnote are.
const MARKER = /\[[#@=>!?/][^\]\n]*\]/g;
const LETTER = /[\p{L}\p{N}]/u;
const DIGIT = /\d/;
/** What an opening quote may come after. */
const BEFORE_OPEN = /[\s([{«“„‘‚'’"—–\-/*^]/;

function quoteCorrections(line: string, q: Quotes): Correction[] {
  const out: Correction[] = [];
  let double = false, single = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c !== '"' && c !== "'") continue;
    const prev = line[i - 1] ?? "", next = line[i + 1] ?? "";
    const free = prev === "" || BEFORE_OPEN.test(prev);
    // A speech may begin with dots ("...and then?"); any other mark there ends one.
    const starts = free && next !== "" && (line.startsWith("..", i + 1) || !/[\s)\]},.;:!?]/.test(next));
    const put = (to: string) => out.push({ start: i, end: i + 1, to });
    if (c === '"') {
      if (starts && !(double && /['’]/.test(prev))) { put(q.open); double = true; }
      else if (double && !/\s/.test(prev)) { put(q.close); double = false; }
      // The end of a speech begun in another paragraph.
      else if (prev !== "" && !/\s/.test(prev) && !DIGIT.test(prev) && !LETTER.test(next)) put(q.close);
      continue;
    }
    if (LETTER.test(prev) && /\p{L}/u.test(next)) put("’");
    else if (starts) {
      // "'90" and "'ndrangheta" leave something out; "'so'" is closed further on.
      if (!DIGIT.test(next) && /[^\s]'(?![\p{L}\p{N}])/u.test(line.slice(i + 1))) { put(q.single[0]); single = true; }
      else put("’");
    } else if (single && !/\s/.test(prev)) { put(q.single[1]); single = false; }
    else if (/\p{L}/u.test(prev)) put("’");
  }
  return out;
}

/** What to change in a text, in order and without overlaps. `lang`: of the document, for a line that does not say its own. */
export function corrections(content: string, lang: string, angled = false): Correction[] {
  const out: Correction[] = [];
  const add = (c: Correction) => { if (!out.some((o) => c.start < o.end && o.start < c.end)) out.push(c); };
  let from = 0;
  const all: Correction[] = [];
  for (const line of content.split("\n")) {
    out.length = 0;
    const kept = [...line.matchAll(MARKER)].map((m) => [m.index, m.index + m[0].length] as const);
    const own = guessLanguage(line) ?? lang;
    for (const c of quoteCorrections(line, quotesFor(own, angled))) add(c);
    for (const m of line.matchAll(/([^\S\t]+)[,.;:](?=\s|$|["'»”’])/g)) {
      const end = m.index + m[1].length;
      if (own === "fr" && /[;:]/.test(line[end])) { if (m[1] !== NBSP && m[1] !== "\u202f") add({ start: m.index, end, to: NBSP }); }
      else add({ start: m.index, end, to: "" });
    }
    for (const m of line.matchAll(/[^\S\t]{2,}/g)) add({ start: m.index, end: m.index + m[0].length, to: /[\u00a0\u202f]/.exec(m[0])?.[0] ?? " " });
    for (const m of line.matchAll(/(?<!\.)\.{3}(?!\.)/g)) add({ start: m.index, end: m.index + 3, to: "…" });
    for (const m of line.matchAll(/(?<=\S )-(?= \S)/g)) {
      if (!(DIGIT.test(line[m.index - 2]) && DIGIT.test(line[m.index + 2]))) add({ start: m.index, end: m.index + 1, to: "–" });
    }
    for (const c of out) {
      if (!kept.some(([a, b]) => c.start < b && a < c.end)) all.push({ ...c, start: c.start + from, end: c.end + from });
    }
    from += line.length + 1;
  }
  return all.sort((a, b) => a.start - b.start);
}

/** The ops that correct the document, and how many corrections they make. The formatting stays on its characters. */
export function correctTextOps(scene: SceneState): { ops: Op[]; count: number } {
  const nodes = textNodesInReadingOrder(scene);
  // The text of a story lives in its first frame.
  const followers = new Set(nodes.map(({ node }) => nextOf(scene, node)?.id));
  const texts = nodes.filter(({ node }) => !followers.has(node.id));
  const lang = documentLanguage(scene);
  const angled = texts.some(({ node }) => node.text!.content.includes("«"));
  const matches: Match[] = texts.flatMap(({ node, pageId }) => corrections(node.text!.content, lang, angled).map((c) => ({
    nodeId: node.id, pageId, start: c.start, end: c.end, text: node.text!.content.slice(c.start, c.end), context: "", before: "", after: "", groups: [c.to],
  })));
  // Each its own replacement: the first group of the match.
  return { ops: replaceOps(scene, matches, { query: "", regex: true }, "$1"), count: matches.length };
}
