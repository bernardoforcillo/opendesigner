import { useMemo } from "react";
import { layersIn, spansLayers } from "@/store/colorsIn";
import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import { cls, Section } from "@/ui/ds";
import { withTextBoxes } from "@/ui/textBox";
import { familyChoices, fontsIn, styleOps } from "@/ui/typographyOps";

/**
 * The fonts of a whole screen, or of everything selected, each changed in one place: a font uploaded for an app was
 * given to its texts one by one. When only texts are selected, their Text section has the font.
 */
export function SelectionFonts() {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const wide = !!scene && spansLayers(scene, selection) && !selection.every((id) => scene.nodes.at(id)?.kind === "text");
  const fonts = useMemo(() => (scene && wide ? fontsIn(scene, layersIn(scene, selection)) : []), [scene, selection, wide]);
  if (!scene || fonts.length === 0) return null;
  const choices = familyChoices(scene);
  const change = (ids: readonly string[], fontFamily: string) => {
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(withTextBoxes(scene, styleOps(scene, ids, { fontFamily })));
  };
  return (
    <Section title="Selection fonts">
      <div className="flex flex-col gap-1.5">
        {fonts.map(({ family, ids }) => {
          const name = choices.find((c) => c.value === family)?.label ?? family;
          return (
            <div key={family} className="flex items-center gap-2">
              <select aria-label={t("Font {name}", { name })} className={`${cls.select} min-w-0 flex-1`} value={family} onChange={(e) => change(ids, e.target.value)}>
                {!choices.some((c) => c.value === family) && <option value={family}>{family}</option>}
                {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
              <span className="shrink-0 pr-2 text-[11px] text-fg-subtle">{tn("{n} layers", ids.length)}</span>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
