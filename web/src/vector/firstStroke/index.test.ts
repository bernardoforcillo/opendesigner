import { describe, expect, it } from "vitest";
import type { FillLite, NodeLite } from "@/store/types";
import { firstStroke } from "@/vector/firstStroke";

const BLUE: FillLite = { r: 0.1, g: 0.2, b: 0.9, a: 1 };
const path = (closed: boolean, fills = [BLUE]): NodeLite => ({
  id: "v", parentId: "page1", orderKey: "a0", name: "v", visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0,
  fills, strokes: [], kind: "vector", cornerRadius: 0, clipsContent: false,
  vector: { subpaths: [{ closed, anchors: [0, 10].map((x) => ({ x, y: x, inX: 0, inY: 0, outX: 0, outY: 0 })) }] },
});
const BLACK = { r: 0, g: 0, b: 0, a: 1 };

describe("firstStroke", () => {
  it("an open path keeps the colour its line is seen in", () => {
    expect(firstStroke(path(false))).toEqual({ color: BLUE, weight: 1, align: "center" });
    expect(firstStroke(path(false), 4).weight).toBe(4);
  });

  it("anything with an area of its own gets a black one, and so does a line that is not seen", () => {
    expect(firstStroke(path(true)).color).toEqual(BLACK);
    expect(firstStroke({ ...path(false), kind: "rect", vector: undefined }).color).toEqual(BLACK);
    expect(firstStroke(path(false, [{ ...BLUE, a: 0 }])).color).toEqual(BLACK);
    expect(firstStroke(path(false, [])).color).toEqual(BLACK);
  });
});
