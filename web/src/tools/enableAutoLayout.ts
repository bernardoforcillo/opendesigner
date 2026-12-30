import { unionBounds, type Bounds } from "@/canvas/geometry";
import { worldToLocal } from "@/canvas/transform";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { contentWorldBounds } from "@/store/groups";
import { participates } from "@/store/layout";
import { orderKeyBetween } from "@/store/orderKey";
import { childrenOf } from "@/store/tree";
import type { AutoLayoutLite, SceneState } from "@/store/types";
import { arrangementOf } from "@/tools/arrangement";
import { makeSetPropsOp } from "@/tools/ops";
import { DEFAULT_AUTO_LAYOUT, writeAutoLayout } from "@/ui/autoLayoutOps";

/**
 * Turns auto layout on for the frames among `ids` that have none, AS THEY LOOK: the direction, the spacing, the
 * alignment and the margins are read from where their children stand, so nothing jumps. The frame keeps its size.
 * An empty frame gets the default.
 */
export function enableAutoLayoutOps(scene: SceneState, ids: readonly string[]): Op[] {
  return ids.flatMap((id) => {
    const frame = scene.nodes.get(id);
    if (!frame || frame.kind !== "frame" || frame.autoLayout) return [];
    const boxes = new Map<string, Bounds>();
    const kids = childrenOf(scene, id).filter(participates);
    for (const k of kids) {
      const b = contentWorldBounds(scene, k);
      if (b) boxes.set(k.id, { ...worldToLocal(scene, id, b.x, b.y), width: b.width, height: b.height });
    }
    const all = unionBounds([...boxes.values()]);
    if (!all) return [writeAutoLayout(frame, DEFAULT_AUTO_LAYOUT)];
    const { order, ...how } = arrangementOf(kids.map((k) => k.id), boxes);
    const margin = (v: number) => Math.max(0, Math.round(v * 100) / 100);
    const layout: AutoLayoutLite = {
      ...DEFAULT_AUTO_LAYOUT, ...how,
      paddingLeft: margin(all.x), paddingTop: margin(all.y),
      paddingRight: margin(frame.width - all.x - all.width), paddingBottom: margin(frame.height - all.y - all.height),
    };
    // Auto layout arranges in sibling order: the keys follow the direction, not the order things were drawn in.
    const ops: Op[] = [];
    if (order.some((k, i) => k !== kids[i]!.id)) {
      let key: string | null = null;
      for (const k of order) ops.push(makeSetPropsOp(k, { orderKey: (key = orderKeyBetween(key, null)) }, ["order_key"]));
    }
    return [...ops, writeAutoLayout(frame, layout)];
  });
}
