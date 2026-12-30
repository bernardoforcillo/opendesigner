import { type Bounds, unionBounds, worldAabbOfNode } from "@/canvas/geometry";
import { useScene } from "@/store/store";
import { makeSetPropsOp } from "@/tools/ops";
import { invertTransform, mapBounds, mapVector, worldTransformOf } from "@/canvas/transform";
import { contentWorldBounds } from "@/store/groups";
import { participates } from "@/store/layout";
import { childrenOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";

// ALIGNMENT AND DISTRIBUTION.
//
// Six alignments (the three horizontal edges, the three vertical ones) and two
// distributions. They all just move nodes: the mask is always ["x", "y"], never
// width/height/rotation -- aligning neither resizes nor rotates.
//
// ROTATED NODES: their AXIS-ALIGNED RECTANGLE (worldAabbOfNode) is aligned,
// the same choice as snap (see selection/snap.ts) and for the same reason:
// it is the rectangle the selection box draws and the one the eye
// reads as "the place it occupies". The delta computed on the AABB is however written
// directly into the MODEL's x/y, and it is exact: a translation commutes with
// rotation around the center, so moving the AABB by (dx, dy) is moving the
// node by (dx, dy).
//
// THE STROKE does not count, again as for snap: the geometry is aligned, not
// the protrusion of the edge.

export type AlignKind = "left" | "hcenter" | "right" | "top" | "middle" | "bottom";
export type DistributeKind = "distribute-h" | "distribute-v";
export type AlignCommand = AlignKind | DistributeKind;

// The commands as DATA, with the label the panel shows: adding one
// is adding a row here, and the panel has no parallel list
// to keep aligned. The order is the one in which the buttons appear.
export const ALIGN_COMMANDS: readonly { id: AlignCommand; label: string }[] = [
  { id: "left", label: "Align left" },
  { id: "hcenter", label: "Center horizontally" },
  { id: "right", label: "Align right" },
  { id: "distribute-h", label: "Distribute horizontally" },
  { id: "top", label: "Align top" },
  { id: "middle", label: "Center vertically" },
  { id: "bottom", label: "Align bottom" },
  { id: "distribute-v", label: "Distribute vertically" },
];

export interface Delta { dx: number; dy: number }

/** Closer than this, two edges are the same line to whoever looks. */
const SAME_LINE = 0.5;
/** A move smaller than this is the rounding of a change of space, not a move. */
const STILL = 1e-6;

const ZERO: Delta = { dx: 0, dy: 0 };

// The displacement that brings `b` to the requested alignment relative to `target`.
// ONE axis per command, always: "align left" must never move anything
// vertically.
export function alignDelta(b: Bounds, target: Bounds, kind: AlignKind): Delta {
  switch (kind) {
    case "left":
      return { dx: target.x - b.x, dy: 0 };
    case "hcenter":
      return { dx: target.x + target.width / 2 - (b.x + b.width / 2), dy: 0 };
    case "right":
      return { dx: target.x + target.width - (b.x + b.width), dy: 0 };
    case "top":
      return { dx: 0, dy: target.y - b.y };
    case "middle":
      return { dx: 0, dy: target.y + target.height / 2 - (b.y + b.height / 2) };
    case "bottom":
      return { dx: 0, dy: target.y + target.height - (b.y + b.height) };
  }
}

// DISTRIBUTION: the SPACES BETWEEN the boxes are equalized, not their centers.
//
// The difference shows as soon as the boxes have different sizes: equidistant
// centers leave visibly unequal gaps between a wide box and a narrow one,
// while equal spaces is what the eye reads as "distributed". It is
// also the choice of design editors (usually called "distribute
// spacing").
//
// The two EXTREMES do not move: they define the space to be shared out.
// Fewer than three boxes have nothing to distribute (the two extremes are already
// everything), and the function returns the identity instead of inventing a
// movement.
//
// The free space may turn out NEGATIVE if the boxes overlap: the formula
// holds anyway and produces equal overlaps, which is the right answer
// to the question "make them equidistant".
export function distributeDeltas(boxes: readonly Bounds[], axis: "x" | "y"): Delta[] {
  const out: Delta[] = boxes.map(() => ZERO);
  const n = boxes.length;
  if (n < 3) return out;
  const horiz = axis === "x";
  // ALREADY LINED UP across this axis: it is a row, with nothing to share out along it. Without this the two
  // "extremes" were whichever boxes came first, and one of the others jumped out of the line.
  const lined = (at: number) => {
    const v = boxes.map((b) => (horiz ? b.x + b.width * at : b.y + b.height * at));
    return Math.max(...v) - Math.min(...v) < SAME_LINE;
  };
  if (lined(0) || lined(0.5) || lined(1)) return out;
  const min = (b: Bounds) => (horiz ? b.x : b.y);
  const size = (b: Bounds) => (horiz ? b.width : b.height);
  // Sorted by position, with the INDEX as tie-break: two boxes that start
  // exactly at the same point must get a stable order, otherwise
  // the same command given twice would give different results.
  const order = boxes.map((_, i) => i).sort((a, b) => min(boxes[a]) - min(boxes[b]) || a - b);
  const first = boxes[order[0]];
  const last = boxes[order[n - 1]];
  const start = min(first);
  const end = min(last) + size(last);
  let total = 0;
  for (const b of boxes) total += size(b);
  const gap = (end - start - total) / (n - 1);
  let cursor = start;
  for (let k = 0; k < n; k++) {
    const i = order[k];
    // The TWO EXTREMES do not move: it is the DEFINITION of distribution (they
    // delimit the space to be shared out), not the result of a computation --
    // and therefore their zero must be IMPOSED, not hoped for.
    //
    // Hoping does not work: `cursor` accumulates (size + gap) in floating point and
    // on arbitrary coordinates reaches the last box at min(last) minus a hair
    // (with boxes at 969.9 / 309.3 / 456.6 the delta is -1.1e-13). A delta of 1e-13
    // is not zero, so alignOps -- which compares with EXACT zero, and must:
    // an epsilon there would be an arbitrary threshold on a quantity nobody
    // perceives -- sends it an op. An invisible displacement travels on the wire, an
    // entry that undoes nothing ends up in the undo stack, and the case
    // does not converge: redistributing again produces the SAME delta, forever.
    //
    // The first extreme would come out zero on its own (cursor starts exactly there);
    // it is excluded here because the reason is the same and applies to both.
    if (k > 0 && k < n - 1) {
      const d = cursor - min(boxes[i]);
      out[i] = horiz ? { dx: d, dy: 0 } : { dx: 0, dy: d };
    }
    cursor += size(boxes[i]) + gap;
  }
  return out;
}

// The rectangle to align against. For several nodes it is their common box (the union of the AABBs), the same box
// the overlay draws. A SINGLE NODE aligns to the FRAME it sits in; on the bare page it has no reference, because the
// canvas is infinite: a sheet invented at the origin would send a rectangle drawn at x = 10000 off screen.
// null when there is nothing to align against. In the space of `boxesOf`.
export function alignTarget(scene: SceneState, ids: readonly string[]): Bounds | null {
  const boxes = boxesOf(scene, ids);
  if (boxes.length === 1) {
    const parent = scene.nodes.get(scene.nodes.at(boxes[0].id).parentId);
    if (parent?.kind === "frame") return { x: 0, y: 0, width: parent.width, height: parent.height };
  }
  return unionBounds(boxes.map((b) => b.box));
}

/** Whether the command has something to do with this selection's shape: the panel disables the button otherwise. */
export function canAlign(scene: SceneState, ids: readonly string[], cmd: AlignCommand): boolean {
  if (ids.length >= minSelection(cmd)) return true;
  const only = ids.length === 1 && !isDistribute(cmd) ? scene.nodes.get(ids[0]) : undefined;
  return !!only && scene.nodes.get(only.parentId)?.kind === "frame" && !placedByLayout(scene, only);
}

/** An auto layout frame decides where its children go: an x/y written there would be thrown away. */
const placedByLayout = (scene: SceneState, n: NodeLite) => !!scene.nodes.get(n.parentId)?.autoLayout && participates(n);

// How many nodes the command needs to be able to do something: TWO to align
// (the reference is the common box; a single node in a frame has the frame, see
// canAlign), THREE to distribute (the two extremes do not move, so below
// three there is nothing in the middle to share out).
//
// The panel disables the buttons with it: a command that will do nothing must
// SAY SO beforehand, because a silent no-op is indistinguishable from a broken command.
export function minSelection(cmd: AlignCommand): number {
  return isDistribute(cmd) ? 3 : 2;
}

// Each node's box, all in ONE space: the parent's when they share it (their x/y are written there, and nothing is
// rounded on the way), the world otherwise -- two shapes in two frames are compared where they are seen.
function boxesOf(scene: SceneState, ids: readonly string[]): { id: string; box: Bounds }[] {
  const nodes = ids.flatMap((id) => scene.nodes.get(id) ?? []);
  const shared = nodes.every((n) => n.parentId === nodes[0].parentId);
  return nodes.flatMap((n) => {
    if (shared && !drawnByContent(n)) return [{ id: n.id, box: worldAabbOfNode(n) }];
    const world = worldBox(scene, n);
    if (!world) return [];
    return [{ id: n.id, box: shared ? mapBounds(invertTransform(worldTransformOf(scene, n.parentId)), world) : world }];
  });
}

/** A group and an instance are as large as what they show: their own width and height may be zero. */
const drawnByContent = (n: NodeLite) => n.kind === "group" || n.kind === "instance";

function worldBox(scene: SceneState, n: NodeLite): Bounds | null {
  if (n.kind === "group") return unionBounds(childrenOf(scene, n.id).filter((c) => c.visible).flatMap((c) => worldBox(scene, c) ?? []));
  if (n.kind === "instance") return contentWorldBounds(scene, n);
  return mapBounds(worldTransformOf(scene, n.parentId), worldAabbOfNode(n));
}

function isDistribute(cmd: AlignCommand): cmd is DistributeKind {
  return cmd === "distribute-h" || cmd === "distribute-v";
}

// The ops of an align command: one per node that REALLY moves.
//
// Nodes already in place produce no op, and it is not an optimization: a
// setProps rewriting the very same values would travel on the wire, and its
// inverse would end up in the undo entry -- a Ctrl+Z that "undoes" moves
// that never happened. If nobody moves the list is empty and alignSelection does not
// even open the gesture.
export function alignOps(scene: SceneState, ids: readonly string[], cmd: AlignCommand): Op[] {
  const boxes = boxesOf(scene, ids);
  if (boxes.length === 0) return [];
  const deltas = isDistribute(cmd)
    ? distributeDeltas(boxes.map((b) => b.box), cmd === "distribute-h" ? "x" : "y")
    : (() => {
        const target = alignTarget(scene, ids);
        return target ? boxes.map((b) => alignDelta(b.box, target, cmd)) : boxes.map(() => ZERO);
      })();
  const ops: Op[] = [];
  const shared = boxes.every((b) => scene.nodes.at(b.id).parentId === scene.nodes.at(boxes[0].id).parentId);
  boxes.forEach(({ id }, i) => {
    const n = scene.nodes.at(id);
    const { x: dx, y: dy } = shared ? { x: deltas[i].dx, y: deltas[i].dy }
      : mapVector(invertTransform(worldTransformOf(scene, n.parentId)), deltas[i].dx, deltas[i].dy);
    if ((Math.abs(dx) < STILL && Math.abs(dy) < STILL) || placedByLayout(scene, n)) return;
    // x and y travel ALWAYS together, even when one of the two deltas is zero: the
    // mask is the same for all commands, so the previews of different
    // gestures coalesce on the same key (see store.ts::previewKey)
    // and the final op is comparable with that of a drag.
    ops.push(makeSetPropsOp(id, { x: n.x + dx, y: n.y + dy }, ["x", "y"]));
  });
  return ops;
}

// THE COMMAND: a single gesture, however many nodes are moved -- hence a single
// undo entry and a single reconciliation round, exactly like a
// drag that moves ten nodes.
export function alignSelection(cmd: AlignCommand): void {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene) return;
  const ops = alignOps(scene, store.selection, cmd);
  if (ops.length === 0) return;
  store.beginGesture();
  store.endGesture(ops);
}
