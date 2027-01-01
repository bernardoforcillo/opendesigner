import { useFlowUi } from "@/store/flowUi";
import { create } from "zustand";

// The side panels can be closed to give the whole canvas to the drawing. The
// state survives a reload (localStorage; without it, they stay open). Keys:
// `[` left, `]` right (never inside a text field).
const KEY = "od.panels";

function read(): { left: boolean; right: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v.left === "boolean" && typeof v.right === "boolean") return v;
  } catch { /* no storage */ }
  return defaultPanels(typeof window === "undefined" ? Infinity : window.innerWidth);
}

/** Below this width the two panels (288 + 256 px) leave the canvas less room than they take. */
export const NARROW_PX = 1100;
/** Below this one even a single panel does. */
export const TIGHT_PX = 760;

/**
 * The panels someone who has never chosen gets, by window width: both on a wide window, only the properties on
 * a narrow one (the layers are the first to go: the canvas shows the same objects), none on a tight one. It is
 * only a starting point -- the first toggle is remembered and wins from then on.
 */
export function defaultPanels(width: number): { left: boolean; right: boolean } {
  return { left: width >= NARROW_PX, right: width >= TIGHT_PX };
}

function save(s: { left: boolean; right: boolean }) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* no storage */ }
}

/** The tabs of the left rail. ("pages" is where a publication starts: it has no rail, its dock is on the right.) */
export type LeftTab = "layers" | "pages" | "components" | "comments";

/** Brings a tab of the left rail to the front, opening the panel if it is closed. */
export function showLeftTab(tab: LeftTab): void {
  usePanels.getState().setLeftTab(tab);
  if (!usePanels.getState().left) usePanels.getState().toggle("left");
}

/** Shows the document's components, leaving a mode whose left panel is another one (Flows, Develop). */
export function showComponents(): void {
  const { mode, setMode } = useFlowUi.getState();
  if (mode === "flows" || mode === "dev") setMode("design");
  showLeftTab("components");
}

export const usePanels = create<{
  left: boolean; right: boolean; toggle: (side: "left" | "right") => void;
  leftTab: LeftTab; setLeftTab: (tab: LeftTab) => void;
}>((set, get) => ({
  ...read(),
  leftTab: "layers",
  setLeftTab: (leftTab) => set({ leftTab }),
  toggle: (side) => {
    const next = { left: get().left, right: get().right, [side]: !get()[side] };
    // On a tight window the two panels together are wider than the window itself (a phone laid the whole editor
    // out 546 px wide in 390), so opening one closes the other.
    if (next[side] && typeof window !== "undefined" && window.innerWidth < TIGHT_PX) next[side === "left" ? "right" : "left"] = false;
    save(next);
    set(next);
    // The canvas changes width: the renderer redraws on invalidation and App
    // already requests it on window resize -- the same path works here.
    if (typeof window !== "undefined") requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  },
}));

let asked = 0;
let before: { left: boolean; right: boolean } | null = null;

/**
 * On a tight window, closes the panels while something else needs the page in view, and returns how to give them back:
 * a window for the page's styles was of little use over panels that hid the page. What is remembered for the next time
 * does not change. Whoever opens a panel in the meantime keeps it as it is.
 */
export function stepAside(): () => void {
  const { left, right } = usePanels.getState();
  asked++;
  if (typeof window !== "undefined" && window.innerWidth < TIGHT_PX && (left || right)) {
    before ??= { left, right };
    usePanels.setState({ left: false, right: false });
  }
  return () => {
    // One window that takes the place of another: the panels wait for the last one.
    if (--asked > 0 || !before) return;
    const was = before, now = usePanels.getState();
    before = null;
    if (!now.left && !now.right) usePanels.setState(was);
  };
}
