import { useScene } from "@/store/store";
import { useT, type MessageKey } from "@/i18n";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { WidthPointLite } from "@/store/types";
import { WIDTH_PRESETS, presetNameOf } from "@/vector/widthProfile";
import { addWidthPointInGap, profileOf, removeWidthPoint, setWidthPoint, setWidthProfileOps, widthStrokeOf } from "@/vector/widthEdit";
import { cls } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";

const lookup = (id: string) => useScene.getState().scene?.nodes.at(id);
type Run = (build: (ids: readonly string[]) => Op[]) => void;

// The option labels are catalog keys (the English text): the view translates them at render.
export const PRESETS: { value: string; label: MessageKey }[] = [
  { value: "uniform", label: "Uniform" },
  { value: "taper", label: "Thick to thin" },
  { value: "taper-start", label: "Thin to thick" },
  { value: "lens", label: "Lens" },
  { value: "bulge", label: "Bulge" },
  { value: "pinch", label: "Pinch" },
  { value: "brush", label: "Brush" },
];

const ROW = "grid grid-cols-[1fr_1fr_1fr_28px] items-end gap-1.5";
const BTN = "h-7 rounded-md border border-line bg-surface px-2 text-[12px] text-fg-muted outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)]";

/**
 * Variable width of a vector's stroke (docs/vector.md): a preset and the width points (position along the
 * path, left and right width as a percentage of the stroke). Renders nothing for other nodes or a vector
 * without a stroke. Every change is ONE undo step through `run`. The Variable width tool (W) edits the same
 * points on the canvas.
 */
export function WidthControls({ run }: { run: Run }) {
  const n = useScene((s) => (s.selection.length === 1 && s.selection[0] ? s.scene?.nodes.at(s.selection[0]) : undefined));
  const { t } = useT();
  if (!n || n.kind !== "vector" || !widthStrokeOf(n)) return null;
  const profile = profileOf(n);
  const name = presetNameOf(profile);
  const write = (next: readonly WidthPointLite[]) => run((ids) => ids.flatMap((id) => {
    const node = lookup(id);
    return node ? setWidthProfileOps(node, next) : [];
  }));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium text-fg-muted">{t("Variable width")}</span>
        <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
        <span className="w-16 shrink-0">{t("Profile")}</span>
        <select aria-label={t("Width profile")} className={cls.select} value={name} onChange={(e) => write(WIDTH_PRESETS[e.target.value] ?? [])}>
          {name === "custom" && <option value="custom">{t("Custom")}</option>}
          {PRESETS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
        </select>
      </label>
      {/* The names stand once, over the columns: inside fields this narrow they were cut to a letter. Each field keeps
          its own for a screen reader, and the % is the handle that drags the value, as ° is for the rotation. */}
      {profile.length > 0 && (
        <div aria-hidden="true" className={`${ROW} text-[11px] text-fg-subtle`}>
          <span className="truncate">{t("Position")}</span><span className="truncate">{t("Left")}</span><span className="truncate">{t("Right")}</span><span />
        </div>
      )}
      {profile.map((p, i) => (
        <div key={i} className={ROW}>
          <NumberField
            label="Position" glyph="%" minValue={0} value={Math.round(p.position * 1000) / 10}
            onCommit={(v) => write(setWidthPoint(profile, i, { position: Math.min(100, v) / 100 }))}
          />
          <NumberField
            label="Left" glyph="%" minValue={0} value={Math.round(p.left * 100)}
            onCommit={(v) => write(setWidthPoint(profile, i, { left: v / 100 }))}
          />
          <NumberField
            label="Right" glyph="%" minValue={0} value={Math.round(p.right * 100)}
            onCommit={(v) => write(setWidthPoint(profile, i, { right: v / 100 }))}
          />
          <button type="button" className={BTN} aria-label={t("Remove width point {n}", { n: i + 1 })} onClick={() => write(removeWidthPoint(profile, i))}>×</button>
        </div>
      ))}
      <button
        type="button" className={BTN}
        onClick={() => {
          const added = addWidthPointInGap(profile);
          if (added) write(added.profile);
        }}
      >
        {t("Add width point")}
      </button>
  </div>
  );
}
