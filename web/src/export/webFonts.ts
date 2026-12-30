import type { SceneState, NodeLite } from "@/store/types";
import { dataUrlBytes } from "@/pdf/write/pdfImages";
import { drawnStyles, fontWeightOf, mainFamily } from "@/renderer/text";
import { BUILTIN_FAMILY } from "@/export/printPdf";

// THE FONTS OF AN EPUB OR AN HTML FILE. The markup names the families; without their files the reader sees whatever its
// device has instead, and the lines of a fixed page are no longer as long as they were laid out. Only the uploaded fonts
// the texts are drawn in go along, plus, where the pages must look the same, the app's own.

export interface WebFont { family: string; weight: string; italic: boolean; bytes: Uint8Array; mime: string; ext: string }

export interface WebFontDeps {
  loadAssetDataUrl: (docId: string, hash: string) => Promise<string | null>;
  /** Reads a font file that ships with the app. Absent: the app's own font is left out. */
  loadBuiltinFont?: (url: string) => Promise<Uint8Array | null>;
}

/** What a font file is, from its first four bytes; null for anything else. */
export function fontType(b: Uint8Array): { mime: string; ext: string } | null {
  const tag = String.fromCharCode(...b.subarray(0, 4));
  if (tag === "\u0000\u0001\u0000\u0000" || tag === "true") return { mime: "font/ttf", ext: "ttf" };
  if (tag === "OTTO") return { mime: "font/otf", ext: "otf" };
  if (tag === "wOFF") return { mime: "font/woff", ext: "woff" };
  if (tag === "wOF2") return { mime: "font/woff2", ext: "woff2" };
  return null;
}

const BUILTIN_WEIGHTS = [400, 500, 600, 700];

/** The files of the fonts `nodes` (as they are drawn) use. One that cannot be read is left out: the text falls back, as before. */
export async function loadWebFonts(scene: SceneState, nodes: Iterable<NodeLite>, deps: WebFontDeps): Promise<WebFont[]> {
  const used = new Map<string, Set<number>>(); // family, lower case -> weights
  for (const n of nodes) {
    if (!n.text) continue;
    for (const s of drawnStyles(n.text)) {
      const family = mainFamily(s).toLowerCase();
      const weight = fontWeightOf(s);
      used.set(family, (used.get(family) ?? new Set()).add(weight === "bold" ? 700 : Number(weight) || 400));
    }
  }
  const wanted: { family: string; weight: string; italic: boolean; load: () => Promise<Uint8Array | null> }[] = Object.values(scene.fonts)
    .filter((f) => used.has(f.family.toLowerCase()))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((f) => ({
      family: f.family, weight: f.weight, italic: f.style === "italic",
      load: async () => { const uri = await deps.loadAssetDataUrl(scene.id, f.assetHash); return uri === null ? null : dataUrlBytes(uri)?.bytes ?? null; },
    }));
  const own = BUILTIN_FAMILY.toLowerCase(), builtin = deps.loadBuiltinFont;
  if (builtin && used.has(own) && !wanted.some((f) => f.family.toLowerCase() === own)) {
    const weights = new Set([...used.get(own)!].map((w) => BUILTIN_WEIGHTS.reduce((best, b) => (Math.abs(b - w) < Math.abs(best - w) ? b : best))));
    for (const w of [...weights].sort((a, b) => a - b)) wanted.push({ family: BUILTIN_FAMILY, weight: String(w), italic: false, load: () => builtin(`/fonts/${BUILTIN_FAMILY}-${w}.ttf`) });
  }
  const got = await Promise.all(wanted.map(async ({ load, ...f }): Promise<WebFont | null> => {
    const bytes = await load().catch(() => null);
    const type = bytes && fontType(bytes);
    return type ? { ...f, bytes, ...type } : null;
  }));
  return got.filter((f): f is WebFont => f !== null);
}

/** The name of a font's file in a package. */
export const fontFile = (f: WebFont, i: number): string => `fonts/font-${i + 1}.${f.ext}`;

export function fontDataUri(f: WebFont): string {
  let bin = "";
  for (let i = 0; i < f.bytes.length; i += 0x8000) bin += String.fromCharCode(...f.bytes.subarray(i, i + 0x8000));
  return `data:${f.mime};base64,${btoa(bin)}`;
}

/** The `@font-face` rules, each font read from `src`. Nothing in a name can close the string or the style element. */
export function fontFaceCss(fonts: readonly WebFont[], src: (f: WebFont, i: number) => string): string {
  return fonts.map((f, i) => `@font-face{font-family:"${f.family.replace(/["\\<>\n]/g, "")}";font-weight:${f.weight};font-style:${f.italic ? "italic" : "normal"};src:url(${src(f, i)})}`).join("\n");
}
