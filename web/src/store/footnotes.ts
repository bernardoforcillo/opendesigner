import { worldTransformOf } from "@/canvas/transform";
import type { NodeLite, PageLite, SceneState, TextStyleLite } from "@/store/types";

// WHERE FOOTNOTES GO. A note is set at the foot of the page its number is on. For a text in one frame that is known
// as soon as the markers are read (store/textTokens.ts); a story that flows through several frames, or columns,
// only knows it while it flows (store/threads.ts), and leaves the notes their room at the bottom of each page: a
// line that would push its own note onto the text goes to the next frame, and takes its note along.

/** A note of a story: `at` is its number's place in the drawn text, `label` what is set at the foot ("¹ The note"). */
export interface FootNote { at: number; label: string }

const NOTE_SIZE = 0.8;
const NOTE_LEADING = 1.25;
const RULE_GAP = 6;

const noteSize = (style: TextStyleLite) => Math.max(6, (style.fontSize || 16) * NOTE_SIZE);

/** The height the notes take, by an estimate of the wrapped lines. */
export function notesHeight(labels: readonly string[], style: TextStyleLite, width: number): number {
  const size = noteSize(style);
  return labels.reduce((n, l) => n + Math.max(1, Math.ceil((l.length * size * 0.55) / Math.max(1, width))), 0) * size * NOTE_LEADING;
}

/** The foot of a sheet's text area; for an unbounded page (`bottom` null), the place under `frame`. */
function footArea(scene: SceneState, page: PageLite | undefined, frame: NodeLite): { x: number; y: number; width: number; bottom: number | null } {
  const h = page?.height ?? 0, w = page?.width ?? 0;
  if (page && h > 0 && w > 0) {
    const left = page.marginLeft ?? 0, right = page.marginRight ?? 0;
    return { x: left, y: 0, width: Math.max(10, w - left - right), bottom: h - (page.marginBottom ?? 0) };
  }
  const wt = worldTransformOf(scene, frame.parentId);
  return { x: frame.x + wt.e, y: frame.y + frame.height + wt.f + 12, width: Math.max(10, frame.width), bottom: null };
}

const blankNode = (over: Partial<NodeLite> & Pick<NodeLite, "id" | "parentId" | "kind" | "x" | "y" | "width" | "height">): NodeLite => ({
  orderKey: "￿", name: over.id, visible: true, opacity: 1, rotation: 0, fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], cornerRadius: 0, clipsContent: false, fromMaster: true, ...over,
});

/**
 * The nodes that draw `labels` at the foot of a page under a thin rule, in the style of `frame`, the text the first
 * one is in. `already`: the notes other texts have put there, which stay above them.
 */
export function footNodes(scene: SceneState, pageId: string, labels: readonly string[], frame: NodeLite, already?: NodeLite): NodeLite[] {
  const area = footArea(scene, scene.pages.find((p) => p.id === pageId), frame);
  const style = already?.text?.style ?? { ...frame.text!.style, fontSize: noteSize(frame.text!.style), lineHeight: NOTE_LEADING, align: "left" as const, italic: false };
  const all = already?.text ? [...already.text.content.split("\n"), ...labels] : [...labels];
  const added = notesHeight(labels, frame.text!.style, area.width);
  const height = (already?.height ?? 0) + added;
  const x = area.bottom === null && already ? already.x : area.x;
  const width = area.bottom === null && already ? already.width : area.width;
  const y = area.bottom !== null ? area.bottom - height : already?.y ?? area.y;
  return [
    blankNode({ id: `${pageId}~fn-rule`, parentId: pageId, kind: "rect", x, y: y - RULE_GAP / 2, width: width / 3, height: 0.5 }),
    blankNode({
      id: `${pageId}~fn`, parentId: pageId, kind: "text", x, y, width, height,
      text: { content: all.join("\n"), style }, fills: already?.fills ?? (frame.fills.length > 0 ? frame.fills : [{ r: 0, g: 0, b: 0, a: 1 }]),
    }),
  ];
}

/** The page a node is on. */
export const pageOf = (scene: SceneState, n: NodeLite): string => {
  let id = n.parentId;
  for (let i = 0; i < 1000; i++) { const p = scene.nodes.get(id); if (!p) break; id = p.parentId; }
  return id;
};

/**
 * The notes of ONE FLOW of a story through its frames. The flow asks how many of the lines that fit a frame still
 * do once their notes are at the foot (`fit`), and says what the frame took (`take`). `held`: the room a page's
 * notes are known to need, from an earlier pass (columns: the notes of the second shorten the first).
 */
export class StoryNotes {
  private readonly byFrame: string[][];
  private readonly frames: { page: string; bottom: number | null; width: number; top: number; others: number }[];
  constructor(scene: SceneState, private readonly chain: readonly NodeLite[], private readonly notes: readonly FootNote[], private readonly held: ReadonlyMap<string, number> = new Map()) {
    this.byFrame = chain.map(() => []);
    this.frames = chain.map((f) => {
      const page = pageOf(scene, f);
      const area = footArea(scene, scene.pages.find((p) => p.id === page), f);
      return {
        page, width: area.width, top: f.y + worldTransformOf(scene, f.parentId).f, others: scene.nodes.get(`${page}~fn`)?.height ?? 0,
        // A turned frame keeps its own height: its lines do not run down to the foot of the page.
        bottom: f.rotation === 0 ? area.bottom : null,
      };
    });
  }
  private within(from: number, to: number) { return this.notes.filter((n) => n.at >= from && n.at < to).map((n) => n.label); }
  private height(labels: readonly string[], fi: number) { return notesHeight(labels, this.chain[0].text!.style, this.frames[fi]!.width); }
  /** What the frames before this one left at the foot of its page. */
  private before(fi: number): string[] {
    const page = this.frames[fi]!.page;
    return this.byFrame.slice(0, fi).flatMap((l, i) => (this.frames[i]!.page === page ? l : []));
  }
  /** Of `count` lines that fit frame `fi`, how many leave room for their notes: at least one, or a note taller than the page would stop the story. */
  fit(fi: number, count: number, from: number, endOf: (line: number) => number, bottomOf: (line: number) => number): number {
    const f = this.frames[fi]!;
    if (f.bottom === null) return count;
    const before = this.before(fi);
    let k = count;
    for (; k > 1; k--) {
      const used = f.others + Math.max(this.held.get(f.page) ?? 0, this.height([...before, ...this.within(from, endOf(k - 1))], fi));
      if (used === 0 || f.top + bottomOf(k - 1) <= f.bottom - used - RULE_GAP + 1e-6) break;
    }
    return k;
  }
  take(fi: number, from: number, to: number): void { this.byFrame[fi] = this.within(from, to); }
  /** Everything about the notes that the layout of a frame depends on, for text from `from` to `to`. */
  key(fi: number, from: number, to: number): string {
    const f = this.frames[fi]!;
    if (f.bottom === null) return "";
    return `${f.bottom}:${f.width}:${f.others}:${this.held.get(f.page) ?? 0}:${this.height(this.before(fi), fi)}:${JSON.stringify(this.notes.filter((n) => n.at >= from && n.at < to).map((n) => [n.at - from, n.label]))}`;
  }
  /** Where the whole flow stands: the same string, the same room. */
  get signature(): string { return JSON.stringify([this.notes, this.frames]); }
  /** The room to hold in another pass, or null when every page had enough. */
  more(): Map<string, number> | null {
    let out: Map<string, number> | null = null;
    for (const [fi, f] of this.frames.entries()) {
      if (f.bottom === null || this.frames.findIndex((o) => o.page === f.page) !== fi || this.frames.filter((o) => o.page === f.page).length < 2) continue;
      const need = this.height(this.frames.flatMap((o, i) => (o.page === f.page ? this.byFrame[i]! : [])), fi);
      if (need > (this.held.get(f.page) ?? 0) + 1e-6) (out ??= new Map(this.held)).set(f.page, need);
    }
    return out;
  }
  /** The notes by page, with the frame that holds the first of each. */
  placed(): { page: string; frame: number; labels: string[] }[] {
    const out: { page: string; frame: number; labels: string[] }[] = [];
    for (const [i, labels] of this.byFrame.entries()) {
      if (labels.length === 0) continue;
      const page = this.frames[i]!.page, hit = out.find((o) => o.page === page);
      if (hit) hit.labels.push(...labels); else out.push({ page, frame: i, labels: [...labels] });
    }
    return out;
  }
}
