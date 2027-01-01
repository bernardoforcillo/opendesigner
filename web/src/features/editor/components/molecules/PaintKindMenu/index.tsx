import type { ReactNode } from "react";
import { Button, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { Icon } from "@/ui/ds";
import { useT, type MessageKey } from "@/i18n";

/**
 * What kind of paint it is, as one button beside the colour. All seven stood in a row on every object: a screen's
 * worth of gradients for who wanted to change a blue, and squares without a name for who wanted a gradient.
 * `compact` leaves the name out, where the colour next to it already says it is a plain one.
 */
export function PaintKindMenu<K extends string>({ label, value, options, onPick, compact }: {
  label: MessageKey;
  value: K;
  options: readonly { value: K; label: MessageKey; art: ReactNode }[];
  onPick: (kind: K) => void;
  compact?: boolean;
}) {
  const { t } = useT();
  const now = options.find((o) => o.value === value) ?? options[0]!;
  return (
    <MenuTrigger>
      <Button
        // The label takes the place of the content for a screen reader: it carries the value too.
        aria-label={`${t(label)}: ${t(now.label)}`}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-surface-2 px-1.5 text-[12px] text-fg outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)] data-[pressed]:bg-surface-3"
      >
        {compact ? <span className="flex text-fg-subtle">{now.art}</span> : now.art}
        {!compact && <span>{t(now.label)}</span>}
        <Icon name="chevronDown" size={10} className={compact ? "" : "ml-auto"} />
      </Button>
      <Popover placement={compact ? "bottom end" : "bottom start"} offset={4} className="z-50 min-w-[160px] overflow-y-auto rounded-lg glass p-1 text-[12px] text-fg">
        <Menu aria-label={t(label)} className="outline-none" selectionMode="single" selectedKeys={[value]} onAction={(k) => onPick(k as K)}>
          {options.map((o) => (
            <MenuItem key={o.value} id={o.value} textValue={t(o.label)} className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[focused]:bg-surface-3 data-[hovered]:bg-surface-3">
              {o.art}
              {t(o.label)}
              {o.value === value && <Icon name="check" size={12} className="ml-auto" />}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
