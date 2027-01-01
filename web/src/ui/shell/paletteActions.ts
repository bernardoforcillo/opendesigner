import { addPage, deletePage, duplicatePage } from "@/tools/pageEdits";
import { runZoom } from "@/canvas/zoomCommands";
import type { PaletteAction } from "@/store/actions";
import { useFlowUi, type EditorMode } from "@/store/flowUi";
import { useScene } from "@/store/store";
import { useSpreadView } from "@/store/spread";
import { showDockTab, type DockTab } from "@/store/dock";
import { renameSelected } from "@/ui/shell/renameSelected";
import { showLeftTab, usePanels, type LeftTab } from "@/ui/shell/panels";
import { toggleTimeline } from "@/ui/timeline/shortcuts";
import { TOOL_KEYS } from "@/ui/shell/ToolDock";
import type { ToolId } from "@/tools/types";
import { translator, type MessageKey, type Translator } from "@/i18n";
import { addShadowOps } from "@/ui/effectOps";
import { effectsIntoStyles, withDrawnEffects } from "@/ui/styleOps";
import { modKey } from "@/ui/modKey";
import { handleSelectionKey, selectAllIds, toggleSelectionVisible, toggleTextLine } from "@/tools/selectionKeys";
import { showProperty, type PropertyPlace } from "@/tools/showProperty";
import { arrangeSelection, type ArrangeMode } from "@/tools/arrange";
import { copySelection, cutSelection, duplicateSelection, pasteClipboard } from "@/tools/clipboard";
import { setColumnsOps } from "@/store/columns";
import { headOf } from "@/store/threads";
import { deleteSelection, groupSelection } from "@/ui/contextMenuItems";
import { createComponentFromSelection } from "@/tools/createComponent";
import { wrapSelectionInFrame } from "@/tools/wrapFrame";
import { detachSelectedInstances } from "@/tools/instanceActions";
import { BOOLEAN_NAMES } from "@/vector/boolean";
import { addVariantOfSelection } from "@/tools/addVariant";
import { ALIGN_COMMANDS, alignSelection } from "@/selection/align";
import { runConnect } from "@features/editor/components/molecules/ConnectorControls";
import { runBoolean, runFlatten, runOutlineStroke, toggleMask } from "@features/editor/components/molecules/BooleanControls";

// WHAT THE PALETTE CAN DO, built from what the editor has right now: the tools of the mode on screen, the
// modes this kind of document offers, the zoom commands, the panels, the history. Each is one line that calls
// the same function a button or a shortcut would.
//
// LANGUAGE: the list is built with the caller's translator (the editor page passes the one from `useT()` and
// rebuilds on a switch), so labels and groups are in the user's language and the palette ranks what is on
// screen. Every label here is a catalog key; with no translator the list is English. In another language each
// action also carries its English text in `alt`, which the ranking tries second.
const EN = translator("en");
const MODE_LABEL: Record<EditorMode, MessageKey> = { board: "Board", design: "Design", flows: "Flows", dev: "Develop" };

// The commands that act on what is selected. A panel hides the button that cannot act; the palette lists them
// all, so one that did nothing has to say so: silence reads as a broken command.
const ACTS_ON_SELECTION = /^(align|arrange|prop):|^zoom:selection$|^select:(parent|children)$|^text:(bold|italic|underline|strikethrough)$|^edit:(?!undo$|redo$|selectAll$|paste$|(add|duplicate|delete)-page$)/;
// Their effect is not in the document when they return: the clipboard, or an answer from the server.
const NOT_SEEN_AT_ONCE = new Set(["edit:copy", "edit:cut", "edit:component", "edit:rename", "zoom:selection"]);

// It speaks of one command on one selection, in one mode: with any of them changed it would be a lie, so it goes by itself.
function sayUntilNextChange(notice: string): void {
  useScene.setState({ notice });
  const { scene, selection } = useScene.getState();
  const { mode, presenting } = useFlowUi.getState();
  const end = () => {
    stopScene();
    stopMode();
    if (useScene.getState().notice === notice) useScene.setState({ notice: null });
  };
  const stopScene = useScene.subscribe((st) => { if (st.notice !== notice || st.scene !== scene || st.selection !== selection) end(); });
  const stopMode = useFlowUi.subscribe((st) => { if (st.mode !== mode || st.presenting !== presenting) end(); });
}

function saysWhenIdle(run: () => void, tr: Translator, seenAtOnce: boolean): () => void {
  return () => {
    const before = useScene.getState();
    if (before.scene && before.selection.length === 0) {
      sayUntilNextChange(tr.t("Select something first."));
      return;
    }
    run();
    const after = useScene.getState();
    // A command that explained itself (a table cell that stays in its grid) keeps its own words.
    if (seenAtOnce && after.scene === before.scene && after.selection === before.selection && after.editingNodeId === before.editingNodeId && after.notice === before.notice) {
      sayUntilNextChange(tr.t("Nothing changed: this command has no effect on the selection."));
    }
  };
}

export function buildPaletteActions(o: {
  tools: readonly { id: ToolId; label: string }[];
  chooseTool: (id: ToolId) => void;
  modes: readonly EditorMode[];
  /** The Publishing workspace has a dock with tabs, and spreads. */
  publishing: boolean;
  /** Two objects are selected: they can be joined. */
  two?: boolean;
}, tr: Translator = EN): PaletteAction[] {
  const out: PaletteAction[] = [];
  // One entry, written once: `text` gives its label and group in a language.
  const add = (id: string, text: (x: Translator) => { label: string; group: string }, run: () => void, keys?: string) => {
    out.push({ id, ...text(tr), keys, run, ...(tr.lang === "en" ? {} : { alt: text(EN) }) });
  };
  const plain = (label: MessageKey, group: MessageKey) => (x: Translator) => ({ label: x.t(label), group: x.t(group) });
  for (const t of o.tools) add(`tool:${t.id}`, (x) => ({ label: x.tx(t.label), group: x.t("Tools") }), () => o.chooseTool(t.id), TOOL_KEYS[t.id]);
  // What people ask for by another name: there is no line tool, a line is drawn with the pen.
  const TOOL_ALSO: Partial<Record<ToolId, MessageKey>> = { text: "write, type, text box", frame: "new screen, artboard", ellipse: "circle, oval", rect: "square, box", polygon: "triangle, hexagon", pen: "line, curve, path" };
  for (const a of out) {
    const also = TOOL_ALSO[a.id.slice(5) as ToolId];
    if (also) a.also = [...new Set([tr.t(also), EN.t(also)])].join(", ");
  }
  for (const m of o.modes) add(`mode:${m}`, (x) => ({ label: x.t("Go to {mode}", { mode: x.t(MODE_LABEL[m]) }), group: x.t("Modes") }), () => useFlowUi.getState().setMode(m));
  // What people come to a mode FOR finds the mode: "code", "zip" or "download" used to find an object
  // tool or only an agent, "connect" and "link" only an agent.
  // The ordinary words are catalog keys, searched in the user's language and in English; the names of the
  // targets are the same everywhere.
  const MODE_ALSO: Partial<Record<EditorMode, [MessageKey, string, MessageKey?]>> = { board: ["whiteboard, vote, timer", ""], flows: ["connect, link, transition, route", "", "connect the screens"], dev: ["code, download, handoff", "inspect, zip, react, html, swiftui, compose", "export the code"] };
  for (const a of out) {
    const also = a.id.startsWith("mode:") ? MODE_ALSO[a.id.slice(5) as EditorMode] : undefined;
    if (also) a.also = [...new Set([tr.t(also[0]), EN.t(also[0]), also[1], ...(also[2] ? [tr.t(also[2]), EN.t(also[2])] : [])].filter(Boolean))].join(", ");
  }
  if (o.modes.includes("flows")) {
    // "present", "prototype" or "try" typed here must open the player, not only an agent: the play button
    // lives in Flows and the pipeline step in Develop, and from Design neither is on screen.
    add("flow:present", plain("Try the prototype", "Modes"), () => {
      const scene = useScene.getState().scene;
      const ui = useFlowUi.getState();
      ui.setMode("flows");
      // Without a flow there is nothing to present: we stop at Flows, as the pipeline step does.
      if (scene && Object.keys(scene.flows).length > 0) ui.setPresenting(true);
      else useScene.setState({ notice: tr.t("Connect two screens first: then the prototype can be tried.") });
    });
    // The button in Flows says "Present": that word finds it too.
    out[out.length - 1]!.also = [...new Set([tr, EN].flatMap((x) => [x.t("Present"), x.t("play, preview")]))].join(", ");
  }
  // "edit:": like every command that changes the drawing, not offered to a reader nor in Develop.
  add("edit:add-page", plain("New page", "Edit"), () => addPage());
  add("edit:duplicate-page", plain("Duplicate page", "Edit"), duplicatePage);
  add("edit:delete-page", plain("Delete page", "Edit"), () => {
    if (!deletePage(useScene.getState().currentPageId)) useScene.setState({ notice: tr.t("This is the only page: it stays.") });
  });
  add("zoom:in", plain("Zoom in", "View"), () => runZoom("in"), modKey("+"));
  add("zoom:out", plain("Zoom out", "View"), () => runZoom("out"), modKey("−"));
  add("zoom:100", plain("Zoom to 100%", "View"), () => runZoom("100"), "⇧0");
  add("zoom:fit", plain("Zoom to fit", "View"), () => runZoom("fit"), "⇧1");
  add("zoom:selection", plain("Zoom to selection", "View"), () => runZoom("selection"), "⇧2");
  add("panel:left", plain("Show or hide the left panel", "View"), () => usePanels.getState().toggle("left"), "[");
  add("panel:right", plain("Show or hide the right panel", "View"), () => usePanels.getState().toggle("right"), "]");
  if (!o.publishing && o.modes.includes("design")) {
    // No word led to it: "animation", "timeline" or "motion" only found an agent.
    add("view:animation", plain("Animation", "View"), toggleTimeline, "M");
    out[out.length - 1]!.also = [...new Set([tr, EN].map((x) => x.t("timeline, motion, keyframe, fade")))].join(", ");
  }
  if (!o.publishing) {
    const tabs: [LeftTab, MessageKey][] = [["layers", "Layers"], ["components", "Components"], ["comments", "Comments"]];
    for (const [tab, label] of tabs) add(`rail:${tab}`, (x) => ({ label: x.t("Show {panel}", { panel: x.t(label) }), group: x.t("Panels") }), () => {
      // Flows and Develop have a left panel of their own: the tabs are in the drawing's.
      const { mode, setMode } = useFlowUi.getState();
      if (mode === "flows" || mode === "dev") setMode("design");
      showLeftTab(tab);
    });
    const assets = out.find((a) => a.id === "rail:components");
    if (assets) assets.also = [...new Set([tr, EN].map((x) => x.t("assets, library, symbols, variants")))].join(", ");
  }
  if (o.publishing) {
    add("view:spread", plain("Show or hide spreads", "View"), () => useSpreadView.getState().setOn(!useSpreadView.getState().on));
    const tabs: [DockTab, MessageKey][] = [["properties", "Properties"], ["pages", "Pages"], ["layers", "Layers"], ["styles", "Styles"], ["preflight", "Preflight"], ["comments", "Comments"]];
    for (const [tab, label] of tabs) add(`dock:${tab}`, (x) => ({ label: x.t("Show {panel}", { panel: x.t(label) }), group: x.t("Panels") }), () => showDockTab(tab));
    // Masters are listed in the Pages tab: the word finds it.
    const pages = out.find((a) => a.id === "dock:pages");
    if (pages) pages.also = [...new Set([tr, EN].flatMap((x) => [x.t("masters, master pages, header, footer"), x.t("go to page")]))].join(", ");
    const preflight = out.find((a) => a.id === "dock:preflight");
    if (preflight) preflight.also = [...new Set([tr, EN].map((x) => x.t("check the book, errors, warnings")))].join(", ");
  }
  if (o.publishing) {
    // Columns sit at the foot of a long text section; "columns" typed here must find them, not an agent.
    const columns = (count: number) => () => {
      const st = useScene.getState();
      const scene = st.scene;
      const frames = scene ? st.selection.map((id) => scene.nodes.at(id)).filter((n) => n?.kind === "text") : [];
      if (!scene || frames.length === 0 || st.gesture) {
        useScene.setState({ notice: tr.t("Select a text frame first, then choose its columns.") });
        return;
      }
      // Columns belong to the story's first frame, as in the properties panel.
      const heads = [...new Set(frames.map((n) => headOf(scene, n!.id)))].map((id) => scene.nodes.at(id)!).filter(Boolean);
      st.beginGesture();
      st.endGesture(heads.flatMap((n) => setColumnsOps(n, count)));
    };
    add("text:columns:1", plain("Remove text columns", "Text"), columns(1));
    for (const c of [2, 3]) {
      add(`text:columns:${c}`, (x) => ({ label: x.t("Set text in {n} columns", { n: c }), group: x.t("Text") }), columns(c));
      out[out.length - 1]!.also = [tr, EN].map((x) => x.t("two columns, three columns").split(/,\s*/)[c - 2]).join(", ");
    }
  }
  const undoOr = (can: "canUndo" | "canRedo", act: "undo" | "redo", nothing: MessageKey) => () => {
    const st = useScene.getState();
    if (st[can]) st[act]();
    else sayUntilNextChange(tr.t(nothing));
  };
  add("edit:undo", plain("Undo", "Edit"), undoOr("canUndo", "undo", "Nothing to undo."), modKey("Z"));
  add("edit:redo", plain("Redo", "Edit"), undoOr("canRedo", "redo", "Nothing to redo."), modKey("Z", true));
  // The selection commands, so that someone who does not know the key finds it here, written beside the name.
  add("edit:selectAll", plain("Select all", "Edit"), () => {
    const st = useScene.getState();
    if (st.scene && !st.gesture) st.setSelection(selectAllIds(st.scene, st.currentPageId, st.selection));
  }, modKey("A"));
  add("edit:copy", plain("Copy", "Edit"), () => { void copySelection(); }, modKey("C"));
  add("edit:cut", plain("Cut", "Edit"), () => { void cutSelection(); }, modKey("X"));
  add("edit:paste", plain("Paste", "Edit"), () => {
    const before = useScene.getState();
    void pasteClipboard().then((ids) => {
      const after = useScene.getState();
      if (ids.length === 0 && after.scene === before.scene && after.notice === before.notice) {
        sayUntilNextChange(tr.t("Nothing was pasted: the clipboard is empty, or the browser does not let it be read."));
      }
    });
  }, modKey("V"));
  add("edit:duplicate", plain("Duplicate", "Edit"), () => { duplicateSelection(); }, modKey("D"));
  // The keys of the selection, findable by name. Each row presses the key for the user: one path, one behaviour.
  const press = (key: string, init: KeyboardEventInit = {}) => () => { handleSelectionKey(new KeyboardEvent("keydown", { key, ...init }), true); };
  add("select:parent", plain("Select the container", "Edit"), press("Enter", { shiftKey: true }), "⇧↵");
  add("select:children", plain("Select what is inside", "Edit"), press("Enter"), "↵");
  add("edit:rename", plain("Rename", "Edit"), () => { renameSelected(120); }, "F2");
  out[out.length - 1]!.also = [...new Set([tr.t("layer name"), EN.t("layer name")])].join(", ");
  add("edit:hide", plain("Hide or show the selection", "Edit"), () => { toggleSelectionVisible(); }, modKey("H", true));
  add("text:bold", plain("Bold", "Text"), press("b", { code: "KeyB", ctrlKey: true }), modKey("B"));
  add("text:italic", plain("Italic", "Text"), press("i", { code: "KeyI", ctrlKey: true }), modKey("I"));
  for (const [line, label] of [["underline", "Underline"], ["strikethrough", "Strikethrough"]] as const) add(`text:${line}`, plain(label, "Text"), () => toggleTextLine(line));
  // As the "+" of the Effects section: into the style, when the layer is drawn with one.
  add("edit:shadow", plain("Add shadow", "Edit"), () => {
    const st = useScene.getState();
    const ops = effectsIntoStyles(st.scene, addShadowOps(st.selection, (id) => withDrawnEffects(st.scene, st.scene?.nodes.at(id)), "dropShadow"));
    if (ops.length === 0 || st.gesture) return;
    st.beginGesture();
    st.endGesture(ops);
  });
  const arrange: [ArrangeMode, MessageKey, string][] = [["front", "Bring to front", modKey("]", true)], ["forward", "Bring forward", modKey("]")], ["backward", "Send backward", modKey("[")], ["back", "Send to back", modKey("[", true)]];
  for (const [mode, label, keys] of arrange) add(`arrange:${mode}`, plain(label, "Edit"), () => { arrangeSelection(mode); }, keys);
  // What the context menu and the alignment row of the properties panel do, findable by name: "align",
  // "group", "delete" and "mask" used to find only an agent. Each calls the function those controls call,
  // which does nothing when the selection does not allow it.
  add("edit:group", plain("Group selection", "Edit"), () => { groupSelection(false); }, modKey("G"));
  add("edit:ungroup", plain("Ungroup", "Edit"), () => { groupSelection(true); }, modKey("G", true));
  add("edit:delete", plain("Delete", "Edit"), () => { deleteSelection(); }, "⌫");
  add("edit:mask", plain("Use as mask", "Edit"), () => { toggleMask(); });
  add("edit:component", plain("Create component", "Edit"), () => { createComponentFromSelection(); }, modKey("Alt+K"));
  for (const c of ALIGN_COMMANDS) add(`align:${c.id}`, (x) => ({ label: x.tx(c.label), group: x.t("Edit") }), () => { alignSelection(c.id); });
  // The rest of what the panels and the keys do to a selection: reachable by name too.
  add("edit:frame", plain("Frame selection", "Edit"), () => { wrapSelectionInFrame(false); }, modKey("Alt+G"));
  add("edit:autolayout", plain("Add auto layout", "Edit"), () => { wrapSelectionInFrame(true); }, "⇧A");
  add("edit:variant", plain("Add variant", "Edit"), () => { addVariantOfSelection(); });
  add("edit:detach", plain("Detach instance", "Edit"), () => { detachSelectedInstances(); }, modKey("Alt+B"));
  for (const op of ["union", "subtract", "intersect", "exclude"] as const) add(`edit:${op}`, (x) => ({ label: x.tx(BOOLEAN_NAMES[op]), group: x.t("Edit") }), () => runBoolean(op));
  add("edit:flatten", plain("Flatten", "Edit"), runFlatten);
  add("edit:outline", plain("Outline stroke", "Edit"), runOutlineStroke);
  // Only with two objects to join: "connect" with nothing selected means the screens, in Flows.
  if (o.two) {
    add("edit:connect", plain("Connect with arrow", "Edit"), () => { runConnect(); });
    add("edit:connect-elbow", plain("Elbow connector", "Edit"), () => { runConnect({ route: "elbow" }); });
  }
  add("select:none", plain("Deselect", "Edit"), press("Escape"), "Esc");
  // The properties of what is selected: the field is in the panel, and its name typed here leads to it.
  const places: [string, MessageKey, MessageKey, PropertyPlace[]][] = [
    ["opacity", "Opacity", "transparency, transparent, alpha", [{ section: "Appearance" }]],
    ["radius", "Corner radius", "rounded corners, round the corners, border radius", [{ section: "Layout", field: "R" }, { section: "Corners" }]],
    ["rotation", "Rotation", "rotate, turn, angle", [{ section: "Layout", field: "Rot" }]],
    ["padding", "Padding", "inner spacing, inner margin", [{ section: "Auto layout", field: "Left" }]],
    ["text-wrap", "Text wrap", "wrap text around, runaround", [{ section: "Text wrap" }]],
    ["fill", "Fill", "background color, color, gradient", [{ section: "Fill" }]],
    ["stroke", "Stroke", "border, outline, arrow", [{ section: "Stroke" }]],
    ["effects", "Effects", "blur, glow, shadows", [{ section: "Effects" }]],
    ["grid", "Layout grid", "grid, modular grid", [{ section: "Layout grid" }]],
    ["text-size", "Text size", "font size, bigger text, smaller text", [{ section: "Text", field: "Size" }]],
    ["line-height", "Leading", "line height, line spacing", [{ section: "Text", field: "Line" }]],
    ["text-align", "Text alignment", "justify, justified text, center text", [{ section: "Text", field: "Alignment" }]],
  ];
  const none = tr.t("What is selected does not have this property.");
  for (const [id, label, words, at] of places) {
    // In a book "grid" is the one the lines of text sit on, in the page setup.
    if (id === "grid" && o.publishing) continue;
    if (id === "text-wrap" && !o.publishing) continue;
    add(`prop:${id}`, plain(label, "Properties"), () => {
      // The answer to the one asked before.
      if (useScene.getState().notice === none) useScene.setState({ notice: null });
      showProperty(at, o.publishing, () => sayUntilNextChange(none));
    });
    out[out.length - 1]!.also = [...new Set([tr.t(words), EN.t(words)])].join(", ");
  }
  // The names other design tools give to what is called something else here.
  const OTHER_NAMES: Record<string, MessageKey | readonly MessageKey[]> = {
    "align:hcenter": "align horizontal centers, align center", "align:middle": "align vertical centers, align middle",
    "align:distribute-h": "distribute horizontal spacing, space evenly", "align:distribute-v": "distribute vertical spacing, space evenly",
    "zoom:100": "actual size, zoom 100%", "zoom:fit": "fit page, fit window, fit to screen", "tool:select": "move tool, pointer",
    "select:parent": "select parent", "select:children": "select child", "select:none": "select none", "edit:undo": "take back, revert", "edit:redo": "do again, repeat", "edit:autolayout": "flexbox, flex, stack", "arrange:forward": "move up, move forward",
    "edit:shadow": ["Drop shadow", "shade, cast a shadow"], "edit:hide": "hide, make invisible", "text:italic": "italics, slanted", "zoom:in": "enlarge, magnify", "edit:frame": "wrap in frame", "edit:delete": "remove, clear", "arrange:front": "move to front", "arrange:back": "move to back",
    "edit:add-page": "add page, insert page",
    "edit:union": "boolean, merge shapes",
  };
  for (const a of out) {
    const also = [OTHER_NAMES[a.id] ?? []].flat();
    if (also.length > 0) a.also = [...new Set([tr, EN].flatMap((x) => also.map((k) => x.t(k))))].join(", ");
  }
  // Export, so that "png" or "pdf" typed here finds the command instead of becoming a request to an agent.
  // PDF and the other whole-document formats are the document's own actions (ui/shell/documentActions.ts).
  // The page on screen, at 1x: the same call the Export section of the properties panel makes.
  const exportPage = (format: "png" | "svg") => () => {
    void import("@/export/exportScene").then((m) => m.runExport({ format, scope: "page", scale: 1 }));
  };
  add("export-page:png", plain("Export page as PNG", "Export"), exportPage("png"));
  out[out.length - 1]!.also = [...new Set([tr.t("export image, page as image"), EN.t("export image, page as image")])].join(", ");
  add("export-page:svg", plain("Export page as SVG", "Export"), exportPage("svg"));
  for (const a of out) if (ACTS_ON_SELECTION.test(a.id)) a.run = saysWhenIdle(a.run, tr, !NOT_SEEN_AT_ONCE.has(a.id) && !a.id.startsWith("prop:"));
  return out;
}
