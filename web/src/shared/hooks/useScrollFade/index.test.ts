import { describe, expect, it } from "vitest";
import { fadeMask, focusShift, wheelShift } from "@/shared/hooks/useScrollFade";

describe("fadeMask", () => {
  it("is absent when everything fits", () => {
    expect(fadeMask(false, false)).toBeUndefined();
  });

  it("fades only the side that has more", () => {
    expect(fadeMask(false, true)).toBe("linear-gradient(to right, #000, #000 calc(100% - 28px), transparent)");
    expect(fadeMask(true, false)).toBe("linear-gradient(to right, transparent, #000 28px, #000)");
    expect(fadeMask(true, true)).toBe("linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent)");
  });
});

it("a plain wheel moves the strip sideways, up to its ends", () => {
  const strip = { scrollLeft: 0, scrollWidth: 500, clientWidth: 300 };
  const turn = (e: Partial<WheelEvent>) => wheelShift(strip, { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, ...e });
  expect(turn({ deltaY: 100 })).toBe(100);
  expect(turn({ deltaY: 900 })).toBe(200);
  expect(turn({ deltaY: 3, deltaMode: 1 })).toBe(48);
  expect(turn({ deltaY: -100 })).toBe(0);
  // Zoom, a sideways swipe and Shift, which the browser already handles, are left alone.
  expect(turn({ deltaY: 100, ctrlKey: true })).toBe(0);
  expect(turn({ deltaX: 60, deltaY: 10 })).toBe(0);
  expect(turn({ deltaY: 100, shiftKey: true })).toBe(0);
  expect(wheelShift({ ...strip, scrollWidth: 300 }, { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(0);
});

it("brings what Tab reaches out of the edge, and leaves what shows where it is", () => {
  const strip = { left: 100, right: 500 };
  expect(focusShift(strip, { left: 200, right: 300 })).toBe(0);
  expect(focusShift(strip, { left: 480, right: 560 })).toBe(88);
  expect(focusShift(strip, { left: 90, right: 150 })).toBe(-38);
  // Wider than the strip: its beginning.
  expect(focusShift(strip, { left: 300, right: 900 })).toBe(172);
});
