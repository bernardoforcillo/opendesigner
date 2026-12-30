import type { KeyboardEvent } from "react";
import { isInDialog } from "@/tools/toolManager";

/**
 * Enter and Escape give the keyboard back to the canvas. A panel field that kept the focus after its value was
 * confirmed swallowed every key that followed: H, V, T and the arrows did nothing, and nothing said why.
 * Enter confirms and leaves; Escape puts back the value the field had (`revert`) and leaves.
 *
 * Not inside a dialog, where there is no canvas to go back to and Escape closes the dialog. The blur waits for
 * the next task: a field that also confirms when it loses the focus would otherwise send the same value twice,
 * before the first one has come back as its new value.
 */
export function leaveOnEnterOrEscape(e: KeyboardEvent<HTMLInputElement>, revert?: () => void): void {
  // `isComposing`: an Enter that picks a word in an input method is not a confirmation.
  if ((e.key !== "Enter" && e.key !== "Escape") || e.nativeEvent.isComposing || isInDialog(e.currentTarget)) return;
  if (e.key === "Escape") revert?.();
  const field = e.currentTarget;
  setTimeout(() => field.blur(), 0);
}

/** The same for a field that keeps its own text (`defaultValue`): Escape puts back the text it was opened with. */
export function leaveTyped(e: KeyboardEvent<HTMLInputElement>): void {
  const field = e.currentTarget;
  leaveOnEnterOrEscape(e, () => { field.value = field.defaultValue; });
}
