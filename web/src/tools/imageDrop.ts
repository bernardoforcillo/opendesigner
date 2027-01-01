import { drawTarget } from "@/tools/drawParent";
import { create } from "@bufbuild/protobuf";
import { NodeSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { keptIn, sheetRoom } from "@/tools/sheetRoom";
import { contentWorldBounds } from "@/store/groups";
import { isThreaded } from "@/store/threads";
import { META_WRAP } from "@/store/wrap";
import { nextOrderKey, orderKeyBetween } from "@/store/orderKey";
import { uploadAsset, type AssetRef } from "@/rpc/assets";
import { makeCreateNodeOp, uuid } from "@/tools/ops";
import { importSvgFile, isSvgFile, viewportCenter } from "@/tools/svgImport";
import { currentT } from "@/i18n";
import { shownError } from "@/i18n/errors";
import { pickFiles } from "@/ui/pickFile";

// DROP AN IMAGE ONTO THE CANVAS (track 3, task 3).
//
// The full path of a drop, in this order:
//   1. MEASURE the file locally (the natural aspect, and the proof that it is
//      a decodable image);
//   2. UPLOAD it to POST /assets-api/{docId}, which answers with the sha256;
//   3. create the node with the HASH -- never the bytes -- in ONE gesture only.
//
// The measuring comes before the upload on purpose: a file the browser cannot
// decode does not even reach the server, and the aspect is needed anyway to
// size the node. The upload comes before creation because the node needs
// the hash: creating first and fixing afterwards would mean two ops for
// a single action, and a node that for an instant points at nothing.

/**
 * The maximum long side (in world units) of a freshly dropped image.
 *
 * A 4000 px photo would otherwise land twenty screens wide: you see
 * a gray corner and it seems that something else happened. The shrinking is
 * PROPORTIONAL, so it never distorts; the user can enlarge it afterwards.
 */
export const MAX_DROP_SIZE = 512;

/** The offset between several images dropped together. */
export const STACK_OFFSET = 16;

/** Said for a file that is not a picture, in the reader's language, naming the file. */
const notAnImage = (file: File) => currentT().t("{name} is not an image the browser can read. Use PNG, JPEG, GIF, WebP or SVG.", { name: file.name || "?" });

/** The natural dimensions of an image file, in pixels. */
export interface NaturalSize {
  width: number;
  height: number;
}

// The two surrounding dependencies (an image decoder and the network): neither
// exists outside a browser, and that is what makes this path
// verifiable without one.
export interface ImageDropDeps {
  measure: (file: Blob) => Promise<NaturalSize>;
  upload: (docId: string, file: Blob) => Promise<AssetRef>;
}

/**
 * The natural dimensions of a file, measured by the browser.
 *
 * It goes through an `<img>` and an object URL rather than `createImageBitmap`
 * because the question is "how big is it", not "give me the decoded pixels": an
 * ImageBitmap would be a decoded copy to close right afterwards. The URL is
 * revoked in every case, success or not -- otherwise every dropped file
 * would leave a live blob for the whole session.
 */
export function measureImage(file: Blob): Promise<NaturalSize> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (fn: () => void) => {
      URL.revokeObjectURL(url);
      fn();
    };
    img.onload = () =>
      done(() =>
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? resolve({ width: img.naturalWidth, height: img.naturalHeight })
          : reject(new Error("image has zero size")),
      );
    img.onerror = () => done(() => reject(new Error("image cannot be decoded")));
    img.src = url;
  });
}

export const defaultDeps: ImageDropDeps = {
  measure: measureImage,
  upload: (docId, file) => uploadAsset(docId, file),
};

/**
 * The node box for an image of natural size `size` dropped at
 * `point`: natural aspect, long side at most MAX_DROP_SIZE, CENTERED on the
 * point.
 *
 * Centered and not with the corner on the cursor: a drop has no dragged
 * rectangle to anchor a corner to, and the user is indicating WHERE the image
 * should be. With the top-left corner on the pointer, a large photo
 * would end up almost entirely to the bottom right of where it was
 * dropped.
 */
export function dropBox(size: NaturalSize, point: { x: number; y: number }) {
  const longest = Math.max(size.width, size.height);
  const scale = longest > MAX_DROP_SIZE ? MAX_DROP_SIZE / longest : 1;
  const width = size.width * scale;
  const height = size.height * scale;
  return { x: Math.round(point.x - width / 2), y: Math.round(point.y - height / 2), width, height };
}

/**
 * Where a picture lands: the screen under the point, or the page. On a screen it is never larger than the screen
 * (a 512 px picture on a 393 px phone stuck out on both sides, cut off, to be shrunk by hand each time); one that
 * had to shrink is also kept whole inside. A picture that fits stays centred on the point.
 * A page with a size is the same thing: a picture dropped on the sheet is no larger than the room between its margins.
 */
function landing(scene: SceneState, pageId: string, size: NaturalSize, point: { x: number; y: number }) {
  const box = dropBox(size, point);
  const target = drawTarget(scene, pageId, point, box);
  const screen = target.parentId === pageId ? undefined : scene.nodes.get(target.parentId);
  const page = scene.pages.find((p) => p.id === pageId);
  const onSheet = !!page?.width && !!page.height && point.x >= 0 && point.y >= 0 && point.x <= page.width && point.y <= page.height;
  const room = screen ? { x: 0, y: 0, width: screen.width, height: screen.height } : onSheet ? sheetRoom(scene, pageId) : null;
  const scale = room ? Math.min(room.width / box.width, room.height / box.height) : 1;
  if (!room || !(scale > 0 && scale < 1)) return { ...box, ...target };
  const width = box.width * scale, height = box.height * scale;
  const at = keptIn(room, { x: target.x + (box.width - width) / 2, y: target.y + (box.height - height) / 2, width, height });
  return { parentId: target.parentId, width, height, x: Math.round(at.x), y: Math.round(at.y) };
}

/**
 * Does a picture put there stand on a story that runs through frames? Its text then flows around the picture: it used
 * to go under it, unseen, until the option was found at the foot of the panel. Not on a text by itself: the title of a
 * cover is meant to lie with the picture, not to be pushed out of its box.
 */
function standsOnStory(scene: SceneState, at: { parentId: string; x: number; y: number; width: number; height: number }): boolean {
  return [...scene.nodes.values()].some((n) => n.kind === "text" && n.visible && n.parentId === at.parentId && !n.fromMaster
    && n.x < at.x + at.width && n.x + n.width > at.x && n.y < at.y + at.height && n.y + n.height > at.y && isThreaded(scene, n.id));
}

/** The files of a drag. Empty when there are none (text, link, …). */
export function imageFilesOf(dt: DataTransfer | null): File[] {
  return dt?.files ? Array.from(dt.files) : [];
}

/** Does a drag carry files? It is the dragover question, where `files`
 *  are not yet readable and there is only the list of types. */
export function carriesFiles(dt: DataTransfer | null): boolean {
  const types = dt?.types;
  return types ? Array.from(types).includes("Files") : false;
}

/**
 * Drops files onto the canvas: uploads the images and creates the nodes.
 *
 * Returns the created ids (empty if nothing landed). Every failure --
 * a file that is not an image, a rejected upload -- ends up in `notice` and
 * not in `lastError`: no change was undone, it was not even
 * attempted. It is the same channel as export and unsupported paste.
 */
export async function dropImages(
  files: readonly File[],
  point: { x: number; y: number },
  deps: ImageDropDeps = defaultDeps,
): Promise<string[]> {
  const docId = useScene.getState().scene?.id;
  if (!docId || files.length === 0) return [];

  // SVGs are NOT raster images: they are imported as editable NODES
  // (tools/svgImport.ts), one per file, centered on the drop point and
  // each in its own gesture. The rest of the drop proceeds as usual.
  const svgs = files.filter(isSvgFile);
  if (svgs.length > 0) {
    const rest = files.filter((f) => !isSvgFile(f));
    const restIds = rest.length > 0 ? await dropImages(rest, point, deps) : [];
    const svgIds: string[] = [];
    for (const [i, f] of svgs.entries()) {
      const id = await importSvgFile(f, { x: point.x + i * STACK_OFFSET, y: point.y + i * STACK_OFFSET });
      if (id) svgIds.push(id);
    }
    return [...restIds, ...svgIds];
  }
  // Same guard as paste and undo/redo (store.ts): with a gesture open the ops
  // would enter the BASE of the gesture in progress, and the next pointerup
  // would rebuild the scene on a state that is not the starting one.
  if (useScene.getState().gesture) return [];

  // Measure and upload in PARALLEL across files (they are independent and each is
  // a network round trip), but the result stays indexed: the order of the created nodes
  // is that of the dropped files, not the one in which the server answered.
  //
  // Every successful outcome carries the INDEX of the file it comes from. It is
  // the only way to get back to the file after the failed ones have been discarded:
  // reindexing `files` with the position in the filtered list means
  // reading the WRONG file name as soon as one of the previous ones fails -- and
  // that name ends up in a CreateNode op, i.e. on disk and in the panel.
  useScene.getState().clearNotice(); // what an earlier file was refused for is not about these
  const results = await Promise.all(
    files.map(async (
      file,
      index,
    ): Promise<{ ref: AssetRef; size: NaturalSize; index: number } | string> => {
      // The type declared by the operating system is a CHEAP filter,
      // not the authority: it serves to avoid decoding (and uploading) the two-gigabyte
      // video someone dragged by mistake. An EMPTY type --
      // unknown extension -- says nothing and goes on to the measuring, which is what
      // really decides.
      if (file.type !== "" && !file.type.startsWith("image/")) {
        return notAnImage(file);
      }
      let size: NaturalSize;
      try {
        size = await deps.measure(file);
      } catch {
        // The type declared by the operating system decides nothing (it may be
        // ""): it is the measuring that says whether the browser can read this file -- and if
        // it cannot read it, it will not be able to draw it either.
        return notAnImage(file);
      }
      try {
        return { ref: await deps.upload(docId, file), size, index };
      } catch (err) {
        return `${file.name || "the file"}: ${shownError(err)}`;
      }
    }),
  );

  const failures = results.filter((r): r is string => typeof r === "string");
  const ok = results.filter(
    (r): r is { ref: AssetRef; size: NaturalSize; index: number } => typeof r !== "string",
  );

  // The store is re-read NOW: between the start and the end of the uploads the user
  // kept working, and the scene (the order keys, a gesture just opened,
  // even the document) may have changed.
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || scene.id !== docId || store.gesture || ok.length === 0) {
    if (failures.length > 0) useScene.setState({ notice: failures.join(" · ") });
    return [];
  }

  let key = nextOrderKey(scene);
  const ops: Op[] = [];
  const ids: string[] = [];
  // `i` is the position among the SUCCEEDED and `index` the one among the dropped files:
  // they are two different things and serve two different purposes. The offset goes with
  // `i`, so three images of which the first failed land adjacent instead of
  // with a hole; the name goes with `index`, because it is the file that carries it.
  ok.forEach(({ ref, size, index }, i) => {
    const id = uuid();
    // Dropped on a screen, the image belongs to it (tools/drawParent.ts); elsewhere, to the CURRENT page (it
    // used to be the first page, whichever one was on screen).
    const at = landing(scene, store.currentPageId ?? scene.pages[0]?.id ?? "", size, { x: point.x + i * STACK_OFFSET, y: point.y + i * STACK_OFFSET });
    ops.push(
      makeCreateNodeOp(
        create(NodeSchema, {
          id,
          parentId: at.parentId,
          orderKey: key,
          // The file name as the layer name: it is how the user
          // recognizes the image in the panel, and it costs nothing.
          name: files[index]?.name ?? "Image",
          visible: true,
          opacity: 1,
          x: at.x,
          y: at.y,
          width: at.width,
          height: at.height,
          ...(standsOnStory(scene, at) ? { meta: { [META_WRAP]: "box" } } : {}),
          // The HASH, not the bytes: it is the invariant of the whole path.
          shape: { case: "image", value: { assetHash: ref.hash, originalName: files[index]?.name ?? "", pixelWidth: size.width, pixelHeight: size.height } },
        }),
      ),
    );
    ids.push(id);
    key = orderKeyBetween(key, null);
  });

  // ONE gesture per drop, not one per file: a Ctrl+Z removes what the
  // user dropped, all together.
  store.beginGesture();
  useScene.getState().setSelection(ids);
  useScene.getState().endGesture(ops);
  if (failures.length > 0) useScene.setState({ notice: failures.join(" · ") });
  return ids;
}

/** `at`, or a step aside while something is centred exactly there: the same picture twice would hide the first. */
export function freeCenter(at: { x: number; y: number }): { x: number; y: number } {
  const scene = useScene.getState().scene;
  // Where things are seen: a group (a QR code) has no box of its own, and what is on a screen counts from its corner.
  // Not the screens themselves: a picture on one may well be centred on it.
  const taken = scene ? [...scene.nodes.values()].filter((n) => n.kind !== "frame").map((n) => contentWorldBounds(scene, n)).filter((b) => b !== null) : [];
  let { x, y } = at;
  while (taken.some((b) => Math.abs(b.x + b.width / 2 - x) <= 1 && Math.abs(b.y + b.height / 2 - y) <= 1)) { x += STACK_OFFSET; y += STACK_OFFSET; }
  return { x, y };
}

/**
 * "Place image…" (document menu, command palette): the chosen files land in the middle of the view, as pasted ones
 * do. Until here a picture could only be dragged in or pasted, and nothing on screen said so.
 */
export async function placeImages(picker: () => Promise<File[]> = () => pickFiles("image/*"), deps: ImageDropDeps = defaultDeps): Promise<string[]> {
  const files = await picker();
  return files.length === 0 ? [] : dropImages(files, freeCenter(viewportCenter()), deps);
}

// The minimum needed to hook in: the tests pass a double instead of a
// real element (same reason as ShortcutTarget in tools/clipboard.ts).
interface DropTarget {
  addEventListener(type: "dragover" | "drop", handler: (e: Event) => void): void;
  removeEventListener(type: "dragover" | "drop", handler: (e: Event) => void): void;
}

/**
 * Hooks the image drop up to an element (the scene canvas).
 * Returns the detach function.
 *
 * The two `preventDefault` calls are not formalities:
 *  - on `dragover` it is what declares the element a valid target; without it,
 *    the `drop` event NEVER arrives;
 *  - on `drop` it is what stops the browser from NAVIGATING to the dropped
 *    file, i.e. from throwing away the open document.
 * Both only when the drag really carries files: a drag
 * of another kind (layer reordering, selected text) must
 * keep behaving as it would without us.
 */
export function attachImageDrop(
  target: DropTarget,
  toWorld: (e: Event) => { x: number; y: number },
  deps: ImageDropDeps = defaultDeps,
): () => void {
  const onDragOver = (e: Event) => {
    if (!carriesFiles((e as DragEvent).dataTransfer)) return;
    e.preventDefault();
  };
  const onDrop = (e: Event) => {
    const files = imageFilesOf((e as DragEvent).dataTransfer);
    if (files.length === 0) return;
    e.preventDefault();
    // The point is read IMMEDIATELY, synchronously: after the first await the event
    // is no longer reliable (the browser recycles it) and the pointer is elsewhere.
    const point = toWorld(e);
    void dropImages(files, point, deps);
  };
  target.addEventListener("dragover", onDragOver);
  target.addEventListener("drop", onDrop);
  return () => {
    target.removeEventListener("dragover", onDragOver);
    target.removeEventListener("drop", onDrop);
  };
}
