import { describe, expect, it } from "vitest";
import { defaultPanels, NARROW_PX, TIGHT_PX, usePanels } from "@/ui/shell/panels";

describe("defaultPanels", () => {
  it("opens both panels on a wide window", () => {
    expect(defaultPanels(1440)).toEqual({ left: true, right: true });
    expect(defaultPanels(NARROW_PX)).toEqual({ left: true, right: true });
  });

  it("keeps only the properties on a narrow window, so the canvas is not squeezed between two panels", () => {
    expect(defaultPanels(NARROW_PX - 1)).toEqual({ left: false, right: true });
    expect(defaultPanels(820)).toEqual({ left: false, right: true });
  });

  it("opens none on a tight window", () => {
    expect(defaultPanels(TIGHT_PX - 1)).toEqual({ left: false, right: false });
  });
});

describe("usePanels.toggle", () => {
  const at = (width: number) => Object.defineProperty(window, "innerWidth", { configurable: true, value: width });

  it("on a tight window opening one panel closes the other: the two together are wider than the window", () => {
    at(390);
    usePanels.setState({ left: true, right: false });
    usePanels.getState().toggle("right");
    expect(usePanels.getState()).toMatchObject({ left: false, right: true });
    usePanels.getState().toggle("left");
    expect(usePanels.getState()).toMatchObject({ left: true, right: false });
    usePanels.getState().toggle("left");
    expect(usePanels.getState()).toMatchObject({ left: false, right: false });
  });

  it("on a wide window the two stay independent", () => {
    at(1440);
    usePanels.setState({ left: true, right: false });
    usePanels.getState().toggle("right");
    expect(usePanels.getState()).toMatchObject({ left: true, right: true });
  });
});
