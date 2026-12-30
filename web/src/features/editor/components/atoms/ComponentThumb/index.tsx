import { useEffect, useRef, useState } from "react";
import { canvasMeasure } from "@/export/exportScene";
import { renderRegionToCanvas } from "@/export/png";
import { exportRegion } from "@/export/region";
import { imageCache } from "@/renderer/imageCache";
import { useScene } from "@/store/store";
import { subtreeOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { resolveScene } from "@/store/variables";
import { Icon } from "@/ui/ds";

// WHAT A COMPONENT LOOKS LIKE, small, in its card: with one icon for all of them twenty components were told apart
// by name alone. Drawn by the canvas's own renderer (as the PNG export is), so it is the component and not a sketch.

const WIDTH = 44, HEIGHT = 32;
/** A change is drawn once the editing pauses: a drag inside a component would redraw it at every step. */
const SETTLE_MS = 200;

const newCanvas = () => document.createElement("canvas");

/** What the drawing depends on: the component's own layers, and the shared values they may use. */
function inputsOf(scene: SceneState, rootId: string): readonly unknown[] {
  return [...subtreeOf(scene, rootId), scene.components, scene.paintStyles, scene.textStyles, scene.effectStyles, scene.collections, scene.variables, scene.settings];
}
const sameInputs = (a: readonly unknown[] | null, b: readonly unknown[]) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);

/** Draws layer `rootId` into `canvas`, fitted to the card and never enlarged. False when there is nothing to draw. */
function draw(raw: SceneState, rootId: string, canvas: HTMLCanvasElement): boolean {
  const region = exportRegion(resolveScene(raw), [rootId], "selection", canvasMeasure(newCanvas));
  if (!region || !(region.bounds.width > 0) || !(region.bounds.height > 0)) return false;
  const fit = Math.min(WIDTH / region.bounds.width, HEIGHT / region.bounds.height, 1);
  const dpr = window.devicePixelRatio || 1;
  renderRegionToCanvas(region, fit * dpr, () => canvas, imageCache);
  canvas.style.width = `${canvas.width / dpr}px`;
  canvas.style.height = `${canvas.height / dpr}px`;
  return true;
}

export function ComponentThumb({ rootNodeId }: { rootNodeId: NodeLite["id"] }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    let inputs: readonly unknown[] | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = (force: boolean) => {
      const scene = useScene.getState().scene;
      if (!scene || !ref.current) return;
      const next = inputsOf(scene, rootNodeId);
      if (!force && sameInputs(inputs, next)) return;
      inputs = next;
      // A component too odd to draw, or no canvas at all, leaves the icon: the card still places it.
      try { setDrawn(draw(scene, rootNodeId, ref.current)); } catch { setDrawn(false); }
    };
    const later = (force: boolean) => { clearTimeout(timer); timer = setTimeout(() => paint(force), SETTLE_MS); };
    paint(true);
    const stopScene = useScene.subscribe((s, before) => { if (s.scene !== before.scene) later(false); });
    // A photo or a font that arrives after the first drawing.
    const again = () => later(true);
    const stopImages = imageCache.subscribe(again);
    document.fonts?.addEventListener?.("loadingdone", again);
    return () => {
      clearTimeout(timer);
      stopScene();
      stopImages();
      document.fonts?.removeEventListener?.("loadingdone", again);
    };
  }, [rootNodeId]);

  return (
    <span aria-hidden className={`flex h-9 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md ${drawn ? "bg-surface-3" : "bg-accent-soft text-accent"}`}>
      <canvas ref={ref} className={drawn ? "block" : "hidden"} />
      {!drawn && <Icon name="components" size={15} />}
    </span>
  );
}
