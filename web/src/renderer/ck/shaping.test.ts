// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CanvasKit, Font, Typeface } from "canvaskit-wasm";
import CanvasKitInit from "canvaskit-wasm";
import { TextShaper } from "@/renderer/ck/shaping";

const root = new URL("../../../", import.meta.url).pathname;

async function setup() {
  const CK: CanvasKit = await CanvasKitInit({ locateFile: (f) => `${root}node_modules/canvaskit-wasm/bin/${f}` });
  const data = readFileSync(`${root}public/fonts/Inter-400.ttf`);
  const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const face = CK.Typeface.MakeFreeTypeFaceFromData(bytes) as Typeface;
  const font = new CK.Font(face, 48);
  font.setSubpixel(true); // as FontBook does, so the plain sum is not rounded to whole pixels
  const shaper = new TextShaper(CK, () => bytes);
  return { CK, font, shaper };
}

const glyphSum = (font: Font, s: string) => font.getGlyphWidths(font.getGlyphIDs(s)).reduce((a, b) => a + b, 0);

describe("TextShaper (real CanvasKit)", () => {
  it("kerns pairs the glyph-by-glyph sum leaves apart", async () => {
    const { font, shaper } = await setup();
    expect(shaper.available).toBe(true);
    // "AV", "To" and "WA" are classic kerning pairs: shaped is narrower than the plain sum.
    for (const pair of ["AV", "To", "WA"]) {
      expect(shaper.measure(font, pair)).toBeLessThan(glyphSum(font, pair) - 0.5);
    }
  });

  it("adds up where nothing kerns, and handles empty text", async () => {
    const { font, shaper } = await setup();
    expect(shaper.measure(font, "")).toBe(0);
    expect(shaper.measure(font, "ll")).toBeCloseTo(2 * shaper.measure(font, "l"), 1);
  });
});

describe("TextShaper draws the words alone", () => {
  it("paints nothing behind them", async () => {
    const { CK, font, shaper } = await setup();
    const surface = CK.MakeSurface(120, 80)!;
    const sk = surface.getCanvas();
    sk.clear(CK.WHITE);
    const ink = new CK.Paint();
    ink.setColor(CK.Color(255, 0, 0, 1));
    expect(shaper.draw(sk, font, "l l", 10, 60, ink)).toBe(true);
    const px = sk.readPixels(0, 0, { width: 120, height: 80, colorType: CK.ColorType.RGBA_8888, alphaType: CK.AlphaType.Unpremul, colorSpace: CK.ColorSpace.SRGB }) as Uint8Array;
    let red = 0, black = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] > 200 && px[i + 1] < 50) red++;
      if (px[i] < 50) black++;
    }
    expect(red).toBeGreaterThan(0);
    expect(black).toBe(0);
    surface.delete();
  });
});

describe("TextShaper without Paragraph", () => {
  it("falls back to glyph widths and refuses to draw", () => {
    const CK = {} as unknown as CanvasKit;
    const shaper = new TextShaper(CK, () => undefined);
    const font = { getGlyphIDs: (s: string) => [...s].map(() => 1), getGlyphWidths: (ids: number[]) => ids.map(() => 10) } as unknown as Font;
    expect(shaper.available).toBe(false);
    expect(shaper.measure(font, "abc")).toBe(30);
    expect(shaper.draw({} as never, font, "abc", 0, 0, {} as never)).toBe(false);
  });
});
