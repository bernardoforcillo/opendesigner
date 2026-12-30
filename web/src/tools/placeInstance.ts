import { screenToWorld } from "@/canvas/camera";
import type { Bounds } from "@/canvas/geometry";
import { localToWorld } from "@/canvas/transform";
import { contentWorldBounds } from "@/store/groups";
import { pageOf } from "@/store/instanceOps";
import { nextOrderKey } from "@/store/orderKey";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { makeCreateNodeOp, makeInstanceNode, uuid } from "@/tools/ops";

/** How far (in WORLD units) from its component, and from another instance already standing there, a new one lands. */
export const PLACE_OFFSET = 20;

/** The part of the page on screen, or null where there is no canvas to measure. */
function viewOnScreen(): Bounds | null {
  const r = typeof document !== "undefined" ? document.querySelector("#overlay")?.getBoundingClientRect() : undefined;
  if (!r || r.width === 0 || r.height === 0) return null;
  const camera = useScene.getState().camera;
  const a = screenToWorld(camera, 0, 0), b = screenToWorld(camera, r.width, r.height);
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}

/**
 * Where the instance's origin goes. Beside its component when that is on this page and in view; else in the middle of
 * the view: it used to take the component's coordinates also from another page, or from far away, and landed where
 * nobody was looking. One step aside for each thing already standing there.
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
  while (there.some((n) => Math.abs(n.x - x) < 0.5 && Math.abs(n.y - y) < 0.5)) { x += PLACE_OFFSET; y += PLACE_OFFSET; }
  return { x, y };
}

/** Places an instance of `componentId` on the current page and selects it: ONE gesture. */
export function placeInstance(componentId: string): void {
  const store = useScene.getState();
  const scene = store.scene;
  const comp = scene?.components[componentId];
  const master = scene && comp ? scene.nodes.get(comp.rootNodeId) : undefined;
  // The core would reject an instance pointing to a missing component or main node.
  if (!scene || !comp || !master) return;
  // The "page1" fallback covers only an installed scene whose current page is not yet resolved.
  const parentId = store.currentPageId ?? "page1";
  const spot = instanceSpot(scene, componentId, parentId, viewOnScreen());
  if (!spot) return;
  // For a group the size is that of what it shows. null for a main that draws nothing: its own box, so that the
  // properties panel has a sensible W/H (the instance's real bounds stay derived from the main).
  const bounds = contentWorldBounds(scene, master);
  const node = makeInstanceNode({
    id: uuid(), parentId, orderKey: nextOrderKey(scene), name: comp.name, ...spot,
    width: bounds?.width ?? master.width, height: bounds?.height ?? master.height, componentId,
  });
  store.beginGesture();
  // endGesture reconciles the selection against the FINAL scene, so it can already name the instance.
  store.setSelection([node.id]);
  store.endGesture([makeCreateNodeOp(node)]);
}
