import type { Camera } from "@/canvas/camera";
import { type RendererChoice, useRenderer } from "@/store/rendererChoice";
import type { SceneState } from "@/store/types";
import { type ImageSource, resizeCanvasToDisplaySize } from "@/renderer/canvasRenderer";
import { CanvasKitRenderer } from "@/renderer/ck/ckRenderer";
import { FontBook, loadCanvasKit } from "@/renderer/ck/canvaskit";
import { SceneLayerCache, sameSpread, type SpreadAt } from "@/renderer/layerCache";
import { syncDocumentFonts } from "@/renderer/fontRegistry";
import { fontFamiliesShown } from "@/renderer/pageFonts";

// THE GPU RENDERER, PACKAGED: CanvasKit + the fonts + the renderer, with the
// same call surface as the CPU drawing.
export class GpuSceneRenderer {
  private constructor(
    private readonly renderer: CanvasKitRenderer,
    private readonly fonts: FontBook,
  ) {}

  /** Loads CanvasKit and the fonts and creates the renderer on `canvas`. Throws if there is no GPU. */
  static async create(canvas: HTMLCanvasElement, images: ImageSource, onFontLoad: () => void): Promise<GpuSceneRenderer> {
    const CK = await loadCanvasKit();
    let self: GpuSceneRenderer | null = null;
    const fonts = new FontBook(CK, () => {
      self?.renderer.fontsChanged();
      onFontLoad();
    });
    await fonts.ready();
    const renderer = new CanvasKitRenderer(CK, canvas, fonts, images);
    self = new GpuSceneRenderer(renderer, fonts);
    return self;
  }

  get lost(): boolean {
    return this.renderer.lost;
  }

  /** Draws; `false` when it is the last heavy frame moved to the new camera (see CanvasKitRenderer.draw). */
  draw(scene: SceneState, cam: Camera, pageId: string | null, spread: SpreadAt | null = null, force = false): boolean {
    // The uploaded fonts: loaded into CanvasKit's own font book (it cannot see document.fonts).
    this.fonts.setDocumentFonts(scene.id, scene.fonts, fontFamiliesShown(scene, pageId, spread?.pageId ?? null));
    return this.renderer.draw(scene, cam, pageId, spread, force) !== false;
  }

  dispose(): void {
    this.renderer.dispose();
    this.fonts.dispose();
  }
}

// The scene SURFACE: two stacked canvases (one 2D, one WebGL) and the
// decision of which one draws. A canvas cannot change context type once
// created, so each has its own element: the inactive one is hidden
// or -- for the 2D, which stays on top because it receives events -- emptied.
//
// If the GPU is missing, fails or loses the context we go back to the CPU without losing
// anything: the document does not know which renderer draws it.
export class SceneSurface {
  private readonly layers = new SceneLayerCache();
  private gpu: GpuSceneRenderer | null = null;
  private loading = false;
  private disposed = false;
  private cpuCleared = false;
  private lastStats = 0;
  /** What the canvas shows, when it is exact: null while it is a moved image, or nothing yet. */
  private shown: { scene: SceneState; cam: Camera; pageId: string | null; spread: SpreadAt | null; width: number; height: number } | null = null;

  constructor(
    private readonly cpuCanvas: HTMLCanvasElement,
    private readonly glCanvas: HTMLCanvasElement,
    private readonly images: ImageSource,
    // Asks for a new frame (a font arrived, the GPU ready).
    private readonly invalidate: () => void,
  ) {}

  /**
   * Draws the scene with the chosen renderer. Returns `true` if the frame is exact, `false` if
   * it is the reuse of an image (layerCache.ts on the CPU, CanvasKitRenderer on the GPU) and the real frame
   * must be scheduled.
   *
   * `arrived` is false when all that happened is a change of state (a selection, a colleague's pointer): if the
   * picture is the one already on the canvas it is left there. Anything the picture reads from elsewhere, an
   * image, a font, the choice of renderer, must come with `arrived`.
   */
  draw(scene: SceneState, cam: Camera, pageId: string | null, force: boolean, spread: SpreadAt | null = null, arrived = true): boolean {
    const { width, height } = this.cpuCanvas;
    const s = this.shown;
    if (!arrived && !force && s && !this.gpu?.lost && s.scene === scene && s.pageId === pageId && sameSpread(s.spread, spread)
      && s.width === width && s.height === height && s.cam.x === cam.x && s.cam.y === cam.y && s.cam.zoom === cam.zoom) return true;
    const exact = this.redraw(scene, cam, pageId, force, spread);
    this.shown = exact ? { scene, cam: { ...cam }, pageId, spread, width, height } : null;
    return exact;
  }

  private redraw(scene: SceneState, cam: Camera, pageId: string | null, force: boolean, spread: SpreadAt | null): boolean {
    // The uploaded fonts of the document, as CSS fonts for the 2D canvas.
    syncDocumentFonts(scene.id, scene.fonts, fontFamiliesShown(scene, pageId, spread?.pageId ?? null));
    const choice: RendererChoice = useRenderer.getState().choice;
    // The stroke being drawn (`draw`) is canvas 2D dashing: the GPU renderer
    // cannot do it. As long as a playback-derived scene contains it, drawing happens
    // on the CPU (without touching the user's choice or the "gpu" state); the
    // other animated effects (x, y, rotation, opacity, scale) also go on the GPU.
    if (choice === "gpu" && !scene.anim?.hasDraw) {
      if (!this.gpu && !this.loading) this.startLoad();
      if (this.gpu) {
        if (this.gpu.lost) {
          this.fail("the WebGL context was lost");
        } else {
          try {
            return this.drawGpu(this.gpu, scene, cam, pageId, spread, force);
          } catch (e) {
            this.fail(e instanceof Error ? e.message : String(e));
          }
        }
      }
    } else if (choice !== "gpu") {
      // An "error" stays until the user changes choice: it is the reason
      // why drawing is happening on the CPU.
      const st = useRenderer.getState().status;
      if (st === "gpu" || st === "loading") useRenderer.getState().setStatus("cpu");
    }
    return this.drawCpu(scene, cam, pageId, force, spread);
  }

  private drawCpu(scene: SceneState, cam: Camera, pageId: string | null, force: boolean, spread: SpreadAt | null): boolean {
    this.glCanvas.style.display = "none";
    this.cpuCleared = false;
    const ctx = this.cpuCanvas.getContext("2d");
    if (!ctx) return true;
    const t0 = performance.now();
    const exact = this.layers.draw(ctx, scene, cam, pageId, force, spread);
    if (exact) this.report(performance.now() - t0);
    return exact;
  }

  private drawGpu(gpu: GpuSceneRenderer, scene: SceneState, cam: Camera, pageId: string | null, spread: SpreadAt | null, force: boolean): boolean {
    // The 2D canvas sits on top and receives events: it must be left transparent.
    if (!this.cpuCleared) {
      const ctx = this.cpuCanvas.getContext("2d");
      // The CPU drawing leaves its camera transform on the context, and clearRect is
      // transformed: without the reset only part of the old frame was wiped, and the rest
      // (an old page) stayed on top of the GPU's.
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.cpuCanvas.width, this.cpuCanvas.height);
        ctx.restore();
      }
      this.cpuCleared = true;
    }
    this.glCanvas.style.display = "block";
    resizeCanvasToDisplaySize(this.glCanvas);
    const t0 = performance.now();
    const exact = gpu.draw(scene, cam, pageId, spread, force);
    if (exact) this.report(performance.now() - t0);
    if (useRenderer.getState().status !== "gpu") useRenderer.getState().setStatus("gpu");
    return exact;
  }

  private startLoad(): void {
    this.loading = true;
    useRenderer.getState().setStatus("loading");
    GpuSceneRenderer.create(this.glCanvas, this.images, this.invalidate)
      .then((g) => {
        if (this.disposed) {
          g.dispose();
          return;
        }
        this.gpu = g;
        this.loading = false;
        this.invalidate();
      })
      .catch((e) => {
        this.loading = false;
        this.fail(e instanceof Error ? e.message : String(e));
      });
  }

  // The GPU does not work: we go back to the CPU and say why. We stop retrying
  // until the user changes choice.
  private fail(message: string): void {
    this.gpu?.dispose();
    this.gpu = null;
    // Without going through setChoice: that would save "cpu" as the preference, and a
    // transient fault (a network dropped during the download) would erase the
    // user's choice.
    useRenderer.setState({ choice: "cpu", status: "error", error: message, frameMs: null });
    this.invalidate();
  }

  // The frame time, for comparison between renderers. It is published at most twice
  // per second: the store notifies on every write.
  private report(ms: number): void {
    const now = performance.now();
    if (now - this.lastStats < 500) return;
    this.lastStats = now;
    useRenderer.getState().setFrameMs(ms);
  }

  dispose(): void {
    this.disposed = true;
    this.gpu?.dispose();
    this.gpu = null;
  }
}
