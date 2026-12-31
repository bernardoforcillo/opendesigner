import { describe, expect, it } from "vitest";
import { PageCameras, framesAgain, fitPage, untouched } from "@/canvas/pageView";
import { nodesOf } from "@/store/nodeMap";
import { emptyScene } from "@/store/types";
import type { NodeLite } from "@/store/types";

const rect = (id: string, parentId: string, x: number, y: number, w: number, h: number): NodeLite => ({
  id, parentId, orderKey: id, name: id, visible: true, opacity: 1, x, y, width: w, height: h, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false,
});
const scene = () => ({ ...emptyScene("d", "t"), pages: [{ id: "p1", name: "1" }, { id: "p2", name: "2" }], nodes: nodesOf({ a: rect("a", "p2", 1000, 500, 400, 200) }) });

describe("page cameras", () => {
  it("frames a page's own content and not another page's", () => {
    const cam = fitPage(scene(), "p2", 800, 600)!;
    // The content's center lands at the box's center.
    expect(cam.x + 1200 * cam.zoom).toBeCloseTo(400);
    expect(cam.y + 600 * cam.zoom).toBeCloseTo(300);
    expect(fitPage(scene(), "p1", 800, 600)).toBeNull();
  });

  it("measures a container with no size of its own by what it holds (an imported page's group)", () => {
    const group = { ...rect("g", "p1", 0, 0, 0, 0), kind: "group" as const };
    const s = { ...scene(), nodes: nodesOf({ g: group, bg: rect("bg", "g", 0, 0, 595, 842) }) };
    const cam = fitPage(s, "p1", 800, 600)!;
    expect(cam.zoom).toBeLessThan(1); // the whole sheet fits, not a point at 1:1
    expect(cam.y + 421 * cam.zoom).toBeCloseTo(300);
  });

  it("remembers the camera a page was left with, and falls back for an empty one", () => {
    const pc = new PageCameras();
    const fallback = { x: 1, y: 2, zoom: 3 };
    expect(pc.restore(scene(), "p1", 800, 600, fallback)).toEqual(fallback);
    pc.save("p1", { x: 10, y: 20, zoom: 0.5 });
    expect(pc.restore(scene(), "p1", 800, 600, fallback)).toEqual({ x: 10, y: 20, zoom: 0.5 });
    expect(pc.restore(scene(), "p2", 800, 600, fallback).zoom).toBeLessThanOrEqual(1);
  });

  it("opens a page that has a sheet on the whole sheet, not on the little it contains", () => {
    const s = scene();
    const book = { ...s, pages: [{ id: "p1", name: "1" }, { id: "p2", name: "2", width: 600, height: 900 }] };
    const cam = new PageCameras().restore(book, "p2", 800, 600, { x: 0, y: 0, zoom: 1 });
    // The sheet's top and bottom edges are both on screen, and it is centred.
    expect(cam.y).toBeGreaterThan(0);
    expect(cam.y + 900 * cam.zoom).toBeLessThan(600);
    expect(cam.x + 300 * cam.zoom).toBeCloseTo(400);
  });
});

describe("untouched", () => {
  it("goes by where the view is, not by which object says it", () => {
    const at = { x: 10, y: 20, zoom: 1.5 };
    expect(untouched(at, { ...at })).toBe(true);
    expect(untouched(at, { ...at, x: 11 })).toBe(false);
    expect(untouched(null, at)).toBe(false);
  });
});

describe("framesAgain", () => {
  it("follows the canvas until the document is edited, then only a side panel beside a sheet", () => {
    expect(framesAgain({ edited: false, widthChanged: false, sheet: false })).toBe(true);
    expect(framesAgain({ edited: true, widthChanged: true, sheet: true })).toBe(true);
    // A banner over the canvas: height alone.
    expect(framesAgain({ edited: true, widthChanged: false, sheet: true })).toBe(false);
    // Framed on its content, which the edit has changed.
    expect(framesAgain({ edited: true, widthChanged: true, sheet: false })).toBe(false);
  });
});
