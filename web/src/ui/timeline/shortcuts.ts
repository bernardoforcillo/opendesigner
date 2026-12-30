import { useFlowUi } from "@/store/flowUi";
import { useTimeline } from "@/animation/timelineStore";
import { isInDialog, isTextField } from "@/tools/toolManager";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";

// M opens/closes the timeline. On the window like the other single-key
// shortcuts (the canvas is not focusable), never inside a text field, never with a
// modifier, never while the prototype is open. From Flows or Develop it returns to
// Design: the timeline lives there.
//
// SPACE (play/pause) is NOT here, on purpose: it belongs to the panel and applies only with
// focus inside it (TimelinePanel.tsx). A global shortcut on space
// would remove the temporary pan with the space bar (tools/toolManager.ts).
export function toggleTimeline(): void {
  const fu = useFlowUi.getState();
  const tl = useTimeline.getState();
  // Like the toolbar button: without a clip the timeline only offers to make one, not for someone who cannot edit.
  // (It can still be closed if it is already open.)
  if (!tl.open && !canWrite(useAccess.getState().role) && Object.keys(useScene.getState().scene?.clips ?? {}).length === 0) return;
  if (fu.mode !== "design") {
    fu.setMode("design");
    tl.setOpen(true);
  } else tl.toggleOpen();
}

export function attachTimelineShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() !== "m" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (isTextField(e.target) || isInDialog(e.target)) return;
    if (useFlowUi.getState().presenting) return;
    e.preventDefault();
    toggleTimeline();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
