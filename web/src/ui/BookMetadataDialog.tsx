import { useEffect, useMemo, useState } from "react";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { FoldedGroup } from "@/shared/components/molecules/FoldedGroup";
import { BOOK_LANGUAGES, languageTag } from "@/store/documentLanguage";
import { useScene } from "@/store/store";
import { isValidBook, validIsbn13 } from "@/store/docSettings";
import { bookOf, bookToMsg, type BookLite, type DocSettingsLite } from "@/store/types";
import { makeSetDocSettingsOp } from "@/tools/ops";
import { buildOnix, onixProblems, type OnixRelease } from "@/export/onix";
import { downloadBlob } from "@/export/exportScene";
import { Button, cls, IconButton } from "@/ui/ds";

// BOOK METADATA (document menu): the bibliographic record of the document -- ISBN, title, contributors,
// language, publisher, date, subjects, prices, description -- stored in the document settings. It feeds
// the ONIX 3.0 message ("Download ONIX…"), the EPUB package metadata and the PDF's author and title.
// See docs/onix.md.

const ROLES = [["A01", "Author"], ["A12", "Illustrator"], ["B01", "Editor"], ["B06", "Translator"], ["A23", "Foreword by"], ["A24", "Introduction by"], ["A13", "Photographer"]] as const;
const SCHEMES = [["10", "BISAC"], ["12", "BIC"], ["93", "Thema"], ["20", "Keywords"]] as const;
const FORMS = [["ED", "Digital (EPUB)"], ["BC", "Paperback"], ["BB", "Hardback"]] as const;

/** The languages by name in `ui`, in its order; `own`, the book's, is among them even when it is a code of its own. */
function languageOptions(ui: string, own: string | undefined): [code: string, name: string][] {
  const names = new Intl.DisplayNames([ui], { type: "language" });
  const nameOf = (code: string) => { try { return names.of(languageTag(code)) ?? code; } catch { return code; } };
  const codes = own && !BOOK_LANGUAGES.includes(own) ? [own, ...BOOK_LANGUAGES] : BOOK_LANGUAGES;
  return codes.map((c): [string, string] => [c, nameOf(c)]).sort((a, b) => a[1].localeCompare(b[1], ui));
}

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

/** The editor proper: mounted only while the dialog is open, so its draft always starts from the document. */
function Form({ onClose, onChanged }: { onClose: () => void; onChanged: (changed: boolean) => void }) {
  const { t, tx, lang } = useT();
  const scene = useScene((s) => s.scene)!;
  const [b, setB] = useState<BookLite>(scene.settings?.book ?? {});
  const [start] = useState(b);
  const changed = JSON.stringify(b) !== JSON.stringify(start);
  useEffect(() => { onChanged(changed); return () => onChanged(false); }, [changed, onChanged]);
  const languages = useMemo(() => languageOptions(lang, start.language), [lang, start.language]);
  const [release, setRelease] = useState<OnixRelease>("3.1");
  const set = <K extends keyof BookLite>(k: K, v: BookLite[K]) => setB((cur) => ({ ...cur, [k]: v }));
  const msg = bookToMsg(b);
  const valid = isValidBook(msg);
  const problems = onixProblems(b);
  const isbnOk = !b.isbn13 || validIsbn13(b.isbn13);

  function save(): BookLite | undefined {
    const next = bookOf(msg);
    const settings: DocSettingsLite = { ...(scene.settings ?? {}) };
    if (next) settings.book = next; else delete settings.book;
    run([makeSetDocSettingsOp(settings)]);
    return next;
  }
  function download() {
    const next = save();
    const xml = next ? buildOnix(next, new Date(), release) : null;
    if (!xml) return;
    downloadBlob(new Blob([xml], { type: "application/xml;charset=utf-8" }), `${next!.isbn13}.onix.xml`);
  }

  const text = (label: string, key: "title" | "subtitle" | "seriesName" | "seriesNumber" | "editionNumber" | "publisherName" | "imprint" | "senderName" | "senderEmail", placeholder = "") => (
    <label className="flex flex-col gap-0.5">
      <span className={cls.label}>{tx(label)}</span>
      <input aria-label={tx(label)} className={cls.input} value={b[key] ?? ""} placeholder={tx(placeholder)} onChange={(e) => set(key, e.target.value === "" ? undefined : e.target.value)} />
    </label>
  );

  return (
    <Dialog aria-label={t("Book metadata")} className="flex flex-col gap-3 outline-none">
      <h2 className="text-[14px] font-semibold">{t("Book metadata (ONIX 3.1)")}</h2>
      <div className="grid grid-cols-2 gap-2">
        {text("Title", "title")}
        {text("Subtitle", "subtitle")}
      </div>
      <span className={cls.label}>{t("Contributors")}</span>
      {(b.contributors ?? []).map((c, i) => (
        <div key={i} className="grid grid-cols-[130px_1fr_auto] items-center gap-1.5">
          <select aria-label={t("Contributor role {n}", { n: i + 1 })} className={cls.select} value={c.role}
            onChange={(e) => set("contributors", (b.contributors ?? []).map((x, k) => (k === i ? { ...x, role: e.target.value } : x)))}>
            {ROLES.map(([code, name]) => <option key={code} value={code}>{tx(name)}</option>)}
          </select>
          <input aria-label={t("Contributor name {n}", { n: i + 1 })} className={cls.input} value={c.personName} placeholder={t("Name")}
            onChange={(e) => set("contributors", (b.contributors ?? []).map((x, k) => (k === i ? { ...x, personName: e.target.value } : x)))} />
          <IconButton icon="trash" size={24} label={t("Remove contributor {n}", { n: i + 1 })} onPress={() => set("contributors", (b.contributors ?? []).filter((_, k) => k !== i))} />
        </div>
      ))}
      <Button onPress={() => set("contributors", [...(b.contributors ?? []), { role: "A01", personName: "" }])}>{t("Add a contributor")}</Button>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-0.5">
          <span className={cls.label}>ISBN-13</span>
          <input aria-label="ISBN-13" className={cls.code} value={b.isbn13 ?? ""} placeholder="9788804668237" inputMode="numeric"
            onChange={(e) => set("isbn13", e.target.value.replace(/[-\s]/g, "") || undefined)} />
          {!isbnOk && <span role="alert" className="text-danger">{t("Not a valid ISBN-13 (13 digits, check digit).")}</span>}
        </label>
        <label className="flex flex-col gap-0.5">
          <span className={cls.label}>{t("Format")}</span>
          <select aria-label={t("Product form")} className={cls.select} value={b.productForm ?? ""} onChange={(e) => set("productForm", e.target.value || undefined)}>
            <option value="">{t("Digital (EPUB)")}</option>
            {FORMS.slice(1).map(([c, n]) => <option key={c} value={c}>{tx(n)}</option>)}
          </select>
        </label>
        {text("Publisher", "publisherName")}
        <label className="flex flex-col gap-0.5">
          <span className={cls.label}>{t("Publication date")}</span>
          <input aria-label={t("Publication date")} type="date" className={cls.code}
            value={b.publicationDate ? `${b.publicationDate.slice(0, 4)}-${b.publicationDate.slice(4, 6)}-${b.publicationDate.slice(6, 8)}` : ""}
            onChange={(e) => set("publicationDate", e.target.value.replace(/-/g, "") || undefined)} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className={cls.label}>{t("Language")}</span>
          <select aria-label={t("Language")} className={cls.select} value={b.language ?? ""} onChange={(e) => set("language", e.target.value || undefined)}>
            <option value="">{t("From the text")}</option>
            {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className={cls.label}>{t("Pages")}</span>
          <input aria-label={t("Page count")} type="number" min={0} className={cls.code} value={b.pageCount ?? ""} onChange={(e) => set("pageCount", Number(e.target.value) || undefined)} />
        </label>
      </div>
      <label className="flex flex-col gap-0.5">
        <span className={cls.label}>{t("Description (blank line = new paragraph)")}</span>
        <textarea aria-label={t("Description")} rows={5} className="w-full rounded-md border border-line bg-surface-2 px-2 py-1.5 text-[13px] outline-none focus-visible:shadow-[var(--ring)]" value={b.description ?? ""}
          onChange={(e) => set("description", e.target.value.trim() === "" ? undefined : e.target.value)} />
      </label>
      {/* What few books fill in: folded, and open for one that has it. */}
      <div className="flex flex-col gap-1">
      <FoldedGroup title={t("Series, edition and imprint")} inUse={!!(b.seriesName || b.seriesNumber || b.editionNumber || b.imprint)}>
      <div className="grid grid-cols-2 gap-2">
        {text("Series", "seriesName")}
        {text("Number in series", "seriesNumber")}
        {text("Edition", "editionNumber")}
        {text("Imprint", "imprint")}
      </div>
      </FoldedGroup>
      <FoldedGroup title={t("Subjects and prices")} inUse={!!(b.subjects?.length || b.prices?.length)}>
      <span className={cls.label}>{t("Subjects")}</span>
      {(b.subjects ?? []).map((s, i) => (
        <div key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] sm:grid-cols-[110px_130px_1fr_auto] items-center gap-1.5">
          <select aria-label={t("Subject scheme {n}", { n: i + 1 })} className={cls.select} value={s.scheme}
            onChange={(e) => set("subjects", (b.subjects ?? []).map((x, k) => (k === i ? { ...x, scheme: e.target.value } : x)))}>
            {SCHEMES.map(([code, name]) => <option key={code} value={code}>{tx(name)}</option>)}
          </select>
          <input aria-label={t("Subject code {n}", { n: i + 1 })} className={cls.code} value={s.code} placeholder="FIC014000"
            onChange={(e) => set("subjects", (b.subjects ?? []).map((x, k) => (k === i ? { ...x, code: e.target.value } : x)))} />
          <input aria-label={t("Subject heading {n}", { n: i + 1 })} className={cls.input} value={s.heading ?? ""} placeholder={t("Heading (optional)")}
            onChange={(e) => set("subjects", (b.subjects ?? []).map((x, k) => (k === i ? { ...x, heading: e.target.value || undefined } : x)))} />
          <IconButton icon="trash" size={24} label={t("Remove subject {n}", { n: i + 1 })} onPress={() => set("subjects", (b.subjects ?? []).filter((_, k) => k !== i))} />
        </div>
      ))}
      <Button onPress={() => set("subjects", [...(b.subjects ?? []), { scheme: "10", code: "" }])}>{t("Add a subject")}</Button>
      <span className={cls.label}>{t("Prices")}</span>
      {(b.prices ?? []).map((p, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_5rem_3.5rem_auto] sm:grid-cols-[minmax(150px,max-content)_1fr_80px_auto] items-center gap-1.5">
          <select aria-label={t("Price type {n}", { n: i + 1 })} className={cls.select} value={p.priceType}
            onChange={(e) => set("prices", (b.prices ?? []).map((x, k) => (k === i ? { ...x, priceType: e.target.value } : x)))}>
            <option value="02">{t("Recommended, incl. tax")}</option>
            <option value="01">{t("Recommended, excl. tax")}</option>
          </select>
          <input aria-label={t("Price amount {n}", { n: i + 1 })} className={cls.code} value={p.amount} placeholder="9.99"
            onChange={(e) => set("prices", (b.prices ?? []).map((x, k) => (k === i ? { ...x, amount: e.target.value } : x)))} />
          <input aria-label={t("Price currency {n}", { n: i + 1 })} className={cls.code} value={p.currency} placeholder="EUR" maxLength={3}
            onChange={(e) => set("prices", (b.prices ?? []).map((x, k) => (k === i ? { ...x, currency: e.target.value.toUpperCase() } : x)))} />
          <IconButton icon="trash" size={24} label={t("Remove price {n}", { n: i + 1 })} onPress={() => set("prices", (b.prices ?? []).filter((_, k) => k !== i))} />
        </div>
      ))}
      <Button onPress={() => set("prices", [...(b.prices ?? []), { priceType: "02", amount: "", currency: "EUR" }])}>{t("Add a price")}</Button>
      </FoldedGroup>
      <FoldedGroup title={t("Who sends the ONIX message")} inUse={!!(b.senderName || b.senderEmail)}>
      <div className="grid grid-cols-2 gap-2">
        {text("Message sender", "senderName", "defaults to the publisher")}
        {text("Sender email", "senderEmail")}
      </div>
      </FoldedGroup>
      </div>

      {!valid && <p role="alert" className="text-danger">{t("Some values are not valid (codes, amounts, dates or lengths); fix them before saving.")}</p>}
      {problems.length > 0 && (
        <ul aria-label={t("ONIX completeness")} className="flex flex-col gap-0.5 text-[12px]">
          {problems.map((p, i) => <li key={i} className={p.severity === "error" ? "text-danger" : "text-fg-subtle"}>{p.severity === "error" ? t("Required:") : t("Missing:")}{" "}{tx(p.message)}</li>)}
        </ul>
      )}
      {/* The form is taller than most windows: the buttons stay at the bottom of the dialog while it scrolls, so
          Save is always in reach. The release picker keeps to its own width: full width, it pushed the buttons
          onto three rows. */}
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-3">
        <Button onPress={onClose}>{t("Cancel")}</Button>
        <select aria-label={t("ONIX release")} className={`${cls.select} !w-28 shrink-0`} value={release} onChange={(e) => setRelease(e.target.value as OnixRelease)}>
          <option value="3.1">ONIX 3.1</option>
          <option value="3.0">ONIX 3.0</option>
        </select>
        <Button isDisabled={!valid || problems.some((p) => p.severity === "error")} onPress={download}>{t("Save and download ONIX…")}</Button>
        <Button variant="primary" isDisabled={!valid} onPress={() => { save(); onClose(); }}>{t("Save")}</Button>
      </div>
    </Dialog>
  );
}

export function BookMetadataDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const scene = useScene((s) => s.scene);
  // What was filled in is not thrown away by a click beside the window, or by Escape: there is Cancel for that.
  const [changed, setChanged] = useState(false);
  if (!scene || !isOpen) return null;
  return (
    <ModalOverlay isDismissable={!changed} isKeyboardDismissDisabled={changed} isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      {/* scroll-pb: the buttons stay at the bottom, over the fields. Without it, Tab took one to a field behind them. */}
      <Modal className="max-h-[90vh] w-full max-w-[680px] scroll-pb-20 overflow-auto max-sm:scroll-pb-28 rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Form onClose={() => onOpenChange(false)} onChanged={setChanged} />
      </Modal>
    </ModalOverlay>
  );
}
