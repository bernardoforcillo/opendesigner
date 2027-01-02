import { create } from "@bufbuild/protobuf";
import { runZoom } from "@/canvas/zoomCommands";
import { NodeSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import { contentWorldBounds } from "@/store/groups";
import { nextOrderKey } from "@/store/orderKey";
import { useScene } from "@/store/store";
import { isScreenNode } from "@/flow/screens";
import { SCREEN_GAP, SCREEN_H, SCREEN_W } from "@/templates/builder";
import { makeCreateNodeOp, uuid } from "@/tools/ops";
import { nextName } from "@/tools/shapeTool";

/** The sizes offered by name: with the Frame tool in hand, and in the palette. In pixels, as a page with no size is. */
export const SCREEN_SIZES = [
  { name: "Phone", width: SCREEN_W, height: SCREEN_H },
  { name: "Tablet", width: 820, height: 1180 },
  { name: "Desktop", width: 1440, height: 1024 },
  { name: "Square post", width: 1080, height: 1080 },
  { name: "Portrait post", width: 1080, height: 1350 },
  { name: "Social story", width: 1080, height: 1920 },
  { name: "Slide 16:9", width: 1920, height: 1080 },
] as const;

/**
 * Puts a screen on the page, ready to fill: of the `size` asked, else as large as the one before it, or as a phone; to the right of what is
 * there, in view and selected. ONE gesture. Returns whether it did.
 *
 * The button of the first steps picked up the Frame tool: nothing was seen to happen, and who had never dragged a
 * rectangle did not know that it was theirs to do.
 */
export function addScreen(size?: { name: string; width: number; height: number }): boolean {
  const store = useScene.getState();
  const scene = store.scene;
  const parentId = store.currentPageId ?? scene?.pages[0]?.id;
  if (!scene || !parentId) return false;
  const there = [...scene.nodes.values()].filter((n) => n.parentId === parentId && n.visible)
    .map((n) => ({ n, b: contentWorldBounds(scene, n) })).filter((o) => o.b !== null).map((o) => ({ n: o.n, b: o.b! }));
  const right = Math.max(...there.map((o) => o.b.x + o.b.width));
  const before = there.filter((o) => isScreenNode(o.n)).sort((a, b) => b.b.x - a.b.x)[0];
  const top = before ?? [...there].sort((a, b) => a.b.y - b.b.y)[0];
  const node = create(NodeSchema, {
    id: uuid(), parentId, orderKey: nextOrderKey(scene), name: nextName(scene, size?.name ?? "Screen"), visible: true, opacity: 1,
    x: there.length > 0 ? Math.round(right + SCREEN_GAP) : 0, y: top ? Math.round(top.b.y) : 0,
    width: size?.width ?? before?.n.width ?? SCREEN_W, height: size?.height ?? before?.n.height ?? SCREEN_H,
    fills: [{ kind: { case: "solid", value: { color: { r: 1, g: 1, b: 1, a: 1 } } } }],
    shape: { case: "frame", value: { clipsContent: true } },
  });
  store.beginGesture();
  // endGesture reconciles the selection against the FINAL scene, so it can already name the screen.
  store.setSelection([node.id]);
  store.endGesture([makeCreateNodeOp(node)]);
  runZoom("fit");
  return true;
}
