import { Fragment } from "react";
import { withTextBoxes } from "@/ui/textBox";
import { useScene } from "@/store/store";
import { useT, type MessageKey } from "@/i18n";
import type { ConstraintLite, NodeLite } from "@/store/types";
import { cls, Section } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";
import { limitOf, limitOps, positioningOf, positioningOps, type LimitField } from "@/ui/layoutLimitOps";
import { cellOf, cellOps, type CellField } from "@/ui/gridTrackOps";
import { constraintOf, constraintOps, parentKind, sizingOf, sizingOps } from "@/ui/layoutRelationOps";

// CONSTRAINTS and SIZING of the selection, i.e. its relation to the parent frame:
//   - a node in a frame WITHOUT auto layout has CONSTRAINTS: when the frame is resized, the
//     node follows it (left/right/both/center/scale, per axis);
//   - a node in an auto layout frame has SIZING: fixed, or fill the free space of that axis.
// Every choice is ONE gesture = one op per node = one undo step. The effect (children moving
// or resizing) is computed by the server, like the auto layout itself.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  const all = store.scene ? withTextBoxes(store.scene, ops) : ops;
  store.beginGesture();
  store.endGesture(all);
}

// The labels are catalog keys: the component translates them at render.
const H: { value: ConstraintLite; label: MessageKey }[] = [
  { value: "min", label: "Left" }, { value: "max", label: "Right" }, { value: "stretch", label: "Left & right" },
  { value: "center", label: "Center" }, { value: "scale", label: "Scale" },
];
const V: { value: ConstraintLite; label: MessageKey }[] = [
  { value: "min", label: "Top" }, { value: "max", label: "Bottom" }, { value: "stretch", label: "Top & bottom" },
  { value: "center", label: "Center" }, { value: "scale", label: "Scale" },
];

const LIMITS: { field: LimitField; label: MessageKey; side: "Min" | "Max" }[] = [
  { field: "minWidth", label: "Min width", side: "Min" }, { field: "maxWidth", label: "Max width", side: "Max" },
  { field: "minHeight", label: "Min height", side: "Min" }, { field: "maxHeight", label: "Max height", side: "Max" },
];

const CELLS: { field: CellField; label: MessageKey }[] = [
  { field: "column", label: "Column" }, { field: "row", label: "Row" },
  { field: "columnSpan", label: "Column span" }, { field: "rowSpan", label: "Row span" },
];

export function LayoutRelationControls() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  // Section and NumberField translate their own label; options and plain labels are translated here.
  const { t } = useT();
  if (!scene || selection.length === 0) return null;
  const nodes = selection.map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => !!n);
  if (nodes.length !== selection.length) return null;
  const kinds = new Set(nodes.map((n) => parentKind(scene, n)));
  if (kinds.size !== 1) return null;
  const kind = [...kinds][0];
  const constraintRows = () => {
    const row = (axis: "x" | "y", label: MessageKey, options: typeof H) => {
      const v = constraintOf(nodes, axis);
      return (
        <label key={axis} className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
          <span className={cls.label}>{t(label)}</span>
          <select aria-label={t(label)} className={cls.select} value={v ?? "__mixed"}
            onChange={(e) => run(constraintOps(scene, selection, axis, e.target.value as ConstraintLite))}>
            {v === undefined && <option value="__mixed" disabled>{t("Mixed")}</option>}
            {options.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
          </select>
        </label>
      );
    };
    return <div className="flex flex-col gap-1.5">{row("x", "Horizontal", H)}{row("y", "Vertical", V)}</div>;
  };
  // An auto layout frame outside an auto layout still takes size limits (they bound what it hugs).
  const ownLimits = kind !== "autoLayout" && nodes.every((n) => n.kind === "frame" && n.autoLayout !== undefined);
  if (kind === "frame") {
    return (
      <>
        <Section title="Constraints" defaultOpen={false}>{constraintRows()}</Section>
        {ownLimits && <Section title="Size limits" defaultOpen={false}><LimitFields nodes={nodes} /></Section>}
      </>
    );
  }
  if (ownLimits) return <Section title="Size limits" defaultOpen={false}><LimitFields nodes={nodes} /></Section>;
  if (kind === "autoLayout") {
    const row = (axis: "x" | "y", label: "Width" | "Height") => {
      const v = sizingOf(nodes, axis);
      return (
        <label key={axis} className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
          <span className={cls.label}>{t(label)}</span>
          <select aria-label={label === "Width" ? t("Width sizing") : t("Height sizing")} className={cls.select} value={v ?? "__mixed"}
            onChange={(e) => run(sizingOps(scene, selection, axis, e.target.value as "fixed" | "fill"))}>
            {v === undefined && <option value="__mixed" disabled>{t("Mixed")}</option>}
            <option value="fixed">{t("Fixed")}</option>
            <option value="fill">{t("Fill container")}</option>
          </select>
        </label>
      );
    };
    const pos = positioningOf(nodes);
    // An instance is drawn as large as its component: filling, or a limit, would move the room it takes and not the
    // drawing. Offered only where it is already on (an agent can set it), so that it can be turned off.
    const own = nodes.every((n) => n.kind === "instance");
    const sized = (axis: "x" | "y") => !own || sizingOf(nodes, axis) !== "fixed";
    const limited = !own || LIMITS.some(({ field }) => (limitOf(nodes, field) ?? 1) > 0);
    // The cell controls need a grid parent (0 = auto-placed / one cell).
    const inGrid = nodes.every((n) => scene.nodes.at(n.parentId)?.autoLayout?.mode === "grid");
    return (
      <>
        <Section title="Sizing">
          <div className="flex flex-col gap-1.5">
            <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
              <span className={cls.label}>{t("Position")}</span>
              <select aria-label={t("Layout position")} className={cls.select} value={pos ?? "__mixed"}
                onChange={(e) => run(positioningOps(scene, selection, e.target.value as "auto" | "absolute"))}>
                {pos === undefined && <option value="__mixed" disabled>{t("Mixed")}</option>}
                <option value="auto">{t("In the flow")}</option>
                <option value="absolute">{t("Absolute")}</option>
              </select>
            </label>
            {pos === "absolute" ? constraintRows() : <>{sized("x") && row("x", "Width")}{sized("y") && row("y", "Height")}</>}
          </div>
        </Section>
        {limited && <Section title="Size limits" defaultOpen={false}><LimitFields nodes={nodes} /></Section>}
        {inGrid && pos !== "absolute" && (
          <Section title="Grid cell">
            <div className="grid grid-cols-2 gap-1.5">
              {CELLS.map(({ field, label }) => (
                <NumberField key={field} label={label} value={cellOf(nodes, field) ?? NaN} minValue={0}
                  onCommit={(v) => run(cellOps(scene, selection, field, v))} />
              ))}
            </div>
          </Section>
        )}
      </>
    );
  }
  return null;
}

/** Min/max width and height (0 = no limit, shown empty), clamped by the auto layout engine. */
function LimitFields({ nodes }: { nodes: NodeLite[] }) {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene) return null;
  return (
    // The side alone in each field: four whole names were cut to the same "Min wid…" twice over.
    <div className="grid grid-cols-[4rem_1fr_1fr] items-center gap-1.5">
      {LIMITS.map(({ field, label, side }) => {
        const limit = limitOf(nodes, field);
        return (
        <Fragment key={field}>
        {side === "Min" && <span aria-hidden className={cls.label}>{field === "minWidth" ? t("Width") : t("Height")}</span>}
        <NumberField label={label} glyph={t(side)} value={limit || NaN} minValue={0}
          // No limit is an empty field: written 0, it read as a layer that may not grow at all.
          placeholder={limit === undefined ? t("Mixed") : "–"}
          onCommit={(v) => run(limitOps(scene, selection, field, v))} onEmpty={() => run(limitOps(scene, selection, field, 0))} />
        </Fragment>
        );
      })}
    </div>
  );
}
