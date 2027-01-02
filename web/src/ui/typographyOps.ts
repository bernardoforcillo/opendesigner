import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { resolveNode } from "@/store/variables";
import type { FontLite, NodeLite, SceneState, TextStyleDefLite, TextStyleLite } from "@/store/types";
import { DEFAULT_FONT_FAMILY } from "@/renderer/text";
import { applyParagraphRange, applyRun, flattenStyle, paragraphCount, resolveRichNode, richFields } from "@/store/richText";
import { headOf } from "@/store/threads";
import { makeSetFontOp, makeSetPropsOp, makeSetTextOp, makeSetTextStyleDefOp, uuid } from "@/tools/ops";

// The pure half of the typography UI (TypographyControls, FontsDialog): it reads a
// scene and BUILDS ops, it never submits. The components hand the result to
// beginGesture/endGesture, so a click is one gesture = one undo step.

/** The generic stacks offered next to the document's own fonts. */
export const BUILTIN_FAMILIES: readonly { label: string; value: string }[] = [
  { label: "Inter", value: DEFAULT_FONT_FAMILY },
  { label: "System UI", value: "system-ui, sans-serif" },
  { label: "Serif", value: "Georgia, serif" },
  { label: "Monospace", value: "ui-monospace, monospace" },
];

/** The family choices for a picker: the built-in stacks, then each uploaded family once. */
export function familyChoices(scene: SceneState): { label: string; value: string }[] {
  const uploaded = [...new Set(Object.values(scene.fonts ?? {}).map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  return [...BUILTIN_FAMILIES, ...uploaded.map((family) => ({ label: family, value: family }))];
}

/**
 * The fonts the texts of `layers` are set in, the most used first. Left out: the texts whose font a shared style or
 * their paragraph styles decide, and the frames a story goes on in, which have the font of the first.
 */
export function fontsIn(scene: SceneState, layers: readonly NodeLite[]): { family: string; ids: string[] }[] {
  const used = new Map<string, string[]>();
  for (const n of layers) {
    if (n.kind !== "text" || !n.text || (n.textStyleId && scene.textStyles[n.textStyleId]) || headOf(scene, n.id) !== n.id || styledParagraphs(scene, [n.id]) !== null) continue;
    const family = n.text.style.fontFamily || DEFAULT_FONT_FAMILY;
    used.set(family, [...(used.get(family) ?? []), n.id]);
  }
  return [...used].map(([family, ids]) => ({ family, ids })).sort((a, b) => b.ids.length - a.ids.length);
}

/** The text style a text node is drawn with: its shared style when it has one, else its own. */
export function effectiveStyle(scene: SceneState, n: NodeLite): TextStyleLite | undefined {
  return resolveNode(scene, n).text?.style;
}

/**
 * setText ops applying `patch` to the style of every text node in `ids`. A node
 * that has a shared style is DETACHED first and keeps what it was drawn with
 * (plus the patch): editing a value that the shared style overrides would
 * otherwise change nothing visible.
 */
export function styleOps(scene: SceneState, ids: readonly string[], patch: Partial<TextStyleLite>): Op[] {
  return storyHeads(scene, ids).flatMap((id) => {
    const n = scene.nodes.at(id);
    if (!n || n.kind !== "text" || !n.text) return [];
    const base = effectiveStyle(scene, n) ?? n.text.style;
    const ops: Op[] = [];
    if (n.textStyleId) ops.push(makeSetPropsOp(id, { textStyleId: "" }, ["text_style_id"]));
    ops.push(makeSetTextOp(id, n.text.content, { ...base, ...patch }));
    return ops;
  });
}

/** The shared style on every text node of `ids`: its id, null if none has one, `undefined` if they differ. */
export function sharedStyleOf(scene: SceneState, ids: readonly string[]): string | null | undefined {
  let seen: string | null | undefined;
  for (const id of ids) {
    const v = scene.nodes.at(id)?.textStyleId ?? null;
    if (seen === undefined) seen = v;
    else if (seen !== v) return undefined;
  }
  return seen ?? null;
}

/** Applies the shared style `styleId` (null = detach, keeping the style the node is drawn with) to `ids`. */
export function applyStyleOps(scene: SceneState, ids: readonly string[], styleId: string | null): Op[] {
  if (styleId !== null && !scene.textStyles[styleId]) return [];
  return ids.flatMap((id) => {
    const n = scene.nodes.at(id);
    if (!n || n.kind !== "text" || !n.text) return [];
    if ((n.textStyleId ?? null) === styleId) return [];
    if (styleId !== null) return [makeSetPropsOp(id, { textStyleId: styleId }, ["text_style_id"])];
    // Detach: copy what is drawn into the node, so the text does not jump.
    const base = effectiveStyle(scene, n) ?? n.text.style;
    return [makeSetPropsOp(id, { textStyleId: "" }, ["text_style_id"]), makeSetTextOp(id, n.text.content, base)];
  });
}

/** A new shared style from the style `node` is drawn with, applied to that node. */
export function createStyleOps(scene: SceneState, node: NodeLite, name: string): { id: string; ops: Op[] } | null {
  if (node.kind !== "text" || !node.text) return null;
  const def: TextStyleDefLite = { id: uuid(), name, style: effectiveStyle(scene, node) ?? node.text.style };
  return { id: def.id, ops: [makeSetTextStyleDefOp(def), makeSetPropsOp(node.id, { textStyleId: def.id }, ["text_style_id"])] };
}

// ---------- paragraph and character styles ----------

/**
 * The texts `ids` show: a frame that goes on a story has none of its own, it shows the one the story starts in, with that
 * one's style. Read or written on the frame itself, a style was "none" and a change did nothing.
 */
export function storyHeads(scene: SceneState, ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => (scene.nodes.get(id)?.kind === "text" ? headOf(scene, id) : id)))];
}

/** Text nodes of `ids` (others are skipped). */
function textNodes(scene: SceneState, ids: readonly string[]): NodeLite[] {
  return storyHeads(scene, ids).map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => !!n && n.kind === "text" && !!n.text);
}

/**
 * Applies a paragraph style to EVERY paragraph and / or a character style to the WHOLE text of each node
 * in `ids` ("" detaches). The editing overlay does the same on a selection; this is for a selected node.
 */
export function formatOps(scene: SceneState, ids: readonly string[], f: { paragraph?: string; character?: string }): Op[] {
  return textNodes(scene, ids).flatMap((n) => {
    const t = n.text!;
    const count = paragraphCount(t.content);
    const paras = f.paragraph === undefined ? t.paragraphStyles ?? [] : applyParagraphRange(t.paragraphStyles ?? [], count, 0, count - 1, f.paragraph);
    const runs = f.character === undefined ? t.runs ?? [] : applyRun(t.runs ?? [], 0, t.content.length, f.character);
    const same = JSON.stringify(paras) === JSON.stringify(t.paragraphStyles ?? []) && JSON.stringify(runs) === JSON.stringify(t.runs ?? []);
    return same ? [] : [makeSetTextOp(n.id, t.content, undefined, { paragraphStyles: richFields(paras, runs).paragraphStyles ?? [], runs: richFields(paras, runs).runs ?? [] })];
  });
}

/** The paragraph style on every paragraph of every node ("" none), or `undefined` when they differ. */
export function paragraphStyleOf(scene: SceneState, ids: readonly string[]): string | undefined {
  let seen: string | undefined;
  for (const n of textNodes(scene, ids)) {
    const count = paragraphCount(n.text!.content);
    for (let i = 0; i < count; i++) {
      const v = n.text!.paragraphStyles?.[i] ?? "";
      if (seen === undefined) seen = v;
      else if (seen !== v) return undefined;
    }
  }
  return seen ?? "";
}

/**
 * The looks of the paragraphs of `ids` when EVERY one of them has a paragraph style, else null. A paragraph style decides
 * font, size, weight and line height over the text's own: with one on each paragraph, a field that writes the text's
 * own changes nothing on the page.
 */
export function styledParagraphs(scene: SceneState, ids: readonly string[]): TextStyleLite[] | null {
  const out: TextStyleLite[] = [];
  for (const n of textNodes(scene, ids)) {
    const given = n.text!.paragraphStyles ?? [];
    for (let i = paragraphCount(n.text!.content) - 1; i >= 0; i--) {
      const def = scene.textStyles[given[i] ?? ""];
      if (!def || def.kind === "character") return null;
    }
    out.push(...(resolveRichNode(scene, n).text?.rich?.paragraphs ?? []).map((p) => p.style));
  }
  return out.length > 0 ? out : null;
}

/** The paragraph styles the paragraphs of `ids` have, the one most of the words are in first. */
export function paragraphStyleIds(scene: SceneState, ids: readonly string[]): string[] {
  const words = new Map<string, number>();
  for (const n of textNodes(scene, ids)) {
    const lines = n.text!.content.split(/\r\n|\r|\n/);
    (n.text!.paragraphStyles ?? []).forEach((id, i) => { if (id !== "") words.set(id, (words.get(id) ?? 0) + (lines[i]?.length ?? 0)); });
  }
  return [...words].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Whether a paragraph style in `ids` aligns its paragraphs: then the text's own alignment is not read. */
export function styleAligns(scene: SceneState, ids: readonly string[]): boolean {
  return paragraphStyleIds(scene, ids).some((id) => (flattenStyle(scene.textStyles, id)?.style.align ?? "left") !== "left");
}

/** The character style that covers a whole text ("" when none does), or `undefined` when nodes differ. */
export function characterStyleOf(scene: SceneState, ids: readonly string[]): string | undefined {
  let seen: string | undefined;
  for (const n of textNodes(scene, ids)) {
    const whole = n.text!.runs?.length === 1 && n.text!.runs[0].start === 0 && n.text!.runs[0].end === n.text!.content.length;
    const v = whole ? n.text!.runs![0].styleId : "";
    if (seen === undefined) seen = v;
    else if (seen !== v) return undefined;
  }
  return seen ?? "";
}

// ---------- uploaded fonts ----------

/** True when the bytes begin as a font the server keeps: TTF, OTF, WOFF or WOFF2 (internal/store/assets.go). */
export function isFontFile(head: Uint8Array): boolean {
  return ["\x00\x01\x00\x00", "true", "OTTO", "wOFF", "wOF2"].includes(String.fromCharCode(...head.subarray(0, 4)));
}

/** "Brand Sans-BoldItalic.ttf" -> { family: "Brand Sans", weight: "700", italic: true }: only a first guess for the form. */
export function guessFontFromFilename(filename: string): { family: string; weight: string; italic: boolean } {
  const stem = filename.replace(/\.[^.]+$/, "");
  const [rawFamily, ...rest] = stem.split(/[-_](?=[A-Za-z]+$)/);
  const suffix = rest.join("").toLowerCase();
  // Only a suffix made of style words counts as a style ("Open_Sans" is a family, not "Open" + "Sans").
  const isStyle = suffix !== "" && /^(?:thin|hairline|extralight|ultralight|light|regular|normal|medium|semibold|demibold|extrabold|ultrabold|bold|black|heavy|italic|oblique)+$/.test(suffix);
  const style = isStyle ? suffix : "";
  const weights: [RegExp, string][] = [
    [/thin|hairline/, "100"], [/extralight|ultralight/, "200"], [/light/, "300"], [/medium/, "500"],
    [/semibold|demibold/, "600"], [/extrabold|ultrabold/, "800"], [/black|heavy/, "900"], [/bold/, "700"],
  ];
  const weight = weights.find(([re]) => re.test(style))?.[1] ?? "400";
  const family = (isStyle ? rawFamily : stem).replace(/[^\p{L}\p{N} _.\-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 64);
  return { family: family || "Font", weight, italic: /italic|oblique/.test(style) };
}

/** The setFont op for an uploaded file, or null if the id/hash would be refused. */
export function addFontOp(family: string, weight: string, italic: boolean, assetHash: string): { font: FontLite; op: Op } {
  const font: FontLite = { id: uuid(), family: family.trim(), weight, style: italic ? "italic" : "normal", assetHash };
  return { font, op: makeSetFontOp(font) };
}
