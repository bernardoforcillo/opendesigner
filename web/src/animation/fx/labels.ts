import type { MessageKey } from "@/i18n";

// WHICH EFFECTCRAFT LABELS ARE TRANSLATED (docs/localization.md). The catalog has some three hundred effects
// and seven hundred parameter labels, so only what is shared is in the interface catalogs: the categories
// (every one of them, see the test) and the parameter labels listed here, the ones many effects have in common.
// A label that is not listed shows as written, as effect names do: looking every label up would translate
// "Center" as the alignment and "Spread" as a page spread, because the key is the English text.

export type Tx = (key: string, vars?: Record<string, string | number>) => string;

const PARAM_KEYS: ReadonlySet<string> = new Set<MessageKey>([
  "Opacity", "Amount", "Saturation", "Radius", "Seed", "Blend With Original", "Direction", "Feather", "Size",
  "Threshold", "Phase", "Invert", "Contrast", "Softness", "Scale", "Completion", "Center X", "Center Y",
  "Transition Completion", "Rotation", "Random Seed", "Angle", "Tolerance", "Smoothness", "Evolution", "Zoom",
  "Width", "Height", "Shine", "Offset", "Light Intensity", "Intensity", "Frame Rate", "Brightness", "Wave Height",
  "Tilt", "Strength", "Hue", "Gravity", "Edge Softness", "Color (hue)", "Brush Size", "Thickness", "Speed",
  "Density", "Time",
  // the text and file fields of the effects that have them
  "Text", "Font", "Strokes",
]);

/** A parameter's label in the language of `tx`: translated when it is one of the shared ones, else as written. */
export function fxParamLabel(label: string, tx: Tx): string {
  return PARAM_KEYS.has(label) ? tx(label) : label;
}
