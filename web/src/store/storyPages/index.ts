import { nextOf, storyFrameEnds } from "@/store/threads";
import { destinationsOf, headingsOf, referenceText, type Heading } from "@/store/textTokens";
import type { NodeLite, SceneState } from "@/store/types";

// THE PAGE A WORD IS ON. A story lives whole in its first frame, whose page is not the page of what flows on: the
// contents of a novel placed as one text gave every chapter the number of the first, and so did a "see page" and the
// chapter title at the top of the pages. Only the scene as it is drawn (store/variables.ts::resolveScene) knows.

/** The page of the character `at` of `content`, the text of `node` without its hidden conditions; null: the node's own page. */
export type PageAt = (node: NodeLite, content: string, at: number) => string | null;

/** What had to be found out from a first drawing: the headings, and the page of each text anchor, where they really are. */
export interface Placed { headings: readonly Heading[]; anchors: ReadonlyMap<string, string> }

/** Where what each frame of the story `headId` holds ends in `content` (see storyFrameEnds). `drawn`: `scene` resolved. */
export function frameEndsOf(scene: SceneState, drawn: SceneState, headId: string, content: string): { id: string; end: number }[] {
  return storyFrameEnds(drawn, headId, content, content.includes("[>") ? referenceText(drawn.placed ? { ...scene, placed: drawn.placed } : scene) : undefined);
}

/** `drawn`: `scene` resolved, asked for only when a story runs on. */
export function pageAtOf(scene: SceneState, drawn: () => SceneState): PageAt {
  const pages = new Set(scene.pages.map((p) => p.id));
  const held = new Map<string, { end: number; page: string | null }[]>();
  const pageOf = (id: string): string | null => {
    // A column of a frame is drawn as a node of its own, "<frame>#c2": the document has the frame.
    let n = scene.nodes.get(id) ?? scene.nodes.get(id.split("#c")[0]!);
    for (let i = 0; n && i < 1000; i++) { if (pages.has(n.parentId)) return n.parentId; n = scene.nodes.get(n.parentId); }
    return null;
  };
  return (node, content, at) => {
    // The first word is on the first frame, when that holds any: most chapters are a story of their own.
    if (!nextOf(scene, node) || (at === 0 && drawn().nodes.get(node.id)?.text?.content.trim())) return null;
    let frames = held.get(node.id);
    if (!frames) {
      frames = frameEndsOf(scene, drawn(), node.id, content).map((f) => ({ end: f.end, page: pageOf(f.id) }));
      held.set(node.id, frames);
    }
    return (frames.find((f) => f.end > at) ?? frames.at(-1))?.page ?? null;
  };
}

/**
 * What the first drawing of `scene` got wrong, for want of knowing where a story's words fall: null when nothing on a
 * page tells the page of something else, or when every heading and anchor is where it was taken to be.
 */
export function misplaced(scene: SceneState, drawn: SceneState): Placed | null {
  let runs = false, heads = false, refs = false;
  const masters = new Set(scene.pages.filter((p) => p.isMaster).map((p) => p.id));
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text" || !n.text) continue;
    if (!runs && nextOf(scene, n)) runs = true;
    if (!refs && n.text.content.includes("[>")) refs = true;
    if (!heads && masters.size > 0 && /<h[123]>/.test(n.text.content)) heads = true;
  }
  if (!runs || (!heads && !refs)) return null;
  const pageAt = pageAtOf(scene, () => drawn);
  const was = headingsOf(scene), headings = heads ? headingsOf(scene, pageAt) : was;
  const anchors = new Map([...destinationsOf(scene, undefined, refs ? pageAt : undefined)].map(([name, d]) => [name, d.pageId]));
  const moved = headings.some((h, i) => h.pageId !== was[i]!.pageId || h.nodeId !== was[i]!.nodeId) || [...destinationsOf(scene)].some(([name, d]) => anchors.get(name) !== d.pageId);
  return moved ? { headings, anchors } : null;
}
