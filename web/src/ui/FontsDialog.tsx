import { useState } from "react";
import { shownError } from "@/i18n/errors";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { uploadAsset } from "@/rpc/assets";
import { missingFamilies } from "@/export/preflight";
import { useScene } from "@/store/store";
import { makeDeleteFontOp } from "@/tools/ops";
import { Button, cls, EmptyState, IconButton } from "@/ui/ds";
import { addFontOp, guessFontFromFilename, isFontFile } from "@/ui/typographyOps";

// THE FONTS DIALOG (document menu → Fonts…): upload a TTF/OTF/WOFF/WOFF2 file and
// say which family, weight and style it is; the text styles that name that family
// then draw with it -- in the editor, in exports and in generated code. The file
// is a content-addressed asset (like an image); the document only stores its hash.

const WEIGHTS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"];
const ACCEPT = ".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2";

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

export function FontsDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const [file, setFile] = useState<File | null>(null);
  const [family, setFamily] = useState("");
  const [weight, setWeight] = useState("400");
  const [italic, setItalic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Counts the fonts added, so that the file field starts empty after each: it went on showing the last file.
  const [added, setAdded] = useState(0);

  const fonts = isOpen && scene ? Object.values(scene.fonts ?? {}).sort((a, b) =>
    a.family.localeCompare(b.family) || Number(a.weight) - Number(b.weight) || a.style.localeCompare(b.style)) : [];

  // A font takes the place of another when it carries its family name: nobody would guess to type "Georgia" over the
  // name of the file, so the families the texts ask for and the document lacks are offered.
  const missing = isOpen && scene && file ? [...missingFamilies(scene).keys()].filter((m) => m.toLowerCase() !== family.trim().toLowerCase()).slice(0, 4) : [];

  const pick = async (f: File | null) => {
    setFile(null);
    setError(null);
    if (!f) return;
    // Said now, and by what the file is: a picture was taken as a font (the server keeps both), and any other file
    // was refused only at the end, with the advice to use a PNG.
    if (!isFontFile(new Uint8Array(await f.arrayBuffer()))) { setError(t("That file is not a font. Use TTF, OTF, WOFF or WOFF2.")); return; }
    setFile(f);
    const guess = guessFontFromFilename(f.name);
    setFamily(guess.family);
    setWeight(guess.weight);
    setItalic(guess.italic);
  };

  const add = async () => {
    const cur = useScene.getState().scene;
    if (!file || !cur) return;
    setBusy(true);
    setError(null);
    try {
      const ref = await uploadAsset(cur.id, file);
      const { op } = addFontOp(family, weight, italic, ref.hash);
      const before = Object.keys(useScene.getState().scene?.fonts ?? {}).length;
      run([op]);
      // The same (family, weight, style) twice is refused by the document: say so instead of doing nothing.
      if (Object.keys(useScene.getState().scene?.fonts ?? {}).length === before) {
        setError(t("a font with this family, weight and style already exists, or the family name has unsupported characters"));
      } else {
        setFile(null);
        setFamily("");
        setAdded((n) => n + 1);
      }
    } catch (e) {
      setError(shownError(e, t("could not upload the font")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[560px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={t("Fonts")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{t("Fonts")}</h2>
          <p className="text-fg-subtle">
            {t("Upload a font file and a text whose font is that family is drawn with it, in the editor, in exports and in the generated code. Only upload fonts you are licensed to embed.")}
          </p>

          {fonts.length === 0 ? (
            <EmptyState icon="plus" title={t("No uploaded fonts")} hint={t("The built-in fonts are always available.")} />
          ) : (
            <ul aria-label={t("Uploaded fonts")} className="flex flex-col gap-1">
              {fonts.map((f) => (
                <li key={f.id} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1">
                  <span className="min-w-0 flex-1 truncate" style={{ fontFamily: `"${f.family}"`, fontWeight: f.weight, fontStyle: f.style }}>{f.family}</span>
                  <span className="text-fg-subtle tabular-nums">{f.weight}{f.style === "italic" ? ` ${t("italic")}` : ""}</span>
                  <IconButton icon="trash" size={24} label={t("Delete {name}", { name: `${f.family} ${f.weight}${f.style === "italic" ? ` ${t("italic")}` : ""}` })}
                    onPress={() => run([makeDeleteFontOp(f.id)])} />
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <input key={added} type="file" aria-label={t("Font file")} accept={ACCEPT} className="text-[12px]"
              onChange={(e) => { void pick(e.target.files?.[0] ?? null); }} />
            {file && (
              <div className="grid grid-cols-[1fr_6rem_auto] items-center gap-2">
                <input aria-label={t("Family name")} className={cls.input} value={family} maxLength={64} onChange={(e) => setFamily(e.target.value)} />
                <select aria-label={t("Weight")} className={cls.select} value={weight} onChange={(e) => setWeight(e.target.value)}>
                  {WEIGHTS.map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={italic} onChange={(e) => setItalic(e.target.checked)} /> {t("Italic")}
                </label>
              </div>
            )}
            {missing.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {missing.map((m) => <Button key={m} onPress={() => setFamily(m)}>{t("Use it for the texts in {font}", { font: m })}</Button>)}
              </div>
            )}
            {error && <p role="alert" className="text-danger">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="primary" isDisabled={!file || busy || family.trim() === ""} onPress={() => void add()}>
                {busy ? t("Uploading…") : t("Add font")}
              </Button>
              <Button onPress={() => onOpenChange(false)}>{t("Done")}</Button>
            </div>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
