import { usingFinger } from "@/selection/finger";
import type { SceneState } from "@/store/types";
import { isPageRoot, isScreenNode } from "@/flow/screens";
import { META_KEYS } from "@/flow/meta";

// THE STARTER CHECKLIST: four steps that match the product's
// journey (Design · Flows · Try · Develop). It TICKS ITSELF OFF by looking at the
// document -- there is no "mark as done" to remember to press. What came ready-made is not ticked as the person's own
// work: in a template the first step is to change something, and drawing and connecting are not steps at all.

export type StepId = "edit" | "draw" | "connect" | "present" | "ship";

export interface ChecklistStep {
  id: StepId;
  /** `label` and `hint` are English and double as keys of the interface catalogs: the view translates them. */
  label: string;
  /** A line saying what to do and with which key. */
  hint: string;
  /** The words on the button that takes you to this step, for who does not know the key. */
  action?: string;
  done: boolean;
  /** Where the button leads when it is not the step itself: one screen cannot be connected, the second comes first. */
  goes?: StepId;
}

/**
 * What the document alone cannot say: whether the prototype was opened and whether
 * the code was taken out. It is remembered per document (docPrefs.ts).
 */
export interface ChecklistFlags {
  presented: boolean;
  shipped: boolean;
  given?: boolean;
  edited?: boolean;
}

/** The screens: the top-level frames of any page. */
export function screenNodes(scene: SceneState | null) {
  if (!scene) return [];
  return [...scene.nodes.values()].filter((n) => isScreenNode(n) && isPageRoot(scene, n));
}

export function checklistSteps(scene: SceneState | null, flags: ChecklistFlags): ChecklistStep[] {
  const screens = screenNodes(scene);
  const transitions = scene ? Object.keys(scene.transitions).length : 0;
  // "Ship" is done when the code has gone out (export event) OR
  // when every screen has left the "planned" state: it is the signal that the
  // work was delivered even if someone else did the export.
  const allImplemented = screens.length > 0 && screens.every((n) => (n.meta?.[META_KEYS.status] ?? "planned") !== "planned");
  const rest: ChecklistStep[] = [
    { id: "present", label: "Try", hint: "Go through the screens as a user would. The play button beside Share opens the prototype at any time.", action: "Try the prototype", done: flags.presented },
    { id: "ship", label: "Ship", hint: "Take the code home: Develop mode.", action: "Get the code", done: flags.shipped || allImplemented },
  ];
  if (flags.given) {
    return [{ id: "edit", label: "Edit", hint: usingFinger() ? "Tap a text twice to rewrite it. Select a button to change its words and its colour." : "Double-click a text to rewrite it. Select a button to change its words and its colour.", done: flags.edited === true }, ...rest];
  }
  return [
    { id: "draw", label: "Draw", hint: "A screen: key A, then drag on the board.", action: "Draw a screen", done: screens.length > 0 },
    screens.length === 1 && transitions === 0
      ? { id: "connect", label: "Connect", hint: "It takes two screens: draw the one this leads to.", action: "Draw another screen", done: false, goes: "draw" }
      : { id: "connect", label: "Connect", hint: "Join two screens with an arrow: key K.", action: "Connect screens", done: transitions > 0 },
    ...rest,
  ];
}

export function isChecklistComplete(steps: readonly ChecklistStep[]): boolean {
  return steps.every((s) => s.done);
}

/** Which card to show: the big one ("Where do you want to start?"), the compact one, or none. */
export function onboardingMode(scene: SceneState | null, dismissed: boolean, steps: readonly ChecklistStep[]): "empty" | "progress" | "none" {
  if (!scene || dismissed) return "none";
  // The big card only on a TRULY empty board: whoever imported an SVG or
  // drew a shape is already working, even without a screen.
  if (scene.nodes.size === 0) return "empty";
  return isChecklistComplete(steps) ? "none" : "progress";
}
