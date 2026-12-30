import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { NoiseModeLite } from "@/store/types";
import { cls } from "@/ui/ds";
import { ColorField } from "@/ui/fields/ColorField";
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

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <select
          aria-label={t("Progressive blur")}
          className={cls.select}
          value={ramp ? (rampBackground ? "background" : "layer") : ""}
          // Switching the target moves the ramp (same values) in one step.
          onChange={(e) => run((ids) => progressiveTargetOps(ids, lookup, (e.target.value || "none") as "none" | "layer" | "background"))}
        >
          <option value="">{t("No progressive blur")}</option>
          <option value="layer">{t("Progressive layer blur")}</option>
          <option value="background">{t("Progressive background blur")}</option>
        </select>
        {ramp && (
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Start" value={ramp.startRadius} minValue={0}
              onCommit={(v) => run((ids) => progressiveOps(ids, lookup, rampBackground, { startRadius: v }))} />
            <NumberField label="End" value={ramp.endRadius} minValue={0}
              onCommit={(v) => run((ids) => progressiveOps(ids, lookup, rampBackground, { endRadius: v }))} />
            <select aria-label={t("Blur direction")} className={`${cls.select} col-span-2`} value={rampDirectionOf(ramp)}
              onChange={(e) => {
                const d = RAMP_DIRECTIONS[e.target.value as RampDirection];
                if (d) run((ids) => progressiveOps(ids, lookup, rampBackground, d));
              }}>
              {rampDirectionOf(ramp) === "custom" && <option value="custom" disabled>{t("Custom")}</option>}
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
          value={noise?.mode ?? ""}
          onChange={(e) => run((ids) => e.target.value === ""
            ? noiseOps(ids, lookup, { enabled: false })
            : noiseOps(ids, lookup, { mode: e.target.value as NoiseModeLite }))}
        >
          <option value="">{t("No noise")}</option>
          <option value="mono">{t("Mono noise")}</option>
          <option value="duo">{t("Duo noise")}</option>
          <option value="multi">{t("Multi noise")}</option>
        </select>
        {noise && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField label="Grain" value={noise.size} minValue={0}
                onCommit={(v) => run((ids) => noiseOps(ids, lookup, { size: v }))} />
              <NumberField label="Density" glyph="%" suffix="%" value={pct(noise.density)} minValue={0}
                onCommit={(v) => run((ids) => noiseOps(ids, lookup, { density: v / 100 }))} />
              <NumberField label="Noise opacity" glyph="α" suffix="%" value={pct(noise.opacity)} minValue={0}
                onCommit={(v) => run((ids) => noiseOps(ids, lookup, { opacity: v / 100 }))} />
              <NumberField label="Seed" value={noise.seed} minValue={0}
                onCommit={(v) => run((ids) => noiseOps(ids, lookup, { seed: Math.max(0, Math.round(v)) }))} />
            </div>
            {noise.mode === "duo" && (
              <>
                <ColorField label="Noise color" value={noise.color}
                  onCommit={(rgb) => run((ids) => noiseOps(ids, lookup, { color: { ...rgb, a: 1 } }))} />
                <ColorField label="Noise color 2" value={noise.color2 ?? DEFAULT_NOISE.color2}
                  onCommit={(rgb) => run((ids) => noiseOps(ids, lookup, { color2: { ...rgb, a: 1 } }))} />
              </>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
          <input type="checkbox" aria-label={t("Texture")} checked={texture !== undefined}
            onChange={(e) => run((ids) => textureOps(ids, lookup, { enabled: e.target.checked }))} />
          {t("Texture")}
        </label>
        {texture && (
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Texture scale" value={texture.scale} minValue={0}
              onCommit={(v) => run((ids) => textureOps(ids, lookup, { scale: v }))} />
            <NumberField label="Texture intensity" suffix="%" value={pct(texture.intensity)} minValue={0}
              onCommit={(v) => run((ids) => textureOps(ids, lookup, { intensity: v / 100 }))} />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
        <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
          <input type="checkbox" aria-label={t("Glass")} checked={glass !== undefined}
            onChange={(e) => run((ids) => glassOps(ids, lookup, { enabled: e.target.checked }))} />
          {t("Glass")}
        </label>
        {glass && (
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Frost" value={glass.frost} minValue={0}
              onCommit={(v) => run((ids) => glassOps(ids, lookup, { frost: v }))} />
            <NumberField label="Light|glass effect" suffix="%" value={pct(glass.light)} minValue={0}
              onCommit={(v) => run((ids) => glassOps(ids, lookup, { light: v / 100 }))} />
            <NumberField label="Light angle" suffix="°" value={glass.lightAngle}
              onCommit={(v) => run((ids) => glassOps(ids, lookup, { lightAngle: v }))} />
            <NumberField label="Grain" suffix="%" value={pct(glass.noise)} minValue={0}
              onCommit={(v) => run((ids) => glassOps(ids, lookup, { noise: v / 100 }))} />
          </div>
        )}
      </div>
    </div>
  );
}
