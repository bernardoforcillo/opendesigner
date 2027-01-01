import type { ReactNode } from "react";
import { Button } from "@/ui/ds";
import { ZoomMenu } from "@/ui/shell/ZoomMenu";
import { TryButton } from "@features/editor/components/molecules/TryButton";
import { useT } from "@/i18n";
import { useShareDialog } from "@/store/dialogs";

// THE PEOPLE ROW at the top of the right panel (Figma-style workspace): who is here -- your avatar and the
// others, with the nickname and the link in the popover (`presence`, the PresenceBar) -- and the Share button,
// which opens the Share dialog (links with a role). Between the two, the zoom and the play button: the prototype is
// one press away from any mode, where it was behind the Flows tab or a card that can be closed.
export function ShareHeader({ presence }: { presence: ReactNode }) {
  // Button translates its own text; the two accessible names are translated here.
  const { t } = useT();
  return (
    <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line pl-1.5 pr-2" role="group" aria-label={t("People and sharing")}>
      {presence}
      <span className="ml-auto flex items-center gap-1">
        <ZoomMenu />
        <TryButton />
        <Button variant="primary" aria-label={t("Share document")} onPress={() => useShareDialog.getState().setOpen(true)}>
          Share
        </Button>
      </span>
    </div>
  );
}
