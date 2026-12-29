import { create } from "zustand";

/**
 * "Put the cursor in the field of this text": asked by a double click on a word of a component instance, answered
 * by the field that changes that word in the properties panel (its Override section). A request nobody answers --
 * the panel is showing something else -- expires, so that it does not grab the keyboard later on.
 */
export const useOverrideFocus = create<{ masterNodeId: string | null; request: (id: string) => void; clear: () => void }>((set, get) => ({
  masterNodeId: null,
  request: (id) => {
    set({ masterNodeId: id });
    setTimeout(() => { if (get().masterNodeId === id) set({ masterNodeId: null }); }, 500);
  },
  clear: () => set({ masterNodeId: null }),
}));
