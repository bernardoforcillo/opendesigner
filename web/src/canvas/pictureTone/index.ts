import { imageCache } from "@/renderer/imageCache";
import type { FillLite, NodeLite } from "@/store/types";

// HOW LIGHT A PICTURE IS where a text is about to be written on it: the mean colour there, for the choice between black
// and white words. Of a photo it reads the stretch to the right of the point, which the words will cover.

interface Rgb { r: number; g: number; b: number }
/** The part of `image` under the words: its pixels, one r, g, b, a after the other. null when they cannot be read. */
export type ReadPixels = (image: HTMLImageElement, x: number, y: number, w: number, h: number) => ArrayLike<number> | null;

const readPixels: ReadPixels = (image, x, y, w, h) => {
  const side = 16, canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, x, y, w, h, 0, 0, side, side);
  return ctx.getImageData(0, 0, side, side).data;
};

const mean = (colors: readonly Rgb[]): Rgb | null => {
  if (colors.length === 0) return null;
  const sum = colors.reduce((a, c) => ({ r: a.r + c.r, g: a.g + c.g, b: a.b + c.b }), { r: 0, g: 0, b: 0 });
  return { r: sum.r / colors.length, g: sum.g / colors.length, b: sum.b / colors.length };
};

/**
 * The colour of `node` around (x, y) of its own box, when it is painted with a gradient (all of it) or a picture that
 * has arrived. null when it cannot be told.
 */
export function pictureTone(docId: string, node: Pick<NodeLite, "kind" | "width" | "height" | "image">, fill: FillLite | undefined, x: number, y: number, read: ReadPixels = readPixels): Rgb | null {
  if (fill?.gradient) return mean(fill.gradient.stops.map((s) => s.color));
  const hash = node.kind === "image" ? node.image?.assetHash : fill?.image?.assetHash;
  if (!hash || !(node.width > 0) || !(node.height > 0)) return null;
  const { image } = imageCache.get(docId, hash);
  if (!image) return null;
  const iw = image.naturalWidth, ih = image.naturalHeight;
  // A picture layer is stretched to its box; as a fill it covers the shape, and what is over is cut off on both sides.
  const k = Math.max(node.width / iw, node.height / ih);
  const sx = node.kind === "image" ? node.width / iw : k, sy = node.kind === "image" ? node.height / ih : k;
  const left = (iw - node.width / sx) / 2, top = (ih - node.height / sy) / 2;
  const w = Math.max(1, iw * 0.3), h = Math.max(1, ih * 0.1);
  const within = (v: number, size: number, whole: number) => Math.max(0, Math.min(v, whole - size));
  try {
    const px = read(image, within(left + x / sx, w, iw), within(top + y / sy, h, ih), w, h);
    if (!px) return null;
    const colors: Rgb[] = [];
    for (let i = 0; i + 3 < px.length; i += 4) if (px[i + 3]! > 127) colors.push({ r: px[i]! / 255, g: px[i + 1]! / 255, b: px[i + 2]! / 255 });
    return mean(colors);
  } catch { return null; } // a picture the browser will not let be read
}
