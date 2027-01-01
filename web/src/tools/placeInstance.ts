import { screenToWorld } from "@/canvas/camera";
import type { Bounds } from "@/canvas/geometry";
import { localToWorld } from "@/canvas/transform";
import { contentWorldBounds } from "@/store/groups";
import { pageOf } from "@/store/instanceOps";
import { nextOrderKey } from "@/store/orderKey";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import type { Node, Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { screenDropOps } from "@/tools/drawParent";
import { enterLayoutDrop, layoutDropOps, type LayoutDrop } from "@/tools/layoutDrop";
import { makeCreateNodeOp, makeInstanceNode, uuid } from "@/tools/ops";

/** How far (in WORLD units) from its component, and from anything else standing there, a new instance lands. */
export const PLACE_OFFSET = 20;

/** The part of the page on screen, or null where there is no canvas to measure. */
function viewOnScreen(): Bounds | null {
  const r = typeof document !== "undefined" ? document.querySelector("#overlay")?.getBoundingClientRect() : undefined;
  if (!r || r.width === 0 || r.height === 0) return null;
  const camera = useScene.getState().camera;
  const a = screenToWorld(camera, 0, 0), b = screenToWorld(camera, r.width, r.height);
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}

const within = (b: Bounds, v: Bounds) => b.x >= v.x && b.y >= v.y && b.x + b.width <= v.x + v.width && b.y + b.height <= v.y + v.height;
const overlap = (a: Bounds, b: Bounds) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The first free place for a box like `box` going right from it, else going down; null when neither is in view. */
function freeBeside(box: Bounds, there: readonly Bounds[], view: Bounds | null): Bounds | null {
  for (const right of [true, false]) {
    const at = right ? { ...box, x: box.x + box.width + PLACE_OFFSET } : { ...box, y: box.y + box.height + PLACE_OFFSET };
    // Every step clears one thing for good, so there are at most as many steps as things.
    for (let hit = there.find((b) => overlap(at, b)); hit; hit = there.find((b) => overlap(at, b))) {
      if (right) at.x = hit.x + hit.width + PLACE_OFFSET;
      else at.y = hit.y + hit.height + PLACE_OFFSET;
    }
    if (!view || within(at, view)) return at;
  }
  return null;
}

/**
 * Where the instance's origin goes. When its component is on this page and in view, in the first free place beside it,
 * then below it: it used to land on top of the component and cover it. With no room in view, one step aside for each
 * thing already standing there. For a component on another page or far away, the middle of the view.
 */
export function instanceSpot(scene: SceneState, componentId: string, pageId: string, view: Bounds | null): { x: number; y: number } | null {
  const master = scene.nodes.get(scene.components[componentId]?.rootNodeId ?? "");
  if (!master) return null;
  const origin = localToWorld(scene, master.parentId, master.x, master.y);
  const box = contentWorldBounds(scene, master) ?? { ...origin, width: master.width, height: master.height };
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const seen = !view || (cx >= view.x && cx <= view.x + view.width && cy >= view.y && cy <= view.y + view.height);
  const beside = pageOf(scene, master.id) === pageId && seen;
  let x = beside || !view ? origin.x + PLACE_OFFSET : Math.round(origin.x + view.x + view.width / 2 - cx);
  let y = beside || !view ? origin.y + PLACE_OFFSET : Math.round(origin.y + view.y + view.height / 2 - cy);
  const there = [...scene.nodes.values()].filter((n) => n.parentId === pageId);
  const free = beside ? freeBeside(box, there.filter((n) => n.visible).map((n) => contentWorldBounds(scene, n)).filter((b): b is Bounds => b !== null), view) : null;
  if (free) return { x: origin.x + free.x - box.x, y: origin.y + free.y - box.y };
  while (there.some((n) => Math.abs(n.x - x) < 0.5 && Math.abs(n.y - y) < 0.5)) { x += PLACE_OFFSET; y += PLACE_OFFSET; }
  return { x, y };
}

/** Places an instance of `componentId` on the current page and selects it: ONE gesture. */
export function placeInstance(componentId: string): void {
  const store = useScene.getState();
  const parentId = store.currentPageId ?? "page1";
  const spot = store.scene && instanceSpot(store.scene, componentId, parentId, viewOnScreen());
  const node = spot && newInstance(store.scene!, componentId, parentId, spot);
  if (node) create(node, [makeCreateNodeOp(node)]);
}

function create(node: Node, ops: Op[]) {
  const store = useScene.getState();
  store.beginGesture();
  // endGesture reconciles the selection against the FINAL scene, so it can already name the instance.
  store.setSelection([node.id]);
  store.endGesture(ops);
}

/** An instance of `componentId` with its origin at `spot`; null when the component has nothing to show. */
function newInstance(scene: SceneState, componentId: string, parentId: string, spot: { x: number; y: number }): Node | null {
  const comp = scene.components[componentId];
  const master = comp ? scene.nodes.get(comp.rootNodeId) : undefined;
  // The core would reject an instance pointing to a missing component or main node.
  if (!comp || !master) return null;
  // For a group the size is that of what it shows. null for a main that draws nothing: its own box, so that the
  // properties panel has a sensible W/H (the instance's real bounds stay derived from the main).
  const bounds = contentWorldBounds(scene, master);
  return makeInstanceNode({
    id: uuid(), parentId, orderKey: nextOrderKey(scene), name: comp.name, ...spot,
    width: bounds?.width ?? master.width, height: bounds?.height ?? master.height, componentId,
  });
}

/**
 * What dropping component `componentId` at `p` (world) does: an instance with its middle there, in the auto layout,
 * the card or the screen under it, by the rules of a drag (layoutDrop.ts, drawParent.ts). `free` is Alt.
 */
export function componentDrop(scene: SceneState, componentId: string, pageId: string, p: { x: number; y: number }, free = false): { node: Node; ops: Op[]; entry: LayoutDrop | null; box: Bounds } | null {
  const master = scene.nodes.get(scene.components[componentId]?.rootNodeId ?? "");
  if (!master) return null;
  const origin = localToWorld(scene, master.parentId, master.x, master.y);
  const shown = contentWorldBounds(scene, master) ?? { ...origin, width: master.width, height: master.height };
  const x = Math.round(p.x - shown.width / 2), y = Math.round(p.y - shown.height / 2);
  const spot = { x: x + origin.x - shown.x, y: y + origin.y - shown.y };
  const node = newInstance(scene, componentId, pageId, spot);
  if (!node) return null;
  const made = makeCreateNodeOp(node);
  const there = applyOp(scene, made);
  if (there === scene) return null;
  const entry = free ? null : enterLayoutDrop(there, [node.id], p);
  const ops = [made, ...(entry ? layoutDropOps(there, [node.id], entry) : screenDropOps(there, { [node.id]: spot }, free))];
  return { node, ops, entry, box: { x, y, width: shown.width, height: shown.height } };
}

/** How far the pointer goes, in screen px, before a press on a component becomes a drag. */
const DRAG_START = 4;

/**
 * DRAGGED FROM THE PANEL ONTO THE CANVAS. A click puts an instance where there is room; to have it in a screen it had
 * to be found and dragged there. While it is over the canvas its outline is shown, and the line where it would enter an
 * auto layout. Esc gives up. `onDrag` says that the press is no longer a click. A finger scrolls the list instead.
 */
export function dragComponent(e: { clientX: number; clientY: number; button: number; pointerType: string }, componentId: string, onDrag: () => void): void {
  if (e.button !== 0 || e.pointerType === "touch") return;
  let dragging = false;
  const at = (ev: PointerEvent) => {
    const canvas = document.elementFromPoint(ev.clientX, ev.clientY);
    const { scene, camera, currentPageId } = useScene.getState();
    if (!scene || canvas?.id !== "scene") return null;
    const r = canvas.getBoundingClientRect();
    return componentDrop(scene, componentId, currentPageId ?? "page1", screenToWorld(camera, ev.clientX - r.left, ev.clientY - r.top), ev.altKey);
  };
  const move = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_START) return;
    if (!dragging) onDrag();
    dragging = true;
    const drop = at(ev);
    useScene.getState().setLayoutDrop(drop && { indicator: drop.entry?.indicator ?? { ...drop.box, width: 0, height: 0 }, ghost: drop.box });
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", key, true);
    useScene.getState().setLayoutDrop(null);
  };
  const up = (ev: PointerEvent) => {
    end();
    const drop = dragging && !useScene.getState().gesture ? at(ev) : null;
    if (drop) create(drop.node, drop.ops);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !dragging) return;
    ev.stopPropagation();
    ev.preventDefault();
    end();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", key, true);
}
