import { STICKY_COLORS } from "@/board/board";
import { noteCss, pickedNoteColor, type NoteColorName } from "@/board/noteColor";
import { useT } from "@/i18n";

/** The six colours of a sticky note, one click each; the one picked is also the next note's. */
export function NoteSwatches({ value, onPick }: { value: NoteColorName | null; onPick: (name: NoteColorName) => void }) {
  const { t, tx } = useT();
  return (
    <span className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("Sticky color")}>
      {STICKY_COLORS.map((c) => (
        <button
          key={c} type="button" title={tx(c)} aria-label={t("Sticky color {color}", { color: tx(c) })} aria-pressed={value === c} onClick={() => { pickedNoteColor(c); onPick(c); }}
          className={`size-6 rounded-full border outline-none focus-visible:shadow-[var(--ring)] ${value === c ? "border-fg ring-2 ring-accent" : "border-line"}`}
          style={{ background: noteCss(c) }}
        />
      ))}
    </span>
  );
}
