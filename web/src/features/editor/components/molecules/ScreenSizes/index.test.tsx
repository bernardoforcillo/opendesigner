import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ScreenSizes } from "@features/editor/components/molecules/ScreenSizes";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";

afterEach(cleanup);

describe("ScreenSizes", () => {
  it("puts a frame of the chosen size on the page, named after it, and gives the pointer back", async () => {
    useScene.getState().setSync(null);
    useScene.getState().setScene(emptyScene("d", "d"));
    const onDone = vi.fn();
    render(<ScreenSizes onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: /Square post/ }));
    await userEvent.click(screen.getByRole("button", { name: /Square post/ }));
    const made = [...useScene.getState().scene!.nodes.values()].sort((a, b) => a.x - b.x);
    expect(made.map((n) => [n.kind, n.name, n.width, n.height])).toEqual([["frame", "Square post 1", 1080, 1080], ["frame", "Square post 2", 1080, 1080]]);
    expect(made[1]!.x).toBeGreaterThan(1080);
    expect(onDone).toHaveBeenCalledTimes(2);
  });
});
