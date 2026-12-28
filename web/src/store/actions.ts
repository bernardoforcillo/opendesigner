import { create } from "zustand";

// THE ACTIONS PALETTE (Ctrl/Cmd+K): a search box over the things the editor can do -- tools, zoom,
// modes, panels, history -- so any of them is a few keystrokes away. This is its state and its ranking;
// the list of actions is built where the editor's pieces are (ui/shell/paletteActions.ts).
export interface PaletteAction {
  id: string;
  label: string;
  /** What it belongs to ("Tools", "View", ...): shown beside the label and searched too. */
  group: string;
  /** Its shortcut, for display. */
  keys?: string;
  /**
   * The English label and group, when `label` and `group` are in another language: searched too, so the
   * English name of a command still finds it (docs/localization.md).
   */
  alt?: { label: string; group: string };
  /** Other words people type for it ("isbn" for the book metadata), in the user's language and in English: searched last, never shown. */
  also?: string;
  run: () => void;
}

export const useActionsPalette = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

const MAX_RESULTS = 60;

function tierOf(labelText: string, group: string, q: string): number {
  const label = labelText.toLowerCase();
  return label.startsWith(q) ? 0 : label.includes(` ${q}`) ? 1 : label.includes(q) ? 2 : group.toLowerCase().includes(q) ? 3 : -1;
}

/**
 * The actions that match `query`, best first: a label that starts with it, then one with a word that does,
 * then one that contains it, then one whose group does; shorter labels first within a tier. An empty query
 * lists everything in the order given. At most 60. The label and group on screen (the user's language) are
 * tried first; an action that carries its English text in `alt` is found by that too, in the same tiers.
 * Last of all, an action whose `also` has a term, or a word of one, that starts with the query.
 */
export function rankActions(actions: readonly PaletteAction[], query: string, limit = MAX_RESULTS): PaletteAction[] {
  const q = query.trim().toLowerCase();
  if (q === "") return actions.slice(0, limit);
  const scored: { a: PaletteAction; tier: number; i: number }[] = [];
  actions.forEach((a, i) => {
    const shown = tierOf(a.label, a.group, q);
    const named = shown >= 0 || !a.alt ? shown : tierOf(a.alt.label, a.alt.group, q);
    // Below every match by name: a search word says what the command is about, not what it is called.
    const tier = named >= 0 ? named : a.also && a.also.toLowerCase().split(/,\s*/).some((w) => w.startsWith(q) || w.includes(` ${q}`)) ? 4 : -1;
    if (tier >= 0) scored.push({ a, tier, i });
  });
  scored.sort((x, y) => x.tier - y.tier || x.a.label.length - y.a.label.length || x.i - y.i);
  return scored.slice(0, limit).map((s) => s.a);
}
