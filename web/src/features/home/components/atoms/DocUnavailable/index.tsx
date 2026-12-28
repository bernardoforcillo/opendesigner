import { Button, Icon } from "@/ui/ds";
import { useAppNavigate } from "@/home/nav";
import { useT } from "@/i18n";

// THE EDITOR'S ERROR CARD when the document is missing (wrong link,
// deleted document, different workspace). A dead end with a single clear
// exit: the Home.

export function DocUnavailable({ notFound, denied = false, revoked = false, message }: { notFound: boolean; denied?: boolean; /** Access was taken away while the document was open. */ revoked?: boolean; message?: string }) {
  const navigate = useAppNavigate();
  // `message` comes from the server and is shown as it arrives; Button translates its own text.
  const { t } = useT();
  return (
    <div className="flex h-screen items-center justify-center bg-canvas p-6 text-fg">
      <div role="alert" className="flex w-full max-w-[360px] flex-col items-center gap-2 rounded-xl bg-surface px-6 py-8 text-center shadow-[var(--shadow-bar)]">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-warn-soft text-warn">
          <Icon name="warning" size={20} />
        </span>
        <h1 className="text-[15px] font-semibold">{notFound ? t("Document not found") : revoked ? t("You no longer have access to this document") : denied ? t("This document is protected") : t("Unable to open the document")}</h1>
        <p className="text-[13px] leading-relaxed text-fg-muted">
          {notFound
            ? t("The link may be wrong, or the document has been deleted.")
            : revoked
              ? t("Its owner changed who can open it. Ask them for a new link.")
            : denied
              ? t("Open it from the share link you were given, or ask its owner for one.")
              : (message ?? t("Something went wrong while connecting to the server."))}
        </p>
        <Button variant="primary" icon="page" className="mt-2 h-8" onPress={() => navigate("/")}>
          Back to Home
        </Button>
      </div>
    </div>
  );
}
