import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAccess } from "@/rpc/access";
import { useFlowUi } from "@/store/flowUi";
import { useRenameLayer } from "@/store/renameLayer";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { usePanels } from "@/ui/shell/panels";
import { renameSelected } from "@/ui/shell/renameSelected";

beforeEach(() => {
  vi.useFakeTimers();
  useScene.getState().setScene(emptyScene("d", "D"));
  useRenameLayer.setState({ id: null });
});
afterEach(() => {
  vi.useRealTimers();
  useFlowUi.setState({ mode: "design" });
  useAccess.setState({ role: null });
});

describe("renameSelected", () => {
  it("asks for the name of the one selected layer, from Flows too, with the panel open", () => {
    useScene.setState({ selection: ["a"] });
    useFlowUi.setState({ mode: "flows" });
    usePanels.setState({ left: false });
    expect(renameSelected()).toBe(true);
    vi.runAllTimers();
    expect(useRenameLayer.getState().id).toBe("a");
    expect(useFlowUi.getState().mode).toBe("design");
    expect(usePanels.getState().left).toBe(true);
  });

  it("does nothing for none or several, in Develop, and through a link that cannot edit", () => {
    expect(renameSelected()).toBe(false);
    useScene.setState({ selection: ["a", "b"] });
    expect(renameSelected()).toBe(false);
    useScene.setState({ selection: ["a"] });
    useFlowUi.setState({ mode: "dev" });
    expect(renameSelected()).toBe(false);
    useFlowUi.setState({ mode: "design" });
    useAccess.setState({ role: "view" });
    expect(renameSelected()).toBe(false);
    vi.runAllTimers();
    expect(useRenameLayer.getState().id).toBeNull();
  });
});
