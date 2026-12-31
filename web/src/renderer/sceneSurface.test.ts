import { describe, it, expect, vi, beforeEach } from "vitest";
import { emptyScene } from "@/store/types";
import { useRenderer } from "@/store/rendererChoice";

// CanvasKit and its renderer are fake: here the DECISION is tested (which
// renderer draws, and the CPU fallback), not the drawing, which only runs in a
// real browser (see docs/performance.md).
const gpuDraw = vi.fn();
const gpuDispose = vi.fn();
let gpuLost = false;
let loadFails: Error | null = null;

vi.mock("@/renderer/ck/canvaskit", () => ({
  loadCanvasKit: async () => {
    if (loadFails) throw loadFails;
    return {};
  },
  FontBook: class {
    async ready() {}
    setDocumentFonts() {}
    dispose() {}
  },
}));
vi.mock("@/renderer/ck/ckRenderer", () => ({
  CanvasKitRenderer: class {
    get lost() { return gpuLost; }
    draw(...a: unknown[]) { return gpuDraw(...a); }
    fontsChanged() {}
    dispose() { gpuDispose(); }
  },
}));
const cpuDraw = vi.fn(() => true);
vi.mock("@/renderer/layerCache", () => ({
  SceneLayerCache: class { draw(...a: unknown[]) { return (cpuDraw as (...x: unknown[]) => boolean)(...a); } },
  SETTLE_MS: 120,
  sameSpread: (a: unknown, b: unknown) => a === b,
}));

import { SceneSurface } from "@/renderer/sceneSurface";

function canvases() {
  // The clear must run under the identity transform: clearRect is transformed, and the CPU
  // drawing leaves its camera on the context. `transform` is what clearRect saw.
  let transform = "camera";
  const clear = vi.fn(() => { clearedUnder.push(transform); });
  const clearedUnder: string[] = [];
  const ctx = {
    clearRect: clear,
    save: () => {},
    restore: () => { transform = "camera"; },
    setTransform: () => { transform = "identity"; },
  };
  const cpu = { width: 800, height: 600, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const gl = { width: 0, height: 0, clientWidth: 800, clientHeight: 600, style: { display: "none" } } as unknown as HTMLCanvasElement;
  return { cpu, gl, clear, clearedUnder };
}
const cam = { x: 0, y: 0, zoom: 1 };
const images = { get: () => ({ status: "loading" as const, image: null }) };
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  gpuDraw.mockClear(); gpuDispose.mockClear(); cpuDraw.mockClear();
  gpuLost = false;
  loadFails = null;
  useRenderer.setState({ choice: "cpu", status: "cpu", error: null, frameMs: null });
});

describe("SceneSurface", () => {
  it("leaves the picture alone when only the state around it changed, and draws it again for anything it shows", () => {
    const { cpu, gl } = canvases();
    const s = new SceneSurface(cpu, gl, images, () => {});
    const scene = emptyScene("d", "D");
    const draws = (...a: Parameters<SceneSurface["draw"]>) => { const n = cpuDraw.mock.calls.length; s.draw(...a); return cpuDraw.mock.calls.length - n; };
    expect(draws(scene, cam, "p", false, null, false)).toBe(1);
    expect(draws(scene, { ...cam }, "p", false, null, false)).toBe(0);
    // An image or a font that arrived, the exact frame asked for, the view, the page, the document, the window.
    expect(draws(scene, cam, "p", false, null, true)).toBe(1);
    expect(draws(scene, cam, "p", true, null, false)).toBe(1);
    expect(draws(scene, { ...cam, x: 5 }, "p", false, null, false)).toBe(1);
    expect(draws(scene, { ...cam, x: 5 }, "q", false, null, false)).toBe(1);
    const next = { ...scene };
    expect(draws(next, { ...cam, x: 5 }, "q", false, null, false)).toBe(1);
    cpu.width = 700;
    expect(draws(next, { ...cam, x: 5 }, "q", false, null, false)).toBe(1);
    // A moved image is not the picture: the next frame is drawn.
    cpuDraw.mockReturnValueOnce(false);
    expect(draws(next, { ...cam, x: 9 }, "q", false, null, false)).toBe(1);
    expect(draws(next, { ...cam, x: 9 }, "q", false, null, false)).toBe(1);
    s.dispose();
  });

  it("with the CPU chosen it draws on the CPU and hides the WebGL canvas", () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    expect(surface.draw(emptyScene("d", "t"), cam, null, false)).toBe(true);
    expect(cpuDraw).toHaveBeenCalledTimes(1);
    expect(gpuDraw).not.toHaveBeenCalled();
    expect(gl.style.display).toBe("none");
  });

  it("choosing the GPU starts loading, meanwhile the CPU draws; then it switches to the GPU", async () => {
    const { cpu, gl, clear, clearedUnder } = canvases();
    const invalidate = vi.fn();
    const surface = new SceneSurface(cpu, gl, images, invalidate);
    useRenderer.getState().setChoice("gpu");
    const scene = emptyScene("d", "t");

    surface.draw(scene, cam, null, false);
    expect(useRenderer.getState().status).toBe("loading");
    expect(cpuDraw).toHaveBeenCalledTimes(1); // no hole while loading
    await tick();
    expect(invalidate).toHaveBeenCalled(); // the GPU is ready: it asks for a frame

    surface.draw(scene, cam, null, false);
    expect(gpuDraw).toHaveBeenCalledTimes(1);
    expect(cpuDraw).toHaveBeenCalledTimes(1); // the CPU did not draw again
    expect(gl.style.display).toBe("block");
    expect(clear).toHaveBeenCalledTimes(1); // the 2D canvas above stays transparent
    expect(clearedUnder).toEqual(["identity"]); // not under the CPU camera: a partial clear left an old page on top
    expect(useRenderer.getState().status).toBe("gpu");

    // More frames: the 2D canvas is emptied only ONCE.
    surface.draw(scene, cam, null, false);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("if CanvasKit does not load it falls back to the CPU, says why, and does NOT erase the preference", async () => {
    loadFails = new Error("rete caduta");
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    useRenderer.getState().setChoice("gpu");
    surface.draw(emptyScene("d", "t"), cam, null, false);
    await tick();
    expect(useRenderer.getState()).toMatchObject({ choice: "cpu", status: "error", error: "rete caduta" });
    // A transient fault must not rewrite the saved choice.
    expect(localStorage.getItem("opendesigner.renderer")).toBe("gpu");

    // And drawing continues, on the CPU, without re-queuing the load.
    cpuDraw.mockClear();
    surface.draw(emptyScene("d", "t"), cam, null, false);
    expect(cpuDraw).toHaveBeenCalledTimes(1);
    expect(useRenderer.getState().status).toBe("error"); // the reason stays visible
  });

  it("if the WebGL context is lost, it goes back to the CPU in the same frame", async () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    useRenderer.getState().setChoice("gpu");
    const scene = emptyScene("d", "t");
    surface.draw(scene, cam, null, false);
    await tick();
    surface.draw(scene, cam, null, false);
    expect(gpuDraw).toHaveBeenCalledTimes(1);

    gpuLost = true;
    cpuDraw.mockClear();
    surface.draw(scene, cam, null, false);
    expect(cpuDraw).toHaveBeenCalledTimes(1);
    expect(gpuDispose).toHaveBeenCalled();
    expect(useRenderer.getState()).toMatchObject({ choice: "cpu", status: "error" });
    expect(useRenderer.getState().error).toMatch(/WebGL/);
  });

  it("an error inside the GPU drawing does not kill the loop: it falls back to the CPU", async () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    useRenderer.getState().setChoice("gpu");
    const scene = emptyScene("d", "t");
    surface.draw(scene, cam, null, false);
    await tick();
    gpuDraw.mockImplementationOnce(() => { throw new Error("shader rotto"); });
    cpuDraw.mockClear();
    expect(() => surface.draw(scene, cam, null, false)).not.toThrow();
    expect(cpuDraw).toHaveBeenCalledTimes(1);
    expect(useRenderer.getState().error).toBe("shader rotto");
  });

  it("going back to the CPU frees the GPU? no: it stays ready; but dispose() frees it", async () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    useRenderer.getState().setChoice("gpu");
    surface.draw(emptyScene("d", "t"), cam, null, false);
    await tick();
    surface.dispose();
    expect(gpuDispose).toHaveBeenCalled();
  });

  it("the last frame's time is published at most every half second", () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    const set = vi.spyOn(useRenderer.getState(), "setFrameMs");
    const scene = emptyScene("d", "t");
    for (let i = 0; i < 10; i++) surface.draw(scene, cam, null, false);
    expect(set.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("on the GPU, a frame that is the last one moved by the camera is not exact: the real frame must be scheduled", async () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    useRenderer.getState().setChoice("gpu");
    surface.draw(emptyScene("d", "t"), cam, null, false); // starts the load; the CPU draws meanwhile
    await tick(); await tick();
    gpuDraw.mockReturnValueOnce(false);
    expect(surface.draw(emptyScene("d", "t"), { x: 5, y: 0, zoom: 1 }, null, false)).toBe(false);
    expect(surface.draw(emptyScene("d", "t"), { x: 5, y: 0, zoom: 1 }, null, false)).toBe(true);
  });

  it("passes force and the spread to the GPU renderer", async () => {
    const { cpu, gl } = canvases();
    const surface = new SceneSurface(cpu, gl, images, () => {});
    useRenderer.getState().setChoice("gpu");
    surface.draw(emptyScene("d", "t"), cam, null, false);
    await tick(); await tick();
    gpuDraw.mockClear();
    surface.draw(emptyScene("d", "t"), cam, "p", true, { pageId: "q", dx: 100 });
    expect(gpuDraw).toHaveBeenCalledWith(expect.anything(), cam, "p", { pageId: "q", dx: 100 }, true);
  });
});
