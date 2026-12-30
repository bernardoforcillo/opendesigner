import { describe, expect, it } from "vitest";
import { coverage, nodeBitmap } from "@/pdf/write/pdfPicture";
import type { NodeLite } from "@/store/types";

const black = { r: 0, g: 0, b: 0, a: 1 }, red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
const node = (over: Partial<NodeLite> = {}): NodeLite => ({
  id: "n", parentId: "p", orderKey: "a", name: "n", visible: true, opacity: 1, x: 30, y: 40, width: 40, height: 20, rotation: 0,
  fills: [blue], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
type Bitmap = NonNullable<ReturnType<typeof nodeBitmap>>;
/** The colour at (x, y) from the corner of the node. */
const at = (b: Bitmap | null, x: number, y: number): number[] => {
  const i = Math.floor(((x - b!.x) / b!.w) * b!.width), j = Math.floor(((y - b!.y) / b!.h) * b!.height);
  return [...b!.rgba.slice((j * b!.width + i) * 4, (j * b!.width + i) * 4 + 4)];
};

describe("coverage", () => {
  const box = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const;
  it("counts the part of a cell that is covered", () => {
    expect([...coverage([box(0.5, 0, 1, 0.5)], "nonzero", 0, 0, 1, 2, 1)]).toEqual([0.25, 0.25]);
  });
  it("two areas that overlap merge, or leave a hole, as the rule says", () => {
    const rings = [box(0, 0, 3, 1), box(1, 0, 1, 1)];
    expect([...coverage(rings, "nonzero", 0, 0, 1, 3, 1)]).toEqual([1, 1, 1]);
    expect([...coverage(rings, "evenodd", 0, 0, 1, 3, 1)]).toEqual([1, 0, 1]);
  });
  it("what is outside the grid does not wrap to its other side", () => {
    expect([...coverage([box(-5, -5, 6, 20)], "nonzero", 0, 0, 1, 3, 2)]).toEqual([1, 0, 0, 1, 0, 0]);
  });
});

describe("nodeBitmap", () => {
  const blur = { mode: "blur", color: black, sigma: 0 } as const;
  it("keeps the colours of the fill and of a border outside, inside or around the edge", () => {
    const b = (align: "center" | "inside" | "outside") => nodeBitmap(node({ strokes: [{ color: red, weight: 4, align }] }), blur);
    expect([at(b("center"), 20, 10), at(b("center"), -1, 10), at(b("center"), 1, 10), at(b("center"), 3, 10)]).toEqual([[0, 0, 255, 255], [255, 0, 0, 255], [255, 0, 0, 255], [0, 0, 255, 255]]);
    expect([at(b("outside"), -3, 10), at(b("outside"), 1, 10)]).toEqual([[255, 0, 0, 255], [0, 0, 255, 255]]);
    expect([at(b("inside"), -0.6, 10)[3], at(b("inside"), 3, 10), at(b("inside"), 5, 10)]).toEqual([0, [255, 0, 0, 255], [0, 0, 255, 255]]);
  });
  it("a shadow is the tinted node put elsewhere, as light as what casts it", () => {
    const b = nodeBitmap(node({ fills: [{ ...blue, a: 0.5 }] }), { mode: "drop", color: red, dx: 10, dy: 5, sigma: 0 });
    expect(at(b, 45, 20)).toEqual([255, 0, 0, 128]);
    expect([b!.x, b!.y]).toEqual([9, 4]);
  });
  it("a frame without a fill casts the shadow of its border only", () => {
    const b = nodeBitmap(node({ kind: "frame", fills: [], strokes: [{ color: black, weight: 4, align: "center" }] }), { mode: "drop", color: red, sigma: 0 });
    expect([at(b, 0, 10)[3], at(b, 20, 10)[3]]).toEqual([255, 0]);
  });
  it("has nothing for a blurred gradient or a dashed border", () => {
    const gradient = { kind: "linear" as const, x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ color: red, position: 0 }, { color: blue, position: 1 }] };
    expect(nodeBitmap(node({ fills: [{ ...red, gradient }] }), blur)).toBeNull();
    expect(nodeBitmap(node({ kind: "vector", vector: { subpaths: [{ closed: false, anchors: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 9, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }] }] }, meta: { "stroke.dash": "2,2" }, strokes: [{ color: red, weight: 2, align: "center" }] }), blur)).toBeNull();
  });
});
