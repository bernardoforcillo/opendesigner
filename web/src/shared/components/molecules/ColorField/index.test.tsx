import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ColorField, readColor, rgbToHex } from "@/shared/components/molecules/ColorField";

afterEach(cleanup);

describe("readColor", () => {
  it("reads a colour the way people write one", () => {
    const cases: [string, string | null][] = [
      ["#ff0000", "#FF0000"], ["0f0", "#00FF00"], ["F", "#FFFFFF"], ["12", "#121212"], [" #abcdef ", "#ABCDEF"],
      ["00ff0080", "#00FF00"], ["rgb(1, 2, 3)", "#010203"], ["hsl(0 100% 50%)", "#FF0000"], ["Red", "#FF0000"],
      ["", null], ["12345", null], ["ciao", null], ["transparent", null], ["rgb(1, 2)", null],
    ];
    for (const [typed, hex] of cases) expect([typed, readColor(typed)]).toEqual([typed, hex]);
  });
});

describe("ColorField", () => {
  const field = (onCommit: (c: { r: number; g: number; b: number }) => void) =>
    render(<ColorField label="Fill" value={{ r: 0, g: 0, b: 0 }} onCommit={onCommit} />);

  it.each([["rgb(1, 2, 3)", "#010203"], ["red", "#FF0000"]])("takes %s typed, and once", async (typed, hex) => {
    const onCommit = vi.fn();
    field(onCommit);
    const box = screen.getByRole("textbox");
    await userEvent.clear(box);
    await userEvent.type(box, `${typed}{Enter}`);
    expect(onCommit.mock.calls.map(([c]) => rgbToHex(c))).toEqual([hex]);
  });

  it("puts the colour back when what is typed is not one", async () => {
    const onCommit = vi.fn();
    field(onCommit);
    const box = screen.getByRole("textbox");
    await userEvent.clear(box);
    await userEvent.type(box, "ciao");
    await userEvent.tab();
    expect(onCommit).not.toHaveBeenCalled();
    expect(box).toHaveValue("#000000");
  });
});
