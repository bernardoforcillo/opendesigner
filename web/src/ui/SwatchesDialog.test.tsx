import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { emptyScene, type SceneState } from "@/store/types";
import { createSwatchOps } from "@/tools/swatches";
import { SwatchesDialog } from "@/ui/SwatchesDialog";

const add = (s: SceneState, spec: Parameters<typeof createSwatchOps>[1]) => {
  const made = createSwatchOps(s, spec)!;
  return { scene: made.ops.reduce((x: SceneState, op: Op) => applyOp(x, op), s), id: made.id };
};
const open = (scene: SceneState) => {
  act(() => { useScene.getState().setScene(scene); });
  render(<SwatchesDialog isOpen onOpenChange={() => {}} />);
};

beforeEach(cleanup);

it("says what a swatch is for while there is none, and makes the first one", () => {
  open(emptyScene("d", "Doc"));
  expect(screen.getByText("No swatches yet")).toBeTruthy();
  expect(screen.queryByText(/Select a swatch to edit it/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "New swatch" }));
  expect(screen.queryByText("No swatches yet")).toBeNull();
  expect(screen.getByLabelText("Swatch name")).toBeTruthy();
});

describe("a gradient between swatches", () => {
  it("says it leaves the plates of spot inks, tints of them included", () => {
    const spot = add(emptyScene("d", "Doc"), { name: "Red", rgb: { r: 1, g: 0, b: 0 }, spotName: "PANTONE 185 C" });
    const tint = add(spot.scene, { name: "A tint", tintOf: spot.id, tint: 50 });
    open(tint.scene);
    expect(screen.getByText(/does not use their plates/)).toBeTruthy();
  });

  it("says nothing of plates between ordinary colours", () => {
    open(add(emptyScene("d", "Doc"), { name: "Blue", rgb: { r: 0, g: 0, b: 1 } }).scene);
    expect(screen.queryByText(/does not use their plates/)).toBeNull();
  });
});
