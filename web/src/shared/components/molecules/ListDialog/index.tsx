import type { ReactNode } from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useT } from "@/i18n";
import { Button, cls } from "@/ui/ds";

/**
 * A window that can hold a long list. Its title and "Done" stay in view, and what is between them scrolls: at the end
 * of the list the way out was past the edge. With `side`, every change in it shows on the page at once, and it stands
 * at the side with no dimming (see cls.sideOverlay).
 */
export function ListDialog({ title, width, side = false, aside, footer, error, isOpen, onOpenChange, children }: {
  /** Already translated. */
  title: string;
  /** The most it takes, in pixels. */
  width: number;
  side?: boolean;
  /** Beside the title. */
  aside?: ReactNode;
  /** To the left of "Done". */
  footer?: ReactNode;
  /** What went wrong, already translated: over the buttons, so that it is seen wherever the list is. */
  error?: string | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useT();
  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className={side ? cls.sideOverlay : "fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"}>
      <Modal style={{ maxWidth: width }} className={`w-full rounded-xl glass-thick text-[13px] text-fg flex flex-col overflow-hidden ${side ? "max-h-[60vh] sm:max-h-[80vh]" : "max-h-[85vh]"}`}>
        <Dialog aria-label={title} className="flex min-h-0 flex-1 flex-col outline-none">
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-4">
            <h2 className="text-[14px] font-semibold">{title}</h2>
            {aside}
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pb-3">{children}</div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
            {error && <p role="alert" className="w-full text-danger">{error}</p>}
            {footer}
            <Button className="ml-auto" onPress={() => onOpenChange(false)}>{t("Done")}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
