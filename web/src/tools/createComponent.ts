import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { makeCreateComponentOp, uuid } from "@/tools/ops";

/** One layer that is not already a component: made twice, the list had two of the same, and creating one cannot be undone. */
export function canCreateComponent(scene: SceneState | null, selection: readonly string[]): boolean {
  return scene !== null && selection.length === 1 && scene.nodes.has(selection[0])
    && !Object.values(scene.components).some((c) => c.rootNodeId === selection[0]);
}

/**
 * Turns the one selected node into a component, named after it: ONE gesture. Does nothing with zero or
 * several nodes selected, or on a component. Every way to make one calls it: the panel, the palette, the menu, the shortcut.
 */
export function createComponentFromSelection(): void {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || !canCreateComponent(scene, store.selection)) return;
  const master = scene.nodes.at(store.selection[0]);
  if (!master) return;
  const name = master.name.trim() !== "" ? master.name : `Component ${Object.keys(scene.components).length + 1}`;
  store.beginGesture();
  store.endGesture([makeCreateComponentOp(uuid(), store.selection[0], name)]);
}
