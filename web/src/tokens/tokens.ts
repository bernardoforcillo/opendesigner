import { parseColor } from "@/svg/color";
import { uuid } from "@/tools/ops";
import { variableValueIn } from "@/store/variables";
import type { CollectionLite, FillLite, SceneState, VariableLite } from "@/store/types";

// DESIGN TOKENS in and out. The variables of the document leave as
//  - a W3C Design Tokens (DTCG) JSON file -- one top-level group per collection, a nested
//    group for every "/" in a variable's name, `$type` and `$value` for the first mode and the
//    other modes under `$extensions."com.opendesigner".modes` (the format has no modes of its
//    own) -- that Style Dictionary, Tokens Studio and other token tools read;
//  - CSS custom properties: `:root` carries the first mode of every collection and a
//    `[data-theme="<mode>"]` block overrides what the other modes change.
// An alias leaves as the value it resolves to in each mode (the formats here have no portable
// alias across our collections); a string variable leaves as a "string" token and a boolean one as a "boolean" token (CSS: true / false).
// A DTCG file comes back in as new collections of variables. Pure: scene in, text out and the
// reverse, never touching the store.

export const EXT = "com.opendesigner";

const channel = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");

/** #rrggbb, or #rrggbbaa when not opaque. */
export function colorToHex(c: { r: number; g: number; b: number; a: number }): string {
  return `#${channel(c.r)}${channel(c.g)}${channel(c.b)}${c.a >= 1 ? "" : channel(c.a)}`;
}

type Value = FillLite | number | string | boolean;

/** The value of `v` in `mode` (an alias resolved, a mode with no value falling back to the default). */
function valueOf(scene: SceneState, v: VariableLite, mode: string): Value | undefined {
  return variableValueIn(scene, v, mode);
}

type Json = { [k: string]: unknown };

const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);

// "primary" beside "primary/hover": the format has no token that is also a group, and gives the group's own value the
// reserved name $root. The token used to be overwritten by the group, and was missing from the file.
function put(root: Json, path: string[], leaf: Json): void {
  let cur = root;
  for (const seg of path.slice(0, -1)) {
    const next = cur[seg];
    cur = (!isObject(next) ? (cur[seg] = {}) : "$value" in next ? (cur[seg] = { $root: next }) : next) as Json;
  }
  const last = path[path.length - 1], there = cur[last];
  if (isObject(there) && !("$value" in there)) there.$root = leaf;
  else cur[last] = leaf;
}

/** `name`, or the first "name 2", "name 3" not in `used`, which it joins: two of the same name overwrote each other in the file. */
export function unusedName(used: Set<string>, name: string, gap = " "): string {
  let out = name;
  for (let i = 2; used.has(out); i++) out = `${name}${gap}${i}`;
  used.add(out);
  return out;
}

/** The document's variables as a DTCG token tree. */
export function toDtcg(scene: SceneState): string {
  const root: Json = {};
  const cols = Object.values(scene.collections).sort((a, b) => a.name.localeCompare(b.name));
  const colNames = new Set<string>();
  for (const col of cols) {
    const group: Json = {};
    const names = new Set<string>(), modeNames = new Set<string>();
    const modes = col.modes.map((m) => ({ id: m.id, name: unusedName(modeNames, m.name) }));
    const vars = Object.values(scene.variables).filter((v) => v.collectionId === col.id).sort((a, b) => a.name.localeCompare(b.name));
    const first = col.modes[0]?.id ?? "";
    for (const v of vars) {
      const fmt = (x: Value | undefined) => (typeof x === "number" || typeof x === "string" || typeof x === "boolean" ? x : x ? colorToHex(x) : undefined);
      const leaf: Json = { $type: v.type, $value: fmt(valueOf(scene, v, first)) };
      const extra: Json = {};
      for (const m of modes.slice(1)) {
        const x = fmt(v.aliasOf !== undefined || m.id in v.values ? valueOf(scene, v, m.id) : undefined);
        if (x !== undefined) extra[m.name] = x;
      }
      if (Object.keys(extra).length > 0) leaf.$extensions = { [EXT]: { modes: extra } };
      put(group, unusedName(names, v.name.split("/").filter((s) => s !== "").join("/")).split("/"), leaf);
    }
    if (col.modes.length > 0) group.$extensions = { [EXT]: { modes: modes.map((m) => m.name) } };
    root[unusedName(colNames, col.name)] = group;
  }
  return JSON.stringify(root, null, 2) + "\n";
}

const cssIdent = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/** The document's variables as CSS custom properties. */
export function toCssVariables(scene: SceneState): string {
  const rootLines: string[] = [];
  const blocks: string[] = [];
  const names = new Set<string>();
  const cols = Object.values(scene.collections).sort((a, b) => a.name.localeCompare(b.name));
  for (const col of cols) {
    const vars = Object.values(scene.variables).filter((v) => v.collectionId === col.id).sort((a, b) => a.name.localeCompare(b.name));
    const first = col.modes[0]?.id ?? "";
    const named = new Map(vars.map((v) => {
      const own = v.name.split("/").map(cssIdent).join("-");
      // The same name in two collections says which one it is of; whatever is still the same is numbered.
      return [v.id, unusedName(names, names.has(own) ? `${cssIdent(col.name)}-${own}` : own, "-")];
    }));
    const name = (v: VariableLite) => `--${named.get(v.id)}`;
    const themes = new Set<string>();
    const theme = new Map(col.modes.map((m) => [m.id, unusedName(themes, cssIdent(m.name), "-")]));
    const css = (x: Value | undefined) => (typeof x === "number" || typeof x === "boolean" ? String(x) : typeof x === "string" ? JSON.stringify(x) : x ? colorToHex(x) : undefined);
    for (const v of vars) {
      const x = css(valueOf(scene, v, first));
      if (x !== undefined) rootLines.push(`  ${name(v)}: ${x};`);
    }
    for (const m of col.modes.slice(1)) {
      const lines = vars.flatMap((v) => {
        const x = css(v.aliasOf !== undefined || m.id in v.values ? valueOf(scene, v, m.id) : undefined);
        const base = css(valueOf(scene, v, first));
        return x !== undefined && x !== base ? [`  ${name(v)}: ${x};`] : [];
      });
      if (lines.length > 0) blocks.push(`[data-theme="${theme.get(m.id)}"] {\n${lines.join("\n")}\n}`);
    }
  }
  const head = rootLines.length > 0 ? `:root {\n${rootLines.join("\n")}\n}` : "";
  return [head, ...blocks].filter((s) => s !== "").join("\n\n") + (head || blocks.length ? "\n" : "");
}

// ---------- import ----------

export interface ImportedTokens {
  collections: CollectionLite[];
  variables: VariableLite[];
  /** Tokens that could not be read: their path and why. */
  skipped: string[];
}

/** The variable types a token's `$type` can become; the others (fontFamily, shadow…) are skipped. */
const READABLE: ReadonlySet<string | undefined> = new Set(["color", "number", "dimension", "string", "boolean", undefined]);

function parseValue(type: string | undefined, raw: unknown): Value | null {
  if (type === "string") return typeof raw === "string" ? raw : null;
  if (typeof raw === "boolean") return type === "boolean" || type === undefined ? raw : null;
  if (type === "boolean") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return type === "color" ? null : raw;
  if (typeof raw !== "string") return null;
  if (type === "color" || (type === undefined && /^(#|rgb|hsl)/i.test(raw.trim()))) {
    const c = parseColor(raw.trim());
    return c ? { r: c.r, g: c.g, b: c.b, a: c.a } : null;
  }
  // "12px" / "0.5rem" / "8": a number token keeps its number.
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(px|rem|em|%)?\s*$/.exec(raw);
  return m ? Number(m[1]) : null;
}

/**
 * Reads a DTCG JSON text into collections and variables. Every top-level group becomes a
 * collection; a group's `$type` is inherited by its tokens; modes come from the
 * `com.opendesigner` extension this file format was exported with (a file from elsewhere has a
 * single mode "Default"). Throws on text that is not a JSON object.
 */
export function fromDtcg(text: string, scene: SceneState): ImportedTokens {
  const json: unknown = JSON.parse(text);
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Error("not a design tokens file");
  const out: ImportedTokens = { collections: [], variables: [], skipped: [] };
  const taken = new Set(Object.values(scene.collections).map((c) => c.name));
  for (const [groupName, group] of Object.entries(json as Json)) {
    if (groupName.startsWith("$") || typeof group !== "object" || group === null) continue;
    const ext = ((group as Json).$extensions as Json | undefined)?.[EXT] as Json | undefined;
    const modeNames = Array.isArray(ext?.modes) ? (ext!.modes as unknown[]).filter((m): m is string => typeof m === "string" && m !== "") : [];
    const modes = (modeNames.length > 0 ? modeNames : ["Default"]).map((name) => ({ id: uuid(), name }));
    let name = groupName;
    for (let n = 2; taken.has(name); n++) name = `${groupName} ${n}`;
    taken.add(name);
    const col: CollectionLite = { id: uuid(), name, modes };
    const before = out.variables.length;
    const walk = (node: Json, path: string[], inherited: string | undefined) => {
      const type = typeof node.$type === "string" ? node.$type : inherited;
      if ("$value" in node) {
        const label = path.join("/");
        if (!READABLE.has(type)) { out.skipped.push(`${groupName}/${label}: type ${type}`); return; }
        const first = parseValue(type === "dimension" ? "number" : type, node.$value);
        if (first === null) { out.skipped.push(`${groupName}/${label}: unreadable value`); return; }
        const kind: VariableLite["type"] = typeof first === "object" ? "color" : typeof first as "number" | "string" | "boolean";
        const values: VariableLite["values"] = { [modes[0].id]: first };
        const extra = ((node.$extensions as Json | undefined)?.[EXT] as Json | undefined)?.modes as Json | undefined;
        for (const m of modes.slice(1)) {
          values[m.id] = parseValue(kind, extra?.[m.name]) ?? first;
        }
        out.variables.push({ id: uuid(), collectionId: col.id, name: label, type: kind, values });
        return;
      }
      for (const [k, child] of Object.entries(node)) {
        if (!isObject(child)) continue;
        if (k === "$root" && path.length > 0) walk(child, path, type);
        else if (!k.startsWith("$")) walk(child, [...path, k], type);
      }
    };
    walk(group as Json, [], undefined);
    if (out.variables.length > before) out.collections.push(col);
  }
  return out;
}
