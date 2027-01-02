import { layerDisplayName, layerLabel } from "@/store/layerName";
import { fold } from "@/store/fold";
import { cellOf, readTable, removeInOneStep } from "@/tools/tableOps";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/i18n";
import { Button, GridList, GridListItem, ListLayout, Virtualizer } from "react-aria-components";
import { EmptyState, Icon, IconButton, cls, type IconName } from "@/ui/ds";
import type { Selection } from "react-aria-components";
import { useRenameLayer } from "@/store/renameLayer";
import { useScene } from "@/store/store";
import { orderKeyBetween } from "@/store/orderKey";
import { ancestorsOf, childIndexOf, childrenOf, isAncestorOf, subtreeOf, topmostOf } from "@/store/tree";
import { showsItselfIn } from "@/store/instanceOps";
import { reparentInPlaceOps } from "@/tools/reparentInPlace";
import { sceneIndexOf } from "@/renderer/sceneIndex";
import { makeReparentOp, makeSetPropsOp } from "@/tools/ops";
import { applyOp } from "@/store/applyOp";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { canWrite, useAccess } from "@/rpc/access";
import { runZoom } from "@/canvas/zoomCommands";
import { openContextMenu } from "@/ui/contextMenuItems";
import type { NodeLite, SceneState } from "@/store/types";

// LAYERS PANEL — TREE of the current page, with selection, visibility,
// deletion, rename and drag to reorder/reparent (Task 7/8 + nesting
// track).
//
// The two-way sync with the canvas selection is not a SEPARATE
// mechanism: `selectedKeys` is read here from the SAME store that
// selectTool writes (store.selection), and `onSelectionChange` writes there with the
// SAME store.setSelection that selectTool calls. A single state, two
// writers -- nothing to keep in sync by hand between canvas and panel.
//
// The tree shows ONLY the current page (store.currentPageId, view state
// like camera and selection): it is the same choice as the renderer, which draws only the
// roots of that page (canvasRenderer.ts::rootsOf). Changing page changes
// the tree, with no op on the wire.
//
// The expansion of containers is local VIEW state (like the camera), not an
// undo entry: it lives in this component and does not travel on the wire. The drag instead
// DOES -- reordering among siblings and reparenting are document edits -- and
// follows the usual rule: one drop = one gesture = one op = one undo entry.

// A CONTAINER takes children and shows them as a subtree: group and frame. The
// page is the root container, but it is not a NodeLite (it is not a row
// of the tree). Only containers are reparenting targets and only they
// expand/collapse: dropping "inside" an empty rect means reordering next to
// it, not entering it.
function isContainer(n: NodeLite): boolean {
  return n.kind === "group" || n.kind === "frame";
}

// A row of the flattened tree: the node, its depth (0 = page root)
// and the expansion state. The tree is RENDERED as a flat list of visible
// rows -- react-aria-components GridList wants a flat collection,
// and flattening here (instead of nesting <GridList> inside <GridList>) keeps
// selection, keyboard navigation and the shift-click anchor all in a
// single collection.
export interface LayerRow {
  id: string;
  node: NodeLite;
  depth: number;
  container: boolean;
  hasChildren: boolean;
  expanded: boolean;
}

// The page's tree in PRE-ORDER, descending only into expanded containers. Each
// level of siblings is in REVERSE draw order -- foreground on top,
// like the old flat list -- so childrenOf (ascending,
// background→foreground) is walked backwards.
//
// A `seen` as in tree.ts::subtreeOf: a malformed document (a node that is its
// own child) must not send the recursion to infinity.
//
// `children` is the children-by-parent index (the same list childrenOf would give,
// already sorted): built ONCE instead of scanning the whole scene for
// each row -- with 20,000 nodes the rows were 20,000 scans of 20,000, that is
// 46 seconds to OPEN the document.
export function visibleRows(
  scene: SceneState,
  pageId: string,
  collapsed: ReadonlySet<string> | ((id: string) => boolean),
  children: ReadonlyMap<string, NodeLite[]> = childIndexOf(scene),
): LayerRow[] {
  const isCollapsed = typeof collapsed === "function" ? collapsed : (id: string) => collapsed.has(id);
  const out: LayerRow[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string, depth: number): void => {
    const siblings = children.get(parentId) ?? [];
    for (let i = siblings.length - 1; i >= 0; i--) {
      const n = siblings[i];
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      const container = isContainer(n);
      const hasChildren = container && (children.get(n.id)?.length ?? 0) > 0;
      const expanded = hasChildren && !isCollapsed(n.id);
      out.push({ id: n.id, node: n, depth, container, hasChildren, expanded });
      if (expanded) walk(n.id, depth + 1);
    }
  };
  walk(pageId, 0);
  return out;
}

/**
 * The rows to show while FINDING layers: those whose name (or text) contains `query`, whatever the case or the accents,
 * and the containers that lead to them, so a match keeps its place in the tree. `rows` is the whole tree in
 * pre-order with every container open; an empty query keeps all of it.
 */
export function filterRows(rows: readonly LayerRow[], query: string, scene?: SceneState): LayerRow[] {
  const q = fold(query.trim());
  if (q === "") return [...rows];
  const words = q.split(/\s+/);
  const keep = new Set<number>();
  const open: number[] = []; // the ancestors of the row being read, outermost first
  rows.forEach((row, i) => {
    while (open.length > 0 && rows[open[open.length - 1]].depth >= row.depth) open.pop();
    // Every word typed, in any order: "action call" finds "Call to action", as in the Home's search.
    const name = fold(row.node.name);
    const shown = fold(scene ? layerLabel(scene, row.node) : layerDisplayName(row.node));
    if (words.every((w) => name.includes(w)) || words.every((w) => shown.includes(w))) {
      keep.add(i);
      for (const a of open) keep.add(a);
    }
    open.push(i);
  });
  return rows.filter((_, i) => keep.has(i));
}

// The outcome of a drop, computed from the row under the pointer. It is the heart of the
// see-vs-select of the panel: the same geometry (the row hit) decides
// what the drop DOES.
//  - "reorder": same parent, just change the order key -- the
//    reorder-only path already exists (SetProperties order_key) and is reused;
//  - "reparent": the node changes container (inside a group/frame, or out onto
//    another root) -- a ReparentNode is needed, which carries parent and position
//    together.
// null = nothing to do or invalid drop (on itself, or inside its own
// subtree: it would be a cycle, which the core rejects and which is not offered here).
type DropPlan =
  | { kind: "reorder"; key: string }
  | { kind: "reparent"; parentId: string; key: string };

// orderKeyBetween throws if the range is empty (two neighbors with the same key):
// inside a pointerup handler that would mean breaking the app mid-drag,
// so here it degrades to "no drop" (null), as reorderKey does.
function safeBetween(a: string | null, b: string | null): string | null {
  try {
    return orderKeyBetween(a, b);
  } catch {
    return null;
  }
}

/** The part of a row the pointer is on: its upper edge, its lower edge, or the middle of a row that can hold layers. */
export type DropZone = "above" | "below" | "into";

/** How much of a container's row, at each end, means "next to it" and not "inside". */
const EDGE = 0.3;

/**
 * The zone of a pointer `at` (0 the top of the row, 1 its bottom). Letting go on a frame always put the layer in it:
 * a screen could not be dragged above another, nor anything between two frames. Under the row of an OPEN container is
 * its first child, so there the lower edge is inside too.
 */
export function dropZone(at: number, holds: boolean, open: boolean): DropZone {
  if (!holds) return at < 0.5 ? "above" : "below";
  return at < EDGE ? "above" : at > 1 - EDGE && !open ? "below" : "into";
}

export function dropPlanFor(scene: SceneState, fromId: string, overId: string, zone?: DropZone): DropPlan | null {
  const plan = planFor(scene, fromId, overId, zone);
  if (plan?.kind !== "reparent") return plan;
  // A table's grid is its cells and nothing else: a cell is not dragged out of it, nor another layer into it.
  if (cellOf(scene, fromId) !== null || readTable(scene, plan.parentId) !== null) return null;
  // Nor an instance into the component it shows, which would contain itself.
  return showsItselfIn(scene, fromId, plan.parentId) ? null : plan;
}

/** What a drag of row `fromId` moves: every selected layer when it is one of them, from the front to the back. */
function draggedLayers(scene: SceneState, selection: readonly string[], fromId: string): string[] {
  const top = topmostOf(scene, selection);
  if (top.length < 2 || !selection.some((id) => id === fromId)) return [fromId];
  const left = new Set(top), out: string[] = [];
  const walk = (parentId: string) => {
    for (const n of [...childrenOf(scene, parentId)].reverse()) {
      if (left.has(n.id)) out.push(n.id);
      else walk(n.id);
    }
  };
  for (const p of scene.pages) walk(p.id);
  return out;
}

/** The drop of several layers: the first as if alone, each of the others right under the one before. null: not there. */
export function layersDrop(scene: SceneState, ids: readonly string[], overId: string, zone?: DropZone): { ops: Op[]; parentId: string; into: boolean } | null {
  const over = scene.nodes.get(overId);
  if (!over || ids.some((id) => id === overId || isAncestorOf(scene, id, overId))) return null;
  const first = dropPlanFor(scene, ids[0]!, overId, zone);
  const into = first?.kind === "reparent" && first.parentId === overId;
  const parentId = into ? overId : over.parentId;
  // Refused; the first one being in its place already is no reason to leave the others.
  if (!first && scene.nodes.get(ids[0]!)?.parentId !== parentId) return null;
  const ops: Op[] = [], moves: { id: string; orderKey: string }[] = [];
  let at = scene, plan = first;
  ids.forEach((id, i) => {
    if (i > 0) plan = dropPlanFor(at, id, ids[i - 1]!, "below");
    if (!plan) return;
    const step = plan.kind === "reorder" ? makeSetPropsOp(id, { orderKey: plan.key }, ["order_key"]) : makeReparentOp(id, plan.parentId, plan.key);
    if (plan.kind === "reorder") ops.push(step);
    else moves.push({ id, orderKey: plan.key });
    at = applyOp(at, step);
  });
  if (moves.length > 0) ops.push(...reparentInPlaceOps(scene, moves, parentId));
  return ops.length > 0 ? { ops, parentId, into } : null;
}

function planFor(scene: SceneState, fromId: string, overId: string, zone?: DropZone): DropPlan | null {
  if (fromId === overId) return null;
  const from = scene.nodes.at(fromId);
  const over = scene.nodes.at(overId);
  if (!from || !over) return null;
  // CYCLE GUARD: `over` must not be in `from`'s subtree. isAncestorOf
  // is strict (from === over is already excluded above): dropping a node inside
  // one of its own descendants would detach the subtree from the document, and the core
  // rejects it (ErrCycle) -- the UI does not even offer it.
  if (isAncestorOf(scene, fromId, overId)) return null;

  if (zone === "above" || zone === "below") {
    const rest = [...childrenOf(scene, over.parentId)].reverse().filter((n) => n.id !== fromId);
    const i = rest.findIndex((n) => n.id === overId) + (zone === "above" ? 0 : 1);
    const same = over.parentId === from.parentId;
    // Where it already is.
    if (same && [...childrenOf(scene, over.parentId)].reverse().findIndex((n) => n.id === fromId) === i) return null;
    const key = safeBetween(rest[i]?.orderKey ?? null, rest[i - 1]?.orderKey ?? null);
    return key === null ? null : same ? { kind: "reorder", key } : { kind: "reparent", parentId: over.parentId, key };
  }

  if (isContainer(over)) {
    // INSIDE the container: at the top of its children (foreground side, right below
    // the header). An empty container starts from FIRST_KEY.
    const kids = childrenOf(scene, overId);
    const topKey = kids.length > 0 ? kids[kids.length - 1].orderKey : null;
    const key = safeBetween(topKey, null);
    return key === null ? null : { kind: "reparent", parentId: overId, key };
  }

  // NEXT TO `over` (becomes its sibling). The target's DISPLAYED list of siblings:
  // foreground on top.
  const parentId = over.parentId;
  const displayed = [...childrenOf(scene, parentId)].reverse();
  if (parentId === from.parentId) {
    // Same parent: pure reorder, with the same index-based semantics as the
    // old flat list (reorderKey) -- so the existing reorder tests
    // hold identically when the tree is a single list.
    const key = reorderKey(
      displayed,
      displayed.findIndex((n) => n.id === fromId),
      displayed.findIndex((n) => n.id === overId),
    );
    return key === null ? null : { kind: "reorder", key };
  }
  // Different parent: `from` is not among the target's siblings, so it is slipped in
  // just ABOVE `over` (foreground side), between `over` and the neighbor above.
  const overIdx = displayed.findIndex((n) => n.id === overId);
  const aboveKey = displayed[overIdx - 1]?.orderKey ?? null;
  const key = safeBetween(over.orderKey, aboveKey);
  return key === null ? null : { kind: "reparent", parentId, key };
}

// Same set of ids, in any order -- compares a react-aria-components Selection
// (the keys GridList has just given us) against the store's flat
// array.
function sameIds(keys: Exclude<Selection, "all">, ids: readonly string[]): boolean {
  if (keys.size !== ids.length) return false;
  for (const id of ids) if (!keys.has(id)) return false;
  return true;
}

/**
 * The order key to give to row `from` to bring it to position `to`.
 *
 * `layers` is the list AS DISPLAYED -- foreground on top, so DESCENDING
 * order key (see selectors.ts::layersInDrawOrder). The reorder is that of
 * any list: the row is removed from its starting position and slipped into the
 * arrival one; the new key is then any key strictly between the two
 * NEIGHBORS the row finds itself with there -- and the fractional index
 * (store/orderKey.ts) always finds one, even between two consecutive keys,
 * even a thousand times in the same spot.
 *
 * NO other row is touched: a single op for a reorder, instead of
 * renumbering the whole list. It is the whole reason order keys are a
 * fractional index and not integers.
 *
 * The ends are OPEN: at the top there is no neighbor above (`null` = "above
 * everything"), at the bottom there is no neighbor below.
 *
 * null when there is nothing to do (the row does not move, indices out of
 * the list) or when the key does not exist -- two neighbors with the SAME order key
 * leave no room in between. In that case orderKeyBetween would throw, and
 * throwing inside a pointerup handler would mean breaking the app
 * mid-drag: better a reorder that does not happen.
 */
export function reorderKey(layers: readonly NodeLite[], from: number, to: number): string | null {
  if (from === to) return null;
  if (from < 0 || from >= layers.length || to < 0 || to >= layers.length) return null;

  const moved = [...layers];
  moved.splice(to, 0, ...moved.splice(from, 1));
  // Above = HIGHER order key (the list is descending), below = lower.
  const above = moved[to - 1]?.orderKey ?? null;
  const below = moved[to + 1]?.orderKey ?? null;
  if (above !== null && below !== null && below >= above) return null;
  return orderKeyBetween(below, above);
}

// Label of the rename field. A constant and not "Rename {name}": there is
// ONE at a time (renamingId is a single id), and a label that changes with the
// field's content is not a stable name for someone using a screen reader.
const RENAME_LABEL = "Layer name";

// INLINE RENAME FIELD (Task 8, step 1). A separate component, and not an
// inline <input> inside the row, for a precise reason: the edit
// session has its OWN STATE (the text typed so far, and whether it has already
// been closed) which must be born and die with the field. By mounting/unmounting it
// when `renamingId` changes, that state cannot survive onto the wrong
// row.
function RenameField({
  initial,
  placeholder,
  onCommit,
  onCancel,
}: {
  initial: string;
  placeholder: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const { tx } = useT();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement | null>(null);
  // A session closes ONLY once: Enter/Escape close, and the blur that
  // arrives right after (the field is about to be unmounted) must not commit
  // a second time -- least of all after a cancel. Same guard as
  // ui/TextEditorOverlay.tsx::done, for the same reason.
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // Everything selected: typing REPLACES the name, which is what one
    // expects from a rename (and it stays possible to position the cursor).
    el.select();
  }, []);

  function settle(commit: boolean) {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(value);
    else onCancel();
  }

  return (
    <input
      ref={ref}
      aria-label={tx(RENAME_LABEL)}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      // Leaving the field (click elsewhere, Tab) commits: it is the safety net
      // for the cases nobody handles -- losing focus must not be able to make
      // what the user wrote get lost.
      onBlur={() => settle(true)}
      // A click INSIDE the field (to position the cursor) must not
      // become a click on the row: without it, GridList would change the selection
      // under the fingers of whoever is renaming. BOTH events are needed:
      // react-aria opens the press on pointerdown, but for "virtual"
      // clicks -- those of a screen reader, and those user-event
      // synthesizes in tests, recognized by pressure/width/height (see the
      // comment of press() in LayersPanel.test.tsx) -- it goes through click alone.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // NO key leaves this field. The app's global shortcuts
        // listen on the WINDOW (undo/redo in ui/App.tsx, Escape/Delete in
        // tools/toolManager.ts) and GridList has its own on the list (arrows,
        // typeahead): without this stop, Delete would delete the node being
        // renamed and typing "Beta" would move the selection to the row
        // starting with B. The two existing isTextField guards cover only the
        // window channel, not GridList's -- which is React and
        // would arrive anyway.
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          settle(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          settle(false);
        }
      }}
      // select-text: the list around is select-none (because dragging a
      // handle must not highlight the names of the rows it crosses),
      // but INSIDE a text field selection is needed.
      // Same field as the rest of the app (cls.input), but 24px: inside a 28
      // row it leaves breathing room above and below. The border is already lit: one is writing.
      className={`${cls.input} h-6! flex-1 select-text border-accent bg-surface focus-visible:shadow-none!`}
    />
  );
}

// The row's icon says WHAT it is at a glance. They are the same
// icons as the tools: frame -> frame, group -> layers, vector -> pen,
// component instance -> an empty diamond (the component itself has the four of the Components panel). `unknown` (a type this client does not
// know) falls back to the rectangle, as fallbackName falls back to "Shape".
function kindIcon(kind: NodeLite["kind"]): IconName {
  switch (kind) {
    case "frame": return "frame";
    case "group": return "layers";
    case "ellipse": return "ellipse";
    case "polygon": return "polygon";
    case "star": return "star";
    case "text": return "text";
    case "image": return "image";
    case "vector": return "pen";
    case "instance": return "instance";
    default: return "rect";
  }
}

// Indent step per depth level, and left padding of the root row. The
// indent guides sit at the center of the parent level's chevron.
const INDENT = 14;
const BASE_PAD = 8;

// How many rows are needed for the panel to virtualize, and the height of each
// when it happens (py-1 + text row ≈ 28 px, the same as before).
export const VIRTUALIZE_AFTER_ROWS = 300;
const ROW_HEIGHT = 28;

// Beyond this number of nodes in a document containers start CLOSED: listing
// every node of a file with tens of thousands of elements does not help orientation
// (and costs a collection of tens of thousands of rows). They are opened by hand or, on
// their own, when a node inside is selected.
export const AUTO_COLLAPSE_NODES = 2000;

export function LayersPanel() {
  const { t, tn } = useT();
  // Someone who cannot edit still browses the tree; the controls that change it are not offered.
  const writable = canWrite(useAccess((st) => st.role));
  // The panel redraws for the tree's STRUCTURE (who is where, the names,
  // visibility), not for every new scene: a drag produces one at
  // every step, and without this every step redid 20,000 react-aria rows.
  // The scene is READ (without subscribing) where needed.
  const structure = useScene((s) => (s.scene ? sceneIndexOf(s.scene).structure : null));
  const scene = useScene.getState().scene;
  const selection = useScene((s) => s.selection);
  // The DISPLAYED page: the tree shows only its roots and their
  // subtrees. View state of the store, the same one the renderer reads.
  const currentPageId = useScene((s) => s.currentPageId);
  // The node whose row is showing the rename field, or null. Only one
  // at a time, by construction.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  // Find layers: what is typed in the search field. While it is not empty the tree is a filtered view (every
  // container open, only what matches and the way to it); reordering and collapsing wait until it is cleared.
  const [query, setQuery] = useState("");
  const filtering = query.trim() !== "";
  // The COLLAPSED containers (default: all expanded). A Set of collapsed ids
  // only, so a freshly created container is born open without having to list
  // it. Local VIEW state: it is not an op and not an undo entry.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  // In large documents containers start closed (AUTO_COLLAPSE_NODES): the
  // state is the inverse -- `expanded` lists those the user opened. It is
  // decided ONCE per (document, page) and stays, even if the nodes
  // later grow or shrink around the threshold.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const autoDecided = useRef(new Map<string, boolean>());
  const autoKey = scene && currentPageId ? `${scene.id}:${currentPageId}` : null;
  if (autoKey !== null && scene && !autoDecided.current.has(autoKey)) {
    autoDecided.current.set(autoKey, scene.nodes.size > AUTO_COLLAPSE_NODES);
  }
  const autoCollapse = autoKey !== null && autoDecided.current.get(autoKey) === true;
  const isCollapsed = useCallback(
    (id: string) => collapsed.has(id) || (autoCollapse && !expanded.has(id)),
    [collapsed, expanded, autoCollapse],
  );
  // The drag in progress: which row is being moved and which one the pointer is on
  // right now (`over` starts from the row itself, that is "not moved yet").
  // null = no drag in progress.
  const [drag, setDrag] = useState<{ ids: readonly string[]; over: string; zone?: DropZone } | null>(null);

  // The tree's visible rows. STABLE identity until scene, page or
  // expansion change (a selection alone does not touch them):
  // react-aria-components rebuilds its internal collection -- selection
  // anchor included, the one a shift-click range relies on -- when
  // `items`' identity changes. A new array on EVERY render would break it
  // even when the tree has not changed at all, and a simple subsequent click
  // would behave as "add" instead of "replace".
  //
  // It depends on the scene index's structure TOKEN, not on the scene: a
  // drag produces a new scene at every step, but does not change who is
  // where nor the names, and redoing 20,000 rows at every step would freeze the page.
  // The layers that ARE a component: making one changes no layer, so the panel listens to the list itself.
  const components = useScene((st) => st.scene?.components);
  const mains = useMemo(() => new Set(Object.values(components ?? {}).map((c) => c.rootNodeId)), [components]);
  const index = scene ? sceneIndexOf(scene) : null;
  // A long list is VIRTUALIZED: only the visible rows are mounted (and a few
  // around), not one per node. Above the threshold, because the virtualizer decides
  // what to show from the container's measure and under jsdom -- where every measure
  // is zero -- a short list would vanish. Virtualized rows have a fixed
  // height (ROW_HEIGHT): it is what lets it avoid measuring them one by one.
  const rows = useMemo(
    () => {
      if (!(scene && index && currentPageId)) return [];
      return filtering
        ? filterRows(visibleRows(scene, currentPageId, () => false, index.children), query, scene)
        : visibleRows(scene, currentPageId, isCollapsed, index.children);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `structure` replaces scene/index
    [structure, currentPageId, isCollapsed, query],
  );

  const virtualized = rows.length > VIRTUALIZE_AFTER_ROWS;

  // "Rename" chosen elsewhere: the way to the layer is opened, the row is brought into view and its name is edited.
  const scroller = useRef<HTMLDivElement | null>(null);
  const asked = useRenameLayer((st) => st.id);
  useEffect(() => {
    if (asked === null) return;
    const nodes = useScene.getState().scene?.nodes;
    const above = new Set<string>();
    for (let n = nodes?.get(asked); n && n.parentId && !above.has(n.parentId); n = nodes?.get(n.parentId)) above.add(n.parentId);
    if (filtering) setQuery("");
    if ([...above].some(isCollapsed)) {
      setCollapsed((prev) => new Set([...prev].filter((id) => !above.has(id))));
      setExpanded((prev) => new Set([...prev, ...above]));
    }
    const at = rows.findIndex((r) => r.node.id === asked);
    // Not there yet: this runs again when the rows do.
    if (at < 0 || filtering) { if (!nodes?.has(asked)) useRenameLayer.getState().ask(null); return; }
    const el = scroller.current;
    const top = at * ROW_HEIGHT;
    if (el && virtualized && (top < el.scrollTop || top + ROW_HEIGHT > el.scrollTop + el.clientHeight)) el.scrollTop = Math.max(0, top - el.clientHeight / 2);
    if (writable) setRenamingId(asked);
    useRenameLayer.getState().ask(null);
  }, [asked, rows, filtering, isCollapsed, virtualized, writable]);

  // The dragged row's subtree (root included): its ids are the INVALID drop
  // targets -- dropping into them would be a cycle. Precomputed
  // once per drag instead of at every row.
  const dragSubtree = useMemo(
    () => (drag && scene ? new Set(drag.ids.flatMap((id) => subtreeOf(scene, id).map((n) => n.id))) : null),
    [drag, scene],
  );

  // The LAST Selection that GridList itself handed us via
  // onSelectionChange -- with the shift-click ANCHOR (which row opens the
  // range), which store.selection cannot carry: it is a flat array,
  // also written by selectTool on the canvas, which knows nothing about anchors.
  //
  // If the next render arrives with the SAME selection we just
  // emitted (the user clicked a row), we reuse it AS IT WAS,
  // anchor included: rebuilding a new Set from `selection` on every round
  // (identical in content, but a NEW object) is indistinguishable to
  // GridList from "the selection was replaced from outside", and would lose
  // the anchor after EVERY click -- one shift-click after another would always select
  // only two rows, never the range. If instead the selection comes
  // from OUTSIDE (the canvas, via store.setSelection), it does not match the one
  // emitted and we rebuild a flat Set: a lost anchor in that case IS
  // the right outcome, not a bug -- a new starting point for the next
  // shift-click in the panel.
  const lastEmitted = useRef<Selection | null>(null);
  const selectedKeys: Selection = useMemo(() => {
    const cached = lastEmitted.current;
    if (cached && cached !== "all" && sameIds(cached, selection)) return cached;
    return new Set(selection);
  }, [selection]);

  // A LAYER CLICKED HERE, then duplicated, pasted or grouped: the selection is a new layer, but the focus stayed on the
  // row of the old one. The arrows walked the list from there, and with Shift added parts of the original to the
  // selection, when what was meant was to move the new one. A selection made elsewhere takes the keys back to the
  // canvas. Someone going through the list by keyboard (the row shows its ring) stays where they are.
  useEffect(() => {
    if (lastEmitted.current && lastEmitted.current !== "all" && sameIds(lastEmitted.current, selection)) return;
    const row = document.activeElement;
    if (row instanceof HTMLElement && row.matches('[role="row"]:not([data-focus-visible])') && scroller.current?.contains(row)) row.blur();
  }, [selection]);

  // GridList is CONTROLLED by selection (above) and writes here: a click
  // replaces the selection (selectionBehavior="replace"), ctrl/cmd-click
  // extends it one node at a time, shift-click extends it by range -- the
  // same desktop semantics as selectTool on the canvas, free from
  // react-aria-components.
  // A LETTER AFTER A CLICK IS A TOOL. The list takes letters to jump to the layer of that name, so with "Rectangle 1" in
  // it R moved to that row and no rectangle could be drawn, while O, with no such name, gave the ellipse. The jump is
  // for someone going through the list by keyboard: it is theirs again from the first arrow or Tab.
  const [pointed, setPointed] = useState(false);

  // ENTER ON A TEXT'S ROW opens the text for typing, as it does on the canvas. It did nothing there, and the words
  // typed next were taken for shortcuts. In the capture phase: the list keeps Enter for itself.
  function typeInText(e: React.KeyboardEvent) {
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !writable) return;
    if (!(e.target as Element).matches('[role="row"]')) return; // a button of the row, or the name being written
    const st = useScene.getState();
    const n = st.selection.length === 1 ? st.scene?.nodes.at(st.selection[0]) : undefined;
    if (n?.kind !== "text" || n.locked || st.gesture) return;
    e.preventDefault(); // or the Enter lands in the field that is about to open
    e.stopPropagation();
    st.beginTextEditing(n.id);
  }

  function onSelectionChange(keys: Selection) {
    lastEmitted.current = keys;
    const ids = keys === "all" ? rows.map((r) => r.id) : [...keys].map(String);
    useScene.getState().setSelection(ids);
  }

  // One op, one gesture: even the single toggle goes through beginGesture/endGesture
  // (panels obey the same rule as a tool, see the M1b
  // brief), so visibility stays undoable with Ctrl+Z and travels on the wire
  // like any other change.
  function toggleVisible(n: NodeLite) {
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture([makeSetPropsOp(n.id, { visible: !n.visible }, ["visible"])]);
  }

  // A single gesture for the WHOLE selection, not one gesture per node: undoStack
  // gains ONE entry even when deleting ten layers in one go --
  // same pattern as selectTool.ts::onKeyDown for Delete/Backspace on the
  // canvas, here applied to the panel's button.
  // Closes the rename by writing the new name. Like the visibility toggle it is
  // a whole gesture (one undo entry, one op on the wire).
  //
  // Two cases produce NOTHING: the unchanged name and -- for the same reason
  // -- the name that differs only by whitespace at the edges, which is trimmed. An op
  // "that changes nothing" would still cost a network round trip and a Ctrl+Z.
  function commitRename(n: NodeLite, raw: string) {
    setRenamingId(null);
    const name = raw.trim();
    if (name === n.name) return;
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture([makeSetPropsOp(n.id, { name }, ["name"])]);
  }

  // Opens/closes a container. Local VIEW state: no op, no undo entry
  // (like moving the camera).
  function toggleCollapse(id: string) {
    const flip = (prev: ReadonlySet<string>) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    };
    // With containers closed by default, "opening" means adding to
    // `expanded`; otherwise it means removing from `collapsed`.
    if (autoCollapse) setExpanded(flip);
    else setCollapsed(flip);
  }

  // Selecting a node (from the canvas, or with the keyboard) must SHOW it: the
  // closed ancestors are opened. It runs only when the selection changes, so
  // manually closing a container with the selection inside does not get it reopened.
  useEffect(() => {
    const cur = useScene.getState().scene;
    if (!cur || selection.length === 0) return;
    const toOpen = new Set<string>();
    for (const id of selection.slice(0, 20)) {
      for (const anc of ancestorsOf(cur, id)) if (isCollapsed(anc.id)) toOpen.add(anc.id);
    }
    if (toOpen.size === 0) return;
    if (autoCollapse) setExpanded((prev) => new Set([...prev, ...toOpen]));
    else setCollapsed((prev) => new Set([...prev].filter((id) => !toOpen.has(id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on selection change
  }, [selection]);

  // KEYBOARD reorder (Alt+arrows on the handle): moves the node one place
  // AMONG ITS SIBLINGS. Same op and same gesture as the reorder-only drag
  // (SetProperties order_key): a single op, neighbors are not touched. `dir` is -1
  // toward the foreground (up), +1 toward the background (down). Outside the siblings'
  // list it does nothing (reorderKey returns null).
  function reorderSibling(id: string, dir: -1 | 1) {
    const cur = useScene.getState().scene;
    if (!cur) return;
    const n = cur.nodes.at(id);
    if (!n) return;
    const displayed = [...childrenOf(cur, n.parentId)].reverse();
    const i = displayed.findIndex((s) => s.id === id);
    const key = reorderKey(displayed, i, i + dir);
    if (key === null) return;
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture([makeSetPropsOp(id, { orderKey: key }, ["order_key"])]);
  }

  // Performs the drop of `ids` onto row `overId`. One drop = ONE gesture =
  // ONE undo entry, and for each layer one op: reorder (SetProperties order_key) if it stays among siblings,
  // ReparentNode if it changes container. The plan is computed on the store's FRESH
  // scene (not on a closure that might have aged).
  function performDrop(ids: readonly string[], overId: string, zone?: DropZone) {
    const cur = useScene.getState().scene;
    if (!cur) return;
    const drop = layersDrop(cur, ids, overId, zone);
    if (!drop) return;
    const store = useScene.getState();
    store.beginGesture();
    // The destination container must be EXPANDED, so the node
    // just dropped inside is immediately visible instead of vanishing into a
    // collapsed branch. (If the parent is a page, it is never in `collapsed`: no-op.)
    setCollapsed((prev) => {
      if (!prev.has(drop.parentId)) return prev;
      const next = new Set(prev);
      next.delete(drop.parentId);
      return next;
    });
    store.endGesture(drop.ops);
  }

  // The release arrives on the WINDOW and not on the row: the pointer can
  // very well be released outside the list (or outside the window),
  // and a drag that stays "stuck" because the pointerup went elsewhere
  // is the classic flaw of a hand-made drag. Registered only while a
  // drag is in progress.
  useEffect(() => {
    if (!drag) return;
    const { ids, over, zone } = drag;
    const drop = () => {
      setDrag(null);
      performDrop(ids, over, zone);
    };
    // The browser cancelled the gesture (system gesture, lost capture):
    // it is abandoned without reordering, as the tools' onPointerCancel does
    // (tools/toolManager.ts).
    const abort = () => setDrag(null);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", abort);
    return () => {
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", abort);
    };
    // performDrop reads the fresh scene from the store: the closure does not depend on
    // `rows`, so it is enough to rerun the effect when the drag changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag]);

  function deleteSelected() {
    const store = useScene.getState();
    const scene = store.scene;
    if (!scene) return;
    // Only the TOPMOST nodes of the selection: deleteNode cascades, so a
    // child selected together with its group would produce an op rejected by the
    // server and leave the whole gesture without an undo entry (see topmostOf).
    removeInOneStep(scene, topmostOf(scene, store.selection));
  }

  const list = (
    <GridList
      ref={scroller}
      aria-label={t("Layers")}
      items={rows}
      // The CACHE of react-aria-components' items. With a dynamic
      // collection (`items` + render function) RAC rebuilds the rows only
      // when `items` changes -- not on every render of the panel: `renamingId`
      // and `drag` live in this component's STATE, and without declaring them
      // here the double click / the drop highlight would update the
      // state without the row ever changing. (`collapsed` already changes the identity
      // of `rows`, so it need not be listed.)
      dependencies={[renamingId, drag, mains]}
      selectionMode="multiple"
      selectionBehavior="replace"
      disallowTypeAhead={pointed}
      selectedKeys={selectedKeys}
      onSelectionChange={onSelectionChange}
      renderEmptyState={() => (
        <EmptyState
          icon="layers"
          // A search that finds nothing is not an empty page: "draw a shape" was the wrong advice then.
          title={filtering ? t("No layer matches") : t("No layers")}
          hint={filtering ? t("Try fewer words, or clear the search to see every layer.") : t("Draw a shape with the tools below: it will appear here.")}
        />
      )}
      className="relative min-h-0 flex-1 select-none overflow-auto px-1 pb-2 outline-none"
    >
      {(row) => {
        const n = row.node;
        const label = scene ? layerLabel(scene, n) : layerDisplayName(n);
        const dragging = !!drag?.ids.includes(n.id);
        // INVALID target during a drag: the dragged row would drop into its
        // own subtree (cycle). It is not offered -- the core would reject it
        // (ErrCycle) and the panel must not even pretend it is possible.
        const invalidTarget = !!drag && !dragging && !!dragSubtree?.has(n.id);
        // How the drop would land HERE: "into" = inside this container,
        // "beside" = reorder/reparent next to it. Decided by the same
        // layersDrop that performs the drop, so the preview cannot lie about
        // what will happen.
        let dropMode: "into" | "beside" | "under" | null = null;
        if (drag && drag.over === n.id && !dragging && !invalidTarget && scene) {
          const drop = layersDrop(scene, drag.ids, n.id, drag.zone);
          if (drop) dropMode = drop.into ? "into" : drag.zone === "below" ? "under" : "beside";
        }
        return (
          <GridListItem
            id={n.id}
            textValue={label}
            data-depth={row.depth}
            data-drop-invalid={invalidTarget ? "true" : undefined}
            // Right click on a layer: the same menu as on the canvas, for this layer (or the
            // selection it is part of).
            onContextMenu={(e: React.MouseEvent) => {
              e.preventDefault();
              if (canWrite(useAccess.getState().role)) openContextMenu(e.clientX, e.clientY, n.id);
            }}
            // Indentation by depth: the same space the renderer
            // expresses going down the tree, here rendered as a left indent.
            style={{ paddingLeft: BASE_PAD + row.depth * INDENT }}
            // The drop target is the row UNDER THE POINTER: the
            // pointermove already arrives on the right one, and how far down it
            // the pointer is says whether above, below or inside. (No setPointerCapture, for this reason:
            // capturing, all the moves would go back to the handle.)
            onPointerMove={(e) => {
              if (!drag) return;
              const r = e.currentTarget.getBoundingClientRect();
              const zone = r.height > 0 ? dropZone((e.clientY - r.top) / r.height, isContainer(n), row.hasChildren && row.expanded) : undefined;
              if (drag.over !== n.id || drag.zone !== zone) setDrag({ ids: drag.ids, over: n.id, zone });
            }}
            className={[
              // h-7 = ROW_HEIGHT (28): the same fixed height that lets the
              // virtualizer avoid measuring rows. `relative` anchors the indent
              // guides, the handle and the drop indicator.
              "group relative flex h-7 items-center gap-1.5 rounded-md pr-1.5 text-[13px] text-fg outline-none",
              "hover:bg-surface-3 data-[selected]:bg-accent-soft data-[selected]:hover:bg-accent-soft",
              "data-[focus-visible]:shadow-[inset_0_0_0_1.5px_var(--accent)]",
              dragging ? "opacity-50" : "",
              invalidTarget ? "cursor-no-drop opacity-40" : "",
              // Drop INSIDE a container: the whole row lights up, in accent.
              dropMode === "into" ? "bg-accent-soft! shadow-[inset_0_0_0_1.5px_var(--accent)]" : "",
            ].join(" ")}
          >
            {/* "beside" / "under" DROP INDICATOR: a 2px accent line on the top
                or the bottom edge (absolute, so it does not change the row's height -- which for
                virtualization is fixed) with a dot on the left. */}
            {(dropMode === "beside" || dropMode === "under") && (
              <span aria-hidden className={`pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-accent ${dropMode === "under" ? "-bottom-px" : "-top-px"}`}>
                <span className="absolute -left-0.5 -top-[3px] h-2 w-2 rounded-full border-2 border-accent bg-surface" />
              </span>
            )}
            {/* INDENT GUIDES: a vertical line for each ancestor, at the center
                of its chevron. Decorative (aria-hidden) and they do not intercept
                events. */}
            {Array.from({ length: row.depth }, (_, i) => (
              <span
                key={i}
                aria-hidden
                className="pointer-events-none absolute inset-y-0 w-px bg-line"
                style={{ left: BASE_PAD + i * INDENT + 8 }}
              />
            ))}
            {/* DISCLOSURE: expands/collapses a container with children. For rows
                that do not have one, a spacer of the same width,
                so names and handles stay aligned across levels. A real
                <button> (aria-expanded), reachable by keyboard. */}
            {row.container && row.hasChildren && !filtering ? (
              <button
                type="button"
                aria-label={row.expanded ? t("Collapse {name}", { name: label }) : t("Expand {name}", { name: label })}
                aria-expanded={row.expanded}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(n.id);
                }}
                // The arrow is small, what answers around it is not: the row's height by 24px (after:), or a near miss
                // selected the layer in place of opening it.
                className="relative z-[1] flex h-5 w-4 shrink-0 items-center justify-center rounded text-fg-subtle outline-none after:absolute after:-inset-1 hover:bg-surface-3 hover:text-fg focus-visible:text-accent"
              >
                <Icon name={row.expanded ? "chevronDown" : "chevronRight"} size={12} />
              </button>
            ) : (
              <span aria-hidden className="w-4 shrink-0" />
            )}
            {/* Drag HANDLE. The drag starts from here and not from the whole
                row: a pointerdown on the row is already "select this row"
                (and with shift/ctrl, "extend the selection"), and making it count also
                as the start of a drag would mean deciding after the fact
                -- with a pixel threshold -- which of the two things the user
                meant. A real <button>, not a decorative <div>: it is
                reachable by keyboard and Alt+arrows move it among
                siblings, otherwise reordering would be the panel's only function
                impossible without a mouse. */}
            <button
              type="button"
              aria-label={t("Reorder {name}", { name: label })}
              disabled={filtering || !writable}
              title={t("Drag to reorder or reparent (Alt+↑ / Alt+↓)")}
              // As for the rename field: pointerdown for the normal
              // path, click for the "virtual" one (screen reader), so the
              // handle grab does not also become a click on the row.
              onPointerDown={(e) => {
                e.stopPropagation();
                // `disabled` stops clicks, not this: the list of a search, or of who may only look, was still draggable.
                const st = useScene.getState();
                if (!filtering && writable && st.scene) setDrag({ ids: draggedLayers(st.scene, st.selection, n.id), over: n.id });
              }}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                // ALT + arrow, not the arrow alone, and it is not a
                // preference: react-aria RESERVES ArrowUp/ArrowDown for
                // navigation between rows and intercepts them in the CAPTURE
                // phase before they reach the row's children
                // (useGridListItem.mjs: "Prevent this event from reaching row
                // children"), re-dispatching them from the parent. The only combination
                // that lets through is with altKey -- and it is the same one
                // react-aria uses for its own keyboard reorder
                // (useDraggableItem.mjs). A plain arrow here would never
                // arrive: it would be dead code.
                if (!e.altKey) return;
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                e.stopPropagation();
                reorderSibling(n.id, e.key === "ArrowUp" ? -1 : 1);
              }}
              // touch-none: on a touch screen dragging the handle
              // must not become a panel scroll.
              // Absolute on the left edge and visible only on hover (or keyboard
              // focus): a handle on every row, always lit, is
              // noise. It stays a real <button>, so reachable with Tab.
              className="absolute left-0 top-1/2 z-[2] flex h-5 w-2.5 -translate-y-1/2 cursor-grab touch-none items-center justify-center text-fg-subtle opacity-0 [@media(hover:none)]:opacity-100 outline-none hover:text-fg focus-visible:text-accent focus-visible:opacity-100 group-hover:opacity-100"
            >
              <svg aria-hidden viewBox="0 0 6 10" width="6" height="10" fill="currentColor">
                <circle cx="1.5" cy="2" r="0.9" /><circle cx="4.5" cy="2" r="0.9" />
                <circle cx="1.5" cy="5" r="0.9" /><circle cx="4.5" cy="5" r="0.9" />
                <circle cx="1.5" cy="8" r="0.9" /><circle cx="4.5" cy="8" r="0.9" />
              </svg>
            </button>
            {/* TYPE ICON: faint; components and their instances in accent (as
                in the Components panel). A hidden node is entirely dimmed. */}
            <span
              className="shrink-0"
              title={t("Double-click to see this layer up close")}
              // The name is for renaming; the sign of what it is takes the view there, as in other design tools.
              onDoubleClick={() => { useScene.getState().setSelection([n.id]); runZoom("selection"); }}
            >
            <Icon
              name={mains.has(n.id) ? "components" : n.isMask ? "mask" : kindIcon(n.kind)}
              size={14}
              className={`shrink-0 ${n.kind === "instance" || mains.has(n.id) ? "text-accent" : "text-fg-subtle"} ${n.visible ? "" : "opacity-50"}`}
            />
            </span>
            {renamingId === n.id ? (
              <RenameField
                // Seeded with the REAL name, not the displayed one: for a
                // node without a name the field starts empty and the fallback stays the
                // placeholder. Confirming without writing anything must not
                // persist "Rectangle" as an explicit name -- it would be a
                // change the user did not ask for, and an undoable one at that.
                initial={n.name}
                placeholder={label}
                onCommit={(value) => commitRename(n, value)}
                onCancel={() => setRenamingId(null)}
              />
            ) : (
              <span
                className={`min-w-0 flex-1 truncate ${n.visible ? "" : "text-fg-subtle"}`}
                onDoubleClick={() => { if (writable) setRenamingId(n.id); }}
              >
                {label}
              </span>
            )}
            {n.isMask && <span className="shrink-0 text-[11px] text-fg-subtle">{t("Mask")}</span>}
            {/* stopPropagation: a click here is "hide/show THIS
                row", not "select this row" -- without it, the Button's
                pointerdown would still reach the row below and the
                selection would change together with the visibility. */}
            <Button
              isDisabled={!writable}
              aria-label={n.visible ? t("Hide {name}", { name: label }) : t("Show {name}", { name: label })}
              onPress={() => toggleVisible(n)}
              onPointerDown={(e) => e.stopPropagation()}
              // Visible: the eye appears only on hover (or focus). Hidden:
              // it ALWAYS stays, dimmed -- it is the only clue that the layer is there
              // but not visible, and the way to turn it back on.
              className={
                "flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted outline-none hover:bg-surface-3 hover:text-fg " +
                "data-[focus-visible]:shadow-[var(--ring)] " +
                (n.visible ? (writable ? "opacity-0 [@media(hover:none)]:opacity-100 group-hover:opacity-100 focus-visible:opacity-100" : "invisible") : "text-fg-subtle opacity-70")
              }
            >
              <Icon name={n.visible ? "eye" : "eyeOff"} size={14} />
            </Button>
          </GridListItem>
        );
      }}
    </GridList>
  );

  return (
    <div className="flex h-full flex-col text-[13px] text-fg" onPointerDownCapture={() => setPointed(true)} onKeyDownCapture={(e) => { if (/^(Arrow|Home$|End$|Page|Tab$)/.test(e.key)) setPointed(false); typeInText(e); }}>
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line px-3">
        <Icon name="search" size={13} className="shrink-0 text-fg-subtle" />
        <input
          type="text"
          aria-label={t("Find layers")}
          placeholder={t("Find layers")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && query !== "") { e.stopPropagation(); setQuery(""); } }}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-fg-subtle"
        />
        {/* In this row and not in one of its own: a row that appears with the selection pushed the list down
            under the pointer, and the second click of a double click renamed the layer above. */}
        {selection.length > 1 && <span className="shrink-0 text-[11px] text-fg-subtle">{tn("{n} selected", selection.length)}</span>}
        {writable && selection.length > 0 && (
          <span className="-mr-1 flex shrink-0">
            <IconButton icon="trash" label={t("Delete the selected layers")} size={24} onPress={deleteSelected} />
          </span>
        )}
      </div>
      {virtualized ? (
        <Virtualizer layout={ListLayout} layoutOptions={{ rowHeight: ROW_HEIGHT }}>
          {list}
        </Virtualizer>
      ) : (
        list
      )}
    </div>
  );
}
