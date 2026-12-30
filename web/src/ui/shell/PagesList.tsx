import { useState } from "react";
import { useT } from "@/i18n";
import { IconButton } from "@/ui/ds";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import { makeCreatePageWithMasterOp, uuid } from "@/tools/ops";
import { canDeletePage, deletePage, renamePage } from "@/tools/pageEdits";
import { setupOf } from "@/store/docSettings";
import { PageRenameField } from "@/shared/components/molecules/PageRenameField";

// THE PAGES LIST (Figma-style workspace, left panel): the document's pages as a list above the layers, the
// way a design tool shows them -- click to open one, double-click to rename, + to add, the bin on a row to delete it. It is the always-visible
// form of the Pages panel of a book (ui/PagesPanel.tsx): the same ops, the same current page in the store. Masters are not pages
// of a design and are left to the Publishing workspace.
export function PagesList() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const currentPageId = useScene((s) => s.currentPageId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const writable = canWrite(useAccess((st) => st.role));
  if (!scene) return null;
  const pages = scene.pages.filter((p) => !p.isMaster);
  const current = pages.find((p) => p.id === currentPageId) ?? pages[0];

  function submit(...ops: Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0]) {
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(ops);
  }
  function add() {
    const id = uuid();
    submit(makeCreatePageWithMasterOp(id, `Page ${pages.length + 1}`, { ...setupOf(current), masterId: current && !current.isMaster ? current.masterId : undefined }));
    useScene.getState().setCurrentPage(id);
  }
  function commit(id: string, raw: string) {
    setRenaming(null);
    renamePage(id, raw);
  }

  return (
    <section aria-label={t("Pages")} className="flex max-h-48 shrink-0 flex-col border-b border-line">
      <div className="flex h-9 items-center gap-1 pl-3 pr-1.5">
        <h3 className="flex-1 text-[12px] font-semibold text-fg">{t("Pages")}</h3>
        {writable && <IconButton icon="plus" label={t("Add a page")} size={24} onPress={add} />}
      </div>
      <ul className="min-h-0 overflow-y-auto px-1.5 pb-1.5">
        {pages.map((p) => {
          const active = p.id === current?.id;
          return (
            <li key={p.id} className="group relative">
              {renaming === p.id ? (
                <PageRenameField initial={p.name} placeholder={p.name || t("Page")} onCommit={(v) => commit(p.id, v)} onCancel={() => setRenaming(null)} />
              ) : (
                <button
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => useScene.getState().setCurrentPage(p.id)}
                  onDoubleClick={() => { if (writable) setRenaming(p.id); }}
                  className={
                    "flex h-7 w-full items-center rounded-md pl-2 pr-7 text-left text-[13px] outline-none focus-visible:shadow-[var(--ring)] " +
                    (active ? "bg-accent-soft font-medium text-accent" : "text-fg hover:bg-surface-3")
                  }
                >
                  <span className="min-w-0 flex-1 truncate">{p.name.trim() !== "" ? p.name : t("Unnamed page")}</span>
                </button>
              )}
              {/* On the row under the pointer or with the focus (always where there is no pointer), as the eye in the
                  layers. Not on the only page: there would be nothing left to draw on. */}
              {writable && renaming !== p.id && canDeletePage(pages, p.id) && (
                <span className="absolute right-0.5 top-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                  <IconButton icon="trash" size={24} label={t("Delete {name}", { name: p.name.trim() !== "" ? p.name : t("Unnamed page") })} onPress={() => deletePage(p.id)} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
