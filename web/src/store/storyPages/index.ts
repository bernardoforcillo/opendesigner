import { nextOf, storyFrameEnds } from "@/store/threads";
import type { NodeLite, SceneState } from "@/store/types";
import { resolveScene } from "@/store/variables";

// THE PAGE A WORD IS ON. A story lives whole in its first frame, whose page is not the page of what flows on: the
// contents of a novel placed as one text gave every chapter the number of the first.

/** The page of the character `at` of `content`, the text of `node` without its hidden conditions; null: the node's own page. */
export type PageAt = (node: NodeLite, content: string, at: number) => string | null;

export function pageAtOf(scene: SceneState): PageAt {
  const pages = new Set(scene.pages.map((p) => p.id));
  const held = new Map<string, { end: number; page: string | null }[]>();
  const pageOf = (id: string): string | null => {
    // A column of a frame is drawn as a node of its own, "<frame>#c2": the document has the frame.
    let n = scene.nodes.get(id) ?? scene.nodes.get(id.split("#c")[0]!);
    for (let i = 0; n && i < 1000; i++) { if (pages.has(n.parentId)) return n.parentId; n = scene.nodes.get(n.parentId); }
    return null;
  };
  return (node, content, at) => {
    if (!nextOf(scene, node)) return null;
    let frames = held.get(node.id);
    if (!frames) {
      frames = storyFrameEnds(resolveScene(scene), node.id, content).map((f) => ({ end: f.end, page: pageOf(f.id) }));
      held.set(node.id, frames);
    }
    return (frames.find((f) => f.end > at) ?? frames.at(-1))?.page ?? null;
  };
}
