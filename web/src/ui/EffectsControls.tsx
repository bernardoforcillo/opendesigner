import { EffectStyleControls, NewEffectStyle } from "@features/editor/components/molecules/StyleControls";
import { useScene } from "@/store/store";
import { useT, type MessageKey } from "@/i18n";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { common } from "@/store/common";
import { BLEND_MODES, type BlendModeLite, type NodeLite } from "@/store/types";
import { cls, IconButton, Section } from "@/ui/ds";
import { EffectsFxControls } from "@/ui/EffectsFxControls";
import { ColorField, rgbToHex } from "@/ui/fields/ColorField";
import { NumberField } from "@/ui/fields/NumberField";
import { effectsIntoStyles, withDrawnEffects } from "@/ui/styleOps";
import {
  addShadowOps, backgroundBlurOf, backgroundBlurOps, blendModeOps, blurOf, blurOps, editShadowOps, removeEffectOps,
  shadowsOf,
} from "@/ui/effectOps";

// The blend modes' names as catalog keys (the English text); the view translates them at render.
// The plain "Screen" is an app screen, so the mode's key carries its context (docs/localization.md).
export const BLEND_LABELS: Record<BlendModeLite, MessageKey> = {
  multiply: "Multiply", screen: "Screen|blend mode", overlay: "Overlay", darken: "Darken", lighten: "Lighten",
  "color-dodge": "Color dodge", "color-burn": "Color burn", "hard-light": "Hard light", "soft-light": "Soft light",
  difference: "Difference", exclusion: "Exclusion", hue: "Hue", saturation: "Saturation", color: "Color", luminosity: "Luminosity",
};

/** The effects with a control of their own; any other sits under "More effects". */
const COMMON: ReadonlySet<string> = new Set(["dropShadow", "innerShadow", "layerBlur", "backgroundBlur"]);

const lookup = (id: string) => {
  const { scene } = useScene.getState();
  return withDrawnEffects(scene, scene?.nodes.at(id));
};

/**
 * The EFFECTS section: any number of shadows (drop and inner), the layer blur,
 * the background blur and the blend mode of the selected node. It does not
 * know gestures: it emits ops through `run`, the same `runGesture` as the
 * panel, so every change is ONE undo step.
 */
export function EffectsControls({ run: runOps }: { run: (build: (ids: readonly string[]) => Op[]) => void }) {
  const run = (build: (ids: readonly string[]) => Op[]) => runOps((ids) => effectsIntoStyles(useScene.getState().scene, build(ids)));
  // Selectors that return stable primitives/references: the panel
  // redraws only when the first selected node's effects change.
  const own = useScene((s) => (s.selection[0] ? s.scene?.nodes.at(s.selection[0]) : undefined));
  // The effects it is drawn with: a style's, when it has one.
  const style = useScene((s) => (own?.effectStyleId ? s.scene?.effectStyles[own.effectStyleId] : undefined));
  const first = own && style ? { ...own, effects: style.effects } : own;
  const shadows = shadowsOf(first);
  const blur = blurOf(first);
  const backdrop = backgroundBlurOf(first);
  const usesMore = Boolean(first?.effects?.some((e) => !COMMON.has(e.kind)));
  const { t } = useT();
  // The first layer decides which effects are listed; each field says what all of them have, or Mixed.
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const all = selection.flatMap((id) => withDrawnEffects(scene, scene?.nodes.at(id)) ?? []);
  const shown = (v: number | undefined) => ({ value: v ?? NaN, placeholder: v === undefined ? t("Mixed") : undefined });
  const number = (of: (n: NodeLite) => number) => shown(common(all, of));
  // The shadow at the same place in each layer that has one there: those are the ones an edit reaches.
  const shadowsAt = (index: number) => all.flatMap((n) => shadowsOf(n).filter((s) => s.index === index).map((s) => s.shadow));
  const ofShadow = (index: number, of: (s: ReturnType<typeof shadowsAt>[number]) => number) => shown(common(shadowsAt(index), of));
  const blend = common(all, (n) => n.blendMode ?? "");

  return (
    <Section
      title="Effects"
      defaultOpen={shadows.length > 0 || Boolean(blur) || Boolean(backdrop) || usesMore || Boolean(first?.blendMode)}
      actions={
        <>
          <NewEffectStyle />
          <button
            type="button"
            className="h-6 rounded px-1.5 text-[11px] text-fg-subtle hover:bg-surface-3"
            onClick={() => run((ids) => addShadowOps(ids, lookup, "innerShadow"))}
          >
            {t("+ Inner")}
          </button>
          <IconButton icon="plus" label="Add shadow" size={24} onPress={() => run((ids) => addShadowOps(ids, lookup, "dropShadow"))} />
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <EffectStyleControls />
        {shadows.map(({ index, shadow }) => (
          // A shadow card: a thin-bordered box with its name and the trash can,
          // like a list row in a design editor.
          <div key={index} className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
            <div className="flex h-6 items-center justify-between">
              <span className="text-[12px] font-medium text-fg">{shadow.kind === "innerShadow" ? t("Inner shadow") : t("Drop shadow")}</span>
              <IconButton
                icon="trash" label={shadows.length > 1 ? t("Remove shadow {n}", { n: index + 1 }) : t("Remove shadow")} size={24}
                onPress={() => run((ids) => removeEffectOps(ids, lookup, index))}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField
                label="X" {...ofShadow(index, (s) => s.offsetX)}
                onCommit={(v) => run((ids) => editShadowOps(ids, lookup, index, { offsetX: v }))}
              />
              <NumberField
                label="Y" {...ofShadow(index, (s) => s.offsetY)}
                onCommit={(v) => run((ids) => editShadowOps(ids, lookup, index, { offsetY: v }))}
              />
              <NumberField
                label="Blur" {...ofShadow(index, (s) => s.blur)} minValue={0}
                onCommit={(v) => run((ids) => editShadowOps(ids, lookup, index, { blur: v }))}
              />
              <NumberField
                label="Shadow opacity" glyph="α" suffix="%" {...ofShadow(index, (s) => Math.round(s.color.a * 100))} minValue={0}
                onCommit={(v) => run((ids) => editShadowOps(ids, lookup, index, { alpha: v / 100 }))}
              />
            </div>
            <ColorField
              label="Shadow color" placeholder={t("Mixed")}
              value={common(shadowsAt(index), (s) => rgbToHex(s.color)) === undefined ? null : shadow.color}
              onCommit={(rgb) => run((ids) => editShadowOps(ids, lookup, index, { rgb }))}
            />
          </div>
        ))}
        <NumberField
          label="Layer blur" {...number((n) => blurOf(n)?.radius ?? 0)} minValue={0}
          onCommit={(v) => run((ids) => blurOps(ids, lookup, v))}
        />
        <NumberField
          label="Background blur" {...number((n) => backgroundBlurOf(n)?.radius ?? 0)} minValue={0}
          onCommit={(v) => run((ids) => backgroundBlurOps(ids, lookup, v))}
        />
        <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
          <span className="w-16 shrink-0">{t("Blend")}</span>
          <select
            aria-label={t("Blend mode")}
            className={cls.select}
            value={blend ?? "mixed"}
            onChange={(e) => run((ids) => blendModeOps(ids, lookup, (e.target.value || undefined) as BlendModeLite | undefined))}
          >
            {blend === undefined && <option value="mixed" disabled>{t("Mixed")}</option>}
            <option value="">{t("Normal")}</option>
            {BLEND_MODES.map((m) => (
              <option key={m} value={m}>{t(BLEND_LABELS[m])}</option>
            ))}
          </select>
        </label>
        {/* The rarer ones, four boxes under every shadow. Open from the start when one is in use, so nothing in force
            is hidden (as "More type options" does). */}
        <details key={own?.id} className="group" open={usesMore || undefined}>
          <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md py-1 text-[12px] text-fg-muted outline-none hover:text-fg focus-visible:shadow-[var(--ring)] [&::-webkit-details-marker]:hidden">
            <span className="inline-block transition-transform group-open:rotate-90">›</span> {t("More effects")}
          </summary>
          <div className="mt-1.5 flex flex-col gap-2">
            <EffectsFxControls run={run} />
          </div>
        </details>
      </div>
    </Section>
  );
}
