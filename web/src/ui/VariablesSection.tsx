import { withTextBoxes } from "@/ui/textBox";
import { useVariablesDialog } from "@/store/dialogs";
import { useScene } from "@/store/store";
import { useT, type MessageKey } from "@/i18n";
import type { NodeLite, SceneState, VariableTypeLite } from "@/store/types";
import { Button, cls, Section } from "@/ui/ds";
import { MIXED, bindingOps, boundVariable, modeOps, pinnedMode, variablesOfType } from "@/ui/variableOps";

// THE VARIABLES SECTION of the properties panel: binds a property of the
// selection to a variable (design token) and pins a collection to a mode.
//
// A bound property takes its value from the variable for the node's active mode;
// the literal stored on the node stays as the fallback (detaching gives it back).
// Every choice is ONE gesture = one op per node = one undo step, like the other
// sections. The pure half (what op each choice builds) is variableOps.ts.

// `label` is a catalog key, translated at render.
interface Row { key: string; label: MessageKey; type: VariableTypeLite; applies: (n: NodeLite) => boolean }

// The colours are bound in the Fill and Stroke sections, in the menu of the styles (StyleControls).
const ROWS: Row[] = [
  { key: "strokes.0.weight", label: "Stroke width", type: "number", applies: (n) => n.strokes.length > 0 },
  { key: "opacity", label: "Opacity", type: "number", applies: () => true },
  { key: "rotation", label: "Rotation", type: "number", applies: () => true },
  { key: "corner_radius", label: "Radius", type: "number", applies: (n) => n.kind === "rect" },
  { key: "font_size", label: "Font size", type: "number", applies: (n) => n.kind === "text" },
  { key: "text", label: "Text", type: "string", applies: (n) => n.kind === "text" },
  { key: "visible", label: "Visible", type: "boolean", applies: () => true },
  // The auto layout lengths: the layout engine reads them in the frame's active mode.
  { key: "spacing", label: "Gap", type: "number", applies: (n) => n.autoLayout !== undefined },
  { key: "cross_spacing", label: "Line gap", type: "number", applies: (n) => n.autoLayout?.wrap === true },
  { key: "padding_left", label: "Padding left", type: "number", applies: (n) => n.autoLayout !== undefined },
  { key: "padding_top", label: "Padding top", type: "number", applies: (n) => n.autoLayout !== undefined },
  { key: "padding_right", label: "Padding right", type: "number", applies: (n) => n.autoLayout !== undefined },
  { key: "padding_bottom", label: "Padding bottom", type: "number", applies: (n) => n.autoLayout !== undefined },
];

function commit(ops: ReturnType<typeof bindingOps>) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  const all = store.scene ? withTextBoxes(store.scene, ops) : ops;
  store.beginGesture();
  store.endGesture(all);
}

// `label` arrives already in the reader's language (a translated property name) or is a collection's own name,
// which is document content and is never looked up in the catalog.
function Pick({ label, value, onChange, children }: {
  label: string; value: string; onChange: (v: string) => void; children: React.ReactNode;
}) {
  return (
    <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className={cls.label}>{label}</span>
      <select aria-label={label} className={cls.select} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

export function VariablesSection() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const { t } = useT();
  if (!scene || selection.length === 0) return null;
  const ids = selection;
  const nodes = ids.map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => !!n);
  const collections = Object.values(scene.collections ?? {}).sort((a, b) => a.name.localeCompare(b.name));
  const hasVariables = Object.keys(scene.variables ?? {}).length > 0;
  const boundCount = nodes.reduce((n, node) => n + ROWS.filter((r) => node.bindings?.[r.key]).length, 0);

  // A property nothing can be bound to was a menu with one choice, "None": it shows once there is a variable of its type.
  const rows = ROWS.filter((r) => nodes.some(r.applies) && (nodes.some((n) => n.bindings?.[r.key]) || variablesOfType(scene, r.type).length > 0));

  return (
    <Section title="Variables" count={boundCount || undefined} defaultOpen={boundCount > 0}>
      {!hasVariables ? (
        <p className="text-[12px] text-fg-subtle">{t("No variables yet")}</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {/* With colours only there was a bare button: nothing said where they are used. */}
          {rows.length === 0 && <p className="text-[12px] text-fg-subtle">{t("Color variables are chosen in Fill and Stroke.")}</p>}
          {rows.map((r) => (
            <BindRow key={r.key} row={r} scene={scene} ids={ids} />
          ))}
          {collections.filter((c) => c.modes.length > 1).map((c) => {
            const pinned = pinnedMode(scene, ids, c.id);
            return (
              <Pick
                key={c.id}
                label={c.name}
                value={pinned === MIXED ? "__mixed" : (pinned ?? "")}
                onChange={(v) => commit(modeOps(scene, ids, c.id, v === "" ? null : v))}
              >
                {pinned === MIXED && <option value="__mixed" disabled>{t("Mixed")}</option>}
                <option value="">{t("Inherit ({name} by default)", { name: c.modes[0].name })}</option>
                {c.modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Pick>
            );
          })}
        </div>
      )}
      <div className="mt-1.5">
        <Button onPress={() => useVariablesDialog.getState().setOpen(true)}>{t("Variables…")}</Button>
      </div>
    </Section>
  );
}

function BindRow({ row, scene, ids }: { row: Row; scene: SceneState; ids: readonly string[] }) {
  const { t } = useT();
  const bound = boundVariable(scene, ids, row.key);
  const options = variablesOfType(scene, row.type);
  // A binding whose variable is gone is cleaned by the server (cascade); this
  // only guards the frame between the op and the echo.
  const value = bound === MIXED ? "__mixed" : (bound !== null && scene.variables[bound] ? bound : "");
  return (
    <Pick label={t(row.label)} value={value} onChange={(v) => commit(bindingOps(scene, ids, row.key, v === "" ? null : v))}>
      {bound === MIXED && <option value="__mixed" disabled>{t("Mixed")}</option>}
      <option value="">{t("None")}</option>
      {/* Under its collection's name, not after it: in a menu this narrow the collection hid the variable. */}
      {[...new Set(options.map((v) => v.collectionId))].map((c) => (
        <optgroup key={c} label={scene.collections[c]?.name ?? "?"}>
          {options.filter((v) => v.collectionId === c).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </optgroup>
      ))}
    </Pick>
  );
}
