// Was this failure the NETWORK, not the server's answer? The browser reports a request that never got an answer
// in its own words, different in each engine ("Failed to fetch" in Chromium, "NetworkError when attempting to
// fetch resource." in Firefox, "Load failed" in Safari), and Connect wraps them as [unknown] or [unavailable].
// A person needs to hear "you are offline", not any of those.
export function isNetworkFailure(message: string | null | undefined): boolean {
  if (!message) return false;
  return /failed to fetch|networkerror|load failed|network request failed|\[unavailable\]/i.test(message);
}
