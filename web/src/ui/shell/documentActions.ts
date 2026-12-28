import { useMemo } from "react";
import { translator, useT, type MessageKey } from "@/i18n";
import { useAppNavigate } from "@/home/nav";
import { HOME_TEMPLATES_PATH } from "@/home/route";
import { runDocumentExport } from "@/export/exportScene";
import type { PaletteAction } from "@/store/actions";
import { useBookMetadataDialog, useFindDialog, useFontsDialog, usePageSetupDialog, useShareDialog, useStylesDialog, useVariablesDialog, useVersionsDialog } from "@/store/dialogs";
import { useViewPrefs } from "@/store/viewPrefs";
import { useScene } from "@/store/store";
import { verticalOf } from "@/store/docSettings";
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
export function useDocumentActions(): PaletteAction[] {
  const { lang } = useT();
  const navigate = useAppNavigate();
  const setTheme = useTheme((s) => s.set);
  const vertical = useScene((s) => verticalOf(s.scene));
  return useMemo(() => {
    const tr = translator(lang);
    const en = translator("en");
    const act = (id: string, label: MessageKey, group: MessageKey, run: () => void): PaletteAction => ({
      id, label: tr.t(label), group: tr.t(group), run,
      ...(lang === "en" ? {} : { alt: { label: en.t(label), group: en.t(group) } }),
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
      act("doc:variables", "Variables…", "Document", () => useVariablesDialog.getState().setOpen(true)),
      act("doc:versions", "Versions…", "Document", () => useVersionsDialog.getState().setOpen(true)),
      act("doc:fonts", "Fonts…", "Document", () => useFontsDialog.getState().setOpen(true)),
      act("doc:styles", "Styles (paragraph, character)…", "Document", () => useStylesDialog.getState().setOpen(true)),
      act("doc:find", "Find and change…", "Document", () => useFindDialog.getState().setOpen(true)),
      // Offered where the document menu offers them: a screen design has no page setup and no ISBN.
      ...(menuShows(vertical, "page-setup") ? [act("doc:page-setup", "Page setup…", "Document", () => usePageSetupDialog.getState().setOpen(true))] : []),
      ...(menuShows(vertical, "book-metadata") ? [act("doc:book-metadata", "Book metadata (ONIX)…", "Document", () => useBookMetadataDialog.getState().setOpen(true))] : []),
      ...exp("pdf", "Export all pages as PDF…", "pdf"),
      ...exp("html", "Export as HTML", "html"),
      ...exp("pptx", "Export as PowerPoint (.pptx)", "pptx"),
      ...exp("idml", "Export as InDesign IDML", "idml"),
      ...exp("epub", "Export all pages as EPUB", "epub"),
      ...exp("epub-reflow", "Export text as EPUB (reflowable)", "epub-reflow", "export-epub"),
      ...exp("html-text", "Export text as HTML (reflowable)", "html-text", "export-epub"),
      act("view:snap", "Pixel snap", "View", () => useViewPrefs.getState().cyclePixelSnap()),
      act("theme:light", "Light theme", "View", () => setTheme("light")),
      act("theme:dark", "Dark theme", "View", () => setTheme("dark")),
      act("theme:system", "System theme", "View", () => setTheme("system")),
    ];
  }, [lang, navigate, setTheme, vertical]);
}
