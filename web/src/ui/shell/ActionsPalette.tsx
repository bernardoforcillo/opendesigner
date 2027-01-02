import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { Kbd } from "@/ui/ds";
import { useT } from "@/i18n";
import { rankActions, recentActions, rememberAction, restingActions, useActionsPalette, type PaletteAction } from "@/store/actions";
import { useScene } from "@/store/store";
import { agentNames, usePresence } from "@/store/presence";
import { useFlowUi, type EditorMode } from "@/store/flowUi";
import { useDocumentActions } from "@/ui/shell/documentActions";
import { useAccess, canWrite, canComment, type Role } from "@/rpc/access";
import { EDIT_ONLY } from "@/features/editor/components/organisms/DocMenu";
import { IntentsClient, postIntent, cancelIntent } from "@/rpc/intents";
import { isOpenIntent, useIntents, type IntentLite } from "@/store/intents";
import { buildIntentPrompt, intentContextOf } from "@features/agent";
import { windowInFront } from "@/shared/dialogs";
import { modKey } from "@/ui/modKey";

// THE ACTIONS PALETTE (Ctrl/Cmd+K, or Ctrl/Cmd+/): type to find a command and press Enter. Up and Down move
// the highlight, Escape closes. It runs the same functions as the buttons and shortcuts (see
// ui/shell/paletteActions.ts) and closes itself first, so a command that moves focus is not fighting it.
//
// AGENT FIRST: whatever is typed can also be a request. The last row, "Ask the agent: ...", is always there
// once something is typed, and it is the only row when no command matches, so a sentence is never a dead end.
// Ctrl/Cmd+Enter asks the agent even when a command matches. The editor has no model (docs/generate.md): the
// request goes to the document's intent inbox (internal/server/intents.go) as a prompt that carries the
// selection, page and design kit; the connected agent takes it with `next_intent`, and the palette shows how it
// is going. Without edit access, or when the server cannot be reached, the prompt is copied instead.
const AGENT_ID = "agent:ask";

// What the palette offers to a link that cannot edit: what the menu and the toolbar offer it. A command that
// changes the document would only be refused, so it is not listed (undo and redo stay for a comment link, which
// can take a comment back).
export function offeredTo(role: Role | null, id: string): boolean {
  if (canWrite(role)) return true;
  if (id === "edit:undo" || id === "edit:redo") return canComment(role);
  if (id === "edit:selectAll" || id === "edit:copy") return true; // Ctrl/Cmd+C copies for a reader too
  if (/^(edit|text|arrange|align|prop):/.test(id) || id === "doc:rename") return false;
  const entry = /^(?:doc|menu):(.+)$/.exec(id)?.[1];
  return entry === undefined || !EDIT_ONLY.includes(entry);
}

// In Develop the code covers the page: a command that changes the drawing would work out of sight ("delete"
// after "select all" emptied the page behind the code). Undo and redo stay, as their keys do.
export function offeredIn(mode: EditorMode, id: string): boolean {
  if (mode !== "dev" || id === "edit:undo" || id === "edit:redo") return true;
  return !/^(edit|text|arrange|align|prop):/.test(id);
}

export function ActionsPalette({ actions: given }: { actions: readonly PaletteAction[] }) {
  const { t } = useT();
  // The editor's tools and views come from the caller; the document's own commands are added here.
  const docActions = useDocumentActions();
  const role0 = useAccess((s) => s.role);
  const mode = useFlowUi((s) => s.mode);
  const actions = useMemo(() => [...given, ...docActions].filter((a) => offeredTo(role0, a.id) && offeredIn(mode, a.id)), [given, docActions, role0, mode]);
  const open = useActionsPalette((s) => s.open);
  const setOpen = useActionsPalette((s) => s.setOpen);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [sent, setSent] = useState<"posted" | "copied" | "failed" | null>(null);
  const docId = useScene((s) => s.scene?.id ?? "");
  const role = useAccess((s) => s.role);
  const intents = useIntents((s) => s.list);
  // Joined as one string: a selector that returned a new array each time would redraw on every presence event.
  const agents = usePresence((s) => agentNames(s.peers).join("\u0000"));

  // The palette lives as long as the editor, so it is also where the inbox is watched.
  useEffect(() => {
    if (docId === "") return;
    const client = new IntentsClient(docId);
    client.start();
    return () => client.stop();
  }, [docId]);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "k" || e.key === "K" || e.key === "/")) {
        e.preventDefault();
        const { open: isOpen, setOpen: set } = useActionsPalette.getState();
        // Not over another window: it covered it, and a command ran with that one still open underneath.
        if (!isOpen && windowInFront()) return;
        set(!isOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open) { setQuery(""); setAt(0); setSent(null); } }, [open]);

  const verbs = "add, insert, create, make, draw, change, edit, open, show, use, the, a, an, this, layer, object";
  const filler = `${t(verbs)}, ${verbs}`;
  const small = "of, for, to, in, with, from, on, at, and, the, a, an";
  const joining = `${t(small)}, ${small}`;
  const matches = useMemo(() => rankActions(actions, query, undefined, filler, joining), [actions, query, filler, joining]);
  const request = query.trim();
  // Read when it opens: the list does not move under the highlight.
  const resting = useMemo(() => restingActions(actions, open ? recentActions() : [], t("Recent")), [actions, open, t]);
  const askAgent = async () => {
    const st = useScene.getState();
    const ctx = intentContextOf(st.scene, st.selection, st.currentPageId, useFlowUi.getState().mode);
    const prompt = buildIntentPrompt(request, ctx);
    if (docId !== "" && canWrite(role)) {
      try {
        await postIntent(docId, request, prompt);
        setSent("posted");
        setQuery("");
        setAt(0);
        return;
      } catch { /* the server cannot be reached or refused: fall back to the clipboard */ }
    }
    try {
      await navigator.clipboard.writeText(prompt);
      setSent("copied");
    } catch {
      setSent("failed");
    }
  };
  // The newest few requests, open ones first, so what the agent is doing is never buried under finished work.
  const recent = useMemo(() => [...intents].sort((a, b) => Number(isOpenIntent(b)) - Number(isOpenIntent(a)) || b.updatedMs - a.updatedMs).slice(0, 4), [intents]);
  const statusLabel = (i: IntentLite) =>
    i.status === "pending" ? t("Waiting for the agent") : i.status === "working" ? t("Agent is working") : i.status === "done" ? t("Done") : i.status === "failed" ? t("Failed") : t("Cancelled");
  // The agent row goes last and is only a row, not a command: it stays in the palette to say it was copied.
  const results: PaletteAction[] = useMemo(
    () => (request === "" ? resting : [...matches, { id: AGENT_ID, label: t("Ask the agent: {query}", { query: request }), group: t("Agent"), keys: modKey("↵"), run: () => { void askAgent(); } }]),
    // askAgent only reads the stores and the request; it is rebuilt with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matches, resting, request, t],
  );
  const active = Math.min(at, Math.max(0, results.length - 1));
  useEffect(() => { listRef.current?.children[active]?.scrollIntoView?.({ block: "nearest" }); }, [active]);

  const run = (a: PaletteAction | undefined) => {
    if (!a) return;
    if (a.id === AGENT_ID) { a.run(); return; }
    rememberAction(a.id);
    setOpen(false);
    a.run();
  };

  return (
    <ModalOverlay isDismissable isOpen={open} onOpenChange={setOpen} className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 p-4 pt-[15vh]">
      <Modal className="flex max-h-full w-full max-w-[520px] flex-col overflow-hidden rounded-xl glass-thick text-[13px] text-fg">
        <Dialog aria-label={t("Actions")} className="flex min-h-0 flex-col outline-none">
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `palette-${results[active].id}` : undefined}
            aria-label={t("Search actions")}
            placeholder={t("Search, or describe what you want")}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setAt(0); setSent(null); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(results.length - 1, active + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(0, active - 1)); }
              else if (e.key === "Enter") {
                e.preventDefault();
                run((e.ctrlKey || e.metaKey) && request !== "" ? results[results.length - 1] : results[active]);
              }
            }}
            className="h-11 shrink-0 border-b border-line bg-transparent px-4 text-[14px] outline-none placeholder:text-fg-subtle"
          />
          <ul id="palette-list" ref={listRef} role="listbox" aria-label={t("Actions")} className="max-h-[50vh] overflow-y-auto p-1">
            {matches.length === 0 && <li className="px-3 py-3 text-center text-fg-subtle">{t("No matching action")}</li>}
            {results.map((a, i) => (
              <li
                key={a.id}
                id={`palette-${a.id}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setAt(i)}
                onClick={() => run(a)}
                className={"flex min-h-8 cursor-default items-center gap-2 rounded-md px-3 py-1 " + (i === active ? "bg-accent-soft text-accent" : "")}
              >
                <span className="min-w-0 flex-1 leading-snug">{a.label}</span>
                <span className="shrink-0 text-[11px] text-fg-subtle">{a.group}</span>
                {a.keys && <Kbd>{a.keys}</Kbd>}
              </li>
            ))}
          </ul>
          {(request !== "" || recent.length > 0) && (
            // A quiet footnote, not an alert: whether anyone can take the request. Presence says an agent is in the document, not that it is
            // listening for requests, so the connected state says "connected", never "ready".
            <p role="note" aria-label={t("Agent connection")} className="px-4 pb-1.5 pt-1 text-[11px] text-fg-subtle">
              {agents === "" ? t("No agent connected. Requests wait until one joins.") : t("Agent connected: {names}", { names: agents.split("\u0000").join(", ") })}
            </p>
          )}
          {recent.length > 0 && (
            <ul aria-label={t("Agent requests")} className="max-h-[22vh] overflow-y-auto border-t border-line p-1">
              {recent.map((i) => (
                <li key={i.id} className="flex items-start gap-2 rounded-md px-3 py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{i.text}</span>
                    {i.summary !== "" && <span className="block text-[12px] text-fg-subtle">{i.summary}</span>}
                  </span>
                  <span className="shrink-0 text-[11px] text-fg-subtle">{statusLabel(i)}</span>
                  {isOpenIntent(i) && (
                    <button type="button" className="shrink-0 text-[11px] text-accent" onClick={() => { void cancelIntent(docId, i.id).catch(() => {}); }}>
                      {t("Cancel")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {sent && (
            <p role={sent === "failed" ? "alert" : "status"} className={"border-t border-line px-4 py-2 text-[12px] " + (sent === "failed" ? "text-danger" : "text-fg-subtle")}>
              {sent === "posted" ? (agents === "" ? t("Sent. No agent is connected yet: the request waits here until one joins.") : t("Sent. The agent connected to this document will pick it up.")) : sent === "copied" ? t("Copied. Paste it to the agent that is connected to this document.") : t("Could not copy to the clipboard.")}
            </p>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
