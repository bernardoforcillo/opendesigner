import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { useLanguage } from "@/i18n";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { PageSetupDialog } from "@/ui/PageSetupDialog";
import { useScene } from "@/store/store";
import { useSheetPreview, withSheetPreview } from "@/store/sheetPreview";
import { emptyScene } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

beforeEach(() => {
  const scene = { ...emptyScene("doc-1", "Book"), pages: [{ id: "page1", name: "Page 1", marginLeft: 10 }, { id: "p2", name: "Page 2" }, { id: "m1", name: "A-Master", isMaster: true }] };
  useScene.getState().setScene(scene);
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ currentPageId: "page1", gesture: null, undoStack: [], redoStack: [] });
});
afterEach(cleanup);
const pages = () => useScene.getState().scene!.pages;

describe("PageSetupDialog", () => {
  it("names the left margin 'Links' in German, not 'Verknüpfungen' (a label translated twice)", () => {
    act(() => { useLanguage.getState().set("de"); });
    try {
      render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
      expect(screen.getByRole("textbox", { name: "Links" })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: "Verknüpfungen" })).toBeNull();
      // The two descriptive size names are translated; proper names (A4, US Letter) are not.
      expect(screen.getByRole("option", { name: /^Buch 6 × 9 Zoll/ })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: /^US Letter/ })).toBeInTheDocument();
    } finally {
      act(() => { useLanguage.getState().set("system"); });
    }
  });

  it("picks a preset size for the page and applies it, one undo step", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    // What a sheet is, until the page is one.
    expect(screen.getByText(/^Give the page a size/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a5" } });
    expect(screen.queryByText(/^Give the page a size/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(pages()[0]).toMatchObject({ id: "page1", width: 420, height: 595, marginLeft: 10 });
    expect(pages()[1].width).toBeUndefined();
    useScene.getState().undo();
    expect(pages()[0].width).toBeUndefined();
  });

  it("swaps to landscape, and keeps the preset recognised", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a4" } });
    fireEvent.click(screen.getByRole("button", { name: "Portrait" }));
    expect((screen.getByLabelText("Page size") as HTMLSelectElement).value).toBe("a4");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(pages()[0]).toMatchObject({ width: 842, height: 595 });
  });

  it("applies to all pages, masters included", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "letter" } });
    fireEvent.click(screen.getByRole("radio", { name: /All 3 pages/ }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(pages().every((p) => p.width === 612 && p.height === 792)).toBe(true);
    // The shared parts of the pages are kept.
    expect(pages()[2]).toMatchObject({ id: "m1", isMaster: true });
    expect(pages()[0].marginLeft).toBe(10);
    // Only the size was changed: page 1's margin is not handed to the others.
    expect(pages()[1].marginLeft).toBeUndefined();
  });

  it("keeps the margins of the other pages when the size is changed from a cover without any", () => {
    const scene = useScene.getState().scene!;
    useScene.getState().setScene({ ...scene, pages: [{ id: "page1", name: "Cover", width: 432, height: 648 }, { id: "p2", name: "Chapter", width: 432, height: 648, marginLeft: 54, marginTop: 40 }] });
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a5" } });
    fireEvent.click(screen.getByRole("radio", { name: /All 2 pages/ }));
    expect(screen.getByText(/only the values you changed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(pages()[1]).toMatchObject({ width: 420, height: 595, marginLeft: 54, marginTop: 40 });
  });

  it("gives every page this page's setup when nothing was changed", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("radio", { name: /All 3 pages/ }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(pages().map((p) => p.marginLeft)).toEqual([10, 10, 10]);
  });

  it("names the pages where the new size leaves no room", () => {
    const scene = useScene.getState().scene!;
    useScene.getState().setScene({ ...scene, pages: [{ id: "page1", name: "Cover", width: 900, height: 900 }, { id: "p2", name: "Wide margins", width: 900, height: 900, marginLeft: 300, marginRight: 300 }] });
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a5" } });
    fireEvent.click(screen.getByRole("radio", { name: /All 2 pages/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Wide margins");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("says when objects no longer fit on the smaller sheet", () => {
    const scene = useScene.getState().scene!;
    const box = (id: string, y: number, height: number) => ({ id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y, width: 100, height, rotation: 0, fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false }) as never;
    useScene.getState().setScene({ ...scene, pages: [{ id: "page1", name: "One", width: 432, height: 648, bleed: 9 }],
      nodes: scene.nodes.set("number", box("number", 610, 12)).set("title", box("title", 40, 60)).set("background", box("background", -9, 666)) });
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a5" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(useScene.getState().notice).toMatch(/^1 object .*\(One\)/); // the page number, not the background into the bleed
    act(() => { useScene.getState().setSelection(["title"]); });
    expect(useScene.getState().notice).not.toBeNull();
    act(() => { useScene.getState().undo(); });
    expect(useScene.getState().notice).toBeNull(); // no longer true
  });

  it("opens the groups that are in use, however the dialog was opened", () => {
    const st = useScene.getState();
    st.setScene({ ...st.scene!, settings: { baselineIncrement: 16 } });
    useScene.setState({ currentPageId: "page1" });
    const { rerender } = render(<PageSetupDialog isOpen={false} onOpenChange={() => {}} />);
    rerender(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    const group = (title: RegExp) => screen.getByText(title).closest("details")!;
    expect(group(/^Baseline grid/).open).toBe(true);
    expect(group(/^Numbering/).open).toBe(false);
    expect(group(/^Guides/).open).toBe(false);
  });

  it("sets the baseline grid of the document", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    const every = screen.getByRole("textbox", { name: "Every" });
    fireEvent.change(every, { target: { value: "14" } });
    fireEvent.blur(every);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(useScene.getState().scene!.settings).toEqual({ baselineIncrement: 14 });
  });

  it("will not apply a setup that does not fit", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a6" } });
    const right = screen.getByRole("textbox", { name: "Right" });
    fireEvent.change(right, { target: { value: "400" } });
    fireEvent.blur(right);
    expect(screen.getByRole("alert")).toHaveTextContent(/do not fit/);
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("renders nothing while closed", () => {
    const { container } = render(<PageSetupDialog isOpen={false} onOpenChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows on the page what is being tried, and leaves the document alone until it is applied", () => {
    const tried = (id = "page1") => useSheetPreview.getState().shown?.pages.find((p) => p.id === id);
    const before = useScene.getState().scene!;
    const { unmount } = render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Page size"), { target: { value: "a5" } });
    expect(tried()).toMatchObject({ width: 420, height: 595, marginLeft: 10 });
    expect(tried("p2")!.width).toBeUndefined();
    fireEvent.click(screen.getByRole("radio", { name: /All 3 pages/ }));
    expect(tried("p2")).toMatchObject({ width: 420, height: 595 });
    expect(useScene.getState().scene).toBe(before);
    expect(withSheetPreview(before, "page1").pages[0].width).toBe(420);
    expect(withSheetPreview(before, "a page added since")).toBe(before);
    // Margins with no room between them: the document's own sheet is drawn, and the message says why.
    const top = screen.getByRole("textbox", { name: "Top" });
    fireEvent.change(top, { target: { value: "900" } });
    fireEvent.blur(top);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(useSheetPreview.getState().shown).toBeNull();
    fireEvent.change(top, { target: { value: "20" } });
    fireEvent.blur(top);
    expect(tried()).toMatchObject({ marginTop: 20 });
    unmount();
    expect(useSheetPreview.getState().shown).toBeNull();
    expect(useScene.getState().scene).toBe(before);
  });

  it("starts again from the page that comes on screen", () => {
    render(<PageSetupDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Left" })).toHaveValue("10");
    act(() => useScene.setState({ currentPageId: "p2" }));
    expect(screen.getByRole("heading", { name: /Page 2/ })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Left" })).toHaveValue("0");
  });
});
