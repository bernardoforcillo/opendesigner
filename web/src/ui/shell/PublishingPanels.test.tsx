import { useFontsDialog } from "@/store/dialogs";
import { useAccess } from "@/rpc/access";
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { usePanels } from "@/ui/shell/panels";
import { ControlBar, ControlPanel } from "@/ui/shell/ControlPanel";
import { StatusBar } from "@/ui/shell/StatusBar";
import { StylesPanel } from "@/ui/shell/StylesPanel";
import { useDocNameEditing } from "@/features/editor/components/atoms/DocName";
import { PreflightPanel } from "@/ui/shell/PreflightPanel";
import { useScene } from "@/store/store";
import { useDock } from "@/store/dock";
import { useLanguage } from "@/i18n";
import { NodeMap } from "@/store/nodeMap";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const style = { fontFamily: "Georgia", fontSize: 12, fontWeight: "400", lineHeight: 1.4, align: "left" as const };
const text = (id: string, page = "page1"): NodeLite => ({
  id, parentId: page, orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 100, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content: "One\nTwo", style },
});
const doc = (): SceneState => ({
  ...emptyScene("d", "Doc"),
  settings: { vertical: "publishing" },
  pages: [{ id: "page1", name: "One", width: 400, height: 600 }, { id: "page2", name: "Two" }],
  textStyles: {
    h: { id: "h", name: "Heading", style: { ...style, fontSize: 30 } },
    b: { id: "b", name: "Body", style },
    e: { id: "e", name: "Emphasis", kind: "character", style: { ...style, italic: true } },
  },
  nodes: NodeMap.from({ t: text("t") }),
});

function install(scene: SceneState, selection: string[] = []) {
  useScene.getState().setScene(scene);
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ currentPageId: "page1", selection, gesture: null, undoStack: [], redoStack: [] });
}
afterEach(cleanup);
beforeEach(() => install(doc()));

import { useStylesDialog } from "@/store/dialogs";
import { paragraphStyleIds } from "@/ui/typographyOps";

describe("StylesPanel", () => {
  it("lists paragraph and character styles apart; without a text to give it to, a style opens to be changed", () => {
    render(<StylesPanel />);
    expect(screen.getByText("Select a text frame to apply a style, or click a style to change it.")).toBeInTheDocument();
    for (const none of screen.getAllByRole("button", { name: "None" })) expect(none).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Heading/ }));
    expect(useStylesDialog.getState()).toMatchObject({ open: true, styleId: "h" });
    fireEvent.click(screen.getByRole("button", { name: /Emphasis/ }));
    expect(useStylesDialog.getState().styleId).toBe("e");
    expect(useScene.getState().undoStack).toHaveLength(0);
    useStylesDialog.getState().setOpen(false);
  });

  it("the styles of a text come with the one most of its words are in first", () => {
    const t = text("t");
    const scene = doc();
    const long = { ...t, text: { ...t.text!, content: "A first line\nA paragraph that goes on for longer", paragraphStyles: ["h", "b"] } };
    expect(paragraphStyleIds({ ...scene, nodes: scene.nodes.set("t", long) }, ["t"])).toEqual(["b", "h"]);
  });

  it("someone who cannot edit reads the list: no applying, no editing", () => {
    install(doc(), ["t"]);
    useAccess.setState({ role: "view" });
    try {
      render(<StylesPanel />);
      expect(screen.getByText("The styles this document uses.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit styles…" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Heading/ })).toBeDisabled();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("applies a paragraph style to the selected frame and marks it", () => {
    install(doc(), ["t"]);
    render(<StylesPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Heading/ }));
    expect(useScene.getState().scene!.nodes.at("t")!.text!.paragraphStyles).toEqual(["h", "h"]);
    expect(screen.getByRole("button", { name: /Heading/ })).toHaveAttribute("aria-pressed", "true");
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("applies a character style to the whole text, and None clears it", () => {
    install(doc(), ["t"]);
    render(<StylesPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Emphasis/ }));
    expect(useScene.getState().scene!.nodes.at("t")!.text!.runs).toEqual([{ start: 0, end: 7, styleId: "e" }]);
    const none = screen.getAllByRole("button", { name: "None" })[1]; // the second list is the character styles
    fireEvent.click(none);
    expect(useScene.getState().scene!.nodes.at("t")!.text!.runs ?? []).toEqual([]);
  });
});

describe("ControlBar", () => {
  it("is there while the Properties, which hold the same fields, are not", () => {
    useDock.getState().setTab("properties");
    render(<ControlBar />);
    expect(screen.queryByRole("group", { name: "Control" })).toBeNull();
    act(() => useDock.getState().setTab("pages"));
    expect(screen.getByRole("group", { name: "Control" })).toBeInTheDocument();
    act(() => useDock.getState().setTab("properties"));
    expect(screen.queryByRole("group", { name: "Control" })).toBeNull();
    act(() => usePanels.getState().toggle("right"));
    expect(screen.getByRole("group", { name: "Control" })).toBeInTheDocument();
    act(() => usePanels.getState().toggle("right"));
  });
});

describe("ControlPanel text controls", () => {
  it("does not show type controls without a text selection", () => {
    render(<ControlPanel />);
    expect(screen.queryByRole("combobox", { name: "Paragraph style" })).toBeNull();
  });

  it("shows no field while nothing is selected, and the geometry once something is", () => {
    install(doc(), []);
    render(<ControlPanel />);
    expect(screen.getByRole("group", { name: "Control" })).toHaveTextContent("Nothing selected");
    expect(screen.queryByRole("textbox")).toBeNull();
    act(() => useScene.setState({ selection: ["t"] }));
    expect(screen.getByRole("textbox", { name: "X" })).toBeEnabled();
  });

  it("contains its own hidden labels: one positioned against the page instead made a phone lay the whole editor out 548 px wide", () => {
    install(doc(), ["t"]);
    render(<ControlPanel />);
    // The bar scrolls sideways; a visually hidden label inside it is absolutely positioned, and without a
    // positioned ancestor it is placed past the window's edge and widens the document.
    expect(screen.getByRole("group", { name: "Control" }).className).toMatch(/(^| )relative( |$)/);
  });

  it("picks a paragraph style, and the size follows the style", () => {
    install(doc(), ["t"]);
    render(<ControlPanel />);
    expect(screen.getByRole("textbox", { name: "Size" })).toHaveValue("12");
    fireEvent.change(screen.getByRole("combobox", { name: "Paragraph style" }), { target: { value: "h" } });
    expect(useScene.getState().scene!.nodes.at("t")!.text!.paragraphStyles).toEqual(["h", "h"]);
    expect(screen.getByRole("textbox", { name: "Size" })).toHaveValue("30");
    expect(screen.getByRole("textbox", { name: "Size" })).toBeDisabled();
  });

  it("sets the size and the alignment of the frame as one undo step each", () => {
    install(doc(), ["t"]);
    render(<ControlPanel />);
    const size = screen.getByRole("textbox", { name: "Size" });
    fireEvent.change(size, { target: { value: "18" } });
    fireEvent.blur(size);
    expect(useScene.getState().scene!.nodes.at("t")!.text!.style.fontSize).toBe(18);
    fireEvent.change(screen.getByRole("combobox", { name: "Alignment" }), { target: { value: "justify" } });
    expect(useScene.getState().scene!.nodes.at("t")!.text!.style.align).toBe("justify");
    expect(useScene.getState().undoStack).toHaveLength(2);
  });
});

describe("PreflightPanel", () => {
  it("opens the fonts from the warning about a font that is not in the document", () => {
    useFontsDialog.getState().setOpen(false);
    render(<PreflightPanel />);
    expect(screen.getByText(/Font "Georgia" is not uploaded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Upload a font…" }));
    expect(useFontsDialog.getState().open).toBe(true);
    useFontsDialog.getState().setOpen(false);
  });

  it("lists what is wrong, grouped, and goes to the page when one is chosen", () => {
    render(<PreflightPanel />);
    expect(screen.getByRole("region", { name: "Warnings" })).toHaveTextContent(/Page "Two" has no size/);
    expect(screen.getByRole("region", { name: "Warnings" })).toHaveTextContent(/Font "Georgia" is not uploaded/);
    fireEvent.click(screen.getByRole("button", { name: /Page "Two" has no size/ }));
    expect(useScene.getState().currentPageId).toBe("page2");
  });

  it("selects the object of an issue", () => {
    render(<PreflightPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Font "Georgia"/ }));
    expect(useScene.getState().selection).toEqual(["t"]);
  });

  it("a problem of the whole document leads to where it is put right", () => {
    install({ ...doc(), name: "Untitled book", settings: { vertical: "publishing" } });
    render(<PreflightPanel />);
    fireEvent.click(screen.getByRole("button", { name: /no title of its own/ }));
    expect(useDocNameEditing.getState().editing).toBe(true);
    useDocNameEditing.getState().setEditing(false);
    fireEvent.click(screen.getByRole("button", { name: "Rename document" }));
    expect(useDocNameEditing.getState().editing).toBe(true);
    useDocNameEditing.getState().setEditing(false);
  });

  it("writes the contents again from the warning that they are out of date", () => {
    const base = doc();
    const contents = { ...text("toc", "page1"), name: "Contents", meta: { "contents.kind": "toc" }, text: { content: "Old\t9", style, paragraphStyles: ["contents-1"] } };
    install({ ...base, textStyles: { ...base.textStyles, h: { ...base.textStyles.h!, outlineLevel: 1 } }, nodes: NodeMap.empty.set("toc", contents).set("c", { ...text("c", "page2"), text: { content: "New chapter", style, paragraphStyles: ["h"] } }) });
    render(<PreflightPanel />);
    expect(screen.getByText(/"Contents" no longer matches the book/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Update it now" }));
    expect(useScene.getState().scene!.nodes.at("toc")!.text!.content).toBe("New chapter\t2");
  });

  it("says so when there is nothing to fix", () => {
    install({ ...doc(), pages: [{ id: "page1", name: "One", width: 400, height: 600 }], nodes: NodeMap.empty });
    render(<PreflightPanel />);
    expect(screen.getByText("No errors")).toBeInTheDocument();
  });
});

describe("StatusBar preflight", () => {
  it("opens the Preflight tab of the dock", () => {
    useDock.getState().setTab("properties");
    render(<StatusBar />);
    fireEvent.click(screen.getByRole("button", { name: /^Preflight: ./ }));
    expect(useDock.getState().tab).toBe("preflight");
  });
});

describe("Styles panel and control strip in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("Italian: the Styles panel, its empty states and its count", () => {
    act(() => { useLanguage.getState().set("it"); });
    const empty = { ...doc(), textStyles: {} };
    install(empty);
    const first = render(<StylesPanel />);
    const panel = screen.getByRole("region", { name: "Stili" });
    expect(panel).toHaveTextContent("Seleziona un riquadro di testo per applicare uno stile, o fai clic su uno stile per cambiarlo.");
    expect(screen.getByRole("button", { name: "Modifica stili…" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Stili di paragrafo" })).getByText("Ancora nessuno stile di paragrafo.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Stili di carattere" })).getByText("Ancora nessuno stile di carattere.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Nessuno" })).toHaveLength(2);
    first.unmount();

    install(doc(), ["t"]);
    render(<StylesPanel />);
    expect(screen.getByText("1 riquadro di testo selezionato")).toBeInTheDocument();
    // A style's name is the document's: it is never translated.
    expect(screen.getByRole("button", { name: /Heading/ })).toHaveTextContent("30 pt");
  });

  it("Italian: the control strip names the selection and its type controls", () => {
    act(() => { useLanguage.getState().set("it"); });
    const first = render(<ControlPanel />);
    expect(screen.getByRole("group", { name: "Controllo" })).toHaveTextContent("Nessuna selezione");
    first.unmount();

    install(doc(), ["t"]);
    render(<ControlPanel />);
    expect(screen.getByRole("group", { name: "Controllo" })).toHaveTextContent("Testo");
    expect(within(screen.getByRole("combobox", { name: "Stile di paragrafo" })).getByRole("option", { name: "Nessuno stile di paragrafo" })).toBeInTheDocument();
    expect(within(screen.getByRole("combobox", { name: "Stile di carattere" })).getByRole("option", { name: "Emphasis" })).toBeInTheDocument();
    const align = screen.getByRole("combobox", { name: "Allineamento" }) as HTMLSelectElement;
    expect([...align.options].map((o) => o.value)).toEqual(["left", "center", "right", "justify"]);
    expect([...align.options].map((o) => o.textContent)).not.toContain("Left");
    expect(screen.getByRole("textbox", { name: "Dimensione" })).toHaveValue("12");
  });
});
