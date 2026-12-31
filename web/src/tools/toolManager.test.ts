import { describe, it, expect, beforeEach, vi } from "vitest";
import { useScene } from "@/store/store";
import { attachTools, eventToCanvasPoint, isTextField, isTypingField, isUntouchedField, wheelZoomFactor } from "@/tools/toolManager";
import { useFlowUi } from "@/store/flowUi";
import type { Tool, ToolContext, ToolId } from "@/tools/types";
import type { Camera } from "@/canvas/camera";
import { screenToWorld } from "@/canvas/camera";

// --- DOM doubles ----------------------------------------------------------
// Tests run in Node without jsdom (like the rest of the project): these
// doubles implement only the surface that attachTools really uses.
class FakeTarget {
  listeners = new Map<string, { fn: (e: unknown) => void; options?: unknown }[]>();

  addEventListener(type: string, fn: (e: unknown) => void, options?: unknown) {
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, options });
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (e: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((l) => l.fn !== fn));
  }

  dispatch(type: string, event: unknown) {
    for (const l of [...(this.listeners.get(type) ?? [])]) l.fn(event);
  }

  optionsFor(type: string): unknown {
    return this.listeners.get(type)?.[0]?.options;
  }

  total(): number {
    let n = 0;
    for (const list of this.listeners.values()) n += list.length;
    return n;
  }
}

class FakeCanvas extends FakeTarget {
  style = { cursor: "" };
  captured: number[] = [];
  released: number[] = [];
  view = new FakeTarget();
  ownerDocument = { defaultView: this.view };

  setPointerCapture(id: number) { this.captured.push(id); }
  releasePointerCapture(id: number) { this.released.push(id); }
  getBoundingClientRect() { return { left: 10, top: 20, width: 800, height: 600 }; }
}

function pointer(x: number, y: number, extra: Record<string, unknown> = {}) {
  return { pointerId: 7, button: 0, clientX: x, clientY: y, preventDefault: vi.fn(), ...extra };
}

function key(code: string, extra: Record<string, unknown> = {}) {
  return { code, key: code === "Space" ? " " : code, repeat: false, target: null, preventDefault: vi.fn(), ...extra };
}

function wheel(deltaY: number, extra: Record<string, unknown> = {}) {
  return { deltaY, deltaX: 0, deltaMode: 0, ctrlKey: false, clientX: 110, clientY: 220, preventDefault: vi.fn(), ...extra };
}

// --- domain doubles -------------------------------------------------------
function spyTool(id: ToolId, cursor = "default") {
  return {
    id, cursor,
    onPointerDown: vi.fn(),
    onPointerMove: vi.fn(),
    onPointerUp: vi.fn(),
    onKeyDown: vi.fn(),
    onDeactivate: vi.fn(),
  } satisfies Tool;
}

// A tool that declares it survives the temporary pan: its gesture lasts
// more than a drag (it is the case of the pen tool, which draws over several clicks).
function suspendableTool(id: ToolId, cursor = "crosshair") {
  return { ...spyTool(id, cursor), onSuspend: vi.fn() } satisfies Tool;
}

function setup(camera: Camera = { x: 0, y: 0, zoom: 1 }) {
  const canvas = new FakeCanvas();
  let cam = camera;
  const ctx = {
    sync: { submit: vi.fn() },
    getScene: () => null,
    getCamera: () => cam,
    setCamera: (c: Camera) => { cam = c; },
    canvas: canvas as unknown as HTMLCanvasElement,
    toWorld: (e: PointerEvent) => screenToWorld(cam, e.clientX - 10, e.clientY - 20),
  } as unknown as ToolContext;
  return { canvas, ctx, camera: () => cam };
}

let active: Tool;
const getActive = () => active;

beforeEach(() => {
  active = spyTool("select");
});

describe("attachTools routing", () => {
  it("routes pointer events to the active tool with the context", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);

    const down = pointer(100, 100);
    canvas.dispatch("pointerdown", down);
    canvas.dispatch("pointermove", pointer(140, 160));
    canvas.dispatch("pointerup", pointer(140, 160));

    expect(active.onPointerDown).toHaveBeenCalledWith(down, ctx);
    expect(active.onPointerMove).toHaveBeenCalledTimes(1);
    expect(active.onPointerUp).toHaveBeenCalledTimes(1);
    detach();
  });

  it("captures the pointer on down and releases it on up", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);

    canvas.dispatch("pointerdown", pointer(0, 0));
    expect(canvas.captured).toEqual([7]);
    canvas.dispatch("pointerup", pointer(0, 0));
    expect(canvas.released).toEqual([7]);
    detach();
  });

  it("ignores non-primary buttons other than the middle one", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);

    canvas.dispatch("pointerdown", pointer(0, 0, { button: 2 })); // right button
    expect(active.onPointerDown).not.toHaveBeenCalled();
    expect(canvas.captured).toEqual([]);
    detach();
  });

  it("deactivates the previous tool when the active tool changes", () => {
    const { canvas, ctx } = setup();
    const first = active;
    const detach = attachTools(ctx, getActive);

    canvas.dispatch("pointerdown", pointer(0, 0));
    const second = spyTool("rect", "crosshair");
    active = second;
    canvas.dispatch("pointermove", pointer(10, 10));

    expect(first.onDeactivate).toHaveBeenCalledTimes(1);
    expect(second.onPointerMove).toHaveBeenCalledTimes(1);
    expect(canvas.style.cursor).toBe("crosshair");
    detach();
  });

  it("abandons the gesture on pointercancel", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);

    canvas.dispatch("pointerdown", pointer(0, 0));
    canvas.dispatch("pointercancel", pointer(0, 0));
    expect(active.onDeactivate).toHaveBeenCalledTimes(1);
    expect(active.onPointerUp).not.toHaveBeenCalled();
    expect(canvas.released).toEqual([7]);
    detach();
  });

  it("forwards key events to the active tool", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    const e = key("Escape");
    canvas.view.dispatch("keydown", e);
    expect(active.onKeyDown).toHaveBeenCalledWith(e, ctx);
    detach();
  });

  it("an Escape that no gesture needs puts the tool down; one that a gesture used, and the Select tool, do not", () => {
    const { canvas, ctx } = setup();
    const toolDone = vi.fn();
    let tool = spyTool("rect");
    const detach = attachTools({ ...ctx, toolDone }, () => tool as unknown as Tool);
    tool.onKeyDown.mockReturnValueOnce(true);
    canvas.view.dispatch("keydown", key("Escape"));
    expect(toolDone).not.toHaveBeenCalled();
    canvas.view.dispatch("keydown", key("Enter"));
    expect(toolDone).not.toHaveBeenCalled();
    canvas.view.dispatch("keydown", key("Escape"));
    expect(toolDone).toHaveBeenCalledTimes(1);
    tool = spyTool("select");
    canvas.view.dispatch("keydown", key("Escape"));
    expect(toolDone).toHaveBeenCalledTimes(1);
    detach();
  });

  // The canvas shortcuts listen on the WINDOW (the canvas is not
  // focusable), so they also receive keys typed inside a text
  // field: the editing textarea (ui/TextEditorOverlay.tsx) and the
  // properties panel fields. Without a guard, Backspace while typing deletes the
  // selected NODE -- i.e. the very one being edited -- and Escape
  // abandons the tool's gesture instead of leaving editing.
  it.each([["Backspace"], ["Delete"], ["Escape"]])(
    "does not forward %s to the tool when focus is in a text field",
    (k) => {
      const { canvas, ctx } = setup();
      const detach = attachTools(ctx, getActive);
      canvas.view.dispatch("keydown", key(k, { target: { tagName: "TEXTAREA" } }));
      expect(active.onKeyDown).not.toHaveBeenCalled();
      detach();
    },
  );

  it.each([["INPUT"], ["SELECT"]])("does not forward keys typed inside a %s", (tagName) => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.view.dispatch("keydown", key("Delete", { target: { tagName } }));
    expect(active.onKeyDown).not.toHaveBeenCalled();
    detach();
  });

  it("does not forward keys typed inside a contentEditable", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.view.dispatch("keydown", key("Delete", { target: { tagName: "DIV", isContentEditable: true } }));
    expect(active.onKeyDown).not.toHaveBeenCalled();
    detach();
  });

  it("removes every listener on detach and deactivates the current tool", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("pointerdown", pointer(0, 0));
    expect(canvas.total()).toBeGreaterThan(0);
    expect(canvas.view.total()).toBeGreaterThan(0);

    detach();
    expect(canvas.total()).toBe(0);
    expect(canvas.view.total()).toBe(0);
    expect(active.onDeactivate).toHaveBeenCalledTimes(1);
  });
});

describe("shortcuts the browser has a use for", () => {
  it("never highlight the interface nor leave the document: not with a tool that draws, nor from a slider", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    const press = (target?: unknown) => {
      const e = key("KeyA", { key: "a", ctrlKey: true, ...(target ? { target } : {}) });
      canvas.view.dispatch("keydown", e);
      return e.preventDefault;
    };
    expect(press()).toHaveBeenCalled();
    const back = key("BracketLeft", { key: "[", metaKey: true });
    canvas.view.dispatch("keydown", back);
    expect(back.preventDefault).toHaveBeenCalled(); // "back" on a Mac
    expect(press({ tagName: "INPUT", type: "range" })).toHaveBeenCalled();
    // A field being typed in keeps its own.
    expect(press({ tagName: "INPUT", type: "text" })).not.toHaveBeenCalled();
    detach();
  });
});

describe("keys in Develop", () => {
  it("do not reach the tool: the code covers the page", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    useFlowUi.setState({ mode: "dev" });
    try {
      const all = key("KeyA", { key: "a", ctrlKey: true });
      canvas.view.dispatch("keydown", all);
      canvas.view.dispatch("keydown", key("Delete", { key: "Delete" }));
      expect(active.onKeyDown).not.toHaveBeenCalled();
      expect(all.preventDefault).toHaveBeenCalled(); // nor does the browser select the whole interface
    } finally {
      useFlowUi.setState({ mode: "design" });
    }
    canvas.view.dispatch("keydown", key("Delete", { key: "Delete" }));
    expect(active.onKeyDown).toHaveBeenCalledTimes(1);
    detach();
  });
});

describe("keys inside a dialog", () => {
  it("do not reach the tool behind it", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    const inside = { tagName: "BUTTON", closest: (s: string) => (s.includes("role=dialog") ? {} : null) };
    const outside = { tagName: "BUTTON", closest: () => null };
    canvas.view.dispatch("keydown", key("Delete", { key: "Delete", target: inside }));
    expect(active.onKeyDown).not.toHaveBeenCalled();
    canvas.view.dispatch("keydown", key("Delete", { key: "Delete", target: outside }));
    expect(active.onKeyDown).toHaveBeenCalledTimes(1);
    detach();
  });
});

describe("temporary hand tool", () => {
  it("space engages the hand tool and keyup restores the previous one", () => {
    const { canvas, ctx, camera } = setup();
    const detach = attachTools(ctx, getActive);

    canvas.view.dispatch("keydown", key("Space"));
    expect(active.onDeactivate).toHaveBeenCalledTimes(1); // the gesture in progress is abandoned
    expect(canvas.style.cursor).toBe("grab");

    canvas.dispatch("pointerdown", pointer(100, 100));
    canvas.dispatch("pointermove", pointer(130, 150));
    canvas.dispatch("pointerup", pointer(130, 150));
    expect(camera()).toEqual({ x: 30, y: 50, zoom: 1 });
    expect(active.onPointerDown).not.toHaveBeenCalled();

    canvas.view.dispatch("keyup", key("Space"));
    expect(canvas.style.cursor).toBe("default");
    canvas.dispatch("pointerdown", pointer(0, 0));
    expect(active.onPointerDown).toHaveBeenCalledTimes(1);
    detach();
  });

  it("space is not forwarded to the tool and does not scroll the page", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    const e = key("Space");
    canvas.view.dispatch("keydown", e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(active.onKeyDown).not.toHaveBeenCalled();
    detach();
  });

  it.each([["INPUT"], ["TEXTAREA"], ["BUTTON"]])(
    "ignores space when the focus is on a %s (it belongs to that control)",
    (tagName) => {
      const { canvas, ctx, camera } = setup();
      const detach = attachTools(ctx, getActive);

      canvas.view.dispatch("keydown", key("Space", { target: { tagName } }));
      canvas.dispatch("pointerdown", pointer(100, 100));
      canvas.dispatch("pointermove", pointer(130, 150));
      expect(camera()).toEqual({ x: 0, y: 0, zoom: 1 });
      expect(active.onPointerDown).toHaveBeenCalledTimes(1);
      detach();
    },
  );

  // A tool whose gesture lasts several clicks (the pen tool) must not lose
  // work because the user moved the view: panning mid-drawing is
  // routine in any vector editor, and the temporary pan is NOT a tool
  // change -- the hand gives the slot back in a moment.
  it("panning with space SUSPENDS a tool that declares it, it does not deactivate it", () => {
    const { canvas, ctx } = setup();
    const pen = suspendableTool("pen");
    active = pen;
    const detach = attachTools(ctx, getActive);

    canvas.view.dispatch("keydown", key("Space"));
    expect(pen.onSuspend).toHaveBeenCalledTimes(1);
    expect(pen.onDeactivate).not.toHaveBeenCalled();
    expect(canvas.style.cursor).toBe("grab");

    canvas.view.dispatch("keyup", key("Space"));
    expect(canvas.style.cursor).toBe("crosshair");
    canvas.dispatch("pointerdown", pointer(0, 0));
    // Resumed without ever having been deactivated: the half-done path is still its own.
    expect(pen.onPointerDown).toHaveBeenCalledTimes(1);
    expect(pen.onDeactivate).not.toHaveBeenCalled();
    detach();
  });

  it("panning with the MIDDLE button also suspends instead of deactivating", () => {
    const { canvas, ctx } = setup();
    const pen = suspendableTool("pen");
    active = pen;
    const detach = attachTools(ctx, getActive);

    canvas.dispatch("pointerdown", pointer(100, 100, { button: 1 }));
    canvas.dispatch("pointermove", pointer(120, 100));
    canvas.dispatch("pointerup", pointer(120, 100, { button: 1 }));
    expect(pen.onSuspend).toHaveBeenCalledTimes(1);
    expect(pen.onDeactivate).not.toHaveBeenCalled();
    expect(pen.onPointerDown).not.toHaveBeenCalled(); // the down belonged to the hand
    detach();
  });

  it("a tool WITHOUT onSuspend is still deactivated by the pan (gesture with the button held)", () => {
    const { canvas, ctx } = setup();
    const shape = active; // spyTool, no onSuspend
    const detach = attachTools(ctx, getActive);

    canvas.view.dispatch("keydown", key("Space"));
    expect(shape.onDeactivate).toHaveBeenCalledTimes(1);
    detach();
  });

  // Suspending is not keeping alive forever: if during the pan the toolbar
  // switches to another tool, the suspended one must be abandoned like any tool
  // that loses its slot -- otherwise it would stay with a half-done gesture and
  // a preview that nobody turns off.
  it("switching tool while panning abandons the suspended tool", () => {
    const { canvas, ctx } = setup();
    const pen = suspendableTool("pen");
    active = pen;
    const detach = attachTools(ctx, getActive);

    canvas.view.dispatch("keydown", key("Space"));
    const select = spyTool("select");
    active = select;
    canvas.view.dispatch("keyup", key("Space"));

    expect(pen.onDeactivate).toHaveBeenCalledTimes(1);
    expect(select.onDeactivate).not.toHaveBeenCalled();
    detach();
  });

  it("unmounting while panning also deactivates the suspended tool", () => {
    const { canvas, ctx } = setup();
    const pen = suspendableTool("pen");
    active = pen;
    const detach = attachTools(ctx, getActive);

    canvas.view.dispatch("keydown", key("Space"));
    detach();
    expect(pen.onDeactivate).toHaveBeenCalledTimes(1);
  });

  it("the middle button pans for the duration of the drag", () => {
    const { canvas, ctx, camera } = setup();
    const detach = attachTools(ctx, getActive);

    canvas.dispatch("pointerdown", pointer(100, 100, { button: 1 }));
    canvas.dispatch("pointermove", pointer(120, 100));
    expect(camera()).toEqual({ x: 20, y: 0, zoom: 1 });
    expect(active.onPointerDown).not.toHaveBeenCalled();

    canvas.dispatch("pointerup", pointer(120, 100, { button: 1 }));
    canvas.dispatch("pointerdown", pointer(0, 0));
    expect(active.onPointerDown).toHaveBeenCalledTimes(1); // tool restored
    detach();
  });
});

describe("wheel zoom", () => {
  it("zooms out on a positive deltaY and keeps the world point under the cursor", () => {
    const { canvas, ctx, camera } = setup({ x: 0, y: 0, zoom: 1 });
    const detach = attachTools(ctx, getActive);
    const before = screenToWorld(camera(), 100, 200); // canvas point under the cursor

    const e = wheel(100); // clientX 110 - rect.left 10 = 100 ; clientY 220 - top 20 = 200
    canvas.dispatch("wheel", e);

    expect(e.preventDefault).toHaveBeenCalled();
    expect(camera().zoom).toBeLessThan(1);
    const after = screenToWorld(camera(), 100, 200);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    detach();
  });

  it("zooms in on a negative deltaY", () => {
    const { canvas, ctx, camera } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("wheel", wheel(-100));
    expect(camera().zoom).toBeGreaterThan(1);
    detach();
  });

  it("registers the wheel listener as non-passive so preventDefault works", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    expect(canvas.optionsFor("wheel")).toMatchObject({ passive: false });
    detach();
  });
});

describe("wheelZoomFactor", () => {
  it("is 1 for no delta, <1 zooming out, >1 zooming in", () => {
    expect(wheelZoomFactor(wheel(0) as unknown as WheelEvent)).toBe(1);
    expect(wheelZoomFactor(wheel(120) as unknown as WheelEvent)).toBeLessThan(1);
    expect(wheelZoomFactor(wheel(-120) as unknown as WheelEvent)).toBeGreaterThan(1);
  });

  it("scales line and page deltaModes up to pixels", () => {
    const px = wheelZoomFactor(wheel(-16) as unknown as WheelEvent);
    const lines = wheelZoomFactor(wheel(-1, { deltaMode: 1 }) as unknown as WheelEvent);
    expect(lines).toBeCloseTo(px, 6);
    expect(wheelZoomFactor(wheel(-1, { deltaMode: 2 }) as unknown as WheelEvent)).toBeGreaterThan(lines);
  });

  it("treats a ctrlKey wheel (trackpad pinch) as a finer-grained gesture", () => {
    // Trackpad pinch arrives as wheel+ctrlKey with small deltas: at
    // equal delta it must zoom more, otherwise the pinch is not felt.
    const pinch = wheelZoomFactor(wheel(-4, { ctrlKey: true }) as unknown as WheelEvent);
    const plain = wheelZoomFactor(wheel(-4) as unknown as WheelEvent);
    expect(pinch).toBeGreaterThan(plain);
  });

  it("clamps absurd deltas so one event cannot swallow the whole zoom range", () => {
    expect(wheelZoomFactor(wheel(100000) as unknown as WheelEvent)).toBeGreaterThan(0);
    expect(wheelZoomFactor(wheel(-100000) as unknown as WheelEvent)).toBeLessThanOrEqual(4);
    expect(wheelZoomFactor(wheel(100000) as unknown as WheelEvent)).toBeGreaterThanOrEqual(0.25);
  });
});

describe("eventToCanvasPoint", () => {
  it("subtracts the canvas origin (client -> canvas px)", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    expect(eventToCanvasPoint(canvas, { clientX: 110, clientY: 220 })).toEqual({ x: 100, y: 200 });
  });
});

describe("two fingers on a touch screen", () => {
  const touch = (id: number, x: number, y: number) => pointer(x, y, { pointerId: id, pointerType: "touch" });

  it("zoom the view about the point between the fingers, and the tool's gesture is abandoned, not committed", () => {
    const { canvas, ctx, camera } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("pointerdown", touch(1, 110, 220)); // canvas point (100, 200)
    expect(active.onPointerDown).toHaveBeenCalledTimes(1);
    canvas.dispatch("pointerdown", touch(2, 310, 220)); // (300, 200): centre (200, 200), 200 apart
    expect(active.onDeactivate).toHaveBeenCalledTimes(1);
    canvas.dispatch("pointermove", touch(1, 10, 220)); // (0, 200): now 300 apart, centre (150, 200)
    canvas.dispatch("pointermove", touch(2, 410, 220)); // (400, 200): 400 apart, centre (200, 200)
    expect(camera().zoom).toBeCloseTo(2);
    // The world point that was between the fingers is still between them.
    expect(screenToWorld(camera(), 200, 200)).toEqual({ x: expect.closeTo(200), y: expect.closeTo(200) });
    expect(active.onPointerMove).not.toHaveBeenCalled();
    detach();
  });

  it("drag the view when they move together", () => {
    const { canvas, ctx, camera } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("pointerdown", touch(1, 110, 220));
    canvas.dispatch("pointerdown", touch(2, 310, 220));
    canvas.dispatch("pointermove", touch(1, 110, 170));
    canvas.dispatch("pointermove", touch(2, 310, 170));
    expect(camera()).toMatchObject({ x: 0, y: -50, zoom: 1 });
    detach();
  });

  it("the finger left on the glass when the other lifts does not start a gesture of its own", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("pointerdown", touch(1, 110, 220));
    canvas.dispatch("pointerdown", touch(2, 310, 220));
    canvas.dispatch("pointerup", touch(2, 310, 220));
    canvas.dispatch("pointermove", touch(1, 60, 120));
    canvas.dispatch("pointerup", touch(1, 60, 120));
    expect(active.onPointerMove).not.toHaveBeenCalled();
    expect(active.onPointerUp).not.toHaveBeenCalled();
    // The next single finger is a normal gesture again.
    canvas.dispatch("pointerdown", touch(3, 110, 220));
    canvas.dispatch("pointerup", touch(3, 110, 220));
    expect(active.onPointerDown).toHaveBeenCalledTimes(2);
    expect(active.onPointerUp).toHaveBeenCalledTimes(1);
    detach();
  });

  it("a tap that trembles is a tap: no move, and a release where the finger landed", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("pointerdown", touch(1, 110, 220));
    canvas.dispatch("pointermove", touch(1, 114, 223));
    canvas.dispatch("pointerup", touch(1, 114, 223));
    expect(active.onPointerMove).not.toHaveBeenCalled();
    expect(vi.mocked(active.onPointerUp!).mock.calls[0][0]).toMatchObject({ clientX: 110, clientY: 220 });
    // Past the threshold it is a drag, all the way: coming back near the start does not undo it.
    canvas.dispatch("pointerdown", touch(2, 110, 220));
    canvas.dispatch("pointermove", touch(2, 130, 220));
    canvas.dispatch("pointermove", touch(2, 112, 220));
    canvas.dispatch("pointerup", touch(2, 112, 220));
    expect(active.onPointerMove).toHaveBeenCalledTimes(2);
    expect(vi.mocked(active.onPointerUp!).mock.calls[1][0]).toMatchObject({ clientX: 112 });
    detach();
  });

  it("the tap that opens a text is not sent to it again as a mouse click", () => {
    const { canvas, ctx } = setup();
    const detach = attachTools(ctx, getActive);
    const end = () => { const e = { cancelable: true, preventDefault: vi.fn() }; canvas.dispatch("touchend", e); return e.preventDefault.mock.calls.length; };
    canvas.dispatch("pointerdown", touch(1, 110, 220));
    canvas.dispatch("pointerup", touch(1, 110, 220));
    expect(end()).toBe(0);
    canvas.dispatch("pointerdown", touch(2, 110, 220));
    useScene.setState({ editingNodeId: "t" });
    expect(end()).toBe(1);
    // Already open: the tap beside it must still take the focus away.
    canvas.dispatch("pointerdown", touch(3, 310, 220));
    expect(end()).toBe(0);
    useScene.setState({ editingNodeId: null });
    detach();
  });

  it("a mouse is not counted as a finger", () => {
    const { canvas, ctx, camera } = setup();
    const detach = attachTools(ctx, getActive);
    canvas.dispatch("pointerdown", pointer(110, 220, { pointerId: 1, pointerType: "mouse" }));
    canvas.dispatch("pointerdown", pointer(310, 220, { pointerId: 2, pointerType: "mouse" }));
    canvas.dispatch("pointermove", pointer(410, 220, { pointerId: 2, pointerType: "mouse" }));
    expect(camera().zoom).toBe(1);
    expect(active.onPointerMove).toHaveBeenCalledTimes(1);
    detach();
  });
});

describe("isTypingField", () => {
  const input = (type: string) => Object.assign(document.createElement("input"), { type });

  it("is true where one types: text-like inputs, a textarea, a select, editable content", () => {
    for (const type of ["text", "number", "search", "email", "password", "url", "tel"]) expect(isTypingField(input(type))).toBe(true);
    expect(isTypingField(document.createElement("textarea"))).toBe(true);
    expect(isTypingField(document.createElement("select"))).toBe(true);
    expect(isTypingField({ isContentEditable: true } as unknown as EventTarget)).toBe(true);
  });

  it("is false on an option, a checkbox or a slider, which Ctrl+C and Ctrl+Z mean nothing to", () => {
    for (const type of ["radio", "checkbox", "range", "color", "button"]) {
      expect(isTypingField(input(type))).toBe(false);
      // ...while a bare key still belongs to the control: isTextField keeps saying so.
      expect(isTextField(input(type))).toBe(true);
    }
  });

  it("is false off any field", () => {
    expect(isTypingField(document.createElement("button"))).toBe(false);
    expect(isTypingField(document.body)).toBe(false);
    expect(isTypingField(null)).toBe(false);
  });
});

describe("isUntouchedField", () => {
  it("is a field nothing was typed in since it took the focus, and not one of a dialog", () => {
    const box = document.body.appendChild(document.createElement("div"));
    const [a, b] = [0, 1].map(() => box.appendChild(document.createElement("input")));
    a.focus();
    expect(isUntouchedField(a)).toBe(true);
    a.dispatchEvent(new Event("input", { bubbles: true }));
    expect(isUntouchedField(a)).toBe(false);
    b.focus();
    expect(isUntouchedField(b)).toBe(true);
    box.setAttribute("role", "dialog");
    expect(isUntouchedField(b)).toBe(false);
    box.remove();
  });
});
