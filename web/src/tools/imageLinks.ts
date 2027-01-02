import { currentT } from "@/i18n";
import { shownError } from "@/i18n/errors";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { defaultDeps, type ImageDropDeps } from "@/tools/imageDrop";
import { makeReparentOp, makeSetImageOp, makeSetPropsOp } from "@/tools/ops";
import { orderKeyBetween } from "@/store/orderKey";
import { childrenOf } from "@/store/tree";
import { pointsPerUnit } from "@/store/docSettings";
import { pageOf } from "@/store/instanceOps";
import { useScene } from "@/store/store";
import { toPbFills, type NodeLite, type SceneState } from "@/store/types";

// LINKED IMAGES. An image node is a reference to a file in the document's asset store plus what is known about the
// file it was placed from: its name and its size in pixels (recorded when it is dropped). That is what the
// "link" shows -- the name, the size, the EFFECTIVE RESOLUTION (pixels per inch at the size it is placed: 72 units
// of a sheet are one inch, 96 of a page without a size) and a way to RELINK to another file, replacing the source and keeping the frame. The editor
// cannot watch the file on disk (a browser has no path to it), so "update" is relinking to the new version.

/** Pixels per inch of an image at its placed size, or null when its pixel size is unknown. `points`: of a unit of its page. */
export function effectivePpi(n: NodeLite, points = 1): number | null {
  const px = n.image?.pixelWidth ?? 0;
  if (n.kind !== "image" || px <= 0 || !(n.width > 0)) return null;
  return (px / (n.width * points)) * 72;
}

/** The points a unit of the page of node `id` is worth (store/docSettings.ts). */
export function pointsAt(scene: SceneState, id: string): number {
  const page = pageOf(scene, id);
  return pointsPerUnit(scene.pages.find((p) => p.id === page));
}

export type PpiStatus = "unknown" | "low" | "ok";
/** `low` below 150 ppi (a screen image placed in print), `ok` otherwise. */
export function ppiStatus(ppi: number | null): PpiStatus {
  return ppi === null ? "unknown" : ppi < 150 ? "low" : "ok";
}

export interface ImageLink { id: string; name: string; originalName: string; pixelWidth: number; pixelHeight: number; ppi: number | null; pageId: string }

/** Every image of the document with what its link says, in document order. */
export function imageLinks(scene: SceneState): ImageLink[] {
  const index = new Map(scene.pages.map((p, i) => [p.id, i] as const));
  return [...scene.nodes.values()]
    .filter((n) => n.kind === "image" && !n.fromMaster)
    .map((n) => ({
      id: n.id, name: n.name, originalName: n.image?.originalName ?? "", pixelWidth: n.image?.pixelWidth ?? 0, pixelHeight: n.image?.pixelHeight ?? 0,
      ppi: effectivePpi(n, pointsAt(scene, n.id)), pageId: pageOf(scene, n.id), y: n.y, x: n.x,
    }))
    .sort((a, b) => ((index.get(a.pageId) ?? 0) - (index.get(b.pageId) ?? 0)) || a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1))
    .map(({ y: _y, x: _x, ...rest }) => (void _y, void _x, rest));
}

export type FitMode = "proportions" | "actual" | "print";

/**
 * Resizes an image node from its pixel size: `proportions` keeps the width and restores the image's shape, `actual`
 * places it at one pixel = one world unit, `print` at 300 ppi.
 */
export function fitImageOps(scene: SceneState, ids: readonly string[], mode: FitMode): Op[] {
  const ops: Op[] = [];
  for (const id of ids) {
    const n = scene.nodes.get(id);
    const pw = n?.image?.pixelWidth ?? 0, ph = n?.image?.pixelHeight ?? 0;
    if (!n || n.kind !== "image" || pw <= 0 || ph <= 0) continue;
    const width = mode === "proportions" ? n.width : mode === "actual" ? pw : (pw * 72) / 300 / pointsAt(scene, id);
    const height = (width * ph) / pw;
    if (Math.abs(width - n.width) < 1e-9 && Math.abs(height - n.height) < 1e-9) continue;
    ops.push(makeSetPropsOp(id, { width, height }, ["width", "height"]));
  }
  return ops;
}

/**
 * Makes the picture `id` the background of what it is on, a screen that cuts what sticks out of it or a sheet (as far as
 * the bleed): as large as it takes to cover it all in its own shape, in the middle, under everything but the grounds
 * already there. [] when it is that already, or is on neither.
 */
export function backgroundOps(scene: SceneState, id: string): Op[] {
  const n = scene.nodes.get(id);
  if (!n || n.kind !== "image" || !(n.width > 0) || !(n.height > 0)) return [];
  const frame = scene.nodes.get(n.parentId), page = scene.pages.find((p) => p.id === n.parentId);
  if (frame ? frame.kind !== "frame" || !frame.clipsContent || frame.autoLayout : !page?.width || !page.height) return [];
  const bleed = page?.bleed ?? 0;
  const W = (frame?.width ?? page!.width!) + 2 * bleed, H = (frame?.height ?? page!.height!) + 2 * bleed;
  const ratio = (n.image?.pixelWidth ?? 0) > 0 && (n.image?.pixelHeight ?? 0) > 0 ? n.image!.pixelWidth! / n.image!.pixelHeight! : n.width / n.height;
  const width = Math.max(W, H * ratio), height = width / ratio;
  const to = { x: (W - width) / 2 - bleed, y: (H - height) / 2 - bleed, width, height, rotation: 0 };
  const ops: Op[] = [];
  if ((Object.keys(to) as (keyof typeof to)[]).some((k) => Math.abs(n[k] - to[k]) > 1e-3)) ops.push(makeSetPropsOp(id, to, ["x", "y", "width", "height", "rotation"]));
  const siblings = childrenOf(scene, n.parentId), others = siblings.filter((o) => o.id !== id);
  const ground = (o: NodeLite) => o.kind !== "text" && o.x <= 0 && o.y <= 0 && o.x + o.width >= W - 2 * bleed && o.y + o.height >= H - 2 * bleed;
  const at = others.findIndex((o) => !ground(o));
  const slot = at < 0 ? others.length : at;
  if (siblings.indexOf(n) !== slot) ops.push(makeReparentOp(id, n.parentId, orderKeyBetween(others[slot - 1]?.orderKey ?? null, others[slot]?.orderKey ?? null)));
  return ops;
}

/** One undo step. */
export function makeBackground(id: string): void {
  const store = useScene.getState();
  const ops = store.scene ? backgroundOps(store.scene, id) : [];
  if (ops.length === 0 || store.gesture) return;
  store.beginGesture();
  store.endGesture(ops);
}

/**
 * Relinks image node `nodeId` to `file`: measures and uploads it, then replaces the source in one gesture, keeping the
 * node's width and restoring the new image's shape. A shape painted with a picture keeps its own shape. Failures end up in `notice`. Returns whether it worked.
 */
export async function relinkImage(nodeId: string, file: File, deps: ImageDropDeps = defaultDeps): Promise<boolean> {
  const store = useScene.getState();
  const docId = store.scene?.id;
  if (!docId || store.gesture) return false;
  store.clearNotice(); // what the previous file was refused for is not about this one
  if (file.type !== "" && !file.type.startsWith("image/")) {
    useScene.setState({ notice: currentT().t("{name} is not an image the browser can read. Use PNG, JPEG, GIF, WebP or SVG.", { name: file.name || "?" }) });
    return false;
  }
  try {
    const size = await deps.measure(file);
    const ref = await deps.upload(docId, file);
    const st = useScene.getState();
    const n = st.scene?.nodes.get(nodeId);
    if (!st.scene || st.scene.id !== docId || !n || !holdsPicture(st.scene, n) || st.gesture) return false;
    st.beginGesture();
    if (n.kind !== "image") {
      const fills = n.fills.map((f) => (f.image ? { ...f, image: { ...f.image, assetHash: ref.hash } } : f));
      st.endGesture([makeSetPropsOp(nodeId, { fills: toPbFills(fills) }, ["fills"])]);
      return true;
    }
    // A layer still called after its old file takes the name of the new one; a name somebody gave it stays.
    const named = n.name !== "" && n.name === n.image?.originalName;
    st.endGesture([
      makeSetImageOp(nodeId, { assetHash: ref.hash, originalName: file.name, pixelWidth: size.width, pixelHeight: size.height }),
      makeSetPropsOp(nodeId, { height: (n.width * size.height) / size.width, ...(named ? { name: file.name } : {}) }, named ? ["height", "name"] : ["height"]),
    ]);
    return true;
  } catch (err) {
    useScene.setState({ notice: currentT().t("The image was not replaced: {message}", { message: shownError(err) }) });
    return false;
  }
}

/** Opens the system file picker for an image; resolves null when it is cancelled. */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.display = "none";
    const done = (f: File | null) => { input.remove(); resolve(f); };
    input.addEventListener("change", () => done(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => done(null));
    document.body.appendChild(input);
    input.click();
  });
}

/** A picture, or a shape whose own fill is one: what Replace acts on. A shared style's picture is the style's. */
export function holdsPicture(scene: SceneState, n: NodeLite | undefined): boolean {
  return !!n && (n.kind === "image" || (n.fills.some((f) => f.image) && !(n.fillStyleId && scene.paintStyles[n.fillStyleId])));
}

/** Asks for a file and puts it in the place of the picture `nodeId`. */
export function replaceImage(nodeId: string): void {
  void pickImageFile().then((f) => { if (f) void relinkImage(nodeId, f); });
}
