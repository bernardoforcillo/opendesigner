import { useState } from "react";
import { useT } from "@/i18n";
import { leaveTyped } from "@/shared/hooks/leaveField";
import { useScene } from "@/store/store";
import { addVariantOfSelection, componentRootedAt, nameVariantOps } from "@/tools/addVariant";
import { ComponentDialog } from "@/ui/ComponentDialog";
import { Button, cls, Section } from "@/ui/ds";

/** A selected main component: what this variant is, one more variant, and the way to all the rest. */
export function MainComponentControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const only = useScene((s) => (s.selection.length === 1 ? s.selection[0] : undefined));
  const [editing, setEditing] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const id = scene && only ? componentRootedAt(scene, only) : null;
  if (!scene || !id) return null;
  const comp = scene.components[id]!;
  const set = comp.setId ? scene.componentSets[comp.setId] : undefined;

  const commit = (axis: string, field: HTMLInputElement) => {
    const now = comp.variant?.[axis] ?? "";
    if (field.value.trim() === now) { field.value = now; setTaken(null); return; }
    const ops = nameVariantOps(scene, id, axis, field.value);
    setTaken(ops.length === 0 && field.value.trim() !== "" ? id : null);
    if (ops.length === 0) { field.value = now; return; }
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(ops);
  };

  return (
    <Section title="Component">
      <div className="flex flex-col gap-1.5">
        {set?.axes.map((a) => (
          <label key={a.name} className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
            <span className={`${cls.label} truncate`} title={a.name}>{a.name}</span>
            <input
              key={`${id} ${comp.variant?.[a.name]}`} aria-label={t("{name} of this variant", { name: a.name })} className={cls.input}
              defaultValue={comp.variant?.[a.name] ?? ""}
              onBlur={(e) => commit(a.name, e.currentTarget)}
              onKeyDown={leaveTyped}
            />
          </label>
        ))}
        {taken === id && <p role="status" className="text-[12px] text-fg-muted">{t("another variant already has that combination")}</p>}
        <div className="flex flex-wrap gap-1.5">
          <Button icon="plus" onPress={() => { addVariantOfSelection(); }}>{t("Add variant")}</Button>
          <Button variant="ghost" onPress={() => setEditing(id)}>{t("Variants and properties…")}</Button>
        </div>
      </div>
      <ComponentDialog componentId={editing} onClose={() => setEditing(null)} />
    </Section>
  );
}
