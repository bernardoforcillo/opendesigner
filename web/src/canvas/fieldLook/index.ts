import { cssColor, cssRgba } from "@/renderer/canvasRenderer";
import { lineHeightOf, overlayStyle } from "@/renderer/text";
import { resolveNode } from "@/store/variables";
import type { NodeLite, SceneState, TextStyleLite } from "@/store/types";

/** How a text looks in the field it is typed in, in document units. */
export interface FieldLook {
  style: TextStyleLite | undefined;
  lineHeight: number;
  /** CSS colour of the letters. */
  color: string;
}

// A LONG TEXT keeps its look from one key to the next: one letter does not change what most of a book is set in, and
// asking a novel's three thousand paragraphs at each took 8 ms. Any change to what the look is made of asks again.
const LONG = 20_000;
let last: { scene: SceneState; node: NodeLite; look: FieldLook } | null = null;
const sameLook = (a: { scene: SceneState; node: NodeLite }, scene: SceneState, n: NodeLite): boolean =>
  // Only from one key to the next: a text opened again, with the words it had, is asked afresh.
  a.node.id === n.id && a.node.text?.content !== n.text?.content && a.node.text?.style === n.text?.style && a.node.textStyleId === n.textStyleId && a.node.bindings === n.bindings && a.node.fills === n.fills
  && a.node.text?.runs?.length === n.text?.runs?.length && a.node.text?.paragraphStyles?.length === n.text?.paragraphStyles?.length
  && a.scene.textStyles === scene.textStyles && a.scene.settings === scene.settings && a.scene.variables === scene.variables;

const memo = new WeakMap<SceneState, { node: NodeLite; look: FieldLook }>();

/**
 * THE LOOK OF THE TYPING FIELD: the text as it is drawn, not as it is stored. A shared style, a paragraph style, a
 * variable and the baseline grid all change what is on the page, and a field that read the text's own values typed
 * a 32 px heading at 16, and a book's lines closer than they are printed.
 *
 * A field has one look and a text may have several: it takes the one most of its characters are in.
 */
export function fieldLook(scene: SceneState, node: NodeLite): FieldLook {
  const hit = memo.get(scene);
  if (hit && hit.node === node) return hit.look;
  if ((node.text?.content.length ?? 0) > LONG && last && sameLook(last, scene, node)) {
    memo.set(scene, { node, look: last.look });
    return last.look;
  }
  const shown = resolveNode(scene, node);
  let style = shown.text?.style;
  let step = 0;
  const rich = shown.text?.rich;
  if (shown.text && rich) {
    const content = shown.text.content;
    const count = new Map<number, number>(); // the first paragraph of each look -> its characters
    const first = new Map<TextStyleLite, number>();
    content.split("\n").forEach((para, i) => {
      const p = rich.paragraphs[i];
      if (!p) return;
      let at = first.get(p.style);
      if (at === undefined) first.set(p.style, (at = i));
      count.set(at, (count.get(at) ?? 0) + para.length + 1);
    });
    let most = -1;
    for (const [at, n] of count) if (most < 0 || n > count.get(most)!) most = at;
    const main = rich.paragraphs[most];
    if (main) {
      style = main.style;
      if (main.alignToGrid && rich.grid) step = rich.grid.increment;
    }
    // Bold or italic over the whole text is its look too.
    const whole = rich.runs.find((r) => r.start <= 0 && r.end >= content.length);
    if (whole && style && content !== "") style = overlayStyle(style, whole.style);
  }
  const natural = lineHeightOf(style);
  const look = {
    style,
    lineHeight: step > 0 ? Math.ceil(natural / step - 1e-6) * step : natural,
    color: style?.color ? cssRgba(style.color) : cssColor(shown),
  };
  memo.set(scene, { node, look });
  last = { scene, node, look };
  return look;
}
