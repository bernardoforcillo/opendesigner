import { useEffect, useRef, type ReactNode } from "react";
import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import type { NodeLite } from "@/store/types";
import { Button, cls, IconButton } from "@/ui/ds";
import { ColorField } from "@/ui/fields/ColorField";
import { GradientControls } from "@/ui/GradientControls";
import { isNoFill } from "@/ui/gradientOps";
import { bindingOps, variablesOfType } from "@/ui/variableOps";
import {
  applyEffectStyleOps, applyPaintStyleOps, createEffectStyleOps, createPaintStyleOps, deleteEffectStyleOps, deletePaintStyleOps,
  editPaintStyleOps, paintStyleIdOf, paintStyleLookup, recolorPaintStyleOps, renameEffectStyleOps, renamePaintStyleOps, type PaintTarget,
} from "@/ui/styleOps";

// SHARED PAINT AND EFFECT STYLES in the properties panel (docs/shapes.md): pick a style from the document's list,
// make a new one from what the node has, detach (the node keeps what was drawn) or delete. A node that uses a
// paint style is drawn with the style's paints: changing them here changes the style, for every node that uses it.
// Every choice is ONE gesture = one undo step.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

const MIXED = "__mixed";
/** Before a variable's id in the menu, where the other ids are the styles'. */
const VARIABLE = "var:";

function same<T>(values: readonly T[]): T | typeof MIXED {
  return values.every((v) => Object.is(v, values[0])) ? values[0] : MIXED;
}

/** The selected nodes, or null when the selection is empty or has a node that is gone. */
function useSelected(): { nodes: NodeLite[]; ids: string[] } | null {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || selection.length === 0) return null;
  const nodes = selection.map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => n !== undefined);
  return nodes.length === selection.length ? { nodes, ids: [...selection] } : null;
}

/** True when every selected node draws `target` with a (still existing) shared paint style. */
export function usesPaintStyleFor(scene: { paintStyles: Record<string, unknown> } | null, nodes: readonly NodeLite[], target: PaintTarget): boolean {
  return !!scene && nodes.length > 0 && nodes.every((n) => {
    const id = paintStyleIdOf(n, target);
    return id !== undefined && !!scene.paintStyles[id];
  });
}

/** The style made by the last press: the button is beside the title and the name field in the section, which takes it once. */
let justMade: string | null = null;

/** What the picked style is, to be changed in place: until here a shared colour could be made and deleted, never edited. */
function SharedStyle({ id, name, onRename, children }: { id: string; name: string; onRename: (name: string) => void; children?: ReactNode }) {
  const { t } = useT();
  const input = useRef<HTMLInputElement>(null);
  // Born "Fill 1": the name is ready to be typed over, as in the windows of the styles.
  useEffect(() => {
    if (justMade !== id) return;
    justMade = null;
    input.current?.focus();
    input.current?.select();
  }, [id]);
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
      <input
        ref={input} aria-label={t("Style name")} className={cls.input} defaultValue={name} key={name} maxLength={80} spellCheck={false}
        onBlur={(e) => { if (e.target.value.trim() === "") e.target.value = name; else onRename(e.target.value); }}
        onKeyDown={(e) => {
          e.stopPropagation(); // the canvas shortcuts must not act while typing
          if (e.key === "Escape") e.currentTarget.value = name;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
      {children}
      <p className="text-[12px] text-fg-subtle">{t("Changes here reach every layer that uses this style.")}</p>
    </div>
  );
}

/** The binding a colour variable takes on a fill or on a stroke. */
const slotOf = (target: PaintTarget) => (target === "fill" ? "fills.0" : "strokes.0");

/** Beside the title of the Fill or Stroke section: makes a shared style of what the one selected layer has. */
export function NewPaintStyle({ target }: { target: PaintTarget }) {
  const scene = useScene((s) => s.scene);
  const sel = useSelected();
  const { t } = useT();
  if (!scene || sel?.nodes.length !== 1) return null;
  const single = sel.nodes[0]!;
  const attached = paintStyleIdOf(single, target);
  if (attached || single.bindings?.[slotOf(target)] || !(target === "fill" ? single.fills.some((f) => !isNoFill(f)) : single.strokes.length > 0)) return null;
  return (
    <IconButton icon="grid" size={24} label="New style from this" onPress={() => {
      const made = createPaintStyleOps(single, target, t(target === "fill" ? "Fill {n}" : "Stroke {n}", { n: Object.keys(scene.paintStyles).length + 1 }));
      if (made) { justMade = made.id; run(made.ops); }
    }} />
  );
}

/**
 * The shared colours of the Fill or Stroke section: one menu with the styles and the colour variables (a layer follows
 * one or the other), Detach / Delete, and the style's paints when attached. The variables had a menu of their own at the
 * foot of the panel, far from the colour they give.
 */
export function PaintStyleControls({ target }: { target: PaintTarget }) {
  const scene = useScene((s) => s.scene);
  const sel = useSelected();
  const { t } = useT();
  if (!scene || !sel) return null;
  const styles = Object.values(scene.paintStyles).sort((a, b) => a.name.localeCompare(b.name));
  const slot = slotOf(target);
  const variables = variablesOfType(scene, "color");
  const withVariables = variables.length > 0;
  const label = withVariables
    ? t(target === "fill" ? "Fill style or variable" : "Stroke style or variable")
    : t(target === "fill" ? "Fill style" : "Stroke style");
  // The variable is what is drawn when a layer has both.
  const current = same(sel.nodes.map((n) => {
    const v = n.bindings?.[slot];
    return v && scene.variables[v] ? VARIABLE + v : paintStyleIdOf(n, target) ?? "";
  }));
  const choose = (id: string) => {
    if (!id.startsWith(VARIABLE)) return run([...bindingOps(scene, sel.ids, slot, null), ...applyPaintStyleOps(scene, sel.ids, target, id)]);
    const inked = sel.nodes.filter((n) => paintStyleIdOf(n, target) || (target === "fill" ? n.fills : n.strokes).length > 0).map((n) => n.id);
    run([...applyPaintStyleOps(scene, sel.ids, target, ""), ...bindingOps(scene, inked, slot, id.slice(VARIABLE.length))]);
  };
  const attachedId = current !== MIXED && current !== "" && !current.startsWith(VARIABLE) ? current : null;
  const attached = attachedId ? scene.paintStyles[attachedId] : undefined;
  if (styles.length === 0 && !withVariables) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <select
        aria-label={label} className={cls.select} value={current}
        onChange={(e) => choose(e.target.value)}
      >
        {current === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
        <option value="">{t(withVariables ? "No style or variable" : "No style")}</option>
        {withVariables && styles.length > 0
          ? <optgroup label={t("Styles")}>{styles.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>
          : styles.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        {[...new Set(variables.map((v) => v.collectionId))].map((c) => (
          <optgroup key={c} label={scene.collections[c]?.name ?? "?"}>
            {variables.filter((v) => v.collectionId === c).map((v) => <option key={v.id} value={VARIABLE + v.id}>{v.name}</option>)}
          </optgroup>
        ))}
      </select>
      {attached && (
        <SharedStyle key={attached.id} id={attached.id} name={attached.name} onRename={(v) => run(renamePaintStyleOps(scene, attached.id, v))}>
          {attached.paints.map((p, i) => (p.gradient || p.image || p.mesh ? (
            <div key={i} role="group" aria-label={t("Paint {n}", { n: i + 1 })}>
              <GradientControls
                fill={p} inStyle lookup={paintStyleLookup(sel.nodes[0], attached.id, i)}
                run={(build) => run(editPaintStyleOps(useScene.getState().scene!, attached.id, i, build))}
              />
            </div>
          ) : (
            <ColorField key={i} literal label={attached.paints.length > 1 ? t("Paint {n}", { n: i + 1 }) : t("Color")} value={p}
              onCommit={(rgb) => run(recolorPaintStyleOps(useScene.getState().scene!, attached.id, i, rgb))} />
          )))}
        </SharedStyle>
      )}
      {attachedId && (
        <div className="flex flex-wrap gap-1.5">
          <Button onPress={() => run(applyPaintStyleOps(scene, sel.ids, target, ""))}>Detach</Button>
          <Button variant="danger" onPress={() => run(deletePaintStyleOps(scene, attachedId))}>Delete style</Button>
        </div>
      )}
    </div>
  );
}

/** Beside the title of the Effects section, as for paints: makes a shared style of the one selected layer's effects. */
export function NewEffectStyle() {
  const scene = useScene((s) => s.scene);
  const sel = useSelected();
  const { t } = useT();
  const single = sel?.nodes.length === 1 ? sel.nodes[0]! : null;
  if (!scene || !single || single.effectStyleId || !single.effects?.length) return null;
  return (
    <IconButton icon="grid" size={24} label="New style from this" onPress={() => {
      const made = createEffectStyleOps(single, t("Effects {n}", { n: Object.keys(scene.effectStyles).length + 1 }));
      if (made) { justMade = made.id; run(made.ops); }
    }} />
  );
}

/** The style row of the Effects section: picker, Detach / Delete. Renders nothing while the document has no such style. */
export function EffectStyleControls() {
  const scene = useScene((s) => s.scene);
  const sel = useSelected();
  const { t } = useT();
  if (!scene || !sel) return null;
  const styles = Object.values(scene.effectStyles).sort((a, b) => a.name.localeCompare(b.name));
  const current = same(sel.nodes.map((n) => n.effectStyleId ?? ""));
  const attachedId = current !== MIXED && current !== "" ? current : null;
  const attached = attachedId ? scene.effectStyles[attachedId] : undefined;
  if (styles.length === 0 && !attachedId && current !== MIXED) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <select
        aria-label={t("Effect style")} className={cls.select} value={current}
        onChange={(e) => run(applyEffectStyleOps(scene, sel.ids, e.target.value))}
      >
        {current === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
        <option value="">{t("No style")}</option>
        {styles.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      {attached && <SharedStyle key={attached.id} id={attached.id} name={attached.name} onRename={(v) => run(renameEffectStyleOps(scene, attached.id, v))} />}
      {attachedId && (
        <div className="flex flex-wrap gap-1.5">
          <Button onPress={() => run(applyEffectStyleOps(scene, sel.ids, ""))}>Detach</Button>
          <Button variant="danger" onPress={() => run(deleteEffectStyleOps(scene, attachedId))}>Delete style</Button>
        </div>
      )}
    </div>
  );
}
