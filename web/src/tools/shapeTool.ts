import { drawTarget } from "@/tools/drawParent";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { NodeSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import { normalizeRect } from "@/canvas/geometry";
import { nextOrderKey } from "@/store/orderKey";
import { useScene } from "@/store/store";
import { drawnOnGrid, snapStep } from "@/store/viewPrefs";
import { makeCreateNodeOp, uuid } from "@/tools/ops";
import type { Tool, ToolContext, ToolId } from "@/tools/types";
import type { SceneState } from "@/store/types";

// Under this threshold (SCREEN px, hence independent of zoom) a drag is
// considered a click: without a threshold, at high zoom a half-pixel jitter
// would create a shape 0.008 world units wide, invisible and ungraspable.
const CLICK_SLOP_PX = 3;

/** "Frame 1", "Frame 2"...: the next free number for `base` in the document, so two screens never share a name
 *  and a flow reads "Frame 1 -> Frame 2" instead of "Frame -> Frame". An un-numbered "Frame" counts as taken. */
export function nextName(scene: SceneState | null, base: string): string {
  let max = 0;
  if (scene) {
    for (const n of scene.nodes.values()) {
      if (n.name === base) max = Math.max(max, 1);
      else if (n.name.startsWith(base + " ")) {
        const k = Number(n.name.slice(base.length + 1));
        if (Number.isInteger(k) && k > 0) max = Math.max(max, k);
      }
    }
  }
  return `${base} ${max + 1}`;
}

/**
 * Where the drag "is" for the shape being drawn: with Shift held, the far corner is pulled onto the diagonal,
 * so the shape comes out with equal sides (a square, a circle), as in every drawing tool.
 */
export function constrainedCorner(anchor: { x: number; y: number }, p: { x: number; y: number }, square: boolean): { x: number; y: number } {
  if (!square) return p;
  const dx = p.x - anchor.x, dy = p.y - anchor.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: anchor.x + (dx < 0 ? -side : side), y: anchor.y + (dy < 0 ? -side : side) };
}

export interface ShapeToolConfig {
  id: ToolId;
  name: string;
  defaultWidth: number;
  defaultHeight: number;
  // A function, not a shared object: each gesture must receive a fresh
  // init, so create() never receives the same reference twice.
  shape: () => MessageInitShape<typeof NodeSchema>["shape"];
  // The starting fill color. Absent = the shape gray.
  // A frame instead starts transparent-white: it is a container, not a shape.
  fill?: { r: number; g: number; b: number; a: number } | null;
}

// rectTool and ellipseTool are the same creation gesture (down/move/up,
// click threshold, preview via the store marquee, abandon on deactivate):
// the only real difference between the two is the emitted shape, isolated here in
// ShapeToolConfig. If a third shape tool stopped fitting in here with
// >80% of literally identical code, it should be written by hand.
export function makeShapeTool(config: ShapeToolConfig): Tool {
  let anchor: { x: number; y: number } | null = null;

  // The preview reuses the store's marquee rectangle: it is already in
  // world coordinates and is already drawn by the overlay, so there is no need for a
  // second channel just for creation feedback.
  const preview = (b: { x: number; y: number; width: number; height: number } | null) =>
    useScene.getState().setMarquee(b);

  return {
    id: config.id,
    cursor: "crosshair",

    onPointerDown(e, ctx) {
      anchor = ctx.toWorld(e);
      preview({ ...anchor, width: 0, height: 0 });
    },

    onPointerMove(e, ctx) {
      if (!anchor) return;
      const p = constrainedCorner(anchor, ctx.toWorld(e), e.shiftKey === true);
      preview(normalizeRect(anchor.x, anchor.y, p.x, p.y));
    },

    onPointerUp(e, ctx) {
      if (!anchor) return;
      const p = constrainedCorner(anchor, ctx.toWorld(e), e.shiftKey === true);
      const box = normalizeRect(anchor.x, anchor.y, p.x, p.y);
      const pressed = anchor;
      anchor = null;
      preview(null);

      const slop = CLICK_SLOP_PX / ctx.getCamera().zoom; // screen px -> world units
      const width = box.width < slop ? config.defaultWidth : box.width;
      const height = box.height < slop ? config.defaultHeight : box.height;

      // `box` is in WORLD coordinates, the model wants them relative to the PARENT (canvas/transform.ts).
      // On a page the two coincide; inside a screen `drawTarget` brings them into its space.
      // The page is the CURRENT one (store view state), not a fixed "page1".
      // Drawn on a screen, it belongs to that screen (tools/drawParent.ts); elsewhere, to the current page.
      const target = drawTarget(ctx.getScene(), useScene.getState().currentPageId ?? "page1", pressed, { x: box.x, y: box.y, width, height }, box.width < slop && box.height < slop);
      const drawn = drawnOnGrid({ x: target.x, y: target.y, width, height }, e.altKey ? 0 : snapStep(ctx.getScene()));
      const node = create(NodeSchema, {
        id: uuid(),
        parentId: target.parentId,
        orderKey: nextOrderKey(ctx.getScene()),
        name: nextName(ctx.getScene(), config.name),
        visible: true,
        opacity: 1,
        ...drawn,
        fills: config.fill === null
          ? []
          : [{ kind: { case: "solid", value: { color: config.fill ?? { r: 0.6, g: 0.6, b: 0.65, a: 1 } } } }],
        shape: config.shape(),
      });
      // Creation goes through the gesture cycle like ANY other change
      // (move, resize, delete): beginGesture + endGesture with the single final op.
      // It is not a formality -- the undo entry is built ONLY
      // inside endGesture (store.ts), so a direct submit here would make
      // drawing the only non-undoable action of the editor. A one-op
      // gesture is still ONE op on the wire: endGesture submits
      // exactly finalOps.
      const store = useScene.getState();
      store.beginGesture();
      // The new shape is the selection, so its properties are on screen at once and it can be nudged, resized or
      // restyled without a click to find it. Set with the gesture OPEN, as the pen tool does: endGesture reconciles
      // the selection against the FINAL scene, so it may name an id that exists only after the op.
      store.setSelection([node.id]);
      store.endGesture([makeCreateNodeOp(node)]);
      // One shape per use of the tool: back to Select, like Figma.
      ctx.toolDone?.();
    },

    // Escape before letting go: nothing is drawn, and the tool stays in hand for another try.
    onKeyDown(e) {
      if (e.key !== "Escape" || !anchor) return;
      anchor = null;
      preview(null);
      return true;
    },

    // Abandoned gesture (tool change, pointercancel, unmount): no op.
    onDeactivate(_ctx: ToolContext) {
      if (!anchor) return;
      anchor = null;
      preview(null);
    },
  };
}
