import { renderBoard, type BoardRequest } from "@/board/board";
import { showWholeSelection } from "@/canvas/zoomCommands";
import { clearCenter, insertDiagram } from "@/diagram/insert";
import { viewportCenter } from "@/tools/svgImport";

/**
 * Draws a whiteboard object and drops it in the middle of the view, all of it in sight: one undo step. false when it
 * cannot be inserted (no document, or another edit going on); a refusal of the server is thrown (BoardError).
 */
export async function placeBoard(request: BoardRequest): Promise<boolean> {
  const res = await renderBoard(request);
  // A note or a small table may well be meant for what is in view; a whole board is not.
  const at = viewportCenter();
  if (insertDiagram(res, request.kind === "sticky" || request.kind === "table" ? at : clearCenter(at, res)) === null) return false;
  showWholeSelection();
  return true;
}
