import type { NodeLite, StrokeLite } from "@/store/types";
import type { PathCmd } from "@/renderer/shapeGeometry";
import { sideBandRects } from "@/renderer/strokeSides";
import { brushStrokeCommands } from "@/vector/brush";
import { variableStrokeCommands } from "@/vector/widthProfile";

// STROKES THAT ARE A FILLED SHAPE: a brush's stamps, a width that changes along the path, a border with its own weight
// on each side. One answer for the canvas, the GPU renderer and every file, in the space the node's x and y are in: the
// stamps and the variable outline are computed from the node's own corner, and the canvas used to draw them from there,
// away from the line they belong to.

export interface StrokeInk { cmds: PathCmd[]; rule: "nonzero" | "evenodd" }

/** The area a stroke fills, or null when it is an ordinary line to be stroked. */
export function strokeInk(n: NodeLite, s: StrokeLite): StrokeInk | null {
  // Stamps are all wound the same way and merge where they overlap.
  if (n.kind === "vector" && s.brush) return { cmds: moved(brushStrokeCommands(n, s), n), rule: "nonzero" };
  if (n.kind === "vector" && s.widthProfile && s.widthProfile.length > 0) return { cmds: moved(variableStrokeCommands(n, s), n), rule: "evenodd" };
  if (s.sides && (n.kind === "rect" || n.kind === "frame")) {
    const { outer, inner } = sideBandRects(n, s);
    return { cmds: [...rect(outer), ...rect(inner)], rule: "evenodd" };
  }
  return null;
}

const rect = (r: { x: number; y: number; width: number; height: number }): PathCmd[] =>
  [["M", r.x, r.y], ["L", r.x + r.width, r.y], ["L", r.x + r.width, r.y + r.height], ["L", r.x, r.y + r.height], ["Z"]];

// The source commands are cached per vector, not per position: moving a node must not make them again.
const moved = (cmds: readonly PathCmd[], by: { x: number; y: number }): PathCmd[] => cmds.map((c): PathCmd =>
  c[0] === "Z" ? c
    : c[0] === "C" ? ["C", c[1] + by.x, c[2] + by.y, c[3] + by.x, c[4] + by.y, c[5] + by.x, c[6] + by.y]
    : [c[0], c[1] + by.x, c[2] + by.y]);
