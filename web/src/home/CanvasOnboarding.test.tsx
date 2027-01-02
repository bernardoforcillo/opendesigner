import { makeDeletePageOp } from "@/tools/ops";
import { useAccess } from "@/rpc/access";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CanvasOnboarding, fitCameraToScreens, FIT_MARGIN } from "@/home/CanvasOnboarding";
import { useScene } from "@/store/store";
import { useFlowUi } from "@/store/flowUi";
import { emptyScene } from "@/store/types";
import { baseScene, flowOf, transition, withFlows } from "@/flow/testSupport";
import { loadDocPrefs, SHIPPED_EVENT } from "@/home/docPrefs";
import { TEMPLATES } from "@/templates/catalog";
import { useLanguage } from "@/i18n";
import { en } from "@/i18n/locales/en";

const client = () => ({ submitOp: vi.fn(async () => ({})) });

function install(scene = emptyScene("doc-1", "Doc")) {
  act(() => useScene.getState().setScene(scene));
}

describe("CanvasOnboarding", () => {
  beforeEach(() => {
    localStorage.clear();
    useScene.getState().setScene(null);
    useFlowUi.getState().setPresenting(false);
  });
  afterEach(() => { cleanup(); useScene.setState({ canUndo: false }); });

  it("on an empty document it shows 'Where do you want to start?' with the templates, 'Add a screen' and the 4 steps", () => {
    install();
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    const card = screen.getByRole("region", { name: "Where do you want to start?" });
    expect(card).toBeInTheDocument();
    for (const { name: n } of TEMPLATES.filter((t) => t.id !== "blank")) {
      expect(screen.getByRole("button", { name: `Apply the ${n} template` })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /Add a screen/ })).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "Steps" }).querySelectorAll("li");
    expect([...steps].map((li) => li.textContent?.replace(/^\d/, ""))).toEqual(["Draw", "Connect", "Try", "Ship"]);
    expect([...steps].every((li) => li.getAttribute("data-done") === "false")).toBe(true);
  });

  it("does not capture clicks on the canvas: the container is pointer-events-none, only the card takes them", () => {
    install();
    const { container } = render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(container.firstElementChild).toHaveClass("pointer-events-none");
    expect(screen.getByRole("region", { name: "Where do you want to start?" })).toHaveClass("pointer-events-auto");
  });

  it("steps aside once a creation tool is picked: the corner checklist replaces the card in the middle", () => {
    install();
    const { rerender } = render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.getByRole("region", { name: "Where do you want to start?" })).toBeInTheDocument();
    rerender(<CanvasOnboarding onDrawScreen={() => {}} drawing client={client()} />);
    expect(screen.queryByRole("region", { name: "Where do you want to start?" })).toBeNull();
    expect(screen.getByText("Draw")).toBeInTheDocument();
    // Back to Select with nothing drawn: the question is asked again.
    rerender(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.getByRole("region", { name: "Where do you want to start?" })).toBeInTheDocument();
  });

  it("'Add a screen' notifies the editor (which adds it)", async () => {
    install();
    const onDraw = vi.fn();
    render(<CanvasOnboarding onDrawScreen={onDraw} client={client()} />);
    await userEvent.click(screen.getByRole("button", { name: /Add a screen/ }));
    expect(onDraw).toHaveBeenCalledTimes(1);
  });

  it("a template is applied to THIS document, via RPC, with the document's ids", async () => {
    install();
    const c = client();
    render(<CanvasOnboarding onDrawScreen={() => {}} client={c} />);
    await userEvent.click(screen.getByRole("button", { name: `Apply the ${TEMPLATES.find((t) => t.id === "onboarding")!.name} template` }));
    await waitFor(() => expect(c.submitOp).toHaveBeenCalled());
    const calls = (c.submitOp as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.every(([r]) => r.docId === "doc-1" && r.op.docId === "doc-1")).toBe(true);
    // until the template has fully arrived the big card stays
    expect(screen.getByRole("region", { name: "Where do you want to start?" })).toBeInTheDocument();
  });

  it("the X closes the card and the choice is remembered per document (even after a remount)", async () => {
    install();
    const { unmount } = render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    await userEvent.click(screen.getByRole("button", { name: /don't show again/ }));
    expect(screen.queryByRole("region", { name: "Where do you want to start?" })).not.toBeInTheDocument();
    expect(loadDocPrefs("doc-1").dismissed).toBe(true);
    unmount();
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.queryByRole("region", { name: "Where do you want to start?" })).not.toBeInTheDocument();
    // another document is not touched
    install({ ...emptyScene("doc-2", "Other") });
    cleanup();
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.getByRole("region", { name: "Where do you want to start?" })).toBeInTheDocument();
  });

  it("with screens the big card gives way to 'Getting started', which ticks itself off", () => {
    install(baseScene());
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.queryByRole("region", { name: "Where do you want to start?" })).not.toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Getting started" });
    expect(card).toHaveTextContent("1/4");
    const done = () => [...card.querySelectorAll("li")].filter((li) => li.getAttribute("data-done") === "true").map((li) => li.textContent);
    expect(done()).toEqual(["Draw"]);
    // the document changes: a transition is born -> Connect ticks off
    act(() => useScene.getState().setScene(withFlows(baseScene(), [flowOf("f", "A")], [transition("t", "f", "A", "B")])));
    expect(done()).toEqual(["Draw", "Connect"]);
    expect(card).toHaveTextContent("2/4");
  });

  it("is not shown to someone who cannot draw: a view or comment link is not here to make screens", () => {
    install(baseScene());
    try {
      act(() => useAccess.setState({ role: "view" }));
      const { unmount } = render(<CanvasOnboarding onDrawScreen={() => {}} onConnect={() => {}} client={client()} />);
      expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
      unmount();
      act(() => useAccess.setState({ role: "edit" }));
      render(<CanvasOnboarding onDrawScreen={() => {}} onConnect={() => {}} client={client()} />);
      expect(screen.getByRole("region", { name: "Getting started" })).toBeInTheDocument();
    } finally {
      act(() => useAccess.setState({ role: null }));
    }
  });

  it("steps aside when the canvas is a strip: next to an open panel on a phone it hid the drawing and its own button", () => {
    install(baseScene());
    render(<CanvasOnboarding onDrawScreen={() => {}} onConnect={() => {}} client={client()} />);
    // A container query on the canvas area: the card is hidden below 220 px of canvas and comes back above it.
    expect(screen.getByRole("region", { name: "Getting started" }).className).toContain("@max-[220px]:hidden");
  });

  it("the first card steps aside too when the canvas is a strip", () => {
    install({ ...emptyScene("d", "d") });
    render(<CanvasOnboarding onDrawScreen={() => {}} onConnect={() => {}} client={client()} />);
    expect(screen.getByRole("region", { name: "Where do you want to start?" }).parentElement!.className).toContain("@max-[220px]:hidden");
  });

  it("with the Connect tool in hand it says what to do with it, instead of offering the tool again", () => {
    install(baseScene());
    const { rerender } = render(<CanvasOnboarding onDrawScreen={() => {}} onConnect={() => {}} client={client()} />);
    expect(screen.getByRole("button", { name: "Connect screens" })).toBeInTheDocument();
    rerender(<CanvasOnboarding onDrawScreen={() => {}} onConnect={() => {}} connecting client={client()} />);
    expect(screen.queryByRole("button", { name: "Connect screens" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Now drag from one screen to the one it leads to.");
  });

  it("with one screen alone the next step is a second screen, not a connection to nowhere", async () => {
    const user = userEvent.setup();
    const onDrawScreen = vi.fn(), onConnect = vi.fn();
    const base = baseScene();
    install({ ...base, nodes: base.nodes.delete("B").delete("C") });
    act(() => useFlowUi.getState().setMode("flows"));
    // Even with the Connect tool in hand: there is nothing to drag to, and Flows has no tool to draw a screen.
    render(<CanvasOnboarding onDrawScreen={onDrawScreen} onConnect={onConnect} connecting client={client()} />);
    expect(screen.queryByText("Now drag from one screen to the one it leads to.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add another screen" }));
    expect(onDrawScreen).toHaveBeenCalledTimes(1);
    expect(onConnect).not.toHaveBeenCalled();
    expect(useFlowUi.getState().mode).toBe("design");
  });

  it("the next step has a button that takes you there, for who does not know the key", async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn();
    install(baseScene());
    render(<CanvasOnboarding onDrawScreen={() => {}} onConnect={onConnect} client={client()} />);
    // Screens drawn, nothing connected: the button puts the Connect tool in hand.
    await user.click(screen.getByRole("button", { name: "Connect screens" }));
    expect(onConnect).toHaveBeenCalledTimes(1);
    // Connected: the button opens the prototype, which ticks "Try"...
    act(() => useScene.getState().setScene(withFlows(baseScene(), [flowOf("f", "A")], [transition("t", "f", "A", "B")])));
    await user.click(screen.getByRole("button", { name: "Try the prototype" }));
    expect(useFlowUi.getState()).toMatchObject({ mode: "flows", presenting: true });
    // ...and the last one leads to Develop mode, where the code is.
    await user.click(screen.getByRole("button", { name: "Get the code" }));
    expect(useFlowUi.getState().mode).toBe("dev");
    act(() => useFlowUi.getState().setMode("design"));
  });

  it("what came ready-made is not ticked as done: the first step is to change something, and a change ticks it", () => {
    useScene.setState({ canUndo: false });
    install(withFlows(baseScene(), [flowOf("f", "A")], [transition("t", "f", "A", "B")]));
    const { unmount } = render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    const steps = () => [...screen.getByRole("region", { name: "Getting started" }).querySelectorAll("li")].map((li) => [li.textContent!.replace(/^\d/, ""), li.getAttribute("data-done")]);
    expect(steps()).toEqual([["Edit", "false"], ["Try", "false"], ["Ship", "false"]]);
    expect(screen.getByText(/Double-click a text/)).toBeInTheDocument();
    // An empty page more is not that change.
    act(() => useScene.setState({ canUndo: true, undoStack: [[makeDeletePageOp("page2")]] }));
    expect(steps()[0]).toEqual(["Edit", "false"]);
    act(() => useScene.setState({ canUndo: true, undoStack: [] }));
    expect(steps()[0]).toEqual(["Edit", "true"]);
    expect(screen.getByRole("button", { name: "Try the prototype" })).toBeInTheDocument();
    // Opened again, it is still this person's change.
    unmount();
    useScene.setState({ canUndo: false });
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(steps()[0]).toEqual(["Edit", "true"]);
  });

  it("opening the prototype ticks 'Present' and remembers it", () => {
    install(withFlows(baseScene(), [flowOf("f", "A")], [transition("t", "f", "A", "B")]));
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    act(() => useFlowUi.getState().setPresenting(true));
    const card = screen.getByRole("region", { name: "Getting started" });
    expect(card).toHaveTextContent("1/3");
    expect(loadDocPrefs("doc").presented).toBe(true); // baseScene() has id "doc"
  });

  it("the export event ticks 'Ship'; once the checklist is complete the card disappears and does not come back", () => {
    install(withFlows(baseScene(), [flowOf("f", "A")], [transition("t", "f", "A", "B")]));
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    act(() => useFlowUi.getState().setPresenting(true));
    act(() => { window.dispatchEvent(new Event(SHIPPED_EVENT)); });
    act(() => useScene.setState({ canUndo: true }));
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
    expect(loadDocPrefs("doc")).toMatchObject({ presented: true, shipped: true, dismissed: true });
  });
});

describe("CanvasOnboarding in the other verticals", () => {
  beforeEach(() => {
    localStorage.clear();
    useScene.getState().setScene(null);
  });
  afterEach(cleanup);

  it("a publication offers publishing templates, with no screen to draw and no checklist", () => {
    install({ ...emptyScene("doc-1", "Doc"), settings: { vertical: "publishing" } });
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.getByRole("region", { name: "Where do you want to start?" })).toBeInTheDocument();
    for (const n of ["Book", "Magazine", "Report"]) expect(screen.getByRole("button", { name: `Apply the ${n} template` })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply the Onboarding template" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add a screen/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "Steps" })).toBeNull();
  });

  it("a design document offers the design templates", () => {
    install({ ...emptyScene("doc-1", "Doc"), settings: { vertical: "design" } });
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    for (const n of ["Poster", "Brand sheet"]) expect(screen.getByRole("button", { name: `Apply the ${n} template` })).toBeInTheDocument();
  });

  it("an empty Board offers its own templates and a note, and steps aside for who takes a tool", () => {
    install(emptyScene("doc-1", "Doc"));
    const onNote = vi.fn();
    const { rerender } = render(<CanvasOnboarding onDrawScreen={() => {}} onNote={onNote} client={client()} />);
    for (const n of ["Brainstorm", "Retrospective", "User flow", "Customer journey"]) expect(screen.getByRole("button", { name: `Apply the ${n} template` })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply the Checkout template" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a sticky note" }));
    expect(onNote).toHaveBeenCalledOnce();
    rerender(<CanvasOnboarding onDrawScreen={() => {}} onNote={onNote} drawing client={client()} />);
    expect(screen.queryByRole("region")).toBeNull();
    // Nor is an app's checklist for a board with something on it.
    act(() => install(baseScene()));
    rerender(<CanvasOnboarding onDrawScreen={() => {}} onNote={onNote} client={client()} />);
    expect(screen.queryByRole("region")).toBeNull();
    rerender(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.getByRole("region", { name: "Getting started" })).toBeInTheDocument();
  });

  it("steps aside once a master or a second page is made", () => {
    const scene = emptyScene("doc-1", "Doc");
    install({ ...scene, settings: { vertical: "publishing" }, pages: [...scene.pages, { id: "m", name: "A-Master", isMaster: true }] });
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("never shows the screens checklist once there is content", () => {
    const scene = emptyScene("doc-1", "Doc");
    install({ ...scene, settings: { vertical: "publishing" }, nodes: scene.nodes.set("r", { id: "r", parentId: "page1", orderKey: "a0", name: "r", visible: true, opacity: 1, x: 0, y: 0, width: 5, height: 5, rotation: 0, fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false }) });
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(screen.queryByRole("region")).toBeNull();
  });
});

describe("framing the document on open", () => {
  const size = (w: number, h: number) => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => w });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => h });
  };
  beforeEach(() => {
    localStorage.clear();
    useScene.getState().setScene(null);
    size(1000, 600);
  });
  afterEach(() => {
    cleanup();
    size(0, 0);
  });
  const START = { x: 0, y: 0, zoom: 1 };

  it("a document that opens with screens is framed whole", () => {
    useScene.setState({ camera: START });
    act(() => useScene.getState().setScene(baseScene()));
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    expect(useScene.getState().camera).not.toEqual(START);
  });

  it("a document that opens empty is left alone when its first screen is drawn: the canvas does not jump", () => {
    const filled = baseScene();
    act(() => useScene.getState().setScene({ ...emptyScene(filled.id, "Doc") }));
    useScene.setState({ camera: START });
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    // The user draws: the same document now has screens.
    act(() => useScene.getState().setScene(filled));
    expect(useScene.getState().camera).toEqual(START);
  });
});

describe("fitCameraToScreens", () => {
  it("frames all the screens, never beyond 1:1, centered", () => {
    const cam = fitCameraToScreens(baseScene(), 1000, 600)!;
    // A, B, C: x 0..1000, y 0..300 (200 wide each, at a 400 pitch)
    expect(cam.zoom).toBeCloseTo((1000 - 2 * FIT_MARGIN) / 1000, 5);
    const worldCenterX = 500, worldCenterY = 150;
    expect(worldCenterX * cam.zoom + cam.x).toBeCloseTo(500, 5);
    expect(worldCenterY * cam.zoom + cam.y).toBeCloseTo(300, 5);
  });
  it("a single small screen is not enlarged beyond 1", () => {
    const scene = { ...baseScene() };
    const one = { ...scene, nodes: scene.nodes.delete("B").delete("C") };
    expect(fitCameraToScreens(one, 4000, 3000)!.zoom).toBe(1);
  });
  it("without screens or without space there is no camera", () => {
    expect(fitCameraToScreens(emptyScene("d", "n"), 800, 600)).toBeNull();
    expect(fitCameraToScreens(baseScene(), 0, 0)).toBeNull();
  });
});

describe("CanvasOnboarding in another language", () => {
  beforeEach(() => {
    localStorage.clear();
    useScene.getState().setScene(null);
    useFlowUi.getState().setPresenting(false);
  });
  afterEach(() => {
    cleanup();
    act(() => { useLanguage.getState().set("system"); });
  });

  it("the names and taglines of the templates the card offers are catalog keys", () => {
    for (const t of TEMPLATES.filter((x) => !x.id.startsWith("blank"))) {
      expect(en, t.name).toHaveProperty([t.name]);
      expect(en, t.tagline).toHaveProperty([t.tagline]);
    }
  });

  it("Italian: the big card, its templates and the steps", () => {
    act(() => { useLanguage.getState().set("it"); });
    install();
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    const card = screen.getByRole("region", { name: "Da dove vuoi iniziare?" });
    expect(card).toHaveTextContent("Un modello ti dà schermate già collegate, pronte da provare; oppure disegna le tue.");
    expect(screen.getByRole("button", { name: "Applica il modello Accesso e registrazione" })).toHaveTextContent("Accesso, registrazione, recupero, dashboard: con condizioni.");
    expect(screen.getByRole("button", { name: /Aggiungi una schermata/ })).toHaveTextContent("A");
    expect(screen.getByRole("button", { name: "Chiudi e non mostrare più per questo documento" })).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "Passaggi" }).querySelectorAll("li");
    expect([...steps].map((li) => li.textContent?.replace(/^\d/, ""))).toEqual(["Disegna", "Collega", "Prova", "Consegna"]);
  });

  it("Italian: the compact card names the next step and its hint", () => {
    act(() => { useLanguage.getState().set("it"); });
    install(baseScene());
    render(<CanvasOnboarding onDrawScreen={() => {}} client={client()} />);
    const card = screen.getByRole("region", { name: "Per iniziare" });
    expect(card).toHaveTextContent("Unisci due schermate con una freccia: tasto K.");
    expect(screen.getByRole("button", { name: "Chiudi Per iniziare" })).toBeInTheDocument();
  });
});
