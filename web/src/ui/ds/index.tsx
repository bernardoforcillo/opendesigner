import { useState, type ReactNode } from "react";
import { Button as RacButton, Tooltip, TooltipTrigger, type ButtonProps } from "react-aria-components";
import { Icon, type IconName } from "@/ui/ds/Icon";
import { useT } from "@/i18n";

export { Icon, type IconName } from "@/ui/ds/Icon";

// DESIGN SYSTEM PRIMITIVES.
//
// Few, small and composable. The classes live in `cls` because the panels
// already have their own react-aria components (fields, native selects, rows): whoever
// restyles them reuses the SAME classes instead of redefining a gray. If a value
// below changes, it changes everywhere.

const FOCUS = "outline-none focus-visible:shadow-[var(--ring)]";

const FIELD =
  "h-7 w-full min-w-0 rounded-md border border-line bg-surface-2 px-2 text-[12px] text-fg " +
  "placeholder:text-fg-subtle hover:border-line-strong focus:border-accent focus:bg-surface " +
  "focus:outline-none disabled:opacity-50 tabular-nums";

export const cls = {
  // Field: inset, height 28, border that lights up on focus. For words: a name, a sentence, something to search.
  input: FIELD,
  // The same for what is read character by character: numbers, colours, routes, codes.
  code: `${FIELD} font-mono`,
  // A menu. Its arrow comes from index.css, as for every <select>.
  select:
    "h-7 w-full min-w-0 rounded-md border border-line bg-surface-2 pl-2 text-[12px] text-fg " +
    "hover:border-line-strong focus:border-accent focus:outline-none",
  // A Button in a narrow column: it grows when its words take two lines, instead of losing them at the edge.
  wraps: "h-auto! min-h-7 py-1 leading-tight",
  label: "font-mono text-[10px] uppercase tracking-[0.05em] text-fg-subtle",
  // Section heading (discreet small caps), the same in every panel.
  sectionTitle: "font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle",
  row: "flex items-center gap-2 px-3",
  panel: "bg-surface text-fg",
  divider: "border-line",
};

type Variant = "primary" | "secondary" | "ghost" | "danger" | "flow";

const VARIANT: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  flow: "bg-flow text-flow-fg hover:brightness-110",
  secondary: "bg-surface text-fg border border-line-strong hover:bg-surface-3",
  ghost: "text-fg-muted hover:bg-surface-3 hover:text-fg",
  danger: "text-danger hover:bg-danger-soft",
};

export function Button({
  variant = "secondary", icon, children, className = "", ...props
}: ButtonProps & { variant?: Variant; icon?: IconName; className?: string; children?: ReactNode }) {
  const { tx } = useT();
  return (
    <RacButton
      {...props}
      className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium ` +
        `transition-colors disabled:opacity-40 ${FOCUS} ${VARIANT[variant]} ${className}`}
    >
      {icon && <Icon name={icon} size={14} />}
      {typeof children === "string" ? tx(children) : children}
    </RacButton>
  );
}

// Icon-only button. `label` is the accessible name AND the tooltip text;
// `shortcut` (optional) appears next to it in the tooltip.
export function IconButton({
  icon, label, shortcut, selected, tone = "default", size = 28, className = "", ...props
}: Omit<ButtonProps, "children" | "aria-label"> & {
  icon: IconName; label: string; shortcut?: string; selected?: boolean; tone?: "default" | "flow"; size?: number; className?: string;
}) {
  const on = tone === "flow" ? "bg-flow text-flow-fg" : "bg-accent text-accent-fg";
  const { tx } = useT();
  label = tx(label);
  return (
    <TooltipTrigger delay={350} closeDelay={0}>
      <RacButton
        {...props}
        aria-label={label}
        aria-pressed={selected === undefined ? undefined : selected}
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${FOCUS} ` +
          `${selected ? on : "text-fg-muted hover:bg-surface-3 hover:text-fg"} ${className}`}
      >
        <Icon name={icon} size={16} />
      </RacButton>
      <Tip label={label} shortcut={shortcut} />
    </TooltipTrigger>
  );
}

export function Tip({ label, shortcut }: { label: string; shortcut?: string }) {
  return (
    <Tooltip
      offset={8}
      className="z-50 flex items-center gap-2 rounded-md bg-fg px-2 py-1 text-[12px] font-medium text-surface shadow-pop"
    >
      {label}
      {shortcut && <Kbd inverted>{shortcut}</Kbd>}
    </Tooltip>
  );
}

export function Kbd({ children, inverted }: { children: ReactNode; inverted?: boolean }) {
  return (
    <kbd className={`rounded-sm px-1 font-mono text-[10px] font-medium ${inverted ? "bg-white/15 text-surface" : "bg-surface-3 text-fg-muted"}`}>
      {children}
    </kbd>
  );
}

export function Badge({
  tone = "neutral", children, className = "",
}: { tone?: "neutral" | "accent" | "flow" | "ok" | "warn" | "danger"; children: ReactNode; className?: string }) {
  const t = {
    neutral: "bg-surface-3 text-fg-muted",
    accent: "bg-accent-soft text-accent",
    flow: "bg-flow-soft text-flow",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    danger: "bg-danger-soft text-danger",
  }[tone];
  return <span className={`inline-flex h-[18px] items-center rounded-sm px-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.04em] ${t} ${className}`}>{children}</span>;
}

// What a person chose for a section survives a reload (by title): true = closed, false = open. Before a
// choice the section's own default applies, so one that has nothing to show can start closed without
// overriding anyone. (Older versions stored only `true`, which still means closed.) Without localStorage
// the defaults apply and nothing is remembered.
const SEC_KEY = "od.sections";
function readChoices(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(SEC_KEY) ?? "{}") as Record<string, boolean>; } catch { return {}; }
}
function useSectionOpen(title: string, defaultOpen: boolean): [boolean, (v: boolean) => void] {
  const [chosen, setChosen] = useState<boolean | undefined>(() => {
    const closed = readChoices()[title];
    return closed === undefined ? undefined : !closed;
  });
  return [chosen ?? defaultOpen, (v) => {
    setChosen(v);
    try {
      const c = readChoices();
      c[title] = !v;
      localStorage.setItem(SEC_KEY, JSON.stringify(c));
    } catch { /* no storage */ }
  }];
}

// Section container of a panel: title on the left, actions on the right,
// separator above. `count` shows a faint little number next to the title. The
// title is a button that COLLAPSES the section (chevron, aria-expanded): in a
// narrow panel space is the scarcest resource, and whoever does not use "Effects"
// should not pay for its height. `defaultOpen` (true unless said) is what it does until the person
// chooses: a section with nothing to show yet starts closed.
export function Section({
  title, count, actions, children, className = "", bare, defaultOpen = true, empty,
}: {
  title: string; count?: number; actions?: ReactNode; children?: ReactNode; className?: string; bare?: boolean; defaultOpen?: boolean;
  /** There is none of this yet: a title and its "+", with no arrow, as there is nothing to open. */
  empty?: boolean;
}) {
  const { tx } = useT();
  const [open, setOpen] = useSectionOpen(title, defaultOpen);
  return (
    <section data-section={title.split("|")[0]} className={`border-t border-line first:border-t-0 ${className}`}>
      <header className="flex h-8 items-center gap-1 pl-1.5 pr-3">
        {empty ? <h3 className={`${cls.sectionTitle} px-1.5`}>{tx(title)}</h3> : <RacButton
          aria-expanded={open}
          onPress={() => setOpen(!open)}
          // Under the pointer the row darkens, and the quiet grey of the title would fall below 4.5:1 on it: the
          // title, the arrow and the count go to the full text colour together with the background.
          className={`flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 ${FOCUS} hover:bg-surface-3 hover:[&_*]:text-fg`}
        >
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} className="text-fg-subtle" />
          <h3 className={cls.sectionTitle}>{tx(title)}</h3>
          {count !== undefined && <span className="text-[11px] tabular-nums text-fg-subtle">{count}</span>}
        </RacButton>}
        <div className="ml-auto flex items-center gap-0.5">{actions}</div>
      </header>
      {open && !bare && !empty && <div className="px-3 pb-2.5">{children}</div>}
      {open && bare && !empty && children}
    </section>
  );
}

// Empty state: a faint icon, a line of explanation and (optional) an action.
export function EmptyState({
  icon, title, hint, action,
}: { icon: IconName; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 text-fg-subtle">
        <Icon name={icon} size={18} />
      </span>
      <p className="text-[13px] font-medium text-fg">{title}</p>
      {hint && <p className="max-w-[220px] text-[12px] leading-snug text-fg-subtle">{hint}</p>}
      {action}
    </div>
  );
}

// Banner at the top of the app (connection, error, news).
export function Banner({
  tone, children, onClose,
}: { tone: "warn" | "danger" | "info"; children: ReactNode; onClose?: () => void }) {
  const { tx } = useT();
  const t = {
    warn: "bg-warn-soft text-warn",
    danger: "bg-danger-soft text-danger",
    info: "bg-accent-soft text-accent",
  }[tone];
  return (
    <div role={tone === "info" ? "status" : "alert"} className={`flex items-center gap-2 px-3 py-1.5 text-[12px] font-medium ${t}`}>
      <Icon name={tone === "info" ? "info" : "warning"} size={14} />
      <span className="flex-1">{children}</span>
      {onClose && (
        <RacButton aria-label={tx("Dismiss the notice")} onPress={onClose} className={`rounded p-1 hover:bg-black/5 ${FOCUS}`}>
          <Icon name="x" size={12} />
        </RacButton>
      )}
    </div>
  );
}
