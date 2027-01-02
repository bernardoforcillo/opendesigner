import { useMemo, useState } from "react";
import { refText, useT } from "@/i18n";
import { formatDate } from "@/i18n/format";
import { showNode } from "@/canvas/zoomCommands";
import { useScene } from "@/store/store";
import { unsentKey, useCommentsUi } from "@/store/commentsUi";
import { loadNickname } from "@/store/presence";
import { ANNOTATION_CATEGORIES, annotationsOf, categoryColor, categoryLabel, MAX_ANNOTATION_RUNES, MAX_READY_NOTE_RUNES, readyOfScene, CATEGORY_INK } from "@/store/devMode";
import { submit } from "@/flow/commands";
import { canWrite, useAccess } from "@/rpc/access";
import {
  annotateOps, changeValues, deleteAnnotationOps, devFrameOf, groupChanges, markReadyOps, propertyMessage, unmarkOps, useReadyComparison,
} from "@/dev/devStatus";
import { Badge, Button, cls } from "@/ui/ds";

// "DEV STATUS" (top of Ship, right column of Develop): hand a frame over to development and leave
// the developer what the picture does not say.
//
//  - Ready for dev: mark the frame (the server keeps a snapshot), mark it again after changes
//    (a new baseline) or take the mark off. While it is ready, "Compare changes" lists what differs
//    from the snapshot, layer by layer and property by property.
//  - Annotations on the selected layer: a note with a colour-coded category. They show here and are
//    written as comments into the exported code.
// Every action is one op (ops without an inverse: none of this enters the undo stack).

const when = (sec: number) => (sec ? formatDate(sec, { year: "numeric", month: "short", day: "numeric" }) : "");

function Changes({ frameId, markedAt }: { frameId: string; markedAt: number }) {
  const cmp = useReadyComparison(frameId, true, markedAt);
  const groups = useMemo(() => groupChanges(cmp.result?.changes ?? []), [cmp.result]);
  const total = cmp.result?.changes.length ?? 0;
  const tr = useT();
  const { t, tn } = tr;
  return (
    <div className="mt-2" data-testid="compare-changes">
      <div className="mb-1 flex items-center gap-2">
        <h4 className={cls.label}>{t("Compare changes")}</h4>
        <span className="ml-auto" />
        {cmp.status === "loading" && <span role="status" className="text-[11px] text-fg-subtle">{t("Comparing…")}</span>}
        {cmp.result && (total === 0 ? <Badge tone="ok">{t("Unchanged")}</Badge> : <Badge tone="warn">{tn("{n} changes", total)}</Badge>)}
      </div>
      {cmp.status === "error" && <p role="alert" className="rounded-md bg-danger-soft px-2 py-1 text-[12px] text-danger">{t("Cannot compare: {error}", { error: cmp.error ?? "" })}</p>}
      {cmp.result && total === 0 && <p className="text-[12px] text-fg-subtle">{t("The frame is as it was when it was marked.")}</p>}
      <ul className="flex flex-col gap-1.5">
        {groups.map((g) => (
          <li key={g.nodeId}>
            <button
              type="button"
              onClick={() => showNode(g.nodeId)}
              className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12px] outline-none hover:bg-surface-3 focus-visible:shadow-[var(--ring)]"
            >
              <span className="truncate font-medium text-fg">{g.nodeName || t("(unnamed)")}</span>
              {g.kind !== "changed" && <Badge tone={g.kind === "added" ? "ok" : "danger"}>{g.kind === "added" ? t("added") : g.kind === "removed" ? t("removed") : g.kind}</Badge>}
            </button>
            {g.rows.length > 0 && (
              <ul className="pl-2">
                {g.rows.map((r) => ({ property: r.property, ...changeValues(t, r) })).map((r) => (
                  <li key={r.property} className="flex flex-wrap items-baseline gap-x-1.5 text-[12px] leading-5">
                    <span className="text-fg-muted">{refText(tr, propertyMessage(r.property))}</span>
                    <span className="font-mono text-[11px] text-fg-subtle line-through decoration-fg-subtle/60">{r.before}</span>
                    <span aria-hidden="true" className="text-fg-subtle">→</span>
                    <span className="font-mono text-[11px] text-fg">{r.after}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Words written for one layer and not added yet: kept apart for each, as with comments. Selecting another layer lost a
 * half-written annotation, and a note for one frame went with the next one that was marked.
 */
function useUnsent(box: string): [string, (text: string) => void] {
  const key = unsentKey(useScene((s) => s.scene?.id) ?? "", box);
  const text = useCommentsUi((s) => s.unsent[key]) ?? "";
  return [text, (v) => useCommentsUi.getState().setUnsent(key, v)];
}

function Annotations({ nodeId }: { nodeId: string }) {
  const scene = useScene((s) => s.scene);
  const [category, setCategory] = useState<string>("note");
  const [text, setText] = useUnsent(`annotation ${nodeId}`);
  const { t, tx, lang } = useT();
  const writable = canWrite(useAccess((s) => s.role));
  if (!scene) return null;
  // A category inside a sentence: lower case, except in German, where nouns keep their capital.
  const inSentence = (label: string) => (lang === "de" ? label : label.toLocaleLowerCase(lang));
  const list = annotationsOf(scene, nodeId);
  const node = scene.nodes.get(nodeId);
  const add = () => {
    const ops = annotateOps(nodeId, category, text, loadNickname());
    if (ops.length === 0) return;
    submit(ops);
    setText("");
  };
  return (
    <div className="mt-3" data-testid="annotations">
      <h4 className={`${cls.label} mb-1`}>{t("Annotations · {name}", { name: node?.name || t("(unnamed)") })}</h4>
      <ul aria-label={t("Annotations")} className="mb-2 flex flex-col gap-1">
        {list.map((a) => (
          <li key={a.id} className="group flex items-start gap-1.5 rounded-md bg-surface-2 px-2 py-1.5" data-category={a.category}>
            <span aria-hidden="true" className="mt-1 size-2 shrink-0 rounded-full" style={{ background: categoryColor(a.category) }} />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium capitalize text-fg-subtle">{tx(categoryLabel(a.category))}{a.author ? ` · ${a.author}` : ""}</p>
              <p className="whitespace-pre-wrap break-words text-[12px] leading-snug text-fg">{a.text}</p>
            </div>
            {writable && <button
              type="button"
              aria-label={t("Delete the {category} annotation", { category: inSentence(tx(categoryLabel(a.category))) })}
              onClick={() => submit(deleteAnnotationOps(scene, a.id))}
              className="rounded px-1 text-[12px] text-fg-subtle opacity-0 [@media(hover:none)]:opacity-100 outline-none hover:text-danger focus-visible:opacity-100 focus-visible:shadow-[var(--ring)] group-hover:opacity-100"
            >
              ×
            </button>}
          </li>
        ))}
        {list.length === 0 && <li className="text-[12px] text-fg-subtle">{writable ? t("Nothing yet. Tell the developer what the picture does not.") : t("No annotations on this layer.")}</li>}
      </ul>
      {writable && <>
      <div role="radiogroup" aria-label={t("Category")} className="mb-1.5 flex flex-wrap gap-1">
        {ANNOTATION_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={category === c.id}
            onClick={() => setCategory(c.id)}
            className={`flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] outline-none focus-visible:shadow-[var(--ring)] ${category === c.id ? "border-transparent font-medium" : "border-line text-fg-muted hover:bg-surface-3"}`}
            style={category === c.id ? { background: c.color, color: CATEGORY_INK } : undefined}
          >
            <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: category === c.id ? CATEGORY_INK : c.color }} />
            {tx(c.label)}
          </button>
        ))}
      </div>
      <textarea
        aria-label={t("Annotation text")}
        value={text}
        rows={2}
        maxLength={MAX_ANNOTATION_RUNES}
        placeholder={t("What should the developer know?")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}
        className={`${cls.input} h-auto py-1.5`}
      />
      <Button className="mt-1.5 h-6 w-full text-[12px]" isDisabled={text.trim() === ""} onPress={add}>{t("Add annotation")}</Button>
      </>}
    </div>
  );
}

export function DevStatusSection() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const frameId = scene ? devFrameOf(scene, selection) : null;
  const [note, setNote] = useUnsent(`ready ${frameId ?? ""}`);
  const { t } = useT();
  // A link that cannot edit reads the status and the annotations: nothing here to mark or write with.
  const writable = canWrite(useAccess((s) => s.role));
  if (!scene || selection.length === 0) {
    return (
      <section className="border-b border-line p-3" aria-label={t("Dev status")} data-testid="dev-status">
        <h3 className={`${cls.sectionTitle} mb-1`}>{t("Dev status")}</h3>
        <p className="text-[12px] text-fg-subtle">{writable ? t("Select a frame to mark it ready for dev, or any layer to annotate it.") : t("Select a frame to see whether it is ready for dev, or any layer to read its annotations.")}</p>
      </section>
    );
  }
  const frame = frameId ? scene.nodes.get(frameId) : undefined;
  const ready = frameId ? readyOfScene(scene)[frameId] : undefined;
  const layerId = selection[0];
  return (
    <section className="border-b border-line p-3" aria-label={t("Dev status")} data-testid="dev-status">
      <div className="mb-2 flex items-center gap-2">
        <h3 className={cls.sectionTitle}>{t("Dev status")}</h3>
        <span className="ml-auto" />
        {frame && (ready ? <Badge tone="ok">{t("Ready")}</Badge> : <Badge>{t("Not marked")}</Badge>)}
      </div>
      {frame && frameId ? (
        <div>
          <p className="mb-1.5 truncate text-[12px] text-fg-muted">{frame.name || t("(unnamed)")}</p>
          {ready ? (
            <p className="mb-1.5 text-[12px] leading-snug text-fg-subtle">
              {ready.markedBy ? t("Marked {when} by {name}", { when: when(ready.markedAt), name: ready.markedBy }) : t("Marked {when}", { when: when(ready.markedAt) })}{ready.note ? `: ${ready.note}` : ""}
            </p>
          ) : null}
          {writable && <>
          <input
            aria-label={t("Note for the developer")}
            value={note}
            maxLength={MAX_READY_NOTE_RUNES}
            placeholder={ready ? t("Note for the new baseline (optional)") : t("Note for the developer (optional)")}
            onChange={(e) => setNote(e.target.value)}
            className={`${cls.input} mb-1.5`}
          />
          {/* One under the other where the two labels do not fit side by side: the second went past the panel's edge. */}
          <div className="flex flex-wrap gap-1.5">
            {/* Not primary: what one comes to Develop for is Download, right above, and two of them were none. */}
            <Button
              // As tall as its label needs: a fixed height cut a label of two lines top and bottom.
              className="!h-auto min-h-7 !shrink grow py-1 text-[12px] leading-tight"
              onPress={() => { submit(markReadyOps(frameId, note, loadNickname())); setNote(""); }}
            >
              {ready ? t("Mark ready again") : t("Mark ready for dev")}
            </Button>
            {ready && (
              <Button className="h-7 grow text-[12px]" onPress={() => submit(unmarkOps(scene, frameId))}>{t("Unmark")}</Button>
            )}
          </div>
          </>}
          {ready && <Changes frameId={frameId} markedAt={ready.markedAt} />}
        </div>
      ) : (
        <p className="text-[12px] text-fg-subtle">{t("The selection is not inside a frame: only frames can be marked ready.")}</p>
      )}
      <Annotations key={layerId} nodeId={layerId} />
    </section>
  );
}
