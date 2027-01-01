import { useEffect, useState } from "react";
import { shownError } from "@/i18n/errors";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { create } from "zustand";
import { FileButton } from "@/shared/components/atoms/FileButton";
import { Button, cls } from "@/ui/ds";
import { useScene } from "@/store/store";
import { addPropertyTracks, commitClip, useTimeline } from "@/animation/timelineStore";
import { fxLayerProp, fxStringProp } from "@/animation/fx/props";
import { fxDef, resolveStrings } from "@/animation/fx/library";
import { FX_CATALOG } from "@/animation/fx/catalog";
import { fxParamLabel } from "@/animation/fx/labels";
import { setStringParam, stringParamOf } from "@/animation/timelineLogic";
import { parseFxFile, registerFxData, wrapFxFile } from "@/animation/fx/files";
import { StrokePad } from "@/ui/timeline/StrokePad";
import { uploadAsset } from "@/rpc/assets";
import { useT } from "@/i18n";

// THE TEXT OF AN EFFECT (Basic Text, Path Text): a string parameter cannot be a keyframe value, so it is typed here. Adding the
// effect opens it; the pencil on the effect's text track in the timeline opens it again to change the text. See animation/fx/props.ts.

interface Target { effectId: string; mode: "add" | "edit"; nodeId?: string; layerId?: string }
interface State { target: Target | null; open: (t: Target) => void; close: () => void }
export const useEffectText = create<State>((set) => ({ target: null, open: (target) => set({ target }), close: () => set({ target: null }) }));

function Form({ target }: { target: Target }) {
  // The effect's name comes from the EffectCraft catalog and stays as written; the labels of its fields are
  // among the shared ones (animation/fx/labels.ts).
  const { t, tx } = useT();
  const def = fxDef(target.effectId);
  const scene = useScene((s) => s.scene);
  const clipId = useTimeline((s) => s.clipId);
  const clip = scene && clipId ? scene.clips[clipId] : undefined;
  const strings = def?.strings ?? [];
  const [values, setValues] = useState<Record<string, string>>(() => {
    const given: Record<string, string> = {};
    if (clip && target.nodeId) for (const s of strings) { const v = stringParamOf(clip, target.nodeId, target.effectId, s.id); if (v !== undefined) given[s.id] = v; }
    return resolveStrings(def!, given);
  });
  const box = scene?.nodes.get(target.nodeId ?? useScene.getState().selection[0] ?? "");
  const aspect = box && box.height > 0 ? box.width / box.height : 1;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const close = useEffectText((s) => s.close);
  const pickFile = async (id: string, file: File) => {
    const docId = useScene.getState().scene?.id;
    if (!docId) return;
    setBusy(true);
    setNote(t("Reading {name}…", { name: file.name }));
    try {
      const wrapped = wrapFxFile(new Uint8Array(await file.arrayBuffer()));
      const data = parseFxFile(wrapped);
      if (!data) { setNote(t("The editor cannot read this file (.cube, .3dl, .cdl, .cc, .ccc, .acv or .amp).")); return; }
      const ref = await uploadAsset(docId, new Blob([wrapped as BlobPart]));
      registerFxData(ref.hash, data);
      setValues((v) => ({ ...v, [id]: ref.hash }));
      setNote(file.name);
    } catch (e) {
      setNote(shownError(e, t("Could not upload the file.")));
    } finally {
      setBusy(false);
    }
  };
  const missingFile = strings.some((s) => (s.file || s.strokes) && (values[s.id] ?? "") === "");
  const name = FX_CATALOG.find((e) => e.id === target.effectId)?.name ?? target.effectId;

  const apply = () => {
    const st = useScene.getState();
    if (!st.scene || !def) return close();
    if (target.mode === "edit" && target.nodeId && clip) {
      let next = clip;
      for (const s of strings) next = setStringParam(next, target.nodeId, def.id, s.id, values[s.id] ?? "");
      if (next !== clip) commitClip(next);
    } else {
      const props = [
        ...(target.layerId ? [fxLayerProp(def.id, target.layerId)] : []),
        ...strings.map((s) => fxStringProp(def.id, s.id, values[s.id] ?? s.default)),
        `fx.${def.id}.${def.params[0].id}`,
      ];
      addPropertyTracks(st.scene, st.selection, props);
    }
    close();
  };

  return (
    <Dialog aria-label={t("{name} text", { name })} className="flex flex-col gap-3 outline-none">
      <h2 className="text-[14px] font-semibold">{name}</h2>
      {strings.map((s) => s.strokes ? (
        <div key={s.id} className="flex flex-col gap-1">
          {fxParamLabel(s.label, tx)}
          <StrokePad value={values[s.id] ?? ""} aspect={aspect} onChange={(v) => setValues((o) => ({ ...o, [s.id]: v }))} />
        </div>
      ) : s.file ? (
        <div key={s.id} className="flex flex-col items-start gap-1">
          {fxParamLabel(s.label, tx)}
          <FileButton label={fxParamLabel(s.label, tx)} accept={s.file} isDisabled={busy} onFile={(f) => void pickFile(s.id, f)}>{t("Choose a file…")}</FileButton>
          <span role="status" className="text-[11px] text-fg-subtle">{note !== "" ? note : (values[s.id] ?? "") !== "" ? t("A file is attached.") : t("No file yet: the layer is drawn without the effect.")}</span>
        </div>
      ) : (
        <label key={s.id} className="flex flex-col gap-1">
          {fxParamLabel(s.label, tx)}
          {s.multiline ? (
            <textarea aria-label={fxParamLabel(s.label, tx)} rows={3} className={cls.input} value={values[s.id] ?? ""} onChange={(e) => setValues({ ...values, [s.id]: e.target.value })} />
          ) : (
            <input aria-label={fxParamLabel(s.label, tx)} className={cls.input} value={values[s.id] ?? ""} onChange={(e) => setValues({ ...values, [s.id]: e.target.value })} />
          )}
        </label>
      ))}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onPress={close}>{t("Cancel")}</Button>
        <Button variant="primary" isDisabled={busy || (target.mode === "add" && missingFile)} onPress={apply}>{target.mode === "add" ? t("Add") : t("Apply")}</Button>
      </div>
    </Dialog>
  );
}

/** Mounted once (in the transport): shows itself when an effect with text is added or its text is edited. */
export function EffectTextDialog() {
  const target = useEffectText((s) => s.target);
  const close = useEffectText((s) => s.close);
  // closing the timeline closes the dialog with it
  const open = useTimeline((s) => s.open);
  useEffect(() => { if (!open) close(); }, [open, close]);
  if (!target || !fxDef(target.effectId)?.strings) return null;
  return (
    <ModalOverlay isDismissable isOpen onOpenChange={(o) => { if (!o) close(); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[420px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Form key={`${target.effectId}:${target.nodeId ?? ""}:${target.mode}`} target={target} />
      </Modal>
    </ModalOverlay>
  );
}
