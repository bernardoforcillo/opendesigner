import { useScene } from "@/store/store";
import { makeCreateComponentOp, uuid } from "@/tools/ops";

/**
 * Turns the one selected node into a component, named after it: ONE gesture. Does nothing with zero or
 * several nodes selected. The Components panel and the command palette call it.
 */
export function createComponentFromSelection(): void {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || store.selection.length !== 1) return;
  const master = scene.nodes.at(store.selection[0]);
  if (!master) return;
  const name = master.name.trim() !== "" ? master.name : `Component ${Object.keys(scene.components).length + 1}`;
  store.beginGesture();
  store.endGesture([makeCreateComponentOp(uuid(), store.selection[0], name)]);
}
