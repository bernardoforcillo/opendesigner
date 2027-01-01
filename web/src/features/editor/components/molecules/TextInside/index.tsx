import { CommitField } from "@/shared/components/atoms/CommitField";
import { storyEditOp } from "@/store/storyEdit";
import { useScene } from "@/store/store";
import { subtreeOf } from "@/store/tree";
import type { NodeLite, SceneState } from "@/store/types";
import { withTextBoxes } from "@/ui/textBox";
import { useT } from "@/i18n";
import { Section } from "@/ui/ds";

/** The one short text a frame holds, as a button or a field does: null for a card, a screen, or what flows over several lines. */
export function wordsOf(scene: SceneState, id: string): NodeLite | null {
  if (scene.nodes.at(id)?.kind !== "frame") return null;
  const texts = subtreeOf(scene, id).filter((n) => n.kind === "text");
  const only = texts.length === 1 ? texts[0]! : null;
  return only?.text && !only.meta?.["text.next"] && !only.text.content.includes("\n") ? only : null;
}

/** The words of a selected button: changed here, with no need to know that they are another layer, inside it. */
export function TextInside() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const only = useScene((s) => (s.selection.length === 1 ? s.selection[0] : undefined));
  const text = scene && only ? wordsOf(scene, only) : null;
  if (!scene || !text) return null;
  const change = (content: string) => {
    const op = storyEditOp(scene, text.id, content);
    if (!op) return;
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(withTextBoxes(scene, [op]));
  };
  return (
    <Section title="Text">
      <CommitField key={text.id} label={t("Text")} value={text.text!.content} onCommit={change} className="font-sans" />
    </Section>
  );
}
