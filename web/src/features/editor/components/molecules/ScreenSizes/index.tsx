import { addScreen, SCREEN_SIZES } from "@/tools/addScreen";
import { useT } from "@/i18n";
import { cls } from "@/ui/ds";

/** What the panel shows with the Frame tool in hand: the sizes people ask for, which nobody knows by heart. */
export function ScreenSizes({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  return (
    <section aria-label={t("Ready-made sizes")} className="flex h-full flex-col overflow-y-auto bg-surface pb-3 text-[13px] text-fg">
      <header className="flex h-12 shrink-0 items-center border-b border-line px-3">
        <h2 className={cls.sectionTitle}>{t("Ready-made sizes")}</h2>
      </header>
      <ul className="flex flex-col p-1.5">
        {SCREEN_SIZES.map((s) => (
          <li key={s.name}>
            <button type="button" onClick={() => { onDone(); addScreen(s); }}
              className="flex min-h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)]">
              <span>{t(s.name)}</span>
              <span className="shrink-0 text-[12px] tabular-nums text-fg-subtle">{s.width} × {s.height}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="px-3.5 text-[12px] leading-snug text-fg-subtle">{t("Or drag on the canvas for a size of your own.")}</p>
    </section>
  );
}
