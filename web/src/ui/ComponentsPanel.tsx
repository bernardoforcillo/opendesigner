import { useRef } from "react";
import { Button as RacButton } from "react-aria-components";
import { Button, EmptyState, Icon, IconButton, cls } from "@/ui/ds";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import { useT } from "@/i18n";
import { ComponentThumb } from "@features/editor/components/atoms/ComponentThumb";
import { showNode } from "@/canvas/zoomCommands";
import { useContextMenu } from "@/ui/contextMenuStore";
import { useComponentWindow } from "@/ui/ComponentDialog";
import type { SceneState } from "@/store/types";
import { membersOf } from "@/ui/componentOps";
import { canCreateComponent, createComponentFromSelection } from "@/tools/createComponent";
import { dragComponent, placeInstance } from "@/tools/placeInstance";

// COMPONENTS PANEL (M4) — lists the document's components (SceneState.
// components) and, with a click, PLACES an instance of the chosen one on the current
// page. It is the complement of selectTool's create-component (Ctrl+Alt+K):
// there a master is registered, here it is used.
//
// Like every other panel it obeys the gesture rule: placing an instance
// is ONE gesture = one op (CreateNode of a node of kind "instance") = one undo entry,
// and goes through beginGesture/endGesture like the tools and the other panels.

/**
 * The variant that stands for its set: the one with the first option of every axis, else the first there is. Each variant
 * had a card of its own, and a button in six states filled the list with six times the same name; which one an
 * instance shows is chosen on the instance.
 */
function firstOfSet(scene: SceneState, setId: string): string | undefined {
  const there = membersOf(scene, setId).filter((m) => scene.nodes.has(m.c.rootNodeId));
  const axes = scene.componentSets[setId]?.axes ?? [];
  return (there.find((m) => axes.every((a) => m.c.variant?.[a.name] === a.options[0])) ?? there[0])?.id;
}

export function ComponentsPanel() {
  const { t, tn } = useT();
  const role = useAccess((s) => s.role);
  const scene = useScene((s) => s.scene);
  // A component whose layer was deleted stays registered, and comes back with an undo; there is nothing to place.
  const entries = scene ? Object.entries(scene.components).filter(([id, c]) => scene.nodes.at(c.rootNodeId) !== undefined && (!c.setId || firstOfSet(scene, c.setId) === id)) : [];
  const setEditing = useComponentWindow((s) => s.open);
  // The press became a drag onto the canvas: letting go on the card is not a click on it.
  const dragged = useRef(false);
  // "Create component" is CONTEXTUAL: it exists only with exactly one node
  // selected (like selectTool's Ctrl/Cmd+Alt+K, which is replicated here: same
  // op, same gesture, same fallback name). With zero or several nodes there is
  // nothing to do: the button in the header is not drawn, and the one of the empty
  // panel is greyed -- it only taught a keyboard shortcut, which a phone has no way to press.
  const selection = useScene((s) => s.selection);
  const canCreate = canCreateComponent(scene, selection);

  return (
    <div className="flex flex-col text-[13px] text-fg">
      <div className="flex h-9 items-center gap-2 px-3">
        <h3 className={cls.sectionTitle}>{t("Components")}</h3>
        {entries.length > 0 && <span className="text-[11px] tabular-nums text-fg-subtle">{entries.length}</span>}
        <div className="ml-auto flex items-center">
          {canCreate && entries.length > 0 && (
            <IconButton icon="plus" label={t("Create component from selection")} size={24} onPress={createComponentFromSelection} />
          )}
        </div>
      </div>
      {entries.length === 0 ? (
        <EmptyState
          icon="components"
          title={t("No components")}
          hint={canWrite(role) ? t("Select a layer and make it a component: change the original, and every copy follows.") : t("This document has no reusable components yet.")}
          action={
            canWrite(role) ? (
              <Button variant="secondary" icon="plus" isDisabled={!canCreate} onPress={createComponentFromSelection}>
                {t("Create component")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul aria-label={t("Components")} className="flex flex-col gap-1 px-2 pb-2">
          {entries.map(([id, comp]) => {
            const set = comp.setId ? scene?.componentSets[comp.setId] : undefined;
            const variants = scene && set ? membersOf(scene, set.id).filter((m) => scene.nodes.has(m.c.rootNodeId)).length : 0;
            const label = (variants > 1 && set?.name.trim()) || comp.name.trim() || t("Unnamed component");
            return (
              <li
                key={id} className="relative"
                onPointerDownCapture={(e) => {
                  dragged.current = false;
                  if (canWrite(role)) dragComponent(e, id, () => { dragged.current = true; });
                }}
              >
                {/* The whole card places the component: the accessible name
                    is the component's (aria-label), the "+ Insert" on the right
                    is only the visual hint of the action. */}
                <RacButton
                  aria-label={label}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    useContextMenu.getState().show(e.clientX, e.clientY, [
                      ...(canWrite(role) ? [{ id: "insert", label: "Insert", onSelect: () => { placeInstance(id); } }] : []),
                      { id: "go-to-main", label: "Go to main component", onSelect: () => showNode(comp.rootNodeId) },
                      ...(canWrite(role) ? [{ id: "edit", label: "Variants and properties…", onSelect: () => setEditing(id) }] : []),
                    ]);
                  }}
                  onPress={(e) => { if (!dragged.current || e.pointerType === "keyboard" || e.pointerType === "virtual") placeInstance(id); }}
                  className={
                    "group flex h-12 w-full items-center gap-2.5 rounded-lg border border-line bg-surface pl-1.5 pr-8 text-left outline-none " +
                    "transition-colors hover:border-line-strong hover:bg-surface-2 data-[pressed]:bg-surface-3 " +
                    "data-[focus-visible]:shadow-[var(--ring)]"
                  }
                >
                  <ComponentThumb rootNodeId={comp.rootNodeId} />
                  <span className="min-w-0 flex-1">
                    <span title={label} className={`${variants > 1 ? "line-clamp-1 break-all" : "line-clamp-2 break-words"} font-medium leading-tight`}>{label}</span>
                    {variants > 1 && <span className="block text-[11px] leading-tight text-fg-subtle">{tn("{n} variants", variants)}</span>}
                  </span>
                  {/* The sign of what a click does. Its word came with the pointer and pushed the name onto a second line. */}
                  <span aria-hidden className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-fg-subtle group-hover:text-fg">
                    <Icon name="plus" size={12} />
                  </span>
                </RacButton>
                <IconButton
                  icon="pen" label={t("Edit {name}", { name: label })} size={24} onPress={() => setEditing(id)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 bg-surface"
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

