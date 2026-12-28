import { describe, expect, it, vi } from "vitest";

const runExport = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/export/exportScene", () => ({ runExport }));

import { rankActions } from "@/store/actions";
import { translator } from "@/i18n";
import { buildPaletteActions } from "@/ui/shell/paletteActions";

const base = { tools: [], chooseTool: () => {}, modes: ["design" as const], publishing: false };

describe("the palette's page exports", () => {
  it("\"png\" and \"svg\" find a command, which exports the page on screen at 1x", async () => {
    const list = buildPaletteActions(base);
    const png = rankActions(list, "png");
    expect(png.map((a) => a.id)).toEqual(["export-page:png"]);
    png[0].run();
    await vi.waitFor(() => expect(runExport).toHaveBeenCalledWith({ format: "png", scope: "page", scale: 1 }));
    rankActions(list, "svg")[0].run();
    await vi.waitFor(() => expect(runExport).toHaveBeenCalledWith({ format: "svg", scope: "page", scale: 1 }));
  });

  it("in another language the row is translated and the format still finds it", () => {
    const [row] = rankActions(buildPaletteActions(base, translator("it")), "png");
    expect(row).toMatchObject({ label: "Esporta la pagina come PNG", group: "Esporta" });
  });
});

describe("the palette's column commands, where pages are laid out", () => {
  it("\"columns\" finds them in Publishing only", () => {
    expect(rankActions(buildPaletteActions(base), "columns")).toEqual([]);
    const rows = rankActions(buildPaletteActions({ ...base, publishing: true }), "columns");
    expect(rows.map((a) => a.id).sort()).toEqual(["text:columns:1", "text:columns:2", "text:columns:3"]);
    expect(rankActions(buildPaletteActions({ ...base, publishing: true }, translator("it")), "colonne").map((a) => a.label)).toContain("Imposta il testo su 2 colonne");
  });

  it("sets the selected text frame in two columns in one undo step, and says what to do with none selected", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const { columnsOf } = await import("@/store/columns");
    const scene = emptyScene("doc", "Doc");
    const frame = { id: "t", kind: "text", parentId: "page1", name: "Story", visible: true, opacity: 1, x: 0, y: 0, width: 300, height: 400, rotation: 0, orderKey: "a0", fills: [], strokes: [], cornerRadius: 0, clipsContent: false, text: { content: "a", style: { fontFamily: "", fontSize: 11, fontWeight: "", lineHeight: 1.2, align: "left" } } };
    scene.nodes = scene.nodes.set("t", frame as never);
    useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null });
    useScene.getState().setScene(scene);
    const two = buildPaletteActions({ ...base, publishing: true }).find((a) => a.id === "text:columns:2")!;
    two.run();
    expect(useScene.getState().notice).toBe("Select a text frame first, then choose its columns.");
    useScene.getState().setSelection(["t"]);
    two.run();
    expect(columnsOf(useScene.getState().scene!.nodes.at("t")!)).toBe(2);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });
});
