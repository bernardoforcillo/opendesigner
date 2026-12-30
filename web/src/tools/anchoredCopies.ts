import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { anchorsOf } from "@/store/anchored";
import { pageOf } from "@/store/footnotes";
import { orderKeyBetween } from "@/store/orderKey";
import { tokensOf } from "@/store/textTokens";
import { chainsOf } from "@/store/threads";
import { childrenOf, subtreeOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { makeReparentOp } from "@/tools/ops";

// AN ANCHORED OBJECT GOES WITH ITS TEXT. The text names it by a marker with its id, and it may be stored on any page,
// whatever page it is drawn on (store/anchored.ts). So whoever copies or deletes a text or a page has to look after it:
//  - a copy of the text names the copy of the object. Naming the original, it took the object away from the first text;
//  - deleting the text deletes the object, which would turn up on the page it is stored on;
//  - deleting the page it is stored on leaves it to the text that goes on: the pictures of a Word file are all stored
//    on the first page of the book, and went with it.

/** `nodes` and the objects anchored in their texts, with what is in them. */
export function withAnchored(scene: SceneState, nodes: readonly NodeLite[]): NodeLite[] {
  const out = [...nodes];
  const seen = new Set(out.map((n) => n.id));
  for (let i = 0; i < out.length; i++) { // an anchored group may hold a text with objects of its own
    if (out[i].kind !== "text" || !out[i].text?.content.includes("[@")) continue;
    for (const a of anchorsOf(scene, out[i])) {
      for (const n of subtreeOf(scene, a.node.id)) if (!seen.has(n.id)) { seen.add(n.id); out.push(n); }
    }
  }
  return out;
}

/** The copied node an anchor marker names, by the start of its id. */
function copied(ref: string, copyOf: ReadonlyMap<string, string>): string | undefined {
  const found = copyOf.has(ref) ? [ref] : [...copyOf.keys()].filter((id) => id.startsWith(ref));
  return found.length === 1 ? found[0] : undefined;
}

/**
 * `n` with the markers of the objects in `copyOf` (old id to new id) naming the copies. A new marker is as long as the
 * old one, so that styles, which are set by position in the text, stay on their words.
 */
export function remapAnchors(n: NodeLite, copyOf: ReadonlyMap<string, string>): NodeLite {
  if (!n.text?.content.includes("[@")) return n;
  let content = n.text.content;
  for (const t of tokensOf(content)) {
    if (t.kind !== "anchor") continue;
    const old = copied(t.text, copyOf), fresh = old && copyOf.get(old)!.slice(0, t.text.length);
    if (fresh?.length === t.text.length) content = content.slice(0, t.at) + `[@${fresh}]` + content.slice(t.end);
  }
  return content === n.text.content ? n : { ...n, text: { ...n.text, content } };
}

/** The objects among `nodes` that a text among them places. */
export function anchoredAmong(nodes: readonly NodeLite[]): Set<string> {
  const ids = new Map(nodes.map((n) => [n.id, n.id]));
  const out = new Set<string>();
  for (const n of nodes) {
    if (!n.text?.content.includes("[@")) continue;
    for (const t of tokensOf(n.text.content)) {
      const id = t.kind === "anchor" ? copied(t.text, ids) : undefined;
      if (id && id !== n.id) out.add(id);
    }
  }
  return out;
}

/** Each object anchored in a text, with a frame its story keeps once `gone` is deleted (null: the story goes too). */
function heldAfter(scene: SceneState, gone: ReadonlySet<string>): Map<string, NodeLite | null> {
  const out = new Map<string, NodeLite | null>();
  const texts = [...scene.nodes.values()].filter((n) => n.kind === "text" && n.text?.content.includes("[@"));
  if (texts.length === 0) return out;
  const chains = new Map(chainsOf(scene).map((c) => [c[0].id, c]));
  for (const t of texts) {
    const left = (chains.get(t.id) ?? [t]).find((f) => !gone.has(f.id)) ?? null;
    for (const a of anchorsOf(scene, t)) out.set(a.node.id, out.get(a.node.id) ?? left);
  }
  return out;
}

const subtreesOf = (scene: SceneState, ids: readonly string[]) => new Set(ids.flatMap((id) => subtreeOf(scene, id).map((n) => n.id)));

/** The objects anchored only in texts that go with `ids`, and that are not in `ids` themselves. */
export function anchoredGone(scene: SceneState, ids: readonly string[]): string[] {
  const gone = subtreesOf(scene, ids);
  return [...heldAfter(scene, gone)].filter(([id, left]) => left === null && !gone.has(id)).map(([id]) => id);
}

/** The ops, to send BEFORE deleting page `pageId`, that move the objects stored on it to the page their text goes on to. */
export function keepAnchoredOps(scene: SceneState, pageId: string): Op[] {
  const gone = subtreesOf(scene, childrenOf(scene, pageId).map((n) => n.id));
  const last = new Map<string, string | null>();
  const ops: Op[] = [];
  for (const [id, left] of heldAfter(scene, gone)) {
    if (!left || scene.nodes.get(id)?.parentId !== pageId) continue;
    const page = pageOf(scene, left);
    const key = orderKeyBetween(last.get(page) ?? childrenOf(scene, page).at(-1)?.orderKey ?? null, null);
    last.set(page, key);
    ops.push(makeReparentOp(id, page, key));
  }
  return ops;
}
