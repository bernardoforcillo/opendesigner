import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { deletePageAllowed, masterFieldsValid, regularPages } from "@/store/masters";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import type { PageLite } from "@/store/types";
import { keepCopiesOps, noteKeptCopies } from "@/tools/keepCopies";
import { keepStoryOps } from "@/tools/keepStory";
import { anchoredGone, keepAnchoredOps } from "@/tools/anchoredCopies";
import { setupOf } from "@/store/docSettings";
import { makeCreatePageWithMasterOp, makeDeleteOp, makeDeletePageOp, makeMovePageOp, makeRenamePageOp, makeUpdatePageOp, uuid } from "@/tools/ops";
import { withReseat } from "@/tools/pageSides";
import { detachMasterOps, duplicatePageOps, movePageBy } from "@/tools/pageOps";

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
  submit(withReseat(scene, [...kept.ops, ...keepStoryOps(scene, roots), ...keepAnchoredOps(scene, id), ...anchoredGone(scene, roots).map(makeDeleteOp), ...detach, makeDeletePageOp(id)]));
  noteKeptCopies(kept.copies);
  return true;
}

/**
 * The page a new one is made like: the one on screen. From a cover, with no margins and no master, it is the next page
 * of the same size that has them: the page after a cover is not another cover.
 */
function modelPage(pages: readonly PageLite[], current: PageLite | undefined): PageLite | undefined {
  const dressed = (p: PageLite) => !!(p.masterId || p.leftMasterId || p.marginTop || p.marginRight || p.marginBottom || p.marginLeft);
  if (!current || current.isMaster || dressed(current)) return current;
  return pages.slice(pages.indexOf(current) + 1).find((p) => !p.isMaster && dressed(p) && p.width === current.width && p.height === current.height) ?? current;
}

/**
 * Adds a page like the one on screen (its size, margins and masters) right after it, or a master, and shows it. It went
 * to the end of the book, and a page for the contents had to be walked back to the cover one place at a time.
 * Pages without a sheet are not read in a row (the areas of an app): there a new one is the last of the list.
 */
export function addPage(master = false): void {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || store.gesture) return;
  const shown = scene.pages.find((p) => p.id === store.currentPageId) ?? scene.pages[0];
  const like = master ? shown : modelPage(scene.pages, shown);
  const count = scene.pages.filter((p) => !!p.isMaster === master).length;
  const id = uuid();
  const make = makeCreatePageWithMasterOp(id, master ? `${String.fromCharCode(65 + (count % 26))}-Master` : `Page ${count + 1}`, {
    ...setupOf(like), ...(master ? { isMaster: true } : like && !like.isMaster ? { masterId: like.masterId, leftMasterId: like.leftMasterId } : {}),
  });
  const at = master || !shown?.width || shown.isMaster ? -1 : scene.pages.indexOf(shown) + 1;
  submit(at > 0 && scene.pages.slice(at).some((p) => !p.isMaster) ? withReseat(scene, [make, makeMovePageOp(id, at)]) : [make]);
  store.setCurrentPage(id);
}

/** Copies a page (the one on screen without an id) with all that is on it, puts the copy after it and shows it. */
export function duplicatePage(pageId?: string): void {
  const store = useScene.getState();
  const scene = store.scene;
  const page = scene?.pages.find((p) => p.id === (pageId ?? store.currentPageId)) ?? scene?.pages[0];
  if (!scene || !page || store.gesture) return;
  const id = uuid();
  submit(withReseat(scene, duplicatePageOps(scene, page.id, id), { [id]: page.id }));
  store.setCurrentPage(id);
}

/** Can the page go `delta` places along, among the pages of its kind? */
export const canMovePage = (pages: readonly PageLite[], id: string | undefined, delta: number): boolean =>
  id !== undefined && movePageBy(pages, id, delta).length > 0;

/** Moves a page `delta` places among the pages of its kind; what stands on it keeps to its side of the spread. */
export function movePage(id: string, delta: number): void {
  const store = useScene.getState();
  if (!store.scene || store.gesture || !canMovePage(store.scene.pages, id, delta)) return;
  submit(withReseat(store.scene, movePageBy(store.scene.pages, id, delta)));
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
