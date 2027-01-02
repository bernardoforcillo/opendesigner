import { connectorOf } from "@/vector/connector";
import { labelOf, singleNote } from "@/store/stickyNote";
import type { NodeLite, SceneState } from "@/store/types";

// Maximum length of the content of a text node used as a
// fallback name (step 3): enough to recognize the row without pushing the
// panel horizontally. "…" signals the cut, it is not decorative.
const TEXT_FALLBACK_MAX = 30;

function fallbackName(n: NodeLite): string {
  if (n.kind === "rect") return "Rectangle";
  if (n.kind === "ellipse") return "Ellipse";
  if (n.kind === "polygon") return "Polygon";
  if (n.kind === "star") return "Star";
  // An image usually already has a name (tools/imageDrop.ts uses the file's),
  // so this fallback shows only for a node renamed to empty or
  // arrived from a paste without a name.
  if (n.kind === "image") return "Image";
  if (n.kind === "vector") return "Vector";
  // A group is born with a name already (tools/grouping.ts::GROUP_NAME): this is
  // the fallback for a group renamed to an empty string, or arrived from a
  // document that did not have it.
  if (n.kind === "group") return "Group";
  if (n.kind === "frame") return "Frame";
  // Shape PRESENT but not recognized by this model (one of the parallel tracks
  // added it to the `shape` oneof): neutral name. The branch exists
  // because without it the node would fall into the TEXT fallback below and the
  // row would say "Text" for something that is not text.
  if (n.kind === "unknown") return "Shape";
  // n.kind === "text": newlines and repeated spaces collapsed, so the label
  // stays on a single line even for multiline text.
  const flat = (n.text?.content ?? "").replace(/\s+/g, " ").trim();
  if (flat === "") return "Text";
  return cut(flat, TEXT_FALLBACK_MAX);
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

// The names a text is born with, by the text tool and by the board (internal/board/board.go): nobody chose them.
const BORN_WITH = new Set(["Text", "Sticky text", "Card text", "Branch text"]);

// The name shown for a row: `name` if set, otherwise the
// per-type fallback (Task 7, step 3). Exported because the properties panel
// (Task 8) and the preflight show the very same name for the same layer -- two
// independent implementations could silently diverge.
export function layerDisplayName(n: NodeLite): string {
  // The text tool names every layer it makes "Text" (tools/textTool.ts): a name nobody chose, which made ten
  // text layers read "Text" ten times. Until someone renames it, a text layer goes by what it says.
  if (n.kind === "text" && BORN_WITH.has(n.name)) return fallbackName(n);
  return n.name.trim() !== "" ? n.name : fallbackName(n);
}

/**
 * An arrow is born named after what it joins (vector/connect.ts): between two notes "Sticky note → Sticky note", like every
 * other one. While it has that name it goes by what the two ends are called in the lists. null: someone named it.
 */
function arrowLabel(scene: SceneState, n: NodeLite): string | null {
  const ends = connectorOf(n);
  const a = scene.nodes.get(ends?.from ?? ""), b = scene.nodes.get(ends?.to ?? "");
  if (!a || !b || n.name !== `${a.name || "Shape"} → ${b.name || "Shape"}`) return null;
  const end = (e: NodeLite) => cut(labelOf(scene, e.id) || layerDisplayName(e), TEXT_FALLBACK_MAX);
  return `${end(a)} → ${end(b)}`;
}

/** The same, for who has the document at hand: a sticky note still called "Sticky note", as all are born, goes by its words. */
export function layerLabel(scene: SceneState, n: NodeLite): string {
  if (n.kind === "vector") return arrowLabel(scene, n) ?? layerDisplayName(n);
  const words = n.kind === "group" && n.name === "Sticky note" ? singleNote(scene, n.id)?.text : undefined;
  return words?.text?.content.trim() ? layerDisplayName(words) : layerDisplayName(n);
}
