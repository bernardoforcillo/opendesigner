import { create } from "zustand";

/** The layer whose name the layers panel must open for editing, asked from outside the panel ("Rename" in the palette). */
export const useRenameLayer = create<{ id: string | null; ask: (id: string | null) => void }>((set) => ({
  id: null,
  ask: (id) => set({ id }),
}));
