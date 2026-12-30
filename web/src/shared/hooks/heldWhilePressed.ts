import { useEffect, useRef, useState } from "react";

/**
 * `value`, except while a button or a finger is down: then it stays what it was, and catches up on release.
 * For what makes the layout move, so that a drag under way keeps the drawing under the pointer.
 */
export function useHeldWhilePressed<T>(value: T): T {
  const [pressed, setPressed] = useState(false);
  const shown = useRef(value);
  useEffect(() => {
    const down = () => setPressed(true);
    const up = () => setPressed(false);
    window.addEventListener("pointerdown", down, true);
    // Not in the capture phase: the tool ends its gesture first, and the layout moves after it. `blur`: a release
    // outside the window may never be told.
    for (const type of ["pointerup", "pointercancel", "blur"]) window.addEventListener(type, up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      for (const type of ["pointerup", "pointercancel", "blur"]) window.removeEventListener(type, up);
    };
  }, []);
  if (!pressed) shown.current = value;
  return shown.current;
}
