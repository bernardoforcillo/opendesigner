import { beforeEach, describe, expect, it } from "vitest";
import { emptyScene } from "@/store/types";
import { useScene } from "@/store/store";
import { screenNodes } from "@/home/checklist";
import { SCREEN_GAP, SCREEN_H, SCREEN_W } from "@/templates/builder";
import { addScreen } from "@/tools/addScreen";

// The button of the first steps: the screen is there at once, where the eye and the next step expect it.
beforeEach(() => {
  useScene.getState().setSync(null); // no server: an op is confirmed on the spot
  useScene.getState().setScene(emptyScene("doc", "t"));
});
const screens = () => screenNodes(useScene.getState().scene).sort((a, b) => a.x - b.x);

describe("addScreen", () => {
  it("puts a white phone screen on an empty page, selected, and one undo takes it away", () => {
    expect(addScreen()).toBe(true);
    const [one] = screens();
    expect(one).toMatchObject({ name: "Screen 1", x: 0, y: 0, width: SCREEN_W, height: SCREEN_H, clipsContent: true });
    expect(one!.fills).toHaveLength(1);
    expect(useScene.getState().selection).toEqual([one!.id]);
    useScene.getState().undo();
    expect(screens()).toHaveLength(0);
  });

  it("the next one stands to the right, as large and as high up as the one before", () => {
    addScreen();
    const first = screens()[0]!;
    const sc = useScene.getState().scene!;
    useScene.getState().setScene({ ...sc, nodes: sc.nodes.set(first.id, { ...first, x: 40, y: 70, width: 1280, height: 800 }) });
    addScreen();
    expect(screens()[1]).toMatchObject({ name: "Screen 2", x: 40 + 1280 + SCREEN_GAP, y: 70, width: 1280, height: 800 });
  });
});
