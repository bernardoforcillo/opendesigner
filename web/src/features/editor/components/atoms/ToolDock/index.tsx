import { useEffect, useRef, useState } from "react";
import { Button as RacButton, Menu, MenuItem, MenuTrigger, Popover, ToggleButton, ToggleButtonGroup, Tooltip, TooltipTrigger } from "react-aria-components";
import type { ReactNode } from "react";
import { Button, Icon, IconButton, Kbd, type IconName } from "@/ui/ds";
import { useScene } from "@/store/store";
import { canComment, canWrite, useAccess } from "@/rpc/access";
import { usePanels } from "@/ui/shell/panels";
import { useFlowUi, type EditorMode } from "@/store/flowUi";
import { useTimeline } from "@/animation/timelineStore";
import { AnimIconButton } from "@/ui/ds/anim-parts";
import type { ToolId } from "@/tools/types";
import { isTextField } from "@/tools/toolManager";
import { useT } from "@/i18n";
import { modKey } from "@/ui/modKey";

// THE TOOL DOCK: a floating bar at the bottom center of the canvas,
// as in every design editor -- tools sit where the hand is, not in
// a menu bar. Only one tool active at a time (radiogroup: the right
// semantics, and the one the tests query).
const ICON: Record<string, IconName> = {
  select: "select", connect: "connect", frame: "frame", rect: "rect",
  ellipse: "ellipse", polygon: "polygon", star: "star", text: "text", pen: "pen", hand: "hand", comment: "comment", sticky: "page", link: "route", vote: "flag", node: "node", width: "width", builder: "builder",
};

// Single-key shortcuts. F (toggles Design/Flows) and K (Connect) live in
// App; here are the drawing ones. Never inside a text field nor with a
// modifier pressed.
export const TOOL_KEYS: Partial<Record<ToolId, string>> = {
  select: "V", frame: "A", rect: "R", ellipse: "O", text: "T", pen: "P", hand: "H", connect: "K", comment: "C", sticky: "N", link: "L", vote: "Y", node: "D", width: "W", builder: "M",
};

// SHAPE tools live in a single place in the dock: the button shows
// the last shape used and the chevron opens the others (Rectangle, Ellipse, Polygon, Star). Fewer
// fixed icons, same speed: R and O remain the shortcuts.
const SHAPE_IDS: readonly ToolId[] = ["rect", "ellipse", "polygon", "star"];
const LAST_SHAPE_KEY = "od.lastShape";

function readLastShape(): ToolId {
  try {
    const v = localStorage.getItem(LAST_SHAPE_KEY);
    return v === "ellipse" || v === "polygon" || v === "star" ? v : "rect";
  } catch { return "rect"; }
}

const TOOL_BTN = (selected: boolean, flow: boolean) =>
  `flex h-9 w-9 items-center justify-center rounded-md outline-none transition-colors focus-visible:shadow-[var(--ring)] ` +
  (selected ? (flow ? "bg-flow text-flow-fg" : "bg-accent text-accent-fg") : "text-fg-muted hover:bg-surface-3 hover:text-fg");

const TOOLTIP_CLS = "z-50 flex items-center gap-2 rounded-md bg-fg px-2 py-1 text-[12px] font-medium text-surface shadow-pop";

const SEP = <span className="mx-1 h-5 w-px shrink-0 bg-line" />;
// The rail's separator: the same mark, lying down.
const SEP_RAIL = <span className="my-1 h-px w-5 shrink-0 bg-line" />;

// The dock gathers EVERYTHING used with the HAND on the canvas: history,
// tools (shapes grouped), Animation and Present in flows -- a
// floating bar at the bottom, mirroring the top bar (shell/TopBar.tsx)
// which instead carries document identity, mode, people and status.
// Export is in neither: it lives in the properties panel, where
// it appears only with a selection (see PropertiesPanel.tsx::ExportSection).
//
// `variant="rail"` is the same tools as a vertical column (the Publishing workspace's tool panel, as
// in a page-layout app): it takes its place in the layout instead of floating over the canvas, has no
// Animation button (a publication has no timeline), and its tooltips and shape menu open to the right.
export function ToolDock({
  tools, toolId, onChoose, mode, variant = "dock",
}: {
  tools: readonly { id: ToolId; label: string }[]; toolId: ToolId; onChoose: (id: ToolId) => void;
  mode: EditorMode; variant?: "dock" | "rail";
}) {
  const rail = variant === "rail";
  const sep = rail ? SEP_RAIL : SEP;
  const i18n = useT();
  const role = useAccess((s) => s.role);
  const canUndo = useScene((s) => s.undoStack.length > 0);
  const canRedo = useScene((s) => s.redoStack.length > 0);
  const timelineOpen = useTimeline((s) => s.open);
  const [lastShape, setLastShape] = useState<ToolId>(readLastShape);
  const activeShape = SHAPE_IDS.includes(toolId) ? toolId : lastShape;

  const choose = (id: ToolId) => {
    if (SHAPE_IDS.includes(id)) {
      setLastShape(id);
      try { localStorage.setItem(LAST_SHAPE_KEY, id); } catch { /* no storage */ }
    }
    onChoose(id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextField(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === "[" || e.key === "]") {
        e.preventDefault();
        usePanels.getState().toggle(e.key === "[" ? "left" : "right");
        return;
      }
      const k = e.key.toUpperCase();
      const hit = tools.find((t) => TOOL_KEYS[t.id] === k && t.id !== "connect");
      if (hit) { e.preventDefault(); choose(hit.id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools, onChoose]);

  const shapes = tools.filter((t) => SHAPE_IDS.includes(t.id));
  const shapeTool = shapes.find((t) => t.id === activeShape) ?? shapes[0];
  // The group shows a single button per shape: the other tools stay
  // one each.
  const slots = tools.filter((t) => !SHAPE_IDS.includes(t.id));
  const shapeIndex = tools.findIndex((t) => SHAPE_IDS.includes(t.id));

  const renderTool = (t: { id: ToolId; label: string }, i: number) => (
    <span key={t.id} className={rail ? "flex flex-col items-center" : "flex items-center"}>
      {(t.id === "hand" || (t.id === "connect" && i > 0)) && i > 0 && sep}
      <TooltipTrigger delay={300} closeDelay={0}>
        <ToggleButton id={t.id} aria-label={i18n.tx(t.label)} className={({ isSelected }) => TOOL_BTN(isSelected, t.id === "connect")}>
          <Icon name={ICON[t.id] ?? "select"} size={18} />
        </ToggleButton>
        <Tooltip offset={10} placement={rail ? "right" : "top"} className={TOOLTIP_CLS}>
          {i18n.tx(t.label)}
          {TOOL_KEYS[t.id] && <Kbd inverted>{TOOL_KEYS[t.id]}</Kbd>}
        </Tooltip>
      </TooltipTrigger>
    </span>
  );

  const ordered: ReactNode[] = [];
  let n = 0;
  for (let i = 0; i < tools.length; i++) {
    const t = tools[i];
    if (SHAPE_IDS.includes(t.id)) {
      if (i === shapeIndex && shapeTool) {
        ordered.push(
          <span key="shapes" className={rail ? "flex flex-col items-center" : "flex items-center"}>
            {renderTool(shapeTool, n++)}
            <MenuTrigger>
              <RacButton
                aria-label={i18n.t("More shapes")}
                className={rail ? "-mt-1 flex h-6 w-9 items-center justify-center rounded-sm text-fg-subtle outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]" : "flex h-9 w-6 items-center justify-center rounded-md text-fg-subtle outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"}
              >
                <Icon name="chevronUp" size={10} />
              </RacButton>
              <Popover placement={rail ? "right top" : "top"} offset={10} className="z-50 min-w-[170px] rounded-lg glass p-1 text-[12px] text-fg">
                <Menu className="outline-none" onAction={(k) => choose(k as ToolId)}>
                  {shapes.map((s) => (
                    <MenuItem key={s.id} id={s.id} className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[focused]:bg-surface-3 data-[hovered]:bg-surface-3">
                      <Icon name={ICON[s.id] ?? "rect"} size={14} /> {i18n.tx(s.label)}
                      <span className="ml-auto text-[11px] text-fg-subtle">{TOOL_KEYS[s.id]}</span>
                    </MenuItem>
                  ))}
                </Menu>
              </Popover>
            </MenuTrigger>
          </span>,
        );
      }
      continue;
    }
    ordered.push(renderTool(t, n++));
  }
  void slots;

  const history = canComment(role);
  // The timeline of a document with no animation only offers to make one: not for someone who cannot edit.
  const hasClips = useScene((s) => Object.keys(s.scene?.clips ?? {}).length > 0);
  const showTimeline = canWrite(role) || hasClips;
  // On a narrow canvas the dock does not fit and scrolls sideways. Nothing said so: the last tool was just cut.
  // The side that has more fades out, which is how a strip that scrolls is usually shown.
  const strip = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  useEffect(() => {
    const el = strip.current;
    if (!el || rail) return;
    const measure = () => {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro?.disconnect(); };
  }, [rail, mode, tools.length]);
  const fade = !rail && (more.before || more.after)
    ? `linear-gradient(to right, ${more.before ? "transparent, #000 28px" : "#000"}, ${more.after ? "#000 calc(100% - 28px), transparent" : "#000"})`
    : undefined;

  return (
    <div
      ref={strip}
      style={fade ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
      role="toolbar"
      aria-label={i18n.t("Tools")}
      aria-orientation={rail ? "vertical" : "horizontal"}
      className={rail
        ? "flex h-full w-12 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-surface p-1.5"
        : "absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-2xl glass p-1.5"}
    >
      {!rail && mode === "design" && showTimeline && (
        <AnimIconButton icon="timeline" label={i18n.t("Animation")} shortcut="M" size={32} selected={timelineOpen} onPress={() => useTimeline.getState().toggleOpen()} />
      )}
      {!rail && history && mode === "design" && showTimeline && SEP}
      {/* In the rail the history sits at the bottom, under the tools. A view-only visitor makes no change to undo. */}
      {history && <span className={rail ? "order-last mt-auto flex flex-col items-center gap-0.5" : "contents"}>
        {rail && SEP_RAIL}
        <IconButton icon="undo" label={i18n.t("Undo")} shortcut={modKey("Z")} size={32} isDisabled={!canUndo} onPress={() => useScene.getState().undo()} />
        <IconButton icon="redo" label={i18n.t("Redo")} shortcut={modKey("Z", true)} size={32} isDisabled={!canRedo} onPress={() => useScene.getState().redo()} />
      </span>}
      {!rail && (history || (mode === "design" && showTimeline)) && SEP}
      <ToggleButtonGroup
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[SHAPE_IDS.includes(toolId) ? activeShape : toolId]}
        className={rail ? "flex flex-col items-center gap-0.5" : "flex items-center gap-0.5"}
        orientation={rail ? "vertical" : "horizontal"}
        onSelectionChange={(keys) => choose((keys.values().next().value as ToolId | undefined) ?? "select")}
      >
        {ordered}
      </ToggleButtonGroup>
      {/* A separator only between two groups: none trailing after the tools unless Present follows. */}
      {!rail && mode === "flows" && SEP}
      {mode === "flows" && (
        <Button variant="flow" icon="play" aria-label={i18n.t("Present")} className="mr-0.5 h-9" onPress={() => useFlowUi.getState().setPresenting(true)}>
          {i18n.t("Present")}
        </Button>
      )}
    </div>
  );
}
