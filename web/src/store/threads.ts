import { withMeta } from "@/flow/meta";
import { WrapCache, fontString, insetOf, layoutRich, layoutText, lineHeightOf, fontSizeOf, trackedMeasure, trackedMeasureFor } from "@/renderer/text";
import { worldTransformOf } from "@/canvas/transform";
import { anchoredSize } from "@/store/groups";
import { paragraphCount, resolveRich } from "@/store/richText";
import { keepBreak } from "@/store/keeps";
import { StoryNotes, footNodes, pageOf } from "@/store/footnotes";
import { tokensOf, type Token } from "@/store/textTokens";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { makeSetPropsOp, makeSetTextOp } from "@/tools/ops";
import { recordDelta } from "@/store/sceneDelta";
import { wrapRectsOf } from "@/store/wrap";
import type { NodeLite, SceneState, TextLite, TextRunLite, TextStyleLite } from "@/store/types";

// THREADED TEXT FRAMES. Text frames can be chained: the text of the chain's FIRST frame (its "story")
// flows from one frame into the next as each one fills up, across pages if they are on different
// pages. The link is `meta["text.next"] = <id of the next frame>` on each frame but the last; nothing
// else is stored. Like live booleans and master pages the flowed text is DERIVED (resolveScene):
// each frame is drawn with the slice of the story that fits in it, in the first frame's style, and the
// last frame is flagged `overset` when text is left over. Editing any frame of a chain edits the
// story (the first frame's content); the later frames' own content is ignored while linked.
//
// Rules: a frame links to a text node other than itself that has no frame pointing at it, and a link
// never closes a cycle. A dangling link (the target was deleted) is ignored.

export const META_NEXT = "text.next";

const isText = (n: NodeLite | undefined): n is NodeLite => !!n && n.kind === "text" && !!n.text;

/** The frame `n` flows into, or null (no link, a dangling one, or a target that is not text). */
export function nextOf(scene: SceneState, n: NodeLite): NodeLite | null {
  const id = n.meta?.[META_NEXT];
  if (!id || id === n.id) return null;
  const t = scene.nodes.get(id);
  return isText(t) ? t : null;
}

/** Ids of frames that some other frame flows into. */
function linkedTargets(scene: SceneState): Set<string> {
  const out = new Set<string>();
  for (const n of scene.nodes.values()) {
    if (n.meta?.[META_NEXT] === undefined) continue;
    const t = nextOf(scene, n);
    if (t) out.add(t.id);
  }
  return out;
}

/** The chain starting at `head`, in order (cycle-safe). */
/**
 * Where, in a story's text, what each of its frames holds ENDS. `flowed` is the scene as it is drawn (resolveScene),
 * the only one in which the frames have their share of the text; `content` is the story (the first frame's text in
 * the document). The
 * last frame ends with the story. [] when the frames cannot be matched to the text. `reference`: what a reference in it
 * is drawn as (store/storyPages::frameEndsOf passes it): those characters are in the frames and not in the story.
 */
const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 160 || c === 0x2028 || c === 0x2029;
const MARKS = new Set([..."⁰¹²³⁴⁵⁶⁷⁸⁹\uFFFC"].map((c) => c.charCodeAt(0)));
const isDrawnMark = (c: string) => isMark(c.charCodeAt(0));
/** Compared by number, the letters of every language left out at once: this runs over a whole novel at each key. */
const isMark = (c: number) => (c === 0xb2 || c === 0xb3 || c === 0xb9 || c >= 0x2070) && MARKS.has(c);
export function storyFrameEnds(flowed: SceneState, headId: string, content: string, reference?: (tok: Token) => string): { id: string; end: number }[] {
  const head = flowed.nodes.get(headId);
  if (!head) return [];
  const chain = chainFrom(flowed, head);
  const out: { id: string; end: number }[] = [];
  let pos = 0;
  // A marker is drawn as a number, or not at all: neither side counts it.
  const tokens = tokensOf(content);
  let ti = 0, owed = 0;
  const skip = () => {
    while (owed === 0 && ti < tokens.length && tokens[ti]!.at <= pos) {
      const tok = tokens[ti++]!;
      if (tok.end > pos) pos = tok.end;
      if (tok.kind === "xref" && reference) for (const c of reference(tok)) if (!isSpace(c.charCodeAt(0)) && !isDrawnMark(c)) owed++;
    }
  };
  for (const f of chain) {
    // Counted in characters that are not white space: those are the story's, in order, whatever the flow did
    // to the spaces and line breaks between them.
    const piece = f.text?.content ?? "";
    let left = 0;
    for (let i = 0; i < piece.length; i++) { const c = piece.charCodeAt(i); if (!isSpace(c) && !isMark(c)) left++; }
    while (left > 0) {
      skip();
      if (owed > 0) { const n = Math.min(owed, left); owed -= n; left -= n; continue; }
      if (pos >= content.length) break;
      const c = content.charCodeAt(pos++);
      if (!isSpace(c) && !isMark(c)) left--;
    }
    // The number the frame ends with is its own.
    if (piece !== "" && isDrawnMark(piece.trimEnd().slice(-1))) skip();
    if (left > 0) return [];
    out.push({ id: f.id, end: pos });
  }
  if (out.length > 0) out[out.length - 1]!.end = content.length;
  return out;
}

export function chainFrom(scene: SceneState, head: NodeLite): NodeLite[] {
  const out: NodeLite[] = [];
  const seen = new Set<string>();
  for (let cur: NodeLite | null = head; cur && !seen.has(cur.id); cur = nextOf(scene, cur)) {
    out.push(cur);
    seen.add(cur.id);
  }
  return out;
}

/** The first frame of the chain `id` belongs to (`id` itself when it is not threaded). */
export function headOf(scene: SceneState | null, id: string): string {
  if (!scene) return id;
  const prev = new Map<string, string>();
  for (const n of scene.nodes.values()) {
    const t = n.meta?.[META_NEXT] !== undefined ? nextOf(scene, n) : null;
    if (t) prev.set(t.id, n.id);
  }
  let cur = id;
  for (let i = 0; i < 100000 && prev.has(cur) && prev.get(cur) !== id; i++) cur = prev.get(cur)!;
  return cur;
}

/** Is the frame part of a chain (it flows into another, or another flows into it)? */
export function isThreaded(scene: SceneState, id: string): boolean {
  const n = scene.nodes.get(id);
  if (!n) return false;
  if (nextOf(scene, n)) return true;
  return headOf(scene, id) !== id;
}

/** Every chain of two or more frames, each starting at its head. */
export function chainsOf(scene: SceneState): NodeLite[][] {
  const targets = linkedTargets(scene);
  const out: NodeLite[][] = [];
  for (const n of scene.nodes.values()) {
    if (n.meta?.[META_NEXT] === undefined || targets.has(n.id) || !nextOf(scene, n)) continue;
    out.push(chainFrom(scene, n));
  }
  return out;
}

// --- flow -----------------------------------------------------------------------------

type MeasureFor = (style: TextStyleLite) => (s: string) => number;

let injected: MeasureFor | null = null;
/** The measure the derived passes use (the injected one in tests, else the canvas). */
export const derivedMeasureFor = (): MeasureFor => injected ?? defaultMeasureFor;
/** Tests (and anything with a better measure) can replace how lines are measured; null restores the default. */
export function setThreadMeasure(m: MeasureFor | null): void { injected = m; }

let canvasCtx: CanvasRenderingContext2D | null | undefined;
/** Widths already measured, per canvas font string, and the font the canvas is set to (see defaultMeasureFor). */
const measured = new Map<string, Map<string, number>>();
const MAX_MEASURED = 50_000;
let canvasFont = "";
export function defaultMeasureFor(style: TextStyleLite): (s: string) => number {
  if (canvasCtx === undefined) {
    canvasCtx = null;
    // jsdom has no 2D context (and logs when asked): do not even try there.
    if (typeof document !== "undefined" && typeof CanvasRenderingContext2D !== "undefined") {
      try { canvasCtx = document.createElement("canvas").getContext("2d"); } catch { canvasCtx = null; }
    }
  }
  const ctx = canvasCtx;
  if (!ctx) return (s) => s.length * fontSizeOf(style) * 0.55;
  // A story is measured word by word, again at every change, and the same words in the same font come back
  // all the time: their widths are remembered (per font), and the canvas font is set only when it changes.
  const font = fontString(style);
  let widths = measured.get(font);
  if (!widths) measured.set(font, (widths = new Map()));
  const known = widths;
  return (s) => {
    const hit = known.get(s);
    if (hit !== undefined) return hit;
    if (canvasFont !== font) { ctx.font = font; canvasFont = font; }
    const w = ctx.measureText(s).width;
    if (known.size >= MAX_MEASURED) known.clear();
    known.set(s, w);
    return w;
  };
}

/**
 * Flows `story` through frames of the given sizes, all laid out with `style`. Returns the text each frame
 * shows and whether text is left over after the last one.
 */
export function flowStory(
  story: string,
  frames: readonly { width: number; height: number }[],
  style: TextStyleLite,
  measure: (s: string) => number,
  notes: StoryNotes | null = null,
): { slices: string[]; overset: boolean } {
  let rest = story.replace(/\r\n?/g, "\n");
  const lh = lineHeightOf(style);
  const slices: string[] = [];
  let gone = 0;
  for (const [fi, f] of frames.entries()) {
    if (rest === "" || !(f.width > 0)) { slices.push(""); continue; }
    const lay = layoutText(measure, rest, style, f.width);
    const cap = Math.max(0, Math.floor(f.height / lh + 1e-6));
    let fit = Math.min(cap, lay.lines.length);
    if (notes) {
      const ends: number[] = [];
      let at = 0;
      for (const line of lay.lines.slice(0, fit)) { ends.push(at + line.length); at += line.length; if (rest[at] === " " || rest[at] === "\n") at++; }
      fit = notes.fit(fi, fit, gone, (i) => gone + ends[i]!, (i) => (i + 1) * lh);
      notes.take(fi, gone, fit === lay.lines.length ? gone + rest.length : gone + (ends[fit - 1] ?? 0));
    }
    if (lay.lines.length <= fit) { slices.push(lay.lines.join("\n")); rest = ""; continue; }
    const take = lay.lines.slice(0, fit);
    // Where the taken lines end in the source: each line is a slice of it, and a soft break swallowed
    // one space (a hard break the newline) between lines.
    let cursor = 0;
    for (const line of take) {
      if (!rest.startsWith(line, cursor)) { cursor = rest.length; break; }
      cursor += line.length;
      if (rest[cursor] === " " || rest[cursor] === "\n") cursor++;
    }
    slices.push(take.join("\n"));
    rest = rest.slice(cursor);
    gone += cursor;
  }
  return { slices, overset: rest.trim() !== "" };
}

/**
 * The text of each frame of a chain whose story is FORMATTED (paragraph styles, character styles, a
 * baseline grid): every frame is laid out with its own width and the paragraph settings, as many lines as
 * its height holds go in, and the rest of the story -- text, and the formatting that goes with it --
 * moves on to the next frame. A paragraph that breaks across frames keeps its style on the continuation
 * (its first-line indent is applied again there). Returns null when the story has no formatting that
 * resolves, or uses carriage returns: the caller then flows it as plain text.
 */
/** How many paragraphs the first frame is first laid out from (see flowRichNow). */
const FLOW_PARAGRAPHS = 48;

/** The offset just after the first `count` paragraphs of `content` (its length when it has no more than that). */
function paragraphsEnd(content: string, count: number): number {
  let at = -1;
  for (let i = 0; i < count; i++) {
    at = content.indexOf("\n", at + 1);
    if (at < 0) return content.length;
  }
  return at;
}

/** How many characters a frame is first laid out from, besides twice what the one before it held. */
const FLOW_CHARS = 8000;
/** The lines past the frame that are enough to break it when its last paragraph is cut: the keep rules count 6 at most. */
const FLOW_MARGIN = 20;

/** Where a frame's first piece ends: after `take` paragraphs, or at a space within `chars` when they are longer than that. */
function pieceEnd(content: string, take: number, chars: number): { cut: number; whole: boolean } {
  const end = paragraphsEnd(content, take);
  if (end <= chars) return { cut: end, whole: true };
  const space = Math.max(content.lastIndexOf(" ", chars), content.lastIndexOf("\n", chars));
  return { cut: space > chars / 2 ? space : chars, whole: false };
}

type RichFlow = { texts: TextLite[]; overset: boolean; notes?: StoryNotes };

// WHAT A FLOW WAS COMPUTED FROM. A scene is a new object after every op, also after one that only confirms
// what is already drawn: an import's hundreds of ops come back from the server one at a time, and each one laid
// the whole story out again (minutes of a busy page after placing a novel). A story whose text, formatting,
// frames, styles and measure are what they were last time has the flow it had last time.
interface FlowInputs {
  content: string; style: string; paras: readonly string[]; runs: readonly TextRunLite[];
  frames: string; wraps: string; notes: string; objects: string; textStyles: SceneState["textStyles"]; settings: string;
  variables: SceneState["variables"]; fonts: SceneState["fonts"]; measure: MeasureFor;
}
/**
 * What ONE FRAME of a story was laid out from, and what it took. Typing in a long story changes one frame's piece
 * of it: the frames before hold what they held, and those after start from the same words as long as the break
 * before them did not move. A frame whose piece and box are what they were keeps its text without a layout.
 */
interface FrameFlow { geom: string; notes: string; take: number; chars: number; all: boolean; piece: string; paras: readonly string[]; runs: readonly TextRunLite[]; end: number; text: TextLite }
const flows = new Map<string, { inputs: FlowInputs; result: RichFlow | null; frames: (FrameFlow | undefined)[] }>();
/** Forgets the remembered flows (a font that finished loading measures differently with the same inputs). */
export function forgetFlows(): void { flows.clear(); wraps.clear(); for (const m of measured.values()) m.clear(); canvasFont = ""; }
if (typeof document !== "undefined") (document as { fonts?: EventTarget }).fonts?.addEventListener?.("loadingdone", forgetFlows);

/** The lines paragraphs broke in, as long as the text is measured by the same function. */
const wraps = new WrapCache();
let wrapsMeasure: unknown;
function wrapsFor(measure: unknown): WrapCache {
  if (measure !== wrapsMeasure) { wraps.clear(); wrapsMeasure = measure; }
  return wraps;
}

const sameRuns = (a: readonly TextRunLite[], b: readonly TextRunLite[]) =>
  a === b || (a.length === b.length && a.every((r, i) => r.start === b[i].start && r.end === b[i].end && r.styleId === b[i].styleId));
const sameIds = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((id, i) => id === b[i]));

function flowRich(scene: SceneState, chain: NodeLite[]): RichFlow | null {
  const head = chain[0].text!;
  // Inline objects take their size from other nodes: it is part of what the flow is computed from.
  const inline = head.inlineObjects ?? [];
  const wrapRects = chain.map((f) => wrapRectsOf(scene, f));
  const inputs: FlowInputs = {
    content: head.content, style: JSON.stringify(head.style), paras: head.paragraphStyles ?? [], runs: head.runs ?? [],
    frames: chain.map((f) => `${f.id}:${f.width}:${f.height}:${f.rotation}:${f.y + worldTransformOf(scene, f.parentId).f}`).join("|"),
    wraps: wrapRects.some((r) => r.length > 0) ? JSON.stringify(wrapRects) : "",
    notes: head.footnotes?.length ? new StoryNotes(scene, chain, head.footnotes).signature : "",
    objects: inline.map((o) => { const n = scene.nodes.get(o.id), box = n && anchoredSize(scene, n); return `${o.at}:${o.id}:${box?.width}:${box?.height}`; }).join("|"),
    textStyles: scene.textStyles, settings: JSON.stringify(scene.settings ?? null),
    variables: scene.variables, fonts: scene.fonts, measure: injected ?? defaultMeasureFor,
  };
  const was = flows.get(chain[0].id);
  if (was) {
    const p = was.inputs;
    if (p.content === inputs.content && p.style === inputs.style && p.frames === inputs.frames && p.wraps === inputs.wraps && p.notes === inputs.notes && p.objects === inputs.objects
      && p.settings === inputs.settings && p.variables === inputs.variables && p.fonts === inputs.fonts && p.measure === inputs.measure
      && (p.textStyles === inputs.textStyles || JSON.stringify(p.textStyles) === JSON.stringify(inputs.textStyles))
      && sameIds(p.paras, inputs.paras) && sameRuns(p.runs, inputs.runs)) {
      was.inputs = inputs;
      return was.result;
    }
  }
  // The same styles, settings and measure: frame by frame, what did not change is kept.
  const kept = was && inline.length === 0 && was.inputs.objects === "" && was.inputs.style === inputs.style && was.inputs.settings === inputs.settings && was.inputs.variables === inputs.variables
    && was.inputs.fonts === inputs.fonts && was.inputs.measure === inputs.measure
    && (was.inputs.textStyles === inputs.textStyles || JSON.stringify(was.inputs.textStyles) === JSON.stringify(inputs.textStyles)) ? was.frames : [];
  let frames: (FrameFlow | undefined)[] = [];
  const result = flowWithNotes(scene, chain, (notes) => {
    frames = [];
    const flow = flowRichNow(scene, chain, notes, kept, frames);
    return flow && { ...flow, ...(notes ? { notes } : {}) };
  });
  if (flows.size > 64) flows.clear();
  flows.set(chain[0].id, { inputs, result, frames });
  return result;
}

/** Runs a flow, again while the notes of a page's later frames take room from the earlier ones (two columns share one foot). */
function flowWithNotes<T extends { notes?: StoryNotes }>(scene: SceneState, chain: NodeLite[], flow: (notes: StoryNotes | null) => T | null): T | null {
  const list = chain[0].text!.footnotes ?? [];
  if (list.length === 0) return flow(null);
  let held = new Map<string, number>();
  for (let pass = 0; ; pass++) {
    const notes = new StoryNotes(scene, chain, list, held);
    const out = flow(notes);
    const more = out && pass < 4 ? notes.more() : null;
    if (!more) return out;
    held = more;
  }
}

function flowRichNow(scene: SceneState, chain: NodeLite[], notes: StoryNotes | null, kept: readonly (FrameFlow | undefined)[] = [], made: (FrameFlow | undefined)[] = []): RichFlow | null {
  const head = chain[0].text!;
  const wrapRects = chain.map((f) => wrapRectsOf(scene, f));
  if ((!head.rich && wrapRects.every((r) => r.length === 0)) || head.content.includes("\r")) return null;
  const base = head.style;
  const mf = trackedMeasureFor((injected ?? defaultMeasureFor) as (style: TextStyleLite) => (s: string) => number);
  let content = head.content;
  let paras = head.paragraphStyles ?? [];
  let runs: TextRunLite[] = head.runs ?? [];
  let inl = head.inlineObjects ?? [];
  const texts: TextLite[] = [];
  // How many paragraphs the previous frame took: the next one is first laid out from a few more than that.
  let used = FLOW_PARAGRAPHS;
  // And how many characters.
  let held = 0;
  // How much of the story the frames before took: the notes are at places in all of it.
  let gone = 0;
  for (const [fi, frame] of chain.entries()) {
    if (content === "") { texts.push({ content: "", style: base }); continue; }
    const boxY = frame.y + worldTransformOf(scene, frame.parentId).f;
    let end = 0;
    const clip = (cut: number) => runs.filter((r) => r.start < cut).map((r) => ({ ...r, end: Math.min(r.end, cut) }));
    const geom = `${frame.width}:${frame.height}:${boxY}:${wrapRects[fi].length > 0 ? JSON.stringify(wrapRects[fi]) : ""}`;
    const was = kept[fi];
    let same: FrameFlow | undefined;
    if (was && was.geom === geom && frame.width > 0) {
      // Cut and compared: `startsWith` reads one character at a time, for every frame of the book at every key.
      const { cut } = pieceEnd(content, was.take, was.chars);
      const all = cut >= content.length;
      if (all === was.all && (all ? content === was.piece : cut === was.piece.length && content.slice(0, cut) === was.piece)
        && sameIds(all ? paras : paras.slice(0, was.take), was.paras) && sameRuns(all ? runs : clip(cut), was.runs)
        && (notes?.key(fi, gone, gone + cut) ?? "") === was.notes) same = was;
    }
    let from: Pick<FrameFlow, "notes" | "take" | "chars" | "all" | "piece" | "paras" | "runs"> | undefined;
    // A frame is laid out from the FIRST PARAGRAPHS of what is left, not from all of it: laying out the whole rest
    // for every frame made a long story cost frames x text (a novel over 230 pages took a minute, on every change).
    // The piece grows until it runs past the frame by a few whole paragraphs, which is all the keep rules look at.
    // A paragraph can be the whole book (its breaks lost in a paste): the piece is cut inside it too, or every frame
    // laid out all that was left and the editor froze.
    if (same) end = same.end;
    else for (let take = Math.max(8, used + 6), chars = FLOW_CHARS + 2 * held; frame.width > 0; take *= 4, chars *= 4) {
      const { cut, whole } = pieceEnd(content, take, chars);
      const all = cut >= content.length;
      const piece: TextLite = all
        ? { content, style: base, paragraphStyles: paras, runs, ...(inl.length > 0 ? { inlineObjects: inl } : {}) }
        : {
            content: content.slice(0, cut), style: base, paragraphStyles: paras.slice(0, take),
            runs: clip(cut),
            ...(inl.some((o) => o.at < cut) ? { inlineObjects: inl.filter((o) => o.at < cut) } : {}),
          };
      const rich = resolveRich(scene, piece, base, boxY, wrapRects[fi]);
      if (!rich) break;
      const inset = insetOf(base);
      const lay = layoutRich(mf, piece.content, base, rich, Math.max(0, frame.width - 2 * inset), wrapsFor(injected ?? defaultMeasureFor));
      const box = lay.lines.filter((l) => l.top + l.height <= frame.height - 2 * inset + 1e-6).length;
      const fit = notes ? notes.fit(fi, box, gone, (i) => gone + lay.lines[i].end, (i) => lay.lines[i].top + lay.lines[i].height + 2 * inset) : box;
      if (!all && (fit === lay.lines.length || (lay.lines[lay.lines.length - 1].para < lay.lines[fit].para + 3 && (whole || lay.lines.length - fit < FLOW_MARGIN)))) continue;
      // Keep rules (widows, orphans, keep with next) may move the break up.
      const k = fit === lay.lines.length ? fit : keepBreak(lay.lines, fit, rich.paragraphs);
      end = k === lay.lines.length ? content.length : k > 0 ? lay.lines[k - 1].end : 0;
      from = { notes: notes?.key(fi, gone, gone + cut) ?? "", take, chars, all, piece: piece.content, paras: piece.paragraphStyles ?? [], runs: piece.runs ?? [] };
      break;
    }
    const slice = content.slice(0, end);
    notes?.take(fi, gone, gone + end);
    if (end > 0) { used = paragraphCount(slice); held = slice.length; }
    if (same) { texts.push(same.text); made[fi] = same; }
    else {
      const sliceParas = paras.slice(0, paragraphCount(slice));
      const sliceRuns = runs.filter((r) => r.start < end).map((r) => ({ ...r, end: Math.min(r.end, end) }));
      const sliceInl = inl.filter((o) => o.at < end);
      const sliceRich = resolveRich(scene, { content: slice, style: base, paragraphStyles: sliceParas, runs: sliceRuns, ...(sliceInl.length > 0 ? { inlineObjects: sliceInl } : {}) }, base, boxY, wrapRects[fi]);
      texts.push({
        content: slice, style: base,
        ...(sliceParas.some((p) => p !== "") ? { paragraphStyles: sliceParas } : {}),
        ...(sliceRuns.length > 0 ? { runs: sliceRuns } : {}),
        ...(sliceInl.length > 0 ? { inlineObjects: sliceInl } : {}),
        ...(sliceRich ? { rich: sliceRich } : {}),
      });
      made[fi] = from ? { geom, ...from, end, text: texts[texts.length - 1] } : undefined;
    }
    // The rest: past the line break (one space, or the newline that ended the paragraph).
    let cursor = end;
    if (end > 0 && end < content.length && (content[cursor] === " " || content[cursor] === "\n")) cursor++;
    const breaks = content.slice(0, cursor).split("\n").length - 1;
    paras = paras.slice(breaks);
    runs = runs.filter((r) => r.end > cursor).map((r) => ({ ...r, start: Math.max(r.start, cursor) - cursor, end: r.end - cursor }));
    inl = inl.filter((o) => o.at >= cursor).map((o) => ({ ...o, at: o.at - cursor }));
    content = content.slice(cursor);
    gone += cursor;
  }
  return { texts, overset: content.trim() !== "" };
}

const derived = new WeakMap<SceneState, SceneState>();

/** `scene` with each chain's story flowed through its frames; `scene` itself when there are no chains. */
export function deriveThreads(scene: SceneState): SceneState {
  const hit = derived.get(scene);
  if (hit) return hit;
  const chains = chainsOf(scene);
  // Marked as flowing, but its link leads nowhere: one frame like any other.
  const heads = new Set(chains.map((c) => c[0].id));
  const alone = [...scene.nodes.values()].filter((n) => (n.text?.footnotes?.length ?? 0) > 0 && !heads.has(n.id));
  if (chains.length === 0 && alone.length === 0) { derived.set(scene, scene); return scene; }
  let edit: ReturnType<SceneState["nodes"]["edit"]> | null = null;
  const changed: string[] = [];
  const setNotes = (page: string, labels: readonly string[], frame: NodeLite) => {
    const e = (edit ??= scene.nodes.edit());
    for (const n of footNodes(scene, page, labels, frame, e.get(`${page}~fn`))) { e.set(n.id, n); changed.push(n.id); }
  };
  const settle = (notes: StoryNotes | undefined, chain: NodeLite[]) => {
    for (const p of notes?.placed() ?? []) setNotes(p.page, p.labels, { ...chain[p.frame]!, text: chain[0].text!, fills: chain[0].fills });
  };
  for (const n of alone) setNotes(pageOf(scene, n), n.text!.footnotes!.map((f) => f.label), n);
  for (const chain of chains) {
    // A formatted story keeps its paragraph and character styles as it flows.
    const rich = flowRich(scene, chain);
    if (rich) {
      for (const [i, n] of chain.entries()) {
        (edit ??= scene.nodes.edit()).set(n.id, {
          ...n, text: rich.texts[i], ...(i === chain.length - 1 && rich.overset ? { overset: true } : {}),
        });
        changed.push(n.id);
      }
      settle(rich.notes, chain);
      continue;
    }
    const style = chain[0].text!.style;
    const m = trackedMeasure((injected ?? defaultMeasureFor)(style), style);
    let plainNotes: StoryNotes | undefined;
    const { slices, overset } = flowWithNotes(scene, chain, (notes) => ({ ...flowStory(chain[0].text!.content, chain, style, m, notes), ...(notes ? { notes: (plainNotes = notes) } : {}) }))!;
    settle(plainNotes, chain);
    for (const [i, n] of chain.entries()) {
      const last = i === chain.length - 1;
      const content = slices[i];
      if (content === n.text!.content && n.text!.style === style && !(last && overset)) continue;
      (edit ??= scene.nodes.edit()).set(n.id, {
        ...n,
        text: { content, style },
        ...(last && overset ? { overset: true } : {}),
      });
      changed.push(n.id);
    }
  }
  if (!edit) { derived.set(scene, scene); return scene; }
  const out: SceneState = { ...scene, nodes: edit.done() };
  recordDelta(out, scene, changed);
  derived.set(scene, out);
  return out;
}

// --- editing --------------------------------------------------------------------------

/** Could `fromId` flow into `toId`? (Both text, different, `from` has no next, `to` is no one's next, no cycle.) */
export function canLink(scene: SceneState, fromId: string, toId: string): boolean {
  const from = scene.nodes.get(fromId), to = scene.nodes.get(toId);
  if (!isText(from) || !isText(to) || fromId === toId) return false;
  if (nextOf(scene, from)) return false;
  if (linkedTargets(scene).has(toId)) return false;
  return !chainFrom(scene, to).some((n) => n.id === fromId);
}

/**
 * Ops that chain `ids` in order: frame 1 flows into frame 2, and so on. The stories of the frames that
 * become followers are appended to the first frame's story (so no text is lost) and cleared on them.
 * Pairs that cannot be linked are skipped; null when nothing links.
 */
export function threadOps(scene: SceneState, ids: readonly string[]): Op[] | null {
  const frames = ids.filter((id, i) => ids.indexOf(id) === i && isText(scene.nodes.get(id)));
  const ops: Op[] = [];
  // Links are decided on a private view of `next` so that each pair sees the previous ones.
  const nextMap = new Map<string, string>();
  const targets = linkedTargets(scene);
  const nextNow = (id: string) => nextMap.get(id) ?? (nextOf(scene, scene.nodes.get(id)!)?.id ?? "");
  const stories: string[] = [];
  let first: NodeLite | null = null;
  for (let i = 0; i + 1 < frames.length; i++) {
    const a = frames[i], b = frames[i + 1];
    if (nextNow(a) || targets.has(b)) continue;
    let cyc = false;
    for (let cur = b, guard = 0; cur && guard < 100000; cur = nextNow(cur), guard++) if (cur === a) { cyc = true; break; }
    if (cyc) continue;
    nextMap.set(a, b);
    targets.add(b);
    const na = scene.nodes.get(a)!, nb = scene.nodes.get(b)!;
    ops.push(makeSetPropsOp(a, { meta: withMeta(na, META_NEXT, b) }, ["meta"]));
    if (first === null) { first = headNode(scene, a); stories.push(first.text!.content); }
    if (nb.text!.content.trim() !== "") {
      stories.push(nb.text!.content);
      ops.push(makeSetTextOp(b, ""));
    }
  }
  if (ops.length === 0 || first === null) return null;
  if (stories.length > 1) ops.push(makeSetTextOp(first.id, stories.join("\n")));
  return ops;
}

function headNode(scene: SceneState, id: string): NodeLite {
  return scene.nodes.get(headOf(scene, id))!;
}

/** Ops that cut the chain after frame `id` (the text stays with the first part). null when it has no next. */
export function unlinkOps(scene: SceneState, id: string): Op[] | null {
  const n = scene.nodes.get(id);
  if (!n || n.meta?.[META_NEXT] === undefined) return null;
  return [makeSetPropsOp(id, { meta: withMeta(n, META_NEXT, "") }, ["meta"])];
}
