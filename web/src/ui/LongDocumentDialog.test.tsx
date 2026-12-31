import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { LongDocumentDialog } from "@/ui/LongDocumentDialog";
import { useScene } from "@/store/store";
import { useLanguage } from "@/i18n";
import { emptyScene } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";

beforeEach(() => {
  cleanup();
  act(() => {
    useScene.getState().setScene(emptyScene("d", "Doc"));
    useScene.getState().setSync({ submit(op: Op) { useScene.getState().applyPending(op); useScene.getState().apply(op); } });
  });
});

describe("LongDocumentDialog", () => {
  it("renders nothing while closed", () => {
    expect(render(<LongDocumentDialog isOpen={false} onOpenChange={() => {}} />).container.innerHTML).toBe("");
  });

  it("adds, toggles and deletes a condition in the document settings", () => {
    render(<LongDocumentDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("New condition"), { target: { value: "Print" } });
    fireEvent.click(screen.getByText("Add condition"));
    expect(useScene.getState().scene!.settings!.conditions).toEqual([{ name: "Print", visible: true }]);
    fireEvent.click(screen.getByLabelText("Show Print"));
    expect(useScene.getState().scene!.settings!.conditions![0]!.visible).toBe(false);
    fireEvent.click(screen.getByLabelText("Delete condition Print"));
    expect(useScene.getState().scene!.settings?.conditions).toBeUndefined();
  });

  it("says why a condition is not added", () => {
    render(<LongDocumentDialog isOpen onOpenChange={() => {}} />);
    const add = (value: string) => {
      fireEvent.change(screen.getByLabelText("New condition"), { target: { value } });
      fireEvent.keyDown(screen.getByLabelText("New condition"), { key: "Enter" });
    };
    add("Edición");
    expect(screen.getByRole("alert").textContent).toMatch(/without accents/);
    add("Web");
    expect(screen.queryByRole("alert")).toBeNull();
    add("Web");
    expect(screen.getByRole("alert").textContent).toMatch(/already/);
    expect(useScene.getState().scene!.settings!.conditions).toHaveLength(1);
  });

  it("creates a table style", () => {
    render(<LongDocumentDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByText("New table style"));
    expect(useScene.getState().scene!.settings!.tableStyles).toHaveLength(1);
    expect(screen.getByText("Select a table to apply it")).toBeTruthy();
  });

  it("says so when there are no editorial notes and no slips", () => {
    render(<LongDocumentDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByLabelText("Editorial notes").textContent).toContain("None.");
    fireEvent.click(screen.getByText("Check the text"));
    expect(screen.getByLabelText("Text checks").textContent).not.toContain("the the");
  });
  it("corrects what has one answer and leaves the rest in the list", () => {
    const scene = emptyScene("d", "Doc");
    scene.nodes = scene.nodes.set("t", {
      id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
      fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
      text: { content: 'the the "end"...', style: { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" } },
    });
    act(() => useScene.getState().setScene(scene));
    render(<LongDocumentDialog isOpen onOpenChange={() => {}} />);
    expect(screen.queryByText("Correct automatically")).toBeNull();
    fireEvent.click(screen.getByText("Check the text"));
    fireEvent.click(screen.getByText("Correct automatically"));
    expect(useScene.getState().scene!.nodes.get("t")!.text!.content).toBe("the the “end”…");
    expect(screen.getByText(/3 corrections made/).textContent).toContain("for you to judge");
    expect(screen.getByLabelText("Slips").querySelectorAll("li")).toHaveLength(1);
    expect(screen.queryByText("Correct automatically")).toBeNull();
  });
  it("names a slip in the person's language", () => {
    const scene = emptyScene("d", "Doc");
    scene.nodes = scene.nodes.set("t", {
      id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
      fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
      text: { content: "the the end", style: { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" } },
    });
    act(() => { useScene.getState().setScene(scene); useLanguage.getState().set("it"); });
    try {
      render(<LongDocumentDialog isOpen onOpenChange={() => {}} />);
      fireEvent.click(screen.getByText("Controlla il testo"));
      const list = screen.getByLabelText("Controlli del testo").textContent ?? "";
      expect(list).toContain("Parola ripetuta.");
      expect(list).toContain("the the end"); // where it is
      expect(list).not.toContain("Repeated word.");
    } finally {
      act(() => { useLanguage.getState().set("system"); });
    }
  });
});
