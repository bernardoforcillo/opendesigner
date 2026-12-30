import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ComponentThumb } from "@features/editor/components/atoms/ComponentThumb";
import * as png from "@/export/png";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

vi.mock("@/export/exportScene", () => ({ canvasMeasure: () => () => 10 }));

const node = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 40, rotation: 0,
  fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});

const install = (...nodes: NodeLite[]) => {
  const scene = emptyScene("d", "t");
  for (const n of nodes) scene.nodes = scene.nodes.set(n.id, n);
  scene.components.c = { rootNodeId: "a", name: "Button" };
  useScene.getState().setScene(scene);
};
const change = (id: string, over: Partial<NodeLite>) => act(() => {
  const scene = useScene.getState().scene!;
  useScene.setState({ scene: { ...scene, nodes: scene.nodes.set(id, { ...scene.nodes.at(id)!, ...over }) } });
  vi.advanceTimersByTime(500);
});

describe("ComponentThumb", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it("draws the component fitted to the card, and again only when the component changes", () => {
    const spy = vi.spyOn(png, "renderRegionToCanvas").mockImplementation((_r, _s, make) => make!());
    install(node("a"), node("b"));
    const { container } = render(<ComponentThumb rootNodeId="a" />);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toBeCloseTo(44 / 200);
    expect(container.querySelector("canvas")!.className).toBe("block");
    change("b", { x: 50 });
    expect(spy).toHaveBeenCalledTimes(1);
    change("a", { width: 100 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("keeps the icon when there is nothing to draw", () => {
    install(node("a", { visible: false }));
    const { container } = render(<ComponentThumb rootNodeId="a" />);
    expect(container.querySelector("canvas")!.className).toBe("hidden");
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
