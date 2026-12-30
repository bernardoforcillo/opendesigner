import { useScene } from "@/store/store";
import { enableAutoLayoutOps } from "@/tools/enableAutoLayout";
import { noteCellStays, wrapInFrameOps } from "@/tools/grouping";

/**
 * Wraps the current selection in a frame, with or without auto layout, as ONE
 * gesture (one undo entry). It lives here, not in the select tool, because it is
 * called by both the shortcut (Shift+A, Ctrl+Alt+G) and the panel button. Returns
 * whether it did anything.
 *
 * ONE FRAME asked for auto layout gets it itself (tools/enableAutoLayout.ts), as in other design tools: wrapped, it
 * stayed as it was inside a second frame.
 */
export function wrapSelectionInFrame(withAutoLayout: boolean): boolean {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene) return false;
  const only = store.selection.length === 1 ? scene.nodes.get(store.selection[0]!) : undefined;
  if (withAutoLayout && only?.kind === "frame" && !only.autoLayout) {
    store.beginGesture();
    store.endGesture(enableAutoLayoutOps(scene, [only.id]));
    return true;
  }
  const res = wrapInFrameOps(scene, store.selection, withAutoLayout);
  if (!res) {
    noteCellStays(scene, store.selection);
    return false;
  }
  store.beginGesture();
  // The intended selection BEFORE closing: endGesture reconciles it against the
  // final scene, so it can already name the frame the ops are about to create.
  store.setSelection(res.selection);
  store.endGesture(res.ops);
  return true;
}
