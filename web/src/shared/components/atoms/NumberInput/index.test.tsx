import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NumberInput } from "@/shared/components/atoms/NumberInput";

afterEach(cleanup);

function Box({ start, told, ...rest }: { start: number; told: (v: number) => void; max?: number; onLeave?: boolean }) {
  const [v, setV] = useState(start);
  return <NumberInput label="Width" value={v} min={1} {...rest} onChange={(n) => { told(n); setV(n); }} />;
}

describe("NumberInput", () => {
  it("can be emptied and typed over", async () => {
    const told = vi.fn();
    render(<Box start={393} told={told} />);
    const box = screen.getByLabelText("Width");
    await userEvent.clear(box);
    expect(box).toHaveValue("");
    expect(told).not.toHaveBeenCalled();
    await userEvent.type(box, "800");
    expect(told).toHaveBeenLastCalledWith(800);
    await userEvent.clear(box);
    await userEvent.tab();
    expect(box).toHaveValue("800");
  });

  it("stays within its limits, and takes a comma", async () => {
    const told = vi.fn();
    render(<Box start={4} max={30} told={told} />);
    const box = screen.getByLabelText("Width");
    for (const [typed, value] of [["99", "30"], ["0", "1"], ["2,5", "2.5"]]) {
      await userEvent.clear(box);
      await userEvent.type(box, typed);
      await userEvent.tab();
      expect(box).toHaveValue(value);
    }
  });

  it("writes once on the way out when it writes in the document, and not at all after Escape", async () => {
    const told = vi.fn();
    render(<Box start={12} told={told} onLeave />);
    const box = screen.getByLabelText("Width");
    await userEvent.clear(box);
    await userEvent.type(box, "24{Enter}");
    await waitFor(() => expect(box).not.toHaveFocus());
    expect(told.mock.calls).toEqual([[24]]);
    await userEvent.type(box, "0{Escape}");
    await waitFor(() => expect(box).not.toHaveFocus());
    expect(told).toHaveBeenCalledTimes(1);
    expect(box).toHaveValue("24");
  });
});
