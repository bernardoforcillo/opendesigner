import type { SceneState } from "@/store/types";
import { screenName } from "@/flow/screens";
import type { MessageKey, Translator } from "@/i18n";

// The words the Flows panel, the canvas and Develop share: said once, or the same step reads "Clic" in the list and
// "click" on its arrow.

// The label tables hold catalog keys (the English text): the view translates them at render.
export const TRIGGER_LABELS: Record<string, MessageKey> = {
  click: "Click", hover: "Hover", press: "Press", drag: "Drag", scroll: "Scroll",
  submit: "Form submit",
  auto: "Automatic",
  key: "Key",
  back: "Back",
};

/** What a problem found by the server says about itself. */
export interface IssueLike { kind: string; nodeId: string; transitionId: string; message: string }

// The server writes a problem's sentence in English, with the names inside it. In another language the
// sentence is written here from the kind and the document; the press still goes to the step it speaks of.
const ISSUE_SENTENCES: Record<string, MessageKey> = {
  no_start: "This flow has steps but no start screen.",
  unreachable: "Screen “{screen}” cannot be reached from the start screen.",
  dead_end: "Screen “{screen}” is a dead end: it has no exit and its type is not “End”.",
  ambiguous: "Two steps leave “{screen}” with the same trigger: it is unclear which one fires.",
  empty: "This flow has no transitions.",
  else_orphan: "An else leaves “{screen}”, but no other step has the same trigger: it is the else of nothing.",
  shadowed: "A step leaving “{screen}” can never fire: an earlier branch of the chain always wins.",
};

export function issueSentence(scene: SceneState, i: IssueLike, tr: Translator): string {
  const key = ISSUE_SENTENCES[i.kind];
  const from = i.nodeId || scene.transitions[i.transitionId]?.fromId || "";
  if (tr.lang === "en" || !key || (key.includes("{screen}") && !scene.nodes.has(from))) return i.message;
  return tr.t(key, { screen: tr.tx(screenName(scene, from)) });
}
