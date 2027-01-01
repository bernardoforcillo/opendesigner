import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { within, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { emptyScene, type AutoLayoutLite, type EffectLite, type NodeLite } from "@/store/types";
import { AutoLayoutControls } from "@/ui/AutoLayoutControls";
import { EffectsControls } from "@/ui/EffectsControls";

// Several layers selected that differ: the panel used to show the first one's values as everybody's.
const frame = (id: string, over: Partial<NodeLite>): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 100, rotation: 0,
  fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
});
const layout = (over: Partial<AutoLayoutLite>): AutoLayoutLite => ({
  direction: "horizontal", spacing: 8, paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0,
  mainAlign: "start", crossAlign: "start", hugWidth: true, hugHeight: true, ...over,
} as AutoLayoutLite);
const install = (...nodes: NodeLite[]) => {
  let s = emptyScene("d", "D");
  for (const n of nodes) s = { ...s, nodes: s.nodes.set(n.id, n) };
  useScene.setState({ scene: s, selection: nodes.map((n) => n.id) });
};
const at = (id: string) => useScene.getState().scene!.nodes.at(id)!;
const run = (build: (ids: readonly string[]) => Op[]) => {
  const st = useScene.getState();
  useScene.setState({ scene: build(st.selection).reduce(applyOp, st.scene!) });
};
afterEach(cleanup);

describe("auto layout of several frames", () => {
  it("says what differs, and typing the first one's value makes them equal", async () => {
    install(frame("a", { autoLayout: layout({}) }), frame("b", { autoLayout: layout({ spacing: 24, direction: "vertical", hugWidth: false }) }));
    render(<AutoLayoutControls run={run} />);
    const spacing = screen.getByRole("textbox", { name: "Spacing" });
    expect(spacing).toHaveValue("");
    expect(spacing).toHaveAttribute("placeholder", "Mixed");
    expect(screen.getByRole("textbox", { name: "Horizontal" })).toHaveValue("0");
    expect(screen.getByRole("button", { name: "Horizontal" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("checkbox", { name: "Hug width" })).toBePartiallyChecked();
    await userEvent.type(spacing, "8{Enter}");
    expect([at("a"), at("b")].map((n) => n.autoLayout?.spacing)).toEqual([8, 8]);
    expect(spacing).toHaveValue("8");
  });

  it("aligns a row and a column along the same axis, and spreads only the one that runs along it", async () => {
    install(frame("a", { autoLayout: layout({}) }), frame("b", { autoLayout: layout({ direction: "vertical" }) }));
    render(<AutoLayoutControls run={run} />);
    const across = within(screen.getByRole("group", { name: "Horizontal alignment" }));
    await userEvent.click(across.getByRole("button", { name: "End" }));
    expect(at("a").autoLayout).toMatchObject({ mainAlign: "end", crossAlign: layout({}).crossAlign });
    expect(at("b").autoLayout).toMatchObject({ mainAlign: layout({}).mainAlign, crossAlign: "end" });
    await userEvent.click(across.getByRole("button", { name: "Distributed" }));
    expect(at("a").autoLayout?.mainAlign).toBe("space-between");
    expect(at("b").autoLayout?.crossAlign).toBe("end");
  });

  it("leaves alone a selected frame that has none", async () => {
    install(frame("a", { autoLayout: layout({}) }), frame("b", {}));
    render(<AutoLayoutControls run={run} />);
    const spacing = screen.getByRole("textbox", { name: "Spacing" });
    await userEvent.clear(spacing);
    await userEvent.type(spacing, "12{Enter}");
    expect(at("a").autoLayout?.spacing).toBe(12);
    expect(at("b").autoLayout).toBeUndefined();
  });
});

describe("effects of several layers", () => {
  const shadow = (blur: number, r: number): EffectLite => ({ kind: "dropShadow", color: { r, g: 0, b: 0, a: 0.5 }, offsetX: 0, offsetY: 4, blur });

  it("says what differs in a shadow, a blur and the blend mode", () => {
    install(frame("a", { effects: [shadow(8, 0)], blendMode: "multiply" }), frame("b", { effects: [shadow(20, 1), { kind: "layerBlur", radius: 5 }] }));
    render(<EffectsControls run={run} />);
    const value = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name }).value;
    expect([value("Y"), value("Blur"), value("Shadow color"), value("Layer blur"), value("Background blur")]).toEqual(["4", "", "", "", "0"]);
    const blend = screen.getByLabelText("Blend mode");
    expect(blend).toHaveDisplayValue("Mixed");
    fireEvent.change(blend, { target: { value: "" } });
    expect(at("a").blendMode).toBeUndefined();
    expect(blend).toHaveDisplayValue("Normal");
  });

  it("does the same for the rarer ones, and writes a detail only where the effect is", async () => {
    const noise = (size: number): EffectLite => ({ kind: "noise", mode: "mono", size, density: 0.5, opacity: 0.5, seed: 1, color: { r: 0, g: 0, b: 0, a: 1 }, color2: { r: 1, g: 1, b: 1, a: 1 } });
    install(frame("a", { effects: [noise(1)] }), frame("b", { effects: [noise(3)] }), frame("c", {}));
    render(<EffectsControls run={run} />);
    expect(screen.getByLabelText("Noise")).toHaveDisplayValue("Mixed");
    expect(screen.getByRole("checkbox", { name: "Glass" })).not.toBePartiallyChecked();
    const grain = screen.getByRole("textbox", { name: "Grain" });
    expect(grain).toHaveValue("");
    await userEvent.type(grain, "1{Enter}");
    expect(["a", "b", "c"].map((id) => at(id).effects?.map((e) => (e.kind === "noise" ? e.size : e.kind)) ?? [])).toEqual([[1], [1], []]);
  });
});
