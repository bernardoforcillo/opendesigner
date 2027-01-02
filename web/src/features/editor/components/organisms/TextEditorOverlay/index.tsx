import { guessLanguage } from "@/store/documentLanguage";
import { growInBoard, isBoardText } from "@/store/stickyNote";
import { withTextBoxes } from "@/ui/textBox";
import { droppedAnchorOps } from "@/store/anchored";
import { verticalOf } from "@/store/docSettings";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useScene } from "@/store/store";
import { worldToScreen } from "@/canvas/camera";
import { applyTransform, worldTransformOf } from "@/canvas/transform";
import { applyOp } from "@/store/applyOp";
import { MAX_TABLE_SIDE, addRowOps, cellOf, readTable, resizeTableOps, tableIdOf } from "@/tools/tableOps";
import { makeCreateNodeOp, makeSetPropsOp, makeSetTextOp, makeSetTextStyleDefOp, trimEmpty, uuid } from "@/tools/ops";
import { anchorName, conditionEdit, headingPlaces, markEdit, putAt, type HeadingPlace, type MarkEdit, type MarkKind } from "@/tools/insertMark";
import { tokensOf } from "@/store/textTokens";
import { toggleCharFormat, type CharFormat } from "@/store/charFormat";
import { effectiveStyle } from "@/ui/typographyOps";
import { fieldLook } from "@/canvas/fieldLook";
import { typingGround } from "@/canvas/typingGround";
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  cssFeatureSettings,
  cssVariationSettings,
  fontSizeOf,
  insetOf,
} from "@/renderer/text";
import type { NodeLite, SceneState, TextRunLite, TextStyleDefLite } from "@/store/types";
import { applyParagraphRange, applyRun, paragraphsTouched, reconcileRich } from "@/store/richText";
import { frameEndsOf } from "@/store/storyPages";
import { META_NEXT, headOf, isThreaded } from "@/store/threads";
import { DEFAULT_TEXT_HEIGHT } from "@/tools/textTool";
import { toPbNode } from "@/store/types";
import { dropTextDraft, keepTextDraft } from "@/store/textDraft";
import { resolveScene, seenScene } from "@/store/variables";
import { cls } from "@/ui/ds";
import { currentT, useT } from "@/i18n";

// TEXT EDITING — a DOM <textarea> overlaid on the node.
//
// Why the DOM and not a caret drawn on the canvas: accents, dead keys,
// IME, mouse selection, cut/paste and screen readers are already
// solved by the native field, and rewriting them on top of a canvas means rewriting them
// badly. The canvas stays the place where the text LIVES; the field is only the way
// it is written.
//
// THE CHOICE: what one reads while writing is the FIELD's text, never the canvas's under a see-through field.
// The two do not coincide: renderer/text.ts places the baseline with a declared approximation (ASCENT_RATIO =
// 0.8em) while the browser uses the font's real metrics, so the cursor would sit off-axis from the glyphs.
// The misalignment is then a small jump at the moment of confirmation, invisible during typing.
//
// The canvas's own text must therefore not be seen, and there are two ways (canvas/typingGround.ts decides, for
// the field and for the draw loop alike). Where the text reads on what is painted behind it, the field has no
// ground and the canvas draws the scene without that text: a title over a picture is typed over the picture.
// Elsewhere (white on a white page) the field gets an opaque ground, which covers the text by itself.
//
// The coverage is therefore an INVARIANT, not an aesthetic detail: everything that
// moves the glyphs on the canvas must also move the field. ROTATION is
// exactly this -- drawScene rotates the context around the center of the node's box
// (renderer/canvasRenderer.ts), and the field repeats it with the same
// convention (degrees, clockwise, same center) via `transform`. Without it, the field
// would stay straight over crooked glyphs: the double text this choice
// exists to avoid.

export interface TextEditorOverlayProps {
  // The node being edited. It is decided by the store (editingNodeId): whoever
  // mounts the overlay passes it to us, so the component stays drivable by a test too.
  nodeId: string;
}

function contentOf(n: NodeLite | undefined): string {
  return n?.text?.content ?? "";
}

/**
 * Where, in a story's text, what frame `frameId` holds ENDS (the whole text for the last frame or an unknown one).
 * The frames' own texts are the story cut at the line breaks, a space or a newline dropped at each cut.
 */
export function storyOffsetAfter(scene: SceneState, headId: string, frameId: string, content: string): number {
  return frameEndsOf(scene, resolveScene(scene), headId, content).find((f) => f.id === frameId)?.end ?? content.length;
}

export function TextEditorOverlay({ nodeId }: TextEditorOverlayProps) {
  // Node and camera from the store, with selectors: the overlay redraws when the
  // camera moves (pan/zoom during editing must not detach the field
  // from the node) and when the node changes, not on every document op.
  const { t } = useT();
  const node = useScene((s) => s.scene?.nodes.at(nodeId));
  const camera = useScene((s) => s.camera);
  // The node's WORLD origin, NOT rotated. Its x/y are relative to the PARENT
  // (see canvas/transform.ts), so they are brought to the world with the
  // PARENT's transform -- not with the node's, which NOW also includes its rotation
  // (localTransformOf), and would give the ROTATED corner instead of the origin. The
  // rotation is applied separately by the field's `transform: rotate(...)` below,
  // around the center of the box, as drawScene does with the canvas context.
  //
  // Two selectors that return NUMBERS and not a point: a new object on every
  // call would make the overlay redraw on every document op, whereas
  // this way it redraws only when the origin really changes -- the node or one of its
  // ancestors moved.
  // A threaded story is edited where it was double-clicked: the field sits on THAT frame (the text lives in the
  // first one, `nodeId`). A frame that is not of this story, or is gone, falls back to the first.
  const frameId = useScene((s) => {
    const f = s.editingFrameId;
    return f && f !== nodeId && s.scene && s.scene.nodes.at(f) && headOf(s.scene, f) === nodeId ? f : nodeId;
  });
  const box = useScene((s) => s.scene?.nodes.at(frameId)) ?? node;
  const worldX = useScene((s) => {
    const at = s.scene && seenScene(s.scene), n = at?.nodes.at(frameId);
    return at && n ? applyTransform(worldTransformOf(at, n.parentId), n.x, n.y).x : 0;
  });
  const worldY = useScene((s) => {
    const at = s.scene && seenScene(s.scene), n = at?.nodes.at(frameId);
    return at && n ? applyTransform(worldTransformOf(at, n.parentId), n.x, n.y).y : 0;
  });

  const ref = useRef<HTMLTextAreaElement | null>(null);
  // A session is closed ONLY once: Escape closes, and the blur that arrives
  // right after (the field is about to be unmounted) must not close anything again.
  const done = useRef(false);
  // Is an IME composition in progress? It serves only for Escape: while the IME is
  // open that key is ITS (it closes the candidates window), not ours.
  // A ref and not a state: no redraw depends on this value, and the
  // keydown must read it updated in the same event round.
  const composing = useRef(false);

  // The session's content. The source of truth while writing is the
  // FIELD, not the store: the store receives a preview at every key, but it is the
  // field that says what will really be written. `start` is the starting
  // content -- photographed on entry and never re-read from the store, which in the
  // meantime contains the previews.
  const [value, setValue] = useState(() => contentOf(node));
  // The formatting travels with the text: paragraph styles and character-style runs, kept attached to
  // their characters while the text changes (store/richText.ts::reconcileRich).
  const richOf = (n: NodeLite | undefined) => ({ paragraphStyles: [...(n?.text?.paragraphStyles ?? [])], runs: (n?.text?.runs ?? []).map((r) => ({ ...r })) });
  const session = useRef({ id: nodeId, start: value, value, startRich: richOf(node), rich: richOf(node), made: [] as TextStyleDefLite[] });
  if (session.current.id !== nodeId) {
    // The parent reused the overlay for ANOTHER node instead of remounting it.
    // Today it does not happen (the blur always closes the session before a new
    // one opens), but a session that continues with another's starting
    // text would write the wrong content on the wrong node.
    const start = contentOf(node);
    session.current = { id: nodeId, start, value: start, startRich: richOf(node), rich: richOf(node), made: [] };
    setValue(start);
  }
  // The scene as it was seen when the session opened: where the objects anchored in the text stood.
  const before = useRef<SceneState | null>(null);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const bar = useRef<HTMLDivElement | null>(null);
  const scene = useScene((s) => s.scene);
  // The headings a page reference can point at: read when the menu is reached, not at every key of a long book.
  const [headings, setHeadings] = useState<HeadingPlace[]>([]);
  const readHeadings = () => { const now = useScene.getState().scene; if (now && verticalOf(now) === "publishing") setHeadings(headingPlaces(now)); };
  // The headings of OTHER texts that got a name in this session, by name: written with the text, if it still refers to them.
  const named = useRef(new Map<string, string>());
  const [, bump] = useState(0);

  // Closes the session. `commit` = write (blur, Escape), otherwise cancel
  // (no key does today; kept for callers that must drop a session). In both cases the gesture closes and is ONE undo entry: the
  // preview ops were never on the wire, the final one is a single one.
  const finish = useCallback(
    (commit: boolean) => {
      if (done.current) return;
      done.current = true;
      const store = useScene.getState();
      const { start, value: text, rich, startRich, made } = session.current;
      const doc = store.scene?.id ?? "";
      if (commit && text !== start) keepTextDraft(doc, nodeId, { start, text, ...rich });
      else dropTextDraft(doc, nodeId);
      if (commit) {
        // No change = no op: entering a text and leaving it without
        // touching it must neither travel on the network nor consume a Ctrl+Z.
        const same = (r: typeof rich) => JSON.stringify({ p: trimEmpty(r.paragraphStyles), r: r.runs });
        const richChanged = same(rich) !== same(startRich);
        const ops = text === start && !richChanged ? [] : [
          // The character styles Ctrl+B and the like made, if some characters still have them.
          ...made.filter((d) => rich.runs.some((run) => run.styleId === d.id)).map(makeSetTextStyleDefOp),
          makeSetTextOp(nodeId, text, undefined, rich),
        ];
        // The text wrapped onto more lines than its box holds: the box grows to hold them, or the selection
        // and the clicks would only know about the first line. Never in a book, where a text frame has the
        // height the page gives it and what does not fit flows on (or is flagged as overset) -- but for a text just
        // clicked into being, whose one line nobody chose.
        const n = store.scene?.nodes.at(nodeId);
        const el = ref.current;
        const zoom = store.camera.zoom || 1;
        // A CELL OF A TABLE: its row grows, in a book too -- the cell's box is the row's, and text longer than
        // the cell was cut off under the next row with nothing but a preflight warning to say so.
        const cell = store.scene && n ? cellOf(store.scene, nodeId) : null;
        const tableId = cell && store.scene ? tableIdOf(store.scene, nodeId) : null;
        if (ops.length > 0 && n && el && cell && tableId && store.scene) {
          const row = readTable(store.scene, tableId)?.rows[cell[0]];
          const over = el.scrollHeight / zoom - n.height;
          if (row !== undefined && over > 0.5) ops.push(...resizeTableOps(store.scene, tableId, "row", cell[0], Math.ceil(row + over)));
        } else if (ops.length > 0 && n && el && (verticalOf(store.scene) !== "publishing" || (start === "" && n.height === DEFAULT_TEXT_HEIGHT && !isThreaded(store.scene!, nodeId))) && el.scrollHeight / zoom > n.height + 0.5) {
          const height = Math.round((el.scrollHeight / zoom) * 10) / 10;
          ops.push(makeSetPropsOp(nodeId, { height }, ["height"]));
          // A sticky note or a kanban card grows with its words, which ran out of the paper below; what is under it makes room.
          for (const m of store.scene ? growInBoard(store.scene, nodeId, height) : []) {
            ops.push(m.y === undefined ? makeSetPropsOp(m.id, { height: m.height }, ["height"]) : makeSetPropsOp(m.id, { y: m.y }, ["y"]));
          }
        } else if (ops.length > 0 && n?.text && store.scene && !isBoardText(store.scene, n)) {
          // Fewer lines than before: a box that fitted its text follows it down too, by the rule for a style that
          // changes (ui/textBox.ts). The scene holds the preview, so the words it began with are put back to ask.
          const was = { ...n, text: { ...n.text, content: start, paragraphStyles: startRich.paragraphStyles, runs: startRich.runs } };
          ops.splice(0, ops.length, ...withTextBoxes({ ...store.scene, nodes: store.scene.nodes.set(nodeId, was) }, ops));
        }
        for (const [name, id] of named.current) {
          const other = store.scene?.nodes.at(id)?.text;
          if (other && text !== start && tokensOf(text).some((m) => m.kind === "xref" && m.text === name)) ops.push(makeSetTextOp(id, other.content, undefined, { paragraphStyles: other.paragraphStyles ?? [], runs: other.runs ?? [] }));
        }
        if (text !== start && start.includes("[@") && store.scene && before.current) ops.push(...droppedAnchorOps(store.scene, before.current, nodeId));
        store.endGesture(ops);
      } else {
        store.cancelGesture();
      }
      // The policy for a node left EMPTY (deleting it instead of leaving a
      // ghost) lives in the store and stays there: the overlay does not duplicate it, it
      // invokes it. See store.ts::endTextEditing.
      store.endTextEditing();
    },
    [nodeId],
  );

  // Entry: opens the gesture, takes focus, cursor at the end of the text.
  useEffect(() => {
    done.current = false;
    const opened = useScene.getState().scene;
    before.current = opened && seenScene(opened);
    useScene.getState().beginGesture();
    const el = ref.current;
    if (el) {
      el.focus();
      const st = useScene.getState();
      const head = st.scene?.nodes.at(nodeId);
      if (st.scene && head?.meta?.[META_NEXT] !== undefined) {
        // A story that flows on: the cursor goes to the end of what the double-clicked frame holds, and the
        // field (which scrolls, see below) shows the text up to there. The height of that text is read from the
        // field itself, the only one that knows where ITS lines break.
        const at = storyOffsetAfter(st.scene, nodeId, st.editingFrameId ?? nodeId, el.value);
        const whole = el.value;
        el.value = whole.slice(0, at);
        const upTo = el.scrollHeight;
        el.value = whole;
        el.setSelectionRange(at, at);
        el.scrollTop = Math.max(0, upTo - el.clientHeight);
        setSelection({ start: at, end: at });
      } else {
        const n = el.value.length, from = st.editingWhole ? 0 : n;
        el.setSelectionRange(from, n);
        setSelection({ start: from, end: n });
      }
    }
    return () => {
      // Unmount WITHOUT an explicit exit: closes its own gesture and nothing else.
      // No endTextEditing here -- in StrictMode (main.tsx) React mounts,
      // unmounts and remounts every effect, and turning off the flag in there would make
      // the editor vanish in development at the first frame.
      if (!done.current) {
        done.current = true;
        useScene.getState().cancelGesture();
      }
    };
  }, [nodeId]);

  const editable = node !== undefined && node.kind === "text" && node.text !== undefined;
  // The node as it was last seen, and where it stood on the page.
  const last = useRef({ node, x: worldX, y: worldY });
  if (editable) last.current = { node, x: worldX, y: worldY };
  // Where the cursor was when the field was taken away (null: it was not).
  const putBack = useRef<{ start: number; end: number } | null>(null);
  const rescued = useRef(false);
  const pageId = useScene((s) => s.currentPageId);
  const page = useRef(pageId);

  // The node vanished under the fingers. Someone deleted it while it was being written: the words typed so far were
  // lost, and the next keys fell on the canvas as shortcuts. It is put back with them and the writing goes on;
  // undoing takes it away. Only once a session, so that a node the server itself refuses is not made again
  // and again, and only if something was typed: otherwise the deletion stands and the session just closes.
  const rescue = (): boolean => {
    const { start, value: text, rich, made } = session.current;
    const was = last.current.node, st = useScene.getState();
    if (rescued.current || done.current || !was?.text || text === start || text.trim() === "" || !st.confirmed || !st.currentPageId) return false;
    rescued.current = true;
    st.cancelGesture();
    st.beginGesture();
    const now = useScene.getState().scene!;
    // Its container may be gone too: then it stays where it was seen, on the page.
    const home = now.nodes.has(was.parentId) || now.pages.some((pg) => pg.id === was.parentId);
    // The links to the frames of a story or to the cells of a table did not survive the deletion.
    const meta = Object.fromEntries(Object.entries(was.meta ?? {}).filter(([k]) => k !== META_NEXT && !k.startsWith("table.")));
    st.endGesture([
      ...made.filter((d) => rich.runs.some((run) => run.styleId === d.id)).map(makeSetTextStyleDefOp),
      makeCreateNodeOp(toPbNode({
        ...was, meta, text: { ...was.text, content: text, paragraphStyles: rich.paragraphStyles, runs: rich.runs },
        ...(home ? {} : { parentId: st.currentPageId, x: last.current.x, y: last.current.y }),
      })),
    ]);
    session.current = { ...session.current, start: text, startRich: { paragraphStyles: [...rich.paragraphStyles], runs: rich.runs.map((run) => ({ ...run })) }, made: [] };
    putBack.current = selection;
    st.setSelection([nodeId]);
    page.current = useScene.getState().currentPageId;
    st.beginGesture();
    useScene.setState({ notice: t("Someone else deleted the text you were writing: it was put back, with your words.") });
    return true;
  };
  useLayoutEffect(() => {
    if (!editable) { if (!rescue()) finish(false); return; }
    const at = putBack.current, el = ref.current;
    if (!at || !el) return;
    putBack.current = null;
    el.focus();
    el.setSelectionRange(at.start, at.end);
    // Only the coming and going of the node matters: `rescue` reads what it needs from refs and from the store.
  }, [editable, finish]);
  // Another page came on screen without a press (the browser's Back): the field would stay there over a page the text
  // is not on. The session ends, and what was typed is kept.
  useLayoutEffect(() => {
    if (pageId !== page.current) finish(true);
  }, [pageId, finish]);

  // The field must COVER the text the canvas draws: if the content
  // grows beyond the node's box, it grows too. `height: 0` before
  // reading scrollHeight, otherwise the height can only go up.
  const minHeight = (box?.height ?? 0) * camera.zoom;
  // A STORY THAT FLOWS ON into other frames is the exception: its field holds the whole story, and grown to
  // cover it, it ran down the canvas for the length of the book (124,000 px for a novel), over the other pages
  // and with the cursor far out of sight; measuring it laid the whole story out twice at every key. The field
  // stays on the first frame and scrolls, so the line being written is always in view.
  const flowsOn = node?.meta?.[META_NEXT] !== undefined;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const style = node && scene ? fieldLook(scene, node).style : undefined;
    const inset = insetOf(style) * camera.zoom;
    el.style.paddingTop = `${inset}px`;
    if (flowsOn) {
      if (el.style.height !== `${minHeight}px`) el.style.height = `${minHeight}px`;
      return;
    }
    el.style.minHeight = "0px";
    // A text set in the middle or at the bottom of its box is typed there too: the room left over goes above it.
    el.style.height = "0px";
    const needs = el.scrollHeight, spare = Math.max(0, minHeight - needs);
    el.style.paddingTop = `${inset + (style?.verticalAlign === "middle" ? spare / 2 : style?.verticalAlign === "bottom" ? spare : 0)}px`;
    el.style.minHeight = `${minHeight}px`;
    el.style.height = `${Math.max(minHeight, needs)}px`;
  });

  // The bar over a text near the right edge, or on a phone, went out of the page with its last menu.
  useLayoutEffect(() => {
    const el = bar.current, page = el?.offsetParent;
    if (!el || !page) return;
    const x = worldToScreen(camera, worldX, worldY).x;
    el.style.left = `${Math.max(4, Math.min(x, page.clientWidth - el.offsetWidth - 4))}px`;
  });

  // LIVE preview on the canvas (and in everything that reads the scene: panels,
  // handles). It does not go on the wire: it is the gesture that sends the final op, a single one.
  // setText previews coalesce per node (store.ts::previewKey),
  // so a long session does not accumulate an op per key.
  const preview = () => {
    const { value: v, rich } = session.current;
    useScene.getState().applyLocal(makeSetTextOp(nodeId, v, undefined, rich));
  };

  // A copy for a tab that dies while writing (store/textDraft.ts), at most twice a second: storing is not free.
  useEffect(() => {
    const { start, value: text, rich } = session.current;
    if (done.current || text === start) return;
    const later = setTimeout(() => { if (!done.current) keepTextDraft(useScene.getState().scene?.id ?? "", nodeId, { start, text, ...rich }); }, 500);
    return () => clearTimeout(later);
  }, [value, nodeId]);

  const change = (next: string) => {
    const cur = session.current;
    if (scene && node?.text && (cur.rich.paragraphStyles.length > 0 || cur.rich.runs.length > 0)) {
      const r = reconcileRich(scene, { content: cur.value, style: node.text.style, paragraphStyles: cur.rich.paragraphStyles, runs: cur.rich.runs }, next);
      cur.rich = { paragraphStyles: r.paragraphStyles ?? [], runs: r.runs ?? [] };
    }
    cur.value = next;
    setValue(next);
    preview();
  };

  // The style pickers act on the selection (or the caret's paragraph). The textarea keeps its
  // selection while a picker has the focus; it gets the focus back after the choice.
  const refocus = (a: number, b: number) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(a, b);
  };
  const pickParagraph = (styleId: string) => {
    const cur = session.current;
    const t = paragraphsTouched(cur.value, selection.start, selection.end);
    cur.rich = { ...cur.rich, paragraphStyles: applyParagraphRange(cur.rich.paragraphStyles, cur.value.replace(/\r\n?/g, "\n").split("\n").length, t.from, t.to, styleId) };
    bump((n) => n + 1);
    preview();
    refocus(selection.start, selection.end);
  };
  const pickCharacter = (styleId: string) => {
    const cur = session.current;
    if (selection.end <= selection.start) return;
    cur.rich = { ...cur.rich, runs: applyRun(cur.rich.runs, selection.start, selection.end, styleId) as TextRunLite[] };
    bump((n) => n + 1);
    preview();
    refocus(selection.start, selection.end);
  };
  const format = (what: CharFormat, start: number, end: number) => {
    const cur = session.current;
    const st = useScene.getState();
    const base = node && st.scene ? effectiveStyle(st.scene, node) ?? node.text?.style : undefined;
    // A threaded story is laid out as plain text: a run on it would never show.
    if (!st.scene || !base || isThreaded(st.scene, nodeId)) return;
    const done = toggleCharFormat(st.scene.textStyles, base, cur.rich.runs, start, end, what, (look) => {
      const words = [look.bold === undefined ? "" : look.bold ? t("Bold") : t("Normal"), look.italic ? t("Italic") : "", look.underline ? t("Underline") : ""];
      return { id: uuid(), name: [look.basedOn, ...words].filter(Boolean).join(" + ") };
    });
    if (!done) return;
    cur.made.push(...done.made);
    cur.rich = { ...cur.rich, runs: done.runs };
    if (done.made.length > 0) st.applyLocalAll(done.made.map(makeSetTextStyleDefOp));
    bump((n) => n + 1);
    preview();
  };
  // Put in as if typed: the browser's own undo in the field takes it back, like the words around it.
  const insert = ({ from, to, text, select }: MarkEdit) => {
    refocus(from, to);
    if (!document.execCommand?.("insertText", false, text)) {
      const el = ref.current, next = session.current.value.slice(0, from) + text + session.current.value.slice(to);
      if (el) el.value = next;
      change(next);
    }
    ref.current?.setSelectionRange(select.start, select.end);
    setSelection(select);
  };
  // "Page number of": the heading gets a name where it stands, here or in another text, and the number goes at the caret.
  const referTo = (place: HeadingPlace, at: number) => {
    const now = useScene.getState().scene;
    if (!now) return;
    const same = headingPlaces(now).filter((h) => h.nodeId === place.nodeId && h.text === place.text);
    const h = same.find((x) => x.start === place.start) ?? same[0];
    if (!h) return;
    const name = h.anchor ?? anchorName(now, h.text), mark = `[=${name}]`;
    let caret = at;
    if (!h.anchor && h.nodeId === nodeId) {
      insert(putAt(session.current.value, h.end, mark));
      if (h.end <= at) caret += mark.length;
    } else if (!h.anchor) {
      const was = now.nodes.at(h.nodeId)?.text;
      if (!was) return;
      const content = was.content.slice(0, h.end) + mark + was.content.slice(h.end);
      const rich = reconcileRich(now, was, content);
      useScene.getState().applyLocal(makeSetTextOp(h.nodeId, content, undefined, { paragraphStyles: rich.paragraphStyles ?? [], runs: rich.runs ?? [] }));
      named.current.set(name, h.nodeId);
    }
    insert(putAt(session.current.value, caret, `[>${name}]`));
  };
  const pickMark = (choice: string) => {
    const text = session.current.value, el = ref.current;
    if (!el) return;
    const start = el.selectionStart, end = el.selectionEnd;
    if (choice.startsWith(">")) { const h = headings[Number(choice.slice(1))]; if (h) referTo(h, end); }
    else if (choice.startsWith("?")) insert(conditionEdit(text, start, end, choice.slice(1)));
    else if (choice) insert(markEdit(text, start, end, choice as MarkKind, choice === "index" ? t("term") : t("Your note")));
  };
  const leaves = (e: { relatedTarget: EventTarget | null }) => {
    const to = e.relatedTarget as Node | null;
    if (to && (ref.current?.contains(to) || bar.current?.contains(to))) return;
    finish(true);
  };

  if (!node || !editable || !scene) return null;

  const look = fieldLook(scene, node);
  const style = look.style;
  const origin = worldToScreen(camera, worldX, worldY);
  // Everything in SCREEN px: the model stays in world units, the conversion lives
  // here as for the rest of the UI.
  const fontSize = fontSizeOf(style) * camera.zoom;
  const lineHeight = look.lineHeight * camera.zoom;
  const width = (box ?? node).width * camera.zoom;
  // A null angle writes NO transform: a straight field must stay
  // exactly the DOM it was before (same reason rotateVector
  // recognizes the null angle, see canvas/transform.ts).
  const rotation = (box ?? node).rotation;
  const rotated = rotation % 360 !== 0;
  // The pivot is the center of the NODE's box, not of the field: the field may
  // have grown beyond the box (it grows with the content, see minHeight above)
  // and rotating around its own center would detach it from the glyphs.
  // In px from the field's top-left corner, which is the node's origin.
  const transformOrigin = `${width / 2}px ${minHeight / 2}px`;

  const paragraphDefs = scene ? Object.values(scene.textStyles).filter((d) => d.kind !== "character").sort((a, b) => a.name.localeCompare(b.name)) : [];
  const characterDefs = scene ? Object.values(scene.textStyles).filter((d) => d.kind === "character").sort((a, b) => a.name.localeCompare(b.name)) : [];
  // A threaded story is laid out as plain text (the flow is derived from its content alone).
  const styled = (paragraphDefs.length > 0 || characterDefs.length > 0) && !isThreaded(scene, nodeId);
  // Notes, index entries and conditions belong to books: an interface has none. They work in a threaded story too, which has no styles of its own.
  const marks = verticalOf(scene) === "publishing";
  const conditions = scene.settings?.conditions ?? [];
  const touched = paragraphsTouched(value, selection.start, selection.end);
  const paraValue = session.current.rich.paragraphStyles[touched.from] ?? "";
  const charValue = session.current.rich.runs.find((r) => r.start <= selection.start && selection.start < r.end)?.styleId ?? "";

  return (
    <>
    {(styled || marks) && (
      <div
        ref={bar}
        role="group"
        aria-label={t("Text styles")}
        onBlur={leaves}
        className="absolute z-10 flex items-center gap-1.5 rounded-md border border-line bg-raised p-1 shadow-pop"
        style={{ left: `${origin.x}px`, top: `${Math.max(0, origin.y - 46)}px` }}
      >
        {styled && <>
        <select aria-label={t("Paragraph style")} className={`${cls.select} max-sm:w-22!`} value={paraValue} onChange={(e) => pickParagraph(e.target.value)}>
          <option value="">{t("No paragraph style")}</option>
          {paragraphDefs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label={t("Character style")} className={`${cls.select} max-sm:w-22!`} value={charValue} disabled={selection.end <= selection.start}
          onChange={(e) => pickCharacter(e.target.value)}>
          <option value="">{t("No character style")}</option>
          {characterDefs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        </>}
        {/* Without it a footnote could only be made by who knew it is written [^...]. It always shows its name: it does, it does not hold. */}
        {marks && (
          <select aria-label={t("Insert in the text")} className={`${cls.select} w-28! shrink-0`} value="" onChange={(e) => pickMark(e.target.value)}
            onPointerEnter={readHeadings} onFocus={readHeadings}>
            <option value="" disabled hidden>{t("Insert…")}</option>
            <option value="footnote">{t("Footnote")}</option>
            <option value="endnote">{t("Endnote")}</option>
            <option value="index">{t("Index entry")}</option>
            <option value="note">{t("Editorial note")}</option>
            {headings.length > 0 && (
              <optgroup label={t("Page number of")}>
                {headings.map((h, i) => <option key={`${h.nodeId}:${h.start}`} value={`>${i}`}>{"\u2003".repeat(Math.min(h.level, 4) - 1) + (h.text.length > 50 ? `${h.text.slice(0, 50)}…` : h.text)}</option>)}
              </optgroup>
            )}
            {conditions.length > 0 && (
              <optgroup label={t("Show the selected words only for")} disabled={selection.end <= selection.start}>
                {conditions.map((c) => <option key={c.name} value={`?${c.name}`}>{c.name}</option>)}
              </optgroup>
            )}
          </select>
        )}
      </div>
    )}
    <textarea
      ref={ref}
      aria-label={t("Text content")}
      data-own-focus
      value={value}
      // The browser's own spell checker underlines misspellings as you type, and a screen reader reads them out: both by
      // the language of what is written, where they can tell, not by the one of the editor around it.
      spellCheck
      lang={guessLanguage(session.current.start) ?? undefined}
      onChange={(e) => change(e.target.value)}
      // Click outside (the pointerdown on the canvas removes focus) and Tab: it
      // commits. It is also the safety net for the cases nobody handles --
      // the window losing focus must not be able to lose what the
      // user wrote.
      onBlur={leaves}
      onSelect={(e) => setSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
      // IME composition (Japanese, Chinese, Korean, but also mobile
      // predictive keyboards): between compositionstart and compositionend the keys
      // belong to the IME, not to us. See the guard in onKeyDown.
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDown={(e) => {
        // Escape WHILE the IME is composing closes the candidates window:
        // it is the standard way to reject a conversion, and throwing away
        // the whole editing session for that key would make the editor
        // unusable with an IME -- that is with the languages the DOM overlay
        // exists for. Three signals for the same state because browsers do not
        // agree: isComposing (the standard), keyCode 229 (the key
        // "being processed by the IME", which old WebKit sends without
        // isComposing) and our ref, which covers the order in which the keydown
        // arrives before the browser marks the event.
        if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
        // Escape LEAVES the text and keeps what was typed, as Figma and every design tool people come from do:
        // cancelling here threw away a label the user had just written. Taking it back is one Ctrl+Z, since the
        // session is a single undo entry. Enter makes a newline (it is a multiline editor): the field's business.
        if (e.key === "Escape") {
          e.preventDefault();
          finish(true);
        }
        // Ctrl/Cmd+B, I, U on the characters selected, as in every text field with a look: nothing happened.
        const what = ({ b: "bold", i: "italic", u: "underline" } as const)[e.key.toLowerCase()];
        if (what && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
          e.preventDefault(); // bookmarks, page info, page source
          format(what, e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
          return;
        }
        // IN A TABLE, the arrows leave a cell once the caret can go no further: Down at the end of the text goes to
        // the cell below, Up at its start to the cell above, as in every sheet. Inside the text they move the caret.
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const el = e.currentTarget, down = e.key === "ArrowDown";
          const atEdge = el.selectionStart === el.selectionEnd && (down ? el.selectionEnd === el.value.length : el.selectionStart === 0);
          const now = useScene.getState().scene;
          const at = now && atEdge ? cellOf(now, nodeId) : null;
          const table = now && at ? readTable(now, tableIdOf(now, nodeId) ?? "") : null;
          if (at && table) {
            let next: string | undefined;
            for (let r = at[0] + (down ? 1 : -1); r >= 0 && r < table.rows.length && !next; r += down ? 1 : -1) next = table.cells.get(`${r},${at[1]}`)?.text?.id;
            if (next) {
              e.preventDefault();
              finish(true);
              useScene.getState().setSelection([next]);
              useScene.getState().beginTextEditing(next);
              return;
            }
          }
        }
        // IN A TABLE, Tab goes on to the next cell (Shift+Tab back), row after row, as in every sheet and word
        // processor: it used to leave the text and put the focus nowhere.
        if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const now = useScene.getState().scene;
          const at = now ? cellOf(now, nodeId) : null;
          const table = now && at ? readTable(now, tableIdOf(now, nodeId) ?? "") : null;
          if (!at || !table) return;
          e.preventDefault();
          const cols = table.cols.length, count = table.rows.length * cols;
          let next: string | undefined;
          for (let i = at[0] * cols + at[1] + (e.shiftKey ? -1 : 1); i >= 0 && i < count && !next; i += e.shiftKey ? -1 : 1) {
            next = table.cells.get(`${Math.floor(i / cols)},${i % cols}`)?.text?.id;
          }
          // Shift+Tab in the FIRST cell stays there (as Word does): leaving the text sent the next letters typed
          // to the tool shortcuts.
          if (!next && e.shiftKey) return;
          finish(true);
          // From the LAST cell, Tab adds a row and goes on in it (as InDesign and Word do): a list is typed
          // without stopping to find the command for another row. One undo takes the row back.
          const tableId = tableIdOf(now!, nodeId);
          if (!next && !e.shiftKey && tableId) {
            const st = useScene.getState();
            const add = st.scene ? addRowOps(st.scene, tableId, table.rows.length - 1) : [];
            if (add.length > 0) {
              // An empty row is one line tall, not as tall as a last row that grew for a long text.
              add.push(...resizeTableOps(add.reduce(applyOp, st.scene!), tableId, "row", table.rows.length, Math.min(...table.rows)));
              st.beginGesture();
              st.endGesture(add);
              next = readTable(useScene.getState().scene!, tableId)?.cells.get(`${table.rows.length},0`)?.text?.id;
            }
            // Full: said, since Tab otherwise seems to have stopped working at the hundredth row.
            else if (table.rows.length >= MAX_TABLE_SIDE) useScene.setState({ notice: currentT().t("A table holds at most {n} rows: continue in a new table.", { n: MAX_TABLE_SIDE }) });
          }
          if (next) {
            useScene.getState().setSelection([next]);
            useScene.getState().beginTextEditing(next);
          }
        }
      }}
      className={`absolute m-0 block resize-none border-0 p-0 ${flowsOn ? "overflow-y-auto overflow-x-hidden" : "overflow-hidden"}`}
      style={{
        left: `${origin.x}px`,
        top: `${origin.y}px`,
        width: `${width}px`,
        minHeight: `${minHeight}px`,
        // The top one is set with the height, above.
        paddingLeft: `${insetOf(style) * camera.zoom}px`,
        paddingRight: `${insetOf(style) * camera.zoom}px`,
        paddingBottom: `${insetOf(style) * camera.zoom}px`,
        transform: rotated ? `rotate(${rotation}deg)` : undefined,
        transformOrigin: rotated ? transformOrigin : undefined,
        fontFamily: style?.fontFamily || DEFAULT_FONT_FAMILY,
        fontWeight: style?.fontWeight || DEFAULT_FONT_WEIGHT,
        fontSize: `${fontSize}px`,
        fontStyle: style?.italic ? "italic" : undefined,
        textTransform: style?.textCase === "upper" ? "uppercase" : style?.textCase === "lower" ? "lowercase" : undefined,
        lineHeight: `${lineHeight}px`,
        textAlign: style?.align ?? "left",
        // Tracking, so the field wraps where the canvas will.
        letterSpacing: style?.letterSpacing ? `${style.letterSpacing * camera.zoom}px` : undefined,
        fontFeatureSettings: style?.fontFeatures ? cssFeatureSettings(style.fontFeatures) : undefined,
        fontVariationSettings: style?.fontVariations ? cssVariationSettings(style.fontVariations) : undefined,
        fontKerning: style?.noKerning ? "none" : undefined,
        color: look.color,
        // See-through where the text reads on what is behind it (the canvas then leaves this text out), else a
        // ground it can be read on: white under a white label (a filled button's) hid every letter being typed.
        backgroundColor: typingGround(scene, node) ?? "transparent",
        // The node's OPACITY is NOT carried over here: it would make
        // the whole field semi-transparent, background included, and the text drawn
        // underneath would show through -- two overlapping, offset texts, that is the
        // flaw the coverage exists to avoid. It is always written at
        // 100%, and the opacity comes back on commit (it is part of the small visual
        // jump this choice accepts).
        // Same wrapping as the canvas layout (renderer/text.ts): wraps on
        // spaces, and a word wider than the line is broken instead of
        // sticking out.
        // Same wrapping as the canvas layout (renderer/text.ts): wraps on
        // spaces, and a word wider than the line is broken instead of
        // sporgere.
        overflowWrap: "anywhere",
        // The field is an affordance, not a white rectangle that appeared out of
        // nowhere: the outline says where one is writing and where the wrap
        // width ends. In the theme's accent blue (--accent token), the same
        // as the selection on the canvas.
        outline: "1px solid var(--accent)",
        outlineOffset: "0px",
      }}
    />
    </>
  );
}
