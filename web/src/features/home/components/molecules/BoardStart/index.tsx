import { useState } from "react";
import { BOARD_OBJECTS, BoardError, type BoardKind } from "@/board/board";
import { placeBoard } from "@/board/placeBoard";
import { StartButton, StartCard, StartChoice } from "@features/home/components/molecules/StartCard";
import { useT } from "@/i18n";
import type { IconName } from "@/ui/ds/Icon";

const ICONS: Partial<Record<BoardKind, IconName>> = { brainstorm: "sparkle", retrospective: "check", "user-flow": "connect", "customer-journey": "layers" };

/** An empty Board: its own templates, which were in a window of the document menu, and a first note. */
export function BoardStart({ onNote, onClose }: { onNote: () => void; onClose: () => void }) {
  const { t, tx } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async (kind: BoardKind) => {
    setBusy(true);
    setError(null);
    try {
      if (!(await placeBoard({ kind }))) setError(t("cannot insert it (no document is open, or another edit is in progress)"));
    } catch (e) {
      setError(e instanceof BoardError ? tx(e.message) : t("could not draw it"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <StartCard copy={t("A template gives you a board to fill in, on your own or together; or start with a note.")} onClose={onClose}>
      <div className="mt-3.5 grid grid-cols-2 gap-2">
        {BOARD_OBJECTS.filter((o) => o.group === "Templates").map((o) => (
          <StartChoice key={o.kind} icon={ICONS[o.kind] ?? "layers"} name={tx(o.label)} tagline={tx(o.hint)} isDisabled={busy}
            label={t("Apply the {name} template", { name: tx(o.label) })} onPress={() => void add(o.kind)} />
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-[12px] text-danger">{error}</p>}
      <StartButton icon="page" isDisabled={busy} onPress={onNote}>{t("Add a sticky note")}</StartButton>
    </StartCard>
  );
}
