import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import { StrokeStyleControls } from "@/features/editor/components/molecules/StrokeStyleControls";

const rect = (id: string, dash: string): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 10, height: 10, rotation: 0,
  fills: [], strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 1 }] as unknown as NodeLite["strokes"], kind: "rect", cornerRadius: 0, clipsContent: false, meta: { "stroke.dash": dash },
});
let steps = 0;
const run = (build: (ids: readonly string[]) => Op[]) => {
  const st = useScene.getState(), ops = build(st.selection);
  steps += 1;
  useScene.setState({ scene: ops.reduce(applyOp, st.scene!) });
};
const dashes = () => ["a", "b"].map((id) => useScene.getState().scene!.nodes.at(id)!.meta?.["stroke.dash"]);

beforeEach(() => {
  let s = emptyScene("d", "D");
  for (const n of [rect("a", "4,2"), rect("b", "8,8")]) s = { ...s, nodes: s.nodes.set(n.id, n) };
  steps = 0;
  useScene.setState({ scene: s, selection: ["a", "b"] });
});
afterEach(cleanup);

describe("the dash field", () => {
  it("says the layers differ, and going through it leaves each its own", async () => {
    render(<StrokeStyleControls run={run} />);
    const field = screen.getByLabelText("Dash");
    expect(field).toHaveValue("");
    expect(field).toHaveAttribute("placeholder", "Mixed");
    await userEvent.click(field);
    await userEvent.tab();
    expect(dashes()).toEqual(["4,2", "8,8"]);
    expect(steps).toBe(0);
  });

  it("writes what is typed on all of them", async () => {
    render(<StrokeStyleControls run={run} />);
    await userEvent.type(screen.getByLabelText("Dash"), "3 1{Enter}");
    await waitFor(() => expect(dashes()).toEqual(["3,1", "3,1"]));
  });

  it("keeps the dash on Escape and when what is typed is not one", async () => {
    useScene.setState({ selection: ["a"] });
    render(<StrokeStyleControls run={run} />);
    const field = screen.getByLabelText("Dash");
    for (const typed of ["9, 9{Escape}", "abc{Enter}"]) {
      await userEvent.clear(field);
      await userEvent.type(field, typed);
      await waitFor(() => expect(field).not.toHaveFocus());
      expect(field).toHaveValue("4, 2");
    }
    expect(dashes()[0]).toBe("4,2");
  });
});

describe("the ends and the corners", () => {
  const shown = (over: Partial<NodeLite>) => {
    const st = useScene.getState(), n = { ...rect("a", ""), meta: undefined, ...over };
    useScene.setState({ scene: { ...st.scene!, nodes: st.scene!.nodes.set("a", n) }, selection: ["a"] });
    const { unmount } = render(<StrokeStyleControls run={run} />);
    const out = ["Stroke cap", "Stroke join"].map((name) => screen.queryByRole("group", { name }) !== null);
    unmount();
    return out;
  };
  it("are offered to what has them", () => {
    const path = (closed: boolean) => ({ kind: "vector" as const, vector: { subpaths: [{ closed, anchors: [] }] } });
    expect(shown({})).toEqual([false, true]);
    expect(shown({ meta: { "stroke.dash": "4,2" } })).toEqual([true, true]);
    expect(shown(path(false))).toEqual([true, true]);
    expect(shown(path(true))).toEqual([false, true]);
    expect(shown({ kind: "ellipse" })).toEqual([false, false]);
    expect(shown({ kind: "ellipse", arcSweep: 90 })).toEqual([false, true]);
  });
});
