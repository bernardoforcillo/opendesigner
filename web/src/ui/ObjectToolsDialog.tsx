import { useState } from "react";
import { calc } from "@/shared/calc";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useScene } from "@/store/store";
import { changeObjectsOps, clipWithShapeOps, exportSnippet, findObjects, fitOps, gapOps, placeSnippetOps, qrOps, releaseClipOps, stepRepeatOps, type FitMode } from "@/tools/objectTools";
import { drawTarget } from "@/tools/drawParent";
import { freeCenter } from "@/tools/imageDrop";
import { viewportCenter } from "@/tools/svgImport";
import { selectionWorldBounds } from "@/renderer/overlayRenderer";
import { shownError } from "@/i18n/errors";
import { QR_LEVELS, qrMatrix, type QrLevel } from "@/tools/qrcode";
import { Button, cls } from "@/ui/ds";
import { FoldedGroup } from "@/shared/components/molecules/FoldedGroup";

// OBJECT TOOLS (object menu): Step and Repeat, the Gap tool, frame fitting, clipping paths, QR codes, find/change on objects and
// snippets. They work on the selection; every action is one undo step and says what it did (or why it could not) in the status line.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

const hex = (v: string): { r: number; g: number; b: number; a: number } | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: 1 };
};

function Form({ onDone }: { onDone: () => void }) {
  const { t, tn, tx } = useT();
  const [count, setCount] = useState("3");
  // Beside the original, with some air: 20 whatever the width put the copies on top of each other.
  const [dx, setDx] = useState(() => {
    const { scene: s, selection: ids } = useScene.getState();
    return String(Math.ceil((s && selectionWorldBounds(s, ids)?.width) ?? 0) + 20);
  });
  const [dy, setDy] = useState("0");
  const [gap, setGap] = useState("12");
  const [axis, setAxis] = useState<"x" | "y">("x");
  const [qrText, setQrText] = useState("");
  const [qrLevel, setQrLevel] = useState<QrLevel>("M");
  const [qrSize, setQrSize] = useState("128");
  const [kind, setKind] = useState("");
  const [nameRe, setNameRe] = useState("");
  const [fromFill, setFromFill] = useState("");
  const [toFill, setToFill] = useState("");
  const [snippet, setSnippet] = useState("");
  const [status, setStatus] = useState("");
  const [onSelection] = useState(() => useScene.getState().selection.length > 0);
  const scene = () => useScene.getState().scene!;
  const selection = () => useScene.getState().selection;
  const reply = (r: string | unknown, ok: string) => setStatus(typeof r === "string" ? tx(r) : ok);
  const num = (v: string) => calc(v) ?? NaN;

  const pageId = () => useScene.getState().currentPageId ?? scene().pages.find((p) => !p.isMaster)?.id ?? scene().pages[0]!.id;
  const query = () => {
    const q: Parameters<typeof findObjects>[1] = {};
    if (kind) q.kind = kind as never;
    if (nameRe) q.name = nameRe;
    if (fromFill) { const c = hex(fromFill); if (!c) return t("Fill colour must be like #ff0000."); q.fill = c; }
    return q;
  };

  return (
    <Dialog aria-label={t("Object tools")} className="flex min-h-0 flex-col gap-3 outline-none">
      <h2 className="text-[14px] font-semibold">{t("Object tools")}</h2>
      {/* Seven tools that have little to do with one another: a list of them, open on the one that can be used now. */}
      {/* Only the list scrolls: what an action answered, and the way out, stay in view. */}
      <div className="-mx-4 flex min-h-0 flex-col gap-3 overflow-y-auto px-4">
      <FoldedGroup title={t("Step and Repeat")} inUse={onSelection}>
        {/* Wraps: "Desplazamiento X" and "Y" beside "Copias" pushed the button out of the dialog on a phone. */}
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-[5rem] flex-1 flex-col">{t("Copies")}<input aria-label={t("Copies")} className={cls.input} value={count} onChange={(e) => setCount(e.target.value)} /></label>
          <label className="flex min-w-[5rem] flex-1 flex-col">{t("Offset X")}<input aria-label={t("Offset X")} className={cls.input} value={dx} onChange={(e) => setDx(e.target.value)} /></label>
          <label className="flex min-w-[5rem] flex-1 flex-col">{t("Offset Y")}<input aria-label={t("Offset Y")} className={cls.input} value={dy} onChange={(e) => setDy(e.target.value)} /></label>
          <Button onPress={() => {
            const made = stepRepeatOps(scene(), selection(), { count: num(count), dx: num(dx), dy: num(dy) });
            if (typeof made !== "string") { run(made.ops); useScene.getState().setSelection(made.ids); }
            reply(made, t("Copies made."));
          }}>{t("Repeat")}</Button>
        </div>
      </FoldedGroup>

      <FoldedGroup title={t("Gap")} inUse={false}>
        <div className="flex items-end gap-2">
          <label className="flex flex-col">{t("Space")}<input aria-label={t("Gap size")} className={cls.input} value={gap} onChange={(e) => setGap(e.target.value)} /></label>
          <select aria-label={t("Gap direction")} className={cls.select} value={axis} onChange={(e) => setAxis(e.target.value as "x" | "y")}>
            <option value="x">{t("Side by side")}</option><option value="y">{t("Stacked")}</option>
          </select>
          <Button onPress={() => {
            const ops = gapOps(scene(), selection(), axis, num(gap));
            if (typeof ops !== "string") run(ops);
            reply(ops, t("Gap set."));
          }}>{t("Set gap")}</Button>
        </div>
      </FoldedGroup>

      <FoldedGroup title={t("Frame fitting")} inUse={false}>
        <div className="flex flex-wrap gap-2">
          {([["fill", "Fill frame"], ["fit", "Fit content"], ["tile", "Tile"], ["frame-to-content", "Frame to content"], ["frame-to-children", "Frame to children"], ["fit-in-parent", "Fit in parent"]] as [FitMode, string][]).map(([m, label]) => (
            <Button key={m} onPress={() => {
              const id = selection()[0];
              const ops = id ? fitOps(scene(), id, m) : t("Select a layer first.");
              if (typeof ops !== "string") run(ops);
              reply(ops, t("Done."));
            }}>{tx(label)}</Button>
          ))}
        </div>
      </FoldedGroup>

      <FoldedGroup title={t("Clipping path")} inUse={false}>
        <p className="text-fg-subtle">{t("Select the content, then the shape last: the shape's outline clips everything else.")}</p>
        <div className="flex gap-2">
          <Button onPress={() => {
            const sel = selection();
            const shape = sel[sel.length - 1];
            const made = shape ? clipWithShapeOps(scene(), shape, sel.slice(0, -1)) : t("Select the content and the shape.");
            if (typeof made !== "string") { run(made.ops); useScene.getState().setSelection([made.groupId]); }
            reply(made, t("Clipped."));
          }}>{t("Clip to shape")}</Button>
          <Button onPress={() => {
            const id = selection()[0];
            const ops = id ? releaseClipOps(scene(), id) : t("Select the clipping shape.");
            if (typeof ops !== "string") run(ops);
            reply(ops, t("Released."));
          }}>{t("Release")}</Button>
        </div>
      </FoldedGroup>

      <FoldedGroup title={t("QR code")} inUse={!onSelection}>
        <div className="flex flex-wrap items-end gap-2">
          {/* The text is what the row is for: it takes the width, and the level picker only what it needs. The picker
              is as wide as it likes by default, which left the text field 25px and its label on three lines. On a
              phone the text takes a row of its own and the rest wraps under it. */}
          <label className="flex min-w-[12rem] flex-1 flex-col">{t("Text or URL")}<input aria-label={t("QR text")} className={cls.input} value={qrText} onChange={(e) => setQrText(e.target.value)} /></label>
          <select aria-label={t("QR level")} className={`${cls.select} !w-28 shrink-0`} value={qrLevel} onChange={(e) => setQrLevel(e.target.value as QrLevel)}>
            {QR_LEVELS.map((l) => <option key={l} value={l}>{t("Level {level}", { level: l })}</option>)}
          </select>
          <label className="flex w-20 flex-col">{t("Size")}<input aria-label={t("QR size")} className={cls.input} value={qrSize} onChange={(e) => setQrSize(e.target.value)} /></label>
          <Button isDisabled={qrText === ""} onPress={() => {
            try { qrMatrix(qrText, qrLevel); } catch (e) { return setStatus(shownError(e)); }
            // In the middle of what is on screen, and in the screen that is there: it used to land at the page's
            // corner, out of sight, on top of whatever was there.
            const size = num(qrSize), at = freeCenter(viewportCenter());
            const target = drawTarget(scene(), pageId(), at, { x: Math.round(at.x - size / 2), y: Math.round(at.y - size / 2), width: size, height: size });
            const made = qrOps(scene(), { text: qrText, level: qrLevel, size, x: target.x, y: target.y, parentId: target.parentId });
            if (typeof made !== "string") { run(made.ops); useScene.getState().setSelection([made.groupId]); }
            reply(made, t("QR code added."));
          }}>{t("Add")}</Button>
        </div>
      </FoldedGroup>

      <FoldedGroup title={t("Find and change objects")} inUse={false}>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label={t("Object kind")} className={`${cls.select} col-span-2`} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t("Any kind")}</option>
            {["rect", "ellipse", "text", "image", "vector", "group", "frame"].map((k) => <option key={k} value={k}>{tx(k)}</option>)}
          </select>
          <input aria-label={t("Name matches")} className={cls.input} placeholder={t("Name (regex)")} value={nameRe} onChange={(e) => setNameRe(e.target.value)} />
          <input aria-label={t("Fill colour")} className={cls.input} placeholder={t("Fill #rrggbb")} value={fromFill} onChange={(e) => setFromFill(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Button onPress={() => {
            const q = query();
            const found = typeof q === "string" ? q : findObjects(scene(), q);
            if (typeof found !== "string") useScene.getState().setSelection(found.map((n) => n.id));
            reply(found, tn("{n} found and selected.", (found as unknown[]).length));
          }}>{t("Find")}</Button>
          <input aria-label={t("Change fill to")} className={`${cls.input} flex-1 basis-52`} placeholder={t("New fill #rrggbb")} value={toFill} onChange={(e) => setToFill(e.target.value)} />
          <Button isDisabled={toFill === ""} onPress={() => {
            const q = query();
            const to = hex(toFill);
            const found = typeof q === "string" ? q : findObjects(scene(), q);
            if (typeof found === "string") return setStatus(tx(found));
            if (!to) return setStatus(t("New fill must be like #00aa44."));
            run(changeObjectsOps(scene(), found, { fill: to }, q as Parameters<typeof changeObjectsOps>[3]));
            setStatus(tn("{n} changed.", found.length));
          }}>{t("Change fill")}</Button>
        </div>
      </FoldedGroup>

      <FoldedGroup title={t("Snippets")} inUse={false}>
        <p className="text-fg-subtle">{t("A snippet is the selection as text: keep it in a file or a library and place it in any document.")}</p>
        <textarea aria-label={t("Snippet")} className={cls.input} rows={3} value={snippet} onChange={(e) => setSnippet(e.target.value)} />
        <div className="flex gap-2">
          <Button onPress={() => {
            const text = exportSnippet(scene(), selection());
            if (text) setSnippet(text);
            setStatus(text ? t("Snippet made from the selection.") : t("Select something first."));
          }}>{t("From selection")}</Button>
          <Button isDisabled={snippet === ""} onPress={() => {
            const at = freeCenter(viewportCenter());
            const made = placeSnippetOps(scene(), snippet, Math.round(at.x), Math.round(at.y), pageId(), true);
            if (typeof made !== "string") { run(made.ops); useScene.getState().setSelection(made.ids); }
            reply(made, t("Snippet placed."));
          }}>{t("Place")}</Button>
        </div>
      </FoldedGroup>
      </div>
      {/* Inside the dialog: beside it, a screen reader that stays in the dialog never found the button. */}
      <div className="flex shrink-0 items-center justify-between gap-3">
        <p role="status" aria-label={t("Status")} className="min-w-0 text-fg-muted">{status}</p>
        <Button onPress={onDone}>{t("Done")}</Button>
      </div>
    </Dialog>
  );
}

export function ObjectToolsDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const scene = useScene((s) => s.scene);
  if (!scene || !isOpen) return null;
  // At the side and with no dimming: every change shows on the page at once.
  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-end justify-end p-4 sm:items-start sm:pt-16">
      <Modal className="flex max-h-[60vh] sm:max-h-[80vh] w-full max-w-[440px] flex-col overflow-hidden rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Form onDone={() => onOpenChange(false)} />
      </Modal>
    </ModalOverlay>
  );
}
