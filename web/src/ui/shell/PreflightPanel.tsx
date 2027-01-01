import { canWrite, useAccess } from "@/rpc/access";
import { runStoryOn, storyToRunOn } from "@/ui/ThreadControls";
import { Button } from "@/ui/ds";
import { updateContents, type ContentsKind } from "@/tools/contents";
import { useFontsDialog, useMenuCommand } from "@/store/dialogs";
import { useDocNameEditing } from "@/features/editor/components/atoms/DocName";
import { showNode } from "@/canvas/zoomCommands";
import { useScene } from "@/store/store";
import { useT, type MessageKey, type Translator } from "@/i18n";
import { usePreflight } from "@/ui/shell/preflightIssues";
import type { PreflightIssue, Severity } from "@/export/preflight";

// THE PREFLIGHT PANEL (Publishing dock): every problem the editor can see in the document -- fonts that
// cannot be embedded, text that does not fit, unsized pages, layers that do not print -- grouped by how
// serious it is. Choosing one goes to its page and selects the object, so the fix is one click away.
// It is the same check the print dialog runs (export/preflight.ts), run live; it is a checklist of known
// problems, not a PDF/X validator.
const GROUPS: readonly { severity: Severity; title: string; dot: string }[] = [
  { severity: "error", title: "Errors", dot: "bg-danger" },
  { severity: "warning", title: "Warnings", dot: "bg-warn" },
  { severity: "info", title: "Notes", dot: "bg-fg-subtle" },
];

/** The issue's message in the interface language (the English `message` when it carries no template). */
export function issueText(issue: PreflightIssue, tr: Translator): string {
  if (!issue.key) return issue.message;
  return issue.plural ? tr.tn(issue.key as MessageKey, Number(issue.args?.n ?? 0), issue.args) : tr.tx(issue.key, issue.args);
}

// A problem of the whole document is on no page: it is put right somewhere else, so the press opens that place.
// It used to do nothing.
const FIXED_IN: Record<string, () => void> = {
  // The name on top is one field; a title of its own is one of the fourteen of Book metadata.
  "book-untitled": () => useDocNameEditing.getState().setEditing(true),
  "hidden-layer": () => useMenuCommand.getState().ask("layers"),
  "no-print-layer": () => useMenuCommand.getState().ask("layers"),
  "convert-cmyk": () => useMenuCommand.getState().ask("swatches"),
  "no-condition": () => useMenuCommand.getState().ask("swatches"),
  "ink-limit": () => useMenuCommand.getState().ask("swatches"),
  "spot-colours": () => useMenuCommand.getState().ask("swatches"),
};

const leadsSomewhere = (issue: PreflightIssue): boolean => !!(issue.nodeId || issue.pageId || FIXED_IN[issue.code]);

export function goToIssue(issue: PreflightIssue): void {
  const st = useScene.getState();
  if (issue.pageId && issue.pageId !== st.currentPageId) st.setCurrentPage(issue.pageId);
  if (issue.nodeId) showNode(issue.nodeId);
  if (!issue.nodeId && !issue.pageId) FIXED_IN[issue.code]?.();
}

export function PreflightPanel() {
  const tr = useT();
  const { t, tx } = tr;
  const issues = usePreflight();
  const scene = useScene((s) => s.scene);
  const writable = canWrite(useAccess((st) => st.role));
  // Text left over has one remedy nearly always, and it sat at the bottom of another panel.
  const runOn = (issue: PreflightIssue) => (writable && scene && issue.code === "overset-story" && issue.nodeId ? storyToRunOn(scene, issue.nodeId) : null);
  return (
    <div role="region" aria-label={t("Preflight")} className="relative flex h-full flex-col overflow-y-auto">
      {issues.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
          <span className="h-2.5 w-2.5 rounded-full bg-ok" aria-hidden="true" />
          <p className="text-[13px] font-medium text-fg">{t("No errors")}</p>
          <p className="text-[12px] text-fg-subtle">{t("Nothing to fix before you export.")}</p>
        </div>
      ) : (
        GROUPS.map(({ severity, title, dot }) => {
          const rows = issues.filter((i) => i.severity === severity);
          if (rows.length === 0) return null;
          return (
            <section key={severity} aria-label={tx(title)} className="border-b border-line py-1">
              <h2 className="px-3 pb-1 pt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{tx(title)} · {rows.length}</h2>
              <ul>
                {rows.map((issue, i) => {
                  const last = runOn(issue);
                  return <li key={`${issue.code}-${issue.nodeId ?? issue.pageId ?? ""}-${i}`}>
                    <button
                      type="button"
                      disabled={!leadsSomewhere(issue)}
                      onClick={() => goToIssue(issue)}
                      className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-[12px] text-fg outline-none enabled:hover:bg-surface-3 focus-visible:shadow-[var(--ring)]"
                    >
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1">{issueText(issue, tr)}</span>
                    </button>
                    {last && <div className="pb-2 pl-7 pr-3 pt-0.5"><Button variant="primary" onPress={() => runStoryOn(last.id)} className="h-7 w-full">Add pages for the rest of the text</Button></div>}
                    {writable && issue.code.startsWith("outdated-") && <div className="pb-2 pl-7 pr-3 pt-0.5"><Button variant="primary" onPress={() => updateContents(issue.code.slice("outdated-".length) as ContentsKind)} className="h-7 w-full">Update it now</Button></div>}
                    {writable && issue.code === "font-not-embedded" && <div className="pb-2 pl-7 pr-3 pt-0.5"><Button onPress={() => useFontsDialog.getState().setOpen(true)} className="h-7 w-full">Upload a font…</Button></div>}
                    {writable && issue.code === "book-untitled" && <div className="pb-2 pl-7 pr-3 pt-0.5"><Button onPress={() => goToIssue(issue)} className="h-7 w-full">Rename document</Button></div>}
                  </li>;
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
