import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import { leaveTyped } from "@/shared/hooks/leaveField";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { vectorStyleOf } from "@/renderer/vectorStyle";
import { SegButtons } from "@/ui/ds/props-controls";
import { normalizeDash, strokeStyleOps } from "@/ui/strokeStyleOps";

const lookup = (id: string) => useScene.getState().scene?.nodes.at(id);

const CAPS = [
  { value: "butt", label: "Butt" }, { value: "round", label: "Round" }, { value: "square", label: "Square|stroke cap" },
] as const;
const JOINS = [
  { value: "miter", label: "Miter" }, { value: "round", label: "Round" }, { value: "bevel", label: "Bevel" },
] as const;

/** Cap, join and dash of the selected node's stroke (one gesture per change). */
export function StrokeStyleControls({ run }: { run: (build: (ids: readonly string[]) => Op[]) => void }) {
  // SegButtons translates its own labels; the dash row is plain markup and is translated here.
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const styles = selection.flatMap((id) => { const n = scene?.nodes.at(id); return n ? [vectorStyleOf(n)] : []; });
  if (styles.length === 0) return null;
  // What the selected layers have in common: showing the first one's as everybody's, and writing it on the way out of
  // the dash field, gave all of them its dashes for a press of Tab.
  const common = <T,>(of: (s: (typeof styles)[number]) => T): T | undefined => (styles.every((s) => of(s) === of(styles[0]!)) ? of(styles[0]!) : undefined);
  const dash = common((s) => s.dash.join(", "));
  return (
    <div className="flex flex-col gap-1.5">
      <SegButtons label="Stroke cap" value={common((s) => s.cap)} options={CAPS} onPick={(cap) => run((ids) => strokeStyleOps(ids, lookup, { cap }))} />
      <SegButtons label="Stroke join" value={common((s) => s.join)} options={JOINS} onPick={(join) => run((ids) => strokeStyleOps(ids, lookup, { join }))} />
      <label className="flex items-center gap-2 text-[11px] text-fg-subtle">
        <span className="w-16 shrink-0">{t("Dash")}</span>
        <input
          aria-label={t("Dash")}
          // Uncontrolled and keyed by the stored value: typing is free, Enter or blur commits.
          key={`${selection.join(" ")} ${dash}`}
          defaultValue={dash ?? ""}
          placeholder={dash === undefined ? t("Mixed") : t("e.g. 4, 2")}
          className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-[12px] text-fg outline-none focus-visible:shadow-[var(--ring)]"
          onBlur={(e) => {
            const field = e.currentTarget, typed = field.value;
            if (typed === field.defaultValue) return;
            // What is not a dash leaves the one there was: it removed it, and stayed written in the field.
            if (typed.trim() !== "" && normalizeDash(typed) === undefined) { field.value = field.defaultValue; return; }
            run((ids) => strokeStyleOps(ids, lookup, { dash: typed }));
          }}
          onKeyDown={leaveTyped}
        />
      </label>
    </div>
  );
}
