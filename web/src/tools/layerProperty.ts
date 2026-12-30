import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { ancestorsOf } from "@/store/tree";
import type { ComponentPropertyLite, NodeLite, SceneState } from "@/store/types";
import { componentRootedAt } from "@/tools/addVariant";
import { makeSetComponentDefOp } from "@/tools/ops";
import { addPropertyOps, removePropertyOps } from "@/ui/componentOps";

// WHAT AN INSTANCE CAN CHANGE OF A LAYER, said on the layer itself: its text, whether it shows, which component it is.

export type LayerPropertyType = Exclude<ComponentPropertyLite["type"], "number">;

/** The component whose drawing holds `n`, not counting its main node: the nearest one. */
export function componentAround(scene: SceneState, n: NodeLite): string | null {
  for (const a of ancestorsOf(scene, n.id)) {
    const id = componentRootedAt(scene, a.id);
    if (id) return id;
  }
  return null;
}

/** What makes sense for this layer. */
export function layerPropertyTypes(n: NodeLite): LayerPropertyType[] {
  return [...(n.kind === "text" ? ["text" as const] : []), ...(n.kind === "instance" ? ["swap" as const] : []), "boolean"];
}

export function propertyOfLayer(scene: SceneState, componentId: string, n: NodeLite, type: LayerPropertyType): ComponentPropertyLite | undefined {
  return scene.components[componentId]?.properties?.find((p) => p.type === type && p.targetNodeIds.includes(n.id));
}

/** Makes the layer changeable in the instances, under `name` (numbered if taken), or takes that back. */
export function toggleLayerPropertyOps(scene: SceneState, componentId: string, n: NodeLite, type: LayerPropertyType, name: string): Op[] {
  const c = scene.components[componentId];
  if (!c) return [];
  const on = propertyOfLayer(scene, componentId, n, type);
  if (!on) {
    const taken = new Set((c.properties ?? []).map((p) => p.name));
    let free = name;
    for (let i = 2; taken.has(free); i++) free = `${name} ${i}`;
    return addPropertyOps(scene, componentId, type, free, [n]);
  }
  if (on.targetNodeIds.length === 1) return removePropertyOps(scene, componentId, on.name);
  // The property also drives other layers: only this one leaves it.
  const properties = c.properties!.map((p) => (p === on ? { ...p, targetNodeIds: p.targetNodeIds.filter((t) => t !== n.id) } : p));
  return [makeSetComponentDefOp(componentId, c.setId ?? "", c.variant ?? {}, properties)];
}
