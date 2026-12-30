import { nodesFromEntries } from "@/store/nodeMap";
import { describe, it, expect } from "vitest";
import { create } from "@bufbuild/protobuf";
import { OpSchema, NodeSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { recordDelta } from "@/store/sceneDelta";
import { emptyScene } from "@/store/types";
import type { NodeLite, SceneState } from "@/store/types";
import { makeCreateNodeOp, makeDeleteOp, makeReparentOp, makeSetPropsOp } from "@/tools/ops";
import { buildIndex, sceneIndexOf } from "@/renderer/sceneIndex";

function node(id: string, parentId: string, key: string, over: Partial<NodeLite> = {}): NodeLite {
  return {
    id, parentId, orderKey: key, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 40, height: 30, rotation: 0,
    fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
  };
}

function sceneOf(nodes: NodeLite[]): SceneState {
  return { ...emptyScene("d", "t"), nodes: nodesFromEntries(nodes.map((n) => [n.id, n])) };
}

// The index's two views, comparable with toEqual.
function snapshot(scene: SceneState) {
  const idx = sceneIndexOf(scene);
  const kids = Object.fromEntries([...idx.children].map(([k, v]) => [k, v.map((n) => n.id)]));
  const ext = Object.fromEntries([...idx.extent].sort(([a], [b]) => (a < b ? -1 : 1)));
  return { kids, ext };
}
function fresh(scene: SceneState) {
  const idx = buildIndex(scene);
  const kids = Object.fromEntries([...idx.children].map(([k, v]) => [k, v.map((n) => n.id)]));
  const ext = Object.fromEntries([...idx.extent].sort(([a], [b]) => (a < b ? -1 : 1)));
  return { kids, ext };
}

describe("extent", () => {
  it("a rectangle covers its own box, rotated and with the stroke", () => {
    const s = sceneOf([node("a", "page1", "a", { x: 10, y: 20, strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 4, align: "center" }] })]);
    expect(sceneIndexOf(s).extent.get("a")).toEqual({ x: 8, y: 18, width: 44, height: 34 });
    const r = sceneOf([node("a", "page1", "a", { x: 0, y: 0, width: 100, height: 100, rotation: 45 })]);
    const e = sceneIndexOf(r).extent.get("a")!;
    expect(e.width).toBeCloseTo(141.42, 1);
  });

  it("a group covers its children; a clipping frame only what is inside its box", () => {
    const g = sceneOf([
      node("g", "page1", "a", { kind: "group", width: 0, height: 0, x: 100, y: 100 }),
      node("k", "g", "a", { x: 5, y: 5 }),
    ]);
    expect(sceneIndexOf(g).extent.get("g")).toEqual({ x: 105, y: 105, width: 40, height: 30 });

    const f = sceneOf([
      node("f", "page1", "a", { kind: "frame", width: 50, height: 50, clipsContent: true }),
      node("k", "f", "a", { x: 40, y: 40, width: 500, height: 500 }),
    ]);
    // The child overflows by a lot, but the frame clips it: the extent stays the box.
    expect(sceneIndexOf(f).extent.get("f")).toEqual({ x: 0, y: 0, width: 50, height: 50 });
    const nc = sceneOf([
      node("f", "page1", "a", { kind: "frame", width: 50, height: 50, clipsContent: false }),
      node("k", "f", "a", { x: 40, y: 40, width: 500, height: 500 }),
    ]);
    expect(sceneIndexOf(nc).extent.get("f")).toEqual({ x: 0, y: 0, width: 540, height: 540 });
  });

  it("shadow and blur widen the extent", () => {
    const s = sceneOf([node("a", "page1", "a", {
      x: 100, y: 100, width: 50, height: 50,
      effects: [{ kind: "dropShadow", color: { r: 0, g: 0, b: 0, a: 1 }, offsetX: 6, offsetY: 8, blur: 8 }],
    })]);
    const e = sceneIndexOf(s).extent.get("a")!;
    // 10 (offset, as far as a turn of the node can send it) + 12 (1.5 * blur) = 22 per side.
    expect(e).toEqual({ x: 78, y: 78, width: 94, height: 94 });
  });

  it("a text that wraps overflows the box: the extent anticipates it", () => {
    const s = sceneOf([node("t", "page1", "a", {
      kind: "text", x: 0, y: 0, width: 100, height: 20,
      text: { content: "a sentence long enough to wrap onto several lines inside its narrow box", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" } },
    })]);
    expect(sceneIndexOf(s).extent.get("t")!.height).toBeGreaterThan(60);
  });

  it("a hidden node has no extent and takes the subtree away", () => {
    const s = sceneOf([
      node("g", "page1", "a", { kind: "group", visible: false, width: 0, height: 0 }),
      node("k", "g", "a"),
    ]);
    const idx = sceneIndexOf(s);
    expect(idx.extent.has("g")).toBe(false);
    expect(idx.extent.has("k")).toBe(false);
  });
});

// --- the incremental update must coincide with the rebuild --------------------

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function randomScene(r: () => number): SceneState {
  const nodes: NodeLite[] = [];
  let k = 0;
  const key = () => `a${String(k++).padStart(5, "0")}`;
  for (let f = 0; f < 12; f++) {
    nodes.push(node(`f${f}`, "page1", key(), {
      kind: f % 4 === 3 ? "group" : "frame", clipsContent: f % 2 === 0,
      x: (f % 4) * 300, y: Math.floor(f / 4) * 300, width: f % 4 === 3 ? 0 : 260, height: f % 4 === 3 ? 0 : 260,
    }));
    for (let i = 0; i < 8; i++) {
      nodes.push(node(`n${f}_${i}`, `f${f}`, key(), {
        x: r() * 240, y: r() * 240, width: 10 + r() * 80, height: 10 + r() * 80, rotation: r() < 0.2 ? r() * 90 : 0,
        kind: i % 4 === 1 ? "ellipse" : "rect",
        strokes: r() < 0.3 ? [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: 1 + r() * 6, align: "center" }] : [],
      }));
    }
  }
  return sceneOf(nodes);
}

describe("aggiornamento incrementale", () => {
  // Regression: creating a node INSIDE a frame with auto layout records it twice
  // in the provenance (touched by the op + rearranged by layout). The index
  // inserted it twice among the children and lost its extent: the text of a button
  // created by another client (or by a template) was not seen until reload.
  it("creating a child in a frame with auto layout: child only once, with its extent", () => {
    let scene = sceneOf([
      node("btn", "page1", "a", {
        kind: "frame", width: 200, height: 48, clipsContent: false,
        autoLayout: { direction: "horizontal", spacing: 0, paddingLeft: 16, paddingTop: 0, paddingRight: 16, paddingBottom: 0, mainAlign: "center", crossAlign: "center", hugWidth: false, hugHeight: false },
      }),
    ]);
    sceneIndexOf(scene); // the base index, from which the incremental update starts
    scene = applyOp(scene, makeCreateNodeOp(create(NodeSchema, {
      id: "label", parentId: "btn", orderKey: "a0", name: "label", visible: true, opacity: 1,
      x: 0, y: 0, width: 168, height: 20, shape: { case: "rect", value: { cornerRadius: 0 } },
    })));
    const idx = sceneIndexOf(scene);
    expect(idx.children.get("btn")?.map((n) => n.id)).toEqual(["label"]);
    expect(idx.extent.get("label")).toBeDefined();
    expect(snapshot(scene)).toEqual(fresh(scene));
  });

  it.each([42, 1, 2, 3, 4, 5, 6, 7])("seed %i: after every random change the index is IDENTICAL to the one rebuilt from scratch", (seed) => {
    const r = rng(seed);
    let scene = randomScene(r);
    expect(snapshot(scene)).toEqual(fresh(scene)); // the first is a full build
    const ids = () => [...scene.nodes.ids()];
    const containers = () => ids().filter((id) => scene.nodes.at(id).kind === "frame" || scene.nodes.at(id).kind === "group");
    let created = 0;
    let mismatches = 0;

    for (let step = 0; step < 300; step++) {
      const pick = ids()[Math.floor(r() * ids().length)];
      const choice = Math.floor(r() * 9);
      let op: Op | null = null;
      if (choice === 0) op = makeSetPropsOp(pick, { x: r() * 400, y: r() * 400 }, ["x", "y"]);
      else if (choice === 1) op = makeSetPropsOp(pick, { width: 5 + r() * 200, height: 5 + r() * 200 }, ["width", "height"]);
      else if (choice === 2) op = makeSetPropsOp(pick, { rotation: r() * 180 }, ["rotation"]);
      else if (choice === 3) op = makeSetPropsOp(pick, { visible: r() < 0.5 }, ["visible"]);
      else if (choice === 4) {
        const target = containers()[Math.floor(r() * containers().length)];
        op = makeReparentOp(pick, target, `m${String(step).padStart(5, "0")}`);
      } else if (choice === 5) op = makeDeleteOp(pick);
      else if (choice === 6) {
        const parent = containers()[Math.floor(r() * containers().length)];
        op = makeCreateNodeOp(create(NodeSchema, {
          id: `new${created++}`, parentId: parent, orderKey: `z${String(step).padStart(5, "0")}`, name: "n",
          visible: true, opacity: 1, x: r() * 200, y: r() * 200, width: 30, height: 30,
          shape: { case: "rect", value: { cornerRadius: 0 } },
        }));
      } else if (choice === 7) op = makeSetPropsOp(pick, { orderKey: `q${String(step).padStart(5, "0")}` }, ["order_key"]);
      else {
        op = makeSetPropsOp(pick, {
          effects: [{ kind: { case: "dropShadow", value: { color: { r: 0, g: 0, b: 0, a: 1 }, offsetX: r() * 30, offsetY: r() * 30, blur: r() * 20 } } }],
        }, ["effects"]);
      }
      scene = applyOp(scene, op as Op);
      const got = snapshot(scene);
      const want = fresh(scene);
      const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
      const diffs = [
        ...Object.keys({ ...got.ext, ...want.ext }).filter((k) => !same(got.ext[k], want.ext[k]))
          .map((k) => `ext ${k}: got ${JSON.stringify(got.ext[k])} want ${JSON.stringify(want.ext[k])}`),
        ...Object.keys({ ...got.kids, ...want.kids }).filter((k) => !same(got.kids[k], want.kids[k]))
          .map((k) => `kids ${k}: got ${JSON.stringify(got.kids[k])} want ${JSON.stringify(want.kids[k])}`),
      ];
      if (diffs.length > 0) {
        mismatches++;
        // eslint-disable-next-line no-console
        console.log(`DIFF step ${step} choice ${choice} pick=${pick}\n${diffs.slice(0, 6).join("\n")}`);
      }
      expect(got, `step ${step}, choice ${choice}`).toEqual(want);
    }
    expect(mismatches).toBe(0);
  });

  it("the PREVIOUS scene's index stays valid (undo, view against confirmed)", () => {
    const r = rng(7);
    const a = randomScene(r);
    const before = snapshot(a);
    const b = applyOp(a, makeSetPropsOp("n0_0", { x: 999, y: 999 }, ["x", "y"]));
    snapshot(b);
    // Going back to the old scene must not see it mutated by the update.
    expect(snapshot(a)).toEqual(before);
    expect(snapshot(a)).toEqual(fresh(a));
  });

  it("a scene with the same nodes reuses the index; too many changes rebuild", () => {
    const r = rng(9);
    const a = randomScene(r);
    const idxA = sceneIndexOf(a);
    expect(sceneIndexOf({ ...a })).toBe(idxA); // new scene, same nodes
    // I change 100% of the nodes: rebuild, but the result is right anyway.
    const all: SceneState = { ...a, nodes: nodesFromEntries([...a.nodes.entries()].map(([k, n]) => [k, { ...n, x: n.x + 1 }])) };
    expect(snapshot(all)).toEqual(fresh(all));
  });

  it("a component: changing the master updates the instances (rebuild)", () => {
    const master = node("m", "components", "a", { kind: "group", width: 0, height: 0 });
    const mk = node("mk", "m", "a", { x: 0, y: 0, width: 50, height: 50 });
    const inst = node("i", "page1", "a", { kind: "instance", x: 300, y: 300, width: 0, height: 0, instance: { componentId: "c", overrides: [] } });
    const s0: SceneState = { ...sceneOf([master, mk, inst]), components: { c: { rootNodeId: "m", name: "C" } } };
    const e0 = sceneIndexOf(s0).extent.get("i")!;
    const s1 = applyOp(s0, makeSetPropsOp("mk", { width: 200, height: 200 }, ["width", "height"]));
    const e1 = sceneIndexOf(s1).extent.get("i")!;
    expect(e1.width).toBeGreaterThan(e0.width);
    expect(snapshot(s1)).toEqual(fresh(s1));
  });
});

describe("incremental update with several changed nodes", () => {
  // The provenance does not promise an order: a derived scene lists the nodes it
  // replaced as it found them. A changed child listed BEFORE its changed parent
  // used to be visited twice -- the second visit saw it as `seen`, took it for a
  // cycle and cleared its extent, so the node was no longer drawn.
  it("a changed child listed before its changed parent keeps its extent", () => {
    const base = sceneOf([
      node("f", "page1", "a", { kind: "frame", width: 300, height: 200, clipsContent: true }),
      node("k", "f", "a", { x: 10, y: 10 }),
      node("o", "f", "b", { x: 100, y: 10 }),
    ]);
    sceneIndexOf(base);
    for (const order of [["k", "f"], ["f", "k"]]) {
      const next: SceneState = {
        ...base,
        nodes: base.nodes.set("f", { ...base.nodes.at("f"), fills: [{ r: 0, g: 0, b: 1, a: 1 }] }).set("k", { ...base.nodes.at("k"), fills: [{ r: 0, g: 1, b: 0, a: 1 }] }),
      };
      recordDelta(next, base, order);
      expect(snapshot(next), order.join(",")).toEqual(fresh(next));
      expect(sceneIndexOf(next).extent.get("k")).toBeTruthy();
    }
  });
});

// Avoids an unused import if OpSchema is needed for the types above.
void OpSchema;

// The Layers panel redraws when this token changes: a move, of however many layers, must leave it alone.
describe("structure token", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `n${i}`);
  const many = () => sceneOf(ids.map((id, i) => node(id, "page1", `a${String(i).padStart(4, "0")}`)));
  const change = (scene: SceneState, patch: Record<string, unknown>, mask: string[]) =>
    ids.reduce((s, id) => applyOp(s, makeSetPropsOp(id, patch as never, mask as never)), scene);

  it("stays when every layer moves at once, and when a component's own layer does", () => {
    const scene = many();
    const token = sceneIndexOf(scene).structure;
    expect(sceneIndexOf(change(scene, { x: 500 }, ["x"])).structure).toBe(token);
    const main = { ...scene, components: { c: { id: "c", name: "C", rootNodeId: "n0" } } } as unknown as SceneState;
    const before = sceneIndexOf(main).structure;
    expect(sceneIndexOf(applyOp(main, makeSetPropsOp("n0", { x: 9 }, ["x"]))).structure).toBe(before);
  });

  it("changes when many names change, when many are hidden, and when one becomes a mask", () => {
    const scene = many();
    const token = sceneIndexOf(scene).structure;
    expect(sceneIndexOf(change(scene, { name: "Other" }, ["name"])).structure).not.toBe(token);
    expect(sceneIndexOf(change(scene, { visible: false }, ["visible"])).structure).not.toBe(token);
    const masked = { ...scene, nodes: scene.nodes.set("n3", { ...scene.nodes.at("n3")!, isMask: true }) };
    expect(sceneIndexOf(masked).structure).not.toBe(token);
  });
});
