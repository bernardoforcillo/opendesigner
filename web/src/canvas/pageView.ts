import type { Camera } from "@/canvas/camera";
import { worldBoundsOfNode } from "@/canvas/transform";
import { fitSpreadCamera, type Spread } from "@/store/spread";
import type { NodeLite, SceneState } from "@/store/types";

// WHERE THE VIEW IS ON EACH PAGE. The camera is one number set, but a page is a different place:
// arriving on one with the other page's camera would show empty canvas (or the wrong part). Each
// page remembers the camera it was left with; one never visited is framed on its content.

const FIT_MARGIN = 72;

/** The camera that frames a page's top-level content in a w x h box (never beyond 1:1); null for an empty page. */
export function fitPage(scene: SceneState, pageId: string, w: number, h: number): Camera | null {
  if (w <= 0 || h <= 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  // A container with no size of its own (the group an imported PDF or SVG page arrives in) is measured by what
  // it holds: taken as a point, the page opened at 1:1 with its corner in the middle of the window.
  const kids = new Map<string, NodeLite[]>();
  for (const n of scene.nodes.values()) {
    const list = kids.get(n.parentId);
    if (list) list.push(n); else kids.set(n.parentId, [n]);
  }
  const measure = (parentId: string, depth: number) => {
    for (const n of kids.get(parentId) ?? []) {
      if (!n.visible) continue;
      if ((n.width <= 0 || n.height <= 0) && depth < 8 && kids.has(n.id)) { measure(n.id, depth + 1); continue; }
      const b = worldBoundsOfNode(scene, n);
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height);
    }
  };
  measure(pageId, 0);
  if (!Number.isFinite(minX)) return null;
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const zoom = Math.min(1, Math.max(0.02, Math.min((w - 2 * FIT_MARGIN) / bw, (h - 2 * FIT_MARGIN) / bh)));
  return { zoom, x: (w - bw * zoom) / 2 - minX * zoom, y: (h - bh * zoom) / 2 - minY * zoom };
}

/**
 * Whether the canvas changing size should frame the page again, given that nobody moved the view since it was framed.
 * An untouched document: always, its bars are still settling. An edited one: only a sheet, and only when the WIDTH
 * changed, which is a side panel opening or closing -- a book opened beside a panel stayed tiny in a corner once the
 * panel was closed. A banner takes height alone, and must not make the drawing jump; a page without a sheet is framed
 * on its content, so there an edit would change the zoom.
 */
export function framesAgain(o: { edited: boolean; widthChanged: boolean; sheet: boolean }): boolean {
  return !o.edited || (o.sheet && o.widthChanged);
}

/** Whether the view is where the editor put it. By its numbers: going through a page's memory makes a new object of them. */
export function untouched(framed: Camera | null, now: Camera): framed is Camera {
  return framed !== null && framed.zoom === now.zoom && framed.x === now.x && framed.y === now.y;
}

/** Per-page camera memory. */
export class PageCameras {
  private seen = new Map<string, Camera>();
  save(pageId: string, cam: Camera): void { this.seen.set(pageId, { ...cam }); }
  /**
   * The camera to show on `pageId`: the one it was left with; else, for a page with a sheet (a book's page),
   * the whole sheet and its facing page (`spread`), as the Fit button frames it; else its content; else `fallback`.
   */
  restore(scene: SceneState, pageId: string, w: number, h: number, fallback: Camera, spread: Spread | null = null): Camera {
    return this.seen.get(pageId) ?? fitSpreadCamera(scene, pageId, spread, w, h) ?? fitPage(scene, pageId, w, h) ?? fallback;
  }
}
