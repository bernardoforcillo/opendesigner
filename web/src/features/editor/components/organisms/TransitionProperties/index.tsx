import type { ReactNode } from "react";
import { useScene } from "@/store/store";
import { useFlowUi } from "@/store/flowUi";
import { screenName } from "@/flow/screens";
import { TransitionEditor } from "@/ui/FlowPanel";
import { Icon } from "@/ui/ds";
import { FlowIcon } from "@/ui/ds/flow-parts";
import { useT } from "@/i18n";

/**
 * The right column in Flows: the properties of the selected arrow, else what it is given (those of the screen).
 * They opened in the middle of the list on the left, while this column said that nothing was selected; and with
 * the list closed, as a narrow window starts, an arrow picked on the canvas showed its properties nowhere.
 */
export function TransitionProperties({ children }: { children: ReactNode }) {
  const { t: tt } = useT();
  const scene = useScene((s) => s.scene);
  const nodes = useScene((s) => s.selection.length);
  const id = useFlowUi((s) => s.selectedTransitionId);
  const t = id !== null && nodes === 0 ? scene?.transitions[id] : undefined;
  if (!scene || !t) return <>{children}</>;
  return (
    <section aria-label={tt("Transition")} className="relative flex h-full flex-col overflow-auto bg-surface text-[13px] text-fg">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
          <Icon name="flow" size={16} />
        </span>
        <div className="min-w-0">
          <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold leading-tight">
            <span className="truncate">{screenName(scene, t.fromId)}</span>
            <FlowIcon name="arrowRight" size={12} className="shrink-0 text-fg-subtle" />
            <span className="truncate">{screenName(scene, t.toId)}</span>
          </p>
          <p className="truncate text-[11px] leading-tight text-fg-subtle">{tt("Transition")}</p>
        </div>
      </header>
      <TransitionEditor key={t.id} scene={scene} t={t} />
    </section>
  );
}
