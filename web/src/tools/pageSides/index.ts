import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { pageTextArea } from "@/store/docSettings";
import { isLeftPage } from "@/store/masters";
import { childrenOf } from "@/store/tree";
import type { SceneState } from "@/store/types";
import { makeSetPropsOp } from "@/tools/ops";

// PAGES THAT CHANGE SIDE. In a book with facing pages, one page more or less turns every page after it from a right-hand
// one into a left-hand one. Their margins swap by themselves; what fills the text area has to go with them.

/**
 * The ops that put back on its page's text area every text that sat on it, on the pages whose side differs between
 * `before` and `after`. `copyOf`: for a page made as a copy, the page it was copied from.
 */
export function reseatOps(before: SceneState, after: SceneState, copyOf: Readonly<Record<string, string>> = {}): Op[] {
  if (!before.settings?.facingPages && !after.settings?.facingPages) return [];
  return after.pages.flatMap((page) => {
    const source = before.pages.find((p) => p.id === (copyOf[page.id] ?? page.id));
    if (!source || page.isMaster || (page.width ?? 0) <= 0) return [];
    const was = pageTextArea(source, isLeftPage(before, source)), is = pageTextArea(page, isLeftPage(after, page));
    if (was.x === is.x) return [];
    return childrenOf(after, page.id).filter((n) => n.kind === "text" && !n.fromMaster && Math.abs(n.x - was.x) < 0.01 && Math.abs(n.width - was.width) < 0.01)
      .map((n) => makeSetPropsOp(n.id, { x: is.x }, ["x"]));
  });
}

/** `ops`, which change the order or the number of the pages, and what puts the texts back on their margins: one gesture. */
export function withReseat(scene: SceneState, ops: Op[], copyOf?: Readonly<Record<string, string>>): Op[] {
  return ops.length === 0 ? ops : [...ops, ...reseatOps(scene, ops.reduce(applyOp, scene), copyOf)];
}
