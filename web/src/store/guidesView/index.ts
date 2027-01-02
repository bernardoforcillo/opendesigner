import { create } from "zustand";

// THE LINES THAT ARE NOT PRINTED -- margins, columns, baseline grid, bleed, ruler guides -- shown or not on the sheet.
// It belongs to the person, like the spread view: kept in the browser, never sent. Without it the only way to see a
// page as it will be printed was to set its margins and its grid to zero.
const KEY = "od.guidesView";
function load(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}

export const useGuidesView = create<{ on: boolean; setOn: (on: boolean) => void }>((set) => ({
  on: load(),
  setOn: (on) => {
    try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* no storage */ }
    set({ on });
  },
}));
