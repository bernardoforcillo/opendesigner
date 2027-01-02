import type { Bounds } from "@/canvas/geometry";
import { keptIn, sheetRoom } from "@/tools/sheetRoom";
import { drawTarget } from "@/tools/drawParent";
import { create } from "@bufbuild/protobuf";
import { NodeSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import { newInkColor } from "@/canvas/typingGround";
import { normalizeRect } from "@/canvas/geometry";
import { nextOrderKey } from "@/store/orderKey";
import { useScene } from "@/store/store";
import { verticalOf } from "@/store/docSettings";
import { drawnOnGrid, snapStep } from "@/store/viewPrefs";
import { toPbNode, toPbTextStyle } from "@/store/types";
import type { SceneState, TextStyleLite } from "@/store/types";
import { childrenOf } from "@/store/tree";
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_LINE_HEIGHT,
} from "@/renderer/text";
import { emptyTextArea, runningText } from "@/store/runningText";
import { makeCreateNodeOp, uuid } from "@/tools/ops";
import type { Tool, ToolContext } from "@/tools/types";

// Same threshold as shapeTool.ts (SCREEN px, independent of zoom): below it,
// a drag is a click.
const CLICK_SLOP_PX = 3;

/** The narrowest a clicked text is made to fit its screen: below this it is allowed to stick out. */
const MIN_TEXT_WIDTH = 40;
export const DEFAULT_TEXT_WIDTH = 200;
// A single line at the default size, derived from the same defaults of the
// renderer (renderer/text.ts) instead of a magic number duplicated here: if
// those defaults change, the tool's initial box stays consistent without
// having to touch this file.
export const DEFAULT_TEXT_HEIGHT = DEFAULT_FONT_SIZE * DEFAULT_LINE_HEIGHT;

// The style EVERY text node is born with: explicit, not the zeros that
// TextStyleLite tolerates elsewhere (store/types.ts keeps them on purpose to
// stay indistinguishable from core.Apply until a SetText touches them). A
// freshly created node never went through a SetText with style_present, so it
// must already read with the right font before the user even types a
// letter.
const DEFAULT_TEXT_STYLE: TextStyleLite = {
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: DEFAULT_FONT_SIZE,
  fontWeight: DEFAULT_FONT_WEIGHT,
  lineHeight: DEFAULT_LINE_HEIGHT,
  align: "left",
};

/**
 * The size a text is born with. 16 px is right on a phone; on a post of 1080 px, or on a poster, it was a speck, and the
 * first thing to do was always to make it four times as large. In a Design document it goes by what it is written on:
 * the first is its title, and what comes after a title, or is pasted (`body`), is half as large.
 */
function startSize(scene: SceneState | null, parentId: string, body = false): number {
  if (!scene || verticalOf(scene) !== "design") return DEFAULT_FONT_SIZE;
  const on = scene.nodes.get(parentId) ?? scene.pages.find((p) => p.id === parentId);
  const side = Math.min(on?.width ?? 0, on?.height ?? 0);
  const title = Math.round((side * 0.06) / 4) * 4;
  const after = body || childrenOf(scene, parentId).some((n) => n.visible && (n.text?.style.fontSize ?? 0) >= title);
  return Math.max(DEFAULT_FONT_SIZE, after ? Math.round(title / 8) * 4 : title);
}

// An explicit fill: without one the node would fall back to the 0.8 gray shared with shapes
// (renderer/canvasRenderer.ts::cssColor), unreadable for text. Which colour: canvas/typingGround.ts.
const textFill = (scene: SceneState | null, parentId: string, orderKey: string, x: number, y: number) => ({
  kind: { case: "solid" as const, value: { color: scene ? newInkColor(scene, { id: "", parentId, orderKey, x, y, width: 0, height: 0 }) : { r: 0, g: 0, b: 0, a: 1 } } },
});

/** How wide pasted text is set before it wraps. */
export const PASTED_TEXT_WIDTH = 320;
const PASTE_STEP = 16;

/**
 * Puts plain text on the page as a text layer centred on `point`: what Ctrl+V does with text copied in
 * another application. One gesture, so one Ctrl+Z removes it; the layer is selected, not opened for editing
 * (the person pasted finished words, and can double-click to change them).
 *
 * The height is an estimate from the number of lines the text will take at the default size: the renderer
 * lays the text out by its width, and the box only has to be near enough for the handles to make sense.
 *
 * `below`: a box of the page to go under instead, flush with its left side. `letters`: how long a line it must have room for,
 * when that is more than the text has.
 */
export function pasteTextAt(text: string, point: { x: number; y: number }, { below, letters = 0 }: { below?: Bounds; letters?: number } = {}): string | null {
  if (below) point = { x: below.x + below.width / 2, y: below.y + below.height + 1 };
  const store = useScene.getState();
  const scene = store.scene;
  const content = text.replace(/\r\n?/g, "\n").trim();
  if (!scene || store.gesture || content === "") return null;
  // On a sheet, between its margins: the words were on the fold of a spread, or past the edge of a small page.
  const pageId = store.currentPageId ?? scene.pages[0]?.id ?? "page1";
  const room = sheetRoom(scene, pageId);
  const on = drawTarget(scene, pageId, point, { ...point, width: 0, height: 0 }, true).parentId;
  const fontSize = startSize(scene, on, true);
  const full = (PASTED_TEXT_WIDTH * fontSize) / DEFAULT_FONT_SIZE;
  const widest = Math.min(full, room?.width ?? full);
  const perLine = Math.max(1, Math.floor(widest / (fontSize * 0.55)));
  const longest = Math.max(letters, ...content.split("\n").map((l) => l.length));
  const width = Math.min(widest, Math.max(MIN_TEXT_WIDTH, Math.ceil(longest * fontSize * 0.6)));
  const lines = content.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  const height = lines * fontSize * DEFAULT_LINE_HEIGHT;
  if (below) point = { x: below.x + width / 2, y: below.y + below.height + (height + fontSize / 2) / 2 };
  const box = { ...keptIn(room, { x: point.x - width / 2, y: point.y - height / 2, width, height }), width, height };
  const target = drawTarget(scene, pageId, point, box);
  // A second paste in the same view would land exactly on the first and hide it: step aside until the spot is free.
  const taken = (x: number, y: number) => [...scene.nodes.values()].some((n) => n.parentId === target.parentId && n.x === x && n.y === y);
  while (taken(target.x, target.y)) { target.x += PASTE_STEP; target.y += PASTE_STEP; }
  const id = uuid();
  const node = create(NodeSchema, {
    id, parentId: target.parentId, orderKey: nextOrderKey(scene), name: content.split("\n")[0].slice(0, 40),
    visible: true, opacity: 1, x: target.x, y: target.y, width, height,
    fills: [textFill(scene, target.parentId, nextOrderKey(scene), target.x, target.y)],
    shape: { case: "text", value: { content, style: toPbTextStyle({ ...DEFAULT_TEXT_STYLE, fontSize }) } },
  });
  store.endTextEditing();
  store.beginGesture();
  store.setSelection([id]);
  store.endGesture([makeCreateNodeOp(node)]);
  return id;
}

// The text tool ONLY creates (like rectTool/ellipseTool), but does not reuse
// makeShapeTool: a text node is not "a shape with a different shape" -- it is born
// with empty content, an explicit style, and above all it enters editing RIGHT
// after creation, which no shape tool does. The down/move/up gesture with
// click threshold is still the same pattern, written out in full
// here instead of forcing it into the shared abstraction (see the comment in
// shapeTool.ts about the >80% literally identical code that would
// otherwise justify reuse).
export function createTextTool(): Tool {
  let anchor: { x: number; y: number } | null = null;

  // The preview reuses the store's marquee rectangle, like shapeTool:
  // it is already in world coordinates and is already drawn by the overlay.
  const preview = (b: { x: number; y: number; width: number; height: number } | null) =>
    useScene.getState().setMarquee(b);

  return {
    id: "text",
    cursor: "text",

    onPointerDown(e, ctx) {
      anchor = ctx.toWorld(e);
      preview({ ...anchor, width: 0, height: 0 });
    },

    onPointerMove(e, ctx) {
      if (!anchor) return;
      const p = ctx.toWorld(e);
      preview(normalizeRect(anchor.x, anchor.y, p.x, p.y));
    },

    onPointerUp(e, ctx) {
      if (!anchor) return;
      const p = ctx.toWorld(e);
      const box = normalizeRect(anchor.x, anchor.y, p.x, p.y);
      const pressed = anchor;
      anchor = null;
      preview(null);

      // screen px -> world units (like shapeTool): below the threshold it is a click,
      // not a drag, regardless of zoom.
      const slop = CLICK_SLOP_PX / ctx.getCamera().zoom;
      // A click uses the default size; a drag uses the dragged
      // dimensions -- the width becomes the wrap width (Task 3:
      // layoutText uses it as maxWidth). With empty content the layout
      // still produces height 0 until something is typed, but the box height
      // remains a sensible starting point for the handles.
      const clicked = box.width < slop && box.height < slop;
      const on = drawTarget(ctx.getScene(), useScene.getState().currentPageId ?? "page1", pressed, { ...box, width: box.width < slop ? DEFAULT_TEXT_WIDTH : box.width }, clicked).parentId;
      const start = startSize(ctx.getScene(), on);
      // In a box drawn by hand, no taller than the box.
      const fontSize = box.height < slop ? start : Math.max(DEFAULT_FONT_SIZE, Math.min(start, Math.floor(box.height / DEFAULT_LINE_HEIGHT)));
      const width = box.width < slop ? (DEFAULT_TEXT_WIDTH * fontSize) / DEFAULT_FONT_SIZE : box.width;
      const height = box.height < slop ? fontSize * DEFAULT_LINE_HEIGHT : box.height;

      const id = uuid();
      // Drawn on a screen, it belongs to that screen (tools/drawParent.ts); elsewhere, to the current page.
      const target = drawTarget(ctx.getScene(), useScene.getState().currentPageId ?? "page1", pressed, { x: box.x, y: box.y, width, height }, clicked);
      // A click on an empty page of a book that has a running text goes on with it: the whole text area, in its style.
      // It was a label 200 wide across the margin, in the font of a screen, and a chapter started with four corrections.
      const scene = ctx.getScene();
      const room = scene && clicked ? emptyTextArea(scene, target.parentId, pressed) : null;
      const body = room ? runningText(scene!) : null;
      const sheet = scene?.pages.find((p) => p.id === target.parentId)?.width;
      const edge = sheet && fontSize > DEFAULT_FONT_SIZE && target.x < sheet ? sheet - target.x : Infinity;
      const node = create(NodeSchema, body ? {
        id, parentId: target.parentId, orderKey: nextOrderKey(scene), name: "Text", visible: true, opacity: 1, ...room,
        fills: toPbNode(body.like).fills,
        shape: { case: "text", value: { content: "", style: toPbTextStyle(body.like.text!.style), paragraphStyles: [body.styleId] } },
      } : {
        id,
        parentId: target.parentId,
        orderKey: nextOrderKey(ctx.getScene()),
        name: "Text",
        visible: true,
        opacity: 1,
        ...drawnOnGrid({
          x: target.x,
          y: target.y,
          // A clicked text on a screen, or on a sheet, stops at its edge instead of sticking out of it.
          width: box.width < slop ? Math.min(width, Math.max(MIN_TEXT_WIDTH, target.room ?? edge)) : width,
          height,
        }, e.altKey ? 0 : snapStep(ctx.getScene())),
        // Not dragged, the height is that of one line, which the box follows from then on.
        ...(box.height < slop ? { height } : {}),
        fills: [textFill(ctx.getScene(), target.parentId, nextOrderKey(ctx.getScene()), target.x, target.y)],
        shape: { case: "text", value: { content: "", style: toPbTextStyle({ ...DEFAULT_TEXT_STYLE, fontSize }) } },
      });

      const store = useScene.getState();

      // Closes any previous editing session BEFORE opening the
      // creation gesture. store.beginTextEditing would close it anyway on its
      // own (guard in the store, for every caller), but it would do so AFTER --
      // and the order matters, because each close may delete a node left
      // empty, i.e. may leave an undo entry. Closing afterwards, the stack
      // would become [create t1, create t2, delete t1]: the first Ctrl+Z
      // would RESURRECT the empty node t1 instead of undoing the creation
      // just made. Closing here the order is the user's chronological one
      // ([create t1, delete t1, create t2]) and Ctrl+Z always undoes the last thing
      // seen. The order key is still derived from the scene BEFORE the
      // cleanup (node is already built): a deleted id does not free its
      // key for the next node.
      store.endTextEditing();

      // Creation = one gesture (one undo entry), like every other tool. The
      // node is selected IMMEDIATELY, with the gesture still open: the store reconciles
      // the selection against the FINAL scene at endGesture (store.ts), so
      // it can refer to an id that exists only after the final op (the same
      // mechanism described in the endGesture comment).
      store.beginGesture();
      store.setSelection([id]);
      store.endGesture([makeCreateNodeOp(node)]);

      // Enters editing IMMEDIATELY (per the brief): different from
      // rect/ellipse, which remain creation-only tools. The actual editing
      // session -- ITS gesture, the overlaid textarea -- belongs to
      // Task 5: here only the flag that tells it which node is turned on.
      store.beginTextEditing(id);
      // The tool has done its one job: back to Select, like the shapes (and Figma). The text stays in edit mode,
      // which lives in the store and not in the tool, so typing carries on and a click elsewhere just selects.
      ctx.toolDone?.();
    },

    // Escape before letting go: nothing is drawn, and the tool stays in hand for another try.
    onKeyDown(e) {
      if (e.key !== "Escape" || !anchor) return;
      anchor = null;
      preview(null);
      return true;
    },

    // Abandoned gesture (tool change, pointercancel, unmount): no op,
    // no editing.
    onDeactivate(_ctx: ToolContext) {
      if (!anchor) return;
      anchor = null;
      preview(null);
    },
  };
}

export const textTool = createTextTool();
