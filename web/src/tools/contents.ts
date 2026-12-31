import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { newInkColor } from "@/canvas/typingGround";
import { pageTextArea } from "@/store/docSettings";
import { contentWorldBounds } from "@/store/groups";
import { isLeftPage } from "@/store/masters";
import { orderKeyBetween } from "@/store/orderKey";
import { pageNumbers } from "@/store/pageNumbers";
import { endnoteEntries, headingsOf, indexEntries } from "@/store/textTokens";
import { pageAtOf } from "@/store/storyPages";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import { resolveScene } from "@/store/variables";
import { toPbNode, type NodeLite, type PageLite, type SceneState, type TextStyleDefLite, type TextStyleLite } from "@/store/types";
import { makeCreateNodeOp, makeSetPropsOp, makeSetTextOp, makeSetTextStyleDefOp, uuid } from "@/tools/ops";

// TABLE OF CONTENTS and INDEX. Both are GENERATED text, like in a layout tool: a command writes the text into a
// frame (which it creates, or finds again by its meta `contents.kind`) and running it again refreshes it.
//
//  - the contents lists the headings -- the paragraphs whose paragraph style has an outline level -- down to a
//    level, one line each, "Title <tab> page", in styles "Contents 1..3" (indented per level, with a right tab
//    and a dotted leader);
//  - the index lists the terms marked with [#term] in the texts, alphabetically, "term <tab> 3, 7".
//
// Page numbers are the document's own (sections and styles included). The generated frame is an ordinary text:
// restyle the "Contents n" / "Index" styles and regenerate, or edit the text by hand until the next update.

export const META_CONTENTS = "contents.kind";
export type ContentsKind = "toc" | "index" | "endnotes";

const BASE: TextStyleLite = { fontFamily: "", fontSize: 14, fontWeight: "", lineHeight: 1.4, align: "left" };

export const contentsStyleId = (kind: ContentsKind, level = 1) => (kind === "toc" ? `contents-${level}` : kind === "endnotes" ? "endnote-entry" : level > 1 ? `index-entry-${level}` : "index-entry");

/** The generated frame of this kind, if the document has one. */
export function contentsNode(scene: SceneState, kind: ContentsKind): NodeLite | null {
  for (const n of scene.nodes.values()) if (n.kind === "text" && n.meta?.[META_CONTENTS] === kind) return n;
  return null;
}

/** The font most of the document's words are in: "" when that is the default one. */
export function bookFont(scene: SceneState): string {
  const written = new Map<string, number>();
  for (const n of scene.nodes.values()) {
    const text = n.text;
    if (n.kind !== "text" || !text || n.meta?.[META_CONTENTS]) continue;
    text.content.split("\n").forEach((line, i) => {
      const font = scene.textStyles[text.paragraphStyles?.[i] || (n.textStyleId ?? "")]?.style.fontFamily || text.style.fontFamily;
      written.set(font, (written.get(font) ?? 0) + line.length);
    });
  }
  return [...written].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** The styles to write: the ones the document has stay as somebody left them, and only their tab follows the frame's width. */
function stylesFor(scene: SceneState, kind: ContentsKind, width: number, maxLevel: number): TextStyleDefLite[] {
  const fontFamily = bookFont(scene);
  return styleDefs(kind, width, maxLevel).flatMap((fresh) => {
    const had = scene.textStyles[fresh.id];
    if (!had) return [{ ...fresh, style: { ...fresh.style, fontFamily } }];
    const tab = had.tabStops?.length === 1 && had.tabStops[0].align === "right" ? had.tabStops[0] : null;
    return tab && tab.position !== width ? [{ ...had, tabStops: [{ ...tab, position: width }] }] : [];
  });
}

function styleDefs(kind: ContentsKind, width: number, maxLevel: number): TextStyleDefLite[] {
  const tab = [{ position: width, align: "right" as const, leader: "." }];
  if (kind === "endnotes") return [{ id: contentsStyleId("endnotes"), name: "Endnote", style: { ...BASE, fontSize: 12 }, spaceAfter: 4 }];
  if (kind === "index") {
    return [1, 2, 3, 4].map((level) => ({ id: contentsStyleId("index", level), name: level === 1 ? "Index entry" : `Index entry ${level}`, style: BASE, indentLeft: (level - 1) * 14, tabStops: tab }));
  }
  return Array.from({ length: maxLevel }, (_, i) => ({
    id: contentsStyleId("toc", i + 1), name: `Contents ${i + 1}`,
    style: { ...BASE, fontWeight: i === 0 ? "600" : "" }, indentLeft: i * 18, spaceBefore: i === 0 ? 4 : 0, tabStops: tab,
  }));
}

export interface Generated { ops: Op[]; selection: string[]; lines: number; /** The page had no room for a new frame: it lies over what was there. */ crowded: boolean }

const GAP = 12;
// A cover has no margins: at the very edge of the paper the first letters are trimmed away.
const EDGE = 36;

type Area = ReturnType<typeof pageTextArea>;
function roomOf(scene: SceneState, page: PageLite): Area {
  const a = pageTextArea(page, isLeftPage(scene, page));
  if (a.width <= 0 || a.height <= 0 || a.width < page.width! || a.height < page.height!) return a;
  return { x: EDGE, y: EDGE, width: Math.max(1, a.width - 2 * EDGE), height: Math.max(1, a.height - 2 * EDGE) };
}

/** The first height in `area` where a box `height` tall lies over nothing, or null. A page without a size has no bottom. */
function freeTop(scene: SceneState, pageId: string, area: Area, width: number, height: number): number | null {
  const taken = childrenOf(scene, pageId).filter((n) => n.visible).flatMap((n) => {
    const b = contentWorldBounds(scene, n);
    if (!b || b.x >= area.x + width || b.x + b.width <= area.x) return [];
    // What fills the whole page is its background.
    const ground = n.kind !== "text" && area.height > 0 && b.x <= area.x && b.y <= area.y && b.x + b.width >= area.x + width && b.y + b.height >= area.y + area.height;
    return ground ? [] : [b];
  }).sort((a, b) => a.y - b.y);
  let y = area.y;
  for (const b of taken) if (b.y < y + height && b.y + b.height > y) y = b.y + b.height + GAP;
  if (area.height > 0 && y + height > area.y + area.height && taken.length > 0) return null; // longer than an empty page: it goes there all the same
  return y;
}

/** A line of the contents without its page number. */
export const contentsTitle = (line: string) => line.replace(/\t[^\t]*$/, "").trim();

/** For each line of the contents the heading it lists (its place in `headings`), null for one that names none: two "Notes" are told apart by their order. */
export function contentsTargets(lines: readonly string[], headings: readonly { text: string }[]): (number | null)[] {
  let next = 0;
  return lines.map((line) => {
    const title = contentsTitle(line);
    let i = title === "" ? -1 : headings.findIndex((h, k) => k >= next && h.text === title);
    if (i < 0 && title !== "") i = headings.findIndex((h) => h.text === title);
    if (i < 0) return null;
    next = i + 1;
    return i;
  });
}

/** The lines the contents, the index or the endnotes have as the document stands, and the style of each. */
function linesOf(scene: SceneState, kind: ContentsKind, maxLevel: number, headings = kind === "toc" ? headingsOf(scene, pageAtOf(scene, () => resolveScene(scene))) : []): { lines: string[]; styles: string[] } {
  const labels = pageNumbers(scene.pages);
  let lines: string[];
  let styles: string[];
  if (kind === "toc") {
    const items = headings.filter((h) => h.level <= maxLevel);
    lines = items.map((h) => `${h.text}\t${labels.get(h.pageId)?.label ?? ""}`);
    styles = items.map((h) => contentsStyleId("toc", Math.min(h.level, maxLevel)));
  } else if (kind === "endnotes") {
    const notes = endnoteEntries(scene);
    lines = notes.map((e) => `${e.n}. ${e.text}`);
    styles = notes.map(() => contentsStyleId("endnotes"));
  } else {
    const entries = indexEntries(scene, pageAtOf(scene, () => resolveScene(scene)));
    // A sub-entry is indented; a heading-only parent has no page list.
    lines = entries.map((e) => (e.pages.length > 0 ? `${e.label}\t${e.pages.join(", ")}` : e.label));
    styles = entries.map((e) => contentsStyleId("index", e.level));
  }
  return { lines, styles };
}

/**
 * The generated frames that no longer say what they would if written now: pages were moved, a chapter was renamed or
 * added. One that lists nothing any more is left alone: writing it again would change nothing.
 */
export function outdatedContents(scene: SceneState): { kind: ContentsKind; node: NodeLite }[] {
  return (["toc", "index", "endnotes"] as const).flatMap((kind) => {
    const node = contentsNode(scene, kind);
    if (!node) return [];
    // How many levels of heading it was asked to list is not written down: it is up to date if it is right for any.
    const headings = kind === "toc" ? headingsOf(scene, pageAtOf(scene, () => resolveScene(scene))) : undefined;
    const right = (kind === "toc" ? [3, 1, 2, 4, 5, 6, 7, 8, 9] : [3]).map((level) => linesOf(scene, kind, level, headings).lines);
    return right[0]!.length === 0 || right.some((lines) => lines.join("\n") === node.text!.content) ? [] : [{ kind, node }];
  });
}

/**
 * The ops that write the contents or the index of the document into its frame -- created on page `pageId` when
 * there is none -- or null when there is nothing to list (no headings, no marked terms).
 */
export function generateContentsOps(scene: SceneState, kind: ContentsKind, pageId: string, maxLevel = 3): Generated | null {
  const { lines, styles } = linesOf(scene, kind, maxLevel);
  if (lines.length === 0) return null;
  const existing = contentsNode(scene, kind);
  const page = scene.pages.find((p) => p.id === pageId) ?? scene.pages[0];
  const area = existing ? null : roomOf(scene, page);
  const width = existing ? existing.width : area && area.width > 0 ? area.width : 400;
  const defs = stylesFor(scene, kind, width, maxLevel);
  const ops: Op[] = defs.map(makeSetTextStyleDefOp);
  const styleOf = (id: string) => (defs.find((d) => d.id === id) ?? scene.textStyles[id])?.style ?? BASE;
  const content = lines.join("\n");
  const height = styles.reduce((h, id) => h + (styleOf(id).fontSize || BASE.fontSize) * (styleOf(id).lineHeight || BASE.lineHeight), 8);
  if (existing) {
    ops.push(makeSetTextOp(existing.id, content, existing.text!.style, { paragraphStyles: styles, runs: [] }));
    if (Math.abs(existing.height - height) > 0.5) ops.push(makeSetPropsOp(existing.id, { height }, ["height"]));
    return { ops, selection: [existing.id], lines: lines.length, crowded: false };
  }
  const top = childrenOf(scene, page.id).at(-1)?.orderKey ?? null;
  const free = area ? freeTop(scene, page.id, area, width, height) : null;
  const at = { id: uuid(), parentId: page.id, orderKey: orderKeyBetween(top, null), x: area?.x ?? 0, y: free ?? area?.y ?? 0, width, height };
  const node: NodeLite = {
    ...at, name: kind === "toc" ? "Contents" : kind === "endnotes" ? "Endnotes" : "Index", visible: true, opacity: 1,
    rotation: 0, fills: [newInkColor(scene, at)], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
    meta: { [META_CONTENTS]: kind }, text: { content, style: { ...BASE, fontFamily: styleOf(styles[0]).fontFamily }, paragraphStyles: styles },
  };
  ops.push(makeCreateNodeOp(toPbNode(node)));
  return { ops, selection: [node.id], lines: lines.length, crowded: free === null };
}

/** Writes a generated frame again, where it is: one gesture. */
export function updateContents(kind: ContentsKind): void {
  const store = useScene.getState();
  const node = store.scene && contentsNode(store.scene, kind);
  const made = node && !store.gesture ? generateContentsOps(store.scene!, kind, node.parentId) : null;
  if (!made) return;
  store.beginGesture();
  store.endGesture(made.ops);
}
