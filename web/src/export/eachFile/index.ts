import { downloadBlob, exportFileName, exportPageImage, runExport, type ExportDeps, type ExportRequest } from "@/export/exportScene";
import { zipStore } from "@/export/zip";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";

// ONE PICTURE FOR EACH SCREEN. Three posts side by side on a page came out as one wide picture of all three: who makes
// them wants three files. They come in one .zip, because a browser asks before it lets a page save several.

/** Several frames and nothing else: each is a picture of its own. */
export const areScreens = (scene: SceneState | null, ids: readonly string[]): boolean =>
  ids.length > 1 && ids.every((id) => scene?.nodes.at(id)?.kind === "frame");

/** What lies directly on the page on screen and is seen. */
function onPageTop(): string[] {
  const { scene, currentPageId } = useScene.getState();
  const page = currentPageId ?? scene?.pages[0]?.id;
  return [...(scene?.nodes.values() ?? [])].filter((n) => n.parentId === page && n.visible).map((n) => n.id);
}

/** "Post.png", and "Post 2.png" when there is one already. */
function freeName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  let free = name;
  for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${name.slice(0, dot)} ${i}${name.slice(dot)}`;
  taken.add(free.toLowerCase());
  return free;
}

/** Each of `ids` in a file of its own, all in one .zip, read by rows as they stand on the page. */
export async function runExportEach(req: Pick<ExportRequest, "format" | "scale">, ids: readonly string[], deps: ExportDeps = {}): Promise<boolean> {
  const scene = useScene.getState().scene;
  if (!scene) return false;
  const nodes = ids.map((id) => scene.nodes.at(id)).sort((a, b) => a.y - b.y || a.x - b.x);
  const taken = new Set<string>();
  const files: { name: string; data: Uint8Array }[] = [];
  let warning: string | null = null;
  for (const n of nodes) {
    const made: { blob: Blob; name: string }[] = [];
    const done = await runExport({ ...req, scope: "selection", nodeIds: [n.id] }, { ...deps, download: (blob, name) => { made.push({ blob, name }); } });
    if (!done) return false; // it has said why
    warning = useScene.getState().notice ?? warning;
    for (const f of made) files.push({ name: freeName(f.name, taken), data: new Uint8Array(await f.blob.arrayBuffer()) });
  }
  const name = exportFileName(scene.name, { format: "svg", scope: "page", scale: 1 }).replace(/\.svg$/, ".zip");
  (deps.download ?? downloadBlob)(new Blob([zipStore(files) as BlobPart], { type: "application/zip" }), name);
  // The next file's export took the words of the one before away.
  if (warning) useScene.setState({ notice: warning });
  return true;
}

/** The page on screen as pictures: one for each screen when there are only screens on it, else one of all of it. */
export function exportPagePictures(deps: ExportDeps = {}): Promise<boolean> {
  const { scene, currentPageId } = useScene.getState();
  const sheet = !!scene?.pages.find((p) => p.id === currentPageId)?.width;
  const ids = onPageTop();
  return !sheet && areScreens(scene, ids) ? runExportEach({ format: "png", scale: 1 }, ids, deps) : exportPageImage("png", deps);
}
