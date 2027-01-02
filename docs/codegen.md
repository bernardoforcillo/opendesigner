# Exporting the design as code

Closes the **design -> working app** loop: from the document (scene graph + flows)
to a project that opens in the browser, with the flow transitions wired and the
e2e tests already written. A single implementation, in Go (`internal/codegen`),
used by the CLI, the RPC and the MCP tool.

```
Document ──> screens ──> IR (tree of elements + CSS properties) ──┬─> html     (CSS in a <style>)
                                                                  ├─> react    (Tailwind v4 classes)
                                                                  ├─> leptos   (Rust view! macros, the same CSS inline)
                                                                  ├─> swiftui  (native.go parses the CSS back)
                                                                  └─> compose  (same)
```

The IR is unique: CSS and Tailwind come out of the **same tree**, so they cannot
diverge (the parity script checks this too, see below). The output is
deterministic: same document, same bytes (golden files, PR diffs).

## What is generated

### `react` target (default)

Vite + React 19 + TypeScript + Tailwind v4 (`@tailwindcss/vite`) +
react-router-dom project:

| File | Content |
|---|---|
| `src/screens/<Name>.tsx` | one screen = one component, Tailwind classes |
| `src/App.tsx` | the routes (`BrowserRouter`); the flow's start screen is also mounted on `/` |
| `src/main.tsx`, `src/index.css`, `index.html` | skeleton; `index.css` = `@import "tailwindcss"` + Inter font import |
| `package.json`, `vite.config.ts`, `tsconfig.json` | `dev` / `build` / `test` scripts, dependencies at the current majors |
| `playwright.config.ts` | `webServer` = Vite dev server; `PW_CHROMIUM_PATH` (optional) for an already installed Chromium |
| `tests/flows.spec.ts` | the tests from `opendesigner flow tests`, for every flow |
| `public/assets/<hash>.<ext>` | the document's images |
| `README.md` | how to start it, how the design becomes code, how to regenerate |

Every file has at the top a comment "Exported by opendesigner ... regenerate
with `opendesigner export`" and every element carries `data-node-id="<node id>"`:
the design <-> code link, at almost no cost.

### `html` target

A **self-contained** `.html` file per screen (`<slug>.html`): CSS with one
class per element (`.button-3`) in a `<style>`, navigation between screens
with `<a href>`. The flow's start screen is `index.html`; without a flow,
`index.html` is the list of screens. Images are in `assets/`.

## What a screen is

A **top-level frame** of a page (component masters, which are frames too,
are not) plus any top-level node that a flow references. Component name =
`meta["code.component"]`, otherwise the node's name in PascalCase (`Empty cart`
-> `EmptyCart`, accents removed, duplicates numbered). Route =
`meta["code.route"]`, otherwise `/` + the name's slug.
Screens have a **fixed size** and sit at the top left.

A document with no such frame exports each **page that has a size** (a poster, a page of a report) as one screen:
a white sheet, clipped to its edges, with what is on the page in it. What a master page adds is left
out, and a text that runs from frame to frame is written whole in the first one, past the edge of the page (a warning says so;
a page with only its continuation is skipped). On a page without a size every top-level element is a screen of its own (an icon,
an illustration).

## Mapping rules

The semantics are those of the **editor's canvas** (`web/src/renderer/canvasRenderer.ts`),
not the "typical" ones of a design editor: the exported code must look like the
canvas, not like what you would expect.

| Design | Code |
|---|---|
| Frame with **auto layout** | `display:flex`, `flex-direction`, `gap`, `padding`, `justify-content` / `align-items` from main/cross alignment (also `space-between`); **hug** -> `fit-content`, otherwise fixed size. Children are in flow (`relative shrink-0`): the core has already written x/y, here CSS is told to redo the same arrangement |
| Everything else | positioned container, `absolute` children at `left`/`top` = x/y (relative to the parent, as in the model) |
| Group | positioned wrapper **without paint** | (in the flow of an auto layout parent: a flow box of the union of its children, which hang from a zero-size anchor)
| Frame with **grid** auto layout | `display:grid`, `grid-template-columns/rows`, `gap: <row> <column>`, `justify-items` / `align-items`; children get `grid-column` / `grid-row`; HTML and React (SwiftUI and Compose: see below, docs/layout.md) |
| `clipsContent` | `overflow: hidden` |
| Rotation | `transform: rotate(Ndeg)`, origin at the centre (same clockwise convention as the canvas) |
| Rectangle | `border-radius` clamped to half the shorter side |
| Ellipse | `border-radius: 50%` |
| Fill | **only the first**: colour, `linear-gradient` / `radial-gradient` with the right geometry (see below). A shape without a fill is grey `#ccc`; a frame without a fill is transparent |
| Stroke | `box-shadow` rings: inside = `inset 0 0 0 Wpx`, outside = `0 0 0 Wpx`, center = the two W/2 ones, or one `outline` where they would leave a light line between them (an ellipse, rounded corners, a turned box) and the node cannot take the focus. Several strokes stack in the canvas order |
| Link | the node's `link.url`, **Web link** in the properties panel (http, https, mailto, tel): the element is an `<a>`, a picture is wrapped in one, a heading holds one. Not inside another link or an element that fires a transition; in SwiftUI and Compose it is a comment |
| Alternative text | an image's `alt` property, written in the same section (empty = decorative), else its layer name unless that is a file name |
| Shadow | the **first**: `box-shadow` (the canvas blur is the CSS blur-radius); `drop-shadow()` if the fill is translucent, and for images and vectors; `text-shadow` for text |
| Blur | the **first**: `filter: blur(Rpx)` |
| Opacity | per node and **not inherited by children** (like the canvas): on leaves `opacity`, of the whole node (its border and its shadow do not show through its fill, `web/src/renderer/opacityGroup.ts`), on frames with children the alpha is multiplied into the frame's own colours |
| Text | `div` with `font-family` (the document's family + generic fallback; default `Inter, sans-serif`), `font-size` (16), `font-weight` (400), `line-height` (multiplier, 1.2), `text-align`, colour, `white-space: pre-wrap`, fixed width; `letter-spacing`, `text-decoration`, `font-kerning` and small caps when set. A text with paragraph or character styles is one block per paragraph with its words in `span`s (`richtext.go`; what is left out is in [rich-text.md](rich-text.md)). Gradient -> `background-clip: text`; stroke -> `-webkit-text-stroke` |
| Image | `<img>` with `object-fit: fill` (the canvas stretches it onto the box) pointing to the copied asset; if missing, the canvas **placeholder** (faint box, border, cross) |
| Vector | inline `<svg>`: path with cubics (the `in`/`out` handles are offsets relative to the anchor; without handles `L`), even-odd fill of closed outlines and a 1.5px round stroke, like the canvas |
| Instance | **inline** expansion of the master's subtree, with the overrides (fills / text per master node) and the component properties' effects (hidden layers, text, number attributes, swapped nested components); in react a component set, or a component with properties, is a React component instead (see below) |
| Hidden node | skipped (with the whole subtree) |

**Gradients.** The model gives them in normalised box coordinates; the canvas
colours according to the projection onto the P1->P2 axis. The generator derives
the CSS angle from the axis direction and rewrites the stop positions as
percentages of the CSS length (`|w sin| + |h cos|`), shifted by how far P1 is
from the centre: on a non-square box the "(0,0)->(1,1)" diagonal is not
`to bottom right`. The canvas interpolates **non-premultiplied** colours
(yellow -> transparent pink goes through pinkish yellows), CSS premultiplied:
where two stops have different alphas the segment is split into 8 points
already interpolated the canvas way.

**Angular and diamond gradients.** Angular is `conic-gradient(from <deg> at x y, ...)` in CSS. CSS has no
diamond, but inside each quadrant around the centre the canvas's `|dx|+|dy|` is linear, so the diamond is
four layered `linear-gradient(45|135|225|315deg, ...)` backgrounds, each in a no-repeat tile
(`background-size` / `background-position`) that covers one quadrant; in react they are arbitrary
properties (`[background-image:...]`). A vector's SVG gets a `<pattern>`: 120 wedges for angular, four
rects with a `linearGradient` each for diamond. SwiftUI and Compose keep a radial approximation of the diamond.

**What the code cannot draw is in the warnings**, one line per node and thing: a mesh fill (its average colour), a
gradient, image or mesh on a stroke (one colour), a brush or a variable width on a path (an even stroke), progressive
blur, gradient feather, noise and texture (left out), and the inner shadow of a star, a polygon, an arc or a rectangle with
corners of its own (left out).

## Components (react)

A **component set** exports as ONE file, `src/components/<Name>.tsx`, and so does a
single component that has **properties**. Its props are:

| Design | Prop |
|---|---|
| set axis | optional string union of the axis' options; missing = the first option |
| BOOLEAN property | `boolean`: shows / hides the target layers (`{prop && (...)}`) |
| TEXT property | `string` (a union when it has `options`), printed in the target texts |
| NUMBER property | `number`, written as an inline style (`opacity`, `borderRadius`, `fontSize`) on the targets, beating the class |
| INSTANCE_SWAP property | `ReactNode` slot: `{prop ?? (default content)}`; the default is the nested component (or the property's default component) |

The component `switch`es on the axes and renders the markup of the matching member
(a combination with no member renders `null`). Defaults come from the design: the
property's `default_value`. An instance in a screen becomes `<Button size="L"
label="Buy" />` from its `variant_props` and `property_values`, leaving out what
equals the default. Instances with overrides, or with animation or flow wiring inside,
stay inline, and so does everything in the html target. The same properties still
apply in the inline expansion (`core.EffectsOf`).

## Native targets: SwiftUI and Jetpack Compose

`-target swiftui` and `-target compose` write Swift / Kotlin sources from the **same IR**: `native.go` parses
an element's CSS properties back into a small neutral model (size, position, flex axes, padding, fill,
gradient, radius, shadows, stroke rings, opacity, rotation, text style) and `swiftui.go` / `compose.go` write
it in their own syntax. First fill, first shadow, gradient geometry, stroke alignment and baked opacity are
therefore decided once, in `build.go`, exactly as for html and react.

| Design | SwiftUI | Compose |
|---|---|---|
| Screen (top-level frame) | `struct Name: View` in `Sources/Screens/` | `@Composable fun Name(onNavigate, onBack)` in `screens/` |
| Auto layout | `VStack` / `HStack` (`spacing`, `.padding(EdgeInsets)`, `alignment`); `space-between` = `Spacer(minLength: 0)` between children; main-axis centre / end = the frame's alignment | `Column` / `Row` (`Arrangement.spacedBy`, `SpaceBetween`, `Modifier.padding`, `Alignment`) |
| **Grid** auto layout | `Grid` / `GridRow` (iOS 16+), `gridCellColumns` for column spans, fixed tracks as `.frame(width:height:)` on the cell, fr tracks as `.frame(maxWidth: .infinity)`; row spans / overlapping cells fall back to `ZStack` + the core's computed `.offset` (warning) | `DesignGrid(columns, rows, columnGap, rowGap, ...)`, a generated `components/DesignGrid.kt` (a custom `Layout`: fixed, hug and fr tracks, gaps, spans, in-cell alignment); children carry `Modifier.gridCell(col, row, colSpan, rowSpan, fillX, fillY)` |
| Everything else | `ZStack(alignment: .topLeading)`, children `.frame(...)` + `.offset(x:y:)` | `Box`, children `Modifier.size(...)` + `.offset(x, y)` |
| hug | no fixed `.frame` on that axis | no fixed size on that axis |
| fill the parent (`LayoutSizing` fill) | `.frame(maxWidth: .infinity)` / `maxHeight` | `Modifier.weight(1f)` / `fillMaxWidth()` / `fillMaxHeight()` |
| Fill | `Shape().fill(Color / LinearGradient / RadialGradient)` | `Modifier.background(Color / Brush.linearGradient / radialGradient, shape)` |
| Corner radius, ellipse | `RoundedRectangle(cornerRadius:)`, `Ellipse()` | `RoundedCornerShape`, `CircleShape` (a non-square ellipse is a pill) |
| Stroke | `strokeBorder` (inside), `stroke` (centre), `stroke(...).padding(-w/2)` (outside) | `Modifier.border` (always drawn inside) |
| Shadow | `.shadow(color:radius: blur/2, x:y:)` | `Modifier.dropShadow(shape, Shadow(...))` (Compose UI 1.9) |
| Blur, opacity, rotation, clip | `.blur`, `.opacity`, `.rotationEffect`, `.clipShape` | `.blur`, `.alpha`, `.rotate`, `.clip` |
| Text | `Text` with `.font(.custom(family, size:).weight(...))`, colour, alignment, line spacing, `.frame(width:)` | `Text(text, color, fontSize, fontWeight, lineHeight, textAlign)` with `Modifier.width` |
| Image | `Image("img_<hash>")` from an image set in `Sources/Resources/Assets.xcassets` | `Image(painterResource(R.drawable.img_<hash>))` from `res/drawable-nodpi` |
| Vector | `Path { p in ... }` with `.fill(style: FillStyle(eoFill:))` / `.stroke(style: StrokeStyle(...))` | `Canvas` + `PathParser().parsePathString(d)` with fill type and `Stroke` (cap, join, miter, dashes) |

**Components** reuse the react registry (`react_components.go`): a component set, or a component with
properties, is ONE `View` (`Sources/Components/Name.swift`) or `@Composable` (`components/Name.kt`) whose
parameters are the set's axes (a string, first option by default) and the properties (boolean = show / hide,
text = string, number = the target attribute, instance swap = `AnyView?` / `(@Composable () -> Unit)?`
slot with the default content as fallback). The body `switch`es / `when`s on the axes. An instance is
`Button2(size: "L", label: "Buy")`; what it leaves out is the default. Names that clash with the framework
(`Button`, `Text`, `Card`...) get a suffix. Instances with overrides stay inline.

**Flows**: the element that fires a transition becomes a `Button { router.go(.home) }` (SwiftUI, a
`Router` object over a `NavigationStack`) or gets `Modifier.clickable { onNavigate("Home") }` (Compose, a
`NavHost`); `back` transitions call `router.back()` / `onBack()`. Transitions without an element become an
accessibility action on the screen's root. Key and auto triggers are left as comments (with the `// flow:`,
guard and effect lines). Every element is preceded by a `// Name (data-node-id="...")` comment: the link
between design and code, which is also how the editor finds a screen's file.

**Grid**: the cells are resolved by the core's own placement (the CSS leaves auto-placement to the browser),
so both targets get explicit cells. `Grid` shares spare room between fr columns equally: different fr weights,
and cells spanning fixed or fr tracks, are approximated (warnings). Compose honours all of it. Children out of
the flow (absolute) sit over the grid.

**CSS custom properties per variable mode (html).** By default the export writes the value of each node's active mode as a
literal. With `opendesigner export -target html -css-vars` (`Options.CSSVariables`) a property bound to a variable keeps that
value as a fallback and reads a custom property -- `background-color: var(--theme-color-surface, #0f0)` -- and the stylesheet
defines it once per mode: the collection's first mode on `:root`, then `[data-mode-theme="dark"]{...}` for every mode. Setting
that attribute on `<html>` (or any element) switches the page's mode without regenerating; a subtree pinned to a mode in the
document carries the attribute itself. Bound today: a fill's colour (shapes and text), opacity, corner radius and font size;
spacing and padding stay literal (their CSS is a shorthand), and the other targets ignore the option. `internal/codegen/tokens.go`.

**Not exported** (reported as warnings and in the generated README): animation clips, blend modes,
background blur, inner shadows, wrapping auto layout, vector gradient fills and gradient text (first stop
used), outside / centred strokes in Compose (drawn inside), text strokes, formatting inside a text (it takes the text's own style). Custom fonts are named but not bundled.
Screens have a fixed size.

**Not verified by a compiler**: the sources are checked by golden tests and string assertions, not compiled
(there is no Swift or Kotlin toolchain in the repo's CI). Treat the first build as the real test.

## `leptos` target (Rust)

`-target leptos` writes a client-side [Leptos](https://leptos.dev) 0.8 project built with [Trunk](https://trunkrs.dev).
Unlike the native targets it does not parse anything back: like html it writes the IR's CSS properties as they are,
in an inline `style="..."` attribute on every element of a `view!` macro, so fills (gradients included, the diamond
as its exact four layers), strokes, shadows, filters, text and inline SVG vectors come out as in the html target.

| File | Content |
|---|---|
| `src/screens/<name>.rs` | one screen = one `#[component]` whose `view!` holds the markup (`snake_case` file, PascalCase function) |
| `src/components/<name>.rs` | one component set (or a component with properties) = one `#[component]` with props |
| `src/app.rs` | `leptos_router` routes (`<Routes>` / `<Route path=path!("/cart") view=Cart />`); the start screen is also on `/` |
| `src/main.rs`, `Cargo.toml`, `index.html` | `mount_to_body(App)`, dependencies (`leptos` with `csr`, `leptos_router`, `web-sys`), the Trunk page with the base CSS and fonts |
| `public/assets/<hash>.<ext>` | the document's images (`<link data-trunk rel="copy-dir">`) |
| `tests/flows.spec.ts`, `playwright.config.ts`, `package.json` | the **same** Playwright tests as the react target; the config starts `trunk serve --port 5173` |

Components: the set's axes are `String` props (the first option by default), a BOOLEAN property is a `bool`
(`{icon.then(|| view! { ... })}`), a TEXT property a `String` (`{label.clone()}`), a NUMBER property an `f64` written into
the target's inline style (`format!("... opacity: {}", fade)`), an INSTANCE_SWAP property an `Option<ViewFn>`
slot (`match &icon { Some(f) => f.run().into_any(), None => <default content> }`). The component `match`es on the
axes (`format!("{}|{}", size, kind)`), and a combination without a variant renders `()`. An instance becomes
`<Button size="L" label="Buy" icon=true />`. Prop names are snake_case (`buttonSize` -> `button_size`).

Flow wiring is the react target's: the trigger element gets `role="button"`, `tabindex`, `aria-label`, `on:click` and
`on:keydown` (Enter) calling `use_navigate()`, a pointer cursor and its `data-testid`; a transition without an element is a
visually hidden `<button>` in a transparent `<nav>` (1px, top-left); `key` triggers are one `window_event_listener` removed
with `on_cleanup`; `back` goes back in the browser history; `auto` is a comment. `// flow:`, `// guard:`, `// effect:` and
`// chain:` (the if / else if position, see [flows.md](flows.md)) lines are Rust comments next to the element. A route the
router's `path!` cannot take (`/p/[slug]`) is mounted as `/p/:slug` and reported as a warning.

**Not exported**: animation clips (a warning and a README note). Screens have a fixed size.

**Verified with a compiler** (unlike Swift and Kotlin): `go test ./internal/codegen` checks goldens and strings, and
`OD_CARGO_CHECK=1 go test ./internal/codegen -run LeptosCompiles` runs `cargo check` (`RUSTFLAGS=-D warnings`) on the shop,
button-set and card-with-swap projects; the same dump (`LEPTOS_OUT=dir`) was also checked for images, vectors with
angular / diamond patterns, key / back / auto triggers and animated documents. **Not run**: `trunk build` / `trunk serve`
(no wasm target or browser here), so the wasm bundle and the generated Playwright tests have not been executed.

## Flow wiring

For every transition of the chosen flows:

- the **element** (`elementId`) is the trigger: `onClick={() => navigate("<route>")}`,
  `role="button"`, `tabIndex={0}`, `aria-label` = the transition's label,
  `cursor-pointer` class, and `data-testid` from `meta["test.id"]` (in the html
  target the element becomes an `<a href>`);
- a transition **without an element** (or a second one on the same element)
  becomes a `<button>` in a visually hidden `<nav>` (1px transparent at the top
  left, in the accessibility tree with the label's name);
- `key` trigger -> `keydown` listener (the label is the key); `back` ->
  `navigate(-1)`, on the element it was drawn on like any click (in the html
  target, a link to the screen it returns to); `auto` -> just a comment;
- `// flow: <id>`, `// guard: ...`, `// effect: ...` comments next to the trigger.

This way the locators of the generated tests (`getByTestId`, `getByText`,
`getByRole('button', { name })`) find the elements in the real DOM. Flow screens
without `code.route` get the default route **before** the tests are generated
(on a copy of the document: yours does not change), so no test is
`fixme` because of a missing route.

> The hidden `<nav>` does **not** use Tailwind's `sr-only`: that utility clips
> the element (`clip`) and Playwright, which checks who receives the pointer
> before clicking, gives it to the screen's root ("intercepts pointer events").

## Animations

The document's **clips** (`Document.clips`, see [animation.md](animation.md))
become animations in the exported code. A clip's **target** is the element
that carries the trigger; the animated elements are the target itself and its
descendants (a track outside the target is ignored with a warning). Tracks
on nodes inside a component instance are not animated.

Values in code space (the design is absolute, the code is **relative**
to the position that CSS/Tailwind have already written):

| Property | react (Motion) | html (CSS) |
|---|---|---|
| `opacity` | `opacity` (absolute) | `opacity` |
| `x`, `y` | `x`, `y` = **delta** from `node.x`/`node.y` | `--od-x`/`--od-y` (registered with `@property`) read by `translate` |
| `scale` | `scale` | `scale` property |
| `rotation` | `rotate` = **delta** in degrees from `node.rotation` | `rotate` property (composes with the base `transform: rotate()`) |
| `draw` | `pathLength` of the stroke's `motion.path` | `pathLength="1"` + `stroke-dasharray: <v> 1` |

### `react`: Motion

`package.json` adds `"motion": "^14.0.0"` **only** if the document has clips
(an export without clips is identical to before). Every element with tracks
becomes `motion.div` (or `motion.img`; a vector with `draw` has a `motion.path`
inside the `<svg>`) and receives a `<name>Variants: Variants` constant with one
variant per trigger, which **merges** the clips that touch it (one constant per
element and not per clip: an element touched by several clips still has a single
`variants`; the comment above each constant names the clips). The **target**
carries the labels:

| Trigger | On the target | Variant |
|---|---|---|
| `enter` | `initial="initial" animate="animate"` | `initial` (first keyframe) + `animate` |
| `loop` | like `enter` | `animate` with `repeat: Infinity`, `repeatType: "reverse"` if yoyo, otherwise `"loop"` |
| `hover` | `whileHover="hover"` | `hover` |
| `tap` | `whileTap="tap"` | `tap` |
| `manual` | none (a comment) | variant named after the clip (`animate="<name>"` or `useAnimate`) |

The labels propagate to descendants with `variants` (it is Motion's mechanism),
so hovering the target animates the children. For each property: keyframes
as an array, `times` (0..1 of the clip's duration), `ease` per segment (a string
if the same everywhere, an array otherwise), `duration`/`delay` in seconds, `repeat`.
If the first keyframe is not at 0 (or the last is not at the end) a "hold"
endpoint is added. `spring` comes out as `cubic-bezier(0.32,0.66,0.1,1)`, the
Bézier that best approximates the engine's critically damped spring
(`web/src/animation/engine.ts`, maximum deviation 0.04): Motion has no
per-segment springs.

### `html`: CSS, no dependencies

For each track a `@keyframes` (percentages of the clip's duration, the segment's
easing in `animation-timing-function` in the keyframe that opens it; keyframes
at the same time are spaced 0.0001% apart so they do not merge) and an
`animation:` entry with fill-mode `both`, `alternate` if yoyo, `infinite` or `repeat+1`.

- `enter`/`loop`: `animation:` on the element.
- `hover`/`tap`: `.target:hover .element { animation }` and `:active`; the rule
  **repeats** the base animations (and, for `:active`, the hover ones): changing
  the `animation` list restarts those that are no longer there.
- `manual`: `.target.<variant> .element`: it starts by adding the class
  `<variant>` to the target (`el.classList.add("highlight")`).

### Reduced motion

Both targets follow the system's "reduce motion" setting. `react`: the routes sit in
`<MotionConfig reducedMotion="user">` (movement, scale and rotation jump to their end,
fades stay). `html`: a `@media (prefers-reduced-motion: reduce)` block takes every
animation that ends straight to its end and does not start the endless ones.

### Limits of the animated export

- Browsers: `translate`/`rotate`/`scale` as properties and `@property` (Chrome 104+,
  Safari 16.4+, Firefox 128+). They are not needed in the react target.
- `opacity` on a frame **also fades the children** (CSS semantics); the canvas's
  static opacity is not inherited.
- Leaving hover/tap **snaps back** to the base state in the html target
  (in react Motion animates the return).
- `draw` only on vectors (on rect/ellipse/frame, drawn as boxes, it is
  ignored with a warning). With a round-capped stroke, at `draw = 0` a
  dot remains (the same in Motion).
- No morph, no stagger, no scroll trigger (see animation.md).

## Usage

### CLI

```sh
opendesigner export [-workspace DIR] [-doc ID|NAME | -json FILE] [-assets DIR]
                    [-target react|html|swiftui|compose|leptos] [-out DIR] [-flow ID] [-force]
```

- loads the document **offline** from the workspace (like `opendesigner flow`),
  or a protojson `Document` with `-json` (and `-assets DIR` with files
  named after the hash);
- prints the list of files written; warnings (missing assets...) go to stderr;
- refuses a non-empty destination directory, unless `-force`.

### RPC

```proto
rpc ExportCode(ExportCodeRequest{doc_id, target, flow_id}) returns (ExportCodeResponse{files{path, content}, warnings})
```

Computed by the server on the current snapshot and with the workspace's assets.
Unknown `target` or `flow_id`: `InvalidArgument`. It is what the editor will call
to offer "Export code".

### MCP

`export_code { outDir, target?, flowId?, force? }`: calls the RPC and writes the files
into `outDir`; the tool description explains to the agent how the design maps
to code and which meta to write (`code.route`, `code.component`, `test.id`,
`test.text`) to get tests that find the elements.

## From the design to the tested app

```sh
# 1. draw the screens (frames) and the flow in the editor; write test.id / test.text
#    on the trigger elements and code.route on the screens (set_node_meta, or by hand)
opendesigner flow check -doc Shop                    # does the graph have problems?

# 2. export
opendesigner export -doc Shop -target react -out ./app

# 3. start
cd app && npm install && npm run dev                 # http://localhost:5173

# 4. the e2e tests generated from the flows
npx playwright install chromium                      # first time only
npx playwright test

# 5. how much of the design is built and tested?
cd .. && opendesigner flow coverage -doc Shop -repo ./app
```

`flow coverage` finds the exported screens (the node's route, `code.route`,
appears in the code) and the tested transitions (the generated tests annotate
them with `// flow:<id>`): write `code.route` in the meta of the document's
screens, not only in the code. The exported files' headers do not carry the
generated-file marker of `opendesigner flow tests`, precisely because the
exported screens **are** the implementation.

The exported code is a **starting point**: regeneration does not merge and
overwrites the files. To evolve the app by hand, export once and work on the
code from then on (the `data-node-id` and `// flow:` stay as the trace back to
the design).

## Verification

Three levels, all repeatable.

**1. Go tests** (`go test ./internal/codegen/`): golden files (`testdata/`,
`-update` to rewrite them) for auto layout, absolute positioning, rotation,
gradients, strokes, shadows and blurs, text, ellipse, present and
missing images, vectors, instances with overrides, hidden nodes, clipping and
flow wiring; `tailwind_test.go` table for the property -> class mapping; tests
on determinism, names, assets, errors.

**2. Pixel parity** (`pnpm export-parity`, in `web/`): exports the gallery
(`scripts/gen-export-samples`, ten screens covering everything above),
renders it in Chromium at DPR 1 and compares it with what the **editor's
canvas** (`drawScene`) draws on the same screen. Then it repeats the comparison
between the `html` target and the compiled React project (Tailwind), which must
give the same pixels. It saves editor / export / difference in `web/export-parity-out/`.

Results (mean difference 0..255 and maximum over the pixels **outside the text**,
percentage of pixels with a difference > 32):

| Screen | mean | max | % > 32 |
|---|---|---|---|
| Shapes | 0.12 | 20 | 0 |
| Strokes | 0.27 | 124 | 0.12 |
| Gradients | 0.17 | 3 | 0 |
| Effects | 0.12 | 12 | 0 |
| Containers | 0.14 | 5 | 0 |
| AutoLayout | 0.09 | 20 | 0 |
| Vectors | 0.17 | 92 | 0.002 |
| Images | 0.01 | 22 | 0 |
| Instances | 0.17 | 44 | 0.02 |

Thresholds: outside the text at most 0.5% of pixels with a difference > 32 and a
mean < 0.5. The residual differences are the anti-aliasing of curved or rotated
edges (Skia does not do the same in canvas and in CSS), not geometry. Html versus
React: difference **0** on all screens.

**Text is measured separately and with a wider threshold** (mean < 16/255
inside the text rectangles, which are excluded from the strict comparison; measured:
11.0 on the Text screen, 5.5 on Instances). Canvas and DOM do not do the same
anti-aliasing nor the same baseline: the canvas puts it at 0.8em from the top
edge of the line, CSS uses the font's real ascent. With Inter the text comes out
lower by 0.064 of its size, whatever the line height: 1px at 16px, 3px at 48px,
12px on the poster template's 190px headline. It is a difference by construction,
not a defect to fix. It is also the only visible one on the templates: with every
text moved up by that much, the fifteen template screens and the poster match the
canvas (mean difference below 0.6/255).

**4. Animations** (`pnpm export-anim-app`, in `web/`): exports `samples.AnimDemo`
(one clip per trigger) in the two targets, builds the react app (`npm install`,
`tsc` + `vite build`) and runs in Chromium a Playwright test that samples
opacity, transform and stroke **over time** and under hover/tap, for react+Motion and
for html+CSS.

**3. Real app** (`pnpm export-app`, in `web/`): exports the example flow
Login -> Home -> Detail, `npm install`, `tsc` + `vite build`, and runs the
generated Playwright tests against the app in Chromium: they pass. It needs the network.

## Known limits

- **Text**: metrics and wrapping are the browser's, not the canvas's
  (see above). The Inter font is imported from Google Fonts; other families must
  be made available by the app. The text stroke is only one (the first) and always
  centred; a stroke with a gradient falls back to the first colour (this holds for all
  strokes: a `box-shadow` ring cannot be shaded).
- **Shadows**: the shadow follows the fill (a frame without a fill has none:
  the canvas would cast it from the stroke alone, `box-shadow` cannot do that). On a
  translucent container it is a `box-shadow`, which CSS does not paint inside the box.
  On vectors the canvas shades fill and stroke separately (a slightly darker
  shadow on the edge); here it is a single `drop-shadow`.
- **Layer blur** on a container: in CSS it also blurs the children, in the
  canvas it does not.
- **Vectors**: like the canvas, the model's `strokes` are not drawn; the
  outline is always the 1.5px stroke in the fill's colour.
- **Instances**: expanded inline (html always), except in react an instance of a
  component set or of a component with properties, which calls a React component
  (next section). The master's `test.id`s are not carried into the instances (they
  would be duplicated).
- **No constraints/responsive**: screens have a fixed size.
- Only **top-level** nodes can be screens; a nested flow node
  is omitted (with a warning).
- **Images** are copied only if the asset is reachable (the server's workspace,
  or `-assets` with `-json`); otherwise placeholder and warning.
- Flows with free-text triggers (hover, long press) cannot be simulated
  by the generated tests: they stay `fixme`, as for `opendesigner flow tests`. `auto` transitions are
  parked the same way, as "to be wired", until the app moves on by itself.
