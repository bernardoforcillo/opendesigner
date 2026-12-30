import { useEffect } from "react";

const isField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

/**
 * What is typed in a panel is saved when the field is left. A press on another layer or on the canvas changes the
 * selection at once: the field was gone before the browser took the focus from it, a removed field tells nobody, and
 * the words were lost without a sound. So the field is left first, before the press does anything.
 *
 * `[data-own-focus]` keeps the focus for itself: the text edited on the canvas decides on its own when it is over.
 */
export function useSettleFieldOnPress(): void {
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const field = document.activeElement;
      if (!isField(field) || field.closest("[data-own-focus]") || !(e.target instanceof Node)) return;
      if (field.contains(e.target) || field.closest("label")?.contains(e.target)) return;
      field.blur();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, []);
}
