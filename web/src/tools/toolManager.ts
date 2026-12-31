import { notePointer } from "@/selection/finger";
import { useFlowUi } from "@/store/flowUi";
import { zoomAt } from "@/canvas/camera";
import { handTool } from "@/tools/handTool";
import type { Tool, ToolContext } from "@/tools/types";
import { useScene } from "@/store/store";

// client -> CANVAS px (CSS). It is the only place that subtracts the canvas origin;
// from there on you always go through canvas/camera.ts to get to the world.
export function eventToCanvasPoint(
  canvas: HTMLCanvasElement,
  e: { clientX: number; clientY: number },
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

// Wheel normalization: deltaMode says whether the delta is in pixels (0),
// lines (1) or pages (2) -- Firefox uses lines. Trackpad pinch arrives
// as a wheel with ctrlKey=true and very small deltas, so it has a higher
// gain. The delta -> factor map is exponential so N notches give the same
// zoom ratio regardless of the starting point.
const PIXELS_PER_LINE = 16;
const PIXELS_PER_PAGE = 400;
const WHEEL_GAIN = 0.0015;
const PINCH_GAIN = 0.01;
const MAX_FACTOR = 4;

export function wheelZoomFactor(e: WheelEvent): number {
  const unit = e.deltaMode === 1 ? PIXELS_PER_LINE : e.deltaMode === 2 ? PIXELS_PER_PAGE : 1;
  const gain = e.ctrlKey ? PINCH_GAIN : WHEEL_GAIN;
  const factor = Math.exp(-e.deltaY * unit * gain);
  // A single event must not be able to burn through the whole zoom range (some
  // drivers/OSes emit huge deltas).
  return Math.min(MAX_FACTOR, Math.max(1 / MAX_FACTOR, factor));
}

// A text field: input, textarea, select, contentEditable. Duck-typing
// instead of instanceof: tests run without HTMLElement, and the target of a
// synthetic event is never a real element.
// Exported because every global key channel needs the SAME
// guard (the clipboard shortcuts, tools/clipboard.ts): two copies that
// diverge would mean one shortcut stealing keys from a text
// field and the other not.
export function isTextField(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Whether the key was pressed inside a dialog or a popover. Its keys are its own: with the focus on a button of
 * Versions, Delete removed the layers selected behind it.
 */
export function isInDialog(target: EventTarget | null): boolean {
  return !!(target as { closest?: (s: string) => unknown } | null)?.closest?.("[role=dialog],[role=alertdialog]");
}

/**
 * Whether the target is a field one TYPES in. Narrower than isTextField: a radio button, a checkbox or a
 * slider is an INPUT too, but Ctrl+C, Ctrl+V, Ctrl+D and Ctrl+Z mean nothing to it. With isTextField those
 * shortcuts went dead after choosing an option in a side panel (a screen's status, say) and stayed dead
 * until a click on the canvas took the focus away -- with nothing on screen to say why.
 * Only for shortcuts that carry Ctrl/Cmd: a bare key (arrows, Delete, a letter) still belongs to the control.
 */
export function isTypingField(target: EventTarget | null): boolean {
  if (!isTextField(target)) return false;
  const el = target as { tagName?: string; type?: string };
  if (el.tagName?.toUpperCase() !== "INPUT") return true;
  return !["radio", "checkbox", "range", "button", "submit", "reset", "color", "file", "image"].includes((el.type ?? "").toLowerCase());
}

/** The field typed in since it took the focus. Its own undo has something to take back; any other field's has not. */
let typedIn: EventTarget | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("focusin", () => { typedIn = null; }, true);
  window.addEventListener("input", (e) => { typedIn = e.target; }, true);
}

/**
 * A one-line field of the interface, outside dialogs, with nothing typed in it yet: Ctrl+Z there is for the document.
 * Left to the browser it took back a letter in the field BEFORE: 70 in the width, Tab, Ctrl+Z, and the width was 7.
 */
export function isUntouchedField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && target !== typedIn && !isInDialog(target);
}

// Elements for which space is their own business: text fields (it must type a
// space) and activatable controls like the toolbar buttons (space
// presses them). Stealing it from them for the pan would give double activation or eaten text.
// The former are already covered by the general guard in onKeyDown; these two tags
// are not -- a button is not a text field, but space remains its own.
function swallowsSpace(target: EventTarget | null): boolean {
  if (isTextField(target)) return true;
  const el = target as { tagName?: string } | null;
  const tag = el?.tagName?.toUpperCase();
  return tag === "BUTTON" || tag === "A";
}

const MOUSE_LEFT = 0;
const MOUSE_MIDDLE = 1;

/** How far a finger may wander (SCREEN px) and still be a tap. */
export const FINGER_SLOP_PX = 8;

/** The release `up`, at the place where the finger had landed. */
function landedAt(up: PointerEvent, down: PointerEvent): PointerEvent {
  if (up.clientX === down.clientX && up.clientY === down.clientY) return up;
  const { shiftKey, altKey, ctrlKey, metaKey, pointerId, pointerType, button, buttons } = up;
  const at = { clientX: down.clientX, clientY: down.clientY, shiftKey, altKey, ctrlKey, metaKey, pointerId, pointerType, button, buttons };
  return typeof PointerEvent === "function" ? new PointerEvent("pointerup", at) : ({ ...up, ...at } as PointerEvent);
}

// Connects the canvas events to the active tool. The active tool is read by
// getActive on every event (not captured once), so the toolbar can
// change it without re-attaching the listeners.
export function attachTools(ctx: ToolContext, getActive: () => Tool): () => void {
  const { canvas } = ctx;
  // Temporarily replaces the active tool: space held or middle
  // mouse button => hand.
  let temp: Tool | null = null;
  let seen: Tool | null = null;
  // The tool set aside by the TEMPORARY pan, not deactivated: it will resume
  // its place (with its gesture intact) as soon as the pan ends. See Tool.onSuspend.
  let suspended: Tool | null = null;
  let spaceDown = false;
  let middlePan = false;
  let captured: number | null = null;

  // Resolves the effective tool and, if it changed since last time, closes the
  // previous one's gesture and updates the cursor.
  //
  // "Closes" has two forms, and the difference matters since there is a tool
  // (the pen tool) whose gesture lasts several clicks instead of a single drag:
  //  - TEMPORARY REPLACEMENT (space or middle button => hand): the tool
  //    will be back in a moment, so if it declares onSuspend it is just
  //    suspended. Panning while drawing is routine in any vector
  //    editor, and treating it as a tool change would throw away the
  //    work in progress without warning.
  //  - REAL CHANGE (toolbar, pointercancel, unmount): onDeactivate as
  //    always, the half-done gesture is abandoned.
  function active(): Tool {
    const next = temp ?? getActive();
    if (seen === next) return next;
    const prev = seen;
    seen = next;
    if (prev && next === temp && prev.onSuspend) {
      suspended = prev;
      prev.onSuspend(ctx);
    } else {
      prev?.onDeactivate?.(ctx);
      // The pan is OVER (temp went back to null): the suspended tool resumes its
      // place silently if it is the one becoming active again; if in the meantime the
      // toolbar moved to another tool, the suspended one must instead be
      // abandoned -- otherwise it would stay forever with a half-done gesture and
      // a preview that nobody turns off. As long as temp is still set we are still
      // panning (e.g. a pointercancel mid-pan) and nothing is decided.
      if (suspended && temp === null) {
        const s = suspended;
        suspended = null;
        if (s !== next) s.onDeactivate?.(ctx);
      }
    }
    const style = (canvas as { style?: { cursor: string } }).style;
    if (style) style.cursor = next.cursor;
    return next;
  }

  function release() {
    if (captured === null) return;
    // releasePointerCapture throws if the capture has already been lost: a drag
    // interrupted by the browser must not break the rest of the gesture.
    try {
      canvas.releasePointerCapture?.(captured);
    } catch {
      /* capture already released */
    }
    captured = null;
  }

  // TWO FINGERS on a touch screen move and zoom the view, as everywhere else on a phone: the canvas has
  // touch-action none, so without this a finger could only ever draw or select. The fingers are followed here;
  // the tool sees none of it. `pinch` holds the last centre and distance; `afterPinch` swallows what is left of
  // the gesture once one finger lifts, so the remaining finger does not start dragging the selection.
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { cx: number; cy: number; dist: number } | null = null;
  let afterPinch = false;
  // What was selected before the first finger landed: that finger may have picked the object under it, which a
  // two-finger gesture never meant to.
  let selectionBefore: string[] | null = null;
  // A TAP IS NEVER STILL. Until the finger has gone FINGER_SLOP_PX from where it landed, the tool is not told that it
  // moved, and a finger lifted before that is lifted where it landed: selecting a layer moved it by a few px, and a
  // tap with the text or the rectangle tool drew a speck instead of the default size.
  let resting: PointerEvent | null = null;
  const stillResting = (e: PointerEvent): boolean => {
    if (!resting || e.pointerId !== resting.pointerId) return false;
    if (Math.hypot(e.clientX - resting.clientX, e.clientY - resting.clientY) < FINGER_SLOP_PX) return true;
    resting = null;
    return false;
  };
  const pinchState = () => {
    const [a, b] = [...touches.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  /** Follows a touch pointer; true when the event belongs to a two-finger gesture and the tool must not see it. */
  const trackTouch = (e: PointerEvent, phase: "down" | "move" | "up"): boolean => {
    if (e.pointerType !== "touch") return false;
    if (phase === "up") {
      touches.delete(e.pointerId);
      if (pinch) { pinch = null; afterPinch = touches.size > 0; return true; }
      if (afterPinch) { afterPinch = touches.size > 0; return true; }
      return false;
    }
    if (phase === "move" && !touches.has(e.pointerId)) return afterPinch;
    if (phase === "down" && touches.size === 0) selectionBefore = [...useScene.getState().selection];
    touches.set(e.pointerId, eventToCanvasPoint(canvas, e));
    if (phase === "down" && touches.size === 2) {
      // The first finger had started a gesture with the tool: it is abandoned, not committed.
      active().onDeactivate?.(ctx);
      release();
      seen = null;
      active();
      if (selectionBefore) useScene.getState().setSelection(selectionBefore);
      pinch = pinchState();
      return true;
    }
    if (pinch && touches.size >= 2) {
      const next = pinchState();
      const cam = ctx.getCamera();
      const moved = { ...cam, x: cam.x + (next.cx - pinch.cx), y: cam.y + (next.cy - pinch.cy) };
      ctx.setCamera(zoomAt(moved, next.dist / pinch.dist, next.cx, next.cy));
      pinch = next;
      return true;
    }
    return pinch !== null || afterPinch;
  };

  const onPointerDown = (e: PointerEvent) => {
    notePointer(e.pointerType);
    editingBefore = useScene.getState().editingNodeId;
    if (trackTouch(e, "down")) { resting = null; return; }
    resting = e.pointerType === "touch" ? e : null;
    if (e.button === MOUSE_MIDDLE) {
      e.preventDefault(); // no browser autoscroll
      middlePan = true;
      temp = handTool;
    } else if (e.button !== MOUSE_LEFT) {
      return; // right button & co: no gesture
    }
    const tool = active();
    // Pointer capture: a drag that leaves the canvas (or the window) keeps
    // delivering moves here, instead of vanishing mid-gesture.
    try {
      canvas.setPointerCapture?.(e.pointerId);
      captured = e.pointerId;
    } catch {
      captured = null;
    }
    tool.onPointerDown?.(e, ctx);
  };

  const onPointerMove = (e: PointerEvent) => {
    notePointer(e.pointerType);
    if (trackTouch(e, "move") || stillResting(e)) return;
    active().onPointerMove?.(e, ctx);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (trackTouch(e, "up")) return;
    const tool = active();
    tool.onPointerUp?.(stillResting(e) ? landedAt(e, resting!) : e, ctx);
    resting = null;
    release();
    if (middlePan) {
      middlePan = false;
      if (!spaceDown) temp = null;
      active(); // immediately restore tool and cursor
    }
  };

  // After a touch the browser sends the clicks of a mouse, to whatever is there BY THEN: the second tap that opened a
  // text landed on the field as a double click, selected the word under the finger, and the first key replaced it.
  // Only then: elsewhere those clicks are what takes the focus out of a field.
  let editingBefore: string | null = null;
  const onTouchEnd = (e: TouchEvent) => {
    const now = useScene.getState().editingNodeId;
    if (now !== null && now !== editingBefore && e.cancelable) e.preventDefault();
  };

  // The browser cancelled the gesture (system gesture, loss of capture):
  // we abandon instead of emitting the final op.
  const onPointerCancel = (e: PointerEvent) => {
    if (e?.pointerType === "touch") { touches.delete(e.pointerId); if (pinch || afterPinch) { pinch = null; afterPinch = touches.size > 0; return; } }
    const tool = active();
    tool.onDeactivate?.(ctx);
    release();
    if (middlePan) {
      middlePan = false;
      if (!spaceDown) temp = null;
    }
    seen = null; // the next event starts clean (and reapplies the cursor)
    active();
  };

  const onWheel = (e: WheelEvent) => {
    // Always preventDefault: without it, ctrl+wheel zooms the PAGE and a
    // smooth wheel scrolls it.
    e.preventDefault();
    const p = eventToCanvasPoint(canvas, e);
    ctx.setCamera(zoomAt(ctx.getCamera(), wheelZoomFactor(e), p.x, p.y));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // A text field takes precedence over EVERY canvas shortcut. These
    // listeners are on the WINDOW (the canvas is not focusable), so they
    // also receive keys typed in the editing textarea
    // (ui/TextEditorOverlay.tsx) and in the properties panel fields: without the
    // guard, Backspace while typing deletes the selected NODE -- i.e.
    // the very one being edited -- and Escape abandons the tool's gesture
    // instead of leaving editing. It is the same principle as the
    // isTextField guard in ui/App.tsx on the undo/redo shortcuts, applied
    // to the other global key channel.
    const selectAll = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a";
    const restack = (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight"); // Cmd+[ is "back" on a Mac
    // A slider or a checkbox is an input with nothing to select: the browser took the whole interface instead.
    if (selectAll && !isInDialog(e.target) && /^(range|checkbox|radio)$/.test((e.target as { type?: string } | null)?.type ?? "")) e.preventDefault();
    if (isTextField(e.target) || isInDialog(e.target)) return;
    if (e.code === "Space" && !swallowsSpace(e.target)) {
      e.preventDefault(); // no page scroll
      if (!spaceDown) {
        spaceDown = true;
        temp = handTool;
        active();
      }
      return;
    }
    // In Develop the code covers the page: Ctrl/Cmd+A and Delete, natural keys over a text, emptied the page
    // behind it with nothing to see. The canvas takes no key there.
    if (useFlowUi.getState().mode === "dev") {
      if (selectAll || restack) e.preventDefault(); // not the whole interface either
      return;
    }
    const used = active().onKeyDown?.(e, ctx);
    // Nothing in progress to abandon: Escape puts the tool down, back to Select, as in Figma.
    if (e.key === "Escape" && !used && !temp && getActive().id !== "select") ctx.toolDone?.();
    if (selectAll || restack) e.preventDefault(); // a tool that draws has no use for them, and they are still not for the browser
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code !== "Space" || !spaceDown) return;
    spaceDown = false;
    if (!middlePan) temp = null;
    active();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("touchend", onTouchEnd, { passive: false });

  // Keys arrive on the window: the canvas is not focusable, so
  // listening on it would mean never receiving them.
  const view = canvas.ownerDocument?.defaultView ?? null;
  view?.addEventListener("keydown", onKeyDown);
  view?.addEventListener("keyup", onKeyUp);

  // Immediately hooks the active tool (and its cursor): so a later tool change
  // always finds a previous one to deactivate, even if that tool
  // had not yet received any event.
  active();

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerCancel);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("touchend", onTouchEnd);
    view?.removeEventListener("keydown", onKeyDown);
    view?.removeEventListener("keyup", onKeyUp);
    release();
    seen?.onDeactivate?.(ctx);
    // The suspended one too: unmounting is not a pause, and a tool suspended during the
    // pan (space still held) must not be left with its gesture hanging.
    if (suspended !== seen) suspended?.onDeactivate?.(ctx);
    seen = null;
    suspended = null;
  };
}
