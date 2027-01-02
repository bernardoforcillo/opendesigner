import { useMemo, useState } from "react";
import { ColorField, type RgbLite } from "@/shared/components/molecules/ColorField";
import { colorsIn, recolorOps, spansLayers } from "@/store/colorsIn";
import { noteBoxes } from "@/store/stickyNote";
import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import { Button, Section } from "@/ui/ds";

/** As many as fit beside the rest; an illustration can have hundreds. */
const SHOWN = 8;

/**
 * The colours of a whole screen, or of everything selected, each changed in one place: the blue of an app was changed
 * button by button. Not for one layer inside a screen, which has its own Fill right above.
 */
export function SelectionColors() {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const [all, setAll] = useState(false);
  // Notes have their six colours instead (NoteColor): paper, edge and ink one by one said three things for one.
  const wide = !!scene && spansLayers(scene, selection) && !noteBoxes(scene, selection);
  const colors = useMemo(() => (scene && wide ? colorsIn(scene, selection) : []), [scene, selection, wide]);
  if (!scene || colors.length < 2) return null;
  const change = (hex: string, to: RgbLite) => {
    const ops = recolorOps(scene, selection, hex, to);
    if (ops.length === 0) return;
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(ops);
  };
  return (
    <Section title="Selection colors">
      <div className="flex flex-col gap-1.5">
        {colors.slice(0, all ? undefined : SHOWN).map((c) => (
          <ColorField key={c.hex} label={t("Color {hex}", { hex: c.hex })} literal value={c.color} onCommit={(to) => change(c.hex, to)}
            trailing={<span className="shrink-0 pr-2 text-[11px] text-fg-subtle">{tn("{n} layers", c.layers)}</span>} />
        ))}
        {!all && colors.length > SHOWN && <Button onPress={() => setAll(true)}>{t("Show all {n} colors", { n: colors.length })}</Button>}
      </div>
    </Section>
  );
}
