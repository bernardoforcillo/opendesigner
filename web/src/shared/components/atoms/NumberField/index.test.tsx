import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NumberField } from "@/shared/components/atoms/NumberField";

afterEach(cleanup);

describe("what is typed in a numeric field", () => {
  it.each([["12,5", 12.5], ["12.5", 12.5], ["100+20", 120], ["(10+5)*2", 30], ["-30+10", -20], ["30x+5", 35]])("%s is %d, with Enter and with Tab", async (typed, value) => {
    for (const leave of ["{Enter}", "{Tab}"]) {
      const onCommit = vi.fn();
      const { unmount } = render(<NumberField label="W" value={7} onCommit={onCommit} />);
      const field = screen.getByRole("textbox");
      await userEvent.clear(field);
      await userEvent.type(field, typed);
      await userEvent.keyboard(leave);
      expect(onCommit.mock.calls).toEqual([[value]]);
      unmount();
    }
  });

  it("a sum left half way, or let go with Escape, changes nothing", async () => {
    for (const typed of ["10+{Enter}", "10+5{Escape}"]) {
      const onCommit = vi.fn();
      const { unmount } = render(<NumberField label="W" value={7} onCommit={onCommit} />);
      const field = screen.getByRole("textbox");
      await userEvent.clear(field);
      await userEvent.type(field, typed);
      expect(onCommit).not.toHaveBeenCalled();
      expect(field).toHaveValue("7");
      unmount();
    }
  });

  it("going through a field leaves the decimals it does not show", async () => {
    const onCommit = vi.fn();
    render(<NumberField label="H" value={138.6912} onCommit={onCommit} />);
    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
