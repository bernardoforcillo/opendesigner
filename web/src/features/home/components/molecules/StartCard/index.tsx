import { Button as RacButton } from "react-aria-components";
import { useT } from "@/i18n";
import { Icon, type IconName } from "@/ui/ds/Icon";

// THE CARD OF AN EMPTY CANVAS, "Where do you want to start?": its frame and its choices, the same for the templates of a
// document (CanvasOnboarding) and for those of the Board (BoardStart).

export function StartCard({ copy, overTools = true, onClose, children }: {
  /** What a template gives, in the reader's language. */
  copy: string;
  /** The tools float over the bottom edge: on a short window the card leaves them their place. */
  overTools?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useT();
  return (
    // Next to a panel opened on a phone the canvas is a strip, and the card was one word a line: it comes back with the room.
    <div className={`absolute inset-0 flex items-center justify-center p-4 @max-[220px]:hidden ${overTools ? "[@media(max-height:640px)]:pb-[76px]" : ""}`}>
      <section
        aria-label={t("Where do you want to start?")}
        // Centred, and as tall as the canvas at most: past it, its title and its cross were off the screen.
        className="pointer-events-auto relative max-h-full w-full max-w-[460px] overflow-y-auto rounded-2xl glass p-5 text-fg"
      >
        <CloseButton onClose={onClose} label={t("Close and don't show again for this document")} />
        <h2 className="pr-6 text-[16px] font-semibold tracking-[-0.01em]">{t("Where do you want to start?")}</h2>
        <p className="mt-0.5 text-[13px] text-fg-muted">{copy}</p>
        {children}
      </section>
    </div>
  );
}

/** One of the things to start from. */
export function StartChoice({ icon, name, tagline, label, isDisabled, onPress }: {
  icon: IconName; name: string; tagline: string; label: string; isDisabled: boolean; onPress: () => void;
}) {
  return (
    <RacButton
      onPress={onPress}
      isDisabled={isDisabled}
      aria-label={label}
      className="flex items-start gap-2 rounded-lg border border-line bg-surface p-2.5 text-left outline-none hover:border-line-strong hover:bg-surface-2 focus-visible:shadow-[var(--ring)] disabled:opacity-50"
    >
      <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent"><Icon name={icon} size={13} /></span>
      <span className="min-w-0">
        <span className="block leading-snug text-[13px] font-semibold">{name}</span>
        <span className="block text-[11px] leading-snug text-fg-subtle">{tagline}</span>
      </span>
    </RacButton>
  );
}

/** What one does without a template: the card's main button. */
export function StartButton({ icon, isDisabled, onPress, children }: { icon: IconName; isDisabled: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <RacButton
      onPress={onPress}
      isDisabled={isDisabled}
      className="mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[13px] font-medium text-accent-fg outline-none hover:bg-accent-hover focus-visible:shadow-[var(--ring)] disabled:opacity-50"
    >
      <Icon name={icon} size={14} /> {children}
    </RacButton>
  );
}

export function CloseButton({ onClose, label }: { onClose: () => void; label: string }) {
  return (
    <RacButton
      aria-label={label}
      onPress={onClose}
      className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-fg-subtle outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"
    >
      <Icon name="x" size={12} />
    </RacButton>
  );
}
