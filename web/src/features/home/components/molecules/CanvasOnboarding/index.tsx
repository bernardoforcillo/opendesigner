import { canWrite, useAccess } from "@/rpc/access";
import { errorText } from "@/rpc/errorText";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button as RacButton } from "react-aria-components";
import { Icon } from "@/ui/ds";
import { useScene } from "@/store/store";
import { useFlowUi } from "@/store/flowUi";
import { docClient } from "@/rpc/client";
import type { SceneState } from "@/store/types";
import { templatesFor } from "@/templates/catalog";
import { verticalOf } from "@/store/docSettings";
import type { Vertical } from "@/store/types";
import type { Template } from "@/templates/catalog";
import { checklistSteps, onboardingMode, screenNodes, type ChecklistStep, type StepId } from "@/home/checklist";
import { goToStep } from "@/ui/dev/PipelineStepper";
import { loadDocPrefs, saveDocPrefs, SHIPPED_EVENT, type DocPrefs } from "@/home/docPrefs";
import { applyTemplate, type StartClient } from "@/home/startDocument";
import { useT, type MessageKey } from "@/i18n";

// ONBOARDING INSIDE THE EDITOR, over the canvas but NEVER against it:
//
//  - document without screens -> a card in the center, "Where do you want to start?": the
//    templates (applied to THIS document), "Add a screen" and the
//    four-step checklist;
//  - with screens but an incomplete checklist -> a compact card at the top
//    right showing the missing steps and ticking itself off;
//  - closed (the X) or completed -> it disappears, and the choice is remembered per document.
//
// The container is `pointer-events-none`: clicks on the canvas pass through. Only the
// card takes them (`pointer-events-auto`).

export const FIT_MARGIN = 72;

/** The camera that frames all the screens in a w x h box (never beyond 1:1). */
export function fitCameraToScreens(scene: SceneState, w: number, h: number) {
  const screens = screenNodes(scene);
  if (screens.length === 0 || w <= 0 || h <= 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of screens) {
    minX = Math.min(minX, s.x); minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x + s.width); maxY = Math.max(maxY, s.y + s.height);
  }
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const zoom = Math.min(1, Math.max(0.05, Math.min((w - 2 * FIT_MARGIN) / bw, (h - 2 * FIT_MARGIN) / bh)));
  return { zoom, x: (w - bw * zoom) / 2 - minX * zoom, y: (h - bh * zoom) / 2 - minY * zoom };
}

export function CanvasOnboarding({
  onDrawScreen, onConnect, drawing = false, connecting = false, client = docClient as unknown as StartClient,
}: {
  /** The Connect tool is in hand: the checklist then says what to do with it instead of offering it again. */
  connecting?: boolean;
  onDrawScreen: () => void;
  /** Flows mode with the Connect tool in hand: what the "Connect screens" button of the checklist does. */
  onConnect?: () => void;
  // The user has picked a creation tool: they have answered "where do you want to start?" with "I draw", so the
  // big card in the middle of the canvas steps aside instead of sitting where the first shape would go.
  drawing?: boolean;
  client?: Pick<StartClient, "submitOp">;
}) {
  const docId = useScene((s) => s.scene?.id ?? "");
  const hasNodes = useScene((s) => (s.scene?.nodes.size ?? 0) > 0);
  const box = useRef<HTMLDivElement>(null);
  const [prefs, setPrefs] = useState<DocPrefs>(() => (docId ? loadDocPrefs(docId) : { dismissed: false, presented: false, shipped: false, given: false, edited: false }));
  const prefsFor = useRef(docId);

  // The document changes (or arrives): re-read its preferences.
  useEffect(() => {
    if (!docId || prefsFor.current === docId) return;
    prefsFor.current = docId;
    setPrefs(loadDocPrefs(docId));
  }, [docId]);

  const update = (patch: Partial<DocPrefs>) => {
    if (docId) setPrefs(saveDocPrefs(docId, patch));
  };

  // The first change made here, by hand: what a template or a colleague does leaves nothing to undo.
  const { given, edited } = prefs;
  // Adding or moving pages is not yet the change the step asks for: it was ticked on an empty second page.
  const changed = useScene((s) => s.canUndo && !(s.undoStack.length > 0 && s.undoStack.flat().every((op) => op.kind.case?.endsWith("Page"))));
  useEffect(() => {
    if (docId && changed && !edited) setPrefs(saveDocPrefs(docId, { edited: true }));
  }, [docId, changed, edited]);

  // The prototype was opened: the "Present" step is done, forever.
  useEffect(() => {
    if (!docId) return;
    return useFlowUi.subscribe((st, prev) => {
      if (st.presenting && !prev.presenting) setPrefs(saveDocPrefs(docId, { presented: true }));
    });
  }, [docId]);

  // The code was exported (the event is emitted by Develop mode).
  useEffect(() => {
    if (!docId) return;
    const on = () => setPrefs(saveDocPrefs(docId, { shipped: true }));
    window.addEventListener(SHIPPED_EVENT, on);
    return () => window.removeEventListener(SHIPPED_EVENT, on);
  }, [docId]);

  // A document that opens with screens (from a template, from a colleague, from
  // a reopen) is framed whole: the canvas always starts at (0,0) at zoom 1 and
  // would show a corner of the first screen. Once per document.
  const fitted = useRef("");
  const fit = () => {
    const scene = useScene.getState().scene;
    const el = box.current;
    if (!scene || !el) return false;
    const cam = fitCameraToScreens(scene, el.clientWidth, el.clientHeight);
    if (!cam) return false;
    useScene.getState().setCamera(cam);
    return true;
  };
  // Decided when the document ARRIVES, not when its first node does: a document that opens empty is never
  // re-framed afterwards, or the canvas would jump under the first screen the user draws on it. (A template
  // applied from the card frames itself, through `refit`.)
  useEffect(() => {
    if (!docId || fitted.current === docId) return;
    const arrived = useScene.getState().scene;
    if (!given && !edited && Object.keys(arrived?.transitions ?? {}).length > 0) setPrefs(saveDocPrefs(docId, { given: true }));
    if (!hasNodes) { fitted.current = docId; return; }
    if (fit()) fitted.current = docId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, hasNodes]);

  if (!docId || prefs.dismissed) return <div ref={box} className="pointer-events-none absolute inset-0" />;
  return (
    <div ref={box} className="pointer-events-none absolute inset-0 select-none">
      <Live docId={docId} prefs={prefs} update={update} onDrawScreen={onDrawScreen} onConnect={onConnect} drawing={drawing} connecting={connecting} client={client} refit={fit} />
    </div>
  );
}

// The part that reads the scene on every change: mounted ONLY while the card is
// alive, so a completed (or closed) document pays nothing.
function Live({
  docId, prefs, update, onDrawScreen, onConnect, drawing, connecting, client, refit,
}: {
  docId: string; prefs: DocPrefs; update: (p: Partial<DocPrefs>) => void;
  onDrawScreen: () => void; onConnect?: () => void; drawing: boolean; connecting: boolean; client: Pick<StartClient, "submitOp">; refit: () => boolean;
}) {
  const scene = useScene((s) => s.scene);
  const role = useAccess((s) => s.role);
  const steps = useMemo(() => checklistSteps(scene, prefs), [scene, prefs]);
  const [busy, setBusy] = useState<{ id: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // While the template is being applied the big card STAYS: the first op that
  // arrives would already make "Draw" done and switch it to the
  // compact one, inviting to close it (or to reload) with the template half applied.
  // The checklist (screens, flows, prototype, code) is the product vertical's journey. A book or a poster
  // just gets the templates of its kind on an empty document. Whoever added a page or a master has started too:
  // the card sat over the master they had just made.
  const vertical = verticalOf(scene);
  const mode = busy ? "empty" : vertical !== "product" ? (scene && !prefs.dismissed && scene.nodes.size === 0 && scene.pages.length <= 1 ? "empty" : "none") : onboardingMode(scene, prefs.dismissed, steps);

  // All four steps done: the card has done its job, forever.
  useEffect(() => {
    if (scene && steps.every((s) => s.done)) update({ dismissed: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps]);

  async function pick(t: Template) {
    if (busy) return;
    const st = useScene.getState();
    const pageId = st.currentPageId ?? st.scene?.pages[0]?.id ?? "page1";
    setError(null);
    setBusy({ id: t.id, done: 0, total: 1 });
    try {
      await applyTemplate(client, docId, pageId, t, { clientId: "template", onProgress: (done, total) => setBusy({ id: t.id, done, total }) });
      // The ops come back from the stream: we frame (and the big card gives up its
      // place) only when everything is there -- nodes AND transitions --, not at the first
      // screen that arrives.
      const built = t.build(pageId, () => "x");
      const wantNodes = built.nodes.length, wantTransitions = built.transitions.length;
      for (let i = 0; i < 50; i++) {
        const sc = useScene.getState().scene;
        if (sc && sc.nodes.size >= wantNodes && Object.keys(sc.transitions).length >= wantTransitions) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (wantTransitions > 0) update({ given: true });
      refit();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  // Where the button of the next step leads: the same places as the stepper of Develop mode.
  const goTo = (id: StepId) => {
    if (id === "edit") return;
    if (id === "draw") { useFlowUi.getState().setMode("design"); onDrawScreen(); return; }
    if (id === "connect" && onConnect) { onConnect(); return; }
    goToStep(id === "present" ? "try" : id, Object.keys(scene?.transitions ?? {}).length > 0);
  };

  // Only for someone who can draw: the steps teach making (draw, connect, ship), and a person who opened a view
  // or comment link was shown a checklist of things they cannot do.
  if (mode === "none" || !canWrite(role)) return null;
  // Drawing on an empty document: the big card would cover the canvas, so the product journey shrinks to its
  // corner checklist and the other verticals show nothing. A template being applied keeps the big card.
  if (mode === "empty" && drawing && !busy) {
    return vertical === "product" ? <ProgressCard steps={steps} connecting={connecting} onClose={() => update({ dismissed: true })} onStep={goTo} /> : null;
  }
  if (mode === "progress") return <ProgressCard steps={steps} connecting={connecting} onClose={() => update({ dismissed: true })} onStep={goTo} />;
  return <EmptyCard vertical={vertical} steps={steps} busy={busy} error={error} onPick={(t) => void pick(t)} onDraw={onDrawScreen} onClose={() => update({ dismissed: true })} />;
}

function Check({ done, n }: { done: boolean; n: number }) {
  return (
    <span
      className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums ${
        done ? "bg-ok text-white" : "bg-surface-3 text-fg-subtle"
      }`}
    >
      {done ? <Icon name="check" size={11} strokeWidth={2.2} /> : n}
    </span>
  );
}

function CloseButton({ onClose, label }: { onClose: () => void; label: string }) {
  return (
    <RacButton
      aria-label={label}
      onPress={onClose}
      className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-fg-subtle outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"
    >
      <Icon name="x" size={12} />
    </RacButton>
  );
}

const START_COPY: Record<Vertical, MessageKey> = {
  product: "A template gives you screens that are already connected, ready to try; or draw your own.",
  publishing: "A template gives you sheets with margins, a master and styles, with text that already flows; or start from the blank page.",
  design: "A template gives you a sheet to work on; or start drawing on the canvas.",
};

function EmptyCard({
  vertical, steps, busy, error, onPick, onDraw, onClose,
}: {
  vertical: Vertical;
  steps: ChecklistStep[]; busy: { id: string; done: number; total: number } | null; error: string | null;
  onPick: (t: Template) => void; onDraw: () => void; onClose: () => void;
}) {
  // The first template of each vertical is its blank one: "start from nothing" is the canvas itself.
  const { t, tx } = useT();
  const choices = templatesFor(vertical).filter((t) => !t.id.startsWith("blank"));
  const product = vertical === "product";
  return (
    // Next to a panel opened on a phone the canvas is a strip, and the card was one word a line: it comes back with the room.
    // On a short window it also leaves the tools their place: they float over the bottom edge, and covered its last button.
    <div className={`absolute inset-0 flex items-center justify-center p-4 @max-[220px]:hidden ${vertical === "publishing" ? "" : "[@media(max-height:640px)]:pb-[76px]"}`}>
      <section
        aria-label={t("Where do you want to start?")}
        // Centred, and as tall as the canvas at most: past it, its title and its cross were off the screen.
        className="pointer-events-auto relative max-h-full w-full max-w-[460px] overflow-y-auto rounded-2xl glass p-5 text-fg"
      >
        <CloseButton onClose={onClose} label={t("Close and don't show again for this document")} />
        <h2 className="pr-6 text-[16px] font-semibold tracking-[-0.01em]">{t("Where do you want to start?")}</h2>
        <p className="mt-0.5 text-[13px] text-fg-muted">{t(START_COPY[vertical])}</p>

        <div className="mt-3.5 grid grid-cols-2 gap-2">
          {choices.map((tpl) => (
            <RacButton
              key={tpl.id}
              onPress={() => onPick(tpl)}
              isDisabled={!!busy}
              aria-label={t("Apply the {name} template", { name: tx(tpl.name) })}
              className="flex items-start gap-2 rounded-lg border border-line bg-surface p-2.5 text-left outline-none hover:border-line-strong hover:bg-surface-2 focus-visible:shadow-[var(--ring)] disabled:opacity-50"
            >
              <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent"><Icon name={tpl.icon} size={13} /></span>
              <span className="min-w-0">
                <span className="block leading-snug text-[13px] font-semibold">{tx(tpl.name)}</span>
                <span className="block text-[11px] leading-snug text-fg-subtle">
                  {busy?.id === tpl.id ? t("Applying… {n}%", { n: busy.total > 1 ? Math.round((busy.done / busy.total) * 100) : 0 }) : tx(tpl.tagline)}
                </span>
              </span>
            </RacButton>
          ))}
        </div>
        {error && <p role="alert" className="mt-2 text-[12px] text-danger">{error}</p>}

        {product && (
        <RacButton
          onPress={onDraw}
          isDisabled={!!busy}
          className="mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[13px] font-medium text-accent-fg outline-none hover:bg-accent-hover focus-visible:shadow-[var(--ring)] disabled:opacity-50"
        >
          <Icon name="frame" size={14} /> {t("Add a screen")}
        </RacButton>
        )}

        {product && <ol aria-label={t("Steps")} className="mt-4 flex flex-wrap items-center justify-between gap-x-1 gap-y-2 border-t border-line pt-3.5 @max-[430px]:grid @max-[430px]:grid-cols-2">
          {steps.map((s, i) => (
            <li key={s.id} data-done={s.done} className="flex items-center gap-1.5 text-[12px] text-fg-muted">
              <Check done={s.done} n={i + 1} />
              <span className={s.done ? "text-fg-subtle line-through" : ""}>{tx(s.label)}</span>
              {i < steps.length - 1 && <Icon name="chevronRight" size={10} className="ml-0.5 text-fg-subtle @max-[430px]:hidden" />}
            </li>
          ))}
        </ol>}
      </section>
    </div>
  );
}

function ProgressCard({ steps, connecting = false, onClose, onStep }: { steps: ChecklistStep[]; connecting?: boolean; onClose: () => void; onStep: (id: StepId) => void }) {
  const { t, tx } = useT();
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <section
      aria-label={t("Getting started")}
      // On a narrow Board canvas the facilitation bar takes the whole top edge: the card goes under it.
      className="pointer-events-auto absolute right-3 top-3 max-h-[calc(100%-1.5rem)] w-[232px] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl glass p-3 text-fg @max-[220px]:hidden @max-[639px]:in-data-board:top-[7.75rem]"
    >
      <CloseButton onClose={onClose} label={t("Close getting started")} />
      <h2 className="flex items-baseline gap-1.5 pr-6 text-[13px] font-semibold">
        {t("Getting started")} <span className="text-[11px] font-medium tabular-nums text-fg-subtle">{done}/{steps.length}</span>
      </h2>
      {/* On a phone the card sits over the drawing: the list of steps steps aside there (the count beside the
          title still says how far along) and the card is the next step alone. The same on a short window, a phone held sideways. */}
      <ol aria-label={t("Steps")} className="mt-2 flex flex-col gap-1.5 max-sm:hidden [@media(max-height:480px)]:hidden">
        {steps.map((s, i) => (
          <li key={s.id} data-done={s.done} className="flex items-center gap-2 text-[12px]">
            <Check done={s.done} n={i + 1} />
            <span className={s.done ? "text-fg-subtle line-through" : s === next ? "font-medium text-fg" : "text-fg-muted"}>{tx(s.label)}</span>
          </li>
        ))}
      </ol>
      {next && (
        <div className="mt-2.5 border-t border-line pt-2 max-sm:mt-1.5 max-sm:border-t-0 max-sm:pt-0">
          {/* With the Connect tool already in hand the button has done its job: say what the hand does next. */}
          {next.id === "connect" && !next.goes && connecting ? (
            <p role="status" className="text-[12px] font-medium leading-snug text-fg">{t("Now drag from one screen to the one it leads to.")}</p>
          ) : (
          <>
          <p className="text-[12px] leading-snug text-fg-muted">{tx(next.hint)}</p>
          {next.action && <>
          {/* The hint names a key; the button does the same thing for who is looking for something to click. */}
          <RacButton
            onPress={() => onStep(next.goes ?? next.id)}
            className="mt-2 flex min-h-7 w-full items-center justify-center gap-1.5 rounded-md bg-accent px-1.5 py-1 leading-tight text-[12px] font-medium text-accent-fg outline-none hover:bg-accent-hover focus-visible:shadow-[var(--ring)]"
          >
            {tx(next.action)} <Icon name="chevronRight" size={11} />
          </RacButton>
          </>}
          </>
          )}
        </div>
      )}
    </section>
  );
}
