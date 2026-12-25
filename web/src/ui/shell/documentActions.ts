import { useMemo } from "react";
import { useT } from "@/i18n";
import { useAppNavigate } from "@/home/nav";
import { HOME_TEMPLATES_PATH } from "@/home/route";
import { runDocumentExport } from "@/export/exportScene";
import type { PaletteAction } from "@/store/actions";
import { useFontsDialog, useShareDialog, useStylesDialog, useVariablesDialog, useVersionsDialog } from "@/store/dialogs";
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
export function useDocumentActions(): PaletteAction[] {
  const { t } = useT();
  const navigate = useAppNavigate();
  const setTheme = useTheme((s) => s.set);
  const vertical = useScene((s) => verticalOf(s.scene));
  return useMemo(() => {
    const doc = t("Document");
    // An export is offered exactly where the document menu offers it (`menuId` is the menu entry's id): a
    // screen design is not asked whether it wants an EPUB.
    const exp = (id: string, label: string, format: Parameters<typeof runDocumentExport>[0], menuId = `export-${id}`): PaletteAction[] =>
      menuShows(vertical, menuId) ? [{ id: `export:${id}`, label, group: t("Export"), run: () => { void runDocumentExport(format); } }] : [];
    return [
      { id: "doc:home", label: t("Home"), group: doc, run: () => navigate("/") },
      { id: "doc:new", label: t("New document"), group: doc, run: () => navigate(HOME_TEMPLATES_PATH) },
      { id: "doc:rename", label: t("Rename document"), group: doc, run: () => useDocNameEditing.getState().setEditing(true) },
      { id: "doc:share", label: t("Share…"), group: doc, run: () => useShareDialog.getState().setOpen(true) },
      { id: "doc:variables", label: t("Variables…"), group: doc, run: () => useVariablesDialog.getState().setOpen(true) },
      { id: "doc:versions", label: t("Versions…"), group: doc, run: () => useVersionsDialog.getState().setOpen(true) },
      { id: "doc:fonts", label: t("Fonts…"), group: doc, run: () => useFontsDialog.getState().setOpen(true) },
      { id: "doc:styles", label: t("Styles (paragraph, character)…"), group: doc, run: () => useStylesDialog.getState().setOpen(true) },
      ...exp("pdf", t("Export all pages as PDF…"), "pdf"),
      ...exp("html", t("Export as HTML"), "html"),
      ...exp("pptx", t("Export as PowerPoint (.pptx)"), "pptx"),
      ...exp("idml", t("Export as InDesign IDML"), "idml"),
      ...exp("epub", t("Export all pages as EPUB"), "epub"),
      ...exp("epub-reflow", t("Export text as EPUB (reflowable)"), "epub-reflow", "export-epub"),
      ...exp("html-text", t("Export text as HTML (reflowable)"), "html-text", "export-epub"),
      { id: "view:snap", label: t("Pixel snap"), group: t("View"), run: () => useViewPrefs.getState().cyclePixelSnap() },
      { id: "theme:light", label: t("Light theme"), group: t("View"), run: () => setTheme("light") },
      { id: "theme:dark", label: t("Dark theme"), group: t("View"), run: () => setTheme("dark") },
      { id: "theme:system", label: t("System theme"), group: t("View"), run: () => setTheme("system") },
    ];
  }, [t, navigate, setTheme, vertical]);
}
