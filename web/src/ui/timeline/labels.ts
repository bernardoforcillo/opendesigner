import type { MessageKey } from "@/i18n";

// The English labels of the animation model's closed sets. The trigger tables hold catalog keys
// (the English text): the view translates them at render.

export const TRIGGER_LABELS: Record<string, MessageKey> = {
  enter: "Enter",
  hover: "Hover",
  tap: "Tap",
  loop: "Loop",
  manual: "Manual",
};

export const TRIGGER_HINTS: Record<string, MessageKey> = {
  enter: "Starts when the screen appears",
  hover: "Plays while the pointer is on the target, and stops when it leaves",
  tap: "Plays while the target is held down, and stops on release",
  loop: "Like enter, but never ends",
  manual: "Started by code",
};

export const EASING_LABELS: Record<string, string> = {
  linear: "Linear",
  easeIn: "Ease in",
  easeOut: "Ease out",
  easeInOut: "Ease in-out",
  spring: "Spring",
  custom: "Curve…",
};
