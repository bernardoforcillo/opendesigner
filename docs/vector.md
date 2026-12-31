# Vector tools: booleans, path editing, mesh gradients, outline stroke, masks, stroke style

## Boolean operations

With two or more shapes selected (rectangles, ellipses, frames, vectors and groups of them) the panel offers **Union, Subtract, Intersect, Exclude**. They make a **live boolean group**: the shapes become the children of a new group whose meta `boolean.op` makes it *draw* as the result. The group takes the bottom shape's fills, strokes and effects (and you restyle it like any shape); the shapes stay in the layers panel, and moving or resizing one changes the result at once. With the group selected the same buttons change its operation, and **Flatten** turns it into a plain vector (the shapes go). Releasing it with Ungroup gives the shapes back.

Nothing is stored for the result: it is derived, like variables (`store/booleans.ts`, inside `resolveScene`), so the canvas, the GPU renderer, the exports and the prototype all draw it, and code export computes it on the server (`internal/codegen/boolean.go`). Subtract removes every upper shape from the bottom one. Groups nest: an inner boolean group is one operand of the outer one. Curves are flattened to straight segments within 0.05 world units, and rounded corners and ellipses become polygons. The geometry is `polygon-clipping` (web) and `polyclip-go` (server); a node's region is the XOR of its closed subpaths (even-odd).

## Editing a path

**Node tool** (`D`, in the dock): on the selected vector, drag an anchor or its handles; click the outline to add an anchor there (it keeps the curve's shape); double-click an anchor to flip it between corner and smooth; Delete removes the selected anchor; Alt-drag a handle breaks the smooth link with the opposite one; Esc abandons the drag, and with none in progress goes back to Select (every tool does). Each drag is one gesture. A smooth anchor (two opposite handles) turns its other handle as you drag one.

The panel's **path tools** act on the whole selected vector: **Smooth** (handles along the neighbours, Catmull-Rom style), **Corners** (no handles), **Simplify** (flatten, thin out with Ramer-Douglas-Peucker within 1 unit, smooth again if the path had curves) and **Grow / Shrink** by the distance in the field (**offset**, with round corners: the closed shapes grow or shrink, open paths are left alone, a shape shrunk away is refused). **Close path** joins the ends of a path left open (three points or more), **Open path** parts them. With two open vectors selected, **Join paths** connects the nearest ends (merging ends that touch) into the first node and deletes the second. Path edits are for upright nodes: a rotated vector turns about its box's center, which a new box would move, so rotate it back first. Offset and Pathfinder-style results are polygons (corner anchors), like any boolean result.

The geometry is pure functions in `vector/pathOps.ts`; the ops they produce are a `setVectorPath` plus the matching `setProps` box, in one gesture (`vector/editOps.ts`).

## Mesh gradients

A fill or stroke paint can be a **Mesh**: a grid of 2 to 8 rows and columns of colors (`MeshPaint` in the proto, validated on both sides: the grid size and one color per point), blended smoothly between the points over the node's box. The panel's Fill type → **Mesh** starts from the fill's color with a 3x3 grid, lets you change the grid size (the new points take the old blend's colors) and pick each point's color. Canvas 2D and the GPU renderer draw it from a small bitmap that the browser or the GPU stretches and smooths (`renderer/mesh.ts`); the SVG export embeds that bitmap as a PNG in a `<pattern>`. Limits, honestly: the points are on a regular grid and **do not move** (no Bezier patches, no free-form meshes), and code export has no CSS equivalent, so it gets the grid's **average color**.

## Outline stroke

A single shape with a stroke offers **Outline stroke**: a new vector with the stroke's region (segments, joins, caps), filled with the stroke's paint. Inside and outside strokes are clipped by the shape as the canvas draws them. The node keeps its fill and loses the stroke; a node without fill is replaced. Dashes are not applied to the outline.

## Masks

`Node.is_mask` (the `is_mask` mask path). A mask is **not drawn**; its outline clips every sibling **above** it in the same parent. Only rectangles, ellipses, frames and closed vectors mask (the panel's **Use as mask** toggle, MCP `set_properties isMask`).

- Canvas 2D and CanvasKit clip with the outline; SVG export writes a `<clipPath>` and wraps the clipped siblings.
- Code export omits the mask node and wraps the siblings above it in a `clip-path` (an ellipse, or a path for rectangles, frames and closed vectors), so it works outside auto layout and for masks that are not rotated.
- Hit-testing follows the mask: a node above a mask is only picked inside it, and the mask itself is not picked.

## Stroke style

Cap (butt / round / square), join (miter / round / bevel), miter limit and dash pattern are kept in the node's `meta` (`stroke.cap`, `stroke.join`, `stroke.miter`, `stroke.dash`, `stroke.dashOffset`, the same keys the SVG import writes) and apply to every stroke of the node. The panel's Stroke section edits them; Canvas 2D, CanvasKit and SVG export draw them. Code export draws borders as rings and ignores dashes and caps.

## Variable-width strokes

A vector's stroke can change width along its path. The stroke carries a **width profile** (`Stroke.width_profile` in the proto): a list of points `{position, left, right}`. `position` runs 0 to 1 along the length of each subpath (a closed path counts its closing segment); `left` and `right` are the half-widths on each side of the direction of travel, as **multiples of half the weight**, so `1 / 1` is the uniform stroke, `0 / 0` a point, and changing the weight scales the whole profile. Between points the widths are linear; before the first point and after the last they hold. At most 64 points, positions not decreasing, sides within 0 to 16 (`core.validateWidthProfile`, mirrored by `isValidWidthProfile`). An empty profile is the plain stroke.

- **Panel**: a vector with a stroke shows **Variable width** under its stroke settings: a profile preset (uniform, taper, taper start, lens, bulge, pinch, brush), and a row per point with its position, left and right percentages, a remove button and **Add width point**.
- **Tool** (`W`, in the dock): on the selected vector, click the path to add a point there (the stroke keeps its shape until a handle moves), drag one of a point's two handles to set the width of that side (Alt: both sides), Delete removes the selected point, Esc abandons a drag. Each drag is one gesture.
- **Drawing**: the stroke is the union of one trapezoid per segment (split where a profile point falls) plus a wedge on the outer side of each turn and the caps (`vector/widthProfile.ts`). Canvas 2D and the GPU renderer **fill** that region with the stroke's paint instead of stroking; the SVG export writes it as a filled `<path>` of the outline. The stroke is always centred, joins are bevelled (round when the node's join is round) and dashes do not apply. The bounds overhang follows the widest side.
- **Outline stroke** of such a stroke gives the same region as a vector, profile included.
- **MCP**: `set_stroke` takes `widthPreset` (`uniform | taper | taper-start | lens | bulge | pinch | brush`) or explicit `widthProfile` points (which win over the preset).
- Limits: only vectors vary in width (other shapes ignore the profile); code export draws the uniform stroke; arrowheads keep the nominal weight.

## Brushes

A vector's stroke can be drawn as a row of **tips stamped along the path** instead of a line. The stroke carries a **brush** (`Stroke.brush`, field 40): a `kind`, a `tip` and a few parameters. Distances are **multiples of the stroke weight**, so changing the weight scales the whole brush. Studied from FigCraft's stretch and scatter brushes; implemented from the behaviour, not the code.

- **Kinds**: `stretch` lays tiles of one tip end to end, each `spacing` weights long and one weight wide (the tiles are rescaled a little so a whole number of them fills the path exactly); `scatter` stamps tips of one weight every `spacing` weights, starting on the first anchor (a closed path spreads them evenly round the loop).
- **Tips**: dot, dash (a rounded bar twice as long as wide), square, diamond, leaf. Defined as unit-box path data in `vector/brush.ts`.
- **Parameters**: `spacing` 0.05..64; `scatter` 0..8 (how far a stamp may stray across the path, a total spread in weights); `size_jitter` 0..1 (a stamp is scaled between 1 - j/2 and 1 + j/2; on a stretch tile it scales the width only); `angle_jitter` 0..180 degrees either way; `seed`. A `NONE` kind is the plain stroke and its parameters are not read. Limits in `core.validateBrush`, mirrored by `isValidBrush`; the golden fixture `testdata/golden/stroke_brush.json` runs both.
- **Presets** (data, `BRUSH_PRESETS` and `internal/mcp/brush.go`): `chalk` (fine dots, wide spread, size jitter), `marker` (dash tiles), `dots` (evenly spaced dots), `leaves` (leaf tips, spread and turned).
- **Determinism**: stamps are placed by arc length on the flattened path (the same flattening as the other vector tools) and jittered by a seeded generator (mulberry32, seed mixed with the subpath index). Each stamp takes four draws in a fixed order, so changing one parameter never reshuffles the others. The same document draws the same marks on the canvas, the GPU renderer and in the SVG export.
- **Drawing**: the stamps are plain filled geometry in the node's local space. Canvas 2D and the GPU renderer fill them with the stroke's paint (gradients included); the SVG export writes one filled `<path>`. Every tip is wound the same way and filled **non-zero**, so overlapping stamps merge.
- **Panel**: a vector with a stroke shows **Brush** under Variable width: a preset (or None), the kind, the tip, spacing / length, scatter, size jitter, angle jitter and seed. Each change is one undo step.
- **MCP**: `set_stroke` takes `brush`: `{preset: chalk|marker|dots|leaves|none}` or `{kind: stretch|scatter, tip, spacing, scatter, sizeJitter, angleJitter, seed}`; explicit fields override the preset's.
- Limits: vectors only (other shapes ignore the brush); a brush wins over a width profile and over dashes, and ignores cap and join; at most 5000 stamps per subpath (a closer spacing is widened to fit); a stretch tile is a straight tip rotated to the heading, not bent along a curve, so very tight curves show gaps or overlaps; Outline stroke and code export draw the plain stroke; arrowheads keep the nominal weight; there is no pen-pressure input and no user-defined tips yet.

## Shape builder

**Shape builder** (`Shift+M`, in the dock): select two or more overlapping shapes (rectangles, ellipses, polygons, vectors, groups of them; all in the same parent), then **click** a region to take it as a shape of its own or **drag across** several regions to merge them into one shape; hold **Alt** to remove the regions instead. A tinted preview follows the pointer (red when Alt will remove). With fewer than two shapes selected a click on a shape adds it to the selection.

The shapes are cut along each other's outlines into **regions**: the disjoint pieces of the plane that the same set of shapes covers (two crossing squares make three regions; a shape cut in two by another makes two; a hole stays a hole) (`vector/shapeBuilder.ts`, using the boolean code's `polygon-clipping`). One gesture replaces the source shapes by vectors, one per region, the regions you crossed merged into one (or dropped), each in the style of the topmost shape that covers it, and is one undo step. Limits: only fills make regions (strokes are not cut), and the unmerged regions are separated too, because the sources are replaced.

**Over MCP.** `list_shape_builder_faces { ids }` returns the regions (index, the shapes covering it bottom first, area, bounds, a point inside it, number of holes, in world coordinates); `shape_builder { ids, mode, faces, points }` is the gesture: `faces` picks regions by index, `points` is a path in world coordinates (every region it crosses is picked, as a drag does; one point is a click), `mode` is `merge` (default) or `remove` (Alt). It returns the new vector ids and the deleted source ids. The arrangement is a Go port of `shapeBuilder.ts` (`internal/mcp/shapebuilder.go`) over the outlines the export's live booleans use (`codegen.RegionInWorld`: the same 12-step rounded corners, 96-gon ellipses, flattened curves) clipped with `polyclip-go` instead of `polygon-clipping`. The region areas are golden-tested against the editor's output (`TestShapeBuilderFacesMatchTheEditor`: five scenes including a rounded rectangle, an ellipse and a nested square). The two libraries agree on areas, not on the order of the regions or on which vertex a ring starts from, so a result equals the editor's as a shape, not byte for byte; regions touching only at a point or sharing a coincident edge are the most likely place for the libraries to differ, and that was not stress-tested. The ops are sent one after the other (no transaction on the wire): the new vectors first, then the deletion of the sources.
