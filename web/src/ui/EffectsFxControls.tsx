import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { common } from "@/store/common";
import type { NodeLite, NoiseModeLite } from "@/store/types";
import { cls } from "@/ui/ds";
import { ColorField, rgbToHex, type RgbLite } from "@/ui/fields/ColorField";
import { NumberField } from "@/ui/fields/NumberField";
import { withDrawnEffects } from "@/ui/styleOps";
import {
  DEFAULT_NOISE, RAMP_DIRECTIONS, fxOf, glassOps, noiseOps, progressiveOf, progressiveOps, progressiveTargetOps, rampDirectionOf, textureOps,
  type RampDirection,
} from "@/ui/effectFxOps";

const lookup = (id: string) => {
  const { scene } = useScene.getState();
  return withDrawnEffects(scene, scene?.nodes.at(id));
};

type Run = (build: (ids: readonly string[]) => Op[]) => void;

const pct = (v: number) => Math.round(v * 100);

/**
 * Progressive blur, noise, texture and glass of the selected node (docs/effects.md). Part of
 * the Effects section; like the rest, every change is ONE undo step through `run`.
 */
export function EffectsFxControls({ run }: { run: Run }) {
  // NumberField and ColorField translate their own label; options and text nodes are translated here.
  const { t } = useT();
  const own = useScene((s) => (s.selection[0] ? s.scene?.nodes.at(s.selection[0]) : undefined));
  // The effects it is drawn with: a style's, when it has one.
  const style = useScene((s) => (own?.effectStyleId ? s.scene?.effectStyles[own.effectStyleId] : undefined));
  const first = own && style ? { ...own, effects: style.effects } : own;
  const layerRamp = progressiveOf(first, false);
  const backdropRamp = progressiveOf(first, true);
  // The panel shows one ramp at a time: the layer's if there is one, else the backdrop's.
  const ramp = layerRamp ?? backdropRamp;
  const rampBackground = layerRamp ? false : backdropRamp ? true : false;
  const noise = fxOf(first, "noise");
  const texture = fxOf(first, "texture");
  const glass = fxOf(first, "glass");

  // As in EffectsControls: the first layer decides what is listed, each field says what all of them have, or Mixed.
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const all = selection.flatMap((id) => withDrawnEffects(scene, scene?.nodes.at(id)) ?? []);
  const ramps = all.flatMap((n) => progressiveOf(n, rampBackground) ?? []);
  const noises = all.flatMap((n) => fxOf(n, "noise") ?? []);
  const textures = all.flatMap((n) => fxOf(n, "texture") ?? []);
  const glasses = all.flatMap((n) => fxOf(n, "glass") ?? []);
  const number = <E,>(items: readonly E[], of: (e: E) => number) => {
    const v = common(items, of);
    return { value: v ?? NaN, placeholder: v === undefined ? t("Mixed") : undefined };
  };
  const color = <E,>(items: readonly E[], of: (e: E) => RgbLite) => ({
    value: common(items, (e) => rgbToHex(of(e))) === undefined ? null : of(items[0]!), placeholder: t("Mixed"),
  });
  const check = (kind: "texture" | "glass") => {
    const v = common(all, (n) => fxOf(n, kind) !== undefined);
    return { checked: v === true, ref: (el: HTMLInputElement | null) => { if (el) el.indeterminate = v === undefined; } };
  };
  const target = common(all, (n) => (progressiveOf(n, false) ? "layer" : progressiveOf(n, true) ? "background" : ""));
  const mode = common(all, (n) => fxOf(n, "noise")?.mode ?? "");
  const direction = common(ramps, rampDirectionOf);
  // A detail of an effect is written on the layers that have it: a grain typed for one gave noise to the others.
  const runOn = (has: (n: NodeLite | undefined) => unknown): Run => (build) => run((ids) => build(ids.filter((id) => has(lookup(id)))));
  const onRamp = runOn((n) => progressiveOf(n, rampBackground));
  const onNoise = runOn((n) => fxOf(n, "noise"));
  const onTexture = runOn((n) => fxOf(n, "texture"));
  const onGlass = runOn((n) => fxOf(n, "glass"));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <select
          aria-label={t("Progressive blur")}
          className={cls.select}
          value={target ?? "mixed"}
          // Switching the target moves the ramp (same values) in one step.
          onChange={(e) => run((ids) => progressiveTargetOps(ids, lookup, (e.target.value || "none") as "none" | "layer" | "background"))}
        >
          {target === undefined && <option value="mixed" disabled>{t("Mixed")}</option>}
          <option value="">{t("No progressive blur")}</option>
          <option value="layer">{t("Progressive layer blur")}</option>
          <option value="background">{t("Progressive background blur")}</option>
        </select>
        {ramp && (
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Start" {...number(ramps, (r) => r.startRadius)} minValue={0}
              onCommit={(v) => onRamp((ids) => progressiveOps(ids, lookup, rampBackground, { startRadius: v }))} />
            <NumberField label="End" {...number(ramps, (r) => r.endRadius)} minValue={0}
              onCommit={(v) => onRamp((ids) => progressiveOps(ids, lookup, rampBackground, { endRadius: v }))} />
            <select aria-label={t("Blur direction")} className={`${cls.select} col-span-2`} value={direction ?? "mixed"}
              onChange={(e) => {
                const d = RAMP_DIRECTIONS[e.target.value as RampDirection];
                if (d) onRamp((ids) => progressiveOps(ids, lookup, rampBackground, d));
              }}>
              {direction === undefined && <option value="mixed" disabled>{t("Mixed")}</option>}
              {direction === "custom" && <option value="custom" disabled>{t("Custom")}</option>}
              <option value="down">{t("Top to bottom")}</option>
              <option value="up">{t("Bottom to top")}</option>
              <option value="right">{t("Left to right")}</option>
              <option value="left">{t("Right to left")}</option>
            </select>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <select
          aria-label={t("Noise")}
          className={cls.select}
          value={mode ?? "mixed"}
          onChange={(e) => run((ids) => e.target.value === ""
            ? noiseOps(ids, lookup, { enabled: false })
            : noiseOps(ids, lookup, { mode: e.target.value as NoiseModeLite }))}
        >
          {mode === undefined && <option value="mixed" disabled>{t("Mixed")}</option>}
          <option value="">{t("No noise")}</option>
          <option value="mono">{t("Mono noise")}</option>
          <option value="duo">{t("Duo noise")}</option>
          <option value="multi">{t("Multi noise")}</option>
        </select>
        {noise && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField label="Grain" {...number(noises, (e) => e.size)} minValue={0}
                onCommit={(v) => onNoise((ids) => noiseOps(ids, lookup, { size: v }))} />
              <NumberField label="Density" glyph="%" suffix="%" {...number(noises, (e) => pct(e.density))} minValue={0}
                onCommit={(v) => onNoise((ids) => noiseOps(ids, lookup, { density: v / 100 }))} />
              <NumberField label="Noise opacity" glyph="α" suffix="%" {...number(noises, (e) => pct(e.opacity))} minValue={0}
                onCommit={(v) => onNoise((ids) => noiseOps(ids, lookup, { opacity: v / 100 }))} />
              <NumberField label="Seed" {...number(noises, (e) => e.seed)} minValue={0}
                onCommit={(v) => onNoise((ids) => noiseOps(ids, lookup, { seed: Math.max(0, Math.round(v)) }))} />
            </div>
            {noise.mode === "duo" && (
              <>
                <ColorField label="Noise color" {...color(noises, (e) => e.color)}
                  onCommit={(rgb) => onNoise((ids) => noiseOps(ids, lookup, { color: { ...rgb, a: 1 } }))} />
                <ColorField label="Noise color 2" {...color(noises, (e) => e.color2 ?? DEFAULT_NOISE.color2)}
                  onCommit={(rgb) => onNoise((ids) => noiseOps(ids, lookup, { color2: { ...rgb, a: 1 } }))} />
              </>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
          <input type="checkbox" aria-label={t("Texture")} {...check("texture")}
            onChange={(e) => run((ids) => textureOps(ids, lookup, { enabled: e.target.checked }))} />
          {t("Texture")}
        </label>
        {texture && (
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Texture scale" {...number(textures, (e) => e.scale)} minValue={0}
              onCommit={(v) => onTexture((ids) => textureOps(ids, lookup, { scale: v }))} />
            <NumberField label="Texture intensity" suffix="%" {...number(textures, (e) => pct(e.intensity))} minValue={0}
              onCommit={(v) => onTexture((ids) => textureOps(ids, lookup, { intensity: v / 100 }))} />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
          <input type="checkbox" aria-label={t("Glass")} {...check("glass")}
            onChange={(e) => run((ids) => glassOps(ids, lookup, { enabled: e.target.checked }))} />
          {t("Glass")}
        </label>
        {glass && (
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Frost" {...number(glasses, (e) => e.frost)} minValue={0}
              onCommit={(v) => onGlass((ids) => glassOps(ids, lookup, { frost: v }))} />
            <NumberField label="Light|glass effect" suffix="%" {...number(glasses, (e) => pct(e.light))} minValue={0}
              onCommit={(v) => onGlass((ids) => glassOps(ids, lookup, { light: v / 100 }))} />
            <NumberField label="Light angle" suffix="°" {...number(glasses, (e) => e.lightAngle)}
              onCommit={(v) => onGlass((ids) => glassOps(ids, lookup, { lightAngle: v }))} />
            <NumberField label="Grain" suffix="%" {...number(glasses, (e) => pct(e.noise))} minValue={0}
              onCommit={(v) => onGlass((ids) => glassOps(ids, lookup, { noise: v / 100 }))} />
          </div>
        )}
      </div>
    </div>
  );
}
