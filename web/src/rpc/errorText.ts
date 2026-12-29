import { ConnectError } from "@connectrpc/connect";

// What a failure says to a person. A ConnectError's `message` starts with the protocol's code in brackets
// ("[failed_precondition] the name is too long"): the code is for logs, the rest is the sentence. Anything that
// is not an Error gets `fallback`, or its own text.
export function errorText(e: unknown, fallback?: string): string {
  if (e instanceof ConnectError) return e.rawMessage || e.message;
  if (e instanceof Error) return e.message;
  return fallback ?? String(e);
}
