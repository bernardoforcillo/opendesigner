import { labelOf } from "@/store/stickyNote";
import { useEffect, useState } from "react";
import { useScene } from "@/store/store";
import { Icon } from "@/ui/ds";
import { showNode } from "@/canvas/zoomCommands";
import { leaveOnEnterOrEscape } from "@/shared/hooks/leaveField";
import { useT } from "@/i18n";
import { usePresence } from "@/store/presence";
import {
  CHAT_MAX, REACTIONS, activeTimer, formatRemaining, ranking, tally, useFacilitation,
} from "@/store/facilitation";

const BTN = "h-7 rounded-md px-2 text-[12px] text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)] disabled:opacity-40";

/** A clock that re-renders twice a second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [on]);
  return on ? now : Date.now();
}

/**
 * The facilitator's strip, at the top of the Board: a countdown everyone sees, dot voting with its
 * results, cursor chat and reactions, and follow mode. Everything here is shared through presence
 * (store/facilitation.ts) and nothing is written to the document.
 *
 * It rests as one button: a person arranging notes on their own had minutes, dots and emoji laid over the board
 * and nothing to use them for. It opens by itself when a countdown, a vote or a follow is under way.
 */
export function FacilitationBar({ myId }: { myId: string }) {
  const { t } = useT();
  const f = useFacilitation();
  const peers = usePresence((s) => s.peers);
  const scene = useScene((s) => s.scene);
  const [draft, setDraft] = useState("");
  const [showResults, setShowResults] = useState(false);
  const [choice, setChoice] = useState<boolean | null>(null);
  const timer = activeTimer(peers, f.timer, Date.now(), 8000, myId);
  const now = useNow(timer !== null);
  const counts = tally(peers, f.votes);
  // What was voted and then deleted is no result: it was listed by its id.
  const ranked = ranking(counts).filter((r) => !scene || scene.nodes.has(r.id));
  const others = Object.values(peers).filter((p) => p.hasView);
  const underWay = timer !== null || Object.keys(counts).length > 0 || f.following !== null;
  // Once opened it stays: taking back the last dot must not fold it under the pointer.
  useEffect(() => { if (underWay) setChoice((c) => c ?? true); }, [underWay]);
  const open = choice ?? underWay;

  if (!open) {
    return (
      <div className={`${timer ? "" : "@max-[220px]:hidden"} absolute left-3 top-3 z-20 flex items-center gap-1 rounded-xl bg-raised p-1 text-[12px] text-fg shadow-bar`}>
        <button type="button" className={`${BTN} flex items-center gap-1.5`} aria-expanded={false} title={t("Timer, dot voting, reactions and following")} onClick={() => setChoice(true)}>
          <Icon name="user" size={13} /> {t("Meeting")}
        </button>
        {/* Folded by hand while a countdown runs: the time left stays in sight. */}
        {timer && <span role="timer" aria-label={t("Timer")} className={`pr-2 font-mono text-[13px] font-semibold tabular-nums ${now >= timer.endMs ? "text-danger" : ""}`}>{formatRemaining(timer.endMs, now)}</span>}
      </div>
    );
  }

  return (
    // Top left, and on a wide canvas no wider than what the "Getting started" card (top right, 232px) leaves:
    // centred, the bar covered the card's left edge and its first letters.
    // In the strip a phone leaves beside an open panel only a running countdown stays.
    <div role="group" aria-label={t("Facilitation")} className={`${timer ? "@max-[220px]:[&>*:not([role=timer])]:hidden" : "@max-[220px]:hidden"} absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap @min-[640px]:max-w-[calc(100%-232px-2.25rem)] items-center gap-1 rounded-xl bg-raised p-1 text-[12px] text-fg shadow-bar`}>
      {timer ? (
        <span className="flex flex-wrap items-center gap-1 px-1" role="timer" aria-label={t("Timer")}>
          <span className={`font-mono text-[13px] font-semibold tabular-nums ${now >= timer.endMs ? "text-danger" : ""}`}>{formatRemaining(timer.endMs, now)}</span>
          {timer.label && <span className="text-fg-subtle">{timer.label}</span>}
          {timer.owner === myId && <button type="button" className={BTN} onClick={() => f.stopTimer()}>{t("Stop")}</button>}
        </span>
      ) : (
        <span className="flex items-center gap-0.5" role="group" aria-label={t("Start a timer")}>
          {[1, 3, 5].map((m) => (
            <button key={m} type="button" className={BTN} aria-label={t("{n} min", { n: m })} onClick={() => f.startTimer(m * 60)}>{t("{n}m", { n: m })}</button>
          ))}
        </span>
      )}
      <span className="mx-1 h-5 w-px bg-line" />
      <span className="px-1 tabular-nums" role="status" aria-label={t("Dots left")}>{t("{left}/{total} dots", { left: f.votesPerPerson - f.votes.length, total: f.votesPerPerson })}</span>
      {f.votes.length > 0 && <button type="button" className={BTN} onClick={() => f.clearVotes()}>{t("Take back")}</button>}
      <button type="button" className={BTN} aria-pressed={showResults} onClick={() => setShowResults((v) => !v)}>{t("Results")}</button>
      <span className="mx-1 h-5 w-px bg-line" />
      <span role="group" aria-label={t("Reactions")} className="flex items-center">
        {REACTIONS.map((r) => (
          <button key={r} type="button" className={BTN} aria-label={t("React {emoji}", { emoji: r })} onClick={() => f.react(r)}>{r}</button>
        ))}
      </span>
      <form
        className="flex items-center"
        onSubmit={(e) => { e.preventDefault(); f.say(draft); setDraft(""); }}
      >
        <input
          aria-label={t("Say something at your cursor")}
          placeholder={t("Say something…")}
          maxLength={CHAT_MAX}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") leaveOnEnterOrEscape(e, () => setDraft("")); }}
          className="h-7 w-28 rounded-md bg-surface-3 px-2 text-[12px] outline-none focus-visible:shadow-[var(--ring)]"
        />
      </form>
      {/* Alone there is nobody to follow. */}
      {(others.length > 0 || f.following !== null) && <label className="flex items-center gap-1 px-1 text-fg-muted">
        <span className="sr-only">{t("Follow")}</span>
        <select
          aria-label={t("Follow")}
          value={f.following ?? ""}
          onChange={(e) => f.follow(e.target.value || null)}
          className="h-7 rounded-md bg-surface-3 px-1 text-[12px] text-fg outline-none focus-visible:shadow-[var(--ring)]"
        >
          <option value="">{t("Follow nobody")}</option>
          {others.map((p) => <option key={p.clientId} value={p.clientId}>{p.nickname}</option>)}
        </select>
      </label>}
      <button type="button" className={`${BTN} px-1.5`} aria-label={t("Collapse {name}", { name: t("Meeting") })} aria-expanded={true} onClick={() => setChoice(false)}><Icon name="x" size={12} /></button>
      {showResults && (
        <ol aria-label={t("Voting results")} className="mt-1 flex w-full flex-col gap-0.5 border-t border-line px-1 pt-1">
          {ranked.length === 0 && <li className="text-fg-subtle">{t("No dots yet.")}</li>}
          {ranked.slice(0, 8).map((r) => (
            <li key={r.id}>
              <button type="button" className={`${BTN} flex w-full items-center gap-2 text-left`} onClick={() => showNode(r.id)}>
                <span className="w-5 shrink-0 font-semibold tabular-nums text-fg">{r.votes}</span>
                <span className="truncate">{scene ? labelOf(scene, r.id) : r.id}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
