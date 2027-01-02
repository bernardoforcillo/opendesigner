import { useMemo, useState } from "react";
import { useT } from "@/i18n";
import { SideWindow } from "@/shared/components/molecules/SideWindow";
import { useScene } from "@/store/store";
import { mergeOps, parseTable, placeholdersOnPage } from "@/tools/dataMerge";
import { pasteTextAt } from "@/tools/textTool";
import { viewportCenter } from "@/tools/svgImport";
import { worldBoundsOfNode } from "@/canvas/transform";
import { FileButton } from "@/shared/components/atoms/FileButton";
import { Button } from "@/ui/ds";

// DATA MERGE (document menu): a page with {{Field}} placeholders in its text, and a CSV/TSV table with
// one row per record. "Create merged pages" adds a page per record after the template, in one undo step.
// Images are not merged (see docs/output.md).

export function DataMergeDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const currentPageId = useScene((s) => s.currentPageId);
  const [source, setSource] = useState("");
  const table = useMemo(() => parseTable(source), [source]);
  if (!scene || !isOpen) return null;
  const pageId = currentPageId ?? scene.pages[0]?.id ?? "";
  const page = scene.pages.find((p) => p.id === pageId);
  const used = placeholdersOnPage(scene, pageId);
  const sample = t("Name,City");
  // A field named with a brace, or not at all, could not be written as a placeholder.
  const unused = [...new Set(table.headers)].filter((h) => h !== "" && !/[{}]/.test(h) && !used.includes(h));
  const missing = used.filter((f) => !table.headers.includes(f));
  // With nothing to fill in, every record would give the same page: a hundred identical copies.
  const ready = !!page && !page.isMaster && table.rows.length > 0 && used.length > missing.length;

  /** A text of its own with the field in it: under the text selected, so that one after the other they make a list. */
  function place(field: string) {
    const s = useScene.getState();
    const on = s.selection.length === 1 ? s.scene?.nodes.get(s.selection[0]!) : undefined;
    // As wide as the longest of its values: as wide as its own name, they would wrap over what is under it.
    const column = table.headers.indexOf(field), letters = Math.max(0, ...table.rows.slice(0, 5000).map((r) => r[column]?.length ?? 0));
    pasteTextAt(`{{${field}}}`, viewportCenter(), { below: s.scene && on?.kind === "text" ? worldBoundsOfNode(s.scene, on) : undefined, letters });
  }

  function create() {
    const plan = mergeOps(scene!, pageId, table);
    if (plan.ops.length === 0) return;
    const st = useScene.getState();
    st.beginGesture();
    st.endGesture(plan.ops);
    useScene.setState({ notice: `${tn("Merged {n} pages from \"{name}\"", plan.pages, { name: page?.name ?? "—" })}${plan.missingFields.length ? `; ${t("no column for {fields}", { fields: plan.missingFields.join(", ") })}` : ""}.` });
    onOpenChange(false);
  }

  return (
    // At the side, with the page in use: the placeholders are written there, and the list of them follows.
    <SideWindow label={t("Data merge")} width={440} className="flex max-h-[60vh] flex-col overflow-hidden sm:max-h-[80vh]" onClose={() => onOpenChange(false)}>
      <h2 className="px-4 pb-3 pt-4 text-[14px] font-semibold">{t("Data merge")}</h2>
      <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pb-3">
        <p className="text-fg-subtle">
          {t("Paste a table (CSV, semicolon or tab separated) with the field names in the first row, then put its fields on the page. {field} written in a text does the same.", { field: `{{${sample.split(/[,，]/)[0]}}}` })}
        </p>
        <p>{t("Template page: {name}", { name: page?.name || "—" })} · {used.length > 0 ? t("placeholders: {list}", { list: used.map((f) => `{{${f}}}`).join(" ") }) : t("no placeholders on it")}</p>
        <textarea aria-label={t("Table")} autoFocus rows={7} value={source} onChange={(e) => setSource(e.target.value)} placeholder={`${sample}\nAda,London\nGrace,New York`}
          className="w-full rounded-md border border-line bg-surface-2 p-2 font-mono text-[12px]" />
        {table.headers.length > 0 && <p role="status">{tn("{n} records", table.rows.length)}, {t("fields: {fields}", { fields: table.headers.join(", ") })}</p>}
        {table.rows.length > 0 && unused.length > 0 && (
          <div role="group" aria-label={t("Put on the page")} className="flex flex-wrap items-center gap-1.5">
            <span className="text-fg-subtle">{t("Put on the page")}</span>
            {unused.slice(0, 20).map((f) => <Button key={f} className="max-w-full" onPress={() => place(f)}><span className="truncate">{f}</span></Button>)}
          </div>
        )}
        {table.rows.length > 0 && missing.length > 0 && <p role="alert" className="text-danger">{t("No column for {fields}; those stay as written.", { fields: missing.map((f) => `{{${f}}}`).join(", ") })}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">
        <FileButton label={t("Table file")} accept=".csv,.tsv,.txt,text/csv,text/plain" className="mr-auto" onFile={(f) => void f.text().then(setSource)}>{t("Choose a file…")}</FileButton>
        <Button onPress={() => onOpenChange(false)}>{t("Cancel")}</Button>
        <Button variant="primary" isDisabled={!ready} onPress={create}>{t("Create merged pages")}</Button>
      </div>
    </SideWindow>
  );
}
