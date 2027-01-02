import { insertDiagram } from "@/diagram/insert";
import { renderBoard, type BoardClient } from "@/board/board";
import { addNoteTo, boardUnder } from "@/board/joinBoard";
import { nextNoteColor } from "@/board/noteColor";
import { useScene } from "@/store/store";
import type { Tool } from "@/tools/types";

// "STICKY" (N, in the Board). A click drops a sticky note centered on the pointer. The note is drawn
// by the server (the same function as the Whiteboard dialog and the MCP tool), so it is the same
// object whichever way it was made; one gesture, one undo step, the note is selected in the end. Its text opens for typing,
// with the placeholder selected, and the tool is put down like the others: what one typed after dropping a note
// used to land on the canvas, a shortcut per letter.

export function createStickyTool(client?: BoardClient): Tool {
  return {
    id: "sticky",
    cursor: "crosshair",

    onPointerUp(e, ctx) {
      const at = ctx.toWorld(e);
      void renderBoard({ kind: "sticky", color: nextNoteColor() }, client)
        .then((res) => {
          const { scene, currentPageId } = useScene.getState();
          const board = scene ? boardUnder(scene, currentPageId ?? scene.pages[0]?.id ?? "", at.x, at.y) : null;
          if (!(board && addNoteTo(board, res, at)) && insertDiagram(res, at) === null) return;
          const text = res.nodes.find((n) => n.shape.case === "text");
          if (!text) return;
          useScene.getState().setSelection([text.id]);
          useScene.getState().beginTextEditing(text.id, true);
        })
        .catch(() => { /* the server did not answer: nothing was drawn, nothing to undo */ });
      ctx.toolDone?.();
    },
  };
}

export const stickyTool = createStickyTool();
