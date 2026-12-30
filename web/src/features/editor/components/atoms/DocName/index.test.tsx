import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { DocName } from "@/features/editor/components/atoms/DocName";

afterEach(cleanup);

describe("DocName", () => {
  it("opens with the whole name selected, also when the document arrived after the bar", () => {
    useScene.setState({ scene: null });
    render(<DocName />);
    act(() => { useScene.getState().setScene(emptyScene("d", "Untitled book")); });
    fireEvent.click(screen.getByRole("button", { name: "Rename document: Untitled book" }));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Document name" });
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe("Untitled book");
    // Given up, the next time starts from the name again.
    fireEvent.change(field, { target: { value: "Other" } });
    fireEvent.keyDown(field, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Rename document: Untitled book" }));
    expect(screen.getByRole("textbox", { name: "Document name" })).toHaveValue("Untitled book");
  });
});
