import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportRequest, ExportDeps } from "@/export/exportScene";

const made = vi.hoisted(() => ({ page: 0, warn: "" }));
vi.mock("@/export/exportScene", async () => {
  const { useScene } = await import("@/store/store");
  return {
    exportFileName: (name: string) => `${name}.svg`,
    downloadBlob: () => {},
    exportPageImage: async () => { made.page++; return true; },
    runExport: async (req: ExportRequest, deps: ExportDeps) => {
      const n = useScene.getState().scene!.nodes.at(req.nodeIds![0]!);
      useScene.setState({ notice: made.warn === n.id ? "missing" : null });
      deps.download!(new Blob([n.id]), `${n.name}.${req.format}`);
      return true;
    },
  };
});

import { openZip } from "@/export/zipRead";
import { exportPagePictures, runExportEach } from "@/export/eachFile";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const frame = (id: string, x: number, name: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name, visible: true, opacity: 1, x, y: 0, width: 10, height: 10, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: true, ...over,
});
function install(...nodes: NodeLite[]) {
  const s = emptyScene("d", "Campaign");
  for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
  useScene.setState({ scene: s, currentPageId: "page1", notice: null });
}
const saved: { blob: Blob; name: string }[] = [];
const deps = { download: (blob: Blob, name: string) => { saved.push({ blob, name }); } };
beforeEach(() => { saved.length = 0; made.page = 0; made.warn = ""; });

describe("one file for each screen", () => {
  it("puts them in one zip, as they stand from the left, two of one name kept apart", async () => {
    install(frame("c", 40, "Story"), frame("b", 20, "Post"), frame("a", 0, "Post"));
    expect(await runExportEach({ format: "png", scale: 1 }, ["c", "b", "a"], deps)).toBe(true);
    expect(saved.map((f) => f.name)).toEqual(["Campaign.zip"]);
    const zip = openZip(new Uint8Array(await saved[0]!.blob.arrayBuffer()));
    expect(zip.names).toEqual(["Post.png", "Post 2.png", "Story.png"]);
    expect(new TextDecoder().decode((await zip.read("Post 2.png"))!)).toBe("b");
  });

  it("keeps the warning of any of them", async () => {
    install(frame("a", 0, "Post"), frame("b", 20, "Story"));
    made.warn = "a";
    await runExportEach({ format: "png", scale: 1 }, ["a", "b"], deps);
    expect(useScene.getState().notice).toBe("missing");
  });

  it("is what a page of screens gives; with a drawing beside them, or one screen, the page is one picture", async () => {
    install(frame("a", 0, "Post"), frame("b", 20, "Story"), frame("h", 40, "Hidden", { kind: "rect", visible: false }));
    await exportPagePictures(deps);
    expect([saved.length, made.page]).toEqual([1, 0]);
    install(frame("a", 0, "Post"), frame("b", 20, "Story"), frame("r", 40, "Note", { kind: "rect" }));
    await exportPagePictures(deps);
    install(frame("a", 0, "Post"));
    await exportPagePictures(deps);
    expect([saved.length, made.page]).toEqual([1, 2]);
  });
});
