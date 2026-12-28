import { describe, it, expect, afterEach } from "vitest";
import { attachTimelineShortcuts } from "@/ui/timeline/shortcuts";
import { useTimeline } from "@/animation/timelineStore";
import { useScene } from "@/store/store";
import { useAccess } from "@/rpc/access";
import { emptyScene } from "@/store/types";

const pressM = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true, cancelable: true }));

describe("M, the timeline shortcut", () => {
  let detach = () => {};
  afterEach(() => {
    detach();
    useAccess.setState({ role: null });
    useTimeline.setState({ open: false });
  });

  it("opens and closes the timeline for someone who can edit", () => {
    useScene.getState().setScene(emptyScene("doc-1", "Untitled"));
    detach = attachTimelineShortcuts();
    pressM();
    expect(useTimeline.getState().open).toBe(true);
    pressM();
    expect(useTimeline.getState().open).toBe(false);
  });

  it("does not open an empty timeline for a viewer, and still closes an open one", () => {
    useScene.getState().setScene(emptyScene("doc-1", "Untitled"));
    useAccess.setState({ role: "view" });
    detach = attachTimelineShortcuts();
    pressM();
    expect(useTimeline.getState().open).toBe(false);
    useTimeline.setState({ open: true });
    pressM();
    expect(useTimeline.getState().open).toBe(false);
  });
});
