import { describe, expect, it, vi } from "vitest";
import { fontsReady } from "@/export/fontsReady";
import { baseScene } from "@/flow/testSupport";
import type { NodeLite, SceneState } from "@/store/types";

const text = (id: string, fontWeight: string): NodeLite => ({
  id, parentId: "A", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 50, height: 20, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content: id, style: { fontFamily: "Inter, sans-serif", fontSize: 30, fontWeight, lineHeight: 0, align: "left" } },
});
const scene = (): SceneState => {
  const s = baseScene();
  const nodes = [text("x", "700"), text("y", "700"), text("z", "400")].reduce((all, n) => all.set(n.id, n), s.nodes);
  return { ...s, nodes };
};

describe("fontsReady", () => {
  it("asks once for each face the document is set in, and waits for them", async () => {
    let arrive = () => {};
    const load = vi.fn(() => new Promise<FontFace[]>((r) => { arrive = () => r([]); }));
    let ready = false;
    const waiting = fontsReady(scene(), { load: (f) => (f.startsWith("700") ? load() : Promise.reject(new Error("no such file"))) }).then(() => { ready = true; });
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    expect(ready).toBe(false);
    arrive();
    await waiting;
    expect(ready).toBe(true);
  });

  it("does not hold a file for ever for a face that never comes", async () => {
    vi.useFakeTimers();
    const waiting = fontsReady(scene(), { load: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(5000);
    await waiting;
    vi.useRealTimers();
  });
});
