import type { IconName } from "@/ui/ds/Icon";
import type { EditorMode } from "@/store/flowUi";
import type { Vertical } from "@/store/types";

// THE VERTICALS. A document is for one kind of work, and the editor shows what that work needs:
//
//   publishing  books, magazines, reports  -- pages and masters, text frames, styles, PDF / EPUB
//   design      illustration, UI, boards   -- vector, components, variables, boards
//   product     design + development       -- flows, prototype, handoff, generated code
//
// A vertical shapes the INTERFACE (which modes, tools and menu entries are offered, the templates on
// the Home, the defaults of a new page); it never limits what a document can hold. A document of any
// vertical opens in every vertical's editor, and changing it (document menu) loses nothing. It is stored
// in the document (settings.vertical), so everyone who opens it sees the same editor. "product" is the
// default: documents made before verticals existed behave as they always did.

export interface VerticalDef {
  id: Vertical;
  name: string;
  /** What it is for, in a few words, under its name on the Home. */
  tagline: string;
  icon: IconName;
  /** The modes offered, in order; the first is the one a document opens in. */
  modes: readonly EditorMode[];
  /** Labels that replace the mode's usual name in this vertical. */
  modeLabels: Partial<Record<EditorMode, string>>;
  /** Document-menu entries that are not offered here (their ids, see ui/shell/DocMenu.tsx). */
  hiddenMenu: readonly string[];
  /** Properties-panel sections not offered here (see panelShows). A section whose setting is already in use on
   *  the selection is shown all the same: hiding is for controls nobody asked for, never for a value in force. */
  hiddenPanel: readonly string[];
  /** What a "New document" of this vertical starts as. */
  blank: { docName: string };
  /** The Home's headline. */
  headline: string;
}

// Page-layout controls (text wrap, object styles, threaded frames and columns, the CMYK read-out of a colour): the daily tools of a book, noise
// on a screen design.
const PAGE_LAYOUT_PANEL = ["text-wrap", "object-style", "text-thread", "cmyk", "anchor"] as const;

// Document-menu entries of the book trade (EPUB, bleed, page setup, InDesign and Word exchange, inks, object
// styles, linked pictures, long-document and book records, data merge): not offered on a screen design.
const SCREEN_HIDDEN_MENU = [
  "export-epub", "export-pdf-bleed", "page-setup", "contents", "index", "endnotes",
  "import-idml", "place-document", "export-idml", "object-styles", "links", "ink-manager", "long-document", "book-metadata", "data-merge",
] as const;

export const VERTICAL_DEFS: Readonly<Record<Vertical, VerticalDef>> = {
  publishing: {
    id: "publishing",
    name: "Publishing",
    tagline: "Books, magazines and reports, out to PDF and EPUB.",
    icon: "page",
    modes: ["design"],
    modeLabels: { design: "Layout" },
    hiddenMenu: ["board", "import-fig", "plugins", "variables"],
    // A page is laid out by hand, on its margins and grid: rows and columns that arrange themselves are for screens.
    hiddenPanel: ["auto-layout"],
    blank: { docName: "Untitled publication" },
    headline: "What do you want to publish?",
  },
  design: {
    id: "design",
    name: "Design",
    tagline: "Posters, illustrations, interfaces and boards.",
    icon: "pen",
    modes: ["design", "board"],
    modeLabels: {},
    hiddenMenu: SCREEN_HIDDEN_MENU,
    hiddenPanel: PAGE_LAYOUT_PANEL,
    blank: { docName: "Untitled design" },
    headline: "What do you want to design today?",
  },
  product: {
    id: "product",
    name: "Design × Development",
    tagline: "App screens, a prototype to try and the code to build them.",
    icon: "code",
    modes: ["design", "flows", "dev", "board"],
    modeLabels: {},
    hiddenMenu: SCREEN_HIDDEN_MENU,
    hiddenPanel: PAGE_LAYOUT_PANEL,
    blank: { docName: "Untitled" },
    headline: "What do you want to design today?",
  },
};

export const VERTICAL_LIST: readonly VerticalDef[] = [VERTICAL_DEFS.publishing, VERTICAL_DEFS.design, VERTICAL_DEFS.product];

export function verticalDef(v: Vertical | undefined): VerticalDef {
  return VERTICAL_DEFS[v ?? "product"];
}

/** The mode a document of this vertical should be in: `mode` when offered, else the vertical's first. */
export function modeFor(v: Vertical, mode: EditorMode): EditorMode {
  const def = verticalDef(v);
  return def.modes.includes(mode) ? mode : def.modes[0];
}

/** Is the properties-panel section `id` offered in this vertical? The caller still shows it when in use. */
export function panelShows(v: Vertical, id: string): boolean {
  return !verticalDef(v).hiddenPanel.includes(id);
}

// What a sheet of paper needs whatever the document is: a poster is a design, and goes to a printer with its bleed.
const SHEET_MENU: readonly string[] = ["page-setup", "export-pdf-bleed"];

/** Is the document-menu entry `id` offered in this vertical? `sheet`: the document has a page with a size. */
export function menuShows(v: Vertical, id: string, sheet = false): boolean {
  return !verticalDef(v).hiddenMenu.includes(id) || (sheet && SHEET_MENU.includes(id));
}
