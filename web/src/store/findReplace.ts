import { currentT } from "@/i18n";
import { shownError } from "@/i18n/errors";
import { worldTransformOf } from "@/canvas/transform";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { makeSetTextOp } from "@/tools/ops";
import { expandReplacement, translateGrep, translateReplacement } from "@/store/grep";
import { frameEndsOf } from "@/store/storyPages";
import { META_NEXT, nextOf } from "@/store/threads";
import { resolveScene } from "@/store/variables";
import { reconcileRich } from "@/store/richText";
import type { NodeLite, SceneState, TextLite, TextRunLite } from "@/store/types";

// FIND AND CHANGE over the text of the whole document: every text node of every page (master pages too),
// in reading order. Plain text, whole word and regular expressions, with or without case. A change is made
// match by match from the end of each text backwards through the same reconciliation the editor uses, so
// the formatting (paragraph styles, character styles) stays on its characters. Linked frames other than the
// first of a chain are skipped: their text is the first frame's story.

export interface FindOptions { query: string; matchCase?: boolean; wholeWord?: boolean; regex?: boolean;
  /** The InDesign-style GREP dialect (store/grep.ts); takes the place of `regex`. */ grep?: boolean }
export interface Match { nodeId: string; /** In a threaded story: the frame the match is shown in (`nodeId` is the first, where the text lives). */ frameId?: string; pageId: string; start: number; end: number; text: string; context: string; /** The context on either side of the match, "…" where it is cut. */ before: string; after: string; /** Capture groups of a pattern, so the change can expand $1. */ groups?: (string | undefined)[]; /** Its named groups, for $<name>. */ named?: Record<string, string | undefined> }

/** How many matches are LISTED. A change of all of them goes through the whole document: see findAll's `max`. */
export const MAX_MATCHES = 5000;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface PatternError { error: string; shown: string }

/** The regular expression of the options, or an error message (an invalid pattern; `shown` is the same for the interface, in its language); null for an empty query. */
export function compile(opts: FindOptions): RegExp | PatternError | null {
  if (opts.query === "") return null;
  let source = opts.regex || opts.grep ? opts.query : escape(opts.query);
  let ignoreCase = !opts.matchCase;
  if (opts.grep) {
    try {
      const g = translateGrep(opts.query);
      source = g.source;
      if (g.ignoreCase !== undefined) ignoreCase = g.ignoreCase;
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Invalid pattern", shown: shownError(e) };
    }
  }
  if (opts.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, "gu" + (opts.grep ? "m" : "") + (ignoreCase ? "i" : ""));
  } catch (e) {
    // The engine's own sentence is English and quotes the pattern as rewritten above: the interface has its own.
    return { error: e instanceof Error ? e.message : "Invalid pattern", shown: currentT().t("This pattern is not valid: check its brackets, parentheses and repeats.") };
  }
}

function pageIdOf(scene: SceneState, n: NodeLite, ids: ReadonlySet<string>): string | null {
  let cur: NodeLite | undefined = n;
  for (let i = 0; cur && i < 1000; i++) {
    if (ids.has(cur.parentId)) return cur.parentId;
    cur = scene.nodes.get(cur.parentId);
  }
  return null;
}

/** The matches in the document, the first `max` in reading order (pages in order, then top to bottom, then left to right). */
export function findAll(scene: SceneState, opts: FindOptions, max = MAX_MATCHES): Match[] | PatternError {
  const re = compile(opts);
  if (re === null) return [];
  if ("error" in re) return re;
  const pageIds = new Set(scene.pages.map((p) => p.id));
  const pageIndex = new Map(scene.pages.map((p, i) => [p.id, i] as const));
  const followers = new Set<string>();
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text") continue;
    const t = nextOf(scene, n);
    if (t) followers.add(t.id);
  }
  const nodes: { n: NodeLite; pageId: string; y: number; x: number }[] = [];
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text" || !n.text || n.text.content === "" || followers.has(n.id)) continue;
    const pageId = pageIdOf(scene, n, pageIds);
    if (!pageId) continue;
    const w = worldTransformOf(scene, n.parentId);
    nodes.push({ n, pageId, y: n.y + w.f, x: n.x + w.e });
  }
  nodes.sort((a, b) => (pageIndex.get(a.pageId)! - pageIndex.get(b.pageId)!) || a.y - b.y || a.x - b.x || (a.n.id < b.n.id ? -1 : 1));
  const out: Match[] = [];
  for (const { n, pageId: headPage } of nodes) {
    const content = n.text!.content;
    re.lastIndex = 0;
    // A threaded story is one text over many frames and pages: each match is told by the frame it is SHOWN in
    // (every match of a novel used to be listed, and jumped to, as "Page 1"). Worked out at the first match.
    let frames: { end: number; id: string; pageId: string }[] | null = null;
    let fi = 0;
    for (let m = re.exec(content); m; m = re.exec(content)) {
      if (m[0] === "") { re.lastIndex++; continue; }
      const from = Math.max(0, m.index - 20), to = Math.min(content.length, m.index + m[0].length + 20);
      let pageId = headPage, frameId: string | undefined;
      if (n.meta?.[META_NEXT] !== undefined) {
        frames ??= frameEndsOf(scene, resolveScene(scene), n.id, content).map((f) => ({ end: f.end, id: f.id.split("#c")[0]! })) // a column is drawn as "<frame>#c2": the document has the frame
          .map((f) => ({ ...f, pageId: pageIdOf(scene, scene.nodes.get(f.id) ?? n, pageIds) ?? headPage }));
        while (fi < frames.length - 1 && frames[fi]!.end <= m.index) fi++;
        if (frames[fi]) { frameId = frames[fi]!.id; pageId = frames[fi]!.pageId; }
      }
      out.push({ nodeId: n.id, ...(frameId ? { frameId } : {}), pageId, start: m.index, end: m.index + m[0].length, text: m[0], context: content.slice(from, to).replace(/\s+/g, " "),
        before: (from > 0 ? "…" : "") + content.slice(from, m.index).replace(/\s+/g, " "), after: content.slice(m.index + m[0].length, to).replace(/\s+/g, " ") + (to < content.length ? "…" : ""), ...(opts.grep || opts.regex ? { groups: m.slice(1), ...(m.groups ? { named: { ...m.groups } } : {}) } : {}) });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** What a match becomes: `replacement` as is, or -- for a regular expression -- with $1, $& ... expanded. */
export function replacementFor(m: Match, opts: FindOptions, replacement: string): string {
  if (opts.grep) {
    try {
      return expandReplacement(translateReplacement(replacement), m.text, m.groups ?? []);
    } catch {
      return replacement;
    }
  }
  if (!opts.regex) return replacement;
  // From the groups of the match itself. Matching its text again, on its own, failed for a pattern that looks at what
  // is around it ("(?<=pag\. )\d+"): the text stayed as it was and was counted as changed.
  const groups = m.groups ?? [];
  // A break or a tab can be asked for as in the pattern: neither can be typed in the field.
  return replacement.replace(/\\([nt\\])|\$(?:([$&])|(\d{1,2})|<([^>]*)>)/g, (whole, esc: string | undefined, sign: string | undefined, digits: string | undefined, name: string | undefined) => {
    if (esc) return esc === "n" ? "\n" : esc === "t" ? "\t" : "\\";
    if (sign) return sign === "$" ? "$" : m.text;
    if (name !== undefined) return m.named ? m.named[name] ?? "" : whole;
    // "$12" is group 12, or group 1 followed by a 2 when there are fewer.
    for (let k = digits!.length; k > 0; k--) {
      const n = Number(digits!.slice(0, k));
      if (n >= 1 && n <= groups.length) return (groups[n - 1] ?? "") + digits!.slice(k);
    }
    return whole;
  });
}

/**
 * `text` with the matches changed, its formatting kept on its characters. `whole`: always the plain way, one match
 * at a time over the whole text (what the quick way must equal; for tests).
 */
export function changeText(scene: SceneState, text: TextLite, list: readonly Match[], opts: FindOptions, replacement: string, whole = false): TextLite {
  const sorted = [...list].sort((a, b) => b.start - a.start);
  const changes = sorted.map((m) => ({ m, to: replacementFor(m, opts, replacement) }));
  const oneByOne = (t: TextLite, cs: readonly { m: Match; to: string }[], shift = 0): TextLite => {
    let cur = t;
    // From the end backwards, so the offsets of the earlier matches stay valid.
    for (const { m, to } of cs) {
      const next = cur.content.slice(0, m.start - shift) + to + cur.content.slice(m.end - shift);
      cur = { content: next, style: cur.style, ...reconcileRich(scene, cur, next) };
    }
    return cur;
  };
  const breaks = /[\r\n]/;
  if (whole || changes.length < 8 || !text.content.includes("\n") || text.content.includes("\r") || changes.some((c) => c.to.includes("\r"))) return oneByOne(text, changes);
  if (changes.some((c) => breaks.test(c.to) || breaks.test(text.content.slice(c.m.start, c.m.end)))) return changeNearby(text, changes, oneByOne);
  // PARAGRAPH BY PARAGRAPH. Each change of the plain way walks the whole text: "Change all" over a novel (3,000
  // matches in half a million characters) froze the editor for 14 seconds. A change that neither removes nor adds
  // a line break stays inside its paragraph, so each paragraph (with the break that ends it) is changed on its
  // own, with the runs that cross it, and the pieces are put back together.
  const content = text.content;
  const runs = text.runs ?? [];
  const out: string[] = [];
  const outRuns: TextRunLite[] = [];
  let ci = changes.length - 1; // `changes` is sorted from the end: read backwards, it runs forwards
  let ri = 0, grown = 0;
  for (let from = 0; from < content.length || from === 0; ) {
    const nl = content.indexOf("\n", from);
    const to = nl < 0 ? content.length : nl + 1;
    const mine: { m: Match; to: string }[] = [];
    while (ci >= 0 && changes[ci]!.m.start < to) mine.unshift(changes[ci--]!);
    while (ri < runs.length && runs[ri]!.end <= from) ri++;
    const local: TextRunLite[] = [];
    for (let k = ri; k < runs.length && runs[k]!.start < to; k++) local.push({ start: Math.max(runs[k]!.start, from) - from, end: Math.min(runs[k]!.end, to) - from, styleId: runs[k]!.styleId });
    let piece: TextLite = { content: content.slice(from, to), style: text.style, ...(local.length > 0 ? { runs: local } : {}) };
    if (mine.length > 0) piece = oneByOne(piece, mine, from);
    for (const r of piece.runs ?? []) {
      const start = r.start + from + grown, end = r.end + from + grown;
      const last = outRuns[outRuns.length - 1];
      if (last && last.styleId === r.styleId && last.end === start) last.end = end;
      else outRuns.push({ start, end, styleId: r.styleId });
    }
    out.push(piece.content);
    grown += piece.content.length - (to - from);
    if (to >= content.length) break;
    from = to;
  }
  return { content: out.join(""), style: text.style, ...(text.paragraphStyles ? { paragraphStyles: text.paragraphStyles } : {}), ...(outRuns.length > 0 ? { runs: outRuns } : {}) };
}

/** A paragraph on its own: its text with the break that ends it, its style, and its runs counted from its start. */
interface Paragraph { text: string; style: string; runs: TextRunLite[] }

/**
 * Changes that remove or add line breaks (`changes` from the last to the first): each is made on the paragraphs it
 * touches and one on either side, whatever the length of the text. Taking the empty lines out of a pasted manuscript
 * of 4,000 paragraphs walked all of it 4,000 times: 12 seconds.
 */
function changeNearby(text: TextLite, changes: readonly { m: Match; to: string }[], change: (t: TextLite, cs: readonly { m: Match; to: string }[], shift: number) => TextLite): TextLite {
  const texts = text.content.split("\n");
  const starts: number[] = [];
  let at = 0, ri = 0;
  const runs = text.runs ?? [];
  // `before` holds the paragraphs not reached yet, in order; `after` those done, the nearest last.
  const before: Paragraph[] = texts.map((line, i) => {
    const own = i < texts.length - 1 ? `${line}\n` : line;
    const start = at, end = at + own.length;
    starts.push(start);
    at = end;
    while (ri < runs.length && runs[ri]!.end <= start) ri++;
    const mine: TextRunLite[] = [];
    for (let k = ri; k < runs.length && runs[k]!.start < end; k++) mine.push({ start: Math.max(runs[k]!.start, start) - start, end: Math.min(runs[k]!.end, end) - start, styleId: runs[k]!.styleId });
    return { text: own, style: text.paragraphStyles?.[i] ?? "", runs: mine };
  });
  const after: Paragraph[] = [];

  for (const c of changes) {
    // The paragraph before the one the change starts in is needed too: a run that comes from there goes on.
    while (before.length > 0 && starts[before.length - 1]! > c.m.start) after.push(before.pop()!);
    for (let k = 0; k < 2 && before.length > 0; k++) after.push(before.pop()!);
    const from = starts[before.length]!;
    const near: Paragraph[] = [];
    let size = 0;
    while (after.length > 0 && size <= c.m.end - from) { const p = after.pop()!; near.push(p); size += p.text.length; }
    if (after.length > 0) near.push(after.pop()!);

    const more = after.length > 0; // then the last break is followed by a paragraph that is not here
    const styles = near.map((p) => p.style);
    if (more) styles.push(after[after.length - 1]!.style);
    let shift = 0;
    const local = near.flatMap((p) => { const s = shift; shift += p.text.length; return p.runs.map((r) => ({ ...r, start: r.start + s, end: r.end + s })); });
    const made = change({ content: near.map((p) => p.text).join(""), style: text.style, paragraphStyles: styles, runs: local }, [c], from);

    const lines = made.content.split("\n");
    const count = more ? lines.length - 1 : lines.length;
    let pos = 0;
    const next: Paragraph[] = [];
    for (let i = 0; i < count; i++) {
      const own = i < lines.length - 1 ? `${lines[i]}\n` : lines[i]!;
      const start = pos, end = pos + own.length;
      pos = end;
      next.push({ text: own, style: made.paragraphStyles?.[i] ?? "", runs: (made.runs ?? []).filter((r) => r.end > start && r.start < end).map((r) => ({ start: Math.max(r.start, start) - start, end: Math.min(r.end, end) - start, styleId: r.styleId })) });
    }
    while (next.length > 0) after.push(next.pop()!);
  }

  const all = [...before, ...after.reverse()];
  const outRuns: TextRunLite[] = [];
  let pos = 0;
  for (const p of all) {
    for (const r of p.runs) {
      const last = outRuns[outRuns.length - 1];
      if (last && last.styleId === r.styleId && last.end === r.start + pos) last.end = r.end + pos;
      else outRuns.push({ start: r.start + pos, end: r.end + pos, styleId: r.styleId });
    }
    pos += p.text.length;
  }
  return {
    content: all.map((p) => p.text).join(""), style: text.style,
    ...(all.some((p) => p.style !== "") ? { paragraphStyles: all.map((p) => p.style) } : {}),
    ...(outRuns.length > 0 ? { runs: outRuns } : {}),
  };
}

/** SetText ops that replace `matches` (all in the current document) with `replacement`; formatting stays attached. */
export function replaceOps(scene: SceneState, matches: readonly Match[], opts: FindOptions, replacement: string): Op[] {
  const byNode = new Map<string, Match[]>();
  for (const m of matches) {
    const list = byNode.get(m.nodeId);
    if (list) list.push(m); else byNode.set(m.nodeId, [m]);
  }
  const ops: Op[] = [];
  for (const [id, list] of byNode) {
    const node = scene.nodes.get(id);
    if (!node || node.kind !== "text" || !node.text) continue;
    const cur = changeText(scene, node.text, list, opts, replacement);
    ops.push(makeSetTextOp(id, cur.content, undefined, { paragraphStyles: cur.paragraphStyles ?? [], runs: cur.runs ?? [] }));
  }
  return ops;
}
