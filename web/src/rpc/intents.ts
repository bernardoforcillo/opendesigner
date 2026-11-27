import { docClient } from "@/rpc/client";
import { useIntents, type IntentLite, type IntentStatus } from "@/store/intents";

const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 10_000;
const STATUSES: readonly IntentStatus[] = ["pending", "working", "done", "failed", "cancelled"];

/**
 * Watches the document's intent inbox (the requests made in the command palette) and mirrors it into
 * store/intents.ts. Like presence and jobs it always retries and never disturbs editing; the first message
 * of every (re)connection is the whole list, so a dropped stream heals itself.
 */
export class IntentsClient {
  private abort: AbortController | null = null;
  private stopped = true;

  constructor(private docId: string) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
    useIntents.getState().set([]);
  }

  private async run(): Promise<void> {
    let attempt = 0;
    while (!this.stopped) {
      this.abort = new AbortController();
      const startedAt = Date.now();
      try {
        for await (const msg of docClient.watchIntents({ docId: this.docId }, { signal: this.abort.signal })) {
          attempt = 0;
          const list: IntentLite[] = msg.intents.map((i) => ({
            id: i.id, text: i.text, summary: i.summary, updatedMs: Number(i.updatedMs), claimedBy: i.claimedBy,
            status: STATUSES.includes(i.status as IntentStatus) ? (i.status as IntentStatus) : "pending",
          }));
          useIntents.getState().set(list);
        }
      } catch { /* abort or network: retry */ }
      if (this.stopped) return;
      attempt = Date.now() - startedAt > 10_000 ? 1 : attempt + 1;
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempt - 1))));
    }
  }
}

/** Sends a request to the agent's inbox. */
export const postIntent = (docId: string, text: string, context: string) => docClient.postIntent({ docId, text, context });
/** Withdraws a request, waiting or being worked on. */
export const cancelIntent = (docId: string, id: string) => docClient.cancelIntent({ docId, id });
