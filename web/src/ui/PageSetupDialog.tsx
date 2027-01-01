import { useEffect, useMemo, useState } from "react";
import { useT } from "@/i18n";
import { SideWindow } from "@/shared/components/molecules/SideWindow";
import { FoldedGroup } from "@/shared/components/molecules/FoldedGroup";
import { useScene } from "@/store/store";
import { useSheetPreview } from "@/store/sheetPreview";
import { isValidPageSetup, PAGE_PRESETS, setupOf } from "@/store/docSettings";
import { makeSetDocSettingsOp, makeUpdatePageOp } from "@/tools/ops";
import { sayWhatLeftTheSheet } from "@/tools/sheetFit";
import type { GuideLite, NumberStyle, PageLite, SceneState } from "@/store/types";
import { Button, cls } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";

// THE PAGE SETUP DIALOG (page list → Page setup…): the sheet of a page -- size, margins, columns, bleed --
// and the document's baseline grid. A page with a size is paper: the editor draws it with its margins,
// columns and bleed, objects snap to those guides, and PDF / EPUB export it as that sheet. Size 0 is the
// unbounded canvas page everything used to be. It stands beside the page, which shows what is being tried
// (store/sheetPreview.ts); nothing changes in the document until "Apply". See docs/publishing.md.

type Setup = Required<Pick<PageLite, "width" | "height" | "marginTop" | "marginRight" | "marginBottom" | "marginLeft" | "columns" | "gutter" | "bleed" | "slug">>;
// What belongs to ONE page only: its numbering section and its ruler guides.
interface Structure { sectionStart: boolean; numberStart: number; numberStyle: NumberStyle | ""; vguides: string; hguides: string }

const toSetup = (p: PageLite | undefined): Setup => ({
  width: p?.width ?? 0, height: p?.height ?? 0,
  marginTop: p?.marginTop ?? 0, marginRight: p?.marginRight ?? 0, marginBottom: p?.marginBottom ?? 0, marginLeft: p?.marginLeft ?? 0,
  columns: p?.columns ?? 0, gutter: p?.gutter ?? 0, bleed: p?.bleed ?? 0, slug: p?.slug ?? 0,
});

const guideText = (p: PageLite | undefined, vertical: boolean) => (p?.guides ?? []).filter((g) => g.vertical === vertical).map((g) => g.position).join(", ");
const toStructure = (p: PageLite | undefined): Structure => ({
  sectionStart: p?.sectionStart === true, numberStart: p?.numberStart ?? 0, numberStyle: p?.numberStyle ?? "",
  vguides: guideText(p, true), hguides: guideText(p, false),
});
/** "40, 120.5" -> [40, 120.5]; anything that is not a number is left out. */
const parseGuides = (text: string, vertical: boolean): GuideLite[] =>
  text.split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite).map((position) => ({ vertical, position }));

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

/** The preset whose size (either orientation) matches, or "custom". */
function presetOf(w: number, h: number): string {
  const hit = PAGE_PRESETS.find((p) => (p.width === w && p.height === h) || (p.width === h && p.height === w));
  return hit ? hit.id : "custom";
}

export function PageSetupDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const scene = useScene((s) => s.scene);
  const currentPageId = useScene((s) => s.currentPageId);
  const page = scene?.pages.find((p) => p.id === currentPageId) ?? scene?.pages[0];
  if (!isOpen || !scene || !page) return null;
  // Another page on screen: the fields start from that one.
  return <PageSetup key={page.id} scene={scene} page={page} onClose={() => onOpenChange(false)} />;
}

function PageSetup({ scene, page, onClose }: { scene: SceneState; page: PageLite; onClose: () => void }) {
  const { t, tx } = useT();
  const [setup, setSetup] = useState<Setup>(() => toSetup(page));
  const [baselineIncrement, setBaselineIncrement] = useState(scene.settings?.baselineIncrement ?? 0);
  const [baselineStart, setBaselineStart] = useState(scene.settings?.baselineStart ?? 0);
  const [facing, setFacing] = useState(scene.settings?.facingPages === true);
  const [structure, setStructure] = useState<Structure>(() => toStructure(page));
  const [scope, setScope] = useState<"page" | "all">("page");

  // Which groups open is decided by what the page holds.
  const held = toStructure(page);
  const guides = [...parseGuides(structure.vguides, true), ...parseGuides(structure.hguides, false)];
  // For the other pages, what was CHANGED here: a book's cover has no margins, and choosing A5 for every page from it
  // used to take the chapters' margins away. With nothing changed, they take this page's setup as it is.
  const shown = toSetup(page);
  const changed = (Object.keys(setup) as (keyof Setup)[]).filter((k) => setup[k] !== shown[k]);
  const setupFor = (p: PageLite): Setup =>
    p.id === page.id || changed.length === 0 ? setup : { ...toSetup(p), ...Object.fromEntries(changed.map((k) => [k, setup[k]])) };
  const valid = isValidPageSetup({ ...setup, numberStart: structure.numberStart, guides });
  const tight = scope === "all" ? scene.pages.filter((p) => p.id !== page.id && !isValidPageSetup(setupFor(p))) : [];
  const preset = presetOf(setup.width, setup.height);
  const landscape = setup.width > setup.height;
  const set = (patch: Partial<Setup>) => setSetup((s) => ({ ...s, ...patch }));

  const fits = valid && tight.length === 0;

  /** What "Apply" makes of a page. */
  const applied = (p: PageLite): PageLite => {
    const next: PageLite = { ...p, ...clearSetup(), ...setupOf({ id: p.id, name: p.name, ...setupFor(p) }) };
    if (p.id !== page.id || p.isMaster) return next;
    // The numbering section and the guides are the page on screen's alone.
    return {
      ...next, sectionStart: structure.sectionStart || undefined, numberStart: structure.numberStart || undefined,
      numberStyle: structure.numberStyle || undefined, guides: guides.length > 0 ? guides : undefined,
    };
  };
  const cur = scene.settings ?? {};
  const gridChanged = baselineIncrement !== (cur.baselineIncrement ?? 0) || baselineStart !== (cur.baselineStart ?? 0) || facing !== (cur.facingPages === true);
  const settings = gridChanged
    ? { ...cur, baselineIncrement: baselineIncrement || undefined, baselineStart: baselineStart || undefined, facingPages: facing || undefined }
    : scene.settings;

  // The sheet on screen follows the fields. What does not fit is not drawn: the document's own is, and the message says why.
  const tried = useMemo(
    () => (fits ? { pages: scene.pages.map((p) => (scope === "all" || p.id === page.id ? applied(p) : p)), settings } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene.pages, scene.settings, setup, structure, baselineIncrement, baselineStart, facing, scope, fits],
  );
  useEffect(() => { useSheetPreview.setState({ shown: tried }); }, [tried]);
  useEffect(() => () => useSheetPreview.setState({ shown: null }), []);

  function apply() {
    if (!fits) return;
    const ops = (scope === "all" ? scene.pages : [page]).map((p) => makeUpdatePageOp(applied(p)));
    if (gridChanged) ops.push(makeSetDocSettingsOp(settings!));
    run(ops);
    sayWhatLeftTheSheet(scene);
    onClose();
  }

  return (
    <SideWindow label={t("Page setup")} width={400} className="flex max-h-[60vh] flex-col overflow-hidden sm:max-h-[85vh]" onClose={onClose}>
      <h2 className="px-4 pb-3 pt-4 text-[14px] font-semibold">{t("Page setup · {name}", { name: page.name || t("Page") })}</h2>
      <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 pb-3">
      {/* What a sheet is, only for who does not have one yet: to everyone else it stood before the size they came for. */}
      {setup.width === 0 && setup.height === 0 && <p className="text-fg-subtle">{t("Give the page a size and it becomes a sheet of paper, with margins, columns and bleed: PDF and EPUB export it as that sheet.")}</p>}

      <div className="grid grid-cols-[1fr_auto] items-center gap-2">
        <select aria-label={t("Page size")} className={cls.select} value={preset}
          onChange={(e) => {
            const p = PAGE_PRESETS.find((x) => x.id === e.target.value);
            if (e.target.value === "none") set({ width: 0, height: 0 });
            else if (p) set(landscape ? { width: p.height, height: p.width } : { width: p.width, height: p.height });
          }}>
          <option value="none">{t("No size (unbounded canvas)")}</option>
          {preset === "custom" && setup.width > 0 && <option value="custom">{t("Custom")}</option>}
          {PAGE_PRESETS.map((p) => <option key={p.id} value={p.id}>{tx(p.name)} ({p.width} × {p.height})</option>)}
        </select>
        <Button aria-pressed={landscape} isDisabled={setup.width === 0 || setup.height === 0} onPress={() => set({ width: setup.height, height: setup.width })}>
          {landscape ? t("Landscape") : t("Portrait")}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Width" minValue={0} value={setup.width} onCommit={(v) => set({ width: v })} />
        <NumberField label="Height" minValue={0} value={setup.height} onCommit={(v) => set({ height: v })} />
      </div>
      <p className="-mt-1.5 text-[11px] text-fg-subtle">{t("Measures are in points (72 to an inch).")}</p>

      <span className={cls.label}>{t("Margins")}</span>
      {/* The label sits inside each field: two per row leave room for a long word ("Spaltenabstand") and its number. */}
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Top" minValue={0} value={setup.marginTop} onCommit={(v) => set({ marginTop: v })} />
        <NumberField label={facing ? "Outside" : "Right"} minValue={0} value={setup.marginRight} onCommit={(v) => set({ marginRight: v })} />
        <NumberField label="Bottom" minValue={0} value={setup.marginBottom} onCommit={(v) => set({ marginBottom: v })} />
        <NumberField label={facing ? "Inside" : "Left"} minValue={0} value={setup.marginLeft} onCommit={(v) => set({ marginLeft: v })} />
      </div>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={facing} onChange={(e) => setFacing(e.target.checked)} /> {t("Facing pages (odd pages on the right, inside and outside margins)")}
      </label>

      <span className={cls.label}>{t("Columns and bleed")}</span>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Columns" minValue={0} value={setup.columns} onCommit={(v) => set({ columns: Math.round(v) })} />
        <NumberField label="Gutter" minValue={0} value={setup.gutter} onCommit={(v) => set({ gutter: v })} />
        <NumberField label="Bleed" minValue={0} value={setup.bleed} onCommit={(v) => set({ bleed: v })} />
        <NumberField label="Slug" minValue={0} value={setup.slug} onCommit={(v) => set({ slug: v })} />
      </div>

      <div role="radiogroup" aria-label={t("Apply to")} className="flex gap-4">
        {([["page", t("This page")], ["all", t("All {n} pages (masters too)", { n: scene.pages.length })]] as const).map(([id, label]) => (
          <label key={id} className="flex items-center gap-1.5">
            <input type="radio" name="scope" checked={scope === id} onChange={() => setScope(id)} /> {label}
          </label>
        ))}
      </div>

      {scope === "all" && (
        <p className="text-[12px] text-fg-subtle">{changed.length > 0
          ? t("The other pages take only the values you changed here.")
          : t("The other pages take the size, margins, columns and bleed shown here.")}</p>
      )}

      {/* What a page needs now and then: folded, and open for one that has it. */}
      <div className="flex flex-col gap-1">
      {!page.isMaster && (
        <FoldedGroup key={`${page.id}:numbers`} title={t("Numbering (this page)")} inUse={held.sectionStart || held.numberStart > 0 || held.numberStyle !== ""}>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={structure.sectionStart} onChange={(e) => setStructure((x) => ({ ...x, sectionStart: e.target.checked }))} /> {t("Start a new section here")}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Start at" minValue={0} value={structure.numberStart} onCommit={(v) => setStructure((x) => ({ ...x, numberStart: Math.round(v) }))} />
            <select aria-label={t("Number style")} className={cls.select} value={structure.numberStyle}
              onChange={(e) => setStructure((x) => ({ ...x, numberStyle: e.target.value as NumberStyle | "" }))}>
              <option value="">1, 2, 3</option><option value="i">i, ii, iii</option><option value="I">I, II, III</option>
              <option value="a">a, b, c</option><option value="A">A, B, C</option>
            </select>
          </div>
        </FoldedGroup>
      )}
      <FoldedGroup key={`${page.id}:guides`} title={t("Guides (this page; in points, comma separated)")} inUse={held.vguides !== "" || held.hguides !== ""}>
      <div className="grid grid-cols-2 gap-2">
        <input aria-label={t("Vertical guides")} placeholder={t("Vertical: 40, 300")} className={cls.code} value={structure.vguides} onChange={(e) => setStructure((x) => ({ ...x, vguides: e.target.value }))} />
        <input aria-label={t("Horizontal guides")} placeholder={t("Horizontal: 80")} className={cls.code} value={structure.hguides} onChange={(e) => setStructure((x) => ({ ...x, hguides: e.target.value }))} />
      </div>
      </FoldedGroup>
      <FoldedGroup title={t("Baseline grid (the whole document)")} inUse={(scene.settings?.baselineIncrement ?? 0) > 0}>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Every" minValue={0} value={baselineIncrement} onCommit={setBaselineIncrement} />
        <NumberField label="Start" minValue={0} value={baselineStart} onCommit={setBaselineStart} />
      </div>
      </FoldedGroup>
      </div>
      </div>

      {/* Always in view, and with them why "Apply" is off. */}
      <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
      {valid && tight.length > 0 && <p role="alert" className="text-danger">{t("These values leave no room on: {names}.", { names: tight.map((p) => p.name).join(", ") })}</p>}
      {!valid && <p role="alert" className="text-danger">{t("These values do not fit: margins must leave room on the sheet, and columns with their gutters must fit between the margins.")}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onPress={onClose}>{t("Cancel")}</Button>
        <Button variant="primary" isDisabled={!fits} onPress={apply}>{t("Apply")}</Button>
      </div>
      </div>
    </SideWindow>
  );
}

// The setup fields of a page, all unset: spread first so a field the dialog sets to 0 really goes away.
function clearSetup(): Partial<PageLite> {
  return { width: undefined, height: undefined, marginTop: undefined, marginRight: undefined, marginBottom: undefined, marginLeft: undefined, columns: undefined, gutter: undefined, bleed: undefined, slug: undefined };
}
