import { useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { calc } from "@/shared/calc";
import { useScrollFade } from "@/shared/hooks/useScrollFade";
import { useScene } from "@/store/store";
import { ToggleButton } from "react-aria-components";
import { IconButton } from "@/ui/ds";
import { zoomAt } from "@/canvas/camera";
import { runZoom } from "@/canvas/zoomCommands";
import { pageAt, pageNumbers } from "@/store/pageNumbers";
import { useGuidesView } from "@/store/guidesView";
import { facingPartner, useSpreadView } from "@/store/spread";
import { hasErrors } from "@/export/preflight";
import { showDockTab } from "@/store/dock";
import { usePreflight } from "@/ui/shell/preflightIssues";
import { useT } from "@/i18n";

// THE STATUS BAR (Publishing workspace): zoom, the page navigator and the preflight verdict, along the
// bottom of the window where a page-layout app keeps them.
//  - zoom steps around the middle of the canvas (the same anchor the shortcuts use), so the page
//    stays where it is;
//  - the zoom is a field: type a percentage and press Enter. Fit frames the page (or the spread);
//    the shortcuts live in canvas/zoomCommands.ts (useZoomShortcuts, mounted by the editor);
//  - the navigator walks the regular pages (masters are not pages) and shows the number `<#>` shows, in a
//    field: type a page and press Enter (page 120 of a book was 60 presses of the arrow away);
//  - the Spread toggle shows the page facing the one on screen beside it (store/spread.ts); it needs the
//    document's Facing pages setting (Page setup), and the navigator then names the pair, "2–3";
//  - the Guides toggle hides the lines that are not printed (store/guidesView);
//  - preflight runs on the document itself (export/preflight.ts), no export needed: the verdict is
//    the count of errors and warnings of the same list the print dialog shows.
const STEP = 1.25;

/**
 * A value of the bar that can be typed over: what is typed stays until Enter or blur, Escape puts the real value back.
 * The draft is read from a ref: leaving the field runs its blur at once, before a new state is seen, and Escape
 * applied what it was there to drop.
 */
function BarField({ label, value, onCommit, className = "", ...rest }: { label: string; value: string; onCommit: (typed: string) => void } & Pick<InputHTMLAttributes<HTMLInputElement>, "className" | "title" | "style" | "inputMode">) {
  const [draft, setDraft] = useState<string | null>(null);
  const typed = useRef<string | null>(null);
  const hold = (v: string | null) => { typed.current = v; setDraft(v); };
  const commit = () => {
    const v = typed.current;
    hold(null);
    if (v !== null) onCommit(v);
  };
  return (
    <input
      {...rest}
      aria-label={label}
      value={draft ?? value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => hold(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        else if (e.key === "Escape") hold(null);
        else return;
        e.currentTarget.blur();
      }}
      className={`h-5 rounded bg-transparent text-center tabular-nums text-fg outline-none hover:bg-surface-3 focus:bg-surface-3 focus-visible:shadow-[var(--ring)] ${className}`}
    />
  );
}

export function StatusBar() {
  const scene = useScene((s) => s.scene);
  const zoom = useScene((s) => s.camera.zoom);
  const currentPageId = useScene((s) => s.currentPageId);
  const { t, tn } = useT();

  const pages = useMemo(() => (scene?.pages ?? []).filter((p) => !p.isMaster), [scene?.pages]);
  const numbers = useMemo(() => pageNumbers(scene?.pages ?? []), [scene?.pages]);
  const at = Math.max(0, pages.findIndex((p) => p.id === (currentPageId ?? pages[0]?.id)));
  const issues = usePreflight();
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;

  function zoomBy(factor: number) {
    const st = useScene.getState();
    const canvas = document.getElementById("scene");
    const w = canvas?.clientWidth ?? 0;
    const h = canvas?.clientHeight ?? 0;
    st.setCamera(zoomAt(st.camera, factor, w / 2, h / 2));
  }
  // An absolute zoom, around the middle of the canvas.
  function zoomTo(zoom: number) {
    const st = useScene.getState();
    if (st.camera.zoom > 0) zoomBy(zoom / st.camera.zoom);
  }
  // Frames the page on screen, and its facing page when the spread is on.
  const fit = () => runZoom("fit");
  const go = (to: number) => {
    const p = pages[Math.min(pages.length - 1, Math.max(0, to))];
    if (!p) return;
    useScene.getState().setCurrentPage(p.id);
    fit();
  };

  const commitZoom = (typed: string) => {
    const n = calc(typed.replace("%", ""));
    if (n !== null && n > 0) zoomTo(n / 100);
  };
  const commitPage = (typed: string) => {
    const to = pageAt(pages, numbers, typed);
    if (to >= 0) go(to);
  };

  const current = pages[at];
  const facing = scene?.settings?.facingPages === true;
  const spreadOn = useSpreadView((s) => s.on);
  const guidesOn = useGuidesView((s) => s.on);
  const partner = facing && spreadOn && scene ? facingPartner(scene, currentPageId) : null;
  const partnerLabel = partner ? numbers.get(partner.pageId)?.label : undefined;
  const ownLabel = current ? String(numbers.get(current.id)?.label ?? at + 1) : "";
  const pageLabel = partnerLabel ? (partner?.partnerIsLeft ? `${partnerLabel}–${ownLabel}` : `${ownLabel}–${partnerLabel}`) : ownLabel;
  const verdict = errors > 0 ? tn("{n} errors", errors) : warnings > 0 ? tn("{n} warnings", warnings) : t("No errors");
  const dot = errors > 0 ? "bg-danger" : warnings > 0 ? "bg-warn" : "bg-ok";
  const strip = useScrollFade<HTMLDivElement>([pages.length, verdict]);

  return (
    <div ref={strip.ref} style={strip.style} role="status" aria-label={t("Status")} className="relative flex h-7 shrink-0 items-center gap-4 overflow-x-auto whitespace-nowrap border-t [&>*]:shrink-0 border-line bg-surface px-2 text-[12px] text-fg-muted max-sm:gap-1">
      <div className="flex items-center gap-0.5">
        <IconButton icon="minus" label="Zoom out" size={20} onPress={() => zoomBy(1 / STEP)} />
        <BarField label={t("Zoom")} value={`${Math.round(zoom * 100)}%`} onCommit={commitZoom} inputMode="decimal" className="w-14 max-sm:w-10" />
        <IconButton icon="plus" label="Zoom in" size={20} onPress={() => zoomBy(STEP)} />
        <button type="button" aria-label={t("Fit")} title={t("Fit the page (Ctrl+0)")} onClick={fit} className="ml-1 h-5 rounded px-1.5 outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)]">{t("Fit")}</button>
      </div>
      {pages.length > 0 && (
        <div className="flex items-center gap-0.5">
          <IconButton icon="chevronLeft" label="Previous page" size={20} isDisabled={at <= 0} onPress={() => go(at - 1)} />
          <span className="min-w-16 text-center text-fg max-sm:min-w-0 max-sm:px-1" role="group" aria-label={t("Page")}>
            <BarField label={t("Go to page")} title={t("Go to page")} value={pageLabel} onCommit={commitPage} style={{ width: `${Math.max(4, pageLabel.length + 2)}ch` }} />{" "}
            <span className="text-fg-subtle">/ {pages.length}</span>
          </span>
          <IconButton icon="chevronRight" label="Next page" size={20} isDisabled={at >= pages.length - 1} onPress={() => go(at + 1)} />
        </div>
      )}
      <ToggleButton aria-label={t("Guides")} isSelected={guidesOn} onChange={(on) => useGuidesView.getState().setOn(on)}
        className={({ isSelected }) => `h-5 rounded px-2 text-[12px] outline-none focus-visible:shadow-[var(--ring)] ${isSelected ? "bg-accent-soft font-medium text-accent" : "hover:bg-surface-3"}`}>
        <span title={t("Show the margins, the columns and the baseline grid. They are never printed.")}>{t("Guides")}</span>
      </ToggleButton>
      <ToggleButton
        aria-label={t("Spread")}
        isSelected={facing && spreadOn}
        isDisabled={!facing}
        onChange={(on) => { useSpreadView.getState().setOn(on); fit(); }}
        className={({ isSelected, isDisabled }) =>
          `h-5 rounded px-2 text-[12px] outline-none focus-visible:shadow-[var(--ring)] ` +
          (isDisabled ? "text-fg-subtle opacity-60" : isSelected ? "bg-accent-soft font-medium text-accent" : "hover:bg-surface-3")
        }
      >
        <span title={facing ? t("Show facing pages side by side") : t("Turn on Facing pages in Page setup to see spreads")}>{t("Spread")}</span>
      </ToggleButton>
      <button
        type="button"
        aria-label={`${t("Preflight")}: ${verdict}`}
        onClick={() => showDockTab("preflight")}
        title={t("Open Preflight")}
        className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-1.5 outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)]"
      >
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
        <span className={hasErrors(issues) ? "text-danger" : "text-fg-muted"}>{verdict}</span>
      </button>
    </div>
  );
}
