import { Button, Icon } from "@/ui/ds";
import { useAppNavigate } from "@/home/nav";
import { useT } from "@/i18n";

// AN ADDRESS THAT IS NOT PART OF THE APP (a mistyped link, an old bookmark). The router's own fallback is two
// bare words on a blank page; this is the same card a missing document gets, with the same single exit.

export function PageNotFound() {
  const navigate = useAppNavigate();
  const { t } = useT();
  return (
    <div className="flex h-screen items-center justify-center bg-canvas p-6 text-fg">
      <div role="alert" className="flex w-full max-w-[360px] flex-col items-center gap-2 rounded-xl bg-surface px-6 py-8 text-center shadow-[var(--shadow-bar)]">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-warn-soft text-warn">
          <Icon name="warning" size={20} />
        </span>
        <h1 className="text-[15px] font-semibold">{t("Page not found")}</h1>
        <p className="text-[13px] leading-relaxed text-fg-muted">{t("This address does not lead anywhere here. The link may be mistyped or out of date.")}</p>
        <Button variant="primary" icon="page" className="mt-2 h-8" onPress={() => navigate("/")}>
          Back to Home
        </Button>
      </div>
    </div>
  );
}
