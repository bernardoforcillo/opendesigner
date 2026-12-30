import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { deletePageAllowed, masterFieldsValid, regularPages } from "@/store/masters";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import type { PageLite } from "@/store/types";
import { keepCopiesOps, noteKeptCopies } from "@/tools/keepCopies";
import { keepStoryOps } from "@/tools/keepStory";
import { anchoredGone, keepAnchoredOps } from "@/tools/anchoredCopies";
import { makeDeleteOp, makeDeletePageOp, makeRenamePageOp, makeUpdatePageOp } from "@/tools/ops";
import { detachMasterOps } from "@/tools/pageOps";

// WHAT CAN BE DONE TO A PAGE, for every list of pages (the pages above the layers, the Pages panel of a book, the
// command palette). One gesture each, so one undo step each.

function submit(ops: Op[]): void {
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

/** The last page stays: a document without pages has nowhere to draw. Masters are not counted, and can all go. */
export const canDeletePage = (pages: readonly PageLite[], id: string | null | undefined): boolean =>
  pages.some((p) => p.id === id) && regularPages(pages, id!).length > 0;

/**
 * Deletes a page with what is on it. The pages that applied a master let go of it first, and the copies of the
 * components drawn there stay as ordinary layers (tools/keepCopies.ts), and a text that runs on to other pages
 * stays on them (tools/keepStory.ts) with its pictures (tools/anchoredCopies.ts). With the page on screen gone, its
 * neighbour is shown: the next one, or the one before the last.
 */
export function deletePage(id: string | null | undefined): boolean {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || !id || store.gesture || !canDeletePage(scene.pages, id)) return false;
  const detach = detachMasterOps(scene.pages, id);
  if (detach.length === 0 && !deletePageAllowed(scene.pages, id)) return false;
  if (store.currentPageId === id) {
    const page = scene.pages.find((p) => p.id === id)!;
    const same = scene.pages.filter((p) => !!p.isMaster === !!page.isMaster);
    const at = same.indexOf(page);
    const next = same[at + 1] ?? same[at - 1] ?? regularPages(scene.pages, id)[0];
    if (next) store.setCurrentPage(next.id);
  }
  const roots = childrenOf(scene, id).map((n) => n.id);
  const kept = keepCopiesOps(scene, roots);
  submit([...kept.ops, ...keepStoryOps(scene, roots), ...keepAnchoredOps(scene, id), ...anchoredGone(scene, roots).map(makeDeleteOp), ...detach, makeDeletePageOp(id)]);
  noteKeptCopies(kept.copies);
  return true;
}

/** Nothing is sent for an empty name or the same one. */
export function renamePage(id: string, raw: string): void {
  const name = raw.trim();
  const page = useScene.getState().scene?.pages.find((p) => p.id === id);
  if (page && name !== "" && name !== page.name) submit([makeRenamePageOp(id, name)]);
}

/** The master of a page (`masterId`), of its left-hand version (`leftMasterId`), or the one a master is based on. "" = none. */
export function setPageMaster(id: string, masterId: string, field: "masterId" | "leftMasterId" = "masterId"): void {
  const page = useScene.getState().scene?.pages.find((p) => p.id === id);
  if (page && (page[field] ?? "") !== masterId) submit([makeUpdatePageOp({ ...page, [field]: masterId || undefined })]);
}

/** The masters a page can apply, or that a master can be based on (never itself, nor one based on it). */
export const mastersFor = (pages: readonly PageLite[], page: PageLite): PageLite[] =>
  pages.filter((m) => m.isMaster && m.id !== page.id && (!page.isMaster || masterFieldsValid(pages, { ...page, masterId: m.id })));
