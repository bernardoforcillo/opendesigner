import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";
import { LayoutRelationControls } from "@/ui/LayoutRelationControls";

const AL = { direction: "horizontal" as const, spacing: 0, paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, mainAlign: "start" as const, crossAlign: "start" as const, hugWidth: false, hugHeight: false };

beforeEach(() => {
  const scene = emptyScene("doc-1", "Untitled");
  const frame: NodeLite = {
    id: "f", parentId: "page1", orderKey: "f", name: "f", visible: true, opacity: 1, x: 0, y: 0, width: 200, height: 100, rotation: 0,
    fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, autoLayout: AL, maxWidth: 300,
  };
  scene.nodes = scene.nodes.set("f", frame);
  useScene.getState().setSync(null);
  useScene.getState().setScene(scene);
  useScene.getState().setSelection(["f"]);
});
afterEach(cleanup);

it("no limit is an empty field, and emptying a limit takes it off", async () => {
  const user = userEvent.setup();
  render(<LayoutRelationControls />);
  await user.click(screen.getByRole("button", { name: /Size limits/ }));
  expect(screen.getByRole("textbox", { name: "Min width" })).toHaveValue("");
  const max = screen.getByRole("textbox", { name: "Max width" });
  expect(max).toHaveValue("300");
  await user.clear(max);
  await user.tab();
  expect(useScene.getState().scene!.nodes.at("f").maxWidth ?? 0).toBe(0);
  expect(max).toHaveValue("");
  await user.type(max, "240{Enter}");
  expect(useScene.getState().scene!.nodes.at("f").maxWidth).toBe(240);
});
