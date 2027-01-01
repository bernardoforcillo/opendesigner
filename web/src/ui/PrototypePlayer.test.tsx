import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { PrototypePlayer, padFor } from "@/ui/PrototypePlayer";
import { useScene } from "@/store/store";
import { useFlowUi } from "@/store/flowUi";
import { useLanguage } from "@/i18n";
import { baseScene, flowOf, transition, withFlows } from "@/flow/testSupport";
import type { SceneState } from "@/store/types";
import * as renderer from "@/renderer/canvasRenderer";

// jsdom has no 2D canvas: the real drawing (drawScene) is spied on, and what is
// tested here is the prototype's VIEW -- what is clickable, where it leads, what is
// disabled and why.

// jsdom does no layout: clientWidth/clientHeight are 0. The prototype's area
// is measured from there, so the tests fake it 800x600 (and one turns the fake off).
let measured = true;
function stubSize() {
  for (const prop of ["clientWidth", "clientHeight"] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get() {
        return measured ? (prop === "clientWidth" ? 800 : 600) : 0;
      },
    });
  }
}

beforeEach(() => {
  measured = true;
  stubSize();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  vi.spyOn(renderer, "drawScene").mockImplementation(() => {});
  useFlowUi.setState({ currentFlowId: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
});

function install(s: SceneState) {
  useScene.getState().setScene(s);
}

// A -> B (hotspot "btn" on A, "Log in") ; A -> C (bar, guard user=admin) ;
// B -> C (bar, "End", effect done=true) ; C without exits.
const demo = () =>
  withFlows(baseScene(), [flowOf("f1", "A", "Main")], [
    transition("t1", "f1", "A", "B", { label: "Log in", elementId: "btn", effect: "user=guest" }),
    transition("t2", "f1", "A", "C", { label: "Admin", guard: "user=admin" }),
    transition("t3", "f1", "B", "C", { label: "End", effect: "done=true" }),
  ]);

describe("PrototypePlayer", () => {
  beforeEach(() => install(demo()));

  it("draws again when a typeface arrives", () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    try {
      render(<PrototypePlayer onClose={() => {}} />);
      const before = vi.mocked(renderer.drawScene).mock.calls.length;
      act(() => { fonts.dispatchEvent(new Event("loadingdone")); });
      expect(vi.mocked(renderer.drawScene).mock.calls.length).toBeGreaterThan(before);
    } finally { delete (document as { fonts?: unknown }).fonts; }
  });

  it("starts from the flow's entry screen, with back disabled", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Prototype" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("A");
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    // the screen drawing comes from the usual renderer, on the derived scene
    expect(renderer.drawScene).toHaveBeenCalled();
    const scene = vi.mocked(renderer.drawScene).mock.calls.at(-1)![1];
    expect(scene.pages).toHaveLength(1);
    expect(vi.mocked(renderer.drawScene).mock.calls.at(-1)![3]).toBe("__prototype__");
  });

  it("keeps the keyboard inside: focus moves in on open, Tab turns around, and it goes back on close", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<PrototypePlayer onClose={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "Prototype" });
    expect(document.activeElement).toBe(dialog);

    // From outside (or from the dialog itself, which is no Tab stop) Tab lands on a control of the prototype.
    opener.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(dialog);
    const first = document.activeElement;
    // Shift+Tab from the first control wraps to the last one, and Tab from there comes back to the first.
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(first);
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("without an entry in the flow it falls back to the first top-level frame", () => {
    install(withFlows(baseScene(), [flowOf("f1", "")], [transition("t", "f1", "A", "B")]));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("A");
  });

  it("without any flow it still shows the first screen (and has no exits)", () => {
    install(baseScene());
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("A");
    expect(screen.getByText(/End of the path/)).toBeInTheDocument();
  });

  it("without any screen it says what to do", () => {
    install(withFlows({ ...baseScene(), nodes: baseScene().nodes.set("A", { ...baseScene().nodes.at("A"), kind: "rect" }).set("B", { ...baseScene().nodes.at("B"), kind: "rect" }).set("C", { ...baseScene().nodes.at("C"), kind: "rect" }) }, [], []));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByText(/No screen to try/)).toBeInTheDocument();
  });

  it("a transition with an element is a clickable region over the element; the others are in the bar", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    // the hotspot is a <button> outside the actions bar
    const bar = screen.getByRole("group", { name: "Screen actions" });
    const hot = screen.getByRole("button", { name: "Log in" });
    expect(bar).not.toContainElement(hot);
    // the bar has "Admin", not "Log in"
    expect(within(bar).getByRole("button", { name: "Admin" })).toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: "Log in" })).not.toBeInTheDocument();
  });

  it("a click on the screen follows its one whole-screen link", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A", "Main")], [transition("t1", "f1", "A", "B")]));
    render(<PrototypePlayer onClose={() => {}} />);
    const canvas = document.querySelector("canvas[aria-label]")!;
    const first = canvas.getAttribute("aria-label");
    // Outside the device (the area is 800x600, the screen sits in its middle): nothing to follow there.
    fireEvent.click(canvas, { clientX: 5, clientY: 5 });
    expect(document.querySelector("canvas[aria-label]")!.getAttribute("aria-label")).toBe(first);
    // On the screen: the link is followed, as its pill under the device would.
    fireEvent.click(canvas, { clientX: 400, clientY: 300 });
    expect(document.querySelector("canvas[aria-label]")!.getAttribute("aria-label")).not.toBe(first);
  });

  it("with two whole-screen links a click on the screen does not choose between them", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A", "Main")], [transition("t1", "f1", "A", "B", { label: "One" }), transition("t2", "f1", "A", "C", { label: "Two" })]));
    render(<PrototypePlayer onClose={() => {}} />);
    const canvas = document.querySelector("canvas[aria-label]")!;
    const first = canvas.getAttribute("aria-label");
    fireEvent.click(canvas, { clientX: 400, clientY: 300 });
    expect(document.querySelector("canvas[aria-label]")!.getAttribute("aria-label")).toBe(first);
  });

  it("the hotspot sits over the element, in screen coordinates scaled to fit the area", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    const hot = screen.getByRole("button", { name: "Log in" });
    // A is 200x300 in an 800x600 area with a 48px margin: zoom = min(704/200, 504/300) = 1.68
    const z = 504 / 300;
    const camX = 400 - 100 * z;
    const camY = 300 - 150 * z;
    expect(parseFloat(hot.style.left)).toBeCloseTo(60 * z + camX, 1);
    expect(parseFloat(hot.style.top)).toBeCloseTo(200 * z + camY, 1);
    expect(parseFloat(hot.style.width)).toBeCloseTo(80 * z, 1);
    expect(parseFloat(hot.style.height)).toBeCloseTo(30 * z, 1);
  });

  it("without a measure of the area positions are not invented: the hotspots fall back to the bar", () => {
    measured = false;
    render(<PrototypePlayer onClose={() => {}} />);
    const bar = screen.getByRole("group", { name: "Screen actions" });
    expect(within(bar).getByRole("button", { name: "Log in" })).toBeInTheDocument();
  });

  it("a disabled hotspot (guard) stays visible but does not navigate, and says why", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A")], [transition("t", "f1", "A", "B", { label: "Pay", elementId: "btn", guard: "cart=full" })]));
    render(<PrototypePlayer onClose={() => {}} />);
    const hot = screen.getByRole("button", { name: "Pay" });
    expect(hot).toHaveAttribute("aria-disabled", "true");
    expect(hot).toHaveAttribute("title", "Requires cart=full");
    fireEvent.click(hot);
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent(/^A$/);
    expect(screen.getByText(/Pay: Requires cart=full/)).toBeInTheDocument();
  });

  it("clicking an exit changes screen, applies the effect and enables «Back»", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("A›B");
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
    // the drawing moved to the new screen
    const scene = vi.mocked(renderer.drawScene).mock.calls.at(-1)![1];
    expect(scene.nodes.at("B").parentId).toBe("__prototype__");
    // variable set by the effect
    fireEvent.click(screen.getByRole("button", { name: "Variables" }));
    const vars = screen.getByRole("complementary", { name: "Prototype variables" });
    expect(vars).toHaveTextContent("user");
    expect(vars).toHaveTextContent("guest");
  });

  it("unsatisfied guard: button disabled WITH THE REASON, and the click does nothing", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    const admin = screen.getByRole("button", { name: "Admin" });
    expect(admin).toBeDisabled();
    expect(screen.getByText("Requires user=admin")).toBeInTheDocument();
    fireEvent.click(admin);
    expect(screen.getByRole("navigation", { name: "Path" })).not.toHaveTextContent("C");
  });

  it("free-text guard: disabled with «cannot be evaluated», never silently true", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A")], [transition("t", "f1", "A", "B", { label: "Premium", guard: "premium user" })]));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Premium" })).toBeDisabled();
    expect(screen.getByText(/Condition cannot be evaluated: "premium user"/)).toBeInTheDocument();
  });

  it("the guard unlocks when a variable satisfies it", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A")], [
      transition("t1", "f1", "A", "B", { label: "Set", effect: "user=admin" }),
      transition("t2", "f1", "B", "A", { label: "Return" }),
      transition("t3", "f1", "A", "C", { label: "Admin", guard: "user=admin" }),
    ]));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Admin" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.click(screen.getByRole("button", { name: "Return" }));
    // back on A, but now user=admin
    expect(screen.getByRole("button", { name: "Admin" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Admin" }));
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("C");
  });

  it("«Back» returns to the previous screen and variables", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("C");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("A›B");
    fireEvent.click(screen.getByRole("button", { name: "Variables" }));
    expect(screen.getByRole("complementary", { name: "Prototype variables" })).not.toHaveTextContent("done");
  });

  it("«Restart» starts again from the entry with the variables cleared", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent(/^A$/);
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("the path breadcrumbs are clickable and go back to that point", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    const nav = screen.getByRole("navigation", { name: "Path" });
    fireEvent.click(within(nav).getByRole("button", { name: "A" }));
    expect(nav).toHaveTextContent(/^A$/);
  });

  it("the last screen (without exits) says so", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    expect(screen.getByText(/End of the path/)).toBeInTheDocument();
  });

  it("Esc closes and does not reach the other global listeners; the «Exit» buttons close", () => {
    const onClose = vi.fn();
    const other = vi.fn();
    window.addEventListener("keydown", other);
    render(<PrototypePlayer onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    // Ctrl+K would put the commands over the prototype, Ctrl+Z would undo behind it.
    expect(fireEvent.keyDown(window, { key: "k", ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(window, { key: "z", metaKey: true })).toBe(true);
    expect(other).not.toHaveBeenCalled();
    window.removeEventListener("keydown", other);
    fireEvent.click(screen.getByRole("button", { name: "Close the prototype" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("uses the current flow chosen in the interface", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A", "One"), flowOf("f2", "B", "Two")], [
      transition("t1", "f1", "A", "C", { label: "From one" }),
      transition("t2", "f2", "B", "C", { label: "From two" }),
    ]));
    useFlowUi.setState({ currentFlowId: "f2" });
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("B");
    expect(screen.getByRole("button", { name: "From two" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "From one" })).not.toBeInTheDocument();
  });

  it("a destination deleted while presenting: disabled with the reason, no crash", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A")], [transition("t", "f1", "A", "ghost", { label: "Broken" })]));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Broken" })).toBeDisabled();
    expect(screen.getByText(/no longer exists/)).toBeInTheDocument();
  });
});

describe("PrototypePlayer: device frames and hotspot hints", () => {
  beforeEach(() => {
    install(demo());
    try { localStorage.clear(); } catch { /* */ }
  });

  const pulses = () => document.querySelectorAll(".od-pulse").length;

  it("the screen sits in a generic device frame until another is chosen, and the choice is remembered", () => {
    const { unmount } = render(<PrototypePlayer onClose={() => {}} />);
    expect(document.querySelector('[data-device="generic"]')).not.toBeNull();
    const select = screen.getByRole("combobox", { name: "Device frame" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Generic", "Phone", "Tablet", "Desktop", "No frame"]);

    fireEvent.change(select, { target: { value: "phone" } });
    expect(document.querySelector('[data-device="phone"]')).not.toBeNull();
    expect(document.querySelector('[data-device="generic"]')).toBeNull();
    unmount();

    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Device frame" })).toHaveValue("phone");
  });

  it("the document's device frame is the default; a person's own pick overrides it; Reset goes back", () => {
    install({ ...demo(), settings: { presentDevice: "tablet" } });
    render(<PrototypePlayer onClose={() => {}} />);
    expect(document.querySelector('[data-device="tablet"]')).not.toBeNull();
    const select = screen.getByRole("combobox", { name: "Device frame" });
    expect(select).toHaveValue("tablet");
    expect(screen.queryByRole("button", { name: "Use the document's device frame" })).toBeNull();

    fireEvent.change(select, { target: { value: "phone" } });
    expect(document.querySelector('[data-device="phone"]')).not.toBeNull();
    expect(localStorage.getItem("od.protoDevice")).toBe("phone");
    fireEvent.click(screen.getByRole("button", { name: "Use the document's device frame" }));
    expect(document.querySelector('[data-device="tablet"]')).not.toBeNull();
    expect(localStorage.getItem("od.protoDevice")).toBeNull();
  });

  it("Make default writes the choice into the document settings and drops the personal override", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "Make this the document's device frame" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Device frame" }), { target: { value: "desktop" } });
    fireEvent.click(screen.getByRole("button", { name: "Make this the document's device frame" }));
    expect(useScene.getState().scene?.settings?.presentDevice).toBe("desktop");
    expect(localStorage.getItem("od.protoDevice")).toBeNull();
    expect(document.querySelector('[data-device="desktop"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Make this the document's device frame" })).toBeNull();
  });

  it("a desktop frame shows the screen's name in its address bar; no frame draws no body", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    const select = screen.getByRole("combobox", { name: "Device frame" });
    fireEvent.change(select, { target: { value: "desktop" } });
    expect(document.querySelector('[data-device="desktop"]')).toHaveTextContent("A");
    fireEvent.change(select, { target: { value: "none" } });
    expect(document.querySelector("[data-device]")).toBeNull();
  });

  it("the canvas is clipped with the device's screen radius", () => {
    render(<PrototypePlayer onClose={() => {}} />);
    const canvas = screen.getByLabelText("Screen A");
    expect(canvas.style.clipPath).toContain("round 14px");
    fireEvent.change(screen.getByRole("combobox", { name: "Device frame" }), { target: { value: "phone" } });
    expect(canvas.style.clipPath).toContain("round 34px");
  });

  it("clicking outside every hotspot flashes them again after the first hint has faded", () => {
    vi.useFakeTimers();
    try {
      render(<PrototypePlayer onClose={() => {}} />);
      expect(pulses()).toBe(1); // the hint on entering the screen
      act(() => { vi.advanceTimersByTime(5000); });
      expect(pulses()).toBe(0);
      fireEvent.click(screen.getByLabelText("Screen A"));
      expect(pulses()).toBe(1);
      act(() => { vi.advanceTimersByTime(5000); });
      expect(pulses()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("«Show hotspots» keeps them lit until it is turned off", () => {
    vi.useFakeTimers();
    try {
      render(<PrototypePlayer onClose={() => {}} />);
      const toggle = screen.getByRole("button", { name: "Show hotspots" });
      expect(toggle).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      act(() => { vi.advanceTimersByTime(10000); });
      expect(pulses()).toBe(1);
      fireEvent.click(toggle);
      act(() => { vi.advanceTimersByTime(10000); });
      expect(pulses()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("PrototypePlayer gestures", () => {
  const withTrigger = (trigger: string, extra: Record<string, unknown> = {}) =>
    install(withFlows(baseScene(), [flowOf("f1", "A", "Main")], [transition("t1", "f1", "A", "B", { label: "Go", elementId: "btn", trigger, ...extra })]));
  const path = () => screen.getByRole("navigation", { name: "Path" });

  it("a hover hotspot follows when the pointer enters it, and not on a mouse click", () => {
    withTrigger("hover");
    render(<PrototypePlayer onClose={() => {}} />);
    const hot = screen.getByRole("button", { name: "Go" });
    fireEvent.click(hot, { detail: 1 });
    expect(path()).not.toHaveTextContent("B");
    fireEvent.pointerEnter(hot);
    expect(path()).toHaveTextContent("B");
  });

  it("a drag hotspot follows once the press has moved far enough", () => {
    withTrigger("drag");
    render(<PrototypePlayer onClose={() => {}} />);
    const hot = screen.getByRole("button", { name: "Go" });
    fireEvent.pointerDown(hot, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(hot, { clientX: 105, clientY: 100, buttons: 1 });
    expect(path()).not.toHaveTextContent("B");
    fireEvent.pointerMove(hot, { clientX: 160, clientY: 100, buttons: 1 });
    expect(path()).toHaveTextContent("B");
  });

  it("a scroll hotspot follows on the wheel", () => {
    withTrigger("scroll");
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.wheel(screen.getByRole("button", { name: "Go" }), { deltaY: 40 });
    expect(path()).toHaveTextContent("B");
  });

  it("the keyboard still activates a gesture hotspot", () => {
    withTrigger("hover");
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Go" }), { detail: 0 });
    expect(path()).toHaveTextContent("B");
  });

  it("an overlay opens over the screen, which stays in the path; outside it closes", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A", "Main")], [
      transition("t1", "f1", "A", "B", { label: "Menu", animation: "overlay" }),
      transition("t2", "f1", "B", "C", { label: "Inside" }),
    ]));
    const fake = { save() {}, restore() {}, setTransform() {}, fillRect() {}, drawImage() {} };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fake as never);
    render(<PrototypePlayer onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Menu/ }));
    expect(path()).toHaveTextContent("A");
    expect(path()).not.toHaveTextContent("B");
    expect(screen.getByRole("button", { name: /Inside/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Menu/ })).toBeNull();
    // the drawing got the overlay's screen too
    expect(vi.mocked(renderer.drawScene).mock.calls.length).toBeGreaterThan(1);
  });

  it("a hover variant change shows while the pointer is on the hotspot, and is undone when it leaves", () => {
    const b = baseScene();
    const m = (id: string) => ({ ...b.nodes.at("btn")!, id, parentId: "components", kind: "group" as const });
    const scene = withFlows(
      { ...b, nodes: b.nodes.set("btn", { ...b.nodes.at("btn")!, instance: { componentId: "c1", overrides: [] } }).set("m1", m("m1")).set("m2", m("m2")) },
      [flowOf("f1", "A", "Main")],
      [transition("v", "f1", "A", "m2", { label: "Hover", elementId: "btn", trigger: "hover", animation: "set-variant" })],
    );
    scene.components = {
      c1: { rootNodeId: "m1", name: "B", setId: "s", variant: { State: "default" }, properties: [] },
      c2: { rootNodeId: "m2", name: "B hover", setId: "s", variant: { State: "hover" }, properties: [] },
    };
    install(scene);
    render(<PrototypePlayer onClose={() => {}} />);
    const lastBtn = () => vi.mocked(renderer.drawScene).mock.calls.at(-1)![1].nodes.at("btn")!.instance?.variantProps;
    const hot = screen.getByRole("button", { name: "Hover" });
    expect(lastBtn()).toBeUndefined();
    fireEvent.pointerEnter(hot);
    expect(lastBtn()).toEqual({ State: "hover" });
    fireEvent.pointerLeave(hot);
    expect(lastBtn() ?? {}).toEqual({});
    expect(screen.getByRole("navigation", { name: "Path" })).toHaveTextContent("A");
  });
});

describe("PrototypePlayer: a locked option in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("Italian: the reason is translated, the guard and the transition's label are not", () => {
    act(() => { useLanguage.getState().set("it"); });
    install(withFlows(baseScene(), [flowOf("f1", "A")], [
      transition("t", "f1", "A", "B", { label: "Pay", elementId: "btn", guard: "cart=full" }),
      transition("u", "f1", "A", "C", { label: "Admin", guard: "user=admin && paid" }),
    ]));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Pay" })).toHaveAttribute("title", "Richiede cart=full");
    expect(screen.getByText(/Pay: Richiede cart=full/)).toBeInTheDocument();
    expect(screen.getByText("Richiede user=admin e paid")).toBeInTheDocument();
  });
});

describe("padFor", () => {
  it("keeps the full margin where there is room and shrinks it on a short stage, so a phone held sideways shows a bigger screen", () => {
    expect(padFor(1440, 776)).toBe(48);
    expect(padFor(750, 218)).toBe(22);
    expect(padFor(100, 60)).toBe(12);
  });
});

describe("web links", () => {
  const withMeta = (id: string, meta: Record<string, string>, over = {}) => { const s = demo(); return { ...s, nodes: s.nodes.set(id, { ...s.nodes.get(id)!, meta, ...over }) }; };

  it("opens the site a layer leads to, in a tab of its own", () => {
    const s = withMeta("btn", { "link.url": "x.com" });
    install({ ...s, transitions: {} });
    render(<PrototypePlayer onClose={() => {}} />);
    const link = document.querySelector('a[href="https://x.com"]')!;
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAccessibleName();
  });

  it("lets the prototype go on where a layer has both, and leaves out what is hidden or no address", () => {
    install(withMeta("btn", { "link.url": "x.com" }));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(document.querySelector("a[href]")).toBeNull();
    expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
    for (const s of [withMeta("btn", { "link.url": "x.com" }, { visible: false }), withMeta("btn", { "link.url": "javascript:alert(1)" })]) {
      act(() => install({ ...s, transitions: {} }));
      expect(document.querySelector("a[href]")).toBeNull();
    }
  });

  it("has nothing to click where the button is hidden, by itself, by a variable or with its layer", () => {
    install(withMeta("btn", {}, { visible: false }));
    render(<PrototypePlayer onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
    const bound = withMeta("btn", {}, { bindings: { visible: "v" } });
    const shown = (on: boolean) => ({
      ...bound, collections: { k: { id: "k", name: "K", modes: [{ id: "m", name: "M" }] } },
      variables: { v: { id: "v", collectionId: "k", name: "open", type: "boolean" as const, values: { m: on } } },
    });
    act(() => install(shown(true)));
    expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
    act(() => install(shown(false)));
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
    act(() => install({ ...withMeta("btn", {}, { layerId: "l" }), layers: [{ id: "l", name: "Drafts", hidden: true }] as never }));
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
  });

  it("opens a link that is inside a component, from its copies", () => {
    const s = withMeta("btn", { "link.url": "x.com" });
    const b = s.nodes.get("B")!;
    const copy = { ...s.nodes.get("btn")!, id: "copy", parentId: "B", kind: "instance" as const, meta: undefined, x: 10, y: 10, instance: { componentId: "c", overrides: [] } };
    install({
      ...s, transitions: {}, flows: { f1: { ...s.flows.f1!, startId: "B" } }, nodes: s.nodes.set("copy", copy as never).set("B", b),
      components: { c: { id: "c", rootNodeId: "btn", name: "Go" } as never },
    });
    render(<PrototypePlayer onClose={() => {}} />);
    expect(document.querySelector('a[href="https://x.com"]')).not.toBeNull();
  });
});
