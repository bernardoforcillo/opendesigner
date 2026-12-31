import { useState } from "react";
import { NumberInput } from "@/shared/components/atoms/NumberInput";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useScene } from "@/store/store";
import { runDocumentExport, runPackage } from "@/export/exportScene";
import { preflightContents, preflightScene } from "@/export/preflight";
import type { PrintPdfOptions } from "@/export/printPdf";
import { Button, cls } from "@/ui/ds";
import { useT } from "@/i18n";
import { issueText } from "@/ui/shell/PreflightPanel";

// EXPORT PDF (document menu): the options of a PDF going to a printer, with the preflight of the document
// beside them. The preflight here reads the document; what only the writer can see (image resolution,
// missing glyphs, effects it cannot reproduce) is reported after the file is written. PDF/X is "ready",
// not validated -- see docs/output.md.

const STANDARDS = [
  { id: "none", label: "PDF (no standard)" },
  { id: "x4", label: "PDF/X-4 (transparency allowed)" },
  { id: "x3", label: "PDF/X-3 (no transparency)" },
  { id: "x1a", label: "PDF/X-1a (CMYK only, no transparency)" },
] as const;

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function PrintPdfDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const tr = useT();
  const scene = useScene((s) => s.scene);
  const [opts, setOpts] = useState<Required<Pick<PrintPdfOptions, "pdfx" | "bleed" | "marks" | "slug" | "spreads" | "interactive" | "booklet" | "tagged" | "creep">>>({
    pdfx: "none", bleed: true, marks: false, slug: false, spreads: false, interactive: true, booklet: false, tagged: false, creep: 0,
  });
  if (!scene || !isOpen) return null;
  const set = <K extends keyof typeof opts>(k: K, v: (typeof opts)[K]) => setOpts((o) => ({ ...o, [k]: v }));
  const issues = [...preflightContents(scene), ...preflightScene(scene, opts)];
  const facing = scene.settings?.facingPages === true;
  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[560px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={tr.t("Export PDF")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{tr.t("Export PDF")}</h2>
          <label className="flex items-center gap-2">
            {tr.t("Standard")}
            <select aria-label={tr.t("PDF standard")} className={cls.select} value={opts.pdfx} onChange={(e) => set("pdfx", e.target.value as typeof opts.pdfx)}>
              {STANDARDS.map((s) => <option key={s.id} value={s.id}>{tr.tx(s.label)}</option>)}
            </select>
          </label>
          <div className="flex flex-col gap-1.5">
            <Check label={tr.tx("Include bleed")} checked={opts.bleed} onChange={(v) => set("bleed", v)} />
            <Check label={tr.tx("Crop marks and page information")} checked={opts.marks} onChange={(v) => set("marks", v)} />
            <Check label={tr.tx("Include slug")} checked={opts.slug} onChange={(v) => set("slug", v)} />
            <Check label={tr.tx("Facing pages as spreads")} checked={opts.spreads} disabled={!facing} onChange={(v) => set("spreads", v)} />
            <Check label={tr.tx("Bookmarks and links")} checked={opts.interactive} onChange={(v) => set("interactive", v)} />
            <Check label={tr.tx("Tagged PDF (reading order, headings, alt text)")} checked={opts.tagged} onChange={(v) => set("tagged", v)} />
            <Check label={tr.tx("Booklet: two pages per sheet side, saddle-stitch order")} checked={opts.booklet} onChange={(v) => set("booklet", v)} />
            <label className="flex items-center gap-2 pl-6">
              {tr.t("Creep per sheet")}
              <NumberInput label={tr.t("Creep per sheet")} min={0} disabled={!opts.booklet} value={opts.creep} onChange={(v) => set("creep", v)} className={`${cls.input} h-7 !w-20`} />
            </label>
          </div>
          <section aria-label={tr.t("Preflight")} className="flex flex-col gap-1">
            <h3 className="text-[12px] font-semibold">{tr.t("Preflight")}</h3>
            {issues.length === 0 && <p className="text-fg-subtle">{tr.t("No problems found in the document.")}</p>}
            <ul className="flex flex-col gap-1">
              {issues.map((i, k) => (
                <li key={k} className={"rounded-md border border-line p-1.5 " + (i.severity === "error" ? "text-danger" : i.severity === "info" ? "text-fg-subtle" : "")}>
                  <span className="font-medium">{i.severity === "error" ? tr.t("Error") : i.severity === "warning" ? tr.t("Warning") : tr.t("Note")}: </span>{issueText(i, tr)}
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-fg-subtle">{tr.t("A checklist of known problems, not a PDF/X validator. Image resolution and missing glyphs are checked when the file is written.")}</p>
          </section>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onPress={() => onOpenChange(false)}>{tr.t("Cancel")}</Button>
            <Button onPress={() => { onOpenChange(false); void runPackage({}, opts); }}>{tr.t("Package…")}</Button>
            <Button variant="primary" onPress={() => { onOpenChange(false); void runDocumentExport("pdf", {}, opts); }}>{tr.t("Export")}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
