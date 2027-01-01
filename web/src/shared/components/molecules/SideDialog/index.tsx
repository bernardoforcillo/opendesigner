import type { ReactNode } from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useT } from "@/i18n";
import { Button, cls } from "@/ui/ds";

/**
 * A window whose every change shows on the page at once: it stands at the side, with no dimming (see cls.sideOverlay).
 * Its title and "Done" stay in view, and what is between them scrolls: at the end of a long list the way out was past it.
 */
export function SideDialog({ title, width, aside, footer, isOpen, onOpenChange, children }: {
  /** Already translated. */
  title: string;
  /** The most it takes, in pixels. */
  width: number;
  /** Beside the title. */
  aside?: ReactNode;
  /** To the left of "Done". */
  footer?: ReactNode;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useT();
  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className={cls.sideOverlay}>
      <Modal style={{ maxWidth: width }} className="flex max-h-[60vh] w-full flex-col overflow-hidden rounded-xl glass-thick text-[13px] text-fg sm:max-h-[80vh]">
        <Dialog aria-label={title} className="flex min-h-0 flex-1 flex-col outline-none">
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-4">
            <h2 className="text-[14px] font-semibold">{title}</h2>
            {aside}
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pb-3">{children}</div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
            {footer}
            <Button className="ml-auto" onPress={() => onOpenChange(false)}>{t("Done")}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
