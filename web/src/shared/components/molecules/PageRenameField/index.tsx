import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { cls } from "@/ui/ds";

const RENAME_LABEL = "Page name";

// Inline rename field, twin of LayersPanel's (same reason it is a separate
// component: the session has its own state -- the typed text
// and whether it is already closed -- which must be born and die with the field).
export function PageRenameField({
  initial,
  placeholder,
  onCommit,
  onCancel,
}: {
  initial: string;
  placeholder: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const { tx } = useT();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement | null>(null);
  // Closes ONCE only: Enter/Escape close, and the blur that comes right
  // after (the field is about to unmount) must not commit a second time.
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  function settle(commit: boolean) {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(value);
    else onCancel();
  }

  return (
    <input
      ref={ref}
      aria-label={tx(RENAME_LABEL)}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => settle(true)}
      onKeyDown={(e) => {
        // NO key leaves here: global shortcuts (undo/redo on window,
        // Escape/Delete on toolManager) must not act while a name is typed.
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          settle(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          settle(false);
        }
      }}
      // flex-1: takes the space of the page button it replaces, so the
      // bar does not "jump" when rename opens.
      className={`${cls.input} flex-1 select-text border-accent bg-surface focus-visible:shadow-none!`}
    />
  );
}
