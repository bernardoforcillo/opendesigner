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
}

export const isOpenIntent = (i: IntentLite) => i.status === "pending" || i.status === "working";

export const useIntents = create<{ list: IntentLite[]; set: (list: IntentLite[]) => void }>((set) => ({
  list: [],
  set: (list) => set({ list }),
}));
