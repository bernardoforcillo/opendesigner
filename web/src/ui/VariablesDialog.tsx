import { NameField } from "@/shared/components/atoms/NameField";
import { useJustMade } from "@/shared/hooks/justMade";
import { withTextBoxes } from "@/ui/textBox";
import { shownError } from "@/i18n/errors";
import { useRef, useState } from "react";
import { useT } from "@/i18n";
import { ListDialog } from "@/shared/components/molecules/ListDialog";
import { useScene } from "@/store/store";
import type { CollectionLite, FillLite, VariableLite, VariableTypeLite } from "@/store/types";
import { makeDeleteCollectionOp, makeDeleteVariableOp, makeSetCollectionOp, makeSetVariableOp } from "@/tools/ops";
import { downloadBlob } from "@/export/exportScene";
import { colorToHex, fromDtcg, toCssVariables, toDtcg } from "@/tokens/tokens";
import { Button, cls, EmptyState, IconButton } from "@/ui/ds";
import { ColorField } from "@/ui/fields/ColorField";
import { NumberField } from "@/ui/fields/NumberField";
import { aliasCandidates, newCollection, newVariable, newVariableName, removeModeOps, setVariableOps, withAlias, withMode, withoutAlias, withValue } from "@/ui/variableOps";
import { variableValueIn } from "@/store/variables";

// THE VARIABLES DIALOG (document menu → Variables): create and edit collections,
// their modes and the variables with one value per mode. Binding a property to a
// variable happens in the properties panel (VariablesSection).
//
// Each confirmed edit is ONE gesture = one undo step. The what-op-does-an-edit-
// build logic is variableOps.ts; here there is only layout and wiring.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  const all = store.scene ? withTextBoxes(store.scene, ops) : ops;
  store.beginGesture();
  store.endGesture(all);
}

export function VariablesDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const [picked, setPicked] = useState<string | null>(null);
  const [made, setMade] = useJustMade();
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Nothing is read while the dialog is closed: the document menu mounts it
  // permanently, and it must cost (and risk) nothing until it is opened.
  const collections = isOpen && scene ? Object.values(scene.collections ?? {}).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const col = collections.find((c) => c.id === picked) ?? collections[0];
  const vars = scene && col ? Object.values(scene.variables ?? {}).filter((v) => v.collectionId === col.id).sort((a, b) => a.name.localeCompare(b.name)) : [];

  const addCollection = () => {
    if (!scene) return;
    const c = newCollection(scene);
    run([makeSetCollectionOp(c)]);
    setPicked(c.id);
  };
  // What one came for is a variable: the collection it goes in is made with it, in the same step, and can be named later.
  const addFirst = () => {
    if (!scene) return;
    const c = newCollection(scene);
    const v = newVariable(c, "color", newVariableName("color", []));
    run([makeSetCollectionOp(c), ...setVariableOps(v)]);
    setPicked(c.id);
    setMade(v.id);
  };

  // Tokens in and out (tokens/tokens.ts): a DTCG JSON file and CSS custom properties.
  const exportAs = (kind: "json" | "css") => {
    if (!scene) return;
    const text = kind === "json" ? toDtcg(scene) : toCssVariables(scene);
    const base = scene.name.trim() || "tokens";
    downloadBlob(new Blob([text], { type: kind === "json" ? "application/json" : "text/css" }), `${base}.tokens.${kind}`);
  };
  const tr = t;
  const importFile = async (file: File | undefined) => {
    const cur = useScene.getState().scene;
    if (!file || !cur) return;
    try {
      const t = fromDtcg(await file.text(), cur);
      if (t.collections.length === 0) { setNotice(t.skipped.length ? tr("nothing to import ({n} unreadable)", { n: t.skipped.length }) : tr("no tokens found in that file")); return; }
      run([...t.collections.map(makeSetCollectionOp), ...t.variables.map(makeSetVariableOp)]);
      setPicked(t.collections[0].id);
      const done = tr("imported {variables} in {collections}", { variables: tn("{n} variables", t.variables.length), collections: tn("{n} collections", t.collections.length) });
      setNotice(t.skipped.length ? tr("{text}; skipped {n}", { text: done, n: t.skipped.length }) : done);
    } catch (e) {
      setNotice(e instanceof Error && !(e instanceof SyntaxError) ? tr("could not import: {message}", { message: shownError(e) }) : tr("could not import that file"));
    }
  };

  return (
    <ListDialog side title={t("Variables")} width={720} isOpen={isOpen} onOpenChange={onOpenChange}
      aside={
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {collections.length > 0 && (
                <select aria-label={t("Collection")} className={`${cls.select} !w-44`} value={col?.id ?? ""} onChange={(e) => setPicked(e.target.value)}>
                  {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
              {/* With none yet the button is in the empty state below: twice was one too many. */}
              {col && <Button icon="plus" onPress={addCollection}>{t("New collection")}</Button>}
            </div>}
      footer={<>
        {notice && <p role="status" className="w-full text-fg-subtle">{notice}</p>}
        <input ref={fileInput} type="file" accept=".json,application/json" aria-label={t("Tokens file")} className="hidden"
          onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} />
        <Button onPress={() => fileInput.current?.click()}>{t("Import tokens…")}</Button>
        {collections.length > 0 && <Button onPress={() => exportAs("json")}>{t("Export JSON")}</Button>}
        {collections.length > 0 && <Button onPress={() => exportAs("css")}>{t("Export CSS")}</Button>}
      </>}>
      {!col ? (
        <EmptyState
          icon="plus"
          title={t("No variables yet")}
          hint={t("Give a color or a size a name and use it everywhere: change it once, and every layer follows.")}
          action={<Button variant="primary" onPress={addFirst}>{t("New color variable")}</Button>}
        />
      ) : (
        <CollectionEditor col={col} vars={vars} made={made} onMade={setMade} onDeleted={() => setPicked(null)} />
      )}

    </ListDialog>
  );
}

function CollectionEditor({ col, vars, made, onMade, onDeleted }: {
  col: CollectionLite; vars: VariableLite[]; made: string | null; onMade: (id: string) => void; onDeleted: () => void;
}) {
  const { t } = useT();
  const rename = (name: string) => run([makeSetCollectionOp({ ...col, name })]);
  const renameMode = (id: string, name: string) => run([makeSetCollectionOp({ ...col, modes: col.modes.map((m) => (m.id === id ? { ...m, name } : m)) })]);
  const addVariable = (type: VariableTypeLite) => {
    const v = newVariable(col, type, newVariableName(type, vars));
    run(setVariableOps(v));
    onMade(v.id);
  };
  // Following another variable is a choice only once there is another of the same kind.
  const aliases = useScene((s) => s.scene !== null && vars.some((v) => v.aliasOf !== undefined || aliasCandidates(s.scene!, v).length > 0));
  const cols = `minmax(9rem,1.2fr) repeat(${col.modes.length}, minmax(7rem,1fr)) ${aliases ? "minmax(7rem,1fr) " : ""}1.75rem`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <NameField key={col.id} label={t("Collection name")} className={`${cls.input} min-w-36 max-w-60 flex-1`} name={col.name} onRename={rename} />
        <Button icon="plus" onPress={() => run([makeSetCollectionOp(withMode(col))])}>{t("Add mode")}</Button>
        <Button variant="danger" className="ml-auto" onPress={() => { run([makeDeleteCollectionOp(col.id)]); onDeleted(); }}>
          {t("Delete collection")}
        </Button>
      </div>

      {/* The table scrolls by itself: with many modes, or on a phone, it carried the whole window with it. */}
      <div className="-m-1 overflow-x-auto p-1">
      <div role="table" aria-label={t("Variables")} className="grid gap-x-2 gap-y-1" style={{ gridTemplateColumns: cols }}>
        <div role="row" className="contents">
          <span role="columnheader" className={cls.label}>{t("Name")}</span>
          {/* One mode is no mode yet: its column is the value, and a name to give it only asked what a mode was. */}
          {col.modes.length === 1 ? <span role="columnheader" className={cls.label}>{t("Value")}</span> : col.modes.map((m) => (
            <span role="columnheader" key={m.id} className="flex items-center gap-1">
              <NameField key={m.id} label={t("Mode name {name}", { name: m.name })} className={`${cls.input} h-6 text-[12px] font-medium`} name={m.name}
                onRename={(name) => renameMode(m.id, name)} />
              <IconButton icon="trash" size={24} label={t("Remove mode {name}", { name: m.name })} onPress={() => run(removeModeOps(col, m.id))} />
            </span>
          ))}
          {aliases && <span role="columnheader" className={cls.label}>{t("Alias of")}</span>}
          <span />
        </div>
        {vars.map((v) => <VariableRow key={v.id} v={v} col={col} aliases={aliases} isNew={v.id === made} />)}
      </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button icon="plus" onPress={() => addVariable("color")}>{t("Color")}</Button>
        <Button icon="plus" onPress={() => addVariable("number")}>{t("Number")}</Button>
        <Button icon="plus" onPress={() => addVariable("string")}>{t("Text")}</Button>
        <Button icon="plus" onPress={() => addVariable("boolean")}>{t("Yes or no")}</Button>
      </div>
    </div>
  );
}

function VariableRow({ v, col, aliases, isNew }: { v: VariableLite; col: CollectionLite; aliases: boolean; isNew: boolean }) {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const rename = (name: string) => run(setVariableOps({ ...v, name }));
  const targets = scene ? aliasCandidates(scene, v) : [];
  const setAlias = (id: string) => {
    if (!scene) return;
    run(setVariableOps(id === "" ? withoutAlias(scene, col, v) : withAlias(v, id)));
  };
  return (
    <div role="row" className="contents">
      <NameField key={v.id} isNew={isNew} label={t("Variable name {name}", { name: v.name })} name={v.name} onRename={rename} />
      {col.modes.map((m) => {
        // A mode with no value of its own shows the default mode's, which is what it resolves to.
        // An alias has none: it shows the target's value for this mode, read-only.
        const val = scene && v.aliasOf !== undefined ? variableValueIn(scene, v, m.id) : (v.values[m.id] ?? v.values[col.modes[0].id]);
        return (
          <div role="cell" key={m.id}>
            {v.aliasOf !== undefined ? (
              <Resolved label={`${v.name} ${m.name}`} value={val} />
            ) : v.type === "color" ? (
              <ColorField label={`${v.name} ${m.name}`} value={val as FillLite | undefined ?? null}
                onCommit={(rgb) => run(setVariableOps(withValue(v, m.id, { ...rgb, a: (val as FillLite | undefined)?.a ?? 1 })))} />
            ) : v.type === "boolean" ? (
              <label className="flex h-7 items-center gap-2">
                <input type="checkbox" aria-label={`${v.name} ${m.name}`} checked={val === true}
                  onChange={(e) => run(setVariableOps(withValue(v, m.id, e.target.checked)))} />
                <span aria-hidden>{val === true ? t("Yes") : t("No")}</span>
              </label>
            ) : v.type === "string" ? (
              <input key={m.id + String(val)} aria-label={`${v.name} ${m.name}`} className={cls.input} defaultValue={typeof val === "string" ? val : ""}
                onBlur={(e) => { if (e.target.value !== val) run(setVariableOps(withValue(v, m.id, e.target.value))); }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            ) : (
              <NumberField label={`${v.name} ${m.name}`} glyph="#" value={typeof val === "number" ? val : NaN}
                onCommit={(n) => run(setVariableOps(withValue(v, m.id, n)))} />
            )}
          </div>
        );
      })}
      {aliases && <select aria-label={t("Alias of {name}", { name: v.name })} className={cls.select} value={v.aliasOf ?? ""} onChange={(e) => setAlias(e.target.value)}>
        <option value="">{t("None")}</option>
        {targets.map((tg) => (
          <option key={tg.id} value={tg.id}>{scene?.collections[tg.collectionId]?.name ?? "?"} / {tg.name}</option>
        ))}
      </select>}
      <IconButton icon="trash" size={24} label={t("Delete variable {name}", { name: v.name })} onPress={() => run([makeDeleteVariableOp(v.id)])} />
    </div>
  );
}

/** The value an alias resolves to in one mode: shown, not editable (edit the target). */
function Resolved({ label, value }: { label: string; value: FillLite | number | string | boolean | undefined }) {
  const { t } = useT();
  if (value === undefined) return <span aria-label={label} className="text-fg-subtle">–</span>;
  if (typeof value === "object") {
    const c = `rgba(${Math.round(value.r * 255)}, ${Math.round(value.g * 255)}, ${Math.round(value.b * 255)}, ${value.a})`;
    return <span aria-label={label} className="flex items-center gap-1.5 text-fg-subtle"><span className="size-4 rounded border border-line" style={{ background: c }} />{colorToHex(value)}</span>;
  }
  return <span aria-label={label} className="text-fg-subtle">{value === true ? t("Yes") : value === false ? t("No") : value}</span>;
}
