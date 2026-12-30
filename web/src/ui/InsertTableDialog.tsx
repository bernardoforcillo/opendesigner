import { useState } from "react";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useScene } from "@/store/store";
import { MAX_TABLE_SIDE, createTableOps, readTable } from "@/tools/tableOps";
import { viewportCenter } from "@/tools/svgImport";
import { Button } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";

// INSERT TABLE (document menu): rows x columns of equal cells on the page on screen, at the centre of the
// view, with the first rows as a header. A table is a group of rectangles and texts (tools/tableOps.ts); its
// rows and columns are edited from the properties panel while it is selected.

export function InsertTableDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useT();
  const [rows, setRows] = useState(4);
  const [cols, setCols] = useState(3);
  const [head, setHead] = useState(1);
  const [cellW, setCellW] = useState(120);
  const [cellH, setCellH] = useState(36);

  function insert() {
    const st = useScene.getState();
    const scene = st.scene;
    const pageId = st.currentPageId ?? scene?.pages[0]?.id;
    if (!scene || !pageId) return;
    const c = viewportCenter();
    const made = createTableOps(scene, pageId, Math.round(c.x - (cols * cellW) / 2), Math.round(c.y - (rows * cellH) / 2), rows, cols, cellW, cellH, head);
    if (!made) return;
    st.beginGesture();
    st.endGesture(made.ops);
    st.setSelection(made.selection);
    onOpenChange(false);
    // A table is inserted to be filled: the first cell opens, and Tab goes through the rest. Once the dialog
    // has gone and given the focus back, or the field would lose it at once and close.
    const first = readTable(useScene.getState().scene!, made.selection[0]!)?.cells.get("0,0")?.text?.id;
    if (first) window.setTimeout(() => {
      const now = useScene.getState();
      if (now.selection.length !== 1 || now.selection[0] !== made.selection[0] || now.editingNodeId) return;
      now.setSelection([first]);
      now.beginTextEditing(first);
    }, 150);
  }
  const valid = Number.isInteger(rows) && Number.isInteger(cols) && rows >= 1 && cols >= 1 && rows <= MAX_TABLE_SIDE && cols <= MAX_TABLE_SIDE;

  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="w-full max-w-[420px] rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={t("Insert table")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{t("Insert table")}</h2>
          {/* A form, so that Enter in any field inserts the table: the field gives its value first. */}
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (valid) insert(); }}>
          {/* Two per row: the label sits inside the field, and three across left no room for the number under a
              long one ("Filas de encabezado"). */}
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Rows" autoFocus minValue={1} value={rows} onCommit={(v) => setRows(Math.round(v))} />
            <NumberField label="Columns" minValue={1} value={cols} onCommit={(v) => setCols(Math.round(v))} />
            <NumberField label="Header rows" minValue={0} value={head} onCommit={(v) => setHead(Math.round(v))} />
            <NumberField label="Cell width" minValue={8} value={cellW} onCommit={setCellW} />
            <NumberField label="Cell height" minValue={8} value={cellH} onCommit={setCellH} />
          </div>
          {!valid && <p role="alert" className="text-danger">{t("A table has 1 to {n} rows and columns.", { n: MAX_TABLE_SIDE })}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="primary" type="submit" isDisabled={!valid}>{t("Insert")}</Button>
            <Button onPress={() => onOpenChange(false)}>{t("Cancel")}</Button>
          </div>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
