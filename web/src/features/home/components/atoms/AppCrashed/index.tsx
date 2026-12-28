import { Button, Icon } from "@/ui/ds";
import { useT } from "@/i18n";

// A SCREEN THAT THREW WHILE DRAWING. Without this the router shows its own fallback: an English sentence and a
// stack trace. What the person needs to know is that their work is not lost -- every change is sent to the
// server as it is made -- and how to get going again. Reloading is a real reload, not a re-render: whatever
// state made the screen throw is gone with it.
//
// `error` is shown small, for whoever reports the problem; it is the program's own text, not translated.

export function AppCrashed({ error, reload = () => window.location.reload() }: { error?: unknown; reload?: () => void }) {
  const { t } = useT();
  const detail = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return (
    <div className="flex h-screen items-center justify-center bg-canvas p-6 text-fg">
      <div role="alert" className="flex w-full max-w-[380px] flex-col items-center gap-2 rounded-xl bg-surface px-6 py-8 text-center shadow-[var(--shadow-bar)]">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-warn-soft text-warn">
          <Icon name="warning" size={20} />
        </span>
        <h1 className="text-[15px] font-semibold">{t("This screen stopped working")}</h1>
        <p className="text-[13px] leading-relaxed text-fg-muted">{t("Your changes were saved as you made them. Reload to carry on from where you were.")}</p>
        <div className="mt-2 flex gap-2">
          <Button variant="primary" className="h-8" onPress={reload}>Reload</Button>
          <Button className="h-8" onPress={() => window.location.assign("/")}>Back to Home</Button>
        </div>
        {detail && <p className="mt-2 max-h-16 w-full overflow-hidden break-words font-mono text-[11px] text-fg-subtle">{detail}</p>}
      </div>
    </div>
  );
}
