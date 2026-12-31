import { useEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";

/**
 * Lets a field of the component library be typed in the way people write, and hands the library its own spelling when
 * the field is confirmed. On its own it drops, letter by letter, what is not in that spelling, and confirms the rest:
 * "100+20" became 10020 and "rgb(1, 2, 3)" the colour #BB1122.
 *
 * `allows` says whether a text may be in the field while it is typed; `read` gives the library's spelling of it, or
 * null to leave it to the library (which puts the old value back when it cannot read it either); `setText` writes in
 * the field. The listeners are native and on the way down (capture), as the library's own sit on the input.
 */
export function useFreeTyping(ref: RefObject<HTMLInputElement | null>, field: {
  allows: (typed: string) => boolean;
  read: (typed: string) => string | null;
  setText: (text: string) => void;
}): void {
  const live = useRef(field);
  live.current = field;
  useEffect(() => {
    const input = ref.current, box = input?.parentElement;
    if (!input || !box) return;
    const before = (e: Event) => {
      if (live.current.allows((e as InputEvent).data ?? input.value)) e.stopPropagation();
    };
    const typed = () => {
      if (live.current.allows(input.value)) flushSync(() => live.current.setText(input.value));
    };
    const settle = (e: Event) => {
      if (e.target !== input || (e.type === "keydown" && (e as KeyboardEvent).key !== "Enter")) return;
      const text = live.current.read(input.value);
      if (text !== null && text !== input.value) flushSync(() => live.current.setText(text));
    };
    const on = { beforeinput: before, input: typed, keydown: settle, focusout: settle };
    for (const [type, f] of Object.entries(on)) box.addEventListener(type, f, true);
    return () => { for (const [type, f] of Object.entries(on)) box.removeEventListener(type, f, true); };
  }, [ref]);
}
