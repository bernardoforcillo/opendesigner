import { useMemo } from "react";
import { useRenderer } from "@/store/rendererChoice";
import { LANGUAGES, translator, useLanguage, useT, type MessageKey } from "@/i18n";
import { useAppNavigate } from "@/home/nav";
import { HOME_TEMPLATES_PATH } from "@/home/route";
import { runDocumentExport } from "@/export/exportScene";
import type { PaletteAction } from "@/store/actions";
import { useMenuCommand, useBookMetadataDialog, useFindDialog, useFontsDialog, useLibrariesDialog, usePageSetupDialog, useShareDialog, useStylesDialog, useVariablesDialog, useVersionsDialog } from "@/store/dialogs";
import { useGuidesView } from "@/store/guidesView";
import { snapStep, useViewPrefs } from "@/store/viewPrefs";
import { useScene } from "@/store/store";
import { hasSheet, verticalOf } from "@/store/docSettings";
import { menuShows } from "@/verticals";
import { useTheme } from "@/ui/shell/theme";
import { useDocNameEditing } from "@/features/editor/components/atoms/DocName";

// THE DOCUMENT'S COMMANDS IN THE PALETTE. The document menu is a long flat list; this puts the commands people
// reach for most one search away, next to the tools, so they need not remember which menu holds what. Each runs
// the same function as the menu entry. A dialog is reachable from here once its open state lives in store/dialogs
// (Share, Variables, Versions, Fonts, Styles); the ones the menu still owns move over the same way.
//
// Labels and groups are in the user's language; in another language than English each action also carries its
// English text in `alt`, so the palette still finds it by its English name (store/actions.ts).
// The words people type for a command that its name does not contain, by action id.
const ALSO: Record<string, MessageKey | readonly MessageKey[]> = {
  "doc:find": "search, replace, find text",
  "doc:page-setup": ["page size, paper size, margins, bleed, page settings", "guides, baseline grid", "page numbers, sections", "orientation, landscape, portrait"],
  "doc:book-metadata": ["isbn, publisher, author", "title, subtitle, series, edition"],
  "doc:versions": ["history, restore", "save", "branch, merge back"],
  "doc:libraries": "shared library, design kit, import components",
  "doc:styles": ["Text styles", "hyphenation, drop cap"],
  "doc:variables": "tokens, themes, design system",
  "doc:fonts": "font, typeface, upload a font",
  "doc:home": "open, close, recent documents",
  "doc:share": "invite, invite people, collaborate, public link",
  "export:pdf": "print, download",
  "menu:layers": "lock, unlock, do not print",
  "menu:swatches": "colours, colors, cmyk, palette",
  "menu:object-tools": "qr code, repeat, clipping",
  "menu:plugins": "extensions, add-ons",
  "menu:board": "sticky note, post-it, retrospective, mind map, brainstorming",
  "menu:data-merge": "csv, mail merge",
  "menu:place-image": "picture, photo, upload an image",
  "menu:place-document": "docx, xlsx, csv, import a document, import a chapter, manuscript, spreadsheet",
  "menu:long-document": ["typos, check the text, repeated words", "quotes, apostrophes, proofread"],
  "menu:import-fig": "figma, open a figma file",
  "menu:table": "create a table, add a table",
  "menu:contents": "toc, chapters, summary",
  "menu:endnotes": "footnotes, notes",
  "view:guides": ["guides, baseline grid", "grid lines, hide the grid, show the grid, margins, as printed"],
  "theme:dark": "dark mode",
  "theme:light": "light mode",
};

// The title of the window each opens: it is often not the command's own words ("Imposta pagina…", "Impostazione pagina").
export const WINDOWS: Partial<Record<string, MessageKey>> = {
  "doc:book-metadata": "Book metadata",
  "doc:find": "Find and change",
  "doc:fonts": "Fonts",
  "doc:libraries": "Libraries",
  "doc:page-setup": "Page setup",
  "doc:share": "Share",
  "doc:styles": "Styles",
  "doc:variables": "Variables",
  "doc:versions": "Versions",
  "menu:board": "Whiteboard",
  "menu:data-merge": "Data merge",
  "menu:diagram": "Create diagram",
  "menu:ink-manager": "Ink manager",
  "menu:layers": "Layers",
  "menu:links": "Links",
  "menu:long-document": "Long documents",
  "menu:object-styles": "Object styles",
  "menu:object-tools": "Object tools",
  "menu:plugins": "Plugins",
  "menu:swatches": "Swatches",
  "menu:table": "Insert table",
};

const alsoWords = (keys: MessageKey | readonly MessageKey[], ts: readonly { t: (k: MessageKey) => string }[]) =>
  ts.flatMap((x) => (typeof keys === "string" ? [keys] : keys).map((k) => x.t(k))).join(", ");

// What a language is called in the interface's language and in English ("giapponese, japanese" for ja): the
// words someone who cannot read its own name types. From the browser's own tables, so nothing to translate.
function languageWords(code: string, lang: string): string {
  const names = [lang, "en"].map((l) => {
    try { return new Intl.DisplayNames([l], { type: "language" }).of(code) ?? ""; } catch { return ""; }
  });
  return [...new Set(names.filter(Boolean))].join(", ");
}

// Entries of the document menu the palette offers by name. The menu runs them (useMenuCommand): one place knows
// what each does. Each is offered where the menu shows it for this kind of document.
const MENU_ENTRIES: readonly (readonly [id: string, label: MessageKey, group: MessageKey])[] = [
  ["swatches", "Swatches and colour mode…", "Document"],
  ["object-styles", "Object styles…", "Document"],
  ["layers", "Layers (shared by all pages)…", "Document"],
  ["links", "Links (images)…", "Document"],
  ["ink-manager", "Ink manager (spot inks, overprint)…", "Document"],
  ["object-tools", "Object tools (repeat, gap, QR, clip, snippets)…", "Document"],
  ["long-document", "Long documents (conditions, table styles, notes)…", "Document"],
  ["data-merge", "Data merge (CSV)…", "Document"],
  ["table", "Insert table…", "Document"],
  ["diagram", "Diagram (Mermaid, UML)…", "Document"],
  ["board", "Whiteboard (sticky, table, kanban)…", "Document"],
  ["plugins", "Plugins…", "Document"],
  ["contents", "Table of contents", "Document"],
  ["index", "Index", "Document"],
  ["endnotes", "Endnotes", "Document"],
  ["export-pdf-bleed", "Export PDF for print (with bleed)…", "Export"],
  // The imports open the file picker. The browser allows that from here because the palette's Enter or click
  // is still the user's own gesture when the menu runs the entry.
  ["place-image", "Place image…", "Import"],
  ["import-svg", "Import SVG…", "Import"],
  ["import-fig", "Import .fig file…", "Import"],
  ["import-pdf", "Import PDF…", "Import"],
  ["import-pdf-image", "Import PDF as pictures…", "Import"],
  ["import-idml", "Import InDesign IDML…", "Import"],
  ["place-document", "Place Word, RTF or Excel…", "Import"],
];

export function useDocumentActions(): PaletteAction[] {
  const { lang } = useT();
  const navigate = useAppNavigate();
  const setTheme = useTheme((s) => s.set);
  const vertical = useScene((s) => verticalOf(s.scene));
  const sheet = useScene((s) => hasSheet(s.scene));
  return useMemo(() => {
    const tr = translator(lang);
    const en = translator("en");
    const act = (id: string, label: MessageKey, group: MessageKey, run: () => void): PaletteAction => ({
      id, label: tr.t(label), group: tr.t(group), run,
      ...(lang === "en" ? {} : { alt: { label: en.t(label), group: en.t(group) } }),
      ...(WINDOWS[id] ? { known: tr.t(WINDOWS[id]!) } : id === "export:pdf" ? { known: tr.t("pdf, export, export pdf, save as pdf") } : {}),
      ...(ALSO[id] ? { also: alsoWords(ALSO[id]!, lang === "en" ? [en] : [tr, en]) } : {}),
    });
    // An export is offered exactly where the document menu offers it (`menuId` is the menu entry's id): a
    // screen design is not asked whether it wants an EPUB.
    const exp = (id: string, label: MessageKey, format: Parameters<typeof runDocumentExport>[0], menuId = `export-${id}`): PaletteAction[] =>
      menuShows(vertical, menuId) ? [act(`export:${id}`, label, "Export", () => { void runDocumentExport(format); })] : [];
    return [
      act("doc:home", "Home", "Document", () => navigate("/")),
      act("doc:new", "New document", "Document", () => navigate(HOME_TEMPLATES_PATH)),
      act("doc:rename", "Rename document", "Document", () => useDocNameEditing.getState().setEditing(true)),
      act("doc:share", "Share…", "Document", () => useShareDialog.getState().setOpen(true)),
      // Shown where the document menu shows it: the palette must not offer what the vertical leaves out.
      ...(menuShows(vertical, "variables") ? [act("doc:variables", "Variables…", "Document", () => useVariablesDialog.getState().setOpen(true))] : []),
      act("doc:versions", "Versions…", "Document", () => useVersionsDialog.getState().setOpen(true)),
      act("doc:libraries", "Libraries…", "Document", () => useLibrariesDialog.getState().setOpen(true)),
      act("doc:fonts", "Fonts…", "Document", () => useFontsDialog.getState().setOpen(true)),
      act("doc:styles", "Styles (paragraph, character)…", "Document", () => useStylesDialog.getState().setOpen(true)),
      act("doc:find", "Find and change…", "Document", () => useFindDialog.getState().setOpen(true)),
      // Offered where the document menu offers them: a screen design has no page setup and no ISBN.
      ...(menuShows(vertical, "page-setup", sheet) ? [act("doc:page-setup", "Page setup…", "Document", () => usePageSetupDialog.getState().setOpen(true))] : []),
      ...(menuShows(vertical, "book-metadata") ? [act("doc:book-metadata", "Book metadata (ONIX)…", "Document", () => useBookMetadataDialog.getState().setOpen(true))] : []),
      ...MENU_ENTRIES.filter(([id]) => menuShows(vertical, id, sheet)).map(([id, label, group]) => act(`menu:${id}`, label, group, () => useMenuCommand.getState().ask(id))),
      // Named as in the document menu: one command had two names, and the menu's words found nothing here.
      ...exp("pdf", "Export all pages as PDF", "pdf"),
      ...exp("html", "Export all pages as HTML", "html"),
      ...exp("pptx", "Export as PowerPoint (.pptx)", "pptx"),
      ...exp("idml", "Export as InDesign IDML", "idml"),
      ...exp("epub", "Export all pages as EPUB", "epub"),
      ...exp("epub-reflow", "Export text as EPUB (reflowable)", "epub-reflow", "export-epub"),
      ...exp("html-text", "Export text as HTML (reflowable)", "html-text", "export-epub"),
      act("view:snap", "Pixel snap", "View", () => useViewPrefs.getState().cyclePixelSnap(snapStep(useScene.getState().scene))),
      ...(sheet ? [act("view:guides", "Show or hide guides", "View", () => useGuidesView.getState().setOn(!useGuidesView.getState().on))] : []),
      // The renderer switch was only in the document menu; one entry per renderer, like the themes.
      act("renderer:gpu", "GPU renderer", "View", () => useRenderer.getState().setChoice("gpu")),
      act("renderer:cpu", "CPU renderer", "View", () => useRenderer.getState().setChoice("cpu")),
      act("theme:light", "Light theme", "View", () => setTheme("light")),
      act("theme:dark", "Dark theme", "View", () => setTheme("dark")),
      act("theme:system", "System theme", "View", () => setTheme("system")),
      // The interface's language. Each is listed under its own name, as the menu lists it: the name a reader of
      // that language looks for, whatever language the interface is in now.
      act("lang:system", "System language", "Language", () => useLanguage.getState().set("system")),
      ...LANGUAGES.map((l): PaletteAction => ({ ...act(`lang:${l.code}`, "Language", "Language", () => useLanguage.getState().set(l.code)), label: l.name, alt: { label: l.name, group: en.t("Language") }, also: languageWords(l.code, lang) })),
    ];
  }, [lang, navigate, setTheme, vertical, sheet]);
}
