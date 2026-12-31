import { linkedBy, linkOf, META_ALT } from "@/store/webLink";
import type { EffectLite, FillLite, GradientLite, NodeLite, TextStyleLite } from "@/store/types";
import { gradientBitmap } from "@/renderer/gradientBitmap";
import { commandsToD, outlineCommands } from "@/renderer/shapeGeometry";
import { strokeHeads } from "@/renderer/arrowheads";
import { solidOf, strokeReach } from "@/renderer/opacityGroup";
import { strokeInk } from "@/renderer/strokeInk";
import type { Bounds } from "@/canvas/geometry";
import { firstBlur, firstShadow, resolvedFill } from "@/renderer/canvasRenderer";
import { cssFeatureSettings, cssVariationSettings, fontFamilyOf, fontFeaturesOf, fontSizeOf, fontWeightOf, mainFamily, paragraphDecorations, piecesOfSegment, placeTextLines, stretchOf } from "@/renderer/text";
import { nearestWeight } from "@/renderer/ck/canvaskit";
import { BUILTIN_FAMILY } from "@/export/printPdf";
import type { MeasureText } from "@/renderer/text";
import { directionOf } from "@/renderer/textIntl";
import { hasRealStroke, vectorStyleOf } from "@/renderer/vectorStyle";
import { subPathsToD } from "@/svg/pathData";
import { meshBitmap } from "@/renderer/mesh";
import { encodePng, pngDataUri } from "@/export/rawPng";
import { FX_TILE, overlayEffects, overlayTile, progressiveBlur, tileUnit, withExpandedGlass } from "@/renderer/effectsFx";

// SVG EXPORT — markup from the NODES.
//
// Pure function: nodes in, text out. No DOM, no canvas, no
// camera. It is the reason the correctness of the SVG export is verifiable on
// paper, while that of the PNG requires pixels.
//
// Text comes out as a REAL <text> and not as a path: text converted to
// a path is no longer selectable, editable or searchable in any
// downstream tool, and the only advantage (independence from the installed font)
// is not worth that loss in a design editor.

// The text measure is a PARAMETER and not an internal detail because measuring
// glyphs requires a 2D context: in production it comes from a canvas (see
// export/exportScene.ts), so the SVG's wrapping is EXACTLY the
// canvas's; in tests a fake, deterministic measure comes in. The type lives in
// renderer/text.ts (it shares it with export/region.ts) and is re-exported from here
// because it is part of nodesToSvg's signature.
export type { MeasureText };

// Decimal digits kept in the markup. 3 is amply below a pixel at every
// reasonable scale, and removes floating-point tails
// (0.1 + 0.2 must not end up in the file as 0.30000000000000004).
const DECIMALS = 3;

function fmt(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const p = 10 ** DECIMALS;
  // + 0 normalizes negative zero: Math.round(-0.0001 * p) / p is -0, and
  // String(-0) is "-0", which is valid but is noise in a text file.
  return String(Math.round(v * p) / p + 0);
}

// The five characters that cannot appear as themselves in XML. They are
// escaped in attributes too and not only in content: `font-family` comes
// from the model, so from a string the user can write.
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function channel(v: number): number {
  // The clamp is not needed for the model's values (RGBA float 0..1) but protects
  // the FILE: an out-of-range rgb() is invalid markup, and a document that does not
  // open is worse than an approximated color.
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
}

interface Attr { name: string; value: string }

function attrs(list: readonly (Attr | null)[]): string {
  return list
    .filter((a): a is Attr => a !== null)
    .map((a) => ` ${a.name}="${a.value}"`)
    .join("");
}

function attr(name: string, value: string | number): Attr {
  return { name, value: typeof value === "number" ? fmt(value) : esc(value) };
}

// A node's fill attributes: color, tint alpha and node
// opacity.
//
// They are THREE distinct things and stay distinct, as in the model and in the
// canvas: `fill-opacity` is the tint's alpha and `opacity` is the node's, and
// the viewer multiplies them exactly as ctx multiplies globalAlpha
// by fillStyle's alpha. The two opacities are omitted when they are 1, which is
// their default value in SVG: neutral attributes on every element are just
// noise in a file someone will read.
function paintAttrs(n: NodeLite, defs: string[]): (Attr | null)[] {
  // Opacity and blend mode travel together: mix-blend-mode is a CSS property, so
  // it goes in `style` (SVG viewers that support blend modes read it from there).
  const opacity = n.opacity === 1 ? null : attr("opacity", n.opacity);
  const blend = n.blendMode ? attr("style", `mix-blend-mode:${n.blendMode}`) : null;
  // A frame without a fill is transparent (as in the canvas), not gray: the
  // default gray of resolvedFill is for shapes.
  if (n.kind === "frame" && n.fills.length === 0) {
    const fx = effectsRef(n, defs);
    return [fx === null ? null : attr("filter", fx), attr("fill", "none"), opacity, blend];
  }
  const f = resolvedFill(n);
  // The gradient before the effect: ids in <defs> follow the order of
  // creation, and a stable file is easier to read and to compare.
  const ref = gradientRef(n, f, defs);
  const fx = effectsRef(n, defs);
  return [
    fx === null ? null : attr("filter", fx),
    attr("fill", ref ?? `rgb(${channel(f.r)},${channel(f.g)},${channel(f.b)})`),
    f.a === 1 || ref !== null ? null : attr("fill-opacity", f.a),
    opacity,
    blend,
  ];
}

// Effects become ONE <filter> in <defs>: the first shadow (feDropShadow) and
// then the first blur (feGaussianBlur), in the same order in which the canvas
// applies them -- the blur applies to the shadow too. As in the canvas, the
// renderer picks the node's first shadow and first blur
// (renderer/canvasRenderer.ts::firstShadow).
//
// The shadow's `blur` is the canvas 2D radius, whose standard deviation is
// half of it (feDropShadow wants the deviation); the blur's `radius` is already a
// standard deviation. The filter region is in document coordinates,
// wide enough to contain offset and blur: the default (-10%/120%)
// would crop a distant shadow.
//
// A progressive layer blur cannot be a filter (SVG blurs are uniform): it is exported as a
// uniform blur of the mean radius of its ramp. Background blur has no standalone-SVG form.
function effectsRef(n: NodeLite, defs: string[]): string | null {
  const shadows = n.effects?.filter((e): e is Extract<EffectLite, { kind: "dropShadow" }> => e.kind === "dropShadow") ?? [];
  const shadow = firstShadow(n);
  const prog = progressiveBlur(n, false);
  const blur = firstBlur(n) ?? (prog ? { kind: "layerBlur" as const, radius: (prog.startRadius + prog.endRadius) / 2 } : undefined);
  const inners = n.effects?.filter((e): e is Extract<EffectLite, { kind: "innerShadow" }> => e.kind === "innerShadow") ?? [];
  if (!shadow && !blur && inners.length === 0) return null;
  const id = `f${defs.length}`;
  const named = inners.length > 0 ? "base" : null; // the stage the inner shadows go on top of
  const pad =
    shadows.reduce((m, sh) => Math.max(m, Math.max(Math.abs(sh.offsetX), Math.abs(sh.offsetY)) + sh.blur * 1.5), 0) +
    (blur ? blur.radius * 3 : 0) + inners.reduce((m, sh) => Math.max(m, Math.max(Math.abs(sh.offsetX), Math.abs(sh.offsetY)) + sh.blur * 1.5), 0) + strokeReach(n) + 1;
  const rgb = (c: { r: number; g: number; b: number }) => `rgb(${channel(c.r)},${channel(c.g)},${channel(c.b)})`;
  // Several shadows: each one is a blurred, offset, flooded copy of the alpha, all
  // merged UNDER the source (the last one lowest).
  const stacked = shadows.length > 1
    ? [...shadows].reverse().map((sh, k) =>
        `<feGaussianBlur${attrs([attr("in", "SourceAlpha"), attr("stdDeviation", sh.blur / 2), attr("result", `b${k}`)])}/>` +
        `<feOffset${attrs([attr("in", `b${k}`), attr("dx", sh.offsetX), attr("dy", sh.offsetY), attr("result", `o${k}`)])}/>` +
        `<feFlood${attrs([attr("flood-color", rgb(sh.color)), attr("flood-opacity", sh.color.a), attr("result", `c${k}`)])}/>` +
        `<feComposite${attrs([attr("in", `c${k}`), attr("in2", `o${k}`), attr("operator", "in"), attr("result", `s${k}`)])}/>`,
      ).join("") +
      `<feMerge${named ? ` result="${named}"` : ""}>${shadows.map((_, k) => `<feMergeNode in="s${k}"/>`).join("")}<feMergeNode in="SourceGraphic"/></feMerge>`
    : "";
  const prims =
    (stacked !== "" ? stacked : shadow
      ? `<feDropShadow${attrs([
          attr("dx", shadow.offsetX), attr("dy", shadow.offsetY), attr("stdDeviation", shadow.blur / 2),
          attr("flood-color", `rgb(${channel(shadow.color.r)},${channel(shadow.color.g)},${channel(shadow.color.b)})`),
          shadow.color.a === 1 ? null : attr("flood-opacity", shadow.color.a),
          named ? attr("result", named) : null,
        ])}/>`
      : "") +
    // Inner shadows: the alpha inverted, blurred, offset and flooded, kept only where the shape
    // is, merged ABOVE the shape (and its drop shadows). Inner shadows and the layer blur
    // come after, in the order the canvas applies them.
    (inners.length > 0
      ? inners.map((sh, k) =>
          `<feComponentTransfer${attrs([attr("in", "SourceAlpha"), attr("result", `iv${k}`)])}><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>` +
          `<feGaussianBlur${attrs([attr("in", `iv${k}`), attr("stdDeviation", sh.blur / 2), attr("result", `ib${k}`)])}/>` +
          `<feOffset${attrs([attr("in", `ib${k}`), attr("dx", sh.offsetX), attr("dy", sh.offsetY), attr("result", `io${k}`)])}/>` +
          `<feFlood${attrs([attr("flood-color", rgb(sh.color)), attr("flood-opacity", sh.color.a), attr("result", `ic${k}`)])}/>` +
          `<feComposite${attrs([attr("in", `ic${k}`), attr("in2", `io${k}`), attr("operator", "in"), attr("result", `is${k}`)])}/>` +
          `<feComposite${attrs([attr("in", `is${k}`), attr("in2", "SourceAlpha"), attr("operator", "in"), attr("result", `ii${k}`)])}/>`,
        ).join("") +
        `<feMerge><feMergeNode in="${shadow || stacked !== "" ? "base" : "SourceGraphic"}"/>${inners.map((_, k) => `<feMergeNode in="ii${k}"/>`).join("")}</feMerge>`
      : "") +
    (blur ? `<feGaussianBlur${attrs([attr("stdDeviation", blur.radius)])}/>` : "");
  defs.push(
    `<filter${attrs([
      attr("id", id), attr("x", n.x - pad), attr("y", n.y - pad),
      attr("width", n.width + 2 * pad), attr("height", n.height + 2 * pad),
    ])} filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">${prims}</filter>`,
  );
  return `url(#${id})`;
}

// An image paint becomes a <pattern> over the node's box holding the image: `slice` (cover) for FILL,
// `meet` (contain) for FIT. TILE needs the image's natural size, which a pure generator does not
// have, so it is drawn as FILL. With no resolvable file the paint is the flat base color, like
// the canvas before the image arrives.
let svgHref: ResolveImageHref = () => null;

// The app's own font has four weights and the page draws any other as the nearest one; a reader that has the font installed
// would take the very one the file asks for, and the text would come out blacker or thinner than it was drawn.
let ownFamilies: ReadonlySet<string> = new Set();
function drawnWeight(style: TextStyleLite | undefined): string {
  const family = style ? mainFamily(style).toLowerCase() : "";
  return family === BUILTIN_FAMILY.toLowerCase() && !ownFamilies.has(family) ? String(nearestWeight(fontWeightOf(style))) : fontWeightOf(style);
}

function imagePatternRef(n: NodeLite, f: FillLite, defs: string[]): string | null {
  const uri = svgHref(f.image!.assetHash);
  if (uri === null) return null;
  const id = `p${defs.length}`;
  defs.push(
    `<pattern${attrs([attr("id", id), attr("x", n.x), attr("y", n.y), attr("width", n.width), attr("height", n.height)])} patternUnits="userSpaceOnUse">` +
    `<image${attrs([
      attr("href", uri), attr("x", 0), attr("y", 0), attr("width", n.width), attr("height", n.height),
      { name: "preserveAspectRatio", value: f.image!.mode === "fit" ? "xMidYMid meet" : "xMidYMid slice" },
    ])}/></pattern>`,
  );
  return `url(#${id})`;
}

// A MESH paint becomes a <pattern> holding its bitmap as an embedded PNG (the grid blended, renderer/
// mesh.ts), stretched over the node's box by the viewer's own smoothing. 32 pixels a side is plenty
// for a smooth blend and keeps the file small; a one-pixel border repeats the edge.
const MESH_SVG_SIZE = 32;

function meshPatternRef(n: NodeLite, f: FillLite, defs: string[]): string | null {
  return bitmapPatternRef(n, MESH_SVG_SIZE, meshBitmap(f.mesh!, MESH_SVG_SIZE, 1), defs);
}

// ANGULAR and DIAMOND gradients have no SVG element: they go out as the same kind of embedded bitmap
// (renderer/gradientBitmap.ts, the geometry the canvas and the GPU use), 64 pixels a side.
const GRADIENT_SVG_SIZE = 64;

function bitmapGradientRef(n: NodeLite, g: GradientLite, defs: string[]): string | null {
  if (!(n.width > 0) || !(n.height > 0)) return null;
  return bitmapPatternRef(n, GRADIENT_SVG_SIZE, gradientBitmap(g, n.width, n.height, GRADIENT_SVG_SIZE, 1), defs);
}

function bitmapPatternRef(n: NodeLite, size: number, rgba: Uint8ClampedArray, defs: string[]): string | null {
  if (!(n.width > 0) || !(n.height > 0)) return null;
  const total = size + 2;
  const uri = pngDataUri(encodePng(total, total, rgba));
  const id = `p${defs.length}`;
  const sx = n.width / size, sy = n.height / size;
  defs.push(
    `<pattern${attrs([attr("id", id), attr("x", n.x), attr("y", n.y), attr("width", n.width), attr("height", n.height)])} patternUnits="userSpaceOnUse">` +
    `<image${attrs([
      attr("href", uri), attr("x", -sx), attr("y", -sy), attr("width", n.width + 2 * sx), attr("height", n.height + 2 * sy),
      { name: "preserveAspectRatio", value: "none" },
    ])}/></pattern>`,
  );
  return `url(#${id})`;
}

// A gradient becomes a <linearGradient>/<radialGradient> in <defs>, with the
// same WORLD coordinates that the canvas computes in renderer/canvasRenderer.ts::
// paintStyle (userSpaceOnUse): no bbox, hence no deformation. It returns
// the `url(#id)` reference to put in `fill`, or null for flat tints
// and for degenerate gradients (same cases as the canvas).
function gradientRef(n: NodeLite, f: FillLite, defs: string[]): string | null {
  if (f.mesh) return meshPatternRef(n, f, defs);
  if (f.image) return imagePatternRef(n, f, defs);
  const g = f.gradient;
  if (!g || g.stops.length < 2) return null;
  const x1 = n.x + g.x1 * n.width, y1 = n.y + g.y1 * n.height;
  const x2 = n.x + g.x2 * n.width, y2 = n.y + g.y2 * n.height;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (!(len > 0)) return null;
  if (g.kind === "angular" || g.kind === "diamond") return bitmapGradientRef(n, g, defs);
  const id = `g${defs.length}`;
  const stops = g.stops
    .map((st) => `<stop${attrs([
      attr("offset", Math.min(1, Math.max(0, st.position))),
      attr("stop-color", `rgb(${channel(st.color.r)},${channel(st.color.g)},${channel(st.color.b)})`),
      st.color.a === 1 ? null : attr("stop-opacity", st.color.a),
    ])}/>`)
    .join("");
  const geom = g.kind === "linear"
    ? attrs([attr("x1", x1), attr("y1", y1), attr("x2", x2), attr("y2", y2)])
    : attrs([attr("cx", x1), attr("cy", y1), attr("r", len)]);
  const tag = g.kind === "linear" ? "linearGradient" : "radialGradient";
  defs.push(`<${tag}${attrs([attr("id", id)])}${geom} gradientUnits="userSpaceOnUse">${stops}</${tag}>`);
  return `url(#${id})`;
}

// A node's STROKE: the first with positive weight (as the canvas draws
// one per strokes[i], but SVG has only one per element). Only centered
// alignment, the only one SVG has: export/region.ts turns the others into it.
function strokeAttrs(n: NodeLite, defs: string[]): (Attr | null)[] {
  const s = n.strokes.find((st) => st.weight > 0);
  if (!s || s.sides) return []; // per-side weights go out as an area (inkElements)
  if (s.brush) return []; // so does a brush
  if (s.widthProfile && s.widthProfile.length > 0) return []; // and a variable width
  const ref = gradientRef(n, s.color, defs);
  const vs = n.kind === "vector" || n.meta ? vectorStyleOf(n) : null;
  return [
    attr("stroke", ref ?? `rgb(${channel(s.color.r)},${channel(s.color.g)},${channel(s.color.b)})`),
    s.color.a === 1 || ref !== null ? null : attr("stroke-opacity", s.color.a),
    attr("stroke-width", s.weight),
    vs && vs.cap !== "butt" ? attr("stroke-linecap", vs.cap) : null,
    vs && vs.join !== "miter" ? attr("stroke-linejoin", vs.join) : null,
    // Without one SVG cuts at 4 and the canvas at 10: the tips of a thin star would be blunt.
    vs ? (hasRealStroke(n) && vs.miter !== 4 ? attr("stroke-miterlimit", vs.miter) : null)
      : n.kind === "polygon" || n.kind === "star" ? attr("stroke-miterlimit", 10) : null,
    vs && vs.dash.length > 0 ? attr("stroke-dasharray", vs.dash.map(fmt).join(" ")) : null,
    vs && vs.dash.length > 0 && vs.dashOffset !== 0 ? attr("stroke-dashoffset", vs.dashOffset) : null,
  ];
}

// A vector as <path>. The canvas fills ONLY closed outlines, while
// SVG also fills open ones (closing them): to stay identical open
// outlines go in a separate <path>, without a fill.
function vectorElement(n: NodeLite, defs: string[]): string {
  const subs = n.vector?.subpaths ?? [];
  const vs = vectorStyleOf(n);
  const closed = subs.filter((sp) => sp.closed && sp.anchors.length >= 2);
  const open = subs.filter((sp) => !(sp.closed && sp.anchors.length >= 2) && sp.anchors.length >= 1);
  const stroke = strokeAttrs(n, defs);
  const out: string[] = [];
  const rule = attr("fill-rule", vs.fillRule ?? "evenodd");
  if (closed.length > 0) {
    out.push(`<path${attrs([attr("d", subPathsToD(closed, n.x, n.y, DECIMALS)), ...paintAttrs(n, defs), rule, ...stroke])}/>`);
  }
  if (open.length > 0 && stroke.length > 0) {
    out.push(`<path${attrs([
      attr("d", subPathsToD(open, n.x, n.y, DECIMALS)), attr("fill", "none"),
      n.opacity === 1 ? null : attr("opacity", n.opacity), ...stroke,
    ])}/>`);
  }
  return out.join("");
}

// The strokes SVG has no attribute for -- a weight per side, a variable width, a brush -- go out as the area they fill
// (renderer/strokeInk.ts, the same one the canvas fills), in the stroke's paint. A band with a weight per side is not
// clipped to rounded corners (SVG has no cheap inside/outside clip): on a rounded rectangle it keeps square corners.
function inkElements(n: NodeLite, defs: string[]): string {
  let out = "";
  for (const s of n.strokes) {
    const ink = s.weight > 0 ? strokeInk(n, s) : null;
    if (!ink || ink.cmds.length === 0) continue;
    const ref = gradientRef(n, s.color, defs);
    out += `<path${attrs([
      attr("d", commandsToD(ink.cmds, DECIMALS)), attr("fill-rule", ink.rule),
      attr("fill", ref ?? `rgb(${channel(s.color.r)},${channel(s.color.g)},${channel(s.color.b)})`),
      s.color.a === 1 || ref !== null ? null : attr("fill-opacity", s.color.a),
      n.opacity === 1 ? null : attr("opacity", n.opacity),
    ])}/>`;
  }
  return out;
}

// The arrowheads of a vector's strokes (renderer/arrowheads.ts): filled shapes in the stroke's paint and the
// arrow's open V stroked with it.
function arrowheadElements(n: NodeLite, defs: string[]): string {
  let out = "";
  for (const s of n.strokes) {
    if (!(s.weight > 0) || (!s.startCap && !s.endCap)) continue;
    const ref = gradientRef(n, s.color, defs);
    const color = ref ?? `rgb(${channel(s.color.r)},${channel(s.color.g)},${channel(s.color.b)})`;
    const alpha = s.color.a === 1 || ref !== null ? null : s.color.a;
    for (const g of strokeHeads(n, s.startCap, s.endCap, s.weight)) {
      if (g.filled.length > 0) {
        out += `<path${attrs([attr("d", commandsToD(g.filled, DECIMALS)), attr("fill", color), alpha === null ? null : attr("fill-opacity", alpha), n.opacity === 1 ? null : attr("opacity", n.opacity)])}/>`;
      }
      if (g.open.length > 0) {
        out += `<path${attrs([
          attr("d", commandsToD(g.open, DECIMALS)), attr("fill", "none"), attr("stroke", color), alpha === null ? null : attr("stroke-opacity", alpha),
          attr("stroke-width", s.weight), n.opacity === 1 ? null : attr("opacity", n.opacity),
        ])}/>`;
      }
    }
  }
  return out;
}

// Polygon, star, ellipse arc / ring and rectangle with smoothed or independent corners: one <path> of the
// computed outline (renderer/shapeGeometry.ts), the same one the canvas draws.
function computedElement(n: NodeLite, defs: string[]): string | null {
  const cmds = outlineCommands(n);
  if (!cmds) return null;
  return `<path${attrs([attr("d", commandsToD(cmds, DECIMALS)), attr("fill-rule", "evenodd"), ...paintAttrs(n, defs), ...strokeAttrs(n, defs)])}/>` + inkElements(n, defs);
}

function rectElement(n: NodeLite, defs: string[]): string {
  // The radius is clamped to half the shorter side, as CanvasRenderingContext2D
  // .roundRect does: without it, the same shape would be drawn differently by the
  // canvas and by the SVG viewer. (The SVG spec also clamps rx, but
  // writing it explicitly makes the file independent of that detail.)
  const r = Math.min(n.cornerRadius, n.width / 2, n.height / 2);
  return `<rect${attrs([
    attr("x", n.x), attr("y", n.y), attr("width", n.width), attr("height", n.height),
    r > 0 ? attr("rx", r) : null,
    ...paintAttrs(n, defs),
    ...strokeAttrs(n, defs),
  ])}/>` + inkElements(n, defs);
}

function ellipseElement(n: NodeLite, defs: string[]): string {
  return `<ellipse${attrs([
    attr("cx", n.x + n.width / 2), attr("cy", n.y + n.height / 2),
    attr("rx", n.width / 2), attr("ry", n.height / 2),
    ...paintAttrs(n, defs),
    ...strokeAttrs(n, defs),
  ])}/>`;
}

// Text: a <text> with a <tspan> per line, each with ITS OWN absolute x and y.
//
// The lines (content, wrapping, alignment, baseline) are computed by
// placeTextLines, that is the same function the canvas uses: the exported
// text sits where the drawn one sits, by construction.
//
// Returns "" for an empty text -- the canvas in that case draws nothing
// (drawText exits immediately), and an empty <text> in the file would be one more
// element that represents nothing.
function textElement(n: NodeLite, measure: MeasureText, defs: string[]): string {
  const style = n.text?.style;
  if (!style) return "";
  const lines = placeTextLines((s) => measure(s, style), n, (st) => (s) => measure(s, st));
  if (lines.length === 0) return "";
  // Shading, borders and rules behind the paragraphs.
  const boxes = paragraphDecorations((st) => (s) => measure(s, st), n).map((d) => {
    const c = `rgb(${channel(d.color.r)},${channel(d.color.g)},${channel(d.color.b)})`;
    return d.kind === "border"
      ? `<rect${attrs([attr("x", d.x), attr("y", d.y), attr("width", d.width), attr("height", d.height), attr("fill", "none"), attr("stroke", c), d.color.a === 1 ? null : attr("stroke-opacity", d.color.a), attr("stroke-width", d.weight ?? 1)])}/>`
      : `<rect${attrs([attr("x", d.x), attr("y", d.y), attr("width", d.width), attr("height", d.height), attr("fill", c), d.color.a === 1 ? null : attr("fill-opacity", d.color.a)])}/>`;
  }).join("");
  // A rich line is one <tspan> per piece (each with its own x, font and decoration); the first
  // carries the line's y, and so does every other: an absolute y per piece keeps the baseline shared.
  // A plain line made of runs (small caps, scripts, a list marker) is one tspan per piece, at its own size;
  // so is a segment of a rich line made of runs, at its own size and baseline.
  // A horizontal scale cannot be put on a tspan: the tspans of one scale share a <text> whose transform
  // scales x, and their x is divided by it.
  const plainDecoration = [style.underline ? "underline" : "", style.strikethrough ? "line-through" : ""].filter(Boolean).join(" ");
  const rootFeatures = fontFeaturesOf(style);
  const rgb = (c: { r: number; g: number; b: number }) => `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;
  const declarations = (decls: string[]) => (decls.length > 0 ? [attr("style", decls.join(";"))] : []);
  // The layout does not widen the spaces between letters with `horizontalScale`, the transform does.
  const spacing = (st: typeof style) => (st.letterSpacing ?? 0) / (st.horizontalScale || 1);
  interface Span { h: number; xml: string }
  const spans: Span[] = lines.flatMap((l): Span[] => {
    if (l.pieces) {
      const h = stretchOf(style);
      return l.pieces.map((g) => ({ h, xml: `<tspan${attrs([
        attr("x", g.x / h), attr("y", g.y), g.scale === 1 ? null : attr("font-size", fontSizeOf(style) * g.scale),
        plainDecoration && !g.marker ? attr("text-decoration", plainDecoration) : null,
      ])}>${esc(g.text)}</tspan>` }));
    }
    if (!l.segments) {
      const h = stretchOf(style);
      return [{ h, xml: `<tspan${attrs([attr("x", l.x / h), attr("y", l.y), plainDecoration ? attr("text-decoration", plainDecoration) : null])}>${esc(l.text)}</tspan>` }];
    }
    return l.segments.flatMap((seg) => {
      const h = stretchOf(seg.style);
      const decoration = seg.marker ? "" : [seg.style.underline ? "underline" : "", seg.style.strikethrough ? "line-through" : ""].filter(Boolean).join(" ");
      const features = fontFeaturesOf(seg.style);
      return piecesOfSegment(seg, l.y).map((p): Span => {
        const size = fontSizeOf(seg.style) * p.scale;
        return { h, xml: `<tspan${attrs([
          attr("x", p.x / h), attr("y", p.y - (seg.style.baselineShift ?? 0)),
          ...(seg.angle !== undefined ? [attr("rotate", Math.round((seg.angle * 180 / Math.PI) * 100) / 100)] : []),
          ...(seg.style.color ? [attr("fill", rgb(seg.style.color))] : []),
          ...(seg.style.color && seg.style.color.a < 1 ? [attr("fill-opacity", seg.style.color.a)] : []),
          ...(fontFamilyOf(seg.style) !== fontFamilyOf(style) ? [attr("font-family", fontFamilyOf(seg.style))] : []),
          ...(size !== fontSizeOf(style) ? [attr("font-size", size)] : []),
          ...(drawnWeight(seg.style) !== drawnWeight(style) ? [attr("font-weight", drawnWeight(seg.style))] : []),
          ...(!!seg.style.italic !== !!style.italic ? [attr("font-style", seg.style.italic ? "italic" : "normal")] : []),
          ...declarations([
            seg.style.noKerning ? "font-kerning:none" : "",
            features !== rootFeatures ? `font-feature-settings:${features === "" ? "normal" : cssFeatureSettings(features) || "normal"}` : "",
            seg.style.fontVariations ? `font-variation-settings:${cssVariationSettings(seg.style.fontVariations)}` : "",
          ].filter(Boolean)),
          ...(decoration ? [attr("text-decoration", decoration)] : []),
          ...(spacing(seg.style) !== spacing(style) ? [attr("letter-spacing", spacing(seg.style))] : []),
        ])}>${esc(p.text)}</tspan>` };
      });
    });
  });
  // xml:space="preserve" serves a line's LEADING spaces, which the canvas
  // draws and which SVG would otherwise collapse. The price is that every whitespace
  // INSIDE <text> becomes drawn: that is why the tspans are attached
  // to one another, with no newlines or indentation.
  const scales = [...new Set(spans.map((sp) => sp.h))];
  return boxes + scales.map((h) => `<text${attrs([
    attr("font-family", fontFamilyOf(style)),
    attr("font-size", fontSizeOf(style)),
    attr("font-weight", drawnWeight(style)),
    ...(style.italic ? [attr("font-style", "italic")] : []),
    ...(style.letterSpacing ? [attr("letter-spacing", spacing(style))] : []),
    h === 1 ? null : attr("transform", `scale(${h} 1)`),
    ...declarations([
      // Mixed-direction text is reordered by the viewer from its first strong character; the lines keep their absolute x.
      directionOf(n.text?.content ?? "", style) === "rtl" && /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(n.text?.content ?? "") ? "unicode-bidi:plaintext" : "",
      rootFeatures === "" ? "" : `font-feature-settings:${cssFeatureSettings(rootFeatures) || "normal"}`,
      style.fontVariations ? `font-variation-settings:${cssVariationSettings(style.fontVariations)}` : "",
    ].filter(Boolean)),
    ...paintAttrs(n, defs),
  ])} xml:space="preserve">${spans.filter((sp) => sp.h === h).map((sp) => sp.xml).join("")}</text>`).join("");
}

/**
 * From an asset hash to the URI to write in the href, or null when the bytes
 * are not reachable.
 *
 * In production it is a `data:` (see export/exportScene.ts): an SVG that
 * referenced `/assets-api/...` would be broken as soon as the file leaves this
 * machine, that is always, since exporting means precisely sending it
 * elsewhere.
 */
export type ResolveImageHref = (assetHash: string) => string | null;

// The placeholder's colors. They are on purpose the same values as the canvas's
// placeholder (renderer/canvasRenderer.ts): a missing image must look
// the same on screen and in the file.
const PLACEHOLDER_FILL = "rgb(0,0,0)";
const PLACEHOLDER_FILL_OPACITY = 0.06;
const PLACEHOLDER_LINE = "rgb(0,0,0)";
const PLACEHOLDER_LINE_OPACITY = 0.35;

// An image that is there: <image> on the node's box.
//
// `preserveAspectRatio="none"` is not a detail: the canvas draws with
// `drawImage` with four coordinates, that is it STRETCHES the image onto the node's box,
// while the SVG default ("xMidYMid meet") would fit it inside leaving
// margins. Without this attribute the same document would have two different looks
// depending on where it is viewed.
function imageElement(n: NodeLite, href: string, defs: string[]): string {
  const fx = effectsRef(n, defs);
  return `<image${attrs([
    fx === null ? null : attr("filter", fx),
    attr("x", n.x), attr("y", n.y), attr("width", n.width), attr("height", n.height),
    attr("href", href),
    { name: "preserveAspectRatio", value: "none" },
    n.opacity === 1 ? null : attr("opacity", n.opacity),
    n.blendMode ? attr("style", `mix-blend-mode:${n.blendMode}`) : null,
  ])}/>`;
}

// An image that is NOT there: the same placeholder as the canvas -- faint rectangle,
// border, cross -- instead of the gray <rect> it used to fall into.
//
// A solid rectangle would be the wrong shape twice: it does not say that an image
// was there, and it is confused with a REAL rectangle the user drew.
// The stroke thickness is in document units (an SVG has no zoom from which to infer a
// pixel) and stays thin on any figure.
function imagePlaceholderElement(n: NodeLite): string {
  const w = n.width;
  const h = n.height;
  const cross = `M${fmt(n.x)} ${fmt(n.y)}L${fmt(n.x + w)} ${fmt(n.y + h)}` +
    `M${fmt(n.x + w)} ${fmt(n.y)}L${fmt(n.x)} ${fmt(n.y + h)}`;
  const body =
    `<rect${attrs([
      attr("x", n.x), attr("y", n.y), attr("width", w), attr("height", h),
      attr("fill", PLACEHOLDER_FILL), attr("fill-opacity", PLACEHOLDER_FILL_OPACITY),
      attr("stroke", PLACEHOLDER_LINE), attr("stroke-opacity", PLACEHOLDER_LINE_OPACITY),
    ])}/>` +
    `<path${attrs([
      attr("d", cross), { name: "fill", value: "none" },
      attr("stroke", PLACEHOLDER_LINE), attr("stroke-opacity", PLACEHOLDER_LINE_OPACITY),
    ])}/>`;
  return `<g${attrs([n.opacity === 1 ? null : attr("opacity", n.opacity)])}>${body}</g>`;
}

// Noise and texture: the same seeded tile the canvas draws (renderer/effectsFx.ts), embedded as a
// PNG <pattern> (pixelated, one tile pixel = one grain) over a copy of the node's outline.
function overlayElements(n: NodeLite, defs: string[]): string {
  if (!(n.width > 0) || !(n.height > 0)) return "";
  const r = n.kind === "rect" ? Math.min(n.cornerRadius, n.width / 2, n.height / 2) : 0;
  return overlayEffects(n).map((e) => {
    const u = tileUnit(e);
    const id = `p${defs.length}`;
    const side = FX_TILE * u;
    defs.push(
      `<pattern${attrs([attr("id", id), attr("x", n.x), attr("y", n.y), attr("width", side), attr("height", side)])} patternUnits="userSpaceOnUse">` +
      `<image${attrs([
        attr("href", pngDataUri(encodePng(FX_TILE, FX_TILE, overlayTile(e)))), attr("x", 0), attr("y", 0), attr("width", side), attr("height", side),
        { name: "preserveAspectRatio", value: "none" }, attr("style", "image-rendering:pixelated"),
      ])}/></pattern>`,
    );
    const paint = [attr("fill", `url(#${id})`), n.opacity === 1 ? null : attr("opacity", n.opacity)];
    return n.kind === "ellipse"
      ? `<ellipse${attrs([attr("cx", n.x + n.width / 2), attr("cy", n.y + n.height / 2), attr("rx", n.width / 2), attr("ry", n.height / 2), ...paint])}/>`
      : `<rect${attrs([attr("x", n.x), attr("y", n.y), attr("width", n.width), attr("height", n.height), r > 0 ? attr("rx", r) : null, ...paint])}/>`;
  }).join("");
}

function element(node: NodeLite, measure: MeasureText, href: ResolveImageHref, defs: string[]): string {
  // Glass is exported as the effects it is made of; noise and texture are drawn on top of
  // boxes, ellipses, frames and images (not text or vectors, which have no outline).
  const n = withExpandedGlass(node);
  const from = defs.length;
  const out = elementOf(n, measure, href, defs);
  // The opacity is of the node: where it takes more than one element, it goes around them and not on each.
  if (n.opacity === 1 || out.split(' opacity="').length <= 2) return out;
  defs.length = from;
  return `<g${attrs([attr("opacity", n.opacity), n.blendMode ? attr("style", `mix-blend-mode:${n.blendMode}`) : null])}>${elementOf(solidOf(n), measure, href, defs)}</g>`;
}

function elementOf(n: NodeLite, measure: MeasureText, href: ResolveImageHref, defs: string[]): string {
  const base = elementBody(n, measure, href, defs);
  const overlay = base !== "" && n.kind !== "text" && n.kind !== "vector" ? overlayElements(n, defs) : "";
  return overlay === "" ? base : base + overlay;
}

function elementBody(n: NodeLite, measure: MeasureText, href: ResolveImageHref, defs: string[]): string {
  if (n.kind === "text") return textElement(n, measure, defs);
  if (n.parts) return partsElement(n, n.parts, measure, href, defs);
  const computed = computedElement(n, defs);
  if (computed !== null) return computed;
  if (n.kind === "ellipse") return ellipseElement(n, defs);
  if (n.kind === "vector") return vectorElement(n, defs) + inkElements(n, defs) + arrowheadElements(n, defs);
  if (n.kind === "image") {
    const uri = href(n.image?.assetHash ?? "");
    return uri === null ? imagePlaceholderElement(n) : imageElement(n, uri, defs);
  }
  return rectElement(n, defs);
}

// A node drawn with several shapes: they are in a <g>, which has the shadow, the blur, the opacity and the blend mode.
function partsElement(n: NodeLite, parts: readonly NodeLite[], measure: MeasureText, href: ResolveImageHref, defs: string[]): string {
  let cut = "";
  const inside = parts.map((part) => {
    if (part.isMask) {
      cut = `m${defs.length}`;
      defs.push(`<clipPath${attrs([attr("id", cut)])}>${maskGeometry(part) ?? ""}</clipPath>`);
      return "";
    }
    const out = element(part, measure, href, defs);
    return part.maskedBy ? `<g clip-path="url(#${cut})">${out}</g>` : out;
  }).join("");
  const fx = effectsRef({ ...n, effects: n.effects?.filter((e) => e.kind !== "innerShadow") }, defs);
  return `<g${attrs([
    fx === null ? null : attr("filter", fx), n.opacity === 1 ? null : attr("opacity", n.opacity),
    n.blendMode ? attr("style", `mix-blend-mode:${n.blendMode}`) : null,
  ])}>${inside}</g>`;
}

// A node's markup turned around the centre of its box. In a <clipPath> no <g> is allowed: there it goes on the shape itself.
function turned(n: NodeLite, markup: string, onShape = false): string {
  if (markup === "" || n.rotation % 360 === 0) return markup;
  const turn = attrs([attr("transform", `rotate(${fmt(n.rotation)} ${fmt(n.x + n.width / 2)} ${fmt(n.y + n.height / 2)})`)]);
  return onShape ? markup.replace(/^<\w+/, (tag) => tag + turn) : `<g${turn}>${markup}</g>`;
}

// The shape of a mask, geometry only (it goes inside a <clipPath>); null for a node that cannot mask.
function maskGeometry(n: NodeLite): string | null {
  const cmds = outlineCommands(n);
  if (cmds) return `<path${attrs([attr("d", commandsToD(cmds, DECIMALS)), attr("clip-rule", "evenodd")])}/>`;
  if (n.kind === "ellipse") {
    return `<ellipse${attrs([attr("cx", n.x + n.width / 2), attr("cy", n.y + n.height / 2), attr("rx", n.width / 2), attr("ry", n.height / 2)])}/>`;
  }
  if (n.kind === "rect" || n.kind === "frame") {
    const r = n.kind === "rect" ? Math.min(n.cornerRadius, n.width / 2, n.height / 2) : 0;
    return `<rect${attrs([attr("x", n.x), attr("y", n.y), attr("width", n.width), attr("height", n.height), r > 0 ? attr("rx", r) : null])}/>`;
  }
  if (n.kind === "vector") {
    const closed = (n.vector?.subpaths ?? []).filter((sp) => sp.closed && sp.anchors.length >= 2);
    if (closed.length === 0) return null;
    return `<path${attrs([attr("d", subPathsToD(closed, n.x, n.y, DECIMALS)), attr("clip-rule", vectorStyleOf(n).fillRule ?? "evenodd")])}/>`;
  }
  return null;
}

// What a node says besides its look: what a picture shows, and where a click leads. What is inside a linked frame or group
// leads there too, but the keyboard stops once: on the first thing drawn of it, which for a frame is the frame. `met`: the
// links that have had their stop.
function told(n: NodeLite, markup: string, nodes: Holders, met: Set<string>): string {
  const alt = n.kind === "image" ? n.meta?.[META_ALT]?.trim() : undefined;
  const out = alt ? `<g${attrs([attr("role", "img"), attr("aria-label", alt)])}>${markup}</g>` : markup;
  const holder = linkedBy(nodes, n), link = holder && linkOf(holder);
  if (!holder || !link) return out;
  const stop = !met.has(holder.id);
  met.add(holder.id);
  return `<a${attrs([attr("href", link), attr("pointer-events", "all"), stop ? null : attr("tabindex", "-1"), stop && (holder.id !== n.id || (n.kind !== "text" && !alt)) ? attr("aria-label", holder.name) : null])}>${out}</a>`;
}

type Holders = { get(id: string): NodeLite | undefined };

/**
 * The SVG markup of `nodes` inside the region `bounds`.
 *
 * `nodes` arrives already filtered and ORDERED (from bottom to top) by
 * export/region.ts: the order of elements in an SVG is the stacking
 * order, so it is the same as the canvas's.
 *
 * `bounds` ends up in the viewBox and NOT in the coordinates: nodes stay written
 * with the model's coordinates, and moving the origin is the viewBox's job. It is
 * the reason an export carries no trace of where the camera was
 * -- and why the file stays readable next to the document.
 */
export function nodesToSvg(
  nodes: readonly NodeLite[],
  bounds: Bounds,
  measure: MeasureText,
  // The default is "no resolvable asset", that is the placeholder: a caller
  // who forgets to pass the resolver gets an HONEST file instead of
  // one that references local URLs destined to break elsewhere.
  href: ResolveImageHref = () => null,
  // The families the document brings its own files of.
  families: readonly string[] = [],
  // Where what holds the nodes is found: a group draws nothing and is not among them, and may be a link.
  holders?: Holders,
): string {
  svgHref = href;
  ownFamilies = new Set(families.map((f) => f.toLowerCase()));
  const defs: string[] = [];
  // MASKS: a mask node is not drawn; its outline becomes a <clipPath> and the nodes
  // above it under the same parent are wrapped in a <g clip-path>.
  const clipOf = new Map<string, string>();
  const maskClip = new Map<string, string>();
  const frameClips = new Map<string, string>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const around: Holders = { get: (id) => byId.get(id) ?? holders?.get(id) };
  const met = new Set<string>();
  const body = nodes
    .map((n) => {
      if (n.isMask) {
        const geometry = maskGeometry(n);
        if (geometry !== null) {
          const id = `m${defs.length}`;
          defs.push(`<clipPath${attrs([attr("id", id)])}>${turned(n, geometry, true)}</clipPath>`);
          clipOf.set(n.parentId, id);
          maskClip.set(n.id, id);
          return "";
        }
      }
      const clips = n.maskedBy ? n.maskedBy.map((id) => maskClip.get(id)) : [clipOf.get(n.parentId)];
      // A <g clip-path> is a picture of its own: what is in it blends with nothing outside. The blend goes around it.
      const blend = n.blendMode !== undefined && ((n.exportClips?.length ?? 0) > 0 || clips.some(Boolean)) ? n.blendMode : null;
      let out = turned(n, element(blend ? { ...n, blendMode: undefined } : n, measure, href, defs));
      for (const clip of clips.reverse()) if (out !== "" && clip) out = `<g clip-path="url(#${clip})">${out}</g>`;
      // Frames that clip their content: one nested <g> per frame around the node, innermost last (the clips intersect).
      for (const c of [...(n.exportClips ?? [])].reverse()) {
        if (out === "") break;
        const key = `${c.x},${c.y},${c.width},${c.height},${c.rotation}`;
        let id = frameClips.get(key);
        if (id === undefined) {
          id = `c${frameClips.size}`;
          frameClips.set(key, id);
          const turn = c.rotation % 360 === 0 ? null : attr("transform", `rotate(${fmt(c.rotation)} ${fmt(c.x + c.width / 2)} ${fmt(c.y + c.height / 2)})`);
          defs.push(`<clipPath${attrs([attr("id", id)])}><rect${attrs([attr("x", c.x), attr("y", c.y), attr("width", c.width), attr("height", c.height), turn])}/></clipPath>`);
        }
        out = `<g clip-path="url(#${id})">${out}</g>`;
      }
      if (blend && out !== "") out = `<g${attrs([attr("style", `mix-blend-mode:${blend}`)])}>${out}</g>`;
      return out === "" ? out : told(n, out, around, met);
    })
    .filter((s) => s !== "")
    .map((s) => `  ${s}`)
    .join("\n");
  const head =
    `<svg xmlns="http://www.w3.org/2000/svg"` +
    attrs([attr("width", bounds.width), attr("height", bounds.height)]) +
    ` viewBox="${fmt(bounds.x)} ${fmt(bounds.y)} ${fmt(bounds.width)} ${fmt(bounds.height)}">`;
  const defsBlock = defs.length === 0 ? "" : `\n  <defs>${defs.join("")}</defs>`;
  return `${head}${defsBlock}\n${body}${body === "" ? "" : "\n"}</svg>\n`;
}
