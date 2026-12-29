import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NumberField } from "@/shared/components/atoms/NumberField";
import { ColorField, type RgbLite } from "@/shared/components/molecules/ColorField";

afterEach(cleanup);

const committed = vi.fn();
function Width() {
  const [v, setV] = useState(100);
  return <NumberField label="W" value={v} onCommit={(n) => { committed(n); setV(n); }} />;
}
function Fill() {
  const [v, setV] = useState<RgbLite>({ r: 1, g: 0, b: 0 });
  return <ColorField label="Fill" value={v} onCommit={(c) => { committed(c); setV(c); }} />;
}

// A panel field that keeps the focus swallows the shortcuts typed after it (H, V, T, arrows).
describe.each([["a number", Width, "W", "250", "100"], ["a colour", Fill, "Fill", "#00FF00", "#FF0000"]] as const)("%s", (_, Field, name, typed, before) => {
  it("Enter confirms once and gives the keyboard back", async () => {
    committed.mockClear();
    render(<Field />);
    const input = screen.getByRole("textbox", { name });
    await userEvent.clear(input);
    await userEvent.type(input, `${typed}{Enter}`);
    await waitFor(() => expect(document.body).toHaveFocus());
    expect(input).toHaveValue(typed);
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it("Escape puts the value back, confirms nothing and gives the keyboard back", async () => {
    committed.mockClear();
    render(<Field />);
    const input = screen.getByRole("textbox", { name });
    await userEvent.clear(input);
    await userEvent.type(input, `${typed}{Escape}`);
    await waitFor(() => expect(document.body).toHaveFocus());
    expect(input).toHaveValue(before);
    expect(committed).not.toHaveBeenCalled();
  });

  it("inside a dialog the focus stays where it was", async () => {
    render(<div role="dialog" aria-label="D"><Field /></div>);
    const input = screen.getByRole("textbox", { name });
    await userEvent.type(input, "{Enter}");
    await new Promise((r) => setTimeout(r, 20));
    expect(input).toHaveFocus();
  });
});

it("a drag on the label leaves the keyboard to the canvas, a click on it opens the field", () => {
  render(<Width />);
  const label = screen.getByText("W");
  const press = (to: number) => {
    fireEvent.pointerDown(label, { pointerId: 1, button: 0, clientX: 0 });
    fireEvent.pointerMove(label, { pointerId: 1, clientX: to });
    fireEvent.pointerUp(label, { pointerId: 1, clientX: to });
    return fireEvent.click(label); // false when the browser is told not to focus the field
  };
  expect(press(20)).toBe(false);
  expect(press(0)).toBe(true);
});
