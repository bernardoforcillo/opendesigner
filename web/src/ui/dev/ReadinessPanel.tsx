import { useState } from "react";
import { Button as RacButton } from "react-aria-components";
import { useScene } from "@/store/store";
import type { Progress, ReadinessItem } from "@/dev/readiness";
import { issueSentence } from "@/flow/words";
import { refText, useT } from "@/i18n";
import { Badge, Button, EmptyState, Icon, Section, cls } from "@/ui/ds";
import { DevIcon, type DevIconName } from "@/ui/ds/dev-parts";
import { ReadyListSection } from "@/ui/dev/ReadyListSection";
import { ReviewSection } from "@/ui/dev/ReviewSection";
import { applyFix, selectScreen, useReadiness } from "@/ui/dev/useReadiness";

// "READINESS" (left column of Develop): the checklist that says whether the
// document is ready to become code. Failures rise to the top, each
// with its one-click "Fix" when possible; passed checks sit at the
// bottom, folded. The computation is pure (dev/readiness.ts); here there is only the view.

const STATE_ICON: Record<ReadinessItem["state"], { icon: DevIconName; cls: string }> = {
  pass: { icon: "circleCheck", cls: "text-ok" },
  fail: { icon: "circleX", cls: "text-danger" },
  warn: { icon: "circleWarn", cls: "text-warn" },
  pending: { icon: "circleDot", cls: "text-fg-subtle" },
};

const ROWS_SHOWN = 4;

function ItemRow({ item }: { item: ReadinessItem }) {
  const scene = useScene((s) => s.scene);
  const [all, setAll] = useState(false);
  const tr = useT();
  const { t, tx } = tr;
  const si = STATE_ICON[item.state];
  const rows = all ? item.rows : item.rows.slice(0, ROWS_SHOWN);
  const failing = item.state === "fail" || item.state === "warn";
  return (
    <li className="px-3 py-2" data-state={item.state} data-testid={`ready-${item.id}`}>
      <div className="flex items-start gap-2">
        <DevIcon name={si.icon} size={15} className={`mt-px shrink-0 ${si.cls}`} />
        <div className="min-w-0 flex-1">
          <p className={`text-[13px] leading-snug ${failing ? "font-medium text-fg" : "text-fg-muted"}`}>{tx(item.title)}</p>
          <p className="text-[12px] leading-snug text-fg-subtle">{refText(tr, item.detailMsg)}</p>
        </div>
      </div>
      {item.fix && scene && failing && (
        <div className="mt-1.5 pl-[23px]">
          <Button
            variant={item.fix.kind === "assign-routes" || item.fix.kind === "set-starts" || item.fix.kind === "mark-ends" || item.fix.kind === "label-links" ? "primary" : "secondary"}
            className="h-6 px-2 text-[12px]"
            onPress={() => applyFix(scene, item.fix!)}
          >
            {tx(item.fix.label)}
          </Button>
        </div>
      )}
      {failing && item.rows.length > 0 && scene && (
        <ul className="mt-1.5 flex flex-col gap-px pl-[23px]">
          {rows.map((r, i) => {
            const said = r.issue && tr.lang !== "en" ? issueSentence(scene, r.issue, tr) : r.label;
            return (
            <li key={`${r.label}-${i}`}>
              {r.nodeId ? (
                <RacButton
                  // What the button does, on WHICH screen, then why it is listed: the row's text may be the
                  // problem's sentence and no longer start with the screen's name.
                  aria-label={`${t("Select the screen: {name}", { name: scene.nodes.get(r.nodeId)?.name || said })}. ${said}`}
                  onPress={() => selectScreen(scene, r.nodeId!)}
                  className="group flex w-full items-start gap-1 rounded px-1.5 py-0.5 text-left text-[12px] text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"
                >
                  <span className="min-w-0 flex-1 break-words leading-snug">{said}</span>
                  <Icon name="chevronRight" size={11} className="mt-[3px] shrink-0 text-fg-subtle opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                </RacButton>
              ) : (
                <span className="block break-words px-1.5 py-0.5 text-[12px] leading-snug text-fg-muted">{said}</span>
              )}
            </li>
            );
          })}
          {item.rows.length > ROWS_SHOWN && (
            <li>
              <RacButton
                onPress={() => setAll(!all)}
                className="rounded px-1.5 py-0.5 text-[12px] text-accent outline-none hover:underline focus-visible:shadow-[var(--ring)]"
              >
                {all ? t("Less") : t("and {n} more", { n: item.rows.length - ROWS_SHOWN })}
              </RacButton>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

// Progress: a segmented bar (tested | implemented | planned) and the
// numbers below. It is information, not a control: "planned" is not an error.
function ProgressBar({ p }: { p: Progress }) {
  const pct = (n: number) => (p.total === 0 ? 0 : (n / p.total) * 100);
  const { t } = useT();
  const parts: { key: string; n: number; bar: string; dot: string; text: string }[] = [
    { key: "tested", n: p.tested, bar: "bg-ok", dot: "bg-ok", text: t("{n} tested", { n: p.tested }) },
    { key: "implemented", n: p.implemented, bar: "bg-accent", dot: "bg-accent", text: t("{n} implemented", { n: p.implemented }) },
    { key: "planned", n: p.planned, bar: "bg-line-strong", dot: "bg-fg-subtle", text: t("{n} planned", { n: p.planned }) },
  ];
  return (
    <div className="px-3 pb-3 pt-1" data-testid="ready-progress">
      <div role="img" aria-label={t("{tested} tested, {implemented} implemented, {planned} planned out of {total}", { tested: p.tested, implemented: p.implemented, planned: p.planned, total: p.total })}
        className="flex h-1.5 overflow-hidden rounded-full bg-surface-3">
        {parts.map((x) => (
          <span key={x.key} className={x.bar} style={{ width: `${pct(x.n)}%` }} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted tabular-nums">
        {parts.map((x) => (
          <span key={x.key} className="flex items-center gap-1">
            <span className={`h-1.5 w-1.5 rounded-full ${x.dot}`} />
            {x.text}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ReadinessPanel() {
  const r = useReadiness();
  const { t, tn } = useT();
  if (!r) return <EmptyState icon="info" title={t("No document")} />;
  const todo = r.items.filter((i) => i.state === "fail" || i.state === "warn");
  todo.sort((a, b) => Number(b.blocking && b.state === "fail") - Number(a.blocking && a.state === "fail"));
  const rest = r.items.filter((i) => i.state === "pass");
  // Not known yet, as the server has not answered: neither to fix nor good.
  const pending = r.items.filter((i) => i.state === "pending");
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="readiness">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <h2 className="text-[13px] font-semibold text-fg">{t("Readiness")}</h2>
        <span className="ml-auto" />
        {r.blockers > 0 ? (
          <Badge tone="danger">{tn("{n} blockers", r.blockers)}</Badge>
        ) : (
          <Badge tone="ok">{t("Ready")}</Badge>
        )}
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <section>
          <h3 className={`${cls.sectionTitle} px-3 pb-1 pt-3`}>{t("Progress")}</h3>
          <ProgressBar p={r.progress} />
        </section>
        {todo.length > 0 && (
          <section className="border-t border-line">
            <h3 className={`${cls.sectionTitle} px-3 pb-0.5 pt-3`}>{t("To fix")}</h3>
            <ul>{todo.map((i) => <ItemRow key={i.id} item={i} />)}</ul>
          </section>
        )}
        {pending.length > 0 && <ul className="border-t border-line py-1">{pending.map((i) => <ItemRow key={i.id} item={i} />)}</ul>}
        {rest.length > 0 && (
          // Eight checks that passed say one thing, that nothing is left: their number does, and the list is a click away.
          <Section title="All good" count={rest.length} defaultOpen={false} bare>
            <ul className="pb-2">{rest.map((i) => <ItemRow key={i.id} item={i} />)}</ul>
          </Section>
        )}
        <ReadyListSection />
        <ReviewSection />
      </div>
    </div>
  );
}
