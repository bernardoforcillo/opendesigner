import { describe, expect, it } from "vitest";
import { nodesToEps } from "@/export/eps";
import { expandInstances } from "@/export/expand";
import { exportRegion } from "@/export/region";
import { nodesToSvg } from "@/export/svg";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

// Each of these left the editor looking right and came out of a file wrong, without a word.

const node = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 100, rotation: 0,
  fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const sceneOf = (...nodes: NodeLite[]): SceneState => {
  const s = emptyScene("d", "t");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  return s;
};
const measure = (s: string) => s.length * 8;
const region = (s: SceneState, ...ids: string[]) => exportRegion(s, ids, "selection", measure)!;
const svg = (s: SceneState, ...ids: string[]) => { const r = region(s, ...ids); return nodesToSvg(r.nodes, r.bounds, measure); };
const stroke = (align: "center" | "inside" | "outside", weight = 10) => ({ color: { r: 0, g: 0, b: 1, a: 1 }, weight, align });
const line = (over: Partial<NodeLite> = {}) => node("line", {
  kind: "vector", height: 0, fills: [], strokes: [stroke("center", 2)],
  vector: { subpaths: [{ closed: false, anchors: [0, 100].map((x) => ({ x, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 })) }] }, ...over,
});

describe("a file shows what the canvas shows", () => {
  it("a group keeps its place in the scene the PNG is drawn from", () => {
    const s = sceneOf(node("g", { kind: "group", width: 0, height: 0, x: 50 }), node("a", { parentId: "g" }));
    const r = region(s, "g");
    expect([...r.scene.nodes.ids()].sort()).toEqual(["a", "g"]);
    expect(r.nodes.map((n) => n.id)).toEqual(["a"]);
    expect(r.bounds).toEqual({ x: 50, y: 0, width: 100, height: 100 });
  });

  it("a masked photo is as large as its mask, down to what sits in a group", () => {
    const s = sceneOf(
      node("g", { kind: "group", width: 0, height: 0 }), node("m", { parentId: "g", kind: "ellipse", x: 10, y: 10, width: 40, height: 40, isMask: true }),
      node("n", { parentId: "g", kind: "group", width: 0, height: 0 }), node("p", { parentId: "n" }),
    );
    expect(region(s, "g").bounds).toEqual({ x: 10, y: 10, width: 40, height: 40 });
    expect(svg(s, "g")).toMatch(/<g clip-path="url\(#m0\)"><rect/);
    // Asked for on its own, the mask is the shape it is.
    expect(svg(s, "m")).toContain("<ellipse");
  });

  it("an instance shows its component, nested ones too, and one that holds itself ends", () => {
    const s = sceneOf(
      node("card", { kind: "frame", x: 500 }), node("title", { parentId: "card", x: 5, width: 20 }),
      node("inner", { parentId: "card", kind: "instance", x: 40, instance: { componentId: "dot", overrides: [] } }),
      node("dotRoot", { kind: "ellipse", x: 900, width: 8, height: 8 }),
      node("copy", { kind: "instance", x: 200, instance: { componentId: "card", overrides: [{ masterNodeId: "title", fills: [{ r: 0, g: 1, b: 0, a: 1 }] }] } }),
      node("loopRoot", { kind: "frame", x: 700 }), node("again", { parentId: "loopRoot", kind: "instance", instance: { componentId: "loop", overrides: [] } }),
    );
    s.components = { card: { rootNodeId: "card", name: "Card" }, dot: { rootNodeId: "dotRoot", name: "Dot" }, loop: { rootNodeId: "loopRoot", name: "Loop" } };
    const open = expandInstances(s);
    expect([...open.nodes.values()].some((n) => n.kind === "instance")).toBe(false);
    const out = svg(open, "copy");
    expect(out).toContain('x="205"');
    expect(out).toContain("rgb(0,255,0)");
    expect(out).toContain('<ellipse cx="244" cy="4" rx="4"');
    expect([...expandInstances(s).nodes.ids()]).toEqual([...open.nodes.ids()]);
  });

  it("an instance has the turn, opacity and blending of its component", () => {
    const s = sceneOf(
      node("root", { rotation: 30, opacity: 0.5, blendMode: "multiply" }),
      node("copy", { kind: "instance", x: 200, rotation: 15, opacity: 0.9, instance: { componentId: "c", overrides: [] } }),
      node("faint", { kind: "instance", x: 400, instance: { componentId: "c", overrides: [{ masterNodeId: "root", opacity: 0.2 }] } }),
    );
    s.components = { c: { rootNodeId: "root", name: "C" } };
    const open = expandInstances(s);
    expect(open.nodes.at("copy")).toMatchObject({ x: 200, rotation: 45, opacity: 0.5, blendMode: "multiply" });
    expect(open.nodes.at("faint")).toMatchObject({ rotation: 30, opacity: 0.2 });
  });

  it("a turned shape is turned, and not cropped", () => {
    const s = sceneOf(node("a", { rotation: 45 }));
    expect(svg(s, "a")).toContain('<g transform="rotate(45 50 50)"><rect');
    expect(region(s, "a").bounds.width).toBeCloseTo(141.42, 1);
    const r = region(s, "a");
    expect(nodesToEps(r.nodes, r.bounds, measure, "t").eps).toContain("50 50 translate 45 rotate -50 -50 translate");
  });

  it("strokes and shadows are inside the file, on the side they were put on", () => {
    expect(region(sceneOf(node("a", { strokes: [stroke("center", 1)] })), "a").bounds).toEqual({ x: -1, y: -1, width: 102, height: 102 });
    const out = sceneOf(node("a", { strokes: [stroke("outside")], cornerRadius: 4 }));
    expect(region(out, "a").bounds).toEqual({ x: -10, y: -10, width: 120, height: 120 });
    expect(svg(out, "a")).toContain('<rect x="-5" y="-5" width="110" height="110" rx="9"');
    const inside = sceneOf(node("a", { strokes: [stroke("inside")] }));
    expect(region(inside, "a").bounds).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(svg(inside, "a")).toContain('<rect x="5" y="5" width="90" height="90"');
    const shadow = sceneOf(node("a", { effects: [{ kind: "dropShadow", offsetX: 0, offsetY: 4, blur: 8, color: { r: 0, g: 0, b: 0, a: 1 } }] } as Partial<NodeLite>));
    expect(region(shadow, "a").bounds.height).toBeGreaterThan(110);
  });

  it("a horizontal line is there, with its arrowhead whole", () => {
    expect(region(sceneOf(line()), "line").bounds).toEqual({ x: -1, y: -1, width: 102, height: 2 });
    expect(svg(sceneOf(line()), "line")).toContain("<path");
    expect(region(sceneOf(line({ strokes: [{ ...stroke("center", 2), endCap: "triangle" }] })), "line").bounds.height).toBeGreaterThan(6);
  });

  it("a pen line with no stroke is the hairline of the canvas", () => {
    const out = svg(sceneOf(line({ strokes: [], fills: [{ r: 0, g: 0, b: 1, a: 1 }] })), "line");
    expect(out).toContain('stroke="rgb(0,0,255)" stroke-width="1.5" stroke-linecap="round"');
    expect(svg(sceneOf(line({ strokes: [], meta: { "vector.hairline": "0" } })), "line")).not.toContain("stroke=");
  });

  it("a star's stroke is on its side, and its tips are not cropped", () => {
    const star = (align: "inside" | "outside") => sceneOf(node("s", { kind: "star", points: 5, innerRatio: 0.4, rotation: 10, strokes: [stroke(align)] }), node("z", { x: 300 }));
    for (const align of ["inside", "outside"] as const) {
      const out = svg(star(align), "s", "z");
      expect(out).toContain('stroke-width="20" stroke-miterlimit="10"');
      expect(out.match(/<g clip-path="url\(#m0\)">/g)?.length).toBe(1); // the stroke only: not the star, not what follows
    }
    const upright = (align: "inside" | "outside") => region(sceneOf(node("s", { kind: "star", points: 5, innerRatio: 0.4, strokes: [stroke(align)] })), "s").bounds;
    expect(upright("outside").y).toBeLessThan(-20);
    expect(upright("inside").y).toBe(0);
  });
});
