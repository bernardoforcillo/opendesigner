import type { NodeLite, StrokeLite } from "@/store/types";
import { subpathFills } from "@/store/vectorGeometry";

/**
 * The stroke a node gets when it has none yet and a width, an arrowhead or a brush is asked for: black, but for an open
 * path. That one is all line, and until it has a stroke the line is seen in the colour of its fill: giving an arrow to a
 * blue line turned it black.
 */
export function firstStroke(n: NodeLite, weight = 1): StrokeLite {
  const ink = n.kind === "vector" && n.vector && !n.vector.subpaths.some(subpathFills) ? n.fills[0] : undefined;
  return { color: ink && ink.a > 0 ? { ...ink } : { r: 0, g: 0, b: 0, a: 1 }, weight, align: "center" };
}
