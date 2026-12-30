import { nodesOf } from "@/store/nodeMap";
import { describe, it, expect, vi, afterEach } from "vitest";
import { drawScene, firstBlur, firstShadow } from "@/renderer/canvasRenderer";
import { emptyScene } from "@/store/types";
import type { EffectLite, NodeLite, SceneState } from "@/store/types";

class FakePath2D { rect() {} roundRect() {} ellipse() {} addPath() {} moveTo() {} lineTo() {} bezierCurveTo() {} closePath() {} }

function rectNode(effects?: EffectLite[], over: Partial<NodeLite> = {}): NodeLite {
  return {
    id: "n", parentId: "page1", orderKey: "a0", name: "n", visible: true, opacity: 1,
    x: 0, y: 0, width: 50, height: 40, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
    ...(effects ? { effects } : {}), ...over,
  };
}

function sceneOf(n: NodeLite): SceneState {
  const s = emptyScene("d", "t");
  return { ...s, nodes: nodesOf({ n }) };
}

// Records the shadow/filter state AT THE TIME of fill and stroke, and how many
// save/restores were left open.
function recCtx(scale = 1) {
  const drawn: string[] = [];
  const log: { at: string; op?: string; shadowBlur: number; shadowColor: string; ox: number; oy: number; filter: string }[] = [];
  let depth = 0;
  const stack: Record<string, unknown>[] = [];
  const ctx: Record<string, unknown> = {
    canvas: { width: 800, height: 600 },
    font: "", textBaseline: "", textAlign: "", fillStyle: "", strokeStyle: "",
    lineWidth: 0, globalAlpha: 1, lineCap: "", lineJoin: "",
    shadowBlur: 0, shadowColor: "rgba(0, 0, 0, 0)", shadowOffsetX: 0, shadowOffsetY: 0, filter: "none",
    setTransform: () => {}, clearRect: () => {}, translate: () => {}, rotate: () => {}, transform: () => {},
    getTransform: () => ({ a: scale, b: 0 }),
    measureText: (s: string) => ({ width: s.length * 10 }),
    clip: () => {}, drawImage: () => { drawn.push(String(ctx.filter)); }, globalCompositeOperation: "source-over", fillText: () => {}, strokeText: () => {},
    save: () => {
      depth++;
      stack.push({ shadowBlur: ctx.shadowBlur, shadowColor: ctx.shadowColor, shadowOffsetX: ctx.shadowOffsetX, shadowOffsetY: ctx.shadowOffsetY, filter: ctx.filter });
    },
    restore: () => { depth--; Object.assign(ctx, stack.pop()); },
  };
  const snap = (at: string) => log.push({
    at, op: ctx.globalCompositeOperation as string, shadowBlur: ctx.shadowBlur as number, shadowColor: ctx.shadowColor as string,
    ox: ctx.shadowOffsetX as number, oy: ctx.shadowOffsetY as number, filter: ctx.filter as string,
  });
  ctx.fill = (_p?: unknown, rule?: string) => snap(rule === "evenodd" ? "evenodd" : "fill");
  ctx.stroke = () => snap("stroke");
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log, drawn, depth: () => depth, raw: ctx };
}

const cam = (zoom: number) => ({ x: 0, y: 0, zoom });
const shadow = (over: Partial<Extract<EffectLite, { kind: "dropShadow" }>> = {}): EffectLite => ({
  kind: "dropShadow", color: { r: 0, g: 0, b: 0, a: 0.5 }, offsetX: 2, offsetY: 4, blur: 6, ...over,
});

describe("effects in the canvas", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a shadow sets shadow* in device units (world * zoom)", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx(2); // zoom 2, dpr 1
    drawScene(r.ctx, sceneOf(rectNode([shadow()])), cam(2));
    expect(r.log[0]).toMatchObject({ at: "fill", shadowBlur: 12, ox: 4, oy: 8, shadowColor: "rgba(0, 0, 0, 0.5)" });
  });

  it("the scale comes from the context's transform, so it includes the dpr", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx(3); // es. zoom 1.5 * dpr 2
    drawScene(r.ctx, sceneOf(rectNode([shadow({ blur: 2, offsetX: 1, offsetY: 1 })])), cam(1.5));
    expect(r.log[0]).toMatchObject({ shadowBlur: 6, ox: 3, oy: 3 });
  });

  it("blur sets filter blur(px)", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx(2);
    drawScene(r.ctx, sceneOf(rectNode([{ kind: "layerBlur", radius: 5 }])), cam(2));
    expect(r.log[0].filter).toBe("blur(10px)");
  });

  it("without effects there is no extra save/restore and no dirty state", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    drawScene(r.ctx, sceneOf(rectNode()), cam(1));
    expect(r.log[0]).toMatchObject({ shadowBlur: 0, filter: "none" });
    expect(r.depth()).toBe(0);
  });

  it("effects do not spill onto the next node", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    const s = emptyScene("d", "t");
    s.nodes = s.nodes.set("a", rectNode([shadow()], { id: "a", orderKey: "a0" }));
    s.nodes = s.nodes.set("b", rectNode(undefined, { id: "b", orderKey: "a1" }));
    drawScene(r.ctx, s, cam(1));
    expect(r.log).toHaveLength(2);
    expect(r.log[0].shadowBlur).toBe(6);
    expect(r.log[1]).toMatchObject({ shadowBlur: 0, filter: "none" });
    expect(r.depth()).toBe(0);
  });

  it("the shadow turns with the shape, as on the page and in the files", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    r.raw.getTransform = () => ({ a: 0, b: 2 }); // a quarter turn, at twice the size
    drawScene(r.ctx, sceneOf(rectNode([shadow()])), cam(1));
    expect(r.log[0]!.ox).toBeCloseTo(-8);
    expect(r.log[0]!.oy).toBeCloseTo(4);
  });

  it("with a fill the stroke does not redo the shadow (no double dark border)", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    const n = rectNode([shadow()], { strokes: [{ color: { r: 1, g: 0, b: 0, a: 1 }, weight: 2, align: "center" }] });
    drawScene(r.ctx, sceneOf(n), cam(1));
    const fill = r.log.find((l) => l.at === "fill")!;
    const stroke = r.log.find((l) => l.at === "stroke")!;
    expect(fill.shadowColor).toBe("rgba(0, 0, 0, 0.5)");
    expect(["transparent", "rgba(0, 0, 0, 0)"]).toContain(stroke.shadowColor); // none, set or never given
  });

  it("a card casts the shadow of its outer edge, without a layer of its own", () => {
    const edges: number[][] = [];
    vi.stubGlobal("Path2D", class extends FakePath2D { rect(...r: number[]) { edges.push(r); } });
    vi.stubGlobal("OffscreenCanvas", class { constructor() { throw new Error("no layer"); } });
    const r = recCtx();
    drawScene(r.ctx, sceneOf(rectNode([shadow(), shadow({ blur: 20 })], { strokes: [{ color: { r: 1, g: 0, b: 0, a: 1 }, weight: 4, align: "center" }] })), cam(1));
    expect(edges[0]).toEqual([-2, -2, 54, 44]);
    expect(r.log.map((l) => [l.at, l.shadowBlur])).toEqual([["fill", 20], ["fill", 6], ["fill", 0], ["stroke", 0]]);
    expect(r.depth()).toBe(0);
  });

  it("nor does the line around a path, which would cast it on the fill", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const at = (x: number, y: number) => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0 });
    const colours = (closed: boolean) => {
      const r = recCtx();
      drawScene(r.ctx, sceneOf(rectNode([shadow()], { kind: "vector", vector: { subpaths: [{ closed: true, anchors: [at(0, 0), at(40, 0), at(20, 30)] }, { closed, anchors: [at(0, 40), at(40, 40), at(20, 60)] }] } })), cam(1));
      return Object.fromEntries(r.log.map((l) => [l.at, l.shadowColor]));
    };
    expect(colours(true)).toMatchObject({ evenodd: "rgba(0, 0, 0, 0.5)", stroke: "transparent" });
    expect(colours(false)).toMatchObject({ stroke: "rgba(0, 0, 0, 0.5)" });
  });

  it("without a fill the shadow comes from the stroke", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    const n = rectNode([shadow()], { fills: [], strokes: [{ color: { r: 1, g: 0, b: 0, a: 1 }, weight: 2, align: "center" }] });
    drawScene(r.ctx, sceneOf(n), cam(1));
    const stroke = r.log.find((l) => l.at === "stroke")!;
    expect(stroke.shadowColor).toBe("rgba(0, 0, 0, 0.5)");
  });
});

describe("firstShadow / firstBlur", () => {
  it("they take the first of their type; a null blur does not count", () => {
    const n = rectNode([
      { kind: "layerBlur", radius: 0 },
      shadow({ blur: 1 }), shadow({ blur: 9 }),
      { kind: "layerBlur", radius: 4 },
    ]);
    expect(firstShadow(n)).toMatchObject({ blur: 1 });
    expect(firstBlur(n)).toMatchObject({ radius: 4 });
    expect(firstShadow(rectNode())).toBeUndefined();
    expect(firstBlur(rectNode())).toBeUndefined();
  });
});

describe("frames without a fill", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("it is not filled (it is transparent); a rectangle without a fill is", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const frame = recCtx();
    drawScene(frame.ctx, sceneOf(rectNode(undefined, { kind: "frame", fills: [] })), cam(1));
    expect(frame.log.filter((l) => l.at === "fill")).toHaveLength(0);
    const rect = recCtx();
    drawScene(rect.ctx, sceneOf(rectNode(undefined, { fills: [] })), cam(1));
    expect(rect.log.filter((l) => l.at === "fill")).toHaveLength(1);
  });

  it("a frame WITH a fill is filled", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    drawScene(r.ctx, sceneOf(rectNode(undefined, { kind: "frame" })), cam(1));
    expect(r.log.filter((l) => l.at === "fill")).toHaveLength(1);
  });

  it("the blend mode is the composite operation while the node draws, then back to normal", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    drawScene(r.ctx, sceneOf(rectNode(undefined, { blendMode: "multiply" })), cam(1));
    expect(r.log[0].op).toBe("multiply");
    expect(r.raw.globalCompositeOperation).toBe("source-over");
  });

  it("several drop shadows: the extra ones are drawn first, parked off canvas", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    drawScene(r.ctx, sceneOf(rectNode([shadow(), shadow({ offsetX: 8, blur: 2 })])), cam(1));
    const fills = r.log.filter((l) => l.at === "fill");
    expect(fills).toHaveLength(2);
    expect(fills[0]).toMatchObject({ ox: 100008, shadowBlur: 2 });
    expect(fills[1]).toMatchObject({ ox: 2, shadowBlur: 6 });
    expect(r.depth()).toBe(0);
  });

  it("an inner shadow is an even-odd ring filled inside the clip, after the node", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    const inner: EffectLite = { kind: "innerShadow", color: { r: 1, g: 1, b: 1, a: 1 }, offsetX: 0, offsetY: 3, blur: 4 };
    drawScene(r.ctx, sceneOf(rectNode([inner])), cam(1));
    expect(r.log.map((l) => l.at)).toEqual(["fill", "evenodd"]);
    expect(r.log[1]).toMatchObject({ oy: 3, shadowBlur: 4 });
    expect(r.depth()).toBe(0);
  });

  it("a background blur redraws the canvas blurred under the node", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx(2);
    drawScene(r.ctx, sceneOf(rectNode([{ kind: "backgroundBlur", radius: 5 }])), cam(2));
    expect(r.drawn).toEqual(["blur(10px)"]);
    expect(r.depth()).toBe(0);
  });

  it("a mask is not drawn: it clips what comes after it, and the clip ends with its siblings", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    const clips: number[] = [];
    (r.raw as Record<string, unknown>).clip = () => clips.push((r.log.length));
    const s = emptyScene("d", "t");
    s.nodes = s.nodes.set("m", rectNode(undefined, { id: "m", orderKey: "a0", isMask: true }));
    s.nodes = s.nodes.set("a", rectNode(undefined, { id: "a", orderKey: "a1" }));
    drawScene(r.ctx, s, cam(1));
    // One fill (the node above the mask, not the mask) and the clip came BEFORE it.
    expect(r.log.filter((l) => l.at === "fill")).toHaveLength(1);
    expect(clips).toEqual([0]);
    expect(r.depth()).toBe(0);
  });

  it("the stroke style in the meta (cap, join, dash) is set while stroking and put back after", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const r = recCtx();
    const seen: { cap: unknown; join: unknown; dash: number[] }[] = [];
    let dash: number[] = [];
    (r.raw as Record<string, unknown>).setLineDash = (d: number[]) => { dash = d; };
    (r.raw as Record<string, unknown>).stroke = () => seen.push({ cap: r.raw.lineCap, join: r.raw.lineJoin, dash });
    const n = rectNode(undefined, {
      strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 2, align: "center" }],
      meta: { "stroke.cap": "round", "stroke.join": "bevel", "stroke.dash": "4,2" },
    });
    drawScene(r.ctx, sceneOf(n), cam(1));
    expect(seen).toEqual([{ cap: "round", join: "bevel", dash: [4, 2] }]);
    expect(r.raw.lineCap).toBe("butt");
    expect(dash).toEqual([]);
  });

  it("an image fill is a pattern scaled by its mode (cover for fill, contain for fit, natural for tile); flat until it arrives", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    const transforms: number[][] = [];
    vi.stubGlobal("DOMMatrix", class { constructor(public v: number[]) { transforms.push(v); } });
    const img = { width: 100, height: 50 } as unknown as HTMLImageElement;
    const run = (mode: "fill" | "fit" | "tile", status: "ready" | "loading") => {
      const r = recCtx();
      const made: string[] = [];
      (r.raw as Record<string, unknown>).createPattern = (_i: unknown, rep: string) => { made.push(rep); return { setTransform() {} }; };
      const n = rectNode(undefined, { width: 200, height: 200, fills: [{ r: 0.8, g: 0.8, b: 0.8, a: 1, image: { assetHash: "a".repeat(64), mode } }] });
      drawScene(r.ctx, sceneOf(n), cam(1), { images: { get: () => ({ status, image: status === "ready" ? img : null }) } as never });
      return { made, fill: r.raw.fillStyle };
    };
    expect(run("fill", "ready").made).toEqual(["no-repeat"]);
    expect(transforms.at(-1)).toEqual([4, 0, 0, 4, -100, 0]); // cover 200x200 with 100x50: scale 4, centered in x
    run("fit", "ready");
    expect(transforms.at(-1)).toEqual([2, 0, 0, 2, 0, 50]);
    expect(run("tile", "ready").made).toEqual(["repeat"]);
    expect(transforms.at(-1)).toEqual([1, 0, 0, 1, 0, 0]);
    const waiting = run("fill", "loading");
    expect(waiting.made).toEqual([]);
    expect(String(waiting.fill)).toContain("rgba");
  });
});
