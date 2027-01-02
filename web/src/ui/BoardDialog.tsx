import { useReducer, useState, type ReactNode } from "react";
import { NumberInput } from "@/shared/components/atoms/NumberInput";
import { NoteSwatches } from "@/shared/components/molecules/NoteSwatches";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { BOARD_OBJECTS, BoardError, type BoardKind } from "@/board/board";
import { nextNoteColor } from "@/board/noteColor";
import { placeBoard } from "@/board/placeBoard";
import { cls } from "@/ui/ds";

// WHITEBOARD OBJECTS (document menu → Whiteboard…): a sticky note, a table, a kanban board, a
// mind map, or a starting template, dropped at the center of the view as a group of plain
// shapes and text -- editable, restylable, one undo step.

export function BoardDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tx } = useT();
  // Read at each drawing: this window stays mounted while closed, and a colour may be picked on a note meanwhile.
  const color = nextNoteColor();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [rows, setRows] = useState(4);
  const [columns, setColumns] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (kind: BoardKind) => {
    setBusy(true);
    setError(null);
    try {
      if (!(await placeBoard({ kind, color, rows: kind === "table" ? rows : 0, columns: kind === "table" ? columns : 0 }))) {
        setError(t("cannot insert it (no document is open, or another edit is in progress)"));
        return;
      }
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof BoardError ? tx(e.message) : t("could not draw it"));
    } finally {
      setBusy(false);
    }
  };

  // What can be chosen about an object sits on its own card: above the list, rows and columns read as belonging to all of them.
  const choices: Partial<Record<BoardKind, ReactNode>> = {
    sticky: <NoteSwatches value={color} onPick={redraw} />,
    table: (
      <>
        <label className="flex items-center gap-1">{t("Rows")}
          <NumberInput label={t("Table rows")} min={1} max={30} value={rows} onChange={(v) => setRows(Math.round(v))} className={`${cls.code} h-7 !w-12`} />
        </label>
        <label className="flex items-center gap-1">{t("Columns")}
          <NumberInput label={t("Table columns")} min={1} max={30} value={columns} onChange={(v) => setColumns(Math.round(v))} className={`${cls.code} h-7 !w-12`} />
        </label>
      </>
    ),
  };

  const group = (g: "Objects" | "Templates") => (
    <section aria-label={tx(g)} className="flex flex-col gap-1.5">
      <h3 className={cls.sectionTitle}>{tx(g)}</h3>
      <div className="grid grid-cols-2 gap-1.5">
        {BOARD_OBJECTS.filter((o) => o.group === g).map((o) => (
          <div key={o.kind} className="flex flex-col rounded-lg border border-line">
            <button
              type="button"
              disabled={busy}
              onClick={() => void add(o.kind)}
              className="flex flex-1 flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)] disabled:opacity-50"
            >
              <span className="font-medium">{tx(o.label)}</span>
              {/* The fields below say it, and go on being right when they are changed. */}
              {o.kind !== "table" && <span className="text-[11px] text-fg-subtle">{tx(o.hint)}</span>}
            </button>
            {choices[o.kind] && <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-2 text-[12px]">{choices[o.kind]}</div>}
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[520px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={t("Whiteboard")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{t("Whiteboard")}</h2>
          <p className="text-fg-subtle">{t("Drop a ready-made object or template on the canvas. Everything is plain shapes and text: change it as you like.")}</p>
          {group("Objects")}
          {group("Templates")}
          {error && <p role="alert" className="text-danger">{error}</p>}
          <div className="flex justify-end">
            <button type="button" className="h-8 rounded-md px-3 hover:bg-surface-3" onClick={() => onOpenChange(false)}>{t("Close")}</button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
