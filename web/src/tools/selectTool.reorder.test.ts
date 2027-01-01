import { nodesOf } from "@/store/nodeMap";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createSelectTool } from "@/tools/selectTool";
import type { ToolContext } from "@/tools/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import type { AutoLayoutLite, NodeLite } from "@/store/types";

const AL: AutoLayoutLite = {
  direction: "horizontal", spacing: 10, paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0,
  mainAlign: "start", crossAlign: "start", hugWidth: false, hugHeight: false,
};

function node(id: string, parentId: string, key: string, over: Partial<NodeLite> = {}): NodeLite {
  return {
    id, parentId, orderKey: key, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 50, height: 50, rotation: 0,
    fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
  };
}

class FakeSync {
  sent: Op[] = [];
  submit(op: Op) {
    this.sent.push(op);
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

function fakeCtx(): ToolContext {
  return {
    sync: { submit: vi.fn() },
    getScene: () => useScene.getState().scene,
    getCamera: () => useScene.getState().camera,
    setCamera: vi.fn(),
    canvas: { style: { cursor: "" } } as unknown as HTMLCanvasElement,
    toWorld: (e: PointerEvent) => ({ x: e.clientX, y: e.clientY }),
  } as unknown as ToolContext;
}
const at = (x: number, y: number) => ({ clientX: x, clientY: y, shiftKey: false }) as PointerEvent;

// A 400x100 frame at (0,0) with auto layout: a, b, c of 50 at x = 0, 60, 120.
function install(autoLayout: AutoLayoutLite | null) {
  useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: [], marquee: null, snapGuides: [], gesture: null, sync: null, layoutDrop: null });
  useScene.getState().setScene({
    ...emptyScene("doc-1", "u"),
    nodes: nodesOf({
      f: node("f", "page1", "a0", { kind: "frame", width: 400, height: 100, ...(autoLayout ? { autoLayout } : {}) }),
      a: node("a", "f", "a"),
      b: node("b", "f", "b", { x: 60 }),
      c: node("c", "f", "c", { x: 120 }),
    }),
  });
}

const orderOf = () =>
  [...useScene.getState().scene!.nodes.values()]
    .filter((n) => n.parentId === "f")
    .sort((p, q) => (p.orderKey < q.orderKey ? -1 : 1))
    .map((n) => n.id);

describe("dragging a child of an auto layout", () => {
  beforeEach(() => install(AL));

  it("does not write x/y: shows the insertion line and the outline following the pointer", () => {
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    expect(useScene.getState().selection).toEqual(["a"]);
    tool.onPointerMove!(at(170, 30), ctx);

    const scene = useScene.getState().scene!;
    expect(scene.nodes.at("a")).toMatchObject({ x: 0, y: 0 }); // the node did not move
    expect(sync.sent).toHaveLength(0);
    const drop = useScene.getState().layoutDrop;
    expect(drop).not.toBeNull();
    // The outline is a's starting box translated by the pointer displacement.
    expect(drop!.ghost).toMatchObject({ x: 145, y: 5, width: 50, height: 50 });
    expect(drop!.indicator.height).toBe(100); // as tall as the frame
  });

  it("on release it reorders with ONE order_key op and the layout restores the positions", () => {
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    tool.onPointerMove!(at(170, 30), ctx);
    tool.onPointerUp!(at(170, 30), ctx);

    expect(sync.sent).toHaveLength(1);
    const op = sync.sent[0].kind;
    expect(op.case).toBe("setProps");
    expect(op.case === "setProps" && op.value.mask?.paths).toEqual(["order_key"]);
    expect(orderOf()).toEqual(["b", "c", "a"]);
    const n = useScene.getState().scene!.nodes;
    expect([n.at("b").x, n.at("c").x, n.at("a").x]).toEqual([0, 60, 120]);
    expect(useScene.getState().layoutDrop).toBeNull();
    expect(useScene.getState().gesture).toBeNull();
  });

  it("the whole reorder is ONE undo step", () => {
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    tool.onPointerMove!(at(100, 30), ctx);
    tool.onPointerMove!(at(170, 30), ctx);
    tool.onPointerUp!(at(170, 30), ctx);
    expect(orderOf()).toEqual(["b", "c", "a"]);
    useScene.getState().undo();
    expect(orderOf()).toEqual(["a", "b", "c"]);
    expect(useScene.getState().scene!.nodes.at("a").x).toBe(0);
  });

  it("releasing where it was sends nothing and leaves no open gesture", () => {
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    tool.onPointerMove!(at(40, 30), ctx);
    expect(useScene.getState().layoutDrop).not.toBeNull();
    tool.onPointerUp!(at(40, 30), ctx);
    expect(sync.sent).toHaveLength(0);
    expect(useScene.getState().gesture).toBeNull();
    expect(useScene.getState().layoutDrop).toBeNull();
    expect(orderOf()).toEqual(["a", "b", "c"]);
  });

  it("Esc mid-drag cancels everything: no op, preview off", () => {
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    tool.onPointerMove!(at(170, 30), ctx);
    expect(useScene.getState().layoutDrop).not.toBeNull();
    tool.onKeyDown!({ key: "Escape", preventDefault: vi.fn() } as unknown as KeyboardEvent, ctx);
    expect(useScene.getState().layoutDrop).toBeNull();
    expect(useScene.getState().gesture).toBeNull();
    // The pointerup that arrives anyway after Esc must not reorder.
    tool.onPointerUp!(at(170, 30), ctx);
    expect(sync.sent).toHaveLength(0);
    expect(orderOf()).toEqual(["a", "b", "c"]);
  });

  it("a click without movement opens no reorder", () => {
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    tool.onPointerUp!(at(25, 25), ctx);
    expect(sync.sent).toHaveLength(0);
    expect(useScene.getState().layoutDrop).toBeNull();
  });
});

describe("dragging a child of a frame WITHOUT auto layout", () => {
  it("moves with x/y as usual (no reorder)", () => {
    install(null);
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool();
    const ctx = fakeCtx();
    tool.onPointerDown!(at(25, 25), ctx);
    tool.onPointerMove!(at(45, 40), ctx);
    expect(useScene.getState().layoutDrop).toBeNull();
    expect(useScene.getState().scene!.nodes.at("a")).toMatchObject({ x: 20, y: 15 });
    tool.onPointerUp!(at(45, 40), ctx);
    expect(sync.sent).toHaveLength(1);
    expect(sync.sent[0].kind.case).toBe("setProps");
    expect(useScene.getState().scene!.nodes.at("a")).toMatchObject({ x: 20, y: 15 });
  });
});

describe("dragging a free object over an auto layout", () => {
  // Beside the frame, on the page; the pointer takes it by its middle.
  function free(over: Partial<NodeLite> = {}) {
    install(AL);
    const scene = useScene.getState().scene!;
    useScene.getState().setScene({ ...scene, nodes: scene.nodes
      // The row stands in a screen, as rows do.
      .set("s", node("s", "page1", "a0", { kind: "frame", width: 480, height: 290 })).set("f", { ...scene.nodes.at("f"), parentId: "s" })
      .set("x", node("x", "page1", "b0", { x: 500, y: 300, ...over })) });
    const sync = new FakeSync();
    useScene.getState().setSync(sync);
    const tool = createSelectTool(), ctx = fakeCtx();
    const n = useScene.getState().scene!.nodes.at("x");
    tool.onPointerDown!(at(n.x + n.width / 2, n.y + n.height / 2), ctx);
    return { tool, ctx, sync };
  }

  it("says where it would go and enters there, in one undo step", () => {
    const { tool, ctx } = free();
    tool.onPointerMove!(at(300, 200), ctx);
    expect(useScene.getState().layoutDrop).toBeNull();
    tool.onPointerMove!(at(57, 40), ctx);
    expect(useScene.getState().layoutDrop?.indicator).toMatchObject({ x: 54, height: 100 });
    tool.onPointerUp!(at(57, 40), ctx);
    expect(orderOf()).toEqual(["a", "x", "b", "c"]);
    expect(useScene.getState().layoutDrop).toBeNull();
    // The row has made room for it.
    expect(useScene.getState().scene!.nodes.at("x")).toMatchObject({ parentId: "f", x: 60, y: 0 });
    expect(useScene.getState().scene!.nodes.at("b").x).toBe(120);
    useScene.getState().undo();
    expect(orderOf()).toEqual(["a", "b", "c"]);
    expect(useScene.getState().scene!.nodes.at("x")).toMatchObject({ parentId: "page1", x: 500, y: 300 });
  });

  it("stays free with Alt, and when it is too large to fit", () => {
    const alt = free();
    const held = { ...at(57, 40), altKey: true } as PointerEvent;
    alt.tool.onPointerMove!(held, alt.ctx);
    expect(useScene.getState().layoutDrop).toBeNull();
    alt.tool.onPointerUp!(held, alt.ctx);
    expect(orderOf()).toEqual(["a", "b", "c"]);

    for (const over of [{ height: 101 }, { kind: "frame" as const, width: 200, height: 200 }]) {
      const { tool, ctx } = free(over);
      tool.onPointerMove!(at(57, 40), ctx);
      expect(useScene.getState().layoutDrop).toBeNull();
      tool.onPointerUp!(at(57, 40), ctx);
      expect(orderOf()).toEqual(["a", "b", "c"]);
    }
  });
});
