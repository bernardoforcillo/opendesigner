import { isAnchored, seenScene } from "@/store/variables";
import { cellOf } from "@/tools/tableOps";
import { useMemo, useRef } from "react";
import { useScrollFade } from "@/shared/hooks/useScrollFade";
import { useDock } from "@/store/dock";
import { useScene } from "@/store/store";
import { usePanels } from "@/ui/shell/panels";
import { canWrite, useAccess } from "@/rpc/access";
import { MIXED, selectionSummary } from "@/store/selectors";
import { NumberField } from "@/ui/fields/NumberField";
import { BOX_FIELDS, GEOMETRY_FIELDS, numericOps, sizedByTable } from "@/ui/PropertiesPanel";
import { applyStyle } from "@/ui/shell/StylesPanel";
import { characterStyleOf, effectiveStyle, paragraphStyleOf, styleAligns, styledParagraphs, storyHeads, styleOps } from "@/ui/typographyOps";
import { withTextBoxes } from "@/ui/textBox";
import type { NodeLite, SceneState, TextAlignLite } from "@/store/types";
import { useT, type MessageKey } from "@/i18n";

// THE CONTROL PANEL (Publishing workspace): one strip under the document bar that always shows the
// geometry of what is selected -- position, size, rotation -- as a page-layout app does, so the
// numbers are one glance away without opening the right dock. It writes through the same ops as the
// Properties panel (numericOps), so a typed value or a label drag is ONE undo step either way.
//
// With nothing selected the fields stay in place, empty and disabled: the strip does not jump.
const FIELDS = GEOMETRY_FIELDS;

const SELECT_CLS = "h-7 min-w-0 rounded-md border border-line bg-surface px-1.5 text-[12px] text-fg outline-none focus-visible:shadow-[var(--ring)] disabled:opacity-50";
const ALIGNS: readonly TextAlignLite[] = ["left", "center", "right", "justify"];
// The option labels and the kind names are catalog keys (the English text): the view translates them at render.
export const ALIGN_LABELS: Record<TextAlignLite, MessageKey> = { left: "Left|text align", center: "Center", right: "Right|text align", justify: "Justify" };
export const KIND_LABELS: Record<NodeLite["kind"], MessageKey> = {
  rect: "Rect", ellipse: "Ellipse", text: "Text", image: "Image", vector: "Vector", unknown: "Unknown",
  group: "Group", frame: "Frame", instance: "Instance", polygon: "Polygon", star: "Star",
};

// What a text selection adds to the strip: the paragraph and character style, the size and the alignment
// of the selected frames (the type controls of a layout app's control panel). Styles go through the same
// ops as the Styles panel, size and alignment through `styleOps`, so each change is one undo step.
function TextControls({ scene, ids }: { scene: SceneState; ids: readonly string[] }) {
  const { t } = useT();
  const defs = Object.values(scene.textStyles).sort((a, b) => a.name.localeCompare(b.name));
  const para = paragraphStyleOf(scene, ids);
  const char = characterStyleOf(scene, ids);
  const nodes = storyHeads(scene, ids).flatMap((id) => { const n = scene.nodes.at(id); return n ? [n] : []; });
  // A paragraph style decides the size of its paragraphs: the field shows it, and leaves it to the style.
  const styled = styledParagraphs(scene, ids);
  const looks = styled ?? nodes.map((n) => effectiveStyle(scene, n));
  const sizes = new Set(looks.map((s) => s?.fontSize));
  const aligns = new Set(looks.map((s) => s?.align));
  const patch = (p: Parameters<typeof styleOps>[2]) => {
    const store = useScene.getState();
    if (!store.scene) return;
    const ops = withTextBoxes(store.scene, styleOps(store.scene, ids, p));
    if (ops.length === 0) return;
    store.beginGesture();
    store.endGesture(ops);
  };
  const styleSelect = (label: string, value: string | undefined, kind: "paragraph" | "character") => (
    <select
      aria-label={label}
      // As wide as its longest name, within limits: at a fixed width "Nessuno stile di paragrafo" was cut short.
      className={`${SELECT_CLS} w-auto min-w-36 max-w-52`}
      value={value ?? "__mixed"}
      onChange={(e) => applyStyle(ids, { [kind]: e.target.value })}
    >
      {value === undefined && <option value="__mixed" disabled>{t("Mixed")}</option>}
      <option value="">{kind === "paragraph" ? t("No paragraph style") : t("No character style")}</option>
      {defs.filter((d) => (kind === "character") === (d.kind === "character")).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  );
  return (
    <>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
      {styleSelect(t("Paragraph style"), para, "paragraph")}
      {styleSelect(t("Character style"), char, "character")}
      {/* As wide as its label needs: at a fixed width "Dimensione" and "Schriftgröße" ran over the number. */}
      <div
        title={styled !== null ? t("The paragraph style decides the font, the size and the spacing.") : undefined}
        className="grid shrink-0 grid-cols-[minmax(104px,max-content)] [&_input]:!w-14"
      >
        <NumberField
          label="Size"
          minValue={1}
          isDisabled={styled !== null}
          value={sizes.size === 1 ? (sizes.values().next().value as number) : NaN}
          placeholder={sizes.size > 1 ? t("Mixed") : undefined}
          onCommit={(n) => patch({ fontSize: n })}
        />
      </div>
      <select
        aria-label={t("Alignment")}
        // As wide as its longest choice: at a fixed width the German "Linksbündig" lost its last letter.
        className={`${SELECT_CLS} w-auto min-w-24 max-w-40`}
        // A style that aligns its paragraphs has the last word; one that says nothing leaves it to the text.
        disabled={styled !== null && styleAligns(scene, ids)}
        value={aligns.size === 1 ? (aligns.values().next().value as string) : "__mixed"}
        onChange={(e) => patch({ align: e.target.value as TextAlignLite })}
      >
        {aligns.size !== 1 && <option value="__mixed" disabled>{t("Mixed")}</option>}
        {ALIGNS.map((a) => <option key={a} value={a}>{t(ALIGN_LABELS[a])}</option>)}
      </select>
    </>
  );
}

/**
 * The strip while the Properties are out of sight: beside them it was the same fields twice, and forty pixels
 * less of page. With another tab in front, or the right column closed, it is what keeps the numbers at hand.
 */
export function ControlBar() {
  const open = usePanels((s) => s.right);
  const properties = useDock((s) => s.tab === "properties");
  return open && properties ? null : <ControlPanel />;
}

export function ControlPanel() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const summary = useMemo(() => (scene ? selectionSummary(seenScene(scene), selection) : null), [scene, selection]);
  const { t, tn } = useT();
  const writable = canWrite(useAccess((s) => s.role));
  // A table's cell is placed and sized by its table, in the properties.
  const cellsOnly = !!scene && selection.length > 0 && selection.every((id) => cellOf(scene, id) !== null);
  // Fields that take nothing are not shown: none with nothing selected, none for a cell. A group has no angle.
  const fields = !summary || cellsOnly ? [] : summary.kind === "group" ? BOX_FIELDS : FIELDS;
  // The X and Y of an object anchored in a text are the text's.
  const textPlaced = !!scene && selection.length > 0 && selection.every((id) => isAnchored(scene, id));

  // The scene a label drag started from: a group is stretched from there, not from its own preview.
  const scrubBase = useRef<SceneState | null>(null);

  function commit(field: (typeof FIELDS)[number], value: number) {
    const store = useScene.getState();
    if (store.selection.length === 0) return;
    store.beginGesture();
    store.endGesture(numericOps(store.selection, field, value));
  }
  function scrub(field: (typeof FIELDS)[number], value: number) {
    const store = useScene.getState();
    if (store.selection.length === 0) return;
    if (!store.gesture) {
      scrubBase.current = store.scene;
      store.beginGesture();
    }
    for (const op of numericOps(store.selection, field, value, scrubBase.current ?? undefined)) store.applyLocal(op);
  }
  function scrubEnd(field: (typeof FIELDS)[number], value: number) {
    const store = useScene.getState();
    if (!store.gesture) return;
    store.endGesture(numericOps(store.selection, field, value, scrubBase.current ?? undefined));
    scrubBase.current = null;
  }

  const kind = summary ? (summary.kind === MIXED ? t("Mixed") : t(KIND_LABELS[summary.kind as NodeLite["kind"]])) : null;
  const what = !summary ? t("Nothing selected") : summary.count > 1 ? tn("{n} objects", summary.count) : kind;
  // What is off the edge is announced by a fade on that side.
  const strip = useScrollFade<HTMLDivElement>([summary?.kind, summary?.count]);

  return (
    // The bar scrolls sideways on a narrow window.
    <div ref={strip.ref} style={strip.style} role="group" aria-label={t("Control")} className="relative flex h-10 shrink-0 items-center gap-2 overflow-x-auto border-b border-line bg-surface px-3">
      <span className="w-28 shrink-0 truncate text-[12px] font-medium text-fg-muted">{what}</span>
      {/* A link that cannot edit reads the geometry and the text settings: the same fields, attenuated and inert. */}
      <div className={"flex shrink-0 items-center gap-2" + (writable ? "" : " opacity-70")} {...(writable ? {} : { inert: "" })}>
      {fields.map((field) => {
        const v = summary![field.key as "x"]; // no fields without a selection
        return (
          <div key={field.key} className="w-[92px] shrink-0">
            <NumberField
              label={field.label}
              glyph={field.glyph}
              minValue={field.minValue}
              isDisabled={sizedByTable(scene, selection, field.key) || (textPlaced && (field.key === "x" || field.key === "y"))}
              value={v !== MIXED ? (v as number) : NaN}
              placeholder={v === MIXED ? t("Mixed") : undefined}
              onCommit={(n) => commit(field, n)}
              onScrub={(n) => scrub(field, n)}
              onScrubEnd={(n) => scrubEnd(field, n)}
            />
          </div>
        );
      })}
      {scene && summary && summary.kind === "text" && <TextControls scene={scene} ids={selection} />}
      </div>
    </div>
  );
}
