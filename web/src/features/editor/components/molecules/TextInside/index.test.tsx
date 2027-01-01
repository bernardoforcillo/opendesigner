import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TextInside } from "@features/editor/components/molecules/TextInside";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const node = (id: string, parentId: string, kind: NodeLite["kind"], content?: string): NodeLite => ({
  id, parentId, orderKey: id, name: id, kind, visible: true, opacity: 1, rotation: 0, x: 0, y: 0, width: 100, height: 40,
  fills: [], strokes: [], cornerRadius: 0, clipsContent: false,
  ...(content === undefined ? {} : { text: { content, style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" as const } } }),
});

beforeEach(() => {
  const s = emptyScene("d", "Doc");
  for (const n of [
    node("button", "page1", "frame"), node("label", "button", "text", "Pay now"),
    node("card", "page1", "frame"), node("a", "card", "text", "One"), node("b", "card", "text", "Two"),
  ]) s.nodes = s.nodes.set(n.id, n);
  useScene.getState().setScene(s);
  useScene.getState().setSync({ submit(op) { useScene.getState().applyPending(op); useScene.getState().apply(op); } });
  useScene.setState({ undoStack: [], redoStack: [], gesture: null });
});
afterEach(cleanup);
const select = (...ids: string[]) => act(() => useScene.getState().setSelection(ids));
const words = () => useScene.getState().scene!.nodes.get("label")!.text!.content;

describe("TextInside", () => {
  it("changes the words of a button from the button, one undo step", () => {
    select("button");
    render(<TextInside />);
    const field = screen.getByRole("textbox", { name: "Text" });
    expect(field).toHaveValue("Pay now");
    fireEvent.change(field, { target: { value: "Buy" } });
    fireEvent.blur(field);
    expect(words()).toBe("Buy");
    act(() => useScene.getState().undo());
    expect(words()).toBe("Pay now");
    expect(screen.getByRole("textbox", { name: "Text" })).toHaveValue("Pay now");
  });

  it("is not there for a card of several texts, for the text itself, or for two buttons", () => {
    const { container } = render(<TextInside />);
    for (const ids of [["card"], ["label"], ["button", "card"], []]) {
      select(...ids);
      expect(container).toBeEmptyDOMElement();
    }
  });
});
