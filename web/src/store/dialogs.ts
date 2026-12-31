import { create } from "zustand";

// Dialogs that more than one part of the editor can open. The Variables dialog is opened from the
// document menu and from the Figma-style workspace's left rail.
export const useVariablesDialog = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** The Share dialog (links with a role): opened from the document menu and from the right panel's Share button. */
export const useShareDialog = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

// Dialogs the command palette opens as well as the document menu: keeping their open state here (not in the
// menu) is what lets a search for "versions" or "fonts" reach them.
const dialog = () => create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
export const useVersionsDialog = dialog();
export const useLibrariesDialog = dialog();
export const useFontsDialog = dialog();
/** The Styles dialog; `edit` opens it on the style a text already has. */
export const useStylesDialog = create<{ open: boolean; styleId: string | null; setOpen: (open: boolean) => void; edit: (styleId: string) => void }>((set) => ({
  open: false,
  styleId: null,
  setOpen: (open) => set({ open, styleId: null }),
  edit: (styleId) => set({ open: true, styleId }),
}));
// Find, the page's size and a book's metadata: asked for by name ("find", "page size", "isbn") more often than
// looked for in a menu.
export const useFindDialog = dialog();
export const usePageSetupDialog = dialog();
export const useBookMetadataDialog = dialog();

// A DOCUMENT-MENU ENTRY ASKED FOR FROM ELSEWHERE (the command palette). The menu owns what each entry does --
// which dialog, which generator -- so the palette does not repeat it: it names the entry, and the menu, which is
// always mounted in the editor, runs it exactly as a click would.
export const useMenuCommand = create<{ id: string | null; ask: (id: string | null) => void }>((set) => ({
  id: null,
  ask: (id) => set({ id }),
}));
