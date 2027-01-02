import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { contextMenuEntries } from "@/ui/contextMenuItems";
import { LayersDialog } from "@/ui/LayersDialog";
import { LinksDialog } from "@/ui/LinksDialog";
import { ObjectStylesDialog } from "@/ui/ObjectStylesDialog";
import { SwatchesDialog } from "@/ui/SwatchesDialog";
import { ImageLinkControls, LayerControls, ObjectStyleControls } from "@/ui/GraphicsControls";
import { AnchorControls } from "@/ui/TextLayoutControls";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}
const STYLE = { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const };
const node = (over: Partial<NodeLite> & { id: string }): NodeLite => ({
  parentId: "page1", orderKey: "a" + over.id, name: over.id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 50, rotation: 0,
  fills: [{ r: 0, g: 0, b: 1, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
function install(nodes: NodeLite[], extra: Partial<SceneState> = {}) {
  const scene = nodes.reduce((s, n) => ({ ...s, nodes: s.nodes.set(n.id, n) }), { ...emptyScene("d", "d"), settings: { vertical: "publishing" as const }, ...extra });
  useScene.getState().setScene(scene);
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ currentPageId: "page1", selection: [], gesture: null, undoStack: [], redoStack: [], camera: { x: 0, y: 0, zoom: 1 } });
}
const scene = () => useScene.getState().scene!;
afterEach(cleanup);

describe("SwatchesDialog", () => {
  beforeEach(() => install([node({ id: "a" })]));
  const open = () => render(<SwatchesDialog isOpen onOpenChange={() => {}} />);

  it("makes a swatch, edits its CMYK, adds a tint, and uses it for the fill", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "New swatch" }));
    const v = () => Object.values(scene().variables).filter((x) => x.swatch);
    expect(v()).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Defined in CMYK"));
    const m = screen.getByRole("textbox", { name: "M" });
    fireEvent.change(m, { target: { value: "100" } });
    fireEvent.blur(m);
    expect(v()[0].cmyk).toMatchObject({ m: 1 });
    fireEvent.click(screen.getByRole("button", { name: "New tint of this swatch" }));
    expect(v()).toHaveLength(2);
    expect(v().find((x) => x.tintOf)).toMatchObject({ tint: 50 });
    act(() => useScene.setState({ selection: ["a"] }));
    fireEvent.click(screen.getByRole("button", { name: "Use for fill" }));
    expect(scene().nodes.get("a")!.bindings).toEqual({ "fills.0": v().find((x) => x.tintOf)!.id }); // the tint was selected after it was made
  });

  it("switches the document to CMYK and records the output profile", () => {
    open();
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "cmyk" } });
    expect(scene().settings?.colorMode).toBe("cmyk");
    const profile = screen.getByLabelText("Output profile");
    fireEvent.change(profile, { target: { value: "FOGRA39" } });
    fireEvent.blur(profile);
    expect(scene().settings).toMatchObject({ colorMode: "cmyk", iccProfile: "FOGRA39" });
    fireEvent.click(screen.getByRole("button", { name: "New swatch" }));
    expect(Object.values(scene().variables).find((x) => x.swatch)!.cmyk).toBeDefined(); // CMYK documents make CMYK swatches
  });
});

describe("SwatchesDialog: ICC profile and gradient swatches", () => {
  beforeEach(() => install([node({ id: "a" })]));
  const open = () => render(<SwatchesDialog isOpen onOpenChange={() => {}} />);
  const hash = "ab".repeat(32);

  it("shows gradients once there is a swatch to run from, and no button that could not work", () => {
    act(() => useScene.getState().setSelection([]));
    open();
    expect(screen.queryByRole("region", { name: "Gradient swatches" })).toBeNull();
    for (const b of screen.getAllByRole("button")) expect(b).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "New swatch" }));
    expect(screen.getByLabelText("Gradient start")).toBeInTheDocument();
    expect(screen.getByLabelText("Gradient end")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use for fill" })).toBeNull(); // nothing is selected
    act(() => useScene.getState().setSelection(["a"]));
    expect(screen.getByRole("button", { name: "Use for fill" })).toBeEnabled();
  });

  it("keeps the print settings folded, and open in a document that prints", () => {
    open();
    const group = () => screen.getByText("Print colours (CMYK, ICC profile)", { exact: false }).closest("details")!;
    expect(group().open).toBe(false);
    cleanup();
    act(() => useScene.getState().setScene({ ...scene(), settings: { colorMode: "cmyk" } }));
    open();
    expect(group().open).toBe(true);
  });

  it("offers to load a profile, says the conversion is plain without one, and removes a loaded one", () => {
    open();
    expect(screen.getByRole("button", { name: "Load ICC profile" })).toBeInTheDocument();
    expect(screen.getByText(/plain device one: load your printer's ICC profile/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove ICC profile" })).toBeNull();
    act(() => useScene.getState().setScene({ ...scene(), settings: { colorMode: "cmyk", iccProfile: "Coated", iccProfileAsset: hash } }));
    expect(screen.getByText(/embedded in the PDF, but its tables cannot be read here/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove ICC profile" }));
    expect(scene().settings).toEqual({ colorMode: "cmyk", iccProfile: "Coated" });
  });

  it("makes a gradient swatch from two swatches, applies it to the fill and deletes it", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "New swatch" }));
    fireEvent.click(screen.getByRole("button", { name: "New swatch" }));
    fireEvent.click(screen.getByRole("button", { name: "New gradient" }));
    const styles = () => Object.values(scene().paintStyles);
    expect(styles()).toHaveLength(1);
    expect(styles()[0]!.paints[0]!.gradient!.stops).toHaveLength(2);
    expect(screen.getByRole("list", { name: "Gradient swatches" })).toBeInTheDocument();
    act(() => useScene.setState({ selection: ["a"] }));
    fireEvent.click(screen.getAllByRole("button", { name: "Use for fill" }).at(-1)!);
    expect(scene().nodes.get("a")!.fillStyleId).toBe(styles()[0]!.id);
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" }).at(-1)!); // the gradient's is the last one on the page
    expect(styles()).toHaveLength(0);
  });
});

describe("ObjectStylesDialog and controls", () => {
  beforeEach(() => install([node({ id: "a", opacity: 0.5, cornerRadius: 4 }), node({ id: "b" })]));

  it("with no style and nothing selected it says what to do first, and has no button that could not work", () => {
    useScene.setState({ selection: [] });
    render(<ObjectStylesDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByText("Select a shape on the page.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New from selection" })).toBeNull();
  });

  it("makes a style from the selection, applies it to another shape and redefines it once", () => {
    useScene.setState({ selection: ["a"] });
    render(<ObjectStylesDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "New from selection" }));
    const id = Object.keys(scene().objectStyles)[0];
    expect(scene().nodes.get("a")!.objectStyleId).toBe(id);
    act(() => useScene.setState({ selection: ["b"] }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to selection" }));
    expect(scene().nodes.get("b")!.objectStyleId).toBe(id);
    fireEvent.click(screen.getByLabelText("Corner radius"));
    expect(scene().objectStyles[id].sets).not.toContain("corner_radius");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(scene().objectStyles[id]).toBeUndefined();
    expect(scene().nodes.get("b")!.objectStyleId).toBeUndefined();
  });

  it("the panel's picker applies and detaches a style", () => {
    useScene.setState({ selection: ["a"] });
    const { unmount } = render(<ObjectStyleControls />);
    fireEvent.click(screen.getByRole("button", { name: "New style from this" }));
    unmount();
    useScene.setState({ selection: ["a", "b"] });
    render(<ObjectStyleControls />);
    expect(screen.getByLabelText("Object style")).toHaveValue("__mixed");
    const id = Object.keys(scene().objectStyles)[0];
    fireEvent.change(screen.getByLabelText("Object style"), { target: { value: id } });
    expect(scene().nodes.get("b")!.objectStyleId).toBe(id);
    fireEvent.change(screen.getByLabelText("Object style"), { target: { value: "" } });
    expect(scene().nodes.get("a")!.objectStyleId).toBeUndefined();
  });

  it("offers no object style for a group", () => {
    install([node({ id: "g", kind: "group" })]);
    useScene.setState({ selection: ["g"] });
    expect(render(<ObjectStyleControls />).container).toBeEmptyDOMElement();
  });
});

describe("LayersDialog and controls", () => {
  beforeEach(() => install([node({ id: "a" })], { pages: [{ id: "page1", name: "One" }] }));

  it("creates a layer, moves the selection onto it, hides and locks it", () => {
    useScene.setState({ selection: ["a"] });
    render(<LayersDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "New layer" }));
    const [layer] = scene().layers;
    expect(layer.name).toBe("Layer 1");
    fireEvent.click(screen.getByRole("button", { name: "Move selection here" }));
    expect(scene().nodes.get("a")!.layerId).toBe(layer.id);
    fireEvent.click(screen.getByLabelText("Locked: Layer 1"));
    fireEvent.click(screen.getByLabelText("Hidden: Layer 1"));
    expect(scene().layers[0]).toMatchObject({ locked: true, hidden: true });
    fireEvent.click(screen.getByRole("button", { name: "Delete Layer 1" }));
    expect(scene().layers).toHaveLength(0);
    expect(scene().nodes.get("a")!.layerId).toBeUndefined();
  });

  it("the panel's picker puts the selection on a layer", () => {
    install([node({ id: "a" })], { layers: [{ id: "l", name: "Art" }] });
    useScene.setState({ selection: ["a"] });
    render(<LayerControls />);
    fireEvent.change(screen.getByLabelText("Layer"), { target: { value: "l" } });
    expect(scene().nodes.get("a")!.layerId).toBe("l");
  });
});

describe("links", () => {
  const img = node({ id: "img", kind: "image", fills: [], width: 144, height: 72, image: { assetHash: "a".repeat(64), originalName: "photo.jpg", pixelWidth: 288, pixelHeight: 144 } });
  it("shows the file, the size and a low-resolution warning, and fits the image", () => {
    install([img], { pages: [{ id: "page1", name: "One", width: 595, height: 842 }] });
    useScene.setState({ selection: ["img"] });
    render(<ImageLinkControls />);
    expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    expect(screen.getByText(/288 × 144 px · 144 ppi/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/under 150 ppi/);
    fireEvent.click(screen.getByRole("button", { name: "Print size (300 ppi)" }));
    expect(scene().nodes.get("img")).toMatchObject({ width: 69.12, height: 34.56 });
  });
  it("offers only the sizes that would change the picture", () => {
    install([{ ...img, width: 288, height: 144 }]);
    useScene.setState({ selection: ["img"] });
    render(<ImageLinkControls />);
    const names = () => screen.getAllByRole("button").map((b) => b.textContent);
    expect(names()).toEqual(["Replace…"]);
    act(() => { const s = scene(); useScene.getState().setScene({ ...s, nodes: s.nodes.set("img", { ...img, width: 200, height: 200 }) }); useScene.setState({ selection: ["img"] }); });
    expect(names()).toEqual(["Replace…", "Original proportions", "Actual size"]);
    fireEvent.click(screen.getByRole("button", { name: "Original proportions" }));
    expect(scene().nodes.get("img")).toMatchObject({ width: 200, height: 100 });
  });
  it("replaces a picture from its menu, and only a picture", () => {
    install([img, node({ id: "box" })]);
    const has = (id: string) => contextMenuEntries(scene(), [id]).some((e) => "id" in e && e.id === "replace-image");
    expect([has("img"), has("box")]).toEqual([true, false]);
  });
  it("does not judge a picture on a screen by its print", () => {
    install([{ ...img, width: 288, height: 144 }]);
    useScene.setState({ selection: ["img"] });
    render(<ImageLinkControls />);
    expect(screen.getByText("288 × 144 px")).toBeInTheDocument();
    expect(screen.queryByText(/ppi/)).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("says the file's name only when the layer has another", () => {
    install([{ ...img, name: "photo.jpg" }]);
    useScene.setState({ selection: ["img"] });
    render(<ImageLinkControls />);
    expect(screen.queryByText("photo.jpg")).toBeNull();
  });
  it("lists every image and opens it on its page", () => {
    install([img, node({ id: "img2", kind: "image", fills: [], parentId: "page2", image: { assetHash: "b".repeat(64), originalName: "two.png" } })], { pages: [{ id: "page1", name: "One", width: 595, height: 842 }, { id: "page2", name: "Two", width: 595, height: 842 }] });
    render(<LinksDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent(/1 image is under 150 ppi/);
    fireEvent.click(screen.getByRole("button", { name: "Show img2" }));
    expect(useScene.getState().currentPageId).toBe("page2");
    expect(useScene.getState().selection).toEqual(["img2"]);
    expect(screen.getByRole("button", { name: "Show img2" })).toHaveAttribute("aria-current", "true");
  });
});

describe("AnchorControls", () => {
  it("anchors an object in a text and releases it", () => {
    install([node({ id: "t", kind: "text", fills: [], text: { content: "hello", style: STYLE } }), node({ id: "pic12345xyz" })]);
    useScene.setState({ selection: ["t", "pic12345xyz"] });
    const { unmount } = render(<AnchorControls />);
    fireEvent.click(screen.getByRole("button", { name: "Anchor the object in the text" }));
    expect(scene().nodes.get("t")!.text!.content).toBe("hello[@pic12345]");
    unmount();
    useScene.setState({ selection: ["t"] });
    render(<AnchorControls />);
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(scene().nodes.get("t")!.text!.content).toBe("hello");
  });

  it("is not offered on a screen, where one already anchored can still be released", () => {
    const text = (content: string) => node({ id: "t", kind: "text", fills: [], text: { content, style: STYLE } });
    install([text("City"), node({ id: "field" })], { settings: {} });
    useScene.setState({ selection: ["t", "field"] });
    const { container, unmount } = render(<AnchorControls />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    install([text("hello[@pic12345]"), node({ id: "pic12345xyz" })], { settings: {} });
    useScene.setState({ selection: ["pic12345xyz"] });
    render(<AnchorControls />);
    expect(screen.getByRole("button", { name: "Release" })).toBeInTheDocument();
  });

  it("says why an anchored object does not move, and releases it from its own panel", () => {
    install([node({ id: "t", kind: "text", fills: [], text: { content: "hello [@pic12345]", style: STYLE } }), node({ id: "pic12345xyz" }), node({ id: "free" })]);
    useScene.setState({ selection: ["pic12345xyz"] });
    const { container } = render(<AnchorControls />);
    expect(screen.getByText(/The text places this object/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(scene().nodes.get("t")!.text!.content).toBe("hello ");
    expect(container).toBeEmptyDOMElement();
    act(() => useScene.setState({ selection: ["free"] }));
    expect(container).toBeEmptyDOMElement();
  });
});
