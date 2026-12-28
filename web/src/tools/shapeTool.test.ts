import { describe, expect, it } from "vitest";
import { constrainedCorner } from "@/tools/shapeTool";

describe("constrainedCorner", () => {
  const a = { x: 10, y: 10 };
  it("without Shift the corner is where the pointer is", () => {
    expect(constrainedCorner(a, { x: 110, y: 60 }, false)).toEqual({ x: 110, y: 60 });
  });
  it("with Shift the longer side wins and the shape has equal sides, in whichever direction it is dragged", () => {
    expect(constrainedCorner(a, { x: 110, y: 60 }, true)).toEqual({ x: 110, y: 110 });
    expect(constrainedCorner(a, { x: -20, y: 70 }, true)).toEqual({ x: -50, y: 70 });
    expect(constrainedCorner(a, { x: 40, y: -90 }, true)).toEqual({ x: 110, y: -90 });
  });
});
