import type { Camera } from "@/canvas/camera";
import type { Spread } from "@/store/spread";
import type { SceneState } from "@/store/types";

// THE PAPER OF A SIZED PAGE. A page with a size prints on a white sheet, and PDF and EPUB say so; on screen it used to
// show the editor's own ground instead, grey in the light theme and near-black in the dark one, where the black text
// of a book could not be read at all. The sheets are plain elements UNDER the scene's canvases, so every renderer
// (2D, GPU, cached layers) draws over them without knowing, and an export never sees them.

export interface SheetRect { x: number; y: number; width: number; height: number }

/** The sheets in view, in screen px cut to the view: the page's, then the facing page's in a spread. */
export function sheetRects(
  scene: Pick<SceneState, "pages">, pageId: string | null | undefined, spread: Pick<Spread, "pageId" | "dx"> | null, cam: Camera, viewW: number, viewH: number,
): (SheetRect | null)[] {
  const of = (id: string | undefined, dx: number): SheetRect | null => {
    const p = scene.pages.find((o) => o.id === id);
    if (!p?.width || !p.height) return null;
    // Cut to the view: zoomed far in, an element as large as the whole sheet is a hundred thousand pixels wide.
    const x0 = Math.max(0, cam.x + dx * cam.zoom), y0 = Math.max(0, cam.y);
    const x1 = Math.min(viewW, cam.x + (dx + p.width) * cam.zoom), y1 = Math.min(viewH, cam.y + p.height * cam.zoom);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  };
  const current = scene.pages.some((p) => p.id === pageId) ? pageId! : scene.pages[0]?.id;
  return [of(current, 0), spread ? of(spread.pageId, spread.dx) : null];
}

/** Puts the children of `host` where the sheets are; a child without a sheet is hidden. */
export function placeSheets(host: HTMLElement, rects: readonly (SheetRect | null)[]): void {
  for (let i = 0; i < host.children.length; i++) {
    const el = host.children[i] as HTMLElement, r = rects[i];
    el.style.display = r ? "block" : "none";
    if (!r) continue;
    el.style.left = `${r.x}px`;
    el.style.top = `${r.y}px`;
    el.style.width = `${r.width}px`;
    el.style.height = `${r.height}px`;
  }
}
