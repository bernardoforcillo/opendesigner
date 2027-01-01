import { useEffect, useMemo, useRef } from "react";
import { useT } from "@/i18n";
import { formatDate } from "@/i18n/format";
import { useScene } from "@/store/store";
import { canComment, useAccess } from "@/rpc/access";
import { unsentKey, useCommentsUi } from "@/store/commentsUi";
import { loadNickname } from "@/store/presence";
import { threadsOf } from "@/store/comments";
import { pinsOf } from "@/comments/pins";
import { showBounds } from "@/canvas/zoomCommands";
import { makeDeleteCommentOp, makeSetCommentOp, uuid } from "@/tools/ops";
import { submit as submitOps } from "@/flow/commands";
import { screenName } from "@/flow/screens";
import type { CommentLite, SceneState } from "@/store/types";
import { cls, EmptyState, IconButton } from "@/ui/ds";
import { IS_MAC, modKey } from "@/ui/modKey";

// THE COMMENTS PANEL: the threads of the current page (plus the orphaned ones, whose node
// is gone), a composer for the pin being placed, and reply / resolve / delete on each
// thread. Comments are document: every action is one op, sent at once (no undo entry --
// a comment is a conversation, not a design edit).

// One gesture per action, like every other edit: confirmation, rejection and reconnects
// are handled by the store. The inverse of a comment op is none, so nothing is added to undo.
const send = (op: ReturnType<typeof makeSetCommentOp>) => submitOps([op]);

/**
 * Sends a comment and, if the server never takes it (the connection is down), runs `lost`: the box was emptied on
 * sending, and the comment is taken off the page again, so the words were nowhere.
 */
function sendWords(op: ReturnType<typeof makeSetCommentOp>, id: string, lost: () => void) {
  send(op);
  const settled = (): boolean => {
    const st = useScene.getState();
    if (st.pending.some((p) => p.opId === op.opId)) return false;
    if (st.confirmed && !(id in st.confirmed.comments)) lost();
    return true;
  };
  if (settled()) return;
  const off = useScene.subscribe(() => { if (settled()) off(); });
}

/** Brings the pin of a thread into view, with some room around it. */
function showPin(threadId: string): void {
  const st = useScene.getState();
  const pin = st.scene && pinsOf(st.scene, st.currentPageId ?? st.scene.pages[0]?.id ?? "", true).find((p) => p.threadId === threadId);
  if (!pin) return;
  const r = 40 / (st.camera.zoom || 1);
  showBounds({ x: pin.x - r, y: pin.y - r, width: 2 * r, height: 2 * r });
}

const now = () => Math.floor(Date.now() / 1000);

function when(sec: number): string {
  if (!sec) return "";
  return formatDate(sec, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Composer({
  id, placeholder, label, onSend, focusFor, onLeave,
}: { id: string; placeholder: string; label: string; onSend: (text: string) => void; /** Every new value takes the cursor to the box. */ focusFor?: object; onLeave?: () => void }) {
  const { t: tr } = useT();
  const text = useCommentsUi((c) => c.unsent[id] ?? "");
  const setText = (v: string) => useCommentsUi.getState().setUnsent(id, v);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focusFor) return;
    const focus = () => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    };
    focus();
    // Again once the press that placed the pin is over: the browser takes the focus away with it.
    const later = setTimeout(focus, 0);
    return () => clearTimeout(later);
  }, [focusFor]);
  const send = () => {
    const t = text.trim();
    if (t === "") return;
    // Emptied first: words the server refuses at once come back into the box.
    setText("");
    onSend(t);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        aria-label={label}
        ref={box}
        value={text}
        placeholder={placeholder}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
          // Back to the canvas; the words stay (see `unsent`). Not the Escape that closes an input method's list.
          if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.stopPropagation(); e.currentTarget.blur(); onLeave?.(); }
        }}
        className="w-full resize-none rounded-md border border-line bg-surface px-2 py-1.5 text-[12px] text-fg outline-none placeholder:text-fg-subtle focus-visible:shadow-[var(--ring)]"
      />
      <button
        type="button"
        disabled={text.trim() === ""}
        onClick={send}
        aria-keyshortcuts={IS_MAC ? "Meta+Enter" : "Control+Enter"}
        className="flex h-7 items-center gap-1.5 self-end rounded-md bg-accent px-3 text-[12px] font-medium text-accent-fg outline-none disabled:opacity-40 focus-visible:shadow-[var(--ring)]"
      >
        {tr("Send")}
        {/* Enter makes a new line here, so the key that sends is written on the button. */}
        <kbd aria-hidden="true" className="font-sans text-[10px]">{modKey("↵")}</kbd>
      </button>
    </div>
  );
}

/** `brief`: the first lines only, for a thread that is closed. One long comment pushed all the others off the list. */
function Message({ c, brief = false }: { c: CommentLite; brief?: boolean }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-baseline gap-2">
        <span className="text-[12px] font-semibold text-fg">{c.author || t("Someone")}</span>
        <span className="text-[11px] text-fg-subtle">{when(c.createdAt)}</span>
      </div>
      <p className={`whitespace-pre-wrap break-words text-[12px] text-fg-muted ${brief ? "line-clamp-5" : ""}`}>{c.text}</p>
    </div>
  );
}

function targetName(scene: SceneState, root: CommentLite, orphan: boolean, t: ReturnType<typeof useT>["t"]): string {
  if (orphan) return t("deleted element");
  if (root.nodeId !== "") return screenName(scene, root.nodeId);
  return t("page");
}

export function CommentsPanel() {
  const { t, tn } = useT();
  const role = useAccess((s) => s.role);
  const scene = useScene((s) => s.scene);
  const pageId = useScene((s) => s.currentPageId);
  const draft = useCommentsUi((c) => c.draft);
  const activeId = useCommentsUi((c) => c.activeId);
  const showResolved = useCommentsUi((c) => c.showResolved);
  const threads = useMemo(
    () => (scene ? threadsOf(scene, pageId ?? scene.pages[0]?.id ?? "") : []),
    [scene?.comments, scene?.nodes, scene?.pages, pageId],
  );
  // A page with none said "No comments", and nothing told of those left on the next one.
  const elsewhere = useMemo(() => (scene && Object.keys(scene.comments).length > 0 ? scene.pages : [])
    .filter((p) => p.id !== (pageId ?? scene?.pages[0]?.id))
    .map((p) => ({ id: p.id, name: p.name, count: threadsOf(scene!, p.id).filter((x) => !x.orphan && !x.root.resolved).length }))
    .filter((p) => p.count > 0),
  [scene?.comments, scene?.nodes, scene?.pages, pageId]);
  // Opened from its pin, a thread may be far down the list.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (activeId) list.current?.querySelector("[data-open]")?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);
  if (!scene) return null;
  const visible = threads.filter((t) => showResolved || !t.root.resolved || t.root.id === activeId);
  const hiddenCount = threads.length - visible.length;
  const author = loadNickname();

  const create = (text: string) => {
    if (!draft) return;
    const id = uuid();
    const key = unsentKey(scene.id);
    sendWords(makeSetCommentOp({
      id, parentId: "", nodeId: draft.nodeId, pageId: draft.pageId, x: draft.x, y: draft.y,
      author, text, createdAt: now(), resolved: false,
    }), id, () => {
      const ui = useCommentsUi.getState();
      // Something else was started meanwhile: that stays, and these words wait below it.
      ui.setUnsent(key, [ui.unsent[key], text].filter(Boolean).join("\n"));
      if (!ui.draft) ui.setDraft(draft);
    });
    useCommentsUi.getState().setDraft(null);
    useCommentsUi.getState().setActive(id);
  };

  return (
    <div className="flex h-full min-h-0 select-text flex-col">
      {/* Nothing to count and nothing resolved to show: the empty panel says it all below. */}
      {threads.length > 0 && <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2 text-[11px] text-fg-subtle">
        <span>{tn("{n} threads", threads.length)}</span>
        {(showResolved || threads.some((x) => x.root.resolved)) && <label className="flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={showResolved} onChange={(e) => useCommentsUi.getState().setShowResolved(e.target.checked)} />
          {t("Show resolved")}
        </label>}
      </div>}
      <div ref={list} className="relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
        {draft && (
          <div className="rounded-lg border border-accent p-2">
            <Composer id={unsentKey(scene.id)} label={t("New comment")} placeholder={t("Add a comment… (Ctrl+Enter to send)")} focusFor={draft} onLeave={() => useCommentsUi.getState().setDraft(null)} onSend={create} />
          </div>
        )}
        {visible.length === 0 && !draft && (
          <EmptyState icon="comment" title={threads.length > 0 ? t("No open comments") : elsewhere.length > 0 ? t("No comments on this page") : t("No comments")} hint={canComment(role) ? t("Pick the comment tool (C) and click on the canvas to start a thread.") : elsewhere.length > 0 ? "" : t("Nobody has commented on this document yet.")} />
        )}
        {visible.map(({ root, replies, orphan }) => {
          const open = root.id === activeId;
          return (
            <div
              key={root.id}
              data-open={open || undefined}
              className={`flex shrink-0 flex-col gap-2 rounded-lg border p-2 ${open ? "border-accent" : "border-line"} ${root.resolved ? "bg-surface-2" : ""}`}
            >
              <button
                type="button"
                className="flex flex-col gap-1 text-left outline-none focus-visible:shadow-[var(--ring)]"
                aria-expanded={open}
                onClick={() => { useCommentsUi.getState().setActive(open ? null : root.id); if (!open) showPin(root.id); }}
              >
                <span className="text-[11px] text-fg-subtle">
                  {[targetName(scene, root, orphan, t), root.resolved ? t("resolved") : "", replies.length > 0 ? tn("{n} replies", replies.length) : ""].filter(Boolean).join(" · ")}
                </span>
                <Message c={root} brief={!open} />
              </button>
              {open && (
                <>
                  {replies.map((r) => (
                    <div key={r.id} className="ml-2 border-l border-line pl-2">
                      <Message c={r} />
                    </div>
                  ))}
                  {/* A view link reads the thread: replying, resolving and deleting need the comment role. */}
                  {canComment(role) && <>
                  <Composer
                    id={unsentKey(scene.id, root.id)}
                    label={t("Reply to {name}", { name: root.author || t("thread") })}
                    placeholder={t("Reply…")}
                    onSend={(text) => {
                      const id = uuid(), key = unsentKey(scene.id, root.id);
                      sendWords(makeSetCommentOp({
                        id, parentId: root.id, nodeId: "", pageId: "", x: 0, y: 0,
                        author, text, createdAt: now(), resolved: false,
                      }), id, () => {
                        const ui = useCommentsUi.getState();
                        ui.setUnsent(key, [ui.unsent[key], text].filter(Boolean).join("\n"));
                      });
                    }}
                  />
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => send(makeSetCommentOp({ ...root, resolved: !root.resolved }))}
                      className="rounded-md px-2 py-1 text-[12px] text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"
                    >
                      {root.resolved ? t("Reopen") : t("Resolve")}
                    </button>
                    <IconButton
                      icon="trash" label={t("Delete thread")} size={24}
                      onPress={() => { send(makeDeleteCommentOp(root.id)); useCommentsUi.getState().setActive(null); }}
                    />
                  </div>
                  </>}
                </>
              )}
            </div>
          );
        })}
        {elsewhere.length > 0 && (
          <section aria-label={t("On other pages")} className="flex flex-col gap-0.5 pt-1">
            <h3 className={`${cls.label} px-2`}>{t("On other pages")}</h3>
            {elsewhere.map((p) => (
              <button key={p.id} type="button" onClick={() => useScene.getState().setCurrentPage(p.id)}
                className="flex items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-fg outline-none hover:bg-surface-2 focus-visible:shadow-[var(--ring)]">
                <span className="min-w-0 flex-1 truncate">{p.name || t("Page")}</span>
                <span className="shrink-0 text-[11px] text-fg-subtle">{tn("{n} threads", p.count)}</span>
              </button>
            ))}
          </section>
        )}
        {hiddenCount > 0 && <p className="px-1 text-[11px] text-fg-subtle">{tn("{n} resolved hidden", hiddenCount)}</p>}
      </div>
    </div>
  );
}
