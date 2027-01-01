import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { cameraToFit, isFullyVisible } from "@/flow/camera";
import { unionBounds } from "@/canvas/geometry";
import { contentWorldBounds } from "@/store/groups";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { addOptionOps, createSetOps, duplicateVariantOps, freeCombination, membersOf, renameOptionOps, setVariantOps } from "@/ui/componentOps";

// A VARIANT IN ONE CLICK. It took a set, an axis, a free option and then the copy, each its own button in a window
// opened from the Components panel. Here one gesture does what is missing.

/** The component whose main node is `nodeId`, if any. */
export function componentRootedAt(scene: SceneState, nodeId: string | undefined): string | null {
  return Object.entries(scene.components).find(([, c]) => c.rootNodeId === nodeId)?.[0] ?? null;
}

/** A copy of the component beside its other variants, on a free combination: the set and the option are made if missing. */
export function addVariantOps(scene: SceneState, componentId: string): { ops: Op[]; rootId: string } | null {
  const ops: Op[] = [];
  let cur = scene;
  const add = (more: readonly Op[]) => { ops.push(...more); cur = more.reduce(applyOp, cur); };
  if (!cur.components[componentId]?.setId) add(createSetOps(cur, componentId, cur.components[componentId]?.name || "Component")?.ops ?? []);
  const setId = cur.components[componentId]?.setId;
  const set = setId ? cur.componentSets[setId] : undefined;
  if (!setId || !set) return null;
  if (!freeCombination(cur, setId)) {
    const axis = set.axes[0];
    if (!axis) return null;
    let n = axis.options.length + 1;
    while (axis.options.includes(`Variant ${n}`)) n++;
    add(addOptionOps(cur, setId, axis.name, `Variant ${n}`));
  }
  const combo = freeCombination(cur, setId, cur.components[componentId]!.variant);
  const made = combo && duplicateVariantOps(cur, componentId, `${set.name} ${Object.values(combo).join(" ")}`);
  if (!made) return null;
  add(made.ops);
  return { ops, rootId: cur.components[made.componentId]!.rootNodeId };
}

/** Adds a variant of the selected main component and selects it: ONE gesture. False when the selection is not one. */
export function addVariantOfSelection(): boolean {
  const store = useScene.getState();
  const scene = store.scene;
  const id = scene && store.selection.length === 1 ? componentRootedAt(scene, store.selection[0]) : null;
  const made = scene && id ? addVariantOps(scene, id) : null;
  if (!made) return false;
  store.beginGesture();
  store.setSelection([made.rootId]);
  store.endGesture(made.ops);
  // It may be past the edge of the view, under its screen: the view comes to hold both.
  const st = useScene.getState();
  const after = st.scene!;
  const seen = (nodeId: string) => { const n = after.nodes.get(nodeId); return n ? contentWorldBounds(after, n) : null; };
  const copy = seen(made.rootId), from = seen(scene!.components[id!]!.rootNodeId);
  const el = typeof document !== "undefined" ? document.getElementById("scene") : null;
  const w = el?.clientWidth || 800, h = el?.clientHeight || 600;
  if (copy && !isFullyVisible(copy, st.camera, w, h)) st.setCamera(cameraToFit(from ? unionBounds([copy, from])! : copy, w, h));
  return true;
}

/**
 * Names what this variant is on `axis`. A name already there moves the variant to it (empty when another one has that
 * combination); a new one renames the option, or adds it when other variants are on the old one.
 */
export function nameVariantOps(scene: SceneState, componentId: string, axis: string, to: string): Op[] {
  const c = scene.components[componentId];
  const set = c?.setId ? scene.componentSets[c.setId] : undefined;
  const name = to.trim();
  const now = c?.variant?.[axis];
  const options = set?.axes.find((a) => a.name === axis)?.options;
  if (!c?.setId || !set || !options || name === "" || now === undefined || name === now) return [];
  if (options.includes(name)) return setVariantOps(scene, componentId, axis, name);
  const shared = membersOf(scene, set.id).some((m) => m.id !== componentId && m.c.variant?.[axis] === now);
  if (!shared) return renameOptionOps(scene, set.id, axis, now, name);
  const added = addOptionOps(scene, set.id, axis, name);
  return [...added, ...setVariantOps(added.reduce(applyOp, scene), componentId, axis, name)];
}
