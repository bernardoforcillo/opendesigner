import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { applyOp } from "@/store/applyOp";
import { emptyScene, toPbNode, type NodeLite, type SceneState } from "@/store/types";
import { makeCreateNodeOp, makeUpdatePageOp } from "@/tools/ops";
import { orderKeyBetween } from "@/store/orderKey";
import { zipStore } from "@/export/zip";
import { openZip, readZipText } from "@/export/zipRead";
import { buildIdml, idmlOps, parseIdml, IdmlError } from "@/export/idml";

const base = (over: Partial<NodeLite>): NodeLite => ({ id: "x", parentId: "page1", orderKey: orderKeyBetween(null, null), name: "n", visible: true, opacity: 1, x: 10, y: 20, width: 100, height: 50, rotation: 0, fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over });

function scene(): SceneState {
  let k = orderKeyBetween(null, null);
  const next = () => (k = orderKeyBetween(k, null));
  const nodes: NodeLite[] = [
    base({ id: "r", orderKey: k, name: "Box", strokes: [{ color: { r: 0, g: 0, b: 1, a: 1 }, weight: 3, align: "center" }] }),
    base({ id: "e", orderKey: next(), kind: "ellipse", x: 200, y: 100, width: 60, height: 40, fills: [{ r: 0, g: 1, b: 0, a: 1 }] }),
    base({ id: "t", orderKey: next(), kind: "text", x: 30, y: 200, width: 300, height: 80, fills: [{ r: 0.2, g: 0.4, b: 0.6, a: 1 }], text: { content: "Hello & <world>\nSecond", style: { fontFamily: "Inter", fontSize: 24, fontWeight: "700", lineHeight: 1.5, align: "center", italic: true } } }),
    base({ id: "v", orderKey: next(), kind: "vector", x: 50, y: 150, width: 60, height: 40, vector: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 }, { x: 60, y: 0, inX: -5, inY: 0, outX: 5, outY: 0 }, { x: 30, y: 40, inX: 0, inY: 0, outX: 0, outY: 0 }] }] } }),
  ];
  const s = applyOp(emptyScene("d", "Doc"), makeUpdatePageOp({ id: "page1", name: "Cover", width: 400, height: 600 }));
  return nodes.reduce((acc, n) => applyOp(acc, makeCreateNodeOp(toPbNode(n))), s);
}

describe("IDML", () => {
  it("round-trips pages, shapes, vectors and text through its own importer", async () => {
    const out = buildIdml(scene(), "Doc")!;
    if (process.env.IDML_OUT) writeFileSync(process.env.IDML_OUT, out.bytes);
    expect(out.pages).toBe(1);
    const { pages, notes } = await parseIdml(out.bytes);
    expect(notes).toEqual([]);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ name: "Cover", width: 400, height: 600 });
    const by = (kind: string) => pages[0]!.items.find((i) => i.kind === kind)!;
    expect(by("rect")).toMatchObject({ x: 10, y: 20, width: 100, height: 50, fill: { r: 1, g: 0, b: 0 }, stroke: { weight: 3, color: { b: 1 } } });
    expect(by("ellipse")).toMatchObject({ x: 200, y: 100, width: 60, height: 40 });
    const text = by("text");
    expect(text).toMatchObject({ x: 30, y: 200, width: 300, height: 80 });
    expect(text.text).toMatchObject({ content: "Hello & <world>\nSecond", style: { fontFamily: "Inter", fontSize: 24, fontWeight: "700", italic: true, align: "center" } });
    expect(text.fill!.b).toBeCloseTo(0.6, 2);
    const v = by("vector");
    expect(v.subpaths![0]!.anchors[1]).toMatchObject({ x: 110, y: 150, inX: -5, outX: 5 });
    expect(v.subpaths![0]!.closed).toBe(true);
  });

  it("writes a sheet in points: a page of 400 x 600 is as large in InDesign", async () => {
    const zip = openZip(buildIdml(scene(), "Doc")!.bytes);
    const read = async (dir: string) => (await readZipText(zip, zip.names.find((n) => n.startsWith(dir))!))!;
    expect(await read("Spreads/")).toContain('GeometricBounds="0 0 600 400"');
    expect(await read("Stories/")).toContain('PointSize="24"');
  });

  it("makes a page of each screen of a canvas, as large as the screen", async () => {
    let s = emptyScene("d", "Flow");
    for (const n of [
      base({ id: "two", kind: "frame", name: "Two", x: 500, y: 0, width: 200, height: 400 }),
      base({ id: "one", orderKey: "a1", kind: "frame", name: "One", x: 0, y: 0, width: 400, height: 800 }),
      base({ id: "box", orderKey: "a0", parentId: "two", name: "Box", x: 20, y: 40, width: 100, height: 60 }),
    ]) s = { ...s, nodes: s.nodes.set(n.id, n) };
    const out = buildIdml(s, "t")!;
    expect(out.pages).toBe(2);
    const { pages } = await parseIdml(out.bytes);
    // In points: a pixel is 0.75.
    expect(pages.map((p) => [p.name, p.width, p.height])).toEqual([["One", 300, 600], ["Two", 150, 300]]);
    expect(pages[1]!.items.find((i) => i.name === "Box")).toMatchObject({ x: 15, y: 30, width: 75, height: 45 });
  });

  it("turns an imported file into pages and nodes of the document", async () => {
    const { pages } = await parseIdml(buildIdml(scene(), "Doc")!.bytes);
    const made = idmlOps(emptyScene("n", "n"), pages);
    expect(made.nodes).toBe(4);
    const after = made.ops.reduce(applyOp, emptyScene("n", "n"));
    expect(after.pages.find((p) => p.id === made.pageIds[0])).toMatchObject({ width: 400, height: 600 });
    expect([...after.nodes.values()].map((n) => n.kind).sort()).toEqual(["ellipse", "rect", "text", "vector"]);
  });

  it("reads a facing-pages spread from InDesign, with CMYK swatches and a group", async () => {
    const P = 'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="8.0"';
    const t = (s: string) => new TextEncoder().encode(s);
    const rect = (id: string, name: string, color: string, tf: string, w: number, h: number) => `<Rectangle Self="${id}" Name="${name}" FillColor="Color/${color}" ItemTransform="${tf}"><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray><PathPointType Anchor="0 0" LeftDirection="0 0" RightDirection="0 0"/><PathPointType Anchor="0 ${h}" LeftDirection="0 ${h}" RightDirection="0 ${h}"/><PathPointType Anchor="${w} ${h}" LeftDirection="${w} ${h}" RightDirection="${w} ${h}"/><PathPointType Anchor="${w} 0" LeftDirection="${w} 0" RightDirection="${w} 0"/></PathPointArray></GeometryPathType></PathGeometry></Rectangle>`;
    const spread = `<idPkg:Spread ${P}><Spread Self="s1" PageCount="2" ItemTransform="1 0 0 1 0 0"><Page Self="p1" Name="1" GeometricBounds="0 0 200 100" ItemTransform="1 0 0 1 -100 -100"/><Page Self="p2" Name="2" GeometricBounds="0 0 200 100" ItemTransform="1 0 0 1 0 -100"/><Group Self="g" ItemTransform="1 0 0 1 10 0">${rect("r1", "Left", "Cyan", "1 0 0 1 -80 -50", 60, 30)}</Group>${rect("r2", "Right", "Black", "1 0 0 1 20 -50", 10, 10)}<Image Self="im"/></Spread></idPkg:Spread>`;
    const zip = zipStore([
      { name: "mimetype", data: t("application/vnd.adobe.indesign-idml-package") },
      { name: "designmap.xml", data: t(`<Document ${P}><idPkg:Graphic src="Resources/Graphic.xml"/><idPkg:Spread src="Spreads/Spread_s1.xml"/></Document>`) },
      { name: "Resources/Graphic.xml", data: t(`<idPkg:Graphic ${P}><Color Self="Color/Cyan" Space="CMYK" ColorValue="100 0 0 0"/><Color Self="Color/Black" Space="CMYK" ColorValue="0 0 0 100"/></idPkg:Graphic>`) },
      { name: "Spreads/Spread_s1.xml", data: t(spread) },
    ]);
    const { pages, notes } = await parseIdml(zip);
    expect(pages.map((p) => [p.name, p.width, p.height])).toEqual([["1", 100, 200], ["2", 100, 200]]);
    // the group moves "Left" by 10pt: spread x = -80 + 10 = -70 -> page 1 starts at -100 -> 30pt in
    expect(pages[0]!.items[0]).toMatchObject({ name: "Left", x: 30, y: 50, width: 60, fill: { r: 0, g: 1, b: 1 } });
    expect(pages[1]!.items[0]).toMatchObject({ name: "Right", x: 20, fill: { r: 0, g: 0, b: 0 } });
    expect(notes).toEqual([]);
  });

  it("refuses what is not IDML", async () => {
    await expect(parseIdml(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(IdmlError);
    await expect(parseIdml(zipStore([{ name: "a.txt", data: new Uint8Array([65]) }]))).rejects.toThrow(/not an IDML/);
  });

  it("keeps a frame's background, a star, and turns a node around its centre", async () => {
    let s = applyOp(emptyScene("d", "t"), makeUpdatePageOp({ id: "page1", name: "P", width: 600, height: 400 }));
    for (const n of [
      base({ id: "f", orderKey: "a0", kind: "frame", name: "Screen", x: 100, y: 100, width: 200, height: 100, rotation: 90 }),
      base({ id: "s", orderKey: "a1", kind: "star", name: "Star", points: 5, innerRatio: 0.4, x: 350, y: 80 }),
      base({ id: "z", orderKey: "a2", name: "Empty", fills: [{ r: 0, g: 0, b: 0, a: 0 }] }),
    ]) s = applyOp(s, makeCreateNodeOp(toPbNode(n)));
    const { pages } = await parseIdml(buildIdml(s, "t")!.bytes);
    const [screen, star, empty] = pages[0]!.items;
    expect(screen).toMatchObject({ kind: "rect", fill: { r: 1 } });
    expect([screen!.x, screen!.y, screen!.width, screen!.height].map(Math.round)).toEqual([150, 50, 100, 200]);
    expect(star!.subpaths![0]!.anchors).toHaveLength(10);
    expect(empty!.fill).toBeUndefined();
  });

  it("keeps a word in bold and in colour", async () => {
    const style = { fontFamily: "Inter", fontSize: 20, fontWeight: "400", lineHeight: 1.2, align: "left" as const };
    const s = emptyScene("d", "t");
    s.nodes = s.nodes.set("t", base({ id: "t", kind: "text", text: { content: "a bold word", style, rich: { paragraphs: [], runs: [{ start: 2, end: 6, style: { ...style, fontWeight: "700", color: { r: 1, g: 0, b: 0, a: 1 } } }] } } }));
    const zip = openZip(buildIdml(s, "t")!.bytes);
    const story = (await readZipText(zip, zip.names.find((n) => n.startsWith("Stories/"))!))!;
    expect(story).toMatch(/FillColor="Color\/rgb_255_0_0" PointSize="15" FontStyle="Bold"[^>]*>(?:<Properties>.*?<\/Properties>)?<Content>bold</);
    expect((await parseIdml(buildIdml(s, "t")!.bytes)).pages[0]!.items[0]!.text!.content).toBe("a bold word");
  });

  it("reports what it leaves out", () => {
    const s = applyOp(scene(), makeCreateNodeOp(toPbNode(base({ id: "g", orderKey: "zzzz", kind: "image", image: { assetHash: "a".repeat(64), originalName: "", pixelWidth: 1, pixelHeight: 1 } }))));
    expect(buildIdml(s, "d")!.skipped).toContain("missing images");
    const webp = new Map([["a".repeat(64), { bytes: new Uint8Array([1]), mime: "image/webp" }]]);
    expect(buildIdml(s, "d", undefined, webp)!.skipped).toContain("images that are not PNG or JPEG");
  });

  it("puts the photo that fills a shape in it, cropped or fitted", async () => {
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const hash = "c".repeat(64);
    const photo = (id: string, kind: "rect" | "ellipse", mode: "fill" | "fit" | "tile") => base({ id, kind, width: 200, height: 100, fills: [{ r: 0, g: 0, b: 0, a: 1, image: { assetHash: hash, mode } }] });
    const make = (...nodes: ReturnType<typeof photo>[]) => {
      const s = emptyScene("d", "t");
      for (const n of nodes) s.nodes = s.nodes.set(n.id, n);
      return buildIdml(s, "d", undefined, new Map([[hash, { bytes: png, mime: "image/png" }]]))!;
    };
    const out = make(photo("crop", "rect", "fill"), photo("whole", "ellipse", "fit"));
    const zip = openZip(out.bytes);
    const spread = (await readZipText(zip, zip.names.find((n) => n.startsWith("Spreads/"))!))!;
    // A square of 1 px on 200 x 100 px (150 x 75 pt): 150 pt and up by a half of what hangs out, or 75 pt and in the middle.
    expect([...spread.matchAll(/<Image [^>]*ItemTransform="([^"]*)"/g)].map((m) => m[1])).toEqual(["150 0 0 150 0 -37.5", "75 0 0 75 37.5 0"]);
    expect(spread).toMatch(/<Oval [^>]*ContentType="GraphicType"/);
    expect(out.skipped).toEqual([]);
    expect(make(photo("t", "rect", "tile")).skipped).toEqual(["photos repeated as a pattern"]);
  });

  it("embeds a PNG image as a placed picture", async () => {
    const hash = "a".repeat(64);
    const s = applyOp(scene(), makeCreateNodeOp(toPbNode(base({ id: "g", orderKey: "zzzz", kind: "image", width: 200, height: 100, image: { assetHash: hash, originalName: "p.png", pixelWidth: 100, pixelHeight: 50 } }))));
    const out = buildIdml(s, "d", undefined, new Map([[hash, { bytes: new Uint8Array([1, 2, 3]), mime: "image/png" }]]))!;
    expect(out.skipped).not.toContain("missing images");
    const zip = openZip(out.bytes);
    const spread = (await Promise.all(zip.names.map(async (n) => (n.startsWith("Spreads/") ? readZipText(zip, n) : "")))).join("");
    expect(spread).toContain('ContentType="GraphicType"');
    expect(spread).toContain("<![CDATA[AQID]]>");
    expect(spread).toContain('LinkResourceURI="file:p.png"');
    expect(spread).toContain('ItemTransform="2 0 0 2 0 0"');
  });
});
