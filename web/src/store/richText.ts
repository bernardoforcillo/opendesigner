import { worldTransformOf } from "@/canvas/transform";
import { anchoredSize } from "@/store/groups";
import { formatPageNumber } from "@/store/pageNumbers";
import type { NestedStyleLite, NodeLite, ParagraphRuleLite, ResolvedParagraph, ResolvedRun, RichText, SceneState, TabStopLite, TextLite, TextRunLite, TextStyleDefLite, TextStyleLite } from "@/store/types";

// RICH TEXT -- paragraph styles per paragraph and character styles over ranges. The TypeScript twin
// of internal/core/richtext.go (Go is the authority) plus what only the editor needs: resolving the
// style ids into drawable values, and keeping formatting attached to the right characters while the
// text is edited. See docs/rich-text.md.

/** How many paragraphs `content` has: pieces between newlines ("\r\n" and "\r" count as one). */
export function paragraphCount(content: string): number {
  return content.replace(/\r\n?/g, "\n").split("\n").length;
}

/** Parity with core.validateRich. Lengths are UTF-16 code units: exactly `string.length`. */
export function isValidRich(state: SceneState, content: string, paras: readonly string[], runs: readonly TextRunLite[]): boolean {
  if (paras.length > paragraphCount(content)) return false;
  for (const id of paras) {
    if (id === "") continue;
    const d = state.textStyles[id];
    if (!d || d.kind === "character") return false;
  }
  let prev = 0;
  for (const r of runs) {
    if (r.start < prev || r.start >= r.end || r.end > content.length) return false;
    const d = state.textStyles[r.styleId];
    if (!d || d.kind !== "character") return false;
    prev = r.end;
  }
  return true;
}

/** The formatting fields as stored: absent (not empty) when there is none. */
export function richFields(paras: readonly string[], runs: readonly TextRunLite[]): Pick<TextLite, "paragraphStyles" | "runs"> {
  return {
    ...(paras.some((p) => p !== "") ? { paragraphStyles: [...paras] } : {}),
    ...(runs.length > 0 ? { runs: runs.map((r) => ({ start: r.start, end: r.end, styleId: r.styleId })) } : {}),
  };
}

/** `t` with the formatting it has adjusted to its (new) content. Parity with core.clampRich. */
export function clampRich(t: TextLite): TextLite {
  let runs = t.runs;
  if (runs && runs.length > 0) {
    const size = t.content.length;
    const kept: TextRunLite[] = [];
    for (const r of runs) {
      if (r.start >= size) break;
      kept.push(r.end > size ? { ...r, end: size } : r);
    }
    runs = kept;
  }
  const n = paragraphCount(t.content);
  const paras = t.paragraphStyles && t.paragraphStyles.length > n ? t.paragraphStyles.slice(0, n) : t.paragraphStyles;
  return { content: t.content, style: t.style, ...richFields(paras ?? [], runs ?? []) };
}

// --- resolution ---------------------------------------------------------------------------------

const EMPTY: TextStyleLite = { fontFamily: "", fontSize: 0, fontWeight: "", lineHeight: 0, align: "left" };

/** `over`'s set fields on top of `base`: "" / 0 / left / false mean "not set". */
export function overlay(base: TextStyleLite, over: TextStyleLite): TextStyleLite {
  const out: TextStyleLite = {
    fontFamily: over.fontFamily !== "" ? over.fontFamily : base.fontFamily,
    fontSize: over.fontSize > 0 ? over.fontSize : base.fontSize,
    fontWeight: over.fontWeight !== "" ? over.fontWeight : base.fontWeight,
    lineHeight: over.lineHeight > 0 ? over.lineHeight : base.lineHeight,
    align: over.align !== "left" ? over.align : base.align,
  };
  if (over.letterSpacing || base.letterSpacing) out.letterSpacing = over.letterSpacing || base.letterSpacing;
  if (over.italic || base.italic) out.italic = true;
  if (over.underline || base.underline) out.underline = true;
  if (over.strikethrough || base.strikethrough) out.strikethrough = true;
  // The type extras (case, script, list, indent, features, vertical alignment, inset, scale): "unset" inherits.
  const extra = {
    textCase: over.textCase ?? base.textCase, textScript: over.textScript ?? base.textScript, listKind: over.listKind ?? base.listKind,
    indent: over.indent || base.indent, fontFeatures: over.fontFeatures || base.fontFeatures,
    verticalAlign: over.verticalAlign ?? base.verticalAlign, inset: over.inset || base.inset, textScale: over.textScale || base.textScale,
    direction: over.direction ?? base.direction, writingMode: over.writingMode ?? base.writingMode,
  };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") (out as unknown as Record<string, unknown>)[k] = v;
  if (over.smallCaps || base.smallCaps) out.smallCaps = true;
  const script = over.script ?? base.script;
  if (script) out.script = script;
  const scale = over.horizontalScale || base.horizontalScale;
  if (scale) out.horizontalScale = scale;
  if (over.noKerning || base.noKerning) out.noKerning = true;
  const color = over.color ?? base.color;
  if (color) out.color = color;
  if (over.fontVariations || base.fontVariations) out.fontVariations = over.fontVariations || base.fontVariations;
  return out;
}

export interface FlatStyle {
  style: TextStyleLite;
  spaceBefore: number; spaceAfter: number; indentFirst: number; indentLeft: number;
  alignToGrid: boolean;
  hyphenate: boolean;
  listKind?: "bullet" | "number"; listMarker: string; listNumberStyle: string; listIndent: number;
  tabStops: TabStopLite[];
  dropCapLines: number; dropCapChars: number;
  nestedStyles: NestedStyleLite[];
  outlineLevel: number;
  keepWithNext: boolean; keepLinesTogether: boolean; keepFirstLines: number; keepLastLines: number;
  ruleAbove?: ParagraphRuleLite; ruleBelow?: ParagraphRuleLite;
  shading?: Rgba; shadingOffset: number; borderColor?: Rgba; borderWeight: number;
  opticalMargin: boolean;
}
type Rgba = { r: number; g: number; b: number; a: number };

const featuresOf = (d: TextStyleDefLite) => ({
  hyphenate: d.hyphenate === true, listKind: d.listKind, listMarker: d.listMarker ?? "", listNumberStyle: d.listNumberStyle ?? "", listIndent: d.listIndent ?? 0,
  tabStops: d.tabStops ?? [], dropCapLines: d.dropCapLines ?? 0, dropCapChars: d.dropCapChars ?? 0, nestedStyles: d.nestedStyles ?? [], outlineLevel: d.outlineLevel ?? 0,
  keepWithNext: d.keepWithNext === true, keepLinesTogether: d.keepLinesTogether === true, keepFirstLines: d.keepFirstLines ?? 0, keepLastLines: d.keepLastLines ?? 0,
  ruleAbove: d.ruleAbove, ruleBelow: d.ruleBelow, shading: d.shading, shadingOffset: d.shadingOffset ?? 0, borderColor: d.borderColor, borderWeight: d.borderWeight ?? 0,
  opticalMargin: d.opticalMargin === true,
});

/** A style with its `basedOn` chain folded in (root first), or null when it does not exist. A loop stops at the loop. */
export function flattenStyle(textStyles: Readonly<Record<string, TextStyleDefLite>>, id: string): FlatStyle | null {
  const chain: TextStyleDefLite[] = [];
  const seen = new Set<string>();
  for (let cur: TextStyleDefLite | undefined = textStyles[id]; cur && !seen.has(cur.id); cur = cur.basedOn ? textStyles[cur.basedOn] : undefined) {
    chain.unshift(cur);
    seen.add(cur.id);
  }
  if (chain.length === 0) return null;
  // A style without a base is returned as it is, so the node-wide path keeps its exact values.
  if (chain.length === 1) {
    const d = chain[0];
    return { style: d.style, spaceBefore: d.spaceBefore ?? 0, spaceAfter: d.spaceAfter ?? 0, indentFirst: d.indentFirst ?? 0, indentLeft: d.indentLeft ?? 0, alignToGrid: d.alignToGrid === true, ...featuresOf(d) };
  }
  const out: FlatStyle = { style: EMPTY, spaceBefore: 0, spaceAfter: 0, indentFirst: 0, indentLeft: 0, alignToGrid: false, ...featuresOf({ id: "", name: "", style: EMPTY }) };
  for (const d of chain) {
    out.style = overlay(out.style, d.style);
    out.spaceBefore = d.spaceBefore || out.spaceBefore;
    out.spaceAfter = d.spaceAfter || out.spaceAfter;
    out.indentFirst = d.indentFirst || out.indentFirst;
    out.indentLeft = d.indentLeft || out.indentLeft;
    out.alignToGrid = d.alignToGrid === true || out.alignToGrid;
    // The features: what a style sets wins over its base.
    const f = featuresOf(d);
    out.hyphenate = f.hyphenate || out.hyphenate;
    out.listKind = f.listKind ?? out.listKind;
    out.listMarker = f.listMarker || out.listMarker;
    out.listNumberStyle = f.listNumberStyle || out.listNumberStyle;
    out.listIndent = f.listIndent || out.listIndent;
    if (f.tabStops.length > 0) out.tabStops = f.tabStops;
    out.dropCapLines = f.dropCapLines || out.dropCapLines;
    out.dropCapChars = f.dropCapChars || out.dropCapChars;
    if (f.nestedStyles.length > 0) out.nestedStyles = f.nestedStyles;
    out.outlineLevel = f.outlineLevel || out.outlineLevel;
    out.keepWithNext = f.keepWithNext || out.keepWithNext;
    out.keepLinesTogether = f.keepLinesTogether || out.keepLinesTogether;
    out.keepFirstLines = f.keepFirstLines || out.keepFirstLines;
    out.keepLastLines = f.keepLastLines || out.keepLastLines;
    out.ruleAbove = f.ruleAbove ?? out.ruleAbove;
    out.ruleBelow = f.ruleBelow ?? out.ruleBelow;
    out.shading = f.shading ?? out.shading;
    out.shadingOffset = f.shadingOffset || out.shadingOffset;
    out.borderColor = f.borderColor ?? out.borderColor;
    out.borderWeight = f.borderWeight || out.borderWeight;
    out.opticalMargin = f.opticalMargin || out.opticalMargin;
  }
  return out;
}

/**
 * The paragraph style a paragraph of `n` is in: the one given to the paragraph, else the text style given to the whole
 * text ("" when neither exists). A heading style chosen for a whole text makes headings just as well.
 */
export function paragraphStyleIdOf(textStyles: Readonly<Record<string, TextStyleDefLite>>, n: Pick<NodeLite, "textStyleId">, own: string | undefined): string {
  for (const id of [own, n.textStyleId]) if (id && textStyles[id] && textStyles[id].kind !== "character") return id;
  return "";
}

/** The heading level (1..9) of a paragraph of `n` whose own paragraph style is `own`; 0 for body text. */
export function outlineLevelOf(textStyles: Readonly<Record<string, TextStyleDefLite>>, n: Pick<NodeLite, "textStyleId">, own: string | undefined): number {
  const id = paragraphStyleIdOf(textStyles, n, own);
  return id ? flattenStyle(textStyles, id)?.outlineLevel ?? 0 : 0;
}

/** Distance from a list marker to its text when the style does not say. */
export const DEFAULT_LIST_INDENT = 18;

/**
 * The runs the nested styles of the paragraphs produce: each nested style covers the paragraph from where
 * the previous one stopped up to its `count`-th `delimiter` (the delimiter included when `inclusive`; the
 * rest of the paragraph when there are fewer). What an explicit run covers stays the explicit run's.
 */
function nestedRuns(state: SceneState, content: string, flats: readonly (FlatStyle | null)[], explicit: readonly ResolvedRun[]): ResolvedRun[] {
  if (!flats.some((f) => f && f.nestedStyles.length > 0)) return [];
  const out: ResolvedRun[] = [];
  const re = /\r\n|\r|\n/g;
  let start = 0, index = 0;
  const paragraphs: [number, number][] = [];
  for (let m = re.exec(content); m; m = re.exec(content)) { paragraphs.push([start, m.index]); start = m.index + m[0].length; }
  paragraphs.push([start, content.length]);
  for (const [from, to] of paragraphs) {
    const flat = flats[index++];
    if (!flat) continue;
    let cursor = from;
    for (const n of flat.nestedStyles) {
      const def = state.textStyles[n.styleId];
      const style = def && def.kind === "character" ? flattenStyle(state.textStyles, def.id)?.style : undefined;
      if (!style || cursor >= to) continue;
      let at = cursor - n.delimiter.length, found = -1;
      for (let k = 0; k < n.count; k++) {
        at = content.indexOf(n.delimiter, at + n.delimiter.length);
        if (at < 0 || at >= to) { found = -1; break; }
        found = at;
      }
      const end = found < 0 ? to : found + (n.inclusive ? n.delimiter.length : 0);
      // Minus what explicit runs cover.
      let pieces: [number, number][] = [[cursor, end]];
      for (const r of explicit) pieces = pieces.flatMap(([a, b]) => (r.end <= a || r.start >= b ? [[a, b] as [number, number]] : [[a, Math.min(b, r.start)], [Math.max(a, r.end), b]].filter(([x, y]) => y > x) as [number, number][]));
      for (const [a, b] of pieces) out.push({ start: a, end: b, style });
      cursor = found < 0 ? to : found + n.delimiter.length;
    }
  }
  return out;
}

/**
 * The drawable form of a text's formatting, or null when it has none that resolves (no paragraph style
 * that exists, no run whose style exists): the text is then laid out as plain text, exactly as before.
 */
export function resolveRich(state: SceneState, t: TextLite, base: TextStyleLite, boxY = 0, exclusions: readonly { x: number; y: number; width: number; height: number }[] = []): RichText | null {
  const ids = t.paragraphStyles ?? [];
  const count = paragraphCount(t.content);
  const paragraphs: ResolvedParagraph[] = [];
  const flats: (FlatStyle | null)[] = [];
  // A long text has a few styles and thousands of paragraphs: each style is flattened, and laid over the base,
  // once per call (it was once per paragraph, at every keystroke in a book).
  const flatOf = new Map<string, FlatStyle | null>();
  const overOf = new Map<string, TextStyleLite>();
  let any = false;
  // List numbers count consecutive paragraphs of the same numbered style.
  let counter = 0, counting = "";
  for (let i = 0; i < count; i++) {
    const def = ids[i] ? state.textStyles[ids[i]] : undefined;
    let flat: FlatStyle | null = null;
    if (def && def.kind !== "character") {
      const hit = flatOf.get(def.id);
      if (hit !== undefined) flat = hit;
      else flatOf.set(def.id, (flat = flattenStyle(state.textStyles, def.id)));
    }
    flats.push(flat);
    if (flat) {
      any = true;
      let marker: string | undefined;
      if (flat.listKind === "bullet") marker = flat.listMarker || "•";
      else if (flat.listKind === "number") {
        counter = counting === ids[i] ? counter + 1 : 1;
        counting = ids[i];
        marker = (flat.listMarker || "#.").replace("#", formatPageNumber(counter, flat.listNumberStyle as "i" | "I" | "a" | "A" | undefined));
      }
      if (flat.listKind !== "number") counting = "";
      paragraphs.push({
        style: overOf.get(ids[i]) ?? (overOf.set(ids[i], overlay(base, flat.style)), overOf.get(ids[i])!), spaceBefore: flat.spaceBefore, spaceAfter: flat.spaceAfter, indentFirst: flat.indentFirst, indentLeft: flat.indentLeft,
        ...(flat.alignToGrid ? { alignToGrid: true } : {}),
        ...(flat.hyphenate ? { hyphenate: true } : {}),
        ...(marker !== undefined ? { marker, listIndent: flat.listIndent || DEFAULT_LIST_INDENT } : {}),
        ...(flat.tabStops.length > 0 ? { tabs: flat.tabStops } : {}),
        ...(flat.dropCapLines >= 2 ? { dropLines: flat.dropCapLines, dropChars: flat.dropCapChars || 1 } : {}),
        ...(flat.keepWithNext ? { keepWithNext: true } : {}),
        ...(flat.keepLinesTogether ? { keepLinesTogether: true } : {}),
        ...(flat.keepFirstLines ? { keepFirstLines: flat.keepFirstLines } : {}),
        ...(flat.keepLastLines ? { keepLastLines: flat.keepLastLines } : {}),
        ...(flat.ruleAbove && flat.ruleAbove.weight > 0 ? { ruleAbove: flat.ruleAbove } : {}),
        ...(flat.ruleBelow && flat.ruleBelow.weight > 0 ? { ruleBelow: flat.ruleBelow } : {}),
        ...(flat.shading && flat.shading.a > 0 ? { shading: flat.shading } : {}),
        ...(flat.shadingOffset ? { shadingOffset: flat.shadingOffset } : {}),
        ...(flat.borderColor && flat.borderWeight > 0 ? { borderColor: flat.borderColor, borderWeight: flat.borderWeight } : {}),
        ...(flat.opticalMargin ? { opticalMargin: true } : {}),
      });
    } else {
      counting = "";
      paragraphs.push({ style: base, spaceBefore: 0, spaceAfter: 0, indentFirst: 0, indentLeft: 0 });
    }
  }
  const runs: ResolvedRun[] = [];
  for (const r of t.runs ?? []) {
    const def = state.textStyles[r.styleId];
    const flat = def && def.kind === "character" ? flattenStyle(state.textStyles, def.id) : null;
    if (flat) runs.push({ start: r.start, end: r.end, style: flat.style });
  }
  const nested = nestedRuns(state, t.content, flats, runs);
  if (nested.length > 0) { runs.push(...nested); runs.sort((a, b) => a.start - b.start); }
  // Small capitals and super/subscript on the node's own style also need the formatted layout.
  // Objects anchored in the text take a box in their line: their size comes from the nodes.
  const inlines = (t.inlineObjects ?? []).flatMap((o) => {
    const n = state.nodes.get(o.id);
    return n ? [{ at: o.at, id: o.id, ...anchoredSize(state, n) }] : [];
  });
  if (!any && runs.length === 0 && !base.smallCaps && !base.script && exclusions.length === 0 && inlines.length === 0) return null;
  // The baseline grid matters only to paragraphs that ask for it, and only when the document has one.
  const inc = state.settings?.baselineIncrement ?? 0;
  const grid = inc > 0 && paragraphs.some((p) => p.alignToGrid) ? { increment: inc, start: state.settings?.baselineStart ?? 0, boxY: boxY + (base.inset ?? 0) } : undefined;
  return { paragraphs, runs, ...(grid ? { grid } : {}), ...(exclusions.length > 0 ? { exclusions: exclusions.map((e) => ({ ...e })) } : {}), ...(inlines.length > 0 ? { inlines } : {}) };
}

/** Does the text carry any formatting at all (resolvable or not)? Decides whether the resolve pass looks at it. */
export function hasRich(n: NodeLite): boolean {
  const t = n.text;
  return !!t && ((t.paragraphStyles?.length ?? 0) > 0 || (t.runs?.length ?? 0) > 0 || (t.inlineObjects?.length ?? 0) > 0 || t.style.smallCaps === true || !!t.style.script);
}

/** `n` with its formatting resolved into `text.rich` (a derived field). */
export function resolveRichNode(state: SceneState, n: NodeLite): NodeLite {
  if (n.kind !== "text" || !n.text || !hasRich(n)) return n;
  // The text box's top in the world: the grid is the page's, not the box's.
  const boxY = n.y + worldTransformOf(state, n.parentId).f;
  const rich = resolveRich(state, n.text, n.text.style, boxY);
  return rich ? { ...n, text: { ...n.text, rich } } : n;
}

/** Whether the paragraph that goes on at `at` has nothing more in it. */
const atOldEnd = (text: string, at: number): boolean => at >= text.length || text[at] === "\n";

// --- editing --------------------------------------------------------------------------------------

/**
 * The formatting a text should have after its content changed from `prev.content` to `next`, found by
 * comparing the two (the common start and end are kept, what is between is the edit):
 *  - runs move with their characters; text typed at the end of a run joins it; a run the edit swallows
 *    disappears;
 *  - paragraph styles follow their paragraphs; a paragraph split at its end by Enter gets the style's
 *    "next style" (or the same style), a paragraph split in the middle keeps the style on both halves,
 *    and merged paragraphs keep the first one's style, unless nothing is left of it.
 */
export function reconcileRich(
  state: SceneState,
  prev: TextLite,
  next: string,
): Pick<TextLite, "paragraphStyles" | "runs"> {
  const old = prev.content;
  let p = 0;
  const max = Math.min(old.length, next.length);
  while (p < max && old[p] === next[p]) p++;
  let q = 0;
  while (q < max - p && old[old.length - 1 - q] === next[next.length - 1 - q]) q++;
  const removedEnd = old.length - q; // end of the removed zone in `old`
  const inserted = next.length - p - q;
  const delta = next.length - old.length;

  // Runs.
  const pure = removedEnd === p; // a pure insertion removes nothing
  // A line break typed at the end of a run does not join it (the new paragraph starts unstyled).
  const extendable = !/^[\r\n]+$/.test(next.slice(p, p + inserted));
  const move = (pos: number, isEnd: boolean): number => {
    if (pos < p) return pos;
    if (pos === p) {
      // Typing at the end of a run extends it; typing at its start does not; text typed over a
      // replaced zone that begins here is not part of the run on its left.
      if (isEnd) return pure && extendable ? p + inserted : p;
      return pure ? p + inserted : p;
    }
    if (pos >= removedEnd) return pos + delta;
    return p + inserted; // inside what was replaced
  };
  const runs: TextRunLite[] = [];
  for (const r of prev.runs ?? []) {
    const s = move(r.start, false), e = move(r.end, true);
    if (e <= s) continue;
    const last = runs[runs.length - 1];
    if (last && last.styleId === r.styleId && last.end === s) last.end = e;
    else runs.push({ start: s, end: e, styleId: r.styleId });
  }

  // Paragraph styles.
  const norm = (s: string) => s.replace(/\r\n?/g, "\n");
  const oldN = norm(old);
  const paras = prev.paragraphStyles ?? [];
  let styles: string[] = paras.length === 0 ? [] : [...paras];
  if (styles.length > 0 && old !== next) {
    const nOld = paragraphCount(old);
    while (styles.length < nOld) styles.push("");
    const pn = Math.min(p, oldN.length); // offsets agree unless \r\n is in play; clamp is enough then
    const before = oldN.slice(0, pn);
    const idx = before.split("\n").length - 1;
    const removedZone = norm(old.slice(p, removedEnd));
    const insertedZone = norm(next.slice(p, p + inserted));
    const removedBreaks = removedZone.split("\n").length - 1;
    const insertedBreaks = insertedZone.split("\n").length - 1;
    const atEnd = pn >= oldN.length || oldN[pn] === "\n";
    const cur = styles[idx] ?? "";
    const nextStyle = (cur && state.textStyles[cur]?.nextStyleId) || cur;
    // Nothing is left of the first paragraph (an empty line taken out, or a whole line with its break): there is
    // nothing to merge into, and the paragraph that comes up in its place stays what it was. A heading used to turn
    // into plain text when the empty line above it was deleted.
    const nothingLeft = removedBreaks > 0 && insertedZone === "" && (pn === 0 || oldN[pn - 1] === "\n") && !atOldEnd(oldN, pn + removedZone.length);
    if (nothingLeft) styles[idx] = styles[idx + removedBreaks] ?? "";
    const fresh = Array.from({ length: insertedBreaks }, () => (atEnd && removedBreaks === 0 ? nextStyle : cur));
    styles = [...styles.slice(0, idx + 1), ...fresh, ...styles.slice(idx + 1 + removedBreaks)];
    const n = paragraphCount(next);
    if (styles.length > n) styles = styles.slice(0, n);
  }
  return richFields(styles, runs);
}

// --- applying styles ------------------------------------------------------------------------------

/** `runs` with the character style `styleId` (or none, when "") over [start, end): what it overlaps is replaced. */
export function applyRun(runs: readonly TextRunLite[], start: number, end: number, styleId: string): TextRunLite[] {
  if (end <= start) return runs.map((r) => ({ ...r }));
  const out: TextRunLite[] = [];
  for (const r of runs) {
    if (r.end <= start || r.start >= end) { out.push({ ...r }); continue; }
    if (r.start < start) out.push({ start: r.start, end: start, styleId: r.styleId });
    if (r.end > end) out.push({ start: end, end: r.end, styleId: r.styleId });
  }
  if (styleId !== "") out.push({ start, end, styleId });
  out.sort((a, b) => a.start - b.start);
  const merged: TextRunLite[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && last.styleId === r.styleId && last.end === r.start) last.end = r.end;
    else merged.push(r);
  }
  return merged;
}

/** The paragraph styles with `styleId` on paragraphs `from..to` (inclusive); the list is padded with "" as needed. */
export function applyParagraphRange(paras: readonly string[], count: number, from: number, to: number, styleId: string): string[] {
  const out = Array.from({ length: count }, (_, i) => paras[i] ?? "");
  for (let i = Math.max(0, from); i <= Math.min(count - 1, to); i++) out[i] = styleId;
  return out;
}

/** Which paragraphs does [start, end] touch in `content`? (A caret touches the one it is in.) */
export function paragraphsTouched(content: string, start: number, end: number): { from: number; to: number } {
  const norm = content.replace(/\r\n?/g, "\n");
  const idx = (pos: number) => norm.slice(0, Math.min(pos, norm.length)).split("\n").length - 1;
  const from = idx(start);
  // A selection that ends right after a newline does not touch the next paragraph.
  const last = end > start && norm[end - 1] === "\n" ? end - 1 : end;
  return { from, to: Math.max(from, idx(last)) };
}
