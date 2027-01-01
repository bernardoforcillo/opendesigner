import { canWrite, useAccess } from "@/rpc/access";
import { verticalOf } from "@/store/docSettings";
import { showDockTab } from "@/store/dock";
import { useFlowUi } from "@/store/flowUi";
import { useRenameLayer } from "@/store/renameLayer";
import { useScene } from "@/store/store";
import { showLeftTab } from "@/ui/shell/panels";

/**
 * Opens the name of the selected layer for typing, in the Layers panel (shown if it is not). One place for the three
 * ways to ask: F2, the right-click menu, the command palette. `after`: how long to wait for what asked to give the
 * focus back, since losing it closes the name. false when there is no one layer to rename.
 */
export function renameSelected(after = 0): boolean {
  const { scene, selection, gesture } = useScene.getState();
  const [id] = selection;
  if (!scene || gesture || id === undefined || selection.length !== 1 || !canWrite(useAccess.getState().role)) return false;
  const { mode, setMode } = useFlowUi.getState();
  if (mode === "dev") return false; // the code covers the layers
  if (mode === "flows") setMode("design");
  if (verticalOf(scene) === "publishing") showDockTab("layers");
  else showLeftTab("layers");
  setTimeout(() => useRenameLayer.getState().ask(id), after);
  return true;
}
