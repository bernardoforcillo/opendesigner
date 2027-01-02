import "@testing-library/jest-dom/vitest";
import { useRenderer } from "@/store/rendererChoice";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const runDocumentExport = vi.fn();
vi.mock("@/export/exportScene", () => ({ runDocumentExport: (...a: unknown[]) => runDocumentExport(...a) }));

import { LANGUAGES, loadAllCatalogs, translator, useLanguage } from "@/i18n";
import { rankActions } from "@/store/actions";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { useDocumentActions, WINDOWS } from "@/ui/shell/documentActions";
import { useShareDialog, useVariablesDialog } from "@/store/dialogs";
import { useDocNameEditing } from "@/features/editor/components/atoms/DocName";
import { useTheme } from "@/ui/shell/theme";

const get = () => Object.fromEntries(renderHook(() => useDocumentActions()).result.current.map((a) => [a.id, a]));

describe("useDocumentActions", () => {
  beforeEach(() => {
    runDocumentExport.mockReset();
    useShareDialog.getState().setOpen(false);
    useVariablesDialog.getState().setOpen(false);
    useDocNameEditing.getState().setEditing(false);
  });

  it("offers the document's common commands, each with a group the search can use", () => {
    const a = get();
    expect(Object.keys(a)).toEqual(expect.arrayContaining(["doc:home", "doc:new", "doc:rename", "doc:share", "doc:variables", "export:pdf", "export:html", "export:pptx", "theme:dark"]));
    expect(a["export:pdf"].group).toBe("Export");
    // The same words as the document menu, so what someone read there finds the command here.
    expect(a["export:html"].label).toBe("Export all pages as HTML");
  });

  it("finds a window first by the title it has, in every language and kind of document", async () => {
    await loadAllCatalogs();
    const before = { scene: useScene.getState().scene, lang: useLanguage.getState().lang };
    const wrong: string[] = [], tried = new Set<string>();
    for (const vertical of ["publishing", "design"] as const) for (const { code } of LANGUAGES) {
      const empty = emptyScene("d", "D");
      act(() => { useScene.getState().setScene({ ...empty, settings: { ...empty.settings, vertical } }); useLanguage.setState({ lang: code }); });
      const offered = renderHook(() => useDocumentActions()).result.current;
      for (const [id, title] of Object.entries(WINDOWS)) {
        if (!offered.some((a) => a.id === id)) continue;
        tried.add(id);
        const first = rankActions(offered, translator(code).t(title!))[0]?.id;
        if (first !== id) wrong.push(`${code} ${title}: ${first}`);
      }
    }
    act(() => { useScene.setState({ scene: before.scene }); useLanguage.setState({ lang: before.lang }); });
    expect(wrong).toEqual([]);
    expect([...tried].sort()).toEqual(Object.keys(WINDOWS).sort());
  });

  it("takes \"pdf\" for the export of the pages, before the import and the file for a printer", () => {
    const { scene } = useScene.getState(), empty = emptyScene("d", "D");
    act(() => { useScene.getState().setScene({ ...empty, settings: { ...empty.settings, vertical: "publishing" } }); });
    const offered = Object.values(get());
    for (const q of ["pdf", "export pdf", "Export", "save as PDF"]) expect([q, rankActions(offered, q)[0]?.id]).toEqual([q, "export:pdf"]);
    expect(rankActions(offered, "pdf for print")[0]?.id).toBe("menu:export-pdf-bleed");
    expect(rankActions(offered, "import pdf")[0]?.id).toBe("menu:import-pdf");
    act(() => { useScene.setState({ scene }); });
  });

  it("switches the renderer, which only the menu could do before", () => {
    const a = get();
    a["renderer:cpu"].run();
    expect(useRenderer.getState().choice).toBe("cpu");
    a["renderer:gpu"].run();
    expect(useRenderer.getState().choice).toBe("gpu");
  });

  it("opens the same dialogs the menu does", () => {
    const a = get();
    a["doc:share"].run();
    a["doc:variables"].run();
    a["doc:rename"].run();
    expect(useShareDialog.getState().open).toBe(true);
    expect(useVariablesDialog.getState().open).toBe(true);
    expect(useDocNameEditing.getState().editing).toBe(true);
  });

  it("reaches version history, fonts and styles, which only the menu could open before", async () => {
    const { useFontsDialog, useLibrariesDialog, useStylesDialog, useVersionsDialog } = await import("@/store/dialogs");
    const a = get();
    for (const d of [useVersionsDialog, useLibrariesDialog, useFontsDialog, useStylesDialog]) d.getState().setOpen(false);
    a["doc:versions"].run();
    a["doc:libraries"].run();
    a["doc:fonts"].run();
    a["doc:styles"].run();
    for (const d of [useVersionsDialog, useLibrariesDialog, useFontsDialog, useStylesDialog]) {
      expect(d.getState().open).toBe(true);
      d.getState().setOpen(false);
    }
  });

  it("offers the book formats only to a book, as the document menu does", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    useScene.getState().setScene(emptyScene("d", "d"));
    expect(Object.keys(get())).not.toEqual(expect.arrayContaining(["export:epub"]));
    expect(get()["export:idml"]).toBeUndefined();
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "publishing" } });
    const book = get();
    for (const id of ["export:epub", "export:epub-reflow", "export:html-text", "export:idml"]) expect(book[id]).toBeDefined();
    book["export:epub-reflow"].run();
    expect(runDocumentExport).toHaveBeenCalledWith("epub-reflow");
    useScene.getState().setScene(null);
  });

  it("opens Find for everyone, and the page setup and the book metadata where the menu has them", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const { useBookMetadataDialog, useFindDialog, usePageSetupDialog } = await import("@/store/dialogs");
    const { menuShows } = await import("@/verticals");
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "publishing" } });
    const book = get();
    for (const [id, d] of [["doc:find", useFindDialog], ["doc:page-setup", usePageSetupDialog], ["doc:book-metadata", useBookMetadataDialog]] as const) {
      book[id].run();
      expect(d.getState().open, id).toBe(true);
      d.getState().setOpen(false);
    }
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "design" } });
    const app = get();
    expect(app["doc:find"]).toBeDefined();
    expect(app["doc:book-metadata"] !== undefined).toBe(menuShows("design", "book-metadata"));
    useScene.getState().setScene(null);
  });

  it("offers the page setup and the PDF for the press to a design on a sheet, as a poster is", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const design = { ...emptyScene("d", "d"), settings: { vertical: "design" as const } };
    useScene.getState().setScene(design);
    expect(get()["menu:export-pdf-bleed"]).toBeUndefined();
    useScene.getState().setScene({ ...design, pages: [{ ...design.pages[0]!, width: 842, height: 1191 }] });
    expect(get()["menu:export-pdf-bleed"]).toBeDefined();
    expect(get()["doc:page-setup"]).toBeDefined();
    expect(get()["menu:data-merge"]).toBeUndefined();
    useScene.getState().setScene(null);
  });

  it("names a document-menu entry for the menu to run, and only where the menu shows it", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const { useMenuCommand } = await import("@/store/dialogs");
    const { menuShows } = await import("@/verticals");
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "publishing" } });
    const book = get();
    book["menu:swatches"].run();
    expect(useMenuCommand.getState().id).toBe("swatches");
    useMenuCommand.getState().ask(null);
    for (const v of ["publishing", "design"] as const) {
      useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: v } });
      const a = get();
      for (const id of ["swatches", "ink-manager", "board", "plugins", "table", "export-pdf-bleed", "import-svg", "import-fig", "import-idml", "place-document"]) expect(a[`menu:${id}`] !== undefined, `${v} ${id}`).toBe(menuShows(v, id));
    }
    useScene.getState().setScene(null);
  });

  it.each([["it", "indice"], ["es", "índice"]] as const)("the word for the contents of a book finds them first, not the index of terms (%s)", async (lang, q) => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const { rankActions } = await import("@/store/actions");
    const { registerCatalog, useLanguage } = await import("@/i18n");
    registerCatalog(lang, lang === "it" ? (await import("@/i18n/locales/it")).it : (await import("@/i18n/locales/es")).es);
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "publishing" } });
    useLanguage.setState({ lang });
    try {
      expect(rankActions(Object.values(get()), q).map((a) => a.id).slice(0, 2)).toEqual(["menu:contents", "menu:index"]);
    } finally { useLanguage.setState({ lang: "en" }); }
  });

  it("is found by the words people type for it, below anything found by name", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    const { rankActions } = await import("@/store/actions");
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "publishing" } });
    const all = Object.values(get());
    expect(rankActions(all, "isbn").map((a) => a.id)).toEqual(["doc:book-metadata"]);
    expect(rankActions(all, "history").map((a) => a.id)).toEqual(["doc:versions"]);
    expect(rankActions(all, "margins")[0].id).toBe("doc:page-setup");
    // "toc" and "footnotes" used to find only an agent in a book.
    // The commonest words of any program, for commands that go by another name here.
    for (const [q, id] of [["open", "doc:home"], ["close", "doc:home"], ["invite", "doc:share"], ["save", "doc:versions"], ["library", "doc:libraries"], ["design kit", "doc:libraries"], ["download", "export:pdf"]]) expect(rankActions(all, q)[0]?.id, q).toBe(id);
    expect(rankActions(all, "print")[0].id).toBe("menu:export-pdf-bleed"); // a book has a PDF made for the press
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "design" } });
    expect(rankActions(Object.values(get()), "print")[0].id).toBe("export:pdf");
    expect(rankActions(all, "title")[0].id).toBe("doc:book-metadata");
    expect(rankActions(all, "guides")[0].id).toBe("doc:page-setup");
    expect(rankActions(all, "baseline")[0].id).toBe("doc:page-setup");
    expect(rankActions(all, "page numbers")[0].id).toBe("doc:page-setup");
    expect(rankActions(all, "sections")[0].id).toBe("doc:page-setup");
    expect(rankActions(all, "toc")[0].id).toBe("menu:contents");
    expect(rankActions(all, "chapters")[0].id).toBe("menu:contents");
    expect(rankActions(all, "footnotes")[0].id).toBe("menu:endnotes");
    // "csv" is in Data merge's own name: the name wins, and the search word adds nothing twice. A .csv is placed as a table too.
    expect(rankActions(all, "csv").map((a) => a.id)).toEqual(["menu:data-merge", "menu:place-document"]);
    // The word itself beats a name with a longer one: "Import PDF as pictures".
    expect(rankActions(all, "picture")[0].id).toBe("menu:place-image");
    // A verb and an article in front of the thing: nobody types only "table".
    const filler = "add, insert, create, change, the, a";
    expect(rankActions(all, "change the margins")).toEqual([]);
    expect(rankActions(all, "change the margins", undefined, filler)[0].id).toBe("doc:page-setup");
    expect(rankActions(all, "create a table")[0].id).toBe("menu:table"); // not the table of contents
    // What a command is found by as it was typed stays as it was; what asks for more than a command is a request.
    // The words that tie two others go first, so that the noun left out with the verbs still counts.
    const small = "of, for, the";
    expect(rankActions(all, "styles of objects", undefined, `${filler}, objects`, small)[0].id).toBe("menu:object-styles");
    expect(rankActions(all, "create a table of the best sellers", undefined, filler, small)).toEqual([]);
    expect(rankActions(all, "find", undefined, filler)).toEqual(rankActions(all, "find"));
    expect(rankActions(all, "create a table of the best sellers", undefined, filler)).toEqual([]);
    // "Create a home" is a screen to be made, not the way out of the document.
    expect(rankActions(all, "create a home", undefined, filler).map((x) => x.id)).not.toContain("doc:home");
    for (const q of ["import a document", "manuscript", "spreadsheet"]) expect(rankActions(all, q)[0]?.id, q).toBe("menu:place-document");
    // A term matches from its start only: "sbn" is not "isbn".
    expect(rankActions(all, "sbn")).toEqual([]);
    useScene.getState().setScene(null);
  });

  it("switches the interface's language, each listed under its own name", async () => {
    const { useLanguage } = await import("@/i18n");
    const { rankActions } = await import("@/store/actions");
    const a = get();
    expect(a["lang:it"].label).toBe("Italiano");
    expect(rankActions(Object.values(a), "language").map((x) => x.id)).toEqual(expect.arrayContaining(["lang:system", "lang:it", "lang:ja"]));
    expect(rankActions(Object.values(a), "ital")[0].id).toBe("lang:it");
    // Its name in English finds a language whose own name the user cannot type.
    expect(rankActions(Object.values(a), "japanese").map((x) => x.id)).toEqual(["lang:ja"]);
    expect(rankActions(Object.values(a), "chinese").map((x) => x.id)).toEqual(["lang:zh-Hans"]);
    const before = useLanguage.getState().choice;
    a["lang:fr"].run();
    expect(useLanguage.getState().choice).toBe("fr");
    useLanguage.getState().set(before);
  });

  it("exports in the format it names and switches the theme", () => {
    const a = get();
    a["export:html"].run();
    expect(runDocumentExport).toHaveBeenCalledWith("html");
    a["theme:dark"].run();
    expect(useTheme.getState().choice).toBe("dark");
  });

  it("leaves Variables out where the vertical's menu leaves it out", async () => {
    const { useScene } = await import("@/store/store");
    const { emptyScene } = await import("@/store/types");
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "design" } });
    expect(Object.keys(get())).toContain("doc:variables");
    useScene.getState().setScene({ ...emptyScene("d", "d"), settings: { vertical: "publishing" } });
    expect(Object.keys(get())).not.toContain("doc:variables");
  });
});
