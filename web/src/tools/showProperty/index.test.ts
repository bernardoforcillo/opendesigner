import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useFlowUi } from "@/store/flowUi";
import { showProperty } from "@/tools/showProperty";
import { usePanels } from "@/ui/shell/panels";

beforeEach(() => { vi.useFakeTimers(); useFlowUi.getState().setMode("design"); });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

it("opens the panel and puts the keyboard in the field", () => {
  if (usePanels.getState().right) usePanels.getState().toggle("right");
  document.body.innerHTML = '<section data-section="Layout"><header></header><div><div data-field="X"><input id="x"></div><div data-field="Rot"><input id="rot"></div></div></section>';
  showProperty([{ section: "Layout", field: "Rot" }], false, () => {});
  vi.runAllTimers();
  expect(usePanels.getState().right).toBe(true);
  expect(document.activeElement?.id).toBe("rot");
});

it("opens a closed section, and falls back on its plus when it is empty", () => {
  document.body.innerHTML = '<section data-section="Stroke"><header><button aria-expanded="false"></button><div><button id="plus"></button></div></header></section>';
  const title = document.querySelector<HTMLElement>("[aria-expanded]")!;
  const opened = vi.fn(() => title.setAttribute("aria-expanded", "true"));
  title.addEventListener("click", opened);
  showProperty([{ section: "Stroke" }], false, () => {});
  vi.runAllTimers();
  expect(opened).toHaveBeenCalledTimes(1);
  expect(document.activeElement?.id).toBe("plus");
});

it("says so when what is selected has no such property", () => {
  const missing = vi.fn();
  showProperty([{ section: "Text", field: "Line" }], false, missing);
  vi.runAllTimers();
  expect(missing).toHaveBeenCalledTimes(1);
});
