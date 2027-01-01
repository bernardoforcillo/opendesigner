import { panelShows } from "@/verticals";
import { verticalOf } from "@/store/docSettings";
import type { ReactNode } from "react";
import { useT, type MessageKey } from "@/i18n";
import { leaveTyped } from "@/shared/hooks/leaveField";
import { useStylesDialog } from "@/store/dialogs";
import { useScene } from "@/store/store";
import type { NodeLite, TextStyleLite } from "@/store/types";
import { Button, IconButton, cls } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";
import { DEFAULT_LINE_HEIGHT, stretchOf } from "@/renderer/text";
import {
  applyStyleOps, characterStyleOf, createStyleOps, effectiveStyle, familyChoices, formatOps, paragraphStyleIds, styleAligns, styledParagraphs, storyHeads, paragraphStyleOf, sharedStyleOf, styleOps,
} from "@/ui/typographyOps";
import { withTextBoxes } from "@/ui/textBox";
import { featureValue, withFeature } from "@/ui/fontFeatures";
import { isValidFontFeatures } from "@/store/typography";
import { makeDeleteTextStyleDefOp } from "@/tools/ops";

// THE TYPOGRAPHY CONTROLS of the properties panel's Text section: font family
// (built-in stacks and the document's uploaded fonts), italic, line height and the
// shared text style. Size, weight and alignment stay in PropertiesPanel.
//
// Every choice is ONE gesture = one undo step. Editing a value of a text that has a
// shared style detaches it first (typographyOps.styleOps): the node keeps what it
// was drawn with, because a value the shared style overrides would change nothing.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  const all = store.scene ? withTextBoxes(store.scene, ops) : ops;
  store.beginGesture();
  store.endGesture(all);
}

const MIXED = "__mixed";

function same<T>(values: readonly T[]): T | typeof MIXED {
  return values.every((v) => Object.is(v, values[0])) ? values[0] : MIXED;
}

/** A menu with its name beside it: "Auto" alone did not say of what. The menu carries the name for a screen reader. */
function Row({ name, children }: { name: MessageKey; children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="w-20 shrink-0 text-[11px] leading-tight text-fg-subtle">{t(name)}</span>
      {children}
    </div>
  );
}

/**
 * The font first, then its size and weight, as every program for texts and for pages has them. `size`, `weight` and `align` are the
 * panel's own fields (they scrub, and hold for a mixed selection), put in their place here.
 */
export function TypographyControls({ size, weight, align }: { size?: ReactNode; weight?: ReactNode; align?: ReactNode } = {}) {
  const scene = useScene((s) => s.scene);
  const selected = useScene((s) => s.selection);
  const { t } = useT();
  if (!scene || selected.length === 0) return null;
  const selection = storyHeads(scene, selected);
  const nodes = selection.map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => n !== undefined);
  if (nodes.length === 0 || nodes.length !== selection.length || nodes.some((n) => n.kind !== "text" || !n.text)) return null;
  const styles = nodes.map((n) => effectiveStyle(scene, n)).filter((s): s is TextStyleLite => s !== undefined);
  if (styles.length !== nodes.length) return null;

  const choices = familyChoices(scene);
  const family = same(styles.map((s) => s.fontFamily === "" ? choices[0].value : s.fontFamily));
  const italic = same(styles.map((s) => s.italic === true));
  const lineHeight = same(styles.map((s) => (s.lineHeight > 0 ? s.lineHeight : DEFAULT_LINE_HEIGHT)));
  // Small caps have their own button: here is the rest of the case.
  const textCase = same(styles.map((s) => (s.textCase === "smallCaps" ? "" : s.textCase ?? "")));
  const list = same(styles.map((s) => s.listKind ?? ""));
  const valign = same(styles.map((s) => s.verticalAlign ?? ""));
  const direction = same(styles.map((s) => s.direction ?? ""));
  const writing = same(styles.map((s) => s.writingMode ?? ""));
  const indent = same(styles.map((s) => s.indent ?? 0));
  const inset = same(styles.map((s) => s.inset ?? 0));
  const features = same(styles.map((s) => s.fontFeatures ?? ""));
  const ligatures = same(styles.map((s) => featureValue(s.fontFeatures, "liga") !== 0));
  const tabular = same(styles.map((s) => featureValue(s.fontFeatures, "tnum") === 1));
  // Applies the toggled feature to each node's own feature string (they may differ).
  const toggleFeature = (tag: string, value: number | null) => {
    run(selection.flatMap((id) => {
      const n = scene.nodes.at(id);
      const cur = n ? effectiveStyle(scene, n)?.fontFeatures : undefined;
      return styleOps(scene, [id], { fontFeatures: withFeature(cur, tag, value) });
    }));
  };
  // The document can say small caps, superscript, subscript and the width of the letters in two fields each (docs/typography.md). There is one control
  // for each: it reads both, and writes one and clears the other. With both set the page shrank the text twice.
  const setSmallCaps = (on: boolean) => run(selection.flatMap((id) => {
    const n = scene.nodes.at(id);
    const cur = n ? effectiveStyle(scene, n)?.textCase : undefined;
    return styleOps(scene, [id], { smallCaps: on ? true : undefined, textCase: cur === "smallCaps" ? undefined : cur });
  }));
  const setPosition = (to: "super" | "sub") => run(styleOps(scene, selection, { script: position === to ? undefined : to, textScript: undefined }));
  const shared = sharedStyleOf(scene, selection);
  const allStyles = Object.values(scene.textStyles).sort((a, b) => a.name.localeCompare(b.name));
  // The node-wide "Text style" and the paragraph styles are the same kind; character styles are separate.
  const styleList = allStyles.filter((d) => d.kind !== "character");
  const characterList = allStyles.filter((d) => d.kind === "character");
  const underline = same(styles.map((s) => s.underline === true));
  const strike = same(styles.map((s) => s.strikethrough === true));
  const tracking = same(styles.map((s) => s.letterSpacing ?? 0));
  const smallCaps = same(styles.map((s) => s.smallCaps === true || s.textCase === "smallCaps"));
  const position = same(styles.map((s) => s.script ?? s.textScript ?? ""));
  const hscale = same(styles.map((s) => Math.round(stretchOf(s) * 100)));
  const noKerning = same(styles.map((s) => s.noKerning === true));
  // Any of the less common settings is in force (or mixed) on the selection.
  const advancedInUse = smallCaps !== false || position !== "" || noKerning !== false || hscale !== 100
    || textCase !== "" || list !== "" || valign !== "" || direction !== "" || writing !== ""
    || indent !== 0 || inset !== 0 || features !== "";
  const paragraphValue = paragraphStyleOf(scene, selection);
  const characterValue = characterStyleOf(scene, selection);
  const single = nodes.length === 1 ? nodes[0] : null;
  // On a whole text a text style and a paragraph style do the same, and choose from the same list: one is offered.
  // A book speaks of paragraphs and characters, a screen of text styles; what is in use always shows.
  const book = panelShows(verticalOf(scene), "text-thread");
  const inUse = paragraphValue !== "" || characterValue !== "" || nodes.some((n) => (n.text?.runs?.length ?? 0) > 0);
  const showText = !book || shared !== null;
  const showRich = (book && allStyles.length > 0) || inUse;
  // A family that is neither built in nor uploaded (set by an agent or imported): still shown, so it is not lost.
  const known = family === MIXED || choices.some((c) => c.value === family);

  // Every paragraph has a style, and the style decides: its fields here wrote a size nobody read.
  const ruled = styledParagraphs(scene, selection) !== null;
  const menu = showText && (styleList.length > 0 || shared !== null);
  const newStyle = single && !single.textStyleId && !ruled ? () => {
    const made = createStyleOps(scene, single, t("Style {n}", { n: styleList.length + 1 }));
    if (made) run(book ? [made.ops[0], ...formatOps(scene, [single.id], { paragraph: made.id })] : made.ops);
  } : null;
  const richSelects = showRich && (
          <>
            <Row name="Paragraph style"><select aria-label={t("Paragraph style")} className={cls.select}
              value={paragraphValue === undefined ? MIXED : paragraphValue}
              onChange={(e) => run(formatOps(scene, selection, { paragraph: e.target.value }))}>
              {paragraphValue === undefined && <option value={MIXED} disabled>{t("Mixed")}</option>}
              <option value="">{t("No paragraph style")}</option>
              {styleList.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select></Row>
            {(characterList.length > 0 || characterValue !== "") && <Row name="Character style"><select aria-label={t("Character style")} className={cls.select}
              value={characterValue === undefined ? MIXED : characterValue}
              onChange={(e) => run(formatOps(scene, selection, { character: e.target.value }))}>
              {characterValue === undefined && <option value={MIXED} disabled>{t("Mixed")}</option>}
              <option value="">{t("No character style")}</option>
              {characterList.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select></Row>}
          </>
  );

  return (
    <div className="flex flex-col gap-2">
      {ruled && (
        <div className="flex flex-col gap-1.5">
          {richSelects}
          <p className="text-[11px] text-fg-subtle">{t("The paragraph style decides the font, the size and the spacing.")}</p>
          <Button onPress={() => useStylesDialog.getState().edit(paragraphValue || paragraphStyleIds(scene, selection)[0])}>{t("Edit styles…")}</Button>
        </div>
      )}
      {!ruled && <select aria-label={t("Font")} className={cls.select} value={family}
        onChange={(e) => run(styleOps(scene, selection, { fontFamily: e.target.value }))}>
        {family === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
        {!known && <option value={family}>{String(family)}</option>}
        {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>}
      {/* What nearly every text needs stays in view: font, emphasis, tracking and line height. */}
      <div className="flex items-center gap-1.5">
        {size && !ruled && <div className="min-w-0 flex-1">{size}</div>}
        <Button aria-label={t("Italic")} aria-pressed={italic === true} variant={italic === true ? "primary" : "secondary"}
          onPress={() => run(styleOps(scene, selection, { italic: italic !== true }))}>
          <span className="italic">I</span>
        </Button>
          <Button aria-label={t("Underline")} aria-pressed={underline === true} variant={underline === true ? "primary" : "secondary"}
            onPress={() => run(styleOps(scene, selection, { underline: underline !== true }))}>
            <span className="underline">U</span>
          </Button>
          <Button aria-label={t("Strikethrough")} aria-pressed={strike === true} variant={strike === true ? "primary" : "secondary"}
            onPress={() => run(styleOps(scene, selection, { strikethrough: strike !== true }))}>
            <span className="line-through">S</span>
          </Button>
      </div>
      {!ruled && weight}
      {(!ruled || !styleAligns(scene, selection)) && align}
      {!ruled && <div className="grid grid-cols-2 gap-1.5">
        <NumberField
          label="Tracking" suffix="px"
          value={tracking === MIXED ? NaN : tracking}
          placeholder={tracking === MIXED ? t("Mixed") : undefined}
          onCommit={(v) => run(styleOps(scene, selection, { letterSpacing: v === 0 ? undefined : v }))}
        />
        <NumberField
          label="Line" minValue={0.5} suffix="×"
          value={lineHeight === MIXED ? NaN : lineHeight}
          placeholder={lineHeight === MIXED ? t("Mixed") : undefined}
          onCommit={(v) => run(styleOps(scene, selection, { lineHeight: v }))}
        />
      </div>}
      {/* Everything else a typesetter reaches for now and then. Open from the start when the text already uses
          one of these, so a setting in force is never hidden. */}
      <details className="group" open={advancedInUse || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md py-1 text-[12px] text-fg-muted outline-none hover:text-fg focus-visible:shadow-[var(--ring)] [&::-webkit-details-marker]:hidden">
          <span className="inline-block transition-transform group-open:rotate-90">›</span> {t("More type options")}
        </summary>
        <div className="mt-1.5 flex flex-col gap-2">
        <div className="flex gap-1.5">
          <Button aria-label={t("Small caps")} aria-pressed={smallCaps === true} variant={smallCaps === true ? "primary" : "secondary"}
            onPress={() => setSmallCaps(smallCaps !== true)}>
            <span className="text-[10px] font-semibold">Aa</span>
          </Button>
          <Button aria-label={t("Superscript")} aria-pressed={position === "super"} variant={position === "super" ? "primary" : "secondary"}
            onPress={() => setPosition("super")}>
            <span>x<sup className="text-[9px]">2</sup></span>
          </Button>
          <Button aria-label={t("Subscript")} aria-pressed={position === "sub"} variant={position === "sub" ? "primary" : "secondary"}
            onPress={() => setPosition("sub")}>
            <span>x<sub className="text-[9px]">2</sub></span>
          </Button>
          <Button aria-label={t("Kerning off")} aria-pressed={noKerning === true} variant={noKerning === true ? "primary" : "secondary"}
            onPress={() => run(styleOps(scene, selection, { noKerning: noKerning !== true ? true : undefined }))}>
            <span className="text-[10px]">AV</span>
          </Button>
        </div>
        <NumberField
          label="Width" minValue={10} suffix="%"
          value={hscale === MIXED ? NaN : hscale}
          placeholder={hscale === MIXED ? t("Mixed") : undefined}
          onCommit={(v) => run(styleOps(scene, selection, { horizontalScale: v === 100 ? undefined : Math.min(1000, v) / 100, textScale: undefined }))}
        />
      <div className="flex flex-col gap-1.5">
        <Row name="Text case">
          <select aria-label={t("Text case")} className={cls.select} value={textCase}
            onChange={(e) => run(styleOps(scene, selection, { textCase: e.target.value === "" ? undefined : e.target.value as TextStyleLite["textCase"] }))}>
            {textCase === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
            <option value="">{t("As typed")}</option>
            <option value="upper">{t("UPPER")}</option>
            <option value="lower">{t("lower")}</option>
            <option value="title">{t("Title Case")}</option>
          </select>
        </Row>
        <Row name="List">
          <select aria-label={t("List")} className={cls.select} value={list}
            onChange={(e) => run(styleOps(scene, selection, { listKind: e.target.value === "" ? undefined : e.target.value as TextStyleLite["listKind"] }))}>
            {list === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
            <option value="">{t("No list")}</option>
            <option value="bullet">{t("Bulleted")}</option>
            <option value="numbered">{t("Numbered")}</option>
          </select>
        </Row>
        <Row name="Vertical align">
          <select aria-label={t("Vertical align")} className={cls.select} value={valign}
            onChange={(e) => run(styleOps(scene, selection, { verticalAlign: e.target.value === "" ? undefined : e.target.value as TextStyleLite["verticalAlign"] }))}>
            {valign === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
            <option value="">{t("Align top")}</option>
            <option value="middle">{t("Align middle")}</option>
            <option value="bottom">{t("Align bottom")}</option>
          </select>
        </Row>
        <Row name="Direction">
          <select aria-label={t("Direction")} className={cls.select} value={direction}
            onChange={(e) => run(styleOps(scene, selection, { direction: e.target.value === "" ? undefined : e.target.value as TextStyleLite["direction"] }))}>
            {direction === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
            <option value="">{t("Auto")}</option>
            <option value="ltr">{t("Left to right")}</option>
            <option value="rtl">{t("Right to left")}</option>
          </select>
        </Row>
        <Row name="Writing mode">
          <select aria-label={t("Writing mode")} className={cls.select} value={writing}
            onChange={(e) => run(styleOps(scene, selection, { writingMode: e.target.value === "" ? undefined : e.target.value as TextStyleLite["writingMode"] }))}>
            {writing === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
            <option value="">{t("Horizontal")}</option>
            <option value="vertical">{t("Vertical")}</option>
          </select>
        </Row>
        <NumberField label="Indent" minValue={0} value={indent === MIXED ? NaN : indent}
          placeholder={indent === MIXED ? t("Mixed") : undefined}
          onCommit={(v) => run(styleOps(scene, selection, { indent: v > 0 ? v : undefined }))} />
        <NumberField label="Inset" minValue={0} value={inset === MIXED ? NaN : inset}
          placeholder={inset === MIXED ? t("Mixed") : undefined}
          onCommit={(v) => run(styleOps(scene, selection, { inset: v > 0 ? v : undefined }))} />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex gap-1.5">
          <Button aria-label={t("Ligatures")} aria-pressed={ligatures === true} variant={ligatures === true ? "primary" : "secondary"}
            onPress={() => toggleFeature("liga", ligatures === true ? 0 : null)}>fi</Button>
          <Button aria-label={t("Tabular figures")} aria-pressed={tabular === true} variant={tabular === true ? "primary" : "secondary"}
            onPress={() => toggleFeature("tnum", tabular === true ? null : 1)}>123</Button>
        </div>
        <input aria-label={t("OpenType features")} className={cls.input} placeholder={'"ss01", "cv05" 1'}
          key={String(features)} defaultValue={features === MIXED ? "" : features}
          onBlur={(e) => {
            const v = e.target.value.trim();
            const cur = features === MIXED ? "" : String(features);
            if (v === cur || !isValidFontFeatures(v)) { e.target.value = cur; return; }
            run(styleOps(scene, selection, { fontFeatures: v === "" ? undefined : v }));
          }}
          onKeyDown={leaveTyped} />
      </div>
        </div>
      </details>
      <div className="flex flex-col gap-1.5 empty:hidden">
        {/* One row for the style: the menu once there is a style to choose, and a + beside it to make one from this text. */}
        {menu && <div className="flex items-center gap-1">
          <select aria-label={t("Text style")} className={`${cls.select} min-w-0 flex-1`}
          value={shared === undefined ? MIXED : (shared ?? "")}
          onChange={(e) => run(applyStyleOps(scene, selection, e.target.value === "" ? null : e.target.value))}>
          {shared === undefined && <option value={MIXED} disabled>{t("Mixed")}</option>}
          <option value="">{t("No text style")}</option>
          {styleList.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
          {newStyle && <IconButton icon="plus" label="New style from this" onPress={newStyle} />}
        </div>}
        {!ruled && richSelects}
        <div className="flex flex-wrap gap-1.5 empty:hidden">
          {!menu && newStyle && <Button onPress={newStyle}>New style from this</Button>}
          {single && single.textStyleId && scene.textStyles[single.textStyleId] && (
            <>
              {/* "Update style" stood here and could never do anything: any change to the text detaches it first. */}
              <Button onPress={() => useStylesDialog.getState().edit(single.textStyleId!)}>{t("Edit styles…")}</Button>
              <Button variant="danger" onPress={() => run([makeDeleteTextStyleDefOp(single.textStyleId!)])}>Delete style</Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
