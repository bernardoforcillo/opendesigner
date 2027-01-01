import { showDockTab } from "@/store/dock";
import { useFlowUi } from "@/store/flowUi";
import { usePanels } from "@/ui/shell/panels";

// "Opacity" or "corner radius" typed in the palette found only an agent, though the field was in the panel beside it.
// These take the person to the field: the panel opens, the section too, and the keyboard is in it.

/** Where a property is: a section of the panel and, in it, a field. Both by the English name they are written with. */
export type PropertyPlace = { section: string; field?: string };

const FOCUSABLE = "input:not([disabled]), select:not([disabled]), button:not([disabled]), textarea:not([disabled])";

function find(places: readonly PropertyPlace[]): HTMLElement | null {
  for (const { section, field } of places) {
    const box = document.querySelector<HTMLElement>(`[data-section="${section}"]`);
    if (!box) continue;
    const title = box.querySelector<HTMLElement>('header [aria-expanded="false"]');
    if (title) title.click();
    const at = field === undefined ? box : box.querySelector(`[data-field="${field}"]`);
    const all = [...(at?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((e) => !e.closest("header"));
    // In a group of choices, the one in force. An empty section (no stroke yet) has only the "+" of its heading.
    const target = all.find((e) => e instanceof HTMLInputElement && e.type === "radio" && e.checked) ?? all[0]
      ?? (field === undefined ? [...box.querySelectorAll<HTMLElement>("header button:not([disabled])")].find((e) => !e.hasAttribute("aria-expanded")) : undefined);
    if (target) return target;
  }
  return null;
}

/** Opens the properties panel on the first of `places` the selection has; `missing` is called when it has none. */
export function showProperty(places: readonly PropertyPlace[], publishing: boolean, missing: () => void): void {
  if (publishing) showDockTab("properties");
  else {
    if (useFlowUi.getState().mode === "dev") useFlowUi.getState().setMode("design");
    if (!usePanels.getState().right) usePanels.getState().toggle("right");
  }
  // The palette is closing and gives the focus back; the panel, or its section, may still have to be drawn.
  let tries = 0;
  const look = () => {
    const target = find(places);
    if (target) {
      target.scrollIntoView?.({ block: "center" });
      target.focus();
      if (target instanceof HTMLInputElement && target.type !== "range" && target.type !== "radio") target.select?.();
      return;
    }
    if (++tries < 8) setTimeout(look, 50);
    else missing();
  };
  setTimeout(look, 80);
}
