// THE DIALOG IN FRONT, asked of the page itself: every modal of the app hides what is behind it (react-aria marks
// it `inert`, or `aria-hidden` where that is missing), so nothing has to be registered.

const HIDDEN = "[inert],[aria-hidden=true]";

/** The dialog that has the page to itself, the last one opened; null when the app behind can be used. */
export function dialogInFront(): HTMLElement | null {
  if (!Array.from(document.body.children).some((e) => e.matches(HIDDEN))) return null;
  const open = Array.from(document.querySelectorAll<HTMLElement>("[role=dialog],[role=alertdialog]")).filter((d) => !d.closest(HIDDEN));
  return open[open.length - 1] ?? null;
}

/** The same, but for a dialog in the middle of the screen: a popover or a menu, which hangs from its button, is not one. */
export function windowInFront(): HTMLElement | null {
  const d = dialogInFront();
  return d && !d.closest("[data-trigger]") ? d : null;
}

// A button that turns itself off (Change all, once nothing is left to change) loses the focus to the page: Escape no
// longer closed the dialog, and a letter or Delete reached the drawing behind it.
function onKeyDown(e: KeyboardEvent) {
  if (e.target !== document.body && e.target !== document.documentElement) return;
  const dialog = dialogInFront();
  if (!dialog) return;
  dialog.focus({ preventScroll: true });
  // With Ctrl or Cmd it goes on as it is: undoing with the dialog open is useful. So does Tab, from the dialog's start.
  if (e.ctrlKey || e.metaKey || e.key === "Tab") return;
  e.stopImmediatePropagation();
  dialog.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, code: e.code, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true }));
}

/** Gives the keys pressed with nothing focused to the dialog in front, if there is one. Returns how to stop. */
export function keepKeysInDialog(): () => void {
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
