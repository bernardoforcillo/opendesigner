import { withMeta } from "@/flow/meta";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { META_COLUMNS, META_GUTTER } from "@/store/columns";
import { chainsOf, META_NEXT } from "@/store/threads";
import { subtreeOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { makeSetPropsOp, makeSetTextOp } from "@/tools/ops";

// DELETING A FRAME OF A STORY KEEPS THE STORY. The whole text of a chain lives in its first frame, so deleting that
// frame, or its page, emptied every page after it: a chapter was gone with its opening page. And a frame deleted in
// the middle broke the link, leaving the ones after it blank. As in every layout program the text stays, and flows
// through the frames that are left. Deleting them all deletes the text.

/** The ops, to send BEFORE deleting `ids` (nodes, with their subtrees), that hand their stories to the frames left. */
export function keepStoryOps(scene: SceneState, ids: readonly string[]): Op[] {
  const gone = new Set(ids.flatMap((id) => subtreeOf(scene, id).map((n) => n.id)));
  const ops: Op[] = [];
  for (const chain of chainsOf(scene)) {
    const left = chain.filter((n) => !gone.has(n.id));
    if (left.length === 0 || left.length === chain.length) continue;
    const head = chain[0]!;
    left.forEach((n, i) => {
      let next: NodeLite = { ...n, meta: withMeta(n, META_NEXT, left[i + 1]?.id ?? "") };
      if (i === 0 && n.id !== head.id) {
        const { content, style, paragraphStyles = [], runs = [] } = head.text!;
        ops.push(makeSetTextOp(n.id, content, style, { paragraphStyles, runs }));
        // The columns are the first frame's: they are the story's.
        for (const key of [META_COLUMNS, META_GUTTER]) next = { ...next, meta: withMeta(next, key, head.meta?.[key] ?? "") };
      }
      if (JSON.stringify(next.meta ?? {}) !== JSON.stringify(n.meta ?? {})) ops.push(makeSetPropsOp(n.id, { meta: next.meta ?? {} }, ["meta"]));
    });
  }
  return ops;
}
