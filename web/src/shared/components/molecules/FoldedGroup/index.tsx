import { useState, type ReactNode } from "react";

/**
 * Fields few people need, folded away under their name. Open from the start when one of them has a value (`inUse`), and
 * then as the person leaves it: emptying the last field does not fold the group under their hands.
 */
export function FoldedGroup({ title, inUse, children }: { title: string; inUse: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(inUse);
  return (
    <details className="group border-t border-line pt-1" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md py-1 text-[12px] text-fg-muted outline-none hover:text-fg focus-visible:shadow-[var(--ring)] [&::-webkit-details-marker]:hidden">
        <span className="inline-block transition-transform group-open:rotate-90">›</span> {title}
      </summary>
      <div className="flex flex-col gap-2 pb-2">{children}</div>
    </details>
  );
}
