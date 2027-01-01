import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { taggedOf } from "@/store/tagged";
import { subtreeOf } from "@/store/tree";
import type { SceneState } from "@/store/types";
import { seenScene } from "@/store/variables";
import { makeSetPropsOp } from "@/tools/ops";
import { META_CONNECTOR_FROM, META_CONNECTOR_HEAD, META_CONNECTOR_ROUTE, META_CONNECTOR_TO, connectorOf } from "@/vector/connector";
import { setPathOps } from "@/vector/editOps";

const TIES: readonly string[] = [META_CONNECTOR_FROM, META_CONNECTOR_TO, META_CONNECTOR_ROUTE, META_CONNECTOR_HEAD];

/**
 * The ops, to send with the deletion of `ids`, for the connectors that lose an end and stay: each is written as it is
 * drawn and becomes an ordinary arrow. The path it keeps in the document is the one it was made with, so it sprang back
 * to where the shape had been before it was ever moved.
 */
export function keepArrowsOps(scene: SceneState, ids: readonly string[]): Op[] {
  const arrows = taggedOf(scene).connectors;
  if (arrows.size === 0) return [];
  const gone = new Set(ids.flatMap((id) => subtreeOf(scene, id).map((n) => n.id)));
  const seen = seenScene(scene);
  return [...arrows].flatMap((id) => {
    const n = seen.nodes.get(id), spec = n && connectorOf(n);
    if (!n?.vector || !spec || gone.has(id) || (!gone.has(spec.from) && !gone.has(spec.to))) return [];
    const meta = Object.fromEntries(Object.entries(n.meta ?? {}).filter(([k]) => !TIES.includes(k)));
    return [...setPathOps(n, n.vector.subpaths), makeSetPropsOp(id, { meta }, ["meta"])];
  });
}
