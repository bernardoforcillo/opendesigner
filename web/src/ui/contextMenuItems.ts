import { removeInOneStep } from "@/tools/tableOps";
import { swapInstance } from "@/store/instanceOps";
import { useScene } from "@/store/store";
import { topmostOf } from "@/store/tree";
import type { SceneState } from "@/store/types";
import { arrangeOps, arrangeSelection } from "@/tools/arrange";
import { canCreateComponent, createComponentFromSelection } from "@/tools/createComponent";
import { canDeletePage, canMovePage, deletePage, duplicatePage, movePage } from "@/tools/pageEdits";
import { backgroundOps, holdsPicture, makeBackground, replaceImage } from "@/tools/imageLinks";
import { renameSelected } from "@/ui/shell/renameSelected";
import { copySelection, cutSelection, duplicateSelection, pasteClipboard } from "@/tools/clipboard";
import { selectAllIds, toggleSelectionVisible } from "@/tools/selectionKeys";
import { groupOps, ungroupOps } from "@/tools/grouping";
import { detachSelectedInstances, goToMainComponent, mainComponentOf, resetSelectedInstances, swapSelectedInstances } from "@/tools/instanceActions";
import { maskIn, toggleMaskOps } from "@/tools/mask";
import { canOutlineStroke } from "@/vector/outlineStroke";
import { runOutlineStroke, toggleMask } from "@features/editor/components/molecules/BooleanControls";
import { connectOps } from "@/vector/connect";
import { runConnect } from "@features/editor/components/molecules/ConnectorControls";
import { useContextMenu, type MenuEntry } from "@/ui/contextMenuStore";
import { MOD } from "@/ui/modKey";

// WHAT THE CONTEXT MENU OFFERS for a selection. Pure on (scene, selection), so it is tested without a
// DOM; every entry's action goes through the same functions the shortcuts and the properties panel
// use, so each is ONE gesture = one undo step. The shortcut labels are informational.

const mod = MOD;

export function groupSelection(ungroup: boolean): void {
  const store = useScene.getState();
  if (!store.scene) return;
  const res = ungroup ? ungroupOps(store.scene, store.selection) : groupOps(store.scene, store.selection);
  if (!res) return;
  store.beginGesture();
  store.setSelection(res.selection);
  store.endGesture(res.ops);
}

export function deleteSelection(): void {
  const store = useScene.getState();
  if (!store.scene) return;
  removeInOneStep(store.scene, topmostOf(store.scene, store.selection));
}

/** The instance entries: swap, reset overrides, detach, go to the main component. Empty unless the whole selection is instances. */
function instanceEntries(scene: SceneState, selection: readonly string[]): MenuEntry[] {
  const nodes = selection.map((id) => scene.nodes.at(id));
  if (nodes.length === 0 || !nodes.every((n) => n?.kind === "instance" && n.instance)) return [];
  const current = nodes.length === 1 ? nodes[0]!.instance!.componentId : undefined;
  const choices = Object.entries(scene.components)
    .filter(([id]) => selection.every((sel) => swapInstance(scene, sel, id) !== null))
    .map(([id, c]) => ({ id, name: c.name || "Unnamed" }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const hasChanges = nodes.some((n) => n!.instance!.overrides.length > 0 || Object.keys(n!.instance!.propertyValues ?? {}).length > 0 || Object.keys(n!.instance!.variantProps ?? {}).length > 0);
  const main = nodes.length === 1 && mainComponentOf(scene, selection[0]);
  return [
    {
      id: "swap", label: "Swap instance", disabled: choices.length === 0,
      children: choices.map((c) => ({ id: `swap:${c.id}`, label: c.name, literal: true, disabled: c.id === current, onSelect: () => swapSelectedInstances(c.id) })),
    },
    { id: "reset-overrides", label: "Reset all changes", disabled: !hasChanges, onSelect: () => resetSelectedInstances() },
    { id: "detach", label: "Detach instance", shortcut: `${mod}Alt+B`, onSelect: () => detachSelectedInstances() },
    ...(main ? [{ id: "go-to-main", label: "Go to main component", onSelect: () => goToMainComponent() } as MenuEntry] : []),
    { type: "separator" },
  ];
}

/** The entries for `selection`, instance actions first, then the common commands. With no selection: paste and select all. */
export function contextMenuEntries(scene: SceneState, selection: readonly string[]): MenuEntry[] {
  // Nothing under the pointer: what one does on an empty spot is paste there or take everything.
  if (selection.length === 0) {
    return [
      { id: "paste", label: "Paste", shortcut: `${mod}V`, onSelect: () => { void pasteClipboard(); } },
      { id: "select-all", label: "Select all", shortcut: `${mod}A`, disabled: selectAllIds(scene, useScene.getState().currentPageId).length === 0, onSelect: () => useScene.getState().setSelection(selectAllIds(scene, useScene.getState().currentPageId)) },
    ];
  }
  const can = (mode: Parameters<typeof arrangeOps>[2]) => arrangeOps(scene, selection, mode).length > 0;
  // What is used most is nearest to the pointer; Delete is last, by itself. An entry that can never serve this
  // selection is left out; one that only has no effect now (already in front) stays in its place, attenuated.
  return [
    { id: "cut", label: "Cut", shortcut: `${mod}X`, onSelect: () => { void cutSelection(); } },
    { id: "copy", label: "Copy", shortcut: `${mod}C`, onSelect: () => { void copySelection(); } },
    { id: "paste", label: "Paste", shortcut: `${mod}V`, onSelect: () => { void pasteClipboard(); } },
    { id: "duplicate", label: "Duplicate", shortcut: `${mod}D`, onSelect: () => { duplicateSelection(); } },
    { type: "separator" },
    ...instanceEntries(scene, selection),
    ...(selection.length === 1 && holdsPicture(scene, scene.nodes.get(selection[0]!))
      ? [{ id: "replace-image", label: "Replace…", onSelect: () => replaceImage(selection[0]!) },
        ...(backgroundOps(scene, selection[0]!).length > 0 ? [{ id: "background", label: "Use as background", onSelect: () => makeBackground(selection[0]!) } satisfies MenuEntry] : []), { type: "separator" }] satisfies MenuEntry[] : []),
    ...(canCreateComponent(scene, selection) && scene.nodes.at(selection[0]!)?.kind !== "instance"
      ? [{ id: "component", label: "Create component", shortcut: `${mod}Alt+K`, onSelect: createComponentFromSelection } satisfies MenuEntry] : []),
    { id: "group", label: "Group selection", shortcut: `${mod}G`, disabled: !groupOps(scene, selection), onSelect: () => groupSelection(false) },
    ...(ungroupOps(scene, selection) ? [{ id: "ungroup", label: "Ungroup", shortcut: `${mod}⇧G`, onSelect: () => groupSelection(true) } satisfies MenuEntry] : []),
    ...(toggleMaskOps(scene, selection) && !selection.some((id) => maskIn(scene, scene.nodes.get(id))) ? [{ id: "mask", label: "Use as mask", onSelect: toggleMask } satisfies MenuEntry] : []),
    ...(selection.length === 2 && connectOps(scene, selection[0]!, selection[1]!) ? [
      { id: "connect", label: "Connect with arrow", onSelect: () => runConnect() },
      { id: "connect-elbow", label: "Elbow connector", onSelect: () => runConnect({ route: "elbow" }) },
    ] satisfies MenuEntry[] : []),
    ...(selection.length === 1 && scene.nodes.get(selection[0]!) && canOutlineStroke(scene.nodes.at(selection[0]!)) ? [{ id: "outline", label: "Outline stroke", onSelect: runOutlineStroke } satisfies MenuEntry] : []),
    { type: "separator" },
    { id: "front", label: "Bring to front", shortcut: `${mod}⇧]`, disabled: !can("front"), onSelect: () => arrangeSelection("front") },
    { id: "forward", label: "Bring forward", shortcut: `${mod}]`, disabled: !can("forward"), onSelect: () => arrangeSelection("forward") },
    { id: "backward", label: "Send backward", shortcut: `${mod}[`, disabled: !can("backward"), onSelect: () => arrangeSelection("backward") },
    { id: "back", label: "Send to back", shortcut: `${mod}⇧[`, disabled: !can("back"), onSelect: () => arrangeSelection("back") },
    { type: "separator" },
    { id: "hide", label: selection.every((id) => scene.nodes.at(id)?.visible === false) ? "Show" : "Hide", shortcut: `${mod}⇧H`, onSelect: () => toggleSelectionVisible() },
    ...(selection.length === 1 ? [{ id: "rename", label: "Rename", shortcut: "F2", onSelect: () => { renameSelected(120); } } satisfies MenuEntry] : []),
    { type: "separator" },
    { id: "delete", label: "Delete", shortcut: "⌫", danger: true, onSelect: () => deleteSelection() },
  ];
}

/** The entries for a page, in either list of pages: the double click and the bin of its row, a copy, its place. */
export function pageMenuEntries(scene: SceneState, pageId: string, rename: () => void): MenuEntry[] {
  return [
    { id: "rename", label: "Rename", onSelect: rename },
    { id: "duplicate", label: "Duplicate", onSelect: () => duplicatePage(pageId) },
    { type: "separator" },
    // With one page there is no order to change.
    ...(canMovePage(scene.pages, pageId, -1) || canMovePage(scene.pages, pageId, 1) ? [
      { id: "earlier", label: "Move page earlier", disabled: !canMovePage(scene.pages, pageId, -1), onSelect: () => movePage(pageId, -1) },
      { id: "later", label: "Move page later", disabled: !canMovePage(scene.pages, pageId, 1), onSelect: () => movePage(pageId, 1) },
      { type: "separator" },
    ] satisfies MenuEntry[] : []),
    { id: "delete", label: "Delete", danger: true, disabled: !canDeletePage(scene.pages, pageId), onSelect: () => { deletePage(pageId); } },
  ];
}

/**
 * Opens the menu at the pointer for the current selection. `target` is the node under the pointer
 * (a layer row, or what the canvas hit): when it is not part of the selection, it becomes the selection
 * first, like any editor's right click. Returns whether a menu opened.
 */
export function openContextMenu(x: number, y: number, target?: string): boolean {
  const store = useScene.getState();
  if (!store.scene) return false;
  if (target && !store.selection.includes(target)) store.setSelection([target]);
  const { scene, selection } = useScene.getState();
  if (!scene) return false;
  useContextMenu.getState().show(x, y, contextMenuEntries(scene, selection));
  return useContextMenu.getState().open !== null;
}
