import { drawnStyles, fontString } from "@/renderer/text";
import type { SceneState } from "@/store/types";

/** How long a file waits for a typeface that does not come: it is then written with the substitute, as on screen. */
const PATIENCE_MS = 5000;

/**
 * Waits for the typefaces the document is set in.
 *
 * A browser fetches a font the first time something is drawn with it. A page nobody has looked at yet has weights
 * that were never asked for: its lines were measured, and its picture painted, in the substitute face.
 */
export async function fontsReady(scene: SceneState, set: Pick<FontFaceSet, "load"> | undefined = typeof document === "undefined" ? undefined : document.fonts): Promise<void> {
  if (!set?.load) return;
  const wanted = new Set<string>();
  for (const n of scene.nodes.values()) if (n.text) for (const s of drawnStyles(n.text)) wanted.add(fontString({ ...s, fontSize: 16 }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all([...wanted].map((f) => set.load(f).catch(() => undefined))),
    new Promise((done) => { timer = setTimeout(done, PATIENCE_MS); }),
  ]);
  clearTimeout(timer);
}
