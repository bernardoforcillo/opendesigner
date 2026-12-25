import { describe, expect, it } from "vitest";
import { defaultPanels, NARROW_PX, TIGHT_PX } from "@/ui/shell/panels";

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
