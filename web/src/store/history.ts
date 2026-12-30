import { uuid } from "@/shared/uuid";
import { create } from "@bufbuild/protobuf";
import { OpSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Node as PbNode, Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { NodeLite, VariableLite } from "@/store/types";
import { toPbNode, toPbFlow, toPbClip, toClipLite, toPbTransition, toPbCollection, toPbVariable, toPbFont, toPbTextStyleDef, toPbPaintStyleDef, toPbEffectStyleDef, toPbComponentProperty, toPbComponentSet, toPbTextStyle, toPbSubPaths, toPbInstanceOverride, toPbInstance, type SceneState, settingsToMsg, toPbObjectStyleDef, toPbLayer } from "@/store/types";
import { isValidClip } from "@/animation/validate";
import { applyOp } from "@/store/applyOp";
import { isValidCollection, isValidVariable, withAliases } from "@/store/variables";
import { isValidFont, isValidTextStyleDef } from "@/store/typography";
import { isValidEffectStyleDef, isValidPaintStyleDef } from "@/store/paintStyles";
import { isValidLayer, isValidObjectStyle } from "@/store/graphics";
import { assignmentValid, isValidComponentDef, isValidComponentSet, isValidInstanceProps, makeRenamer, renameChoice, reverseRenames } from "@/store/components";
import { childrenOf, isAncestorOf, parentExists, subtreeOf } from "@/store/tree";
import { isValidInstanceBody } from "@/store/instanceOps";
import { deletePageAllowed, masterFieldsValid, pageOf, pageToPb, updatePageAllowed } from "@/store/masters";
import { isValidDocSettings, isValidPageSetup } from "@/store/docSettings";

// Undo primitives: given the state BEFORE an op, the op that undoes it.
//
// Undo in opendesigner is not a rewind of the op-log: it is more forward work
// (the inverse is submitted like any other op). So the inverse is a real
// Op, with:
//  - a NEW opId (the server deduplicates by opId: reusing that of the
//    direct op would make it be discarded as a replay);
//  - the docId of the direct op, not that of the "current" document -- the op
//    I am inverting may have arrived from the wire.
function newOpId(): string {
  // Same generator as tools/ops.ts::uuid, but imported from @/shared/uuid: history
  // sits under store/ and store.ts will import invertOp (Task 12), while ops.ts
  // imports store.ts. Going through ops.ts would close a module cycle.
  return uuid();
}

function createNodeOp(docId: string, node: PbNode): Op {
  return create(OpSchema, { opId: newOpId(), docId, kind: { case: "createNode", value: { node } } });
}

// invertOp must be called BEFORE op is applied: the inverse is made of the
// values the op is about to overwrite (or of the node about to disappear), and
// after the apply that state no longer exists.
// Returns null when an inverse does not exist: ops that applyOp -- and before it
// core.Apply (Go), which is the authority -- would discard anyway (nonexistent id,
// createNode without a node or on an id already taken, unknown kind). In those cases
// the direct op does not change the scene, so "no inverse" is correct, not a
// loss.
//
// Returns a LIST to apply IN ORDER, never empty (it is null in that case).
// Almost always it has one element, but it cannot be by construction: a `deleteNode`
// deletes the whole subtree (core.applyDelete) and the inverse op of a
// creation is ONE createNode per node -- the proto has no op that creates
// many, and must not have one: they are independent ops, each with its own
// invariants. The order is the one that RE-SATISFIES the parent invariant
// (parent before children): the other way round, every child would be rejected with
// ErrParentNotFound.
export function invertOp(scene: SceneState, op: Op): Op[] | null {
  switch (op.kind.case) {
    case "createNode": {
      const node = op.kind.value.node;
      if (!node || node.id === "") return null;
      // Nonexistent parent: core.applyCreate replies ErrParentNotFound and
      // applyOp mirrors it. The direct op changes nothing, so there is
      // nothing to undo -- and a deleteNode invented here would go over the
      // wire to delete a node the server never created.
      if (!parentExists(scene, node.parentId)) return null;
      // Id already present: core.applyCreate (Go) replies ErrNodeExists and applyOp
      // does the same: the direct op is REJECTED, the scene does not change, so
      // there is nothing to undo. Inventing an inverse here (a delete, or the
      // re-creation of the previous node) would send the server the undo of an op
      // the server never accepted -- that is, a real divergence.
      if (scene.nodes.at(node.id)) return null;
      const undo = [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "deleteNode", value: { id: node.id } },
      })];
      // Among other children the layout closes the gap by itself. The first one gives a frame that hugs its
      // content a size, which the frame keeps once it is empty again.
      const first = laysOut(scene, node.parentId) && childrenOf(scene, node.parentId).length === 0;
      return first ? withLayoutRestored(scene, op, undo, node.parentId) : undo;
    }
    // The inverse of a delete is the re-creation of the WHOLE subtree that the
    // delete takes away (core.applyDelete cascade): the node and every descendant,
    // one createNode each.
    //
    // The ORDER is the part that matters: subtreeOf visits in pre-order, so
    // every node arrives AFTER its own parent and every createNode finds its
    // container already re-created. In the opposite order the first re-creation of a
    // child would be rejected with ErrParentNotFound, and the undo would leave the
    // scene half done -- worse than an undo that cannot be done.
    case "deleteNode": {
      const sub = subtreeOf(scene, op.kind.value.id);
      if (sub.length === 0) return null;
      return [
        ...sub.map((n) => createNodeOp(op.docId, toPbNode(n))),
        ...restoreFlowsOps(scene, op.docId, new Set(sub.map((n) => n.id))),
        ...restoreClipsOps(scene, op.docId, new Set(sub.map((n) => n.id))),
        ...restoreComponentDefsOps(scene, op.docId, new Set(sub.map((n) => n.id))),
      ];
    }
    // Symmetric to itself: puts the node back where it was, with the order key it
    // had among its old peers. Null when the direct op would be rejected --
    // nonexistent node or parent, cycle -- because in that case the scene does not
    // change and there is nothing to undo (see applyOp: reparentNode).
    case "reparentNode": {
      const { id, newParentId } = op.kind.value;
      const prev = scene.nodes.at(id);
      if (!prev) return null;
      if (!parentExists(scene, newParentId)) return null;
      if (newParentId === id || isAncestorOf(scene, id, newParentId)) return null;
      const back = create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "reparentNode", value: { id, newParentId: prev.parentId, orderKey: prev.orderKey } },
      });
      // A shape placed by hand that enters an automatic layout loses its position (and maybe its size). They are
      // always written back: the ops that follow in the same gesture can move it again, even if this one did not.
      if (!laysOut(scene, newParentId) || laysOut(scene, prev.parentId)) return [back];
      const undo = [back, geometryOp(op.docId, prev)];
      // The scene is only tried out where more than this node can stay out of place: a wrap of a hundred screens
      // is a hundred of these ops, and trying each one took twenty seconds.
      const frameToo = childrenOf(scene, newParentId).length === 0 ? withLayoutRestored(scene, op, undo, newParentId) : undo;
      return prev.layoutSizingX || prev.layoutSizingY ? withLayoutRestored(scene, op, frameToo, id) : frameToo;
    }
    case "setProps": {
      // The direct op's patch is not needed: the inverse is made of the
      // PREVIOUS values. And note, an op WITHOUT a patch is not a no-op — Go
      // reads it with nil-safe getters and zeroes the fields in the mask (applyOp does
      // the same, see NIL_PATCH), so it has an inverse like all the
      // others: putting those fields back.
      const { id, mask } = op.kind.value;
      const prev = scene.nodes.at(id);
      if (!prev) return null;
      // Patch = the node as it was, mask = the SAME as the direct op. The mask is the
      // contract -- TS and Go read only the listed paths and ignore the rest
      // of the patch -- so copying the path table here again would duplicate (and
      // sooner or later make diverge) applyOp. Bonus: if the mask contains an
      // unsupported path, the direct op is rejected as a whole and the inverse
      // too, so the round-trip remains the identity in that case as well.
      // The layout writes its results into the node: a size limit clamps the stored size and
      // taking a node back into the flow overwrites its x/y, so the inverse of those paths also
      // writes the previous size / position back (the mask only ever lists known paths).
      const paths = [...(mask?.paths ?? [])];
      const widen = (extra: string[]) => { for (const e of extra) if (!paths.includes(e)) paths.push(e); };
      if (paths.some((p) => p === "min_width" || p === "max_width" || p === "min_height" || p === "max_height")) widen(["width", "height"]);
      if (paths.includes("layout_positioning")) widen(["x", "y"]);
      const inverse = create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: {
          case: "setProps",
          value: { id, patch: toPbNode(prev), mask: { paths } },
        },
      });
      const undo = [inverse, ...restoreResizedDescendants(scene, op, prev)];
      return paths.some((p) => LAYOUT_PATHS.has(p)) ? withLayoutRestored(scene, op, undo, id) : undo;
    }
    case "setText": {
      // Same shape as the inverse of setProps: the PREVIOUS values, not the
      // payload of the direct op. Null when the direct op would be rejected --
      // nonexistent id or non-text node (ErrNotTextNode in Go): the scene would not
      // change, so there is nothing to undo.
      const { id } = op.kind.value;
      const prev = scene.nodes.at(id);
      if (!prev || prev.kind !== "text" || !prev.text) return null;
      // stylePresent ALWAYS true, even when the direct op did not touch the
      // style: putting back the previous style is a no-op in that case, while
      // omitting it would leave the NEW style standing after the undo of an op that
      // had changed it. A single branch, always exact.
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: {
          case: "setText",
          value: {
            id,
            content: prev.text.content,
            style: toPbTextStyle(prev.text.style),
            stylePresent: true,
            // The formatting too, always: an op that changed the content may have clamped it.
            paragraphStyles: prev.text.paragraphStyles ?? [],
            runs: (prev.text.runs ?? []).map((r) => ({ start: r.start, end: r.end, styleId: r.styleId })),
            richPresent: true,
          },
        },
      })];
    }
    // --- pages --------------------------------------------------------------
    // Pages are the ROOT containers (a parentId can be the id of a node
    // or that of a Page). Their inverse mirrors that of nodes: a
    // createPage is undone with a deletePage, a renamePage by putting back the
    // previous name, a deletePage -- which like deleteNode takes away a whole subtree
    // in a CASCADE (see applyOp) -- by re-creating first the page and then
    // every node that hung under it, parent before children.
    //
    // The null rule remains that of nodes: null is returned EXACTLY
    // when the direct op would be rejected (parity with applyOp and core), because
    // in that case the scene does not change and there is nothing to undo -- and an
    // invented inverse would send the server the undo of an op never accepted.
    case "createPage": {
      const page = op.kind.value.page;
      // Page absent or without id (ErrNilPage), or id ALREADY TAKEN -- by another
      // page or by a NODE: parentExists answers "yes" for both, and the
      // collision with a node counts as much as that with a page (ErrPageExists).
      if (!page || page.id === "" || parentExists(scene, page.id)) return null;
      if (!masterFieldsValid(scene.pages, pageOf(page)) || !isValidPageSetup(pageOf(page))) return null; // ErrBadMaster / ErrBadPageSetup
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "deletePage", value: { id: page.id } },
      })];
    }
    // The inverse of an upsert is the previous settings.
    case "setDocSettings": {
      const s = op.kind.value.settings;
      if (!s || !isValidDocSettings(s)) return null;
      const prev = scene.settings ?? {};
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setDocSettings", value: { settings: settingsToMsg(prev) } },
      })];
    }
    // The inverse of a move is moving the page back to where it was.
    case "movePage": {
      const { id, index } = op.kind.value;
      const from = scene.pages.findIndex((p) => p.id === id);
      if (from < 0 || index >= scene.pages.length) return null;
      return [create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "movePage", value: { id, index: from } } })];
    }
    // The inverse of an upsert is the previous page. null when applyOp would reject the op.
    case "updatePage": {
      const page = op.kind.value.page;
      if (!page || page.id === "") return null;
      const prev = scene.pages.find((p) => p.id === page.id);
      if (!prev || !updatePageAllowed(scene.pages, pageOf(page))) return null;
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "updatePage", value: { page: pageToPb(prev) } },
      })];
    }
    case "deletePage": {
      const { id } = op.kind.value;
      const page = scene.pages.find((p) => p.id === id);
      // Nonexistent page (ErrPageNotFound) or LAST page (ErrLastPage): in
      // both cases applyOp leaves the scene unchanged.
      if (!page || !deletePageAllowed(scene.pages, id)) return null;
      // First the page, then every node the cascade is about to take away. I use
      // the PRE-apply `scene` that invertOp receives to enumerate those nodes with the
      // SAME visit as applyDeletePage (childrenOf for the page roots,
      // subtreeOf in pre-order for each): every createNode thus finds its
      // own container -- the just re-created page or a previously re-created node
      // -- already existing. In the opposite order the first re-creation of a root
      // would be rejected with ErrParentNotFound and the undo would leave the scene
      // half done, worse than an undo that cannot be done.
      const ops: Op[] = [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "createPage", value: { page: pageToPb(page) } },
      })];
      const gone = new Set<string>();
      for (const root of childrenOf(scene, id)) {
        for (const n of subtreeOf(scene, root.id)) { ops.push(createNodeOp(op.docId, toPbNode(n))); gone.add(n.id); }
      }
      ops.push(...restoreFlowsOps(scene, op.docId, gone));
      ops.push(...restoreClipsOps(scene, op.docId, gone));
      // createPage puts the page at the END: back to where it was, or undoing the deletion of a chapter moved it
      // after the last one.
      const index = scene.pages.indexOf(page);
      if (index < scene.pages.length - 1) {
        ops.push(create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "movePage", value: { id, index } } }));
      }
      return ops;
    }
    case "renamePage": {
      const { id } = op.kind.value;
      const page = scene.pages.find((p) => p.id === id);
      // Nonexistent page: ErrPageNotFound, applyOp no-op.
      if (!page) return null;
      // The PREVIOUS name (read from the pre-apply scene), not that of the direct
      // op: symmetric to itself. ALWAYS written, even empty, like
      // applyOp -- the fallback for an empty name belongs to the UI, not the model.
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "renamePage", value: { id, name: page.name } },
      })];
    }
    case "setImage": {
      // The previous source in full; null when the direct op would be rejected (see applyOp).
      const { id, image } = op.kind.value;
      const prev = scene.nodes.at(id);
      if (!prev || prev.kind !== "image" || !prev.image || !image) return null;
      if (applyOp(scene, op) === scene) return null;
      const p = prev.image;
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setImage", value: { id, image: { assetHash: p.assetHash, originalName: p.originalName ?? "", pixelWidth: p.pixelWidth ?? 0, pixelHeight: p.pixelHeight ?? 0 } } },
      })];
    }
    case "setVectorPath": {
      // Same shape as the inverse of setText: the PREVIOUS subpaths in full,
      // not the payload of the direct op. It is all that is needed precisely because
      // SetVectorPath replaces wholesale -- if the op were incremental
      // ("move the i-th anchor") the inverse would have to reconstruct which
      // piece was touched, and every extra case would be one more case to
      // keep identical between Go and TS.
      //
      // Without this branch editing a path would produce NO undo entry
      // (invertOp null => the gesture does not enter the stack), which for a
      // track whose point is editable geometry would be the worst possible
      // defect.
      const { id } = op.kind.value;
      const prev = scene.nodes.at(id);
      // Null when the direct op would be rejected -- nonexistent id or non-
      // vector node (ErrNotVectorNode in Go): the scene would not change, so
      // there is nothing to undo.
      if (!prev || prev.kind !== "vector" || !prev.vector) return null;
      // An empty list is a legitimate inverse like any other: undoing the
      // fill of a previously empty path puts it back empty. A list of ONE
      // element and not a bare Op: invertOp returns Op[] since the inverse of
      // a delete is a cascade (T1) -- flattening here to a bare Op would break
      // the type and whoever consumes it (invertChain).
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setVectorPath", value: { id, subpaths: toPbSubPaths(prev.vector.subpaths) } },
      })];
    }
    // --- components / instances (M4) ----------------------------------------
    case "createComponent":
      // NOT undoable in M4 (minimum): the proto has no DeleteComponent op,
      // so there is no inverse to return. Returns null -- like an op
      // that does not change the scene -- until a future track adds
      // the deletion of a component. (Registering a component does not touch
      // `nodes`: the master was already there, so the undo of its create remains
      // that of the node, not of the component.)
      return null;
    case "setInstanceOverride": {
      const { instanceId, override } = op.kind.value;
      const prev = scene.nodes.at(instanceId);
      // Null when the direct op would be rejected (parity with applyOp/core):
      // nonexistent node, non-instance, or empty master_node_id -- the scene does not
      // change, so there is nothing to undo.
      if (!prev || prev.kind !== "instance" || !prev.instance) return null;
      if (!override || override.masterNodeId === "") return null;
      // The inverse RE-SETS the PREVIOUS override for that master_node_id, read
      // from the pre-apply scene: if there was one, the undo puts it back (the
      // *_present flags are derived from the presence of the Lite fields, see
      // toPbInstanceOverride, and it is LOSSLESS); if there was none, the inverse is a
      // REMOVAL -- a SetInstanceOverride with no *_present, which removes
      // exactly what the direct op had added. In both cases the
      // master_node_id stays that of the direct op (already verified non-empty),
      // so the inverse is not itself rejected.
      const existing = prev.instance.overrides.find((o) => o.masterNodeId === override.masterNodeId);
      const invOverride = existing
        ? toPbInstanceOverride(existing)
        : { masterNodeId: override.masterNodeId };
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setInstanceOverride", value: { instanceId, override: invOverride } },
      })];
    }
    // --- flows --------------------------------------------------------------
    // Absolute upserts: the inverse is the PREVIOUS state (a setFlow/setTransition
    // with the old value if it existed, a delete if the direct op created).
    // Null when the direct op would be rejected (parity with applyOp/core).
    case "setFlow": {
      const f = op.kind.value.flow;
      if (!f || f.id === "") return null;
      if (f.startId !== "" && !scene.nodes.has(f.startId)) return null;
      const prev = scene.flows[f.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setFlow", value: { flow: toPbFlow(prev) } }
          : { case: "deleteFlow", value: { id: f.id } },
      })];
    }
    case "deleteFlow": {
      const { id } = op.kind.value;
      const prev = scene.flows[id];
      if (!prev) return null;
      // First the flow, then its transitions (they require the flow to exist).
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setFlow", value: { flow: toPbFlow(prev) } } }),
        ...Object.values(scene.transitions).filter((t) => t.flowId === id).sort(byId).map((t) =>
          create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setTransition", value: { transition: toPbTransition(t) } } })),
      ];
    }
    case "setTransition": {
      const t = op.kind.value.transition;
      if (!t || t.id === "") return null;
      if (!scene.flows[t.flowId]) return null;
      if (!scene.nodes.has(t.fromId) || !scene.nodes.has(t.toId)) return null;
      if (t.elementId !== "" && !scene.nodes.has(t.elementId)) return null;
      const prev = scene.transitions[t.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setTransition", value: { transition: toPbTransition(prev) } }
          : { case: "deleteTransition", value: { id: t.id } },
      })];
    }
    case "deleteTransition": {
      const prev = scene.transitions[op.kind.value.id];
      if (!prev) return null;
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setTransition", value: { transition: toPbTransition(prev) } },
      })];
    }
    // --- animation ----------------------------------------------------------
    // Absolute upserts, like flows: the inverse is the PREVIOUS clip (or a
    // delete if the op created it). Null when the direct op would be rejected.
    case "setClip": {
      const c = op.kind.value.clip;
      if (!c || c.id === "") return null;
      if (!isValidClip(scene, toClipLite(c))) return null;
      const prev = scene.clips[c.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setClip", value: { clip: toPbClip(prev) } }
          : { case: "deleteClip", value: { id: c.id } },
      })];
    }
    case "deleteClip": {
      const prev = scene.clips[op.kind.value.id];
      if (!prev) return null;
      return [create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setClip", value: { clip: toPbClip(prev) } } })];
    }
    // --- variables ----------------------------------------------------------
    // Absolute upserts, like clips: the inverse is the PREVIOUS state. The
    // cascades (removed modes, deleted variables/collections) are undone by
    // restoring what they took: values, bindings and mode pins.
    case "setCollection": {
      const c = op.kind.value.collection;
      if (!isValidCollection(c)) return null;
      const prev = scene.collections[c.id];
      if (!prev) return [create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "deleteCollection", value: { id: c.id } } })];
      const keep = new Set(c.modes.map((m) => m.id));
      const lost = (m: string) => !keep.has(m);
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setCollection", value: { collection: toPbCollection(prev) } } }),
        // The variables that had values for the removed modes get them back...
        ...Object.values(scene.variables).sort(byId)
          .filter((v) => v.collectionId === c.id && Object.keys(v.values).some(lost))
          .map((v) => setVariableOp(op.docId, toPbVariable(v))),
        // ...and so do the nodes pinned to a removed mode.
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.modes?.[c.id] !== undefined && lost(n.modes[c.id]), ["modes"]),
      ];
    }
    case "deleteCollection": {
      const { id } = op.kind.value;
      const prev = scene.collections[id];
      if (!prev) return null;
      const own = new Set(Object.values(scene.variables).filter((v) => v.collectionId === id).map((v) => v.id));
      const vars = restoreOrder(scene, withAliases(scene, own));
      const gone = new Set(vars.map((v) => v.id));
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setCollection", value: { collection: toPbCollection(prev) } } }),
        ...vars.map((v) => setVariableOp(op.docId, toPbVariable(v))),
        ...restoreNodeMapsOps(scene, op.docId, (n) => bindsAny(n, gone), ["bindings"]),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.modes?.[id] !== undefined, ["modes"]),
      ];
    }
    case "setVariable": {
      const v = op.kind.value.variable;
      if (!isValidVariable(scene, v)) return null;
      const prev = scene.variables[v.id];
      return [prev
        ? setVariableOp(op.docId, toPbVariable(prev))
        : create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "deleteVariable", value: { id: v.id } } })];
    }
    case "deleteVariable": {
      const { id } = op.kind.value;
      const prev = scene.variables[id];
      if (!prev) return null;
      // Its aliases went with it: targets first, so each restore finds its target.
      const vars = restoreOrder(scene, withAliases(scene, new Set([id])));
      const gone = new Set(vars.map((v) => v.id));
      return [
        ...vars.map((v) => setVariableOp(op.docId, toPbVariable(v))),
        // Tints of the deleted swatches, as they were (the delete cleared their base).
        ...Object.values(scene.variables).filter((v) => v.tintOf !== undefined && gone.has(v.tintOf) && !gone.has(v.id)).map((v) => setVariableOp(op.docId, toPbVariable(v))),
        ...restoreNodeMapsOps(scene, op.docId, (n) => bindsAny(n, gone), ["bindings"]),
      ];
    }
    // --- component variants and properties ---------------------------------
    // Absolute upserts: the inverse is the PREVIOUS set / definition / props. The
    // cascades (members detached by a set change or delete) are restored after the set.
    case "setComponentSet": {
      const { componentSet: set, axisRenames, optionRenames } = op.kind.value;
      if (!isValidComponentSet(set)) return null;
      const rn = makeRenamer(set, axisRenames, optionRenames);
      if (!rn) return null;
      const prev = scene.componentSets[set.id];
      if (!prev) return [create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "deleteComponentSet", value: { id: set.id } } })];
      const next = { ...scene, componentSets: { ...scene.componentSets, [set.id]: { id: set.id, name: set.name, axes: set.axes.map((a) => ({ name: a.name, options: [...a.options] })) } } };
      // The renames undo themselves (new -> old) in the SAME op, so members and instances
      // are carried back together; the members the edit detached are written back after.
      const back = reverseRenames(prev, rn);
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setComponentSet", value: {
          componentSet: toPbComponentSet(prev), axisRenames: back.axes, optionRenames: back.options,
        } } }),
        ...Object.entries(scene.components)
          .filter(([, c]) => c.setId === set.id && !assignmentValid(next.componentSets[set.id], renameChoice(rn, c.variant)))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([id]) => componentDefOp(scene, op.docId, id)),
      ];
    }
    case "deleteComponentSet": {
      const { id } = op.kind.value;
      const prev = scene.componentSets[id];
      if (!prev) return null;
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setComponentSet", value: { componentSet: toPbComponentSet(prev) } } }),
        ...Object.entries(scene.components).filter(([, c]) => c.setId === id).sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([cid]) => componentDefOp(scene, op.docId, cid)),
      ];
    }
    case "setComponentDef": {
      const d = op.kind.value;
      if (!isValidComponentDef(scene, d)) return null;
      return [componentDefOp(scene, op.docId, d.componentId)];
    }
    // Absolute: the inverse is the previous payload. Null when the op would be rejected.
    case "setInstance": {
      const { instanceId, instance } = op.kind.value;
      const cur = scene.nodes.at(instanceId);
      if (!cur || cur.kind !== "instance" || !cur.instance) return null;
      if (!isValidInstanceBody(scene, instanceId, instance)) return null;
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setInstance", value: { instanceId, instance: toPbInstance(cur.instance) } },
      })];
    }
    case "setInstanceProps": {
      const { instanceId, propertyValues, variantProps } = op.kind.value;
      const cur = scene.nodes.at(instanceId);
      if (!cur || cur.kind !== "instance" || !cur.instance) return null;
      if (!isValidInstanceProps(scene, cur.instance, propertyValues, variantProps)) return null;
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: { case: "setInstanceProps", value: {
          instanceId, propertyValues: { ...(cur.instance.propertyValues ?? {}) }, variantProps: { ...(cur.instance.variantProps ?? {}) },
        } },
      })];
    }
    // --- typography ---------------------------------------------------------
    // Absolute upserts: the inverse is the PREVIOUS font / style (or a delete if
    // the op created it). Deleting a style also cleared it on the nodes that used
    // it: they get it back after the style itself.
    case "setFont": {
      const f = op.kind.value.font;
      if (!isValidFont(scene, f)) return null;
      const prev = scene.fonts[f.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev ? { case: "setFont", value: { font: toPbFont(prev) } } : { case: "deleteFont", value: { id: f.id } },
      })];
    }
    case "deleteFont": {
      const prev = scene.fonts[op.kind.value.id];
      if (!prev) return null;
      return [create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setFont", value: { font: toPbFont(prev) } } })];
    }
    case "setTextStyleDef": {
      const d = op.kind.value.textStyle;
      if (!isValidTextStyleDef(scene, d)) return null;
      const prev = scene.textStyles[d.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setTextStyleDef", value: { textStyle: toPbTextStyleDef(prev) } }
          : { case: "deleteTextStyleDef", value: { id: d.id } },
      })];
    }
    case "setObjectStyleDef": {
      const d = op.kind.value.objectStyle;
      if (!isValidObjectStyle(scene, d)) return null;
      const prev = scene.objectStyles[d.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setObjectStyleDef", value: { objectStyle: toPbObjectStyleDef(prev) } }
          : { case: "deleteObjectStyleDef", value: { id: d.id } },
      })];
    }
    case "deleteObjectStyleDef": {
      const { id } = op.kind.value;
      const prev = scene.objectStyles[id];
      if (!prev) return null;
      // Back: the style, the styles that were based on it, and the nodes that used it.
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setObjectStyleDef", value: { objectStyle: toPbObjectStyleDef(prev) } } }),
        ...Object.values(scene.objectStyles).filter((d) => d.basedOn === id).map((d) =>
          create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setObjectStyleDef", value: { objectStyle: toPbObjectStyleDef(d) } } })),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.objectStyleId === id, ["object_style_id"]),
      ];
    }
    case "setLayer": {
      const l = op.kind.value.layer;
      if (!isValidLayer(scene, l)) return null;
      const at = scene.layers.findIndex((x) => x.id === l.id);
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        // Back where it was in the list, as it was.
        kind: at >= 0 ? { case: "setLayer", value: { layer: toPbLayer(scene.layers[at]), position: at + 1 } } : { case: "deleteLayer", value: { id: l.id } },
      })];
    }
    case "deleteLayer": {
      const { id } = op.kind.value;
      const at = scene.layers.findIndex((l) => l.id === id);
      if (at < 0) return null;
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setLayer", value: { layer: toPbLayer(scene.layers[at]), position: at + 1 } } }),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.layerId === id, ["layer_id"]),
      ];
    }
    case "deleteTextStyleDef": {
      const { id } = op.kind.value;
      const prev = scene.textStyles[id];
      if (!prev) return null;
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setTextStyleDef", value: { textStyle: toPbTextStyleDef(prev) } } }),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.textStyleId === id, ["text_style_id"]),
      ];
    }
    // Shared paint / effect styles: the same shape as text styles. Deleting one also cleared the id on the
    // nodes that used it, so they get it back after the style.
    case "setPaintStyleDef": {
      const d = op.kind.value.paintStyle;
      if (!isValidPaintStyleDef(d)) return null;
      const prev = scene.paintStyles[d.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setPaintStyleDef", value: { paintStyle: toPbPaintStyleDef(prev) } }
          : { case: "deletePaintStyleDef", value: { id: d.id } },
      })];
    }
    case "deletePaintStyleDef": {
      const { id } = op.kind.value;
      const prev = scene.paintStyles[id];
      if (!prev) return null;
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setPaintStyleDef", value: { paintStyle: toPbPaintStyleDef(prev) } } }),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.fillStyleId === id, ["fill_style_id"]),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.strokeStyleId === id, ["stroke_style_id"]),
      ];
    }
    case "setEffectStyleDef": {
      const d = op.kind.value.effectStyle;
      if (!isValidEffectStyleDef(d)) return null;
      const prev = scene.effectStyles[d.id];
      return [create(OpSchema, {
        opId: newOpId(), docId: op.docId,
        kind: prev
          ? { case: "setEffectStyleDef", value: { effectStyle: toPbEffectStyleDef(prev) } }
          : { case: "deleteEffectStyleDef", value: { id: d.id } },
      })];
    }
    case "deleteEffectStyleDef": {
      const { id } = op.kind.value;
      const prev = scene.effectStyles[id];
      if (!prev) return null;
      return [
        create(OpSchema, { opId: newOpId(), docId: op.docId, kind: { case: "setEffectStyleDef", value: { effectStyle: toPbEffectStyleDef(prev) } } }),
        ...restoreNodeMapsOps(scene, op.docId, (n) => n.effectStyleId === id, ["effect_style_id"]),
      ];
    }
    default:
      return null;
  }
}

// The paths that make the layout write positions and sizes of nodes the op does not name.
const LAYOUT_PATHS = new Set(["auto_layout", "layout_sizing_x", "layout_sizing_y", "layout_positioning", "grid_cell", "min_width", "max_width", "min_height", "max_height"]);

const laysOut = (scene: SceneState, id: string): boolean => !!scene.nodes.at(id)?.autoLayout;

function geometryOp(docId: string, n: NodeLite): Op {
  return create(OpSchema, {
    opId: newOpId(), docId,
    kind: { case: "setProps", value: { id: n.id, patch: toPbNode(n), mask: { paths: ["x", "y", "width", "height"] } } },
  });
}

// An automatic layout writes its results into the nodes, so putting back what the op wrote does not put back
// what the layout moved: undoing "Add auto layout" left the shapes in a row in the corner of the page. The undo is
// tried here on the scene after the op, and whatever is still out of place is written back, containers first
// (a restored container may resize its children, which then follow). `at` is where the layout acted; it is
// looked at from the outermost layout around it, since a layout that hugs its content resizes its own parent.
function withLayoutRestored(scene: SceneState, op: Op, undo: Op[], at: string): Op[] {
  let root = at;
  for (let n = scene.nodes.at(root); n && laysOut(scene, n.parentId); n = scene.nodes.at(root)) root = n.parentId;
  if (!scene.nodes.at(root)) return undo;
  const after = applyOp(scene, op);
  if (after === scene) return undo;
  let s = undo.reduce((acc, o) => applyOp(acc, o), after);
  const extra: Op[] = [];
  for (const n of subtreeOf(scene, root)) {
    const cur = s.nodes.at(n.id);
    if (!cur || (cur.x === n.x && cur.y === n.y && cur.width === n.width && cur.height === n.height)) continue;
    const o = geometryOp(op.docId, n);
    extra.push(o);
    s = applyOp(s, o);
  }
  return [...undo, ...extra];
}

// Resizing a frame moves and resizes its children by their constraints, and putting the frame
// back to its old size would apply the constraints backwards: exact for most modes but not
// for the clamped (stretch below zero) or the scaled (rounding). So the inverse also writes
// back, EXACTLY, every descendant the op changed -- parents first, so a restored frame's
// own cascade is overwritten by its children's restores that follow.
function restoreResizedDescendants(scene: SceneState, op: Op, prev: NodeLite): Op[] {
  if (op.kind.case !== "setProps" || prev.kind !== "frame") return [];
  const paths = op.kind.value.mask?.paths ?? [];
  if (!paths.includes("width") && !paths.includes("height")) return [];
  const after = applyOp(scene, op);
  if (after === scene) return [];
  const changed = subtreeOf(scene, prev.id)
    .filter((n) => n.id !== prev.id)
    .filter((n) => {
      const a = after.nodes.at(n.id);
      return a && (a.x !== n.x || a.y !== n.y || a.width !== n.width || a.height !== n.height);
    });
  const depth = (n: NodeLite) => {
    let d = 0;
    for (let cur: NodeLite | undefined = n; cur && cur.id !== prev.id && d < 10000; cur = scene.nodes.at(cur.parentId)) d++;
    return d;
  };
  return changed.sort((a, b) => depth(a) - depth(b) || (a.id < b.id ? -1 : 1)).map((n) => geometryOp(op.docId, n));
}

// A setComponentDef writing the component's CURRENT set membership, variant and properties.
function componentDefOp(scene: SceneState, docId: string, componentId: string): Op {
  const c = scene.components[componentId];
  return create(OpSchema, {
    opId: newOpId(), docId,
    kind: { case: "setComponentDef", value: {
      componentId, setId: c?.setId ?? "", variant: { ...(c?.variant ?? {}) },
      properties: (c?.properties ?? []).map(toPbComponentProperty),
    } },
  });
}

// After RE-CREATING the deleted nodes, puts back the property targets the cascade had
// taken (core.cascadeComponentTargets): the whole definition of every component that
// had a target in the deleted subtree, as it was in the pre-apply scene. It goes AFTER
// the createNodes: the targets must exist.
function restoreComponentDefsOps(scene: SceneState, docId: string, gone: ReadonlySet<string>): Op[] {
  return Object.entries(scene.components)
    .filter(([, c]) => c.properties?.some((p) => p.targetNodeIds.some((t) => gone.has(t))))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id]) => componentDefOp(scene, docId, id));
}

function setVariableOp(docId: string, variable: ReturnType<typeof toPbVariable>): Op {
  return create(OpSchema, { opId: newOpId(), docId, kind: { case: "setVariable", value: { variable } } });
}

const bindsAny = (n: { bindings?: Record<string, string> }, vars: ReadonlySet<string>) =>
  !!n.bindings && Object.values(n.bindings).some((id) => vars.has(id));

// A setProps per node the cascade rewrote, writing back the PRE-cascade maps
// (the mask replaces the whole map). They go AFTER the variables/collections
// they point to are restored: bindings and pins are validated against them.
function restoreNodeMapsOps(
  scene: SceneState, docId: string, hit: (n: SceneState["nodes"] extends { values(): IterableIterator<infer N> } ? N : never) => boolean,
  paths: string[],
): Op[] {
  const ops: Op[] = [];
  for (const n of [...scene.nodes.values()].filter(hit).sort(byId)) {
    ops.push(create(OpSchema, {
      opId: newOpId(), docId,
      kind: { case: "setProps", value: { id: n.id, patch: toPbNode(n), mask: { paths } } },
    }));
  }
  return ops;
}

/** The variables of `ids`, aliases after their targets (then by id), to be restored in that order. */
function restoreOrder(scene: SceneState, ids: ReadonlySet<string>): VariableLite[] {
  const depth = (v: VariableLite) => {
    let d = 0;
    for (let cur: VariableLite | undefined = v; cur?.aliasOf !== undefined && d < 64; d++) cur = scene.variables[cur.aliasOf];
    return d;
  };
  return [...ids].map((id) => scene.variables[id]).filter((v): v is VariableLite => !!v)
    .sort((a, b) => depth(a) - depth(b) || byId(a, b));
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// After RE-CREATING the deleted nodes, puts back what the cascade had taken from
// the flows: the `startId` of the flows that started from them and the transitions that
// crossed them (or that used them as hotspot). They go AFTER the createNodes: the
// references must exist (parity with core.applySetFlow/applySetTransition).
function restoreFlowsOps(scene: SceneState, docId: string, gone: ReadonlySet<string>): Op[] {
  const ops: Op[] = [];
  for (const f of Object.values(scene.flows).sort(byId)) {
    if (f.startId !== "" && gone.has(f.startId)) {
      ops.push(create(OpSchema, { opId: newOpId(), docId, kind: { case: "setFlow", value: { flow: toPbFlow(f) } } }));
    }
  }
  for (const t of Object.values(scene.transitions).sort(byId)) {
    if (gone.has(t.fromId) || gone.has(t.toId) || (t.elementId !== "" && gone.has(t.elementId))) {
      ops.push(create(OpSchema, { opId: newOpId(), docId, kind: { case: "setTransition", value: { transition: toPbTransition(t) } } }));
    }
  }
  return ops;
}

// After RE-CREATING the deleted nodes, puts back the clips the cascade had
// touched (core.cascadeClips): those whose target vanished (deleted) and those
// that had tracks on the vanished nodes (the tracks had been removed). The
// WHOLE clip is restored as it was in the pre-apply scene -- an absolute setClip --
// and it goes AFTER the createNodes: targets and track nodes must exist.
function restoreClipsOps(scene: SceneState, docId: string, gone: ReadonlySet<string>): Op[] {
  const ops: Op[] = [];
  for (const c of Object.values(scene.clips).sort(byId)) {
    if (gone.has(c.targetId) || c.tracks.some((t) => gone.has(t.nodeId))) {
      ops.push(create(OpSchema, { opId: newOpId(), docId, kind: { case: "setClip", value: { clip: toPbClip(c) } } }));
    }
  }
  return ops;
}
