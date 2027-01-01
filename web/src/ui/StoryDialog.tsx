import { useState } from "react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useScene } from "@/store/store";
import { chainFrom, headOf } from "@/store/threads";
import { guessLanguage } from "@/store/documentLanguage";
import { storyEditOp } from "@/store/storyEdit";
import { useT } from "@/i18n";
import { Button } from "@/ui/ds";

// STORY EDITOR: the whole text of a frame's story in one field, however many frames it flows through (store/storyEdit.ts).
export function StoryDialog({ id, isOpen, onOpenChange }: { id: string; isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const head = scene?.nodes.at(scene ? headOf(scene, id) : id);
  const [draft, setDraft] = useState<string | null>(null);
  if (!scene || !head?.text) return null;
  const frames = chainFrom(scene, head).length;
  const value = draft ?? head.text.content;
  // What was written is not thrown away by a click beside the window, or by Escape: there is Cancel for that.
  const changed = value !== head.text.content;

  function save() {
    const op = storyEditOp(scene!, id, value);
    if (op) {
      const st = useScene.getState();
      st.beginGesture();
      st.endGesture([op]);
    }
    setDraft(null);
    onOpenChange(false);
  }

  return (
    <ModalOverlay isDismissable={!changed} isKeyboardDismissDisabled={changed} isOpen={isOpen} onOpenChange={(o) => { if (!o) setDraft(null); onOpenChange(o); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[640px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={t("Story editor")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{t("Story")}{frames > 1 ? ` · ${tn("{n} frames", frames)}` : ""}</h2>
          <textarea aria-label={t("Story text")} autoFocus spellCheck lang={guessLanguage(head.text.content) ?? undefined} className="h-[55vh] min-h-32 w-full resize-y rounded-md border border-line bg-surface p-3 text-[14px] leading-6 outline-none focus:border-accent"
            value={value} onChange={(e) => setDraft(e.target.value)} />
          <p className="text-[11px] text-fg-subtle">{t("Character and paragraph styles stay with the text around your changes.")}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onPress={() => { setDraft(null); onOpenChange(false); }}>{t("Cancel")}</Button>
            <Button variant="primary" onPress={save}>{t("Save")}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
