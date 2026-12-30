import type { MessageKey, Translator } from "@/i18n";

// WHAT CHANGED BETWEEN TWO VERSIONS, in words. The server names the change, the thing and the property as the document
// stores them ("changed", "node", "layout_sizing_x"): fit for an agent, not for whoever decides whether to merge.

const KINDS: Record<string, MessageKey> = { added: "added|merge", removed: "removed|merge", changed: "changed" };

const THINGS: Record<string, MessageKey> = {
  node: "layer", page: "page|merge", flow: "flow", transition: "flow step", clip: "animation", collection: "variable collection",
  variable: "variable", font: "font", text_style: "text style", component_set: "component set",
};

const PROPERTIES: readonly (readonly [RegExp, MessageKey])[] = [
  [/^[xy]$/, "position"], [/^(width|height)$/, "size"], [/^rotation$/, "rotation"], [/^opacity$/, "opacity|merge"], [/^name$/, "name"],
  [/^visible$/, "visibility"], [/_style_id$/, "style"], [/^fill/, "fill|merge"], [/^stroke/, "stroke|merge"], [/^effects$/, "effects|merge"],
  [/^text$/, "text|merge"], [/^vector$/, "shape"], [/^(corner_|radii)/, "corners"], [/^(parent|order_key|layer_id)$/, "place in the layers"],
  [/^(auto_layout|layout_|constraint_|min_|max_|grid_cell)/, "layout"], [/^blend_mode$/, "blending"], [/^(bindings|modes)$/, "variables"],
];

const kindText = (tr: Translator, kind: string): string => (KINDS[kind] ? tr.t(KINDS[kind]) : kind);
const thingText = (tr: Translator, entity: string): string => (THINGS[entity] ? tr.t(THINGS[entity]) : entity);
export const propertyText = (tr: Translator, path: string): string => tr.t(PROPERTIES.find(([re]) => re.test(path))?.[1] ?? "other settings");

/** A change as the review shows it: each property once, so that x and y are one "position". */
export function changeText(tr: Translator, c: { kind: string; entity: string; paths: readonly string[]; conflictPaths?: readonly string[] }): { kind: string; thing: string; properties: string; conflicts: string } {
  const words = (paths: readonly string[]) => [...new Set(paths.map((p) => propertyText(tr, p)))].join(", ");
  return { kind: kindText(tr, c.kind), thing: thingText(tr, c.entity), properties: words(c.paths), conflicts: words(c.conflictPaths ?? []) };
}
