import { create } from "zustand";
import type { SceneState } from "@/store/types";

// THE SHEET BEING TRIED in the page setup: drawn on the canvas instead of the document's own, and never sent. Only the
// sheet and its lines follow it -- what stands on the page stays where it is, as it does when the setup is applied.

export type SheetPreview = Pick<SceneState, "pages" | "settings">;

export const useSheetPreview = create<{ shown: SheetPreview | null }>(() => ({ shown: null }));

/** The scene with the sheet being tried, to draw the sheet from: the scene itself when nothing is, or for a page the trial does not know. */
export function withSheetPreview(scene: SceneState, pageId: string | null, shown = useSheetPreview.getState().shown): SceneState {
  if (!shown || (pageId !== null && !shown.pages.some((p) => p.id === pageId))) return scene;
  return { ...scene, pages: shown.pages, settings: shown.settings };
}
