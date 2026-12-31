import { contentWorldBounds } from "@/store/groups";
import { currentT } from "@/i18n";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import type { NodeLite, PageLite, SceneState } from "@/store/types";

// A page that gets smaller keeps its objects where they were: a page number at the foot of the old sheet is then below
// the new one, and is not printed. Nothing moves by itself, so whoever changes the sheet is told what it left out.

const inside = (scene: SceneState, n: NodeLite, page: PageLite): boolean => {
  const b = contentWorldBounds(scene, n);
  if (!b) return true;
  const SLACK = 0.5;
  return b.x >= -SLACK && b.y >= -SLACK && b.x + b.width <= page.width! + SLACK && b.y + b.height <= page.height! + SLACK;
};

/** The objects that were whole on their sheet in `before` and are not on its new size in `after`. */
export function leftOffSheet(before: SceneState, after: SceneState): NodeLite[] {
  const out: NodeLite[] = [];
  for (const page of after.pages) {
    const old = before.pages.find((p) => p.id === page.id);
    if (!old?.width || !old.height || !page.width || !page.height) continue;
    if (page.width >= old.width && page.height >= old.height) continue;
    // What already ran past the old edge (a background taken into the bleed) was meant to.
    out.push(...childrenOf(after, page.id).filter((n) => n.visible && inside(before, n, old) && !inside(after, n, page)));
  }
  return out;
}

/** Says which objects the change from `before` left out, for as long as it is true: until they are moved, or it is undone. */
export function sayWhatLeftTheSheet(before: SceneState): void {
  const now = useScene.getState().scene;
  const off = now ? leftOffSheet(before, now) : [];
  if (!now || off.length === 0) return;
  const names = now.pages.filter((p) => off.some((n) => n.parentId === p.id)).map((p) => p.name).join(", ");
  const notice = currentT().tn("{n} objects no longer fit on their sheet ({names}): move them, or undo.", off.length, { names });
  useScene.setState({ notice });
  let seen: SceneState | null = now;
  const stop = useScene.subscribe((st) => {
    if (st.notice !== notice) return stop();
    if (st.scene === seen) return;
    seen = st.scene;
    if (seen && seen.id === before.id && leftOffSheet(before, seen).length > 0) return;
    stop();
    useScene.setState({ notice: null });
  });
}
