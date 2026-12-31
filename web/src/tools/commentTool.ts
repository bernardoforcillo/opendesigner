import { pinAt, pinsOf, placement } from "@/comments/pins";
import { hitTest } from "@/renderer/canvasRenderer";
import { useCommentsUi } from "@/store/commentsUi";
import { useScene } from "@/store/store";
import type { Tool, ToolContext } from "@/tools/types";

/** The thread whose pin is under the pointer, among the pins that are drawn. */
function threadUnder(e: PointerEvent, ctx: ToolContext): string | null {
  const scene = ctx.getScene();
  if (!scene || Object.keys(scene.comments).length === 0) return null;
  const w = ctx.toWorld(e);
  const pageId = useScene.getState().currentPageId ?? scene.pages[0]?.id ?? "";
  return pinAt(pinsOf(scene, pageId, useCommentsUi.getState().showResolved), w.x, w.y, ctx.getCamera().zoom)?.threadId ?? null;
}

function openThread(id: string): void {
  const ui = useCommentsUi.getState();
  ui.setActive(id);
  ui.requestReveal();
}

// Under this distance (SCREEN px) a press on a pin is a click.
const CLICK_PX = 4;

/**
 * A click on a pin opens its thread with the Select tool too: it used to select the shape below, and the comment
 * stayed closed. A drag that starts on a pin still belongs to what is below it.
 */
export function withCommentPins(base: Tool): Tool {
  let press: { id: string; down: PointerEvent } | null = null;
  return {
    ...base,
    onPointerDown(e, ctx) {
      const id = e.shiftKey ? null : threadUnder(e, ctx);
      press = id ? { id, down: e } : null;
      if (!press) base.onPointerDown?.(e, ctx);
    },
    onPointerMove(e, ctx) {
      if (press) {
        if (Math.hypot(e.clientX - press.down.clientX, e.clientY - press.down.clientY) < CLICK_PX) return;
        const { down } = press;
        press = null;
        base.onPointerDown?.(down, ctx);
      }
      base.onPointerMove?.(e, ctx);
    },
    onPointerUp(e, ctx) {
      if (!press) return base.onPointerUp?.(e, ctx);
      openThread(press.id);
      press = null;
    },
    onDeactivate(ctx) {
      press = null;
      base.onDeactivate?.(ctx);
    },
  };
}

// COMMENT TOOL: a click on a pin opens its thread; a click anywhere else drops a new pin
// (attached to the node under the pointer, or free on the page) and asks for its text in
// the Comments panel. It never writes the document: the comment is created when the text
// is sent (ui/CommentsPanel.tsx).
export function createCommentTool(): Tool {
  return {
    id: "comment",
    cursor: "crosshair",
    onPointerDown(e, ctx) {
      const scene = ctx.getScene();
      if (!scene) return;
      const w = ctx.toWorld(e);
      const zoom = ctx.getCamera().zoom;
      const pageId = useScene.getState().currentPageId ?? scene.pages[0]?.id ?? "";
      const thread = threadUnder(e, ctx);
      if (thread) return openThread(thread);
      const ui = useCommentsUi.getState();
      const nodeId = hitTest(scene, w.x, w.y, zoom, pageId);
      ui.setDraft(placement(scene, nodeId, pageId, w.x, w.y));
      ui.requestReveal();
    },
    onKeyDown(e) {
      if (e.key !== "Escape" || !useCommentsUi.getState().draft) return;
      useCommentsUi.getState().setDraft(null);
      return true;
    },
    onDeactivate() {
      useCommentsUi.getState().setDraft(null);
    },
  };
}

export const commentTool = createCommentTool();
