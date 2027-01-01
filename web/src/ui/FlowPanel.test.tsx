import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { FlowReportSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { FlowReport, Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { FlowPanel } from "@/ui/FlowPanel";
import { usePanels } from "@/ui/shell/panels";
import { useScene } from "@/store/store";
import { useAccess } from "@/rpc/access";
import { useFlowUi } from "@/store/flowUi";
import { setAnalysisFetcher, useAnalysis } from "@/flow/analysis";
import { baseScene, flowOf, transition, withFlows } from "@/flow/testSupport";
import type { SceneState } from "@/store/types";
import { useLanguage } from "@/i18n";

// SyncClient double: records the ops on the wire and ECHOES them (like a server that
// accepts), to count "one op per action".
class FakeSync {
  sent: Op[] = [];
  submit(op: Op) {
    this.sent.push(op);
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

function report(flowId: string, extra: { issues?: MessageInitShape<typeof FlowReportSchema>["issues"]; paths?: MessageInitShape<typeof FlowReportSchema>["paths"] } = {}): FlowReport {
  return create(FlowReportSchema, { flowId, screens: 3, transitions: 2, ...extra });
}

let sync: FakeSync;
function install(scene: SceneState) {
  useScene.getState().setScene(scene);
}
const populated = () =>
  withFlows(baseScene(), [flowOf("f1", "A", "Purchase"), flowOf("f2", "", "Return")], [
    transition("t1", "f1", "A", "B", { label: "Next", elementId: "btn" }),
    transition("t2", "f1", "B", "C", { guard: "cart=full", effect: "paid=true" }),
    transition("t3", "f2", "C", "A"),
  ]);

beforeEach(() => {
  // The right column closed: a transition's properties open in its row (TransitionProperties.test has the other case).
  usePanels.setState({ right: false });
  sync = new FakeSync();
  useScene.setState({ selection: [], gesture: null, undoStack: [], redoStack: [], canUndo: false, canRedo: false });
  useFlowUi.setState({ mode: "flows", currentFlowId: null, selectedTransitionId: null, showAllFlows: false });
  useAnalysis.setState({ reports: {}, status: "idle", error: null, docId: null });
  setAnalysisFetcher(async () => []);
  install(baseScene());
  useScene.getState().setSync(sync);
});
afterEach(() => {
  cleanup();
  setAnalysisFetcher();
});

describe("FlowPanel: flows", () => {
  it("without flows it explains how to create one", () => {
    render(<FlowPanel />);
    expect(screen.getByText(/No flows/)).toBeInTheDocument();
    expect(screen.queryByText("Current flow")).not.toBeInTheDocument();
  });

  it("«+ New» creates «Flow 1» (ONE op) and makes it the current one", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: "New flow" }));
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["setFlow"]);
    const flows = Object.values(useScene.getState().scene!.flows);
    expect(flows[0].name).toBe("Flow 1");
    expect(useFlowUi.getState().currentFlowId).toBe(flows[0].id);
    // and it appears in the list, marked as current
    expect(within(screen.getByRole("list", { name: "Flows" })).getByRole("button", { name: /Flow 1/ })).toHaveAttribute("aria-current", "true");
  });

  it("someone who cannot edit reads the flows without the controls that change them", () => {
    install(populated());
    useAccess.setState({ role: "view" });
    try {
      render(<FlowPanel />);
      expect(screen.getByText("Current flow")).toBeInTheDocument();
      for (const name of ["New flow", "Set as start", "Delete flow"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: "Flow name" })).not.toBeInTheDocument();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("lists the flows with the number of transitions; by default the first by name is current", () => {
    install(populated());
    render(<FlowPanel />);
    const list = screen.getByRole("list", { name: "Flows" });
    const acquisto = within(list).getByRole("button", { name: /Purchase/ });
    expect(acquisto).toHaveAttribute("aria-current", "true");
    expect(acquisto).toHaveTextContent("2");
    expect(within(list).getByRole("button", { name: /Return/ })).not.toHaveAttribute("aria-current");
  });

  it("clicking another flow makes it current and changes the shown transitions", () => {
    install(populated());
    render(<FlowPanel />);
    expect(screen.getAllByRole("button", { name: /^Transition \w+ to / })).toHaveLength(2);
    fireEvent.click(within(screen.getByRole("list", { name: "Flows" })).getByRole("button", { name: /Return/ }));
    expect(useFlowUi.getState().currentFlowId).toBe("f2");
    expect(screen.getAllByRole("button", { name: /^Transition \w+ to / })).toHaveLength(1);
  });

  it("rename: Enter commits with ONE op, an empty or unchanged name sends nothing", () => {
    install(populated());
    render(<FlowPanel />);
    const field = screen.getByRole("textbox", { name: "Flow name" });
    fireEvent.change(field, { target: { value: "  " } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(sync.sent).toHaveLength(0);
    fireEvent.change(field, { target: { value: "Checkout" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["setFlow"]);
    expect(useScene.getState().scene!.flows.f1).toMatchObject({ name: "Checkout", startId: "A" });
  });

  it("Enter and blur do not commit twice", () => {
    install(populated());
    render(<FlowPanel />);
    const field = screen.getByRole("textbox", { name: "Flow name" });
    fireEvent.change(field, { target: { value: "Checkout" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(sync.sent).toHaveLength(1);
  });

  it("«Set as start» uses the selected node's screen (even an element inside it)", () => {
    install(populated());
    useFlowUi.setState({ currentFlowId: "f2" }); // f2 has no start
    render(<FlowPanel />);
    const btn = screen.getByRole("button", { name: "Set as start" });
    expect(btn).toBeDisabled(); // no selection
    expect(screen.getByTestId("flow-start")).toHaveTextContent("not set");

    // an element inside A: the start becomes A
    act(() => useScene.getState().setSelection(["btn"]));
    expect(screen.getByRole("button", { name: "Set as start" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Set as start" }));
    expect(useScene.getState().scene!.flows.f2.startId).toBe("A");
    expect(screen.getByTestId("flow-start")).toHaveTextContent("A");
    // already the entry: disabled (no empty op)
    expect(screen.getByRole("button", { name: "Set as start" })).toBeDisabled();
  });

  it("a loose rectangle (not a screen) cannot be the start", () => {
    install(populated());
    render(<FlowPanel />);
    act(() => useScene.getState().setSelection(["loose"]));
    expect(screen.getByRole("button", { name: "Set as start" })).toBeDisabled();
  });

  it("«Delete flow» deletes the flow (one op) and its transitions", () => {
    install(populated());
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Delete flow" }));
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["deleteFlow"]);
    const s = useScene.getState().scene!;
    expect(s.flows.f1).toBeUndefined();
    expect(Object.keys(s.transitions)).toEqual(["t3"]);
    // and Ctrl+Z brings everything back in ONE step
    useScene.getState().undo();
    expect(Object.keys(useScene.getState().scene!.transitions).sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("«Also show the other flows» writes to the view state", () => {
    install(populated());
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("checkbox", { name: /other flows/ }));
    expect(useFlowUi.getState().showAllFlows).toBe(true);
  });
});

describe("FlowPanel: transitions", () => {
  beforeEach(() => install(populated()));

  it("each row shows from -> to, label (or trigger), guard and effect", () => {
    render(<FlowPanel />);
    const r1 = screen.getByRole("button", { name: /^Transition A to B\b/ });
    expect(r1).toHaveTextContent("Next");
    const r2 = screen.getByRole("button", { name: /^Transition B to C\b/ });
    expect(r2).toHaveTextContent("Click");
    expect(r2).toHaveTextContent("if cart=full");
    expect(r2).toHaveTextContent("paid=true");
    // Read aloud, the row says the same.
    expect(r1).toHaveAccessibleName("Transition A to B. Next. Click");
    expect(r2).toHaveAccessibleName("Transition B to C. Click. if cart=full. paid=true");
  });

  it("the condition is a sentence in the reader's language, and the last way out is not a condition", () => {
    const doc = populated();
    install({ ...doc, transitions: { ...doc.transitions, t1: { ...doc.transitions.t1, guard: "else" } } });
    act(() => { useLanguage.getState().set("it"); });
    try {
      render(<FlowPanel />);
      expect(screen.getByText("se cart=full")).toBeInTheDocument();
      expect(screen.getByText("altrimenti")).toBeInTheDocument();
      expect(screen.queryByText(/^if/)).toBeNull();
    } finally {
      act(() => { useLanguage.getState().set("system"); });
    }
  });

  it("a row, or a flow, whose screens are on another page goes to that page", () => {
    const s = useScene.getState().scene!;
    act(() => useScene.setState({ scene: { ...s, pages: [...s.pages, { ...s.pages[0]!, id: "other", name: "Other" }] }, currentPageId: "other" }));
    render(<FlowPanel />);
    const list = screen.getByRole("list", { name: "Transitions" });
    fireEvent.click(within(list).getAllByRole("button")[0]!);
    expect(useScene.getState().currentPageId).toBe("page1");
    act(() => useScene.getState().setCurrentPage("other"));
    fireEvent.click(within(screen.getByRole("list", { name: "Flows" })).getAllByRole("button")[0]!);
    expect(useScene.getState().currentPageId).toBe("page1");
  });

  it("clicking a row selects it and opens the editor; again closes it", () => {
    render(<FlowPanel />);
    const row = screen.getByRole("button", { name: /^Transition A to B\b/ });
    expect(screen.queryByRole("textbox", { name: "Label" })).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(useFlowUi.getState().selectedTransitionId).toBe("t1");
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox", { name: "Label" })).toHaveValue("Next");
    fireEvent.click(row);
    expect(useFlowUi.getState().selectedTransitionId).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Label" })).not.toBeInTheDocument();
  });

  it("with the right column open the row is only marked: its properties are there", () => {
    usePanels.setState({ right: true });
    render(<FlowPanel />);
    const row = screen.getByRole("button", { name: /^Transition A to B/ });
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Trigger")).toBeNull();
  });

  it("the camera does not move if the arrow is already fully in view", () => {
    const setCamera = vi.spyOn(useScene.getState(), "setCamera");
    useScene.setState({ camera: { x: 0, y: 0, zoom: 0.5 } });
    render(<FlowPanel />);
    // jsdom: no "scene" canvas, the view measures 800x600 as a fallback; A->B (x 200..400) at zoom .5 fits inside
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    expect(setCamera).not.toHaveBeenCalled();
    setCamera.mockRestore();
  });

  it("the camera frames the arrow if it is out of view", () => {
    useScene.setState({ camera: { x: -5000, y: 0, zoom: 1 } });
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    const cam = useScene.getState().camera;
    expect(cam.x).not.toBe(-5000);
    // now the A->B arc (world x 200..400) falls within the 800x600 view
    expect(200 * cam.zoom + cam.x).toBeGreaterThanOrEqual(0);
    expect(400 * cam.zoom + cam.x).toBeLessThanOrEqual(800);
  });

  it("a condition in plain words is flagged where it is written; one the prototype reads is not", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    expect(screen.queryByRole("note")).toBeNull();
    const guard = screen.getByRole("textbox", { name: "Guard" });
    fireEvent.change(guard, { target: { value: "valid address" } });
    fireEvent.blur(guard);
    expect(screen.getByRole("note").textContent).toMatch(/cannot read this condition/);
    fireEvent.change(guard, { target: { value: "address != invalid" } });
    fireEvent.blur(guard);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("inline edit: label, guard, effect = one op each; unchanged = no op", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    const label = screen.getByRole("textbox", { name: "Label" });
    fireEvent.keyDown(label, { key: "Enter" }); // unchanged
    expect(sync.sent).toHaveLength(0);

    fireEvent.change(label, { target: { value: "Log in" } });
    fireEvent.keyDown(label, { key: "Enter" });
    fireEvent.change(screen.getByRole("textbox", { name: "Guard" }), { target: { value: "user=guest" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "Guard" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Effect" }), { target: { value: "user=logged" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "Effect" }));
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["setTransition", "setTransition", "setTransition"]);
    expect(useScene.getState().scene!.transitions.t1).toMatchObject({
      label: "Log in", guard: "user=guest", effect: "user=logged", fromId: "A", toId: "B", elementId: "btn",
    });
  });

  it("Escape in the field discards the draft", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    const label = screen.getByRole("textbox", { name: "Label" });
    fireEvent.change(label, { target: { value: "draft" } });
    fireEvent.keyDown(label, { key: "Escape" });
    fireEvent.blur(label);
    expect(sync.sent).toHaveLength(0);
    expect(label).toHaveValue("Next");
  });

  it("keys typed in the fields do not reach the global shortcuts", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    const onWindow = vi.fn();
    window.addEventListener("keydown", onWindow);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Label" }), { key: "k" });
    window.removeEventListener("keydown", onWindow);
    expect(onWindow).not.toHaveBeenCalled();
  });

  it("the trigger is a select with click/hover/press/drag/scroll/submit/auto/key/back", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition B to C\b/ }));
    const sel = screen.getByRole("combobox", { name: "Trigger" });
    expect(within(sel).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual(["click", "hover", "press", "drag", "scroll", "submit", "auto", "key", "back"]);
    fireEvent.change(sel, { target: { value: "submit" } });
    expect(useScene.getState().scene!.transitions.t2.trigger).toBe("submit");
  });

  it("a free-text trigger (from CLI/MCP) stays selectable and is not lost", () => {
    const s = useScene.getState().scene!;
    install({ ...s, transitions: { ...s.transitions, t2: { ...s.transitions.t2, trigger: "swipe" } } });
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition B to C\b/ }));
    const sel = screen.getByRole("combobox", { name: "Trigger" }) as HTMLSelectElement;
    expect(sel.value).toBe("swipe");
  });

  it("the hotspot element is chosen among the descendants of the source screen", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    const sel = screen.getByRole("combobox", { name: "Element" }) as HTMLSelectElement;
    expect(sel.value).toBe("btn");
    expect(within(sel).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual(["", "btn"]);
    fireEvent.change(sel, { target: { value: "" } });
    expect(useScene.getState().scene!.transitions.t1.elementId).toBe("");
  });

  it("«Delete transition» deletes it (one op, undoable) and closes the editor", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition B to C\b/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete transition" }));
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["deleteTransition"]);
    expect(useScene.getState().scene!.transitions.t2).toBeUndefined();
    expect(useFlowUi.getState().selectedTransitionId).toBeNull();
    useScene.getState().undo();
    expect(useScene.getState().scene!.transitions.t2).toBeDefined();
  });

  it("the only way out of a hotspot has no chain to join", () => {
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    expect(screen.getByRole("combobox", { name: "Trigger" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add to if / else chain" })).toBeNull();
  });

  it("the if / else chain: add to it, move within it, leave it (one gesture each)", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A", "Pay")], [
      transition("p1", "f1", "A", "B", { label: "Big", elementId: "btn", guard: "total > 100" }),
      transition("p2", "f1", "A", "C", { label: "Mid", elementId: "btn", guard: "total > 50" }),
    ]));
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add to if / else chain" }));
    expect(useScene.getState().scene!.transitions.p1.order).toBe(1);
    expect(screen.getByLabelText("Chain position")).toHaveTextContent("if, 1 of 1");
    // The second transition joins after the first.
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to C\b/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add to if / else chain" }));
    expect(useScene.getState().scene!.transitions.p2.order).toBe(2);
    expect(screen.getByLabelText("Chain position")).toHaveTextContent("else if, 2 of 2");
    expect(screen.getByRole("button", { name: "Later in the chain" })).toBeDisabled();
    // Moving it earlier swaps the two (two ops, ONE undo entry).
    sync.sent = [];
    fireEvent.click(screen.getByRole("button", { name: "Earlier in the chain" }));
    expect(sync.sent.map((o) => o.kind.case)).toEqual(["setTransition", "setTransition"]);
    expect(useScene.getState().scene!.transitions.p2.order).toBe(1);
    expect(useScene.getState().scene!.transitions.p1.order).toBe(2);
    useScene.getState().undo();
    expect(useScene.getState().scene!.transitions.p2.order).toBe(2);
    // Leaving the chain makes it independent again and renumbers the rest.
    fireEvent.click(screen.getByRole("button", { name: "Leave the chain" }));
    expect(useScene.getState().scene!.transitions.p2.order).toBeUndefined();
    expect(useScene.getState().scene!.transitions.p1.order).toBe(1);
  });

  it("a flow without transitions says so", () => {
    install(withFlows(baseScene(), [flowOf("f1", "A")], []));
    render(<FlowPanel />);
    expect(screen.getByText(/No transitions/)).toBeInTheDocument();
  });
});

describe("FlowPanel: problems and paths (AnalyzeFlows)", () => {
  const issueReport = () =>
    report("f1", {
      issues: [
        { kind: "dead_end", flowId: "f1", nodeId: "C", transitionId: "", message: "«C» is a dead end." },
        { kind: "dead_end", flowId: "f1", nodeId: "B", transitionId: "", message: "«B» is a dead end." },
        { kind: "ambiguous", flowId: "f1", nodeId: "", transitionId: "t2", message: "Two identical exits." },
      ],
      paths: [{ transitionIds: ["t1", "t2"], nodeIds: ["A", "B", "C"], loops: false }, { transitionIds: ["t1"], nodeIds: ["A", "B", "A"], loops: true }],
    });

  beforeEach(() => install(populated()));

  it("requests the analysis on mount and shows problems, counters and paths", async () => {
    const fetcher = vi.fn(async () => [issueReport()]);
    setAnalysisFetcher(fetcher);
    render(<FlowPanel />);
    expect(await screen.findByText("«C» is a dead end.")).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith("doc");
    const summary = screen.getByLabelText("Problem summary");
    expect(summary).toHaveTextContent("dead ends: 2");
    expect(summary).toHaveTextContent("ambiguous: 1");
    // the number next to the title
    expect(screen.getByText("Problems").parentElement).toHaveTextContent("3");

    const paths = screen.getByRole("list", { name: "Flow paths" });
    expect(within(paths).getByText("A → B → C")).toBeInTheDocument();
    expect(within(paths).getByText("A → B → A ↻")).toBeInTheDocument();
  });

  it("without problems: «No problems found»", async () => {
    setAnalysisFetcher(async () => [report("f1")]);
    render(<FlowPanel />);
    expect(await screen.findByText("No problems found.")).toBeInTheDocument();
    expect(screen.getByText(/No paths/)).toBeInTheDocument();
  });

  it("until something arrives it says the analysis is in progress / not available", async () => {
    setAnalysisFetcher(async () => []);
    render(<FlowPanel />);
    await waitFor(() => expect(screen.getByText("No analysis available.")).toBeInTheDocument());
  });

  it("a server error is shown without breaking the panel", async () => {
    setAnalysisFetcher(async () => {
      throw new Error("server down");
    });
    render(<FlowPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("server down");
    expect(screen.getByRole("list", { name: "Transitions" })).toBeInTheDocument();
  });

  it("clicking a node problem selects it and frames it (if out of view)", async () => {
    setAnalysisFetcher(async () => [issueReport()]);
    useScene.setState({ camera: { x: -9000, y: 0, zoom: 1 } });
    render(<FlowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "«C» is a dead end." }));
    expect(useScene.getState().selection).toEqual(["C"]);
    const cam = useScene.getState().camera;
    // C is at x 800..1000: now it is in view
    expect(800 * cam.zoom + cam.x).toBeGreaterThanOrEqual(0);
    expect(1000 * cam.zoom + cam.x).toBeLessThanOrEqual(800);
  });

  it("clicking a transition problem selects the arrow and deselects the nodes", async () => {
    setAnalysisFetcher(async () => [issueReport()]);
    useScene.getState().setSelection(["A"]);
    render(<FlowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Two identical exits." }));
    expect(useFlowUi.getState().selectedTransitionId).toBe("t2");
    expect(useScene.getState().selection).toEqual([]);
  });

  it("clicking a path selects its screens", async () => {
    setAnalysisFetcher(async () => [issueReport()]);
    render(<FlowPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "A → B → C" }));
    expect(useScene.getState().selection).toEqual(["A", "B", "C"]);
  });

  it("the analysis is retaken when the confirmed document changes", async () => {
    const fetcher = vi.fn(async () => [report("f1")]);
    setAnalysisFetcher(fetcher);
    render(<FlowPanel />);
    await screen.findByText("No problems found.");
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Transition A to B\b/ }));
    const label = screen.getByRole("textbox", { name: "Label" });
    fireEvent.change(label, { target: { value: "Other" } });
    fireEvent.keyDown(label, { key: "Enter" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2), { timeout: 3000 });
  });

  it("the shown problems are those of the current flow", async () => {
    setAnalysisFetcher(async () => [issueReport(), report("f2", { issues: [{ kind: "no_start", flowId: "f2", nodeId: "", transitionId: "", message: "Return without entry." }] })]);
    render(<FlowPanel />);
    await screen.findByText("«C» is a dead end.");
    expect(screen.queryByText("Return without entry.")).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("list", { name: "Flows" })).getByRole("button", { name: /Return/ }));
    expect(await screen.findByText("Return without entry.")).toBeInTheDocument();
  });
});

describe("FlowPanel: in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("Italian: the sections, the editor of a transition, its option labels and the problem summary", async () => {
    act(() => { useLanguage.getState().set("it"); });
    install(populated());
    setAnalysisFetcher(async () => [report("f1", {
      issues: [{ kind: "dead_end", flowId: "f1", nodeId: "C", transitionId: "", message: "«C» is a dead end." }],
      paths: [{ transitionIds: ["t1"], nodeIds: ["A", "B"], loops: false }],
    })]);
    render(<FlowPanel />);
    expect(screen.getByRole("button", { name: "Nuovo flusso" })).toBeInTheDocument();
    expect(screen.getByLabelText("Nome del flusso")).toHaveValue("Purchase");
    expect(screen.getByLabelText("Mostra anche gli altri flussi")).toBeInTheDocument();
    // The server writes its sentence in English: here it is said again in the language of the interface.
    expect(await screen.findByText("La schermata «C» è un vicolo cieco: non ha uscite e il suo tipo non è «Fine».")).toBeInTheDocument();
    for (const title of ["Flussi", "Flusso corrente", "Transizioni", "Problemi", "Percorsi"]) expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByLabelText("Riepilogo dei problemi")).toHaveTextContent("vicoli ciechi: 1");
    expect(screen.getByRole("list", { name: "Percorsi dei flussi" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Transizione da A a B\. Next\. Clic/ }));
    const trigger = screen.getByLabelText("Attivazione") as HTMLSelectElement;
    expect([...trigger.options].map((o) => o.textContent)).toEqual(["Clic", "Passaggio del mouse", "Pressione", "Trascinamento", "Scorrimento", "Invio del modulo", "Automatico", "Tasto", "Indietro"]);
    // The values on the wire do not change with the language.
    expect([...trigger.options].map((o) => o.value)).toEqual(["click", "hover", "press", "drag", "scroll", "submit", "auto", "key", "back"]);
    expect(within(screen.getByLabelText("Animazione")).getByRole("option", { name: "Dissolvenza" })).toBeInTheDocument();
    // The example stays code; only the words around it are translated.
    expect(screen.getByLabelText("Condizione")).toHaveAttribute("placeholder", "ad es. n > 3");
    expect(screen.getByRole("button", { name: "Elimina transizione" })).toHaveTextContent("Elimina");
  });

  it("Italian: the easings by their names, and a curve of its own as one", () => {
    const names = () => { const e = screen.getByLabelText("Andamento") as HTMLSelectElement; return { all: [...e.options].map((o) => o.textContent), on: e.selectedOptions[0]!.textContent }; };
    const eased = (easing: string) => { const { scene } = useScene.getState(); const t = Object.values(scene!.transitions)[0]!; act(() => useScene.setState({ scene: { ...scene!, transitions: { [t.id]: { ...t, animation: "dissolve", easing } } } })); };
    act(() => { useLanguage.getState().set("it"); });
    install(populated());
    render(<FlowPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Transizione da A a B/ }));
    eased("easeInOut");
    expect(names()).toEqual({ all: ["Ease in-out", "Lineare", "Ease in", "Ease out", "Molla"], on: "Ease in-out" });
    eased("cubicBezier(0.1, 0, 0, 1)");
    expect(names().on).toBe("Curva…");
  });

  it("Italian: the empty states", () => {
    act(() => { useLanguage.getState().set("it"); });
    render(<FlowPanel />);
    expect(screen.getByText("Nessun flusso")).toBeInTheDocument();
    expect(screen.getByText("Collega due schermate con lo strumento Collega (K): il primo flusso si crea da solo.")).toBeInTheDocument();
  });
});
