import { docNameFrom } from "@/shared/docName";
import { useCallback, useEffect, useState } from "react";
import { errorText } from "@/rpc/errorText";
import { currentT, useT } from "@/i18n";
import { changeText } from "@/i18n/changes";
import { limitText } from "@/i18n/limits";
import { formatDate } from "@/i18n/format";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { create } from "@bufbuild/protobuf";
import {
  BranchRequestSchema, CreateVersionRequestSchema, DeleteVersionRequestSchema, GetBranchOriginRequestSchema, ListVersionsRequestSchema,
  MergeBranchRequestSchema, ReviewMergeRequestSchema,
} from "@/gen/opendesigner/v1/opendesigner_pb";
import type { GetBranchOriginResponse, ReviewMergeResponse, VersionInfo } from "@/gen/opendesigner/v1/opendesigner_pb";
import { docClient } from "@/rpc/client";
import { useScene } from "@/store/store";
import { useAppNavigate } from "@/home/nav";
import { pathForDoc } from "@/home/route";
import { Button, cls, EmptyState, IconButton } from "@/ui/ds";

// THE VERSIONS DIALOG (document menu → Versions…): named, frozen copies of the document.
// A version is never edited; "Open as copy" branches it into a NEW document (with the
// assets it uses) to look at or build on, leaving this one untouched.

function when(sec: bigint): string {
  return formatDate(sec, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function VersionsDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn } = useT();
  const docId = useScene((s) => s.scene?.id ?? "");
  const docName = useScene((s) => s.scene?.name ?? "");
  const navigate = useAppNavigate();
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // The version whose bin was pressed and is waiting for a yes. A version is the copy someone made to be able
  // to go back, and deleting it is for good: one stray click must not be enough.
  const [deleting, setDeleting] = useState<string | null>(null);
  // The bin that was pressed is gone once the question shows: the keyboard is put on Cancel, the safe answer.
  useEffect(() => {
    if (deleting) document.querySelector<HTMLElement>("[data-confirm-delete] button")?.focus();
  }, [deleting]);
  const [error, setError] = useState<string | null>(null);
  // Merging back: only for a document that is a branch.
  const [origin, setOrigin] = useState<GetBranchOriginResponse | null>(null);
  const [review, setReview] = useState<ReviewMergeResponse | null>(null);
  const [preferBranch, setPreferBranch] = useState(false);
  const [merged, setMerged] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (docId === "") return;
    try {
      const r = await docClient.listVersions(create(ListVersionsRequestSchema, { docId }));
      setVersions(r.versions);
    } catch (e) {
      setError(errorText(e, currentT().t("could not list the versions")));
    }
  }, [docId]);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setReview(null);
    setMerged(null);
    setPreferBranch(false); // chosen for one merge: left ticked, it would overwrite the original at the next one
    void refresh();
    if (docId !== "") {
      docClient.getBranchOrigin(create(GetBranchOriginRequestSchema, { docId })).then(setOrigin, () => setOrigin(null));
    }
  }, [isOpen, refresh, docId]);

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(errorText(e, t("the request failed"))); } finally { setBusy(false); }
  };

  const save = () => guard(async () => {
    await docClient.createVersion(create(CreateVersionRequestSchema, { docId, name: name.trim() }));
    setName("");
    await refresh();
  });

  const branch = (v: VersionInfo | null) => guard(async () => {
    const label = docNameFrom(docName, (name) => (v ? `${name} — ${v.name}` : t("{name} (copy)", { name })));
    const info = await docClient.branchDocument(create(BranchRequestSchema, { docId, versionId: v?.id ?? "", name: label }));
    onOpenChange(false);
    navigate(pathForDoc(info.id));
  });

  const reviewMerge = () => guard(async () => {
    setMerged(null);
    setReview(await docClient.reviewMerge(create(ReviewMergeRequestSchema, { docId })));
  });

  const mergeBack = () => guard(async () => {
    // Nothing in the original can undo a merge (its edits come from the server, not from anyone's hand there): the way
    // back is a version. If it cannot be saved, the merge does not start.
    const before = t("Before merging {name}", { name: docName }).slice(0, 120);
    await docClient.createVersion(create(CreateVersionRequestSchema, { docId: origin?.sourceDocId ?? "", name: before }));
    const r = await docClient.mergeBranch(create(MergeBranchRequestSchema, { docId, preferBranch }));
    setReview(null);
    const into = { name: origin?.sourceName ?? t("the original") };
    const done = r.skippedConflicts > 0
      ? `${tn("{n} changes merged into {name};", r.applied, into)} ${tn("{n} conflicts left as the original has them.", r.skippedConflicts)}`
      : tn("{n} changes merged into {name}.", r.applied, into);
    setMerged(`${done} ${t("The original as it was is in its versions, as “{name}”.", { name: before })}`);
  });

  const remove = (v: VersionInfo) => guard(async () => {
    await docClient.deleteVersion(create(DeleteVersionRequestSchema, { docId, versionId: v.id }));
    await refresh();
  });

  // The branch sentence carries the original's name in bold, so it is cut at the placeholder.
  const [branchBefore, branchAfter = ""] = (origin?.sourceExists
    ? t("This document is a branch of {name}.")
    : t("This document is a branch of {name}, which no longer exists.")).split("{name}");

  return (
    <ModalOverlay isDismissable isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[520px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={t("Versions")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{t("Versions")}</h2>
          <p className="text-fg-subtle">
            {t("Save a named copy of the document as it is now. A version never changes; open it as a copy to look at it or to branch from it without touching this document.")}
          </p>

          <div className="flex flex-wrap gap-2">
            <input
              aria-label={t("Version name")} className={`${cls.input} w-auto! min-w-60 flex-1`} value={name} maxLength={120}
              placeholder={t("e.g. Before the redesign")} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && name.trim() !== "" && !busy) void save(); }}
            />
            <Button variant="primary" isDisabled={busy || name.trim() === ""} onPress={() => void save()}>{t("Save version")}</Button>
          </div>

          {versions !== null && versions.length === 0 ? (
            <EmptyState icon="page" title={t("No versions yet")} hint={t("Name the current state to keep it.")} />
          ) : (
            <ul aria-label={t("Saved versions")} className="flex flex-col gap-1">
              {(versions ?? []).map((v) => (
                deleting === v.id ? (
                <li key={v.id} data-confirm-delete role="group" aria-label={t("Delete version {name}", { name: v.name })} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{v.name}</span>
                    <span className="block text-[11px] text-danger">{t("Delete this version? It cannot be brought back.")}</span>
                  </span>
                  <Button isDisabled={busy} onPress={() => setDeleting(null)}>{t("Cancel")}</Button>
                  <Button variant="danger" isDisabled={busy} onPress={() => { setDeleting(null); void remove(v); }}>{t("Delete")}</Button>
                </li>
                ) :
                <li key={v.id} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{v.name}</span>
                    <span className="block text-[11px] text-fg-subtle">{when(v.createdAt)}</span>
                  </span>
                  <Button isDisabled={busy} onPress={() => void branch(v)} aria-label={t("Open {name} as a copy", { name: v.name })}>{t("Open as copy")}</Button>
                  <IconButton icon="trash" size={24} label={t("Delete version {name}", { name: v.name })} isDisabled={busy} onPress={() => setDeleting(v.id)} />
                </li>
              ))}
            </ul>
          )}

          {origin?.isBranch && (
            <section aria-label={t("Merge back")} className="flex flex-col gap-2 border-t border-line pt-3">
              <h3 className="font-semibold">{t("Merge back")}</h3>
              <p className="text-fg-subtle">
                {branchBefore}<strong>{origin.sourceName}</strong>{branchAfter}{" "}
                {t("Review what it changed, then merge it back. The original as it is now is saved as a version first, so there is a way back. What you both changed is left as the original has it, unless you choose otherwise.")}
              </p>
              {origin.sourceExists && (
                <div className="flex items-center gap-2">
                  <Button isDisabled={busy} onPress={() => void reviewMerge()}>{t("Review changes")}</Button>
                  {origin.sourceExists && <Button isDisabled={busy} onPress={() => { onOpenChange(false); navigate(pathForDoc(origin.sourceDocId)); }}>{t("Open the original")}</Button>}
                </div>
              )}
              {merged && <p role="status" className="text-ok">{merged}</p>}
              {review && (
                <>
                  {review.changes.length === 0 ? (
                    <p>{t("Nothing to merge: the branch has not changed since it was made or last merged.")}</p>
                  ) : (
                    <ul aria-label={t("Changes to merge")} className="flex max-h-48 flex-col gap-0.5 overflow-auto">
                      {review.changes.map((c, i) => ({ c, i, said: changeText(currentT(), c) })).map(({ c, i, said }) => (
                        <li key={i} className={`flex items-baseline gap-2 rounded px-2 py-1 ${c.conflict ? "bg-warn-soft text-warn" : "bg-surface-2"}`}>
                          <span className="min-w-16 shrink-0 text-[11px] uppercase tracking-wide">{said.kind}</span>
                          <span className="min-w-0 flex-1 truncate">{c.name || c.id} <span className="text-fg-subtle">({said.thing})</span></span>
                          {said.properties !== "" && <span className="shrink-0 text-[11px] text-fg-subtle">{said.properties}</span>}
                          {c.conflict && <span className="shrink-0 text-[11px] font-semibold">{said.conflicts ? t("conflict: {what}", { what: said.conflicts }) : t("conflict")}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {review.warnings.map((w, i) => <p key={i} className="text-[12px] text-fg-subtle">{t("Not merged: {message}", { message: limitText(currentT(), w) })}</p>)}
                  {review.changes.some((c) => c.conflict) && (
                    <div className="flex flex-col gap-0.5">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={preferBranch} aria-describedby="merge-conflict-hint" onChange={(e) => setPreferBranch(e.target.checked)} />
                        {t("On a conflict, use the branch's version")}
                      </label>
                      <p id="merge-conflict-hint" className="pl-5 text-[12px] text-fg-subtle">{t("Otherwise the original keeps its own, and these conflicts are not offered again.")}</p>
                    </div>
                  )}
                  {review.changes.length > 0 && (
                    <Button variant="primary" isDisabled={busy} onPress={() => void mergeBack()}>
                      {t("Merge into {name}", { name: review.sourceName })}
                    </Button>
                  )}
                </>
              )}
            </section>
          )}

          {error && <p role="alert" className="text-danger">{error}</p>}
          <div className="flex justify-between border-t border-line pt-3">
            <Button isDisabled={busy} onPress={() => void branch(null)}>{t("Branch the current state")}</Button>
            <Button onPress={() => onOpenChange(false)}>{t("Done")}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
