import { docNameFrom } from "@/shared/docName";
import { fold } from "@/store/fold";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "@/rpc/errorText";
import { Code, ConnectError } from "@connectrpc/connect";
import { modKey } from "@/ui/modKey";
import { Button as RacButton, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Banner, Button, EmptyState, Icon } from "@/ui/ds";
import { Logo } from "@/shared/components/atoms/Logo";
import { blankFor, templatesFor } from "@/templates/catalog";
import { VERTICAL_LIST, verticalDef } from "@/verticals";
import type { Vertical } from "@/store/types";
import type { Template } from "@/templates/catalog";
import { docClient } from "@/rpc/client";
import { DocCard, type DocSummary } from "@features/home/components/molecules/DocCard";
import { BooksSection, type BooksClient } from "@features/home/components/organisms/BooksSection";
import { TemplatePreview } from "@features/home/components/molecules/TemplatePreview";
import { joinLinkKey, pathForDoc, parseJoinLink, sortRecent } from "@/home/route";
import { storeToken } from "@/rpc/access";
import { useAppNavigate } from "@/home/nav";
import { useT } from "@/i18n";
import { LanguageSelect } from "@/i18n/LanguageSelect";
import { startDocument, StartError, type StartClient } from "@/home/startDocument";

// THE HOME: the app's entry point. From here you start -- from a template or
// from a blank board --, resume a document or join a colleague's
// with their link. Every document is born HERE, explicitly: the editor
// no longer creates one on its own when opening.

/** The part of the RPC client the Home needs (tests pass a fake one). */
export interface HomeClient extends StartClient, Partial<BooksClient> {
  listDocuments(req: Record<string, never>): Promise<{ docs: { id: string; name: string; updatedAt: bigint | number; screens: number; flows: number; vertical?: string }[] }>;
  renameDocument(req: { docId: string; name: string }): Promise<unknown>;
  deleteDocument(req: { docId: string }): Promise<unknown>;
  /** A copy of a document as a new one (an empty version id means its current state). */
  branchDocument?(req: { docId: string; versionId: string; name: string }): Promise<unknown>;
}


const VERTICAL_KEY = "od.homeVertical";
function readVertical(): Vertical {
  try {
    const v = localStorage.getItem(VERTICAL_KEY);
    if (v === "publishing" || v === "design" || v === "product") return v;
  } catch { /* no storage */ }
  return "product";
}
function saveVertical(v: Vertical): void {
  try { localStorage.setItem(VERTICAL_KEY, v); } catch { /* no storage */ }
}

const errText = (e: unknown) => (errorText(e));

/** How many documents the Home shows before "Show all": two rows of four on a wide window. */
export const RECENT_DOCS = 8;

export function Home({
  client = docClient as unknown as HomeClient,
  navigate: navigateProp,
  focusTemplates = false,
  now = () => Date.now(),
}: {
  client?: HomeClient;
  /** Where to go (`/doc/<id>`); defaults to the router. */
  navigate?: (path: string) => void;
  focusTemplates?: boolean;
  now?: () => number;
}) {
  const { t, tn, tx } = useT();
  const routerNavigate = useAppNavigate();
  const navigate = navigateProp ?? routerNavigate;
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  // Read when a document is created, to name it apart from the others; a ref, so `start` keeps its identity.
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState<{ id: string; done: number; total: number } | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  // With many documents the templates below would be screens away: the most recent come first, the rest on request.
  const [allDocs, setAllDocs] = useState(false);
  const [query, setQuery] = useState("");
  const [toDelete, setToDelete] = useState<DocSummary | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const templatesRef = useRef<HTMLElement>(null);
  // Ctrl/Cmd+K is the editor's "find anything" key, and "/" the web's "search this page": on the Home both go
  // to the one thing there is to find, a document. Nothing happens while the field is not shown (few documents).
  const findRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      const palette = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";
      const slash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing;
      if ((!palette && !slash) || !findRef.current) return;
      e.preventDefault();
      findRef.current.focus();
      findRef.current.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The kind of work the new document is for. It decides the templates offered and what a blank
  // document is; the choice is remembered.
  const [vertical, setVertical] = useState<Vertical>(readVertical);
  const def = verticalDef(vertical);
  const templates = templatesFor(vertical);

  const load = useCallback(async () => {
    try {
      const res = await client.listDocuments({});
      setDocs(sortRecent(res.docs.map((d) => ({
        id: d.id, name: d.name, updatedAt: Number(d.updatedAt), screens: d.screens, flows: d.flows, vertical: d.vertical || undefined,
      }))));
      setLoadError(null);
    } catch (e) {
      setLoadError(errText(e));
      setDocs((d) => d ?? []);
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  // `/?templates=true` ("New document" from the editor menu) goes straight to the templates.
  useEffect(() => {
    if (focusTemplates) templatesRef.current?.scrollIntoView?.({ block: "start" });
  }, [focusTemplates]);

  async function start(template: Template) {
    if (starting) return;
    setStartError(null);
    setStarting({ id: template.id, done: 0, total: 1 });
    try {
      const id = await startDocument(client, template, {
        clientId: "home",
        onProgress: (done, total) => setStarting({ id: template.id, done, total }),
        takenNames: docsRef.current?.map((d) => d.name),
      });
      navigate(pathForDoc(id));
    } catch (e) {
      setStartError(e instanceof StartError && e.docId
        ? t("The template was not fully applied ({error}). The document is in the list: you can open or delete it.", { error: e.message })
        : t("Could not create the document: {error}", { error: errText(e) }));
      setStarting(null);
      void load();
    }
  }

  async function rename(id: string, name: string) {
    await client.renameDocument({ docId: id, name });
    setDocs((cur) => cur && cur.map((d) => (d.id === id ? { ...d, name } : d)));
  }

  // A copy to try something on without touching the original. It appears in the list, first; the Home stays
  // where it is, because the person asked for a copy, not to open one.
  async function duplicate(doc: DocSummary) {
    try {
      await client.branchDocument?.({ docId: doc.id, versionId: "", name: docNameFrom(doc.name, (name) => t("{name} (copy)", { name })) });
      await load();
    } catch (e) {
      setActionError(t("Could not duplicate “{name}” ({error}).", { name: doc.name, error: errText(e) }));
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    try {
      await client.deleteDocument({ docId: toDelete.id });
      setDocs((cur) => cur && cur.filter((d) => d.id !== toDelete.id));
      setToDelete(null); setDeleteError(null);
      try { if (localStorage.getItem("opendesigner.docId") === toDelete.id) localStorage.removeItem("opendesigner.docId"); } catch { /* storage unavailable */ }
    } catch (e) {
      // The one refusal a person meets here: someone (often this browser, in another tab) has it open. Said in
      // their language and without the protocol's code; anything else keeps the server's own words.
      const inUse = ConnectError.from(e).code === Code.FailedPrecondition;
      setDeleteError(inUse ? t("This document is open in an editor. Close it there, then delete it.") : errText(e));
    }
  }

  // The vertical's name, headline, intro and journey (verticals/index.ts) are English text, which is the key.
  // The delete dialog names the folder in code type, so its sentence is cut at the placeholder.
  const [trashBefore, trashAfter = ""] = t("The document disappears from the list. The files stay in the workspace's {folder} folder, so it can still be recovered by hand.").split("{folder}");
  const returning = !!docs && docs.length > 0;
  // What is typed in "Find a document" is looked for in the names of all the documents, not only the recent ones.
  // Every word typed must be in the name, in any order: people remember a name by its words ("invoice old"),
  // not by its exact run of letters.
  const needle = fold(query.trim());
  const words = needle.split(/\s+/);
  const found = docs && needle !== "" ? docs.filter((d) => { const name = fold(d.name); return words.every((w) => name.includes(w)); }) : null;
  const templatesSection = (
<section ref={templatesRef} aria-labelledby="home-templates" className={returning ? "mt-10" : "mt-9"}>
            <h2 id="home-templates" className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">{t("Start from a template")}</h2>
            <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(188px,1fr))]">
              {templates.map((tpl) => (
                <TemplateCard key={tpl.id} template={tpl} busy={starting?.id === tpl.id ? starting : null} disabled={!!starting} onPick={() => void start(tpl)} />
              ))}
            </div>
          </section>
  );
  const docsSection = (
<section aria-labelledby="home-docs" className={returning ? "mt-9" : "mt-10"}>
            <h2 id="home-docs" className="flex items-baseline gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">
              {t("Your documents")}
              {docs && docs.length > 0 && <span aria-label={tn("{n} documents", docs.length)} className="tabular-nums">{docs.length}</span>}
            </h2>
            {/* Finding one document among many: only once there are more than the Home shows at first. */}
            {docs && docs.length > RECENT_DOCS && (
              <div className="mt-3 flex h-8 max-w-[320px] items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 focus-within:shadow-[var(--ring)]">
                <Icon name="search" size={13} className="shrink-0 text-fg-subtle" />
                <input
                  ref={findRef}
                  type="search"
                  aria-keyshortcuts="Control+K Meta+K /"
                  aria-label={t("Find a document")}
                  placeholder={t("Find a document")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape" && query !== "") { e.stopPropagation(); setQuery(""); } }}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none focus-visible:shadow-none! placeholder:text-fg-subtle"
                />
                {/* A key to press: not shown where the pointer is a finger. */}
                {query === "" && <kbd aria-hidden className="shrink-0 rounded border pointer-coarse:hidden border-line px-1 font-mono text-[11px] text-fg-muted">{modKey("K")}</kbd>}
              </div>
            )}
            {docs === null ? (
              <p role="status" className="mt-4 text-[13px] text-fg-subtle">{t("Loading documents…")}</p>
            ) : docs.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-line-strong bg-surface">
                <EmptyState
                  icon="page"
                  title={t("No documents yet")}
                  hint={vertical === "product"
                    ? t("Pick a template above: in one click you get screens that are already connected, ready to try.")
                    : t("Pick a template above, or start from the blank one.")}
                />
              </div>
            ) : (
              <>
              {found !== null && found.length === 0 && (
                <p role="status" className="mt-4 text-[13px] text-fg-subtle">{t("No document is called like that.")}</p>
              )}
              <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
                {(found ?? (allDocs ? docs : docs.slice(0, RECENT_DOCS))).map((d) => (
                  <DocCard key={d.id} doc={d} now={now()} onRename={rename} onDelete={(x) => { setDeleteError(null); setToDelete(x); }} onDuplicate={client.branchDocument ? duplicate : undefined} />
                ))}
              </div>
              {found === null && !allDocs && docs.length > RECENT_DOCS && (
                <div className="mt-3 flex justify-center">
                  <Button variant="secondary" onPress={() => setAllDocs(true)}>{t("Show all {n} documents", { n: docs.length })}</Button>
                </div>
              )}
              </>
            )}
          </section>
  );

  return (
    <div className="flex h-screen flex-col bg-canvas text-fg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <Logo />
          {/* On a phone the mark alone names the product: the wordmark gives its room to the controls, which
              otherwise clip their own labels. */}
          <span className="text-[14px] font-semibold tracking-[-0.01em] max-[440px]:sr-only">opendesigner</span>
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <LanguageSelect className="min-w-[5.75rem] max-w-[10rem]" />
          <JoinField navigate={navigate} />
          <Button variant="primary" icon="plus" onPress={() => void start(blankFor(vertical))} isDisabled={!!starting} className="h-8 shrink-0 whitespace-nowrap">
            {t("New document")}
          </Button>
        </div>
      </header>

      {startError && <Banner tone="danger" onClose={() => setStartError(null)}>{startError}</Banner>}
      {actionError && <Banner tone="danger" onClose={() => setActionError(null)}>{actionError}</Banner>}
      {loadError && <Banner tone="warn" onClose={() => setLoadError(null)}>{t("Could not read the documents ({error}).", { error: loadError })}</Banner>}

      <main className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1040px] px-4 pb-16 pt-8 sm:px-6">
          <div role="radiogroup" aria-label={t("Kind of document")} className="mb-5 flex flex-wrap gap-2">
            {VERTICAL_LIST.map((v) => (
              <button
                type="button"
                key={v.id}
                role="radio"
                aria-checked={vertical === v.id}
                onClick={() => { setVertical(v.id); saveVertical(v.id); }}
                className={
                  "flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[13px] outline-none focus-visible:shadow-[var(--ring)] " +
                  (vertical === v.id ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg")
                }
              >
                <Icon name={v.icon} size={14} /> <span className="font-medium">{tx(v.name)}</span>
              </button>
            ))}
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{tx(def.headline)}</h1>
          <p className="mt-1 max-w-[560px] text-[13px] leading-relaxed text-fg-muted">{tx(def.intro)}</p>
          <ol aria-label={t("The journey")} className="mt-4 flex flex-wrap items-center gap-1.5 text-[12px] text-fg-muted">
            {def.journey.map((s, i) => (
              <li key={s.label} className="flex items-center gap-1.5">
                {/* The arrow leads its step: when the row wraps on a narrow screen it opens the next line
                    as "and then", instead of trailing off the end of the previous one. */}
                {i > 0 && <Icon name="chevronRight" size={10} className="text-fg-subtle" />}
                <span className="flex h-6 items-center gap-1.5 rounded-sm bg-surface px-2.5 shadow-[0_0_0_1px_var(--line)]">
                  <Icon name={s.icon} size={12} className="text-fg-subtle" /> {tx(s.label)}
                </span>
              </li>
            ))}
          </ol>

          {/* Someone who already has documents came back to one of them: their work comes first, the templates
              after. A first visit has nothing to reopen, so it starts from the templates. */}
          {returning ? <>{docsSection}{templatesSection}</> : <>{templatesSection}{docsSection}</>}

          {vertical === "publishing" && client.listBooks && docs && (
            <BooksSection client={client as BooksClient} docs={docs} />
          )}
        </div>
      </main>

      <ModalOverlay
        isOpen={!!toDelete}
        onOpenChange={(o) => { if (!o) setToDelete(null); }}
        isDismissable
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      >
        <Modal className="max-h-[85vh] w-full max-w-[380px] overflow-auto rounded-xl glass-thick p-4 text-fg outline-none">
          <Dialog role="alertdialog" className="outline-none">
            {({ close }) => (
              <>
                <Heading slot="title" className="text-[14px] font-semibold">{t("Delete “{name}”?", { name: toDelete?.name ?? "" })}</Heading>
                <p className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">
                  {trashBefore}<code className="text-[12px]">.trash</code>{trashAfter}
                </p>
                {deleteError && <p role="alert" className="mt-2 text-[12px] text-danger">{deleteError}</p>}
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <Button variant="secondary" onPress={close} autoFocus>{t("Cancel")}</Button>
                  <RacButton
                    onPress={() => void confirmDelete()}
                    className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md bg-danger px-2.5 text-[13px] font-medium text-white outline-none hover:brightness-110 focus-visible:shadow-[var(--ring)]"
                  >
                    <Icon name="trash" size={14} /> {t("Delete")}
                  </RacButton>
                </div>
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </div>
  );
}

function TemplateCard({
  template, busy, disabled, onPick,
}: { template: Template; busy: { done: number; total: number } | null; disabled: boolean; onPick: () => void }) {
  // The catalog of templates holds English text, which is the key (templates/catalog.ts).
  const { t, tx } = useT();
  return (
    <RacButton
      onPress={onPick}
      isDisabled={disabled && !busy}
      aria-label={t("Create from template: {name}", { name: tx(template.name) })}
      className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface text-left outline-none transition-shadow hover:shadow-[var(--shadow-bar)] focus-visible:shadow-[var(--ring)] disabled:opacity-50"
    >
      <div className="relative flex h-[112px] items-center justify-center border-b border-line bg-surface-2 px-3 py-2">
        <TemplatePreview template={template} className="h-full w-full" />
        {busy && (
          <div role="status" className="absolute inset-0 flex items-center justify-center bg-surface/80 text-[12px] font-medium text-fg-muted">
            {t("Creating…")} {busy.total > 1 ? `${Math.round((busy.done / busy.total) * 100)}%` : ""}
          </div>
        )}
      </div>
      <div className="px-3 pb-3 pt-2.5">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-fg">
          <Icon name={template.icon} size={13} className="text-fg-subtle" /> {tx(template.name)}
        </h3>
        <p className="mt-0.5 text-[12px] leading-snug text-fg-muted">{tx(template.tagline)}</p>
      </div>
    </RacButton>
  );
}

/** "Join": paste a colleague's link (or their id) and you enter their document. */
function JoinField({ navigate }: { navigate: (path: string) => void }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  function join() {
    const id = parseJoinLink(text);
    if (!id) { setError(t("That is not a valid opendesigner link.")); return; }
    // A share link carries the key that opens a protected document: kept for this document, as when the
    // link is opened directly. Without it the person pasted a working link and was refused.
    const key = joinLinkKey(text);
    if (key) storeToken(id, key);
    navigate(pathForDoc(id));
  }

  return (
    <form className="relative hidden min-w-0 items-center gap-1.5 sm:flex" onSubmit={(e) => { e.preventDefault(); join(); }}>
      <input
        aria-label={t("Link to a shared document")}
        aria-invalid={error ? true : undefined}
        placeholder={t("Paste a link to join")}
        value={text}
        onChange={(e) => { setText(e.target.value); setError(null); }}
        className="h-8 w-[220px] min-w-0 rounded-md border border-transparent bg-surface-2 px-2.5 text-[13px] text-fg placeholder:text-fg-subtle hover:border-line-strong focus:border-accent focus:bg-surface focus:outline-none"
      />
      <Button type="submit" variant="secondary" icon="link" isDisabled={text.trim() === ""} className="h-8 shrink-0">{t("Join")}</Button>
      {error && <p role="alert" className="absolute right-0 top-9 z-10 whitespace-nowrap rounded-md bg-danger-soft px-2 py-1 text-[12px] text-danger">{error}</p>}
    </form>
  );
}
