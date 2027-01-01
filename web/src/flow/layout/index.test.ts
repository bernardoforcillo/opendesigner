import { describe, it, expect } from "vitest";
import { arrowLabel, arrowsInView, flowLayout, flowLayoutOn, hitArrow, labelCentres, LABEL_HIT, LABEL_PILL_H } from "@/flow/layout";
import { distanceToBezier } from "@/flow/geometry";
import { baseScene, flowOf, frame, transition, withFlows } from "@/flow/testSupport";

const f1 = flowOf("f1", "A");

describe("flowLayout", () => {
  it("one arrow per transition, between the screens' world bounds", () => {
    const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "B")]);
    const l = flowLayout(s);
    expect(l.arrows).toHaveLength(1);
    const a = l.byId.get("t1")!;
    // A: x 0..200, B: x 400..600, centers at mid height (150)
    expect(a.curve.p0).toEqual({ x: 200, y: 150 });
    expect(a.curve.p3).toEqual({ x: 400, y: 150 });
    expect(a.mid.x).toBeCloseTo(300);
    expect(a.guarded).toBe(false);
    expect(a.hotspot).toBeNull();
  });

  it("the hotspot makes the arrow be born from the element, not from the screen", () => {
    const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "B", { elementId: "btn" })]);
    const a = flowLayout(s).byId.get("t1")!;
    // btn: x 60..140, y 200..230 inside A
    expect(a.hotspot).toEqual({ x: 60, y: 200, width: 80, height: 30 });
    expect(a.curve.p0).toEqual({ x: 140, y: 215 });
  });

  it("the guard makes the arrow dashed (guarded)", () => {
    const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "B", { guard: "user=guest" })]);
    expect(flowLayout(s).byId.get("t1")!.guarded).toBe(true);
  });

  it("arrows on the same pair (even in opposite directions) sit on different lanes", () => {
    const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "B"), transition("t2", "f1", "B", "A")]);
    const l = flowLayout(s);
    const a = l.byId.get("t1")!;
    const b = l.byId.get("t2")!;
    expect(a.curve.p0.y).not.toBe(b.curve.p0.y);
    // and the pills do not overlap at the same point
    expect(a.mid).not.toEqual(b.mid);
  });

  it("a page has only the arrows that leave its screens, and one to another page steps out and names it", () => {
    const base = baseScene();
    const two: typeof base = { ...base, pages: [{ id: "page1", name: "1" }, { id: "page2", name: "2" }] as typeof base.pages, nodes: base.nodes.set("D", frame("D", 5000, 0, { parentId: "page2" })) };
    const s = withFlows(two, [f1], [transition("t1", "f1", "A", "B"), transition("t2", "f1", "A", "D", { elementId: "btn", label: "Go" }), transition("t3", "f1", "D", "D")]);
    const on = (page: string | null) => flowLayoutOn(s, page).arrows.map((a) => a.id);
    expect([on(null), on("page1"), on("page2"), on("gone")]).toEqual([["t1", "t2"], ["t1", "t2"], ["t3"], []]);
    const away = flowLayoutOn(s, "page1").byId.get("t2")!;
    expect(away.label).toBe("→ D");
    expect([away.curve.p3, away.mid]).toEqual([{ x: 300, y: 215 }, { x: 300, y: 215 }]);
  });

  it("transitions to vanished nodes produce no arrows", () => {
    const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "ghost")]);
    expect(flowLayout(s).arrows).toHaveLength(0);
  });

  it("is memoized on nodes and transitions: the same object as long as they do not change", () => {
    const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "B")]);
    expect(flowLayout(s)).toBe(flowLayout(s));
    // a change that touches neither nodes nor transitions (e.g. the flow name) reuses it
    const renamed = { ...s, flows: { f1: { ...f1, name: "x" } } };
    expect(flowLayout(renamed)).toBe(flowLayout(s));
    const moved = { ...s, nodes: s.nodes.set("B", { ...s.nodes.at("B"), x: 900 }) };
    expect(flowLayout(moved)).not.toBe(flowLayout(s));
  });

  it("without transitions it returns an empty layout", () => {
    expect(flowLayout(baseScene()).arrows).toEqual([]);
  });

  it("arrowLabel: the label, otherwise the trigger", () => {
    expect(arrowLabel({ label: " Accedi ", trigger: "click" })).toBe("Accedi");
    expect(arrowLabel({ label: "", trigger: "submit" })).toBe("Form submit");
  });
});

describe("arrowsInView (culling)", () => {
  const s = withFlows(baseScene(), [f1], [transition("t1", "f1", "A", "B"), transition("t2", "f1", "B", "C")]);
  const l = flowLayout(s);

  it("discards arrows out of view", () => {
    const view = { x: -50, y: 0, width: 600, height: 300 }; // sees A->B (x 200..400), not B->C (x 600..800)
    expect(arrowsInView(l, view, 0).map((a) => a.id)).toEqual(["t1"]);
    // with a wide enough margin the other one comes in too
    expect(arrowsInView(l, view, 300).map((a) => a.id).sort()).toEqual(["t1", "t2"]);
  });
});

describe("hitArrow", () => {
  const s = withFlows(baseScene(), [f1, flowOf("f2")], [
    transition("t1", "f1", "A", "B"),
    transition("t2", "f2", "B", "C"),
  ]);
  const l = flowLayout(s);
  const pill = { w: LABEL_HIT.w, h: LABEL_HIT.h };

  it("hits the nearby arrow within the tolerance", () => {
    expect(hitArrow(l, 250, 152, 6, pill)?.id).toBe("t1");
    expect(hitArrow(l, 250, 200, 6, pill)).toBeNull();
  });

  it("the label pill counts as a full hit even far from the stroke", () => {
    // the midpoint is (300,150): 20px above is outside the tolerance but inside the pill (h = 11)
    expect(hitArrow(l, 300, 140, 2, pill)?.id).toBe("t1");
  });

  it("the filter excludes the arrows of other flows", () => {
    expect(hitArrow(l, 700, 150, 6, pill)?.id).toBe("t2");
    expect(hitArrow(l, 700, 150, 6, pill, (a) => a.flowId === "f1")).toBeNull();
  });
});

describe("labelCentres", () => {
  const s = withFlows(baseScene(), [f1], [
    transition("t1", "f1", "A", "B", { label: "Get started" }),
    transition("t2", "f1", "B", "A", { label: "Back" }),
  ]);
  const l = flowLayout(s);
  const a = l.byId.get("t1")!, b = l.byId.get("t2")!;

  it("zoomed in, the pills are apart and stay on their curves", () => {
    const c = labelCentres(l, 4, "f1");
    expect(c.get("t1")).toEqual(a.mid);
    expect(c.get("t2")).toEqual(b.mid);
  });

  it("zoomed out, a pill that would cover another steps below it", () => {
    const zoom = 0.2;
    const c = labelCentres(l, zoom, "f1");
    const first = c.get("t1")!, second = c.get("t2")!;
    expect(first).toEqual(a.mid);
    expect(second.x).toBe(b.mid.x);
    // On screen: at least a pill's height between the two centres.
    expect(Math.abs(second.y - first.y) * zoom).toBeGreaterThanOrEqual(LABEL_PILL_H);
    // And the pill is picked where it is drawn, not where it would have been.
    const half = { w: LABEL_HIT.w / zoom, h: LABEL_HIT.h / zoom };
    expect(hitArrow(l, second.x, second.y, 6 / zoom, half, undefined, c)?.id).toBe("t2");
  });

  it("a pill that would cover another slides along its own arrow while there is room on it", () => {
    // Two long arrows that cross near the middle: one pill moves, and is still on its curve.
    const wide = { ...baseScene() };
    const far = withFlows(wide, [f1], [transition("t1", "f1", "A", "C", { label: "Go" }), transition("t2", "f1", "C", "A", { label: "Back" })]);
    const lay = flowLayout(far);
    const t1 = lay.byId.get("t1")!, t2 = lay.byId.get("t2")!;
    t2.mid = { ...t1.mid };
    const c = labelCentres(lay, 1, "f1");
    expect(c.get("t1")).toEqual(t1.mid);
    const at = c.get("t2")!;
    expect(at).not.toEqual(t1.mid);
    expect(distanceToBezier(t2.curve, at.x, at.y)).toBeLessThan(2);
  });

  it("only the labelled arrows of the flow asked for are placed", () => {
    expect(labelCentres(l, 0.2, "other").size).toBe(0);
    expect(labelCentres(l, 0.2, null).size).toBe(0);
  });
});
