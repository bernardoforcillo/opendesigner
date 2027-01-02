import { noteColorOf, noteColorOps } from "@/board/noteColor";
import { NoteSwatches } from "@/shared/components/molecules/NoteSwatches";
import { noteBoxes } from "@/store/stickyNote";
import { useScene } from "@/store/store";
import { Section } from "@/ui/ds";

/** The colour of the selected notes: paper and edge in one click. Nothing for any other selection. */
export function NoteColor() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || !noteBoxes(scene, selection)) return null;
  return (
    <Section title="Sticky color">
      <NoteSwatches value={noteColorOf(scene, selection)} onPick={(name) => {
        const store = useScene.getState();
        if (store.gesture) return;
        store.beginGesture();
        store.endGesture(noteColorOps(scene, selection, name));
      }} />
    </Section>
  );
}
