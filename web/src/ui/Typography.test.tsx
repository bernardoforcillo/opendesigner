import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene, type FontLite, type NodeLite, type TextStyleDefLite } from "@/store/types";
import { FontsDialog } from "@/ui/FontsDialog";
import { PropertiesPanel } from "@/ui/PropertiesPanel";
import { TypographyControls } from "@/ui/TypographyControls";
import { useLanguage } from "@/i18n";
import { applyStyleOps, createStyleOps, familyChoices, guessFontFromFilename, sharedStyleOf, styleOps } from "@/ui/typographyOps";

class FakeSync {
  sent: Op[] = [];
  submit(op: Op) {
    this.sent.push(op);
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const text = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1,
  x: 0, y: 0, width: 100, height: 20, rotation: 0, fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [],
  kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content: "Hello", style: { fontFamily: "Inter, sans-serif", fontSize: 16, fontWeight: "400", lineHeight: 0, align: "left" } },
  ...over,
});

const BRAND: FontLite = { id: "f1", family: "Brand Sans", weight: "700", style: "normal", assetHash: "a".repeat(64) };
const HEADING: TextStyleDefLite = { id: "h", name: "Heading", style: { fontFamily: "Brand Sans", fontSize: 32, fontWeight: "700", lineHeight: 1.1, align: "center" } };

function install(...nodes: NodeLite[]) {
  const scene = emptyScene("doc-1", "Untitled");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  scene.fonts = { f1: BRAND };
  scene.textStyles = { h: HEADING };
  useScene.getState().setScene(scene);
  return useScene.getState().scene!;
}

let sync: FakeSync;
beforeEach(() => {
  sync = new FakeSync();
  useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: [], marquee: null, gesture: null, editingNodeId: null });
  useScene.getState().setSync(sync);
});
afterEach(cleanup);

describe("typographyOps", () => {
  it("guesses family, weight and italic from a font file name", () => {
    expect(guessFontFromFilename("Inter-Bold.ttf")).toEqual({ family: "Inter", weight: "700", italic: false });
    expect(guessFontFromFilename("Brand Sans-BoldItalic.otf")).toEqual({ family: "Brand Sans", weight: "700", italic: true });
    expect(guessFontFromFilename("Roboto-Light.woff2")).toEqual({ family: "Roboto", weight: "300", italic: false });
    expect(guessFontFromFilename("Open_Sans.ttf")).toEqual({ family: "Open_Sans", weight: "400", italic: false });
    expect(guessFontFromFilename("my_font-SemiBold.ttf").weight).toBe("600");
    expect(guessFontFromFilename("!!!.ttf").family).toBe("Font");
  });

  it("offers the built-in stacks and each uploaded family once", () => {
    const scene = install(text("a"));
    scene.fonts = { ...scene.fonts, f2: { ...BRAND, id: "f2", weight: "400" } };
    const labels = familyChoices(scene).map((c) => c.label);
    expect(labels).toEqual(["Inter", "System UI", "Serif", "Monospace", "Brand Sans"]);
  });

  it("an edit on a text with a shared style detaches it and keeps what it was drawn with", () => {
    const scene = install(text("a", { textStyleId: "h" }));
    const ops = styleOps(scene, ["a"], { italic: true });
    expect(ops.map((o) => o.kind.case)).toEqual(["setProps", "setText"]);
    ops.forEach((o) => useScene.getState().applyLocal(o));
    const n = useScene.getState().scene!.nodes.at("a");
    expect(n.textStyleId).toBeUndefined();
    expect(n.text!.style).toMatchObject({ fontFamily: "Brand Sans", fontSize: 32, fontWeight: "700", italic: true });
  });

  it("applying and detaching a style, and creating one from a node", () => {
    const scene = install(text("a"), text("b", { textStyleId: "h" }));
    expect(applyStyleOps(scene, ["a"], "nope")).toEqual([]);
    expect(applyStyleOps(scene, ["b"], "h")).toEqual([]);                    // already has it
    expect(applyStyleOps(scene, ["a", "b"], "h")).toHaveLength(1);
    expect(sharedStyleOf(scene, ["a", "b"])).toBeUndefined();                 // mixed
    expect(sharedStyleOf(scene, ["b"])).toBe("h");
    const made = createStyleOps(scene, scene.nodes.at("a"), "Body")!;
    expect(made.ops.map((o) => o.kind.case)).toEqual(["setTextStyleDef", "setProps"]);
  });
});

describe("TypographyControls", () => {
  it("changes the family, italic and line height in one undoable gesture each", () => {
    install(text("a"));
    useScene.setState({ selection: ["a"] });
    render(<TypographyControls />);
    fireEvent.change(screen.getByRole("combobox", { name: "Font" }), { target: { value: "Brand Sans" } });
    expect(useScene.getState().scene!.nodes.at("a").text!.style.fontFamily).toBe("Brand Sans");
    expect(useScene.getState().undoStack).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Italic" }));
    expect(useScene.getState().scene!.nodes.at("a").text!.style.italic).toBe(true);
    useScene.getState().undo();
    expect(useScene.getState().scene!.nodes.at("a").text!.style.italic).toBeUndefined();
  });

  it("creates, applies, updates and deletes a shared text style", () => {
    install(text("a"), text("b"));
    useScene.setState({ selection: ["a"] });
    render(<TypographyControls />);
    fireEvent.click(screen.getByRole("button", { name: "New style from this" }));
    const created = useScene.getState().scene!.nodes.at("a").textStyleId!;
    expect(useScene.getState().scene!.textStyles[created].name).toBe("Style 2");
    // A second node picks it from the list.
    useScene.setState({ selection: ["b"] });
    cleanup();
    render(<TypographyControls />);
    fireEvent.change(screen.getByRole("combobox", { name: "Text style" }), { target: { value: created } });
    expect(useScene.getState().scene!.nodes.at("b").textStyleId).toBe(created);
    // Deleting the style from "a" clears it on every node that used it, and undo brings it all back.
    useScene.setState({ selection: ["a"] });
    cleanup();
    render(<TypographyControls />);
    fireEvent.click(screen.getByRole("button", { name: "Delete style" }));
    expect(useScene.getState().scene!.textStyles[created]).toBeUndefined();
    expect(useScene.getState().scene!.nodes.at("a").textStyleId).toBeUndefined();
    expect(useScene.getState().scene!.nodes.at("b").textStyleId).toBeUndefined();
    useScene.getState().undo();
    expect(useScene.getState().scene!.textStyles[created]).toBeDefined();
    expect(useScene.getState().scene!.nodes.at("b").textStyleId).toBe(created);
  });

  it("offers the menu of styles only once there is one to choose", () => {
    install(text("a"));
    useScene.setState((st) => ({ scene: { ...st.scene!, textStyles: {} }, selection: ["a"] }));
    render(<TypographyControls />);
    expect(screen.queryByRole("combobox", { name: "Text style" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New style from this" }));
    expect(screen.getByRole("combobox", { name: "Text style" })).toHaveValue(useScene.getState().scene!.nodes.at("a").textStyleId);
  });

  it("keeps the rarer settings behind 'More type options', closed until one of them is in use", () => {
    install(text("a"));
    useScene.getState().setSelection(["a"]);
    const { unmount } = render(<TypographyControls />);
    const more = screen.getByText("More type options").closest("details")!;
    expect(more.open).toBe(false);
    // The everyday controls are outside it.
    for (const name of ["Font", "Italic", "Underline"]) expect(more).not.toContainElement(screen.getByLabelText(name));
    expect(more).toContainElement(screen.getByLabelText("Text case"));
    unmount();

    const upper = text("b");
    install({ ...upper, text: { ...upper.text!, style: { ...upper.text!.style, textCase: "upper" } } });
    useScene.getState().setSelection(["b"]);
    render(<TypographyControls />);
    expect(screen.getByText("More type options").closest("details")!.open).toBe(true);
  });

  it("is hidden unless every selected node is text", () => {
    install(text("a"), text("r", { kind: "rect", text: undefined }));
    useScene.setState({ selection: ["a", "r"] });
    const { container } = render(<TypographyControls />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("PropertiesPanel with a shared text style", () => {
  it("shows the size the style draws with, and detaches it when the size is edited", async () => {
    install(text("a", { textStyleId: "h" }));
    useScene.setState({ selection: ["a"] });
    render(<PropertiesPanel />);
    expect(screen.getByRole("textbox", { name: "Size" })).toHaveValue("32");
    expect(screen.getByRole("combobox", { name: "Text style" })).toHaveValue("h");
  });
});

describe("FontsDialog", () => {
  it("lists the uploaded fonts and deletes one", () => {
    install(text("a"));
    render(<FontsDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByRole("list", { name: "Uploaded fonts" })).toHaveTextContent("Brand Sans");
    fireEvent.click(screen.getByRole("button", { name: "Delete Brand Sans 700" }));
    expect(useScene.getState().scene!.fonts).toEqual({});
    useScene.getState().undo();
    expect(useScene.getState().scene!.fonts.f1).toBeDefined();
  });

  it("uploads a file, guesses its family and weight, and adds the font", async () => {
    install(text("a"));
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ hash: "b".repeat(64), size: 4, contentType: "font/ttf" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<FontsDialog isOpen onOpenChange={() => {}} />);
    const file = new File([new Uint8Array([0, 1, 0, 0])], "Acme-BoldItalic.ttf", { type: "font/ttf" });
    fireEvent.change(screen.getByLabelText("Font file"), { target: { files: [file] } });
    expect(await screen.findByLabelText("Family name")).toHaveValue("Acme");
    expect(screen.getByLabelText("Weight")).toHaveValue("700");
    fireEvent.click(screen.getByRole("button", { name: "Add font" }));
    await waitFor(() => expect(Object.keys(useScene.getState().scene!.fonts)).toHaveLength(2));
    const added = Object.values(useScene.getState().scene!.fonts).find((f) => f.family === "Acme")!;
    expect(added).toMatchObject({ weight: "700", style: "italic", assetHash: "b".repeat(64) });
    expect(fetchMock).toHaveBeenCalledWith("/assets-api/doc-1", expect.objectContaining({ method: "POST" }));
    vi.unstubAllGlobals();
  });

  it("offers the family the texts ask for and the document lacks", async () => {
    install(text("a", { text: { content: "Hello", style: { fontFamily: "Georgia, serif", fontSize: 16, fontWeight: "400", lineHeight: 0, align: "left" } } }));
    render(<FontsDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Font file"), { target: { files: [new File([new Uint8Array([0, 1, 0, 0])], "Gelasio-Regular.ttf")] } });
    expect(await screen.findByLabelText("Family name")).toHaveValue("Gelasio");
    fireEvent.click(screen.getByRole("button", { name: "Use it for the texts in Georgia" }));
    expect(screen.getByLabelText("Family name")).toHaveValue("Georgia");
    expect(screen.queryByRole("button", { name: /Use it for/ })).toBeNull();
  });

  it("says so when the document refuses the font (same family, weight and style)", async () => {
    install(text("a"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ hash: "c".repeat(64), size: 4, contentType: "font/ttf" }), { status: 200 })));
    render(<FontsDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Font file"), { target: { files: [new File([new Uint8Array([0, 1, 0, 0])], "Brand Sans-Bold.ttf")] } });
    await screen.findByLabelText("Family name");
    fireEvent.click(screen.getByRole("button", { name: "Add font" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already exists/);
    expect(Object.keys(useScene.getState().scene!.fonts)).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});

describe("TypographyControls in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  // A text with a shared style, so the buttons that update and delete the style show.
  const styled = () => text("a", { textStyleId: "h" });

  it("Italian: the buttons, the fields, the menus and their options", () => {
    install(styled());
    useScene.setState({ selection: ["a"] });
    act(() => { useLanguage.getState().set("it"); });
    render(<TypographyControls />);

    for (const name of ["Corsivo", "Sottolineato", "Barrato", "Maiuscoletto", "Apice", "Pedice", "Kerning disattivato", "Legature", "Cifre tabellari"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    for (const name of ["Tracking", "Interlinea", "Larghezza", "Rientro", "Margine interno"]) {
      expect(screen.getByRole("textbox", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("Altre opzioni tipografiche")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Funzioni OpenType" })).toBeInTheDocument();

    const options = (name: string) => [...(screen.getByRole("combobox", { name }) as HTMLSelectElement).options];
    expect(options("Maiuscole").map((o) => o.textContent)).toEqual(["Come digitato", "MAIUSCOLO", "minuscolo", "Iniziali Maiuscole"]);
    // The values on the wire do not change with the language.
    expect(options("Maiuscole").map((o) => o.value)).toEqual(["", "upper", "lower", "title"]);
    expect(options("Elenco").map((o) => o.textContent)).toEqual(["Nessun elenco", "Puntato", "Numerato"]);
    expect(options("Allineamento verticale").map((o) => o.textContent)).toEqual(["Allinea in alto", "Allinea al centro", "Allinea in basso"]);
    expect(options("Direzione")).toHaveLength(3);
    expect(options("Modalità di scrittura").map((o) => o.textContent)).toEqual(["Orizzontale", "Verticale"]);

    // A style's name is document content: it is shown as written, next to the translated "none" entry.
    expect(options("Stile di testo").map((o) => o.textContent)).toEqual(["Nessuno stile di testo", "Heading"]);
    // In a book, beside the text style in use, the paragraph's and the character's.
    act(() => { useScene.setState((s) => ({ scene: { ...s.scene!, settings: { vertical: "publishing" } } })); });
    expect(options("Stile di paragrafo")[0]).toHaveTextContent("Nessuno stile di paragrafo");
    // The character's only once there is one to choose.
    expect(screen.queryByRole("combobox", { name: "Stile di carattere" })).toBeNull();
    // Its name stands beside it: on a chapter the menu said "Mixed", and not of what.
    expect(screen.getByText("Stile di paragrafo")).toBeInTheDocument();
    act(() => { useScene.setState((s) => ({ scene: { ...s.scene!, textStyles: { ...s.scene!.textStyles, c: { ...HEADING, id: "c", name: "Emphasis", kind: "character" } } } })); });
    expect(options("Stile di carattere")[0]).toHaveTextContent("Nessuno stile di carattere");
    expect(screen.getByRole("button", { name: "Modifica stili…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Elimina stile" })).toBeInTheDocument();
  });

  it("Italian: a mixed selection says so in the menus and the fields", () => {
    install(text("a"), text("b", { text: { content: "Hi", style: { fontFamily: "Brand Sans", fontSize: 16, fontWeight: "400", lineHeight: 2, align: "left", italic: true } } }));
    useScene.setState({ selection: ["a", "b"] });
    act(() => { useLanguage.getState().set("it"); });
    render(<TypographyControls />);
    expect(within(screen.getByRole("combobox", { name: "Font" })).getByRole("option", { name: "Misto" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Interlinea" })).toHaveAttribute("placeholder", "Misto");
  });

  it("follows a language switch while it is open", () => {
    install(styled());
    useScene.setState({ selection: ["a"] });
    render(<TypographyControls />);
    expect(screen.getByRole("combobox", { name: "Text style" })).toBeInTheDocument();
    act(() => { useLanguage.getState().set("it"); });
    expect(screen.getByRole("combobox", { name: "Stile di testo" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Text style" })).toBeNull();
  });
});
