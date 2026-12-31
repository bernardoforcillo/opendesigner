import type { SceneState, TransitionLite } from "@/store/types";
import { isGestureTrigger } from "@/flow/prototype";

/**
 * Where a click on each element leads, for a file that knows links and no prototype (PDF, PowerPoint): one place an
 * element. The click comes before the other gestures, which a file does not have, and of several branches the first
 * is taken. What happens by itself, or from the keyboard, is nobody's link.
 */
export function clickTargets(scene: Pick<SceneState, "transitions">): Map<string, TransitionLite> {
  const rank = (t: TransitionLite) => (isGestureTrigger(t.trigger) && t.trigger !== "press" ? 1 : 0);
  const out = new Map<string, TransitionLite>();
  for (const t of Object.values(scene.transitions).sort((a, b) => rank(a) - rank(b) || (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : 1))) {
    if (t.elementId !== "" && t.trigger !== "auto" && t.trigger !== "key" && !out.has(t.elementId)) out.set(t.elementId, t);
  }
  return out;
}
