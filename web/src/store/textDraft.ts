import { useScene } from "@/store/store";
import type { TextRunLite } from "@/store/types";
import { makeSetTextOp } from "@/tools/ops";
import type { MessageKey } from "@/i18n";
import { currentT } from "@/i18n";

// THE WORDS NOT SAVED YET. A text goes to the server when its field is left, and a change made while the connection is
// down is refused and undone: a chapter written meanwhile, or in a tab that crashed, was gone. A copy of what is being
// written stays in the browser tab until the server has it. If it never arrived, it is put back once the document is
// connected again -- as an ordinary change, that Ctrl+Z takes away, and only over the text it was written on: words
// someone else has changed since are not overwritten.

export interface TextDraft {
  start: string;
  text: string;
  paragraphStyles: string[];
  runs: TextRunLite[];
  /** How many times it was put back and refused again. */
  tries?: number;
}

const BACK = "What you had written was not saved: it has been put back in its text." satisfies MessageKey;
const MAX_TRIES = 3;
/** Long enough for a connection that has just dropped to be known as such. */
const WAIT_MS = 1500;

const keyOf = (docId: string) => `opendesigner.textDrafts.${docId}`;

// The drafts of the open document, by node. In memory because the store asks at every change.
let docId: string | null = null;
let drafts: Record<string, TextDraft> = {};

function open(id: string): void {
  if (id === docId) return;
  docId = id;
  drafts = {};
  try {
    const got: unknown = JSON.parse(sessionStorage.getItem(keyOf(id)) ?? "{}");
    if (got && typeof got === "object") drafts = got as Record<string, TextDraft>;
  } catch { /* no storage, or not ours: nothing to put back */ }
}

function write(): void {
  if (docId === null) return;
  try {
    if (Object.keys(drafts).length === 0) sessionStorage.removeItem(keyOf(docId));
    else sessionStorage.setItem(keyOf(docId), JSON.stringify(drafts));
  } catch { /* full or refused: the copy in memory still covers a lost connection */ }
}

export function keepTextDraft(doc: string, nodeId: string, d: TextDraft): void {
  open(doc);
  drafts[nodeId] = d;
  write();
}

export function dropTextDraft(doc: string, nodeId: string): void {
  open(doc);
  if (!(nodeId in drafts)) return;
  delete drafts[nodeId];
  write();
}

/** Watches the document: lets go of the copies the server has, puts back the ones it never got. */
export function attachTextDrafts(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** The drafts the confirmed document has not: the others are let go of. */
  const missing = (): string[] => {
    const st = useScene.getState();
    if (!st.confirmed) return [];
    open(st.confirmed.id);
    const left: string[] = [];
    let changed = false;
    for (const [id, d] of Object.entries(drafts)) {
      if (id === st.editingNodeId) continue; // still being written
      const now = st.confirmed.nodes.at(id)?.text?.content;
      const flying = st.pending.some((p) => (p.op.kind.case === "setText" && p.op.kind.value.id === id) || (p.op.kind.case === "createNode" && p.op.kind.value.node?.id === id));
      if (flying) continue;
      if (now === d.start && now !== d.text && (d.tries ?? 0) < MAX_TRIES) left.push(id);
      else { delete drafts[id]; changed = true; }
    }
    if (changed) write();
    return left;
  };

  const putBack = () => {
    timer = null;
    const st = useScene.getState();
    if (st.connection !== "connected" || st.gesture || st.editingNodeId !== null) return; // asked again at the next change
    const ids = missing();
    if (ids.length === 0) return;
    // Made before anything else is told: every change below asks `missing` again, which lets go of the last try.
    const ops = ids.map((id) => makeSetTextOp(id, drafts[id].text, undefined, { paragraphStyles: drafts[id].paragraphStyles, runs: drafts[id].runs }));
    for (const id of ids) drafts[id] = { ...drafts[id], tries: (drafts[id].tries ?? 0) + 1 };
    write();
    st.beginGesture();
    st.endGesture(ops);
    useScene.setState({ notice: currentT().t(BACK), lastError: null });
  };

  const look = () => {
    const st = useScene.getState();
    if (!st.confirmed || (st.confirmed.id === docId && Object.keys(drafts).length === 0)) return;
    if (missing().length > 0 && timer === null && st.connection === "connected") timer = setTimeout(putBack, WAIT_MS);
  };
  look();
  const off = useScene.subscribe(look);
  return () => { off(); if (timer) clearTimeout(timer); };
}
