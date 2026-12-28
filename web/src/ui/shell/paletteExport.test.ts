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
