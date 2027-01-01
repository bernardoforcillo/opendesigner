import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import { MAX_MATCHES, findAll, replaceOps, type FindOptions, type Match } from "@/store/findReplace";
import { Button, IconButton, cls } from "@/ui/ds";
import { showBounds, showWholeSelection } from "@/canvas/zoomCommands";
import { foundQuads, quadsBounds, useFoundText } from "@/renderer/foundText";

// FIND AND CHANGE (document menu): search the text of every page, jump to a match, change one or all. Plain
// text, case, whole word or a regular expression ($1 in the replacement). A change is one gesture = one undo.
// See docs/text-frames.md.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

export function FindReplaceDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn } = useT();
  // Someone who cannot edit can still find: the change half is not offered.
  const writable = canWrite(useAccess((st) => st.role));
  const scene = useScene((s) => s.scene);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [grep, setGrep] = useState(false);
  const [at, setAt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLButtonElement>(null);
  // Whether the current match has been shown on the canvas: the first "Next" goes to the first match, not past it.
  const [seen, setSeen] = useState(false);
  // How many places the last Change or Change all rewrote. After "Change all" the list is empty and the line
  // read "No match.", as if nothing had been found: it now says what was done. A new search clears it.
  const [changed, setChanged] = useState<number | null>(null);
  const opts: FindOptions = { query, matchCase, wholeWord, regex, grep };
  const found = useMemo(() => (isOpen && scene ? findAll(scene, { query, matchCase, wholeWord, regex, grep }) : []), [isOpen, scene, query, matchCase, wholeWord, regex, grep]);
  const error = Array.isArray(found) ? null : found.shown;
  const matches = Array.isArray(found) ? found : [];
  // The list stops at MAX_MATCHES. "Change all" does not: it used to change those only, and leave the rest of a book as it was.
  const more = matches.length >= MAX_MATCHES;
  const current = matches[Math.min(at, matches.length - 1)];

  // The words themselves are marked on the page, as long as the window is open on them.
  const marked = seen ? current : undefined;
  useEffect(() => {
    useFoundText.setState(scene && marked ? { pageId: marked.pageId, quads: foundQuads(scene, marked) } : { pageId: "", quads: [] });
    line.current?.scrollIntoView?.({ block: "nearest" });
  }, [scene, marked]);
  useEffect(() => () => useFoundText.setState({ pageId: "", quads: [] }), []);
  if (!scene) return null;

  function go(i: number, list: Match[] = matches) {
    if (list.length === 0) return;
    const k = ((i % list.length) + list.length) % list.length;
    setAt(k);
    setSeen(true);
    const m = list[k];
    const st = useScene.getState();
    st.setCurrentPage(m.pageId);
    st.setSelection([m.frameId ?? m.nodeId]);
    const words = st.scene && quadsBounds(foundQuads(st.scene, m));
    if (words) showBounds(words, panel.current);
    else showWholeSelection(panel.current);
  }
  const next = () => go(seen ? at + 1 : at);
  const restart = () => { setAt(0); setSeen(false); };
  function changeOne() {
    if (!scene || !current) return;
    run(replaceOps(scene, [current], opts, replacement));
    setChanged(1);
    const after = useScene.getState().scene;
    const left = after ? findAll(after, opts) : [];
    // On to the one that follows. It has taken this one's place in the list, unless what was written is found too.
    if (Array.isArray(left)) go(left.length < matches.length ? at : at + 1, left);
  }
  const pageName = (id: string) => scene.pages.find((p) => p.id === id)?.name || t("Page");

  // At the side and with no dimming: what is found is on the canvas, and has to be seen.
  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-end justify-end p-4 sm:items-start sm:pt-16">
      <Modal ref={panel} className="max-h-[50vh] w-full max-w-[360px] sm:max-h-[80vh] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={t("Find and change")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{t("Find and change")}</h2>
          {/* Each field keeps its name in view: the placeholder goes as soon as something is typed, and two
              filled boxes one above the other did not say which is searched for and which is written. */}
          <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
            <span className="text-[12px] text-fg-muted">{t("Find")}</span>
          <input aria-label={t("Find")} autoFocus className={cls.input} value={query} onChange={(e) => { setQuery(e.target.value); restart(); setChanged(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") { if (e.shiftKey) go(at - 1); else next(); }; }} />
          </label>
          {writable && <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
            <span className="text-[12px] text-fg-muted">{t("Change to")}</span>
            <input aria-label={t("Change to")} className={cls.input} value={replacement} placeholder={regex || grep ? t("Change to (use $1 for groups)") : undefined} onChange={(e) => setReplacement(e.target.value)} />
          </label>}
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {([[t("Match case"), matchCase, setMatchCase], [t("Whole word"), wholeWord, setWholeWord], [t("Regular expression"), regex, setRegex], [t("GREP"), grep, setGrep]] as const).map(([label, value, set]) => (
              <label key={label} className="flex items-center gap-1.5">
                <input type="checkbox" aria-label={label} checked={value} onChange={(e) => { set(e.target.checked); restart(); }} /> {label}
              </label>
            ))}
          </div>
          {error && <p role="alert" className="text-danger">{error}</p>}
          <div className="flex min-h-7 items-center gap-1">
          <p aria-live="polite" className="flex-1 text-fg-subtle">
            {changed !== null && <>{tn("{n} changed.", changed)} </>}
            {query === "" ? t("Type what to look for.") : matches.length === 0 ? (changed !== null ? "" : t("No match.")) : `${more ? t("More than {n} matches", { n: MAX_MATCHES }) : tn("{n} matches", matches.length)}${current && !more ? ` — ${t("{i} of {n}", { i: Math.min(at, matches.length - 1) + 1, n: matches.length })}` : ""}`}
          </p>
            {matches.length > 0 && <>
              <IconButton icon="chevronLeft" label="Previous" shortcut="⇧↵" onPress={() => go(at - 1)} />
              <IconButton icon="chevronRight" label="Next" shortcut="↵" onPress={next} />
            </>}
          </div>
          <ul aria-label={t("Matches")} className="max-h-[200px] overflow-auto">
            {matches.slice(0, 200).map((m, i) => (
              <li key={`${m.nodeId}:${m.start}`}>
                <button type="button" ref={i === at ? line : undefined} aria-current={i === at ? "true" : undefined}
                  className={"flex w-full gap-2 rounded-md px-2 py-1 text-left " + (i === at ? "bg-accent-soft" : "hover:bg-surface-3")} onClick={() => go(i)}>
                  <span className="max-w-[35%] shrink-0 truncate text-fg-subtle" title={pageName(m.pageId)}>{pageName(m.pageId)}</span>
                  {/* Little before the words: it is they that must not be cut. */}
                  <span className="truncate">{m.before.length > 13 ? `…${m.before.slice(-12)}` : m.before}<mark className="rounded-sm bg-accent-soft font-semibold text-accent">{m.text.replace(/\s+/g, " ")}</mark>{m.after}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            {writable && <Button isDisabled={!current} onPress={changeOne}>{t("Change")}</Button>}
            {writable && <Button variant="primary" isDisabled={matches.length === 0} onPress={() => {
              const all = more ? findAll(scene, opts, Infinity) : matches;
              if (!Array.isArray(all)) return;
              run(replaceOps(scene, all, opts, replacement));
              setChanged(all.length);
            }}>{t("Change all")}</Button>}
            <Button onPress={() => onOpenChange(false)}>{t("Done")}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
