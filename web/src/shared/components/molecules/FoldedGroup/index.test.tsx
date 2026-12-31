import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FoldedGroup } from "@/shared/components/molecules/FoldedGroup";

afterEach(cleanup);

it("opens for what is in use, and stays open when the last value is taken away", () => {
  const { rerender } = render(<FoldedGroup title="Series" inUse><input /></FoldedGroup>);
  const group = screen.getByText("Series").closest("details")!;
  expect(group.open).toBe(true);
  rerender(<FoldedGroup title="Series" inUse={false}><input /></FoldedGroup>);
  expect(group.open).toBe(true);
  cleanup();
  render(<FoldedGroup title="Series" inUse={false}><input /></FoldedGroup>);
  expect(screen.getByText("Series").closest("details")!.open).toBe(false);
});
