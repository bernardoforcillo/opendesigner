import { pointsPerUnit } from "@/store/docSettings";
import { rotatedAabb } from "@/canvas/transform";
import { unionBounds, type Bounds } from "@/canvas/geometry";
import { topLevelScreens } from "@/flow/screens";
import { linkAround, META_ALT } from "@/store/webLink";
import type { MessageKey } from "@/i18n";
import { simpleNodes } from "@/export/region";
import { anchorPoint, inHandlePoint, outHandlePoint } from "@/store/vectorGeometry";
import type { ArrowHeadLite, FillLite, NodeLite, PageLite, SceneState, TextStyleLite } from "@/store/types";
import { isBold, isSmallCapsStyle, listGap, scriptOf, textParagraphs } from "@/export/textRuns";
import { xmlEscape } from "@/export/epub";
import { imageSizeOf } from "@/svg/importSvg";
import { zipStore, type ZipEntry } from "@/export/zip";

// PPTX (PowerPoint, OOXML): one slide per page, in the page's own size; on a page without one, a slide per screen (`slidesOf`). What is written: rectangles (with rounded corners) and
// the backgrounds of frames, ellipses, vectors, stars, polygons and arcs (as custom geometry), arrowheads, text boxes (a paragraph per line of the story with its lists and spacing, and
// each run's font, size, weight, italic, colour and decorations), and PNG/JPEG images, also as the fill of a shape; solid and two-stop linear gradient fills, strokes, opacity and rotation. What is NOT: other
// image types, effects (shadows, blurs), masks, auto layout, master pages (their content is drawn on each slide), and fonts are named, not embedded. Checked by reading the file back with python-pptx and by
// rendering it with LibreOffice; not opened in PowerPoint itself.

export interface PptxImage { bytes: Uint8Array; mime: string }

// Points per document unit in the deck being written: 1 on a sheet, a CSS pixel on a page without a size (`buildPptx` sets it).
let unit = 0.75;
const EMU_PER_POINT = 12700;
const emu = (v: number) => Math.round(v * unit * EMU_PER_POINT);
/** The longest side PowerPoint takes: 56 inches. */
const MAX_SIDE = 56 * 72;
const enc = new TextEncoder();
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const hex2 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0").toUpperCase();
const rgb = (c: { r: number; g: number; b: number }) => `${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
const clr = (c: { r: number; g: number; b: number; a: number }, extraAlpha = 1) => {
  const a = c.a * extraAlpha;
  return `<a:srgbClr val="${rgb(c)}">${a < 1 ? `<a:alpha val="${Math.round(a * 100000)}"/>` : ""}</a:srgbClr>`;
};

function fillXml(f: FillLite | undefined, opacity: number): string {
  if (!f) return "<a:noFill/>";
  if (f.gradient && f.gradient.kind === "linear" && f.gradient.stops.length >= 2) {
    const g = f.gradient;
    const ang = Math.round(((Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180) / Math.PI + 360) % 360 * 60000);
    return `<a:gradFill rotWithShape="1"><a:gsLst>${g.stops.map((s) => `<a:gs pos="${Math.round(Math.max(0, Math.min(1, s.position)) * 100000)}">${clr(s.color, opacity)}</a:gs>`).join("")}</a:gsLst><a:lin ang="${ang}" scaled="0"/></a:gradFill>`;
  }
  return `<a:solidFill>${clr(f, opacity)}</a:solidFill>`;
}

function lineXml(n: NodeLite): string {
  const s = n.strokes.find((st) => st.weight > 0);
  if (!s) return "<a:ln><a:noFill/></a:ln>";
  return `<a:ln w="${emu(s.weight)}"><a:solidFill>${clr(s.color, n.opacity)}</a:solidFill>${head("headEnd", s.startCap)}${head("tailEnd", s.endCap)}</a:ln>`;
}

// PowerPoint's own arrowheads; it has no square one.
const HEADS = { triangle: "triangle", arrow: "arrow", diamond: "diamond", circle: "oval", square: "diamond" } as const;
const head = (tag: string, cap: ArrowHeadLite | undefined) => (cap ? `<a:${tag} type="${HEADS[cap]}"/>` : "");

interface Ctx { nodes: SceneState["nodes"]; images: ReadonlyMap<string, PptxImage>; media: Map<string, { name: string; img: PptxImage }>; rels: { id: string; target: string; type: string; external?: boolean }[]; nextId: number; skipped: Set<MessageKey> }

function geom(n: NodeLite): { xfrm: string; geometry: string } | null {
  const rot = n.rotation ? ` rot="${Math.round((((n.rotation % 360) + 360) % 360) * 60000)}"` : "";
  const xfrm = `<a:xfrm${rot}><a:off x="${emu(n.x)}" y="${emu(n.y)}"/><a:ext cx="${Math.max(1, emu(n.width))}" cy="${Math.max(1, emu(n.height))}"/></a:xfrm>`;
  if (n.kind === "ellipse") return { xfrm, geometry: '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>' };
  if (n.kind === "vector" && n.vector) {
    const pt = (p: { x: number; y: number }) => `<a:pt x="${emu(p.x - n.x)}" y="${emu(p.y - n.y)}"/>`;
    let path = "";
    for (const sp of n.vector.subpaths) {
      if (sp.anchors.length < 2) continue;
      path += `<a:moveTo>${pt(anchorPoint(n, sp.anchors[0]!))}</a:moveTo>`;
      const segs = sp.closed ? sp.anchors.length : sp.anchors.length - 1;
      for (let i = 0; i < segs; i++) {
        const a = sp.anchors[i]!, b = sp.anchors[(i + 1) % sp.anchors.length]!;
        path += `<a:cubicBezTo>${pt(outHandlePoint(n, a))}${pt(inHandlePoint(n, b))}${pt(anchorPoint(n, b))}</a:cubicBezTo>`;
      }
      if (sp.closed) path += "<a:close/>";
    }
    if (path === "") return null;
    return { xfrm, geometry: `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${Math.max(1, emu(n.width))}" h="${Math.max(1, emu(n.height))}">${path}</a:path></a:pathLst></a:custGeom>` };
  }
  if (n.cornerRadius > 0) {
    const adj = Math.round(Math.min(50000, (n.cornerRadius / Math.max(1, Math.min(n.width, n.height))) * 100000));
    return { xfrm, geometry: `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>` };
  }
  return { xfrm, geometry: '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' };
}

/** Puts a picture in the package, once, and gives the slide's reference to it. */
function embed(hash: string, img: PptxImage, c: Ctx): string {
  let m = c.media.get(hash);
  if (!m) { m = { name: `image${c.media.size + 1}.${img.mime === "image/png" ? "png" : "jpg"}`, img }; c.media.set(hash, m); }
  const rid = `rId${c.rels.length + 2}`;
  c.rels.push({ id: rid, target: `../media/${m.name}`, type: "image" });
  return rid;
}

// A PHOTO THAT FILLS A SHAPE, cropped to it or fitted in it as on the canvas; null when it cannot be carried.
function photoFill(n: NodeLite, c: Ctx): string | null {
  const f = n.fills[0]?.image;
  const img = f && c.images.get(f.assetHash);
  if (!f || !img || (img.mime !== "image/png" && img.mime !== "image/jpeg")) return null;
  const size = imageSizeOf(img.bytes);
  if (!size || !(size.width > 0) || !(size.height > 0)) return null;
  const blip = `<a:blip r:embed="${embed(f.assetHash, img, c)}">${n.opacity < 1 ? `<a:alphaModFix amt="${Math.round(n.opacity * 100000)}"/>` : ""}</a:blip>`;
  if (f.mode === "tile") return `<a:blipFill rotWithShape="1">${blip}<a:srcRect/><a:tile tx="0" ty="0" sx="100000" sy="100000" flip="none" algn="tl"/></a:blipFill>`;
  // How much wider (or taller) than the shape the picture is, at the scale that covers it or fits it.
  const sx = n.width / size.width, sy = n.height / size.height;
  const k = f.mode === "fit" ? Math.min(sx, sy) : Math.max(sx, sy);
  const over = (shown: number, box: number, whole: number) => Math.round(((shown - box) / 2 / whole) * 100000);
  const w = size.width * k, h = size.height * k;
  const side = (x: number, y: number) => (x || y ? ` l="${x}" t="${y}" r="${x}" b="${y}"` : "");
  return f.mode === "fit"
    ? `<a:blipFill rotWithShape="1">${blip}<a:srcRect/><a:stretch><a:fillRect${side(-over(w, n.width, n.width), -over(h, n.height, n.height))}/></a:stretch></a:blipFill>`
    : `<a:blipFill rotWithShape="1">${blip}<a:srcRect${side(over(w, n.width, w), over(h, n.height, h))}/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`;
}

/** Who a shape is: its name, what it shows (for a screen reader) and where a click on it leads. */
function identity(n: NodeLite, id: number, c: Ctx): string {
  const alt = n.meta?.[META_ALT]?.trim(), link = linkAround(c.nodes, n);
  const at = `id="${id}" name="${xmlEscape(n.name || `Shape ${id}`)}"${alt ? ` descr="${xmlEscape(alt)}"` : ""}`;
  if (!link) return `<p:cNvPr ${at}/>`;
  const rid = `rId${c.rels.length + 2}`;
  c.rels.push({ id: rid, target: link, type: "hyperlink", external: true });
  return `<p:cNvPr ${at}><a:hlinkClick r:id="${rid}"/></p:cNvPr>`;
}

function shapeXml(n: NodeLite, c: Ctx): string {
  const id = c.nextId++;
  if (n.kind === "image") {
    const hash = n.image?.assetHash ?? "";
    const img = c.images.get(hash);
    if (!img || (img.mime !== "image/png" && img.mime !== "image/jpeg")) { c.skipped.add(img ? "images that are not PNG or JPEG" : "missing images"); return ""; }
    const rid = embed(hash, img, c);
    const g = geom({ ...n, kind: "rect", cornerRadius: 0 })!;
    return `<p:pic><p:nvPicPr>${identity(n, id, c)}<p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${g.xfrm}${g.geometry}</p:spPr></p:pic>`;
  }
  const g = geom(n);
  if (!g) return "";
  if (n.kind === "text" && n.text) {
    const st = n.text.style;
    const color = n.fills[0] ?? { r: 0, g: 0, b: 0, a: 1 };
    const align = (s: TextStyleLite) => (s.align === "center" ? "ctr" : s.align === "right" ? "r" : s.align === "justify" ? "just" : "l");
    const size = (s: TextStyleLite) => Math.max(100, Math.round(s.fontSize * unit * 100));
    const rPr = (s: TextStyleLite) => {
      const script = scriptOf(s);
      const at = [
        `sz="${size(s)}"`, isBold(s) ? 'b="1"' : "", s.italic ? 'i="1"' : "", s.underline ? 'u="sng"' : "", s.strikethrough ? 'strike="sngStrike"' : "",
        isSmallCapsStyle(s) ? 'cap="small"' : "", script ? `baseline="${script === "super" ? 30000 : -25000}"` : "", s.letterSpacing ? `spc="${Math.round(s.letterSpacing * unit * 100)}"` : "",
      ].filter(Boolean).join(" ");
      return `<a:rPr lang="en-US" ${at} dirty="0"><a:solidFill>${clr(s.color ?? color, n.opacity)}</a:solidFill>${s.fontFamily ? `<a:latin typeface="${xmlEscape(s.fontFamily)}"/>` : ""}</a:rPr>`;
    };
    const paras = textParagraphs(n).map((p) => {
      const left = p.indentLeft + (p.list ? listGap(p.style) : 0), first = p.list ? -listGap(p.style) : p.indentFirst;
      const at = `algn="${align(p.style)}"${left ? ` marL="${emu(left)}"` : ""}${first ? ` indent="${emu(first)}"` : ""}`;
      const space = (tag: string, v: number) => (v > 0 ? `<a:${tag}><a:spcPts val="${Math.round(v * unit * 100)}"/></a:${tag}>` : "");
      const mark = p.list?.kind === "bullet" ? `<a:buChar char="${xmlEscape(p.list.sign)}"/>` : p.list ? `<a:buAutoNum type="arabicPeriod" startAt="${p.list.value}"/>` : "";
      const pPr = `<a:pPr ${at}>${p.style.lineHeight ? `<a:lnSpc><a:spcPct val="${Math.round(p.style.lineHeight * 100000)}"/></a:lnSpc>` : ""}${space("spcBef", p.spaceBefore)}${space("spcAft", p.spaceAfter)}${mark}</a:pPr>`;
      return `<a:p>${pPr}${p.pieces.length === 0 ? `<a:endParaRPr lang="en-US" sz="${size(p.style)}"/>` : p.pieces.map((r) => `<a:r>${rPr(r.style)}<a:t>${xmlEscape(r.text)}</a:t></a:r>`).join("")}</a:p>`;
    });
    const pad = emu(Math.max(0, st.inset ?? 0));
    const anchor = st.verticalAlign === "middle" ? ' anchor="ctr"' : st.verticalAlign === "bottom" ? ' anchor="b"' : "";
    return `<p:sp><p:nvSpPr>${identity(n, id, c)}<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${g.xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${pad}" tIns="${pad}" rIns="${pad}" bIns="${pad}"${anchor}><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras.join("")}</p:txBody></p:sp>`;
  }
  if (n.kind !== "rect" && n.kind !== "ellipse" && n.kind !== "vector") return "";
  const photo = photoFill(n, c);
  if (!photo && n.fills[0]?.image) c.skipped.add("photos used as a fill");
  return `<p:sp><p:nvSpPr>${identity(n, id, c)}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${g.xfrm}${g.geometry}${photo ? photo : n.vector && !n.fills.length ? "<a:noFill/>" : fillXml(n.fills.find((f) => !f.image) ?? n.fills[0], n.opacity)}${lineXml(n)}</p:spPr></p:sp>`;
}

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list: { id: string; type: string; target: string; external?: boolean }[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${r.type.startsWith("http") ? r.type : `${REL}/${r.type}`}" Target="${xmlEscape(r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

export interface PptxResult { bytes: Uint8Array; slides: number; skipped: MessageKey[] }

interface Slide { name: string; nodes: NodeLite[]; x: number; y: number; width: number; height: number; points: number; screen?: boolean }

const middle = (n: NodeLite) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

// The screens as one reads them: row by row, and in a row from the left.
function inReadingOrder(screens: readonly NodeLite[]): NodeLite[] {
  const rows: { top: number; height: number; screens: NodeLite[] }[] = [];
  for (const s of [...screens].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && s.y < row.top + row.height / 2) row.screens.push(s);
    else rows.push({ top: s.y, height: s.height, screens: [s] });
  }
  return rows.flatMap((r) => r.screens.sort((a, b) => a.x - b.x));
}

// What a page becomes. A sheet is a slide. On a canvas without a size each screen is one, with what lies on it, and what is
// beside the screens (all of it, when there are none) goes together on a last one.
function slidesOf(scene: SceneState, page: PageLite, skipped: Set<MessageKey>): Slide[] {
  const nodes = simpleNodes(scene, page.id, skipped), points = pointsPerUnit(page);
  if (points === 1) return [{ name: page.name, nodes, x: 0, y: 0, width: page.width!, height: page.height!, points }];
  const screens = inReadingOrder(topLevelScreens(scene, page.id).filter((s) => s.visible));
  const of = new Map<string, NodeLite[]>(screens.map((s) => [s.id, []]));
  const loose: NodeLite[] = [];
  for (const n of nodes) {
    let root = n.id;
    while (!of.has(root) && scene.nodes.has(root)) root = scene.nodes.get(root)!.parentId;
    const c = middle(n);
    const under = of.has(root) ? root : [...screens].reverse().find((s) => c.x >= s.x && c.x <= s.x + s.width && c.y >= s.y && c.y <= s.y + s.height)?.id;
    (under === undefined ? loose : of.get(under)!).push(n);
  }
  const slides = screens.map((s): Slide => ({ name: s.name || page.name, nodes: of.get(s.id)!, x: s.x, y: s.y, width: s.width, height: s.height, points, screen: true }));
  const b: Bounds | null = unionBounds(loose.map((n) => rotatedAabb(n, n.rotation)));
  if (b) slides.push({ name: page.name, nodes: loose, x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height), points });
  return slides;
}

/** The deck. `images` holds the bytes of each image asset by hash. A document with nothing in it has one slide of `fallback` size, in pixels. */
export function buildPptx(scene: SceneState, images: ReadonlyMap<string, PptxImage>, title: string, fallback = { width: 960, height: 540 }): PptxResult | null {
  const pages = scene.pages.filter((p) => !p.isMaster);
  if (pages.length === 0) return null;
  const media = new Map<string, { name: string; img: PptxImage }>();
  const skipped = new Set<MessageKey>();
  const slides = pages.flatMap((page) => slidesOf(scene, page, skipped));
  if (slides.length === 0) slides.push({ name: pages[0]!.name, nodes: [], x: 0, y: 0, ...fallback, points: 0.75 });
  // A deck has one size: the sheet it begins with, or the one every screen fits in. A slide of another size is put in its
  // middle, smaller when it has to be.
  const first = slides[0]!;
  const like = first.points === 1 ? [first] : slides.some((s) => s.screen) ? slides.filter((s) => s.screen) : [first, { ...fallback, points: 0.75 }];
  const deck = { width: Math.max(...like.map((s) => s.width * s.points)), height: Math.max(...like.map((s) => s.height * s.points)) };
  const shrink = Math.min(1, MAX_SIDE / Math.max(deck.width, deck.height));
  const slideFiles: ZipEntry[] = [];
  slides.forEach((slide, i) => {
    const ctx: Ctx = { nodes: scene.nodes, images, media, rels: [{ id: "rId1", target: "../slideLayouts/slideLayout1.xml", type: "slideLayout" }], nextId: 2, skipped };
    const scale = Math.min(slide.points, deck.width / slide.width, deck.height / slide.height);
    const dx = (deck.width / scale - slide.width) / 2 - slide.x, dy = (deck.height / scale - slide.height) / 2 - slide.y;
    unit = scale * shrink;
    const shapes = slide.nodes.map((n) => shapeXml({ ...n, x: n.x + dx, y: n.y + dy }, ctx)).join("");
    slideFiles.push(
      { name: `ppt/slides/slide${i + 1}.xml`, data: enc.encode(`${XML}<p:sld ${NS}><p:cSld name="${xmlEscape(slide.name)}"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`) },
      { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: enc.encode(rels(ctx.rels)) },
    );
  });
  unit = shrink;
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: enc.encode(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`) },
    { name: "_rels/.rels", data: enc.encode(rels([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }, { id: "rId2", type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", target: "docProps/core.xml" }])) },
    { name: "docProps/core.xml", data: enc.encode(`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEscape(title)}</dc:title></cp:coreProperties>`) },
    { name: "ppt/presentation.xml", data: enc.encode(`${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(deck.width)}" cy="${emu(deck.height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`) },
    { name: "ppt/_rels/presentation.xml.rels", data: enc.encode(rels([{ id: "rId1", type: "slideMaster", target: "slideMasters/slideMaster1.xml" }, ...slides.map((_, i) => ({ id: `rId${i + 2}`, type: "slide", target: `slides/slide${i + 1}.xml` })), { id: `rId${slides.length + 2}`, type: "theme", target: "theme/theme1.xml" }])) },
    { name: "ppt/slideMasters/slideMaster1.xml", data: enc.encode(`${XML}<p:sldMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`) },
    { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: enc.encode(rels([{ id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" }, { id: "rId2", type: "theme", target: "../theme/theme1.xml" }])) },
    { name: "ppt/slideLayouts/slideLayout1.xml", data: enc.encode(`${XML}<p:sldLayout ${NS} type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`) },
    { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: enc.encode(rels([{ id: "rId1", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" }])) },
    { name: "ppt/theme/theme1.xml", data: enc.encode(THEME) },
    ...slideFiles,
    ...[...media.values()].map((m) => ({ name: `ppt/media/${m.name}`, data: m.img.bytes })),
  ];
  return { bytes: zipStore(entries), slides: slides.length, skipped: [...skipped] };
}
