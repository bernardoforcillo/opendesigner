import { panelShows } from "@/verticals";
import { verticalOf } from "@/store/docSettings";
import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import { DEFAULT_WRAP_OFFSET, isWrapper, wrapOffsetOf, wrapOps } from "@/store/wrap";
import { META_TEXT_PATH, textOnPathOps } from "@/store/textPath";
import { addColumnOps, addRowOps, cellOf, deleteColumnOps, deleteRowOps, mergeCellsOps, readTable, resizeTableOps, selectionCellRange, spanOf, splitCellOps, tableIdOf } from "@/tools/tableOps";
import { withRoomForText } from "@/tools/tableFit";
import { anchorHolding, anchorOps, anchorsOf, releaseAnchorOps } from "@/store/anchored";
import { isAnchored, seenScene } from "@/store/variables";
import { Button, cls } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";

// CONTROLS of the properties panel for the layout of text around and along things:
//  - Text wrap: an object that text flows around (store/wrap.ts);
//  - Text on a path: a text and a vector selected together run the text along the outline (store/textPath.ts);
//  - Table: rows and columns of the table the selection is in (tools/tableOps.ts).

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

const Box = ({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) => (
  <section data-section={id} aria-label={title} className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
    <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">{title}</h3>
    {children}
  </section>
);

export function WrapControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || selection.length === 0) return null;
  const nodes = selection.map((id) => scene.nodes.get(id)).filter((n) => !!n);
  if (nodes.length !== selection.length || nodes.some((n) => n!.kind === "text" || n!.kind === "group")) return null;
  const on = nodes.every((n) => isWrapper(n!));
  // Offered where pages are laid out; elsewhere only an object that already wraps shows it (to turn it off).
  if (!nodes.some((n) => isWrapper(n!)) && !panelShows(verticalOf(scene), "text-wrap")) return null;
  const offset = nodes.length === 1 ? wrapOffsetOf(nodes[0]!) : DEFAULT_WRAP_OFFSET;
  return (
    <Box id="Text wrap" title={t("Text wrap")}>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" aria-label={t("Wrap text around this object")} checked={on} onChange={(e) => run(wrapOps(scene, selection, e.target.checked ? "box" : "", offset))} />
        {t("Text flows around it")}
      </label>
      {on && <NumberField label="Gap" minValue={0} value={offset} onCommit={(v) => run(wrapOps(scene, selection, "box", v))} />}
    </Box>
  );
}

export function TextOnPathControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene) return null;
  const texts = selection.filter((id) => scene.nodes.get(id)?.kind === "text");
  const vectors = selection.filter((id) => scene.nodes.get(id)?.kind === "vector");
  const onPath = texts.filter((id) => scene.nodes.get(id)?.meta?.[META_TEXT_PATH]);
  if (texts.length === 1 && vectors.length === 1 && selection.length === 2) {
    return (
      <Box title={t("Text on a path")}>
        <Button onPress={() => run(textOnPathOps(scene, texts[0], vectors[0]))}>Run the text along the path</Button>
      </Box>
    );
  }
  if (texts.length === 1 && selection.length === 1 && onPath.length === 1) {
    return (
      <Box title={t("Text on a path")}>
        <Button onPress={() => run(textOnPathOps(scene, texts[0], ""))}>Release from the path</Button>
      </Box>
    );
  }
  return null;
}

export function AnchorControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene) return null;
  const texts = selection.filter((id) => scene.nodes.get(id)?.kind === "text");
  const others = selection.filter((id) => scene.nodes.get(id)?.kind !== "text");
  if (texts.length === 1 && others.length === 1 && selection.length === 2) {
    // Offered where text runs over pages: on a screen, a label and its field chosen together are not that.
    if (!panelShows(verticalOf(scene), "anchor")) return null;
    return (
      <Box title={t("Anchored object")}>
        <Button onPress={() => run(anchorOps(scene, texts[0], others[0]))}>Anchor the object in the text</Button>
        <p className="text-[12px] text-fg-subtle">{t("It goes at the end of the text; move its [@…] marker in the text to place it.")}</p>
      </Box>
    );
  }
  // The object itself: why it does not follow the pointer, and the way out.
  const held = selection.length === 1 && isAnchored(scene, selection[0]) ? anchorHolding(scene, selection[0]) : null;
  if (held) {
    return (
      <Box title={t("Anchored object")}>
        <p className="text-[12px] text-fg-subtle">{t("The text places this object: it moves with the text. Release it to move it by hand.")}</p>
        <Button onPress={() => run(releaseAnchorOps(scene, seenScene(scene), held.textId, held.at, held.end))}>Release</Button>
      </Box>
    );
  }
  if (texts.length === 1 && selection.length === 1) {
    const text = scene.nodes.get(texts[0])!;
    const anchors = anchorsOf(scene, text);
    if (anchors.length === 0) return null;
    return (
      <Box title={t("Anchored objects")}>
        <p className="text-[12px] text-fg-subtle">{t("While you type, each object is its [@…] marker: move the marker to move the object.")}</p>
        {anchors.map((a) => (
          <div key={a.at} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[13px]">{a.node.name || a.node.kind} <code className="text-[11px] text-fg-subtle">{a.token}</code></span>
            <Button onPress={() => run(releaseAnchorOps(scene, seenScene(scene), text.id, a.at, a.end))}>Release</Button>
          </div>
        ))}
      </Box>
    );
  }
  return null;
}

/** Deletes a row or a column and selects the cell that took its place, so that the table's commands stay at hand. */
function deleteAndStay(ops: Ops, tableId: string, r: number, c: number) {
  run(ops);
  const store = useScene.getState();
  const table = store.scene ? readTable(store.scene, tableId) : null;
  if (!table) return;
  const row = Math.min(r, table.rows.length - 1), col = Math.min(c, table.cols.length - 1);
  const cell = table.cells.get(`${row},${col}`);
  const id = cell?.text?.id ?? cell?.rect?.id;
  store.setSelection([id ?? tableId]);
}

export function TableControls() {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || selection.length === 0) return null;
  // Several cells of one table: the one thing to do with them is merge them into one.
  if (selection.length > 1) {
    const range = selectionCellRange(scene, selection);
    if (!range) return null;
    const ops = mergeCellsOps(scene, range);
    return (
      <Box title={t("Table")}>
        <p className="text-[12px] text-fg-subtle">{tn("{n} cells selected", (range.r1 - range.r0 + 1) * (range.c1 - range.c0 + 1))}</p>
        <Button isDisabled={ops.length === 0} onPress={() => run(withRoomForText(scene, range.tableId, ops))}>Merge cells</Button>
        {ops.length === 0 && <p className="text-[12px] text-fg-subtle">{t("A merged cell that sticks out of the block is in the way: select the whole of it, or split it first.")}</p>}
      </Box>
    );
  }
  const tableId = tableIdOf(scene, selection[0]);
  const table = tableId ? readTable(scene, tableId) : null;
  if (!tableId || !table) return null;
  const cell = cellOf(scene, selection[0]);
  const [r, c] = cell ?? [table.rows.length - 1, table.cols.length - 1];
  const [rs, cs] = cell ? spanOf(table.cells.get(`${r},${c}`)) : [1, 1];
  // One whole sentence per case: the order of its parts differs between languages.
  const size = { rows: table.rows.length, cols: table.cols.length };
  const summary = !cell
    ? t("{rows} rows × {cols} columns · select a cell for row and column actions", size)
    : rs > 1 || cs > 1
      ? t("{rows} rows × {cols} columns · cell {r}, {c} (merged, {rs} × {cs})", { ...size, r: r + 1, c: c + 1, rs, cs })
      : t("{rows} rows × {cols} columns · cell {r}, {c}", { ...size, r: r + 1, c: c + 1 });
  return (
    <Box title={t("Table")}>
      <p className="text-[12px] text-fg-subtle">{summary}</p>
      {(rs > 1 || cs > 1) && <Button onPress={() => run(withRoomForText(scene, tableId, splitCellOps(scene, tableId, r, c)))}>Split cell</Button>}
      <div className="grid grid-cols-2 gap-1.5">
        <Button className={cls.wraps} isDisabled={!cell} onPress={() => run(addRowOps(scene, tableId, r - 1))}>Row above</Button>
        <Button className={cls.wraps} isDisabled={!cell} onPress={() => run(addRowOps(scene, tableId, r))}>Row below</Button>
        <Button className={cls.wraps} isDisabled={!cell} onPress={() => run(addColumnOps(scene, tableId, c - 1))}>Column left</Button>
        <Button className={cls.wraps} isDisabled={!cell} onPress={() => run(addColumnOps(scene, tableId, c))}>Column right</Button>
        <Button className={cls.wraps} variant="danger" isDisabled={!cell || table.rows.length <= 1} onPress={() => deleteAndStay(deleteRowOps(scene, tableId, r), tableId, r, c)}>Delete row</Button>
        <Button className={cls.wraps} variant="danger" isDisabled={!cell || table.cols.length <= 1} onPress={() => deleteAndStay(deleteColumnOps(scene, tableId, c), tableId, r, c)}>Delete column</Button>
      </div>
      {cell && (
        <div className="grid gap-1.5">
          <NumberField label="Column width" minValue={8} value={table.cols[c]} onCommit={(v) => run(withRoomForText(scene, tableId, resizeTableOps(scene, tableId, "col", c, v)))} />
          <NumberField label="Row height" minValue={8} value={table.rows[r]} onCommit={(v) => run(resizeTableOps(scene, tableId, "row", r, v))} />
        </div>
      )}
      {/* Why the position and size fields of a cell take no input (PropertiesPanel, ControlPanel). */}
      {cell && <p className="text-[11px] text-fg-subtle">{t("A cell is placed by its table: size it here, by column width and row height.")}</p>}
    </Box>
  );
}
