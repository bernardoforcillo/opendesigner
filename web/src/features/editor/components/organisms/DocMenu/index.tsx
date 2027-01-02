import { useEffect, useRef, useState, type Key } from "react";
import { Button as RacButton, Menu, MenuItem, MenuTrigger, Popover, Separator, SubmenuTrigger } from "react-aria-components";
import { Icon, type IconName } from "@/ui/ds";
import { useRenderer } from "@/store/rendererChoice";
import { snapStep, useViewPrefs } from "@/store/viewPrefs";
import { useScene } from "@/store/store";
import { useActionsPalette } from "@/store/actions";
import { modKey } from "@/ui/modKey";
import { canWrite, useAccess } from "@/rpc/access";
import { useTheme } from "@/ui/shell/theme";
import { LANGUAGES, useLanguage, useT, type LanguageChoice, currentT } from "@/i18n";
import { limitList } from "@/i18n/limits";
import { useDocNameEditing } from "@/ui/shell/DocName";
import { pickSvgFile } from "@/tools/svgImport";
import { placeImages } from "@/tools/imageDrop";
import { importFigFile, pickFigFile } from "@/fig/importFig";
import { importPdfFile, pickPdfFile } from "@/pdf/importPdf";
import { pickFile } from "@/ui/pickFile";
import { runCommand } from "@/jobs/commands";
import { runDocumentExport } from "@/export/exportScene";
import { DiagramDialog } from "@/ui/DiagramDialog";
import { VariablesDialog } from "@/ui/VariablesDialog";
import { useMenuCommand, useBookMetadataDialog, useFindDialog, useFontsDialog, useLibrariesDialog, usePageSetupDialog, useShareDialog, useStylesDialog, useVariablesDialog, useVersionsDialog } from "@/store/dialogs";
import { FontsDialog } from "@/ui/FontsDialog";
import { StylesDialog } from "@/ui/StylesDialog";
import { PageSetupDialog } from "@/ui/PageSetupDialog";
import { FindReplaceDialog } from "@/ui/FindReplaceDialog";
import { SwatchesDialog } from "@/ui/SwatchesDialog";
import { ObjectStylesDialog } from "@/ui/ObjectStylesDialog";
import { LayersDialog } from "@/ui/LayersDialog";
import { LinksDialog } from "@/ui/LinksDialog";
import { PrintPdfDialog } from "@/ui/PrintPdfDialog";
import { DataMergeDialog } from "@/ui/DataMergeDialog";
import { BookMetadataDialog } from "@/ui/BookMetadataDialog";
import { LongDocumentDialog } from "@/ui/LongDocumentDialog";
import { ObjectToolsDialog } from "@/ui/ObjectToolsDialog";
import { InkManagerDialog } from "@/ui/InkManagerDialog";
import { ComponentWindow } from "@/ui/ComponentDialog";
import { InsertTableDialog } from "@/ui/InsertTableDialog";
import { generateContentsOps } from "@/tools/contents";
import { VersionsDialog } from "@/ui/VersionsDialog";
import { LibrariesDialog } from "@features/editor/components/organisms/LibrariesDialog";
import { PluginsDialog } from "@/ui/PluginsDialog";
import { ShareDialog } from "@/ui/ShareDialog";
import { BoardDialog } from "@/ui/BoardDialog";
import { useAppNavigate } from "@/home/nav";
import { hasSheet, verticalOf } from "@/store/docSettings";
import { makeSetDocSettingsOp } from "@/tools/ops";
import { menuShows, VERTICAL_LIST } from "@/verticals";

// THE DOCUMENT MENU: the logo is the button. Inside: Home, new document,
// rename, theme, renderer. The document name and the panel buttons sit
// in the TopBar instead.
import { Logo } from "@/shared/components/atoms/Logo";
export { Logo };

// Renaming now lives in the name in the middle of the TopBar (shell/DocName.tsx);
// the re-export keeps working whoever imported it from here.
export { renameOpenDocument } from "@/ui/shell/DocName";

interface Entry {
  id: string;
  label: string;
  icon?: IconName;
  hint?: string;
  hintClass?: string;
  /** The choice in force, among its group's. */
  on?: boolean;
  lang?: string;
}

// The reflowable files go with the EPUB, the index and the endnotes with the contents.
const SHOWN_WITH: Record<string, string> = { "export-epub-reflow": "export-epub", "export-html-text": "export-epub", index: "contents", endnotes: "contents" };
const menuEntry = (id: string, show: (id: string) => boolean) => show(SHOWN_WITH[id] ?? id);
/** The name and the type of the document are saved in it, as what EDIT_ONLY lists is. */
const changesDocument = (id: string) => id === "rename" || id.startsWith("vertical:") || EDIT_ONLY.includes(id);

export function DocMenu({ onNewDocument }: { onNewDocument: () => void }) {
  const navigate = useAppNavigate();
  const { t, tn, tx } = useT();
  const writable = canWrite(useAccess((st) => st.role));
  const langChoice = useLanguage((s) => s.choice);
  const theme = useTheme((s) => s.choice);
  const setTheme = useTheme((s) => s.set);
  const renderer = useRenderer((s) => s.choice);
  const setRenderer = useRenderer((s) => s.setChoice);
  const chosenSnap = useViewPrefs((s) => s.pixelSnap);
  const pixelSnap = useScene((s) => snapStep(s.scene, chosenSnap));
  const [open, setOpen] = useState(false);
  const [diagramOpen, setDiagramOpen] = useState(false);
  const variablesOpen = useVariablesDialog((s) => s.open);
  const setVariablesOpen = useVariablesDialog((s) => s.setOpen);
  const fontsOpen = useFontsDialog((s) => s.open);
  const setFontsOpen = useFontsDialog((s) => s.setOpen);
  const stylesOpen = useStylesDialog((s) => s.open);
  const setStylesOpen = useStylesDialog((s) => s.setOpen);
  const pageSetupOpen = usePageSetupDialog((x) => x.open);
  const setPageSetupOpen = usePageSetupDialog((x) => x.setOpen);
  const versionsOpen = useVersionsDialog((s) => s.open);
  const setVersionsOpen = useVersionsDialog((s) => s.setOpen);
  const librariesOpen = useLibrariesDialog((s) => s.open);
  const setLibrariesOpen = useLibrariesDialog((s) => s.setOpen);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const shareOpen = useShareDialog((s) => s.open);
  const setShareOpen = useShareDialog((s) => s.setOpen);
  const [boardOpen, setBoardOpen] = useState(false);
  const findOpen = useFindDialog((x) => x.open);
  const setFindOpen = useFindDialog((x) => x.setOpen);
  const [swatchesOpen, setSwatchesOpen] = useState(false);
  const [objectStylesOpen, setObjectStylesOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const bookOpen = useBookMetadataDialog((x) => x.open);
  const setBookOpen = useBookMetadataDialog((x) => x.setOpen);
  const [longOpen, setLongOpen] = useState(false);
  const [objectToolsOpen, setObjectToolsOpen] = useState(false);
  const [inksOpen, setInksOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const asked = useMenuCommand((x) => x.id);
  const runEntryRef = useRef<(k: Key) => void>(() => {});
  useEffect(() => {
    if (!asked) return;
    useMenuCommand.getState().ask(null);
    runEntryRef.current(asked);
  }, [asked]);
  // What this kind of document needs: entries of other kinds of work are tucked away, not removed.
  const vertical = useScene((s) => verticalOf(s.scene));
  const sheet = useScene((s) => hasSheet(s.scene));
  const show = (id: string) => menuShows(vertical, id, sheet);
  // What an entry does, by its id: run by a click in the menu, and by the command palette through useMenuCommand.
  const runEntry = (k: Key) => {
          if (k === "home") navigate("/");
          else if (k === "new") onNewDocument();
          else if (k === "rename") useDocNameEditing.getState().setEditing(true);
          else if (k === "place-image") void placeImages();
          else if (k === "import-svg") void pickSvgFile();
          else if (k === "import-fig") {
            void pickFigFile().then(async (f) => {
              if (!f) return;
              const r = await importFigFile(f);
              // The banner the SVG import uses: what came across, or why nothing did, and what was left out.
              const left = r.warnings.length > 0 ? " " + t("Not carried over: {list}.", { list: limitList(currentT(), r.warnings) }) : "";
              useScene.setState({ notice: r.ok ? `${r.notice ?? r.message}${left}` : t("The .fig import failed: {message}", { message: r.notice ?? tx(r.message) }) });
            });
          }
          else if (k === "import-pdf" || k === "import-pdf-image") {
            void pickPdfFile().then(async (f) => {
              if (!f) return;
              useScene.setState({ notice: t("Importing {name}…", { name: f.name }) });
              const r = await importPdfFile(f, undefined, k === "import-pdf" ? "editable" : "image");
              useScene.setState({ notice: r.ok ? r.notice ?? r.message : t("The PDF import failed: {message}", { message: r.notice ?? tx(r.message) }) });
            });
          }
          else if (k === "import-idml" || k === "place-document") {
            void pickFile(k === "import-idml" ? ".idml" : ".docx,.rtf,.xlsx,.csv,.tsv").then(async (f) => {
              if (!f) return;
              useScene.setState({ notice: t("Reading {name}…", { name: f.name }) });
              const r = await runCommand({ name: k === "import-idml" ? "import_idml" : "place_document" }, f);
              const data = r.ok && r.text ? (JSON.parse(r.text) as { message?: string; notes?: string[]; pages?: number; pagesAdded?: number; rows?: number; columns?: number; imagesLeftOut?: number; tablesAsLines?: number; nodeId?: string }) : null;
              // A chapter placed from the cover, or from a page already written on, begins on a page of its own: shown.
              const { scene: now, currentPageId: shown, setCurrentPage } = useScene.getState();
              const on = data?.nodeId ? now?.nodes.get(data.nodeId)?.parentId : undefined;
              if (on && on !== shown && now?.pages.some((p) => p.id === on)) setCurrentPage(on);
              const ran = data?.pagesAdded ? ` ${data.rows ? tn("The table continues over {n} new pages.", data.pagesAdded) : tn("The text runs on over {n} new pages.", data.pagesAdded)}` : "";
              useScene.setState({ notice: r.ok ? (data?.notes ? [tn("Imported {n} pages with their shapes and text. Images, effects, styles and master pages are not carried over.", data.pages ?? 0), data.notes.length > 0 ? t("Not carried over: {list}.", { list: limitList(currentT(), data.notes) }) : ""].filter(Boolean).join(" ") : data?.message ? tx(data.message) + (data.imagesLeftOut ? ` ${tn("{n} images could not be read and were left out.", data.imagesLeftOut)}` : "") + (data.tablesAsLines ? ` ${tn("{n} tables came in as lines of text.", data.tablesAsLines)}` : "") + ran : data?.rows ? (/\.[ct]sv$/i.test(f.name) ? t("Placed as a table of {rows} × {columns} cells.", { rows: data.rows, columns: data.columns ?? 0 }) : t("The first sheet was placed as a table of {rows} × {columns} cells; formulas are placed as their values.", { rows: data.rows, columns: data.columns ?? 0 })) + ran : t("Done.")) : `${f.name}: ${tx(r.message ?? "")}` });
            });
          }
          else if (k === "export-html") void runDocumentExport("html");
          else if (k === "export-pptx") void runDocumentExport("pptx");
          else if (k === "export-idml") void runDocumentExport("idml");
          else if (k === "export-pdf") void runDocumentExport("pdf");
          else if (k === "export-pdf-bleed") setPrintOpen(true);
          else if (k === "page-setup") setPageSetupOpen(true);
          else if (k === "export-epub") void runDocumentExport("epub");
          else if (k === "export-epub-reflow") void runDocumentExport("epub-reflow");
          else if (k === "export-html-text") void runDocumentExport("html-text");
          else if (k === "diagram") setDiagramOpen(true);
          else if (k === "variables") setVariablesOpen(true);
          else if (k === "fonts") setFontsOpen(true);
          else if (k === "styles") setStylesOpen(true);
          else if (k === "find") setFindOpen(true);
          else if (k === "swatches") setSwatchesOpen(true);
          else if (k === "object-styles") setObjectStylesOpen(true);
          else if (k === "layers") setLayersOpen(true);
          else if (k === "links") setLinksOpen(true);
          else if (k === "data-merge") setMergeOpen(true);
          else if (k === "book-metadata") setBookOpen(true);
          else if (k === "long-document") setLongOpen(true);
          else if (k === "object-tools") setObjectToolsOpen(true);
          else if (k === "ink-manager") setInksOpen(true);
          else if (k === "table") setTableOpen(true);
          else if (k === "contents" || k === "index" || k === "endnotes") generateContents(k === "contents" ? "toc" : k === "index" ? "index" : "endnotes");
          else if (k === "versions") setVersionsOpen(true);
          else if (k === "libraries") setLibrariesOpen(true);
          else if (k === "plugins") setPluginsOpen(true);
          else if (k === "share") setShareOpen(true);
          else if (k === "board") setBoardOpen(true);
          else if (typeof k === "string" && k.startsWith("vertical:")) {
            const v = k.slice("vertical:".length) as (typeof VERTICAL_LIST)[number]["id"];
            const st = useScene.getState();
            const cur = st.scene?.settings ?? {};
            st.beginGesture();
            st.endGesture([makeSetDocSettingsOp({ ...cur, vertical: v === "product" ? undefined : v })]);
          }
          else if (k === "commands") useActionsPalette.getState().setOpen(true);
          else if (k === "pixel-snap") useViewPrefs.getState().cyclePixelSnap(pixelSnap);
          else if (k === "renderer") setRenderer(renderer === "gpu" ? "cpu" : "gpu");
          else if (k === "system" || k === "light" || k === "dark") setTheme(k);
          else if (typeof k === "string" && k.startsWith("lang:")) useLanguage.getState().set(k.slice("lang:".length) as LanguageChoice);
  };
  runEntryRef.current = runEntry;
  // THE MENU. What one does to the document is at the top; the rest is by what it is for. Flat, it was forty rows
  // and did not fit the window: "Export" was found by reading everything before it.
  const top: Entry[] = [
    // Commands and requests to the agent open with a shortcut: without a keyboard there was no way in.
    { id: "commands", icon: "search", label: t("Search, or describe what you want"), hint: modKey("K"), hintClass: "pointer-coarse:hidden" },
    { id: "home", icon: "page", label: t("Home") },
    { id: "new", icon: "plus", label: t("New document") },
    { id: "rename", icon: "pen", label: t("Rename document") },
    { id: "share", icon: "share", label: t("Share…") },
    { id: "versions", icon: "page", label: t("Versions…") },
    { id: "find", icon: "search", label: t("Find and change…") },
  ];
  const sections: { id: string; icon: IconName; label: string; entries: Entry[] }[] = [
    { id: "insert", icon: "plus", label: t("Insert"), entries: [
      { id: "place-image", icon: "image", label: t("Place image…") },
      { id: "table", icon: "grid", label: t("Insert table…") },
      { id: "diagram", icon: "components", label: t("Diagram (Mermaid, UML)…") },
      { id: "board", icon: "frame", label: t("Whiteboard (sticky, table, kanban)…") },
      { id: "contents", icon: "page", label: t("Table of contents"), hint: t("from heading styles") },
      { id: "index", icon: "page", label: t("Index"), hint: t("from [#term] marks") },
      { id: "endnotes", icon: "page", label: t("Endnotes"), hint: t("from [*note] marks") },
    ] },
    { id: "import", icon: "image", label: t("Import"), entries: [
      { id: "import-svg", icon: "image", label: t("Import SVG…") },
      { id: "import-fig", icon: "image", label: t("Import .fig file…"), hint: t("experimental") },
      { id: "import-pdf", icon: "page", label: t("Import PDF…"), hint: t("editable text and shapes") },
      { id: "import-pdf-image", icon: "image", label: t("Import PDF as pictures…") },
      { id: "place-document", icon: "page", label: t("Place Word, RTF or Excel…") },
      { id: "import-idml", icon: "page", label: t("Import InDesign IDML…"), hint: t("shapes and text") },
    ] },
    { id: "export", icon: "download", label: t("Export"), entries: [
      { id: "export-pdf", icon: "download", label: t("Export all pages as PDF") },
      { id: "export-pdf-bleed", icon: "download", label: t("Export PDF for print (with bleed)…") },
      { id: "export-epub", icon: "download", label: t("Export all pages as EPUB") },
      { id: "export-epub-reflow", icon: "download", label: t("Export text as EPUB (reflowable)") },
      { id: "export-html", icon: "download", label: t("Export all pages as HTML") },
      { id: "export-html-text", icon: "download", label: t("Export text as HTML (reflowable)") },
      { id: "export-pptx", icon: "download", label: t("Export as PowerPoint (.pptx)") },
      { id: "export-idml", icon: "download", label: t("Export as InDesign IDML") },
    ] },
    { id: "styles", icon: "text", label: t("Styles and colours"), entries: [
      { id: "styles", icon: "text", label: t("Styles (paragraph, character)…") },
      { id: "object-styles", icon: "rect", label: t("Object styles…") },
      { id: "fonts", icon: "text", label: t("Fonts…") },
      { id: "swatches", icon: "grid", label: t("Swatches and colour mode…") },
      { id: "ink-manager", icon: "grid", label: t("Ink manager (spot inks, overprint)…") },
      { id: "variables", icon: "components", label: t("Variables…") },
      { id: "libraries", icon: "components", label: t("Libraries…") },
    ] },
    { id: "tools", icon: "bolt", label: t("Tools"), entries: [
      { id: "page-setup", icon: "page", label: t("Page setup…") },
      { id: "layers", icon: "layers", label: t("Layers (shared by all pages)…") },
      { id: "links", icon: "link", label: t("Links (images)…") },
      { id: "object-tools", icon: "rect", label: t("Object tools (repeat, gap, QR, clip, snippets)…") },
      { id: "long-document", icon: "page", label: t("Long documents (conditions, table styles, notes)…") },
      { id: "book-metadata", icon: "page", label: t("Book metadata (ONIX)…") },
      { id: "data-merge", icon: "grid", label: t("Data merge (CSV)…") },
      { id: "plugins", icon: "code", label: t("Plugins…") },
    ] },
    { id: "type", icon: "page", label: t("Document type"), entries: VERTICAL_LIST.map((v) => ({ id: `vertical:${v.id}`, icon: v.icon, label: tx(v.name), on: vertical === v.id })) },
    { id: "preferences", icon: "sun", label: t("Preferences"), entries: [
      ...([["system", "System", "cpu"], ["light", "Light", "sun"], ["dark", "Dark", "moon"]] as const).map(([id, label, icon]): Entry => ({ id, icon, label: `${t("Theme")}: ${t(label)}`, on: theme === id })),
      { id: "pixel-snap", icon: "grid", label: pixelSnap > 0 ? t("Pixel snap {n} px", { n: pixelSnap }) : t("Pixel snap off"), hint: t("cycles 1 / 4 / 8 / off") },
      { id: "renderer", icon: "bolt", label: t("Renderer {name}", { name: renderer === "gpu" ? "GPU" : "CPU" }), hint: t("switch to {name}", { name: renderer === "gpu" ? "CPU" : "GPU" }) },
    ] },
    { id: "language", icon: "text", label: t("Language"), entries: [
      { id: "lang:system", icon: "cpu", label: t("System"), on: langChoice === "system" },
      ...LANGUAGES.map((l): Entry => ({ id: `lang:${l.code}`, label: l.name, lang: l.code, hint: l.draft ? t("machine draft") : undefined, on: langChoice === l.code })),
    ] },
  ];
  // The kind of document leaves out what it has no use for, and a link that cannot edit what changes the document; a
  // group left empty goes with its entries.
  const offered = (e: Entry) => menuEntry(e.id, show) && (writable || !changesDocument(e.id));
  const groups = sections.map((g) => ({ ...g, entries: g.entries.filter(offered) }));
  const row = (e: Entry) => offered(e) && (
    <MenuItem key={e.id} id={e.id} textValue={e.label} className={ITEM}>
      {e.icon && <Icon name={e.icon} size={14} />} <span lang={e.lang}>{e.label}</span>
      {e.hint && <span className={`ml-auto pl-3 text-[11px] text-fg-subtle ${e.hintClass ?? ""}`}>{e.hint}</span>}
      {e.on && <Icon name="check" size={14} className={`${e.hint ? "" : "ml-auto "}text-accent`} />}
    </MenuItem>
  );
  return (
    <>
    <MenuTrigger isOpen={open} onOpenChange={setOpen}>
      <RacButton aria-label={t("Document menu")} className="flex h-9 w-9 items-center justify-center rounded-lg outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)]">
        <Logo />
      </RacButton>
      <Popover placement="bottom start" offset={10} className={POPOVER}>
        <Menu className="outline-none" onAction={runEntry}>
          {top.map((e) => row(e))}
          <Separator className="my-1 h-px bg-line" />
          {groups.map((g) => g.entries.length > 0 && (
            <SubmenuTrigger key={g.id}>
              <MenuItem id={`group:${g.id}`} textValue={g.label} className={ITEM}>
                <Icon name={g.icon} size={14} /> {g.label}
                <Icon name="chevronRight" size={12} className="ml-auto text-fg-subtle" />
              </MenuItem>
              {/* Beside the menu; on a phone there is no beside, and half of every entry was off the screen: over it, under its row. */}
              <Popover offset={2} placement={window.innerWidth < 640 ? "bottom start" : undefined} className={POPOVER}>
                <Menu aria-label={g.label} className="outline-none" onAction={runEntry}>{g.entries.map((e) => row(e))}</Menu>
              </Popover>
            </SubmenuTrigger>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
    <DiagramDialog isOpen={diagramOpen} onOpenChange={setDiagramOpen} />
    <VariablesDialog isOpen={variablesOpen} onOpenChange={setVariablesOpen} />
    <FontsDialog isOpen={fontsOpen} onOpenChange={setFontsOpen} />
    <StylesDialog isOpen={stylesOpen} onOpenChange={setStylesOpen} />
    <PageSetupDialog isOpen={pageSetupOpen} onOpenChange={setPageSetupOpen} />
    <VersionsDialog isOpen={versionsOpen} onOpenChange={setVersionsOpen} />
    <LibrariesDialog isOpen={librariesOpen} onOpenChange={setLibrariesOpen} />
    <PluginsDialog isOpen={pluginsOpen} onOpenChange={setPluginsOpen} />
    <ShareDialog isOpen={shareOpen} onOpenChange={setShareOpen} />
    <BoardDialog isOpen={boardOpen} onOpenChange={setBoardOpen} />
    <FindReplaceDialog isOpen={findOpen} onOpenChange={setFindOpen} />
    <SwatchesDialog isOpen={swatchesOpen} onOpenChange={setSwatchesOpen} />
    <ObjectStylesDialog isOpen={objectStylesOpen} onOpenChange={setObjectStylesOpen} />
    <LayersDialog isOpen={layersOpen} onOpenChange={setLayersOpen} />
    <LinksDialog isOpen={linksOpen} onOpenChange={setLinksOpen} />
    <PrintPdfDialog isOpen={printOpen} onOpenChange={setPrintOpen} />
    <DataMergeDialog isOpen={mergeOpen} onOpenChange={setMergeOpen} />
    <BookMetadataDialog isOpen={bookOpen} onOpenChange={setBookOpen} />
    <LongDocumentDialog isOpen={longOpen} onOpenChange={setLongOpen} />
    <ObjectToolsDialog isOpen={objectToolsOpen} onOpenChange={setObjectToolsOpen} />
    <InkManagerDialog isOpen={inksOpen} onOpenChange={setInksOpen} />
    <ComponentWindow />
    <InsertTableDialog isOpen={tableOpen} onOpenChange={setTableOpen} />
    </>
  );
}

// Writes (or refreshes) the contents or the index of the document into its frame on the page on screen.
function generateContents(kind: "toc" | "index" | "endnotes"): void {
  const st = useScene.getState();
  const scene = st.scene;
  const pageId = st.currentPageId ?? scene?.pages[0]?.id;
  if (!scene || !pageId) return;
  const made = generateContentsOps(scene, kind, pageId);
  if (!made) {
    const i18n = currentT();
    useScene.setState({ notice: kind === "toc"
      ? i18n.t("No headings yet: give a paragraph style a heading level (Styles… → Heading level) and use it.")
      : kind === "endnotes" ? i18n.t("No endnotes yet: while writing, choose “Insert…”, then “Endnote”.")
      : i18n.t("No index terms yet: while writing, select a word, then “Insert…” and “Index entry”.") });
    return;
  }
  // Over a chapter's text neither of the two could be read.
  if (made.crowded) { useScene.setState({ notice: currentT().t("There is no room on this page: go to an empty one, or add it, and run the command there.") }); return; }
  st.beginGesture();
  st.endGesture(made.ops);
  st.setSelection(made.selection);
  const i18n = currentT();
  useScene.setState({ notice: kind === "toc" ? i18n.tn("Contents written: {n} lines.", made.lines) : kind === "endnotes" ? i18n.tn("Endnotes written: {n} lines.", made.lines) : i18n.tn("Index written: {n} lines.", made.lines) });
}

// What only someone who can edit has a use for: each of these changes the document, and through a view or comment
// link the server refuses the change. The menu of a viewer is what is left: go home, export, find, share, the
// view settings.
export const EDIT_ONLY: readonly string[] = [
  "place-image", "import-svg", "import-fig", "import-pdf", "import-pdf-image", "import-idml", "place-document", "page-setup", "diagram",
  "board", "variables", "fonts", "styles", "swatches", "object-styles", "layers", "ink-manager", "object-tools",
  "long-document", "book-metadata", "data-merge", "table", "contents", "index", "endnotes", "plugins",
  // Saving a version and branching from one both need the edit role, and so does importing from a library.
  "versions", "libraries",
];

const ITEM =
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none " +
  "data-[focused]:bg-surface-3 data-[hovered]:bg-surface-3 data-[open]:bg-surface-3";
const POPOVER = "z-50 min-w-[220px] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl glass p-1 text-[13px] text-fg";
