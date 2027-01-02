import { afterEach, describe, expect, it } from "vitest";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";
import { backgroundOps, effectivePpi, fitImageOps, imageLinks, ppiStatus, relinkImage } from "@/tools/imageLinks";

const image = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: "a" + id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 144, height: 72, rotation: 0,
  fills: [], strokes: [], kind: "image", cornerRadius: 0, clipsContent: false,
  image: { assetHash: "a".repeat(64), originalName: "photo.jpg", pixelWidth: 1200, pixelHeight: 600 }, ...over,
});
const scene = (nodes: NodeLite[], pages = [{ id: "page1", name: "One", width: 595, height: 842 }, { id: "page2", name: "Two", width: 595, height: 842 }]): SceneState =>
  nodes.reduce((s, n) => ({ ...s, nodes: s.nodes.set(n.id, n) }), { ...emptyScene("d", "d"), pages });
const run = (s: SceneState, ops: Parameters<typeof applyOp>[1][]) => ops.reduce(applyOp, s);

describe("image links", () => {
  it("computes the effective resolution at the size placed (72 units to the inch)", () => {
    expect(effectivePpi(image("a"))).toBe(600); // 1200 px over 144 units = 2 inches
    expect(effectivePpi(image("a", { width: 1200 }))).toBe(72);
    expect(effectivePpi(image("a", { image: { assetHash: "a".repeat(64) } }))).toBeNull();
    expect(ppiStatus(72)).toBe("low");
    expect(ppiStatus(300)).toBe("ok");
    expect(ppiStatus(null)).toBe("unknown");
  });

  it("counts 96 units to the inch on a page without a size", () => {
    const s = scene([image("a", { width: 1200 })], [{ id: "page1", name: "Canvas" }] as never);
    expect(imageLinks(s)[0]!.ppi).toBe(96);
    expect(run(s, fitImageOps(s, ["a"], "print")).nodes.get("a")).toMatchObject({ width: 384, height: 192 }); // 4 inches
  });

  it("lists the images in document order with their link", () => {
    const s = scene([image("b", { parentId: "page2" }), image("a", { y: 50 }), image("c", { y: 10 }), { ...image("m"), fromMaster: true }]);
    expect(imageLinks(s).map((l) => [l.id, l.pageId])).toEqual([["c", "page1"], ["a", "page1"], ["b", "page2"]]);
    expect(imageLinks(s)[0]).toMatchObject({ originalName: "photo.jpg", pixelWidth: 1200, ppi: 600 });
  });

  it("fits an image from its pixel size", () => {
    const s = scene([image("a", { height: 10 })]);
    expect(run(s, fitImageOps(s, ["a"], "proportions")).nodes.get("a")).toMatchObject({ width: 144, height: 72 });
    expect(run(s, fitImageOps(s, ["a"], "actual")).nodes.get("a")).toMatchObject({ width: 1200, height: 600 });
    expect(run(s, fitImageOps(s, ["a"], "print")).nodes.get("a")).toMatchObject({ width: 288, height: 144 });
    const same = scene([image("a")]);
    expect(fitImageOps(same, ["a"], "proportions")).toEqual([]);
    expect(fitImageOps(scene([image("a", { image: { assetHash: "a".repeat(64) } })]), ["a"], "actual")).toEqual([]);
  });
});

describe("backgroundOps", () => {
  const post = (over: Partial<NodeLite> = {}) => image("post", { kind: "frame", image: undefined, width: 1000, height: 1000, clipsContent: true, ...over });
  const order = (s: SceneState, parent: string) => childrenOf(s, parent).map((n) => n.id);

  it("covers the post in its own shape, in the middle, under the words", () => {
    const s = scene([post(), image("t", { parentId: "post", kind: "text" }), image("z", { parentId: "post", x: 9, y: 9, rotation: 5 })]);
    const done = run(s, backgroundOps(s, "z"));
    expect(done.nodes.get("z")).toMatchObject({ x: -500, y: 0, width: 2000, height: 1000, rotation: 0 });
    expect(order(done, "post")).toEqual(["z", "t"]);
    expect(backgroundOps(done, "z")).toEqual([]);
  });

  it("goes over the sheet's ground, as far as the bleed", () => {
    const s = scene([image("g", { kind: "rect", x: -10, y: -10, width: 420, height: 220 }), image("t", { kind: "text" }), image("z")], [{ id: "page1", name: "One", width: 400, height: 200, bleed: 10 }] as never);
    const done = run(s, backgroundOps(s, "z"));
    expect(done.nodes.get("z")).toMatchObject({ x: -20, y: -10, width: 440, height: 220 });
    expect(order(done, "page1")).toEqual(["g", "z", "t"]);
  });

  it("has nothing to offer on the open canvas, in an auto layout, or where what sticks out would show", () => {
    const open = scene([image("z")], [{ id: "page1", name: "Canvas" }] as never);
    expect(backgroundOps(open, "z")).toEqual([]);
    const loose = scene([post({ clipsContent: false }), image("z", { parentId: "post" })]);
    expect(backgroundOps(loose, "z")).toEqual([]);
  });
});

describe("relinkImage", () => {
  afterEach(() => useScene.setState({ notice: null }));
  class FakeSync { submit(op: Parameters<typeof applyOp>[1]) { useScene.getState().applyPending(op); useScene.getState().apply(op); } }
  const install = (s: SceneState) => {
    useScene.getState().setScene(s);
    useScene.getState().setSync(new FakeSync() as never);
    useScene.setState({ gesture: null, undoStack: [], redoStack: [] });
  };
  const deps = { measure: async () => ({ width: 800, height: 200 }), upload: async () => ({ hash: "c".repeat(64) }) } as never;

  it("replaces the source in one gesture, keeping the width and taking the new shape", async () => {
    install(scene([image("a")]));
    const file = new File(["x"], "new.png", { type: "image/png" });
    expect(await relinkImage("a", file, deps)).toBe(true);
    const n = useScene.getState().scene!.nodes.get("a")!;
    expect(n.image).toMatchObject({ assetHash: "c".repeat(64), originalName: "new.png", pixelWidth: 800, pixelHeight: 200 });
    expect(n).toMatchObject({ width: 144, height: 36 });
    useScene.getState().undo();
    expect(useScene.getState().scene!.nodes.get("a")).toMatchObject({ image: { originalName: "photo.jpg" }, height: 72 });
  });

  it("changes the picture a shape is painted with, and leaves the shape as it is", async () => {
    const fills = [{ r: 0.8, g: 0.8, b: 0.8, a: 1, image: { assetHash: "a".repeat(64), mode: "fit" as const } }];
    install(scene([image("a", { kind: "rect", image: undefined, cornerRadius: 30, fills }), image("b", { kind: "rect", image: undefined })]));
    const file = new File(["x"], "new.png", { type: "image/png" });
    expect(await relinkImage("a", file, deps)).toBe(true);
    expect(useScene.getState().scene!.nodes.get("a")).toMatchObject({ width: 144, height: 72, cornerRadius: 30, fills: [{ image: { assetHash: "c".repeat(64), mode: "fit" } }] });
    expect(await relinkImage("b", file, deps)).toBe(false);
  });

  it("renames a layer still called after its old file, and keeps a name somebody gave", async () => {
    install(scene([image("a", { name: "photo.jpg" }), image("b", { name: "Hero" })]));
    const file = new File(["x"], "new.png", { type: "image/png" });
    await relinkImage("a", file, deps);
    await relinkImage("b", file, deps);
    const name = (id: string) => useScene.getState().scene!.nodes.get(id)!.name;
    expect([name("a"), name("b")]).toEqual(["new.png", "Hero"]);
  });

  it("takes away what the previous file was refused for", async () => {
    install(scene([image("a")]));
    await relinkImage("a", new File(["x"], "doc.pdf", { type: "application/pdf" }), deps);
    expect(useScene.getState().notice).not.toBeNull();
    await relinkImage("a", new File(["x"], "new.png", { type: "image/png" }), deps);
    expect(useScene.getState().notice).toBeNull();
  });

  it("refuses a file that is not an image, and reports upload failures", async () => {
    install(scene([image("a")]));
    expect(await relinkImage("a", new File(["x"], "doc.pdf", { type: "application/pdf" }), deps)).toBe(false);
    expect(useScene.getState().notice).toMatch(/not an image/);
    const failing = { measure: async () => ({ width: 1, height: 1 }), upload: async () => { throw new Error("offline"); } } as never;
    expect(await relinkImage("a", new File(["x"], "a.png", { type: "image/png" }), failing)).toBe(false);
    expect(useScene.getState().notice).toMatch(/offline/);
  });
});
