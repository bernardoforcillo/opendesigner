import { create } from "zustand";

// THE AGENT'S INBOX as the editor sees it: the requests a person made in the command palette and how the
// connected agent is doing with them (internal/server/intents.go). View state, not document: it does not go
// through ops, does not enter undo and is empty until the watch stream delivers the server's list.
export type IntentStatus = "pending" | "working" | "done" | "failed" | "cancelled";

export interface IntentLite {
  id: string;
  text: string;
  status: IntentStatus;
  summary: string;
  updatedMs: number;
  /** The client id of the agent working on it ("" while it waits). */
  claimedBy: string;
}

export const isOpenIntent = (i: IntentLite) => i.status === "pending" || i.status === "working";

/** What each agent is working on right now, by its client id: the request in its own words. */
export function workingOn(list: readonly IntentLite[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of [...list].sort((a, b) => a.updatedMs - b.updatedMs)) if (i.status === "working" && i.claimedBy !== "") out[i.claimedBy] = i.text;
  return out;
}

export const useIntents = create<{ list: IntentLite[]; set: (list: IntentLite[]) => void }>((set) => ({
  list: [],
  set: (list) => set({ list }),
}));
