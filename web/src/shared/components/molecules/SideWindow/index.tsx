import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/i18n";
import { stepAside } from "@/ui/shell/panels";

// One at a time, as they all stand in the same place: opening another closes the one there.
let closeOpen: (() => void) | null = null;

const GAP = 16;
/** How tall the title is, from the top: what the window is dragged by. */
const TITLE = 44;
const CONTROL = "button,a,input,select,textarea,label,[role=button]";

/** How much of its width a window can do without: on a small laptop one of 720 stood over the panel for want of 50 pixels. */
const LEAST = 0.8;

interface Place { top: number; right: number; maxWidth: number }
/** Where the page on screen ends on the right, below the bars, and the room there: null when the window would not fit on it. */
function placeOnCanvas(width: number): Place | null {
  const box = document.getElementById("overlay")?.getBoundingClientRect();
  if (!box || window.innerWidth < 640 || box.width - 2 * GAP < width * LEAST) return null;
  return { top: box.top + GAP, right: window.innerWidth - box.right + GAP, maxWidth: Math.min(width, box.width - 2 * GAP) };
}

/**
 * A window whose every change shows on the page at once. The page stays in use behind it: one can select, draw and
 * scroll with it open, as with a panel, so that it can act on what is selected next. It closes with its own button or
 * with Escape while the focus is in it, and moves by its title. On a phone it stands at the bottom, and the
 * panels make room for the page; its handle folds it to its title, to see what it changed, and unfolds it as it was.
 * A window that asks first, and applies after, is a modal instead.
 */
export function SideWindow({ label, width, className, panel, onClose, children }: {
  /** Already translated. */
  label: string;
  /** The most it takes, in pixels. */
  width: number;
  /** Its height and what scrolls in it. */
  className: string;
  panel?: RefObject<HTMLDivElement>;
  onClose: () => void;
  children: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const ref = panel ?? own;
  const [at, setAt] = useState<Place | null>(null);
  // Where it has been dragged to: from then on it stays there.
  const [moved, setMoved] = useState<{ left: number; top: number } | null>(null);
  // On a phone only: folded to its title.
  const [folded, setFolded] = useState(false);
  const { t } = useT();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const mine = () => close.current();
    closeOpen?.();
    closeOpen = mine;
    return () => { if (closeOpen === mine) closeOpen = null; };
  }, []);

  useEffect(() => stepAside(), []);

  useLayoutEffect(() => {
    const place = () => setAt((was) => {
      const now = placeOnCanvas(width);
      return was?.top === now?.top && was?.right === now?.right && was?.maxWidth === now?.maxWidth ? was : now;
    });
    place();
    window.addEventListener("resize", place);
    // A side panel that opens or closes moves the edge of the page.
    const canvas = document.getElementById("overlay");
    const ro = canvas && typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (canvas) ro?.observe(canvas);
    return () => { window.removeEventListener("resize", place); ro?.disconnect(); };
  }, [width]);

  // The focus comes in, and goes back where it was unless it has been taken elsewhere since.
  useEffect(() => {
    const el = ref.current;
    const before = document.activeElement;
    if (el && !el.contains(before)) el.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if ((now === document.body || el?.contains(now)) && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [ref]);

  function drag(e: React.PointerEvent<HTMLDivElement>) {
    const el = e.currentTarget, box = el.getBoundingClientRect();
    if (e.button !== 0 || window.innerWidth < 640 || e.clientY - box.top > TITLE || (e.target as Element).closest(CONTROL)) return;
    const dx = e.clientX - box.left, dy = e.clientY - box.top;
    // The title stays within reach, whatever the edge it is pushed to.
    const move = (m: PointerEvent) => setMoved({
      left: Math.max(-box.width / 2, Math.min(window.innerWidth - box.width / 2, m.clientX - dx)),
      top: Math.max(0, Math.min(window.innerHeight - TITLE, m.clientY - dy)),
    });
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  // Narrowed to a phone's width with the window moved, it goes back to the bottom.
  const spot = moved && window.innerWidth >= 640 ? { ...moved, right: "auto", bottom: "auto" } : at;
  return createPortal(
    <div
      ref={ref} role="dialog" aria-label={label} tabIndex={-1}
      style={{ maxWidth: at?.maxWidth ?? width, ...spot }}
      onPointerDown={drag}
      className={`fixed inset-x-4 bottom-4 z-40 sm:bottom-auto sm:left-auto sm:right-4 sm:top-16 sm:w-full rounded-xl glass-thick text-[13px] text-fg outline-none sm:[&_h2]:cursor-move sm:[&_h2]:select-none ${className} ${folded ? "max-sm:p-0!" : ""}`}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <button
        type="button" aria-expanded={!folded} aria-label={t(folded ? "Expand {name}" : "Collapse {name}", { name: label })}
        onClick={() => setFolded(!folded)}
        className={`flex flex-col items-center gap-1.5 rounded-t-xl pt-1.5 outline-none focus-visible:shadow-[var(--ring)] sm:hidden ${folded ? "h-11 w-full" : "absolute inset-x-0 top-0 z-10 h-6"}`}
      >
        <span aria-hidden="true" className="h-1 w-9 shrink-0 rounded-full bg-fg-subtle/50" />
        {folded && <span className="max-w-full truncate px-4 text-[13px] font-semibold leading-4">{label}</span>}
      </button>
      {/* Folded, it keeps what was written and chosen in it. */}
      <div className={folded ? "hidden sm:contents" : "contents"}>{children}</div>
    </div>,
    document.body,
  );
}
