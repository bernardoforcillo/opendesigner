import { fold } from "@/store/fold";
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
  /**
   * What it is known by, separated by commas: the title of the window it opens, or "pdf" for the export everybody means by it.
   * Typed whole, each puts it first. Never shown.
   */
  known?: string;
  run: () => void;
}

export const useActionsPalette = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

const MAX_RESULTS = 60;

const RECENT_KEY = "od.palette.recent";
const MAX_RECENT = 5;
/** The commands run from the palette, the latest first. A convenience of this browser: nothing is lost without it. */
export function recentActions(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch { return []; }
}
export function rememberAction(id: string): void {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentActions().filter((x) => x !== id)].slice(0, MAX_RECENT))); } catch { /* no storage */ }
}

// What people come for and no button on the canvas offers.
const STARTERS = ["menu:place-image", "menu:table", "doc:find", "export:pdf", "export:epub", "doc:share", "doc:versions"];

/**
 * What the palette shows before anything is typed: the commands just used (under the group `recent`), then the ones people
 * come for, then the rest. The tools are last: they are in the bar below, and filled the whole list.
 */
export function restingActions(actions: readonly PaletteAction[], used: readonly string[], recent: string): PaletteAction[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const pick = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const first = [...pick(used).map((a) => ({ ...a, group: recent })), ...pick(STARTERS.filter((id) => !used.includes(id)))];
  const rest = actions.filter((a) => !first.some((f) => f.id === a.id));
  const isTool = (a: PaletteAction) => a.id.startsWith("tool:");
  return [...first, ...rest.filter((a) => !isTool(a)), ...rest.filter(isTool)];
}

function tierOf(labelText: string, group: string, q: string): number {
  const label = fold(labelText);
  return label.startsWith(q) ? 0 : label.includes(` ${q}`) ? 1 : label.includes(q) ? 2 : fold(group).includes(q) ? 3 : -1;
}

/**
 * The words of a question in Japanese or Chinese, which are written without spaces: cut where the script changes
 * ("PNG書き出し"), at the particle that joins ("コードをダウンロード", "查找和替换"), and four signs in two and two ("段落样式").
 */
export function piecesOf(q: string): string[] {
  return q.split(/[\s・、をと和与]+/u)
    .flatMap((w) => w.match(/[\u30a0-\u30ff]+|(?:[\u4e00-\u9fff]+[\u3040-\u309f]*)+|[\u3040-\u309f]+|[^\u3040-\u30ff\u4e00-\u9fff]+/gu) ?? [])
    .flatMap((w) => (/^[\u4e00-\u9fff]{4}$/u.test(w) ? [w.slice(0, 2), w.slice(2)] : [w]));
}

/** True when each word of the query begins some word of the given texts; a single word counts only if it is long, for its last letter. */
function everyWordBegins(q: string, texts: readonly (string | undefined)[]): boolean {
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(q)) {
    const all = fold(texts.filter(Boolean).join(" "));
    const parts = piecesOf(q);
    // The last sign may differ, as the last letter below: "書き出し" finds "書き出す".
    return parts.length > 1 && parts.every((w) => all.includes(w) || (w.length >= 3 && all.includes(w.slice(0, -1))));
  }
  const asked = q.split(/\s+/).filter(Boolean);
  if (asked.length === 0 || (asked.length === 1 && q.length < 6)) return false;
  // A hyphen stays in its word: with "post-it" cut in two, "do it" found the whiteboard ("Document", "it").
  const words = fold(texts.filter(Boolean).join(" ")).split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  // The last letter of a longer word may differ: "oggetto" finds "oggetti", "tools" finds "tool".
  return asked.every((w) => words.some((x) => x.startsWith(w) || (w.length >= 5 && x.startsWith(w.slice(0, -1)))));
}

/**
 * The actions that match `query`, best first: a label that starts with it, then one with a word that does,
 * then one that contains it, then one whose group does; within a tier a label with the whole word, then the shorter. An empty query
 * lists everything in the order given, the document's commands at the end included; a search gives at most 60. The label and group on screen (the user's language) are
 * tried first; an action that carries its English text in `alt` is found by that too, in the same tiers.
 * Before all of them comes the action known by the query (`known`).
 * Then an action whose `also` has a term, or a word of one, that starts with the query (a term typed whole
 * comes before a label that has the query only inside a word); last, one where
 * every word of a several-word query begins a word of any of those texts.
 *
 * `filler`: the words that say "do" and not what ("add", "create", "the"), separated by commas. Only when nothing was
 * found are they left out and the rest tried: "create a table" is "Insert table…". `joining`: those that only tie two
 * others ("of", "for"), left out before the others are: "styles of objects" is "Object styles…".
 */
export function rankActions(actions: readonly PaletteAction[], query: string, limit?: number, filler = "", joining = ""): PaletteAction[] {
  const first = ranked(actions, query, limit);
  if (first.length > 0 || filler === "") return first;
  const ties = new Set(fold(joining).split(/,\s*/));
  const typed = fold(query.trim()).split(/[\s'’]+/).filter(Boolean);
  const tied = typed.filter((w) => !ties.has(w));
  // Of several words: one that is left alone says too little ("for print").
  const found = tied.length > 1 && tied.length < typed.length ? ranked(actions, tied.join(" "), limit) : first;
  if (found.length > 0) return found;
  const drop = new Set(fold(filler).split(/,\s*/));
  const rest = tied.filter((w) => !drop.has(w));
  if (rest.length === tied.length) {
    // Japanese and Chinese write no spaces: the verb is the beginning or the end of the word itself ("画像を挿入").
    const words = [...drop].filter((w) => /^[\u3040-\u30ff\u4e00-\u9fff]+$/u.test(w)).sort((x, y) => y.length - x.length);
    let left = typed.join(" ");
    for (let cut: string | undefined = ""; cut !== undefined;) {
      cut = words.find((w) => left.length > w.length && (left.startsWith(w) || left.endsWith(w)));
      if (cut !== undefined) left = left.startsWith(cut) ? left.slice(cut.length) : left.slice(0, -cut.length);
    }
    if (left === typed.join(" ")) return found;
    rest.splice(0, rest.length, left);
  }
  if (rest.length === 0) return found;
  // Not Home: "create a home" is a screen somebody wants made, and one Enter would have left the document.
  return ranked(actions, rest.join(" "), limit).filter((a) => a.id !== "doc:home");
}

function ranked(actions: readonly PaletteAction[], query: string, limit?: number): PaletteAction[] {
  const q = fold(query.trim());
  if (q === "") return actions.slice(0, limit ?? actions.length);
  const whole = (a: PaletteAction) => ([a.label, a.alt?.label].some((l) => l !== undefined && ` ${fold(l).split(/[^\p{L}\p{N}]+/u).join(" ")} `.includes(` ${q} `)) ? 0 : 1);
  const scored: { a: PaletteAction; tier: number; i: number }[] = [];
  actions.forEach((a, i) => {
    const shown = tierOf(a.label, a.group, q);
    const english = shown >= 0 || !a.alt ? -1 : tierOf(a.alt.label, a.alt.group, q);
    // The beginning of an English word says little to who writes another language: in Portuguese "cor" is the colour,
    // not "Corner radius". In their own, the word itself, in the name or in
    // what the command is also called, comes before a longer one: "masque" is the mask, not "Masquer".
    const named = shown === 0 && whole(a) === 1 ? 1.55 : shown >= 0 ? shown : english >= 0 && whole(a) === 1 ? Math.max(english, 1.6) : english;
    // Below the matches by name: a search word says what the command is about, not what it is called. Typed
    // whole, though, it beats a name that only has those letters inside a word: in Italian "linea" is the
    // pen that draws lines, not "Allinea in alto".
    const terms = [a.also, a.known].flatMap((w) => (w ? fold(w).split(/,\s*/) : []));
    const inName = named < 0 || named > 1.5;
    const byWord = inName && terms.includes(q) ? 1.5 : named >= 0 ? named : terms.some((w) => w.startsWith(q) || w.includes(` ${q}`)) ? 4 : -1;
    // Last: several words typed loosely ("object tools" for "Tools for objects", "pdf print"). Each must begin a
    // word of the command's texts, in any order -- people remember the words, not the phrase.
    // Nor is a name that only has a longer word there: "picture" is the command that places one, not "Import PDF as pictures".
    const longer = byWord === 1 && whole(a) === 1;
    const tier = a.known && fold(a.known).split(/,\s*/).includes(q) ? -0.5 : longer ? 1.6 : byWord >= 0 ? byWord : everyWordBegins(q, [a.label, a.group, a.alt?.label, a.alt?.group, a.also, a.known]) ? 5 : -1;
    if (tier !== -1) scored.push({ a, tier, i });
  });
  // Within a tier the word itself comes before a longer one: "component" is "Create component", not "Show Components".
  scored.sort((x, y) => x.tier - y.tier || whole(x.a) - whole(y.a) || x.a.label.length - y.a.label.length || x.i - y.i);
  return scored.slice(0, limit ?? MAX_RESULTS).map((s) => s.a);
}
