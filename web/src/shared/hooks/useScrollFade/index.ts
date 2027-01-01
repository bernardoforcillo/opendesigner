import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

/** The mask for a strip with more content `before` and/or `after` what shows; undefined when it all fits. */
export function fadeMask(before: boolean, after: boolean): string | undefined {
  if (!before && !after) return undefined;
  return `linear-gradient(to right, ${before ? "transparent, #000 28px" : "#000"}, ${after ? "#000 calc(100% - 28px), transparent" : "#000"})`;
}

/** How far a turn of the wheel moves the strip: 0 when the gesture is not a plain vertical turn, or there is nowhere to go. */
export function wheelShift(el: Pick<HTMLElement, "scrollLeft" | "scrollWidth" | "clientWidth">, e: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey" | "shiftKey">): number {
  if (e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return 0;
  // Firefox counts in lines, 16px or so each; a page is what the strip shows.
  const by = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
  const to = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + by));
  return to - el.scrollLeft;
}

/** How far to move the strip for `item`, which has just been focused, to be whole and out of the faded edge. */
export function focusShift(strip: Pick<DOMRect, "left" | "right">, item: Pick<DOMRect, "left" | "right">): number {
  if (item.left < strip.left + 28) return item.left - strip.left - 28;
  if (item.right > strip.right - 28) return Math.min(item.right - strip.right + 28, item.left - strip.left - 28);
  return 0;
}

/**
 * A strip that scrolls sideways when it does not fit says nothing about it: its last item is just cut at the
 * edge. This fades the side that has more, and stops once scrolled to that end. A plain mouse wheel moves it too:
 * without this only a trackpad, or Shift with the wheel, reached what is off the edge. `deps` are what changes the
 * strip's content; `off` turns it off (a vertical rail, say). Spread `ref` and `style` on the scrolling element.
 */
export function useScrollFade<T extends HTMLElement>(deps: readonly unknown[], off = false): { ref: RefObject<T>; style: CSSProperties | undefined } {
  const ref = useRef<T>(null);
  const [more, setMore] = useState({ before: false, after: false });
  useEffect(() => {
    const el = ref.current;
    if (!el || off) return;
    const measure = () => {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
    };
    measure();
    const wheel = (e: WheelEvent) => {
      const by = wheelShift(el, e);
      if (by === 0) return;
      e.preventDefault();
      el.scrollLeft += by;
    };
    // The browser brings into view what Tab reaches only when all of it is out: a button half past the edge was focused there.
    const focus = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLElement) || !e.target.matches(":focus-visible")) return;
      el.scrollLeft += focusShift(el.getBoundingClientRect(), e.target.getBoundingClientRect());
    };
    el.addEventListener("focusin", focus);
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("wheel", wheel, { passive: false });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => { el.removeEventListener("focusin", focus); el.removeEventListener("scroll", measure); el.removeEventListener("wheel", wheel); ro?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [off, ...deps]);
  const mask = off ? undefined : fadeMask(more.before, more.after);
  return { ref, style: mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined };
}
