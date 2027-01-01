import { useEffect, useRef } from "react";
import { cls } from "@/ui/ds";

/**
 * The name of something in a dialog (a style, a variable, a layer), confirmed with Enter or on leaving. An empty one is
 * no name: the field takes back the one it had. It used to stay blank over a thing that kept its name.
 */
export function NameField({ label, name, className = cls.input, isNew = false, onRename }: {
  /** Accessible name, already translated. */
  label: string;
  name: string;
  className?: string;
  /** Just made, with a name nobody chose: the field opens with it selected, ready to be typed over. */
  isNew?: boolean;
  /** Told once, with a trimmed name that is not empty and not the same. */
  onRename: (name: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Once, when the field appears: not again for the input that a rename puts in its place.
  useEffect(() => {
    if (isNew) { input.current?.focus(); input.current?.select(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <input
      ref={input}
      // By name, so that a rename from elsewhere (an undo, another person) shows.
      key={name} aria-label={label} className={className} defaultValue={name} maxLength={80}
      onBlur={(e) => {
        const typed = e.target.value.trim();
        if (typed !== "" && typed !== name) onRename(typed);
        else e.target.value = name;
      }}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
    />
  );
}
