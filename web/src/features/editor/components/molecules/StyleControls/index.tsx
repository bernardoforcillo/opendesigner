import type { ReactNode } from "react";
import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import type { NodeLite } from "@/store/types";
import { Button, cls, IconButton } from "@/ui/ds";
import { ColorField } from "@/ui/fields/ColorField";
import { GradientControls } from "@/ui/GradientControls";
import { isNoFill } from "@/ui/gradientOps";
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

/** What the picked style is, to be changed in place: until here a shared colour could be made and deleted, never edited. */
function SharedStyle({ name, onRename, children }: { name: string; onRename: (name: string) => void; children?: ReactNode }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-line p-2">
      <input
        aria-label={t("Style name")} className={cls.input} defaultValue={name} key={name} maxLength={80} spellCheck={false}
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

/** Beside the title of the Fill or Stroke section: makes a shared style of what the one selected layer has. */
export function NewPaintStyle({ target }: { target: PaintTarget }) {
  const scene = useScene((s) => s.scene);
  const sel = useSelected();
  const { t } = useT();
  if (!scene || sel?.nodes.length !== 1) return null;
  const single = sel.nodes[0]!;
  const attached = paintStyleIdOf(single, target);
  if (attached || !(target === "fill" ? single.fills.some((f) => !isNoFill(f)) : single.strokes.length > 0)) return null;
  return (
    <IconButton icon="grid" size={24} label="New style from this" onPress={() => {
      const made = createPaintStyleOps(single, target, t(target === "fill" ? "Fill {n}" : "Stroke {n}", { n: Object.keys(scene.paintStyles).length + 1 }));
      if (made) run(made.ops);
    }} />
  );
}

/** The style row of the Fill or Stroke section: the picker, Detach / Delete, and the style's paints when attached. */
export function PaintStyleControls({ target }: { target: PaintTarget }) {
  const scene = useScene((s) => s.scene);
  const sel = useSelected();
  const { t } = useT();
  if (!scene || !sel) return null;
  const styles = Object.values(scene.paintStyles).sort((a, b) => a.name.localeCompare(b.name));
  const label = target === "fill" ? t("Fill style") : t("Stroke style");
  const current = same(sel.nodes.map((n) => paintStyleIdOf(n, target) ?? ""));
  const attachedId = current !== MIXED && current !== "" ? current : null;
  const attached = attachedId ? scene.paintStyles[attachedId] : undefined;
  if (styles.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <select
        aria-label={label} className={cls.select} value={current}
        onChange={(e) => run(applyPaintStyleOps(scene, sel.ids, target, e.target.value))}
      >
        {current === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
        <option value="">{t("No style")}</option>
        {styles.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      {attached && (
        <SharedStyle key={attached.id} name={attached.name} onRename={(v) => run(renamePaintStyleOps(scene, attached.id, v))}>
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
      if (made) run(made.ops);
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
      {attached && <SharedStyle key={attached.id} name={attached.name} onRename={(v) => run(renameEffectStyleOps(scene, attached.id, v))} />}
      {attachedId && (
        <div className="flex flex-wrap gap-1.5">
          <Button onPress={() => run(applyEffectStyleOps(scene, sel.ids, ""))}>Detach</Button>
          <Button variant="danger" onPress={() => run(deleteEffectStyleOps(scene, attachedId))}>Delete style</Button>
        </div>
      )}
    </div>
  );
}
