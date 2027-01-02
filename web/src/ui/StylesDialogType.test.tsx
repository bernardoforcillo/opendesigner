import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useStylesDialog } from "@/store/dialogs";
import { StylesDialog } from "@/ui/StylesDialog";
import { useScene } from "@/store/store";
import { emptyScene, type TextStyleDefLite } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}
const STYLE = { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const };
const PARA: TextStyleDefLite = { id: "p", name: "Body", style: { ...STYLE, underline: true } };
const CHAR: TextStyleDefLite = { id: "c", name: "Emphasis", kind: "character", style: { ...STYLE, fontSize: 0 } };

beforeEach(() => {
  const scene = emptyScene("doc-1", "Untitled");
  scene.textStyles = { p: PARA, c: CHAR };
  useScene.getState().setScene(scene);
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ selection: [], gesture: null, editingNodeId: null, undoStack: [], redoStack: [] });
});
afterEach(cleanup);

const styles = () => useScene.getState().scene!.textStyles;
const open = () => render(<StylesDialog isOpen onOpenChange={() => {}} />);

describe("StylesDialog — type settings", () => {
  it("says what a style is for while there is none, then None under the kind that has none", () => {
    useScene.getState().setScene(emptyScene("doc-1", "Untitled"));
    open();
    expect(screen.getByText("No styles yet")).toBeInTheDocument();
    expect(screen.queryByText("None")).toBeNull();
    expect(screen.queryByText("Select a style to edit it, or create one.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New paragraph style" }));
    expect(screen.getAllByText("None")).toHaveLength(1);
  });

  it("makes a style a heading by name, and says when its base does", () => {
    const sc = emptyScene("doc-1", "Untitled"), style = { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const };
    useScene.getState().setScene({ ...sc, textStyles: { a: { id: "a", name: "A title", style }, b: { id: "b", name: "B", basedOn: "a", style } } });
    open();
    const level = () => screen.getByLabelText("Heading level (contents, running heads)") as HTMLSelectElement;
    expect(level().selectedOptions[0].textContent).toBe("Not a heading");
    fireEvent.change(level(), { target: { value: "1" } });
    expect(styles().a.outlineLevel).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    expect(level().selectedOptions[0].textContent).toBe("Level 1, from the style it is based on");
    fireEvent.change(level(), { target: { value: "2" } });
    fireEvent.change(level(), { target: { value: "0" } });
    expect(styles().b.outlineLevel).toBeUndefined();
  });

  // The button under a styled text rewrote the style with itself; it opens the style now.
  it("opens on the style of the text it was asked from", () => {
    useStylesDialog.getState().edit("p");
    open();
    expect(screen.getByRole("textbox", { name: "Style name" })).toHaveValue("Body");
    useStylesDialog.getState().setOpen(false);
    expect(useStylesDialog.getState().styleId).toBeNull();
  });

  it("folds away what few styles need, and opens a group for a style that uses it", () => {
    useScene.setState((st) => ({ scene: { ...st.scene!, textStyles: { ...st.scene!.textStyles, d: { ...PARA, id: "d", name: "Opening", dropCapLines: 3 } } } }));
    open();
    const group = (title: string) => screen.getByText(title).closest("details")!;
    fireEvent.click(screen.getByRole("button", { name: "Body" }));
    expect(group("Tabs and drop cap").open).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Opening" }));
    expect(group("Tabs and drop cap").open).toBe(true);
    expect(group("More type options").open).toBe(false);
  });

  it("a paragraph style carries case, script, scale, features, list and indent", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Body" }));
    fireEvent.change(screen.getByLabelText("Text case"), { target: { value: "title" } });
    fireEvent.change(screen.getByLabelText("Position"), { target: { value: "super" } });
    fireEvent.change(screen.getByLabelText("Text list"), { target: { value: "numbered" } });
    const scale = screen.getByLabelText("Width");
    fireEvent.change(scale, { target: { value: "120" } });
    fireEvent.blur(scale);
    const indent = screen.getByLabelText("Indent");
    fireEvent.change(indent, { target: { value: "8" } });
    fireEvent.blur(indent);
    const features = screen.getByLabelText("OpenType features");
    fireEvent.change(features, { target: { value: '"tnum"' } });
    fireEvent.blur(features);
    expect(styles().p.style).toMatchObject({ textCase: "title", textScript: "super", listKind: "numbered", horizontalScale: 1.2, indent: 8, fontFeatures: '"tnum"', underline: true });
    // No error banner: the document accepted every edit.
    expect(screen.queryByRole("alert")).toBeNull();
    // A malformed feature string is not written.
    fireEvent.change(features, { target: { value: "nope;" } });
    fireEvent.blur(features);
    expect(styles().p.style.fontFeatures).toBe('"tnum"');
  });

  it("a character style has case, script and scale but no list or indent", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Emphasis" }));
    expect(screen.queryByLabelText("List")).toBeNull();
    expect(screen.queryByLabelText("Indent")).toBeNull();
    fireEvent.change(screen.getByLabelText("Text case"), { target: { value: "upper" } });
    expect(styles().c.style.textCase).toBe("upper");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
