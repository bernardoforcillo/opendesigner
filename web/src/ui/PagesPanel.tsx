import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/i18n";
import { Button, cls } from "@/ui/ds";
import { PageRenameField } from "@/shared/components/molecules/PageRenameField";
import { canDeletePage, deletePage, mastersFor, renamePage, setPageMaster } from "@/tools/pageEdits";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import { contentWorldBounds } from "@/store/groups";
import { resolveScene } from "@/store/variables";
import { makeCreatePageWithMasterOp, uuid } from "@/tools/ops";
import { duplicatePageOps, movePageBy } from "@/tools/pageOps";
import { PAGE_NUMBER_TOKEN } from "@/store/masters";
import { isRightPage, pageNumbers } from "@/store/pageNumbers";
import { setupOf } from "@/store/docSettings";
import type { FillLite, NodeLite, PageLite } from "@/store/types";
import { PageSetupDialog } from "@/ui/PageSetupDialog";

// THE PAGES PANEL (Publishing): every page of the document as a thumbnail with its number, the master
// it applies and its size; click to open it. Masters are listed apart, under the pages. It shows the
// same document as the page list above the layers (ui/shell/PagesList.tsx), but all at once, like the pages panel of a
// layout tool. Pages are numbered as the master's <#> token counts them (sections and numbering styles
// included): masters are not pages. With facing pages the pages are laid out as spreads, odd pages right.

const css = (f: FillLite | undefined): string => (f ? `rgb(${Math.round(f.r * 255)} ${Math.round(f.g * 255)} ${Math.round(f.b * 255)})` : "none");

/** A page in miniature: its sheet, margins and what is on it (master content included), text as bars. */
export function PageThumb({ page, nodes }: { page: PageLite; nodes: readonly NodeLite[] }) {
  const w = page.width ?? 400, h = page.height ?? 560;
  const bar = (n: NodeLite) => {
    const size = n.text?.style.fontSize ?? 12;
    // As many bars as the text has lines (roughly), never more than the frame holds: a full page of a book reads
    // as full, and the last page of a chapter as partly empty. It used to stop at 24 bars, half a sheet.
    const lines = (n.text?.content ?? "").split("\n").reduce((sum, p) => sum + Math.max(1, Math.ceil((p.length * size * 0.5) / Math.max(1, n.width))), 0);
    const rows = Math.max(1, Math.min(lines, Math.round(n.height / (size * 1.5)), 80));
    const first = n.text?.content.split("\n")[0].length ?? 4;
    return Array.from({ length: rows }, (_, i) => (
      <rect key={`${n.id}-${i}`} x={n.x} y={n.y + i * size * 1.5} width={i === 0 && rows === 1 ? Math.min(n.width, first * size * 0.52) : n.width * (i % 4 === 3 ? 0.6 : 1)} height={Math.max(size * 0.5, 3)} rx={2} fill={css(n.fills[0])} opacity={0.4} />
    ));
  };
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-full w-full" aria-hidden="true">
      <rect width={w} height={h} fill="#fff" />
      {nodes.map((n) => {
        if (n.kind === "text") return <g key={n.id}>{n.text?.content ? bar(n) : null}</g>;
        // A picture, and a group (a table, mostly), whose shapes are not at hand here: a box where it stands.
        if (n.kind === "image" || n.kind === "group" || n.kind === "instance") {
          return <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} fill={n.kind === "image" ? "#b4bac4" : "#e4e7ec"} stroke="#b4bac4" strokeWidth={Math.max(1, w / 200)} />;
        }
        const fill = n.fills.length > 0 ? css(n.fills[0]) : "none";
        if (n.kind === "ellipse") return <ellipse key={n.id} cx={n.x + n.width / 2} cy={n.y + n.height / 2} rx={n.width / 2} ry={n.height / 2} fill={fill} />;
        return <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} fill={fill} />;
      })}
      {(page.marginLeft || page.marginTop || page.marginRight || page.marginBottom) ? (
        <rect x={page.marginLeft ?? 0} y={page.marginTop ?? 0} width={Math.max(0, w - (page.marginLeft ?? 0) - (page.marginRight ?? 0))} height={Math.max(0, h - (page.marginTop ?? 0) - (page.marginBottom ?? 0))} fill="none" stroke="#d6409f" strokeWidth={Math.max(1, w / 200)} opacity={0.5} />
      ) : null}
    </svg>
  );
}

export function PagesPanel() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const currentPageId = useScene((s) => s.currentPageId);
  const [setupOpen, setSetupOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Someone who cannot edit browses the pages; adding, setting up, duplicating and moving are not offered.
  const writable = canWrite(useAccess((st) => st.role));
  // The drawn document: master content in place, text flowed. Top-level nodes only, for the thumbnails.
  const resolved = useMemo(() => (scene ? resolveScene(scene) : null), [scene]);
  const byPage = useMemo(() => {
    const m = new Map<string, NodeLite[]>();
    if (resolved) {
      const sorted = [...resolved.nodes.values()].sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0));
      for (const n of sorted) {
        if (!n.visible) continue;
        // A group has no box of its own: the one of what is in it.
        const box = !resolved.nodes.has(n.parentId) && (n.kind === "group" || n.kind === "instance") ? contentWorldBounds(resolved, n) : null;
        m.set(n.parentId, [...(m.get(n.parentId) ?? []), box ? { ...n, ...box } : n]);
      }
    }
    return m;
  }, [resolved]);
  // The page on screen is in view here too: in a long book the panel stayed at the cover, whatever page was open.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" }); }, [currentPageId]);
  if (!scene) return null;

  const pages = scene.pages;
  const normal = pages.filter((p) => !p.isMaster);
  const masters = pages.filter((p) => p.isMaster);
  const current = pages.find((p) => p.id === currentPageId) ?? pages[0];
  const numbers = pageNumbers(pages);
  const facing = scene.settings?.facingPages === true;
  // Spreads: a left-hand page with the right-hand page after it; the first page of a section is often alone.
  const spreads: PageLite[][] = [];
  for (const p of normal) {
    const last = spreads[spreads.length - 1];
    if (isRightPage(numbers.get(p.id)) && last?.length === 1 && !isRightPage(numbers.get(last[0].id))) last.push(p);
    else spreads.push([p]);
  }

  function submit(...ops: Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0]) {
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(ops);
  }
  function add(master: boolean) {
    const id = uuid();
    const letter = String.fromCharCode(65 + (masters.length % 26));
    submit(
      makeCreatePageWithMasterOp(id, master ? `${letter}-Master` : `Page ${normal.length + 1}`, {
        ...setupOf(current), ...(master ? { isMaster: true } : current && !current.isMaster && current.masterId ? { masterId: current.masterId } : {}),
      }),
    );
    useScene.getState().setCurrentPage(id);
  }

  function duplicate() {
    if (!current) return;
    const id = uuid();
    submit(...duplicatePageOps(scene!, current.id, id));
    useScene.getState().setCurrentPage(id);
  }
  function move(delta: number) {
    if (current) submit(...movePageBy(pages, current.id, delta));
  }

  const card = (p: PageLite, label: string) => {
    const w = p.width ?? 400, h = p.height ?? 560;
    const master = p.masterId ? pages.find((m) => m.id === p.masterId) : undefined;
    const active = p.id === current?.id;
    return (
      <div key={p.id}>
        <button
          type="button"
          // The number and the master under the thumbnail are read aloud too, in full words.
          aria-label={[t("Open {name}", { name: p.name || t("page") }), ...(p.isMaster || label === "" ? [] : [`${t("Page")}: ${label}`]), ...(master ? [`${t("Master")}: ${master.name}`] : [])].join(". ")}
          aria-current={active ? "page" : undefined}
          onClick={() => useScene.getState().setCurrentPage(p.id)}
          onDoubleClick={() => { if (writable) setRenaming(p.id); }}
          className={"flex w-full flex-col items-center gap-1 rounded-md p-1.5 outline-none focus-visible:shadow-[var(--ring)] " + (active ? "bg-accent-soft" : "hover:bg-surface-3")}
        >
          <span className="flex h-[112px] w-full items-center justify-center">
            <span className="block max-h-full max-w-full overflow-hidden border border-line-strong bg-white shadow-sm" style={{ aspectRatio: `${w} / ${h}`, height: w > h ? undefined : "100%", width: w > h ? "100%" : undefined }}>
              <PageThumb page={p} nodes={byPage.get(p.id) ?? []} />
            </span>
          </span>
          <span className="flex w-full items-baseline justify-center gap-1.5 text-[11px]">
            <span className="font-semibold tabular-nums text-fg">{label}</span>
            <span className="truncate text-fg-muted">{p.name}</span>
            {master && <span className="shrink-0 rounded-sm bg-surface-3 px-1 font-mono text-[10px] text-fg-subtle">{master.name.slice(0, 1)}</span>}
          </span>
        </button>
        {renaming === p.id && (
          <div className="flex px-1.5 pb-1.5">
            <PageRenameField initial={p.name} placeholder={p.name || t("Page")} onCommit={(v) => { setRenaming(null); renamePage(p.id, v); }} onCancel={() => setRenaming(null)} />
          </div>
        )}
      </div>
    );
  };
  // The master of the page on screen. A master could be made and never applied: this choice was nowhere.
  const choices = current ? mastersFor(pages, current) : [];
  const masterRow = (label: string, name: string, field: "masterId" | "leftMasterId", none: string) => current && (
    <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className={cls.label}>{label}</span>
      <select aria-label={name} className={cls.select} value={current[field] ?? ""} onChange={(e) => setPageMaster(current.id, e.target.value, field)}>
        <option value="">{none}</option>
        {choices.map((m) => <option key={m.id} value={m.id}>{m.name || t("Unnamed page")}</option>)}
      </select>
    </label>
  );
  const item = (p: PageLite, label: string) => <li key={p.id}>{card(p, label)}</li>;

  return (
    <div className="flex h-full min-h-0 flex-col" role="region" aria-label={t("Pages")}>
      <div ref={list} className="relative min-h-0 flex-1 overflow-y-auto p-1.5">
        <ul aria-label={t("Pages")} className="flex flex-col gap-1">
          {facing
            ? spreads.map((row) => (
              <li key={row[0].id} aria-label={t("Spread {range}", { range: row.map((p) => numbers.get(p.id)?.label).join("–") })} className="grid grid-cols-2 gap-1">
                {isRightPage(numbers.get(row[0].id)) && <div aria-hidden="true" />}
                {row.map((p) => card(p, numbers.get(p.id)?.label ?? ""))}
              </li>
            ))
            : normal.map((p) => item(p, numbers.get(p.id)?.label ?? ""))}
        </ul>
        {masters.length > 0 && (
          <>
            <h2 className="mt-3 px-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">{t("Masters")}</h2>
            <ul aria-label={t("Masters")} className="mt-1 flex flex-col gap-1">
              {masters.map((p) => item(p, p.name.slice(0, 1)))}
            </ul>
          </>
        )}
      </div>
      {/* The only place that says how a page number is written. */}
      {writable && current?.isMaster && (
        <p className="shrink-0 border-t border-line p-2 text-[12px] text-fg-muted">
          {t("Master page: its content is drawn behind the pages that apply it. Use {token} in a text for the page number.", { token: PAGE_NUMBER_TOKEN })}
        </p>
      )}
      {writable && current && choices.length > 0 && (
        <div className="flex shrink-0 flex-col gap-1.5 border-t border-line p-2">
          {current.isMaster
            ? masterRow(t("Based on"), t("Master this master is based on"), "masterId", t("None"))
            : masterRow(t("Master"), t("Master for this page"), "masterId", t("None"))}
          {!current.isMaster && facing && masterRow(t("Left pages"), t("Master for left-hand pages"), "leftMasterId", t("Same as the master"))}
        </div>
      )}
      {writable && <div className="flex shrink-0 flex-wrap gap-1.5 border-t border-line p-2">
        <Button icon="plus" onPress={() => add(false)}>{t("Page")}</Button>
        <Button icon="plus" onPress={() => add(true)}>{t("Master")}</Button>
        <Button icon="page" onPress={() => setSetupOpen(true)}>{t("Setup…")}</Button>
        <Button onPress={duplicate} isDisabled={!current}>{t("Duplicate")}</Button>
        <Button aria-label={t("Move page earlier")} onPress={() => move(-1)} isDisabled={!current || movePageBy(pages, current.id, -1).length === 0}>{t("Earlier")}</Button>
        <Button aria-label={t("Move page later")} onPress={() => move(1)} isDisabled={!current || movePageBy(pages, current.id, 1).length === 0}>{t("Later")}</Button>
        <Button aria-label={t("Delete page")} onPress={() => deletePage(current?.id)} isDisabled={!canDeletePage(pages, current?.id)}>{t("Delete")}</Button>
      </div>}
      <PageSetupDialog isOpen={setupOpen} onOpenChange={setSetupOpen} />
    </div>
  );
}
