import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { InkManagerDialog } from "@/ui/InkManagerDialog";
import { useScene } from "@/store/store";
import { createSwatchOps } from "@/tools/swatches";
import { makeCreateNodeOp } from "@/tools/ops";
import { emptyScene, toPbNode } from "@/store/types";
import { orderKeyBetween } from "@/store/orderKey";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";

beforeEach(() => {
  cleanup();
  act(() => {
    useScene.getState().setScene(emptyScene("d", "Doc"));
    useScene.getState().setSync({ submit(op: Op) { useScene.getState().applyPending(op); useScene.getState().apply(op); } });
    for (const spec of [
      { name: "Gold", cmyk: { c: 10, m: 30, y: 90, k: 0 }, spotName: "PANTONE 871 C" },
      { name: "Silver", cmyk: { c: 0, m: 0, y: 0, k: 40 }, spotName: "PANTONE 877 C" },
      { name: "Rich", cmyk: { c: 80, m: 70, y: 70, k: 90 } },
    ]) for (const op of createSwatchOps(useScene.getState().scene!, spec)!.ops) useScene.getState().apply(op);
  });
});

describe("InkManagerDialog", () => {
  it("renders nothing while closed", () => {
    expect(render(<InkManagerDialog isOpen={false} onOpenChange={() => {}} />).container.innerHTML).toBe("");
  });
  it("counts no zeros in a document without inks", () => {
    act(() => { useScene.getState().setScene(emptyScene("d", "Doc")); });
    render(<InkManagerDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByLabelText("Process inks").textContent).toBe("Process inksNo CMYK swatches. Other colours are converted for print.");
    expect(screen.getByRole("dialog").textContent).not.toMatch(/\b0 /);
  });
  it("lists the inks and warns about total ink", () => {
    render(<InkManagerDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByLabelText("Spot inks").textContent).toContain("PANTONE 871 C");
    expect(screen.getByLabelText("Process inks").textContent).toContain("Rich (310%)");
  });
  it("converts one spot to process and aliases another", () => {
    render(<InkManagerDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByLabelText("Convert PANTONE 871 C to process"));
    expect(screen.getByLabelText("Status").textContent).toContain("now prints as process");
    expect(screen.getByLabelText("Spot inks").textContent).not.toContain("PANTONE 871 C");
    expect(screen.getByLabelText("Spot inks").textContent).toContain("PANTONE 877 C");
  });
  it("needs a selection to set overprint", () => {
    render(<InkManagerDialog isOpen onOpenChange={() => {}} />);
    expect(screen.queryByText("Overprint both")).toBeNull();
    expect(screen.getByText("Select a layer first.")).toBeInTheDocument();
  });
  it("an edge that needs a trap leads to its shape, which overprint then acts on", () => {
    act(() => {
      const st = useScene.getState();
      for (const spec of [{ name: "Cyan", cmyk: { c: 100, m: 0, y: 0, k: 0 } }, { name: "Yellow", cmyk: { c: 0, m: 0, y: 100, k: 0 } }])
        for (const op of createSwatchOps(useScene.getState().scene!, spec)!.ops) st.apply(op);
      const scene = useScene.getState().scene!;
      const ink = (name: string) => Object.values(scene.variables).find((v) => v.name === name)!.id;
      const rect = (id: string, x: number, bound: string) => st.apply(makeCreateNodeOp(toPbNode({
        id, parentId: "page1", orderKey: orderKeyBetween(null, null) + id, name: id, visible: true, opacity: 1, x, y: 0, width: 10, height: 10, rotation: 0,
        fills: [{ r: 1, g: 1, b: 1, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, bindings: { "fills.0": bound },
      })));
      rect("sea", 0, ink("Cyan"));
      rect("sun", 10, ink("Yellow"));
    });
    render(<InkManagerDialog isOpen onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "sun into sea" }));
    expect(useScene.getState().selection).toEqual(["sun"]);
    fireEvent.click(screen.getByRole("button", { name: "Overprint fill" }));
    expect(screen.getByLabelText("Trapping").textContent).toContain("No touching shapes need a trap.");
    expect(screen.getByLabelText("Status").textContent).toBe("Overprint fill set.");
  });
});
