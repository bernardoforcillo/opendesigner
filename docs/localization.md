# Localization

The editor's interface can be shown in another language, switched live from the document menu
(Language) or, on the Home, from the language box in the header. The approach follows
[FigCraft](https://github.com/storytold/figcraft)'s (one catalog per language, English text as the key,
language from preferences or the browser, plural forms), written from scratch for the web UI.

## What exists

- **Core** (`web/src/i18n/core.ts`): `{name}` interpolation, plural selection with `Intl.PluralRules`,
  and the matching of a browser tag to a catalog. Pure functions, no React.
- **Catalogs** (`web/src/i18n/locales/<code>.ts`): one typed file per language. `en.ts` is the source;
  its keys are the English text as the code writes it. The other files are typed
  `Record<MessageKey, Message>`, so a missing key is a compile error. Only `en` is in the first
  script; the others are fetched on demand (see "How catalogs load").
- **Store and hook** (`web/src/i18n/index.ts`): `useLanguage` holds the choice (`system` or a code) and
  the language in force; `useT()` returns `{ t, tn, tx, lang }` and redraws the component on a switch;
  `currentT()` is the same outside React. No provider is needed. Also sets `<html lang>`.
- **Language choice**: stored in `localStorage` (`od.language`); `system` (the default) takes the first
  of `navigator.languages` that has a catalog, else English. `fr-CA` reads `fr`, any `pt` reads `pt-BR`,
  `zh`, `zh-CN`, `zh-SG` and `zh-Hans` read `zh-Hans`; Traditional Chinese (`zh-Hant`, `zh-TW`,
  `zh-HK`, `zh-MO`) has no catalog and reads English or the next browser language.
- **Pickers**: the document menu section Language (`ui/shell/DocMenu.tsx`) and the select on the Home
  (`i18n/LanguageSelect.tsx`). Each language shows in its own name, and a draft says so.

## How catalogs load

Only English is part of the first script: it is the fallback and the source of the keys. Every other catalog is its
own chunk (`LOADERS` in `i18n/index.ts`, one dynamic import per language), fetched when its language becomes the one
in force. `CATALOGS[code]` is an empty object until then, so `translate` and `currentT()` stay synchronous and read
English for a catalog that has not arrived.

- **Startup.** `initLanguage()` returns a promise that resolves once the catalog of the language in force is here, and
  `main.tsx` draws the root after it, so a non-English interface never flashes English. It never rejects: if the chunk
  cannot be fetched the interface starts in English and the stored choice is kept for the next visit.
- **A switch.** `useLanguage.getState().set(choice)` switches at once when the catalog is loaded. Otherwise it fetches
  the catalog and switches when it arrives (the choice, `od.language` and `<html lang>` change only then); if the fetch
  fails, or the person chose again meanwhile, nothing changes. A failure is not remembered: the next choice tries again.
- **Redraw.** When the catalog of the language in force arrives, the store's `revision` goes up and every `useT()`
  component redraws out of the English fallback.
- **Helpers.** `loadCatalog(code)` (resolves `true` / `false`, never rejects), `isCatalogLoaded(code)`,
  `registerCatalog(code, catalog)` and `loadAllCatalogs()`.
- **Tests.** The shared Vitest setup (`src/test/setup.ts`) awaits `loadAllCatalogs()`, so in a test every catalog is
  there and a switch is synchronous: `set("it")` and assert at once, or read `CATALOGS.de` directly. A test that calls
  `vi.resetModules()` gets a fresh `@/i18n` with English only and must call `loadAllCatalogs()` itself if it needs
  another language; `i18n/lazy.test.tsx` uses exactly that to test the loading.
- A string read through `translate` or `currentT()` **when a module loads** is read before the catalog arrives and
  stays English (it would not follow a switch either: see "Migrating more strings", step 6).

## Editor only

The language is a **per-person browser setting** (`od.language` in `localStorage`, or the browser's languages for
`system`), not part of the document, so MCP cannot switch it and an agent never sees a translated interface. MCP has
one read-only tool, `list_ui_languages` (code, own name, whether the catalog is still a machine draft), kept in step
with `LANGUAGES` by a test. Document content (layer names, text) is never translated, and what the server or MCP
returns stays English.

## Languages and their status

| Code | Language | Status |
| --- | --- | --- |
| `en` | English | source |
| `es` | Spanish (tú) | machine draft, needs native review |
| `fr` | French | machine draft, needs native review |
| `de` | German (Sie) | machine draft, needs native review |
| `it` | Italian (tu) | machine draft, needs native review |
| `pt-BR` | Brazilian Portuguese | machine draft, needs native review |
| `ja` | Japanese | machine draft, needs native review |
| `zh-Hans` | Simplified Chinese | machine draft, needs native review |

The non-English catalogs were drafted by a machine and nobody has reviewed them. Flip `draft` to `false`
in `LANGUAGES` (`i18n/index.ts`) once a native speaker has approved a catalog. Style notes: French puts a
no-break space before `: ; ? !`; German uses formal address (Sie), Spanish and
Italian the informal one (tú, tu); Brazilian Portuguese uses Brazilian words
(arquivo, tela, você); Japanese is concise without です/ます and with full-width punctuation; Chinese uses
full-width punctuation. Japanese and Chinese have no plural forms, so their plurals give only `other`.

## Dates and numbers

`i18n/format.ts` formats with the **interface language**, not the browser's: `formatDate(seconds, options)`,
`formatNumber(n, options)` and `formatRelative(value, unit)` wrap `Intl` (formats are cached per language and options).
The comment, version, share and Dev-mode dates and the Home's "Edited ..." line use them, and `relativeTime` (Home) says
"hace 3 horas" in Spanish; in English it keeps its short wording ("3 hours ago"). Time labels on the animation timeline
(`animation/timelineLogic.ts`) and the properties panel's percent field are still formatted for English / the browser.

## What is translated so far

The top bar, the tool dock (labels, tooltips, undo/redo, Present), the document menu, the Home (headings,
empty state, join field, document cards with plural counts) and the headings of the properties-panel
sections (the `Section` component translates its title), the Versions dialog, the Share dialog, Insert table, the Comments panel, Page setup, Fonts, Variables, Styles, Find and change, Data merge, the Preflight panel (its messages included), the Export PDF dialog, Object styles, the Layers and Pages panels, the page bar, the properties panel header and common controls (segmented choices, align, text and stroke fields), and the per-section controls (auto layout, effects, styles, shapes, gradients, constraints, layout grids, export, variables) through the shared controls and the prototype player's controls. The Whiteboard, Diagram, Links, Story, Ink manager, Object tools, Swatches, Layers, Plugins, Long documents, Book metadata and
Component dialogs are translated too (chrome, status lines and the labels they build; the Plugins API reference, the ONIX
completeness messages and the text-check messages come from libraries and stay English).
The Components panel and the Board's facilitation strip are translated as well.
The Flow panel (trigger, animation and problem labels included), the screen metadata editor, the connector controls,
the canvas onboarding (its checklist and the names and taglines of the templates it offers), the status bar, the presence bar
and the text editor's style bar are translated too; the problem messages of the flow analysis come from the server and stay
English, as do guard and effect expressions and the `if` / `else` keywords.
The rest of the properties panel is translated as well: effects (shadows, blend modes, progressive blur, noise, texture,
glass), auto layout and its grid tracks, fill and gradient controls, shape, arrowhead and per-side stroke controls, paint and
effect styles, layout grids, text wrap, text on a path, anchored objects, table cells, threaded text frames and columns,
object style, layer and image link, brush, variable width, path tools and the instance commands. So are the Publishing
Styles panel and control strip, the animation clip's settings and paint pad, and the names and taglines of every template
on the Home, the blank ones included. There the option tables hold catalog keys typed `MessageKey` and the component
translates them at render.
The typography controls, the stroke dash, cap and join controls, the size limits and grid placement of
`ui/LayoutRelationControls.tsx`, the variable bindings, the boolean and vector tool strips, the zoom menu, the context
menu, the share button, the notices of the editor page (connection lost, change rolled back) and its panel tabs, the
renderer toggle, the document name, the Libraries dialog, the Versions dialog's merge-back section, the prototype player
(device, path and variables menus), the whole animation timeline (clip list, transport, track area, keyframe inspector,
property, preset, effect and sound menus, easing, effect text dialog) and, on the Home, the vertical names, headline,
intro and journey (keys in `@/verticals`, translated at render), the delete dialog, the start errors and the "document not
found" page are translated too.

Still English, on purpose or for now:

- The names of the EffectCraft effects (some three hundred, in the generated `animation/fx/catalog.ts`) and the
  parameter labels only one or two effects have. See "Text built outside React" for what of that catalog is translated.
- Guard and effect expressions (inside a translated reason too: "Richiede cart=full"), and whatever the server, MCP or
  an exception says: such a message is shown inside a translated sentence ("Could not create the document: {error}").
- The access role in the Share dialog's "You have {role} access" sentence and the vertical id on a Home document card:
  both are ids shown as written.
- Default names written into the document ("Style 1", "Fill 1", "Text frame", a branch's "(copy)") because they are
  content, units (px, pt, ppi, %, ms, °), single-letter axis labels, format and product names (PNG, SVG, PDF, EPS, GPU,
  CPU, CanvasKit, ONIX, CMYK), and a layer's kind shown in place of a missing name.

A context-menu entry whose label is a name from the document (a component to swap to) carries `literal: true` and is
shown as written; every other entry is a catalog key. The stroke cap and join groups are labelled "Stroke cap" and
"Stroke join" because "Join" already means joining a document on the Home.
A string with no catalog entry shows as written, so the interface is never half-blank.

## One English word, two meanings

Because the key is the English text, one word would get one translation. When the same word means two things on
screen, the second meaning's key carries a **context** after a `|`: `"Screen"` is an app screen and
`"Screen|blend mode"` the blend mode. English shows the text before the `|` (the `en` catalog is built that way, and
its type says so: `PlainText<K>` in `i18n/core.ts`), and every other catalog translates each key on its own
("Schermata" and "Scolora" in Italian). The context is only there to tell the meanings apart and to tell the
translator which one it is; it is never shown.

- A contextual key is a `MessageKey` like any other: it goes in `PLAIN` and in every catalog, the parity test covers
  it, and `t`, `tx` and the shared controls take it as they take a plain key (`<NumberField label="Light|glass effect" />`).
- A string that is not a key is shown as written, `|` included: document content (a layer named `Hero|v2`) can reach a
  self-translating control and must not lose half its name. The compiler rejects a mistyped contextual key passed to `t`.
- `|` is reserved: a test checks that a key has at most one, that the plain word before it is a key too, and that no
  translation contains it. Keep the plain key for the first or commonest meaning and add a context only for a meaning
  that needs another word in some language; do not add contexts in advance.

The keys that have one today:

| Key | Meaning | The plain key is |
| --- | --- | --- |
| `Screen|blend mode` | the blend mode | an app screen |
| `Light|glass effect` | the strength of the glass effect's light | the light theme |
| `Weight|grid track` | the `fr` weight of a grid track | a font weight |
| `Weight|stroke` | the thickness of a paragraph rule or border (Styles dialog) | a font weight |
| `Square|stroke cap` | the square stroke cap (it agrees with "Round" and "Butt" there) | the shape (arrowhead, brush tip) |
| `Draw|animation` | the animation preset and the timeline property | the verb (the "Draw" step) |

Still sharing a key: the effect categories "Paint", "Channel", "Transition", "Generate" and "Matte" have no second
use on screen today, so they keep their plain keys; and the EffectCraft parameter labels "Center", "Spread", "Tracking"
and "Weight" are not looked up at all (see the list in `animation/fx/labels.ts`), so they stay English rather than
read as the alignment, the page spread or the font settings.

## Text built outside React

Three kinds of text are composed by a module that is not a component. Each stays English when nobody passes a
translator, so its own tests and any caller outside the editor read what they always did.

- **The actions palette.** `buildPaletteActions(options, translator)` (`ui/shell/paletteActions.ts`) and
  `useDocumentActions()` (`ui/shell/documentActions.ts`) build the list **in the language in force**; the editor page
  passes `translator(lang)` and rebuilds the list on a switch. So `PaletteAction.label` and `.group` are what is on
  screen, and `rankActions` (`store/actions.ts`) matches what the person types in their language with no change to
  its tiers. In a language other than English each action also carries `alt: { label, group }`, its English text,
  which the ranking tries when the text on screen does not match: "undo" still finds "Annulla". A source of actions
  that sets no `alt` (a test, a plugin) is ranked on its label and group only. Mode and panel names are placed in a
  sentence key ("Go to {mode}", "Show {panel}") after being translated themselves.
- **The name of a timeline track.** `propLabel(prop, layerName, tx)` (`animation/timelineLogic.ts`) takes the
  component's `tx` as its third argument and composes the label with it: the built-in names, "Layer" / "Inner layer" /
  "Outer layer", "(none)", "(missing)", "file {id}" and the "{label}: {value}" pattern are catalog keys. Of the
  EffectCraft catalog, **every category** is a key (a test checks it) and so are the **parameter labels many effects
  share**, listed in `animation/fx/labels.ts` (`fxParamLabel`); the effect text dialog uses the same list. A label
  is translated only when it is on that list, not whenever the catalog happens to hold the same English text:
  "Center" there is an alignment and "Spread" a page spread. Effect names and the other parameter labels show as
  EffectCraft writes them, and so does what the document holds (the effect's text, the layer's name).
- **Why a prototype transition is locked.** `flow/prototype` returns the reason as data (`why: BlockReason`) next to
  its English sentence (`reason`), and the player calls `blockText(why, tx)`. The sentence and the words that join
  the failed terms ("and", "or") are translated; the guard's own text is an expression of the document and is not.

## Shared controls translate themselves

`NumberField`, `ColorField`, `IconButton`, the design system's `Button` (when its child is a plain string), `SegRadio` /
`SegButtons` and `Section` look their label up in the catalog (`tx`), and show it as written when it has no entry. So a
panel built from them is translated by adding its labels to the catalogs, with no change in the panel; the per-section
controls of the properties panel (auto layout, effects, styles, shapes, gradients, constraints, grids, export, variables)
work this way. What the primitives cannot reach (the text of `<option>`s, plain text nodes, labels built from a name) uses
`t` / `tn` from `useT()` in the component, called before any early return. No component reads the language through
`currentT()` at render any more (it would not redraw on a switch); `currentT()` is right inside a callback, where a
captured `t` could be stale. Because the lookup is by English text, a **user-written string must not be
passed as a label**: a layer called "Fill" would read "Relleno". Names that come from the document go in as children of a
raw element, not as a label; where the control needs the name as its label, `ColorField` takes `literal` and shows it as
written (the instance overrides of the properties panel label each field with the layer's name), as a context-menu
entry does.

## Migrating more strings

1. Add the English text to `PLAIN` in `locales/en.ts` (or to `PLURALS` with `one` / `other` forms, using
   `{n}` for the count). The text is the key: keep it exactly as the code would show it.
   If the word is already a key with another meaning, give the new meaning a context: `"Word|what it is here"`
   (see "One English word, two meanings").
2. Add the same key to every other catalog. The compiler lists the ones you missed; the parity test
   (`i18n.test.tsx`) fails if a catalog has different keys or a different set of `{placeholders}`.
3. In the component, `const { t, tn, tx } = useT();` and replace the literal:
   `t("Undo")`, `t("Open {name}", { name })`, `tn("{n} screens", count)`. Use `tx(label)` only for a
   label that arrives as a prop or comes from a table, where the key is not a literal.
   Do not build a sentence from pieces (`"Delete " + name`): translate the whole sentence with a
   placeholder, since word order differs.
4. If the component is used in a loop or has a local variable called `t`, destructure under another name
   (`const i18n = useT()`), as `ToolDock` does.
   A sentence with a word in bold or in `<code>` is still one key: translate it whole and cut it at the placeholder
   (`t("This document is a branch of {name}.").split("{name}")`), as the Versions and Share dialogs do.
   Behaviour must never read a translated label: mark the element (`data-keyframe`) instead of testing its `aria-label`.
5. Attributes count too: `aria-label`, `title`, `placeholder`. Tests that look elements up by their
   English name keep working, because the default language in a test is English.
6. A string read when the page loads (a module constant) will not follow a switch; keep the key in the
   constant and call `tx` at render time, as `TopBar` does for the mode hints.

Not translated on purpose: the language names, product and file-format names (SVG, PDF, Mermaid), command
and tool ids, and anything the server or MCP returns.

## Adding a language

1. Copy `locales/es.ts` to `locales/<code>.ts`, translate the values, keep the keys and placeholders.
2. Add the code to `LanguageCode` (`core.ts`), an empty entry to `CATALOGS`, its dynamic import to `LOADERS`
   and a row to `LANGUAGES` (`index.ts`), and mark it `draft: true` until a native speaker approves it.
   The compiler asks for the first two; do not import the catalog statically, or it joins the first script.
3. If browser tags need mapping (`pt` → `pt-BR`), add the rule to `matchLanguage` with a test.
4. A script that needs a font the UI does not load (Arabic, Korean...) needs that font first; the
   Japanese and Chinese catalogs rely on the system's CJK fonts.

## Not done

- Right-to-left layout, locale-aware dates and numbers (relative times on the Home are still English),
  and translated server errors.
- Shortcut labels (⌘Z, ⇧1) and the names of the EffectCraft effects (see above).
- A language setting kept with the account rather than the browser.
