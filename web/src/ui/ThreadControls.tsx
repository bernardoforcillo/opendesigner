import { showNode, showWholeSelection } from "@/canvas/zoomCommands";
import { panelShows } from "@/verticals";
import { NumberInput } from "@/shared/components/atoms/NumberInput";
import { verticalOf } from "@/store/docSettings";
import { useState } from "react";
import { useScene } from "@/store/store";
import { currentT, useT } from "@/i18n";
import { StoryDialog } from "@/ui/StoryDialog";
import { nextOrderKey } from "@/store/orderKey";
import { META_NEXT, chainsOf, headOf, isThreaded, nextOf, threadOps, unlinkOps } from "@/store/threads";
import { toPbNode, type NodeLite, type SceneState } from "@/store/types";
import { withMeta } from "@/flow/meta";
import { makeCreateNodeOp, makeSetPropsOp, uuid } from "@/tools/ops";
import { resolveScene } from "@/store/variables";
import { runOnOps } from "@/tools/placeDocument";
import { Button } from "@/ui/ds";
import { MAX_COLUMNS, columnsOf, gutterOf, setColumnsOps } from "@/store/columns";

// THREADED TEXT FRAMES in the properties panel's Text section (see store/threads.ts).
//
//   · two or more text frames selected  ->  "Thread frames": the text flows from the first into the
//     next, in the order they were selected;
//   · one frame  ->  "Add next frame" (a new empty frame beside it, linked; on a sheet with no room there, a new page
//     with the frame on its text area), and "Unlink after this frame"
//     when it flows into another.
//
// Each button is ONE gesture = one undo step.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops | null) {
  if (!ops || ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

/** The last frame of the story `id` is in, when text is left over there and its page has a size: pages for the rest can be added. */
export function storyToRunOn(scene: SceneState, id: string): NodeLite | null {
  const last = isThreaded(scene, id) ? chainsOf(resolveScene(scene)).find((c) => c.some((f) => f.id === id))?.at(-1) : undefined;
  const page = last?.overset ? scene.pages.find((p) => p.id === last.parentId) : undefined;
  return last && (page?.width ?? 0) > 0 && (page?.height ?? 0) > 0 ? last : null;
}

/** Adds, in one undo step, the pages the rest of the story needs, and says how many. */
export function runStoryOn(lastId: string): void {
  const { scene } = useScene.getState();
  const more = scene ? runOnOps(scene, lastId) : null;
  if (!more || more.pages === 0) return;
  run(more.ops);
  useScene.setState({ notice: currentT().tn("The text runs on over {n} new pages.", more.pages) });
}

const GAP = 24;

/** Would a frame like `n`, beside it, run off its sheet? What is out there is not printed. */
function noRoomBeside(scene: SceneState, n: NodeLite): boolean {
  const width = scene.pages.find((p) => p.id === n.parentId)?.width ?? 0;
  return width > 0 && n.x + 2 * n.width + GAP > width;
}

/** A page after this one, with a frame the story goes on in: ONE gesture. */
function continueOnNewPage(id: string): void {
  const { scene } = useScene.getState();
  const more = scene ? runOnOps(scene, id, 1, 1) : null;
  if (!more?.last) return;
  run(more.ops);
  showNode(more.last);
}

export function ThreadControls() {
  const [storyOpen, setStoryOpen] = useState(false);
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const { t } = useT();
  if (!scene || selection.length === 0) return null;
  const nodes = selection.map((id) => scene.nodes.at(id)).filter((n): n is NodeLite => n !== undefined);
  if (nodes.length !== selection.length || nodes.some((n) => n.kind !== "text" || !n.text)) return null;

  const status = (n: NodeLite): string => {
    if (!isThreaded(scene, n.id)) return "";
    // The overset flag only exists on the derived scene.
    const chain = chainsOf(resolveScene(scene!)).find((c) => c.some((f) => f.id === n.id));
    const at = chain ? chain.findIndex((f) => f.id === n.id) + 1 : 0;
    if (!chain) return "";
    // Independent remarks, joined by a dot: each is a whole message of its own.
    const parts = [t("Frame {n} of {total}", { n: at, total: chain.length })];
    if (chain[chain.length - 1]?.overset) parts.push(t("text left over"));
    return parts.join(" · ");
  };

  function addNext(n: NodeLite) {
    const copy: NodeLite = {
      ...n,
      id: uuid(),
      name: "Text frame",
      x: n.x + n.width + GAP,
      orderKey: nextOrderKey(scene!),
      text: { content: "", style: n.text!.style },
      meta: undefined,
    };
    run([
      makeCreateNodeOp(toPbNode(copy)),
      makeSetPropsOp(n.id, { meta: withMeta(n, META_NEXT, copy.id) }, ["meta"]),
    ]);
    useScene.getState().setSelection([copy.id]);
    showWholeSelection(); // beside the last one, it is often past the edge of the view
  }

  if (nodes.length >= 2) {
    // A story runs through the pages of a book: two labels of a screen are not offered to become one.
    if (!panelShows(verticalOf(scene), "text-thread") && !nodes.some((n) => isThreaded(scene, n.id))) return null;
    const ops = threadOps(scene, selection);
    return (
      <div className="flex flex-col gap-1.5" role="group" aria-label={t("Text thread")}>
        <Button isDisabled={ops === null} onPress={() => run(ops)} className="h-7 w-full">Thread frames</Button>
        <p className="text-[11px] text-fg-subtle">{t("The text flows from the first selected frame into the next, in selection order.")}</p>
      </div>
    );
  }

  const n = nodes[0];
  // Text left over at the end of the story, on a page that has a sheet: pages for it can be added in one step.
  const last = storyToRunOn(scene, n.id);
  const hasNext = nextOf(scene, n) !== null;
  const info = status(n);
  const cols = columnsOf(n);
  // Columns, the story editor and "Add next frame" are offered where pages are laid out; elsewhere only a frame
  // that is already threaded or set in columns shows them.
  if (!isThreaded(scene, n.id) && cols <= 1 && !panelShows(verticalOf(scene), "text-thread")) return null;
  const columnRow = headOf(scene, n.id) === n.id && (
    <div className="flex items-center gap-1.5" role="group" aria-label={t("Columns")}>
      <label className="text-[11px] text-fg-subtle" htmlFor="text-columns">{t("Columns")}</label>
      <select id="text-columns" className="h-6 rounded-md border border-line bg-surface px-1 text-[11px]" value={cols}
        onChange={(e) => run(setColumnsOps(n, Number(e.target.value)))}>
        {Array.from({ length: MAX_COLUMNS }, (_, i) => i + 1).map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      {cols > 1 && (
        <>
          <label className="text-[11px] text-fg-subtle" htmlFor="text-gutter">{t("Gutter")}</label>
          <NumberInput id="text-gutter" min={0} onLeave className="h-6 w-14 rounded-md border border-line bg-surface px-1 text-[11px]" value={gutterOf(n)}
            onChange={(v) => run(setColumnsOps(n, cols, v))} />
        </>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-label={t("Text thread")}>
      {columnRow}
      <Button onPress={() => setStoryOpen(true)} className="h-7 w-full">Edit story…</Button>
      <StoryDialog id={n.id} isOpen={storyOpen} onOpenChange={setStoryOpen} />
      {info && <p className="text-[11px] text-fg-subtle">{info}{headOf(scene, n.id) !== n.id ? ` · ${t("edit the text in the first frame")}` : ""}</p>}
      {last && <Button variant="primary" onPress={() => runStoryOn(last.id)} className="h-7 w-full">Add pages for the rest of the text</Button>}
      {!hasNext && (noRoomBeside(scene, n)
        // With text left over the button above does this, for as many pages as it takes.
        ? !last && <Button onPress={() => continueOnNewPage(n.id)} className="h-7 w-full">Continue on a new page</Button>
        : <Button onPress={() => addNext(n)} className="h-7 w-full">Add next frame</Button>)}
      {hasNext && <Button onPress={() => run(unlinkOps(scene, n.id))} className="h-7 w-full">Unlink after this frame</Button>}
    </div>
  );
}
