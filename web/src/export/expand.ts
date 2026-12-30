import { effectiveOverrides } from "@/store/components";
import { NodeMap } from "@/store/nodeMap";
import { detachInstance } from "@/store/instanceOps";
import { resolveInstance } from "@/store/instances";
import { subtreeOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { resolveScene } from "@/store/variables";

// COMPONENT COPIES, FOR A FILE. An instance has nothing of its own to draw: the canvas goes and draws its component in
// its place. A file is written node by node, so there an instance came out as an empty grey box (SVG, PDF, EPS) or not
// at all (PNG, whose reduced scene had no component to go to). Here every one is replaced by what it shows.

/** `scene` with the instances in it, or only those under `rootId`, replaced by the layers they show. Derived: nothing is written. */
export function expandInstances(scene: SceneState, rootId?: string): SceneState {
  let todo = (rootId === undefined ? [...scene.nodes.values()] : subtreeOf(scene, rootId)).filter((n) => n.kind === "instance");
  // The components an instance already sits in: one that contains itself is not opened for ever.
  const inside = new Map<string, ReadonlySet<string>>();
  let out = scene;
  while (todo.length > 0) {
    const edit = new Map(out.nodes);
    const next: NodeLite[] = [];
    for (const n of todo) {
      const shown = resolveInstance(out, n);
      const chain = inside.get(n.id);
      const made = shown && !chain?.has(shown.componentId) ? detachInstance(out, n.id, idsUnder(n.id)) : null;
      if (!shown || !made) { edit.delete(n.id); continue; }
      made[0] = asDrawn(made[0]!, shown.masterRoot, effectiveOverrides(out, n).get(shown.masterRoot.id)?.opacity);
      const deeper = new Set(chain).add(shown.componentId);
      for (const m of made) {
        edit.set(m.id, m);
        if (m.kind === "instance") { inside.set(m.id, deeper); next.push(m); }
      }
    }
    out = { ...out, nodes: NodeMap.from([...edit]) };
    todo = next;
  }
  return out;
}

// Detaching gives the outermost layer the instance's own look, because from then on it is a layer like any other. The
// canvas draws the component as it is (size, turn, opacity, blending) and takes from the instance only where it goes.
function asDrawn(root: NodeLite, master: NodeLite, opacity: number | undefined): NodeLite {
  const { blendMode: _b, isMask: _m, ...rest } = root;
  return {
    ...rest, width: master.width, height: master.height, rotation: root.rotation + master.rotation,
    opacity: opacity ?? master.opacity, visible: root.visible && master.visible,
    ...(master.blendMode !== undefined ? { blendMode: master.blendMode } : {}),
  };
}

// The same ids every time, so that two exports of one document are the same file.
function idsUnder(id: string): () => string {
  let i = 0;
  return () => `${id}/${++i}`;
}

/** The scene as a file shows it: what the canvas draws (resolveScene), with every instance in its layers. */
export function fileScene(raw: SceneState, rootId?: string): SceneState {
  return resolveScene(expandInstances(raw, rootId));
}
