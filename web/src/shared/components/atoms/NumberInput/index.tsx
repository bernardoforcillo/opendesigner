import { useState } from "react";
import { calc } from "@/shared/calc";
import { leaveOnEnterOrEscape } from "@/shared/hooks/leaveField";

/**
 * A bare number box, for a dialog or a row of tools (the panel's own field, with its label inside, is NumberField).
 * What is typed stays as typed until the box is left. Written back at each key, an emptied box filled itself with its
 * fallback, and the number typed next went after it: 800 over a width of 393 gave 393800.
 */
export function NumberInput({ label, id, value, min, max = Infinity, onChange, onLeave = false, disabled, className }: {
  /** Accessible name, already translated. Leave it out where a `<label htmlFor>` names the box. */
  label?: string;
  id?: string;
  value: number;
  min: number;
  max?: number;
  onChange: (value: number) => void;
  /** Tell the value once, on the way out, and not at each key: for a box that writes in the document. */
  onLeave?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const tell = (typed: string | null) => {
    const n = typed === null ? null : calc(typed);
    if (n === null) return;
    const v = Math.min(max, Math.max(min, n));
    if (v !== value) onChange(v);
  };
  return (
    <input
      id={id} aria-label={label} type="text" inputMode="decimal" autoComplete="off" disabled={disabled} className={className}
      value={draft ?? String(value)}
      onChange={(e) => { setDraft(e.target.value); if (!onLeave) tell(e.target.value); }}
      onBlur={() => { if (onLeave) tell(draft); setDraft(null); }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setDraft(null);
        leaveOnEnterOrEscape(e);
      }}
    />
  );
}
