import { create } from "zustand";
import { verticalOf } from "@/store/docSettings";
import type { SceneState } from "@/store/types";

// VIEW PREFERENCES that belong to the person, not the document: kept in the browser, never sent.
// The pixel snap rounds a dragged or resized box to a grid of `pixelSnap` world units when no other
// node offers a line to snap to (0 = off). Alt turns snapping off for a gesture, this one included.
// Until the person chooses (null), it is on by whole pixels except in a book: see snapStep.

const KEY = "od.pixelSnap";
export const PIXEL_SNAP_STEPS = [0, 1, 4, 8] as const;

function read(): number | null {
  try {
    const kept = localStorage.getItem(KEY);
    return kept !== null && (PIXEL_SNAP_STEPS as readonly number[]).includes(Number(kept)) ? Number(kept) : null;
  } catch { return null; }
}

export const useViewPrefs = create<{ pixelSnap: number | null; setPixelSnap: (n: number | null) => void; cyclePixelSnap: (from: number) => void }>((set, get) => ({
  pixelSnap: read(),
  setPixelSnap: (pixelSnap) => {
    try { if (pixelSnap === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, String(pixelSnap)); } catch { /* no storage */ }
    set({ pixelSnap });
  },
  cyclePixelSnap: (from) => {
    const i = PIXEL_SNAP_STEPS.indexOf(from as (typeof PIXEL_SNAP_STEPS)[number]);
    get().setPixelSnap(PIXEL_SNAP_STEPS[(i + 1) % PIXEL_SNAP_STEPS.length]);
  },
}));

/**
 * The grid in force. WHOLE PIXELS on a screen unless the person chose otherwise: at a zoom of 31% one pixel of the
 * pointer is three of the design, and a screen came out 516.36 wide, in the panel and in the exported code. Not in
 * a book, whose margins are set in millimetres and do fall between the points.
 */
export function snapStep(scene: Pick<SceneState, "settings"> | null | undefined, chosen: number | null = useViewPrefs.getState().pixelSnap): number {
  return chosen ?? (verticalOf(scene) === "publishing" ? 0 : 1);
}

/** A box just drawn, in the space of its parent, brought to the grid; a side never closes up. */
export function drawnOnGrid<B extends { x: number; y: number; width: number; height: number }>(box: B, step: number): B {
  if (step <= 0) return box;
  return {
    ...box,
    x: roundToGrid(box.x, step), y: roundToGrid(box.y, step),
    width: Math.max(step, roundToGrid(box.width, step)), height: Math.max(step, roundToGrid(box.height, step)),
  };
}

/** `v` rounded to the grid (a step of 0 leaves it as it is). */
export function roundToGrid(v: number, step: number): number {
  return step > 0 ? Math.round(v / step) * step : v;
}
