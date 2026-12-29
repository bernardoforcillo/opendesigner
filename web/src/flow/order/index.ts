import type { SceneState, TransitionLite } from "@/store/types";

/**
 * A flow's transitions in the order the prototype is WALKED: from the start screen outwards, screen by
 * screen, and for one screen left to right as its destinations stand on the canvas.
 *
 * The Flows panel listed them by id, which is random: "Choose -> Done, Welcome -> Choose, Choose -> Welcome".
 * A flow read in that order has to be put back together in the head, and a transition just drawn appeared
 * anywhere in the list. Screens that cannot be reached from the start come last, left to right.
 */
export function transitionsInWalkOrder(scene: SceneState, flowId: string): TransitionLite[] {
  const list = Object.values(scene.transitions).filter((t) => t.flowId === flowId);
  const x = (id: string) => scene.nodes.get(id)?.x ?? 0;
  const y = (id: string) => scene.nodes.get(id)?.y ?? 0;
  const byPlace = (a: string, b: string) => x(a) - x(b) || y(a) - y(b) || (a < b ? -1 : a > b ? 1 : 0);

  // How far each screen is from the start, in steps.
  const out = new Map<string, string[]>();
  for (const t of list) out.set(t.fromId, [...(out.get(t.fromId) ?? []), t.toId]);
  const depth = new Map<string, number>();
  const start = scene.flows[flowId]?.startId ?? "";
  if (start !== "") {
    depth.set(start, 0);
    for (const queue = [start]; queue.length > 0; ) {
      const at = queue.shift()!;
      for (const to of [...(out.get(at) ?? [])].sort(byPlace)) {
        if (depth.has(to)) continue;
        depth.set(to, depth.get(at)! + 1);
        queue.push(to);
      }
    }
  }
  const far = (id: string) => depth.get(id) ?? Number.MAX_SAFE_INTEGER;
  return list.sort((a, b) =>
    far(a.fromId) - far(b.fromId) || byPlace(a.fromId, b.fromId)
    || (a.order ?? 0) - (b.order ?? 0) || byPlace(a.toId, b.toId) || (a.id < b.id ? -1 : 1));
}
