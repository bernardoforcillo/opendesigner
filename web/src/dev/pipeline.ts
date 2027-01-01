import type { SceneState } from "@/store/types";
import type { EditorMode } from "@/store/flowUi";
import type { MessageRef } from "@/i18n/core";

// THE PIPELINE: Draw · Connect · Try · Ship. Four steps, each
// "done" or not, DEDUCED from the document -- nobody ticks them by hand, so they cannot
// lie:
//   Draw    = there is at least one screen;
//   Connect = at least one flow has at least one transition;
//   Try     = the prototype has been opened at least once (a habit, per
//             document, in localStorage: dev/presented.ts);
//   Ship    = there are screens and no blockers in the checklist.
// `label` and `hint` are English and double as catalog keys: the view translates `label` as it
// is and `hint` through `hintMsg` (the template and its count).
// Pure: app state -> steps. The click is handled by the view (ui/dev/PipelineStepper).

export type StepId = "draw" | "connect" | "try" | "ship";

export interface PipelineStep {
  id: StepId;
  label: string;
  done: boolean;
  /** The "current" step = the first not done (where it makes sense to work). */
  current: boolean;
  /** Why it is not done, in a few words (tooltip). */
  hint: string;
  /** `hint` as a template of the interface catalogs with its values; `hint` is the English text. */
  hintMsg: MessageRef;
  /** The mode in which this step is worked on. */
  mode: EditorMode;
}

export interface PipelineInput {
  scene: SceneState | null;
  screens: number;
  blockers: number;
  presented: boolean;
}

export function pipelineSteps({ scene, screens, blockers, presented }: PipelineInput): PipelineStep[] {
  const connected = !!scene && Object.keys(scene.flows).length > 0 && Object.keys(scene.transitions).length > 0;
  const draw = screens > 0;
  const counted = (key: string, n: number): MessageRef => ({ key, args: { n }, plural: true });
  const plain = (key: string) => ({ hint: key, hintMsg: { key } });
  const raw: Omit<PipelineStep, "current">[] = [
    {
      id: "draw", label: "Draw", done: draw, mode: "design",
      ...(draw ? { hint: `${screens} screens`, hintMsg: counted("{n} screens", screens) } : plain("Draw at least one screen (a frame)")),
    },
    { id: "connect", label: "Connect", done: connected, mode: "flows", ...plain(connected ? "flows connected" : "Connect the screens with arrows") },
    { id: "try", label: "Try", done: presented, mode: "flows", ...plain(presented ? "prototype tried" : "Open the prototype with the play button") },
    {
      id: "ship", label: "Ship", done: draw && blockers === 0, mode: "dev",
      ...(!draw ? plain("Screens needed") : blockers === 0 ? plain("ready for export")
        : { hint: `${blockers} blockers to fix`, hintMsg: counted("{n} blockers to fix", blockers) }),
    },
  ];
  const firstTodo = raw.findIndex((s) => !s.done);
  return raw.map((s, i) => ({ ...s, current: i === firstTodo }));
}
