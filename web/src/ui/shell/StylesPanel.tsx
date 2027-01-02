import { useMemo } from "react";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import { Button } from "@/ui/ds";
import { useT } from "@/i18n";
import { useStylesDialog } from "@/store/dialogs";
import { flattenStyle } from "@/store/richText";
import { characterStyleOf, formatOps, paragraphStyleOf } from "@/ui/typographyOps";
import { withTextBoxes } from "@/ui/textBox";
import type { TextStyleDefLite } from "@/store/types";

// THE STYLES PANEL (Publishing dock): the document's paragraph styles and character styles in one place.
// A paragraph style sets the look of whole paragraphs; a character style overrides a few fields over a
// range of characters (docs/rich-text.md). Choosing one applies it to the selected text frames (every
// paragraph, or the whole text); the one in use is marked, "None" clears it. Creating and editing styles
// is the Styles dialog, one click away; with no text selected there is nothing to apply, and a style opens there. Inside a text being edited the pickers of the text editor apply
// a style to the selection instead.
export function applyStyle(ids: readonly string[], f: { paragraph?: string; character?: string }): void {
  const store = useScene.getState();
  if (!store.scene) return;
  const ops = withTextBoxes(store.scene, formatOps(store.scene, ids, f));
  if (ops.length === 0) return;
  store.beginGesture();
  store.endGesture(ops);
}

function Row({ def, size, active, disabled, onPress }: { def: TextStyleDefLite | null; size?: number; active: boolean; disabled: boolean; onPress: () => void }) {
  const { t } = useT();
  return (
    <li>
      <button
        type="button"
        aria-pressed={active}
        disabled={disabled}
        onClick={onPress}
        className={
          "flex h-8 w-full items-center gap-2 px-3 text-left text-[13px] outline-none focus-visible:shadow-[var(--ring)] disabled:opacity-50 " +
          (active ? "bg-accent-soft font-medium text-accent" : "text-fg hover:bg-surface-3")
        }
      >
        <span className="min-w-0 flex-1 truncate">{def ? def.name : t("None")}</span>
        {!!size && <span className="shrink-0 text-[11px] text-fg-subtle">{size} pt</span>}
      </button>
    </li>
  );
}

export function StylesPanel() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const { t, tn } = useT();

  const { paragraph, character } = useMemo(() => {
    const all = Object.values(scene?.textStyles ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    return { paragraph: all.filter((d) => d.kind !== "character"), character: all.filter((d) => d.kind === "character") };
  }, [scene?.textStyles]);
  const textIds = useMemo(
    () => (scene ? selection.filter((id) => scene.nodes.at(id)?.kind === "text") : []),
    [scene, selection],
  );
  // Someone who cannot edit reads the list: applying and editing are not offered.
  const writable = canWrite(useAccess((st) => st.role));
  const noText = textIds.length === 0 || !writable;
  const curP = scene && !noText ? paragraphStyleOf(scene, textIds) : undefined;
  const curC = scene && !noText ? characterStyleOf(scene, textIds) : undefined;
  const edit = (id: string) => useStylesDialog.getState().edit(id);
  // A style based on another has the size of that one.
  const sizeOf = (d: TextStyleDefLite) => flattenStyle(scene?.textStyles ?? {}, d.id)?.style.fontSize;

  return (
    <div role="region" aria-label={t("Styles")} className="relative flex h-full flex-col overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        {writable && <p className="min-w-0 flex-1 text-[12px] text-fg-subtle">{noText ? t("Select a text frame to apply a style, or click a style to change it.") : tn("{n} text frames selected", textIds.length)}</p>}
        {writable && <Button onPress={() => useStylesDialog.getState().setOpen(true)}>{t("Edit styles…")}</Button>}
        {!writable && <p className="min-w-0 flex-1 text-[12px] text-fg-subtle">{t("The styles this document uses.")}</p>}
      </div>
      <section aria-label={t("Paragraph styles")} className="border-b border-line py-1">
        <h2 className="px-3 pb-1 pt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{t("Paragraph styles")}</h2>
        <ul>
          <Row def={null} active={curP === ""} disabled={noText} onPress={() => applyStyle(textIds, { paragraph: "" })} />
          {paragraph.map((d) => <Row key={d.id} def={d} size={sizeOf(d)} active={curP === d.id} disabled={!writable} onPress={() => (noText ? edit(d.id) : applyStyle(textIds, { paragraph: d.id }))} />)}
        </ul>
        {paragraph.length === 0 && <p className="px-3 py-1 text-[12px] text-fg-subtle">{t("No paragraph styles yet.")}</p>}
      </section>
      <section aria-label={t("Character styles")} className="py-1">
        <h2 className="px-3 pb-1 pt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{t("Character styles")}</h2>
        <ul>
          <Row def={null} active={curC === ""} disabled={noText} onPress={() => applyStyle(textIds, { character: "" })} />
          {character.map((d) => <Row key={d.id} def={d} size={sizeOf(d)} active={curC === d.id} disabled={!writable} onPress={() => (noText ? edit(d.id) : applyStyle(textIds, { character: d.id }))} />)}
        </ul>
        {character.length === 0 && <p className="px-3 py-1 text-[12px] text-fg-subtle">{t("No character styles yet.")}</p>}
      </section>
    </div>
  );
}
