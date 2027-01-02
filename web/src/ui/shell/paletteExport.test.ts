import { describe, expect, it, vi } from "vitest";

const exportPageImage = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/export/exportScene", () => ({ exportPageImage }));

import { rankActions } from "@/store/actions";
import { translator } from "@/i18n";
import { useFlowUi } from "@/store/flowUi";
import { usePanels } from "@/ui/shell/panels";
import { buildPaletteActions } from "@/ui/shell/paletteActions";

const base = { tools: [], chooseTool: () => {}, modes: ["design" as const], publishing: false };

describe("the palette's page exports", () => {
  it("\"png\" and \"svg\" find a command, which exports the page on screen", async () => {
    const list = buildPaletteActions(base);
    const png = rankActions(list, "png");
    expect(png.map((a) => a.id)).toEqual(["export-page:png"]);
    png[0].run();
    await vi.waitFor(() => expect(exportPageImage).toHaveBeenCalledWith("png"));
    rankActions(list, "svg")[0].run();
    await vi.waitFor(() => expect(exportPageImage).toHaveBeenCalledWith("svg"));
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

describe("the palette's ready-made sizes", () => {
  it("are found by name, by measure and by where they are posted, except on a sheet of paper", () => {
    const tools = [{ id: "frame" as const, label: "Frame" }];
    const ids = (q: string, sheet = false) => rankActions(buildPaletteActions({ ...base, tools, sheet }), q).map((a) => a.id);
    expect(ids("instagram").sort()).toEqual(["screen:Portrait post", "screen:Social story", "screen:Square post"]);
    expect(ids("1440x1024")).toEqual(["screen:Desktop"]);
    expect(ids("instagram", true)).toEqual([]);
  });
});

describe("the palette's selection keys", () => {
  it("lists the keys of the selection by name, with the key beside each", () => {
    const list = buildPaletteActions(base);
    const row = (q: string) => rankActions(list, q)[0];
    expect(row("container")).toMatchObject({ id: "select:parent", keys: "⇧↵" });
    expect(row("inside")).toMatchObject({ id: "select:children", keys: "↵" });
    expect(row("bold").id).toBe("text:bold");
    expect(row("italic").id).toBe("text:italic");
    expect(row("hide").id).toBe("edit:hide");
    expect(rankActions(list, "bring").map((a) => a.id).sort()).toEqual(["arrange:forward", "arrange:front"]);
  });

  it("\"Select the container\" goes up one level and \"Bold\" sets the selected text bold, as the keys do", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const scene = emptyScene("doc", "Doc");
    const common = { visible: true, opacity: 1, x: 0, y: 0, width: 300, height: 400, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false };
    scene.nodes = scene.nodes.set("f", { ...common, id: "f", kind: "frame", parentId: "page1", name: "Screen", orderKey: "a0" } as never);
    scene.nodes = scene.nodes.set("t", { ...common, id: "t", kind: "text", parentId: "f", name: "Title", orderKey: "a0", text: { content: "a", style: { fontFamily: "", fontSize: 11, fontWeight: "400", lineHeight: 1.2, align: "left" } } } as never);
    useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null });
    useScene.getState().setScene(scene);
    useScene.getState().setSelection(["t"]);
    const list = buildPaletteActions(base);
    list.find((a) => a.id === "text:bold")!.run();
    expect(useScene.getState().scene!.nodes.at("t")!.text!.style.fontWeight).toBe("700");
    list.find((a) => a.id === "select:parent")!.run();
    expect(useScene.getState().selection).toEqual(["f"]);
    list.find((a) => a.id === "select:children")!.run();
    expect(useScene.getState().selection).toEqual(["t"]);
  });
});

describe("the palette's left panel", () => {
  it("brings Components or Comments forward, opening the panel if it is closed", () => {
    if (usePanels.getState().left) usePanels.getState().toggle("left");
    const [row] = rankActions(buildPaletteActions(base, translator("it")), "componenti");
    expect(row).toMatchObject({ id: "rail:components", label: "Mostra Componenti" });
    row.run();
    expect(usePanels.getState()).toMatchObject({ left: true, leftTab: "components" });
    rankActions(buildPaletteActions(base), "comments")[0].run();
    expect(usePanels.getState().leftTab).toBe("comments");
  });

  it("goes back to the drawing from a mode with a left panel of its own", () => {
    useFlowUi.getState().setMode("dev");
    buildPaletteActions({ ...base, modes: ["design", "dev"] }).find((a) => a.id === "rail:layers")!.run();
    expect(useFlowUi.getState().mode).toBe("design");
  });

  it("is found by the words of other tools, and is not offered where the dock is on the right", () => {
    expect(rankActions(buildPaletteActions(base), "assets").map((a) => a.id)).toContain("rail:components");
    expect(buildPaletteActions({ ...base, publishing: true }).some((a) => a.id.startsWith("rail:"))).toBe(false);
  });
});
