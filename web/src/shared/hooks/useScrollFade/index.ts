import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

/** The mask for a strip with more content `before` and/or `after` what shows; undefined when it all fits. */
export function fadeMask(before: boolean, after: boolean): string | undefined {
  if (!before && !after) return undefined;
  return `linear-gradient(to right, ${before ? "transparent, #000 28px" : "#000"}, ${after ? "#000 calc(100% - 28px), transparent" : "#000"})`;
}

/**
 * A strip that scrolls sideways when it does not fit says nothing about it: its last item is just cut at the
 * edge. This fades the side that has more, and stops once scrolled to that end. `deps` are what changes the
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
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [off, ...deps]);
  const mask = off ? undefined : fadeMask(more.before, more.after);
  return { ref, style: mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined };
}
