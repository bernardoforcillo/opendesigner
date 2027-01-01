import type { Variable as PbVariable, VariableCollection as PbCollection } from "@/gen/opendesigner/v1/opendesigner_pb";
import { VariableType } from "@/gen/opendesigner/v1/opendesigner_pb";
import { recordDelta } from "@/store/sceneDelta";
import { deriveBooleans } from "@/store/booleans";
import { deriveConnectors } from "@/store/connectors";
import { deriveMasters } from "@/store/masters";
import { deriveThreads } from "@/store/threads";
import { deriveColumns } from "@/store/columns";
import { taggedOf } from "@/store/tagged";
import { resolveTextStyleNode } from "@/store/typography";
import { resolvePaintStylesNode, usesPaintStyle } from "@/store/paintStyles";
import { hasRich, resolveRichNode } from "@/store/richText";
import { deriveTextTokens } from "@/store/textTokens";
import { misplaced } from "@/store/storyPages";
import { deriveWrap } from "@/store/wrap";
import { deriveLayers, isValidSwatch, resolveObjectStyleNode } from "@/store/graphics";
import { deriveTextPaths } from "@/store/textPath";
import { deriveAnchored, movedByAnchor, placedByText } from "@/store/anchored";
import type { CollectionLite, FillLite, NodeLite, SceneState, VariableLite, VariableTypeLite } from "@/store/types";

// VARIABLES (design tokens) -- the TypeScript twin of internal/core/variables.go.
// Go is the authority; every rule here repeats one there, and the golden
// fixture testdata/golden/variables.json runs both sides. See the invariants at
// the top of that file.

/** The auto layout lengths a number variable can drive. */
const LAYOUT_NUMBER_KEYS: ReadonlySet<string> = new Set(["spacing", "cross_spacing", "padding_left", "padding_top", "padding_right", "padding_bottom"]);

/** A binding key the layout engine reads (store/layout.ts re-lays-out when one of these changes). */
export const isLayoutKey = (key: string): boolean => key === "visible" || LAYOUT_NUMBER_KEYS.has(key);

/**
 * The variable type a binding key accepts, or null if the key is not in the
 * grammar. Parity with core.BindingType.
 *
 *   opacity | rotation | corner_radius | strokes.N.weight   number
 *   font_size (text nodes)                                   number
 *   fills.N | strokes.N                                      color
 *   text (text nodes)                                        string
 *   visible                                                  boolean
 *   spacing | cross_spacing | padding_left | padding_top
 *     | padding_right | padding_bottom (auto layout frames)   number
 */
export function bindingType(key: string): VariableTypeLite | null {
  if (key === "opacity" || key === "rotation" || key === "corner_radius" || key === "font_size" || LAYOUT_NUMBER_KEYS.has(key)) return "number";
  if (key === "text") return "string";
  if (key === "visible") return "boolean";
  const parts = key.split(".");
  if (parts.length < 2 || parts.length > 3) return null;
  if (parts[0] !== "fills" && parts[0] !== "strokes") return null;
  if (!isIndex(parts[1])) return null;
  if (parts.length === 2) return "color";
  return parts[0] === "strokes" && parts[2] === "weight" ? "number" : null;
}

// A canonical non-negative decimal: "0", "12" -- not "01", "-1", "+1", "1e2".
function isIndex(s: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(s);
}

const unit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

/** Parity with core.validateCollection. */
export function isValidCollection(c: PbCollection | undefined): c is PbCollection {
  if (!c || c.id === "" || c.modes.length === 0) return false;
  const seen = new Set<string>();
  for (const m of c.modes) {
    if (m.id === "" || seen.has(m.id)) return false;
    seen.add(m.id);
  }
  return true;
}

/**
 * Parity with core.validateVariable. It reads the wire message, not the Lite
 * form: a value with no `kind` is a type mismatch here (toVariableLite would
 * silently drop it).
 */
export function isValidVariable(state: SceneState, v: PbVariable | undefined): v is PbVariable {
  if (!v || v.id === "") return false;
  const col = state.collections[v.collectionId];
  if (!col) return false;
  if (v.type !== VariableType.COLOR && v.type !== VariableType.NUMBER && v.type !== VariableType.STRING && v.type !== VariableType.BOOLEAN) return false;
  const type: VariableTypeLite = v.type === VariableType.COLOR ? "color" : v.type === VariableType.STRING ? "string" : v.type === VariableType.BOOLEAN ? "boolean" : "number";
  const prev = state.variables[v.id];
  if (prev && (prev.type !== type || prev.collectionId !== v.collectionId)) return false;
  if (!isValidSwatch(state, v)) return false;
  if (v.aliasOf !== "") return isValidAlias(state, v, type);
  const modes = new Set(col.modes.map((m) => m.id));
  for (const [mode, val] of Object.entries(v.values)) {
    if (!modes.has(mode)) return false;
    if (type === "color") {
      if (val.kind.case !== "color") return false;
      const { r, g, b, a } = val.kind.value;
      if (![r, g, b, a].every(unit)) return false;
    } else if (type === "string") {
      if (val.kind.case !== "text") return false;
    } else if (type === "boolean") {
      if (val.kind.case !== "boolean") return false;
    } else if (val.kind.case !== "number" || !Number.isFinite(val.kind.value)) return false;
  }
  return true;
}

// Bounds the walk along an alias chain; cycles are refused on write, so it only guards a corrupt document.
const MAX_ALIAS_DEPTH = 32;

/** Parity with core.validateAlias: no values, an existing target of the same type, no cycle. */
function isValidAlias(state: SceneState, v: PbVariable, type: VariableTypeLite): boolean {
  if (Object.keys(v.values).length > 0) return false;
  let cur = state.variables[v.aliasOf];
  if (v.aliasOf === v.id || !cur || cur.type !== type) return false;
  for (let i = 0; cur?.aliasOf !== undefined; i++) {
    if (cur.aliasOf === v.id || i >= MAX_ALIAS_DEPTH) return false;
    cur = state.variables[cur.aliasOf];
  }
  return true;
}

/** `gone` plus every variable that aliases one of them, through any number of hops. Parity with core.withAliases. */
export function withAliases(state: SceneState, gone: ReadonlySet<string>): Set<string> {
  const out = new Set(gone);
  for (let grew = true; grew;) {
    grew = false;
    for (const v of Object.values(state.variables)) {
      if (!out.has(v.id) && v.aliasOf !== undefined && out.has(v.aliasOf)) { out.add(v.id); grew = true; }
    }
  }
  return out;
}

/** Parity with core.validateBindings. */
export function areValidBindings(state: SceneState, bindings: Readonly<Record<string, string>> | undefined): boolean {
  for (const [key, id] of Object.entries(bindings ?? {})) {
    const want = bindingType(key);
    if (want === null || state.variables[id]?.type !== want) return false;
  }
  return true;
}

/** Parity with core.validateModes. */
export function areValidModes(state: SceneState, modes: Readonly<Record<string, string>> | undefined): boolean {
  for (const [col, mode] of Object.entries(modes ?? {})) {
    if (!state.collections[col]?.modes.some((m) => m.id === mode)) return false;
  }
  return true;
}

// ---------- cascades (invariant 6) ----------

/** The nodes with their entries rewritten by `fix` (which returns null to keep a node). */
function rewriteNodes(state: SceneState, fix: (n: NodeLite) => NodeLite | null): SceneState["nodes"] {
  let edit: ReturnType<SceneState["nodes"]["edit"]> | null = null;
  for (const n of state.nodes.values()) {
    const next = fix(n);
    if (next) (edit ??= state.nodes.edit()).set(n.id, next);
  }
  return edit ? edit.done() : state.nodes;
}

function without<T>(rec: Readonly<Record<string, T>>, drop: (k: string, v: T) => boolean): Record<string, T> | undefined {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) if (!drop(k, v)) out[k] = v;
  return Object.keys(out).length === 0 ? undefined : out;
}

/** Removes from the nodes the bindings to `gone` variables and the mode pins of `col` (if given). */
export function unbindNodes(state: SceneState, gone: ReadonlySet<string>, pinnedCollection?: string): SceneState["nodes"] {
  return rewriteNodes(state, (n) => {
    const hitsBinding = !!n.bindings && Object.values(n.bindings).some((id) => gone.has(id));
    const hitsMode = pinnedCollection !== undefined && !!n.modes && pinnedCollection in n.modes;
    if (!hitsBinding && !hitsMode) return null;
    const next: NodeLite = { ...n };
    if (hitsBinding) {
      const b = without(n.bindings!, (_, id) => gone.has(id));
      if (b) next.bindings = b; else delete next.bindings;
    }
    if (hitsMode) {
      const m = without(n.modes!, (k) => k === pinnedCollection);
      if (m) next.modes = m; else delete next.modes;
    }
    return next;
  });
}

/** setCollection over an existing collection: the removed modes take their values and pins with them. */
export function dropRemovedModes(state: SceneState, col: CollectionLite): Pick<SceneState, "variables" | "nodes"> {
  const keep = new Set(col.modes.map((m) => m.id));
  let variables = state.variables;
  for (const v of Object.values(state.variables)) {
    if (v.collectionId !== col.id || Object.keys(v.values).every((m) => keep.has(m))) continue;
    if (variables === state.variables) variables = { ...variables };
    const values: VariableLite["values"] = {};
    for (const [m, val] of Object.entries(v.values)) if (keep.has(m)) values[m] = val;
    variables[v.id] = { ...v, values };
  }
  const nodes = rewriteNodes(state, (n) => {
    const pin = n.modes?.[col.id];
    if (pin === undefined || keep.has(pin)) return null;
    const next: NodeLite = { ...n };
    const m = without(n.modes!, (k) => k === col.id);
    if (m) next.modes = m; else delete next.modes;
    return next;
  });
  return { variables, nodes };
}

// ---------- resolution ----------

/**
 * The mode of `collectionId` in force for node `nodeId`: the nearest ancestor
 * (the node itself included) that pins the collection to a mode it still has,
 * else the collection's first mode. "" if the collection does not exist.
 * Parity with core.ActiveMode.
 */
export function activeMode(state: SceneState, nodeId: string, collectionId: string): string {
  const col = state.collections[collectionId];
  if (!col || col.modes.length === 0) return "";
  let cur = state.nodes.get(nodeId);
  for (let guard = 0; cur && guard < 10000; guard++) {
    const m = cur.modes?.[collectionId];
    if (m !== undefined && col.modes.some((x) => x.id === m)) return m;
    cur = state.nodes.get(cur.parentId);
  }
  return col.modes[0].id;
}

/** The value of `v` in `mode`, falling back to the collection's default mode. Parity with core.VariableValueIn. */
export function variableValueIn(state: SceneState, v: VariableLite, mode: string): FillLite | number | string | boolean | undefined {
  // An alias follows its chain to the variable that holds the values: at each
  // hop `mode` is kept when the target's collection has a mode with that id,
  // else the target's first mode is used.
  for (let i = 0; v.aliasOf !== undefined && i < MAX_ALIAS_DEPTH; i++) {
    const t = state.variables[v.aliasOf];
    if (!t) return undefined;
    const modes = state.collections[t.collectionId]?.modes ?? [];
    if (!modes.some((m) => m.id === mode)) mode = modes[0]?.id ?? "";
    v = t;
  }
  if (v.aliasOf !== undefined) return undefined;
  if (mode in v.values) return v.values[mode];
  const first = state.collections[v.collectionId]?.modes[0];
  return first ? v.values[first.id] : undefined;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * `n` with its bindings replaced by the values of the active modes. A node
 * without bindings is returned as is; the document is never touched. A binding
 * whose variable, value or target is missing is ignored: the literal stays.
 * Parity with core.ResolveNode.
 */
export function resolveNode(state: SceneState, n: NodeLite): NodeLite {
  // Formatting last: its paragraphs build on the node's final style (shared style and bindings applied).
  return resolveRichNode(state, resolveBindings(state, resolveObjectStyleNode(state, resolvePaintStylesNode(state, resolveTextStyleNode(state, n)))));
}

function resolveBindings(state: SceneState, n: NodeLite): NodeLite {
  if (!n.bindings) return n;
  let out: NodeLite | null = null;
  const edit = () => (out ??= { ...n, fills: [...n.fills], strokes: [...n.strokes] });
  for (const key of Object.keys(n.bindings).sort()) {
    const v = state.variables[n.bindings[key]];
    if (!v) continue;
    const val = variableValueIn(state, v, activeMode(state, n.id, v.collectionId));
    if (val === undefined) continue;
    const parts = key.split(".");
    if (typeof val === "boolean") {
      if (key === "visible") edit().visible = val;
      continue;
    }
    if (typeof val === "string") {
      // Only "text" takes a string, and only a text node has content.
      if (key === "text" && n.text) { const o = edit(); o.text = { ...o.text!, content: val }; }
      continue;
    }
    if (typeof val === "number") {
      if (LAYOUT_NUMBER_KEYS.has(key)) {
        // Auto layout frames only; a negative value is clamped like a literal one cannot be.
        if (n.autoLayout) {
          const v = Math.max(0, val);
          const al = { ...((out as NodeLite | null)?.autoLayout ?? n.autoLayout) };
          if (key === "spacing") al.spacing = v;
          else if (key === "cross_spacing") al.crossSpacing = v;
          else if (key === "padding_left") al.paddingLeft = v;
          else if (key === "padding_top") al.paddingTop = v;
          else if (key === "padding_right") al.paddingRight = v;
          else al.paddingBottom = v;
          edit().autoLayout = al;
        }
      }
      else if (key === "font_size") { if (n.text && val > 0) { const o = edit(); o.text = { ...o.text!, style: { ...o.text!.style, fontSize: val } }; } }
      else if (key === "opacity") edit().opacity = clamp01(val);
      else if (key === "rotation") edit().rotation = val;
      else if (key === "corner_radius") { if (n.kind === "rect") edit().cornerRadius = Math.max(0, val); }
      else {
        const i = Number(parts[1]);
        if (i < n.strokes.length) edit().strokes[i] = { ...n.strokes[i], weight: Math.max(0, val) };
      }
      continue;
    }
    const i = Number(parts[1]);
    if (parts[0] === "fills") {
      // Only a solid fill takes a color: a gradient has no single color to replace.
      if (i < n.fills.length && !n.fills[i].gradient) edit().fills[i] = { r: val.r, g: val.g, b: val.b, a: val.a };
    } else if (i < n.strokes.length && !n.strokes[i].color.gradient) {
      edit().strokes[i] = { ...n.strokes[i], color: { r: val.r, g: val.g, b: val.b, a: val.a } };
    }
  }
  return out ?? n;
}

const resolved = new WeakMap<SceneState, SceneState>();

/**
 * The scene the canvas shows: `scene` with every bound property replaced by
 * its variable's value for the node's active mode. It is derived, never
 * written -- like the posed scene of an animation (animation/pose.ts): no op
 * goes out and the document does not change.
 *
 * Returns `scene` itself (same identity, no work) when the document has no
 * variables, which is every document that does not use the feature.
 */
export function resolveScene(raw: SceneState): SceneState {
  const first = drawOnce(raw);
  const hit = settled.get(first);
  if (hit) return hit;
  // A page number in the text ("see page 7") and the chapter title at the top of a page depend on where a story's
  // words fall, which is known only once it has flowed: then those are drawn again.
  const placed = misplaced(raw, first);
  let out = first;
  if (placed) {
    const again: SceneState = { ...raw, placed };
    recordDelta(again, raw, []);
    out = drawOnce(again);
  }
  settled.set(first, out);
  return out;
}
const settled = new WeakMap<SceneState, SceneState>();

function drawOnce(raw: SceneState): SceneState {
  // Threaded text flows last, over the final styles.
  const whole = resolveBase(raw);
  return deriveAnchored(deriveThreads(deriveColumns(deriveTextPaths(deriveWrap(whole)))), whole);
}

/** Whether a text decides where this object is: it cannot be moved, only its place in the text can. */
export const isAnchored = (raw: SceneState, id: string): boolean => placedByText(resolveScene(raw)).has(id);

const seen = new WeakMap<SceneState, SceneState>();

/**
 * The document as the tools read it: the unresolved scene, with each anchored object where the canvas draws it. A click,
 * the handles and the text field look for an object where it is seen, and an anchored one's own x, y and page are not
 * that. A connector's own path is the one it was made with, so it too is read as it is drawn. `raw` itself when there are
 * neither.
 */
export function seenScene(raw: SceneState): SceneState {
  const hit = seen.get(raw);
  if (hit) return hit;
  const out = resolveScene(raw);
  const ids = movedByAnchor(out);
  const arrows = [...taggedOf(raw).connectors].filter((id) => out.nodes.get(id)?.vector !== raw.nodes.get(id)?.vector);
  let made = raw;
  if (ids.length > 0 || arrows.length > 0) {
    const edit = raw.nodes.edit();
    const changed: string[] = [];
    for (const id of ids) {
      const own = raw.nodes.get(id), at = out.nodes.get(id);
      if (!own || !at) continue; // a master page's copy: not in the document
      edit.set(id, { ...own, parentId: at.parentId, orderKey: at.orderKey, x: at.x, y: at.y, visible: own.visible && at.visible });
      changed.push(id);
    }
    for (const id of arrows) {
      const at = out.nodes.at(id);
      edit.set(id, { ...raw.nodes.at(id), x: at.x, y: at.y, width: at.width, height: at.height, rotation: at.rotation, vector: at.vector });
      changed.push(id);
    }
    if (changed.length > 0) {
      made = { ...raw, nodes: edit.done() };
      recordDelta(made, raw, changed);
    }
  }
  seen.set(raw, made);
  return made;
}

/**
 * `raw` with what its variables decide about the WORDS -- a text's content, and whether something is seen -- and nothing
 * else: for a file that sets the text on its own and reads the markers in it (export/epubReflow.ts).
 */
export function writtenScene(raw: SceneState): SceneState {
  let edit: ReturnType<SceneState["nodes"]["edit"]> | null = null;
  for (const n of raw.nodes.values()) {
    if (!n.bindings?.visible && !n.bindings?.text) continue;
    const { visible, text } = resolveBindings(raw, n);
    if (visible !== n.visible || text?.content !== n.text?.content) (edit ??= raw.nodes.edit()).set(n.id, { ...n, visible, ...(n.text ? { text: { ...n.text, content: text!.content } } : {}) });
  }
  return edit ? { ...raw, nodes: edit.done() } : raw;
}

function resolveBase(raw: SceneState): SceneState {
  // Master pages' copies first (so the passes below also see them), then live boolean groups (store/booleans.ts), then connectors (store/connectors.ts), then the
  // variables over the result.
  const scene = deriveConnectors(deriveBooleans(deriveLayers(deriveTextTokens(deriveMasters(raw)))));
  if (Object.keys(scene.variables).length === 0 && Object.keys(scene.textStyles).length === 0 && taggedOf(scene).bound.size === 0) return scene;
  const hit = resolved.get(scene);
  if (hit) return hit;
  let edit: ReturnType<SceneState["nodes"]["edit"]> | null = null;
  const changed: string[] = [];
  for (const id of taggedOf(scene).bound) {
    const n = scene.nodes.get(id);
    if (!n || (!n.bindings && !n.textStyleId && !n.objectStyleId && !hasRich(n) && !usesPaintStyle(n))) continue;
    const r = resolveNode(scene, n);
    if (r === n) continue;
    (edit ??= scene.nodes.edit()).set(n.id, r);
    changed.push(n.id);
  }
  let out = scene;
  if (edit) {
    out = { ...scene, nodes: edit.done() };
    recordDelta(out, scene, changed);
  }
  resolved.set(scene, out);
  return out;
}
