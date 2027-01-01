import { NameField } from "@/shared/components/atoms/NameField";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { useT } from "@/i18n";
import { ListDialog } from "@/shared/components/molecules/ListDialog";
import { useScene } from "@/store/store";
import { makeSetComponentSetOp } from "@/tools/ops";
import { Button, cls, IconButton } from "@/ui/ds";
import {
  NUMBER_ATTRIBUTES, addAxisOps, addOptionOps, addPropertyOps, createSetOps, duplicateVariantOps, layersFor, leaveSetOps, membersOf, removePropertyOps,
  renameAxisOps, renameOptionOps, selectionInMaster, setPropertyDefaultOps, setPropertyOptionsOps, setVariantOps, swapChoices,
} from "@/ui/componentOps";
import type { ComponentPropertyLite } from "@/store/types";

// THE COMPONENT DIALOG (Components panel → edit): turns a component into one variant of a
// SET (axes such as State or Size, one option per axis for each variant; axes and options
// can be renamed without losing the members' and instances' choices) and defines the
// PROPERTIES an instance can set (a boolean that shows/hides nodes of the master, a text
// that sets the content of its text nodes -- free or from an option list --, a number that
// writes opacity / corner radius / font size, a swap that points a nested instance at
// another component). Instances pick variants and set values in the properties panel
// (InstanceControls). Every action is ONE gesture = one undo step, and shows on the page at once: it stands at the side.
// The layers of a new property are chosen here, from a list: the window keeps clicks from the page behind it.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

/** The component whose window is open. It is kept here as the panels it opens from come and go with the selection, and the window does not. */
export const useComponentWindow = create<{ id: string | null; open: (id: string) => void; close: () => void }>((set) => ({
  id: null,
  open: (id) => set({ id }),
  close: () => set({ id: null }),
}));

/** The window, wherever it was opened from. Once, in the editor. */
export function ComponentWindow() {
  const { id, close } = useComponentWindow();
  useEffect(() => close, [close]);
  return <ComponentDialog componentId={id} onClose={close} />;
}

export function ComponentDialog({ componentId, onClose }: { componentId: string | null; onClose: () => void }) {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const comp = componentId && scene ? scene.components[componentId] : undefined;
  if (!scene || !comp || !componentId) return null;
  return <Body scene={scene} componentId={componentId} selection={selection} onClose={onClose} />;
}

function Body({ scene, componentId, selection, onClose }: {
  scene: NonNullable<ReturnType<typeof useScene.getState>["scene"]>; componentId: string; selection: readonly string[]; onClose: () => void;
}) {
  const { t, tx } = useT();
  const comp = scene.components[componentId];
  const set = comp.setId ? scene.componentSets[comp.setId] : undefined;
  const [newAxis, setNewAxis] = useState("");
  const [newAxisOption, setNewAxisOption] = useState("");
  const [newOption, setNewOption] = useState<Record<string, string>>({});
  const [propName, setPropName] = useState("");
  const [propType, setPropType] = useState<ComponentPropertyLite["type"]>("boolean");
  const [propAttribute, setPropAttribute] = useState<string>("opacity");
  const [note, setNote] = useState<string | null>(null);
  const layers = layersFor(scene, componentId, propType, propAttribute);
  // What is selected on the page is chosen already, until a choice is made here.
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const picked = chosen ?? selectionInMaster(scene, componentId, selection).map((n) => n.id);
  const targets = layers.filter((n) => picked.includes(n.id));

  /** The one thing missing for a new property: its name, or a layer it can control. */
  const whyNoProperty = (): string => {
    const name = propName.trim();
    if (name === "") return t("Give the property a name.");
    if ((comp.properties ?? []).some((p) => p.name === name)) return t("Another property already has that name.");
    return t("Choose the layers it changes.");
  };

  return (
    <ListDialog side title={comp.name || t("Unnamed component")} width={480} isOpen onOpenChange={(o) => { if (!o) onClose(); }}
      footer={note && <p role="status" className="min-w-0 flex-1 text-warn">{note}</p>}>
      <section aria-label={t("Variants")} className="flex flex-col gap-2">
        <h3 className={cls.sectionTitle}>{t("Variants")}</h3>
        {!set ? (
          <div className="flex items-center gap-2">
            <span className="text-fg-subtle">{t("Not part of a set.")}</span>
            <Button icon="plus" onPress={() => { const made = createSetOps(scene, componentId, comp.name || t("Component set")); if (made) run(made.ops); }}>
              {t("Create variant set")}
            </Button>
          </div>
        ) : (
          <>
            <NameField key={set.id} label={t("Set name")} className={`${cls.input} max-w-60`} name={set.name} onRename={(name) => run([makeSetComponentSetOp({ ...set, name })])} />
            {set.axes.map((a) => (
              <div key={a.name} className="flex flex-col gap-1">
              <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[6rem_1fr_auto]">
                <input key={a.name} aria-label={t("Rename {name} axis", { name: a.name })} className={cls.input} defaultValue={a.name}
                  onBlur={(e) => {
                    if (e.target.value.trim() === a.name) { e.target.value = a.name; return; }
                    const ops = renameAxisOps(scene, set.id, a.name, e.target.value);
                    setNote(ops.length === 0 ? t("that axis name is empty or already used") : null);
                    if (ops.length > 0) run(ops); else e.target.value = a.name;
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                <select aria-label={t("{name} of this variant", { name: a.name })} className={cls.select} value={comp.variant?.[a.name] ?? ""}
                  onChange={(e) => {
                    const ops = setVariantOps(scene, componentId, a.name, e.target.value);
                    setNote(ops.length === 0 ? t("another variant already has that combination") : null);
                    run(ops);
                  }}>
                  {a.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                {/* On a phone a new option gets its own line: beside it, the variant's own choice shrank to an arrow. */}
                <span className="col-start-2 flex items-center gap-1 sm:col-start-auto">
                  <input aria-label={t("New {name} option", { name: a.name })} className={`${cls.input} !w-36`} placeholder={t("New option")} value={newOption[a.name] ?? ""}
                    onChange={(e) => setNewOption({ ...newOption, [a.name]: e.target.value })} />
                  <Button aria-label={t("Add {name} option", { name: a.name })} onPress={() => {
                    const ops = addOptionOps(scene, set.id, a.name, newOption[a.name] ?? "");
                    setNote(ops.length === 0 ? t("the option name is empty") : null);
                    if (ops.length > 0) { run(ops); setNewOption({ ...newOption, [a.name]: "" }); }
                  }}>{t("Add")}</Button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1 pl-[6.5rem]">
                {a.options.map((o) => (
                  <input key={o} aria-label={t("Rename {name} option {option}", { name: a.name, option: o })} className={`${cls.input} !w-24`} defaultValue={o}
                    onBlur={(e) => {
                      if (e.target.value.trim() === o) { e.target.value = o; return; }
                      const ops = renameOptionOps(scene, set.id, a.name, o, e.target.value);
                      setNote(ops.length === 0 ? t("that option name is empty or already used") : null);
                      if (ops.length > 0) run(ops); else e.target.value = o;
                    }}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                ))}
              </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label={t("New axis name")} className={`${cls.input} !w-36 sm:!w-44`} placeholder={t("New axis")} value={newAxis} onChange={(e) => setNewAxis(e.target.value)} />
              <input aria-label={t("First option of the new axis")} className={`${cls.input} !w-36 sm:!w-44`} placeholder={t("First option")} value={newAxisOption} onChange={(e) => setNewAxisOption(e.target.value)} />
              <Button onPress={() => {
                const ops = addAxisOps(scene, set.id, newAxis, newAxisOption);
                setNote(ops.length === 0 ? t("give the axis a name and a first option") : null);
                if (ops.length > 0) { run(ops); setNewAxis(""); setNewAxisOption(""); }
              }}>{t("Add axis")}</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button icon="plus" onPress={() => {
                const made = duplicateVariantOps(scene, componentId, t("{name} copy", { name: comp.name || t("Variant") }));
                setNote(made ? null : t("no free combination left: add an option first"));
                if (made) run(made.ops);
              }}>{t("Add variant (duplicate this one)")}</Button>
              <Button variant="ghost" onPress={() => run(leaveSetOps(scene, componentId))}>{t("Remove from set")}</Button>
            </div>
            <ul aria-label={t("Variants of the set")} className="flex flex-col gap-0.5 text-fg-subtle">
              {membersOf(scene, set.id).map(({ id, c }) => (
                <li key={id}>{c.name || t("Unnamed")}: {Object.entries(c.variant ?? {}).map(([k, v]) => `${k}=${v}`).join(", ")}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-label={t("Properties")} className="flex flex-col gap-2">
        <h3 className={cls.sectionTitle}>{t("Properties")}</h3>
        {(comp.properties ?? []).length === 0 && <span className="text-fg-subtle">{t("No properties yet.")}</span>}
        {(comp.properties ?? []).map((p) => (
          <div key={p.name} className="grid grid-cols-[minmax(0,1fr)_5rem_minmax(0,1fr)_auto] sm:grid-cols-[8rem_5rem_1fr_auto] items-center gap-2">
            <span className="truncate">{p.name}</span>
            <span className="text-fg-subtle">{p.type === "number" ? tx(p.attribute ?? "") : tx(p.type)} · {p.targetNodeIds.length}</span>
            {p.type === "boolean" ? (
              <select aria-label={t("{name} default", { name: p.name })} className={cls.select} value={p.defaultValue}
                onChange={(e) => run(setPropertyDefaultOps(scene, componentId, p.name, e.target.value))}>
                <option value="true">{t("Shown")}</option><option value="false">{t("Hidden")}</option>
              </select>
            ) : p.type === "swap" ? (
              <select aria-label={t("{name} default", { name: p.name })} className={cls.select} value={p.defaultValue}
                onChange={(e) => run(setPropertyDefaultOps(scene, componentId, p.name, e.target.value))}>
                <option value="">{t("Keep the nested component")}</option>
                {swapChoices(scene, componentId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            ) : p.type === "text" && p.options?.length ? (
              <select aria-label={t("{name} default", { name: p.name })} className={cls.select} value={p.defaultValue}
                onChange={(e) => run(setPropertyDefaultOps(scene, componentId, p.name, e.target.value))}>
                {p.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input key={p.name + p.defaultValue} aria-label={t("{name} default", { name: p.name })} className={cls.input} defaultValue={p.defaultValue}
                maxLength={p.type === "number" ? 32 : 200}
                onBlur={(e) => {
                  if (e.target.value === p.defaultValue) return;
                  const ops = setPropertyDefaultOps(scene, componentId, p.name, e.target.value);
                  setNote(ops.length === 0 ? t("not a valid value for {name}", { name: p.name }) : null);
                  if (ops.length > 0) run(ops); else e.target.value = p.defaultValue;
                }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            )}
            <IconButton icon="trash" size={24} label={t("Remove {name}", { name: p.name })} onPress={() => run(removePropertyOps(scene, componentId, p.name))} />
            {p.type === "text" && (
              <input key={p.name + (p.options ?? []).join("\n")} aria-label={t("{name} options", { name: p.name })} className={`${cls.input} col-span-full`}
                placeholder={t("Allowed values, comma separated (empty = free text)")} defaultValue={(p.options ?? []).join(", ")}
                onBlur={(e) => run(setPropertyOptionsOps(scene, componentId, p.name, e.target.value.split(",")))}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            )}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label={t("Property name")} className={`${cls.input} !w-52`} placeholder={t("Property name")} value={propName} onChange={(e) => setPropName(e.target.value)} />
          <select aria-label={t("Property type")} className={`${cls.select} !w-auto max-w-56`} value={propType} onChange={(e) => setPropType(e.target.value as ComponentPropertyLite["type"])}>
            <option value="boolean">{t("Show / hide")}</option><option value="text">{t("Text")}</option>
            <option value="number">{t("Number")}</option><option value="swap">{t("Instance swap")}</option>
          </select>
          {propType === "number" && (
            <select aria-label={t("Property attribute")} className={`${cls.select} !w-auto max-w-56`} value={propAttribute} onChange={(e) => setPropAttribute(e.target.value)}>
              {NUMBER_ATTRIBUTES.map((a) => <option key={a.value} value={a.value}>{tx(a.label)}</option>)}
            </select>
          )}
          <Button onPress={() => {
            const ops = addPropertyOps(scene, componentId, propType, propName, targets, propAttribute);
            setNote(ops.length === 0 ? whyNoProperty() : null);
            if (ops.length > 0) { run(ops); setPropName(""); setChosen(null); }
          }}>{t("Add property")}</Button>
        </div>
        {layers.length === 0 ? <span className="text-fg-subtle">{t("No layer of this component can change this way.")}</span> : (
          <div role="group" aria-label={t("Layers it changes")} className="flex flex-col gap-0.5">
            <span className={cls.label}>{t("Layers it changes")}</span>
            {layers.map((n) => (
              <label key={n.id} className="flex items-center gap-2 py-0.5">
                <input type="checkbox" className="size-3.5 shrink-0 cursor-pointer rounded accent-accent" checked={picked.includes(n.id)} onChange={(e) => setChosen(e.target.checked ? [...picked, n.id] : picked.filter((x) => x !== n.id))} />
                <span className="truncate">{n.name || tx(n.kind)}</span>
              </label>
            ))}
          </div>
        )}
      </section>
    </ListDialog>
  );
}
