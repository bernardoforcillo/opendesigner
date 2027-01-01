import { useState } from "react";
import { NumberInput } from "@/shared/components/atoms/NumberInput";
import { useScene } from "@/store/store";
import { Section } from "@/ui/ds";
import { useT } from "@/i18n";
import { connectorOf } from "@/vector/connector";
import { canClose } from "@/vector/pathOps";
import { editable, joinNodesOps, offsetOps, pathToolOps, type PathTool } from "@/vector/editOps";

const BTN = "h-7 flex-1 rounded-md px-2 text-[12px] text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]";

function gesture(ops: ReturnType<typeof pathToolOps>): void {
  if (ops.length === 0) return;
  const st = useScene.getState();
  st.beginGesture();
  st.endGesture(ops);
}

/** Runs a whole-path tool on the selected vector as ONE gesture. */
export function runPathTool(tool: PathTool, tolerance = 1): void {
  const st = useScene.getState();
  const n = st.selection.length === 1 ? st.scene?.nodes.at(st.selection[0]) : undefined;
  if (n) gesture(pathToolOps(n, tool, tolerance));
}

/** Grows (positive) or shrinks (negative) the selected vector's closed shapes. */
export function runOffset(distance: number): void {
  const st = useScene.getState();
  const n = st.selection.length === 1 ? st.scene?.nodes.at(st.selection[0]) : undefined;
  if (n) gesture(offsetOps(n, distance));
}

/** Joins the two selected open paths into one node. */
export function runJoin(): void {
  const st = useScene.getState();
  if (!st.scene || st.selection.length !== 2) return;
  const r = joinNodesOps(st.scene, st.selection[0], st.selection[1]);
  if (!r) return;
  st.beginGesture();
  st.setSelection(r.selection);
  st.endGesture(r.ops);
}

/**
 * Path tools for the selected vector: smooth every point, make them corners, simplify, grow or shrink the
 * shape by a distance, close an open path or open a closed one; and with two vectors selected, join them. Anchor-level editing is the Node tool (D).
 */
export function PathControls() {
  const single = useScene((s) => {
    const n = s.selection.length === 1 ? s.scene?.nodes.at(s.selection[0]) : undefined;
    // A connector is drawn again from the two objects it joins: what these do to its line would be lost.
    return editable(n) && !connectorOf(n);
  });
  const pair = useScene((s) => {
    if (s.selection.length !== 2 || !s.scene) return false;
    return s.selection.every((id) => editable(s.scene!.nodes.at(id)));
  });
  // What the ends can do: close if something is open, else part.
  const ends = useScene((s): "close" | "open" | null => {
    const n = s.selection.length === 1 ? s.scene?.nodes.at(s.selection[0]) : undefined;
    const paths = editable(n) ? n.vector.subpaths : [];
    return paths.some(canClose) ? "close" : paths.some((sp) => sp.closed) ? "open" : null;
  });
  const [distance, setDistance] = useState(4);
  const { t } = useT();
  if (pair) {
    return (
      <div role="group" aria-label={t("Join paths")} className="flex shrink-0 items-center gap-0.5 border-t border-line px-2 py-1.5">
        <button type="button" className={BTN} onClick={runJoin}>{t("Join paths")}</button>
      </div>
    );
  }
  if (!single) return null;
  return (
    <Section title="Path tools" defaultOpen={false}>
    <div role="group" aria-label={t("Path tools")} className="flex flex-wrap items-center gap-0.5">
      <button type="button" className={BTN} onClick={() => runPathTool("smooth")}>{t("Smooth")}</button>
      <button type="button" className={BTN} onClick={() => runPathTool("corner")}>{t("Corners")}</button>
      <button type="button" className={BTN} onClick={() => runPathTool("simplify", 1)}>{t("Simplify")}</button>
      {ends && (
        <button type="button" className={`${BTN} basis-full`} onClick={() => runPathTool(ends)}>{ends === "close" ? t("Close path") : t("Open path")}</button>
      )}
      <span className="flex w-full items-center gap-0.5">
        <button type="button" className={BTN} onClick={() => runOffset(distance)}>{t("Grow")}</button>
        <NumberInput
          label={t("Offset distance")} min={0.1} value={distance}
          onChange={setDistance}
          className="h-7 w-14 rounded-md bg-surface-3 px-1 text-center text-[12px] outline-none focus-visible:shadow-[var(--ring)]"
        />
        <button type="button" className={BTN} onClick={() => runOffset(-distance)}>{t("Shrink")}</button>
      </span>
    </div>
    </Section>
  );
}
