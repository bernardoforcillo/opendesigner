import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { canWrite, useAccess } from "@/rpc/access";
import { childrenOf } from "@/store/tree";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { arrangeSelection } from "@/tools/arrange";
import { effectiveStyle, styleOps } from "@/ui/typographyOps";
import { withTextBoxes } from "@/ui/textBox";
import { makeSetPropsOp } from "@/tools/ops";
import { cellOf, readTable } from "@/tools/tableOps";

// THE KEYS EVERY DESIGN EDITOR ANSWERS on a selection: the arrows nudge it, Ctrl/Cmd+A selects what is on the
// page, Escape lets it go. Pure functions for what changes, and one handler the select tool calls first.

/** How far one arrow press moves the selection, and how far with Shift. */
export const NUDGE = 1;
export const BIG_NUDGE = 10;

const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};

/**
 * The ops that move the selected nodes by (dx, dy). A node whose ancestor is selected too is skipped: it
 * moves with the ancestor, and moving it again would move it twice. Locked nodes stay put.
 */
export function nudgeOps(scene: SceneState, selection: readonly string[], dx: number, dy: number): Op[] {
  const chosen = new Set(selection);
  const ops: Op[] = [];
  for (const id of selection) {
    const n = scene.nodes.at(id);
    if (!n || n.locked || cellOf(scene, id) !== null) continue; // a table's cell stays in its table
    let up = n.parentId, inside = false;
    while (up && scene.nodes.has(up)) {
      if (chosen.has(up)) { inside = true; break; }
      up = scene.nodes.at(up)!.parentId;
    }
    if (inside) continue;
    // Only the coordinate that moves is written. A nudge to the right that also restated y would take back
    // what someone else, nudging the same layer down at that moment, had just done.
    const props: { x?: number; y?: number } = {};
    const mask: ("x" | "y")[] = [];
    if (dx !== 0) { props.x = n.x + dx; mask.push("x"); }
    if (dy !== 0) { props.y = n.y + dy; mask.push("y"); }
    if (mask.length > 0) ops.push(makeSetPropsOp(id, props, mask));
  }
  return ops;
}

/**
 * What "select all" selects: the objects placed directly on the page, those that can be picked. With a
 * selection that sits inside one container (a screen, a group), it is that container's objects instead:
 * someone working inside a screen means "everything in here", not every screen of the page.
 */
export function selectAllIds(scene: SceneState, pageId: string | null, selection: readonly string[] = []): string[] {
  const page = pageId ?? scene.pages[0]?.id ?? "";
  const parents = new Set(selection.map((id) => scene.nodes.at(id)?.parentId).filter((p) => p !== undefined));
  const [only] = parents;
  const within = parents.size === 1 && only !== page && scene.nodes.has(only!) ? only! : page;
  return [...scene.nodes.values()].filter((n) => n.parentId === within && n.visible && !n.locked).map((n) => n.id);
}

/** Hides the selection, or shows it again when all of it is hidden. One undoable step; false when nothing changed. */
export function toggleSelectionVisible(): boolean {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || store.gesture) return false;
  const nodes = store.selection.map((id) => scene.nodes.at(id)).filter((n) => n !== undefined);
  if (nodes.length === 0) return false;
  const show = nodes.every((n) => !n.visible);
  store.beginGesture();
  store.endGesture(nodes.filter((n) => n.visible !== show).map((n) => makeSetPropsOp(n.id, { visible: show }, ["visible"])));
  return true;
}

/** The keyboard is on the canvas, not on a control that has its own use for arrows (a tab list, a tree). */
function onCanvas(e: KeyboardEvent): boolean {
  const el = e.target instanceof Element ? e.target : null;
  return el === null || el === document.body || el.tagName === "CANVAS" || document.activeElement === document.body;
}

/**
 * Handles one key if it is one of these. true = handled, and the caller stops. `idle` is whether no drag is
 * in progress: a nudge in the middle of a drag would be written into the drag's own gesture.
 */
export function handleSelectionKey(e: KeyboardEvent, idle: boolean): boolean {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || !onCanvas(e)) return false;
  const mod = e.ctrlKey || e.metaKey;
  // A link that cannot edit keeps the keys that select (select all, Enter, Shift+Enter, Escape). The ones that
  // change the document do nothing for it, instead of trying and being refused.
  const writable = canWrite(useAccess.getState().role);

  const dir = ARROWS[e.key];
  if (dir && !mod && !e.altKey) {
    if (!writable || store.selection.length === 0 || !idle || store.gesture) return false;
    const step = e.shiftKey ? BIG_NUDGE : NUDGE;
    const ops = nudgeOps(scene, store.selection, dir.x * step, dir.y * step);
    if (ops.length === 0) return false;
    e.preventDefault(); // no page scroll
    store.beginGesture();
    store.endGesture(ops);
    return true;
  }
  if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a") {
    e.preventDefault(); // the browser would select the text of the whole interface
    if (idle && !store.gesture) store.setSelection(selectAllIds(scene, store.currentPageId, store.selection));
    return true;
  }
  // Ctrl/Cmd+] and +[ move the selection one step up or down the stack; with Shift, all the way. By `code`:
  // on many keyboards the brackets sit behind AltGr and `key` is something else.
  if (mod && !e.altKey && (e.code === "BracketRight" || e.code === "BracketLeft")) {
    e.preventDefault();
    const up = e.code === "BracketRight";
    if (writable && idle && !store.gesture) arrangeSelection(e.shiftKey ? (up ? "front" : "back") : (up ? "forward" : "backward"));
    return true;
  }
  // Ctrl/Cmd+Shift+H hides the selection, or shows it again when all of it is hidden (it stays selected, so
  // the same key brings it back). One step for the whole selection.
  if (mod && e.shiftKey && !e.altKey && e.code === "KeyH") {
    e.preventDefault(); // the browser's history
    if (writable && idle) toggleSelectionVisible();
    return true;
  }
  // Shift+Enter goes UP: the container the whole selection sits in. (Enter, below, goes down.)
  if (e.key === "Enter" && !mod && !e.altKey && e.shiftKey && idle && !store.gesture && store.selection.length > 0) {
    const parents = new Set(store.selection.map((id) => scene.nodes.at(id)?.parentId));
    const parent = parents.size === 1 ? scene.nodes.at([...parents][0] ?? "") : undefined;
    if (!parent) return false; // already at the top of the page, or spread over several containers
    e.preventDefault();
    store.setSelection([parent.id]);
    return true;
  }
  // Enter on a single selected text opens it for typing, as a double click does; on a container it selects
  // what is inside, one level down.
  if (e.key === "Enter" && !mod && !e.altKey && !e.shiftKey && idle && !store.gesture && store.selection.length === 1) {
    const n = scene.nodes.at(store.selection[0]);
    if (n?.kind === "text" && !n.locked) {
      e.preventDefault(); // or the Enter lands in the field that is about to open
      store.beginTextEditing(n.id);
      return true;
    }
    // On a TABLE it opens the first cell: from there Tab and the arrows go through the rest. Selecting every
    // box and text inside it, as for any other group, gave the keyboard nothing to do next.
    const table = n ? readTable(scene, n.id) : null;
    const first = table ? [...table.cells.values()].find((c) => c.text && !c.text.locked)?.text : undefined;
    if (first) {
      e.preventDefault();
      store.setSelection([first.id]);
      store.beginTextEditing(first.id);
      return true;
    }
    const inside = n ? childrenOf(scene, n.id).filter((c) => c.visible !== false && !c.locked) : [];
    if (inside.length === 0) return false;
    e.preventDefault();
    store.setSelection(inside.map((c) => c.id));
    return true;
  }
  // Ctrl/Cmd+B and +I on selected texts: bold and italic for the whole layer, off again when all of them
  // already are. (Inside an open text the field has the keys; this is for the layer as a whole.)
  if (mod && !e.altKey && !e.shiftKey && (e.code === "KeyB" || e.code === "KeyI")) {
    const ids = store.selection.filter((id) => scene.nodes.at(id)?.kind === "text");
    if (ids.length === 0 || !idle || store.gesture) return false;
    e.preventDefault(); // bookmarks, page info
    if (!writable) return true;
    const styles = ids.map((id) => effectiveStyle(scene, scene.nodes.at(id)!));
    const ops = e.code === "KeyB"
      ? styleOps(scene, ids, { fontWeight: styles.every((st) => Number(st?.fontWeight) >= 600) ? "400" : "700" })
      : styleOps(scene, ids, { italic: !styles.every((st) => st?.italic === true) });
    if (ops.length === 0) return true;
    store.beginGesture();
    store.endGesture(withTextBoxes(scene, ops));
    return true;
  }
  if (e.key === "Escape" && idle && !store.gesture && store.selection.length > 0) {
    store.setSelection([]);
    return true;
  }
  return false;
}
