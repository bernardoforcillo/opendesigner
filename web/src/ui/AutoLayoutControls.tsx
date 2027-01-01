import { useState, type ReactNode } from "react";
import { panelShows } from "@/verticals";
import { verticalOf } from "@/store/docSettings";
import { useScene } from "@/store/store";
import { common } from "@/store/common";
import { useT } from "@/i18n";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { LayoutAlignLite } from "@/store/types";
import { enableAutoLayoutOps } from "@/tools/enableAutoLayout";
import { wrapSelectionInFrame } from "@/tools/wrapFrame";
import { cellOf } from "@/tools/tableOps";
import { cls, IconButton, Section } from "@/ui/ds";
import { SegButtons, type SegOption } from "@/ui/ds/props-controls";
import { NumberField } from "@/ui/fields/NumberField";
import { autoLayoutOps } from "@/ui/autoLayoutOps";
import { withTrackAdded, withTrackChanged, type GridAxis } from "@/ui/gridTrackOps";
import type { AutoLayoutLite } from "@/store/types";

const lookup = (id: string) => useScene.getState().scene?.nodes.at(id);

const DIRECTIONS: SegOption<"horizontal" | "vertical">[] = [
  { value: "horizontal", label: "Horizontal", icon: "dirH" },
  { value: "vertical", label: "Vertical", icon: "dirV" },
];

// Alignments are pictograms with a line (the edge or the midline) and
// resting blocks: the base drawing applies to the HORIZONTAL axis, and `rotate`
// turns it for the vertical one.
function aligns(rotate: boolean): SegOption<LayoutAlignLite>[] {
  return [
    { value: "start", label: "Start", icon: "alignStart", rotate },
    { value: "center", label: "Center", icon: "alignCenter", rotate },
    { value: "end", label: "End", icon: "alignEnd", rotate },
    { value: "space-between", label: "Distributed", icon: "alignBetween", rotate },
  ];
}

const MODES: SegOption<"flex" | "grid">[] = [
  { value: "flex", label: "Flex" },
  { value: "grid", label: "Grid" },
];

// Which of the two alignments places the children along `axis`. In a grid the main one is the horizontal one, whatever the direction.
const alignKey = (a: AutoLayoutLite, axis: "x" | "y") => ((a.mode === "grid" || a.direction !== "vertical") === (axis === "x") ? "mainAlign" : "crossAlign");

// Spreading the children apart is for the axis they follow one another on.
const axisAligns = (rotate: boolean, spread: boolean): SegOption<LayoutAlignLite>[] => aligns(rotate).filter((a) => spread || a.value !== "space-between");

const checkbox = "size-3.5 shrink-0 cursor-pointer rounded accent-accent";

type PaddingKey = "paddingLeft" | "paddingTop" | "paddingRight" | "paddingBottom";

/** The padding, as two numbers while the sides facing each other agree, which is nearly always; the button shows all four. */
function PaddingFields({ all, patch, number, side }: {
  all: readonly AutoLayoutLite[];
  patch: RunAutoLayout;
  number: (of: (a: AutoLayoutLite) => number) => { value: number; placeholder: string | undefined };
  side: (key: PaddingKey, label: string) => ReactNode;
}) {
  const { t } = useT();
  const uneven = all.some((a) => a.paddingLeft !== a.paddingRight || a.paddingTop !== a.paddingBottom);
  // Kept: making the sides equal again does not take two fields away from under the hands.
  const [split, setSplit] = useState(uneven);
  const four = split || uneven;
  return (
    <div role="group" aria-label={t("Padding")} className="flex flex-col gap-1">
      <div className="flex h-5 items-center justify-between">
        <span className="text-[11px] font-medium text-fg-subtle">{t("Padding")}</span>
        {!uneven && <button
          type="button" aria-pressed={four} onClick={() => setSplit(!four)}
          className="rounded px-1 text-[11px] text-fg-subtle outline-none hover:text-fg focus-visible:shadow-[var(--ring)] aria-pressed:text-accent"
        >{t("Each side")}</button>}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {four ? (
          <>
            {side("paddingLeft", "Left")}
            {side("paddingRight", "Right")}
            {side("paddingTop", "Top")}
            {side("paddingBottom", "Bottom")}
          </>
        ) : (
          <>
            <NumberField label="Horizontal" {...number((a) => a.paddingLeft)} minValue={0} onCommit={(v) => patch({ paddingLeft: v, paddingRight: v })} />
            <NumberField label="Vertical" {...number((a) => a.paddingTop)} minValue={0} onCommit={(v) => patch({ paddingTop: v, paddingBottom: v })} />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The AUTO LAYOUT section of the selected frame: on/off (the "+" / "−"
 * in the header), direction, spacing, padding, alignments and hug. It does not
 * know gestures: it emits ops through `run`, the same `runGesture` as the panel,
 * so every change is ONE undo step. What results (the children's
 * positions) is computed by the server.
 */
type RunAutoLayout = (patch: Parameters<typeof autoLayoutOps>[2]) => void;

/** The tracks of one axis of a grid: kind, size (fixed px / fr weight) and a remove button each, and an add button. */
function TrackList({ axis, al, patch }: { axis: GridAxis; al: AutoLayoutLite; patch: RunAutoLayout }) {
  const { t } = useT();
  const columns = axis === "columns";
  const tracks = al[axis] ?? [];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-fg-subtle">{columns ? t("Columns") : t("Rows")}</span>
        <IconButton icon="plus" label={columns ? "Add column" : "Add row"} size={24} onPress={() => patch({ [axis]: withTrackAdded(al, axis) })} />
      </div>
      {tracks.map((track, i) => (
        // Its number in front of it: a title over each one doubled the height of a grid.
        <div key={i} className="grid grid-cols-[1rem_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1.5">
          <span aria-hidden="true" className="text-[11px] tabular-nums text-fg-subtle">{i + 1}</span>
          <select
            aria-label={columns ? t("Column {n} kind", { n: i + 1 }) : t("Row {n} kind", { n: i + 1 })} className={cls.select} value={track.kind}
            onChange={(e) => patch({ [axis]: withTrackChanged(al, axis, i, { kind: e.target.value as "fixed" | "hug" | "fr", size: e.target.value === "fr" ? 1 : track.size }) })}
          >
            <option value="fixed">{t("Fixed")}</option>
            <option value="hug">{t("Hug")}</option>
            <option value="fr">{t("Fraction")}</option>
          </select>
          {track.kind === "hug" ? <span /> : (
            <NumberField
              label={track.kind === "fr" ? "Weight|grid track" : "Size"} value={track.size} minValue={0}
              onCommit={(v) => patch({ [axis]: withTrackChanged(al, axis, i, { size: v }) })}
            />
          )}
          <IconButton icon="minus" label={columns ? t("Remove column {n}", { n: i + 1 }) : t("Remove row {n}", { n: i + 1 })} size={24} onPress={() => patch({ [axis]: withTrackChanged(al, axis, i, null) })} />
        </div>
      ))}
    </div>
  );
}

export function AutoLayoutControls({ run: runAll }: { run: (build: (ids: readonly string[]) => Op[]) => void }) {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  // The first frame decides which fields are shown; each field says what all of them have, or Mixed.
  const al = selection[0] ? scene?.nodes.at(selection[0])?.autoLayout : undefined;
  const all = selection.flatMap((id) => scene?.nodes.at(id)?.autoLayout ?? []);
  // A selected frame without auto layout keeps its layers where they are: a padding typed here laid them out too.
  const run: typeof runAll = (build) => runAll((ids) => build(ids.filter((id) => lookup(id)?.autoLayout)));
  const number = (of: (a: AutoLayoutLite) => number) => {
    const v = common(all, of);
    return { value: v ?? NaN, placeholder: v === undefined ? t("Mixed") : undefined };
  };
  const check = (of: (a: AutoLayoutLite) => boolean) => {
    const v = common(all, of);
    return { checked: v === true, ref: (el: HTMLInputElement | null) => { if (el) el.indeterminate = v === undefined; } };
  };
  const num = (key: "spacing" | "paddingLeft" | "paddingTop" | "paddingRight" | "paddingBottom", label: string) => (
    <NumberField
      label={label} {...number((a) => a[key])} minValue={0}
      onCommit={(v) => run((ids) => autoLayoutOps(ids, lookup, { [key]: v }))}
    />
  );
  // Horizontal direction: the main axis is x, the cross axis y.
  const horizontal = al?.direction !== "vertical";
  const grid = al?.mode === "grid";
  const patch: RunAutoLayout = (p) => run((ids) => autoLayoutOps(ids, lookup, p));
  // Each frame on its own axis: of a row and a column selected together, one aligned across and the other down.
  const align = (axis: "x" | "y", v: LayoutAlignLite) => run((ids) => ids.flatMap((id) => {
    const own = lookup(id)?.autoLayout;
    if (!own) return [];
    const key = alignKey(own, axis);
    if (v === "space-between" && (key !== "mainAlign" || own.mode === "grid")) return [];
    if (v === "baseline" && (key !== "crossAlign" || own.mode === "grid")) return [];
    return autoLayoutOps([id], lookup, { [key]: v });
  }));
  if (!al && !panelShows(verticalOf(scene), "auto-layout")) return null;
  return (
    <Section
      title="Auto layout"
      empty={al === undefined}
      actions={
        al === undefined ? (
          <IconButton
            icon="plus" label="Add auto layout" shortcut="⇧A" size={24}
            onPress={() => runAll((ids) => enableAutoLayoutOps(useScene.getState().scene!, ids))}
          />
        ) : (
          <IconButton
            icon="minus" label="Remove auto layout" size={24}
            onPress={() => run((ids) => autoLayoutOps(ids, lookup, { enabled: false }))}
          />
        )
      }
    >
      {al && (
        <div className="flex flex-col gap-2">
          <SegButtons label="Layout mode" value={common(all, (a) => (a.mode === "grid" ? "grid" : "flex"))} options={MODES} onPick={(mode) => patch({ mode })} />
          {grid ? (
            <>
              <TrackList axis="columns" al={al} patch={patch} />
              <TrackList axis="rows" al={al} patch={patch} />
              <div className="flex flex-col gap-1.5">
                <NumberField label="Column gap" {...number((a) => a.columnGap ?? 0)} minValue={0} onCommit={(v) => patch({ columnGap: v })} />
                <NumberField label="Row gap" {...number((a) => a.rowGap ?? 0)} minValue={0} onCommit={(v) => patch({ rowGap: v })} />
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <SegButtons
                  label="Direction" value={common(all, (a) => a.direction)} options={DIRECTIONS}
                  onPick={(direction) => run((ids) => autoLayoutOps(ids, lookup, { direction }))}
                />
                {num("spacing", "Spacing")}
              </div>
            </>
          )}
          <PaddingFields key={selection.join(" ")} all={all} patch={patch} number={number} side={num} />
          {/* By the axis one sees, not by main and cross, which swap when the direction does. Baselines only line up in a row. */}
          <div className="flex flex-col gap-1">
            <span aria-hidden="true" className="text-[11px] font-medium text-fg-subtle">{t("Alignment")}</span>
            <div className="grid grid-cols-2 gap-1.5">
              <SegButtons
                label="Horizontal alignment" value={common(all, (a) => a[alignKey(a, "x")])}
                options={axisAligns(false, !grid && horizontal)} onPick={(v) => align("x", v)}
              />
              <SegButtons
                label="Vertical alignment" value={common(all, (a) => a[alignKey(a, "y")])}
                options={[...axisAligns(true, !grid && !horizontal), ...(!grid && horizontal ? [{ value: "baseline" as const, label: "Baseline", icon: "alignBaseline" as const }] : [])]}
                onPick={(v) => align("y", v)}
              />
            </div>
          </div>
          {!grid && <div className="flex flex-col gap-1.5">
            <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-fg-muted">
              <input
                type="checkbox" className={checkbox} {...check((a) => a.wrap === true)}
                onChange={(e) => run((ids) => autoLayoutOps(ids, lookup, { wrap: e.target.checked }))}
              />
              {t("Wrap")}
            </label>
            {al.wrap === true && (
              <NumberField
                label="Line spacing" {...number((a) => a.crossSpacing ?? 0)} minValue={0}
                onCommit={(v) => run((ids) => autoLayoutOps(ids, lookup, { crossSpacing: v }))}
              />
            )}
          </div>}
          <div className="flex gap-4 text-[12px] text-fg-muted">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox" className={checkbox} {...check((a) => a.hugWidth)}
                onChange={(e) => run((ids) => autoLayoutOps(ids, lookup, { hugWidth: e.target.checked }))}
              />
              {t("Hug width")}
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox" className={checkbox} {...check((a) => a.hugHeight)}
                onChange={(e) => run((ids) => autoLayoutOps(ids, lookup, { hugHeight: e.target.checked }))}
              />
              {t("Hug height")}
            </label>
          </div>
        </div>
      )}
    </Section>
  );
}

/**
 * For a selection that is NOT a frame: the same section, with the "+" that
 * wraps it in a frame with auto layout (Shift+A). It is the same gesture as the
 * shortcut.
 */
export function WrapInAutoLayoutButton() {
  // A table's cell stays in its grid (tools/grouping.ts refuses the wrap): no button that would do nothing.
  const inTable = useScene((s) => !!s.scene && s.selection.some((id) => cellOf(s.scene!, id) !== null));
  const offered = useScene((s) => panelShows(verticalOf(s.scene), "auto-layout"));
  if (inTable || !offered) return null;
  return (
    <Section
      title="Auto layout"
      empty
      actions={
        <IconButton
          icon="plus" label="Add auto layout" shortcut="⇧A" size={24}
          onPress={() => wrapSelectionInFrame(true)}
        />
      }
    />
  );
}
