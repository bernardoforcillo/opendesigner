import { useEffect, useState, type ReactNode } from "react";
import { IconButton } from "@/ui/ds";
import { useAccess } from "@/rpc/access";
import { useScene } from "@/store/store";
import { DocMenu } from "@/ui/shell/DocMenu";
import { DocName } from "@/ui/shell/DocName";
import { usePanels } from "@/ui/shell/panels";
import { TryButton } from "@features/editor/components/molecules/TryButton";
import { useT } from "@/i18n";

// THE TOP BAR: document identity, people and status -- the
// things that concern THE DOCUMENT, not the hand on the canvas (that stays in the
// ToolDock at the bottom: tools, undo/redo, Present). A full-width island
// above the panels, like the editor's other islands (see App.tsx).
// The modes are the tabs of the right panel (shell/ModeTabs.tsx); a book has one, so nothing to choose.
// Three zones: on the left the menu and the left panel; in the middle the
// document name (renamable); on the right people, status, zoom and right panel.
// The shared look of the islands: TopBar, side panels, canvas and timeline.
export const ISLAND_CLS = "bg-surface";

export function TopBar({
  presence, onNewDocument, connection, statusLabel,
}: {
  presence: ReactNode; onNewDocument: () => void;
  connection: string; statusLabel: string;
}) {
  const { t } = useT();
  const accessRole = useAccess((s) => s.role);
  const left = usePanels((s) => s.left);
  const right = usePanels((s) => s.right);
  // STILL SAVING. A change is on screen before it has reached the server, and a big one takes a while to get
  // there (a long sheet, a manuscript): said here, after a moment so that ordinary edits do not make it flicker.
  const sending = useScene((s) => s.pending.length > 0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!sending) { setSaving(false); return; }
    const timer = setTimeout(() => setSaving(true), 1500);
    return () => clearTimeout(timer);
  }, [sending]);
  const shown = saving && connection === "connected" ? t("Saving changes…") : statusLabel;
  const dot =
    connection === "connected" ? (saving ? "bg-warn" : "bg-ok") : connection === "reconnecting" || connection === "connecting" ? "bg-warn" : "bg-danger";

  return (
    <div
      role="toolbar"
      aria-label={t("Document")}
      // The sides are equal when there is room, so the name sits in the middle, but never narrower than what
      // they hold; the middle column gives way instead. On a phone the right side was squeezed to the width of
      // the left and its people spilled over the name: now the name is cut with an ellipsis.
      className={`grid h-11 shrink-0 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2 px-2 ${ISLAND_CLS}`}
    >
      <span className="flex min-w-0 items-center gap-0.5">
      <DocMenu onNewDocument={onNewDocument} />
      <IconButton icon="panelLeft" label={left ? t("Close left panel") : t("Open left panel")} shortcut="[" size={32} onPress={() => usePanels.getState().toggle("left")} />
      </span>
      <span className="flex min-w-0 items-center justify-center gap-2">
        <DocName />
        {accessRole === "view" || accessRole === "comment" ? (
          <span title={t("Your link does not allow editing")} className="shrink-0 rounded-sm bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-fg-muted">
            {accessRole === "view" ? t("View only") : t("Comment only")}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center justify-end gap-2">
        {presence}
        <span className="flex items-center gap-2 px-2 font-mono text-[11px] text-fg-muted tabular-nums" aria-live="polite">
          <span title={shown} className="flex items-center gap-1.5">
            {/* A ring while saving, not the colour alone: on a phone the dot is all there is, and amber against green is no difference to some eyes. */}
            <span data-saving={saving || undefined} className={`h-1.5 w-1.5 rounded-full ${dot} ${saving ? "ring-2 ring-warn/40 motion-safe:animate-pulse" : ""}`} />
            {/* On a phone the amber dot says it alone: the words pushed the document's name off the bar. */}
            <span className={saving ? "max-md:sr-only" : "max-[1600px]:hidden"}>{shown}</span>
          </span>
        </span>
        {/* Its place is beside Share, in the right panel: a phone starts with that closed, and there was no way to play. */}
        {!right && <TryButton size={32} />}
        <IconButton icon="panelRight" label={right ? t("Close right panel") : t("Open right panel")} shortcut="]" size={32} onPress={() => usePanels.getState().toggle("right")} />
      </span>
    </div>
  );
}
