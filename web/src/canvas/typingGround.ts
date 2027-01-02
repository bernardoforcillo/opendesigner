import { fieldLook } from "@/canvas/fieldLook";
import { pictureTone } from "@/canvas/pictureTone";
import { META_COLUMNS } from "@/store/columns";
import { deltaOf, recordDelta } from "@/store/sceneDelta";
import { isThreaded } from "@/store/threads";
import { bySiblingOrder, childrenOf } from "@/store/tree";
import { resolveNode } from "@/store/variables";
import { themeColors } from "@/renderer/themeColors";
import type { FillLite, NodeLite, SceneState } from "@/store/types";

// WHAT IS BEHIND A TEXT WHILE IT IS TYPED. Asked by the typing field (TextEditorOverlay) and by the draw loop
// (EditorPage), which must give the same answer.

const luminance = (r: number, g: number, b: number) => {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

type Placed = Pick<NodeLite, "id" | "parentId" | "orderKey" | "x" | "y" | "width" | "height">;

interface Backdrop { node: NodeLite; fill?: FillLite; /** One colour, and not a gradient, an image or half see-through. */ flat: boolean; /** The text's centre in `node`. */ x: number; y: number }
const isFlat = (f: FillLite) => !f.gradient && !f.image && !f.mesh && f.a >= 1;

// What is PAINTED BEHIND the text: the nearest layer under the text's centre
// with a fill, or a picture -- an earlier sibling, else the container, and so on up. null when nothing is (bare page).
// Rotation is ignored: this is a colour for a field, not a hit test.
function backdropOf(scene: SceneState, node: Placed): Backdrop | null {
  let cx = node.x + node.width / 2, cy = node.y + node.height / 2;
  let below: Placed = node;
  for (let depth = 0; depth < 32; depth++) {
    const under = childrenOf(scene, below.parentId).filter((n) => n.id !== below.id && bySiblingOrder(n, below) < 0).reverse();
    for (const n of under) {
      if (n.visible === false || n.kind === "text" || (n.opacity ?? 1) < 1) continue;
      if (cx < n.x || cx > n.x + n.width || cy < n.y || cy > n.y + n.height) continue;
      const f = resolveNode(scene, n).fills[0];
      if (n.kind === "image") return { node: n, flat: false, x: cx - n.x, y: cy - n.y };
      if (!f) continue; // an unfilled outline or an empty frame shows what is under it
      return { node: n, fill: f, flat: isFlat(f), x: cx - n.x, y: cy - n.y };
    }
    const parent = scene.nodes.at(below.parentId);
    if (!parent) return null;
    const f = resolveNode(scene, parent).fills[0];
    if (f && parent.kind !== "group") return { node: parent, fill: f, flat: isFlat(f), x: cx, y: cy };
    cx += parent.x; cy += parent.y;
    below = parent;
  }
  return null;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const channels = (css: string) => /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css);

/** An opaque ground a text of colour `css` can be read on: white, or near-black under a light text. */
export function fieldGround(css: string): string {
  const m = channels(css);
  return m && luminance(+m[1] / 255, +m[2] / 255, +m[3] / 255) > 0.5 ? "#1f1f1f" : "#ffffff";
}

/**
 * The ground of the field a text is typed in, or null for none: the text is typed over the artwork, and the
 * canvas leaves it out (`withoutTyped`). That is where it reads on the colour behind it, or where a
 * picture is behind it and what one sees is what one gets. A text that shares its words with other frames (a story,
 * columns) keeps a ground: its pieces are drawn by several nodes. So does one on the bare page or canvas, where
 * nothing says what is behind.
 */
export function typingGround(scene: SceneState, node: NodeLite): string | null {
  const css = fieldLook(scene, node).color;
  if (isThreaded(scene, node.id) || node.meta?.[META_COLUMNS] !== undefined) return fieldGround(css);
  const behind = backdropOf(scene, node), m = channels(css);
  if (behind === null || !m) return fieldGround(css);
  if (!behind.flat) return null;
  return contrast(luminance(+m[1] / 255, +m[2] / 255, +m[3] / 255), luminance(behind.fill!.r, behind.fill!.g, behind.fill!.b)) >= 3 ? null : fieldGround(css);
}

interface Ink { r: number; g: number; b: number; a: number }
const BLACK = { r: 0, g: 0, b: 0, a: 1 }, WHITE = { r: 1, g: 1, b: 1, a: 1 };
// Reads on white, on the light canvas and on the dark one (3.7:1 or more each): the ground here is the editor's, and
// the next person, or the same one in the evening, may see the other theme.
const BOTH = { r: 0.45, g: 0.48, b: 0.52, a: 1 };

/**
 * The colour a new text or line is born with: `dark` (black), unless that could not be read where it is put. Typing hid it, since the
 * field has a ground of its own, and the words vanished at the first click elsewhere.
 */
export function newInkColor(scene: SceneState, at: Placed, dark: Ink = BLACK): Ink {
  const behind = backdropOf(scene, at);
  const tone = behind && (behind.flat ? behind.fill! : pictureTone(scene.id, behind.node, behind.fill, behind.x, behind.y));
  // On a picture, which is not one colour, the one of the two that reads better.
  if (tone) return contrast(0, luminance(tone.r, tone.g, tone.b)) >= (behind.flat ? 3 : 4.6) ? dark : WHITE;
  if (behind) return dark;
  let top = at.parentId;
  for (let n = scene.nodes.at(top), i = 0; n && i < 64; n = scene.nodes.at(top), i++) top = n.parentId;
  const page = scene.pages.find((p) => p.id === top);
  // A page with a size is white paper; any other shows the editor's own canvas.
  return page?.width && page.height ? dark : themeColors().dark ? BOTH : dark;
}

let memo: { scene: SceneState; id: string; out: SceneState } | null = null;

/**
 * The scene the canvas draws while `editingId` is being typed: without that text when its field is see-through.
 * `scene` is the drawn scene, `raw` the document's, which the field reads too: the two must agree, or the text
 * would be seen twice or not at all. The same scene gives the same result, so an idle canvas stays idle.
 */
export function withoutTyped(scene: SceneState, raw: SceneState | null, editingId: string | null): SceneState {
  const edited = editingId ? raw?.nodes.at(editingId) : undefined;
  const n = editingId ? scene.nodes.at(editingId) : undefined;
  if (!raw || !edited || !n?.text || typingGround(raw, edited) !== null) return scene;
  if (memo && memo.scene === scene && memo.id === n.id) return memo.out;
  const out = { ...scene, nodes: scene.nodes.set(n.id, { ...n, text: { ...n.text, content: "", rich: undefined } }) };
  // A key typed changes one node: said here, so the renderer need not compare the whole document at each one.
  const step = deltaOf(scene);
  if (memo && memo.id === n.id && step?.prev === memo.scene) recordDelta(out, memo.out, [...step.changed, n.id]);
  else recordDelta(out, scene, [n.id]);
  memo = { scene, id: n.id, out };
  return out;
}
