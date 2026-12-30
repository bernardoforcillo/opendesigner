import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { WidthControls } from "@/ui/WidthControls";
import { BrushControls } from "@/ui/BrushControls";
import { useScene } from "@/store/store";
import type { NodeLite, SceneState } from "@/store/types";
import { WIDTH_PRESETS } from "@/vector/widthProfile";
import { BRUSH_PRESETS } from "@/vector/brushSpec";

const path = {
  id: "p", parentId: "page", kind: "vector", name: "Path", orderKey: "a", fills: [],
  strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 4, widthProfile: WIDTH_PRESETS["taper"], brush: BRUSH_PRESETS["leaves"] }],
  vector: { subpaths: [{ closed: false, anchors: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] },
} as unknown as NodeLite;

beforeEach(() => {
  useScene.setState({ selection: ["p"], scene: { nodes: new Map([["p", path]]) } as unknown as SceneState });
  const nodes = useScene.getState().scene!.nodes as unknown as { at: (id: string) => NodeLite | undefined; get: (id: string) => NodeLite | undefined };
  nodes.at = (id) => nodes.get(id);
});

describe("the points of a variable width", () => {
  it("name their columns once, and each field still has its name", () => {
    render(<WidthControls run={vi.fn()} />);
    const points = WIDTH_PRESETS["taper"]!.length;
    expect(points).toBeGreaterThan(1);
    for (const name of ["Position", "Left", "Right"]) {
      expect(screen.getAllByRole("textbox", { name })).toHaveLength(points);
      // Seen by the eye: the heading alone. In the fields the name is for a screen reader.
      expect(screen.getAllByText(name).filter((e) => !e.classList.contains("sr-only"))).toHaveLength(1);
    }
  });
});

describe("the brush of a stroke", () => {
  it("offers its kinds in a word each", () => {
    render(<BrushControls run={vi.fn()} />);
    const kinds = within(screen.getByLabelText("Brush kind")).getAllByRole("option").map((o) => o.textContent);
    expect(kinds).toEqual(["Stretch", "Scatter"]);
    expect(screen.getByLabelText("Size jitter")).toBeInTheDocument();
    expect(screen.getByLabelText("Angle jitter")).toBeInTheDocument();
  });
});
