import { afterEach, describe, expect, it, vi } from "vitest";
import { borderReach, castsAsOne, fadesAsOne, reachOf, solidOf, unshadowedOf } from "@/renderer/opacityGroup";
import { nodesToSvg } from "@/export/svg";
import type { NodeLite } from "@/store/types";

const black = { r: 0, g: 0, b: 0, a: 1 };
const node = (over: Partial<NodeLite> = {}): NodeLite => ({
  id: "n", parentId: "p", orderKey: "a", name: "n", visible: true, opacity: 0.5, x: 0, y: 0, width: 40, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 1, a: 1 }], strokes: [{ color: black, weight: 8, align: "center" }], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
afterEach(() => vi.unstubAllGlobals());

describe("fadesAsOne", () => {
  it("is for a fill under a border, at an opacity that would show one through the other", () => {
    expect(fadesAsOne(node())).toBe(true);
    expect(fadesAsOne(node({ opacity: 1 }))).toBe(false);
    expect(fadesAsOne(node({ opacity: 0 }))).toBe(false);
    expect(fadesAsOne(node({ strokes: [] }))).toBe(false);
    expect(fadesAsOne(node({ kind: "frame", fills: [] }))).toBe(false);
    expect(fadesAsOne(node({ kind: "vector", fills: [] }))).toBe(false);
    expect(fadesAsOne(node({ kind: "vector", fills: [], strokes: [{ color: black, weight: 2, align: "center", endCap: "arrow" }] }))).toBe(true);
  });

  it("is for a shape over its shadow, with a border or without", () => {
    const effects: NodeLite["effects"] = [{ kind: "dropShadow", color: black, offsetX: 2, offsetY: 4, blur: 6 }];
    expect(fadesAsOne(node({ strokes: [], effects }))).toBe(true);
    expect(fadesAsOne(node({ kind: "image", strokes: [], effects }))).toBe(true);
    expect(fadesAsOne(node({ kind: "image" }))).toBe(false);
  });

  it("reaches the point of a sharp corner, which its layer would cut", () => {
    expect(reachOf(node())).toBe(5);
    expect(reachOf(node({ kind: "star" }))).toBeGreaterThanOrEqual(40);
  });

  it("is not for what blurs its background, which has to see it", () => {
    expect(fadesAsOne(node({ effects: [{ kind: "backgroundBlur", radius: 4 }] }))).toBe(false);
  });

  it("draws the same opaque copy every time", () => {
    const n = node({ blendMode: "multiply" });
    expect(solidOf(n)).toMatchObject({ opacity: 1, blendMode: undefined });
    expect(solidOf(n)).toBe(solidOf(n));
  });
});

describe("castsAsOne", () => {
  const effects: NodeLite["effects"] = [{ kind: "dropShadow", color: black, offsetX: 2, offsetY: 4, blur: 6 }, { kind: "innerShadow", color: black, offsetX: 1, offsetY: 1, blur: 2 }, { kind: "layerBlur", radius: 2 }];
  const cast = effects!.slice(0, 1);

  it("is for a border that goes outside a filled shape with a shadow", () => {
    expect(castsAsOne(node({ effects }))).toBe(true);
    expect(castsAsOne(node())).toBe(false);
    expect(castsAsOne(node({ effects, fills: [] }))).toBe(false);
    const inside: NodeLite["strokes"] = [{ color: black, weight: 8, align: "inside" }];
    expect(castsAsOne(node({ effects: cast, strokes: inside }))).toBe(false);
    expect(castsAsOne(node({ effects, strokes: inside }))).toBe(true); // blurred together
    expect(castsAsOne(node({ effects, strokes: [] }))).toBe(false);
  });

  it("draws the node once more without its shadows, so it does not ask again", () => {
    const bare = unshadowedOf(node({ effects }));
    expect(bare.effects).toEqual([effects![1]]);
    expect(castsAsOne(bare)).toBe(false);
  });

  it("the border reaches as far as it goes outside", () => {
    expect(borderReach(node())).toBe(4);
    expect(borderReach(node({ strokes: [{ color: black, weight: 8, align: "outside" }] }))).toBe(8);
    expect(borderReach(node({ strokes: [{ color: black, weight: 8, align: "outside", sides: { top: 1, right: 0, bottom: 0, left: 0 } }] }))).toBe(0);
  });
});

describe("the SVG", () => {
  const svg = (n: NodeLite) => nodesToSvg([n], { x: 0, y: 0, width: 40, height: 40 }, () => 0);

  it("puts one opacity around a node of several elements", () => {
    const out = svg(node({ strokes: [{ color: black, weight: 4, align: "inside", sides: { top: 0, right: 0, bottom: 4, left: 0 } }] }));
    expect(out.match(/ opacity="/g)).toHaveLength(1);
    expect(out).toContain('<g opacity="0.5">');
  });

  it("blends around the clip and not inside it, where there is nothing to blend with", () => {
    const out = svg(node({ opacity: 1, blendMode: "multiply", exportClips: [{ x: 0, y: 0, width: 40, height: 40, rotation: 0 }] }));
    expect(out).toMatch(/<g style="mix-blend-mode:multiply"><g clip-path=/);
    expect(out.match(/mix-blend-mode/g)).toHaveLength(1);
  });
});
