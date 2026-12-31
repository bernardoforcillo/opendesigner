import { describe, it, expect } from "vitest";
import { clickTargets } from "@/flow/clickTargets";
import type { TransitionLite } from "@/store/types";

const t = (id: string, over: Partial<TransitionLite>): TransitionLite => ({ id, flowId: "f", fromId: "a", toId: id, label: "", trigger: "click", elementId: "b", guard: "", effect: "", ...over });
const of = (...list: TransitionLite[]) => clickTargets({ transitions: Object.fromEntries(list.map((x) => [x.id, x])) });

describe("clickTargets", () => {
  it("takes the click before the other gestures, and the first of several branches", () => {
    expect(of(t("a", { trigger: "hover" }), t("z", {})).get("b")!.id).toBe("z");
    expect(of(t("a", { order: 2 }), t("z", { order: 1, guard: "paid" })).get("b")!.id).toBe("z");
    expect(of(t("a", { trigger: "hover" })).get("b")!.id).toBe("a");
  });
  it("leaves out what happens by itself, from the keyboard or on the whole screen", () => {
    expect(of(t("a", { trigger: "auto" }), t("c", { trigger: "key" }), t("d", { elementId: "" })).size).toBe(0);
  });
});
