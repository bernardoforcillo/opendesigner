import { describe, it, expect, vi } from "vitest";
import { drawScene } from "@/renderer/canvasRenderer";
import { hasRealStroke, vectorStyleOf } from "@/renderer/vectorStyle";
import type { Camera } from "@/canvas/camera";
import { emptyScene, type NodeLite } from "@/store/types";

// The extra style of vector nodes (SVG import): caps/joins/dashing and
// fill rule in `meta`, real stroke from `strokes`.

class FakePath2D {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
  rect() {}
  addPath() {}
}

function node(over: Partial<NodeLite> = {}): NodeLite {
  return {
    id: "v", parentId: "page1", orderKey: "a0", name: "v", visible: true, opacity: 1,
    x: 0, y: 0, width: 10, height: 10, rotation: 0,
    fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "vector", cornerRadius: 0, clipsContent: false,
    vector: {
      subpaths: [{
        closed: true,
        anchors: [
          { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 10, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
          { x: 10, y: 10, inX: 0, inY: 0, outX: 0, outY: 0 },
        ],
      }],
    },
    ...over,
  };
}

// A context that records property assignments and calls.
function recorder() {
  const calls: { fn: string; args: unknown[]; state: Record<string, unknown> }[] = [];
  const state: Record<string, unknown> = {};
  const target = {
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    save() {}, restore() {}, translate() {}, rotate() {}, transform() {}, setTransform() {}, clip() {},
    fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    setLineDash(v: number[]) { state.dash = v; calls.push({ fn: "setLineDash", args: [v], state: { ...state } }); },
    fill(...args: unknown[]) { calls.push({ fn: "fill", args, state: { ...state } }); },
    stroke(...args: unknown[]) { calls.push({ fn: "stroke", args, state: { ...state } }); },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  } as Record<string, unknown>;
  const ctx = new Proxy(target, {
    set(t, k, v) { state[String(k)] = v; t[String(k)] = v; return true; },
    get(t, k) { return String(k) in t ? t[String(k)] : () => {}; },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

function draw(n: NodeLite) {
  vi.stubGlobal("Path2D", FakePath2D);
  try {
    const s = emptyScene("d", "n");
    s.nodes = s.nodes.set(n.id, n);
    const r = recorder();
    drawScene(r.ctx, s, { x: 0, y: 0, zoom: 1 } as Camera);
    return r.calls;
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("vectorStyleOf", () => {
  it("without meta: the historical defaults (even-odd is decided by the renderer, hairline on)", () => {
    expect(vectorStyleOf({})).toEqual({
      fillRule: null, hairline: true, cap: "butt", join: "miter", miter: 10, dash: [], dashOffset: 0,
    });
  });
  it("reads all the keys and ignores unknown values", () => {
    expect(vectorStyleOf({
      meta: {
        "vector.fillRule": "nonzero", "vector.hairline": "0", "stroke.cap": "round", "stroke.join": "bevel",
        "stroke.miter": "7", "stroke.dash": "4,2", "stroke.dashOffset": "3",
      },
    })).toEqual({ fillRule: "nonzero", hairline: false, cap: "round", join: "bevel", miter: 7, dash: [4, 2], dashOffset: 3 });
    expect(vectorStyleOf({ meta: { "vector.fillRule": "boh", "stroke.cap": "x", "stroke.join": "y", "stroke.miter": "abc", "stroke.dash": "a,b" } }))
      .toEqual({ fillRule: null, hairline: true, cap: "butt", join: "miter", miter: 10, dash: [], dashOffset: 0 });
  });
  it("a dash of only zeros does not exist", () => {
    expect(vectorStyleOf({ meta: { "stroke.dash": "0,0" } }).dash).toEqual([]);
  });
  it("hasRealStroke: needs a positive weight", () => {
    const s = { color: { r: 0, g: 0, b: 0, a: 1 }, align: "center" as const };
    expect(hasRealStroke({ strokes: [] })).toBe(false);
    expect(hasRealStroke({ strokes: [{ ...s, weight: 0 }] })).toBe(false);
    expect(hasRealStroke({ strokes: [{ ...s, weight: 2 }] })).toBe(true);
  });
});

describe("drawVector with style", () => {
  it("the fill rule comes from meta (nonzero) and defaults to even-odd", () => {
    const a = draw(node()).find((c) => c.fn === "fill")!;
    expect(a.args[1]).toBe("evenodd");
    const b = draw(node({ meta: { "vector.fillRule": "nonzero" } })).find((c) => c.fn === "fill")!;
    expect(b.args[1]).toBe("nonzero");
  });

  it("without a real stroke the 1.5px hairline stays (the pen tool wants it)", () => {
    const strokes = draw(node()).filter((c) => c.fn === "stroke");
    expect(strokes.length).toBe(1);
    expect(strokes[0].state.lineWidth).toBeCloseTo(1.5, 6);
    expect(strokes[0].state.lineCap).toBe("round");
  });

  it("vector.hairline=0 removes the hairline: a filled SVG path does not swell", () => {
    expect(draw(node({ meta: { "vector.hairline": "0" } })).filter((c) => c.fn === "stroke")).toEqual([]);
  });

  it("with a real stroke: weight in world units, own color, caps/joins/miter/dashing from meta", () => {
    const calls = draw(node({
      strokes: [{ color: { r: 0, g: 0, b: 1, a: 0.5 }, weight: 3, align: "center" }],
      meta: {
        "vector.hairline": "0", "stroke.cap": "round", "stroke.join": "bevel", "stroke.miter": "4",
        "stroke.dash": "6,2", "stroke.dashOffset": "1",
      },
    }));
    const strokes = calls.filter((c) => c.fn === "stroke");
    expect(strokes.length).toBe(1);
    expect(strokes[0].state).toMatchObject({
      lineWidth: 3, lineCap: "round", lineJoin: "bevel", miterLimit: 4, lineDashOffset: 1,
      strokeStyle: "rgba(0, 0, 255, 0.5)",
    });
    expect(strokes[0].state.dash).toEqual([6, 2]);
    // and the dashing does not stay active for the node afterwards
    expect(calls.filter((c) => c.fn === "setLineDash").pop()!.args[0]).toEqual([]);
  });

  it("a variable width is drawn where the line is, not at the page's corner", () => {
    const pts: number[][] = [];
    class Tracing extends FakePath2D { override moveTo(...a: number[]) { pts.push(a); } override lineTo(...a: number[]) { pts.push(a); } }
    vi.stubGlobal("Path2D", Tracing);
    try {
      const s = emptyScene("d", "n");
      const profile = [{ position: 0, left: 1, right: 1 }, { position: 1, left: 0.5, right: 0.5 }];
      s.nodes = s.nodes.set("v", node({ x: 500, y: 300, strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 4, align: "center", widthProfile: profile }], meta: { "vector.hairline": "0" } }));
      drawScene(recorder().ctx, s, { x: 0, y: 0, zoom: 1 } as Camera);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(pts.length).toBeGreaterThan(6);
    expect(pts.every(([x, y]) => x! > 490 && y! > 290)).toBe(true);
  });

  it("a line drawn with the pen does not round the corners of the shapes after it", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    try {
      const s = emptyScene("d", "n");
      s.nodes = s.nodes.set("v", node()).set("w", node({ id: "w", orderKey: "a1", kind: "rect", strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 8, align: "center" }] }));
      const r = recorder();
      drawScene(r.ctx, s, { x: 0, y: 0, zoom: 1 } as Camera);
      expect(r.calls.filter((c) => c.fn === "stroke").map((c) => c.state.lineJoin)).toEqual(["round", "miter"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the real stroke does NOT depend on zoom (it is in world units, like a rect's weight)", () => {
    vi.stubGlobal("Path2D", FakePath2D);
    try {
      const s = emptyScene("d", "n");
      s.nodes = s.nodes.set("v", node({ strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 2, align: "center" }], meta: { "vector.hairline": "0" } }));
      for (const zoom of [0.5, 1, 4]) {
        const r = recorder();
        drawScene(r.ctx, s, { x: 0, y: 0, zoom } as Camera);
        expect(r.calls.find((c) => c.fn === "stroke")!.state.lineWidth).toBe(2);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("several strokes: one per stroke, in order", () => {
    const calls = draw(node({
      strokes: [
        { color: { r: 1, g: 0, b: 0, a: 1 }, weight: 6, align: "center" },
        { color: { r: 0, g: 1, b: 0, a: 1 }, weight: 2, align: "center" },
      ],
    }));
    const strokes = calls.filter((c) => c.fn === "stroke");
    expect(strokes.map((c) => c.state.lineWidth)).toEqual([6, 2]);
  });
});
