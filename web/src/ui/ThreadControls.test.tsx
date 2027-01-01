import { storyHeads, styleOps } from "@/ui/typographyOps";
import { useAccess } from "@/rpc/access";
import { PreflightPanel } from "@/ui/shell/PreflightPanel";
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, waitFor, render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import { META_NEXT, setThreadMeasure } from "@/store/threads";
import { ThreadControls } from "@/ui/ThreadControls";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const frame = (id: string, over: Partial<NodeLite> = {}, content = ""): NodeLite => ({
  id, parentId: "page1", orderKey: "a0", name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content, style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 1.25, align: "left" } }, ...over,
});

function install(selection: string[], ...nodes: NodeLite[]) {
  const scene = emptyScene("doc-1", "Untitled");
  scene.settings = { vertical: "publishing" };
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  useScene.getState().setScene(scene);
  useScene.setState({ selection, gesture: null, editingNodeId: null });
}
const node = (id: string) => useScene.getState().scene!.nodes.at(id)!;

beforeEach(() => {
  setThreadMeasure(() => (s) => s.length * 10);
  useScene.setState({ undoStack: [], redoStack: [] });
  useScene.getState().setSync(new FakeSync());
});
afterEach(() => { cleanup(); setThreadMeasure(null); });

describe("ThreadControls", () => {
  it("threads two selected frames in selection order, keeping every word in the first", () => {
    install(["B", "A"], frame("A", {}, "alpha"), frame("B", { x: 200 }, "beta"));
    render(<ThreadControls />);
    fireEvent.click(screen.getByRole("button", { name: "Thread frames" }));
    expect(node("B").meta?.[META_NEXT]).toBe("A");
    expect(node("B").text!.content).toBe("beta\nalpha");
    expect(node("A").text!.content).toBe("");
    useScene.getState().undo();
    expect(node("B").meta?.[META_NEXT]).toBeUndefined();
    expect(node("B").text!.content).toBe("beta");
    expect(node("A").text!.content).toBe("alpha");
  });

  it("two texts of a screen are not offered to become one story", () => {
    install(["B", "A"], frame("A", {}, "alpha"), frame("B", { x: 200 }, "beta"));
    const scene = useScene.getState().scene!;
    useScene.getState().setScene({ ...scene, settings: { ...scene.settings!, vertical: undefined } });
    useScene.setState({ selection: ["B", "A"] });
    const { container } = render(<ThreadControls />);
    expect(container).toBeEmptyDOMElement();
  });

  it("a frame that goes on a story reads and writes the style of the one it starts in", () => {
    install(["B"], frame("A", { meta: { [META_NEXT]: "B" } }, "alpha beta"), frame("B", { x: 200 }, ""));
    const scene = useScene.getState().scene!;
    expect(storyHeads(scene, ["B", "A"])).toEqual(["A"]);
    for (const op of styleOps(scene, ["B"], { italic: true })) useScene.getState().apply(op);
    expect(node("A").text!.style.italic).toBe(true);
    expect(node("B").text!.style.italic).toBeUndefined();
  });

  it("adds a linked empty frame beside a single frame and selects it", () => {
    install(["A"], frame("A", { x: 10, y: 20 }, "story"));
    render(<ThreadControls />);
    fireEvent.click(screen.getByRole("button", { name: "Add next frame" }));
    const next = node("A").meta![META_NEXT];
    expect(next).toBeTruthy();
    expect(node(next)).toMatchObject({ x: 134, y: 20, width: 100, height: 40, kind: "text" });
    expect(node(next).text!.content).toBe("");
    expect(node(next).meta?.[META_NEXT]).toBeUndefined();
    expect(useScene.getState().selection).toEqual([next]);
    // One undo removes both the frame and the link.
    useScene.getState().undo();
    expect(useScene.getState().scene!.nodes.at(next)).toBeUndefined();
    expect(node("A").meta?.[META_NEXT]).toBeUndefined();
  });

  it("with no room beside it on the sheet, the story goes on over a new page, in view", () => {
    install(["A"], frame("A", { x: 10, y: 10 }, "story"));
    const sc = useScene.getState().scene!;
    useScene.getState().setScene({ ...sc, pages: sc.pages.map((p) => ({ ...p, width: 120, height: 60, marginTop: 10, marginBottom: 10, marginLeft: 10, marginRight: 10 })) });
    useScene.setState({ selection: ["A"] });
    render(<ThreadControls />);
    expect(screen.queryByRole("button", { name: "Add next frame" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue on a new page" }));
    const { scene, currentPageId, selection, undoStack } = useScene.getState();
    const next = node("A").meta![META_NEXT];
    expect(scene!.pages).toHaveLength(2);
    expect(node(next)).toMatchObject({ parentId: scene!.pages[1].id, x: 10, y: 10, width: 100, height: 40 });
    expect(currentPageId).toBe(scene!.pages[1].id);
    expect(selection).toEqual([next]);
    expect(undoStack).toHaveLength(1);
  });

  it("shows where a frame sits in its chain and unlinks after it", () => {
    install(["A"], frame("A", { meta: { [META_NEXT]: "B" } }, "story"), frame("B", { x: 200 }));
    render(<ThreadControls />);
    expect(screen.getByText(/Frame 1 of 2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unlink after this frame" }));
    expect(node("A").meta?.[META_NEXT]).toBeUndefined();
  });

  it("tells a follower frame to edit in the first one, and flags left-over text", () => {
    install(["B"], frame("A", { meta: { [META_NEXT]: "B" }, height: 20 }, "aaaa bbbb cccc dddd eeee ffff"), frame("B", { x: 200, height: 20 }));
    render(<ThreadControls />);
    expect(screen.getByText(/Frame 2 of 2 · text left over · edit the text in the first frame/)).toBeInTheDocument();
  });

  it("text left over on a sheet: one button adds the pages it needs, linked", async () => {
    // Frames of 100 x 40 hold 2 lines of 10 characters; the story has 12 words of 9.
    const words = Array.from({ length: 12 }, (_, i) => `word${String(i).padStart(5, "0")}`).join(" ");
    install(["b"], frame("a", { meta: { [META_NEXT]: "b" } }, words), frame("b", { x: 200 }));
    const sc = useScene.getState().scene!;
    useScene.getState().setScene({ ...sc, pages: sc.pages.map((p) => ({ ...p, width: 120, height: 60, marginTop: 10, marginBottom: 10, marginLeft: 10, marginRight: 10 })) });
    useScene.setState({ selection: ["b"] });
    render(<ThreadControls />);
    expect(screen.getByText(/text left over/)).toBeInTheDocument();
    const pagesBefore = useScene.getState().scene!.pages.length;
    fireEvent.click(screen.getByRole("button", { name: "Add pages for the rest of the text" }));
    const after = useScene.getState().scene!;
    // 12 lines, 2 a frame: a and b hold 4, the 8 left take 4 new pages (their text area is 100 x 40 too).
    expect(after.pages.length).toBe(pagesBefore + 4);
    expect(useScene.getState().notice).toBe("The text runs on over 4 new pages.");
    const { chainFrom } = await import("@/store/threads");
    const { resolveScene } = await import("@/store/variables");
    const flowed = resolveScene(after);
    const chain = chainFrom(flowed, flowed.nodes.get("a")!);
    expect(chain).toHaveLength(6);
    expect(chain.at(-1)!.overset).toBeFalsy();
    expect(chain.map((f) => f.text!.content).join(" ").replace(/\s+/g, " ")).toBe(words);
    // Nothing left over: the button is gone.
    cleanup();
    render(<ThreadControls />);
    expect(screen.queryByRole("button", { name: "Add pages for the rest of the text" })).toBeNull();
  });

  it("the preflight offers those pages under its warning, to who can write", async () => {
    install([], frame("a", { meta: { [META_NEXT]: "b" } }, "word0 word1 word2 word3 word4 word5 word6 word7 word8 word9"), frame("b", { x: 200 }));
    const sc = useScene.getState().scene!;
    useScene.getState().setScene({ ...sc, pages: sc.pages.map((p) => ({ ...p, width: 120, height: 60, marginTop: 10, marginBottom: 10, marginLeft: 10, marginRight: 10 })) });
    useAccess.setState({ role: "view" });
    render(<PreflightPanel />);
    expect(screen.getByText(/has more text than its frames hold/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add pages for the rest of the text" })).toBeNull();
    act(() => useAccess.setState({ role: "owner" }));
    fireEvent.click(screen.getByRole("button", { name: "Add pages for the rest of the text" }));
    await waitFor(() => expect(screen.queryByText(/has more text than its frames hold/)).toBeNull());
    expect(useScene.getState().scene!.pages.length).toBeGreaterThan(1);
  });

  it("renders nothing for a non-text selection", () => {
    install(["R"], frame("R", { kind: "rect", text: undefined }));
    const { container } = render(<ThreadControls />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("editing a threaded story", () => {
  it("beginTextEditing on a follower edits the first frame; an emptied story is not deleted", () => {
    install([], frame("A", { meta: { [META_NEXT]: "B" } }, "story"), frame("B", { x: 200 }));
    useScene.getState().beginTextEditing("B");
    expect(useScene.getState().editingNodeId).toBe("A");
    useScene.getState().setScene(useScene.getState().scene!);
    // Emptied head of a chain survives endTextEditing (it has frames to refill).
    useScene.setState({ scene: { ...useScene.getState().scene!, nodes: useScene.getState().scene!.nodes.set("A", frame("A", { meta: { [META_NEXT]: "B" } }, "")) } });
    useScene.getState().endTextEditing();
    expect(useScene.getState().scene!.nodes.at("A")).toBeDefined();
  });
});
