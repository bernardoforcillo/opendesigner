import { currentT, refText, type MessageKey, type Vars } from "@/i18n";
import { interpolate } from "@/i18n/core";
import { errorText } from "@/rpc/errorText";

// An error that carries values in its sentence. `message` stays English, for agents, logs and tests; the
// interface shows the same sentence in the reader's language (see shownError).
export class MessageError extends Error {
  constructor(readonly key: MessageKey, readonly args?: Vars) {
    super(interpolate(key, args));
    this.name = "MessageError";
  }
}

/** `errorText` for the interface: a sentence of ours is translated, one of the server or the browser shows as it is. */
export function shownError(e: unknown, fallback?: string): string {
  const tr = currentT();
  return e instanceof MessageError ? refText(tr, { key: e.key, args: e.args }) : tr.tx(errorText(e, fallback));
}
