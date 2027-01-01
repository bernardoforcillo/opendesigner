import { afterEach, describe, expect, it } from "vitest";
import { drawnOnGrid, snapStep, useViewPrefs } from "@/store/viewPrefs";

afterEach(() => useViewPrefs.getState().setPixelSnap(null));

describe("the pixel grid", () => {
  it("is whole pixels on a screen, nothing in a book, and what the person chose everywhere", () => {
    expect(snapStep({})).toBe(1);
    expect(snapStep(null)).toBe(1);
    expect(snapStep({ settings: { vertical: "publishing" } })).toBe(0);
    useViewPrefs.getState().cyclePixelSnap(1);
    expect(snapStep({ settings: { vertical: "publishing" } })).toBe(4);
    useViewPrefs.getState().cyclePixelSnap(8);
    expect(snapStep({})).toBe(0);
  });

  it("brings a drawn box to the grid without closing a side", () => {
    expect(drawnOnGrid({ x: 12.4, y: -3.6, width: 99.6, height: 0.2 }, 1)).toEqual({ x: 12, y: -4, width: 100, height: 1 });
    expect(drawnOnGrid({ x: 12.4, y: 1, width: 9, height: 9 }, 0)).toEqual({ x: 12.4, y: 1, width: 9, height: 9 });
  });
});
