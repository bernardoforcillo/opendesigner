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
export const useFontsDialog = dialog();
export const useStylesDialog = dialog();
// Find, the page's size and a book's metadata: asked for by name ("find", "page size", "isbn") more often than
// looked for in a menu.
export const useFindDialog = dialog();
export const usePageSetupDialog = dialog();
export const useBookMetadataDialog = dialog();
