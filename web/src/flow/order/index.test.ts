import { describe, expect, it } from "vitest";
import { emptyScene } from "@/store/types";
import type { NodeLite, TransitionLite } from "@/store/types";
import { transitionsInWalkOrder } from "@/flow/order";

const screen = (id: string, x: number): NodeLite => ({ id, parentId: "page", kind: "frame", name: id, x, y: 0, width: 390, height: 844 } as NodeLite);
const link = (id: string, fromId: string, toId: string, more: Partial<TransitionLite> = {}): TransitionLite =>
  ({ id, flowId: "f", fromId, toId, label: "", trigger: "click", elementId: "", guard: "", effect: "", ...more });

function sceneOf(links: TransitionLite[], startId = "welcome") {
  const scene = emptyScene("doc", "Doc");
  for (const n of [screen("welcome", 0), screen("choose", 430), screen("done", 860), screen("lost", 1290)]) scene.nodes = scene.nodes.set(n.id, n);
  return { ...scene, flows: { f: { id: "f", name: "F", description: "", startId } }, transitions: Object.fromEntries(links.map((t) => [t.id, t])) };
}

describe("transitionsInWalkOrder", () => {
  it("lists a flow as it is walked from the start, whatever the ids", () => {
    // Ids chosen so that the order by id is the worst one.
    const scene = sceneOf([link("a", "choose", "done"), link("b", "lost", "done"), link("c", "choose", "welcome"), link("d", "welcome", "choose")]);
    expect(transitionsInWalkOrder(scene, "f").map((t) => `${t.fromId}>${t.toId}`)).toEqual([
      "welcome>choose", "choose>welcome", "choose>done", "lost>done",
    ]);
  });

  it("keeps the order of an if / else chain on one screen", () => {
    const scene = sceneOf([link("a", "welcome", "done", { order: 2 }), link("b", "welcome", "choose", { order: 3 }), link("c", "welcome", "done", { order: 1 })]);
    expect(transitionsInWalkOrder(scene, "f").map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("without a start screen, goes left to right, and leaves other flows out", () => {
    const scene = sceneOf([link("a", "done", "lost"), link("b", "welcome", "choose"), link("x", "welcome", "done", { flowId: "other" })], "");
    expect(transitionsInWalkOrder(scene, "f").map((t) => t.id)).toEqual(["b", "a"]);
  });
});
